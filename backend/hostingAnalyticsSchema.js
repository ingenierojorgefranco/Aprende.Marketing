/**
 * Fase 1 (Endurecida) — Esquema SQL de Analítica Comercial para `/hosting` (y `/oferta`).
 *
 * Crea únicamente dos tablas nuevas sin modificar ninguna tabla comercial existente:
 * 1. `hosting_visit_sessions`: una fila por visita (`visit_session_id`), con prueba
 *    criptográfica de pertenencia (`session_proof_hash`), ciclo de vida (`session_closed_at`,
 *    `consent_revoked_at`), estado de consentimiento, snapshot de atribución permitido,
 *    contexto de dispositivo, versión/experimento A/B y métricas materializadas
 *    (diferenciando posición máxima alcanzada vs tiempo efectivo de vídeo).
 * 2. `hosting_commercial_events`: log append-only idempotente para los 9 eventos de frontend
 *    y los 2 eventos autoritativos de backend (Fase 2), con `event_uid VARCHAR(100)` único,
 *    deduplicación semántica atómica por sesión (`UNIQUE (visit_session_id, dedupe_key)`),
 *    estado de vigencia (`event_status`: `active` | `reverted` para rechazos/reversiones
 *    sin pérdida de auditoría) y separación explícita entre `occurred_at`, `received_at`,
 *    `reported_purchase_date`, `purchase_verified_at` y `pro_activated_at`.
 */

const SAFE_INT_FK_TYPES = new Set([
  'INT',
  'INT UNSIGNED',
  'BIGINT',
  'BIGINT UNSIGNED'
]);

/**
 * Detecta de forma segura el tipo exacto de columna entera (`INT` / `BIGINT` + `UNSIGNED`)
 * de una tabla padre existente para garantizar compatibilidad de claves foráneas en InnoDB.
 */
export const detectPrimaryKeyIntType = async (connection, tableName, columnName = 'id', fallback = 'INT') => {
  const safeTable = /^[a-z0-9_]+$/i.test(tableName) ? tableName : null;
  const safeCol = /^[a-z0-9_]+$/i.test(columnName) ? columnName : null;
  if (!safeTable || !safeCol) return fallback;

  try {
    const [cols] = await connection.query(`SHOW COLUMNS FROM \`${safeTable}\` LIKE ?`, [safeCol]);
    if (Array.isArray(cols) && cols.length > 0 && typeof cols[0].Type === 'string') {
      const rawType = cols[0].Type.toLowerCase();
      const isBigInt = rawType.includes('bigint');
      const isUnsigned = rawType.includes('unsigned');
      let resolved = isBigInt ? 'BIGINT' : 'INT';
      if (isUnsigned) resolved += ' UNSIGNED';
      if (SAFE_INT_FK_TYPES.has(resolved)) {
        return resolved;
      }
    }
  } catch (err) {
    console.warn(`[HostingAnalytics DB] No se pudo inspeccionar ${safeTable}.${safeCol}: ${err?.code || err?.message}`);
  }
  return fallback;
};

const assertSafeFkType = (typeStr, fallback = 'INT') => {
  const normalized = String(typeStr || '').trim().toUpperCase();
  return SAFE_INT_FK_TYPES.has(normalized) ? normalized : fallback;
};

const addColumnIfMissing = async (connection, tableName, columnDef) => {
  try {
    await connection.query(`ALTER TABLE \`${tableName}\` ADD COLUMN ${columnDef}`);
  } catch (err) {
    if (err?.code !== 'ER_DUP_FIELDNAME' && err?.errno !== 1060) {
      throw err;
    }
  }
};

const addIndexIfMissing = async (connection, tableName, indexName, columnsSql) => {
  try {
    await connection.query(`ALTER TABLE \`${tableName}\` ADD INDEX \`${indexName}\` (${columnsSql})`);
  } catch (err) {
    if (err?.code !== 'ER_DUP_KEYNAME' && err?.errno !== 1061) {
      throw err;
    }
  }
};

/**
 * Construye el DDL completo de las 2 tablas nuevas usando los tipos reales de FK detectados.
 */
export const buildHostingAnalyticsTableStatements = ({
  userIdType = 'INT',
  dreamhostOperationIdType = 'INT',
  subscriptionIdType = 'INT'
} = {}) => {
  const safeUserIdType = assertSafeFkType(userIdType, 'INT');
  const safeOpIdType = assertSafeFkType(dreamhostOperationIdType, 'INT');
  const safeSubIdType = assertSafeFkType(subscriptionIdType, 'INT');

  const createSessionsSql = `CREATE TABLE IF NOT EXISTS hosting_visit_sessions (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    visit_session_id CHAR(36) NOT NULL,
    session_proof_hash CHAR(64) NOT NULL,
    visitor_id CHAR(36) NULL,
    user_id ${safeUserIdType} NULL,
    referral_code VARCHAR(40) NULL,
    page_path VARCHAR(64) NOT NULL DEFAULT '/hosting',
    entry_source VARCHAR(48) NULL,
    landing_version VARCHAR(32) NOT NULL DEFAULT 'v2_pro_offer',
    experiment_key VARCHAR(64) NULL,
    variant_key VARCHAR(64) NULL,

    channel_code VARCHAR(40) NOT NULL DEFAULT 'unknown',
    utm_source VARCHAR(150) NULL,
    utm_medium VARCHAR(150) NULL,
    utm_campaign VARCHAR(255) NULL,
    utm_content VARCHAR(255) NULL,
    utm_term VARCHAR(255) NULL,
    campaign_id VARCHAR(150) NULL,
    adgroup_id VARCHAR(150) NULL,
    ad_id VARCHAR(150) NULL,
    has_ad_click_id TINYINT(1) NOT NULL DEFAULT 0,
    referrer_domain VARCHAR(150) NULL,

    device_type ENUM('mobile', 'tablet', 'desktop', 'unknown') NOT NULL DEFAULT 'unknown',
    os_family VARCHAR(32) NULL,
    browser_family VARCHAR(32) NULL,
    viewport_bucket VARCHAR(16) NULL,

    consent_analytics TINYINT(1) NOT NULL DEFAULT 0,
    consent_marketing TINYINT(1) NOT NULL DEFAULT 0,
    consent_policy_version VARCHAR(32) NULL,
    consent_revoked_at DATETIME NULL,
    session_closed_at DATETIME NULL,

    is_authenticated_entry TINYINT(1) NOT NULL DEFAULT 0,
    video_started TINYINT(1) NOT NULL DEFAULT 0,
    max_video_progress_pct TINYINT UNSIGNED NOT NULL DEFAULT 0,
    max_video_position_sec INT UNSIGNED NOT NULL DEFAULT 0,
    effective_video_watch_sec INT UNSIGNED NOT NULL DEFAULT 0,
    video_completed TINYINT(1) NOT NULL DEFAULT 0,
    max_section_depth TINYINT UNSIGNED NOT NULL DEFAULT 0,
    cta_clicks_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    whatsapp_clicks_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    faq_opens_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    outbound_clicks_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,

    first_event_at DATETIME NOT NULL,
    last_event_at DATETIME NOT NULL,
    first_received_at DATETIME NOT NULL,
    last_received_at DATETIME NOT NULL,
    stitched_at DATETIME NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    UNIQUE KEY uq_hvs_visit_session_id (visit_session_id),
    INDEX idx_hvs_first_event_at (first_event_at),
    INDEX idx_hvs_first_received_at (first_received_at),
    INDEX idx_hvs_visitor_id (visitor_id),
    INDEX idx_hvs_user_id_first_event (user_id, first_event_at),
    INDEX idx_hvs_user_closed (user_id, session_closed_at),
    INDEX idx_hvs_referral_code (referral_code),
    INDEX idx_hvs_channel_campaign (channel_code, utm_campaign(100), first_event_at),
    INDEX idx_hvs_version_experiment (landing_version, experiment_key, variant_key, first_event_at),
    INDEX idx_hvs_device_date (device_type, first_event_at),
    INDEX idx_hvs_entry_source (entry_source, first_event_at),
    CONSTRAINT fk_hvs_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

  const createEventsSql = `CREATE TABLE IF NOT EXISTS hosting_commercial_events (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    event_uid VARCHAR(100) NOT NULL,
    event_name VARCHAR(48) NOT NULL,
    event_source ENUM('frontend', 'backend') NOT NULL,
    event_status ENUM('active', 'reverted') NOT NULL DEFAULT 'active',
    status_updated_at DATETIME NULL,
    dedupe_key VARCHAR(120) NULL,

    occurred_at DATETIME NOT NULL,
    received_at DATETIME NOT NULL,
    client_occurred_at DATETIME NULL,
    timestamp_clamped TINYINT(1) NOT NULL DEFAULT 0,

    reported_purchase_date DATE NULL,
    purchase_verified_at DATETIME NULL,
    pro_activated_at DATETIME NULL,

    visit_session_id CHAR(36) NULL,
    visitor_id CHAR(36) NULL,
    user_id ${safeUserIdType} NULL,
    referral_code VARCHAR(40) NULL,
    dreamhost_operation_id ${safeOpIdType} NULL,
    pro_subscription_id ${safeSubIdType} NULL,

    page_path VARCHAR(64) NULL,
    landing_version VARCHAR(32) NULL,
    experiment_key VARCHAR(64) NULL,
    variant_key VARCHAR(64) NULL,
    element_key VARCHAR(80) NULL,
    numeric_value INT NULL,
    metadata_json JSON NULL,

    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

    UNIQUE KEY uq_hce_event_uid (event_uid),
    UNIQUE KEY uq_hce_session_dedupe (visit_session_id, dedupe_key),
    INDEX idx_hce_name_occurred (event_name, occurred_at),
    INDEX idx_hce_name_received (event_name, received_at),
    INDEX idx_hce_source_received (event_source, received_at),
    INDEX idx_hce_status_name (event_status, event_name, occurred_at),
    INDEX idx_hce_session_occurred (visit_session_id, occurred_at),
    INDEX idx_hce_user_occurred (user_id, occurred_at),
    INDEX idx_hce_referral_code (referral_code),
    INDEX idx_hce_operation_id (dreamhost_operation_id),
    INDEX idx_hce_element_name (event_name, element_key, occurred_at),
    INDEX idx_hce_experiment (experiment_key, variant_key, event_name, occurred_at),
    INDEX idx_hce_reported_purchase_date (reported_purchase_date),
    INDEX idx_hce_purchase_verified_at (purchase_verified_at),
    INDEX idx_hce_pro_activated_at (pro_activated_at),
    CONSTRAINT fk_hce_visit_session FOREIGN KEY (visit_session_id) REFERENCES hosting_visit_sessions(visit_session_id) ON DELETE SET NULL,
    CONSTRAINT fk_hce_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT fk_hce_operation_id FOREIGN KEY (dreamhost_operation_id) REFERENCES dreamhost_operations(id) ON DELETE SET NULL,
    CONSTRAINT fk_hce_pro_subscription_id FOREIGN KEY (pro_subscription_id) REFERENCES user_subscriptions(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

  return {
    resolvedTypes: {
      userIdType: safeUserIdType,
      dreamhostOperationIdType: safeOpIdType,
      subscriptionIdType: safeSubIdType
    },
    createSessionsSql,
    createEventsSql
  };
};

/**
 * Ejecuta de forma idempotente la creación (y actualización incremental segura en dev)
 * de las tablas de analítica de `/hosting` inspeccionando previamente los tipos exactos de PK.
 */
export const ensureHostingAnalyticsTables = async (connection, { userIdType = null } = {}) => {
  const detectedUserIdType = userIdType
    ? assertSafeFkType(userIdType, 'INT')
    : await detectPrimaryKeyIntType(connection, 'users', 'id', 'INT');
  const detectedOpIdType = await detectPrimaryKeyIntType(connection, 'dreamhost_operations', 'id', 'INT');
  const detectedSubIdType = await detectPrimaryKeyIntType(connection, 'user_subscriptions', 'id', 'INT');

  const { resolvedTypes, createSessionsSql, createEventsSql } = buildHostingAnalyticsTableStatements({
    userIdType: detectedUserIdType,
    dreamhostOperationIdType: detectedOpIdType,
    subscriptionIdType: detectedSubIdType
  });

  await connection.query(createSessionsSql);
  await connection.query(createEventsSql);

  // Asegurar columnas/índices incrementales en tablas ya creadas en entornos de desarrollo
  await addColumnIfMissing(connection, 'hosting_visit_sessions', 'session_closed_at DATETIME NULL AFTER consent_revoked_at');
  await addIndexIfMissing(connection, 'hosting_visit_sessions', 'idx_hvs_user_closed', 'user_id, session_closed_at');

  await addColumnIfMissing(
    connection,
    'hosting_commercial_events',
    "event_status ENUM('active', 'reverted') NOT NULL DEFAULT 'active' AFTER event_source"
  );
  await addColumnIfMissing(
    connection,
    'hosting_commercial_events',
    'status_updated_at DATETIME NULL AFTER event_status'
  );
  await addIndexIfMissing(
    connection,
    'hosting_commercial_events',
    'idx_hce_status_name',
    'event_status, event_name, occurred_at'
  );

  return resolvedTypes;
};
