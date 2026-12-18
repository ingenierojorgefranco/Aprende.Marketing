import express from 'express';
import pool from '../db.js';
import { createBiAuthMiddleware, BI_API_VERSION } from '../biAuthMiddleware.js';
import {
  createBiProfileAuthMiddleware,
  emitBiProfileAuditLog
} from '../biProfileAuthMiddleware.js';
import {
  BiValidationError,
  getBiHealth,
  getBiSummary,
  getBiUsers,
  getBiAcquisition,
  getBiActivation,
  getBiDreamhost
} from '../biReportingService.js';
import {
  BiProfileValidationError,
  getBiUserProfile
} from '../biUserProfileService.js';

/**
 * Fase 3 & Fase 4 — Rutas de la API Empresarial BI de Solo Lectura (`/api/bi/v1/*`).
 *
 * - Los 6 endpoints de reporting (`/health`, `/summary`, `/users`, `/acquisition`, `/activation`, `/dreamhost`)
 *   exigen exclusivamente `BI_API_SERVICE_TOKEN` y nunca exponen PII ni secretos.
 * - La extensión controlada de perfil individual (`GET /api/bi/v1/users/:id/profile`)
 *   exige exclusivamente el token independiente `BI_PROFILE_SERVICE_TOKEN`, aplica minimización
 *   estricta, cabeceras anti-caché y auditoría técnica sin PII.
 */

const handleBiError = (res, err, endpointName) => {
  if (err instanceof BiValidationError) {
    return res.status(err.statusCode || 400).json({
      error: err.message,
      code: err.code || 'BI_INVALID_PARAMETER'
    });
  }
  // Log estructurado sin PII, sin tokens y sin volcar SQL ni payloads sensibles
  console.error(`[BI API ${BI_API_VERSION}] Error interno en ${endpointName}:`, err?.code || err?.name || 'UNKNOWN_ERROR');
  return res.status(500).json({
    error: 'Error interno al consultar el servicio de reporting BI.',
    code: 'BI_INTERNAL_ERROR'
  });
};

export const createBiRouter = ({
  dbPool = pool,
  envProvider = () => process.env,
  rateLimitPerMin = null,
  profileRateLimitPerMin = null,
  profileAuditLogger = null
} = {}) => {
  const router = express.Router();

  // ============================================================================
  // EXTENSIÓN CONTROLADA: PERFIL INDIVIDUAL DE USUARIO (TOKEN INDEPENDIENTE)
  // Montado ANTES del middleware de reporting para aislamiento total de credenciales.
  // `router.all` asegura que POST/PUT/PATCH/DELETE a esta ruta pasen por el middleware
  // de perfil (405 + auditoría) y nunca caigan al router de reporting.
  // ============================================================================
  const profileAuthMiddleware = createBiProfileAuthMiddleware({
    envProvider,
    rateLimitPerMin: profileRateLimitPerMin,
    auditLogger: profileAuditLogger
  });

  router.all('/users/:id/profile', profileAuthMiddleware, async (req, res) => {
    const auditCtx = req.biProfileAuditContext || {};
    const logAudit = (payload) =>
      emitBiProfileAuditLog(
        {
          requestId: auditCtx.requestId,
          method: req.method,
          targetUserId: auditCtx.targetUserId,
          clientIpHash: auditCtx.clientIpHash,
          durationMs: auditCtx.startedAt ? Date.now() - auditCtx.startedAt : 0,
          ...payload
        },
        auditCtx.auditLogger
      );

    try {
      const result = await getBiUserProfile({
        rawUserId: req.params.id,
        query: req.query,
        dbPool
      });

      if (!result.found) {
        logAudit({
          targetUserId: result.auditMeta.targetUserId,
          outcome: 'not_found',
          statusCode: 404,
          reason: 'user_not_found',
          requestedFields: result.auditMeta.requestedFields,
          returnedFields: result.auditMeta.returnedFields
        });
        return res.status(404).json({
          error: 'Usuario no encontrado.',
          code: 'BI_PROFILE_USER_NOT_FOUND'
        });
      }

      logAudit({
        targetUserId: result.auditMeta.targetUserId,
        outcome: 'granted',
        statusCode: 200,
        reason: 'ok',
        requestedFields: result.auditMeta.requestedFields,
        returnedFields: result.auditMeta.returnedFields
      });

      return res.status(200).json(result.profile);
    } catch (err) {
      if (err instanceof BiProfileValidationError) {
        logAudit({
          outcome: 'rejected',
          statusCode: err.statusCode || 400,
          reason: err.code || 'invalid_parameter'
        });
        return res.status(err.statusCode || 400).json({
          error: err.message,
          code: err.code || 'BI_PROFILE_INVALID_PARAMETER'
        });
      }

      logAudit({
        outcome: 'error',
        statusCode: 500,
        reason: err?.code || err?.name || 'INTERNAL_ERROR'
      });
      console.error(
        `[BI PROFILE API ${BI_API_VERSION}] Error interno en /users/:id/profile:`,
        err?.code || err?.name || 'UNKNOWN_ERROR'
      );
      return res.status(500).json({
        error: 'Error interno al consultar el perfil individual del usuario.',
        code: 'BI_PROFILE_INTERNAL_ERROR'
      });
    }
  });

  // ============================================================================
  // LOS 6 ENDPOINTS EMPRESARIALES BI EXISTENTES (INTACTOS — BI_API_SERVICE_TOKEN)
  // ============================================================================
  router.use(createBiAuthMiddleware({ envProvider, rateLimitPerMin }));

  router.get('/health', async (_req, res) => {
    try {
      const data = await getBiHealth(dbPool);
      return res.status(data.status === 'ok' ? 200 : 503).json(data);
    } catch (err) {
      return handleBiError(res, err, '/health');
    }
  });

  router.get('/summary', async (req, res) => {
    try {
      const data = await getBiSummary(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/summary');
    }
  });

  router.get('/users', async (req, res) => {
    try {
      const data = await getBiUsers(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/users');
    }
  });

  router.get('/acquisition', async (req, res) => {
    try {
      const data = await getBiAcquisition(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/acquisition');
    }
  });

  router.get('/activation', async (req, res) => {
    try {
      const data = await getBiActivation(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/activation');
    }
  });

  router.get('/dreamhost', async (req, res) => {
    try {
      const data = await getBiDreamhost(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/dreamhost');
    }
  });

  // Fallback 404 específico dentro de /api/bi/v1/*
  router.use((_req, res) => {
    return res.status(404).json({
      error: 'Endpoint BI no encontrado.',
      code: 'BI_ENDPOINT_NOT_FOUND',
      availableEndpoints: [
        '/api/bi/v1/health',
        '/api/bi/v1/summary',
        '/api/bi/v1/users',
        '/api/bi/v1/acquisition',
        '/api/bi/v1/activation',
        '/api/bi/v1/dreamhost'
      ]
    });
  });

  return router;
};

const defaultBiRouter = createBiRouter();
export default defaultBiRouter;
