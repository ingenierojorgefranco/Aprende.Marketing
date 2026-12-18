import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Configurar entorno seguro de pruebas antes de cargar módulos
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'phase2_test_secret_with_at_least_48_characters_long_445566';

const { default: express } = await import('express');
const { default: jwt } = await import('jsonwebtoken');
const { default: pool } = await import('../db.js');
const { JWT_SECRET, JWT_ALGORITHM } = await import('../jwtConfig.js');
const {
  DEFAULT_DREAMHOST_AFFILIATE_BASE_URL,
  generateOpaqueReferralCode,
  validateOpaqueReferralCode,
  buildDreamhostAffiliateLink,
  computeOperationsFinancialSummary
} = await import('../commercialTrackingService.js');
const { default: adminRoutes } = await import('../routes/adminRoutes.js');

// ============================================================================
// Mock en memoria de MySQL (100% aislado de producción)
// ============================================================================
const mockDb = {
  nextOpId: 100,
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

  // user_commercial_profiles lookup
  if (/FROM user_commercial_profiles WHERE user_id = \? LIMIT 1/i.test(normalized)) {
    const row = mockDb.profiles.get(String(params[0]));
    return [row ? [{ ...row }] : []];
  }

  // Duplicate whatsapp_external_id check
  if (/^SELECT user_id FROM user_commercial_profiles WHERE whatsapp_external_id = \? AND user_id <> \? LIMIT 1/i.test(normalized)) {
    const found = Array.from(mockDb.profiles.values()).find(
      (p) => p.whatsapp_external_id === params[0] && String(p.user_id) !== String(params[1])
    );
    return [found ? [{ user_id: found.user_id }] : []];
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
    existing.dreamhost_referral_code = code;
    existing.dreamhost_referral_created_at = createdAt;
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

let server;
let baseUrl;

const makeToken = (user) =>
  jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: '1h', algorithm: JWT_ALGORITHM }
  );

const reqJson = async (path, { method = 'GET', token = null, body = undefined } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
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
// 1. Código opaco y enlace DreamHost sin PII
// ============================================================================
test('Generación de código opaco y enlace DreamHost reutiliza la oferta actual y rechaza correos/teléfonos', () => {
  const code = generateOpaqueReferralCode();
  assert.match(code, /^amref_[a-f0-9]{12}$/);

  const link = buildDreamhostAffiliateLink(code);
  const parsed = new URL(link);
  const baseParsed = new URL(DEFAULT_DREAMHOST_AFFILIATE_BASE_URL);
  assert.equal(parsed.origin + parsed.pathname, baseParsed.origin + baseParsed.pathname);
  assert.equal(parsed.searchParams.get('offer_id'), '8');
  assert.equal(parsed.searchParams.get('aff_id'), '3330');
  assert.equal(parsed.searchParams.get('source'), 'paginahosting');
  assert.equal(parsed.searchParams.get('aff_sub'), code);

  // Rechazar PII en el identificador de referido
  assert.throws(() => validateOpaqueReferralCode('cliente@gmail.com'), /correos electrónicos/i);
  assert.throws(() => validateOpaqueReferralCode('+573001234567'), /teléfono/i);
  assert.throws(() => validateOpaqueReferralCode('3001234567'), /teléfono/i);
});

// ============================================================================
// 2. Asociación opcional de identificador externo de WhatsApp
// ============================================================================
test('Asociación opcional de WhatsApp vincula con users.id, impide duplicados entre usuarios y permite limpiar', async () => {
  const adminToken = makeToken(mockDb.users[0]);

  const res1 = await reqJson('/api/admin/users/10/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: 'wa_ext_chat_9981', commercialNote: 'Contactado por sesión 1-a-1' }
  });
  assert.equal(res1.status, 200);
  assert.equal(res1.json.tracking.profile.whatsappExternalId, 'wa_ext_chat_9981');
  assert.equal(res1.json.tracking.profile.commercialNote, 'Contactado por sesión 1-a-1');

  // Intentar asociar el mismo ID externo de WhatsApp a otro usuario -> 409 Conflict
  const dup = await reqJson('/api/admin/users/11/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: 'wa_ext_chat_9981' }
  });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.code, 'DUPLICATE_WHATSAPP_ID');

  // Limpiar asociación opcional
  const cleared = await reqJson('/api/admin/users/10/commercial-tracking/contact', {
    method: 'PUT',
    token: adminToken,
    body: { whatsappExternalId: null, commercialNote: null }
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.tracking.profile.whatsappExternalId, null);
});

// ============================================================================
// 3. Generación idempotente de enlace opaco + rotación explícita
// ============================================================================
test('POST /referral-link genera enlace opaco idempotente y solo rota con regenerate=true', async () => {
  const adminToken = makeToken(mockDb.users[0]);

  const first = await reqJson('/api/admin/users/10/commercial-tracking/referral-link', {
    method: 'POST',
    token: adminToken,
    body: {}
  });
  assert.equal(first.status, 200);
  assert.equal(first.json.created, true);
  assert.match(first.json.referralCode, /^amref_[a-f0-9]{12}$/);
  assert.ok(first.json.affiliateLink.includes(`aff_sub=${first.json.referralCode}`));
  assert.doesNotMatch(first.json.affiliateLink, /cliente\.dh@aprende\.test/i);

  // Segundo llamado sin regenerate -> devuelve exactamente el mismo código
  const second = await reqJson('/api/admin/users/10/commercial-tracking/referral-link', {
    method: 'POST',
    token: adminToken,
    body: {}
  });
  assert.equal(second.status, 200);
  assert.equal(second.json.created, false);
  assert.equal(second.json.referralCode, first.json.referralCode);

  // Rotación explícita
  const rotated = await reqJson('/api/admin/users/10/commercial-tracking/referral-link', {
    method: 'POST',
    token: adminToken,
    body: { regenerate: true }
  });
  assert.equal(rotated.status, 200);
  assert.equal(rotated.json.created, true);
  assert.notEqual(rotated.json.referralCode, first.json.referralCode);
});

// ============================================================================
// 4. Operaciones DreamHost: sin duplicados, sin ingresos falsos, sin auto-activar PRO
// ============================================================================
test('Operaciones DreamHost impiden duplicados, bloquean cobros no verificados y nunca activan PRO automáticamente', async () => {
  const adminToken = makeToken(mockDb.users[0]);
  const initialSubMutations = mockDb.subscriptionMutations;
  const initialPlanMutations = mockDb.planLimitMutations;

  // 4.1 Registrar operación pendiente y no verificada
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

  // 4.2 Bloquear transacción externa duplicada (409)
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

  // 4.3 Prohibir aprobar o marcar pagada una compra no verificada (400)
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

  // 4.4 Prohibir marcar pagada sin comisión real > 0 (400)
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

  // 4.5 Prohibir vincular una suscripción PRO perteneciente a otro usuario (400)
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

  // 4.6 Verificar compra y marcar como pagada con comisión real -> ahora sí cuenta como ingreso cobrado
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
// 5. Cálculo financiero puro: separación estricta de estados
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
// 6. Control de acceso (401/403/404)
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
