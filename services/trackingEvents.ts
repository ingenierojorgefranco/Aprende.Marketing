import { hasAnalyticsConsent, hasMarketingConsent } from './consentManager';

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

export const extractGoogleAnalyticsId = (rawValue?: string | null): string | null => {
  const raw = cleanRaw(rawValue);
  if (!raw) return null;
  const match = raw.match(/\b(G-[A-Z0-9]{4,20}|UA-\d{4,12}-\d{1,4})\b/i);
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
    const cleanAdsId = fallbackAdsId && /^AW-\d{6,15}$/i.test(fallbackAdsId)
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

export const setRuntimeTrackingConfig = (next: Partial<RuntimeTrackingConfig>): void => {
  runtimeConfig = {
    ...runtimeConfig,
    ...next
  };
};

export const getRuntimeTrackingConfig = (): RuntimeTrackingConfig => ({ ...runtimeConfig });

/**
 * Envía una vista de página virtual a dataLayer para que Google Tag Manager
 * pueda medir navegación interna en React Router (SPA).
 */
export const pushVirtualPageView = (params: {
  pagePath: string;
  pageSearch?: string;
  userId?: string | number | null;
}): void => {
  if (typeof window === 'undefined') return;
  if (!hasAnalyticsConsent() && !hasMarketingConsent()) return;

  const w = window as any;
  w.dataLayer = w.dataLayer || [];
  const payload: Record<string, unknown> = {
    event: 'virtual_page_view',
    page_path: params.pagePath,
    page_location: window.location.href,
    page_title: typeof document !== 'undefined' ? document.title : ''
  };
  if (params.pageSearch) {
    payload.page_search = params.pageSearch;
  }
  if (params.userId) {
    payload.user_id = String(params.userId);
  }
  w.dataLayer.push(payload);
};

/**
 * Dispara los eventos estándar de conversión al completarse un registro gratuito:
 * - GTM dataLayer: evento `sign_up` (listo para activador de Evento Personalizado en GTM)
 * - GA4 / Google Tag: `gtag('event', 'sign_up', ...)`
 * - Google Ads (si hay etiqueta AW-XXXX/YYYY configurada): `gtag('event', 'conversion', { send_to })`
 * - Meta Pixel (si está activo con consentimiento de marketing): `fbq('track', 'CompleteRegistration')`
 */
export const trackUserRegistration = (params: {
  userId?: string | number | null;
  method?: string;
  landingPage?: string | null;
}): void => {
  if (typeof window === 'undefined') return;

  const analyticsAllowed = hasAnalyticsConsent();
  const marketingAllowed = hasMarketingConsent();
  if (!analyticsAllowed && !marketingAllowed) return;

  const w = window as any;
  const method = params.method || 'email';
  const userId = params.userId ? String(params.userId) : undefined;
  const landingPage = params.landingPage || window.location.pathname;

  w.dataLayer = w.dataLayer || [];
  w.dataLayer.push({
    event: 'sign_up',
    am_event: 'user_registered',
    method,
    landing_page: landingPage,
    ...(userId ? { user_id: userId } : {})
  });

  if (typeof w.gtag === 'function') {
    if (analyticsAllowed || marketingAllowed) {
      w.gtag('event', 'sign_up', {
        method,
        ...(landingPage ? { landing_page: landingPage } : {})
      });
    }

    const conversionTarget = runtimeConfig.googleAdsConversionTarget;
    if (
      marketingAllowed &&
      conversionTarget &&
      /^AW-\d{6,15}\/[A-Za-z0-9_-]{6,64}$/i.test(conversionTarget)
    ) {
      w.gtag('event', 'conversion', {
        send_to: conversionTarget,
        ...(userId ? { transaction_id: `reg_${userId}` } : {})
      });
    }
  }

  if (marketingAllowed && typeof w.fbq === 'function' && runtimeConfig.facebookPixelId) {
    w.fbq('track', 'CompleteRegistration', {
      content_name: 'Aprende.Marketing Registro Gratuito',
      status: true
    });
  }
};
