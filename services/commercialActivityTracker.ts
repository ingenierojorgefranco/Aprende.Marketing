/**
 * Rastreador ligero de eventos comerciales de primera parte (Fase 1B).
 *
 * - Solo envía eventos estrictamente permitidos (`free_plan_limit_reached`, `personalized_support_accessed`)
 *   para usuarios autenticados mediante `POST /api/auth/me/commercial-event`.
 * - Nunca almacena ni envía PII, contenido privado, contraseñas ni parámetros publicitarios.
 * - Deduplica en sesión para evitar peticiones innecesarias y respeta preferencias de consentimiento.
 */

import { getConsentPreferences } from './consentManager';

export type CommercialLimitResource =
  | 'projects'
  | 'landings'
  | 'reels'
  | 'carousels'
  | 'articles'
  | 'emails'
  | 'whatsapp'
  | 'general';

export type PersonalizedSupportChannel =
  | 'hosting_offer_page'
  | 'hosting_dreamhost_cta'
  | 'hosting_whatsapp_help'
  | 'hosting_whatsapp_activate'
  | 'sesion_whatsapp_redirect'
  | 'upgrade_modal_dreamhost';

const AUTH_TOKEN_KEY = 'plataformadeventacom_token';
const SESSION_DEDUPE_PREFIX = 'am_commercial_evt_';
const CLIENT_COOLDOWN_MS = 60 * 1000;

const resolveApiBase = (): string => {
  const anyImportMeta = import.meta as any;
  const envUrl = anyImportMeta?.env?.VITE_API_URL;
  if (envUrl) {
    const clean = String(envUrl).replace(/\/$/, '');
    return clean.endsWith('/api') ? clean : `${clean}/api`;
  }
  return '/api';
};

const getAuthToken = (): string | null => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
};

const wasSentRecently = (dedupeKey: string): boolean => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    const raw = window.sessionStorage.getItem(`${SESSION_DEDUPE_PREFIX}${dedupeKey}`);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < CLIENT_COOLDOWN_MS;
  } catch {
    return false;
  }
};

const markSentNow = (dedupeKey: string): void => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(`${SESSION_DEDUPE_PREFIX}${dedupeKey}`, String(Date.now()));
  } catch {
    // noop
  }
};

const postCommercialEvent = (
  payload: Record<string, string>,
  dedupeKey: string,
  { isPassiveView = false, keepalive = false }: { isPassiveView?: boolean; keepalive?: boolean } = {}
): void => {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;

  const token = getAuthToken();
  if (!token) return;

  // Respeto de preferencias de consentimiento para señales pasivas de navegación en cliente
  if (isPassiveView) {
    const consent = getConsentPreferences();
    if (consent.status === 'denied' && !consent.analytics) {
      return;
    }
  }

  if (wasSentRecently(dedupeKey)) return;
  markSentNow(dedupeKey);

  try {
    void fetch(`${resolveApiBase()}/auth/me/commercial-event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload),
      keepalive
    }).catch(() => {
      // Nunca interrumpir la experiencia del usuario
    });
  } catch {
    // noop
  }
};

/**
 * Infiere un código de recurso limpio a partir de un texto de motivo de bloqueo de plan.
 */
export const inferLimitResourceFromReason = (reason?: string): CommercialLimitResource => {
  if (!reason) return 'general';
  const r = reason.toLowerCase();
  if (r.includes('proyecto')) return 'projects';
  if (r.includes('página') || r.includes('pagina') || r.includes('landing')) return 'landings';
  if (r.includes('reel') || r.includes('gancho') || r.includes('hook')) return 'reels';
  if (r.includes('carrusel') || r.includes('carousel')) return 'carousels';
  if (r.includes('artículo') || r.includes('articulo') || r.includes('blog')) return 'articles';
  if (r.includes('email') || r.includes('correo')) return 'emails';
  if (r.includes('whatsapp')) return 'whatsapp';
  return 'general';
};

/**
 * Registra en primera parte que un usuario del plan gratuito alcanzó un límite en la UI.
 */
export const trackFreePlanLimitReached = (
  resource: CommercialLimitResource = 'general'
): void => {
  postCommercialEvent(
    { eventType: 'free_plan_limit_reached', resource },
    `limit_${resource}`,
    { isPassiveView: false }
  );
};

/**
 * Registra el acceso a la solicitud de acompañamiento personalizado (/hosting, /sesion o CTAs 1-a-1).
 */
export const trackPersonalizedSupportAccess = (
  channel: PersonalizedSupportChannel,
  options?: { isPassiveView?: boolean; keepalive?: boolean }
): void => {
  postCommercialEvent(
    { eventType: 'personalized_support_accessed', channel },
    `support_${channel}`,
    {
      isPassiveView: Boolean(options?.isPassiveView),
      keepalive: Boolean(options?.keepalive)
    }
  );
};
