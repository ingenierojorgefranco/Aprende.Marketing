import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Configurar entorno seguro de pruebas antes de cargar módulos
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'phase1b_test_secret_with_at_least_48_characters_long_987654';

const { default: express } = await import('express');
const { default: jwt } = await import('jsonwebtoken');
const { default: pool } = await import('../db.js');
const { JWT_SECRET, JWT_ALGORITHM } = await import('../jwtConfig.js');
const {
  PRO_ACTIVATION_DISCLAIMER,
  isFreePlanSlug,
  isProPlanSlug,
  isGenuineUserContentAction,
  classifyProActivationSource,
  recordCommercialMilestone,
  recordFreePlanLimitIfApplicable,
  getUserCommercialActivity,
  clearCommercialActivityCache
} = await import('../commercialActivityService.js');
const { router: authRoutes } = await import('../routes/authRoutes.js');
const { default: adminRoutes } = await import('../routes/adminRoutes.js');

// ============================================================================
// Mock en memoria de MySQL (100% aislado de producción)
// ============================================================================
const mockDb = {
  nextUserId: 3000,
  commercialWriteCount: 0,
  failNextCommercialWrite: false,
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
      id: 2,
      name: 'Usuario Free Activo',
      email: 'free@aprende.test',
      role: 'user',
      is_active: 1,
      created_at: '2026-05-01 09:00:00',
      last_login_at: '2026-05-02 10:00:00',
      createdsurvey_at: null,
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planName: 'starter', planSlug: 'starter' })
    },
    {
      id: 3,
      name: 'Usuario Pro Existente',
      email: 'pro@aprende.test',
      role: 'user',
      is_active: 1,
      created_at: '2026-04-01 08:00:00',
      last_login_at: '2026-05-10 15:00:00',
      createdsurvey_at: '2026-04-01 08:15:00',
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planName: 'pro', planSlug: 'pro' })
    },
    {
      id: 40,
      name: 'Usuario Legacy Solo Heredado',
      email: 'legacy-inherited@aprende.test',
      role: 'user',
      is_active: 1,
      created_at: '2026-03-01 08:00:00',
      last_login_at: '2026-03-01 08:30:00',
      createdsurvey_at: '2026-03-01 08:05:00',
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planName: 'starter', planSlug: 'starter' })
    },
    {
      id: 41,
      name: 'Usuario Legacy Con Actividad Propia',
      email: 'legacy-real@aprende.test',
      role: 'user',
      is_active: 1,
      created_at: '2026-02-01 08:00:00',
      last_login_at: '2026-02-20 18:00:00',
      createdsurvey_at: '2026-02-01 08:10:00',
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planName: 'pro', planSlug: 'pro' })
    }
  ],
  commercialActivity: new Map(), // user_id (string) -> row
  projects: [
    // Usuario 40: desbloqueó proyecto maestro pero con fallback intacto (NO cuenta como estrategia propia)
    {
      id: 401,
      user_id: 40,
      is_master: 0,
      master_parent_id: 900,
      created_at: '2026-03-01 08:10:00',
      updated_at: '2026-03-01 08:10:00',
      has_strategy: 1,
      strategy_differs_from_master: 0
    },
    // Usuario 41: proyecto propio con estrategia configurada
    {
      id: 411,
      user_id: 41,
      is_master: 0,
      master_parent_id: null,
      created_at: '2026-02-02 10:00:00',
      updated_at: '2026-02-02 10:00:00',
      has_strategy: 1,
      strategy_differs_from_master: 1
    }
  ],
  landings: [
    { id: 1, user_id: 41, created_at: '2026-02-03 11:00:00' },
    { id: 2, user_id: 41, created_at: '2026-02-05 11:00:00' }
  ],
  hooks: [
    // Usuario 40 solo tiene plantillas maestras no generadas (is_generated = 0)
    { id: 1, project_id: 401, is_generated: 0, created_at: '2026-03-01 08:10:00', updated_at: '2026-03-01 08:10:00' },
    // Usuario 41 tiene 1 plantilla sin generar + 2 reels generados por él
    { id: 2, project_id: 411, is_generated: 0, created_at: '2026-02-02 10:00:00', updated_at: '2026-02-02 10:00:00' },
    { id: 3, project_id: 411, is_generated: 1, created_at: '2026-02-04 09:00:00', updated_at: '2026-02-04 09:00:00' },
    { id: 4, project_id: 411, is_generated: 1, created_at: '2026-02-06 09:00:00', updated_at: '2026-02-06 09:00:00' }
  ],
  carousels: [
    { id: 1, project_id: 401, is_generated: 0, created_at: '2026-03-01 08:10:00', updated_at: '2026-03-01 08:10:00' },
    { id: 2, project_id: 411, is_generated: 1, created_at: '2026-02-07 14:00:00', updated_at: '2026-02-07 14:00:00' }
  ],
  articles: [
    { id: 1, user_id: 40, project_id: 401, is_generated: 0, created_at: '2026-03-01 08:10:00', published_at: null },
    { id: 2, user_id: 41, project_id: 411, is_generated: 1, created_at: '2026-02-08 16:00:00', published_at: '2026-02-08 16:00:00' }
  ],
  subscriptions: [
    {
      id: 1,
      user_id: 3,
      plan_slug: 'pro',
      plan_name: 'Plan PRO',
      periodicity: 'Anual',
      status: 'active',
      start_date: '2026-04-02 10:00:00',
      created_at: '2026-04-02 10:00:00',
      hotmart_purchase_id: 'HP-123456',
      tracking_parameters: null
    },
    {
      id: 2,
      user_id: 41,
      plan_slug: 'pro',
      plan_name: 'Plan PRO',
      periodicity: 'Anual',
      status: 'active',
      start_date: '2026-02-15 12:00:00',
      created_at: '2026-02-15 12:00:00',
      hotmart_purchase_id: null,
      tracking_parameters: JSON.stringify({ source: 'manual', paymentMethod: 'dreamhost_promo' })
    }
  ],
  activityLogs: [
    {
      user_id: 40,
      action_type: 'UNLOCK_MASTER_STRATEGY_FALLBACK',
      entity_id: '401',
      details: '{}',
      created_at: '2026-03-01 08:10:00'
    },
    {
      user_id: 41,
      action_type: 'ADMIN_ASSIGN_PLAN',
      entity_id: 'pro',
      details: JSON.stringify({ planSlug: 'pro' }),
      created_at: '2026-02-15 12:00:00'
    }
  ]
};

const originalPoolQuery = pool.query.bind(pool);

const parseInsertCols = (sql) => {
  const m = sql.match(/INSERT INTO user_commercial_activity \(([^)]+)\)/i);
  if (!m) return [];
  return m[1].split(',').map((c) => c.trim());
};

const parsePlaceholders = (sql) => {
  const m = sql.match(/VALUES \(([^)]+)\)/i);
  if (!m) return [];
  return m[1].split(',').map((p) => p.trim());
};

pool.query = async (sql, params = []) => {
  const normalized = sql.replace(/\s+/g, ' ').trim();

  // authMiddleware live user lookup
  if (/^SELECT id, email, role, is_active FROM users WHERE id = \? LIMIT 1/i.test(normalized)) {
    const u = mockDb.users.find((x) => String(x.id) === String(params[0]));
    return [u ? [u] : []];
  }

  // register email uniqueness check
  if (/^SELECT id FROM users WHERE email = \?/i.test(normalized)) {
    const u = mockDb.users.find((x) => x.email === params[0]);
    return [u ? [{ id: u.id }] : []];
  }

  // INSERT INTO users
  if (/^INSERT INTO users /i.test(normalized)) {
    const id = mockDb.nextUserId++;
    const nowSql = new Date().toISOString().slice(0, 19).replace('T', ' ');
    mockDb.users.push({
      id,
      name: params[0],
      email: params[1],
      password_hash: params[2],
      role: params[3],
      is_active: 1,
      created_at: nowSql,
      last_login_at: null,
      createdsurvey_at: null,
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planName: 'starter', planSlug: 'starter' })
    });
    return [{ insertId: id, affectedRows: 1 }];
  }

  // UPDATE users survey
  if (/^UPDATE users SET survey_json = \?/i.test(normalized)) {
    const uid = params[params.length - 1];
    const u = mockDb.users.find((x) => String(x.id) === String(uid));
    if (u) {
      u.survey_json = params[0];
      u.createdsurvey_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
    }
    return [{ affectedRows: u ? 1 : 0 }];
  }

  // getEffectiveLimits -> SELECT plan_limits ... FROM users WHERE id = ?
  if (/FROM users WHERE id = \?/i.test(normalized) && /plan_limits/i.test(normalized) && !/createdsurvey_at/i.test(normalized)) {
    const u = mockDb.users.find((x) => String(x.id) === String(params[0]));
    return [u ? [u] : []];
  }

  // getUserCommercialActivity -> user lookup
  if (/^SELECT id, created_at, last_login_at, createdsurvey_at, subscription_status, plan_limits FROM users WHERE id = \? LIMIT 1/i.test(normalized)) {
    const u = mockDb.users.find((x) => String(x.id) === String(params[0]));
    return [u ? [u] : []];
  }

  // INSERT INTO user_commercial_activity ... ON DUPLICATE KEY UPDATE
  if (/^INSERT INTO user_commercial_activity /i.test(normalized)) {
    mockDb.commercialWriteCount += 1;
    if (mockDb.failNextCommercialWrite) {
      mockDb.failNextCommercialWrite = false;
      const err = new Error('Simulated commercial write failure');
      err.code = 'ER_LOCK_WAIT_TIMEOUT';
      throw err;
    }
    const cols = parseInsertCols(normalized);
    const placeholders = parsePlaceholders(normalized);
    const incoming = {};
    let pIdx = 0;
    for (let i = 0; i < cols.length; i++) {
      const ph = placeholders[i];
      if (ph === '?') {
        incoming[cols[i]] = params[pIdx++];
      } else if (/^\d+$/.test(ph)) {
        incoming[cols[i]] = Number(ph);
      } else {
        incoming[cols[i]] = ph;
      }
    }

    const uidKey = String(incoming.user_id);
    const existing = mockDb.commercialActivity.get(uidKey);
    if (!existing) {
      const row = {
        user_id: incoming.user_id,
        registered_at: null,
        survey_completed_at: null,
        first_project_at: null,
        first_project_mode: null,
        first_strategy_configured_at: null,
        first_strategy_source: null,
        first_landing_created_at: null,
        first_reel_generated_at: null,
        first_carousel_generated_at: null,
        first_article_generated_at: null,
        free_plan_limit_reached_at: null,
        free_plan_limit_resource: null,
        free_plan_limit_hits: 0,
        free_plan_limit_last_at: null,
        personalized_support_accessed_at: null,
        personalized_support_channel: null,
        personalized_support_hits: 0,
        personalized_support_last_at: null,
        pro_activated_at: null,
        pro_activation_source: null,
        pro_plan_slug: null,
        pro_activation_note: null,
        last_relevant_activity_at: null,
        last_relevant_activity_type: null,
        updated_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
        ...incoming
      };
      mockDb.commercialActivity.set(uidKey, row);
    } else {
      const firstOnceCols = [
        'registered_at',
        'survey_completed_at',
        'first_project_at',
        'first_project_mode',
        'first_strategy_configured_at',
        'first_strategy_source',
        'first_landing_created_at',
        'first_reel_generated_at',
        'first_carousel_generated_at',
        'first_article_generated_at',
        'free_plan_limit_reached_at',
        'free_plan_limit_resource',
        'personalized_support_accessed_at',
        'personalized_support_channel',
        'pro_activated_at',
        'pro_activation_source',
        'pro_plan_slug',
        'pro_activation_note'
      ];
      for (const c of firstOnceCols) {
        if (incoming[c] !== undefined && (existing[c] === null || existing[c] === undefined)) {
          existing[c] = incoming[c];
        }
      }
      if (/free_plan_limit_hits = free_plan_limit_hits \+ 1/i.test(normalized)) {
        existing.free_plan_limit_hits = Number(existing.free_plan_limit_hits || 0) + 1;
        existing.free_plan_limit_last_at = incoming.free_plan_limit_last_at;
      }
      if (/personalized_support_hits = personalized_support_hits \+ 1/i.test(normalized)) {
        existing.personalized_support_hits = Number(existing.personalized_support_hits || 0) + 1;
        existing.personalized_support_last_at = incoming.personalized_support_last_at;
      }
      if (incoming.last_relevant_activity_at) {
        const prevMs = existing.last_relevant_activity_at ? new Date(existing.last_relevant_activity_at).getTime() : 0;
        const nextMs = new Date(incoming.last_relevant_activity_at).getTime();
        if (nextMs >= prevMs) {
          existing.last_relevant_activity_at = incoming.last_relevant_activity_at;
          existing.last_relevant_activity_type = incoming.last_relevant_activity_type;
        }
      }
      existing.updated_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
    }
    return [{ affectedRows: 1 }];
  }

  // SELECT * FROM user_commercial_activity WHERE user_id = ? LIMIT 1
  if (/^SELECT \* FROM user_commercial_activity WHERE user_id = \? LIMIT 1/i.test(normalized)) {
    const row = mockDb.commercialActivity.get(String(params[0]));
    return [row ? [{ ...row }] : []];
  }

  // Projects query for getUserCommercialActivity
  if (/FROM projects p LEFT JOIN projects m ON p\.master_parent_id = m\.id WHERE p\.user_id = \?/i.test(normalized)) {
    const rows = mockDb.projects.filter((p) => String(p.user_id) === String(params[0]) && !p.is_master);
    return [rows];
  }

  // Landings aggregate
  if (/FROM landing_pages WHERE user_id = \?/i.test(normalized)) {
    const rows = mockDb.landings.filter((l) => String(l.user_id) === String(params[0]));
    const sorted = [...rows].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    return [[{
      first_at: sorted[0]?.created_at || null,
      last_at: sorted[sorted.length - 1]?.created_at || null,
      total: rows.length
    }]];
  }

  // Hooks aggregate (schema real de project_hooks NO tiene columna updated_at)
  if (/FROM project_hooks h JOIN projects p ON h\.project_id = p\.id WHERE p\.user_id = \?/i.test(normalized)) {
    if (/updated_at/i.test(normalized)) {
      const err = new Error("Unknown column 'h.updated_at' in 'field list'");
      err.code = 'ER_BAD_FIELD_ERROR';
      err.errno = 1054;
      throw err;
    }
    const userProjIds = new Set(
      mockDb.projects.filter((p) => String(p.user_id) === String(params[0]) && !p.is_master).map((p) => p.id)
    );
    const rows = mockDb.hooks.filter((h) => userProjIds.has(h.project_id) && h.is_generated === 1);
    const sorted = [...rows].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    return [[{
      first_at: sorted[0]?.created_at || null,
      last_at: sorted[sorted.length - 1]?.created_at || null,
      total: rows.length
    }]];
  }

  // Carousels aggregate (schema real de project_carousels NO tiene columna updated_at)
  if (/FROM project_carousels c JOIN projects p ON c\.project_id = p\.id WHERE p\.user_id = \?/i.test(normalized)) {
    if (/updated_at/i.test(normalized)) {
      const err = new Error("Unknown column 'c.updated_at' in 'field list'");
      err.code = 'ER_BAD_FIELD_ERROR';
      err.errno = 1054;
      throw err;
    }
    const userProjIds = new Set(
      mockDb.projects.filter((p) => String(p.user_id) === String(params[0]) && !p.is_master).map((p) => p.id)
    );
    const rows = mockDb.carousels.filter((c) => userProjIds.has(c.project_id) && c.is_generated === 1);
    const sorted = [...rows].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    return [[{
      first_at: sorted[0]?.created_at || null,
      last_at: sorted[sorted.length - 1]?.created_at || null,
      total: rows.length
    }]];
  }

  // Articles aggregate (only is_generated = 1 & non-master)
  if (/FROM articles a LEFT JOIN projects p ON a\.project_id = p\.id WHERE a\.user_id = \? AND a\.is_generated = 1/i.test(normalized)) {
    const rows = mockDb.articles.filter((a) => String(a.user_id) === String(params[0]) && a.is_generated === 1);
    const sorted = [...rows].sort((a, b) => new Date(a.published_at || a.created_at) - new Date(b.published_at || b.created_at));
    return [[{
      first_at: sorted[0]?.published_at || sorted[0]?.created_at || null,
      last_at: sorted[sorted.length - 1]?.published_at || sorted[sorted.length - 1]?.created_at || null,
      total: rows.length
    }]];
  }

  // User subscriptions (used both by getEffectiveLimits and getUserCommercialActivity)
  if (/FROM user_subscriptions/i.test(normalized)) {
    const uid = params[0];
    let rows = mockDb.subscriptions.filter((s) => String(s.user_id) === String(uid));
    if (/status IN \('active'/i.test(normalized)) {
      rows = rows.filter((s) => ['active', 'pending_cancellation'].includes(s.status));
    }
    return [rows];
  }

  // Plans lookup (for getEffectiveLimits)
  if (/FROM plans/i.test(normalized)) {
    return [[
      {
        id: 1,
        name: 'Starter',
        slug: 'starter',
        limits_config: JSON.stringify({ planName: 'starter', maxProjects: 1, maxLandings: 3, maxHooks: 10, maxCarousels: 10, maxArticles: 2 })
      },
      {
        id: 2,
        name: 'Plan PRO',
        slug: 'pro',
        limits_config: JSON.stringify({ planName: 'pro', maxProjects: 20, maxLandings: 50, maxHooks: 500, maxCarousels: 500, maxArticles: 100 })
      }
    ]];
  }

  // system_activity_logs
  if (/^SELECT action_type, entity_id, details, created_at FROM system_activity_logs WHERE user_id = \?/i.test(normalized)) {
    const rows = mockDb.activityLogs.filter((l) => String(l.user_id) === String(params[0]));
    return [rows];
  }

  if (/^INSERT INTO system_activity_logs /i.test(normalized)) {
    mockDb.activityLogs.push({
      user_id: params[0],
      action_type: params[1],
      entity_id: params[2] || null,
      details: params[3] || '{}',
      created_at: new Date().toISOString().slice(0, 19).replace('T', ' ')
    });
    return [{ insertId: mockDb.activityLogs.length, affectedRows: 1 }];
  }

  // System settings / attribution ignored safely in Phase 1B unit mock
  if (/FROM system_settings/i.test(normalized) || /INTO user_attribution/i.test(normalized)) {
    return [[]];
  }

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
  clearCommercialActivityCache();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  pool.query = originalPoolQuery;
  clearCommercialActivityCache();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ============================================================================
// 1. Reglas de dominio: exclusión de herencia maestra y clasificación neutra PRO
// ============================================================================
test('isGenuineUserContentAction excluye proyectos maestros, copias fallback, borradores no generados y propagación admin', () => {
  assert.equal(isGenuineUserContentAction({ isMasterProject: true, isGenerated: true }), false);
  assert.equal(isGenuineUserContentAction({ isMasterProject: false, isMasterFallbackCopy: true }), false);
  assert.equal(isGenuineUserContentAction({ isMasterProject: false, isGenerated: false }), false);
  assert.equal(
    isGenuineUserContentAction({
      isMasterProject: false,
      actorUserId: 1,
      ownerUserId: 2,
      actorRole: 'admin',
      isGenerated: true
    }),
    false
  );
  assert.equal(
    isGenuineUserContentAction({
      isMasterProject: false,
      actorUserId: 2,
      ownerUserId: 2,
      actorRole: 'user',
      isGenerated: true
    }),
    true
  );
});

test('classifyProActivationSource y helpers de plan distinguen planes gratuitos vs PRO sin asumir venta confirmada', () => {
  assert.equal(isFreePlanSlug('starter'), true);
  assert.equal(isFreePlanSlug('free'), true);
  assert.equal(isFreePlanSlug('pro'), false);

  assert.equal(isProPlanSlug('pro'), true);
  assert.equal(isProPlanSlug('plan-pro-anual'), true);
  assert.equal(isProPlanSlug('starter'), false);

  assert.equal(classifyProActivationSource({ hotmartPurchaseId: 'HP-1' }), 'hotmart');
  assert.equal(classifyProActivationSource({ logActionType: 'PURCHASE_PLAN' }), 'stripe');
  assert.equal(classifyProActivationSource({ logActionType: 'ADMIN_ASSIGN_PLAN' }), 'admin_manual');
  assert.equal(classifyProActivationSource({ trackingParameters: JSON.stringify({ source: 'manual' }) }), 'admin_manual');
  assert.equal(classifyProActivationSource({}), 'other_or_legacy');
});

// ============================================================================
// 2. Ciclo de vida completo: los 12 acontecimientos comerciales vinculados a users.id
// ============================================================================
test('Ciclo de vida completo registra los 12 hitos con fechas y mantiene activación PRO neutra', async () => {
  clearCommercialActivityCache();

  // 1) Registro vía HTTP real
  const reg = await reqJson('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Usuario Ciclo Completo',
      email: 'ciclo.completo@aprende.test',
      password: 'PasswordSegura123'
    }
  });
  assert.equal(reg.status, 201);
  const newUserId = reg.json.user.id;
  const userToken = reg.json.token;

  // 2) Encuesta inicial vía HTTP real
  const survey = await reqJson('/api/auth/survey', {
    method: 'POST',
    token: userToken,
    body: {
      country: 'Colombia',
      experienceLevel: 'Principiante',
      mainObstacle: 'Tiempo'
    }
  });
  assert.equal(survey.status, 200);

  // 3..8) Hitos de producto ejecutados realmente por el usuario
  await recordCommercialMilestone(newUserId, 'project_unlocked', { mode: 'unlocked', occurredAt: '2026-06-01T10:00:00.000Z' });
  await recordCommercialMilestone(newUserId, 'strategy_configured', { source: 'unlock_ai_generated', occurredAt: '2026-06-01T10:05:00.000Z' });
  await recordCommercialMilestone(newUserId, 'landing_created', { occurredAt: '2026-06-01T10:10:00.000Z' });
  await recordCommercialMilestone(newUserId, 'reel_generated', { occurredAt: '2026-06-01T10:15:00.000Z' });
  await recordCommercialMilestone(newUserId, 'carousel_generated', { occurredAt: '2026-06-01T10:20:00.000Z' });
  await recordCommercialMilestone(newUserId, 'article_generated', { occurredAt: '2026-06-01T10:25:00.000Z' });

  // 9) Límite del plan gratuito vía endpoint autenticado
  const limitRes = await reqJson('/api/auth/me/commercial-event', {
    method: 'POST',
    token: userToken,
    body: { eventType: 'free_plan_limit_reached', resource: 'reels' }
  });
  assert.equal(limitRes.status, 200);
  assert.equal(limitRes.json.recorded, true);

  // 10) Acceso a solicitud de acompañamiento personalizado vía endpoint autenticado
  const supportRes = await reqJson('/api/auth/me/commercial-event', {
    method: 'POST',
    token: userToken,
    body: { eventType: 'personalized_support_accessed', channel: 'hosting_whatsapp_activate' }
  });
  assert.equal(supportRes.status, 200);
  assert.equal(supportRes.json.recorded, true);

  // Guardamos timestamp antes de la asignación manual PRO
  const beforePro = await getUserCommercialActivity(newUserId);
  const lastActivityBeforeAdminAssign = beforePro.lastRelevantActivity.at;

  // 11) Activación efectiva del plan PRO por asignación manual (ej. DreamHost / promoción)
  await recordCommercialMilestone(newUserId, 'pro_activated', {
    source: 'admin_manual',
    planSlug: 'pro',
    note: 'convenio_dreamhost',
    occurredAt: '2026-12-01T12:00:00.000Z',
    updateLastActivity: false
  });

  // Consultar vista de solo lectura como Admin
  const adminToken = makeToken(mockDb.users[0]);
  const adminRes = await reqJson(`/api/admin/users/${newUserId}/commercial-activity`, {
    method: 'GET',
    token: adminToken
  });

  assert.equal(adminRes.status, 200);
  const ca = adminRes.json.commercialActivity;
  assert.equal(ca.userId, String(newUserId));
  assert.equal(ca.progress.completedMilestones, 11);
  assert.equal(ca.progress.totalMilestones, 11);
  assert.ok(ca.lastRelevantActivity.at, 'Debe registrar fecha de última actividad relevante');

  // La asignación manual del admin NO debe inflar la última actividad del usuario
  assert.equal(ca.lastRelevantActivity.at, lastActivityBeforeAdminAssign);

  // Verificar que PRO NUNCA se clasifica como venta confirmada
  assert.equal(ca.proActivation.isConfirmedSale, false);
  assert.equal(ca.proActivation.source, 'admin_manual');
  assert.equal(ca.proActivation.disclaimer, PRO_ACTIVATION_DISCLAIMER);
  assert.match(ca.proActivation.disclaimer, /no implica venta confirmada/i);

  // Verificar cada uno de los 11 hitos + fecha
  for (const m of ca.milestones) {
    assert.equal(m.completed, true, `Hito ${m.key} debe estar completado`);
    assert.ok(m.occurredAt, `Hito ${m.key} debe tener fecha`);
  }

  // Verificar privacidad: no exponer contraseñas, email ni respuestas de encuesta
  const serialized = JSON.stringify(ca);
  assert.doesNotMatch(serialized, /PasswordSegura123/i);
  assert.doesNotMatch(serialized, /ciclo\.completo@aprende\.test/i);
  assert.doesNotMatch(serialized, /Principiante/i);
});

// ============================================================================
// 3. Deduplicación, conservación de primera fecha y ahorro de escrituras
// ============================================================================
test('Deduplicación preserva primera fecha (COALESCE) y evita escrituras redundantes en cooldown', async () => {
  clearCommercialActivityCache(2);
  mockDb.commercialActivity.delete('2');
  const startWrites = mockDb.commercialWriteCount;

  const first = await recordCommercialMilestone(2, 'reel_generated', {
    occurredAt: '2026-06-10T10:00:00.000Z'
  });
  assert.equal(first.recorded, true);
  assert.equal(mockDb.commercialWriteCount, startWrites + 1);

  // Segundo llamado dentro de los 60s -> debe omitirse sin escribir en BD
  const second = await recordCommercialMilestone(2, 'reel_generated', {
    occurredAt: '2026-06-10T10:00:20.000Z'
  });
  assert.equal(second.recorded, false);
  assert.equal(second.skipped, true);
  assert.equal(mockDb.commercialWriteCount, startWrites + 1);

  // Limpiar caché (simula reinicio de proceso) y reenviar más tarde -> COALESCE mantiene la primera fecha
  clearCommercialActivityCache(2);
  await recordCommercialMilestone(2, 'reel_generated', {
    occurredAt: '2026-06-12T15:00:00.000Z'
  });
  const ca = await getUserCommercialActivity(2);
  const reelMilestone = ca.milestones.find((m) => m.key === 'first_reel_generated');
  assert.equal(reelMilestone.occurredAt, '2026-06-10T10:00:00.000Z');
  // Pero última actividad relevante SÍ avanza a la fecha más reciente
  assert.equal(ca.lastRelevantActivity.at, '2026-06-12T15:00:00.000Z');
});

// ============================================================================
// 4. Límite de plan gratuito: solo aplica a plan gratuito y valida entrada
// ============================================================================
test('Límite de plan gratuito se ignora para usuarios PRO y rechaza eventos no permitidos', async () => {
  clearCommercialActivityCache(3);
  mockDb.commercialActivity.delete('3');

  // Helper backend con usuario PRO
  const skippedPro = await recordFreePlanLimitIfApplicable(
    3,
    { planName: 'pro', subscriptionDetails: { planSlug: 'pro' } },
    'reels'
  );
  assert.equal(skippedPro.recorded, false);
  assert.equal(skippedPro.reason, 'not_free_plan');

  // Endpoint cliente con usuario PRO -> no registra límite gratuito
  const proToken = makeToken(mockDb.users[2]);
  const resPro = await reqJson('/api/auth/me/commercial-event', {
    method: 'POST',
    token: proToken,
    body: { eventType: 'free_plan_limit_reached', resource: 'projects' }
  });
  assert.equal(resPro.status, 200);
  assert.equal(resPro.json.recorded, false);
  assert.equal(resPro.json.skipped, true);

  // Evento no permitido -> 400
  const badRes = await reqJson('/api/auth/me/commercial-event', {
    method: 'POST',
    token: proToken,
    body: { eventType: 'pro_activated' }
  });
  assert.equal(badRes.status, 400);
});

// ============================================================================
// 5. Reutilización de tablas existentes y exclusión de herencia de proyectos maestros
// ============================================================================
test('Usuario histórico con solo contenido heredado de proyecto maestro NO marca estrategia ni contenidos como generados', async () => {
  mockDb.commercialActivity.delete('40');
  const ca = await getUserCommercialActivity(40);
  assert.ok(ca);
  assert.equal(ca.hasDedicatedRecord, false);

  const byKey = Object.fromEntries(ca.milestones.map((m) => [m.key, m]));
  assert.equal(byKey.user_registered.completed, true);
  assert.equal(byKey.survey_completed.completed, true);
  assert.equal(byKey.first_project.completed, true);
  assert.equal(byKey.first_project.meta.mode, 'unlocked');

  // Estrategia fallback intacta y plantillas is_generated = 0 NO deben contar
  assert.equal(byKey.first_strategy_configured.completed, false);
  assert.equal(byKey.first_landing_created.completed, false);
  assert.equal(byKey.first_reel_generated.completed, false);
  assert.equal(byKey.first_carousel_generated.completed, false);
  assert.equal(byKey.first_article_generated.completed, false);
  assert.equal(byKey.pro_activated.completed, false);
  assert.equal(ca.counts.generatedReels, 0);
  assert.equal(ca.counts.generatedCarousels, 0);
  assert.equal(ca.counts.generatedArticles, 0);
});

test('Usuario histórico con acciones reales deriva hitos y activación PRO neutra desde tablas existentes', async () => {
  mockDb.commercialActivity.delete('41');
  const ca = await getUserCommercialActivity(41);
  assert.ok(ca);
  assert.equal(ca.hasDedicatedRecord, false);

  const byKey = Object.fromEntries(ca.milestones.map((m) => [m.key, m]));
  assert.equal(byKey.first_project.completed, true);
  assert.equal(byKey.first_project.meta.mode, 'created');
  assert.equal(byKey.first_strategy_configured.completed, true);
  assert.equal(byKey.first_landing_created.completed, true);
  assert.equal(byKey.first_reel_generated.completed, true);
  assert.equal(byKey.first_carousel_generated.completed, true);
  assert.equal(byKey.first_article_generated.completed, true);
  assert.equal(byKey.pro_activated.completed, true);

  assert.equal(ca.counts.projects, 1);
  assert.equal(ca.counts.landings, 2);
  assert.equal(ca.counts.generatedReels, 2); // Excluye el reel con is_generated = 0
  assert.equal(ca.counts.generatedCarousels, 1);
  assert.equal(ca.counts.generatedArticles, 1);

  assert.equal(ca.proActivation.isActivePro, true);
  assert.equal(ca.proActivation.source, 'admin_manual');
  assert.equal(ca.proActivation.isConfirmedSale, false);
  assert.equal(ca.proActivation.disclaimer, PRO_ACTIVATION_DISCLAIMER);
});

// ============================================================================
// 6. Control de acceso (401/403/404/200) y tolerancia a fallos de escritura
// ============================================================================
test('GET /api/admin/users/:id/commercial-activity exige autenticación y rol admin', async () => {
  const unauth = await reqJson('/api/admin/users/2/commercial-activity');
  assert.equal(unauth.status, 401);

  const userToken = makeToken(mockDb.users[1]);
  const forbidden = await reqJson('/api/admin/users/2/commercial-activity', { token: userToken });
  assert.equal(forbidden.status, 403);

  const adminToken = makeToken(mockDb.users[0]);
  const notFound = await reqJson('/api/admin/users/999999/commercial-activity', { token: adminToken });
  assert.equal(notFound.status, 404);

  const ok = await reqJson('/api/admin/users/3/commercial-activity', { token: adminToken });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.commercialActivity.proActivation.source, 'hotmart');
  assert.equal(ok.json.commercialActivity.proActivation.isConfirmedSale, false);
});

test('Fallo técnico al escribir en user_commercial_activity nunca bloquea el registro de usuario', async () => {
  mockDb.failNextCommercialWrite = true;
  const reg = await reqJson('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Usuario Sin Bloqueo',
      email: 'sin.bloqueo@aprende.test',
      password: 'PasswordSegura123'
    }
  });
  assert.equal(reg.status, 201);
  assert.ok(reg.json.token);
  assert.ok(reg.json.user.id);
});
