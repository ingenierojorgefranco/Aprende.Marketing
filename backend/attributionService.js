import pool from './db.js';

/**
 * Lista explícita de parámetros de adquisición permitidos (Fase 1A).
 * Nunca se almacenan URLs completas ni parámetros fuera de esta lista.
 */
export const ALLOWED_ATTRIBUTION_PARAMS = Object.freeze([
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
  'fbclid'
]);

export const AD_CLICK_ID_PARAMS = Object.freeze([
  'gclid',
  'gbraid',
  'wbraid',
  'fbclid'
]);

export const CHANNEL_CODES = Object.freeze({
  YOUTUBE_ADS: 'youtube_ads',
  GOOGLE_ADS_UNSPECIFIED: 'google_ads_unspecified',
  FACEBOOK_ADS: 'facebook_ads',
  INSTAGRAM_ADS: 'instagram_ads',
  YOUTUBE_ORGANIC: 'youtube_organic',
  FACEBOOK_ORGANIC: 'facebook_organic',
  INSTAGRAM_ORGANIC: 'instagram_organic',
  WHATSAPP: 'whatsapp',
  OTHER_REFERRAL: 'other_referral',
  DIRECT: 'direct',
  UNKNOWN: 'unknown'
});

export const PAID_CHANNEL_SET = new Set([
  CHANNEL_CODES.YOUTUBE_ADS,
  CHANNEL_CODES.GOOGLE_ADS_UNSPECIFIED,
  CHANNEL_CODES.FACEBOOK_ADS,
  CHANNEL_CODES.INSTAGRAM_ADS
]);

export const isPaidChannel = (channel) => Boolean(channel && PAID_CHANNEL_SET.has(channel));

export const CHANNEL_LABELS = Object.freeze({
  [CHANNEL_CODES.YOUTUBE_ADS]: 'YouTube Ads',
  [CHANNEL_CODES.GOOGLE_ADS_UNSPECIFIED]: 'Google Ads (origen no especificado)',
  [CHANNEL_CODES.FACEBOOK_ADS]: 'Facebook Ads',
  [CHANNEL_CODES.INSTAGRAM_ADS]: 'Instagram Ads',
  [CHANNEL_CODES.YOUTUBE_ORGANIC]: 'YouTube orgánico',
  [CHANNEL_CODES.FACEBOOK_ORGANIC]: 'Facebook orgánico',
  [CHANNEL_CODES.INSTAGRAM_ORGANIC]: 'Instagram orgánico',
  [CHANNEL_CODES.WHATSAPP]: 'WhatsApp',
  [CHANNEL_CODES.OTHER_REFERRAL]: 'Otros referentes',
  [CHANNEL_CODES.DIRECT]: 'Tráfico directo',
  [CHANNEL_CODES.UNKNOWN]: 'Origen desconocido'
});

export const ALLOWED_CONSENT_STATUSES = Object.freeze([
  'granted',
  'denied',
  'pending',
  'unknown'
]);

export const DIAGNOSTIC_STATES = Object.freeze({
  CAPTURED: 'captured',
  NO_CONSENT: 'no_consent',
  NO_ATTRIBUTION: 'no_attribution',
  PERSISTENCE_ERROR: 'persistence_error',
  LEGACY_USER: 'legacy_user'
});

const INTERNAL_DOMAINS = [
  'aprende.marketing',
  'plataformadeventa.com',
  'generatorlanding.com',
  'localhost',
  '127.0.0.1'
];

const PARAM_MAX_LENGTHS = Object.freeze({
  utm_source: 150,
  utm_medium: 150,
  utm_campaign: 255,
  utm_content: 255,
  utm_term: 255,
  utm_id: 150,
  campaign_id: 150,
  adgroup_id: 150,
  ad_id: 150,
  gclid: 255,
  gbraid: 255,
  wbraid: 255,
  fbclid: 255
});

const PAID_MEDIUM_EXACT = new Set([
  'cpc',
  'ppc',
  'paid',
  'paid_social',
  'paidsocial',
  'paid-social',
  'paid_video',
  'paidvideo',
  'paid-video',
  'video_ads',
  'videoads',
  'display',
  'cpm',
  'cpv',
  'ads',
  'ad',
  'sponsored',
  'retargeting',
  'performance',
  'pmax',
  'youtube_ads',
  'youtubeads',
  'google_ads',
  'googleads',
  'meta_ads',
  'metaads',
  'fb_ads',
  'facebook_ads',
  'ig_ads',
  'instagram_ads'
]);

const EMAIL_LIKE_REGEX = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const CONTROL_CHARS_REGEX = /[\x00-\x1F\x7F]/g;
const SAFE_CLICK_ID_REGEX = /^[A-Za-z0-9._~:/+-]+$/;
const DOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Normaliza y valida el estado de consentimiento.
 */
export const normalizeConsentStatus = (raw) => {
  if (typeof raw !== 'string') return 'unknown';
  const normalized = raw.trim().toLowerCase();
  if (ALLOWED_CONSENT_STATUSES.includes(normalized)) return normalized;
  return 'unknown';
};

/**
 * Sanitiza un parámetro de adquisición de la lista permitida.
 * Descarta valores vacíos, URLs completas o textos con aspecto de correo/credencial.
 */
export const sanitizeParamValue = (key, rawValue) => {
  if (!ALLOWED_ATTRIBUTION_PARAMS.includes(key)) return null;
  if (rawValue === null || rawValue === undefined) return null;
  if (typeof rawValue !== 'string' && typeof rawValue !== 'number') return null;

  let clean = String(rawValue).replace(CONTROL_CHARS_REGEX, '').trim();
  if (!clean) return null;

  if (/^https?:\/\//i.test(clean) || clean.includes('://') || EMAIL_LIKE_REGEX.test(clean) || clean.includes('@')) {
    return null;
  }

  if (AD_CLICK_ID_PARAMS.includes(key)) {
    if (!SAFE_CLICK_ID_REGEX.test(clean)) return null;
  } else {
    clean = clean.replace(/[<>"]/g, '').trim();
  }

  const maxLen = PARAM_MAX_LENGTHS[key] || 150;
  if (!clean) return null;
  return clean.slice(0, maxLen);
};

/**
 * Sanitiza la página de entrada guardando únicamente la ruta (pathname).
 */
export const sanitizeLandingPage = (rawPath) => {
  if (typeof rawPath !== 'string') return null;
  let clean = rawPath.replace(CONTROL_CHARS_REGEX, '').trim();
  if (!clean) return null;

  if (/^https?:\/\//i.test(clean)) {
    try {
      clean = new URL(clean).pathname || '/';
    } catch {
      return null;
    }
  }

  clean = clean.split('?')[0].split('#')[0].trim();
  if (!clean) return '/';
  if (!clean.startsWith('/')) clean = `/${clean}`;
  clean = clean.replace(/\/{2,}/g, '/');

  if (EMAIL_LIKE_REGEX.test(clean) || clean.includes('@')) {
    return null;
  }

  return clean.slice(0, 255);
};

/**
 * Extrae y valida exclusivamente el dominio referente (sin ruta ni query string).
 */
export const sanitizeReferrerDomain = (rawReferrer) => {
  if (typeof rawReferrer !== 'string') return null;
  const trimmed = rawReferrer.replace(CONTROL_CHARS_REGEX, '').trim();
  if (!trimmed) return null;

  let hostname = '';
  try {
    const parsed = /^https?:\/\//i.test(trimmed) ? new URL(trimmed) : new URL(`https://${trimmed}`);
    hostname = (parsed.hostname || '').toLowerCase().trim();
  } catch {
    return null;
  }

  hostname = hostname.replace(/^www\./, '');
  if (!hostname || !DOMAIN_REGEX.test(hostname)) return null;

  if (INTERNAL_DOMAINS.some((d) => hostname === d || hostname.endsWith(`.${d}`))) {
    return null;
  }

  return hostname.slice(0, 255);
};

/**
 * Convierte una fecha ISO a objeto Date válido (o null si inválida o fuera de rango razonable).
 */
export const sanitizeDate = (rawDate) => {
  if (!rawDate) return null;
  const date = rawDate instanceof Date ? rawDate : new Date(rawDate);
  if (Number.isNaN(date.getTime())) return null;

  const now = Date.now();
  const minValid = new Date('2020-01-01T00:00:00.000Z').getTime();
  const maxValid = now + 5 * 60 * 1000;
  if (date.getTime() < minValid || date.getTime() > maxValid) {
    return null;
  }
  return date;
};

/**
 * Formatea un Date a formato MySQL DATETIME UTC (YYYY-MM-DD HH:MM:SS).
 */
export const toMySqlDateTime = (date) => {
  if (!date) return null;
  const d = date instanceof Date ? date : sanitizeDate(date);
  if (!d) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
};

/**
 * Sanitiza un objeto de toque aplicando la lista blanca estricta.
 */
export const sanitizeTouch = (rawTouch) => {
  if (!rawTouch || typeof rawTouch !== 'object' || Array.isArray(rawTouch)) {
    return null;
  }

  const sanitized = {};
  for (const key of ALLOWED_ATTRIBUTION_PARAMS) {
    sanitized[key] = sanitizeParamValue(key, rawTouch[key]);
  }

  sanitized.landing_page = sanitizeLandingPage(rawTouch.landing_page ?? rawTouch.landingPage);
  sanitized.referrer_domain = sanitizeReferrerDomain(rawTouch.referrer_domain ?? rawTouch.referrerDomain);
  sanitized.visited_at = sanitizeDate(rawTouch.visited_at ?? rawTouch.visitedAt ?? rawTouch.first_visit_at ?? rawTouch.firstVisitAt);

  const hasAnyField =
    ALLOWED_ATTRIBUTION_PARAMS.some((k) => sanitized[k] !== null) ||
    sanitized.landing_page !== null ||
    sanitized.referrer_domain !== null;

  return hasAnyField ? sanitized : null;
};

/**
 * Indica si un toque sanitizado contiene señales identificables de origen.
 */
export const hasIdentifiableSignals = (touch) => {
  if (!touch) return false;
  if (touch.referrer_domain) return true;
  return ALLOWED_ATTRIBUTION_PARAMS.some((k) => Boolean(touch[k]));
};

const isPaidMedium = (medium) => {
  if (!medium) return false;
  if (PAID_MEDIUM_EXACT.has(medium)) return true;
  return (
    medium.includes('paid') ||
    medium.includes('cpc') ||
    medium.includes('ppc') ||
    medium.includes('cpv') ||
    medium.includes('cpm') ||
    medium.endsWith('_ads') ||
    medium.endsWith('-ads')
  );
};

const isYouTubeDomain = (domain) =>
  Boolean(domain) &&
  (domain === 'youtube.com' || domain === 'youtu.be' || domain.endsWith('.youtube.com'));

const isFacebookDomain = (domain) =>
  Boolean(domain) &&
  (domain === 'facebook.com' ||
    domain === 'fb.com' ||
    domain.endsWith('.facebook.com') ||
    domain.endsWith('.fb.com'));

const isInstagramDomain = (domain) =>
  Boolean(domain) &&
  (domain === 'instagram.com' || domain.endsWith('.instagram.com'));

const isWhatsAppDomain = (domain) =>
  Boolean(domain) &&
  (domain === 'wa.me' || domain === 'whatsapp.com' || domain.endsWith('.whatsapp.com'));

const isYouTubeSource = (source) =>
  Boolean(source) &&
  (source === 'youtube' ||
    source === 'yt' ||
    source === 'youtube_ads' ||
    source === 'youtube-ads' ||
    source === 'yt_ads' ||
    source === 'yt-ads' ||
    source === 'youtube.com' ||
    source === 'youtu.be');

const isGoogleSource = (source) =>
  Boolean(source) &&
  (source === 'google' ||
    source === 'google_ads' ||
    source === 'google-ads' ||
    source === 'googleads' ||
    source === 'adwords' ||
    source === 'gads');

const isInstagramSource = (source) =>
  Boolean(source) &&
  (source === 'instagram' ||
    source === 'ig' ||
    source === 'insta' ||
    source === 'instagram_ads' ||
    source === 'instagram-ads' ||
    source === 'ig_ads' ||
    source === 'ig-ads' ||
    source === 'instagram.com');

const isFacebookSource = (source) =>
  Boolean(source) &&
  (source === 'facebook' ||
    source === 'fb' ||
    source === 'facebook_ads' ||
    source === 'facebook-ads' ||
    source === 'fb_ads' ||
    source === 'fb-ads' ||
    source === 'meta' ||
    source === 'meta_ads' ||
    source === 'meta-ads' ||
    source === 'facebook.com' ||
    source === 'fb.com');

const isWhatsAppSource = (source) =>
  Boolean(source) &&
  (source === 'whatsapp' ||
    source === 'wa' ||
    source === 'wsp' ||
    source === 'whatsapp_group' ||
    source === 'whatsapp_channel');

const isExplicitlyPaidSource = (source) =>
  Boolean(source) &&
  (source.endsWith('_ads') ||
    source.endsWith('-ads') ||
    source === 'googleads' ||
    source === 'adwords' ||
    source === 'gads' ||
    source === 'metaads' ||
    source === 'youtubeads');

/**
 * Clasifica un toque sanitizado en uno de los canales definidos en Fase 1A.
 */
export const classifyChannel = (touch) => {
  if (!touch) return CHANNEL_CODES.UNKNOWN;

  const source = (touch.utm_source || '').toLowerCase().trim();
  const medium = (touch.utm_medium || '').toLowerCase().trim();
  const ref = (touch.referrer_domain || '').toLowerCase().trim();
  const hasGoogleClickId = Boolean(touch.gclid || touch.gbraid || touch.wbraid);
  const hasFbClickId = Boolean(touch.fbclid);
  const paidMedium = isPaidMedium(medium);
  const paidSource = isExplicitlyPaidSource(source);

  const mediumIndicatesYouTube =
    medium.includes('youtube') ||
    medium === 'yt' ||
    medium === 'yt_ads' ||
    medium === 'paid_video' ||
    medium === 'video_ads' ||
    medium === 'cpv';

  if (
    (isYouTubeSource(source) && (paidMedium || paidSource || hasGoogleClickId)) ||
    (isGoogleSource(source) && (mediumIndicatesYouTube || isYouTubeDomain(ref)) && (paidMedium || paidSource || hasGoogleClickId)) ||
    (hasGoogleClickId && (isYouTubeDomain(ref) || mediumIndicatesYouTube))
  ) {
    return CHANNEL_CODES.YOUTUBE_ADS;
  }

  if (hasGoogleClickId || (isGoogleSource(source) && (paidMedium || paidSource))) {
    return CHANNEL_CODES.GOOGLE_ADS_UNSPECIFIED;
  }

  if (
    (isInstagramSource(source) && (paidMedium || paidSource)) ||
    (hasFbClickId && isInstagramDomain(ref) && paidMedium)
  ) {
    return CHANNEL_CODES.INSTAGRAM_ADS;
  }

  if (
    (isFacebookSource(source) && (paidMedium || paidSource)) ||
    (hasFbClickId && isFacebookDomain(ref) && paidMedium)
  ) {
    return CHANNEL_CODES.FACEBOOK_ADS;
  }

  if (isWhatsAppSource(source) || medium === 'whatsapp' || medium === 'wa' || isWhatsAppDomain(ref)) {
    return CHANNEL_CODES.WHATSAPP;
  }

  if (isYouTubeSource(source) || isYouTubeDomain(ref)) {
    return CHANNEL_CODES.YOUTUBE_ORGANIC;
  }

  if (isInstagramSource(source) || isInstagramDomain(ref)) {
    return CHANNEL_CODES.INSTAGRAM_ORGANIC;
  }

  if (isFacebookSource(source) || isFacebookDomain(ref)) {
    return CHANNEL_CODES.FACEBOOK_ORGANIC;
  }

  if (ref || source) {
    return CHANNEL_CODES.OTHER_REFERRAL;
  }

  if (hasFbClickId || touch.utm_medium || touch.utm_campaign || touch.campaign_id || touch.adgroup_id || touch.ad_id) {
    return CHANNEL_CODES.UNKNOWN;
  }

  if (touch.landing_page) {
    return CHANNEL_CODES.DIRECT;
  }

  return CHANNEL_CODES.UNKNOWN;
};

/**
 * Normaliza un payload de atribución con coexistencia estricta de:
 * - first_touch (primer origen observado)
 * - last_paid_touch (último contacto publicitario de pago, nunca sobrescrito por orgánico/WhatsApp/directo)
 * - last_touch (último origen identificable, nunca sobrescrito por directo)
 */
export const buildAttributionRecord = (rawPayload) => {
  const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};

  const consentStatus = normalizeConsentStatus(
    payload.consentStatus ?? payload.consent_status
  );
  const consentUpdatedAt = sanitizeDate(
    payload.consentUpdatedAt ?? payload.consent_updated_at
  );
  const consentPolicyVersion =
    typeof (payload.consentPolicyVersion ?? payload.consent_policy_version) === 'string'
      ? String(payload.consentPolicyVersion ?? payload.consent_policy_version)
          .replace(CONTROL_CHARS_REGEX, '')
          .trim()
          .slice(0, 30) || null
      : null;

  if (consentStatus !== 'granted') {
    return {
      acquisition_channel: CHANNEL_CODES.UNKNOWN,
      first_touch_channel: CHANNEL_CODES.UNKNOWN,
      last_touch_channel: CHANNEL_CODES.UNKNOWN,
      last_paid_touch_channel: null,
      consent_status: consentStatus,
      consent_updated_at: consentUpdatedAt,
      consent_policy_version: consentPolicyVersion,
      first_touch: null,
      last_touch: null,
      last_paid_touch: null
    };
  }

  let firstTouch = sanitizeTouch(payload.firstTouch ?? payload.first_touch);
  let lastTouch = sanitizeTouch(payload.lastTouch ?? payload.last_touch);
  let rawLastPaid = sanitizeTouch(payload.lastPaidTouch ?? payload.last_paid_touch);

  if (!firstTouch && lastTouch) {
    firstTouch = { ...lastTouch };
  }
  if (firstTouch && !lastTouch) {
    lastTouch = { ...firstTouch };
  }

  // Una visita directa posterior NO borra un origen identificable previo
  if (firstTouch && lastTouch && hasIdentifiableSignals(firstTouch) && !hasIdentifiableSignals(lastTouch)) {
    lastTouch = { ...firstTouch };
  }

  const firstTouchChannel = classifyChannel(firstTouch);
  const lastTouchChannel = classifyChannel(lastTouch);

  // Resolver last_paid_touch estrictamente a partir de contactos clasificados como publicidad de pago
  let lastPaidTouch = null;
  let lastPaidTouchChannel = null;

  if (rawLastPaid) {
    const candidateChannel = classifyChannel(rawLastPaid);
    if (isPaidChannel(candidateChannel)) {
      lastPaidTouch = rawLastPaid;
      lastPaidTouchChannel = candidateChannel;
    }
  }

  // Si lastTouch es de pago, garantiza coherencia como último contacto publicitario
  if (isPaidChannel(lastTouchChannel)) {
    const lastTs = lastTouch?.visited_at ? lastTouch.visited_at.getTime() : 0;
    const paidTs = lastPaidTouch?.visited_at ? lastPaidTouch.visited_at.getTime() : -1;
    if (!lastPaidTouch || lastTs >= paidTs) {
      lastPaidTouch = { ...lastTouch };
      lastPaidTouchChannel = lastTouchChannel;
    }
  }

  // Si aún no hay lastPaidTouch pero firstTouch sí fue de pago, conservarlo
  if (!lastPaidTouch && isPaidChannel(firstTouchChannel)) {
    lastPaidTouch = { ...firstTouch };
    lastPaidTouchChannel = firstTouchChannel;
  }

  // Canal principal de adquisición: prioriza first_touch; si fue directo/desconocido,
  // promueve last_paid_touch o last_touch identificable.
  let acquisitionChannel = firstTouchChannel;
  if (firstTouchChannel === CHANNEL_CODES.DIRECT || firstTouchChannel === CHANNEL_CODES.UNKNOWN) {
    if (lastPaidTouchChannel) {
      acquisitionChannel = lastPaidTouchChannel;
    } else if (lastTouchChannel !== CHANNEL_CODES.DIRECT && lastTouchChannel !== CHANNEL_CODES.UNKNOWN) {
      acquisitionChannel = lastTouchChannel;
    }
  }

  return {
    acquisition_channel: acquisitionChannel,
    first_touch_channel: firstTouchChannel,
    last_touch_channel: lastTouchChannel,
    last_paid_touch_channel: lastPaidTouchChannel,
    consent_status: consentStatus,
    consent_updated_at: consentUpdatedAt || new Date(),
    consent_policy_version: consentPolicyVersion,
    first_touch: firstTouch,
    last_touch: lastTouch,
    last_paid_touch: lastPaidTouch
  };
};

/**
 * Guarda la atribución de un usuario recién registrado en `user_attribution`.
 * Idempotente: la clave única sobre `user_id` evita duplicados y preserva el registro inicial.
 */
export const saveUserAttribution = async (userId, rawAttributionPayload) => {
  if (!userId) return null;

  const record = buildAttributionRecord(rawAttributionPayload);
  const ft = record.first_touch || {};
  const lt = record.last_touch || {};
  const lpt = record.last_paid_touch || {};

  const sql = `
    INSERT INTO user_attribution (
      user_id,
      acquisition_channel,
      first_touch_channel,
      last_touch_channel,
      last_paid_touch_channel,
      consent_status,
      consent_updated_at,
      consent_policy_version,
      first_utm_source,
      first_utm_medium,
      first_utm_campaign,
      first_utm_content,
      first_utm_term,
      first_utm_id,
      first_campaign_id,
      first_adgroup_id,
      first_ad_id,
      first_gclid,
      first_gbraid,
      first_wbraid,
      first_fbclid,
      first_landing_page,
      first_referrer_domain,
      first_visit_at,
      last_utm_source,
      last_utm_medium,
      last_utm_campaign,
      last_utm_content,
      last_utm_term,
      last_utm_id,
      last_campaign_id,
      last_adgroup_id,
      last_ad_id,
      last_gclid,
      last_gbraid,
      last_wbraid,
      last_fbclid,
      last_landing_page,
      last_referrer_domain,
      last_visit_at,
      last_paid_utm_source,
      last_paid_utm_medium,
      last_paid_utm_campaign,
      last_paid_utm_content,
      last_paid_utm_term,
      last_paid_utm_id,
      last_paid_campaign_id,
      last_paid_adgroup_id,
      last_paid_ad_id,
      last_paid_gclid,
      last_paid_gbraid,
      last_paid_wbraid,
      last_paid_fbclid,
      last_paid_landing_page,
      last_paid_referrer_domain,
      last_paid_visit_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )
    ON DUPLICATE KEY UPDATE updated_at = updated_at
  `;

  const params = [
    userId,
    record.acquisition_channel,
    record.first_touch_channel,
    record.last_touch_channel,
    record.last_paid_touch_channel,
    record.consent_status,
    toMySqlDateTime(record.consent_updated_at),
    record.consent_policy_version,
    ft.utm_source || null,
    ft.utm_medium || null,
    ft.utm_campaign || null,
    ft.utm_content || null,
    ft.utm_term || null,
    ft.utm_id || null,
    ft.campaign_id || null,
    ft.adgroup_id || null,
    ft.ad_id || null,
    ft.gclid || null,
    ft.gbraid || null,
    ft.wbraid || null,
    ft.fbclid || null,
    ft.landing_page || null,
    ft.referrer_domain || null,
    toMySqlDateTime(ft.visited_at),
    lt.utm_source || null,
    lt.utm_medium || null,
    lt.utm_campaign || null,
    lt.utm_content || null,
    lt.utm_term || null,
    lt.utm_id || null,
    lt.campaign_id || null,
    lt.adgroup_id || null,
    lt.ad_id || null,
    lt.gclid || null,
    lt.gbraid || null,
    lt.wbraid || null,
    lt.fbclid || null,
    lt.landing_page || null,
    lt.referrer_domain || null,
    toMySqlDateTime(lt.visited_at),
    lpt.utm_source || null,
    lpt.utm_medium || null,
    lpt.utm_campaign || null,
    lpt.utm_content || null,
    lpt.utm_term || null,
    lpt.utm_id || null,
    lpt.campaign_id || null,
    lpt.adgroup_id || null,
    lpt.ad_id || null,
    lpt.gclid || null,
    lpt.gbraid || null,
    lpt.wbraid || null,
    lpt.fbclid || null,
    lpt.landing_page || null,
    lpt.referrer_domain || null,
    toMySqlDateTime(lpt.visited_at)
  ];

  await pool.query(sql, params);
  return record;
};

/**
 * Actualiza o revoca el consentimiento publicitario de un usuario autenticado después del registro.
 *
 * Si marketing === false (revocación o rechazo):
 * - Marca consent_status = 'denied' y registra revoked_at.
 * - Elimina (pone a NULL) todos los identificadores publicitarios y de campaña en
 *   first_touch, last_touch y last_paid_touch, y resetea los canales a 'unknown' / NULL.
 *
 * Si marketing === true:
 * - Marca consent_status = 'granted' y consent_updated_at sin fabricar datos retroactivos.
 */
export const updateUserConsentAttribution = async (
  userId,
  { marketing = false, policyVersion = null } = {}
) => {
  if (!userId) return null;

  const cleanVersion =
    typeof policyVersion === 'string'
      ? policyVersion.replace(CONTROL_CHARS_REGEX, '').trim().slice(0, 30) || null
      : null;
  const nowSql = toMySqlDateTime(new Date());

  if (!marketing) {
    const revokeSql = `
      INSERT INTO user_attribution (
        user_id,
        acquisition_channel,
        first_touch_channel,
        last_touch_channel,
        last_paid_touch_channel,
        consent_status,
        consent_updated_at,
        consent_policy_version,
        revoked_at
      ) VALUES (?, 'unknown', 'unknown', 'unknown', NULL, 'denied', ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        acquisition_channel = 'unknown',
        first_touch_channel = 'unknown',
        last_touch_channel = 'unknown',
        last_paid_touch_channel = NULL,
        consent_status = 'denied',
        consent_updated_at = VALUES(consent_updated_at),
        consent_policy_version = COALESCE(VALUES(consent_policy_version), consent_policy_version),
        revoked_at = VALUES(revoked_at),
        first_utm_source = NULL,
        first_utm_medium = NULL,
        first_utm_campaign = NULL,
        first_utm_content = NULL,
        first_utm_term = NULL,
        first_utm_id = NULL,
        first_campaign_id = NULL,
        first_adgroup_id = NULL,
        first_ad_id = NULL,
        first_gclid = NULL,
        first_gbraid = NULL,
        first_wbraid = NULL,
        first_fbclid = NULL,
        first_landing_page = NULL,
        first_referrer_domain = NULL,
        first_visit_at = NULL,
        last_utm_source = NULL,
        last_utm_medium = NULL,
        last_utm_campaign = NULL,
        last_utm_content = NULL,
        last_utm_term = NULL,
        last_utm_id = NULL,
        last_campaign_id = NULL,
        last_adgroup_id = NULL,
        last_ad_id = NULL,
        last_gclid = NULL,
        last_gbraid = NULL,
        last_wbraid = NULL,
        last_fbclid = NULL,
        last_landing_page = NULL,
        last_referrer_domain = NULL,
        last_visit_at = NULL,
        last_paid_utm_source = NULL,
        last_paid_utm_medium = NULL,
        last_paid_utm_campaign = NULL,
        last_paid_utm_content = NULL,
        last_paid_utm_term = NULL,
        last_paid_utm_id = NULL,
        last_paid_campaign_id = NULL,
        last_paid_adgroup_id = NULL,
        last_paid_ad_id = NULL,
        last_paid_gclid = NULL,
        last_paid_gbraid = NULL,
        last_paid_wbraid = NULL,
        last_paid_fbclid = NULL,
        last_paid_landing_page = NULL,
        last_paid_referrer_domain = NULL,
        last_paid_visit_at = NULL
    `;

    await pool.query(revokeSql, [userId, nowSql, cleanVersion, nowSql]);
    return {
      consentStatus: 'denied',
      identifiersPurged: true,
      updatedAt: nowSql
    };
  }

  const grantSql = `
    INSERT INTO user_attribution (
      user_id,
      acquisition_channel,
      first_touch_channel,
      last_touch_channel,
      last_paid_touch_channel,
      consent_status,
      consent_updated_at,
      consent_policy_version,
      revoked_at
    ) VALUES (?, 'unknown', 'unknown', 'unknown', NULL, 'granted', ?, ?, NULL)
    ON DUPLICATE KEY UPDATE
      consent_status = 'granted',
      consent_updated_at = VALUES(consent_updated_at),
      consent_policy_version = COALESCE(VALUES(consent_policy_version), consent_policy_version),
      revoked_at = NULL
  `;

  await pool.query(grantSql, [userId, nowSql, cleanVersion]);
  return {
    consentStatus: 'granted',
    identifiersPurged: false,
    updatedAt: nowSql
  };
};

/**
 * Registra un diagnóstico seguro (sin PII ni identificadores publicitarios) cuando falla
 * la persistencia de atribución en el registro, sin bloquear nunca el alta del usuario.
 */
export const recordAttributionPersistenceDiagnostic = async (
  userId,
  error,
  rawAttributionPayload
) => {
  const safeErrorCode =
    typeof error?.code === 'string'
      ? error.code.replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 64)
      : 'PERSISTENCE_ERROR';
  const safeErrno = typeof error?.errno === 'number' ? error.errno : null;
  const safeConsent = normalizeConsentStatus(
    rawAttributionPayload?.consentStatus ?? rawAttributionPayload?.consent_status
  );

  // Log estructurado libre de datos sensibles (sin email, nombre, click IDs, UTMs ni URLs)
  console.error(
    `[ATTRIBUTION_DIAGNOSTIC] state=${DIAGNOSTIC_STATES.PERSISTENCE_ERROR} user_id=${userId} code=${safeErrorCode} errno=${safeErrno ?? 'N/A'} consent=${safeConsent}`
  );

  try {
    await pool.query(
      `INSERT INTO system_activity_logs (user_id, user_name, action_type, entity_type, entity_id, details)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        userId || null,
        'Sistema',
        'ATTRIBUTION_PERSISTENCE_ERROR',
        'user_attribution',
        String(userId),
        JSON.stringify({
          diagnosticState: DIAGNOSTIC_STATES.PERSISTENCE_ERROR,
          errorCode: safeErrorCode,
          errno: safeErrno,
          stage: 'register',
          hasPayload: Boolean(rawAttributionPayload && typeof rawAttributionPayload === 'object'),
          consentStatus: safeConsent
        })
      ]
    );
  } catch (logErr) {
    // No bloquear ni propagar si también fallara el log
    console.error(
      `[ATTRIBUTION_DIAGNOSTIC] log_write_failed user_id=${userId} code=${logErr?.code || 'UNKNOWN'}`
    );
  }
};

/**
 * Formatea una fila de `user_attribution` para su visualización administrativa (solo lectura).
 */
export const formatAttributionRow = (row) => {
  if (!row) return null;

  const hasLastPaid = Boolean(
    row.last_paid_touch_channel ||
      row.last_paid_utm_source ||
      row.last_paid_campaign_id ||
      row.last_paid_gclid ||
      row.last_paid_gbraid ||
      row.last_paid_wbraid ||
      row.last_paid_fbclid
  );

  return {
    id: row.id,
    userId: row.user_id,
    acquisitionChannel: row.acquisition_channel || CHANNEL_CODES.UNKNOWN,
    acquisitionChannelLabel: CHANNEL_LABELS[row.acquisition_channel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
    firstTouchChannel: row.first_touch_channel || CHANNEL_CODES.UNKNOWN,
    firstTouchChannelLabel: CHANNEL_LABELS[row.first_touch_channel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
    lastTouchChannel: row.last_touch_channel || CHANNEL_CODES.UNKNOWN,
    lastTouchChannelLabel: CHANNEL_LABELS[row.last_touch_channel] || CHANNEL_LABELS[CHANNEL_CODES.UNKNOWN],
    lastPaidTouchChannel: row.last_paid_touch_channel || null,
    lastPaidTouchChannelLabel: row.last_paid_touch_channel
      ? (CHANNEL_LABELS[row.last_paid_touch_channel] || row.last_paid_touch_channel)
      : null,
    consentStatus: row.consent_status || 'unknown',
    consentUpdatedAt: row.consent_updated_at || null,
    consentPolicyVersion: row.consent_policy_version || null,
    revokedAt: row.revoked_at || null,
    firstTouch: {
      utm_source: row.first_utm_source || null,
      utm_medium: row.first_utm_medium || null,
      utm_campaign: row.first_utm_campaign || null,
      utm_content: row.first_utm_content || null,
      utm_term: row.first_utm_term || null,
      utm_id: row.first_utm_id || null,
      campaign_id: row.first_campaign_id || null,
      adgroup_id: row.first_adgroup_id || null,
      ad_id: row.first_ad_id || null,
      gclid: row.first_gclid || null,
      gbraid: row.first_gbraid || null,
      wbraid: row.first_wbraid || null,
      fbclid: row.first_fbclid || null,
      landing_page: row.first_landing_page || null,
      referrer_domain: row.first_referrer_domain || null,
      visited_at: row.first_visit_at || null
    },
    lastPaidTouch: hasLastPaid
      ? {
          utm_source: row.last_paid_utm_source || null,
          utm_medium: row.last_paid_utm_medium || null,
          utm_campaign: row.last_paid_utm_campaign || null,
          utm_content: row.last_paid_utm_content || null,
          utm_term: row.last_paid_utm_term || null,
          utm_id: row.last_paid_utm_id || null,
          campaign_id: row.last_paid_campaign_id || null,
          adgroup_id: row.last_paid_adgroup_id || null,
          ad_id: row.last_paid_ad_id || null,
          gclid: row.last_paid_gclid || null,
          gbraid: row.last_paid_gbraid || null,
          wbraid: row.last_paid_wbraid || null,
          fbclid: row.last_paid_fbclid || null,
          landing_page: row.last_paid_landing_page || null,
          referrer_domain: row.last_paid_referrer_domain || null,
          visited_at: row.last_paid_visit_at || null
        }
      : null,
    lastTouch: {
      utm_source: row.last_utm_source || null,
      utm_medium: row.last_utm_medium || null,
      utm_campaign: row.last_utm_campaign || null,
      utm_content: row.last_utm_content || null,
      utm_term: row.last_utm_term || null,
      utm_id: row.last_utm_id || null,
      campaign_id: row.last_campaign_id || null,
      adgroup_id: row.last_adgroup_id || null,
      ad_id: row.last_ad_id || null,
      gclid: row.last_gclid || null,
      gbraid: row.last_gbraid || null,
      wbraid: row.last_wbraid || null,
      fbclid: row.last_fbclid || null,
      landing_page: row.last_landing_page || null,
      referrer_domain: row.last_referrer_domain || null,
      visited_at: row.last_visit_at || null
    },
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
};

/**
 * Obtiene la atribución de un usuario y su estado de diagnóstico inequívoco:
 * - captured: atribución capturada con consentimiento
 * - no_consent: sin consentimiento (rechazado, pendiente o revocado tras el registro)
 * - no_attribution: registro con fila de atribución pero sin datos de origen capturables
 * - persistence_error: fallo técnico al guardar durante el registro (detectado en logs sin PII)
 * - legacy_user: usuario creado antes de Fase 1A sin fila ni error técnico
 */
export const getUserAttributionWithDiagnostic = async (userId) => {
  const [rows] = await pool.query(
    'SELECT * FROM user_attribution WHERE user_id = ? LIMIT 1',
    [userId]
  );

  if (rows && rows.length > 0) {
    const attribution = formatAttributionRow(rows[0]);

    if (attribution.consentStatus === 'denied' || attribution.consentStatus === 'pending') {
      const wasRevoked = Boolean(attribution.revokedAt);
      return {
        attribution,
        diagnostic: {
          state: DIAGNOSTIC_STATES.NO_CONSENT,
          label: wasRevoked ? 'Consentimiento revocado' : 'Usuario sin consentimiento',
          description: wasRevoked
            ? 'El usuario revocó su consentimiento publicitario tras el registro y sus identificadores fueron eliminados.'
            : attribution.consentStatus === 'denied'
              ? 'El usuario rechazó el seguimiento publicitario; no se almacenaron identificadores.'
              : 'El usuario se registró sin aceptar el aviso de seguimiento publicitario.',
          errorCode: null,
          recordedAt: attribution.revokedAt || attribution.consentUpdatedAt || attribution.createdAt
        }
      };
    }

    const hasCapturedData =
      attribution.acquisitionChannel !== CHANNEL_CODES.UNKNOWN ||
      Boolean(attribution.firstTouch?.landing_page) ||
      Boolean(attribution.lastTouch?.landing_page) ||
      Boolean(attribution.lastPaidTouch);

    if (attribution.consentStatus === 'granted' && hasCapturedData) {
      return {
        attribution,
        diagnostic: {
          state: DIAGNOSTIC_STATES.CAPTURED,
          label: 'Atribución capturada',
          description: 'Origen de adquisición guardado correctamente con consentimiento del usuario.',
          errorCode: null,
          recordedAt: attribution.createdAt
        }
      };
    }

    return {
      attribution,
      diagnostic: {
        state: DIAGNOSTIC_STATES.NO_ATTRIBUTION,
        label: 'Usuario sin atribución',
        description: 'El alta completó normalmente pero no existieron datos suficientes de origen o consentimiento en la petición.',
        errorCode: null,
        recordedAt: attribution.createdAt
      }
    };
  }

  // No hay fila en user_attribution: diferenciar entre fallo técnico de persistencia y usuario antiguo
  try {
    const [errLogs] = await pool.query(
      `SELECT details, created_at FROM system_activity_logs
       WHERE action_type = 'ATTRIBUTION_PERSISTENCE_ERROR'
         AND entity_type = 'user_attribution'
         AND entity_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [String(userId)]
    );

    if (errLogs && errLogs.length > 0) {
      let parsedDetails = {};
      try {
        parsedDetails =
          typeof errLogs[0].details === 'string'
            ? JSON.parse(errLogs[0].details)
            : errLogs[0].details || {};
      } catch {
        parsedDetails = {};
      }
      return {
        attribution: null,
        diagnostic: {
          state: DIAGNOSTIC_STATES.PERSISTENCE_ERROR,
          label: 'Fallo técnico de persistencia',
          description: 'El registro del usuario se completó sin bloqueo, pero ocurrió un error técnico al guardar su atribución.',
          errorCode: parsedDetails.errorCode || 'PERSISTENCE_ERROR',
          recordedAt: errLogs[0].created_at || null
        }
      };
    }
  } catch (diagErr) {
    console.error(`[ATTRIBUTION_DIAGNOSTIC] diagnostic_lookup_failed user_id=${userId} code=${diagErr?.code || 'UNKNOWN'}`);
  }

  return {
    attribution: null,
    diagnostic: {
      state: DIAGNOSTIC_STATES.LEGACY_USER,
      label: 'Usuario anterior a Fase 1A',
      description: 'Cuenta creada antes de activar el sistema de atribución; no existen registros ni errores de persistencia.',
      errorCode: null,
      recordedAt: null
    }
  };
};

/**
 * Alias compatible con consultas simples de atribución.
 */
export const getUserAttributionByUserId = async (userId) => {
  const { attribution } = await getUserAttributionWithDiagnostic(userId);
  return attribution;
};
