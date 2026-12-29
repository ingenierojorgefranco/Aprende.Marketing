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
              session_consent_marketing: s?.consent_marketing ?? null,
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

  // Tasas calculadas SOLO sobre sesiones/operaciones directAttributed consistentes:
  // - sessionToVerifiedPurchasePct: 2 sesiones únicas (S1, S2) / 3 sesiones = 66.67%
  // - dreamhostClickSessionToVerifiedPurchasePct: 1 sesión con clic + compra vinculada a clic (S1; Op 502 en S2 es prior_hosting_visit_only) / 2 sesiones con clic = 50%
  // - sessionToProActivationPct: 1 sesión única (S1) / 3 sesiones = 33.33%
  // - verifiedPurchaseToProActivationPct: 1 operación con PRO vinculado (Op 501) / 2 operaciones verificadas (Op 501, Op 502) = 50%
  assert.equal(funnel.conversionRates.comparableVisitCohort, true);
  assert.equal(funnel.periodVolumeRatios, null);
  assert.equal(funnel.conversionRates.sessionToVerifiedPurchasePct, 66.67);
  assert.equal(funnel.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 50);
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
  assert.equal(ytAcq.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 100);
  assert.equal(ytAcq.conversionRates.verifiedPurchaseToProActivationPct, 100);
  // Usuario 104 con consentimiento revocado nunca aparece bajo instagram_ads
  assert.equal(attr.breakdowns.byAcquisitionChannel.some((b) => b.key === 'instagram_ads'), false);

  // Canal de llegada a /hosting (Op 502 es prior_hosting_visit_only -> 100% sessionToVerifiedPurchasePct, 0% click-linked)
  const fbLanding = attr.breakdowns.byLandingChannel.find((b) => b.key === 'facebook_ads');
  assert.equal(fbLanding.sessions, 1);
  assert.equal(fbLanding.conversions.directAttributed.verifiedPurchases, 1);
  assert.equal(fbLanding.conversionRates.sessionToVerifiedPurchasePct, 100);
  assert.equal(fbLanding.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 0);
  assert.equal(fbLanding.conversionRates.dreamhostClickToVerifiedPurchasePct, 0);
  assert.equal(fbLanding.conversionRates.verifiedPurchaseToProActivationPct, 0);

  // Campaña (solo con consentimiento de marketing)
  const mayCamp = attr.breakdowns.byCampaign.find((b) => b.campaign === 'pro_may_2026');
  assert.equal(mayCamp.sessions, 1);
  assert.equal(mayCamp.conversions.directAttributed.verifiedPurchases, 1);
  assert.equal(mayCamp.conversionRates.sessionToVerifiedPurchasePct, 100);
  assert.equal(mayCamp.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 0);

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
  assert.equal(byPurchase.conversionRates.comparableVisitCohort, false);
  assert.equal(byPurchase.summary.sessions, 0);
  // Sin cohorte comparable ni sesiones en la ventana, las tasas de sesión son null y periodVolumeRatios va separado
  assert.equal(byPurchase.conversionRates.sessionToVerifiedPurchasePct, null);
  assert.equal(byPurchase.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, null);
  assert.equal(byPurchase.conversionRates.sessionToProActivationPct, null);
  assert.equal(byPurchase.conversionRates.verifiedPurchaseToProActivationPct, 0);
  assert.equal(byPurchase.periodVolumeRatios.isTrueConversionRate, false);
  assert.equal(byPurchase.periodVolumeRatios.verifiedPurchasesToPeriodSessionsPct, null);
  assert.equal(byPurchase.summary.conversions.verifiedPurchases.directAttributed.total, 1);
  assert.equal(byPurchase.summary.conversions.verifiedPurchases.unattributedOrUnknown.total, 1);

  // 5b. dateBasis=verification -> excluye Op 502 (purchase_verified_at NULL) y reporta missingVerificationTimestampCount = 1
  const byVerification = await getBiHostingFunnel(
    { from: '2026-05-01', to: '2026-05-10', dateBasis: 'verification' },
    pool
  );
  assert.equal(byVerification.summary.conversions.verifiedPurchases.directAttributed.total, 1); // Solo Op 501 (2026-05-03)
  assert.equal(byVerification.dataQuality.missingVerificationTimestampCount, 1); // Op 502 sin timestamp de verificación
  assert.equal(byVerification.conversionRates.sessionToVerifiedPurchasePct, null);
  assert.equal(byVerification.conversionRates.verifiedPurchaseToProActivationPct, 100); // Op 501 tiene PRO vinculado
  assert.equal(byVerification.periodVolumeRatios.isTrueConversionRate, false);

  // 5c. dateBasis=activation en 2026-05-04 -> solo la activación inferida sub 905 (2026-05-04), NO la del 2026-05-03
  const byActivation = await getBiHostingFunnel(
    { from: '2026-05-04', to: '2026-05-04', dateBasis: 'activation' },
    pool
  );
  assert.equal(byActivation.summary.conversions.proActivations.directAttributed.total, 0);
  assert.equal(byActivation.summary.conversions.proActivations.inferred.total, 1);
  assert.equal(byActivation.conversionRates.verifiedPurchaseToProActivationPct, null);
  assert.equal(byActivation.periodVolumeRatios.isTrueConversionRate, false);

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

// ============================================================================
// Helpers para pruebas de fórmulas de conversión exactas
// ============================================================================
const makeSession = (overrides = {}) => ({
  visit_session_id: 'aaaa0000-0000-4000-8000-000000000001',
  visitor_id: 'vvvv0000-0000-4000-8000-000000000001',
  user_id: 201,
  page_path: '/hosting',
  entry_source: 'external',
  landing_version: 'v2_pro_offer',
  channel_code: 'facebook_ads',
  utm_campaign: 'camp_default',
  campaign_id: null,
  device_type: 'desktop',
  viewport_bucket: 'xl',
  consent_analytics: 1,
  consent_marketing: 1,
  consent_revoked_at: null,
  is_authenticated_entry: 1,
  video_started: 0,
  max_video_progress_pct: 0,
  effective_video_watch_sec: 0,
  video_completed: 0,
  max_section_depth: 5,
  cta_clicks_count: 0,
  whatsapp_clicks_count: 0,
  faq_opens_count: 0,
  outbound_clicks_count: 0,
  first_event_at: '2026-05-10 10:00:00',
  stitched_at: null,
  ...overrides
});

const makeDirectPurchaseEvent = ({
  opId,
  sessionId,
  userId = 201,
  proSubId = null,
  purchaseDate = '2026-05-11',
  verifiedAt = '2026-05-12 10:00:00',
  matchMethod = 'direct_outbound_click_referral_code',
  confidence = 'high',
  outboundClickEventUid = null,
  currency = 'USD',
  commissionStatus = 'paid',
  estimatedCommission = 95,
  actualCommission = 90
}) => ({
  event_uid: `be:dreamhost_purchase_confirmed:op:${opId}`,
  event_name: 'dreamhost_purchase_confirmed',
  event_source: 'backend',
  event_status: 'active',
  occurred_at: `${purchaseDate} 00:00:00`,
  reported_purchase_date: purchaseDate,
  purchase_verified_at: verifiedAt,
  pro_activated_at: null,
  visit_session_id: sessionId,
  user_id: userId,
  dreamhost_operation_id: opId,
  pro_subscription_id: proSubId,
  page_path: '/hosting',
  landing_version: 'v2_pro_offer',
  metadata_json: JSON.stringify({
    isPurchaseVerified: true,
    isAttributedToHostingLanding: true,
    isVerifiedLandingConversion: true,
    attributionMatchMethod: matchMethod,
    attributionConfidence: confidence,
    outboundClickEventUid,
    temporalOrderStatus: 'confirmed_before_purchase',
    currency,
    commissionStatus,
    estimatedCommission,
    actualCommission
  })
});

const makeDirectProEvent = ({
  opId,
  subId,
  sessionId,
  userId = 201,
  purchaseDate = '2026-05-11',
  activatedAt = '2026-05-12 11:00:00',
  matchMethod = 'direct_outbound_click_referral_code',
  confidence = 'high'
}) => ({
  event_uid: `be:hosting_pro_activated:op:${opId}`,
  event_name: 'hosting_pro_activated',
  event_source: 'backend',
  event_status: 'active',
  occurred_at: activatedAt,
  reported_purchase_date: purchaseDate,
  purchase_verified_at: null,
  pro_activated_at: activatedAt,
  visit_session_id: sessionId,
  user_id: userId,
  dreamhost_operation_id: opId,
  pro_subscription_id: subId,
  page_path: '/hosting',
  landing_version: 'v2_pro_offer',
  metadata_json: JSON.stringify({
    isProActivation: true,
    isCountableActivation: true,
    isPurchaseVerified: true,
    isAttributedToHostingLanding: true,
    isVerifiedLandingConversion: true,
    linkageType: 'explicit_operation_link',
    attributionMatchMethod: matchMethod,
    attributionConfidence: confidence,
    temporalOrderStatus: 'confirmed_before_purchase'
  })
});

// ============================================================================
// 7. Regresión del error reproducido: 1 sesión con clic DreamHost + 1 compra vinculada al clic + 1 compra solo por visita anterior => 100% (NO 200%)
// ============================================================================
test('7. Error reproducido: 1 sesión con clic + 1 compra vinculada a clic + 1 compra solo por visita anterior devuelve 100% (no 200%) en /funnel y /attribution', async () => {
  const sClick = '77770000-0000-4000-8000-000000000001';
  const sPriorOnly = '77770000-0000-4000-8000-000000000002';

  const pool = createHostingBiMockPool({
    sessions: [
      makeSession({
        visit_session_id: sClick,
        visitor_id: 'v-701',
        user_id: 701,
        channel_code: 'facebook_ads',
        utm_campaign: 'pro_repro',
        outbound_clicks_count: 1
      }),
      makeSession({
        visit_session_id: sPriorOnly,
        visitor_id: 'v-702',
        user_id: 702,
        channel_code: 'facebook_ads',
        utm_campaign: 'pro_repro',
        outbound_clicks_count: 0
      })
    ],
    frontendEvents: [
      {
        event_uid: 'fe-701-click',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        occurred_at: '2026-05-10 10:02:00',
        visit_session_id: sClick,
        element_key: 'outbound_hero',
        numeric_value: 120,
        metadata_json: JSON.stringify({ placement: 'hero', linkMode: 'personalized' })
      }
    ],
    backendEvents: [
      makeDirectPurchaseEvent({
        opId: 7001,
        sessionId: sClick,
        userId: 701,
        proSubId: 9701,
        matchMethod: 'direct_outbound_click_referral_code',
        confidence: 'high',
        outboundClickEventUid: 'fe-701-click'
      }),
      makeDirectPurchaseEvent({
        opId: 7002,
        sessionId: sPriorOnly,
        userId: 702,
        proSubId: null,
        matchMethod: 'prior_hosting_visit_only',
        confidence: 'medium'
      }),
      makeDirectProEvent({
        opId: 7001,
        subId: 9701,
        sessionId: sClick,
        userId: 701
      })
    ],
    dreamhostOperations: [
      { id: 7001, purchase_verification_status: 'verified', commission_status: 'paid', estimated_commission: 95, actual_commission: 90, currency: 'USD' },
      { id: 7002, purchase_verification_status: 'verified', commission_status: 'approved', estimated_commission: 95, actual_commission: 90, currency: 'USD' }
    ]
  });

  const funnel = await getBiHostingFunnel({ from: '2026-05-10', to: '2026-05-15', dateBasis: 'visit' }, pool);
  assert.equal(funnel.summary.sessions, 2);
  assert.equal(funnel.summary.actions.dreamhostOutboundClicks.uniqueSessions, 1);
  // Conserva los totales absolutos de compras (2) y activaciones (1)
  assert.equal(funnel.summary.conversions.verifiedPurchases.directAttributed.total, 2);
  assert.equal(funnel.summary.conversions.proActivations.directAttributed.total, 1);
  // Fórmulas exactas:
  // - dreamhostClickSessionToVerifiedPurchasePct: 1 sesión con clic y compra vinculada / 1 sesión con clic = 100% (JAMÁS 200%)
  assert.equal(funnel.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 100);
  // - sessionToVerifiedPurchasePct: 2 sesiones únicas con compra verificada / 2 sesiones = 100%
  assert.equal(funnel.conversionRates.sessionToVerifiedPurchasePct, 100);
  // - sessionToProActivationPct: 1 sesión única con PRO / 2 sesiones = 50%
  assert.equal(funnel.conversionRates.sessionToProActivationPct, 50);
  // - verifiedPurchaseToProActivationPct: 1 operación con PRO / 2 operaciones verificadas = 50%
  assert.equal(funnel.conversionRates.verifiedPurchaseToProActivationPct, 50);

  const attr = await getBiHostingAttribution({ from: '2026-05-10', to: '2026-05-15', dateBasis: 'visit' }, pool);
  assert.equal(attr.attributionSummary.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 100);
  assert.equal(attr.attributionSummary.conversionRates.dreamhostClickToVerifiedPurchasePct, 100);
  assert.equal(attr.attributionSummary.conversionRates.sessionToVerifiedPurchasePct, 100);
  assert.equal(attr.attributionSummary.conversionRates.verifiedPurchaseToProActivationPct, 50);

  const fbSeg = attr.breakdowns.byLandingChannel.find((b) => b.key === 'facebook_ads');
  assert.equal(fbSeg.conversions.directAttributed.verifiedPurchases, 2);
  assert.equal(fbSeg.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 100);
  assert.equal(fbSeg.conversionRates.dreamhostClickToVerifiedPurchasePct, 100);
  assert.equal(fbSeg.conversionRates.sessionToVerifiedPurchasePct, 100);
  assert.equal(fbSeg.conversionRates.sessionToProActivationPct, 50);
  assert.equal(fbSeg.conversionRates.verifiedPurchaseToProActivationPct, 50);
});

// ============================================================================
// 8. Múltiples compras verificadas en una misma sesión => cuenta 1 sesión única y preserva totales absolutos
// ============================================================================
test('8. 1 sesión con múltiples compras verificadas cuenta como 1 sesión convertida única y conserva el total absoluto de compras y comisiones', async () => {
  const s1 = '88880000-0000-4000-8000-000000000001';
  const s2 = '88880000-0000-4000-8000-000000000002';

  const pool = createHostingBiMockPool({
    sessions: [
      makeSession({
        visit_session_id: s1,
        visitor_id: 'v-801',
        user_id: 801,
        channel_code: 'youtube_ads',
        utm_campaign: 'camp_multi',
        outbound_clicks_count: 2
      }),
      makeSession({
        visit_session_id: s2,
        visitor_id: 'v-802',
        user_id: 802,
        channel_code: 'youtube_ads',
        utm_campaign: 'camp_multi',
        outbound_clicks_count: 1
      })
    ],
    frontendEvents: [
      {
        event_uid: 'fe-801-c1',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        occurred_at: '2026-05-10 10:01:00',
        visit_session_id: s1,
        element_key: 'outbound_hero',
        numeric_value: 60,
        metadata_json: JSON.stringify({ placement: 'hero' })
      },
      {
        event_uid: 'fe-801-c2',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        occurred_at: '2026-05-10 10:05:00',
        visit_session_id: s1,
        element_key: 'outbound_final_cta',
        numeric_value: 300,
        metadata_json: JSON.stringify({ placement: 'final_cta' })
      },
      {
        event_uid: 'fe-802-c1',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        occurred_at: '2026-05-10 11:00:00',
        visit_session_id: s2,
        element_key: 'outbound_hero',
        numeric_value: 60,
        metadata_json: JSON.stringify({ placement: 'hero' })
      }
    ],
    backendEvents: [
      // S1 genera DOS compras verificadas y DOS activaciones PRO vinculadas
      makeDirectPurchaseEvent({
        opId: 8001,
        sessionId: s1,
        userId: 801,
        proSubId: 9801,
        matchMethod: 'direct_outbound_click_referral_code',
        actualCommission: 90
      }),
      makeDirectPurchaseEvent({
        opId: 8002,
        sessionId: s1,
        userId: 801,
        proSubId: 9802,
        matchMethod: 'direct_outbound_click_user',
        actualCommission: 85
      }),
      makeDirectProEvent({ opId: 8001, subId: 9801, sessionId: s1, userId: 801 }),
      makeDirectProEvent({ opId: 8002, subId: 9802, sessionId: s1, userId: 801 })
    ],
    dreamhostOperations: [
      { id: 8001, purchase_verification_status: 'verified', commission_status: 'paid', estimated_commission: 95, actual_commission: 90, currency: 'USD' },
      { id: 8002, purchase_verification_status: 'verified', commission_status: 'paid', estimated_commission: 95, actual_commission: 85, currency: 'USD' }
    ]
  });

  const funnel = await getBiHostingFunnel({ from: '2026-05-10', to: '2026-05-15', dateBasis: 'visit' }, pool);
  // Totales absolutos intactos: 2 compras, 2 activaciones PRO, 3 eventos de clic, $175 USD pagados
  assert.equal(funnel.summary.conversions.verifiedPurchases.directAttributed.total, 2);
  assert.equal(funnel.summary.conversions.verifiedPurchases.directAttributed.uniqueSessions, 1);
  assert.equal(funnel.summary.conversions.proActivations.directAttributed.total, 2);
  assert.equal(funnel.summary.actions.dreamhostOutboundClicks.totalEvents, 3);
  assert.equal(funnel.commissionsByCurrency[0].paid.amount, 175);

  // Tasas por sesión: 1 sesión convertida (S1) de 2 sesiones totales => 50% (NO 100%!)
  assert.equal(funnel.conversionRates.sessionToVerifiedPurchasePct, 50);
  // 1 sesión con clic + compra vinculada (S1) de 2 sesiones con clic (S1, S2) => 50% (NO 100%!)
  assert.equal(funnel.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 50);
  // 1 sesión con PRO (S1) de 2 sesiones => 50% (NO 100%!)
  assert.equal(funnel.conversionRates.sessionToProActivationPct, 50);
  // 2 operaciones con PRO / 2 operaciones verificadas => 100%
  assert.equal(funnel.conversionRates.verifiedPurchaseToProActivationPct, 100);

  // Mismas tasas exactas en /attribution por canal y campaña
  const attr = await getBiHostingAttribution({ from: '2026-05-10', to: '2026-05-15', dateBasis: 'visit' }, pool);
  const gAds = attr.breakdowns.byLandingChannel.find((b) => b.key === 'youtube_ads');
  assert.equal(gAds.conversions.directAttributed.verifiedPurchases, 2);
  assert.equal(gAds.conversions.directAttributed.proActivations, 2);
  assert.equal(gAds.conversionRates.sessionToVerifiedPurchasePct, 50);
  assert.equal(gAds.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 50);
  assert.equal(gAds.conversionRates.sessionToProActivationPct, 50);
  assert.equal(gAds.conversionRates.verifiedPurchaseToProActivationPct, 100);
});

// ============================================================================
// 9. 0 sesiones con clic hacia DreamHost => tasa clic->compra es null
// ============================================================================
test('9. Con 0 sesiones con clic hacia DreamHost, la tasa de clic a compra devuelve null en /funnel y /attribution', async () => {
  const s1 = '99990000-0000-4000-8000-000000000001';

  const pool = createHostingBiMockPool({
    sessions: [
      makeSession({
        visit_session_id: s1,
        visitor_id: 'v-901',
        user_id: 901,
        channel_code: 'direct',
        utm_campaign: null,
        outbound_clicks_count: 0
      })
    ],
    frontendEvents: [],
    backendEvents: [
      makeDirectPurchaseEvent({
        opId: 9001,
        sessionId: s1,
        userId: 901,
        matchMethod: 'prior_hosting_visit_only',
        confidence: 'medium'
      })
    ]
  });

  const funnel = await getBiHostingFunnel({ from: '2026-05-10', to: '2026-05-15', dateBasis: 'visit' }, pool);
  assert.equal(funnel.summary.actions.dreamhostOutboundClicks.uniqueSessions, 0);
  assert.equal(funnel.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, null);
  assert.equal(funnel.conversionRates.sessionToVerifiedPurchasePct, 100);
  assert.equal(funnel.conversionRates.sessionToProActivationPct, 0);
  assert.equal(funnel.conversionRates.verifiedPurchaseToProActivationPct, 0);

  const attr = await getBiHostingAttribution({ from: '2026-05-10', to: '2026-05-15', dateBasis: 'visit' }, pool);
  assert.equal(attr.attributionSummary.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, null);
  const directSeg = attr.breakdowns.byLandingChannel.find((b) => b.key === 'direct');
  assert.equal(directSeg.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, null);
  assert.equal(directSeg.conversionRates.dreamhostClickToVerifiedPurchasePct, null);
  assert.equal(directSeg.conversionRates.sessionToVerifiedPurchasePct, 100);
});

// ============================================================================
// 10. Conversión segmentada por canal y campaña en /hosting/attribution
// ============================================================================
test('10. /hosting/attribution: calcula con exactitud las 4 tasas segmentadas por canal y por campaña', async () => {
  const sFbA1 = 'aaaa1000-0000-4000-8000-000000000001'; // FB camp_a: clic + 2 compras click-linked (1 con PRO)
  const sFbA2 = 'aaaa1000-0000-4000-8000-000000000002'; // FB camp_a: sin clic + 1 compra prior_visit (sin PRO)
  const sFbB1 = 'aaaa1000-0000-4000-8000-000000000003'; // FB camp_b: clic + sin compra
  const sYt1 = 'aaaa1000-0000-4000-8000-000000000004';  // YT camp_yt: sin clic + sin compra

  const pool = createHostingBiMockPool({
    sessions: [
      makeSession({
        visit_session_id: sFbA1,
        visitor_id: 'v-1001',
        user_id: 1001,
        channel_code: 'facebook_ads',
        utm_campaign: 'camp_a',
        outbound_clicks_count: 2
      }),
      makeSession({
        visit_session_id: sFbA2,
        visitor_id: 'v-1002',
        user_id: 1002,
        channel_code: 'facebook_ads',
        utm_campaign: 'camp_a',
        outbound_clicks_count: 0
      }),
      makeSession({
        visit_session_id: sFbB1,
        visitor_id: 'v-1003',
        user_id: 1003,
        channel_code: 'facebook_ads',
        utm_campaign: 'camp_b',
        outbound_clicks_count: 1
      }),
      makeSession({
        visit_session_id: sYt1,
        visitor_id: 'v-1004',
        user_id: 1004,
        channel_code: 'youtube_ads',
        utm_campaign: 'camp_yt',
        outbound_clicks_count: 0
      })
    ],
    backendEvents: [
      makeDirectPurchaseEvent({
        opId: 10001,
        sessionId: sFbA1,
        userId: 1001,
        proSubId: 91001,
        matchMethod: 'direct_outbound_click_referral_code',
        confidence: 'high'
      }),
      makeDirectPurchaseEvent({
        opId: 10002,
        sessionId: sFbA1,
        userId: 1001,
        proSubId: null,
        matchMethod: 'direct_outbound_click_user',
        confidence: 'high'
      }),
      makeDirectPurchaseEvent({
        opId: 10003,
        sessionId: sFbA2,
        userId: 1002,
        proSubId: null,
        matchMethod: 'prior_hosting_visit_only',
        confidence: 'medium'
      }),
      makeDirectProEvent({
        opId: 10001,
        subId: 91001,
        sessionId: sFbA1,
        userId: 1001
      })
    ]
  });

  const attr = await getBiHostingAttribution({ from: '2026-05-10', to: '2026-05-15', dateBasis: 'visit' }, pool);

  // Canal facebook_ads: 3 sesiones, 2 con clic (sFbA1, sFbB1), 2 sesiones convertidas (sFbA1, sFbA2),
  // 1 sesión con clic + compra vinculada (sFbA1), 3 compras totales, 1 PRO (en sFbA1 / op 10001)
  const fb = attr.breakdowns.byLandingChannel.find((b) => b.key === 'facebook_ads');
  assert.equal(fb.sessions, 3);
  assert.equal(fb.dreamhostOutboundClickSessions, 2);
  assert.equal(fb.conversions.directAttributed.verifiedPurchases, 3);
  assert.equal(fb.conversions.directAttributed.proActivations, 1);
  assert.equal(fb.conversionRates.sessionToVerifiedPurchasePct, 66.67); // 2 / 3
  assert.equal(fb.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 50); // 1 / 2
  assert.equal(fb.conversionRates.sessionToProActivationPct, 33.33); // 1 / 3
  assert.equal(fb.conversionRates.verifiedPurchaseToProActivationPct, 33.33); // 1 / 3

  // Canal youtube_ads: 1 sesión, 0 clics, 0 compras
  const yt = attr.breakdowns.byLandingChannel.find((b) => b.key === 'youtube_ads');
  assert.equal(yt.conversionRates.sessionToVerifiedPurchasePct, 0);
  assert.equal(yt.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, null);
  assert.equal(yt.conversionRates.verifiedPurchaseToProActivationPct, null);

  // Campaña camp_a: 2 sesiones, 1 con clic (sFbA1), 2 sesiones con compra (sFbA1, sFbA2), 3 compras totales
  const campA = attr.breakdowns.byCampaign.find((b) => b.campaign === 'camp_a');
  assert.equal(campA.conversions.directAttributed.verifiedPurchases, 3);
  assert.equal(campA.conversionRates.sessionToVerifiedPurchasePct, 100); // 2 / 2
  assert.equal(campA.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 100); // 1 / 1 (NO 300%!)
  assert.equal(campA.conversionRates.sessionToProActivationPct, 50); // 1 / 2
  assert.equal(campA.conversionRates.verifiedPurchaseToProActivationPct, 33.33); // 1 / 3

  // Campaña camp_b: 1 sesión con clic, 0 compras
  const campB = attr.breakdowns.byCampaign.find((b) => b.campaign === 'camp_b');
  assert.equal(campB.conversionRates.sessionToVerifiedPurchasePct, 0);
  assert.equal(campB.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, 0);
  assert.equal(campB.conversionRates.verifiedPurchaseToProActivationPct, null);
});

// ============================================================================
// 11. Compras y activaciones pertenecientes a períodos diferentes (dateBasis !== 'visit')
// ============================================================================
test('11. Compras y activaciones de períodos distintos: diferencia periodVolumeRatios de conversionRates y exige misma población en verifiedPurchaseToProActivationPct', async () => {
  const sApril = 'bbbb1000-0000-4000-8000-000000000001'; // Visita 2026-04-20 -> Op 11001 comprada 2026-04-21, activada PRO 2026-05-03
  const sApril2 = 'bbbb1000-0000-4000-8000-000000000002'; // Visita 2026-04-28 -> Op 11002 comprada 2026-05-02, verificada 2026-05-03, SIN activación PRO
  const sMayVisit = 'bbbb1000-0000-4000-8000-000000000003'; // Visita 2026-05-02 con clic DreamHost, SIN compra

  const pool = createHostingBiMockPool({
    sessions: [
      makeSession({
        visit_session_id: sApril,
        visitor_id: 'v-1101',
        user_id: 1101,
        channel_code: 'facebook_ads',
        utm_campaign: 'camp_cross',
        outbound_clicks_count: 1,
        first_event_at: '2026-04-20 10:00:00'
      }),
      makeSession({
        visit_session_id: sApril2,
        visitor_id: 'v-1102',
        user_id: 1102,
        channel_code: 'facebook_ads',
        utm_campaign: 'camp_cross',
        outbound_clicks_count: 1,
        first_event_at: '2026-04-28 10:00:00'
      }),
      makeSession({
        visit_session_id: sMayVisit,
        visitor_id: 'v-1103',
        user_id: 1103,
        channel_code: 'facebook_ads',
        utm_campaign: 'camp_cross',
        outbound_clicks_count: 1,
        first_event_at: '2026-05-02 10:00:00'
      })
    ],
    frontendEvents: [
      {
        event_uid: 'fe-1103-click',
        event_name: 'hosting_outbound_click',
        event_source: 'frontend',
        event_status: 'active',
        occurred_at: '2026-05-02 10:02:00',
        visit_session_id: sMayVisit,
        element_key: 'outbound_hero',
        numeric_value: 120,
        metadata_json: JSON.stringify({ placement: 'hero' })
      }
    ],
    backendEvents: [
      // Op 11001: comprada en abril, verificada en abril, PRO activado en MAYO (período distinto!)
      makeDirectPurchaseEvent({
        opId: 11001,
        sessionId: sApril,
        userId: 1101,
        proSubId: 91101,
        purchaseDate: '2026-04-21',
        verifiedAt: '2026-04-22 10:00:00'
      }),
      makeDirectProEvent({
        opId: 11001,
        subId: 91101,
        sessionId: sApril,
        userId: 1101,
        purchaseDate: '2026-04-21',
        activatedAt: '2026-05-03 12:00:00'
      }),
      // Op 11002: visita en abril, comprada en MAYO, verificada en MAYO, SIN PRO vinculado
      makeDirectPurchaseEvent({
        opId: 11002,
        sessionId: sApril2,
        userId: 1102,
        proSubId: null,
        purchaseDate: '2026-05-02',
        verifiedAt: '2026-05-03 09:00:00'
      })
    ]
  });

  // 11a. dateBasis=purchase en 2026-05-01..2026-05-05:
  // - 1 sesión de visita en mayo (sMayVisit)
  // - 1 compra verificada en mayo (Op 11002, de visita de abril, SIN PRO)
  // - 0 activaciones PRO con fecha de compra en mayo
  const byPurchase = await getBiHostingFunnel(
    { from: '2026-05-01', to: '2026-05-05', dateBasis: 'purchase' },
    pool
  );
  assert.equal(byPurchase.summary.sessions, 1);
  assert.equal(byPurchase.summary.conversions.verifiedPurchases.directAttributed.total, 1);
  assert.equal(byPurchase.conversionRates.comparableVisitCohort, false);
  // Jamás presentar sesiones de mayo + compra de visita de abril como tasa de conversión
  assert.equal(byPurchase.conversionRates.sessionToVerifiedPurchasePct, null);
  assert.equal(byPurchase.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, null);
  assert.equal(byPurchase.conversionRates.sessionToProActivationPct, null);
  // Misma población de compras verificadas (Op 11002): 0 de 1 tiene PRO vinculado => 0%
  assert.equal(byPurchase.conversionRates.verifiedPurchaseToProActivationPct, 0);
  // Ratios de volumen del período explícitamente separados
  assert.equal(byPurchase.periodVolumeRatios.isTrueConversionRate, false);
  assert.equal(byPurchase.periodVolumeRatios.verifiedPurchasesToPeriodSessionsPct, 100);
  assert.equal(byPurchase.periodVolumeRatios.verifiedPurchasesToPeriodDreamhostClickSessionsPct, 100);
  assert.equal(byPurchase.periodVolumeRatios.proActivationsToPeriodVerifiedPurchasesPct, 0);

  // 11b. dateBasis=activation en 2026-05-01..2026-05-05:
  // - 1 sesión en mayo (sMayVisit), 0 compras en el corte, 1 activación PRO en mayo (de Op 11001 de abril!)
  const byActivation = await getBiHostingFunnel(
    { from: '2026-05-01', to: '2026-05-05', dateBasis: 'activation' },
    pool
  );
  assert.equal(byActivation.summary.sessions, 1);
  assert.equal(byActivation.summary.conversions.verifiedPurchases.directAttributed.total, 0);
  assert.equal(byActivation.summary.conversions.proActivations.directAttributed.total, 1);
  assert.equal(byActivation.conversionRates.sessionToVerifiedPurchasePct, null);
  assert.equal(byActivation.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, null);
  assert.equal(byActivation.conversionRates.sessionToProActivationPct, null);
  assert.equal(byActivation.conversionRates.verifiedPurchaseToProActivationPct, null);
  assert.equal(byActivation.periodVolumeRatios.isTrueConversionRate, false);
  assert.equal(byActivation.periodVolumeRatios.proActivationsToPeriodSessionsPct, 100);
  assert.equal(byActivation.periodVolumeRatios.proActivationsToPeriodVerifiedPurchasesPct, null);

  // 11c. Verificar la misma diferenciación en /hosting/attribution (resumen y segmentos)
  const attrByPurchase = await getBiHostingAttribution(
    { from: '2026-05-01', to: '2026-05-05', dateBasis: 'purchase' },
    pool
  );
  assert.equal(attrByPurchase.attributionSummary.conversionRates.comparableVisitCohort, false);
  assert.equal(attrByPurchase.attributionSummary.conversionRates.sessionToVerifiedPurchasePct, null);
  assert.equal(attrByPurchase.attributionSummary.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, null);
  assert.equal(attrByPurchase.attributionSummary.conversionRates.verifiedPurchaseToProActivationPct, 0);
  assert.equal(attrByPurchase.attributionSummary.periodVolumeRatios.isTrueConversionRate, false);
  assert.equal(attrByPurchase.attributionSummary.periodVolumeRatios.verifiedPurchasesToPeriodSessionsPct, 100);

  const fbSeg = attrByPurchase.breakdowns.byLandingChannel.find((b) => b.key === 'facebook_ads');
  assert.equal(fbSeg.conversionRates.sessionToVerifiedPurchasePct, null);
  assert.equal(fbSeg.conversionRates.dreamhostClickSessionToVerifiedPurchasePct, null);
  assert.equal(fbSeg.conversionRates.verifiedPurchaseToProActivationPct, 0);
  assert.equal(fbSeg.periodVolumeRatios.isTrueConversionRate, false);
  assert.equal(fbSeg.periodVolumeRatios.verifiedPurchasesToPeriodSessionsPct, 100);
});
