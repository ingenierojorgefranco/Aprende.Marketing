import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';

import {
  getBiAuthConfig,
  verifyBiServiceToken,
  resetBiRateLimitStore
} from '../biAuthMiddleware.js';
import {
  aggregateDreamhostFinancialsByCurrency,
  isDreamhostOperationCollected,
  computeElapsedHours,
  computeElapsedCalendarDays,
  computeTimingStats,
  BI_MAX_LIMIT
} from '../biReportingService.js';
import { createBiRouter } from '../routes/biRoutes.js';

const VALID_SERVICE_TOKEN = `bi_srv_${crypto.randomBytes(24).toString('hex')}`;

/**
 * Datos sintéticos controlados con trampas explícitas de PII, contraseñas, click IDs,
 * notas libres, comisiones no cobradas y multimoneda para demostrar que NINGÚN dato
 * prohibido se filtra y que todos los cálculos financieros/analíticos son exactos.
 */
const PII_TRAPS = [
  'ana.youtube@example.com',
  'carlos.meta@example.com',
  'diana.organic@example.com',
  'admin.owner@aprende.marketing',
  '+573001112233',
  '3109876543',
  'Ana María Secreta',
  'Carlos Pérez Privado',
  '$2b$10$FakeBcryptPasswordHashShouldNeverLeak',
  'GCLID_SECRET_999111',
  'GBRAID_SECRET_888222',
  'WBRAID_SECRET_777333',
  'FBCLID_SECRET_666444',
  'Nota privada con teléfono +573146270784 y correo privado@test.com',
  'Texto privado de landing del usuario'
];

const MOCK_USER_ROWS = [
  {
    user_id: 101,
    user_role: 'user',
    is_active: 1,
    // Campos PII que JAMÁS deben salir en respuestas aunque existieran en BD
    email: 'ana.youtube@example.com',
    name: 'Ana María Secreta',
    password_hash: '$2b$10$FakeBcryptPasswordHashShouldNeverLeak',
    plan_limits: JSON.stringify({ plan: 'pro_anual' }),
    subscription_status: 'active',
    user_created_at: '2026-03-01T10:00:00.000Z',
    last_login_at: '2026-03-10T12:00:00.000Z',
    has_attribution_row: 101,
    acquisition_channel: 'youtube_ads',
    first_touch_channel: 'youtube_ads',
    last_touch_channel: 'whatsapp',
    last_paid_touch_channel: 'youtube_ads',
    consent_status: 'granted',
    consent_updated_at: '2026-03-01T09:58:00.000Z',
    consent_policy_version: 'v1',
    revoked_at: null,
    first_utm_source: 'youtube',
    first_utm_medium: 'paid_video',
    first_utm_campaign: 'yt_funnel_pro_2026',
    first_utm_content: 'video_hook_01',
    first_utm_term: null,
    first_utm_id: 'yt_100',
    first_campaign_id: 'cmp_yt_01',
    first_adgroup_id: 'adg_yt_01',
    first_ad_id: 'ad_yt_01',
    first_gclid: 'GCLID_SECRET_999111',
    first_gbraid: 'GBRAID_SECRET_888222',
    first_wbraid: 'WBRAID_SECRET_777333',
    first_fbclid: null,
    first_landing_page: '/registro',
    first_referrer_domain: 'youtube.com',
    first_visit_at: '2026-03-01T09:55:00.000Z',
    last_utm_source: 'whatsapp',
    last_utm_medium: 'referral',
    last_utm_campaign: null,
    last_utm_content: null,
    last_utm_term: null,
    last_utm_id: null,
    last_campaign_id: null,
    last_adgroup_id: null,
    last_ad_id: null,
    last_landing_page: '/hosting',
    last_referrer_domain: 'wa.me',
    last_visit_at: '2026-03-03T10:00:00.000Z',
    last_paid_utm_source: 'youtube',
    last_paid_utm_medium: 'paid_video',
    last_paid_utm_campaign: 'yt_funnel_pro_2026',
    last_paid_utm_content: 'video_hook_01',
    last_paid_utm_term: null,
    last_paid_utm_id: 'yt_100',
    last_paid_campaign_id: 'cmp_yt_01',
    last_paid_adgroup_id: 'adg_yt_01',
    last_paid_ad_id: 'ad_yt_01',
    last_paid_landing_page: '/registro',
    last_paid_referrer_domain: 'youtube.com',
    last_paid_visit_at: '2026-03-01T09:55:00.000Z',
    uca_registered_at: '2026-03-01T10:00:00.000Z',
    survey_completed_at: '2026-03-01T10:30:00.000Z',
    first_project_at: '2026-03-01T11:00:00.000Z',
    first_project_mode: 'created',
    first_strategy_configured_at: '2026-03-01T12:00:00.000Z',
    first_strategy_source: 'manual_generate',
    first_landing_created_at: '2026-03-02T10:00:00.000Z',
    first_reel_generated_at: '2026-03-02T11:00:00.000Z',
    first_carousel_generated_at: null,
    first_article_generated_at: null,
    free_plan_limit_reached_at: '2026-03-02T14:00:00.000Z',
    free_plan_limit_resource: 'landings',
    free_plan_limit_hits: 2,
    free_plan_limit_last_at: '2026-03-02T16:00:00.000Z',
    personalized_support_accessed_at: '2026-03-03T10:00:00.000Z',
    personalized_support_channel: 'hosting_offer_page',
    personalized_support_hits: 1,
    personalized_support_last_at: '2026-03-03T10:00:00.000Z',
    pro_activated_at: '2026-03-04T10:00:00.000Z', // Exactamente 72 horas (3 días) después del registro
    pro_activation_source: 'admin_manual',
    pro_plan_slug: 'pro_anual',
    last_relevant_activity_at: '2026-03-10T12:00:00.000Z',
    last_relevant_activity_type: 'pro_activated',
    whatsapp_external_id: '132', // ID interno numérico permitido
    whatsapp_linked_at: '2026-03-03T11:00:00.000Z',
    dreamhost_referral_code: 'amref_112233445566',
    dreamhost_referral_created_at: '2026-03-03T11:00:00.000Z',
    commercial_note: 'Nota privada con teléfono +573146270784 y correo privado@test.com',
    first_pro_sub_at: '2026-03-04T10:00:00.000Z',
    has_active_pro_sub: 1,
    latest_pro_plan_slug: 'pro_anual'
  },
  {
    user_id: 102,
    user_role: 'user',
    is_active: 1,
    email: 'carlos.meta@example.com',
    name: 'Carlos Pérez Privado',
    password_hash: '$2b$10$FakeBcryptPasswordHashShouldNeverLeak',
    plan_limits: JSON.stringify({ plan: 'starter' }),
    subscription_status: null,
    user_created_at: '2026-03-02T08:00:00.000Z',
    last_login_at: '2026-03-05T09:00:00.000Z',
    has_attribution_row: 102,
    acquisition_channel: 'instagram_ads',
    first_touch_channel: 'instagram_ads',
    last_touch_channel: 'instagram_ads',
    last_paid_touch_channel: 'instagram_ads',
    consent_status: 'granted',
    consent_updated_at: '2026-03-02T07:59:00.000Z',
    consent_policy_version: 'v1',
    revoked_at: null,
    first_utm_source: 'instagram',
    first_utm_medium: 'paid_social',
    first_utm_campaign: 'ig_retargeting_q1',
    first_utm_content: 'story_02',
    first_utm_term: null,
    first_utm_id: 'ig_200',
    first_campaign_id: 'cmp_ig_02',
    first_adgroup_id: 'adg_ig_02',
    first_ad_id: 'ad_ig_02',
    first_fbclid: 'FBCLID_SECRET_666444',
    first_landing_page: '/',
    first_referrer_domain: 'l.instagram.com',
    first_visit_at: '2026-03-02T07:55:00.000Z',
    last_utm_source: 'instagram',
    last_utm_medium: 'paid_social',
    last_utm_campaign: 'ig_retargeting_q1',
    last_utm_content: 'story_02',
    last_utm_term: null,
    last_utm_id: 'ig_200',
    last_campaign_id: 'cmp_ig_02',
    last_adgroup_id: 'adg_ig_02',
    last_ad_id: 'ad_ig_02',
    last_landing_page: '/',
    last_referrer_domain: 'l.instagram.com',
    last_visit_at: '2026-03-02T07:55:00.000Z',
    last_paid_utm_source: 'instagram',
    last_paid_utm_medium: 'paid_social',
    last_paid_utm_campaign: 'ig_retargeting_q1',
    last_paid_utm_content: 'story_02',
    last_paid_utm_term: null,
    last_paid_utm_id: 'ig_200',
    last_paid_campaign_id: 'cmp_ig_02',
    last_paid_adgroup_id: 'adg_ig_02',
    last_paid_ad_id: 'ad_ig_02',
    last_paid_landing_page: '/',
    last_paid_referrer_domain: 'l.instagram.com',
    last_paid_visit_at: '2026-03-02T07:55:00.000Z',
    uca_registered_at: '2026-03-02T08:00:00.000Z',
    survey_completed_at: '2026-03-02T09:00:00.000Z',
    first_project_at: null,
    first_project_mode: null,
    first_strategy_configured_at: null,
    first_strategy_source: null,
    first_landing_created_at: null,
    first_reel_generated_at: null,
    first_carousel_generated_at: null,
    first_article_generated_at: null,
    free_plan_limit_reached_at: null,
    free_plan_limit_resource: null,
    free_plan_limit_hits: 0,
    free_plan_limit_last_at: null,
    personalized_support_accessed_at: null,
    personalized_support_channel: null,
    personalized_support_hits: 0,
    personalized_support_last_at: null,
    pro_activated_at: null,
    pro_activation_source: null,
    pro_plan_slug: null,
    last_relevant_activity_at: '2026-03-02T09:00:00.000Z',
    last_relevant_activity_type: 'survey_completed',
    // Caso defensivo: si por error hubiera un teléfono en whatsapp_external_id, debe redactarse
    whatsapp_external_id: '+573001112233',
    whatsapp_linked_at: '2026-03-03T10:00:00.000Z',
    dreamhost_referral_code: 'amref_aabbccddeeff',
    dreamhost_referral_created_at: '2026-03-03T10:00:00.000Z',
    first_pro_sub_at: null,
    has_active_pro_sub: 0,
    latest_pro_plan_slug: null
  },
  {
    user_id: 103,
    user_role: 'user',
    is_active: 1,
    email: 'diana.organic@example.com',
    name: 'Diana Orgánica',
    password_hash: '$2b$10$FakeBcryptPasswordHashShouldNeverLeak',
    plan_limits: JSON.stringify({ plan: 'starter' }),
    subscription_status: null,
    user_created_at: '2026-03-05T15:00:00.000Z',
    last_login_at: '2026-03-05T15:30:00.000Z',
    has_attribution_row: 103,
    acquisition_channel: 'direct',
    first_touch_channel: 'direct',
    last_touch_channel: 'direct',
    last_paid_touch_channel: null,
    consent_status: 'denied',
    consent_updated_at: '2026-03-05T15:01:00.000Z',
    consent_policy_version: 'v1',
    revoked_at: '2026-03-06T08:00:00.000Z',
    first_utm_source: null,
    first_utm_medium: null,
    first_utm_campaign: null,
    first_utm_content: null,
    first_utm_term: null,
    first_utm_id: null,
    first_campaign_id: null,
    first_adgroup_id: null,
    first_ad_id: null,
    first_landing_page: '/',
    first_referrer_domain: null,
    first_visit_at: '2026-03-05T14:58:00.000Z',
    last_utm_source: null,
    last_utm_medium: null,
    last_utm_campaign: null,
    last_utm_content: null,
    last_utm_term: null,
    last_utm_id: null,
    last_campaign_id: null,
    last_adgroup_id: null,
    last_ad_id: null,
    last_landing_page: '/',
    last_referrer_domain: null,
    last_visit_at: '2026-03-05T14:58:00.000Z',
    last_paid_utm_source: null,
    last_paid_utm_medium: null,
    last_paid_utm_campaign: null,
    last_paid_utm_content: null,
    last_paid_utm_term: null,
    last_paid_utm_id: null,
    last_paid_campaign_id: null,
    last_paid_adgroup_id: null,
    last_paid_ad_id: null,
    last_paid_landing_page: null,
    last_paid_referrer_domain: null,
    last_paid_visit_at: null,
    uca_registered_at: '2026-03-05T15:00:00.000Z',
    survey_completed_at: null,
    first_project_at: null,
    first_project_mode: null,
    first_strategy_configured_at: null,
    first_strategy_source: null,
    first_landing_created_at: null,
    first_reel_generated_at: null,
    first_carousel_generated_at: null,
    first_article_generated_at: null,
    free_plan_limit_reached_at: null,
    free_plan_limit_resource: null,
    free_plan_limit_hits: 0,
    free_plan_limit_last_at: null,
    personalized_support_accessed_at: null,
    personalized_support_channel: null,
    personalized_support_hits: 0,
    personalized_support_last_at: null,
    pro_activated_at: null,
    pro_activation_source: null,
    pro_plan_slug: null,
    last_relevant_activity_at: '2026-03-05T15:30:00.000Z',
    last_relevant_activity_type: 'user_login',
    whatsapp_external_id: null,
    whatsapp_linked_at: null,
    dreamhost_referral_code: null,
    dreamhost_referral_created_at: null,
    first_pro_sub_at: null,
    has_active_pro_sub: 0,
    latest_pro_plan_slug: null
  }
];

const MOCK_DREAMHOST_OPS = [
  {
    // Operación 1: VERIFICADA + PAGADA en USD -> ÚNICA que cuenta en collectedRevenue USD (65.00)
    id: 501,
    user_id: 101,
    referral_code: 'amref_112233445566',
    reported_purchase_date: '2026-03-04', // 3 días tras registro 2026-03-01
    external_transaction_id: 'DH-TX-USD-001',
    estimated_commission: 60.0,
    actual_commission: 65.0,
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'paid',
    approved_at: '2026-03-10T10:00:00.000Z',
    paid_at: '2026-03-15T10:00:00.000Z',
    pro_activation_linked: 1,
    pro_subscription_id: 9001,
    notes: 'Nota privada con teléfono +573146270784 y correo privado@test.com',
    created_at: '2026-03-04T11:00:00.000Z',
    updated_at: '2026-03-15T10:00:00.000Z'
  },
  {
    // Operación 2: VERIFICADA + APROBADA (sin cobrar aún) en USD -> NO debe sumarse a collectedRevenue
    id: 502,
    user_id: 102,
    referral_code: 'amref_aabbccddeeff',
    reported_purchase_date: '2026-03-06',
    external_transaction_id: 'DH-TX-USD-002',
    estimated_commission: 55.0,
    actual_commission: 55.0,
    currency: 'USD',
    purchase_verification_status: 'verified',
    commission_status: 'approved',
    approved_at: '2026-03-12T08:00:00.000Z',
    paid_at: null,
    pro_activation_linked: 0,
    pro_subscription_id: null,
    created_at: '2026-03-06T09:00:00.000Z',
    updated_at: '2026-03-12T08:00:00.000Z'
  },
  {
    // Operación 3: NO VERIFICADA + PENDIENTE en USD -> NO debe sumarse a collectedRevenue
    id: 503,
    user_id: 102,
    referral_code: 'amref_aabbccddeeff',
    reported_purchase_date: '2026-03-08',
    external_transaction_id: 'DH-TX-USD-003',
    estimated_commission: 40.0,
    actual_commission: null,
    currency: 'USD',
    purchase_verification_status: 'unverified',
    commission_status: 'pending',
    approved_at: null,
    paid_at: null,
    pro_activation_linked: 0,
    pro_subscription_id: null,
    created_at: '2026-03-08T09:00:00.000Z',
    updated_at: '2026-03-08T09:00:00.000Z'
  },
  {
    // Operación 4: VERIFICADA + PAGADA en EUR -> Debe mantenerse SEPARADA en bucket EUR (50.00), jamás sumada con USD
    id: 504,
    user_id: 101,
    referral_code: 'amref_112233445566',
    reported_purchase_date: '2026-03-09',
    external_transaction_id: 'DH-TX-EUR-001',
    estimated_commission: 48.0,
    actual_commission: 50.0,
    currency: 'EUR',
    purchase_verification_status: 'verified',
    commission_status: 'paid',
    approved_at: '2026-03-14T10:00:00.000Z',
    paid_at: '2026-03-20T10:00:00.000Z',
    pro_activation_linked: 0,
    pro_subscription_id: null,
    created_at: '2026-03-09T11:00:00.000Z',
    updated_at: '2026-03-20T10:00:00.000Z'
  }
];

/**
 * Pool SQL simulado que además audita cada consulta ejecutada para demostrar
 * que la API BI ejecuta 100% consultas SELECT (0 escrituras) y nunca selecciona PII ni click IDs.
 */
const createAuditingMockPool = () => {
  const executedQueries = [];

  const filterUsersBySql = (sql, params) => {
    let rows = [...MOCK_USER_ROWS];
    // Simular filtros más comunes según parámetros SQL para pruebas de filtros
    if (sql.includes("COALESCE(ua.acquisition_channel, 'unknown') = ?")) {
      const idx = sql.indexOf("COALESCE(ua.acquisition_channel, 'unknown') = ?");
      const precedingPlaceholders = (sql.slice(0, idx).match(/\?/g) || []).length;
      const targetChannel = params[precedingPlaceholders];
      rows = rows.filter((r) => (r.acquisition_channel || 'unknown') === targetChannel);
    }
    if (sql.includes('ua.last_paid_utm_campaign LIKE ?')) {
      const idx = sql.indexOf('ua.last_paid_utm_campaign LIKE ?');
      const precedingPlaceholders = (sql.slice(0, idx).match(/\?/g) || []).length;
      const rawLike = String(params[precedingPlaceholders] || '').replace(/%/g, '').toLowerCase();
      rows = rows.filter((r) =>
        [
          r.last_paid_utm_campaign,
          r.first_utm_campaign,
          r.last_utm_campaign,
          r.last_paid_campaign_id,
          r.first_campaign_id
        ]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(rawLike))
      );
    }
    if (sql.includes('u.created_at >= ?')) {
      const idx = sql.indexOf('u.created_at >= ?');
      const precedingPlaceholders = (sql.slice(0, idx).match(/\?/g) || []).length;
      const fromTs = Date.parse(String(params[precedingPlaceholders]).replace(' ', 'T') + 'Z');
      rows = rows.filter((r) => Date.parse(r.user_created_at) >= fromTs);
    }
    if (sql.includes('u.created_at <= ?')) {
      const idx = sql.indexOf('u.created_at <= ?');
      const precedingPlaceholders = (sql.slice(0, idx).match(/\?/g) || []).length;
      const toTs = Date.parse(String(params[precedingPlaceholders]).replace(' ', 'T') + 'Z');
      rows = rows.filter((r) => Date.parse(r.user_created_at) <= toTs);
    }
    return rows;
  };

  return {
    executedQueries,
    async query(sql, params = []) {
      const normalized = String(sql).trim();
      executedQueries.push({ sql: normalized, params });

      // Auditoría estricta de solo lectura
      if (!/^SELECT\b/i.test(normalized)) {
        throw new Error(`Consulta no permitida en API BI de solo lectura: ${normalized}`);
      }
      if (/\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CREATE|REPLACE)\b/i.test(normalized)) {
        throw new Error(`Operación de escritura detectada en API BI: ${normalized}`);
      }
      // Auditoría de no selección de PII ni click IDs en SQL
      if (/\b(email|password_hash|survey_json|gclid|gbraid|wbraid|fbclid|commercial_note|dh\.notes)\b/i.test(normalized)) {
        throw new Error(`Columna sensible/PII detectada en consulta SQL BI: ${normalized}`);
      }

      if (normalized === 'SELECT 1 AS ok') {
        return [[{ ok: 1 }]];
      }

      if (normalized.includes('FROM information_schema.tables')) {
        return [
          [
            { table_name: 'users' },
            { table_name: 'user_attribution' },
            { table_name: 'user_commercial_activity' },
            { table_name: 'user_commercial_profiles' },
            { table_name: 'dreamhost_operations' },
            { table_name: 'user_subscriptions' }
          ]
        ];
      }

      if (normalized.startsWith('SELECT COUNT(*) AS total')) {
        const filtered = filterUsersBySql(normalized, params);
        return [[{ total: filtered.length }]];
      }

      if (normalized.includes('FROM dreamhost_operations dh') && normalized.includes('WHERE dh.user_id IN')) {
        const idSet = new Set(params.map(Number));
        return [MOCK_DREAMHOST_OPS.filter((op) => idSet.has(op.user_id))];
      }

      if (normalized.includes('FROM dreamhost_operations dh') && normalized.includes('INNER JOIN users u')) {
        let rows = MOCK_DREAMHOST_OPS.map((op) => {
          const user = MOCK_USER_ROWS.find((u) => u.user_id === op.user_id);
          return {
            ...op,
            user_created_at: user?.user_created_at || null,
            acquisition_channel: user?.acquisition_channel || 'unknown',
            first_touch_channel: user?.first_touch_channel || 'unknown',
            last_paid_touch_channel: user?.last_paid_touch_channel || null,
            last_touch_channel: user?.last_touch_channel || 'unknown',
            first_utm_campaign: user?.first_utm_campaign || null,
            first_campaign_id: user?.first_campaign_id || null,
            first_adgroup_id: user?.first_adgroup_id || null,
            first_ad_id: user?.first_ad_id || null,
            last_paid_utm_campaign: user?.last_paid_utm_campaign || null,
            last_paid_campaign_id: user?.last_paid_campaign_id || null,
            last_paid_adgroup_id: user?.last_paid_adgroup_id || null,
            last_paid_ad_id: user?.last_paid_ad_id || null,
            last_utm_campaign: user?.last_utm_campaign || null,
            last_campaign_id: user?.last_campaign_id || null,
            last_adgroup_id: user?.last_adgroup_id || null,
            last_ad_id: user?.last_ad_id || null
          };
        });

        if (normalized.includes('dh.commission_status = ?')) {
          const idx = normalized.indexOf('dh.commission_status = ?');
          const pIdx = (normalized.slice(0, idx).match(/\?/g) || []).length;
          rows = rows.filter((r) => r.commission_status === params[pIdx]);
        }
        if (normalized.includes('UPPER(dh.currency) = ?')) {
          const idx = normalized.indexOf('UPPER(dh.currency) = ?');
          const pIdx = (normalized.slice(0, idx).match(/\?/g) || []).length;
          rows = rows.filter((r) => r.currency.toUpperCase() === params[pIdx]);
        }
        if (normalized.includes('dh.purchase_verification_status = ?')) {
          const idx = normalized.indexOf('dh.purchase_verification_status = ?');
          const pIdx = (normalized.slice(0, idx).match(/\?/g) || []).length;
          rows = rows.filter((r) => r.purchase_verification_status === params[pIdx]);
        }
        return [rows];
      }

      if (normalized.includes('FROM users u')) {
        let rows = filterUsersBySql(normalized, params);
        if (normalized.includes('LIMIT ? OFFSET ?')) {
          const limit = Number(params[params.length - 2]);
          const offset = Number(params[params.length - 1]);
          rows = rows.slice(offset, offset + limit);
        }
        return [rows];
      }

      return [[]];
    }
  };
};

const startTestServer = async ({ env = {}, dbPool, rateLimitPerMin = 120 } = {}) => {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/bi/v1',
    createBiRouter({
      dbPool,
      envProvider: () => env,
      rateLimitPerMin
    })
  );

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
};

const assertZeroPiiAndClickIds = (payload, label) => {
  const serialized = JSON.stringify(payload);
  for (const trap of PII_TRAPS) {
    assert.equal(
      serialized.includes(trap),
      false,
      `[${label}] Filtración detectada de dato sensible/PII: ${trap}`
    );
  }
  assert.equal(
    /"(email|phone|password|passwordHash|password_hash|gclid|gbraid|wbraid|fbclid|commercialNote|notes)"/i.test(
      serialized
    ),
    false,
    `[${label}] Clave prohibida de PII o click ID presente en JSON`
  );
};

// ============================================================================
// 1. AUTENTICACIÓN, FAIL-CLOSED Y SOLO LECTURA
// ============================================================================

test('Fase 3 BI — Fail-closed: API deshabilitada (503) cuando BI_API_SERVICE_TOKEN no está configurado o es débil', async () => {
  resetBiRateLimitStore();
  assert.equal(getBiAuthConfig({}).enabled, false);
  assert.equal(getBiAuthConfig({ BI_API_SERVICE_TOKEN: '' }).enabled, false);
  assert.equal(getBiAuthConfig({ BI_API_SERVICE_TOKEN: 'short_token' }).enabled, false);
  assert.equal(
    getBiAuthConfig({ BI_API_SERVICE_TOKEN: 'change_me_very_long_placeholder_token_123456' }).enabled,
    false
  );

  const mockPool = createAuditingMockPool();
  const srv = await startTestServer({ env: {}, dbPool: mockPool });
  try {
    const res = await fetch(`${srv.baseUrl}/api/bi/v1/health`, {
      headers: { Authorization: `Bearer ${VALID_SERVICE_TOKEN}` }
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'BI_API_DISABLED');
    assert.equal(mockPool.executedQueries.length, 0);
  } finally {
    await srv.close();
  }
});

test('Fase 3 BI — Rechaza peticiones sin token, con token incorrecto y con JWT válido de administrador (401)', async () => {
  resetBiRateLimitStore();
  const mockPool = createAuditingMockPool();
  const srv = await startTestServer({
    env: { BI_API_SERVICE_TOKEN: VALID_SERVICE_TOKEN },
    dbPool: mockPool
  });

  try {
    // 1) Sin token
    const rNoToken = await fetch(`${srv.baseUrl}/api/bi/v1/summary`);
    assert.equal(rNoToken.status, 401);
    assert.equal(rNoToken.headers.get('access-control-allow-origin'), null);

    // 2) Token incorrecto
    const rWrong = await fetch(`${srv.baseUrl}/api/bi/v1/summary`, {
      headers: { Authorization: 'Bearer wrong_token_value_that_is_over_32_characters_long' }
    });
    assert.equal(rWrong.status, 401);

    // 3) JWT válido de administrador (NO debe ser aceptado por la API BI)
    const adminJwt = jwt.sign(
      { id: 1, email: 'admin@aprende.marketing', role: 'admin' },
      'some_admin_jwt_secret_for_testing_1234567890'
    );
    const rAdminJwt = await fetch(`${srv.baseUrl}/api/bi/v1/users`, {
      headers: { Authorization: `Bearer ${adminJwt}` }
    });
    assert.equal(rAdminJwt.status, 401);

    // 4) Token por query string NO permitido (solo cabeceras)
    const rQuery = await fetch(
      `${srv.baseUrl}/api/bi/v1/health?token=${encodeURIComponent(VALID_SERVICE_TOKEN)}`
    );
    assert.equal(rQuery.status, 401);

    // 5) Verificación unitaria explícita de rechazo JWT
    const cfg = getBiAuthConfig({ BI_API_SERVICE_TOKEN: VALID_SERVICE_TOKEN });
    assert.equal(verifyBiServiceToken(adminJwt, cfg.expectedDigest), false);
    assert.equal(verifyBiServiceToken(VALID_SERVICE_TOKEN, cfg.expectedDigest), true);

    assert.equal(mockPool.executedQueries.length, 0);
  } finally {
    await srv.close();
  }
});

test('Fase 3 BI — Solo lectura estricta: rechaza POST, PUT, PATCH y DELETE con 405 Method Not Allowed', async () => {
  resetBiRateLimitStore();
  const mockPool = createAuditingMockPool();
  const srv = await startTestServer({
    env: { BI_API_SERVICE_TOKEN: VALID_SERVICE_TOKEN },
    dbPool: mockPool
  });

  try {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await fetch(`${srv.baseUrl}/api/bi/v1/users`, {
        method,
        headers: {
          Authorization: `Bearer ${VALID_SERVICE_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ plan: 'pro' })
      });
      assert.equal(res.status, 405, `Método ${method} debe retornar 405`);
      const body = await res.json();
      assert.equal(body.code, 'BI_READ_ONLY_METHOD_NOT_ALLOWED');
      assert.equal(res.headers.get('allow'), 'GET, HEAD');
    }
    assert.equal(mockPool.executedQueries.length, 0);
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 2. VERIFICACIÓN FUNCIONAL, ANTI-PII Y PRECISIÓN DE TODOS LOS ENDPOINTS
// ============================================================================

test('Fase 3 BI — Los 6 endpoints responden con datos precisos, 0 PII, 0 click IDs y 0 escrituras SQL', async () => {
  resetBiRateLimitStore();
  const mockPool = createAuditingMockPool();
  const srv = await startTestServer({
    env: { BI_API_SERVICE_TOKEN: VALID_SERVICE_TOKEN },
    dbPool: mockPool
  });

  const authHeaders = { Authorization: `Bearer ${VALID_SERVICE_TOKEN}` };

  try {
    // 1) /health
    const healthRes = await fetch(`${srv.baseUrl}/api/bi/v1/health`, { headers: authHeaders });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('cache-control'), 'no-store, private');
    assert.equal(healthRes.headers.get('x-bi-api-mode'), 'read-only');
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.readOnly, true);
    assert.equal(health.database.allRequiredTablesReady, true);
    assertZeroPiiAndClickIds(health, 'health');

    // 2) /summary
    const summaryRes = await fetch(`${srv.baseUrl}/api/bi/v1/summary`, { headers: authHeaders });
    assert.equal(summaryRes.status, 200);
    const summary = await summaryRes.json();
    assertZeroPiiAndClickIds(summary, 'summary');

    assert.equal(summary.users.totalRegistered, 3);
    assert.equal(summary.users.proUsers, 1);
    assert.equal(summary.users.freeUsers, 2);
    assert.equal(summary.users.proActivationIsConfirmedSale, false);
    assert.equal(summary.dailyRegistrations.length, 3);
    assert.equal(summary.attribution.revokedConsentUsers, 1);

    // Verificar separación estricta de monedas y política de ingresos cobrados en DreamHost
    const usdBucket = summary.dreamhost.financialsByCurrency.find((b) => b.currency === 'USD');
    const eurBucket = summary.dreamhost.financialsByCurrency.find((b) => b.currency === 'EUR');
    assert.ok(usdBucket, 'Debe existir bucket USD');
    assert.ok(eurBucket, 'Debe existir bucket EUR separado');
    assert.equal(usdBucket.collectedRevenue, 65); // Solo op 501 (verified + paid)
    assert.equal(usdBucket.approvedPendingPayout, 55); // Op 502 (verified + approved NO es cobrado)
    assert.equal(usdBucket.pendingEstimated, 40); // Op 503 (unverified + pending)
    assert.equal(eurBucket.collectedRevenue, 50); // Op 504 separada en EUR

    // Verificar tiempos de conversión exactos
    assert.equal(summary.timeToConversion.registrationToProActivation.averageHours, 72);
    assert.equal(summary.timeToConversion.registrationToFirstVerifiedDreamhost.averageDays, 3.5); // (3 días user 101 + 4 días user 102) / 2

    // Verificar documentación explícita de limitaciones
    const limitationCodes = summary.dataLimitations.map((l) => l.code);
    assert.ok(limitationCodes.includes('pro_activation_not_confirmed_sale'));
    assert.ok(limitationCodes.includes('dreamhost_revenue_policy'));
    assert.ok(limitationCodes.includes('multi_currency_separation'));
    assert.ok(limitationCodes.includes('external_ad_spend_unavailable'));
    assert.ok(limitationCodes.includes('gateway_payments_excluded'));

    // 3) /users (paginación + clave interna userId + redacción defensiva de teléfono en whatsapp_external_id)
    const usersRes = await fetch(`${srv.baseUrl}/api/bi/v1/users?page=1&limit=2`, {
      headers: authHeaders
    });
    assert.equal(usersRes.status, 200);
    const usersData = await usersRes.json();
    assertZeroPiiAndClickIds(usersData, 'users');
    assert.equal(usersData.pagination.totalItems, 3);
    assert.equal(usersData.pagination.totalPages, 2);
    assert.equal(usersData.pagination.hasNextPage, true);
    assert.equal(usersData.users.length, 2);

    const user101 = usersData.users.find((u) => u.userId === 101);
    const user102 = usersData.users.find((u) => u.userId === 102);
    assert.equal(user101.proActivation.isConfirmedSale, false);
    assert.equal(user101.attribution.firstTouch.channel, 'youtube_ads');
    assert.equal(user101.attribution.lastPaidTouch.channel, 'youtube_ads');
    assert.equal(user101.attribution.lastTouch.channel, 'whatsapp');
    assert.equal(user101.commercialProfile.whatsappExternalId, '132');
    assert.equal(user101.conversionTiming.hoursToProActivation, 72);
    assert.equal(user101.conversionTiming.daysToFirstVerifiedDreamhost, 3);
    // Defensa PII: el teléfono "+573001112233" en user 102 queda redactado a null
    assert.equal(user102.commercialProfile.hasWhatsappExternalId, true);
    assert.equal(user102.commercialProfile.whatsappExternalId, null);

    // 4) /acquisition
    const acqRes = await fetch(`${srv.baseUrl}/api/bi/v1/acquisition?touchModel=last_paid_touch`, {
      headers: authHeaders
    });
    assert.equal(acqRes.status, 200);
    const acq = await acqRes.json();
    assertZeroPiiAndClickIds(acq, 'acquisition');
    assert.equal(acq.meta.rawClickIdsExcluded, true);
    assert.equal(acq.campaigns.length, 2);
    const ytCamp = acq.campaigns.find((c) => c.utmCampaign === 'yt_funnel_pro_2026');
    assert.ok(ytCamp);
    assert.equal(ytCamp.campaignId, 'cmp_yt_01');
    assert.equal(ytCamp.adgroupId, 'adg_yt_01');
    assert.equal(ytCamp.adId, 'ad_yt_01');
    assert.equal(ytCamp.proActivations, 1);
    assert.equal(ytCamp.verifiedDreamhostUsers, 1);

    // 5) /activation
    const actRes = await fetch(`${srv.baseUrl}/api/bi/v1/activation`, { headers: authHeaders });
    assert.equal(actRes.status, 200);
    const act = await actRes.json();
    assertZeroPiiAndClickIds(act, 'activation');
    assert.equal(act.cohortSummary.totalUsers, 3);
    assert.equal(act.cohortSummary.proUsers, 1);
    assert.equal(act.cohortSummary.freeUsers, 2);
    assert.equal(act.cohortSummary.proActivationIsConfirmedSale, false);
    const proStep = act.funnel.find((f) => f.key === 'pro_activated');
    assert.equal(proStep.usersCount, 1);
    assert.equal(proStep.isConfirmedSale, false);
    assert.equal(proStep.averageHoursFromRegistration, 72);

    // 6) /dreamhost (con filtro de moneda y validación estricta de ingresos cobrados)
    const dhRes = await fetch(`${srv.baseUrl}/api/bi/v1/dreamhost`, { headers: authHeaders });
    assert.equal(dhRes.status, 200);
    const dh = await dhRes.json();
    assertZeroPiiAndClickIds(dh, 'dreamhost');
    assert.equal(dh.summary.counts.total, 4);
    assert.equal(dh.summary.counts.verified, 3);
    assert.equal(dh.summary.counts.paid, 2);
    assert.equal(dh.summary.counts.approved, 1);
    assert.equal(dh.summary.counts.pending, 1);

    const op502 = dh.operations.find((o) => o.operationId === 502);
    const op503 = dh.operations.find((o) => o.operationId === 503);
    const op501 = dh.operations.find((o) => o.operationId === 501);
    assert.equal(op501.isCountedAsCollectedRevenue, true);
    assert.equal(op501.collectedRevenueAmount, 65);
    assert.equal(op502.isCountedAsCollectedRevenue, false);
    assert.equal(op502.collectedRevenueAmount, 0);
    assert.equal(op503.isCountedAsCollectedRevenue, false);
    assert.equal(op503.collectedRevenueAmount, 0);

    // Filtro por moneda EUR en /dreamhost
    const dhEurRes = await fetch(`${srv.baseUrl}/api/bi/v1/dreamhost?currency=EUR`, {
      headers: authHeaders
    });
    assert.equal(dhEurRes.status, 200);
    const dhEur = await dhEurRes.json();
    assert.equal(dhEur.operations.length, 1);
    assert.equal(dhEur.operations[0].currency, 'EUR');
    assert.equal(dhEur.summary.financialsByCurrency.length, 1);
    assert.equal(dhEur.summary.financialsByCurrency[0].collectedRevenue, 50);

    // Verificar que se ejecutaron consultas y TODAS fueron SELECT sin escrituras
    assert.ok(mockPool.executedQueries.length > 0);
    for (const q of mockPool.executedQueries) {
      assert.match(q.sql, /^SELECT\b/i);
    }
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 3. VALIDACIÓN DE PARÁMETROS, LÍMITES Y CÁLCULOS FINANCIEROS PUROS
// ============================================================================

test('Fase 3 BI — Validación de filtros inválidos (400), límite máximo de paginación y rate limiting (429)', async () => {
  resetBiRateLimitStore();
  const mockPool = createAuditingMockPool();
  const srv = await startTestServer({
    env: { BI_API_SERVICE_TOKEN: VALID_SERVICE_TOKEN },
    dbPool: mockPool,
    rateLimitPerMin: 10
  });
  const authHeaders = { Authorization: `Bearer ${VALID_SERVICE_TOKEN}` };

  try {
    // Rango de fechas invertido -> 400
    const badRange = await fetch(
      `${srv.baseUrl}/api/bi/v1/summary?from=2026-03-10&to=2026-03-01`,
      { headers: authHeaders }
    );
    assert.equal(badRange.status, 400);

    // Canal inválido -> 400
    const badChannel = await fetch(`${srv.baseUrl}/api/bi/v1/users?channel=tiktok_fake`, {
      headers: authHeaders
    });
    assert.equal(badChannel.status, 400);

    // Limit > BI_MAX_LIMIT se acota automáticamente a BI_MAX_LIMIT con limitCapped=true
    const cappedRes = await fetch(`${srv.baseUrl}/api/bi/v1/users?limit=9999`, {
      headers: authHeaders
    });
    assert.equal(cappedRes.status, 200);
    const cappedBody = await cappedRes.json();
    assert.equal(cappedBody.pagination.limit, BI_MAX_LIMIT);
    assert.equal(cappedBody.pagination.limitCapped, true);

    // Endpoint desconocido -> 404 limpio
    const notFound = await fetch(`${srv.baseUrl}/api/bi/v1/unknown-report`, {
      headers: authHeaders
    });
    assert.equal(notFound.status, 404);

    // Agotar rateLimitPerMin=10 -> 429
    let hit429 = false;
    for (let i = 0; i < 12; i += 1) {
      const r = await fetch(`${srv.baseUrl}/api/bi/v1/health`, { headers: authHeaders });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, 'Debe aplicar rate limiting 429 al exceder el límite por minuto');
  } finally {
    await srv.close();
  }
});

test('Fase 3 BI — Funciones puras de agregación financiera y tiempos de conversión', () => {
  // Pending y approved jamás cuentan como collectedRevenue; monedas nunca se mezclan
  assert.equal(
    isDreamhostOperationCollected({
      purchaseVerificationStatus: 'verified',
      commissionStatus: 'paid',
      actualCommission: 65
    }),
    true
  );
  assert.equal(
    isDreamhostOperationCollected({
      purchaseVerificationStatus: 'verified',
      commissionStatus: 'approved',
      actualCommission: 65
    }),
    false
  );
  assert.equal(
    isDreamhostOperationCollected({
      purchaseVerificationStatus: 'unverified',
      commissionStatus: 'paid',
      actualCommission: 65
    }),
    false
  );

  const summary = aggregateDreamhostFinancialsByCurrency([
    { currency: 'USD', purchaseVerificationStatus: 'verified', commissionStatus: 'paid', actualCommission: 70, estimatedCommission: 60 },
    { currency: 'USD', purchaseVerificationStatus: 'verified', commissionStatus: 'approved', actualCommission: 50, estimatedCommission: 50 },
    { currency: 'USD', purchaseVerificationStatus: 'unverified', commissionStatus: 'pending', actualCommission: null, estimatedCommission: 40 },
    { currency: 'EUR', purchaseVerificationStatus: 'verified', commissionStatus: 'paid', actualCommission: 45, estimatedCommission: 45 }
  ]);
  assert.equal(summary.length, 2);
  assert.deepEqual(
    summary.find((s) => s.currency === 'USD'),
    {
      currency: 'USD',
      collectedRevenue: 70,
      collectedOperationsCount: 1,
      approvedPendingPayout: 50,
      approvedPendingPayoutCount: 1,
      pendingEstimated: 40,
      pendingEstimatedCount: 1,
      cancelledEstimated: 0,
      cancelledCount: 0
    }
  );
  assert.equal(summary.find((s) => s.currency === 'EUR').collectedRevenue, 45);

  // Tiempos de conversión
  assert.equal(computeElapsedHours('2026-03-01T10:00:00Z', '2026-03-02T22:00:00Z'), 36);
  assert.equal(computeElapsedCalendarDays('2026-03-01T23:50:00Z', '2026-03-01'), 0);
  assert.equal(computeElapsedCalendarDays('2026-03-01T10:00:00Z', '2026-03-06'), 5);

  const stats = computeTimingStats([12, 24, 72], 'hours');
  assert.equal(stats.sampleSize, 3);
  assert.equal(stats.averageHours, 36);
  assert.equal(stats.medianHours, 24);
});
