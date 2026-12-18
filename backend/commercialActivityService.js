import pool from './db.js';

/**
 * Fase 1B — Servicio de Seguimiento de Eventos Comerciales y Activación de Usuarios.
 *
 * Principios de diseño:
 * 1. Reutilizar primero las tablas existentes (`users`, `projects`, `landing_pages`,
 *    `project_hooks`, `project_carousels`, `articles`, `user_subscriptions`, `system_activity_logs`)
 *    y complementar únicamente con una tabla resumen compacta (`user_commercial_activity`, 1 fila por usuario).
 * 2. Diferenciar acciones ejecutadas realmente por el usuario de contenidos heredados automáticamente
 *    de proyectos maestros (`is_master`, `master_parent_id`, `is_generated = 0`, copias fallback).
 * 3. Evitar duplicidades, escrituras innecesarias y sobrecarga en rendimiento mediante
 *    `INSERT ... ON DUPLICATE KEY UPDATE` con `COALESCE` y caché acotada en memoria con cooldown.
 * 4. NO almacenar contenido privado, contraseñas ni PII innecesaria.
 * 5. NO clasificar la activación efectiva del plan PRO como venta confirmada (puede deberse a
 *    promoción, convenio DreamHost o asignación manual de administrador).
 */

export const PRO_ACTIVATION_DISCLAIMER =
  'Activación efectiva del plan PRO: no implica venta confirmada (puede corresponder a promoción, convenio DreamHost o asignación manual).';

export const ALLOWED_PROJECT_MODES = new Set(['created', 'unlocked']);

export const ALLOWED_STRATEGY_SOURCES = new Set([
  'manual_generate',
  'unlock_ai_generated',
  'project_created_with_strategy',
  'user_strategy_edit',
  'historical_project'
]);

export const ALLOWED_LIMIT_RESOURCES = new Set([
  'projects',
  'landings',
  'reels',
  'carousels',
  'articles',
  'emails',
  'whatsapp',
  'general'
]);

export const ALLOWED_SUPPORT_CHANNELS = new Set([
  'hosting_offer_page',
  'hosting_dreamhost_cta',
  'hosting_whatsapp_help',
  'hosting_whatsapp_activate',
  'sesion_whatsapp_redirect',
  'upgrade_modal_dreamhost'
]);

export const ALLOWED_PRO_SOURCES = new Set([
  'hotmart',
  'stripe',
  'admin_manual',
  'other_or_legacy'
]);

export const ALLOWED_CLIENT_EVENTS = new Set([
  'free_plan_limit_reached',
  'personalized_support_accessed'
]);

export const ACTIVITY_TYPE_LABELS = {
  user_registered: 'Registro de usuario',
  user_login: 'Inicio de sesión',
  survey_completed: 'Encuesta inicial completada',
  project_created: 'Proyecto creado',
  project_unlocked: 'Proyecto desbloqueado',
  strategy_configured: 'Estrategia configurada',
  landing_created: 'Landing creada',
  reel_generated: 'Reel generado por el usuario',
  carousel_generated: 'Carrusel generado por el usuario',
  article_generated: 'Artículo generado por el usuario',
  free_plan_limit_reached: 'Límite del plan gratuito alcanzado',
  personalized_support_accessed: 'Acceso a solicitud de acompañamiento personalizado',
  pro_activated: 'Activación efectiva del plan PRO'
};

export const RESOURCE_LABELS = {
  projects: 'Proyectos',
  landings: 'Páginas de captura (Landings)',
  reels: 'Reels / Hooks IA',
  carousels: 'Carruseles IA',
  articles: 'Artículos de blog IA',
  emails: 'Secuencias de email',
  whatsapp: 'Lanzamientos de WhatsApp',
  general: 'Límite general del plan gratuito'
};

export const SUPPORT_CHANNEL_LABELS = {
  hosting_offer_page: 'Página de beneficio /hosting (Plan PRO + sesión 1-a-1)',
  hosting_dreamhost_cta: 'Clic en oferta DreamHost (/hosting)',
  hosting_whatsapp_help: 'Consulta WhatsApp desde /hosting',
  hosting_whatsapp_activate: 'Solicitud de activación y sesión 1-a-1 (/hosting)',
  sesion_whatsapp_redirect: 'Acceso directo a postulación /sesion',
  upgrade_modal_dreamhost: 'Acceso desde modal de mejora al beneficio 1-a-1'
};

export const PRO_SOURCE_LABELS = {
  hotmart: 'Hotmart (webhook)',
  stripe: 'Stripe (webhook)',
  admin_manual: 'Asignación manual (Admin / DreamHost / Promoción)',
  other_or_legacy: 'Otro origen / Registro histórico'
};

const MAX_CACHE_ENTRIES = 5000;
const REPEAT_EVENT_COOLDOWN_MS = 60 * 1000;
const ACTIVITY_TOUCH_COOLDOWN_MS = 60 * 1000;

/**
 * Caché en memoria acotada para evitar escrituras redundantes en rutas calientes.
 * userId (string) -> { milestones: Set<string>, lastEventWrite: Map<string, number>, lastActivityWriteAt: number }
 */
const activityMemoryCache = new Map();

export const clearCommercialActivityCache = (userId = null) => {
  if (userId !== null && userId !== undefined) {
    activityMemoryCache.delete(String(userId));
    return;
  }
  activityMemoryCache.clear();
};

const getOrCreateCacheEntry = (userId) => {
  const key = String(userId);
  let entry = activityMemoryCache.get(key);
  if (!entry) {
    if (activityMemoryCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = activityMemoryCache.keys().next().value;
      if (oldestKey !== undefined) activityMemoryCache.delete(oldestKey);
    }
    entry = {
      milestones: new Set(),
      lastEventWrite: new Map(),
      lastActivityWriteAt: 0
    };
    activityMemoryCache.set(key, entry);
  }
  return entry;
};

const safeParseJson = (val, fallback = null) => {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'object') return val;
  if (typeof val !== 'string') return fallback;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
};

const normalizeUserId = (userId) => {
  const n = Number(userId);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
};

const toValidDate = (value) => {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const formatSqlDateTime = (value = new Date()) => {
  const d = toValidDate(value) || new Date();
  return d.toISOString().slice(0, 19).replace('T', ' ');
};

const toIsoOrNull = (value) => {
  const d = toValidDate(value);
  return d ? d.toISOString() : null;
};

const pickEarliestDate = (...values) => {
  let earliest = null;
  for (const val of values) {
    const d = toValidDate(val);
    if (!d) continue;
    if (!earliest || d.getTime() < earliest.getTime()) {
      earliest = d;
    }
  }
  return earliest;
};

const pickLatestEntry = (entries) => {
  let latest = null;
  for (const item of entries) {
    const d = toValidDate(item?.at);
    if (!d) continue;
    const itemType = item?.type || null;
    if (
      !latest ||
      d.getTime() > latest.date.getTime() ||
      (d.getTime() === latest.date.getTime() && !latest.type && itemType)
    ) {
      latest = { date: d, type: itemType };
    }
  }
  return latest;
};

const sanitizeEnum = (value, allowedSet, fallback) => {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim().toLowerCase().slice(0, 48);
  return allowedSet.has(clean) ? clean : fallback;
};

const sanitizeShortCode = (value, maxLen = 64) => {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._:/ -]/g, '').slice(0, maxLen);
  return cleaned || null;
};

/**
 * Determina si un slug/nombre de plan corresponde a un plan gratuito/starter.
 */
export const isFreePlanSlug = (planSlugOrName) => {
  if (!planSlugOrName) return true;
  const norm = String(planSlugOrName).toLowerCase().trim();
  return [
    'starter',
    'free',
    'gratuito',
    'gratis',
    'basico',
    'básico',
    'plan free',
    'plan starter',
    'plan gratuito'
  ].includes(norm);
};

/**
 * Determina si un slug/nombre de plan corresponde a activación efectiva de plan PRO (o superior).
 */
export const isProPlanSlug = (planSlugOrName) => {
  if (!planSlugOrName) return false;
  const norm = String(planSlugOrName).toLowerCase().trim();
  if (isFreePlanSlug(norm)) return false;
  return (
    norm.includes('pro') ||
    norm.includes('max') ||
    norm.includes('annual') ||
    norm.includes('anual')
  );
};

/**
 * Determina si una acción de contenido/estrategia fue ejecutada realmente por el usuario
 * y NO heredada automáticamente de un proyecto maestro ni propagada por un admin.
 */
export const isGenuineUserContentAction = ({
  isMasterProject = false,
  actorUserId = null,
  ownerUserId = null,
  actorRole = 'user',
  isGenerated = true,
  isMasterFallbackCopy = false
}) => {
  if (isMasterProject) return false;
  if (isMasterFallbackCopy) return false;
  if (!isGenerated) return false;
  if (actorUserId !== null && ownerUserId !== null) {
    if (String(actorUserId) !== String(ownerUserId)) {
      return false;
    }
  }
  if (actorRole === 'admin' && ownerUserId !== null && String(actorUserId) !== String(ownerUserId)) {
    return false;
  }
  return true;
};

/**
 * Clasifica el origen de una activación PRO de forma neutra (sin asumir venta confirmada).
 */
export const classifyProActivationSource = ({
  source = null,
  hotmartPurchaseId = null,
  trackingParameters = null,
  logActionType = null
} = {}) => {
  if (source && ALLOWED_PRO_SOURCES.has(String(source).toLowerCase().trim())) {
    return String(source).toLowerCase().trim();
  }
  const parsedTracking = safeParseJson(trackingParameters, {});
  const trackingSource = typeof parsedTracking?.source === 'string' ? parsedTracking.source.toLowerCase().trim() : '';

  if (trackingSource === 'manual' || logActionType === 'ADMIN_ASSIGN_PLAN') {
    return 'admin_manual';
  }
  if (hotmartPurchaseId || logActionType === 'PURCHASE_PLAN_HOTMART' || trackingSource.includes('hotmart')) {
    return 'hotmart';
  }
  if (logActionType === 'PURCHASE_PLAN' || trackingSource.includes('stripe')) {
    return 'stripe';
  }
  return 'other_or_legacy';
};

/**
 * Persiste de forma idempotente y segura una actualización parcial sobre `user_commercial_activity`.
 * Nunca lanza excepciones no controladas para no interrumpir flujos de producto.
 */
const upsertCommercialActivity = async (userId, fields, { updateLastActivity = true, activityType = null, now = new Date() } = {}) => {
  const uid = normalizeUserId(userId);
  if (!uid) return { recorded: false, reason: 'invalid_user_id' };

  const sqlNow = formatSqlDateTime(now);
  const cols = ['user_id'];
  const placeholders = ['?'];
  const values = [uid];
  const updates = [];

  const firstOnceDateCols = [
    'registered_at',
    'survey_completed_at',
    'first_project_at',
    'first_strategy_configured_at',
    'first_landing_created_at',
    'first_reel_generated_at',
    'first_carousel_generated_at',
    'first_article_generated_at',
    'free_plan_limit_reached_at',
    'personalized_support_accessed_at',
    'pro_activated_at'
  ];

  const firstOnceMetaCols = [
    'first_project_mode',
    'first_strategy_source',
    'free_plan_limit_resource',
    'personalized_support_channel',
    'pro_activation_source',
    'pro_plan_slug',
    'pro_activation_note'
  ];

  for (const col of firstOnceDateCols) {
    if (fields[col] !== undefined && fields[col] !== null) {
      cols.push(col);
      placeholders.push('?');
      values.push(formatSqlDateTime(fields[col]));
      updates.push(`${col} = COALESCE(${col}, VALUES(${col}))`);
    }
  }

  for (const col of firstOnceMetaCols) {
    if (fields[col] !== undefined && fields[col] !== null) {
      cols.push(col);
      placeholders.push('?');
      values.push(fields[col]);
      updates.push(`${col} = COALESCE(${col}, VALUES(${col}))`);
    }
  }

  if (fields.incrementFreeLimitHits) {
    cols.push('free_plan_limit_hits', 'free_plan_limit_last_at');
    placeholders.push('1', '?');
    values.push(sqlNow);
    updates.push('free_plan_limit_hits = free_plan_limit_hits + 1');
    updates.push('free_plan_limit_last_at = VALUES(free_plan_limit_last_at)');
  }

  if (fields.incrementSupportHits) {
    cols.push('personalized_support_hits', 'personalized_support_last_at');
    placeholders.push('1', '?');
    values.push(sqlNow);
    updates.push('personalized_support_hits = personalized_support_hits + 1');
    updates.push('personalized_support_last_at = VALUES(personalized_support_last_at)');
  }

  if (updateLastActivity && activityType) {
    cols.push('last_relevant_activity_at', 'last_relevant_activity_type');
    placeholders.push('?', '?');
    values.push(sqlNow, activityType);
    updates.push(
      `last_relevant_activity_type = IF(last_relevant_activity_at IS NULL OR VALUES(last_relevant_activity_at) >= last_relevant_activity_at, VALUES(last_relevant_activity_type), last_relevant_activity_type)`
    );
    updates.push(
      `last_relevant_activity_at = GREATEST(COALESCE(last_relevant_activity_at, '1970-01-01 00:00:00'), VALUES(last_relevant_activity_at))`
    );
  }

  if (updates.length === 0) {
    return { recorded: false, reason: 'no_fields' };
  }

  updates.push('updated_at = NOW()');

  try {
    await pool.query(
      `INSERT INTO user_commercial_activity (${cols.join(', ')})
       VALUES (${placeholders.join(', ')})
       ON DUPLICATE KEY UPDATE ${updates.join(', ')}`,
      values
    );
    return { recorded: true };
  } catch (err) {
    // No bloquear el flujo principal ni exponer datos sensibles en logs
    console.warn(`[CommercialActivity] Write skipped for user_id=${uid}: code=${err?.code || 'UNKNOWN'}`);
    return { recorded: false, reason: err?.code || 'DB_ERROR' };
  }
};

/**
 * Registra un evento comercial o hito de activación con deduplicación y protección de rendimiento.
 */
export const recordCommercialMilestone = async (
  userId,
  eventType,
  options = {}
) => {
  const uid = normalizeUserId(userId);
  if (!uid || !eventType) return { recorded: false, reason: 'invalid_input' };

  const now = toValidDate(options.occurredAt) || new Date();
  const nowMs = now.getTime();
  const cache = getOrCreateCacheEntry(uid);
  const bypassCooldown = Boolean(options.bypassCooldown);

  // Hitos de única primera ocurrencia (actualizan `last_relevant_activity_at` con cooldown)
  const singleMilestoneMap = {
    user_registered: () => ({
      milestoneKey: 'user_registered',
      fields: { registered_at: now },
      updateLastActivity: true,
      activityType: 'user_registered'
    }),
    survey_completed: () => ({
      milestoneKey: 'survey_completed',
      fields: { survey_completed_at: now },
      updateLastActivity: true,
      activityType: 'survey_completed'
    }),
    project_created: () => ({
      milestoneKey: 'first_project',
      fields: {
        first_project_at: now,
        first_project_mode: sanitizeEnum(options.mode || 'created', ALLOWED_PROJECT_MODES, 'created')
      },
      updateLastActivity: true,
      activityType: 'project_created'
    }),
    project_unlocked: () => ({
      milestoneKey: 'first_project',
      fields: {
        first_project_at: now,
        first_project_mode: sanitizeEnum(options.mode || 'unlocked', ALLOWED_PROJECT_MODES, 'unlocked')
      },
      updateLastActivity: true,
      activityType: 'project_unlocked'
    }),
    strategy_configured: () => ({
      milestoneKey: 'first_strategy',
      fields: {
        first_strategy_configured_at: now,
        first_strategy_source: sanitizeEnum(
          options.source || 'manual_generate',
          ALLOWED_STRATEGY_SOURCES,
          'manual_generate'
        )
      },
      updateLastActivity: true,
      activityType: 'strategy_configured'
    }),
    landing_created: () => ({
      milestoneKey: 'first_landing',
      fields: { first_landing_created_at: now },
      updateLastActivity: true,
      activityType: 'landing_created'
    }),
    reel_generated: () => ({
      milestoneKey: 'first_reel',
      fields: { first_reel_generated_at: now },
      updateLastActivity: true,
      activityType: 'reel_generated'
    }),
    carousel_generated: () => ({
      milestoneKey: 'first_carousel',
      fields: { first_carousel_generated_at: now },
      updateLastActivity: true,
      activityType: 'carousel_generated'
    }),
    article_generated: () => ({
      milestoneKey: 'first_article',
      fields: { first_article_generated_at: now },
      updateLastActivity: true,
      activityType: 'article_generated'
    }),
    pro_activated: () => {
      const source = classifyProActivationSource({
        source: options.source,
        hotmartPurchaseId: options.hotmartPurchaseId,
        trackingParameters: options.trackingParameters
      });
      const planSlug = sanitizeShortCode(options.planSlug || 'pro', 64);
      const note = sanitizeShortCode(options.note || null, 80);
      return {
        milestoneKey: 'pro_activated',
        fields: {
          pro_activated_at: now,
          pro_activation_source: source,
          pro_plan_slug: planSlug,
          pro_activation_note: note
        },
        // La asignación manual por un admin NO debe inflar la última actividad del usuario
        updateLastActivity: options.updateLastActivity !== undefined
          ? Boolean(options.updateLastActivity)
          : source !== 'admin_manual',
        activityType: 'pro_activated'
      };
    }
  };

  if (eventType === 'user_login') {
    if (!bypassCooldown && nowMs - cache.lastActivityWriteAt < ACTIVITY_TOUCH_COOLDOWN_MS) {
      return { recorded: false, skipped: true, reason: 'activity_cooldown' };
    }
    const res = await upsertCommercialActivity(
      uid,
      {},
      { updateLastActivity: true, activityType: 'user_login', now }
    );
    if (res.recorded) {
      cache.lastActivityWriteAt = nowMs;
    }
    return res;
  }

  if (eventType === 'free_plan_limit_reached') {
    const resource = sanitizeEnum(options.resource || 'general', ALLOWED_LIMIT_RESOURCES, 'general');
    const dedupeKey = `limit:${resource}`;
    const lastHit = cache.lastEventWrite.get(dedupeKey) || 0;
    if (!bypassCooldown && nowMs - lastHit < REPEAT_EVENT_COOLDOWN_MS) {
      return { recorded: false, skipped: true, reason: 'event_cooldown' };
    }

    const res = await upsertCommercialActivity(
      uid,
      {
        free_plan_limit_reached_at: now,
        free_plan_limit_resource: resource,
        incrementFreeLimitHits: true
      },
      { updateLastActivity: true, activityType: 'free_plan_limit_reached', now }
    );
    if (res.recorded) {
      cache.milestones.add('free_plan_limit_reached');
      cache.lastEventWrite.set(dedupeKey, nowMs);
      cache.lastActivityWriteAt = nowMs;
    }
    return res;
  }

  if (eventType === 'personalized_support_accessed') {
    const channel = sanitizeEnum(
      options.channel || 'hosting_offer_page',
      ALLOWED_SUPPORT_CHANNELS,
      'hosting_offer_page'
    );
    const dedupeKey = `support:${channel}`;
    const lastHit = cache.lastEventWrite.get(dedupeKey) || 0;
    if (!bypassCooldown && nowMs - lastHit < REPEAT_EVENT_COOLDOWN_MS) {
      return { recorded: false, skipped: true, reason: 'event_cooldown' };
    }

    const res = await upsertCommercialActivity(
      uid,
      {
        personalized_support_accessed_at: now,
        personalized_support_channel: channel,
        incrementSupportHits: true
      },
      { updateLastActivity: true, activityType: 'personalized_support_accessed', now }
    );
    if (res.recorded) {
      cache.milestones.add('personalized_support_accessed');
      cache.lastEventWrite.set(dedupeKey, nowMs);
      cache.lastActivityWriteAt = nowMs;
    }
    return res;
  }

  const builder = singleMilestoneMap[eventType];
  if (!builder) {
    return { recorded: false, reason: 'unknown_event_type' };
  }

  const { milestoneKey, fields, updateLastActivity, activityType } = builder();
  const alreadyRecorded = cache.milestones.has(milestoneKey);

  // Si el hito ya fue registrado en este proceso y la última actividad relevante es reciente,
  // evitamos por completo una escritura redundante en MySQL.
  if (alreadyRecorded && !bypassCooldown) {
    if (!updateLastActivity || nowMs - cache.lastActivityWriteAt < ACTIVITY_TOUCH_COOLDOWN_MS) {
      return { recorded: false, skipped: true, reason: 'deduplicated_milestone' };
    }
    const touchRes = await upsertCommercialActivity(
      uid,
      {},
      { updateLastActivity: true, activityType, now }
    );
    if (touchRes.recorded) {
      cache.lastActivityWriteAt = nowMs;
    }
    return touchRes;
  }

  const res = await upsertCommercialActivity(uid, fields, {
    updateLastActivity,
    activityType,
    now
  });
  if (res.recorded) {
    cache.milestones.add(milestoneKey);
    if (updateLastActivity) {
      cache.lastActivityWriteAt = nowMs;
    }
  }
  return res;
};

/**
 * Registra un bloqueo de límite del plan gratuito solo si el usuario realmente está en plan gratuito.
 */
export const recordFreePlanLimitIfApplicable = async (userId, effectiveLimits, resource, options = {}) => {
  const planName = effectiveLimits?.planName || effectiveLimits?.planSlug || 'starter';
  const hasPaidSubscription = Boolean(effectiveLimits?.subscriptionDetails && !isFreePlanSlug(effectiveLimits.subscriptionDetails.planSlug));
  if (hasPaidSubscription || !isFreePlanSlug(planName)) {
    return { recorded: false, skipped: true, reason: 'not_free_plan' };
  }
  return recordCommercialMilestone(userId, 'free_plan_limit_reached', {
    resource,
    ...options
  });
};

const safeQueryRows = async (sql, params, fallback = [], { optional = false, label = 'query' } = {}) => {
  try {
    const [rows] = await pool.query(sql, params);
    return Array.isArray(rows) ? rows : fallback;
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') {
      return fallback;
    }
    if (optional && (err?.code === 'ER_BAD_FIELD_ERROR' || err?.errno === 1054)) {
      console.warn(`[CommercialActivity] Auxiliary query skipped (${label}): code=${err.code}`);
      return fallback;
    }
    throw err;
  }
};

const CANCELLED_OR_INACTIVE_SUB_STATUSES = new Set([
  'canceled',
  'cancelled',
  'expired',
  'replaced',
  'refunded',
  'revoked',
  'inactive'
]);

const ACTIVE_SUB_STATUSES = new Set([
  'active',
  'pending_cancellation',
  'trialing'
]);

/**
 * Evalúa en modo estrictamente solo lectura si una suscripción PRO está vigente
 * respetando estado, fecha de inicio (`start_date`) y fecha de vencimiento (`expires_at`).
 */
export const isProSubscriptionCurrentlyActive = (sub, now = new Date()) => {
  if (!sub || !isProPlanSlug(sub.plan_slug || sub.plan_name)) return false;
  const nowDate = toValidDate(now) || new Date();
  const status = String(sub.status || '').toLowerCase().trim();
  if (!ACTIVE_SUB_STATUSES.has(status)) return false;

  const startDate = toValidDate(sub.start_date);
  if (startDate && startDate.getTime() > nowDate.getTime()) {
    return false;
  }

  const expiresAt = toValidDate(sub.expires_at);
  if (expiresAt && expiresAt.getTime() < nowDate.getTime()) {
    return false;
  }

  return true;
};

export const deriveHistoricalStrategyTimestamp = (projects, logs) => {
  if (!Array.isArray(projects) || projects.length === 0) {
    return { at: null, source: null };
  }

  const aiGeneratedProjectIds = new Set();
  const fallbackOnlyProjectIds = new Set();
  for (const log of logs || []) {
    if (log.action_type === 'UNLOCK_MASTER_STRATEGY_GEN' && log.entity_id) {
      aiGeneratedProjectIds.add(String(log.entity_id));
    } else if (log.action_type === 'UNLOCK_MASTER_STRATEGY_FALLBACK' && log.entity_id) {
      fallbackOnlyProjectIds.add(String(log.entity_id));
    }
  }

  let earliest = null;
  let source = null;

  for (const proj of projects) {
    if (!proj.has_strategy) continue;
    const pid = String(proj.id);
    const createdAt = toValidDate(proj.created_at);
    const updatedAt = toValidDate(proj.updated_at);
    const wasEditedAfterCreate =
      createdAt && updatedAt && updatedAt.getTime() - createdAt.getTime() > 5000;

    if (!proj.master_parent_id) {
      // Proyecto propio creado por el usuario con estrategia
      const candidate = createdAt || updatedAt;
      if (candidate && (!earliest || candidate.getTime() < earliest.getTime())) {
        earliest = candidate;
        source = 'project_created_with_strategy';
      }
      continue;
    }

    // Proyecto desbloqueado desde maestro: excluir copias fallback intactas
    if (aiGeneratedProjectIds.has(pid)) {
      const candidate = createdAt || updatedAt;
      if (candidate && (!earliest || candidate.getTime() < earliest.getTime())) {
        earliest = candidate;
        source = 'unlock_ai_generated';
      }
    } else if (wasEditedAfterCreate) {
      const candidate = updatedAt;
      if (candidate && (!earliest || candidate.getTime() < earliest.getTime())) {
        earliest = candidate;
        source = 'user_strategy_edit';
      }
    } else if (!fallbackOnlyProjectIds.has(pid) && proj.strategy_differs_from_master) {
      const candidate = updatedAt || createdAt;
      if (candidate && (!earliest || candidate.getTime() < earliest.getTime())) {
        earliest = candidate;
        source = 'historical_project';
      }
    }
  }

  return { at: earliest, source };
};

export const deriveHistoricalProActivation = (userRow, subscriptions, logs, now = new Date()) => {
  const nowDate = toValidDate(now) || new Date();
  const sortedSubs = [...(subscriptions || [])].sort((a, b) => {
    const aMs = toValidDate(a.start_date || a.created_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bMs = toValidDate(b.start_date || b.created_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    return aMs - bMs;
  });

  // 1. Buscar suscripciones PRO reales en user_subscriptions
  const proSubs = sortedSubs.filter((s) => isProPlanSlug(s.plan_slug || s.plan_name));
  const proLogs = (logs || []).filter((l) =>
    ['PURCHASE_PLAN', 'PURCHASE_PLAN_HOTMART', 'ADMIN_ASSIGN_PLAN'].includes(l.action_type)
  );

  const parsedLimits = safeParseJson(userRow?.plan_limits, {});
  const directPlanSlug =
    parsedLimits?.planSlug || parsedLimits?.planName || parsedLimits?.plan || null;
  const directIsPro = isProPlanSlug(directPlanSlug);
  const userSubStatus = String(userRow?.subscription_status || '').toLowerCase().trim();
  const isUserStatusCancelled = CANCELLED_OR_INACTIVE_SUB_STATUSES.has(userSubStatus);

  const limitsExpiresAt = toValidDate(
    parsedLimits?.expiresAt ||
      parsedLimits?.expires_at ||
      parsedLimits?.subscriptionDetails?.expiresAt ||
      parsedLimits?.subscriptionDetails?.expires_at
  );
  const limitsStartAt = toValidDate(
    parsedLimits?.startDate ||
      parsedLimits?.start_date ||
      parsedLimits?.subscriptionDetails?.startDate ||
      parsedLimits?.subscriptionDetails?.start_date
  );
  const isDirectLimitsCurrentlyActive =
    directIsPro &&
    !isUserStatusCancelled &&
    !(limitsStartAt && limitsStartAt.getTime() > nowDate.getTime()) &&
    !(limitsExpiresAt && limitsExpiresAt.getTime() < nowDate.getTime());

  if (proSubs.length > 0) {
    const firstSub = proSubs[0];
    const activeProSub = proSubs.find((s) => isProSubscriptionCurrentlyActive(s, nowDate)) || null;
    const matchingLog = proLogs.find((l) => {
      if ((firstSub.hotmart_purchase_id || firstSub.has_hotmart_purchase_id) && l.action_type === 'PURCHASE_PLAN_HOTMART') {
        return true;
      }
      return l.entity_id && String(l.entity_id) === String(firstSub.plan_slug);
    }) || proLogs[0] || null;

    const source = classifyProActivationSource({
      hotmartPurchaseId: firstSub.hotmart_purchase_id || (firstSub.has_hotmart_purchase_id ? 'hotmart' : null),
      trackingParameters: firstSub.tracking_parameters,
      logActionType: matchingLog?.action_type || null
    });

    const parsedTrack = safeParseJson(firstSub.tracking_parameters, {});
    const note = parsedTrack?.paymentMethod
      ? sanitizeShortCode(String(parsedTrack.paymentMethod), 80)
      : (firstSub.periodicity ? sanitizeShortCode(String(firstSub.periodicity), 80) : null);

    // Si existen suscripciones PRO en user_subscriptions, su estado + vigencia/vencimiento manda sobre plan_limits desactualizado.
    const isActivePro = Boolean(activeProSub) && !isUserStatusCancelled;

    return {
      at: toValidDate(firstSub.start_date || firstSub.created_at),
      source,
      planSlug: activeProSub?.plan_slug || firstSub.plan_slug || 'pro',
      note,
      isActivePro,
      hasSubscriptionRecords: true,
      activeExpiresAt: activeProSub ? toValidDate(activeProSub.expires_at) : null,
      activeStatus: activeProSub?.status || proSubs[proSubs.length - 1]?.status || null
    };
  }

  // 2. Fallback a logs de compra/asignación (ej. Stripe actualiza users.plan_limits directamente)
  const firstProLog = proLogs.find((l) => {
    if (l.action_type === 'PURCHASE_PLAN' || l.action_type === 'PURCHASE_PLAN_HOTMART') {
      return isProPlanSlug(l.entity_id || 'pro');
    }
    const details = safeParseJson(l.details, {});
    return isProPlanSlug(details?.planSlug || details?.planName || l.entity_id);
  });

  if (firstProLog) {
    return {
      at: toValidDate(firstProLog.created_at),
      source: classifyProActivationSource({ logActionType: firstProLog.action_type }),
      planSlug: sanitizeShortCode(String(firstProLog.entity_id || directPlanSlug || 'pro'), 64),
      note: null,
      isActivePro: isDirectLimitsCurrentlyActive,
      hasSubscriptionRecords: false,
      activeExpiresAt: limitsExpiresAt,
      activeStatus: userSubStatus || null
    };
  }

  // 3. Fallback final si users.plan_limits indica PRO sin suscripción ni log
  if (directIsPro) {
    return {
      at: limitsStartAt,
      source: 'other_or_legacy',
      planSlug: sanitizeShortCode(String(directPlanSlug), 64),
      note: 'Detectado en plan_limits',
      isActivePro: isDirectLimitsCurrentlyActive,
      hasSubscriptionRecords: false,
      activeExpiresAt: limitsExpiresAt,
      activeStatus: userSubStatus || null
    };
  }

  return {
    at: null,
    source: null,
    planSlug: null,
    note: null,
    isActivePro: false,
    hasSubscriptionRecords: false,
    activeExpiresAt: null,
    activeStatus: userSubStatus || null
  };
};

/**
 * Consolida en memoria (100% puro y determinista) todos los hitos comerciales, estado PRO
 * y última actividad relevante de un usuario a partir de `user_commercial_activity` y las
 * tablas históricas existentes. Compartido como única fuente de verdad entre el panel
 * administrativo (`getUserCommercialActivity`) y la API BI (`biReportingService.js`).
 */
export const consolidateUserCommercialActivity = ({
  userRow,
  stored = null,
  projectsRows = [],
  landingAgg = { first_at: null, last_at: null, total: 0 },
  reelAgg = { first_at: null, last_at: null, total: 0 },
  carouselAgg = { first_at: null, last_at: null, total: 0 },
  articleAgg = { first_at: null, last_at: null, total: 0 },
  subsRows = [],
  logsRows = [],
  now = new Date()
}) => {
  const safeProjects = Array.isArray(projectsRows) ? projectsRows : [];
  const firstProjectRow = safeProjects[0] || null;
  const lastProjectRow = safeProjects.length > 0 ? safeProjects[safeProjects.length - 1] : null;
  const safeLanding = landingAgg || { first_at: null, last_at: null, total: 0 };
  const safeReel = reelAgg || { first_at: null, last_at: null, total: 0 };
  const safeCarousel = carouselAgg || { first_at: null, last_at: null, total: 0 };
  const safeArticle = articleAgg || { first_at: null, last_at: null, total: 0 };

  const derivedStrategy = deriveHistoricalStrategyTimestamp(safeProjects, logsRows);
  const derivedPro = deriveHistoricalProActivation(userRow, subsRows, logsRows, now);

  const registeredAt = pickEarliestDate(userRow?.created_at, stored?.registered_at);
  const surveyCompletedAt = pickEarliestDate(userRow?.createdsurvey_at, stored?.survey_completed_at);

  const firstProjectAt = pickEarliestDate(stored?.first_project_at, firstProjectRow?.created_at);
  const firstProjectMode =
    stored?.first_project_mode ||
    (firstProjectRow ? (firstProjectRow.master_parent_id ? 'unlocked' : 'created') : null);

  const firstStrategyAt = pickEarliestDate(stored?.first_strategy_configured_at, derivedStrategy.at);
  const firstStrategySource = stored?.first_strategy_source || derivedStrategy.source || null;

  const firstLandingAt = pickEarliestDate(stored?.first_landing_created_at, safeLanding.first_at);
  const firstReelAt = pickEarliestDate(stored?.first_reel_generated_at, safeReel.first_at);
  const firstCarouselAt = pickEarliestDate(stored?.first_carousel_generated_at, safeCarousel.first_at);
  const firstArticleAt = pickEarliestDate(stored?.first_article_generated_at, safeArticle.first_at);

  const freeLimitAt = toValidDate(stored?.free_plan_limit_reached_at);
  const freeLimitResource = stored?.free_plan_limit_resource || null;
  const freeLimitHits = Number(stored?.free_plan_limit_hits || 0);
  const freeLimitLastAt = toValidDate(stored?.free_plan_limit_last_at);

  const supportAt = toValidDate(stored?.personalized_support_accessed_at);
  const supportChannel = stored?.personalized_support_channel || null;
  const supportHits = Number(stored?.personalized_support_hits || 0);
  const supportLastAt = toValidDate(stored?.personalized_support_last_at);

  const proActivatedAt = pickEarliestDate(stored?.pro_activated_at, derivedPro.at);
  const proSource = stored?.pro_activation_source || derivedPro.source || null;
  const proPlanSlug = stored?.pro_plan_slug || derivedPro.planSlug || null;
  const proNote = stored?.pro_activation_note || derivedPro.note || null;
  const isActivePro = Boolean(derivedPro.isActivePro);
  const hasProActivation = Boolean(proActivatedAt || isActivePro);

  // Última actividad relevante: garantiza coherencia estricta entre fecha y tipo de actividad
  const latestActivity = pickLatestEntry([
    ...(stored?.last_relevant_activity_at && stored?.last_relevant_activity_type
      ? [{ at: stored.last_relevant_activity_at, type: stored.last_relevant_activity_type }]
      : []),
    { at: userRow?.last_login_at, type: 'user_login' },
    { at: registeredAt, type: 'user_registered' },
    { at: surveyCompletedAt, type: 'survey_completed' },
    {
      at: lastProjectRow?.created_at,
      type: lastProjectRow
        ? (lastProjectRow.master_parent_id ? 'project_unlocked' : 'project_created')
        : null
    },
    { at: firstStrategyAt, type: 'strategy_configured' },
    { at: safeLanding.last_at, type: 'landing_created' },
    { at: safeReel.last_at, type: 'reel_generated' },
    { at: safeCarousel.last_at, type: 'carousel_generated' },
    { at: safeArticle.last_at, type: 'article_generated' },
    { at: freeLimitLastAt || freeLimitAt, type: 'free_plan_limit_reached' },
    { at: supportLastAt || supportAt, type: 'personalized_support_accessed' }
  ]);

  return {
    registeredAt,
    surveyCompletedAt,
    firstProjectAt,
    firstProjectMode,
    firstStrategyAt,
    firstStrategySource,
    firstLandingAt,
    firstReelAt,
    firstCarouselAt,
    firstArticleAt,
    freeLimitAt,
    freeLimitResource,
    freeLimitHits,
    freeLimitLastAt,
    supportAt,
    supportChannel,
    supportHits,
    supportLastAt,
    proActivatedAt,
    proSource,
    proPlanSlug,
    proNote,
    isActivePro,
    hasProActivation,
    activeProExpiresAt: derivedPro.activeExpiresAt || null,
    activeProStatus: derivedPro.activeStatus || null,
    latestActivity,
    counts: {
      projects: safeProjects.length,
      landings: Number(safeLanding.total || 0),
      generatedReels: Number(safeReel.total || 0),
      generatedCarousels: Number(safeCarousel.total || 0),
      generatedArticles: Number(safeArticle.total || 0),
      freePlanLimitHits: freeLimitHits,
      personalizedSupportHits: supportHits
    }
  };
};

const computeCommercialStage = ({
  proActivatedAt,
  personalizedSupportAt,
  freeLimitAt,
  firstReelAt,
  firstCarouselAt,
  firstArticleAt,
  firstLandingAt,
  firstStrategyAt,
  firstProjectAt,
  surveyCompletedAt
}) => {
  if (proActivatedAt) {
    return { code: 'pro_activated', label: 'Plan PRO activado (no implica venta confirmada)' };
  }
  if (personalizedSupportAt) {
    return { code: 'personalized_support_interest', label: 'Interés en acompañamiento personalizado' };
  }
  if (freeLimitAt) {
    return { code: 'free_limit_reached', label: 'Límite del plan gratuito alcanzado' };
  }
  if (firstReelAt || firstCarouselAt || firstArticleAt) {
    return { code: 'content_generated', label: 'Contenido propio generado' };
  }
  if (firstLandingAt) {
    return { code: 'landing_created', label: 'Primera landing creada' };
  }
  if (firstStrategyAt) {
    return { code: 'strategy_configured', label: 'Estrategia configurada' };
  }
  if (firstProjectAt) {
    return { code: 'project_started', label: 'Primer proyecto iniciado' };
  }
  if (surveyCompletedAt) {
    return { code: 'survey_completed', label: 'Encuesta inicial completada' };
  }
  return { code: 'registered', label: 'Registrado (sin activación aún)' };
};

/**
 * Obtiene la vista completa de solo lectura de "Actividad comercial" para el perfil de usuario en Admin.
 * Combina `user_commercial_activity` con los registros reales existentes (sin duplicar ni exigir backfill masivo).
 */
export const getUserCommercialActivity = async (userId) => {
  const uid = normalizeUserId(userId);
  if (!uid) return null;

  const userRows = await safeQueryRows(
    `SELECT id, created_at, last_login_at, createdsurvey_at, subscription_status, plan_limits
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [uid]
  );

  if (userRows.length === 0) return null;
  const userRow = userRows[0];

  const [
    storedRows,
    projectsRows,
    landingsRows,
    reelsRows,
    carouselsRows,
    articlesRows,
    subsRows,
    logsRows
  ] = await Promise.all([
    safeQueryRows(
      'SELECT * FROM user_commercial_activity WHERE user_id = ? LIMIT 1',
      [uid],
      [],
      { optional: true, label: 'user_commercial_activity' }
    ),
    safeQueryRows(
      `SELECT p.id, p.master_parent_id, p.created_at, p.updated_at,
              (p.strategy_json IS NOT NULL) AS has_strategy,
              CASE
                WHEN p.master_parent_id IS NULL THEN 1
                WHEN m.strategy_json IS NULL THEN 1
                WHEN COALESCE(p.strategy_json, '') <> COALESCE(m.strategy_json, '') THEN 1
                ELSE 0
              END AS strategy_differs_from_master
       FROM projects p
       LEFT JOIN projects m ON p.master_parent_id = m.id
       WHERE p.user_id = ? AND COALESCE(p.is_master, 0) = 0
       ORDER BY p.created_at ASC`,
      [uid],
      [],
      { optional: true, label: 'projects' }
    ),
    safeQueryRows(
      `SELECT MIN(created_at) AS first_at, MAX(created_at) AS last_at, COUNT(*) AS total
       FROM landing_pages
       WHERE user_id = ?`,
      [uid],
      [],
      { optional: true, label: 'landing_pages' }
    ),
    safeQueryRows(
      `SELECT MIN(h.created_at) AS first_at,
              MAX(h.created_at) AS last_at,
              COUNT(*) AS total
       FROM project_hooks h
       JOIN projects p ON h.project_id = p.id
       WHERE p.user_id = ? AND COALESCE(p.is_master, 0) = 0 AND h.is_generated = 1`,
      [uid],
      [],
      { optional: true, label: 'project_hooks' }
    ),
    safeQueryRows(
      `SELECT MIN(c.created_at) AS first_at,
              MAX(c.created_at) AS last_at,
              COUNT(*) AS total
       FROM project_carousels c
       JOIN projects p ON c.project_id = p.id
       WHERE p.user_id = ? AND COALESCE(p.is_master, 0) = 0 AND c.is_generated = 1`,
      [uid],
      [],
      { optional: true, label: 'project_carousels' }
    ),
    safeQueryRows(
      `SELECT MIN(COALESCE(a.published_at, a.created_at)) AS first_at,
              MAX(COALESCE(a.published_at, a.created_at)) AS last_at,
              COUNT(*) AS total
       FROM articles a
       LEFT JOIN projects p ON a.project_id = p.id
       WHERE a.user_id = ? AND a.is_generated = 1 AND (p.id IS NULL OR COALESCE(p.is_master, 0) = 0)`,
      [uid],
      [],
      { optional: true, label: 'articles' }
    ),
    (async () => {
      try {
        const [rows] = await pool.query(
          `SELECT id, plan_slug, plan_name, periodicity, status, start_date, renewal_date, expires_at, created_at, hotmart_purchase_id, tracking_parameters
           FROM user_subscriptions
           WHERE user_id = ?
           ORDER BY COALESCE(start_date, created_at) ASC`,
          [uid]
        );
        return Array.isArray(rows) ? rows : [];
      } catch (err) {
        if (err?.code === 'ER_NO_SUCH_TABLE') return [];
        if (err?.code === 'ER_BAD_FIELD_ERROR' || err?.errno === 1054) {
          return safeQueryRows(
            `SELECT id, plan_slug, status, created_at, hotmart_purchase_id
             FROM user_subscriptions
             WHERE user_id = ?
             ORDER BY created_at ASC`,
            [uid],
            [],
            { optional: true, label: 'user_subscriptions_fallback' }
          );
        }
        throw err;
      }
    })(),
    safeQueryRows(
      `SELECT action_type, entity_id, details, created_at
       FROM system_activity_logs
       WHERE user_id = ?
         AND action_type IN ('UNLOCK_MASTER_STRATEGY_GEN', 'UNLOCK_MASTER_STRATEGY_FALLBACK', 'PURCHASE_PLAN', 'PURCHASE_PLAN_HOTMART', 'ADMIN_ASSIGN_PLAN')
       ORDER BY created_at ASC`,
      [uid],
      [],
      { optional: true, label: 'system_activity_logs' }
    )
  ]);

  const stored = storedRows[0] || null;
  const landingAgg = landingsRows[0] || { first_at: null, last_at: null, total: 0 };
  const reelAgg = reelsRows[0] || { first_at: null, last_at: null, total: 0 };
  const carouselAgg = carouselsRows[0] || { first_at: null, last_at: null, total: 0 };
  const articleAgg = articlesRows[0] || { first_at: null, last_at: null, total: 0 };

  const consolidated = consolidateUserCommercialActivity({
    userRow,
    stored,
    projectsRows,
    landingAgg,
    reelAgg,
    carouselAgg,
    articleAgg,
    subsRows,
    logsRows
  });

  const {
    registeredAt,
    surveyCompletedAt,
    firstProjectAt,
    firstProjectMode,
    firstStrategyAt,
    firstStrategySource,
    firstLandingAt,
    firstReelAt,
    firstCarouselAt,
    firstArticleAt,
    freeLimitAt,
    freeLimitResource,
    freeLimitHits,
    freeLimitLastAt,
    supportAt,
    supportChannel,
    supportHits,
    supportLastAt,
    proActivatedAt,
    proSource,
    proPlanSlug,
    proNote,
    isActivePro,
    latestActivity
  } = consolidated;

  const stage = computeCommercialStage({
    proActivatedAt,
    personalizedSupportAt: supportAt,
    freeLimitAt,
    firstReelAt,
    firstCarouselAt,
    firstArticleAt,
    firstLandingAt,
    firstStrategyAt,
    firstProjectAt,
    surveyCompletedAt
  });

  const milestones = [
    {
      key: 'user_registered',
      label: 'Registro del usuario',
      completed: Boolean(registeredAt),
      occurredAt: toIsoOrNull(registeredAt),
      detail: 'Alta de cuenta en Aprende.Marketing',
      origin: 'existing_table'
    },
    {
      key: 'survey_completed',
      label: 'Encuesta inicial completada',
      completed: Boolean(surveyCompletedAt),
      occurredAt: toIsoOrNull(surveyCompletedAt),
      detail: surveyCompletedAt ? 'Encuesta de perfil inicial guardada' : null,
      origin: stored?.survey_completed_at ? 'tracked' : (surveyCompletedAt ? 'existing_table' : null)
    },
    {
      key: 'first_project',
      label: 'Primer proyecto creado o desbloqueado',
      completed: Boolean(firstProjectAt),
      occurredAt: toIsoOrNull(firstProjectAt),
      detail: firstProjectAt
        ? (firstProjectMode === 'unlocked' ? 'Proyecto maestro desbloqueado por el usuario' : 'Proyecto propio creado por el usuario')
        : null,
      meta: firstProjectMode ? { mode: firstProjectMode, totalProjects: projectsRows.length } : null,
      origin: stored?.first_project_at ? 'tracked' : (firstProjectAt ? 'existing_table' : null)
    },
    {
      key: 'first_strategy_configured',
      label: 'Primera estrategia configurada',
      completed: Boolean(firstStrategyAt),
      occurredAt: toIsoOrNull(firstStrategyAt),
      detail: firstStrategyAt
        ? (firstStrategySource === 'unlock_ai_generated'
            ? 'Estrategia generada con IA para el proyecto'
            : firstStrategySource === 'user_strategy_edit'
              ? 'Estrategia editada/configurada por el usuario'
              : 'Estrategia configurada por el usuario (excluye copias maestras intactas)')
        : null,
      meta: firstStrategySource ? { source: firstStrategySource } : null,
      origin: stored?.first_strategy_configured_at ? 'tracked' : (firstStrategyAt ? 'existing_table' : null)
    },
    {
      key: 'first_landing_created',
      label: 'Primera landing creada',
      completed: Boolean(firstLandingAt),
      occurredAt: toIsoOrNull(firstLandingAt),
      detail: firstLandingAt ? `${Number(landingAgg.total || 0)} landing(s) creada(s) por el usuario` : null,
      meta: firstLandingAt ? { totalLandings: Number(landingAgg.total || 0) } : null,
      origin: stored?.first_landing_created_at ? 'tracked' : (firstLandingAt ? 'existing_table' : null)
    },
    {
      key: 'first_reel_generated',
      label: 'Primer reel generado por el usuario',
      completed: Boolean(firstReelAt),
      occurredAt: toIsoOrNull(firstReelAt),
      detail: firstReelAt
        ? `${Number(reelAgg.total || 0)} reel(s) generado(s) por el usuario (excluye plantillas maestras no generadas)`
        : null,
      meta: firstReelAt ? { totalGeneratedReels: Number(reelAgg.total || 0) } : null,
      origin: stored?.first_reel_generated_at ? 'tracked' : (firstReelAt ? 'existing_table' : null)
    },
    {
      key: 'first_carousel_generated',
      label: 'Primer carrusel generado por el usuario',
      completed: Boolean(firstCarouselAt),
      occurredAt: toIsoOrNull(firstCarouselAt),
      detail: firstCarouselAt
        ? `${Number(carouselAgg.total || 0)} carrusel(es) generado(s) por el usuario (excluye plantillas maestras no generadas)`
        : null,
      meta: firstCarouselAt ? { totalGeneratedCarousels: Number(carouselAgg.total || 0) } : null,
      origin: stored?.first_carousel_generated_at ? 'tracked' : (firstCarouselAt ? 'existing_table' : null)
    },
    {
      key: 'first_article_generated',
      label: 'Primer artículo generado por el usuario',
      completed: Boolean(firstArticleAt),
      occurredAt: toIsoOrNull(firstArticleAt),
      detail: firstArticleAt
        ? `${Number(articleAgg.total || 0)} artículo(s) generado(s) por el usuario (excluye borradores desbloqueados sin generar)`
        : null,
      meta: firstArticleAt ? { totalGeneratedArticles: Number(articleAgg.total || 0) } : null,
      origin: stored?.first_article_generated_at ? 'tracked' : (firstArticleAt ? 'existing_table' : null)
    },
    {
      key: 'free_plan_limit_reached',
      label: 'Límite del plan gratuito alcanzado',
      completed: Boolean(freeLimitAt),
      occurredAt: toIsoOrNull(freeLimitAt),
      detail: freeLimitAt
        ? `Primer tope: ${RESOURCE_LABELS[freeLimitResource] || freeLimitResource || 'Plan gratuito'}${freeLimitHits > 1 ? ` (${freeLimitHits} veces)` : ''}`
        : null,
      meta: freeLimitAt
        ? {
            resource: freeLimitResource,
            hits: freeLimitHits,
            lastAt: toIsoOrNull(freeLimitLastAt)
          }
        : null,
      origin: freeLimitAt ? 'tracked' : null
    },
    {
      key: 'personalized_support_accessed',
      label: 'Acceso a solicitud de acompañamiento personalizado',
      completed: Boolean(supportAt),
      occurredAt: toIsoOrNull(supportAt),
      detail: supportAt
        ? `${SUPPORT_CHANNEL_LABELS[supportChannel] || supportChannel || 'Solicitud 1-a-1'}${supportHits > 1 ? ` (${supportHits} accesos)` : ''}`
        : null,
      meta: supportAt
        ? {
            channel: supportChannel,
            hits: supportHits,
            lastAt: toIsoOrNull(supportLastAt)
          }
        : null,
      origin: supportAt ? 'tracked' : null
    },
    {
      key: 'pro_activated',
      label: 'Activación efectiva del plan PRO',
      completed: Boolean(proActivatedAt),
      occurredAt: toIsoOrNull(proActivatedAt),
      detail: proActivatedAt
        ? `${PRO_SOURCE_LABELS[proSource] || PRO_SOURCE_LABELS.other_or_legacy}${proPlanSlug ? ` · ${proPlanSlug}` : ''}`
        : null,
      meta: proActivatedAt
        ? {
            source: proSource || 'other_or_legacy',
            planSlug: proPlanSlug,
            note: proNote,
            isConfirmedSale: false
          }
        : null,
      origin: stored?.pro_activated_at ? 'tracked' : (proActivatedAt ? 'existing_table' : null)
    }
  ];

  const completedCount = milestones.filter((m) => m.completed).length;

  return {
    userId: String(uid),
    stage,
    progress: {
      completedMilestones: completedCount,
      totalMilestones: milestones.length
    },
    milestones,
    counts: {
      projects: projectsRows.length,
      landings: Number(landingAgg.total || 0),
      generatedReels: Number(reelAgg.total || 0),
      generatedCarousels: Number(carouselAgg.total || 0),
      generatedArticles: Number(articleAgg.total || 0),
      freePlanLimitHits: freeLimitHits,
      personalizedSupportHits: supportHits
    },
    proActivation: {
      isActivePro: Boolean(isActivePro),
      activatedAt: toIsoOrNull(proActivatedAt),
      source: proSource,
      sourceLabel: proSource ? (PRO_SOURCE_LABELS[proSource] || PRO_SOURCE_LABELS.other_or_legacy) : null,
      planSlug: proPlanSlug,
      note: proNote,
      isConfirmedSale: false,
      disclaimer: PRO_ACTIVATION_DISCLAIMER
    },
    lastRelevantActivity: {
      at: latestActivity ? latestActivity.date.toISOString() : null,
      type: latestActivity?.type || null,
      label: latestActivity?.type
        ? (ACTIVITY_TYPE_LABELS[latestActivity.type] || latestActivity.type)
        : 'Sin actividad relevante registrada'
    },
    hasDedicatedRecord: Boolean(stored),
    updatedAt: toIsoOrNull(stored?.updated_at)
  };
};
