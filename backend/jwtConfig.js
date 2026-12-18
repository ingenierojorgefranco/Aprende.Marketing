import crypto from 'crypto';

const WEAK_PLACEHOLDER_SECRETS = new Set([
  'DEV_ONLY_CHANGE_THIS_IN_PROD',
  'changeme',
  'secret',
  'jwt_secret',
  'supersecret',
  'default',
  'test',
  '123456',
]);

const MIN_SECRET_LENGTH = 32;

/**
 * Resuelve el secreto JWT de forma segura según el entorno.
 * - En producción (NODE_ENV=production o Google Cloud Run K_SERVICE):
 *   exige JWT_SECRET configurado con al menos 32 caracteres y no débil (fail-fast).
 * - En desarrollo/pruebas:
 *   usa JWT_SECRET si está definido o genera una clave efímera aleatoria en memoria
 *   (compartida por todo el proceso, nunca hardcodeada ni escrita en disco/logs).
 */
export const resolveJwtSecret = (env = process.env) => {
  const nodeEnv = String(env.NODE_ENV || '').toLowerCase();
  const isExplicitNonProd = nodeEnv === 'development' || nodeEnv === 'test';
  const isProduction =
    nodeEnv === 'production' || (Boolean(env.K_SERVICE) && !isExplicitNonProd);

  const rawSecret = typeof env.JWT_SECRET === 'string' ? env.JWT_SECRET.trim() : '';

  if (rawSecret) {
    const isWeakPlaceholder = WEAK_PLACEHOLDER_SECRETS.has(rawSecret);
    if (isProduction) {
      if (isWeakPlaceholder || rawSecret.length < MIN_SECRET_LENGTH) {
        throw new Error(
          `[SECURITY FATAL] JWT_SECRET inválido en producción: debe tener al menos ${MIN_SECRET_LENGTH} caracteres de alta entropía y no ser un valor por defecto.`
        );
      }
    } else if (isWeakPlaceholder || rawSecret.length < MIN_SECRET_LENGTH) {
      console.warn(
        `[SECURITY WARNING] JWT_SECRET en entorno de desarrollo es débil o menor a ${MIN_SECRET_LENGTH} caracteres. Configure un secreto fuerte antes de desplegar.`
      );
    }
    return rawSecret;
  }

  if (isProduction) {
    throw new Error(
      `[SECURITY FATAL] La variable de entorno JWT_SECRET es obligatoria en producción (mínimo ${MIN_SECRET_LENGTH} caracteres). Arranque abortado.`
    );
  }

  const ephemeralSecret = crypto.randomBytes(32).toString('hex');
  console.warn(
    '[SECURITY WARNING] JWT_SECRET no configurado en entorno de desarrollo/pruebas. Se ha generado una clave efímera en memoria para esta sesión; los tokens expirarán al reiniciar el servidor.'
  );
  return ephemeralSecret;
};

export const JWT_SECRET = resolveJwtSecret();
export const JWT_ALGORITHM = 'HS256';
