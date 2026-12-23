/**
 * Catálogo maestro de secciones del Panel de Implementación para el backend.
 *
 * Los videos de `master_step_videos` se anclan permanentemente a `section_key`
 * (por ejemplo: 'socials', 'buffer', 'hooks', 'youtube'...) para que insertar o
 * reordenar secciones en el futuro jamás desfase ni requiera reordenar videos.
 */

export const IMPLEMENTATION_SECTION_DEFINITIONS = [
  { sectionKey: 'onboarding', title: 'Bienvenida e introducción', legacyStepNumber: 1 },
  { sectionKey: 'summary', title: 'Tu Estrategia Digital', legacyStepNumber: 2 },
  { sectionKey: 'avatar', title: 'Tu comprador ideal', legacyStepNumber: 3 },
  { sectionKey: 'hotlinks', title: 'Tus enlaces de afiliados', legacyStepNumber: 4 },
  { sectionKey: 'leads', title: 'Leads capturados', legacyStepNumber: 5 },
  { sectionKey: 'web', title: 'Tu página de captura', legacyStepNumber: 6 },
  { sectionKey: 'socials', title: 'Creando tus Redes Sociales', legacyStepNumber: 7 },
  { sectionKey: 'buffer', title: 'Automatizando tus Redes Sociales', legacyStepNumber: null },
  { sectionKey: 'hooks', title: 'Reels Magnéticos', legacyStepNumber: 8 },
  { sectionKey: 'youtube', title: 'Estrategias de Atracción en YouTube', legacyStepNumber: 9 },
  { sectionKey: 'carousels', title: 'Carruseles Magnéticos', legacyStepNumber: 10 },
  { sectionKey: 'content', title: 'Artículos Magnéticos', legacyStepNumber: 11 },
  { sectionKey: 'leadmagnet', title: 'LeadMagnet de Whatsapp', legacyStepNumber: 12 },
  { sectionKey: 'email', title: 'Email Magnético (Conversión)', legacyStepNumber: 13 },
  { sectionKey: 'evergreen', title: 'Email Magnético (Nutrición)', legacyStepNumber: 14 },
  { sectionKey: 'whatsapp', title: 'Lanzamientos Magnéticos (WhatsApp)', legacyStepNumber: 15 },
];

export const LEGACY_STEP_NUMBER_TO_SECTION_KEY = IMPLEMENTATION_SECTION_DEFINITIONS.reduce(
  (acc, def) => {
    if (def.legacyStepNumber !== null) {
      acc[def.legacyStepNumber] = def.sectionKey;
    }
    return acc;
  },
  {}
);

export const LEGACY_SECTION_KEY_TO_STEP_NUMBER = IMPLEMENTATION_SECTION_DEFINITIONS.reduce(
  (acc, def) => {
    if (def.legacyStepNumber !== null) {
      acc[def.sectionKey] = def.legacyStepNumber;
    }
    return acc;
  },
  {}
);

export const CURRENT_SECTION_KEY_TO_STEP_NUMBER = IMPLEMENTATION_SECTION_DEFINITIONS.reduce(
  (acc, def, idx) => {
    acc[def.sectionKey] = idx + 1;
    return acc;
  },
  {}
);

export const CURRENT_STEP_NUMBER_TO_SECTION_KEY = IMPLEMENTATION_SECTION_DEFINITIONS.reduce(
  (acc, def, idx) => {
    acc[idx + 1] = def.sectionKey;
    return acc;
  },
  {}
);

const SECTION_KEY_REGEX = /^[a-z0-9_-]{1,64}$/;

export const sanitizeSectionKey = (raw) => {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).toLowerCase().trim();
  if (!cleaned || !SECTION_KEY_REGEX.test(cleaned)) return null;
  return cleaned;
};

export const BUFFER_DEFAULT_VIDEOS = [
  {
    id: 'buffer_v1',
    sectionKey: 'buffer',
    type: 'Principal',
    title: 'Introducción a Buffer y Cómo Crear tu Cuenta Gratis',
    subtitle: 'Por qué automatizar tus redes y cómo activar tu cuenta gratuita paso a paso',
    duration: '4:30',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 1,
  },
  {
    id: 'buffer_v2',
    sectionKey: 'buffer',
    type: 'Complementario',
    title: 'Cómo Conectar Instagram y Facebook a Buffer',
    subtitle: 'Vincula tu cuenta profesional de Instagram y tu Fanpage sin errores de permisos',
    duration: '5:15',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 2,
  },
  {
    id: 'buffer_v3',
    sectionKey: 'buffer',
    type: 'Complementario',
    title: 'Cómo Conectar TikTok a Buffer',
    subtitle: 'Autoriza tu perfil de TikTok y deja lista la publicación directa automática',
    duration: '4:10',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 3,
  },
  {
    id: 'buffer_v4',
    sectionKey: 'buffer',
    type: 'Complementario',
    title: 'Cómo Conectar YouTube Shorts a Buffer',
    subtitle: 'Conecta tu canal de YouTube para programar tus Shorts junto al resto de redes',
    duration: '4:20',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 4,
  },
  {
    id: 'buffer_v5',
    sectionKey: 'buffer',
    type: 'Complementario',
    title: 'Cómo Programar tu Semana Completa en 15 Minutos',
    subtitle: 'Organiza horarios y publica tus Reels, Shorts y Carruseles en piloto automático',
    duration: '6:00',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 5,
  },
];

/**
 * Migración idempotente de una sola vez: asigna `section_key` a los videos existentes
 * en `master_step_videos` que aún no lo tengan, respetando exactamente el mapeo
 * histórico 1..15 vigente antes de añadir la sección Buffer.
 *
 * Nunca sobreescribe filas que ya tienen un `section_key` asignado.
 */
export const backfillMasterStepVideoSectionKeys = async (connection) => {
  for (const [legacyStepStr, sectionKey] of Object.entries(LEGACY_STEP_NUMBER_TO_SECTION_KEY)) {
    const legacyStep = Number(legacyStepStr);
    await connection.query(
      `UPDATE master_step_videos
       SET section_key = ?
       WHERE step_number = ? AND (section_key IS NULL OR TRIM(section_key) = '')`,
      [sectionKey, legacyStep]
    );
  }
};

/**
 * Sembrado seguro por `section_key`: solo inserta videos semilla si la sección
 * está completamente vacía (0 filas para ese `section_key`). Jamás pisa videos
 * existentes en producción aunque cambie el orden visual de los pasos.
 */
export const seedEmptyMasterStepSections = async (connection) => {
  for (const def of IMPLEMENTATION_SECTION_DEFINITIONS) {
    const { sectionKey, title } = def;
    const currentStepNum = CURRENT_SECTION_KEY_TO_STEP_NUMBER[sectionKey] || 1;
    const [existingRows] = await connection.query(
      'SELECT id FROM master_step_videos WHERE section_key = ? LIMIT 1',
      [sectionKey]
    );
    if (Array.isArray(existingRows) && existingRows.length > 0) {
      continue;
    }

    if (sectionKey === 'buffer') {
      for (const v of BUFFER_DEFAULT_VIDEOS) {
        await connection.query(
          `INSERT IGNORE INTO master_step_videos
           (id, step_number, section_key, type, title, subtitle, duration, video_url, poster_image, position_order, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          [
            v.id,
            currentStepNum,
            v.sectionKey,
            v.type,
            v.title,
            v.subtitle,
            v.duration,
            v.videoUrl,
            v.posterImage,
            v.positionOrder,
          ]
        );
      }
      continue;
    }

    if (sectionKey === 'onboarding') {
      const defaults = [
        ['v1', currentStepNum, 'onboarding', 'Principal', 'Video Tutorial – EMPIEZA AQUÍ', '¿Cómo empezar tu primer proyecto en Aprende Marketing?', '4:06', 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0', 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675', 1],
        ['v2', currentStepNum, 'onboarding', 'Complementario', 'Video Tutorial – Conociendo tu Producto Digital', 'Descubre las principales características de tu Producto Digital', '6:11', 'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&controls=1&showinfo=0', 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675', 2],
        ['v3', currentStepNum, 'onboarding', 'Complementario', 'Video Tutorial – ¿Cómo funcionará tu Ecosistema?', 'Descubre las principales características de tu Producto Digital...', '16:30', 'https://www.youtube.com/embed/L_LUpnjgPso?rel=0&controls=1&showinfo=0', 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&q=80&w=1200&h=675', 3],
      ];
      for (const row of defaults) {
        await connection.query(
          `INSERT IGNORE INTO master_step_videos
           (id, step_number, section_key, type, title, subtitle, duration, video_url, poster_image, position_order, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          row
        );
      }
      continue;
    }

    if (sectionKey === 'avatar') {
      const defaults = [
        ['step_3_v1', currentStepNum, 'avatar', 'Principal', 'Conoce a tu Comprador Ideal', 'Diagnóstico de dolores, deseos y psicología de compra', '4:15', 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0', 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675', 1],
        ['step_3_v2', currentStepNum, 'avatar', 'Complementario', 'Identifica los dolores de tu avatar', 'Análisis detallado de necesidades del comprador', '2:45', 'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&controls=1&showinfo=0', 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675', 2],
      ];
      for (const row of defaults) {
        await connection.query(
          `INSERT IGNORE INTO master_step_videos
           (id, step_number, section_key, type, title, subtitle, duration, video_url, poster_image, position_order, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          row
        );
      }
      continue;
    }

    await connection.query(
      `INSERT IGNORE INTO master_step_videos
       (id, step_number, section_key, type, title, subtitle, duration, video_url, poster_image, position_order, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        `sec_${sectionKey}_v1`,
        currentStepNum,
        sectionKey,
        'Principal',
        `Video Tutorial - ${title}`,
        'Resumen del módulo, objetivos y recorrido paso a paso',
        '4:36',
        'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&controls=1&showinfo=0',
        'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
        1,
      ]
    );
  }
};
