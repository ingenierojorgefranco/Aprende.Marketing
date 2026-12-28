import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';

import { JWT_SECRET, JWT_ALGORITHM } from '../jwtConfig.js';
import {
  detectPrimaryKeyIntType,
  buildHostingAnalyticsTableStatements,
  ensureHostingAnalyticsTables
} from '../hostingAnalyticsSchema.js';
import {
  MAX_EVENTS_PER_BATCH,
  generateCryptographicSessionSecret,
  parseSessionSecret,
  parseEventUid,
  validateFrontendIngestPayload,
  resolveEventTimestamps,
  ingestHostingFrontendEvents,
  closeHostingVisitSessionsForUser,
  handleHostingAnalyticsConsentRevocation,
  getHostingAnalyticsRetentionPolicy,
  purgeExpiredHostingAnalytics,
  buildDeterministicBackendEventUid,
  recordAuthoritativeHostingEvent,
  revertAuthoritativeHostingEvent
} from '../hostingAnalyticsService.js';
import poolDefault, {
  isTestRuntime,
  assertSafeTestDatabaseName,
  resolveTestDbConfig
} from '../db.js';
import {
  createHostingAnalyticsRouter,
  resetHostingAnalyticsRateLimitStore
} from '../routes/hostingAnalyticsRoutes.js';

const signTestJwt = (payload, options = {}) =>
  jwt.sign(payload, JWT_SECRET, { algorithm: JWT_ALGORITHM, expiresIn: '1h', ...options });

const makeSessionSecret = () => generateCryptographicSessionSecret();

/**
 * Pool MySQL transaccional en memoria con soporte real de:
 * - beginTransaction / commit / rollback (snapshot completo en memoria)
 * - bloqueo FOR UPDATE serializado por clave
 * - errores reales ER_DUP_ENTRY (1062) vs errores de integridad/truncamiento (nunca ocultados)
 * - UNIQUE(visit_session_id), UNIQUE(event_uid), UNIQUE(visit_session_id, dedupe_key)
 */
const createTransactionalInMemoryDb = ({
  users = [
    { id: 101, email: 'ana@example.com', role: 'user', is_active: 1 },
    { id: 202, email: 'luis@example.com', role: 'user', is_active: 1 },
    { id: 303, email: 'inactivo@example.com', role: 'user', is_active: 0 }
  ],
  profiles = [
    { user_id: 101, dreamhost_referral_code: 'amref_a1b2c3d4e5f6' },
    { user_id: 202, dreamhost_referral_code: 'amref_112233445566' }
  ],
  failOnSqlPattern = null,
  failError = null
} = {}) => {
  const state = {
    sessions: new Map(),
    events: [],
    nextEventId: 1
  };

  let txLock = Promise.resolve();
  let rollbackCount = 0;
  let commitCount = 0;

  const cloneState = () => ({
    sessions: new Map(Array.from(state.sessions.entries()).map(([k, v]) => [k, { ...v }])),
    events: state.events.map((e) => ({ ...e })),
    nextEventId: state.nextEventId
  });

  const restoreState = (snap) => {
    state.sessions = snap.sessions;
    state.events = snap.events;
    state.nextEventId = snap.nextEventId;
  };

  const makeDupError = (keyName) => {
    const err = new Error(`Duplicate entry for key '${keyName}'`);
    err.code = 'ER_DUP_ENTRY';
    err.errno = 1062;
    return err;
  };

  const executeQuery = async (rawSql, params = []) => {
    const sql = String(rawSql).replace(/\s+/g, ' ').trim();

    if (failOnSqlPattern && failOnSqlPattern.test(sql)) {
      throw failError || Object.assign(new Error('Simulated DB integrity failure'), { code: 'ER_DATA_TOO_LONG', errno: 1406 });
    }

    // 1. Auth middleware: users lookup
    if (/^SELECT id, email, role, is_active FROM users WHERE id = \?/i.test(sql)) {
      const uid = Number(params[0]);
      return [users.filter((u) => Number(u.id) === uid)];
    }

    // 2. Referral code lookup
    if (/^SELECT dreamhost_referral_code FROM user_commercial_profiles WHERE user_id = \?/i.test(sql)) {
      const uid = Number(params[0]);
      return [profiles.filter((p) => Number(p.user_id) === uid)];
    }

    // 3. Strict INSERT INTO hosting_visit_sessions
    if (/^INSERT INTO hosting_visit_sessions/i.test(sql)) {
      const visitSessionId = params[0];
      if (state.sessions.has(visitSessionId)) {
        throw makeDupError('uq_hvs_visit_session_id');
      }
      state.sessions.set(visitSessionId, {
        visit_session_id: params[0],
        session_proof_hash: params[1],
        visitor_id: params[2],
        user_id: params[3],
        referral_code: params[4],
        page_path: params[5],
        entry_source: params[6],
        landing_version: params[7],
        experiment_key: params[8],
        variant_key: params[9],
        channel_code: params[10],
        utm_source: params[11],
        utm_medium: params[12],
        utm_campaign: params[13],
        utm_content: params[14],
        utm_term: params[15],
        campaign_id: params[16],
        adgroup_id: params[17],
        ad_id: params[18],
        has_ad_click_id: params[19],
        referrer_domain: params[20],
        device_type: params[21],
        os_family: params[22],
        browser_family: params[23],
        viewport_bucket: params[24],
        consent_analytics: params[25],
        consent_marketing: params[26],
        consent_policy_version: params[27],
        consent_revoked_at: null,
        session_closed_at: null,
        is_authenticated_entry: params[28],
        video_started: 0,
        max_video_progress_pct: 0,
        max_video_position_sec: 0,
        effective_video_watch_sec: 0,
        video_completed: 0,
        max_section_depth: 0,
        cta_clicks_count: 0,
        whatsapp_clicks_count: 0,
        faq_opens_count: 0,
        outbound_clicks_count: 0,
        first_event_at: params[29],
        last_event_at: params[30],
        first_received_at: params[31],
        last_received_at: params[32],
        stitched_at: params[33]
      });
      return [{ affectedRows: 1 }];
    }

    // 4. SELECT ... FROM hosting_visit_sessions WHERE visit_session_id = ? [FOR UPDATE]
    if (/^SELECT .* FROM hosting_visit_sessions WHERE visit_session_id = \?/i.test(sql)) {
      const row = state.sessions.get(params[0]);
      return [row ? [{ ...row }] : []];
    }

    // 5. SELECT visit_session_id FROM hosting_visit_sessions WHERE user_id = ? FOR UPDATE
    if (/^SELECT visit_session_id FROM hosting_visit_sessions WHERE user_id = \?/i.test(sql)) {
      const uid = Number(params[0]);
      const matched = [];
      for (const row of state.sessions.values()) {
        if (Number(row.user_id) === uid) matched.push({ visit_session_id: row.visit_session_id });
      }
      return [matched];
    }

    // 6. Stitch / bind session
    if (/^UPDATE hosting_visit_sessions SET user_id = \?/i.test(sql)) {
      const [uid, referralCode, stitchedAt, visitSessionId, proofHash, expectedUid] = params;
      const row = state.sessions.get(visitSessionId);
      if (!row || row.session_proof_hash !== proofHash || row.session_closed_at || row.consent_revoked_at) {
        return [{ affectedRows: 0 }];
      }
      if (row.user_id !== null && Number(row.user_id) !== Number(expectedUid)) {
        return [{ affectedRows: 0 }];
      }
      row.user_id = Number(uid);
      row.referral_code = row.referral_code || referralCode || null;
      row.stitched_at = row.stitched_at || stitchedAt;
      return [{ affectedRows: 1 }];
    }

    // 7. Close sessions on logout
    if (/^UPDATE hosting_visit_sessions SET session_closed_at = COALESCE/i.test(sql)) {
      const [closedAt, uid] = params;
      let count = 0;
      for (const row of state.sessions.values()) {
        if (Number(row.user_id) === Number(uid) && !row.session_closed_at) {
          row.session_closed_at = closedAt;
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    // 8. Referral code update
    if (/^UPDATE hosting_visit_sessions SET referral_code = COALESCE/i.test(sql)) {
      const [referralCode, visitSessionId, uid] = params;
      const row = state.sessions.get(visitSessionId);
      if (row && Number(row.user_id) === Number(uid)) {
        row.referral_code = row.referral_code || referralCode;
        return [{ affectedRows: 1 }];
      }
      return [{ affectedRows: 0 }];
    }

    // 9. Update materialized counters
    if (/^UPDATE hosting_visit_sessions SET video_started = GREATEST/i.test(sql)) {
      const visitSessionId = params[12];
      const row = state.sessions.get(visitSessionId);
      if (!row) return [{ affectedRows: 0 }];
      row.video_started = Math.max(row.video_started, Number(params[0]));
      row.max_video_progress_pct = Math.max(row.max_video_progress_pct, Number(params[1]));
      row.max_video_position_sec = Math.max(row.max_video_position_sec, Number(params[2]));
      row.effective_video_watch_sec = Math.max(row.effective_video_watch_sec, Number(params[3]));
      row.video_completed = Math.max(row.video_completed, Number(params[4]));
      row.max_section_depth = Math.max(row.max_section_depth, Number(params[5]));
      row.cta_clicks_count += Number(params[6]);
      row.whatsapp_clicks_count += Number(params[7]);
      row.faq_opens_count += Number(params[8]);
      row.outbound_clicks_count += Number(params[9]);
      if (params[10] > row.last_event_at) row.last_event_at = params[10];
      if (params[11] > row.last_received_at) row.last_received_at = params[11];
      return [{ affectedRows: 1 }];
    }

    // 10. Revoke analytics (unlink user_id + scrub + close + reset counters)
    if (/^UPDATE hosting_visit_sessions SET consent_analytics = 0/i.test(sql)) {
      const [revokedAt, closedAt, uid] = params;
      let count = 0;
      for (const row of state.sessions.values()) {
        if (Number(row.user_id) === Number(uid)) {
          row.consent_analytics = 0;
          row.consent_marketing = 0;
          row.consent_revoked_at = row.consent_revoked_at || revokedAt;
          row.session_closed_at = row.session_closed_at || closedAt;
          row.user_id = null;
          row.visitor_id = null;
          row.referral_code = null;
          row.utm_source = null;
          row.utm_medium = null;
          row.utm_campaign = null;
          row.utm_content = null;
          row.utm_term = null;
          row.campaign_id = null;
          row.adgroup_id = null;
          row.ad_id = null;
          row.has_ad_click_id = 0;
          row.referrer_domain = null;
          row.channel_code = 'unknown';
          row.video_started = 0;
          row.max_video_progress_pct = 0;
          row.max_video_position_sec = 0;
          row.effective_video_watch_sec = 0;
          row.video_completed = 0;
          row.max_section_depth = 0;
          row.cta_clicks_count = 0;
          row.whatsapp_clicks_count = 0;
          row.faq_opens_count = 0;
          row.outbound_clicks_count = 0;
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    // 11. Revoke marketing only
    if (/^UPDATE hosting_visit_sessions SET consent_marketing = 0/i.test(sql)) {
      const [uid] = params;
      let count = 0;
      const paid = new Set(['youtube_ads', 'google_ads_unspecified', 'facebook_ads', 'instagram_ads']);
      for (const row of state.sessions.values()) {
        if (Number(row.user_id) === Number(uid)) {
          row.consent_marketing = 0;
          row.utm_source = null;
          row.utm_medium = null;
          row.utm_campaign = null;
          row.utm_content = null;
          row.utm_term = null;
          row.campaign_id = null;
          row.adgroup_id = null;
          row.ad_id = null;
          row.has_ad_click_id = 0;
          if (paid.has(row.channel_code)) row.channel_code = 'unknown';
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    // 12. Scrub visitor_id on retained backend sessions
    if (/^UPDATE hosting_visit_sessions SET visitor_id = NULL/i.test(sql)) {
      const [fullCutoff] = params;
      let count = 0;
      for (const row of state.sessions.values()) {
        const hasBackend = state.events.some(
          (e) => e.visit_session_id === row.visit_session_id && e.event_source === 'backend'
        );
        if (row.last_received_at < fullCutoff && row.visitor_id !== null && hasBackend) {
          row.visitor_id = null;
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    // 13. Strict INSERT INTO hosting_commercial_events (frontend)
    if (/^INSERT INTO hosting_commercial_events .* VALUES \(\?, \?, 'frontend'/i.test(sql)) {
      const eventUid = params[0];
      const dedupeKey = params[2];
      const visitSessionId = params[7];
      if (state.events.some((e) => e.event_uid === eventUid)) {
        throw makeDupError('uq_hce_event_uid');
      }
      if (
        dedupeKey !== null &&
        state.events.some((e) => e.visit_session_id === visitSessionId && e.dedupe_key === dedupeKey)
      ) {
        throw makeDupError('uq_hce_session_dedupe');
      }
      state.events.push({
        id: state.nextEventId++,
        event_uid: eventUid,
        event_name: params[1],
        event_source: 'frontend',
        event_status: 'active',
        status_updated_at: null,
        dedupe_key: dedupeKey,
        occurred_at: params[3],
        received_at: params[4],
        client_occurred_at: params[5],
        timestamp_clamped: params[6],
        reported_purchase_date: null,
        purchase_verified_at: null,
        pro_activated_at: null,
        visit_session_id: visitSessionId,
        visitor_id: params[8],
        user_id: params[9],
        referral_code: params[10],
        dreamhost_operation_id: null,
        pro_subscription_id: null,
        page_path: params[11],
        landing_version: params[12],
        experiment_key: params[13],
        variant_key: params[14],
        element_key: params[15],
        numeric_value: params[16],
        metadata_json: params[17]
      });
      return [{ affectedRows: 1 }];
    }

    // 14. Strict INSERT INTO hosting_commercial_events (backend)
    if (/^INSERT INTO hosting_commercial_events .* VALUES \(\?, \?, 'backend'/i.test(sql)) {
      const eventUid = params[0];
      if (state.events.some((e) => e.event_uid === eventUid)) {
        throw makeDupError('uq_hce_event_uid');
      }
      state.events.push({
        id: state.nextEventId++,
        event_uid: eventUid,
        event_name: params[1],
        event_source: 'backend',
        event_status: 'active',
        status_updated_at: null,
        dedupe_key: null,
        occurred_at: params[2],
        received_at: params[3],
        client_occurred_at: null,
        timestamp_clamped: 0,
        reported_purchase_date: params[4],
        purchase_verified_at: params[5],
        pro_activated_at: params[6],
        visit_session_id: params[7],
        visitor_id: null,
        user_id: params[8],
        referral_code: params[9],
        dreamhost_operation_id: params[10],
        pro_subscription_id: params[11],
        page_path: null,
        landing_version: params[12],
        experiment_key: params[13],
        variant_key: params[14],
        element_key: null,
        numeric_value: null,
        metadata_json: params[15]
      });
      return [{ affectedRows: 1 }];
    }

    // 15. SELECT event_uid, event_status, metadata_json FROM hosting_commercial_events WHERE event_uid = ?
    if (/^SELECT event_uid, event_status, metadata_json FROM hosting_commercial_events WHERE event_uid = \?/i.test(sql)) {
      const found = state.events.filter((e) => e.event_uid === params[0] && e.event_source === 'backend');
      return [found.map((e) => ({ ...e }))];
    }

    // 16. UPDATE hosting_commercial_events SET event_status = 'reverted' / 'active'
    if (/^UPDATE hosting_commercial_events SET event_status = '(reverted|active)'/i.test(sql)) {
      const targetStatus = sql.includes("'reverted'") ? 'reverted' : 'active';
      const [statusUpdatedAt, metaJson, uid] = params;
      let count = 0;
      for (const e of state.events) {
        if (e.event_uid === uid && e.event_source === 'backend') {
          if (targetStatus === 'active' && e.event_status !== 'reverted') continue;
          e.event_status = targetStatus;
          e.status_updated_at = statusUpdatedAt;
          e.metadata_json = metaJson;
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    // 17. Backfill stitch on events
    if (/^UPDATE hosting_commercial_events SET user_id = \?/i.test(sql)) {
      const [uid, referralCode, visitSessionId] = params;
      let count = 0;
      for (const e of state.events) {
        if (e.visit_session_id === visitSessionId && e.user_id === null) {
          e.user_id = Number(uid);
          e.referral_code = e.referral_code || referralCode || null;
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    // 18. Delete frontend events on analytics revocation
    if (/^DELETE FROM hosting_commercial_events WHERE user_id = \? AND event_source = 'frontend'/i.test(sql)) {
      const uid = Number(params[0]);
      let deleted = 0;
      for (let i = state.events.length - 1; i >= 0; i -= 1) {
        if (Number(state.events[i].user_id) === uid && state.events[i].event_source === 'frontend') {
          state.events.splice(i, 1);
          deleted += 1;
        }
      }
      return [{ affectedRows: deleted }];
    }

    // 18b. Select backend events for consent scrubbing
    if (/^SELECT event_uid, metadata_json FROM hosting_commercial_events WHERE user_id = \? AND event_source = 'backend'/i.test(sql)) {
      const uid = Number(params[0]);
      const matched = state.events
        .filter((e) => Number(e.user_id) === uid && e.event_source === 'backend')
        .map((e) => ({ event_uid: e.event_uid, metadata_json: e.metadata_json }));
      return [matched];
    }

    // 18c. Scrub analytics/attribution on backend event
    if (/^UPDATE hosting_commercial_events SET visit_session_id = NULL/i.test(sql)) {
      const [metaJson, uid] = params;
      let count = 0;
      for (const e of state.events) {
        if (e.event_uid === uid && e.event_source === 'backend') {
          e.visit_session_id = null;
          e.visitor_id = null;
          e.landing_version = null;
          e.experiment_key = null;
          e.variant_key = null;
          e.metadata_json = metaJson;
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    // 18d. Scrub marketing metadata on backend event
    if (/^UPDATE hosting_commercial_events SET metadata_json = \? WHERE event_uid = \? AND event_source = 'backend'/i.test(sql)) {
      const [metaJson, uid] = params;
      let count = 0;
      for (const e of state.events) {
        if (e.event_uid === uid && e.event_source === 'backend') {
          e.metadata_json = metaJson;
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    // 19. Retention dry-run & delete queries
    if (/^SELECT COUNT\(\*\) AS total FROM hosting_commercial_events WHERE event_source = 'frontend'/i.test(sql)) {
      const [fullCutoff, anonCutoff] = params;
      const total = state.events.filter(
        (e) =>
          e.event_source === 'frontend' &&
          (e.received_at < fullCutoff || (e.user_id === null && e.received_at < anonCutoff))
      ).length;
      return [[{ total }]];
    }

    if (/^SELECT COUNT\(\*\) AS total FROM hosting_visit_sessions s WHERE/i.test(sql)) {
      const [fullCutoff, anonCutoff] = params;
      let total = 0;
      for (const s of state.sessions.values()) {
        const hasBackend = state.events.some(
          (e) => e.visit_session_id === s.visit_session_id && e.event_source === 'backend'
        );
        if (!hasBackend && (s.last_received_at < fullCutoff || (s.user_id === null && s.last_received_at < anonCutoff))) {
          total += 1;
        }
      }
      return [[{ total }]];
    }

    if (/^DELETE FROM hosting_commercial_events WHERE event_source = 'frontend'/i.test(sql)) {
      const [fullCutoff, anonCutoff] = params;
      let deleted = 0;
      for (let i = state.events.length - 1; i >= 0; i -= 1) {
        const e = state.events[i];
        if (
          e.event_source === 'frontend' &&
          (e.received_at < fullCutoff || (e.user_id === null && e.received_at < anonCutoff))
        ) {
          state.events.splice(i, 1);
          deleted += 1;
        }
      }
      return [{ affectedRows: deleted }];
    }

    if (/^DELETE FROM hosting_visit_sessions WHERE/i.test(sql)) {
      const [fullCutoff, anonCutoff] = params;
      let deleted = 0;
      for (const [k, s] of state.sessions.entries()) {
        const hasBackend = state.events.some(
          (e) => e.visit_session_id === s.visit_session_id && e.event_source === 'backend'
        );
        if (!hasBackend && (s.last_received_at < fullCutoff || (s.user_id === null && s.last_received_at < anonCutoff))) {
          state.sessions.delete(k);
          deleted += 1;
        }
      }
      return [{ affectedRows: deleted }];
    }

    throw new Error(`Consulta SQL no simulada en test: ${sql}`);
  };

  // Pool transaccional con serialización de transacciones para simular bloqueo FOR UPDATE real
  const getConnection = async () => {
    let releaseLock;
    const myTurn = txLock;
    txLock = new Promise((resolve) => {
      releaseLock = resolve;
    });
    await myTurn;

    let snapshot = null;
    let released = false;

    return {
      beginTransaction: async () => {
        snapshot = cloneState();
      },
      query: executeQuery,
      commit: async () => {
        commitCount += 1;
        snapshot = null;
      },
      rollback: async () => {
        rollbackCount += 1;
        if (snapshot) {
          restoreState(snapshot);
          snapshot = null;
        }
      },
      release: () => {
        if (!released) {
          released = true;
          releaseLock();
        }
      }
    };
  };

  return {
    query: executeQuery,
    getConnection,
    get sessions() {
      return state.sessions;
    },
    get events() {
      return state.events;
    },
    getStats: () => ({ commitCount, rollbackCount })
  };
};

const startTestServer = async ({ dbPool, rateLimitPerMin = 90, stitchRateLimitPerMin = 20, nowProvider } = {}) => {
  resetHostingAnalyticsRateLimitStore();
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    '/api/hosting-analytics',
    createHostingAnalyticsRouter({
      dbPool,
      rateLimitPerMin,
      stitchRateLimitPerMin,
      nowProvider
    })
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = () => new Promise((resolve) => server.close(resolve));
  return { baseUrl, close };
};

const makeBasePayload = (overrides = {}) => ({
  visitSessionId: crypto.randomUUID(),
  sessionSecret: makeSessionSecret(),
  visitorId: crypto.randomUUID(),
  pagePath: '/hosting',
  entrySource: 'external',
  landingVersion: 'v2_pro_offer',
  viewportBucket: 'lg',
  consent: {
    status: 'granted',
    analytics: true,
    marketing: true,
    policyVersion: '2026-phase1a-v1'
  },
  attribution: {
    utm_source: 'youtube',
    utm_medium: 'cpc',
    utm_campaign: 'pro_87_launch',
    gclid: 'EAIaIQobChMI1234567890'
  },
  events: [
    {
      eventUid: crypto.randomUUID(),
      eventName: 'hosting_page_view',
      occurredAt: '2026-05-01T12:00:00.000Z',
      metadata: {
        entrySource: 'external',
        hasPersonalizedLink: false,
        countdownActive: true
      }
    }
  ],
  ...overrides
});

// 1. Esquema SQL y tipos dinámicos de FK
test('1. Esquema SQL: detecta FKs dinámicos, incluye session_closed_at, event_status y métricas de vídeo separadas', async () => {
  const fakeConnection = {
    query: async (sql) => {
      if (sql.includes('`users`')) return [[{ Type: 'bigint(20) unsigned' }]];
      if (sql.includes('`dreamhost_operations`')) return [[{ Type: 'int(11)' }]];
      if (sql.includes('`user_subscriptions`')) return [[{ Type: 'int(11) unsigned' }]];
      return [[]];
    }
  };

  assert.equal(await detectPrimaryKeyIntType(fakeConnection, 'users', 'id'), 'BIGINT UNSIGNED');
  const resolved = await ensureHostingAnalyticsTables(fakeConnection);
  assert.deepEqual(resolved, {
    userIdType: 'BIGINT UNSIGNED',
    dreamhostOperationIdType: 'INT',
    subscriptionIdType: 'INT UNSIGNED'
  });

  const { createSessionsSql, createEventsSql } = buildHostingAnalyticsTableStatements(resolved);
  assert.match(createSessionsSql, /session_closed_at DATETIME NULL/);
  assert.match(createSessionsSql, /max_video_position_sec INT UNSIGNED NOT NULL DEFAULT 0/);
  assert.match(createSessionsSql, /effective_video_watch_sec INT UNSIGNED NOT NULL DEFAULT 0/);
  assert.match(createEventsSql, /event_uid VARCHAR\(100\) NOT NULL/);
  assert.match(createEventsSql, /event_status ENUM\('active', 'reverted'\) NOT NULL DEFAULT 'active'/);
  assert.match(createEventsSql, /UNIQUE KEY uq_hce_event_uid \(event_uid\)/);
  assert.match(createEventsSql, /UNIQUE KEY uq_hce_session_dedupe \(visit_session_id, dedupe_key\)/);
});

// 2. Entropía criptográfica de sessionSecret
test('2. Entropía sessionSecret: rechaza secretos débiles/repetitivos y acepta secretos CSPRNG', () => {
  const strong = generateCryptographicSessionSecret();
  assert.ok(strong.length >= 43);
  assert.equal(parseSessionSecret(strong), strong);

  assert.throws(
    () => parseSessionSecret('a'.repeat(40)),
    (err) => err.code === 'HOSTING_ANALYTICS_WEAK_SESSION_SECRET' && err.statusCode === 400
  );
  assert.throws(
    () => parseSessionSecret('abcd1234'.repeat(5)),
    (err) => err.code === 'HOSTING_ANALYTICS_WEAK_SESSION_SECRET' && err.statusCode === 400
  );
});

// 3. Autenticación opcional fail-closed
test('3. optionalAuthMiddleware: anónimo sin Authorization, 401/403 ante credenciales inválidas/inactivas', async () => {
  const db = createTransactionalInMemoryDb();
  const fixedNow = () => new Date('2026-05-01T12:00:10.000Z');
  const { baseUrl, close } = await startTestServer({ dbPool: db, nowProvider: fixedNow });

  try {
    const anonPayload = makeBasePayload();
    const resAnon = await fetch(`${baseUrl}/api/hosting-analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 Chrome/124.0' },
      body: JSON.stringify(anonPayload)
    });
    assert.equal(resAnon.status, 200);
    assert.equal(db.sessions.get(anonPayload.visitSessionId).user_id, null);

    const resBadJwt = await fetch(`${baseUrl}/api/hosting-analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer invalid.jwt.signature' },
      body: JSON.stringify(makeBasePayload())
    });
    assert.equal(resBadJwt.status, 401);

    const inactiveToken = signTestJwt({ id: 303, email: 'inactivo@example.com', role: 'user' });
    const resInactive = await fetch(`${baseUrl}/api/hosting-analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${inactiveToken}` },
      body: JSON.stringify(makeBasePayload())
    });
    assert.equal(resInactive.status, 403);
  } finally {
    await close();
  }
});

// 4. Sin INSERT IGNORE: errores de integridad/truncamiento disparan ROLLBACK atómico y nunca se ocultan
test('4. Transacciones y errores: fallos de integridad o contadores provocan ROLLBACK completo (sin ocultar errores)', async () => {
  const dbFailCounter = createTransactionalInMemoryDb({
    failOnSqlPattern: /^UPDATE hosting_visit_sessions SET video_started = GREATEST/i,
    failError: Object.assign(new Error('Data truncated'), { code: 'ER_DATA_TOO_LONG', errno: 1406 })
  });

  await assert.rejects(
    () =>
      ingestHostingFrontendEvents({
        body: makeBasePayload(),
        dbPool: dbFailCounter,
        nowProvider: () => new Date('2026-05-01T12:00:10.000Z')
      }),
    (err) => err.code === 'ER_DATA_TOO_LONG'
  );

  // Al hacer ROLLBACK, ni la sesión ni el evento quedan parcialmente insertados
  assert.equal(dbFailCounter.sessions.size, 0);
  assert.equal(dbFailCounter.events.length, 0);
  assert.equal(dbFailCounter.getStats().rollbackCount, 1);
  assert.equal(dbFailCounter.getStats().commitCount, 0);
});

// 5. Deduplicación bajo concurrencia + consistencia de contadores materializados
test('5. Concurrencia: 5 lotes simultáneos idénticos/parciales deduplican exactamente y dejan contadores consistentes', async () => {
  const db = createTransactionalInMemoryDb();
  const visitSessionId = crypto.randomUUID();
  const sessionSecret = makeSessionSecret();
  const ctaUid = crypto.randomUUID();
  const now = () => new Date('2026-05-01T12:05:00.000Z');

  const payload = makeBasePayload({
    visitSessionId,
    sessionSecret,
    events: [
      {
        eventUid: crypto.randomUUID(),
        eventName: 'hosting_page_view',
        metadata: { entrySource: 'external', hasPersonalizedLink: false, countdownActive: true }
      },
      {
        eventUid: ctaUid,
        eventName: 'hosting_cta_click',
        elementKey: 'hero_activate_pro',
        metadata: { ctaType: 'dreamhost', placement: 'hero_activate_pro', linkMode: 'generic', timeSinceEntrySec: 12 }
      }
    ]
  });

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      ingestHostingFrontendEvents({
        body: {
          ...payload,
          events: [
            { ...payload.events[0], eventUid: crypto.randomUUID() }, // distinto UID, mismo dedupe_key
            payload.events[1] // mismo UID
          ]
        },
        dbPool: db,
        nowProvider: now
      })
    )
  );

  const totalAccepted = results.reduce((sum, r) => sum + r.accepted, 0);
  const totalDedup = results.reduce((sum, r) => sum + r.deduplicated, 0);
  assert.equal(totalAccepted, 2);
  assert.equal(totalDedup, 8);
  assert.equal(db.events.length, 2);
  assert.equal(db.sessions.get(visitSessionId).cta_clicks_count, 1);
});

// 6. Cierre de sesión (logout), cambio de cuenta y restricción estricta de sendBeacon
test('6. Logout y cambio de cuenta: bloquea eventos bajo identidad anterior y restringe sendBeacon solo a salida', async () => {
  const db = createTransactionalInMemoryDb();
  const fixedNow = () => new Date('2026-05-01T12:10:00.000Z');
  const { baseUrl, close } = await startTestServer({ dbPool: db, nowProvider: fixedNow });

  try {
    const visitSessionId = crypto.randomUUID();
    const sessionSecret = makeSessionSecret();
    const tokenAna = signTestJwt({ id: 101, email: 'ana@example.com', role: 'user' });
    const tokenLuis = signTestJwt({ id: 202, email: 'luis@example.com', role: 'user' });

    // Sesión autenticada con Ana
    const r1 = await fetch(`${baseUrl}/api/hosting-analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAna}` },
      body: JSON.stringify(makeBasePayload({ visitSessionId, sessionSecret }))
    });
    assert.equal(r1.status, 200);

    // Evento NO de salida sin JWT en sesión vinculada => 401 (no se permite navegar sin JWT bajo identidad de Ana)
    const rNonExitNoJwt = await fetch(`${baseUrl}/api/hosting-analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeBasePayload({
          visitSessionId,
          sessionSecret,
          events: [
            {
              eventUid: crypto.randomUUID(),
              eventName: 'hosting_faq_open',
              elementKey: 'faq_01',
              metadata: { faqIndex: 1, timeSinceEntrySec: 20 }
            }
          ]
        })
      )
    });
    assert.equal(rNonExitNoJwt.status, 401);

    // Evento DE SALIDA vía sendBeacon (text/plain sin JWT) mientras sesión sigue abierta => 200 y hereda Ana
    const rExitBeacon = await fetch(`${baseUrl}/api/hosting-analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(
        makeBasePayload({
          visitSessionId,
          sessionSecret,
          events: [
            {
              eventUid: crypto.randomUUID(),
              eventName: 'hosting_outbound_click',
              elementKey: 'dreamhost_hero',
              metadata: {
                destinationDomain: 'click.dreamhost.com',
                destinationType: 'dreamhost_affiliate',
                sourceParam: 'paginahosting',
                placement: 'dreamhost_hero',
                linkMode: 'personalized',
                targetBlank: true,
                timeSinceEntrySec: 30
              }
            }
          ]
        })
      )
    });
    assert.equal(rExitBeacon.status, 200);

    // Cambio de cuenta (Luis intenta escribir en sesión de Ana) => 409
    const rSwitch = await fetch(`${baseUrl}/api/hosting-analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenLuis}` },
      body: JSON.stringify(
        makeBasePayload({
          visitSessionId,
          sessionSecret,
          events: [
            {
              eventUid: crypto.randomUUID(),
              eventName: 'hosting_cta_click',
              elementKey: 'hero_activate_pro',
              metadata: { ctaType: 'dreamhost', placement: 'hero_activate_pro' }
            }
          ]
        })
      )
    });
    assert.equal(rSwitch.status, 409);

    // Ana cierra sesión -> sesiones cerradas permanentemente
    const closed = await closeHostingVisitSessionsForUser(101, { dbPool: db, nowProvider: fixedNow });
    assert.equal(closed.closedSessions, 1);

    // Incluso un sendBeacon de salida posterior al logout es bloqueado (403 HOSTING_SESSION_CLOSED)
    const rAfterLogout = await fetch(`${baseUrl}/api/hosting-analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(
        makeBasePayload({
          visitSessionId,
          sessionSecret,
          events: [
            {
              eventUid: crypto.randomUUID(),
              eventName: 'hosting_outbound_click',
              elementKey: 'dreamhost_hero',
              metadata: {
                destinationDomain: 'click.dreamhost.com',
                destinationType: 'dreamhost_affiliate',
                sourceParam: 'paginahosting',
                placement: 'dreamhost_hero'
              }
            }
          ]
        })
      )
    });
    assert.equal(rAfterLogout.status, 403);
  } finally {
    await close();
  }
});

// 7. Revocación independiente (marketing vs analítica), concurrencia con eventos y purga segura
test('7. Revocación independiente, concurrencia segura y purga que protege sesiones con eventos backend', async () => {
  const db = createTransactionalInMemoryDb();
  const baseDate = new Date('2025-01-10T10:00:00.000Z');
  const sessionAna = crypto.randomUUID();
  const secretAna = makeSessionSecret();
  const sessionLuis = crypto.randomUUID();
  const secretLuis = makeSessionSecret();

  // Ana (101): sesión con marketing + evento backend autoritativo vinculado a la sesión
  await ingestHostingFrontendEvents({
    body: makeBasePayload({ visitSessionId: sessionAna, sessionSecret: secretAna }),
    authenticatedUserId: 101,
    dbPool: db,
    nowProvider: () => baseDate
  });
  await recordAuthoritativeHostingEvent(
    {
      eventName: 'dreamhost_purchase_confirmed',
      dreamhostOperationId: 77,
      userId: 101,
      referralCode: 'amref_a1b2c3d4e5f6',
      visitSessionId: sessionAna,
      reportedPurchaseDate: '2025-01-11',
      purchaseVerifiedAt: '2025-01-12T08:00:00.000Z'
    },
    { dbPool: db, nowProvider: () => new Date('2025-01-12T08:00:05.000Z') }
  );

  // Luis (202): sesión + evento backend con metadatos de marketing para probar revocación selectiva y protección de purga
  await ingestHostingFrontendEvents({
    body: makeBasePayload({ visitSessionId: sessionLuis, sessionSecret: secretLuis }),
    authenticatedUserId: 202,
    dbPool: db,
    nowProvider: () => baseDate
  });
  await recordAuthoritativeHostingEvent(
    {
      eventName: 'dreamhost_purchase_confirmed',
      userId: 202,
      dreamhostOperationId: 88,
      referralCode: 'amref_112233445566',
      visitSessionId: sessionLuis,
      reportedPurchaseDate: '2025-01-12',
      purchaseVerifiedAt: '2025-01-13T08:00:00.000Z',
      metadata: {
        hostingVisitChannel: 'youtube_ads',
        hostingUtmSource: 'youtube',
        hostingUtmCampaign: 'promo_pro_enero',
        userLastPaidTouchChannel: 'youtube_ads',
        currency: 'USD',
        actualCommission: 95
      }
    },
    { dbPool: db, nowProvider: () => new Date('2025-01-13T08:00:05.000Z') }
  );

  // Luis (202): revoca SOLO marketing (conserva analítica y registro comercial operativo)
  const revMkt = await handleHostingAnalyticsConsentRevocation(
    202,
    { analytics: true, marketing: false },
    { dbPool: db, nowProvider: () => new Date('2025-01-15T10:00:00.000Z') }
  );
  assert.equal(revMkt.action, 'marketing_revoked_scrubbed');
  assert.equal(revMkt.scrubbedBackendEvents, 1);
  assert.equal(db.sessions.get(sessionLuis).consent_analytics, 1);
  assert.equal(db.sessions.get(sessionLuis).consent_marketing, 0);
  assert.equal(db.sessions.get(sessionLuis).utm_campaign, null);
  assert.equal(db.sessions.get(sessionLuis).user_id, 202);
  assert.equal(db.events.filter((e) => e.user_id === 202 && e.event_source === 'frontend').length, 1);
  const luisBackendEvt = db.events.find((e) => e.user_id === 202 && e.event_source === 'backend');
  const luisMeta = JSON.parse(luisBackendEvt.metadata_json);
  assert.equal(luisMeta.hostingUtmCampaign, null);
  assert.equal(luisMeta.hostingVisitChannel, 'unknown');
  assert.equal(luisMeta.userLastPaidTouchChannel, null);
  assert.equal(luisMeta.consentMarketingRevoked, true);
  assert.equal(luisMeta.actualCommission, 95); // Operativo intacto

  // Ana (101): revoca ANALÍTICA concurrentemente con un nuevo evento => CERO eventos comportamentales vinculados a Ana
  const [revAna, concurrentIngest] = await Promise.all([
    handleHostingAnalyticsConsentRevocation(
      101,
      { analytics: false, marketing: false },
      { dbPool: db, nowProvider: () => new Date('2025-02-01T10:00:00.000Z') }
    ),
    ingestHostingFrontendEvents({
      body: makeBasePayload({
        visitSessionId: sessionAna,
        sessionSecret: secretAna,
        events: [
          {
            eventUid: crypto.randomUUID(),
            eventName: 'hosting_cta_click',
            elementKey: 'hero_activate_pro',
            metadata: { ctaType: 'dreamhost', placement: 'hero_activate_pro' }
          }
        ]
      }),
      authenticatedUserId: 101,
      dbPool: db,
      nowProvider: () => new Date('2025-02-01T10:00:00.000Z')
    })
  ]);

  assert.equal(revAna.action, 'analytics_revoked_unlinked_and_deleted');
  assert.equal(revAna.scrubbedBackendEvents, 1);
  assert.equal(concurrentIngest.accepted, 0);
  assert.equal(concurrentIngest.reason, 'session_consent_revoked');
  // Ningún evento comportamental frontend sigue vinculado a Ana ni la sesión conserva user_id
  assert.equal(db.events.filter((e) => e.user_id === 101 && e.event_source === 'frontend').length, 0);
  assert.equal(db.sessions.get(sessionAna).user_id, null);
  assert.equal(db.sessions.get(sessionAna).cta_clicks_count, 0);
  // Auditoría #4: el evento comercial operativo de Ana sobrevive, pero desvinculado de la sesión y sin metadatos de atribución
  const backendEvt = db.events.find((e) => e.user_id === 101 && e.event_source === 'backend');
  assert.ok(backendEvt);
  assert.equal(backendEvt.dreamhost_operation_id, 77);
  assert.equal(backendEvt.reported_purchase_date, '2025-01-11');
  assert.equal(backendEvt.visit_session_id, null);
  assert.equal(JSON.parse(backendEvt.metadata_json).consentAnalyticsRevoked, true);

  // Purga tras 400 días: elimina sessionAna (ya desvinculada), pero protege sessionLuis (referenciada por evento backend activo)
  const purge = await purgeExpiredHostingAnalytics({
    dbPool: db,
    env: { HOSTING_ANALYTICS_RETENTION_DAYS: '365', HOSTING_ANALYTICS_ANONYMOUS_RETENTION_DAYS: '180' },
    nowProvider: () => new Date('2026-03-01T10:00:00.000Z')
  });
  assert.equal(purge.deletedSessions, 1);
  assert.equal(db.sessions.has(sessionAna), false);
  assert.equal(db.sessions.has(sessionLuis), true); // Protegida por referencia backend
  assert.equal(db.events.some((e) => e.event_source === 'backend' && e.visit_session_id === sessionLuis), true);

  // Reversión de evento backend conserva auditoría sin borrar fila
  const uid = buildDeterministicBackendEventUid('dreamhost_purchase_confirmed', { operationId: 77 });
  const revEvt = await revertAuthoritativeHostingEvent(
    { eventUid: uid, metadataPatch: { revertedReason: 'rejected_by_dreamhost' } },
    { dbPool: db, nowProvider: () => new Date('2026-03-02T10:00:00.000Z') }
  );
  assert.equal(revEvt.reverted, true);
  assert.equal(db.events.find((e) => e.event_uid === uid).event_status, 'reverted');
});

// 8. Anti-abuso, timestamps y bloqueos de entrada
test('8. Anti-abuso y validación: bloquea eventos backend, PII, >16KB, >15 eventos, GET y rate limit XFF', async () => {
  const fixedNow = new Date('2026-05-01T12:00:00.000Z');
  assert.throws(
    () =>
      validateFrontendIngestPayload(
        makeBasePayload({
          events: [{ eventUid: crypto.randomUUID(), eventName: 'dreamhost_purchase_confirmed' }]
        }),
        { serverNow: fixedNow }
      ),
    (err) => err.code === 'HOSTING_EVENT_BACKEND_ONLY'
  );
  assert.equal(resolveEventTimestamps('2026-05-01T14:00:00.000Z', fixedNow).timestampClamped, true);
  assert.equal(getHostingAnalyticsRetentionPolicy({}).preservesSessionsLinkedToBackendEvents, true);

  const db = createTransactionalInMemoryDb();
  const { baseUrl, close } = await startTestServer({
    dbPool: db,
    rateLimitPerMin: 2,
    nowProvider: () => fixedNow
  });

  try {
    assert.equal((await fetch(`${baseUrl}/api/hosting-analytics/events`, { method: 'GET' })).status, 405);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/hosting-analytics/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1, 203.0.113.10' },
          body: JSON.stringify({ pad: 'x'.repeat(20 * 1024) })
        })
      ).status,
      413
    );

    const tooMany = Array.from({ length: MAX_EVENTS_PER_BATCH + 1 }, () => ({
      eventUid: crypto.randomUUID(),
      eventName: 'hosting_cta_click',
      elementKey: 'hero_activate_pro',
      metadata: { ctaType: 'dreamhost', placement: 'hero_activate_pro' }
    }));
    assert.equal(
      (
        await fetch(`${baseUrl}/api/hosting-analytics/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2, 203.0.113.10' },
          body: JSON.stringify(makeBasePayload({ events: tooMany }))
        })
      ).status,
      400
    );

    assert.equal(
      (
        await fetch(`${baseUrl}/api/hosting-analytics/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.99, 203.0.113.10' },
          body: JSON.stringify(makeBasePayload())
        })
      ).status,
      429
    );
  } finally {
    await close();
  }
});

// 9. Regresión Auditoría #1: 5 solicitudes concurrentes x 10 repeticiones con recuperación de ER_LOCK_DEADLOCK (1213)
test('9. Regresión Auditoría #1: 5 solicitudes concurrentes de una misma sesión x 10 repeticiones con reintento ante ER_LOCK_DEADLOCK (1213)', async () => {
  const fixedNow = new Date('2026-05-10T12:00:00.000Z');

  for (let rep = 1; rep <= 10; rep += 1) {
    const baseDb = createTransactionalInMemoryDb();
    let injectedDeadlocks = 0;

    // Envolver getConnection para inyectar ER_LOCK_DEADLOCK (1213) en los primeros 2 intentos de cada repetición
    const deadlockPool = {
      ...baseDb,
      async getConnection() {
        const conn = await baseDb.getConnection();
        const origQuery = conn.query.bind(conn);
        let failedThisConn = false;
        return {
          ...conn,
          async query(sql, params) {
            if (!failedThisConn && injectedDeadlocks < 2 && /INSERT INTO hosting_commercial_events/i.test(sql)) {
              injectedDeadlocks += 1;
              failedThisConn = true;
              const dl = new Error('Deadlock found when trying to get lock; try restarting transaction');
              dl.code = 'ER_LOCK_DEADLOCK';
              dl.errno = 1213;
              throw dl;
            }
            return origQuery(sql, params);
          }
        };
      }
    };

    const visitSessionId = crypto.randomUUID();
    const sessionSecret = makeSessionSecret();
    const sharedPageViewUid = crypto.randomUUID();

    const batchPromises = Array.from({ length: 5 }, (_, idx) =>
      ingestHostingFrontendEvents({
        body: makeBasePayload({
          visitSessionId,
          sessionSecret,
          events: [
            {
              eventUid: sharedPageViewUid,
              eventName: 'hosting_page_view',
              metadata: { entrySource: 'direct' }
            },
            {
              eventUid: crypto.randomUUID(),
              eventName: 'hosting_cta_click',
              elementKey: `cta_rep_${rep}_${idx}`,
              metadata: { ctaType: 'dreamhost', placement: `cta_rep_${rep}_${idx}` }
            }
          ]
        }),
        dbPool: deadlockPool,
        nowProvider: () => fixedNow
      })
    );

    const results = await Promise.all(batchPromises);
    assert.equal(results.every((r) => r.ok === true), true);
    assert.equal(injectedDeadlocks, 2);

    const totalAccepted = results.reduce((sum, r) => sum + r.accepted, 0);
    // 1 page_view único + 5 cta_click únicos = 6 eventos exactos sin pérdida ni duplicación
    assert.equal(totalAccepted, 6, `Repetición ${rep}: totalAccepted debe ser 6`);
    assert.equal(baseDb.events.length, 6, `Repetición ${rep}: eventos en BD deben ser 6`);
    assert.equal(baseDb.sessions.get(visitSessionId).cta_clicks_count, 5, `Repetición ${rep}: contador CTA debe ser 5`);
  }
});

// 10. Regresión Auditoría #8: Aislamiento estricto de backend/db.js en pruebas
test('10. Regresión Auditoría #8: importar backend/db.js en pruebas no abre conexiones y bloquea producción/credenciales genéricas', async () => {
  assert.equal(isTestRuntime(), true);

  // Sin TEST_DB_* ni HOSTING_MYSQL_TEST_*, resolveTestDbConfig devuelve null aunque existan DB_HOST/DB_NAME genéricos
  assert.equal(
    resolveTestDbConfig({
      NODE_ENV: 'test',
      DB_HOST: 'prod-db.internal',
      DB_USER: 'prod_user',
      DB_NAME: 'aprende_marketing_prod',
      INSTANCE_CONNECTION_NAME: 'proj:region:prod-instance'
    }),
    null
  );

  // Rechaza bases de datos que parezcan producción o sin etiqueta de aislamiento
  assert.throws(() => assertSafeTestDatabaseName('aprende_marketing_prod'), (err) => err.code === 'DB_TEST_UNSAFE_DATABASE');
  assert.throws(() => assertSafeTestDatabaseName('production'), (err) => err.code === 'DB_TEST_UNSAFE_DATABASE');
  assert.throws(() => assertSafeTestDatabaseName('aprende_marketing'), (err) => err.code === 'DB_TEST_UNSAFE_DATABASE');
  assert.equal(assertSafeTestDatabaseName('aprende_marketing_test'), 'aprende_marketing_test');

  // Si se intenta ejecutar query sin configuración de prueba explícita, falla cerrado sin tocar la red
  if (!process.env.TEST_DB_HOST && !process.env.HOSTING_MYSQL_TEST_HOST) {
    await assert.rejects(() => poolDefault.query('SELECT 1'), (err) => err.code === 'DB_TEST_ISOLATION_BLOCKED');
  }
  // pool.end() sin pool abierto resuelve limpiamente
  await poolDefault.end();
});

// 11. Regresión Auditoría #9: UUID válidos con segmentos numéricos no se rechazan como teléfonos; teléfonos reales sí se bloquean
test('11. Regresión Auditoría #9: UUID válidos con 9-12 dígitos consecutivos se aceptan; teléfonos reales siguen bloqueados', () => {
  const fixedNow = new Date('2026-05-01T12:00:00.000Z');
  const numericSegmentUuids = [
    '550e8400-e29b-41d4-a716-446655440000',
    '12345678-1234-4123-8123-123456789012',
    'a1b2c3d4-0000-4000-9000-987654321098'
  ];

  for (const uuid of numericSegmentUuids) {
    assert.equal(parseEventUid(uuid), uuid);
    const validated = validateFrontendIngestPayload(
      makeBasePayload({
        events: [
          {
            eventUid: uuid,
            eventName: 'hosting_page_view',
            metadata: { entrySource: 'direct' }
          }
        ]
      }),
      { serverNow: fixedNow }
    );
    assert.equal(validated.events[0].eventUid, uuid);
  }

  // Teléfonos reales, correos y URLs siguen siendo rechazados en campos de texto
  for (const badVal of ['+573001234567', '3001234567', 'tel_3001234567', 'user@example.com']) {
    assert.throws(
      () =>
        validateFrontendIngestPayload(
          makeBasePayload({
            events: [
              {
                eventUid: crypto.randomUUID(),
                eventName: 'hosting_cta_click',
                elementKey: badVal,
                metadata: { ctaType: 'dreamhost', placement: 'hero' }
              }
            ]
          }),
          { serverNow: fixedNow }
        ),
      (err) => err.code === 'HOSTING_ANALYTICS_PROHIBITED_VALUE' || err.code === 'HOSTING_ANALYTICS_INVALID_CODE'
    );
  }
});
