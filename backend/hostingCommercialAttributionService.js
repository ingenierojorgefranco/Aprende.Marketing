import pool from './db.js';
import { toMySqlDateTime } from './attributionService.js';
import {
  buildDeterministicBackendEventUid,
  recordAuthoritativeHostingEvent,
  revertAuthoritativeHostingEvent
} from './hostingAnalyticsService.js';

/**
 * Fase 2 (Endurecida tras auditoría independiente de Codex) — Motor de Integración Comercial
 * `/hosting` ↔ DreamHost ↔ Plan PRO.
 *
 * Reglas garantizadas:
 * 1. Separación estricta entre:
 *    - Activación PRO (`isProActivation`),
 *    - Vínculo con operación DreamHost (`isDreamhostLinked`, `isPurchaseVerified`),
 *    - Conversión atribuida a la landing `/hosting` (`isAttributedToHostingLanding`, `isVerifiedLandingConversion`).
 *    Ninguna activación o compra sin evidencia suficiente de visita previa (o con orden temporal
 *    ambiguo por fecha sin hora) se contabiliza como conversión verificada de `/hosting`.
 * 2. Una única activación PRO contabilizable (`event_status = 'active'`) por suscripción:
 *    al vincular explícitamente una operación DreamHost, cualquier activación previa inferida
 *    para esa suscripción/usuario pasa a `reverted` preservando trazabilidad completa (`supersededByEventUid`).
 * 3. Separación total entre verificación de compra (`purchase_verification_status === 'verified'`)
 *    y estado económico de comisión (`pending` | `approved` | `paid` | `cancelled`):
 *    cancelar una comisión jamás revierte una compra que sigue verificada.
 * 4. Precisión temporal estricta: nunca atribuye clics posteriores a la hora real de compra/registro,
 *    nunca inventa una hora arbitraria cuando solo existe `DATE`, y clasifica honestamente las
 *    coincidencias del mismo día sin hora como ambiguas (`confidence: 'low'`, `isVerifiedLandingConversion: false`).
 * 5. Respeto estricto a la revocación de consentimiento: ni las actualizaciones posteriores ni la
 *    conciliación recuperan metadatos de marketing o atribución cuya conservación fue revocada.
 * 6. Conciliación idempotente por lotes con paginación por cursor (`id > ?`), procesando cualquier
 *    volumen más allá de 500 operaciones sin inflar ventas del período actual.
 */

export const DEFAULT_HOSTING_ATTRIBUTION_WINDOW_DAYS = 30;
export const MIN_HOSTING_ATTRIBUTION_WINDOW_DAYS = 1;
export const MAX_HOSTING_ATTRIBUTION_WINDOW_DAYS = 365;

export const DEFAULT_RECONCILIATION_BATCH_SIZE = 250;
export const MAX_RECONCILIATION_BATCH_SIZE = 500;

const PAID_MARKETING_CHANNELS = new Set([
  'youtube_ads',
  'google_ads_unspecified',
  'facebook_ads',
  'instagram_ads'
]);

const REVOKED_CONSENT_STATUSES = new Set(['revoked', 'denied', 'rejected']);

export const ATTRIBUTION_MATCH_METHODS = Object.freeze({
  DIRECT_OUTBOUND_CLICK_REFERRAL_CODE: 'direct_outbound_click_referral_code',
  DIRECT_OUTBOUND_CLICK_USER: 'direct_outbound_click_user',
  PRIOR_HOSTING_VISIT_ONLY: 'prior_hosting_visit_only',
  SAME_DAY_OUTBOUND_CLICK_AMBIGUOUS: 'same_day_outbound_click_ambiguous',
  SAME_DAY_VISIT_AMBIGUOUS: 'same_day_visit_ambiguous',
  UNATTRIBUTED_TO_HOSTING: 'unattributed_to_hosting',
  CONSENT_REVOKED: 'consent_revoked'
});

export const ATTRIBUTION_CONFIDENCE_LEVELS = Object.freeze({
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low',
  NONE: 'none'
});

export const TEMPORAL_ORDER_STATUSES = Object.freeze({
  CONFIRMED_BEFORE_PURCHASE: 'confirmed_before_purchase',
  AMBIGUOUS_SAME_DAY_DATE_ONLY: 'ambiguous_same_day_date_only',
  NOT_APPLICABLE: 'not_applicable'
});

export const PRO_LINKAGE_TYPES = Object.freeze({
  EXPLICIT_OPERATION_LINK: 'explicit_operation_link',
  INFERRED_ADMIN_WINDOW: 'inferred_admin_window',
  UNRELATED: 'unrelated'
});

export const getHostingAttributionWindowDays = (env = process.env) => {
  const parsed = Number(env?.HOSTING_ATTRIBUTION_WINDOW_DAYS);
  if (
    Number.isInteger(parsed) &&
    parsed >= MIN_HOSTING_ATTRIBUTION_WINDOW_DAYS &&
    parsed <= MAX_HOSTING_ATTRIBUTION_WINDOW_DAYS
  ) {
    return parsed;
  }
  return DEFAULT_HOSTING_ATTRIBUTION_WINDOW_DAYS;
};

const normalizePositiveInt = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const normalizeMoneyOrNull = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : null;
};

const isValidCalendarDateParts = (year, month, day) => {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1970 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
};

/**
 * Normaliza un valor proveniente de una columna SQL `DATE` (como `reported_purchase_date`)
 * a formato canónico `YYYY-MM-DD`, independientemente de si `mysql2` lo entrega como objeto
 * JavaScript `Date` o como cadena, evitando desplazamientos por zona horaria:
 * - Si `mysql2` usó `timezone: 'local'` en un proceso fuera de UTC (medianoche local ≠ medianoche UTC),
 *   extrae los componentes locales para preservar el día calendario exacto.
 * - Si `mysql2` usó `timezone: 'Z'` (medianoche UTC), extrae los componentes UTC.
 * - Si recibe cadena `YYYY-MM-DD...`, extrae el prefijo de fecha sin pasar por `new Date()`.
 */
export const normalizeSqlDateOnly = (value) => {
  if (!value) return null;
  const pad2 = (n) => String(n).padStart(2, '0');
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const isUtcMidnight =
      value.getUTCHours() === 0 &&
      value.getUTCMinutes() === 0 &&
      value.getUTCSeconds() === 0 &&
      value.getUTCMilliseconds() === 0;
    const isLocalMidnight =
      value.getHours() === 0 &&
      value.getMinutes() === 0 &&
      value.getSeconds() === 0 &&
      value.getMilliseconds() === 0;

    if (isLocalMidnight && !isUtcMidnight) {
      return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
    }
    return `${value.getUTCFullYear()}-${pad2(value.getUTCMonth() + 1)}-${pad2(value.getUTCDate())}`;
  }
  const str = String(value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDateParts(year, month, day)) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
};

const normalizeDateOnlyOrNull = normalizeSqlDateOnly;

/**
 * Evalúa si un campo semánticamente `DATETIME`/`TIMESTAMP` (como `purchase_occurred_at`)
 * contiene una hora explícita acreditada. Nunca debe usarse para inferir hora sobre una
 * columna SQL `DATE`, ya que `mysql2` devuelve columnas `DATE` como objetos JS `Date`.
 */
const hasExplicitTimeComponent = (value) => {
  if (!value) return false;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  const str = String(value).trim();
  return /[T ]\d{2}:\d{2}/.test(str);
};

const parseDateOrNull = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  const str = String(value).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    const parsed = new Date(`${str.replace(' ', 'T')}Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    // Límite canónico de inicio de día UTC (00:00:00Z), nunca inventar hora de mediodía
    const parsed = new Date(`${str}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const toIsoOrNull = (value) => {
  const d = parseDateOrNull(value);
  return d ? d.toISOString() : null;
};

const isMissingTableError = (err) =>
  Boolean(err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146));

const normalizeCodeOrNull = (code) => {
  if (typeof code !== 'string') return null;
  const trimmed = code.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
};

const parseMetadataSafe = (raw) => {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/**
 * Resuelve los límites temporales exactos y la precisión temporal de la compra:
 * - Si existe hora exacta (`exactPurchaseAt` o no hay `reported_purchase_date` date-only):
 *   `precision = 'exact'` y `effectiveUpperBound = exactDate`. Todo clic posterior queda excluido.
 * - Si solo existe `reported_purchase_date` (`DATE`, sin hora):
 *   `precision = 'date_only'`, `strictPriorCutoff = (reportedDate - 1 día) 23:59:59.999Z`,
 *   y `effectiveUpperBound = min(reportedDate 23:59:59.999Z, operationCreatedAt si cae en el mismo día)`.
 *   Cualquier toque del mismo día queda marcado como ambiguo (`low` confidence) y jamás como
 *   coincidencia inequívoca de alta confianza.
 */
const resolveTemporalBounds = ({
  reportedPurchaseDate = null,
  purchaseTimestamp = null,
  referenceDate = null,
  operationCreatedAt = null,
  windowDays = DEFAULT_HOSTING_ATTRIBUTION_WINDOW_DAYS,
  fallbackNow = new Date()
}) => {
  const now = fallbackNow instanceof Date ? new Date(fallbackNow.getTime()) : new Date(fallbackNow);
  const windowMs = windowDays * 24 * 60 * 60 * 1000;

  // 1. Si se proporcionó explícitamente una marca de tiempo real de compra (con hora)
  if (purchaseTimestamp && hasExplicitTimeComponent(purchaseTimestamp)) {
    const exact = parseDateOrNull(purchaseTimestamp);
    if (exact) {
      return {
        purchaseTimePrecision: 'exact',
        dateOnly: exact.toISOString().slice(0, 10),
        effectiveUpperBound: exact,
        strictPriorCutoff: exact,
        windowStart: new Date(exact.getTime() - windowMs)
      };
    }
  }

  // 2. Si existe reported_purchase_date (columna SQL DATE, sin hora de compra acreditada):
  //    siempre se clasifica como `date_only`, independientemente de si mysql2 devolvió
  //    un objeto JS Date o una cadena 'YYYY-MM-DD'.
  const dateOnly = normalizeDateOnlyOrNull(reportedPurchaseDate);
  if (dateOnly) {
    const dayStartUtc = new Date(`${dateOnly}T00:00:00.000Z`);
    const dayEndUtc = new Date(`${dateOnly}T23:59:59.999Z`);
    const strictPriorCutoff = new Date(dayStartUtc.getTime() - 1); // Día anterior 23:59:59.999Z

    // Si la operación ya fue creada/registrada ese mismo día, la compra NO pudo ocurrir después de crearse
    let effectiveUpperBound = dayEndUtc;
    const candidateBounds = [parseDateOrNull(operationCreatedAt), parseDateOrNull(referenceDate)].filter(Boolean);
    for (const bound of candidateBounds) {
      if (bound.toISOString().slice(0, 10) === dateOnly && bound.getTime() < effectiveUpperBound.getTime()) {
        effectiveUpperBound = bound;
      }
    }

    return {
      purchaseTimePrecision: 'date_only',
      dateOnly,
      effectiveUpperBound,
      strictPriorCutoff,
      windowStart: new Date(dayStartUtc.getTime() - windowMs)
    };
  }

  // 3. Caso sin reported_purchase_date ni purchaseTimestamp: usar el timestamp comercial más
  //    temprano disponible (evitando expandir la ventana hacia una fecha posterior de edición)
  const exactCandidates = [parseDateOrNull(operationCreatedAt), parseDateOrNull(referenceDate)].filter(Boolean);
  exactCandidates.sort((a, b) => a.getTime() - b.getTime());
  const exactRef = exactCandidates[0] || now;

  return {
    purchaseTimePrecision: 'exact',
    dateOnly: exactRef.toISOString().slice(0, 10),
    effectiveUpperBound: exactRef,
    strictPriorCutoff: exactRef,
    windowStart: new Date(exactRef.getTime() - windowMs)
  };
};

/**
 * Evalúa el estado de consentimiento vigente del usuario a partir de `user_attribution`
 * y marcas de revocación previas en eventos backend, evitando que la conciliación recupere
 * metadatos cuya conservación fue revocada.
 */
const fetchUserConsentAndAcquisitionContext = async (dbPool, userId) => {
  let consentStatus = 'unknown';
  let userAcquisitionChannel = null;
  let userFirstTouchChannel = null;
  let userLastPaidTouchChannel = null;
  let analyticsRevoked = false;
  let marketingRevoked = false;

  try {
    const [rows] = await dbPool.query(
      `SELECT acquisition_channel, first_touch_channel, last_touch_channel,
              last_paid_touch_channel, consent_status
       FROM user_attribution
       WHERE user_id = ?
       LIMIT 1`,
      [userId]
    );
    const row = rows?.[0];
    if (row) {
      consentStatus = String(row.consent_status || 'unknown').trim().toLowerCase();
      if (REVOKED_CONSENT_STATUSES.has(consentStatus)) {
        analyticsRevoked = true;
        marketingRevoked = true;
      } else if (consentStatus === 'granted') {
        userAcquisitionChannel = row.acquisition_channel || null;
        userFirstTouchChannel = row.first_touch_channel || null;
        userLastPaidTouchChannel = row.last_paid_touch_channel || null;
      } else {
        // Sin consentimiento explícito de marketing: no exponer canales pagados
        marketingRevoked = true;
        userAcquisitionChannel = PAID_MARKETING_CHANNELS.has(row.acquisition_channel)
          ? null
          : row.acquisition_channel || null;
        userFirstTouchChannel = PAID_MARKETING_CHANNELS.has(row.first_touch_channel)
          ? null
          : row.first_touch_channel || null;
        userLastPaidTouchChannel = null;
      }
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  // Verificar si ya existen eventos backend depurados por revocación para este usuario
  try {
    const [backendRows] = await dbPool.query(
      `SELECT metadata_json
       FROM hosting_commercial_events
       WHERE user_id = ?
         AND event_source = 'backend'`,
      [userId]
    );
    for (const row of backendRows || []) {
      const meta = parseMetadataSafe(row.metadata_json);
      if (meta.consentAnalyticsRevoked === true) {
        analyticsRevoked = true;
        marketingRevoked = true;
      }
      if (meta.consentMarketingRevoked === true) {
        marketingRevoked = true;
      }
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  if (analyticsRevoked) {
    return {
      analyticsRevoked: true,
      marketingRevoked: true,
      userAcquisitionChannel: null,
      userFirstTouchChannel: null,
      userLastPaidTouchChannel: null
    };
  }

  if (marketingRevoked) {
    return {
      analyticsRevoked: false,
      marketingRevoked: true,
      userAcquisitionChannel: PAID_MARKETING_CHANNELS.has(userAcquisitionChannel) ? null : userAcquisitionChannel,
      userFirstTouchChannel: PAID_MARKETING_CHANNELS.has(userFirstTouchChannel) ? null : userFirstTouchChannel,
      userLastPaidTouchChannel: null
    };
  }

  return {
    analyticsRevoked: false,
    marketingRevoked: false,
    userAcquisitionChannel,
    userFirstTouchChannel,
    userLastPaidTouchChannel
  };
};

/**
 * Obtiene todos los códigos opacos DreamHost (activos e históricos rotados) de un usuario.
 */
const fetchUserReferralCodeHistory = async (dbPool, userId) => {
  const activeCodes = new Set();
  const retiredCodes = new Set();
  const allCodes = new Set();

  try {
    const [historyRows] = await dbPool.query(
      `SELECT referral_code, is_active
       FROM user_dreamhost_referral_codes
       WHERE user_id = ?`,
      [userId]
    );
    for (const row of historyRows || []) {
      const code = normalizeCodeOrNull(row.referral_code);
      if (!code) continue;
      allCodes.add(code);
      if (row.is_active === 1 || row.is_active === true) {
        activeCodes.add(code);
      } else {
        retiredCodes.add(code);
      }
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  try {
    const [profileRows] = await dbPool.query(
      `SELECT dreamhost_referral_code
       FROM user_commercial_profiles
       WHERE user_id = ?
       LIMIT 1`,
      [userId]
    );
    const activeProfileCode = normalizeCodeOrNull(profileRows?.[0]?.dreamhost_referral_code);
    if (activeProfileCode) {
      allCodes.add(activeProfileCode);
      activeCodes.add(activeProfileCode);
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  return { activeCodes, retiredCodes, allCodes };
};

/**
 * Motor de atribución comercial `/hosting` ↔ DreamHost.
 *
 * Prioridad determinista:
 * 1. Si el consentimiento de analítica fue revocado → `consent_revoked`, `visitSessionId: null`.
 * 2. Toques probadamente anteriores a la compra (`touchAt <= strictPriorCutoff`):
 *    a. `direct_outbound_click_referral_code` (`high`, `confirmed_before_purchase`)
 *    b. `direct_outbound_click_user` (`high`, `confirmed_before_purchase`)
 *    c. `prior_hosting_visit_only` (`medium`, `confirmed_before_purchase`)
 * 3. Solo cuando `purchaseTimePrecision === 'date_only'` y NO existe toque de día anterior:
 *    toques del mismo día con `touchAt <= effectiveUpperBound` (nunca posteriores al registro):
 *    a. `same_day_outbound_click_ambiguous` (`low`, `ambiguous_same_day_date_only`)
 *    b. `same_day_visit_ambiguous` (`low`, `ambiguous_same_day_date_only`)
 * 4. Sin evidencia en ventana → `unattributed_to_hosting` (`none`), `visitSessionId: null`.
 */
export const resolveDreamhostHostingAttribution = async ({
  userId,
  referralCode = null,
  reportedPurchaseDate = null,
  purchaseTimestamp = null,
  referenceDate = null,
  operationCreatedAt = null,
  dbPool = pool,
  env = process.env,
  nowProvider = () => new Date()
}) => {
  const uid = normalizePositiveInt(userId);
  const windowDays = getHostingAttributionWindowDays(env);
  const now = nowProvider();
  const bounds = resolveTemporalBounds({
    reportedPurchaseDate,
    purchaseTimestamp,
    referenceDate,
    operationCreatedAt,
    windowDays,
    fallbackNow: now
  });

  const windowStartSql = toMySqlDateTime(bounds.windowStart);
  const upperBoundSql = toMySqlDateTime(bounds.effectiveUpperBound);
  const opCode = normalizeCodeOrNull(referralCode);

  const emptyAttribution = {
    visitSessionId: null,
    attributionMatchMethod: ATTRIBUTION_MATCH_METHODS.UNATTRIBUTED_TO_HOSTING,
    attributionConfidence: ATTRIBUTION_CONFIDENCE_LEVELS.NONE,
    temporalOrderStatus: TEMPORAL_ORDER_STATUSES.NOT_APPLICABLE,
    purchaseTimePrecision: bounds.purchaseTimePrecision,
    windowDays,
    windowStart: bounds.windowStart.toISOString(),
    windowEnd: bounds.effectiveUpperBound.toISOString(),
    userAcquisitionChannel: null,
    userFirstTouchChannel: null,
    userLastPaidTouchChannel: null,
    hostingVisitChannel: null,
    hostingUtmSource: null,
    hostingUtmMedium: null,
    hostingUtmCampaign: null,
    hostingEntrySource: null,
    landingVersion: null,
    experimentKey: null,
    variantKey: null,
    matchedReferralCode: opCode,
    usedHistoricalReferralCode: false,
    outboundClickEventUid: null,
    outboundClickAt: null,
    sessionFirstEventAt: null,
    daysFromVisitToPurchase: null,
    consentAnalyticsRevoked: false,
    consentMarketingRevoked: false
  };

  if (!uid) return emptyAttribution;

  const [consentAndAcq, codeHistory] = await Promise.all([
    fetchUserConsentAndAcquisitionContext(dbPool, uid),
    fetchUserReferralCodeHistory(dbPool, uid)
  ]);

  const usedHistoricalReferralCode = Boolean(
    opCode && codeHistory.retiredCodes.has(opCode) && !codeHistory.activeCodes.has(opCode)
  );

  // Respeto estricto a la revocación de analítica: nunca recuperar sesión ni atribución
  if (consentAndAcq.analyticsRevoked) {
    return {
      ...emptyAttribution,
      attributionMatchMethod: ATTRIBUTION_MATCH_METHODS.CONSENT_REVOKED,
      attributionConfidence: ATTRIBUTION_CONFIDENCE_LEVELS.NONE,
      temporalOrderStatus: TEMPORAL_ORDER_STATUSES.NOT_APPLICABLE,
      usedHistoricalReferralCode,
      consentAnalyticsRevoked: true,
      consentMarketingRevoked: true
    };
  }

  const allowedCodesForQuery = new Set(codeHistory.allCodes);
  if (opCode && codeHistory.allCodes.has(opCode)) {
    allowedCodesForQuery.add(opCode);
  }

  let candidateSessions = [];
  try {
    const codeList = Array.from(allowedCodesForQuery);
    if (codeList.length > 0) {
      const placeholders = codeList.map(() => '?').join(', ');
      const [rows] = await dbPool.query(
        `SELECT visit_session_id, user_id, referral_code, page_path, entry_source,
                landing_version, experiment_key, variant_key,
                channel_code, utm_source, utm_medium, utm_campaign,
                consent_marketing, outbound_clicks_count, first_event_at, last_event_at
         FROM hosting_visit_sessions
         WHERE consent_revoked_at IS NULL
           AND first_event_at <= ?
           AND last_event_at >= ?
           AND (
             user_id = ?
             OR (user_id IS NULL AND referral_code IN (${placeholders}))
             OR (user_id = ? AND referral_code IN (${placeholders}))
           )
         ORDER BY last_event_at DESC`,
        [upperBoundSql, windowStartSql, uid, ...codeList, uid, ...codeList]
      );
      candidateSessions = rows || [];
    } else {
      const [rows] = await dbPool.query(
        `SELECT visit_session_id, user_id, referral_code, page_path, entry_source,
                landing_version, experiment_key, variant_key,
                channel_code, utm_source, utm_medium, utm_campaign,
                consent_marketing, outbound_clicks_count, first_event_at, last_event_at
         FROM hosting_visit_sessions
         WHERE consent_revoked_at IS NULL
           AND user_id = ?
           AND first_event_at <= ?
           AND last_event_at >= ?
         ORDER BY last_event_at DESC`,
        [uid, upperBoundSql, windowStartSql]
      );
      candidateSessions = rows || [];
    }
  } catch (err) {
    if (isMissingTableError(err)) {
      return {
        ...emptyAttribution,
        userAcquisitionChannel: consentAndAcq.userAcquisitionChannel,
        userFirstTouchChannel: consentAndAcq.userFirstTouchChannel,
        userLastPaidTouchChannel: consentAndAcq.userLastPaidTouchChannel,
        usedHistoricalReferralCode,
        consentMarketingRevoked: consentAndAcq.marketingRevoked
      };
    }
    throw err;
  }

  if (candidateSessions.length === 0) {
    return {
      ...emptyAttribution,
      userAcquisitionChannel: consentAndAcq.userAcquisitionChannel,
      userFirstTouchChannel: consentAndAcq.userFirstTouchChannel,
      userLastPaidTouchChannel: consentAndAcq.userLastPaidTouchChannel,
      usedHistoricalReferralCode,
      consentMarketingRevoked: consentAndAcq.marketingRevoked
    };
  }

  const sessionMap = new Map();
  for (const sess of candidateSessions) {
    sessionMap.set(sess.visit_session_id, sess);
  }

  const sessionIds = Array.from(sessionMap.keys());
  let outboundClicks = [];
  try {
    const placeholders = sessionIds.map(() => '?').join(', ');
    const [clickRows] = await dbPool.query(
      `SELECT event_uid, visit_session_id, referral_code, occurred_at
       FROM hosting_commercial_events
       WHERE event_name = 'hosting_outbound_click'
         AND event_source = 'frontend'
         AND event_status = 'active'
         AND visit_session_id IN (${placeholders})
         AND occurred_at >= ?
         AND occurred_at <= ?
       ORDER BY occurred_at DESC`,
      [...sessionIds, windowStartSql, upperBoundSql]
    );
    outboundClicks = clickRows || [];
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  const isStrictlyPrior = (ts) => {
    const d = parseDateOrNull(ts);
    return Boolean(d && d.getTime() <= bounds.strictPriorCutoff.getTime());
  };

  const isWithinUpperBound = (ts) => {
    const d = parseDateOrNull(ts);
    return Boolean(d && d.getTime() <= bounds.effectiveUpperBound.getTime());
  };

  const clickMatchesOpCode = (clk) => {
    if (!opCode) return false;
    const sess = sessionMap.get(clk.visit_session_id);
    const clickCode = normalizeCodeOrNull(clk.referral_code);
    const sessCode = normalizeCodeOrNull(sess?.referral_code);
    return clickCode === opCode || sessCode === opCode;
  };

  // Particionar clics y sesiones entre probadamente previos vs ambiguos del mismo día (date_only)
  const confirmedClicks = outboundClicks.filter((clk) => isStrictlyPrior(clk.occurred_at));
  const sameDayAmbiguousClicks =
    bounds.purchaseTimePrecision === 'date_only'
      ? outboundClicks.filter((clk) => !isStrictlyPrior(clk.occurred_at) && isWithinUpperBound(clk.occurred_at))
      : [];

  const confirmedSessions = candidateSessions.filter((s) => isStrictlyPrior(s.first_event_at));
  const sameDayAmbiguousSessions =
    bounds.purchaseTimePrecision === 'date_only'
      ? candidateSessions.filter((s) => !isStrictlyPrior(s.first_event_at) && isWithinUpperBound(s.first_event_at))
      : [];

  let matchedSession = null;
  let matchedClick = null;
  let matchMethod = ATTRIBUTION_MATCH_METHODS.UNATTRIBUTED_TO_HOSTING;
  let confidence = ATTRIBUTION_CONFIDENCE_LEVELS.NONE;
  let temporalOrderStatus = TEMPORAL_ORDER_STATUSES.NOT_APPLICABLE;

  // 1. Clic saliente probadamente previo + coincidencia de código opaco (activo o histórico)
  const directCodeClick = confirmedClicks.find(clickMatchesOpCode);
  if (directCodeClick) {
    matchedClick = directCodeClick;
    matchedSession = sessionMap.get(directCodeClick.visit_session_id);
    matchMethod = ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE;
    confidence = ATTRIBUTION_CONFIDENCE_LEVELS.HIGH;
    temporalOrderStatus = TEMPORAL_ORDER_STATUSES.CONFIRMED_BEFORE_PURCHASE;
  }

  // 2. Clic saliente probadamente previo del usuario en /hosting
  if (!matchedSession && confirmedClicks.length > 0) {
    matchedClick = confirmedClicks[0];
    matchedSession = sessionMap.get(matchedClick.visit_session_id);
    matchMethod = ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_USER;
    confidence = ATTRIBUTION_CONFIDENCE_LEVELS.HIGH;
    temporalOrderStatus = TEMPORAL_ORDER_STATUSES.CONFIRMED_BEFORE_PURCHASE;
  }

  // 3. Visita previa probadamente anterior sin clic saliente registrado
  if (!matchedSession && confirmedSessions.length > 0) {
    const codeMatchedSession = opCode
      ? confirmedSessions.find((s) => normalizeCodeOrNull(s.referral_code) === opCode)
      : null;
    matchedSession = codeMatchedSession || confirmedSessions[0];
    matchMethod = ATTRIBUTION_MATCH_METHODS.PRIOR_HOSTING_VISIT_ONLY;
    confidence = ATTRIBUTION_CONFIDENCE_LEVELS.MEDIUM;
    temporalOrderStatus = TEMPORAL_ORDER_STATUSES.CONFIRMED_BEFORE_PURCHASE;
  }

  // 4. Solo cuando la fecha no tiene hora y no hubo toque en días previos: coincidencia ambigua del mismo día
  if (!matchedSession && sameDayAmbiguousClicks.length > 0) {
    matchedClick = sameDayAmbiguousClicks.find(clickMatchesOpCode) || sameDayAmbiguousClicks[0];
    matchedSession = sessionMap.get(matchedClick.visit_session_id);
    matchMethod = ATTRIBUTION_MATCH_METHODS.SAME_DAY_OUTBOUND_CLICK_AMBIGUOUS;
    confidence = ATTRIBUTION_CONFIDENCE_LEVELS.LOW;
    temporalOrderStatus = TEMPORAL_ORDER_STATUSES.AMBIGUOUS_SAME_DAY_DATE_ONLY;
  }

  if (!matchedSession && sameDayAmbiguousSessions.length > 0) {
    const codeMatchedSession = opCode
      ? sameDayAmbiguousSessions.find((s) => normalizeCodeOrNull(s.referral_code) === opCode)
      : null;
    matchedSession = codeMatchedSession || sameDayAmbiguousSessions[0];
    matchMethod = ATTRIBUTION_MATCH_METHODS.SAME_DAY_VISIT_AMBIGUOUS;
    confidence = ATTRIBUTION_CONFIDENCE_LEVELS.LOW;
    temporalOrderStatus = TEMPORAL_ORDER_STATUSES.AMBIGUOUS_SAME_DAY_DATE_ONLY;
  }

  if (!matchedSession) {
    return {
      ...emptyAttribution,
      userAcquisitionChannel: consentAndAcq.userAcquisitionChannel,
      userFirstTouchChannel: consentAndAcq.userFirstTouchChannel,
      userLastPaidTouchChannel: consentAndAcq.userLastPaidTouchChannel,
      usedHistoricalReferralCode,
      consentMarketingRevoked: consentAndAcq.marketingRevoked
    };
  }

  const marketingRevokedEffective = Boolean(
    consentAndAcq.marketingRevoked ||
      (matchedSession.consent_marketing !== undefined &&
        matchedSession.consent_marketing !== null &&
        Number(matchedSession.consent_marketing) === 0)
  );

  const rawHostingChannel = matchedSession.channel_code || 'unknown';
  const safeHostingChannel =
    marketingRevokedEffective && PAID_MARKETING_CHANNELS.has(rawHostingChannel) ? 'unknown' : rawHostingChannel;

  const touchAt = parseDateOrNull(matchedClick?.occurred_at || matchedSession.first_event_at);
  const daysFromVisitToPurchase =
    touchAt && bounds.effectiveUpperBound
      ? Math.max(
          0,
          Number(((bounds.effectiveUpperBound.getTime() - touchAt.getTime()) / (24 * 60 * 60 * 1000)).toFixed(2))
        )
      : null;

  const sessionCode = normalizeCodeOrNull(matchedClick?.referral_code || matchedSession.referral_code);
  const effectiveUsedHistoricalCode = Boolean(
    usedHistoricalReferralCode ||
      (sessionCode && codeHistory.retiredCodes.has(sessionCode) && !codeHistory.activeCodes.has(sessionCode))
  );

  return {
    visitSessionId: matchedSession.visit_session_id,
    attributionMatchMethod: matchMethod,
    attributionConfidence: confidence,
    temporalOrderStatus,
    purchaseTimePrecision: bounds.purchaseTimePrecision,
    windowDays,
    windowStart: bounds.windowStart.toISOString(),
    windowEnd: bounds.effectiveUpperBound.toISOString(),
    userAcquisitionChannel: marketingRevokedEffective && PAID_MARKETING_CHANNELS.has(consentAndAcq.userAcquisitionChannel)
      ? null
      : consentAndAcq.userAcquisitionChannel,
    userFirstTouchChannel: marketingRevokedEffective && PAID_MARKETING_CHANNELS.has(consentAndAcq.userFirstTouchChannel)
      ? null
      : consentAndAcq.userFirstTouchChannel,
    userLastPaidTouchChannel: marketingRevokedEffective ? null : consentAndAcq.userLastPaidTouchChannel,
    hostingVisitChannel: safeHostingChannel,
    hostingUtmSource: marketingRevokedEffective ? null : matchedSession.utm_source || null,
    hostingUtmMedium: marketingRevokedEffective ? null : matchedSession.utm_medium || null,
    hostingUtmCampaign: marketingRevokedEffective ? null : matchedSession.utm_campaign || null,
    hostingEntrySource: matchedSession.entry_source || 'unknown',
    landingVersion: matchedSession.landing_version || null,
    experimentKey: matchedSession.experiment_key || null,
    variantKey: matchedSession.variant_key || null,
    matchedReferralCode: sessionCode || opCode,
    usedHistoricalReferralCode: effectiveUsedHistoricalCode,
    outboundClickEventUid: matchedClick?.event_uid || null,
    outboundClickAt: toIsoOrNull(matchedClick?.occurred_at),
    sessionFirstEventAt: toIsoOrNull(matchedSession.first_event_at),
    daysFromVisitToPurchase,
    consentAnalyticsRevoked: false,
    consentMarketingRevoked: marketingRevokedEffective
  };
};

/**
 * Resuelve la marca temporal acreditada de verificación comercial (`purchase_verified_at`):
 * - Nunca utiliza `updated_at`, `created_at` (fuera de creación en vivo), `reported_purchase_date`
 *   ni la hora de conciliación como fecha inventada de verificación.
 * - Fuentes acreditadas admitidas:
 *   1. Campo explícito de verificación en la operación (`purchase_verified_at` / `verified_at`), si existe.
 *   2. Campo existente `approved_at` de `dreamhost_operations`, si existe.
 *   3. Transición en vivo (no conciliación) a estado `verified`: cambio real desde
 *      `unverified`/`rejected` → `verified` o creación directa en vivo como `verified`.
 * - Si no existe evidencia acreditada (ej. reconstrucción por conciliación sin `approved_at` ni
 *   `purchase_verified_at`), devuelve `null` en lugar de inventar una fecha.
 */
export const resolveOperationVerificationTimestamp = (
  op,
  { previousOperation = null, isReconciliation = false, isCreation = false, now = new Date() } = {}
) => {
  if (!op) return null;

  const explicitVerifiedAt = parseDateOrNull(op.purchase_verified_at || op.verified_at);
  if (explicitVerifiedAt) return explicitVerifiedAt;

  const approvedAt = parseDateOrNull(op.approved_at);
  if (approvedAt) return approvedAt;

  if (!isReconciliation) {
    const wasPreviouslyVerified =
      previousOperation && String(previousOperation.purchase_verification_status || '').toLowerCase() === 'verified';

    if (previousOperation && !wasPreviouslyVerified) {
      return parseDateOrNull(now) || new Date();
    }

    if (isCreation) {
      return parseDateOrNull(op.created_at) || parseDateOrNull(now) || new Date();
    }
  }

  return null;
};

/**
 * Determina `occurred_at` diferenciando según la semántica y el tipo SQL original:
 * 1. Si existe un campo `DATETIME`/`TIMESTAMP` explícito con hora de compra acreditada
 *    (`purchaseTimestamp`), usa esa marca temporal exacta (`purchaseTimePrecision: 'exact'`).
 * 2. Si existe `reported_purchase_date` (columna SQL `DATE`, devuelva `mysql2` un objeto
 *    `Date` o una cadena), conserva SIEMPRE ese día calendario en `YYYY-MM-DD 00:00:00Z`
 *    con `purchaseTimePrecision: 'date_only'` y `occurredAtIsDateBoundary: true`,
 *    sin sustituirlo nunca por la fecha de edición (`updated_at`), conciliación ni procesamiento.
 * 3. Solo si no hay `reported_purchase_date`, recurre a `operationCreatedAt` antes que a
 *    `purchaseVerifiedAt` (o `fallbackNow` si no existe ninguna fecha).
 */
const resolvePurchaseOccurredAt = ({
  reportedPurchaseDate,
  purchaseTimestamp,
  operationCreatedAt = null,
  purchaseVerifiedAt = null,
  fallbackNow = new Date()
}) => {
  if (purchaseTimestamp && hasExplicitTimeComponent(purchaseTimestamp)) {
    const exact = parseDateOrNull(purchaseTimestamp);
    if (exact) {
      return {
        occurredAt: exact,
        purchaseTimePrecision: 'exact',
        occurredAtIsDateBoundary: false
      };
    }
  }

  const dateOnly = normalizeDateOnlyOrNull(reportedPurchaseDate);
  if (dateOnly) {
    return {
      occurredAt: new Date(`${dateOnly}T00:00:00.000Z`),
      purchaseTimePrecision: 'date_only',
      occurredAtIsDateBoundary: true
    };
  }

  const createdAt = parseDateOrNull(operationCreatedAt);
  if (createdAt) {
    return {
      occurredAt: createdAt,
      purchaseTimePrecision: 'exact',
      occurredAtIsDateBoundary: false
    };
  }

  const verifiedAt = parseDateOrNull(purchaseVerifiedAt);
  if (verifiedAt) {
    return {
      occurredAt: verifiedAt,
      purchaseTimePrecision: 'exact',
      occurredAtIsDateBoundary: false
    };
  }

  return {
    occurredAt: parseDateOrNull(fallbackNow) || new Date(),
    purchaseTimePrecision: 'exact',
    occurredAtIsDateBoundary: false
  };
};

const hasVerifiedLandingVisitEvidence = (attribution) =>
  Boolean(
    attribution &&
      attribution.visitSessionId &&
      !attribution.consentAnalyticsRevoked &&
      attribution.temporalOrderStatus === TEMPORAL_ORDER_STATUSES.CONFIRMED_BEFORE_PURCHASE &&
      (attribution.attributionConfidence === ATTRIBUTION_CONFIDENCE_LEVELS.HIGH ||
        attribution.attributionConfidence === ATTRIBUTION_CONFIDENCE_LEVELS.MEDIUM)
  );

const fetchSubscriptionContext = async (dbPool, userId, proSubscriptionId) => {
  const subId = normalizePositiveInt(proSubscriptionId);
  if (!subId) return null;
  try {
    const [rows] = await dbPool.query(
      `SELECT id, user_id, plan_slug, status, start_date, created_at
       FROM user_subscriptions
       WHERE id = ? AND user_id = ?
       LIMIT 1`,
      [subId, userId]
    );
    return rows?.[0] || null;
  } catch (err) {
    if (isMissingTableError(err)) return null;
    throw err;
  }
};

/**
 * Reemplaza (marca como `reverted` con trazabilidad completa) cualquier evento `hosting_pro_activated`
 * inferido previamente activo para la misma suscripción (o usuario sin suscripción aún vinculada)
 * al ascender a un vínculo explícito con una operación DreamHost, garantizando exactamente
 * UNA única activación PRO contabilizable por suscripción.
 */
const supersedeInferredProActivationsForExplicitLink = async (
  dbPool,
  { userId, proSubscriptionId, operationId, explicitEventUid, nowProvider }
) => {
  const supersededUids = [];
  const nowIso = nowProvider().toISOString();

  try {
    const [activeProRows] = await dbPool.query(
      `SELECT event_uid, pro_subscription_id, dreamhost_operation_id, metadata_json
       FROM hosting_commercial_events
       WHERE user_id = ?
         AND event_name = 'hosting_pro_activated'
         AND event_source = 'backend'
         AND event_status = 'active'
         AND event_uid <> ?`,
      [userId, explicitEventUid]
    );

    for (const row of activeProRows || []) {
      const meta = parseMetadataSafe(row.metadata_json);
      const isInferred = meta.linkageType === PRO_LINKAGE_TYPES.INFERRED_ADMIN_WINDOW;
      const sameSubscription =
        proSubscriptionId !== null &&
        row.pro_subscription_id !== null &&
        Number(row.pro_subscription_id) === Number(proSubscriptionId);
      const sameOperation =
        row.dreamhost_operation_id !== null && Number(row.dreamhost_operation_id) === Number(operationId);
      const unlinkedProfileInferred = isInferred && row.pro_subscription_id === null && row.dreamhost_operation_id === null;

      if (sameSubscription || (isInferred && (sameOperation || unlinkedProfileInferred))) {
        const rev = await revertAuthoritativeHostingEvent(
          {
            eventUid: row.event_uid,
            metadataPatch: {
              isCountableActivation: false,
              isVerifiedLandingConversion: false,
              supersededByEventUid: explicitEventUid,
              supersededReason: 'upgraded_to_explicit_dreamhost_operation_link',
              supersededAt: nowIso
            }
          },
          { dbPool, nowProvider }
        );
        if (rev.reverted) {
          supersededUids.push(row.event_uid);
        }
      }
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  return supersededUids;
};

/**
 * Sincroniza los eventos autoritativos backend (`dreamhost_purchase_confirmed` y
 * `hosting_pro_activated`) a partir de una fila de `dreamhost_operations`.
 */
export const syncDreamhostOperationAnalyticsEvents = async (
  operationRow,
  {
    previousOperation = null,
    dbPool = pool,
    env = process.env,
    nowProvider = () => new Date(),
    isReconciliation = false,
    isCreation = false
  } = {}
) => {
  if (!operationRow) {
    return {
      purchaseEvent: { action: 'skipped_empty_operation' },
      proActivationEvent: { action: 'skipped_empty_operation' }
    };
  }

  const operationId = normalizePositiveInt(operationRow.id);
  const userId = normalizePositiveInt(operationRow.user_id);
  if (!operationId || !userId) {
    return {
      purchaseEvent: { action: 'skipped_invalid_identifiers' },
      proActivationEvent: { action: 'skipped_invalid_identifiers' }
    };
  }

  const now = nowProvider();
  const verificationStatus = String(operationRow.purchase_verification_status || 'unverified')
    .trim()
    .toLowerCase();
  const commissionStatus = String(operationRow.commission_status || 'pending')
    .trim()
    .toLowerCase();
  const currency = String(operationRow.currency || 'USD').trim().toUpperCase();
  const referralCode = normalizeCodeOrNull(operationRow.referral_code);
  const reportedPurchaseDate = normalizeDateOnlyOrNull(operationRow.reported_purchase_date);
  const approvedAtIso = toIsoOrNull(operationRow.approved_at);
  const paidAtIso = toIsoOrNull(operationRow.paid_at);
  const estimatedCommission = normalizeMoneyOrNull(operationRow.estimated_commission);
  const actualCommission = normalizeMoneyOrNull(operationRow.actual_commission);
  const proActivationLinked = Boolean(
    operationRow.pro_activation_linked === 1 || operationRow.pro_activation_linked === true
  );
  const proSubscriptionId = normalizePositiveInt(operationRow.pro_subscription_id);

  // Separación estricta: la verificación de compra es independiente de si la comisión fue cancelada.
  const isPurchaseVerified = verificationStatus === 'verified';
  const commissionApproved = commissionStatus === 'approved' || commissionStatus === 'paid';
  const commissionPaid = commissionStatus === 'paid';
  const commissionCancelled = commissionStatus === 'cancelled';
  const approvedCommissionAmount = commissionApproved ? (actualCommission ?? estimatedCommission) : null;
  const paidCommissionAmount = commissionPaid ? actualCommission : null;

  const purchaseEventUid = buildDeterministicBackendEventUid('dreamhost_purchase_confirmed', { operationId });
  const proEventUid = buildDeterministicBackendEventUid('hosting_pro_activated', { operationId });

  let cachedAttribution = null;
  const getAttribution = async (referenceDateForAttribution, { useOperationPurchaseDate = true } = {}) => {
    if (cachedAttribution && useOperationPurchaseDate) return cachedAttribution;
    const resolved = await resolveDreamhostHostingAttribution({
      userId,
      referralCode,
      reportedPurchaseDate: useOperationPurchaseDate ? operationRow.reported_purchase_date : null,
      purchaseTimestamp: useOperationPurchaseDate ? operationRow.purchase_occurred_at || null : null,
      referenceDate: referenceDateForAttribution,
      operationCreatedAt: operationRow.created_at || null,
      dbPool,
      env,
      nowProvider
    });
    if (useOperationPurchaseDate) cachedAttribution = resolved;
    return resolved;
  };

  let purchaseResult;
  try {
    if (isPurchaseVerified) {
      const purchaseVerifiedAt = resolveOperationVerificationTimestamp(operationRow, {
        previousOperation,
        isReconciliation,
        isCreation,
        now
      });
      const { occurredAt, purchaseTimePrecision, occurredAtIsDateBoundary } = resolvePurchaseOccurredAt({
        reportedPurchaseDate: operationRow.reported_purchase_date,
        purchaseTimestamp: operationRow.purchase_occurred_at || null,
        operationCreatedAt: operationRow.created_at || null,
        purchaseVerifiedAt,
        fallbackNow: now
      });
      const attribution = await getAttribution(purchaseVerifiedAt, { useOperationPurchaseDate: true });
      const isAttributedToHostingLanding = Boolean(attribution.visitSessionId && !attribution.consentAnalyticsRevoked);
      const isVerifiedLandingConversion = Boolean(isPurchaseVerified && hasVerifiedLandingVisitEvidence(attribution));

      const purchaseMetadata = {
        operationId,
        verificationStatus,
        isPurchaseVerified: true,
        isDreamhostLinked: true,
        isAttributedToHostingLanding,
        isVerifiedLandingConversion,
        commissionStatus,
        commissionApproved,
        commissionPaid,
        commissionCancelled,
        currency,
        estimatedCommission,
        actualCommission,
        approvedCommissionAmount,
        paidCommissionAmount,
        reportedPurchaseDate,
        purchaseVerifiedAt: purchaseVerifiedAt ? purchaseVerifiedAt.toISOString() : null,
        purchaseTimePrecision,
        occurredAtIsDateBoundary,
        approvedAt: approvedAtIso,
        paidAt: paidAtIso,
        proActivationLinked,
        proSubscriptionId,
        attributionMatchMethod: attribution.attributionMatchMethod,
        attributionConfidence: attribution.attributionConfidence,
        temporalOrderStatus: attribution.temporalOrderStatus,
        attributionWindowDays: attribution.windowDays,
        userAcquisitionChannel: attribution.userAcquisitionChannel,
        userFirstTouchChannel: attribution.userFirstTouchChannel,
        userLastPaidTouchChannel: attribution.userLastPaidTouchChannel,
        hostingVisitChannel: attribution.hostingVisitChannel,
        hostingUtmSource: attribution.hostingUtmSource,
        hostingUtmMedium: attribution.hostingUtmMedium,
        hostingUtmCampaign: attribution.hostingUtmCampaign,
        hostingEntrySource: attribution.hostingEntrySource,
        usedHistoricalReferralCode: attribution.usedHistoricalReferralCode,
        outboundClickEventUid: attribution.outboundClickEventUid,
        outboundClickAt: attribution.outboundClickAt,
        daysFromVisitToPurchase: attribution.daysFromVisitToPurchase,
        consentAnalyticsRevoked: attribution.consentAnalyticsRevoked,
        consentMarketingRevoked: attribution.consentMarketingRevoked,
        backfilledByReconciliation: Boolean(isReconciliation)
      };

      const res = await recordAuthoritativeHostingEvent(
        {
          eventName: 'dreamhost_purchase_confirmed',
          eventUid: purchaseEventUid,
          occurredAt,
          reportedPurchaseDate,
          purchaseVerifiedAt,
          userId,
          referralCode: referralCode || attribution.matchedReferralCode,
          dreamhostOperationId: operationId,
          proSubscriptionId,
          visitSessionId: attribution.consentAnalyticsRevoked ? null : attribution.visitSessionId,
          landingVersion: attribution.consentAnalyticsRevoked ? null : attribution.landingVersion,
          experimentKey: attribution.consentAnalyticsRevoked ? null : attribution.experimentKey,
          variantKey: attribution.consentAnalyticsRevoked ? null : attribution.variantKey,
          metadata: purchaseMetadata,
          reactivateIfReverted: true,
          updateMetadataOnDuplicate: true,
          preserveMetadataKeys: [
            'purchaseVerifiedAt',
            'backfilledByReconciliation',
            'consentAnalyticsRevoked',
            'consentMarketingRevoked',
            'consentScrubbedAt',
            'marketingScrubbedAt'
          ]
        },
        { dbPool, nowProvider }
      );

      purchaseResult = {
        ...res,
        action: res.recorded
          ? 'created'
          : res.reactivated
            ? 'reactivated'
            : res.metadataUpdated
              ? 'updated_metadata_no_duplicate'
              : 'deduplicated',
        attributionMatchMethod: attribution.attributionMatchMethod,
        attributionConfidence: attribution.attributionConfidence,
        temporalOrderStatus: attribution.temporalOrderStatus,
        visitSessionId: attribution.visitSessionId,
        isVerifiedLandingConversion
      };
    } else {
      const revertReason =
        verificationStatus === 'rejected' ? 'purchase_rejected' : 'verification_reverted_to_unverified';

      const rev = await revertAuthoritativeHostingEvent(
        {
          eventUid: purchaseEventUid,
          metadataPatch: {
            verificationStatus,
            isPurchaseVerified: false,
            isVerifiedLandingConversion: false,
            commissionStatus,
            commissionApproved,
            commissionPaid,
            commissionCancelled,
            approvedCommissionAmount,
            paidCommissionAmount,
            revertReason
          }
        },
        { dbPool, nowProvider }
      );

      purchaseResult = {
        ...rev,
        action: rev.reverted
          ? rev.alreadyReverted
            ? 'already_reverted'
            : 'reverted'
          : 'not_emitted_unverified_or_rejected'
      };
    }
  } catch (err) {
    if (isMissingTableError(err)) {
      return {
        purchaseEvent: { action: 'skipped_tables_not_initialized' },
        proActivationEvent: { action: 'skipped_tables_not_initialized' }
      };
    }
    throw err;
  }

  let proActivationResult;
  try {
    if (proActivationLinked) {
      const subRow = await fetchSubscriptionContext(dbPool, userId, proSubscriptionId);
      const subStartDate = parseDateOrNull(subRow?.start_date || subRow?.created_at);
      const fallbackOpDate = parseDateOrNull(operationRow.created_at || operationRow.updated_at);
      const wasPreviouslyLinked = Boolean(
        previousOperation &&
          (previousOperation.pro_activation_linked === 1 || previousOperation.pro_activation_linked === true)
      );
      const proActivatedAt =
        subStartDate ||
        (!isReconciliation && previousOperation && !wasPreviouslyLinked ? now : fallbackOpDate || now);

      const attribution = await getAttribution(proActivatedAt, { useOperationPurchaseDate: true });
      const isAttributedToHostingLanding = Boolean(attribution.visitSessionId && !attribution.consentAnalyticsRevoked);
      // Estrictamente: requiere compra verificada + vínculo explícito + evidencia temporal válida de visita en /hosting
      const isVerifiedLandingConversion = Boolean(isPurchaseVerified && hasVerifiedLandingVisitEvidence(attribution));

      // Garantizar una sola activación PRO contabilizable por suscripción (reemplazando inferidas previas)
      const supersededEventUids = await supersedeInferredProActivationsForExplicitLink(dbPool, {
        userId,
        proSubscriptionId,
        operationId,
        explicitEventUid: proEventUid,
        nowProvider
      });

      const proMetadata = {
        isProActivation: true,
        isCountableActivation: true,
        isDreamhostLinked: true,
        isPurchaseVerified,
        isAttributedToHostingLanding,
        isVerifiedLandingConversion,
        linkageType: PRO_LINKAGE_TYPES.EXPLICIT_OPERATION_LINK,
        linkageConfidence: 'explicit',
        operationId,
        proSubscriptionId,
        planSlug: subRow?.plan_slug || null,
        verificationStatus,
        commissionStatus,
        commissionApproved,
        commissionPaid,
        commissionCancelled,
        currency,
        reportedPurchaseDate,
        proActivatedAt: proActivatedAt.toISOString(),
        attributionMatchMethod: attribution.attributionMatchMethod,
        attributionConfidence: attribution.attributionConfidence,
        temporalOrderStatus: attribution.temporalOrderStatus,
        attributionWindowDays: attribution.windowDays,
        userAcquisitionChannel: attribution.userAcquisitionChannel,
        userLastPaidTouchChannel: attribution.userLastPaidTouchChannel,
        hostingVisitChannel: attribution.hostingVisitChannel,
        hostingUtmSource: attribution.hostingUtmSource,
        hostingUtmMedium: attribution.hostingUtmMedium,
        hostingUtmCampaign: attribution.hostingUtmCampaign,
        usedHistoricalReferralCode: attribution.usedHistoricalReferralCode,
        consentAnalyticsRevoked: attribution.consentAnalyticsRevoked,
        consentMarketingRevoked: attribution.consentMarketingRevoked,
        supersedesEventUids: supersededEventUids.length > 0 ? supersededEventUids : undefined,
        attributionTransition: supersededEventUids.length > 0 ? 'inferred_to_explicit' : undefined,
        backfilledByReconciliation: Boolean(isReconciliation)
      };

      const res = await recordAuthoritativeHostingEvent(
        {
          eventName: 'hosting_pro_activated',
          eventUid: proEventUid,
          occurredAt: proActivatedAt,
          reportedPurchaseDate,
          proActivatedAt,
          userId,
          referralCode: referralCode || attribution.matchedReferralCode,
          dreamhostOperationId: operationId,
          proSubscriptionId,
          visitSessionId: attribution.consentAnalyticsRevoked ? null : attribution.visitSessionId,
          landingVersion: attribution.consentAnalyticsRevoked ? null : attribution.landingVersion,
          experimentKey: attribution.consentAnalyticsRevoked ? null : attribution.experimentKey,
          variantKey: attribution.consentAnalyticsRevoked ? null : attribution.variantKey,
          metadata: proMetadata,
          reactivateIfReverted: true,
          updateMetadataOnDuplicate: true,
          preserveMetadataKeys: [
            'proActivatedAt',
            'backfilledByReconciliation',
            'supersedesEventUids',
            'attributionTransition',
            'consentAnalyticsRevoked',
            'consentMarketingRevoked',
            'consentScrubbedAt',
            'marketingScrubbedAt'
          ]
        },
        { dbPool, nowProvider }
      );

      proActivationResult = {
        ...res,
        action: res.recorded
          ? 'created'
          : res.reactivated
            ? 'reactivated'
            : res.metadataUpdated
              ? 'updated_metadata_no_duplicate'
              : 'deduplicated',
        linkageType: PRO_LINKAGE_TYPES.EXPLICIT_OPERATION_LINK,
        isAttributedToHostingLanding,
        isVerifiedLandingConversion,
        supersededEventUids
      };
    } else {
      const rev = await revertAuthoritativeHostingEvent(
        {
          eventUid: proEventUid,
          metadataPatch: {
            isCountableActivation: false,
            proActivationLinked: false,
            isVerifiedLandingConversion: false,
            revertReason: 'pro_activation_unlinked'
          }
        },
        { dbPool, nowProvider }
      );
      proActivationResult = {
        ...rev,
        action: rev.reverted
          ? rev.alreadyReverted
            ? 'already_reverted'
            : 'reverted'
          : 'not_emitted_not_linked'
      };
    }
  } catch (err) {
    if (isMissingTableError(err)) {
      proActivationResult = { action: 'skipped_tables_not_initialized' };
    } else {
      throw err;
    }
  }

  return {
    purchaseEvent: purchaseResult,
    proActivationEvent: proActivationResult
  };
};

/**
 * Sincroniza una activación manual de Plan PRO desde administración (`adminRoutes.js`).
 * - Si ya existe una activación PRO activa para esa suscripción (o una explícita para el usuario),
 *   NO emite duplicados.
 * - Solo emite `inferred_admin_window` (con `isVerifiedLandingConversion: false`) si existe
 *   operación DreamHost no rechazada o clic saliente previo válido en `/hosting` dentro de ventana.
 * - Si el consentimiento de analítica fue revocado o no existe relación DreamHost/hosting,
 *   no emite evento inferido.
 */
export const syncAdminManualProActivationHostingEvent = async ({
  userId,
  planSlug = null,
  proSubscriptionId = null,
  activatedAt = null,
  source = 'admin_manual',
  dbPool = pool,
  env = process.env,
  nowProvider = () => new Date()
}) => {
  const uid = normalizePositiveInt(userId);
  if (!uid) {
    return { recorded: false, linkageType: PRO_LINKAGE_TYPES.UNRELATED, reason: 'invalid_user_id' };
  }

  const now = nowProvider();
  const activationDate = parseDateOrNull(activatedAt) || now;
  const windowDays = getHostingAttributionWindowDays(env);
  const windowStart = new Date(activationDate.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const subId = normalizePositiveInt(proSubscriptionId);

  try {
    // 1. Verificar si ya existe una activación PRO activa para esta suscripción o vinculada explícitamente
    const [existingActive] = await dbPool.query(
      `SELECT event_uid, dreamhost_operation_id, pro_subscription_id
       FROM hosting_commercial_events
       WHERE user_id = ?
         AND event_name = 'hosting_pro_activated'
         AND event_source = 'backend'
         AND event_status = 'active'
         AND (
           dreamhost_operation_id IS NOT NULL
           OR (? IS NOT NULL AND pro_subscription_id = ?)
         )
       LIMIT 1`,
      [uid, subId, subId]
    );
    if (existingActive && existingActive.length > 0) {
      const existing = existingActive[0];
      return {
        recorded: false,
        deduplicated: true,
        linkageType: existing.dreamhost_operation_id
          ? PRO_LINKAGE_TYPES.EXPLICIT_OPERATION_LINK
          : PRO_LINKAGE_TYPES.INFERRED_ADMIN_WINDOW,
        reason: existing.dreamhost_operation_id
          ? 'already_linked_to_dreamhost_operation'
          : 'already_recorded_for_subscription',
        existingEventUid: existing.event_uid
      };
    }

    // 2. Buscar operación DreamHost no rechazada dentro de la ventana (compra verificada independiente de comisión)
    let matchedOperation = null;
    try {
      const [opRows] = await dbPool.query(
        `SELECT id, referral_code, reported_purchase_date, purchase_verification_status,
                commission_status, created_at
         FROM dreamhost_operations
         WHERE user_id = ?
           AND purchase_verification_status <> 'rejected'
           AND COALESCE(TIMESTAMP(reported_purchase_date), created_at) >= ?
           AND COALESCE(TIMESTAMP(reported_purchase_date), created_at) <= ?
         ORDER BY created_at DESC
         LIMIT 1`,
        [uid, toMySqlDateTime(windowStart), toMySqlDateTime(activationDate)]
      );
      matchedOperation = opRows?.[0] || null;
    } catch (err) {
      if (!isMissingTableError(err)) throw err;
    }

    // 3. Resolver atribución /hosting exacta hasta la fecha/hora real de activación
    const attribution = await resolveDreamhostHostingAttribution({
      userId: uid,
      referralCode: matchedOperation?.referral_code || null,
      referenceDate: activationDate,
      dbPool,
      env,
      nowProvider
    });

    const hasDirectOutboundClick =
      !attribution.consentAnalyticsRevoked &&
      (attribution.attributionMatchMethod === ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE ||
        attribution.attributionMatchMethod === ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_USER);

    if (!matchedOperation && !hasDirectOutboundClick) {
      return {
        recorded: false,
        linkageType: PRO_LINKAGE_TYPES.UNRELATED,
        reason: 'unrelated_pro_activation'
      };
    }

    const eventUid = buildDeterministicBackendEventUid('hosting_pro_activated', {
      subscriptionId: subId,
      userId: uid
    });

    const isAttributedToHostingLanding = Boolean(attribution.visitSessionId && !attribution.consentAnalyticsRevoked);

    const metadata = {
      isProActivation: true,
      isCountableActivation: true,
      isDreamhostLinked: Boolean(matchedOperation),
      isPurchaseVerified: matchedOperation?.purchase_verification_status === 'verified',
      isAttributedToHostingLanding,
      isVerifiedLandingConversion: false,
      linkageType: PRO_LINKAGE_TYPES.INFERRED_ADMIN_WINDOW,
      linkageConfidence: 'inferred',
      triggerSource: String(source || 'admin_manual').slice(0, 40),
      planSlug: planSlug ? String(planSlug).slice(0, 64) : null,
      proSubscriptionId: subId,
      matchedOperationId: matchedOperation ? Number(matchedOperation.id) : null,
      matchedOperationVerificationStatus: matchedOperation?.purchase_verification_status || null,
      inferredReason: matchedOperation
        ? 'dreamhost_operation_in_window'
        : 'hosting_outbound_click_in_window',
      proActivatedAt: activationDate.toISOString(),
      attributionMatchMethod: attribution.attributionMatchMethod,
      attributionConfidence: attribution.attributionConfidence,
      temporalOrderStatus: attribution.temporalOrderStatus,
      attributionWindowDays: attribution.windowDays,
      userAcquisitionChannel: attribution.userAcquisitionChannel,
      userLastPaidTouchChannel: attribution.userLastPaidTouchChannel,
      hostingVisitChannel: attribution.hostingVisitChannel,
      hostingUtmSource: attribution.hostingUtmSource,
      hostingUtmMedium: attribution.hostingUtmMedium,
      hostingUtmCampaign: attribution.hostingUtmCampaign,
      usedHistoricalReferralCode: attribution.usedHistoricalReferralCode,
      outboundClickEventUid: attribution.outboundClickEventUid,
      outboundClickAt: attribution.outboundClickAt,
      consentAnalyticsRevoked: attribution.consentAnalyticsRevoked,
      consentMarketingRevoked: attribution.consentMarketingRevoked
    };

    const res = await recordAuthoritativeHostingEvent(
      {
        eventName: 'hosting_pro_activated',
        eventUid,
        occurredAt: activationDate,
        reportedPurchaseDate: normalizeDateOnlyOrNull(matchedOperation?.reported_purchase_date),
        proActivatedAt: activationDate,
        userId: uid,
        referralCode: normalizeCodeOrNull(matchedOperation?.referral_code) || attribution.matchedReferralCode,
        dreamhostOperationId: matchedOperation ? Number(matchedOperation.id) : null,
        proSubscriptionId: subId,
        visitSessionId: attribution.consentAnalyticsRevoked ? null : attribution.visitSessionId,
        landingVersion: attribution.consentAnalyticsRevoked ? null : attribution.landingVersion,
        experimentKey: attribution.consentAnalyticsRevoked ? null : attribution.experimentKey,
        variantKey: attribution.consentAnalyticsRevoked ? null : attribution.variantKey,
        metadata,
        reactivateIfReverted: false,
        updateMetadataOnDuplicate: false
      },
      { dbPool, nowProvider }
    );

    return {
      ...res,
      linkageType: PRO_LINKAGE_TYPES.INFERRED_ADMIN_WINDOW,
      isAttributedToHostingLanding,
      isVerifiedLandingConversion: false,
      attributionMatchMethod: attribution.attributionMatchMethod
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { recorded: false, linkageType: PRO_LINKAGE_TYPES.UNRELATED, reason: 'tables_not_initialized' };
    }
    throw err;
  }
};

/**
 * Conciliación idempotente con procesamiento progresivo por lotes y paginación por cursor (`id > ?`).
 *
 * - Procesa TODOS los registros coincidentes más allá de 500 operaciones en lotes acotados (`batchSize`).
 * - Soporta reanudación por cursor (`afterOperationId`) y tope opcional (`maxOperations`).
 * - En `dryRun: true` devuelve resumen estructurado sin PII ni escrituras en BD.
 * - En `dryRun: false` preserva fechas comerciales originales (nunca infla ventas del periodo actual)
 *   y respeta consentimientos revocados.
 */
export const reconcileHostingCommercialEvents = async ({
  dryRun = true,
  fromDate = null,
  toDate = null,
  batchSize = DEFAULT_RECONCILIATION_BATCH_SIZE,
  afterOperationId = 0,
  maxOperations = null,
  limit = null,
  dbPool = pool,
  env = process.env,
  nowProvider = () => new Date()
} = {}) => {
  const safeBatchSize =
    Number.isInteger(Number(batchSize)) && Number(batchSize) >= 1 && Number(batchSize) <= MAX_RECONCILIATION_BATCH_SIZE
      ? Number(batchSize)
      : DEFAULT_RECONCILIATION_BATCH_SIZE;

  const effectiveMaxOpsRaw = maxOperations !== null ? maxOperations : limit;
  const safeMaxOps =
    effectiveMaxOpsRaw !== null &&
    effectiveMaxOpsRaw !== undefined &&
    Number.isInteger(Number(effectiveMaxOpsRaw)) &&
    Number(effectiveMaxOpsRaw) >= 1
      ? Number(effectiveMaxOpsRaw)
      : null;

  let cursorId =
    Number.isInteger(Number(afterOperationId)) && Number(afterOperationId) > 0 ? Number(afterOperationId) : 0;

  const cleanFrom = normalizeDateOnlyOrNull(fromDate);
  const cleanTo = normalizeDateOnlyOrNull(toDate);

  const plannedActions = {
    purchaseConfirmedToCreate: [],
    purchaseConfirmedToReactivate: [],
    purchaseConfirmedToRevert: [],
    proActivatedToCreate: [],
    proActivatedToReactivate: [],
    proActivatedToRevert: []
  };

  const applied = dryRun
    ? null
    : {
        purchaseEventsCreated: 0,
        purchaseEventsReactivated: 0,
        purchaseEventsReverted: 0,
        proEventsCreated: 0,
        proEventsReactivated: 0,
        proEventsReverted: 0,
        errors: []
      };

  const pendingOperationIds = [];
  let scannedOperations = 0;
  let batchesProcessed = 0;
  let lastProcessedOperationId = cursorId;
  let hasMore = false;

  while (true) {
    const remainingBudget = safeMaxOps !== null ? safeMaxOps - scannedOperations : safeBatchSize;
    if (remainingBudget <= 0) {
      hasMore = true;
      break;
    }
    const pageLimit = Math.min(safeBatchSize, remainingBudget);

    const whereClauses = ['id > ?'];
    const queryParams = [cursorId];
    if (cleanFrom) {
      whereClauses.push('COALESCE(reported_purchase_date, DATE(created_at)) >= ?');
      queryParams.push(cleanFrom);
    }
    if (cleanTo) {
      whereClauses.push('COALESCE(reported_purchase_date, DATE(created_at)) <= ?');
      queryParams.push(cleanTo);
    }

    const [batch] = await dbPool.query(
      `SELECT id, user_id, referral_code, reported_purchase_date,
              estimated_commission, actual_commission, currency,
              purchase_verification_status, commission_status,
              approved_at, paid_at,
              pro_activation_linked, pro_subscription_id,
              created_at, updated_at
       FROM dreamhost_operations
       WHERE ${whereClauses.join(' AND ')}
       ORDER BY id ASC
       LIMIT ?`,
      [...queryParams, pageLimit]
    );

    const opList = batch || [];
    if (opList.length === 0) {
      hasMore = false;
      break;
    }

    batchesProcessed += 1;
    scannedOperations += opList.length;
    lastProcessedOperationId = Number(opList[opList.length - 1].id);
    cursorId = lastProcessedOperationId;

    const opIds = opList.map((op) => Number(op.id));
    const placeholders = opIds.map(() => '?').join(', ');
    const [existingEvents] = await dbPool.query(
      `SELECT event_uid, event_name, event_status, dreamhost_operation_id
       FROM hosting_commercial_events
       WHERE event_source = 'backend'
         AND dreamhost_operation_id IN (${placeholders})`,
      opIds
    );

    const existingByUid = new Map();
    for (const evt of existingEvents || []) {
      existingByUid.set(evt.event_uid, evt);
    }

    const batchPendingOps = [];

    for (const op of opList) {
      const opId = Number(op.id);
      const verificationStatus = String(op.purchase_verification_status || 'unverified').toLowerCase();
      // Separación estricta: compra verificada es independiente del estado económico de la comisión
      const isPurchaseVerified = verificationStatus === 'verified';
      const isProLinked = Boolean(op.pro_activation_linked === 1 || op.pro_activation_linked === true);

      const purchaseUid = buildDeterministicBackendEventUid('dreamhost_purchase_confirmed', { operationId: opId });
      const proUid = buildDeterministicBackendEventUid('hosting_pro_activated', { operationId: opId });

      const existingPurchase = existingByUid.get(purchaseUid) || null;
      const existingPro = existingByUid.get(proUid) || null;

      let opNeedsWork = false;

      if (isPurchaseVerified) {
        if (!existingPurchase) {
          plannedActions.purchaseConfirmedToCreate.push(opId);
          opNeedsWork = true;
        } else if (existingPurchase.event_status === 'reverted') {
          plannedActions.purchaseConfirmedToReactivate.push(opId);
          opNeedsWork = true;
        }
      } else if (existingPurchase && existingPurchase.event_status === 'active') {
        plannedActions.purchaseConfirmedToRevert.push(opId);
        opNeedsWork = true;
      }

      if (isProLinked) {
        if (!existingPro) {
          plannedActions.proActivatedToCreate.push(opId);
          opNeedsWork = true;
        } else if (existingPro.event_status === 'reverted') {
          plannedActions.proActivatedToReactivate.push(opId);
          opNeedsWork = true;
        }
      } else if (existingPro && existingPro.event_status === 'active') {
        plannedActions.proActivatedToRevert.push(opId);
        opNeedsWork = true;
      }

      if (opNeedsWork) {
        batchPendingOps.push(op);
        pendingOperationIds.push(opId);
      }
    }

    if (!dryRun && batchPendingOps.length > 0) {
      for (const op of batchPendingOps) {
        try {
          const result = await syncDreamhostOperationAnalyticsEvents(op, {
            dbPool,
            env,
            nowProvider,
            isReconciliation: true
          });

          if (result.purchaseEvent?.action === 'created') applied.purchaseEventsCreated += 1;
          else if (result.purchaseEvent?.action === 'reactivated') applied.purchaseEventsReactivated += 1;
          else if (result.purchaseEvent?.action === 'reverted') applied.purchaseEventsReverted += 1;

          if (result.proActivationEvent?.action === 'created') applied.proEventsCreated += 1;
          else if (result.proActivationEvent?.action === 'reactivated') applied.proEventsReactivated += 1;
          else if (result.proActivationEvent?.action === 'reverted') applied.proEventsReverted += 1;
        } catch (err) {
          applied.errors.push({
            operationId: Number(op.id),
            code: err?.code || 'RECONCILE_OPERATION_ERROR'
          });
        }
      }
    }

    if (opList.length < pageLimit) {
      hasMore = false;
      break;
    }

    if (safeMaxOps !== null && scannedOperations >= safeMaxOps) {
      hasMore = true;
      break;
    }
  }

  return {
    dryRun: Boolean(dryRun),
    filters: {
      fromDate: cleanFrom,
      toDate: cleanTo,
      batchSize: safeBatchSize,
      afterOperationId: Number(afterOperationId) || 0,
      maxOperations: safeMaxOps
    },
    pagination: {
      batchesProcessed,
      batchSize: safeBatchSize,
      lastProcessedOperationId,
      hasMore,
      nextCursorOperationId: hasMore ? lastProcessedOperationId : null
    },
    scannedOperations,
    pendingOperationsCount: pendingOperationIds.length,
    pendingOperationIds,
    plannedActions,
    applied
  };
};
