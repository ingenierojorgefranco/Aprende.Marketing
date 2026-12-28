import pool from './db.js';
import { toMySqlDateTime } from './attributionService.js';
import {
  buildDeterministicBackendEventUid,
  recordAuthoritativeHostingEvent,
  revertAuthoritativeHostingEvent
} from './hostingAnalyticsService.js';

/**
 * Fase 2 — Motor de Integración Comercial `/hosting` ↔ DreamHost ↔ Plan PRO.
 *
 * Responsabilidades:
 * 1. Emitir y sincronizar el evento autoritativo de backend `dreamhost_purchase_confirmed`
 *    únicamente cuando `dreamhost_operations.purchase_verification_status === 'verified'`
 *    y `commission_status !== 'cancelled'`, con idempotencia estricta por operación.
 * 2. Emitir y sincronizar `hosting_pro_activated` distinguiendo con total claridad:
 *    - `explicit_operation_link`: vinculado explícitamente a una operación DreamHost (`pro_activation_linked = 1`).
 *    - `inferred_admin_window`: activación manual PRO por administrador dentro de la ventana de atribución
 *      con operación DreamHost no rechazada o clic saliente `/hosting` (marcado con
 *      `isVerifiedLandingConversion: false` para nunca confundirse con conversiones verificadas).
 *    - `unrelated`: activación PRO sin vínculo DreamHost/hosting (no emite evento).
 * 3. Resolver atribución `/hosting` usando `user_id`, códigos opacos activos e históricos
 *    (`user_dreamhost_referral_codes`), sesiones `hosting_visit_sessions`, clics salientes
 *    `hosting_outbound_click`, fecha de compra y ventana configurable (`HOSTING_ATTRIBUTION_WINDOW_DAYS`).
 *    Separa estrictamente el canal original de adquisición del usuario (`user_attribution`)
 *    del canal de la visita a `/hosting` (`hosting_visit_sessions`).
 * 4. Conciliación idempotente (`reconcileHostingCommercialEvents`) con soporte `dryRun: true`,
 *    preservación de fechas comerciales históricas (sin inflar ventas del periodo actual) y salida sin PII.
 * 5. NUNCA altera la lógica de asignación de suscripciones ni activa planes automáticamente.
 */

export const DEFAULT_HOSTING_ATTRIBUTION_WINDOW_DAYS = 30;
export const MIN_HOSTING_ATTRIBUTION_WINDOW_DAYS = 1;
export const MAX_HOSTING_ATTRIBUTION_WINDOW_DAYS = 365;

export const DEFAULT_RECONCILIATION_LIMIT = 500;
export const MAX_RECONCILIATION_LIMIT = 2000;

export const ATTRIBUTION_MATCH_METHODS = Object.freeze({
  DIRECT_OUTBOUND_CLICK_REFERRAL_CODE: 'direct_outbound_click_referral_code',
  DIRECT_OUTBOUND_CLICK_USER: 'direct_outbound_click_user',
  PRIOR_HOSTING_VISIT_ONLY: 'prior_hosting_visit_only',
  UNATTRIBUTED_TO_HOSTING: 'unattributed_to_hosting'
});

export const ATTRIBUTION_CONFIDENCE_LEVELS = Object.freeze({
  HIGH: 'high',
  MEDIUM: 'medium',
  NONE: 'none'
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

const normalizeDateOnlyOrNull = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(str);
  return match ? match[1] : null;
};

const parseDateOrNull = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  const str = String(value).trim();
  if (!str) return null;
  // MySQL DATETIME 'YYYY-MM-DD HH:MM:SS' interpretado como UTC de forma consistente
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    const parsed = new Date(`${str.replace(' ', 'T')}Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const parsed = new Date(`${str}T12:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const toIsoOrNull = (value) => {
  const d = parseDateOrNull(value);
  return d ? d.toISOString() : null;
};

const resolveWindowEndDate = (referenceDate, reportedPurchaseDate = null, fallbackNow = new Date()) => {
  const dateOnly = normalizeDateOnlyOrNull(reportedPurchaseDate);
  if (dateOnly) {
    // Fin del día UTC de la fecha de compra reportada para incluir clics del mismo día
    return new Date(`${dateOnly}T23:59:59.999Z`);
  }
  const parsedRef = parseDateOrNull(referenceDate);
  if (parsedRef) return parsedRef;
  return fallbackNow instanceof Date ? new Date(fallbackNow.getTime()) : new Date(fallbackNow);
};

const isMissingTableError = (err) =>
  Boolean(err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146));

const normalizeCodeOrNull = (code) => {
  if (typeof code !== 'string') return null;
  const trimmed = code.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
};

/**
 * Consulta el canal original de adquisición del usuario en `user_attribution`.
 * Se mantiene estrictamente separado del canal de visita en `/hosting`.
 */
const fetchUserAcquisitionContext = async (dbPool, userId) => {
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
    if (!row) {
      return {
        userAcquisitionChannel: null,
        userFirstTouchChannel: null,
        userLastPaidTouchChannel: null
      };
    }
    return {
      userAcquisitionChannel: row.acquisition_channel || null,
      userFirstTouchChannel: row.first_touch_channel || null,
      userLastPaidTouchChannel: row.last_paid_touch_channel || null
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return {
        userAcquisitionChannel: null,
        userFirstTouchChannel: null,
        userLastPaidTouchChannel: null
      };
    }
    throw err;
  }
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
 * Prioridad determinista dentro de la ventana configurable (`[windowStart, windowEnd]`):
 * 1. `direct_outbound_click_referral_code` (`high`): sesión del usuario con evento
 *    `hosting_outbound_click` previo a la compra cuyo `referral_code` coincide con el código
 *    de la operación (activo o histórico rotado perteneciente al usuario).
 * 2. `direct_outbound_click_user` (`high`): sesión del usuario con evento `hosting_outbound_click`
 *    previo a la compra (ej. clic con enlace genérico previo al login o código rotado posterior).
 * 3. `prior_hosting_visit_only` (`medium`): sesión de visita previa a `/hosting` dentro de la
 *    ventana sin evento `hosting_outbound_click` registrado.
 * 4. `unattributed_to_hosting` (`none`): sin sesión `/hosting` previa dentro de la ventana.
 *    Retorna `visitSessionId: null` sin inventar atribución.
 */
export const resolveDreamhostHostingAttribution = async ({
  userId,
  referralCode = null,
  reportedPurchaseDate = null,
  referenceDate = null,
  dbPool = pool,
  env = process.env,
  nowProvider = () => new Date()
}) => {
  const uid = normalizePositiveInt(userId);
  const windowDays = getHostingAttributionWindowDays(env);
  const now = nowProvider();
  const windowEnd = resolveWindowEndDate(referenceDate, reportedPurchaseDate, now);
  const windowStart = new Date(windowEnd.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const windowStartSql = toMySqlDateTime(windowStart);
  const windowEndSql = toMySqlDateTime(windowEnd);

  const opCode = normalizeCodeOrNull(referralCode);

  const emptyAttribution = {
    visitSessionId: null,
    attributionMatchMethod: ATTRIBUTION_MATCH_METHODS.UNATTRIBUTED_TO_HOSTING,
    attributionConfidence: ATTRIBUTION_CONFIDENCE_LEVELS.NONE,
    windowDays,
    windowStart: windowStart.toISOString(),
    windowEnd: windowEnd.toISOString(),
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
    daysFromVisitToPurchase: null
  };

  if (!uid) return emptyAttribution;

  const [userAcq, codeHistory] = await Promise.all([
    fetchUserAcquisitionContext(dbPool, uid),
    fetchUserReferralCodeHistory(dbPool, uid)
  ]);

  const usedHistoricalReferralCode = Boolean(
    opCode && codeHistory.retiredCodes.has(opCode) && !codeHistory.activeCodes.has(opCode)
  );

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
                outbound_clicks_count, first_event_at, last_event_at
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
        [windowEndSql, windowStartSql, uid, ...codeList, uid, ...codeList]
      );
      candidateSessions = rows || [];
    } else {
      const [rows] = await dbPool.query(
        `SELECT visit_session_id, user_id, referral_code, page_path, entry_source,
                landing_version, experiment_key, variant_key,
                channel_code, utm_source, utm_medium, utm_campaign,
                outbound_clicks_count, first_event_at, last_event_at
         FROM hosting_visit_sessions
         WHERE consent_revoked_at IS NULL
           AND user_id = ?
           AND first_event_at <= ?
           AND last_event_at >= ?
         ORDER BY last_event_at DESC`,
        [uid, windowEndSql, windowStartSql]
      );
      candidateSessions = rows || [];
    }
  } catch (err) {
    if (isMissingTableError(err)) {
      return {
        ...emptyAttribution,
        ...userAcq,
        usedHistoricalReferralCode
      };
    }
    throw err;
  }

  if (candidateSessions.length === 0) {
    return {
      ...emptyAttribution,
      ...userAcq,
      usedHistoricalReferralCode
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
      [...sessionIds, windowStartSql, windowEndSql]
    );
    outboundClicks = clickRows || [];
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  let matchedSession = null;
  let matchedClick = null;
  let matchMethod = ATTRIBUTION_MATCH_METHODS.UNATTRIBUTED_TO_HOSTING;
  let confidence = ATTRIBUTION_CONFIDENCE_LEVELS.NONE;

  // Prioridad 1: clic saliente + coincidencia de código opaco (activo o histórico rotado)
  if (opCode && outboundClicks.length > 0) {
    const directCodeClick = outboundClicks.find((clk) => {
      const sess = sessionMap.get(clk.visit_session_id);
      const clickCode = normalizeCodeOrNull(clk.referral_code);
      const sessCode = normalizeCodeOrNull(sess?.referral_code);
      return clickCode === opCode || sessCode === opCode;
    });
    if (directCodeClick) {
      matchedClick = directCodeClick;
      matchedSession = sessionMap.get(directCodeClick.visit_session_id);
      matchMethod = ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE;
      confidence = ATTRIBUTION_CONFIDENCE_LEVELS.HIGH;
    }
  }

  // Prioridad 2: clic saliente del usuario en /hosting dentro de la ventana
  if (!matchedSession && outboundClicks.length > 0) {
    matchedClick = outboundClicks[0];
    matchedSession = sessionMap.get(matchedClick.visit_session_id);
    matchMethod = ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_USER;
    confidence = ATTRIBUTION_CONFIDENCE_LEVELS.HIGH;
  }

  // Prioridad 3: visita previa a /hosting dentro de la ventana sin clic saliente registrado
  if (!matchedSession) {
    // Preferir sesión que coincida en código opaco si existe, o la más reciente del usuario
    const codeMatchedSession = opCode
      ? candidateSessions.find((s) => normalizeCodeOrNull(s.referral_code) === opCode)
      : null;
    matchedSession = codeMatchedSession || candidateSessions[0];
    matchMethod = ATTRIBUTION_MATCH_METHODS.PRIOR_HOSTING_VISIT_ONLY;
    confidence = ATTRIBUTION_CONFIDENCE_LEVELS.MEDIUM;
  }

  const touchAt = parseDateOrNull(matchedClick?.occurred_at || matchedSession.first_event_at);
  const daysFromVisitToPurchase =
    touchAt && windowEnd
      ? Math.max(0, Number(((windowEnd.getTime() - touchAt.getTime()) / (24 * 60 * 60 * 1000)).toFixed(2)))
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
    windowDays,
    windowStart: windowStart.toISOString(),
    windowEnd: windowEnd.toISOString(),
    ...userAcq,
    hostingVisitChannel: matchedSession.channel_code || 'unknown',
    hostingUtmSource: matchedSession.utm_source || null,
    hostingUtmMedium: matchedSession.utm_medium || null,
    hostingUtmCampaign: matchedSession.utm_campaign || null,
    hostingEntrySource: matchedSession.entry_source || 'unknown',
    landingVersion: matchedSession.landing_version || null,
    experimentKey: matchedSession.experiment_key || null,
    variantKey: matchedSession.variant_key || null,
    matchedReferralCode: sessionCode || opCode,
    usedHistoricalReferralCode: effectiveUsedHistoricalCode,
    outboundClickEventUid: matchedClick?.event_uid || null,
    outboundClickAt: toIsoOrNull(matchedClick?.occurred_at),
    sessionFirstEventAt: toIsoOrNull(matchedSession.first_event_at),
    daysFromVisitToPurchase
  };
};

const resolveOperationVerificationTimestamp = (op, { previousOperation = null, isReconciliation = false, now }) => {
  const approvedAt = parseDateOrNull(op.approved_at);
  if (approvedAt) return approvedAt;

  const wasPreviouslyVerified =
    previousOperation && String(previousOperation.purchase_verification_status || '').toLowerCase() === 'verified';

  if (!isReconciliation && previousOperation && !wasPreviouslyVerified) {
    return now;
  }

  const updatedAt = parseDateOrNull(op.updated_at);
  if (updatedAt) return updatedAt;

  const createdAt = parseDateOrNull(op.created_at);
  if (createdAt) return createdAt;

  const reportedDate = normalizeDateOnlyOrNull(op.reported_purchase_date);
  if (reportedDate) return new Date(`${reportedDate}T12:00:00.000Z`);

  return now;
};

const resolvePurchaseEventOccurredAt = (reportedPurchaseDate, purchaseVerifiedAt) => {
  const dateOnly = normalizeDateOnlyOrNull(reportedPurchaseDate);
  if (!dateOnly) return purchaseVerifiedAt;

  const verifiedDateOnly = purchaseVerifiedAt.toISOString().slice(0, 10);
  if (verifiedDateOnly === dateOnly) {
    return purchaseVerifiedAt;
  }
  return new Date(`${dateOnly}T12:00:00.000Z`);
};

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
 * Sincroniza los eventos autoritativos backend (`dreamhost_purchase_confirmed` y
 * `hosting_pro_activated`) a partir de una fila de `dreamhost_operations`.
 *
 * Garantías:
 * - Solo emite `dreamhost_purchase_confirmed` cuando `purchase_verification_status === 'verified'`
 *   y `commission_status !== 'cancelled'`.
 * - Nunca duplica eventos ante ediciones posteriores (actualiza metadatos financieros en el
 *   mismo registro preservando las fechas comerciales originales).
 * - Si una operación verificada pasa a `rejected`, `unverified` o `cancelled`, revierte el
 *   evento (`event_status = 'reverted'`) sin borrar el historial de auditoría.
 * - Maneja `hosting_pro_activated` con `linkageType: 'explicit_operation_link'` cuando
 *   `pro_activation_linked = 1` y lo revierte si se desvincula.
 */
export const syncDreamhostOperationAnalyticsEvents = async (
  operationRow,
  {
    previousOperation = null,
    dbPool = pool,
    env = process.env,
    nowProvider = () => new Date(),
    isReconciliation = false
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

  const isConfirmedPurchase = verificationStatus === 'verified' && commissionStatus !== 'cancelled';

  const purchaseEventUid = buildDeterministicBackendEventUid('dreamhost_purchase_confirmed', { operationId });
  const proEventUid = buildDeterministicBackendEventUid('hosting_pro_activated', { operationId });

  let cachedAttribution = null;
  const getAttribution = async (referenceDateForAttribution) => {
    if (cachedAttribution) return cachedAttribution;
    cachedAttribution = await resolveDreamhostHostingAttribution({
      userId,
      referralCode,
      reportedPurchaseDate,
      referenceDate: referenceDateForAttribution,
      dbPool,
      env,
      nowProvider
    });
    return cachedAttribution;
  };

  let purchaseResult;
  try {
    if (isConfirmedPurchase) {
      const purchaseVerifiedAt = resolveOperationVerificationTimestamp(operationRow, {
        previousOperation,
        isReconciliation,
        now
      });
      const occurredAt = resolvePurchaseEventOccurredAt(reportedPurchaseDate, purchaseVerifiedAt);
      const attribution = await getAttribution(purchaseVerifiedAt);

      const purchaseMetadata = {
        operationId,
        verificationStatus,
        commissionStatus,
        isValidConversion: true,
        currency,
        estimatedCommission,
        actualCommission,
        reportedPurchaseDate,
        purchaseVerifiedAt: purchaseVerifiedAt.toISOString(),
        approvedAt: approvedAtIso,
        paidAt: paidAtIso,
        commissionApproved: commissionStatus === 'approved' || commissionStatus === 'paid',
        commissionPaid: commissionStatus === 'paid',
        proActivationLinked,
        proSubscriptionId,
        attributionMatchMethod: attribution.attributionMatchMethod,
        attributionConfidence: attribution.attributionConfidence,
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
          visitSessionId: attribution.visitSessionId,
          landingVersion: attribution.landingVersion,
          experimentKey: attribution.experimentKey,
          variantKey: attribution.variantKey,
          metadata: purchaseMetadata,
          reactivateIfReverted: true,
          updateMetadataOnDuplicate: true,
          preserveMetadataKeys: ['purchaseVerifiedAt', 'backfilledByReconciliation']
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
        visitSessionId: attribution.visitSessionId
      };
    } else {
      const revertReason =
        commissionStatus === 'cancelled'
          ? 'commission_cancelled'
          : verificationStatus === 'rejected'
            ? 'purchase_rejected'
            : 'verification_reverted_to_unverified';

      const rev = await revertAuthoritativeHostingEvent(
        {
          eventUid: purchaseEventUid,
          metadataPatch: {
            verificationStatus,
            commissionStatus,
            isValidConversion: false,
            commissionApproved: false,
            commissionPaid: false,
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
      const fallbackOpDate = parseDateOrNull(operationRow.updated_at || operationRow.created_at);
      const wasPreviouslyLinked = Boolean(
        previousOperation &&
          (previousOperation.pro_activation_linked === 1 || previousOperation.pro_activation_linked === true)
      );
      const proActivatedAt =
        subStartDate ||
        (!isReconciliation && previousOperation && !wasPreviouslyLinked ? now : fallbackOpDate || now);

      const attribution = await getAttribution(proActivatedAt);

      const proMetadata = {
        linkageType: PRO_LINKAGE_TYPES.EXPLICIT_OPERATION_LINK,
        linkageConfidence: 'explicit',
        isVerifiedLandingConversion: isConfirmedPurchase,
        operationId,
        proSubscriptionId,
        planSlug: subRow?.plan_slug || null,
        verificationStatus,
        commissionStatus,
        currency,
        reportedPurchaseDate,
        proActivatedAt: proActivatedAt.toISOString(),
        attributionMatchMethod: attribution.attributionMatchMethod,
        attributionConfidence: attribution.attributionConfidence,
        attributionWindowDays: attribution.windowDays,
        userAcquisitionChannel: attribution.userAcquisitionChannel,
        userLastPaidTouchChannel: attribution.userLastPaidTouchChannel,
        hostingVisitChannel: attribution.hostingVisitChannel,
        hostingUtmCampaign: attribution.hostingUtmCampaign,
        usedHistoricalReferralCode: attribution.usedHistoricalReferralCode,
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
          visitSessionId: attribution.visitSessionId,
          landingVersion: attribution.landingVersion,
          experimentKey: attribution.experimentKey,
          variantKey: attribution.variantKey,
          metadata: proMetadata,
          reactivateIfReverted: true,
          updateMetadataOnDuplicate: true,
          preserveMetadataKeys: ['proActivatedAt', 'backfilledByReconciliation']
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
        isVerifiedLandingConversion: isConfirmedPurchase
      };
    } else {
      const rev = await revertAuthoritativeHostingEvent(
        {
          eventUid: proEventUid,
          metadataPatch: {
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
 *
 * Reglas estrictas de clasificación:
 * 1. Si el usuario ya tiene un evento `hosting_pro_activated` vinculado explícitamente a una
 *    operación DreamHost (`explicit_operation_link`), NO crea duplicados.
 * 2. Si el usuario tiene una operación DreamHost no rechazada o un `hosting_outbound_click`
 *    dentro de la ventana de atribución previa a la activación, registra `hosting_pro_activated`
 *    etiquetado explícitamente como:
 *    - `linkageType: 'inferred_admin_window'`
 *    - `linkageConfidence: 'inferred'`
 *    - `isVerifiedLandingConversion: false` (para nunca mezclarlo con conversiones verificadas).
 * 3. Si NO existe vínculo DreamHost ni clic saliente reciente en `/hosting`, NO emite ningún
 *    evento (`unrelated_pro_activation`), evitando contaminar la analítica de `/hosting` con
 *    activaciones manuales, Stripe o Hotmart ajenas a la promoción.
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
    // 1. Verificar si ya existe una activación PRO explícitamente vinculada a operación DreamHost
    const [existingExplicit] = await dbPool.query(
      `SELECT event_uid, dreamhost_operation_id
       FROM hosting_commercial_events
       WHERE user_id = ?
         AND event_name = 'hosting_pro_activated'
         AND event_source = 'backend'
         AND event_status = 'active'
         AND dreamhost_operation_id IS NOT NULL
       LIMIT 1`,
      [uid]
    );
    if (existingExplicit && existingExplicit.length > 0) {
      return {
        recorded: false,
        deduplicated: true,
        linkageType: PRO_LINKAGE_TYPES.EXPLICIT_OPERATION_LINK,
        reason: 'already_linked_to_dreamhost_operation',
        existingEventUid: existingExplicit[0].event_uid
      };
    }

    // 2. Buscar operación DreamHost no rechazada ni cancelada dentro de la ventana
    let matchedOperation = null;
    try {
      const [opRows] = await dbPool.query(
        `SELECT id, referral_code, reported_purchase_date, purchase_verification_status,
                commission_status, created_at
         FROM dreamhost_operations
         WHERE user_id = ?
           AND purchase_verification_status <> 'rejected'
           AND commission_status <> 'cancelled'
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

    // 3. Resolver atribución /hosting dentro de la ventana
    const attribution = await resolveDreamhostHostingAttribution({
      userId: uid,
      referralCode: matchedOperation?.referral_code || null,
      referenceDate: activationDate,
      dbPool,
      env,
      nowProvider
    });

    const hasDirectOutboundClick =
      attribution.attributionMatchMethod === ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE ||
      attribution.attributionMatchMethod === ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_USER;

    // Solo inferir relación si existe operación DreamHost vigente en ventana O clic saliente directo en /hosting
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

    const metadata = {
      linkageType: PRO_LINKAGE_TYPES.INFERRED_ADMIN_WINDOW,
      linkageConfidence: 'inferred',
      isVerifiedLandingConversion: false,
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
      attributionWindowDays: attribution.windowDays,
      userAcquisitionChannel: attribution.userAcquisitionChannel,
      userLastPaidTouchChannel: attribution.userLastPaidTouchChannel,
      hostingVisitChannel: attribution.hostingVisitChannel,
      hostingUtmCampaign: attribution.hostingUtmCampaign,
      usedHistoricalReferralCode: attribution.usedHistoricalReferralCode,
      outboundClickEventUid: attribution.outboundClickEventUid,
      outboundClickAt: attribution.outboundClickAt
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
        visitSessionId: attribution.visitSessionId,
        landingVersion: attribution.landingVersion,
        experimentKey: attribution.experimentKey,
        variantKey: attribution.variantKey,
        metadata,
        reactivateIfReverted: false,
        updateMetadataOnDuplicate: false
      },
      { dbPool, nowProvider }
    );

    return {
      ...res,
      linkageType: PRO_LINKAGE_TYPES.INFERRED_ADMIN_WINDOW,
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
 * Mecanismo de conciliación idempotente entre `dreamhost_operations` y
 * `hosting_commercial_events` (sin PII en salida ni en logs).
 *
 * - `dryRun: true` (por defecto): únicamente detecta operaciones pendientes y devuelve el
 *   resumen estructurado y los IDs de operación pendientes sin escribir en la base de datos.
 * - `dryRun: false`: sincroniza operaciones pendientes preservando las fechas comerciales
 *   originales (`reported_purchase_date`, `purchase_verified_at`, `pro_activated_at`, `occurred_at`)
 *   para no inflar ventas del periodo actual.
 * - Ejecuciones repetidas son estrictamente idempotentes (0 duplicados).
 */
export const reconcileHostingCommercialEvents = async ({
  dryRun = true,
  fromDate = null,
  toDate = null,
  limit = DEFAULT_RECONCILIATION_LIMIT,
  dbPool = pool,
  env = process.env,
  nowProvider = () => new Date()
} = {}) => {
  const safeLimit =
    Number.isInteger(Number(limit)) && Number(limit) >= 1 && Number(limit) <= MAX_RECONCILIATION_LIMIT
      ? Number(limit)
      : DEFAULT_RECONCILIATION_LIMIT;

  const cleanFrom = normalizeDateOnlyOrNull(fromDate);
  const cleanTo = normalizeDateOnlyOrNull(toDate);

  const whereClauses = [];
  const queryParams = [];

  if (cleanFrom) {
    whereClauses.push('COALESCE(reported_purchase_date, DATE(created_at)) >= ?');
    queryParams.push(cleanFrom);
  }
  if (cleanTo) {
    whereClauses.push('COALESCE(reported_purchase_date, DATE(created_at)) <= ?');
    queryParams.push(cleanTo);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const [operations] = await dbPool.query(
    `SELECT id, user_id, referral_code, reported_purchase_date,
            estimated_commission, actual_commission, currency,
            purchase_verification_status, commission_status,
            approved_at, paid_at,
            pro_activation_linked, pro_subscription_id,
            created_at, updated_at
     FROM dreamhost_operations
     ${whereSql}
     ORDER BY id ASC
     LIMIT ?`,
    [...queryParams, safeLimit]
  );

  const opList = operations || [];
  if (opList.length === 0) {
    return {
      dryRun: Boolean(dryRun),
      filters: { fromDate: cleanFrom, toDate: cleanTo, limit: safeLimit },
      scannedOperations: 0,
      pendingOperationsCount: 0,
      pendingOperationIds: [],
      plannedActions: {
        purchaseConfirmedToCreate: [],
        purchaseConfirmedToReactivate: [],
        purchaseConfirmedToRevert: [],
        proActivatedToCreate: [],
        proActivatedToReactivate: [],
        proActivatedToRevert: []
      },
      applied: dryRun
        ? null
        : {
            purchaseEventsCreated: 0,
            purchaseEventsReactivated: 0,
            purchaseEventsReverted: 0,
            proEventsCreated: 0,
            proEventsReactivated: 0,
            proEventsReverted: 0,
            errors: []
          }
    };
  }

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

  const plannedActions = {
    purchaseConfirmedToCreate: [],
    purchaseConfirmedToReactivate: [],
    purchaseConfirmedToRevert: [],
    proActivatedToCreate: [],
    proActivatedToReactivate: [],
    proActivatedToRevert: []
  };

  const pendingOps = [];

  for (const op of opList) {
    const opId = Number(op.id);
    const verificationStatus = String(op.purchase_verification_status || 'unverified').toLowerCase();
    const commissionStatus = String(op.commission_status || 'pending').toLowerCase();
    const isConfirmedPurchase = verificationStatus === 'verified' && commissionStatus !== 'cancelled';
    const isProLinked = Boolean(op.pro_activation_linked === 1 || op.pro_activation_linked === true);

    const purchaseUid = buildDeterministicBackendEventUid('dreamhost_purchase_confirmed', { operationId: opId });
    const proUid = buildDeterministicBackendEventUid('hosting_pro_activated', { operationId: opId });

    const existingPurchase = existingByUid.get(purchaseUid) || null;
    const existingPro = existingByUid.get(proUid) || null;

    let opNeedsWork = false;

    if (isConfirmedPurchase) {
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
      pendingOps.push(op);
    }
  }

  const pendingOperationIds = pendingOps.map((op) => Number(op.id));

  if (dryRun) {
    return {
      dryRun: true,
      filters: { fromDate: cleanFrom, toDate: cleanTo, limit: safeLimit },
      scannedOperations: opList.length,
      pendingOperationsCount: pendingOperationIds.length,
      pendingOperationIds,
      plannedActions,
      applied: null
    };
  }

  const applied = {
    purchaseEventsCreated: 0,
    purchaseEventsReactivated: 0,
    purchaseEventsReverted: 0,
    proEventsCreated: 0,
    proEventsReactivated: 0,
    proEventsReverted: 0,
    errors: []
  };

  for (const op of pendingOps) {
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

  return {
    dryRun: false,
    filters: { fromDate: cleanFrom, toDate: cleanTo, limit: safeLimit },
    scannedOperations: opList.length,
    pendingOperationsCount: pendingOperationIds.length,
    pendingOperationIds,
    plannedActions,
    applied
  };
};
