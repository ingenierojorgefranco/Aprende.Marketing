import test from 'node:test';
import assert from 'node:assert/strict';

import pool from '../db.js';
import {
  createDreamhostOperation,
  updateDreamhostOperation
} from '../commercialTrackingService.js';
import { handleHostingAnalyticsConsentRevocation } from '../hostingAnalyticsService.js';
import {
  ATTRIBUTION_MATCH_METHODS,
  ATTRIBUTION_CONFIDENCE_LEVELS,
  TEMPORAL_ORDER_STATUSES,
  PRO_LINKAGE_TYPES,
  getHostingAttributionWindowDays,
  normalizeSqlDateOnly,
  resolveOperationVerificationTimestamp,
  resolveDreamhostHostingAttribution,
  syncDreamhostOperationAnalyticsEvents,
  syncAdminManualProActivationHostingEvent,
  reconcileHostingCommercialEvents
} from '../hostingCommercialAttributionService.js';

/**
 * Simulador transaccional en memoria con restricción UNIQUE real en `event_uid`
 * para validar exhaustivamente Fase 2 + todas las correcciones de la auditoría de Codex (#2 a #7).
 */
const createPhase2MockDb = (seed = {}) => {
  const state = {
    userAttribution: new Map(),
    referralCodes: [],
    commercialProfiles: new Map(),
    sessions: new Map(),
    events: new Map(),
    operations: new Map(),
    subscriptions: new Map(),
    failEventsWrite: false
  };

  for (const row of seed.userAttribution || []) state.userAttribution.set(Number(row.user_id), { ...row });
  for (const row of seed.referralCodes || []) state.referralCodes.push({ ...row });
  for (const row of seed.commercialProfiles || []) state.commercialProfiles.set(Number(row.user_id), { ...row });
  for (const row of seed.sessions || []) state.sessions.set(row.visit_session_id, { ...row });
  for (const row of seed.events || []) state.events.set(row.event_uid, { ...row });
  for (const row of seed.operations || []) state.operations.set(Number(row.id), { ...row });
  for (const row of seed.subscriptions || []) state.subscriptions.set(Number(row.id), { ...row });

  const parseSqlDate = (val) => {
    if (!val) return null;
    if (val instanceof Date) return val;
    const s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) return new Date(`${s.replace(' ', 'T')}Z`);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T00:00:00.000Z`);
    return new Date(s);
  };

  const query = async (sql, params = []) => {
    const clean = sql.replace(/\s+/g, ' ').trim();

    if (/^SELECT acquisition_channel, first_touch_channel.*FROM user_attribution WHERE user_id = \?/i.test(clean)) {
      const row = state.userAttribution.get(Number(params[0]));
      return [row ? [row] : []];
    }

    if (/^SELECT referral_code, is_active FROM user_dreamhost_referral_codes WHERE user_id = \?/i.test(clean)) {
      const uid = Number(params[0]);
      return [state.referralCodes.filter((r) => Number(r.user_id) === uid)];
    }

    if (/^SELECT dreamhost_referral_code FROM user_commercial_profiles WHERE user_id = \?/i.test(clean)) {
      const row = state.commercialProfiles.get(Number(params[0]));
      return [row ? [row] : []];
    }

    if (/^SELECT visit_session_id FROM hosting_visit_sessions WHERE user_id = \?/i.test(clean)) {
      const uid = Number(params[0]);
      const matched = [];
      for (const s of state.sessions.values()) {
        if (Number(s.user_id) === uid) matched.push({ visit_session_id: s.visit_session_id });
      }
      return [matched];
    }

    if (/^SELECT visit_session_id, user_id, referral_code.*FROM hosting_visit_sessions/i.test(clean)) {
      const hasReferralCodesClause = /referral_code IN \(/i.test(clean);
      let windowEnd, windowStart, uid, codeSet;
      if (hasReferralCodesClause) {
        windowEnd = parseSqlDate(params[0]);
        windowStart = parseSqlDate(params[1]);
        uid = Number(params[2]);
        const remaining = params.slice(3);
        const half = Math.floor((remaining.length - 1) / 2);
        codeSet = new Set(remaining.slice(0, half).map((c) => String(c).toLowerCase()));
      } else {
        uid = Number(params[0]);
        windowEnd = parseSqlDate(params[1]);
        windowStart = parseSqlDate(params[2]);
        codeSet = new Set();
      }

      const matched = [];
      for (const s of state.sessions.values()) {
        if (s.consent_revoked_at) continue;
        const firstAt = parseSqlDate(s.first_event_at);
        const lastAt = parseSqlDate(s.last_event_at);
        if (firstAt > windowEnd || lastAt < windowStart) continue;

        const sessUid = s.user_id !== null && s.user_id !== undefined ? Number(s.user_id) : null;
        const sessCode = s.referral_code ? String(s.referral_code).toLowerCase() : null;
        const ownerMatch =
          sessUid === uid ||
          (sessUid === null && sessCode && codeSet.has(sessCode)) ||
          (sessUid === uid && sessCode && codeSet.has(sessCode));

        if (ownerMatch) matched.push({ ...s });
      }
      matched.sort((a, b) => parseSqlDate(b.last_event_at) - parseSqlDate(a.last_event_at));
      return [matched];
    }

    if (/^SELECT metadata_json FROM hosting_commercial_events WHERE user_id = \? AND event_source = 'backend'/i.test(clean)) {
      const uid = Number(params[0]);
      const matched = [];
      for (const e of state.events.values()) {
        if (Number(e.user_id) === uid && e.event_source === 'backend') {
          matched.push({ metadata_json: e.metadata_json });
        }
      }
      return [matched];
    }

    if (/^SELECT event_uid, metadata_json FROM hosting_commercial_events WHERE user_id = \? AND event_source = 'backend'/i.test(clean)) {
      const uid = Number(params[0]);
      const matched = [];
      for (const e of state.events.values()) {
        if (Number(e.user_id) === uid && e.event_source === 'backend') {
          matched.push({ event_uid: e.event_uid, metadata_json: e.metadata_json });
        }
      }
      return [matched];
    }

    if (/^SELECT event_uid, visit_session_id, referral_code, occurred_at FROM hosting_commercial_events/i.test(clean)) {
      const sessionCount = params.length - 2;
      const sessionIds = new Set(params.slice(0, sessionCount));
      const windowStart = parseSqlDate(params[sessionCount]);
      const windowEnd = parseSqlDate(params[sessionCount + 1]);

      const matched = [];
      for (const e of state.events.values()) {
        if (e.event_name !== 'hosting_outbound_click') continue;
        if (e.event_source !== 'frontend') continue;
        if (e.event_status !== 'active') continue;
        if (!sessionIds.has(e.visit_session_id)) continue;
        const occ = parseSqlDate(e.occurred_at);
        if (occ < windowStart || occ > windowEnd) continue;
        matched.push({ ...e });
      }
      matched.sort((a, b) => parseSqlDate(b.occurred_at) - parseSqlDate(a.occurred_at));
      return [matched];
    }

    if (/^SELECT event_uid, pro_subscription_id, dreamhost_operation_id, metadata_json FROM hosting_commercial_events/i.test(clean)) {
      const [uid, excludeEventUid] = params;
      const matched = [];
      for (const e of state.events.values()) {
        if (
          Number(e.user_id) === Number(uid) &&
          e.event_name === 'hosting_pro_activated' &&
          e.event_source === 'backend' &&
          e.event_status === 'active' &&
          e.event_uid !== excludeEventUid
        ) {
          matched.push({ ...e });
        }
      }
      return [matched];
    }

    if (/^SELECT event_uid, dreamhost_operation_id, pro_subscription_id FROM hosting_commercial_events WHERE user_id = \?/i.test(clean)) {
      const [uid, subId] = params;
      for (const e of state.events.values()) {
        if (
          Number(e.user_id) === Number(uid) &&
          e.event_name === 'hosting_pro_activated' &&
          e.event_source === 'backend' &&
          e.event_status === 'active' &&
          (e.dreamhost_operation_id !== null || (subId !== null && Number(e.pro_subscription_id) === Number(subId)))
        ) {
          return [[{ event_uid: e.event_uid, dreamhost_operation_id: e.dreamhost_operation_id, pro_subscription_id: e.pro_subscription_id }]];
        }
      }
      return [[]];
    }

    if (/^SELECT id, user_id, plan_slug, status, start_date, created_at FROM user_subscriptions/i.test(clean)) {
      const subId = Number(params[0]);
      const uid = Number(params[1]);
      const sub = state.subscriptions.get(subId);
      return [sub && Number(sub.user_id) === uid ? [{ ...sub }] : []];
    }

    if (/^SELECT id, referral_code, reported_purchase_date, purchase_verification_status.*FROM dreamhost_operations WHERE user_id = \?/i.test(clean)) {
      const uid = Number(params[0]);
      const windowStart = parseSqlDate(params[1]);
      const windowEnd = parseSqlDate(params[2]);
      const matched = [];
      for (const op of state.operations.values()) {
        if (Number(op.user_id) !== uid) continue;
        if (op.purchase_verification_status === 'rejected') continue;
        const refDate = parseSqlDate(op.reported_purchase_date || op.created_at);
        if (refDate >= windowStart && refDate <= windowEnd) {
          matched.push({ ...op });
        }
      }
      matched.sort((a, b) => parseSqlDate(b.created_at) - parseSqlDate(a.created_at));
      return [matched.slice(0, 1)];
    }

    if (/^SELECT id, user_id, referral_code, reported_purchase_date, estimated_commission.*FROM dreamhost_operations/i.test(clean)) {
      let idx = 0;
      const cursorId = Number(params[idx++]);
      let fromDate = null;
      let toDate = null;
      if (/COALESCE\(reported_purchase_date, DATE\(created_at\)\) >= \?/i.test(clean)) fromDate = params[idx++];
      if (/COALESCE\(reported_purchase_date, DATE\(created_at\)\) <= \?/i.test(clean)) toDate = params[idx++];
      const limit = Number(params[idx]);

      const list = Array.from(state.operations.values())
        .filter((op) => {
          if (Number(op.id) <= cursorId) return false;
          const d = normalizeSqlDateOnly(op.reported_purchase_date) || normalizeSqlDateOnly(op.created_at) || '';
          if (fromDate && d < fromDate) return false;
          if (toDate && d > toDate) return false;
          return true;
        })
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(0, limit);
      return [list];
    }

    if (/^SELECT event_uid, event_name, event_status, dreamhost_operation_id FROM hosting_commercial_events WHERE event_source = 'backend' AND dreamhost_operation_id IN/i.test(clean)) {
      const opIdSet = new Set(params.map(Number));
      const matched = [];
      for (const e of state.events.values()) {
        if (e.event_source === 'backend' && opIdSet.has(Number(e.dreamhost_operation_id))) {
          matched.push({
            event_uid: e.event_uid,
            event_name: e.event_name,
            event_status: e.event_status,
            dreamhost_operation_id: e.dreamhost_operation_id
          });
        }
      }
      return [matched];
    }

    if (/^INSERT INTO hosting_commercial_events/i.test(clean)) {
      if (state.failEventsWrite) {
        const err = new Error('Simulated analytics storage failure');
        err.code = 'ER_LOCK_WAIT_TIMEOUT';
        throw err;
      }
      const [
        event_uid,
        event_name,
        occurred_at,
        received_at,
        reported_purchase_date,
        purchase_verified_at,
        pro_activated_at,
        visit_session_id,
        user_id,
        referral_code,
        dreamhost_operation_id,
        pro_subscription_id,
        landing_version,
        experiment_key,
        variant_key,
        metadata_json
      ] = params;

      if (state.events.has(event_uid)) {
        const dup = new Error(`Duplicate entry '${event_uid}' for key 'uq_hce_event_uid'`);
        dup.code = 'ER_DUP_ENTRY';
        dup.errno = 1062;
        throw dup;
      }

      state.events.set(event_uid, {
        event_uid,
        event_name,
        event_source: 'backend',
        event_status: 'active',
        status_updated_at: null,
        occurred_at,
        received_at,
        reported_purchase_date,
        purchase_verified_at,
        pro_activated_at,
        visit_session_id,
        user_id,
        referral_code,
        dreamhost_operation_id,
        pro_subscription_id,
        landing_version,
        experiment_key,
        variant_key,
        metadata_json
      });
      return [{ affectedRows: 1 }];
    }

    if (/^SELECT event_uid, event_status, metadata_json FROM hosting_commercial_events WHERE event_uid = \?/i.test(clean)) {
      const row = state.events.get(params[0]);
      return [row && row.event_source === 'backend' ? [{ ...row }] : []];
    }

    if (/^UPDATE hosting_commercial_events SET event_status = 'active', status_updated_at = \?, metadata_json = \? WHERE event_uid = \?/i.test(clean)) {
      const [statusUpdatedAt, metaStr, uid] = params;
      const row = state.events.get(uid);
      if (row && row.event_source === 'backend' && row.event_status === 'reverted') {
        row.event_status = 'active';
        row.status_updated_at = statusUpdatedAt;
        row.metadata_json = metaStr;
        return [{ affectedRows: 1 }];
      }
      return [{ affectedRows: 0 }];
    }

    if (/^UPDATE hosting_commercial_events SET visit_session_id = NULL/i.test(clean)) {
      const [metaStr, uid] = params;
      const row = state.events.get(uid);
      if (row && row.event_source === 'backend') {
        row.visit_session_id = null;
        row.visitor_id = null;
        row.landing_version = null;
        row.experiment_key = null;
        row.variant_key = null;
        row.metadata_json = metaStr;
        return [{ affectedRows: 1 }];
      }
      return [{ affectedRows: 0 }];
    }

    if (/^UPDATE hosting_commercial_events SET metadata_json = \? WHERE event_uid = \? AND event_source = 'backend'/i.test(clean)) {
      const [metaStr, uid] = params;
      const row = state.events.get(uid);
      if (row && row.event_source === 'backend') {
        row.metadata_json = metaStr;
        return [{ affectedRows: 1 }];
      }
      return [{ affectedRows: 0 }];
    }

    if (/^UPDATE hosting_commercial_events SET event_status = 'reverted', status_updated_at = \?, metadata_json = \? WHERE event_uid = \?/i.test(clean)) {
      const [statusUpdatedAt, metaStr, uid] = params;
      const row = state.events.get(uid);
      if (row && row.event_source === 'backend') {
        row.event_status = 'reverted';
        row.status_updated_at = statusUpdatedAt;
        row.metadata_json = metaStr;
        return [{ affectedRows: 1 }];
      }
      return [{ affectedRows: 0 }];
    }

    if (/^DELETE FROM hosting_commercial_events WHERE user_id = \? AND event_source = 'frontend'/i.test(clean)) {
      const uid = Number(params[0]);
      let deleted = 0;
      for (const [k, e] of state.events.entries()) {
        if (Number(e.user_id) === uid && e.event_source === 'frontend') {
          state.events.delete(k);
          deleted += 1;
        }
      }
      return [{ affectedRows: deleted }];
    }

    if (/^UPDATE hosting_visit_sessions SET consent_analytics = 0/i.test(clean)) {
      const [revokedAt, closedAt, uid] = params;
      let count = 0;
      for (const s of state.sessions.values()) {
        if (Number(s.user_id) === Number(uid)) {
          s.consent_analytics = 0;
          s.consent_marketing = 0;
          s.consent_revoked_at = revokedAt;
          s.session_closed_at = closedAt;
          s.user_id = null;
          s.visitor_id = null;
          s.referral_code = null;
          s.utm_source = null;
          s.utm_medium = null;
          s.utm_campaign = null;
          s.channel_code = 'unknown';
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    if (/^UPDATE hosting_visit_sessions SET consent_marketing = 0/i.test(clean)) {
      const [uid] = params;
      let count = 0;
      const paid = new Set(['youtube_ads', 'google_ads_unspecified', 'facebook_ads', 'instagram_ads']);
      for (const s of state.sessions.values()) {
        if (Number(s.user_id) === Number(uid)) {
          s.consent_marketing = 0;
          s.utm_source = null;
          s.utm_medium = null;
          s.utm_campaign = null;
          if (paid.has(s.channel_code)) s.channel_code = 'unknown';
          count += 1;
        }
      }
      return [{ affectedRows: count }];
    }

    throw new Error(`Consulta SQL no simulada en test Fase 2: ${clean}`);
  };

  return { dbPool: { query }, state };
};

test('Escenario 1: Compra no verificada NO genera dreamhost_purchase_confirmed y un clic saliente nunca cuenta como compra', async () => {
  const { dbPool, state } = createPhase2MockDb({
    sessions: [
      {
        visit_session_id: '11111111-1111-4111-8111-111111111111',
        user_id: 42,
        referral_code: 'amref_aabbccddeeff',
        channel_code: 'youtube_ads',
        utm_campaign: 'hosting_pro_q2',
        landing_version: 'v2_pro_offer',
        first_event_at: '2026-06-05 10:00:00',
        last_event_at: '2026-06-05 10:08:00'
      }
    ],
    events: [
      {
        event_uid: 'evt-outbound-1',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: '11111111-1111-4111-8111-111111111111',
        user_id: 42,
        referral_code: 'amref_aabbccddeeff',
        occurred_at: '2026-06-05 10:07:30'
      }
    ]
  });

  const op = {
    id: 101,
    user_id: 42,
    referral_code: 'amref_aabbccddeeff',
    reported_purchase_date: '2026-06-06',
    estimated_commission: 97.5,
    actual_commission: null,
    currency: 'USD',
    purchase_verification_status: 'unverified',
    commission_status: 'pending',
    pro_activation_linked: 0,
    created_at: '2026-06-06 11:00:00'
  };

  const res = await syncDreamhostOperationAnalyticsEvents(op, {
    dbPool,
    nowProvider: () => new Date('2026-06-06T12:00:00.000Z')
  });

  assert.equal(res.purchaseEvent.action, 'not_emitted_unverified_or_rejected');
  assert.equal(state.events.has('dreamhost_purchase_confirmed:op:101'), false);
  assert.equal(state.events.size, 1);
});

test('Escenario 2 y 3 (con Auditoría #6 sin hora inventada): Compra verificada preserva moneda/fechas y separa canales; ediciones posteriores NO duplican', async () => {
  const { dbPool, state } = createPhase2MockDb({
    userAttribution: [
      {
        user_id: 50,
        acquisition_channel: 'youtube_organic',
        first_touch_channel: 'youtube_organic',
        last_touch_channel: 'youtube_organic',
        last_paid_touch_channel: 'google_ads_unspecified',
        consent_status: 'granted'
      }
    ],
    referralCodes: [{ user_id: 50, referral_code: 'amref_112233445566', is_active: 1, retired_at: null }],
    sessions: [
      {
        visit_session_id: '22222222-2222-4222-8222-222222222222',
        user_id: 50,
        referral_code: 'amref_112233445566',
        entry_source: 'upgrade_modal',
        landing_version: 'v2_pro_offer',
        experiment_key: 'hero_copy_test',
        variant_key: 'variant_b',
        channel_code: 'facebook_ads',
        utm_source: 'fb',
        utm_medium: 'paid_social',
        utm_campaign: 'retargeting_hosting_pro',
        consent_marketing: 1,
        first_event_at: '2026-06-08 09:00:00',
        last_event_at: '2026-06-08 09:12:00'
      }
    ],
    events: [
      {
        event_uid: 'evt-outbound-50',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: '22222222-2222-4222-8222-222222222222',
        user_id: 50,
        referral_code: 'amref_112233445566',
        occurred_at: '2026-06-08 09:11:00'
      }
    ]
  });

  const opVerified = {
    id: 202,
    user_id: 50,
    referral_code: 'amref_112233445566',
    reported_purchase_date: '2026-06-09',
    estimated_commission: 85.0,
    actual_commission: null,
    currency: 'EUR',
    purchase_verification_status: 'verified',
    commission_status: 'pending',
    approved_at: null,
    paid_at: null,
    pro_activation_linked: 0,
    created_at: '2026-06-09 14:00:00',
    updated_at: '2026-06-10 15:00:00'
  };

  const r1 = await syncDreamhostOperationAnalyticsEvents(opVerified, {
    previousOperation: { purchase_verification_status: 'unverified' },
    dbPool,
    nowProvider: () => new Date('2026-06-10T15:00:00.000Z')
  });

  assert.equal(r1.purchaseEvent.action, 'created');
  const evt = state.events.get('dreamhost_purchase_confirmed:op:202');
  assert.ok(evt);
  assert.equal(evt.visit_session_id, '22222222-2222-4222-8222-222222222222');
  assert.equal(evt.reported_purchase_date, '2026-06-09');
  // Auditoría #6: nunca inventa 12:00:00; usa límite de día UTC 00:00:00 con purchaseTimePrecision='date_only'
  assert.equal(evt.occurred_at, '2026-06-09 00:00:00');
  assert.equal(evt.purchase_verified_at, '2026-06-10 15:00:00');

  const meta1 = JSON.parse(evt.metadata_json);
  assert.equal(meta1.purchaseTimePrecision, 'date_only');
  assert.equal(meta1.occurredAtIsDateBoundary, true);
  assert.equal(meta1.currency, 'EUR');
  assert.equal(meta1.userAcquisitionChannel, 'youtube_organic');
  assert.equal(meta1.hostingVisitChannel, 'facebook_ads');
  assert.equal(meta1.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE);
  assert.equal(meta1.temporalOrderStatus, TEMPORAL_ORDER_STATUSES.CONFIRMED_BEFORE_PURCHASE);
  assert.equal(meta1.isVerifiedLandingConversion, true);

  // Ediciones posteriores: approved -> paid -> 0 duplicados y fechas originales intactas
  const opPaid = {
    ...opVerified,
    commission_status: 'paid',
    actual_commission: 92.4,
    approved_at: '2026-06-20 10:00:00',
    paid_at: '2026-07-05 18:30:00',
    updated_at: '2026-07-05 18:30:00'
  };
  const r2 = await syncDreamhostOperationAnalyticsEvents(opPaid, {
    previousOperation: opVerified,
    dbPool,
    nowProvider: () => new Date('2026-07-05T18:35:00.000Z')
  });
  assert.equal(r2.purchaseEvent.deduplicated, true);
  const backendPurchaseEvents = Array.from(state.events.values()).filter(
    (e) => e.event_name === 'dreamhost_purchase_confirmed' && Number(e.dreamhost_operation_id) === 202
  );
  assert.equal(backendPurchaseEvents.length, 1);
  assert.equal(backendPurchaseEvents[0].occurred_at, '2026-06-09 00:00:00');
  const meta2 = JSON.parse(backendPurchaseEvents[0].metadata_json);
  assert.equal(meta2.commissionApproved, true);
  assert.equal(meta2.commissionPaid, true);
  assert.equal(meta2.approvedCommissionAmount, 92.4);
  assert.equal(meta2.paidCommissionAmount, 92.4);
});

test('Regresión Auditoría #5: Cancelar comisión NO revierte una compra verificada; solo rechazar la verificación revierte el evento', async () => {
  const { dbPool, state } = createPhase2MockDb({
    sessions: [
      {
        visit_session_id: '22222222-aaaa-4222-8222-222222222222',
        user_id: 60,
        referral_code: 'amref_aaaaaaaaaaaa',
        channel_code: 'direct',
        first_event_at: '2026-06-01 09:00:00',
        last_event_at: '2026-06-01 09:10:00'
      }
    ]
  });

  const verifiedOp = {
    id: 302,
    user_id: 60,
    referral_code: 'amref_aaaaaaaaaaaa',
    reported_purchase_date: '2026-06-02',
    estimated_commission: 95,
    actual_commission: 95,
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'approved',
    approved_at: '2026-06-03 10:00:00',
    pro_activation_linked: 0
  };
  await syncDreamhostOperationAnalyticsEvents(verifiedOp, { dbPool });
  assert.equal(state.events.get('dreamhost_purchase_confirmed:op:302').event_status, 'active');

  // 1. Comisión cancelada mientras la compra SIGUE verificada -> evento permanece ACTIVE, comisiones en false/null
  const commissionCancelledOnly = {
    ...verifiedOp,
    purchase_verification_status: 'verified',
    commission_status: 'cancelled'
  };
  const rCommCancel = await syncDreamhostOperationAnalyticsEvents(commissionCancelledOnly, {
    previousOperation: verifiedOp,
    dbPool,
    nowProvider: () => new Date('2026-06-15T09:00:00.000Z')
  });
  assert.equal(rCommCancel.purchaseEvent.deduplicated, true);
  const rowStillActive = state.events.get('dreamhost_purchase_confirmed:op:302');
  assert.equal(rowStillActive.event_status, 'active');
  const metaStillActive = JSON.parse(rowStillActive.metadata_json);
  assert.equal(metaStillActive.isPurchaseVerified, true);
  assert.equal(metaStillActive.commissionStatus, 'cancelled');
  assert.equal(metaStillActive.commissionCancelled, true);
  assert.equal(metaStillActive.commissionApproved, false);
  assert.equal(metaStillActive.commissionPaid, false);
  assert.equal(metaStillActive.approvedCommissionAmount, null);
  assert.equal(metaStillActive.paidCommissionAmount, null);

  // 2. Solo si la compra pasa a purchase_verification_status = 'rejected' se revierte el evento
  const purchaseRejected = {
    ...commissionCancelledOnly,
    purchase_verification_status: 'rejected'
  };
  const rReject = await syncDreamhostOperationAnalyticsEvents(purchaseRejected, {
    previousOperation: commissionCancelledOnly,
    dbPool,
    nowProvider: () => new Date('2026-06-16T09:00:00.000Z')
  });
  assert.equal(rReject.purchaseEvent.action, 'reverted');
  assert.equal(state.events.get('dreamhost_purchase_confirmed:op:302').event_status, 'reverted');
});

test('Regresión Auditoría #2: Activación PRO sin evidencia de sesión /hosting NO se contabiliza como conversión verificada de /hosting', async () => {
  const { dbPool, state } = createPhase2MockDb({
    subscriptions: [
      { id: 910, user_id: 110, plan_slug: 'pro-anual', status: 'active', start_date: '2026-06-11 10:00:00' }
    ]
    // Sin sesiones /hosting para usuario 110
  });

  const opNoSession = {
    id: 510,
    user_id: 110,
    referral_code: 'amref_112233aabbcc',
    reported_purchase_date: '2026-06-10',
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'approved',
    approved_at: '2026-06-11 09:00:00',
    pro_activation_linked: 1,
    pro_subscription_id: 910
  };

  const res = await syncDreamhostOperationAnalyticsEvents(opNoSession, { dbPool });
  assert.equal(res.purchaseEvent.visitSessionId, null);
  assert.equal(res.purchaseEvent.isVerifiedLandingConversion, false);
  assert.equal(res.proActivationEvent.isAttributedToHostingLanding, false);
  assert.equal(res.proActivationEvent.isVerifiedLandingConversion, false);

  const proMeta = JSON.parse(state.events.get('hosting_pro_activated:op:510').metadata_json);
  // Diferencia con total claridad los 3 niveles:
  assert.equal(proMeta.isProActivation, true);
  assert.equal(proMeta.isDreamhostLinked, true);
  assert.equal(proMeta.isPurchaseVerified, true);
  assert.equal(proMeta.isAttributedToHostingLanding, false);
  assert.equal(proMeta.isVerifiedLandingConversion, false);
});

test('Regresión Auditoría #3: Activación inferida luego vinculada explícitamente a DreamHost deja UNA sola activación activa con trazabilidad completa', async () => {
  const { dbPool, state } = createPhase2MockDb({
    subscriptions: [
      { id: 920, user_id: 120, plan_slug: 'pro-anual', status: 'active', start_date: '2026-06-10 15:00:00' }
    ],
    sessions: [
      {
        visit_session_id: '88888888-8888-4888-8888-888888888888',
        user_id: 120,
        referral_code: 'amref_444455556666',
        channel_code: 'facebook_ads',
        consent_marketing: 1,
        landing_version: 'v2_pro_offer',
        first_event_at: '2026-06-09 08:00:00',
        last_event_at: '2026-06-09 08:15:00'
      }
    ],
    events: [
      {
        event_uid: 'evt-out-120',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: '88888888-8888-4888-8888-888888888888',
        user_id: 120,
        referral_code: 'amref_444455556666',
        occurred_at: '2026-06-09 08:14:00'
      }
    ]
  });

  // Paso 1: Admin activa PRO manualmente primero -> se registra evento inferido (sub:920)
  const rInf = await syncAdminManualProActivationHostingEvent({
    userId: 120,
    planSlug: 'pro-anual',
    proSubscriptionId: 920,
    activatedAt: new Date('2026-06-10T15:00:00.000Z'),
    dbPool
  });
  assert.equal(rInf.recorded, true);
  assert.equal(rInf.eventUid, 'hosting_pro_activated:sub:920');
  assert.equal(rInf.isVerifiedLandingConversion, false);

  // Paso 2: Más tarde admin vincula la suscripción 920 a la operación DreamHost verificada #520
  const opLinked = {
    id: 520,
    user_id: 120,
    referral_code: 'amref_444455556666',
    reported_purchase_date: '2026-06-10',
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'approved',
    approved_at: '2026-06-11 09:00:00',
    pro_activation_linked: 1,
    pro_subscription_id: 920,
    created_at: '2026-06-10 16:00:00'
  };
  const rExp = await syncDreamhostOperationAnalyticsEvents(opLinked, {
    dbPool,
    nowProvider: () => new Date('2026-06-11T09:05:00.000Z')
  });

  assert.equal(rExp.proActivationEvent.action, 'created');
  assert.deepEqual(rExp.proActivationEvent.supersededEventUids, ['hosting_pro_activated:sub:920']);
  assert.equal(rExp.proActivationEvent.isVerifiedLandingConversion, true);

  // Verificar exactamente UNA activación PRO activa para suscripción 920
  const activeProForSub = Array.from(state.events.values()).filter(
    (e) => e.event_name === 'hosting_pro_activated' && Number(e.pro_subscription_id) === 920 && e.event_status === 'active'
  );
  assert.equal(activeProForSub.length, 1);
  assert.equal(activeProForSub[0].event_uid, 'hosting_pro_activated:op:520');
  assert.deepEqual(JSON.parse(activeProForSub[0].metadata_json).supersedesEventUids, ['hosting_pro_activated:sub:920']);
  assert.equal(JSON.parse(activeProForSub[0].metadata_json).attributionTransition, 'inferred_to_explicit');

  // El evento inferido original queda en 'reverted' con trazabilidad completa
  const superseded = state.events.get('hosting_pro_activated:sub:920');
  assert.equal(superseded.event_status, 'reverted');
  assert.equal(JSON.parse(superseded.metadata_json).supersededByEventUid, 'hosting_pro_activated:op:520');
  assert.equal(JSON.parse(superseded.metadata_json).isCountableActivation, false);
});

test('Regresión Auditoría #4: Revocación de consentimiento depura eventos comerciales y la conciliación posterior NO recupera datos revocados', async () => {
  const { dbPool, state } = createPhase2MockDb({
    userAttribution: [
      {
        user_id: 140,
        acquisition_channel: 'youtube_ads',
        first_touch_channel: 'youtube_ads',
        last_paid_touch_channel: 'youtube_ads',
        consent_status: 'granted'
      }
    ],
    sessions: [
      {
        visit_session_id: '99999999-9999-4999-8999-999999999999',
        user_id: 140,
        referral_code: 'amref_140140140140',
        channel_code: 'facebook_ads',
        utm_source: 'fb',
        utm_campaign: 'campana_retargeting',
        consent_marketing: 1,
        landing_version: 'v2_pro_offer',
        first_event_at: '2026-06-05 10:00:00',
        last_event_at: '2026-06-05 10:15:00'
      }
    ],
    events: [
      {
        event_uid: 'evt-click-140',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: '99999999-9999-4999-8999-999999999999',
        user_id: 140,
        referral_code: 'amref_140140140140',
        occurred_at: '2026-06-05 10:14:00'
      }
    ],
    operations: [
      {
        id: 540,
        user_id: 140,
        referral_code: 'amref_140140140140',
        reported_purchase_date: '2026-06-06',
        actual_commission: 98,
        currency: 'USD',
        purchase_verification_status: 'verified',
        commission_status: 'approved',
        approved_at: '2026-06-07 10:00:00',
        pro_activation_linked: 0,
        created_at: '2026-06-06 11:00:00'
      }
    ]
  });

  // 1. Registrar compra verificada mientras consentimiento está otorgado
  await syncDreamhostOperationAnalyticsEvents(state.operations.get(540), { dbPool });
  const beforeEvt = state.events.get('dreamhost_purchase_confirmed:op:540');
  assert.equal(beforeEvt.visit_session_id, '99999999-9999-4999-8999-999999999999');
  assert.equal(JSON.parse(beforeEvt.metadata_json).hostingUtmCampaign, 'campana_retargeting');

  // 2. Usuario revoca consentimiento de analítica y marketing (y user_attribution se marca 'revoked')
  state.userAttribution.get(140).consent_status = 'revoked';
  const rev = await handleHostingAnalyticsConsentRevocation(
    140,
    { analytics: false, marketing: false },
    { dbPool, nowProvider: () => new Date('2026-06-10T10:00:00.000Z') }
  );
  assert.equal(rev.scrubbedBackendEvents, 1);

  const afterRev = state.events.get('dreamhost_purchase_confirmed:op:540');
  assert.equal(afterRev.visit_session_id, null);
  assert.equal(afterRev.dreamhost_operation_id, 540); // Registro operativo preservado
  assert.equal(JSON.parse(afterRev.metadata_json).actualCommission, 98);
  assert.equal(JSON.parse(afterRev.metadata_json).hostingUtmCampaign, null);
  assert.equal(JSON.parse(afterRev.metadata_json).userAcquisitionChannel, null);
  assert.equal(JSON.parse(afterRev.metadata_json).consentAnalyticsRevoked, true);

  // 3. Una actualización/conciliación posterior NO debe recuperar ningún dato de marketing o atribución
  const updatedOp = { ...state.operations.get(540), commission_status: 'paid', paid_at: '2026-06-20 12:00:00' };
  state.operations.set(540, updatedOp);
  await syncDreamhostOperationAnalyticsEvents(updatedOp, { dbPool, isReconciliation: true });

  const afterReconcile = state.events.get('dreamhost_purchase_confirmed:op:540');
  assert.equal(afterReconcile.visit_session_id, null);
  const finalMeta = JSON.parse(afterReconcile.metadata_json);
  assert.equal(finalMeta.commissionStatus, 'paid'); // Dato operativo sí se actualiza
  assert.equal(finalMeta.hostingUtmCampaign, null);
  assert.equal(finalMeta.hostingVisitChannel, null);
  assert.equal(finalMeta.userAcquisitionChannel, null);
  assert.equal(finalMeta.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.CONSENT_REVOKED);
  assert.equal(finalMeta.consentAnalyticsRevoked, true);
});

test('Regresión Auditoría #6: Precisión temporal — excluye clics posteriores a hora real y clasifica como ambiguas coincidencias del mismo día sin hora', async () => {
  const { dbPool } = createPhase2MockDb({
    sessions: [
      {
        visit_session_id: 'aaaa1111-1111-4111-8111-111111111111',
        user_id: 160,
        referral_code: 'amref_160160160160',
        channel_code: 'youtube_ads',
        consent_marketing: 1,
        first_event_at: '2026-06-10 14:00:00',
        last_event_at: '2026-06-10 14:15:00'
      },
      {
        visit_session_id: 'bbbb2222-2222-4222-8222-222222222222',
        user_id: 161,
        referral_code: 'amref_161161161161',
        channel_code: 'youtube_ads',
        consent_marketing: 1,
        first_event_at: '2026-06-10 08:00:00',
        last_event_at: '2026-06-10 08:15:00'
      }
    ],
    events: [
      {
        event_uid: 'evt-after-purchase',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: 'aaaa1111-1111-4111-8111-111111111111',
        user_id: 160,
        referral_code: 'amref_160160160160',
        occurred_at: '2026-06-10 14:10:00'
      },
      {
        event_uid: 'evt-same-day-date-only',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: 'bbbb2222-2222-4222-8222-222222222222',
        user_id: 161,
        referral_code: 'amref_161161161161',
        occurred_at: '2026-06-10 08:10:00'
      }
    ]
  });

  // Caso A: Compra registrada a las 10:00 del 10 de junio; clic a las 14:10 -> EXCLUIDO totalmente
  const attrAfter = await resolveDreamhostHostingAttribution({
    userId: 160,
    referralCode: 'amref_160160160160',
    reportedPurchaseDate: '2026-06-10',
    operationCreatedAt: '2026-06-10 10:00:00',
    dbPool
  });
  assert.equal(attrAfter.visitSessionId, null);
  assert.equal(attrAfter.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.UNATTRIBUTED_TO_HOSTING);

  // Caso B: Solo se conoce DATE '2026-06-10' (sin hora de compra) y el clic ocurrió el mismo día 08:10 -> AMBIGUO (low), NO inequívoco
  const attrSameDay = await resolveDreamhostHostingAttribution({
    userId: 161,
    referralCode: 'amref_161161161161',
    reportedPurchaseDate: '2026-06-10',
    operationCreatedAt: '2026-06-11 09:00:00',
    dbPool
  });
  assert.equal(attrSameDay.visitSessionId, 'bbbb2222-2222-4222-8222-222222222222');
  assert.equal(attrSameDay.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.SAME_DAY_OUTBOUND_CLICK_AMBIGUOUS);
  assert.equal(attrSameDay.attributionConfidence, ATTRIBUTION_CONFIDENCE_LEVELS.LOW);
  assert.equal(attrSameDay.temporalOrderStatus, TEMPORAL_ORDER_STATUSES.AMBIGUOUS_SAME_DAY_DATE_ONLY);

  // Al sincronizar esta operación, isVerifiedLandingConversion DEBE ser false porque el orden temporal es indeterminable
  const syncSameDay = await syncDreamhostOperationAnalyticsEvents(
    {
      id: 561,
      user_id: 161,
      referral_code: 'amref_161161161161',
      reported_purchase_date: '2026-06-10',
      currency: 'USD',
      purchase_verification_status: 'verified',
      commission_status: 'approved',
      approved_at: '2026-06-11 09:00:00',
      pro_activation_linked: 0,
      created_at: '2026-06-11 09:00:00'
    },
    { dbPool }
  );
  assert.equal(syncSameDay.purchaseEvent.isVerifiedLandingConversion, false);
});

test('Regresión Auditoría #7: Conciliación progresiva por lotes y cursor procesa >500 operaciones preservando fechas históricas', async () => {
  // Generar 620 operaciones verificadas históricas (marzo 2026) para superar el antiguo límite de 500
  const ops = Array.from({ length: 620 }, (_, i) => ({
    id: i + 1,
    user_id: 1000 + i,
    referral_code: `amref_${String(i).padStart(12, '0')}`,
    reported_purchase_date: '2026-03-10',
    estimated_commission: 90,
    actual_commission: 90,
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'paid',
    approved_at: '2026-03-12 10:00:00',
    paid_at: '2026-04-01 12:00:00',
    pro_activation_linked: 0,
    created_at: '2026-03-11 08:00:00',
    updated_at: '2026-04-01 12:00:00'
  }));

  const { dbPool, state } = createPhase2MockDb({ operations: ops });
  const juneNow = () => new Date('2026-06-25T16:00:00.000Z');

  // 1. Dry-run progresivo en lotes de 200 -> escanea las 620 en 4 lotes sin escribir
  const dry = await reconcileHostingCommercialEvents({
    dryRun: true,
    batchSize: 200,
    dbPool,
    nowProvider: juneNow
  });
  assert.equal(dry.scannedOperations, 620);
  assert.equal(dry.pendingOperationsCount, 620);
  assert.equal(dry.pagination.batchesProcessed, 4);
  assert.equal(dry.pagination.lastProcessedOperationId, 620);
  assert.equal(dry.pagination.hasMore, false);
  assert.equal(state.events.size, 0);

  // 2. Ejecución real -> procesa TODAS las 620 (incluyendo 501..620) preservando fecha histórica 2026-03-10
  const applied = await reconcileHostingCommercialEvents({
    dryRun: false,
    batchSize: 200,
    dbPool,
    nowProvider: juneNow
  });
  assert.equal(applied.scannedOperations, 620);
  assert.equal(applied.applied.purchaseEventsCreated, 620);
  assert.equal(applied.applied.errors.length, 0);
  assert.equal(state.events.size, 620);

  const evt620 = state.events.get('dreamhost_purchase_confirmed:op:620');
  assert.ok(evt620);
  assert.equal(evt620.reported_purchase_date, '2026-03-10');
  assert.equal(evt620.occurred_at, '2026-03-10 00:00:00');
  assert.equal(evt620.purchase_verified_at, '2026-03-12 10:00:00');

  // 3. Re-ejecución -> 0 pendientes, 0 duplicados
  const rerun = await reconcileHostingCommercialEvents({
    dryRun: false,
    batchSize: 200,
    dbPool,
    nowProvider: juneNow
  });
  assert.equal(rerun.pendingOperationsCount, 0);
  assert.equal(rerun.applied.purchaseEventsCreated, 0);
  assert.equal(state.events.size, 620);
});

test('Escenario 8 (rotación de código opaco y ventana configurable) + Escenario 10 (aislamiento de fallos CRUD DreamHost)', async () => {
  assert.equal(getHostingAttributionWindowDays({ HOSTING_ATTRIBUTION_WINDOW_DAYS: '14' }), 14);
  assert.equal(getHostingAttributionWindowDays({ HOSTING_ATTRIBUTION_WINDOW_DAYS: '9999' }), 30);

  const { dbPool } = createPhase2MockDb({
    referralCodes: [
      { user_id: 77, referral_code: 'amref_000011112222', is_active: 0, retired_at: '2026-06-11 00:00:00' },
      { user_id: 77, referral_code: 'amref_999988887777', is_active: 1, retired_at: null }
    ],
    sessions: [
      {
        visit_session_id: '33333333-3333-4333-8333-333333333333',
        user_id: 77,
        referral_code: 'amref_000011112222',
        channel_code: 'direct',
        first_event_at: '2026-06-09 16:00:00',
        last_event_at: '2026-06-09 16:10:00'
      }
    ],
    events: [
      {
        event_uid: 'evt-rot-click',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: '33333333-3333-4333-8333-333333333333',
        user_id: 77,
        referral_code: 'amref_000011112222',
        occurred_at: '2026-06-09 16:09:00'
      }
    ]
  });

  const attr = await resolveDreamhostHostingAttribution({
    userId: 77,
    referralCode: 'amref_000011112222',
    reportedPurchaseDate: '2026-06-10',
    dbPool
  });
  assert.equal(attr.usedHistoricalReferralCode, true);
  assert.equal(attr.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE);

  // Aislamiento de fallos en createDreamhostOperation / updateDreamhostOperation
  const originalQuery = pool.query;
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));

  const storedOps = new Map();
  let nextOpId = 700;

  pool.query = async (sql, params = []) => {
    const clean = sql.replace(/\s+/g, ' ').trim();
    if (/hosting_visit_sessions|hosting_commercial_events/i.test(clean)) {
      const err = new Error('Simulated hosting analytics DB outage');
      err.code = 'ER_ANALYTICS_OUTAGE';
      throw err;
    }
    if (/SELECT id.*FROM users WHERE id = \?/i.test(clean)) {
      return [[{ id: Number(params[0]), email: 'test@example.com', name: 'Test User' }]];
    }
    if (/SELECT \* FROM user_commercial_profiles WHERE user_id = \?/i.test(clean)) {
      return [[{ user_id: Number(params[0]), dreamhost_referral_code: 'amref_abcdef123456', whatsapp_external_id: 'wa_test' }]];
    }
    if (/SELECT \* FROM user_dreamhost_referral_codes WHERE user_id = \?/i.test(clean)) {
      return [[{ referral_code: 'amref_abcdef123456', is_active: 1, created_at: '2026-06-01 00:00:00' }]];
    }
    if (/SELECT referral_code, is_active FROM user_dreamhost_referral_codes/i.test(clean)) {
      return [[{ referral_code: 'amref_abcdef123456', is_active: 1 }]];
    }
    if (/SELECT dreamhost_referral_code FROM user_commercial_profiles/i.test(clean)) {
      return [[{ dreamhost_referral_code: 'amref_abcdef123456' }]];
    }
    if (/INSERT INTO dreamhost_operations/i.test(clean)) {
      const id = ++nextOpId;
      storedOps.set(id, {
        id,
        user_id: params[0],
        referral_code: params[1],
        reported_purchase_date: params[2],
        external_transaction_id: params[3],
        estimated_commission: params[4],
        actual_commission: params[5],
        currency: params[6],
        purchase_verification_status: params[7],
        commission_status: params[8],
        approved_at: params[9],
        paid_at: params[10],
        pro_activation_linked: params[11],
        pro_subscription_id: params[12],
        pro_activation_note: params[13],
        notes: params[14],
        created_at: '2026-06-10 10:00:00',
        updated_at: '2026-06-10 10:00:00'
      });
      return [{ insertId: id }];
    }
    if (/SELECT \* FROM dreamhost_operations WHERE id = \? AND user_id = \?/i.test(clean)) {
      const row = storedOps.get(Number(params[0]));
      return [row && Number(row.user_id) === Number(params[1]) ? [{ ...row }] : []];
    }
    if (/SELECT \* FROM dreamhost_operations WHERE id = \? LIMIT 1/i.test(clean)) {
      const row = storedOps.get(Number(params[0]));
      return [row ? [{ ...row }] : []];
    }
    if (/SELECT \* FROM dreamhost_operations WHERE user_id = \?/i.test(clean)) {
      return [Array.from(storedOps.values()).filter((o) => Number(o.user_id) === Number(params[0]))];
    }
    if (/UPDATE dreamhost_operations SET/i.test(clean)) {
      const row = storedOps.get(Number(params[15]));
      if (row) {
        row.commission_status = params[7];
        row.actual_commission = params[4];
      }
      return [{ affectedRows: 1 }];
    }
    return [[]];
  };

  try {
    const created = await createDreamhostOperation(
      300,
      {
        referralCode: 'amref_abcdef123456',
        reportedPurchaseDate: '2026-06-10',
        estimatedCommission: 97.5,
        currency: 'USD',
        purchaseVerificationStatus: 'verified',
        commissionStatus: 'pending'
      },
      1
    );
    assert.equal(created.operation.id, 701);

    const updated = await updateDreamhostOperation(
      300,
      701,
      { commissionStatus: 'approved', actualCommission: 97.5 },
      1
    );
    assert.equal(updated.operation.commissionStatus, 'approved');
    assert.ok(warnings.some((w) => w.includes('ER_ANALYTICS_OUTAGE')));
    assert.equal(warnings.some((w) => w.includes('test@example.com')), false);
  } finally {
    pool.query = originalQuery;
    console.warn = originalWarn;
  }
});

test('Regresión mysql2 DATE como objeto JS Date: preserva fecha original 2026-05-01, precisión date_only, ediciones posteriores y atribución temporal', async () => {
  // 1. Verificar normalización sin desplazamiento de zona horaria tanto para UTC midnight (timezone:'Z'),
  //    medianoche local (timezone:'local') como cadenas SQL DATE.
  const mysql2UtcDate = new Date(Date.UTC(2026, 4, 1)); // 2026-05-01T00:00:00.000Z
  const mysql2LocalDate = new Date(2026, 4, 1, 0, 0, 0, 0); // 2026-05-01 00:00:00 hora local
  assert.equal(normalizeSqlDateOnly(mysql2UtcDate), '2026-05-01');
  assert.equal(normalizeSqlDateOnly(mysql2LocalDate), '2026-05-01');
  assert.equal(normalizeSqlDateOnly('2026-05-01'), '2026-05-01');
  assert.equal(normalizeSqlDateOnly('2026-05-01T00:00:00.000Z'), '2026-05-01');

  // 2. Reproducción exacta del caso MySQL 8.0.46 reportado por Codex:
  //    - Fecha original de compra (columna SQL DATE devuelta por mysql2 como JS Date): 2026-05-01
  //    - Última edición de la operación: 2026-05-10
  //    - Conciliación ejecutada el 2026-05-15
  //    Tres usuarios para validar los tres casos temporales:
  //      * Usuario 801: clic el MISMO día (2026-05-01 09:30) -> orden indeterminable => low / ambiguo (NO high)
  //      * Usuario 802: clic el 2026-05-05 (después de compra 01/05, antes de edición 10/05) -> EXCLUIDO
  //      * Usuario 803: clic día anterior (2026-04-30 21:00) + reported_purchase_date local Date -> high / confirmado
  const { dbPool, state } = createPhase2MockDb({
    sessions: [
      {
        visit_session_id: 'd1111111-1111-4111-8111-111111111801',
        user_id: 801,
        referral_code: 'amref_000000000801',
        channel_code: 'youtube_ads',
        consent_marketing: 1,
        landing_version: 'v2_pro_offer',
        first_event_at: new Date('2026-05-01T09:00:00.000Z'),
        last_event_at: new Date('2026-05-01T09:35:00.000Z')
      },
      {
        visit_session_id: 'd2222222-2222-4222-8222-222222222802',
        user_id: 802,
        referral_code: 'amref_000000000802',
        channel_code: 'youtube_ads',
        consent_marketing: 1,
        landing_version: 'v2_pro_offer',
        first_event_at: new Date('2026-05-05T10:00:00.000Z'),
        last_event_at: new Date('2026-05-05T11:05:00.000Z')
      },
      {
        visit_session_id: 'd3333333-3333-4333-8333-333333333803',
        user_id: 803,
        referral_code: 'amref_000000000803',
        channel_code: 'youtube_ads',
        consent_marketing: 1,
        landing_version: 'v2_pro_offer',
        first_event_at: new Date('2026-04-30T20:30:00.000Z'),
        last_event_at: new Date('2026-04-30T21:05:00.000Z')
      }
    ],
    events: [
      {
        event_uid: 'evt-mysql2-sameday-801',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: 'd1111111-1111-4111-8111-111111111801',
        user_id: 801,
        referral_code: 'amref_000000000801',
        occurred_at: new Date('2026-05-01T09:30:00.000Z')
      },
      {
        event_uid: 'evt-mysql2-after-purchase-802',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: 'd2222222-2222-4222-8222-222222222802',
        user_id: 802,
        referral_code: 'amref_000000000802',
        occurred_at: new Date('2026-05-05T11:00:00.000Z')
      },
      {
        event_uid: 'evt-mysql2-prior-day-803',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: 'd3333333-3333-4333-8333-333333333803',
        user_id: 803,
        referral_code: 'amref_000000000803',
        occurred_at: new Date('2026-04-30T21:00:00.000Z')
      }
    ],
    operations: [
      {
        id: 801,
        user_id: 801,
        referral_code: 'amref_000000000801',
        reported_purchase_date: mysql2UtcDate,
        estimated_commission: 95,
        actual_commission: 95,
        currency: 'USD',
        purchase_verification_status: 'verified',
        commission_status: 'pending',
        approved_at: null,
        paid_at: null,
        pro_activation_linked: 0,
        created_at: new Date('2026-05-02T10:00:00.000Z'),
        updated_at: new Date('2026-05-10T18:30:00.000Z')
      },
      {
        id: 802,
        user_id: 802,
        referral_code: 'amref_000000000802',
        reported_purchase_date: mysql2UtcDate,
        estimated_commission: 95,
        actual_commission: 95,
        currency: 'USD',
        purchase_verification_status: 'verified',
        commission_status: 'pending',
        approved_at: null,
        paid_at: null,
        pro_activation_linked: 0,
        created_at: new Date('2026-05-02T10:00:00.000Z'),
        updated_at: new Date('2026-05-10T18:30:00.000Z')
      },
      {
        id: 803,
        user_id: 803,
        referral_code: 'amref_000000000803',
        reported_purchase_date: mysql2LocalDate,
        estimated_commission: 95,
        actual_commission: 95,
        currency: 'USD',
        purchase_verification_status: 'verified',
        commission_status: 'pending',
        approved_at: null,
        paid_at: null,
        pro_activation_linked: 0,
        created_at: new Date('2026-05-02T10:00:00.000Z'),
        updated_at: new Date('2026-05-10T18:30:00.000Z')
      }
    ]
  });

  const reconciled = await reconcileHostingCommercialEvents({
    dryRun: false,
    dbPool,
    nowProvider: () => new Date('2026-05-15T12:00:00.000Z')
  });
  assert.equal(reconciled.applied.purchaseEventsCreated, 3);
  assert.equal(reconciled.applied.errors.length, 0);

  // Caso 801: conserva fecha 2026-05-01, precisión date_only, y clic del mismo día NO recibe confianza alta
  const evt801 = state.events.get('dreamhost_purchase_confirmed:op:801');
  assert.ok(evt801);
  assert.equal(evt801.reported_purchase_date, '2026-05-01');
  assert.equal(evt801.occurred_at, '2026-05-01 00:00:00');
  const meta801 = JSON.parse(evt801.metadata_json);
  assert.equal(meta801.reportedPurchaseDate, '2026-05-01');
  assert.equal(meta801.purchaseTimePrecision, 'date_only');
  assert.equal(meta801.occurredAtIsDateBoundary, true);
  assert.equal(meta801.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.SAME_DAY_OUTBOUND_CLICK_AMBIGUOUS);
  assert.equal(meta801.attributionConfidence, ATTRIBUTION_CONFIDENCE_LEVELS.LOW);
  assert.equal(meta801.temporalOrderStatus, TEMPORAL_ORDER_STATUSES.AMBIGUOUS_SAME_DAY_DATE_ONLY);
  assert.equal(meta801.isVerifiedLandingConversion, false);

  // Caso 802: clic del 05/05 (posterior a compra 01/05, anterior a edición 10/05) queda EXCLUIDO
  const evt802 = state.events.get('dreamhost_purchase_confirmed:op:802');
  assert.ok(evt802);
  assert.equal(evt802.reported_purchase_date, '2026-05-01');
  assert.equal(evt802.occurred_at, '2026-05-01 00:00:00');
  assert.equal(evt802.visit_session_id, null);
  const meta802 = JSON.parse(evt802.metadata_json);
  assert.equal(meta802.purchaseTimePrecision, 'date_only');
  assert.equal(meta802.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.UNATTRIBUTED_TO_HOSTING);
  assert.equal(meta802.isVerifiedLandingConversion, false);

  // Caso 803: reported_purchase_date como medianoche local de mysql2 + clic del día anterior -> 2026-05-01, date_only, high
  const evt803 = state.events.get('dreamhost_purchase_confirmed:op:803');
  assert.ok(evt803);
  assert.equal(evt803.reported_purchase_date, '2026-05-01');
  assert.equal(evt803.occurred_at, '2026-05-01 00:00:00');
  const meta803 = JSON.parse(evt803.metadata_json);
  assert.equal(meta803.purchaseTimePrecision, 'date_only');
  assert.equal(meta803.occurredAtIsDateBoundary, true);
  assert.equal(meta803.attributionConfidence, ATTRIBUTION_CONFIDENCE_LEVELS.HIGH);
  assert.equal(meta803.temporalOrderStatus, TEMPORAL_ORDER_STATUSES.CONFIRMED_BEFORE_PURCHASE);
  assert.equal(meta803.isVerifiedLandingConversion, true);

  // 3. Una modificación posterior el 2026-05-20 NO debe alterar la fecha original ni su precisión date_only
  const editedOp801 = {
    ...state.operations.get(801),
    commission_status: 'approved',
    approved_at: new Date('2026-05-20T14:00:00.000Z'),
    updated_at: new Date('2026-05-20T14:00:00.000Z')
  };
  await syncDreamhostOperationAnalyticsEvents(editedOp801, {
    previousOperation: state.operations.get(801),
    dbPool,
    nowProvider: () => new Date('2026-05-20T14:05:00.000Z')
  });
  const evt801AfterEdit = state.events.get('dreamhost_purchase_confirmed:op:801');
  assert.equal(evt801AfterEdit.reported_purchase_date, '2026-05-01');
  assert.equal(evt801AfterEdit.occurred_at, '2026-05-01 00:00:00');
  const meta801AfterEdit = JSON.parse(evt801AfterEdit.metadata_json);
  assert.equal(meta801AfterEdit.reportedPurchaseDate, '2026-05-01');
  assert.equal(meta801AfterEdit.purchaseTimePrecision, 'date_only');
  assert.equal(meta801AfterEdit.occurredAtIsDateBoundary, true);
  assert.equal(meta801AfterEdit.commissionApproved, true);
});

test('Regresión purchase_verified_at: nunca usa updated_at al conciliar, devuelve NULL si no hay fecha acreditada y no se altera en ediciones posteriores', async () => {
  const purchaseDateObj = new Date(Date.UTC(2026, 4, 1)); // 2026-05-01 (SQL DATE como Date de mysql2)

  // 1. Verificación directa de resolveOperationVerificationTimestamp
  const resolvedWithApproved = resolveOperationVerificationTimestamp(
    {
      reported_purchase_date: purchaseDateObj,
      purchase_verification_status: 'verified',
      approved_at: new Date('2026-05-02T10:00:00.000Z'),
      created_at: new Date('2026-05-01T14:00:00.000Z'),
      updated_at: new Date('2026-05-10T18:00:00.000Z')
    },
    { isReconciliation: true, now: new Date('2026-05-15T12:00:00.000Z') }
  );
  assert.equal(resolvedWithApproved?.toISOString(), '2026-05-02T10:00:00.000Z');

  const resolvedWithoutAccredited = resolveOperationVerificationTimestamp(
    {
      reported_purchase_date: purchaseDateObj,
      purchase_verification_status: 'verified',
      approved_at: null,
      created_at: new Date('2026-05-02T10:00:00.000Z'),
      updated_at: new Date('2026-05-10T18:00:00.000Z')
    },
    { isReconciliation: true, now: new Date('2026-05-15T12:00:00.000Z') }
  );
  assert.equal(resolvedWithoutAccredited, null);

  // 2. Reconstrucción por conciliación:
  //    - Op 901: verificación original acreditada el 02/05/2026 (approved_at) y editada el 10/05/2026 -> conserva 02/05/2026
  //    - Op 902: sin fecha acreditada de verificación (approved_at = null) y editada el 10/05/2026 -> purchase_verified_at = NULL
  const { dbPool, state } = createPhase2MockDb({
    operations: [
      {
        id: 901,
        user_id: 901,
        referral_code: 'amref_000000000901',
        reported_purchase_date: purchaseDateObj,
        estimated_commission: 95,
        actual_commission: 95,
        currency: 'USD',
        purchase_verification_status: 'verified',
        commission_status: 'approved',
        approved_at: new Date('2026-05-02T10:00:00.000Z'),
        paid_at: null,
        pro_activation_linked: 0,
        created_at: new Date('2026-05-01T14:00:00.000Z'),
        updated_at: new Date('2026-05-10T18:00:00.000Z')
      },
      {
        id: 902,
        user_id: 902,
        referral_code: 'amref_000000000902',
        reported_purchase_date: purchaseDateObj,
        estimated_commission: 95,
        actual_commission: null,
        currency: 'USD',
        purchase_verification_status: 'verified',
        commission_status: 'pending',
        approved_at: null,
        paid_at: null,
        pro_activation_linked: 0,
        created_at: new Date('2026-05-02T10:00:00.000Z'),
        updated_at: new Date('2026-05-10T18:00:00.000Z')
      }
    ]
  });

  const rec = await reconcileHostingCommercialEvents({
    dryRun: false,
    dbPool,
    nowProvider: () => new Date('2026-05-15T12:00:00.000Z')
  });
  assert.equal(rec.applied.purchaseEventsCreated, 2);

  // Op 901: conserva purchase_verified_at = 2026-05-02, reported_purchase_date = 2026-05-01, date_only
  const evt901 = state.events.get('dreamhost_purchase_confirmed:op:901');
  assert.equal(evt901.purchase_verified_at, '2026-05-02 10:00:00');
  assert.equal(evt901.reported_purchase_date, '2026-05-01');
  assert.equal(evt901.occurred_at, '2026-05-01 00:00:00');
  const meta901 = JSON.parse(evt901.metadata_json);
  assert.equal(meta901.purchaseVerifiedAt, '2026-05-02T10:00:00.000Z');
  assert.equal(meta901.purchaseTimePrecision, 'date_only');

  // Op 902: sin fecha acreditada -> purchase_verified_at = NULL (NO 2026-05-10 ni 2026-05-15), date_only intacto
  const evt902 = state.events.get('dreamhost_purchase_confirmed:op:902');
  assert.equal(evt902.purchase_verified_at, null);
  assert.equal(evt902.reported_purchase_date, '2026-05-01');
  assert.equal(evt902.occurred_at, '2026-05-01 00:00:00');
  const meta902 = JSON.parse(evt902.metadata_json);
  assert.equal(meta902.purchaseVerifiedAt, null);
  assert.equal(meta902.purchaseTimePrecision, 'date_only');

  // 3. Op 903: verificada en vivo el 02/05/2026 (sin approved_at), luego editada el 10/05/2026 y conciliada el 15/05/2026
  const op903VerifiedLive = {
    id: 903,
    user_id: 903,
    referral_code: 'amref_000000000903',
    reported_purchase_date: purchaseDateObj,
    estimated_commission: 95,
    actual_commission: null,
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'pending',
    approved_at: null,
    paid_at: null,
    pro_activation_linked: 0,
    created_at: new Date('2026-05-01T14:00:00.000Z'),
    updated_at: new Date('2026-05-02T11:00:00.000Z')
  };
  await syncDreamhostOperationAnalyticsEvents(op903VerifiedLive, {
    previousOperation: { purchase_verification_status: 'unverified' },
    dbPool,
    nowProvider: () => new Date('2026-05-02T11:00:00.000Z')
  });
  const evt903Initial = state.events.get('dreamhost_purchase_confirmed:op:903');
  assert.equal(evt903Initial.purchase_verified_at, '2026-05-02 11:00:00');

  // Edición posterior el 10/05/2026 + re-sincronización y conciliación el 15/05/2026 NO alteran purchase_verified_at
  const op903EditedLater = {
    ...op903VerifiedLive,
    commission_status: 'approved',
    actual_commission: 95,
    approved_at: new Date('2026-05-10T18:00:00.000Z'),
    updated_at: new Date('2026-05-10T18:00:00.000Z')
  };
  state.operations.set(903, op903EditedLater);
  await syncDreamhostOperationAnalyticsEvents(op903EditedLater, {
    previousOperation: op903VerifiedLive,
    dbPool,
    nowProvider: () => new Date('2026-05-10T18:05:00.000Z')
  });
  await reconcileHostingCommercialEvents({
    dryRun: false,
    dbPool,
    nowProvider: () => new Date('2026-05-15T12:00:00.000Z')
  });

  const evt903After = state.events.get('dreamhost_purchase_confirmed:op:903');
  assert.equal(evt903After.purchase_verified_at, '2026-05-02 11:00:00');
  assert.equal(evt903After.reported_purchase_date, '2026-05-01');
  assert.equal(evt903After.occurred_at, '2026-05-01 00:00:00');
  const meta903After = JSON.parse(evt903After.metadata_json);
  assert.equal(meta903After.purchaseVerifiedAt, '2026-05-02T11:00:00.000Z');
  assert.equal(meta903After.purchaseTimePrecision, 'date_only');
});


