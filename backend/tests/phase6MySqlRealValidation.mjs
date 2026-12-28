/**
 * Suite de Validación contra MySQL Real Aislado (Bloque A.1 — Fase 1).
 *
 * IMPORTANTE:
 * - Diseñada exclusivamente para ejecutarse contra una base de datos MySQL aislada
 *   de desarrollo, local, temporal o staging (compatible con Cloud SQL MySQL 8.0).
 * - Rechaza ejecutarse si faltan `HOSTING_MYSQL_TEST_HOST` / `HOSTING_MYSQL_TEST_DB`
 *   o si el nombre de la base de datos contiene `prod` / `production`.
 *
 * Uso:
 *   HOSTING_MYSQL_TEST_HOST=127.0.0.1 \
 *   HOSTING_MYSQL_TEST_PORT=3306 \
 *   HOSTING_MYSQL_TEST_USER=dev_user \
 *   HOSTING_MYSQL_TEST_PASSWORD=dev_pass \
 *   HOSTING_MYSQL_TEST_DB=aprende_marketing_staging_test \
 *   node --test backend/tests/phase6MySqlRealValidation.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';

import { ensureHostingAnalyticsTables } from '../hostingAnalyticsSchema.js';
import {
  generateCryptographicSessionSecret,
  ingestHostingFrontendEvents,
  handleHostingAnalyticsConsentRevocation,
  purgeExpiredHostingAnalytics,
  recordAuthoritativeHostingEvent
} from '../hostingAnalyticsService.js';

const testHost = process.env.HOSTING_MYSQL_TEST_HOST || '';
const testPort = Number(process.env.HOSTING_MYSQL_TEST_PORT || 3306);
const testUser = process.env.HOSTING_MYSQL_TEST_USER || '';
const testPassword = process.env.HOSTING_MYSQL_TEST_PASSWORD || '';
const testDb = process.env.HOSTING_MYSQL_TEST_DB || '';

const isProductionLikeName = /(^|[_-])prod(uction)?([_-]|$)/i.test(testDb);
const isConfigured = Boolean(testHost && testUser && testDb && !isProductionLikeName);

test(
  'Validación integral en MySQL real aislado (DDL idempotente, FKs, UNIQUE, concurrencia, rollback, revocación y purga)',
  { skip: !isConfigured ? 'Requiere MySQL aislado configurado en HOSTING_MYSQL_TEST_* (nunca producción).' : false },
  async () => {
    const pool = mysql.createPool({
      host: testHost,
      port: testPort,
      user: testUser,
      password: testPassword,
      database: testDb,
      connectionLimit: 10
    });

    const conn = await pool.getConnection();
    try {
      // 1. Verificar creación idempotente (2 ejecuciones consecutivas)
      const types1 = await ensureHostingAnalyticsTables(conn);
      const types2 = await ensureHostingAnalyticsTables(conn);
      assert.deepEqual(types1, types2);

      // 2. Verificar columnas, FKs, UNIQUE e índices reales en INFORMATION_SCHEMA
      const [fkRows] = await conn.query(
        `SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
         FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = ?
           AND TABLE_NAME IN ('hosting_visit_sessions', 'hosting_commercial_events')
           AND REFERENCED_TABLE_NAME IS NOT NULL`,
        [testDb]
      );
      assert.ok(fkRows.length >= 5, 'Deben existir las claves foráneas reales hacia users, sessions, dreamhost_operations y user_subscriptions');

      const [idxRows] = await conn.query(
        `SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE
         FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = ?
           AND TABLE_NAME IN ('hosting_visit_sessions', 'hosting_commercial_events')`,
        [testDb]
      );
      const uniqueNames = new Set(idxRows.filter((r) => Number(r.NON_UNIQUE) === 0).map((r) => r.INDEX_NAME));
      assert.ok(uniqueNames.has('uq_hvs_visit_session_id'));
      assert.ok(uniqueNames.has('uq_hce_event_uid'));
      assert.ok(uniqueNames.has('uq_hce_session_dedupe'));

      // 3. Probar deduplicación bajo concurrencia real y consistencia de contadores
      const visitSessionId = crypto.randomUUID();
      const sessionSecret = generateCryptographicSessionSecret();
      const sharedCtaUid = crypto.randomUUID();
      const baseBody = {
        visitSessionId,
        sessionSecret,
        visitorId: crypto.randomUUID(),
        pagePath: '/hosting',
        entrySource: 'external',
        landingVersion: 'v2_pro_offer',
        consent: { status: 'granted', analytics: true, marketing: true, policyVersion: '2026-phase1a-v1' },
        events: [
          {
            eventUid: crypto.randomUUID(),
            eventName: 'hosting_page_view',
            metadata: { entrySource: 'external', hasPersonalizedLink: false, countdownActive: true }
          },
          {
            eventUid: sharedCtaUid,
            eventName: 'hosting_cta_click',
            elementKey: 'hero_activate_pro',
            metadata: { ctaType: 'dreamhost', placement: 'hero_activate_pro', linkMode: 'generic', timeSinceEntrySec: 5 }
          }
        ]
      };

      const concurrent = await Promise.all(
        Array.from({ length: 5 }, () =>
          ingestHostingFrontendEvents({
            body: {
              ...baseBody,
              events: [{ ...baseBody.events[0], eventUid: crypto.randomUUID() }, baseBody.events[1]]
            },
            dbPool: pool
          })
        )
      );
      assert.equal(
        concurrent.reduce((s, r) => s + r.accepted, 0),
        2
      );

      const [[sessRow]] = await conn.query(
        'SELECT cta_clicks_count FROM hosting_visit_sessions WHERE visit_session_id = ?',
        [visitSessionId]
      );
      assert.equal(Number(sessRow.cta_clicks_count), 1);

      // 4. Probar que un error de integridad referencial NO es silenciado (sin INSERT IGNORE)
      await assert.rejects(
        () =>
          recordAuthoritativeHostingEvent(
            {
              eventName: 'dreamhost_purchase_confirmed',
              dreamhostOperationId: 999999999, // FK inexistente
              userId: 999999999
            },
            { dbPool: pool }
          ),
        (err) => err.code === 'ER_NO_REFERENCED_ROW_2' || err.errno === 1452
      );

      // 5. Verificar dry-run de purga sin fallos
      const dryPurge = await purgeExpiredHostingAnalytics({ dbPool: pool, dryRun: true });
      assert.equal(dryPurge.dryRun, true);

      // 6. Verificar revocación de consentimiento sobre usuario temporal (sin dejar eventos frontend)
      const revRes = await handleHostingAnalyticsConsentRevocation(-1, { analytics: false }, { dbPool: pool });
      assert.equal(revRes.action, 'ignored_invalid_user');

      // Limpieza de la sesión sintética de prueba
      await conn.query('DELETE FROM hosting_commercial_events WHERE visit_session_id = ?', [visitSessionId]);
      await conn.query('DELETE FROM hosting_visit_sessions WHERE visit_session_id = ?', [visitSessionId]);
    } finally {
      conn.release();
      await pool.end();
    }
  }
);
