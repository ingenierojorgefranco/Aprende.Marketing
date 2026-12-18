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

declare global {
  interface Window {
    dataLayer?: any[];
    gtag?: (...args: any[]) => void;
    fbq?: (...args: any[]) => void;
    _fbq?: any;
  }
}

interface TrackingManagerProps {
  user?: { id: string | number; email?: string } | null;
}

export const TrackingManager: React.FC<TrackingManagerProps> = ({ user }) => {
  const location = useLocation();
  const initializedGa = useRef<string | null>(null);
  const initializedFb = useRef<string | null>(null);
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

  // 3. Carga condicionada de Google Analytics y Meta Pixel únicamente con consentimiento otorgado
  useEffect(() => {
    if (!analyticsAllowed && !marketingAllowed) {
      return;
    }

    const initTracking = async () => {
      try {
        const settings = await api.getTrackingSettings();
        const { googleAnalyticsId, facebookPixelId } = settings || {};

        // Google Analytics (requiere consentimiento de analítica)
        if (
          analyticsAllowed &&
          googleAnalyticsId &&
          googleAnalyticsId.trim() !== '' &&
          initializedGa.current !== googleAnalyticsId
        ) {
          const rawGa = googleAnalyticsId.trim();
          initializedGa.current = rawGa;

          if (/^(G-[A-Z0-9]+|UA-\d+-\d+)$/i.test(rawGa)) {
            if (!document.getElementById('ga-gtag-script')) {
              const scriptEl = document.createElement('script');
              scriptEl.id = 'ga-gtag-script';
              scriptEl.async = true;
              scriptEl.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(rawGa)}`;
              document.head.appendChild(scriptEl);

              window.dataLayer = window.dataLayer || [];
              if (typeof window.gtag !== 'function') {
                window.gtag = function () {
                  window.dataLayer?.push(arguments);
                };
              }
              window.gtag('js', new Date());

              const configParams: Record<string, any> = { page_path: window.location.pathname };
              if (user?.id) {
                configParams.user_id = String(user.id);
                window.gtag('set', 'user_id', String(user.id));
              }

              window.gtag('config', rawGa, configParams);
            }
          } else if (rawGa.includes('<script')) {
            const tempDiv = document.createElement('div');
            tempDiv.innerHTML = rawGa;
            const scripts = tempDiv.getElementsByTagName('script');
            for (let i = 0; i < scripts.length; i++) {
              const s = document.createElement('script');
              if (scripts[i].src) {
                s.src = scripts[i].src;
                s.async = true;
              } else {
                s.textContent = scripts[i].textContent;
              }
              document.head.appendChild(s);
            }
          }
        }

        // Meta Pixel (requiere consentimiento publicitario/marketing)
        if (
          marketingAllowed &&
          facebookPixelId &&
          facebookPixelId.trim() !== '' &&
          initializedFb.current !== facebookPixelId
        ) {
          const rawFb = facebookPixelId.trim();
          initializedFb.current = rawFb;

          if (/^\d+$/.test(rawFb)) {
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
                s.parentNode.insertBefore(t, s);
              })(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');

              if (window.fbq) {
                window.fbq('consent', 'grant');
                if (user?.id) {
                  window.fbq('init', rawFb, { external_id: String(user.id) });
                } else {
                  window.fbq('init', rawFb);
                }
                window.fbq('track', 'PageView');
              }
            }
          } else if (rawFb.includes('<script')) {
            const tempDiv = document.createElement('div');
            tempDiv.innerHTML = rawFb;
            const scripts = tempDiv.getElementsByTagName('script');
            for (let i = 0; i < scripts.length; i++) {
              const s = document.createElement('script');
              if (scripts[i].src) {
                s.src = scripts[i].src;
                s.async = true;
              } else {
                s.textContent = scripts[i].textContent;
              }
              document.head.appendChild(s);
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
    if (initializedGa.current && /^(G-[A-Z0-9]+|UA-\d+-\d+)$/i.test(initializedGa.current)) {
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
      if (initializedGa.current && /^(G-[A-Z0-9]+|UA-\d+-\d+)$/i.test(initializedGa.current)) {
        window.gtag('config', initializedGa.current, { user_id: String(user.id) });
      }
    }
    if (marketingAllowed && window.fbq) {
      window.fbq('set', 'userData', { external_id: String(user.id) });
    }
  }, [user?.id, analyticsAllowed, marketingAllowed]);

  // 6. Seguimiento de cambio de páginas (SPA PageView) solo con consentimiento
  useEffect(() => {
    if (
      analyticsAllowed &&
      window.gtag &&
      initializedGa.current &&
      /^(G-[A-Z0-9]+|UA-\d+-\d+)$/i.test(initializedGa.current)
    ) {
      const configParams: Record<string, any> = { page_path: location.pathname };
      if (user?.id) configParams.user_id = String(user.id);
      window.gtag('config', initializedGa.current, configParams);
    }
    if (marketingAllowed && window.fbq && initializedFb.current) {
      window.fbq('track', 'PageView');
    }
  }, [location.pathname, user?.id, analyticsAllowed, marketingAllowed]);

  return null;
};
