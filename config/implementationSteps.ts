export type ImplementationSectionKey =
  | 'onboarding'
  | 'summary'
  | 'avatar'
  | 'hotlinks'
  | 'leads'
  | 'web'
  | 'socials'
  | 'buffer'
  | 'hooks'
  | 'youtube'
  | 'carousels'
  | 'content'
  | 'leadmagnet'
  | 'email'
  | 'evergreen'
  | 'whatsapp';

export interface ImplementationStepConfig {
  sectionKey: ImplementationSectionKey;
  title: string;
  stage: 1 | 2;
  stageTitle?: string;
  module: string;
  description: string;
  /**
   * Número de paso que tenía esta sección ANTES de introducir la arquitectura
   * basada en `sectionKey` (orden histórico de 15 pasos). Se usa exclusivamente
   * para migrar sin pérdidas el progreso (`completed_steps`) de proyectos antiguos.
   */
  legacyStepNumber?: number;
}

/**
 * FUENTE ÚNICA DE VERDAD DEL PANEL DE IMPLEMENTACIÓN.
 *
 * Para agregar o reordenar cualquier sección en el futuro, basta con insertarla
 * o moverla en este arreglo: los números visibles (1..N), el total de pasos,
 * el sidebar, la navegación y los banners de "siguiente paso" se recalculan
 * automáticamente, mientras los videos y el progreso permanecen anclados a `sectionKey`.
 */
export const IMPLEMENTATION_STEPS: readonly ImplementationStepConfig[] = [
  {
    sectionKey: 'onboarding',
    title: 'Bienvenida e introducción',
    stage: 1,
    stageTitle: 'ETAPA 1 — Activa tu sistema',
    module: 'FUNDAMENTOS',
    description: 'Primeros pasos y orientación',
    legacyStepNumber: 1,
  },
  {
    sectionKey: 'summary',
    title: 'Tu Estrategia Digital',
    stage: 1,
    module: 'FUNDAMENTOS',
    description: 'Visión general del sistema',
    legacyStepNumber: 2,
  },
  {
    sectionKey: 'avatar',
    title: 'Tu comprador ideal',
    stage: 1,
    module: 'FUNDAMENTOS',
    description: 'Llega al Público Correcto',
    legacyStepNumber: 3,
  },
  {
    sectionKey: 'hotlinks',
    title: 'Tus enlaces de afiliados',
    stage: 1,
    module: 'FUNDAMENTOS',
    description: 'Tus enlaces de afiliado',
    legacyStepNumber: 4,
  },
  {
    sectionKey: 'leads',
    title: 'Leads capturados',
    stage: 1,
    module: 'FUNDAMENTOS',
    description: 'Base de datos de prospectos',
    legacyStepNumber: 5,
  },
  {
    sectionKey: 'web',
    title: 'Tu página de captura',
    stage: 2,
    stageTitle: 'ETAPA 2: TU SISTEMA DE VENTAS',
    module: 'SISTEMA DE VENTAS',
    description: 'Páginas de captura',
    legacyStepNumber: 6,
  },
  {
    sectionKey: 'socials',
    title: 'Creando tus Redes Sociales',
    stage: 2,
    module: 'SISTEMA DE VENTAS',
    description: 'Configuración de YouTube, Instagram, TikTok',
    legacyStepNumber: 7,
  },
  {
    sectionKey: 'buffer',
    title: 'Automatizando tus Redes Sociales',
    stage: 2,
    module: 'SISTEMA DE VENTAS',
    description: 'Conecta y programa tus redes en piloto automático con Buffer',
  },
  {
    sectionKey: 'hooks',
    title: 'Reels Magnéticos',
    stage: 2,
    module: 'FUNDAMENTOS',
    description: 'Ganchos magnéticos',
    legacyStepNumber: 8,
  },
  {
    sectionKey: 'youtube',
    title: 'Estrategias de Atracción en YouTube',
    stage: 2,
    module: 'SISTEMA DE VENTAS',
    description: 'Videos y Shorts en YouTube',
    legacyStepNumber: 9,
  },
  {
    sectionKey: 'carousels',
    title: 'Carruseles Magnéticos',
    stage: 2,
    module: 'SISTEMA DE VENTAS',
    description: 'Imágenes de alta conversión',
    legacyStepNumber: 10,
  },
  {
    sectionKey: 'content',
    title: 'Artículos Magnéticos',
    stage: 2,
    module: 'SISTEMA DE VENTAS',
    description: 'Artículos SEO',
    legacyStepNumber: 11,
  },
  {
    sectionKey: 'leadmagnet',
    title: 'LeadMagnet de Whatsapp',
    stage: 2,
    module: 'SISTEMA DE VENTAS',
    description: 'Entrega manual por WhatsApp',
    legacyStepNumber: 12,
  },
  {
    sectionKey: 'email',
    title: 'Email Magnético (Conversión)',
    stage: 2,
    module: 'SISTEMA DE VENTAS',
    description: 'Nutrición inicial',
    legacyStepNumber: 13,
  },
  {
    sectionKey: 'evergreen',
    title: 'Email Magnético (Nutrición)',
    stage: 2,
    module: 'SISTEMA DE VENTAS',
    description: 'Autoridad a largo plazo',
    legacyStepNumber: 14,
  },
  {
    sectionKey: 'whatsapp',
    title: 'Lanzamientos Magnéticos (WhatsApp)',
    stage: 2,
    module: 'SISTEMA DE VENTAS',
    description: 'Scripts de venta',
    legacyStepNumber: 15,
  },
];

export const TOTAL_IMPLEMENTATION_STEPS = IMPLEMENTATION_STEPS.length;

export const LEGACY_STEP_NUMBER_TO_SECTION_KEY: Record<number, ImplementationSectionKey> =
  IMPLEMENTATION_STEPS.reduce((acc, step) => {
    if (step.legacyStepNumber !== undefined) {
      acc[step.legacyStepNumber] = step.sectionKey;
    }
    return acc;
  }, {} as Record<number, ImplementationSectionKey>);

export const getStepNumberBySection = (sectionKey: string): number => {
  const idx = IMPLEMENTATION_STEPS.findIndex((s) => s.sectionKey === sectionKey);
  return idx >= 0 ? idx + 1 : 1;
};

export const getStepConfigBySection = (sectionKey: string): ImplementationStepConfig | undefined => {
  return IMPLEMENTATION_STEPS.find((s) => s.sectionKey === sectionKey);
};

export const getSectionByStepNumber = (stepNumber: number): ImplementationSectionKey => {
  const step = IMPLEMENTATION_STEPS[stepNumber - 1];
  return step ? step.sectionKey : 'onboarding';
};

export const formatStepLabel = (sectionKey: string): string => {
  const stepNum = getStepNumberBySection(sectionKey);
  const cfg = getStepConfigBySection(sectionKey);
  return cfg ? `${stepNum}. ${cfg.title}` : `${stepNum}.`;
};

export const isValidImplementationSectionKey = (value?: string | null): value is ImplementationSectionKey => {
  if (!value) return false;
  return IMPLEMENTATION_STEPS.some((s) => s.sectionKey === value);
};

/**
 * Resuelve la lista canónica de `sectionKey` completados para un proyecto:
 * - Si existe `completed_sections` (formato nuevo), lo usa directamente.
 * - Si solo existe `completed_steps` (formato antiguo 1..15), traduce cada número
 *   al `sectionKey` histórico exacto para preservar el progreso real sin desfasarlo.
 */
export const resolveCompletedSectionsFromStrategy = (strategyJson: any): ImplementationSectionKey[] => {
  if (Array.isArray(strategyJson?.completed_sections)) {
    const valid = strategyJson.completed_sections.filter((k: any): k is ImplementationSectionKey =>
      isValidImplementationSectionKey(String(k))
    );
    return Array.from(new Set(valid));
  }

  if (Array.isArray(strategyJson?.completed_steps)) {
    const mapped = strategyJson.completed_steps
      .map((num: any) => LEGACY_STEP_NUMBER_TO_SECTION_KEY[Number(num)])
      .filter((k: ImplementationSectionKey | undefined): k is ImplementationSectionKey => Boolean(k));
    return Array.from(new Set(mapped));
  }

  return [];
};

export const completedSectionsToStepNumbers = (sections: string[]): number[] => {
  const nums = sections
    .filter((k) => isValidImplementationSectionKey(k))
    .map((k) => getStepNumberBySection(k));
  return Array.from(new Set(nums)).sort((a, b) => a - b);
};

export const NEXT_STEP_BANNER_BY_SECTION: Partial<
  Record<ImplementationSectionKey, { title: string; description: string }>
> = {
  onboarding: {
    title: '¿Listo para explorar la estrategia de tu producto?',
    description:
      'para conocer el producto a promocionar, la ganancia por venta y el funcionamiento de tu sistema de ventas.',
  },
  summary: {
    title: '¿Quieres saber exactamente a quién le vas a vender?',
    description:
      'para descubrir el perfil psicológico de tus clientes, sus dolores reales y los argumentos que activan su decisión de compra.',
  },
  avatar: {
    title: 'Asegura tus comisiones antes de atraer tráfico',
    description:
      'para configurar tus Hotlinks correctamente y garantizar que cada venta generada se acredite directamente en tu cuenta.',
  },
  hotlinks: {
    title: 'Descubre dónde verás a cada persona interesada',
    description:
      'para conocer tu panel de prospectos y aprender a hacer seguimiento efectivo a cada registro que entre en tu sistema.',
  },
  leads: {
    title: '¡Empieza la Etapa 2 y activa tu imán de prospectos!',
    description:
      'para revisar, personalizar y activar la página diseñada para convertir visitantes en prospectos todos los días.',
  },
  web: {
    title: 'Prepara tus canales para atraer tráfico calificado',
    description:
      'para estructurar y optimizar tus perfiles estratégicamente y dirigir personas interesadas directo a tu embudo.',
  },
  socials: {
    title: 'Pon tus redes a publicar en piloto automático',
    description:
      'para conectar tus perfiles a Buffer y programar tu contenido de la semana en pocos minutos sin publicar manualmente todos los días.',
  },
  buffer: {
    title: '¿Listo para llenar tu calendario de Buffer con videos virales?',
    description:
      'para acceder a los ganchos y guiones probados que captan la atención en segundos y llevan prospectos a tu página.',
  },
  hooks: {
    title: 'Multiplica tu alcance con tráfico orgánico constante',
    description:
      'para aprovechar ideas y estructuras de video que atraen prospectos calificados en piloto automático día tras día.',
  },
  youtube: {
    title: 'Convierte seguidores en prospectos con contenido visual',
    description:
      'para utilizar secuencias visuales diseñadas psicológicamente para educar, generar confianza y disparar tus registros.',
  },
  carousels: {
    title: 'Atrae compradores que ya están buscando una solución',
    description:
      'para publicar contenido optimizado que posiciona tu embudo frente a personas con alta intención de compra.',
  },
  content: {
    title: 'Activa el recurso que dispara tus registros y tu comunidad',
    description:
      'para configurar la entrega de tu recurso gratuito y llevar a tus prospectos a un canal cercano de alta conversión.',
  },
  leadmagnet: {
    title: 'Convierte tus nuevos prospectos en ventas automáticas',
    description:
      'para implementar la secuencia de correos persuasivos enfocada en cerrar ventas desde los primeros días.',
  },
  email: {
    title: 'Recupera ventas y mantén el interés a largo plazo',
    description:
      'para seguir aportando valor automático y convertir a los prospectos que necesitan más confianza antes de comprar.',
  },
  evergreen: {
    title: 'Cierra con broche de oro: escala tus ventas por WhatsApp',
    description:
      'para ejecutar mensajes y campañas de alto impacto que generan picos de ventas directo en tu comunidad.',
  },
};
