/**
 * Módulo centralizado (única fuente de verdad para backend y frontend)
 * para la construcción, validación y análisis histórico de enlaces personalizados de DreamHost.
 *
 * REGLA INALTERABLE:
 * - aff_sub  = Identificador interno de WhatsApp (o el marcador informativo "asignar" si está pendiente).
 * - aff_sub2 = Código opaco de Aprende.Marketing (amref_<12 hex>). NUNCA se coloca en aff_sub.
 * - Parámetros fijos preservados: offer_id=8, aff_id=3330, source=AprendeMark, url_id=146.
 * - Prohibido incluir teléfonos, correos electrónicos ni información personal en los parámetros publicitarios.
 */

export const DREAMHOST_AFFILIATE_ORIGIN = 'https://click.dreamhost.com';
export const DREAMHOST_AFFILIATE_PATH = '/aff_c';

export const DREAMHOST_SOURCES = Object.freeze({
  ADMIN: 'AprendeMark',
  HOSTING_PAGE: 'paginahosting'
});

export const DREAMHOST_FIXED_PARAMS = Object.freeze({
  offer_id: '8',
  aff_id: '3330',
  source: DREAMHOST_SOURCES.ADMIN,
  url_id: '146'
});

export const DEFAULT_DREAMHOST_AFFILIATE_BASE_URL =
  'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=AprendeMark&url_id=146';

export const DEFAULT_DREAMHOST_HOSTING_GENERIC_URL =
  'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=3330&source=paginahosting&url_id=146';

export const DREAMHOST_WHATSAPP_PARAM = 'aff_sub';
export const DREAMHOST_OPAQUE_CODE_PARAM = 'aff_sub2';
export const DREAMHOST_WHATSAPP_PENDING_VALUE = 'asignar';

export const DREAMHOST_LINK_COMPATIBILITY_NOTE =
  'Estructura oficial: aff_sub=identificador externo de WhatsApp (o "asignar" si está pendiente) y aff_sub2=código opaco de Aprende.Marketing. Sin correos ni teléfonos en parámetros publicitarios. El panel administrativo utiliza source=AprendeMark y /hosting utiliza source=paginahosting (ambos comparten el mismo código opaco y url_id=146).';

export const OPAQUE_REFERRAL_REGEX = /^amref_[a-f0-9]{12}$/;
const CUSTOM_SAFE_REFERRAL_REGEX = /^[a-zA-Z0-9_-]{6,40}$/;
const WHATSAPP_ID_CHARSET_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const EMAIL_LIKE_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_LIKE_REGEX = /(?:\+\d|\b\d{7,}\b)/;

/**
 * Crea un error con código y estado HTTP consistente para consumidores backend y frontend.
 */
const makeValidationError = (message, code = 'VALIDATION_ERROR') => {
  const err = new Error(message);
  err.name = 'DreamhostLinkValidationError';
  err.code = code;
  err.statusCode = 400;
  return err;
};

/**
 * Detecta patrones que parecen números telefónicos (prefijo +, 7+ dígitos seguidos
 * o 7+ dígitos tras quitar separadores comunes).
 */
export const isPhoneLikeValue = (rawVal) => {
  if (typeof rawVal !== 'string') return false;
  const trimmed = rawVal.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('+') || PHONE_LIKE_REGEX.test(trimmed)) return true;
  const compact = trimmed.replace(/[\s._()-]/g, '');
  if (/\d{7,}/.test(compact)) return true;
  return false;
};

/**
 * Comprueba si una cadena tiene el formato oficial de código opaco generado por Aprende.Marketing.
 */
export const isSystemOpaqueReferralCode = (val) => {
  return typeof val === 'string' && OPAQUE_REFERRAL_REGEX.test(val.trim());
};

/**
 * Valida que el código opaco de Aprende.Marketing (aff_sub2) sea seguro, no contenga PII
 * y nunca sea el marcador reservado "asignar".
 */
export const validateOpaqueReferralCode = (rawCode) => {
  if (typeof rawCode !== 'string') {
    throw makeValidationError('El identificador opaco de referido es obligatorio.', 'INVALID_REFERRAL_CODE');
  }
  const clean = rawCode.trim();
  if (!clean) {
    throw makeValidationError('El identificador opaco de referido es obligatorio.', 'INVALID_REFERRAL_CODE');
  }
  if (clean.toLowerCase() === DREAMHOST_WHATSAPP_PENDING_VALUE) {
    throw makeValidationError(
      'El marcador informativo "asignar" no es válido como código opaco de referido.',
      'INVALID_REFERRAL_CODE'
    );
  }
  if (clean.includes('@') || EMAIL_LIKE_REGEX.test(clean)) {
    throw makeValidationError(
      'El identificador de referido no puede contener correos electrónicos.',
      'PII_NOT_ALLOWED_IN_REFERRAL'
    );
  }
  if (OPAQUE_REFERRAL_REGEX.test(clean)) {
    return clean;
  }
  if (isPhoneLikeValue(clean)) {
    throw makeValidationError(
      'El identificador de referido no puede contener números de teléfono.',
      'PII_NOT_ALLOWED_IN_REFERRAL'
    );
  }
  if (!CUSTOM_SAFE_REFERRAL_REGEX.test(clean)) {
    throw makeValidationError(
      'El identificador de referido debe ser un código opaco alfanumérico (6-40 caracteres, sin espacios ni símbolos especiales).',
      'INVALID_REFERRAL_CODE'
    );
  }
  return clean;
};

/**
 * Valida y sanitiza el identificador externo opcional de WhatsApp (aff_sub).
 * - Permite identificadores numéricos cortos o alfanuméricos internos (ej: "132", "wa_132").
 * - Rechaza correos electrónicos, números telefónicos, el marcador "asignar" y códigos opacos amref_*.
 */
export const sanitizeWhatsappExternalId = (rawVal) => {
  if (rawVal === undefined || rawVal === null) return null;
  const clean = String(rawVal).replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!clean) return null;

  if (clean.toLowerCase() === DREAMHOST_WHATSAPP_PENDING_VALUE) {
    throw makeValidationError(
      'El valor "asignar" está reservado como marcador informativo cuando aún no existe identificador de WhatsApp.',
      'RESERVED_WHATSAPP_PLACEHOLDER'
    );
  }
  if (clean.includes('@') || EMAIL_LIKE_REGEX.test(clean)) {
    throw makeValidationError(
      'El identificador externo de WhatsApp no puede contener correos electrónicos.',
      'PII_NOT_ALLOWED_IN_WHATSAPP_ID'
    );
  }
  if (isPhoneLikeValue(clean)) {
    throw makeValidationError(
      'El identificador externo de WhatsApp no puede ser un número de teléfono. Usa el identificador interno del contacto (ej: 132).',
      'PII_NOT_ALLOWED_IN_WHATSAPP_ID'
    );
  }
  if (/^amref_/i.test(clean)) {
    throw makeValidationError(
      'El código opaco de Aprende.Marketing corresponde a aff_sub2 y nunca puede colocarse en aff_sub.',
      'OPAQUE_CODE_NOT_ALLOWED_IN_AFF_SUB'
    );
  }
  if (clean.length > 64 || !WHATSAPP_ID_CHARSET_REGEX.test(clean)) {
    throw makeValidationError(
      'El identificador externo de WhatsApp debe tener entre 1 y 64 caracteres alfanuméricos válidos (sin espacios ni símbolos especiales).',
      'INVALID_WHATSAPP_ID'
    );
  }
  return clean;
};

/**
 * Sanitiza el parámetro `source` según el contexto de generación (ej: AprendeMark o paginahosting).
 */
export const sanitizeDreamhostSource = (rawSource) => {
  if (rawSource === undefined || rawSource === null) return null;
  const clean = String(rawSource).replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!clean) return null;
  if (!/^[a-zA-Z0-9_-]{2,40}$/.test(clean)) {
    throw makeValidationError('El parámetro source de DreamHost contiene caracteres no permitidos.', 'INVALID_SOURCE');
  }
  return clean;
};

/**
 * Resuelve de forma segura una URL base de DreamHost preservando offer_id, aff_id, source y url_id.
 * Si se indica `sourceOverride`, actualiza únicamente `source` según el contexto (admin vs /hosting).
 */
export const resolveSafeDreamhostBaseUrl = (configuredBaseUrl = null, sourceOverride = null) => {
  let sourceUrl = null;
  if (typeof configuredBaseUrl === 'string' && configuredBaseUrl.trim()) {
    try {
      const parsed = new URL(configuredBaseUrl.trim());
      if (parsed.protocol === 'https:' && parsed.hostname.endsWith('dreamhost.com')) {
        sourceUrl = parsed;
      }
    } catch {
      sourceUrl = null;
    }
  }

  const base = sourceUrl || new URL(DEFAULT_DREAMHOST_AFFILIATE_BASE_URL);
  const canonical = new URL(`${base.origin}${base.pathname}`);
  const safeSourceOverride = sanitizeDreamhostSource(sourceOverride);

  // Preservar en orden determinista offer_id, aff_id, source, url_id
  for (const [key, defaultVal] of Object.entries(DREAMHOST_FIXED_PARAMS)) {
    if (key === 'source' && safeSourceOverride) {
      canonical.searchParams.set(key, safeSourceOverride);
      continue;
    }
    const val = base.searchParams.get(key);
    canonical.searchParams.set(key, val && val.trim() ? val.trim() : defaultVal);
  }

  // Conservar otros parámetros no reservados que pudiera incluir la base configurada
  for (const [key, val] of base.searchParams.entries()) {
    if (
      Object.prototype.hasOwnProperty.call(DREAMHOST_FIXED_PARAMS, key) ||
      key === DREAMHOST_WHATSAPP_PARAM ||
      key === DREAMHOST_OPAQUE_CODE_PARAM
    ) {
      continue;
    }
    canonical.searchParams.set(key, val);
  }

  return canonical;
};

/**
 * Construye el enlace genérico seguro de DreamHost (sin identificadores de usuario ni PII)
 * para visitantes no autenticados o como fallback si falla la carga personalizada.
 */
export const buildDreamhostGenericAffiliateLink = ({
  source = DREAMHOST_SOURCES.HOSTING_PAGE,
  baseUrl = null
} = {}) => {
  const url = resolveSafeDreamhostBaseUrl(baseUrl, source);
  return url.toString();
};

/**
 * Construye el enlace oficial personalizado de DreamHost.
 *
 * Acepta un objeto `{ referralCode, whatsappExternalId, source, baseUrl }` o argumentos posicionales
 * `(referralCode, whatsappExternalId, baseUrl)`.
 *
 * Garantiza SIEMPRE:
 * - offer_id=8, aff_id=3330, source (AprendeMark o paginahosting según contexto), url_id=146.
 * - aff_sub  = whatsappExternalId sanitizado o "asignar" si no existe.
 * - aff_sub2 = referralCode opaco de Aprende.Marketing (NUNCA en aff_sub).
 */
export const buildDreamhostAffiliateLink = (input, positionalWhatsappId = null, positionalBaseUrl = null) => {
  const opts =
    input && typeof input === 'object'
      ? input
      : {
          referralCode: input,
          whatsappExternalId: positionalWhatsappId,
          source: null,
          baseUrl: positionalBaseUrl
        };

  const safeCode = validateOpaqueReferralCode(opts.referralCode);
  const safeWhatsappId = sanitizeWhatsappExternalId(opts.whatsappExternalId);
  const affSubValue = safeWhatsappId || DREAMHOST_WHATSAPP_PENDING_VALUE;

  const url = resolveSafeDreamhostBaseUrl(opts.baseUrl, opts.source ?? null);
  url.searchParams.set(DREAMHOST_WHATSAPP_PARAM, affSubValue);
  url.searchParams.set(DREAMHOST_OPAQUE_CODE_PARAM, safeCode);

  return url.toString();
};

/**
 * Analiza parámetros de seguimiento DreamHost (desde URL completa o desde `{ affSub, affSub2 }`)
 * diferenciando de forma estricta la estructura oficial v2 de los formatos históricos.
 *
 * Formatos reconocidos:
 * - 'v2_dual_param': aff_sub2 contiene el código opaco oficial; aff_sub contiene ID de WhatsApp o 'asignar'.
 * - 'legacy_opaque_in_aff_sub': sin aff_sub2, pero aff_sub contiene un código opaco amref_* de la implementación anterior.
 * - 'legacy_whatsapp_only': sin aff_sub2, y aff_sub contiene un identificador histórico de WhatsApp (ej: "132").
 * - 'placeholder_only': solo aparece aff_sub="asignar" sin aff_sub2 (no conciliable automáticamente).
 * - 'ambiguous': combinación contradictoria o con PII/formato no seguro; exige conciliación manual.
 * - 'unrecognized': sin identificadores utilizables; exige conciliación manual.
 */
export const parseDreamhostTrackingParams = (input) => {
  let rawAffSub = null;
  let rawAffSub2 = null;

  if (typeof input === 'string') {
    try {
      const parsed = new URL(input.trim());
      rawAffSub = parsed.searchParams.get(DREAMHOST_WHATSAPP_PARAM);
      rawAffSub2 = parsed.searchParams.get(DREAMHOST_OPAQUE_CODE_PARAM);
    } catch {
      return {
        format: 'unrecognized',
        opaqueCode: null,
        whatsappExternalId: null,
        whatsappPending: false,
        requiresManualReconciliation: true,
        reason: 'INVALID_URL'
      };
    }
  } else if (input && typeof input === 'object') {
    rawAffSub = input.affSub ?? input.aff_sub ?? null;
    rawAffSub2 = input.affSub2 ?? input.aff_sub2 ?? null;
  }

  const affSub = rawAffSub !== null && rawAffSub !== undefined ? String(rawAffSub).trim() : '';
  const affSub2 = rawAffSub2 !== null && rawAffSub2 !== undefined ? String(rawAffSub2).trim() : '';

  const affSubLower = affSub.toLowerCase();
  const affSubIsPlaceholder = affSubLower === DREAMHOST_WHATSAPP_PENDING_VALUE;
  const affSubIsOpaque = isSystemOpaqueReferralCode(affSub);
  const affSub2IsOpaque = isSystemOpaqueReferralCode(affSub2);

  // Caso 1: Existe aff_sub2 (estructura v2)
  if (affSub2) {
    if (!affSub2IsOpaque) {
      return {
        format: 'ambiguous',
        opaqueCode: null,
        whatsappExternalId: null,
        whatsappPending: false,
        requiresManualReconciliation: true,
        reason: 'INVALID_AFF_SUB2_FORMAT'
      };
    }

    // Si alguien puso también un código opaco en aff_sub, marcar como ambiguo (viola la regla v2)
    if (affSubIsOpaque) {
      return {
        format: 'ambiguous',
        opaqueCode: affSub2,
        whatsappExternalId: null,
        whatsappPending: false,
        requiresManualReconciliation: true,
        reason: 'OPAQUE_CODE_PRESENT_IN_BOTH_PARAMS'
      };
    }

    if (!affSub || affSubIsPlaceholder) {
      return {
        format: 'v2_dual_param',
        opaqueCode: affSub2,
        whatsappExternalId: null,
        whatsappPending: true,
        requiresManualReconciliation: false,
        reason: null
      };
    }

    // Validar que aff_sub sea un identificador de WhatsApp válido (no PII)
    try {
      const safeWa = sanitizeWhatsappExternalId(affSub);
      return {
        format: 'v2_dual_param',
        opaqueCode: affSub2,
        whatsappExternalId: safeWa,
        whatsappPending: false,
        requiresManualReconciliation: false,
        reason: null
      };
    } catch {
      return {
        format: 'ambiguous',
        opaqueCode: affSub2,
        whatsappExternalId: null,
        whatsappPending: false,
        requiresManualReconciliation: true,
        reason: 'INVALID_AFF_SUB_WITH_VALID_AFF_SUB2'
      };
    }
  }

  // Caso 2: Sin aff_sub2 -> analizar posibles formatos históricos en aff_sub
  if (!affSub) {
    return {
      format: 'unrecognized',
      opaqueCode: null,
      whatsappExternalId: null,
      whatsappPending: false,
      requiresManualReconciliation: true,
      reason: 'MISSING_TRACKING_PARAMS'
    };
  }

  if (affSubIsPlaceholder) {
    return {
      format: 'placeholder_only',
      opaqueCode: null,
      whatsappExternalId: null,
      whatsappPending: true,
      requiresManualReconciliation: true,
      reason: 'PLACEHOLDER_ASIGNAR_CANNOT_RECONCILE'
    };
  }

  if (affSubIsOpaque) {
    return {
      format: 'legacy_opaque_in_aff_sub',
      opaqueCode: affSub,
      whatsappExternalId: null,
      whatsappPending: false,
      requiresManualReconciliation: false,
      reason: null
    };
  }

  // Enlace histórico con identificador de WhatsApp en aff_sub (ej: "132")
  try {
    const safeWa = sanitizeWhatsappExternalId(affSub);
    return {
      format: 'legacy_whatsapp_only',
      opaqueCode: null,
      whatsappExternalId: safeWa,
      whatsappPending: false,
      requiresManualReconciliation: false,
      reason: null
    };
  } catch {
    // Ej: correo electrónico heredado de /hosting o teléfono -> requiere revisión manual
    return {
      format: 'ambiguous',
      opaqueCode: null,
      whatsappExternalId: null,
      whatsappPending: false,
      requiresManualReconciliation: true,
      reason: 'LEGACY_NON_STANDARD_AFF_SUB'
    };
  }
};
