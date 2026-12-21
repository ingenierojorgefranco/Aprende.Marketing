import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../services/api';
import {
  ConsentPreferences,
  getConsentPreferences,
  initGoogleConsentModeDefault,
  subscribeConsentChange
} from '../services/consentManager';
import { captureCurrentVisit, sanitizeClientLandingPage } from '../services/attributionTracker';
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
    __amGtmStartPushed?: boolean;
  }
}

interface TrackingManagerProps {
  user?: { id: string | number; email?: string } | null;
}

const isGtmId = (id?: string | null): boolean => Boolean(id && /^GTM-[A-Z0-9]{4,20}$/i.test(id));
const isDirectGaId = (id?: string | null): boolean =>
  Boolean(id && /^(G-[A-Z0-9]{4,20}|UA-\d{4,12}-\d{1,4})$/i.test(id));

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

const ensureGtmContainerLoaded = (gtmId: string) => {
  if (!isGtmId(gtmId)) return;
  ensureGtagFunction();

  if (!window.__amGtmStartPushed) {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
      'gtm.start': new Date().getTime(),
      event: 'gtm.js'
    });
    window.__amGtmStartPushed = true;
  }

  const scriptDomId = `gtm-container-script-${gtmId}`;
  if (!document.getElementById(scriptDomId)) {
    const gtmScript = document.createElement('script');
    gtmScript.id = scriptDomId;
    gtmScript.async = true;
    gtmScript.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtmId)}`;
    document.head.appendChild(gtmScript);
  }
};

export const TrackingManager: React.FC<TrackingManagerProps> = ({ user }) => {
  const location = useLocation();
  const initializedGa = useRef<string | null>(null);
  const initializedGtm = useRef<string | null>(null);
  const initializedAds = useRef<string | null>(null);
  const initializedGt = useRef<string | null>(null);
  const initializedFb = useRef<string | null>(null);
  const lastEmittedGtmPath = useRef<string | null>(null);
  const lastDirectGaPath = useRef<string | null>(null);
  const lastMetaPixelPath = useRef<string | null>(null);
  const currentPathnameRef = useRef<string>(location.pathname);
  const initRequestSeqRef = useRef<number>(0);
  const [readyGtmId, setReadyGtmId] = useState<string | null>(null);
  const [consent, setConsent] = useState<ConsentPreferences>(() => getConsentPreferences());

  currentPathnameRef.current = location.pathname;

  // 1. Inicializar Google Consent Mode v2 básico con valor por defecto 'denied' antes de cargar cualquier tag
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

  // 3. Carga condicionada y diferenciada de GA4 directo, GTM, Google Ads y Meta Pixel
  //    Nunca carga etiquetas antes del consentimiento correspondiente y descarta respuestas asíncronas obsoletas.
  useEffect(() => {
    const requestSeq = ++initRequestSeqRef.current;

    if (!analyticsAllowed && !marketingAllowed) {
      return;
    }

    let cancelled = false;

    const initTracking = async () => {
      try {
        const settings = await api.getTrackingSettings();
        if (cancelled || requestSeq !== initRequestSeqRef.current) {
          return;
        }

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

        const activePath = sanitizeClientLandingPage(currentPathnameRef.current) || '/';

        // 3A. Google Analytics directo (G-... / UA-...) — requiere consentimiento de analítica
        if (analyticsAllowed && isDirectGaId(gaId) && gaId && initializedGa.current !== gaId) {
          initializedGa.current = gaId;
          lastDirectGaPath.current = activePath;
          ensureGtagScriptLoaded(gaId);
          window.gtag?.('config', gaId, { page_path: activePath });
        }

        // 3B. Google Tag Manager (GTM-XXXXXXX) — requiere consentimiento publicitario/marketing
        //     para garantizar que ninguna etiqueta publicitaria dentro de GTM cargue antes del consentimiento.
        if (marketingAllowed && gtmId) {
          if (initializedGtm.current !== gtmId) {
            initializedGtm.current = gtmId;
            ensureGtmContainerLoaded(gtmId);
          }
          setReadyGtmId((prev) => (prev === gtmId ? prev : gtmId));
        }

        // 3C. Google Ads directo (AW-XXXXXXXXX) y Google Tag (GT-XXXXXXX) — solo si no están delegados a GTM
        if (marketingAllowed && !gtmId && adsId && initializedAds.current !== adsId) {
          initializedAds.current = adsId;
          ensureGtagScriptLoaded(adsId);
          window.gtag?.('config', adsId);
        }

        if (marketingAllowed && !gtmId && gtId && initializedGt.current !== gtId) {
          initializedGt.current = gtId;
          ensureGtagScriptLoaded(gtId);
          window.gtag?.('config', gtId);
        }

        // 3D. Meta Pixel — requiere consentimiento publicitario/marketing
        if (marketingAllowed && fbId && initializedFb.current !== fbId) {
          initializedFb.current = fbId;
          lastMetaPixelPath.current = activePath;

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
              window.fbq('init', fbId);
              window.fbq('track', 'PageView');
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          console.error('[TrackingManager Error] No se pudieron cargar las etiquetas de seguimiento:', err);
        }
      }
    };

    initTracking();

    return () => {
      cancelled = true;
    };
  }, [analyticsAllowed, marketingAllowed]);

  // 4. Si el usuario revoca consentimiento tras haber cargado etiquetas, silenciar de inmediato GA4 y Meta Pixel
  useEffect(() => {
    const w = window as any;
    if (initializedGa.current && isDirectGaId(initializedGa.current)) {
      w[`ga-disable-${initializedGa.current}`] = !analyticsAllowed;
    }
    if (typeof window.fbq === 'function' && initializedFb.current) {
      window.fbq('consent', marketingAllowed ? 'grant' : 'revoke');
    }
  }, [analyticsAllowed, marketingAllowed]);

  // 5A. Emisión deduplicada de virtual_page_view en GTM (primera visita tras inicialización + navegación SPA efectiva)
  useEffect(() => {
    if (!marketingAllowed || !readyGtmId) {
      lastEmittedGtmPath.current = null;
      return;
    }

    const normalizedPath = sanitizeClientLandingPage(location.pathname) || '/';
    if (lastEmittedGtmPath.current === normalizedPath) {
      return;
    }

    lastEmittedGtmPath.current = normalizedPath;
    pushVirtualPageView({ pagePath: normalizedPath });
  }, [location.pathname, marketingAllowed, readyGtmId]);

  // 5B. Seguimiento de navegación SPA en GA4 directo y Meta Pixel solo con consentimiento y sin duplicados por ruta
  useEffect(() => {
    const normalizedPath = sanitizeClientLandingPage(location.pathname) || '/';

    if (!analyticsAllowed) {
      lastDirectGaPath.current = null;
    } else if (
      window.gtag &&
      initializedGa.current &&
      isDirectGaId(initializedGa.current) &&
      lastDirectGaPath.current !== normalizedPath
    ) {
      lastDirectGaPath.current = normalizedPath;
      window.gtag('config', initializedGa.current, { page_path: normalizedPath });
    }

    if (!marketingAllowed) {
      lastMetaPixelPath.current = null;
    } else if (
      window.fbq &&
      initializedFb.current &&
      lastMetaPixelPath.current !== normalizedPath
    ) {
      lastMetaPixelPath.current = normalizedPath;
      window.fbq('track', 'PageView');
    }
  }, [location.pathname, analyticsAllowed, marketingAllowed]);

  // Prop `user` preservada en la interfaz por compatibilidad con App.tsx sin exponer PII a etiquetas externas
  void user;

  return null;
};
