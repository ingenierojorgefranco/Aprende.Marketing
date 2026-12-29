import pool from './db.js';
import {
  CHANNEL_CODES,
  CHANNEL_LABELS,
  isPaidChannel
} from './attributionService.js';
import { BI_API_VERSION } from './biAuthMiddleware.js';
import {
  BI_MAX_AGGREGATION_ROWS,
  BI_MAX_DATE_RANGE_DAYS,
  BiValidationError
} from './biReportingService.js';
import {
  ALLOWED_ENTRY_SOURCES,
  ALLOWED_PAGE_PATHS,
  ALLOWED_SECTION_KEYS,
  ALLOWED_VIDEO_PLACEMENTS
} from './hostingAnalyticsService.js';
import {
  ATTRIBUTION_CONFIDENCE_LEVELS,
  ATTRIBUTION_MATCH_METHODS,
  PRO_LINKAGE_TYPES,
  TEMPORAL_ORDER_STATUSES,
  normalizeSqlDateOnly
} from './hostingCommercialAttributionService.js';

/**
 * Fase 4 — Servicio BI de Solo Lectura para Analítica Comercial de `/hosting` y `/oferta`.
 *
 * Endpoints soportados (bajo `/api/bi/v1/hosting/*` con `BI_API_SERVICE_TOKEN`):
 * 1. `GET /api/bi/v1/hosting/funnel`
 * 2. `GET /api/bi/v1/hosting/engagement`
 * 3. `GET /api/bi/v1/hosting/attribution`
 *
 * Garantías estructurales:
 * - Exclusivamente consultas `SELECT` parametrizadas (cero mutaciones en BD).
 * - Cero PII ni secretos: nunca selecciona ni devuelve `session_proof_hash`, `referral_code`,
 *   `email`, `phone`, `name`, `gclid`/`fbclid`, `external_transaction_id` ni IDs crudos de usuario/sesión.
 * - Respeta consentimiento y revocaciones (`consent_analytics = 1 AND consent_revoked_at IS NULL`).
 * - Separa estrictamente eventos totales vs sesiones únicas (embudo no lineal).
 * - Nunca contabiliza clics salientes como compras ni duplica activaciones PRO.
 * - Separa conversiones directamente atribuidas a `/hosting` de inferidas, ambiguas o desconocidas.
 * - Separa comisiones estimadas, pendientes, aprobadas, pagadas y canceladas por moneda sin sumar monedas distintas.
 * - Devuelve `null` en tasas cuando el denominador es 0 (nunca fabrica precisión falsa).
 */

export const ALLOWED_HOSTING_DATE_BASES = Object.freeze([
  'visit',
  'purchase',
  'verification',
  'activation'
]);
const ALLOWED_DATE_BASIS_SET = new Set(ALLOWED_HOSTING_DATE_BASES);

export const ALLOWED_HOSTING_DEVICES = Object.freeze([
  'mobile',
  'tablet',
  'desktop',
  'unknown'
]);
const ALLOWED_DEVICE_SET = new Set(ALLOWED_HOSTING_DEVICES);

const VALID_CHANNEL_SET = new Set(Object.values(CHANNEL_CODES));
const SAFE_LANDING_VERSION_REGEX = /^[a-z0-9][a-z0-9_.-]{0,31}$/i;
const SAFE_CAMPAIGN_MAX_LEN = 150;

export const PHASE3_SECTIONS_CATALOG = Object.freeze([
  { sectionKey: 'hero', sectionOrder: 1, label: 'Oferta principal' },
  { sectionKey: 'pro_tools', sectionOrder: 2, label: 'Herramientas del Plan PRO' },
  { sectionKey: 'benefits', sectionOrder: 3, label: 'Beneficios' },
  { sectionKey: 'comparison', sectionOrder: 4, label: 'Comparativa de precios' },
  { sectionKey: 'methodology', sectionOrder: 5, label: 'Metodología' },
  { sectionKey: 'how_it_works', sectionOrder: 6, label: 'Proceso de activación' },
  { sectionKey: 'reviews', sectionOrder: 7, label: 'Opiniones' },
  { sectionKey: 'faq', sectionOrder: 8, label: 'Preguntas frecuentes' },
  { sectionKey: 'final_cta', sectionOrder: 9, label: 'Oferta final' }
]);

export const LEGACY_SECTION_LABELS = Object.freeze({
  countdown: 'Contador de oferta (legado)',
  what_you_get: 'Qué incluye (legado)'
});

export const VIDEO_PLACEMENT_LABELS = Object.freeze({
  hero_main_video: 'Vídeo principal de oferta (Hero)',
  purchase_guide_modal_video: 'Vídeo guía de compra (Modal)'
});

export const ORIGIN_TYPE_LABELS = Object.freeze({
  internal: 'Origen interno (app Aprende Marketing)',
  external: 'Origen externo o directo',
  unknown: 'Origen desconocido'
});

export const ENTRY_SOURCE_LABELS = Object.freeze({
  upgrade_modal: 'Modal de mejora (UpgradeModal)',
  dashboard_banner: 'Banner del panel (Dashboard)',
  internal_nav: 'Navegación interna',
  external: 'Referrer externo',
  direct: 'Tráfico directo',
  unknown: 'Desconocido'
});

export const DEVICE_LABELS = Object.freeze({
  mobile: 'Móvil',
  tablet: 'Tablet',
  desktop: 'Escritorio',
  unknown: 'Desconocido'
});

export const AUTH_STATE_LABELS = Object.freeze({
  authenticated_entry: 'Usuario autenticado al entrar',
  anonymous_stitched: 'Visitante anónimo autenticado después (stitched)',
  anonymous_visitor: 'Visitante anónimo'
});

const DATE_BASIS_DESCRIPTIONS = Object.freeze({
  visit:
    'Cohorte por fecha de visita (hosting_visit_sessions.first_event_at): las conversiones atribuidas a esas sesiones se contabilizan en la cohorte aunque ocurran días después dentro de la ventana de atribución.',
  purchase:
    'Corte por fecha original de compra (reported_purchase_date): agrupa compras verificadas y activaciones por su fecha comercial original sin sustituirla por la fecha de edición ni conciliación.',
  verification:
    'Corte por fecha de verificación comercial (purchase_verified_at): excluye eventos sin marca temporal acreditada de verificación (reportados aparte en dataQuality).',
  activation:
    'Corte por fecha de activación del Plan PRO (pro_activated_at).'
});

export const HOSTING_BI_DATA_LIMITATIONS = Object.freeze([
  {
    code: 'consent_coverage_boundary',
    severity: 'important',
    message:
      'Las sesiones, visualizaciones de sección, vídeos y clics solo cubren visitantes con consentimiento de analítica vigente (consent_analytics = 1 y sin revocación). Los visitantes sin consentimiento no generan telemetría comportamental.'
  },
  {
    code: 'marketing_consent_attribution_boundary',
    severity: 'important',
    message:
      'Los parámetros UTM, campañas y canales de pago solo se registran cuando el visitante otorga consentimiento de marketing. Sin consentimiento de marketing, el canal se clasifica solo por referrer no publicitario o unknown.'
  },
  {
    code: 'external_script_blockers_youtube',
    severity: 'info',
    message:
      'Si un bloqueador de scripts impide cargar la YouTube IFrame Player API, el vídeo sigue reproduciéndose normalmente en el navegador pero no emite eventos de progreso ni tiempo efectivo para esa visita.'
  },
  {
    code: 'outbound_click_not_purchase',
    severity: 'important',
    message:
      'Un clic saliente hacia DreamHost (hosting_outbound_click) mide intención comercial y nunca se contabiliza como compra verificada ni activación PRO.'
  },
  {
    code: 'direct_vs_non_direct_attribution',
    severity: 'important',
    message:
      'Solo las conversiones con compra verificada y evidencia temporal previa confirmada en /hosting (isVerifiedLandingConversion = true) entran en las tasas principales de conversión. Las conversiones inferidas, ambiguas por fecha sin hora (date_only) o no atribuidas se reportan por separado.'
  },
  {
    code: 'multi_currency_separation',
    severity: 'important',
    message:
      'Las comisiones estimadas, pendientes, aprobadas, pagadas y canceladas se agrupan estrictamente por moneda y nunca se suman entre divisas distintas.'
  },
  {
    code: 'non_linear_funnel_behavior',
    severity: 'info',
    message:
      'Los visitantes pueden interactuar en cualquier orden (por ejemplo, hacer clic en DreamHost o WhatsApp sin ver el vídeo o sin llegar a todas las secciones). Por ello cada acción reporta sesiones únicas y eventos totales de forma independiente.'
  },
  {
    code: 'faq_first_item_default_open',
    severity: 'info',
    message:
      'La pregunta faq-1 se muestra abierta por defecto en el diseño de /hosting; su evento hosting_faq_open solo se registra si el usuario la cierra y vuelve a abrir intencionalmente.'
  }
]);

const round2 = (num) => Math.round((Number(num) || 0) * 100) / 100;

/**
 * Calcula un porcentaje seguro redondeado a 2 decimales.
 * Devuelve `null` cuando el denominador es 0 o inválido para no fabricar precisión falsa.
 */
export const safeRatePct = (numerator, denominator) => {
  const den = Number(denominator);
  const num = Number(numerator);
  if (!Number.isFinite(den) || den <= 0 || !Number.isFinite(num)) return null;
  return round2((num / den) * 100);
};

const computeMedian = (values) => {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return round2((sorted[mid - 1] + sorted[mid]) / 2);
  }
  return round2(sorted[mid]);
};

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

const isMissingTableError = (err) =>
  Boolean(err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146));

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

const parseAllowedEnum = (raw, allowedSet, paramName, defaultVal = null, { normalize = 'lower' } = {}) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultVal;
  const str = String(raw).trim();
  const normalized = normalize === 'lower' ? str.toLowerCase() : normalize === 'upper' ? str.toUpperCase() : str;
  if (!allowedSet.has(normalized)) {
    throw new BiValidationError(
      `El parámetro "${paramName}" no es válido. Valores permitidos: ${Array.from(allowedSet).join(', ')}.`,
      'BI_INVALID_PARAMETER'
    );
  }
  return normalized;
};

const parseCampaignFilter = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const cleaned = String(raw).trim();
  if (cleaned.length > SAFE_CAMPAIGN_MAX_LEN) {
    throw new BiValidationError(
      `El parámetro "campaign" no puede superar ${SAFE_CAMPAIGN_MAX_LEN} caracteres.`,
      'BI_INVALID_PARAMETER'
    );
  }
  if (/[\u0000-\u001f\u007f]/.test(cleaned)) {
    throw new BiValidationError(
      'El parámetro "campaign" contiene caracteres no permitidos.',
      'BI_INVALID_PARAMETER'
    );
  }
  return cleaned;
};

const parseLandingVersionFilter = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const cleaned = String(raw).trim();
  if (!SAFE_LANDING_VERSION_REGEX.test(cleaned)) {
    throw new BiValidationError(
      'El parámetro "landingVersion" contiene un formato no válido.',
      'BI_INVALID_PARAMETER'
    );
  }
  return cleaned;
};

const parsePagePathFilter = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  let cleaned = String(raw).trim().toLowerCase();
  if (cleaned === 'hosting') cleaned = '/hosting';
  if (cleaned === 'oferta') cleaned = '/oferta';
  if (!ALLOWED_PAGE_PATHS.has(cleaned)) {
    throw new BiValidationError(
      'El parámetro "pagePath" solo admite "/hosting" o "/oferta".',
      'BI_INVALID_PARAMETER'
    );
  }
  return cleaned;
};

/**
 * Parsea y valida todos los filtros admitidos por los 3 endpoints `/api/bi/v1/hosting/*`.
 */
export const parseHostingBiFilters = (query = {}) => {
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

  const dateBasis = parseAllowedEnum(
    query.dateBasis ?? query.dateField,
    ALLOWED_DATE_BASIS_SET,
    'dateBasis',
    'visit'
  );
  const channel = parseAllowedEnum(query.channel, VALID_CHANNEL_SET, 'channel', null);
  const campaign = parseCampaignFilter(query.campaign);
  const device = parseAllowedEnum(query.device, ALLOWED_DEVICE_SET, 'device', null);
  const landingVersion = parseLandingVersionFilter(query.landingVersion);
  const pagePath = parsePagePathFilter(query.pagePath ?? query.route);
  const entrySource = parseAllowedEnum(query.entrySource, ALLOWED_ENTRY_SOURCES, 'entrySource', null);

  return {
    from,
    to,
    fromSql: from ? `${from} 00:00:00` : null,
    toSql: to ? `${to} 23:59:59` : null,
    dateBasis,
    dateBasisDescription: DATE_BASIS_DESCRIPTIONS[dateBasis],
    channel,
    campaign,
    device,
    landingVersion,
    pagePath,
    entrySource,
    hasSessionDimensionFilter: Boolean(channel || campaign || device || landingVersion || pagePath || entrySource)
  };
};

const buildSessionFilterClauses = (filters, alias = 's', { includeDateWindow = true } = {}) => {
  const conditions = [
    `${alias}.consent_analytics = 1`,
    `${alias}.consent_revoked_at IS NULL`
  ];
  const params = [];

  if (includeDateWindow && filters.fromSql) {
    conditions.push(`${alias}.first_event_at >= ?`);
    params.push(filters.fromSql);
  }
  if (includeDateWindow && filters.toSql) {
    conditions.push(`${alias}.first_event_at <= ?`);
    params.push(filters.toSql);
  }
  if (filters.channel) {
    conditions.push(`${alias}.channel_code = ?`);
    params.push(filters.channel);
  }
  if (filters.campaign) {
    conditions.push(`(LOWER(${alias}.utm_campaign) = LOWER(?) OR LOWER(${alias}.campaign_id) = LOWER(?))`);
    params.push(filters.campaign, filters.campaign);
  }
  if (filters.device) {
    conditions.push(`${alias}.device_type = ?`);
    params.push(filters.device);
  }
  if (filters.landingVersion) {
    conditions.push(`${alias}.landing_version = ?`);
    params.push(filters.landingVersion);
  }
  if (filters.pagePath) {
    conditions.push(`${alias}.page_path = ?`);
    params.push(filters.pagePath);
  }
  if (filters.entrySource) {
    conditions.push(`${alias}.entry_source = ?`);
    params.push(filters.entrySource);
  }

  return {
    whereSql: conditions.join(' AND '),
    params
  };
};

const resolveOriginType = (entrySource) => {
  const src = String(entrySource || 'unknown').toLowerCase();
  if (src === 'upgrade_modal' || src === 'dashboard_banner' || src === 'internal_nav') {
    return 'internal';
  }
  if (src === 'external' || src === 'direct') {
    return 'external';
  }
  return 'unknown';
};

const resolveSessionAuthState = (session) => {
  if (Number(session.is_authenticated_entry) === 1) return 'authenticated_entry';
  if (session.user_id !== null && session.user_id !== undefined) return 'anonymous_stitched';
  return 'anonymous_visitor';
};

/**
 * Clasifica un evento comercial autoritativo (`dreamhost_purchase_confirmed` o `hosting_pro_activated`)
 * en uno de 4 niveles mutuamente excluyentes:
 * - `direct_attributed`: conversión verificada con evidencia previa confirmada en `/hosting`.
 * - `inferred`: atribución o vínculo inferido (p. ej. `inferred_admin_window` o visita previa sin verificación directa).
 * - `ambiguous`: coincidencia del mismo día sin hora acreditada (`date_only`).
 * - `unattributed_or_unknown`: sin sesión previa de `/hosting`, desconocida o consentimiento revocado.
 */
export const classifyConversionAttributionTier = (eventRow, meta) => {
  const eventName = String(eventRow.event_name || '');
  const matchMethod = String(meta.attributionMatchMethod || '');
  const temporalStatus = String(meta.temporalOrderStatus || '');
  const linkageType = String(meta.linkageType || '');
  const consentRevoked = Boolean(meta.consentAnalyticsRevoked);
  const hasSession = Boolean(eventRow.visit_session_id) && !consentRevoked;

  if (consentRevoked || !hasSession || matchMethod === ATTRIBUTION_MATCH_METHODS.UNATTRIBUTED_TO_HOSTING || matchMethod === ATTRIBUTION_MATCH_METHODS.CONSENT_REVOKED) {
    return {
      tier: 'unattributed_or_unknown',
      confidence: ATTRIBUTION_CONFIDENCE_LEVELS.NONE,
      subType: consentRevoked ? 'consent_revoked' : 'unattributed'
    };
  }

  if (
    temporalStatus === TEMPORAL_ORDER_STATUSES.AMBIGUOUS_SAME_DAY_DATE_ONLY ||
    matchMethod === ATTRIBUTION_MATCH_METHODS.SAME_DAY_OUTBOUND_CLICK_AMBIGUOUS ||
    matchMethod === ATTRIBUTION_MATCH_METHODS.SAME_DAY_VISIT_AMBIGUOUS
  ) {
    return {
      tier: 'ambiguous',
      confidence: ATTRIBUTION_CONFIDENCE_LEVELS.LOW,
      subType: matchMethod || 'ambiguous_same_day_date_only'
    };
  }

  if (eventName === 'hosting_pro_activated' && linkageType === PRO_LINKAGE_TYPES.INFERRED_ADMIN_WINDOW) {
    return {
      tier: 'inferred',
      confidence: String(meta.attributionConfidence || ATTRIBUTION_CONFIDENCE_LEVELS.LOW),
      subType: 'inferred_admin_window'
    };
  }

  if (meta.isVerifiedLandingConversion === true) {
    const isHighOutbound =
      matchMethod === ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE ||
      matchMethod === ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_USER ||
      meta.attributionConfidence === ATTRIBUTION_CONFIDENCE_LEVELS.HIGH;

    return {
      tier: 'direct_attributed',
      confidence: isHighOutbound ? ATTRIBUTION_CONFIDENCE_LEVELS.HIGH : ATTRIBUTION_CONFIDENCE_LEVELS.MEDIUM,
      subType: isHighOutbound ? 'high_confidence_outbound_click' : 'medium_confidence_prior_visit'
    };
  }

  // Sesión vinculada pero sin verificación plena (p. ej. activación ligada a operación aún no verificada)
  return {
    tier: 'inferred',
    confidence: String(meta.attributionConfidence || ATTRIBUTION_CONFIDENCE_LEVELS.LOW),
    subType: 'non_verified_linked_session'
  };
};

const extractConversionCommercialDate = (eventRow, meta, dateBasis) => {
  if (dateBasis === 'purchase') {
    return (
      normalizeSqlDateOnly(eventRow.reported_purchase_date) ||
      normalizeSqlDateOnly(eventRow.dh_reported_purchase_date) ||
      normalizeSqlDateOnly(meta.reportedPurchaseDate) ||
      toDateKeyUtc(eventRow.occurred_at)
    );
  }
  if (dateBasis === 'verification') {
    // Nunca inventar fecha de verificación si no existe evidencia acreditada
    return (
      toDateKeyUtc(eventRow.purchase_verified_at) ||
      toDateKeyUtc(meta.purchaseVerifiedAt) ||
      null
    );
  }
  if (dateBasis === 'activation') {
    return (
      toDateKeyUtc(eventRow.pro_activated_at) ||
      toDateKeyUtc(meta.proActivatedAt) ||
      (eventRow.event_name === 'hosting_pro_activated' ? toDateKeyUtc(eventRow.occurred_at) : null)
    );
  }
  // dateBasis === 'visit'
  if (eventRow.session_first_event_at) {
    return toDateKeyUtc(eventRow.session_first_event_at);
  }
  return (
    normalizeSqlDateOnly(eventRow.reported_purchase_date) ||
    toDateKeyUtc(eventRow.occurred_at)
  );
};

const isDateInRange = (dateKey, from, to) => {
  if (!from && !to) return true;
  if (!dateKey) return false;
  if (from && dateKey < from) return false;
  if (to && dateKey > to) return false;
  return true;
};

const resolveMoneyNumber = (val) => {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? round2(n) : null;
};

export const extractCommissionDetails = (eventRow, meta) => {
  const currencyRaw = eventRow.dh_currency || meta.currency || 'USD';
  const currency = String(currencyRaw).trim().toUpperCase() || 'USD';

  const commissionStatus = String(
    eventRow.dh_commission_status || meta.commissionStatus || 'pending'
  )
    .trim()
    .toLowerCase();

  const estimatedCommission =
    resolveMoneyNumber(eventRow.dh_estimated_commission) ??
    resolveMoneyNumber(meta.estimatedCommission) ??
    0;

  const actualCommission =
    resolveMoneyNumber(eventRow.dh_actual_commission) ??
    resolveMoneyNumber(meta.actualCommission);

  const isPaid = commissionStatus === 'paid';
  const isApproved = commissionStatus === 'approved';
  const isCancelled = commissionStatus === 'cancelled';
  const isPending = !isPaid && !isApproved && !isCancelled;

  const approvedUnpaidAmount = isApproved ? (actualCommission ?? estimatedCommission ?? 0) : 0;
  const paidAmount = isPaid && actualCommission !== null && actualCommission > 0 ? actualCommission : 0;

  return {
    currency,
    commissionStatus,
    isPending,
    isApproved,
    isPaid,
    isCancelled,
    estimatedAmount: isCancelled ? 0 : estimatedCommission,
    cancelledEstimatedAmount: isCancelled ? estimatedCommission : 0,
    pendingAmount: isPending ? estimatedCommission : 0,
    approvedUnpaidAmount,
    paidAmount
  };
};

export const aggregateCommissionsByCurrency = (purchaseEntries) => {
  const map = new Map();

  for (const entry of purchaseEntries) {
    const info = extractCommissionDetails(entry.row, entry.meta);
    if (!map.has(info.currency)) {
      map.set(info.currency, {
        currency: info.currency,
        verifiedPurchasesCount: 0,
        estimated: { count: 0, amount: 0 },
        pending: { count: 0, amount: 0 },
        approved: { count: 0, amount: 0 },
        paid: { count: 0, amount: 0 },
        approvedOrPaidTotalAmount: 0,
        cancelled: { count: 0, estimatedAmountLost: 0 }
      });
    }
    const bucket = map.get(info.currency);
    bucket.verifiedPurchasesCount += 1;

    if (info.isCancelled) {
      bucket.cancelled.count += 1;
      bucket.cancelled.estimatedAmountLost = round2(
        bucket.cancelled.estimatedAmountLost + info.cancelledEstimatedAmount
      );
    } else {
      bucket.estimated.count += 1;
      bucket.estimated.amount = round2(bucket.estimated.amount + info.estimatedAmount);
    }

    if (info.isPending) {
      bucket.pending.count += 1;
      bucket.pending.amount = round2(bucket.pending.amount + info.pendingAmount);
    } else if (info.isApproved) {
      bucket.approved.count += 1;
      bucket.approved.amount = round2(bucket.approved.amount + info.approvedUnpaidAmount);
      bucket.approvedOrPaidTotalAmount = round2(
        bucket.approvedOrPaidTotalAmount + info.approvedUnpaidAmount
      );
    } else if (info.isPaid) {
      bucket.paid.count += 1;
      bucket.paid.amount = round2(bucket.paid.amount + info.paidAmount);
      bucket.approvedOrPaidTotalAmount = round2(bucket.approvedOrPaidTotalAmount + info.paidAmount);
    }
  }

  return Array.from(map.values()).sort((a, b) => a.currency.localeCompare(b.currency));
};

/**
 * Deduplica compras verificadas por `dreamhost_operation_id` (o `event_uid`)
 * y activaciones PRO por `pro_subscription_id` (priorizando vínculo explícito sobre inferido)
 * para garantizar cero doble conteo incluso ante inconsistencias históricas.
 */
export const deduplicateBackendCommercialEvents = (rawEvents) => {
  const purchaseByKey = new Map();
  const proByKey = new Map();

  for (const row of rawEvents) {
    const meta = parseJsonSafe(row.metadata_json);
    if (String(row.event_status || 'active') !== 'active') continue;
    if (String(row.event_source || '') !== 'backend') continue;

    if (row.event_name === 'dreamhost_purchase_confirmed') {
      if (meta.isPurchaseVerified === false) continue;
      if (
        row.dh_verification_status &&
        String(row.dh_verification_status).toLowerCase() !== 'verified'
      ) {
        continue;
      }
      const key = row.dreamhost_operation_id ? `op:${row.dreamhost_operation_id}` : `uid:${row.event_uid}`;
      if (!purchaseByKey.has(key)) {
        purchaseByKey.set(key, {
          row,
          meta,
          classification: classifyConversionAttributionTier(row, meta)
        });
      }
    } else if (row.event_name === 'hosting_pro_activated') {
      if (meta.isCountableActivation === false) continue;
      const key = row.pro_subscription_id
        ? `sub:${row.pro_subscription_id}`
        : row.dreamhost_operation_id
          ? `op:${row.dreamhost_operation_id}`
          : `uid:${row.event_uid}`;
      const candidate = {
        row,
        meta,
        classification: classifyConversionAttributionTier(row, meta)
      };
      const existing = proByKey.get(key);
      if (!existing) {
        proByKey.set(key, candidate);
      } else {
        // Priorizar siempre vínculo explícito / directo sobre inferido
        const rank = (item) => {
          if (item.classification.tier === 'direct_attributed') return 4;
          if (item.meta.linkageType === PRO_LINKAGE_TYPES.EXPLICIT_OPERATION_LINK) return 3;
          if (item.classification.tier === 'ambiguous') return 2;
          return 1;
        };
        if (rank(candidate) > rank(existing)) {
          proByKey.set(key, candidate);
        }
      }
    }
  }

  return {
    purchases: Array.from(purchaseByKey.values()),
    proActivations: Array.from(proByKey.values())
  };
};

const getPurchaseOperationKey = (entry) => {
  if (!entry || !entry.row) return null;
  if (entry.row.dreamhost_operation_id !== null && entry.row.dreamhost_operation_id !== undefined) {
    return `op:${entry.row.dreamhost_operation_id}`;
  }
  return entry.row.event_uid ? `uid:${entry.row.event_uid}` : null;
};

const isClickLinkedDirectPurchase = (entry) => {
  if (!entry || entry.classification?.tier !== 'direct_attributed') return false;
  const meta = entry.meta || {};
  const matchMethod = String(meta.attributionMatchMethod || '').toLowerCase();
  if (
    matchMethod === ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE ||
    matchMethod === ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_USER
  ) {
    return true;
  }
  if (meta.outboundClickEventUid) {
    return true;
  }
  if (matchMethod === ATTRIBUTION_MATCH_METHODS.PRIOR_HOSTING_VISIT_ONLY) {
    return false;
  }
  return entry.classification.subType === 'high_confidence_outbound_click';
};

const buildActiveProActivationLookup = (proActivationEntries = []) => {
  const byOperationId = new Set();
  const bySubscriptionId = new Set();

  for (const entry of proActivationEntries) {
    if (!entry || !entry.row) continue;
    const isLinkedDirect =
      entry.classification?.tier === 'direct_attributed' ||
      entry.meta?.linkageType === PRO_LINKAGE_TYPES.EXPLICIT_OPERATION_LINK;
    if (!isLinkedDirect) continue;

    if (entry.row.dreamhost_operation_id !== null && entry.row.dreamhost_operation_id !== undefined) {
      byOperationId.add(String(entry.row.dreamhost_operation_id));
    }
    if (
      entry.row.pro_subscription_id !== null &&
      entry.row.pro_subscription_id !== undefined &&
      (entry.row.dreamhost_operation_id === null || entry.row.dreamhost_operation_id === undefined)
    ) {
      bySubscriptionId.add(String(entry.row.pro_subscription_id));
    }
  }

  return { byOperationId, bySubscriptionId };
};

const hasLinkedProActivationForPurchase = (purchaseEntry, activeProLookup) => {
  if (!purchaseEntry || !purchaseEntry.row || !activeProLookup) return false;
  const opId = purchaseEntry.row.dreamhost_operation_id;
  if (opId !== null && opId !== undefined && activeProLookup.byOperationId.has(String(opId))) {
    return true;
  }
  const subId = purchaseEntry.row.pro_subscription_id;
  if (subId !== null && subId !== undefined && activeProLookup.bySubscriptionId.has(String(subId))) {
    return true;
  }
  return false;
};

/**
 * Carga de datos compartida (solo lectura, parametrizada, cero PII).
 */
const loadHostingBiDataset = async (filters, dbPool = pool, { includeFrontendEvents = true, includeBackendEvents = true } = {}) => {
  const sessionFilter = buildSessionFilterClauses(filters, 's', { includeDateWindow: true });

  let sessions = [];
  let sessionsTruncated = false;
  let excludedRevokedSessionsCount = 0;
  let tablesInitialized = true;

  try {
    const [sessionRows] = await dbPool.query(
      `SELECT
        s.visit_session_id,
        s.visitor_id,
        s.user_id,
        s.page_path,
        s.entry_source,
        s.landing_version,
        s.channel_code,
        s.utm_campaign,
        s.campaign_id,
        s.device_type,
        s.viewport_bucket,
        s.consent_analytics,
        s.consent_marketing,
        s.is_authenticated_entry,
        s.video_started,
        s.max_video_progress_pct,
        s.effective_video_watch_sec,
        s.video_completed,
        s.max_section_depth,
        s.cta_clicks_count,
        s.whatsapp_clicks_count,
        s.faq_opens_count,
        s.outbound_clicks_count,
        s.first_event_at,
        s.stitched_at,
        ua.acquisition_channel AS user_acquisition_channel,
        ua.consent_status AS user_attribution_consent_status
       FROM hosting_visit_sessions s
       LEFT JOIN user_attribution ua ON ua.user_id = s.user_id
       WHERE ${sessionFilter.whereSql}
       ORDER BY s.first_event_at ASC
       LIMIT ?`,
      [...sessionFilter.params, BI_MAX_AGGREGATION_ROWS + 1]
    );

    if (sessionRows.length > BI_MAX_AGGREGATION_ROWS) {
      sessionsTruncated = true;
      sessions = sessionRows.slice(0, BI_MAX_AGGREGATION_ROWS);
    } else {
      sessions = sessionRows;
    }

    // Contar sesiones excluidas por revocación/falta de consentimiento dentro del rango para transparencia
    const revConditions = ['(s.consent_analytics = 0 OR s.consent_revoked_at IS NOT NULL)'];
    const revParams = [];
    if (filters.fromSql) {
      revConditions.push('s.first_event_at >= ?');
      revParams.push(filters.fromSql);
    }
    if (filters.toSql) {
      revConditions.push('s.first_event_at <= ?');
      revParams.push(filters.toSql);
    }
    const [revRows] = await dbPool.query(
      `SELECT COUNT(*) AS total FROM hosting_visit_sessions s WHERE ${revConditions.join(' AND ')}`,
      revParams
    );
    excludedRevokedSessionsCount = Number(revRows?.[0]?.total || 0);
  } catch (err) {
    if (isMissingTableError(err)) {
      tablesInitialized = false;
      return {
        tablesInitialized: false,
        sessions: [],
        frontendEvents: [],
        backendPurchases: [],
        backendProActivations: [],
        allActiveProActivations: [],
        excludedRevokedSessionsCount: 0,
        missingVerificationTimestampCount: 0,
        truncated: false
      };
    }
    throw err;
  }

  let frontendEvents = [];
  let frontendTruncated = false;

  if (includeFrontendEvents && sessions.length > 0) {
    const [evRows] = await dbPool.query(
      `SELECT
        e.event_uid,
        e.event_name,
        e.occurred_at,
        e.visit_session_id,
        e.page_path,
        e.landing_version,
        e.element_key,
        e.numeric_value,
        e.metadata_json
       FROM hosting_commercial_events e
       INNER JOIN hosting_visit_sessions s ON s.visit_session_id = e.visit_session_id
       WHERE e.event_source = 'frontend'
         AND e.event_status = 'active'
         AND ${sessionFilter.whereSql}
       ORDER BY e.occurred_at ASC
       LIMIT ?`,
      [...sessionFilter.params, BI_MAX_AGGREGATION_ROWS * 4 + 1]
    );
    if (evRows.length > BI_MAX_AGGREGATION_ROWS * 4) {
      frontendTruncated = true;
      frontendEvents = evRows.slice(0, BI_MAX_AGGREGATION_ROWS * 4);
    } else {
      frontendEvents = evRows;
    }
  }

  let backendPurchases = [];
  let backendProActivations = [];
  let allActiveProActivations = [];
  let backendTruncated = false;
  let missingVerificationTimestampCount = 0;

  if (includeBackendEvents) {
    const [rawBackendRows] = await dbPool.query(
      `SELECT
        e.event_uid,
        e.event_name,
        e.event_source,
        e.event_status,
        e.occurred_at,
        e.reported_purchase_date,
        e.purchase_verified_at,
        e.pro_activated_at,
        e.visit_session_id,
        e.user_id,
        e.dreamhost_operation_id,
        e.pro_subscription_id,
        e.page_path,
        e.landing_version,
        e.metadata_json,
        s.first_event_at AS session_first_event_at,
        s.page_path AS session_page_path,
        s.entry_source AS session_entry_source,
        s.landing_version AS session_landing_version,
        s.channel_code AS session_channel_code,
        s.utm_campaign AS session_utm_campaign,
        s.campaign_id AS session_campaign_id,
        s.device_type AS session_device_type,
        s.is_authenticated_entry AS session_is_authenticated_entry,
        s.consent_analytics AS session_consent_analytics,
        s.consent_marketing AS session_consent_marketing,
        s.consent_revoked_at AS session_consent_revoked_at,
        dh.reported_purchase_date AS dh_reported_purchase_date,
        dh.purchase_verification_status AS dh_verification_status,
        dh.commission_status AS dh_commission_status,
        dh.estimated_commission AS dh_estimated_commission,
        dh.actual_commission AS dh_actual_commission,
        dh.currency AS dh_currency,
        ua.acquisition_channel AS user_acquisition_channel,
        ua.consent_status AS user_attribution_consent_status
       FROM hosting_commercial_events e
       LEFT JOIN hosting_visit_sessions s ON s.visit_session_id = e.visit_session_id
       LEFT JOIN dreamhost_operations dh ON dh.id = e.dreamhost_operation_id
       LEFT JOIN user_attribution ua ON ua.user_id = e.user_id
       WHERE e.event_source = 'backend'
         AND e.event_status = 'active'
         AND e.event_name IN ('dreamhost_purchase_confirmed', 'hosting_pro_activated')
       ORDER BY e.occurred_at ASC
       LIMIT ?`,
      [BI_MAX_AGGREGATION_ROWS + 1]
    );

    let boundedBackend = rawBackendRows;
    if (rawBackendRows.length > BI_MAX_AGGREGATION_ROWS) {
      backendTruncated = true;
      boundedBackend = rawBackendRows.slice(0, BI_MAX_AGGREGATION_ROWS);
    }

    const deduped = deduplicateBackendCommercialEvents(boundedBackend);
    const matchedSessionIds = new Set(sessions.map((s) => s.visit_session_id));

    const matchesSessionDimensionFilters = (entry) => {
      const row = entry.row;
      if (!filters.hasSessionDimensionFilter) return true;
      // Si se filtró por dimensiones específicas de sesión (device, pagePath, channel, campaign, etc.)
      // solo incluimos conversiones cuya sesión asociada cumpla esos filtros
      if (!row.visit_session_id) return false;
      if (row.session_consent_revoked_at || Number(row.session_consent_analytics) === 0) return false;

      if (filters.channel && String(row.session_channel_code || '') !== filters.channel) return false;
      if (filters.campaign) {
        const cmp = filters.campaign.toLowerCase();
        const utmCmp = String(row.session_utm_campaign || '').toLowerCase();
        const cmpId = String(row.session_campaign_id || '').toLowerCase();
        if (utmCmp !== cmp && cmpId !== cmp) return false;
      }
      if (filters.device && String(row.session_device_type || '') !== filters.device) return false;
      if (
        filters.landingVersion &&
        String(row.session_landing_version || row.landing_version || '') !== filters.landingVersion
      ) {
        return false;
      }
      if (
        filters.pagePath &&
        String(row.session_page_path || row.page_path || '') !== filters.pagePath
      ) {
        return false;
      }
      if (filters.entrySource && String(row.session_entry_source || '') !== filters.entrySource) {
        return false;
      }
      return true;
    };

    const filterCommercialEntry = (entry) => {
      if (!matchesSessionDimensionFilters(entry)) return false;

      if (filters.dateBasis === 'visit') {
        if (entry.row.visit_session_id && matchedSessionIds.has(entry.row.visit_session_id)) {
          return true;
        }
        // Conversiones no vinculadas a ninguna sesión (o de consentimiento revocado) se filtran por su fecha comercial
        if (!entry.row.visit_session_id || entry.meta.consentAnalyticsRevoked) {
          if (filters.hasSessionDimensionFilter) return false;
          const fallbackDate = extractConversionCommercialDate(entry.row, entry.meta, 'purchase');
          return isDateInRange(fallbackDate, filters.from, filters.to);
        }
        return false;
      }

      if (filters.dateBasis === 'verification') {
        const verDate = extractConversionCommercialDate(entry.row, entry.meta, 'verification');
        if (!verDate) {
          if (entry.row.event_name === 'dreamhost_purchase_confirmed') {
            missingVerificationTimestampCount += 1;
          }
          return false;
        }
        return isDateInRange(verDate, filters.from, filters.to);
      }

      const commDate = extractConversionCommercialDate(entry.row, entry.meta, filters.dateBasis);
      return isDateInRange(commDate, filters.from, filters.to);
    };

    allActiveProActivations = deduped.proActivations;
    backendPurchases = deduped.purchases.filter(filterCommercialEntry);
    backendProActivations = deduped.proActivations.filter(filterCommercialEntry);
  }

  return {
    tablesInitialized,
    sessions,
    frontendEvents,
    backendPurchases,
    backendProActivations,
    allActiveProActivations,
    excludedRevokedSessionsCount,
    missingVerificationTimestampCount,
    truncated: sessionsTruncated || frontendTruncated || backendTruncated
  };
};

const summarizeConversionTiers = (entries) => {
  const result = {
    directAttributed: {
      total: 0,
      uniqueUsers: 0,
      uniqueSessions: 0,
      highConfidenceOutboundClick: 0,
      mediumConfidencePriorVisit: 0
    },
    inferred: { total: 0, uniqueUsers: 0 },
    ambiguous: { total: 0, uniqueUsers: 0 },
    unattributedOrUnknown: { total: 0, uniqueUsers: 0 }
  };

  const directUsers = new Set();
  const directSessions = new Set();
  const inferredUsers = new Set();
  const ambiguousUsers = new Set();
  const unattributedUsers = new Set();

  for (const entry of entries) {
    const tier = entry.classification.tier;
    const uid = entry.row.user_id;
    const sid = entry.row.visit_session_id;

    if (tier === 'direct_attributed') {
      result.directAttributed.total += 1;
      if (uid) directUsers.add(uid);
      if (sid) directSessions.add(sid);
      if (entry.classification.subType === 'high_confidence_outbound_click') {
        result.directAttributed.highConfidenceOutboundClick += 1;
      } else {
        result.directAttributed.mediumConfidencePriorVisit += 1;
      }
    } else if (tier === 'inferred') {
      result.inferred.total += 1;
      if (uid) inferredUsers.add(uid);
    } else if (tier === 'ambiguous') {
      result.ambiguous.total += 1;
      if (uid) ambiguousUsers.add(uid);
    } else {
      result.unattributedOrUnknown.total += 1;
      if (uid) unattributedUsers.add(uid);
    }
  }

  result.directAttributed.uniqueUsers = directUsers.size;
  result.directAttributed.uniqueSessions = directSessions.size;
  result.inferred.uniqueUsers = inferredUsers.size;
  result.ambiguous.uniqueUsers = ambiguousUsers.size;
  result.unattributedOrUnknown.uniqueUsers = unattributedUsers.size;

  return result;
};

const buildFiltersAppliedMeta = (filters) => ({
  from: filters.from,
  to: filters.to,
  dateBasis: filters.dateBasis,
  dateBasisDescription: filters.dateBasisDescription,
  sessionDateColumn: 'hosting_visit_sessions.first_event_at',
  conversionDateColumn:
    filters.dateBasis === 'visit'
      ? 'hosting_visit_sessions.first_event_at (cohorte de visita)'
      : filters.dateBasis === 'purchase'
        ? 'COALESCE(reported_purchase_date, DATE(occurred_at))'
        : filters.dateBasis === 'verification'
          ? 'purchase_verified_at'
          : 'COALESCE(pro_activated_at, occurred_at)',
  channel: filters.channel,
  campaign: filters.campaign,
  device: filters.device,
  landingVersion: filters.landingVersion,
  pagePath: filters.pagePath,
  entrySource: filters.entrySource
});

/**
 * 1. GET /api/bi/v1/hosting/funnel
 */
export const getBiHostingFunnel = async (query = {}, dbPool = pool) => {
  const filters = parseHostingBiFilters(query);
  const data = await loadHostingBiDataset(filters, dbPool, {
    includeFrontendEvents: true,
    includeBackendEvents: true
  });

  const totalSessions = data.sessions.length;
  const uniqueVisitors = new Set();
  const authenticatedUsers = new Set();
  let sessionsWithoutVisitorId = 0;
  let authenticatedSessions = 0;
  let anonymousSessions = 0;
  let stitchedSessions = 0;

  const dailyMap = new Map();
  const ensureDaily = (dateKey) => {
    if (!dateKey) return null;
    if (!dailyMap.has(dateKey)) {
      dailyMap.set(dateKey, {
        date: dateKey,
        sessions: 0,
        visitorSet: new Set(),
        userSet: new Set(),
        videoStartSessionSet: new Set(),
        videoCompleteSessionSet: new Set(),
        dreamhostClickSessionSet: new Set(),
        dreamhostClickEvents: 0,
        whatsappClickSessionSet: new Set(),
        whatsappClickEvents: 0,
        verifiedPurchasesAttributed: 0,
        proActivationsAttributed: 0
      });
    }
    return dailyMap.get(dateKey);
  };

  const sessionDateById = new Map();

  for (const s of data.sessions) {
    if (s.visitor_id) uniqueVisitors.add(s.visitor_id);
    else sessionsWithoutVisitorId += 1;

    if (s.user_id !== null && s.user_id !== undefined) {
      authenticatedUsers.add(s.user_id);
      authenticatedSessions += 1;
      if (Number(s.is_authenticated_entry) === 0) {
        stitchedSessions += 1;
      }
    } else {
      anonymousSessions += 1;
    }

    const dKey = toDateKeyUtc(s.first_event_at);
    sessionDateById.set(s.visit_session_id, dKey);
    const day = ensureDaily(dKey);
    if (day) {
      day.sessions += 1;
      if (s.visitor_id) day.visitorSet.add(s.visitor_id);
      if (s.user_id) day.userSet.add(s.user_id);
    }
  }

  // Contadores de eventos totales vs sesiones únicas (embudo no lineal)
  const actionSets = {
    pageViews: new Set(),
    videoStarts: new Set(),
    videoProgress25: new Set(),
    videoProgress50: new Set(),
    videoProgress75: new Set(),
    videoCompletes: new Set(),
    ctaClicks: new Set(),
    whatsappClicks: new Set(),
    faqOpens: new Set(),
    dreamhostOutboundClicks: new Set()
  };
  const actionTotals = {
    pageViews: 0,
    videoStarts: 0,
    videoProgress25: 0,
    videoProgress50: 0,
    videoProgress75: 0,
    videoCompletes: 0,
    ctaClicks: 0,
    whatsappClicks: 0,
    faqOpens: 0,
    dreamhostOutboundClicks: 0
  };

  for (const ev of data.frontendEvents) {
    const sid = ev.visit_session_id;
    const meta = parseJsonSafe(ev.metadata_json);
    const dayKey = sessionDateById.get(sid) || toDateKeyUtc(ev.occurred_at);
    const day = ensureDaily(dayKey);

    switch (ev.event_name) {
      case 'hosting_page_view':
        actionTotals.pageViews += 1;
        if (sid) actionSets.pageViews.add(sid);
        break;
      case 'hosting_video_start':
        actionTotals.videoStarts += 1;
        if (sid) {
          actionSets.videoStarts.add(sid);
          if (day) day.videoStartSessionSet.add(sid);
        }
        break;
      case 'hosting_video_progress': {
        const milestone = Number(meta.milestonePct ?? ev.numeric_value);
        if (milestone === 25) {
          actionTotals.videoProgress25 += 1;
          if (sid) actionSets.videoProgress25.add(sid);
        } else if (milestone === 50) {
          actionTotals.videoProgress50 += 1;
          if (sid) actionSets.videoProgress50.add(sid);
        } else if (milestone === 75) {
          actionTotals.videoProgress75 += 1;
          if (sid) actionSets.videoProgress75.add(sid);
        }
        break;
      }
      case 'hosting_video_complete':
        actionTotals.videoCompletes += 1;
        if (sid) {
          actionSets.videoCompletes.add(sid);
          if (day) day.videoCompleteSessionSet.add(sid);
        }
        break;
      case 'hosting_cta_click':
        actionTotals.ctaClicks += 1;
        if (sid) actionSets.ctaClicks.add(sid);
        break;
      case 'hosting_whatsapp_click':
        actionTotals.whatsappClicks += 1;
        if (sid) {
          actionSets.whatsappClicks.add(sid);
          if (day) {
            day.whatsappClickSessionSet.add(sid);
            day.whatsappClickEvents += 1;
          }
        }
        break;
      case 'hosting_faq_open':
        actionTotals.faqOpens += 1;
        if (sid) actionSets.faqOpens.add(sid);
        break;
      case 'hosting_outbound_click':
        actionTotals.dreamhostOutboundClicks += 1;
        if (sid) {
          actionSets.dreamhostOutboundClicks.add(sid);
          if (day) {
            day.dreamhostClickSessionSet.add(sid);
            day.dreamhostClickEvents += 1;
          }
        }
        break;
      default:
        break;
    }
  }

  // Fallback seguro si alguna sesión histórica tuviera banderas materializadas sin filas de evento frontend
  for (const s of data.sessions) {
    const sid = s.visit_session_id;
    const day = ensureDaily(sessionDateById.get(sid));
    if (Number(s.video_started) === 1 && !actionSets.videoStarts.has(sid)) {
      actionSets.videoStarts.add(sid);
      if (day) day.videoStartSessionSet.add(sid);
    }
    if (Number(s.video_completed) === 1 && !actionSets.videoCompletes.has(sid)) {
      actionSets.videoCompletes.add(sid);
      if (day) day.videoCompleteSessionSet.add(sid);
    }
    if (Number(s.outbound_clicks_count || 0) > 0 && !actionSets.dreamhostOutboundClicks.has(sid)) {
      actionSets.dreamhostOutboundClicks.add(sid);
      if (day) day.dreamhostClickSessionSet.add(sid);
    }
  }

  const verifiedPurchasesSummary = summarizeConversionTiers(data.backendPurchases);
  const proActivationsSummary = summarizeConversionTiers(data.backendProActivations);

  const directPurchases = data.backendPurchases.filter(
    (p) => p.classification.tier === 'direct_attributed'
  );
  const nonDirectPurchases = data.backendPurchases.filter(
    (p) => p.classification.tier !== 'direct_attributed'
  );
  const directProActivations = data.backendProActivations.filter(
    (a) => a.classification.tier === 'direct_attributed'
  );

  for (const p of directPurchases) {
    const dKey = extractConversionCommercialDate(p.row, p.meta, filters.dateBasis);
    const day = ensureDaily(dKey);
    if (day) day.verifiedPurchasesAttributed += 1;
  }

  for (const a of directProActivations) {
    const dKey = extractConversionCommercialDate(a.row, a.meta, filters.dateBasis);
    const day = ensureDaily(dKey);
    if (day) day.proActivationsAttributed += 1;
  }

  const isVisitCohort = filters.dateBasis === 'visit';
  const hasVerifiedPurchaseCohort =
    filters.dateBasis === 'visit' ||
    filters.dateBasis === 'purchase' ||
    filters.dateBasis === 'verification';
  const conversionRateBasis = isVisitCohort ? 'visit_cohort' : 'period_ratio_non_cohort';
  const videoStartSessions = actionSets.videoStarts.size;
  const outboundClickSessions = actionSets.dreamhostOutboundClicks.size;
  const directPurchaseTotal = verifiedPurchasesSummary.directAttributed.total;
  const directProTotal = proActivationsSummary.directAttributed.total;

  // Conjuntos exactos de sesiones y operaciones para tasas de conversión consistentes (sin clamping artificial)
  const cohortSessionIdSet = new Set(data.sessions.map((s) => s.visit_session_id));
  const directPurchaseSessionIdSet = new Set();
  const clickLinkedPurchaseSessionIdSet = new Set();
  const directProSessionIdSet = new Set();
  const directPurchaseOpKeys = new Set();
  const directPurchaseWithProOpKeys = new Set();
  const activeProLookup = buildActiveProActivationLookup(data.allActiveProActivations);

  for (const p of directPurchases) {
    const sid = p.row.visit_session_id;
    if (sid && cohortSessionIdSet.has(sid)) {
      directPurchaseSessionIdSet.add(sid);
      if (isClickLinkedDirectPurchase(p) && actionSets.dreamhostOutboundClicks.has(sid)) {
        clickLinkedPurchaseSessionIdSet.add(sid);
      }
    }
    const opKey = getPurchaseOperationKey(p);
    if (opKey) {
      directPurchaseOpKeys.add(opKey);
      if (hasLinkedProActivationForPurchase(p, activeProLookup)) {
        directPurchaseWithProOpKeys.add(opKey);
      }
    }
  }

  for (const a of directProActivations) {
    const sid = a.row.visit_session_id;
    if (sid && cohortSessionIdSet.has(sid)) {
      directProSessionIdSet.add(sid);
    }
  }

  const dailySeries = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      sessions: d.sessions,
      uniqueVisitors: d.visitorSet.size,
      authenticatedUsers: d.userSet.size,
      videoStartSessions: d.videoStartSessionSet.size,
      videoCompleteSessions: d.videoCompleteSessionSet.size,
      dreamhostClickSessions: d.dreamhostClickSessionSet.size,
      dreamhostClickEvents: d.dreamhostClickEvents,
      whatsappClickSessions: d.whatsappClickSessionSet.size,
      whatsappClickEvents: d.whatsappClickEvents,
      verifiedPurchasesAttributed: d.verifiedPurchasesAttributed,
      proActivationsAttributed: d.proActivationsAttributed
    }));

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      endpoint: '/api/bi/v1/hosting/funnel',
      readOnly: true,
      generatedAt: new Date().toISOString(),
      piiExcluded: true,
      truncated: data.truncated,
      tablesInitialized: data.tablesInitialized,
      conversionRateBasis,
      filtersApplied: buildFiltersAppliedMeta(filters)
    },
    summary: {
      sessions: totalSessions,
      uniqueIdentifiableVisitors: uniqueVisitors.size,
      sessionsWithoutVisitorId,
      authenticatedUsers: authenticatedUsers.size,
      authenticatedSessions,
      anonymousSessions,
      stitchedSessions,
      actions: {
        pageViews: { uniqueSessions: actionSets.pageViews.size, totalEvents: actionTotals.pageViews },
        videoStarts: { uniqueSessions: actionSets.videoStarts.size, totalEvents: actionTotals.videoStarts },
        videoProgress25: { uniqueSessions: actionSets.videoProgress25.size, totalEvents: actionTotals.videoProgress25 },
        videoProgress50: { uniqueSessions: actionSets.videoProgress50.size, totalEvents: actionTotals.videoProgress50 },
        videoProgress75: { uniqueSessions: actionSets.videoProgress75.size, totalEvents: actionTotals.videoProgress75 },
        videoCompletes: { uniqueSessions: actionSets.videoCompletes.size, totalEvents: actionTotals.videoCompletes },
        ctaClicks: { uniqueSessions: actionSets.ctaClicks.size, totalEvents: actionTotals.ctaClicks },
        whatsappClicks: { uniqueSessions: actionSets.whatsappClicks.size, totalEvents: actionTotals.whatsappClicks },
        faqOpens: { uniqueSessions: actionSets.faqOpens.size, totalEvents: actionTotals.faqOpens },
        dreamhostOutboundClicks: {
          uniqueSessions: actionSets.dreamhostOutboundClicks.size,
          totalEvents: actionTotals.dreamhostOutboundClicks
        }
      },
      conversions: {
        verifiedPurchases: verifiedPurchasesSummary,
        proActivations: proActivationsSummary
      }
    },
    conversionRates: {
      basis: isVisitCohort ? 'visit_cohort' : 'non_cohort_partial',
      comparableVisitCohort: isVisitCohort,
      sessionToVideoStartPct: safeRatePct(videoStartSessions, totalSessions),
      videoStartTo25Pct: safeRatePct(actionSets.videoProgress25.size, videoStartSessions),
      videoStartTo50Pct: safeRatePct(actionSets.videoProgress50.size, videoStartSessions),
      videoStartTo75Pct: safeRatePct(actionSets.videoProgress75.size, videoStartSessions),
      videoStartToCompletePct: safeRatePct(actionSets.videoCompletes.size, videoStartSessions),
      sessionToDreamhostClickPct: safeRatePct(outboundClickSessions, totalSessions),
      sessionToWhatsappClickPct: safeRatePct(actionSets.whatsappClicks.size, totalSessions),
      sessionToVerifiedPurchasePct: isVisitCohort
        ? safeRatePct(directPurchaseSessionIdSet.size, totalSessions)
        : null,
      dreamhostClickSessionToVerifiedPurchasePct: isVisitCohort
        ? safeRatePct(clickLinkedPurchaseSessionIdSet.size, outboundClickSessions)
        : null,
      sessionToProActivationPct: isVisitCohort
        ? safeRatePct(directProSessionIdSet.size, totalSessions)
        : null,
      verifiedPurchaseToProActivationPct: hasVerifiedPurchaseCohort
        ? safeRatePct(directPurchaseWithProOpKeys.size, directPurchaseOpKeys.size)
        : null
    },
    periodVolumeRatios: isVisitCohort
      ? null
      : {
          basis: 'period_volume_ratio_non_cohort',
          isTrueConversionRate: false,
          note:
            'Con dateBasis distinto de visit, las sesiones y conversiones del período provienen de poblaciones distintas. Estas métricas son ratios de volumen del período y no tasas de conversión de cohorte.',
          verifiedPurchasesToPeriodSessionsPct: safeRatePct(directPurchaseTotal, totalSessions),
          verifiedPurchasesToPeriodDreamhostClickSessionsPct: safeRatePct(
            directPurchaseTotal,
            outboundClickSessions
          ),
          proActivationsToPeriodSessionsPct: safeRatePct(directProTotal, totalSessions),
          proActivationsToPeriodVerifiedPurchasesPct: safeRatePct(directProTotal, directPurchaseTotal)
        },
    commissionsByCurrency: aggregateCommissionsByCurrency(directPurchases),
    nonDirectAttributedCommissionsByCurrency: aggregateCommissionsByCurrency(nonDirectPurchases),
    dailySeries,
    dataQuality: {
      excludedRevokedSessionsCount: data.excludedRevokedSessionsCount,
      missingVerificationTimestampCount: data.missingVerificationTimestampCount,
      nonLinearFunnel: true,
      ratesNullWhenDenominatorZero: true
    },
    dataLimitations: HOSTING_BI_DATA_LIMITATIONS
  };
};

/**
 * 2. GET /api/bi/v1/hosting/engagement
 */
export const getBiHostingEngagement = async (query = {}, dbPool = pool) => {
  const filters = parseHostingBiFilters(query);
  const data = await loadHostingBiDataset(filters, dbPool, {
    includeFrontendEvents: true,
    includeBackendEvents: false
  });

  const totalSessions = data.sessions.length;
  let sumMaxSectionDepth = 0;
  for (const s of data.sessions) {
    sumMaxSectionDepth += Number(s.max_section_depth || 0);
  }

  const interactiveSessions = new Set();

  // 1. Secciones (inicializar las 9 estables de Fase 3 para devolver orden estable incluso si tienen 0)
  const sectionMap = new Map();
  for (const item of PHASE3_SECTIONS_CATALOG) {
    sectionMap.set(item.sectionKey, {
      sectionKey: item.sectionKey,
      sectionOrder: item.sectionOrder,
      label: item.label,
      sessionSet: new Set(),
      totalEvents: 0,
      timeSumSec: 0,
      timeCount: 0
    });
  }

  // 2. Vídeos (hero_main_video y purchase_guide_modal_video)
  const videoMap = new Map();
  for (const placement of ALLOWED_VIDEO_PLACEMENTS) {
    videoMap.set(placement, {
      placement,
      label: VIDEO_PLACEMENT_LABELS[placement] || placement,
      videoIdSet: new Set(),
      startSessionSet: new Set(),
      startEvents: 0,
      m25SessionSet: new Set(),
      m50SessionSet: new Set(),
      m75SessionSet: new Set(),
      completeSessionSet: new Set(),
      // Máximo tiempo efectivo por sesión en este reproductor
      maxWatchBySession: new Map(),
      durationBySession: new Map()
    });
  }

  // 3. CTAs internos / modales / anclas
  const ctaTotalSessions = new Set();
  let ctaTotalEvents = 0;
  const ctaByButtonMap = new Map();
  const ctaByPlacementMap = new Map();

  // 4. Salidas DreamHost
  const outboundTotalSessions = new Set();
  let outboundTotalEvents = 0;
  let outboundPersonalizedEvents = 0;
  let outboundGenericEvents = 0;
  const outboundByPlacementMap = new Map();

  // 5. WhatsApp
  const waTotalSessions = new Set();
  let waTotalEvents = 0;
  const waByPlacementIntentMap = new Map();
  const waByIntentMap = new Map();

  // 6. FAQs
  const faqTotalSessions = new Set();
  let faqTotalEvents = 0;
  const faqMap = new Map();

  for (const ev of data.frontendEvents) {
    const sid = ev.visit_session_id;
    const meta = parseJsonSafe(ev.metadata_json);

    if (ev.event_name !== 'hosting_page_view' && ev.event_name !== 'hosting_section_view' && sid) {
      interactiveSessions.add(sid);
    }

    switch (ev.event_name) {
      case 'hosting_section_view': {
        const key = String(ev.element_key || '');
        if (!ALLOWED_SECTION_KEYS.has(key)) break;
        if (!sectionMap.has(key)) {
          sectionMap.set(key, {
            sectionKey: key,
            sectionOrder: Number(meta.sectionOrder ?? ev.numeric_value ?? 99),
            label: LEGACY_SECTION_LABELS[key] || key,
            sessionSet: new Set(),
            totalEvents: 0,
            timeSumSec: 0,
            timeCount: 0
          });
        }
        const bucket = sectionMap.get(key);
        bucket.totalEvents += 1;
        if (sid) bucket.sessionSet.add(sid);
        const tSec = Number(meta.timeSinceEntrySec);
        if (Number.isFinite(tSec) && tSec >= 0) {
          bucket.timeSumSec += tSec;
          bucket.timeCount += 1;
        }
        break;
      }

      case 'hosting_video_start': {
        const placement = String(ev.element_key || meta.placement || '');
        if (!videoMap.has(placement)) break;
        const vb = videoMap.get(placement);
        vb.startEvents += 1;
        if (sid) vb.startSessionSet.add(sid);
        if (meta.videoId) vb.videoIdSet.add(String(meta.videoId));
        const dur = Number(meta.durationSec ?? ev.numeric_value);
        if (sid && Number.isFinite(dur) && dur > 0) {
          vb.durationBySession.set(sid, Math.max(vb.durationBySession.get(sid) || 0, dur));
        }
        break;
      }

      case 'hosting_video_progress': {
        const placement = String(ev.element_key || meta.placement || '');
        if (!videoMap.has(placement)) break;
        const vb = videoMap.get(placement);
        if (meta.videoId) vb.videoIdSet.add(String(meta.videoId));
        const milestone = Number(meta.milestonePct ?? ev.numeric_value);
        if (sid) {
          if (milestone === 25) vb.m25SessionSet.add(sid);
          else if (milestone === 50) vb.m50SessionSet.add(sid);
          else if (milestone === 75) vb.m75SessionSet.add(sid);

          const eff = Number(meta.effectiveWatchSec);
          if (Number.isFinite(eff) && eff >= 0) {
            vb.maxWatchBySession.set(sid, Math.max(vb.maxWatchBySession.get(sid) || 0, eff));
          }
          const dur = Number(meta.durationSec);
          if (Number.isFinite(dur) && dur > 0) {
            vb.durationBySession.set(sid, Math.max(vb.durationBySession.get(sid) || 0, dur));
          }
        }
        break;
      }

      case 'hosting_video_complete': {
        const placement = String(ev.element_key || meta.placement || '');
        if (!videoMap.has(placement)) break;
        const vb = videoMap.get(placement);
        if (meta.videoId) vb.videoIdSet.add(String(meta.videoId));
        if (sid) {
          vb.completeSessionSet.add(sid);
          const eff = Number(meta.effectiveWatchSec);
          if (Number.isFinite(eff) && eff >= 0) {
            vb.maxWatchBySession.set(sid, Math.max(vb.maxWatchBySession.get(sid) || 0, eff));
          }
          const dur = Number(meta.durationSec);
          if (Number.isFinite(dur) && dur > 0) {
            vb.durationBySession.set(sid, Math.max(vb.durationBySession.get(sid) || 0, dur));
          }
        }
        break;
      }

      case 'hosting_cta_click': {
        const elementKey = String(ev.element_key || 'unknown');
        const placement = String(meta.placement || 'unknown');
        const ctaType = String(meta.ctaType || 'internal');
        const linkMode = String(meta.linkMode || 'internal');

        ctaTotalEvents += 1;
        if (sid) ctaTotalSessions.add(sid);

        const btnKey = `${elementKey}|${placement}|${ctaType}`;
        if (!ctaByButtonMap.has(btnKey)) {
          ctaByButtonMap.set(btnKey, {
            elementKey,
            placement,
            ctaType,
            linkMode,
            sessionSet: new Set(),
            totalEvents: 0
          });
        }
        const btnBucket = ctaByButtonMap.get(btnKey);
        btnBucket.totalEvents += 1;
        if (sid) btnBucket.sessionSet.add(sid);

        if (!ctaByPlacementMap.has(placement)) {
          ctaByPlacementMap.set(placement, { placement, sessionSet: new Set(), totalEvents: 0 });
        }
        const plBucket = ctaByPlacementMap.get(placement);
        plBucket.totalEvents += 1;
        if (sid) plBucket.sessionSet.add(sid);
        break;
      }

      case 'hosting_outbound_click': {
        const elementKey = String(ev.element_key || 'unknown');
        const placement = String(meta.placement || 'unknown');
        const linkMode = String(meta.linkMode || 'generic');

        outboundTotalEvents += 1;
        if (sid) outboundTotalSessions.add(sid);
        if (linkMode === 'personalized') outboundPersonalizedEvents += 1;
        else outboundGenericEvents += 1;

        const outKey = `${elementKey}|${placement}`;
        if (!outboundByPlacementMap.has(outKey)) {
          outboundByPlacementMap.set(outKey, {
            elementKey,
            placement,
            sessionSet: new Set(),
            totalEvents: 0,
            personalizedEvents: 0,
            genericEvents: 0
          });
        }
        const ob = outboundByPlacementMap.get(outKey);
        ob.totalEvents += 1;
        if (sid) ob.sessionSet.add(sid);
        if (linkMode === 'personalized') ob.personalizedEvents += 1;
        else ob.genericEvents += 1;
        break;
      }

      case 'hosting_whatsapp_click': {
        const elementKey = String(ev.element_key || 'unknown');
        const placement = String(meta.placement || 'unknown');
        const intent = String(meta.intent || 'doubts');

        waTotalEvents += 1;
        if (sid) waTotalSessions.add(sid);

        const waKey = `${elementKey}|${placement}|${intent}`;
        if (!waByPlacementIntentMap.has(waKey)) {
          waByPlacementIntentMap.set(waKey, {
            elementKey,
            placement,
            intent,
            sessionSet: new Set(),
            totalEvents: 0
          });
        }
        const wb = waByPlacementIntentMap.get(waKey);
        wb.totalEvents += 1;
        if (sid) wb.sessionSet.add(sid);

        if (!waByIntentMap.has(intent)) {
          waByIntentMap.set(intent, { intent, sessionSet: new Set(), totalEvents: 0 });
        }
        const ib = waByIntentMap.get(intent);
        ib.totalEvents += 1;
        if (sid) ib.sessionSet.add(sid);
        break;
      }

      case 'hosting_faq_open': {
        const faqId = String(ev.element_key || 'unknown');
        const faqIndex = Number(meta.faqIndex ?? ev.numeric_value ?? 0);

        faqTotalEvents += 1;
        if (sid) faqTotalSessions.add(sid);

        if (!faqMap.has(faqId)) {
          faqMap.set(faqId, {
            faqId,
            faqIndex: Number.isInteger(faqIndex) && faqIndex > 0 ? faqIndex : null,
            sessionSet: new Set(),
            totalEvents: 0
          });
        }
        const fb = faqMap.get(faqId);
        fb.totalEvents += 1;
        if (sid) fb.sessionSet.add(sid);
        break;
      }

      default:
        break;
    }
  }

  const sections = Array.from(sectionMap.values())
    .sort((a, b) => a.sectionOrder - b.sectionOrder)
    .map((sec) => ({
      sectionKey: sec.sectionKey,
      sectionOrder: sec.sectionOrder,
      label: sec.label,
      uniqueSessions: sec.sessionSet.size,
      reachPct: safeRatePct(sec.sessionSet.size, totalSessions),
      totalEvents: sec.totalEvents,
      avgTimeSinceEntrySec: sec.timeCount > 0 ? round2(sec.timeSumSec / sec.timeCount) : null
    }));

  const videos = Array.from(videoMap.values()).map((vb) => {
    const starts = vb.startSessionSet.size;
    const watchValues = Array.from(vb.maxWatchBySession.values());
    const durationValues = Array.from(vb.durationBySession.values());

    const totalWatchSec = watchValues.reduce((acc, v) => acc + v, 0);
    const avgWatchSec = watchValues.length > 0 ? round2(totalWatchSec / watchValues.length) : null;
    const maxWatchSec = watchValues.length > 0 ? round2(Math.max(...watchValues)) : null;
    const avgDurationSec =
      durationValues.length > 0
        ? round2(durationValues.reduce((acc, v) => acc + v, 0) / durationValues.length)
        : null;

    const ratios = [];
    for (const [sid, wSec] of vb.maxWatchBySession.entries()) {
      const dur = vb.durationBySession.get(sid);
      if (dur && dur > 0) {
        ratios.push(Math.min(100, (wSec / dur) * 100));
      }
    }
    const avgWatchedRatioPct =
      ratios.length > 0 ? round2(ratios.reduce((acc, v) => acc + v, 0) / ratios.length) : null;

    return {
      placement: vb.placement,
      label: vb.label,
      videoIds: Array.from(vb.videoIdSet).sort(),
      startSessions: starts,
      startEvents: vb.startEvents,
      startRatePct: safeRatePct(starts, totalSessions),
      retention: {
        pct25: {
          sessions: vb.m25SessionSet.size,
          retentionFromStartPct: safeRatePct(vb.m25SessionSet.size, starts),
          sessionRatePct: safeRatePct(vb.m25SessionSet.size, totalSessions)
        },
        pct50: {
          sessions: vb.m50SessionSet.size,
          retentionFromStartPct: safeRatePct(vb.m50SessionSet.size, starts),
          sessionRatePct: safeRatePct(vb.m50SessionSet.size, totalSessions)
        },
        pct75: {
          sessions: vb.m75SessionSet.size,
          retentionFromStartPct: safeRatePct(vb.m75SessionSet.size, starts),
          sessionRatePct: safeRatePct(vb.m75SessionSet.size, totalSessions)
        },
        complete: {
          sessions: vb.completeSessionSet.size,
          retentionFromStartPct: safeRatePct(vb.completeSessionSet.size, starts),
          sessionRatePct: safeRatePct(vb.completeSessionSet.size, totalSessions)
        }
      },
      effectiveWatchTime: {
        measuredSessions: watchValues.length,
        avgSec: avgWatchSec,
        medianSec: computeMedian(watchValues),
        maxSec: maxWatchSec,
        totalSec: round2(totalWatchSec),
        avgDurationSec,
        avgWatchedRatioPct
      }
    };
  });

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      endpoint: '/api/bi/v1/hosting/engagement',
      readOnly: true,
      generatedAt: new Date().toISOString(),
      piiExcluded: true,
      truncated: data.truncated,
      tablesInitialized: data.tablesInitialized,
      filtersApplied: buildFiltersAppliedMeta(filters)
    },
    overview: {
      sessions: totalSessions,
      avgMaxSectionDepth: totalSessions > 0 ? round2(sumMaxSectionDepth / totalSessions) : null,
      sessionsWithAnyInteraction: interactiveSessions.size,
      interactionRatePct: safeRatePct(interactiveSessions.size, totalSessions)
    },
    sections,
    videos,
    ctaClicks: {
      totals: {
        uniqueSessions: ctaTotalSessions.size,
        totalEvents: ctaTotalEvents,
        sessionRatePct: safeRatePct(ctaTotalSessions.size, totalSessions)
      },
      byButton: Array.from(ctaByButtonMap.values())
        .map((b) => ({
          elementKey: b.elementKey,
          placement: b.placement,
          ctaType: b.ctaType,
          linkMode: b.linkMode,
          uniqueSessions: b.sessionSet.size,
          totalEvents: b.totalEvents,
          sessionRatePct: safeRatePct(b.sessionSet.size, totalSessions)
        }))
        .sort((a, b) => b.uniqueSessions - a.uniqueSessions || b.totalEvents - a.totalEvents),
      byPlacement: Array.from(ctaByPlacementMap.values())
        .map((b) => ({
          placement: b.placement,
          uniqueSessions: b.sessionSet.size,
          totalEvents: b.totalEvents,
          sessionRatePct: safeRatePct(b.sessionSet.size, totalSessions)
        }))
        .sort((a, b) => b.uniqueSessions - a.uniqueSessions || b.totalEvents - a.totalEvents)
    },
    dreamhostOutboundClicks: {
      totals: {
        uniqueSessions: outboundTotalSessions.size,
        totalEvents: outboundTotalEvents,
        sessionRatePct: safeRatePct(outboundTotalSessions.size, totalSessions),
        personalizedEvents: outboundPersonalizedEvents,
        genericEvents: outboundGenericEvents
      },
      byPlacement: Array.from(outboundByPlacementMap.values())
        .map((b) => ({
          elementKey: b.elementKey,
          placement: b.placement,
          uniqueSessions: b.sessionSet.size,
          totalEvents: b.totalEvents,
          sessionRatePct: safeRatePct(b.sessionSet.size, totalSessions),
          personalizedEvents: b.personalizedEvents,
          genericEvents: b.genericEvents
        }))
        .sort((a, b) => b.uniqueSessions - a.uniqueSessions || b.totalEvents - a.totalEvents)
    },
    whatsappClicks: {
      totals: {
        uniqueSessions: waTotalSessions.size,
        totalEvents: waTotalEvents,
        sessionRatePct: safeRatePct(waTotalSessions.size, totalSessions)
      },
      byPlacementAndIntent: Array.from(waByPlacementIntentMap.values())
        .map((b) => ({
          elementKey: b.elementKey,
          placement: b.placement,
          intent: b.intent,
          uniqueSessions: b.sessionSet.size,
          totalEvents: b.totalEvents,
          sessionRatePct: safeRatePct(b.sessionSet.size, totalSessions)
        }))
        .sort((a, b) => b.uniqueSessions - a.uniqueSessions || b.totalEvents - a.totalEvents),
      byIntent: Array.from(waByIntentMap.values())
        .map((b) => ({
          intent: b.intent,
          uniqueSessions: b.sessionSet.size,
          totalEvents: b.totalEvents,
          sessionRatePct: safeRatePct(b.sessionSet.size, totalSessions)
        }))
        .sort((a, b) => b.uniqueSessions - a.uniqueSessions || b.totalEvents - a.totalEvents)
    },
    faqs: {
      totals: {
        uniqueSessions: faqTotalSessions.size,
        totalEvents: faqTotalEvents,
        sessionRatePct: safeRatePct(faqTotalSessions.size, totalSessions)
      },
      byFaq: Array.from(faqMap.values())
        .map((b) => ({
          faqId: b.faqId,
          faqIndex: b.faqIndex,
          uniqueSessions: b.sessionSet.size,
          totalEvents: b.totalEvents,
          sessionRatePct: safeRatePct(b.sessionSet.size, totalSessions)
        }))
        .sort((a, b) => b.uniqueSessions - a.uniqueSessions || (a.faqIndex || 99) - (b.faqIndex || 99))
    },
    dataQuality: {
      excludedRevokedSessionsCount: data.excludedRevokedSessionsCount,
      ratesNullWhenDenominatorZero: true
    },
    dataLimitations: HOSTING_BI_DATA_LIMITATIONS
  };
};

const createSegmentAccumulator = (key, label, extra = {}) => ({
  key,
  label,
  extra,
  sessions: 0,
  sessionIdSet: new Set(),
  visitorSet: new Set(),
  videoStartSessions: 0,
  videoCompleteSessions: 0,
  whatsappClickSessions: 0,
  dreamhostOutboundClickSessions: 0,
  outboundClickSessionIdSet: new Set(),
  dreamhostOutboundClickEvents: 0,
  directPurchaseSessionIdSet: new Set(),
  clickLinkedPurchaseSessionIdSet: new Set(),
  directProSessionIdSet: new Set(),
  directPurchaseOpKeySet: new Set(),
  directPurchaseWithProOpKeySet: new Set(),
  conversions: {
    directAttributed: { verifiedPurchases: 0, proActivations: 0 },
    inferred: { verifiedPurchases: 0, proActivations: 0 },
    ambiguous: { verifiedPurchases: 0, proActivations: 0 },
    unattributedOrUnknown: { verifiedPurchases: 0, proActivations: 0 }
  }
});

const addSessionToSegment = (map, key, label, session, extra = {}) => {
  if (!map.has(key)) {
    map.set(key, createSegmentAccumulator(key, label, extra));
  }
  const seg = map.get(key);
  seg.sessions += 1;
  if (session.visit_session_id) seg.sessionIdSet.add(session.visit_session_id);
  if (session.visitor_id) seg.visitorSet.add(session.visitor_id);
  if (Number(session.video_started) === 1) seg.videoStartSessions += 1;
  if (Number(session.video_completed) === 1) seg.videoCompleteSessions += 1;
  if (Number(session.whatsapp_clicks_count || 0) > 0) seg.whatsappClickSessions += 1;
  if (Number(session.outbound_clicks_count || 0) > 0) {
    seg.dreamhostOutboundClickSessions += 1;
    if (session.visit_session_id) seg.outboundClickSessionIdSet.add(session.visit_session_id);
    seg.dreamhostOutboundClickEvents += Number(session.outbound_clicks_count || 0);
  }
};

const addConversionToSegment = (map, key, label, entry, kind, activeProLookup, extra = {}) => {
  if (!map.has(key)) {
    map.set(key, createSegmentAccumulator(key, label, extra));
  }
  const seg = map.get(key);
  const tier = entry.classification.tier;
  const bucketKey =
    tier === 'direct_attributed'
      ? 'directAttributed'
      : tier === 'inferred'
        ? 'inferred'
        : tier === 'ambiguous'
          ? 'ambiguous'
          : 'unattributedOrUnknown';

  if (kind === 'purchase') {
    seg.conversions[bucketKey].verifiedPurchases += 1;
    if (tier === 'direct_attributed') {
      const sid = entry.row.visit_session_id;
      if (sid && seg.sessionIdSet.has(sid)) {
        seg.directPurchaseSessionIdSet.add(sid);
        if (isClickLinkedDirectPurchase(entry) && seg.outboundClickSessionIdSet.has(sid)) {
          seg.clickLinkedPurchaseSessionIdSet.add(sid);
        }
      }
      const opKey = getPurchaseOperationKey(entry);
      if (opKey) {
        seg.directPurchaseOpKeySet.add(opKey);
        if (hasLinkedProActivationForPurchase(entry, activeProLookup)) {
          seg.directPurchaseWithProOpKeySet.add(opKey);
        }
      }
    }
  } else {
    seg.conversions[bucketKey].proActivations += 1;
    if (tier === 'direct_attributed') {
      const sid = entry.row.visit_session_id;
      if (sid && seg.sessionIdSet.has(sid)) {
        seg.directProSessionIdSet.add(sid);
      }
    }
  }
};

const finalizeSegmentList = (map, { isVisitCohort, hasVerifiedPurchaseCohort }) =>
  Array.from(map.values())
    .map((seg) => {
      const directPurchases = seg.conversions.directAttributed.verifiedPurchases;
      const directPro = seg.conversions.directAttributed.proActivations;
      const clickSessions = seg.dreamhostOutboundClickSessions;
      const clickToPurchasePct = isVisitCohort
        ? safeRatePct(seg.clickLinkedPurchaseSessionIdSet.size, clickSessions)
        : null;

      return {
        key: seg.key,
        label: seg.label,
        ...seg.extra,
        sessions: seg.sessions,
        uniqueVisitors: seg.visitorSet.size,
        videoStartSessions: seg.videoStartSessions,
        videoCompleteSessions: seg.videoCompleteSessions,
        whatsappClickSessions: seg.whatsappClickSessions,
        dreamhostOutboundClickSessions: clickSessions,
        dreamhostOutboundClickEvents: seg.dreamhostOutboundClickEvents,
        conversions: seg.conversions,
        conversionRates: {
          basis: isVisitCohort ? 'visit_cohort' : 'non_cohort_partial',
          comparableVisitCohort: isVisitCohort,
          sessionToVideoStartPct: safeRatePct(seg.videoStartSessions, seg.sessions),
          sessionToDreamhostClickPct: safeRatePct(clickSessions, seg.sessions),
          sessionToVerifiedPurchasePct: isVisitCohort
            ? safeRatePct(seg.directPurchaseSessionIdSet.size, seg.sessions)
            : null,
          dreamhostClickSessionToVerifiedPurchasePct: clickToPurchasePct,
          dreamhostClickToVerifiedPurchasePct: clickToPurchasePct,
          sessionToProActivationPct: isVisitCohort
            ? safeRatePct(seg.directProSessionIdSet.size, seg.sessions)
            : null,
          verifiedPurchaseToProActivationPct: hasVerifiedPurchaseCohort
            ? safeRatePct(seg.directPurchaseWithProOpKeySet.size, seg.directPurchaseOpKeySet.size)
            : null
        },
        periodVolumeRatios: isVisitCohort
          ? null
          : {
              basis: 'period_volume_ratio_non_cohort',
              isTrueConversionRate: false,
              verifiedPurchasesToPeriodSessionsPct: safeRatePct(directPurchases, seg.sessions),
              verifiedPurchasesToPeriodDreamhostClickSessionsPct: safeRatePct(
                directPurchases,
                clickSessions
              ),
              proActivationsToPeriodSessionsPct: safeRatePct(directPro, seg.sessions),
              proActivationsToPeriodVerifiedPurchasesPct: safeRatePct(directPro, directPurchases)
            }
      };
    })
    .sort(
      (a, b) =>
        b.sessions - a.sessions ||
        b.conversions.directAttributed.verifiedPurchases - a.conversions.directAttributed.verifiedPurchases
    );

const resolveSafeAcquisitionChannel = (row, meta = {}) => {
  if (meta.consentMarketingRevoked || meta.consentAnalyticsRevoked) {
    return CHANNEL_CODES.UNKNOWN;
  }
  const consentStatus = String(row.user_attribution_consent_status || '').toLowerCase();
  if (consentStatus === 'denied' || consentStatus === 'revoked') {
    return CHANNEL_CODES.UNKNOWN;
  }
  const ch = row.user_acquisition_channel || meta.userAcquisitionChannel;
  if (ch && VALID_CHANNEL_SET.has(String(ch).toLowerCase())) {
    return String(ch).toLowerCase();
  }
  return CHANNEL_CODES.UNKNOWN;
};

const resolveSafeLandingChannel = (row, meta = {}) => {
  if (meta.consentAnalyticsRevoked) return CHANNEL_CODES.UNKNOWN;
  const ch = row.channel_code || row.session_channel_code || meta.hostingVisitChannel;
  if (ch && VALID_CHANNEL_SET.has(String(ch).toLowerCase())) {
    return String(ch).toLowerCase();
  }
  return CHANNEL_CODES.UNKNOWN;
};

const resolveSafeCampaignKey = (row, meta = {}) => {
  if (meta.consentMarketingRevoked || meta.consentAnalyticsRevoked) {
    return { key: 'unattributed_or_no_campaign', label: 'Sin campaña / sin consentimiento marketing', campaign: null, campaignId: null };
  }
  if (row.consent_marketing === 0 || row.session_consent_marketing === 0) {
    return { key: 'unattributed_or_no_campaign', label: 'Sin campaña / sin consentimiento marketing', campaign: null, campaignId: null };
  }
  const campaign = row.utm_campaign || row.session_utm_campaign || meta.hostingUtmCampaign || null;
  const campaignId = row.campaign_id || row.session_campaign_id || null;
  if (!campaign && !campaignId) {
    return { key: 'unattributed_or_no_campaign', label: 'Sin campaña', campaign: null, campaignId: null };
  }
  const display = campaign || campaignId;
  return {
    key: `${display}${campaignId && campaign ? `::${campaignId}` : ''}`,
    label: display,
    campaign: campaign || null,
    campaignId: campaignId || null
  };
};

/**
 * 3. GET /api/bi/v1/hosting/attribution
 */
export const getBiHostingAttribution = async (query = {}, dbPool = pool) => {
  const filters = parseHostingBiFilters(query);
  const data = await loadHostingBiDataset(filters, dbPool, {
    includeFrontendEvents: false,
    includeBackendEvents: true
  });

  const byAcquisitionChannel = new Map();
  const byLandingChannel = new Map();
  const byCampaign = new Map();
  const byDevice = new Map();
  const byOriginType = new Map();
  const byEntrySource = new Map();
  const byAuthState = new Map();
  const byAuthGroup = new Map();
  const byLandingVersion = new Map();

  for (const s of data.sessions) {
    const acqChannel = resolveSafeAcquisitionChannel(s);
    addSessionToSegment(
      byAcquisitionChannel,
      acqChannel,
      CHANNEL_LABELS[acqChannel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
      s,
      { isPaid: isPaidChannel(acqChannel) }
    );

    const landingChannel = resolveSafeLandingChannel(s);
    addSessionToSegment(
      byLandingChannel,
      landingChannel,
      CHANNEL_LABELS[landingChannel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
      s,
      { isPaid: isPaidChannel(landingChannel) }
    );

    const camp = resolveSafeCampaignKey(s);
    addSessionToSegment(
      byCampaign,
      `${landingChannel}|${camp.key}`,
      camp.label,
      s,
      {
        landingChannel,
        campaign: camp.campaign,
        campaignId: camp.campaignId
      }
    );

    const device = ALLOWED_DEVICE_SET.has(String(s.device_type || '')) ? String(s.device_type) : 'unknown';
    addSessionToSegment(byDevice, device, DEVICE_LABELS[device] || device, s);

    const entrySource = ALLOWED_ENTRY_SOURCES.has(String(s.entry_source || ''))
      ? String(s.entry_source)
      : 'unknown';
    const originType = resolveOriginType(entrySource);
    addSessionToSegment(byOriginType, originType, ORIGIN_TYPE_LABELS[originType] || originType, s);
    addSessionToSegment(byEntrySource, entrySource, ENTRY_SOURCE_LABELS[entrySource] || entrySource, s, {
      originType
    });

    const authState = resolveSessionAuthState(s);
    addSessionToSegment(byAuthState, authState, AUTH_STATE_LABELS[authState] || authState, s);

    const authGroup = authState === 'anonymous_visitor' ? 'anonymous' : 'authenticated';
    addSessionToSegment(
      byAuthGroup,
      authGroup,
      authGroup === 'authenticated' ? 'Usuario autenticado (entrada o stitched)' : 'Visitante anónimo',
      s
    );

    const version = String(s.landing_version || 'unknown');
    addSessionToSegment(byLandingVersion, version, version, s);
  }

  const activeProLookup = buildActiveProActivationLookup(data.allActiveProActivations);

  const recordConversionAcrossDimensions = (entry, kind) => {
    const row = entry.row;
    const meta = entry.meta;

    const acqChannel = resolveSafeAcquisitionChannel(row, meta);
    addConversionToSegment(
      byAcquisitionChannel,
      acqChannel,
      CHANNEL_LABELS[acqChannel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
      entry,
      kind,
      activeProLookup,
      { isPaid: isPaidChannel(acqChannel) }
    );

    const landingChannel = resolveSafeLandingChannel(row, meta);
    addConversionToSegment(
      byLandingChannel,
      landingChannel,
      CHANNEL_LABELS[landingChannel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
      entry,
      kind,
      activeProLookup,
      { isPaid: isPaidChannel(landingChannel) }
    );

    const camp = resolveSafeCampaignKey(row, meta);
    addConversionToSegment(
      byCampaign,
      `${landingChannel}|${camp.key}`,
      camp.label,
      entry,
      kind,
      activeProLookup,
      {
        landingChannel,
        campaign: camp.campaign,
        campaignId: camp.campaignId
      }
    );

    const device = ALLOWED_DEVICE_SET.has(String(row.session_device_type || ''))
      ? String(row.session_device_type)
      : 'unknown';
    addConversionToSegment(byDevice, device, DEVICE_LABELS[device] || device, entry, kind, activeProLookup);

    const entrySource = ALLOWED_ENTRY_SOURCES.has(
      String(row.session_entry_source || meta.hostingEntrySource || '')
    )
      ? String(row.session_entry_source || meta.hostingEntrySource)
      : 'unknown';
    const originType = resolveOriginType(entrySource);
    addConversionToSegment(byOriginType, originType, ORIGIN_TYPE_LABELS[originType] || originType, entry, kind, activeProLookup);
    addConversionToSegment(
      byEntrySource,
      entrySource,
      ENTRY_SOURCE_LABELS[entrySource] || entrySource,
      entry,
      kind,
      activeProLookup,
      { originType }
    );

    const hasSession = Boolean(row.visit_session_id) && !meta.consentAnalyticsRevoked;
    const authState = !hasSession
      ? 'anonymous_visitor'
      : Number(row.session_is_authenticated_entry) === 1
        ? 'authenticated_entry'
        : 'anonymous_stitched';
    addConversionToSegment(byAuthState, authState, AUTH_STATE_LABELS[authState] || authState, entry, kind, activeProLookup);

    const authGroup = authState === 'anonymous_visitor' ? 'anonymous' : 'authenticated';
    addConversionToSegment(
      byAuthGroup,
      authGroup,
      authGroup === 'authenticated' ? 'Usuario autenticado (entrada o stitched)' : 'Visitante anónimo',
      entry,
      kind,
      activeProLookup
    );

    const version = String(
      (meta.consentAnalyticsRevoked ? null : row.session_landing_version || row.landing_version) || 'unknown'
    );
    addConversionToSegment(byLandingVersion, version, version, entry, kind, activeProLookup);
  };

  for (const p of data.backendPurchases) {
    recordConversionAcrossDimensions(p, 'purchase');
  }
  for (const a of data.backendProActivations) {
    recordConversionAcrossDimensions(a, 'pro_activation');
  }

  const directPurchases = data.backendPurchases.filter((p) => p.classification.tier === 'direct_attributed');
  const inferredPurchases = data.backendPurchases.filter((p) => p.classification.tier === 'inferred');
  const ambiguousPurchases = data.backendPurchases.filter((p) => p.classification.tier === 'ambiguous');
  const unattributedPurchases = data.backendPurchases.filter(
    (p) => p.classification.tier === 'unattributed_or_unknown'
  );
  const directProActivations = data.backendProActivations.filter(
    (a) => a.classification.tier === 'direct_attributed'
  );

  const isVisitCohort = filters.dateBasis === 'visit';
  const hasVerifiedPurchaseCohort =
    filters.dateBasis === 'visit' ||
    filters.dateBasis === 'purchase' ||
    filters.dateBasis === 'verification';
  const conversionRateBasis = isVisitCohort ? 'visit_cohort' : 'period_ratio_non_cohort';
  const finalizeOpts = { isVisitCohort, hasVerifiedPurchaseCohort };

  // Tasas globales del resumen de atribución (misma definición matemática que /funnel)
  const cohortSessionIdSet = new Set(data.sessions.map((s) => s.visit_session_id));
  const outboundClickSessionIdSet = new Set(
    data.sessions.filter((s) => Number(s.outbound_clicks_count || 0) > 0).map((s) => s.visit_session_id)
  );
  const directPurchaseSessionIdSet = new Set();
  const clickLinkedPurchaseSessionIdSet = new Set();
  const directProSessionIdSet = new Set();
  const directPurchaseOpKeys = new Set();
  const directPurchaseWithProOpKeys = new Set();

  for (const p of directPurchases) {
    const sid = p.row.visit_session_id;
    if (sid && cohortSessionIdSet.has(sid)) {
      directPurchaseSessionIdSet.add(sid);
      if (isClickLinkedDirectPurchase(p) && outboundClickSessionIdSet.has(sid)) {
        clickLinkedPurchaseSessionIdSet.add(sid);
      }
    }
    const opKey = getPurchaseOperationKey(p);
    if (opKey) {
      directPurchaseOpKeys.add(opKey);
      if (hasLinkedProActivationForPurchase(p, activeProLookup)) {
        directPurchaseWithProOpKeys.add(opKey);
      }
    }
  }

  for (const a of directProActivations) {
    const sid = a.row.visit_session_id;
    if (sid && cohortSessionIdSet.has(sid)) {
      directProSessionIdSet.add(sid);
    }
  }

  const totalSessions = data.sessions.length;
  const totalOutboundClickSessions = outboundClickSessionIdSet.size;
  const globalClickToPurchasePct = isVisitCohort
    ? safeRatePct(clickLinkedPurchaseSessionIdSet.size, totalOutboundClickSessions)
    : null;

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      endpoint: '/api/bi/v1/hosting/attribution',
      readOnly: true,
      generatedAt: new Date().toISOString(),
      piiExcluded: true,
      truncated: data.truncated,
      tablesInitialized: data.tablesInitialized,
      conversionRateBasis,
      filtersApplied: buildFiltersAppliedMeta(filters)
    },
    attributionSummary: {
      sessions: totalSessions,
      dreamhostOutboundClickSessions: totalOutboundClickSessions,
      verifiedPurchases: summarizeConversionTiers(data.backendPurchases),
      proActivations: summarizeConversionTiers(data.backendProActivations),
      conversionRates: {
        basis: isVisitCohort ? 'visit_cohort' : 'non_cohort_partial',
        comparableVisitCohort: isVisitCohort,
        sessionToVerifiedPurchasePct: isVisitCohort
          ? safeRatePct(directPurchaseSessionIdSet.size, totalSessions)
          : null,
        dreamhostClickSessionToVerifiedPurchasePct: globalClickToPurchasePct,
        dreamhostClickToVerifiedPurchasePct: globalClickToPurchasePct,
        sessionToProActivationPct: isVisitCohort
          ? safeRatePct(directProSessionIdSet.size, totalSessions)
          : null,
        verifiedPurchaseToProActivationPct: hasVerifiedPurchaseCohort
          ? safeRatePct(directPurchaseWithProOpKeys.size, directPurchaseOpKeys.size)
          : null
      },
      periodVolumeRatios: isVisitCohort
        ? null
        : {
            basis: 'period_volume_ratio_non_cohort',
            isTrueConversionRate: false,
            note:
              'Con dateBasis distinto de visit, las sesiones y conversiones del período provienen de poblaciones distintas. Estas métricas son ratios de volumen del período y no tasas de conversión de cohorte.',
            verifiedPurchasesToPeriodSessionsPct: safeRatePct(directPurchases.length, totalSessions),
            verifiedPurchasesToPeriodDreamhostClickSessionsPct: safeRatePct(
              directPurchases.length,
              totalOutboundClickSessions
            ),
            proActivationsToPeriodSessionsPct: safeRatePct(directProActivations.length, totalSessions),
            proActivationsToPeriodVerifiedPurchasesPct: safeRatePct(
              directProActivations.length,
              directPurchases.length
            )
          },
      commissionsByAttributionTier: {
        directAttributed: aggregateCommissionsByCurrency(directPurchases),
        inferred: aggregateCommissionsByCurrency(inferredPurchases),
        ambiguous: aggregateCommissionsByCurrency(ambiguousPurchases),
        unattributedOrUnknown: aggregateCommissionsByCurrency(unattributedPurchases)
      }
    },
    breakdowns: {
      byAcquisitionChannel: finalizeSegmentList(byAcquisitionChannel, finalizeOpts),
      byLandingChannel: finalizeSegmentList(byLandingChannel, finalizeOpts),
      byCampaign: finalizeSegmentList(byCampaign, finalizeOpts),
      byDevice: finalizeSegmentList(byDevice, finalizeOpts),
      byOriginType: finalizeSegmentList(byOriginType, finalizeOpts),
      byEntrySource: finalizeSegmentList(byEntrySource, finalizeOpts),
      byAuthGroup: finalizeSegmentList(byAuthGroup, finalizeOpts),
      byAuthState: finalizeSegmentList(byAuthState, finalizeOpts),
      byLandingVersion: finalizeSegmentList(byLandingVersion, finalizeOpts)
    },
    dataQuality: {
      excludedRevokedSessionsCount: data.excludedRevokedSessionsCount,
      missingVerificationTimestampCount: data.missingVerificationTimestampCount,
      ratesNullWhenDenominatorZero: true
    },
    dataLimitations: HOSTING_BI_DATA_LIMITATIONS
  };
};
