import crypto from 'node:crypto';
import pool from './db.js';
import {
  CHANNEL_CODES,
  isPaidChannel,
  normalizeConsentStatus,
  sanitizeParamValue,
  sanitizeReferrerDomain,
  classifyChannel,
  toMySqlDateTime
} from './attributionService.js';

/**
 * Fase 1 (Endurecida) — Servicio de Ingesta Segura, Vinculación de Sesiones,
 * Consentimiento, Retención y Primitivas Autoritativas para `/hosting` (y `/oferta`).
 *
 * Garantías reforzadas tras auditoría de Bloque A:
 * 1. Sin `INSERT IGNORE`: usa `INSERT INTO` estricto dentro de transacción, capturando
 *    únicamente `ER_DUP_ENTRY` (1062) para deduplicación idempotente. Errores de integridad
 *    referencial (FK), truncamiento o tipos inválidos nunca se ocultan y disparan ROLLBACK.
 * 2. Transacciones reales + bloqueo de fila (`SELECT ... FOR UPDATE`) en ingesta, stitching
 *    y revocación de consentimiento: garantiza consistencia atómica entre eventos insertados
 *    y contadores materializados, e impide que una revocación concurrente permita inserciones
 *    posteriores al bloqueo.
 * 3. Revocación de analítica limpia por completo el vínculo con el usuario: elimina eventos
 *    comportamentales frontend (`DELETE WHERE user_id = ? AND event_source = 'frontend'`),
 *    desvincula `user_id = NULL` y borra datos seudonimizados en la sesión conservando solo
 *    un registro mínimo de bloqueo (`consent_revoked_at`) para rechazar reintentos tardíos.
 *    Los registros comerciales autoritativos (`event_source = 'backend'`) jamás se tocan.
 * 4. Cierre de sesión (`closeHostingVisitSessionsForUser`) marca `session_closed_at` y bloquea
 *    cualquier registro posterior bajo la identidad anterior. El fallback `sendBeacon` sin JWT
 *    sobre sesiones ya vinculadas solo acepta eventos de salida (`hosting_outbound_click`,
 *    `hosting_whatsapp_click`) mientras la sesión siga abierta y con consentimiento vigente.
 * 5. Validación de entropía criptográfica mínima en `sessionSecret` (>= 32 chars, >= 12
 *    caracteres únicos, entropía de Shannon >= 3.0 bits/char) + generador CSPRNG exportado.
 * 6. La purga por retención protege sesiones referenciadas por eventos `event_source = 'backend'`
 *    (solo limpia identificadores frontend si expiró sin eliminar la fila ni invalidar la FK).
 */

export const MAX_EVENTS_PER_BATCH = 15;
export const MAX_INGEST_PAYLOAD_BYTES = 16 * 1024;
export const MAX_STITCH_PAYLOAD_BYTES = 2 * 1024;

export const CLIENT_FUTURE_SKEW_MAX_MS = 5 * 60 * 1000;
export const CLIENT_PAST_SKEW_MAX_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_RETENTION_DAYS = 365;
export const DEFAULT_ANONYMOUS_RETENTION_DAYS = 180;
export const MIN_RETENTION_DAYS = 30;
export const MAX_RETENTION_DAYS = 1095;
export const MAX_ANONYMOUS_RETENTION_DAYS = 365;

export const MIN_SESSION_SECRET_UNIQUE_CHARS = 12;
export const MIN_SESSION_SECRET_SHANNON_BITS = 3.0;

export const FRONTEND_HOSTING_EVENTS = Object.freeze([
  'hosting_page_view',
  'hosting_video_start',
  'hosting_video_progress',
  'hosting_video_complete',
  'hosting_section_view',
  'hosting_cta_click',
  'hosting_whatsapp_click',
  'hosting_faq_open',
  'hosting_outbound_click'
]);

export const SENDBEACON_BOUND_EXIT_EVENTS = new Set([
  'hosting_outbound_click',
  'hosting_whatsapp_click'
]);

export const BACKEND_AUTHORITATIVE_EVENTS = Object.freeze([
  'dreamhost_purchase_confirmed',
  'hosting_pro_activated'
]);

export const FRONTEND_EVENT_SET = new Set(FRONTEND_HOSTING_EVENTS);
export const BACKEND_EVENT_SET = new Set(BACKEND_AUTHORITATIVE_EVENTS);
export const ALL_HOSTING_EVENT_SET = new Set([
  ...FRONTEND_HOSTING_EVENTS,
  ...BACKEND_AUTHORITATIVE_EVENTS
]);

export const ALLOWED_PAGE_PATHS = new Set(['/hosting', '/oferta']);
export const ALLOWED_VIEWPORT_BUCKETS = new Set(['xs', 'sm', 'md', 'lg', 'xl']);
export const ALLOWED_ENTRY_SOURCES = new Set([
  'upgrade_modal',
  'dashboard_banner',
  'external',
  'direct',
  'internal_nav',
  'unknown'
]);
export const ALLOWED_VIDEO_PLACEMENTS = new Set([
  'hero_main_video',
  'purchase_guide_modal_video'
]);
export const ALLOWED_VIDEO_MILESTONES = new Set([25, 50, 75]);
export const ALLOWED_SECTION_KEYS = new Set([
  'hero',
  'countdown',
  'pro_tools',
  'benefits',
  'what_you_get',
  'comparison',
  'methodology',
  'how_it_works',
  'reviews',
  'faq',
  'final_cta'
]);
export const ALLOWED_CTA_TYPES = new Set(['dreamhost', 'modal', 'anchor', 'internal']);
export const ALLOWED_LINK_MODES = new Set(['personalized', 'generic', 'internal']);
export const ALLOWED_WHATSAPP_INTENTS = new Set(['doubts', 'activation']);
export const ALLOWED_OUTBOUND_DOMAINS = new Set([
  'click.dreamhost.com',
  'www.dreamhost.com',
  'dreamhost.com'
]);
export const ALLOWED_OUTBOUND_DEST_TYPES = new Set(['dreamhost_affiliate']);
export const ALLOWED_OUTBOUND_SOURCE_PARAMS = new Set(['paginahosting']);

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_ANY_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_TOKEN_GLOBAL_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const SESSION_SECRET_REGEX = /^[A-Za-z0-9_-]{32,128}$/;
const SAFE_CODE_REGEX = /^[a-z0-9][a-z0-9_.:-]{0,63}$/i;
const SAFE_ELEMENT_KEY_REGEX = /^[a-z0-9][a-z0-9_.:/-]{0,79}$/i;
const SAFE_EVENT_UID_REGEX = /^[a-zA-Z0-9_.:-]{8,100}$/;
const SAFE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{6,32}$/;
const EMAIL_LIKE_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const URL_OR_QUERY_REGEX = /(https?:\/\/|www\.|\?[a-z0-9_-]+=|javascript:|data:)/i;
const PHONE_LIKE_REGEX = /(\+\d{7,15}|(?:^|[^0-9])\d{9,15}(?:$|[^0-9]))/;

export const FORBIDDEN_CLIENT_KEYS = new Set([
  'user_id',
  'userid',
  'referral_code',
  'referralcode',
  'dreamhost_operation_id',
  'dreamhostoperationid',
  'pro_subscription_id',
  'prosubscriptionid',
  'event_source',
  'eventsource',
  'event_status',
  'eventstatus',
  'reported_purchase_date',
  'reportedpurchasedate',
  'purchase_verified_at',
  'purchaseverifiedat',
  'pro_activated_at',
  'proactivatedat',
  'received_at',
  'receivedat',
  'email',
  'user_email',
  'useremail',
  'phone',
  'telephone',
  'whatsapp_external_id',
  'whatsappexternalid',
  'aff_sub',
  'aff_sub2',
  'full_name',
  'fullname',
  'name',
  'ip',
  'ip_address',
  'ipaddress',
  'authorization',
  'token',
  'jwt',
  'password'
]);

const ALLOWED_ROOT_KEYS = new Set([
  'visitSessionId',
  'sessionSecret',
  'visitorId',
  'pagePath',
  'entrySource',
  'landingVersion',
  'experimentKey',
  'variantKey',
  'viewportBucket',
  'consent',
  'attribution',
  'events'
]);

const ALLOWED_EVENT_KEYS = new Set([
  'eventUid',
  'eventName',
  'occurredAt',
  'elementKey',
  'numericValue',
  'metadata'
]);

const ALLOWED_CONSENT_KEYS = new Set([
  'status',
  'analytics',
  'marketing',
  'policyVersion'
]);

const ALLOWED_ATTRIBUTION_KEYS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'utm_id',
  'campaign_id',
  'adgroup_id',
  'ad_id',
  'gclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'referrer_domain',
  'referrerDomain'
]);

export class HostingAnalyticsError extends Error {
  constructor(message, statusCode = 400, code = 'HOSTING_ANALYTICS_INVALID_INPUT') {
    super(message);
    this.name = 'HostingAnalyticsError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const MAX_DEADLOCK_RETRIES = 5;
export const DEADLOCK_BASE_DELAY_MS = 15;

export const isDuplicateKeyError = (err) =>
  Boolean(err && (err.code === 'ER_DUP_ENTRY' || err.errno === 1062));

export const isRetryableLockError = (err) =>
  Boolean(
    err &&
      (err.code === 'ER_LOCK_DEADLOCK' ||
        err.errno === 1213 ||
        err.code === 'ER_LOCK_WAIT_TIMEOUT' ||
        err.errno === 1205)
  );

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Ejecuta una unidad de trabajo dentro de una transacción real cuando el pool soporta
 * `getConnection()` (mysql2 / pool transaccional), garantizando ROLLBACK automático ante fallos
 * y reintentos acotados con espera incremental ante interbloqueos recuperables de MySQL
 * (`ER_LOCK_DEADLOCK` / 1213, `ER_LOCK_WAIT_TIMEOUT` / 1205).
 */
export const withAnalyticsTransaction = async (
  dbPool,
  work,
  { maxRetries = MAX_DEADLOCK_RETRIES, baseDelayMs = DEADLOCK_BASE_DELAY_MS } = {}
) => {
  const safeMaxRetries = Number.isInteger(maxRetries) && maxRetries >= 0 ? maxRetries : MAX_DEADLOCK_RETRIES;
  const safeBaseDelay = Number.isFinite(baseDelayMs) && baseDelayMs >= 0 ? baseDelayMs : DEADLOCK_BASE_DELAY_MS;

  for (let attempt = 0; attempt <= safeMaxRetries; attempt += 1) {
    if (typeof dbPool?.getConnection === 'function') {
      const conn = await dbPool.getConnection();
      try {
        await conn.beginTransaction();
        const result = await work(conn);
        await conn.commit();
        return result;
      } catch (err) {
        try {
          await conn.rollback();
        } catch {
          // Ignorar fallo secundario en rollback para preservar el error original
        }
        if (isRetryableLockError(err) && attempt < safeMaxRetries) {
          const jitter = Math.floor(Math.random() * Math.max(1, safeBaseDelay));
          const delay = safeBaseDelay * (attempt + 1) + jitter;
          await sleepMs(delay);
          continue;
        }
        throw err;
      } finally {
        if (typeof conn.release === 'function') {
          conn.release();
        }
      }
    } else {
      try {
        return await work(dbPool);
      } catch (err) {
        if (isRetryableLockError(err) && attempt < safeMaxRetries) {
          const jitter = Math.floor(Math.random() * Math.max(1, safeBaseDelay));
          const delay = safeBaseDelay * (attempt + 1) + jitter;
          await sleepMs(delay);
          continue;
        }
        throw err;
      }
    }
  }
};

/**
 * Genera un `sessionSecret` criptográficamente seguro de 256 bits (43 caracteres base64url).
 */
export const generateCryptographicSessionSecret = () => {
  return crypto.randomBytes(32).toString('base64url');
};

export const computeShannonEntropyBitsPerChar = (value) => {
  if (typeof value !== 'string' || value.length === 0) return 0;
  const counts = new Map();
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  let entropy = 0;
  const len = value.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
};

export const hashSessionSecret = (secret) => {
  return crypto.createHash('sha256').update(String(secret), 'utf8').digest('hex');
};

export const verifySessionProofHash = (providedSecret, storedHash) => {
  if (typeof providedSecret !== 'string' || typeof storedHash !== 'string') return false;
  if (!/^[a-f0-9]{64}$/i.test(storedHash)) return false;
  const providedBuf = Buffer.from(hashSessionSecret(providedSecret), 'hex');
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (providedBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, storedBuf);
};

const isPlainObject = (val) => Boolean(val && typeof val === 'object' && !Array.isArray(val));

const assertNoForbiddenKeys = (obj, pathLabel = 'payload') => {
  if (!isPlainObject(obj)) return;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_CLIENT_KEYS.has(key.toLowerCase())) {
      throw new HostingAnalyticsError(
        `El campo "${key}" en ${pathLabel} no está permitido desde el cliente.`,
        400,
        'HOSTING_ANALYTICS_FORBIDDEN_FIELD'
      );
    }
  }
};

const assertAllowedKeysOnly = (obj, allowedSet, pathLabel = 'payload') => {
  if (!isPlainObject(obj)) return;
  assertNoForbiddenKeys(obj, pathLabel);
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw new HostingAnalyticsError(
        `Campo no permitido "${key}" en ${pathLabel}.`,
        400,
        'HOSTING_ANALYTICS_UNKNOWN_FIELD'
      );
    }
  }
};

const assertSafeStringNoPiiOrUrl = (val, fieldName) => {
  if (typeof val !== 'string') return;
  if (EMAIL_LIKE_REGEX.test(val) || URL_OR_QUERY_REGEX.test(val)) {
    throw new HostingAnalyticsError(
      `El valor de "${fieldName}" contiene patrones prohibidos (URL completa o dato personal).`,
      400,
      'HOSTING_ANALYTICS_PROHIBITED_VALUE'
    );
  }
  // Retirar tokens UUID válidos antes de evaluar heurística de teléfonos para evitar
  // falsos positivos cuando el segmento final de un UUID tiene 9-12 dígitos decimales.
  const withoutValidUuids = val.replace(UUID_TOKEN_GLOBAL_REGEX, '');
  if (PHONE_LIKE_REGEX.test(withoutValidUuids)) {
    throw new HostingAnalyticsError(
      `El valor de "${fieldName}" contiene patrones prohibidos (URL completa o dato personal).`,
      400,
      'HOSTING_ANALYTICS_PROHIBITED_VALUE'
    );
  }
};

export const parseEventUid = (val) => {
  if (val === undefined || val === null || val === '') {
    throw new HostingAnalyticsError('El campo "eventUid" es obligatorio.', 400, 'HOSTING_ANALYTICS_MISSING_FIELD');
  }
  if (typeof val !== 'string') {
    throw new HostingAnalyticsError('El campo "eventUid" debe ser texto.', 400, 'HOSTING_ANALYTICS_INVALID_STRING');
  }
  const trimmed = val.trim();
  if (UUID_ANY_REGEX.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  assertSafeStringNoPiiOrUrl(trimmed, 'eventUid');
  if (trimmed.length > 100 || !SAFE_EVENT_UID_REGEX.test(trimmed)) {
    throw new HostingAnalyticsError(
      'El campo "eventUid" no cumple el formato de identificador permitido.',
      400,
      'HOSTING_ANALYTICS_INVALID_CODE'
    );
  }
  return trimmed;
};

const parseUuidV4 = (val, fieldName, { required = true } = {}) => {
  if (val === undefined || val === null || val === '') {
    if (!required) return null;
    throw new HostingAnalyticsError(`El campo "${fieldName}" es obligatorio.`, 400, 'HOSTING_ANALYTICS_MISSING_FIELD');
  }
  if (typeof val !== 'string' || !UUID_V4_REGEX.test(val.trim())) {
    throw new HostingAnalyticsError(
      `El campo "${fieldName}" debe ser un UUID v4 válido.`,
      400,
      'HOSTING_ANALYTICS_INVALID_UUID'
    );
  }
  return val.trim().toLowerCase();
};

export const parseSessionSecret = (val) => {
  if (typeof val !== 'string' || !SESSION_SECRET_REGEX.test(val.trim())) {
    throw new HostingAnalyticsError(
      'El campo "sessionSecret" es obligatorio y debe ser un token opaco de al menos 32 caracteres.',
      400,
      'HOSTING_ANALYTICS_INVALID_SESSION_SECRET'
    );
  }
  const trimmed = val.trim();
  const uniqueChars = new Set(trimmed).size;
  const entropy = computeShannonEntropyBitsPerChar(trimmed);
  if (uniqueChars < MIN_SESSION_SECRET_UNIQUE_CHARS || entropy < MIN_SESSION_SECRET_SHANNON_BITS) {
    throw new HostingAnalyticsError(
      'El campo "sessionSecret" no tiene entropía criptográfica suficiente.',
      400,
      'HOSTING_ANALYTICS_WEAK_SESSION_SECRET'
    );
  }
  return trimmed;
};

const parseBoundedInt = (val, fieldName, { min = 0, max = 1000000, required = false } = {}) => {
  if (val === undefined || val === null) {
    if (required) {
      throw new HostingAnalyticsError(`El campo "${fieldName}" es obligatorio.`, 400, 'HOSTING_ANALYTICS_MISSING_FIELD');
    }
    return null;
  }
  const n = Number(val);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HostingAnalyticsError(
      `El campo "${fieldName}" debe ser un entero entre ${min} y ${max}.`,
      400,
      'HOSTING_ANALYTICS_INVALID_NUMBER'
    );
  }
  return n;
};

const parseSafeCode = (val, fieldName, { maxLen = 64, required = false, fallback = null, regex = SAFE_CODE_REGEX } = {}) => {
  if (val === undefined || val === null || val === '') {
    if (required) {
      throw new HostingAnalyticsError(`El campo "${fieldName}" es obligatorio.`, 400, 'HOSTING_ANALYTICS_MISSING_FIELD');
    }
    return fallback;
  }
  if (typeof val !== 'string') {
    throw new HostingAnalyticsError(`El campo "${fieldName}" debe ser texto.`, 400, 'HOSTING_ANALYTICS_INVALID_STRING');
  }
  const trimmed = val.trim();
  assertSafeStringNoPiiOrUrl(trimmed, fieldName);
  if (trimmed.length > maxLen || !regex.test(trimmed)) {
    throw new HostingAnalyticsError(
      `El campo "${fieldName}" no cumple el formato de identificador permitido.`,
      400,
      'HOSTING_ANALYTICS_INVALID_CODE'
    );
  }
  return trimmed;
};

const parseSafeEnum = (val, allowedSet, fieldName, { required = false, fallback = null } = {}) => {
  if (val === undefined || val === null || val === '') {
    if (required) {
      throw new HostingAnalyticsError(`El campo "${fieldName}" es obligatorio.`, 400, 'HOSTING_ANALYTICS_MISSING_FIELD');
    }
    return fallback;
  }
  if (typeof val !== 'string') {
    throw new HostingAnalyticsError(`El campo "${fieldName}" debe ser texto.`, 400, 'HOSTING_ANALYTICS_INVALID_ENUM');
  }
  const clean = val.trim().toLowerCase();
  if (!allowedSet.has(clean)) {
    throw new HostingAnalyticsError(
      `Valor no permitido para "${fieldName}".`,
      400,
      'HOSTING_ANALYTICS_INVALID_ENUM'
    );
  }
  return clean;
};

const parseStrictBoolean = (val, fieldName, { required = false, fallback = false } = {}) => {
  if (val === undefined || val === null) {
    if (required) {
      throw new HostingAnalyticsError(`El campo "${fieldName}" es obligatorio.`, 400, 'HOSTING_ANALYTICS_MISSING_FIELD');
    }
    return fallback;
  }
  if (typeof val !== 'boolean') {
    throw new HostingAnalyticsError(`El campo "${fieldName}" debe ser booleano.`, 400, 'HOSTING_ANALYTICS_INVALID_BOOLEAN');
  }
  return val;
};

export const resolveEventTimestamps = (rawOccurredAt, serverNow = new Date()) => {
  const receivedAt = serverNow instanceof Date ? new Date(serverNow.getTime()) : new Date(serverNow);
  if (rawOccurredAt === undefined || rawOccurredAt === null || rawOccurredAt === '') {
    return {
      occurredAt: receivedAt,
      receivedAt,
      clientOccurredAt: null,
      timestampClamped: false
    };
  }

  const parsed = new Date(rawOccurredAt);
  if (Number.isNaN(parsed.getTime())) {
    throw new HostingAnalyticsError(
      'El campo "occurredAt" debe ser una fecha ISO-8601 válida.',
      400,
      'HOSTING_ANALYTICS_INVALID_TIMESTAMP'
    );
  }

  const minAllowedMs = receivedAt.getTime() - CLIENT_PAST_SKEW_MAX_MS;
  const maxAllowedMs = receivedAt.getTime() + CLIENT_FUTURE_SKEW_MAX_MS;

  if (parsed.getTime() > maxAllowedMs || parsed.getTime() < minAllowedMs) {
    return {
      occurredAt: receivedAt,
      receivedAt,
      clientOccurredAt: parsed,
      timestampClamped: true
    };
  }

  return {
    occurredAt: parsed,
    receivedAt,
    clientOccurredAt: parsed,
    timestampClamped: false
  };
};

export const parseDeviceContextFromUserAgent = (userAgent = '') => {
  const ua = typeof userAgent === 'string' ? userAgent.slice(0, 500) : '';
  const lower = ua.toLowerCase();

  let deviceType = 'unknown';
  if (lower) {
    if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(lower)) {
      deviceType = 'tablet';
    } else if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(lower)) {
      deviceType = 'mobile';
    } else {
      deviceType = 'desktop';
    }
  }

  let osFamily = 'unknown';
  if (/iphone|ipad|ipod/.test(lower)) osFamily = 'ios';
  else if (/android/.test(lower)) osFamily = 'android';
  else if (/windows/.test(lower)) osFamily = 'windows';
  else if (/mac os x|macintosh/.test(lower)) osFamily = 'macos';
  else if (/linux/.test(lower)) osFamily = 'linux';

  let browserFamily = 'unknown';
  if (/edg\//.test(lower)) browserFamily = 'edge';
  else if (/opr\/|opera/.test(lower)) browserFamily = 'opera';
  else if (/chrome\/|crios\//.test(lower)) browserFamily = 'chrome';
  else if (/firefox\/|fxios\//.test(lower)) browserFamily = 'firefox';
  else if (/safari\//.test(lower)) browserFamily = 'safari';

  const isBot = /bot|crawler|spider|headlesschrome|lighthouse|pingdom|uptime|curl\/|wget\//i.test(lower);

  return { deviceType, osFamily, browserFamily, isBot };
};

export const sanitizeVisitAttribution = (rawAttribution, { marketingAllowed = false } = {}) => {
  const empty = {
    channelCode: CHANNEL_CODES.UNKNOWN,
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    campaign_id: null,
    adgroup_id: null,
    ad_id: null,
    has_ad_click_id: 0,
    referrer_domain: null
  };

  if (!rawAttribution) return empty;
  if (!isPlainObject(rawAttribution)) {
    throw new HostingAnalyticsError('El campo "attribution" debe ser un objeto.', 400, 'HOSTING_ANALYTICS_INVALID_ATTRIBUTION');
  }
  assertAllowedKeysOnly(rawAttribution, ALLOWED_ATTRIBUTION_KEYS, 'attribution');

  const referrerDomain = sanitizeReferrerDomain(
    rawAttribution.referrer_domain ?? rawAttribution.referrerDomain ?? null
  );

  if (!marketingAllowed) {
    const nonMarketingTouch = { referrer_domain: referrerDomain };
    const classified = classifyChannel(nonMarketingTouch);
    return {
      ...empty,
      channelCode: isPaidChannel(classified) ? CHANNEL_CODES.OTHER_REFERRAL : classified,
      referrer_domain: referrerDomain
    };
  }

  const sanitizedTouch = {
    utm_source: sanitizeParamValue('utm_source', rawAttribution.utm_source),
    utm_medium: sanitizeParamValue('utm_medium', rawAttribution.utm_medium),
    utm_campaign: sanitizeParamValue('utm_campaign', rawAttribution.utm_campaign),
    utm_content: sanitizeParamValue('utm_content', rawAttribution.utm_content),
    utm_term: sanitizeParamValue('utm_term', rawAttribution.utm_term),
    utm_id: sanitizeParamValue('utm_id', rawAttribution.utm_id),
    campaign_id: sanitizeParamValue('campaign_id', rawAttribution.campaign_id),
    adgroup_id: sanitizeParamValue('adgroup_id', rawAttribution.adgroup_id),
    ad_id: sanitizeParamValue('ad_id', rawAttribution.ad_id),
    gclid: sanitizeParamValue('gclid', rawAttribution.gclid),
    gbraid: sanitizeParamValue('gbraid', rawAttribution.gbraid),
    wbraid: sanitizeParamValue('wbraid', rawAttribution.wbraid),
    fbclid: sanitizeParamValue('fbclid', rawAttribution.fbclid),
    referrer_domain: referrerDomain
  };

  const hasAdClickId = Boolean(
    sanitizedTouch.gclid || sanitizedTouch.gbraid || sanitizedTouch.wbraid || sanitizedTouch.fbclid
  );

  return {
    channelCode: classifyChannel(sanitizedTouch),
    utm_source: sanitizedTouch.utm_source,
    utm_medium: sanitizedTouch.utm_medium,
    utm_campaign: sanitizedTouch.utm_campaign,
    utm_content: sanitizedTouch.utm_content,
    utm_term: sanitizedTouch.utm_term,
    campaign_id: sanitizedTouch.campaign_id,
    adgroup_id: sanitizedTouch.adgroup_id,
    ad_id: sanitizedTouch.ad_id,
    has_ad_click_id: hasAdClickId ? 1 : 0,
    referrer_domain: referrerDomain
  };
};

export const validateFrontendEvent = (rawEvent, { pagePath, serverNow }) => {
  if (!isPlainObject(rawEvent)) {
    throw new HostingAnalyticsError('Cada evento debe ser un objeto válido.', 400, 'HOSTING_ANALYTICS_INVALID_EVENT');
  }
  assertAllowedKeysOnly(rawEvent, ALLOWED_EVENT_KEYS, 'event');

  const eventName = typeof rawEvent.eventName === 'string' ? rawEvent.eventName.trim().toLowerCase() : '';
  if (BACKEND_EVENT_SET.has(eventName)) {
    throw new HostingAnalyticsError(
      `El evento "${eventName}" es autoritativo de backend y no puede enviarse desde el navegador.`,
      400,
      'HOSTING_EVENT_BACKEND_ONLY'
    );
  }
  if (!FRONTEND_EVENT_SET.has(eventName)) {
    throw new HostingAnalyticsError(
      `Tipo de evento no permitido: "${eventName || 'empty'}".`,
      400,
      'HOSTING_EVENT_NOT_ALLOWED'
    );
  }

  const eventUid = parseEventUid(rawEvent.eventUid);

  const timestamps = resolveEventTimestamps(rawEvent.occurredAt, serverNow);
  const rawMeta = rawEvent.metadata === undefined || rawEvent.metadata === null ? {} : rawEvent.metadata;
  if (!isPlainObject(rawMeta)) {
    throw new HostingAnalyticsError('El campo "metadata" debe ser un objeto.', 400, 'HOSTING_ANALYTICS_INVALID_METADATA');
  }
  assertNoForbiddenKeys(rawMeta, `${eventName}.metadata`);

  let elementKey = null;
  let numericValue = null;
  let dedupeKey = null;
  let sanitizedMeta = {};

  switch (eventName) {
    case 'hosting_page_view': {
      assertAllowedKeysOnly(
        rawMeta,
        new Set(['entrySource', 'hasPersonalizedLink', 'countdownActive']),
        'hosting_page_view.metadata'
      );
      elementKey = pagePath;
      numericValue = 0;
      dedupeKey = `page_view:${pagePath}`;
      sanitizedMeta = {
        entrySource: parseSafeEnum(rawMeta.entrySource, ALLOWED_ENTRY_SOURCES, 'metadata.entrySource', {
          fallback: 'unknown'
        }),
        hasPersonalizedLink: parseStrictBoolean(rawMeta.hasPersonalizedLink, 'metadata.hasPersonalizedLink', {
          fallback: false
        }),
        countdownActive: parseStrictBoolean(rawMeta.countdownActive, 'metadata.countdownActive', {
          fallback: true
        })
      };
      break;
    }

    case 'hosting_video_start': {
      assertAllowedKeysOnly(
        rawMeta,
        new Set(['videoId', 'placement', 'durationSec', 'autoplay']),
        'hosting_video_start.metadata'
      );
      const placement = parseSafeEnum(
        rawEvent.elementKey ?? rawMeta.placement,
        ALLOWED_VIDEO_PLACEMENTS,
        'elementKey',
        { required: true }
      );
      const videoId = parseSafeCode(rawMeta.videoId, 'metadata.videoId', {
        maxLen: 32,
        required: true,
        regex: SAFE_VIDEO_ID_REGEX
      });
      const durationSec = parseBoundedInt(rawMeta.durationSec ?? rawEvent.numericValue, 'metadata.durationSec', {
        min: 0,
        max: 7200,
        required: false
      });
      elementKey = placement;
      numericValue = durationSec ?? 0;
      dedupeKey = `video_start:${placement}:${videoId}`;
      sanitizedMeta = {
        videoId,
        placement,
        durationSec: durationSec ?? 0,
        autoplay: parseStrictBoolean(rawMeta.autoplay, 'metadata.autoplay', { fallback: false })
      };
      break;
    }

    case 'hosting_video_progress': {
      assertAllowedKeysOnly(
        rawMeta,
        new Set([
          'videoId',
          'placement',
          'milestonePct',
          'maxPositionPct',
          'maxPositionSec',
          'effectiveWatchSec',
          'durationSec'
        ]),
        'hosting_video_progress.metadata'
      );
      const placement = parseSafeEnum(
        rawEvent.elementKey ?? rawMeta.placement,
        ALLOWED_VIDEO_PLACEMENTS,
        'elementKey',
        { required: true }
      );
      const videoId = parseSafeCode(rawMeta.videoId, 'metadata.videoId', {
        maxLen: 32,
        required: true,
        regex: SAFE_VIDEO_ID_REGEX
      });
      const milestonePct = parseBoundedInt(
        rawMeta.milestonePct ?? rawEvent.numericValue,
        'metadata.milestonePct',
        { min: 25, max: 75, required: true }
      );
      if (!ALLOWED_VIDEO_MILESTONES.has(milestonePct)) {
        throw new HostingAnalyticsError(
          'El campo "milestonePct" solo admite los valores 25, 50 o 75.',
          400,
          'HOSTING_ANALYTICS_INVALID_VIDEO_MILESTONE'
        );
      }
      const maxPositionPct = parseBoundedInt(rawMeta.maxPositionPct ?? milestonePct, 'metadata.maxPositionPct', {
        min: milestonePct,
        max: 100
      });
      const maxPositionSec = parseBoundedInt(rawMeta.maxPositionSec, 'metadata.maxPositionSec', {
        min: 0,
        max: 7200
      });
      const effectiveWatchSec = parseBoundedInt(rawMeta.effectiveWatchSec, 'metadata.effectiveWatchSec', {
        min: 0,
        max: 14400
      });
      const durationSec = parseBoundedInt(rawMeta.durationSec, 'metadata.durationSec', {
        min: 0,
        max: 7200
      });

      elementKey = placement;
      numericValue = milestonePct;
      dedupeKey = `video_progress:${placement}:${videoId}:${milestonePct}`;
      sanitizedMeta = {
        videoId,
        placement,
        milestonePct,
        maxPositionPct: maxPositionPct ?? milestonePct,
        maxPositionSec: maxPositionSec ?? 0,
        effectiveWatchSec: effectiveWatchSec ?? 0,
        durationSec: durationSec ?? 0
      };
      break;
    }

    case 'hosting_video_complete': {
      assertAllowedKeysOnly(
        rawMeta,
        new Set(['videoId', 'placement', 'maxPositionPct', 'maxPositionSec', 'effectiveWatchSec', 'durationSec']),
        'hosting_video_complete.metadata'
      );
      const placement = parseSafeEnum(
        rawEvent.elementKey ?? rawMeta.placement,
        ALLOWED_VIDEO_PLACEMENTS,
        'elementKey',
        { required: true }
      );
      const videoId = parseSafeCode(rawMeta.videoId, 'metadata.videoId', {
        maxLen: 32,
        required: true,
        regex: SAFE_VIDEO_ID_REGEX
      });
      const maxPositionPct = parseBoundedInt(rawMeta.maxPositionPct ?? 100, 'metadata.maxPositionPct', {
        min: 90,
        max: 100
      });
      const maxPositionSec = parseBoundedInt(rawMeta.maxPositionSec, 'metadata.maxPositionSec', {
        min: 0,
        max: 7200
      });
      const effectiveWatchSec = parseBoundedInt(rawMeta.effectiveWatchSec, 'metadata.effectiveWatchSec', {
        min: 0,
        max: 14400
      });
      const durationSec = parseBoundedInt(rawMeta.durationSec, 'metadata.durationSec', {
        min: 0,
        max: 7200
      });

      elementKey = placement;
      numericValue = 100;
      dedupeKey = `video_complete:${placement}:${videoId}`;
      sanitizedMeta = {
        videoId,
        placement,
        maxPositionPct: maxPositionPct ?? 100,
        maxPositionSec: maxPositionSec ?? durationSec ?? 0,
        effectiveWatchSec: effectiveWatchSec ?? 0,
        durationSec: durationSec ?? 0
      };
      break;
    }

    case 'hosting_section_view': {
      assertAllowedKeysOnly(
        rawMeta,
        new Set(['sectionOrder', 'timeSinceEntrySec']),
        'hosting_section_view.metadata'
      );
      const sectionKey = parseSafeEnum(rawEvent.elementKey, ALLOWED_SECTION_KEYS, 'elementKey', { required: true });
      const sectionOrder = parseBoundedInt(rawMeta.sectionOrder ?? rawEvent.numericValue, 'metadata.sectionOrder', {
        min: 1,
        max: 20,
        required: true
      });
      const timeSinceEntrySec = parseBoundedInt(rawMeta.timeSinceEntrySec, 'metadata.timeSinceEntrySec', {
        min: 0,
        max: 86400
      });
      elementKey = sectionKey;
      numericValue = sectionOrder;
      dedupeKey = `section_view:${sectionKey}`;
      sanitizedMeta = {
        sectionOrder,
        timeSinceEntrySec: timeSinceEntrySec ?? 0
      };
      break;
    }

    case 'hosting_cta_click': {
      assertAllowedKeysOnly(
        rawMeta,
        new Set(['ctaType', 'placement', 'linkMode', 'timeSinceEntrySec']),
        'hosting_cta_click.metadata'
      );
      elementKey = parseSafeCode(rawEvent.elementKey, 'elementKey', {
        maxLen: 80,
        required: true,
        regex: SAFE_ELEMENT_KEY_REGEX
      });
      const timeSinceEntrySec = parseBoundedInt(rawMeta.timeSinceEntrySec ?? rawEvent.numericValue, 'metadata.timeSinceEntrySec', {
        min: 0,
        max: 86400
      });
      numericValue = timeSinceEntrySec ?? 0;
      dedupeKey = null;
      sanitizedMeta = {
        ctaType: parseSafeEnum(rawMeta.ctaType, ALLOWED_CTA_TYPES, 'metadata.ctaType', { required: true }),
        placement: parseSafeCode(rawMeta.placement ?? elementKey, 'metadata.placement', { maxLen: 64, required: true }),
        linkMode: parseSafeEnum(rawMeta.linkMode, ALLOWED_LINK_MODES, 'metadata.linkMode', { fallback: 'internal' }),
        timeSinceEntrySec: timeSinceEntrySec ?? 0
      };
      break;
    }

    case 'hosting_whatsapp_click': {
      assertAllowedKeysOnly(
        rawMeta,
        new Set(['intent', 'placement', 'timeSinceEntrySec']),
        'hosting_whatsapp_click.metadata'
      );
      elementKey = parseSafeCode(rawEvent.elementKey, 'elementKey', {
        maxLen: 80,
        required: true,
        regex: SAFE_ELEMENT_KEY_REGEX
      });
      const timeSinceEntrySec = parseBoundedInt(rawMeta.timeSinceEntrySec ?? rawEvent.numericValue, 'metadata.timeSinceEntrySec', {
        min: 0,
        max: 86400
      });
      numericValue = timeSinceEntrySec ?? 0;
      dedupeKey = null;
      sanitizedMeta = {
        intent: parseSafeEnum(rawMeta.intent, ALLOWED_WHATSAPP_INTENTS, 'metadata.intent', { required: true }),
        placement: parseSafeCode(rawMeta.placement ?? elementKey, 'metadata.placement', { maxLen: 64, required: true }),
        timeSinceEntrySec: timeSinceEntrySec ?? 0
      };
      break;
    }

    case 'hosting_faq_open': {
      assertAllowedKeysOnly(
        rawMeta,
        new Set(['faqIndex', 'timeSinceEntrySec']),
        'hosting_faq_open.metadata'
      );
      elementKey = parseSafeCode(rawEvent.elementKey, 'elementKey', {
        maxLen: 80,
        required: true,
        regex: SAFE_ELEMENT_KEY_REGEX
      });
      const faqIndex = parseBoundedInt(rawMeta.faqIndex ?? rawEvent.numericValue, 'metadata.faqIndex', {
        min: 1,
        max: 50,
        required: true
      });
      const timeSinceEntrySec = parseBoundedInt(rawMeta.timeSinceEntrySec, 'metadata.timeSinceEntrySec', {
        min: 0,
        max: 86400
      });
      numericValue = faqIndex;
      dedupeKey = `faq_open:${elementKey}`;
      sanitizedMeta = {
        faqIndex,
        timeSinceEntrySec: timeSinceEntrySec ?? 0
      };
      break;
    }

    case 'hosting_outbound_click': {
      assertAllowedKeysOnly(
        rawMeta,
        new Set([
          'destinationDomain',
          'destinationType',
          'sourceParam',
          'placement',
          'linkMode',
          'targetBlank',
          'timeSinceEntrySec'
        ]),
        'hosting_outbound_click.metadata'
      );
      elementKey = parseSafeCode(rawEvent.elementKey, 'elementKey', {
        maxLen: 80,
        required: true,
        regex: SAFE_ELEMENT_KEY_REGEX
      });
      const timeSinceEntrySec = parseBoundedInt(rawMeta.timeSinceEntrySec ?? rawEvent.numericValue, 'metadata.timeSinceEntrySec', {
        min: 0,
        max: 86400
      });
      numericValue = timeSinceEntrySec ?? 0;
      dedupeKey = null;
      sanitizedMeta = {
        destinationDomain: parseSafeEnum(
          rawMeta.destinationDomain,
          ALLOWED_OUTBOUND_DOMAINS,
          'metadata.destinationDomain',
          { required: true }
        ),
        destinationType: parseSafeEnum(
          rawMeta.destinationType,
          ALLOWED_OUTBOUND_DEST_TYPES,
          'metadata.destinationType',
          { fallback: 'dreamhost_affiliate' }
        ),
        sourceParam: parseSafeEnum(
          rawMeta.sourceParam,
          ALLOWED_OUTBOUND_SOURCE_PARAMS,
          'metadata.sourceParam',
          { fallback: 'paginahosting' }
        ),
        placement: parseSafeCode(rawMeta.placement ?? elementKey, 'metadata.placement', { maxLen: 64, required: true }),
        linkMode: parseSafeEnum(rawMeta.linkMode, ALLOWED_LINK_MODES, 'metadata.linkMode', { fallback: 'generic' }),
        targetBlank: parseStrictBoolean(rawMeta.targetBlank, 'metadata.targetBlank', { fallback: true }),
        timeSinceEntrySec: timeSinceEntrySec ?? 0
      };
      break;
    }
  }

  return {
    eventUid,
    eventName,
    dedupeKey,
    elementKey,
    numericValue,
    metadata: sanitizedMeta,
    ...timestamps
  };
};

export const validateFrontendIngestPayload = (rawBody, { userAgent = '', serverNow = new Date() } = {}) => {
  if (!isPlainObject(rawBody)) {
    throw new HostingAnalyticsError('El cuerpo de la solicitud debe ser un objeto JSON.', 400, 'HOSTING_ANALYTICS_INVALID_BODY');
  }
  assertAllowedKeysOnly(rawBody, ALLOWED_ROOT_KEYS, 'body');

  if (!isPlainObject(rawBody.consent)) {
    throw new HostingAnalyticsError(
      'El campo "consent" es obligatorio para validar preferencias de privacidad.',
      400,
      'HOSTING_ANALYTICS_MISSING_CONSENT'
    );
  }
  assertAllowedKeysOnly(rawBody.consent, ALLOWED_CONSENT_KEYS, 'consent');

  const consentStatus = normalizeConsentStatus(rawBody.consent.status);
  const consentAnalytics = parseStrictBoolean(rawBody.consent.analytics, 'consent.analytics', { required: true });
  const consentMarketing = parseStrictBoolean(rawBody.consent.marketing, 'consent.marketing', { required: true });
  const consentPolicyVersion = parseSafeCode(rawBody.consent.policyVersion, 'consent.policyVersion', {
    maxLen: 32,
    required: false,
    fallback: null
  });

  if (!Array.isArray(rawBody.events) || rawBody.events.length === 0) {
    throw new HostingAnalyticsError(
      'El campo "events" debe ser una lista no vacía.',
      400,
      'HOSTING_ANALYTICS_EMPTY_EVENTS'
    );
  }
  if (rawBody.events.length > MAX_EVENTS_PER_BATCH) {
    throw new HostingAnalyticsError(
      `Se excedió el máximo de ${MAX_EVENTS_PER_BATCH} eventos por lote.`,
      400,
      'HOSTING_ANALYTICS_BATCH_TOO_LARGE'
    );
  }

  const analyticsAllowed = consentStatus === 'granted' && consentAnalytics === true;
  if (!analyticsAllowed) {
    return {
      analyticsAllowed: false,
      skippedCount: rawBody.events.length,
      consent: {
        status: consentStatus,
        analytics: consentAnalytics,
        marketing: false,
        policyVersion: consentPolicyVersion
      }
    };
  }

  const marketingAllowed = consentStatus === 'granted' && consentMarketing === true;
  const visitSessionId = parseUuidV4(rawBody.visitSessionId, 'visitSessionId', { required: true });
  const sessionSecret = parseSessionSecret(rawBody.sessionSecret);
  const visitorId = parseUuidV4(rawBody.visitorId, 'visitorId', { required: false });
  const pagePath = parseSafeEnum(rawBody.pagePath, ALLOWED_PAGE_PATHS, 'pagePath', { fallback: '/hosting' });
  const entrySource = parseSafeEnum(rawBody.entrySource, ALLOWED_ENTRY_SOURCES, 'entrySource', { fallback: 'unknown' });
  const landingVersion = parseSafeCode(rawBody.landingVersion, 'landingVersion', {
    maxLen: 32,
    fallback: 'v2_pro_offer'
  });
  const experimentKey = parseSafeCode(rawBody.experimentKey, 'experimentKey', { maxLen: 64, fallback: null });
  const variantKey = experimentKey
    ? parseSafeCode(rawBody.variantKey, 'variantKey', { maxLen: 64, required: true })
    : parseSafeCode(rawBody.variantKey, 'variantKey', { maxLen: 64, fallback: null });
  const viewportBucket = parseSafeEnum(rawBody.viewportBucket, ALLOWED_VIEWPORT_BUCKETS, 'viewportBucket', {
    fallback: null
  });

  const attribution = sanitizeVisitAttribution(rawBody.attribution, { marketingAllowed });
  const device = parseDeviceContextFromUserAgent(userAgent);
  const events = rawBody.events.map((evt) => validateFrontendEvent(evt, { pagePath, serverNow }));

  return {
    analyticsAllowed: true,
    visitSessionId,
    sessionSecret,
    sessionProofHash: hashSessionSecret(sessionSecret),
    visitorId,
    pagePath,
    entrySource,
    landingVersion,
    experimentKey,
    variantKey,
    viewportBucket,
    consent: {
      status: consentStatus,
      analytics: true,
      marketing: marketingAllowed,
      policyVersion: consentPolicyVersion
    },
    attribution,
    device,
    events
  };
};

const lookupActiveReferralCodeForUser = async (conn, userId) => {
  if (!userId) return null;
  try {
    const [rows] = await conn.query(
      'SELECT dreamhost_referral_code FROM user_commercial_profiles WHERE user_id = ? LIMIT 1',
      [userId]
    );
    return rows?.[0]?.dreamhost_referral_code || null;
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') return null;
    throw err;
  }
};

/**
 * Ingesta transaccional y estrictamente atómica de eventos frontend:
 * - Usa `INSERT INTO` estricto capturando SOLO `ER_DUP_ENTRY` (1062).
 * - Bloquea la fila de sesión con `SELECT ... FOR UPDATE` dentro de la transacción
 *   para impedir carreras con revocación de consentimiento o cierre de sesión.
 * - Garantiza consistencia exacta entre eventos insertados y contadores materializados.
 */
export const ingestHostingFrontendEvents = async ({
  body,
  authenticatedUserId = null,
  userAgent = '',
  dbPool = pool,
  nowProvider = () => new Date()
}) => {
  const serverNow = nowProvider();
  const validated = validateFrontendIngestPayload(body, { userAgent, serverNow });

  if (!validated.analyticsAllowed) {
    return {
      ok: true,
      accepted: 0,
      deduplicated: 0,
      skipped: validated.skippedCount,
      reason: 'analytics_consent_required'
    };
  }

  if (validated.device.isBot) {
    return {
      ok: true,
      accepted: 0,
      deduplicated: 0,
      skipped: validated.events.length,
      reason: 'automated_client_filtered'
    };
  }

  const sqlReceivedNow = toMySqlDateTime(serverNow);
  const earliestEventAt = validated.events.reduce(
    (min, e) => (e.occurredAt.getTime() < min.getTime() ? e.occurredAt : min),
    validated.events[0].occurredAt
  );
  const latestEventAt = validated.events.reduce(
    (max, e) => (e.occurredAt.getTime() > max.getTime() ? e.occurredAt : max),
    validated.events[0].occurredAt
  );

  const authUid =
    Number.isInteger(Number(authenticatedUserId)) && Number(authenticatedUserId) > 0
      ? Number(authenticatedUserId)
      : null;

  return withAnalyticsTransaction(dbPool, async (conn) => {
    const authReferralCode = authUid ? await lookupActiveReferralCodeForUser(conn, authUid) : null;

    // 1. Adquirir primero bloqueo exclusivo de fila (FOR UPDATE) si la sesión ya existe.
    //    Esto evita el patrón InnoDB INSERT-dup (S-lock) -> SELECT FOR UPDATE (upgrade a X-lock)
    //    que provocaba ER_LOCK_DEADLOCK (1213) bajo 5 solicitudes simultáneas.
    let [sessionRows] = await conn.query(
      `SELECT visit_session_id, session_proof_hash, visitor_id, user_id, referral_code,
              consent_analytics, consent_revoked_at, session_closed_at,
              landing_version, experiment_key, variant_key
       FROM hosting_visit_sessions
       WHERE visit_session_id = ?
       LIMIT 1
       FOR UPDATE`,
      [validated.visitSessionId]
    );

    if (!sessionRows || sessionRows.length === 0) {
      // 2. La sesión aún no existe: insertar de forma estricta capturando SOLO ER_DUP_ENTRY (1062)
      try {
        await conn.query(
          `INSERT INTO hosting_visit_sessions (
            visit_session_id, session_proof_hash, visitor_id, user_id, referral_code,
            page_path, entry_source, landing_version, experiment_key, variant_key,
            channel_code, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
            campaign_id, adgroup_id, ad_id, has_ad_click_id, referrer_domain,
            device_type, os_family, browser_family, viewport_bucket,
            consent_analytics, consent_marketing, consent_policy_version,
            is_authenticated_entry,
            first_event_at, last_event_at, first_received_at, last_received_at, stitched_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            validated.visitSessionId,
            validated.sessionProofHash,
            validated.visitorId,
            authUid,
            authReferralCode,
            validated.pagePath,
            validated.entrySource,
            validated.landingVersion,
            validated.experimentKey,
            validated.variantKey,
            validated.attribution.channelCode,
            validated.attribution.utm_source,
            validated.attribution.utm_medium,
            validated.attribution.utm_campaign,
            validated.attribution.utm_content,
            validated.attribution.utm_term,
            validated.attribution.campaign_id,
            validated.attribution.adgroup_id,
            validated.attribution.ad_id,
            validated.attribution.has_ad_click_id,
            validated.attribution.referrer_domain,
            validated.device.deviceType,
            validated.device.osFamily,
            validated.device.browserFamily,
            validated.viewportBucket,
            1,
            validated.consent.marketing ? 1 : 0,
            validated.consent.policyVersion,
            authUid ? 1 : 0,
            toMySqlDateTime(earliestEventAt),
            toMySqlDateTime(latestEventAt),
            sqlReceivedNow,
            sqlReceivedNow,
            authUid ? sqlReceivedNow : null
          ]
        );
      } catch (err) {
        if (!isDuplicateKeyError(err)) {
          throw err;
        }
      }

      [sessionRows] = await conn.query(
        `SELECT visit_session_id, session_proof_hash, visitor_id, user_id, referral_code,
                consent_analytics, consent_revoked_at, session_closed_at,
                landing_version, experiment_key, variant_key
         FROM hosting_visit_sessions
         WHERE visit_session_id = ?
         LIMIT 1
         FOR UPDATE`,
        [validated.visitSessionId]
      );
    }

    if (!sessionRows || sessionRows.length === 0) {
      throw new HostingAnalyticsError('No se pudo inicializar la sesión de visita.', 500, 'HOSTING_SESSION_INIT_FAILED');
    }

    const session = sessionRows[0];
    if (!verifySessionProofHash(validated.sessionSecret, session.session_proof_hash)) {
      throw new HostingAnalyticsError(
        'Prueba de pertenencia de sesión inválida.',
        403,
        'HOSTING_INVALID_SESSION_PROOF'
      );
    }

    if (session.consent_revoked_at || Number(session.consent_analytics) === 0) {
      return {
        ok: true,
        accepted: 0,
        deduplicated: 0,
        skipped: validated.events.length,
        reason: 'session_consent_revoked'
      };
    }

    if (session.session_closed_at) {
      throw new HostingAnalyticsError(
        'La sesión ya fue cerrada tras cierre de sesión y no admite nuevos eventos.',
        403,
        'HOSTING_SESSION_CLOSED'
      );
    }

    // 3. Control estricto de identidad (prohíbe reasignar cuentas o grabar eventos de navegación sin JWT en sesiones vinculadas)
    let effectiveUserId =
      session.user_id !== null && session.user_id !== undefined ? Number(session.user_id) : null;
    let effectiveReferralCode = session.referral_code || null;

    if (authUid === null && effectiveUserId !== null) {
      // Fallback sendBeacon sin cabecera Authorization: SOLO permitido para eventos explícitos de salida
      const allAreExitEvents = validated.events.every((e) => SENDBEACON_BOUND_EXIT_EVENTS.has(e.eventName));
      if (!allAreExitEvents) {
        throw new HostingAnalyticsError(
          'Esta sesión está vinculada a una cuenta; se requiere autenticación vigente para continuar registrando eventos.',
          401,
          'HOSTING_AUTH_REQUIRED_FOR_BOUND_SESSION'
        );
      }
    }

    if (authUid !== null) {
      if (effectiveUserId !== null && effectiveUserId !== authUid) {
        throw new HostingAnalyticsError(
          'La sesión pertenece a otra cuenta autenticada y no puede reasignarse.',
          409,
          'HOSTING_SESSION_USER_MISMATCH'
        );
      }
      if (effectiveUserId === null) {
        const [bindRes] = await conn.query(
          `UPDATE hosting_visit_sessions
           SET user_id = ?,
               referral_code = COALESCE(referral_code, ?),
               stitched_at = COALESCE(stitched_at, ?),
               updated_at = NOW()
           WHERE visit_session_id = ?
             AND session_proof_hash = ?
             AND session_closed_at IS NULL
             AND consent_revoked_at IS NULL
             AND (user_id IS NULL OR user_id = ?)`,
          [authUid, authReferralCode, sqlReceivedNow, validated.visitSessionId, validated.sessionProofHash, authUid]
        );
        if (Number(bindRes?.affectedRows || 0) === 0) {
          throw new HostingAnalyticsError(
            'La sesión ya fue vinculada a otra cuenta o cerrada.',
            409,
            'HOSTING_SESSION_USER_MISMATCH'
          );
        }
        effectiveUserId = authUid;
        effectiveReferralCode = effectiveReferralCode || authReferralCode;

        await conn.query(
          `UPDATE hosting_commercial_events
           SET user_id = ?, referral_code = COALESCE(referral_code, ?)
           WHERE visit_session_id = ? AND user_id IS NULL`,
          [authUid, effectiveReferralCode, validated.visitSessionId]
        );
      } else if (!effectiveReferralCode && authReferralCode) {
        effectiveReferralCode = authReferralCode;
        await conn.query(
          `UPDATE hosting_visit_sessions
           SET referral_code = COALESCE(referral_code, ?), updated_at = NOW()
           WHERE visit_session_id = ? AND user_id = ?`,
          [authReferralCode, validated.visitSessionId, authUid]
        );
      }
    }

    // 4. Insertar eventos estrictamente (sin INSERT IGNORE); solo ER_DUP_ENTRY deduplica
    let accepted = 0;
    let deduplicated = 0;

    let videoStarted = false;
    let videoCompleted = false;
    let maxVideoProgressPct = 0;
    let maxVideoPositionSec = 0;
    let maxEffectiveWatchSec = 0;
    let maxSectionDepth = 0;
    let ctaClicksDelta = 0;
    let whatsappClicksDelta = 0;
    let faqOpensDelta = 0;
    let outboundClicksDelta = 0;

    // Orden determinista de eventos por (dedupeKey, eventUid) para garantizar un orden uniforme
    // de adquisición de bloqueos en índices secundarios bajo solicitudes concurrentes.
    const orderedEvents = [...validated.events].sort((a, b) => {
      const dkA = a.dedupeKey || '';
      const dkB = b.dedupeKey || '';
      if (dkA !== dkB) return dkA < dkB ? -1 : 1;
      return a.eventUid < b.eventUid ? -1 : a.eventUid > b.eventUid ? 1 : 0;
    });

    for (const evt of orderedEvents) {
      let inserted = false;
      try {
        const [insRes] = await conn.query(
          `INSERT INTO hosting_commercial_events (
            event_uid, event_name, event_source, event_status, dedupe_key,
            occurred_at, received_at, client_occurred_at, timestamp_clamped,
            visit_session_id, visitor_id, user_id, referral_code,
            page_path, landing_version, experiment_key, variant_key,
            element_key, numeric_value, metadata_json
          ) VALUES (?, ?, 'frontend', 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            evt.eventUid,
            evt.eventName,
            evt.dedupeKey,
            toMySqlDateTime(evt.occurredAt),
            toMySqlDateTime(evt.receivedAt),
            evt.clientOccurredAt ? toMySqlDateTime(evt.clientOccurredAt) : null,
            evt.timestampClamped ? 1 : 0,
            validated.visitSessionId,
            session.visitor_id || validated.visitorId,
            effectiveUserId,
            effectiveReferralCode,
            validated.pagePath,
            session.landing_version || validated.landingVersion,
            session.experiment_key || validated.experimentKey,
            session.variant_key || validated.variantKey,
            evt.elementKey,
            evt.numericValue,
            JSON.stringify(evt.metadata)
          ]
        );
        inserted = Number(insRes?.affectedRows || 0) > 0;
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          inserted = false;
        } else {
          // Nunca ocultar errores de FK, truncamiento o integridad: abortar y hacer ROLLBACK
          throw err;
        }
      }

      if (!inserted) {
        deduplicated += 1;
        continue;
      }

      accepted += 1;
      if (evt.eventName === 'hosting_video_start') videoStarted = true;
      if (evt.eventName === 'hosting_video_progress') {
        videoStarted = true;
        maxVideoProgressPct = Math.max(maxVideoProgressPct, Number(evt.metadata.maxPositionPct || evt.numericValue || 0));
        maxVideoPositionSec = Math.max(maxVideoPositionSec, Number(evt.metadata.maxPositionSec || 0));
        maxEffectiveWatchSec = Math.max(maxEffectiveWatchSec, Number(evt.metadata.effectiveWatchSec || 0));
      }
      if (evt.eventName === 'hosting_video_complete') {
        videoStarted = true;
        videoCompleted = true;
        maxVideoProgressPct = 100;
        maxVideoPositionSec = Math.max(maxVideoPositionSec, Number(evt.metadata.maxPositionSec || 0));
        maxEffectiveWatchSec = Math.max(maxEffectiveWatchSec, Number(evt.metadata.effectiveWatchSec || 0));
      }
      if (evt.eventName === 'hosting_section_view') {
        maxSectionDepth = Math.max(maxSectionDepth, Number(evt.numericValue || 0));
      }
      if (evt.eventName === 'hosting_cta_click') ctaClicksDelta += 1;
      if (evt.eventName === 'hosting_whatsapp_click') whatsappClicksDelta += 1;
      if (evt.eventName === 'hosting_faq_open') faqOpensDelta += 1;
      if (evt.eventName === 'hosting_outbound_click') outboundClicksDelta += 1;
    }

    // 5. Actualizar contadores materializados en la misma transacción
    if (accepted > 0) {
      await conn.query(
        `UPDATE hosting_visit_sessions
         SET video_started = GREATEST(video_started, ?),
             max_video_progress_pct = GREATEST(max_video_progress_pct, ?),
             max_video_position_sec = GREATEST(max_video_position_sec, ?),
             effective_video_watch_sec = GREATEST(effective_video_watch_sec, ?),
             video_completed = GREATEST(video_completed, ?),
             max_section_depth = GREATEST(max_section_depth, ?),
             cta_clicks_count = LEAST(65535, cta_clicks_count + ?),
             whatsapp_clicks_count = LEAST(65535, whatsapp_clicks_count + ?),
             faq_opens_count = LEAST(65535, faq_opens_count + ?),
             outbound_clicks_count = LEAST(65535, outbound_clicks_count + ?),
             last_event_at = GREATEST(last_event_at, ?),
             last_received_at = GREATEST(last_received_at, ?),
             updated_at = NOW()
         WHERE visit_session_id = ?`,
        [
          videoStarted ? 1 : 0,
          maxVideoProgressPct,
          maxVideoPositionSec,
          maxEffectiveWatchSec,
          videoCompleted ? 1 : 0,
          maxSectionDepth,
          ctaClicksDelta,
          whatsappClicksDelta,
          faqOpensDelta,
          outboundClicksDelta,
          toMySqlDateTime(latestEventAt),
          sqlReceivedNow,
          validated.visitSessionId
        ]
      );
    }

    return {
      ok: true,
      accepted,
      deduplicated,
      skipped: 0
    };
  });
};

/**
 * Vincula explícitamente una sesión anónima existente con un usuario autenticado dentro de transacción.
 */
export const stitchHostingVisitSession = async ({
  userId,
  visitSessionId,
  sessionSecret,
  dbPool = pool,
  nowProvider = () => new Date()
}) => {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    throw new HostingAnalyticsError('Usuario autenticado requerido.', 401, 'HOSTING_STITCH_UNAUTHORIZED');
  }

  const cleanSessionId = parseUuidV4(visitSessionId, 'visitSessionId', { required: true });
  const cleanSecret = parseSessionSecret(sessionSecret);
  const proofHash = hashSessionSecret(cleanSecret);

  return withAnalyticsTransaction(dbPool, async (conn) => {
    const [rows] = await conn.query(
      `SELECT visit_session_id, session_proof_hash, user_id, referral_code,
              consent_analytics, consent_revoked_at, session_closed_at
       FROM hosting_visit_sessions
       WHERE visit_session_id = ?
       LIMIT 1
       FOR UPDATE`,
      [cleanSessionId]
    );

    if (!rows || rows.length === 0) {
      throw new HostingAnalyticsError('Sesión de visita no encontrada.', 404, 'HOSTING_SESSION_NOT_FOUND');
    }

    const session = rows[0];
    if (!verifySessionProofHash(cleanSecret, session.session_proof_hash)) {
      throw new HostingAnalyticsError(
        'Prueba de pertenencia de sesión inválida.',
        403,
        'HOSTING_INVALID_SESSION_PROOF'
      );
    }

    if (session.consent_revoked_at || Number(session.consent_analytics) === 0) {
      return {
        ok: true,
        stitched: false,
        reason: 'session_consent_revoked'
      };
    }

    if (session.session_closed_at) {
      throw new HostingAnalyticsError(
        'La sesión fue cerrada previamente y no puede vincularse.',
        409,
        'HOSTING_SESSION_CLOSED'
      );
    }

    if (session.user_id !== null && session.user_id !== undefined && Number(session.user_id) !== uid) {
      throw new HostingAnalyticsError(
        'La sesión ya pertenece a otra cuenta y no puede reasignarse.',
        409,
        'HOSTING_SESSION_ALREADY_BOUND_TO_ANOTHER_USER'
      );
    }

    const nowSql = toMySqlDateTime(nowProvider());
    const referralCode = await lookupActiveReferralCodeForUser(conn, uid);

    const [updateRes] = await conn.query(
      `UPDATE hosting_visit_sessions
       SET user_id = ?,
           referral_code = COALESCE(referral_code, ?),
           stitched_at = COALESCE(stitched_at, ?),
           updated_at = NOW()
       WHERE visit_session_id = ?
         AND session_proof_hash = ?
         AND session_closed_at IS NULL
         AND consent_revoked_at IS NULL
         AND (user_id IS NULL OR user_id = ?)`,
      [uid, referralCode, nowSql, cleanSessionId, proofHash, uid]
    );

    if (Number(updateRes?.affectedRows || 0) === 0) {
      throw new HostingAnalyticsError(
        'La sesión ya fue vinculada a otra cuenta.',
        409,
        'HOSTING_SESSION_ALREADY_BOUND_TO_ANOTHER_USER'
      );
    }

    await conn.query(
      `UPDATE hosting_commercial_events
       SET user_id = ?, referral_code = COALESCE(referral_code, ?)
       WHERE visit_session_id = ? AND user_id IS NULL`,
      [uid, referralCode, cleanSessionId]
    );

    return {
      ok: true,
      stitched: true,
      alreadyBound: Number(session.user_id) === uid
    };
  });
};

/**
 * Cierra las sesiones activas de `/hosting` vinculadas a un usuario al cerrar sesión (`POST /api/auth/logout`),
 * impidiendo que pestañas antiguas o `sendBeacon` tardíos continúen registrando eventos bajo la cuenta anterior.
 */
export const closeHostingVisitSessionsForUser = async (
  userId,
  { dbPool = pool, nowProvider = () => new Date() } = {}
) => {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { closedSessions: 0 };
  }
  const nowSql = toMySqlDateTime(nowProvider());
  try {
    const [res] = await dbPool.query(
      `UPDATE hosting_visit_sessions
       SET session_closed_at = COALESCE(session_closed_at, ?),
           updated_at = NOW()
       WHERE user_id = ?
         AND session_closed_at IS NULL`,
      [nowSql, uid]
    );
    return { closedSessions: Number(res?.affectedRows || 0) };
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE' || err?.code === 'ER_BAD_FIELD_ERROR') {
      return { closedSessions: 0 };
    }
    throw err;
  }
};

const PAID_MARKETING_CHANNELS = new Set([
  'youtube_ads',
  'google_ads_unspecified',
  'facebook_ads',
  'instagram_ads'
]);

const scrubBackendEventMetadataForConsent = (rawMetadata, { analyticsRevoked, marketingRevoked, nowIso }) => {
  let meta = {};
  try {
    meta = typeof rawMetadata === 'string' ? JSON.parse(rawMetadata) : isPlainObject(rawMetadata) ? { ...rawMetadata } : {};
  } catch {
    meta = {};
  }

  if (analyticsRevoked) {
    return {
      ...meta,
      hostingVisitChannel: null,
      hostingUtmSource: null,
      hostingUtmMedium: null,
      hostingUtmCampaign: null,
      hostingEntrySource: null,
      userAcquisitionChannel: null,
      userFirstTouchChannel: null,
      userLastPaidTouchChannel: null,
      outboundClickEventUid: null,
      outboundClickAt: null,
      daysFromVisitToPurchase: null,
      attributionMatchMethod: 'consent_revoked',
      attributionConfidence: 'none',
      isAttributedToHostingLanding: false,
      isVerifiedLandingConversion: false,
      consentAnalyticsRevoked: true,
      consentMarketingRevoked: true,
      consentScrubbedAt: meta.consentScrubbedAt || nowIso
    };
  }

  if (marketingRevoked) {
    const nextHostingChannel = PAID_MARKETING_CHANNELS.has(meta.hostingVisitChannel)
      ? 'unknown'
      : meta.hostingVisitChannel ?? null;
    const nextUserAcq = PAID_MARKETING_CHANNELS.has(meta.userAcquisitionChannel)
      ? null
      : meta.userAcquisitionChannel ?? null;
    const nextUserFirst = PAID_MARKETING_CHANNELS.has(meta.userFirstTouchChannel)
      ? null
      : meta.userFirstTouchChannel ?? null;

    return {
      ...meta,
      hostingVisitChannel: nextHostingChannel,
      hostingUtmSource: null,
      hostingUtmMedium: null,
      hostingUtmCampaign: null,
      userAcquisitionChannel: nextUserAcq,
      userFirstTouchChannel: nextUserFirst,
      userLastPaidTouchChannel: null,
      consentMarketingRevoked: true,
      marketingScrubbedAt: meta.marketingScrubbedAt || nowIso
    };
  }

  return meta;
};

/**
 * Trata la revocación independiente del consentimiento de analítica y/o marketing de forma atómica (`FOR UPDATE`):
 * - Revocación de analítica (`analytics === false`):
 *   1. Bloquea las sesiones y eventos backend del usuario (`FOR UPDATE`) en orden determinista.
 *   2. ELIMINA todos los eventos comportamentales frontend vinculados al usuario.
 *   3. Desvincula `user_id = NULL`, borra identificadores seudonimizados, atribución y contadores
 *      comportamentales en `hosting_visit_sessions`, dejando únicamente el bloqueo `consent_revoked_at`
 *      y `session_closed_at`.
 *   4. Limpia los vínculos y metadatos de atribución/marketing en los eventos comerciales `event_source = 'backend'`
 *      (`visit_session_id = NULL`, `landing_version = NULL`, `experiment_key = NULL`, `variant_key = NULL`,
 *      `consentAnalyticsRevoked = true`) preservando intactos los registros comerciales operativos
 *      (`dreamhost_operation_id`, `pro_subscription_id`, fechas comerciales, importes y estados).
 * - Revocación independiente de marketing (`analytics === true && marketing === false`):
 *   Purga `utm_*`, `campaign_id`, `adgroup_id`, `ad_id`, `has_ad_click_id` y canales pagados tanto en
 *   `hosting_visit_sessions` como en los metadatos de eventos `event_source = 'backend'`, preservando
 *   analítica no publicitaria y registros comerciales operativos.
 */
export const handleHostingAnalyticsConsentRevocation = async (
  userId,
  { analytics = false, marketing = false } = {},
  { dbPool = pool, nowProvider = () => new Date() } = {}
) => {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return {
      updatedSessions: 0,
      deletedFrontendEvents: 0,
      scrubbedBackendEvents: 0,
      action: 'ignored_invalid_user'
    };
  }

  const now = nowProvider();
  const nowSql = toMySqlDateTime(now);
  const nowIso = now instanceof Date ? now.toISOString() : new Date(now).toISOString();

  try {
    return await withAnalyticsTransaction(dbPool, async (conn) => {
      // Bloquear sesiones del usuario en orden determinista para serializar contra ingesta concurrente
      await conn.query(
        `SELECT visit_session_id FROM hosting_visit_sessions WHERE user_id = ? ORDER BY visit_session_id ASC FOR UPDATE`,
        [uid]
      );

      if (!analytics) {
        const [delFrontendRes] = await conn.query(
          `DELETE FROM hosting_commercial_events
           WHERE user_id = ?
             AND event_source = 'frontend'`,
          [uid]
        );

        const [sessRes] = await conn.query(
          `UPDATE hosting_visit_sessions
           SET consent_analytics = 0,
               consent_marketing = 0,
               consent_revoked_at = COALESCE(consent_revoked_at, ?),
               session_closed_at = COALESCE(session_closed_at, ?),
               user_id = NULL,
               visitor_id = NULL,
               referral_code = NULL,
               utm_source = NULL,
               utm_medium = NULL,
               utm_campaign = NULL,
               utm_content = NULL,
               utm_term = NULL,
               campaign_id = NULL,
               adgroup_id = NULL,
               ad_id = NULL,
               has_ad_click_id = 0,
               referrer_domain = NULL,
               channel_code = 'unknown',
               video_started = 0,
               max_video_progress_pct = 0,
               max_video_position_sec = 0,
               effective_video_watch_sec = 0,
               video_completed = 0,
               max_section_depth = 0,
               cta_clicks_count = 0,
               whatsapp_clicks_count = 0,
               faq_opens_count = 0,
               outbound_clicks_count = 0,
               updated_at = NOW()
           WHERE user_id = ?`,
          [nowSql, nowSql, uid]
        );

        // Limpiar atribución y metadatos comportamentales/marketing en eventos backend preservando datos operativos
        const [backendRows] = await conn.query(
          `SELECT event_uid, metadata_json
           FROM hosting_commercial_events
           WHERE user_id = ?
             AND event_source = 'backend'
           ORDER BY id ASC
           FOR UPDATE`,
          [uid]
        );

        let scrubbedBackendEvents = 0;
        for (const row of backendRows || []) {
          const scrubbedMeta = scrubBackendEventMetadataForConsent(row.metadata_json, {
            analyticsRevoked: true,
            marketingRevoked: true,
            nowIso
          });
          await conn.query(
            `UPDATE hosting_commercial_events
             SET visit_session_id = NULL,
                 visitor_id = NULL,
                 landing_version = NULL,
                 experiment_key = NULL,
                 variant_key = NULL,
                 metadata_json = ?
             WHERE event_uid = ?
               AND event_source = 'backend'`,
            [JSON.stringify(scrubbedMeta), row.event_uid]
          );
          scrubbedBackendEvents += 1;
        }

        return {
          updatedSessions: Number(sessRes?.affectedRows || 0),
          deletedFrontendEvents: Number(delFrontendRes?.affectedRows || 0),
          scrubbedBackendEvents,
          action: 'analytics_revoked_unlinked_and_deleted'
        };
      }

      if (!marketing) {
        const [sessRes] = await conn.query(
          `UPDATE hosting_visit_sessions
           SET consent_marketing = 0,
               utm_source = NULL,
               utm_medium = NULL,
               utm_campaign = NULL,
               utm_content = NULL,
               utm_term = NULL,
               campaign_id = NULL,
               adgroup_id = NULL,
               ad_id = NULL,
               has_ad_click_id = 0,
               channel_code = CASE
                 WHEN channel_code IN ('youtube_ads', 'google_ads_unspecified', 'facebook_ads', 'instagram_ads')
                 THEN 'unknown'
                 ELSE channel_code
               END,
               updated_at = NOW()
           WHERE user_id = ?`,
          [uid]
        );

        const [backendRows] = await conn.query(
          `SELECT event_uid, metadata_json
           FROM hosting_commercial_events
           WHERE user_id = ?
             AND event_source = 'backend'
           ORDER BY id ASC
           FOR UPDATE`,
          [uid]
        );

        let scrubbedBackendEvents = 0;
        for (const row of backendRows || []) {
          const scrubbedMeta = scrubBackendEventMetadataForConsent(row.metadata_json, {
            analyticsRevoked: false,
            marketingRevoked: true,
            nowIso
          });
          await conn.query(
            `UPDATE hosting_commercial_events
             SET metadata_json = ?
             WHERE event_uid = ?
               AND event_source = 'backend'`,
            [JSON.stringify(scrubbedMeta), row.event_uid]
          );
          scrubbedBackendEvents += 1;
        }

        return {
          updatedSessions: Number(sessRes?.affectedRows || 0),
          deletedFrontendEvents: 0,
          scrubbedBackendEvents,
          action: 'marketing_revoked_scrubbed'
        };
      }

      return {
        updatedSessions: 0,
        deletedFrontendEvents: 0,
        scrubbedBackendEvents: 0,
        action: 'no_revocation_needed'
      };
    });
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') {
      return {
        updatedSessions: 0,
        deletedFrontendEvents: 0,
        scrubbedBackendEvents: 0,
        action: 'tables_not_initialized'
      };
    }
    throw err;
  }
};

export const getHostingAnalyticsRetentionPolicy = (env = process.env) => {
  const parseDays = (raw, fallback, min, max) => {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= min && n <= max) return n;
    return fallback;
  };

  const retentionDays = parseDays(
    env?.HOSTING_ANALYTICS_RETENTION_DAYS,
    DEFAULT_RETENTION_DAYS,
    MIN_RETENTION_DAYS,
    MAX_RETENTION_DAYS
  );
  const anonymousRetentionDays = Math.min(
    retentionDays,
    parseDays(
      env?.HOSTING_ANALYTICS_ANONYMOUS_RETENTION_DAYS,
      DEFAULT_ANONYMOUS_RETENTION_DAYS,
      MIN_RETENTION_DAYS,
      MAX_ANONYMOUS_RETENTION_DAYS
    )
  );

  return {
    retentionDays,
    anonymousRetentionDays,
    preservesBackendAuthoritativeEvents: true,
    preservesSessionsLinkedToBackendEvents: true
  };
};

/**
 * Purga configurable y segura de registros analíticos frontend expirados.
 * - NUNCA elimina eventos autoritativos de backend (`event_source = 'backend'`).
 * - NUNCA elimina ni rompe la FK de sesiones referenciadas por eventos `event_source = 'backend'`
 *   (en sesiones retenidas por referencia backend únicamente se limpia `visitor_id` expirado).
 */
export const purgeExpiredHostingAnalytics = async ({
  dbPool = pool,
  env = process.env,
  nowProvider = () => new Date(),
  dryRun = false
} = {}) => {
  const policy = getHostingAnalyticsRetentionPolicy(env);
  const now = nowProvider();
  const fullCutoff = toMySqlDateTime(new Date(now.getTime() - policy.retentionDays * 24 * 60 * 60 * 1000));
  const anonCutoff = toMySqlDateTime(new Date(now.getTime() - policy.anonymousRetentionDays * 24 * 60 * 60 * 1000));

  if (dryRun) {
    const [evtCountRows] = await dbPool.query(
      `SELECT COUNT(*) AS total
       FROM hosting_commercial_events
       WHERE event_source = 'frontend'
         AND (received_at < ? OR (user_id IS NULL AND received_at < ?))`,
      [fullCutoff, anonCutoff]
    );
    const [sessCountRows] = await dbPool.query(
      `SELECT COUNT(*) AS total
       FROM hosting_visit_sessions s
       WHERE (s.last_received_at < ? OR (s.user_id IS NULL AND s.last_received_at < ?))
         AND NOT EXISTS (
           SELECT 1
           FROM hosting_commercial_events hce
           WHERE hce.visit_session_id = s.visit_session_id
             AND hce.event_source = 'backend'
         )`,
      [fullCutoff, anonCutoff]
    );
    return {
      dryRun: true,
      policy,
      cutoffs: { fullCutoff, anonCutoff },
      eligibleFrontendEvents: Number(evtCountRows?.[0]?.total || 0),
      eligibleSessions: Number(sessCountRows?.[0]?.total || 0)
    };
  }

  return withAnalyticsTransaction(dbPool, async (conn) => {
    const [delEvents] = await conn.query(
      `DELETE FROM hosting_commercial_events
       WHERE event_source = 'frontend'
         AND (received_at < ? OR (user_id IS NULL AND received_at < ?))`,
      [fullCutoff, anonCutoff]
    );

    const [delSessions] = await conn.query(
      `DELETE FROM hosting_visit_sessions
       WHERE (last_received_at < ? OR (user_id IS NULL AND last_received_at < ?))
         AND NOT EXISTS (
           SELECT 1
           FROM hosting_commercial_events hce
           WHERE hce.visit_session_id = hosting_visit_sessions.visit_session_id
             AND hce.event_source = 'backend'
         )`,
      [fullCutoff, anonCutoff]
    );

    // En sesiones antiguas preservadas únicamente por estar vinculadas a eventos backend,
    // limpiar visitor_id seudonimizado del navegador sin romper la referencia comercial.
    const [scrubRetained] = await conn.query(
      `UPDATE hosting_visit_sessions
       SET visitor_id = NULL,
           updated_at = NOW()
       WHERE last_received_at < ?
         AND visitor_id IS NOT NULL
         AND EXISTS (
           SELECT 1
           FROM hosting_commercial_events hce
           WHERE hce.visit_session_id = hosting_visit_sessions.visit_session_id
             AND hce.event_source = 'backend'
         )`,
      [fullCutoff]
    );

    return {
      dryRun: false,
      policy,
      cutoffs: { fullCutoff, anonCutoff },
      deletedFrontendEvents: Number(delEvents?.affectedRows || 0),
      deletedSessions: Number(delSessions?.affectedRows || 0),
      scrubbedRetainedBackendSessions: Number(scrubRetained?.affectedRows || 0)
    };
  });
};

/**
 * Construye `event_uid` determinista (<= 100 chars) para eventos autoritativos de backend.
 */
export const buildDeterministicBackendEventUid = (eventName, { operationId = null, subscriptionId = null, userId = null } = {}) => {
  if (!BACKEND_EVENT_SET.has(eventName)) {
    throw new HostingAnalyticsError(
      `Evento backend autoritativo inválido: "${eventName}".`,
      400,
      'HOSTING_INVALID_BACKEND_EVENT'
    );
  }
  const opPart = Number.isInteger(Number(operationId)) && Number(operationId) > 0 ? `op:${Number(operationId)}` : null;
  const subPart = Number.isInteger(Number(subscriptionId)) && Number(subscriptionId) > 0 ? `sub:${Number(subscriptionId)}` : null;
  const userPart = !opPart && !subPart && Number.isInteger(Number(userId)) && Number(userId) > 0 ? `usr:${Number(userId)}` : null;

  if (!opPart && !subPart && !userPart) {
    throw new HostingAnalyticsError(
      'Se requiere al menos operationId, subscriptionId o userId para construir un event_uid determinista.',
      400,
      'HOSTING_MISSING_BACKEND_IDENTIFIER'
    );
  }

  return [eventName, opPart, subPart, userPart].filter(Boolean).join(':').slice(0, 100);
};

/**
 * Escritor interno server-only idempotente (sin INSERT IGNORE):
 * - Crea el evento autoritativo con `event_status = 'active'` y fechas comerciales originales.
 * - Si ya existe (`ER_DUP_ENTRY`), nunca crea duplicados; opcionalmente permite reactivar
 *   si había sido marcado previamente como `'reverted'`, sin alterar `occurred_at` ni `received_at`.
 */
export const recordAuthoritativeHostingEvent = async (
  {
    eventName,
    eventUid = null,
    occurredAt = null,
    reportedPurchaseDate = null,
    purchaseVerifiedAt = null,
    proActivatedAt = null,
    userId = null,
    referralCode = null,
    dreamhostOperationId = null,
    proSubscriptionId = null,
    visitSessionId = null,
    landingVersion = null,
    experimentKey = null,
    variantKey = null,
    metadata = {},
    reactivateIfReverted = false,
    updateMetadataOnDuplicate = false,
    preserveMetadataKeys = []
  },
  { dbPool = pool, nowProvider = () => new Date() } = {}
) => {
  if (!BACKEND_EVENT_SET.has(eventName)) {
    throw new HostingAnalyticsError(
      `Evento backend no permitido: "${eventName}".`,
      400,
      'HOSTING_INVALID_BACKEND_EVENT'
    );
  }

  const resolvedUid = eventUid
    ? String(eventUid).trim().slice(0, 100)
    : buildDeterministicBackendEventUid(eventName, {
        operationId: dreamhostOperationId,
        subscriptionId: proSubscriptionId,
        userId
      });

  const serverNow = nowProvider();
  const occurred = occurredAt ? new Date(occurredAt) : serverNow;
  const safeOccurred = Number.isNaN(occurred.getTime()) ? serverNow : occurred;
  const incomingMeta = isPlainObject(metadata) ? metadata : {};
  const metadataStr = JSON.stringify(incomingMeta);

  try {
    await dbPool.query(
      `INSERT INTO hosting_commercial_events (
        event_uid, event_name, event_source, event_status, status_updated_at, dedupe_key,
        occurred_at, received_at, client_occurred_at, timestamp_clamped,
        reported_purchase_date, purchase_verified_at, pro_activated_at,
        visit_session_id, visitor_id, user_id, referral_code,
        dreamhost_operation_id, pro_subscription_id,
        page_path, landing_version, experiment_key, variant_key,
        element_key, numeric_value, metadata_json
      ) VALUES (?, ?, 'backend', 'active', NULL, NULL, ?, ?, NULL, 0, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL, ?)`,
      [
        resolvedUid,
        eventName,
        toMySqlDateTime(safeOccurred),
        toMySqlDateTime(serverNow),
        reportedPurchaseDate || null,
        purchaseVerifiedAt ? toMySqlDateTime(new Date(purchaseVerifiedAt)) : null,
        proActivatedAt ? toMySqlDateTime(new Date(proActivatedAt)) : null,
        visitSessionId || null,
        userId || null,
        referralCode || null,
        dreamhostOperationId || null,
        proSubscriptionId || null,
        landingVersion || null,
        experimentKey || null,
        variantKey || null,
        metadataStr
      ]
    );

    return {
      recorded: true,
      deduplicated: false,
      reactivated: false,
      metadataUpdated: false,
      eventUid: resolvedUid
    };
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }

    if (reactivateIfReverted || updateMetadataOnDuplicate) {
      const [existingRows] = await dbPool.query(
        `SELECT event_uid, event_status, metadata_json
         FROM hosting_commercial_events
         WHERE event_uid = ? AND event_source = 'backend'
         LIMIT 1`,
        [resolvedUid]
      );

      if (existingRows && existingRows.length > 0) {
        const existingRow = existingRows[0];
        let existingMeta = {};
        try {
          existingMeta =
            typeof existingRow.metadata_json === 'string'
              ? JSON.parse(existingRow.metadata_json)
              : isPlainObject(existingRow.metadata_json)
                ? existingRow.metadata_json
                : {};
        } catch {
          existingMeta = {};
        }

        let mergedMeta = { ...existingMeta, ...incomingMeta };
        for (const key of preserveMetadataKeys) {
          if (existingMeta[key] !== undefined && existingMeta[key] !== null) {
            mergedMeta[key] = existingMeta[key];
          }
        }
        // Nunca recuperar datos de marketing/atribución si el evento ya fue depurado por revocación de consentimiento
        if (existingMeta.consentAnalyticsRevoked === true || existingMeta.consentMarketingRevoked === true) {
          mergedMeta = scrubBackendEventMetadataForConsent(mergedMeta, {
            analyticsRevoked: existingMeta.consentAnalyticsRevoked === true,
            marketingRevoked: existingMeta.consentMarketingRevoked === true,
            nowIso: serverNow.toISOString()
          });
        }
        const mergedMetaStr = JSON.stringify(mergedMeta);

        if (reactivateIfReverted && existingRow.event_status === 'reverted') {
          const [upd] = await dbPool.query(
            `UPDATE hosting_commercial_events
             SET event_status = 'active',
                 status_updated_at = ?,
                 metadata_json = ?
             WHERE event_uid = ?
               AND event_source = 'backend'
               AND event_status = 'reverted'`,
            [toMySqlDateTime(serverNow), mergedMetaStr, resolvedUid]
          );
          if (Number(upd?.affectedRows || 0) > 0) {
            return {
              recorded: false,
              deduplicated: true,
              reactivated: true,
              metadataUpdated: true,
              eventUid: resolvedUid
            };
          }
        }

        if (updateMetadataOnDuplicate && existingRow.event_status === 'active') {
          await dbPool.query(
            `UPDATE hosting_commercial_events
             SET metadata_json = ?
             WHERE event_uid = ?
               AND event_source = 'backend'
               AND event_status = 'active'`,
            [mergedMetaStr, resolvedUid]
          );
          return {
            recorded: false,
            deduplicated: true,
            reactivated: false,
            metadataUpdated: true,
            eventUid: resolvedUid
          };
        }
      }
    }

    return {
      recorded: false,
      deduplicated: true,
      reactivated: false,
      metadataUpdated: false,
      eventUid: resolvedUid
    };
  }
};

/**
 * Marca un evento autoritativo backend como `reverted` sin borrar el historial de auditoría
 * (ej. cuando una operación DreamHost verificada se rechaza/cancela o se desvincula el Plan PRO).
 */
export const revertAuthoritativeHostingEvent = async (
  { eventUid, metadataPatch = null },
  { dbPool = pool, nowProvider = () => new Date() } = {}
) => {
  if (!eventUid) return { reverted: false };
  const nowSql = toMySqlDateTime(nowProvider());

  const [rows] = await dbPool.query(
    `SELECT event_uid, event_status, metadata_json
     FROM hosting_commercial_events
     WHERE event_uid = ? AND event_source = 'backend'
     LIMIT 1`,
    [String(eventUid).slice(0, 100)]
  );

  if (!rows || rows.length === 0) {
    return { reverted: false, reason: 'event_not_found' };
  }

  let nextMeta = {};
  try {
    const existing = rows[0].metadata_json;
    nextMeta = typeof existing === 'string' ? JSON.parse(existing) : (isPlainObject(existing) ? existing : {});
  } catch {
    nextMeta = {};
  }
  if (isPlainObject(metadataPatch)) {
    nextMeta = { ...nextMeta, ...metadataPatch };
  }

  const [upd] = await dbPool.query(
    `UPDATE hosting_commercial_events
     SET event_status = 'reverted',
         status_updated_at = ?,
         metadata_json = ?
     WHERE event_uid = ? AND event_source = 'backend'`,
    [nowSql, JSON.stringify(nextMeta), String(eventUid).slice(0, 100)]
  );

  return {
    reverted: Number(upd?.affectedRows || 0) > 0,
    alreadyReverted: rows[0].event_status === 'reverted',
    eventUid
  };
};
