import crypto from 'node:crypto';
import {
  BI_API_VERSION,
  BI_TOKEN_MIN_LENGTH,
  getBiAuthConfig,
  verifyBiServiceToken
} from './biAuthMiddleware.js';

/**
 * Fase 4 (Extensión controlada) — Autenticación aislada, rate limiting, cabeceras
 * anti-caché y auditoría técnica sin PII para `GET /api/bi/v1/users/:id/profile`.
 *
 * Principios de seguridad:
 * 1. Token dedicado independiente `BI_PROFILE_SERVICE_TOKEN` (mínimo 32 caracteres).
 * 2. Fail-closed: deshabilitado (`503`) si falta, es corto, usa marcador de ejemplo
 *    o coincide con `BI_API_SERVICE_TOKEN` (aislamiento obligatorio de credenciales).
 * 3. Comparación en tiempo constante (SHA-256 + `crypto.timingSafeEqual`) y rechazo
 *    explícito de JWTs de administrador/usuario.
 * 4. Solo lectura estricta (`GET` / `HEAD`; `405` en cualquier otro método).
 * 5. Solo acepta el token en `Authorization: Bearer <token>` o `X-BI-Profile-Token`
 *    (nunca `X-BI-Service-Token`, nunca query string ni cookies).
 * 6. Límite de tasa independiente y más estricto (por defecto 30 req/min).
 * 7. Auditoría técnica estructurada sin guardar nombres, correos, teléfonos,
 *    identificadores de WhatsApp ni credenciales en los logs.
 */

export const DEFAULT_BI_PROFILE_RATE_LIMIT_PER_MIN = 30;
export const DEFAULT_BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN = 15;
const MAX_PROFILE_RATE_LIMIT_PER_MIN = 300;
const MAX_LOOKUP_RATE_LIMIT_PER_MIN = 120;
const MAX_PROFILE_RATE_LIMIT_BUCKETS = 2000;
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

const profileRateLimitStore = new Map();

export const resetBiProfileRateLimitStore = () => {
  profileRateLimitStore.clear();
};

/**
 * Evalúa si `BI_PROFILE_SERVICE_TOKEN` está configurado de forma segura y
 * estrictamente separada de `BI_API_SERVICE_TOKEN`.
 */
export const getBiProfileAuthConfig = (env = process.env) => {
  const raw =
    typeof env?.BI_PROFILE_SERVICE_TOKEN === 'string'
      ? env.BI_PROFILE_SERVICE_TOKEN.trim()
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

  const profileDigest = crypto.createHash('sha256').update(raw, 'utf8').digest();

  // Aislamiento obligatorio: BI_PROFILE_SERVICE_TOKEN no puede ser idéntico a BI_API_SERVICE_TOKEN
  const reportingConfig = getBiAuthConfig(env);
  if (
    reportingConfig.enabled &&
    reportingConfig.expectedDigest &&
    profileDigest.length === reportingConfig.expectedDigest.length &&
    crypto.timingSafeEqual(profileDigest, reportingConfig.expectedDigest)
  ) {
    return {
      enabled: false,
      reason: 'token_must_be_distinct',
      expectedDigest: null
    };
  }

  // Defensa adicional incluso si BI_API_SERVICE_TOKEN tiene valor corto pero igual
  const rawReporting =
    typeof env?.BI_API_SERVICE_TOKEN === 'string' ? env.BI_API_SERVICE_TOKEN.trim() : '';
  if (rawReporting) {
    const rawReportingDigest = crypto.createHash('sha256').update(rawReporting, 'utf8').digest();
    if (
      profileDigest.length === rawReportingDigest.length &&
      crypto.timingSafeEqual(profileDigest, rawReportingDigest)
    ) {
      return {
        enabled: false,
        reason: 'token_must_be_distinct',
        expectedDigest: null
      };
    }
  }

  return {
    enabled: true,
    reason: 'configured',
    expectedDigest: profileDigest
  };
};

/**
 * Extrae el token exclusivamente desde `Authorization: Bearer` o `X-BI-Profile-Token`.
 * Nunca acepta `X-BI-Service-Token`, query string ni cookies.
 */
export const extractBiProfileServiceToken = (req) => {
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
    if (match && match[1]) {
      return match[1].trim();
    }
  }

  const profileHeader = req?.headers?.['x-bi-profile-token'];
  if (typeof profileHeader === 'string' && profileHeader.trim()) {
    return profileHeader.trim();
  }

  return null;
};

const normalizeIpToken = (raw) => {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^::ffff:/i, '').slice(0, 100);
};

/**
 * Extrae la IP de origen resistente a suplantación de `X-Forwarded-For`:
 * - Sin proxy de confianza (`trust proxy` desactivado): usa únicamente `req.socket.remoteAddress`
 *   e ignora por completo `X-Forwarded-For`.
 * - Detrás de proxy (Google Cloud Run GFE): toma SIEMPRE la última entrada (extremo derecho)
 *   de `X-Forwarded-For`, que es la añadida por el balanceador gestionado, ignorando cualquier
 *   IP falsa inyectada por el cliente al inicio de la cabecera (incluso si `trust proxy` fuera `true`).
 */
export const resolveClientIpRaw = (req) => {
  const remoteAddr = normalizeIpToken(req?.socket?.remoteAddress || '');
  const trustProxy = typeof req?.app?.get === 'function' ? req.app.get('trust proxy') : false;

  if (trustProxy) {
    const xff = req?.headers?.['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const hops = xff
        .split(',')
        .map((part) => normalizeIpToken(part))
        .filter(Boolean);
      if (hops.length > 0) {
        return hops[hops.length - 1];
      }
    }
  }

  return remoteAddr || normalizeIpToken(req?.ip || '') || 'unknown';
};

export const hashClientIdentifier = (value) => {
  return crypto
    .createHash('sha256')
    .update(String(value || 'unknown'), 'utf8')
    .digest('hex')
    .slice(0, 16);
};

const parseBoundedRateLimitPerMin = ({
  env = process.env,
  envVarName = 'BI_PROFILE_RATE_LIMIT_PER_MIN',
  override = null,
  defaultVal = DEFAULT_BI_PROFILE_RATE_LIMIT_PER_MIN,
  maxVal = MAX_PROFILE_RATE_LIMIT_PER_MIN
} = {}) => {
  const candidate =
    override !== null && override !== undefined
      ? Number(override)
      : Number(env?.[envVarName]);
  if (Number.isInteger(candidate) && candidate >= 1 && candidate <= maxVal) {
    return candidate;
  }
  return defaultVal;
};

const checkProfileRateLimit = (clientKey, maxPerMin, nowMs = Date.now()) => {
  let bucket = profileRateLimitStore.get(clientKey);
  if (!bucket || nowMs >= bucket.resetAt) {
    if (!bucket && profileRateLimitStore.size >= MAX_PROFILE_RATE_LIMIT_BUCKETS) {
      const oldestKey = profileRateLimitStore.keys().next().value;
      if (oldestKey !== undefined) profileRateLimitStore.delete(oldestKey);
    }
    bucket = { count: 0, resetAt: nowMs + RATE_LIMIT_WINDOW_MS };
    profileRateLimitStore.set(clientKey, bucket);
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

const parseSafeAuditUserId = (raw) => {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && /^[1-9]\d{0,11}$/.test(raw.trim())) {
    const n = Number(raw.trim());
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
};

/**
 * Emite un registro de auditoría técnica en formato JSON sin ningún dato personal
 * (sin nombre, email, teléfono, WhatsApp ID, cuerpo JSON, tokens ni parámetros crudos).
 */
export const emitBiProfileAuditLog = (
  {
    event = 'bi_user_profile_access',
    endpoint = '/api/bi/v1/users/:id/profile',
    requestId,
    method,
    targetUserId = null,
    outcome,
    statusCode,
    reason = 'ok',
    requestedFields = null,
    returnedFields = null,
    matched = undefined,
    clientIpHash = null,
    durationMs = 0
  },
  auditLogger = null
) => {
  const safeRecord = {
    event: String(event || 'bi_user_profile_access').slice(0, 48),
    apiVersion: BI_API_VERSION,
    timestamp: new Date().toISOString(),
    requestId: typeof requestId === 'string' ? requestId.slice(0, 64) : crypto.randomUUID(),
    method: String(method || 'GET').toUpperCase().slice(0, 12),
    endpoint: String(endpoint || '/api/bi/v1/users/:id/profile').slice(0, 80),
    targetUserId: parseSafeAuditUserId(targetUserId),
    outcome: String(outcome || 'unknown').slice(0, 32),
    statusCode: Number.isInteger(statusCode) ? statusCode : 500,
    reason: String(reason || 'unknown').slice(0, 64),
    clientIpHash: typeof clientIpHash === 'string' ? clientIpHash.slice(0, 32) : null,
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0))
  };

  if (matched !== undefined) {
    safeRecord.matched = Boolean(matched);
  } else {
    safeRecord.requestedFields = requestedFields
      ? {
          email: Boolean(requestedFields.email),
          phone: Boolean(requestedFields.phone)
        }
      : { email: false, phone: false };
    safeRecord.returnedFields = returnedFields
      ? {
          email: Boolean(returnedFields.email),
          phone: Boolean(returnedFields.phone)
        }
      : { email: false, phone: false };
  }

  try {
    if (typeof auditLogger === 'function') {
      auditLogger(safeRecord);
    } else {
      console.info(`[BI_PROFILE_AUDIT] ${JSON.stringify(safeRecord)}`);
    }
  } catch {
    // La auditoría nunca debe derribar la respuesta HTTP
  }

  return safeRecord;
};

/**
 * Aplica cabeceras estrictas anti-caché y de seguridad para respuestas del servicio de perfiles BI.
 */
export const applyBiProfileSecurityHeaders = (res, { scope = 'single-user' } = {}) => {
  res.removeHeader('Access-Control-Allow-Origin');
  res.removeHeader('Access-Control-Allow-Credentials');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('Vary', 'Authorization, X-BI-Profile-Token');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-BI-API-Version', BI_API_VERSION);
  res.setHeader('X-BI-API-Mode', 'read-only');
  res.setHeader('X-BI-Profile-Scope', scope);
};

/**
 * Middleware Express exclusivo para rutas protegidas por `BI_PROFILE_SERVICE_TOKEN`
 * (`GET /api/bi/v1/users/:id/profile` y `POST /api/bi/v1/users/lookup`).
 */
export const createBiProfileAuthMiddleware = ({
  envProvider = () => process.env,
  rateLimitPerMin = null,
  auditLogger = null,
  allowedMethods = ['GET', 'HEAD'],
  endpoint = '/api/bi/v1/users/:id/profile',
  auditEvent = 'bi_user_profile_access',
  rateLimitEnvVar = 'BI_PROFILE_RATE_LIMIT_PER_MIN',
  defaultRateLimitPerMin = DEFAULT_BI_PROFILE_RATE_LIMIT_PER_MIN,
  maxRateLimitPerMin = MAX_PROFILE_RATE_LIMIT_PER_MIN,
  rateLimitBucketPrefix = 'profile',
  profileScope = 'single-user'
} = {}) => {
  const normalizedAllowedMethods = new Set(
    (Array.isArray(allowedMethods) && allowedMethods.length > 0 ? allowedMethods : ['GET', 'HEAD']).map((m) =>
      String(m).toUpperCase()
    )
  );
  const allowHeaderValue = Array.from(normalizedAllowedMethods).join(', ');
  const isLookup = rateLimitBucketPrefix === 'profile_lookup';

  return (req, res, next) => {
    const startedAt = Date.now();
    const requestId = crypto.randomUUID();
    const clientIpRaw = resolveClientIpRaw(req);
    const clientIpHash = hashClientIdentifier(clientIpRaw);
    const safeTargetId = isLookup ? null : parseSafeAuditUserId(req?.params?.id);

    applyBiProfileSecurityHeaders(res, { scope: profileScope });
    res.setHeader('X-Request-Id', requestId);

    req.biProfileAuditContext = {
      event: auditEvent,
      endpoint,
      requestId,
      startedAt,
      clientIpHash,
      targetUserId: safeTargetId,
      auditLogger
    };

    const auditDeny = (statusCode, outcome, reason) => {
      emitBiProfileAuditLog(
        {
          event: auditEvent,
          endpoint,
          requestId,
          method: req.method,
          targetUserId: safeTargetId,
          outcome,
          statusCode,
          reason,
          ...(isLookup ? { matched: false } : {}),
          clientIpHash,
          durationMs: Date.now() - startedAt
        },
        auditLogger
      );
    };

    // 1. Control estricto de método HTTP permitido
    const method = String(req.method || '').toUpperCase();
    if (!normalizedAllowedMethods.has(method)) {
      res.setHeader('Allow', allowHeaderValue);
      auditDeny(405, 'denied', 'method_not_allowed');
      return res.status(405).json({
        error: isLookup
          ? 'El endpoint de búsqueda exacta por correo solo acepta POST (consulta de solo lectura sin correo en URL).'
          : 'El endpoint de perfil individual BI es estrictamente de solo lectura (solo GET).',
        code: 'BI_PROFILE_METHOD_NOT_ALLOWED'
      });
    }

    // 2. Fail-closed: exige BI_PROFILE_SERVICE_TOKEN válido y distinto de BI_API_SERVICE_TOKEN
    const env = typeof envProvider === 'function' ? envProvider() : process.env;
    const config = getBiProfileAuthConfig(env);
    if (!config.enabled) {
      auditDeny(503, 'disabled', config.reason);
      const isConflict = config.reason === 'token_must_be_distinct';
      return res.status(503).json({
        error: isConflict
          ? 'El servicio de perfil individual BI está deshabilitado porque BI_PROFILE_SERVICE_TOKEN debe ser distinto de BI_API_SERVICE_TOKEN.'
          : 'El servicio de perfil individual BI está deshabilitado porque no hay un token BI_PROFILE_SERVICE_TOKEN válido configurado.',
        code: isConflict ? 'BI_PROFILE_TOKEN_CONFLICT' : 'BI_PROFILE_API_DISABLED'
      });
    }

    // 3. Límite de tasa por IP origen (resistente a X-Forwarded-For inyectado)
    // Contención de fuerza bruta sin permitir que tráfico no autenticado agote la cuota del token válido.
    const limitPerMin = parseBoundedRateLimitPerMin({
      env,
      envVarName: rateLimitEnvVar,
      override: rateLimitPerMin,
      defaultVal: defaultRateLimitPerMin,
      maxVal: maxRateLimitPerMin
    });
    const ipRate = checkProfileRateLimit(`${rateLimitBucketPrefix}:ip:${clientIpRaw}`, limitPerMin);
    res.setHeader('X-RateLimit-Limit', String(ipRate.limit));
    res.setHeader('X-RateLimit-Remaining', String(ipRate.remaining));
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSeconds));
      auditDeny(429, 'rate_limited', 'rate_limit_exceeded');
      return res.status(429).json({
        error:
          'Se ha superado el límite temporal de consultas al servicio de perfil individual BI. Intenta nuevamente en unos segundos.',
        code: 'BI_PROFILE_RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: ipRate.retryAfterSeconds
      });
    }

    // 4. Verificación en tiempo constante del token dedicado BI_PROFILE_SERVICE_TOKEN
    const providedToken = extractBiProfileServiceToken(req);
    if (!providedToken || !verifyBiServiceToken(providedToken, config.expectedDigest)) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="aprende-marketing-bi-profile-v1"');
      auditDeny(401, 'unauthorized', providedToken ? 'invalid_token' : 'missing_token');
      return res.status(401).json({
        error: 'Token de servicio de perfil individual BI ausente o inválido.',
        code: 'BI_PROFILE_UNAUTHORIZED'
      });
    }

    // 5. Límite de tasa vinculado al token autenticado (independiente de IP y de X-Forwarded-For):
    // impide eludir la cuota rotando cabeceras de proxy o múltiples IPs de origen.
    const tokenRate = checkProfileRateLimit(`${rateLimitBucketPrefix}:token`, limitPerMin);
    res.setHeader('X-RateLimit-Remaining', String(Math.min(ipRate.remaining, tokenRate.remaining)));
    if (!tokenRate.allowed) {
      res.setHeader('Retry-After', String(tokenRate.retryAfterSeconds));
      auditDeny(429, 'rate_limited', 'rate_limit_exceeded');
      return res.status(429).json({
        error:
          'Se ha superado el límite temporal de consultas al servicio de perfil individual BI. Intenta nuevamente en unos segundos.',
        code: 'BI_PROFILE_RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: tokenRate.retryAfterSeconds
      });
    }

    req.biProfileClient = Object.freeze({
      authenticated: true,
      readOnly: true,
      scope: profileScope,
      apiVersion: BI_API_VERSION
    });

    return next();
  };
};

export const MAX_BI_PROFILE_LOOKUP_RATE_LIMIT_PER_MIN = MAX_LOOKUP_RATE_LIMIT_PER_MIN;
