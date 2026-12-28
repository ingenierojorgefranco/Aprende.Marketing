import test from 'node:test';
import assert from 'node:assert/strict';

import pool from '../db.js';
import {
  createDreamhostOperation,
  updateDreamhostOperation
} from '../commercialTrackingService.js';
import {
  ATTRIBUTION_MATCH_METHODS,
  ATTRIBUTION_CONFIDENCE_LEVELS,
  PRO_LINKAGE_TYPES,
  getHostingAttributionWindowDays,
  resolveDreamhostHostingAttribution,
  syncDreamhostOperationAnalyticsEvents,
  syncAdminManualProActivationHostingEvent,
  reconcileHostingCommercialEvents
} from '../hostingCommercialAttributionService.js';

/**
 * Simulador transaccional en memoria con restricción UNIQUE real en `event_uid`
 * para validar exhaustivamente los 10 escenarios de la Fase 2.
 */
const createPhase2MockDb = (seed = {}) => {
  const state = {
    userAttribution: new Map(), // userId -> row
    referralCodes: [], // { user_id, referral_code, is_active, retired_at }
    commercialProfiles: new Map(), // userId -> { user_id, dreamhost_referral_code }
    sessions: new Map(), // visit_session_id -> row
    events: new Map(), // event_uid -> row
    operations: new Map(), // id -> row
    subscriptions: new Map(), // id -> row
    failEventsWrite: false
  };

  for (const row of seed.userAttribution || []) {
    state.userAttribution.set(Number(row.user_id), { ...row });
  }
  for (const row of seed.referralCodes || []) {
    state.referralCodes.push({ ...row });
  }
  for (const row of seed.commercialProfiles || []) {
    state.commercialProfiles.set(Number(row.user_id), { ...row });
  }
  for (const row of seed.sessions || []) {
    state.sessions.set(row.visit_session_id, { ...row });
  }
  for (const row of seed.events || []) {
    state.events.set(row.event_uid, { ...row });
  }
  for (const row of seed.operations || []) {
    state.operations.set(Number(row.id), { ...row });
  }
  for (const row of seed.subscriptions || []) {
    state.subscriptions.set(Number(row.id), { ...row });
  }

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

    if (/SELECT acquisition_channel, first_touch_channel.*FROM user_attribution WHERE user_id = \?/i.test(clean)) {
      const row = state.userAttribution.get(Number(params[0]));
      return [row ? [row] : []];
    }

    if (/SELECT referral_code, is_active FROM user_dreamhost_referral_codes WHERE user_id = \?/i.test(clean)) {
      const uid = Number(params[0]);
      return [state.referralCodes.filter((r) => Number(r.user_id) === uid)];
    }

    if (/SELECT dreamhost_referral_code FROM user_commercial_profiles WHERE user_id = \?/i.test(clean)) {
      const row = state.commercialProfiles.get(Number(params[0]));
      return [row ? [row] : []];
    }

    if (/SELECT visit_session_id, user_id, referral_code.*FROM hosting_visit_sessions/i.test(clean)) {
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

    if (/SELECT event_uid, visit_session_id, referral_code, occurred_at FROM hosting_commercial_events/i.test(clean)) {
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

    if (/SELECT id, user_id, plan_slug, status, start_date, created_at FROM user_subscriptions/i.test(clean)) {
      const subId = Number(params[0]);
      const uid = Number(params[1]);
      const sub = state.subscriptions.get(subId);
      return [sub && Number(sub.user_id) === uid ? [{ ...sub }] : []];
    }

    if (/SELECT event_uid, dreamhost_operation_id FROM hosting_commercial_events WHERE user_id = \?/i.test(clean)) {
      const uid = Number(params[0]);
      for (const e of state.events.values()) {
        if (
          Number(e.user_id) === uid &&
          e.event_name === 'hosting_pro_activated' &&
          e.event_source === 'backend' &&
          e.event_status === 'active' &&
          e.dreamhost_operation_id !== null &&
          e.dreamhost_operation_id !== undefined
        ) {
          return [[{ event_uid: e.event_uid, dreamhost_operation_id: e.dreamhost_operation_id }]];
        }
      }
      return [[]];
    }

    if (/SELECT id, referral_code, reported_purchase_date, purchase_verification_status.*FROM dreamhost_operations WHERE user_id = \?/i.test(clean)) {
      const uid = Number(params[0]);
      const windowStart = parseSqlDate(params[1]);
      const windowEnd = parseSqlDate(params[2]);
      const matched = [];
      for (const op of state.operations.values()) {
        if (Number(op.user_id) !== uid) continue;
        if (op.purchase_verification_status === 'rejected') continue;
        if (op.commission_status === 'cancelled') continue;
        const refDate = parseSqlDate(op.reported_purchase_date || op.created_at);
        if (refDate >= windowStart && refDate <= windowEnd) {
          matched.push({ ...op });
        }
      }
      matched.sort((a, b) => parseSqlDate(b.created_at) - parseSqlDate(a.created_at));
      return [matched.slice(0, 1)];
    }

    if (/SELECT id, user_id, referral_code, reported_purchase_date, estimated_commission.*FROM dreamhost_operations/i.test(clean)) {
      let idx = 0;
      let fromDate = null;
      let toDate = null;
      if (/COALESCE\(reported_purchase_date, DATE\(created_at\)\) >= \?/i.test(clean)) {
        fromDate = params[idx++];
      }
      if (/COALESCE\(reported_purchase_date, DATE\(created_at\)\) <= \?/i.test(clean)) {
        toDate = params[idx++];
      }
      const limit = Number(params[idx]);
      const list = Array.from(state.operations.values())
        .filter((op) => {
          const d = (op.reported_purchase_date || String(op.created_at || '').slice(0, 10)).slice(0, 10);
          if (fromDate && d < fromDate) return false;
          if (toDate && d > toDate) return false;
          return true;
        })
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(0, limit);
      return [list];
    }

    if (/SELECT event_uid, event_name, event_status, dreamhost_operation_id FROM hosting_commercial_events WHERE event_source = 'backend' AND dreamhost_operation_id IN/i.test(clean)) {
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

    if (/INSERT INTO hosting_commercial_events/i.test(clean)) {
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

    if (/SELECT event_uid, event_status, metadata_json FROM hosting_commercial_events WHERE event_uid = \?/i.test(clean)) {
      const row = state.events.get(params[0]);
      return [row && row.event_source === 'backend' ? [{ ...row }] : []];
    }

    if (/UPDATE hosting_commercial_events SET event_status = 'active', status_updated_at = \?, metadata_json = \? WHERE event_uid = \?/i.test(clean)) {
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

    if (/UPDATE hosting_commercial_events SET metadata_json = \? WHERE event_uid = \? AND event_source = 'backend' AND event_status = 'active'/i.test(clean)) {
      const [metaStr, uid] = params;
      const row = state.events.get(uid);
      if (row && row.event_source === 'backend' && row.event_status === 'active') {
        row.metadata_json = metaStr;
        return [{ affectedRows: 1 }];
      }
      return [{ affectedRows: 0 }];
    }

    if (/UPDATE hosting_commercial_events SET event_status = 'reverted', status_updated_at = \?, metadata_json = \? WHERE event_uid = \?/i.test(clean)) {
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
  // Solo existe el evento frontend de clic saliente; jamás se promovió a compra
  assert.equal(state.events.size, 1);
});

test('Escenario 2 y 3: Compra verificada emite exactamente 1 evento preservando moneda/fechas y separando canal de adquisición vs canal de visita; ediciones posteriores NO duplican', async () => {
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
    referralCodes: [
      { user_id: 50, referral_code: 'amref_112233445566', is_active: 1, retired_at: null }
    ],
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
  assert.equal(evt.occurred_at, '2026-06-09 12:00:00');
  assert.equal(evt.purchase_verified_at, '2026-06-10 15:00:00');
  assert.equal(evt.experiment_key, 'hero_copy_test');
  assert.equal(evt.variant_key, 'variant_b');

  const meta1 = JSON.parse(evt.metadata_json);
  assert.equal(meta1.currency, 'EUR');
  assert.equal(meta1.userAcquisitionChannel, 'youtube_organic');
  assert.equal(meta1.hostingVisitChannel, 'facebook_ads');
  assert.equal(meta1.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE);
  assert.equal(meta1.attributionConfidence, ATTRIBUTION_CONFIDENCE_LEVELS.HIGH);
  assert.equal(meta1.commissionApproved, false);
  assert.equal(meta1.commissionPaid, false);

  // Edición posterior: comisión pasa a approved y luego a paid -> NO crea duplicados ni altera fechas originales
  const opApproved = {
    ...opVerified,
    commission_status: 'approved',
    actual_commission: 92.4,
    approved_at: '2026-06-20 10:00:00',
    updated_at: '2026-06-20 10:00:00'
  };
  const r2 = await syncDreamhostOperationAnalyticsEvents(opApproved, {
    previousOperation: opVerified,
    dbPool,
    nowProvider: () => new Date('2026-06-20T10:05:00.000Z')
  });
  assert.equal(r2.purchaseEvent.deduplicated, true);
  assert.equal(r2.purchaseEvent.action, 'updated_metadata_no_duplicate');

  const opPaid = {
    ...opApproved,
    commission_status: 'paid',
    paid_at: '2026-07-05 18:30:00',
    updated_at: '2026-07-05 18:30:00'
  };
  const r3 = await syncDreamhostOperationAnalyticsEvents(opPaid, {
    previousOperation: opApproved,
    dbPool,
    nowProvider: () => new Date('2026-07-05T18:35:00.000Z')
  });
  assert.equal(r3.purchaseEvent.deduplicated, true);

  // Sigue habiendo exactamente 1 evento backend dreamhost_purchase_confirmed para operación 202
  const backendPurchaseEvents = Array.from(state.events.values()).filter(
    (e) => e.event_name === 'dreamhost_purchase_confirmed' && Number(e.dreamhost_operation_id) === 202
  );
  assert.equal(backendPurchaseEvents.length, 1);
  assert.equal(backendPurchaseEvents[0].occurred_at, '2026-06-09 12:00:00');
  assert.equal(backendPurchaseEvents[0].purchase_verified_at, '2026-06-10 15:00:00');
  const meta3 = JSON.parse(backendPurchaseEvents[0].metadata_json);
  assert.equal(meta3.commissionStatus, 'paid');
  assert.equal(meta3.commissionPaid, true);
  assert.equal(meta3.actualCommission, 92.4);
  assert.equal(meta3.currency, 'EUR');
  assert.equal(meta3.purchaseVerifiedAt, '2026-06-10T15:00:00.000Z');
});

test('Escenario 4: Operación rechazada, revertida o cancelada marca event_status = reverted sin borrar historial y reactiva sin duplicar', async () => {
  const { dbPool, state } = createPhase2MockDb();

  // Caso A: Rechazada sin haber sido verificada nunca -> NO crea evento
  const neverVerifiedRejected = {
    id: 301,
    user_id: 60,
    referral_code: 'amref_aaaaaaaaaaaa',
    reported_purchase_date: '2026-06-01',
    currency: 'USD',
    purchase_verification_status: 'rejected',
    commission_status: 'cancelled',
    pro_activation_linked: 0
  };
  const rNever = await syncDreamhostOperationAnalyticsEvents(neverVerifiedRejected, { dbPool });
  assert.equal(rNever.purchaseEvent.action, 'not_emitted_unverified_or_rejected');
  assert.equal(state.events.has('dreamhost_purchase_confirmed:op:301'), false);

  // Caso B: Verificada y luego revertida por cancelación -> marca reverted conservando fila
  const verifiedOp = {
    id: 302,
    user_id: 60,
    referral_code: 'amref_aaaaaaaaaaaa',
    reported_purchase_date: '2026-06-02',
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'approved',
    approved_at: '2026-06-03 10:00:00',
    pro_activation_linked: 0
  };
  await syncDreamhostOperationAnalyticsEvents(verifiedOp, { dbPool });
  assert.equal(state.events.get('dreamhost_purchase_confirmed:op:302').event_status, 'active');

  const cancelledOp = {
    ...verifiedOp,
    purchase_verification_status: 'rejected',
    commission_status: 'cancelled'
  };
  const rRev = await syncDreamhostOperationAnalyticsEvents(cancelledOp, {
    previousOperation: verifiedOp,
    dbPool,
    nowProvider: () => new Date('2026-06-15T09:00:00.000Z')
  });
  assert.equal(rRev.purchaseEvent.action, 'reverted');
  const revertedRow = state.events.get('dreamhost_purchase_confirmed:op:302');
  assert.equal(revertedRow.event_status, 'reverted');
  assert.equal(revertedRow.status_updated_at, '2026-06-15 09:00:00');
  assert.equal(JSON.parse(revertedRow.metadata_json).isValidConversion, false);

  // Caso C: Re-verificación posterior reactiva el mismo registro sin crear duplicado
  const rReact = await syncDreamhostOperationAnalyticsEvents(verifiedOp, {
    previousOperation: cancelledOp,
    dbPool,
    nowProvider: () => new Date('2026-06-16T11:00:00.000Z')
  });
  assert.equal(rReact.purchaseEvent.action, 'reactivated');
  assert.equal(state.events.get('dreamhost_purchase_confirmed:op:302').event_status, 'active');
  assert.equal(state.events.size, 1);
});

test('Escenario 5: Código opaco DreamHost rotado (histórico inactivo) atribuye correctamente y marca usedHistoricalReferralCode = true', async () => {
  const { dbPool } = createPhase2MockDb({
    referralCodes: [
      { user_id: 77, referral_code: 'amref_000011112222', is_active: 0, retired_at: '2026-06-11 00:00:00' },
      { user_id: 77, referral_code: 'amref_999988887777', is_active: 1, retired_at: null }
    ],
    commercialProfiles: [{ user_id: 77, dreamhost_referral_code: 'amref_999988887777' }],
    sessions: [
      {
        visit_session_id: '33333333-3333-4333-8333-333333333333',
        user_id: 77,
        referral_code: 'amref_000011112222',
        channel_code: 'direct',
        landing_version: 'v2_pro_offer',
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

  assert.equal(attr.visitSessionId, '33333333-3333-4333-8333-333333333333');
  assert.equal(attr.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.DIRECT_OUTBOUND_CLICK_REFERRAL_CODE);
  assert.equal(attr.attributionConfidence, ATTRIBUTION_CONFIDENCE_LEVELS.HIGH);
  assert.equal(attr.usedHistoricalReferralCode, true);
});

test('Escenario 6: Compra sin sesión previa en /hosting (o fuera de ventana) NO inventa atribución y queda con visit_session_id = null', async () => {
  const { dbPool, state } = createPhase2MockDb({
    userAttribution: [{ user_id: 88, acquisition_channel: 'instagram_organic' }],
    sessions: [
      // Sesión antigua fuera de ventana de 14 días
      {
        visit_session_id: '44444444-4444-4444-8444-444444444444',
        user_id: 88,
        referral_code: 'amref_1234567890ab',
        channel_code: 'youtube_ads',
        first_event_at: '2026-04-01 10:00:00',
        last_event_at: '2026-04-01 10:15:00'
      },
      // Sesión POSTERIOR a la compra (no puede atribuirse)
      {
        visit_session_id: '55555555-5555-4555-8555-555555555555',
        user_id: 88,
        referral_code: 'amref_1234567890ab',
        channel_code: 'direct',
        first_event_at: '2026-06-18 10:00:00',
        last_event_at: '2026-06-18 10:15:00'
      }
    ]
  });

  assert.equal(getHostingAttributionWindowDays({ HOSTING_ATTRIBUTION_WINDOW_DAYS: '14' }), 14);
  assert.equal(getHostingAttributionWindowDays({ HOSTING_ATTRIBUTION_WINDOW_DAYS: '9999' }), 30);

  const op = {
    id: 401,
    user_id: 88,
    referral_code: 'amref_1234567890ab',
    reported_purchase_date: '2026-06-10',
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'approved',
    approved_at: '2026-06-12 09:00:00',
    pro_activation_linked: 0
  };

  const res = await syncDreamhostOperationAnalyticsEvents(op, {
    dbPool,
    env: { HOSTING_ATTRIBUTION_WINDOW_DAYS: '14' }
  });

  assert.equal(res.purchaseEvent.action, 'created');
  assert.equal(res.purchaseEvent.visitSessionId, null);
  assert.equal(res.purchaseEvent.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.UNATTRIBUTED_TO_HOSTING);
  assert.equal(res.purchaseEvent.attributionConfidence, ATTRIBUTION_CONFIDENCE_LEVELS.NONE);

  const row = state.events.get('dreamhost_purchase_confirmed:op:401');
  assert.equal(row.visit_session_id, null);
  const meta = JSON.parse(row.metadata_json);
  assert.equal(meta.userAcquisitionChannel, 'instagram_organic');
  assert.equal(meta.hostingVisitChannel, null);
});

test('Escenario 7: Diferencia atribución por clic saliente directo (high) vs visita previa a /hosting sin clic saliente (medium)', async () => {
  const { dbPool } = createPhase2MockDb({
    sessions: [
      {
        visit_session_id: '66666666-6666-4666-8666-666666666666',
        user_id: 91,
        referral_code: 'amref_fedcba987654',
        channel_code: 'youtube_organic',
        landing_version: 'v2_pro_offer',
        first_event_at: '2026-06-08 12:00:00',
        last_event_at: '2026-06-08 12:15:00'
      }
    ]
  });

  // Sin evento hosting_outbound_click -> prior_hosting_visit_only (medium)
  const visitOnly = await resolveDreamhostHostingAttribution({
    userId: 91,
    referralCode: 'amref_fedcba987654',
    reportedPurchaseDate: '2026-06-10',
    dbPool
  });
  assert.equal(visitOnly.visitSessionId, '66666666-6666-4666-8666-666666666666');
  assert.equal(visitOnly.attributionMatchMethod, ATTRIBUTION_MATCH_METHODS.PRIOR_HOSTING_VISIT_ONLY);
  assert.equal(visitOnly.attributionConfidence, ATTRIBUTION_CONFIDENCE_LEVELS.MEDIUM);
});

test('Escenario 8: Activación PRO explícita, activación manual no relacionada (sin evento) y activación inferida en ventana (isVerifiedLandingConversion: false)', async () => {
  const { dbPool, state } = createPhase2MockDb({
    subscriptions: [
      { id: 901, user_id: 100, plan_slug: 'pro-anual', status: 'active', start_date: '2026-06-11 10:00:00' }
    ],
    sessions: [
      {
        visit_session_id: '77777777-7777-4777-8777-777777777777',
        user_id: 100,
        referral_code: 'amref_111122223333',
        channel_code: 'youtube_ads',
        landing_version: 'v2_pro_offer',
        first_event_at: '2026-06-09 08:00:00',
        last_event_at: '2026-06-09 08:20:00'
      },
      {
        visit_session_id: '88888888-8888-4888-8888-888888888888',
        user_id: 102,
        referral_code: 'amref_444455556666',
        channel_code: 'facebook_ads',
        landing_version: 'v2_pro_offer',
        first_event_at: '2026-06-10 08:00:00',
        last_event_at: '2026-06-10 08:15:00'
      }
    ],
    events: [
      {
        event_uid: 'evt-out-100',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: '77777777-7777-4777-8777-777777777777',
        user_id: 100,
        referral_code: 'amref_111122223333',
        occurred_at: '2026-06-09 08:19:00'
      },
      {
        event_uid: 'evt-out-102',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        visit_session_id: '88888888-8888-4888-8888-888888888888',
        user_id: 102,
        referral_code: 'amref_444455556666',
        occurred_at: '2026-06-10 08:14:00'
      }
    ]
  });

  // A) Activación PRO explícitamente vinculada a operación DreamHost verificada
  const opExplicit = {
    id: 501,
    user_id: 100,
    referral_code: 'amref_111122223333',
    reported_purchase_date: '2026-06-10',
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'approved',
    approved_at: '2026-06-11 09:00:00',
    pro_activation_linked: 1,
    pro_subscription_id: 901
  };
  const rExp = await syncDreamhostOperationAnalyticsEvents(opExplicit, { dbPool });
  assert.equal(rExp.proActivationEvent.action, 'created');
  assert.equal(rExp.proActivationEvent.linkageType, PRO_LINKAGE_TYPES.EXPLICIT_OPERATION_LINK);
  assert.equal(rExp.proActivationEvent.isVerifiedLandingConversion, true);

  const proRow = state.events.get('hosting_pro_activated:op:501');
  assert.equal(proRow.pro_activated_at, '2026-06-11 10:00:00');
  assert.equal(JSON.parse(proRow.metadata_json).linkageConfidence, 'explicit');

  // Si luego admin dispara asignación manual para usuario 100 -> NO duplica
  const rDupAdmin = await syncAdminManualProActivationHostingEvent({
    userId: 100,
    planSlug: 'pro-anual',
    proSubscriptionId: 901,
    activatedAt: new Date('2026-06-11T10:00:00.000Z'),
    dbPool
  });
  assert.equal(rDupAdmin.recorded, false);
  assert.equal(rDupAdmin.reason, 'already_linked_to_dreamhost_operation');

  // B) Activación PRO manual NO relacionada (usuario 101 sin /hosting ni DreamHost) -> NO emite evento
  const rUnrelated = await syncAdminManualProActivationHostingEvent({
    userId: 101,
    planSlug: 'pro-anual',
    proSubscriptionId: 902,
    activatedAt: new Date('2026-06-12T10:00:00.000Z'),
    dbPool
  });
  assert.equal(rUnrelated.recorded, false);
  assert.equal(rUnrelated.linkageType, PRO_LINKAGE_TYPES.UNRELATED);
  assert.equal(rUnrelated.reason, 'unrelated_pro_activation');
  assert.equal(state.events.has('hosting_pro_activated:sub:902'), false);

  // C) Activación PRO manual por admin con clic saliente reciente en /hosting (usuario 102) -> inferida, NO verificada
  const rInferred = await syncAdminManualProActivationHostingEvent({
    userId: 102,
    planSlug: 'pro-anual',
    proSubscriptionId: 903,
    activatedAt: new Date('2026-06-12T10:00:00.000Z'),
    dbPool
  });
  assert.equal(rInferred.recorded, true);
  assert.equal(rInferred.linkageType, PRO_LINKAGE_TYPES.INFERRED_ADMIN_WINDOW);
  assert.equal(rInferred.isVerifiedLandingConversion, false);
  const infMeta = JSON.parse(state.events.get('hosting_pro_activated:sub:903').metadata_json);
  assert.equal(infMeta.linkageConfidence, 'inferred');
  assert.equal(infMeta.isVerifiedLandingConversion, false);
});

test('Escenario 9: Conciliación idempotente (dryRun, backfill preservando fechas históricas sin inflar periodo actual, re-ejecución con 0 duplicados)', async () => {
  const { dbPool, state } = createPhase2MockDb({
    subscriptions: [
      { id: 950, user_id: 200, plan_slug: 'pro-anual', status: 'active', start_date: '2026-03-14 09:00:00' }
    ],
    operations: [
      {
        id: 601,
        user_id: 200,
        referral_code: 'amref_a1b2c3d4e5f6',
        reported_purchase_date: '2026-03-10',
        estimated_commission: 95,
        actual_commission: 95,
        currency: 'USD',
        purchase_verification_status: 'verified',
        commission_status: 'paid',
        approved_at: '2026-03-12 10:00:00',
        paid_at: '2026-04-01 12:00:00',
        pro_activation_linked: 1,
        pro_subscription_id: 950,
        created_at: '2026-03-11 08:00:00',
        updated_at: '2026-04-01 12:00:00'
      },
      {
        id: 602,
        user_id: 201,
        referral_code: 'amref_f6e5d4c3b2a1',
        reported_purchase_date: '2026-03-15',
        currency: 'USD',
        purchase_verification_status: 'unverified',
        commission_status: 'pending',
        pro_activation_linked: 0,
        created_at: '2026-03-15 08:00:00',
        updated_at: '2026-03-15 08:00:00'
      }
    ]
  });

  const reconciliationClock = () => new Date('2026-06-25T16:00:00.000Z');

  // 1. Dry-run: detecta operación 601, ignora 602 (unverified), 0 escrituras, 0 PII
  const dry = await reconcileHostingCommercialEvents({
    dryRun: true,
    dbPool,
    nowProvider: reconciliationClock
  });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.scannedOperations, 2);
  assert.equal(dry.pendingOperationsCount, 1);
  assert.deepEqual(dry.pendingOperationIds, [601]);
  assert.deepEqual(dry.plannedActions.purchaseConfirmedToCreate, [601]);
  assert.deepEqual(dry.plannedActions.proActivatedToCreate, [601]);
  assert.equal(dry.applied, null);
  assert.equal(state.events.size, 0);
  // Verificar salida sin PII
  assert.equal(/@/.test(JSON.stringify(dry)), false);

  // 2. Ejecución real: crea eventos históricos preservando fechas de marzo (NO junio!)
  const appliedRun = await reconcileHostingCommercialEvents({
    dryRun: false,
    dbPool,
    nowProvider: reconciliationClock
  });
  assert.equal(appliedRun.applied.purchaseEventsCreated, 1);
  assert.equal(appliedRun.applied.proEventsCreated, 1);
  assert.equal(appliedRun.applied.errors.length, 0);

  const histPurchase = state.events.get('dreamhost_purchase_confirmed:op:601');
  assert.equal(histPurchase.reported_purchase_date, '2026-03-10');
  assert.equal(histPurchase.occurred_at, '2026-03-10 12:00:00');
  assert.equal(histPurchase.purchase_verified_at, '2026-03-12 10:00:00');
  assert.equal(JSON.parse(histPurchase.metadata_json).backfilledByReconciliation, true);

  const histPro = state.events.get('hosting_pro_activated:op:601');
  assert.equal(histPro.pro_activated_at, '2026-03-14 09:00:00');
  assert.equal(histPro.occurred_at, '2026-03-14 09:00:00');

  // 3. Re-ejecución repetida: 0 pendientes, 0 duplicados
  const secondRun = await reconcileHostingCommercialEvents({
    dryRun: false,
    dbPool,
    nowProvider: reconciliationClock
  });
  assert.equal(secondRun.pendingOperationsCount, 0);
  assert.equal(secondRun.applied.purchaseEventsCreated, 0);
  assert.equal(secondRun.applied.proEventsCreated, 0);
  assert.equal(state.events.size, 2);
});

test('Escenario 10: Aislamiento de fallos — un error en la analítica /hosting JAMÁS rompe createDreamhostOperation ni updateDreamhostOperation', async () => {
  const originalQuery = pool.query;
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));

  const storedOps = new Map();
  let nextOpId = 700;

  pool.query = async (sql, params = []) => {
    const clean = sql.replace(/\s+/g, ' ').trim();

    // Simular fallo catastrófico exclusivamente en tablas analíticas de Fase 2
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
    if (/SELECT .*FROM user_attribution WHERE user_id = \?/i.test(clean)) {
      return [[]];
    }
    if (/SELECT \* FROM user_commercial_activity WHERE user_id = \?/i.test(clean)) {
      return [[]];
    }
    if (/SELECT \* FROM user_subscriptions WHERE user_id = \?/i.test(clean)) {
      return [[]];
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
        created_by_admin_id: params[15],
        updated_by_admin_id: params[16],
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
      const id = Number(params[15]);
      const row = storedOps.get(id);
      if (row) {
        row.purchase_verification_status = params[6];
        row.commission_status = params[7];
        row.approved_at = params[8];
        row.paid_at = params[9];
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
    assert.ok(created.operation);
    assert.equal(created.operation.id, 701);
    assert.equal(created.operation.purchaseVerificationStatus, 'verified');
    assert.ok(created.tracking);

    const updated = await updateDreamhostOperation(
      300,
      701,
      {
        commissionStatus: 'approved',
        actualCommission: 97.5
      },
      1
    );
    assert.ok(updated.operation);
    assert.equal(updated.operation.commissionStatus, 'approved');
    assert.ok(warnings.some((w) => w.includes('ER_ANALYTICS_OUTAGE')));
    // Ningún warning debe contener correos ni PII
    assert.equal(warnings.some((w) => w.includes('test@example.com')), false);
  } finally {
    pool.query = originalQuery;
    console.warn = originalWarn;
  }
});
