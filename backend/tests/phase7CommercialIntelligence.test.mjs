import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import { getAdminUserCommercialIntelligence } from '../adminCommercialIntelligenceService.js';
import { getBiHostingFunnel, getBiHostingEngagement, getBiHostingAttribution } from '../biHostingService.js';
import { createOptionalAuthMiddleware, adminMiddleware } from '../authMiddleware.js';
import { JWT_SECRET, JWT_ALGORITHM } from '../jwtConfig.js';
import { BiValidationError } from '../biReportingService.js';

/**
 * Crea un mock pool parametrizado en memoria para aislar las pruebas unitarias e integración
 * del Centro de Inteligencia Comercial (global e individual).
 */
const createMockDbPool = (fixtures) => {
  const queries = [];
  return {
    queries,
    query: async (sql, params = []) => {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ sql: normalized, params });

      // 1. Consulta de usuario individual o verificación JWT authMiddleware
      if (
        normalized.startsWith('SELECT id, name, email, role, subscription_status') ||
        normalized.startsWith('SELECT id, email, role, is_active FROM users')
      ) {
        const uid = Number(params[0]);
        const user = (fixtures.users || []).find((u) => Number(u.id) === uid);
        return [user ? [user] : []];
      }

      // 2. Atribución original
      if (normalized.includes('FROM user_attribution')) {
        const uid = Number(params[0]);
        const rows = (fixtures.userAttribution || []).filter((r) => Number(r.user_id) === uid);
        return [rows];
      }

      // 3. Operaciones DreamHost
      if (normalized.includes('FROM dreamhost_operations')) {
        const uid = Number(params[0]);
        const rows = (fixtures.dreamhostOperations || []).filter((r) => Number(r.user_id) === uid);
        return [rows];
      }

      // 4. Suscripciones
      if (normalized.includes('FROM user_subscriptions')) {
        const uid = Number(params[0]);
        const rows = (fixtures.subscriptions || []).filter((r) => Number(r.user_id) === uid);
        return [rows];
      }

      // 5. Conteo de sesiones revocadas / sin consentimiento
      if (normalized.includes('SELECT COUNT(*) AS cnt FROM hosting_visit_sessions')) {
        const uid = normalized.includes('WHERE user_id = ?') ? Number(params[0]) : null;
        const cnt = (fixtures.sessions || []).filter((s) => {
          if (uid !== null && Number(s.user_id) !== uid) return false;
          return Number(s.consent_analytics) === 0 || s.consent_revoked_at !== null;
        }).length;
        return [[{ cnt }]];
      }

      // 6. Sesiones acreditadas (individual o global BI)
      if (normalized.includes('FROM hosting_visit_sessions')) {
        if (normalized.includes('WHERE user_id = ?')) {
          const uid = Number(params[0]);
          const rows = (fixtures.sessions || [])
            .filter(
              (s) =>
                Number(s.user_id) === uid &&
                Number(s.consent_analytics) === 1 &&
                (s.consent_revoked_at === null || s.consent_revoked_at === undefined)
            )
            .sort((a, b) => String(b.first_event_at).localeCompare(String(a.first_event_at)));
          return [rows];
        }
        // Global BI dataset
        const rows = (fixtures.sessions || []).filter(
          (s) => Number(s.consent_analytics) === 1 && (s.consent_revoked_at === null || s.consent_revoked_at === undefined)
        );
        return [rows];
      }

      // 7. Eventos frontend (individual o global BI)
      if (normalized.includes("e.event_source = 'frontend'")) {
        if (normalized.includes('WHERE s.user_id = ?')) {
          const uid = Number(params[0]);
          const validSids = new Set(
            (fixtures.sessions || [])
              .filter(
                (s) =>
                  Number(s.user_id) === uid &&
                  Number(s.consent_analytics) === 1 &&
                  (s.consent_revoked_at === null || s.consent_revoked_at === undefined)
              )
              .map((s) => s.visit_session_id)
          );
          const rows = (fixtures.frontendEvents || [])
            .filter((e) => validSids.has(e.visit_session_id) && (e.event_status || 'active') === 'active')
            .sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)));
          return [rows];
        }
        return [fixtures.frontendEvents || []];
      }

      // 8. Eventos backend (individual o global BI)
      if (normalized.includes("e.event_source = 'backend'")) {
        if (normalized.includes('WHERE e.user_id = ?')) {
          const uid = Number(params[0]);
          const rows = (fixtures.backendEvents || []).filter(
            (e) => Number(e.user_id) === uid && (e.event_status || 'active') === 'active'
          );
          return [rows];
        }
        return [fixtures.backendEvents || []];
      }

      return [[]];
    }
  };
};

const sampleFixtures = () => ({
  users: [
    {
      id: 1,
      name: 'Admin Principal',
      email: 'admin@example.com',
      role: 'admin',
      is_active: 1,
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planSlug: 'pro_annual', planName: 'Plan PRO' }),
      created_at: '2026-01-01T10:00:00.000Z'
    },
    {
      id: 101,
      name: 'Ana Comercial',
      email: 'ana@example.com',
      role: 'user',
      is_active: 1,
      subscription_status: 'active',
      plan_limits: JSON.stringify({ planSlug: 'pro_annual', planName: 'Plan PRO' }),
      created_at: '2026-04-01T10:00:00.000Z'
    },
    {
      id: 202,
      name: 'Carlos Otro',
      email: 'carlos@example.com',
      role: 'user',
      is_active: 1,
      subscription_status: 'free',
      plan_limits: JSON.stringify({ planSlug: 'starter', planName: 'Plan Gratuito' }),
      created_at: '2026-04-05T10:00:00.000Z'
    },
    {
      id: 303,
      name: 'Lucia Sin Visitas',
      email: 'lucia@example.com',
      role: 'user',
      is_active: 1,
      subscription_status: 'free',
      plan_limits: JSON.stringify({ planSlug: 'starter', planName: 'Plan Gratuito' }),
      created_at: '2026-04-10T10:00:00.000Z'
    }
  ],
  userAttribution: [
    {
      user_id: 101,
      acquisition_channel: 'youtube_organic',
      consent_status: 'granted',
      utm_source: 'youtube',
      utm_medium: 'organic',
      utm_campaign: 'video_hosting_abril',
      referrer_domain: 'youtube.com',
      landing_page: '/register',
      created_at: '2026-04-01T10:00:00.000Z'
    }
  ],
  sessions: [
    {
      visit_session_id: 'sess-101-auth-0001',
      session_proof_hash: 'SECRET_PROOF_HASH_MUST_NEVER_BE_EXPOSED',
      visitor_id: 'vis-101-a',
      user_id: 101,
      page_path: '/hosting',
      entry_source: 'dashboard_banner',
      landing_version: 'v2_pro_offer_video_right',
      channel_code: 'google_ads_unspecified',
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'camp_pro_mayo',
      campaign_id: 'cmp_123',
      device_type: 'desktop',
      os_family: 'macOS',
      browser_family: 'Chrome',
      viewport_bucket: 'lg',
      consent_analytics: 1,
      consent_marketing: 1,
      consent_revoked_at: null,
      is_authenticated_entry: 1,
      video_started: 1,
      max_video_progress_pct: 100,
      effective_video_watch_sec: 185,
      video_completed: 1,
      max_section_depth: 5,
      cta_clicks_count: 1,
      whatsapp_clicks_count: 1,
      faq_opens_count: 1,
      outbound_clicks_count: 1,
      first_event_at: '2026-05-01T12:00:00.000Z',
      last_event_at: '2026-05-01T12:10:00.000Z',
      stitched_at: null
    },
    {
      visit_session_id: 'sess-101-stitched-0002',
      session_proof_hash: 'SECRET_PROOF_HASH_2',
      visitor_id: 'vis-101-a',
      user_id: 101,
      page_path: '/oferta',
      entry_source: 'direct',
      landing_version: 'v2_pro_offer_video_right',
      channel_code: 'direct',
      utm_campaign: 'secret_should_hide_without_marketing_consent',
      device_type: 'mobile',
      consent_analytics: 1,
      consent_marketing: 0,
      consent_revoked_at: null,
      is_authenticated_entry: 0,
      video_started: 1,
      max_video_progress_pct: 50,
      effective_video_watch_sec: 45,
      video_completed: 0,
      max_section_depth: 2,
      cta_clicks_count: 0,
      whatsapp_clicks_count: 0,
      faq_opens_count: 0,
      outbound_clicks_count: 0,
      first_event_at: '2026-05-02T15:00:00.000Z',
      last_event_at: '2026-05-02T15:05:00.000Z',
      stitched_at: '2026-05-02T15:04:00.000Z'
    },
    // Sesión revocada de usuario 101 (debe excluirse y contarse en excludedRevokedSessionsCount)
    {
      visit_session_id: 'sess-101-revoked-0003',
      session_proof_hash: 'SECRET_REVOKED',
      visitor_id: 'vis-101-rev',
      user_id: 101,
      page_path: '/hosting',
      channel_code: 'meta_ads',
      device_type: 'mobile',
      consent_analytics: 1,
      consent_marketing: 1,
      consent_revoked_at: '2026-05-03T09:00:00.000Z',
      is_authenticated_entry: 1,
      first_event_at: '2026-05-03T08:00:00.000Z',
      last_event_at: '2026-05-03T08:05:00.000Z'
    },
    // Sesión de OTRO usuario (202) que nunca debe filtrarse en el reporte de 101
    {
      visit_session_id: 'sess-202-isolated-9999',
      session_proof_hash: 'SECRET_202',
      visitor_id: 'vis-202',
      user_id: 202,
      page_path: '/hosting',
      channel_code: 'tiktok',
      device_type: 'mobile',
      consent_analytics: 1,
      consent_marketing: 1,
      consent_revoked_at: null,
      is_authenticated_entry: 1,
      first_event_at: '2026-05-04T10:00:00.000Z',
      last_event_at: '2026-05-04T10:02:00.000Z'
    }
  ],
  frontendEvents: [
    {
      id: 1,
      event_uid: 'ev-101-pv',
      event_name: 'hosting_page_view',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01T12:00:00.000Z',
      visit_session_id: 'sess-101-auth-0001',
      page_path: '/hosting',
      element_key: null,
      numeric_value: null,
      metadata_json: JSON.stringify({})
    },
    {
      id: 2,
      event_uid: 'ev-101-sec-hero',
      event_name: 'hosting_section_view',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01T12:00:05.000Z',
      visit_session_id: 'sess-101-auth-0001',
      page_path: '/hosting',
      element_key: 'hero',
      numeric_value: 1,
      metadata_json: JSON.stringify({ sectionOrder: 1, timeSinceEntrySec: 5 })
    },
    {
      id: 3,
      event_uid: 'ev-101-vid-start',
      event_name: 'hosting_video_start',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01T12:01:00.000Z',
      visit_session_id: 'sess-101-auth-0001',
      page_path: '/hosting',
      element_key: 'hero_main_video',
      numeric_value: 200,
      metadata_json: JSON.stringify({ placement: 'hero_main_video', videoId: 'ytHero1', durationSec: 200 })
    },
    {
      id: 4,
      event_uid: 'ev-101-vid-complete',
      event_name: 'hosting_video_complete',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01T12:04:05.000Z',
      visit_session_id: 'sess-101-auth-0001',
      page_path: '/hosting',
      element_key: 'hero_main_video',
      numeric_value: 100,
      metadata_json: JSON.stringify({ placement: 'hero_main_video', effectiveWatchSec: 185, durationSec: 200 })
    },
    {
      id: 5,
      event_uid: 'ev-101-dh-click',
      event_name: 'hosting_outbound_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01T12:05:00.000Z',
      visit_session_id: 'sess-101-auth-0001',
      page_path: '/hosting',
      element_key: 'hero_activate_pro',
      numeric_value: null,
      metadata_json: JSON.stringify({ placement: 'hero', linkMode: 'personalized' })
    },
    {
      id: 6,
      event_uid: 'ev-101-wa-click',
      event_name: 'hosting_whatsapp_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01T12:06:00.000Z',
      visit_session_id: 'sess-101-auth-0001',
      page_path: '/hosting',
      element_key: 'hero_whatsapp_doubts',
      numeric_value: null,
      metadata_json: JSON.stringify({ placement: 'hero', intent: 'doubts' })
    },
    {
      id: 7,
      event_uid: 'ev-101-faq-2',
      event_name: 'hosting_faq_open',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-01T12:07:00.000Z',
      visit_session_id: 'sess-101-auth-0001',
      page_path: '/hosting',
      element_key: 'faq-2',
      numeric_value: 2,
      metadata_json: JSON.stringify({ faqIndex: 2 })
    },
    {
      id: 8,
      event_uid: 'ev-101-modal-vid',
      event_name: 'hosting_video_progress',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-02T15:02:00.000Z',
      visit_session_id: 'sess-101-stitched-0002',
      page_path: '/oferta',
      element_key: 'purchase_guide_modal_video',
      numeric_value: 50,
      metadata_json: JSON.stringify({ placement: 'purchase_guide_modal_video', milestonePct: 50, effectiveWatchSec: 45, durationSec: 90 })
    },
    // Evento de sesión revocada (NO debe aparecer)
    {
      id: 9,
      event_uid: 'ev-101-revoked',
      event_name: 'hosting_outbound_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-03T08:02:00.000Z',
      visit_session_id: 'sess-101-revoked-0003',
      page_path: '/hosting',
      element_key: 'revoked_button',
      metadata_json: JSON.stringify({ placement: 'hero', linkMode: 'generic' })
    },
    // Evento del usuario 202 (NO debe aparecer para usuario 101)
    {
      id: 10,
      event_uid: 'ev-202-leak-test',
      event_name: 'hosting_outbound_click',
      event_source: 'frontend',
      event_status: 'active',
      occurred_at: '2026-05-04T10:01:00.000Z',
      visit_session_id: 'sess-202-isolated-9999',
      page_path: '/hosting',
      element_key: 'user_202_button',
      metadata_json: JSON.stringify({ placement: 'hero', linkMode: 'generic' })
    }
  ],
  dreamhostOperations: [
    {
      id: 501,
      user_id: 101,
      referral_code: 'amref_111111111111',
      reported_purchase_date: '2026-05-01',
      estimated_commission: 65,
      actual_commission: 65,
      currency: 'USD',
      purchase_verification_status: 'verified',
      commission_status: 'paid',
      verified_at: '2026-05-02T10:00:00.000Z',
      approved_at: '2026-05-15T10:00:00.000Z',
      paid_at: '2026-05-20T10:00:00.000Z',
      pro_activation_linked: 1,
      pro_subscription_id: 801,
      created_at: '2026-05-01T14:00:00.000Z'
    },
    {
      id: 502,
      user_id: 101,
      referral_code: 'amref_111111111111',
      reported_purchase_date: '2026-05-10',
      estimated_commission: 55,
      actual_commission: null,
      currency: 'EUR',
      purchase_verification_status: 'verified',
      commission_status: 'pending',
      verified_at: '2026-05-11T09:00:00.000Z',
      approved_at: null,
      paid_at: null,
      pro_activation_linked: 0,
      pro_subscription_id: null,
      created_at: '2026-05-10T14:00:00.000Z'
    },
    // Operación del usuario 202 (debe aislarse)
    {
      id: 999,
      user_id: 202,
      reported_purchase_date: '2026-05-04',
      estimated_commission: 999,
      currency: 'USD',
      purchase_verification_status: 'verified',
      commission_status: 'paid',
      verified_at: '2026-05-05T10:00:00.000Z',
      created_at: '2026-05-04T12:00:00.000Z'
    }
  ],
  subscriptions: [
    {
      id: 801,
      user_id: 101,
      plan_slug: 'pro_annual',
      plan_name: 'Plan PRO',
      status: 'active',
      start_date: '2026-05-02T10:30:00.000Z',
      renewal_date: '2027-05-02T10:30:00.000Z',
      created_at: '2026-05-02T10:30:00.000Z'
    }
  ],
  backendEvents: [
    {
      id: 1001,
      event_uid: 'dh-purchase-501',
      event_name: 'dreamhost_purchase_confirmed',
      event_source: 'backend',
      event_status: 'active',
      occurred_at: '2026-05-01T14:00:00.000Z',
      reported_purchase_date: '2026-05-01',
      purchase_verified_at: '2026-05-02T10:00:00.000Z',
      visit_session_id: 'sess-101-auth-0001',
      user_id: 101,
      dreamhost_operation_id: 501,
      dh_currency: 'USD',
      dh_commission_status: 'paid',
      dh_estimated_commission: 65,
      dh_actual_commission: 65,
      dh_verification_status: 'verified',
      metadata_json: JSON.stringify({
        isVerifiedLandingConversion: true,
        attributionMatchMethod: 'direct_outbound_click_referral_code',
        attributionConfidence: 'high',
        outboundClickEventUid: 'ev-101-dh-click'
      })
    },
    // Duplicado histórico de la misma operación 501 (debe deduplicarse)
    {
      id: 1002,
      event_uid: 'dh-purchase-501-dup',
      event_name: 'dreamhost_purchase_confirmed',
      event_source: 'backend',
      event_status: 'active',
      occurred_at: '2026-05-01T14:05:00.000Z',
      reported_purchase_date: '2026-05-01',
      purchase_verified_at: '2026-05-02T10:00:00.000Z',
      visit_session_id: 'sess-101-auth-0001',
      user_id: 101,
      dreamhost_operation_id: 501,
      dh_currency: 'USD',
      dh_commission_status: 'paid',
      dh_estimated_commission: 65,
      dh_actual_commission: 65,
      dh_verification_status: 'verified',
      metadata_json: JSON.stringify({
        isVerifiedLandingConversion: true,
        attributionMatchMethod: 'direct_outbound_click_referral_code',
        attributionConfidence: 'high'
      })
    },
    {
      id: 1003,
      event_uid: 'pro-act-801',
      event_name: 'hosting_pro_activated',
      event_source: 'backend',
      event_status: 'active',
      occurred_at: '2026-05-02T10:30:00.000Z',
      pro_activated_at: '2026-05-02T10:30:00.000Z',
      visit_session_id: 'sess-101-auth-0001',
      user_id: 101,
      dreamhost_operation_id: 501,
      pro_subscription_id: 801,
      metadata_json: JSON.stringify({
        isVerifiedLandingConversion: true,
        linkageType: 'explicit_operation_link',
        attributionConfidence: 'high',
        planSlug: 'pro_annual'
      })
    }
  ]
});

test('1. Individual user intelligence strictly isolates user data, enforces consent/revocation, hides secrets and separates currencies', async () => {
  const pool = createMockDbPool(sampleFixtures());
  const report = await getAdminUserCommercialIntelligence(101, {}, pool);

  assert.ok(report, 'Debe devolver informe para usuario existente');
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('SECRET_PROOF_HASH'), false, 'Nunca debe exponer session_proof_hash');
  assert.equal(serialized.includes('sess-202-isolated-9999'), false, 'Nunca debe filtrar sesiones de otro usuario');
  assert.equal(serialized.includes('user_202_button'), false, 'Nunca debe filtrar eventos de otro usuario');
  assert.equal(serialized.includes('revoked_button'), false, 'Nunca debe mostrar telemetría de sesiones revocadas');
  assert.equal(serialized.includes('secret_should_hide_without_marketing_consent'), false, 'Debe ocultar campaña sin consentimiento marketing');

  assert.equal(report.summary.hasRecordedActivity, true);
  assert.equal(report.summary.totalSessions, 2, 'Solo las 2 sesiones acreditadas (excluye la revocada)');
  assert.equal(report.dataQuality.excludedRevokedSessionsCount, 1);
  assert.equal(report.acquisition.sessionOriginBreakdown.authenticatedEntrySessions, 1);
  assert.equal(report.acquisition.sessionOriginBreakdown.stitchedSessions, 1);
  assert.equal(report.acquisition.originalAcquisition.channelCode, 'youtube_organic');

  // Vídeos independientes
  const heroVid = report.videos.find((v) => v.placement === 'hero_main_video');
  const modalVid = report.videos.find((v) => v.placement === 'purchase_guide_modal_video');
  assert.equal(heroVid.playCount, 1);
  assert.equal(heroVid.completionsCount, 1);
  assert.equal(modalVid.milestonesReached.pct50, true);
  assert.equal(modalVid.completionsCount, 0);

  // Separación estricta por moneda (USD y EUR separados)
  assert.equal(report.summary.commissionsByCurrency.length, 2);
  const usd = report.summary.commissionsByCurrency.find((c) => c.currency === 'USD');
  const eur = report.summary.commissionsByCurrency.find((c) => c.currency === 'EUR');
  assert.equal(usd.paid.amount, 65);
  assert.equal(eur.pending.amount, 55);

  // Deduplicación en timeline (la operación 501 duplicada solo cuenta 1 vez)
  const purchaseEvents = report.timeline.items.filter((i) => i.eventName === 'dreamhost_purchase_confirmed');
  assert.equal(purchaseEvents.length, 1);

  // Indicadores descriptivos factuales (sin scores)
  const codes = report.descriptiveIndicators.map((i) => i.code);
  assert.ok(codes.includes('offer_visited'));
  assert.ok(codes.includes('returning_visits'));
  assert.ok(codes.includes('video_completed'));
  assert.ok(codes.includes('dreamhost_click_recorded'));
  assert.ok(codes.includes('purchase_verified'));
  assert.ok(codes.includes('pro_plan_activated'));
});

test('2. Individual user intelligence handles empty user cleanly without assuming never visited, and returns null for unknown user', async () => {
  const pool = createMockDbPool(sampleFixtures());

  const emptyReport = await getAdminUserCommercialIntelligence(303, {}, pool);
  assert.ok(emptyReport);
  assert.equal(emptyReport.summary.hasRecordedActivity, false);
  assert.equal(emptyReport.summary.totalSessions, 0);
  assert.equal(emptyReport.descriptiveIndicators[0].code, 'no_recorded_visits');
  assert.match(emptyReport.dataQuality.noActivityNotice, /anónima|consentimiento/i);

  const missingUser = await getAdminUserCommercialIntelligence(999999, {}, pool);
  assert.equal(missingUser, null);
});

test('3. Individual user intelligence supports server-side pagination and timeline filters (eventType, pagePath, sessionId, dates)', async () => {
  const pool = createMockDbPool(sampleFixtures());

  const filtered = await getAdminUserCommercialIntelligence(
    101,
    {
      sessionsPage: 1,
      sessionsPageSize: 1,
      timelinePage: 1,
      timelinePageSize: 5,
      pagePath: '/oferta',
      sessionId: 'sess-101-stitched-0002'
    },
    pool
  );

  assert.equal(filtered.sessions.items.length, 1);
  assert.equal(filtered.sessions.pagination.total, 2);
  assert.equal(filtered.sessions.pagination.totalPages, 2);
  assert.equal(filtered.timeline.items.length, 1);
  assert.equal(filtered.timeline.items[0].eventName, 'hosting_video_progress');
  assert.equal(filtered.timeline.items[0].pagePath, '/oferta');
});

test('4. Admin HTTP endpoints enforce 401 without JWT, 403 for non-admin, 200 with Cache-Control no-store for admin, and 400 on invalid params', async () => {
  const mockPool = createMockDbPool(sampleFixtures());
  const app = express();
  const router = express.Router();
  const optionalAuthWithMock = createOptionalAuthMiddleware({ dbPool: mockPool });
  const strictAuthWithMock = (req, res, next) => {
    optionalAuthWithMock(req, res, (err) => {
      if (err) return next(err);
      if (!req.user) return res.status(401).json({ error: 'Token no proporcionado' });
      return next();
    });
  };
  router.use(strictAuthWithMock);
  router.use(adminMiddleware);

  const handleErr = (res, err) => {
    if (err instanceof BiValidationError) {
      return res.status(400).json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: 'internal' });
  };

  router.get('/commercial-intelligence/hosting/funnel', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    try {
      res.json(await getBiHostingFunnel(req.query, mockPool));
    } catch (e) {
      handleErr(res, e);
    }
  });
  router.get('/commercial-intelligence/hosting/engagement', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    try {
      res.json(await getBiHostingEngagement(req.query, mockPool));
    } catch (e) {
      handleErr(res, e);
    }
  });
  router.get('/commercial-intelligence/hosting/attribution', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    try {
      res.json(await getBiHostingAttribution(req.query, mockPool));
    } catch (e) {
      handleErr(res, e);
    }
  });
  router.get('/users/:id/commercial-intelligence', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    try {
      const data = await getAdminUserCommercialIntelligence(req.params.id, req.query, mockPool);
      if (!data) return res.status(404).json({ error: 'Usuario no encontrado', code: 'USER_NOT_FOUND' });
      res.json(data);
    } catch (e) {
      handleErr(res, e);
    }
  });

  app.use('/api/admin', router);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}/api/admin`;

    const userToken = jwt.sign({ id: 101, email: 'ana@example.com', role: 'user' }, JWT_SECRET, {
      algorithm: JWT_ALGORITHM,
      expiresIn: '1h'
    });
    const adminToken = jwt.sign({ id: 1, email: 'admin@example.com', role: 'admin' }, JWT_SECRET, {
      algorithm: JWT_ALGORITHM,
      expiresIn: '1h'
    });

    // 401 sin token
    for (const path of [
      '/commercial-intelligence/hosting/funnel',
      '/commercial-intelligence/hosting/engagement',
      '/commercial-intelligence/hosting/attribution',
      '/users/101/commercial-intelligence'
    ]) {
      const r401 = await fetch(`${baseUrl}${path}`);
      assert.equal(r401.status, 401, `${path} debe devolver 401 sin token`);

      const r403 = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${userToken}` } });
      assert.equal(r403.status, 403, `${path} debe devolver 403 para rol user`);

      const r200 = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${adminToken}` } });
      assert.equal(r200.status, 200, `${path} debe devolver 200 para rol admin`);
      assert.equal(r200.headers.get('cache-control'), 'no-store, private');
      const body = await r200.json();
      assert.ok(body.meta);
    }

    // 400 con parámetro inválido
    const r400 = await fetch(`${baseUrl}/commercial-intelligence/hosting/funnel?from=invalid-date`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(r400.status, 400);

    // 404 para usuario inexistente
    const r404 = await fetch(`${baseUrl}/users/999999/commercial-intelligence`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(r404.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
