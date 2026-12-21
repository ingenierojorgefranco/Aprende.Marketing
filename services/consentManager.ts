/**
 * Gestor de consentimiento de privacidad (Fase 1A) + integración con Google Consent Mode v2
 * y sincronización post-registro con el backend (`PUT /api/auth/me/consent`).
 */

export type ConsentStatus = 'granted' | 'denied' | 'pending';

export interface ConsentPreferences {
  status: ConsentStatus;
  analytics: boolean;
  marketing: boolean;
  updatedAt: string | null;
  policyVersion: string;
}

export const CONSENT_STORAGE_KEY = 'am_privacy_consent_v1';
export const CONSENT_POLICY_VERSION = '2026-phase1a-v1';
export const CONSENT_CHANGED_EVENT = 'am:consent-changed';
export const OPEN_CONSENT_MODAL_EVENT = 'am:open-consent-preferences';

const AUTH_TOKEN_KEY = 'plataformadeventacom_token';

const DEFAULT_PENDING_CONSENT: ConsentPreferences = {
  status: 'pending',
  analytics: false,
  marketing: false,
  updatedAt: null,
  policyVersion: CONSENT_POLICY_VERSION
};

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

const resolveApiBase = (): string => {
  const anyImportMeta = import.meta as any;
  const envUrl = anyImportMeta?.env?.VITE_API_URL;
  if (envUrl) {
    const clean = String(envUrl).replace(/\/$/, '');
    return clean.endsWith('/api') ? clean : `${clean}/api`;
  }
  return '/api';
};

export const getConsentPreferences = (): ConsentPreferences => {
  const storage = getSafeStorage();
  if (!storage) return { ...DEFAULT_PENDING_CONSENT };

  try {
    const raw = storage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PENDING_CONSENT };

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_PENDING_CONSENT };
    }

    const analytics = Boolean(parsed.analytics);
    const marketing = Boolean(parsed.marketing);
    const status: ConsentStatus =
      parsed.status === 'granted' || parsed.status === 'denied'
        ? parsed.status
        : marketing || analytics
          ? 'granted'
          : 'denied';

    return {
      status,
      analytics,
      marketing,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      policyVersion:
        typeof parsed.policyVersion === 'string' && parsed.policyVersion.trim()
          ? parsed.policyVersion.trim()
          : CONSENT_POLICY_VERSION
    };
  } catch {
    return { ...DEFAULT_PENDING_CONSENT };
  }
};

export const hasMarketingConsent = (): boolean => {
  const prefs = getConsentPreferences();
  return prefs.status === 'granted' && prefs.marketing === true;
};

export const hasAnalyticsConsent = (): boolean => {
  const prefs = getConsentPreferences();
  return prefs.status === 'granted' && prefs.analytics === true;
};

/**
 * Inicializa Google Consent Mode v2 con estado por defecto 'denied' antes de cualquier tag.
 */
export const initGoogleConsentModeDefault = (): void => {
  if (typeof window === 'undefined') return;
  const w = window as any;
  if (w.__amConsentModeInitialized) return;

  w.dataLayer = w.dataLayer || [];
  if (typeof w.gtag !== 'function') {
    w.gtag = function () {
      w.dataLayer.push(arguments);
    };
  }

  const prefs = getConsentPreferences();
  const adGranted = prefs.status === 'granted' && prefs.marketing;
  const analyticsGranted = prefs.status === 'granted' && prefs.analytics;

  w.gtag('consent', 'default', {
    ad_storage: adGranted ? 'granted' : 'denied',
    ad_user_data: adGranted ? 'granted' : 'denied',
    ad_personalization: adGranted ? 'granted' : 'denied',
    analytics_storage: analyticsGranted ? 'granted' : 'denied',
    functionality_storage: 'granted',
    security_storage: 'granted',
    wait_for_update: 500
  });
  w.gtag('set', 'ads_data_redaction', !adGranted);
  w.gtag('set', 'url_passthrough', false);

  w.__amConsentModeInitialized = true;
};

/**
 * Sincroniza cambios de consentimiento con Google Consent Mode v2 y Meta Pixel.
 */
export const syncExternalConsentSignals = (prefs: ConsentPreferences): void => {
  if (typeof window === 'undefined') return;
  const w = window as any;
  const adGranted = prefs.status === 'granted' && prefs.marketing;
  const analyticsGranted = prefs.status === 'granted' && prefs.analytics;

  w.dataLayer = w.dataLayer || [];
  if (typeof w.gtag !== 'function') {
    w.gtag = function () {
      w.dataLayer.push(arguments);
    };
  }

  w.gtag('consent', 'update', {
    ad_storage: adGranted ? 'granted' : 'denied',
    ad_user_data: adGranted ? 'granted' : 'denied',
    ad_personalization: adGranted ? 'granted' : 'denied',
    analytics_storage: analyticsGranted ? 'granted' : 'denied'
  });
  w.gtag('set', 'ads_data_redaction', !adGranted);
  w.gtag('set', 'url_passthrough', false);

  // Si GTM ya estaba cargado (Initialization - All Pages ya ocurrió) y el usuario autoriza
  // una categoría adicional posteriormente, emitir un evento de actualización de consentimiento
  // para que las etiquetas base bloqueadas puedan inicializarse una sola vez tras el consent update.
  if (w.__amGtmStartPushed && (analyticsGranted || adGranted)) {
    w.dataLayer.push({
      event: 'consent_state_updated',
      analytics_consent: analyticsGranted,
      marketing_consent: adGranted
    });
  }

  if (typeof w.fbq === 'function') {
    w.fbq('consent', adGranted ? 'grant' : 'revoke');
  }
};

/**
 * Si el usuario ya está autenticado (post-registro), sincroniza su cambio/revocación
 * con el backend para reflejar el estado en `user_attribution` y purgar identificadores si revocó.
 */
export const syncConsentToBackendIfAuthenticated = async (
  prefs: ConsentPreferences
): Promise<boolean> => {
  const storage = getSafeStorage();
  if (!storage || typeof fetch !== 'function') return false;

  const token = storage.getItem(AUTH_TOKEN_KEY);
  if (!token) return false;

  try {
    const res = await fetch(`${resolveApiBase()}/auth/me/consent`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        analytics: prefs.analytics,
        marketing: prefs.marketing,
        policyVersion: prefs.policyVersion
      })
    });
    return res.ok;
  } catch {
    return false;
  }
};

/**
 * Guarda la decisión explícita del usuario, actualiza Consent Mode/Meta Pixel,
 * notifica a los suscriptores y sincroniza con el backend si hay sesión activa.
 */
export const saveConsentPreferences = (options: {
  analytics: boolean;
  marketing: boolean;
}): ConsentPreferences => {
  const analytics = Boolean(options.analytics);
  const marketing = Boolean(options.marketing);
  const nextPrefs: ConsentPreferences = {
    status: analytics || marketing ? 'granted' : 'denied',
    analytics,
    marketing,
    updatedAt: new Date().toISOString(),
    policyVersion: CONSENT_POLICY_VERSION
  };

  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(nextPrefs));
    } catch {
      // noop
    }
  }

  syncExternalConsentSignals(nextPrefs);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<ConsentPreferences>(CONSENT_CHANGED_EVENT, { detail: nextPrefs }));
  }

  // Sincronización post-registro con el backend (no bloqueante en UI)
  void syncConsentToBackendIfAuthenticated(nextPrefs);

  return nextPrefs;
};

export const openConsentPreferencesModal = (): void => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_CONSENT_MODAL_EVENT));
  }
};

export const subscribeConsentChange = (
  listener: (prefs: ConsentPreferences) => void
): (() => void) => {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => {
    const customEvent = event as CustomEvent<ConsentPreferences>;
    listener(customEvent.detail || getConsentPreferences());
  };
  window.addEventListener(CONSENT_CHANGED_EVENT, handler);
  return () => window.removeEventListener(CONSENT_CHANGED_EVENT, handler);
};
