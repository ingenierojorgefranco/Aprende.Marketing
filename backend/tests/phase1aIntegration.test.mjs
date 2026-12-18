import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// ============================================================================
// Pruebas de Integración Fase 1A contra MySQL REAL de pruebas/staging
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
  throw new Error('BLOQUEADO: phase1aIntegration.test.mjs no puede ejecutarse con NODE_ENV=production.');
}

if (HAS_TEST_DB && !/(test|staging|dev)/i.test(process.env.TEST_DB_NAME)) {
  throw new Error(
    `BLOQUEADO: TEST_DB_NAME="${process.env.TEST_DB_NAME}" debe contener "test", "staging" o "dev" para evitar tocar producción.`
  );
}

test('Integración MySQL real Fase 1A (Last Paid Touch, revocación post-registro, diagnóstico y sin duplicados)', {
  skip: !HAS_TEST_DB
    ? 'TEST_DB_HOST/TEST_DB_USER/TEST_DB_NAME no configurados en este entorno; omitido de forma segura.'
    : false
}, async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'phase1a_real_db_integration_secret_at_least_48_chars_012345';
  process.env.DB_HOST = process.env.TEST_DB_HOST;
  process.env.DB_PORT = process.env.TEST_DB_PORT || '3306';
  process.env.DB_USER = process.env.TEST_DB_USER;
  process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD || '';
  process.env.DB_NAME = process.env.TEST_DB_NAME;

  const { default: express } = await import('express');
  const { default: jwt } = await import('jsonwebtoken');
  const { default: pool } = await import('../db.js');
  const { initDatabase } = await import('../initDb.js');
  const { JWT_SECRET, JWT_ALGORITHM } = await import('../jwtConfig.js');
  const { CHANNEL_CODES, DIAGNOSTIC_STATES } = await import('../attributionService.js');
  const { router: authRoutes } = await import('../routes/authRoutes.js');
  const { default: adminRoutes } = await import('../routes/adminRoutes.js');

  await initDatabase();

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const createdUserIds = [];
  const suffix = `it_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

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
    // Crear admin temporal de pruebas
    const [adminIns] = await pool.query(
      `INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, 'admin', 1)`,
      ['Admin Test', `admin.${suffix}@example.test`, 'hash_test_only']
    );
    const adminId = adminIns.insertId;
    createdUserIds.push(adminId);

    const adminToken = jwt.sign(
      { id: adminId, email: `admin.${suffix}@example.test`, role: 'admin' },
      JWT_SECRET,
      { expiresIn: '1h', algorithm: JWT_ALGORITHM }
    );

    // 1) Registro E2E con First Touch (YouTube Ads), Last Paid Touch (Instagram Ads) y Last Touch (WhatsApp)
    const reg = await reqJson('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Usuario Integración',
        email: `user.${suffix}@example.test`,
        password: 'PasswordSegura123',
        attribution: {
          consentStatus: 'granted',
          consentPolicyVersion: '2026-phase1a-v1',
          firstTouch: {
            utm_source: 'youtube',
            utm_medium: 'paid_video',
            utm_campaign: 'yt_real_db_01',
            campaign_id: '501001',
            adgroup_id: '501002',
            ad_id: '501003',
            gclid: 'GCLID_REAL_DB_01',
            landing_page: '/',
            referrer_domain: 'youtube.com',
            visited_at: '2026-12-18T08:00:00.000Z'
          },
          lastPaidTouch: {
            utm_source: 'instagram',
            utm_medium: 'paid_social',
            utm_campaign: 'ig_real_db_02',
            campaign_id: '601001',
            adgroup_id: '601002',
            ad_id: '601003',
            fbclid: 'FBCLID_REAL_DB_02',
            landing_page: '/hosting',
            referrer_domain: 'l.instagram.com',
            visited_at: '2026-12-18T10:00:00.000Z'
          },
          lastTouch: {
            utm_source: 'whatsapp',
            utm_medium: 'community',
            utm_campaign: 'wa_real_db',
            landing_page: '/register',
            referrer_domain: 'wa.me',
            visited_at: '2026-12-18T12:00:00.000Z'
          }
        }
      }
    });

    assert.equal(reg.status, 201);
    const userId = reg.json.user.id;
    const userToken = reg.json.token;
    createdUserIds.push(userId);

    // 2) Validar en MySQL que existe exactamente 1 fila con los 3 touches intactos
    const [rows] = await pool.query('SELECT * FROM user_attribution WHERE user_id = ?', [userId]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].first_touch_channel, CHANNEL_CODES.YOUTUBE_ADS);
    assert.equal(rows[0].last_paid_touch_channel, CHANNEL_CODES.INSTAGRAM_ADS);
    assert.equal(rows[0].last_touch_channel, CHANNEL_CODES.WHATSAPP);
    assert.equal(rows[0].last_paid_fbclid, 'FBCLID_REAL_DB_02');

    // 3) Validar endpoint admin
    const adminView = await reqJson(`/api/admin/users/${userId}/attribution`, { token: adminToken });
    assert.equal(adminView.status, 200);
    assert.equal(adminView.json.diagnostic.state, DIAGNOSTIC_STATES.CAPTURED);
    assert.equal(adminView.json.attribution.lastPaidTouch.ad_id, '601003');

    // 4) Revocación post-registro en MySQL real
    const revoke = await reqJson('/api/auth/me/consent', {
      method: 'PUT',
      token: userToken,
      body: { marketing: false, analytics: false, policyVersion: '2026-phase1a-v1' }
    });
    assert.equal(revoke.status, 200);
    assert.equal(revoke.json.identifiersPurged, true);

    const [rowsAfter] = await pool.query('SELECT * FROM user_attribution WHERE user_id = ?', [userId]);
    assert.equal(rowsAfter.length, 1);
    assert.equal(rowsAfter[0].consent_status, 'denied');
    assert.ok(rowsAfter[0].revoked_at);
    assert.equal(rowsAfter[0].first_gclid, null);
    assert.equal(rowsAfter[0].last_paid_fbclid, null);
    assert.equal(rowsAfter[0].last_paid_touch_channel, null);

    const adminAfterRevoke = await reqJson(`/api/admin/users/${userId}/attribution`, { token: adminToken });
    assert.equal(adminAfterRevoke.status, 200);
    assert.equal(adminAfterRevoke.json.diagnostic.state, DIAGNOSTIC_STATES.NO_CONSENT);
  } finally {
    // Limpieza automática de registros temporales de prueba
    for (const id of createdUserIds) {
      await pool.query('DELETE FROM system_activity_logs WHERE user_id = ? OR entity_id = ?', [id, String(id)]).catch(() => {});
      await pool.query('DELETE FROM user_attribution WHERE user_id = ?', [id]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id = ?', [id]).catch(() => {});
    }
    await new Promise((resolve) => server.close(resolve));
    await pool.end().catch(() => {});
  }
});
