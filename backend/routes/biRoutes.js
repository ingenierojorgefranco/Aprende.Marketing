import express from 'express';
import pool from '../db.js';
import { createBiAuthMiddleware, BI_API_VERSION } from '../biAuthMiddleware.js';
import {
  createBiProfileAuthMiddleware,
  emitBiProfileAuditLog,
  DEFAULT_BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN,
  MAX_BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN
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
  LOOKUP_MAX_BODY_BYTES,
  getBiUserProfile,
  lookupBiUserIdByEmail
} from '../biUserProfileService.js';
import {
  getBiMasterProjectsCatalog,
  getBiMasterProjectsPerformance,
  getBiUserProjects
} from '../biMasterProjectsService.js';
import {
  getBiHostingFunnel,
  getBiHostingEngagement,
  getBiHostingAttribution
} from '../biHostingService.js';

/**
 * Fase 3 & Fase 4 — Rutas de la API Empresarial BI de Solo Lectura (`/api/bi/v1/*`).
 *
 * - Los 6 endpoints de reporting (`/health`, `/summary`, `/users`, `/acquisition`, `/activation`, `/dreamhost`)
 *   exigen exclusivamente `BI_API_SERVICE_TOKEN` y nunca exponen PII ni secretos.
 * - Las extensiones controladas del servicio de perfiles (`GET /api/bi/v1/users/:id/profile` y
 *   `POST /api/bi/v1/users/lookup`) exigen exclusivamente el token independiente `BI_PROFILE_SERVICE_TOKEN`,
 *   aplican minimización estricta, cabeceras anti-caché y auditoría técnica sin PII.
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
  lookupRateLimitPerMin = null,
  profileAuditLogger = null
} = {}) => {
  const router = express.Router();

  // ============================================================================
  // EXTENSIÓN CONTROLADA 1: BÚSQUEDA EXACTA POR CORREO (TOKEN INDEPENDIENTE)
  // POST de solo lectura para evitar correos en URLs/logs HTTP. Devuelve solo { userId }.
  // ============================================================================
  const lookupAuthMiddleware = createBiProfileAuthMiddleware({
    envProvider,
    rateLimitPerMin: lookupRateLimitPerMin,
    auditLogger: profileAuditLogger,
    allowedMethods: ['POST'],
    endpoint: '/api/bi/v1/users/lookup',
    auditEvent: 'bi_user_email_lookup',
    rateLimitEnvVar: 'BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN',
    defaultRateLimitPerMin: DEFAULT_BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN,
    maxRateLimitPerMin: MAX_BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN,
    rateLimitBucketPrefix: 'profile_lookup',
    profileScope: 'single-user-lookup'
  });

  // Parser JSON estricto (<= 1024 bytes) ejecutado SOLO tras pasar método, token y rate limit.
  // Si el JSON está malformado o excede el límite, el manejador dedicado devuelve 400
  // sin registrar jamás `err.message`, `err.body` ni el stack en consola/logs.
  const lookupJsonParser = express.json({
    limit: LOOKUP_MAX_BODY_BYTES,
    strict: false,
    type: 'application/json'
  });

  const lookupJsonErrorHandler = (err, req, res, next) => {
    if (!err) return next();
    const auditCtx = req.biProfileAuditContext || {};
    const isTooLarge = err?.type === 'entity.too.large' || err?.status === 413;
    const code = isTooLarge ? 'BI_PROFILE_PAYLOAD_TOO_LARGE' : 'BI_PROFILE_INVALID_PAYLOAD';
    const message = isTooLarge
      ? 'El cuerpo de la petición excede el tamaño máximo permitido.'
      : 'El cuerpo JSON proporcionado no es válido.';

    emitBiProfileAuditLog(
      {
        event: auditCtx.event || 'bi_user_email_lookup',
        endpoint: auditCtx.endpoint || '/api/bi/v1/users/lookup',
        requestId: auditCtx.requestId,
        method: req.method,
        targetUserId: null,
        matched: false,
        outcome: 'rejected',
        statusCode: 400,
        reason: code,
        clientIpHash: auditCtx.clientIpHash,
        durationMs: auditCtx.startedAt ? Date.now() - auditCtx.startedAt : 0
      },
      auditCtx.auditLogger
    );

    return res.status(400).json({ error: message, code });
  };

  router.all('/users/lookup', lookupAuthMiddleware, lookupJsonParser, lookupJsonErrorHandler, async (req, res) => {
    const auditCtx = req.biProfileAuditContext || {};
    const logAudit = (payload) =>
      emitBiProfileAuditLog(
        {
          event: auditCtx.event || 'bi_user_email_lookup',
          endpoint: auditCtx.endpoint || '/api/bi/v1/users/lookup',
          requestId: auditCtx.requestId,
          method: req.method,
          targetUserId: null,
          clientIpHash: auditCtx.clientIpHash,
          durationMs: auditCtx.startedAt ? Date.now() - auditCtx.startedAt : 0,
          ...payload
        },
        auditCtx.auditLogger
      );

    try {
      const lookup = await lookupBiUserIdByEmail({
        body: req.body,
        query: req.query,
        contentType: req.headers?.['content-type'] || '',
        contentLength: req.headers?.['content-length'] ?? null,
        dbPool
      });

      if (!lookup.found) {
        logAudit({
          targetUserId: null,
          matched: false,
          outcome: 'not_found',
          statusCode: 404,
          reason: 'user_not_found'
        });
        return res.status(404).json({
          error: 'Usuario no encontrado.',
          code: 'BI_PROFILE_USER_NOT_FOUND'
        });
      }

      logAudit({
        targetUserId: lookup.auditMeta.targetUserId,
        matched: true,
        outcome: 'granted',
        statusCode: 200,
        reason: 'ok'
      });

      return res.status(200).json(lookup.result);
    } catch (err) {
      if (err instanceof BiProfileValidationError) {
        logAudit({
          targetUserId: null,
          matched: false,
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
        targetUserId: null,
        matched: false,
        outcome: 'error',
        statusCode: 500,
        reason: err?.code || err?.name || 'INTERNAL_ERROR'
      });
      console.error(
        `[BI PROFILE API ${BI_API_VERSION}] Error interno en /users/lookup:`,
        err?.code || err?.name || 'UNKNOWN_ERROR'
      );
      return res.status(500).json({
        error: 'Error interno al consultar el usuario por correo electrónico.',
        code: 'BI_PROFILE_INTERNAL_ERROR'
      });
    }
  });

  // ============================================================================
  // EXTENSIÓN CONTROLADA 2: PERFIL INDIVIDUAL DE USUARIO (TOKEN INDEPENDIENTE)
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
  // EXTENSIÓN CONTROLADA 3: PROYECTOS INDIVIDUALES DE UN USUARIO (TOKEN INDEPENDIENTE)
  // Aislado bajo BI_PROFILE_SERVICE_TOKEN (solo lectura, único usuario no-admin, sin PII).
  // ============================================================================
  const userProjectsAuthMiddleware = createBiProfileAuthMiddleware({
    envProvider,
    rateLimitPerMin: profileRateLimitPerMin,
    auditLogger: profileAuditLogger,
    allowedMethods: ['GET', 'HEAD'],
    endpoint: '/api/bi/v1/users/:id/projects',
    auditEvent: 'bi_user_projects_access',
    rateLimitBucketPrefix: 'profile_projects',
    profileScope: 'single-user-projects'
  });

  router.all('/users/:id/projects', userProjectsAuthMiddleware, async (req, res) => {
    const auditCtx = req.biProfileAuditContext || {};
    const logAudit = (payload) =>
      emitBiProfileAuditLog(
        {
          event: auditCtx.event || 'bi_user_projects_access',
          endpoint: auditCtx.endpoint || '/api/bi/v1/users/:id/projects',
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
      const response = await getBiUserProjects({
        rawUserId: req.params.id,
        query: req.query,
        dbPool
      });

      if (!response.found) {
        logAudit({
          targetUserId: response.auditMeta.targetUserId,
          outcome: 'not_found',
          statusCode: 404,
          reason: 'user_not_found'
        });
        return res.status(404).json({
          error: 'Usuario no encontrado.',
          code: 'BI_PROFILE_USER_NOT_FOUND'
        });
      }

      logAudit({
        targetUserId: response.auditMeta.targetUserId,
        outcome: 'granted',
        statusCode: 200,
        reason: 'ok'
      });

      return res.status(200).json(response.result);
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
        `[BI PROFILE API ${BI_API_VERSION}] Error interno en /users/:id/projects:`,
        err?.code || err?.name || 'UNKNOWN_ERROR'
      );
      return res.status(500).json({
        error: 'Error interno al consultar los proyectos individuales del usuario.',
        code: 'BI_PROFILE_INTERNAL_ERROR'
      });
    }
  });

  // ============================================================================
  // LOS 6 ENDPOINTS EMPRESARIALES BI EXISTENTES + CATÁLOGO/RENDIMIENTO MAESTROS
  // (TODOS BAJO BI_API_SERVICE_TOKEN)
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

  router.get('/master-projects', async (req, res) => {
    try {
      const data = await getBiMasterProjectsCatalog(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/master-projects');
    }
  });

  router.get('/master-projects/performance', async (req, res) => {
    try {
      const data = await getBiMasterProjectsPerformance(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/master-projects/performance');
    }
  });

  // Fase 4 — Analítica comercial de `/hosting` y `/oferta` (solo lectura bajo BI_API_SERVICE_TOKEN)
  router.get('/hosting/funnel', async (req, res) => {
    try {
      const data = await getBiHostingFunnel(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/hosting/funnel');
    }
  });

  router.get('/hosting/engagement', async (req, res) => {
    try {
      const data = await getBiHostingEngagement(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/hosting/engagement');
    }
  });

  router.get('/hosting/attribution', async (req, res) => {
    try {
      const data = await getBiHostingAttribution(req.query, dbPool);
      return res.json(data);
    } catch (err) {
      return handleBiError(res, err, '/hosting/attribution');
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
        '/api/bi/v1/dreamhost',
        '/api/bi/v1/master-projects',
        '/api/bi/v1/master-projects/performance',
        '/api/bi/v1/hosting/funnel',
        '/api/bi/v1/hosting/engagement',
        '/api/bi/v1/hosting/attribution'
      ]
    });
  });

  return router;
};

const defaultBiRouter = createBiRouter();
export default defaultBiRouter;
