import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

// Configurar entorno seguro de pruebas antes de cargar módulos
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'phase2_test_secret_with_at_least_48_characters_long_445566';

const { default: express } = await import('express');
const { default: jwt } = await import('jsonwebtoken');
const { default: pool } = await import('../db.js');
const { JWT_SECRET, JWT_ALGORITHM } = await import('../jwtConfig.js');
const sharedLink = await import('../../shared/dreamhostAffiliateLink.js');
const {
  DEFAULT_DREAMHOST_AFFILIATE_BASE_URL,
  DEFAULT_DREAMHOST_HOSTING_GENERIC_URL,
  DREAMHOST_SOURCES,
  DREAMHOST_WHATSAPP_PARAM,
  DREAMHOST_OPAQUE_CODE_PARAM,
  DREAMHOST_WHATSAPP_PENDING_VALUE,
  generateOpaqueReferralCode,
  validateOpaqueReferralCode,
  sanitizeWhatsappExternalId,
  buildDreamhostGenericAffiliateLink,
  buildDreamhostAffiliateLink,
  parseDreamhostTrackingParams,
  resolveDreamhostUserForReconciliation,
  computeOperationsFinancialSummary
} = await import('../commercialTrackingService.js');
const { default: adminRoutes } = await import('../routes/adminRoutes.js');
const { router: authRoutes } = await import('../routes/authRoutes.js');

// ============================================================================
// Mock en memoria de MySQL (100% aislado de producción)
// ============================================================================
const mockDb = {
  nextOpId: 100,
  nextHistoryId: 1,
  subscriptionMutations: 0,
  planLimitMutations: 0,
  users: [
    {
      id: 1,
      name: 'Admin Principal',
      email: 'admin@aprende.test',
      role: 'admin',
      is_active: 1,
      created_at: '2026-01-01 10:00:00',
      last_login_at: '2026-06-01 12:00:00',
      createdsurvey_at: null,
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planName: 'pro', planSlug: 'pro' })
    },
    {
      id: 10,
      name: 'Usuario DreamHost YouTube',
      email: 'cliente.dh@aprende.test',
      role: 'user',
      is_active: 1,
      created_at: '2026-05-01 09:00:00',
      last_login_at: '2026-05-15 10:00:00',
      createdsurvey_at: '2026-05-01 09:10:00',
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planName: 'starter', planSlug: 'starter' })
    },
    {
      id: 11,
      name: 'Otro Usuario',
      email: 'otro@aprende.test',
      role: 'user',
      is_active: 1,
      created_at: '2026-05-02 09:00:00',
      last_login_at: '2026-05-16 10:00:00',
      createdsurvey_at: null,
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planName: 'pro', planSlug: 'pro' })
    },
    {
      id: 12,
      name: 'Visitante Autenticado Hosting',
      email: 'hosting.user@aprende.test',
      role: 'user',
      is_active: 1,
      created_at: '2026-06-01 09:00:00',
      last_login_at: '2026-06-02 10:00:00',
      createdsurvey_at: null,
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planName: 'starter', planSlug: 'starter' })
    }
  ],
  attributions: new Map([
    [
      '10',
      {
        id: 1,
        user_id: 10,
        acquisition_channel: 'youtube_ads',
        first_touch_channel: 'youtube_ads',
        last_touch_channel: 'whatsapp',
        last_paid_touch_channel: 'youtube_ads',
        consent_status: 'granted',
        consent_updated_at: '2026-05-01 09:00:00',
        consent_policy_version: '2026-01',
        revoked_at: null,
        first_utm_source: 'youtube',
        first_utm_medium: 'cpc',
        first_utm_campaign: 'camp_yt_2026',
        first_ad_id: 'ad_yt_99',
        last_paid_utm_source: 'youtube',
        last_paid_utm_medium: 'cpc',
        last_paid_utm_campaign: 'camp_yt_2026',
        last_paid_ad_id: 'ad_yt_99',
        last_utm_source: 'whatsapp',
        created_at: '2026-05-01 09:00:00',
        updated_at: '2026-05-01 09:00:00'
      }
    ]
  ]),
  subscriptions: [
    {
      id: 501,
      user_id: 10,
      plan_slug: 'pro',
      plan_name: 'Plan PRO Convenio',
      periodicity: 'Anual',
      status: 'active',
      start_date: '2026-05-20 12:00:00',
      created_at: '2026-05-20 12:00:00',
      hotmart_purchase_id: null,
      tracking_parameters: JSON.stringify({ source: 'manual' })
    },
    {
      id: 502,
      user_id: 11,
      plan_slug: 'pro',
      plan_name: 'Plan PRO Otro',
      periodicity: 'Anual',
      status: 'active',
      start_date: '2026-05-10 12:00:00',
      created_at: '2026-05-10 12:00:00',
      hotmart_purchase_id: null,
      tracking_parameters: null
    }
  ],
  profiles: new Map(), // user_id (string) -> row
  referralHistory: [], // { id, user_id, referral_code, is_active, created_at, retired_at }
  operations: [],
  logs: []
};

const originalPoolQuery = pool.query.bind(pool);

pool.query = async (sql, params = []) => {
  const normalized = sql.replace(/\s+/g, ' ').trim();

  // Detectar mutaciones prohibidas en suscripciones o plan_limits
  if (/^(INSERT|UPDATE|DELETE)\s+(INTO\s+)?user_subscriptions/i.test(normalized)) {
    mockDb.subscriptionMutations += 1;
  }
  if (/^UPDATE\s+users\s+SET.*plan_limits/i.test(normalized)) {
    mockDb.planLimitMutations += 1;
  }

  // authMiddleware live user lookup
  if (/^SELECT id, email, role, is_active FROM users WHERE id = \? LIMIT 1/i.test(normalized)) {
    const u = mockDb.users.find((x) => String(x.id) === String(params[0]));
    return [u ? [u] : []];
  }

  // User exists check
  if (/^SELECT id FROM users WHERE id = \? LIMIT 1/i.test(normalized)) {
    const u = mockDb.users.find((x) => String(x.id) === String(params[0]));
    return [u ? [{ id: u.id }] : []];
  }

  // getUserCommercialActivity user lookup
  if (/^SELECT id, created_at, last_login_at, createdsurvey_at, subscription_status, plan_limits FROM users WHERE id = \? LIMIT 1/i.test(normalized)) {
    const u = mockDb.users.find((x) => String(x.id) === String(params[0]));
    return [u ? [u] : []];
  }

  // Attribution lookup
  if (/FROM user_attribution WHERE user_id = \? LIMIT 1/i.test(normalized)) {
    const row = mockDb.attributions.get(String(params[0]));
    return [row ? [{ ...row }] : []];
  }

  // Subscription ownership check
  if (/^SELECT id FROM user_subscriptions WHERE id = \? AND user_id = \? LIMIT 1/i.test(normalized)) {
    const s = mockDb.subscriptions.find(
      (x) => String(x.id) === String(params[0]) && String(x.user_id) === String(params[1])
    );
    return [s ? [{ id: s.id }] : []];
  }

  // Subscriptions list by user
  if (/FROM user_subscriptions WHERE user_id = \?/i.test(normalized)) {
    const rows = mockDb.subscriptions.filter((s) => String(s.user_id) === String(params[0]));
    return [rows];
  }

  // user_commercial_profiles lookup by user_id
  if (/FROM user_commercial_profiles WHERE user_id = \? LIMIT 1/i.test(normalized)) {
    const row = mockDb.profiles.get(String(params[0]));
    return [row ? [{ ...row }] : []];
  }

  // Reconciliación: buscar por dreamhost_referral_code activo
  if (/^SELECT user_id FROM user_commercial_profiles WHERE dreamhost_referral_code = \? LIMIT 5/i.test(normalized)) {
    const matches = Array.from(mockDb.profiles.values())
      .filter((p) => p.dreamhost_referral_code === params[0])
      .map((p) => ({ user_id: p.user_id }));
    return [matches];
  }

  // Reconciliación: buscar por whatsapp_external_id
  if (/^SELECT user_id FROM user_commercial_profiles WHERE whatsapp_external_id = \? LIMIT 5/i.test(normalized)) {
    const matches = Array.from(mockDb.profiles.values())
      .filter((p) => p.whatsapp_external_id === params[0])
      .map((p) => ({ user_id: p.user_id }));
    return [matches];
  }

  // Duplicate whatsapp_external_id check
  if (/^SELECT user_id FROM user_commercial_profiles WHERE whatsapp_external_id = \? AND user_id <> \? LIMIT 1/i.test(normalized)) {
    const found = Array.from(mockDb.profiles.values()).find(
      (p) => p.whatsapp_external_id === params[0] && String(p.user_id) !== String(params[1])
    );
    return [found ? [{ user_id: found.user_id }] : []];
  }

  // user_dreamhost_referral_codes: listar por user_id
  if (/FROM user_dreamhost_referral_codes WHERE user_id = \?/i.test(normalized)) {
    const rows = mockDb.referralHistory
      .filter((r) => String(r.user_id) === String(params[0]))
      .sort((a, b) => (b.is_active - a.is_active) || (b.id - a.id));
    return [rows.map((r) => ({ ...r }))];
  }

  // user_dreamhost_referral_codes: buscar por referral_code
  if (/FROM user_dreamhost_referral_codes WHERE referral_code = \?/i.test(normalized)) {
    const rows = mockDb.referralHistory.filter((r) => r.referral_code === params[0]);
    return [rows.map((r) => ({ ...r }))];
  }

  // user_dreamhost_referral_codes: UPSERT
  if (/^INSERT INTO user_dreamhost_referral_codes /i.test(normalized)) {
    const [uid, code, isActive, retiredAt] = params;
    const existing = mockDb.referralHistory.find((r) => r.referral_code === code);
    if (existing) {
      if (String(existing.user_id) !== String(uid)) {
        const err = new Error('Duplicate referral code in history');
        err.code = 'ER_DUP_ENTRY';
        err.errno = 1062;
        throw err;
      }
      existing.is_active = isActive;
      existing.retired_at = retiredAt || existing.retired_at;
    } else {
      mockDb.referralHistory.push({
        id: mockDb.nextHistoryId++,
        user_id: uid,
        referral_code: code,
        is_active: isActive,
        created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
        retired_at: retiredAt
      });
    }
    return [{ affectedRows: 1 }];
  }

  // user_dreamhost_referral_codes: retirar códigos activos previos
  if (/^UPDATE user_dreamhost_referral_codes SET is_active = 0/i.test(normalized)) {
    const [retiredAt, uid] = params;
    for (const r of mockDb.referralHistory) {
      if (String(r.user_id) === String(uid) && r.is_active === 1) {
        r.is_active = 0;
        r.retired_at = r.retired_at || retiredAt;
      }
    }
    return [{ affectedRows: 1 }];
  }

  // UPSERT user_commercial_profiles (WhatsApp contact)
  if (/^INSERT INTO user_commercial_profiles \(user_id, whatsapp_external_id, whatsapp_linked_at/i.test(normalized)) {
    const hasNote = /commercial_note/.test(normalized);
    const uid = params[0];
    const whatsappExternalId = params[1];
    const linkedAt = params[2];
    const commercialNote = hasNote ? params[3] : undefined;
    const nowSql = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const existing = mockDb.profiles.get(String(uid)) || {
      user_id: uid,
      whatsapp_external_id: null,
      whatsapp_linked_at: null,
      dreamhost_referral_code: null,
      dreamhost_referral_created_at: null,
      commercial_note: null,
      created_at: nowSql,
      updated_at: nowSql
    };
    existing.whatsapp_external_id = whatsappExternalId;
    existing.whatsapp_linked_at = whatsappExternalId ? (existing.whatsapp_linked_at || linkedAt) : null;
    if (hasNote) existing.commercial_note = commercialNote;
    existing.updated_at = nowSql;
    mockDb.profiles.set(String(uid), existing);
    return [{ affectedRows: 1 }];
  }

  // UPSERT user_commercial_profiles (DreamHost referral code)
  if (/^INSERT INTO user_commercial_profiles \(user_id, dreamhost_referral_code, dreamhost_referral_created_at\)/i.test(normalized)) {
    const [uid, code, createdAt] = params;
    const isCoalesce = /COALESCE\(dreamhost_referral_code/i.test(normalized);
    const collision = Array.from(mockDb.profiles.values()).find(
      (p) => p.dreamhost_referral_code === code && String(p.user_id) !== String(uid)
    );
    if (collision) {
      const err = new Error('Duplicate referral code');
      err.code = 'ER_DUP_ENTRY';
      err.errno = 1062;
      throw err;
    }
    const nowSql = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const existing = mockDb.profiles.get(String(uid)) || {
      user_id: uid,
      whatsapp_external_id: null,
      whatsapp_linked_at: null,
      dreamhost_referral_code: null,
      dreamhost_referral_created_at: null,
      commercial_note: null,
      created_at: nowSql,
      updated_at: nowSql
    };
    if (isCoalesce) {
      existing.dreamhost_referral_code = existing.dreamhost_referral_code || code;
      existing.dreamhost_referral_created_at = existing.dreamhost_referral_created_at || createdAt;
    } else {
      existing.dreamhost_referral_code = code;
      existing.dreamhost_referral_created_at = createdAt;
    }
    existing.updated_at = nowSql;
    mockDb.profiles.set(String(uid), existing);
    return [{ affectedRows: 1 }];
  }

  // Duplicate external_transaction_id checks
  if (/^SELECT id, user_id FROM dreamhost_operations WHERE external_transaction_id = \? AND id <> \? LIMIT 1/i.test(normalized)) {
    const found = mockDb.operations.find(
      (op) => op.external_transaction_id === params[0] && String(op.id) !== String(params[1])
    );
    return [found ? [{ id: found.id, user_id: found.user_id }] : []];
  }

  if (/^SELECT id, user_id FROM dreamhost_operations WHERE external_transaction_id = \? LIMIT 1/i.test(normalized)) {
    const found = mockDb.operations.find((op) => op.external_transaction_id === params[0]);
    return [found ? [{ id: found.id, user_id: found.user_id }] : []];
  }

  // List dreamhost_operations by user_id
  if (/FROM dreamhost_operations WHERE user_id = \?/i.test(normalized)) {
    const rows = mockDb.operations
      .filter((op) => String(op.user_id) === String(params[0]))
      .sort((a, b) => b.id - a.id);
    return [rows.map((r) => ({ ...r }))];
  }

  // Lookup single operation by id & user_id
  if (/^SELECT \* FROM dreamhost_operations WHERE id = \? AND user_id = \? LIMIT 1/i.test(normalized)) {
    const found = mockDb.operations.find(
      (op) => String(op.id) === String(params[0]) && String(op.user_id) === String(params[1])
    );
    return [found ? [{ ...found }] : []];
  }

  // Lookup single operation by id
  if (/^SELECT \* FROM dreamhost_operations WHERE id = \? LIMIT 1/i.test(normalized)) {
    const found = mockDb.operations.find((op) => String(op.id) === String(params[0]));
    return [found ? [{ ...found }] : []];
  }

  // INSERT INTO dreamhost_operations
  if (/^INSERT INTO dreamhost_operations /i.test(normalized)) {
    if (params[3]) {
      const dup = mockDb.operations.find((op) => op.external_transaction_id === params[3]);
      if (dup) {
        const err = new Error('Duplicate external_transaction_id');
        err.code = 'ER_DUP_ENTRY';
        err.errno = 1062;
        throw err;
      }
    }
    const id = mockDb.nextOpId++;
    const nowSql = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const row = {
      id,
      user_id: params[0],
      referral_code: params[1],
      reported_purchase_date: params[2],
      external_transaction_id: params[3],
      estimated_commission: params[4],
      actual_commission: params[5],
      currency: params[6],
      purchase_verification_status: params[7],
      commission_status: params[8],
      approved_at: params[9],
      paid_at: params[10],
      pro_activation_linked: params[11],
      pro_subscription_id: params[12],
      pro_activation_note: params[13],
      notes: params[14],
      created_by_admin_id: params[15],
      updated_by_admin_id: params[16],
      created_at: nowSql,
      updated_at: nowSql
    };
    mockDb.operations.push(row);
    return [{ insertId: id, affectedRows: 1 }];
  }

  // UPDATE dreamhost_operations
  if (/^UPDATE dreamhost_operations SET /i.test(normalized)) {
    const opId = params[15];
    const uid = params[16];
    const op = mockDb.operations.find((x) => String(x.id) === String(opId) && String(x.user_id) === String(uid));
    if (!op) return [{ affectedRows: 0 }];
    op.referral_code = params[0];
    op.reported_purchase_date = params[1];
    op.external_transaction_id = params[2];
    op.estimated_commission = params[3];
    op.actual_commission = params[4];
    op.currency = params[5];
    op.purchase_verification_status = params[6];
    op.commission_status = params[7];
    op.approved_at = params[8];
    op.paid_at = params[9];
    op.pro_activation_linked = params[10];
    op.pro_subscription_id = params[11];
    op.pro_activation_note = params[12];
    op.notes = params[13];
    op.updated_by_admin_id = params[14];
    op.updated_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
    return [{ affectedRows: 1 }];
  }

  // system_activity_logs insert
  if (/^INSERT INTO system_activity_logs /i.test(normalized)) {
    mockDb.logs.push({ user_id: params[0], action_type: params[1], entity_type: params[2], entity_id: params[3] });
    return [{ insertId: mockDb.logs.length, affectedRows: 1 }];
  }

  return [[]];
};

// ============================================================================
// Servidor Express de pruebas (puerto efímero local)
// ============================================================================
const app = express();
app.use(express.json());
app.use('/api/admin', adminRoutes);
app.use('/api/auth', authRoutes);

let server;
let baseUrl;

const makeToken = (user) =>
  jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: '1h', algorithm: JWT_ALGORITHM }
  );

const reqJson = async (pathUrl, { method = 'GET', token = null, body = undefined } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

test.before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  pool.query = originalPoolQuery;
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ============================================================================
// 1. Estructura oficial de parámetros, paridad frontend/backend y bloqueo PII
// ============================================================================
test('Construcción oficial de enlace DreamHost: aff_sub=WhatsApp/asignar, aff_sub2=código opaco, parámetros fijos y bloqueo de PII', () => {
  const fixedCode = 'amref_658baf13a07f';

  // Caso 1: Con identificador de WhatsApp existente (132)
  const linkWithWa = buildDreamhostAffiliateLink({
    referralCode: fixedCode,
    whatsappExternalId: '132'
  });
  assert.equal(
    linkWithWa,
    'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=AprendeMark&url_id=146&aff_sub=132&aff_sub2=amref_658baf13a07f'
  );

  // Caso 2: Sin identificador de WhatsApp -> aff_sub=asignar y aff_sub2=código opaco
  const linkWithoutWa = buildDreamhostAffiliateLink({
    referralCode: fixedCode,
    whatsappExternalId: null
  });
  assert.equal(
    linkWithoutWa,
    'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=AprendeMark&url_id=146&aff_sub=asignar&aff_sub2=amref_658baf13a07f'
  );

  // Paridad exacta entre módulo centralizado (usado por frontend y botón Copiar) y backend
  assert.equal(
    sharedLink.buildDreamhostAffiliateLink({ referralCode: fixedCode, whatsappExternalId: '132' }),
    linkWithWa
  );
  assert.equal(
    sharedLink.buildDreamhostAffiliateLink({ referralCode: fixedCode, whatsappExternalId: null }),
    linkWithoutWa
  );

  // Preservación explícita de offer_id, aff_id, source, url_id
  const parsed = new URL(linkWithWa);
  assert.equal(parsed.origin + parsed.pathname, 'https://click.dreamhost.com/aff_c');
  assert.equal(parsed.searchParams.get('offer_id'), '8');
  assert.equal(parsed.searchParams.get('aff_id'), '3330');
  assert.equal(parsed.searchParams.get('source'), 'AprendeMark');
  assert.equal(parsed.searchParams.get('url_id'), '146');
  assert.equal(parsed.searchParams.get(DREAMHOST_WHATSAPP_PARAM), '132');
  assert.equal(parsed.searchParams.get(DREAMHOST_OPAQUE_CODE_PARAM), fixedCode);
  assert.notEqual(parsed.searchParams.get('aff_sub'), fixedCode);

  const generated = generateOpaqueReferralCode();
  assert.match(generated, /^amref_[a-f0-9]{12}$/);

  // Bloqueo de PII y valores prohibidos en aff_sub2 (referralCode)
  assert.throws(() => validateOpaqueReferralCode('cliente@gmail.com'), /correos electrónicos/i);
  assert.throws(() => validateOpaqueReferralCode('+573001234567'), /teléfono/i);
  assert.throws(() => validateOpaqueReferralCode('3001234567'), /teléfono/i);
  assert.throws(() => validateOpaqueReferralCode('asignar'), /marcador informativo/i);

  // Bloqueo de PII, marcador reservado "asignar" y código opaco amref_* en aff_sub (whatsappExternalId)
  assert.throws(() => sanitizeWhatsappExternalId('cliente@gmail.com'), /correos electrónicos/i);
  assert.throws(() => sanitizeWhatsappExternalId('+573001234567'), /teléfono/i);
  assert.throws(() => sanitizeWhatsappExternalId('3001234567'), /teléfono/i);
  assert.throws(() => sanitizeWhatsappExternalId('300-123-4567'), /teléfono/i);
  assert.throws(() => sanitizeWhatsappExternalId('asignar'), /reservado/i);
  assert.throws(() => sanitizeWhatsappExternalId('amref_658baf13a07f'), /aff_sub2/i);

  // Identificadores internos legítimos (incluso de 1 dígito o cortos) son aceptados
  assert.equal(sanitizeWhatsappExternalId('7'), '7');
  assert.equal(sanitizeWhatsappExternalId('132'), '132');
  assert.equal(sanitizeWhatsappExternalId('wa_132'), 'wa_132');
});

// ============================================================================
// 2. Ciclo completo de enlace: sin WhatsApp -> asignar -> modificar -> eliminar
//    conservando código opaco intacto y actualizando aff_sub y enlace Copiar
// ============================================================================
test('Ciclo completo de WhatsApp actualiza aff_sub automáticamente, mantiene aff_sub2 intacto y sincroniza el enlace de Copiar', async () => {
  const adminToken = makeToken(mockDb.users[0]);

  // Paso A: Usuario 10 aún SIN identificador de WhatsApp -> generar enlace
  const genRes = await reqJson('/api/admin/users/10/commercial-tracking/referral-link', {
    method: 'POST',
    token: adminToken,
    body: {}
  });
  assert.equal(genRes.status, 200);
  assert.equal(genRes.json.created, true);
  const permanentCode = genRes.json.referralCode;
  assert.match(permanentCode, /^amref_[a-f0-9]{12}$/);

  const expectedWithoutWa = `${DEFAULT_DREAMHOST_AFFILIATE_BASE_URL}&aff_sub=${DREAMHOST_WHATSAPP_PENDING_VALUE}&aff_sub2=${permanentCode}`;
  assert.equal(genRes.json.affiliateLink, expectedWithoutWa);
  assert.equal(genRes.json.tracking.profile.affiliateLink, expectedWithoutWa);
  assert.equal(genRes.json.tracking.profile.whatsappPendingAssignment, true);

  // Verificar que el enlace que copiaría el frontend (módulo centralizado) coincide exactamente
  assert.equal(
    sharedLink.buildDreamhostAffiliateLink({
      referralCode: genRes.json.tracking.profile.referralCode,
      whatsappExternalId: genRes.json.tracking.profile.whatsappExternalId,
      baseUrl: genRes.json.tracking.profile.affiliateBaseUrl
    }),
    expectedWithoutWa
  );

  // Paso B: Asignación posterior del identificador de WhatsApp (132)
  const assignRes = await reqJson('/api/admin/users/10/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: '132', commercialNote: 'Contacto asignado manualmente' }
  });
  assert.equal(assignRes.status, 200);
  assert.equal(assignRes.json.tracking.profile.whatsappExternalId, '132');
  assert.equal(assignRes.json.tracking.profile.whatsappPendingAssignment, false);
  // El código opaco NO cambia
  assert.equal(assignRes.json.tracking.profile.referralCode, permanentCode);
  const expectedWith132 = `${DEFAULT_DREAMHOST_AFFILIATE_BASE_URL}&aff_sub=132&aff_sub2=${permanentCode}`;
  assert.equal(assignRes.json.tracking.profile.affiliateLink, expectedWith132);
  // Botón Copiar (lógica centralizada frontend) refleja exactamente 132 + mismo aff_sub2
  assert.equal(
    sharedLink.buildDreamhostAffiliateLink({
      referralCode: assignRes.json.tracking.profile.referralCode,
      whatsappExternalId: assignRes.json.tracking.profile.whatsappExternalId,
      baseUrl: assignRes.json.tracking.profile.affiliateBaseUrl
    }),
    expectedWith132
  );

  // Paso C: Modificación del identificador de WhatsApp (132 -> 245)
  const updateRes = await reqJson('/api/admin/users/10/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: '245' }
  });
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.json.tracking.profile.whatsappExternalId, '245');
  assert.equal(updateRes.json.tracking.profile.referralCode, permanentCode);
  const expectedWith245 = `${DEFAULT_DREAMHOST_AFFILIATE_BASE_URL}&aff_sub=245&aff_sub2=${permanentCode}`;
  assert.equal(updateRes.json.tracking.profile.affiliateLink, expectedWith245);
  assert.equal(
    sharedLink.buildDreamhostAffiliateLink({
      referralCode: updateRes.json.tracking.profile.referralCode,
      whatsappExternalId: updateRes.json.tracking.profile.whatsappExternalId,
      baseUrl: updateRes.json.tracking.profile.affiliateBaseUrl
    }),
    expectedWith245
  );

  // Paso D: Eliminación del identificador de WhatsApp (245 -> null)
  const removeRes = await reqJson('/api/admin/users/10/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: null, commercialNote: null }
  });
  assert.equal(removeRes.status, 200);
  assert.equal(removeRes.json.tracking.profile.whatsappExternalId, null);
  assert.equal(removeRes.json.tracking.profile.whatsappPendingAssignment, true);
  // El código opaco sigue intacto y aff_sub vuelve a "asignar"
  assert.equal(removeRes.json.tracking.profile.referralCode, permanentCode);
  assert.equal(removeRes.json.tracking.profile.affiliateLink, expectedWithoutWa);
  assert.equal(
    sharedLink.buildDreamhostAffiliateLink({
      referralCode: removeRes.json.tracking.profile.referralCode,
      whatsappExternalId: removeRes.json.tracking.profile.whatsappExternalId,
      baseUrl: removeRes.json.tracking.profile.affiliateBaseUrl
    }),
    expectedWithoutWa
  );

  // Re-asignar 132 al usuario 10 y probar unicidad frente a usuario 11 (409)
  const reassignRes = await reqJson('/api/admin/users/10/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: '132' }
  });
  assert.equal(reassignRes.status, 200);

  const dup = await reqJson('/api/admin/users/11/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: '132' }
  });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.code, 'DUPLICATE_WHATSAPP_ID');

  // Prohibir guardar teléfono, email, "asignar" o código amref_* vía HTTP (400)
  for (const invalidWa of ['+573001234567', '3001234567', 'cliente@test.com', 'asignar', permanentCode]) {
    const badRes = await reqJson('/api/admin/users/11/commercial-tracking/contact', {
      method: 'PUT',
      token: adminToken,
      body: { whatsappExternalId: invalidWa }
    });
    assert.equal(badRes.status, 400, `Debe rechazar whatsappExternalId="${invalidWa}"`);
  }
});

// ============================================================================
// 3. Idempotencia, rotación explícita y conservación histórica de códigos previos
// ============================================================================
test('POST /referral-link es idempotente y al rotar conserva códigos anteriores para conciliación', async () => {
  const adminToken = makeToken(mockDb.users[0]);

  // Segundo llamado sin regenerate -> devuelve exactamente el mismo código y respeta aff_sub=132
  const current = await reqJson('/api/admin/users/10/commercial-tracking/referral-link', {
    method: 'POST',
    token: adminToken,
    body: {}
  });
  assert.equal(current.status, 200);
  assert.equal(current.json.created, false);
  const oldCode = current.json.referralCode;
  assert.equal(
    current.json.affiliateLink,
    `${DEFAULT_DREAMHOST_AFFILIATE_BASE_URL}&aff_sub=132&aff_sub2=${oldCode}`
  );

  // Rotación explícita
  const rotated = await reqJson('/api/admin/users/10/commercial-tracking/referral-link', {
    method: 'POST',
    token: adminToken,
    body: { regenerate: true }
  });
  assert.equal(rotated.status, 200);
  assert.equal(rotated.json.created, true);
  const newCode = rotated.json.referralCode;
  assert.notEqual(newCode, oldCode);
  assert.equal(rotated.json.previousReferralCode, oldCode);
  assert.equal(
    rotated.json.affiliateLink,
    `${DEFAULT_DREAMHOST_AFFILIATE_BASE_URL}&aff_sub=132&aff_sub2=${newCode}`
  );
  // El código anterior aparece conservado en previousReferralCodes
  assert.ok(rotated.json.tracking.profile.previousReferralCodes.includes(oldCode));

  // Conciliación de una compra llegada desde el enlace compartido ANTES de la rotación
  const reconOld = await resolveDreamhostUserForReconciliation({
    affSub: '132',
    affSub2: oldCode
  });
  assert.equal(reconOld.status, 'matched');
  assert.equal(reconOld.userId, '10');
  assert.equal(reconOld.isRetiredCode, true);
  assert.equal(reconOld.requiresManualReconciliation, false);

  // Conciliación del código activo nuevo
  const reconNew = await resolveDreamhostUserForReconciliation({
    affSub: '132',
    affSub2: newCode
  });
  assert.equal(reconNew.status, 'matched');
  assert.equal(reconNew.userId, '10');
  assert.equal(reconNew.isRetiredCode, false);
  assert.equal(reconNew.matchedBy, 'aff_sub2_and_aff_sub');
});

// ============================================================================
// 4. Compatibilidad histórica y prevención de ambigüedades en conciliación
// ============================================================================
test('Compatibilidad histórica: distingue formato v2, legacy WhatsApp-only, legacy opaque en aff_sub y exige revisión manual ante ambigüedad', async () => {
  const adminToken = makeToken(mockDb.users[0]);

  // Asignar WhatsApp "888" y generar código opaco al usuario 11 para probar conflictos
  await reqJson('/api/admin/users/11/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: '888' }
  });
  const u11Link = await reqJson('/api/admin/users/11/commercial-tracking/referral-link', {
    method: 'POST',
    token: adminToken,
    body: {}
  });
  const u10Profile = mockDb.profiles.get('10');
  const u10ActiveCode = u10Profile.dreamhost_referral_code;
  const u11ActiveCode = u11Link.json.referralCode;

  // 4.1 Formato oficial v2 con aff_sub=asignar + aff_sub2=código opaco -> concilia por aff_sub2 sin usar "asignar"
  const v2PendingUrl = `${DEFAULT_DREAMHOST_AFFILIATE_BASE_URL}&aff_sub=asignar&aff_sub2=${u10ActiveCode}`;
  const reconV2Pending = await resolveDreamhostUserForReconciliation(v2PendingUrl);
  assert.equal(reconV2Pending.format, 'v2_dual_param');
  assert.equal(reconV2Pending.status, 'matched');
  assert.equal(reconV2Pending.userId, '10');
  assert.equal(reconV2Pending.matchedBy, 'aff_sub2_primary');
  assert.equal(reconV2Pending.requiresManualReconciliation, false);

  // 4.2 Enlace histórico únicamente con identificador numérico de WhatsApp en aff_sub (sin aff_sub2)
  const legacyWaUrl = 'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=AprendeMark&url_id=146&aff_sub=132';
  const reconLegacyWa = await resolveDreamhostUserForReconciliation(legacyWaUrl);
  assert.equal(reconLegacyWa.format, 'legacy_whatsapp_only');
  assert.equal(reconLegacyWa.status, 'matched');
  assert.equal(reconLegacyWa.userId, '10');
  assert.equal(reconLegacyWa.matchedBy, 'legacy_aff_sub_whatsapp');
  assert.equal(reconLegacyWa.requiresManualReconciliation, false);

  // 4.3 Enlace histórico de la implementación previa (código opaco en aff_sub sin aff_sub2)
  const legacyOpaqueUrl = `https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=paginahosting&aff_sub=${u10ActiveCode}`;
  const reconLegacyOpaque = await resolveDreamhostUserForReconciliation(legacyOpaqueUrl);
  assert.equal(reconLegacyOpaque.format, 'legacy_opaque_in_aff_sub');
  assert.equal(reconLegacyOpaque.status, 'matched');
  assert.equal(reconLegacyOpaque.userId, '10');
  assert.equal(reconLegacyOpaque.matchedBy, 'legacy_aff_sub_opaque');
  assert.equal(reconLegacyOpaque.requiresManualReconciliation, false);

  // 4.4 Marcador "asignar" sin aff_sub2 NUNCA puede conciliar automáticamente
  const placeholderOnlyUrl = `${DEFAULT_DREAMHOST_AFFILIATE_BASE_URL}&aff_sub=asignar`;
  const reconPlaceholder = await resolveDreamhostUserForReconciliation(placeholderOnlyUrl);
  assert.equal(reconPlaceholder.format, 'placeholder_only');
  assert.equal(reconPlaceholder.userId, null);
  assert.equal(reconPlaceholder.requiresManualReconciliation, true);
  assert.equal(reconPlaceholder.reason, 'PLACEHOLDER_ASIGNAR_CANNOT_RECONCILE');

  // 4.5 Conflicto entre aff_sub (usuario 11) y aff_sub2 (usuario 10) -> exige conciliación manual (NO adivina)
  const conflictingUrl = `${DEFAULT_DREAMHOST_AFFILIATE_BASE_URL}&aff_sub=888&aff_sub2=${u10ActiveCode}`;
  const reconConflict = await resolveDreamhostUserForReconciliation(conflictingUrl);
  assert.equal(reconConflict.status, 'ambiguous');
  assert.equal(reconConflict.userId, null);
  assert.equal(reconConflict.requiresManualReconciliation, true);
  assert.equal(reconConflict.reason, 'CONFLICTING_AFF_SUB_AND_AFF_SUB2');
  assert.deepEqual(reconConflict.candidates.sort(), ['10', '11']);

  // 4.6 Código opaco colocado erróneamente en ambos parámetros -> ambiguo, revisión manual
  const bothOpaque = parseDreamhostTrackingParams({ affSub: u10ActiveCode, affSub2: u11ActiveCode });
  assert.equal(bothOpaque.format, 'ambiguous');
  assert.equal(bothOpaque.requiresManualReconciliation, true);
  assert.equal(bothOpaque.reason, 'OPAQUE_CODE_PRESENT_IN_BOTH_PARAMS');

  // 4.7 Correo electrónico en aff_sub (enlace público /hosting) -> no se confunde con v2 ni asigna automáticamente
  const publicEmailUrl = 'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=paginahosting&aff_sub=cliente%40gmail.com';
  const reconEmail = await resolveDreamhostUserForReconciliation(publicEmailUrl);
  assert.equal(reconEmail.userId, null);
  assert.equal(reconEmail.requiresManualReconciliation, true);
});

// ============================================================================
// 5. Integración /hosting: enlace automático autenticado, idempotencia,
//    sincronización con admin y enlace genérico seguro para visitantes
// ============================================================================
test('Página /hosting genera enlace automático idempotente (source=paginahosting), se sincroniza con admin y protege visitantes anónimos', async () => {
  const adminToken = makeToken(mockDb.users[0]);
  const hostingUserToken = makeToken(mockDb.users[3]); // user #12

  // 5.1 Visitante no autenticado: endpoint devuelve 401 y el enlace genérico seguro NO inventa IDs ni expone PII
  const unauthHosting = await reqJson('/api/auth/me/dreamhost-link?email=externo@gmail.com');
  assert.equal(unauthHosting.status, 401);

  const genericLink = buildDreamhostGenericAffiliateLink({ source: DREAMHOST_SOURCES.HOSTING_PAGE });
  assert.equal(genericLink, DEFAULT_DREAMHOST_HOSTING_GENERIC_URL);
  assert.equal(
    genericLink,
    'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=paginahosting&url_id=146'
  );
  const genericParsed = new URL(genericLink);
  assert.equal(genericParsed.searchParams.get('aff_sub'), null);
  assert.equal(genericParsed.searchParams.get('aff_sub2'), null);

  // 5.2 Usuario autenticado sin código previo ni WhatsApp accede a /hosting -> genera automáticamente código opaco
  // Incluso si hay ?email= en la URL, se ignora y nunca aparece en el enlace
  const firstVisit = await reqJson('/api/auth/me/dreamhost-link?email=suplantado@gmail.com', {
    token: hostingUserToken
  });
  assert.equal(firstVisit.status, 200);
  assert.equal(firstVisit.json.created, true);
  assert.equal(firstVisit.json.source, 'paginahosting');
  assert.equal(firstVisit.json.whatsappPendingAssignment, true);
  const autoCode = firstVisit.json.referralCode;
  assert.match(autoCode, /^amref_[a-f0-9]{12}$/);
  assert.equal(
    firstVisit.json.affiliateLink,
    `https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=paginahosting&url_id=146&aff_sub=asignar&aff_sub2=${autoCode}`
  );
  assert.doesNotMatch(firstVisit.json.affiliateLink, /hosting\.user@aprende\.test|suplantado@gmail\.com/i);

  // 5.3 Recarga secuencial y concurrente -> 100% idempotente (nunca genera un código distinto)
  const [reload1, reload2] = await Promise.all([
    reqJson('/api/auth/me/dreamhost-link', { token: hostingUserToken }),
    reqJson('/api/auth/me/dreamhost-link', { token: hostingUserToken })
  ]);
  assert.equal(reload1.status, 200);
  assert.equal(reload2.status, 200);
  assert.equal(reload1.json.referralCode, autoCode);
  assert.equal(reload2.json.referralCode, autoCode);
  assert.equal(reload1.json.created, false);
  assert.equal(reload1.json.affiliateLink, firstVisit.json.affiliateLink);

  // 5.4 Compatibilidad con panel administrativo: mismo código opaco, solo difiere source (AprendeMark vs paginahosting)
  const adminView = await reqJson('/api/admin/users/12/commercial-tracking', { token: adminToken });
  assert.equal(adminView.status, 200);
  assert.equal(adminView.json.tracking.profile.referralCode, autoCode);
  assert.equal(
    adminView.json.tracking.profile.affiliateLink,
    `https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=AprendeMark&url_id=146&aff_sub=asignar&aff_sub2=${autoCode}`
  );

  // 5.5 Al asignar WhatsApp (319) en admin, tanto el enlace administrativo como el de /hosting se actualizan automáticamente
  const assignWa = await reqJson('/api/admin/users/12/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: '319' }
  });
  assert.equal(assignWa.status, 200);
  assert.equal(
    assignWa.json.tracking.profile.affiliateLink,
    `https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=AprendeMark&url_id=146&aff_sub=319&aff_sub2=${autoCode}`
  );

  const hostingAfterWa = await reqJson('/api/auth/me/dreamhost-link', { token: hostingUserToken });
  assert.equal(hostingAfterWa.status, 200);
  assert.equal(hostingAfterWa.json.referralCode, autoCode);
  assert.equal(hostingAfterWa.json.whatsappPendingAssignment, false);
  assert.equal(
    hostingAfterWa.json.affiliateLink,
    `https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=paginahosting&url_id=146&aff_sub=319&aff_sub2=${autoCode}`
  );

  // 5.6 Al eliminar WhatsApp en admin, ambos vuelven a aff_sub=asignar manteniendo aff_sub2 intacto
  await reqJson('/api/admin/users/12/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: null }
  });
  const hostingAfterClear = await reqJson('/api/auth/me/dreamhost-link', { token: hostingUserToken });
  assert.equal(hostingAfterClear.status, 200);
  assert.equal(
    hostingAfterClear.json.affiliateLink,
    `https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=paginahosting&url_id=146&aff_sub=asignar&aff_sub2=${autoCode}`
  );

  // 5.7 Verificación estática de HostingOfferPage.tsx y UserCommercialTrackingPanel.tsx
  const hostingPage = await fs.readFile(path.resolve(process.cwd(), 'components/HostingOfferPage.tsx'), 'utf8');
  assert.ok(
    hostingPage.includes('shared/dreamhostAffiliateLink'),
    'HostingOfferPage.tsx debe reutilizar shared/dreamhostAffiliateLink'
  );
  assert.ok(
    hostingPage.includes('getMyDreamhostHostingLink'),
    'HostingOfferPage.tsx debe obtener el enlace personalizado desde el backend autenticado'
  );
  assert.ok(
    hostingPage.includes('GENERIC_DREAMHOST_HOSTING_URL'),
    'HostingOfferPage.tsx debe conservar fallback seguro al enlace genérico'
  );
  assert.doesNotMatch(
    hostingPage,
    /URLSearchParams|params\.get\(['"]email['"]\)|aff_sub=\$\{encodedEmail\}/,
    'HostingOfferPage.tsx NO debe leer correos desde parámetros URL ni colocar correos en aff_sub'
  );

  const panelCode = await fs.readFile(
    path.resolve(process.cwd(), 'components/dashboard/admin/UserCommercialTrackingPanel.tsx'),
    'utf8'
  );
  assert.ok(
    panelCode.includes('shared/dreamhostAffiliateLink'),
    'El panel administrativo debe usar el módulo centralizado shared/dreamhostAffiliateLink'
  );
  assert.ok(
    panelCode.includes('handleCopyText(resolvedAffiliateLink'),
    'El botón Copiar debe utilizar el enlace centralizado y reactivo resolvedAffiliateLink'
  );
});

// ============================================================================
// 6. Operaciones DreamHost: sin duplicados, sin ingresos falsos, sin auto-activar PRO
// ============================================================================
test('Operaciones DreamHost impiden duplicados, bloquean cobros no verificados y nunca activan PRO automáticamente', async () => {
  const adminToken = makeToken(mockDb.users[0]);
  const initialSubMutations = mockDb.subscriptionMutations;
  const initialPlanMutations = mockDb.planLimitMutations;

  // 6.1 Registrar operación pendiente y no verificada
  const createPending = await reqJson('/api/admin/users/10/commercial-tracking/dreamhost-operations', {
    method: 'POST',
    token: adminToken,
    body: {
      reportedPurchaseDate: '2026-06-10',
      externalTransactionId: 'DH-TX-2026-001',
      estimatedCommission: 133.33,
      currency: 'USD',
      purchaseVerificationStatus: 'unverified',
      commissionStatus: 'pending',
      proActivationLinked: true,
      proSubscriptionId: 501,
      proActivationNote: '12 meses PRO manuales por convenio DreamHost'
    }
  });
  assert.equal(createPending.status, 201);
  const opId = createPending.json.operation.id;
  assert.equal(createPending.json.operation.isCountedAsCollectedRevenue, false);
  assert.equal(createPending.json.tracking.summary.byCurrency[0].collectedRevenue, 0);
  assert.equal(createPending.json.tracking.summary.byCurrency[0].pendingEstimated, 133.33);

  // 6.2 Bloquear transacción externa duplicada (409)
  const dupTx = await reqJson('/api/admin/users/11/commercial-tracking/dreamhost-operations', {
    method: 'POST',
    token: adminToken,
    body: {
      reportedPurchaseDate: '2026-06-11',
      externalTransactionId: 'DH-TX-2026-001',
      estimatedCommission: 133.33,
      currency: 'USD'
    }
  });
  assert.equal(dupTx.status, 409);
  assert.equal(dupTx.json.code, 'DUPLICATE_EXTERNAL_TRANSACTION');

  // 6.3 Prohibir aprobar o marcar pagada una compra no verificada (400)
  const badApprove = await reqJson(`/api/admin/users/10/commercial-tracking/dreamhost-operations/${opId}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      purchaseVerificationStatus: 'unverified',
      commissionStatus: 'approved'
    }
  });
  assert.equal(badApprove.status, 400);
  assert.equal(badApprove.json.code, 'UNVERIFIED_CANNOT_BE_APPROVED');

  const badPaid = await reqJson(`/api/admin/users/10/commercial-tracking/dreamhost-operations/${opId}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      purchaseVerificationStatus: 'unverified',
      commissionStatus: 'paid',
      actualCommission: 133.33
    }
  });
  assert.equal(badPaid.status, 400);
  assert.equal(badPaid.json.code, 'UNVERIFIED_CANNOT_BE_PAID');

  // 6.4 Prohibir marcar pagada sin comisión real > 0 (400)
  const badPaidNoAmount = await reqJson(`/api/admin/users/10/commercial-tracking/dreamhost-operations/${opId}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      purchaseVerificationStatus: 'verified',
      commissionStatus: 'paid',
      actualCommission: null
    }
  });
  assert.equal(badPaidNoAmount.status, 400);
  assert.equal(badPaidNoAmount.json.code, 'PAID_REQUIRES_ACTUAL_COMMISSION');

  // 6.5 Prohibir vincular una suscripción PRO perteneciente a otro usuario (400)
  const badSub = await reqJson(`/api/admin/users/10/commercial-tracking/dreamhost-operations/${opId}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      proActivationLinked: true,
      proSubscriptionId: 502 // Pertenece a usuario 11
    }
  });
  assert.equal(badSub.status, 400);
  assert.equal(badSub.json.code, 'SUBSCRIPTION_USER_MISMATCH');

  // 6.6 Verificar compra y marcar como pagada con comisión real -> ahora sí cuenta como ingreso cobrado
  const markPaid = await reqJson(`/api/admin/users/10/commercial-tracking/dreamhost-operations/${opId}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      purchaseVerificationStatus: 'verified',
      commissionStatus: 'paid',
      actualCommission: 135.5,
      approvedAt: '2026-07-01',
      paidAt: '2026-09-10'
    }
  });
  assert.equal(markPaid.status, 200);
  assert.equal(markPaid.json.operation.isCountedAsCollectedRevenue, true);
  assert.equal(markPaid.json.tracking.summary.byCurrency[0].collectedRevenue, 135.5);
  assert.equal(markPaid.json.tracking.summary.byCurrency[0].pendingEstimated, 0);

  // Verificar conexión con origen publicitario Fase 1A en la misma ficha
  assert.equal(markPaid.json.tracking.attributionSummary.acquisitionChannel, 'youtube_ads');
  assert.equal(markPaid.json.tracking.attributionSummary.campaign, 'camp_yt_2026');

  // Garantizar que NINGUNA operación tocó user_subscriptions ni users.plan_limits
  assert.equal(mockDb.subscriptionMutations, initialSubMutations);
  assert.equal(mockDb.planLimitMutations, initialPlanMutations);
});

// ============================================================================
// 7. Cálculo financiero puro: separación estricta de estados
// ============================================================================
test('computeOperationsFinancialSummary solo suma como ingreso cobrado operaciones verificadas y pagadas', () => {
  const summary = computeOperationsFinancialSummary([
    { currency: 'USD', purchaseVerificationStatus: 'unverified', commissionStatus: 'pending', estimatedCommission: 133, actualCommission: null, proActivationLinked: false },
    { currency: 'USD', purchaseVerificationStatus: 'verified', commissionStatus: 'approved', estimatedCommission: 133, actualCommission: 130, proActivationLinked: true },
    { currency: 'USD', purchaseVerificationStatus: 'verified', commissionStatus: 'paid', estimatedCommission: 133, actualCommission: 140, proActivationLinked: true },
    { currency: 'USD', purchaseVerificationStatus: 'rejected', commissionStatus: 'cancelled', estimatedCommission: 133, actualCommission: null, proActivationLinked: false }
  ]);

  assert.equal(summary.byCurrency.length, 1);
  assert.equal(summary.byCurrency[0].collectedRevenue, 140);
  assert.equal(summary.byCurrency[0].approvedPendingPayout, 130);
  assert.equal(summary.byCurrency[0].pendingEstimated, 133);
  assert.equal(summary.byCurrency[0].cancelledEstimated, 133);
  assert.equal(summary.counts.proLinked, 2);
});

// ============================================================================
// 8. Control de acceso (401/403/404)
// ============================================================================
test('Endpoints de Seguimiento comercial exigen autenticación y rol admin', async () => {
  const unauth = await reqJson('/api/admin/users/10/commercial-tracking');
  assert.equal(unauth.status, 401);

  const userToken = makeToken(mockDb.users[1]);
  const forbidden = await reqJson('/api/admin/users/10/commercial-tracking', { token: userToken });
  assert.equal(forbidden.status, 403);

  const adminToken = makeToken(mockDb.users[0]);
  const missing = await reqJson('/api/admin/users/999999/commercial-tracking', { token: adminToken });
  assert.equal(missing.status, 404);
});
