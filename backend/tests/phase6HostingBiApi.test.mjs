import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { createBiRouter } from '../routes/biRoutes.js';
import { resetBiRateLimitStore } from '../biAuthMiddleware.js';
import {
  getBiHostingFunnel,
  getBiHostingEngagement,
  getBiHostingAttribution,
  parseHostingBiFilters,
  safeRatePct
} from '../biHostingService.js';

const VALID_BI_TOKEN = 'bi_hosting_phase4_super_secret_token_2026_abcdefghijklmnopqrstuvwxyz';

/**
 * Harness determinista que simula tablas reales (`hosting_visit_sessions`,
 * `hosting_commercial_events`, `dreamhost_operations`, `user_attribution`) y ejecuta
 * consultas SQL parametrizadas sin requerir un servidor MySQL externo.
 */
const createHostingBiMockPool = ({
  sessions = [],
  frontendEvents = [],
  backendEvents = [],
  dreamhostOperations = [],
  userAttribution = [],
  missingTables = false
} = {}) => {
  const executedQueries = [];

  const opsById = new Map(dreamhostOperations.map((op) => [op.id, op]));
  const attrByUserId = new Map(userAttribution.map((ua) => [ua.user_id, ua]));
  const sessionsById = new Map(sessions.map((s) => [s.visit_session_id, s]));

  const applySessionWhere = (rows, sql, params) => {
    let idx = 0;
    const predicates = [];

    if (sql.includes('s.consent_analytics = 1')) {
      predicates.push((s) => Number(s.consent_analytics) === 1 && !s.consent_revoked_at);
    } else if (sql.includes('s.consent_analytics = 0 OR s.consent_revoked_at IS NOT NULL')) {
      predicates.push((s) => Number(s.consent_analytics) === 0 || Boolean(s.consent_revoked_at));
    }

    if (sql.includes('s.first_event_at >= ?')) {
      const fromSql = params[idx++];
      predicates.push((s) => String(s.first_event_at) >= fromSql);
    }
    if (sql.includes('s.first_event_at <= ?')) {
      const toSql = params[idx++];
      predicates.push((s) => String(s.first_event_at) <= toSql);
    }
    if (sql.includes('s.channel_code = ?')) {
      const ch = params[idx++];
      predicates.push((s) => String(s.channel_code || '') === ch);
    }
    if (sql.includes('LOWER(s.utm_campaign) = LOWER(?)')) {
      const c1 = String(params[idx++]).toLowerCase();
      const c2 = String(params[idx++]).toLowerCase();
      predicates.push(
        (s) =>
          String(s.utm_campaign || '').toLowerCase() === c1 ||
          String(s.campaign_id || '').toLowerCase() === c2
      );
    }
    if (sql.includes('s.device_type = ?')) {
      const dev = params[idx++];
      predicates.push((s) => String(s.device_type || '') === dev);
    }
    if (sql.includes('s.landing_version = ?')) {
      const lv = params[idx++];
      predicates.push((s) => String(s.landing_version || '') === lv);
    }
    if (sql.includes('s.page_path = ?')) {
      const pp = params[idx++];
      predicates.push((s) => String(s.page_path || '') === pp);
    }
    if (sql.includes('s.entry_source = ?')) {
      const es = params[idx++];
      predicates.push((s) => String(s.entry_source || '') === es);
    }

    return rows.filter((s) => predicates.every((fn) => fn(s)));
  };

  return {
    executedQueries,
    async query(sql, params = []) {
      executedQueries.push({ sql, params });

      if (missingTables) {
        const err = new Error("Table 'hosting_visit_sessions' doesn't exist");
        err.code = 'ER_NO_SUCH_TABLE';
        err.errno = 1146;
        throw err;
      }

      // Garantía de seguridad: solo SELECT permitido
      assert.match(sql.trim(), /^SELECT\b/i, 'Solo se permiten consultas SELECT de solo lectura');

      if (sql.includes('SELECT COUNT(*) AS total FROM hosting_visit_sessions')) {
        const matched = applySessionWhere(sessions, sql, params);
        return [[{ total: matched.length }]];
      }

      if (sql.includes('FROM hosting_visit_sessions s') && !sql.includes('FROM hosting_commercial_events e')) {
        const matched = applySessionWhere(sessions, sql, params).map((s) => {
          const ua = s.user_id ? attrByUserId.get(s.user_id) : null;
          return {
            ...s,
            user_acquisition_channel: ua?.acquisition_channel ?? null,
            user_attribution_consent_status: ua?.consent_status ?? null
          };
        });
        return [matched];
      }

      if (sql.includes("e.event_source = 'frontend'")) {
        const matchedSessions = new Set(applySessionWhere(sessions, sql, params).map((s) => s.visit_session_id));
        const matchedEvents = frontendEvents.filter(
          (e) =>
            e.event_source === 'frontend' &&
            (e.event_status || 'active') === 'active' &&
            matchedSessions.has(e.visit_session_id)
        );
        return [matchedEvents];
      }

      if (sql.includes("e.event_source = 'backend'")) {
        const matchedBackend = backendEvents
          .filter((e) => e.event_source === 'backend' && (e.event_status || 'active') === 'active')
          .map((e) => {
            const s = e.visit_session_id ? sessionsById.get(e.visit_session_id) : null;
            const dh = e.dreamhost_operation_id ? opsById.get(e.dreamhost_operation_id) : null;
            const ua = e.user_id ? attrByUserId.get(e.user_id) : null;
            return {
              ...e,
              session_first_event_at: s?.first_event_at ?? null,
              session_page_path: s?.page_path ?? null,
              session_entry_source: s?.entry_source ?? null,
              session_landing_version: s?.landing_version ?? null,
              session_channel_code: s?.channel_code ?? null,
              session_utm_campaign: s?.utm_campaign ?? null,
              session_campaign_id: s?.campaign_id ?? null,
              session_device_type: s?.device_type ?? null,
              session_is_authenticated_entry: s?.is_authenticated_entry ?? null,
              session_consent_analytics: s?.consent_analytics ?? null,
              session_consent_revoked_at: s?.consent_revoked_at ?? null,
              dh_reported_purchase_date: dh?.reported_purchase_date ?? null,
              dh_verification_status: dh?.purchase_verification_status ?? null,
              dh_commission_status: dh?.commission_status ?? null,
              dh_estimated_commission: dh?.estimated_commission ?? null,
              dh_actual_commission: dh?.actual_commission ?? null,
              dh_currency: dh?.currency ?? null,
              user_acquisition_channel: ua?.acquisition_channel ?? null,
              user_attribution_consent_status: ua?.consent_status ?? null
            };
          });
        return [matchedBackend];
      }

      return [[]];
    }
  };
};

const createSampleDataset = () => {
  const sessions = [
    // S1: Desktop, autenticado al entrar, origen interno upgrade_modal, vio vídeo completo, clic DreamHost, compra verificada PAID USD
    {
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      session_proof_hash: 'secret_hash_should_never_leak_1',
      visitor_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      user_id: 101,
      referral_code: 'am_secret_ref_101',
      page_path: '/hosting',
      entry_source: 'upgrade_modal',
      landing_version: 'v2_pro_offer',
      channel_code: 'direct',
      utm_campaign: null,
      campaign_id: null,
      device_type: 'desktop',
      viewport_bucket: 'xl',
      consent_analytics: 1,
      consent_marketing: 1,
      consent_revoked_at: null,
      is_authenticated_entry: 1,
      video_started: 1,
      max_video_progress_pct: 100,
      effective_video_watch_sec: 172,
      video_completed: 1,
      max_section_depth: 9,
      cta_clicks_count: 1,
      whatsapp_clicks_count: 1,
      faq_opens_count: 2,
      outbound_clicks_count: 2,
      first_event_at: '2026-05-01 10:00:00',
      stitched_at: null
    },
    // S2: Mobile, anónimo -> stitched a user 102, Facebook Ads / campaña pro_may, SIN ver vídeo, clic directo DreamHost (embudo no lineal), compra verificada APPROVED EUR
    {
      visit_session_id: '22222222-2222-4222-8222-222222222222',
      session_proof_hash: 'secret_hash_should_never_leak_2',
      visitor_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      user_id: 102,
      referral_code: 'am_secret_ref_102',
      page_path: '/oferta',
      entry_source: 'external',
      landing_version: 'v2_pro_offer',
      channel_code: 'facebook_ads',
      utm_campaign: 'pro_may_2026',
      campaign_id: 'cmp_fb_500',
      device_type: 'mobile',
      viewport_bucket: 'xs',
      consent_analytics: 1,
      consent_marketing: 1,
      consent_revoked_at: null,
      is_authenticated_entry: 0,
      video_started: 0,
      max_video_progress_pct: 0,
      effective_video_watch_sec: 0,
      video_completed: 0,
      max_section_depth: 4,
      cta_clicks_count: 1,
      whatsapp_clicks_count: 1,
      faq_opens_count: 1,
      outbound_clicks_count: 1,
      first_event_at: '2026-05-02 15:00:00',
      stitched_at: '2026-05-02 15:05:00'
    },
    // S3: Mobile, anónimo sin compra, mismo visitor_id que S2 (visita repetida), abrió vídeo guía de compra en modal al 50%
    {
      visit_session_id: '33333333-3333-4333-8333-333333333333',
      session_proof_hash: 'secret_hash_should_never_leak_3',
      visitor_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      user_id: null,
      referral_code: null,
      page_path: '/hosting',
      entry_source: 'direct',
      landing_version: 'v2_pro_offer',
      channel_code: 'direct',
      utm_campaign: null,
      campaign_id: null,
      device_type: 'mobile',
      viewport_bucket: 'xs',
      consent_analytics: 1,
      consent_marketing: 0,
      consent_revoked_at: null,
      is_authenticated_entry: 0,
      video_started: 1,
      max_video_progress_pct: 50,
      effective_video_watch_sec: 105,
      video_completed: 0,
      max_section_depth: 6,
      cta_clicks_count: 1,
      whatsapp_clicks_count: 0,
      faq_opens_count: 0,
      outbound_clicks_count: 0,
      first_event_at: '2026-05-03 18:00:00',
      stitched_at: null
    },
    // S4: Sesión con consentimiento REVOCADO -> debe quedar excluida de sesiones y contada en excludedRevokedSessionsCount
    {
      visit_session_id: '44444444-4444-4444-8444-444444444444',
      session_proof_hash: 'secret_hash_should_never_leak_4',
      visitor_id: null,
      user_id: null,
      referral_code: null,
      page_path: '/hosting',
      entry_source: 'external',
      landing_version: 'v2_pro_offer',
      channel_code: 'unknown',
      utm_campaign: null,
      campaign_id: null,
      device_type: 'desktop',
      viewport_bucket: 'lg',
      consent_analytics: 0,
      consent_marketing: 0,
      consent_revoked_at: '2026-05-04 09:00:00',
      is_authenticated_entry: 0,
      video_started: 0,
      max_video_progress_pct: 0,
      effective_video_watch_sec: 0,
      video_completed: 0,
      max_section_depth: 0,
      cta_clicks_count: 0,
      whatsapp_clicks_count: 0,
      faq_opens_count: 0,
      outbound_clicks_count: 0,
      first_event_at: '2026-05-03 12:00:00',
      stitched_at: null
    }
  ];

  const frontendEvents = [
    // S1 events
    {
      event_uid: 'fe-1',
      event_name: 'hosting_page_view',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:00:00',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: '/hosting',
      numeric_value: 0,
      metadata_json: JSON.stringify({ entrySource: 'upgrade_modal', hasPersonalizedLink: true })
    },
    {
      event_uid: 'fe-2',
      event_name: 'hosting_section_view',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:00:02',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'hero',
      numeric_value: 1,
      metadata_json: JSON.stringify({ sectionOrder: 1, timeSinceEntrySec: 2 })
    },
    {
      event_uid: 'fe-3',
      event_name: 'hosting_section_view',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:00:20',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'pro_tools',
      numeric_value: 2,
      metadata_json: JSON.stringify({ sectionOrder: 2, timeSinceEntrySec: 20 })
    },
    {
      event_uid: 'fe-4',
      event_name: 'hosting_video_start',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:00:05',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'hero_main_video',
      numeric_value: 180,
      metadata_json: JSON.stringify({ videoId: 'BLsUomgV88c', placement: 'hero_main_video', durationSec: 180, autoplay: false })
    },
    {
      event_uid: 'fe-5',
      event_name: 'hosting_video_progress',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:00:50',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'hero_main_video',
      numeric_value: 25,
      metadata_json: JSON.stringify({ videoId: 'BLsUomgV88c', placement: 'hero_main_video', milestonePct: 25, effectiveWatchSec: 46, durationSec: 180 })
    },
    {
      event_uid: 'fe-6',
      event_name: 'hosting_video_progress',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:01:35',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'hero_main_video',
      numeric_value: 50,
      metadata_json: JSON.stringify({ videoId: 'BLsUomgV88c', placement: 'hero_main_video', milestonePct: 50, effectiveWatchSec: 91, durationSec: 180 })
    },
    {
      event_uid: 'fe-7',
      event_name: 'hosting_video_progress',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:02:20',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'hero_main_video',
      numeric_value: 75,
      metadata_json: JSON.stringify({ videoId: 'BLsUomgV88c', placement: 'hero_main_video', milestonePct: 75, effectiveWatchSec: 136, durationSec: 180 })
    },
    {
      event_uid: 'fe-8',
      event_name: 'hosting_video_complete',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:03:00',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'hero_main_video',
      numeric_value: 100,
      metadata_json: JSON.stringify({ videoId: 'BLsUomgV88c', placement: 'hero_main_video', maxPositionPct: 100, effectiveWatchSec: 172, durationSec: 180 })
    },
    {
      event_uid: 'fe-9',
      event_name: 'hosting_outbound_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:03:10',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'outbound_hero',
      numeric_value: 190,
      metadata_json: JSON.stringify({ placement: 'hero', linkMode: 'personalized', destinationDomain: 'click.dreamhost.com' })
    },
    {
      event_uid: 'fe-10',
      event_name: 'hosting_outbound_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:04:00',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'outbound_final_cta',
      numeric_value: 240,
      metadata_json: JSON.stringify({ placement: 'final_cta', linkMode: 'personalized', destinationDomain: 'click.dreamhost.com' })
    },
    {
      event_uid: 'fe-11',
      event_name: 'hosting_whatsapp_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:05:00',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'whatsapp_how_it_works_activation',
      numeric_value: 300,
      metadata_json: JSON.stringify({ placement: 'how_it_works', intent: 'activation' })
    },
    {
      event_uid: 'fe-12',
      event_name: 'hosting_faq_open',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:03:30',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'faq-2',
      numeric_value: 2,
      metadata_json: JSON.stringify({ faqIndex: 2, timeSinceEntrySec: 210 })
    },
    {
      event_uid: 'fe-13',
      event_name: 'hosting_faq_open',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01 10:03:45',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      element_key: 'faq-4',
      numeric_value: 4,
      metadata_json: JSON.stringify({ faqIndex: 4, timeSinceEntrySec: 225 })
    },
    // S2 events (no video, direct outbound + whatsapp doubts + faq-2)
    {
      event_uid: 'fe-20',
      event_name: 'hosting_page_view',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-02 15:00:00',
      visit_session_id: '22222222-2222-4222-8222-222222222222',
      element_key: '/oferta',
      numeric_value: 0,
      metadata_json: JSON.stringify({ entrySource: 'external', hasPersonalizedLink: false })
    },
    {
      event_uid: 'fe-21',
      event_name: 'hosting_section_view',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-02 15:00:03',
      visit_session_id: '22222222-2222-4222-8222-222222222222',
      element_key: 'hero',
      numeric_value: 1,
      metadata_json: JSON.stringify({ sectionOrder: 1, timeSinceEntrySec: 3 })
    },
    {
      event_uid: 'fe-22',
      event_name: 'hosting_cta_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-02 15:00:15',
      visit_session_id: '22222222-2222-4222-8222-222222222222',
      element_key: 'cta_top_nav_login',
      numeric_value: 15,
      metadata_json: JSON.stringify({ placement: 'top_nav', ctaType: 'internal', linkMode: 'internal' })
    },
    {
      event_uid: 'fe-23',
      event_name: 'hosting_outbound_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-02 15:01:00',
      visit_session_id: '22222222-2222-4222-8222-222222222222',
      element_key: 'outbound_comparison',
      numeric_value: 60,
      metadata_json: JSON.stringify({ placement: 'comparison', linkMode: 'generic', destinationDomain: 'click.dreamhost.com' })
    },
    {
      event_uid: 'fe-24',
      event_name: 'hosting_whatsapp_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-02 15:01:30',
      visit_session_id: '22222222-2222-4222-8222-222222222222',
      element_key: 'whatsapp_hero_doubts',
      numeric_value: 90,
      metadata_json: JSON.stringify({ placement: 'hero', intent: 'doubts' })
    },
    {
      event_uid: 'fe-25',
      event_name: 'hosting_faq_open',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-02 15:01:45',
      visit_session_id: '22222222-2222-4222-8222-222222222222',
      element_key: 'faq-2',
      numeric_value: 2,
      metadata_json: JSON.stringify({ faqIndex: 2, timeSinceEntrySec: 105 })
    },
    // S3 events (modal guide video to 50%)
    {
      event_uid: 'fe-30',
      event_name: 'hosting_page_view',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-03 18:00:00',
      visit_session_id: '33333333-3333-4333-8333-333333333333',
      element_key: '/hosting',
      numeric_value: 0,
      metadata_json: JSON.stringify({ entrySource: 'direct', hasPersonalizedLink: false })
    },
    {
      event_uid: 'fe-31',
      event_name: 'hosting_cta_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-03 18:00:10',
      visit_session_id: '33333333-3333-4333-8333-333333333333',
      element_key: 'cta_hero_how_to_buy',
      numeric_value: 10,
      metadata_json: JSON.stringify({ placement: 'hero', ctaType: 'modal', linkMode: 'internal' })
    },
    {
      event_uid: 'fe-32',
      event_name: 'hosting_video_start',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-03 18:00:12',
      visit_session_id: '33333333-3333-4333-8333-333333333333',
      element_key: 'purchase_guide_modal_video',
      numeric_value: 200,
      metadata_json: JSON.stringify({ videoId: '_Tr7My6cYD0', placement: 'purchase_guide_modal_video', durationSec: 200, autoplay: true })
    },
    {
      event_uid: 'fe-33',
      event_name: 'hosting_video_progress',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-03 18:01:05',
      visit_session_id: '33333333-3333-4333-8333-333333333333',
      element_key: 'purchase_guide_modal_video',
      numeric_value: 25,
      metadata_json: JSON.stringify({ videoId: '_Tr7My6cYD0', placement: 'purchase_guide_modal_video', milestonePct: 25, effectiveWatchSec: 52, durationSec: 200 })
    },
    {
      event_uid: 'fe-34',
      event_name: 'hosting_video_progress',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-03 18:02:00',
      visit_session_id: '33333333-3333-4333-8333-333333333333',
      element_key: 'purchase_guide_modal_video',
      numeric_value: 50,
      metadata_json: JSON.stringify({ videoId: '_Tr7My6cYD0', placement: 'purchase_guide_modal_video', milestonePct: 50, effectiveWatchSec: 105, durationSec: 200 })
    }
  ];

  const dreamhostOperations = [
    // Op 501: S1, USD, VERIFIED + PAID ($90)
    {
      id: 501,
      user_id: 101,
      reported_purchase_date: new Date('2026-05-02T00:00:00.000Z'), // Simula mysql2 devolviendo JS Date
      purchase_verification_status: 'verified',
      commission_status: 'paid',
      estimated_commission: 95,
      actual_commission: 90,
      currency: 'USD'
    },
    // Op 502: S2, EUR, VERIFIED + APPROVED (€80, aún no pagada)
    {
      id: 502,
      user_id: 102,
      reported_purchase_date: '2026-05-05',
      purchase_verification_status: 'verified',
      commission_status: 'approved',
      estimated_commission: 85,
      actual_commission: 80,
      currency: 'EUR'
    },
    // Op 503: Ambigua mismo día date_only, USD, VERIFIED + PENDING ($75)
    {
      id: 503,
      user_id: 103,
      reported_purchase_date: '2026-05-03',
      purchase_verification_status: 'verified',
      commission_status: 'pending',
      estimated_commission: 75,
      actual_commission: null,
      currency: 'USD'
    },
    // Op 504: Sin sesión /hosting (unattributed), USD, VERIFIED + CANCELLED ($95)
    {
      id: 504,
      user_id: 104,
      reported_purchase_date: '2026-05-06',
      purchase_verification_status: 'verified',
      commission_status: 'cancelled',
      estimated_commission: 95,
      actual_commission: null,
      currency: 'USD'
    }
  ];

  const backendEvents = [
    // Compra directa S1 (verified + paid USD)
    {
      event_uid: 'be:dreamhost_purchase_confirmed:op:501',
      event_name: 'dreamhost_purchase_confirmed',
      event_source: 'backend',
      event_status: 'active',
      occurred_at: '2026-05-02 00:00:00',
      reported_purchase_date: new Date('2026-05-02T00:00:00.000Z'),
      purchase_verified_at: '2026-05-03 14:00:00',
      pro_activated_at: null,
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      user_id: 101,
      dreamhost_operation_id: 501,
      pro_subscription_id: 901,
      page_path: '/hosting',
      landing_version: 'v2_pro_offer',
      metadata_json: JSON.stringify({
        isPurchaseVerified: true,
        isAttributedToHostingLanding: true,
        isVerifiedLandingConversion: true,
        attributionMatchMethod: 'direct_outbound_click_referral_code',
        attributionConfidence: 'high',
        temporalOrderStatus: 'confirmed_before_purchase',
        currency: 'USD',
        commissionStatus: 'paid',
        estimatedCommission: 95,
        actualCommission: 90
      })
    },
    // Activación PRO directa S1 (explícita)
    {
      event_uid: 'be:hosting_pro_activated:op:501',
      event_name: 'hosting_pro_activated',
      event_source: 'backend',
      event_status: 'active',
      occurred_at: '2026-05-03 14:15:00',
      reported_purchase_date: new Date('2026-05-02T00:00:00.000Z'),
      purchase_verified_at: null,
      pro_activated_at: '2026-05-03 14:15:00',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      user_id: 101,
      dreamhost_operation_id: 501,
      pro_subscription_id: 901,
      page_path: '/hosting',
      landing_version: 'v2_pro_offer',
      metadata_json: JSON.stringify({
        isProActivation: true,
        isCountableActivation: true,
        isPurchaseVerified: true,
        isAttributedToHostingLanding: true,
        isVerifiedLandingConversion: true,
        linkageType: 'explicit_operation_link',
        attributionMatchMethod: 'direct_outbound_click_referral_code',
        attributionConfidence: 'high',
        temporalOrderStatus: 'confirmed_before_purchase'
      })
    },
    // Activación PRO previa REVERTIDA para misma sub 901 (NO debe contarse)
    {
      event_uid: 'be:hosting_pro_activated:sub:901',
      event_name: 'hosting_pro_activated',
      event_source: 'backend',
      event_status: 'reverted',
      occurred_at: '2026-05-03 14:10:00',
      reported_purchase_date: null,
      purchase_verified_at: null,
      pro_activated_at: '2026-05-03 14:10:00',
      visit_session_id: '11111111-1111-4111-8111-111111111111',
      user_id: 101,
      dreamhost_operation_id: null,
      pro_subscription_id: 901,
      page_path: '/hosting',
      landing_version: 'v2_pro_offer',
      metadata_json: JSON.stringify({
        isProActivation: true,
        isCountableActivation: true,
        isVerifiedLandingConversion: false,
        linkageType: 'inferred_admin_window'
      })
    },
    // Compra directa S2 (verified + approved EUR, fecha verificación NULL para probar dateBasis=verification)
    {
      event_uid: 'be:dreamhost_purchase_confirmed:op:502',
      event_name: 'dreamhost_purchase_confirmed',
      event_source: 'backend',
      event_status: 'active',
      occurred_at: '2026-05-05 00:00:00',
      reported_purchase_date: '2026-05-05',
      purchase_verified_at: null,
      pro_activated_at: null,
      visit_session_id: '22222222-2222-4222-8222-222222222222',
      user_id: 102,
      dreamhost_operation_id: 502,
      pro_subscription_id: null,
      page_path: '/oferta',
      landing_version: 'v2_pro_offer',
      metadata_json: JSON.stringify({
        isPurchaseVerified: true,
        isAttributedToHostingLanding: true,
        isVerifiedLandingConversion: true,
        attributionMatchMethod: 'prior_hosting_visit_only',
        attributionConfidence: 'medium',
        temporalOrderStatus: 'confirmed_before_purchase',
        currency: 'EUR',
        commissionStatus: 'approved',
        estimatedCommission: 85,
        actualCommission: 80
      })
    },
    // Compra AMBIGUA (mismo día date_only) -> NO entra en directAttributed
    {
      event_uid: 'be:dreamhost_purchase_confirmed:op:503',
      event_name: 'dreamhost_purchase_confirmed',
      event_source: 'backend',
      event_status: 'active',
      occurred_at: '2026-05-03 00:00:00',
      reported_purchase_date: '2026-05-03',
      purchase_verified_at: '2026-05-04 11:00:00',
      pro_activated_at: null,
      visit_session_id: '33333333-3333-4333-8333-333333333333',
      user_id: 103,
      dreamhost_operation_id: 503,
      pro_subscription_id: null,
      page_path: '/hosting',
      landing_version: 'v2_pro_offer',
      metadata_json: JSON.stringify({
        isPurchaseVerified: true,
        isAttributedToHostingLanding: true,
        isVerifiedLandingConversion: false,
        attributionMatchMethod: 'same_day_visit_ambiguous',
        attributionConfidence: 'low',
        temporalOrderStatus: 'ambiguous_same_day_date_only',
        currency: 'USD',
        commissionStatus: 'pending',
        estimatedCommission: 75,
        actualCommission: null
      })
    },
    // Compra NO ATRIBUIDA a /hosting (visit_session_id NULL, comisión cancelada pero compra sigue verificada)
    {
      event_uid: 'be:dreamhost_purchase_confirmed:op:504',
      event_name: 'dreamhost_purchase_confirmed',
      event_source: 'backend',
      event_status: 'active',
      occurred_at: '2026-05-06 00:00:00',
      reported_purchase_date: '2026-05-06',
      purchase_verified_at: '2026-05-07 09:00:00',
      pro_activated_at: null,
      visit_session_id: null,
      user_id: 104,
      dreamhost_operation_id: 504,
      pro_subscription_id: null,
      page_path: null,
      landing_version: null,
      metadata_json: JSON.stringify({
        isPurchaseVerified: true,
        isAttributedToHostingLanding: false,
        isVerifiedLandingConversion: false,
        attributionMatchMethod: 'unattributed_to_hosting',
        attributionConfidence: 'none',
        temporalOrderStatus: 'not_applicable',
        currency: 'USD',
        commissionStatus: 'cancelled',
        estimatedCommission: 95,
        actualCommission: null
      })
    },
    // Activación PRO INFERIDA (sin vínculo explícito DreamHost) -> tier inferred
    {
      event_uid: 'be:hosting_pro_activated:sub:905',
      event_name: 'hosting_pro_activated',
      event_source: 'backend',
      event_status: 'active',
      occurred_at: '2026-05-04 16:00:00',
      reported_purchase_date: null,
      purchase_verified_at: null,
      pro_activated_at: '2026-05-04 16:00:00',
      visit_session_id: '33333333-3333-4333-8333-333333333333',
      user_id: 105,
      dreamhost_operation_id: null,
      pro_subscription_id: 905,
      page_path: '/hosting',
      landing_version: 'v2_pro_offer',
      metadata_json: JSON.stringify({
        isProActivation: true,
        isCountableActivation: true,
        isPurchaseVerified: false,
        isAttributedToHostingLanding: true,
        isVerifiedLandingConversion: false,
        linkageType: 'inferred_admin_window',
        attributionMatchMethod: 'prior_hosting_visit_only',
        attributionConfidence: 'low',
        temporalOrderStatus: 'confirmed_before_purchase'
      })
    }
  ];

  const userAttribution = [
    { user_id: 101, acquisition_channel: 'youtube_ads', consent_status: 'granted' },
    { user_id: 102, acquisition_channel: 'facebook_ads', consent_status: 'granted' },
    { user_id: 103, acquisition_channel: 'google_organic', consent_status: 'granted' },
    { user_id: 104, acquisition_channel: 'instagram_ads', consent_status: 'revoked' }
  ];

  return { sessions, frontendEvents, backendEvents, dreamhostOperations, userAttribution };
};

const startBiServer = async ({ dbPool, env = { BI_API_SERVICE_TOKEN: VALID_BI_TOKEN } }) => {
  resetBiRateLimitStore();
  const app = express();
  app.use(
    '/api/bi/v1',
    createBiRouter({
      dbPool,
      envProvider: () => env,
      rateLimitPerMin: 200
    })
  );
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
};

// ============================================================================
// 1. Seguridad HTTP: BI_API_SERVICE_TOKEN, solo lectura (405), fail-closed (503) y cero PII
// ============================================================================
test('1. Seguridad HTTP: exige BI_API_SERVICE_TOKEN, rechaza JWT/escritura (401/405/503) y no expone PII ni secretos', async () => {
  const pool = createHostingBiMockPool(createSampleDataset());

  // 1a. Fail-closed 503 si BI_API_SERVICE_TOKEN no está configurado
  const disabledSrv = await startBiServer({ dbPool: pool, env: {} });
  try {
    const res = await fetch(`${disabledSrv.baseUrl}/api/bi/v1/hosting/funnel`, {
      headers: { Authorization: `Bearer ${VALID_BI_TOKEN}` }
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'BI_API_DISABLED');
  } finally {
    await disabledSrv.close();
  }

  // 1b. Endpoints con token válido
  const srv = await startBiServer({ dbPool: pool });
  try {
    for (const path of ['/hosting/funnel', '/hosting/engagement', '/hosting/attribution']) {
      // Sin token -> 401
      const noAuth = await fetch(`${srv.baseUrl}/api/bi/v1${path}`);
      assert.equal(noAuth.status, 401);

      // Token tipo JWT -> 401 rechazado explícitamente
      const jwtAttempt = await fetch(`${srv.baseUrl}/api/bi/v1${path}`, {
        headers: { Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJpZCI6MX0.signature12345678901234567890' }
      });
      assert.equal(jwtAttempt.status, 401);

      // Método de escritura POST / DELETE -> 405 Method Not Allowed
      const postRes = await fetch(`${srv.baseUrl}/api/bi/v1${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${VALID_BI_TOKEN}` }
      });
      assert.equal(postRes.status, 405);

      // Consulta GET autorizada -> 200 con cabeceras de seguridad y cero PII/secretos
      const okRes = await fetch(`${srv.baseUrl}/api/bi/v1${path}`, {
        headers: { Authorization: `Bearer ${VALID_BI_TOKEN}` }
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('x-bi-api-mode'), 'read-only');
      assert.equal(okRes.headers.get('cache-control'), 'no-store, private');

      const rawText = await okRes.text();
      assert.equal(rawText.includes('secret_hash_should_never_leak'), false);
      assert.equal(rawText.includes('am_secret_ref_'), false);
      assert.equal(rawText.includes('11111111-1111-4111-8111-111111111111'), false);
      assert.equal(rawText.includes('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'), false);
    }
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 2. GET /api/bi/v1/hosting/funnel — exactitud, no linealidad, multimoneda y serie diaria
// ============================================================================
test('2. /hosting/funnel: diferencia eventos totales vs sesiones únicas, separa atribución y comisiones por moneda y excluye revocadas', async () => {
  const pool = createHostingBiMockPool(createSampleDataset());
  const funnel = await getBiHostingFunnel({ from: '2026-05-01', to: '2026-05-07', dateBasis: 'visit' }, pool);

  assert.equal(funnel.meta.piiExcluded, true);
  assert.equal(funnel.meta.conversionRateBasis, 'visit_cohort');
  // S4 (consentimiento revocado) excluida => 3 sesiones válidas
  assert.equal(funnel.summary.sessions, 3);
  assert.equal(funnel.dataQuality.excludedRevokedSessionsCount, 1);
  // S2 y S3 comparten visitor_id => 2 visitantes únicos identificables
  assert.equal(funnel.summary.uniqueIdentifiableVisitors, 2);
  assert.equal(funnel.summary.authenticatedUsers, 2);
  assert.equal(funnel.summary.stitchedSessions, 1);

  // Diferencia sesiones únicas vs eventos totales (ej. DreamHost: 2 sesiones, 3 clics totales)
  assert.deepEqual(funnel.summary.actions.videoStarts, { uniqueSessions: 2, totalEvents: 2 });
  assert.deepEqual(funnel.summary.actions.videoProgress25, { uniqueSessions: 2, totalEvents: 2 });
  assert.deepEqual(funnel.summary.actions.videoProgress50, { uniqueSessions: 2, totalEvents: 2 });
  assert.deepEqual(funnel.summary.actions.videoProgress75, { uniqueSessions: 1, totalEvents: 1 });
  assert.deepEqual(funnel.summary.actions.videoCompletes, { uniqueSessions: 1, totalEvents: 1 });
  assert.deepEqual(funnel.summary.actions.dreamhostOutboundClicks, { uniqueSessions: 2, totalEvents: 3 });
  assert.deepEqual(funnel.summary.actions.whatsappClicks, { uniqueSessions: 2, totalEvents: 2 });
  assert.deepEqual(funnel.summary.actions.faqOpens, { uniqueSessions: 2, totalEvents: 3 });

  // Conversiones verificadas separadas por nivel de atribución (nunca cuenta clics como compras ni duplica PRO revertida)
  assert.equal(funnel.summary.conversions.verifiedPurchases.directAttributed.total, 2);
  assert.equal(funnel.summary.conversions.verifiedPurchases.directAttributed.highConfidenceOutboundClick, 1);
  assert.equal(funnel.summary.conversions.verifiedPurchases.directAttributed.mediumConfidencePriorVisit, 1);
  assert.equal(funnel.summary.conversions.verifiedPurchases.ambiguous.total, 1);
  assert.equal(funnel.summary.conversions.verifiedPurchases.unattributedOrUnknown.total, 1);

  // Activaciones PRO: solo 1 directa activa (la revertida sub 901 excluida), y 1 inferida separada
  assert.equal(funnel.summary.conversions.proActivations.directAttributed.total, 1);
  assert.equal(funnel.summary.conversions.proActivations.inferred.total, 1);

  // Tasas calculadas SOLO sobre directAttributed (2/3 = 66.67%, 1/3 = 33.33%, 2/2 = 100%, 1/2 = 50%)
  assert.equal(funnel.conversionRates.sessionToVerifiedPurchasePct, 66.67);
  assert.equal(funnel.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 100);
  assert.equal(funnel.conversionRates.sessionToProActivationPct, 33.33);
  assert.equal(funnel.conversionRates.verifiedPurchaseToProActivationPct, 50);

  // Comisiones separadas estrictamente por moneda (EUR approved 80 sin sumar a USD paid 90)
  assert.equal(funnel.commissionsByCurrency.length, 2);
  const eur = funnel.commissionsByCurrency.find((c) => c.currency === 'EUR');
  const usd = funnel.commissionsByCurrency.find((c) => c.currency === 'USD');
  assert.equal(eur.approved.count, 1);
  assert.equal(eur.approved.amount, 80);
  assert.equal(eur.paid.amount, 0);
  assert.equal(eur.estimated.amount, 85);

  assert.equal(usd.paid.count, 1);
  assert.equal(usd.paid.amount, 90);
  assert.equal(usd.approved.amount, 0);
  assert.equal(usd.estimated.amount, 95);

  // Comisiones no directamente atribuidas (ambigua pending $75 + unattributed cancelled $95) separadas
  const nonDirectUsd = funnel.nonDirectAttributedCommissionsByCurrency.find((c) => c.currency === 'USD');
  assert.equal(nonDirectUsd.pending.amount, 75);
  assert.equal(nonDirectUsd.cancelled.count, 1);
  assert.equal(nonDirectUsd.cancelled.estimatedAmountLost, 95);

  // Evolución diaria ordenada ascendentemente
  assert.deepEqual(
    funnel.dailySeries.map((d) => d.date),
    ['2026-05-01', '2026-05-02', '2026-05-03']
  );
  assert.equal(funnel.dailySeries[0].verifiedPurchasesAttributed, 1);
  assert.equal(funnel.dailySeries[0].proActivationsAttributed, 1);
  assert.equal(funnel.dailySeries[1].verifiedPurchasesAttributed, 1);
});

// ============================================================================
// 3. GET /api/bi/v1/hosting/engagement — secciones, 2 vídeos, botones, WhatsApp y FAQs
// ============================================================================
test('3. /hosting/engagement: diferencia vídeo principal vs guía modal, secciones estables, CTAs, DreamHost, WhatsApp e intención y FAQs', async () => {
  const pool = createHostingBiMockPool(createSampleDataset());
  const eng = await getBiHostingEngagement({}, pool);

  assert.equal(eng.overview.sessions, 3);
  assert.equal(eng.sections.length, 9);
  assert.equal(eng.sections[0].sectionKey, 'hero');
  assert.equal(eng.sections[0].uniqueSessions, 2);
  assert.equal(eng.sections[0].reachPct, 66.67);
  assert.equal(eng.sections[1].sectionKey, 'pro_tools');
  assert.equal(eng.sections[1].uniqueSessions, 1);

  // Diferenciación entre hero_main_video y purchase_guide_modal_video
  const heroVid = eng.videos.find((v) => v.placement === 'hero_main_video');
  const modalVid = eng.videos.find((v) => v.placement === 'purchase_guide_modal_video');

  assert.deepEqual(heroVid.videoIds, ['BLsUomgV88c']);
  assert.equal(heroVid.startSessions, 1);
  assert.equal(heroVid.retention.complete.sessions, 1);
  assert.equal(heroVid.retention.complete.retentionFromStartPct, 100);
  assert.equal(heroVid.effectiveWatchTime.avgSec, 172);

  assert.deepEqual(modalVid.videoIds, ['_Tr7My6cYD0']);
  assert.equal(modalVid.startSessions, 1);
  assert.equal(modalVid.retention.pct50.sessions, 1);
  assert.equal(modalVid.retention.pct75.sessions, 0);
  assert.equal(modalVid.retention.complete.sessions, 0);
  assert.equal(modalVid.effectiveWatchTime.avgSec, 105);

  // DreamHost outbound por ubicación y modo de enlace
  assert.equal(eng.dreamhostOutboundClicks.totals.uniqueSessions, 2);
  assert.equal(eng.dreamhostOutboundClicks.totals.totalEvents, 3);
  assert.equal(eng.dreamhostOutboundClicks.totals.personalizedEvents, 2);
  assert.equal(eng.dreamhostOutboundClicks.totals.genericEvents, 1);
  assert.equal(eng.dreamhostOutboundClicks.byPlacement.length, 3);

  // WhatsApp diferenciado por intención (doubts vs activation)
  assert.equal(eng.whatsappClicks.byIntent.length, 2);
  assert.ok(eng.whatsappClicks.byIntent.some((i) => i.intent === 'activation' && i.uniqueSessions === 1));
  assert.ok(eng.whatsappClicks.byIntent.some((i) => i.intent === 'doubts' && i.uniqueSessions === 1));

  // FAQs más consultadas ordenadas por uniqueSessions DESC
  assert.equal(eng.faqs.byFaq[0].faqId, 'faq-2');
  assert.equal(eng.faqs.byFaq[0].uniqueSessions, 2);
  assert.equal(eng.faqs.byFaq[1].faqId, 'faq-4');
  assert.equal(eng.faqs.byFaq[1].uniqueSessions, 1);
});

// ============================================================================
// 4. GET /api/bi/v1/hosting/attribution — 7+ desgloses y separación directa vs no directa
// ============================================================================
test('4. /hosting/attribution: desglosa por adquisición, llegada, campaña, dispositivo, origen, auth y versión separando atribución directa vs no directa', async () => {
  const pool = createHostingBiMockPool(createSampleDataset());
  const attr = await getBiHostingAttribution({}, pool);

  // Resumen de atribución por nivel
  assert.equal(attr.attributionSummary.verifiedPurchases.directAttributed.total, 2);
  assert.equal(attr.attributionSummary.verifiedPurchases.ambiguous.total, 1);
  assert.equal(attr.attributionSummary.verifiedPurchases.unattributedOrUnknown.total, 1);

  // Canal de adquisición (usuario 101 youtube_ads vs usuario 104 consent_status=revoked -> unknown)
  const ytAcq = attr.breakdowns.byAcquisitionChannel.find((b) => b.key === 'youtube_ads');
  assert.equal(ytAcq.sessions, 1);
  assert.equal(ytAcq.conversions.directAttributed.verifiedPurchases, 1);
  assert.equal(ytAcq.conversions.directAttributed.proActivations, 1);
  // Usuario 104 con consentimiento revocado nunca aparece bajo instagram_ads
  assert.equal(attr.breakdowns.byAcquisitionChannel.some((b) => b.key === 'instagram_ads'), false);

  // Canal de llegada a /hosting
  const fbLanding = attr.breakdowns.byLandingChannel.find((b) => b.key === 'facebook_ads');
  assert.equal(fbLanding.sessions, 1);
  assert.equal(fbLanding.conversions.directAttributed.verifiedPurchases, 1);

  // Campaña (solo con consentimiento de marketing)
  const mayCamp = attr.breakdowns.byCampaign.find((b) => b.campaign === 'pro_may_2026');
  assert.equal(mayCamp.sessions, 1);
  assert.equal(mayCamp.conversions.directAttributed.verifiedPurchases, 1);

  // Dispositivo
  const mobile = attr.breakdowns.byDevice.find((b) => b.key === 'mobile');
  const desktop = attr.breakdowns.byDevice.find((b) => b.key === 'desktop');
  assert.equal(mobile.sessions, 2);
  assert.equal(mobile.conversions.directAttributed.verifiedPurchases, 1);
  assert.equal(mobile.conversions.ambiguous.verifiedPurchases, 1);
  assert.equal(desktop.sessions, 1);
  assert.equal(desktop.conversions.directAttributed.verifiedPurchases, 1);

  // Origen interno vs externo
  const internal = attr.breakdowns.byOriginType.find((b) => b.key === 'internal');
  const external = attr.breakdowns.byOriginType.find((b) => b.key === 'external');
  assert.equal(internal.sessions, 1);
  assert.equal(external.sessions, 2);

  // Autenticado vs anónimo (grupo y estado granular)
  const authGroup = attr.breakdowns.byAuthGroup.find((b) => b.key === 'authenticated');
  const anonGroup = attr.breakdowns.byAuthGroup.find((b) => b.key === 'anonymous');
  assert.equal(authGroup.sessions, 2);
  assert.equal(anonGroup.sessions, 1);

  // Versión de la landing
  const v2 = attr.breakdowns.byLandingVersion.find((b) => b.key === 'v2_pro_offer');
  assert.equal(v2.sessions, 3);
});

// ============================================================================
// 5. Diferenciación de fechas (dateBasis: visit, purchase, verification, activation) y filtros
// ============================================================================
test('5. Filtros y dateBasis: separa fecha de visita, fecha original de compra (DATE), verificación (sin inventar NULL) y activación PRO', async () => {
  const pool = createHostingBiMockPool(createSampleDataset());

  // 5a. dateBasis=purchase en 2026-05-05..2026-05-06 -> solo Op 502 (directa 2026-05-05) y Op 504 (unattributed 2026-05-06)
  const byPurchase = await getBiHostingFunnel(
    { from: '2026-05-05', to: '2026-05-06', dateBasis: 'purchase' },
    pool
  );
  assert.equal(byPurchase.meta.conversionRateBasis, 'period_ratio_non_cohort');
  assert.equal(byPurchase.summary.sessions, 0);
  // Con 0 sesiones en la ventana, la tasa debe ser null (jamás 0 ni Infinity ni precisión falsa)
  assert.equal(byPurchase.conversionRates.sessionToVerifiedPurchasePct, null);
  assert.equal(byPurchase.summary.conversions.verifiedPurchases.directAttributed.total, 1);
  assert.equal(byPurchase.summary.conversions.verifiedPurchases.unattributedOrUnknown.total, 1);

  // 5b. dateBasis=verification -> excluye Op 502 (purchase_verified_at NULL) y reporta missingVerificationTimestampCount = 1
  const byVerification = await getBiHostingFunnel(
    { from: '2026-05-01', to: '2026-05-10', dateBasis: 'verification' },
    pool
  );
  assert.equal(byVerification.summary.conversions.verifiedPurchases.directAttributed.total, 1); // Solo Op 501 (2026-05-03)
  assert.equal(byVerification.dataQuality.missingVerificationTimestampCount, 1); // Op 502 sin timestamp de verificación

  // 5c. dateBasis=activation en 2026-05-04 -> solo la activación inferida sub 905 (2026-05-04), NO la del 2026-05-03
  const byActivation = await getBiHostingFunnel(
    { from: '2026-05-04', to: '2026-05-04', dateBasis: 'activation' },
    pool
  );
  assert.equal(byActivation.summary.conversions.proActivations.directAttributed.total, 0);
  assert.equal(byActivation.summary.conversions.proActivations.inferred.total, 1);

  // 5d. Filtro de ruta /oferta y dispositivo mobile
  const onlyOferta = await getBiHostingFunnel({ pagePath: '/oferta', device: 'mobile' }, pool);
  assert.equal(onlyOferta.summary.sessions, 1);
  assert.equal(onlyOferta.summary.conversions.verifiedPurchases.directAttributed.total, 1);
  assert.equal(onlyOferta.summary.conversions.verifiedPurchases.unattributedOrUnknown.total, 0);
});

// ============================================================================
// 6. Validación estricta de parámetros (400), ausencia de datos (null) y tablas no inicializadas
// ============================================================================
test('6. Validación estricta de parámetros, tasas null con denominador 0 y degradación segura si tablas no existen', async () => {
  assert.equal(safeRatePct(5, 0), null);
  assert.equal(safeRatePct(0, 0), null);
  assert.equal(safeRatePct(1, 3), 33.33);

  assert.throws(() => parseHostingBiFilters({ from: '2026-13-40' }), { code: 'BI_INVALID_DATE' });
  assert.throws(() => parseHostingBiFilters({ from: '2026-05-10', to: '2026-05-01' }), {
    code: 'BI_INVALID_DATE_RANGE'
  });
  assert.throws(() => parseHostingBiFilters({ dateBasis: 'updated_at' }), {
    code: 'BI_INVALID_PARAMETER'
  });
  assert.throws(() => parseHostingBiFilters({ device: 'smartwatch' }), {
    code: 'BI_INVALID_PARAMETER'
  });
  assert.throws(() => parseHostingBiFilters({ pagePath: '/admin' }), {
    code: 'BI_INVALID_PARAMETER'
  });
  assert.throws(() => parseHostingBiFilters({ landingVersion: 'v2; DROP TABLE users;--' }), {
    code: 'BI_INVALID_PARAMETER'
  });

  // Tablas aún no creadas -> respuesta vacía limpia (sin 500) y tasas null
  const missingPool = createHostingBiMockPool({ missingTables: true });
  const emptyFunnel = await getBiHostingFunnel({}, missingPool);
  assert.equal(emptyFunnel.meta.tablesInitialized, false);
  assert.equal(emptyFunnel.summary.sessions, 0);
  assert.equal(emptyFunnel.conversionRates.sessionToVerifiedPurchasePct, null);

  // HTTP 400 ante parámetro inválido
  const srv = await startBiServer({ dbPool: createHostingBiMockPool() });
  try {
    const badRes = await fetch(`${srv.baseUrl}/api/bi/v1/hosting/funnel?dateBasis=invalid`, {
      headers: { Authorization: `Bearer ${VALID_BI_TOKEN}` }
    });
    assert.equal(badRes.status, 400);
    const body = await badRes.json();
    assert.equal(body.code, 'BI_INVALID_PARAMETER');
  } finally {
    await srv.close();
  }
});
