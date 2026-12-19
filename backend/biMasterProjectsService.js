import pool from './db.js';
import { BI_API_VERSION } from './biAuthMiddleware.js';
import {
  CHANNEL_CODES,
  CHANNEL_LABELS,
  isPaidChannel
} from './attributionService.js';
import {
  PRO_ACTIVATION_DISCLAIMER,
  consolidateUserCommercialActivity,
  deriveHistoricalProActivation,
  isProPlanSlug,
  isProSubscriptionCurrentlyActive
} from './commercialActivityService.js';
import {
  BI_DEFAULT_PAGE,
  BI_DEFAULT_LIMIT,
  BI_MAX_LIMIT,
  BI_MAX_DATE_RANGE_DAYS,
  BI_MAX_AGGREGATION_ROWS,
  ALLOWED_TOUCH_MODELS,
  ALLOWED_PLAN_STATUSES,
  BI_REVENUE_POLICY_NOTE,
  BiValidationError,
  aggregateDreamhostFinancialsByCurrency,
  isDreamhostOperationCollected
} from './biReportingService.js';
import {
  BiProfileValidationError,
  parseProfileUserId
} from './biUserProfileService.js';

/**
 * Fase 5 — Extensión controlada de la API BI Empresarial de Solo Lectura:
 *  1. GET /api/bi/v1/master-projects              (BI_API_SERVICE_TOKEN)
 *  2. GET /api/bi/v1/master-projects/performance  (BI_API_SERVICE_TOKEN)
 *  3. GET /api/bi/v1/users/:id/projects           (BI_PROFILE_SERVICE_TOKEN)
 *
 * Garantías estructurales:
 * - 100 % solo lectura (SELECT parametrizados, cero migraciones, cero mutaciones).
 * - Cero PII de usuarios o prospectos (`leads.name`/`leads.email` jamás se seleccionan).
 * - Sanitización defensiva de textos libres en proyectos individuales (emails, teléfonos y URLs redactados).
 * - Hotlinks privados jamás expuestos (solo indicador booleano `hasHotlinkConfigured` derivado exclusivamente del proyecto hijo).
 * - Conservación estricta del modelo comercial L1 / L2 / L3 / L4 y separación independiente del plan PRO.
 * - Totales deduplicados calculados sobre TODO el conjunto filtrado independientemente de la paginación.
 * - Consultas agregadas por lotes (`IN (?)` en bloques de 1000) sin N+1 ni carga de columnas LONGTEXT pesadas.
 */

export const BI_USER_PROJECTS_DEFAULT_LIMIT = 20;
export const BI_USER_PROJECTS_MAX_LIMIT = 50;

export const ALLOWED_AVAILABILITY_FILTERS = new Set(['all', 'active', 'inactive']);
export const ALLOWED_COHORT_SCOPES = new Set([
  'all_unlocked_users',
  'acquired_in_period',
  'unlocked_in_period'
]);
export const ALLOWED_PERFORMANCE_SORT_BY = new Set([
  'uniqueUsers',
  'unlocksInPeriod',
  'effectiveImplementationUsers',
  'commercializingProjects',
  'landingsCreated',
  'capturedLeads',
  'proUsers',
  'masterProjectId'
]);
export const ALLOWED_SORT_DIR = new Set(['asc', 'desc']);

const CATALOG_ALLOWED_PARAMS = new Set([
  'availability',
  'niche',
  'hasDigitalProduct',
  'includeStrategySummary',
  'page',
  'limit'
]);

const PERFORMANCE_ALLOWED_PARAMS = new Set([
  'from',
  'to',
  'masterProjectId',
  'availability',
  'channel',
  'campaign',
  'touchModel',
  'planStatus',
  'cohortScope',
  'activeWindowDays',
  'sortBy',
  'sortDir',
  'page',
  'limit'
]);

const USER_PROJECTS_ALLOWED_PARAMS = new Set(['page', 'limit']);

const VALID_CHANNEL_SET = new Set(Object.values(CHANNEL_CODES));

export const BI_COMMERCIAL_LEVEL_DEFINITIONS = Object.freeze({
  L1: 'Registro del usuario en Aprende.Marketing.',
  L2: 'Creación desde cero o desbloqueo de al menos un proyecto individual (excluye proyectos maestros).',
  L3: 'Implementación efectiva del proyecto por acción real del usuario (landing creada, hotlink propio configurado, reels/carruseles/artículos desbloqueados o creados, secuencia de email o lanzamiento WhatsApp). No basta la estrategia autogenerada al desbloquear un proyecto maestro.',
  L4: 'Comercialización observable del negocio digital en el proyecto (landing publicada con tráfico externo o prospectos captados). Las ventas externas de afiliados no son observables en el SaaS.',
  PRO_DIMENSION:
    'La activación o vigencia del Plan PRO es una dimensión comercial independiente y nunca equivale automáticamente a L4 ni a venta confirmada.'
});

export const BI_MASTER_PERFORMANCE_PERCENTAGE_DEFINITIONS = Object.freeze({
  proSharePct: 'currentlyActiveProUsers / uniqueUsersUnlocked * 100',
  activeUsersRatePct: 'activeUsersInWindow / uniqueUsersUnlocked * 100',
  l3EffectiveImplementationUserRatePct: 'usersWithL3EffectiveImplementation / uniqueUsersUnlocked * 100',
  l4CommercializationUserRatePct: 'usersWithL4CommercializationSignals / uniqueUsersUnlocked * 100',
  l3EffectiveImplementationProjectRatePct: 'projectsWithL3EffectiveImplementation / associatedChildProjectsCount * 100',
  l4CommercializationProjectRatePct: 'projectsWithL4CommercializationSignals / associatedChildProjectsCount * 100',
  publishedLandingRatePct: 'publishedCount / totalCreated * 100',
  channelSharePct: 'channelUniqueUsers / uniqueUsersUnlocked * 100'
});

export const BI_PROJECTS_KNOWN_LIMITATIONS = Object.freeze([
  {
    code: 'no_category_column_in_projects',
    severity: 'info',
    message:
      'La tabla projects no dispone actualmente de una columna category; se devuelve category=null y se expone niche como clasificación disponible.'
  },
  {
    code: 'no_test_account_flag',
    severity: 'info',
    message:
      'Se excluyen todas las cuentas con role="admin" y los proyectos maestros (is_master=1), pero la base de datos aún no cuenta con un identificador explícito de cuentas de prueba con role="user".'
  },
  {
    code: 'user_level_vs_project_level_conversions',
    severity: 'important',
    message:
      'Las suscripciones PRO, operaciones DreamHost y atribución publicitaria pertenecen al usuario (user_id) y no causalmente a un proyecto maestro concreto. No sumes métricas por usuario entre distintos proyectos maestros; utiliza portfolioTotalsDeduplicated.'
  },
  {
    code: 'pro_activation_independent_from_l4',
    severity: 'important',
    message: `${PRO_ACTIVATION_DISCLAIMER} Además, tener Plan PRO activo es una dimensión independiente de L4 (comercialización del proyecto).`
  },
  {
    code: 'external_affiliate_sales_unobservable',
    severity: 'important',
    message:
      'Los prospectos captados (leads) representan envíos de formulario sin PII y no implican ventas confirmadas del usuario como afiliado. La publicación real en redes sociales (Instagram/TikTok/YouTube) tampoco es observable desde el SaaS.'
  },
  {
    code: 'whatsapp_clicks_lifetime_only',
    severity: 'info',
    message:
      'landing_pages.whatsapp_clicks es un contador histórico acumulado (daily_analytics no almacena whatsapp_clicks por día), por lo que whatsappClicksInPeriod se devuelve como null (dato no disponible por periodo).'
  },
  {
    code: 'visits_reliability_caveat',
    severity: 'info',
    message:
      'Las visitas excluyen visitas autenticadas del dueño/administrador mediante shouldRecordVisit, pero pueden incluir tráfico automatizado o previsualizaciones anónimas.'
  },
  {
    code: 'dreamhost_revenue_policy',
    severity: 'important',
    message: BI_REVENUE_POLICY_NOTE
  }
]);

// ============================================================================
// UTILIDADES DE PARSEO, VALIDACIÓN Y SANITIZACIÓN SIN PII
// ============================================================================

const round2 = (num) => Math.round((Number(num) || 0) * 100) / 100;

const safePct = (part, total) => {
  if (!total || total <= 0) return null;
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

const isRowActive = (val) => val !== 0 && val !== false && val !== '0';

const safeParseJson = (raw, fallback = null) => {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'object') return raw;
  try {
    let parsed = JSON.parse(raw);
    if (typeof parsed === 'string') {
      parsed = JSON.parse(parsed);
    }
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
};

const normalizeOptionalString = (value) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>'")\]]+/gi;
const BARE_PRIVATE_LINK_PATTERN = /\b(?:go\.hotmart\.com|pay\.hotmart\.com|hotm\.art|wa\.me|chat\.whatsapp\.com|t\.me|bit\.ly)\/[^\s<>'")\]]+/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const PREFIXED_SECRET_PATTERN = /\b(?:sk_live_|sk_test_|pk_live_|pk_test_|rk_live_|whsec_|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|gho_[0-9A-Za-z]{20,}|xox[baprs]-[0-9A-Za-z-]{10,})[0-9A-Za-z._-]*\b/g;
const KEY_VALUE_SECRET_PATTERN = /\b(?:api[_-]?key|secret|access[_-]?token|refresh[_-]?token|password|passwd|contrase(?:ñ|n)a|clave)\s*[:=]\s*['"]?[^\s'",;]{4,}['"]?/gi;
const PHONE_PATTERN = /(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,}\d{3,4}/g;

/**
 * Minimiza posibles exposiciones accidentales de PII, credenciales o enlaces privados dentro de
 * campos de texto libre (nombre del proyecto, nicho, producto, descripción y resúmenes estratégicos).
 */
export const sanitizeBiFreeText = (raw, { maxLen = 160 } = {}) => {
  if (typeof raw !== 'string') {
    return { value: null, redacted: false };
  }
  let text = raw
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!text) return { value: null, redacted: false };

  let redacted = false;

  const applyPattern = (regex, replacement) => {
    regex.lastIndex = 0;
    if (regex.test(text)) {
      redacted = true;
      regex.lastIndex = 0;
      text = text.replace(regex, replacement);
    }
    regex.lastIndex = 0;
  };

  applyPattern(EMAIL_PATTERN, '[email_redacted]');
  applyPattern(URL_PATTERN, '[url_redacted]');
  applyPattern(BARE_PRIVATE_LINK_PATTERN, '[url_redacted]');
  applyPattern(JWT_PATTERN, '[credential_redacted]');
  applyPattern(BEARER_TOKEN_PATTERN, '[credential_redacted]');
  applyPattern(PREFIXED_SECRET_PATTERN, '[credential_redacted]');
  applyPattern(KEY_VALUE_SECRET_PATTERN, '[credential_redacted]');

  text = text.replace(PHONE_PATTERN, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 9) {
      redacted = true;
      return '[phone_redacted]';
    }
    return match;
  });
  PHONE_PATTERN.lastIndex = 0;

  if (text.length > maxLen) {
    text = `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }

  return { value: text || null, redacted };
};

export const normalizeCommissionRate = (rawRate, rawPrice = null) => {
  if (rawRate === null || rawRate === undefined || rawRate === '') {
    return {
      commissionRateRatio: null,
      commissionRatePercent: null,
      estimatedCommissionAmount: null
    };
  }
  const num = Number(rawRate);
  if (!Number.isFinite(num) || num <= 0) {
    return {
      commissionRateRatio: null,
      commissionRatePercent: null,
      estimatedCommissionAmount: null
    };
  }
  // `projects.commission_rate` es DECIMAL(5,4) guardado como ratio (ej: 0.5000 = 50%).
  // Si existiera un registro heredado > 1 (ej: 50), se normaliza defensivamente.
  const ratio = num <= 1 ? num : Math.min(num, 100) / 100;
  const percent = round2(ratio * 100);
  const priceNum = rawPrice !== null && rawPrice !== undefined && rawPrice !== '' ? Number(rawPrice) : null;
  const estimatedCommissionAmount =
    priceNum !== null && Number.isFinite(priceNum) && priceNum > 0
      ? round2(priceNum * ratio)
      : null;

  return {
    commissionRateRatio: Math.round(ratio * 10000) / 10000,
    commissionRatePercent: percent,
    estimatedCommissionAmount
  };
};

const normalizeValidUrl = (val) => {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed === '#' || trimmed === 'https://chat.whatsapp.com/demo') {
    return null;
  }
  if (!/^https?:\/\/.+/i.test(trimmed)) return null;
  return trimmed;
};

const extractAffiliateLinkUrls = (rawAffiliateLinks) => {
  const parsed = safeParseJson(rawAffiliateLinks, []);
  if (!Array.isArray(parsed)) return [];
  const urls = [];
  for (const item of parsed) {
    const candidate = normalizeValidUrl(typeof item === 'string' ? item : item?.url);
    if (candidate) urls.push(candidate);
  }
  return urls;
};

/**
 * Determina de forma estrictamente booleana si un proyecto individual tiene un Hotlink
 * configurado por el usuario, excluyendo placeholders y URLs heredadas del proyecto maestro.
 * Jamás retorna ni registra la URL del afiliado.
 */
export const evaluateProjectHotlinkConfigured = ({
  childAffiliateLinks = null,
  childMultimediaUpsellUrl = null,
  childSelectedHotlinkUrl = null,
  childLandingUpsellUrls = [],
  masterAffiliateLinks = null,
  masterMultimediaUpsellUrl = null,
  masterDigitalProductUrl = null,
  masterSalesPageUrl = null
} = {}) => {
  const inheritedUrls = new Set();
  for (const u of extractAffiliateLinkUrls(masterAffiliateLinks)) inheritedUrls.add(u);
  const mUpsell = normalizeValidUrl(masterMultimediaUpsellUrl);
  if (mUpsell) inheritedUrls.add(mUpsell);
  const mDigital = normalizeValidUrl(masterDigitalProductUrl);
  if (mDigital) inheritedUrls.add(mDigital);
  const mSales = normalizeValidUrl(masterSalesPageUrl);
  if (mSales) inheritedUrls.add(mSales);

  const childCandidates = [
    ...extractAffiliateLinkUrls(childAffiliateLinks),
    normalizeValidUrl(childMultimediaUpsellUrl),
    normalizeValidUrl(childSelectedHotlinkUrl),
    ...(Array.isArray(childLandingUpsellUrls) ? childLandingUpsellUrls.map(normalizeValidUrl) : [])
  ].filter(Boolean);

  for (const url of childCandidates) {
    if (!inheritedUrls.has(url)) {
      return true;
    }
  }
  return false;
};

const extractStrategySummary = (rawStrategyJson) => {
  const strategy = safeParseJson(rawStrategyJson, null);
  if (!strategy || typeof strategy !== 'object') {
    return {
      hasStrategy: false,
      summary: null
    };
  }

  const rawShortDesc =
    (typeof strategy.shortDescription === 'string' && strategy.shortDescription) ||
    (typeof strategy.summary?.shortDescription === 'string' && strategy.summary.shortDescription) ||
    (typeof strategy.summary?.corePromise === 'string' && strategy.summary.corePromise) ||
    (typeof strategy.summary?.valueProposition === 'string' && strategy.summary.valueProposition) ||
    null;

  const rawExecSummary =
    (typeof strategy.summary === 'string' && strategy.summary) ||
    (typeof strategy.summary?.overview === 'string' && strategy.summary.overview) ||
    (typeof strategy.summary?.executiveSummary === 'string' && strategy.summary.executiveSummary) ||
    (typeof strategy.summary?.objective === 'string' && strategy.summary.objective) ||
    (typeof strategy.summary?.strategy === 'string' && strategy.summary.strategy) ||
    (typeof strategy.summary?.mainHook === 'string' && strategy.summary.mainHook) ||
    null;

  const avatars = Array.isArray(strategy.avatars) ? strategy.avatars : [];
  const modules = strategy.modules && typeof strategy.modules === 'object' ? strategy.modules : {};

  const objections = Array.isArray(modules.objections)
    ? modules.objections
    : Array.isArray(strategy.objections)
      ? strategy.objections
      : [];
  const benefits = Array.isArray(modules.benefits)
    ? modules.benefits
    : Array.isArray(strategy.benefits)
      ? strategy.benefits
      : [];
  const testimonials = Array.isArray(modules.testimonials)
    ? modules.testimonials
    : Array.isArray(strategy.testimonials)
      ? strategy.testimonials
      : [];

  const shortDescClean = sanitizeBiFreeText(rawShortDesc, { maxLen: 260 });
  const execSummaryClean = sanitizeBiFreeText(rawExecSummary, { maxLen: 360 });

  const hasContent = Boolean(
    shortDescClean.value ||
      execSummaryClean.value ||
      avatars.length > 0 ||
      objections.length > 0 ||
      benefits.length > 0 ||
      testimonials.length > 0 ||
      Object.keys(strategy).length > 0
  );

  if (!hasContent) {
    return { hasStrategy: false, summary: null };
  }

  return {
    hasStrategy: true,
    summary: {
      shortDescription: shortDescClean.value,
      executiveSummary: execSummaryClean.value,
      avatarsCount: avatars.length,
      hasObjections: objections.length > 0,
      hasBenefits: benefits.length > 0,
      hasTestimonials: testimonials.length > 0
    }
  };
};

const assertAllowedQueryParams = (query, allowedSet, ErrorClass = BiValidationError, code = 'BI_UNSUPPORTED_PARAMETER') => {
  if (!query || typeof query !== 'object') return;
  for (const key of Object.keys(query)) {
    if (!allowedSet.has(key)) {
      if (ErrorClass === BiProfileValidationError) {
        throw new BiProfileValidationError(
          `Parámetro no permitido: "${key}".`,
          400,
          code
        );
      }
      throw new BiValidationError(
        `Parámetro no permitido: "${key}".`,
        code,
        400
      );
    }
  }
};

const parseStrictDateParam = (raw, paramName) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  if (Array.isArray(raw)) {
    throw new BiValidationError(`El parámetro "${paramName}" no admite valores múltiples.`, 'BI_INVALID_DATE');
  }
  const str = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    throw new BiValidationError(`El parámetro "${paramName}" debe tener formato YYYY-MM-DD.`, 'BI_INVALID_DATE');
  }
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new BiValidationError(`La fecha indicada en "${paramName}" no es válida.`, 'BI_INVALID_DATE');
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
      throw new BiValidationError('El parámetro "from" no puede ser posterior a "to".', 'BI_INVALID_DATE_RANGE');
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
    hasWindow: Boolean(from || to),
    fromMs: from ? Date.parse(`${from}T00:00:00.000Z`) : null,
    toMs: to ? Date.parse(`${to}T23:59:59.999Z`) : null,
    fromSql: from ? `${from} 00:00:00` : null,
    toSql: to ? `${to} 23:59:59` : null
  };
};

const isDateInWindow = (val, dateWindow) => {
  if (!dateWindow?.hasWindow) return true;
  const d = toValidDate(val);
  if (!d) return false;
  const ms = d.getTime();
  if (dateWindow.fromMs !== null && ms < dateWindow.fromMs) return false;
  if (dateWindow.toMs !== null && ms > dateWindow.toMs) return false;
  return true;
};

const parseBooleanParam = (raw, paramName, defaultVal = null) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultVal;
  if (Array.isArray(raw)) {
    throw new BiValidationError(`El parámetro "${paramName}" no admite valores múltiples.`, 'BI_INVALID_BOOLEAN');
  }
  const norm = String(raw).trim().toLowerCase();
  if (norm === 'true' || norm === '1') return true;
  if (norm === 'false' || norm === '0') return false;
  throw new BiValidationError(`El parámetro "${paramName}" debe ser true o false.`, 'BI_INVALID_BOOLEAN');
};

const parseEnumParam = (raw, allowedSet, paramName, defaultVal = null, caseSensitive = false) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultVal;
  if (Array.isArray(raw)) {
    throw new BiValidationError(`El parámetro "${paramName}" no admite valores múltiples.`, 'BI_INVALID_ENUM');
  }
  const trimmed = String(raw).trim();
  const value = caseSensitive ? trimmed : trimmed.toLowerCase();
  if (!allowedSet.has(value)) {
    throw new BiValidationError(
      `Valor inválido para "${paramName}". Valores permitidos: ${Array.from(allowedSet).join(', ')}.`,
      'BI_INVALID_ENUM'
    );
  }
  return value;
};

const parseOptionalPositiveInt = (raw, paramName, maxVal = Number.MAX_SAFE_INTEGER) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  if (Array.isArray(raw)) {
    throw new BiValidationError(`El parámetro "${paramName}" no admite valores múltiples.`, 'BI_INVALID_INTEGER');
  }
  const str = String(raw).trim();
  if (!/^[1-9]\d{0,11}$/.test(str)) {
    throw new BiValidationError(`El parámetro "${paramName}" debe ser un entero positivo.`, 'BI_INVALID_INTEGER');
  }
  const n = Number(str);
  if (!Number.isSafeInteger(n) || n <= 0 || n > maxVal) {
    throw new BiValidationError(
      `El parámetro "${paramName}" está fuera de rango válido.`,
      'BI_INVALID_INTEGER'
    );
  }
  return n;
};

const parsePagination = (
  query = {},
  {
    defaultLimit = BI_DEFAULT_LIMIT,
    maxLimit = BI_MAX_LIMIT,
    ErrorClass = BiValidationError,
    errorCode = 'BI_INVALID_PAGINATION'
  } = {}
) => {
  const throwErr = (msg) => {
    if (ErrorClass === BiProfileValidationError) {
      throw new BiProfileValidationError(msg, 400, errorCode);
    }
    throw new BiValidationError(msg, errorCode, 400);
  };

  let page = BI_DEFAULT_PAGE;
  if (query.page !== undefined && query.page !== null && String(query.page).trim() !== '') {
    if (Array.isArray(query.page)) throwErr('El parámetro "page" no admite valores múltiples.');
    const parsedPage = Number(query.page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1 || parsedPage > 100000) {
      throwErr('El parámetro "page" debe ser un entero positivo.');
    }
    page = parsedPage;
  }

  let limit = defaultLimit;
  let limitCapped = false;
  if (query.limit !== undefined && query.limit !== null && String(query.limit).trim() !== '') {
    if (Array.isArray(query.limit)) throwErr('El parámetro "limit" no admite valores múltiples.');
    const parsedLimit = Number(query.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      throwErr(`El parámetro "limit" debe ser un entero entre 1 y ${maxLimit}.`);
    }
    if (parsedLimit > maxLimit) {
      limit = maxLimit;
      limitCapped = true;
    } else {
      limit = parsedLimit;
    }
  }

  return {
    page,
    limit,
    offset: (page - 1) * limit,
    maxLimit,
    limitCapped
  };
};

const safeQueryRows = async (dbPool, sql, params = [], { optional = false } = {}) => {
  try {
    const [rows] = await dbPool.query(sql, params);
    return { rows: Array.isArray(rows) ? rows : [], available: true };
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE' || err?.errno === 1146) {
      return { rows: [], available: false };
    }
    if (optional && (err?.code === 'ER_BAD_FIELD_ERROR' || err?.errno === 1054)) {
      return { rows: [], available: false };
    }
    throw err;
  }
};

const chunkIds = (ids, chunkSize = 1000) => {
  const unique = Array.from(new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)));
  const chunks = [];
  for (let i = 0; i < unique.length; i += chunkSize) {
    chunks.push(unique.slice(i, i + chunkSize));
  }
  return chunks;
};

// ============================================================================
// 1. CATÁLOGO DE PROYECTOS MAESTROS (`GET /api/bi/v1/master-projects`)
// ============================================================================

export const getBiMasterProjectsCatalog = async (query = {}, dbPool = pool, now = new Date()) => {
  assertAllowedQueryParams(query, CATALOG_ALLOWED_PARAMS);

  const availability = parseEnumParam(query.availability, ALLOWED_AVAILABILITY_FILTERS, 'availability', 'all');
  const hasDigitalProduct = parseBooleanParam(query.hasDigitalProduct, 'hasDigitalProduct', null);
  const includeStrategySummary = parseBooleanParam(query.includeStrategySummary, 'includeStrategySummary', true);
  const pagination = parsePagination(query);

  let niche = null;
  if (query.niche !== undefined && query.niche !== null && String(query.niche).trim() !== '') {
    if (Array.isArray(query.niche)) {
      throw new BiValidationError('El parámetro "niche" no admite valores múltiples.', 'BI_INVALID_PARAMETER');
    }
    niche = String(query.niche).trim();
    if (niche.length > 100) {
      throw new BiValidationError('El parámetro "niche" no puede superar 100 caracteres.', 'BI_INVALID_PARAMETER');
    }
  }

  const conditions = ['COALESCE(p.is_master, 0) = 1'];
  const params = [];

  if (availability === 'active') {
    conditions.push('(p.is_active IS NULL OR p.is_active = 1)');
  } else if (availability === 'inactive') {
    conditions.push('p.is_active = 0');
  }

  if (niche) {
    const escapedNiche = niche.replace(/[\\%_]/g, (ch) => `\\${ch}`);
    conditions.push("p.niche LIKE ? ESCAPE '\\\\'");
    params.push(`%${escapedNiche}%`);
  }

  if (hasDigitalProduct === true) {
    conditions.push(
      "((p.product_name IS NOT NULL AND TRIM(p.product_name) <> '') OR (p.digital_product_url IS NOT NULL AND TRIM(p.digital_product_url) <> ''))"
    );
  } else if (hasDigitalProduct === false) {
    conditions.push(
      "((p.product_name IS NULL OR TRIM(p.product_name) = '') AND (p.digital_product_url IS NULL OR TRIM(p.digital_product_url) = ''))"
    );
  }

  const whereSql = conditions.join(' AND ');

  const { rows: summaryRows } = await safeQueryRows(
    dbPool,
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN p.is_active IS NULL OR p.is_active = 1 THEN 1 ELSE 0 END) AS active_count,
            SUM(CASE WHEN p.is_active = 0 THEN 1 ELSE 0 END) AS inactive_count
     FROM projects p
     WHERE ${whereSql}`,
    params
  );

  const totalItems = Number(summaryRows[0]?.total || 0);
  const activeMasterProjects = Number(summaryRows[0]?.active_count || 0);
  const inactiveMasterProjects = Number(summaryRows[0]?.inactive_count || 0);

  const { rows: masterRows } = await safeQueryRows(
    dbPool,
    `SELECT p.id, p.name, p.niche, p.product_name, p.description,
            p.full_price, p.commission_rate, p.is_active,
            p.digital_product_url, p.lead_magnet_type, p.lead_magnet_url,
            p.sales_page_url, p.whatsapp_group_url,
            p.hotmart_rating, p.hotmart_temperature, p.hotmart_blueprint,
            p.strategy_json, p.multimedia_json,
            p.created_at, p.updated_at
     FROM projects p
     WHERE ${whereSql}
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT ? OFFSET ?`,
    [...params, pagination.limit, pagination.offset]
  );

  const masterIds = masterRows.map((r) => Number(r.id)).filter((id) => Number.isInteger(id) && id > 0);
  const hooksByMaster = new Map();
  const carouselsByMaster = new Map();
  const articlesByMaster = new Map();
  const landingsByMaster = new Map();

  if (masterIds.length > 0) {
    const placeholders = masterIds.map(() => '?').join(', ');
    const [hooksRes, carouselsRes, articlesRes, landingsRes] = await Promise.all([
      safeQueryRows(
        dbPool,
        `SELECT project_id,
                COUNT(*) AS total_count,
                SUM(CASE WHEN is_active IS NULL OR is_active = 1 THEN 1 ELSE 0 END) AS available_count,
                SUM(CASE WHEN (is_active IS NULL OR is_active = 1) AND is_generated = 1 THEN 1 ELSE 0 END) AS ready_generated_count
         FROM project_hooks
         WHERE project_id IN (${placeholders})
         GROUP BY project_id`,
        masterIds,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT project_id,
                COUNT(*) AS total_count,
                SUM(CASE WHEN is_active IS NULL OR is_active = 1 THEN 1 ELSE 0 END) AS available_count,
                SUM(CASE WHEN (is_active IS NULL OR is_active = 1) AND is_generated = 1 THEN 1 ELSE 0 END) AS ready_generated_count
         FROM project_carousels
         WHERE project_id IN (${placeholders})
         GROUP BY project_id`,
        masterIds,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT project_id,
                COUNT(*) AS total_count,
                SUM(CASE WHEN is_active IS NULL OR is_active = 1 THEN 1 ELSE 0 END) AS available_count,
                SUM(CASE WHEN (is_active IS NULL OR is_active = 1) AND is_generated = 1 THEN 1 ELSE 0 END) AS ready_generated_count,
                SUM(CASE WHEN (is_active IS NULL OR is_active = 1) AND status = 'published' THEN 1 ELSE 0 END) AS published_count
         FROM articles
         WHERE project_id IN (${placeholders})
         GROUP BY project_id`,
        masterIds,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT project_id,
                COUNT(*) AS total_count,
                SUM(CASE WHEN is_published = 1 THEN 1 ELSE 0 END) AS published_count
         FROM landing_pages
         WHERE project_id IN (${placeholders})
         GROUP BY project_id`,
        masterIds,
        { optional: true }
      )
    ]);

    for (const r of hooksRes.rows) hooksByMaster.set(Number(r.project_id), r);
    for (const r of carouselsRes.rows) carouselsByMaster.set(Number(r.project_id), r);
    for (const r of articlesRes.rows) articlesByMaster.set(Number(r.project_id), r);
    for (const r of landingsRes.rows) landingsByMaster.set(Number(r.project_id), r);
  }

  const items = masterRows.map((row) => {
    const id = Number(row.id);
    const active = isRowActive(row.is_active);
    const priceNum =
      row.full_price !== null && row.full_price !== undefined && row.full_price !== '' && Number(row.full_price) > 0
        ? round2(Number(row.full_price))
        : null;
    const commission = normalizeCommissionRate(row.commission_rate, priceNum);
    const mm = safeParseJson(row.multimedia_json, {}) || {};
    const stratInfo = extractStrategySummary(row.strategy_json);

    const hasLeadMagnetsArray = Array.isArray(mm.leadMagnets) && mm.leadMagnets.length > 0;
    const hasLeadMagnetUrl = Boolean(normalizeOptionalString(row.lead_magnet_url));
    const hasThankYouPage = Boolean(
      mm.thankYouPage && typeof mm.thankYouPage === 'object' && Object.keys(mm.thankYouPage).length > 0
    );

    const hookAgg = hooksByMaster.get(id);
    const carouselAgg = carouselsByMaster.get(id);
    const articleAgg = articlesByMaster.get(id);
    const landingAgg = landingsByMaster.get(id);

    const nameSan = sanitizeBiFreeText(row.name, { maxLen: 180 });
    const nicheSan = sanitizeBiFreeText(row.niche, { maxLen: 140 });
    const productSan = sanitizeBiFreeText(row.product_name, { maxLen: 180 });
    const descSan = sanitizeBiFreeText(row.description, { maxLen: 500 });

    return {
      masterProjectId: id,
      name: nameSan.value,
      niche: nicheSan.value,
      category: null,
      digitalProduct: {
        name: productSan.value,
        hasProductUrl: Boolean(normalizeOptionalString(row.digital_product_url)),
        price: priceNum,
        currency: null,
        commissionRateRatio: commission.commissionRateRatio,
        commissionRatePercent: commission.commissionRatePercent,
        estimatedCommissionAmount: commission.estimatedCommissionAmount,
        hotmartMetrics: {
          rating: sanitizeBiFreeText(row.hotmart_rating, { maxLen: 32 }).value,
          temperature: sanitizeBiFreeText(row.hotmart_temperature, { maxLen: 32 }).value,
          blueprint: sanitizeBiFreeText(row.hotmart_blueprint, { maxLen: 32 }).value
        }
      },
      description: descSan.value,
      availabilityStatus: active ? 'active' : 'inactive',
      isActive: active,
      createdAt: toIsoOrNull(row.created_at),
      updatedAt: toIsoOrNull(row.updated_at),
      libraryInventory: {
        reels: {
          available: Number(hookAgg?.available_count || 0),
          readyGenerated: Number(hookAgg?.ready_generated_count || 0),
          totalInMaster: Number(hookAgg?.total_count || 0)
        },
        carousels: {
          available: Number(carouselAgg?.available_count || 0),
          readyGenerated: Number(carouselAgg?.ready_generated_count || 0),
          totalInMaster: Number(carouselAgg?.total_count || 0)
        },
        articles: {
          available: Number(articleAgg?.available_count || 0),
          readyGenerated: Number(articleAgg?.ready_generated_count || 0),
          publishedAvailable: Number(articleAgg?.published_count || 0),
          totalInMaster: Number(articleAgg?.total_count || 0)
        }
      },
      readiness: {
        hasStrategy: stratInfo.hasStrategy,
        hasLeadMagnet: hasLeadMagnetsArray || hasLeadMagnetUrl,
        leadMagnetType: normalizeOptionalString(row.lead_magnet_type),
        hasThankYouPage,
        hasWhatsappGroup: Boolean(normalizeOptionalString(row.whatsapp_group_url)),
        hasSalesPageUrl: Boolean(normalizeOptionalString(row.sales_page_url)),
        masterLandingTemplatesCount: Number(landingAgg?.total_count || 0),
        masterPublishedLandingTemplatesCount: Number(landingAgg?.published_count || 0)
      },
      strategySummary: includeStrategySummary ? stratInfo.summary : null
    };
  });

  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / pagination.limit);

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      readOnly: true,
      generatedAt: now instanceof Date ? now.toISOString() : new Date(now).toISOString(),
      filters: {
        availability,
        niche,
        hasDigitalProduct,
        includeStrategySummary
      },
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        maxLimit: pagination.maxLimit,
        limitCapped: pagination.limitCapped,
        totalItems,
        totalPages,
        hasMore: pagination.page < totalPages
      },
      schemaNotes: [
        'La tabla projects no contiene columna category; se devuelve category=null y se utiliza niche como clasificación real disponible.',
        'La tabla projects no contiene columna currency; digitalProduct.currency se devuelve explícitamente como null para no asumir moneda.',
        'commissionRatePercent normaliza projects.commission_rate (almacenado como ratio DECIMAL(5,4)); cuando no existe precio o tasa válida se devuelve null.',
        'Las URLs de producto, páginas de venta o grupos se exponen exclusivamente como indicadores booleanos.'
      ]
    },
    summary: {
      totalMasterProjects: totalItems,
      activeMasterProjects,
      inactiveMasterProjects
    },
    items
  };
};

// ============================================================================
// 2. RENDIMIENTO COMERCIAL POR PROYECTO MAESTRO (`GET /api/bi/v1/master-projects/performance`)
// ============================================================================

const resolveUserChannelByModel = (userRow, touchModel = 'acquisition') => {
  if (touchModel === 'first_touch') return userRow.first_touch_channel || CHANNEL_CODES.UNKNOWN;
  if (touchModel === 'last_paid_touch') return userRow.last_paid_touch_channel || CHANNEL_CODES.UNKNOWN;
  if (touchModel === 'last_touch') return userRow.last_touch_channel || CHANNEL_CODES.UNKNOWN;
  return userRow.acquisition_channel || CHANNEL_CODES.UNKNOWN;
};

const resolveUserCampaignByModel = (userRow, touchModel = 'acquisition') => {
  if (touchModel === 'first_touch') {
    return normalizeOptionalString(userRow.first_utm_campaign) || normalizeOptionalString(userRow.first_campaign_id);
  }
  if (touchModel === 'last_paid_touch') {
    return normalizeOptionalString(userRow.last_paid_utm_campaign) || normalizeOptionalString(userRow.last_paid_campaign_id);
  }
  if (touchModel === 'last_touch') {
    return normalizeOptionalString(userRow.last_utm_campaign) || normalizeOptionalString(userRow.last_campaign_id);
  }
  return (
    normalizeOptionalString(userRow.last_paid_utm_campaign) ||
    normalizeOptionalString(userRow.last_paid_campaign_id) ||
    normalizeOptionalString(userRow.first_utm_campaign) ||
    normalizeOptionalString(userRow.first_campaign_id) ||
    normalizeOptionalString(userRow.last_utm_campaign) ||
    normalizeOptionalString(userRow.last_campaign_id)
  );
};

const matchesCampaignFilter = (userRow, campaign, touchModel) => {
  if (!campaign) return true;
  const needle = campaign.toLowerCase();
  const matchPair = (utmVal, idVal) => {
    const u = typeof utmVal === 'string' ? utmVal.toLowerCase() : '';
    const id = typeof idVal === 'string' ? idVal.toLowerCase() : '';
    return (u && u.includes(needle)) || (id && id === needle);
  };
  if (touchModel === 'first_touch') return matchPair(userRow.first_utm_campaign, userRow.first_campaign_id);
  if (touchModel === 'last_paid_touch') return matchPair(userRow.last_paid_utm_campaign, userRow.last_paid_campaign_id);
  if (touchModel === 'last_touch') return matchPair(userRow.last_utm_campaign, userRow.last_campaign_id);
  return (
    matchPair(userRow.last_paid_utm_campaign, userRow.last_paid_campaign_id) ||
    matchPair(userRow.first_utm_campaign, userRow.first_campaign_id) ||
    matchPair(userRow.last_utm_campaign, userRow.last_campaign_id)
  );
};

const fetchPerProjectActivityAggregates = async (dbPool, projectIds = [], dateWindow = null) => {
  const landingsByProject = new Map();
  const dailyAnalyticsByProject = new Map();
  const leadsByProject = new Map();
  const hooksByProject = new Map();
  const carouselsByProject = new Map();
  const articlesByProject = new Map();
  const emailsByProject = new Map();
  const whatsappByProject = new Map();

  let dailyAnalyticsTableAvailable = true;
  let leadsTableAvailable = true;

  const chunks = chunkIds(projectIds, 1000);
  for (const chunk of chunks) {
    const ph = chunk.map(() => '?').join(', ');

    const periodDateClause = dateWindow?.hasWindow
      ? [
          dateWindow.fromSql ? 'created_at >= ?' : null,
          dateWindow.toSql ? 'created_at <= ?' : null
        ]
          .filter(Boolean)
          .join(' AND ')
      : null;
    const periodDateParams = dateWindow?.hasWindow
      ? [dateWindow.fromSql, dateWindow.toSql].filter(Boolean)
      : [];

    const lpPeriodExpr = periodDateClause ? `CASE WHEN ${periodDateClause} THEN 1 ELSE 0 END` : '0';
    const hooksPeriodClause = dateWindow?.hasWindow
      ? [dateWindow.fromSql ? 'h.created_at >= ?' : null, dateWindow.toSql ? 'h.created_at <= ?' : null]
          .filter(Boolean)
          .join(' AND ')
      : null;
    const carouselsPeriodClause = dateWindow?.hasWindow
      ? [dateWindow.fromSql ? 'c.created_at >= ?' : null, dateWindow.toSql ? 'c.created_at <= ?' : null]
          .filter(Boolean)
          .join(' AND ')
      : null;
    const articlesPeriodClause = dateWindow?.hasWindow
      ? [
          dateWindow.fromSql ? 'COALESCE(a.unlocked_at, a.published_at, a.created_at) >= ?' : null,
          dateWindow.toSql ? 'COALESCE(a.unlocked_at, a.published_at, a.created_at) <= ?' : null
        ]
          .filter(Boolean)
          .join(' AND ')
      : null;
    const leadsPeriodClause = dateWindow?.hasWindow
      ? [dateWindow.fromSql ? 'l.captured_at >= ?' : null, dateWindow.toSql ? 'l.captured_at <= ?' : null]
          .filter(Boolean)
          .join(' AND ')
      : null;

    const daConditions = [`lp.project_id IN (${ph})`];
    const daParams = [...chunk];
    if (dateWindow?.from) {
      daConditions.push('da.date >= ?');
      daParams.push(dateWindow.from);
    }
    if (dateWindow?.to) {
      daConditions.push('da.date <= ?');
      daParams.push(dateWindow.to);
    }

    const [
      lpRes,
      lpHotlinkRes,
      daRes,
      leadsRes,
      hooksRes,
      carouselsRes,
      articlesRes,
      emailsRes,
      waRes
    ] = await Promise.all([
      safeQueryRows(
        dbPool,
        `SELECT project_id,
                COUNT(*) AS total_created,
                SUM(CASE WHEN is_published = 1 THEN 1 ELSE 0 END) AS published_count,
                SUM(CASE WHEN custom_domain IS NOT NULL AND TRIM(custom_domain) <> '' THEN 1 ELSE 0 END) AS custom_domain_count,
                SUM(CASE WHEN COALESCE(visits, 0) > 0 THEN 1 ELSE 0 END) AS pages_with_traffic,
                SUM(COALESCE(visits, 0)) AS lifetime_visits,
                SUM(COALESCE(thankyou_visits, 0)) AS lifetime_thankyou_visits,
                SUM(COALESCE(whatsapp_clicks, 0)) AS lifetime_whatsapp_clicks,
                SUM(${lpPeriodExpr}) AS created_in_period,
                MAX(created_at) AS last_created_at
         FROM landing_pages
         WHERE project_id IN (${ph})
         GROUP BY project_id`,
        [...periodDateParams, ...chunk],
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT project_id, thankyoupage_json
         FROM landing_pages
         WHERE project_id IN (${ph})
           AND thankyoupage_json IS NOT NULL`,
        chunk,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT lp.project_id,
                SUM(COALESCE(da.visits, 0)) AS period_visits,
                SUM(COALESCE(da.thankyou_visits, 0)) AS period_thankyou_visits,
                COUNT(DISTINCT CASE WHEN COALESCE(da.visits, 0) > 0 THEN da.page_id ELSE NULL END) AS pages_with_period_traffic
         FROM daily_analytics da
         JOIN landing_pages lp ON lp.id = da.page_id
         WHERE ${daConditions.join(' AND ')}
         GROUP BY lp.project_id`,
        daParams,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT lp.project_id,
                COUNT(l.id) AS lifetime_leads,
                COUNT(DISTINCT l.page_id) AS pages_with_leads,
                SUM(${leadsPeriodClause ? `CASE WHEN ${leadsPeriodClause} THEN 1 ELSE 0 END` : '0'}) AS period_leads,
                MAX(l.captured_at) AS last_lead_captured_at
         FROM leads l
         JOIN landing_pages lp ON lp.id = l.page_id
         WHERE lp.project_id IN (${ph})
         GROUP BY lp.project_id`,
        [...periodDateParams, ...chunk],
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT h.project_id,
                SUM(CASE WHEN h.master_hook_id IS NOT NULL AND h.is_generated = 1 THEN 1 ELSE 0 END) AS unlocked_from_master,
                SUM(CASE WHEN h.master_hook_id IS NULL AND h.is_generated = 1 THEN 1 ELSE 0 END) AS created_own,
                SUM(CASE WHEN h.is_generated = 1 THEN 1 ELSE 0 END) AS generated_total,
                SUM(${hooksPeriodClause ? `CASE WHEN h.is_generated = 1 AND ${hooksPeriodClause} THEN 1 ELSE 0 END` : '0'}) AS generated_in_period,
                MAX(CASE WHEN h.is_generated = 1 THEN h.created_at ELSE NULL END) AS last_at
         FROM project_hooks h
         WHERE h.project_id IN (${ph})
         GROUP BY h.project_id`,
        [...periodDateParams, ...chunk],
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT c.project_id,
                SUM(CASE WHEN c.master_carousel_id IS NOT NULL AND c.is_generated = 1 THEN 1 ELSE 0 END) AS unlocked_from_master,
                SUM(CASE WHEN c.master_carousel_id IS NULL AND c.is_generated = 1 THEN 1 ELSE 0 END) AS created_own,
                SUM(CASE WHEN c.is_generated = 1 THEN 1 ELSE 0 END) AS generated_total,
                SUM(${carouselsPeriodClause ? `CASE WHEN c.is_generated = 1 AND ${carouselsPeriodClause} THEN 1 ELSE 0 END` : '0'}) AS generated_in_period,
                MAX(CASE WHEN c.is_generated = 1 THEN c.created_at ELSE NULL END) AS last_at
         FROM project_carousels c
         WHERE c.project_id IN (${ph})
         GROUP BY c.project_id`,
        [...periodDateParams, ...chunk],
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT a.project_id,
                SUM(CASE WHEN a.master_article_id IS NOT NULL AND a.is_generated = 1 THEN 1 ELSE 0 END) AS unlocked_from_master,
                SUM(CASE WHEN a.master_article_id IS NULL AND a.is_generated = 1 THEN 1 ELSE 0 END) AS created_own,
                SUM(CASE WHEN a.is_generated = 1 THEN 1 ELSE 0 END) AS generated_total,
                SUM(CASE WHEN a.is_generated = 1 AND a.status = 'published' THEN 1 ELSE 0 END) AS published_count,
                SUM(${articlesPeriodClause ? `CASE WHEN a.is_generated = 1 AND ${articlesPeriodClause} THEN 1 ELSE 0 END` : '0'}) AS generated_in_period,
                MAX(CASE WHEN a.is_generated = 1 THEN COALESCE(a.published_at, a.created_at) ELSE NULL END) AS last_at
         FROM articles a
         WHERE a.project_id IN (${ph})
         GROUP BY a.project_id`,
        [...periodDateParams, ...chunk],
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT es.project_id,
                COUNT(DISTINCT es.id) AS sequences_count,
                SUM(CASE WHEN em.is_generated = 1 THEN 1 ELSE 0 END) AS generated_messages_count,
                MAX(COALESCE(em.updated_at, es.updated_at, es.created_at)) AS last_at
         FROM email_sequences es
         LEFT JOIN email_messages em ON em.sequence_id = es.id
         WHERE es.project_id IN (${ph})
         GROUP BY es.project_id`,
        chunk,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT project_id,
                COUNT(*) AS launches_count,
                MAX(COALESCE(updated_at, created_at)) AS last_at
         FROM whatsapp_lanzamientos
         WHERE project_id IN (${ph})
         GROUP BY project_id`,
        chunk,
        { optional: true }
      )
    ]);

    if (!daRes.available) dailyAnalyticsTableAvailable = false;
    if (!leadsRes.available) leadsTableAvailable = false;

    const landingUpsellUrlsByProject = new Map();
    for (const r of lpHotlinkRes.rows) {
      const pid = Number(r.project_id);
      const ty = safeParseJson(r.thankyoupage_json, null);
      const url = normalizeValidUrl(ty?.upsellButtonUrl);
      if (url) {
        if (!landingUpsellUrlsByProject.has(pid)) landingUpsellUrlsByProject.set(pid, []);
        landingUpsellUrlsByProject.get(pid).push(url);
      }
    }

    for (const r of lpRes.rows) {
      const pid = Number(r.project_id);
      landingsByProject.set(pid, {
        totalCreated: Number(r.total_created || 0),
        publishedCount: Number(r.published_count || 0),
        customDomainCount: Number(r.custom_domain_count || 0),
        pagesWithTraffic: Number(r.pages_with_traffic || 0),
        lifetimeVisits: Number(r.lifetime_visits || 0),
        lifetimeThankYouVisits: Number(r.lifetime_thankyou_visits || 0),
        lifetimeWhatsappClicks: Number(r.lifetime_whatsapp_clicks || 0),
        createdInPeriod: Number(r.created_in_period || 0),
        lastCreatedAt: r.last_created_at || null,
        landingUpsellUrls: landingUpsellUrlsByProject.get(pid) || []
      });
    }
    for (const [pid, urls] of landingUpsellUrlsByProject.entries()) {
      if (!landingsByProject.has(pid)) {
        landingsByProject.set(pid, {
          totalCreated: 0,
          publishedCount: 0,
          customDomainCount: 0,
          pagesWithTraffic: 0,
          lifetimeVisits: 0,
          lifetimeThankYouVisits: 0,
          lifetimeWhatsappClicks: 0,
          createdInPeriod: 0,
          lastCreatedAt: null,
          landingUpsellUrls: urls
        });
      }
    }
    for (const r of daRes.rows) {
      dailyAnalyticsByProject.set(Number(r.project_id), {
        periodVisits: Number(r.period_visits || 0),
        periodThankYouVisits: Number(r.period_thankyou_visits || 0),
        pagesWithPeriodTraffic: Number(r.pages_with_period_traffic || 0)
      });
    }
    for (const r of leadsRes.rows) {
      leadsByProject.set(Number(r.project_id), {
        lifetimeLeads: Number(r.lifetime_leads || 0),
        pagesWithLeads: Number(r.pages_with_leads || 0),
        periodLeads: Number(r.period_leads || 0),
        lastLeadCapturedAt: r.last_lead_captured_at || null
      });
    }
    for (const r of hooksRes.rows) {
      hooksByProject.set(Number(r.project_id), {
        unlockedFromMaster: Number(r.unlocked_from_master || 0),
        createdOwn: Number(r.created_own || 0),
        generatedTotal: Number(r.generated_total || 0),
        generatedInPeriod: Number(r.generated_in_period || 0),
        lastAt: r.last_at || null
      });
    }
    for (const r of carouselsRes.rows) {
      carouselsByProject.set(Number(r.project_id), {
        unlockedFromMaster: Number(r.unlocked_from_master || 0),
        createdOwn: Number(r.created_own || 0),
        generatedTotal: Number(r.generated_total || 0),
        generatedInPeriod: Number(r.generated_in_period || 0),
        lastAt: r.last_at || null
      });
    }
    for (const r of articlesRes.rows) {
      articlesByProject.set(Number(r.project_id), {
        unlockedFromMaster: Number(r.unlocked_from_master || 0),
        createdOwn: Number(r.created_own || 0),
        generatedTotal: Number(r.generated_total || 0),
        publishedCount: Number(r.published_count || 0),
        generatedInPeriod: Number(r.generated_in_period || 0),
        lastAt: r.last_at || null
      });
    }
    for (const r of emailsRes.rows) {
      emailsByProject.set(Number(r.project_id), {
        sequencesCount: Number(r.sequences_count || 0),
        generatedMessagesCount: Number(r.generated_messages_count || 0),
        lastAt: r.last_at || null
      });
    }
    for (const r of waRes.rows) {
      whatsappByProject.set(Number(r.project_id), {
        launchesCount: Number(r.launches_count || 0),
        lastAt: r.last_at || null
      });
    }
  }

  return {
    landingsByProject,
    dailyAnalyticsByProject,
    leadsByProject,
    hooksByProject,
    carouselsByProject,
    articlesByProject,
    emailsByProject,
    whatsappByProject,
    dailyAnalyticsTableAvailable,
    leadsTableAvailable
  };
};

const fetchConsolidatedUsersByIds = async (dbPool, userIds = [], now = new Date()) => {
  const usersMap = new Map();
  const dreamhostByUser = new Map();

  const chunks = chunkIds(userIds, 1000);
  for (const chunk of chunks) {
    const ph = chunk.map(() => '?').join(', ');

    const [
      baseRes,
      projRes,
      lpRes,
      hookRes,
      carRes,
      artRes,
      subsRes,
      logsRes,
      dhRes
    ] = await Promise.all([
      safeQueryRows(
        dbPool,
        `SELECT u.id AS user_id, u.role AS user_role, u.is_active,
                u.plan_limits, u.subscription_status,
                u.created_at AS user_created_at, u.last_login_at, u.createdsurvey_at,
                ua.user_id AS has_attribution_row,
                ua.acquisition_channel, ua.first_touch_channel,
                ua.last_touch_channel, ua.last_paid_touch_channel,
                ua.first_utm_campaign, ua.first_campaign_id,
                ua.last_utm_campaign, ua.last_campaign_id,
                ua.last_paid_utm_campaign, ua.last_paid_campaign_id,
                uca.user_id AS has_uca_row,
                uca.registered_at AS uca_registered_at,
                uca.survey_completed_at, uca.first_project_at, uca.first_project_mode,
                uca.first_strategy_configured_at, uca.first_strategy_source,
                uca.first_landing_created_at, uca.first_reel_generated_at,
                uca.first_carousel_generated_at, uca.first_article_generated_at,
                uca.free_plan_limit_reached_at, uca.free_plan_limit_resource,
                uca.free_plan_limit_hits, uca.free_plan_limit_last_at,
                uca.personalized_support_accessed_at, uca.personalized_support_channel,
                uca.personalized_support_hits, uca.personalized_support_last_at,
                uca.pro_activated_at, uca.pro_activation_source, uca.pro_plan_slug,
                uca.last_relevant_activity_at, uca.last_relevant_activity_type
         FROM users u
         LEFT JOIN user_attribution ua ON ua.user_id = u.id
         LEFT JOIN user_commercial_activity uca ON uca.user_id = u.id
         WHERE u.id IN (${ph})
           AND LOWER(COALESCE(u.role, 'user')) <> 'admin'`,
        chunk
      ),
      safeQueryRows(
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
         WHERE p.user_id IN (${ph}) AND COALESCE(p.is_master, 0) = 0`,
        chunk,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT user_id, MIN(created_at) AS first_at, MAX(created_at) AS last_at, COUNT(*) AS total
         FROM landing_pages
         WHERE user_id IN (${ph})
         GROUP BY user_id`,
        chunk,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT p.user_id, MIN(h.created_at) AS first_at, MAX(h.created_at) AS last_at, COUNT(*) AS total
         FROM project_hooks h
         JOIN projects p ON h.project_id = p.id
         WHERE p.user_id IN (${ph}) AND COALESCE(p.is_master, 0) = 0 AND h.is_generated = 1
         GROUP BY p.user_id`,
        chunk,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT p.user_id, MIN(c.created_at) AS first_at, MAX(c.created_at) AS last_at, COUNT(*) AS total
         FROM project_carousels c
         JOIN projects p ON c.project_id = p.id
         WHERE p.user_id IN (${ph}) AND COALESCE(p.is_master, 0) = 0 AND c.is_generated = 1
         GROUP BY p.user_id`,
        chunk,
        { optional: true }
      ),
      safeQueryRows(
        dbPool,
        `SELECT a.user_id, MIN(COALESCE(a.published_at, a.created_at)) AS first_at,
                MAX(COALESCE(a.published_at, a.created_at)) AS last_at, COUNT(*) AS total
         FROM articles a
         LEFT JOIN projects p ON a.project_id = p.id
         WHERE a.user_id IN (${ph}) AND a.is_generated = 1
           AND (p.id IS NULL OR COALESCE(p.is_master, 0) = 0)
         GROUP BY a.user_id`,
        chunk,
        { optional: true }
      ),
      (async () => {
        const res = await safeQueryRows(
          dbPool,
          `SELECT id, user_id, plan_slug, plan_name, periodicity, status,
                  start_date, renewal_date, expires_at, created_at,
                  (hotmart_purchase_id IS NOT NULL AND hotmart_purchase_id <> '') AS has_hotmart_purchase_id,
                  tracking_parameters
           FROM user_subscriptions
           WHERE user_id IN (${ph})
           ORDER BY user_id ASC, COALESCE(start_date, created_at) ASC`,
          chunk,
          { optional: true }
        );
        if (res.available) return res;
        return safeQueryRows(
          dbPool,
          `SELECT id, user_id, plan_slug, status, created_at,
                  (hotmart_purchase_id IS NOT NULL AND hotmart_purchase_id <> '') AS has_hotmart_purchase_id
           FROM user_subscriptions
           WHERE user_id IN (${ph})
           ORDER BY user_id ASC, created_at ASC`,
          chunk,
          { optional: true }
        );
      })(),
      safeQueryRows(
        dbPool,
        `SELECT user_id, action_type, entity_id, details, created_at
         FROM system_activity_logs
         WHERE user_id IN (${ph})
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
      ),
      safeQueryRows(
        dbPool,
        `SELECT id, user_id, reported_purchase_date, estimated_commission, actual_commission,
                currency, purchase_verification_status, commission_status,
                approved_at, paid_at, pro_activation_linked, created_at
         FROM dreamhost_operations
         WHERE user_id IN (${ph})`,
        chunk,
        { optional: true }
      )
    ]);

    const projectsByUser = new Map();
    for (const r of projRes.rows) {
      const uid = Number(r.user_id);
      if (!projectsByUser.has(uid)) projectsByUser.set(uid, []);
      projectsByUser.get(uid).push(r);
    }
    const landingsByUser = new Map(lpRes.rows.map((r) => [Number(r.user_id), r]));
    const reelsByUser = new Map(hookRes.rows.map((r) => [Number(r.user_id), r]));
    const carouselsByUser = new Map(carRes.rows.map((r) => [Number(r.user_id), r]));
    const articlesByUser = new Map(artRes.rows.map((r) => [Number(r.user_id), r]));
    const subsByUser = new Map();
    for (const r of subsRes.rows) {
      const uid = Number(r.user_id);
      if (!subsByUser.has(uid)) subsByUser.set(uid, []);
      subsByUser.get(uid).push(r);
    }
    const logsByUser = new Map();
    for (const r of logsRes.rows) {
      const uid = Number(r.user_id);
      if (!logsByUser.has(uid)) logsByUser.set(uid, []);
      logsByUser.get(uid).push(r);
    }

    for (const op of dhRes.rows) {
      const uid = Number(op.user_id);
      if (!dreamhostByUser.has(uid)) dreamhostByUser.set(uid, []);
      dreamhostByUser.get(uid).push({
        id: Number(op.id),
        userId: uid,
        reportedPurchaseDate: toDateOnlyOrNull(op.reported_purchase_date),
        estimatedCommission:
          op.estimated_commission !== null && op.estimated_commission !== undefined
            ? Number(op.estimated_commission)
            : null,
        actualCommission:
          op.actual_commission !== null && op.actual_commission !== undefined
            ? Number(op.actual_commission)
            : null,
        currency: (op.currency || 'USD').toUpperCase(),
        purchaseVerificationStatus: op.purchase_verification_status || 'unverified',
        commissionStatus: op.commission_status || 'pending',
        approvedAt: toIsoOrNull(op.approved_at),
        paidAt: toIsoOrNull(op.paid_at),
        proActivationLinked: op.pro_activation_linked === 1 || op.pro_activation_linked === true,
        createdAt: toIsoOrNull(op.created_at)
      });
    }

    for (const row of baseRes.rows) {
      const uid = Number(row.user_id);
      const stored = row.has_uca_row ||
        row.uca_registered_at ||
        row.first_project_at ||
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
        userRow: {
          id: uid,
          created_at: row.user_created_at,
          last_login_at: row.last_login_at,
          createdsurvey_at: row.createdsurvey_at,
          subscription_status: row.subscription_status,
          plan_limits: row.plan_limits
        },
        stored,
        projectsRows: projectsByUser.get(uid) || [],
        landingAgg: landingsByUser.get(uid) || { first_at: null, last_at: null, total: 0 },
        reelAgg: reelsByUser.get(uid) || { first_at: null, last_at: null, total: 0 },
        carouselAgg: carouselsByUser.get(uid) || { first_at: null, last_at: null, total: 0 },
        articleAgg: articlesByUser.get(uid) || { first_at: null, last_at: null, total: 0 },
        subsRows: subsByUser.get(uid) || [],
        logsRows: logsByUser.get(uid) || [],
        now
      });

      usersMap.set(uid, {
        userId: uid,
        rawRow: row,
        registeredAt: consolidated.registeredAt,
        lastRelevantActivityAt: consolidated.latestActivity?.date || null,
        isActivePro: Boolean(consolidated.isActivePro),
        hasHistoricalProActivation: Boolean(consolidated.isActivePro || consolidated.proActivatedAt),
        proActivatedAt: consolidated.proActivatedAt
      });
    }
  }

  return { usersMap, dreamhostByUser };
};

const evaluateChildProjectSignals = ({
  projectRow,
  masterRow = null,
  lpAgg = null,
  daAgg = null,
  leadsAgg = null,
  hookAgg = null,
  carouselAgg = null,
  articleAgg = null,
  emailAgg = null,
  waAgg = null,
  hasDateWindow = false,
  dailyAnalyticsTableAvailable = true,
  leadsTableAvailable = true
}) => {
  const landingsTotal = lpAgg?.totalCreated || 0;
  const landingsPublished = lpAgg?.publishedCount || 0;
  const landingsCustomDomain = lpAgg?.customDomainCount || 0;
  const landingsWithLifetimeTraffic = lpAgg?.pagesWithTraffic || 0;

  const lifetimeVisits = lpAgg?.lifetimeVisits || 0;
  const lifetimeThankYouVisits = lpAgg?.lifetimeThankYouVisits || 0;
  const lifetimeWhatsappClicks = lpAgg?.lifetimeWhatsappClicks || 0;
  const lifetimeLeads = leadsTableAvailable ? (leadsAgg?.lifetimeLeads || 0) : null;

  const periodVisits = hasDateWindow
    ? (dailyAnalyticsTableAvailable ? (daAgg?.periodVisits || 0) : null)
    : null;
  const periodThankYouVisits = hasDateWindow
    ? (dailyAnalyticsTableAvailable ? (daAgg?.periodThankYouVisits || 0) : null)
    : null;
  const periodLeads = hasDateWindow
    ? (leadsTableAvailable ? (leadsAgg?.periodLeads || 0) : null)
    : null;

  const childMm = safeParseJson(projectRow.multimedia_json, null);
  const masterMm = masterRow ? safeParseJson(masterRow.multimedia_json, null) : null;

  const hasHotlinkConfigured = evaluateProjectHotlinkConfigured({
    childAffiliateLinks: projectRow.affiliate_links,
    childMultimediaUpsellUrl: projectRow.child_mm_upsell_url ?? childMm?.thankYouPage?.upsellButtonUrl ?? null,
    childSelectedHotlinkUrl: projectRow.child_selected_hotlink_url ?? childMm?.selectedHotlinkUrl ?? null,
    childLandingUpsellUrls: lpAgg?.landingUpsellUrls || [],
    masterAffiliateLinks: masterRow?.affiliate_links || null,
    masterMultimediaUpsellUrl: masterRow?.master_mm_upsell_url ?? masterMm?.thankYouPage?.upsellButtonUrl ?? null,
    masterDigitalProductUrl: masterRow?.digital_product_url || null,
    masterSalesPageUrl: masterRow?.sales_page_url || null
  });

  const reelsGenerated = hookAgg?.generatedTotal || 0;
  const carouselsGenerated = carouselAgg?.generatedTotal || 0;
  const articlesGenerated = articleAgg?.generatedTotal || 0;
  const emailSequences = emailAgg?.sequencesCount || 0;
  const emailGeneratedMessages = emailAgg?.generatedMessagesCount || 0;
  const whatsappLaunches = waAgg?.launchesCount || 0;

  // L3 — Implementación efectiva del proyecto (acción real del usuario, nunca herencia ni auto-estrategia sola)
  const hasUserContentActions = reelsGenerated > 0 || carouselsGenerated > 0 || articlesGenerated > 0;
  const hasMarketingAutomationActions = emailSequences > 0 || emailGeneratedMessages > 0 || whatsappLaunches > 0;
  const hasL3EffectiveImplementation = Boolean(
    landingsTotal > 0 ||
      hasHotlinkConfigured ||
      hasUserContentActions ||
      hasMarketingAutomationActions
  );

  // L4 — Señales observables de comercialización del negocio digital (independiente de PRO)
  const hasPublishedLanding = landingsPublished > 0;
  const hasExternalTraffic = hasPublishedLanding && lifetimeVisits > 0;
  const hasCapturedLeads = Boolean(leadsTableAvailable && (lifetimeLeads || 0) > 0);
  const hasL4CommercializationSignals = Boolean(hasExternalTraffic || hasCapturedLeads);

  let stage = 'created_or_unlocked_only';
  if (hasCapturedLeads) {
    stage = 'commercializing_with_leads';
  } else if (hasExternalTraffic) {
    stage = 'commercializing_with_traffic';
  } else if (hasPublishedLanding) {
    stage = 'landing_published_no_traffic';
  } else if (hasL3EffectiveImplementation) {
    stage = 'in_implementation';
  }

  return {
    landingsTotal,
    landingsPublished,
    landingsCustomDomain,
    landingsWithLifetimeTraffic,
    lifetimeVisits,
    lifetimeThankYouVisits,
    lifetimeWhatsappClicks,
    lifetimeLeads,
    periodVisits,
    periodThankYouVisits,
    periodLeads,
    hasHotlinkConfigured,
    reelsGenerated,
    carouselsGenerated,
    articlesGenerated,
    emailSequences,
    emailGeneratedMessages,
    whatsappLaunches,
    hasUserContentActions,
    hasMarketingAutomationActions,
    hasL3EffectiveImplementation,
    hasPublishedLanding,
    hasExternalTraffic,
    hasCapturedLeads,
    hasL4CommercializationSignals,
    stage
  };
};

const summarizeDreamhostOps = (ops = []) => {
  const uniqueUsers = new Set();
  let verifiedCount = 0;
  let paidCount = 0;
  let collectedCount = 0;

  for (const op of ops) {
    uniqueUsers.add(op.userId);
    if (op.purchaseVerificationStatus === 'verified') verifiedCount += 1;
    if (op.commissionStatus === 'paid') paidCount += 1;
    if (isDreamhostOperationCollected(op)) collectedCount += 1;
  }

  return {
    uniqueUsersWithOperation: uniqueUsers.size,
    operationsCount: ops.length,
    verifiedOperationsCount: verifiedCount,
    paidOperationsCount: paidCount,
    collectedOperationsCount: collectedCount,
    financialsByCurrency: aggregateDreamhostFinancialsByCurrency(ops)
  };
};

const buildChannelAndCampaignBreakdown = (userIdsSet, usersMap, touchModel) => {
  const totalUsers = userIdsSet.size;
  const channelCounts = new Map();
  const campaignCounts = new Map();

  for (const uid of userIdsSet) {
    const u = usersMap.get(uid);
    if (!u) continue;
    const ch = resolveUserChannelByModel(u.rawRow, touchModel);
    channelCounts.set(ch, (channelCounts.get(ch) || 0) + 1);

    const camp = resolveUserCampaignByModel(u.rawRow, touchModel);
    if (camp) {
      const key = `${ch}::${camp}`;
      const existing = campaignCounts.get(key) || { channel: ch, campaign: camp, uniqueUsers: 0 };
      existing.uniqueUsers += 1;
      campaignCounts.set(key, existing);
    }
  }

  const byChannel = Array.from(channelCounts.entries())
    .map(([channel, uniqueUsers]) => ({
      channel,
      channelLabel: CHANNEL_LABELS[channel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
      isPaid: isPaidChannel(channel),
      uniqueUsers,
      sharePct: safePct(uniqueUsers, totalUsers)
    }))
    .sort((a, b) => b.uniqueUsers - a.uniqueUsers || a.channel.localeCompare(b.channel));

  const topCampaigns = Array.from(campaignCounts.values())
    .map((item) => ({
      ...item,
      sharePct: safePct(item.uniqueUsers, totalUsers)
    }))
    .sort((a, b) => b.uniqueUsers - a.uniqueUsers || a.campaign.localeCompare(b.campaign))
    .slice(0, 15);

  return { byChannel, topCampaigns };
};

export const getBiMasterProjectsPerformance = async (query = {}, dbPool = pool, now = new Date()) => {
  assertAllowedQueryParams(query, PERFORMANCE_ALLOWED_PARAMS);

  const dateWindow = parseDateWindow(query);
  const masterProjectId = parseOptionalPositiveInt(query.masterProjectId, 'masterProjectId');
  const availability = parseEnumParam(query.availability, ALLOWED_AVAILABILITY_FILTERS, 'availability', 'all');
  const channel = parseEnumParam(query.channel, VALID_CHANNEL_SET, 'channel', null);
  const touchModel = parseEnumParam(query.touchModel, ALLOWED_TOUCH_MODELS, 'touchModel', 'acquisition');
  const planStatus = parseEnumParam(query.planStatus, ALLOWED_PLAN_STATUSES, 'planStatus', 'all');
  const cohortScope = parseEnumParam(query.cohortScope, ALLOWED_COHORT_SCOPES, 'cohortScope', 'all_unlocked_users');
  const activeWindowDays = parseOptionalPositiveInt(query.activeWindowDays, 'activeWindowDays', 365) || 30;
  const sortBy = parseEnumParam(query.sortBy, ALLOWED_PERFORMANCE_SORT_BY, 'sortBy', 'uniqueUsers', true);
  const sortDir = parseEnumParam(query.sortDir, ALLOWED_SORT_DIR, 'sortDir', 'desc');
  const pagination = parsePagination(query);

  let campaign = null;
  if (query.campaign !== undefined && query.campaign !== null && String(query.campaign).trim() !== '') {
    if (Array.isArray(query.campaign)) {
      throw new BiValidationError('El parámetro "campaign" no admite valores múltiples.', 'BI_INVALID_CAMPAIGN');
    }
    campaign = String(query.campaign).trim();
    if (campaign.length > 150) {
      throw new BiValidationError('El parámetro "campaign" no puede superar 150 caracteres.', 'BI_INVALID_CAMPAIGN');
    }
  }

  if ((cohortScope === 'acquired_in_period' || cohortScope === 'unlocked_in_period') && !dateWindow.hasWindow) {
    throw new BiValidationError(
      `El parámetro cohortScope="${cohortScope}" requiere definir al menos "from" o "to".`,
      'BI_DATE_WINDOW_REQUIRED'
    );
  }

  // 1. Cargar proyectos maestros filtrados
  const masterConditions = ['COALESCE(p.is_master, 0) = 1'];
  const masterParams = [];
  if (masterProjectId !== null) {
    masterConditions.push('p.id = ?');
    masterParams.push(masterProjectId);
  }
  if (availability === 'active') {
    masterConditions.push('(p.is_active IS NULL OR p.is_active = 1)');
  } else if (availability === 'inactive') {
    masterConditions.push('p.is_active = 0');
  }

  const { rows: masterRows } = await safeQueryRows(
    dbPool,
    `SELECT p.id, p.name, p.niche, p.product_name, p.is_active,
            p.full_price, p.commission_rate,
            p.affiliate_links, p.digital_product_url, p.sales_page_url, p.multimedia_json,
            p.created_at, p.updated_at
     FROM projects p
     WHERE ${masterConditions.join(' AND ')}
     ORDER BY p.id ASC`,
    masterParams
  );

  // Resumen separado de proyectos desde cero (master_parent_id IS NULL) para contexto global sin distorsionar maestros
  const { rows: scratchRows } = await safeQueryRows(
    dbPool,
    `SELECT COUNT(*) AS total_projects, COUNT(DISTINCT p.user_id) AS unique_users
     FROM projects p
     JOIN users u ON u.id = p.user_id
     WHERE COALESCE(p.is_master, 0) = 0
       AND p.master_parent_id IS NULL
       AND LOWER(COALESCE(u.role, 'user')) <> 'admin'`,
    [],
    { optional: true }
  );

  const unlinkedScratchProjectsSummary = {
    note: 'Proyectos individuales creados desde cero (master_parent_id IS NULL) excluidos de los totales de proyectos maestros.',
    uniqueUsers: Number(scratchRows[0]?.unique_users || 0),
    totalProjects: Number(scratchRows[0]?.total_projects || 0)
  };

  const nowDate = now instanceof Date ? now : new Date(now);
  const activeCutoffMs = nowDate.getTime() - activeWindowDays * 86400000;

  if (masterRows.length === 0) {
    return {
      meta: {
        apiVersion: BI_API_VERSION,
        readOnly: true,
        generatedAt: nowDate.toISOString(),
        filters: {
          from: dateWindow.from,
          to: dateWindow.to,
          masterProjectId,
          availability,
          channel,
          campaign,
          touchModel,
          planStatus,
          cohortScope,
          activeWindowDays,
          sortBy,
          sortDir
        },
        pagination: {
          page: pagination.page,
          limit: pagination.limit,
          maxLimit: pagination.maxLimit,
          limitCapped: pagination.limitCapped,
          totalItems: 0,
          totalPages: 0,
          hasMore: false
        },
        completeness: {
          isComplete: true,
          maxAggregationRows: BI_MAX_AGGREGATION_ROWS,
          scannedMasterProjectsCount: 0,
          scannedChildProjectsCount: 0,
          scannedUsersCount: 0
        },
        exclusionsApplied: {
          adminUsersExcluded: true,
          masterProjectsExcludedFromChildMetrics: true,
          testAccountsColumnAvailable: false
        },
        commercialLevels: BI_COMMERCIAL_LEVEL_DEFINITIONS,
        percentageDefinitions: BI_MASTER_PERFORMANCE_PERCENTAGE_DEFINITIONS,
        limitations: BI_PROJECTS_KNOWN_LIMITATIONS
      },
      portfolioTotalsDeduplicated: {
        note: 'Totales deduplicados sobre todo el conjunto filtrado, independientemente de la paginación.',
        uniqueUsersWithUnlockedMaster: 0,
        usersWithMultipleMasterProjects: 0,
        totalAssociatedChildProjects: 0,
        unlocksInPeriod: dateWindow.hasWindow ? 0 : null,
        usersAcquiredInPeriod: dateWindow.hasWindow ? 0 : null,
        usersWhoUnlockedInPeriod: dateWindow.hasWindow ? 0 : null,
        currentlyActiveProUsers: 0,
        currentlyFreeUsers: 0,
        usersWithHistoricalProActivation: 0,
        activeUsersInWindow: 0,
        usersWithL3EffectiveImplementation: 0,
        usersWithL4CommercializationSignals: 0,
        dreamhostLifetimeAssociated: summarizeDreamhostOps([]),
        dreamhostInPeriodAssociated: dateWindow.hasWindow ? summarizeDreamhostOps([]) : null,
        acquisitionBreakdown: { byChannel: [], topCampaigns: [] },
        unlinkedScratchProjectsSummary
      },
      items: []
    };
  }

  const masterIds = masterRows.map((m) => Number(m.id));

  // 2. Cargar relación maestro -> proyectos hijo y maestro -> desbloqueos (excluyendo administradores)
  const childRowsAll = [];
  const unlockRowsAll = [];

  for (const chunk of chunkIds(masterIds, 1000)) {
    const ph = chunk.map(() => '?').join(', ');
    const [childRes, unlockRes] = await Promise.all([
      safeQueryRows(
        dbPool,
        `SELECT p.id, p.user_id, p.master_parent_id, p.created_at, p.updated_at,
                p.affiliate_links, p.multimedia_json
         FROM projects p
         JOIN users u ON u.id = p.user_id
         WHERE COALESCE(p.is_master, 0) = 0
           AND LOWER(COALESCE(u.role, 'user')) <> 'admin'
           AND p.master_parent_id IN (${ph})`,
        chunk
      ),
      safeQueryRows(
        dbPool,
        `SELECT up.user_id, up.project_id AS master_project_id, up.created_at
         FROM unlocked_projects up
         JOIN users u ON u.id = up.user_id
         WHERE LOWER(COALESCE(u.role, 'user')) <> 'admin'
           AND up.project_id IN (${ph})`,
        chunk,
        { optional: true }
      )
    ]);
    childRowsAll.push(...childRes.rows);
    unlockRowsAll.push(...unlockRes.rows);
  }

  // Control explícito de límite de agregación (nunca devolver agregados silenciosamente incompletos)
  const candidateUserIdsSet = new Set();
  for (const c of childRowsAll) candidateUserIdsSet.add(Number(c.user_id));
  for (const u of unlockRowsAll) candidateUserIdsSet.add(Number(u.user_id));

  if (childRowsAll.length > BI_MAX_AGGREGATION_ROWS || candidateUserIdsSet.size > BI_MAX_AGGREGATION_ROWS) {
    throw new BiValidationError(
      `La consulta supera el límite máximo de agregación segura (${BI_MAX_AGGREGATION_ROWS} registros). Aplica filtros por masterProjectId, from/to o channel para acotar el resultado.`,
      'BI_AGGREGATION_LIMIT_EXCEEDED',
      422
    );
  }

  // 3. Cargar usuarios consolidados (reutilizando exactamente `consolidateUserCommercialActivity`) y DreamHost
  const { usersMap, dreamhostByUser } = await fetchConsolidatedUsersByIds(
    dbPool,
    Array.from(candidateUserIdsSet),
    nowDate
  );

  // Filtrado de usuarios por channel, campaign, planStatus y cohortScope=acquired_in_period
  const eligibleUsersSet = new Set();
  for (const [uid, u] of usersMap.entries()) {
    if (channel && resolveUserChannelByModel(u.rawRow, touchModel) !== channel) continue;
    if (campaign && !matchesCampaignFilter(u.rawRow, campaign, touchModel)) continue;
    if (planStatus === 'pro' && !u.isActivePro) continue;
    if (planStatus === 'free' && u.isActivePro) continue;
    if (cohortScope === 'acquired_in_period' && !isDateInWindow(u.registeredAt, dateWindow)) continue;
    eligibleUsersSet.add(uid);
  }

  // Construir mapa deduplicado de relación (masterId -> userId -> earliest unlockDate)
  const unlockPairsByMaster = new Map();
  for (const mid of masterIds) unlockPairsByMaster.set(mid, new Map());

  const recordUnlockPair = (mid, uid, dateVal) => {
    if (!eligibleUsersSet.has(uid)) return;
    const map = unlockPairsByMaster.get(mid);
    if (!map) return;
    const d = toValidDate(dateVal);
    const prev = map.get(uid);
    if (!prev || (d && (!prev.unlockDate || d.getTime() < prev.unlockDate.getTime()))) {
      map.set(uid, { userId: uid, unlockDate: d });
    }
  };

  for (const uRow of unlockRowsAll) {
    recordUnlockPair(Number(uRow.master_project_id), Number(uRow.user_id), uRow.created_at);
  }
  for (const cRow of childRowsAll) {
    recordUnlockPair(Number(cRow.master_parent_id), Number(cRow.user_id), cRow.created_at);
  }

  // Si cohortScope === 'unlocked_in_period', restringir parejas cuyo desbloqueo ocurrió dentro del periodo
  if (cohortScope === 'unlocked_in_period') {
    for (const [mid, pairMap] of unlockPairsByMaster.entries()) {
      for (const [uid, info] of pairMap.entries()) {
        if (!isDateInWindow(info.unlockDate, dateWindow)) {
          pairMap.delete(uid);
        }
      }
      unlockPairsByMaster.set(mid, pairMap);
    }
  }

  // Proyectos hijo elegibles (pertenecen a un par maestro-usuario elegible)
  const eligibleChildRows = childRowsAll.filter((c) => {
    const mid = Number(c.master_parent_id);
    const uid = Number(c.user_id);
    return unlockPairsByMaster.get(mid)?.has(uid);
  });

  // 4. Cargar agregados por proyecto hijo (sin N+1, en lotes de 1000)
  const eligibleChildProjectIds = eligibleChildRows.map((c) => Number(c.id));
  const perProjectAggs = await fetchPerProjectActivityAggregates(dbPool, eligibleChildProjectIds, dateWindow);

  // Agrupar proyectos hijo por maestro
  const childProjectsByMaster = new Map();
  for (const mid of masterIds) childProjectsByMaster.set(mid, []);
  for (const c of eligibleChildRows) {
    childProjectsByMaster.get(Number(c.master_parent_id)).push(c);
  }

  // 5. Calcular métricas por maestro + acumuladores globales deduplicados (sobre TODO el conjunto filtrado)
  const globalUsersSet = new Set();
  const masterCountPerUser = new Map();
  const globalUsersUnlockedInPeriod = new Set();
  const globalUsersAcquiredInPeriod = new Set();
  const globalUsersL3Set = new Set();
  const globalUsersL4Set = new Set();
  const globalDreamhostOpsMap = new Map();
  const globalDreamhostPeriodOpsMap = new Map();
  let globalUnlocksInPeriod = 0;

  const computedMasterItems = masterRows.map((masterRow) => {
    const mid = Number(masterRow.id);
    const pairMap = unlockPairsByMaster.get(mid) || new Map();
    const childRows = childProjectsByMaster.get(mid) || [];
    const masterUserIds = new Set(pairMap.keys());

    let unlocksInPeriodCount = 0;
    const timelineCounts = new Map();
    const usersUnlockedInPeriodSet = new Set();
    const usersAcquiredInPeriodSet = new Set();

    for (const [uid, info] of pairMap.entries()) {
      globalUsersSet.add(uid);
      masterCountPerUser.set(uid, (masterCountPerUser.get(uid) || 0) + 1);

      const u = usersMap.get(uid);
      if (dateWindow.hasWindow && u && isDateInWindow(u.registeredAt, dateWindow)) {
        usersAcquiredInPeriodSet.add(uid);
        globalUsersAcquiredInPeriod.add(uid);
      }

      if (dateWindow.hasWindow && isDateInWindow(info.unlockDate, dateWindow)) {
        unlocksInPeriodCount += 1;
        globalUnlocksInPeriod += 1;
        usersUnlockedInPeriodSet.add(uid);
        globalUsersUnlockedInPeriod.add(uid);
        const day = toDateOnlyOrNull(info.unlockDate);
        if (day) timelineCounts.set(day, (timelineCounts.get(day) || 0) + 1);
      } else if (!dateWindow.hasWindow && info.unlockDate) {
        const day = toDateOnlyOrNull(info.unlockDate);
        if (day) timelineCounts.set(day, (timelineCounts.get(day) || 0) + 1);
      }
    }

    // Métricas estrictamente a nivel de proyecto (aditivas entre proyectos, cero doble conteo)
    let landingsTotal = 0;
    let landingsPublished = 0;
    let landingsCustomDomain = 0;
    let landingsWithTraffic = 0;
    let landingsWithLeads = 0;
    let landingsCreatedInPeriod = 0;
    let projectsWithHotlink = 0;
    let projectsL3 = 0;
    let projectsL4 = 0;
    let projectsWithEmail = 0;
    let projectsWithWa = 0;

    let reelsUnlocked = 0;
    let reelsOwn = 0;
    let reelsGenerated = 0;
    let reelsInPeriod = 0;

    let carouselsUnlocked = 0;
    let carouselsOwn = 0;
    let carouselsGenerated = 0;
    let carouselsInPeriod = 0;

    let articlesUnlocked = 0;
    let articlesOwn = 0;
    let articlesGenerated = 0;
    let articlesPublished = 0;
    let articlesInPeriod = 0;

    let lifetimeVisits = 0;
    let lifetimeThankYouVisits = 0;
    let lifetimeWhatsappClicks = 0;
    let lifetimeCapturedLeads = 0;

    let periodVisits = 0;
    let periodThankYouVisits = 0;
    let periodCapturedLeads = 0;

    const usersWithL3InMaster = new Set();
    const usersWithL4InMaster = new Set();

    for (const cRow of childRows) {
      const pid = Number(cRow.id);
      const uid = Number(cRow.user_id);
      const lpAgg = perProjectAggs.landingsByProject.get(pid);
      const daAgg = perProjectAggs.dailyAnalyticsByProject.get(pid);
      const leadsAgg = perProjectAggs.leadsByProject.get(pid);
      const hookAgg = perProjectAggs.hooksByProject.get(pid);
      const carouselAgg = perProjectAggs.carouselsByProject.get(pid);
      const articleAgg = perProjectAggs.articlesByProject.get(pid);
      const emailAgg = perProjectAggs.emailsByProject.get(pid);
      const waAgg = perProjectAggs.whatsappByProject.get(pid);

      const sig = evaluateChildProjectSignals({
        projectRow: cRow,
        masterRow,
        lpAgg,
        daAgg,
        leadsAgg,
        hookAgg,
        carouselAgg,
        articleAgg,
        emailAgg,
        waAgg,
        hasDateWindow: dateWindow.hasWindow,
        dailyAnalyticsTableAvailable: perProjectAggs.dailyAnalyticsTableAvailable,
        leadsTableAvailable: perProjectAggs.leadsTableAvailable
      });

      landingsTotal += sig.landingsTotal;
      landingsPublished += sig.landingsPublished;
      landingsCustomDomain += sig.landingsCustomDomain;
      landingsWithTraffic += sig.landingsWithLifetimeTraffic;
      landingsWithLeads += leadsAgg?.pagesWithLeads || 0;
      landingsCreatedInPeriod += lpAgg?.createdInPeriod || 0;

      if (sig.hasHotlinkConfigured) projectsWithHotlink += 1;
      if (sig.hasL3EffectiveImplementation) {
        projectsL3 += 1;
        usersWithL3InMaster.add(uid);
        globalUsersL3Set.add(uid);
      }
      if (sig.hasL4CommercializationSignals) {
        projectsL4 += 1;
        usersWithL4InMaster.add(uid);
        globalUsersL4Set.add(uid);
      }
      if (sig.emailSequences > 0 || sig.emailGeneratedMessages > 0) projectsWithEmail += 1;
      if (sig.whatsappLaunches > 0) projectsWithWa += 1;

      reelsUnlocked += hookAgg?.unlockedFromMaster || 0;
      reelsOwn += hookAgg?.createdOwn || 0;
      reelsGenerated += hookAgg?.generatedTotal || 0;
      reelsInPeriod += hookAgg?.generatedInPeriod || 0;

      carouselsUnlocked += carouselAgg?.unlockedFromMaster || 0;
      carouselsOwn += carouselAgg?.createdOwn || 0;
      carouselsGenerated += carouselAgg?.generatedTotal || 0;
      carouselsInPeriod += carouselAgg?.generatedInPeriod || 0;

      articlesUnlocked += articleAgg?.unlockedFromMaster || 0;
      articlesOwn += articleAgg?.createdOwn || 0;
      articlesGenerated += articleAgg?.generatedTotal || 0;
      articlesPublished += articleAgg?.publishedCount || 0;
      articlesInPeriod += articleAgg?.generatedInPeriod || 0;

      lifetimeVisits += sig.lifetimeVisits;
      lifetimeThankYouVisits += sig.lifetimeThankYouVisits;
      lifetimeWhatsappClicks += sig.lifetimeWhatsappClicks;
      if (sig.lifetimeLeads !== null) lifetimeCapturedLeads += sig.lifetimeLeads;

      if (sig.periodVisits !== null) periodVisits += sig.periodVisits;
      if (sig.periodThankYouVisits !== null) periodThankYouVisits += sig.periodThankYouVisits;
      if (sig.periodLeads !== null) periodCapturedLeads += sig.periodLeads;
    }

    // Métricas a nivel de usuario asociadas a este maestro (DISTINCT user_id)
    let currentlyActiveProUsers = 0;
    let currentlyFreeUsers = 0;
    let usersWithHistoricalProActivation = 0;
    let activeUsersInWindow = 0;
    const masterDreamhostOpsLifetime = [];
    const masterDreamhostOpsPeriod = [];

    for (const uid of masterUserIds) {
      const u = usersMap.get(uid);
      if (!u) continue;
      if (u.isActivePro) currentlyActiveProUsers += 1;
      else currentlyFreeUsers += 1;
      if (u.hasHistoricalProActivation) usersWithHistoricalProActivation += 1;
      if (u.lastRelevantActivityAt && u.lastRelevantActivityAt.getTime() >= activeCutoffMs) {
        activeUsersInWindow += 1;
      }

      const ops = dreamhostByUser.get(uid) || [];
      for (const op of ops) {
        masterDreamhostOpsLifetime.push(op);
        globalDreamhostOpsMap.set(op.id, op);
        const opRefDate = op.reportedPurchaseDate ? `${op.reportedPurchaseDate}T12:00:00.000Z` : op.createdAt;
        if (dateWindow.hasWindow && isDateInWindow(opRefDate, dateWindow)) {
          masterDreamhostOpsPeriod.push(op);
          globalDreamhostPeriodOpsMap.set(op.id, op);
        }
      }
    }

    const uniqueUsersUnlocked = masterUserIds.size;
    const associatedChildProjectsCount = childRows.length;
    const acquisitionBreakdown = buildChannelAndCampaignBreakdown(masterUserIds, usersMap, touchModel);
    const unlocksTimeline = Array.from(timelineCounts.entries())
      .map(([date, unlocks]) => ({ date, unlocks }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const nameSan = sanitizeBiFreeText(masterRow.name, { maxLen: 180 });
    const nicheSan = sanitizeBiFreeText(masterRow.niche, { maxLen: 140 });
    const productSan = sanitizeBiFreeText(masterRow.product_name, { maxLen: 180 });

    return {
      masterProjectId: mid,
      name: nameSan.value,
      niche: nicheSan.value,
      category: null,
      digitalProductName: productSan.value,
      availabilityStatus: isRowActive(masterRow.is_active) ? 'active' : 'inactive',
      isActive: isRowActive(masterRow.is_active),
      projectScopedMetrics: {
        associatedChildProjectsCount,
        unlocksInPeriodCount: dateWindow.hasWindow ? unlocksInPeriodCount : null,
        unlocksTimeline,
        commercialLevelsByProject: {
          l2ChildProjectsCount: associatedChildProjectsCount,
          l3EffectiveImplementationProjectsCount: projectsL3,
          l3EffectiveImplementationProjectRatePct: safePct(projectsL3, associatedChildProjectsCount),
          l4CommercializationProjectsCount: projectsL4,
          l4CommercializationProjectRatePct: safePct(projectsL4, associatedChildProjectsCount)
        },
        landings: {
          totalCreated: landingsTotal,
          publishedCount: landingsPublished,
          publishedLandingRatePct: safePct(landingsPublished, landingsTotal),
          withCustomDomainCount: landingsCustomDomain,
          withTrafficCount: landingsWithTraffic,
          withCapturedLeadsCount: perProjectAggs.leadsTableAvailable ? landingsWithLeads : null,
          createdInPeriodCount: dateWindow.hasWindow ? landingsCreatedInPeriod : null
        },
        hotlinks: {
          projectsWithHotlinkConfigured: projectsWithHotlink
        },
        contentActions: {
          reels: {
            unlockedFromMaster: reelsUnlocked,
            createdOwn: reelsOwn,
            generatedTotal: reelsGenerated,
            generatedInPeriod: dateWindow.hasWindow ? reelsInPeriod : null
          },
          carousels: {
            unlockedFromMaster: carouselsUnlocked,
            createdOwn: carouselsOwn,
            generatedTotal: carouselsGenerated,
            generatedInPeriod: dateWindow.hasWindow ? carouselsInPeriod : null
          },
          articles: {
            unlockedFromMaster: articlesUnlocked,
            createdOwn: articlesOwn,
            generatedTotal: articlesGenerated,
            publishedCount: articlesPublished,
            generatedInPeriod: dateWindow.hasWindow ? articlesInPeriod : null
          }
        },
        otherTools: {
          projectsWithEmailSequence: projectsWithEmail,
          projectsWithWhatsappLaunch: projectsWithWa
        },
        funnelTrafficAndLeads: {
          historicalLifetime: {
            visits: lifetimeVisits,
            thankYouVisits: lifetimeThankYouVisits,
            whatsappClicks: lifetimeWhatsappClicks,
            capturedLeads: perProjectAggs.leadsTableAvailable ? lifetimeCapturedLeads : null
          },
          inPeriod: dateWindow.hasWindow
            ? {
                visits: perProjectAggs.dailyAnalyticsTableAvailable ? periodVisits : null,
                thankYouVisits: perProjectAggs.dailyAnalyticsTableAvailable ? periodThankYouVisits : null,
                whatsappClicks: null,
                capturedLeads: perProjectAggs.leadsTableAvailable ? periodCapturedLeads : null
              }
            : null,
          reliabilityNote:
            'visits excluye visitas autenticadas del dueño/admin pero puede incluir tráfico no humano; capturedLeads cuenta filas reales en leads sin PII y no equivale a ventas confirmadas.'
        }
      },
      userScopedMetricsAssociated: {
        attributionLevel: 'user_level_associated_not_project_causal',
        uniqueUsersUnlocked,
        usersAcquiredInPeriodCount: dateWindow.hasWindow ? usersAcquiredInPeriodSet.size : null,
        usersWhoUnlockedInPeriodCount: dateWindow.hasWindow ? usersUnlockedInPeriodSet.size : null,
        currentPlanDistribution: {
          freeUsers: currentlyFreeUsers,
          proUsers: currentlyActiveProUsers,
          proSharePct: safePct(currentlyActiveProUsers, uniqueUsersUnlocked)
        },
        activeUsersInWindow: {
          windowDays: activeWindowDays,
          count: activeUsersInWindow,
          activeUsersRatePct: safePct(activeUsersInWindow, uniqueUsersUnlocked)
        },
        commercialLevelsByUser: {
          l2UsersWithMasterProject: uniqueUsersUnlocked,
          l3EffectiveImplementationUsersCount: usersWithL3InMaster.size,
          l3EffectiveImplementationUserRatePct: safePct(usersWithL3InMaster.size, uniqueUsersUnlocked),
          l4CommercializationUsersCount: usersWithL4InMaster.size,
          l4CommercializationUserRatePct: safePct(usersWithL4InMaster.size, uniqueUsersUnlocked)
        },
        proDimensionIndependent: {
          usersWithHistoricalProActivation,
          currentlyActiveProUsers,
          note: `${PRO_ACTIVATION_DISCLAIMER} Dimensión independiente de L4.`
        },
        dreamhostAssociated: {
          historicalLifetime: summarizeDreamhostOps(masterDreamhostOpsLifetime),
          inPeriod: dateWindow.hasWindow ? summarizeDreamhostOps(masterDreamhostOpsPeriod) : null
        },
        acquisitionBreakdown
      }
    };
  });

  // 6. Construir totales globales deduplicados (sobre TODO el conjunto filtrado, ANTES de paginar)
  let globalActivePro = 0;
  let globalFree = 0;
  let globalHistoricalPro = 0;
  let globalActiveWindow = 0;
  let usersWithMultipleMasterProjects = 0;

  for (const uid of globalUsersSet) {
    const u = usersMap.get(uid);
    if (!u) continue;
    if (u.isActivePro) globalActivePro += 1;
    else globalFree += 1;
    if (u.hasHistoricalProActivation) globalHistoricalPro += 1;
    if (u.lastRelevantActivityAt && u.lastRelevantActivityAt.getTime() >= activeCutoffMs) {
      globalActiveWindow += 1;
    }
    if ((masterCountPerUser.get(uid) || 0) > 1) {
      usersWithMultipleMasterProjects += 1;
    }
  }

  const portfolioTotalsDeduplicated = {
    note: 'Totales globales deduplicados calculados sobre TODO el conjunto filtrado, independientemente de la página solicitada.',
    uniqueUsersWithUnlockedMaster: globalUsersSet.size,
    usersWithMultipleMasterProjects,
    totalAssociatedChildProjects: eligibleChildRows.length,
    unlocksInPeriod: dateWindow.hasWindow ? globalUnlocksInPeriod : null,
    usersAcquiredInPeriod: dateWindow.hasWindow ? globalUsersAcquiredInPeriod.size : null,
    usersWhoUnlockedInPeriod: dateWindow.hasWindow ? globalUsersUnlockedInPeriod.size : null,
    currentlyActiveProUsers: globalActivePro,
    currentlyFreeUsers: globalFree,
    proSharePct: safePct(globalActivePro, globalUsersSet.size),
    usersWithHistoricalProActivation: globalHistoricalPro,
    activeUsersInWindow: globalActiveWindow,
    activeUsersRatePct: safePct(globalActiveWindow, globalUsersSet.size),
    usersWithL3EffectiveImplementation: globalUsersL3Set.size,
    l3EffectiveImplementationUserRatePct: safePct(globalUsersL3Set.size, globalUsersSet.size),
    usersWithL4CommercializationSignals: globalUsersL4Set.size,
    l4CommercializationUserRatePct: safePct(globalUsersL4Set.size, globalUsersSet.size),
    dreamhostLifetimeAssociated: summarizeDreamhostOps(Array.from(globalDreamhostOpsMap.values())),
    dreamhostInPeriodAssociated: dateWindow.hasWindow
      ? summarizeDreamhostOps(Array.from(globalDreamhostPeriodOpsMap.values()))
      : null,
    acquisitionBreakdown: buildChannelAndCampaignBreakdown(globalUsersSet, usersMap, touchModel),
    unlinkedScratchProjectsSummary
  };

  // 7. Ordenar y paginar resultados
  const sortValue = (item) => {
    switch (sortBy) {
      case 'unlocksInPeriod':
        return item.projectScopedMetrics.unlocksInPeriodCount ?? 0;
      case 'effectiveImplementationUsers':
        return item.userScopedMetricsAssociated.commercialLevelsByUser.l3EffectiveImplementationUsersCount;
      case 'commercializingProjects':
        return item.projectScopedMetrics.commercialLevelsByProject.l4CommercializationProjectsCount;
      case 'landingsCreated':
        return item.projectScopedMetrics.landings.totalCreated;
      case 'capturedLeads':
        return (
          (dateWindow.hasWindow
            ? item.projectScopedMetrics.funnelTrafficAndLeads.inPeriod?.capturedLeads
            : item.projectScopedMetrics.funnelTrafficAndLeads.historicalLifetime.capturedLeads) ?? 0
        );
      case 'proUsers':
        return item.userScopedMetricsAssociated.currentPlanDistribution.proUsers;
      case 'masterProjectId':
        return item.masterProjectId;
      case 'uniqueUsers':
      default:
        return item.userScopedMetricsAssociated.uniqueUsersUnlocked;
    }
  };

  const dirMultiplier = sortDir === 'asc' ? 1 : -1;
  computedMasterItems.sort((a, b) => {
    const diff = sortValue(a) - sortValue(b);
    if (diff !== 0) return diff * dirMultiplier;
    return a.masterProjectId - b.masterProjectId;
  });

  const totalItems = computedMasterItems.length;
  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / pagination.limit);
  const pagedItems = computedMasterItems.slice(pagination.offset, pagination.offset + pagination.limit);

  return {
    meta: {
      apiVersion: BI_API_VERSION,
      readOnly: true,
      generatedAt: nowDate.toISOString(),
      filters: {
        from: dateWindow.from,
        to: dateWindow.to,
        masterProjectId,
        availability,
        channel,
        campaign,
        touchModel,
        planStatus,
        cohortScope,
        activeWindowDays,
        sortBy,
        sortDir
      },
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        maxLimit: pagination.maxLimit,
        limitCapped: pagination.limitCapped,
        totalItems,
        totalPages,
        hasMore: pagination.page < totalPages
      },
      completeness: {
        isComplete: true,
        maxAggregationRows: BI_MAX_AGGREGATION_ROWS,
        scannedMasterProjectsCount: masterRows.length,
        scannedChildProjectsCount: childRowsAll.length,
        scannedUsersCount: candidateUserIdsSet.size
      },
      dateSemantics: {
        cohortScope,
        explanation:
          cohortScope === 'acquired_in_period'
            ? 'Cohorte restringida a usuarios registrados dentro de [from, to].'
            : cohortScope === 'unlocked_in_period'
              ? 'Cohorte restringida a usuarios que desbloquearon el proyecto maestro dentro de [from, to].'
              : 'Incluye todos los usuarios vinculados al proyecto maestro; las métricas inPeriod se acotan a [from, to] y las historicalLifetime cubren el acumulado total.'
      },
      exclusionsApplied: {
        adminUsersExcluded: true,
        masterProjectsExcludedFromChildMetrics: true,
        testAccountsColumnAvailable: false
      },
      commercialLevels: BI_COMMERCIAL_LEVEL_DEFINITIONS,
      percentageDefinitions: BI_MASTER_PERFORMANCE_PERCENTAGE_DEFINITIONS,
      limitations: BI_PROJECTS_KNOWN_LIMITATIONS
    },
    portfolioTotalsDeduplicated,
    items: pagedItems
  };
};

// ============================================================================
// 3. PROYECTOS INDIVIDUALES DE UN USUARIO (`GET /api/bi/v1/users/:id/projects`)
// ============================================================================

export const getBiUserProjects = async ({
  rawUserId,
  query = {},
  dbPool = pool,
  now = new Date()
} = {}) => {
  const userId = parseProfileUserId(rawUserId);
  assertAllowedQueryParams(query, USER_PROJECTS_ALLOWED_PARAMS, BiProfileValidationError, 'BI_PROFILE_UNSUPPORTED_PARAMETER');

  const pagination = parsePagination(query, {
    defaultLimit: BI_USER_PROJECTS_DEFAULT_LIMIT,
    maxLimit: BI_USER_PROJECTS_MAX_LIMIT,
    ErrorClass: BiProfileValidationError,
    errorCode: 'BI_PROFILE_INVALID_PARAMETER'
  });

  // 1. Verificar existencia del usuario individual y excluir estrictamente administradores (cero PII proyectada)
  const { rows: userRows } = await safeQueryRows(
    dbPool,
    `SELECT u.id, u.role, u.is_active, u.plan_limits, u.subscription_status, u.created_at, u.last_login_at
     FROM users u
     WHERE u.id = ?
       AND LOWER(COALESCE(u.role, 'user')) <> 'admin'
     LIMIT 1`,
    [userId]
  );

  if (userRows.length === 0) {
    return {
      found: false,
      result: null,
      auditMeta: {
        targetUserId: userId,
        projectsReturned: 0
      }
    };
  }

  const userRow = userRows[0];
  const nowDate = now instanceof Date ? now : new Date(now);

  // 2. Estado de plan independiente + conteo total + página de proyectos individuales
  const [subsRes, ucaRes, logsRes, countRes, projectsRes] = await Promise.all([
    (async () => {
      const res = await safeQueryRows(
        dbPool,
        `SELECT id, user_id, plan_slug, plan_name, periodicity, status,
                start_date, renewal_date, expires_at, created_at,
                (hotmart_purchase_id IS NOT NULL AND hotmart_purchase_id <> '') AS has_hotmart_purchase_id,
                tracking_parameters
         FROM user_subscriptions
         WHERE user_id = ?
         ORDER BY COALESCE(start_date, created_at) ASC, id ASC`,
        [userId],
        { optional: true }
      );
      if (res.available) return res;
      return safeQueryRows(
        dbPool,
        `SELECT id, user_id, plan_slug, status, created_at,
                (hotmart_purchase_id IS NOT NULL AND hotmart_purchase_id <> '') AS has_hotmart_purchase_id
         FROM user_subscriptions
         WHERE user_id = ?
         ORDER BY created_at ASC, id ASC`,
        [userId],
        { optional: true }
      );
    })(),
    safeQueryRows(
      dbPool,
      `SELECT pro_activated_at, pro_activation_source, pro_plan_slug
       FROM user_commercial_activity
       WHERE user_id = ?
       LIMIT 1`,
      [userId],
      { optional: true }
    ),
    safeQueryRows(
      dbPool,
      `SELECT action_type, entity_id, details, created_at
       FROM system_activity_logs
       WHERE user_id = ?
         AND action_type IN (
           'UNLOCK_MASTER_STRATEGY_GEN',
           'UNLOCK_MASTER_STRATEGY_FALLBACK',
           'PURCHASE_PLAN',
           'PURCHASE_PLAN_HOTMART',
           'ADMIN_ASSIGN_PLAN'
         )
       ORDER BY created_at ASC`,
      [userId],
      { optional: true }
    ),
    safeQueryRows(
      dbPool,
      `SELECT COUNT(*) AS total
       FROM projects
       WHERE user_id = ?
         AND COALESCE(is_master, 0) = 0`,
      [userId]
    ),
    safeQueryRows(
      dbPool,
      `SELECT p.id, p.user_id, p.name, p.niche, p.product_name,
              p.full_price, p.commission_rate, p.master_parent_id,
              p.affiliate_links, p.multimedia_json, p.digital_product_url,
              p.created_at, p.updated_at,
              (p.strategy_json IS NOT NULL) AS has_strategy,
              CASE
                WHEN p.master_parent_id IS NULL THEN 1
                WHEN m.strategy_json IS NULL THEN 1
                WHEN COALESCE(p.strategy_json, '') <> COALESCE(m.strategy_json, '') THEN 1
                ELSE 0
              END AS strategy_differs_from_master,
              m.name AS master_name,
              m.is_active AS master_is_active,
              m.product_name AS master_product_name,
              m.full_price AS master_full_price,
              m.commission_rate AS master_commission_rate,
              m.affiliate_links AS master_affiliate_links,
              m.multimedia_json AS master_multimedia_json,
              m.digital_product_url AS master_digital_product_url,
              m.sales_page_url AS master_sales_page_url
       FROM projects p
       LEFT JOIN projects m ON m.id = p.master_parent_id
       WHERE p.user_id = ?
         AND COALESCE(p.is_master, 0) = 0
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT ? OFFSET ?`,
      [userId, pagination.limit, pagination.offset]
    )
  ]);

  const derivedPro = deriveHistoricalProActivation(userRow, subsRes.rows, logsRes.rows, nowDate);
  const ucaRow = ucaRes.rows[0] || null;
  const storedProAt = toValidDate(ucaRow?.pro_activated_at);
  let proActivatedAt = derivedPro.at;
  if (storedProAt && (!proActivatedAt || storedProAt.getTime() < proActivatedAt.getTime())) {
    proActivatedAt = storedProAt;
  }
  const isActivePro = Boolean(derivedPro.isActivePro);
  const hasHistoricalProActivation = Boolean(isActivePro || proActivatedAt);
  const parsedLimits = safeParseJson(userRow.plan_limits, {}) || {};
  const activeProSub = isActivePro
    ? subsRes.rows.find((s) => isProSubscriptionCurrentlyActive(s, nowDate)) || null
    : null;
  const rawLimitsSlug =
    normalizeOptionalString(parsedLimits?.planSlug) ||
    normalizeOptionalString(parsedLimits?.planName) ||
    normalizeOptionalString(parsedLimits?.plan);
  const currentPlanSlug = isActivePro
    ? activeProSub?.plan_slug || derivedPro.planSlug || ucaRow?.pro_plan_slug || rawLimitsSlug || 'pro'
    : rawLimitsSlug && !isProPlanSlug(rawLimitsSlug)
      ? rawLimitsSlug
      : 'free';

  const fallbackProjectIds = new Set();
  const autoGenProjectIds = new Set();
  for (const log of logsRes.rows) {
    const eid = Number(log.entity_id);
    if (!Number.isInteger(eid) || eid <= 0) continue;
    if (log.action_type === 'UNLOCK_MASTER_STRATEGY_FALLBACK') fallbackProjectIds.add(eid);
    if (log.action_type === 'UNLOCK_MASTER_STRATEGY_GEN') autoGenProjectIds.add(eid);
  }

  const totalItems = Number(countRes.rows[0]?.total || 0);
  const projectIds = projectsRes.rows.map((p) => Number(p.id));
  const perProjectAggs = await fetchPerProjectActivityAggregates(dbPool, projectIds, null);

  let freeTextFieldsRedactedCount = 0;

  const items = projectsRes.rows.map((row) => {
    const pid = Number(row.id);
    const hasMaster = row.master_parent_id !== null && row.master_parent_id !== undefined;
    const masterRowProxy = hasMaster
      ? {
          affiliate_links: row.master_affiliate_links,
          multimedia_json: row.master_multimedia_json,
          digital_product_url: row.master_digital_product_url,
          sales_page_url: row.master_sales_page_url
        }
      : null;

    const lpAgg = perProjectAggs.landingsByProject.get(pid);
    const leadsAgg = perProjectAggs.leadsByProject.get(pid);
    const hookAgg = perProjectAggs.hooksByProject.get(pid);
    const carouselAgg = perProjectAggs.carouselsByProject.get(pid);
    const articleAgg = perProjectAggs.articlesByProject.get(pid);
    const emailAgg = perProjectAggs.emailsByProject.get(pid);
    const waAgg = perProjectAggs.whatsappByProject.get(pid);

    const sig = evaluateChildProjectSignals({
      projectRow: row,
      masterRow: masterRowProxy,
      lpAgg,
      daAgg: null,
      leadsAgg,
      hookAgg,
      carouselAgg,
      articleAgg,
      emailAgg,
      waAgg,
      hasDateWindow: false,
      dailyAnalyticsTableAvailable: perProjectAggs.dailyAnalyticsTableAvailable,
      leadsTableAvailable: perProjectAggs.leadsTableAvailable
    });

    const nameSan = sanitizeBiFreeText(row.name, { maxLen: 160 });
    const nicheSan = sanitizeBiFreeText(row.niche, { maxLen: 140 });
    const productSan = sanitizeBiFreeText(row.product_name || row.master_product_name, { maxLen: 160 });
    const masterNameSan = hasMaster ? sanitizeBiFreeText(row.master_name, { maxLen: 160 }) : { value: null, redacted: false };

    if (nameSan.redacted) freeTextFieldsRedactedCount += 1;
    if (nicheSan.redacted) freeTextFieldsRedactedCount += 1;
    if (productSan.redacted) freeTextFieldsRedactedCount += 1;
    if (masterNameSan.redacted) freeTextFieldsRedactedCount += 1;

    const effectivePrice =
      row.full_price !== null && row.full_price !== undefined && Number(row.full_price) > 0
        ? round2(Number(row.full_price))
        : row.master_full_price !== null && row.master_full_price !== undefined && Number(row.master_full_price) > 0
          ? round2(Number(row.master_full_price))
          : null;
    const effectiveCommission = normalizeCommissionRate(
      Number(row.commission_rate) > 0 ? row.commission_rate : row.master_commission_rate,
      effectivePrice
    );

    const hasStrategy = row.has_strategy === 1 || row.has_strategy === true;
    const strategyDiffersFromMaster =
      row.strategy_differs_from_master === 1 || row.strategy_differs_from_master === true;
    let strategyOrigin = 'none';
    if (hasStrategy) {
      if (!hasMaster) {
        strategyOrigin = 'user_created_own';
      } else if (fallbackProjectIds.has(pid) || !strategyDiffersFromMaster) {
        strategyOrigin = 'inherited_master_fallback';
      } else if (autoGenProjectIds.has(pid)) {
        strategyOrigin = 'auto_generated_on_unlock';
      } else {
        strategyOrigin = 'generated_or_edited_on_unlocked_project';
      }
    }

    const activityCandidates = [
      row.created_at,
      row.updated_at,
      lpAgg?.lastCreatedAt,
      hookAgg?.lastAt,
      carouselAgg?.lastAt,
      articleAgg?.lastAt,
      emailAgg?.lastAt,
      waAgg?.lastAt
    ]
      .map(toValidDate)
      .filter(Boolean);
    const lastProjectActivityAt =
      activityCandidates.length > 0
        ? new Date(Math.max(...activityCandidates.map((d) => d.getTime()))).toISOString()
        : null;

    return {
      projectId: pid,
      name: nameSan.value,
      niche: nicheSan.value,
      creationMode: hasMaster ? 'unlocked_from_master' : 'created_from_scratch',
      originMasterProject: hasMaster
        ? {
            masterProjectId: Number(row.master_parent_id),
            name: masterNameSan.value,
            isMasterCurrentlyActive:
              row.master_is_active === null || row.master_is_active === undefined
                ? null
                : isRowActive(row.master_is_active)
          }
        : null,
      digitalProductSelected: {
        name: productSan.value,
        price: effectivePrice,
        currency: null,
        commissionRatePercent: effectiveCommission.commissionRatePercent,
        hasProductUrlInheritedOrOwn: Boolean(
          normalizeOptionalString(hasMaster ? row.master_digital_product_url : row.digital_product_url)
        )
      },
      createdAt: toIsoOrNull(row.created_at),
      updatedAt: toIsoOrNull(row.updated_at),
      lastProjectActivityAt,
      implementationStatus: {
        stage: sig.stage,
        commercialLevels: {
          l2ProjectPresent: true,
          l3EffectiveImplementation: sig.hasL3EffectiveImplementation,
          l4CommercializationSignals: sig.hasL4CommercializationSignals
        },
        strategy: {
          hasStrategy,
          strategyOrigin,
          countsAsL3ByItself: false
        },
        hasPublishedLanding: sig.hasPublishedLanding,
        hasLandingWithTraffic: sig.hasExternalTraffic,
        hasHotlinkConfigured: sig.hasHotlinkConfigured,
        hasCustomDomain: sig.landingsCustomDomain > 0,
        hasUserContentActions: sig.hasUserContentActions
      },
      toolsUsage: {
        landings: {
          totalCreated: sig.landingsTotal,
          publishedCount: sig.landingsPublished,
          withTrafficCount: sig.landingsWithLifetimeTraffic,
          withCustomDomainCount: sig.landingsCustomDomain
        },
        reels: {
          unlockedFromMaster: hookAgg?.unlockedFromMaster || 0,
          createdOwn: hookAgg?.createdOwn || 0,
          generatedTotal: hookAgg?.generatedTotal || 0
        },
        carousels: {
          unlockedFromMaster: carouselAgg?.unlockedFromMaster || 0,
          createdOwn: carouselAgg?.createdOwn || 0,
          generatedTotal: carouselAgg?.generatedTotal || 0
        },
        articles: {
          unlockedFromMaster: articleAgg?.unlockedFromMaster || 0,
          createdOwn: articleAgg?.createdOwn || 0,
          generatedTotal: articleAgg?.generatedTotal || 0,
          publishedCount: articleAgg?.publishedCount || 0
        },
        emailMarketing: {
          sequencesCount: sig.emailSequences,
          generatedMessagesCount: sig.emailGeneratedMessages
        },
        whatsappLaunches: {
          launchesCount: sig.whatsappLaunches
        }
      },
      aggregatedPerformance: {
        visits: sig.lifetimeVisits,
        thankYouVisits: sig.lifetimeThankYouVisits,
        whatsappClicks: sig.lifetimeWhatsappClicks,
        capturedLeads: sig.lifetimeLeads,
        lastLeadCapturedAt: perProjectAggs.leadsTableAvailable
          ? toIsoOrNull(leadsAgg?.lastLeadCapturedAt)
          : null,
        note: 'Métricas agregadas del embudo sin datos personales de prospectos; capturedLeads no implica ventas confirmadas.'
      }
    };
  });

  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / pagination.limit);

  return {
    found: true,
    result: {
      meta: {
        apiVersion: BI_API_VERSION,
        readOnly: true,
        scope: 'single_user_projects',
        generatedAt: nowDate.toISOString(),
        pagination: {
          page: pagination.page,
          limit: pagination.limit,
          maxLimit: pagination.maxLimit,
          limitCapped: pagination.limitCapped,
          totalItems,
          totalPages,
          hasMore: pagination.page < totalPages
        },
        privacySanitization: {
          freeTextFieldsRedactedCount,
          policy:
            'Se redactan correos, teléfonos y URLs que pudieran aparecer accidentalmente en textos libres de proyectos individuales.'
        },
        excludedData: [
          'user_personal_contact_data',
          'lead_personal_data',
          'affiliate_hotlink_urls',
          'raw_strategy_and_content_bodies',
          'credentials_and_tokens',
          'private_financial_records'
        ],
        commercialLevels: BI_COMMERCIAL_LEVEL_DEFINITIONS
      },
      userId,
      planStatusIndependent: {
        tier: isActivePro ? 'pro' : 'free',
        currentPlanSlug,
        isActivePro,
        hasHistoricalProActivation,
        proActivatedAt: toIsoOrNull(proActivatedAt),
        note: `${PRO_ACTIVATION_DISCLAIMER} Dimensión independiente del nivel L4 del proyecto.`
      },
      totalProjectsCount: totalItems,
      items
    },
    auditMeta: {
      targetUserId: userId,
      projectsReturned: items.length
    }
  };
};
