import express from 'express';
import pool from '../db.js';
import { createBiAuthMiddleware, BI_API_VERSION } from '../biAuthMiddleware.js';
import {
  BiValidationError,
  getBiHealth,
  getBiSummary,
  getBiUsers,
  getBiAcquisition,
  getBiActivation,
  getBiDreamhost
} from '../biReportingService.js';

/**
 * Fase 3 — Rutas de la API Empresarial BI de Solo Lectura (`/api/bi/v1/*`).
 *
 * Todas las rutas exigen el token de servicio dedicado (`BI_API_SERVICE_TOKEN`),
 * rechazan cualquier método distinto de GET/HEAD y nunca exponen PII ni secretos.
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
  rateLimitPerMin = null
} = {}) => {
  const router = express.Router();

  // Middleware global del router: solo lectura + fail-closed + rate-limit + token dedicado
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
