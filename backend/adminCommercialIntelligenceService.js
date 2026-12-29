import pool from './db.js';
import {
  CHANNEL_CODES,
  CHANNEL_LABELS,
  isPaidChannel
} from './attributionService.js';
import { isProPlanSlug } from './commercialActivityService.js';
import { BiValidationError } from './biReportingService.js';
import {
  ALLOWED_PAGE_PATHS,
  ALLOWED_VIDEO_PLACEMENTS
} from './hostingAnalyticsService.js';
import { normalizeSqlDateOnly } from './hostingCommercialAttributionService.js';
import {
  AUTH_STATE_LABELS,
  DEVICE_LABELS,
  ENTRY_SOURCE_LABELS,
  HOSTING_BI_DATA_LIMITATIONS,
  LEGACY_SECTION_LABELS,
  PHASE3_SECTIONS_CATALOG,
  VIDEO_PLACEMENT_LABELS,
  aggregateCommissionsByCurrency,
  deduplicateBackendCommercialEvents,
  extractCommissionDetails
} from './biHostingService.js';

/**
 * Servicio de Inteligencia Comercial Individual por Usuario (solo lectura, exclusivo Admin).
 *
 * Garantías:
 * - Consultas `SELECT` parametrizadas estrictamente filtradas por `user_id = ?`.
 * - Nunca mezcla datos de otros usuarios ni expone `session_proof_hash` u otros secretos.
 * - Respeta consentimiento analítico vigente (`consent_analytics = 1 AND consent_revoked_at IS NULL`)
 *   y marketing (`consent_marketing = 1`) para no exponer UTMs/campañas sin consentimiento.
 * - Reutiliza exactamente las reglas de clasificación de atribución, deduplicación y comisiones
 *   de `biHostingService.js` y las tablas existentes de Fases 1–4.
 * - Indicadores estrictamente descriptivos y factuales (cero scores predictivos).
 */

const ALLOWED_TIMELINE_EVENT_TYPES = new Set([
  'hosting_page_view',
  'hosting_video_start',
  'hosting_video_progress',
  'hosting_video_complete',
  'hosting_section_view',
  'hosting_cta_click',
  'hosting_whatsapp_click',
  'hosting_faq_open',
  'hosting_outbound_click',
  'dreamhost_purchase_confirmed',
  'hosting_pro_activated'
]);

const VALID_CHANNEL_SET = new Set(Object.values(CHANNEL_CODES));
const SAFE_SESSION_ID_REGEX = /^[a-z0-9-]{8,64}$/i;
const MAX_USER_SESSIONS = 1000;
const MAX_USER_EVENTS = 5000;

const isMissingTableError = (err) =>
  Boolean(err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146));

const round2 = (num) => Math.round((Number(num) || 0) * 100) / 100;

const parseJsonSafe = (raw) => {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const toIsoOrNull = (val) => {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const toDateKeyUtc = (val) => {
  if (!val) return null;
  if (typeof val === 'string') {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(val.trim());
    if (m) return m[1];
  }
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
};

const parseStrictDateOrNull = (raw, paramName) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const str = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    throw new BiValidationError(
      `El parámetro "${paramName}" debe tener formato YYYY-MM-DD.`,
      'BI_INVALID_DATE'
    );
  }
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new BiValidationError(
      `La fecha indicada en "${paramName}" no es válida.`,
      'BI_INVALID_DATE'
    );
  }
  return str;
};

const parsePositiveInt = (raw, fallback, { min = 1, max = 100 } = {}) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) return fallback;
  return n;
};

const normalizeUserId = (userId) => {
  const n = Number(userId);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
};

const safeChannelCode = (raw) => {
  const norm = String(raw || '').trim().toLowerCase();
  return VALID_CHANNEL_SET.has(norm) ? norm : CHANNEL_CODES.UNKNOWN;
};

const pickNonEmptyString = (...values) => {
  for (const val of values) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return null;
};

/**
 * Resuelve canal y detalles UTM/referrer desde las columnas reales de `user_attribution`
 * (`first_*`, `last_*`, `last_paid_*`), respetando consentimiento y revocación sin inventar datos.
 */
const resolveOriginalAttributionDetails = (attributionRow) => {
  const consentStatus = String(attributionRow?.consent_status || 'unknown').toLowerCase();
  const isRevoked = Boolean(attributionRow?.revoked_at) || consentStatus === 'denied' || consentStatus === 'revoked';
  const allowed = Boolean(attributionRow) && !isRevoked;

  if (!allowed) {
    return {
      allowed: false,
      consentStatus: attributionRow?.consent_status || 'unknown',
      channelCode: CHANNEL_CODES.UNKNOWN,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      referrerDomain: null
    };
  }

  const channelCode = safeChannelCode(attributionRow.acquisition_channel);
  const preferLastPaid =
    Boolean(attributionRow.last_paid_touch_channel) &&
    (safeChannelCode(attributionRow.last_paid_touch_channel) === channelCode || isPaidChannel(channelCode));

  if (preferLastPaid) {
    return {
      allowed: true,
      consentStatus: attributionRow.consent_status || 'unknown',
      channelCode,
      utmSource: pickNonEmptyString(
        attributionRow.last_paid_utm_source,
        attributionRow.first_utm_source,
        attributionRow.last_utm_source
      ),
      utmMedium: pickNonEmptyString(
        attributionRow.last_paid_utm_medium,
        attributionRow.first_utm_medium,
        attributionRow.last_utm_medium
      ),
      utmCampaign: pickNonEmptyString(
        attributionRow.last_paid_utm_campaign,
        attributionRow.first_utm_campaign,
        attributionRow.last_utm_campaign
      ),
      referrerDomain: pickNonEmptyString(
        attributionRow.last_paid_referrer_domain,
        attributionRow.first_referrer_domain,
        attributionRow.last_referrer_domain
      )
    };
  }

  return {
    allowed: true,
    consentStatus: attributionRow.consent_status || 'unknown',
    channelCode,
    utmSource: pickNonEmptyString(
      attributionRow.first_utm_source,
      attributionRow.last_utm_source,
      attributionRow.last_paid_utm_source
    ),
    utmMedium: pickNonEmptyString(
      attributionRow.first_utm_medium,
      attributionRow.last_utm_medium,
      attributionRow.last_paid_utm_medium
    ),
    utmCampaign: pickNonEmptyString(
      attributionRow.first_utm_campaign,
      attributionRow.last_utm_campaign,
      attributionRow.last_paid_utm_campaign
    ),
    referrerDomain: pickNonEmptyString(
      attributionRow.first_referrer_domain,
      attributionRow.last_referrer_domain,
      attributionRow.last_paid_referrer_domain
    )
  };
};

const resolveProPlanStatus = (userRow, subscriptions = []) => {
  const activeProSub = subscriptions.find(
    (s) => String(s.status || '').toLowerCase() === 'active' && isProPlanSlug(s.plan_slug || s.plan_name)
  );
  if (activeProSub) {
    return {
      isProActive: true,
      status: 'active',
      label: 'Plan PRO activo',
      planName: activeProSub.plan_name || activeProSub.plan_slug || 'Plan PRO',
      planSlug: activeProSub.plan_slug || null,
      activeSubscriptionId: activeProSub.id,
      startDate: toIsoOrNull(activeProSub.start_date || activeProSub.created_at),
      renewalDate: toIsoOrNull(activeProSub.renewal_date || activeProSub.expires_at)
    };
  }

  const planLimits = parseJsonSafe(userRow?.plan_limits);
  const profilePlan = planLimits?.planSlug || planLimits?.planName || null;
  if (isProPlanSlug(profilePlan) && String(userRow?.subscription_status || '').toLowerCase() !== 'cancelled') {
    return {
      isProActive: true,
      status: 'active_profile',
      label: 'Plan PRO activo (perfil)',
      planName: String(planLimits?.planName || profilePlan),
      planSlug: planLimits?.planSlug ? String(planLimits.planSlug) : null,
      activeSubscriptionId: null,
      startDate: null,
      renewalDate: null
    };
  }

  const pastProSub = subscriptions.find((s) => isProPlanSlug(s.plan_slug || s.plan_name));
  if (pastProSub) {
    return {
      isProActive: false,
      status: String(pastProSub.status || 'inactive').toLowerCase(),
      label: `Plan PRO (${pastProSub.status || 'no activo'})`,
      planName: pastProSub.plan_name || pastProSub.plan_slug || 'Plan PRO',
      planSlug: pastProSub.plan_slug || null,
      activeSubscriptionId: null,
      startDate: toIsoOrNull(pastProSub.start_date || pastProSub.created_at),
      renewalDate: toIsoOrNull(pastProSub.renewal_date || pastProSub.expires_at)
    };
  }

  return {
    isProActive: false,
    status: 'none',
    label: 'Sin Plan PRO activo',
    planName: planLimits?.planName ? String(planLimits.planName) : 'Plan Gratuito',
    planSlug: planLimits?.planSlug ? String(planLimits.planSlug) : null,
    activeSubscriptionId: null,
    startDate: null,
    renewalDate: null
  };
};

const buildDescriptiveIndicators = ({
  totalSessions,
  videoStarts,
  videoCompletions,
  commercialInteractionsCount,
  dreamhostClicksCount,
  unverifiedPurchasesCount,
  verifiedPurchasesCount,
  proPlanStatus,
  offerActivationsCount
}) => {
  const indicators = [];

  if (totalSessions === 0) {
    indicators.push({
      code: 'no_recorded_visits',
      label: 'Sin visitas registradas',
      tone: 'neutral',
      description: 'No hay sesiones acreditadas de este usuario en /hosting ni /oferta.'
    });
  } else {
    indicators.push({
      code: 'offer_visited',
      label: 'Oferta visitada',
      tone: 'info',
      description: `${totalSessions} ${totalSessions === 1 ? 'sesión registrada' : 'sesiones registradas'} en la oferta.`
    });
    if (totalSessions >= 2) {
      indicators.push({
        code: 'returning_visits',
        label: 'Visitas recurrentes',
        tone: 'info',
        description: `Ha regresado a la página en ${totalSessions} sesiones acreditadas.`
      });
    }
  }

  if (videoStarts > 0) {
    indicators.push({
      code: 'video_started',
      label: 'Vídeo iniciado',
      tone: 'info',
      description: `Reproducción iniciada (${videoStarts} ${videoStarts === 1 ? 'evento' : 'eventos'}).`
    });
  }

  if (videoCompletions > 0) {
    indicators.push({
      code: 'video_completed',
      label: 'Vídeo completado',
      tone: 'positive',
      description: 'Alcanzó la cobertura efectiva de vídeo completado.'
    });
  }

  if (commercialInteractionsCount > 0) {
    indicators.push({
      code: 'commercial_interactions',
      label: 'Interacciones comerciales',
      tone: 'info',
      description: 'Registró clics en botones comerciales, WhatsApp o preguntas frecuentes.'
    });
  }

  if (dreamhostClicksCount > 0) {
    indicators.push({
      code: 'dreamhost_click_recorded',
      label: 'Clic DreamHost registrado',
      tone: 'accent',
      description: 'Registró al menos una salida hacia DreamHost (intención comercial, no compra).'
    });
  }

  if (unverifiedPurchasesCount > 0) {
    indicators.push({
      code: 'purchase_pending_verification',
      label: 'Compra pendiente de verificación',
      tone: 'warning',
      description: `${unverifiedPurchasesCount} ${unverifiedPurchasesCount === 1 ? 'operación' : 'operaciones'} pendiente de verificación.`
    });
  }

  if (verifiedPurchasesCount > 0) {
    indicators.push({
      code: 'purchase_verified',
      label: 'Compra verificada',
      tone: 'positive',
      description: `${verifiedPurchasesCount} ${verifiedPurchasesCount === 1 ? 'compra verificada' : 'compras verificadas'} en DreamHost.`
    });
  }

  if (verifiedPurchasesCount > 0 && !proPlanStatus.isProActive && offerActivationsCount === 0) {
    indicators.push({
      code: 'pro_activation_pending',
      label: 'Activación PRO pendiente',
      tone: 'warning',
      description: 'Tiene compra verificada sin activación PRO registrada actualmente.'
    });
  }

  if (proPlanStatus.isProActive || offerActivationsCount > 0) {
    indicators.push({
      code: 'pro_plan_activated',
      label: 'Plan PRO activado',
      tone: 'positive',
      description: proPlanStatus.isProActive
        ? `Plan PRO activo (${proPlanStatus.planName}).`
        : 'Registra activación PRO vinculada a la oferta.'
    });
  }

  return indicators;
};

/**
 * Obtiene la vista completa de Inteligencia Comercial Individual de un usuario (solo admin).
 */
export const getAdminUserCommercialIntelligence = async (userId, query = {}, dbPool = pool) => {
  const uid = normalizeUserId(userId);
  if (!uid) {
    throw new BiValidationError('Identificador de usuario inválido.', 'INVALID_USER_ID');
  }

  const sessionsPage = parsePositiveInt(query.sessionsPage, 1, { min: 1, max: 500 });
  const sessionsPageSize = parsePositiveInt(query.sessionsPageSize, 10, { min: 1, max: 50 });

  const timelinePage = parsePositiveInt(query.timelinePage, 1, { min: 1, max: 500 });
  const timelinePageSize = parsePositiveInt(query.timelinePageSize, 20, { min: 1, max: 100 });
  const timelineFrom = parseStrictDateOrNull(query.from, 'from');
  const timelineTo = parseStrictDateOrNull(query.to, 'to');
  if (timelineFrom && timelineTo && timelineFrom > timelineTo) {
    throw new BiValidationError('La fecha "from" no puede ser posterior a "to".', 'BI_INVALID_DATE_RANGE');
  }

  const timelineEventType = query.eventType ? String(query.eventType).trim() : null;
  if (timelineEventType && !ALLOWED_TIMELINE_EVENT_TYPES.has(timelineEventType)) {
    throw new BiValidationError('El filtro "eventType" no es válido.', 'BI_INVALID_PARAMETER');
  }

  const timelinePagePath = query.pagePath ? String(query.pagePath).trim() : null;
  if (timelinePagePath && !ALLOWED_PAGE_PATHS.has(timelinePagePath)) {
    throw new BiValidationError('El filtro "pagePath" debe ser /hosting o /oferta.', 'BI_INVALID_PARAMETER');
  }

  const timelineSessionId = query.sessionId ? String(query.sessionId).trim() : null;
  if (timelineSessionId && !SAFE_SESSION_ID_REGEX.test(timelineSessionId)) {
    throw new BiValidationError('El filtro "sessionId" no es válido.', 'BI_INVALID_PARAMETER');
  }

  // 1. Verificar existencia del usuario
  const [userRows] = await dbPool.query(
    `SELECT id, name, email, role, subscription_status, plan_limits, created_at
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [uid]
  );
  if (!Array.isArray(userRows) || userRows.length === 0) {
    return null;
  }
  const userRow = userRows[0];

  // 2. Cargar tablas auxiliares (atribución original, operaciones DreamHost, suscripciones)
  let attributionRow = null;
  try {
    const [attrRows] = await dbPool.query(
      `SELECT
        acquisition_channel,
        first_touch_channel,
        last_touch_channel,
        last_paid_touch_channel,
        consent_status,
        revoked_at,
        first_utm_source,
        first_utm_medium,
        first_utm_campaign,
        first_referrer_domain,
        first_landing_page,
        last_utm_source,
        last_utm_medium,
        last_utm_campaign,
        last_referrer_domain,
        last_landing_page,
        last_paid_utm_source,
        last_paid_utm_medium,
        last_paid_utm_campaign,
        last_paid_referrer_domain,
        last_paid_landing_page,
        created_at
       FROM user_attribution
       WHERE user_id = ?
       LIMIT 1`,
      [uid]
    );
    attributionRow = Array.isArray(attrRows) && attrRows.length > 0 ? attrRows[0] : null;
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  let operationsRows = [];
  try {
    const [opRows] = await dbPool.query(
      `SELECT
        id,
        user_id,
        referral_code,
        reported_purchase_date,
        external_transaction_id,
        estimated_commission,
        actual_commission,
        currency,
        purchase_verification_status,
        commission_status,
        approved_at,
        paid_at,
        pro_activation_linked,
        pro_subscription_id,
        pro_activation_note,
        notes,
        created_at,
        updated_at
       FROM dreamhost_operations
       WHERE user_id = ?
       ORDER BY COALESCE(reported_purchase_date, DATE(created_at)) DESC, id DESC`,
      [uid]
    );
    operationsRows = Array.isArray(opRows) ? opRows : [];
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  let subscriptionRows = [];
  try {
    const [subRows] = await dbPool.query(
      `SELECT
        us.id,
        us.user_id,
        us.plan_slug,
        COALESCE(us.plan_name, p.name) AS plan_name,
        us.periodicity,
        us.price,
        us.status,
        us.start_date,
        us.renewal_date,
        us.expires_at,
        us.created_at
       FROM user_subscriptions us
       LEFT JOIN plans p ON p.slug = us.plan_slug
       WHERE us.user_id = ?
       ORDER BY us.created_at DESC, us.id DESC`,
      [uid]
    );
    subscriptionRows = Array.isArray(subRows) ? subRows : [];
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  // 3. Cargar sesiones acreditadas, conteo de sesiones revocadas y eventos del usuario
  let tablesInitialized = true;
  let sessionsTruncated = false;
  let eventsTruncated = false;
  let excludedRevokedSessionsCount = 0;
  let accreditedSessions = [];
  let frontendEvents = [];
  let rawBackendEvents = [];

  try {
    const [sessRows] = await dbPool.query(
      `SELECT
        visit_session_id,
        visitor_id,
        user_id,
        page_path,
        entry_source,
        landing_version,
        experiment_key,
        variant_key,
        channel_code,
        utm_source,
        utm_medium,
        utm_campaign,
        campaign_id,
        referrer_domain,
        device_type,
        os_family,
        browser_family,
        viewport_bucket,
        consent_analytics,
        consent_marketing,
        is_authenticated_entry,
        video_started,
        max_video_progress_pct,
        max_video_position_sec,
        effective_video_watch_sec,
        video_completed,
        max_section_depth,
        cta_clicks_count,
        whatsapp_clicks_count,
        faq_opens_count,
        outbound_clicks_count,
        first_event_at,
        last_event_at,
        stitched_at
       FROM hosting_visit_sessions
       WHERE user_id = ?
         AND consent_analytics = 1
         AND consent_revoked_at IS NULL
       ORDER BY first_event_at DESC
       LIMIT ?`,
      [uid, MAX_USER_SESSIONS + 1]
    );

    if (sessRows.length > MAX_USER_SESSIONS) {
      sessionsTruncated = true;
      accreditedSessions = sessRows.slice(0, MAX_USER_SESSIONS);
    } else {
      accreditedSessions = sessRows;
    }

    const [revRows] = await dbPool.query(
      `SELECT COUNT(*) AS cnt
       FROM hosting_visit_sessions
       WHERE user_id = ?
         AND (consent_analytics = 0 OR consent_revoked_at IS NOT NULL)`,
      [uid]
    );
    excludedRevokedSessionsCount = Number(revRows?.[0]?.cnt || 0);

    // Eventos frontend únicamente de sesiones acreditadas de este usuario
    const [feRows] = await dbPool.query(
      `SELECT
        e.id,
        e.event_uid,
        e.event_name,
        e.event_source,
        e.event_status,
        e.occurred_at,
        e.received_at,
        e.visit_session_id,
        e.page_path,
        e.landing_version,
        e.element_key,
        e.numeric_value,
        e.metadata_json
       FROM hosting_commercial_events e
       INNER JOIN hosting_visit_sessions s ON s.visit_session_id = e.visit_session_id
       WHERE s.user_id = ?
         AND s.consent_analytics = 1
         AND s.consent_revoked_at IS NULL
         AND e.event_source = 'frontend'
         AND e.event_status = 'active'
       ORDER BY e.occurred_at DESC, e.id DESC
       LIMIT ?`,
      [uid, MAX_USER_EVENTS + 1]
    );

    if (feRows.length > MAX_USER_EVENTS) {
      eventsTruncated = true;
      frontendEvents = feRows.slice(0, MAX_USER_EVENTS);
    } else {
      frontendEvents = feRows;
    }

    // Eventos autoritativos backend de este usuario (mismo contrato que biHostingService)
    const [beRows] = await dbPool.query(
      `SELECT
        e.id,
        e.event_uid,
        e.event_name,
        e.event_source,
        e.event_status,
        e.occurred_at,
        e.received_at,
        e.reported_purchase_date,
        e.purchase_verified_at,
        e.pro_activated_at,
        e.visit_session_id,
        e.user_id,
        e.dreamhost_operation_id,
        e.pro_subscription_id,
        e.page_path,
        e.landing_version,
        e.element_key,
        e.numeric_value,
        e.metadata_json,
        s.first_event_at AS session_first_event_at,
        s.channel_code AS session_channel_code,
        s.page_path AS session_page_path,
        s.landing_version AS session_landing_version,
        op.reported_purchase_date AS dh_reported_purchase_date,
        op.estimated_commission AS dh_estimated_commission,
        op.actual_commission AS dh_actual_commission,
        op.currency AS dh_currency,
        op.commission_status AS dh_commission_status,
        op.purchase_verification_status AS dh_verification_status,
        op.approved_at AS dh_approved_at,
        op.paid_at AS dh_paid_at
       FROM hosting_commercial_events e
       LEFT JOIN hosting_visit_sessions s
         ON s.visit_session_id = e.visit_session_id
        AND s.consent_analytics = 1
        AND s.consent_revoked_at IS NULL
       LEFT JOIN dreamhost_operations op ON op.id = e.dreamhost_operation_id
       WHERE e.user_id = ?
         AND e.event_source = 'backend'
         AND e.event_status = 'active'
       ORDER BY e.occurred_at DESC, e.id DESC`,
      [uid]
    );
    rawBackendEvents = Array.isArray(beRows) ? beRows : [];
  } catch (err) {
    if (isMissingTableError(err)) {
      tablesInitialized = false;
    } else {
      throw err;
    }
  }

  // 4. Deduplicar eventos backend con la misma lógica aprobada de biHostingService
  const { purchases: dedupedPurchases, proActivations: dedupedProActivations } =
    deduplicateBackendCommercialEvents(rawBackendEvents);

  // Mapas de consulta rápida para operaciones y sesiones
  const sessionEventsMap = new Map();
  for (const ev of frontendEvents) {
    const sid = ev.visit_session_id;
    if (!sid) continue;
    if (!sessionEventsMap.has(sid)) sessionEventsMap.set(sid, []);
    sessionEventsMap.get(sid).push(ev);
  }

  // 5. Calcular agregados de vídeos, secciones, botones, WhatsApp y FAQs
  const videoMap = new Map();
  for (const placement of ALLOWED_VIDEO_PLACEMENTS) {
    videoMap.set(placement, {
      placement,
      label: VIDEO_PLACEMENT_LABELS[placement] || placement,
      videoIds: new Set(),
      startEvents: 0,
      sessionSet: new Set(),
      firstPlayAt: null,
      lastPlayAt: null,
      milestonesReached: { pct25: false, pct50: false, pct75: false, complete: false },
      maxProgressPct: 0,
      maxEffectiveWatchSec: 0,
      totalEffectiveWatchSecBySession: new Map(),
      durationSec: null,
      completionsCount: 0,
      completedSessions: new Set()
    });
  }

  const sectionMap = new Map();
  for (const sec of PHASE3_SECTIONS_CATALOG) {
    sectionMap.set(sec.sectionKey, {
      sectionKey: sec.sectionKey,
      sectionOrder: sec.sectionOrder,
      label: sec.label,
      isLegacy: false,
      viewed: false,
      totalViews: 0,
      sessionSet: new Set(),
      firstSeenAt: null,
      lastSeenAt: null
    });
  }

  const buttonMap = new Map();
  const dreamhostClickMap = new Map();
  const whatsappClickMap = new Map();
  const faqMap = new Map();

  let pageViewsCount = 0;
  let totalVideoStarts = 0;
  let totalVideoCompletions = 0;
  let maxEffectiveVideoProgressPct = 0;
  let totalDreamhostClicks = 0;
  let totalWhatsappClicks = 0;
  let totalFaqOpens = 0;
  let totalCtaClicks = 0;
  const interactiveSessionSet = new Set();

  const updateFirstLast = (obj, firstKey, lastKey, iso) => {
    if (!iso) return;
    if (!obj[firstKey] || iso < obj[firstKey]) obj[firstKey] = iso;
    if (!obj[lastKey] || iso > obj[lastKey]) obj[lastKey] = iso;
  };

  for (const ev of frontendEvents) {
    const sid = ev.visit_session_id;
    const meta = parseJsonSafe(ev.metadata_json);
    const iso = toIsoOrNull(ev.occurred_at);

    if (ev.event_name !== 'hosting_page_view' && ev.event_name !== 'hosting_section_view' && sid) {
      interactiveSessionSet.add(sid);
    }

    switch (ev.event_name) {
      case 'hosting_page_view': {
        pageViewsCount += 1;
        break;
      }

      case 'hosting_section_view': {
        const key = String(ev.element_key || '');
        if (!key) break;
        if (!sectionMap.has(key)) {
          sectionMap.set(key, {
            sectionKey: key,
            sectionOrder: Number(meta.sectionOrder ?? ev.numeric_value ?? 99),
            label: LEGACY_SECTION_LABELS[key] || key,
            isLegacy: true,
            viewed: false,
            totalViews: 0,
            sessionSet: new Set(),
            firstSeenAt: null,
            lastSeenAt: null
          });
        }
        const sec = sectionMap.get(key);
        sec.viewed = true;
        sec.totalViews += 1;
        if (sid) sec.sessionSet.add(sid);
        updateFirstLast(sec, 'firstSeenAt', 'lastSeenAt', iso);
        break;
      }

      case 'hosting_video_start': {
        totalVideoStarts += 1;
        const placement = String(ev.element_key || meta.placement || '');
        const vb = videoMap.get(placement);
        if (vb) {
          vb.startEvents += 1;
          if (sid) vb.sessionSet.add(sid);
          if (meta.videoId) vb.videoIds.add(String(meta.videoId));
          updateFirstLast(vb, 'firstPlayAt', 'lastPlayAt', iso);
          const dur = Number(meta.durationSec ?? ev.numeric_value);
          if (Number.isFinite(dur) && dur > 0) {
            vb.durationSec = vb.durationSec ? Math.max(vb.durationSec, round2(dur)) : round2(dur);
          }
        }
        break;
      }

      case 'hosting_video_progress': {
        const placement = String(ev.element_key || meta.placement || '');
        const vb = videoMap.get(placement);
        const milestone = Number(meta.milestonePct ?? ev.numeric_value);
        if (Number.isFinite(milestone) && milestone > maxEffectiveVideoProgressPct) {
          maxEffectiveVideoProgressPct = Math.min(100, milestone);
        }
        if (vb) {
          if (sid) vb.sessionSet.add(sid);
          if (meta.videoId) vb.videoIds.add(String(meta.videoId));
          updateFirstLast(vb, 'firstPlayAt', 'lastPlayAt', iso);
          if (milestone >= 25) vb.milestonesReached.pct25 = true;
          if (milestone >= 50) vb.milestonesReached.pct50 = true;
          if (milestone >= 75) vb.milestonesReached.pct75 = true;
          if (Number.isFinite(milestone)) {
            vb.maxProgressPct = Math.max(vb.maxProgressPct, Math.min(100, milestone));
          }
          const eff = Number(meta.effectiveWatchSec);
          if (Number.isFinite(eff) && eff >= 0) {
            vb.maxEffectiveWatchSec = Math.max(vb.maxEffectiveWatchSec, round2(eff));
            if (sid) {
              vb.totalEffectiveWatchSecBySession.set(
                sid,
                Math.max(vb.totalEffectiveWatchSecBySession.get(sid) || 0, round2(eff))
              );
            }
          }
          const dur = Number(meta.durationSec);
          if (Number.isFinite(dur) && dur > 0) {
            vb.durationSec = vb.durationSec ? Math.max(vb.durationSec, round2(dur)) : round2(dur);
          }
        }
        break;
      }

      case 'hosting_video_complete': {
        totalVideoCompletions += 1;
        maxEffectiveVideoProgressPct = 100;
        const placement = String(ev.element_key || meta.placement || '');
        const vb = videoMap.get(placement);
        if (vb) {
          vb.completionsCount += 1;
          vb.milestonesReached.complete = true;
          vb.maxProgressPct = 100;
          if (sid) {
            vb.sessionSet.add(sid);
            vb.completedSessions.add(sid);
          }
          if (meta.videoId) vb.videoIds.add(String(meta.videoId));
          updateFirstLast(vb, 'firstPlayAt', 'lastPlayAt', iso);
          const eff = Number(meta.effectiveWatchSec);
          if (Number.isFinite(eff) && eff >= 0) {
            vb.maxEffectiveWatchSec = Math.max(vb.maxEffectiveWatchSec, round2(eff));
            if (sid) {
              vb.totalEffectiveWatchSecBySession.set(
                sid,
                Math.max(vb.totalEffectiveWatchSecBySession.get(sid) || 0, round2(eff))
              );
            }
          }
          const dur = Number(meta.durationSec);
          if (Number.isFinite(dur) && dur > 0) {
            vb.durationSec = vb.durationSec ? Math.max(vb.durationSec, round2(dur)) : round2(dur);
          }
        }
        break;
      }

      case 'hosting_cta_click': {
        totalCtaClicks += 1;
        const elementKey = String(ev.element_key || 'unknown');
        const placement = String(meta.placement || 'unknown');
        const ctaType = String(meta.ctaType || 'internal');
        const key = `${elementKey}|${placement}|${ctaType}`;
        if (!buttonMap.has(key)) {
          buttonMap.set(key, {
            elementKey,
            placement,
            ctaType,
            totalClicks: 0,
            sessionSet: new Set(),
            firstClickAt: null,
            lastClickAt: null
          });
        }
        const b = buttonMap.get(key);
        b.totalClicks += 1;
        if (sid) b.sessionSet.add(sid);
        updateFirstLast(b, 'firstClickAt', 'lastClickAt', iso);
        break;
      }

      case 'hosting_outbound_click': {
        totalDreamhostClicks += 1;
        const elementKey = String(ev.element_key || 'unknown');
        const placement = String(meta.placement || 'unknown');
        const linkMode = String(meta.linkMode || 'generic');
        const key = `${elementKey}|${placement}|${linkMode}`;
        if (!dreamhostClickMap.has(key)) {
          dreamhostClickMap.set(key, {
            elementKey,
            placement,
            linkMode,
            totalClicks: 0,
            sessionSet: new Set(),
            firstClickAt: null,
            lastClickAt: null
          });
        }
        const d = dreamhostClickMap.get(key);
        d.totalClicks += 1;
        if (sid) d.sessionSet.add(sid);
        updateFirstLast(d, 'firstClickAt', 'lastClickAt', iso);
        break;
      }

      case 'hosting_whatsapp_click': {
        totalWhatsappClicks += 1;
        const elementKey = String(ev.element_key || 'unknown');
        const placement = String(meta.placement || 'unknown');
        const intent = String(meta.intent || 'doubts');
        const key = `${elementKey}|${placement}|${intent}`;
        if (!whatsappClickMap.has(key)) {
          whatsappClickMap.set(key, {
            elementKey,
            placement,
            intent,
            totalClicks: 0,
            sessionSet: new Set(),
            firstClickAt: null,
            lastClickAt: null
          });
        }
        const w = whatsappClickMap.get(key);
        w.totalClicks += 1;
        if (sid) w.sessionSet.add(sid);
        updateFirstLast(w, 'firstClickAt', 'lastClickAt', iso);
        break;
      }

      case 'hosting_faq_open': {
        totalFaqOpens += 1;
        const faqId = String(ev.element_key || 'unknown');
        const faqIndex = Number(meta.faqIndex ?? ev.numeric_value ?? 0);
        if (!faqMap.has(faqId)) {
          faqMap.set(faqId, {
            faqId,
            faqIndex: Number.isInteger(faqIndex) && faqIndex > 0 ? faqIndex : null,
            totalOpens: 0,
            sessionSet: new Set(),
            firstOpenAt: null,
            lastOpenAt: null
          });
        }
        const f = faqMap.get(faqId);
        f.totalOpens += 1;
        if (sid) f.sessionSet.add(sid);
        updateFirstLast(f, 'firstOpenAt', 'lastOpenAt', iso);
        break;
      }

      default:
        break;
    }
  }

  // Fallback de progreso máximo de vídeo desde resumen materializado de sesiones si aplica
  for (const s of accreditedSessions) {
    const p = Number(s.max_video_progress_pct || 0);
    if (p > maxEffectiveVideoProgressPct) maxEffectiveVideoProgressPct = Math.min(100, p);
  }

  // 6. Adquisición individual (respetando consent_marketing)
  const landingChannelCount = new Map();
  const campaignCount = new Map();
  const deviceCount = new Map();
  const entrySourceCount = new Map();
  const landingVersionCount = new Map();
  let authenticatedEntrySessions = 0;
  let stitchedSessions = 0;

  for (const s of accreditedSessions) {
    const isAuthEntry = Number(s.is_authenticated_entry) === 1;
    if (isAuthEntry) authenticatedEntrySessions += 1;
    else stitchedSessions += 1;

    const lCh = safeChannelCode(s.channel_code);
    landingChannelCount.set(lCh, (landingChannelCount.get(lCh) || 0) + 1);

    const hasMarketingConsent = Number(s.consent_marketing) === 1;
    const campLabel = hasMarketingConsent
      ? s.utm_campaign || s.campaign_id || 'Sin campaña'
      : 'Sin consentimiento de marketing';
    campaignCount.set(campLabel, (campaignCount.get(campLabel) || 0) + 1);

    const dev = String(s.device_type || 'unknown');
    deviceCount.set(dev, (deviceCount.get(dev) || 0) + 1);

    const src = String(s.entry_source || 'unknown');
    entrySourceCount.set(src, (entrySourceCount.get(src) || 0) + 1);

    const ver = String(s.landing_version || 'unknown');
    landingVersionCount.set(ver, (landingVersionCount.get(ver) || 0) + 1);
  }

  const originalAttribution = resolveOriginalAttributionDetails(attributionRow);
  const originalAcquisitionChannel = originalAttribution.channelCode;

  // 7. Compras, activaciones PRO y comisiones (reutilizando operaciones + eventos backend deduplicados)
  const purchaseEventByOpId = new Map();
  for (const p of dedupedPurchases) {
    if (p.row.dreamhost_operation_id) {
      purchaseEventByOpId.set(Number(p.row.dreamhost_operation_id), p);
    }
  }

  const proEventByOpId = new Map();
  const proEventBySubId = new Map();
  for (const a of dedupedProActivations) {
    if (a.row.dreamhost_operation_id) {
      proEventByOpId.set(Number(a.row.dreamhost_operation_id), a);
    }
    if (a.row.pro_subscription_id) {
      proEventBySubId.set(Number(a.row.pro_subscription_id), a);
    }
  }

  const operationsFormatted = operationsRows.map((op) => {
    const linkedEvent = purchaseEventByOpId.get(Number(op.id)) || null;
    const linkedProEvent =
      proEventByOpId.get(Number(op.id)) ||
      (op.pro_subscription_id ? proEventBySubId.get(Number(op.pro_subscription_id)) : null) ||
      null;
    const meta = linkedEvent?.meta || {};
    const commission = extractCommissionDetails(
      {
        dh_currency: op.currency,
        dh_commission_status: op.commission_status,
        dh_estimated_commission: op.estimated_commission,
        dh_actual_commission: op.actual_commission
      },
      meta
    );

    return {
      operationId: Number(op.id),
      purchaseVerificationStatus: String(op.purchase_verification_status || 'unverified'),
      reportedPurchaseDate:
        normalizeSqlDateOnly(op.reported_purchase_date) ||
        normalizeSqlDateOnly(linkedEvent?.row?.reported_purchase_date) ||
        null,
      purchaseVerifiedAt:
        toIsoOrNull(linkedEvent?.row?.purchase_verified_at) ||
        toIsoOrNull(linkedEvent?.meta?.purchaseVerifiedAt) ||
        null,
      commissionStatus: commission.commissionStatus,
      currency: commission.currency,
      estimatedCommission:
        op.estimated_commission !== null && op.estimated_commission !== undefined
          ? round2(op.estimated_commission)
          : null,
      actualCommission:
        op.actual_commission !== null && op.actual_commission !== undefined
          ? round2(op.actual_commission)
          : null,
      approvedAt: toIsoOrNull(op.approved_at),
      paidAt: toIsoOrNull(op.paid_at),
      proActivationLinked: Boolean(Number(op.pro_activation_linked) === 1 || linkedProEvent),
      proSubscriptionId: op.pro_subscription_id ? Number(op.pro_subscription_id) : null,
      proActivatedAt: toIsoOrNull(linkedProEvent?.row?.pro_activated_at),
      visitSessionId: linkedEvent?.row?.visit_session_id || null,
      attributionTier: linkedEvent?.classification?.tier || 'unattributed_or_unknown',
      attributionConfidence: linkedEvent?.classification?.confidence || 'none',
      attributionSubType: linkedEvent?.classification?.subType || 'unattributed',
      attributionMatchMethod: meta.attributionMatchMethod || null,
      linkageType: linkedProEvent?.meta?.linkageType || null,
      createdAt: toIsoOrNull(op.created_at)
    };
  });

  const proActivationsFormatted = dedupedProActivations.map((a) => ({
    eventUid: a.row.event_uid,
    proSubscriptionId: a.row.pro_subscription_id ? Number(a.row.pro_subscription_id) : null,
    dreamhostOperationId: a.row.dreamhost_operation_id ? Number(a.row.dreamhost_operation_id) : null,
    proActivatedAt: toIsoOrNull(a.row.pro_activated_at || a.row.occurred_at),
    visitSessionId: a.row.visit_session_id || null,
    linkageType: a.meta?.linkageType || null,
    attributionTier: a.classification.tier,
    attributionConfidence: a.classification.confidence,
    attributionSubType: a.classification.subType,
    planSlug: a.meta?.planSlug || null
  }));

  // Resumen de comisiones por moneda sobre compras verificadas del usuario
  const verifiedOperationsAsEntries = operationsRows
    .filter((op) => String(op.purchase_verification_status || '').toLowerCase() === 'verified')
    .map((op) => ({
      row: {
        dh_currency: op.currency,
        dh_commission_status: op.commission_status,
        dh_estimated_commission: op.estimated_commission,
        dh_actual_commission: op.actual_commission
      },
      meta: {}
    }));
  const commissionsByCurrency = aggregateCommissionsByCurrency(verifiedOperationsAsEntries);

  const verifiedPurchasesCount = operationsRows.filter(
    (op) => String(op.purchase_verification_status || '').toLowerCase() === 'verified'
  ).length;
  const unverifiedPurchasesCount = operationsRows.filter(
    (op) => String(op.purchase_verification_status || '').toLowerCase() === 'unverified'
  ).length;

  const proPlanStatus = resolveProPlanStatus(userRow, subscriptionRows);

  // 8. Historial paginado de visitas (con detalle de interacciones de cada sesión)
  const sessionsTotal = accreditedSessions.length;
  const sessionsTotalPages = Math.max(1, Math.ceil(sessionsTotal / sessionsPageSize));
  const safeSessionsPage = Math.min(sessionsPage, sessionsTotalPages);
  const sessionsStartIdx = (safeSessionsPage - 1) * sessionsPageSize;
  const paginatedSessions = accreditedSessions
    .slice(sessionsStartIdx, sessionsStartIdx + sessionsPageSize)
    .map((s) => {
      const hasMarketingConsent = Number(s.consent_marketing) === 1;
      const evs = sessionEventsMap.get(s.visit_session_id) || [];
      const sectionsViewed = [];
      const sectionSeenSet = new Set();
      const buttonsClicked = [];
      const faqsOpened = [];

      for (const e of evs) {
        const m = parseJsonSafe(e.metadata_json);
        if (e.event_name === 'hosting_section_view' && e.element_key && !sectionSeenSet.has(e.element_key)) {
          sectionSeenSet.add(e.element_key);
          sectionsViewed.push(String(e.element_key));
        } else if (
          e.event_name === 'hosting_cta_click' ||
          e.event_name === 'hosting_outbound_click' ||
          e.event_name === 'hosting_whatsapp_click'
        ) {
          buttonsClicked.push({
            eventName: e.event_name,
            elementKey: e.element_key || 'unknown',
            placement: m.placement || null,
            linkMode: m.linkMode || null,
            intent: m.intent || null,
            occurredAt: toIsoOrNull(e.occurred_at)
          });
        } else if (e.event_name === 'hosting_faq_open' && e.element_key) {
          faqsOpened.push(String(e.element_key));
        }
      }

      const lCh = safeChannelCode(s.channel_code);
      const authState = Number(s.is_authenticated_entry) === 1 ? 'authenticated_entry' : 'anonymous_stitched';

      return {
        visitSessionId: s.visit_session_id,
        firstEventAt: toIsoOrNull(s.first_event_at),
        lastEventAt: toIsoOrNull(s.last_event_at),
        pagePath: s.page_path || '/hosting',
        deviceType: s.device_type || 'unknown',
        deviceLabel: DEVICE_LABELS[s.device_type] || s.device_type || 'Desconocido',
        osFamily: s.os_family || null,
        browserFamily: s.browser_family || null,
        viewportBucket: s.viewport_bucket || null,
        channelCode: lCh,
        channelLabel: CHANNEL_LABELS[lCh] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
        campaign: hasMarketingConsent ? s.utm_campaign || s.campaign_id || null : null,
        utmSource: hasMarketingConsent ? s.utm_source || null : null,
        utmMedium: hasMarketingConsent ? s.utm_medium || null : null,
        consentMarketing: hasMarketingConsent,
        landingVersion: s.landing_version || 'unknown',
        entrySource: s.entry_source || 'unknown',
        entrySourceLabel: ENTRY_SOURCE_LABELS[s.entry_source] || s.entry_source || 'Desconocido',
        authState,
        authStateLabel: AUTH_STATE_LABELS[authState] || authState,
        stitchedAt: toIsoOrNull(s.stitched_at),
        metrics: {
          videoStarted: Number(s.video_started) === 1,
          videoCompleted: Number(s.video_completed) === 1,
          maxVideoProgressPct: Number(s.max_video_progress_pct || 0),
          effectiveVideoWatchSec: Number(s.effective_video_watch_sec || 0),
          maxSectionDepth: Number(s.max_section_depth || 0),
          ctaClicksCount: Number(s.cta_clicks_count || 0),
          whatsappClicksCount: Number(s.whatsapp_clicks_count || 0),
          faqOpensCount: Number(s.faq_opens_count || 0),
          outboundClicksCount: Number(s.outbound_clicks_count || 0),
          totalEvents: evs.length
        },
        detail: {
          sectionsViewed,
          buttonsClicked,
          faqsOpened: Array.from(new Set(faqsOpened))
        }
      };
    });

  // 9. Cronología comercial individual (frontend + backend deduplicados, filtrable y paginada)
  const timelineAll = [];

  for (const ev of frontendEvents) {
    const meta = parseJsonSafe(ev.metadata_json);
    timelineAll.push({
      id: ev.event_uid || `fe-${ev.id}`,
      eventName: ev.event_name,
      eventSource: 'frontend',
      occurredAt: toIsoOrNull(ev.occurred_at),
      dateKey: toDateKeyUtc(ev.occurred_at),
      pagePath: ev.page_path || null,
      visitSessionId: ev.visit_session_id || null,
      elementKey: ev.element_key || null,
      numericValue: ev.numeric_value !== null && ev.numeric_value !== undefined ? Number(ev.numeric_value) : null,
      details: {
        placement: meta.placement || null,
        ctaType: meta.ctaType || null,
        linkMode: meta.linkMode || null,
        intent: meta.intent || null,
        milestonePct: meta.milestonePct ?? null,
        effectiveWatchSec: meta.effectiveWatchSec ?? null,
        durationSec: meta.durationSec ?? null,
        faqIndex: meta.faqIndex ?? null,
        timeSinceEntrySec: meta.timeSinceEntrySec ?? null
      }
    });
  }

  for (const p of dedupedPurchases) {
    const comm = extractCommissionDetails(p.row, p.meta);
    const occurred =
      toIsoOrNull(p.row.purchase_verified_at) ||
      toIsoOrNull(p.row.occurred_at) ||
      (p.row.reported_purchase_date ? `${normalizeSqlDateOnly(p.row.reported_purchase_date)}T00:00:00.000Z` : null);
    timelineAll.push({
      id: p.row.event_uid || `be-purchase-${p.row.id}`,
      eventName: 'dreamhost_purchase_confirmed',
      eventSource: 'backend',
      occurredAt: occurred,
      dateKey: toDateKeyUtc(occurred),
      pagePath: p.row.session_page_path || p.row.page_path || null,
      visitSessionId: p.row.visit_session_id || null,
      elementKey: p.row.element_key || 'dreamhost_purchase',
      numericValue: null,
      details: {
        dreamhostOperationId: p.row.dreamhost_operation_id ? Number(p.row.dreamhost_operation_id) : null,
        reportedPurchaseDate: normalizeSqlDateOnly(p.row.reported_purchase_date || p.row.dh_reported_purchase_date),
        purchaseVerifiedAt:
          toIsoOrNull(p.row.purchase_verified_at) ||
          toIsoOrNull(p.meta?.purchaseVerifiedAt) ||
          null,
        attributionTier: p.classification.tier,
        attributionConfidence: p.classification.confidence,
        observedCommissionStatus: comm.commissionStatus,
        observedCommissionCurrency: comm.currency,
        observedCommissionNote:
          'Estado actual observado de la comisión en la operación (no implica fecha de cambio histórico).'
      }
    });
  }

  for (const a of dedupedProActivations) {
    const occurred = toIsoOrNull(a.row.pro_activated_at || a.row.occurred_at);
    timelineAll.push({
      id: a.row.event_uid || `be-pro-${a.row.id}`,
      eventName: 'hosting_pro_activated',
      eventSource: 'backend',
      occurredAt: occurred,
      dateKey: toDateKeyUtc(occurred),
      pagePath: a.row.session_page_path || a.row.page_path || null,
      visitSessionId: a.row.visit_session_id || null,
      elementKey: a.row.element_key || 'pro_activation',
      numericValue: null,
      details: {
        proSubscriptionId: a.row.pro_subscription_id ? Number(a.row.pro_subscription_id) : null,
        dreamhostOperationId: a.row.dreamhost_operation_id ? Number(a.row.dreamhost_operation_id) : null,
        proActivatedAt: occurred,
        linkageType: a.meta?.linkageType || null,
        attributionTier: a.classification.tier,
        attributionConfidence: a.classification.confidence
      }
    });
  }

  timelineAll.sort((a, b) => {
    const ta = a.occurredAt || '';
    const tb = b.occurredAt || '';
    return tb.localeCompare(ta);
  });

  const filteredTimeline = timelineAll.filter((item) => {
    if (timelineFrom && (!item.dateKey || item.dateKey < timelineFrom)) return false;
    if (timelineTo && (!item.dateKey || item.dateKey > timelineTo)) return false;
    if (timelineEventType && item.eventName !== timelineEventType) return false;
    if (timelinePagePath && item.pagePath !== timelinePagePath) return false;
    if (timelineSessionId && item.visitSessionId !== timelineSessionId) return false;
    return true;
  });

  const timelineTotal = filteredTimeline.length;
  const timelineTotalPages = Math.max(1, Math.ceil(timelineTotal / timelinePageSize));
  const safeTimelinePage = Math.min(timelinePage, timelineTotalPages);
  const timelineStartIdx = (safeTimelinePage - 1) * timelinePageSize;
  const paginatedTimeline = filteredTimeline.slice(timelineStartIdx, timelineStartIdx + timelinePageSize);

  // Fechas primera y última visita
  const firstVisitAt =
    accreditedSessions.length > 0
      ? toIsoOrNull(accreditedSessions[accreditedSessions.length - 1].first_event_at)
      : null;
  const lastVisitAt =
    accreditedSessions.length > 0
      ? toIsoOrNull(accreditedSessions[0].last_event_at || accreditedSessions[0].first_event_at)
      : null;

  const hasRecordedActivity =
    accreditedSessions.length > 0 ||
    frontendEvents.length > 0 ||
    operationsRows.length > 0 ||
    dedupedProActivations.length > 0;

  const videos = Array.from(videoMap.values()).map((v) => {
    const watchValues = Array.from(v.totalEffectiveWatchSecBySession.values());
    const totalEffectiveWatchSec = round2(watchValues.reduce((acc, n) => acc + n, 0));
    return {
      placement: v.placement,
      label: v.label,
      videoIds: Array.from(v.videoIds).sort(),
      playCount: v.startEvents,
      sessionsWithActivity: v.sessionSet.size,
      firstPlayAt: v.firstPlayAt,
      lastPlayAt: v.lastPlayAt,
      milestonesReached: v.milestonesReached,
      maxProgressPct: v.maxProgressPct,
      maxEffectiveWatchSec: v.maxEffectiveWatchSec,
      totalEffectiveWatchSec,
      durationSec: v.durationSec,
      completionsCount: v.completionsCount,
      completedSessionsCount: v.completedSessions.size
    };
  });

  const sections = Array.from(sectionMap.values())
    .sort((a, b) => a.sectionOrder - b.sectionOrder)
    .map((sec) => ({
      sectionKey: sec.sectionKey,
      sectionOrder: sec.sectionOrder,
      label: sec.label,
      isLegacy: sec.isLegacy,
      viewed: sec.viewed,
      totalViews: sec.totalViews,
      sessionsCount: sec.sessionSet.size,
      firstSeenAt: sec.firstSeenAt,
      lastSeenAt: sec.lastSeenAt
    }));

  const descriptiveIndicators = buildDescriptiveIndicators({
    totalSessions: accreditedSessions.length,
    videoStarts: totalVideoStarts,
    videoCompletions: totalVideoCompletions,
    commercialInteractionsCount: totalCtaClicks + totalWhatsappClicks + totalFaqOpens + totalDreamhostClicks,
    dreamhostClicksCount: totalDreamhostClicks,
    unverifiedPurchasesCount,
    verifiedPurchasesCount,
    proPlanStatus,
    offerActivationsCount: dedupedProActivations.length
  });

  return {
    meta: {
      userId: uid,
      generatedAt: new Date().toISOString(),
      readOnly: true,
      tablesInitialized,
      sessionsTruncated,
      eventsTruncated
    },
    user: {
      id: uid,
      name: userRow.name || null,
      email: userRow.email || null,
      createdAt: toIsoOrNull(userRow.created_at)
    },
    summary: {
      hasRecordedActivity,
      totalSessions: accreditedSessions.length,
      pageViews: pageViewsCount,
      firstVisitAt,
      lastVisitAt,
      interactiveSessions: interactiveSessionSet.size,
      videoStarts: totalVideoStarts,
      videoCompletions: totalVideoCompletions,
      maxEffectiveVideoProgressPct,
      ctaClicks: totalCtaClicks,
      dreamhostClicks: totalDreamhostClicks,
      whatsappClicks: totalWhatsappClicks,
      faqOpens: totalFaqOpens,
      verifiedPurchases: verifiedPurchasesCount,
      unverifiedPurchases: unverifiedPurchasesCount,
      offerRelatedProActivations: dedupedProActivations.length,
      proPlanStatus,
      commissionsByCurrency
    },
    descriptiveIndicators,
    sessions: {
      items: paginatedSessions,
      pagination: {
        page: safeSessionsPage,
        pageSize: sessionsPageSize,
        total: sessionsTotal,
        totalPages: sessionsTotalPages
      },
      availableSessionIds: accreditedSessions.map((s) => ({
        visitSessionId: s.visit_session_id,
        firstEventAt: toIsoOrNull(s.first_event_at),
        pagePath: s.page_path || '/hosting'
      }))
    },
    videos,
    sections,
    interactions: {
      buttons: Array.from(buttonMap.values())
        .map((b) => ({
          elementKey: b.elementKey,
          placement: b.placement,
          ctaType: b.ctaType,
          totalClicks: b.totalClicks,
          sessionsCount: b.sessionSet.size,
          firstClickAt: b.firstClickAt,
          lastClickAt: b.lastClickAt
        }))
        .sort((a, b) => b.totalClicks - a.totalClicks),
      dreamhostClicks: Array.from(dreamhostClickMap.values())
        .map((d) => ({
          elementKey: d.elementKey,
          placement: d.placement,
          linkMode: d.linkMode,
          totalClicks: d.totalClicks,
          sessionsCount: d.sessionSet.size,
          firstClickAt: d.firstClickAt,
          lastClickAt: d.lastClickAt
        }))
        .sort((a, b) => b.totalClicks - a.totalClicks),
      whatsappClicks: Array.from(whatsappClickMap.values())
        .map((w) => ({
          elementKey: w.elementKey,
          placement: w.placement,
          intent: w.intent,
          totalClicks: w.totalClicks,
          sessionsCount: w.sessionSet.size,
          firstClickAt: w.firstClickAt,
          lastClickAt: w.lastClickAt
        }))
        .sort((a, b) => b.totalClicks - a.totalClicks),
      faqs: Array.from(faqMap.values())
        .map((f) => ({
          faqId: f.faqId,
          faqIndex: f.faqIndex,
          totalOpens: f.totalOpens,
          sessionsCount: f.sessionSet.size,
          firstOpenAt: f.firstOpenAt,
          lastOpenAt: f.lastOpenAt
        }))
        .sort((a, b) => b.totalOpens - a.totalOpens || (a.faqIndex || 99) - (b.faqIndex || 99))
    },
    acquisition: {
      originalAcquisition: {
        channelCode: originalAcquisitionChannel,
        channelLabel: CHANNEL_LABELS[originalAcquisitionChannel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
        isPaid: isPaidChannel(originalAcquisitionChannel),
        consentStatus: originalAttribution.consentStatus,
        utmSource: originalAttribution.utmSource,
        utmMedium: originalAttribution.utmMedium,
        utmCampaign: originalAttribution.utmCampaign,
        referrerDomain: originalAttribution.referrerDomain,
        recordedAt: toIsoOrNull(attributionRow?.created_at)
      },
      sessionOriginBreakdown: {
        authenticatedEntrySessions,
        stitchedSessions
      },
      landingChannels: Array.from(landingChannelCount.entries())
        .map(([code, sessions]) => ({
          code,
          label: CHANNEL_LABELS[code] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
          sessions
        }))
        .sort((a, b) => b.sessions - a.sessions),
      campaigns: Array.from(campaignCount.entries())
        .map(([label, sessions]) => ({ label, sessions }))
        .sort((a, b) => b.sessions - a.sessions),
      devices: Array.from(deviceCount.entries())
        .map(([code, sessions]) => ({
          code,
          label: DEVICE_LABELS[code] || code,
          sessions
        }))
        .sort((a, b) => b.sessions - a.sessions),
      entrySources: Array.from(entrySourceCount.entries())
        .map(([code, sessions]) => ({
          code,
          label: ENTRY_SOURCE_LABELS[code] || code,
          sessions
        }))
        .sort((a, b) => b.sessions - a.sessions),
      landingVersions: Array.from(landingVersionCount.entries())
        .map(([version, sessions]) => ({ version, sessions }))
        .sort((a, b) => b.sessions - a.sessions)
    },
    commerce: {
      operations: operationsFormatted,
      proActivations: proActivationsFormatted,
      commissionsByCurrency,
      subscriptions: subscriptionRows.map((sub) => ({
        id: Number(sub.id),
        planSlug: sub.plan_slug || null,
        planName: sub.plan_name || sub.plan_slug || 'Plan',
        isPro: isProPlanSlug(sub.plan_slug || sub.plan_name),
        status: sub.status || 'unknown',
        startDate: toIsoOrNull(sub.start_date || sub.created_at),
        renewalDate: toIsoOrNull(sub.renewal_date || sub.expires_at)
      }))
    },
    timeline: {
      items: paginatedTimeline,
      pagination: {
        page: safeTimelinePage,
        pageSize: timelinePageSize,
        total: timelineTotal,
        totalPages: timelineTotalPages
      },
      filtersApplied: {
        from: timelineFrom,
        to: timelineTo,
        eventType: timelineEventType,
        pagePath: timelinePagePath,
        sessionId: timelineSessionId
      }
    },
    dataQuality: {
      excludedRevokedSessionsCount,
      tablesInitialized,
      sessionsTruncated,
      eventsTruncated,
      limitations: HOSTING_BI_DATA_LIMITATIONS,
      noActivityNotice:
        'La ausencia de actividad registrada indica que no existen visitas acreditadas vinculadas a esta cuenta; el usuario pudo haber visitado /hosting de forma anónima, sin consentimiento analítico o desde otro dispositivo.'
    }
  };
};
