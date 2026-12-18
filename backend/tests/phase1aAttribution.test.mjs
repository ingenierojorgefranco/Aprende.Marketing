import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Configurar entorno seguro de pruebas antes de cargar módulos
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'phase1a_test_secret_with_at_least_48_characters_long_012345';

const { default: express } = await import('express');
const { default: jwt } = await import('jsonwebtoken');
const { default: pool } = await import('../db.js');
const { JWT_SECRET, JWT_ALGORITHM } = await import('../jwtConfig.js');
const {
  CHANNEL_CODES,
  DIAGNOSTIC_STATES,
  classifyChannel,
  buildAttributionRecord,
  saveUserAttribution
} = await import('../attributionService.js');
const { router: authRoutes } = await import('../routes/authRoutes.js');
const { default: adminRoutes } = await import('../routes/adminRoutes.js');

// ============================================================================
// Mock en memoria de MySQL (100% aislado de producción)
// ============================================================================
const mockDb = {
  nextUserId: 2000,
  nextAttrId: 1,
  nextLogId: 1,
  failNextAttributionInsert: null, // Error simulado para probar diagnóstico sin bloqueo
  users: [
    { id: 1, name: 'Admin Principal', email: 'admin@aprende.test', role: 'admin', is_active: 1 },
    { id: 2, name: 'Usuario Estándar', email: 'user@aprende.test', role: 'user', is_active: 1 },
    { id: 99, name: 'Usuario Pre-Fase1A', email: 'legacy@aprende.test', role: 'user', is_active: 1 }
  ],
  attributions: new Map(), // user_id -> row (simula UNIQUE KEY uq_user_attribution_user_id)
  activityLogs: []
};

const originalPoolQuery = pool.query.bind(pool);

pool.query = async (sql, params = []) => {
  const normalized = sql.replace(/\s+/g, ' ').trim();

  // authMiddleware live user lookup
  if (/^SELECT id, email, role, is_active FROM users WHERE id = \? LIMIT 1/i.test(normalized)) {
    const u = mockDb.users.find((x) => String(x.id) === String(params[0]));
    return [u ? [u] : []];
  }

  // adminRoutes user existence check
  if (/^SELECT id FROM users WHERE id = \? LIMIT 1/i.test(normalized)) {
    const u = mockDb.users.find((x) => String(x.id) === String(params[0]));
    return [u ? [{ id: u.id }] : []];
  }

  // register email uniqueness check
  if (/^SELECT id FROM users WHERE email = \?/i.test(normalized)) {
    const u = mockDb.users.find((x) => x.email === params[0]);
    return [u ? [{ id: u.id }] : []];
  }

  // INSERT INTO users
  if (/^INSERT INTO users /i.test(normalized)) {
    const id = mockDb.nextUserId++;
    mockDb.users.push({
      id,
      name: params[0],
      email: params[1],
      password_hash: params[2],
      role: params[3],
      is_active: 1
    });
    return [{ insertId: id, affectedRows: 1 }];
  }

  // INSERT INTO user_attribution — revocación post-registro (ON DUPLICATE KEY UPDATE ... revoked_at = VALUES(revoked_at))
  if (/^INSERT INTO user_attribution /i.test(normalized) && /revoked_at = VALUES\(revoked_at\)/i.test(normalized)) {
    const [userId, consentUpdatedAt, policyVersion, revokedAt] = params;
    const existing = mockDb.attributions.get(String(userId));
    const nowIso = new Date().toISOString();
    const revokedRow = {
      id: existing ? existing.id : mockDb.nextAttrId++,
      user_id: userId,
      acquisition_channel: 'unknown',
      first_touch_channel: 'unknown',
      last_touch_channel: 'unknown',
      last_paid_touch_channel: null,
      consent_status: 'denied',
      consent_updated_at: consentUpdatedAt,
      consent_policy_version: policyVersion || existing?.consent_policy_version || null,
      revoked_at: revokedAt,
      first_utm_source: null,
      first_utm_medium: null,
      first_utm_campaign: null,
      first_utm_content: null,
      first_utm_term: null,
      first_utm_id: null,
      first_campaign_id: null,
      first_adgroup_id: null,
      first_ad_id: null,
      first_gclid: null,
      first_gbraid: null,
      first_wbraid: null,
      first_fbclid: null,
      first_landing_page: null,
      first_referrer_domain: null,
      first_visit_at: null,
      last_utm_source: null,
      last_utm_medium: null,
      last_utm_campaign: null,
      last_utm_content: null,
      last_utm_term: null,
      last_utm_id: null,
      last_campaign_id: null,
      last_adgroup_id: null,
      last_ad_id: null,
      last_gclid: null,
      last_gbraid: null,
      last_wbraid: null,
      last_fbclid: null,
      last_landing_page: null,
      last_referrer_domain: null,
      last_visit_at: null,
      last_paid_utm_source: null,
      last_paid_utm_medium: null,
      last_paid_utm_campaign: null,
      last_paid_utm_content: null,
      last_paid_utm_term: null,
      last_paid_utm_id: null,
      last_paid_campaign_id: null,
      last_paid_adgroup_id: null,
      last_paid_ad_id: null,
      last_paid_gclid: null,
      last_paid_gbraid: null,
      last_paid_wbraid: null,
      last_paid_fbclid: null,
      last_paid_landing_page: null,
      last_paid_referrer_domain: null,
      last_paid_visit_at: null,
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso
    };
    mockDb.attributions.set(String(userId), revokedRow);
    return [{ insertId: revokedRow.id, affectedRows: 1 }];
  }

  // INSERT INTO user_attribution — concesión post-registro (consent_status = 'granted')
  if (/^INSERT INTO user_attribution /i.test(normalized) && /consent_status = 'granted'/i.test(normalized)) {
    const [userId, consentUpdatedAt, policyVersion] = params;
    const existing = mockDb.attributions.get(String(userId));
    const nowIso = new Date().toISOString();
    const updatedRow = existing
      ? {
          ...existing,
          consent_status: 'granted',
          consent_updated_at: consentUpdatedAt,
          consent_policy_version: policyVersion || existing.consent_policy_version,
          revoked_at: null,
          updated_at: nowIso
        }
      : {
          id: mockDb.nextAttrId++,
          user_id: userId,
          acquisition_channel: 'unknown',
          first_touch_channel: 'unknown',
          last_touch_channel: 'unknown',
          last_paid_touch_channel: null,
          consent_status: 'granted',
          consent_updated_at: consentUpdatedAt,
          consent_policy_version: policyVersion,
          revoked_at: null,
          created_at: nowIso,
          updated_at: nowIso
        };
    mockDb.attributions.set(String(userId), updatedRow);
    return [{ insertId: updatedRow.id, affectedRows: 1 }];
  }

  // INSERT INTO user_attribution estándar (56 parámetros, ON DUPLICATE KEY UPDATE updated_at = updated_at)
  if (/^INSERT INTO user_attribution /i.test(normalized)) {
    if (mockDb.failNextAttributionInsert) {
      const err = mockDb.failNextAttributionInsert;
      mockDb.failNextAttributionInsert = null;
      throw err;
    }

    const userId = params[0];
    if (mockDb.attributions.has(String(userId))) {
      return [{ insertId: mockDb.attributions.get(String(userId)).id, affectedRows: 0 }];
    }

    assert.equal(params.length, 56, 'INSERT INTO user_attribution debe recibir exactamente 56 parámetros');

    const nowIso = new Date().toISOString();
    const row = {
      id: mockDb.nextAttrId++,
      user_id: userId,
      acquisition_channel: params[1],
      first_touch_channel: params[2],
      last_touch_channel: params[3],
      last_paid_touch_channel: params[4],
      consent_status: params[5],
      consent_updated_at: params[6],
      consent_policy_version: params[7],
      revoked_at: null,
      first_utm_source: params[8],
      first_utm_medium: params[9],
      first_utm_campaign: params[10],
      first_utm_content: params[11],
      first_utm_term: params[12],
      first_utm_id: params[13],
      first_campaign_id: params[14],
      first_adgroup_id: params[15],
      first_ad_id: params[16],
      first_gclid: params[17],
      first_gbraid: params[18],
      first_wbraid: params[19],
      first_fbclid: params[20],
      first_landing_page: params[21],
      first_referrer_domain: params[22],
      first_visit_at: params[23],
      last_utm_source: params[24],
      last_utm_medium: params[25],
      last_utm_campaign: params[26],
      last_utm_content: params[27],
      last_utm_term: params[28],
      last_utm_id: params[29],
      last_campaign_id: params[30],
      last_adgroup_id: params[31],
      last_ad_id: params[32],
      last_gclid: params[33],
      last_gbraid: params[34],
      last_wbraid: params[35],
      last_fbclid: params[36],
      last_landing_page: params[37],
      last_referrer_domain: params[38],
      last_visit_at: params[39],
      last_paid_utm_source: params[40],
      last_paid_utm_medium: params[41],
      last_paid_utm_campaign: params[42],
      last_paid_utm_content: params[43],
      last_paid_utm_term: params[44],
      last_paid_utm_id: params[45],
      last_paid_campaign_id: params[46],
      last_paid_adgroup_id: params[47],
      last_paid_ad_id: params[48],
      last_paid_gclid: params[49],
      last_paid_gbraid: params[50],
      last_paid_wbraid: params[51],
      last_paid_fbclid: params[52],
      last_paid_landing_page: params[53],
      last_paid_referrer_domain: params[54],
      last_paid_visit_at: params[55],
      created_at: nowIso,
      updated_at: nowIso
    };
    mockDb.attributions.set(String(userId), row);
    return [{ insertId: row.id, affectedRows: 1 }];
  }

  // SELECT * FROM user_attribution WHERE user_id = ? LIMIT 1
  if (/^SELECT \* FROM user_attribution WHERE user_id = \? LIMIT 1/i.test(normalized)) {
    const row = mockDb.attributions.get(String(params[0]));
    return [row ? [row] : []];
  }

  // INSERT INTO system_activity_logs
  if (/^INSERT INTO system_activity_logs/i.test(normalized)) {
    const entry = {
      id: mockDb.nextLogId++,
      user_id: params[0],
      user_name: params[1],
      action_type: params[2],
      entity_type: params[3],
      entity_id: params[4],
      details: params[5],
      created_at: new Date().toISOString()
    };
    mockDb.activityLogs.push(entry);
    return [{ insertId: entry.id }];
  }

  // SELECT details, created_at FROM system_activity_logs WHERE action_type = 'ATTRIBUTION_PERSISTENCE_ERROR' ...
  if (/FROM system_activity_logs WHERE action_type = 'ATTRIBUTION_PERSISTENCE_ERROR'/i.test(normalized)) {
    const targetEntityId = String(params[0]);
    const matching = mockDb.activityLogs
      .filter(
        (l) =>
          l.action_type === 'ATTRIBUTION_PERSISTENCE_ERROR' &&
          l.entity_type === 'user_attribution' &&
          String(l.entity_id) === targetEntityId
      )
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return [matching.slice(0, 1)];
  }

  // Plans / users / subscriptions / system_settings para flujo normal de registro
  if (/FROM plans/i.test(normalized)) {
    return [[{
      id: 1,
      name: 'Plan Gratuito',
      slug: 'starter',
      limits_config: JSON.stringify({
        planName: 'starter',
        maxProjects: 1,
        maxLandings: 3,
        maxArticles: 2,
        maxDomains: 0,
        maxEmailSequences: 0,
        maxWhatsAppLaunches: 0,
        maxHooks: 10,
        maxCarousels: 10,
        features: { whatsappBot: false, blogGenerator: false, emailMarketing: false, removeBranding: false, emailStrategy: false, evergreenStrategy: false }
      })
    }]];
  }
  if (/FROM users WHERE id = \?/i.test(normalized)) {
    const u = mockDb.users.find((x) => String(x.id) === String(params[0]));
    return [u ? [{ ...u, plan_limits: null, max_hooks: null, created_at: new Date().toISOString() }] : []];
  }
  if (/FROM user_subscriptions/i.test(normalized)) return [[]];
  if (/FROM system_settings/i.test(normalized)) return [[]];

  return [[]];
};

// ============================================================================
// Servidor Express de pruebas (puerto efímero local)
// ============================================================================
const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);

let server;
let baseUrl;

const makeToken = (user) =>
  jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, {
    expiresIn: '1h',
    algorithm: JWT_ALGORITHM
  });

const request = async (path, { method = 'GET', token = null, body = undefined } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
};

test.before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  pool.query = originalPoolQuery;
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ============================================================================
// 1. CLASIFICACIÓN DE CANALES Y REGLAS ANTI-FALSOS POSITIVOS
// ============================================================================

test('1.1 Clasificación: YouTube Ads vs Google Ads no especificado (no todo GCLID es YouTube Ads)', () => {
  assert.equal(
    classifyChannel({
      utm_source: 'youtube',
      utm_medium: 'cpc',
      utm_campaign: 'yt_hotmart_q1',
      gclid: 'EAIaIQobChMI_yt_123',
      landing_page: '/'
    }),
    CHANNEL_CODES.YOUTUBE_ADS
  );

  assert.equal(
    classifyChannel({
      utm_source: 'google',
      utm_medium: 'paid_video',
      gclid: 'EAIaIQobChMI_yt_456',
      landing_page: '/'
    }),
    CHANNEL_CODES.YOUTUBE_ADS
  );

  assert.equal(
    classifyChannel({ gclid: 'EAIaIQobChMI_bare_789', landing_page: '/' }),
    CHANNEL_CODES.GOOGLE_ADS_UNSPECIFIED
  );

  assert.equal(
    classifyChannel({ gbraid: '0AAAAAD_test_gbraid', landing_page: '/' }),
    CHANNEL_CODES.GOOGLE_ADS_UNSPECIFIED
  );
});

test('1.2 Clasificación: Facebook Ads, Instagram Ads y regla anti-falso positivo para FBCLID', () => {
  assert.equal(
    classifyChannel({
      utm_source: 'facebook',
      utm_medium: 'paid_social',
      fbclid: 'IwAR_fb_paid_001',
      landing_page: '/'
    }),
    CHANNEL_CODES.FACEBOOK_ADS
  );

  assert.equal(
    classifyChannel({
      utm_source: 'instagram',
      utm_medium: 'paid_social',
      fbclid: 'IwAR_ig_paid_002',
      landing_page: '/'
    }),
    CHANNEL_CODES.INSTAGRAM_ADS
  );

  assert.equal(
    classifyChannel({
      fbclid: 'IwAR_fb_org_003',
      referrer_domain: 'l.facebook.com',
      landing_page: '/'
    }),
    CHANNEL_CODES.FACEBOOK_ORGANIC
  );

  assert.equal(
    classifyChannel({
      fbclid: 'IwAR_ig_org_004',
      referrer_domain: 'l.instagram.com',
      landing_page: '/'
    }),
    CHANNEL_CODES.INSTAGRAM_ORGANIC
  );

  assert.equal(
    classifyChannel({ fbclid: 'IwAR_bare_005', landing_page: '/' }),
    CHANNEL_CODES.UNKNOWN
  );
});

test('1.3 Clasificación: canales orgánicos, WhatsApp, otros referentes, directo y desconocido', () => {
  assert.equal(classifyChannel({ referrer_domain: 'youtube.com', landing_page: '/' }), CHANNEL_CODES.YOUTUBE_ORGANIC);
  assert.equal(classifyChannel({ utm_source: 'youtube', utm_medium: 'organic', landing_page: '/' }), CHANNEL_CODES.YOUTUBE_ORGANIC);
  assert.equal(classifyChannel({ referrer_domain: 'facebook.com', landing_page: '/' }), CHANNEL_CODES.FACEBOOK_ORGANIC);
  assert.equal(classifyChannel({ referrer_domain: 'instagram.com', landing_page: '/' }), CHANNEL_CODES.INSTAGRAM_ORGANIC);
  assert.equal(classifyChannel({ utm_source: 'whatsapp', utm_medium: 'community', landing_page: '/' }), CHANNEL_CODES.WHATSAPP);
  assert.equal(classifyChannel({ referrer_domain: 'wa.me', landing_page: '/' }), CHANNEL_CODES.WHATSAPP);
  assert.equal(classifyChannel({ referrer_domain: 'tiktok.com', landing_page: '/' }), CHANNEL_CODES.OTHER_REFERRAL);
  assert.equal(classifyChannel({ landing_page: '/' }), CHANNEL_CODES.DIRECT);
  assert.equal(classifyChannel(null), CHANNEL_CODES.UNKNOWN);
});

// ============================================================================
// 2. SANITIZACIÓN ESTRICTA (LISTA BLANCA, SIN URLS COMPLETAS NI PII)
// ============================================================================

test('2.1 Sanitización: elimina parámetros fuera de lista blanca, URLs completas, query strings y correos', () => {
  const rec = buildAttributionRecord({
    consentStatus: 'granted',
    consentPolicyVersion: '2026-phase1a-v1',
    firstTouch: {
      utm_source: 'youtube',
      utm_medium: 'cpc',
      utm_campaign: 'campana_video_01',
      utm_term: 'secreto@correo.com',
      utm_content: 'https://sitio.malicioso.test/?token=abc',
      email: 'no-debe-guardarse@test.com',
      password: '123',
      landing_page: 'https://aprende.marketing/hosting?email=victima@test.com&token=xyz#seccion',
      referrer_domain: 'https://www.youtube.com/watch?v=abc123&email=privado@test.com',
      visited_at: '2026-12-18T10:00:00.000Z'
    },
    lastTouch: {
      landing_page: '/register?email=otro@test.com',
      referrer_domain: 'https://aprende.marketing/hosting',
      visited_at: '2026-12-18T10:05:00.000Z'
    }
  });

  assert.equal(rec.acquisition_channel, CHANNEL_CODES.YOUTUBE_ADS);
  assert.equal(rec.first_touch.utm_term, null);
  assert.equal(rec.first_touch.utm_content, null);
  assert.equal(rec.first_touch.landing_page, '/hosting');
  assert.equal(rec.first_touch.referrer_domain, 'youtube.com');
  assert.equal('email' in rec.first_touch, false);
  assert.equal('password' in rec.first_touch, false);
  assert.equal(rec.last_touch_channel, CHANNEL_CODES.YOUTUBE_ADS);
  assert.equal(rec.last_paid_touch_channel, CHANNEL_CODES.YOUTUBE_ADS);
});

// ============================================================================
// 3. COEXISTENCIA DE FIRST TOUCH, LAST PAID TOUCH Y LAST TOUCH
// ============================================================================

test('3.1 Last Paid Touch coexiste con First Touch y Last Touch tras pasar por WhatsApp u orgánico', () => {
  // Caso A: YouTube Ads -> WhatsApp (sin sobrescribir first_touch ni perder last_paid_touch)
  const ytThenWa = buildAttributionRecord({
    consentStatus: 'granted',
    firstTouch: {
      utm_source: 'youtube',
      utm_medium: 'paid_video',
      utm_campaign: 'yt_frio_01',
      campaign_id: '2099112233',
      adgroup_id: '1588776655',
      ad_id: '7011223344',
      gclid: 'EAIaIQobChMI_step1',
      landing_page: '/',
      referrer_domain: 'youtube.com',
      visited_at: '2026-12-18T08:00:00.000Z'
    },
    lastPaidTouch: {
      utm_source: 'youtube',
      utm_medium: 'paid_video',
      utm_campaign: 'yt_frio_01',
      campaign_id: '2099112233',
      adgroup_id: '1588776655',
      ad_id: '7011223344',
      gclid: 'EAIaIQobChMI_step1',
      landing_page: '/',
      referrer_domain: 'youtube.com',
      visited_at: '2026-12-18T08:00:00.000Z'
    },
    lastTouch: {
      utm_source: 'whatsapp',
      utm_medium: 'community',
      utm_campaign: 'grupo_vip',
      landing_page: '/register',
      referrer_domain: 'wa.me',
      visited_at: '2026-12-18T12:00:00.000Z'
    }
  });

  assert.equal(ytThenWa.first_touch_channel, CHANNEL_CODES.YOUTUBE_ADS);
  assert.equal(ytThenWa.last_paid_touch_channel, CHANNEL_CODES.YOUTUBE_ADS);
  assert.equal(ytThenWa.last_touch_channel, CHANNEL_CODES.WHATSAPP);
  assert.equal(ytThenWa.last_paid_touch.campaign_id, '2099112233');
  assert.equal(ytThenWa.last_paid_touch.adgroup_id, '1588776655');
  assert.equal(ytThenWa.last_paid_touch.ad_id, '7011223344');
  assert.equal(ytThenWa.last_paid_touch.gclid, 'EAIaIQobChMI_step1');

  // Caso B: YouTube Ads -> Instagram Ads -> WhatsApp (los 3 indicadores son distintos y coexisten)
  const threeDistinct = buildAttributionRecord({
    consentStatus: 'granted',
    firstTouch: ytThenWa.first_touch,
    lastPaidTouch: {
      utm_source: 'instagram',
      utm_medium: 'paid_social',
      utm_campaign: 'ig_retargeting_02',
      campaign_id: '1202111111',
      adgroup_id: '1202222222',
      ad_id: '1202333333',
      fbclid: 'IwAR_ig_retargeting_02',
      landing_page: '/hosting',
      referrer_domain: 'l.instagram.com',
      visited_at: '2026-12-18T10:30:00.000Z'
    },
    lastTouch: {
      utm_source: 'whatsapp',
      utm_medium: 'community',
      utm_campaign: 'recordatorio_live',
      landing_page: '/register',
      referrer_domain: 'wa.me',
      visited_at: '2026-12-18T15:00:00.000Z'
    }
  });

  assert.equal(threeDistinct.first_touch_channel, CHANNEL_CODES.YOUTUBE_ADS, 'first_touch se mantiene en YouTube Ads');
  assert.equal(threeDistinct.last_paid_touch_channel, CHANNEL_CODES.INSTAGRAM_ADS, 'last_paid_touch refleja Instagram Ads');
  assert.equal(threeDistinct.last_touch_channel, CHANNEL_CODES.WHATSAPP, 'last_touch refleja WhatsApp');
  assert.equal(threeDistinct.first_touch.campaign_id, '2099112233');
  assert.equal(threeDistinct.last_paid_touch.campaign_id, '1202111111');
  assert.equal(threeDistinct.last_paid_touch.ad_id, '1202333333');
  assert.equal(threeDistinct.last_paid_touch.fbclid, 'IwAR_ig_retargeting_02');
  assert.equal(threeDistinct.last_touch.utm_campaign, 'recordatorio_live');

  // Caso C: Tráfico exclusivamente orgánico -> last_paid_touch debe permanecer null
  const organicOnly = buildAttributionRecord({
    consentStatus: 'granted',
    firstTouch: {
      utm_source: 'youtube',
      utm_medium: 'organic',
      landing_page: '/',
      referrer_domain: 'youtube.com',
      visited_at: '2026-12-18T09:00:00.000Z'
    },
    lastTouch: {
      utm_source: 'whatsapp',
      utm_medium: 'community',
      landing_page: '/register',
      referrer_domain: 'wa.me',
      visited_at: '2026-12-18T10:00:00.000Z'
    }
  });
  assert.equal(organicOnly.first_touch_channel, CHANNEL_CODES.YOUTUBE_ORGANIC);
  assert.equal(organicOnly.last_paid_touch_channel, null);
  assert.equal(organicOnly.last_paid_touch, null);
  assert.equal(organicOnly.last_touch_channel, CHANNEL_CODES.WHATSAPP);
});

// ============================================================================
// 4. REGISTRO END-TO-END (YOUTUBE ADS, META ADS, ORGÁNICO, DIRECTO, SIN CONSENTIMIENTO)
// ============================================================================

test('4.1 Registro E2E con coexistencia de First Touch, Last Paid Touch y Last Touch + seguridad Fase 0', async () => {
  const res = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Laura MultiTouch',
      email: 'laura.multitouch@example.test',
      password: 'PasswordSegura123',
      role: 'admin', // Fase 0 sigue ignorando role del cliente
      attribution: {
        consentStatus: 'granted',
        consentUpdatedAt: '2026-12-18T09:00:00.000Z',
        consentPolicyVersion: '2026-phase1a-v1',
        firstTouch: {
          utm_source: 'youtube',
          utm_medium: 'paid_video',
          utm_campaign: 'yt_evergreen_hotmart',
          utm_content: 'video_hook_03',
          campaign_id: '210000001',
          adgroup_id: '160000001',
          ad_id: '710000001',
          gclid: 'EAIaIQobChMI_yt_e2e_01',
          landing_page: '/',
          referrer_domain: 'youtube.com',
          visited_at: '2026-12-18T08:55:00.000Z'
        },
        lastPaidTouch: {
          utm_source: 'instagram',
          utm_medium: 'paid_social',
          utm_campaign: 'ig_retargeting_q4',
          campaign_id: '120299901',
          adgroup_id: '120299902',
          ad_id: '120299903',
          fbclid: 'IwAR_ig_last_paid_e2e',
          landing_page: '/hosting',
          referrer_domain: 'l.instagram.com',
          visited_at: '2026-12-18T11:00:00.000Z'
        },
        lastTouch: {
          utm_source: 'whatsapp',
          utm_medium: 'community',
          utm_campaign: 'grupo_comunidad',
          landing_page: '/register',
          referrer_domain: 'wa.me',
          visited_at: '2026-12-18T14:00:00.000Z'
        }
      }
    }
  });

  assert.equal(res.status, 201);
  assert.equal(res.json.user.role, 'user', 'Fase 0 intacta: rol siempre user');
  assert.equal(res.json.user.gclid, undefined);
  assert.equal(res.json.user.attribution, undefined);

  const saved = mockDb.attributions.get(String(res.json.user.id));
  assert.ok(saved);
  assert.equal(saved.first_touch_channel, CHANNEL_CODES.YOUTUBE_ADS);
  assert.equal(saved.last_paid_touch_channel, CHANNEL_CODES.INSTAGRAM_ADS);
  assert.equal(saved.last_touch_channel, CHANNEL_CODES.WHATSAPP);
  assert.equal(saved.first_gclid, 'EAIaIQobChMI_yt_e2e_01');
  assert.equal(saved.last_paid_campaign_id, '120299901');
  assert.equal(saved.last_paid_ad_id, '120299903');
  assert.equal(saved.last_paid_fbclid, 'IwAR_ig_last_paid_e2e');
  assert.equal(saved.last_utm_source, 'whatsapp');

  const adminToken = makeToken(mockDb.users[0]);
  const adminRes = await request(`/api/admin/users/${res.json.user.id}/attribution`, { token: adminToken });
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.json.diagnostic.state, DIAGNOSTIC_STATES.CAPTURED);
  assert.equal(adminRes.json.attribution.firstTouchChannel, CHANNEL_CODES.YOUTUBE_ADS);
  assert.equal(adminRes.json.attribution.lastPaidTouchChannel, CHANNEL_CODES.INSTAGRAM_ADS);
  assert.equal(adminRes.json.attribution.lastTouchChannel, CHANNEL_CODES.WHATSAPP);
  assert.equal(adminRes.json.attribution.lastPaidTouch.ad_id, '120299903');
});

test('4.2 Registro E2E sin consentimiento y sin payload: nunca bloquea y clasifica diagnósticos correctamente', async () => {
  const adminToken = makeToken(mockDb.users[0]);

  const deniedRes = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Elena Privada',
      email: 'elena.denied@example.test',
      password: 'PasswordSegura123',
      attribution: {
        consentStatus: 'denied',
        consentUpdatedAt: '2026-12-18T09:40:00.000Z',
        firstTouch: {
          utm_source: 'youtube',
          utm_medium: 'cpc',
          gclid: 'EAIa_NO_DEBE_GUARDARSE',
          fbclid: 'IwAR_NO_DEBE_GUARDARSE',
          landing_page: '/'
        }
      }
    }
  });
  assert.equal(deniedRes.status, 201);
  const deniedRow = mockDb.attributions.get(String(deniedRes.json.user.id));
  assert.equal(deniedRow.consent_status, 'denied');
  assert.equal(deniedRow.first_gclid, null);
  assert.equal(deniedRow.last_paid_gclid, null);

  const deniedDiag = await request(`/api/admin/users/${deniedRes.json.user.id}/attribution`, { token: adminToken });
  assert.equal(deniedDiag.status, 200);
  assert.equal(deniedDiag.json.diagnostic.state, DIAGNOSTIC_STATES.NO_CONSENT);

  const noAttrRes = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Mateo SinPayload',
      email: 'mateo.noattr@example.test',
      password: 'PasswordSegura123'
    }
  });
  assert.equal(noAttrRes.status, 201);
  const noAttrDiag = await request(`/api/admin/users/${noAttrRes.json.user.id}/attribution`, { token: adminToken });
  assert.equal(noAttrDiag.status, 200);
  assert.equal(noAttrDiag.json.diagnostic.state, DIAGNOSTIC_STATES.NO_ATTRIBUTION);
});

// ============================================================================
// 5. REVOCACIÓN POST-REGISTRO DE CONSENTIMIENTO EN BACKEND
// ============================================================================

test('5.1 Revocación post-registro vía PUT /api/auth/me/consent elimina identificadores y refleja estado revocado', async () => {
  // 1) Sin token -> 401
  const unauth = await request('/api/auth/me/consent', {
    method: 'PUT',
    body: { marketing: false, analytics: false }
  });
  assert.equal(unauth.status, 401);

  // 2) Usuario se registra con consentimiento concedido y atribución de pago completa
  const regRes = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Sofía Revoca',
      email: 'sofia.revoca@example.test',
      password: 'PasswordSegura123',
      attribution: {
        consentStatus: 'granted',
        consentPolicyVersion: '2026-phase1a-v1',
        firstTouch: {
          utm_source: 'youtube',
          utm_medium: 'paid_video',
          utm_campaign: 'yt_revocation_test',
          campaign_id: '999001',
          adgroup_id: '999002',
          ad_id: '999003',
          gclid: 'GCLID_SENSIBLE_A_BORRAR',
          landing_page: '/',
          referrer_domain: 'youtube.com',
          visited_at: '2026-12-18T08:00:00.000Z'
        },
        lastPaidTouch: {
          utm_source: 'facebook',
          utm_medium: 'paid_social',
          utm_campaign: 'fb_revocation_test',
          campaign_id: '888001',
          fbclid: 'FBCLID_SENSIBLE_A_BORRAR',
          landing_page: '/hosting',
          referrer_domain: 'l.facebook.com',
          visited_at: '2026-12-18T09:00:00.000Z'
        }
      }
    }
  });
  assert.equal(regRes.status, 201);
  const userId = regRes.json.user.id;
  const userToken = regRes.json.token;

  const before = mockDb.attributions.get(String(userId));
  assert.equal(before.first_gclid, 'GCLID_SENSIBLE_A_BORRAR');
  assert.equal(before.last_paid_fbclid, 'FBCLID_SENSIBLE_A_BORRAR');

  // 3) Usuario autenticado revoca consentimiento después del registro
  const revokeRes = await request('/api/auth/me/consent', {
    method: 'PUT',
    token: userToken,
    body: {
      marketing: false,
      analytics: false,
      policyVersion: '2026-phase1a-v1'
    }
  });
  assert.equal(revokeRes.status, 200);
  assert.equal(revokeRes.json.ok, true);
  assert.equal(revokeRes.json.consentStatus, 'denied');
  assert.equal(revokeRes.json.identifiersPurged, true);

  // 4) Verificar purga completa en DB de first_*, last_* y last_paid_*
  const after = mockDb.attributions.get(String(userId));
  assert.equal(after.consent_status, 'denied');
  assert.ok(after.revoked_at, 'Debe registrar fecha de revocación');
  assert.equal(after.acquisition_channel, 'unknown');
  assert.equal(after.first_touch_channel, 'unknown');
  assert.equal(after.last_touch_channel, 'unknown');
  assert.equal(after.last_paid_touch_channel, null);
  assert.equal(after.first_gclid, null);
  assert.equal(after.first_utm_campaign, null);
  assert.equal(after.first_campaign_id, null);
  assert.equal(after.last_gclid, null);
  assert.equal(after.last_paid_fbclid, null);
  assert.equal(after.last_paid_campaign_id, null);

  // 5) Verificar vista administrativa y diagnóstico post-revocación
  const adminToken = makeToken(mockDb.users[0]);
  const adminCheck = await request(`/api/admin/users/${userId}/attribution`, { token: adminToken });
  assert.equal(adminCheck.status, 200);
  assert.equal(adminCheck.json.diagnostic.state, DIAGNOSTIC_STATES.NO_CONSENT);
  assert.equal(adminCheck.json.diagnostic.label, 'Consentimiento revocado');
  assert.equal(adminCheck.json.attribution.lastPaidTouch, null);
  assert.equal(adminCheck.json.attribution.firstTouch.gclid, null);
});

// ============================================================================
// 6. DIAGNÓSTICO DE ERRORES DE PERSISTENCIA SIN BLOQUEO NI PII EN LOGS
// ============================================================================

test('6.1 Fallo técnico al guardar atribución no bloquea el registro, registra diagnóstico sin PII y se diferencia de usuario antiguo', async () => {
  const simulatedErr = new Error('Lock wait timeout exceeded; try restarting transaction');
  simulatedErr.code = 'ER_LOCK_WAIT_TIMEOUT';
  simulatedErr.errno = 1205;
  mockDb.failNextAttributionInsert = simulatedErr;

  const secretEmail = 'usuario.fallo.db@example.test';
  const secretGclid = 'GCLID_SECRETO_NO_LOGUEAR_999';
  const secretCampaign = 'campana_sensible_no_loguear';

  const regRes = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Andrés FalloDB',
      email: secretEmail,
      password: 'PasswordSegura123',
      attribution: {
        consentStatus: 'granted',
        firstTouch: {
          utm_source: 'youtube',
          utm_medium: 'paid_video',
          utm_campaign: secretCampaign,
          gclid: secretGclid,
          landing_page: '/'
        }
      }
    }
  });

  // 1) El registro NUNCA se bloquea
  assert.equal(regRes.status, 201, 'El alta de usuario debe completarse aunque falle user_attribution');
  const failedUserId = regRes.json.user.id;
  assert.equal(mockDb.attributions.has(String(failedUserId)), false);

  // 2) Se registró log de diagnóstico libre de PII e identificadores publicitarios
  const diagLog = mockDb.activityLogs.find(
    (l) => l.action_type === 'ATTRIBUTION_PERSISTENCE_ERROR' && String(l.entity_id) === String(failedUserId)
  );
  assert.ok(diagLog, 'Debe existir registro de diagnóstico técnico en system_activity_logs');
  const rawDetails = String(diagLog.details || '');
  assert.equal(rawDetails.includes(secretEmail), false, 'El log NO debe contener email');
  assert.equal(rawDetails.includes(secretGclid), false, 'El log NO debe contener gclid');
  assert.equal(rawDetails.includes(secretCampaign), false, 'El log NO debe contener utm_campaign');
  assert.equal(rawDetails.includes('ER_LOCK_WAIT_TIMEOUT'), true, 'Debe conservar código técnico de error');

  // 3) Admin distingue inequívocamente persistence_error vs legacy_user
  const adminToken = makeToken(mockDb.users[0]);

  const errDiagRes = await request(`/api/admin/users/${failedUserId}/attribution`, { token: adminToken });
  assert.equal(errDiagRes.status, 200);
  assert.equal(errDiagRes.json.attribution, null);
  assert.equal(errDiagRes.json.diagnostic.state, DIAGNOSTIC_STATES.PERSISTENCE_ERROR);
  assert.equal(errDiagRes.json.diagnostic.errorCode, 'ER_LOCK_WAIT_TIMEOUT');

  const legacyRes = await request('/api/admin/users/99/attribution', { token: adminToken });
  assert.equal(legacyRes.status, 200);
  assert.equal(legacyRes.json.attribution, null);
  assert.equal(legacyRes.json.diagnostic.state, DIAGNOSTIC_STATES.LEGACY_USER);
});

// ============================================================================
// 7. IDEMPOTENCIA Y PROTECCIÓN ADMINISTRATIVA
// ============================================================================

test('7.1 Ausencia de duplicados y control de acceso administrativo (401/403/404)', async () => {
  const targetUserId = 2;
  await saveUserAttribution(targetUserId, {
    consentStatus: 'granted',
    firstTouch: {
      utm_source: 'youtube',
      utm_medium: 'cpc',
      utm_campaign: 'primera_campana',
      gclid: 'GCLID_ORIGINAL',
      landing_page: '/'
    }
  });

  await saveUserAttribution(targetUserId, {
    consentStatus: 'granted',
    firstTouch: {
      utm_source: 'facebook',
      utm_medium: 'paid_social',
      utm_campaign: 'intento_duplicado',
      fbclid: 'FBCLID_DUPLICADO',
      landing_page: '/hosting'
    }
  });

  const saved = mockDb.attributions.get(String(targetUserId));
  assert.equal(saved.first_utm_campaign, 'primera_campana');
  assert.equal(saved.first_gclid, 'GCLID_ORIGINAL');
  assert.equal(saved.first_fbclid, null);

  const adminToken = makeToken(mockDb.users[0]);
  const userToken = makeToken(mockDb.users[1]);

  assert.equal((await request('/api/admin/users/2/attribution')).status, 401);
  assert.equal((await request('/api/admin/users/2/attribution', { token: userToken })).status, 403);
  assert.equal((await request('/api/admin/users/999999/attribution', { token: adminToken })).status, 404);
});
