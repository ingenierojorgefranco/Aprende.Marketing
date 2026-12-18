
import jwt from 'jsonwebtoken';
import pool from './db.js';
import { JWT_SECRET, JWT_ALGORITHM } from './jwtConfig.js';

export const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers['authorization'] || '';

  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token no proporcionado' });
  }

  const token = authHeader.replace('Bearer ', '').trim();

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
  } catch (err) {
    console.error('❌ Error verificando token JWT:', err.message);
    return res.status(401).json({ error: 'Token inválido o expirado' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT id, email, role, is_active FROM users WHERE id = ? LIMIT 1',
      [payload.id]
    );

    if (!rows || rows.length === 0) {
      return res.status(401).json({ error: 'Sesión inválida o usuario no encontrado' });
    }

    const dbUser = rows[0];
    const isActive = dbUser.is_active === 1 || dbUser.is_active === true;
    if (!isActive) {
      return res.status(403).json({ error: 'Cuenta desactivada. Acceso revocado.' });
    }

    // Siempre prevalecen el rol y estado vigentes en base de datos sobre el payload histórico del JWT
    req.user = {
      ...payload,
      id: dbUser.id,
      email: dbUser.email,
      role: dbUser.role,
      is_active: true,
    };
    return next();
  } catch (dbErr) {
    console.error('❌ Error validando estado vigente del usuario:', dbErr.message);
    return res.status(500).json({ error: 'Error al validar la sesión del usuario' });
  }
};

export const adminMiddleware = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Acceso denegado. Se requieren permisos de Administrador.' });
  }
  next();
};
