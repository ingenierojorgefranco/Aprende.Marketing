import crypto from 'node:crypto';
import pool from './db.js';
import { getUserAttributionWithDiagnostic } from './attributionService.js';
import { getUserCommercialActivity } from './commercialActivityService.js';
import { syncDreamhostOperationAnalyticsEvents } from './hostingCommercialAttributionService.js';
import {
  DEFAULT_DREAMHOST_AFFILIATE_BASE_URL,
  DEFAULT_DREAMHOST_HOSTING_GENERIC_URL,
  DREAMHOST_SOURCES,
  DREAMHOST_FIXED_PARAMS,
  DREAMHOST_WHATSAPP_PARAM,
  DREAMHOST_OPAQUE_CODE_PARAM,
  DREAMHOST_WHATSAPP_PENDING_VALUE,
  DREAMHOST_LINK_COMPATIBILITY_NOTE,
  OPAQUE_REFERRAL_REGEX,
  validateOpaqueReferralCode as sharedValidateOpaqueReferralCode,
  sanitizeWhatsappExternalId as sharedSanitizeWhatsappExternalId,
  resolveSafeDreamhostBaseUrl,
  buildDreamhostGenericAffiliateLink,
  buildDreamhostAffiliateLink as sharedBuildDreamhostAffiliateLink,
  parseDreamhostTrackingParams
} from '../shared/dreamhostAffiliateLink.js';

/**
 * Fase 2 — Servicio de Seguimiento Comercial (WhatsApp y DreamHost).
 *
 * Principios de diseño:
 * 1. Relacionar cada operación de DreamHost con `users.id` y con el origen de adquisición (Fase 1A)
 *    y la activación PRO existente (Fase 1B) sin crear un CRM completo ni integrar APIs externas.
 * 2. Estructura oficial inalterable para nuevos enlaces DreamHost (centralizada en shared/dreamhostAffiliateLink.js):
 *    - offer_id=8, aff_id=3330, source=AprendeMark (admin) | paginahosting (/hosting), url_id=146
 *    - aff_sub  = Identificador interno de WhatsApp (o el marcador informativo "asignar" si falta)
 *    - aff_sub2 = Código opaco de Aprende.Marketing (`amref_<12 hex>`). NUNCA se coloca en aff_sub.
 *    Sin correos ni teléfonos en parámetros publicitarios.
 * 3. Conservar códigos rotados en `user_dreamhost_referral_codes` y compatibilidad histórica para conciliación
 *    (exigiendo revisión manual ante cualquier ambigüedad).
 * 4. Evitar transacciones duplicadas (`UNIQUE` en `external_transaction_id`) y prohibir contabilizar
 *    comisiones no verificadas o pendientes como ingresos cobrados.
 * 5. NUNCA activar ni modificar suscripciones PRO automáticamente al registrar o actualizar comisiones.
 */

export {
  DEFAULT_DREAMHOST_AFFILIATE_BASE_URL,
  DEFAULT_DREAMHOST_HOSTING_GENERIC_URL,
  DREAMHOST_SOURCES,
  DREAMHOST_FIXED_PARAMS,
  DREAMHOST_WHATSAPP_PARAM,
  DREAMHOST_OPAQUE_CODE_PARAM,
  DREAMHOST_WHATSAPP_PENDING_VALUE,
  DREAMHOST_LINK_COMPATIBILITY_NOTE,
  buildDreamhostGenericAffiliateLink,
  parseDreamhostTrackingParams
};

// Alias retrocompatible para consumidores existentes
export const DREAMHOST_AFFILIATE_SUB_PARAM = DREAMHOST_WHATSAPP_PARAM;

export const ALLOWED_CURRENCIES = new Set(['USD', 'EUR', 'COP', 'MXN', 'GBP']);

export const ALLOWED_VERIFICATION_STATUSES = new Set([
  'unverified',
  'verified',
  'rejected'
]);

export const ALLOWED_COMMISSION_STATUSES = new Set([
  'pending',
  'approved',
  'paid',
  'cancelled'
]);

export const VERIFICATION_STATUS_LABELS = {
  unverified: 'Pendiente de verificación',
  verified: 'Compra verificada',
  rejected: 'Compra rechazada / no válida'
};

export const COMMISSION_STATUS_LABELS = {
  pending: 'Pendiente',
  approved: 'Aprobada (pendiente de cobro)',
  paid: 'Pagada (cobrada)',
  cancelled: 'Cancelada'
};

export class CommercialTrackingError extends Error {
  constructor(message, statusCode = 400, code = 'VALIDATION_ERROR') {
    super(message);
    this.name = 'CommercialTrackingError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const wrapSharedValidation = (fn) => (...args) => {
  try {
    return fn(...args);
  } catch (err) {
    if (err instanceof CommercialTrackingError) throw err;
    throw new CommercialTrackingError(
      err?.message || 'Error de validación en seguimiento comercial.',
      err?.statusCode || 400,
      err?.code || 'VALIDATION_ERROR'
    );
  }
};

const normalizeUserId = (userId) => {
  const n = Number(userId);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
};

const toIsoOrNull = (val) => {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const toDateOnlyOrNull = (val) => {
  if (!val) return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const pad2 = (n) => String(n).padStart(2, '0');
    const isUtcMidnight =
      val.getUTCHours() === 0 &&
      val.getUTCMinutes() === 0 &&
      val.getUTCSeconds() === 0 &&
      val.getUTCMilliseconds() === 0;
    const isLocalMidnight =
      val.getHours() === 0 &&
      val.getMinutes() === 0 &&
      val.getSeconds() === 0 &&
      val.getMilliseconds() === 0;
    if (isLocalMidnight && !isUtcMidnight) {
      return `${val.getFullYear()}-${pad2(val.getMonth() + 1)}-${pad2(val.getDate())}`;
    }
    return `${val.getUTCFullYear()}-${pad2(val.getUTCMonth() + 1)}-${pad2(val.getUTCDate())}`;
  }
  const str = String(val).trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(str);
  if (match) {
    return match[1];
  }
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
};

const formatSqlDateTime = (val) => {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
};

const parseOptionalDate = (val, fieldLabel) => {
  if (val === undefined || val === null || (typeof val === 'string' && val.trim() === '')) return null;
  if (val instanceof Date) {
    const normalized = toDateOnlyOrNull(val);
    if (!normalized) {
      throw new CommercialTrackingError(`Fecha inválida en ${fieldLabel}.`, 400, 'INVALID_DATE');
    }
    return normalized;
  }
  const raw = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = new Date(`${raw}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime())) {
      throw new CommercialTrackingError(`Fecha inválida en ${fieldLabel}.`, 400, 'INVALID_DATE');
    }
    return raw;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    throw new CommercialTrackingError(`Fecha inválida en ${fieldLabel}.`, 400, 'INVALID_DATE');
  }
  return d.toISOString().slice(0, 10);
};

const parseOptionalDateTime = (val, fieldLabel) => {
  if (val === undefined || val === null || String(val).trim() === '') return null;
  const raw = String(val).trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) {
    throw new CommercialTrackingError(`Fecha inválida en ${fieldLabel}.`, 400, 'INVALID_DATETIME');
  }
  return formatSqlDateTime(d);
};

const parseOptionalMoney = (val, fieldLabel) => {
  if (val === undefined || val === null || String(val).trim() === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0 || num > 999999.99) {
    throw new CommercialTrackingError(
      `${fieldLabel} debe ser un importe numérico mayor o igual a 0.`,
      400,
      'INVALID_AMOUNT'
    );
  }
  return Math.round(num * 100) / 100;
};

const sanitizeShortText = (val, maxLen = 255) => {
  if (val === undefined || val === null) return null;
  const trimmed = String(val).replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
};

/**
 * Genera un identificador único y opaco de referido sin correos, teléfonos ni datos personales.
 */
export const generateOpaqueReferralCode = () => {
  for (let i = 0; i < 10; i++) {
    const hex = crypto.randomBytes(6).toString('hex');
    // Evitar secuencias largas de solo dígitos por claridad visual
    if (!/\d{7,}/.test(hex)) {
      return `amref_${hex}`;
    }
  }
  return `amref_${crypto.randomBytes(6).toString('hex')}`;
};

/**
 * Valida que un identificador de referido sea opaco y NO contenga correos ni teléfonos.
 */
export const validateOpaqueReferralCode = wrapSharedValidation(sharedValidateOpaqueReferralCode);

/**
 * Valida y sanitiza un identificador externo opcional de WhatsApp (aff_sub).
 */
export const sanitizeWhatsappExternalId = wrapSharedValidation(sharedSanitizeWhatsappExternalId);

/**
 * Valida y normaliza un identificador externo de transacción DreamHost.
 */
export const sanitizeExternalTransactionId = (rawVal) => {
  if (rawVal === undefined || rawVal === null) return null;
  const clean = String(rawVal).replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!clean) return null;
  if (clean.length > 120) {
    throw new CommercialTrackingError(
      'El identificador externo de transacción no puede superar los 120 caracteres.',
      400,
      'INVALID_TRANSACTION_ID'
    );
  }
  if (!/^[a-zA-Z0-9._:/#-]{2,120}$/.test(clean)) {
    throw new CommercialTrackingError(
      'El identificador externo de transacción contiene caracteres no permitidos.',
      400,
      'INVALID_TRANSACTION_ID'
    );
  }
  return clean;
};

/**
 * Obtiene la URL base oficial de afiliado DreamHost preservando offer_id, aff_id, source y url_id.
 */
export const getDreamhostAffiliateBaseUrl = () => {
  const configured = (process.env.DREAMHOST_AFFILIATE_BASE_URL || '').trim();
  return resolveSafeDreamhostBaseUrl(configured || null).toString();
};

/**
 * Construye el enlace oficial personalizado de afiliación de DreamHost usando el módulo centralizado:
 * - aff_sub  = identificador externo de WhatsApp (o "asignar" si no existe)
 * - aff_sub2 = código opaco de Aprende.Marketing (NUNCA en aff_sub)
 */
export const buildDreamhostAffiliateLink = wrapSharedValidation((input, positionalWhatsappId = null, positionalBaseUrl = null) => {
  const opts =
    input && typeof input === 'object'
      ? {
          ...input,
          baseUrl: input.baseUrl ?? getDreamhostAffiliateBaseUrl()
        }
      : {
          referralCode: input,
          whatsappExternalId: positionalWhatsappId,
          baseUrl: positionalBaseUrl ?? getDreamhostAffiliateBaseUrl()
        };
  return sharedBuildDreamhostAffiliateLink(opts);
});

/**
 * Aplica reglas estrictas de negocio para impedir que comisiones no verificadas se marquen
 * como aprobadas o pagadas (ingresos cobrados).
 */
export const validateOperationBusinessRules = ({
  purchaseVerificationStatus,
  commissionStatus,
  actualCommission,
  approvedAt,
  paidAt
}) => {
  if (!ALLOWED_VERIFICATION_STATUSES.has(purchaseVerificationStatus)) {
    throw new CommercialTrackingError(
      'Estado de verificación de compra inválido.',
      400,
      'INVALID_VERIFICATION_STATUS'
    );
  }
  if (!ALLOWED_COMMISSION_STATUSES.has(commissionStatus)) {
    throw new CommercialTrackingError(
      'Estado de comisión inválido.',
      400,
      'INVALID_COMMISSION_STATUS'
    );
  }

  if (commissionStatus === 'paid' && purchaseVerificationStatus !== 'verified') {
    throw new CommercialTrackingError(
      'No se puede marcar una comisión como pagada mientras la compra no esté verificada.',
      400,
      'UNVERIFIED_CANNOT_BE_PAID'
    );
  }

  if (commissionStatus === 'approved' && purchaseVerificationStatus !== 'verified') {
    throw new CommercialTrackingError(
      'No se puede aprobar una comisión mientras la compra no esté verificada.',
      400,
      'UNVERIFIED_CANNOT_BE_APPROVED'
    );
  }

  if (purchaseVerificationStatus === 'rejected' && ['approved', 'paid'].includes(commissionStatus)) {
    throw new CommercialTrackingError(
      'Una compra rechazada no puede tener comisión aprobada ni pagada.',
      400,
      'REJECTED_CANNOT_BE_PAID'
    );
  }

  if (commissionStatus === 'paid' && (actualCommission === null || actualCommission === undefined || actualCommission <= 0)) {
    throw new CommercialTrackingError(
      'Para marcar una comisión como pagada debes indicar la comisión real cobrada (> 0).',
      400,
      'PAID_REQUIRES_ACTUAL_COMMISSION'
    );
  }

  const nowSql = formatSqlDateTime(new Date());
  const resolvedApprovedAt =
    approvedAt || (['approved', 'paid'].includes(commissionStatus) ? nowSql : null);
  const resolvedPaidAt =
    paidAt || (commissionStatus === 'paid' ? nowSql : null);

  return {
    approvedAt: resolvedApprovedAt,
    paidAt: resolvedPaidAt
  };
};

/**
 * Calcula totales financieros separando estrictamente ingresos cobrados verificados
 * de comisiones aprobadas pendientes de cobro y estimaciones no verificadas.
 */
export const computeOperationsFinancialSummary = (operations = []) => {
  const byCurrency = {};
  const ensureCurrency = (curr) => {
    const code = curr || 'USD';
    if (!byCurrency[code]) {
      byCurrency[code] = {
        currency: code,
        collectedRevenue: 0,
        approvedPendingPayout: 0,
        pendingEstimated: 0,
        cancelledEstimated: 0
      };
    }
    return byCurrency[code];
  };

  const counts = {
    total: operations.length,
    verified: 0,
    unverified: 0,
    rejected: 0,
    pending: 0,
    approved: 0,
    paid: 0,
    cancelled: 0,
    proLinked: 0
  };

  for (const op of operations) {
    const bucket = ensureCurrency(op.currency);
    const est = Number(op.estimatedCommission ?? 0) || 0;
    const act = op.actualCommission !== null && op.actualCommission !== undefined
      ? Number(op.actualCommission) || 0
      : null;

    if (op.purchaseVerificationStatus === 'verified') counts.verified += 1;
    else if (op.purchaseVerificationStatus === 'rejected') counts.rejected += 1;
    else counts.unverified += 1;

    if (op.commissionStatus === 'paid') counts.paid += 1;
    else if (op.commissionStatus === 'approved') counts.approved += 1;
    else if (op.commissionStatus === 'cancelled') counts.cancelled += 1;
    else counts.pending += 1;

    if (op.proActivationLinked) counts.proLinked += 1;

    // Regla estricta: SOLO compras verificadas y en estado 'paid' con comisión real cuentan como ingreso cobrado.
    if (op.purchaseVerificationStatus === 'verified' && op.commissionStatus === 'paid') {
      bucket.collectedRevenue = Math.round((bucket.collectedRevenue + (act ?? 0)) * 100) / 100;
    } else if (op.purchaseVerificationStatus === 'verified' && op.commissionStatus === 'approved') {
      bucket.approvedPendingPayout = Math.round((bucket.approvedPendingPayout + (act ?? est)) * 100) / 100;
    } else if (op.commissionStatus === 'cancelled' || op.purchaseVerificationStatus === 'rejected') {
      bucket.cancelledEstimated = Math.round((bucket.cancelledEstimated + est) * 100) / 100;
    } else {
      bucket.pendingEstimated = Math.round((bucket.pendingEstimated + est) * 100) / 100;
    }
  }

  return {
    counts,
    byCurrency: Object.values(byCurrency),
    revenuePolicyNote:
      'Solo las operaciones con compra verificada y comisión en estado "Pagada" se contabilizan como ingresos cobrados. Las operaciones pendientes, no verificadas o aprobadas sin cobro no se suman como ingreso cobrado.'
  };
};

const formatOperationRow = (row) => ({
  id: Number(row.id),
  userId: String(row.user_id),
  referralCode: row.referral_code,
  reportedPurchaseDate: toDateOnlyOrNull(row.reported_purchase_date),
  externalTransactionId: row.external_transaction_id || null,
  estimatedCommission:
    row.estimated_commission !== null && row.estimated_commission !== undefined
      ? Number(row.estimated_commission)
      : null,
  actualCommission:
    row.actual_commission !== null && row.actual_commission !== undefined
      ? Number(row.actual_commission)
      : null,
  currency: row.currency || 'USD',
  purchaseVerificationStatus: row.purchase_verification_status || 'unverified',
  purchaseVerificationLabel:
    VERIFICATION_STATUS_LABELS[row.purchase_verification_status] ||
    VERIFICATION_STATUS_LABELS.unverified,
  commissionStatus: row.commission_status || 'pending',
  commissionStatusLabel:
    COMMISSION_STATUS_LABELS[row.commission_status] ||
    COMMISSION_STATUS_LABELS.pending,
  approvedAt: toIsoOrNull(row.approved_at),
  paidAt: toIsoOrNull(row.paid_at),
  proActivationLinked: row.pro_activation_linked === 1 || row.pro_activation_linked === true,
  proSubscriptionId:
    row.pro_subscription_id !== null && row.pro_subscription_id !== undefined
      ? Number(row.pro_subscription_id)
      : null,
  proActivationNote: row.pro_activation_note || null,
  notes: row.notes || null,
  isCountedAsCollectedRevenue:
    row.purchase_verification_status === 'verified' &&
    row.commission_status === 'paid' &&
    Number(row.actual_commission || 0) > 0,
  createdAt: toIsoOrNull(row.created_at),
  updatedAt: toIsoOrNull(row.updated_at)
});

const safeQueryRows = async (sql, params, fallback = [], label = 'query') => {
  try {
    const [rows] = await pool.query(sql, params);
    return Array.isArray(rows) ? rows : fallback;
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') {
      console.warn(`[CommercialTracking] Table missing during ${label}; returning fallback.`);
      return fallback;
    }
    throw err;
  }
};

const assertUserExists = async (userId) => {
  const uid = normalizeUserId(userId);
  if (!uid) {
    throw new CommercialTrackingError('ID de usuario inválido.', 400, 'INVALID_USER_ID');
  }
  const [rows] = await pool.query('SELECT id FROM users WHERE id = ? LIMIT 1', [uid]);
  if (!rows || rows.length === 0) {
    throw new CommercialTrackingError('Usuario no encontrado.', 404, 'USER_NOT_FOUND');
  }
  return uid;
};

const validateProSubscriptionOwnership = async (userId, proSubscriptionId) => {
  if (proSubscriptionId === undefined || proSubscriptionId === null || String(proSubscriptionId).trim() === '') {
    return null;
  }
  const subId = Number(proSubscriptionId);
  if (!Number.isInteger(subId) || subId <= 0) {
    throw new CommercialTrackingError(
      'ID de suscripción PRO inválido.',
      400,
      'INVALID_SUBSCRIPTION_ID'
    );
  }
  const [rows] = await pool.query(
    'SELECT id FROM user_subscriptions WHERE id = ? AND user_id = ? LIMIT 1',
    [subId, userId]
  );
  if (!rows || rows.length === 0) {
    throw new CommercialTrackingError(
      'La suscripción PRO indicada no pertenece a este usuario.',
      400,
      'SUBSCRIPTION_USER_MISMATCH'
    );
  }
  return subId;
};

/**
 * Obtiene la vista completa de "Seguimiento comercial" (Fase 2) para la ficha administrativa del usuario,
 * enlazando usuario + origen publicitario (Fase 1A) + activación PRO (Fase 1B) + WhatsApp + operaciones DreamHost.
 */
export const getUserCommercialTracking = async (userId) => {
  const uid = normalizeUserId(userId);
  if (!uid) return null;

  const [userRows] = await pool.query('SELECT id FROM users WHERE id = ? LIMIT 1', [uid]);
  if (!userRows || userRows.length === 0) return null;

  const [profileRows, historyRows, operationRows, subscriptionRows, attributionRes, commercialActivity] =
    await Promise.all([
      safeQueryRows(
        `SELECT user_id, whatsapp_external_id, whatsapp_linked_at,
                dreamhost_referral_code, dreamhost_referral_created_at,
                commercial_note, created_at, updated_at
         FROM user_commercial_profiles
         WHERE user_id = ?
         LIMIT 1`,
        [uid],
        [],
        'user_commercial_profiles'
      ),
      safeQueryRows(
        `SELECT referral_code, is_active, created_at, retired_at
         FROM user_dreamhost_referral_codes
         WHERE user_id = ?
         ORDER BY is_active DESC, created_at DESC, id DESC`,
        [uid],
        [],
        'user_dreamhost_referral_codes'
      ),
      safeQueryRows(
        `SELECT id, user_id, referral_code, reported_purchase_date, external_transaction_id,
                estimated_commission, actual_commission, currency,
                purchase_verification_status, commission_status,
                approved_at, paid_at,
                pro_activation_linked, pro_subscription_id, pro_activation_note,
                notes, created_at, updated_at
         FROM dreamhost_operations
         WHERE user_id = ?
         ORDER BY COALESCE(reported_purchase_date, DATE(created_at)) DESC, id DESC`,
        [uid],
        [],
        'dreamhost_operations'
      ),
      safeQueryRows(
        `SELECT id, plan_slug, plan_name, periodicity, status, start_date, created_at
         FROM user_subscriptions
         WHERE user_id = ?
         ORDER BY COALESCE(start_date, created_at) DESC`,
        [uid],
        [],
        'user_subscriptions'
      ),
      getUserAttributionWithDiagnostic(uid).catch(() => ({ attribution: null, diagnostic: null })),
      getUserCommercialActivity(uid).catch(() => null)
    ]);

  const profileRow = profileRows[0] || null;
  const whatsappExternalId = profileRow?.whatsapp_external_id || null;
  const referralCode = profileRow?.dreamhost_referral_code || null;
  const affiliateBaseUrl = getDreamhostAffiliateBaseUrl();
  const affiliateLink = referralCode
    ? buildDreamhostAffiliateLink({
        referralCode,
        whatsappExternalId,
        baseUrl: affiliateBaseUrl
      })
    : null;

  const previousReferralCodes = historyRows
    .filter((r) => r.referral_code && r.referral_code !== referralCode)
    .map((r) => r.referral_code);

  const operations = operationRows.map(formatOperationRow);
  const summary = computeOperationsFinancialSummary(operations);

  const attr = attributionRes?.attribution || null;
  const attributionSummary = attr
    ? {
        hasAttribution: true,
        acquisitionChannel: attr.acquisitionChannel,
        acquisitionChannelLabel: attr.acquisitionChannelLabel,
        lastPaidTouchChannel: attr.lastPaidTouchChannel || null,
        lastPaidTouchChannelLabel: attr.lastPaidTouchChannelLabel || null,
        campaign:
          attr.lastPaidTouch?.utm_campaign ||
          attr.firstTouch?.utm_campaign ||
          attr.lastTouch?.utm_campaign ||
          attr.lastPaidTouch?.campaign_id ||
          attr.firstTouch?.campaign_id ||
          null,
        adIdentifier:
          attr.lastPaidTouch?.ad_id ||
          attr.firstTouch?.ad_id ||
          attr.lastPaidTouch?.utm_content ||
          attr.firstTouch?.utm_content ||
          null,
        consentStatus: attr.consentStatus,
        revokedAt: attr.revokedAt || null
      }
    : {
        hasAttribution: false,
        acquisitionChannel: 'unknown',
        acquisitionChannelLabel: attributionRes?.diagnostic?.label || 'Sin atribución registrada',
        lastPaidTouchChannel: null,
        lastPaidTouchChannelLabel: null,
        campaign: null,
        adIdentifier: null,
        consentStatus: 'unknown',
        revokedAt: null
      };

  const proContext = {
    isActivePro: Boolean(commercialActivity?.proActivation?.isActivePro),
    activatedAt: commercialActivity?.proActivation?.activatedAt || null,
    source: commercialActivity?.proActivation?.source || null,
    sourceLabel: commercialActivity?.proActivation?.sourceLabel || null,
    planSlug: commercialActivity?.proActivation?.planSlug || null,
    autoActivationDisabledNote:
      'Registrar o actualizar una comisión DreamHost nunca activa ni modifica suscripciones PRO automáticamente.',
    subscriptions: subscriptionRows.map((s) => ({
      id: Number(s.id),
      planSlug: s.plan_slug,
      planName: s.plan_name || s.plan_slug,
      periodicity: s.periodicity || null,
      status: s.status || 'active',
      startDate: toIsoOrNull(s.start_date || s.created_at)
    }))
  };

  return {
    userId: String(uid),
    profile: {
      whatsappExternalId,
      whatsappLinkedAt: toIsoOrNull(profileRow?.whatsapp_linked_at),
      whatsappPendingAssignment: !whatsappExternalId,
      referralCode,
      referralCreatedAt: toIsoOrNull(profileRow?.dreamhost_referral_created_at),
      previousReferralCodes,
      affiliateLink,
      affiliateBaseUrl,
      affiliateSubParam: DREAMHOST_WHATSAPP_PARAM,
      affiliateOpaqueParam: DREAMHOST_OPAQUE_CODE_PARAM,
      affiliateWhatsappPlaceholder: DREAMHOST_WHATSAPP_PENDING_VALUE,
      affiliateCompatibilityNote: DREAMHOST_LINK_COMPATIBILITY_NOTE,
      commercialNote: profileRow?.commercial_note || null,
      updatedAt: toIsoOrNull(profileRow?.updated_at)
    },
    attributionSummary,
    proContext,
    summary,
    operations
  };
};

/**
 * Asocia o actualiza el identificador externo opcional de WhatsApp (y nota breve opcional) para users.id.
 */
export const updateUserWhatsappContact = async (userId, { whatsappExternalId, commercialNote } = {}) => {
  const uid = await assertUserExists(userId);
  const cleanWhatsappId = sanitizeWhatsappExternalId(whatsappExternalId);
  const cleanNote = commercialNote !== undefined ? sanitizeShortText(commercialNote, 255) : undefined;
  const linkedAt = cleanWhatsappId ? formatSqlDateTime(new Date()) : null;

  if (cleanWhatsappId) {
    const [dup] = await pool.query(
      'SELECT user_id FROM user_commercial_profiles WHERE whatsapp_external_id = ? AND user_id <> ? LIMIT 1',
      [cleanWhatsappId, uid]
    );
    if (dup && dup.length > 0) {
      throw new CommercialTrackingError(
        `Este identificador externo de WhatsApp ya está asociado al usuario #${dup[0].user_id}.`,
        409,
        'DUPLICATE_WHATSAPP_ID'
      );
    }
  }

  try {
    if (cleanNote !== undefined) {
      await pool.query(
        `INSERT INTO user_commercial_profiles (user_id, whatsapp_external_id, whatsapp_linked_at, commercial_note)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           whatsapp_external_id = VALUES(whatsapp_external_id),
           whatsapp_linked_at = IF(VALUES(whatsapp_external_id) IS NULL, NULL, COALESCE(whatsapp_linked_at, VALUES(whatsapp_linked_at))),
           commercial_note = VALUES(commercial_note),
           updated_at = NOW()`,
        [uid, cleanWhatsappId, linkedAt, cleanNote]
      );
    } else {
      await pool.query(
        `INSERT INTO user_commercial_profiles (user_id, whatsapp_external_id, whatsapp_linked_at)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE
           whatsapp_external_id = VALUES(whatsapp_external_id),
           whatsapp_linked_at = IF(VALUES(whatsapp_external_id) IS NULL, NULL, COALESCE(whatsapp_linked_at, VALUES(whatsapp_linked_at))),
           updated_at = NOW()`,
        [uid, cleanWhatsappId, linkedAt]
      );
    }
  } catch (err) {
    if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
      throw new CommercialTrackingError(
        'Este identificador externo de WhatsApp ya está asociado a otro usuario.',
        409,
        'DUPLICATE_WHATSAPP_ID'
      );
    }
    throw err;
  }

  return getUserCommercialTracking(uid);
};

const recordReferralCodeHistorySafe = async (uid, referralCode, { isActive = true, retiredAt = null } = {}) => {
  if (!referralCode) return;
  try {
    await pool.query(
      `INSERT INTO user_dreamhost_referral_codes (user_id, referral_code, is_active, retired_at)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         is_active = VALUES(is_active),
         retired_at = COALESCE(VALUES(retired_at), retired_at)`,
      [uid, referralCode, isActive ? 1 : 0, retiredAt]
    );
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') {
      console.warn('[CommercialTracking] user_dreamhost_referral_codes missing; skipping history sync.');
      return;
    }
    throw err;
  }
};

const retireActiveReferralCodesSafe = async (uid, retiredAt) => {
  try {
    await pool.query(
      `UPDATE user_dreamhost_referral_codes
       SET is_active = 0, retired_at = COALESCE(retired_at, ?)
       WHERE user_id = ? AND is_active = 1`,
      [retiredAt, uid]
    );
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') return;
    throw err;
  }
};

const isReferralCodeAlreadyUsedInHistory = async (candidate) => {
  try {
    const [rows] = await pool.query(
      'SELECT user_id FROM user_dreamhost_referral_codes WHERE referral_code = ? LIMIT 1',
      [candidate]
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') return false;
    throw err;
  }
};

/**
 * Genera (de forma idempotente y segura ante concurrencia, salvo `regenerate: true`) un código de referido
 * opaco único para el usuario y devuelve el enlace de afiliado DreamHost con:
 * - source   = contexto de generación (`AprendeMark` en admin o `paginahosting` en `/hosting`)
 * - aff_sub  = identificador externo de WhatsApp (o "asignar" si no existe)
 * - aff_sub2 = código opaco de Aprende.Marketing (NUNCA en aff_sub)
 *
 * Al rotar explícitamente (`regenerate: true`), conserva el código anterior en
 * `user_dreamhost_referral_codes` para poder conciliar compras provenientes de enlaces ya compartidos.
 */
export const ensureUserDreamhostReferralLink = async (
  userId,
  { regenerate = false, source = DREAMHOST_SOURCES.ADMIN } = {}
) => {
  const uid = await assertUserExists(userId);

  const [existingRows] = await pool.query(
    'SELECT dreamhost_referral_code, whatsapp_external_id FROM user_commercial_profiles WHERE user_id = ? LIMIT 1',
    [uid]
  );
  const existingCode = existingRows?.[0]?.dreamhost_referral_code || null;
  const whatsappExternalId = existingRows?.[0]?.whatsapp_external_id || null;

  if (existingCode && !regenerate) {
    // Asegurar que el código activo esté indexado en el historial de conciliación
    await recordReferralCodeHistorySafe(uid, existingCode, { isActive: true, retiredAt: null });
    return {
      referralCode: existingCode,
      whatsappExternalId,
      whatsappPendingAssignment: !whatsappExternalId,
      source,
      affiliateLink: buildDreamhostAffiliateLink({
        referralCode: existingCode,
        whatsappExternalId,
        source
      }),
      created: false,
      previousReferralCode: null
    };
  }

  const nowSql = formatSqlDateTime(new Date());

  // Si se rota un código existente, conservarlo retirado (is_active=0) para futuras conciliaciones
  if (existingCode && regenerate) {
    await recordReferralCodeHistorySafe(uid, existingCode, { isActive: false, retiredAt: nowSql });
    await retireActiveReferralCodesSafe(uid, nowSql);
  }

  // Reintentar hasta 5 veces en el caso remoto de colisión aleatoria (perfil activo o historial)
  let persistedCode = null;
  let persistedWhatsappId = whatsappExternalId;
  let wasCreated = false;

  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateOpaqueReferralCode();
    if (await isReferralCodeAlreadyUsedInHistory(candidate)) {
      continue;
    }
    try {
      if (regenerate) {
        await pool.query(
          `INSERT INTO user_commercial_profiles (user_id, dreamhost_referral_code, dreamhost_referral_created_at)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE
             dreamhost_referral_code = VALUES(dreamhost_referral_code),
             dreamhost_referral_created_at = VALUES(dreamhost_referral_created_at),
             updated_at = NOW()`,
          [uid, candidate, nowSql]
        );
        persistedCode = candidate;
        wasCreated = true;
      } else {
        // Idempotencia atómica ante peticiones concurrentes (ej: recargas o doble render en /hosting)
        await pool.query(
          `INSERT INTO user_commercial_profiles (user_id, dreamhost_referral_code, dreamhost_referral_created_at)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE
             dreamhost_referral_code = COALESCE(dreamhost_referral_code, VALUES(dreamhost_referral_code)),
             dreamhost_referral_created_at = COALESCE(dreamhost_referral_created_at, VALUES(dreamhost_referral_created_at)),
             updated_at = NOW()`,
          [uid, candidate, nowSql]
        );
        const [reloaded] = await pool.query(
          'SELECT dreamhost_referral_code, whatsapp_external_id FROM user_commercial_profiles WHERE user_id = ? LIMIT 1',
          [uid]
        );
        persistedCode = reloaded?.[0]?.dreamhost_referral_code || candidate;
        persistedWhatsappId = reloaded?.[0]?.whatsapp_external_id ?? whatsappExternalId;
        wasCreated = persistedCode === candidate;
      }

      await recordReferralCodeHistorySafe(uid, persistedCode, { isActive: true, retiredAt: null });
      break;
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
        continue;
      }
      throw err;
    }
  }

  if (!persistedCode) {
    throw new CommercialTrackingError(
      'No se pudo generar un código opaco único. Intenta de nuevo.',
      500,
      'REFERRAL_GENERATION_FAILED'
    );
  }

  return {
    referralCode: persistedCode,
    whatsappExternalId: persistedWhatsappId,
    whatsappPendingAssignment: !persistedWhatsappId,
    source,
    affiliateLink: buildDreamhostAffiliateLink({
      referralCode: persistedCode,
      whatsappExternalId: persistedWhatsappId,
      source
    }),
    created: wasCreated,
    previousReferralCode: regenerate ? existingCode : null
  };
};

/**
 * Obtiene o genera automáticamente (de forma idempotente) el enlace personalizado de DreamHost
 * para un usuario autenticado que visita `/hosting` (`source=paginahosting`).
 * No expone datos sensibles ni modifica suscripciones PRO.
 */
export const getAuthenticatedUserHostingDreamhostLink = async (userId) => {
  const result = await ensureUserDreamhostReferralLink(userId, {
    regenerate: false,
    source: DREAMHOST_SOURCES.HOSTING_PAGE
  });
  return {
    affiliateLink: result.affiliateLink,
    referralCode: result.referralCode,
    source: DREAMHOST_SOURCES.HOSTING_PAGE,
    whatsappPendingAssignment: result.whatsappPendingAssignment,
    created: result.created
  };
};

/**
 * Busca el `user_id` propietario de un código opaco consultando tanto el perfil activo
 * como el historial de códigos rotados (`user_dreamhost_referral_codes`).
 */
const findUsersByOpaqueCode = async (opaqueCode) => {
  if (!opaqueCode || !OPAQUE_REFERRAL_REGEX.test(opaqueCode)) return [];
  const [activeRows, historyRows] = await Promise.all([
    safeQueryRows(
      'SELECT user_id FROM user_commercial_profiles WHERE dreamhost_referral_code = ? LIMIT 5',
      [opaqueCode],
      [],
      'reconcile_active_opaque'
    ),
    safeQueryRows(
      'SELECT user_id, is_active FROM user_dreamhost_referral_codes WHERE referral_code = ? LIMIT 5',
      [opaqueCode],
      [],
      'reconcile_history_opaque'
    )
  ]);

  const map = new Map();
  for (const r of activeRows) {
    map.set(String(r.user_id), { userId: String(r.user_id), isRetiredCode: false });
  }
  for (const r of historyRows) {
    const key = String(r.user_id);
    if (!map.has(key)) {
      map.set(key, { userId: key, isRetiredCode: !(r.is_active === 1 || r.is_active === true) });
    }
  }
  return Array.from(map.values());
};

/**
 * Busca el `user_id` asociado a un identificador externo de WhatsApp.
 * Nunca acepta ni consulta el marcador informativo "asignar".
 */
const findUsersByWhatsappExternalId = async (whatsappExternalId) => {
  if (!whatsappExternalId) return [];
  if (String(whatsappExternalId).trim().toLowerCase() === DREAMHOST_WHATSAPP_PENDING_VALUE) {
    return [];
  }
  const rows = await safeQueryRows(
    'SELECT user_id FROM user_commercial_profiles WHERE whatsapp_external_id = ? LIMIT 5',
    [whatsappExternalId],
    [],
    'reconcile_whatsapp'
  );
  return rows.map((r) => String(r.user_id));
};

/**
 * Resuelve a qué usuario de Aprende.Marketing corresponde una operación de DreamHost
 * a partir de una URL o de los parámetros `aff_sub` y `aff_sub2`, respetando:
 * - Estructura oficial v2 (`aff_sub2` principal + `aff_sub` WhatsApp o `asignar`).
 * - Compatibilidad histórica con enlaces antiguos (solo WhatsApp en `aff_sub` o código opaco previo en `aff_sub`).
 * - Códigos opacos rotados conservados en `user_dreamhost_referral_codes`.
 * - Ante CUALQUIER ambigüedad o conflicto, exige conciliación manual en lugar de asignar a un usuario equivocado.
 */
export const resolveDreamhostUserForReconciliation = async (input) => {
  const parsed = parseDreamhostTrackingParams(input);

  if (parsed.requiresManualReconciliation) {
    return {
      status: 'manual_review_required',
      format: parsed.format,
      userId: null,
      matchedBy: null,
      isRetiredCode: false,
      requiresManualReconciliation: true,
      reason: parsed.reason,
      parsed
    };
  }

  // 1. Estructura oficial v2: aff_sub2 es el identificador principal
  if (parsed.format === 'v2_dual_param') {
    const [opaqueMatches, whatsappMatches] = await Promise.all([
      findUsersByOpaqueCode(parsed.opaqueCode),
      parsed.whatsappExternalId ? findUsersByWhatsappExternalId(parsed.whatsappExternalId) : Promise.resolve([])
    ]);

    if (opaqueMatches.length > 1) {
      return {
        status: 'ambiguous',
        format: parsed.format,
        userId: null,
        matchedBy: null,
        isRetiredCode: false,
        requiresManualReconciliation: true,
        reason: 'MULTIPLE_USERS_FOR_OPAQUE_CODE',
        candidates: opaqueMatches.map((m) => m.userId),
        parsed
      };
    }

    if (opaqueMatches.length === 0) {
      return {
        status: whatsappMatches.length > 0 ? 'ambiguous' : 'unmatched',
        format: parsed.format,
        userId: null,
        matchedBy: null,
        isRetiredCode: false,
        requiresManualReconciliation: true,
        reason: whatsappMatches.length > 0 ? 'UNKNOWN_AFF_SUB2_WITH_WHATSAPP_MATCH' : 'OPAQUE_CODE_NOT_FOUND',
        candidates: whatsappMatches,
        parsed
      };
    }

    const primary = opaqueMatches[0];

    // Verificar que aff_sub (si no es "asignar") no contradiga al propietario de aff_sub2
    const conflictingWhatsappUsers = whatsappMatches.filter((uid) => uid !== primary.userId);
    if (conflictingWhatsappUsers.length > 0) {
      return {
        status: 'ambiguous',
        format: parsed.format,
        userId: null,
        matchedBy: null,
        isRetiredCode: primary.isRetiredCode,
        requiresManualReconciliation: true,
        reason: 'CONFLICTING_AFF_SUB_AND_AFF_SUB2',
        candidates: Array.from(new Set([primary.userId, ...conflictingWhatsappUsers])),
        parsed
      };
    }

    return {
      status: 'matched',
      format: parsed.format,
      userId: primary.userId,
      matchedBy:
        whatsappMatches.includes(primary.userId)
          ? 'aff_sub2_and_aff_sub'
          : 'aff_sub2_primary',
      isRetiredCode: primary.isRetiredCode,
      requiresManualReconciliation: false,
      reason: null,
      parsed
    };
  }

  // 2. Compatibilidad histórica: código opaco en aff_sub (implementación previa de Fase 2)
  if (parsed.format === 'legacy_opaque_in_aff_sub') {
    const opaqueMatches = await findUsersByOpaqueCode(parsed.opaqueCode);
    if (opaqueMatches.length === 1) {
      return {
        status: 'matched',
        format: parsed.format,
        userId: opaqueMatches[0].userId,
        matchedBy: 'legacy_aff_sub_opaque',
        isRetiredCode: opaqueMatches[0].isRetiredCode,
        requiresManualReconciliation: false,
        reason: null,
        parsed
      };
    }
    return {
      status: opaqueMatches.length > 1 ? 'ambiguous' : 'unmatched',
      format: parsed.format,
      userId: null,
      matchedBy: null,
      isRetiredCode: false,
      requiresManualReconciliation: true,
      reason: opaqueMatches.length > 1 ? 'MULTIPLE_USERS_FOR_LEGACY_OPAQUE_CODE' : 'LEGACY_OPAQUE_CODE_NOT_FOUND',
      candidates: opaqueMatches.map((m) => m.userId),
      parsed
    };
  }

  // 3. Compatibilidad histórica: identificador de WhatsApp únicamente en aff_sub (ej: aff_sub=132)
  if (parsed.format === 'legacy_whatsapp_only') {
    const whatsappMatches = await findUsersByWhatsappExternalId(parsed.whatsappExternalId);
    if (whatsappMatches.length === 1) {
      return {
        status: 'matched',
        format: parsed.format,
        userId: whatsappMatches[0],
        matchedBy: 'legacy_aff_sub_whatsapp',
        isRetiredCode: false,
        requiresManualReconciliation: false,
        reason: null,
        parsed
      };
    }
    return {
      status: whatsappMatches.length > 1 ? 'ambiguous' : 'unmatched',
      format: parsed.format,
      userId: null,
      matchedBy: null,
      isRetiredCode: false,
      requiresManualReconciliation: true,
      reason: whatsappMatches.length > 1 ? 'MULTIPLE_USERS_FOR_WHATSAPP_ID' : 'LEGACY_WHATSAPP_ID_NOT_FOUND',
      candidates: whatsappMatches,
      parsed
    };
  }

  return {
    status: 'manual_review_required',
    format: parsed.format,
    userId: null,
    matchedBy: null,
    isRetiredCode: false,
    requiresManualReconciliation: true,
    reason: parsed.reason || 'UNSUPPORTED_FORMAT',
    parsed
  };
};

/**
 * Registra manualmente una nueva operación comercial de DreamHost vinculada a `users.id`.
 * NUNCA activa suscripciones automáticamente.
 */
export const createDreamhostOperation = async (userId, payload = {}, adminUserId = null) => {
  const uid = await assertUserExists(userId);
  const adminUid = normalizeUserId(adminUserId);

  let referralCode = payload.referralCode ? validateOpaqueReferralCode(payload.referralCode) : null;
  if (!referralCode) {
    const ensured = await ensureUserDreamhostReferralLink(uid, { regenerate: false });
    referralCode = ensured.referralCode;
  }

  const reportedPurchaseDate = parseOptionalDate(payload.reportedPurchaseDate, 'fecha de compra comunicada');
  const externalTransactionId = sanitizeExternalTransactionId(payload.externalTransactionId);
  const estimatedCommission = parseOptionalMoney(payload.estimatedCommission, 'Comisión estimada');
  const actualCommission = parseOptionalMoney(payload.actualCommission, 'Comisión real');

  const rawCurrency = String(payload.currency || 'USD').trim().toUpperCase();
  if (!ALLOWED_CURRENCIES.has(rawCurrency)) {
    throw new CommercialTrackingError(
      `Moneda no permitida. Valores válidos: ${Array.from(ALLOWED_CURRENCIES).join(', ')}.`,
      400,
      'INVALID_CURRENCY'
    );
  }

  const purchaseVerificationStatus = String(payload.purchaseVerificationStatus || 'unverified')
    .trim()
    .toLowerCase();
  const commissionStatus = String(payload.commissionStatus || 'pending')
    .trim()
    .toLowerCase();

  const parsedApprovedAt = parseOptionalDateTime(payload.approvedAt, 'fecha de aprobación');
  const parsedPaidAt = parseOptionalDateTime(payload.paidAt, 'fecha de cobro');

  const { approvedAt, paidAt } = validateOperationBusinessRules({
    purchaseVerificationStatus,
    commissionStatus,
    actualCommission,
    approvedAt: parsedApprovedAt,
    paidAt: parsedPaidAt
  });

  const proActivationLinked = Boolean(payload.proActivationLinked);
  const proSubscriptionId = proActivationLinked
    ? await validateProSubscriptionOwnership(uid, payload.proSubscriptionId)
    : null;
  const proActivationNote = proActivationLinked
    ? sanitizeShortText(payload.proActivationNote, 120)
    : null;
  const notes = sanitizeShortText(payload.notes, 255);

  // Evitar duplicación de transacción externa
  if (externalTransactionId) {
    const [dupTx] = await pool.query(
      'SELECT id, user_id FROM dreamhost_operations WHERE external_transaction_id = ? LIMIT 1',
      [externalTransactionId]
    );
    if (dupTx && dupTx.length > 0) {
      throw new CommercialTrackingError(
        `Ya existe una operación registrada con el identificador externo de transacción "${externalTransactionId}" (operación #${dupTx[0].id}, usuario #${dupTx[0].user_id}).`,
        409,
        'DUPLICATE_EXTERNAL_TRANSACTION'
      );
    }
  }

  let insertId;
  try {
    const [result] = await pool.query(
      `INSERT INTO dreamhost_operations (
        user_id, referral_code, reported_purchase_date, external_transaction_id,
        estimated_commission, actual_commission, currency,
        purchase_verification_status, commission_status,
        approved_at, paid_at,
        pro_activation_linked, pro_subscription_id, pro_activation_note,
        notes, created_by_admin_id, updated_by_admin_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        uid,
        referralCode,
        reportedPurchaseDate,
        externalTransactionId,
        estimatedCommission,
        actualCommission,
        rawCurrency,
        purchaseVerificationStatus,
        commissionStatus,
        approvedAt,
        paidAt,
        proActivationLinked ? 1 : 0,
        proSubscriptionId,
        proActivationNote,
        notes,
        adminUid,
        adminUid
      ]
    );
    insertId = result.insertId;
  } catch (err) {
    if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
      throw new CommercialTrackingError(
        `Ya existe una operación registrada con el identificador externo de transacción "${externalTransactionId}".`,
        409,
        'DUPLICATE_EXTERNAL_TRANSACTION'
      );
    }
    throw err;
  }

  const [createdRows] = await pool.query(
    'SELECT * FROM dreamhost_operations WHERE id = ? LIMIT 1',
    [insertId]
  );

  // Fase 2: Sincronización analítica comercial `/hosting` no bloqueante (nunca altera el flujo DreamHost)
  if (createdRows?.[0]) {
    try {
      await syncDreamhostOperationAnalyticsEvents(createdRows[0], {
        previousOperation: null,
        isCreation: true,
        dbPool: pool
      });
    } catch (syncErr) {
      console.warn(
        '[HostingAnalyticsPhase2] Sync no bloqueante falló en createDreamhostOperation:',
        syncErr?.code || 'SYNC_ERROR'
      );
    }
  }

  return {
    operation: createdRows?.[0] ? formatOperationRow(createdRows[0]) : null,
    tracking: await getUserCommercialTracking(uid)
  };
};

/**
 * Actualiza manualmente una operación comercial de DreamHost existente perteneciente al usuario.
 * NUNCA activa suscripciones automáticamente.
 */
export const updateDreamhostOperation = async (userId, operationId, payload = {}, adminUserId = null) => {
  const uid = await assertUserExists(userId);
  const opId = normalizeUserId(operationId);
  if (!opId) {
    throw new CommercialTrackingError('ID de operación inválido.', 400, 'INVALID_OPERATION_ID');
  }
  const adminUid = normalizeUserId(adminUserId);

  const [existingRows] = await pool.query(
    'SELECT * FROM dreamhost_operations WHERE id = ? AND user_id = ? LIMIT 1',
    [opId, uid]
  );
  if (!existingRows || existingRows.length === 0) {
    throw new CommercialTrackingError(
      'Operación DreamHost no encontrada para este usuario.',
      404,
      'OPERATION_NOT_FOUND'
    );
  }
  const current = existingRows[0];

  const referralCode =
    payload.referralCode !== undefined
      ? validateOpaqueReferralCode(payload.referralCode)
      : current.referral_code;

  const reportedPurchaseDate =
    payload.reportedPurchaseDate !== undefined
      ? parseOptionalDate(payload.reportedPurchaseDate, 'fecha de compra comunicada')
      : toDateOnlyOrNull(current.reported_purchase_date);

  const externalTransactionId =
    payload.externalTransactionId !== undefined
      ? sanitizeExternalTransactionId(payload.externalTransactionId)
      : current.external_transaction_id;

  const estimatedCommission =
    payload.estimatedCommission !== undefined
      ? parseOptionalMoney(payload.estimatedCommission, 'Comisión estimada')
      : (current.estimated_commission !== null ? Number(current.estimated_commission) : null);

  const actualCommission =
    payload.actualCommission !== undefined
      ? parseOptionalMoney(payload.actualCommission, 'Comisión real')
      : (current.actual_commission !== null ? Number(current.actual_commission) : null);

  const rawCurrency =
    payload.currency !== undefined
      ? String(payload.currency || 'USD').trim().toUpperCase()
      : (current.currency || 'USD');
  if (!ALLOWED_CURRENCIES.has(rawCurrency)) {
    throw new CommercialTrackingError(
      `Moneda no permitida. Valores válidos: ${Array.from(ALLOWED_CURRENCIES).join(', ')}.`,
      400,
      'INVALID_CURRENCY'
    );
  }

  const purchaseVerificationStatus =
    payload.purchaseVerificationStatus !== undefined
      ? String(payload.purchaseVerificationStatus).trim().toLowerCase()
      : current.purchase_verification_status;

  const commissionStatus =
    payload.commissionStatus !== undefined
      ? String(payload.commissionStatus).trim().toLowerCase()
      : current.commission_status;

  const parsedApprovedAt =
    payload.approvedAt !== undefined
      ? parseOptionalDateTime(payload.approvedAt, 'fecha de aprobación')
      : formatSqlDateTime(current.approved_at);

  const parsedPaidAt =
    payload.paidAt !== undefined
      ? parseOptionalDateTime(payload.paidAt, 'fecha de cobro')
      : formatSqlDateTime(current.paid_at);

  const { approvedAt, paidAt } = validateOperationBusinessRules({
    purchaseVerificationStatus,
    commissionStatus,
    actualCommission,
    approvedAt: parsedApprovedAt,
    paidAt: parsedPaidAt
  });

  const proActivationLinked =
    payload.proActivationLinked !== undefined
      ? Boolean(payload.proActivationLinked)
      : (current.pro_activation_linked === 1 || current.pro_activation_linked === true);

  let proSubscriptionId = null;
  let proActivationNote = null;
  if (proActivationLinked) {
    proSubscriptionId =
      payload.proSubscriptionId !== undefined
        ? await validateProSubscriptionOwnership(uid, payload.proSubscriptionId)
        : (current.pro_subscription_id || null);
    proActivationNote =
      payload.proActivationNote !== undefined
        ? sanitizeShortText(payload.proActivationNote, 120)
        : (current.pro_activation_note || null);
  }

  const notes =
    payload.notes !== undefined
      ? sanitizeShortText(payload.notes, 255)
      : (current.notes || null);

  if (externalTransactionId && externalTransactionId !== current.external_transaction_id) {
    const [dupTx] = await pool.query(
      'SELECT id, user_id FROM dreamhost_operations WHERE external_transaction_id = ? AND id <> ? LIMIT 1',
      [externalTransactionId, opId]
    );
    if (dupTx && dupTx.length > 0) {
      throw new CommercialTrackingError(
        `Ya existe una operación registrada con el identificador externo de transacción "${externalTransactionId}" (operación #${dupTx[0].id}).`,
        409,
        'DUPLICATE_EXTERNAL_TRANSACTION'
      );
    }
  }

  try {
    await pool.query(
      `UPDATE dreamhost_operations
       SET referral_code = ?,
           reported_purchase_date = ?,
           external_transaction_id = ?,
           estimated_commission = ?,
           actual_commission = ?,
           currency = ?,
           purchase_verification_status = ?,
           commission_status = ?,
           approved_at = ?,
           paid_at = ?,
           pro_activation_linked = ?,
           pro_subscription_id = ?,
           pro_activation_note = ?,
           notes = ?,
           updated_by_admin_id = ?,
           updated_at = NOW()
       WHERE id = ? AND user_id = ?`,
      [
        referralCode,
        reportedPurchaseDate,
        externalTransactionId,
        estimatedCommission,
        actualCommission,
        rawCurrency,
        purchaseVerificationStatus,
        commissionStatus,
        approvedAt,
        paidAt,
        proActivationLinked ? 1 : 0,
        proSubscriptionId,
        proActivationNote,
        notes,
        adminUid,
        opId,
        uid
      ]
    );
  } catch (err) {
    if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
      throw new CommercialTrackingError(
        `Ya existe una operación registrada con el identificador externo de transacción "${externalTransactionId}".`,
        409,
        'DUPLICATE_EXTERNAL_TRANSACTION'
      );
    }
    throw err;
  }

  const [updatedRows] = await pool.query(
    'SELECT * FROM dreamhost_operations WHERE id = ? LIMIT 1',
    [opId]
  );

  // Fase 2: Sincronización analítica comercial `/hosting` no bloqueante (nunca altera el flujo DreamHost)
  if (updatedRows?.[0]) {
    try {
      await syncDreamhostOperationAnalyticsEvents(updatedRows[0], {
        previousOperation: current,
        dbPool: pool
      });
    } catch (syncErr) {
      console.warn(
        '[HostingAnalyticsPhase2] Sync no bloqueante falló en updateDreamhostOperation:',
        syncErr?.code || 'SYNC_ERROR'
      );
    }
  }

  return {
    operation: updatedRows?.[0] ? formatOperationRow(updatedRows[0]) : null,
    tracking: await getUserCommercialTracking(uid)
  };
};
