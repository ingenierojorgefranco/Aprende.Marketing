import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ATTRIBUTION_STORAGE_KEY,
  captureCurrentVisit,
  clearStoredAttribution,
  consumeAttributionAfterRegistration,
  extractTouchFromLocation,
  getAttributionPayloadForRegistration,
  mergeAttributionState,
  readStoredAttribution
} from '../services/attributionTracker.ts';
import {
  CONSENT_STORAGE_KEY,
  initGoogleConsentModeDefault,
  saveConsentPreferences
} from '../services/consentManager.ts';
import {
  buildOpaqueRegistrationConversionId,
  pushVirtualPageView,
  resetTrackingRuntimeForTests,
  setRuntimeTrackingConfig,
  trackUserRegistration
} from '../services/trackingEvents.ts';
import {
  CHANNEL_CODES,
  buildAttributionRecord,
  classifyChannel
} from '../backend/attributionService.js';
import {
  extractGoogleAnalyticsId,
  extractGoogleTagManagerOrAdsId,
  validateAndNormalizeTrackingPayload
} from '../backend/trackingConfigUtils.js';

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  key(index) {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key) {
    this.map.delete(key);
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
}

const setupBrowserEnv = (initialPath = '/', initialSearch = '', referrer = '') => {
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  const listeners = new Map();
  const dataLayer = [];
  const gtagCalls = [];
  const fbqCalls = [];

  const mockWindow = {
    localStorage,
    sessionStorage,
    dataLayer,
    location: {
      pathname: initialPath,
      search: initialSearch,
      hostname: 'aprende.marketing',
      href: `https://aprende.marketing${initialPath}${initialSearch}`
    },
    gtag: (...args) => {
      gtagCalls.push(args);
      dataLayer.push(args);
    },
    fbq: (...args) => {
      fbqCalls.push(args);
    },
    addEventListener: (type, cb) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(cb);
    },
    removeEventListener: (type, cb) => {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent: (event) => {
      listeners.get(event.type)?.forEach((cb) => cb(event));
      return true;
    }
  };

  globalThis.window = mockWindow;
  globalThis.document = {
    referrer,
    title: 'Aprende.Marketing'
  };
  if (typeof globalThis.CustomEvent === 'undefined') {
    globalThis.CustomEvent = class CustomEvent extends Event {
      constructor(type, init) {
        super(type);
        this.detail = init?.detail;
      }
    };
  }

  clearStoredAttribution();
  resetTrackingRuntimeForTests();
  localStorage.removeItem(CONSENT_STORAGE_KEY);
  localStorage.removeItem(ATTRIBUTION_STORAGE_KEY);

  return { mockWindow, localStorage, sessionStorage, dataLayer, gtagCalls, fbqCalls };
};

const LANDINGS = [
  { code: 'LP01', path: '/empieza/desde-cero', clickParam: 'gclid', clickVal: 'GCLID_LP01_AAA' },
  { code: 'LP02', path: '/empieza/afiliados-hotmart', clickParam: 'gbraid', clickVal: 'GBRAID_LP02_BBB' },
  { code: 'LP03', path: '/empieza/primeras-ventas', clickParam: 'wbraid', clickVal: 'WBRAID_LP03_CCC' }
];

test('1. LP01, LP02 y LP03 con consentimiento previo preservan landing_page original tras navegar a /register y /login', () => {
  for (const lp of LANDINGS) {
    const query = `?utm_source=google&utm_medium=cpc&utm_campaign=camp_${lp.code}&${lp.clickParam}=${lp.clickVal}`;
    setupBrowserEnv(lp.path, query);
    saveConsentPreferences({ analytics: true, marketing: true });

    const initial = captureCurrentVisit({ pathname: lp.path, search: query });
    assert.ok(initial, `${lp.code} debe guardar atribución con consentimiento`);
    const originalVisitedAt = initial.firstTouch.visited_at;

    // Navegación interna hacia /login y luego /register con query reenviada (comportamiento de EmpiezaLayout)
    captureCurrentVisit({ pathname: '/login', search: query });
    const afterRegister = captureCurrentVisit({ pathname: '/register', search: query });
    assert.ok(afterRegister);

    assert.equal(afterRegister.firstTouch.landing_page, lp.path);
    assert.equal(afterRegister.lastTouch.landing_page, lp.path);
    assert.equal(afterRegister.lastPaidTouch?.landing_page, lp.path);
    assert.equal(afterRegister.lastPaidTouch?.[lp.clickParam], lp.clickVal);
    assert.equal(afterRegister.lastPaidTouch?.utm_campaign, `camp_${lp.code}`);
    assert.equal(afterRegister.lastPaidTouch?.visited_at, originalVisitedAt);

    const payload = getAttributionPayloadForRegistration();
    assert.equal(payload.consentStatus, 'granted');
    assert.equal(payload.firstTouch?.landing_page, lp.path);
    assert.equal(payload.lastTouch?.landing_page, lp.path);
    assert.equal(payload.lastPaidTouch?.landing_page, lp.path);

    consumeAttributionAfterRegistration();
    assert.equal(readStoredAttribution(), null);
  }
});

test('2. LP01, LP02 y LP03 con consentimiento pendiente aceptado DURANTE /register preservan landing_page original', () => {
  for (const lp of LANDINGS) {
    const query = `?utm_source=youtube&utm_medium=paid_video&utm_campaign=yt_${lp.code}&gclid=YT_${lp.code}`;
    const env = setupBrowserEnv(lp.path, query);

    // Visita inicial en LP con consentimiento pendiente (no escribe localStorage)
    const pendingRes = captureCurrentVisit({ pathname: lp.path, search: query });
    assert.equal(pendingRes, null);
    assert.equal(env.localStorage.getItem(ATTRIBUTION_STORAGE_KEY), null);

    // Usuario hace clic al CTA -> llega a /register con los mismos UTMs reenviados aún en estado pending
    env.mockWindow.location.pathname = '/register';
    env.mockWindow.location.search = query;
    captureCurrentVisit({ pathname: '/register', search: query });
    assert.equal(env.localStorage.getItem(ATTRIBUTION_STORAGE_KEY), null);

    // Usuario acepta cookies mientras está en /register
    saveConsentPreferences({ analytics: true, marketing: true });

    // Aunque TrackingManager o la vista vuelva a evaluar /register?... tras aceptar, LP original sigue intacta
    captureCurrentVisit({ pathname: '/register', search: query });

    const payload = getAttributionPayloadForRegistration();
    assert.equal(payload.consentStatus, 'granted');
    assert.equal(payload.firstTouch?.landing_page, lp.path);
    assert.equal(payload.lastTouch?.landing_page, lp.path);
    assert.equal(payload.lastPaidTouch?.landing_page, lp.path);
    assert.equal(payload.lastPaidTouch?.utm_source, 'youtube');
    assert.equal(payload.lastPaidTouch?.utm_medium, 'paid_video');
    assert.equal(payload.lastPaidTouch?.gclid, `YT_${lp.code}`);
  }
});

test('3. Visitas posteriores legítimas actualizan lastTouch y lastPaidTouch sin corromper firstTouch ni dejarse borrar por WhatsApp/directo', () => {
  setupBrowserEnv();
  saveConsentPreferences({ analytics: true, marketing: true });

  // 1) Primera llegada: LP01 desde Google Search Ads
  const t1 = extractTouchFromLocation({
    pathname: '/empieza/desde-cero',
    search: '?utm_source=google&utm_medium=cpc&utm_campaign=search_01&gclid=GCLID_SEARCH_1',
    nowIso: '2026-12-20T10:00:00.000Z'
  });
  let state = mergeAttributionState(null, t1, '2026-12-20T10:00:00.000Z');

  // 2) Segunda llegada real: LP02 desde YouTube Ads (nueva campaña pagada)
  const t2 = extractTouchFromLocation({
    pathname: '/empieza/afiliados-hotmart',
    search: '?utm_source=youtube&utm_medium=paid_video&utm_campaign=yt_02&gbraid=GBRAID_YT_2',
    nowIso: '2026-12-21T12:00:00.000Z'
  });
  state = mergeAttributionState(state, t2, '2026-12-21T12:00:00.000Z');

  // 3) Pasa por WhatsApp antes de volver
  const t3 = extractTouchFromLocation({
    pathname: '/empieza/afiliados-hotmart',
    search: '?utm_source=whatsapp&utm_medium=whatsapp',
    nowIso: '2026-12-21T14:00:00.000Z'
  });
  state = mergeAttributionState(state, t3, '2026-12-21T14:00:00.000Z');

  // 4) Continúa internamente a /register (incluso sin UTMs o con los mismos de WhatsApp)
  const t4 = extractTouchFromLocation({
    pathname: '/register',
    search: '?utm_source=whatsapp&utm_medium=whatsapp',
    nowIso: '2026-12-21T14:02:00.000Z'
  });
  state = mergeAttributionState(state, t4, '2026-12-21T14:02:00.000Z');

  assert.equal(state.firstTouch.landing_page, '/empieza/desde-cero');
  assert.equal(state.firstTouch.gclid, 'GCLID_SEARCH_1');
  assert.equal(state.lastPaidTouch?.landing_page, '/empieza/afiliados-hotmart');
  assert.equal(state.lastPaidTouch?.utm_source, 'youtube');
  assert.equal(state.lastPaidTouch?.gbraid, 'GBRAID_YT_2');
  assert.equal(state.lastTouch.utm_source, 'whatsapp');
  assert.equal(state.lastTouch.landing_page, '/empieza/afiliados-hotmart');

  // Validar también el registro normalizado en backend (attributionService)
  const backendRec = buildAttributionRecord({
    consentStatus: 'granted',
    firstTouch: state.firstTouch,
    lastPaidTouch: state.lastPaidTouch,
    lastTouch: state.lastTouch
  });
  assert.equal(backendRec.first_touch_channel, CHANNEL_CODES.GOOGLE_ADS_UNSPECIFIED);
  assert.equal(backendRec.last_paid_touch_channel, CHANNEL_CODES.YOUTUBE_ADS);
  assert.equal(backendRec.last_touch_channel, CHANNEL_CODES.WHATSAPP);
  assert.equal(backendRec.first_touch?.landing_page, '/empieza/desde-cero');
  assert.equal(backendRec.last_paid_touch?.landing_page, '/empieza/afiliados-hotmart');
});

test('4. Llegada directa nueva a /register con nueva campaña sí actualiza atribución legítimamente', () => {
  setupBrowserEnv();
  saveConsentPreferences({ analytics: true, marketing: true });

  // Llegada previa a LP01 orgánica/directa
  const t1 = extractTouchFromLocation({
    pathname: '/empieza/desde-cero',
    search: '',
    nowIso: '2026-12-20T09:00:00.000Z'
  });
  let state = mergeAttributionState(null, t1, '2026-12-20T09:00:00.000Z');

  // Nueva llegada real desde un anuncio apuntando directamente a /register con señales nuevas
  const t2 = extractTouchFromLocation({
    pathname: '/register',
    search: '?utm_source=youtube&utm_medium=paid_video&gclid=DIRECT_REG_YT',
    nowIso: '2026-12-21T09:00:00.000Z'
  });
  state = mergeAttributionState(state, t2, '2026-12-21T09:00:00.000Z');

  assert.equal(state.firstTouch.landing_page, '/empieza/desde-cero');
  assert.equal(state.lastPaidTouch?.landing_page, '/register');
  assert.equal(state.lastPaidTouch?.gclid, 'DIRECT_REG_YT');
  assert.equal(state.lastTouch.utm_source, 'youtube');
});

test('5. Consentimiento pendiente, denegado y revocado protegen privacidad sin bloquear registro', () => {
  const env = setupBrowserEnv('/empieza/desde-cero', '?utm_source=google&utm_medium=cpc&gclid=TEST_PRIV');
  initGoogleConsentModeDefault();

  // Por defecto: denied en Google Consent Mode v2
  const defaultConsentCall = env.gtagCalls.find((c) => c[0] === 'consent' && c[1] === 'default');
  assert.ok(defaultConsentCall);
  assert.equal(defaultConsentCall[2].ad_storage, 'denied');
  assert.equal(defaultConsentCall[2].analytics_storage, 'denied');

  // Pendiente -> sin almacenamiento y payload sin toques
  captureCurrentVisit({ pathname: '/empieza/desde-cero', search: '?utm_source=google&utm_medium=cpc&gclid=TEST_PRIV' });
  const pendingPayload = getAttributionPayloadForRegistration();
  assert.equal(pendingPayload.consentStatus, 'pending');
  assert.equal(pendingPayload.firstTouch, null);
  assert.equal(pendingPayload.lastPaidTouch, null);

  // Denegado -> sin almacenamiento y sign_up bloqueado
  saveConsentPreferences({ analytics: false, marketing: false });
  setRuntimeTrackingConfig({ gtmId: 'GTM-5C89RMLR' });
  const deniedEvent = trackUserRegistration({ userId: 777, method: 'email', landingPage: '/empieza/desde-cero' });
  assert.equal(deniedEvent.fired, false);
  assert.equal(deniedEvent.reason, 'no_consent');

  // Concedido -> guarda atribución; luego revocado -> limpia storage y actualiza Consent Mode a denied
  saveConsentPreferences({ analytics: true, marketing: true });
  captureCurrentVisit({ pathname: '/empieza/desde-cero', search: '?utm_source=google&utm_medium=cpc&gclid=TEST_PRIV' });
  assert.ok(readStoredAttribution());

  saveConsentPreferences({ analytics: false, marketing: false });
  assert.equal(readStoredAttribution(), null);
  const lastUpdateCall = [...env.gtagCalls].reverse().find((c) => c[0] === 'consent' && c[1] === 'update');
  assert.ok(lastUpdateCall);
  assert.equal(lastUpdateCall[2].ad_storage, 'denied');
  assert.equal(lastUpdateCall[2].analytics_storage, 'denied');
});

test('6. Deduplicación estricta de sign_up: ID opaco estable, único disparo en GTM sin duplicar gtag ni filtrar PII', () => {
  const env = setupBrowserEnv('/register', '?utm_source=youtube&utm_medium=paid_video&gclid=SECRET');
  saveConsentPreferences({ analytics: true, marketing: true });
  setRuntimeTrackingConfig({
    gtmId: 'GTM-5C89RMLR',
    googleAnalyticsId: null,
    googleAdsConversionTarget: 'AW-123456789/AbCdEfGhIjKl',
    facebookPixelId: '1234567890123456'
  });

  // Sin userId confirmado por backend -> no dispara
  const unconfirmed = trackUserRegistration({ userId: null, method: 'email', landingPage: '/empieza/desde-cero' });
  assert.equal(unconfirmed.fired, false);
  assert.equal(unconfirmed.reason, 'missing_user_id');

  // ID opaco determinístico y distinto entre cuentas
  const idA1 = buildOpaqueRegistrationConversionId(4201);
  const idA2 = buildOpaqueRegistrationConversionId('4201');
  const idB = buildOpaqueRegistrationConversionId(4202);
  assert.ok(idA1 && /^am_reg_[0-9a-f]{16}$/.test(idA1));
  assert.equal(idA1, idA2);
  assert.notEqual(idA1, idB);
  assert.ok(!idA1.includes('4201'), 'El ID opaco no debe exponer el ID secuencial de BD');

  // Disparo confirmado
  const first = trackUserRegistration({
    userId: 4201,
    method: 'email',
    landingPage: '/empieza/desde-cero?email=user@test.com&gclid=SECRET'
  });
  assert.equal(first.fired, true);
  assert.equal(first.conversionId, idA1);
  assert.deepEqual(first.dispatchedTo, ['gtm_datalayer', 'meta_pixel']);

  // En modo GTM, NO debe disparar gtag('event', 'sign_up') ni gtag('event', 'conversion') directos (cero duplicación)
  const gtagSignUpCalls = env.gtagCalls.filter((c) => c[0] === 'event' && (c[1] === 'sign_up' || c[1] === 'conversion'));
  assert.equal(gtagSignUpCalls.length, 0);

  // Exactamente 1 evento `sign_up` en dataLayer con transaction_id/event_id opacos y landing limpia sin query ni PII
  const signUpEvents = env.dataLayer.filter((item) => item && !Array.isArray(item) && item.event === 'sign_up');
  assert.equal(signUpEvents.length, 1);
  assert.equal(signUpEvents[0].transaction_id, idA1);
  assert.equal(signUpEvents[0].event_id, idA1);
  assert.equal(signUpEvents[0].landing_page, '/empieza/desde-cero');
  assert.equal(signUpEvents[0].method, 'email');
  assert.equal('user_id' in signUpEvents[0], false);
  assert.equal('email' in signUpEvents[0], false);

  // Meta Pixel recibe exactamente 1 evento CompleteRegistration con eventID oficial
  const metaRegCalls = env.fbqCalls.filter((c) => c[0] === 'track' && c[1] === 'CompleteRegistration');
  assert.equal(metaRegCalls.length, 1);
  assert.deepEqual(metaRegCalls[0][3], { eventID: idA1 });

  // Segundo intento para el mismo usuario -> bloqueado (deduplicación estricta)
  const duplicate = trackUserRegistration({
    userId: 4201,
    method: 'email',
    landingPage: '/empieza/desde-cero'
  });
  assert.equal(duplicate.fired, false);
  assert.equal(duplicate.reason, 'already_emitted');
  assert.equal(env.dataLayer.filter((item) => item && !Array.isArray(item) && item.event === 'sign_up').length, 1);
});

test('7. Modo GA4 directo (sin GTM) dispara gtag dirigido con send_to y sin duplicar dataLayer', () => {
  const env = setupBrowserEnv('/register', '');
  saveConsentPreferences({ analytics: true, marketing: false });
  setRuntimeTrackingConfig({
    gtmId: null,
    googleAnalyticsId: 'G-DIRECT1234',
    googleAdsConversionTarget: null,
    facebookPixelId: null
  });

  const res = trackUserRegistration({
    userId: 9001,
    method: 'email',
    landingPage: '/empieza/primeras-ventas'
  });
  assert.equal(res.fired, true);
  assert.deepEqual(res.dispatchedTo, ['ga4_direct']);

  const directCalls = env.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'sign_up');
  assert.equal(directCalls.length, 1);
  assert.equal(directCalls[0][2].send_to, 'G-DIRECT1234');
  assert.equal(directCalls[0][2].landing_page, '/empieza/primeras-ventas');

  // Ningún objeto GTM push `{ event: 'sign_up' }` cuando GTM no está activo
  const gtmObjEvents = env.dataLayer.filter((item) => item && !Array.isArray(item) && item.event === 'sign_up');
  assert.equal(gtmObjEvents.length, 0);
});

test('8. Navegación SPA (virtual_page_view) respeta analítica vs marketing de forma independiente y protege contra PII', () => {
  const env = setupBrowserEnv(
    '/empieza/desde-cero',
    '?utm_source=google&utm_medium=cpc&gclid=XYZ123&email=test@demo.com'
  );
  setRuntimeTrackingConfig({ gtmId: 'GTM-MZZSM3JP' });

  // 1) Sin consentimiento -> no dispara
  pushVirtualPageView({ pagePath: '/empieza/desde-cero?email=test@demo.com' });
  assert.equal(env.dataLayer.filter((e) => e?.event === 'virtual_page_view').length, 0);

  // 2) Solo publicidad (analytics=false, marketing=true) -> NO dispara virtual_page_view (es evento de analítica)
  saveConsentPreferences({ analytics: false, marketing: true });
  pushVirtualPageView({ pagePath: '/empieza/desde-cero' });
  assert.equal(env.dataLayer.filter((e) => e?.event === 'virtual_page_view').length, 0);

  // 3) Solo analítica (analytics=true, marketing=false) -> SÍ dispara, pero SIN UTMs ni gclid en page_location
  saveConsentPreferences({ analytics: true, marketing: false });
  pushVirtualPageView({ pagePath: '/empieza/desde-cero?email=test@demo.com&gclid=XYZ123' });
  let vpv = env.dataLayer.filter((e) => e?.event === 'virtual_page_view');
  assert.equal(vpv.length, 1);
  assert.equal(vpv[0].page_path, '/empieza/desde-cero');
  assert.equal(vpv[0].page_location, 'https://aprende.marketing/empieza/desde-cero');
  assert.equal(vpv[0].analytics_consent, true);
  assert.equal(vpv[0].marketing_consent, false);

  // 4) Analítica + Publicidad -> dispara conservando únicamente UTMs/gclid permitidos y jamás PII
  saveConsentPreferences({ analytics: true, marketing: true });
  pushVirtualPageView({ pagePath: '/empieza/desde-cero?email=test@demo.com&gclid=XYZ123' });
  vpv = env.dataLayer.filter((e) => e?.event === 'virtual_page_view');
  assert.equal(vpv.length, 2);
  assert.equal(vpv[1].page_path, '/empieza/desde-cero');
  assert.equal(
    vpv[1].page_location,
    'https://aprende.marketing/empieza/desde-cero?utm_source=google&utm_medium=cpc&gclid=XYZ123'
  );
  assert.equal(vpv[1].page_location.includes('email'), false);
  assert.equal(vpv[1].analytics_consent, true);
  assert.equal(vpv[1].marketing_consent, true);
});

test('9. Configuración de GTM-5C89RMLR y separación estricta GA4 vs GTM en backend/trackingConfigUtils.js', () => {
  const officialGtmSnippet = `<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-5C89RMLR"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>`;

  // Configuración oficial correcta: GTM-5C89RMLR en googleTagManagerId, GA4 vacío
  const validGtm = validateAndNormalizeTrackingPayload({
    googleAnalyticsId: '',
    googleTagManagerId: officialGtmSnippet,
    googleAdsConversionLabel: '',
    facebookPixelId: ''
  });
  assert.equal(validGtm.valid, true);
  assert.equal(validGtm.normalized.googleTagManagerId, 'GTM-5C89RMLR');
  assert.equal(validGtm.normalized.googleAnalyticsId, '');

  // Pegar GTM-5C89RMLR por error en el campo de GA4 debe ser rechazado con guía clara
  const misplacedGtm = validateAndNormalizeTrackingPayload({
    googleAnalyticsId: officialGtmSnippet,
    googleTagManagerId: ''
  });
  assert.equal(misplacedGtm.valid, false);
  assert.ok(misplacedGtm.errors[0].includes('GTM-5C89RMLR'));
  assert.ok(misplacedGtm.errors[0].includes('Google Tag Manager'));

  // GA4 directo (G-...) sigue funcionando en su campo
  assert.equal(extractGoogleAnalyticsId('G-ABCD1234EF'), 'G-ABCD1234EF');
  assert.equal(extractGoogleTagManagerOrAdsId('GTM-5C89RMLR'), 'GTM-5C89RMLR');

  // Rechaza scripts maliciosos
  const xss = validateAndNormalizeTrackingPayload({
    googleTagManagerId: '<script>alert("xss")</script>'
  });
  assert.equal(xss.valid, false);
});

test('10. Clasificación real en backend de YouTube Ads (utm_source=youtube & utm_medium=paid_video) y Google Search Ads', () => {
  assert.equal(
    classifyChannel({
      utm_source: 'youtube',
      utm_medium: 'paid_video',
      utm_campaign: 'yt_lp01_desde_cero',
      landing_page: '/empieza/desde-cero'
    }),
    CHANNEL_CODES.YOUTUBE_ADS
  );

  assert.equal(
    classifyChannel({
      utm_source: 'youtube',
      utm_medium: 'paid_video',
      gclid: 'YT_CLICK_999',
      landing_page: '/empieza/afiliados-hotmart'
    }),
    CHANNEL_CODES.YOUTUBE_ADS
  );

  assert.equal(
    classifyChannel({
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'search_lp03_primeras_ventas',
      gclid: 'SEARCH_CLICK_123',
      landing_page: '/empieza/primeras-ventas'
    }),
    CHANNEL_CODES.GOOGLE_ADS_UNSPECIFIED
  );
});
