import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AppWindow,
  ArrowRight,
  Box,
  Check,
  CheckSquare,
  Layers,
  Play,
  PlaySquare,
  SquarePen,
  Target,
  Users,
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
import heroAfiliadoImg from '../../../src/assets/images/hero_afiliado_desk_1797686118953.jpg';
import stepEstrategiaImg from '../../../src/assets/images/step_estrategia_desk_1797685711766.jpg';
import cardLandingLaptopImg from '../../../src/assets/images/card_landing_laptop_1797686118353.jpg';
import cardReelsHandImg from '../../../src/assets/images/card_reels_hand_1797686118821.jpg';
import thumbTutorialsImg from '../../../src/assets/images/thumb_tutorials_laptop_1797686120490.jpg';
import thumbWhatsappImg from '../../../src/assets/images/thumb_whatsapp_community_1797686120828.jpg';

const OFFICIAL_DEMO_VIDEO_EMBED =
  'https://www.youtube-nocookie.com/embed/x4NdPhJTXxM?rel=0&autoplay=1';

interface PainCardItem {
  id: string;
  title: string;
  description: string;
  costNote: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

interface SystemStepItem {
  id: string;
  number: string;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

interface PrepCardItem {
  id: string;
  title: string;
  description: string;
  image: string;
  alt: string;
  hasStrategyOverlay?: boolean;
}

interface PracticalSupportItem {
  id: string;
  title: string;
  description: string;
  image: string;
  alt: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const PAIN_CARDS: PainCardItem[] = [
  {
    id: 'que-publicar',
    title: 'No sabes qué publicar',
    description: 'Te cuesta tener ideas y mantener la constancia semana tras semana.',
    costNote: 'Resultado habitual: perfiles inconstantes que no generan confianza.',
    icon: SquarePen,
  },
  {
    id: 'sin-pagina',
    title: 'No tienes una página de captación',
    description: 'Publicas, pero no diriges el interés a un lugar propio donde capturar prospectos.',
    costNote: 'Resultado habitual: quien hace clic se distrae y no vuelve.',
    icon: AppWindow,
  },
  {
    id: 'sin-plan',
    title: 'No tienes un plan claro',
    description: 'Sientes que pruebas cosas sueltas, pero sin una estrategia definida ni seguimiento.',
    costNote: 'Resultado habitual: mucho esfuerzo visible y cero comisiones.',
    icon: Layers,
  },
];

const SYSTEM_STEPS: SystemStepItem[] = [
  {
    id: 'estrategia',
    number: '01',
    title: 'Estrategia',
    description: 'Define el enfoque, el perfil de cliente y el ángulo de tu promoción.',
    icon: Target,
  },
  {
    id: 'pagina-captacion',
    number: '02',
    title: 'Página de captación',
    description: 'Crea una página propia para presentar la solución y captar interesados.',
    icon: AppWindow,
  },
  {
    id: 'contenido',
    number: '03',
    title: 'Contenido',
    description: 'Prepara publicaciones y reels con intención clara hacia tu página.',
    icon: PlaySquare,
  },
  {
    id: 'prospectos',
    number: '04',
    title: 'Prospectos',
    description: 'Atrae personas interesadas en tu recomendación con un recorrido ordenado.',
    icon: Users,
  },
];

const PREP_CARDS: PrepCardItem[] = [
  {
    id: 'estrategia-marketing',
    title: 'Estrategia de marketing',
    description: 'Define tu enfoque, tu audiencia y el tipo de contenido que vas a crear.',
    image: stepEstrategiaImg,
    alt: 'Cuaderno de estrategia abierto sobre escritorio con público, mensaje y contenido',
    hasStrategyOverlay: true,
  },
  {
    id: 'landing-enlace',
    title: 'Landing con su propio enlace',
    description: 'Crea una página de captación lista para compartir con tu audiencia.',
    image: cardLandingLaptopImg,
    alt: 'Portátil mostrando una página de captación lista para compartir',
  },
  {
    id: 'reels-iniciales',
    title: 'Reels iniciales',
    description: 'Prepara ideas y guiones para tus primeros reels de forma rápida y sencilla.',
    image: cardReelsHandImg,
    alt: 'Teléfono en mano preparando ideas y guiones para reels',
  },
];

const PRACTICAL_SUPPORT_CARDS: PracticalSupportItem[] = [
  {
    id: 'tutoriales',
    title: 'Tutoriales paso a paso',
    description:
      'Aprende a configurar tu estrategia, crear tu página y preparar tu contenido, de forma sencilla.',
    image: thumbTutorialsImg,
    alt: 'Persona siguiendo tutoriales prácticos en su portátil',
    icon: PlaySquare,
  },
  {
    id: 'comunidad-whatsapp',
    title: 'Comunidad de WhatsApp',
    description:
      'Comparte avances, resuelve dudas y mantén la motivación con otras personas como tú.',
    image: thumbWhatsappImg,
    alt: 'Teléfono con acceso a la comunidad de apoyo en WhatsApp',
    icon: Users,
  },
];

const FAQ_ITEMS: ConversionFaqItem[] = [
  {
    id: 'empezar-gratis',
    question: '¿Puedo empezar gratis?',
    shortAnswer: 'Sí, con un proyecto y las funciones incluidas en el plan gratuito.',
    detail:
      'No necesitas tarjeta de crédito para registrarte. Entras gratis, configuras tu estrategia, creas tu página de captación y obtienes guiones iniciales para empezar a organizar tu promoción hoy mismo.',
  },
  {
    id: 'ya-tengo-producto',
    question: '¿Sirve si ya elegí un producto en Hotmart o quiero cambiarlo?',
    shortAnswer: 'Sí, puedes usar el tuyo o elegir uno preparado.',
    detail:
      'Puedes estructurar el producto que ya promocionas o seleccionar uno de los proyectos digitales ya preparados dentro de Aprende.Marketing con investigación, ángulos y página listos.',
  },
  {
    id: 'sin-pagar-anuncios',
    question: '¿Necesito invertir en anuncios desde el primer día?',
    shortAnswer: 'No: puedes empezar con estrategia orgánica.',
    detail:
      'La plataforma incluye guiones de reels y estructura de contenido pensados para atraer prospectos de forma orgánica hacia tu página de captación sin depender de presupuesto publicitario inicial.',
  },
  {
    id: 'tiempo-implementacion',
    question: '¿Cuánto tardo en tener mi página y estrategia listas?',
    shortAnswer: 'Puedes dejar la primera versión lista hoy mismo.',
    detail:
      'Gracias al asistente guiado, en una sola sesión de 20 a 30 minutos dejas organizada tu estrategia, tu página publicada con enlace propio y tus primeros guiones de contenido.',
  },
  {
    id: 'acompanamiento',
    question: '¿Qué hago si me trabo configurando algo?',
    shortAnswer: 'Tienes tutoriales prácticos y comunidad de WhatsApp.',
    detail:
      'Cada paso cuenta con videos cortos y directos al grano, además de acceso a la comunidad para resolver bloqueos reales y mantener la constancia.',
  },
];

export const PrimerasVentasPage: React.FC = () => {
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
      pageTitle="¿Ya eres afiliado, pero todavía no consigues ventas? | Aprende.Marketing"
      metaDescription="Deja de improvisar. Organiza tu marketing de afiliados con una estrategia clara, tu página de captación con enlace propio y contenido inicial gratis en Aprende.Marketing."
      topBarNotice="Sistema gratuito para afiliados · Quedan 11 cupos con acompañamiento en comunidad esta semana"
      ctaLabel="Crear mi cuenta gratuita"
      ctaHref="/register"
      mobileStickyLabel="Organiza tu sistema gratis · 11 cupos"
      navLinks={[
        { label: 'El sistema', href: '#sistema' },
        { label: 'Qué incluye', href: '#que-preparas' },
        { label: 'Opiniones', href: '#opiniones' },
        { label: 'Dudas', href: '#preguntas' },
      ]}
      showHotmartDisclaimer
      finalCtaTitle="Retoma tu proyecto con una estrategia clara"
      finalCtaSubtitle="Deja atrás las publicaciones sin rumbo. En los próximos 15 minutos puedes tener tu estrategia, tu página de captación y tus primeros guiones listos."
      finalCtaBullets={[
        'Estrategia enfocada en conversión',
        'Landing con enlace propio sin código',
        'Guiones de reels + comunidad WhatsApp',
      ]}
      finalCtaLabel="Crear mi cuenta gratuita ahora"
      finalCtaMicrocopy="Empieza gratis hoy · Sin tarjeta de crédito · Acceso inmediato"
    >
      {/* SECCIÓN 1: HERO LUMINOSO CON DIAGNÓSTICO CLARO + TARJETAS + VIDEO */}
      <section className="bg-white pb-14 pt-10 text-neutral-950 sm:pb-16 sm:pt-14 lg:pb-20 lg:pt-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Columna izquierda */}
            <div className="lg:col-span-6">
              <p className="text-xs font-semibold text-[#FF5A1F] sm:text-sm">
                Para afiliados que ya publican pero aún no ven resultados consistentes
              </p>

              <h1 className="mt-3 text-balance text-4xl font-extrabold leading-[1.06] tracking-tight text-neutral-950 sm:text-5xl lg:text-[3.15rem]">
                ¿Ya eres afiliado, pero{' '}
                <span className="text-[#FF5A1F]">todavía no consigues ventas?</span>
              </h1>

              <p className="mt-5 max-w-lg text-base leading-relaxed text-neutral-600 sm:text-lg">
                El problema no es tu esfuerzo: es improvisar sin un embudo propio. Organiza tu
                promoción con una estrategia clara, una página de captación y contenido pensado para
                tu audiencia.
              </p>

              <div className="mt-7">
                <Link
                  to={registerHref}
                  className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#FF5A1F] px-7 py-3.5 text-base font-bold text-white shadow-[0_10px_28px_rgba(255,90,31,0.28)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 sm:w-auto"
                >
                  <span>Crear mi cuenta gratuita</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Link>

                <div className="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-neutral-500 sm:text-[13px]">
                  <span>Empieza con el plan gratuito</span>
                  <span aria-hidden="true">·</span>
                  <span>Sin tarjeta de crédito</span>
                  <span aria-hidden="true">·</span>
                  <span>Configúralo hoy mismo</span>
                </div>
              </div>
            </div>

            {/* Columna derecha: retrato + 3 tarjetas de sistema + video inline */}
            <div className="lg:col-span-6">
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
                        src={heroAfiliadoImg}
                        alt="Afiliado analizando su estrategia digital frente al portátil"
                        referrerPolicy="no-referrer"
                        onError={() => handleImageError('hero')}
                        className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="h-full w-full bg-gradient-to-br from-stone-200 via-neutral-200 to-stone-300" />
                    )}

                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-black/10"
                    />

                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 top-3 hidden flex-col gap-2 sm:left-4 sm:top-4 sm:flex"
                    >
                      {[
                        { label: 'Estrategia', Icon: Target },
                        { label: 'Página de captación', Icon: AppWindow },
                        { label: 'Contenido', Icon: PlaySquare },
                      ].map(({ label, Icon }) => (
                        <div
                          key={label}
                          className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200/90 bg-white/95 px-3 py-2 text-neutral-900 shadow-md backdrop-blur-sm"
                        >
                          <span className="flex items-center gap-2">
                            <Icon className="h-4 w-4 shrink-0 text-neutral-700" strokeWidth={1.8} />
                            <span className="whitespace-nowrap text-xs font-bold tracking-tight">
                              {label}
                            </span>
                          </span>
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[#FF5A1F] text-white">
                            <Check className="h-3 w-3" strokeWidth={3} />
                          </span>
                        </div>
                      ))}
                    </div>

                    <span className="absolute bottom-3.5 right-3.5 flex flex-col items-center gap-1.5 rounded-xl border border-white/25 bg-black/75 px-5 py-3 text-white shadow-xl backdrop-blur-md transition-transform duration-150 group-hover:scale-[1.02] sm:bottom-4 sm:right-4 sm:px-6 sm:py-3.5">
                      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#FF5A1F] shadow-sm transition-colors duration-150 group-hover:bg-[#FF5A1F] group-hover:text-white">
                        <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
                      </span>
                      <span className="whitespace-nowrap text-xs font-bold tracking-tight sm:text-sm">
                        Mira cómo funciona
                      </span>
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECCIÓN 2: AGITACIÓN HONESTA DEL DOLOR Y COSTO DE OPORTUNIDAD */}
      <section className="bg-white pb-16 pt-2 text-neutral-950 sm:pb-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-3xl">
            <h2 className="text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
              Publicar sin estrategia puede ser frustrante
            </h2>
            <p className="mt-2.5 text-base text-neutral-600">
              Si te identificas con alguno de estos tres bloqueos, ya sabes por qué el tráfico que
              generas todavía no se convierte en prospectos ni ventas:
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
            {PAIN_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.id}
                  className="flex flex-col rounded-2xl border border-neutral-200 bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
                >
                  <div className="flex items-start gap-3">
                    <Icon
                      className="mt-0.5 h-6 w-6 shrink-0 text-[#FF5A1F]"
                      strokeWidth={1.85}
                      aria-hidden="true"
                    />
                    <h3 className="text-base font-extrabold leading-snug text-neutral-950 sm:text-lg">
                      {card.title}
                    </h3>
                  </div>
                  <p className="mt-3 flex-1 text-sm leading-relaxed text-neutral-600">
                    {card.description}
                  </p>
                  <p className="mt-4 border-t border-neutral-100 pt-3 text-xs font-medium text-neutral-500">
                    {card.costNote}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECCIÓN 3: ORGANIZA TU MARKETING EN UN SOLO SISTEMA (BANDA OSCURA) */}
      <section id="sistema" className="bg-[#0E0E10] py-16 text-white sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold text-[#FF5A1F]">El cambio que destraba tus resultados</p>
            <h2 className="mt-2 text-balance text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
              Organiza tu marketing en un solo sistema
            </h2>
            <p className="mt-3 text-base text-neutral-300">
              Conecta las cuatro piezas que transforman visitas dispersas en conversaciones y
              oportunidades reales de venta.
            </p>
          </div>

          <div className="mt-10 flex flex-col items-stretch justify-between gap-4 lg:flex-row lg:items-stretch lg:gap-3">
            {SYSTEM_STEPS.map((step, index) => {
              const Icon = step.icon;
              return (
                <React.Fragment key={step.id}>
                  <div className="flex flex-1 flex-col items-center rounded-2xl border border-white/15 bg-[#161619] px-5 py-7 text-center">
                    <span className="text-xs font-bold text-neutral-500 tabular-nums">
                      Paso {step.number}
                    </span>
                    <Icon
                      className="mt-3 h-8 w-8 text-[#FF5A1F]"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <h3 className="mt-4 text-lg font-extrabold leading-snug text-white">
                      {step.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-neutral-300">
                      {step.description}
                    </p>
                  </div>

                  {index < SYSTEM_STEPS.length - 1 && (
                    <div
                      aria-hidden="true"
                      className="hidden shrink-0 items-center justify-center text-white/80 lg:flex"
                    >
                      <ArrowRight className="h-5 w-5" strokeWidth={1.85} />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          <div className="mt-10 flex flex-col items-center text-center">
            <Link
              to={registerHref}
              className="inline-flex min-h-[50px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#FF5A1F] px-7 py-3.5 text-base font-bold text-white shadow-[0_8px_24px_rgba(255,90,31,0.3)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
            >
              <span>Montar este sistema gratis</span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </Link>
            <p className="mt-2.5 text-xs text-neutral-400">
              Incluye tu primer proyecto completo · Sin tarjeta de crédito
            </p>
          </div>
        </div>
      </section>

      {/* SECCIÓN 4: LO QUE PUEDES PREPARAR AL REGISTRARTE */}
      <section id="que-preparas" className="bg-white py-16 text-neutral-950 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
              Lo que puedes preparar al registrarte
            </h2>
            <p className="mt-2.5 text-base text-neutral-600">
              Entregables concretos que puedes dejar listos hoy mismo desde tu panel gratuito:
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
            {PREP_CARDS.map((card) => (
              <div
                key={card.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-neutral-100">
                  {!failedImages[card.id] ? (
                    <img
                      src={card.image}
                      alt={card.alt}
                      referrerPolicy="no-referrer"
                      onError={() => handleImageError(card.id)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-neutral-200">
                      <Box className="h-8 w-8 text-neutral-400" aria-hidden="true" />
                    </div>
                  )}

                  {card.hasStrategyOverlay && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                    >
                      <div className="-rotate-[10deg] translate-x-6 space-y-1.5 text-neutral-800 sm:translate-x-7">
                        <div>
                          <span className="text-xs font-extrabold tracking-tight text-neutral-900 sm:text-sm">
                            Estrategia
                          </span>
                          <div className="mt-0.5 h-0.5 w-14 rounded-full bg-[#FF5A1F]" />
                        </div>
                        {['Público', 'Mensaje', 'Contenido'].map((line) => (
                          <div
                            key={line}
                            className="flex items-center gap-1.5 text-xs font-bold tracking-tight"
                          >
                            <CheckSquare
                              className="h-3.5 w-3.5 shrink-0 text-[#FF5A1F]"
                              strokeWidth={2.2}
                            />
                            <span>{line}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col p-5 sm:p-6">
                  <h3 className="text-lg font-extrabold tracking-tight text-neutral-950">
                    {card.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-neutral-600">
                    {card.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECCIÓN 5: CONTRASTE AFILIADO IMPROVISANDO VS CON SISTEMA */}
      <ComparisonContrastSection
        eyebrow="Por qué unos afiliados avanzan y otros se estancan"
        title="Publicar enlaces sueltos vs. operar con embudo propio"
        subtitle="Cuando pasas de improvisar cada publicación a trabajar con un sistema ordenado, cada minuto que inviertes suma."
        withoutTitle="Seguir promocionando sin sistema"
        withoutPoints={[
          'Cada semana vuelves a preguntarte qué publicar para no desaparecer.',
          'Mandar enlaces de afiliado en frío sin contexto reduce drásticamente la confianza.',
          'No capturas prospectos ni construyes una base propia para hacer seguimiento.',
          'Trabajas solo sin saber exactamente qué ajustar cuando algo no funciona.',
        ]}
        withTitle="Promocionar con Aprende.Marketing"
        withPoints={[
          'Tienes una estrategia clara de público, dolores y mensajes antes de grabar.',
          'Diriges a los interesados a tu propia página de captación profesional.',
          'Generas guiones de reels enfocados en atraer a personas con interés real.',
          'Avanzas acompañado con tutoriales paso a paso y comunidad de WhatsApp.',
        ]}
        ctaHref={registerHref}
        ctaLabel="Cambiar mi forma de promocionar gratis"
        ctaNote="Activa tu primer proyecto en minutos · Sin tarjeta"
        surface="gray"
      />

      {/* SECCIÓN 6: AVANZA CON FORMACIÓN PRÁCTICA */}
      <section className="bg-white py-16 text-neutral-950 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-balance text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
              Avanza con formación práctica
            </h2>
            <p className="mt-2.5 text-base text-neutral-600">
              No te dejamos solo con las herramientas: te acompañamos en la implementación real.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
            {PRACTICAL_SUPPORT_CARDS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-4 rounded-2xl border border-neutral-200 bg-white p-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)] sm:flex-row sm:items-center sm:gap-5 sm:p-5"
                >
                  <div className="aspect-[4/3] w-full shrink-0 overflow-hidden rounded-xl bg-neutral-100 sm:w-44">
                    {!failedImages[item.id] ? (
                      <img
                        src={item.image}
                        alt={item.alt}
                        referrerPolicy="no-referrer"
                        onError={() => handleImageError(item.id)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-neutral-200">
                        <Icon className="h-7 w-7 text-neutral-400" aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  <div className="flex-1">
                    <div className="flex items-center gap-2.5">
                      <Icon
                        className="h-5 w-5 shrink-0 text-[#FF5A1F]"
                        strokeWidth={1.9}
                        aria-hidden="true"
                      />
                      <h3 className="text-base font-extrabold tracking-tight text-neutral-950 sm:text-lg">
                        {item.title}
                      </h3>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-neutral-600">
                      {item.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECCIÓN 7: PRUEBA SOCIAL REAL (COMENTARIOS ESTILO FACEBOOK) */}
      <CommunityProofSection
        eyebrow="Resultados y experiencias de la comunidad"
        title="Afiliados que dejaron de improvisar y activaron su sistema"
        subtitle="Mira cómo otros usuarios superaron el bloqueo técnico y empezaron a captar prospectos con método."
        ctaHref={registerHref}
        ctaLabel="Activar mi cuenta gratuita ahora"
        surface="gray"
      />

      {/* SECCIÓN 8: ESCASEZ HONESTA CON RAZÓN DEL PORQUÉ */}
      <ScarcityCohortSection
        spotsRemaining={11}
        totalSpots={100}
        headline="Quedan pocos cupos de acompañamiento inicial esta semana"
        reasonWhy="El acceso a la plataforma gratuita permanece abierto, pero dosificamos los ingresos semanales al grupo de bienvenida para atender dudas reales y ayudarte a dejar tu embudo listo."
        ctaHref={registerHref}
        ctaLabel="Entrar gratis ahora"
        surface="white"
      />

      {/* SECCIÓN 9: PREGUNTAS FRECUENTES */}
      <ConversionFaqSection
        title="Dudas frecuentes antes de retomar tu proyecto"
        items={FAQ_ITEMS}
        surface="gray"
      />
    </EmpiezaLayout>
  );
};

export default PrimerasVentasPage;
