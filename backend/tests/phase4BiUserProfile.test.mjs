import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

import { createBiRouter } from '../routes/biRoutes.js';
import { resetBiRateLimitStore } from '../biAuthMiddleware.js';
import {
  DEFAULT_BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN,
  getBiProfileAuthConfig,
  resetBiProfileRateLimitStore
} from '../biProfileAuthMiddleware.js';
import {
  LOOKUP_MAX_BODY_BYTES,
  parseProfileUserId,
  parseProfileQueryOptions,
  parseLookupEmailPayload,
  BiProfileValidationError
} from '../biUserProfileService.js';
import { JWT_SECRET } from '../jwtConfig.js';

const REPORTING_TOKEN = 'am_bi_reporting_token_9f2a8c4e1b7d6035a2f9e8c1b4d70239';
const PROFILE_TOKEN = 'am_bi_profile_secret_7d4e1a9c3b8f5026d1a7e4c9f2b83615';

// Datos trampa que NUNCA deben aparecer en respuestas ni en logs de auditoría
const FORBIDDEN_SECRET_TRAPS = [
  '$2b$10$supersecrethash_profile_620',
  'cus_stripe_secret_620',
  'sub_stripe_secret_620',
  'HP_HOTMART_PRIVATE_TX_620',
  'SUBSCRIBER_CODE_PRIVATE_620',
  'Nota comercial interna confidencial sobre el cliente',
  'Estrategia secreta del proyecto del usuario 620',
  'gclid_trap_profile_620',
  'fbclid_trap_profile_620',
  REPORTING_TOKEN,
  PROFILE_TOKEN
];

const mysqlUnicodeCiKey = (val) =>
  String(val || '')
    .replace(/\s+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const createProfileMockPool = ({
  users = [],
  profiles = [],
  subscriptions = [],
  uca = [],
  logs = [],
  failLookupWithError = null
} = {}) => {
  const executedQueries = [];

  return {
    executedQueries,
    async query(sql, params = []) {
      const normalizedSql = String(sql).replace(/\s+/g, ' ').trim();
      executedQueries.push({ sql: normalizedSql, params: [...params] });

      // Defensa estructural: solo lectura 100 %
      if (/^\s*(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CREATE|REPLACE)\b/i.test(normalizedSql)) {
        throw new Error(`WRITE_SQL_FORBIDDEN_IN_BI_PROFILE: ${normalizedSql}`);
      }

      if (/SELECT\s+1\s+AS\s+ok/i.test(normalizedSql)) {
        return [[{ ok: 1 }]];
      }

      if (/FROM\s+information_schema\.tables/i.test(normalizedSql)) {
        return [
          [
            'users',
            'user_attribution',
            'user_commercial_activity',
            'user_commercial_profiles',
            'dreamhost_operations',
            'user_subscriptions',
            'projects',
            'landing_pages',
            'project_hooks',
            'project_carousels',
            'articles',
            'system_activity_logs'
          ].map((table_name) => ({ table_name }))
        ];
      }

      // Consulta de lookup exacto por correo: SELECT id, email FROM users WHERE email = ? ...
      if (/SELECT\s+id,\s*email\s+FROM\s+users\s+WHERE\s+email\s*=\s*\?/i.test(normalizedSql)) {
        if (failLookupWithError) {
          throw failLookupWithError;
        }
        const targetKey = mysqlUnicodeCiKey(params[0]);
        const matched = users
          .filter(
            (u) =>
              String(u.role || 'user').toLowerCase() !== 'admin' &&
              mysqlUnicodeCiKey(u.email) === targetKey
          )
          .slice(0, 2)
          .map((u) => ({ id: u.id, email: u.email }));
        return [matched];
      }

      // Consulta principal de perfil individual: SELECT ... FROM users u WHERE u.id = ? ...
      if (/FROM\s+users\s+u\s+WHERE\s+u\.id\s*=\s*\?/i.test(normalizedSql)) {
        const targetId = Number(params[0]);
        const found = users.find(
          (u) => Number(u.id) === targetId && String(u.role || 'user').toLowerCase() !== 'admin'
        );
        if (!found) return [[]];

        // Simular proyección real de columnas (email/phone solo si la SQL las solicitó)
        const selectEmail = /\bu\.email\b/i.test(normalizedSql);
        const selectPhone = /\bu\.phone\b/i.test(normalizedSql);
        const row = {
          id: found.id,
          name: found.name,
          role: found.role || 'user',
          is_active: found.is_active,
          plan_limits: found.plan_limits,
          subscription_status: found.subscription_status,
          created_at: found.created_at,
          last_login_at: found.last_login_at
        };
        if (selectEmail) row.email = found.email;
        if (selectPhone) row.phone = found.phone;
        return [[row]];
      }

      // Consulta de reporting BI `/users` o `/summary` para validar que siguen intactos
      if (/FROM\s+users\s+u\s+LEFT\s+JOIN\s+user_attribution/i.test(normalizedSql)) {
        if (/SELECT\s+COUNT\(\*\)\s+AS\s+total/i.test(normalizedSql)) {
          const nonAdmins = users.filter((u) => String(u.role || 'user').toLowerCase() !== 'admin');
          return [[{ total: nonAdmins.length }]];
        }
        const nonAdmins = users
          .filter((u) => String(u.role || 'user').toLowerCase() !== 'admin')
          .map((u) => ({
            user_id: u.id,
            user_role: u.role || 'user',
            is_active: u.is_active,
            plan_limits: u.plan_limits,
            subscription_status: u.subscription_status,
            user_created_at: u.created_at,
            last_login_at: u.last_login_at,
            createdsurvey_at: null,
            has_attribution_row: null,
            acquisition_channel: null,
            first_touch_channel: null,
            last_touch_channel: null,
            last_paid_touch_channel: null,
            consent_status: null,
            has_uca_row: null,
            whatsapp_external_id: profiles.find((p) => Number(p.user_id) === Number(u.id))?.whatsapp_external_id || null,
            whatsapp_linked_at: profiles.find((p) => Number(p.user_id) === Number(u.id))?.whatsapp_linked_at || null,
            dreamhost_referral_code: null,
            dreamhost_referral_created_at: null
          }));
        return [nonAdmins];
      }

      if (/FROM\s+user_commercial_profiles\b/i.test(normalizedSql)) {
        const uid = Number(params[0]);
        return [profiles.filter((p) => Number(p.user_id) === uid)];
      }

      if (/FROM\s+user_subscriptions\b/i.test(normalizedSql)) {
        const ids = new Set(params.map((p) => Number(p)));
        return [
          subscriptions
            .filter((s) => ids.has(Number(s.user_id)))
            .map((s) => ({
              id: s.id,
              user_id: s.user_id,
              plan_slug: s.plan_slug,
              plan_name: s.plan_name || null,
              periodicity: s.periodicity || null,
              status: s.status,
              start_date: s.start_date || null,
              renewal_date: s.renewal_date || null,
              expires_at: s.expires_at || null,
              created_at: s.created_at,
              has_hotmart_purchase_id: s.hotmart_purchase_id ? 1 : 0,
              tracking_parameters: s.tracking_parameters || null
            }))
        ];
      }

      if (/FROM\s+user_commercial_activity\b/i.test(normalizedSql)) {
        const uid = Number(params[0]);
        return [uca.filter((r) => Number(r.user_id) === uid)];
      }

      if (/FROM\s+system_activity_logs\b/i.test(normalizedSql)) {
        const ids = new Set(params.map((p) => Number(p)));
        return [logs.filter((l) => ids.has(Number(l.user_id)))];
      }

      return [[]];
    }
  };
};

const createSampleDataset = () => {
  const now = Date.now();
  const daysAgo = (d) => new Date(now - d * 24 * 60 * 60 * 1000).toISOString();
  const daysFromNow = (d) => new Date(now + d * 24 * 60 * 60 * 1000).toISOString();

  return {
    users: [
      {
        id: 620,
        name: 'Laura Mendez Comercial',
        email: 'laura.mendez@cliente-real.test',
        phone: '+573001112233',
        password_hash: '$2b$10$supersecrethash_profile_620',
        role: 'user',
        is_active: 1,
        plan_limits: JSON.stringify({ planSlug: 'pro_anual', planName: 'Pro Anual' }),
        subscription_status: 'active',
        stripe_customer_id: 'cus_stripe_secret_620',
        subscription_id: 'sub_stripe_secret_620',
        systemio_registrado: 1,
        created_at: daysAgo(45),
        last_login_at: daysAgo(1)
      },
      {
        id: 621,
        name: 'Carlos Sin Telefono',
        email: 'carlos.free@cliente-real.test',
        phone: '',
        password_hash: '$2b$10$hash_621',
        role: 'user',
        is_active: 0,
        // plan_limits desactualizado pero la suscripción PRO ya venció -> debe clasificarse como free
        plan_limits: JSON.stringify({ planSlug: 'pro', planName: 'Pro Mensual' }),
        subscription_status: 'active',
        created_at: daysAgo(90),
        last_login_at: null
      },
      {
        id: 622,
        name: 'Sofia Pendiente Cancelacion',
        email: 'sofia.pending@cliente-real.test',
        phone: '+34600123456',
        password_hash: '$2b$10$hash_622',
        role: 'user',
        is_active: 1,
        plan_limits: JSON.stringify({ planSlug: 'pro', planName: 'Pro Mensual' }),
        subscription_status: 'pending_cancellation',
        created_at: daysAgo(20),
        last_login_at: daysAgo(2)
      },
      {
        id: 1,
        name: 'Admin Protegido',
        email: 'admin.privado@aprende.test',
        phone: '+573149998877',
        password_hash: '$2b$10$admin_hash_secret',
        role: 'admin',
        is_active: 1,
        plan_limits: JSON.stringify({ planSlug: 'pro', planName: 'Admin' }),
        subscription_status: 'active',
        created_at: daysAgo(300),
        last_login_at: daysAgo(0)
      }
    ],
    profiles: [
      {
        user_id: 620,
        whatsapp_external_id: '132',
        whatsapp_linked_at: daysAgo(15),
        commercial_note: 'Nota comercial interna confidencial sobre el cliente'
      }
    ],
    subscriptions: [
      // Suscripción antigua vencida + suscripción actual vigente para usuario 620
      {
        id: 1,
        user_id: 620,
        plan_slug: 'pro',
        plan_name: 'Pro Mensual Antiguo',
        periodicity: 'monthly',
        price: 79.0,
        status: 'expired',
        start_date: daysAgo(40),
        expires_at: daysAgo(10),
        created_at: daysAgo(40),
        hotmart_purchase_id: 'HP_HOTMART_PRIVATE_TX_620'
      },
      {
        id: 2,
        user_id: 620,
        plan_slug: 'pro_anual',
        plan_name: 'Pro Anual',
        periodicity: 'annual',
        price: 590.0,
        status: 'active',
        start_date: daysAgo(9),
        expires_at: daysFromNow(355),
        created_at: daysAgo(9),
        hotmart_purchase_id: 'HP_HOTMART_PRIVATE_TX_620',
        subscriber_code: 'SUBSCRIBER_CODE_PRIVATE_620'
      },
      // Usuario 621: suscripción vencida -> debe aparecer como free (no activo PRO)
      {
        id: 3,
        user_id: 621,
        plan_slug: 'pro',
        plan_name: 'Pro Mensual',
        periodicity: 'monthly',
        price: 79.0,
        status: 'active',
        start_date: daysAgo(60),
        expires_at: daysAgo(30),
        created_at: daysAgo(60)
      },
      // Usuario 622: pending_cancellation pero vigente hasta fecha futura -> sigue PRO activo
      {
        id: 4,
        user_id: 622,
        plan_slug: 'pro',
        plan_name: 'Pro Mensual',
        periodicity: 'monthly',
        price: 79.0,
        status: 'pending_cancellation',
        start_date: daysAgo(15),
        expires_at: daysFromNow(15),
        created_at: daysAgo(15)
      }
    ],
    uca: [
      {
        user_id: 620,
        pro_activated_at: daysAgo(40),
        pro_activation_source: 'hotmart',
        pro_plan_slug: 'pro_anual'
      }
    ],
    logs: []
  };
};

const startServer = ({
  env = {},
  dbPool,
  rateLimitPerMin = 120,
  profileRateLimitPerMin = 30,
  lookupRateLimitPerMin = null,
  profileAuditLogger = () => {},
  mountGlobalJson = false,
  trustProxy = false
} = {}) => {
  return new Promise((resolve) => {
    const app = express();
    if (trustProxy !== false) {
      app.set('trust proxy', trustProxy);
    }
    if (mountGlobalJson) {
      app.use(express.json());
    }
    app.use(
      '/api/bi/v1',
      createBiRouter({
        dbPool,
        envProvider: () => env,
        rateLimitPerMin,
        profileRateLimitPerMin,
        lookupRateLimitPerMin,
        profileAuditLogger
      })
    );
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
};

const assertNoCacheAndSecurityHeaders = (res, label) => {
  const cc = String(res.headers.get('cache-control') || '').toLowerCase();
  assert.ok(cc.includes('no-store'), `[${label}] Falta no-store en Cache-Control`);
  assert.ok(cc.includes('no-cache'), `[${label}] Falta no-cache en Cache-Control`);
  assert.ok(cc.includes('private'), `[${label}] Falta private en Cache-Control`);
  assert.equal(res.headers.get('pragma'), 'no-cache', `[${label}] Falta Pragma: no-cache`);
  assert.equal(res.headers.get('expires'), '0', `[${label}] Falta Expires: 0`);
  assert.equal(res.headers.get('surrogate-control'), 'no-store', `[${label}] Falta Surrogate-Control: no-store`);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff', `[${label}] Falta X-Content-Type-Options`);
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer', `[${label}] Falta Referrer-Policy`);
  assert.equal(res.headers.get('access-control-allow-origin'), null, `[${label}] No debe exponer CORS abierto`);
};

const assertZeroForbiddenSecrets = (payload, label) => {
  const text = JSON.stringify(payload);
  for (const trap of FORBIDDEN_SECRET_TRAPS) {
    assert.equal(text.includes(trap), false, `[${label}] Filtración prohibida detectada: ${trap}`);
  }
  assert.equal(
    /"(password|passwordHash|password_hash|stripeCustomerId|stripe_customer_id|subscriptionId|subscription_id|hotmartPurchaseId|hotmart_purchase_id|subscriberCode|subscriber_code|price|amount|commercialNote|commercial_note|notes|strategy_json|gclid|gbraid|wbraid|fbclid)"/i.test(
      text
    ),
    false,
    `[${label}] Clave prohibida (credencial/financiero/proyecto/clickId) presente en JSON`
  );
};

// ============================================================================
// 1. FAIL-CLOSED Y RECHAZO DE TOKEN COMPARTIDO
// ============================================================================

test('Fase 4 BI Profile — Fail-closed (503) sin BI_PROFILE_SERVICE_TOKEN, corto, placeholder o idéntico a BI_API_SERVICE_TOKEN', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  assert.equal(getBiProfileAuthConfig({}).enabled, false);
  assert.equal(getBiProfileAuthConfig({ BI_PROFILE_SERVICE_TOKEN: 'short_token' }).enabled, false);
  assert.equal(
    getBiProfileAuthConfig({ BI_PROFILE_SERVICE_TOKEN: 'change_me_long_placeholder_profile_token_123456' }).enabled,
    false
  );
  // Debe rechazar si es igual al token de reporting BI
  const duplicateCfg = getBiProfileAuthConfig({
    BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
    BI_PROFILE_SERVICE_TOKEN: REPORTING_TOKEN
  });
  assert.equal(duplicateCfg.enabled, false);
  assert.equal(duplicateCfg.reason, 'token_must_be_distinct');

  const auditLogs = [];
  const mockPool = createProfileMockPool(createSampleDataset());

  // Caso A: BI_API_SERVICE_TOKEN configurado pero BI_PROFILE_SERVICE_TOKEN ausente
  // -> Profile debe dar 503 mientras los 6 endpoints BI existentes siguen funcionando normal (200)
  const srvA = await startServer({
    env: { BI_API_SERVICE_TOKEN: REPORTING_TOKEN },
    dbPool: mockPool,
    profileAuditLogger: (e) => auditLogs.push(e)
  });
  try {
    const profileRes = await fetch(`${srvA.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(profileRes.status, 503);
    assertNoCacheAndSecurityHeaders(profileRes, '503-unconfigured');
    const body = await profileRes.json();
    assert.equal(body.code, 'BI_PROFILE_API_DISABLED');

    const healthRes = await fetch(`${srvA.baseUrl}/api/bi/v1/health`, {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(healthRes.status, 200);
  } finally {
    await srvA.close();
  }

  // Caso B: ambos tokens idénticos -> 503 con BI_PROFILE_TOKEN_CONFLICT
  const srvB = await startServer({
    env: {
      BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
      BI_PROFILE_SERVICE_TOKEN: REPORTING_TOKEN
    },
    dbPool: mockPool,
    profileAuditLogger: (e) => auditLogs.push(e)
  });
  try {
    const conflictRes = await fetch(`${srvB.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(conflictRes.status, 503);
    const body = await conflictRes.json();
    assert.equal(body.code, 'BI_PROFILE_TOKEN_CONFLICT');
  } finally {
    await srvB.close();
  }

  assert.equal(auditLogs.length, 2);
  assert.equal(auditLogs[0].outcome, 'disabled');
  assert.equal(auditLogs[1].reason, 'token_must_be_distinct');
});

// ============================================================================
// 2. AISLAMIENTO ESTRICTO DE CREDENCIALES (BIDIRECCIONAL + RECHAZO DE JWT ADMIN)
// ============================================================================

test('Fase 4 BI Profile — Aislamiento bidireccional: reporting token NO accede a perfil, profile token NO accede a los 6 endpoints BI, y JWT admin es rechazado', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  const auditLogs = [];
  const mockPool = createProfileMockPool(createSampleDataset());
  const srv = await startServer({
    env: {
      BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
      BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
    },
    dbPool: mockPool,
    profileAuditLogger: (e) => auditLogs.push(e)
  });

  try {
    // 1. Token de reporting (Bearer y X-BI-Service-Token) rechazado en /users/:id/profile
    const r1 = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(r1.status, 401);
    assertNoCacheAndSecurityHeaders(r1, '401-reporting-token');

    const r2 = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { 'X-BI-Service-Token': REPORTING_TOKEN }
    });
    assert.equal(r2.status, 401);

    // 2. Token de perfil enviado en X-BI-Service-Token (header equivocado) -> 401
    const r3 = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { 'X-BI-Service-Token': PROFILE_TOKEN }
    });
    assert.equal(r3.status, 401);

    // 3. JWT válido de administrador -> 401
    const adminJwt = jwt.sign({ id: 1, role: 'admin', email: 'admin.privado@aprende.test' }, JWT_SECRET, {
      expiresIn: '1h'
    });
    const r4 = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { Authorization: `Bearer ${adminJwt}` }
    });
    assert.equal(r4.status, 401);

    // 4. Token en query string -> rechazado (401)
    const r5 = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile?token=${PROFILE_TOKEN}`);
    assert.equal(r5.status, 401);

    // 5. Token de perfil rechazado (401) en TODOS los 6 endpoints empresariales BI existentes
    const reportingEndpoints = [
      '/api/bi/v1/health',
      '/api/bi/v1/summary',
      '/api/bi/v1/users',
      '/api/bi/v1/acquisition',
      '/api/bi/v1/activation',
      '/api/bi/v1/dreamhost'
    ];
    for (const ep of reportingEndpoints) {
      const res = await fetch(`${srv.baseUrl}${ep}`, {
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
      });
      assert.equal(res.status, 401, `BI_PROFILE_SERVICE_TOKEN no debe acceder a ${ep}`);
    }

    // 6. Confirmar que el token de reporting sigue funcionando en los 6 endpoints existentes
    const okUsers = await fetch(`${srv.baseUrl}/api/bi/v1/users`, {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(okUsers.status, 200);
    const okUsersBody = await okUsers.json();
    assert.equal(okUsersBody.meta.piiExcluded, true);
    assert.equal(JSON.stringify(okUsersBody).includes('laura.mendez@cliente-real.test'), false);
  } finally {
    await srv.close();
  }

  // Verificar que los logs de auditoría jamás contienen el token ni PII
  const serializedLogs = JSON.stringify(auditLogs);
  assert.equal(serializedLogs.includes(REPORTING_TOKEN), false);
  assert.equal(serializedLogs.includes(PROFILE_TOKEN), false);
});

// ============================================================================
// 3. MINIMIZACIÓN POR DEFECTO, OPT-IN EXPLÍCITO, CONSENTIMIENTO Y SOLO LECTURA
// ============================================================================

test('Fase 4 BI Profile — Minimización por defecto, opt-in explícito de email/phone, separación de consentimiento comercial y 0 datos prohibidos', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  const auditLogs = [];
  const mockPool = createProfileMockPool(createSampleDataset());
  const srv = await startServer({
    env: {
      BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
      BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
    },
    dbPool: mockPool,
    profileAuditLogger: (e) => auditLogs.push(e)
  });

  try {
    // A. Consulta por defecto (sin includeEmail ni includePhone)
    const defaultRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(defaultRes.status, 200);
    assertNoCacheAndSecurityHeaders(defaultRes, '200-default');
    const defaultBody = await defaultRes.json();
    assertZeroForbiddenSecrets(defaultBody, '200-default');

    assert.equal(defaultBody.meta.scope, 'single_user');
    assert.equal(defaultBody.meta.readOnly, true);
    assert.deepEqual(defaultBody.meta.dataMinimization, {
      emailRequested: false,
      emailIncluded: false,
      phoneRequested: false,
      phoneIncluded: false
    });

    assert.equal(defaultBody.user.id, 620);
    assert.equal(defaultBody.user.name, 'Laura Mendez Comercial');
    assert.equal(defaultBody.user.whatsappExternalId, '132');
    assert.equal(defaultBody.user.accountStatus.isActive, true);
    assert.equal(defaultBody.user.accountStatus.status, 'active');
    assert.equal(defaultBody.user.plan.tier, 'pro');
    assert.equal(defaultBody.user.plan.isActivePro, true);
    assert.equal(defaultBody.user.plan.currentPlanSlug, 'pro_anual');
    assert.equal(defaultBody.user.plan.currentPlanName, 'Pro Anual');
    assert.equal(defaultBody.user.plan.proActivationSource, 'hotmart');
    assert.ok(defaultBody.user.registeredAt);
    assert.ok(defaultBody.user.lastLoginAt);

    // Email y teléfono NO deben estar presentes por defecto ni en JSON ni en SQL
    assert.equal(Object.prototype.hasOwnProperty.call(defaultBody.user, 'email'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(defaultBody.user, 'phone'), false);
    assert.equal(JSON.stringify(defaultBody).includes('laura.mendez@cliente-real.test'), false);
    assert.equal(JSON.stringify(defaultBody).includes('+573001112233'), false);

    const userSelectQueryDefault = mockPool.executedQueries.find((q) =>
      /FROM\s+users\s+u\s+WHERE\s+u\.id\s*=\s*\?/i.test(q.sql)
    );
    assert.ok(userSelectQueryDefault);
    assert.equal(/\bu\.email\b/i.test(userSelectQueryDefault.sql), false);
    assert.equal(/\bu\.phone\b/i.test(userSelectQueryDefault.sql), false);

    // Consentimiento comercial siempre 'unknown' (no confundido con atribución ni systemio_registrado)
    assert.equal(defaultBody.user.commercialCommunicationsConsent.status, 'unknown');
    assert.equal(defaultBody.user.commercialCommunicationsConsent.recorded, false);
    assert.equal(defaultBody.user.commercialCommunicationsConsent.source, null);

    // B. Solicitud explícita solo de email (?includeEmail=true)
    const emailRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile?includeEmail=true`, {
      headers: { 'X-BI-Profile-Token': PROFILE_TOKEN }
    });
    assert.equal(emailRes.status, 200);
    const emailBody = await emailRes.json();
    assertZeroForbiddenSecrets(emailBody, '200-email');
    assert.equal(emailBody.user.email, 'laura.mendez@cliente-real.test');
    assert.equal(Object.prototype.hasOwnProperty.call(emailBody.user, 'phone'), false);
    assert.deepEqual(emailBody.meta.dataMinimization, {
      emailRequested: true,
      emailIncluded: true,
      phoneRequested: false,
      phoneIncluded: false
    });

    // C. Solicitud explícita de email y teléfono (?include=email,phone)
    const bothRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile?include=email,phone`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(bothRes.status, 200);
    const bothBody = await bothRes.json();
    assertZeroForbiddenSecrets(bothBody, '200-both');
    assert.equal(bothBody.user.email, 'laura.mendez@cliente-real.test');
    assert.equal(bothBody.user.phone, '+573001112233');
    assert.deepEqual(bothBody.meta.dataMinimization, {
      emailRequested: true,
      emailIncluded: true,
      phoneRequested: true,
      phoneIncluded: true
    });

    // D. Usuario sin teléfono y con suscripción PRO vencida (id=621)
    const expiredRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/621/profile?includePhone=true`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(expiredRes.status, 200);
    const expiredBody = await expiredRes.json();
    assert.equal(expiredBody.user.phone, null);
    assert.equal(expiredBody.user.accountStatus.isActive, false);
    assert.equal(expiredBody.user.accountStatus.status, 'inactive');
    assert.equal(expiredBody.user.plan.tier, 'free');
    assert.equal(expiredBody.user.plan.isActivePro, false);
    assert.equal(expiredBody.user.plan.hasProActivation, true);
    assert.equal(expiredBody.meta.dataMinimization.phoneRequested, true);
    assert.equal(expiredBody.meta.dataMinimization.phoneIncluded, false);

    // E. Usuario pending_cancellation dentro de vigencia (id=622) -> sigue PRO activo
    const pendingCancelRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/622/profile`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(pendingCancelRes.status, 200);
    const pendingCancelBody = await pendingCancelRes.json();
    assert.equal(pendingCancelBody.user.plan.tier, 'pro');
    assert.equal(pendingCancelBody.user.plan.isActivePro, true);
    assert.equal(pendingCancelBody.user.plan.subscriptionStatus, 'pending_cancellation');

    // F. Métodos de escritura rechazados con 405 Method Not Allowed
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const mRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
        method,
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
      });
      assert.equal(mRes.status, 405, `Método ${method} debe ser rechazado con 405`);
      assert.equal(mRes.headers.get('allow'), 'GET, HEAD');
      assertNoCacheAndSecurityHeaders(mRes, `405-${method}`);
    }
  } finally {
    await srv.close();
  }

  // Verificar auditoría técnica: 0 PII, 0 credenciales, metadatos técnicos completos
  const auditText = JSON.stringify(auditLogs);
  assert.equal(auditText.includes('Laura Mendez'), false, 'Log de auditoría no debe contener nombre');
  assert.equal(auditText.includes('laura.mendez@cliente-real.test'), false, 'Log de auditoría no debe contener email');
  assert.equal(auditText.includes('+573001112233'), false, 'Log de auditoría no debe contener teléfono');
  assert.equal(auditText.includes(PROFILE_TOKEN), false, 'Log de auditoría no debe contener token');

  const grantedDefaultLog = auditLogs.find((l) => l.statusCode === 200 && l.targetUserId === 620 && !l.requestedFields.email);
  assert.ok(grantedDefaultLog);
  assert.equal(grantedDefaultLog.outcome, 'granted');
  assert.deepEqual(grantedDefaultLog.requestedFields, { email: false, phone: false });
  assert.deepEqual(grantedDefaultLog.returnedFields, { email: false, phone: false });
  assert.ok(grantedDefaultLog.clientIpHash && grantedDefaultLog.clientIpHash.length === 16);

  const grantedBothLog = auditLogs.find(
    (l) => l.statusCode === 200 && l.targetUserId === 620 && l.requestedFields.email && l.requestedFields.phone
  );
  assert.ok(grantedBothLog);
  assert.deepEqual(grantedBothLog.returnedFields, { email: true, phone: true });
});

// ============================================================================
// 4. ANTI-EXPORTACIÓN MASIVA, EXCLUSIÓN DE ADMINS, VALIDACIÓN Y RATE LIMITING
// ============================================================================

test('Fase 4 BI Profile — Bloquea consultas multiusuario/masivas (400), oculta cuentas admin (404) y aplica rate limit dedicado (429)', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  // Pruebas unitarias de parseProfileUserId y parseProfileQueryOptions
  assert.equal(parseProfileUserId('620'), 620);
  for (const badId of ['0', '-5', '620,621', 'all', '*', '620.5', '0620', '620 OR 1=1', '']) {
    assert.throws(() => parseProfileUserId(badId), BiProfileValidationError);
  }
  for (const badQuery of [
    { ids: '620,621' },
    { userIds: '620,621' },
    { limit: '50' },
    { page: '1' },
    { export: 'csv' },
    { email: 'laura.mendez@cliente-real.test' },
    { include: 'password' },
    { include: 'email,phone,password' },
    { includeEmail: 'yes_please' }
  ]) {
    assert.throws(() => parseProfileQueryOptions(badQuery), BiProfileValidationError);
  }

  const auditLogs = [];
  const mockPool = createProfileMockPool(createSampleDataset());
  const srv = await startServer({
    env: {
      BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
      BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
    },
    dbPool: mockPool,
    profileRateLimitPerMin: 5,
    rateLimitPerMin: 100,
    profileAuditLogger: (e) => auditLogs.push(e)
  });

  try {
    // 1. Intento de múltiples IDs en ruta -> 400
    const bulkIdRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/620,621/profile`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(bulkIdRes.status, 400);
    assertNoCacheAndSecurityHeaders(bulkIdRes, '400-bulk-id');

    // 2. Intento de parámetro masivo -> 400
    const bulkParamRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile?ids=620,621`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(bulkParamRes.status, 400);

    // 3. Cuenta admin (id=1) -> 404 indistinguible de usuario inexistente (id=999999)
    const adminRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/1/profile?includeEmail=true&includePhone=true`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(adminRes.status, 404);
    const adminBody = await adminRes.json();

    const missingRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/999999/profile`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(missingRes.status, 404);
    const missingBody = await missingRes.json();
    assert.deepEqual(adminBody, missingBody);

    // 4. 5ª petición OK -> 6ª petición debe devolver 429 en perfil, mientras reporting sigue en 200
    const ok5 = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(ok5.status, 200);

    const limited6 = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(limited6.status, 429);
    assert.ok(limited6.headers.get('retry-after'));
    assertNoCacheAndSecurityHeaders(limited6, '429-rate-limit');

    // El rate limit del endpoint de perfil NO bloquea los 6 endpoints de reporting BI
    const reportingStillOk = await fetch(`${srv.baseUrl}/api/bi/v1/health`, {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(reportingStillOk.status, 200);
  } finally {
    await srv.close();
  }

  // Verificar que los logs nunca registran rutas inválidas crudas ni datos admin
  const auditText = JSON.stringify(auditLogs);
  assert.equal(auditText.includes('620,621'), false);
  assert.equal(auditText.includes('admin.privado@aprende.test'), false);
  assert.ok(auditLogs.some((l) => l.statusCode === 429 && l.outcome === 'rate_limited'));
});

// ============================================================================
// 5. POST /api/bi/v1/users/lookup — COINCIDENCIA EXACTA, COLLATION Y MINIMALISMO
// ============================================================================

test('Fase 4 BI Lookup — Coincidencia exacta (mayúsculas/tildes bajo utf8mb4_unicode_ci), respuesta minimalista {userId} y exclusión de admin', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  const dataset = createSampleDataset();
  // Usuario registrado desde /register preservando mayúsculas mixtas
  dataset.users.push({
    id: 623,
    name: 'Elena Registro Mixto',
    email: 'Elena.Navarro@Cliente-Real.Test',
    phone: '+34611222333',
    role: 'user',
    is_active: 1,
    created_at: new Date().toISOString()
  });
  // Usuario con tilde para verificar defensa frente a insensibilidad a acentos de utf8mb4_unicode_ci
  dataset.users.push({
    id: 624,
    name: 'Jose Con Tilde',
    email: 'josé.acento@cliente-real.test',
    phone: null,
    role: 'user',
    is_active: 1,
    created_at: new Date().toISOString()
  });

  const auditLogs = [];
  const mockPool = createProfileMockPool(dataset);
  const srv = await startServer({
    env: {
      BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
      BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
    },
    dbPool: mockPool,
    lookupRateLimitPerMin: 50,
    profileAuditLogger: (e) => auditLogs.push(e)
  });

  try {
    // 1. Coincidencia exacta estándar (minúsculas)
    const exactRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
    });
    assert.equal(exactRes.status, 200);
    assertNoCacheAndSecurityHeaders(exactRes, 'lookup-200-exact');
    assert.equal(exactRes.headers.get('x-bi-profile-scope'), 'single-user-lookup');
    const exactBody = await exactRes.json();
    assert.deepEqual(exactBody, { userId: 620 });
    assert.deepEqual(Object.keys(exactBody), ['userId']);

    // 2. Usuario registrado con mayúsculas mixtas en /register + consulta con espacios laterales y mayúsculas
    const mixedCaseRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        'X-BI-Profile-Token': PROFILE_TOKEN,
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({ email: '  ELENA.NAVARRO@CLIENTE-REAL.TEST  ' })
    });
    assert.equal(mixedCaseRes.status, 200);
    assert.deepEqual(await mixedCaseRes.json(), { userId: 623 });

    // 3. Defensa frente a utf8mb4_unicode_ci: buscar sin tilde NO debe coincidir con correo con tilde
    const noAccentRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: 'jose.acento@cliente-real.test' })
    });
    assert.equal(noAccentRes.status, 404);
    const noAccentBody = await noAccentRes.json();
    assert.equal(noAccentBody.code, 'BI_PROFILE_USER_NOT_FOUND');

    // Buscar exactamente CON tilde sí resuelve el ID correcto
    const withAccentRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: 'josé.acento@cliente-real.test' })
    });
    assert.equal(withAccentRes.status, 200);
    assert.deepEqual(await withAccentRes.json(), { userId: 624 });

    // 4. Cuenta admin -> 404 exactamente idéntico a correo inexistente
    const adminRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: 'admin.privado@aprende.test' })
    });
    assert.equal(adminRes.status, 404);
    const adminBody = await adminRes.json();

    const missingRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: 'inexistente.total@cliente-real.test' })
    });
    assert.equal(missingRes.status, 404);
    const missingBody = await missingRes.json();
    assert.deepEqual(adminBody, missingBody);

    // 5. Verificar SQL 100 % parametrizado, exacto (= ?), sin LIKE ni IN, solo SELECT
    const lookupQueries = mockPool.executedQueries.filter((q) =>
      /FROM\s+users\s+WHERE\s+email\s*=\s*\?/i.test(q.sql)
    );
    assert.equal(lookupQueries.length, 6);
    for (const q of lookupQueries) {
      assert.equal(/\bLIKE\b/i.test(q.sql), false);
      assert.equal(/\bIN\s*\(/i.test(q.sql), false);
      assert.equal(/LIMIT\s+2\b/i.test(q.sql), true);
      assert.equal(q.params.length, 1);
    }

    // 6. Los 7 endpoints previos siguen intactos
    const profileRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(profileRes.status, 200);

    const healthRes = await fetch(`${srv.baseUrl}/api/bi/v1/health`, {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(healthRes.status, 200);
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 6. POST /api/bi/v1/users/lookup — ANTI-PARCIALES, ANTI-MASIVO, VALIDACIÓN Y 405
// ============================================================================

test('Fase 4 BI Lookup — Rechaza búsquedas parciales, lotes, parámetros en URL, JSON inválido, >1024B y métodos distintos de POST', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  // Pruebas unitarias directas de parseLookupEmailPayload
  assert.equal(
    parseLookupEmailPayload({
      body: { email: '  Usuario.Test@Dominio.Org  ' },
      query: {},
      contentType: 'application/json'
    }),
    'usuario.test@dominio.org'
  );

  for (const invalidEmail of [
    '',
    'laura',
    '@cliente-real.test',
    'laura@',
    'laura@localhost',
    'laura%@cliente-real.test',
    'laura*@cliente-real.test',
    'laura.mendez@cliente-real.test,carlos.free@cliente-real.test',
    'laura.mendez@cliente-real.test;carlos.free@cliente-real.test',
    'laura mendez@cliente-real.test',
    'laura..mendez@cliente-real.test',
    '.laura@cliente-real.test',
    'laura.@cliente-real.test',
    'laura@-cliente.test',
    'laura@cliente-.test',
    'laura@cliente-real.test\r\nX-Injected: 1',
    `a${'b'.repeat(250)}@cliente-real.test`
  ]) {
    assert.throws(
      () =>
        parseLookupEmailPayload({
          body: { email: invalidEmail },
          query: {},
          contentType: 'application/json'
        }),
      BiProfileValidationError,
      `Debe rechazar correo inválido/parcial: ${JSON.stringify(invalidEmail)}`
    );
  }

  const auditLogs = [];
  const mockPool = createProfileMockPool(createSampleDataset());
  const srv = await startServer({
    env: {
      BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
      BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
    },
    dbPool: mockPool,
    lookupRateLimitPerMin: 100,
    profileAuditLogger: (e) => auditLogs.push(e)
  });

  try {
    // 1. Métodos no permitidos -> 405 con Allow: POST
    for (const method of ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE']) {
      const mRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method,
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
      });
      assert.equal(mRes.status, 405, `Método ${method} debe devolver 405`);
      assert.equal(mRes.headers.get('allow'), 'POST');
      assertNoCacheAndSecurityHeaders(mRes, `lookup-405-${method}`);
    }

    // 2. Parámetro en URL (?email=... o cualquier otro) -> 400
    for (const qs of ['?email=laura.mendez@cliente-real.test', '?limit=10', '?includeEmail=true']) {
      const qsRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup${qs}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PROFILE_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
      });
      assert.equal(qsRes.status, 400);
      const qsBody = await qsRes.json();
      assert.equal(qsBody.code, 'BI_PROFILE_UNSUPPORTED_PARAMETER');
      assert.equal(JSON.stringify(qsBody).includes('laura.mendez@cliente-real.test'), false);
    }

    // 3. Content-Type distinto de application/json -> 400
    const badCtRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'text/plain'
      },
      body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
    });
    assert.equal(badCtRes.status, 400);
    assert.equal((await badCtRes.json()).code, 'BI_PROFILE_INVALID_CONTENT_TYPE');

    // 4. Lotes / claves extra / tipos inválidos -> 400 sin reflejar datos
    const badPayloads = [
      [{ email: 'laura.mendez@cliente-real.test' }],
      { emails: ['laura.mendez@cliente-real.test', 'carlos.free@cliente-real.test'] },
      { email: ['laura.mendez@cliente-real.test'] },
      { email: 'laura.mendez@cliente-real.test', limit: 10 },
      { email: '%@cliente-real.test' },
      { email: 'cliente-real.test' },
      {}
    ];
    for (const payload of badPayloads) {
      const res = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PROFILE_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(JSON.stringify(body).includes('laura.mendez'), false);
      assert.equal(JSON.stringify(body).includes('cliente-real.test'), false);
    }

    // 5. JSON malformado -> 400 BI_PROFILE_INVALID_PAYLOAD sin volcar cuerpo
    const malformedRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: '{"email": "secreto.malformado@cliente-real.test'
    });
    assert.equal(malformedRes.status, 400);
    const malformedBody = await malformedRes.json();
    assert.equal(malformedBody.code, 'BI_PROFILE_INVALID_PAYLOAD');
    assert.equal(JSON.stringify(malformedBody).includes('secreto.malformado'), false);

    // 6. Payload > 1024 bytes -> 400 BI_PROFILE_PAYLOAD_TOO_LARGE
    const oversizedBody = JSON.stringify({
      email: 'laura.mendez@cliente-real.test',
      padding: 'x'.repeat(LOOKUP_MAX_BODY_BYTES + 128)
    });
    const largeRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: oversizedBody
    });
    assert.equal(largeRes.status, 400);
    assert.equal((await largeRes.json()).code, 'BI_PROFILE_PAYLOAD_TOO_LARGE');

    // Ninguna de las peticiones rechazadas debe haber tocado MySQL
    assert.equal(mockPool.executedQueries.length, 0);
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 7. POST /api/bi/v1/users/lookup — AISLAMIENTO DE CREDENCIALES Y RATE LIMIT (15/MIN)
// ============================================================================

test('Fase 4 BI Lookup — Exige BI_PROFILE_SERVICE_TOKEN (rechaza BI_API_SERVICE_TOKEN y JWT admin), fail-closed 503 y rate limit default de 15 req/min independiente', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  // A. Fail-closed (503) cuando falta BI_PROFILE_SERVICE_TOKEN o coincide con BI_API_SERVICE_TOKEN
  for (const envCase of [
    { BI_API_SERVICE_TOKEN: REPORTING_TOKEN },
    { BI_API_SERVICE_TOKEN: REPORTING_TOKEN, BI_PROFILE_SERVICE_TOKEN: REPORTING_TOKEN }
  ]) {
    const srvDisabled = await startServer({
      env: envCase,
      dbPool: createProfileMockPool(createSampleDataset())
    });
    try {
      const res = await fetch(`${srvDisabled.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PROFILE_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
      });
      assert.equal(res.status, 503);
      assertNoCacheAndSecurityHeaders(res, 'lookup-503');
    } finally {
      await srvDisabled.close();
    }
  }

  // B. Rechazo de credenciales ajenas (401) + límite predeterminado exacto de 15 req/min
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  const adminJwt = jwt.sign({ id: 1, email: 'admin.privado@aprende.test', role: 'admin' }, JWT_SECRET, {
    expiresIn: '1h'
  });

  const srv = await startServer({
    env: {
      BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
      BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
    },
    dbPool: createProfileMockPool(createSampleDataset()),
    // Sin override: valida exactamente DEFAULT_BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN === 15
    lookupRateLimitPerMin: null,
    profileRateLimitPerMin: 30,
    rateLimitPerMin: 120
  });

  try {
    assert.equal(DEFAULT_BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN, 15);

    // 3 intentos con credenciales indebidas -> 401 (también consumen cuota de lookup para frenar fuerza bruta)
    const unauthHeadersList = [
      { Authorization: `Bearer ${REPORTING_TOKEN}`, 'Content-Type': 'application/json' },
      { 'X-BI-Service-Token': PROFILE_TOKEN, 'Content-Type': 'application/json' },
      { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' }
    ];
    for (const headers of unauthHeadersList) {
      const res = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
      });
      assert.equal(res.status, 401);
      assertNoCacheAndSecurityHeaders(res, 'lookup-401');
    }

    // Completar hasta 15 peticiones dentro de la ventana (quedan 12)
    for (let i = 0; i < 12; i += 1) {
      const okRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PROFILE_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('x-ratelimit-limit'), '15');
    }

    // Petición #16 dentro del mismo minuto -> 429 con Retry-After
    const limitedRes = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
    });
    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.headers.get('x-ratelimit-limit'), '15');
    assert.equal(limitedRes.headers.get('x-ratelimit-remaining'), '0');
    assert.ok(limitedRes.headers.get('retry-after'));
    assertNoCacheAndSecurityHeaders(limitedRes, 'lookup-429');

    // Aislamiento de cubetas: GET /users/:id/profile y GET /health siguen en 200
    const profileStillOk = await fetch(`${srv.baseUrl}/api/bi/v1/users/620/profile`, {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(profileStillOk.status, 200);

    const reportingStillOk = await fetch(`${srv.baseUrl}/api/bi/v1/health`, {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(reportingStillOk.status, 200);
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 8. POST /api/bi/v1/users/lookup — CERO CORREOS Y CERO CUERPOS EN LOGS
// ============================================================================

test('Fase 4 BI Lookup — Garantía estricta de cero correos y cero cuerpos en logs de auditoría y consola (200/400/404/405/429/500)', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  const CANARY_SECRETS = [
    'laura.mendez@cliente-real.test',
    'canario.noexiste@secreto-log.test',
    'canario.malformado@secreto-log.test',
    'canario.oversize@secreto-log.test',
    'canario.dberror@secreto-log.test',
    'secreto-log.test',
    'super_secret_payload_marker',
    PROFILE_TOKEN,
    REPORTING_TOKEN
  ];

  const auditLogs = [];
  const capturedConsole = [];
  const origInfo = console.info;
  const origError = console.error;
  const origWarn = console.warn;
  const origLog = console.log;

  const capture = (...args) => {
    capturedConsole.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };

  console.info = capture;
  console.error = capture;
  console.warn = capture;
  console.log = capture;

  try {
    // Escenarios 200, 404, 400 (malformado, oversize, query), 405 y 429
    const srv = await startServer({
      env: {
        BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
        BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
      },
      dbPool: createProfileMockPool(createSampleDataset()),
      lookupRateLimitPerMin: 5,
      profileAuditLogger: (e) => auditLogs.push(e)
    });

    try {
      // 405
      await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
      });
      // 200
      await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
      });
      // 404
      await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'canario.noexiste@secreto-log.test' })
      });
      // 400 JSON malformado con correo trampa
      await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'Content-Type': 'application/json' },
        body: '{"email": "canario.malformado@secreto-log.test", "extra": "super_secret_payload_marker'
      });
      // 400 Oversize con correo trampa
      await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'canario.oversize@secreto-log.test',
          pad: 'super_secret_payload_marker'.repeat(60)
        })
      });
      // 400 Query string
      await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup?email=canario.noexiste@secreto-log.test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'canario.noexiste@secreto-log.test' })
      });
      // 429
      await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'canario.noexiste@secreto-log.test' })
      });
    } finally {
      await srv.close();
    }

    // Escenario 500 simulando error SQL cuyo `message` incluye el correo (solo debe registrarse `err.code`)
    resetBiProfileRateLimitStore();
    const dbErr = new Error("Simulated SQL failure mentioning 'canario.dberror@secreto-log.test'");
    dbErr.code = 'ECONNRESET';
    const srvErr = await startServer({
      env: {
        BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
        BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
      },
      dbPool: createProfileMockPool({
        ...createSampleDataset(),
        failLookupWithError: dbErr
      }),
      lookupRateLimitPerMin: 10,
      profileAuditLogger: (e) => auditLogs.push(e)
    });

    try {
      const errRes = await fetch(`${srvErr.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'canario.dberror@secreto-log.test' })
      });
      assert.equal(errRes.status, 500);
      const errBody = await errRes.json();
      assert.equal(errBody.code, 'BI_PROFILE_INTERNAL_ERROR');
      assert.equal(JSON.stringify(errBody).includes('canario.dberror'), false);
    } finally {
      await srvErr.close();
    }
  } finally {
    console.info = origInfo;
    console.error = origError;
    console.warn = origWarn;
    console.log = origLog;
  }

  const allAuditText = JSON.stringify(auditLogs);
  const allConsoleText = capturedConsole.join('\n');

  for (const secret of CANARY_SECRETS) {
    assert.equal(allAuditText.includes(secret), false, `El log de auditoría filtró un dato prohibido: ${secret}`);
    assert.equal(allConsoleText.includes(secret), false, `La salida de consola filtró un dato prohibido: ${secret}`);
  }

  // Confirmar estructura técnica de auditoría (solo metadatos seguros)
  assert.ok(auditLogs.some((l) => l.event === 'bi_user_email_lookup' && l.statusCode === 200 && l.matched === true && l.targetUserId === 620));
  assert.ok(auditLogs.some((l) => l.event === 'bi_user_email_lookup' && l.statusCode === 404 && l.matched === false && l.targetUserId === null));
  assert.ok(auditLogs.some((l) => l.event === 'bi_user_email_lookup' && l.statusCode === 400 && l.reason === 'BI_PROFILE_INVALID_PAYLOAD'));
  assert.ok(auditLogs.some((l) => l.event === 'bi_user_email_lookup' && l.statusCode === 400 && l.reason === 'BI_PROFILE_PAYLOAD_TOO_LARGE'));
  assert.ok(auditLogs.some((l) => l.event === 'bi_user_email_lookup' && l.statusCode === 429 && l.outcome === 'rate_limited'));
  assert.ok(auditLogs.some((l) => l.event === 'bi_user_email_lookup' && l.statusCode === 500 && l.reason === 'ECONNRESET'));
});

// ============================================================================
// 9. POST /api/bi/v1/users/lookup — IMPOSIBILIDAD DE EVADIR RATE LIMIT CON X-FORWARDED-FOR
// ============================================================================

test('Fase 4 BI Lookup — X-Forwarded-For rotado no permite eludir el rate limiting (con trust proxy=1, trust proxy=true o sin proxy)', async () => {
  // Escenario A: Detrás de Google Cloud Run (trust proxy = 1 y también defensa en profundidad con trust proxy = true).
  // Un atacante sin token rota el primer IP de X-Forwarded-For mientras GFE añade la IP real a la derecha.
  for (const trustProxySetting of [1, true]) {
    resetBiRateLimitStore();
    resetBiProfileRateLimitStore();

    const srv = await startServer({
      env: {
        BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
        BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
      },
      dbPool: createProfileMockPool(createSampleDataset()),
      lookupRateLimitPerMin: null, // 15 req/min default
      trustProxy: trustProxySetting
    });

    try {
      for (let i = 1; i <= 15; i += 1) {
        const res = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token_invalido_intento_fuerza_bruta',
            'Content-Type': 'application/json',
            'X-Forwarded-For': `198.51.100.${i}, 203.0.113.9`
          },
          body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
        });
        assert.equal(res.status, 401, `trustProxy=${trustProxySetting} intento ${i} debe dar 401`);
      }

      // Intento #16 del mismo atacante rotando X-Forwarded-For -> DEBE ser 429
      const blockedAttacker = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_invalido_intento_fuerza_bruta',
          'Content-Type': 'application/json',
          'X-Forwarded-For': '198.51.100.99, 203.0.113.9'
        },
        body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
      });
      assert.equal(blockedAttacker.status, 429);
      assert.ok(blockedAttacker.headers.get('retry-after'));

      // El tráfico no autenticado desde otra IP NO agotó la cuota del token válido
      const legitClient = await fetch(`${srv.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PROFILE_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.55'
        },
        body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
      });
      assert.equal(legitClient.status, 200);
      assert.deepEqual(await legitClient.json(), { userId: 620 });
    } finally {
      await srv.close();
    }
  }

  // Escenario B: Cliente autenticado que cambia por completo su IP/X-Forwarded-For en cada petición
  // -> la cubeta vinculada al token impide superar las 15 req/min bajo cualquier circunstancia.
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  const srvAuth = await startServer({
    env: {
      BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
      BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
    },
    dbPool: createProfileMockPool(createSampleDataset()),
    lookupRateLimitPerMin: null,
    trustProxy: 1
  });

  try {
    for (let i = 1; i <= 15; i += 1) {
      const res = await fetch(`${srvAuth.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PROFILE_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Forwarded-For': `192.0.2.${i}`
        },
        body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
      });
      assert.equal(res.status, 200);
    }

    const blocked16 = await fetch(`${srvAuth.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PROFILE_TOKEN}`,
        'Content-Type': 'application/json',
        'X-Forwarded-For': '192.0.2.250'
      },
      body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
    });
    assert.equal(blocked16.status, 429);
    assert.equal(blocked16.headers.get('x-ratelimit-remaining'), '0');
    assert.ok(blocked16.headers.get('retry-after'));
  } finally {
    await srvAuth.close();
  }

  // Escenario C: Conexión directa sin proxy (trust proxy = false) -> X-Forwarded-For se ignora por completo.
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();

  const srvDirect = await startServer({
    env: {
      BI_API_SERVICE_TOKEN: REPORTING_TOKEN,
      BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN
    },
    dbPool: createProfileMockPool(createSampleDataset()),
    lookupRateLimitPerMin: null,
    trustProxy: false
  });

  try {
    for (let i = 1; i <= 15; i += 1) {
      const res = await fetch(`${srvDirect.baseUrl}/api/bi/v1/users/lookup`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_invalido_directo',
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${i}`
        },
        body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
      });
      assert.equal(res.status, 401);
    }

    const blockedDirect16 = await fetch(`${srvDirect.baseUrl}/api/bi/v1/users/lookup`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_invalido_directo',
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.200'
      },
      body: JSON.stringify({ email: 'laura.mendez@cliente-real.test' })
    });
    assert.equal(blockedDirect16.status, 429);
  } finally {
    await srvDirect.close();
  }
});


