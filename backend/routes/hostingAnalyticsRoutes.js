import express from 'express';
import pool from '../db.js';
import { createOptionalAuthMiddleware } from '../authMiddleware.js';
import { resolveClientIpRaw } from '../biProfileAuthMiddleware.js';
import {
  HostingAnalyticsError,
  MAX_INGEST_PAYLOAD_BYTES,
  MAX_STITCH_PAYLOAD_BYTES,
  ingestHostingFrontendEvents,
  stitchHostingVisitSession
} from '../hostingAnalyticsService.js';

/**
 * Fase 1 — Rutas de Ingesta Segura y Vinculación de Sesiones (`/api/hosting-analytics/*`).
 *
 * - `POST /api/hosting-analytics/events`: ingesta por lotes (<= 15 eventos, <= 16 KB) con
 *   `optionalAuthMiddleware` fail-closed (credencial inválida => 401/403, nunca degradada a anónimo),
 *   soporte seguro para `fetch(..., { keepalive: true })` y fallback `navigator.sendBeacon`
 *   (`application/json` o `text/plain` JSON válido), validación estricta por evento y rate limiting.
 * - `POST /api/hosting-analytics/sessions/stitch`: vinculación explícita de sesión anónima a usuario
 *   autenticado (JWT obligatorio + prueba criptográfica `sessionSecret`, <= 2 KB).
 */

export const DEFAULT_HOSTING_INGEST_RATE_LIMIT_PER_MIN = 90;
export const DEFAULT_HOSTING_STITCH_RATE_LIMIT_PER_MIN = 20;
const MAX_INGEST_RATE_LIMIT_PER_MIN = 600;
const MAX_STITCH_RATE_LIMIT_PER_MIN = 120;
const MAX_RATE_LIMIT_BUCKETS = 5000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

const rateLimitStore = new Map();

export const resetHostingAnalyticsRateLimitStore = () => {
  rateLimitStore.clear();
};

const parseRateLimit = (env, envVar, override, defaultVal, maxVal) => {
  const candidate =
    override !== null && override !== undefined
      ? Number(override)
      : Number(env?.[envVar]);
  if (Number.isInteger(candidate) && candidate >= 1 && candidate <= maxVal) {
    return candidate;
  }
  return defaultVal;
};

const checkRateLimit = (bucketKey, maxPerMin, nowMs = Date.now()) => {
  let bucket = rateLimitStore.get(bucketKey);
  if (!bucket || nowMs >= bucket.resetAt) {
    if (!bucket && rateLimitStore.size >= MAX_RATE_LIMIT_BUCKETS) {
      const oldestKey = rateLimitStore.keys().next().value;
      if (oldestKey !== undefined) rateLimitStore.delete(oldestKey);
    }
    bucket = { count: 0, resetAt: nowMs + RATE_LIMIT_WINDOW_MS };
    rateLimitStore.set(bucketKey, bucket);
  }
  bucket.count += 1;
  const remaining = Math.max(0, maxPerMin - bucket.count);
  const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - nowMs) / 1000));
  return {
    allowed: bucket.count <= maxPerMin,
    limit: maxPerMin,
    remaining,
    retryAfterSeconds
  };
};

const applyAnalyticsSecurityHeaders = (res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
};

/**
 * Parser estricto (<= 16 KB) compatible con `fetch` (`application/json`) y `navigator.sendBeacon`
 * (`application/json` o `text/plain` conteniendo JSON válido). Nunca registra el cuerpo en logs.
 */
const createStrictIngestBodyParser = (maxBytes) => {
  const textAndJsonParser = express.text({
    limit: maxBytes,
    type: ['application/json', 'application/*+json', 'text/plain']
  });

  return (req, res, next) => {
    // Si ya fue parseado por un harness de prueba (no por body-parser global)
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && Object.keys(req.body).length > 0) {
      return next();
    }

    textAndJsonParser(req, res, (err) => {
      if (err) {
        const isTooLarge = err?.type === 'entity.too.large' || err?.status === 413;
        return res.status(isTooLarge ? 413 : 400).json({
          error: isTooLarge
            ? 'El payload excede el tamaño máximo permitido.'
            : 'No se pudo procesar el cuerpo de la solicitud.',
          code: isTooLarge ? 'HOSTING_ANALYTICS_PAYLOAD_TOO_LARGE' : 'HOSTING_ANALYTICS_INVALID_PAYLOAD'
        });
      }

      if (typeof req.body !== 'string' || !req.body.trim()) {
        return res.status(400).json({
          error: 'Se requiere un cuerpo JSON válido.',
          code: 'HOSTING_ANALYTICS_EMPTY_BODY'
        });
      }

      try {
        req.body = JSON.parse(req.body);
      } catch {
        return res.status(400).json({
          error: 'El cuerpo JSON proporcionado no es válido.',
          code: 'HOSTING_ANALYTICS_INVALID_JSON'
        });
      }

      return next();
    });
  };
};

const createStrictJsonOnlyParser = (maxBytes) => {
  const jsonParser = express.json({
    limit: maxBytes,
    strict: true,
    type: 'application/json'
  });

  return (req, res, next) => {
    jsonParser(req, res, (err) => {
      if (!err) return next();
      const isTooLarge = err?.type === 'entity.too.large' || err?.status === 413;
      return res.status(isTooLarge ? 413 : 400).json({
        error: isTooLarge
          ? 'El payload excede el tamaño máximo permitido.'
          : 'El cuerpo JSON proporcionado no es válido.',
        code: isTooLarge ? 'HOSTING_ANALYTICS_PAYLOAD_TOO_LARGE' : 'HOSTING_ANALYTICS_INVALID_JSON'
      });
    });
  };
};

export const createHostingAnalyticsRouter = ({
  dbPool = pool,
  envProvider = () => process.env,
  rateLimitPerMin = null,
  stitchRateLimitPerMin = null,
  nowProvider = () => new Date()
} = {}) => {
  const router = express.Router();
  const optionalAuth = createOptionalAuthMiddleware({ dbPool });

  const requireAuth = async (req, res, next) => {
    return optionalAuth(req, res, () => {
      if (!req.user || !req.user.id) {
        return res.status(401).json({
          error: 'Autenticación requerida para vincular la sesión.',
          code: 'HOSTING_STITCH_UNAUTHORIZED'
        });
      }
      return next();
    });
  };

  const makeRateLimitMiddleware = ({ bucketPrefix, envVar, override, defaultVal, maxVal }) => (req, res, next) => {
    const env = typeof envProvider === 'function' ? envProvider() : process.env;
    const limit = parseRateLimit(env, envVar, override, defaultVal, maxVal);
    const clientIp = resolveClientIpRaw(req);
    const rate = checkRateLimit(`${bucketPrefix}:${clientIp}`, limit, nowProvider().getTime());

    res.setHeader('X-RateLimit-Limit', String(rate.limit));
    res.setHeader('X-RateLimit-Remaining', String(rate.remaining));

    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSeconds));
      return res.status(429).json({
        error: 'Se superó el límite temporal de solicitudes de analítica. Intenta nuevamente en unos segundos.',
        code: 'HOSTING_ANALYTICS_RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }
    return next();
  };

  // Cabeceras defensivas en toda la ruta
  router.use((_req, res, next) => {
    applyAnalyticsSecurityHeaders(res);
    return next();
  });

  const enforcePostOnly = (req, res, next) => {
    if (String(req.method || '').toUpperCase() !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({
        error: 'Método no permitido. Solo se acepta POST.',
        code: 'HOSTING_ANALYTICS_METHOD_NOT_ALLOWED'
      });
    }
    return next();
  };

  const ingestRateLimit = makeRateLimitMiddleware({
    bucketPrefix: 'hosting_ingest',
    envVar: 'HOSTING_ANALYTICS_RATE_LIMIT_PER_MIN',
    override: rateLimitPerMin,
    defaultVal: DEFAULT_HOSTING_INGEST_RATE_LIMIT_PER_MIN,
    maxVal: MAX_INGEST_RATE_LIMIT_PER_MIN
  });

  const stitchRateLimit = makeRateLimitMiddleware({
    bucketPrefix: 'hosting_stitch',
    envVar: 'HOSTING_ANALYTICS_STITCH_RATE_LIMIT_PER_MIN',
    override: stitchRateLimitPerMin,
    defaultVal: DEFAULT_HOSTING_STITCH_RATE_LIMIT_PER_MIN,
    maxVal: MAX_STITCH_RATE_LIMIT_PER_MIN
  });

  const ingestBodyParser = createStrictIngestBodyParser(MAX_INGEST_PAYLOAD_BYTES);
  const stitchBodyParser = createStrictJsonOnlyParser(MAX_STITCH_PAYLOAD_BYTES);

  // 1. Ingesta segura de eventos de frontend (/hosting y /oferta)
  router.all('/events', enforcePostOnly, ingestRateLimit, optionalAuth, ingestBodyParser, async (req, res) => {
    try {
      const result = await ingestHostingFrontendEvents({
        body: req.body,
        authenticatedUserId: req.user?.id ?? null,
        userAgent: req.headers?.['user-agent'] || '',
        dbPool,
        nowProvider
      });
      return res.status(200).json(result);
    } catch (err) {
      if (err instanceof HostingAnalyticsError) {
        return res.status(err.statusCode || 400).json({
          error: err.message,
          code: err.code || 'HOSTING_ANALYTICS_INVALID_INPUT'
        });
      }
      console.warn('[HostingAnalytics] Error interno en /events:', err?.code || err?.name || 'UNKNOWN_ERROR');
      return res.status(500).json({
        error: 'Error interno al registrar eventos analíticos.',
        code: 'HOSTING_ANALYTICS_INTERNAL_ERROR'
      });
    }
  });

  // 2. Vinculación explícita y verificada de sesión anónima -> usuario autenticado
  router.all('/sessions/stitch', enforcePostOnly, stitchRateLimit, requireAuth, stitchBodyParser, async (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({
          error: 'Se requiere un objeto JSON válido.',
          code: 'HOSTING_ANALYTICS_INVALID_BODY'
        });
      }
      const allowedStitchKeys = new Set(['visitSessionId', 'sessionSecret']);
      for (const key of Object.keys(body)) {
        if (!allowedStitchKeys.has(key)) {
          return res.status(400).json({
            error: `Campo no permitido "${key}" en /sessions/stitch.`,
            code: 'HOSTING_ANALYTICS_UNKNOWN_FIELD'
          });
        }
      }

      const result = await stitchHostingVisitSession({
        userId: req.user.id,
        visitSessionId: body.visitSessionId,
        sessionSecret: body.sessionSecret,
        dbPool,
        nowProvider
      });
      return res.status(200).json(result);
    } catch (err) {
      if (err instanceof HostingAnalyticsError) {
        return res.status(err.statusCode || 400).json({
          error: err.message,
          code: err.code || 'HOSTING_STITCH_ERROR'
        });
      }
      console.warn('[HostingAnalytics] Error interno en /sessions/stitch:', err?.code || err?.name || 'UNKNOWN_ERROR');
      return res.status(500).json({
        error: 'Error interno al vincular la sesión de visita.',
        code: 'HOSTING_ANALYTICS_INTERNAL_ERROR'
      });
    }
  });

  router.use((_req, res) => {
    return res.status(404).json({
      error: 'Endpoint de analítica de /hosting no encontrado.',
      code: 'HOSTING_ANALYTICS_ENDPOINT_NOT_FOUND'
    });
  });

  return router;
};

const defaultHostingAnalyticsRouter = createHostingAnalyticsRouter();
export default defaultHostingAnalyticsRouter;
