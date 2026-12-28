import mysql from 'mysql2/promise';

const SAFE_TEST_DB_NAME_REGEX = /(test|staging|dev|tmp|local)/i;
const FORBIDDEN_PROD_DB_NAME_REGEX = /(^|[_-])prod(uction)?([_-]|$)/i;

/**
 * Detecta si el proceso se está ejecutando bajo un runner de pruebas.
 * En modo prueba JAMÁS se abre una conexión automática al importar este módulo
 * ni se utilizan credenciales genéricas/de producción.
 */
export const isTestRuntime = (env = process.env, argv = process.argv) => {
  if (env?.NODE_ENV === 'test') return true;
  if (env?.NODE_TEST_CONTEXT || env?.VITEST || env?.JEST_WORKER_ID) return true;
  if (Array.isArray(argv) && argv.some((arg) => arg === '--test' || arg.startsWith('--test='))) {
    return true;
  }
  return false;
};

/**
 * Valida que el nombre de base de datos de prueba sea explícitamente aislado y nunca de producción.
 */
export const assertSafeTestDatabaseName = (dbName) => {
  const clean = String(dbName || '').trim();
  if (!clean || !SAFE_TEST_DB_NAME_REGEX.test(clean) || FORBIDDEN_PROD_DB_NAME_REGEX.test(clean)) {
    const err = new Error(
      `BLOQUEADO: La base de datos de pruebas "${clean || '(vacía)'}" debe ser una instancia aislada (test/staging/dev) y nunca de producción.`
    );
    err.code = 'DB_TEST_UNSAFE_DATABASE';
    throw err;
  }
  return clean;
};

/**
 * Resuelve la configuración de base de datos EXCLUSIVA para pruebas de integración reales.
 * Requiere variables explícitas `TEST_DB_*` o `HOSTING_MYSQL_TEST_*`.
 * Nunca usa `INSTANCE_CONNECTION_NAME` ni cae a `DB_HOST`/`DB_USER`/`DB_NAME` genéricos.
 */
export const resolveTestDbConfig = (env = process.env) => {
  if (env?.NODE_ENV === 'production') {
    const err = new Error('BLOQUEADO: No se permite conexión de pruebas cuando NODE_ENV=production.');
    err.code = 'DB_TEST_PROD_ENV_BLOCKED';
    throw err;
  }

  if (env?.TEST_DB_HOST && env?.TEST_DB_USER && env?.TEST_DB_NAME) {
    const database = assertSafeTestDatabaseName(env.TEST_DB_NAME);
    return {
      host: env.TEST_DB_HOST,
      port: Number(env.TEST_DB_PORT || 3306),
      user: env.TEST_DB_USER,
      password: env.TEST_DB_PASSWORD || '',
      database,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      connectTimeout: 15000,
      timezone: 'Z'
    };
  }

  if (env?.HOSTING_MYSQL_TEST_HOST && env?.HOSTING_MYSQL_TEST_USER && env?.HOSTING_MYSQL_TEST_DATABASE) {
    const database = assertSafeTestDatabaseName(env.HOSTING_MYSQL_TEST_DATABASE);
    return {
      host: env.HOSTING_MYSQL_TEST_HOST,
      port: Number(env.HOSTING_MYSQL_TEST_PORT || 3306),
      user: env.HOSTING_MYSQL_TEST_USER,
      password: env.HOSTING_MYSQL_TEST_PASSWORD || '',
      database,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      connectTimeout: 15000,
      timezone: 'Z'
    };
  }

  return null;
};

const buildRuntimeDbConfig = (env = process.env) => {
  const dbConfig = {
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    connectTimeout: 30000,
    timezone: 'Z'
  };

  if (env.INSTANCE_CONNECTION_NAME) {
    console.log(`[DB Config] Usando Cloud SQL Socket: /cloudsql/${env.INSTANCE_CONNECTION_NAME}`);
    dbConfig.socketPath = `/cloudsql/${env.INSTANCE_CONNECTION_NAME}`;
  } else {
    console.log(`[DB Config] Usando TCP: ${env.DB_HOST || 'localhost'}:${env.DB_PORT || 3306}`);
    dbConfig.host = env.DB_HOST || 'localhost';
    dbConfig.port = env.DB_PORT || 3306;
  }

  return dbConfig;
};

let pool;

if (isTestRuntime()) {
  // En modo prueba: NUNCA conectar al importar ni usar DB_* genéricos o Cloud SQL.
  // Se crea un pool perezoso y aislado que solo conecta si existen TEST_DB_* / HOSTING_MYSQL_TEST_*.
  let lazyTestPool = null;

  const getIsolatedTestPool = () => {
    if (lazyTestPool) return lazyTestPool;
    const testConfig = resolveTestDbConfig(process.env);
    if (!testConfig) {
      const err = new Error(
        'BLOQUEADO (aislamiento de pruebas): backend/db.js no puede abrir conexiones reales sin TEST_DB_* o HOSTING_MYSQL_TEST_* explícitamente configurados. Inyecta un dbPool de prueba o configura una instancia MySQL aislada.'
      );
      err.code = 'DB_TEST_ISOLATION_BLOCKED';
      throw err;
    }
    lazyTestPool = mysql.createPool(testConfig);
    return lazyTestPool;
  };

  pool = {
    async query(...args) {
      return getIsolatedTestPool().query(...args);
    },
    async execute(...args) {
      return getIsolatedTestPool().execute(...args);
    },
    async getConnection(...args) {
      return getIsolatedTestPool().getConnection(...args);
    },
    async end() {
      if (!lazyTestPool) return undefined;
      const toClose = lazyTestPool;
      lazyTestPool = null;
      return toClose.end();
    }
  };
} else {
  const dbConfig = buildRuntimeDbConfig(process.env);
  pool = mysql.createPool(dbConfig);

  if (process.env.DB_SKIP_STARTUP_PROBE !== 'true') {
    pool
      .getConnection()
      .then((connection) => {
        console.log(`✅ [DB] Conexión EXITOSA a la base de datos '${process.env.DB_NAME}'`);
        connection.release();
      })
      .catch((err) => {
        console.error('❌ [DB] ERROR FATAL DE CONEXIÓN:');
        console.error(`   Código: ${err.code}`);
        console.error(`   Mensaje: ${err.message}`);
        console.error(`   Host/Socket: ${dbConfig.socketPath || dbConfig.host}`);
        console.error(`   Usuario: ${dbConfig.user}`);
        console.error('   -> Verifica que las variables de entorno DB_USER, DB_PASSWORD y DB_NAME sean correctas en Cloud Run.');
      });
  }
}

export default pool;
