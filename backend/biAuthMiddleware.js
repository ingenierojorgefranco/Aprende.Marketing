import crypto from 'node:crypto';

/**
 * Fase 3 — Autenticación y protección de solo lectura para la API BI (`/api/bi/v1/*`).
 *
 * Principios de seguridad:
 * 1. Token de servicio dedicado (`BI_API_SERVICE_TOKEN`), independiente de los JWT de usuario/admin.
 * 2. Fail-closed: si `BI_API_SERVICE_TOKEN` no está configurado, es un marcador de ejemplo o tiene
 *    menos de 32 caracteres, toda la API BI permanece deshabilitada (`503 Service Unavailable`).
 * 3. Comparación en tiempo constante mediante SHA-256 + `crypto.timingSafeEqual`.
 * 4. Solo acepta el token en cabeceras (`Authorization: Bearer <token>` o `X-BI-Service-Token`),
 *    nunca en parámetros de URL para evitar fugas en logs de acceso.
 * 5. Solo lectura estricta: rechaza cualquier método distinto de `GET` / `HEAD` con `405`.
 * 6. Límite acotado de peticiones por minuto en memoria para contener abusos o fuerza bruta.
 */

export const BI_API_VERSION = 'v1';
export const BI_TOKEN_MIN_LENGTH = 32;
export const DEFAULT_BI_RATE_LIMIT_PER_MIN = 120;
const MAX_RATE_LIMIT_BUCKETS = 2000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

const FORBIDDEN_PLACEHOLDER_PATTERNS = [
  'change_me',
  'changeme',
  'replace_me',
  'replaceme',
  'your_token',
  'your-token',
  'placeholder',
  'example_token',
  'test_token_only',
  'secret_here'
];

const rateLimitStore = new Map();

export const resetBiRateLimitStore = () => {
  rateLimitStore.clear();
};

/**
 * Evalúa si el token de servicio BI está configurado de forma válida y segura.
 * Nunca devuelve el valor del token en mensajes de error ni en logs.
 */
export const getBiAuthConfig = (env = process.env) => {
  const raw = typeof env?.BI_API_SERVICE_TOKEN === 'string'
    ? env.BI_API_SERVICE_TOKEN.trim()
    : '';

  if (!raw) {
    return {
      enabled: false,
      reason: 'unconfigured',
      expectedDigest: null
    };
  }

  const lower = raw.toLowerCase();
  if (FORBIDDEN_PLACEHOLDER_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return {
      enabled: false,
      reason: 'placeholder_rejected',
      expectedDigest: null
    };
  }

  if (raw.length < BI_TOKEN_MIN_LENGTH) {
    return {
      enabled: false,
      reason: 'token_too_short',
      expectedDigest: null
    };
  }

  return {
    enabled: true,
    reason: 'configured',
    expectedDigest: crypto.createHash('sha256').update(raw, 'utf8').digest()
  };
};

/**
 * Compara en tiempo constante un token suministrado contra el digest SHA-256 esperado.
 * Hashear primero garantiza igual longitud de buffers (32 bytes) sin filtrar longitud por timing.
 */
export const verifyBiServiceToken = (providedToken, expectedDigest) => {
  if (typeof providedToken !== 'string' || !expectedDigest || !Buffer.isBuffer(expectedDigest)) {
    return false;
  }
  const trimmed = providedToken.trim();
  if (!trimmed || trimmed.length < BI_TOKEN_MIN_LENGTH) {
    return false;
  }
  // Defensa adicional: rechazar explícitamente tokens con formato JWT (header.payload.signature)
  // para reforzar la separación respecto a sesiones de usuarios/administradores.
  if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed)) {
    return false;
  }

  const providedDigest = crypto.createHash('sha256').update(trimmed, 'utf8').digest();
  if (providedDigest.length !== expectedDigest.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
};

/**
 * Extrae el token exclusivamente desde cabeceras HTTP estándar.
 * No acepta tokens en query string ni en cookies.
 */
export const extractBiServiceToken = (req) => {
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
    if (match && match[1]) {
      return match[1].trim();
    }
  }

  const customHeader = req?.headers?.['x-bi-service-token'];
  if (typeof customHeader === 'string' && customHeader.trim()) {
    return customHeader.trim();
  }

  return null;
};

const resolveClientKey = (req) => {
  const ip = req?.ip || req?.socket?.remoteAddress || 'unknown';
  return String(ip).slice(0, 100);
};

const parseRateLimitPerMin = (env = process.env, override = null) => {
  const candidate = override !== null && override !== undefined
    ? Number(override)
    : Number(env?.BI_API_RATE_LIMIT_PER_MIN);
  if (Number.isInteger(candidate) && candidate >= 1 && candidate <= 1000) {
    return candidate;
  }
  return DEFAULT_BI_RATE_LIMIT_PER_MIN;
};

const checkRateLimit = (clientKey, maxPerMin, nowMs = Date.now()) => {
  let bucket = rateLimitStore.get(clientKey);
  if (!bucket || nowMs >= bucket.resetAt) {
    if (!bucket && rateLimitStore.size >= MAX_RATE_LIMIT_BUCKETS) {
      const oldestKey = rateLimitStore.keys().next().value;
      if (oldestKey !== undefined) rateLimitStore.delete(oldestKey);
    }
    bucket = { count: 0, resetAt: nowMs + RATE_LIMIT_WINDOW_MS };
    rateLimitStore.set(clientKey, bucket);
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

/**
 * Crea el middleware Express para proteger `/api/bi/v1/*`.
 * Permite inyectar `envProvider` y `rateLimitPerMin` en pruebas automatizadas.
 */
export const createBiAuthMiddleware = ({
  envProvider = () => process.env,
  rateLimitPerMin = null
} = {}) => {
  return (req, res, next) => {
    // Cabeceras defensivas en todas las respuestas de la API BI (server-to-server, sin CORS abierto)
    res.removeHeader('Access-Control-Allow-Origin');
    res.removeHeader('Access-Control-Allow-Credentials');
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-BI-API-Version', BI_API_VERSION);
    res.setHeader('X-BI-API-Mode', 'read-only');

    // 1. Defensa en profundidad: solo lectura estricta (GET / HEAD)
    const method = String(req.method || '').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return res.status(405).json({
        error: 'La API empresarial de reporting BI es estrictamente de solo lectura (solo GET).',
        code: 'BI_READ_ONLY_METHOD_NOT_ALLOWED'
      });
    }

    // 2. Fail-closed: si el token de servicio no está configurado o es inválido, la API queda deshabilitada
    const env = typeof envProvider === 'function' ? envProvider() : process.env;
    const config = getBiAuthConfig(env);
    if (!config.enabled) {
      return res.status(503).json({
        error: 'La API empresarial de reporting BI está deshabilitada porque no hay un token de servicio válido configurado.',
        code: 'BI_API_DISABLED'
      });
    }

    // 3. Control de tasa por origen para contener fuerza bruta o consultas abusivas
    const limitPerMin = parseRateLimitPerMin(env, rateLimitPerMin);
    const rate = checkRateLimit(resolveClientKey(req), limitPerMin);
    res.setHeader('X-RateLimit-Limit', String(rate.limit));
    res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSeconds));
      return res.status(429).json({
        error: 'Se ha superado el límite temporal de consultas a la API BI. Intenta nuevamente en unos segundos.',
        code: 'BI_RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }

    // 4. Verificación en tiempo constante del token dedicado
    const providedToken = extractBiServiceToken(req);
    if (!providedToken || !verifyBiServiceToken(providedToken, config.expectedDigest)) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="aprende-marketing-bi-v1"');
      return res.status(401).json({
        error: 'Token de servicio BI ausente o inválido.',
        code: 'BI_UNAUTHORIZED'
      });
    }

    req.biClient = Object.freeze({
      authenticated: true,
      readOnly: true,
      apiVersion: BI_API_VERSION
    });

    return next();
  };
};

export const requireBiServiceAuth = createBiAuthMiddleware();
