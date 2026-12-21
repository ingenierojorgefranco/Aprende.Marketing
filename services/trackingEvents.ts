import { hasAnalyticsConsent, hasMarketingConsent } from './consentManager';
import { sanitizeClientLandingPage } from './attributionTracker';

export interface ParsedGoogleTagIds {
  gtmId: string | null;
  adsId: string | null;
  gtId: string | null;
}

export interface RuntimeTrackingConfig {
  googleAnalyticsId: string | null;
  facebookPixelId: string | null;
  gtmId: string | null;
  googleAdsId: string | null;
  googleTagId: string | null;
  googleAdsConversionTarget: string | null;
}

export interface TrackRegistrationResult {
  fired: boolean;
  conversionId: string | null;
  dispatchedTo: Array<'gtm_datalayer' | 'ga4_direct' | 'google_ads_direct' | 'meta_pixel'>;
  reason?: 'no_window' | 'missing_user_id' | 'no_consent' | 'already_emitted' | 'no_active_destination';
}

const SIGNUP_CONVERSION_SESSION_PREFIX = 'am_signup_conv_';
const emittedConversionIds = new Set<string>();

let runtimeConfig: RuntimeTrackingConfig = {
  googleAnalyticsId: null,
  facebookPixelId: null,
  gtmId: null,
  googleAdsId: null,
  googleTagId: null,
  googleAdsConversionTarget: null
};

const cleanRaw = (value?: string | null): string => {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 8000);
};

/**
 * Extrae únicamente identificadores directos de Google Analytics (GA4: G-... o legacy UA-...).
 * Los contenedores GTM- deben configurarse exclusivamente en el campo dedicado de Google Tag Manager.
 */
export const extractGoogleAnalyticsId = (rawValue?: string | null): string | null => {
  const raw = cleanRaw(rawValue);
  if (!raw) return null;
  const match = raw.match(/\b(G-[A-Z0-9]{4,20}|UA-\d{4,12}-\d{1,4})\b/i);
  return match ? match[1].toUpperCase() : null;
};

/**
 * Detecta si el usuario pegó por error un contenedor GTM- en el campo de Google Analytics.
 */
export const containsGtmContainerId = (rawValue?: string | null): string | null => {
  const raw = cleanRaw(rawValue);
  if (!raw) return null;
  const match = raw.match(/\b(GTM-[A-Z0-9]{4,20})\b/i);
  return match ? match[1].toUpperCase() : null;
};

export const extractGoogleTagIds = (rawValue?: string | null): ParsedGoogleTagIds => {
  const raw = cleanRaw(rawValue);
  if (!raw) return { gtmId: null, adsId: null, gtId: null };

  const gtmMatch = raw.match(/\b(GTM-[A-Z0-9]{4,20})\b/i);
  const awMatch = raw.match(/\b(AW-\d{6,15})\b/i);
  const gtMatch = raw.match(/\b(GT-[A-Z0-9]{4,20})\b/i);

  return {
    gtmId: gtmMatch ? gtmMatch[1].toUpperCase() : null,
    adsId: awMatch ? awMatch[1].toUpperCase() : null,
    gtId: gtMatch ? gtMatch[1].toUpperCase() : null
  };
};

export const extractGoogleAdsConversionTarget = (
  rawValue?: string | null,
  fallbackAdsId?: string | null
): string | null => {
  const raw = cleanRaw(rawValue);
  if (!raw) return null;

  const fullMatch = raw.match(/(?:^|[^A-Za-z0-9_-])(AW-\d{6,15}\/[A-Za-z0-9_-]{6,64})(?![A-Za-z0-9_-])/i);
  if (fullMatch) {
    const [prefix, label] = fullMatch[1].split('/');
    return `${prefix.toUpperCase()}/${label}`;
  }

  if (/^[A-Za-z0-9_-]{6,64}$/.test(raw)) {
    const cleanAdsId =
      fallbackAdsId && /^AW-\d{6,15}$/i.test(fallbackAdsId)
        ? fallbackAdsId.toUpperCase()
        : null;
    return cleanAdsId ? `${cleanAdsId}/${raw}` : raw;
  }

  return null;
};

export const extractFacebookPixelId = (rawValue?: string | null): string | null => {
  const raw = cleanRaw(rawValue);
  if (!raw) return null;

  if (/^\d{8,20}$/.test(raw)) return raw;

  const initMatch = raw.match(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{8,20})['"]/i);
  if (initMatch) return initMatch[1];

  const imgMatch = raw.match(/facebook\.com\/tr\?id=(\d{8,20})/i);
  if (imgMatch) return imgMatch[1];

  const fallbackMatch = raw.match(/\b(\d{12,20})\b/);
  return fallbackMatch ? fallbackMatch[1] : null;
};

const fnv1a32 = (input: string, seed: number): string => {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
};

/**
 * Genera un identificador de conversión único, estable (determinístico por cuenta) y opaco
 * (no expone correos, nombres, teléfonos ni el ID numérico secuencial de base de datos).
 * Longitud fija: 23 caracteres (`am_reg_` + 16 hex), compatible con `transaction_id` de Google Ads
 * (máx. 64 caracteres) y `eventID` de Meta Pixel.
 */
export const buildOpaqueRegistrationConversionId = (
  userId?: string | number | null
): string | null => {
  if (userId === null || userId === undefined) return null;
  const normalized = String(userId).trim();
  if (!normalized) return null;

  const h1 = fnv1a32(`am:signup:v1:${normalized}`, 0x811c9dc5);
  const h2 = fnv1a32(`am:conv:opaque:${normalized}:salt9`, 0x9e3779b1);
  return `am_reg_${h1}${h2}`;
};

const hasAlreadyEmittedConversion = (conversionId: string): boolean => {
  if (emittedConversionIds.has(conversionId)) return true;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem(`${SIGNUP_CONVERSION_SESSION_PREFIX}${conversionId}`) === '1';
    }
  } catch {
    // noop
  }
  return false;
};

const markConversionEmitted = (conversionId: string): void => {
  emittedConversionIds.add(conversionId);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(`${SIGNUP_CONVERSION_SESSION_PREFIX}${conversionId}`, '1');
    }
  } catch {
    // noop
  }
};

export const setRuntimeTrackingConfig = (next: Partial<RuntimeTrackingConfig>): void => {
  runtimeConfig = {
    ...runtimeConfig,
    ...next
  };
};

export const getRuntimeTrackingConfig = (): RuntimeTrackingConfig => ({ ...runtimeConfig });

export const resetTrackingRuntimeForTests = (): void => {
  emittedConversionIds.clear();
  runtimeConfig = {
    googleAnalyticsId: null,
    facebookPixelId: null,
    gtmId: null,
    googleAdsId: null,
    googleTagId: null,
    googleAdsConversionTarget: null
  };
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const key = window.sessionStorage.key(i);
        if (key && key.startsWith(SIGNUP_CONVERSION_SESSION_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
    }
  } catch {
    // noop
  }
};

/**
 * Envía una vista de página virtual a dataLayer para que Google Tag Manager
 * mida navegación interna en React Router (SPA) sin incluir PII ni query strings sensibles.
 */
export const pushVirtualPageView = (params: {
  pagePath: string;
}): void => {
  if (typeof window === 'undefined') return;
  if (!hasMarketingConsent()) return;
  if (!runtimeConfig.gtmId) return;

  const cleanPath = sanitizeClientLandingPage(params.pagePath) || '/';
  const w = window as any;
  w.dataLayer = w.dataLayer || [];
  w.dataLayer.push({
    event: 'virtual_page_view',
    page_path: cleanPath,
    page_title: typeof document !== 'undefined' ? document.title : ''
  });
};

/**
 * Emite un único evento lógico de registro confirmado por el backend, con deduplicación estricta:
 * - Solo se ejecuta si existe un `userId` confirmado por el backend (`POST /api/auth/register`).
 * - Idempotente por cuenta: un mismo registro jamás se emite dos veces en la sesión.
 * - Usa `conversionId` único, estable y opaco (`am_reg_<16-hex>`), sin PII (sin email, nombre, teléfono ni ID crudo).
 * - Evita duplicaciones entre GTM (`dataLayer`), GA4 directo (`gtag`) y Google Ads:
 *   1. Si GTM (`gtmId`) está activo con consentimiento de marketing: emite UN único evento `sign_up` en `dataLayer`
 *      con `transaction_id` (para deduplicación en Google Ads desde GTM) y `event_id` (referencia opaca).
 *      NO llama a `gtag('event', 'sign_up')` genérico para evitar doble conteo en GA4.
 *   2. Si GA4 directo (`googleAnalyticsId`) está configurado por separado con consentimiento de analítica:
 *      envía `gtag('event', 'sign_up', { send_to: directGaId, ... })` dirigido exclusivamente a ese ID GA4.
 *   3. Si hay etiqueta directa de conversión Google Ads (`AW-.../...`) SIN GTM activo (o configurada explícitamente):
 *      envía `gtag('event', 'conversion', { send_to, transaction_id: conversionId })` solo si no se delegó ya a GTM,
 *      o con el mismo `transaction_id` opaco para deduplicación de Google Ads.
 *   4. Si Meta Pixel está activo con consentimiento de marketing: envía `CompleteRegistration` con `{ eventID: conversionId }`.
 */
export const trackUserRegistration = (params: {
  userId?: string | number | null;
  method?: string;
  landingPage?: string | null;
}): TrackRegistrationResult => {
  if (typeof window === 'undefined') {
    return { fired: false, conversionId: null, dispatchedTo: [], reason: 'no_window' };
  }

  const conversionId = buildOpaqueRegistrationConversionId(params.userId);
  if (!conversionId) {
    return { fired: false, conversionId: null, dispatchedTo: [], reason: 'missing_user_id' };
  }

  const analyticsAllowed = hasAnalyticsConsent();
  const marketingAllowed = hasMarketingConsent();
  if (!analyticsAllowed && !marketingAllowed) {
    return { fired: false, conversionId, dispatchedTo: [], reason: 'no_consent' };
  }

  if (hasAlreadyEmittedConversion(conversionId)) {
    return { fired: false, conversionId, dispatchedTo: [], reason: 'already_emitted' };
  }

  const w = window as any;
  const method =
    typeof params.method === 'string' && /^[a-z0-9_-]{1,32}$/i.test(params.method.trim())
      ? params.method.trim().toLowerCase()
      : 'email';
  const landingPage = sanitizeClientLandingPage(params.landingPage || window.location.pathname) || '/';

  const dispatchedTo: TrackRegistrationResult['dispatchedTo'] = [];

  // 1. Google Tag Manager (orquestador principal de GA4 y Google Ads cuando está configurado)
  if (marketingAllowed && runtimeConfig.gtmId) {
    w.dataLayer = w.dataLayer || [];
    w.dataLayer.push({
      event: 'sign_up',
      method,
      landing_page: landingPage,
      transaction_id: conversionId,
      event_id: conversionId
    });
    dispatchedTo.push('gtm_datalayer');
  }

  // 2. GA4 directo (solo si se configuró un ID G-/UA- independiente y existe gtag activo)
  // Se dirige explícitamente con `send_to` para no disparar etiquetas de GTM ni duplicar eventos.
  if (analyticsAllowed && runtimeConfig.googleAnalyticsId && typeof w.gtag === 'function') {
    w.gtag('event', 'sign_up', {
      send_to: runtimeConfig.googleAnalyticsId,
      method,
      landing_page: landingPage
    });
    dispatchedTo.push('ga4_direct');
  }

  // 3. Conversión directa de Google Ads (solo si se configuró manualmente AW-.../... SIN GTM)
  // Cuando GTM está activo, la conversión de Google Ads se gestiona exclusivamente desde GTM con `sign_up` + `transaction_id`
  // para impedir cualquier duplicación entre código directo y GTM.
  const conversionTarget = runtimeConfig.googleAdsConversionTarget;
  if (
    marketingAllowed &&
    !runtimeConfig.gtmId &&
    conversionTarget &&
    /^AW-\d{6,15}\/[A-Za-z0-9_-]{6,64}$/i.test(conversionTarget) &&
    typeof w.gtag === 'function'
  ) {
    w.gtag('event', 'conversion', {
      send_to: conversionTarget,
      transaction_id: conversionId
    });
    dispatchedTo.push('google_ads_direct');
  }

  // 4. Meta Pixel (deduplicación oficial mediante 4º parámetro `{ eventID }`)
  if (marketingAllowed && runtimeConfig.facebookPixelId && typeof w.fbq === 'function') {
    w.fbq(
      'track',
      'CompleteRegistration',
      {
        content_name: 'signup_free',
        status: true
      },
      { eventID: conversionId }
    );
    dispatchedTo.push('meta_pixel');
  }

  if (dispatchedTo.length === 0) {
    return { fired: false, conversionId, dispatchedTo, reason: 'no_active_destination' };
  }

  markConversionEmitted(conversionId);
  return {
    fired: true,
    conversionId,
    dispatchedTo
  };
};
