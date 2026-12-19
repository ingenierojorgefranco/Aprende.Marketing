import pool from './db.js';
import { BI_API_VERSION } from './biAuthMiddleware.js';
import {
  deriveHistoricalProActivation,
  isProPlanSlug,
  isProSubscriptionCurrentlyActive,
  PRO_ACTIVATION_DISCLAIMER
} from './commercialActivityService.js';

/**
 * Fase 4 (Extensión controlada) — Servicio de Perfil Individual de Usuario BI (`GET /api/bi/v1/users/:id/profile`).
 *
 * Garantías de diseño y seguridad:
 * 1. Exclusivamente para UN usuario individual identificado por su ID entero positivo (`WHERE u.id = ? LIMIT 1`).
 * 2. Prohibición estructural de exportaciones masivas, lotes o consultas multiusuario.
 * 3. Minimización por defecto: `email` y `phone` no se consultan en SQL ni se incluyen en la respuesta
 *    salvo petición explícita (`includeEmail=true` / `includePhone=true` o `include=email,phone`).
 * 4. Exclusión estricta de contraseñas, hashes, tokens, credenciales, datos financieros privados
 *    (Stripe IDs, precios, pagos, referencias Hotmart, comisiones DreamHost), notas internas y contenidos de proyectos.
 * 5. Separación estricta de consentimientos: la plataforma no dispone actualmente de una columna/tabla de
 *    consentimiento para comunicaciones comerciales; se informa explícitamente `status: "unknown"` sin
 *    confundirlo nunca con `user_attribution.consent_status` (atribución publicitaria) ni `systemio_registrado`.
 * 6. 100 % solo lectura (SELECT parametrizados) y exclusión de cuentas con rol `admin`.
 */

const ALLOWED_QUERY_PARAMS = new Set(['includeEmail', 'includePhone', 'include']);
const ALLOWED_INCLUDE_TOKENS = new Set(['email', 'phone']);

export const COMMERCIAL_COMMUNICATIONS_CONSENT_UNKNOWN = Object.freeze({
  status: 'unknown',
  recorded: false,
  source: null,
  updatedAt: null,
  note:
    'No existe actualmente un registro específico de consentimiento para comunicaciones comerciales en la base de datos. No se infiere desde el consentimiento de atribución publicitaria (user_attribution) ni desde sincronizaciones técnicas.'
});

export class BiProfileValidationError extends Error {
  constructor(message, statusCode = 400, code = 'BI_PROFILE_INVALID_PARAMETER') {
    super(message);
    this.name = 'BiProfileValidationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const toIsoOrNull = (val) => {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const safeParseJson = (raw, fallback = {}) => {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const normalizeOptionalString = (value) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

/**
 * Valida estrictamente un único identificador entero positivo de usuario.
 * Rechaza comas, listas, rangos, comodines, ceros, negativos o caracteres no numéricos.
 */
export const parseProfileUserId = (rawId) => {
  if (Array.isArray(rawId)) {
    throw new BiProfileValidationError(
      'Solo se permite consultar un único usuario por petición.',
      400,
      'BI_PROFILE_INVALID_USER_ID'
    );
  }
  const str = typeof rawId === 'number' ? String(rawId) : typeof rawId === 'string' ? rawId.trim() : '';
  if (!/^[1-9]\d{0,11}$/.test(str)) {
    throw new BiProfileValidationError(
      'El identificador de usuario debe ser un único número entero positivo.',
      400,
      'BI_PROFILE_INVALID_USER_ID'
    );
  }
  const id = Number(str);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new BiProfileValidationError(
      'El identificador de usuario está fuera de rango válido.',
      400,
      'BI_PROFILE_INVALID_USER_ID'
    );
  }
  return id;
};

const parseStrictBooleanQuery = (raw, paramName) => {
  if (raw === undefined || raw === null || raw === '') return false;
  if (Array.isArray(raw)) {
    throw new BiProfileValidationError(
      `El parámetro "${paramName}" no admite valores múltiples.`,
      400,
      'BI_PROFILE_INVALID_PARAMETER'
    );
  }
  const norm = String(raw).trim().toLowerCase();
  if (norm === 'true' || norm === '1') return true;
  if (norm === 'false' || norm === '0') return false;
  throw new BiProfileValidationError(
    `El parámetro "${paramName}" debe ser true o false.`,
    400,
    'BI_PROFILE_INVALID_PARAMETER'
  );
};

/**
 * Valida los parámetros de consulta permitidos con política de lista blanca estricta.
 * Rechaza cualquier parámetro de paginación, búsqueda, lote, exportación o filtro no permitido.
 */
export const parseProfileQueryOptions = (query = {}) => {
  if (!query || typeof query !== 'object') {
    return { includeEmail: false, includePhone: false };
  }

  for (const key of Object.keys(query)) {
    if (!ALLOWED_QUERY_PARAMS.has(key)) {
      throw new BiProfileValidationError(
        `Parámetro no permitido en perfil individual: "${key}". Solo se admiten includeEmail, includePhone e include.`,
        400,
        'BI_PROFILE_UNSUPPORTED_PARAMETER'
      );
    }
  }

  let includeEmail = parseStrictBooleanQuery(query.includeEmail, 'includeEmail');
  let includePhone = parseStrictBooleanQuery(query.includePhone, 'includePhone');

  if (query.include !== undefined && query.include !== null && query.include !== '') {
    if (Array.isArray(query.include)) {
      throw new BiProfileValidationError(
        'El parámetro "include" no admite múltiples entradas repetidas; usa una lista separada por comas (email,phone).',
        400,
        'BI_PROFILE_INVALID_PARAMETER'
      );
    }
    const tokens = String(query.include)
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    if (tokens.length === 0 || tokens.length > 2) {
      throw new BiProfileValidationError(
        'El parámetro "include" solo admite "email" y/o "phone".',
        400,
        'BI_PROFILE_INVALID_PARAMETER'
      );
    }

    for (const token of tokens) {
      if (!ALLOWED_INCLUDE_TOKENS.has(token)) {
        throw new BiProfileValidationError(
          `Campo opcional no permitido en "include": "${token}". Solo se admiten "email" y "phone".`,
          400,
          'BI_PROFILE_INVALID_INCLUDE_FIELD'
        );
      }
      if (token === 'email') includeEmail = true;
      if (token === 'phone') includePhone = true;
    }
  }

  return { includeEmail, includePhone };
};

const safeReadRows = async (dbPool, sql, params = [], { optional = false } = {}) => {
  try {
    const [rows] = await dbPool.query(sql, params);
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    if (optional && (err?.code === 'ER_NO_SUCH_TABLE' || err?.errno === 1146)) {
      return [];
    }
    throw err;
  }
};

const fetchUserCoreRow = async (dbPool, userId, { includeEmail, includePhone }) => {
  const buildSelectSql = (withPhone) => {
    const cols = [
      'u.id',
      'u.name',
      'u.role',
      'u.is_active',
      'u.plan_limits',
      'u.subscription_status',
      'u.created_at',
      'u.last_login_at'
    ];
    if (includeEmail) cols.push('u.email');
    if (includePhone && withPhone) cols.push('u.phone');
    return `SELECT ${cols.join(', ')}
            FROM users u
            WHERE u.id = ?
              AND LOWER(COALESCE(u.role, 'user')) != 'admin'
            LIMIT 1`;
  };

  try {
    const [rows] = await dbPool.query(buildSelectSql(true), [userId]);
    return Array.isArray(rows) && rows.length > 0 ? { row: rows[0], phoneColumnAvailable: true } : { row: null, phoneColumnAvailable: true };
  } catch (err) {
    if (includePhone && (err?.code === 'ER_BAD_FIELD_ERROR' || err?.errno === 1054)) {
      const [rows] = await dbPool.query(buildSelectSql(false), [userId]);
      return Array.isArray(rows) && rows.length > 0 ? { row: rows[0], phoneColumnAvailable: false } : { row: null, phoneColumnAvailable: false };
    }
    throw err;
  }
};

const fetchUserSubscriptionsNonFinancial = async (dbPool, userId) => {
  try {
    const [rows] = await dbPool.query(
      `SELECT id, user_id, plan_slug, plan_name, periodicity, status,
              start_date, renewal_date, expires_at, created_at,
              (hotmart_purchase_id IS NOT NULL AND hotmart_purchase_id <> '') AS has_hotmart_purchase_id,
              tracking_parameters
       FROM user_subscriptions
       WHERE user_id = ?
       ORDER BY COALESCE(start_date, created_at) ASC, id ASC`,
      [userId]
    );
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE' || err?.errno === 1146) return [];
    if (err?.code === 'ER_BAD_FIELD_ERROR' || err?.errno === 1054) {
      return safeReadRows(
        dbPool,
        `SELECT id, user_id, plan_slug, status, created_at,
                (hotmart_purchase_id IS NOT NULL AND hotmart_purchase_id <> '') AS has_hotmart_purchase_id
         FROM user_subscriptions
         WHERE user_id = ?
         ORDER BY created_at ASC, id ASC`,
        [userId],
        { optional: true }
      );
    }
    throw err;
  }
};

const buildUserPlanSummary = ({ userRow, subsRows, ucaRow, logsRows, now }) => {
  const derivedPro = deriveHistoricalProActivation(userRow, subsRows, logsRows, now);
  const parsedLimits = safeParseJson(userRow?.plan_limits, {});

  const storedProAt = ucaRow?.pro_activated_at ? new Date(ucaRow.pro_activated_at) : null;
  const validStoredProAt = storedProAt && !Number.isNaN(storedProAt.getTime()) ? storedProAt : null;

  let proActivatedAt = derivedPro.at;
  if (validStoredProAt && (!proActivatedAt || validStoredProAt.getTime() < proActivatedAt.getTime())) {
    proActivatedAt = validStoredProAt;
  }

  const isActivePro = Boolean(derivedPro.isActivePro);
  const hasProActivation = Boolean(isActivePro || proActivatedAt);
  const tier = isActivePro ? 'pro' : 'free';

  // Determinar slug/nombre actual respetando estado real vigente (no plan_limits obsoleto si venció/canceló)
  const rawLimitsSlug =
    normalizeOptionalString(parsedLimits?.planSlug) ||
    normalizeOptionalString(parsedLimits?.planName) ||
    normalizeOptionalString(parsedLimits?.plan);

  let currentPlanSlug = 'free';
  let currentPlanName = null;

  const activeProSub = isActivePro
    ? (subsRows || []).find((s) => isProSubscriptionCurrentlyActive(s, now)) || null
    : null;

  if (isActivePro) {
    currentPlanSlug =
      activeProSub?.plan_slug || derivedPro.planSlug || ucaRow?.pro_plan_slug || rawLimitsSlug || 'pro';
    currentPlanName =
      normalizeOptionalString(activeProSub?.plan_name) ||
      normalizeOptionalString(parsedLimits?.planName) ||
      currentPlanSlug;
  } else {
    currentPlanSlug = rawLimitsSlug && !isProPlanSlug(rawLimitsSlug) ? rawLimitsSlug : 'free';
    currentPlanName =
      rawLimitsSlug && !isProPlanSlug(rawLimitsSlug)
        ? normalizeOptionalString(parsedLimits?.planName) || rawLimitsSlug
        : 'free';
  }

  const proActivationSource = hasProActivation
    ? ucaRow?.pro_activation_source || derivedPro.source || null
    : null;

  const subscriptionStatus =
    normalizeOptionalString(derivedPro.activeStatus) ||
    normalizeOptionalString(userRow?.subscription_status) ||
    (isActivePro ? 'active' : 'free');

  return {
    tier,
    isActivePro,
    hasProActivation,
    currentPlanSlug,
    currentPlanName,
    subscriptionStatus,
    activeSince: isActivePro ? toIsoOrNull(activeProSub?.start_date || activeProSub?.created_at || proActivatedAt) : null,
    activeExpiresAt: isActivePro ? toIsoOrNull(derivedPro.activeExpiresAt) : null,
    proActivatedAt: toIsoOrNull(proActivatedAt),
    proActivationSource,
    note: PRO_ACTIVATION_DISCLAIMER
  };
};

/**
 * Consulta exclusivamente el perfil individual de un único usuario no administrador.
 * Devuelve `{ profile, auditMeta }` o `null` si el usuario no existe (o es administrador).
 */
export const getBiUserProfile = async ({
  rawUserId,
  query = {},
  dbPool = pool,
  now = new Date()
}) => {
  const userId = parseProfileUserId(rawUserId);
  const options = parseProfileQueryOptions(query);

  const { row: userRow, phoneColumnAvailable } = await fetchUserCoreRow(dbPool, userId, options);
  if (!userRow) {
    return {
      found: false,
      profile: null,
      auditMeta: {
        targetUserId: userId,
        requestedFields: {
          email: options.includeEmail,
          phone: options.includePhone
        },
        returnedFields: {
          email: false,
          phone: false
        }
      }
    };
  }

  const [profileRows, subsRows, ucaRows, logsRows] = await Promise.all([
    safeReadRows(
      dbPool,
      `SELECT whatsapp_external_id, whatsapp_linked_at
       FROM user_commercial_profiles
       WHERE user_id = ?
       LIMIT 1`,
      [userId],
      { optional: true }
    ),
    fetchUserSubscriptionsNonFinancial(dbPool, userId),
    safeReadRows(
      dbPool,
      `SELECT pro_activated_at, pro_activation_source, pro_plan_slug
       FROM user_commercial_activity
       WHERE user_id = ?
       LIMIT 1`,
      [userId],
      { optional: true }
    ),
    safeReadRows(
      dbPool,
      `SELECT action_type, entity_id, details, created_at
       FROM system_activity_logs
       WHERE user_id = ?
         AND action_type IN ('PURCHASE_PLAN', 'PURCHASE_PLAN_HOTMART', 'ADMIN_ASSIGN_PLAN')
       ORDER BY created_at ASC`,
      [userId],
      { optional: true }
    )
  ]);

  const commercialProfile = profileRows[0] || null;
  const ucaRow = ucaRows[0] || null;
  const isActive = userRow.is_active === 1 || userRow.is_active === true;
  const plan = buildUserPlanSummary({
    userRow,
    subsRows,
    ucaRow,
    logsRows,
    now
  });

  const userPayload = {
    id: Number(userRow.id),
    name: normalizeOptionalString(userRow.name) || null,
    whatsappExternalId: normalizeOptionalString(commercialProfile?.whatsapp_external_id) || null,
    whatsappLinkedAt: toIsoOrNull(commercialProfile?.whatsapp_linked_at),
    accountStatus: {
      isActive,
      status: isActive ? 'active' : 'inactive',
      role: normalizeOptionalString(userRow.role) || 'user'
    },
    plan,
    registeredAt: toIsoOrNull(userRow.created_at),
    lastLoginAt: toIsoOrNull(userRow.last_login_at),
    commercialCommunicationsConsent: { ...COMMERCIAL_COMMUNICATIONS_CONSENT_UNKNOWN }
  };

  let emailIncluded = false;
  let phoneIncluded = false;

  if (options.includeEmail) {
    userPayload.email = normalizeOptionalString(userRow.email) || null;
    emailIncluded = Boolean(userPayload.email);
  }

  if (options.includePhone) {
    userPayload.phone = phoneColumnAvailable ? normalizeOptionalString(userRow.phone) || null : null;
    phoneIncluded = Boolean(userPayload.phone);
  }

  const profile = {
    meta: {
      apiVersion: BI_API_VERSION,
      readOnly: true,
      scope: 'single_user',
      generatedAt: now instanceof Date ? now.toISOString() : new Date(now).toISOString(),
      dataMinimization: {
        emailRequested: options.includeEmail,
        emailIncluded,
        phoneRequested: options.includePhone,
        phoneIncluded
      },
      excludedData: [
        'passwords_and_hashes',
        'tokens_and_credentials',
        'private_financial_records',
        'project_contents_and_strategies',
        'internal_commercial_notes',
        'ad_click_identifiers'
      ]
    },
    user: userPayload
  };

  return {
    found: true,
    profile,
    auditMeta: {
      targetUserId: userId,
      requestedFields: {
        email: options.includeEmail,
        phone: options.includePhone
      },
      returnedFields: {
        email: emailIncluded,
        phone: phoneIncluded
      }
    }
  };
};

// ============================================================================
// BÚSQUEDA INDIVIDUAL EXACTA POR CORREO ELECTRÓNICO (`POST /api/bi/v1/users/lookup`)
// ============================================================================

export const LOOKUP_MAX_BODY_BYTES = 1024;

const STRICT_SINGLE_EMAIL_REGEX =
  /^[^\s@,;:%*"'<>\\]{1,64}@[^\s@,;:%*"'<>\\]{1,251}\.[^\s@,;:%*"'<>\\]{2,63}$/;

/**
 * Valida estrictamente el payload JSON de búsqueda exacta por correo.
 * - Rechaza cualquier parámetro en URL (`query`) para evitar correos en logs HTTP.
 * - Exige `Content-Type: application/json`, objeto plano con una única clave `email`
 *   y tamaño acotado (<= 1024 bytes).
 * - Rechaza búsquedas parciales, comodines, listas, espacios internos o caracteres de control.
 * - Nunca incluye el correo recibido ni valores crudos del cuerpo en mensajes de error.
 */
export const parseLookupEmailPayload = ({
  body,
  query = {},
  contentType = '',
  contentLength = null
} = {}) => {
  if (query && typeof query === 'object' && Object.keys(query).length > 0) {
    throw new BiProfileValidationError(
      'No se admiten parámetros en la URL para la búsqueda por correo electrónico.',
      400,
      'BI_PROFILE_UNSUPPORTED_PARAMETER'
    );
  }

  const ct = typeof contentType === 'string' ? contentType.toLowerCase() : '';
  if (!ct.includes('application/json')) {
    throw new BiProfileValidationError(
      'La cabecera Content-Type debe ser application/json.',
      400,
      'BI_PROFILE_INVALID_CONTENT_TYPE'
    );
  }

  if (contentLength !== null && contentLength !== undefined && String(contentLength).trim() !== '') {
    const parsedLen = Number(contentLength);
    if (Number.isFinite(parsedLen) && parsedLen > LOOKUP_MAX_BODY_BYTES) {
      throw new BiProfileValidationError(
        'El cuerpo de la petición excede el tamaño máximo permitido.',
        400,
        'BI_PROFILE_PAYLOAD_TOO_LARGE'
      );
    }
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BiProfileValidationError(
      'El cuerpo de la petición debe ser un objeto JSON con una única propiedad "email".',
      400,
      'BI_PROFILE_INVALID_PAYLOAD'
    );
  }

  let serializedSize = 0;
  try {
    serializedSize = Buffer.byteLength(JSON.stringify(body), 'utf8');
  } catch {
    throw new BiProfileValidationError(
      'El cuerpo JSON proporcionado no es válido.',
      400,
      'BI_PROFILE_INVALID_PAYLOAD'
    );
  }
  if (serializedSize > LOOKUP_MAX_BODY_BYTES) {
    throw new BiProfileValidationError(
      'El cuerpo de la petición excede el tamaño máximo permitido.',
      400,
      'BI_PROFILE_PAYLOAD_TOO_LARGE'
    );
  }

  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'email') {
    throw new BiProfileValidationError(
      'El cuerpo JSON debe contener exclusivamente la propiedad "email".',
      400,
      'BI_PROFILE_UNSUPPORTED_PARAMETER'
    );
  }

  const rawEmail = body.email;
  if (typeof rawEmail !== 'string') {
    throw new BiProfileValidationError(
      'El correo electrónico debe ser una cadena de texto única.',
      400,
      'BI_PROFILE_INVALID_EMAIL'
    );
  }

  // Rechazar caracteres de control (inyección de logs / saltos de línea)
  if (/[\r\n\t\x00-\x1f\x7f]/.test(rawEmail)) {
    throw new BiProfileValidationError(
      'El correo electrónico contiene caracteres no permitidos.',
      400,
      'BI_PROFILE_INVALID_EMAIL'
    );
  }

  const normalized = rawEmail.trim().toLowerCase();
  if (normalized.length < 5 || normalized.length > 254) {
    throw new BiProfileValidationError(
      'El correo electrónico proporcionado no es válido.',
      400,
      'BI_PROFILE_INVALID_EMAIL'
    );
  }

  if (!STRICT_SINGLE_EMAIL_REGEX.test(normalized)) {
    throw new BiProfileValidationError(
      'El correo electrónico proporcionado no es válido.',
      400,
      'BI_PROFILE_INVALID_EMAIL'
    );
  }

  const parts = normalized.split('@');
  if (parts.length !== 2) {
    throw new BiProfileValidationError(
      'El correo electrónico proporcionado no es válido.',
      400,
      'BI_PROFILE_INVALID_EMAIL'
    );
  }

  const [localPart, domainPart] = parts;
  const domainLabels = domainPart.split('.');
  if (
    !localPart ||
    !domainPart ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    localPart.includes('..') ||
    domainLabels.length < 2 ||
    domainLabels.some((label) => !label || label.startsWith('-') || label.endsWith('-'))
  ) {
    throw new BiProfileValidationError(
      'El correo electrónico proporcionado no es válido.',
      400,
      'BI_PROFILE_INVALID_EMAIL'
    );
  }

  return normalized;
};

/**
 * Resuelve exclusivamente el identificador interno (`userId`) de un único usuario
 * no administrador mediante coincidencia exacta de correo electrónico.
 *
 * Consideraciones de MySQL (`utf8mb4_unicode_ci` + índice UNIQUE en `users.email`):
 * - `WHERE email = ?` aprovecha directamente el índice `UNIQUE` y contempla registros
 *   guardados con mayúsculas en `/register` así como correos en minúsculas de `/activate-hotmart`.
 * - La verificación posterior `String(row.email).trim().toLowerCase() === normalizedEmail`
 *   descarta falsas coincidencias por insensibilidad a tildes de `utf8mb4_unicode_ci`
 *   (por ejemplo `jose@` vs `josé@`) sin renunciar al uso del índice.
 * - Nunca devuelve ni registra el correo electrónico.
 */
export const lookupBiUserIdByEmail = async ({
  body,
  query = {},
  contentType = '',
  contentLength = null,
  dbPool = pool
} = {}) => {
  const normalizedEmail = parseLookupEmailPayload({
    body,
    query,
    contentType,
    contentLength
  });

  const [rows] = await dbPool.query(
    `SELECT id, email
     FROM users
     WHERE email = ?
       AND LOWER(COALESCE(role, 'user')) != 'admin'
     LIMIT 2`,
    [normalizedEmail]
  );

  const exactMatches = (Array.isArray(rows) ? rows : []).filter(
    (row) => typeof row?.email === 'string' && row.email.trim().toLowerCase() === normalizedEmail
  );

  if (exactMatches.length !== 1) {
    return {
      found: false,
      result: null,
      auditMeta: {
        targetUserId: null,
        matched: false
      }
    };
  }

  const matchedUserId = Number(exactMatches[0].id);
  if (!Number.isSafeInteger(matchedUserId) || matchedUserId <= 0) {
    return {
      found: false,
      result: null,
      auditMeta: {
        targetUserId: null,
        matched: false
      }
    };
  }

  return {
    found: true,
    result: {
      userId: matchedUserId
    },
    auditMeta: {
      targetUserId: matchedUserId,
      matched: true
    }
  };
};
