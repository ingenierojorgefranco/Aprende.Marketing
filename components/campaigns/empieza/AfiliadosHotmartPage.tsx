import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AppWindow,
  ArrowRight,
  Box,
  Check,
  GraduationCap,
  Play,
  Share2,
  Target,
  X,
} from 'lucide-react';
import { EmpiezaLayout } from './EmpiezaLayout';
import {
  CommunityProofSection,
  ComparisonContrastSection,
  ConversionFaqItem,
  ConversionFaqSection,
  ScarcityCohortSection,
} from './ConversionBlocks';
import heroWorkspaceImg from '../../../src/assets/images/hero_hotmart_workspace_1797682349469.jpg';
import microbladingImg from '../../../src/assets/images/product_microblading_1794650768316.jpg';
import resinaImg from '../../../src/assets/images/product_resina_1794650768769.jpg';
import unasImg from '../../../src/assets/images/product_unas_acrilicas_1797682349603.jpg';
import jabonesImg from '../../../src/assets/images/product_jabones_glicerina_1797682352617.jpg';

const OFFICIAL_DEMO_VIDEO_EMBED =
  'https://www.youtube-nocookie.com/embed/x4NdPhJTXxM?rel=0&autoplay=1';

interface StepItem {
  id: string;
  number: string;
  title: string;
  detail: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

interface PreparedProductItem {
  id: string;
  title: string;
  assetsSummary: string;
  image: string;
  alt: string;
  fallbackGradient: string;
}

interface FreeFeatureItem {
  id: string;
  title: string;
  description: string;
  highlight: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const PROCESS_STEPS: StepItem[] = [
  {
    id: 'formacion',
    number: '01',
    title: 'Elige una formación',
    detail: 'Explora productos digitales ya estructurados sin perder días dudando.',
    icon: GraduationCap,
  },
  {
    id: 'estrategia',
    number: '02',
    title: 'Define tu estrategia',
    detail: 'Recibe el enfoque, la audiencia y los ángulos de venta con IA.',
    icon: Target,
  },
  {
    id: 'pagina',
    number: '03',
    title: 'Obtén tu página',
    detail: 'Publica tu página de captación lista para recibir interesados.',
    icon: AppWindow,
  },
  {
    id: 'compartir',
    number: '04',
    title: 'Empieza a compartir',
    detail: 'Usa los guiones de reels iniciales y lleva tráfico a tu embudo.',
    icon: Share2,
  },
];

const PREPARED_PRODUCTS: PreparedProductItem[] = [
  {
    id: 'microblading',
    title: 'Microblading',
    assetsSummary: 'Estrategia · Página · Guiones',
    image: microbladingImg,
    alt: 'Estudio profesional de microblading y diseño de cejas',
    fallbackGradient: 'from-amber-900/70 to-stone-900',
  },
  {
    id: 'resina-epoxica',
    title: 'Resina epóxica',
    assetsSummary: 'Estrategia · Página · Guiones',
    image: resinaImg,
    alt: 'Piezas artesanales creadas con resina epóxica y flores secas',
    fallbackGradient: 'from-sky-900/70 to-slate-900',
  },
  {
    id: 'unas-acrilicas',
    title: 'Uñas acrílicas',
    assetsSummary: 'Estrategia · Página · Guiones',
    image: unasImg,
    alt: 'Manicura francesa profesional con uñas acrílicas',
    fallbackGradient: 'from-rose-900/60 to-stone-900',
  },
  {
    id: 'jabones-glicerina',
    title: 'Jabones de glicerina',
    assetsSummary: 'Estrategia · Página · Guiones',
    image: jabonesImg,
    alt: 'Jabones artesanales de glicerina con lavanda y avena',
    fallbackGradient: 'from-purple-900/70 to-stone-900',
  },
];

const FREE_PLAN_ITEMS: FreeFeatureItem[] = [
  {
    id: 'proyecto-digital',
    title: 'Un proyecto digital',
    description: 'Activa un proyecto ya estructurado y listo para poner en marcha hoy mismo.',
    highlight: 'Sin empezar desde cero',
    icon: Box,
  },
  {
    id: 'estrategia-marketing',
    title: 'Estrategia de marketing',
    description: 'Claridad sobre a quién hablarle, qué dolores resolver y cómo generar interés real.',
    highlight: 'Asistida con IA',
    icon: Target,
  },
  {
    id: 'pagina-captacion',
    title: 'Página de captación',
    description: 'Crea y publica una página profesional con tu propio enlace sin saber programar.',
    highlight: 'Lista en minutos',
    icon: AppWindow,
  },
  {
    id: 'reels-iniciales',
    title: 'Reels iniciales',
    description: 'Guías, ganchos y ejemplos prácticos para grabar o publicar tus primeros videos.',
    highlight: 'Paso a paso',
    icon: Play,
  },
];

const FAQ_ITEMS: ConversionFaqItem[] = [
  {
    id: 'gratis-tarjeta',
    question: '¿De verdad puedo empezar gratis sin tarjeta?',
    shortAnswer: 'Sí, el registro gratuito no pide tarjeta.',
    detail:
      'Creas tu cuenta en menos de un minuto con tu correo y activas de inmediato tu primer proyecto digital, estrategia, página de captación y guiones iniciales dentro del plan gratuito.',
  },
  {
    id: 'experiencia',
    question: '¿Necesito experiencia previa en Hotmart?',
    shortAnswer: 'Puedes empezar desde cero.',
    detail:
      'No necesitas conocimientos técnicos ni haber vendido productos digitales antes. Dentro de la plataforma sigues una ruta guiada paso a paso con tutoriales cortos y comunidad de apoyo.',
  },
  {
    id: 'producto-propio',
    question: '¿Tengo que crear un producto propio?',
    shortAnswer: 'No: puedes explorar productos ya preparados.',
    detail:
      'Puedes elegir entre proyectos digitales ya estructurados para marketing de afiliados en Hotmart y enfocarte directamente en configurar tu estrategia, tu página y tus contenidos.',
  },
  {
    id: 'tiempo-diario',
    question: '¿Cuánto tiempo necesito para montar mi primer proyecto?',
    shortAnswer: 'Puedes dejar la base lista hoy en 15 a 30 minutos.',
    detail:
      'La plataforma te ahorra semanas de prueba y error porque la estructura del proyecto, la estrategia y la plantilla de página ya vienen preparadas para que solo personalices y publiques.',
  },
  {
    id: 'diferencia-cursos',
    question: '¿En qué se diferencia de un curso teórico tradicional?',
    shortAnswer: 'Aquí tienes las herramientas listas para ejecutar.',
    detail:
      'En lugar de ver horas de teoría y quedarte solo frente a la pantalla en blanco, entras a una plataforma práctica donde construyes tu proyecto real desde el primer día.',
  },
];

export const AfiliadosHotmartPage: React.FC = () => {
  const location = useLocation();
  const preservedSearch = location.search || '';
  const registerHref = `/register${preservedSearch}`;

  const [isVideoOpen, setIsVideoOpen] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const handleImageError = (id: string) => {
    setFailedImages((prev) => ({ ...prev, [id]: true }));
  };

  return (
    <EmpiezaLayout
      pageTitle="¿Quieres empezar en Hotmart y no sabes cómo? | Aprende.Marketing"
      metaDescription="Prepara tu proyecto digital, tu estrategia, tu página de captación y tus primeras herramientas de promoción para empezar en Hotmart gratis con Aprende.Marketing."
      topBarNotice="Acceso gratuito abierto esta semana · Quedan 14 cupos de acompañamiento de bienvenida (sin tarjeta de crédito)"
      ctaLabel="Crear mi cuenta gratuita"
      ctaHref="/register"
      mobileStickyLabel="Gratis · Quedan 14 cupos hoy"
      navLinks={[
        { label: 'Cómo funciona', href: '#como-funciona' },
        { label: 'Productos', href: '#productos' },
        { label: 'Opiniones', href: '#opiniones' },
        { label: 'Dudas', href: '#preguntas' },
      ]}
      showHotmartDisclaimer
      finalCtaTitle="Construye tu primer proyecto digital hoy mismo"
      finalCtaSubtitle="Deja de postergar tu inicio en Hotmart por falta de claridad técnica. Activa tu cuenta gratuita ahora y monta tu base en minutos."
      finalCtaBullets={[
        '1 proyecto digital preparado',
        'Estrategia y página de captación',
        'Guiones de reels + comunidad de apoyo',
      ]}
      finalCtaLabel="Crear mi cuenta gratuita ahora"
      finalCtaMicrocopy="Plan gratuito permanente · Sin tarjeta de crédito · Acceso inmediato"
    >
      {/* SECCIÓN 1: HERO OSCURO DE ALTA CONVERSIÓN */}
      <section className="bg-[#0E0E10] pb-16 pt-10 sm:pb-20 sm:pt-14 lg:pb-24 lg:pt-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Columna izquierda: propuesta clara + CTA dominante + reducción total de fricción */}
            <div className="lg:col-span-5">
              <p className="text-xs font-semibold text-[#FF5A1F] sm:text-sm">
                Marketing de afiliados en Hotmart · Sistema guiado con IA
              </p>

              <h1 className="mt-3 text-balance text-4xl font-extrabold leading-[1.07] tracking-tight text-white sm:text-5xl lg:text-[3.15rem]">
                ¿Quieres <span className="text-[#FF5A1F]">empezar</span> en{' '}
                <span className="text-[#FF5A1F]">Hotmart</span> y no sabes cómo?
              </h1>

              <p className="mt-5 max-w-md text-base leading-relaxed text-neutral-200 sm:text-lg">
                Evita semanas de videos sueltos y bloqueos técnicos. Prepara tu proyecto digital, tu
                estrategia y tu página de captación con Aprende.Marketing.
              </p>

              <div className="mt-7">
                <Link
                  to={registerHref}
                  className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#FF5A1F] px-7 py-3.5 text-base font-bold text-white shadow-[0_10px_28px_rgba(255,90,31,0.32)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E0E10] sm:w-auto"
                >
                  <span>Crear mi cuenta gratuita</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Link>

                <div className="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-neutral-400 sm:text-[13px]">
                  <span>Empieza con el plan gratuito</span>
                  <span aria-hidden="true">·</span>
                  <span>Sin tarjeta de crédito</span>
                  <span aria-hidden="true">·</span>
                  <span>Listo en 15 min</span>
                </div>
              </div>
            </div>

            {/* Columna derecha: vista de escritorio + móvil con video demostración real */}
            <div className="lg:col-span-7">
              <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#18181B] shadow-2xl">
                {isVideoOpen ? (
                  <div className="relative h-full w-full bg-black">
                    <iframe
                      src={OFFICIAL_DEMO_VIDEO_EMBED}
                      title="Demostración de Aprende.Marketing"
                      className="h-full w-full border-0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                    <button
                      type="button"
                      onClick={() => setIsVideoOpen(false)}
                      aria-label="Cerrar video"
                      className="absolute right-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/80 text-white transition-colors duration-150 hover:bg-[#FF5A1F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsVideoOpen(true)}
                    aria-label="Reproducir video explicativo de Aprende.Marketing"
                    className="group relative block h-full w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FF5A1F]"
                  >
                    {!failedImages['hero'] ? (
                      <img
                        src={heroWorkspaceImg}
                        alt="Espacio de trabajo digital con portátil y teléfono mostrando Aprende.Marketing"
                        referrerPolicy="no-referrer"
                        onError={() => handleImageError('hero')}
                        className="h-full w-full scale-105 object-cover brightness-[0.58] blur-[1.5px] transition-transform duration-300 group-hover:scale-[1.07]"
                      />
                    ) : (
                      <div className="h-full w-full bg-gradient-to-br from-stone-800 via-neutral-900 to-black" />
                    )}

                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/20 to-black/25"
                    />

                    {/* Composición en español: Portátil + Teléfono (Producto / Estrategia / Página) */}
                    <div className="absolute inset-0 flex items-center justify-center p-4 sm:p-7">
                      <div className="flex w-full max-w-[540px] items-end justify-center gap-3 sm:gap-4">
                        <div className="w-[74%] shrink-0">
                          <div className="rounded-t-xl border-[5px] border-[#18181B] bg-[#ECEEF2] p-2.5 shadow-2xl sm:border-[7px] sm:p-3.5">
                            <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5">
                              {[
                                { label: 'Producto', Icon: Box },
                                { label: 'Estrategia', Icon: Target },
                                { label: 'Página', Icon: AppWindow },
                              ].map(({ label, Icon }) => (
                                <div
                                  key={label}
                                  className="flex flex-col items-center justify-center rounded-lg bg-white px-1.5 py-3.5 text-center shadow-sm sm:rounded-xl sm:px-2 sm:py-5"
                                >
                                  <Icon
                                    className="h-5 w-5 text-[#FF5A1F] sm:h-7 sm:w-7"
                                    strokeWidth={1.75}
                                    aria-hidden="true"
                                  />
                                  <span className="mt-2 text-[10px] font-bold tracking-tight text-neutral-900 sm:text-xs">
                                    {label}
                                  </span>
                                  <span
                                    aria-hidden="true"
                                    className="mt-1.5 h-0.5 w-5 rounded-full bg-[#FF5A1F]/70 sm:w-7"
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                          <div
                            aria-hidden="true"
                            className="mx-auto h-2.5 w-[106%] -translate-x-[3%] rounded-b-lg bg-gradient-to-b from-neutral-300 to-neutral-500 shadow-lg"
                          />
                        </div>

                        <div className="w-[23%] shrink-0 rounded-2xl border-[4px] border-[#18181B] bg-[#F5F6F8] p-1.5 shadow-2xl sm:border-[5px] sm:p-2">
                          <div className="mx-auto mb-1.5 h-1 w-6 rounded-full bg-neutral-300" />
                          <div className="space-y-1.5">
                            {[
                              { label: 'Producto', Icon: Box },
                              { label: 'Estrategia', Icon: Target },
                              { label: 'Página', Icon: AppWindow },
                            ].map(({ label, Icon }) => (
                              <div
                                key={`m-${label}`}
                                className="flex items-center gap-1 rounded-md bg-white px-1.5 py-1.5 shadow-xs"
                              >
                                <Icon
                                  className="h-3 w-3 shrink-0 text-[#FF5A1F]"
                                  strokeWidth={1.8}
                                  aria-hidden="true"
                                />
                                <span className="truncate text-[8px] font-bold text-neutral-800 sm:text-[9px]">
                                  {label}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Botón Play central */}
                    <span
                      aria-hidden="true"
                      className="absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-black/75 text-white shadow-2xl backdrop-blur-sm transition-all duration-150 group-hover:scale-105 group-hover:border-[#FF5A1F] group-hover:bg-[#FF5A1F] sm:h-[68px] sm:w-[68px]"
                    >
                      <Play className="ml-0.5 h-6 w-6 fill-current sm:h-7 sm:w-7" />
                    </span>

                    <span className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-black/75 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-sm">
                      Dale play · Mira cómo funciona en 2 minutos
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECCIÓN 2: DE LA IDEA A TU PRIMER PROYECTO */}
      <section id="como-funciona" className="bg-white py-16 text-neutral-950 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold text-[#FF5A1F]">Método claro paso a paso</p>
            <h2 className="mt-2 text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
              De la idea a tu primer proyecto
            </h2>
            <p className="mt-3 text-base text-neutral-600">
              Todo ordenado en una secuencia práctica para que pases de dudar a tener tu embudo
              funcionando hoy.
            </p>
          </div>

          <div className="mt-10 flex flex-col items-stretch justify-between gap-4 lg:flex-row lg:items-stretch lg:gap-3">
            {PROCESS_STEPS.map((step, index) => {
              const Icon = step.icon;
              return (
                <React.Fragment key={step.id}>
                  <div className="flex flex-1 flex-col items-center justify-start rounded-2xl border border-neutral-200 bg-white px-5 py-7 text-center shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                    <span className="text-xs font-bold text-neutral-400 tabular-nums">
                      Paso {step.number}
                    </span>
                    <Icon
                      className="mt-3 h-9 w-9 text-[#FF5A1F]"
                      strokeWidth={1.65}
                      aria-hidden="true"
                    />
                    <h3 className="mt-4 text-balance text-lg font-extrabold leading-snug text-neutral-950">
                      {step.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-neutral-600">{step.detail}</p>
                  </div>

                  {index < PROCESS_STEPS.length - 1 && (
                    <div
                      aria-hidden="true"
                      className="hidden shrink-0 items-center justify-center text-neutral-400 lg:flex"
                    >
                      <ArrowRight className="h-5 w-5" strokeWidth={1.75} />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECCIÓN 3: EXPLORA PRODUCTOS DIGITALES PREPARADOS */}
      <section id="productos" className="bg-white pb-16 pt-2 text-neutral-950 sm:pb-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
              Explora productos digitales preparados
            </h2>
            <p className="mt-2.5 text-base text-neutral-600">
              No tienes que inventar un curso ni elegir a ciegas. Selecciona un nicho validado y
              activa sus materiales de promoción al registrarte.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {PREPARED_PRODUCTS.map((product) => (
              <Link
                key={product.id}
                to={registerHref}
                aria-label={`Explorar proyecto digital de ${product.title}`}
                className="group relative aspect-[4/3] overflow-hidden rounded-2xl border border-neutral-200/90 bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2"
              >
                {!failedImages[product.id] ? (
                  <img
                    src={product.image}
                    alt={product.alt}
                    referrerPolicy="no-referrer"
                    onError={() => handleImageError(product.id)}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <div
                    className={`flex h-full w-full items-center justify-center bg-gradient-to-br ${product.fallbackGradient} p-4`}
                  >
                    <Box className="h-10 w-10 text-white/70" aria-hidden="true" />
                  </div>
                )}

                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent"
                />

                <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-2">
                  <div>
                    <span className="inline-block rounded-lg bg-white px-3.5 py-1.5 text-sm font-bold text-neutral-950 shadow-sm transition-colors duration-150 group-hover:bg-[#FF5A1F] group-hover:text-white">
                      {product.title}
                    </span>
                    <p className="mt-1.5 text-[11px] font-medium text-neutral-200">
                      {product.assetsSummary}
                    </p>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* SECCIÓN 4: TU REGISTRO GRATUITO INCLUYE */}
      <section className="bg-[#F4F5F7] py-16 text-neutral-950 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold text-[#FF5A1F]">Cero riesgo para comenzar</p>
            <h2 className="mt-2 text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
              Tu registro gratuito incluye
            </h2>
            <p className="mt-3 text-base text-neutral-600">
              Prueba la plataforma completa con tu primer proyecto antes de gastar un solo centavo.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {FREE_PLAN_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  className="flex flex-col rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
                >
                  <Icon
                    className="h-8 w-8 text-[#FF5A1F]"
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                  <h3 className="mt-4 text-lg font-extrabold leading-snug text-neutral-950">
                    {item.title}
                  </h3>
                  <p className="mt-2 flex-1 text-sm leading-relaxed text-neutral-600">
                    {item.description}
                  </p>
                  <p className="mt-4 border-t border-neutral-100 pt-3 text-xs font-semibold text-neutral-500">
                    {item.highlight}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="mt-9 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm font-medium text-neutral-700">
            {[
              'Sin tarjeta de crédito',
              'Acceso inmediato al registrarte',
              'Tutoriales guiados paso a paso',
            ].map((point) => (
              <span key={point} className="inline-flex items-center gap-1.5">
                <Check className="h-4 w-4 text-[#FF5A1F]" strokeWidth={2.5} aria-hidden="true" />
                <span>{point}</span>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* SECCIÓN 5: CONTRASTE ANTES VS DESPUÉS (GATILLO DE PÉRDIDA VS GANANCIA) */}
      <ComparisonContrastSection
        eyebrow="La diferencia entre dudar y lanzar"
        title="Empezar en Hotmart improvisando vs. empezar con estructura"
        subtitle="La mayoría abandona en la primera semana porque intenta juntar herramientas sueltas sin un mapa claro."
        withoutTitle="Intentar empezar por tu cuenta"
        withoutPoints={[
          'Semanas viendo tutoriales contradictorios sin dar el primer paso real.',
          'Elegir un producto al azar sin saber qué ángulo o mensaje funciona.',
          'Enviar enlaces directos sin página de captación y perder prospectos interesados.',
          'Pagar herramientas separadas antes siquiera de validar tu primer embudo.',
        ]}
        withTitle="Empezar hoy con Aprende.Marketing"
        withPoints={[
          'Eliges un proyecto digital ya preparado y validado para promocionar.',
          'Generas tu estrategia de marketing y tu enfoque comercial en minutos.',
          'Publicas tu propia página de captación lista para recibir interesados.',
          'Recibes guiones de reels iniciales, tutoriales claros y acompañamiento gratuito.',
        ]}
        ctaHref={registerHref}
        ctaLabel="Activar mi cuenta gratuita ahora"
        ctaNote="Empieza hoy sin pagar · Sin compromisos"
        surface="white"
      />

      {/* SECCIÓN 6: PRUEBA SOCIAL REAL (COMENTARIOS ESTILO FACEBOOK DE LA HOME) */}
      <CommunityProofSection
        eyebrow="Comunidad Aprende.Marketing"
        title="Lo que cuentan quienes ya dieron su primer paso"
        subtitle="Personas que empezaron sin experiencia técnica y hoy tienen su proyecto y su página funcionando."
        ctaHref={registerHref}
        ctaLabel="Quiero empezar mi proyecto gratis"
        surface="gray"
      />

      {/* SECCIÓN 7: ESCASEZ HONESTA CON RAZÓN DEL PORQUÉ */}
      <ScarcityCohortSection
        spotsRemaining={14}
        totalSpots={100}
        headline="Asegura uno de los cupos de bienvenida de esta semana"
        reasonWhy="Mantenemos el registro gratuito abierto, pero limitamos los cupos semanales de acompañamiento inicial para responder preguntas con calidad dentro de la comunidad de apoyo."
        ctaHref={registerHref}
        ctaLabel="Reservar mi cuenta gratis"
        surface="white"
      />

      {/* SECCIÓN 8: PREGUNTAS FRECUENTES QUE DESACTIVAN OBJECIONES */}
      <ConversionFaqSection
        title="Resuelve tus dudas antes de registrarte"
        subtitle="Transparencia total sobre cómo funciona el plan gratuito y qué necesitas para arrancar."
        items={FAQ_ITEMS}
        surface="gray"
      />
    </EmpiezaLayout>
  );
};

export default AfiliadosHotmartPage;
