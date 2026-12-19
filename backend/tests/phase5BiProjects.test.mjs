import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

import { createBiRouter } from '../routes/biRoutes.js';
import { resetBiRateLimitStore } from '../biAuthMiddleware.js';
import { resetBiProfileRateLimitStore } from '../biProfileAuthMiddleware.js';
import {
  sanitizeBiFreeText,
  normalizeCommissionRate,
  evaluateProjectHotlinkConfigured
} from '../biMasterProjectsService.js';
import { JWT_SECRET } from '../jwtConfig.js';

const REPORTING_TOKEN = 'am_bi_reporting_token_9f2a8c4e1b7d6035a2f9e8c1b4d70239';
const PROFILE_TOKEN = 'am_bi_profile_secret_7d4e1a9c3b8f5026d1a7e4c9f2b83615';

const FORBIDDEN_TRAPS = [
  '$2b$10$secret_hash_user_201',
  'lead.privado.trampa@ejemplo.test',
  'Nombre Privado Lead Trampa',
  'https://go.hotmart.com/PRIVADO_AFILIADO_203',
  'https://producto-digital-maestro-privado.ejemplo.test/curso',
  'usuario.personal@ejemplo.test',
  '+34 611 222 333',
  'https://mi-hotlink-en-nombre.ejemplo.test/oferta',
  REPORTING_TOKEN,
  PROFILE_TOKEN
];

const parseDateMs = (v) => (v ? new Date(v).getTime() : null);

const createRichMockPool = (fixture = {}) => {
  const {
    users = [],
    attributions = [],
    uca = [],
    subscriptions = [],
    logs = [],
    dreamhostOps = [],
    projects = [],
    unlockedProjects = [],
    landingPages = [],
    dailyAnalytics = [],
    leads = [],
    hooks = [],
    carousels = [],
    articles = [],
    emailSequences = [],
    emailMessages = [],
    whatsappLaunches = [],
    simulateLargeChildCount = null
  } = fixture;

  const executedQueries = [];

  return {
    executedQueries,
    async query(sql, params = []) {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      executedQueries.push({ sql: s, params: [...params] });

      // 100% solo lectura obligatorio
      if (/^\s*(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CREATE|REPLACE)\b/i.test(s)) {
        throw new Error(`WRITE_SQL_FORBIDDEN: ${s}`);
      }

      // Nunca seleccionar PII de leads (name/email)
      if (/FROM\s+leads\b/i.test(s) && /\b(l\.name|l\.email|\bname\b|\bemail\b)\b/i.test(s)) {
        throw new Error(`LEAD_PII_SELECT_FORBIDDEN: ${s}`);
      }

      // 1. Summary de catálogo de proyectos maestros
      if (/SELECT\s+COUNT\(\*\)\s+AS\s+total,\s*SUM\(CASE\s+WHEN\s+p\.is_active/i.test(s)) {
        const filtered = filterMasterProjects(projects, s, params);
        return [[{
          total: filtered.length,
          active_count: filtered.filter((p) => p.is_active !== 0 && p.is_active !== false).length,
          inactive_count: filtered.filter((p) => p.is_active === 0 || p.is_active === false).length
        }]];
      }

      // 2. Catálogo paginado de proyectos maestros
      if (/FROM\s+projects\s+p\s+WHERE\s+COALESCE\(p\.is_master,\s*0\)\s*=\s*1/i.test(s) && /LIMIT\s+\?\s+OFFSET\s+\?/i.test(s)) {
        const limit = Number(params[params.length - 2]);
        const offset = Number(params[params.length - 1]);
        const filterParams = params.slice(0, params.length - 2);
        const filtered = filterMasterProjects(projects, s, filterParams)
          .sort((a, b) => parseDateMs(b.created_at) - parseDateMs(a.created_at) || b.id - a.id);
        return [filtered.slice(offset, offset + limit)];
      }

      // 3. Lista de proyectos maestros para performance
      if (/FROM\s+projects\s+p\s+WHERE\s+COALESCE\(p\.is_master,\s*0\)\s*=\s*1/i.test(s) && /ORDER\s+BY\s+p\.id\s+ASC/i.test(s)) {
        const filtered = filterMasterProjects(projects, s, params).sort((a, b) => a.id - b.id);
        return [filtered];
      }

      // 4. Scratch projects summary
      if (/p\.master_parent_id\s+IS\s+NULL/i.test(s) && /COUNT\(\*\)\s+AS\s+total_projects/i.test(s)) {
        const nonAdminIds = new Set(users.filter((u) => u.role !== 'admin').map((u) => u.id));
        const scratch = projects.filter(
          (p) => !p.is_master && p.master_parent_id == null && nonAdminIds.has(p.user_id)
        );
        return [[{
          total_projects: scratch.length,
          unique_users: new Set(scratch.map((p) => p.user_id)).size
        }]];
      }

      // 5. Child projects by master_parent_id IN (...)
      if (/p\.master_parent_id\s+IN\s*\(/i.test(s)) {
        if (simulateLargeChildCount) {
          const fakeRows = Array.from({ length: simulateLargeChildCount }, (_, idx) => ({
            id: 500000 + idx,
            user_id: 900000 + idx,
            master_parent_id: Number(params[0]),
            created_at: '2026-11-10T10:00:00.000Z',
            updated_at: '2026-11-10T10:00:00.000Z',
            affiliate_links: null,
            multimedia_json: null
          }));
          return [fakeRows];
        }
        const mIds = new Set(params.map(Number));
        const nonAdminIds = new Set(users.filter((u) => u.role !== 'admin').map((u) => u.id));
        return [
          projects.filter(
            (p) => !p.is_master && nonAdminIds.has(p.user_id) && mIds.has(Number(p.master_parent_id))
          )
        ];
      }

      // 6. unlocked_projects by master ID IN (...)
      if (/FROM\s+unlocked_projects\s+up/i.test(s)) {
        const mIds = new Set(params.map(Number));
        const nonAdminIds = new Set(users.filter((u) => u.role !== 'admin').map((u) => u.id));
        return [
          unlockedProjects
            .filter((up) => nonAdminIds.has(up.user_id) && mIds.has(Number(up.project_id)))
            .map((up) => ({
              user_id: up.user_id,
              master_project_id: up.project_id,
              created_at: up.created_at
            }))
        ];
      }

      // 7. Single user verification (users/:id/projects)
      if (/FROM\s+users\s+u\s+WHERE\s+u\.id\s*=\s*\?/i.test(s)) {
        const targetId = Number(params[0]);
        const found = users.find((u) => Number(u.id) === targetId && u.role !== 'admin');
        return [found ? [found] : []];
      }

      // 8. Batched users base (users IN (...))
      if (/FROM\s+users\s+u\s+LEFT\s+JOIN\s+user_attribution\s+ua/i.test(s) && /WHERE\s+u\.id\s+IN\s*\(/i.test(s)) {
        const uids = new Set(params.map(Number));
        const rows = users
          .filter((u) => uids.has(Number(u.id)) && u.role !== 'admin')
          .map((u) => {
            const attr = attributions.find((a) => a.user_id === u.id) || {};
            const act = uca.find((c) => c.user_id === u.id) || {};
            return {
              user_id: u.id,
              user_role: u.role || 'user',
              is_active: u.is_active ?? 1,
              plan_limits: u.plan_limits ?? null,
              subscription_status: u.subscription_status ?? null,
              user_created_at: u.created_at,
              last_login_at: u.last_login_at ?? null,
              createdsurvey_at: u.createdsurvey_at ?? null,
              has_attribution_row: attr.user_id ? 1 : null,
              acquisition_channel: attr.acquisition_channel ?? null,
              first_touch_channel: attr.first_touch_channel ?? null,
              last_touch_channel: attr.last_touch_channel ?? null,
              last_paid_touch_channel: attr.last_paid_touch_channel ?? null,
              first_utm_campaign: attr.first_utm_campaign ?? null,
              first_campaign_id: attr.first_campaign_id ?? null,
              last_utm_campaign: attr.last_utm_campaign ?? null,
              last_campaign_id: attr.last_campaign_id ?? null,
              last_paid_utm_campaign: attr.last_paid_utm_campaign ?? null,
              last_paid_campaign_id: attr.last_paid_campaign_id ?? null,
              has_uca_row: act.user_id ? 1 : null,
              uca_registered_at: act.registered_at ?? null,
              survey_completed_at: act.survey_completed_at ?? null,
              first_project_at: act.first_project_at ?? null,
              first_project_mode: act.first_project_mode ?? null,
              first_strategy_configured_at: act.first_strategy_configured_at ?? null,
              first_strategy_source: act.first_strategy_source ?? null,
              first_landing_created_at: act.first_landing_created_at ?? null,
              first_reel_generated_at: act.first_reel_generated_at ?? null,
              first_carousel_generated_at: act.first_carousel_generated_at ?? null,
              first_article_generated_at: act.first_article_generated_at ?? null,
              free_plan_limit_reached_at: act.free_plan_limit_reached_at ?? null,
              free_plan_limit_resource: act.free_plan_limit_resource ?? null,
              free_plan_limit_hits: act.free_plan_limit_hits ?? 0,
              free_plan_limit_last_at: act.free_plan_limit_last_at ?? null,
              personalized_support_accessed_at: act.personalized_support_accessed_at ?? null,
              personalized_support_channel: act.personalized_support_channel ?? null,
              personalized_support_hits: act.personalized_support_hits ?? 0,
              personalized_support_last_at: act.personalized_support_last_at ?? null,
              pro_activated_at: act.pro_activated_at ?? null,
              pro_activation_source: act.pro_activation_source ?? null,
              pro_plan_slug: act.pro_plan_slug ?? null,
              last_relevant_activity_at: act.last_relevant_activity_at ?? null,
              last_relevant_activity_type: act.last_relevant_activity_type ?? null
            };
          });
        return [rows];
      }

      // 9. Count single user projects
      if (/SELECT\s+COUNT\(\*\)\s+AS\s+total\s+FROM\s+projects\s+WHERE\s+user_id\s*=\s*\?/i.test(s)) {
        const uid = Number(params[0]);
        return [[{ total: projects.filter((p) => Number(p.user_id) === uid && !p.is_master).length }]];
      }

      // 10. Paginated single user projects with LEFT JOIN master
      if (/FROM\s+projects\s+p\s+LEFT\s+JOIN\s+projects\s+m\s+ON\s+m\.id\s*=\s*p\.master_parent_id\s+WHERE\s+p\.user_id\s*=\s*\?/i.test(s)) {
        const uid = Number(params[0]);
        const limit = Number(params[1]);
        const offset = Number(params[2]);
        const userProjects = projects
          .filter((p) => Number(p.user_id) === uid && !p.is_master)
          .sort((a, b) => parseDateMs(b.created_at) - parseDateMs(a.created_at) || b.id - a.id)
          .slice(offset, offset + limit)
          .map((p) => {
            const m = projects.find((x) => x.id === p.master_parent_id) || null;
            const stratDiffers =
              !m || !m.strategy_json || String(p.strategy_json || '') !== String(m.strategy_json || '') ? 1 : 0;
            return {
              ...p,
              has_strategy: p.strategy_json ? 1 : 0,
              strategy_differs_from_master: stratDiffers,
              master_name: m?.name ?? null,
              master_is_active: m?.is_active ?? null,
              master_product_name: m?.product_name ?? null,
              master_full_price: m?.full_price ?? null,
              master_commission_rate: m?.commission_rate ?? null,
              master_affiliate_links: m?.affiliate_links ?? null,
              master_multimedia_json: m?.multimedia_json ?? null,
              master_digital_product_url: m?.digital_product_url ?? null,
              master_sales_page_url: m?.sales_page_url ?? null
            };
          });
        return [userProjects];
      }

      // 11. Batched historical user projects (for consolidation)
      if (/FROM\s+projects\s+p\s+LEFT\s+JOIN\s+projects\s+m\s+ON\s+p\.master_parent_id\s*=\s*m\.id\s+WHERE\s+p\.user_id\s+IN/i.test(s)) {
        const uids = new Set(params.map(Number));
        return [
          projects
            .filter((p) => uids.has(Number(p.user_id)) && !p.is_master)
            .map((p) => {
              const m = projects.find((x) => x.id === p.master_parent_id) || null;
              return {
                user_id: p.user_id,
                id: p.id,
                master_parent_id: p.master_parent_id,
                created_at: p.created_at,
                updated_at: p.updated_at,
                has_strategy: p.strategy_json ? 1 : 0,
                strategy_differs_from_master:
                  !m || !m.strategy_json || String(p.strategy_json || '') !== String(m.strategy_json || '') ? 1 : 0
              };
            })
        ];
      }

      // 12. Subscriptions (single or batch)
      if (/FROM\s+user_subscriptions/i.test(s)) {
        const uids = new Set(params.map(Number));
        return [
          subscriptions
            .filter((sub) => uids.has(Number(sub.user_id)))
            .map((sub) => ({
              ...sub,
              has_hotmart_purchase_id: sub.hotmart_purchase_id ? 1 : 0
            }))
        ];
      }

      // 13. UCA single user
      if (/FROM\s+user_commercial_activity\s+WHERE\s+user_id\s*=\s*\?/i.test(s)) {
        const uid = Number(params[0]);
        return [uca.filter((c) => Number(c.user_id) === uid)];
      }

      // 14. System activity logs
      if (/FROM\s+system_activity_logs/i.test(s)) {
        const uids = new Set(params.map(Number));
        return [logs.filter((l) => uids.has(Number(l.user_id)))];
      }

      // 15. DreamHost ops by user IDs
      if (/FROM\s+dreamhost_operations\s+WHERE\s+user_id\s+IN/i.test(s)) {
        const uids = new Set(params.map(Number));
        return [dreamhostOps.filter((op) => uids.has(Number(op.user_id)))];
      }

      // 16. User-level historical landings / hooks / carousels / articles for consolidation
      if (/FROM\s+landing_pages\s+WHERE\s+user_id\s+IN/i.test(s)) {
        const uids = new Set(params.map(Number));
        return [groupUserDates(landingPages.filter((lp) => uids.has(Number(lp.user_id))), (x) => x.user_id, (x) => x.created_at)];
      }
      if (/FROM\s+project_hooks\s+h\s+JOIN\s+projects\s+p\s+ON\s+h\.project_id\s*=\s*p\.id\s+WHERE\s+p\.user_id\s+IN/i.test(s)) {
        const uids = new Set(params.map(Number));
        const pMap = new Map(projects.map((p) => [p.id, p]));
        const matching = hooks.filter((h) => {
          const p = pMap.get(h.project_id);
          return p && !p.is_master && uids.has(Number(p.user_id)) && h.is_generated === 1;
        });
        return [groupUserDates(matching, (h) => pMap.get(h.project_id).user_id, (h) => h.created_at)];
      }
      if (/FROM\s+project_carousels\s+c\s+JOIN\s+projects\s+p\s+ON\s+c\.project_id\s*=\s*p\.id\s+WHERE\s+p\.user_id\s+IN/i.test(s)) {
        const uids = new Set(params.map(Number));
        const pMap = new Map(projects.map((p) => [p.id, p]));
        const matching = carousels.filter((c) => {
          const p = pMap.get(c.project_id);
          return p && !p.is_master && uids.has(Number(p.user_id)) && c.is_generated === 1;
        });
        return [groupUserDates(matching, (c) => pMap.get(c.project_id).user_id, (c) => c.created_at)];
      }
      if (/FROM\s+articles\s+a\s+LEFT\s+JOIN\s+projects\s+p\s+ON\s+a\.project_id\s*=\s*p\.id\s+WHERE\s+a\.user_id\s+IN/i.test(s)) {
        const uids = new Set(params.map(Number));
        const pMap = new Map(projects.map((p) => [p.id, p]));
        const matching = articles.filter((a) => {
          const p = pMap.get(a.project_id);
          return uids.has(Number(a.user_id)) && a.is_generated === 1 && (!p || !p.is_master);
        });
        return [groupUserDates(matching, (a) => a.user_id, (a) => a.published_at || a.created_at)];
      }

      // 17. Master inventory counts (GROUP BY project_id)
      if (/FROM\s+project_hooks\s+WHERE\s+project_id\s+IN/i.test(s)) {
        const pids = new Set(params.map(Number));
        return [aggregateMasterInventory(hooks.filter((h) => pids.has(Number(h.project_id))))];
      }
      if (/FROM\s+project_carousels\s+WHERE\s+project_id\s+IN/i.test(s)) {
        const pids = new Set(params.map(Number));
        return [aggregateMasterInventory(carousels.filter((c) => pids.has(Number(c.project_id))))];
      }
      if (/FROM\s+articles\s+WHERE\s+project_id\s+IN/i.test(s)) {
        const pids = new Set(params.map(Number));
        return [aggregateMasterInventory(articles.filter((a) => pids.has(Number(a.project_id))), true)];
      }
      if (/SELECT\s+project_id,\s*COUNT\(\*\)\s+AS\s+total_count,\s*SUM\(CASE\s+WHEN\s+is_published\s*=\s*1/i.test(s)) {
        const pids = new Set(params.map(Number));
        const byP = new Map();
        for (const lp of landingPages) {
          if (!pids.has(Number(lp.project_id))) continue;
          const b = byP.get(lp.project_id) || { project_id: lp.project_id, total_count: 0, published_count: 0 };
          b.total_count += 1;
          if (lp.is_published === 1) b.published_count += 1;
          byP.set(lp.project_id, b);
        }
        return [Array.from(byP.values())];
      }

      // 18. Per-project child aggregations
      if (/SELECT\s+project_id,\s*thankyoupage_json\s+FROM\s+landing_pages/i.test(s)) {
        const pids = new Set(params.map(Number));
        return [landingPages.filter((lp) => pids.has(Number(lp.project_id)) && lp.thankyoupage_json)];
      }

      if (/FROM\s+landing_pages\s+WHERE\s+project_id\s+IN/i.test(s)) {
        const { dateRange, idSet } = extractTrailingIdsAndDateParams(s, params);
        const byP = new Map();
        for (const lp of landingPages) {
          if (!idSet.has(Number(lp.project_id))) continue;
          const b = byP.get(lp.project_id) || {
            project_id: lp.project_id,
            total_created: 0,
            published_count: 0,
            custom_domain_count: 0,
            pages_with_traffic: 0,
            lifetime_visits: 0,
            lifetime_thankyou_visits: 0,
            lifetime_whatsapp_clicks: 0,
            created_in_period: 0,
            last_created_at: null
          };
          b.total_created += 1;
          if (lp.is_published === 1) b.published_count += 1;
          if (lp.custom_domain) b.custom_domain_count += 1;
          if ((lp.visits || 0) > 0) b.pages_with_traffic += 1;
          b.lifetime_visits += lp.visits || 0;
          b.lifetime_thankyou_visits += lp.thankyou_visits || 0;
          b.lifetime_whatsapp_clicks += lp.whatsapp_clicks || 0;
          if (inRange(lp.created_at, dateRange)) b.created_in_period += 1;
          if (!b.last_created_at || parseDateMs(lp.created_at) > parseDateMs(b.last_created_at)) {
            b.last_created_at = lp.created_at;
          }
          byP.set(lp.project_id, b);
        }
        return [Array.from(byP.values())];
      }

      if (/FROM\s+daily_analytics\s+da/i.test(s)) {
        const lpMap = new Map(landingPages.map((lp) => [lp.id, lp]));
        const inCount = (s.match(/IN\s*\(([^)]+)\)/i)?.[1] || '').split('?').length - 1;
        const pids = new Set(params.slice(0, inCount).map(Number));
        const extra = params.slice(inCount);
        const hasFrom = /da\.date\s*>=\s*\?/i.test(s);
        const hasTo = /da\.date\s*<=\s*\?/i.test(s);
        const fromStr = hasFrom ? extra[0] : null;
        const toStr = hasTo ? extra[hasFrom ? 1 : 0] : null;

        const byP = new Map();
        for (const da of dailyAnalytics) {
          const lp = lpMap.get(da.page_id);
          if (!lp || !pids.has(Number(lp.project_id))) continue;
          if (fromStr && da.date < fromStr) continue;
          if (toStr && da.date > toStr) continue;
          const b = byP.get(lp.project_id) || {
            project_id: lp.project_id,
            period_visits: 0,
            period_thankyou_visits: 0,
            pagesSet: new Set()
          };
          b.period_visits += da.visits || 0;
          b.period_thankyou_visits += da.thankyou_visits || 0;
          if ((da.visits || 0) > 0) b.pagesSet.add(da.page_id);
          byP.set(lp.project_id, b);
        }
        return [
          Array.from(byP.values()).map((b) => ({
            project_id: b.project_id,
            period_visits: b.period_visits,
            period_thankyou_visits: b.period_thankyou_visits,
            pages_with_period_traffic: b.pagesSet.size
          }))
        ];
      }

      if (/FROM\s+leads\s+l\s+JOIN\s+landing_pages\s+lp/i.test(s)) {
        const lpMap = new Map(landingPages.map((lp) => [lp.id, lp]));
        const { dateRange, idSet } = extractTrailingIdsAndDateParams(s, params);
        const byP = new Map();
        for (const l of leads) {
          const lp = lpMap.get(l.page_id);
          if (!lp || !idSet.has(Number(lp.project_id))) continue;
          const b = byP.get(lp.project_id) || {
            project_id: lp.project_id,
            lifetime_leads: 0,
            pagesSet: new Set(),
            period_leads: 0,
            last_lead_captured_at: null
          };
          b.lifetime_leads += 1;
          b.pagesSet.add(l.page_id);
          if (inRange(l.captured_at, dateRange)) b.period_leads += 1;
          if (!b.last_lead_captured_at || parseDateMs(l.captured_at) > parseDateMs(b.last_lead_captured_at)) {
            b.last_lead_captured_at = l.captured_at;
          }
          byP.set(lp.project_id, b);
        }
        return [
          Array.from(byP.values()).map((b) => ({
            project_id: b.project_id,
            lifetime_leads: b.lifetime_leads,
            pages_with_leads: b.pagesSet.size,
            period_leads: b.period_leads,
            last_lead_captured_at: b.last_lead_captured_at
          }))
        ];
      }

      if (/FROM\s+project_hooks\s+h\s+WHERE\s+h\.project_id\s+IN/i.test(s)) {
        const { dateRange, idSet } = extractTrailingIdsAndDateParams(s, params);
        return [aggregateChildContent(hooks, idSet, 'master_hook_id', dateRange, false)];
      }
      if (/FROM\s+project_carousels\s+c\s+WHERE\s+c\.project_id\s+IN/i.test(s)) {
        const { dateRange, idSet } = extractTrailingIdsAndDateParams(s, params);
        return [aggregateChildContent(carousels, idSet, 'master_carousel_id', dateRange, false)];
      }
      if (/FROM\s+articles\s+a\s+WHERE\s+a\.project_id\s+IN/i.test(s)) {
        const { dateRange, idSet } = extractTrailingIdsAndDateParams(s, params);
        return [aggregateChildContent(articles, idSet, 'master_article_id', dateRange, true)];
      }

      if (/FROM\s+email_sequences\s+es/i.test(s)) {
        const pids = new Set(params.map(Number));
        const byP = new Map();
        for (const es of emailSequences) {
          if (!pids.has(Number(es.project_id))) continue;
          const msgs = emailMessages.filter((m) => m.sequence_id === es.id);
          const b = byP.get(es.project_id) || {
            project_id: es.project_id,
            sequences_count: 0,
            generated_messages_count: 0,
            last_at: null
          };
          b.sequences_count += 1;
          b.generated_messages_count += msgs.filter((m) => m.is_generated === 1).length;
          b.last_at = es.updated_at || es.created_at;
          byP.set(es.project_id, b);
        }
        return [Array.from(byP.values())];
      }

      if (/FROM\s+whatsapp_lanzamientos/i.test(s)) {
        const pids = new Set(params.map(Number));
        const byP = new Map();
        for (const wa of whatsappLaunches) {
          if (!pids.has(Number(wa.project_id))) continue;
          const b = byP.get(wa.project_id) || { project_id: wa.project_id, launches_count: 0, last_at: null };
          b.launches_count += 1;
          b.last_at = wa.updated_at || wa.created_at;
          byP.set(wa.project_id, b);
        }
        return [Array.from(byP.values())];
      }

      return [[]];
    }
  };
};

const filterMasterProjects = (projects, sql, params) => {
  const wherePart = String(sql.split(/\bWHERE\b/i)[1] || '').split(/\bORDER\s+BY\b|\bLIMIT\b/i)[0];
  let idx = 0;
  let result = projects.filter((p) => p.is_master === 1 || p.is_master === true);
  if (/p\.id\s*=\s*\?/i.test(wherePart)) {
    const id = Number(params[idx++]);
    result = result.filter((p) => Number(p.id) === id);
  }
  if (/\(p\.is_active\s+IS\s+NULL\s+OR\s+p\.is_active\s*=\s*1\)/i.test(wherePart)) {
    result = result.filter((p) => p.is_active === null || p.is_active === undefined || p.is_active === 1);
  } else if (/p\.is_active\s*=\s*0/i.test(wherePart)) {
    result = result.filter((p) => p.is_active === 0 || p.is_active === false);
  }
  if (/p\.niche\s+LIKE\s+\?/i.test(wherePart)) {
    const needle = String(params[idx++] || '').replace(/^%|%$/g, '').toLowerCase();
    result = result.filter((p) => String(p.niche || '').toLowerCase().includes(needle));
  }
  if (/p\.product_name\s+IS\s+NOT\s+NULL/i.test(wherePart)) {
    result = result.filter((p) => Boolean((p.product_name && p.product_name.trim()) || (p.digital_product_url && p.digital_product_url.trim())));
  } else if (/p\.product_name\s+IS\s+NULL/i.test(wherePart)) {
    result = result.filter((p) => !((p.product_name && p.product_name.trim()) || (p.digital_product_url && p.digital_product_url.trim())));
  }
  return result;
};

const groupUserDates = (items, getUid, getDate) => {
  const map = new Map();
  for (const item of items) {
    const uid = Number(getUid(item));
    const dt = getDate(item);
    const cur = map.get(uid) || { user_id: uid, first_at: null, last_at: null, total: 0 };
    cur.total += 1;
    if (dt && (!cur.first_at || parseDateMs(dt) < parseDateMs(cur.first_at))) cur.first_at = dt;
    if (dt && (!cur.last_at || parseDateMs(dt) > parseDateMs(cur.last_at))) cur.last_at = dt;
    map.set(uid, cur);
  }
  return Array.from(map.values());
};

const aggregateMasterInventory = (rows, includePublished = false) => {
  const byP = new Map();
  for (const r of rows) {
    const b = byP.get(r.project_id) || {
      project_id: r.project_id,
      total_count: 0,
      available_count: 0,
      ready_generated_count: 0,
      ...(includePublished ? { published_count: 0 } : {})
    };
    b.total_count += 1;
    const active = r.is_active === null || r.is_active === undefined || r.is_active === 1;
    if (active) {
      b.available_count += 1;
      if (r.is_generated === 1) b.ready_generated_count += 1;
      if (includePublished && r.status === 'published') b.published_count += 1;
    }
    byP.set(r.project_id, b);
  }
  return Array.from(byP.values());
};

const extractTrailingIdsAndDateParams = (sql, params) => {
  const inMatch = sql.match(/IN\s*\(([^)]+)\)/i);
  const idCount = inMatch ? inMatch[1].split('?').length - 1 : 0;
  const dateParamsCount = params.length - idCount;
  const dateParams = params.slice(0, dateParamsCount);
  const ids = params.slice(dateParamsCount).map(Number);

  const hasFrom = />=\s*\?/i.test(sql);
  const hasTo = /<=\s*\?/i.test(sql);
  const fromMs = hasFrom ? Date.parse(`${String(dateParams[0]).slice(0, 10)}T00:00:00.000Z`) : null;
  const toMs = hasTo ? Date.parse(`${String(dateParams[hasFrom ? 1 : 0]).slice(0, 10)}T23:59:59.999Z`) : null;
  return {
    dateRange: { hasWindow: hasFrom || hasTo, fromMs, toMs },
    idSet: new Set(ids)
  };
};

const inRange = (dt, range) => {
  if (!range?.hasWindow) return false;
  const ms = parseDateMs(dt);
  if (ms === null) return false;
  if (range.fromMs !== null && ms < range.fromMs) return false;
  if (range.toMs !== null && ms > range.toMs) return false;
  return true;
};

const aggregateChildContent = (rows, idSet, masterCol, dateRange, isArticle) => {
  const byP = new Map();
  for (const r of rows) {
    if (!idSet.has(Number(r.project_id))) continue;
    const b = byP.get(r.project_id) || {
      project_id: r.project_id,
      unlocked_from_master: 0,
      created_own: 0,
      generated_total: 0,
      ...(isArticle ? { published_count: 0 } : {}),
      generated_in_period: 0,
      last_at: null
    };
    if (r.is_generated === 1) {
      b.generated_total += 1;
      if (r[masterCol] != null) b.unlocked_from_master += 1;
      else b.created_own += 1;
      if (isArticle && r.status === 'published') b.published_count += 1;
      const dt = isArticle ? (r.unlocked_at || r.published_at || r.created_at) : r.created_at;
      if (inRange(dt, dateRange)) b.generated_in_period += 1;
      if (dt && (!b.last_at || parseDateMs(dt) > parseDateMs(b.last_at))) b.last_at = dt;
    }
    byP.set(r.project_id, b);
  }
  return Array.from(byP.values());
};

const buildStandardFixture = () => ({
  users: [
    // Admin (siempre excluido)
    {
      id: 1,
      name: 'Admin Principal',
      email: 'admin@ejemplo.test',
      password_hash: '$2b$10$secret_hash_admin_1',
      role: 'admin',
      is_active: 1,
      created_at: '2026-01-01T00:00:00.000Z',
      last_login_at: '2026-12-18T10:00:00.000Z'
    },
    // User 201: desbloquea AMBOS maestros 101 y 102, PRO activo, 1 operación DreamHost pagada ($65 USD)
    {
      id: 201,
      name: 'Usuario Multi Maestro',
      email: 'usuario.personal@ejemplo.test',
      phone: '+34 611 222 333',
      password_hash: '$2b$10$secret_hash_user_201',
      role: 'user',
      is_active: 1,
      plan_limits: JSON.stringify({ planName: 'pro' }),
      subscription_status: 'active',
      created_at: '2026-10-15T10:00:00.000Z',
      last_login_at: '2026-12-15T10:00:00.000Z'
    },
    // User 202: desbloquea Maestro 101, NO implementa nada (solo auto-estrategia + herencia), pero TIENE PRO manual -> L2, NO L3, NO L4, PRO=true!
    {
      id: 202,
      name: 'Usuario PRO Sin Implementacion',
      email: 'pro.sin.impl@ejemplo.test',
      role: 'user',
      is_active: 1,
      plan_limits: JSON.stringify({ planName: 'pro', isCustom: true }),
      subscription_status: 'active',
      created_at: '2026-11-05T10:00:00.000Z',
      last_login_at: '2026-11-06T10:00:00.000Z'
    },
    // User 203: plan FREE, desbloquea Maestro 101, implementa landing publicada + hotlink propio + tráfico + leads + 3 reels desbloqueados + 1 reel propio + email -> L3=true, L4=true, PRO=false!
    {
      id: 203,
      name: 'Usuario Free Comercializando',
      email: 'free.comercializando@ejemplo.test',
      role: 'user',
      is_active: 1,
      plan_limits: JSON.stringify({ planName: 'starter' }),
      subscription_status: 'free',
      created_at: '2026-11-10T10:00:00.000Z',
      last_login_at: '2026-12-17T12:00:00.000Z'
    },
    // User 204: proyecto creado desde cero (master_parent_id = NULL) con texto libre que contiene PII trampa
    {
      id: 204,
      name: 'Usuario Desde Cero',
      email: 'scratch@ejemplo.test',
      role: 'user',
      is_active: 1,
      plan_limits: JSON.stringify({ planName: 'starter' }),
      subscription_status: 'free',
      created_at: '2026-11-12T10:00:00.000Z',
      last_login_at: '2026-12-10T12:00:00.000Z'
    }
  ],
  attributions: [
    { user_id: 201, acquisition_channel: 'meta_ads', first_touch_channel: 'meta_ads', last_paid_touch_channel: 'meta_ads', last_paid_utm_campaign: 'camp_estetica_q4' },
    { user_id: 202, acquisition_channel: 'google_ads', first_touch_channel: 'google_ads', last_paid_touch_channel: 'google_ads', last_paid_utm_campaign: 'search_negocio' },
    { user_id: 203, acquisition_channel: 'meta_ads', first_touch_channel: 'meta_ads', last_paid_touch_channel: 'meta_ads', last_paid_utm_campaign: 'camp_estetica_q4' }
  ],
  subscriptions: [
    {
      id: 1,
      user_id: 201,
      plan_slug: 'pro',
      plan_name: 'Pro Anual',
      status: 'active',
      start_date: '2026-10-20T00:00:00.000Z',
      expires_at: '2027-10-20T00:00:00.000Z',
      created_at: '2026-10-20T00:00:00.000Z',
      hotmart_purchase_id: 'HP_TX_201'
    }
  ],
  logs: [
    { user_id: 202, action_type: 'UNLOCK_MASTER_STRATEGY_FALLBACK', entity_id: '502', created_at: '2026-11-05T10:05:00.000Z' },
    { user_id: 202, action_type: 'ADMIN_ASSIGN_PLAN', entity_id: '202', created_at: '2026-11-05T11:00:00.000Z' },
    { user_id: 203, action_type: 'UNLOCK_MASTER_STRATEGY_GEN', entity_id: '503', created_at: '2026-11-10T10:05:00.000Z' }
  ],
  dreamhostOps: [
    {
      id: 701,
      user_id: 201,
      reported_purchase_date: '2026-11-15',
      estimated_commission: 65,
      actual_commission: 65,
      currency: 'USD',
      purchase_verification_status: 'verified',
      commission_status: 'paid',
      created_at: '2026-11-15T12:00:00.000Z'
    }
  ],
  projects: [
    // Master 101 (Activo)
    {
      id: 101,
      user_id: 1,
      name: 'Master Belleza Facial',
      niche: 'Estética y Belleza',
      product_name: 'Curso Profesional Facial',
      description: 'Sistema llave en mano de belleza.',
      full_price: 197.0,
      commission_rate: 0.5,
      is_master: 1,
      is_active: 1,
      digital_product_url: 'https://producto-digital-maestro-privado.ejemplo.test/curso',
      lead_magnet_type: 'PDF',
      lead_magnet_url: 'https://cdn.ejemplo.test/lm.pdf',
      sales_page_url: 'https://ventas.ejemplo.test/facial',
      whatsapp_group_url: 'https://chat.whatsapp.com/maestro101',
      hotmart_rating: '4.9',
      hotmart_temperature: '80',
      hotmart_blueprint: '96%',
      affiliate_links: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: 'https://go.hotmart.com/MASTER_BASE_101' }]),
      strategy_json: JSON.stringify({
        shortDescription: 'Estrategia principal de estética facial.',
        summary: { overview: 'Captación orgánica + embudo WhatsApp.' },
        avatars: [{ name: 'A1' }, { name: 'A2' }],
        modules: { objections: ['precio'], benefits: ['rapidez'], testimonials: ['t1'] }
      }),
      multimedia_json: JSON.stringify({
        leadMagnets: [{ title: 'Guía PDF' }],
        thankYouPage: { upsellButtonUrl: 'https://go.hotmart.com/MASTER_BASE_101' }
      }),
      created_at: '2026-05-01T10:00:00.000Z',
      updated_at: '2026-11-20T10:00:00.000Z'
    },
    // Master 102 (Inactivo)
    {
      id: 102,
      user_id: 1,
      name: 'Master Finanzas Personales',
      niche: 'Finanzas',
      product_name: 'Método Ahorro Inteligente',
      description: 'Producto financiero educativo.',
      full_price: 97.0,
      commission_rate: 0.6,
      is_master: 1,
      is_active: 0,
      digital_product_url: '',
      lead_magnet_type: '',
      lead_magnet_url: '',
      sales_page_url: '',
      whatsapp_group_url: '',
      strategy_json: null,
      multimedia_json: null,
      created_at: '2026-04-01T10:00:00.000Z',
      updated_at: '2026-09-01T10:00:00.000Z'
    },
    // Proyecto de prueba de Admin (debe excluirse siempre de performance y de /users/1/projects)
    {
      id: 500,
      user_id: 1,
      name: 'Clon de pruebas admin',
      niche: 'Estética y Belleza',
      master_parent_id: 101,
      is_master: 0,
      created_at: '2026-11-01T10:00:00.000Z',
      updated_at: '2026-11-01T10:00:00.000Z'
    },
    // User 201 -> Master 101 (con landing publicada sin tráfico aún -> L3=true, L4=false)
    {
      id: 501,
      user_id: 201,
      name: 'Master Belleza Facial',
      niche: 'Estética y Belleza',
      product_name: 'Curso Profesional Facial',
      full_price: 197.0,
      commission_rate: 0.5,
      master_parent_id: 101,
      is_master: 0,
      affiliate_links: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: '' }]),
      strategy_json: JSON.stringify({ shortDescription: 'Personalizada 201' }),
      created_at: '2026-10-21T10:00:00.000Z',
      updated_at: '2026-11-18T10:00:00.000Z'
    },
    // User 201 -> Master 102 (solo desbloqueado -> L2)
    {
      id: 505,
      user_id: 201,
      name: 'Master Finanzas Personales',
      niche: 'Finanzas',
      product_name: 'Método Ahorro Inteligente',
      full_price: 97.0,
      commission_rate: 0.6,
      master_parent_id: 102,
      is_master: 0,
      affiliate_links: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: '' }]),
      created_at: '2026-11-08T10:00:00.000Z',
      updated_at: '2026-11-08T10:00:00.000Z'
    },
    // User 202 -> Master 101 (solo desbloqueo + estrategia fallback idéntica al maestro + hotlink del maestro -> L2, NO L3)
    {
      id: 502,
      user_id: 202,
      name: 'Master Belleza Facial',
      niche: 'Estética y Belleza',
      product_name: 'Curso Profesional Facial',
      full_price: 197.0,
      commission_rate: 0.5,
      master_parent_id: 101,
      is_master: 0,
      affiliate_links: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: 'https://go.hotmart.com/MASTER_BASE_101' }]),
      strategy_json: JSON.stringify({
        shortDescription: 'Estrategia principal de estética facial.',
        summary: { overview: 'Captación orgánica + embudo WhatsApp.' },
        avatars: [{ name: 'A1' }, { name: 'A2' }],
        modules: { objections: ['precio'], benefits: ['rapidez'], testimonials: ['t1'] }
      }),
      created_at: '2026-11-05T10:05:00.000Z',
      updated_at: '2026-11-05T10:05:00.000Z'
    },
    // User 203 -> Master 101 (L3 + L4 completo en plan FREE)
    {
      id: 503,
      user_id: 203,
      name: 'Mi Proyecto Belleza',
      niche: 'Estética y Belleza',
      product_name: 'Curso Profesional Facial',
      full_price: 197.0,
      commission_rate: 0.5,
      master_parent_id: 101,
      is_master: 0,
      affiliate_links: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: 'https://go.hotmart.com/PRIVADO_AFILIADO_203' }]),
      strategy_json: JSON.stringify({ shortDescription: 'Estrategia regenerada IA 203' }),
      created_at: '2026-11-10T10:05:00.000Z',
      updated_at: '2026-12-01T10:00:00.000Z'
    },
    // User 204 -> Desde cero con PII accidental en campos de texto libre
    {
      id: 504,
      user_id: 204,
      name: 'Proyecto usuario.personal@ejemplo.test +34 611 222 333',
      niche: 'Consultoría https://mi-hotlink-en-nombre.ejemplo.test/oferta',
      product_name: 'Mentoría Privada',
      full_price: 0,
      commission_rate: 0,
      master_parent_id: null,
      is_master: 0,
      created_at: '2026-11-12T10:05:00.000Z',
      updated_at: '2026-11-12T10:05:00.000Z'
    }
  ],
  unlockedProjects: [
    { user_id: 201, project_id: 101, created_at: '2026-10-21T10:00:00.000Z' },
    { user_id: 201, project_id: 102, created_at: '2026-11-08T10:00:00.000Z' },
    { user_id: 202, project_id: 101, created_at: '2026-11-05T10:05:00.000Z' },
    { user_id: 203, project_id: 101, created_at: '2026-11-10T10:05:00.000Z' }
  ],
  landingPages: [
    // Plantilla en maestro 101
    { id: 800, user_id: 1, project_id: 101, is_published: 1, visits: 0, whatsapp_clicks: 0, thankyou_visits: 0, created_at: '2026-05-02T10:00:00.000Z' },
    // User 201 en proyecto 501 (publicada, 0 tráfico)
    { id: 801, user_id: 201, project_id: 501, is_published: 1, custom_domain: 'estetica201.ejemplo.test', visits: 0, whatsapp_clicks: 0, thankyou_visits: 0, created_at: '2026-11-02T10:00:00.000Z' },
    // User 203 en proyecto 503 (publicada, con tráfico y leads)
    { id: 803, user_id: 203, project_id: 503, is_published: 1, custom_domain: null, visits: 180, whatsapp_clicks: 12, thankyou_visits: 24, created_at: '2026-11-11T10:00:00.000Z' }
  ],
  dailyAnalytics: [
    { page_id: 803, date: '2026-11-12', visits: 100, conversions: 2, thankyou_visits: 15 },
    { page_id: 803, date: '2026-12-05', visits: 80, conversions: 0, thankyou_visits: 9 }
  ],
  leads: [
    { id: 901, page_id: 803, name: 'Nombre Privado Lead Trampa', email: 'lead.privado.trampa@ejemplo.test', captured_at: '2026-11-12T15:00:00.000Z' },
    { id: 902, page_id: 803, name: 'Otro Lead Privado', email: 'otro.lead@ejemplo.test', captured_at: '2026-11-14T18:00:00.000Z' }
  ],
  hooks: [
    // Biblioteca en maestro 101 (2 activos generados + 1 inactivo de carga masiva)
    { id: 1001, project_id: 101, master_hook_id: null, is_active: 1, is_generated: 1, created_at: '2026-05-02T10:00:00.000Z' },
    { id: 1002, project_id: 101, master_hook_id: null, is_active: 1, is_generated: 1, created_at: '2026-05-02T10:00:00.000Z' },
    { id: 1003, project_id: 101, master_hook_id: null, is_active: 0, is_generated: 0, created_at: '2026-05-02T10:00:00.000Z' },
    // User 203 en proyecto 503: 3 desbloqueados del maestro + 1 creado propio
    { id: 1010, project_id: 503, master_hook_id: 1001, is_active: 1, is_generated: 1, created_at: '2026-11-12T10:00:00.000Z' },
    { id: 1011, project_id: 503, master_hook_id: 1002, is_active: 1, is_generated: 1, created_at: '2026-11-13T10:00:00.000Z' },
    { id: 1012, project_id: 503, master_hook_id: 1003, is_active: 1, is_generated: 1, created_at: '2026-11-14T10:00:00.000Z' },
    { id: 1013, project_id: 503, master_hook_id: null, is_active: 1, is_generated: 1, created_at: '2026-11-15T10:00:00.000Z' }
  ],
  carousels: [
    { id: 2001, project_id: 101, master_carousel_id: null, is_active: 1, is_generated: 1, created_at: '2026-05-02T10:00:00.000Z' },
    { id: 2010, project_id: 503, master_carousel_id: 2001, is_active: 1, is_generated: 1, created_at: '2026-11-13T10:00:00.000Z' }
  ],
  articles: [
    { id: 3001, user_id: 1, project_id: 101, master_article_id: null, is_active: 1, is_generated: 1, status: 'published', created_at: '2026-05-02T10:00:00.000Z' },
    { id: 3010, user_id: 203, project_id: 503, master_article_id: 3001, is_active: 1, is_generated: 1, status: 'published', unlocked_at: '2026-11-14T10:00:00.000Z', published_at: '2026-11-14T10:00:00.000Z', created_at: '2026-11-14T10:00:00.000Z' }
  ],
  emailSequences: [
    { id: 4001, user_id: 203, project_id: 503, created_at: '2026-11-15T10:00:00.000Z', updated_at: '2026-11-15T10:00:00.000Z' }
  ],
  emailMessages: [
    { id: 4101, sequence_id: 4001, is_generated: 1 },
    { id: 4102, sequence_id: 4001, is_generated: 1 }
  ],
  whatsappLaunches: [
    { id: 5001, user_id: 203, project_id: 503, created_at: '2026-11-16T10:00:00.000Z', updated_at: '2026-11-16T10:00:00.000Z' }
  ]
});

const startTestServer = async ({
  dbPool,
  env = { BI_API_SERVICE_TOKEN: REPORTING_TOKEN, BI_PROFILE_SERVICE_TOKEN: PROFILE_TOKEN },
  rateLimitPerMin = 120,
  profileRateLimitPerMin = 30,
  trustProxy = 1
} = {}) => {
  const auditLogs = [];
  const app = express();
  app.set('trust proxy', trustProxy);
  app.use(
    '/api/bi/v1',
    createBiRouter({
      dbPool,
      envProvider: () => env,
      rateLimitPerMin,
      profileRateLimitPerMin,
      profileAuditLogger: (rec) => auditLogs.push(rec)
    })
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const request = async (path, { method = 'GET', headers = {} } = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, text, json };
  };

  const close = () => new Promise((resolve) => server.close(resolve));
  return { request, close, auditLogs };
};

const assertZeroTraps = (payloadText, contextLabel) => {
  for (const trap of FORBIDDEN_TRAPS) {
    assert.equal(
      payloadText.includes(trap),
      false,
      `Fuga prohibida detectada en ${contextLabel}: ${trap.slice(0, 18)}...`
    );
  }
};

// ============================================================================
// PRUEBAS UNITARIAS DE HELPERS (PRIVACIDAD, NORMALIZACIÓN Y HOTLINKS)
// ============================================================================

test('Unit: sanitizeBiFreeText redacta emails, teléfonos, credenciales y URLs sin romper texto normal', () => {
  const res = sanitizeBiFreeText('Negocio de maria@correo.test tel +34 612 345 678 en https://go.hotmart.com/XYZ');
  assert.equal(res.redacted, true);
  assert.match(res.value, /\[email_redacted\]/);
  assert.match(res.value, /\[phone_redacted\]/);
  assert.match(res.value, /\[url_redacted\]/);
  assert.equal(res.value.includes('maria@correo.test'), false);
  assert.equal(res.value.includes('hotmart'), false);

  const secretRes = sanitizeBiFreeText(
    'Acceso Bearer abcdef1234567890 clave=MiClaveSecreta123 sk_live_51TestSecret99999 en go.hotmart.com/PRIVADO99'
  );
  assert.equal(secretRes.redacted, true);
  assert.equal(secretRes.value.includes('abcdef1234567890'), false);
  assert.equal(secretRes.value.includes('MiClaveSecreta123'), false);
  assert.equal(secretRes.value.includes('sk_live_'), false);
  assert.equal(secretRes.value.includes('PRIVADO99'), false);
  assert.match(secretRes.value, /\[credential_redacted\]/);
  assert.match(secretRes.value, /\[url_redacted\]/);

  const clean = sanitizeBiFreeText('Academia Facial 2026');
  assert.equal(clean.redacted, false);
  assert.equal(clean.value, 'Academia Facial 2026');
});

test('Unit: normalizeCommissionRate convierte ratio DECIMAL(5,4) a porcentaje y distingue 0/null', () => {
  const half = normalizeCommissionRate(0.5, 197);
  assert.equal(half.commissionRateRatio, 0.5);
  assert.equal(half.commissionRatePercent, 50);
  assert.equal(half.estimatedCommissionAmount, 98.5);

  const noPrice = normalizeCommissionRate(0.5, 0);
  assert.equal(noPrice.commissionRatePercent, 50);
  assert.equal(noPrice.estimatedCommissionAmount, null);

  const empty = normalizeCommissionRate(0, 197);
  assert.equal(empty.commissionRateRatio, null);
  assert.equal(empty.commissionRatePercent, null);
});

test('Unit: evaluateProjectHotlinkConfigured distingue hotlink propio de placeholders o URL heredada del maestro', () => {
  assert.equal(
    evaluateProjectHotlinkConfigured({
      childAffiliateLinks: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: '' }]),
      masterAffiliateLinks: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: 'https://go.hotmart.com/MASTER' }])
    }),
    false
  );

  // URL idéntica al maestro NO cuenta como hotlink propio configurado
  assert.equal(
    evaluateProjectHotlinkConfigured({
      childAffiliateLinks: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: 'https://go.hotmart.com/MASTER' }]),
      masterAffiliateLinks: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: 'https://go.hotmart.com/MASTER' }])
    }),
    false
  );

  // URL propia del usuario SÍ cuenta como true
  assert.equal(
    evaluateProjectHotlinkConfigured({
      childAffiliateLinks: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: 'https://go.hotmart.com/PROPIO_USER' }]),
      masterAffiliateLinks: JSON.stringify([{ label: 'Hotlink_Precio_Full', url: 'https://go.hotmart.com/MASTER' }])
    }),
    true
  );
});

// ============================================================================
// SEGURIDAD, AISLAMIENTO DE CREDENCIALES Y RATE LIMITING
// ============================================================================

test('Seguridad: aislamiento estricto entre BI_API_SERVICE_TOKEN, BI_PROFILE_SERVICE_TOKEN y JWT admin', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();
  const dbPool = createRichMockPool(buildStandardFixture());
  const { request, close } = await startTestServer({ dbPool });

  try {
    const adminJwt = jwt.sign({ id: 1, role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });

    // 1. /master-projects y /master-projects/performance solo aceptan BI_API_SERVICE_TOKEN
    for (const path of ['/api/bi/v1/master-projects', '/api/bi/v1/master-projects/performance']) {
      const noToken = await request(path);
      assert.equal(noToken.status, 401);

      const withProfileToken = await request(path, { headers: { Authorization: `Bearer ${PROFILE_TOKEN}` } });
      assert.equal(withProfileToken.status, 401);

      const withAdminJwt = await request(path, { headers: { Authorization: `Bearer ${adminJwt}` } });
      assert.equal(withAdminJwt.status, 401);

      const postBlocked = await request(path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
      });
      assert.equal(postBlocked.status, 405);

      const ok = await request(path, { headers: { Authorization: `Bearer ${REPORTING_TOKEN}` } });
      assert.equal(ok.status, 200);
      assert.match(ok.headers.get('cache-control') || '', /no-store/);
    }

    // 2. /users/:id/projects solo acepta BI_PROFILE_SERVICE_TOKEN
    const noTok = await request('/api/bi/v1/users/203/projects');
    assert.equal(noTok.status, 401);

    const withReportingTok = await request('/api/bi/v1/users/203/projects', {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(withReportingTok.status, 401);

    const withAdmin = await request('/api/bi/v1/users/203/projects', {
      headers: { Authorization: `Bearer ${adminJwt}` }
    });
    assert.equal(withAdmin.status, 401);

    const deleteBlocked = await request('/api/bi/v1/users/203/projects', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(deleteBlocked.status, 405);

    const okProfile = await request('/api/bi/v1/users/203/projects', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(okProfile.status, 200);
    assert.match(okProfile.headers.get('cache-control') || '', /no-store/);
    assert.equal(okProfile.headers.get('x-bi-profile-scope'), 'single-user-projects');

    // Admin ID 1 siempre 404 en /users/1/projects
    const adminLookup = await request('/api/bi/v1/users/1/projects', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(adminLookup.status, 404);
    assert.equal(adminLookup.json.code, 'BI_PROFILE_USER_NOT_FOUND');
  } finally {
    await close();
  }
});

test('Seguridad: rate limiting en /master-projects y resistencia a spoofing de X-Forwarded-For en /users/:id/projects', async () => {
  resetBiRateLimitStore();
  resetBiProfileRateLimitStore();
  const dbPool = createRichMockPool(buildStandardFixture());
  const { request, close } = await startTestServer({
    dbPool,
    rateLimitPerMin: 2,
    profileRateLimitPerMin: 2
  });

  try {
    // /master-projects: 2 permitidas, 3a -> 429
    assert.equal((await request('/api/bi/v1/master-projects', { headers: { Authorization: `Bearer ${REPORTING_TOKEN}` } })).status, 200);
    assert.equal((await request('/api/bi/v1/master-projects', { headers: { Authorization: `Bearer ${REPORTING_TOKEN}` } })).status, 200);
    assert.equal((await request('/api/bi/v1/master-projects', { headers: { Authorization: `Bearer ${REPORTING_TOKEN}` } })).status, 429);

    // /users/:id/projects: rotar X-Forwarded-For NO evade el bucket del token autenticado
    const r1 = await request('/api/bi/v1/users/203/projects', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'X-Forwarded-For': '198.51.100.1' }
    });
    const r2 = await request('/api/bi/v1/users/203/projects', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'X-Forwarded-For': '198.51.100.2' }
    });
    const r3 = await request('/api/bi/v1/users/203/projects', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}`, 'X-Forwarded-For': '198.51.100.3' }
    });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
    assert.equal(r3.json.code, 'BI_PROFILE_RATE_LIMIT_EXCEEDED');
  } finally {
    await close();
  }
});

// ============================================================================
// CATÁLOGO DE PROYECTOS MAESTROS (`GET /api/bi/v1/master-projects`)
// ============================================================================

test('Catálogo: devuelve inventario, disponibilidad, estrategia resumida, filtros y cero PII/URLs privadas', async () => {
  resetBiRateLimitStore();
  const dbPool = createRichMockPool(buildStandardFixture());
  const { request, close } = await startTestServer({ dbPool });

  try {
    const res = await request('/api/bi/v1/master-projects?page=1&limit=10', {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(res.status, 200);
    assertZeroTraps(res.text, '/master-projects');

    assert.equal(res.json.summary.totalMasterProjects, 2);
    assert.equal(res.json.summary.activeMasterProjects, 1);
    assert.equal(res.json.summary.inactiveMasterProjects, 1);

    const m101 = res.json.items.find((i) => i.masterProjectId === 101);
    assert.ok(m101);
    assert.equal(m101.category, null);
    assert.equal(m101.digitalProduct.price, 197);
    assert.equal(m101.digitalProduct.currency, null);
    assert.equal(m101.digitalProduct.commissionRatePercent, 50);
    assert.equal(m101.digitalProduct.estimatedCommissionAmount, 98.5);
    assert.equal(m101.digitalProduct.hasProductUrl, true);
    assert.equal(m101.libraryInventory.reels.available, 2);
    assert.equal(m101.libraryInventory.reels.totalInMaster, 3);
    assert.equal(m101.libraryInventory.carousels.available, 1);
    assert.equal(m101.libraryInventory.articles.available, 1);
    assert.equal(m101.readiness.hasStrategy, true);
    assert.equal(m101.readiness.hasLeadMagnet, true);
    assert.equal(m101.readiness.hasThankYouPage, true);
    assert.equal(m101.strategySummary.avatarsCount, 2);

    // Filtro availability=inactive + includeStrategySummary=false
    const inactiveRes = await request('/api/bi/v1/master-projects?availability=inactive&includeStrategySummary=false', {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(inactiveRes.status, 200);
    assert.equal(inactiveRes.json.items.length, 1);
    assert.equal(inactiveRes.json.items[0].masterProjectId, 102);
    assert.equal(inactiveRes.json.items[0].strategySummary, null);

    // Parámetro no soportado -> 400
    const badParam = await request('/api/bi/v1/master-projects?exportAll=true', {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(badParam.status, 400);
  } finally {
    await close();
  }
});

// ============================================================================
// RENDIMIENTO COMERCIAL: DEDUPLICACIÓN, L1-L4, COHORTES Y PAGINACIÓN
// ============================================================================

test('Performance: cero doble conteo multi-proyecto, totales independientes de paginación, L3/L4 vs PRO', async () => {
  resetBiRateLimitStore();
  const dbPool = createRichMockPool(buildStandardFixture());
  const { request, close } = await startTestServer({ dbPool });

  try {
    // Página 1 con limit=1 (solo Master 101 en items, pero portfolioTotalsDeduplicated cubre TODOS)
    const p1 = await request(
      '/api/bi/v1/master-projects/performance?from=2026-11-01&to=2026-11-30&page=1&limit=1',
      { headers: { Authorization: `Bearer ${REPORTING_TOKEN}` } }
    );
    assert.equal(p1.status, 200);
    assertZeroTraps(p1.text, '/master-projects/performance page=1');
    assert.equal(p1.json.items.length, 1);
    assert.equal(p1.json.meta.pagination.totalItems, 2);

    // Página 2 con limit=1 (Master 102)
    const p2 = await request(
      '/api/bi/v1/master-projects/performance?from=2026-11-01&to=2026-11-30&page=2&limit=1',
      { headers: { Authorization: `Bearer ${REPORTING_TOKEN}` } }
    );
    assert.equal(p2.status, 200);
    assert.equal(p2.json.items.length, 1);

    // Totales deduplicados IDÉNTICOS entre página 1 y página 2
    assert.deepEqual(p1.json.portfolioTotalsDeduplicated, p2.json.portfolioTotalsDeduplicated);

    const totals = p1.json.portfolioTotalsDeduplicated;
    // Usuarios únicos con maestro (excluyendo admin 1 y scratch 204): {201, 202, 203} = 3
    assert.equal(totals.uniqueUsersWithUnlockedMaster, 3);
    // User 201 tiene 2 maestros (101 y 102)
    assert.equal(totals.usersWithMultipleMasterProjects, 1);
    // Total child projects (excluyendo admin 500 y scratch 504): 501, 505, 502, 503 = 4
    assert.equal(totals.totalAssociatedChildProjects, 4);
    // PRO activos sin duplicar: {201, 202} = 2 (NO 3)
    assert.equal(totals.currentlyActiveProUsers, 2);
    assert.equal(totals.currentlyFreeUsers, 1);
    // DreamHost sin duplicar: 1 operación ($65 USD), aunque user 201 esté en 101 y 102
    assert.equal(totals.dreamhostLifetimeAssociated.operationsCount, 1);
    assert.equal(totals.dreamhostLifetimeAssociated.financialsByCurrency[0].collectedRevenue, 65);
    // Scratch project 504 reportado por separado
    assert.equal(totals.unlinkedScratchProjectsSummary.totalProjects, 1);
    assert.equal(totals.unlinkedScratchProjectsSummary.uniqueUsers, 1);

    // Validar Master 101 en detalle
    const m101 = p1.json.items[0];
    assert.equal(m101.masterProjectId, 101);
    // 3 usuarios (201, 202, 203) — Admin 1 excluido
    assert.equal(m101.userScopedMetricsAssociated.uniqueUsersUnlocked, 3);
    // L3: 201 (landing) y 203 (landing+hotlink+reels+email) = 2; 202 (solo fallback + hotlink maestro + PRO) NO cuenta en L3
    assert.equal(m101.projectScopedMetrics.commercialLevelsByProject.l3EffectiveImplementationProjectsCount, 2);
    assert.equal(m101.userScopedMetricsAssociated.commercialLevelsByUser.l3EffectiveImplementationUsersCount, 2);
    // L4: solo 203 (landing publicada + visitas + leads) = 1; 202 tiene PRO pero NO es L4
    assert.equal(m101.projectScopedMetrics.commercialLevelsByProject.l4CommercializationProjectsCount, 1);
    assert.equal(m101.userScopedMetricsAssociated.commercialLevelsByUser.l4CommercializationUsersCount, 1);
    // Hotlinks propios: solo 203 (202 tenía URL heredada del maestro)
    assert.equal(m101.projectScopedMetrics.hotlinks.projectsWithHotlinkConfigured, 1);
    // Contenidos: reels 3 desbloqueados + 1 propio = 4 generados
    assert.equal(m101.projectScopedMetrics.contentActions.reels.unlockedFromMaster, 3);
    assert.equal(m101.projectScopedMetrics.contentActions.reels.createdOwn, 1);
    assert.equal(m101.projectScopedMetrics.contentActions.reels.generatedTotal, 4);
    // Tráfico y leads: lifetime 180 visitas vs periodo nov 100 visitas; whatsappClicksInPeriod = null (no disponible por día)
    assert.equal(m101.projectScopedMetrics.funnelTrafficAndLeads.historicalLifetime.visits, 180);
    assert.equal(m101.projectScopedMetrics.funnelTrafficAndLeads.historicalLifetime.capturedLeads, 2);
    assert.equal(m101.projectScopedMetrics.funnelTrafficAndLeads.inPeriod.visits, 100);
    assert.equal(m101.projectScopedMetrics.funnelTrafficAndLeads.inPeriod.capturedLeads, 2);
    assert.equal(m101.projectScopedMetrics.funnelTrafficAndLeads.inPeriod.whatsappClicks, null);
    // Denominadores documentados
    assert.ok(p1.json.meta.percentageDefinitions.proSharePct);
    assert.ok(p1.json.meta.percentageDefinitions.l3EffectiveImplementationUserRatePct);

    // Cohorte adquirida en noviembre (202 y 203) vs desbloqueo en noviembre (201 en 102, 202 y 203 en 101)
    const cohortAcq = await request(
      '/api/bi/v1/master-projects/performance?from=2026-11-01&to=2026-11-30&cohortScope=acquired_in_period',
      { headers: { Authorization: `Bearer ${REPORTING_TOKEN}` } }
    );
    assert.equal(cohortAcq.status, 200);
    assert.equal(cohortAcq.json.portfolioTotalsDeduplicated.uniqueUsersWithUnlockedMaster, 2);

    const cohortUnl = await request(
      '/api/bi/v1/master-projects/performance?from=2026-11-01&to=2026-11-30&cohortScope=unlocked_in_period',
      { headers: { Authorization: `Bearer ${REPORTING_TOKEN}` } }
    );
    assert.equal(cohortUnl.status, 200);
    assert.equal(cohortUnl.json.portfolioTotalsDeduplicated.uniqueUsersWithUnlockedMaster, 3);

    // cohortScope=acquired_in_period sin fechas -> 400
    const missingDates = await request(
      '/api/bi/v1/master-projects/performance?cohortScope=acquired_in_period',
      { headers: { Authorization: `Bearer ${REPORTING_TOKEN}` } }
    );
    assert.equal(missingDates.status, 400);
    assert.equal(missingDates.json.code, 'BI_DATE_WINDOW_REQUIRED');
  } finally {
    await close();
  }
});

test('Performance: devuelve 422 explícito cuando se supera el límite de agregación segura', async () => {
  resetBiRateLimitStore();
  const dbPool = createRichMockPool({
    ...buildStandardFixture(),
    simulateLargeChildCount: 50001
  });
  const { request, close } = await startTestServer({ dbPool });

  try {
    const res = await request('/api/bi/v1/master-projects/performance', {
      headers: { Authorization: `Bearer ${REPORTING_TOKEN}` }
    });
    assert.equal(res.status, 422);
    assert.equal(res.json.code, 'BI_AGGREGATION_LIMIT_EXCEEDED');
  } finally {
    await close();
  }
});

// ============================================================================
// PROYECTOS INDIVIDUALES DE UN USUARIO (`GET /api/bi/v1/users/:id/projects`)
// ============================================================================

test('Individual: devuelve implementación real, herencia vs propio, sanitización de PII y auditoría limpia', async () => {
  resetBiProfileRateLimitStore();
  const dbPool = createRichMockPool(buildStandardFixture());
  const { request, close, auditLogs } = await startTestServer({ dbPool });

  try {
    // 1. User 203 (FREE con L3+L4 completo)
    const r203 = await request('/api/bi/v1/users/203/projects', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(r203.status, 200);
    assertZeroTraps(r203.text, '/users/203/projects');
    assert.equal(r203.json.planStatusIndependent.isActivePro, false);
    assert.equal(r203.json.items.length, 1);

    const p503 = r203.json.items[0];
    assert.equal(p503.creationMode, 'unlocked_from_master');
    assert.equal(p503.originMasterProject.masterProjectId, 101);
    assert.equal(p503.implementationStatus.stage, 'commercializing_with_leads');
    assert.equal(p503.implementationStatus.commercialLevels.l3EffectiveImplementation, true);
    assert.equal(p503.implementationStatus.commercialLevels.l4CommercializationSignals, true);
    assert.equal(p503.implementationStatus.hasHotlinkConfigured, true);
    assert.equal(p503.implementationStatus.hasPublishedLanding, true);
    assert.equal(p503.implementationStatus.strategy.strategyOrigin, 'auto_generated_on_unlock');
    assert.equal(p503.toolsUsage.reels.unlockedFromMaster, 3);
    assert.equal(p503.toolsUsage.reels.createdOwn, 1);
    assert.equal(p503.toolsUsage.emailMarketing.generatedMessagesCount, 2);
    assert.equal(p503.toolsUsage.whatsappLaunches.launchesCount, 1);
    assert.equal(p503.aggregatedPerformance.visits, 180);
    assert.equal(p503.aggregatedPerformance.capturedLeads, 2);

    // 2. User 202 (PRO activo pero solo desbloqueo + fallback -> NO L3, NO L4, NO hotlink propio)
    const r202 = await request('/api/bi/v1/users/202/projects', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(r202.status, 200);
    assert.equal(r202.json.planStatusIndependent.isActivePro, true);
    const p502 = r202.json.items[0];
    assert.equal(p502.implementationStatus.stage, 'created_or_unlocked_only');
    assert.equal(p502.implementationStatus.commercialLevels.l3EffectiveImplementation, false);
    assert.equal(p502.implementationStatus.commercialLevels.l4CommercializationSignals, false);
    assert.equal(p502.implementationStatus.hasHotlinkConfigured, false);
    assert.equal(p502.implementationStatus.strategy.strategyOrigin, 'inherited_master_fallback');

    // 3. User 204 (creado desde cero + sanitización de PII en nombre/nicho)
    const r204 = await request('/api/bi/v1/users/204/projects', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(r204.status, 200);
    assertZeroTraps(r204.text, '/users/204/projects');
    assert.equal(r204.json.meta.privacySanitization.freeTextFieldsRedactedCount, 2);
    assert.equal(r204.json.items[0].creationMode, 'created_from_scratch');
    assert.equal(r204.json.items[0].originMasterProject, null);
    assert.match(r204.json.items[0].name, /\[email_redacted\]/);
    assert.match(r204.json.items[0].name, /\[phone_redacted\]/);
    assert.match(r204.json.items[0].niche, /\[url_redacted\]/);

    // 4. Validación estricta de ID único y parámetros whitelisted
    const multiId = await request('/api/bi/v1/users/201,202/projects', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(multiId.status, 400);

    const unsupportedParam = await request('/api/bi/v1/users/203/projects?includeEmail=true', {
      headers: { Authorization: `Bearer ${PROFILE_TOKEN}` }
    });
    assert.equal(unsupportedParam.status, 400);

    // 5. Logs de auditoría estructurados sin PII
    const auditText = JSON.stringify(auditLogs);
    assertZeroTraps(auditText, 'auditLogs');
    assert.ok(auditLogs.some((l) => l.event === 'bi_user_projects_access' && l.outcome === 'granted' && l.targetUserId === 203));
  } finally {
    await close();
  }
});
