import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

/**
 * Suite de pruebas de integración real para Fase 0 (BD MySQL y GCS independientes de producción).
 *
 * Requisitos de ejecución segura (entorno de staging/pruebas dedicado):
 *   TEST_DB_HOST=127.0.0.1
 *   TEST_DB_PORT=3306
 *   TEST_DB_USER=test_user
 *   TEST_DB_PASSWORD=<password_de_pruebas>
 *   TEST_DB_NAME=aprende_marketing_test   (DEBE contener "test", "staging" o "dev")
 *   TEST_JWT_SECRET=<secreto_pruebas_min_32_chars>
 *   TEST_GCS_BUCKET_NAME=am-multimedia-assets-test   (opcional; NUNCA el bucket de producción)
 *
 * Ejecución:
 *   node --test backend/tests/phase0Integration.test.mjs
 */

const PROD_BUCKET_NAME = 'am-multimedia-assets';

const isConfigured = Boolean(
  process.env.TEST_DB_HOST &&
  process.env.TEST_DB_USER &&
  process.env.TEST_DB_NAME
);

if (!isConfigured) {
  test('Integración real Fase 0 omitida: variables TEST_DB_* no configuradas en este entorno', (t) => {
    t.skip('Configura TEST_DB_HOST, TEST_DB_USER, TEST_DB_PASSWORD y TEST_DB_NAME (con sufijo test/staging/dev) para ejecutar contra MySQL y GCS de pruebas.');
  });
} else {
  // Barreras anti-producción obligatorias
  if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') {
    throw new Error('[ABORTADO] Las pruebas de integración nunca deben ejecutarse con NODE_ENV=production.');
  }
  if (!/(test|staging|dev)/i.test(process.env.TEST_DB_NAME)) {
    throw new Error('[ABORTADO] TEST_DB_NAME debe incluir "test", "staging" o "dev" para evitar tocar bases de datos de producción.');
  }
  if (process.env.TEST_GCS_BUCKET_NAME && process.env.TEST_GCS_BUCKET_NAME.trim() === PROD_BUCKET_NAME) {
    throw new Error(`[ABORTADO] TEST_GCS_BUCKET_NAME no puede ser el bucket de producción (${PROD_BUCKET_NAME}).`);
  }

  // Redirigir variables del backend exclusivamente a la BD y bucket de pruebas
  process.env.NODE_ENV = 'test';
  delete process.env.INSTANCE_CONNECTION_NAME;
  process.env.DB_HOST = process.env.TEST_DB_HOST;
  process.env.DB_PORT = process.env.TEST_DB_PORT || '3306';
  process.env.DB_USER = process.env.TEST_DB_USER;
  process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD || '';
  process.env.DB_NAME = process.env.TEST_DB_NAME;
  process.env.JWT_SECRET =
    process.env.TEST_JWT_SECRET ||
    'integration_test_jwt_secret_only_for_isolated_test_env_1234567890';
  process.env.GCS_BUCKET_NAME =
    process.env.TEST_GCS_BUCKET_NAME || 'am-multimedia-assets-test';

  const { JWT_SECRET, JWT_ALGORITHM } = await import('../jwtConfig.js');
  const { default: pool } = await import('../db.js');
  const { default: initDb } = await import('../initDb.js');
  const { authMiddleware, adminMiddleware } = await import('../authMiddleware.js');
  const { router: authRoutes } = await import('../routes/authRoutes.js');
  const { default: hookRoutes } = await import('../routes/hookRoutes.js');
  const { default: carouselRoutes } = await import('../routes/carouselRoutes.js');
  const { default: masterStepVideoRoutes } = await import('../routes/masterStepVideoRoutes.js');
  const { default: uploadRoutes } = await import('../routes/uploadRoutes.js');
  const { default: systemRoutes } = await import('../routes/systemRoutes.js');

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/hooks', hookRoutes);
  app.use('/api/carousels', carouselRoutes);
  app.use('/api/master-step-videos', masterStepVideoRoutes);
  app.use('/api/upload', uploadRoutes);
  app.use('/api', systemRoutes);
  app.get('/api/test-admin-probe', authMiddleware, adminMiddleware, (req, res) => {
    res.json({ ok: true, userId: req.user.id, role: req.user.role });
  });

  const runTag = `it_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdUserIds = [];
  const createdProjectIds = [];
  const createdVideoIds = [];
  let server;
  let baseUrl;
  let ctx = {};

  const signToken = (user) =>
    jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, {
      expiresIn: '1h',
      algorithm: JWT_ALGORITHM,
    });

  const apiCall = async (path, { method = 'GET', token, body } = {}) => {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {}
    return { status: res.status, data };
  };

  test.before(async () => {
    await initDb();

    const hash = await bcrypt.hash('IntegrationPass123!', 10);
    const insertUser = async (name, email, role) => {
      const [res] = await pool.query(
        'INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, 1)',
        [name, email, hash, role]
      );
      createdUserIds.push(res.insertId);
      return { id: res.insertId, name, email, role };
    };

    const userA = await insertUser('IT User A', `${runTag}_usera@example.test`, 'user');
    const userB = await insertUser('IT User B', `${runTag}_userb@example.test`, 'user');
    const admin = await insertUser('IT Admin', `${runTag}_admin@example.test`, 'admin');
    const demoteAdmin = await insertUser('IT Demote', `${runTag}_demote@example.test`, 'admin');

    const [mProj] = await pool.query(
      'INSERT INTO projects (user_id, name, is_master, is_active) VALUES (?, ?, 1, 1)',
      [admin.id, `${runTag}_master_proj`]
    );
    const [projA] = await pool.query(
      'INSERT INTO projects (user_id, name, is_master, master_parent_id, is_active) VALUES (?, ?, 0, ?, 1)',
      [userA.id, `${runTag}_proj_a`, mProj.insertId]
    );
    const [projB] = await pool.query(
      'INSERT INTO projects (user_id, name, is_master, master_parent_id, is_active) VALUES (?, ?, 0, ?, 1)',
      [userB.id, `${runTag}_proj_b`, mProj.insertId]
    );
    createdProjectIds.push(mProj.insertId, projA.insertId, projB.insertId);

    const [masterHook] = await pool.query(
      'INSERT INTO project_hooks (project_id, title, is_active, is_generated) VALUES (?, ?, 1, 1)',
      [mProj.insertId, `${runTag}_master_hook`]
    );
    const [hookA] = await pool.query(
      'INSERT INTO project_hooks (project_id, master_hook_id, title, is_active, is_generated) VALUES (?, ?, ?, 1, 1)',
      [projA.insertId, masterHook.insertId, `${runTag}_hook_a`]
    );
    const [hookB] = await pool.query(
      'INSERT INTO project_hooks (project_id, master_hook_id, title, is_active, is_generated) VALUES (?, ?, ?, 1, 1)',
      [projB.insertId, masterHook.insertId, `${runTag}_hook_b`]
    );

    const [masterCarousel] = await pool.query(
      'INSERT INTO project_carousels (project_id, title, is_active, is_generated) VALUES (?, ?, 1, 1)',
      [mProj.insertId, `${runTag}_master_carousel`]
    );
    const [carouselA] = await pool.query(
      'INSERT INTO project_carousels (project_id, master_carousel_id, title, is_active, is_generated) VALUES (?, ?, ?, 1, 1)',
      [projA.insertId, masterCarousel.insertId, `${runTag}_carousel_a`]
    );
    const [carouselB] = await pool.query(
      'INSERT INTO project_carousels (project_id, master_carousel_id, title, is_active, is_generated) VALUES (?, ?, ?, 1, 1)',
      [projB.insertId, masterCarousel.insertId, `${runTag}_carousel_b`]
    );

    ctx = {
      userA,
      userB,
      admin,
      demoteAdmin,
      tokenA: signToken(userA),
      tokenB: signToken(userB),
      tokenAdmin: signToken(admin),
      tokenDemote: signToken(demoteAdmin),
      masterProjectId: mProj.insertId,
      projAId: projA.insertId,
      projBId: projB.insertId,
      masterHookId: masterHook.insertId,
      hookAId: hookA.insertId,
      hookBId: hookB.insertId,
      masterCarouselId: masterCarousel.insertId,
      carouselAId: carouselA.insertId,
      carouselBId: carouselB.insertId,
    };

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  test.after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    try {
      if (createdVideoIds.length > 0) {
        await pool.query('DELETE FROM master_step_videos WHERE id IN (?)', [createdVideoIds]);
      }
      if (createdProjectIds.length > 0) {
        await pool.query('DELETE FROM project_hooks WHERE project_id IN (?)', [createdProjectIds]);
        await pool.query('DELETE FROM project_carousels WHERE project_id IN (?)', [createdProjectIds]);
        await pool.query('DELETE FROM projects WHERE id IN (?)', [createdProjectIds]);
      }
      if (createdUserIds.length > 0) {
        await pool.query('DELETE FROM system_activity_logs WHERE user_id IN (?)', [createdUserIds]);
        await pool.query('DELETE FROM users WHERE id IN (?)', [createdUserIds]);
      }
    } finally {
      await pool.end();
    }
  });

  test('IT-1: Registro público en MySQL real rechaza autoasignación de role="admin"', async () => {
    const email = `${runTag}_reg_attacker@example.test`;
    const res = await apiCall('/api/auth/register', {
      method: 'POST',
      body: { name: 'IT Attacker', email, password: 'Password123!', role: 'admin' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.data.user.role, 'user');
    createdUserIds.push(res.data.user.id);

    const [rows] = await pool.query('SELECT role FROM users WHERE id = ?', [res.data.user.id]);
    assert.equal(rows[0].role, 'user');
    assert.equal((await apiCall('/api/test-admin-probe', { token: res.data.token })).status, 403);
  });

  test('IT-2: Revocación real en MySQL bloquea tokens emitidos antes de degradar o desactivar', async () => {
    assert.equal((await apiCall('/api/test-admin-probe', { token: ctx.tokenDemote })).status, 200);

    await pool.query("UPDATE users SET role = 'user' WHERE id = ?", [ctx.demoteAdmin.id]);
    assert.equal((await apiCall('/api/test-admin-probe', { token: ctx.tokenDemote })).status, 403);

    await pool.query('UPDATE users SET is_active = 0 WHERE id = ?', [ctx.demoteAdmin.id]);
    assert.equal((await apiCall(`/api/hooks/project/${ctx.projAId}`, { token: ctx.tokenDemote })).status, 403);
  });

  test('IT-3: Aislamiento real en MySQL de Hooks y Carruseles (sin propagación de usuarios estándar)', async () => {
    // Usuario A intenta editar y borrar hook/carrusel de Usuario B y Maestro -> 403
    assert.equal((await apiCall(`/api/hooks/${ctx.hookBId}`, { method: 'PUT', token: ctx.tokenA, body: { title: 'Tamper' } })).status, 403);
    assert.equal((await apiCall(`/api/hooks/${ctx.masterHookId}`, { method: 'PUT', token: ctx.tokenA, body: { title: 'TamperM' } })).status, 403);
    assert.equal((await apiCall(`/api/carousels/${ctx.carouselBId}`, { method: 'DELETE', token: ctx.tokenA })).status, 403);

    // Usuario A edita su clon propio -> cambia SOLO su fila, NO el maestro ni el clon de B
    const editOwn = await apiCall(`/api/hooks/${ctx.hookAId}`, {
      method: 'PUT',
      token: ctx.tokenA,
      body: { title: `${runTag}_hook_a_custom` },
    });
    assert.equal(editOwn.status, 200);

    const [[mRow]] = await pool.query('SELECT title FROM project_hooks WHERE id = ?', [ctx.masterHookId]);
    const [[aRow]] = await pool.query('SELECT title FROM project_hooks WHERE id = ?', [ctx.hookAId]);
    const [[bRow]] = await pool.query('SELECT title FROM project_hooks WHERE id = ?', [ctx.hookBId]);
    assert.equal(aRow.title, `${runTag}_hook_a_custom`);
    assert.equal(mRow.title, `${runTag}_master_hook`);
    assert.equal(bRow.title, `${runTag}_hook_b`);

    // Admin edita maestro -> propaga correctamente a los clones
    const adminEdit = await apiCall(`/api/hooks/${ctx.masterHookId}`, {
      method: 'PUT',
      token: ctx.tokenAdmin,
      body: { title: `${runTag}_master_updated` },
    });
    assert.equal(adminEdit.status, 200);
    const [[bRowAfter]] = await pool.query('SELECT title FROM project_hooks WHERE id = ?', [ctx.hookBId]);
    assert.equal(bRowAfter.title, `${runTag}_master_updated`);
  });

  test('IT-4: Videos maestros solo gestionables por admin en MySQL real', async () => {
    const videoId = `${runTag}_vid_1`;
    assert.equal(
      (await apiCall('/api/master-step-videos', { method: 'POST', token: ctx.tokenA, body: { id: videoId, title: 'No', videoUrl: 'https://example.test/no' } })).status,
      403
    );

    const created = await apiCall('/api/master-step-videos', {
      method: 'POST',
      token: ctx.tokenAdmin,
      body: { id: videoId, stepNumber: 1, title: 'Video IT', videoUrl: 'https://example.test/it', isActive: false },
    });
    assert.equal(created.status, 201);
    createdVideoIds.push(videoId);

    // Usuario estándar NO ve borrador inactivo; admin SÍ lo ve
    const userVideos = await apiCall('/api/master-step-videos/step/1', { token: ctx.tokenA });
    assert.equal(userVideos.status, 200);
    assert.equal(userVideos.data.some((v) => v.id === videoId), false);

    const adminVideos = await apiCall('/api/master-step-videos/step/1', { token: ctx.tokenAdmin });
    assert.equal(adminVideos.status, 200);
    assert.equal(adminVideos.data.some((v) => v.id === videoId), true);
  });

  test('IT-5: Almacenamiento GCS de pruebas aísla archivos temporales entre usuarios (si TEST_GCS_BUCKET_NAME está configurado)', async (t) => {
    if (!process.env.TEST_GCS_BUCKET_NAME) {
      t.skip('Define TEST_GCS_BUCKET_NAME con un bucket de pruebas para validar subida/borrado real en GCS.');
      return;
    }

    const form = new FormData();
    form.append('file', new Blob(['test-gcs-isolation'], { type: 'text/plain' }), `${runTag}.txt`);
    form.append('projectId', 'temp');

    const up = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.tokenA}` },
      body: form,
    });
    assert.equal(up.status, 200);
    const upData = await up.json();
    assert.equal(upData.projectId, `temp_user_${ctx.userA.id}`);

    // Usuario B NO puede borrar el archivo temporal de Usuario A
    const crossDel = await apiCall('/api/upload/delete', {
      method: 'POST',
      token: ctx.tokenB,
      body: { url: upData.url },
    });
    assert.equal(crossDel.status, 403);

    // Usuario A sí puede limpiar su propio archivo temporal
    const ownDel = await apiCall('/api/upload/delete', {
      method: 'POST',
      token: ctx.tokenA,
      body: { url: upData.url },
    });
    assert.equal(ownDel.status, 200);
    assert.equal(ownDel.data.deleted, true);
  });
}
