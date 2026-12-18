import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// ============================================================================
// Pruebas de Integración Fase 2 contra MySQL REAL de pruebas/staging
// Guardarraíles estrictos anti-producción:
// - Exige TEST_DB_HOST, TEST_DB_USER y TEST_DB_NAME explícitos.
// - Aborta si NODE_ENV === 'production'.
// - Aborta si TEST_DB_NAME no contiene 'test', 'staging' o 'dev'.
// - Si no hay variables TEST_DB_*, omite (SKIP) limpiamente sin tocar nada.
// ============================================================================

const HAS_TEST_DB = Boolean(
  process.env.TEST_DB_HOST && process.env.TEST_DB_USER && process.env.TEST_DB_NAME
);

if (process.env.NODE_ENV === 'production') {
  throw new Error('BLOQUEADO: phase2Integration.test.mjs no puede ejecutarse con NODE_ENV=production.');
}

if (HAS_TEST_DB && !/(test|staging|dev)/i.test(process.env.TEST_DB_NAME)) {
  throw new Error(
    `BLOQUEADO: TEST_DB_NAME="${process.env.TEST_DB_NAME}" debe contener "test", "staging" o "dev" para evitar tocar producción.`
  );
}

test('Integración MySQL real Fase 2 (WhatsApp, enlace opaco DreamHost, operaciones sin duplicados y restricción de ingresos)', {
  skip: !HAS_TEST_DB
    ? 'TEST_DB_HOST/TEST_DB_USER/TEST_DB_NAME no configurados en este entorno; omitido de forma segura.'
    : false
}, async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'phase2_real_db_integration_secret_at_least_48_chars_012345';
  process.env.DB_HOST = process.env.TEST_DB_HOST;
  process.env.DB_PORT = process.env.TEST_DB_PORT || '3306';
  process.env.DB_USER = process.env.TEST_DB_USER;
  process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD || '';
  process.env.DB_NAME = process.env.TEST_DB_NAME;

  const { default: express } = await import('express');
  const { default: jwt } = await import('jsonwebtoken');
  const { default: pool } = await import('../db.js');
  const { default: initDb } = await import('../initDb.js');
  const { JWT_SECRET, JWT_ALGORITHM } = await import('../jwtConfig.js');
  const { default: adminRoutes } = await import('../routes/adminRoutes.js');

  await initDb();

  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRoutes);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const createdUserIds = [];
  const suffix = `it2_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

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

  try {
    const [adminIns] = await pool.query(
      `INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, 'admin', 1)`,
      ['Admin Test 2', `admin.${suffix}@example.test`, 'hash_test_only']
    );
    const adminId = adminIns.insertId;
    createdUserIds.push(adminId);

    const [userIns] = await pool.query(
      `INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, 'user', 1)`,
      ['Usuario Test 2', `user.${suffix}@example.test`, 'hash_test_only']
    );
    const userId = userIns.insertId;
    createdUserIds.push(userId);

    const adminToken = jwt.sign(
      { id: adminId, email: `admin.${suffix}@example.test`, role: 'admin' },
      JWT_SECRET,
      { expiresIn: '1h', algorithm: JWT_ALGORITHM }
    );

    const waId = `wa_${Math.floor(1000 + Math.random() * 8999)}`;

    // 1. Generar enlace sin WhatsApp -> aff_sub=asignar y aff_sub2=amref_*
    const linkBeforeWa = await reqJson(`/api/admin/users/${userId}/commercial-tracking/referral-link`, {
      method: 'POST',
      token: adminToken,
      body: {}
    });
    assert.equal(linkBeforeWa.status, 200);
    assert.match(linkBeforeWa.json.referralCode, /^amref_[a-f0-9]{12}$/);
    const opaqueCode = linkBeforeWa.json.referralCode;
    assert.equal(
      linkBeforeWa.json.affiliateLink,
      `https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=AprendeMark&url_id=146&aff_sub=asignar&aff_sub2=${opaqueCode}`
    );

    // 2. Asignar identificador externo de WhatsApp -> actualiza aff_sub conservando aff_sub2 intacto
    const contactRes = await reqJson(`/api/admin/users/${userId}/commercial-tracking/contact`, {
      method: 'PUT',
      token: adminToken,
      body: { whatsappExternalId: waId, commercialNote: 'Prueba integración Fase 2' }
    });
    assert.equal(contactRes.status, 200);
    assert.equal(contactRes.json.tracking.profile.referralCode, opaqueCode);
    assert.equal(
      contactRes.json.tracking.profile.affiliateLink,
      `https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=AprendeMark&url_id=146&aff_sub=${waId}&aff_sub2=${opaqueCode}`
    );

    const txId = `DH-${suffix}`;
    const opRes = await reqJson(`/api/admin/users/${userId}/commercial-tracking/dreamhost-operations`, {
      method: 'POST',
      token: adminToken,
      body: {
        reportedPurchaseDate: '2026-06-15',
        externalTransactionId: txId,
        estimatedCommission: 133.33,
        currency: 'USD'
      }
    });
    assert.equal(opRes.status, 201);

    const dupRes = await reqJson(`/api/admin/users/${userId}/commercial-tracking/dreamhost-operations`, {
      method: 'POST',
      token: adminToken,
      body: {
        reportedPurchaseDate: '2026-06-15',
        externalTransactionId: txId,
        estimatedCommission: 133.33,
        currency: 'USD'
      }
    });
    assert.equal(dupRes.status, 409);

    const paidRes = await reqJson(
      `/api/admin/users/${userId}/commercial-tracking/dreamhost-operations/${opRes.json.operation.id}`,
      {
        method: 'PUT',
        token: adminToken,
        body: {
          purchaseVerificationStatus: 'verified',
          commissionStatus: 'paid',
          actualCommission: 133.33,
          approvedAt: '2026-07-01',
          paidAt: '2026-09-15'
        }
      }
    );
    assert.equal(paidRes.status, 200);
    assert.equal(paidRes.json.tracking.summary.byCurrency[0].collectedRevenue, 133.33);

    // Confirmar que no se crearon suscripciones automáticas
    const [subs] = await pool.query('SELECT COUNT(*) AS cnt FROM user_subscriptions WHERE user_id = ?', [userId]);
    assert.equal(Number(subs[0].cnt), 0);
  } finally {
    for (const uid of createdUserIds) {
      await pool.query('DELETE FROM dreamhost_operations WHERE user_id = ?', [uid]).catch(() => {});
      await pool.query('DELETE FROM user_dreamhost_referral_codes WHERE user_id = ?', [uid]).catch(() => {});
      await pool.query('DELETE FROM user_commercial_profiles WHERE user_id = ?', [uid]).catch(() => {});
      await pool.query('DELETE FROM system_activity_logs WHERE user_id = ?', [uid]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id = ?', [uid]).catch(() => {});
    }
    await new Promise((resolve) => server.close(resolve));
    await pool.end().catch(() => {});
  }
});
