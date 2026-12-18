import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// ============================================================================
// Pruebas de Integración Fase 1B contra MySQL REAL de pruebas/staging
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
  throw new Error('BLOQUEADO: phase1bIntegration.test.mjs no puede ejecutarse con NODE_ENV=production.');
}

if (HAS_TEST_DB && !/(test|staging|dev)/i.test(process.env.TEST_DB_NAME)) {
  throw new Error(
    `BLOQUEADO: TEST_DB_NAME="${process.env.TEST_DB_NAME}" debe contener "test", "staging" o "dev" para evitar tocar producción.`
  );
}

test('Integración MySQL real Fase 1B (tabla user_commercial_activity, 12 hitos, COALESCE sin duplicados y vista Admin)', {
  skip: !HAS_TEST_DB
    ? 'TEST_DB_HOST/TEST_DB_USER/TEST_DB_NAME no configurados en este entorno; omitido de forma segura.'
    : false
}, async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'phase1b_real_db_integration_secret_at_least_48_chars_012345';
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
  const {
    recordCommercialMilestone,
    clearCommercialActivityCache,
    PRO_ACTIVATION_DISCLAIMER
  } = await import('../commercialActivityService.js');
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
  const suffix = `it1b_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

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
      ['Admin Test 1B', `admin.${suffix}@example.test`, 'hash_test_only']
    );
    const adminId = adminIns.insertId;
    createdUserIds.push(adminId);

    const adminToken = jwt.sign(
      { id: adminId, email: `admin.${suffix}@example.test`, role: 'admin' },
      JWT_SECRET,
      { expiresIn: '1h', algorithm: JWT_ALGORITHM }
    );

    const reg = await reqJson('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Usuario Integración 1B',
        email: `user.${suffix}@example.test`,
        password: 'PasswordSegura123'
      }
    });
    assert.equal(reg.status, 201);
    const userId = reg.json.user.id;
    const userToken = reg.json.token;
    createdUserIds.push(userId);

    await reqJson('/api/auth/survey', {
      method: 'POST',
      token: userToken,
      body: { country: 'México', experienceLevel: 'Intermedio' }
    });

    await recordCommercialMilestone(userId, 'project_created', { mode: 'created', bypassCooldown: true });
    await recordCommercialMilestone(userId, 'strategy_configured', { source: 'manual_generate', bypassCooldown: true });
    await recordCommercialMilestone(userId, 'landing_created', { bypassCooldown: true });
    await recordCommercialMilestone(userId, 'reel_generated', { bypassCooldown: true });
    await recordCommercialMilestone(userId, 'carousel_generated', { bypassCooldown: true });
    await recordCommercialMilestone(userId, 'article_generated', { bypassCooldown: true });

    await reqJson('/api/auth/me/commercial-event', {
      method: 'POST',
      token: userToken,
      body: { eventType: 'free_plan_limit_reached', resource: 'projects' }
    });
    await reqJson('/api/auth/me/commercial-event', {
      method: 'POST',
      token: userToken,
      body: { eventType: 'personalized_support_accessed', channel: 'hosting_offer_page' }
    });

    await recordCommercialMilestone(userId, 'pro_activated', {
      source: 'admin_manual',
      planSlug: 'pro',
      bypassCooldown: true,
      updateLastActivity: false
    });

    // Verificar fila única por usuario en MySQL real
    const [countRows] = await pool.query(
      'SELECT COUNT(*) AS cnt FROM user_commercial_activity WHERE user_id = ?',
      [userId]
    );
    assert.equal(Number(countRows[0].cnt), 1);

    // Verificar respuesta del endpoint admin
    const adminRes = await reqJson(`/api/admin/users/${userId}/commercial-activity`, {
      method: 'GET',
      token: adminToken
    });
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.json.commercialActivity.progress.completedMilestones, 11);
    assert.equal(adminRes.json.commercialActivity.proActivation.isConfirmedSale, false);
    assert.equal(adminRes.json.commercialActivity.proActivation.disclaimer, PRO_ACTIVATION_DISCLAIMER);
  } finally {
    clearCommercialActivityCache();
    for (const uid of createdUserIds) {
      await pool.query('DELETE FROM user_commercial_activity WHERE user_id = ?', [uid]).catch(() => {});
      await pool.query('DELETE FROM system_activity_logs WHERE user_id = ?', [uid]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id = ?', [uid]).catch(() => {});
    }
    await new Promise((resolve) => server.close(resolve));
    await pool.end().catch(() => {});
  }
});
