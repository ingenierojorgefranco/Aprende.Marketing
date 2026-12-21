import { AttributionTouch } from '../types';
import {
  CONSENT_POLICY_VERSION,
  ConsentPreferences,
  getConsentPreferences,
  hasMarketingConsent,
  subscribeConsentChange
} from './consentManager';

/**
 * Motor cliente de captura y persistencia de atribución publicitaria (Fase 1A).
 *
 * Garantías:
 * 1. Lista blanca estricta de 13 parámetros + ruta de entrada (pathname) + dominio referente + fecha.
 * 2. Nunca almacena URLs completas ni parámetros sensibles (correos, tokens, etc.).
 * 3. Privacidad por defecto: sin consentimiento publicitario ('marketing: true'), NO escribe en storage.
 * 4. Coexistencia de First Touch (inmutable), Last Paid Touch (solo publicidad pagada, nunca borrado
 *    por orgánico/WhatsApp/directo) y Last Touch (último origen identificable, nunca borrado por directo).
 * 5. Aislamiento en navegadores compartidos: se consume/limpia automáticamente al completar registro,
 *    login o logout para evitar contaminar a otra persona que use el mismo navegador.
 */

export const ATTRIBUTION_STORAGE_KEY = 'am_attribution_v1';
export const ATTRIBUTION_TTL_DAYS = 90;

export const ALLOWED_ATTRIBUTION_PARAMS = [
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
] as const;

export type AllowedAttributionParam = (typeof ALLOWED_ATTRIBUTION_PARAMS)[number];

const AD_CLICK_ID_SET = new Set<string>(['gclid', 'gbraid', 'wbraid', 'fbclid']);
const EMAIL_LIKE_REGEX = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const CONTROL_CHARS_REGEX = /[\x00-\x1F\x7F]/g;
const SAFE_CLICK_ID_REGEX = /^[A-Za-z0-9._~:/+-]+$/;

const INTERNAL_DOMAINS = [
  'aprende.marketing',
  'plataformadeventa.com',
  'generatorlanding.com',
  'localhost',
  '127.0.0.1'
];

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

export interface StoredAttributionState {
  firstTouch: AttributionTouch;
  lastPaidTouch: AttributionTouch | null;
  lastTouch: AttributionTouch;
  storedAt: string;
  expiresAt: string;
}

export interface RegistrationAttributionPayload {
  consentStatus: 'granted' | 'denied' | 'pending' | 'unknown';
  consentUpdatedAt: string | null;
  consentPolicyVersion: string;
  firstTouch: AttributionTouch | null;
  lastPaidTouch: AttributionTouch | null;
  lastTouch: AttributionTouch | null;
}

let pendingInMemoryTouch: AttributionTouch | null = null;

const getSafeStorage = (): Storage | null => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
};

export const sanitizeClientParam = (key: AllowedAttributionParam, raw: string | null): string | null => {
  if (!raw) return null;
  let clean = raw.replace(CONTROL_CHARS_REGEX, '').trim();
  if (!clean) return null;

  if (/^https?:\/\//i.test(clean) || clean.includes('://') || EMAIL_LIKE_REGEX.test(clean) || clean.includes('@')) {
    return null;
  }

  if (AD_CLICK_ID_SET.has(key)) {
    if (!SAFE_CLICK_ID_REGEX.test(clean)) return null;
  } else {
    clean = clean.replace(/[<>"]/g, '').trim();
  }

  if (!clean) return null;
  return clean.slice(0, 255);
};

export const sanitizeClientLandingPage = (rawPath: string): string | null => {
  if (!rawPath) return '/';
  let clean = rawPath.replace(CONTROL_CHARS_REGEX, '').split('?')[0].split('#')[0].trim();
  if (!clean) return '/';
  if (!clean.startsWith('/')) clean = `/${clean}`;
  clean = clean.replace(/\/{2,}/g, '/');
  if (EMAIL_LIKE_REGEX.test(clean) || clean.includes('@')) return null;
  return clean.slice(0, 255);
};

const ALLOWED_ATTRIBUTION_PARAM_SET = new Set<string>(ALLOWED_ATTRIBUTION_PARAMS);

/**
 * Construye una query string saneada que conserva únicamente parámetros publicitarios
 * permitidos (sin PII ni parámetros arbitrarios). Solo debe usarse con consentimiento de marketing.
 */
export const buildSafeCampaignQueryString = (rawSearch?: string | null): string => {
  if (!rawSearch || typeof rawSearch !== 'string') return '';
  const incoming = new URLSearchParams(rawSearch);
  const lowerMap = new Map<string, string>();
  incoming.forEach((value, key) => {
    const k = key.toLowerCase().trim();
    if (!lowerMap.has(k)) {
      lowerMap.set(k, value);
    }
  });

  const safeParams = new URLSearchParams();
  for (const param of ALLOWED_ATTRIBUTION_PARAMS) {
    if (param === 'fbclid') continue;
    const sanitized = sanitizeClientParam(param, lowerMap.get(param) ?? null);
    if (sanitized) {
      safeParams.set(param, sanitized);
    }
  }
  return safeParams.toString();
};

/**
 * Elimina únicamente los parámetros de atribución publicitaria y click IDs de una query string,
 * preservando parámetros funcionales como `redirect`.
 */
export const stripAttributionParamsFromSearch = (rawSearch?: string | null): string => {
  if (!rawSearch || typeof rawSearch !== 'string') return '';
  const incoming = new URLSearchParams(rawSearch);
  const kept = new URLSearchParams();
  incoming.forEach((value, key) => {
    if (!ALLOWED_ATTRIBUTION_PARAM_SET.has(key.toLowerCase().trim())) {
      kept.append(key, value);
    }
  });
  const qs = kept.toString();
  return qs ? `?${qs}` : '';
};

export const hasAttributionParamsInSearch = (rawSearch?: string | null): boolean => {
  if (!rawSearch || typeof rawSearch !== 'string') return false;
  const incoming = new URLSearchParams(rawSearch);
  for (const key of incoming.keys()) {
    if (ALLOWED_ATTRIBUTION_PARAM_SET.has(key.toLowerCase().trim())) {
      return true;
    }
  }
  return false;
};

/**
 * Elimina de la barra de direcciones del navegador los parámetros de campaña y click IDs
 * cuando el usuario rechazó explícitamente el consentimiento de marketing (p. ej. solo analítica o rechazo total).
 * Nunca debe invocarse mientras el consentimiento esté en estado 'pending' o con marketing autorizado.
 */
export const stripAttributionParamsFromCurrentUrl = (): boolean => {
  if (typeof window === 'undefined' || !window.location) return false;
  const currentSearch = window.location.search || '';
  if (!hasAttributionParamsInSearch(currentSearch)) return false;

  const cleanedSearch = stripAttributionParamsFromSearch(currentSearch);
  const nextUrl = `${window.location.pathname || '/'}${cleanedSearch}${window.location.hash || ''}`;
  try {
    if (window.history && typeof window.history.replaceState === 'function') {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  } catch {
    // noop en entornos sin History API mutable
  }
  return true;
};

export const extractSafeReferrerDomain = (
  rawReferrer: string,
  currentHostname?: string
): string | null => {
  if (!rawReferrer || !rawReferrer.trim()) return null;
  try {
    const parsed = new URL(rawReferrer);
    const hostname = (parsed.hostname || '').toLowerCase().replace(/^www\./, '').trim();
    if (!hostname) return null;

    const cleanCurrent = (currentHostname || '').toLowerCase().replace(/^www\./, '').trim();
    if (cleanCurrent && (hostname === cleanCurrent || hostname.endsWith(`.${cleanCurrent}`))) {
      return null;
    }
    if (INTERNAL_DOMAINS.some((d) => hostname === d || hostname.endsWith(`.${d}`))) {
      return null;
    }
    return hostname.slice(0, 255);
  } catch {
    return null;
  }
};

export const touchHasIdentifiableSignals = (touch: AttributionTouch | null | undefined): boolean => {
  if (!touch) return false;
  if (touch.referrer_domain) return true;
  return ALLOWED_ATTRIBUTION_PARAMS.some((k) => Boolean(touch[k]));
};

const isPaidMediumClient = (medium: string): boolean => {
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

/**
 * Determina si un toque corresponde a un canal publicitario de pago (reglas alineadas con el servidor).
 * Un fbclid aislado SIN señal pagada explícita NO se considera pago.
 */
export const isPaidTouchClient = (touch: AttributionTouch | null | undefined): boolean => {
  if (!touch) return false;
  const source = (touch.utm_source || '').toLowerCase().trim();
  const medium = (touch.utm_medium || '').toLowerCase().trim();
  const ref = (touch.referrer_domain || '').toLowerCase().trim();
  const hasGoogleClickId = Boolean(touch.gclid || touch.gbraid || touch.wbraid);
  const hasFbClickId = Boolean(touch.fbclid);
  const paidMedium = isPaidMediumClient(medium);
  const paidSource =
    source.endsWith('_ads') ||
    source.endsWith('-ads') ||
    source === 'googleads' ||
    source === 'adwords' ||
    source === 'gads' ||
    source === 'metaads' ||
    source === 'youtubeads';

  // Google Ads / YouTube Ads
  if (hasGoogleClickId) return true;
  if (
    ['youtube', 'yt', 'youtube_ads', 'youtube-ads', 'yt_ads', 'yt-ads', 'youtube.com', 'youtu.be', 'google', 'google_ads', 'google-ads', 'googleads', 'adwords', 'gads'].includes(source) &&
    (paidMedium || paidSource)
  ) {
    return true;
  }

  // Instagram Ads / Facebook Ads (requieren señal de pago explícita; nunca solo fbclid)
  if (
    ['instagram', 'ig', 'insta', 'instagram_ads', 'instagram-ads', 'ig_ads', 'ig-ads', 'instagram.com', 'facebook', 'fb', 'facebook_ads', 'facebook-ads', 'fb_ads', 'fb-ads', 'meta', 'meta_ads', 'meta-ads', 'facebook.com', 'fb.com'].includes(source) &&
    (paidMedium || paidSource)
  ) {
    return true;
  }

  if (
    hasFbClickId &&
    paidMedium &&
    (ref === 'facebook.com' ||
      ref === 'fb.com' ||
      ref.endsWith('.facebook.com') ||
      ref.endsWith('.fb.com') ||
      ref === 'instagram.com' ||
      ref.endsWith('.instagram.com'))
  ) {
    return true;
  }

  return false;
};

/**
 * Extrae únicamente los campos permitidos de la visita actual (sin almacenar nada todavía).
 */
export const extractTouchFromLocation = (input?: {
  pathname?: string;
  search?: string;
  referrer?: string;
  hostname?: string;
  nowIso?: string;
}): AttributionTouch => {
  const pathname = input?.pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
  const search = input?.search ?? (typeof window !== 'undefined' ? window.location.search : '');
  const referrer = input?.referrer ?? (typeof document !== 'undefined' ? document.referrer : '');
  const hostname = input?.hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '');
  const nowIso = input?.nowIso ?? new Date().toISOString();

  const searchParams = new URLSearchParams(search);
  const lowerMap = new Map<string, string>();
  searchParams.forEach((value, key) => {
    const k = key.toLowerCase().trim();
    if (!lowerMap.has(k)) {
      lowerMap.set(k, value);
    }
  });

  const touch: AttributionTouch = {
    landing_page: sanitizeClientLandingPage(pathname),
    referrer_domain: extractSafeReferrerDomain(referrer, hostname),
    visited_at: nowIso
  };

  for (const param of ALLOWED_ATTRIBUTION_PARAMS) {
    const val = sanitizeClientParam(param, lowerMap.get(param) ?? null);
    touch[param] = val;
  }

  return touch;
};

const INTERNAL_AUTH_CONTINUATION_PATHS = new Set(['/register', '/login']);

const normalizePathForComparison = (rawPath?: string | null): string => {
  if (!rawPath) return '/';
  const cleaned = rawPath.split('?')[0].split('#')[0].trim().toLowerCase();
  if (!cleaned || cleaned === '/') return '/';
  return cleaned.replace(/\/+$/, '') || '/';
};

export const isInternalAuthContinuationPath = (rawPath?: string | null): boolean => {
  return INTERNAL_AUTH_CONTINUATION_PATHS.has(normalizePathForComparison(rawPath));
};

export const haveSameAttributionSignals = (
  a: AttributionTouch | null | undefined,
  b: AttributionTouch | null | undefined
): boolean => {
  if (!a || !b) return false;
  return ALLOWED_ATTRIBUTION_PARAMS.every((key) => {
    const valA = (a[key] || '').trim().toLowerCase();
    const valB = (b[key] || '').trim().toLowerCase();
    return valA === valB;
  });
};

const isInternalContinuationTouch = (
  incomingTouch: AttributionTouch,
  referenceTouches: Array<AttributionTouch | null | undefined>
): boolean => {
  if (!isInternalAuthContinuationPath(incomingTouch.landing_page)) {
    return false;
  }

  const validRefs = referenceTouches.filter((t): t is AttributionTouch => Boolean(t));
  if (validRefs.length === 0) {
    return false;
  }

  // Si llegó sin señales identificables a /register o /login tras otra página, es continuación interna
  if (!touchHasIdentifiableSignals(incomingTouch)) {
    return true;
  }

  // Si trae un dominio referente externo distinto (nueva llegada desde fuera), es una nueva adquisición
  const hasNewExternalReferrer = Boolean(
    incomingTouch.referrer_domain &&
      validRefs.every(
        (ref) =>
          (ref.referrer_domain || '').toLowerCase() !==
          (incomingTouch.referrer_domain || '').toLowerCase()
      )
  );
  if (hasNewExternalReferrer) {
    return false;
  }

  // Si los parámetros de atribución coinciden con el origen ya capturado (p. ej. query reenviada desde LP01/LP02/LP03),
  // se trata de navegación interna y NO debe sobrescribir la landing de adquisición original.
  return validRefs.some((ref) => haveSameAttributionSignals(incomingTouch, ref));
};

/**
 * Combina el estado previo con una nueva visita conservando coexistencia de:
 * - firstTouch (inmutable)
 * - lastPaidTouch (solo actualizado por canales publicitarios de pago; nunca borrado por WhatsApp/orgánico/directo)
 * - lastTouch (actualizado por cualquier origen identificable; nunca borrado por directo)
 * - Preserva la landing de adquisición original al continuar internamente hacia /register o /login
 */
export const mergeAttributionState = (
  existing: StoredAttributionState | null,
  incomingTouch: AttributionTouch,
  nowIso = new Date().toISOString()
): StoredAttributionState => {
  const expiresAt = new Date(
    new Date(nowIso).getTime() + ATTRIBUTION_TTL_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();

  const incomingIsPaid = isPaidTouchClient(incomingTouch);

  if (!existing || !existing.firstTouch) {
    return {
      firstTouch: { ...incomingTouch },
      lastPaidTouch: incomingIsPaid ? { ...incomingTouch } : null,
      lastTouch: { ...incomingTouch },
      storedAt: nowIso,
      expiresAt
    };
  }

  // Navegación interna hacia /register o /login con las mismas señales reenviadas (o sin señales):
  // conservar intactos firstTouch, lastTouch, lastPaidTouch, landing_page y visited_at originales.
  if (
    isInternalContinuationTouch(incomingTouch, [
      existing.lastTouch,
      existing.lastPaidTouch,
      existing.firstTouch
    ])
  ) {
    return {
      firstTouch: existing.firstTouch,
      lastPaidTouch: existing.lastPaidTouch ?? null,
      lastTouch: existing.lastTouch || existing.firstTouch,
      storedAt: existing.storedAt || nowIso,
      expiresAt
    };
  }

  const nextLastTouch = touchHasIdentifiableSignals(incomingTouch)
    ? { ...incomingTouch }
    : existing.lastTouch || existing.firstTouch;

  const existingPaid =
    existing.lastPaidTouch ||
    (isPaidTouchClient(existing.lastTouch) ? existing.lastTouch : null) ||
    (isPaidTouchClient(existing.firstTouch) ? existing.firstTouch : null);

  const nextLastPaidTouch = incomingIsPaid ? { ...incomingTouch } : existingPaid;

  return {
    firstTouch: existing.firstTouch,
    lastPaidTouch: nextLastPaidTouch,
    lastTouch: nextLastTouch,
    storedAt: existing.storedAt || nowIso,
    expiresAt
  };
};

export const readStoredAttribution = (): StoredAttributionState | null => {
  if (!hasMarketingConsent()) return null;
  const storage = getSafeStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAttributionState;
    if (!parsed || typeof parsed !== 'object' || !parsed.firstTouch) return null;

    if (parsed.expiresAt && new Date(parsed.expiresAt).getTime() < Date.now()) {
      storage.removeItem(ATTRIBUTION_STORAGE_KEY);
      return null;
    }
    return {
      ...parsed,
      lastPaidTouch: parsed.lastPaidTouch ?? null
    };
  } catch {
    return null;
  }
};

export const clearStoredAttribution = (): void => {
  pendingInMemoryTouch = null;
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.removeItem(ATTRIBUTION_STORAGE_KEY);
    } catch {
      // noop
    }
  }
};

/**
 * Consume y limpia de inmediato los datos de atribución tras completar un registro exitoso,
 * evitando que otra persona que utilice el mismo navegador herede el origen de la cuenta anterior.
 */
export const consumeAttributionAfterRegistration = (): void => {
  clearStoredAttribution();
};

const writeStoredAttribution = (state: StoredAttributionState): void => {
  if (!hasMarketingConsent()) return;
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // noop
  }
};

const handleConsentUpdated = (prefs: ConsentPreferences): void => {
  if (prefs.status === 'granted' && prefs.marketing) {
    const touchToPersist = pendingInMemoryTouch || extractTouchFromLocation();
    const existing = readStoredAttribution();
    const merged = mergeAttributionState(existing, touchToPersist);
    writeStoredAttribution(merged);
    pendingInMemoryTouch = null;
  } else {
    clearStoredAttribution();
    if (prefs.status !== 'pending') {
      stripAttributionParamsFromCurrentUrl();
    }
  }
};

const ensureConsentSubscription = (): void => {
  if (typeof window === 'undefined') return;
  const w = window as any;
  if (w.__amAttributionConsentListenerBound) return;
  w.__amAttributionConsentListenerBound = true;
  subscribeConsentChange(handleConsentUpdated);
};

/**
 * Registra la visita actual respetando estrictamente el estado de consentimiento.
 */
export const captureCurrentVisit = (override?: {
  pathname?: string;
  search?: string;
  referrer?: string;
  hostname?: string;
}): StoredAttributionState | null => {
  ensureConsentSubscription();
  const prefs = getConsentPreferences();
  const incomingTouch = extractTouchFromLocation(override);

  if (prefs.status === 'denied' || (prefs.status === 'granted' && !prefs.marketing)) {
    clearStoredAttribution();
    return null;
  }

  if (prefs.status === 'pending') {
    if (!pendingInMemoryTouch) {
      pendingInMemoryTouch = incomingTouch;
      return null;
    }

    // Si el usuario llegó a una landing (ej. LP01/LP02/LP03) y continúa a /register o /login antes
    // de aceptar cookies, conservar intacta la landing original y su timestamp en memoria.
    if (isInternalContinuationTouch(incomingTouch, [pendingInMemoryTouch])) {
      return null;
    }

    if (touchHasIdentifiableSignals(incomingTouch)) {
      pendingInMemoryTouch = incomingTouch;
    }
    return null;
  }

  const existing = readStoredAttribution();
  const merged = mergeAttributionState(existing, incomingTouch);
  writeStoredAttribution(merged);
  return merged;
};

/**
 * Construye el payload seguro de atribución que se adjunta al registro (`POST /api/auth/register`).
 */
export const getAttributionPayloadForRegistration = (): RegistrationAttributionPayload => {
  const prefs = getConsentPreferences();
  const marketingAllowed = prefs.status === 'granted' && prefs.marketing;

  if (!marketingAllowed) {
    return {
      consentStatus: prefs.status === 'granted' ? 'denied' : prefs.status,
      consentUpdatedAt: prefs.updatedAt,
      consentPolicyVersion: prefs.policyVersion || CONSENT_POLICY_VERSION,
      firstTouch: null,
      lastPaidTouch: null,
      lastTouch: null
    };
  }

  const stored = readStoredAttribution() || captureCurrentVisit();
  return {
    consentStatus: 'granted',
    consentUpdatedAt: prefs.updatedAt,
    consentPolicyVersion: prefs.policyVersion || CONSENT_POLICY_VERSION,
    firstTouch: stored?.firstTouch || null,
    lastPaidTouch: stored?.lastPaidTouch || null,
    lastTouch: stored?.lastTouch || null
  };
};
