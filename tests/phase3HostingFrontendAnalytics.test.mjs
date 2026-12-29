import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HostingAnalyticsClient,
  HOSTING_ENTRY_HINT_KEY,
  HOSTING_SESSION_STORAGE_KEY,
  HOSTING_VISITOR_STORAGE_KEY,
  buildSafeHostingAttribution,
  resolveEntrySource,
  resolveOutboundDomain,
  resolveViewportBucket
} from '../services/hostingAnalyticsClient.ts';
import { HostingVideoWatchTracker } from '../services/hostingVideoTracker.ts';
import { validateFrontendIngestPayload } from '../backend/hostingAnalyticsService.js';

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  get length() {
    return this.map.size;
  }
  key(index) {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null;
  }
  setItem(k, v) {
    this.map.set(String(k), String(v));
  }
  removeItem(k) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

const createTestHarness = ({
  consent = {
    status: 'granted',
    analytics: true,
    marketing: true,
    policyVersion: '2026-04-consent-v1',
    updatedAt: new Date().toISOString()
  },
  token = null,
  locationHref = 'https://aprende.marketing/hosting?utm_source=meta&utm_medium=cpc&utm_campaign=pro_offer&fbclid=fb_123',
  locationHostname = 'aprende.marketing',
  referrer = 'https://l.instagram.com/',
  viewportWidth = 1366,
  sessionStorage = new MemoryStorage(),
  localStorage = new MemoryStorage()
} = {}) => {
  let currentConsent = { ...consent };
  let currentToken = token;
  let nowMs = Date.now();
  const listeners = new Set();
  const fetchCalls = [];
  const beaconCalls = [];

  const client = new HostingAnalyticsClient({
    getApiBaseUrl: () => '/api',
    getConsent: () => currentConsent,
    subscribeConsent: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getAuthToken: () => currentToken,
    getSessionStorage: () => sessionStorage,
    getLocalStorage: () => localStorage,
    getLocationHref: () => locationHref,
    getLocationHostname: () => locationHostname,
    getReferrer: () => referrer,
    getViewportWidth: () => viewportWidth,
    fetchFn: async (url, init) => {
      fetchCalls.push({ url, init, body: init?.body ? JSON.parse(String(init.body)) : null });
      return {
        ok: true,
        status: 202,
        json: async () => ({ ok: true })
      };
    },
    sendBeaconFn: (url, data) => {
      beaconCalls.push({ url, data });
      return true;
    },
    now: () => nowMs
  });

  return {
    client,
    sessionStorage,
    localStorage,
    fetchCalls,
    beaconCalls,
    advanceTime: (ms) => {
      nowMs += ms;
    },
    setToken: (nextToken) => {
      currentToken = nextToken;
    },
    setConsent: (nextConsent) => {
      currentConsent = { ...currentConsent, ...nextConsent };
      for (const cb of listeners) cb(currentConsent);
    }
  };
};

test('1. Bloqueo estricto previo a consentimiento de analítica (0 requests, 0 storage)', async () => {
  const harness = createTestHarness({
    consent: {
      status: 'pending',
      analytics: false,
      marketing: false,
      policyVersion: '2026-04-consent-v1',
      updatedAt: null
    }
  });

  assert.equal(harness.client.initVisit({ pagePath: '/hosting', hasPersonalizedLink: false }), false);
  assert.equal(harness.client.trackSectionView('hero', 1), false);
  assert.equal(
    harness.client.trackVideoStart({
      videoId: 'BLsUomgV88c',
      placement: 'hero_main_video',
      durationSec: 120,
      autoplay: false
    }),
    false
  );
  assert.equal(
    harness.client.trackCtaClick({
      elementKey: 'cta_hero_how_to_buy',
      ctaType: 'modal',
      placement: 'hero'
    }),
    false
  );
  assert.equal(
    harness.client.trackOutboundClick({
      elementKey: 'outbound_hero',
      placement: 'hero',
      destinationUrl: 'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=19572&source=paginahosting',
      linkMode: 'generic'
    }),
    false
  );
  assert.equal(
    harness.client.trackWhatsAppClick({
      elementKey: 'whatsapp_hero_doubts',
      intent: 'doubts',
      placement: 'hero'
    }),
    false
  );
  assert.equal(harness.client.trackFaqOpen('faq-2', 2), false);

  await harness.client.flush({ urgent: true });

  assert.equal(harness.fetchCalls.length, 0);
  assert.equal(harness.beaconCalls.length, 0);
  assert.equal(harness.sessionStorage.length, 0);
  assert.equal(harness.localStorage.length, 0);
  assert.equal(harness.client.getPendingSessionForAuth(), null);
});

test('2. Consentimiento independiente: analytics=true con marketing=false omite UTMs y click IDs y pasa validación de backend', async () => {
  const harness = createTestHarness({
    consent: {
      status: 'granted',
      analytics: true,
      marketing: false,
      policyVersion: '2026-04-consent-v1',
      updatedAt: new Date().toISOString()
    }
  });

  assert.equal(harness.client.initVisit({ pagePath: '/hosting', hasPersonalizedLink: false }), true);
  await harness.client.flush({ urgent: true });

  assert.equal(harness.fetchCalls.length, 1);
  const sentPayload = harness.fetchCalls[0].body;
  assert.equal(sentPayload.consent.analytics, true);
  assert.equal(sentPayload.consent.marketing, false);
  assert.equal(sentPayload.attribution?.utm_source, undefined);
  assert.equal(sentPayload.attribution?.utm_campaign, undefined);
  assert.equal(sentPayload.attribution?.fbclid, undefined);
  assert.equal(sentPayload.attribution?.referrer_domain, 'l.instagram.com');

  const validated = validateFrontendIngestPayload(sentPayload, {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
  });
  assert.equal(validated.consent.marketing, false);
  assert.equal(validated.attribution.utm_source, null);
  assert.equal(validated.attribution.has_ad_click_id, 0);
  assert.equal(validated.events.length, 1);
  assert.equal(validated.events[0].eventName, 'hosting_page_view');
});

test('3. Revocación de consentimiento limpia cola, sessionStorage y localStorage y detiene envíos', async () => {
  const harness = createTestHarness();

  harness.client.initVisit({ pagePath: '/hosting', hasPersonalizedLink: false });
  assert.ok(harness.sessionStorage.getItem(HOSTING_SESSION_STORAGE_KEY));
  assert.equal(harness.client.getPendingQueueLength(), 1);

  // Usuario revoca consentimiento de analítica antes del flush
  harness.setConsent({ status: 'denied', analytics: false, marketing: false });

  assert.equal(harness.client.getPendingQueueLength(), 0);
  assert.equal(harness.sessionStorage.getItem(HOSTING_SESSION_STORAGE_KEY), null);
  assert.equal(harness.localStorage.getItem(HOSTING_VISITOR_STORAGE_KEY), null);
  assert.equal(harness.localStorage.getItem(HOSTING_ENTRY_HINT_KEY), null);

  await harness.client.flush({ urgent: true });
  assert.equal(harness.fetchCalls.length, 0);
  assert.equal(harness.client.trackSectionView('hero', 1), false);
});

test('4. Deduplicación de visitas ante StrictMode, recargas y navegación SPA /hosting <-> /oferta', async () => {
  const sharedSessionStorage = new MemoryStorage();
  const sharedLocalStorage = new MemoryStorage();

  const harness1 = createTestHarness({
    sessionStorage: sharedSessionStorage,
    localStorage: sharedLocalStorage
  });

  // StrictMode doble montaje en /hosting
  assert.equal(harness1.client.initVisit({ pagePath: '/hosting', hasPersonalizedLink: false }), true);
  assert.equal(harness1.client.initVisit({ pagePath: '/hosting', hasPersonalizedLink: false }), false);
  await harness1.client.flush({ urgent: true });
  assert.equal(harness1.fetchCalls.length, 1);
  const firstSessionId = harness1.fetchCalls[0].body.visitSessionId;

  // Simular recarga completa de página (nueva instancia del cliente con mismo sessionStorage)
  const harness2 = createTestHarness({
    sessionStorage: sharedSessionStorage,
    localStorage: sharedLocalStorage
  });
  assert.equal(harness2.client.initVisit({ pagePath: '/hosting', hasPersonalizedLink: false }), false);
  await harness2.client.flush({ urgent: true });
  assert.equal(harness2.fetchCalls.length, 0);

  // Navegación a /oferta dentro de la misma sesión mantiene visitSessionId y registra vista de /oferta 1 sola vez
  assert.equal(harness2.client.initVisit({ pagePath: '/oferta', hasPersonalizedLink: false }), true);
  assert.equal(harness2.client.initVisit({ pagePath: '/oferta', hasPersonalizedLink: false }), false);
  await harness2.client.flush({ urgent: true });
  assert.equal(harness2.fetchCalls.length, 1);
  assert.equal(harness2.fetchCalls[0].body.visitSessionId, firstSessionId);
  assert.equal(harness2.fetchCalls[0].body.pagePath, '/oferta');
});

test('5. Contrato completo de los 9 eventos de frontend validado contra backend real validateFrontendIngestPayload', async () => {
  const harness = createTestHarness();

  harness.client.initVisit({ pagePath: '/hosting', hasPersonalizedLink: true, countdownActive: true });
  harness.advanceTime(4000);

  // 9 secciones + intento duplicado
  const sections = [
    'hero',
    'pro_tools',
    'benefits',
    'comparison',
    'methodology',
    'how_it_works',
    'reviews',
    'faq',
    'final_cta'
  ];
  sections.forEach((key, idx) => {
    assert.equal(harness.client.trackSectionView(key, idx + 1), true);
    assert.equal(harness.client.trackSectionView(key, idx + 1), false, `Debe deduplicar ${key}`);
  });

  // Video principal + video modal
  harness.client.trackVideoStart({
    videoId: 'BLsUomgV88c',
    placement: 'hero_main_video',
    durationSec: 240,
    autoplay: false
  });
  harness.client.trackVideoProgress({
    videoId: 'BLsUomgV88c',
    placement: 'hero_main_video',
    milestonePct: 25,
    maxPositionPct: 26,
    maxPositionSec: 62,
    effectiveWatchSec: 60,
    durationSec: 240
  });
  harness.client.trackVideoComplete({
    videoId: '_Tr7My6cYD0',
    placement: 'purchase_guide_modal_video',
    maxPositionPct: 98,
    maxPositionSec: 176,
    effectiveWatchSec: 175,
    durationSec: 180
  });

  // CTA interno
  harness.client.trackCtaClick({
    elementKey: 'cta_hero_how_to_buy',
    ctaType: 'modal',
    placement: 'hero',
    linkMode: 'internal'
  });

  // FAQ sin texto de pregunta/respuesta ni PII + dedupe
  assert.equal(harness.client.trackFaqOpen('faq-3', 3), true);
  assert.equal(harness.client.trackFaqOpen('faq-3', 3), false);

  // WhatsApp dudas + activación
  harness.client.trackWhatsAppClick({
    elementKey: 'whatsapp_hero_doubts',
    intent: 'doubts',
    placement: 'hero'
  });
  harness.client.trackWhatsAppClick({
    elementKey: 'whatsapp_how_it_works_activate',
    intent: 'activation',
    placement: 'how_it_works'
  });

  // Outbound DreamHost (sin enviar aff_sub ni referral_code en payload)
  harness.client.trackOutboundClick({
    elementKey: 'outbound_comparison',
    placement: 'comparison',
    destinationUrl:
      'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=19572&aff_sub=DH-SECRET-CODE&source=paginahosting',
    linkMode: 'personalized',
    targetBlank: true
  });

  await harness.client.flush({ urgent: true });

  assert.ok(harness.fetchCalls.length >= 1);

  const observedNames = new Set();
  const observedSections = new Set();

  for (const call of harness.fetchCalls) {
    assert.equal(call.url, '/api/hosting-analytics/events');
    // Ningún payload puede contener códigos opacos de afiliado ni PII
    const serialized = JSON.stringify(call.body);
    assert.equal(serialized.includes('DH-SECRET-CODE'), false);
    assert.equal(serialized.includes('aff_sub'), false);

    // Validación real contra el esquema estricto de Fase 1
    const validated = validateFrontendIngestPayload(call.body, {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'
    });
    assert.ok(validated.events.length <= 15);
    for (const ev of validated.events) {
      observedNames.add(ev.eventName);
      if (ev.eventName === 'hosting_section_view') {
        observedSections.add(ev.elementKey);
      }
    }
  }

  assert.deepEqual(
    Array.from(observedNames).sort(),
    [
      'hosting_cta_click',
      'hosting_faq_open',
      'hosting_outbound_click',
      'hosting_page_view',
      'hosting_section_view',
      'hosting_video_complete',
      'hosting_video_progress',
      'hosting_video_start',
      'hosting_whatsapp_click'
    ]
  );
  assert.deepEqual(Array.from(observedSections).sort(), [...sections].sort());
});

test('6. Video watch-time engine: reproducción legítima dispara start, 25%, 50%, 75% y complete con tiempo real', () => {
  const events = [];
  const tracker = new HostingVideoWatchTracker({
    videoId: 'BLsUomgV88c',
    placement: 'hero_main_video',
    autoplay: false,
    callbacks: {
      onStart: (p) => events.push({ type: 'start', ...p }),
      onProgress: (p) => events.push({ type: 'progress', ...p }),
      onComplete: (p) => events.push({ type: 'complete', ...p })
    }
  });

  let now = 1_000_000;
  tracker.onPlay(0, 100, now);

  // Simula 100 segundos de reproducción real en ticks de 500ms
  for (let sec = 0.5; sec <= 100; sec += 0.5) {
    now += 500;
    tracker.onPlayingSample(sec, 100, 1, now);
  }
  tracker.onEnded(100, 1, now + 200);

  const types = events.map((e) => (e.type === 'progress' ? `progress:${e.milestonePct}` : e.type));
  assert.deepEqual(types, ['start', 'progress:25', 'progress:50', 'progress:75', 'complete']);

  const completeEvent = events.find((e) => e.type === 'complete');
  assert.ok(completeEvent.effectiveWatchSec >= 95 && completeEvent.effectiveWatchSec <= 101);
  assert.equal(completeEvent.videoId, 'BLsUomgV88c');
  assert.equal(completeEvent.placement, 'hero_main_video');
});

test('7. Video watch-time engine anti-seek: saltar manualmente de 5s a 90s NO infla tiempo ni dispara hitos falsos', () => {
  const events = [];
  const tracker = new HostingVideoWatchTracker({
    videoId: '_Tr7My6cYD0',
    placement: 'purchase_guide_modal_video',
    autoplay: true,
    callbacks: {
      onStart: (p) => events.push({ type: 'start', ...p }),
      onProgress: (p) => events.push({ type: 'progress', ...p }),
      onComplete: (p) => events.push({ type: 'complete', ...p })
    }
  });

  let now = 2_000_000;
  tracker.onPlay(0, 100, now);

  // Ve solo 5 segundos reales (0 -> 5s)
  for (let sec = 0.5; sec <= 5; sec += 0.5) {
    now += 500;
    tracker.onPlayingSample(sec, 100, 1, now);
  }

  // Salto manual del scrubber de 5s directamente a 90s
  now += 500;
  tracker.onPlayingSample(90, 100, 1, now);

  // Reproduce 3 segundos finales (90 -> 93s) y salta al final
  for (let sec = 90.5; sec <= 93; sec += 0.5) {
    now += 500;
    tracker.onPlayingSample(sec, 100, 1, now);
  }
  tracker.onEnded(100, 1, now + 500);

  const snapshot = tracker.getSnapshot();
  assert.equal(snapshot.started, true);
  assert.equal(snapshot.completed, false);
  assert.equal(snapshot.effectiveWatchSec, 8);
  assert.deepEqual(snapshot.emittedMilestones, []);
  assert.deepEqual(
    events.map((e) => e.type),
    ['start']
  );
});

test('8. Video watch-time engine soporta velocidad 2x legítima sin confundirla con salto manual', () => {
  const milestones = [];
  const tracker = new HostingVideoWatchTracker({
    videoId: 'BLsUomgV88c',
    placement: 'hero_main_video',
    autoplay: false,
    callbacks: {
      onStart: () => {},
      onProgress: (p) => milestones.push(p.milestonePct),
      onComplete: () => milestones.push(100)
    }
  });

  let now = 3_000_000;
  tracker.onPlay(0, 100, now);
  // A 2x, cada 500ms de reloj avanzan 1s de video
  for (let sec = 1; sec <= 100; sec += 1) {
    now += 500;
    tracker.onPlayingSample(sec, 100, 2, now);
  }
  tracker.onEnded(100, 2, now + 200);

  assert.deepEqual(milestones, [25, 50, 75, 100]);
});

test('9. Autenticación por header Bearer, session stitching único y limpieza total en logout', async () => {
  const harness = createTestHarness({ token: null });

  // Visita anónima primero
  harness.client.initVisit({ pagePath: '/hosting', hasPersonalizedLink: false });
  const pendingAuthSession = harness.client.getPendingSessionForAuth();
  assert.ok(pendingAuthSession?.visitSessionId);
  assert.ok(pendingAuthSession?.sessionSecret);

  // Usuario inicia sesión -> obtiene JWT -> se vincula la sesión
  harness.setToken('jwt_secret_token_example');
  const stitchedFirst = await harness.client.stitchSessionIfNeeded(42);
  const stitchedSecond = await harness.client.stitchSessionIfNeeded(42);

  assert.equal(stitchedFirst, true);
  assert.equal(stitchedSecond, false, 'No debe repetir stitch para el mismo usuario');

  const stitchCall = harness.fetchCalls.find((c) => c.url === '/api/hosting-analytics/sessions/stitch');
  assert.ok(stitchCall);
  assert.equal(stitchCall.init.headers.Authorization, 'Bearer jwt_secret_token_example');
  assert.deepEqual(stitchCall.body, pendingAuthSession);

  // Flush de eventos autenticados envía Authorization en header y nunca en URL ni payload
  await harness.client.flush({ urgent: true });
  const eventCall = harness.fetchCalls.find((c) => c.url === '/api/hosting-analytics/events');
  assert.ok(eventCall);
  assert.equal(eventCall.init.headers.Authorization, 'Bearer jwt_secret_token_example');
  assert.equal(eventCall.url.includes('jwt_secret_token_example'), false);
  assert.equal(JSON.stringify(eventCall.body).includes('jwt_secret_token_example'), false);

  // Logout limpia completamente sesión y visitorId local
  harness.client.clearLocalStateAndStorage();
  assert.equal(harness.client.getPendingSessionForAuth(), null);
  assert.equal(harness.sessionStorage.getItem(HOSTING_SESSION_STORAGE_KEY), null);
  assert.equal(harness.localStorage.getItem(HOSTING_VISITOR_STORAGE_KEY), null);
});

test('10. Envío en unload: sendBeacon en sesión anónima y keepalive fetch con JWT en sesión autenticada', async () => {
  const anon = createTestHarness({ token: null });
  anon.client.initVisit({ pagePath: '/hosting', hasPersonalizedLink: false });
  await anon.client.flush({ urgent: true, isUnload: true });

  assert.equal(anon.beaconCalls.length, 1);
  assert.equal(anon.beaconCalls[0].url, '/api/hosting-analytics/events');
  assert.equal(anon.fetchCalls.length, 0);

  // Sesión autenticada con evento no-exit (hosting_section_view) en unload: NO debe usar sendBeacon sin JWT
  const auth = createTestHarness({ token: 'jwt_auth_token' });
  auth.client.trackSectionView('hero', 1);
  await auth.client.flush({ urgent: true, isUnload: true });

  assert.equal(auth.beaconCalls.length, 0);
  assert.equal(auth.fetchCalls.length, 1);
  assert.equal(auth.fetchCalls[0].init.keepalive, true);
  assert.equal(auth.fetchCalls[0].init.headers.Authorization, 'Bearer jwt_auth_token');
});

test('11. Helpers puros: viewportBucket, entrySource, outboundDomain y safeAttribution', () => {
  assert.equal(resolveViewportBucket(390), 'xs');
  assert.equal(resolveViewportBucket(700), 'sm');
  assert.equal(resolveViewportBucket(900), 'md');
  assert.equal(resolveViewportBucket(1100), 'lg');
  assert.equal(resolveViewportBucket(1440), 'xl');

  assert.equal(
    resolveEntrySource({ hintSource: 'upgrade_modal', referrer: '', currentHostname: 'aprende.marketing' }),
    'upgrade_modal'
  );
  assert.equal(
    resolveEntrySource({ hintSource: 'dashboard_banner', referrer: '', currentHostname: 'aprende.marketing' }),
    'dashboard_banner'
  );
  assert.equal(
    resolveEntrySource({
      referrer: 'https://aprende.marketing/dashboard',
      currentHostname: 'aprende.marketing'
    }),
    'internal_nav'
  );
  assert.equal(
    resolveEntrySource({
      referrer: 'https://www.google.com/search?q=aprende+marketing',
      currentHostname: 'aprende.marketing'
    }),
    'external'
  );
  assert.equal(
    resolveEntrySource({ referrer: '', currentHostname: 'aprende.marketing' }),
    'direct'
  );

  assert.equal(
    resolveOutboundDomain('https://click.dreamhost.com/aff_c?offer_id=8&aff_id=19572&source=paginahosting'),
    'click.dreamhost.com'
  );
  assert.equal(resolveOutboundDomain('https://www.dreamhost.com/hosting/'), 'www.dreamhost.com');
  assert.equal(resolveOutboundDomain('https://evil.example.com/phish'), 'click.dreamhost.com');

  const safeNoMarketing = buildSafeHostingAttribution({
    marketingAllowed: false,
    locationHref: 'https://aprende.marketing/hosting?utm_source=google&gclid=abc123',
    referrer: 'https://www.youtube.com/watch?v=123',
    storedTouch: { utm_source: 'meta', fbclid: 'fb_999', referrer_domain: 'instagram.com' }
  });
  assert.deepEqual(safeNoMarketing, { referrer_domain: 'youtube.com' });

  const safeWithMarketing = buildSafeHostingAttribution({
    marketingAllowed: true,
    locationHref: 'https://aprende.marketing/hosting?utm_source=google&utm_medium=cpc&gclid=abc123',
    referrer: 'https://www.youtube.com/watch?v=123',
    storedTouch: null
  });
  assert.deepEqual(safeWithMarketing, {
    referrer_domain: 'youtube.com',
    utm_source: 'google',
    utm_medium: 'cpc',
    gclid: 'abc123'
  });
});

test('12. Entrada autenticada directa (escritorio y móvil): evita stitch innecesario, rota al cambiar cuenta y valida matriz completa de 9 secciones y botones', async () => {
  // Caso A: Usuario ya autenticado entrando en móvil (390px -> xs)
  const mobileAuth = createTestHarness({
    token: 'jwt_user_42_token',
    viewportWidth: 390,
    locationHref: 'https://aprende.marketing/hosting'
  });

  const emitted = mobileAuth.client.initVisit({
    pagePath: '/hosting',
    hasPersonalizedLink: true,
    explicitEntrySource: 'upgrade_modal',
    authenticatedUserId: 42
  });
  assert.equal(emitted, true);

  // Al nacer autenticada, stitchSessionIfNeeded NO debe disparar /sessions/stitch (evita 404 antes del flush)
  const stitched = await mobileAuth.client.stitchSessionIfNeeded(42);
  assert.equal(stitched, false);
  assert.equal(
    mobileAuth.fetchCalls.filter((c) => c.url.endsWith('/sessions/stitch')).length,
    0
  );

  // Recorrer las 9 secciones reales de /hosting
  const allSections = [
    ['hero', 1],
    ['pro_tools', 2],
    ['benefits', 3],
    ['comparison', 4],
    ['methodology', 5],
    ['how_it_works', 6],
    ['reviews', 7],
    ['faq', 8],
    ['final_cta', 9]
  ];
  for (const [key, order] of allSections) {
    assert.equal(mobileAuth.client.trackSectionView(key, order), true);
  }
  // Verificar sin duplicados en la misma sesión
  assert.equal(mobileAuth.client.trackSectionView('hero', 1), false);
  assert.equal(mobileAuth.client.trackSectionView('final_cta', 9), false);

  // Todos los botones salientes de DreamHost (5 ubicaciones)
  const outboundPlacements = ['top_nav', 'hero', 'comparison', 'final_cta', 'how_to_buy_modal'];
  for (const placement of outboundPlacements) {
    mobileAuth.client.trackOutboundClick({
      elementKey: `outbound_${placement}`,
      placement,
      destinationUrl:
        'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=19572&source=paginahosting&aff_sub=am_abc123',
      linkMode: 'personalized',
      targetBlank: true
    });
  }

  // Botones WhatsApp (dudas y activación)
  mobileAuth.client.trackWhatsAppClick({
    elementKey: 'whatsapp_hero_doubts',
    intent: 'doubts',
    placement: 'hero'
  });
  mobileAuth.client.trackWhatsAppClick({
    elementKey: 'whatsapp_how_it_works_activation',
    intent: 'activation',
    placement: 'how_it_works'
  });
  mobileAuth.client.trackWhatsAppClick({
    elementKey: 'whatsapp_final_cta_doubts',
    intent: 'doubts',
    placement: 'final_cta'
  });

  // Ambas ubicaciones de vídeo (hero y modal de compra)
  mobileAuth.client.trackVideoStart({
    videoId: 'BLsUomgV88c',
    placement: 'hero_main_video',
    durationSec: 180,
    autoplay: false
  });
  mobileAuth.client.trackVideoStart({
    videoId: '_Tr7My6cYD0',
    placement: 'purchase_guide_modal_video',
    durationSec: 210,
    autoplay: true
  });

  // Las 6 FAQs estables sin texto ni PII
  for (let i = 1; i <= 6; i++) {
    assert.equal(mobileAuth.client.trackFaqOpen(`faq-${i}`, i), true);
  }
  assert.equal(mobileAuth.client.trackFaqOpen('faq-1', 1), false);

  await mobileAuth.client.flush({ urgent: true });

  // Todos los lotes enviados deben pasar validación real de backend con viewportBucket === 'xs' y Bearer header
  assert.ok(mobileAuth.fetchCalls.length >= 2);
  for (const call of mobileAuth.fetchCalls) {
    assert.equal(call.url, '/api/hosting-analytics/events');
    assert.equal(call.init.headers.Authorization, 'Bearer jwt_user_42_token');
    assert.equal(call.body.viewportBucket, 'xs');
    const validated = validateFrontendIngestPayload(call.body, {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
      now: new Date(mobileAuth.nowMs)
    });
    assert.equal(validated.device.deviceType, 'mobile');
    assert.equal(validated.viewportBucket, 'xs');
    assert.ok(validated.events.length <= 15);
  }

  // Caso B: Cambio de cuenta sin logout previo -> rota sesión en lugar de colisionar con 409
  const prevSessionId = mobileAuth.fetchCalls[0].body.visitSessionId;
  const rotated = mobileAuth.client.initVisit({
    pagePath: '/hosting',
    hasPersonalizedLink: false,
    authenticatedUserId: 99
  });
  assert.equal(rotated, true);
  await mobileAuth.client.flush({ urgent: true });
  const lastCall = mobileAuth.fetchCalls[mobileAuth.fetchCalls.length - 1];
  assert.notEqual(lastCall.body.visitSessionId, prevSessionId);
});

test('13. Resiliencia no bloqueante: fallos de red en fetch/sendBeacon nunca lanzan excepciones hacia la UI', async () => {
  const failingClient = new HostingAnalyticsClient({
    getConsent: () => ({
      status: 'granted',
      analytics: true,
      marketing: false,
      updatedAt: '2026-05-01T00:00:00.000Z',
      policyVersion: '2026-phase1a-v1'
    }),
    subscribeConsent: () => () => {},
    getAuthToken: () => null,
    getSessionStorage: () => new MemoryStorage(),
    getLocalStorage: () => new MemoryStorage(),
    getLocationHref: () => 'https://aprende.marketing/oferta',
    getLocationHostname: () => 'aprende.marketing',
    getReferrer: () => '',
    getViewportWidth: () => 1440,
    getApiBaseUrl: () => '/api',
    fetchFn: async () => {
      throw new Error('Network offline');
    },
    sendBeaconFn: () => {
      throw new Error('Beacon blocked by privacy extension');
    },
    now: () => Date.UTC(2026, 4, 10, 12, 0, 0)
  });

  assert.doesNotThrow(() => {
    failingClient.initVisit({ pagePath: '/oferta', hasPersonalizedLink: false });
    failingClient.trackOutboundClick({
      elementKey: 'outbound_hero',
      placement: 'hero',
      destinationUrl: 'https://click.dreamhost.com/aff_c?offer_id=8&aff_id=19572&source=paginahosting',
      linkMode: 'generic',
      targetBlank: true
    });
  });

  await assert.doesNotReject(async () => {
    await failingClient.flush({ urgent: true, isUnload: true });
  });
});

