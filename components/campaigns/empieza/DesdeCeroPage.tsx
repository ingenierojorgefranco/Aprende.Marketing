import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  Box,
  CheckSquare,
  Layers,
  Megaphone,
  MessageCircle,
  Play,
  ShoppingCart,
  X,
} from 'lucide-react';
import { EmpiezaLayout } from './EmpiezaLayout';
import {
  CommunityProofSection,
  ConversionFaqItem,
  ConversionFaqSection,
  QualificationSection,
  ScarcityCohortSection,
} from './ConversionBlocks';
import heroDesdeCeroImg from '../../../src/assets/images/hero_desde_cero_woman_1797685712994.jpg';
import stepEstrategiaImg from '../../../src/assets/images/step_estrategia_desk_1797685711766.jpg';
import stepPaginaImg from '../../../src/assets/images/step_pagina_laptop_1797685713078.jpg';
import stepReelsImg from '../../../src/assets/images/step_reels_phone_1797685712508.jpg';
import microbladingImg from '../../../src/assets/images/product_microblading_1794650768316.jpg';
import resinaImg from '../../../src/assets/images/product_resina_1794650768769.jpg';
import unasImg from '../../../src/assets/images/product_unas_acrilicas_1797682349603.jpg';
import jabonesImg from '../../../src/assets/images/product_jabones_glicerina_1797682352617.jpg';

const OFFICIAL_DEMO_VIDEO_EMBED =
  'https://www.youtube-nocookie.com/embed/x4NdPhJTXxM?rel=0&autoplay=1';

interface StarterPillar {
  id: string;
  number: string;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

interface VisualStepItem {
  id: string;
  title: string;
  description: string;
  image: string;
  alt: string;
  hasNotebookChecklist?: boolean;
}

interface PreparedProductItem {
  id: string;
  title: string;
  assetsSummary: string;
  image: string;
  alt: string;
  fallbackGradient: string;
}

const STARTER_PILLARS: StarterPillar[] = [
  {
    id: 'elige-producto',
    number: '01',
    title: 'Elige un producto',
    description: 'Selecciona una formación digital lista para promocionar sin tener que crear una.',
    icon: ShoppingCart,
  },
  {
    id: 'recibe-estrategia',
    number: '02',
    title: 'Recibe tu estrategia',
    description: 'Obtén un plan claro y sencillo con ayuda de la inteligencia artificial.',
    icon: Layers,
  },
  {
    id: 'comienza-promocionar',
    number: '03',
    title: 'Comienza a promocionar',
    description: 'Aplica la estrategia, publica tu página y da a conocer el producto en redes.',
    icon: Megaphone,
  },
];

const VISUAL_STEPS: VisualStepItem[] = [
  {
    id: 'estrategia',
    title: 'Estrategia de marketing',
    description: 'Define un plan claro para atraer a las personas correctas.',
    image: stepEstrategiaImg,
    alt: 'Cuaderno abierto sobre escritorio de madera con plan de audiencia, contenido y promoción',
    hasNotebookChecklist: true,
  },
  {
    id: 'pagina',
    title: 'Página de captación',
    description: 'Crea una página simple y atractiva para presentar el producto.',
    image: stepPaginaImg,
    alt: 'Portátil mostrando el diseño limpio de una página de captación',
  },
  {
    id: 'reels',
    title: 'Reels iniciales',
    description: 'Genera ideas y guiones para tus primeros videos en redes.',
    image: stepReelsImg,
    alt: 'Teléfono mostrando una idea de video corto para promocionar en redes sociales',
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

const FAQ_ITEMS: ConversionFaqItem[] = [
  {
    id: 'desde-cero-real',
    question: '¿De verdad puedo empezar si nunca he hecho marketing digital?',
    shortAnswer: 'Sí, está diseñado especialmente para principiantes.',
    detail:
      'No necesitas saber diseñar páginas, programar ni escribir textos desde cero. El asistente paso a paso te guía desde elegir tu primer proyecto hasta publicar tu página de captación.',
  },
  {
    id: 'gratis-sin-tarjeta',
    question: '¿Tengo que poner mi tarjeta de crédito al registrarme?',
    shortAnswer: 'No, el plan gratuito no pide tarjeta.',
    detail:
      'Puedes crear tu cuenta gratis solo con tu correo, explorar la plataforma, activar tu primer proyecto y comprobar por ti mismo lo fácil que es implementarlo.',
  },
  {
    id: 'crear-producto',
    question: '¿Necesito tener un producto o curso propio?',
    shortAnswer: 'No: promocionas formaciones ya listas.',
    detail:
      'Trabajas bajo el modelo de marketing de afiliados recomendando productos digitales ya creados y validados, así que te ahorras meses de creación de producto.',
  },
  {
    id: 'tiempo-libre',
    question: '¿Puedo avanzar si solo tengo 1 o 2 horas libres al día?',
    shortAnswer: 'Sí, está pensado para acciones pequeñas y constantes.',
    detail:
      'Muchos usuarios trabajan o estudian a tiempo completo. Al tener las plantillas, la estrategia y los guiones listos, puedes avanzar de forma práctica en tus ratos libres.',
  },
  {
    id: 'soporte-dudas',
    question: '¿Qué pasa si me surgen dudas durante el proceso?',
    shortAnswer: 'Tienes tutoriales prácticos y comunidad de apoyo.',
    detail:
      'Dentro de la plataforma encuentras guías cortas paso a paso y acceso a la comunidad para preguntar, compartir tus avances y no quedarte atascado.',
  },
];

export const DesdeCeroPage: React.FC = () => {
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
      pageTitle="Empieza tu negocio digital desde cero | Aprende.Marketing"
      metaDescription="Aprende paso a paso a promocionar productos digitales desde cero con una estrategia clara, página de captación y herramientas de inteligencia artificial gratis en Aprende.Marketing."
      topBarNotice="Plan gratuito para principiantes · Quedan 16 cupos de bienvenida guiada esta semana (sin tarjeta)"
      ctaLabel="Crear mi cuenta gratuita"
      ctaHref="/register"
      mobileStickyLabel="Empieza desde cero gratis · 16 cupos"
      navLinks={[
        { label: 'Paso a paso', href: '#paso-a-paso' },
        { label: 'Productos', href: '#productos' },
        { label: 'Opiniones', href: '#opiniones' },
        { label: 'Dudas', href: '#preguntas' },
      ]}
      showHotmartDisclaimer
      finalCtaTitle="Da el primer paso hoy sin arriesgar nada"
      finalCtaSubtitle="No esperes a saberlo todo para empezar. Crea tu cuenta gratuita ahora y monta tu primer proyecto digital guiado paso a paso."
      finalCtaBullets={[
        'Ideal si empiezas completamente desde cero',
        'Sin crear producto propio ni saber código',
        'Tutoriales claros + comunidad de apoyo',
      ]}
      finalCtaLabel="Crear mi cuenta gratuita ahora"
      finalCtaMicrocopy="Plan gratuito permanente · Sin tarjeta de crédito · Empieza hoy"
    >
      {/* SECCIÓN 1: HERO LUMINOSO EMPÁTICO Y CERO FRICCIÓN */}
      <section className="bg-white pb-14 pt-10 text-neutral-950 sm:pb-16 sm:pt-14 lg:pb-20 lg:pt-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Columna izquierda */}
            <div className="lg:col-span-5">
              <p className="text-xs font-semibold text-[#FF5A1F] sm:text-sm">
                Ruta guiada paso a paso · Sin experiencia técnica previa
              </p>

              <h1 className="mt-3 text-balance text-4xl font-extrabold leading-[1.06] tracking-tight text-neutral-950 sm:text-5xl lg:text-[3.25rem]">
                Empieza tu negocio digital{' '}
                <span className="text-[#FF5A1F]">desde cero</span>
              </h1>

              <p className="mt-5 max-w-md text-base leading-relaxed text-neutral-600 sm:text-lg">
                Aprende paso a paso a promocionar productos digitales ya preparados con una
                estrategia clara y herramientas de inteligencia artificial.
              </p>

              <div className="mt-7">
                <Link
                  to={registerHref}
                  className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#FF5A1F] px-7 py-3.5 text-base font-bold text-white shadow-[0_10px_28px_rgba(255,90,31,0.26)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 sm:w-auto"
                >
                  <span>Crear mi cuenta gratuita</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Link>

                <div className="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-neutral-500 sm:text-[13px]">
                  <span>Empieza con el plan gratuito</span>
                  <span aria-hidden="true">·</span>
                  <span>Sin tarjeta de crédito</span>
                  <span aria-hidden="true">·</span>
                  <span>A tu propio ritmo</span>
                </div>
              </div>
            </div>

            {/* Columna derecha: retrato editorial + video inline */}
            <div className="lg:col-span-7">
              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-neutral-200/80 bg-neutral-100 shadow-lg sm:aspect-[16/11]">
                {isVideoOpen ? (
                  <div className="relative h-full w-full bg-black">
                    <iframe
                      src={OFFICIAL_DEMO_VIDEO_EMBED}
                      title="Mira cómo funciona Aprende.Marketing"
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
                    aria-label="Reproducir video: Mira cómo funciona Aprende.Marketing"
                    className="group relative block h-full w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FF5A1F]"
                  >
                    {!failedImages['hero'] ? (
                      <img
                        src={heroDesdeCeroImg}
                        alt="Emprendedora sonriendo frente a su portátil empezando su proyecto digital desde casa"
                        referrerPolicy="no-referrer"
                        onError={() => handleImageError('hero')}
                        className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="h-full w-full bg-gradient-to-br from-amber-100 via-stone-200 to-stone-300" />
                    )}

                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-transparent"
                    />

                    <span className="absolute bottom-4 right-4 flex items-center gap-3 rounded-xl border border-white/20 bg-black/75 px-4 py-3 text-white shadow-xl backdrop-blur-md transition-transform duration-150 group-hover:scale-[1.02] sm:bottom-5 sm:right-5 sm:px-5 sm:py-3.5">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FF5A1F] text-white shadow-md transition-colors duration-150 group-hover:bg-[#E04E18] sm:h-11 sm:w-11">
                        <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
                      </span>
                      <span className="text-sm font-bold leading-tight sm:text-base">
                        Mira cómo
                        <br />
                        funciona
                      </span>
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECCIÓN 2: NO NECESITAS SABERLO TODO PARA EMPEZAR */}
      <section className="bg-white pb-16 pt-4 text-neutral-950 sm:pb-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
              No necesitas saberlo todo para empezar
            </h2>
            <p className="mt-2.5 text-base text-neutral-600">
              Simplificamos el inicio en tres decisiones claras para que no te abrumes con tecnicismos.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
            {STARTER_PILLARS.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <div
                  key={pillar.id}
                  className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
                >
                  <div className="flex items-center justify-between">
                    <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF2EC] text-[#FF5A1F]">
                      <Icon className="h-5 w-5" strokeWidth={1.85} aria-hidden="true" />
                    </div>
                    <span className="text-xs font-bold text-neutral-400 tabular-nums">
                      Paso {pillar.number}
                    </span>
                  </div>
                  <h3 className="mt-4 text-lg font-extrabold tracking-tight text-neutral-950">
                    {pillar.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-neutral-600">
                    {pillar.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECCIÓN 3: TU PROYECTO DIGITAL, PREPARADO PASO A PASO */}
      <section id="paso-a-paso" className="bg-[#F4F5F7] py-16 text-neutral-950 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold text-[#FF5A1F]">Tu primera victoria en 15 minutos</p>
            <h2 className="mt-2 text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
              Tu proyecto digital, preparado paso a paso
            </h2>
          </div>

          <div className="mt-10 flex flex-col items-stretch justify-between gap-5 lg:flex-row lg:items-stretch lg:gap-3">
            {VISUAL_STEPS.map((step, index) => (
              <React.Fragment key={step.id}>
                <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-neutral-200/80 bg-white shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-neutral-100">
                    {!failedImages[step.id] ? (
                      <img
                        src={step.image}
                        alt={step.alt}
                        referrerPolicy="no-referrer"
                        onError={() => handleImageError(step.id)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-neutral-200">
                        <Box className="h-8 w-8 text-neutral-400" aria-hidden="true" />
                      </div>
                    )}

                    {step.hasNotebookChecklist && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 flex items-center justify-center"
                      >
                        <div className="-rotate-[10deg] translate-x-6 space-y-1.5 rounded-md px-2 py-1 text-neutral-800 sm:translate-x-7">
                          {['Audiencia', 'Contenido', 'Promoción'].map((item) => (
                            <div
                              key={item}
                              className="flex items-center gap-1.5 text-xs font-bold tracking-tight sm:text-sm"
                            >
                              <CheckSquare
                                className="h-3.5 w-3.5 shrink-0 text-[#FF5A1F]"
                                strokeWidth={2.2}
                              />
                              <span>{item}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col p-5 sm:p-6">
                    <h3 className="text-lg font-extrabold tracking-tight text-neutral-950">
                      {step.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-neutral-600">
                      {step.description}
                    </p>
                  </div>
                </div>

                {index < VISUAL_STEPS.length - 1 && (
                  <div
                    aria-hidden="true"
                    className="hidden shrink-0 items-center justify-center text-[#FF5A1F] lg:flex"
                  >
                    <ArrowRight className="h-5 w-5" strokeWidth={2} />
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>

          <div className="mt-9 flex flex-col items-center text-center">
            <Link
              to={registerHref}
              className="inline-flex min-h-[50px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#FF5A1F] px-7 py-3.5 text-base font-bold text-white shadow-[0_8px_24px_rgba(255,90,31,0.24)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
            >
              <span>Empezar mi primer proyecto gratis</span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </Link>
            <p className="mt-2.5 text-xs text-neutral-500">Sin tarjeta · Acceso inmediato</p>
          </div>
        </div>
      </section>

      {/* SECCIÓN 4: EXPLORA PRODUCTOS DIGITALES PREPARADOS */}
      <section id="productos" className="bg-white py-16 text-neutral-950 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="text-center">
            <h2 className="text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
              Explora productos digitales preparados
            </h2>
            <p className="mt-2 text-base font-medium text-neutral-600">
              Formaciones reales listas para promocionar sin crear un producto propio
            </p>
          </div>

          <div className="mt-9 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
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

                <div className="absolute inset-x-3 bottom-3">
                  <span className="inline-block rounded-lg bg-white px-3.5 py-1.5 text-sm font-bold text-neutral-950 shadow-sm transition-colors duration-150 group-hover:bg-[#FF5A1F] group-hover:text-white">
                    {product.title}
                  </span>
                  <p className="mt-1.5 text-[11px] font-medium text-neutral-200">
                    {product.assetsSummary}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* SECCIÓN 5: CUALIFICACIÓN HONESTA (ELEVA CALIDAD DE LEADS DE GOOGLE ADS) */}
      <QualificationSection
        title="¿Es Aprende.Marketing para ti?"
        subtitle="Preferimos ser completamente claros desde el inicio para que aproveches la plataforma al máximo."
        yesTitle="Sí es para ti si…"
        yesItems={[
          'Quieres construir un proyecto digital real desde cero con una guía práctica.',
          'Prefieres seguir un paso a paso claro en lugar de perderte entre videos sueltos.',
          'Puedes dedicar al menos unos bloques a la semana para implementar con constancia.',
          'Quieres probar primero con un plan gratuito antes de tomar decisiones mayores.',
        ]}
        noTitle="No es para ti si…"
        noItems={[
          'Buscas dinero instantáneo sin aprender ni aplicar acciones reales.',
          'No estás dispuesto a publicar contenido ni compartir tu página con personas reales.',
          'Esperas resultados automáticos sin configurar tu proyecto ni seguir la guía.',
        ]}
        surface="gray"
      />

      {/* SECCIÓN 6: APRENDE CON PEQUEÑAS ACCIONES */}
      <section className="bg-white py-14 text-neutral-950 sm:py-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          <div className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-neutral-200 bg-white p-6 sm:flex-row sm:items-center sm:gap-10 sm:p-8">
            <div className="sm:max-w-md">
              <h2 className="text-balance text-2xl font-extrabold leading-tight tracking-tight text-neutral-950 sm:text-3xl">
                Aprende con pequeñas acciones
              </h2>
              <p className="mt-2 text-sm text-neutral-600 sm:text-base">
                Tutoriales prácticos, paso a paso y comunidad de apoyo para avanzar aunque solo
                tengas un par de horas libres al día.
              </p>
            </div>

            <div className="flex items-center gap-4 sm:border-l sm:border-neutral-200 sm:pl-10">
              <div className="flex shrink-0 items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#FFF2EC] text-[#FF5A1F]">
                  <Play className="h-5 w-5" strokeWidth={1.85} aria-hidden="true" />
                </div>
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#FFF2EC] text-[#FF5A1F]">
                  <MessageCircle className="h-5 w-5" strokeWidth={1.85} aria-hidden="true" />
                </div>
              </div>
              <p className="max-w-[210px] text-sm font-bold leading-snug text-neutral-900 sm:text-base">
                Tutoriales prácticos y comunidad de apoyo
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* SECCIÓN 7: PRUEBA SOCIAL REAL (COMENTARIOS ESTILO FACEBOOK) */}
      <CommunityProofSection
        eyebrow="Historias reales dentro de la comunidad"
        title="Personas que empezaron desde cero como tú"
        subtitle="Sin saber programar, compaginando trabajo o familia, y avanzando con un método claro."
        ctaHref={registerHref}
        ctaLabel="Crear mi cuenta gratuita ahora"
        surface="gray"
      />

      {/* SECCIÓN 8: ESCASEZ HONESTA CON RAZÓN DEL PORQUÉ */}
      <ScarcityCohortSection
        spotsRemaining={16}
        totalSpots={100}
        headline="Reserva uno de los cupos de bienvenida guiada de esta semana"
        reasonWhy="El acceso gratuito a la herramienta sigue abierto, pero organizamos los cupos semanales de acompañamiento para que cada persona nueva reciba orientación real al montar su primer proyecto."
        ctaHref={registerHref}
        ctaLabel="Crear mi cuenta gratis"
        surface="white"
      />

      {/* SECCIÓN 9: PREGUNTAS FRECUENTES */}
      <ConversionFaqSection
        title="Resuelve tus dudas antes de dar el primer paso"
        items={FAQ_ITEMS}
        surface="gray"
      />
    </EmpiezaLayout>
  );
};

export default DesdeCeroPage;
