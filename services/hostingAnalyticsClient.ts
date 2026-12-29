// services/hostingAnalyticsClient.ts
// Cliente de analítica comercial propia para /hosting y /oferta.
// Conecta únicamente con los 9 eventos de frontend soportados por POST /api/hosting-analytics/events
// y POST /api/hosting-analytics/sessions/stitch, respetando consentimiento granular, privacidad y rendimiento.

import {
  CONSENT_POLICY_VERSION,
  ConsentPreferences,
  getConsentPreferences,
  hasAnalyticsConsent,
  subscribeConsentChange
} from './consentManager';
import {
  extractSafeReferrerDomain,
  extractTouchFromLocation,
  readStoredAttribution
} from './attributionTracker';

export type HostingPagePath = '/hosting' | '/oferta';
export type HostingViewportBucket = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type HostingEntrySource =
  | 'upgrade_modal'
  | 'dashboard_banner'
  | 'external'
  | 'direct'
  | 'internal_nav'
  | 'unknown';

export type HostingSectionKey =
  | 'hero'
  | 'pro_tools'
  | 'benefits'
  | 'comparison'
  | 'methodology'
  | 'how_it_works'
  | 'reviews'
  | 'faq'
  | 'final_cta';

export type HostingCtaType = 'dreamhost' | 'modal' | 'anchor' | 'internal';
export type HostingLinkMode = 'personalized' | 'generic' | 'internal';
export type HostingWhatsAppIntent = 'doubts' | 'activation';
export type HostingOutboundDomain = 'click.dreamhost.com' | 'www.dreamhost.com' | 'dreamhost.com';

export type HostingFrontendEventName =
  | 'hosting_page_view'
  | 'hosting_video_start'
  | 'hosting_video_progress'
  | 'hosting_video_complete'
  | 'hosting_section_view'
  | 'hosting_cta_click'
  | 'hosting_whatsapp_click'
  | 'hosting_faq_open'
  | 'hosting_outbound_click';

export interface HostingEventItem {
  eventUid: string;
  eventName: HostingFrontendEventName;
  occurredAt: string;
  elementKey?: string;
  numericValue?: number;
  metadata: Record<string, string | number | boolean>;
}

export interface HostingSafeAttribution {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  utm_id?: string;
  campaign_id?: string;
  adgroup_id?: string;
  ad_id?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  fbclid?: string;
  referrer_domain?: string;
}

export interface HostingIngestPayload {
  visitSessionId: string;
  sessionSecret: string;
  visitorId?: string;
  pagePath: HostingPagePath;
  entrySource: HostingEntrySource;
  landingVersion: string;
  viewportBucket: HostingViewportBucket;
  consent: {
    status: 'granted' | 'denied';
    analytics: boolean;
    marketing: boolean;
    policyVersion: string;
  };
  attribution?: HostingSafeAttribution;
  events: HostingEventItem[];
}

export interface HostingSessionCredentials {
  visitSessionId: string;
  sessionSecret: string;
}

interface StoredHostingVisitSession {
  visitSessionId: string;
  sessionSecret: string;
  startedAtMs: number;
  lastActivityAtMs?: number;
  entrySource: HostingEntrySource;
  stitchedUserId: number | null;
  startedAuthenticated?: boolean;
  emittedDedupeKeys: string[];
}

interface StoredEntryHint {
  source: 'upgrade_modal' | 'dashboard_banner';
  ts: number;
}

export const HOSTING_LANDING_VERSION = 'v2_pro_offer_video_right';
export const HOSTING_SESSION_STORAGE_KEY = 'am_hosting_visit_session_v1';
export const HOSTING_VISITOR_STORAGE_KEY = 'am_hosting_visitor_id_v1';
export const HOSTING_ENTRY_HINT_KEY = 'am_hosting_entry_hint_v1';

const ENTRY_HINT_TTL_MS = 15_000;
const SESSION_IDLE_TTL_MS = 30 * 60 * 1000; // Rotar sesión tras 30 min de inactividad en la misma pestaña
const MAX_BATCH_EVENTS = 15;
const MAX_PAYLOAD_BYTES = 15_500;
const FLUSH_DEBOUNCE_MS = 1_200;
const MAX_STORED_DEDUPE_KEYS = 120;
const TOKEN_STORAGE_KEY = 'plataformadeventacom_token';

const RECOVERABLE_RESET_ERROR_CODES = new Set<string>([
  'HOSTING_SESSION_CLOSED',
  'HOSTING_INVALID_SESSION_PROOF',
  'HOSTING_SESSION_USER_MISMATCH',
  'HOSTING_SESSION_ALREADY_BOUND_TO_ANOTHER_USER'
]);

const ALLOWED_OUTBOUND_DOMAINS = new Set<HostingOutboundDomain>([
  'click.dreamhost.com',
  'www.dreamhost.com',
  'dreamhost.com'
]);

const SENDBEACON_BOUND_EXIT_EVENTS = new Set<HostingFrontendEventName>([
  'hosting_outbound_click',
  'hosting_whatsapp_click'
]);

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_SECRET_REGEX = /^[A-Za-z0-9_-]{32,128}$/;

const MARKETING_ATTRIBUTION_KEYS: Array<keyof HostingSafeAttribution> = [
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
];

const getApiBaseUrl = (): string => {
  try {
    const anyImportMeta = import.meta as unknown as { env?: { VITE_API_URL?: string } };
    const envUrl = anyImportMeta?.env?.VITE_API_URL;
    if (envUrl && typeof envUrl === 'string') {
      const cleanUrl = envUrl.replace(/\/$/, '');
      if (cleanUrl.endsWith('/api')) return cleanUrl;
      return `${cleanUrl}/api`;
    }
  } catch {
    // fallback below
  }
  return '/api';
};

const getRandomBytes = (length: number): Uint8Array => {
  const bytes = new Uint8Array(length);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  }
  // Fallback seguro únicamente si el entorno de test carece de Web Crypto
  for (let i = 0; i < length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
};

export const generateUuidV4 = (): string => {
  if (typeof globalThis !== 'undefined' && typeof globalThis.crypto?.randomUUID === 'function') {
    const candidate = globalThis.crypto.randomUUID();
    if (UUID_V4_REGEX.test(candidate)) return candidate;
  }

  const bytes = getRandomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const generateSessionSecret = (): string => {
  const bytes = getRandomBytes(32);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

export const normalizeHostingPagePath = (pathname?: string): HostingPagePath =>
  pathname === '/oferta' ? '/oferta' : '/hosting';

export const resolveViewportBucket = (width?: number): HostingViewportBucket => {
  const w =
    typeof width === 'number' && Number.isFinite(width) && width > 0
      ? width
      : typeof window !== 'undefined' && Number.isFinite(window.innerWidth)
        ? window.innerWidth
        : 1280;

  if (w < 640) return 'xs';
  if (w < 768) return 'sm';
  if (w < 1024) return 'md';
  if (w < 1280) return 'lg';
  return 'xl';
};

export const resolveOutboundDomain = (url: string): HostingOutboundDomain => {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase() as HostingOutboundDomain;
    if (ALLOWED_OUTBOUND_DOMAINS.has(host)) return host;
  } catch {
    // fallback below
  }
  return 'click.dreamhost.com';
};

export const canTrackHostingAnalytics = (
  prefs?: Pick<ConsentPreferences, 'status' | 'analytics'> | null
): boolean => {
  if (!prefs) return false;
  return prefs.status === 'granted' && prefs.analytics === true;
};

export const buildSafeHostingAttribution = ({
  marketingAllowed,
  locationHref,
  referrer,
  storedTouch
}: {
  marketingAllowed: boolean;
  locationHref?: string;
  referrer?: string;
  storedTouch?: Record<string, unknown> | null;
}): HostingSafeAttribution | undefined => {
  let currentTouch: Partial<Record<string, unknown>> = {};
  if (locationHref) {
    try {
      const parsed = new URL(locationHref);
      currentTouch = extractTouchFromLocation({
        pathname: parsed.pathname,
        search: parsed.search,
        hostname: parsed.hostname,
        referrer: referrer || ''
      }) as unknown as Partial<Record<string, unknown>>;
    } catch {
      currentTouch = {};
    }
  }
  const fallbackStored =
    storedTouch !== undefined ? storedTouch : readStoredAttribution()?.lastTouch || readStoredAttribution()?.firstTouch || null;

  const referrerDomain =
    (typeof currentTouch.referrer_domain === 'string' && currentTouch.referrer_domain) ||
    extractSafeReferrerDomain(referrer || '') ||
    (fallbackStored && typeof fallbackStored.referrer_domain === 'string'
      ? fallbackStored.referrer_domain
      : undefined);

  const result: HostingSafeAttribution = {};

  if (referrerDomain) {
    result.referrer_domain = referrerDomain.slice(0, 120);
  }

  if (marketingAllowed) {
    for (const key of MARKETING_ATTRIBUTION_KEYS) {
      const fromUrl = currentTouch[key as keyof typeof currentTouch];
      const fromStored = fallbackStored?.[key];
      const value = typeof fromUrl === 'string' && fromUrl ? fromUrl : typeof fromStored === 'string' && fromStored ? fromStored : undefined;
      if (value) {
        result[key] = value.slice(0, 160);
      }
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
};

export const resolveEntrySource = ({
  explicitSource,
  hintSource,
  referrer,
  currentHostname
}: {
  explicitSource?: string | null;
  hintSource?: 'upgrade_modal' | 'dashboard_banner' | null;
  referrer?: string;
  currentHostname?: string;
}): HostingEntrySource => {
  if (
    explicitSource === 'upgrade_modal' ||
    explicitSource === 'dashboard_banner' ||
    explicitSource === 'external' ||
    explicitSource === 'direct' ||
    explicitSource === 'internal_nav'
  ) {
    return explicitSource;
  }

  if (hintSource === 'upgrade_modal' || hintSource === 'dashboard_banner') {
    return hintSource;
  }

  const trimmedReferrer = typeof referrer === 'string' ? referrer.trim() : '';
  if (!trimmedReferrer) return 'direct';

  try {
    const parsed = new URL(trimmedReferrer);
    const refHost = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const ownHost = (currentHostname || '').toLowerCase().replace(/^www\./, '');
    if (ownHost && refHost === ownHost) {
      return 'internal_nav';
    }
    return 'external';
  } catch {
    return 'unknown';
  }
};

const readStorageJson = <T>(storage: Storage | null, key: string): T | null => {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

const writeStorageJson = (storage: Storage | null, key: string, value: unknown): void => {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage bloqueado o lleno: degradar silenciosamente a memoria
  }
};

const removeStorageKey = (storage: Storage | null, key: string): void => {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // noop
  }
};

const getSafeSessionStorage = (): Storage | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

const getSafeLocalStorage = (): Storage | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/**
 * Guarda una pista efímera (15s, sin PII) antes de abrir /hosting en una nueva pestaña
 * desde UpgradeModal o DashboardLayout para identificar `entrySource` sin ensuciar la URL.
 */
export const markHostingEntryHint = (source: 'upgrade_modal' | 'dashboard_banner'): void => {
  if (!hasAnalyticsConsent()) return;
  const payload: StoredEntryHint = { source, ts: Date.now() };
  writeStorageJson(getSafeLocalStorage(), HOSTING_ENTRY_HINT_KEY, payload);
};

const consumeHostingEntryHint = (
  localStorageRef: Storage | null,
  nowMs: number = Date.now()
): 'upgrade_modal' | 'dashboard_banner' | null => {
  const hint = readStorageJson<StoredEntryHint>(localStorageRef, HOSTING_ENTRY_HINT_KEY);
  removeStorageKey(localStorageRef, HOSTING_ENTRY_HINT_KEY);
  if (!hint) return null;
  if (hint.source !== 'upgrade_modal' && hint.source !== 'dashboard_banner') return null;
  if (typeof hint.ts !== 'number' || nowMs - hint.ts > ENTRY_HINT_TTL_MS || nowMs < hint.ts - 5000) {
    return null;
  }
  return hint.source;
};

const isValidStoredSession = (value: unknown): value is StoredHostingVisitSession => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<StoredHostingVisitSession>;
  return (
    typeof candidate.visitSessionId === 'string' &&
    UUID_V4_REGEX.test(candidate.visitSessionId) &&
    typeof candidate.sessionSecret === 'string' &&
    SESSION_SECRET_REGEX.test(candidate.sessionSecret) &&
    typeof candidate.startedAtMs === 'number' &&
    Number.isFinite(candidate.startedAtMs) &&
    Array.isArray(candidate.emittedDedupeKeys)
  );
};

const byteLength = (text: string): number => {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length * 2;
};

export interface HostingAnalyticsClientDeps {
  getApiBaseUrl?: () => string;
  getConsent?: () => ConsentPreferences;
  subscribeConsent?: (listener: (prefs: ConsentPreferences) => void) => () => void;
  getAuthToken?: () => string | null;
  getSessionStorage?: () => Storage | null;
  getLocalStorage?: () => Storage | null;
  getLocationHref?: () => string;
  getLocationHostname?: () => string;
  getReferrer?: () => string;
  getViewportWidth?: () => number;
  fetchFn?: typeof fetch;
  sendBeaconFn?: (url: string, data?: BodyInit | null) => boolean;
  now?: () => number;
}

export class HostingAnalyticsClient {
  private readonly deps: Required<HostingAnalyticsClientDeps>;
  private session: StoredHostingVisitSession | null = null;
  private visitorId: string | null = null;
  private activePagePath: HostingPagePath = '/hosting';
  private queue: HostingEventItem[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private consentUnsubscribe: (() => void) | null = null;
  private stitchInFlightUserId: number | null = null;

  constructor(deps: HostingAnalyticsClientDeps = {}) {
    this.deps = {
      getApiBaseUrl: deps.getApiBaseUrl || getApiBaseUrl,
      getConsent: deps.getConsent || getConsentPreferences,
      subscribeConsent: deps.subscribeConsent || subscribeConsentChange,
      getAuthToken:
        deps.getAuthToken ||
        (() => {
          const ls = getSafeLocalStorage();
          try {
            return ls?.getItem(TOKEN_STORAGE_KEY) || null;
          } catch {
            return null;
          }
        }),
      getSessionStorage: deps.getSessionStorage || getSafeSessionStorage,
      getLocalStorage: deps.getLocalStorage || getSafeLocalStorage,
      getLocationHref:
        deps.getLocationHref ||
        (() => (typeof window !== 'undefined' ? window.location.href : 'https://aprende.marketing/hosting')),
      getLocationHostname:
        deps.getLocationHostname ||
        (() => (typeof window !== 'undefined' ? window.location.hostname : 'aprende.marketing')),
      getReferrer: deps.getReferrer || (() => (typeof document !== 'undefined' ? document.referrer : '')),
      getViewportWidth:
        deps.getViewportWidth || (() => (typeof window !== 'undefined' ? window.innerWidth : 1280)),
      fetchFn:
        deps.fetchFn ||
        ((input, init) => {
          if (typeof fetch !== 'function') {
            return Promise.reject(new Error('fetch_unavailable'));
          }
          return fetch(input, init);
        }),
      sendBeaconFn:
        deps.sendBeaconFn ||
        ((url, data) => {
          if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
            return navigator.sendBeacon(url, data);
          }
          return false;
        }),
      now: deps.now || (() => Date.now())
    };
  }

  public ensureConsentSubscription(): void {
    if (this.consentUnsubscribe) return;
    this.consentUnsubscribe = this.deps.subscribeConsent((prefs) => {
      if (!canTrackHostingAnalytics(prefs)) {
        this.clearLocalStateAndStorage();
      }
    });
  }

  public isAllowed(): boolean {
    return canTrackHostingAnalytics(this.deps.getConsent());
  }

  /**
   * Inicializa (o recupera) la sesión de visita de /hosting o /oferta y registra `hosting_page_view`
   * una sola vez por ruta dentro de la misma sesión (protege contra StrictMode, reloads y re-renders).
   */
  public initVisit(options: {
    pagePath: HostingPagePath;
    hasPersonalizedLink: boolean;
    countdownActive?: boolean;
    explicitEntrySource?: string | null;
    authenticatedUserId?: number | string | null;
  }): boolean {
    this.ensureConsentSubscription();
    this.activePagePath = normalizeHostingPagePath(options.pagePath);

    if (!this.isAllowed()) {
      return false;
    }

    const numericAuthUserId =
      options.authenticatedUserId !== null && options.authenticatedUserId !== undefined
        ? Number(options.authenticatedUserId)
        : null;
    const validAuthUserId =
      numericAuthUserId !== null && Number.isInteger(numericAuthUserId) && numericAuthUserId > 0
        ? numericAuthUserId
        : null;

    // Si existe una sesión previa vinculada a otra cuenta distinta, rotar sesión para evitar 409
    const existingBefore = this.loadSessionIfExists();
    if (
      existingBefore &&
      existingBefore.stitchedUserId !== null &&
      validAuthUserId !== null &&
      existingBefore.stitchedUserId !== validAuthUserId
    ) {
      this.clearLocalStateAndStorage();
    }

    const session = this.ensureSession(options.explicitEntrySource, validAuthUserId);
    const dedupeKey = `page_view:${this.activePagePath}`;

    if (this.hasEmitted(session, dedupeKey)) {
      return false;
    }

    this.markEmitted(session, dedupeKey);
    this.enqueueEvent({
      eventUid: generateUuidV4(),
      eventName: 'hosting_page_view',
      occurredAt: new Date(this.deps.now()).toISOString(),
      elementKey: this.activePagePath,
      numericValue: 0,
      metadata: {
        entrySource: session.entrySource,
        hasPersonalizedLink: Boolean(options.hasPersonalizedLink),
        countdownActive: options.countdownActive !== false
      }
    });

    return true;
  }

  public trackSectionView(sectionKey: HostingSectionKey, sectionOrder: number): boolean {
    if (!this.isAllowed()) return false;
    const session = this.ensureSession();
    const dedupeKey = `section_view:${sectionKey}`;
    if (this.hasEmitted(session, dedupeKey)) return false;

    this.markEmitted(session, dedupeKey);
    const timeSinceEntrySec = this.getTimeSinceEntrySec(session);

    this.enqueueEvent({
      eventUid: generateUuidV4(),
      eventName: 'hosting_section_view',
      occurredAt: new Date(this.deps.now()).toISOString(),
      elementKey: sectionKey,
      numericValue: Math.max(1, Math.min(20, Math.round(sectionOrder))),
      metadata: {
        sectionOrder: Math.max(1, Math.min(20, Math.round(sectionOrder))),
        timeSinceEntrySec
      }
    });

    return true;
  }

  public trackVideoStart(payload: {
    videoId: string;
    placement: 'hero_main_video' | 'purchase_guide_modal_video';
    durationSec: number;
    autoplay: boolean;
  }): boolean {
    if (!this.isAllowed()) return false;
    const session = this.ensureSession();
    const dedupeKey = `video_start:${payload.placement}:${payload.videoId}`;
    if (this.hasEmitted(session, dedupeKey)) return false;

    this.markEmitted(session, dedupeKey);
    const durationSec = Math.max(0, Math.min(7200, Math.round(payload.durationSec || 0)));

    this.enqueueEvent({
      eventUid: generateUuidV4(),
      eventName: 'hosting_video_start',
      occurredAt: new Date(this.deps.now()).toISOString(),
      elementKey: payload.placement,
      numericValue: durationSec,
      metadata: {
        videoId: payload.videoId,
        placement: payload.placement,
        durationSec,
        autoplay: Boolean(payload.autoplay)
      }
    });

    return true;
  }

  public trackVideoProgress(payload: {
    videoId: string;
    placement: 'hero_main_video' | 'purchase_guide_modal_video';
    milestonePct: 25 | 50 | 75;
    maxPositionPct: number;
    maxPositionSec: number;
    effectiveWatchSec: number;
    durationSec: number;
  }): boolean {
    if (!this.isAllowed()) return false;
    const session = this.ensureSession();
    const dedupeKey = `video_progress:${payload.placement}:${payload.videoId}:${payload.milestonePct}`;
    if (this.hasEmitted(session, dedupeKey)) return false;

    this.markEmitted(session, dedupeKey);

    this.enqueueEvent({
      eventUid: generateUuidV4(),
      eventName: 'hosting_video_progress',
      occurredAt: new Date(this.deps.now()).toISOString(),
      elementKey: payload.placement,
      numericValue: payload.milestonePct,
      metadata: {
        videoId: payload.videoId,
        placement: payload.placement,
        milestonePct: payload.milestonePct,
        maxPositionPct: Math.max(payload.milestonePct, Math.min(100, Math.round(payload.maxPositionPct))),
        maxPositionSec: Math.max(0, Math.min(7200, Math.round(payload.maxPositionSec))),
        effectiveWatchSec: Math.max(0, Math.min(14400, Math.round(payload.effectiveWatchSec))),
        durationSec: Math.max(0, Math.min(7200, Math.round(payload.durationSec)))
      }
    });

    return true;
  }

  public trackVideoComplete(payload: {
    videoId: string;
    placement: 'hero_main_video' | 'purchase_guide_modal_video';
    maxPositionPct: number;
    maxPositionSec: number;
    effectiveWatchSec: number;
    durationSec: number;
  }): boolean {
    if (!this.isAllowed()) return false;
    const session = this.ensureSession();
    const dedupeKey = `video_complete:${payload.placement}:${payload.videoId}`;
    if (this.hasEmitted(session, dedupeKey)) return false;

    this.markEmitted(session, dedupeKey);

    this.enqueueEvent({
      eventUid: generateUuidV4(),
      eventName: 'hosting_video_complete',
      occurredAt: new Date(this.deps.now()).toISOString(),
      elementKey: payload.placement,
      numericValue: 100,
      metadata: {
        videoId: payload.videoId,
        placement: payload.placement,
        maxPositionPct: Math.max(90, Math.min(100, Math.round(payload.maxPositionPct))),
        maxPositionSec: Math.max(0, Math.min(7200, Math.round(payload.maxPositionSec))),
        effectiveWatchSec: Math.max(0, Math.min(14400, Math.round(payload.effectiveWatchSec))),
        durationSec: Math.max(0, Math.min(7200, Math.round(payload.durationSec)))
      }
    });

    return true;
  }

  public trackCtaClick(payload: {
    elementKey: string;
    ctaType: HostingCtaType;
    placement: string;
    linkMode?: HostingLinkMode;
  }): boolean {
    if (!this.isAllowed()) return false;
    const session = this.ensureSession();
    const timeSinceEntrySec = this.getTimeSinceEntrySec(session);

    this.enqueueEvent({
      eventUid: generateUuidV4(),
      eventName: 'hosting_cta_click',
      occurredAt: new Date(this.deps.now()).toISOString(),
      elementKey: payload.elementKey,
      numericValue: timeSinceEntrySec,
      metadata: {
        ctaType: payload.ctaType,
        placement: payload.placement,
        linkMode: payload.linkMode || 'internal',
        timeSinceEntrySec
      }
    });

    if (payload.ctaType === 'internal') {
      void this.flush({ urgent: true });
    }

    return true;
  }

  public trackWhatsAppClick(payload: {
    elementKey: string;
    intent: HostingWhatsAppIntent;
    placement: string;
  }): boolean {
    if (!this.isAllowed()) return false;
    const session = this.ensureSession();
    const timeSinceEntrySec = this.getTimeSinceEntrySec(session);

    this.enqueueEvent(
      {
        eventUid: generateUuidV4(),
        eventName: 'hosting_whatsapp_click',
        occurredAt: new Date(this.deps.now()).toISOString(),
        elementKey: payload.elementKey,
        numericValue: timeSinceEntrySec,
        metadata: {
          intent: payload.intent,
          placement: payload.placement,
          timeSinceEntrySec
        }
      },
      { immediate: true, preferBeaconOnUnload: false }
    );

    return true;
  }

  public trackFaqOpen(faqId: string, faqIndex: number): boolean {
    if (!this.isAllowed()) return false;
    const session = this.ensureSession();
    const dedupeKey = `faq_open:${faqId}`;
    if (this.hasEmitted(session, dedupeKey)) return false;

    this.markEmitted(session, dedupeKey);
    const safeIndex = Math.max(1, Math.min(50, Math.round(faqIndex)));
    const timeSinceEntrySec = this.getTimeSinceEntrySec(session);

    this.enqueueEvent({
      eventUid: generateUuidV4(),
      eventName: 'hosting_faq_open',
      occurredAt: new Date(this.deps.now()).toISOString(),
      elementKey: faqId,
      numericValue: safeIndex,
      metadata: {
        faqIndex: safeIndex,
        timeSinceEntrySec
      }
    });

    return true;
  }

  public trackOutboundClick(payload: {
    elementKey: string;
    placement: string;
    destinationUrl: string;
    linkMode: 'personalized' | 'generic';
    targetBlank?: boolean;
  }): boolean {
    if (!this.isAllowed()) return false;
    const session = this.ensureSession();
    const timeSinceEntrySec = this.getTimeSinceEntrySec(session);

    this.enqueueEvent(
      {
        eventUid: generateUuidV4(),
        eventName: 'hosting_outbound_click',
        occurredAt: new Date(this.deps.now()).toISOString(),
        elementKey: payload.elementKey,
        numericValue: timeSinceEntrySec,
        metadata: {
          destinationDomain: resolveOutboundDomain(payload.destinationUrl),
          destinationType: 'dreamhost_affiliate',
          sourceParam: 'paginahosting',
          placement: payload.placement,
          linkMode: payload.linkMode,
          targetBlank: payload.targetBlank !== false,
          timeSinceEntrySec
        }
      },
      { immediate: true, preferBeaconOnUnload: false }
    );

    return true;
  }

  /**
   * Devuelve las credenciales de sesión para adjuntar en `/api/auth/login` o `/api/auth/register`.
   * Devuelve `null` si no hay consentimiento de analítica o no existe una sesión previa de `/hosting`.
   */
  public getPendingSessionForAuth(): HostingSessionCredentials | null {
    if (!this.isAllowed()) return null;
    const existing = this.loadSessionIfExists();
    if (!existing) return null;
    return {
      visitSessionId: existing.visitSessionId,
      sessionSecret: existing.sessionSecret
    };
  }

  /**
   * Marca la sesión como vinculada tras un login/registro exitoso que ya envió `hostingSession`.
   */
  public markSessionStitched(userId: number | string | null | undefined): void {
    const numericId = Number(userId);
    if (!Number.isInteger(numericId) || numericId <= 0) return;
    const existing = this.loadSessionIfExists();
    if (!existing) return;
    existing.stitchedUserId = numericId;
    this.session = existing;
    this.persistSession(existing);
  }

  /**
   * Vincula una sesión anónima existente con un usuario recién autenticado usando
   * `POST /api/hosting-analytics/sessions/stitch` y `Authorization: Bearer <token>`.
   */
  public async stitchSessionIfNeeded(userId: number | string | null | undefined): Promise<boolean> {
    if (!this.isAllowed()) return false;
    const numericId = Number(userId);
    if (!Number.isInteger(numericId) || numericId <= 0) return false;

    const token = this.deps.getAuthToken();
    if (!token) return false;

    const existing = this.loadSessionIfExists();
    if (!existing) return false;
    // Si la sesión nació ya autenticada o ya está vinculada a este usuario, no llamar /sessions/stitch
    if (existing.startedAuthenticated === true || existing.stitchedUserId === numericId) return false;
    if (this.stitchInFlightUserId === numericId) return false;

    this.stitchInFlightUserId = numericId;
    try {
      // Si había eventos pendientes en cola sin enviar aún, despacharlos primero con Bearer
      // (el backend creará/vinculará la sesión atómicamente en /events).
      if (this.queue.length > 0) {
        await this.flush({ urgent: true });
      }

      const endpoint = `${this.deps.getApiBaseUrl()}/hosting-analytics/sessions/stitch`;
      const res = await this.deps.fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          visitSessionId: existing.visitSessionId,
          sessionSecret: existing.sessionSecret
        }),
        keepalive: true
      });
      if (res.ok) {
        existing.stitchedUserId = numericId;
        this.session = existing;
        this.persistSession(existing);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      if (this.stitchInFlightUserId === numericId) {
        this.stitchInFlightUserId = null;
      }
    }
  }

  /**
   * Limpia la sesión local de analítica comercial al cerrar sesión o revocar consentimiento,
   * garantizando que en navegadores compartidos no se mezcle identidad ni historial.
   */
  public clearLocalStateAndStorage(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.queue = [];
    this.session = null;
    this.visitorId = null;
    this.stitchInFlightUserId = null;

    removeStorageKey(this.deps.getSessionStorage(), HOSTING_SESSION_STORAGE_KEY);
    removeStorageKey(this.deps.getLocalStorage(), HOSTING_VISITOR_STORAGE_KEY);
    removeStorageKey(this.deps.getLocalStorage(), HOSTING_ENTRY_HINT_KEY);
  }

  /**
   * Construye el payload exacto esperado por `POST /api/hosting-analytics/events`.
   */
  public buildIngestPayload(
    events: HostingEventItem[],
    sessionOverride?: StoredHostingVisitSession
  ): HostingIngestPayload | null {
    const prefs = this.deps.getConsent();
    if (!canTrackHostingAnalytics(prefs)) return null;

    const session = sessionOverride || this.loadSessionIfExists();
    if (!session || events.length === 0) return null;

    const visitorId = this.ensureVisitorId();
    const attribution = buildSafeHostingAttribution({
      marketingAllowed: prefs.marketing === true,
      locationHref: this.deps.getLocationHref(),
      referrer: this.deps.getReferrer()
    });

    const payload: HostingIngestPayload = {
      visitSessionId: session.visitSessionId,
      sessionSecret: session.sessionSecret,
      ...(visitorId ? { visitorId } : {}),
      pagePath: this.activePagePath,
      entrySource: session.entrySource,
      landingVersion: HOSTING_LANDING_VERSION,
      viewportBucket: resolveViewportBucket(this.deps.getViewportWidth()),
      consent: {
        status: 'granted',
        analytics: true,
        marketing: prefs.marketing === true,
        policyVersion: prefs.policyVersion || CONSENT_POLICY_VERSION
      },
      ...(attribution ? { attribution } : {}),
      events
    };

    return payload;
  }

  /**
   * Envía la cola acumulada en lotes seguros (<= 15 eventos y <= 15.5 KB).
   */
  public async flush(options: { urgent?: boolean; isUnload?: boolean } = {}): Promise<void> {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (!this.isAllowed()) {
      this.queue = [];
      return;
    }

    if (this.queue.length === 0) return;

    const session = this.loadSessionIfExists();
    if (!session) {
      this.queue = [];
      return;
    }

    const pending = this.queue.splice(0, this.queue.length);
    const chunks = this.chunkEventsSafely(pending, session);

    for (const chunk of chunks) {
      const payload = this.buildIngestPayload(chunk, session);
      if (!payload) continue;
      await this.dispatchPayload(payload, options);
    }
  }

  public getPendingQueueLength(): number {
    return this.queue.length;
  }

  private enqueueEvent(
    event: HostingEventItem,
    options: { immediate?: boolean; preferBeaconOnUnload?: boolean } = {}
  ): void {
    if (!this.isAllowed()) return;
    this.queue.push(event);

    if (options.immediate || this.queue.length >= MAX_BATCH_EVENTS) {
      void this.flush({ urgent: true });
      return;
    }

    if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, FLUSH_DEBOUNCE_MS);
    }
  }

  private chunkEventsSafely(
    events: HostingEventItem[],
    session: StoredHostingVisitSession
  ): HostingEventItem[][] {
    const chunks: HostingEventItem[][] = [];
    let current: HostingEventItem[] = [];

    for (const event of events) {
      const candidate = [...current, event];
      const payload = this.buildIngestPayload(candidate, session);
      const serialized = payload ? JSON.stringify(payload) : '';

      if (
        current.length > 0 &&
        (candidate.length > MAX_BATCH_EVENTS || byteLength(serialized) > MAX_PAYLOAD_BYTES)
      ) {
        chunks.push(current);
        current = [event];
      } else {
        current = candidate;
      }
    }

    if (current.length > 0) {
      chunks.push(current);
    }

    return chunks;
  }

  private async dispatchPayload(
    payload: HostingIngestPayload,
    options: { urgent?: boolean; isUnload?: boolean }
  ): Promise<void> {
    const endpoint = `${this.deps.getApiBaseUrl()}/hosting-analytics/events`;
    const body = JSON.stringify(payload);
    const token = this.deps.getAuthToken();

    const canUseBeaconSafely =
      !token ||
      payload.events.every((event) => SENDBEACON_BOUND_EXIT_EVENTS.has(event.eventName));

    // En cierre/ocultación de pestaña sin JWT (o con eventos de salida permitidos), sendBeacon es lo más fiable.
    if (options.isUnload && canUseBeaconSafely) {
      try {
        const blob =
          typeof Blob !== 'undefined'
            ? new Blob([body], { type: 'text/plain;charset=UTF-8' })
            : body;
        const sent = this.deps.sendBeaconFn(endpoint, blob);
        if (sent) return;
      } catch {
        // Fallback a fetch keepalive abajo
      }
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await this.deps.fetchFn(endpoint, {
        method: 'POST',
        headers,
        body,
        keepalive: true
      });

      if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
        let errorCode = 'HTTP_ERROR';
        try {
          if (typeof res.json === 'function') {
            const parsed = (await res.json()) as { code?: unknown } | null;
            if (parsed && typeof parsed.code === 'string' && parsed.code.trim()) {
              errorCode = parsed.code.trim();
            }
          }
        } catch {
          // noop
        }

        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn(`[HostingAnalytics] Evento no registrado en /events (HTTP ${res.status}): ${errorCode}`);
        }

        if ((res.status === 403 || res.status === 409) && RECOVERABLE_RESET_ERROR_CODES.has(errorCode)) {
          this.resetSessionOnly();
          return;
        }

        if (res.status >= 500 || res.status === 429) {
          this.rollbackDedupeKeysForEvents(payload.events);
        }
      }
    } catch {
      let beaconDelivered = false;
      // Último intento silencioso vía sendBeacon únicamente si es seguro (sin JWT requerido)
      if (canUseBeaconSafely) {
        try {
          const blob =
            typeof Blob !== 'undefined'
              ? new Blob([body], { type: 'text/plain;charset=UTF-8' })
              : body;
          beaconDelivered = Boolean(this.deps.sendBeaconFn(endpoint, blob));
        } catch {
          // Nunca romper la experiencia comercial
        }
      }
      if (!beaconDelivered) {
        this.rollbackDedupeKeysForEvents(payload.events);
      }
    }
  }

  private resetSessionOnly(): void {
    this.session = null;
    this.stitchInFlightUserId = null;
    removeStorageKey(this.deps.getSessionStorage(), HOSTING_SESSION_STORAGE_KEY);
  }

  private deriveDedupeKeyForEvent(event: HostingEventItem): string | null {
    switch (event.eventName) {
      case 'hosting_page_view':
        return event.elementKey ? `page_view:${event.elementKey}` : null;
      case 'hosting_section_view':
        return event.elementKey ? `section_view:${event.elementKey}` : null;
      case 'hosting_video_start': {
        const videoId = typeof event.metadata?.videoId === 'string' ? event.metadata.videoId : '';
        return event.elementKey && videoId ? `video_start:${event.elementKey}:${videoId}` : null;
      }
      case 'hosting_video_progress': {
        const videoId = typeof event.metadata?.videoId === 'string' ? event.metadata.videoId : '';
        const milestone = event.metadata?.milestonePct ?? event.numericValue;
        return event.elementKey && videoId && milestone ? `video_progress:${event.elementKey}:${videoId}:${milestone}` : null;
      }
      case 'hosting_video_complete': {
        const videoId = typeof event.metadata?.videoId === 'string' ? event.metadata.videoId : '';
        return event.elementKey && videoId ? `video_complete:${event.elementKey}:${videoId}` : null;
      }
      case 'hosting_faq_open':
        return event.elementKey ? `faq_open:${event.elementKey}` : null;
      default:
        return null;
    }
  }

  private rollbackDedupeKeysForEvents(events: HostingEventItem[]): void {
    const existing = this.loadSessionIfExists();
    if (!existing) return;
    const keysToRemove = new Set<string>();
    for (const evt of events) {
      const key = this.deriveDedupeKeyForEvent(evt);
      if (key) keysToRemove.add(key);
    }
    if (keysToRemove.size === 0) return;
    const nextKeys = existing.emittedDedupeKeys.filter((k) => !keysToRemove.has(k));
    if (nextKeys.length !== existing.emittedDedupeKeys.length) {
      existing.emittedDedupeKeys = nextKeys;
      this.session = existing;
      this.persistSession(existing);
    }
  }

  private isSessionExpired(session: StoredHostingVisitSession): boolean {
    const nowMs = this.deps.now();
    const lastRef =
      typeof session.lastActivityAtMs === 'number' && Number.isFinite(session.lastActivityAtMs)
        ? session.lastActivityAtMs
        : session.startedAtMs;
    return nowMs - lastRef > SESSION_IDLE_TTL_MS;
  }

  private loadSessionIfExists(): StoredHostingVisitSession | null {
    if (this.session) {
      if (this.isSessionExpired(this.session)) {
        this.resetSessionOnly();
        return null;
      }
      return this.session;
    }
    const stored = readStorageJson<StoredHostingVisitSession>(
      this.deps.getSessionStorage(),
      HOSTING_SESSION_STORAGE_KEY
    );
    if (isValidStoredSession(stored)) {
      if (this.isSessionExpired(stored)) {
        this.resetSessionOnly();
        return null;
      }
      this.session = stored;
      return stored;
    }
    return null;
  }

  private ensureSession(
    explicitEntrySource?: string | null,
    authenticatedUserId: number | null = null
  ): StoredHostingVisitSession {
    const existing = this.loadSessionIfExists();
    if (existing) {
      existing.lastActivityAtMs = this.deps.now();
      this.persistSession(existing);
      return existing;
    }

    const hintSource = consumeHostingEntryHint(this.deps.getLocalStorage(), this.deps.now());
    const entrySource = resolveEntrySource({
      explicitSource: explicitEntrySource,
      hintSource,
      referrer: this.deps.getReferrer(),
      currentHostname: this.deps.getLocationHostname()
    });

    const isStartedAuthenticated = Boolean(authenticatedUserId && this.deps.getAuthToken());
    const nowMs = this.deps.now();

    const created: StoredHostingVisitSession = {
      visitSessionId: generateUuidV4(),
      sessionSecret: generateSessionSecret(),
      startedAtMs: nowMs,
      lastActivityAtMs: nowMs,
      entrySource,
      stitchedUserId: isStartedAuthenticated ? authenticatedUserId : null,
      startedAuthenticated: isStartedAuthenticated,
      emittedDedupeKeys: []
    };

    this.session = created;
    this.persistSession(created);
    return created;
  }

  private persistSession(session: StoredHostingVisitSession): void {
    if (!this.isAllowed()) return;
    writeStorageJson(this.deps.getSessionStorage(), HOSTING_SESSION_STORAGE_KEY, session);
  }

  private ensureVisitorId(): string | undefined {
    if (!this.isAllowed()) return undefined;
    if (this.visitorId && UUID_V4_REGEX.test(this.visitorId)) return this.visitorId;

    const ls = this.deps.getLocalStorage();
    try {
      const existing = ls?.getItem(HOSTING_VISITOR_STORAGE_KEY);
      if (existing && UUID_V4_REGEX.test(existing)) {
        this.visitorId = existing;
        return existing;
      }
      const created = generateUuidV4();
      this.visitorId = created;
      ls?.setItem(HOSTING_VISITOR_STORAGE_KEY, created);
      return created;
    } catch {
      const created = generateUuidV4();
      this.visitorId = created;
      return created;
    }
  }

  private hasEmitted(session: StoredHostingVisitSession, dedupeKey: string): boolean {
    return session.emittedDedupeKeys.includes(dedupeKey);
  }

  private markEmitted(session: StoredHostingVisitSession, dedupeKey: string): void {
    if (session.emittedDedupeKeys.includes(dedupeKey)) return;
    session.emittedDedupeKeys.push(dedupeKey);
    if (session.emittedDedupeKeys.length > MAX_STORED_DEDUPE_KEYS) {
      session.emittedDedupeKeys = session.emittedDedupeKeys.slice(-MAX_STORED_DEDUPE_KEYS);
    }
    this.persistSession(session);
  }

  private getTimeSinceEntrySec(session: StoredHostingVisitSession): number {
    const elapsedSec = Math.floor((this.deps.now() - session.startedAtMs) / 1000);
    return Math.max(0, Math.min(86400, elapsedSec));
  }
}

// Singleton por defecto para la app web
export const hostingAnalytics = new HostingAnalyticsClient();

export const getPendingHostingSessionForAuth = (): HostingSessionCredentials | null =>
  hostingAnalytics.getPendingSessionForAuth();

export const markHostingSessionStitched = (userId: number | string | null | undefined): void =>
  hostingAnalytics.markSessionStitched(userId);

export const clearHostingAnalyticsSessionOnLogout = (): void =>
  hostingAnalytics.clearLocalStateAndStorage();
