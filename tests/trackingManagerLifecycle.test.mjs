import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useNavigate } from 'react-router-dom';

import { TrackingManager } from '../components/TrackingManager.tsx';
import { EmpiezaLayout } from '../components/campaigns/empieza/EmpiezaLayout.tsx';
import { api } from '../services/api.ts';
import {
  ATTRIBUTION_STORAGE_KEY,
  clearStoredAttribution,
  getAttributionPayloadForRegistration,
  readStoredAttribution
} from '../services/attributionTracker.ts';
import {
  CONSENT_STORAGE_KEY,
  OPEN_CONSENT_MODAL_EVENT,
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
    this.name = '';
    this.href = '';
    this.className = '';
    this.style = {};
    this.attributes = new Map();
    this._listeners = new Map();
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

  get textContent() {
    if (this.nodeType === 3) return this.nodeValue || '';
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    this.childNodes = [];
    if (val !== '' && val !== null && val !== undefined) {
      const txt = this.ownerDocument.createTextNode(String(val));
      this.appendChild(txt);
    }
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

  addEventListener(type, cb) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(cb);
  }

  removeEventListener(type, cb) {
    this._listeners.get(type)?.delete(cb);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'id') {
      this.id = String(value);
      this.ownerDocument._byId.set(this.id, this);
    }
    if (name === 'href') {
      this.href = String(value);
    }
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }
}

const collectNodes = (root, predicate, out = []) => {
  if (!root) return out;
  if (predicate(root)) out.push(root);
  for (const child of root.childNodes || []) {
    collectNodes(child, predicate, out);
  }
  return out;
};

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
  doc.createElementNS = (_ns, tag) => new FakeNode(String(tag).toUpperCase(), doc, 1);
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
    return collectNodes(doc.documentElement, (n) => n.tagName === upper);
  };
  doc.querySelector = (selector) => {
    if (selector === 'meta[name="description"]') {
      return doc.head.childNodes.find((n) => n.tagName === 'META' && n.name === 'description') || null;
    }
    return null;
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
  const historyCalls = [];

  const location = {
    origin: 'https://aprende.marketing',
    pathname: initialPath,
    search: initialSearch,
    hash: '',
    hostname: 'aprende.marketing',
    get href() {
      return `${this.origin}${this.pathname}${this.search}${this.hash}`;
    }
  };

  const mockWindow = {
    document,
    localStorage,
    sessionStorage,
    dataLayer: undefined,
    gtag: undefined,
    fbq: undefined,
    _fbq: undefined,
    scrollY: 0,
    location,
    history: {
      state: null,
      replaceState: (_state, _unused, url) => {
        historyCalls.push(String(url));
        const parsed = new URL(String(url), location.origin);
        location.pathname = parsed.pathname;
        location.search = parsed.search;
        location.hash = parsed.hash;
      }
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

  return { mockWindow, document, localStorage, sessionStorage, historyCalls };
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

const getGtagSetCalls = (dataLayer = []) =>
  dataLayer
    .filter((entry) => entry && typeof entry === 'object' && entry[0] === 'set')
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

test('T1. Escenario Analítica + Publicidad: primera visita emite exactamente 1 virtual_page_view con UTMs/click IDs permitidos en LP01, LP02 y LP03', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    for (const lp of LANDINGS) {
      const search = `?utm_source=google&utm_medium=cpc&utm_campaign=camp_${lp.code}&${lp.clickParam}=${lp.clickVal}&email=secret@demo.com`;
      const { mockWindow, document } = setupDomEnv({
        initialPath: lp.path,
        initialSearch: search,
        title: `Landing ${lp.code}`
      });

      saveConsentPreferences({ analytics: true, marketing: true });

      const deferred = createDeferred();
      api.getTrackingSettings = async () => deferred.promise;

      const harness = await mountTrackingHarness({
        initialEntries: [`${lp.path}${search}`]
      });

      assert.equal(
        getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
        0
      );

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
      assert.equal(vpvEvents[0].analytics_consent, true);
      assert.equal(vpvEvents[0].marketing_consent, true);
      assert.ok(vpvEvents[0].page_location.includes(`${lp.clickParam}=${lp.clickVal}`));
      assert.equal(vpvEvents[0].page_location.includes('secret@demo.com'), false);

      const redactionCalls = getGtagSetCalls(mockWindow.dataLayer).filter((c) => c[1] === 'ads_data_redaction');
      assert.equal(redactionCalls[redactionCalls.length - 1][2], false);

      const gtmScript = document.getElementById('gtm-container-script-GTM-MZZSM3JP');
      assert.ok(gtmScript);
      assert.equal(gtmScript.src, 'https://www.googletagmanager.com/gtm.js?id=GTM-MZZSM3JP');
      assert.equal(document.getElementById('ga-gtag-script'), null);

      const stored = readStoredAttribution();
      assert.equal(stored?.firstTouch.landing_page, lp.path);
      assert.equal(stored?.lastPaidTouch?.[lp.clickParam], lp.clickVal);

      await harness.unmount();
    }
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T2. Incógnito (pending) -> aceptar cookies emite consent update, gtm.js y exactamente 1 virtual_page_view en orden FIFO', async () => {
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
    // Mientras está en pending, la URL conserva sus UTMs/gclid
    assert.equal(mockWindow.location.search, search);

    await act(async () => {
      saveConsentPreferences({ analytics: true, marketing: true });
      await flushMicrotasks();
    });
    assert.equal(fetchCount, 1);

    await act(async () => {
      deferred.resolve(OFFICIAL_GTM_SETTINGS);
      await flushMicrotasks();
    });

    const dl = mockWindow.dataLayer;
    const defaultIdx = dl.findIndex((x) => x?.[0] === 'consent' && x?.[1] === 'default');
    const updateIdx = dl.findIndex((x) => x?.[0] === 'consent' && x?.[1] === 'update');
    const gtmIdx = dl.findIndex((x) => x?.event === 'gtm.js');
    const vpvIdx = dl.findIndex((x) => x?.event === 'virtual_page_view');

    assert.ok(defaultIdx >= 0 && updateIdx > defaultIdx && gtmIdx > updateIdx && vpvIdx > gtmIdx);
    const vpvEvents = getGtmEvents(dl).filter((e) => e.event === 'virtual_page_view');
    assert.equal(vpvEvents.length, 1);
    assert.equal(vpvEvents[0].page_path, '/empieza/afiliados-hotmart');
    assert.equal(readStoredAttribution()?.firstTouch.landing_page, '/empieza/afiliados-hotmart');
    assert.equal(readStoredAttribution()?.lastPaidTouch?.gclid, 'YT_TEST_01');

    await harness.unmount();
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T3. Navegación SPA efectiva emite 1 evento por ruta y evita duplicados ante query params, re-renders o toggles de marketing', async () => {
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

    assert.deepEqual(
      getGtmEvents(mockWindow.dataLayer)
        .filter((e) => e.event === 'virtual_page_view')
        .map((e) => e.page_path),
      ['/empieza/afiliados-hotmart']
    );

    // Cambio solo de query params -> 0 duplicados
    await harness.navigate('/empieza/afiliados-hotmart?utm_source=google&extra=123&email=no-pii@demo.com');
    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
      1
    );

    // Re-render con prop user -> 0 duplicados y 0 PII
    await harness.rerender({ id: 98765, email: 'privado@ejemplo.com' });
    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
      1
    );
    assert.equal(JSON.stringify(mockWindow.dataLayer).includes('privado@ejemplo.com'), false);
    assert.equal(JSON.stringify(mockWindow.dataLayer).includes('98765'), false);

    // Cambiar marketing (true -> false -> true) manteniendo analytics=true en la misma ruta -> 0 duplicados
    await act(async () => {
      saveConsentPreferences({ analytics: true, marketing: false });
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

    // Navegación real a /register y luego a /empieza/primeras-ventas -> 1 por ruta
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

test('T4. Cuatro escenarios independientes: rechazo total, solo analítica (carga GTM sin marketing), solo publicidad (carga GTM sin virtual_page_view) y GA4 directo', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    // 4A: Rechazo total (analytics=false, marketing=false) -> NO carga GTM, purga UTMs de URL, 0 eventos
    {
      const { mockWindow, document } = setupDomEnv({
        initialPath: '/empieza/desde-cero',
        initialSearch: '?utm_source=google&utm_medium=cpc&gclid=REJECTED_1&redirect=/dashboard'
      });
      saveConsentPreferences({ analytics: false, marketing: false });
      let called = 0;
      api.getTrackingSettings = async () => {
        called++;
        return OFFICIAL_GTM_SETTINGS;
      };
      const harness = await mountTrackingHarness({
        initialEntries: ['/empieza/desde-cero?utm_source=google&utm_medium=cpc&gclid=REJECTED_1&redirect=/dashboard']
      });
      await harness.navigate('/register');
      assert.equal(called, 0);
      assert.equal(document.getElementById('gtm-container-script-GTM-MZZSM3JP'), null);
      assert.equal(getGtmEvents(mockWindow.dataLayer).length, 0);
      assert.equal(readStoredAttribution(), null);
      await harness.unmount();
    }

    // 4B: Solo analítica (analytics=true, marketing=false)
    //     -> SÍ carga GTM con analytics_storage=granted, ad_*=denied, ads_data_redaction=true
    //     -> SÍ emite virtual_page_view SIN UTMs ni click IDs y purga UTMs de la URL
    //     -> SÍ emite sign_up con analytics_consent=true, marketing_consent=false y sin atribución publicitaria
    {
      const { mockWindow, document } = setupDomEnv({
        initialPath: '/empieza/afiliados-hotmart',
        initialSearch: '?utm_source=google&utm_medium=cpc&utm_campaign=camp_secret&gclid=NO_MARKETING_GCLID&redirect=/dashboard'
      });
      saveConsentPreferences({ analytics: true, marketing: false });
      api.getTrackingSettings = async () => OFFICIAL_GTM_SETTINGS;

      const harness = await mountTrackingHarness({
        initialEntries: ['/empieza/afiliados-hotmart?utm_source=google&utm_medium=cpc&utm_campaign=camp_secret&gclid=NO_MARKETING_GCLID&redirect=/dashboard']
      });

      // GTM SÍ se carga
      const gtmScript = document.getElementById('gtm-container-script-GTM-MZZSM3JP');
      assert.ok(gtmScript, 'Solo analítica debe cargar GTM-MZZSM3JP');
      assert.equal(gtmScript.src, 'https://www.googletagmanager.com/gtm.js?id=GTM-MZZSM3JP');

      // Consent Mode v2 aplicado ANTES de gtm.js: analytics granted, ad_* denied, ads_data_redaction=true
      const dl = mockWindow.dataLayer;
      const consentIdx = dl.findIndex((x) => x?.[0] === 'consent');
      const gtmIdx = dl.findIndex((x) => x?.event === 'gtm.js');
      assert.ok(consentIdx >= 0 && gtmIdx > consentIdx, 'Consent Mode debe preceder a gtm.js');

      const consentCalls = getConsentCalls(dl);
      const lastConsent = consentCalls[consentCalls.length - 1][2];
      assert.equal(lastConsent.analytics_storage, 'granted');
      assert.equal(lastConsent.ad_storage, 'denied');
      assert.equal(lastConsent.ad_user_data, 'denied');
      assert.equal(lastConsent.ad_personalization, 'denied');

      const redactionCalls = getGtagSetCalls(dl).filter((c) => c[1] === 'ads_data_redaction');
      assert.equal(redactionCalls[redactionCalls.length - 1][2], true);

      // URL purgada de parámetros de campaña/click IDs, preservando redirect funcional
      assert.equal(mockWindow.location.search, '?redirect=%2Fdashboard');
      assert.equal(readStoredAttribution(), null);

      // virtual_page_view emitido 1 vez SIN UTMs ni gclid
      const vpvEvents = getGtmEvents(dl).filter((e) => e.event === 'virtual_page_view');
      assert.equal(vpvEvents.length, 1);
      assert.equal(vpvEvents[0].page_path, '/empieza/afiliados-hotmart');
      assert.equal(vpvEvents[0].page_location, 'https://aprende.marketing/empieza/afiliados-hotmart');
      assert.equal(vpvEvents[0].analytics_consent, true);
      assert.equal(vpvEvents[0].marketing_consent, false);
      assert.equal(JSON.stringify(dl).includes('NO_MARKETING_GCLID'), false);
      assert.equal(JSON.stringify(dl).includes('camp_secret'), false);

      // Navegación a /register y registro confirmado -> sign_up emitido solo con permisos de analítica y sin landing publicitaria
      await harness.navigate('/register');
      const signupRes = trackUserRegistration({
        userId: 7741,
        method: 'email',
        landingPage: '/empieza/afiliados-hotmart'
      });
      assert.equal(signupRes.fired, true);
      assert.deepEqual(signupRes.dispatchedTo, ['gtm_datalayer']);

      const signUpEvt = getGtmEvents(dl).find((e) => e.event === 'sign_up');
      assert.ok(signUpEvt);
      assert.equal(signUpEvt.analytics_consent, true);
      assert.equal(signUpEvt.marketing_consent, false);
      assert.equal(signUpEvt.landing_page, '/register');
      assert.equal(signUpEvt.transaction_id, buildOpaqueRegistrationConversionId(7741));

      await harness.unmount();
    }

    // 4C: Solo publicidad (analytics=false, marketing=true)
    //     -> SÍ carga GTM con analytics_storage=denied, ad_*=granted, ads_data_redaction=false
    //     -> NO emite virtual_page_view (analítica rechazada)
    //     -> SÍ conserva atribución publicitaria y emite sign_up con marketing_consent=true
    {
      const query = '?utm_source=youtube&utm_medium=paid_video&utm_campaign=yt_ads_only&gclid=MKT_ONLY_99';
      const { mockWindow, document } = setupDomEnv({
        initialPath: '/empieza/primeras-ventas',
        initialSearch: query
      });
      saveConsentPreferences({ analytics: false, marketing: true });
      api.getTrackingSettings = async () => ({
        ...OFFICIAL_GTM_SETTINGS,
        googleAnalyticsId: 'G-DIRECT9999'
      });

      const harness = await mountTrackingHarness({
        initialEntries: [`/empieza/primeras-ventas${query}`]
      });

      assert.equal(document.getElementById('ga-gtag-script'), null);
      assert.ok(document.getElementById('gtm-container-script-GTM-MZZSM3JP'));

      const consentCalls = getConsentCalls(mockWindow.dataLayer);
      const lastConsent = consentCalls[consentCalls.length - 1][2];
      assert.equal(lastConsent.ad_storage, 'granted');
      assert.equal(lastConsent.ad_user_data, 'granted');
      assert.equal(lastConsent.ad_personalization, 'granted');
      assert.equal(lastConsent.analytics_storage, 'denied');

      // NO debe emitir virtual_page_view porque analytics=false
      assert.equal(
        getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
        0
      );

      // URL y atribución publicitaria preservadas
      assert.equal(mockWindow.location.search, query);
      assert.equal(readStoredAttribution()?.firstTouch.landing_page, '/empieza/primeras-ventas');
      assert.equal(readStoredAttribution()?.lastPaidTouch?.gclid, 'MKT_ONLY_99');

      // Navegación a /register y registro confirmado -> sign_up con marketing_consent=true, analytics_consent=false y landing original
      await harness.navigate(`/register${query}`);
      assert.equal(
        getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length,
        0
      );
      const attr = getAttributionPayloadForRegistration();
      const signupRes = trackUserRegistration({
        userId: 8812,
        method: 'email',
        landingPage: attr.lastPaidTouch?.landing_page
      });
      assert.equal(signupRes.fired, true);
      assert.deepEqual(signupRes.dispatchedTo, ['gtm_datalayer']);

      const signUpEvt = getGtmEvents(mockWindow.dataLayer).find((e) => e.event === 'sign_up');
      assert.equal(signUpEvt.analytics_consent, false);
      assert.equal(signUpEvt.marketing_consent, true);
      assert.equal(signUpEvt.landing_page, '/empieza/primeras-ventas');

      await harness.unmount();
    }

    // 4D: Solo analítica con GA4 directo adicional configurado -> GA4 directo sigue funcionando sin duplicar
    {
      const { mockWindow, document } = setupDomEnv({ initialPath: '/empieza/desde-cero' });
      saveConsentPreferences({ analytics: true, marketing: false });
      api.getTrackingSettings = async () => ({
        ...OFFICIAL_GTM_SETTINGS,
        googleAnalyticsId: 'G-DIRECT9999'
      });

      const harness = await mountTrackingHarness({ initialEntries: ['/empieza/desde-cero'] });
      assert.ok(document.getElementById('ga-gtag-script'));
      assert.ok(document.getElementById('gtm-container-script-GTM-MZZSM3JP'));

      await harness.navigate('/register');
      const gaConfigs = mockWindow.dataLayer.filter((x) => x?.[0] === 'config' && x?.[1] === 'G-DIRECT9999');
      assert.equal(gaConfigs.length, 2);
      assert.equal(gaConfigs[0][2].page_path, '/empieza/desde-cero');
      assert.equal(gaConfigs[1][2].page_path, '/register');

      await harness.unmount();
    }
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T5. Cambios de categoría y revocación tras cargar GTM: sin duplicar gtm.js ni virtual_page_view', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    const { mockWindow } = setupDomEnv({
      initialPath: '/empieza/desde-cero',
      initialSearch: '?utm_source=google&utm_medium=cpc&gclid=TRANSITION_1'
    });
    saveConsentPreferences({ analytics: false, marketing: true });
    api.getTrackingSettings = async () => OFFICIAL_GTM_SETTINGS;

    const harness = await mountTrackingHarness({
      initialEntries: ['/empieza/desde-cero?utm_source=google&utm_medium=cpc&gclid=TRANSITION_1']
    });

    // En Solo publicidad: GTM cargado (1 gtm.js), 0 virtual_page_view
    assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'gtm.js').length, 1);
    assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length, 0);

    // Transición: Solo publicidad -> Analítica + Publicidad en la misma ruta -> emite 1 virtual_page_view sin duplicar gtm.js
    await act(async () => {
      saveConsentPreferences({ analytics: true, marketing: true });
      await flushMicrotasks();
    });
    assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'gtm.js').length, 1);
    assert.deepEqual(
      getGtmEvents(mockWindow.dataLayer)
        .filter((e) => e.event === 'virtual_page_view')
        .map((e) => e.page_path),
      ['/empieza/desde-cero']
    );

    // Transición: Analítica + Publicidad -> Solo analítica -> purga atribución, ads_data_redaction=true, 0 duplicados
    await act(async () => {
      saveConsentPreferences({ analytics: true, marketing: false });
      await flushMicrotasks();
    });
    assert.equal(readStoredAttribution(), null);
    assert.equal(mockWindow.location.search, '');
    assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length, 1);

    // Revocación total -> detiene futuros virtual_page_view y bloquea sign_up
    await act(async () => {
      saveConsentPreferences({ analytics: false, marketing: false });
      await flushMicrotasks();
    });
    await harness.navigate('/register');
    await harness.navigate('/empieza/primeras-ventas');
    assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length, 1);

    const blockedSignup = trackUserRegistration({
      userId: 505,
      method: 'email',
      landingPage: '/empieza/desde-cero'
    });
    assert.equal(blockedSignup.fired, false);
    assert.equal(blockedSignup.reason, 'no_consent');

    const updates = getConsentCalls(mockWindow.dataLayer).filter((c) => c[1] === 'update');
    assert.equal(updates[updates.length - 1][2].ad_storage, 'denied');
    assert.equal(updates[updates.length - 1][2].analytics_storage, 'denied');

    // Re-aceptar solo analítica en /empieza/primeras-ventas -> emite exactamente 1 virtual_page_view nuevo y gtm.js sigue siendo 1
    await act(async () => {
      saveConsentPreferences({ analytics: true, marketing: false });
      await flushMicrotasks();
    });
    assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'gtm.js').length, 1);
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
    // 6A: Usuario acepta solo analítica y revoca ANTES de que resuelva api.getTrackingSettings()
    {
      const { mockWindow, document } = setupDomEnv({ initialPath: '/empieza/afiliados-hotmart' });
      const deferred = createDeferred();
      api.getTrackingSettings = async () => deferred.promise;

      const harness = await mountTrackingHarness({ initialEntries: ['/empieza/afiliados-hotmart'] });

      await act(async () => {
        saveConsentPreferences({ analytics: true, marketing: false });
        await flushMicrotasks();
      });

      await act(async () => {
        saveConsentPreferences({ analytics: false, marketing: false });
        await flushMicrotasks();
      });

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

    await harness.navigate(`/register${query}`);

    assert.equal(
      getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'sign_up').length,
      0
    );

    const regAttr = getAttributionPayloadForRegistration();
    assert.equal(regAttr.firstTouch?.landing_page, '/empieza/afiliados-hotmart');
    assert.equal(regAttr.lastPaidTouch?.landing_page, '/empieza/afiliados-hotmart');
    assert.equal(regAttr.lastPaidTouch?.gclid, 'GCLID_E2E_777');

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
    assert.equal(signUpEvt.analytics_consent, true);
    assert.equal(signUpEvt.marketing_consent, true);
    assert.equal('email' in signUpEvt, false);
    assert.equal('user_id' in signUpEvt, false);

    await harness.unmount();
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T8. Integración preservada de Meta Pixel (requiere marketing=true, PageView inicial + SPA sin duplicados y revocación limpia)', async () => {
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

    await harness.navigate('/empieza/desde-cero?ref=1');
    assert.equal(countPageViews(), 1);

    await harness.navigate('/register');
    assert.equal(countPageViews(), 2);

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

test('T9. EmpiezaLayout (compartido por LP01, LP02 y LP03) incluye enlace permanente "Preferencias de cookies" y filtra UTMs en enlaces cuando marketing=false', async () => {
  const { mockWindow, document } = setupDomEnv({
    initialPath: '/empieza/afiliados-hotmart',
    initialSearch: '?utm_source=google&utm_medium=cpc&gclid=CLICK_LP02&redirect=/dashboard'
  });
  saveConsentPreferences({ analytics: true, marketing: false });

  let openedConsentModal = 0;
  mockWindow.addEventListener(OPEN_CONSENT_MODAL_EVENT, () => {
    openedConsentModal++;
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/empieza/afiliados-hotmart?utm_source=google&utm_medium=cpc&gclid=CLICK_LP02&redirect=/dashboard'] },
        React.createElement(
          EmpiezaLayout,
          {
            pageTitle: 'Test Landing',
            metaDescription: 'Desc',
            ctaHref: '/register'
          },
          React.createElement('div', null, 'Contenido')
        )
      )
    );
    await flushMicrotasks();
  });

  // 1) Botón permanente "Preferencias de cookies" presente en el footer
  const buttons = collectNodes(container, (n) => n.tagName === 'BUTTON');
  const prefsBtn = buttons.find((b) => b.textContent.trim() === 'Preferencias de cookies');
  assert.ok(prefsBtn, 'Debe renderizar el botón "Preferencias de cookies" en EmpiezaLayout');

  // Verificar que su handler React dispara OPEN_CONSENT_MODAL_EVENT
  const reactPropsKey = Object.keys(prefsBtn).find((k) => k.startsWith('__reactProps$'));
  assert.ok(reactPropsKey && typeof prefsBtn[reactPropsKey].onClick === 'function');
  prefsBtn[reactPropsKey].onClick();
  assert.equal(openedConsentModal, 1);

  // 2) Enlaces hacia /register en EmpiezaLayout NO reenvían utm_* ni gclid cuando marketing=false
  const links = collectNodes(container, (n) => n.tagName === 'A');
  const registerLinks = links.filter((a) => (a.getAttribute('href') || '').startsWith('/register'));
  assert.ok(registerLinks.length > 0);
  for (const a of registerLinks) {
    const href = a.getAttribute('href') || '';
    assert.equal(href.includes('utm_source'), false);
    assert.equal(href.includes('gclid'), false);
    assert.equal(href.includes('redirect=%2Fdashboard'), true);
  }

  await act(async () => {
    root.unmount();
    await flushMicrotasks();
  });
});

test('T10. Verificación con solicitudes reales de red (HTTP local a /api/settings/tracking + verificación real de GTM-MZZSM3JP en los 4 escenarios)', async () => {
  const observedServerRequests = [];
  const server = http.createServer((req, res) => {
    observedServerRequests.push({ method: req.method, url: req.url });
    if (req.url === '/api/settings/tracking') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(OFFICIAL_GTM_SETTINGS));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const originalGetSettings = api.getTrackingSettings;

  try {
    // Conectar api.getTrackingSettings a la petición HTTP real (fetch real sobre TCP loopback)
    api.getTrackingSettings = async () => {
      const response = await fetch(`${baseUrl}/api/settings/tracking`);
      assert.equal(response.status, 200);
      return response.json();
    };

    const scenarios = [
      { name: 'rechazo_total', analytics: false, marketing: false, expectSettingsReq: false, expectGtm: false, expectVpv: false, expectAttributionInLocation: false },
      { name: 'solo_analitica', analytics: true, marketing: false, expectSettingsReq: true, expectGtm: true, expectVpv: true, expectAttributionInLocation: false },
      { name: 'solo_publicidad', analytics: false, marketing: true, expectSettingsReq: true, expectGtm: true, expectVpv: false, expectAttributionInLocation: false },
      { name: 'ambas_categorias', analytics: true, marketing: true, expectSettingsReq: true, expectGtm: true, expectVpv: true, expectAttributionInLocation: true }
    ];

    for (const sc of scenarios) {
      const beforeCount = observedServerRequests.length;
      const query = '?utm_source=google&utm_medium=cpc&gclid=NET_CHECK_123';
      const { mockWindow, document } = setupDomEnv({
        initialPath: '/empieza/afiliados-hotmart',
        initialSearch: query
      });
      saveConsentPreferences({ analytics: sc.analytics, marketing: sc.marketing });

      const harness = await mountTrackingHarness({
        initialEntries: [`/empieza/afiliados-hotmart${query}`]
      });
      // Esperar resolución de fetch TCP real
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
        await flushMicrotasks();
      });

      const reqDelta = observedServerRequests.length - beforeCount;
      assert.equal(reqDelta > 0, sc.expectSettingsReq, `${sc.name}: solicitud real /api/settings/tracking`);

      const gtmScript = document.getElementById('gtm-container-script-GTM-MZZSM3JP');
      assert.equal(Boolean(gtmScript), sc.expectGtm, `${sc.name}: inyección de script GTM`);

      if (gtmScript) {
        // Comprobación real de red contra el endpoint oficial de GTM-MZZSM3JP (HEAD/GET sin ejecutar efectos colaterales)
        const gtmRes = await fetch(gtmScript.src, { method: 'HEAD' });
        assert.equal(gtmRes.status, 200, `${sc.name}: GTM-MZZSM3JP debe responder HTTP 200`);
      }

      const vpvEvents = getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view');
      assert.equal(vpvEvents.length, sc.expectVpv ? 1 : 0, `${sc.name}: conteo de virtual_page_view`);

      if (vpvEvents.length === 1) {
        assert.equal(
          vpvEvents[0].page_location.includes('gclid=NET_CHECK_123'),
          sc.expectAttributionInLocation,
          `${sc.name}: presencia de atribución publicitaria en page_location`
        );
      }

      await harness.unmount();
    }
  } finally {
    api.getTrackingSettings = originalGetSettings;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('T11. Autorización posterior de una categoría tras cargar GTM emite consent_state_updated en orden FIFO sin duplicar gtm.js ni virtual_page_view', async () => {
  const originalGetSettings = api.getTrackingSettings;
  try {
    api.getTrackingSettings = async () => OFFICIAL_GTM_SETTINGS;

    // Caso A: Empieza en Solo analítica -> luego activa Publicidad en la misma página
    {
      const { mockWindow } = setupDomEnv({ initialPath: '/empieza/afiliados-hotmart' });
      saveConsentPreferences({ analytics: true, marketing: false });

      const harness = await mountTrackingHarness({ initialEntries: ['/empieza/afiliados-hotmart'] });
      // En la carga inicial no debe emitirse consent_state_updated antes de gtm.js
      assert.equal(
        getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'consent_state_updated').length,
        0
      );
      assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'gtm.js').length, 1);
      assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length, 1);

      // Usuario habilita Publicidad después desde "Preferencias de cookies"
      await act(async () => {
        saveConsentPreferences({ analytics: true, marketing: true });
        await flushMicrotasks();
      });

      const dl = mockWindow.dataLayer;
      const updateIdx = dl.findIndex((x) => x?.[0] === 'consent' && x?.[1] === 'update' && x?.[2]?.ad_storage === 'granted');
      const csuIdx = dl.findIndex((x) => x?.event === 'consent_state_updated');
      assert.ok(updateIdx >= 0 && csuIdx > updateIdx, 'consent_state_updated debe ir inmediatamente después de consent update');
      assert.equal(dl[csuIdx].analytics_consent, true);
      assert.equal(dl[csuIdx].marketing_consent, true);
      // Sin duplicar gtm.js ni virtual_page_view
      assert.equal(getGtmEvents(dl).filter((e) => e.event === 'gtm.js').length, 1);
      assert.equal(getGtmEvents(dl).filter((e) => e.event === 'virtual_page_view').length, 1);

      // Revocación total -> NO emite consent_state_updated
      const prevCsuCount = getGtmEvents(dl).filter((e) => e.event === 'consent_state_updated').length;
      await act(async () => {
        saveConsentPreferences({ analytics: false, marketing: false });
        await flushMicrotasks();
      });
      assert.equal(
        getGtmEvents(dl).filter((e) => e.event === 'consent_state_updated').length,
        prevCsuCount
      );

      await harness.unmount();
    }

    // Caso B: Empieza en Solo publicidad -> luego activa Analítica en la misma página
    {
      const { mockWindow } = setupDomEnv({ initialPath: '/empieza/desde-cero' });
      saveConsentPreferences({ analytics: false, marketing: true });

      const harness = await mountTrackingHarness({ initialEntries: ['/empieza/desde-cero'] });
      assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'gtm.js').length, 1);
      assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view').length, 0);
      assert.equal(getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'consent_state_updated').length, 0);

      // Usuario habilita Analítica después -> consent update -> consent_state_updated (inicializa GA4 base) -> virtual_page_view
      await act(async () => {
        saveConsentPreferences({ analytics: true, marketing: true });
        await flushMicrotasks();
      });

      const dl = mockWindow.dataLayer;
      const updateIdx = dl.findIndex((x) => x?.[0] === 'consent' && x?.[1] === 'update' && x?.[2]?.analytics_storage === 'granted');
      const csuIdx = dl.findIndex((x) => x?.event === 'consent_state_updated');
      const vpvIdx = dl.findIndex((x) => x?.event === 'virtual_page_view');
      assert.ok(
        updateIdx >= 0 && csuIdx > updateIdx && vpvIdx > csuIdx,
        'Orden obligatorio: consent update -> consent_state_updated -> virtual_page_view'
      );
      assert.equal(getGtmEvents(dl).filter((e) => e.event === 'gtm.js').length, 1);
      assert.equal(getGtmEvents(dl).filter((e) => e.event === 'virtual_page_view').length, 1);

      await harness.unmount();
    }
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});

test('T12. CJS - Sanitized Page Location jamás filtra UTMs ni click IDs cuando marketing=false en ningún orden de ejecución', async () => {
  const originalGetSettings = api.getTrackingSettings;

  // Réplica exacta de la variable GTM CJS - Sanitized Page Location leyendo window.location.search
  const simulateCjsSanitizedPageLocation = (pagePath) => {
    const allowed = [
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id',
      'campaign_id', 'adgroup_id', 'ad_id', 'gclid', 'gbraid', 'wbraid'
    ];
    const params = new URLSearchParams(globalThis.window.location.search || '');
    const kept = new URLSearchParams();
    for (const k of allowed) {
      const v = params.get(k);
      if (v && !v.includes('@') && !v.includes('://')) {
        kept.set(k, v.slice(0, 255));
      }
    }
    const qs = kept.toString();
    return globalThis.window.location.origin + pagePath + (qs ? `?${qs}` : '');
  };

  try {
    api.getTrackingSettings = async () => OFFICIAL_GTM_SETTINGS;

    // Orden 1: Consentimiento guardado (solo analítica) desde el inicio
    {
      const query = '?utm_source=google&utm_medium=cpc&utm_campaign=c1&gclid=LEAK_1&redirect=/dashboard';
      const { mockWindow } = setupDomEnv({
        initialPath: '/empieza/afiliados-hotmart',
        initialSearch: query
      });
      saveConsentPreferences({ analytics: true, marketing: false });

      const harness = await mountTrackingHarness({
        initialEntries: [`/empieza/afiliados-hotmart${query}`]
      });

      const vpv = getGtmEvents(mockWindow.dataLayer).find((e) => e.event === 'virtual_page_view');
      assert.ok(vpv);
      const cjsResult = simulateCjsSanitizedPageLocation(vpv.page_path);
      assert.equal(cjsResult, 'https://aprende.marketing/empieza/afiliados-hotmart');
      assert.equal(vpv.page_location, 'https://aprende.marketing/empieza/afiliados-hotmart');
      assert.equal(mockWindow.location.search, '?redirect=%2Fdashboard');

      await harness.unmount();
    }

    // Orden 2: Incógnito (pending) -> selecciona Solo analítica -> navegación SPA posterior
    {
      const query = '?utm_source=youtube&utm_medium=paid_video&gbraid=LEAK_2';
      const { mockWindow } = setupDomEnv({
        initialPath: '/empieza/desde-cero',
        initialSearch: query
      });

      const harness = await mountTrackingHarness({
        initialEntries: [`/empieza/desde-cero${query}`]
      });

      // Al guardar Solo analítica, window.location.search se limpia síncronamente antes de cargar GTM
      await act(async () => {
        saveConsentPreferences({ analytics: true, marketing: false });
        await flushMicrotasks();
      });

      const vpv = getGtmEvents(mockWindow.dataLayer).find((e) => e.event === 'virtual_page_view');
      assert.ok(vpv);
      assert.equal(simulateCjsSanitizedPageLocation(vpv.page_path), 'https://aprende.marketing/empieza/desde-cero');
      assert.equal(mockWindow.location.search, '');

      // Incluso si una navegación SPA intenta reinyectar UTMs/wbraid, se purgan antes de emitir virtual_page_view
      await harness.navigate('/register?utm_source=google&wbraid=LEAK_3');
      const vpvReg = getGtmEvents(mockWindow.dataLayer).filter((e) => e.event === 'virtual_page_view')[1];
      assert.ok(vpvReg);
      assert.equal(simulateCjsSanitizedPageLocation(vpvReg.page_path), 'https://aprende.marketing/register');
      assert.equal(vpvReg.page_location, 'https://aprende.marketing/register');
      assert.equal(mockWindow.location.search, '');

      await harness.unmount();
    }
  } finally {
    api.getTrackingSettings = originalGetSettings;
  }
});
