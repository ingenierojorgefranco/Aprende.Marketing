import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';

// Configurar un secreto fuerte solo para el entorno de pruebas antes de cargar rutas
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_phase0_security_secret_key_with_more_than_32_characters_0123456789';
process.env.GEMINI_API_KEY = '';

const { Storage } = await import('@google-cloud/storage');
const gcsDeleteCalls = [];
const gcsUploadCalls = [];
Storage.prototype.bucket = function (name) {
  return {
    deleteFiles: async ({ prefix }) => {
      gcsDeleteCalls.push({ bucket: name, prefix });
    },
    file: (blobName) => ({
      exists: async () => [true],
      delete: async () => {
        gcsDeleteCalls.push({ bucket: name, blobName });
      },
      createWriteStream: () => {
        const stream = new EventEmitter();
        stream.end = () => {
          gcsUploadCalls.push({ bucket: name, blobName });
          process.nextTick(() => stream.emit('finish'));
        };
        return stream;
      },
      name: blobName,
    }),
  };
};

const { resolveJwtSecret, JWT_SECRET, JWT_ALGORITHM } = await import('../jwtConfig.js');
const { authMiddleware, adminMiddleware } = await import('../authMiddleware.js');
const { default: pool } = await import('../db.js');
const { router: authRoutes } = await import('../routes/authRoutes.js');
const { default: hookRoutes } = await import('../routes/hookRoutes.js');
const { default: carouselRoutes } = await import('../routes/carouselRoutes.js');
const { default: masterStepVideoRoutes } = await import('../routes/masterStepVideoRoutes.js');
const { default: uploadRoutes } = await import('../routes/uploadRoutes.js');
const { default: systemRoutes } = await import('../routes/systemRoutes.js');

// ======================================================
//  MOCK DE BASE DE DATOS EN MEMORIA (CERO DATOS REALES)
// ======================================================
const recordedQueries = [];
const mockDbState = {
  users: [
    { id: 1, name: 'Usuario A', email: 'usera@example.test', role: 'user', is_active: 1 },
    { id: 2, name: 'Usuario B', email: 'userb@example.test', role: 'user', is_active: 1 },
    { id: 99, name: 'Admin Test', email: 'admin@example.test', role: 'admin', is_active: 1 },
  ],
  projects: [
    { id: 101, user_id: 1, is_master: 0, master_parent_id: 999, name: 'Proyecto A' },
    { id: 202, user_id: 2, is_master: 0, master_parent_id: 999, name: 'Proyecto B' },
    { id: 999, user_id: 99, is_master: 1, master_parent_id: null, name: 'Proyecto Maestro' },
  ],
  hooks: [
    { id: 10, project_id: 999, master_hook_id: null, title: 'Hook Maestro', is_active: 1, is_generated: 1 },
    { id: 11, project_id: 101, master_hook_id: 10, title: 'Hook Clon A', is_active: 1, is_generated: 1 },
    { id: 20, project_id: 202, master_hook_id: 10, title: 'Hook Clon B', is_active: 1, is_generated: 1 },
  ],
  carousels: [
    { id: 30, project_id: 999, master_carousel_id: null, title: 'Carrusel Maestro', is_active: 1, is_generated: 1 },
    { id: 31, project_id: 101, master_carousel_id: 30, title: 'Carrusel Clon A', is_active: 1, is_generated: 1 },
    { id: 40, project_id: 202, master_carousel_id: 30, title: 'Carrusel Clon B', is_active: 1, is_generated: 1 },
  ],
  masterStepVideos: [
    { id: 'v1', step_number: 1, type: 'Principal', title: 'Video Activo', video_url: 'https://example.test/v1', is_active: 1, position_order: 1 },
    { id: 'v2', step_number: 1, type: 'Complementario', title: 'Video Borrador', video_url: 'https://example.test/v2', is_active: 0, position_order: 2 },
  ],
};

pool.query = async (sql, params = []) => {
  const normalizedSql = String(sql).replace(/\s+/g, ' ').trim();
  recordedQueries.push({ sql: normalizedSql, params });

  // SELECT live user status & role (authMiddleware)
  if (/^SELECT id, email, role, is_active FROM users WHERE id = \?/i.test(normalizedSql)) {
    const found = mockDbState.users.filter((u) => String(u.id) === String(params[0]));
    return [found];
  }

  // SELECT users by email (registro)
  if (/^SELECT id FROM users WHERE email = \?/i.test(normalizedSql)) {
    const found = mockDbState.users.filter((u) => u.email === params[0]);
    return [found];
  }

  // INSERT INTO users (registro)
  if (/^INSERT INTO users \(name, email, password_hash, role, is_active, plan_limits\)/i.test(normalizedSql)) {
    const newId = 500 + mockDbState.users.length;
    mockDbState.users.push({
      id: newId,
      name: params[0],
      email: params[1],
      password_hash: params[2],
      role: params[3],
      is_active: 1,
    });
    return [{ insertId: newId, affectedRows: 1 }];
  }

  // INSERT system_activity_logs
  if (/^INSERT INTO system_activity_logs/i.test(normalizedSql)) {
    return [{ insertId: 1, affectedRows: 1 }];
  }

  // system_settings (Systeme.io / tracking)
  if (/FROM system_settings/i.test(normalizedSql)) {
    return [[
      { setting_key: 'google_analytics_id', setting_value: '' },
      { setting_key: 'facebook_pixel_id', setting_value: '' },
    ]];
  }

  // plans
  if (/FROM plans/i.test(normalizedSql)) {
    return [[{
      id: 1,
      slug: 'starter',
      name: 'Gratis',
      limits_config: JSON.stringify({
        planName: 'starter',
        maxProjects: 1,
        maxLandings: 3,
        maxArticles: 2,
        maxHooks: 10,
        maxCarousels: 10,
      }),
    }]];
  }

  // user_subscriptions / users plan_limits (getEffectiveLimits)
  if (/FROM user_subscriptions/i.test(normalizedSql)) {
    return [[]];
  }
  if (/SELECT plan_limits.*FROM users WHERE id = \?/i.test(normalizedSql)) {
    return [[{ plan_limits: null, subscription_status: null }]];
  }

  // Projects lookup
  if (/SELECT id, user_id, is_master(, master_parent_id)? FROM projects WHERE id = \?/i.test(normalizedSql)) {
    const p = mockDbState.projects.find((item) => String(item.id) === String(params[0]));
    return [p ? [p] : []];
  }

  // Hooks COUNT
  if (/SELECT COUNT\(\*\) as total FROM project_hooks/i.test(normalizedSql)) {
    return [[{ total: 1 }]];
  }

  // Hooks JOIN projects lookup by id
  if (/FROM project_hooks h JOIN projects p ON h\.project_id = p\.id WHERE h\.id = \?/i.test(normalizedSql)) {
    const h = mockDbState.hooks.find((item) => String(item.id) === String(params[0]));
    if (!h) return [[]];
    const p = mockDbState.projects.find((proj) => proj.id === h.project_id);
    return [[{
      id: h.id,
      project_id: h.project_id,
      master_hook_id: h.master_hook_id,
      project_owner_id: p.user_id,
      project_is_master: p.is_master,
    }]];
  }

  // Hooks list by project_id
  if (/SELECT \* FROM project_hooks WHERE project_id = \?/i.test(normalizedSql)) {
    const rows = mockDbState.hooks.filter((h) => String(h.project_id) === String(params[0]));
    return [rows];
  }

  // Hooks INSERT / UPDATE / DELETE
  if (/^INSERT INTO project_hooks/i.test(normalizedSql)) {
    return [{ insertId: 901, affectedRows: 1 }];
  }
  if (/^UPDATE project_hooks SET/i.test(normalizedSql)) {
    return [{ affectedRows: 1 }];
  }
  if (/^DELETE FROM project_hooks WHERE id = \?/i.test(normalizedSql)) {
    return [{ affectedRows: 1 }];
  }

  // Carousels COUNT
  if (/SELECT COUNT\(\*\) as total FROM project_carousels/i.test(normalizedSql)) {
    return [[{ total: 1 }]];
  }

  // Carousels JOIN projects lookup by id
  if (/FROM project_carousels c JOIN projects p ON c\.project_id = p\.id WHERE c\.id = \?/i.test(normalizedSql)) {
    const c = mockDbState.carousels.find((item) => String(item.id) === String(params[0]));
    if (!c) return [[]];
    const p = mockDbState.projects.find((proj) => proj.id === c.project_id);
    return [[{
      id: c.id,
      project_id: c.project_id,
      master_carousel_id: c.master_carousel_id,
      project_owner_id: p.user_id,
      project_is_master: p.is_master,
    }]];
  }

  // Carousels list by project_id
  if (/SELECT \* FROM project_carousels WHERE project_id = \?/i.test(normalizedSql)) {
    const rows = mockDbState.carousels.filter((c) => String(c.project_id) === String(params[0]));
    return [rows];
  }

  // Carousels INSERT / UPDATE / DELETE
  if (/^INSERT INTO project_carousels/i.test(normalizedSql)) {
    return [{ insertId: 902, affectedRows: 1 }];
  }
  if (/^UPDATE project_carousels SET/i.test(normalizedSql)) {
    return [{ affectedRows: 1 }];
  }
  if (/^DELETE FROM project_carousels WHERE id = \?/i.test(normalizedSql)) {
    return [{ affectedRows: 1 }];
  }

  // master_step_videos
  if (/^SELECT \* FROM master_step_videos/i.test(normalizedSql)) {
    const onlyActive = /is_active = 1/i.test(normalizedSql);
    const rows = onlyActive
      ? mockDbState.masterStepVideos.filter((v) => v.is_active === 1)
      : mockDbState.masterStepVideos;
    return [rows];
  }
  if (/^INSERT INTO master_step_videos/i.test(normalizedSql)) {
    return [{ insertId: 1, affectedRows: 1 }];
  }
  if (/^UPDATE master_step_videos SET/i.test(normalizedSql)) {
    return [{ affectedRows: 1 }];
  }
  if (/^DELETE FROM master_step_videos WHERE id = \?/i.test(normalizedSql)) {
    return [{ affectedRows: 1 }];
  }

  // novedadestips (feed público de novedades)
  if (/FROM novedadestips/i.test(normalizedSql)) {
    return [[{ id: 1, title: 'Novedad Test', content: 'Contenido', created_at: new Date(), icon_type: 'sparkles' }]];
  }

  return [[]];
};

// ======================================================
//  APP DE PRUEBAS EN MEMORIA
// ======================================================
const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/hooks', hookRoutes);
app.use('/api/carousels', carouselRoutes);
app.use('/api/master-step-videos', masterStepVideoRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api', systemRoutes);
app.get('/api/test-admin-only', authMiddleware, adminMiddleware, (req, res) => {
  res.json({ ok: true, role: req.user.role });
});

const signTestToken = (payload, secret = JWT_SECRET) =>
  jwt.sign(payload, secret, { expiresIn: '1h', algorithm: JWT_ALGORITHM });

const userAToken = signTestToken({ id: 1, email: 'usera@example.test', role: 'user' });
const userBToken = signTestToken({ id: 2, email: 'userb@example.test', role: 'user' });
const adminToken = signTestToken({ id: 99, email: 'admin@example.test', role: 'admin' });

let server;
let baseUrl;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const request = async (path, { method = 'GET', token, body, headers = {} } = {}) => {
  const finalHeaders = { ...headers };
  if (token) finalHeaders['Authorization'] = `Bearer ${token}`;
  if (body !== undefined && !finalHeaders['Content-Type']) {
    finalHeaders['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: finalHeaders,
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
};

// ======================================================
//  1. SEGURIDAD JWT
// ======================================================
test('1.1 JWT: falla en producción (NODE_ENV=production) sin JWT_SECRET', () => {
  assert.throws(
    () => resolveJwtSecret({ NODE_ENV: 'production' }),
    /SECURITY FATAL/i
  );
});

test('1.2 JWT: falla en Cloud Run (K_SERVICE) sin JWT_SECRET', () => {
  assert.throws(
    () => resolveJwtSecret({ K_SERVICE: 'plataformadeventacom' }),
    /SECURITY FATAL/i
  );
});

test('1.3 JWT: falla en producción con secreto corto o placeholder por defecto', () => {
  assert.throws(
    () => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'DEV_ONLY_CHANGE_THIS_IN_PROD' }),
    /SECURITY FATAL/i
  );
  assert.throws(
    () => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'too_short_secret' }),
    /SECURITY FATAL/i
  );
});

test('1.4 JWT: acepta secreto robusto en producción y genera clave efímera aleatoria en desarrollo', () => {
  const prodSecret = 'a_very_strong_production_secret_with_more_than_32_characters_98765';
  assert.equal(resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: prodSecret }), prodSecret);

  const devSecret1 = resolveJwtSecret({ NODE_ENV: 'development' });
  const devSecret2 = resolveJwtSecret({ NODE_ENV: 'development' });
  assert.equal(devSecret1.length, 64);
  assert.notEqual(devSecret1, 'DEV_ONLY_CHANGE_THIS_IN_PROD');
  assert.notEqual(devSecret1, devSecret2);
});

test('1.5 JWT y roles: middleware rechaza ausencia de token, firma inválida y rol no admin', async () => {
  const noAuth = await request('/api/test-admin-only');
  assert.equal(noAuth.status, 401);

  const forgedToken = signTestToken({ id: 99, email: 'admin@example.test', role: 'admin' }, 'DEV_ONLY_CHANGE_THIS_IN_PROD');
  const forged = await request('/api/test-admin-only', { token: forgedToken });
  assert.equal(forged.status, 401);

  const asUser = await request('/api/test-admin-only', { token: userAToken });
  assert.equal(asUser.status, 403);

  const asAdmin = await request('/api/test-admin-only', { token: adminToken });
  assert.equal(asAdmin.status, 200);
  assert.equal(asAdmin.data.role, 'admin');
});

test('1.6 Revocación inmediata: desactivar cuenta, retirar rol admin o eliminar usuario invalida tokens previamente emitidos', async () => {
  // Escenario A: Admin degradado a 'user' en BD sigue enviando un JWT antiguo con role='admin'
  const demotedUser = { id: 88, name: 'Ex Admin', email: 'exadmin@example.test', role: 'admin', is_active: 1 };
  mockDbState.users.push(demotedUser);
  const oldAdminJwt = signTestToken({ id: 88, email: 'exadmin@example.test', role: 'admin' });

  // Antes de retirar privilegios funciona como admin
  assert.equal((await request('/api/test-admin-only', { token: oldAdminJwt })).status, 200);

  // Se retiran privilegios en BD sin esperar a que caduque el JWT de 7 días
  demotedUser.role = 'user';
  assert.equal((await request('/api/test-admin-only', { token: oldAdminJwt })).status, 403);
  assert.equal(
    (await request('/api/master-step-videos', { method: 'POST', token: oldAdminJwt, body: { title: 'No permitido', videoUrl: 'https://example.test/x' } })).status,
    403
  );

  // Escenario B: Cuenta desactivada (is_active = 0) con JWT vigente -> 403 inmediato en todas las rutas protegidas
  demotedUser.is_active = 0;
  assert.equal((await request('/api/master-step-videos', { token: oldAdminJwt })).status, 403);
  assert.equal((await request('/api/hooks/project/101', { token: oldAdminJwt })).status, 403);
  assert.equal((await request('/api/gemini', { method: 'POST', token: oldAdminJwt, body: { contents: 'Hola' } })).status, 403);

  // Escenario C: Usuario eliminado de BD con JWT vigente -> 401 inmediato
  const idx = mockDbState.users.findIndex((u) => u.id === 88);
  mockDbState.users.splice(idx, 1);
  assert.equal((await request('/api/master-step-videos', { token: oldAdminJwt })).status, 401);
});

// ======================================================
//  2. REGISTRO SEGURO
// ======================================================
test('2.1 Registro público ignora role="admin" y asigna siempre role="user"', async () => {
  const res = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Atacante Prueba',
      email: 'attacker@example.test',
      password: 'PasswordSegura123',
      role: 'admin',
    },
  });

  assert.equal(res.status, 201);
  assert.equal(res.data.user.role, 'user');

  const decoded = jwt.verify(res.data.token, JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
  assert.equal(decoded.role, 'user');

  const stored = mockDbState.users.find((u) => u.email === 'attacker@example.test');
  assert.ok(stored);
  assert.equal(stored.role, 'user');

  // El token recién emitido NO puede acceder a endpoints de admin
  const adminAttempt = await request('/api/test-admin-only', { token: res.data.token });
  assert.equal(adminAttempt.status, 403);
});

test('2.2 Registro público normal sin campo role funciona correctamente', async () => {
  const res = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Usuario Normal',
      email: 'normal@example.test',
      password: 'PasswordSegura123',
    },
  });

  assert.equal(res.status, 201);
  assert.equal(res.data.user.role, 'user');
});

// ======================================================
//  3. PROTECCIÓN DE ENDPOINTS (/gemini, /upload, /master-step-videos)
// ======================================================
test('3.1 POST /api/gemini rechaza peticiones sin autenticación (401) y permite pasar a usuarios autenticados', async () => {
  const unauth = await request('/api/gemini', {
    method: 'POST',
    body: { contents: 'Hola' },
  });
  assert.equal(unauth.status, 401);

  // Con token válido supera authMiddleware (aunque falle Gemini en entorno sin API key, no debe ser 401 ni 403)
  const authRes = await request('/api/gemini', {
    method: 'POST',
    token: userAToken,
    body: { contents: 'Hola' },
  });
  assert.notEqual(authRes.status, 401);
  assert.notEqual(authRes.status, 403);
});

test('3.2 /api/upload exige autenticación y valida propiedad de proyecto y ruta', async () => {
  const unauthUpload = await request('/api/upload', { method: 'POST' });
  assert.equal(unauthUpload.status, 401);

  const unauthDelete = await request('/api/upload/delete', {
    method: 'POST',
    body: { url: 'Proyect/101/images/foto.png' },
  });
  assert.equal(unauthDelete.status, 401);

  // Usuario A intentando borrar archivo del Proyecto B (202) -> 403
  const crossDelete = await request('/api/upload/delete', {
    method: 'POST',
    token: userAToken,
    body: { url: 'https://storage.googleapis.com/am-multimedia-assets/Proyect/202/images/privado.png' },
  });
  assert.equal(crossDelete.status, 403);

  // Usuario A intentando borrar archivo de Proyecto Maestro (999) -> 403
  const masterDelete = await request('/api/upload/delete', {
    method: 'POST',
    token: userAToken,
    body: { url: 'https://storage.googleapis.com/am-multimedia-assets/Proyect/999/images/maestro.png' },
  });
  assert.equal(masterDelete.status, 403);

  // Intento de path traversal -> 400
  const traversalDelete = await request('/api/upload/delete', {
    method: 'POST',
    token: userAToken,
    body: { url: 'Proyect/101/../202/images/secret.png' },
  });
  assert.equal(traversalDelete.status, 400);

  // Intento de eliminar en bucket distinto al configurado -> 403
  const wrongBucket = await request('/api/upload/delete', {
    method: 'POST',
    token: userAToken,
    body: { url: 'https://storage.googleapis.com/otro-bucket-privado/Proyect/101/images/a.png' },
  });
  assert.equal(wrongBucket.status, 403);
});

test('3.4 /api/upload aísla archivos temporales en GCS por usuario (Proyect/temp_user_<id>/)', async () => {
  gcsUploadCalls.length = 0;
  gcsDeleteCalls.length = 0;

  // Subida temporal de Usuario A (projectId=temp) -> se aísla automáticamente bajo Proyect/temp_user_1/
  const formOwn = new FormData();
  formOwn.append('file', new Blob(['contenido prueba'], { type: 'image/png' }), 'captura.png');
  formOwn.append('projectId', 'temp');
  const uploadResA = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userAToken}` },
    body: formOwn,
  });
  assert.equal(uploadResA.status, 200);
  const uploadDataA = await uploadResA.json();
  assert.equal(uploadDataA.projectId, 'temp_user_1');
  assert.match(uploadDataA.destinationBlobName, /^Proyect\/temp_user_1\/images\//);
  assert.equal(gcsUploadCalls.length, 1);

  // Usuario A intentando subir directamente a la carpeta temporal de Usuario B (temp_user_2) -> 403
  const formCross = new FormData();
  formCross.append('file', new Blob(['malicioso'], { type: 'image/png' }), 'x.png');
  formCross.append('projectId', 'temp_user_2');
  const uploadCross = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userAToken}` },
    body: formCross,
  });
  assert.equal(uploadCross.status, 403);
  assert.equal(gcsUploadCalls.length, 1);

  // Usuario B intentando eliminar el archivo temporal de Usuario A -> 403
  const crossTempDelete = await request('/api/upload/delete', {
    method: 'POST',
    token: userBToken,
    body: { url: uploadDataA.url },
  });
  assert.equal(crossTempDelete.status, 403);
  assert.equal(gcsDeleteCalls.length, 0);

  // Usuario A intentando eliminar la carpeta temporal compartida heredada (Proyect/temp/...) -> 403
  const legacyTempDeleteUser = await request('/api/upload/delete', {
    method: 'POST',
    token: userAToken,
    body: { url: 'https://storage.googleapis.com/am-multimedia-assets/Proyect/temp/images/heredado.png' },
  });
  assert.equal(legacyTempDeleteUser.status, 403);
  assert.equal(gcsDeleteCalls.length, 0);

  // Usuario A eliminando SU propio archivo temporal -> 200
  const ownTempDelete = await request('/api/upload/delete', {
    method: 'POST',
    token: userAToken,
    body: { url: uploadDataA.url },
  });
  assert.equal(ownTempDelete.status, 200);
  assert.equal(ownTempDelete.data.deleted, true);

  // Administrador limpiando archivo en carpeta temporal compartida heredada -> 200
  const legacyTempDeleteAdmin = await request('/api/upload/delete', {
    method: 'POST',
    token: adminToken,
    body: { url: 'https://storage.googleapis.com/am-multimedia-assets/Proyect/temp/images/heredado.png' },
  });
  assert.equal(legacyTempDeleteAdmin.status, 200);
});

test('3.3 /api/master-step-videos diferencia usuarios no autenticados, usuarios estándar y administradores', async () => {
  // Sin token -> 401 en lectura y escritura
  assert.equal((await request('/api/master-step-videos')).status, 401);
  assert.equal((await request('/api/master-step-videos/step/1')).status, 401);
  assert.equal((await request('/api/master-step-videos', { method: 'POST', body: { title: 'X', videoUrl: 'https://x' } })).status, 401);
  assert.equal((await request('/api/master-step-videos/v1', { method: 'PUT', body: { title: 'Y' } })).status, 401);
  assert.equal((await request('/api/master-step-videos/v1', { method: 'DELETE' })).status, 401);

  // Usuario estándar: lectura permitida (solo activos), escritura prohibida (403)
  const userList = await request('/api/master-step-videos', { token: userAToken });
  assert.equal(userList.status, 200);
  assert.equal(userList.data.length, 1);
  assert.equal(userList.data[0].id, 'v1');

  assert.equal(
    (await request('/api/master-step-videos', { method: 'POST', token: userAToken, body: { title: 'X', videoUrl: 'https://x' } })).status,
    403
  );
  assert.equal(
    (await request('/api/master-step-videos/v1', { method: 'PUT', token: userAToken, body: { title: 'Y' } })).status,
    403
  );
  assert.equal(
    (await request('/api/master-step-videos/v1', { method: 'DELETE', token: userAToken })).status,
    403
  );

  // Admin: lectura completa (incluyendo borradores) y escritura permitida
  const adminList = await request('/api/master-step-videos', { token: adminToken });
  assert.equal(adminList.status, 200);
  assert.equal(adminList.data.length, 2);

  const adminCreate = await request('/api/master-step-videos', {
    method: 'POST',
    token: adminToken,
    body: { title: 'Nuevo Tutorial', videoUrl: 'https://example.test/nuevo' },
  });
  assert.equal(adminCreate.status, 201);

  const adminUpdate = await request('/api/master-step-videos/v1', {
    method: 'PUT',
    token: adminToken,
    body: { title: 'Actualizado por Admin' },
  });
  assert.equal(adminUpdate.status, 200);

  const adminDelete = await request('/api/master-step-videos/v1', {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(adminDelete.status, 200);
});

// ======================================================
//  4. AISLAMIENTO ENTRE USUARIOS (HOOKS Y CARRUSELES)
// ======================================================
test('4.1 Hooks: aislamiento estricto de lectura, creación, edición y borrado + preservación del flujo maestro/clon para admin', async () => {
  // Lectura cruzada bloqueada (403), lectura propia permitida (200)
  assert.equal((await request('/api/hooks/project/202', { token: userAToken })).status, 403);
  assert.equal((await request('/api/hooks/project/101', { token: userAToken })).status, 200);

  // Creación en proyecto ajeno o maestro bloqueada (403); en propio permitida (200)
  assert.equal(
    (await request('/api/hooks', { method: 'POST', token: userAToken, body: { projectId: 202, title: 'Injected' } })).status,
    403
  );
  assert.equal(
    (await request('/api/hooks', { method: 'POST', token: userAToken, body: { projectId: 999, title: 'Injected Master' } })).status,
    403
  );
  assert.equal(
    (await request('/api/hooks', { method: 'POST', token: userAToken, body: { projectId: 101, title: 'Hook Propio' } })).status,
    200
  );

  // Edición de hook ajeno (20) o maestro (10 / available-10) bloqueada (403)
  assert.equal(
    (await request('/api/hooks/20', { method: 'PUT', token: userAToken, body: { title: 'Hackeado' } })).status,
    403
  );
  assert.equal(
    (await request('/api/hooks/available-10', { method: 'PUT', token: userAToken, body: { title: 'Hackeado Maestro' } })).status,
    403
  );

  // Edición de clon propio (11) por Usuario A: permitida (200) y SIN propagar a maestro ni a otros clones
  recordedQueries.length = 0;
  const userEditOwn = await request('/api/hooks/11', {
    method: 'PUT',
    token: userAToken,
    body: { title: 'Mi versión personalizada' },
  });
  assert.equal(userEditOwn.status, 200);
  const userUpdateQuery = recordedQueries.find((q) => q.sql.startsWith('UPDATE project_hooks SET'));
  assert.ok(userUpdateQuery);
  assert.match(userUpdateQuery.sql, /WHERE id = \?$/);
  assert.doesNotMatch(userUpdateQuery.sql, /master_hook_id/i);

  // Edición de hook maestro (10) por Admin: permitida (200) y SÍ propaga a clones
  recordedQueries.length = 0;
  const adminEditMaster = await request('/api/hooks/10', {
    method: 'PUT',
    token: adminToken,
    body: { title: 'Maestro Actualizado' },
  });
  assert.equal(adminEditMaster.status, 200);
  const adminUpdateQuery = recordedQueries.find((q) => q.sql.startsWith('UPDATE project_hooks SET'));
  assert.ok(adminUpdateQuery);
  assert.match(adminUpdateQuery.sql, /WHERE id = \? OR master_hook_id = \?/i);

  // Eliminación: usuario no puede borrar ajeno (20) ni maestro (10), sí el suyo (11); admin sí puede borrar maestro (10)
  assert.equal((await request('/api/hooks/20', { method: 'DELETE', token: userAToken })).status, 403);
  assert.equal((await request('/api/hooks/10', { method: 'DELETE', token: userAToken })).status, 403);
  assert.equal((await request('/api/hooks/11', { method: 'DELETE', token: userAToken })).status, 200);
  assert.equal((await request('/api/hooks/10', { method: 'DELETE', token: adminToken })).status, 200);
});

test('4.2 Carruseles: aislamiento estricto de lectura, creación, edición y borrado + preservación del flujo maestro/clon para admin', async () => {
  // Lectura cruzada bloqueada (403), lectura propia permitida (200)
  assert.equal((await request('/api/carousels/project/202', { token: userAToken })).status, 403);
  assert.equal((await request('/api/carousels/project/101', { token: userAToken })).status, 200);

  // Creación en proyecto ajeno o maestro bloqueada (403); en propio permitida (200)
  assert.equal(
    (await request('/api/carousels', { method: 'POST', token: userAToken, body: { projectId: 202, title: 'Injected' } })).status,
    403
  );
  assert.equal(
    (await request('/api/carousels', { method: 'POST', token: userAToken, body: { projectId: 101, title: 'Carrusel Propio' } })).status,
    200
  );

  // Edición de carrusel ajeno (40) o maestro (30 / available-30) bloqueada (403)
  assert.equal(
    (await request('/api/carousels/40', { method: 'PUT', token: userAToken, body: { title: 'Hackeado' } })).status,
    403
  );
  assert.equal(
    (await request('/api/carousels/available-30', { method: 'PUT', token: userAToken, body: { title: 'Hackeado Maestro' } })).status,
    403
  );

  // Edición de clon propio (31) por Usuario A: permitida (200) y SIN propagar a maestro ni a otros clones
  recordedQueries.length = 0;
  const userEditOwn = await request('/api/carousels/31', {
    method: 'PUT',
    token: userAToken,
    body: { title: 'Carrusel Personalizado A' },
  });
  assert.equal(userEditOwn.status, 200);
  const userUpdateQuery = recordedQueries.find((q) => q.sql.startsWith('UPDATE project_carousels SET'));
  assert.ok(userUpdateQuery);
  assert.match(userUpdateQuery.sql, /WHERE id = \?$/);
  assert.doesNotMatch(userUpdateQuery.sql, /master_carousel_id/i);

  // Edición de carrusel maestro (30) por Admin: permitida (200) y SÍ propaga a clones
  recordedQueries.length = 0;
  const adminEditMaster = await request('/api/carousels/30', {
    method: 'PUT',
    token: adminToken,
    body: { title: 'Carrusel Maestro Actualizado' },
  });
  assert.equal(adminEditMaster.status, 200);
  const adminUpdateQuery = recordedQueries.find((q) => q.sql.startsWith('UPDATE project_carousels SET'));
  assert.ok(adminUpdateQuery);
  assert.match(adminUpdateQuery.sql, /WHERE id = \? OR master_carousel_id = \?/i);

  // Eliminación: usuario no puede borrar ajeno (40) ni maestro (30) y NO se invoca GCS; sí el suyo (31); admin sí puede borrar maestro (30)
  gcsDeleteCalls.length = 0;
  assert.equal((await request('/api/carousels/40', { method: 'DELETE', token: userAToken })).status, 403);
  assert.equal((await request('/api/carousels/30', { method: 'DELETE', token: userAToken })).status, 403);
  assert.equal(gcsDeleteCalls.length, 0);

  assert.equal((await request('/api/carousels/31', { method: 'DELETE', token: userAToken })).status, 200);
  assert.equal((await request('/api/carousels/30', { method: 'DELETE', token: adminToken })).status, 200);
  assert.equal(gcsDeleteCalls.length, 2);
});

// ======================================================
//  5. REGRESIÓN: ENDPOINTS PÚBLICOS LEGÍTIMOS SIGUEN ACCESIBLES
// ======================================================
test('5.1 Endpoints públicos legítimos (/api/settings/tracking, /api/system/news) permanecen accesibles sin autenticación', async () => {
  const tracking = await request('/api/settings/tracking');
  assert.equal(tracking.status, 200);

  const news = await request('/api/system/news');
  assert.equal(news.status, 200);
});
