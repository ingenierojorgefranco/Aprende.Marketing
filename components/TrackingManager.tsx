import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../services/api';
import {
  ConsentPreferences,
  getConsentPreferences,
  initGoogleConsentModeDefault,
  subscribeConsentChange
} from '../services/consentManager';
import { captureCurrentVisit } from '../services/attributionTracker';
import {
  extractFacebookPixelId,
  extractGoogleAdsConversionTarget,
  extractGoogleAnalyticsId,
  extractGoogleTagIds,
  pushVirtualPageView,
  setRuntimeTrackingConfig
} from '../services/trackingEvents';

declare global {
  interface Window {
    dataLayer?: any[];
    gtag?: (...args: any[]) => void;
    fbq?: (...args: any[]) => void;
    _fbq?: any;
    __amGtagJsInitialized?: boolean;
  }
}

interface TrackingManagerProps {
  user?: { id: string | number; email?: string } | null;
}

const ensureGtagFunction = () => {
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function () {
      window.dataLayer?.push(arguments);
    };
  }
};

const ensureGtagScriptLoaded = (primaryId: string) => {
  ensureGtagFunction();
  if (!document.getElementById('ga-gtag-script')) {
    const scriptEl = document.createElement('script');
    scriptEl.id = 'ga-gtag-script';
    scriptEl.async = true;
    scriptEl.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(primaryId)}`;
    document.head.appendChild(scriptEl);
  }
  if (!window.__amGtagJsInitialized) {
    window.gtag?.('js', new Date());
    window.__amGtagJsInitialized = true;
  }
};

export const TrackingManager: React.FC<TrackingManagerProps> = ({ user }) => {
  const location = useLocation();
  const initializedGa = useRef<string | null>(null);
  const initializedGtm = useRef<string | null>(null);
  const initializedAds = useRef<string | null>(null);
  const initializedGt = useRef<string | null>(null);
  const initializedFb = useRef<string | null>(null);
  const lastTrackedPath = useRef<string | null>(null);
  const [consent, setConsent] = useState<ConsentPreferences>(() => getConsentPreferences());

  // 1. Inicializar Google Consent Mode v2 con valor por defecto 'denied' antes de cargar cualquier tag
  useEffect(() => {
    initGoogleConsentModeDefault();
    return subscribeConsentChange((nextConsent) => {
      setConsent(nextConsent);
    });
  }, []);

  // 2. Captura de parámetros de adquisición en cada cambio de ruta (solo persiste si hay consentimiento de marketing)
  useEffect(() => {
    captureCurrentVisit({
      pathname: location.pathname,
      search: location.search
    });
  }, [location.pathname, location.search]);

  const analyticsAllowed = consent.status === 'granted' && consent.analytics;
  const marketingAllowed = consent.status === 'granted' && consent.marketing;

  // 3. Carga condicionada de GA4, Google Tag Manager, Google Ads y Meta Pixel únicamente con consentimiento otorgado
  useEffect(() => {
    if (!analyticsAllowed && !marketingAllowed) {
      return;
    }

    const initTracking = async () => {
      try {
        const settings = await api.getTrackingSettings();
        const gaId = extractGoogleAnalyticsId(settings?.googleAnalyticsId);
        const fbId = extractFacebookPixelId(settings?.facebookPixelId);
        const { gtmId, adsId, gtId } = extractGoogleTagIds(settings?.googleTagManagerId);
        const conversionTarget = extractGoogleAdsConversionTarget(
          settings?.googleAdsConversionLabel,
          adsId
        );

        setRuntimeTrackingConfig({
          googleAnalyticsId: gaId,
          facebookPixelId: fbId,
          gtmId,
          googleAdsId: adsId,
          googleTagId: gtId,
          googleAdsConversionTarget: conversionTarget
        });

        // 3A. Google Analytics 4 / UA (requiere consentimiento de analítica)
        if (analyticsAllowed && gaId && initializedGa.current !== gaId) {
          initializedGa.current = gaId;
          ensureGtagScriptLoaded(gaId);

          const configParams: Record<string, any> = { page_path: window.location.pathname };
          if (user?.id) {
            configParams.user_id = String(user.id);
            window.gtag?.('set', 'user_id', String(user.id));
          }
          window.gtag?.('config', gaId, configParams);
        }

        // 3B. Google Tag Manager (GTM-XXXXXXX) — respeta Google Consent Mode v2 ya inicializado
        if (
          (analyticsAllowed || marketingAllowed) &&
          gtmId &&
          initializedGtm.current !== gtmId
        ) {
          initializedGtm.current = gtmId;
          ensureGtagFunction();

          if (!document.getElementById('gtm-container-script')) {
            window.dataLayer = window.dataLayer || [];
            window.dataLayer.push({
              'gtm.start': new Date().getTime(),
              event: 'gtm.js'
            });
            if (!window.__amGtagJsInitialized) {
              window.gtag?.('js', new Date());
              window.__amGtagJsInitialized = true;
            }

            const gtmScript = document.createElement('script');
            gtmScript.id = 'gtm-container-script';
            gtmScript.async = true;
            gtmScript.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtmId)}`;
            document.head.appendChild(gtmScript);
          }
        }

        // 3C. Google Ads (AW-XXXXXXXXX) y Google Tag (GT-XXXXXXX) — requiere consentimiento de marketing
        if (marketingAllowed && adsId && initializedAds.current !== adsId) {
          initializedAds.current = adsId;
          ensureGtagScriptLoaded(adsId);
          window.gtag?.('config', adsId);
        }

        if (marketingAllowed && gtId && initializedGt.current !== gtId) {
          initializedGt.current = gtId;
          ensureGtagScriptLoaded(gtId);
          window.gtag?.('config', gtId);
        }

        // 3D. Meta Pixel (requiere consentimiento publicitario/marketing)
        if (marketingAllowed && fbId && initializedFb.current !== fbId) {
          initializedFb.current = fbId;

          if (!document.getElementById('fb-pixel-script')) {
            (function (f: any, b: any, e: any, v: any, n?: any, t?: any, s?: any) {
              if (f.fbq) return;
              n = f.fbq = function () {
                n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
              };
              if (!f._fbq) f._fbq = n;
              n.push = n;
              n.loaded = !0;
              n.version = '2.0';
              n.queue = [];
              t = b.createElement(e);
              t.id = 'fb-pixel-script';
              t.async = !0;
              t.src = v;
              s = b.getElementsByTagName(e)[0];
              if (s && s.parentNode) {
                s.parentNode.insertBefore(t, s);
              } else {
                b.head.appendChild(t);
              }
            })(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');

            if (window.fbq) {
              window.fbq('consent', 'grant');
              if (user?.id) {
                window.fbq('init', fbId, { external_id: String(user.id) });
              } else {
                window.fbq('init', fbId);
              }
              window.fbq('track', 'PageView');
            }
          }
        }
      } catch (err) {
        console.error('[TrackingManager Error] No se pudieron cargar las etiquetas de seguimiento:', err);
      }
    };

    initTracking();
  }, [analyticsAllowed, marketingAllowed]);

  // 4. Si el usuario revoca consentimiento tras haber cargado etiquetas, silenciar de inmediato GA4 y Meta Pixel
  useEffect(() => {
    const w = window as any;
    if (initializedGa.current) {
      w[`ga-disable-${initializedGa.current}`] = !analyticsAllowed;
    }
    if (typeof window.fbq === 'function' && initializedFb.current) {
      window.fbq('consent', marketingAllowed ? 'grant' : 'revoke');
    }
  }, [analyticsAllowed, marketingAllowed]);

  // 5. Actualizar ID del usuario cuando inicie sesión únicamente si existe consentimiento aplicable
  useEffect(() => {
    if (!user?.id) return;
    if (analyticsAllowed && window.gtag) {
      window.gtag('set', 'user_id', String(user.id));
      if (initializedGa.current) {
        window.gtag('config', initializedGa.current, { user_id: String(user.id) });
      }
    }
    if ((analyticsAllowed || marketingAllowed) && initializedGtm.current) {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ user_id: String(user.id) });
    }
    if (marketingAllowed && window.fbq) {
      window.fbq('set', 'userData', { external_id: String(user.id) });
    }
  }, [user?.id, analyticsAllowed, marketingAllowed]);

  // 6. Seguimiento de cambio de páginas (SPA PageView) en GA4, GTM y Meta Pixel solo con consentimiento
  useEffect(() => {
    const currentFullPath = `${location.pathname}${location.search}`;
    const isInitialMount = lastTrackedPath.current === null;
    lastTrackedPath.current = currentFullPath;

    if (analyticsAllowed && window.gtag && initializedGa.current) {
      const configParams: Record<string, any> = { page_path: location.pathname };
      if (user?.id) configParams.user_id = String(user.id);
      window.gtag('config', initializedGa.current, configParams);
    }

    if (!isInitialMount && (analyticsAllowed || marketingAllowed) && initializedGtm.current) {
      pushVirtualPageView({
        pagePath: location.pathname,
        pageSearch: location.search,
        userId: user?.id
      });
    }

    if (!isInitialMount && marketingAllowed && window.fbq && initializedFb.current) {
      window.fbq('track', 'PageView');
    }
  }, [location.pathname, location.search, user?.id, analyticsAllowed, marketingAllowed]);

  return null;
};
