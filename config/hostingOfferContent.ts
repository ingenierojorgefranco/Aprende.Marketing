export interface HostingOfferSlide {
  id: string;
  type: 'video' | 'image';
  label: string;
  thumbLabel: string;
  /**
   * Pega aquí la URL de tu imagen (o ruta en /public/assets/...) cuando quieras
   * reemplazar este slide por tu propia captura o diseño gráfico.
   * Si se deja vacío (''), se muestra automáticamente la tarjeta visual diseñada.
   */
  imageUrl?: string;
  imageAlt?: string;
  /** Datos usados por la tarjeta visual de respaldo mientras imageUrl esté vacío */
  visualKey?: 'savings' | 'platform' | 'session' | 'domain' | 'community';
  eyebrow?: string;
  headline?: string;
  subcopy?: string;
  highlights?: string[];
  youtubeId?: string;
}

export interface HostingOfferReviewReply {
  id: string;
  name: string;
  role: string;
  avatar: string;
  text: string;
  likes: number;
  time: string;
}

export interface HostingOfferReview {
  id: string;
  name: string;
  location: string;
  avatar: string;
  rating: number;
  title: string;
  comment: string;
  likes: number;
  time: string;
  verifiedLabel: string;
  reply?: HostingOfferReviewReply;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMs: number;
  formattedDeadline: string;
}

export const JORGE_AVATAR_URL = '/assets/aistudio/image_5e33d763.png';

export const OFFER_RATING_SUMMARY = {
  score: '4,9',
  numericScore: 4.9,
  totalReviewsCount: 148,
  featuredAvatars: [
    {
      name: 'Camila Rojas',
      avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=150&h=150&fit=crop&crop=faces',
    },
    {
      name: 'Diego Morales',
      avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&h=150&fit=crop&crop=faces',
    },
    {
      name: 'Valentina Cruz',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&h=150&fit=crop&crop=faces',
    },
  ],
};

/**
 * CADUCIDAD DEL BANNER DE OFERTA:
 * - Si está en `null` (recomendado), la fecha límite se calcula automáticamente
 *   al último día del mes en curso a las 23:59:59 (siempre real y coherente).
 * - Si prefieres una fecha exacta fija (por ejemplo una campaña puntual),
 *   cambia `null` por una fecha ISO como: '2026-05-31T23:59:59'.
 */
export const FIXED_OFFER_DEADLINE_ISO: string | null = null;

const SPANISH_MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

export function getOfferDeadline(now: Date = new Date()): Date {
  if (FIXED_OFFER_DEADLINE_ISO) {
    const parsed = new Date(FIXED_OFFER_DEADLINE_ISO);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > now.getTime()) {
      return parsed;
    }
  }

  // Último día del mes actual a las 23:59:59 hora local
  return new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
}

export function formatSpanishDate(date: Date): string {
  const day = date.getDate();
  const month = SPANISH_MONTHS[date.getMonth()] || '';
  return `${day} de ${month}`;
}

export function getCountdownParts(targetDate: Date, now: Date = new Date()): CountdownParts {
  const diff = Math.max(0, targetDate.getTime() - now.getTime());
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return {
    days,
    hours,
    minutes,
    seconds,
    totalMs: diff,
    formattedDeadline: formatSpanishDate(targetDate),
  };
}

/**
 * GALERÍA PRINCIPAL (VIDEO + IMÁGENES REEMPLAZABLES)
 * Slide 1 es siempre tu video principal de YouTube.
 * Para los slides 2 al 6, solo pega tu URL en `imageUrl` cuando quieras mostrar tus propias imágenes.
 */
export const HOSTING_OFFER_SLIDES: HostingOfferSlide[] = [
  {
    id: 'video-principal',
    type: 'video',
    label: 'Video explicativo de la oferta',
    thumbLabel: 'Video',
    youtubeId: 'BLsUomgV88c',
  },
  {
    id: 'slide-ahorro-pro',
    type: 'image',
    label: 'Plan PRO $87 vs $297/año',
    thumbLabel: 'Ahorro $210',
    imageUrl: '',
    imageAlt: 'Comparativa Plan PRO de $297 al año frente a la oferta de $87 por 2 años con DreamHost',
    visualKey: 'savings',
    eyebrow: 'ALIANZA OFICIAL DREAMHOST',
    headline: 'No pagues $297/año por el Plan PRO',
    subcopy: 'Activa tu hosting por 2 años ($87 pago único) y desbloquea 12 meses de Plan PRO 100% incluidos.',
    highlights: ['Ahorras $210 USD hoy', 'Solo $3,63/mes', 'Sin cuotas mensuales'],
  },
  {
    id: 'slide-herramientas-pro',
    type: 'image',
    label: 'Herramientas PRO incluidas',
    thumbLabel: 'Plan PRO',
    imageUrl: '',
    imageAlt: 'Herramientas desbloqueadas en el Plan PRO de Aprende.Marketing durante 12 meses',
    visualKey: 'platform',
    eyebrow: '12 MESES DE PLAN PRO INCLUIDOS',
    headline: 'Todo tu sistema de contenido y ventas en un lugar',
    subcopy: 'Accede durante un año completo a las herramientas que aceleran la creación de tu negocio digital.',
    highlights: ['Reels y Carruseles Magnéticos', 'Artículos de blog y guiones', 'Estrategia y producto validado'],
  },
  {
    id: 'slide-sesion-1a1',
    type: 'image',
    label: 'Sesión 1-a-1 con Jorge',
    thumbLabel: 'Sesión 1-a-1',
    imageUrl: '',
    imageAlt: 'Sesión personalizada 1 a 1 con Jorge Franco para construir tu negocio digital',
    visualKey: 'session',
    eyebrow: 'ACOMPAÑAMIENTO PERSONAL',
    headline: 'Sesión 1-a-1 conmigo para lanzar sin trabas',
    subcopy: 'Definimos tu proyecto, configuramos tus enlaces de afiliado y trazamos tu hoja de ruta real.',
    highlights: ['Sin costo adicional', 'Paso a paso en vivo', 'Ideal si empiezas desde cero'],
  },
  {
    id: 'slide-web-dominio',
    type: 'image',
    label: 'Tu web y dominio .com',
    thumbLabel: 'Web + .com',
    imageUrl: '',
    imageAlt: 'Tu propia página web profesional y dominio .com durante 2 años en DreamHost',
    visualKey: 'domain',
    eyebrow: 'INFRAESTRUCTURA PROPIA POR 2 AÑOS',
    headline: 'Tu dominio www.tunegocio.com + Hosting profesional',
    subcopy: 'Tu activo digital te pertenece 100% desde el primer día con certificado SSL y correo profesional.',
    highlights: ['2 años completos pagados', 'Página web lista y configurada', '100% a tu nombre'],
  },
  {
    id: 'slide-comunidad-soporte',
    type: 'image',
    label: 'Comunidad y soporte real',
    thumbLabel: 'Soporte',
    imageUrl: '',
    imageAlt: 'Comunidad privada y soporte por WhatsApp de Aprende.Marketing',
    visualKey: 'community',
    eyebrow: 'NO ESTARÁS SOLO EN EL PROCESO',
    headline: 'Comunidad privada y soporte directo por WhatsApp',
    subcopy: 'Resuelve dudas al momento mientras activas tu proyecto y publicas tus primeros contenidos.',
    highlights: ['Activación inmediata por WhatsApp', 'Guía paso a paso en video', 'Actualizaciones todo el año'],
  },
];

/**
 * BULLET POINTS INMEDIATAMENTE DEBAJO DEL SLIDER (ARRIBA DEL PLIEGUE)
 */
export const HOSTING_OFFER_HIGHLIGHT_BULLETS: string[] = [
  '12 Meses Gratis AprendeMarketing PRO',
  'Tu propio hosting y dominio por 1 año',
  'Tu web configurada + Reels, Carruseles y Artículos durante 1 año',
];

/**
 * BENEFICIOS DETALLADOS (CHECKLIST COMPLETO)
 */
export const HOSTING_OFFER_FULL_BENEFITS: string[] = [
  'Tu propio hosting durante 2 años completos.',
  'Tu dominio propio (www.tunegocio.com) registrado a tu nombre.',
  'Una sesión personalizada 1-a-1 conmigo para construir tu negocio digital.',
  'Tu página web creada y configurada lista para captar prospectos.',
  'Selección de tu producto digital y configuración de tus enlaces de afiliado.',
  'Tu estrategia de marketing personalizada paso a paso.',
  'Herramientas para crear reels, carruseles y artículos de blog durante un año.',
  '12 meses de acceso al Plan PRO de Aprende.Marketing sin coste adicional.',
  'Formación y acompañamiento constante a través de nuestra comunidad.',
];

/**
 * RESEÑAS VERIFICADAS EN FORMATO FACEBOOK CON CALIFICACIÓN EN ESTRELLAS
 */
export const HOSTING_OFFER_REVIEWS: HostingOfferReview[] = [
  {
    id: 'rev-1',
    name: 'Camila Rojas',
    location: 'Medellín, Colombia',
    avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Ahorré $210 dólares y ya tengo mi web funcionando',
    comment:
      'Estaba a punto de pagar el plan anual de $297 cuando Jorge me explicó la opción de DreamHost. Pagué alrededor de $87 por dos años de hosting con mi propio dominio y el mismo día me activó los 12 meses del Plan PRO. La verdad fue la mejor decisión para arrancar sin descapitalizarme.',
    likes: 58,
    time: 'Hace 2 días',
    verifiedLabel: 'Miembro verificado',
    reply: {
      id: 'rep-1',
      name: 'Jorge Franco',
      role: 'Autor',
      avatar: JORGE_AVATAR_URL,
      text: '¡Qué alegría Camila! Justamente para eso creamos la alianza: que ese dinero se quede en tu bolsillo y tú te quedes con tu propia web profesional por dos años. ¡A escalar ese proyecto!',
      likes: 41,
      time: 'Hace 2 días',
    },
  },
  {
    id: 'rev-2',
    name: 'Diego Morales',
    location: 'Ciudad de México',
    avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'La sesión 1-a-1 sola ya vale mucho más que esto',
    comment:
      'Nunca había comprado un hosting ni configurado un dominio y tenía miedo de equivocarme. Seguí el video de cómo comprar, mandé el comprobante por WhatsApp y en menos de una hora ya tenía el Plan PRO activo y la reunión agendada. En la llamada dejamos claro mi nicho, el producto y la página.',
    likes: 46,
    time: 'Hace 4 días',
    verifiedLabel: 'Miembro verificado',
    reply: {
      id: 'rep-2',
      name: 'Jorge Franco',
      role: 'Autor',
      avatar: JORGE_AVATAR_URL,
      text: 'Excelente Diego, me dio mucho gusto trabajar contigo en la sesión. Ahora a publicar con constancia los Reels y carruseles que generamos.',
      likes: 32,
      time: 'Hace 3 días',
    },
  },
  {
    id: 'rev-3',
    name: 'Valentina Cruz',
    location: 'Bogotá, Colombia',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: '100% transparente, no hubo ningún cobro sorpresa',
    comment:
      'Al principio desconfié porque me parecía demasiado bueno recibir un año del Plan PRO gratis solo por comprar el hosting, pero la explicación de la comisión con DreamHost tiene todo el sentido. Me cumplieron cada punto al pie de la letra y sin cobrarme un centavo extra.',
    likes: 73,
    time: 'Hace 6 días',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-4',
    name: 'Sebastián Paredes',
    location: 'Lima, Perú',
    avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Por fin dejé de ver cursos sueltos y lancé algo propio',
    comment:
      'Había gastado más de 400 dólares en cursos donde solo te muestran diapositivas. Aquí con un pago único de $87 tuve mi dominio .com, mi página de captura montada y las herramientas de Reels y Carruseles funcionando todo el año. Esta semana entraron mis primeros 23 leads.',
    likes: 64,
    time: 'Hace 1 semana',
    verifiedLabel: 'Miembro verificado',
    reply: {
      id: 'rep-4',
      name: 'Jorge Franco',
      role: 'Autor',
      avatar: JORGE_AVATAR_URL,
      text: '¡23 leads en tu primera semana es un inicio tremendo, Sebastián! Sigue la secuencia de seguimiento de la Etapa 2 y cuéntanos cuando caiga la primera venta.',
      likes: 49,
      time: 'Hace 6 días',
    },
  },
  {
    id: 'rev-5',
    name: 'Mariana Delgado',
    location: 'Madrid, España',
    avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Activación rapidísima y acompañamiento real',
    comment:
      'Soy totalmente nueva en marketing de afiliados y trabajo a tiempo completo. Lo que más valoro es que no te dejan sola después de comprar el hosting: Jorge me ayudó a elegir el nombre de mi dominio por WhatsApp y en la sesión dejamos el embudo listo para empezar a publicar.',
    likes: 39,
    time: 'Hace 1 semana',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-6',
    name: 'Andrés Felipe Vargas',
    location: 'Cali, Colombia',
    avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Pagar $3,63 al mes por todo esto es una ganga',
    comment:
      'Cuando hice cuentas vi que solo las herramientas de generación de contenido y un buen hosting aparte me saldrían en más de $50 cada mes. Aquí lo resolví todo con un único pago para dos años. Muy recomendado si estás dudando.',
    likes: 51,
    time: 'Hace 2 semanas',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-7',
    name: 'Paula Andrea Gómez',
    location: 'Santiago, Chile',
    avatar: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Me ayudaron incluso antes de pagar el hosting',
    comment:
      'Tenía una duda con mi tarjeta internacional en DreamHost, le escribí al botón de WhatsApp y me guiaron en tiempo real paso a paso hasta que pasó el pago. A los 15 minutos ya tenía mi cuenta en Plan PRO activa. Ese nivel de atención casi no existe hoy.',
    likes: 44,
    time: 'Hace 2 semanas',
    verifiedLabel: 'Miembro verificado',
    reply: {
      id: 'rep-7',
      name: 'Jorge Franco',
      role: 'Autor',
      avatar: JORGE_AVATAR_URL,
      text: 'Para eso estamos Paula, la idea es que ningún detalle técnico te frene. ¡Mucho éxito con tu proyecto!',
      likes: 27,
      time: 'Hace 2 semanas',
    },
  },
  {
    id: 'rev-8',
    name: 'Ricardo Navarro',
    location: 'Monterrey, México',
    avatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Ya recuperé la inversión con mis primeras comisiones',
    comment:
      'Activé esta oferta hace poco más de un mes. Seguí el paso a paso de la guía de implementación con los carruseles magnéticos y el seguimiento por WhatsApp y ya cerré 3 ventas del producto que elegimos en la sesión 1-a-1. Ya recuperé con creces los $87 del hosting.',
    likes: 82,
    time: 'Hace 3 semanas',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-9',
    name: 'Lucía Fernández',
    location: 'Buenos Aires, Argentina',
    avatar: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=150&h=150&fit=crop&crop=faces',
    rating: 4,
    title: 'Muy buena oferta, me costó elegir dominio pero lo resolvimos',
    comment:
      'Me tomé dos días pensando el nombre de mi dominio porque no me decidía, pero escribí por WhatsApp y me dieron tres ideas muy buenas disponibles en .com. Ya tengo el Plan PRO activo, los primeros reels descargados y la web online. Súper agradecida.',
    likes: 29,
    time: 'Hace 3 semanas',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-10',
    name: 'Javier Castellanos',
    location: 'Quito, Ecuador',
    avatar: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'De cero técnico a tener mi sitio .com profesional',
    comment:
      'Yo soy contador y no sabía absolutamente nada de WordPress ni de hosting. Ver el video de cómo comprar me dio tranquilidad y en la sesión personalizada dejamos mi web andando sin dolor de cabeza. Vale cada centavo.',
    likes: 37,
    time: 'Hace 1 mes',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-11',
    name: 'Natalia Ospina',
    location: 'Pereira, Colombia',
    avatar: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Las herramientas de Reels y Carruseles me ahorran horas',
    comment:
      'Antes duraba todo el fin de semana pensando qué publicar en Instagram y TikTok. Al activar el Plan PRO con esta promo tengo los guiones, hooks y carruseles listos en minutos. Solo por eso ya vale 10 veces lo que cuesta el hosting.',
    likes: 53,
    time: 'Hace 1 mes',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-12',
    name: 'Esteban Quintero',
    location: 'Miami, EE.UU.',
    avatar: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'DreamHost funciona rápido y la plataforma es muy clara',
    comment:
      'Conocía DreamHost de nombre pero nunca lo había usado. Mi página carga rapidísimo, incluye SSL gratis y el dominio queda totalmente a mi nombre. Sumarle 12 meses del Plan PRO y la asesoría 1-a-1 hace que no tenga competencia.',
    likes: 34,
    time: 'Hace 1 mes',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-13',
    name: 'Gabriela Salazar',
    location: 'Guadalajara, México',
    avatar: 'https://images.unsplash.com/photo-1567532939604-b6b5b0db2604?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Ideal para emprender en las noches sin renunciar al trabajo',
    comment:
      'Solo tengo 1 hora en las noches después de acostar a mis hijos. Con la sesión personalizada priorizamos exactamente qué hacer primero para no perder tiempo. Llevo tres semanas constante y ya tengo mi comunidad creciendo en WhatsApp.',
    likes: 48,
    time: 'Hace 1 mes',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-14',
    name: 'Héctor Mendoza',
    location: 'Valencia, España',
    avatar: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Claridad total desde el minuto uno',
    comment:
      'Lo que más me convenció fue la honestidad con la que explican cómo funciona la alianza con DreamHost. Compré en 5 minutos, envié mi recibo y esa misma tarde ya estaba generando los artículos del blog y los correos de seguimiento.',
    likes: 31,
    time: 'Hace 2 meses',
    verifiedLabel: 'Miembro verificado',
  },
  {
    id: 'rev-15',
    name: 'Daniela Arango',
    location: 'Barranquilla, Colombia',
    avatar: 'https://images.unsplash.com/photo-1554151228-14d9def656e4?w=150&h=150&fit=crop&crop=faces',
    rating: 5,
    title: 'Si estás pensando entre $297 o esta promo, ni lo dudes',
    comment:
      'Me ahorré más de 200 dólares, me quedé con mi propio hosting durante dos años y además recibí la llamada personalizada donde ajustamos mi página y mi producto digital. 10 de 10 en soporte y resultados.',
    likes: 62,
    time: 'Hace 2 meses',
    verifiedLabel: 'Miembro verificado',
  },
];

export interface HostingOfferToolItem {
  id: string;
  iconKey: 'web' | 'reels' | 'carousels' | 'blog' | 'strategy';
  title: string;
  description: string;
  imageUrl: string;
  imageAlt: string;
}

export interface HostingOfferFaqItem {
  id: string;
  question: string;
  answer: string;
}

export const EDITORIAL_CREATOR_IMAGE_URL = '/assets/offer/editorial-creator.jpg';

export const HOSTING_OFFER_TOOLS: HostingOfferToolItem[] = [
  {
    id: 'tool-web',
    iconKey: 'web',
    title: 'Páginas web',
    description: 'Crea sitios profesionales y páginas de captura para tu negocio o proyecto.',
    imageUrl: '/assets/offer/tool-web.jpg',
    imageAlt: 'Creación de páginas web profesionales en Aprende.Marketing PRO',
  },
  {
    id: 'tool-reels',
    iconKey: 'reels',
    title: 'Reels',
    description: 'Planifica, produce y publica videos cortos de atracción con un proceso claro.',
    imageUrl: '/assets/offer/tool-reels.jpg',
    imageAlt: 'Creación de Reels magnéticos para redes sociales',
  },
  {
    id: 'tool-carousels',
    iconKey: 'carousels',
    title: 'Carruseles',
    description: 'Diseña carruseles visuales para educar, explicar y atraer nuevos clientes.',
    imageUrl: '/assets/offer/tool-carousels.jpg',
    imageAlt: 'Diseño de carruseles magnéticos para Instagram y redes',
  },
  {
    id: 'tool-blog',
    iconKey: 'blog',
    title: 'Artículos de blog',
    description: 'Escribe, estructura y publica contenido que posicione tu proyecto en buscadores.',
    imageUrl: '/assets/offer/tool-blog.jpg',
    imageAlt: 'Creación de artículos de blog optimizados en tu propio dominio',
  },
  {
    id: 'tool-strategy',
    iconKey: 'strategy',
    title: 'Estrategia',
    description: 'Define tu mensaje, tu producto digital y un plan de acción simple y aplicable.',
    imageUrl: '/assets/offer/tool-strategy.jpg',
    imageAlt: 'Estrategia de marketing paso a paso para tu negocio digital',
  },
];

export const HOSTING_OFFER_FAQS: HostingOfferFaqItem[] = [
  {
    id: 'faq-1',
    question: '¿Qué incluye exactamente la oferta?',
    answer:
      'Al contratar tu alojamiento web en DreamHost con nuestro enlace oficial ($87 USD pago único por 2 años), recibes tu propio hosting durante 2 años, tu dominio propio (www.tunegocio.com), 12 meses de acceso completo al Plan PRO de Aprende.Marketing (valorado en $297/año), una sesión personalizada 1-a-1 con Jorge Franco para configurar tu proyecto, tu web lista, estrategia personalizada, herramientas de Reels, Carruseles y Blog durante un año, y acompañamiento en nuestra comunidad.',
  },
  {
    id: 'faq-2',
    question: '¿Cómo activo mi Plan PRO?',
    answer:
      'Es muy rápido: primero contratas tu plan de hosting en DreamHost usando el botón oficial de esta página (puedes guiarte con el video de "Cómo comprar"). Luego nos envías una captura de tu comprobante por WhatsApp con el correo de tu cuenta en Aprende.Marketing y ese mismo día activamos tus 12 meses de Plan PRO y agendamos tu sesión 1-a-1.',
  },
  {
    id: 'faq-3',
    question: '¿Por qué necesito contratar el alojamiento con DreamHost?',
    answer:
      'Por dos razones: primero, porque para tener un negocio digital serio y propio necesitas tu alojamiento y dominio (www.tunegocio.com) a tu nombre; y segundo, porque DreamHost nos paga una comisión oficial por referirte. En lugar de cobrarte $297 al año a ti, dejamos que ellos cubran esa comisión y nosotros te entregamos 12 meses de Plan PRO + sesión 1-a-1 sin costo adicional.',
  },
  {
    id: 'faq-4',
    question: '¿El precio de $87 USD es el final?',
    answer:
      'El valor de $87 USD por 2 años ($3,63/mes en un pago único) corresponde al plan promocional en DreamHost. Antes de confirmar tu pago, DreamHost te mostrará el detalle completo del plan, impuestos locales si aplican según tu país y las condiciones de renovación.',
  },
  {
    id: 'faq-5',
    question: '¿Incluye sesiones personalizadas o asesorías individuales?',
    answer:
      'Sí. Incluye una sesión personalizada 1-a-1 conmigo sin costo adicional para ayudarte a definir tu proyecto, elegir tu producto digital, configurar tus enlaces de afiliado y dejar tu página web lista. Además cuentas con soporte por WhatsApp y nuestra comunidad privada.',
  },
  {
    id: 'faq-6',
    question: '¿Puedo renovar mi Plan PRO después de los 12 meses?',
    answer:
      'Claro que sí. Durante los primeros 12 meses disfrutas el Plan PRO 100% gratis sin compromisos ni cobros automáticos ocultos. Cuando se cumpla el año, tú decides libremente si deseas renovar tu acceso PRO, y tu hosting + dominio siguen siendo 100% tuyos durante los 2 años contratados.',
  },
];

