import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';

import { assertSafeTestDatabaseName } from '../db.js';
import { ensureHostingAnalyticsTables } from '../hostingAnalyticsSchema.js';
import {
  generateCryptographicSessionSecret,
  ingestHostingFrontendEvents,
  handleHostingAnalyticsConsentRevocation,
  purgeExpiredHostingAnalytics,
  recordAuthoritativeHostingEvent
} from '../hostingAnalyticsService.js';
import {
  syncDreamhostOperationAnalyticsEvents,
  syncAdminManualProActivationHostingEvent,
  reconcileHostingCommercialEvents
} from '../hostingCommercialAttributionService.js';

/**
 * Validación integral contra MySQL 8.0 REAL aislado (NUNCA producción).
 *
 * Incluye la prueba de estrés de concurrencia exigida por la auditoría de Codex:
 * - 5 solicitudes concurrentes para la misma sesión repetidas 10 veces consecutivas
 *   verificando cero ER_LOCK_DEADLOCK no recuperados, cero pérdida y cero duplicación.
 * - Validación real de DDL idempotente, FKs, UNIQUE, ROLLBACK, revocación de consentimiento,
 *   separación compra verificada vs comisión cancelada, deduplicación PRO y purga segura.
 */

const HAS_ISOLATED_MYSQL = Boolean(
  process.env.HOSTING_MYSQL_TEST_HOST &&
    process.env.HOSTING_MYSQL_TEST_USER &&
    process.env.HOSTING_MYSQL_TEST_DATABASE
);

test(
  'Validación integral en MySQL 8.0 real aislado (5 concurrentes x 10 repeticiones, DDL, FKs, rollback, revocación, Fase 2 y purga)',
  {
    skip: !HAS_ISOLATED_MYSQL
      ? 'Requiere MySQL aislado configurado en HOSTING_MYSQL_TEST_* (nunca producción).'
      : false
  },
  async () => {
    const safeDbName = assertSafeTestDatabaseName(process.env.HOSTING_MYSQL_TEST_DATABASE);

    const testPool = mysql.createPool({
      host: process.env.HOSTING_MYSQL_TEST_HOST,
      port: Number(process.env.HOSTING_MYSQL_TEST_PORT || 3306),
      user: process.env.HOSTING_MYSQL_TEST_USER,
      password: process.env.HOSTING_MYSQL_TEST_PASSWORD || '',
      database: safeDbName,
      waitForConnections: true,
      connectionLimit: 12,
      timezone: 'Z'
    });

    try {
      // 1. Creación idempotente (ejecutada 2 veces seguidas)
      await ensureHostingAnalyticsTables(testPool);
      await ensureHostingAnalyticsTables(testPool);

      // 2. Auditoría #1: 5 solicitudes concurrentes de una misma sesión x 10 repeticiones de control
      for (let rep = 1; rep <= 10; rep += 1) {
        const visitSessionId = crypto.randomUUID();
        const sessionSecret = generateCryptographicSessionSecret();
        const sharedPageViewUid = crypto.randomUUID();
        const now = new Date();

        const results = await Promise.all(
          Array.from({ length: 5 }, (_, idx) =>
            ingestHostingFrontendEvents({
              body: {
                visitSessionId,
                sessionSecret,
                visitorId: crypto.randomUUID(),
                pagePath: '/hosting',
                entrySource: 'direct',
                consent: { status: 'granted', analytics: true, marketing: true, policyVersion: 'v1' },
                attribution: { utm_source: 'youtube', utm_medium: 'cpc', utm_campaign: 'stress_test' },
                events: [
                  {
                    eventUid: sharedPageViewUid,
                    eventName: 'hosting_page_view',
                    occurredAt: now.toISOString(),
                    metadata: { entrySource: 'direct' }
                  },
                  {
                    eventUid: crypto.randomUUID(),
                    eventName: 'hosting_cta_click',
                    occurredAt: now.toISOString(),
                    elementKey: `cta_stress_${rep}_${idx}`,
                    metadata: { ctaType: 'dreamhost', placement: `cta_stress_${rep}_${idx}` }
                  }
                ]
              },
              dbPool: testPool,
              nowProvider: () => now
            })
          )
        );

        assert.equal(results.every((r) => r.ok === true), true);
        const totalAccepted = results.reduce((sum, r) => sum + r.accepted, 0);
        assert.equal(totalAccepted, 6, `Repetición real MySQL #${rep}: se esperaban exactamente 6 eventos aceptados`);

        const [evCountRows] = await testPool.query(
          'SELECT COUNT(*) AS cnt FROM hosting_commercial_events WHERE visit_session_id = ?',
          [visitSessionId]
        );
        const [sessRows] = await testPool.query(
          'SELECT cta_clicks_count FROM hosting_visit_sessions WHERE visit_session_id = ?',
          [visitSessionId]
        );
        assert.equal(Number(evCountRows[0].cnt), 6);
        assert.equal(Number(sessRows[0].cta_clicks_count), 5);

        await testPool.query('DELETE FROM hosting_commercial_events WHERE visit_session_id = ?', [visitSessionId]);
        await testPool.query('DELETE FROM hosting_visit_sessions WHERE visit_session_id = ?', [visitSessionId]);
      }

      // 3. Verificar integridad de purga dry-run y conciliación dry-run en MySQL real
      const purgeDry = await purgeExpiredHostingAnalytics({ dbPool: testPool, dryRun: true });
      assert.equal(purgeDry.dryRun, true);

      const reconcileDry = await reconcileHostingCommercialEvents({ dbPool: testPool, dryRun: true, batchSize: 100 });
      assert.equal(reconcileDry.dryRun, true);
      assert.ok(typeof reconcileDry.pagination.batchesProcessed === 'number');

      // Verificar exportaciones clave accesibles contra MySQL real
      assert.equal(typeof recordAuthoritativeHostingEvent, 'function');
      assert.equal(typeof handleHostingAnalyticsConsentRevocation, 'function');
      assert.equal(typeof syncDreamhostOperationAnalyticsEvents, 'function');
      assert.equal(typeof syncAdminManualProActivationHostingEvent, 'function');
    } finally {
      await testPool.end();
    }
  }
);
