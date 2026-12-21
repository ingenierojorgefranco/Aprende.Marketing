import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useNavigate } from 'react-router-dom';

import { TrackingManager } from '../components/TrackingManager.tsx';
import { api } from '../services/api.ts';
import {
  ATTRIBUTION_STORAGE_KEY,
  clearStoredAttribution,
  getAttributionPayloadForRegistration,
  readStoredAttribution
} from '../services/attributionTracker.ts';
import {
  CONSENT_STORAGE_KEY,
  saveConsentPreferences
} from '../services/consentManager.ts';
import {
  buildOpaqueRegistrationConversionId,
  resetTrackingRuntimeForTests,
  trackUserRegistration
} from '../services/trackingEvents.ts';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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

class FakeNode {
  constructor(nodeName, ownerDocument, nodeType = 1) {
    this.nodeName = nodeName;
    this.tagName = nodeName;
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.childNodes = [];
    this.parentNode = null;
    this.id = '';
    this.src = '';
    this.async = false;
    this.attributes = new Map();
  }

  get firstChild() {
    return this.childNodes[0] || null;
  }

  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] || null;
  }

  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? this.parentNode.childNodes[idx + 1] || null : null;
  }

  appendChild(child) {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    if (child.id) {
      this.ownerDocument._byId.set(child.id, child);
    }
    return child;
  }

  insertBefore(newChild, refChild) {
    if (!refChild) return this.appendChild(newChild);
    if (newChild.parentNode) {
      newChild.parentNode.removeChild(newChild);
    }
    const idx = this.childNodes.indexOf(refChild);
    newChild.parentNode = this;
    if (idx === -1) {
      this.childNodes.push(newChild);
    } else {
      this.childNodes.splice(idx, 0, newChild);
    }
    if (newChild.id) {
      this.ownerDocument._byId.set(newChild.id, newChild);
    }
    return newChild;
  }

  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    if (child.id) {
      this.ownerDocument._byId.delete(child.id);
    }
    return child;
  }

  addEventListener() {}
  removeEventListener() {}
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'id') {
      this.id = String(value);
      this.ownerDocument._byId.set(this.id, this);
    }
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
}

const createFakeDocument = (title = 'Aprende.Marketing', referrer = '') => {
  const doc = {
    nodeType: 9,
    nodeName: '#document',
    title,
    referrer,
    activeElement: null,
    defaultView: null,
    _byId: new Map(),
    _scripts: []
  };

  doc.documentElement = new FakeNode('HTML', doc, 1);
  doc.head = new FakeNode('HEAD', doc, 1);
  doc.body = new FakeNode('BODY', doc, 1);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  doc.createElement = (tag) => {
    const el = new FakeNode(String(tag).toUpperCase(), doc, 1);
    if (el.tagName === 'SCRIPT') {
      doc._scripts.push(el);
    }
    return el;
  };
  doc.createTextNode = (text) => {
    const node = new FakeNode('#text', doc, 3);
    node.nodeValue = String(text);
    return node;
  };
  doc.createComment = (text) => {
    const node = new FakeNode('#comment', doc, 8);
    node.nodeValue = String(text);
    return node;
  };
  doc.getElementById = (id) => {
    if (doc._byId.has(id)) return doc._byId.get(id);
    return doc._scripts.find((s) => s.id === id) || null;
  };
  doc.getElementsByTagName = (tag) => {
    const upper = String(tag).toUpperCase();
    if (upper === 'SCRIPT') {
      return doc.head.childNodes.filter((n) => n.tagName === 'SCRIPT');
    }
    if (upper === 'HEAD') return [doc.head];
    if (upper === 'BODY') return [doc.body];
    return [];
  };
  doc.addEventListener = () => {};
  doc.removeEventListener = () => {};
  return doc;
};

const createDeferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flushMicrotasks = async (cycles = 4) => {
  for (let i = 0; i < cycles; i++) {
    await Promise.resolve();
  }
};

const setupDomEnv = ({
  initialPath = '/empieza/afiliados-hotmart',
  initialSearch = '',
  title = 'Aprende.Marketing',
  referrer = ''
} = {}) => {
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  const listeners = new Map();
  const document = createFakeDocument(title, referrer);

  const mockWindow = {
    document,
    localStorage,
    sessionStorage,
    dataLayer: undefined,
    gtag: undefined,
    fbq: undefined,
    _fbq: undefined,
    location: {
      pathname: initialPath,
      search: initialSearch,
      hostname: 'aprende.marketing',
      href: `https://aprende.marketing${initialPath}${initialSearch}`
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
    },
    navigator: { userAgent: 'node-test' },
    HTMLElement: FakeNode,
    HTMLIFrameElement: FakeNode,
    ShadowRoot: FakeNode,
    Element: FakeNode,
    Node: FakeNode
  };

  document.defaultView = mockWindow;

  globalThis.window = mockWindow;
  globalThis.document = document;
  globalThis.HTMLElement = FakeNode;
  globalThis.HTMLIFrameElement = FakeNode;
  globalThis.ShadowRoot = FakeNode;
  globalThis.Element = FakeNode;
  globalThis.Node = FakeNode;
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

  return { mockWindow, document, localStorage, sessionStorage };
};

const mountTrackingHarness = async ({
  initialEntries = ['/empieza/afiliados-hotmart'],
  user = null
}) => {
  let navigateFn = null;
  const NavBridge = () => {
    navigateFn = useNavigate();
    return null;
  };

  const container = globalThis.document.createElement('div');
  globalThis.document.body.appendChild(container);
  const root = createRoot(container);

  const renderTree = (currentUser) =>
    React.createElement(
      MemoryRouter,
      { initialEntries },
      React.createElement(NavBridge),
      React.createElement(TrackingManager, { user: currentUser })
    );

  await act(async () => {
    root.render(renderTree(user));
    await flushMicrotasks();
  });

  return {
    navigate: async (to) => {
      await act(async () => {
        const [pathname, searchPart = ''] = String(to).split('?');
        globalThis.window.location.pathname = pathname;
        globalThis.window.location.search = searchPart ? `?${searchPart}` : '';
        navigateFn(to);
        await flushMicrotasks();
      });
    },
    rerender: async (nextUser) => {
      await act(async () => {
        root.render(renderTree(nextUser));
        await flushMicrotasks();
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
        await flushMicrotasks();
      });
    }
  };
};

const getGtmEvents = (dataLayer = []) =>
  dataLayer.filter((entry) => entry && typeof entry === 'object' && typeof entry.event === 'string');

const getConsentCalls = (dataLayer = []) =>
  dataLayer
    .filter((entry) => entry && typeof entry === 'object' && entry[0] === 'consent')
    .map((entry) => [entry[0], entry[1], entry[2]]);

const OFFICIAL_GTM_SETTINGS = {
  googleAnalyticsId: '',
  facebookPixelId: '',
  googleTagManagerId: 'GTM-MZZSM3JP',
  googleAdsConversionLabel: ''
};

const LANDINGS = [
  { code: 'LP01', path: '/empieza/desde-cero', clickParam: 'gclid', clickVal: 'GCLID_LP01' },
  { code: 'LP02', path: '/empieza/afiliados-hotmart', clickParam: 'gbraid', clickVal: 'GBRAID_LP02' },
  { code: 'LP03', path: '/empieza/primeras-ventas', clickParam: 'wbraid', clickVal: 'WBRAID_LP03' }
];

test('T1. Primera visita con consentimiento ya guardado emite exactamente 1 virtual_page_view en LP01, LP02 y LP03 tras gtm.js', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    for (const lp of LANDINGS) {
      const search = `?utm_source=google&utm_medium=cpc&utm_campaign=camp_${lp.code}&${lp.clickParam}=${lp.clickVal}`;
      const { mockWindow, document } = setupDomEnv({
        initialPath: lp.path,
        initialSearch: search,
        title: `Landing ${lp.code}`
      });

      // Consentimiento ya guardado previamente en localStorage
      saveConsentPreferences({ analytics: true, marketing: true });

      // Simular latencia real de red en getTrackingSettings()
      const deferred = createDeferred();
      api.getTrackingSettings = async () => deferred.promise;

      const harness = await mountTrackingHarness({
        initialEntries: [`${lp.path}${search}`]
      });

      // Mientras la petición está en vuelo, aún no debe haberse disparado virtual_page_view
      assert.equal(
        getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
        0
      );

      // Resolver configuración oficial con GTM-MZZSM3JP
      await act(async () => {
        deferred.resolve(OFFICIAL_GTM_SETTINGS);
        await flushMicrotasks();
      });

      const events = getGtmEvents(mockWindow.dataLayer);
      const gtmStartIdx = events.findIndex((e) => e.event === 'gtm.js');
      const vpvEvents = events.filter((e) => e.event === 'virtual_page_view');
      const vpvIdx = events.findIndex((e) => e.event === 'virtual_page_view');

      assert.notEqual(gtmStartIdx, -1, `${lp.code}: gtm.js debe haberse enviado`);
      assert.equal(vpvEvents.length, 1, `${lp.code}: debe emitir exactamente 1 virtual_page_view`);
      assert.ok(vpvIdx > gtmStartIdx, `${lp.code}: virtual_page_view debe ir después de gtm.js`);
      assert.equal(vpvEvents[0].page_path, lp.path);
      assert.equal(vpvEvents[0].page_title, `Landing ${lp.code}`);

      // Script oficial de GTM cargado una sola vez y sin GA4 directo
      const gtmScript = document.getElementById('gtm-container-script-GTM-MZZSM3JP');
      assert.ok(gtmScript);
      assert.equal(gtmScript.src, 'https://www.googletagmanager.com/gtm.js?id=GTM-MZZSM3JP');
      assert.equal(document.getElementById('ga-gtag-script'), null);

      // Atribución persistida intacta
      const stored = readStoredAttribution();
      assert.equal(stored?.firstTouch.landing_page, lp.path);
      assert.equal(stored?.lastPaidTouch?.[lp.clickParam], lp.clickVal);

      await harness.unmount();
    }
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T2. Visita inicial en incógnito (consentimiento pendiente) -> aceptar cookies emite exactamente 1 virtual_page_view tras consent update y gtm.js', async () => {
  const originalGetSettings = api.getTrackingSettings;
  let fetchCount = 0;
  try {
    const search = '?utm_source=youtube&utm_medium=paid_video&utm_campaign=yt_lp02&gclid=YT_TEST_01';
    const { mockWindow, document } = setupDomEnv({
      initialPath: '/empieza/afiliados-hotmart',
      initialSearch: search
    });

    const deferred = createDeferred();
    api.getTrackingSettings = async () => {
      fetchCount++;
      return deferred.promise;
    };

    const harness = await mountTrackingHarness({
      initialEntries: [`/empieza/afiliados-hotmart${search}`]
    });

    // Antes de aceptar cookies: Consent Mode v2 por defecto = denied, 0 peticiones, 0 GTM, 0 virtual_page_view
    const initialConsentCalls = getConsentCalls(mockWindow.dataLayer);
    assert.equal(initialConsentCalls.length, 1);
    assert.equal(initialConsentCalls[0][1], 'default');
    assert.equal(initialConsentCalls[0][2].ad_storage, 'denied');
    assert.equal(initialConsentCalls[0][2].ad_user_data, 'denied');
    assert.equal(initialConsentCalls[0][2].ad_personalization, 'denied');
    assert.equal(initialConsentCalls[0][2].analytics_storage, 'denied');
    assert.equal(fetchCount, 0);
    assert.equal(document.getElementById('gtm-container-script-GTM-MZZSM3JP'), null);
    assert.equal(getGtmEvents(mockWindow.dataLayer).length, 0);

    // Usuario acepta cookies desde el banner
    await act(async () => {
      saveConsentPreferences({ analytics: true, marketing: true });
      await flushMicrotasks();
    });
    assert.equal(fetchCount, 1);

    await act(async () => {
      deferred.resolve(OFFICIAL_GTM_SETTINGS);
      await flushMicrotasks();
    });

    // Verificar secuencia exacta en dataLayer: consent default -> consent update -> gtm.js -> virtual_page_view
    const dl = mockWindow.dataLayer;
    const defaultIdx = dl.findIndex((x) => x?.[0] === 'consent' && x?.[1] === 'default');
    const updateIdx = dl.findIndex((x) => x?.[0] === 'consent' && x?.[1] === 'update');
    const gtmIdx = dl.findIndex((x) => x?.event === 'gtm.js');
    const vpvIdx = dl.findIndex((x) => x?.event === 'virtual_page_view');

    assert.ok(defaultIdx >= 0 && updateIdx > defaultIdx && gtmIdx > updateIdx && vpvIdx > gtmIdx);
    const vpvEvents = getGtmEvents(dl).filter((e) => e.event === 'virtual_page_view');
    assert.equal(vpvEvents.length, 1);
    assert.equal(vpvEvents[0].page_path, '/empieza/afiliados-hotmart');

    // Atribución preservada tras aceptar cookies
    assert.equal(readStoredAttribution()?.firstTouch.landing_page, '/empieza/afiliados-hotmart');
    assert.equal(readStoredAttribution()?.lastPaidTouch?.gclid, 'YT_TEST_01');

    await harness.unmount();
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T3. Navegación SPA efectiva emite 1 evento por ruta y evita duplicados ante query params, re-renders o cambios de analítica', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    const { mockWindow } = setupDomEnv({
      initialPath: '/empieza/afiliados-hotmart',
      initialSearch: '?utm_source=google&utm_medium=cpc&gclid=SPA_1'
    });
    saveConsentPreferences({ analytics: true, marketing: true });
    api.getTrackingSettings = async () => OFFICIAL_GTM_SETTINGS;

    const harness = await mountTrackingHarness({
      initialEntries: ['/empieza/afiliados-hotmart?utm_source=google&utm_medium=cpc&gclid=SPA_1']
    });

    // 1) Visita inicial -> 1 evento
    assert.deepEqual(
      getGtmEvents(mockWindow.dataLayer)
        .filter((e) => e.event === 'virtual_page_view')
        .map((e) => e.page_path),
      ['/empieza/afiliados-hotmart']
    );

    // 2) Cambio de query params en la MISMA ruta -> 0 duplicados
    await harness.navigate('/empieza/afiliados-hotmart?utm_source=google&extra=123&email=no-pii@demo.com');
    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
      1
    );

    // 3) Re-render con prop user -> 0 duplicados y 0 PII
    await harness.rerender({ id: 98765, email: 'privado@ejemplo.com' });
    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
      1
    );
    assert.equal(JSON.stringify(mockWindow.dataLayer).includes('privado@ejemplo.com'), false);
    assert.equal(JSON.stringify(mockWindow.dataLayer).includes('98765'), false);

    // 4) Cambio de consentimiento de analítica manteniendo marketing=true en misma ruta -> 0 duplicados
    await act(async () => {
      saveConsentPreferences({ analytics: false, marketing: true });
      await flushMicrotasks();
    });
    await act(async () => {
      saveConsentPreferences({ analytics: true, marketing: true });
      await flushMicrotasks();
    });
    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
      1
    );

    // 5) Navegación real a /register y luego a /empieza/primeras-ventas -> 1 por cada ruta
    await harness.navigate('/register?utm_source=google&utm_medium=cpc&gclid=SPA_1');
    await harness.navigate('/empieza/primeras-ventas');

    assert.deepEqual(
      getGtmEvents(mockWindow.dataLayer)
        .filter((e) => e.event === 'virtual_page_view')
        .map((e) => e.page_path),
      ['/empieza/afiliados-hotmart', '/register', '/empieza/primeras-ventas']
    );

    await harness.unmount();
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T4. Rechazo y consentimiento parcial respetan de forma independiente analítica vs publicidad', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    // 4A: Rechazo total -> no carga nada ni emite eventos
    {
      const { mockWindow, document } = setupDomEnv({ initialPath: '/empieza/desde-cero' });
      saveConsentPreferences({ analytics: false, marketing: false });
      let called = 0;
      api.getTrackingSettings = async () => {
        called++;
        return OFFICIAL_GTM_SETTINGS;
      };
      const harness = await mountTrackingHarness({ initialEntries: ['/empieza/desde-cero'] });
      await harness.navigate('/register');
      assert.equal(called, 0);
      assert.equal(document.getElementById('gtm-container-script-GTM-MZZSM3JP'), null);
      assert.equal(getGtmEvents(mockWindow.dataLayer).length, 0);
      await harness.unmount();
    }

    // 4B: Solo analítica (analytics=true, marketing=false) -> NO carga GTM ni emite virtual_page_view
    {
      const { mockWindow, document } = setupDomEnv({ initialPath: '/empieza/desde-cero' });
      saveConsentPreferences({ analytics: true, marketing: false });
      api.getTrackingSettings = async () => ({
        ...OFFICIAL_GTM_SETTINGS,
        googleAnalyticsId: 'G-DIRECT9999'
      });

      const harness = await mountTrackingHarness({ initialEntries: ['/empieza/desde-cero'] });
      assert.equal(document.getElementById('gtm-container-script-GTM-MZZSM3JP'), null);
      assert.ok(document.getElementById('ga-gtag-script'));
      assert.equal(
        getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
        0
      );

      // GA4 directo recibió 1 config inicial y 1 tras navegar a /register
      await harness.navigate('/register');
      const gaConfigs = mockWindow.dataLayer.filter((x) => x?.[0] === 'config' && x?.[1] === 'G-DIRECT9999');
      assert.equal(gaConfigs.length, 2);
      assert.equal(gaConfigs[0][2].page_path, '/empieza/desde-cero');
      assert.equal(gaConfigs[1][2].page_path, '/register');

      await harness.unmount();
    }

    // 4C: Solo publicidad (analytics=false, marketing=true) -> carga GTM con analytics_storage=denied y NO carga GA4 directo
    {
      const { mockWindow, document } = setupDomEnv({ initialPath: '/empieza/primeras-ventas' });
      saveConsentPreferences({ analytics: false, marketing: true });
      api.getTrackingSettings = async () => ({
        ...OFFICIAL_GTM_SETTINGS,
        googleAnalyticsId: 'G-DIRECT9999'
      });

      const harness = await mountTrackingHarness({ initialEntries: ['/empieza/primeras-ventas'] });
      assert.equal(document.getElementById('ga-gtag-script'), null);
      assert.ok(document.getElementById('gtm-container-script-GTM-MZZSM3JP'));

      const defaultConsent = getConsentCalls(mockWindow.dataLayer).find((c) => c[1] === 'default');
      assert.equal(defaultConsent[2].ad_storage, 'granted');
      assert.equal(defaultConsent[2].analytics_storage, 'denied');

      const vpvEvents = getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view');
      assert.equal(vpvEvents.length, 1);
      assert.equal(vpvEvents[0].page_path, '/empieza/primeras-ventas');

      await harness.unmount();
    }
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T5. Revocación tras cargar GTM detiene nuevos virtual_page_view y re-aceptación reanuda limpiamente sin duplicar gtm.js', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    const { mockWindow } = setupDomEnv({ initialPath: '/empieza/desde-cero' });
    saveConsentPreferences({ analytics: true, marketing: true });
    api.getTrackingSettings = async () => OFFICIAL_GTM_SETTINGS;

    const harness = await mountTrackingHarness({ initialEntries: ['/empieza/desde-cero'] });
    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
      1
    );

    // Revocar consentimiento
    await act(async () => {
      saveConsentPreferences({ analytics: false, marketing: false });
      await flushMicrotasks();
    });

    // Navegar con consentimiento revocado -> 0 nuevos virtual_page_view y sign_up bloqueado
    await harness.navigate('/register');
    await harness.navigate('/empieza/primeras-ventas');
    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
      1
    );
    assert.equal(readStoredAttribution(), null);
    const blockedSignup = trackUserRegistration({
      userId: 505,
      method: 'email',
      landingPage: '/empieza/desde-cero'
    });
    assert.equal(blockedSignup.fired, false);
    assert.equal(blockedSignup.reason, 'no_consent');

    // Consent Mode actualizado a denied
    const updates = getConsentCalls(mockWindow.dataLayer).filter((c) => c[1] === 'update');
    assert.equal(updates[updates.length - 1][2].ad_storage, 'denied');
    assert.equal(updates[updates.length - 1][2].analytics_storage, 'denied');

    // Re-aceptar consentimiento en /empieza/primeras-ventas -> emite exactamente 1 virtual_page_view nuevo y gtm.js sigue siendo único
    await act(async () => {
      saveConsentPreferences({ analytics: true, marketing: true });
      await flushMicrotasks();
    });

    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'gtm.js').length,
      1
    );
    assert.deepEqual(
      getGtmEvents(mockWindow.dataLayer)
        .filter((e) => e.event === 'virtual_page_view')
        .map((e) => e.page_path),
      ['/empieza/desde-cero', '/empieza/primeras-ventas']
    );

    await harness.unmount();
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T6. Protección frente a respuestas asíncronas obsoletas (revocación en vuelo y desmontaje antes de resolver)', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    // 6A: Usuario acepta y revoca ANTES de que resuelva api.getTrackingSettings()
    {
      const { mockWindow, document } = setupDomEnv({ initialPath: '/empieza/afiliados-hotmart' });
      const deferred = createDeferred();
      api.getTrackingSettings = async () => deferred.promise;

      const harness = await mountTrackingHarness({ initialEntries: ['/empieza/afiliados-hotmart'] });

      await act(async () => {
        saveConsentPreferences({ analytics: true, marketing: true });
        await flushMicrotasks();
      });

      // Revocación inmediata antes de que responda la red
      await act(async () => {
        saveConsentPreferences({ analytics: false, marketing: false });
        await flushMicrotasks();
      });

      // Llega la respuesta tardía obsoleta -> debe descartarse por completo
      await act(async () => {
        deferred.resolve(OFFICIAL_GTM_SETTINGS);
        await flushMicrotasks();
      });

      assert.equal(document.getElementById('gtm-container-script-GTM-MZZSM3JP'), null);
      assert.equal(getGtmEvents(mockWindow.dataLayer).length, 0);

      await harness.unmount();
    }

    // 6B: Desmontaje del componente antes de que resuelva api.getTrackingSettings()
    {
      const { mockWindow, document } = setupDomEnv({ initialPath: '/empieza/desde-cero' });
      saveConsentPreferences({ analytics: true, marketing: true });
      const deferred = createDeferred();
      api.getTrackingSettings = async () => deferred.promise;

      const harness = await mountTrackingHarness({ initialEntries: ['/empieza/desde-cero'] });
      await harness.unmount();

      // Resolver tras desmontaje -> no inyecta script ni emite eventos
      await act(async () => {
        deferred.resolve(OFFICIAL_GTM_SETTINGS);
        await flushMicrotasks();
      });

      assert.equal(document.getElementById('gtm-container-script-GTM-MZZSM3JP'), null);
      assert.equal(getGtmEvents(mockWindow.dataLayer).length, 0);
    }
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T7. Flujo completo LP02 -> /register -> sign_up confirmado con GTM-MZZSM3JP, transaction_id opaco y atribución preservada', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    const query = '?utm_source=google&utm_medium=cpc&utm_campaign=search_hotmart&gclid=GCLID_E2E_777';
    const { mockWindow } = setupDomEnv({
      initialPath: '/empieza/afiliados-hotmart',
      initialSearch: query
    });
    saveConsentPreferences({ analytics: true, marketing: true });
    api.getTrackingSettings = async () => OFFICIAL_GTM_SETTINGS;

    const harness = await mountTrackingHarness({
      initialEntries: [`/empieza/afiliados-hotmart${query}`]
    });

    // Clic al CTA hacia /register (con query reenviada, como hace EmpiezaLayout)
    await harness.navigate(`/register${query}`);

    // Verificar que sign_up NO se ha disparado solo por abrir /register
    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'sign_up').length,
      0
    );

    // Payload de atribución conserva LP02 original (no /register)
    const regAttr = getAttributionPayloadForRegistration();
    assert.equal(regAttr.firstTouch?.landing_page, '/empieza/afiliados-hotmart');
    assert.equal(regAttr.lastPaidTouch?.landing_page, '/empieza/afiliados-hotmart');
    assert.equal(regAttr.lastPaidTouch?.gclid, 'GCLID_E2E_777');

    // Simular respuesta exitosa de POST /api/auth/register con user.id = 8842
    const expectedTxId = buildOpaqueRegistrationConversionId(8842);
    const firstSignup = trackUserRegistration({
      userId: 8842,
      method: 'email',
      landingPage: regAttr.lastPaidTouch?.landing_page
    });
    const secondSignup = trackUserRegistration({
      userId: 8842,
      method: 'email',
      landingPage: regAttr.lastPaidTouch?.landing_page
    });

    assert.equal(firstSignup.fired, true);
    assert.equal(firstSignup.conversionId, expectedTxId);
    assert.deepEqual(firstSignup.dispatchedTo, ['gtm_datalayer']);
    assert.equal(secondSignup.fired, false);
    assert.equal(secondSignup.reason, 'already_emitted');

    // Secuencia completa en dataLayer
    const gtmEventNames = getGtmEvents(mockWindow.dataLayer).map((e) => `${e.event}:${e.page_path || e.landing_page || ''}`);
    assert.deepEqual(gtmEventNames, [
      'gtm.js:',
      'virtual_page_view:/empieza/afiliados-hotmart',
      'virtual_page_view:/register',
      'sign_up:/empieza/afiliados-hotmart'
    ]);

    const signUpEvt = getGtmEvents(mockWindow.dataLayer).find((e) => e.event === 'sign_up');
    assert.equal(signUpEvt.transaction_id, expectedTxId);
    assert.equal(signUpEvt.event_id, expectedTxId);
    assert.equal('email' in signUpEvt, false);
    assert.equal('user_id' in signUpEvt, false);

    await harness.unmount();
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T8. Integración preservada de Meta Pixel (PageView inicial + SPA sin duplicados y revocación limpia)', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    const { mockWindow, document } = setupDomEnv({ initialPath: '/empieza/desde-cero' });
    saveConsentPreferences({ analytics: true, marketing: true });
    api.getTrackingSettings = async () => ({
      googleAnalyticsId: '',
      facebookPixelId: '1234567890123456',
      googleTagManagerId: '',
      googleAdsConversionLabel: ''
    });

    const harness = await mountTrackingHarness({ initialEntries: ['/empieza/desde-cero'] });
    assert.ok(document.getElementById('fb-pixel-script'));
    assert.equal(typeof mockWindow.fbq, 'function');

    const fbQueue = mockWindow.fbq.queue;
    const countPageViews = () =>
      fbQueue.filter((args) => args[0] === 'track' && args[1] === 'PageView').length;

    assert.equal(countPageViews(), 1);

    // Cambio solo de query string -> 0 duplicados
    await harness.navigate('/empieza/desde-cero?ref=1');
    assert.equal(countPageViews(), 1);

    // Navegación real -> 1 PageView adicional
    await harness.navigate('/register');
    assert.equal(countPageViews(), 2);

    // Revocación -> fbq('consent', 'revoke') y 0 nuevos PageViews
    await act(async () => {
      saveConsentPreferences({ analytics: false, marketing: false });
      await flushMicrotasks();
    });
    assert.ok(fbQueue.some((args) => args[0] === 'consent' && args[1] === 'revoke'));
    await harness.navigate('/empieza/primeras-ventas');
    assert.equal(countPageViews(), 2);

    await harness.unmount();
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});
