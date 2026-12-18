import pool from './db.js';
import {
  CHANNEL_CODES,
  CHANNEL_LABELS,
  ALLOWED_CONSENT_STATUSES,
  isPaidChannel
} from './attributionService.js';
import {
  PRO_ACTIVATION_DISCLAIMER,
  PRO_SOURCE_LABELS,
  ACTIVITY_TYPE_LABELS,
  ALLOWED_PRO_SOURCES,
  consolidateUserCommercialActivity
} from './commercialActivityService.js';
import {
  ALLOWED_CURRENCIES,
  ALLOWED_VERIFICATION_STATUSES,
  ALLOWED_COMMISSION_STATUSES,
  VERIFICATION_STATUS_LABELS,
  COMMISSION_STATUS_LABELS
} from './commercialTrackingService.js';
import { BI_API_VERSION } from './biAuthMiddleware.js';

/**
 * Fase 3 — Servicio BI de Solo Lectura (`/api/bi/v1/*`).
 *
 * Garantías estructurales:
 * 1. Exclusivamente consultas `SELECT` parametrizadas (cero mutaciones en BD).
 * 2. Cero PII: nunca selecciona ni expone correos, teléfonos, nombres, contraseñas,
 *    notas de texto libre, contenido privado del usuario ni identificadores de clic
 *    publicitario (`gclid`, `gbraid`, `wbraid`, `fbclid`).
 * 3. Honestidad analítica:
 *    - Distingue explícitamente activación PRO de venta confirmada.
 *    - Solo cuenta como `collectedRevenue` las operaciones DreamHost verificadas (`verified`)
 *      y pagadas (`paid`) con `actual_commission > 0`.
 *    - Nunca suma monedas distintas sin tipo de cambio explícito.
 *    - Excluye `user_payments` (Stripe/Hotmart) como ingreso conciliado y documenta limitaciones.
 */

export const BI_DEFAULT_PAGE = 1;
export const BI_DEFAULT_LIMIT = 50;
export const BI_MAX_LIMIT = 200;
export const BI_MAX_DATE_RANGE_DAYS = 730;
export const BI_MAX_AGGREGATION_ROWS = 50000;

export const ALLOWED_TOUCH_MODELS = new Set([
  'acquisition',
  'first_touch',
  'last_paid_touch',
  'last_touch'
]);

export const ALLOWED_PLAN_STATUSES = new Set(['all', 'free', 'pro']);

export const ALLOWED_MILESTONE_FILTERS = new Set([
  'registered',
  'survey_completed',
  'first_project',
  'first_strategy',
  'first_landing',
  'first_reel',
  'first_carousel',
  'first_article',
  'free_plan_limit_reached',
  'personalized_support_accessed',
  'pro_activated'
]);

export const BI_REVENUE_POLICY_NOTE =
  'Solo las operaciones DreamHost con purchaseVerificationStatus="verified", commissionStatus="paid" y actualCommission > 0 se contabilizan en collectedRevenue. Las comisiones pending, unverified o approved sin cobro efectivo se reportan por separado y nunca se suman como ingreso cobrado.';

export const BI_DATA_COVERAGE = Object.freeze({
  fullHistoricalMilestones: Object.freeze([
    'registered',
    'survey_completed',
    'first_project',
    'first_strategy',
    'first_landing',
    'first_reel',
    'first_carousel',
    'first_article',
    'pro_activated',
    'last_relevant_activity'
  ]),
  phase1bTrackedOnlyMilestones: Object.freeze([
    'free_plan_limit_reached',
    'personalized_support_accessed'
  ]),
  phase1aTrackedOnlyDomains: Object.freeze(['user_attribution']),
  descriptions: Object.freeze({
    fullHistorical:
      'Calculados combinando user_commercial_activity con las tablas históricas reales (users.createdsurvey_at, projects, landing_pages, project_hooks, project_carousels, articles, user_subscriptions y system_activity_logs), excluyendo contenido heredado de proyectos maestros.',
    phase1bTrackedOnly:
      'Solo existen desde el despliegue de la Fase 1B; un valor 0 en usuarios anteriores a Fase 1B puede reflejar falta de cobertura histórica y no necesariamente ausencia de actividad.',
    phase1aTrackedOnly:
      'La atribución publicitaria solo cubre usuarios capturados desde la Fase 1A; nunca se reconstruyen ni inventan atribuciones históricas desconocidas.'
  })
});

export const BI_DATA_LIMITATIONS = Object.freeze([
  {
    code: 'pro_activation_not_confirmed_sale',
    severity: 'important',
    message: PRO_ACTIVATION_DISCLAIMER
  },
  {
    code: 'dreamhost_revenue_policy',
    severity: 'important',
    message: BI_REVENUE_POLICY_NOTE
  },
  {
    code: 'multi_currency_separation',
    severity: 'important',
    message:
      'Los importes monetarios se agrupan estrictamente por moneda (USD, EUR, etc.) y nunca se suman entre monedas distintas sin un tipo de cambio oficial.'
  },
  {
    code: 'phase1b_partial_historical_coverage',
    severity: 'info',
    message:
      'Los hitos free_plan_limit_reached y personalized_support_accessed solo tienen cobertura a partir del despliegue de la Fase 1B (sin tabla histórica previa). El resto de hitos de activación sí incorpora los registros históricos genuinos existentes.'
  },
  {
    code: 'attribution_no_historical_reconstruction',
    severity: 'info',
    message:
      'Los usuarios registrados antes de la Fase 1A o sin consentimiento publicitario aparecen sin atribución (unknown); nunca se reconstruyen atribuciones históricas desconocidas.'
  },
  {
    code: 'external_ad_spend_unavailable',
    severity: 'info',
    message:
      'El gasto publicitario, el CAC y el ROAS no se calculan en esta API porque las APIs externas de Google Ads y Meta Ads no están integradas; el consumidor externo debe cruzar estas conversiones e ingresos con la inversión publicitaria.'
  },
  {
    code: 'gateway_payments_excluded',
    severity: 'info',
    message:
      'Los registros históricos de pasarelas (user_payments de Stripe/Hotmart) se excluyen deliberadamente de totales de ingresos conciliados debido a inconsistencias históricas y asignaciones manuales.'
  }
]);

const REQUIRED_BI_TABLES = Object.freeze([
  'users',
  'user_attribution',
  'user_commercial_activity',
  'user_commercial_profiles',
  'dreamhost_operations',
  'user_subscriptions'
]);

const HISTORICAL_BI_TABLES = Object.freeze([
  'projects',
  'landing_pages',
  'project_hooks',
  'project_carousels',
  'articles',
  'system_activity_logs'
]);

const VALID_CHANNEL_SET = new Set(Object.values(CHANNEL_CODES));
const VALID_CONSENT_SET = new Set(ALLOWED_CONSENT_STATUSES);

export class BiValidationError extends Error {
  constructor(message, code = 'BI_INVALID_PARAMETER', statusCode = 400) {
    super(message);
    this.name = 'BiValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const round2 = (num) => Math.round((Number(num) || 0) * 100) / 100;

const safePct = (part, total) => {
  if (!total || total <= 0) return 0;
  return round2((part / total) * 100);
};

const toValidDate = (val) => {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
};

const toIsoOrNull = (val) => {
  const d = toValidDate(val);
  return d ? d.toISOString() : null;
};

const toDateOnlyOrNull = (val) => {
  if (!val) return null;
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    return val.trim();
  }
  const d = toValidDate(val);
  return d ? d.toISOString().slice(0, 10) : null;
};

const parseStrictDateParam = (raw, paramName) => {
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

const parseDateWindow = (query = {}) => {
  const from = parseStrictDateParam(query.from, 'from');
  const to = parseStrictDateParam(query.to, 'to');
  if (from && to) {
    const fromMs = Date.parse(`${from}T00:00:00.000Z`);
    const toMs = Date.parse(`${to}T00:00:00.000Z`);
    if (fromMs > toMs) {
      throw new BiValidationError(
        'El parámetro "from" no puede ser posterior a "to".',
        'BI_INVALID_DATE_RANGE'
      );
    }
    const diffDays = Math.floor((toMs - fromMs) / 86400000);
    if (diffDays > BI_MAX_DATE_RANGE_DAYS) {
      throw new BiValidationError(
        `El rango de fechas no puede superar ${BI_MAX_DATE_RANGE_DAYS} días.`,
        'BI_DATE_RANGE_TOO_WIDE'
      );
    }
  }
  return {
    from,
    to,
    fromSql: from ? `${from} 00:00:00` : null,
    toSql: to ? `${to} 23:59:59` : null
  };
};

const parseBooleanParam = (raw, paramName, defaultVal = null) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultVal;
  const norm = String(raw).trim().toLowerCase();
  if (norm === 'true' || norm === '1') return true;
  if (norm === 'false' || norm === '0') return false;
  throw new BiValidationError(
    `El parámetro "${paramName}" debe ser true o false.`,
    'BI_INVALID_BOOLEAN'
  );
};

const parseEnumParam = (raw, allowedSet, paramName, defaultVal = null, transform = 'lower') => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultVal;
  const trimmed = String(raw).trim();
  const normalized = transform === 'upper' ? trimmed.toUpperCase() : trimmed.toLowerCase();
  if (!allowedSet.has(normalized)) {
    throw new BiValidationError(
      `Valor inválido para "${paramName}". Valores permitidos: ${Array.from(allowedSet).join(', ')}.`,
      'BI_INVALID_ENUM'
    );
  }
  return normalized;
};

const parseCampaignParam = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const trimmed = String(raw).trim();
  if (trimmed.length > 150) {
    throw new BiValidationError(
      'El parámetro "campaign" no puede superar 150 caracteres.',
      'BI_INVALID_CAMPAIGN'
    );
  }
  return trimmed;
};

const parsePagination = (query = {}) => {
  let page = BI_DEFAULT_PAGE;
  if (query.page !== undefined && query.page !== null && String(query.page).trim() !== '') {
    const parsedPage = Number(query.page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1 || parsedPage > 100000) {
      throw new BiValidationError(
        'El parámetro "page" debe ser un entero positivo.',
        'BI_INVALID_PAGINATION'
      );
    }
    page = parsedPage;
  }

  let limit = BI_DEFAULT_LIMIT;
  let limitCapped = false;
  if (query.limit !== undefined && query.limit !== null && String(query.limit).trim() !== '') {
    const parsedLimit = Number(query.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      throw new BiValidationError(
        `El parámetro "limit" debe ser un entero entre 1 y ${BI_MAX_LIMIT}.`,
        'BI_INVALID_PAGINATION'
      );
    }
    if (parsedLimit > BI_MAX_LIMIT) {
      limit = BI_MAX_LIMIT;
      limitCapped = true;
    } else {
      limit = parsedLimit;
    }
  }

  return {
    page,
    limit,
    offset: (page - 1) * limit,
    maxLimit: BI_MAX_LIMIT,
    limitCapped
  };
};

const parseOptionalPositiveInt = (raw, paramName) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new BiValidationError(
      `El parámetro "${paramName}" debe ser un entero positivo.`,
      'BI_INVALID_INTEGER'
    );
  }
  return n;
};

/**
 * Protege contra exposición accidental de correos o números telefónicos en whatsapp_external_id.
 */
const sanitizeWhatsappIdForBi = (raw) => {
  if (raw === null || raw === undefined) return { value: null, redacted: false };
  const str = String(raw).trim();
  if (!str) return { value: null, redacted: false };
  if (str.includes('@')) return { value: null, redacted: true };
  const digitsOnly = str.replace(/[\s().+-]/g, '');
  // Si parece un teléfono internacional/local de >= 10 dígitos o contiene prefijo '+'
  if (str.startsWith('+') || (/^\d+$/.test(digitsOnly) && digitsOnly.length >= 10)) {
    return { value: null, redacted: true };
  }
  return { value: str, redacted: false };
};

const sanitizeExternalTxForBi = (raw) => {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str || str.includes('@')) return null;
  return str;
};

const safeBiQueryRows = async (dbPool, sql, params = [], { optional = false } = {}) => {
  try {
    const [rows] = await dbPool.query(sql, params);
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    if (optional && (err?.code === 'ER_BAD_FIELD_ERROR' || err?.errno === 1054)) {
      return [];
    }
    throw err;
  }
};

const buildTouchObject = (row, prefix) => {
  const channel = row[`${prefix}_touch_channel`] || null;
  const utmSource = row[`${prefix}_utm_source`] || null;
  const utmMedium = row[`${prefix}_utm_medium`] || null;
  const utmCampaign = row[`${prefix}_utm_campaign`] || null;
  const utmContent = row[`${prefix}_utm_content`] || null;
  const utmTerm = row[`${prefix}_utm_term`] || null;
  const utmId = row[`${prefix}_utm_id`] || null;
  const campaignId = row[`${prefix}_campaign_id`] || null;
  const adgroupId = row[`${prefix}_adgroup_id`] || null;
  const adId = row[`${prefix}_ad_id`] || null;
  const landingPage = row[`${prefix}_landing_page`] || null;
  const referrerDomain = row[`${prefix}_referrer_domain`] || null;
  const visitAt = toIsoOrNull(row[`${prefix}_visit_at`]);

  const hasAny = Boolean(
    channel ||
      utmSource ||
      utmMedium ||
      utmCampaign ||
      utmContent ||
      utmTerm ||
      utmId ||
      campaignId ||
      adgroupId ||
      adId ||
      landingPage ||
      referrerDomain ||
      visitAt
  );

  if (!hasAny) return null;

  const resolvedChannel = channel || CHANNEL_CODES.UNKNOWN;
  return {
    channel: resolvedChannel,
    channelLabel: CHANNEL_LABELS[resolvedChannel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
    isPaid: isPaidChannel(resolvedChannel),
    utmSource,
    utmMedium,
    utmCampaign,
    utmContent,
    utmTerm,
    utmId,
    campaignId,
    adgroupId,
    adId,
    landingPage,
    referrerDomain,
    visitAt
  };
};

const selectTouchByModel = (attribution, touchModel = 'acquisition') => {
  if (!attribution) return null;
  if (touchModel === 'first_touch') return attribution.firstTouch;
  if (touchModel === 'last_paid_touch') return attribution.lastPaidTouch;
  if (touchModel === 'last_touch') return attribution.lastTouch;
  // Modelo 'acquisition': prioriza lastPaidTouch (contacto publicitario), luego firstTouch, luego lastTouch
  return attribution.lastPaidTouch || attribution.firstTouch || attribution.lastTouch || null;
};

const resolveChannelByModel = (row, touchModel = 'acquisition') => {
  if (touchModel === 'first_touch') {
    return row.first_touch_channel || CHANNEL_CODES.UNKNOWN;
  }
  if (touchModel === 'last_paid_touch') {
    return row.last_paid_touch_channel || CHANNEL_CODES.UNKNOWN;
  }
  if (touchModel === 'last_touch') {
    return row.last_touch_channel || CHANNEL_CODES.UNKNOWN;
  }
  return row.acquisition_channel || CHANNEL_CODES.UNKNOWN;
};

/**
 * Calcula diferencia en horas entre dos fechas ISO/Date (>= 0).
 */
export const computeElapsedHours = (startVal, endVal) => {
  const start = toValidDate(startVal);
  const end = toValidDate(endVal);
  if (!start || !end) return null;
  const diffMs = end.getTime() - start.getTime();
  if (diffMs < 0) return null;
  return round2(diffMs / 3600000);
};

/**
 * Calcula diferencia en días calendario UTC entre fecha de registro (DATETIME)
 * y fecha de compra reportada en DreamHost (DATE `YYYY-MM-DD`).
 */
export const computeElapsedCalendarDays = (registeredVal, purchaseDateOnly) => {
  const regDateOnly = toDateOnlyOrNull(registeredVal);
  const buyDateOnly = toDateOnlyOrNull(purchaseDateOnly);
  if (!regDateOnly || !buyDateOnly) return null;
  const regMs = Date.parse(`${regDateOnly}T00:00:00.000Z`);
  const buyMs = Date.parse(`${buyDateOnly}T00:00:00.000Z`);
  if (Number.isNaN(regMs) || Number.isNaN(buyMs) || buyMs < regMs) return null;
  return Math.round((buyMs - regMs) / 86400000);
};

export const computeTimingStats = (values = [], unit = 'hours') => {
  const clean = values
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);

  if (clean.length === 0) {
    return unit === 'days'
      ? {
          sampleSize: 0,
          averageDays: null,
          medianDays: null,
          minDays: null,
          maxDays: null
        }
      : {
          sampleSize: 0,
          averageHours: null,
          averageDays: null,
          medianHours: null,
          medianDays: null,
          minHours: null,
          maxHours: null
        };
  }

  const sum = clean.reduce((acc, v) => acc + v, 0);
  const avg = round2(sum / clean.length);
  const mid = Math.floor(clean.length / 2);
  const median =
    clean.length % 2 === 0
      ? round2((clean[mid - 1] + clean[mid]) / 2)
      : round2(clean[mid]);

  if (unit === 'days') {
    return {
      sampleSize: clean.length,
      averageDays: avg,
      medianDays: median,
      minDays: round2(clean[0]),
      maxDays: round2(clean[clean.length - 1])
    };
  }

  return {
    sampleSize: clean.length,
    averageHours: avg,
    averageDays: round2(avg / 24),
    medianHours: median,
    medianDays: round2(median / 24),
    minHours: round2(clean[0]),
    maxHours: round2(clean[clean.length - 1])
  };
};

/**
 * Regla financiera estricta para operaciones DreamHost:
 * - Solo cuenta como `collectedRevenue` cuando `purchaseVerificationStatus === 'verified'`
 *   AND `commissionStatus === 'paid'` AND `actualCommission > 0`.
 * - Jamás mezcla monedas entre sí.
 */
export const isDreamhostOperationCollected = (op) => {
  const act = Number(op?.actualCommission ?? op?.actual_commission ?? 0);
  const ver = op?.purchaseVerificationStatus ?? op?.purchase_verification_status;
  const comm = op?.commissionStatus ?? op?.commission_status;
  return ver === 'verified' && comm === 'paid' && Number.isFinite(act) && act > 0;
};

export const aggregateDreamhostFinancialsByCurrency = (operations = []) => {
  const buckets = new Map();
  const getBucket = (curr) => {
    const code = (curr || 'USD').toUpperCase();
    if (!buckets.has(code)) {
      buckets.set(code, {
        currency: code,
        collectedRevenue: 0,
        collectedOperationsCount: 0,
        approvedPendingPayout: 0,
        approvedPendingPayoutCount: 0,
        pendingEstimated: 0,
        pendingEstimatedCount: 0,
        cancelledEstimated: 0,
        cancelledCount: 0
      });
    }
    return buckets.get(code);
  };

  for (const op of operations) {
    const bucket = getBucket(op.currency);
    const ver = op.purchaseVerificationStatus ?? op.purchase_verification_status ?? 'unverified';
    const comm = op.commissionStatus ?? op.commission_status ?? 'pending';
    const est = Math.max(0, Number(op.estimatedCommission ?? op.estimated_commission ?? 0) || 0);
    const rawAct = op.actualCommission ?? op.actual_commission;
    const act =
      rawAct !== null && rawAct !== undefined && Number.isFinite(Number(rawAct))
        ? Math.max(0, Number(rawAct))
        : null;

    if (ver === 'verified' && comm === 'paid') {
      const collected = act !== null && act > 0 ? act : 0;
      bucket.collectedRevenue = round2(bucket.collectedRevenue + collected);
      if (collected > 0) bucket.collectedOperationsCount += 1;
    } else if (ver === 'verified' && comm === 'approved') {
      const approvedAmt = act !== null ? act : est;
      bucket.approvedPendingPayout = round2(bucket.approvedPendingPayout + approvedAmt);
      bucket.approvedPendingPayoutCount += 1;
    } else if (comm === 'cancelled' || ver === 'rejected') {
      bucket.cancelledEstimated = round2(bucket.cancelledEstimated + est);
      bucket.cancelledCount += 1;
    } else {
      bucket.pendingEstimated = round2(bucket.pendingEstimated + est);
      bucket.pendingEstimatedCount += 1;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.currency.localeCompare(b.currency));
};

// ============================================================================
// SQL BUILDERS (100% READ-ONLY SELECT + PARAMETERIZED WHERE)
// ============================================================================

const USER_BASE_SELECT_COLUMNS = `
  u.id AS user_id,
  u.role AS user_role,
  u.is_active,
  u.plan_limits,
  u.subscription_status,
  u.created_at AS user_created_at,
  u.last_login_at,
  u.createdsurvey_at,

  ua.user_id AS has_attribution_row,
  ua.acquisition_channel,
  ua.first_touch_channel,
  ua.last_touch_channel,
  ua.last_paid_touch_channel,
  ua.consent_status,
  ua.consent_updated_at,
  ua.consent_policy_version,
  ua.revoked_at,
  ua.first_utm_source,
  ua.first_utm_medium,
  ua.first_utm_campaign,
  ua.first_utm_content,
  ua.first_utm_term,
  ua.first_utm_id,
  ua.first_campaign_id,
  ua.first_adgroup_id,
  ua.first_ad_id,
  ua.first_landing_page,
  ua.first_referrer_domain,
  ua.first_visit_at,
  ua.last_utm_source,
  ua.last_utm_medium,
  ua.last_utm_campaign,
  ua.last_utm_content,
  ua.last_utm_term,
  ua.last_utm_id,
  ua.last_campaign_id,
  ua.last_adgroup_id,
  ua.last_ad_id,
  ua.last_landing_page,
  ua.last_referrer_domain,
  ua.last_visit_at,
  ua.last_paid_utm_source,
  ua.last_paid_utm_medium,
  ua.last_paid_utm_campaign,
  ua.last_paid_utm_content,
  ua.last_paid_utm_term,
  ua.last_paid_utm_id,
  ua.last_paid_campaign_id,
  ua.last_paid_adgroup_id,
  ua.last_paid_ad_id,
  ua.last_paid_landing_page,
  ua.last_paid_referrer_domain,
  ua.last_paid_visit_at,

  uca.user_id AS has_uca_row,
  uca.registered_at AS uca_registered_at,
  uca.survey_completed_at,
  uca.first_project_at,
  uca.first_project_mode,
  uca.first_strategy_configured_at,
  uca.first_strategy_source,
  uca.first_landing_created_at,
  uca.first_reel_generated_at,
  uca.first_carousel_generated_at,
  uca.first_article_generated_at,
  uca.free_plan_limit_reached_at,
  uca.free_plan_limit_resource,
  uca.free_plan_limit_hits,
  uca.free_plan_limit_last_at,
  uca.personalized_support_accessed_at,
  uca.personalized_support_channel,
  uca.personalized_support_hits,
  uca.personalized_support_last_at,
  uca.pro_activated_at,
  uca.pro_activation_source,
  uca.pro_plan_slug,
  uca.last_relevant_activity_at,
  uca.last_relevant_activity_type,

  ucp.whatsapp_external_id,
  ucp.whatsapp_linked_at,
  ucp.dreamhost_referral_code,
  ucp.dreamhost_referral_created_at
`;

const USER_BASE_FROM_JOINS = `
  FROM users u
  LEFT JOIN user_attribution ua ON ua.user_id = u.id
  LEFT JOIN user_commercial_activity uca ON uca.user_id = u.id
  LEFT JOIN user_commercial_profiles ucp ON ucp.user_id = u.id
`;

const buildChannelWhereClause = (channel, touchModel, params) => {
  if (!channel) return null;
  const colMap = {
    acquisition: "COALESCE(ua.acquisition_channel, 'unknown')",
    first_touch: "COALESCE(ua.first_touch_channel, 'unknown')",
    last_paid_touch: "COALESCE(ua.last_paid_touch_channel, 'unknown')",
    last_touch: "COALESCE(ua.last_touch_channel, 'unknown')"
  };
  const expr = colMap[touchModel] || colMap.acquisition;
  params.push(channel);
  return `${expr} = ?`;
};

const buildCampaignWhereClause = (campaign, touchModel, params) => {
  if (!campaign) return null;
  const likeVal = `%${campaign}%`;
  if (touchModel === 'first_touch') {
    params.push(likeVal, campaign);
    return '(ua.first_utm_campaign LIKE ? OR ua.first_campaign_id = ?)';
  }
  if (touchModel === 'last_paid_touch') {
    params.push(likeVal, campaign);
    return '(ua.last_paid_utm_campaign LIKE ? OR ua.last_paid_campaign_id = ?)';
  }
  if (touchModel === 'last_touch') {
    params.push(likeVal, campaign);
    return '(ua.last_utm_campaign LIKE ? OR ua.last_campaign_id = ?)';
  }
  params.push(likeVal, campaign, likeVal, campaign, likeVal, campaign);
  return `(
    ua.last_paid_utm_campaign LIKE ? OR ua.last_paid_campaign_id = ?
    OR ua.first_utm_campaign LIKE ? OR ua.first_campaign_id = ?
    OR ua.last_utm_campaign LIKE ? OR ua.last_campaign_id = ?
  )`;
};

const buildUserWhereClause = ({
  dateWindow,
  channel,
  campaign,
  touchModel,
  consentStatus,
  proSource,
  includeAdmins,
  hasDreamhostOperation
}) => {
  const conditions = [];
  const params = [];

  if (!includeAdmins) {
    conditions.push("LOWER(COALESCE(u.role, 'user')) <> 'admin'");
  }
  if (dateWindow?.fromSql) {
    conditions.push('u.created_at >= ?');
    params.push(dateWindow.fromSql);
  }
  if (dateWindow?.toSql) {
    conditions.push('u.created_at <= ?');
    params.push(dateWindow.toSql);
  }
  const channelClause = buildChannelWhereClause(channel, touchModel, params);
  if (channelClause) conditions.push(channelClause);

  const campaignClause = buildCampaignWhereClause(campaign, touchModel, params);
  if (campaignClause) conditions.push(campaignClause);

  if (consentStatus) {
    conditions.push("COALESCE(ua.consent_status, 'unknown') = ?");
    params.push(consentStatus);
  }
  if (hasDreamhostOperation === true) {
    conditions.push('EXISTS (SELECT 1 FROM dreamhost_operations dh_ex WHERE dh_ex.user_id = u.id)');
  } else if (hasDreamhostOperation === false) {
    conditions.push('NOT EXISTS (SELECT 1 FROM dreamhost_operations dh_ex WHERE dh_ex.user_id = u.id)');
  }

  return {
    whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params
  };
};

/**
 * Carga por lotes (en bloques de 1000 user_id, evitando N+1) las tablas históricas genuinas
 * con las mismas reglas exactas de `commercialActivityService.js`, exclusivamente solo lectura
 * y sin seleccionar PII ni contenido privado del usuario.
 */
const fetchHistoricalCommercialInputs = async (dbPool, userIds = []) => {
  const emptyMap = () => ({
    projectsByUser: new Map(),
    landingsByUser: new Map(),
    reelsByUser: new Map(),
    carouselsByUser: new Map(),
    articlesByUser: new Map(),
    subsByUser: new Map(),
    logsByUser: new Map()
  });

  const result = emptyMap();
  if (!Array.isArray(userIds) || userIds.length === 0) return result;

  const chunkSize = 1000;
  for (let i = 0; i < userIds.length; i += chunkSize) {
    const chunk = userIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');

    const [
      projectsRows,
      landingsRows,
      reelsRows,
      carouselsRows,
      articlesRows,
      subsRows,
      logsRows
    ] = await Promise.all([
      safeBiQueryRows(
        dbPool,
        `SELECT p.user_id, p.id, p.master_parent_id, p.created_at, p.updated_at,
                (p.strategy_json IS NOT NULL) AS has_strategy,
                CASE
                  WHEN p.master_parent_id IS NULL THEN 1
                  WHEN m.strategy_json IS NULL THEN 1
                  WHEN COALESCE(p.strategy_json, '') <> COALESCE(m.strategy_json, '') THEN 1
                  ELSE 0
                END AS strategy_differs_from_master
         FROM projects p
         LEFT JOIN projects m ON p.master_parent_id = m.id
         WHERE p.user_id IN (${placeholders}) AND COALESCE(p.is_master, 0) = 0
         ORDER BY p.user_id ASC, p.created_at ASC`,
        chunk,
        { optional: true }
      ),
      safeBiQueryRows(
        dbPool,
        `SELECT user_id,
                MIN(created_at) AS first_at,
                MAX(created_at) AS last_at,
                COUNT(*) AS total
         FROM landing_pages
         WHERE user_id IN (${placeholders})
         GROUP BY user_id`,
        chunk,
        { optional: true }
      ),
      safeBiQueryRows(
        dbPool,
        `SELECT p.user_id,
                MIN(h.created_at) AS first_at,
                MAX(h.created_at) AS last_at,
                COUNT(*) AS total
         FROM project_hooks h
         JOIN projects p ON h.project_id = p.id
         WHERE p.user_id IN (${placeholders})
           AND COALESCE(p.is_master, 0) = 0
           AND h.is_generated = 1
         GROUP BY p.user_id`,
        chunk,
        { optional: true }
      ),
      safeBiQueryRows(
        dbPool,
        `SELECT p.user_id,
                MIN(c.created_at) AS first_at,
                MAX(c.created_at) AS last_at,
                COUNT(*) AS total
         FROM project_carousels c
         JOIN projects p ON c.project_id = p.id
         WHERE p.user_id IN (${placeholders})
           AND COALESCE(p.is_master, 0) = 0
           AND c.is_generated = 1
         GROUP BY p.user_id`,
        chunk,
        { optional: true }
      ),
      safeBiQueryRows(
        dbPool,
        `SELECT a.user_id,
                MIN(COALESCE(a.published_at, a.created_at)) AS first_at,
                MAX(COALESCE(a.published_at, a.created_at)) AS last_at,
                COUNT(*) AS total
         FROM articles a
         LEFT JOIN projects p ON a.project_id = p.id
         WHERE a.user_id IN (${placeholders})
           AND a.is_generated = 1
           AND (p.id IS NULL OR COALESCE(p.is_master, 0) = 0)
         GROUP BY a.user_id`,
        chunk,
        { optional: true }
      ),
      (async () => {
        try {
          const [rows] = await dbPool.query(
            `SELECT id, user_id, plan_slug, plan_name, periodicity, status,
                    start_date, renewal_date, expires_at, created_at,
                    (hotmart_purchase_id IS NOT NULL AND hotmart_purchase_id <> '') AS has_hotmart_purchase_id,
                    tracking_parameters
             FROM user_subscriptions
             WHERE user_id IN (${placeholders})
             ORDER BY user_id ASC, COALESCE(start_date, created_at) ASC`,
            chunk
          );
          return Array.isArray(rows) ? rows : [];
        } catch (err) {
          if (err?.code === 'ER_NO_SUCH_TABLE') return [];
          if (err?.code === 'ER_BAD_FIELD_ERROR' || err?.errno === 1054) {
            return safeBiQueryRows(
              dbPool,
              `SELECT id, user_id, plan_slug, status, created_at,
                      (hotmart_purchase_id IS NOT NULL AND hotmart_purchase_id <> '') AS has_hotmart_purchase_id
               FROM user_subscriptions
               WHERE user_id IN (${placeholders})
               ORDER BY user_id ASC, created_at ASC`,
              chunk,
              { optional: true }
            );
          }
          throw err;
        }
      })(),
      safeBiQueryRows(
        dbPool,
        `SELECT user_id, action_type, entity_id, details, created_at
         FROM system_activity_logs
         WHERE user_id IN (${placeholders})
           AND action_type IN (
             'UNLOCK_MASTER_STRATEGY_GEN',
             'UNLOCK_MASTER_STRATEGY_FALLBACK',
             'PURCHASE_PLAN',
             'PURCHASE_PLAN_HOTMART',
             'ADMIN_ASSIGN_PLAN'
           )
         ORDER BY user_id ASC, created_at ASC`,
        chunk,
        { optional: true }
      )
    ]);

    for (const row of projectsRows) {
      const uid = Number(row.user_id);
      if (!result.projectsByUser.has(uid)) result.projectsByUser.set(uid, []);
      result.projectsByUser.get(uid).push(row);
    }
    for (const row of landingsRows) {
      result.landingsByUser.set(Number(row.user_id), row);
    }
    for (const row of reelsRows) {
      result.reelsByUser.set(Number(row.user_id), row);
    }
    for (const row of carouselsRows) {
      result.carouselsByUser.set(Number(row.user_id), row);
    }
    for (const row of articlesRows) {
      result.articlesByUser.set(Number(row.user_id), row);
    }
    for (const row of subsRows) {
      const uid = Number(row.user_id);
      if (!result.subsByUser.has(uid)) result.subsByUser.set(uid, []);
      result.subsByUser.get(uid).push(row);
    }
    for (const row of logsRows) {
      const uid = Number(row.user_id);
      if (!result.logsByUser.has(uid)) result.logsByUser.set(uid, []);
      result.logsByUser.get(uid).push(row);
    }
  }

  return result;
};

const mapUserRowToBiRecord = (
  row,
  dreamhostOps = [],
  historicalInputs = null,
  now = new Date()
) => {
  const uid = Number(row.user_id);
  const userRowForConsolidation = {
    id: uid,
    created_at: row.user_created_at,
    last_login_at: row.last_login_at,
    createdsurvey_at: row.createdsurvey_at,
    subscription_status: row.subscription_status,
    plan_limits: row.plan_limits
  };
  const storedForConsolidation = row.has_uca_row ||
    row.uca_registered_at ||
    row.survey_completed_at ||
    row.first_project_at ||
    row.first_strategy_configured_at ||
    row.first_landing_created_at ||
    row.first_reel_generated_at ||
    row.first_carousel_generated_at ||
    row.first_article_generated_at ||
    row.free_plan_limit_reached_at ||
    row.personalized_support_accessed_at ||
    row.pro_activated_at ||
    row.last_relevant_activity_at
    ? {
        registered_at: row.uca_registered_at,
        survey_completed_at: row.survey_completed_at,
        first_project_at: row.first_project_at,
        first_project_mode: row.first_project_mode,
        first_strategy_configured_at: row.first_strategy_configured_at,
        first_strategy_source: row.first_strategy_source,
        first_landing_created_at: row.first_landing_created_at,
        first_reel_generated_at: row.first_reel_generated_at,
        first_carousel_generated_at: row.first_carousel_generated_at,
        first_article_generated_at: row.first_article_generated_at,
        free_plan_limit_reached_at: row.free_plan_limit_reached_at,
        free_plan_limit_resource: row.free_plan_limit_resource,
        free_plan_limit_hits: row.free_plan_limit_hits,
        free_plan_limit_last_at: row.free_plan_limit_last_at,
        personalized_support_accessed_at: row.personalized_support_accessed_at,
        personalized_support_channel: row.personalized_support_channel,
        personalized_support_hits: row.personalized_support_hits,
        personalized_support_last_at: row.personalized_support_last_at,
        pro_activated_at: row.pro_activated_at,
        pro_activation_source: row.pro_activation_source,
        pro_plan_slug: row.pro_plan_slug,
        last_relevant_activity_at: row.last_relevant_activity_at,
        last_relevant_activity_type: row.last_relevant_activity_type
      }
    : null;

  const consolidated = consolidateUserCommercialActivity({
    userRow: userRowForConsolidation,
    stored: storedForConsolidation,
    projectsRows: historicalInputs?.projectsByUser?.get(uid) || [],
    landingAgg: historicalInputs?.landingsByUser?.get(uid) || { first_at: null, last_at: null, total: 0 },
    reelAgg: historicalInputs?.reelsByUser?.get(uid) || { first_at: null, last_at: null, total: 0 },
    carouselAgg: historicalInputs?.carouselsByUser?.get(uid) || { first_at: null, last_at: null, total: 0 },
    articleAgg: historicalInputs?.articlesByUser?.get(uid) || { first_at: null, last_at: null, total: 0 },
    subsRows: historicalInputs?.subsByUser?.get(uid) || [],
    logsRows: historicalInputs?.logsByUser?.get(uid) || [],
    now
  });

  const registeredAt = toIsoOrNull(consolidated.registeredAt);
  const proActivatedAtIso = toIsoOrNull(consolidated.proActivatedAt);
  const acquisitionChannel = row.acquisition_channel || CHANNEL_CODES.UNKNOWN;

  const attribution = {
    hasAttributionRecord: Boolean(row.has_attribution_row),
    acquisitionChannel,
    acquisitionChannelLabel:
      CHANNEL_LABELS[acquisitionChannel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
    isPaidAcquisition: isPaidChannel(acquisitionChannel),
    consentStatus: row.consent_status || 'unknown',
    consentUpdatedAt: toIsoOrNull(row.consent_updated_at),
    consentPolicyVersion: row.consent_policy_version || null,
    revokedAt: toIsoOrNull(row.revoked_at),
    firstTouch: buildTouchObject(row, 'first'),
    lastPaidTouch: buildTouchObject(row, 'last_paid'),
    lastTouch: buildTouchObject(row, 'last')
  };

  const latestType = consolidated.latestActivity?.type || null;
  const commercialActivity = {
    registeredAt,
    surveyCompletedAt: toIsoOrNull(consolidated.surveyCompletedAt),
    firstProjectAt: toIsoOrNull(consolidated.firstProjectAt),
    firstProjectMode: consolidated.firstProjectMode,
    firstStrategyConfiguredAt: toIsoOrNull(consolidated.firstStrategyAt),
    firstStrategySource: consolidated.firstStrategySource,
    firstLandingCreatedAt: toIsoOrNull(consolidated.firstLandingAt),
    firstReelGeneratedAt: toIsoOrNull(consolidated.firstReelAt),
    firstCarouselGeneratedAt: toIsoOrNull(consolidated.firstCarouselAt),
    firstArticleGeneratedAt: toIsoOrNull(consolidated.firstArticleAt),
    freePlanLimitReachedAt: toIsoOrNull(consolidated.freeLimitAt),
    freePlanLimitResource: consolidated.freeLimitResource,
    freePlanLimitHits: consolidated.freeLimitHits,
    freePlanLimitLastAt: toIsoOrNull(consolidated.freeLimitLastAt),
    personalizedSupportAccessedAt: toIsoOrNull(consolidated.supportAt),
    personalizedSupportChannel: consolidated.supportChannel,
    personalizedSupportHits: consolidated.supportHits,
    personalizedSupportLastAt: toIsoOrNull(consolidated.supportLastAt),
    proActivatedAt: proActivatedAtIso,
    proActivationSource: consolidated.proSource,
    proPlanSlug: consolidated.proPlanSlug,
    counts: {
      projects: consolidated.counts.projects,
      landings: consolidated.counts.landings,
      generatedReels: consolidated.counts.generatedReels,
      generatedCarousels: consolidated.counts.generatedCarousels,
      generatedArticles: consolidated.counts.generatedArticles
    },
    lastRelevantActivityAt: consolidated.latestActivity
      ? consolidated.latestActivity.date.toISOString()
      : null,
    lastRelevantActivityType: latestType,
    lastRelevantActivityLabel: latestType
      ? ACTIVITY_TYPE_LABELS[latestType] || latestType
      : null,
    hasDedicatedTrackingRecord: Boolean(storedForConsolidation)
  };

  const waSafe = sanitizeWhatsappIdForBi(row.whatsapp_external_id);
  const commercialProfile = {
    hasWhatsappExternalId: Boolean(row.whatsapp_external_id),
    whatsappExternalId: waSafe.value,
    whatsappLinkedAt: toIsoOrNull(row.whatsapp_linked_at),
    hasDreamhostReferralCode: Boolean(row.dreamhost_referral_code),
    dreamhostReferralCode: row.dreamhost_referral_code || null,
    dreamhostReferralCreatedAt: toIsoOrNull(row.dreamhost_referral_created_at)
  };

  const verifiedOps = dreamhostOps.filter(
    (op) => op.purchaseVerificationStatus === 'verified'
  );
  const paidOps = dreamhostOps.filter((op) => isDreamhostOperationCollected(op));

  const firstVerifiedDate = verifiedOps
    .map((op) => op.reportedPurchaseDate || toDateOnlyOrNull(op.createdAt))
    .filter(Boolean)
    .sort()[0] || null;

  const firstPaidAt = paidOps
    .map((op) => op.paidAt)
    .filter(Boolean)
    .sort()[0] || null;

  const hoursToProActivation = computeElapsedHours(registeredAt, proActivatedAtIso);
  const daysToFirstVerifiedDreamhost = computeElapsedCalendarDays(
    registeredAt,
    firstVerifiedDate
  );
  const hoursToFirstPaidDreamhost = computeElapsedHours(registeredAt, firstPaidAt);

  return {
    userId: uid,
    registeredAt,
    lastLoginAt: toIsoOrNull(row.last_login_at),
    isActive: row.is_active === undefined ? true : Boolean(row.is_active),
    planTier: consolidated.isActivePro ? 'pro' : 'free',
    isActivePro: consolidated.isActivePro,
    proActivation: {
      hasProActivation: consolidated.hasProActivation,
      activatedAt: proActivatedAtIso,
      source: consolidated.proSource,
      sourceLabel: consolidated.proSource
        ? PRO_SOURCE_LABELS[consolidated.proSource] || PRO_SOURCE_LABELS.other_or_legacy
        : null,
      planSlug: consolidated.proPlanSlug,
      activeExpiresAt: toIsoOrNull(consolidated.activeProExpiresAt),
      activeStatus: consolidated.activeProStatus,
      isConfirmedSale: false
    },
    attribution,
    commercialActivity,
    commercialProfile,
    dreamhostSummary: {
      totalOperations: dreamhostOps.length,
      verifiedPurchases: verifiedOps.length,
      paidOperations: paidOps.length,
      financialsByCurrency: aggregateDreamhostFinancialsByCurrency(dreamhostOps)
    },
    conversionTiming: {
      hoursToProActivation,
      daysToProActivation: hoursToProActivation !== null ? round2(hoursToProActivation / 24) : null,
      daysToFirstVerifiedDreamhost,
      hoursToFirstPaidDreamhost,
      daysToFirstPaidDreamhost:
        hoursToFirstPaidDreamhost !== null ? round2(hoursToFirstPaidDreamhost / 24) : null
    }
  };
};

const formatDreamhostOpForBi = (row) => {
  const ver = row.purchase_verification_status || 'unverified';
  const comm = row.commission_status || 'pending';
  const est =
    row.estimated_commission !== null && row.estimated_commission !== undefined
      ? round2(Number(row.estimated_commission))
      : null;
  const act =
    row.actual_commission !== null && row.actual_commission !== undefined
      ? round2(Number(row.actual_commission))
      : null;
  const countedAsCollected = isDreamhostOperationCollected({
    purchaseVerificationStatus: ver,
    commissionStatus: comm,
    actualCommission: act
  });

  const registeredAt = toIsoOrNull(row.user_created_at);
  const reportedPurchaseDate = toDateOnlyOrNull(row.reported_purchase_date);
  const approvedAt = toIsoOrNull(row.approved_at);
  const paidAt = toIsoOrNull(row.paid_at);

  const acqChannel = row.acquisition_channel || CHANNEL_CODES.UNKNOWN;
  const firstChannel = row.first_touch_channel || CHANNEL_CODES.UNKNOWN;
  const lastPaidChannel = row.last_paid_touch_channel || null;
  const lastChannel = row.last_touch_channel || CHANNEL_CODES.UNKNOWN;

  const effectiveCampaign =
    row.last_paid_utm_campaign ||
    row.first_utm_campaign ||
    row.last_utm_campaign ||
    null;
  const effectiveCampaignId =
    row.last_paid_campaign_id ||
    row.first_campaign_id ||
    row.last_campaign_id ||
    null;
  const effectiveAdgroupId =
    row.last_paid_adgroup_id ||
    row.first_adgroup_id ||
    row.last_adgroup_id ||
    null;
  const effectiveAdId =
    row.last_paid_ad_id ||
    row.first_ad_id ||
    row.last_ad_id ||
    null;

  return {
    operationId: Number(row.id),
    userId: Number(row.user_id),
    referralCode: row.referral_code || null,
    externalTransactionId: sanitizeExternalTxForBi(row.external_transaction_id),
    reportedPurchaseDate,
    estimatedCommission: est,
    actualCommission: act,
    currency: (row.currency || 'USD').toUpperCase(),
    purchaseVerificationStatus: ver,
    purchaseVerificationLabel:
      VERIFICATION_STATUS_LABELS[ver] || VERIFICATION_STATUS_LABELS.unverified,
    commissionStatus: comm,
    commissionStatusLabel:
      COMMISSION_STATUS_LABELS[comm] || COMMISSION_STATUS_LABELS.pending,
    isCountedAsCollectedRevenue: countedAsCollected,
    collectedRevenueAmount: countedAsCollected ? act : 0,
    approvedAt,
    paidAt,
    proActivationLinked: Boolean(row.pro_activation_linked),
    proSubscriptionId:
      row.pro_subscription_id !== null && row.pro_subscription_id !== undefined
        ? Number(row.pro_subscription_id)
        : null,
    createdAt: toIsoOrNull(row.created_at),
    updatedAt: toIsoOrNull(row.updated_at),
    attribution: {
      acquisitionChannel: acqChannel,
      acquisitionChannelLabel:
        CHANNEL_LABELS[acqChannel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
      isPaidAcquisition: isPaidChannel(acqChannel),
      firstTouchChannel: firstChannel,
      lastPaidTouchChannel: lastPaidChannel,
      lastTouchChannel: lastChannel,
      campaign: effectiveCampaign,
      campaignId: effectiveCampaignId,
      adgroupId: effectiveAdgroupId,
      adId: effectiveAdId
    },
    conversionTiming: {
      userRegisteredAt: registeredAt,
      daysFromRegistrationToPurchase: computeElapsedCalendarDays(
        registeredAt,
        reportedPurchaseDate
      ),
      hoursFromRegistrationToApproval: computeElapsedHours(registeredAt, approvedAt),
      hoursFromRegistrationToPayout: computeElapsedHours(registeredAt, paidAt)
    }
  };
};

const fetchDreamhostOpsByUserIds = async (dbPool, userIds = []) => {
  const map = new Map();
  if (!Array.isArray(userIds) || userIds.length === 0) return map;

  // Consultas en lotes acotados de 1000 IDs para no exceder límites de placeholders MySQL
  const chunkSize = 1000;
  for (let i = 0; i < userIds.length; i += chunkSize) {
    const chunk = userIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const [rows] = await dbPool.query(
      `SELECT
        dh.id,
        dh.user_id,
        dh.referral_code,
        dh.reported_purchase_date,
        dh.external_transaction_id,
        dh.estimated_commission,
        dh.actual_commission,
        dh.currency,
        dh.purchase_verification_status,
        dh.commission_status,
        dh.approved_at,
        dh.paid_at,
        dh.pro_activation_linked,
        dh.pro_subscription_id,
        dh.created_at,
        dh.updated_at
       FROM dreamhost_operations dh
       WHERE dh.user_id IN (${placeholders})
       ORDER BY dh.id ASC`,
      chunk
    );

    for (const row of rows) {
      const uid = Number(row.user_id);
      if (!map.has(uid)) map.set(uid, []);
      map.get(uid).push(formatDreamhostOpForBi(row));
    }
  }
  return map;
};

const matchesPlanStatus = (record, planStatus) => {
  if (!planStatus || planStatus === 'all') return true;
  if (planStatus === 'pro') return record.planTier === 'pro';
  if (planStatus === 'free') return record.planTier === 'free';
  return true;
};

const matchesMilestone = (record, milestone) => {
  if (!milestone) return true;
  const ca = record.commercialActivity;
  const map = {
    registered: Boolean(ca.registeredAt),
    survey_completed: Boolean(ca.surveyCompletedAt),
    first_project: Boolean(ca.firstProjectAt),
    first_strategy: Boolean(ca.firstStrategyConfiguredAt),
    first_landing: Boolean(ca.firstLandingCreatedAt),
    first_reel: Boolean(ca.firstReelGeneratedAt),
    first_carousel: Boolean(ca.firstCarouselGeneratedAt),
    first_article: Boolean(ca.firstArticleGeneratedAt),
    free_plan_limit_reached: Boolean(ca.freePlanLimitReachedAt),
    personalized_support_accessed: Boolean(ca.personalizedSupportAccessedAt),
    pro_activated: Boolean(record.proActivation.hasProActivation)
  };
  return Boolean(map[milestone]);
};

const buildDailyRegistrations = (records) => {
  const dailyMap = new Map();
  for (const rec of records) {
    const day = toDateOnlyOrNull(rec.registeredAt);
    if (!day) continue;
    if (!dailyMap.has(day)) {
      dailyMap.set(day, { date: day, total: 0, paidChannel: 0, nonPaidOrUnknown: 0 });
    }
    const item = dailyMap.get(day);
    item.total += 1;
    if (rec.attribution.isPaidAcquisition) item.paidChannel += 1;
    else item.nonPaidOrUnknown += 1;
  }
  return Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
};

const buildChannelCountBreakdown = (records, channelExtractor) => {
  const counts = new Map();
  for (const rec of records) {
    const ch = channelExtractor(rec) || CHANNEL_CODES.UNKNOWN;
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  const total = records.length;
  return Array.from(counts.entries())
    .map(([channel, count]) => ({
      channel,
      channelLabel: CHANNEL_LABELS[channel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
      isPaid: isPaidChannel(channel),
      usersCount: count,
      sharePct: safePct(count, total)
    }))
    .sort((a, b) => b.usersCount - a.usersCount || a.channel.localeCompare(b.channel));
};

const buildConversionByChannel = (records, dreamhostByUser, touchModel = 'acquisition') => {
  const groups = new Map();

  for (const rec of records) {
    let ch = rec.attribution.acquisitionChannel;
    if (touchModel === 'first_touch') ch = rec.attribution.firstTouch?.channel || CHANNEL_CODES.UNKNOWN;
    else if (touchModel === 'last_paid_touch') ch = rec.attribution.lastPaidTouch?.channel || CHANNEL_CODES.UNKNOWN;
    else if (touchModel === 'last_touch') ch = rec.attribution.lastTouch?.channel || CHANNEL_CODES.UNKNOWN;

    if (!groups.has(ch)) {
      groups.set(ch, {
        channel: ch,
        channelLabel: CHANNEL_LABELS[ch] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
        isPaid: isPaidChannel(ch),
        registeredUsers: 0,
        activeProUsers: 0,
        proActivations: 0,
        verifiedDreamhostUsers: 0,
        dreamhostOps: [],
        proHours: [],
        dreamhostDays: []
      });
    }
    const g = groups.get(ch);
    g.registeredUsers += 1;
    if (rec.isActivePro) g.activeProUsers += 1;
    if (rec.proActivation.hasProActivation) g.proActivations += 1;
    if (rec.conversionTiming.hoursToProActivation !== null) {
      g.proHours.push(rec.conversionTiming.hoursToProActivation);
    }
    if (rec.dreamhostSummary.verifiedPurchases > 0) {
      g.verifiedDreamhostUsers += 1;
      if (rec.conversionTiming.daysToFirstVerifiedDreamhost !== null) {
        g.dreamhostDays.push(rec.conversionTiming.daysToFirstVerifiedDreamhost);
      }
    }
    const ops = dreamhostByUser.get(rec.userId) || [];
    if (ops.length > 0) g.dreamhostOps.push(...ops);
  }

  return Array.from(groups.values())
    .map((g) => ({
      channel: g.channel,
      channelLabel: g.channelLabel,
      isPaid: g.isPaid,
      registeredUsers: g.registeredUsers,
      activeProUsers: g.activeProUsers,
      proActivations: g.proActivations,
      proActivationRatePct: safePct(g.proActivations, g.registeredUsers),
      proActivationIsConfirmedSale: false,
      verifiedDreamhostUsers: g.verifiedDreamhostUsers,
      verifiedDreamhostRatePct: safePct(g.verifiedDreamhostUsers, g.registeredUsers),
      dreamhostOperationsCount: g.dreamhostOps.length,
      dreamhostFinancialsByCurrency: aggregateDreamhostFinancialsByCurrency(g.dreamhostOps),
      timeToProActivation: computeTimingStats(g.proHours, 'hours'),
      timeToFirstVerifiedDreamhost: computeTimingStats(g.dreamhostDays, 'days')
    }))
    .sort((a, b) => b.registeredUsers - a.registeredUsers || a.channel.localeCompare(b.channel));
};

const buildConversionByCampaign = (records, dreamhostByUser, touchModel = 'acquisition') => {
  const groups = new Map();

  for (const rec of records) {
    const touch = selectTouchByModel(rec.attribution, touchModel);
    const channel = touch?.channel || rec.attribution.acquisitionChannel || CHANNEL_CODES.UNKNOWN;
    const utmCampaign = touch?.utmCampaign || null;
    const campaignId = touch?.campaignId || null;
    const adgroupId = touch?.adgroupId || null;
    const adId = touch?.adId || null;
    const utmContent = touch?.utmContent || null;
    const utmSource = touch?.utmSource || null;
    const utmMedium = touch?.utmMedium || null;

    // Agrupar campañas/anuncios cuando hay al menos un identificador de campaña o anuncio
    if (!utmCampaign && !campaignId && !adgroupId && !adId && !utmContent) {
      continue;
    }

    const key = [
      channel,
      utmCampaign || '',
      campaignId || '',
      adgroupId || '',
      adId || '',
      utmContent || ''
    ].join('|');

    if (!groups.has(key)) {
      groups.set(key, {
        channel,
        channelLabel: CHANNEL_LABELS[channel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
        isPaid: isPaidChannel(channel),
        utmSource,
        utmMedium,
        utmCampaign,
        campaignId,
        adgroupId,
        adId,
        utmContent,
        registeredUsers: 0,
        activeProUsers: 0,
        proActivations: 0,
        verifiedDreamhostUsers: 0,
        dreamhostOps: [],
        proHours: [],
        dreamhostDays: []
      });
    }
    const g = groups.get(key);
    g.registeredUsers += 1;
    if (rec.isActivePro) g.activeProUsers += 1;
    if (rec.proActivation.hasProActivation) g.proActivations += 1;
    if (rec.conversionTiming.hoursToProActivation !== null) {
      g.proHours.push(rec.conversionTiming.hoursToProActivation);
    }
    if (rec.dreamhostSummary.verifiedPurchases > 0) {
      g.verifiedDreamhostUsers += 1;
      if (rec.conversionTiming.daysToFirstVerifiedDreamhost !== null) {
        g.dreamhostDays.push(rec.conversionTiming.daysToFirstVerifiedDreamhost);
      }
    }
    const ops = dreamhostByUser.get(rec.userId) || [];
    if (ops.length > 0) g.dreamhostOps.push(...ops);
  }

  return Array.from(groups.values())
    .map((g) => ({
      channel: g.channel,
      channelLabel: g.channelLabel,
      isPaid: g.isPaid,
      utmSource: g.utmSource,
      utmMedium: g.utmMedium,
      utmCampaign: g.utmCampaign,
      campaignId: g.campaignId,
      adgroupId: g.adgroupId,
      adId: g.adId,
      utmContent: g.utmContent,
      registeredUsers: g.registeredUsers,
      activeProUsers: g.activeProUsers,
      proActivations: g.proActivations,
      proActivationRatePct: safePct(g.proActivations, g.registeredUsers),
      proActivationIsConfirmedSale: false,
      verifiedDreamhostUsers: g.verifiedDreamhostUsers,
      verifiedDreamhostRatePct: safePct(g.verifiedDreamhostUsers, g.registeredUsers),
      dreamhostOperationsCount: g.dreamhostOps.length,
      dreamhostFinancialsByCurrency: aggregateDreamhostFinancialsByCurrency(g.dreamhostOps),
      timeToProActivation: computeTimingStats(g.proHours, 'hours'),
      timeToFirstVerifiedDreamhost: computeTimingStats(g.dreamhostDays, 'days')
    }))
    .sort(
      (a, b) =>
        b.registeredUsers - a.registeredUsers ||
        (a.utmCampaign || '').localeCompare(b.utmCampaign || '')
    );
};

const buildActivationFunnel = (records) => {
  const total = records.length;
  const milestoneDefs = [
    {
      key: 'registered',
      label: ACTIVITY_TYPE_LABELS.user_registered,
      coverage: 'full_historical',
      getAt: (r) => r.commercialActivity.registeredAt
    },
    {
      key: 'survey_completed',
      label: ACTIVITY_TYPE_LABELS.survey_completed,
      coverage: 'full_historical',
      getAt: (r) => r.commercialActivity.surveyCompletedAt
    },
    {
      key: 'first_project',
      label: 'Primer proyecto creado o desbloqueado',
      coverage: 'full_historical',
      getAt: (r) => r.commercialActivity.firstProjectAt
    },
    {
      key: 'first_strategy',
      label: ACTIVITY_TYPE_LABELS.strategy_configured,
      coverage: 'full_historical',
      getAt: (r) => r.commercialActivity.firstStrategyConfiguredAt
    },
    {
      key: 'first_landing',
      label: ACTIVITY_TYPE_LABELS.landing_created,
      coverage: 'full_historical',
      getAt: (r) => r.commercialActivity.firstLandingCreatedAt
    },
    {
      key: 'first_reel',
      label: ACTIVITY_TYPE_LABELS.reel_generated,
      coverage: 'full_historical',
      getAt: (r) => r.commercialActivity.firstReelGeneratedAt
    },
    {
      key: 'first_carousel',
      label: ACTIVITY_TYPE_LABELS.carousel_generated,
      coverage: 'full_historical',
      getAt: (r) => r.commercialActivity.firstCarouselGeneratedAt
    },
    {
      key: 'first_article',
      label: ACTIVITY_TYPE_LABELS.article_generated,
      coverage: 'full_historical',
      getAt: (r) => r.commercialActivity.firstArticleGeneratedAt
    },
    {
      key: 'free_plan_limit_reached',
      label: ACTIVITY_TYPE_LABELS.free_plan_limit_reached,
      coverage: 'since_phase_1b',
      getAt: (r) => r.commercialActivity.freePlanLimitReachedAt
    },
    {
      key: 'personalized_support_accessed',
      label: ACTIVITY_TYPE_LABELS.personalized_support_accessed,
      coverage: 'since_phase_1b',
      getAt: (r) => r.commercialActivity.personalizedSupportAccessedAt
    },
    {
      key: 'pro_activated',
      label: ACTIVITY_TYPE_LABELS.pro_activated,
      coverage: 'full_historical',
      getAt: (r) => r.proActivation.activatedAt,
      fallbackBool: (r) => r.proActivation.hasProActivation,
      isConfirmedSale: false
    }
  ];

  return milestoneDefs.map((def) => {
    let usersCount = 0;
    const hoursList = [];
    for (const r of records) {
      const at = def.getAt(r);
      const reached = Boolean(at) || Boolean(def.fallbackBool?.(r));
      if (reached) {
        usersCount += 1;
        if (def.key !== 'registered' && at) {
          const hrs = computeElapsedHours(r.registeredAt, at);
          if (hrs !== null) hoursList.push(hrs);
        }
      }
    }
    const timing = def.key === 'registered' ? null : computeTimingStats(hoursList, 'hours');
    return {
      key: def.key,
      label: def.label,
      historicalCoverage: def.coverage,
      usersCount,
      rateOfCohortPct: safePct(usersCount, total),
      ...(def.key === 'pro_activated' ? { isConfirmedSale: false } : {}),
      ...(timing
        ? {
            averageHoursFromRegistration: timing.averageHours,
            medianHoursFromRegistration: timing.medianHours
          }
        : {})
    };
  });
};

const buildLastRelevantActivityBreakdown = (records) => {
  const map = new Map();
  for (const r of records) {
    const type = r.commercialActivity.lastRelevantActivityType || 'unidentified';
    map.set(type, (map.get(type) || 0) + 1);
  }
  const total = records.length;
  return Array.from(map.entries())
    .map(([type, count]) => ({
      type: type === 'unidentified' ? null : type,
      label:
        type === 'unidentified'
          ? 'Sin actividad relevante registrada'
          : ACTIVITY_TYPE_LABELS[type] || type,
      usersCount: count,
      sharePct: safePct(count, total)
    }))
    .sort((a, b) => b.usersCount - a.usersCount);
};

const fetchCohortRecords = async (dbPool, filterSpec, now = new Date()) => {
  const { whereSql, params } = buildUserWhereClause(filterSpec);
  const [rows] = await dbPool.query(
    `SELECT ${USER_BASE_SELECT_COLUMNS}
     ${USER_BASE_FROM_JOINS}
     ${whereSql}
     ORDER BY u.created_at DESC, u.id DESC
     LIMIT ?`,
    [...params, BI_MAX_AGGREGATION_ROWS + 1]
  );

  const truncated = rows.length > BI_MAX_AGGREGATION_ROWS;
  const boundedRows = truncated ? rows.slice(0, BI_MAX_AGGREGATION_ROWS) : rows;
  const userIds = boundedRows.map((r) => Number(r.user_id));

  const [dreamhostByUser, historicalInputs] = await Promise.all([
    fetchDreamhostOpsByUserIds(dbPool, userIds),
    fetchHistoricalCommercialInputs(dbPool, userIds)
  ]);

  let records = boundedRows.map((row) =>
    mapUserRowToBiRecord(
      row,
      dreamhostByUser.get(Number(row.user_id)) || [],
      historicalInputs,
      now
    )
  );

  if (filterSpec.planStatus && filterSpec.planStatus !== 'all') {
    records = records.filter((r) => matchesPlanStatus(r, filterSpec.planStatus));
  }
  if (filterSpec.proSource) {
    records = records.filter(
      (r) => r.proActivation.hasProActivation && r.proActivation.source === filterSpec.proSource
    );
  }
  if (filterSpec.milestone) {
    records = records.filter((r) => matchesMilestone(r, filterSpec.milestone));
  }

  return { records, dreamhostByUser, truncated };
};

// ============================================================================
// PUBLIC READ-ONLY BI SERVICE ENDPOINTS
// ============================================================================

/**
 * 1. GET /api/bi/v1/health
 */
export const getBiHealth = async (dbPool = pool) => {
  const checkedAt = new Date().toISOString();
  let connected = false;
  const tablesReady = {};
  const historicalTablesReady = {};
  for (const tbl of REQUIRED_BI_TABLES) {
    tablesReady[tbl] = false;
  }
  for (const tbl of HISTORICAL_BI_TABLES) {
    historicalTablesReady[tbl] = false;
  }

  try {
    await dbPool.query('SELECT 1 AS ok');
    connected = true;

    const allCheckedTables = [...REQUIRED_BI_TABLES, ...HISTORICAL_BI_TABLES];
    const placeholders = allCheckedTables.map(() => '?').join(', ');
    const [tableRows] = await dbPool.query(
      `SELECT TABLE_NAME AS table_name
       FROM information_schema.tables
       WHERE table_schema = DATABASE()
         AND TABLE_NAME IN (${placeholders})`,
      allCheckedTables
    );

    const foundSet = new Set(
      (tableRows || []).map((r) => String(r.table_name || r.TABLE_NAME || '').toLowerCase())
    );
    for (const tbl of REQUIRED_BI_TABLES) {
      tablesReady[tbl] = foundSet.has(tbl);
    }
    for (const tbl of HISTORICAL_BI_TABLES) {
      historicalTablesReady[tbl] = foundSet.has(tbl);
    }
  } catch {
    connected = false;
  }

  const allTablesReady = connected && REQUIRED_BI_TABLES.every((t) => tablesReady[t]);
  const allHistoricalTablesReady =
    connected && HISTORICAL_BI_TABLES.every((t) => historicalTablesReady[t]);

  return {
    status: allTablesReady ? 'ok' : 'degraded',
    apiVersion: BI_API_VERSION,
    readOnly: true,
    authenticated: true,
    timestamp: checkedAt,
    database: {
      connected,
      allRequiredTablesReady: allTablesReady,
      tablesReady,
      allHistoricalTablesReady,
      historicalTablesReady
    },
    limits: {
      defaultLimit: BI_DEFAULT_LIMIT,
      maxLimit: BI_MAX_LIMIT,
      maxDateRangeDays: BI_MAX_DATE_RANGE_DAYS,
      maxAggregationRows: BI_MAX_AGGREGATION_ROWS
    }
  };
};

/**
 * 2. GET /api/bi/v1/summary
 */
export const getBiSummary = async (query = {}, dbPool = pool) => {
  const dateWindow = parseDateWindow(query);
  const channel = parseEnumParam(query.channel, VALID_CHANNEL_SET, 'channel', null);
  const touchModel = parseEnumParam(query.touchModel, ALLOWED_TOUCH_MODELS, 'touchModel', 'acquisition');
  const campaign = parseCampaignParam(query.campaign);
  const includeAdmins = parseBooleanParam(query.includeAdmins, 'includeAdmins', false);

  const { records, dreamhostByUser, truncated } = await fetchCohortRecords(dbPool, {
    dateWindow,
    channel,
    campaign,
    touchModel,
    includeAdmins
  });

  const totalRegistered = records.length;
  const activeAccounts = records.filter((r) => r.isActive).length;
  const proUsers = records.filter((r) => r.planTier === 'pro').length;
  const freeUsers = totalRegistered - proUsers;
  const proActivationsCount = records.filter((r) => r.proActivation.hasProActivation).length;

  const usersWithAttribution = records.filter((r) => r.attribution.hasAttributionRecord).length;
  const consentBreakdown = {};
  for (const status of ALLOWED_CONSENT_STATUSES) consentBreakdown[status] = 0;
  let revokedConsentUsers = 0;
  for (const r of records) {
    const st = r.attribution.consentStatus || 'unknown';
    consentBreakdown[st] = (consentBreakdown[st] || 0) + 1;
    if (r.attribution.revokedAt) revokedConsentUsers += 1;
  }

  // Consolidar operaciones DreamHost del cohorte
  const allCohortOps = [];
  const verifiedDhUserIds = new Set();
  for (const rec of records) {
    const ops = dreamhostByUser.get(rec.userId) || [];
    for (const op of ops) {
      allCohortOps.push(op);
      if (op.purchaseVerificationStatus === 'verified') {
        verifiedDhUserIds.add(rec.userId);
      }
    }
  }

  const dhVerificationCounts = { unverified: 0, verified: 0, rejected: 0 };
  const dhCommissionCounts = { pending: 0, approved: 0, paid: 0, cancelled: 0 };
  let dhProLinkedCount = 0;
  for (const op of allCohortOps) {
    dhVerificationCounts[op.purchaseVerificationStatus] =
      (dhVerificationCounts[op.purchaseVerificationStatus] || 0) + 1;
    dhCommissionCounts[op.commissionStatus] =
      (dhCommissionCounts[op.commissionStatus] || 0) + 1;
    if (op.proActivationLinked) dhProLinkedCount += 1;
  }

  // Tiempos de conversión del cohorte
  const proHours = records
    .map((r) => r.conversionTiming.hoursToProActivation)
    .filter((v) => v !== null);
  const dhVerifiedDays = records
    .map((r) => r.conversionTiming.daysToFirstVerifiedDreamhost)
    .filter((v) => v !== null);
  const dhPaidHours = records
    .map((r) => r.conversionTiming.hoursToFirstPaidDreamhost)
    .filter((v) => v !== null);

  // Activaciones PRO por origen
  const proBySourceMap = new Map();
  for (const r of records) {
    if (!r.proActivation.hasProActivation) continue;
    const src = r.proActivation.source || 'other_or_legacy';
    proBySourceMap.set(src, (proBySourceMap.get(src) || 0) + 1);
  }
  const proBySource = Array.from(proBySourceMap.entries()).map(([source, count]) => ({
    source,
    sourceLabel: PRO_SOURCE_LABELS[source] || PRO_SOURCE_LABELS.other_or_legacy,
    usersCount: count,
    shareOfProActivationsPct: safePct(count, proActivationsCount),
    isConfirmedSale: false
  }));

  const conversionByChannel = buildConversionByChannel(records, dreamhostByUser, touchModel);
  const conversionByCampaign = buildConversionByCampaign(records, dreamhostByUser, touchModel).slice(
    0,
    50
  );

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      readOnly: true,
      generatedAt: new Date().toISOString(),
      truncated,
      filtersApplied: {
        from: dateWindow.from,
        to: dateWindow.to,
        channel,
        campaign,
        touchModel,
        includeAdmins
      }
    },
    dailyRegistrations: buildDailyRegistrations(records),
    users: {
      totalRegistered,
      activeAccounts,
      freeUsers,
      proUsers,
      proActivationsCount,
      proActivationRatePct: safePct(proActivationsCount, totalRegistered),
      proActivationIsConfirmedSale: false,
      proActivationDisclaimer: PRO_ACTIVATION_DISCLAIMER,
      proBySource
    },
    attribution: {
      usersWithAttribution,
      usersWithoutAttribution: totalRegistered - usersWithAttribution,
      attributionCoveragePct: safePct(usersWithAttribution, totalRegistered),
      consentBreakdown,
      revokedConsentUsers,
      byAcquisitionChannel: buildChannelCountBreakdown(
        records,
        (r) => r.attribution.acquisitionChannel
      ),
      byFirstTouchChannel: buildChannelCountBreakdown(
        records,
        (r) => r.attribution.firstTouch?.channel || CHANNEL_CODES.UNKNOWN
      ),
      byLastPaidTouchChannel: buildChannelCountBreakdown(
        records,
        (r) => r.attribution.lastPaidTouch?.channel || CHANNEL_CODES.UNKNOWN
      ),
      byLastTouchChannel: buildChannelCountBreakdown(
        records,
        (r) => r.attribution.lastTouch?.channel || CHANNEL_CODES.UNKNOWN
      )
    },
    activation: {
      excludesInheritedMasterContent: true,
      historicalTablesConsolidated: true,
      funnel: buildActivationFunnel(records),
      lastRelevantActivityBreakdown: buildLastRelevantActivityBreakdown(records)
    },
    dreamhost: {
      operationsCount: allCohortOps.length,
      uniqueUsersWithVerifiedPurchase: verifiedDhUserIds.size,
      verifiedPurchaseRateOfCohortPct: safePct(verifiedDhUserIds.size, totalRegistered),
      proLinkedCount: dhProLinkedCount,
      byVerificationStatus: dhVerificationCounts,
      byCommissionStatus: dhCommissionCounts,
      financialsByCurrency: aggregateDreamhostFinancialsByCurrency(allCohortOps),
      revenuePolicyNote: BI_REVENUE_POLICY_NOTE
    },
    conversionByChannel,
    conversionByCampaign,
    timeToConversion: {
      registrationToProActivation: computeTimingStats(proHours, 'hours'),
      registrationToFirstVerifiedDreamhost: computeTimingStats(dhVerifiedDays, 'days'),
      registrationToFirstPaidDreamhost: computeTimingStats(dhPaidHours, 'hours')
    },
    dataCoverage: BI_DATA_COVERAGE,
    dataLimitations: BI_DATA_LIMITATIONS
  };
};

/**
 * 3. GET /api/bi/v1/users
 */
export const getBiUsers = async (query = {}, dbPool = pool) => {
  const dateWindow = parseDateWindow(query);
  const channel = parseEnumParam(query.channel, VALID_CHANNEL_SET, 'channel', null);
  const touchModel = parseEnumParam(query.touchModel, ALLOWED_TOUCH_MODELS, 'touchModel', 'acquisition');
  const campaign = parseCampaignParam(query.campaign);
  const planStatus = parseEnumParam(query.planStatus, ALLOWED_PLAN_STATUSES, 'planStatus', 'all');
  const proSource = parseEnumParam(query.proSource, ALLOWED_PRO_SOURCES, 'proSource', null);
  const consentStatus = parseEnumParam(query.consentStatus, VALID_CONSENT_SET, 'consentStatus', null);
  const hasDreamhostOperation = parseBooleanParam(
    query.hasDreamhostOperation,
    'hasDreamhostOperation',
    null
  );
  const milestone = parseEnumParam(query.milestone, ALLOWED_MILESTONE_FILTERS, 'milestone', null);
  const includeAdmins = parseBooleanParam(query.includeAdmins, 'includeAdmins', false);
  const pagination = parsePagination(query);

  const { whereSql, params } = buildUserWhereClause({
    dateWindow,
    channel,
    campaign,
    touchModel,
    consentStatus,
    includeAdmins,
    hasDreamhostOperation
  });

  // Si no hay filtros derivados de tablas históricas (planStatus, proSource, milestone),
  // paginamos directamente en SQL con COUNT(*) + LIMIT/OFFSET y solo cargamos histórico de la página.
  // Si hay filtros derivados, consolidamos el cohorte completo con las mismas reglas que /summary y /activation.
  let totalItems = 0;
  let pageItems = [];
  let truncated = false;
  const needsConsolidatedFilter = planStatus !== 'all' || Boolean(proSource) || Boolean(milestone);

  if (!needsConsolidatedFilter) {
    const [countRows] = await dbPool.query(
      `SELECT COUNT(*) AS total
       ${USER_BASE_FROM_JOINS}
       ${whereSql}`,
      params
    );
    totalItems = Number(countRows?.[0]?.total || 0);

    const [rows] = await dbPool.query(
      `SELECT ${USER_BASE_SELECT_COLUMNS}
       ${USER_BASE_FROM_JOINS}
       ${whereSql}
       ORDER BY u.created_at DESC, u.id DESC
       LIMIT ? OFFSET ?`,
      [...params, pagination.limit, pagination.offset]
    );

    const userIds = rows.map((r) => Number(r.user_id));
    const [dreamhostByUser, historicalInputs] = await Promise.all([
      fetchDreamhostOpsByUserIds(dbPool, userIds),
      fetchHistoricalCommercialInputs(dbPool, userIds)
    ]);
    pageItems = rows.map((r) =>
      mapUserRowToBiRecord(r, dreamhostByUser.get(Number(r.user_id)) || [], historicalInputs)
    );
  } else {
    const { records, truncated: isTrunc } = await fetchCohortRecords(dbPool, {
      dateWindow,
      channel,
      campaign,
      touchModel,
      consentStatus,
      proSource,
      milestone,
      includeAdmins,
      hasDreamhostOperation,
      planStatus
    });
    truncated = isTrunc;
    totalItems = records.length;
    pageItems = records.slice(pagination.offset, pagination.offset + pagination.limit);
  }

  const totalPages = totalItems > 0 ? Math.ceil(totalItems / pagination.limit) : 0;

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      readOnly: true,
      generatedAt: new Date().toISOString(),
      truncated,
      piiExcluded: true,
      historicalTablesConsolidated: true,
      filtersApplied: {
        from: dateWindow.from,
        to: dateWindow.to,
        channel,
        campaign,
        touchModel,
        planStatus,
        proSource,
        milestone,
        consentStatus,
        hasDreamhostOperation,
        includeAdmins
      }
    },
    pagination: {
      page: pagination.page,
      limit: pagination.limit,
      maxLimit: pagination.maxLimit,
      limitCapped: pagination.limitCapped,
      totalItems,
      totalPages,
      hasNextPage: pagination.page < totalPages
    },
    users: pageItems,
    dataCoverage: BI_DATA_COVERAGE,
    dataLimitations: BI_DATA_LIMITATIONS
  };
};

/**
 * 4. GET /api/bi/v1/acquisition
 */
export const getBiAcquisition = async (query = {}, dbPool = pool) => {
  const dateWindow = parseDateWindow(query);
  const channel = parseEnumParam(query.channel, VALID_CHANNEL_SET, 'channel', null);
  const touchModel = parseEnumParam(query.touchModel, ALLOWED_TOUCH_MODELS, 'touchModel', 'acquisition');
  const campaign = parseCampaignParam(query.campaign);
  const consentStatus = parseEnumParam(query.consentStatus, VALID_CONSENT_SET, 'consentStatus', null);
  const includeAdmins = parseBooleanParam(query.includeAdmins, 'includeAdmins', false);
  const pagination = parsePagination(query);

  const { records, dreamhostByUser, truncated } = await fetchCohortRecords(dbPool, {
    dateWindow,
    channel,
    campaign,
    touchModel,
    consentStatus,
    includeAdmins
  });

  const consentSummary = { totalUsers: records.length, byStatus: {}, revokedCount: 0 };
  for (const st of ALLOWED_CONSENT_STATUSES) consentSummary.byStatus[st] = 0;
  for (const r of records) {
    const st = r.attribution.consentStatus || 'unknown';
    consentSummary.byStatus[st] = (consentSummary.byStatus[st] || 0) + 1;
    if (r.attribution.revokedAt) consentSummary.revokedCount += 1;
  }

  const allCampaigns = buildConversionByCampaign(records, dreamhostByUser, touchModel);
  const totalCampaigns = allCampaigns.length;
  const totalPages = totalCampaigns > 0 ? Math.ceil(totalCampaigns / pagination.limit) : 0;
  const pagedCampaigns = allCampaigns.slice(
    pagination.offset,
    pagination.offset + pagination.limit
  );

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      readOnly: true,
      generatedAt: new Date().toISOString(),
      truncated,
      rawClickIdsExcluded: true,
      filtersApplied: {
        from: dateWindow.from,
        to: dateWindow.to,
        channel,
        campaign,
        touchModel,
        consentStatus,
        includeAdmins
      }
    },
    dailyRegistrations: buildDailyRegistrations(records),
    consentSummary,
    touchModelComparison: {
      acquisition: buildChannelCountBreakdown(records, (r) => r.attribution.acquisitionChannel),
      firstTouch: buildChannelCountBreakdown(
        records,
        (r) => r.attribution.firstTouch?.channel || CHANNEL_CODES.UNKNOWN
      ),
      lastPaidTouch: buildChannelCountBreakdown(
        records,
        (r) => r.attribution.lastPaidTouch?.channel || CHANNEL_CODES.UNKNOWN
      ),
      lastTouch: buildChannelCountBreakdown(
        records,
        (r) => r.attribution.lastTouch?.channel || CHANNEL_CODES.UNKNOWN
      )
    },
    channels: buildConversionByChannel(records, dreamhostByUser, touchModel),
    campaigns: pagedCampaigns,
    pagination: {
      entity: 'campaigns',
      page: pagination.page,
      limit: pagination.limit,
      maxLimit: pagination.maxLimit,
      limitCapped: pagination.limitCapped,
      totalItems: totalCampaigns,
      totalPages,
      hasNextPage: pagination.page < totalPages
    },
    dataLimitations: BI_DATA_LIMITATIONS
  };
};

/**
 * 5. GET /api/bi/v1/activation
 */
export const getBiActivation = async (query = {}, dbPool = pool) => {
  const dateWindow = parseDateWindow(query);
  const channel = parseEnumParam(query.channel, VALID_CHANNEL_SET, 'channel', null);
  const touchModel = parseEnumParam(query.touchModel, ALLOWED_TOUCH_MODELS, 'touchModel', 'acquisition');
  const campaign = parseCampaignParam(query.campaign);
  const planStatus = parseEnumParam(query.planStatus, ALLOWED_PLAN_STATUSES, 'planStatus', 'all');
  const proSource = parseEnumParam(query.proSource, ALLOWED_PRO_SOURCES, 'proSource', null);
  const milestone = parseEnumParam(query.milestone, ALLOWED_MILESTONE_FILTERS, 'milestone', null);
  const includeAdmins = parseBooleanParam(query.includeAdmins, 'includeAdmins', false);

  const { records, dreamhostByUser, truncated } = await fetchCohortRecords(dbPool, {
    dateWindow,
    channel,
    campaign,
    touchModel,
    planStatus,
    proSource,
    milestone,
    includeAdmins
  });

  const totalUsers = records.length;
  const proUsers = records.filter((r) => r.planTier === 'pro').length;
  const freeUsers = totalUsers - proUsers;
  const proActivationsCount = records.filter((r) => r.proActivation.hasProActivation).length;
  const thirtyDaysAgoMs = Date.now() - 30 * 86400000;
  const activeLast30DaysRecords = records.filter((r) => {
    const dt = toValidDate(r.commercialActivity.lastRelevantActivityAt);
    return dt && dt.getTime() >= thirtyDaysAgoMs;
  });
  const activeLast30Days = activeLast30DaysRecords.length;

  const limitResMap = new Map();
  const supportChMap = new Map();
  const proSrcMap = new Map();

  const surveyHours = [];
  const projectHours = [];
  const firstContentHours = [];
  const freeLimitHours = [];
  const proHours = [];

  for (const r of records) {
    const ca = r.commercialActivity;
    if (ca.freePlanLimitReachedAt) {
      const resKey = ca.freePlanLimitResource || 'general';
      const item = limitResMap.get(resKey) || { resource: resKey, usersCount: 0, totalHits: 0 };
      item.usersCount += 1;
      item.totalHits += Math.max(1, Number(ca.freePlanLimitHits || 0));
      limitResMap.set(resKey, item);
      const hrs = computeElapsedHours(r.registeredAt, ca.freePlanLimitReachedAt);
      if (hrs !== null) freeLimitHours.push(hrs);
    }

    if (ca.personalizedSupportAccessedAt) {
      const chKey = ca.personalizedSupportChannel || 'other';
      const item = supportChMap.get(chKey) || { channel: chKey, usersCount: 0, totalHits: 0 };
      item.usersCount += 1;
      item.totalHits += Math.max(1, Number(ca.personalizedSupportHits || 0));
      supportChMap.set(chKey, item);
    }

    if (r.proActivation.hasProActivation) {
      const src = r.proActivation.source || 'other_or_legacy';
      proSrcMap.set(src, (proSrcMap.get(src) || 0) + 1);
      if (r.conversionTiming.hoursToProActivation !== null) {
        proHours.push(r.conversionTiming.hoursToProActivation);
      }
    }

    const sHrs = computeElapsedHours(r.registeredAt, ca.surveyCompletedAt);
    if (sHrs !== null) surveyHours.push(sHrs);

    const pHrs = computeElapsedHours(r.registeredAt, ca.firstProjectAt);
    if (pHrs !== null) projectHours.push(pHrs);

    const earliestContent = [
      ca.firstLandingCreatedAt,
      ca.firstReelGeneratedAt,
      ca.firstCarouselGeneratedAt,
      ca.firstArticleGeneratedAt
    ]
      .filter(Boolean)
      .sort()[0];
    const cHrs = computeElapsedHours(r.registeredAt, earliestContent);
    if (cHrs !== null) firstContentHours.push(cHrs);
  }

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      readOnly: true,
      generatedAt: new Date().toISOString(),
      truncated,
      excludesInheritedMasterContent: true,
      historicalTablesConsolidated: true,
      filtersApplied: {
        from: dateWindow.from,
        to: dateWindow.to,
        channel,
        campaign,
        touchModel,
        planStatus,
        proSource,
        milestone,
        includeAdmins
      }
    },
    cohortSummary: {
      totalUsers,
      freeUsers,
      proUsers,
      activeInLast30Days: activeLast30Days,
      proActivationsCount,
      proActivationRatePct: safePct(proActivationsCount, totalUsers),
      proActivationIsConfirmedSale: false,
      proActivationDisclaimer: PRO_ACTIVATION_DISCLAIMER
    },
    funnel: buildActivationFunnel(records),
    lastRelevantActivityBreakdown: buildLastRelevantActivityBreakdown(records),
    activeLast30DaysActivityBreakdown: buildLastRelevantActivityBreakdown(activeLast30DaysRecords),
    freeLimitResources: Array.from(limitResMap.values()).sort(
      (a, b) => b.usersCount - a.usersCount
    ),
    personalizedSupportChannels: Array.from(supportChMap.values()).sort(
      (a, b) => b.usersCount - a.usersCount
    ),
    proActivationBreakdown: Array.from(proSrcMap.entries())
      .map(([source, count]) => ({
        source,
        sourceLabel: PRO_SOURCE_LABELS[source] || PRO_SOURCE_LABELS.other_or_legacy,
        usersCount: count,
        shareOfProActivationsPct: safePct(count, proActivationsCount),
        isConfirmedSale: false
      }))
      .sort((a, b) => b.usersCount - a.usersCount),
    byChannel: buildConversionByChannel(records, dreamhostByUser, touchModel),
    timeToActivation: {
      registrationToSurvey: computeTimingStats(surveyHours, 'hours'),
      registrationToFirstProject: computeTimingStats(projectHours, 'hours'),
      registrationToFirstGenuineContent: computeTimingStats(firstContentHours, 'hours'),
      registrationToFreePlanLimit: computeTimingStats(freeLimitHours, 'hours'),
      registrationToProActivation: computeTimingStats(proHours, 'hours')
    },
    dataCoverage: BI_DATA_COVERAGE,
    dataLimitations: BI_DATA_LIMITATIONS
  };
};

/**
 * 6. GET /api/bi/v1/dreamhost
 */
export const getBiDreamhost = async (query = {}, dbPool = pool) => {
  const dateWindow = parseDateWindow(query);
  const channel = parseEnumParam(query.channel, VALID_CHANNEL_SET, 'channel', null);
  const touchModel = parseEnumParam(query.touchModel, ALLOWED_TOUCH_MODELS, 'touchModel', 'acquisition');
  const campaign = parseCampaignParam(query.campaign);
  const verificationStatus = parseEnumParam(
    query.verificationStatus,
    ALLOWED_VERIFICATION_STATUSES,
    'verificationStatus',
    null
  );
  const commissionStatus = parseEnumParam(
    query.commissionStatus,
    ALLOWED_COMMISSION_STATUSES,
    'commissionStatus',
    null
  );
  const currency = parseEnumParam(query.currency, ALLOWED_CURRENCIES, 'currency', null, 'upper');
  const proLinked = parseBooleanParam(query.proLinked, 'proLinked', null);
  const userId = parseOptionalPositiveInt(query.userId, 'userId');
  const pagination = parsePagination(query);

  const conditions = [];
  const params = [];

  if (dateWindow.from) {
    conditions.push('COALESCE(dh.reported_purchase_date, DATE(dh.created_at)) >= ?');
    params.push(dateWindow.from);
  }
  if (dateWindow.to) {
    conditions.push('COALESCE(dh.reported_purchase_date, DATE(dh.created_at)) <= ?');
    params.push(dateWindow.to);
  }
  if (verificationStatus) {
    conditions.push('dh.purchase_verification_status = ?');
    params.push(verificationStatus);
  }
  if (commissionStatus) {
    conditions.push('dh.commission_status = ?');
    params.push(commissionStatus);
  }
  if (currency) {
    conditions.push('UPPER(dh.currency) = ?');
    params.push(currency);
  }
  if (proLinked !== null) {
    conditions.push('dh.pro_activation_linked = ?');
    params.push(proLinked ? 1 : 0);
  }
  if (userId !== null) {
    conditions.push('dh.user_id = ?');
    params.push(userId);
  }
  const channelClause = buildChannelWhereClause(channel, touchModel, params);
  if (channelClause) conditions.push(channelClause);

  const campaignClause = buildCampaignWhereClause(campaign, touchModel, params);
  if (campaignClause) conditions.push(campaignClause);

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const baseFrom = `
    FROM dreamhost_operations dh
    INNER JOIN users u ON u.id = dh.user_id
    LEFT JOIN user_attribution ua ON ua.user_id = dh.user_id
  `;

  const [allRows] = await dbPool.query(
    `SELECT
      dh.id,
      dh.user_id,
      dh.referral_code,
      dh.reported_purchase_date,
      dh.external_transaction_id,
      dh.estimated_commission,
      dh.actual_commission,
      dh.currency,
      dh.purchase_verification_status,
      dh.commission_status,
      dh.approved_at,
      dh.paid_at,
      dh.pro_activation_linked,
      dh.pro_subscription_id,
      dh.created_at,
      dh.updated_at,
      u.created_at AS user_created_at,
      ua.acquisition_channel,
      ua.first_touch_channel,
      ua.last_paid_touch_channel,
      ua.last_touch_channel,
      ua.first_utm_campaign,
      ua.first_campaign_id,
      ua.first_adgroup_id,
      ua.first_ad_id,
      ua.last_paid_utm_campaign,
      ua.last_paid_campaign_id,
      ua.last_paid_adgroup_id,
      ua.last_paid_ad_id,
      ua.last_utm_campaign,
      ua.last_campaign_id,
      ua.last_adgroup_id,
      ua.last_ad_id
     ${baseFrom}
     ${whereSql}
     ORDER BY COALESCE(dh.reported_purchase_date, DATE(dh.created_at)) DESC, dh.id DESC
     LIMIT ?`,
    [...params, BI_MAX_AGGREGATION_ROWS + 1]
  );

  const truncated = allRows.length > BI_MAX_AGGREGATION_ROWS;
  const boundedRows = truncated ? allRows.slice(0, BI_MAX_AGGREGATION_ROWS) : allRows;
  const formattedOps = boundedRows.map(formatDreamhostOpForBi);

  const uniqueUsers = new Set();
  const uniqueVerifiedUsers = new Set();
  const counts = {
    total: formattedOps.length,
    verified: 0,
    unverified: 0,
    rejected: 0,
    pending: 0,
    approved: 0,
    paid: 0,
    cancelled: 0,
    proLinked: 0
  };

  const purchaseDays = [];
  const approvalHours = [];
  const payoutHours = [];
  const byChannelMap = new Map();
  const byCampaignMap = new Map();

  for (let i = 0; i < formattedOps.length; i += 1) {
    const op = formattedOps[i];
    const rawRow = boundedRows[i];
    uniqueUsers.add(op.userId);
    if (op.purchaseVerificationStatus === 'verified') {
      counts.verified += 1;
      uniqueVerifiedUsers.add(op.userId);
    } else if (op.purchaseVerificationStatus === 'rejected') {
      counts.rejected += 1;
    } else {
      counts.unverified += 1;
    }

    if (op.commissionStatus === 'paid') counts.paid += 1;
    else if (op.commissionStatus === 'approved') counts.approved += 1;
    else if (op.commissionStatus === 'cancelled') counts.cancelled += 1;
    else counts.pending += 1;

    if (op.proActivationLinked) counts.proLinked += 1;

    if (op.conversionTiming.daysFromRegistrationToPurchase !== null) {
      purchaseDays.push(op.conversionTiming.daysFromRegistrationToPurchase);
    }
    if (op.conversionTiming.hoursFromRegistrationToApproval !== null) {
      approvalHours.push(op.conversionTiming.hoursFromRegistrationToApproval);
    }
    if (op.conversionTiming.hoursFromRegistrationToPayout !== null) {
      payoutHours.push(op.conversionTiming.hoursFromRegistrationToPayout);
    }

    const ch = resolveChannelByModel(rawRow, touchModel);
    if (!byChannelMap.has(ch)) {
      byChannelMap.set(ch, {
        channel: ch,
        channelLabel: CHANNEL_LABELS[ch] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
        isPaid: isPaidChannel(ch),
        ops: [],
        verifiedUsers: new Set()
      });
    }
    const chBucket = byChannelMap.get(ch);
    chBucket.ops.push(op);
    if (op.purchaseVerificationStatus === 'verified') chBucket.verifiedUsers.add(op.userId);

    const campName = op.attribution.campaign;
    const campId = op.attribution.campaignId;
    if (campName || campId) {
      const cKey = `${ch}|${campName || ''}|${campId || ''}`;
      if (!byCampaignMap.has(cKey)) {
        byCampaignMap.set(cKey, {
          channel: ch,
          channelLabel: CHANNEL_LABELS[ch] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
          isPaid: isPaidChannel(ch),
          campaign: campName,
          campaignId: campId,
          ops: [],
          verifiedUsers: new Set()
        });
      }
      const campBucket = byCampaignMap.get(cKey);
      campBucket.ops.push(op);
      if (op.purchaseVerificationStatus === 'verified') campBucket.verifiedUsers.add(op.userId);
    }
  }

  const totalItems = formattedOps.length;
  const totalPages = totalItems > 0 ? Math.ceil(totalItems / pagination.limit) : 0;
  const pagedOperations = formattedOps.slice(
    pagination.offset,
    pagination.offset + pagination.limit
  );

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      readOnly: true,
      generatedAt: new Date().toISOString(),
      truncated,
      piiExcluded: true,
      filtersApplied: {
        dateField: 'COALESCE(reported_purchase_date, DATE(created_at))',
        from: dateWindow.from,
        to: dateWindow.to,
        channel,
        campaign,
        touchModel,
        verificationStatus,
        commissionStatus,
        currency,
        proLinked,
        userId
      }
    },
    summary: {
      counts: {
        ...counts,
        uniqueUsers: uniqueUsers.size,
        uniqueVerifiedUsers: uniqueVerifiedUsers.size
      },
      financialsByCurrency: aggregateDreamhostFinancialsByCurrency(formattedOps),
      revenuePolicyNote: BI_REVENUE_POLICY_NOTE
    },
    byChannel: Array.from(byChannelMap.values())
      .map((b) => ({
        channel: b.channel,
        channelLabel: b.channelLabel,
        isPaid: b.isPaid,
        operationsCount: b.ops.length,
        verifiedPurchasesCount: b.ops.filter((o) => o.purchaseVerificationStatus === 'verified')
          .length,
        uniqueVerifiedUsers: b.verifiedUsers.size,
        financialsByCurrency: aggregateDreamhostFinancialsByCurrency(b.ops)
      }))
      .sort((a, b) => b.operationsCount - a.operationsCount),
    byCampaign: Array.from(byCampaignMap.values())
      .map((b) => ({
        channel: b.channel,
        channelLabel: b.channelLabel,
        isPaid: b.isPaid,
        campaign: b.campaign,
        campaignId: b.campaignId,
        operationsCount: b.ops.length,
        verifiedPurchasesCount: b.ops.filter((o) => o.purchaseVerificationStatus === 'verified')
          .length,
        uniqueVerifiedUsers: b.verifiedUsers.size,
        financialsByCurrency: aggregateDreamhostFinancialsByCurrency(b.ops)
      }))
      .sort((a, b) => b.operationsCount - a.operationsCount),
    timeToConversion: {
      registrationToReportedPurchase: computeTimingStats(purchaseDays, 'days'),
      registrationToApproval: computeTimingStats(approvalHours, 'hours'),
      registrationToPayout: computeTimingStats(payoutHours, 'hours')
    },
    pagination: {
      entity: 'operations',
      page: pagination.page,
      limit: pagination.limit,
      maxLimit: pagination.maxLimit,
      limitCapped: pagination.limitCapped,
      totalItems,
      totalPages,
      hasNextPage: pagination.page < totalPages
    },
    operations: pagedOperations,
    dataLimitations: BI_DATA_LIMITATIONS
  };
};
