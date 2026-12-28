
import jwt from 'jsonwebtoken';
import pool from './db.js';
import { JWT_SECRET, JWT_ALGORITHM } from './jwtConfig.js';

const verifyBearerUserFromRequest = async (req, dbPool = pool) => {
  const rawAuthHeader = req.headers?.authorization ?? req.headers?.Authorization;
  if (rawAuthHeader === undefined) {
    return { status: 'missing' };
  }

  if (typeof rawAuthHeader !== 'string' || !rawAuthHeader.startsWith('Bearer ')) {
    return {
      status: 'error',
      httpStatus: 401,
      code: 'AUTH_INVALID_HEADER',
      error: 'Token inválido o malformado'
    };
  }

  const token = rawAuthHeader.slice('Bearer '.length).trim();
  if (!token) {
    return {
      status: 'error',
      httpStatus: 401,
      code: 'AUTH_MISSING_TOKEN',
      error: 'Token no proporcionado'
    };
  }

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
  } catch (err) {
    console.error('❌ Error verificando token JWT:', err.message);
    return {
      status: 'error',
      httpStatus: 401,
      code: 'AUTH_INVALID_TOKEN',
      error: 'Token inválido o expirado'
    };
  }

  try {
    const [rows] = await dbPool.query(
      'SELECT id, email, role, is_active FROM users WHERE id = ? LIMIT 1',
      [payload.id]
    );

    if (!rows || rows.length === 0) {
      return {
        status: 'error',
        httpStatus: 401,
        code: 'AUTH_USER_NOT_FOUND',
        error: 'Sesión inválida o usuario no encontrado'
      };
    }

    const dbUser = rows[0];
    const isActive = dbUser.is_active === 1 || dbUser.is_active === true;
    if (!isActive) {
      return {
        status: 'error',
        httpStatus: 403,
        code: 'AUTH_ACCOUNT_INACTIVE',
        error: 'Cuenta desactivada. Acceso revocado.'
      };
    }

    // Siempre prevalecen el rol y estado vigentes en base de datos sobre el payload histórico del JWT
    return {
      status: 'authenticated',
      user: {
        ...payload,
        id: dbUser.id,
        email: dbUser.email,
        role: dbUser.role,
        is_active: true
      }
    };
  } catch (dbErr) {
    console.error('❌ Error validando estado vigente del usuario:', dbErr.message);
    return {
      status: 'error',
      httpStatus: 500,
      code: 'AUTH_VALIDATION_ERROR',
      error: 'Error al validar la sesión del usuario'
    };
  }
};

export const authMiddleware = async (req, res, next) => {
  const result = await verifyBearerUserFromRequest(req, pool);
  if (result.status === 'missing') {
    return res.status(401).json({ error: 'Token no proporcionado' });
  }
  if (result.status === 'error') {
    return res.status(result.httpStatus).json({ error: result.error });
  }

  req.user = result.user;
  req.authMode = 'authenticated';
  return next();
};

/**
 * Middleware de autenticación opcional fail-closed:
 * - Si NO se envía cabecera `Authorization`, permite continuar en modo anónimo (`req.user = null`).
 * - Si se envía cabecera `Authorization` (aunque sea vacía, malformada, expirada, inválida o de cuenta inactiva),
 *   RECHAZA la petición con 401/403 y NUNCA degrada silenciosamente a anónimo.
 */
export const createOptionalAuthMiddleware = ({ dbPool = pool } = {}) => {
  return async (req, res, next) => {
    const result = await verifyBearerUserFromRequest(req, dbPool);
    if (result.status === 'missing') {
      req.user = null;
      req.authMode = 'anonymous';
      return next();
    }
    if (result.status === 'error') {
      return res.status(result.httpStatus).json({
        error: result.error,
        code: result.code
      });
    }

    req.user = result.user;
    req.authMode = 'authenticated';
    return next();
  };
};

export const optionalAuthMiddleware = createOptionalAuthMiddleware();

export const adminMiddleware = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Acceso denegado. Se requieren permisos de Administrador.' });
  }
  next();
};
