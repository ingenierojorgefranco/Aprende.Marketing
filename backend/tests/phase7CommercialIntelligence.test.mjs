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
 * Columnas reales extraídas de `backend/initDb.js` y `backend/hostingAnalyticsSchema.js`.
 * Cualquier consulta que referencie una columna inexistente (ej. `user_attribution.utm_source`
 * o `dreamhost_operations.verified_at`) debe fallar inmediatamente con ER_BAD_FIELD_ERROR,
 * replicando el comportamiento estricto de MySQL 8.0.46.
 */
const REAL_TABLE_COLUMNS = {
  users: new Set([
    'id', 'name', 'email', 'password_hash', 'role', 'survey_json', 'is_active',
    'public_subdomain', 'plan_limits', 'created_at', 'last_login_at',
    'stripe_customer_id', 'subscription_id', 'subscription_status'
  ]),
  user_attribution: new Set([
    'id', 'user_id', 'acquisition_channel', 'first_touch_channel', 'last_touch_channel',
    'last_paid_touch_channel', 'consent_status', 'consent_updated_at', 'consent_policy_version',
    'revoked_at',
    'first_utm_source', 'first_utm_medium', 'first_utm_campaign', 'first_utm_content',
    'first_utm_term', 'first_utm_id', 'first_campaign_id', 'first_adgroup_id', 'first_ad_id',
    'first_gclid', 'first_gbraid', 'first_wbraid', 'first_fbclid', 'first_landing_page',
    'first_referrer_domain', 'first_visit_at',
    'last_utm_source', 'last_utm_medium', 'last_utm_campaign', 'last_utm_content',
    'last_utm_term', 'last_utm_id', 'last_campaign_id', 'last_adgroup_id', 'last_ad_id',
    'last_gclid', 'last_gbraid', 'last_wbraid', 'last_fbclid', 'last_landing_page',
    'last_referrer_domain', 'last_visit_at',
    'last_paid_utm_source', 'last_paid_utm_medium', 'last_paid_utm_campaign', 'last_paid_utm_content',
    'last_paid_utm_term', 'last_paid_utm_id', 'last_paid_campaign_id', 'last_paid_adgroup_id',
    'last_paid_ad_id', 'last_paid_gclid', 'last_paid_gbraid', 'last_paid_wbraid',
    'last_paid_fbclid', 'last_paid_landing_page', 'last_paid_referrer_domain', 'last_paid_visit_at',
    'created_at', 'updated_at'
  ]),
  dreamhost_operations: new Set([
    'id', 'user_id', 'referral_code', 'reported_purchase_date', 'external_transaction_id',
    'estimated_commission', 'actual_commission', 'currency', 'purchase_verification_status',
    'commission_status', 'approved_at', 'paid_at', 'pro_activation_linked',
    'pro_subscription_id', 'pro_activation_note', 'notes', 'created_by_admin_id',
    'updated_by_admin_id', 'created_at', 'updated_at'
  ]),
  user_subscriptions: new Set([
    'id', 'user_id', 'plan_slug', 'status', 'hotmart_purchase_id', 'created_at',
    'subscriber_code', 'offer_code', 'expires_at', 'plan_name', 'periodicity',
    'price', 'plan_days', 'start_date', 'renewal_date', 'tracking_parameters'
  ]),
  plans: new Set([
    'id', 'name', 'slug', 'description', 'price_monthly', 'price_annual', 'currency',
    'stripe_price_id', 'hotmart_id', 'hotmart_offer', 'hotmart_checkout_mode',
    'hotmart_id_annual', 'hotmart_offer_annual', 'hotmart_checkout_mode_annual',
    'limits_config', 'ui_features', 'is_active', 'is_recommended', 'created_at'
  ]),
  hosting_visit_sessions: new Set([
    'id', 'visit_session_id', 'session_proof_hash', 'visitor_id', 'user_id', 'referral_code',
    'page_path', 'entry_source', 'landing_version', 'experiment_key', 'variant_key',
    'channel_code', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
    'campaign_id', 'adgroup_id', 'ad_id', 'has_ad_click_id', 'referrer_domain',
    'device_type', 'os_family', 'browser_family', 'viewport_bucket',
    'consent_analytics', 'consent_marketing', 'consent_policy_version', 'consent_revoked_at',
    'session_closed_at', 'is_authenticated_entry', 'video_started', 'max_video_progress_pct',
    'max_video_position_sec', 'effective_video_watch_sec', 'video_completed', 'max_section_depth',
    'cta_clicks_count', 'whatsapp_clicks_count', 'faq_opens_count', 'outbound_clicks_count',
    'first_event_at', 'last_event_at', 'first_received_at', 'last_received_at',
    'stitched_at', 'created_at', 'updated_at'
  ]),
  hosting_commercial_events: new Set([
    'id', 'event_uid', 'event_name', 'event_source', 'event_status', 'status_updated_at',
    'dedupe_key', 'occurred_at', 'received_at', 'client_occurred_at', 'timestamp_clamped',
    'reported_purchase_date', 'purchase_verified_at', 'pro_activated_at',
    'visit_session_id', 'visitor_id', 'user_id', 'referral_code', 'dreamhost_operation_id',
    'pro_subscription_id', 'page_path', 'landing_version', 'experiment_key', 'variant_key',
    'element_key', 'numeric_value', 'metadata_json', 'created_at'
  ])
};

const assertSqlUsesOnlyRealColumns = (normalizedSql) => {
  // 1. Extraer mapa de alias -> tabla desde FROM y JOIN
  const aliasToTable = new Map();
  const tableRegex = /\b(?:FROM|JOIN)\s+([a-z_][a-z0-9_]*)(?:\s+(?:AS\s+)?([a-z_][a-z0-9_]*))?/gi;
  const sqlKeywords = new Set(['WHERE', 'ON', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'ORDER', 'GROUP', 'LIMIT', 'AND', 'OR']);
  let match;
  let primaryTable = null;
  while ((match = tableRegex.exec(normalizedSql)) !== null) {
    const tableName = match[1].toLowerCase();
    const maybeAlias = match[2] ? match[2].toLowerCase() : null;
    if (!primaryTable) primaryTable = tableName;
    if (REAL_TABLE_COLUMNS[tableName]) {
      aliasToTable.set(tableName, tableName);
      if (maybeAlias && !sqlKeywords.has(maybeAlias.toUpperCase())) {
        aliasToTable.set(maybeAlias, tableName);
      }
    }
  }

  // 2. Validar todas las referencias calificadas `alias.columna`
  const qualifiedRegex = /\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi;
  while ((match = qualifiedRegex.exec(normalizedSql)) !== null) {
    const alias = match[1].toLowerCase();
    const col = match[2].toLowerCase();
    const tableName = aliasToTable.get(alias);
    if (tableName && REAL_TABLE_COLUMNS[tableName] && !REAL_TABLE_COLUMNS[tableName].has(col)) {
      const err = new Error(`Unknown column '${alias}.${col}' in 'field list' (table ${tableName})`);
      err.code = 'ER_BAD_FIELD_ERROR';
      err.errno = 1054;
      throw err;
    }
  }

  // 3. Validar columnas no calificadas en SELECT de una sola tabla
  if (primaryTable && REAL_TABLE_COLUMNS[primaryTable] && !/\bJOIN\b/i.test(normalizedSql)) {
    const selectMatch = /^SELECT\s+(.+?)\s+FROM\s+/i.exec(normalizedSql);
    if (selectMatch) {
      const selectClause = selectMatch[1];
      if (!selectClause.includes('*') && !/^COUNT\s*\(/i.test(selectClause.trim())) {
        const items = selectClause.split(',');
        for (const rawItem of items) {
          const item = rawItem.trim().replace(/\s+AS\s+[a-z_][a-z0-9_]*$/i, '').trim();
          if (/^[a-z_][a-z0-9_]*$/i.test(item)) {
            const col = item.toLowerCase();
            if (!REAL_TABLE_COLUMNS[primaryTable].has(col)) {
              const err = new Error(`Unknown column '${col}' in 'field list' (table ${primaryTable})`);
              err.code = 'ER_BAD_FIELD_ERROR';
              err.errno = 1054;
              throw err;
            }
          }
        }
      }
    }
  }
};

/**
 * Crea un mock pool parametrizado en memoria con validación estricta de columnas reales MySQL
 * para aislar las pruebas unitarias e integración del Centro de Inteligencia Comercial.
 */
const createMockDbPool = (fixtures) => {
  const queries = [];
  return {
    queries,
    query: async (sql, params = []) => {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      assertSqlUsesOnlyRealColumns(normalized);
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
      first_touch_channel: 'youtube_organic',
      last_touch_channel: 'youtube_organic',
      last_paid_touch_channel: null,
      consent_status: 'granted',
      revoked_at: null,
      first_utm_source: 'youtube',
      first_utm_medium: 'organic',
      first_utm_campaign: 'video_hosting_abril',
      first_referrer_domain: 'youtube.com',
      first_landing_page: '/register',
      last_utm_source: 'youtube',
      last_utm_medium: 'organic',
      last_utm_campaign: 'video_hosting_abril',
      last_referrer_domain: 'youtube.com',
      last_landing_page: '/register',
      last_paid_utm_source: null,
      last_paid_utm_medium: null,
      last_paid_utm_campaign: null,
      last_paid_referrer_domain: null,
      last_paid_landing_page: null,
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
      approved_at: '2026-05-15T10:00:00.000Z',
      paid_at: '2026-05-20T10:00:00.000Z',
      pro_activation_linked: 1,
      pro_subscription_id: 801,
      created_at: '2026-05-01T14:00:00.000Z',
      updated_at: '2026-05-25T18:00:00.000Z'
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
      approved_at: null,
      paid_at: null,
      pro_activation_linked: 0,
      pro_subscription_id: null,
      created_at: '2026-05-10T14:00:00.000Z',
      updated_at: '2026-05-18T12:00:00.000Z'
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
      created_at: '2026-05-04T12:00:00.000Z',
      updated_at: '2026-05-05T10:00:00.000Z'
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

test('5. Regression: individual intelligence strictly matches real MySQL schema, maps user_attribution touches, respects revocation, and never uses updated_at for purchaseVerifiedAt', async () => {
  const fixtures = sampleFixtures();

  // Caso A: usuario 101 con atribución orgánica (first_utm_*) y dos operaciones DreamHost:
  // - Op 501 tiene evento acreditado con purchase_verified_at = 2026-05-02T10:00:00.000Z y updated_at posterior (2026-05-25)
  // - Op 502 NO tiene evento con purchase_verified_at, aunque sí updated_at (2026-05-18) -> debe ser null
  const poolA = createMockDbPool(fixtures);
  const reportA = await getAdminUserCommercialIntelligence(101, {}, poolA);

  assert.equal(reportA.acquisition.originalAcquisition.channelCode, 'youtube_organic');
  assert.equal(reportA.acquisition.originalAcquisition.utmSource, 'youtube');
  assert.equal(reportA.acquisition.originalAcquisition.utmMedium, 'organic');
  assert.equal(reportA.acquisition.originalAcquisition.utmCampaign, 'video_hosting_abril');
  assert.equal(reportA.acquisition.originalAcquisition.referrerDomain, 'youtube.com');

  const op501 = reportA.commerce.operations.find((o) => o.operationId === 501);
  const op502 = reportA.commerce.operations.find((o) => o.operationId === 502);
  assert.equal(
    op501.purchaseVerifiedAt,
    '2026-05-02T10:00:00.000Z',
    'Debe conservar purchase_verified_at acreditado del evento, nunca updated_at'
  );
  assert.equal(
    op502.purchaseVerifiedAt,
    null,
    'Sin fecha de verificación acreditada debe devolver null y nunca inventar usando updated_at'
  );

  // Caso B: usuario con atribución de pago (`last_paid_*`) tiene prioridad sobre `first_*`
  fixtures.userAttribution.push({
    user_id: 202,
    acquisition_channel: 'youtube_ads',
    first_touch_channel: 'direct',
    last_touch_channel: 'youtube_ads',
    last_paid_touch_channel: 'youtube_ads',
    consent_status: 'granted',
    revoked_at: null,
    first_utm_source: 'organic_first',
    last_paid_utm_source: 'google_paid',
    last_paid_utm_medium: 'cpc',
    last_paid_utm_campaign: 'yt_pro_q2',
    last_paid_referrer_domain: 'youtube.com',
    created_at: '2026-04-05T10:00:00.000Z'
  });
  const poolB = createMockDbPool(fixtures);
  const reportB = await getAdminUserCommercialIntelligence(202, {}, poolB);
  assert.equal(reportB.acquisition.originalAcquisition.channelCode, 'youtube_ads');
  assert.equal(reportB.acquisition.originalAcquisition.utmSource, 'google_paid');
  assert.equal(reportB.acquisition.originalAcquisition.utmMedium, 'cpc');
  assert.equal(reportB.acquisition.originalAcquisition.utmCampaign, 'yt_pro_q2');

  // Caso C: usuario con consentimiento revocado (`revoked_at` presente) -> oculta canal y UTMs
  fixtures.userAttribution.push({
    user_id: 303,
    acquisition_channel: 'facebook_ads',
    last_paid_touch_channel: 'facebook_ads',
    consent_status: 'granted',
    revoked_at: '2026-04-12T00:00:00.000Z',
    last_paid_utm_source: 'fb_secret',
    last_paid_utm_campaign: 'fb_secret_camp',
    created_at: '2026-04-10T10:00:00.000Z'
  });
  const poolC = createMockDbPool(fixtures);
  const reportC = await getAdminUserCommercialIntelligence(303, {}, poolC);
  assert.equal(reportC.acquisition.originalAcquisition.channelCode, 'unknown');
  assert.equal(reportC.acquisition.originalAcquisition.utmSource, null);
  assert.equal(reportC.acquisition.originalAcquisition.utmCampaign, null);
  assert.equal(reportC.acquisition.originalAcquisition.referrerDomain, null);

  // Confirmar que nuestro validador estricto realmente rechaza columnas inexistentes del bug original
  assert.throws(
    () => assertSqlUsesOnlyRealColumns('SELECT utm_source FROM user_attribution WHERE user_id = ?'),
    { code: 'ER_BAD_FIELD_ERROR' }
  );
  assert.throws(
    () => assertSqlUsesOnlyRealColumns('SELECT id, verified_at FROM dreamhost_operations WHERE user_id = ?'),
    { code: 'ER_BAD_FIELD_ERROR' }
  );
});
