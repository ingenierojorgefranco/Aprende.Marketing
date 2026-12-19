import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AppWindow,
  ArrowRight,
  Box,
  ChevronDown,
  GraduationCap,
  Play,
  Share2,
  Target,
  X,
} from 'lucide-react';
import { EmpiezaLayout } from './EmpiezaLayout';
import heroWorkspaceImg from '../../../src/assets/images/hero_hotmart_workspace_1797682349469.jpg';
import microbladingImg from '../../../src/assets/images/product_microblading_1794650768316.jpg';
import resinaImg from '../../../src/assets/images/product_resina_1794650768769.jpg';
import unasImg from '../../../src/assets/images/product_unas_acrilicas_1797682349603.jpg';
import jabonesImg from '../../../src/assets/images/product_jabones_glicerina_1797682352617.jpg';

const OFFICIAL_DEMO_VIDEO_EMBED =
  'https://www.youtube-nocookie.com/embed/x4NdPhJTXxM?rel=0&autoplay=1';

interface StepItem {
  id: string;
  title: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

interface PreparedProductItem {
  id: string;
  title: string;
  image: string;
  alt: string;
  fallbackGradient: string;
}

interface FreeFeatureItem {
  id: string;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

interface FaqItem {
  id: string;
  question: string;
  shortAnswer: string;
  detail: string;
}

const PROCESS_STEPS: StepItem[] = [
  { id: 'formacion', title: 'Elige una formación', icon: GraduationCap },
  { id: 'estrategia', title: 'Define tu estrategia', icon: Target },
  { id: 'pagina', title: 'Obtén tu página', icon: AppWindow },
  { id: 'compartir', title: 'Empieza a compartir', icon: Share2 },
];

const PREPARED_PRODUCTS: PreparedProductItem[] = [
  {
    id: 'microblading',
    title: 'Microblading',
    image: microbladingImg,
    alt: 'Estudio profesional de microblading y diseño de cejas',
    fallbackGradient: 'from-amber-900/70 to-stone-900',
  },
  {
    id: 'resina-epoxica',
    title: 'Resina epóxica',
    image: resinaImg,
    alt: 'Piezas artesanales creadas con resina epóxica y flores secas',
    fallbackGradient: 'from-sky-900/70 to-slate-900',
  },
  {
    id: 'unas-acrilicas',
    title: 'Uñas acrílicas',
    image: unasImg,
    alt: 'Manicura francesa profesional con uñas acrílicas',
    fallbackGradient: 'from-rose-900/60 to-stone-900',
  },
  {
    id: 'jabones-glicerina',
    title: 'Jabones de glicerina',
    image: jabonesImg,
    alt: 'Jabones artesanales de glicerina con lavanda y avena',
    fallbackGradient: 'from-purple-900/70 to-stone-900',
  },
];

const FREE_PLAN_ITEMS: FreeFeatureItem[] = [
  {
    id: 'proyecto-digital',
    title: 'Un proyecto digital',
    description: 'Define un proyecto listo para poner en marcha.',
    icon: Box,
  },
  {
    id: 'estrategia-marketing',
    title: 'Estrategia de marketing',
    description: 'Aprende cómo dar visibilidad y atraer interés.',
    icon: Target,
  },
  {
    id: 'pagina-captacion',
    title: 'Página de captación',
    description: 'Crea una página sencilla y efectiva para tu proyecto.',
    icon: AppWindow,
  },
  {
    id: 'reels-iniciales',
    title: 'Reels iniciales',
    description: 'Guías y ejemplos para crear tus primeros reels.',
    icon: Play,
  },
];

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'experiencia',
    question: '¿Necesito experiencia previa?',
    shortAnswer: 'Puedes empezar desde cero.',
    detail:
      'No necesitas conocimientos técnicos ni haber vendido productos digitales antes. Dentro de la plataforma sigues una ruta guiada paso a paso desde la elección del proyecto hasta tu primera página.',
  },
  {
    id: 'producto-propio',
    question: '¿Tengo que crear un producto propio?',
    shortAnswer: 'No: puedes explorar productos para promocionar.',
    detail:
      'Puedes elegir entre proyectos digitales ya estructurados para marketing de afiliados en Hotmart y concentrarte en implementar tu estrategia, página de captación y contenidos iniciales.',
  },
];

export const AfiliadosHotmartPage: React.FC = () => {
  const location = useLocation();
  const preservedSearch = location.search || '';
  const registerHref = `/register${preservedSearch}`;

  const [isVideoOpen, setIsVideoOpen] = useState(false);
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const handleImageError = (id: string) => {
    setFailedImages((prev) => ({ ...prev, [id]: true }));
  };

  const toggleFaq = (id: string) => {
    setOpenFaqId((prev) => (prev === id ? null : id));
  };

  return (
    <EmpiezaLayout
      pageTitle="¿Quieres empezar en Hotmart y no sabes cómo? | Aprende.Marketing"
      metaDescription="Prepara tu proyecto digital, tu estrategia y tus primeras herramientas de promoción para empezar en Hotmart con el plan gratuito de Aprende.Marketing."
      ctaLabel="Crear mi cuenta gratuita"
      ctaHref="/register"
      showHotmartDisclaimer
      finalCtaTitle="Construye tu primer proyecto digital"
      finalCtaLabel="Crear mi cuenta gratuita"
    >
      {/* SECCIÓN 1: HERO OSCURO */}
      <section className="bg-[#0E0E10] pb-16 pt-10 sm:pb-20 sm:pt-14 lg:pb-24 lg:pt-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Columna izquierda: propuesta y CTA único */}
            <div className="lg:col-span-5">
              <h1 className="text-balance text-4xl font-extrabold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-[3.15rem]">
                ¿Quieres <span className="text-[#FF5A1F]">empezar</span> en{' '}
                <span className="text-[#FF5A1F]">Hotmart</span> y no sabes cómo?
              </h1>

              <p className="mt-5 max-w-md text-base leading-relaxed text-neutral-200 sm:text-lg">
                Prepara tu proyecto digital, tu estrategia y tus primeras herramientas de promoción
                con Aprende.Marketing.
              </p>

              <div className="mt-7">
                <Link
                  to={registerHref}
                  className="inline-flex min-h-[50px] items-center justify-center whitespace-nowrap rounded-xl bg-[#FF5A1F] px-7 py-3.5 text-base font-bold text-white shadow-[0_8px_24px_rgba(255,90,31,0.28)] transition-colors duration-150 hover:bg-[#E04E18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E0E10]"
                >
                  Crear mi cuenta gratuita
                </Link>
                <p className="mt-3 text-sm text-neutral-400">Empieza con el plan gratuito.</p>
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
                    {/* Fondo fotográfico cálido de escritorio */}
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

                    {/* Velo suave para contraste de los dispositivos */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/20 to-black/25"
                    />

                    {/* Composición nítida en español: Portátil + Teléfono (Producto / Estrategia / Página) */}
                    <div className="absolute inset-0 flex items-center justify-center p-4 sm:p-7">
                      <div className="flex w-full max-w-[540px] items-end justify-center gap-3 sm:gap-4">
                        {/* Portátil */}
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

                        {/* Teléfono acompañante */}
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
                      className="absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-black/70 text-white shadow-2xl backdrop-blur-sm transition-all duration-150 group-hover:scale-105 group-hover:border-[#FF5A1F] group-hover:bg-[#FF5A1F] sm:h-[68px] sm:w-[68px]"
                    >
                      <Play className="ml-0.5 h-6 w-6 fill-current sm:h-7 sm:w-7" />
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECCIÓN 2: DE LA IDEA A TU PRIMER PROYECTO */}
      <section className="bg-white py-16 text-neutral-950 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-balance text-center text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
            De la idea a tu primer proyecto
          </h2>

          <div className="mt-10 flex flex-col items-stretch justify-between gap-4 lg:flex-row lg:items-center lg:gap-3">
            {PROCESS_STEPS.map((step, index) => {
              const Icon = step.icon;
              return (
                <React.Fragment key={step.id}>
                  <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-neutral-200 bg-white px-5 py-7 text-center shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                    <Icon
                      className="h-9 w-9 text-[#FF5A1F]"
                      strokeWidth={1.65}
                      aria-hidden="true"
                    />
                    <h3 className="mt-4 text-balance text-lg font-bold leading-snug text-neutral-950">
                      {step.title}
                    </h3>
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
      <section className="bg-white pb-16 pt-2 text-neutral-950 sm:pb-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-balance text-center text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
            Explora productos digitales preparados
          </h2>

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
                  className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent"
                />

                <span className="absolute bottom-3 left-3 rounded-lg bg-white px-3.5 py-1.5 text-sm font-bold text-neutral-950 shadow-sm transition-colors duration-150 group-hover:bg-[#FF5A1F] group-hover:text-white">
                  {product.title}
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* SECCIÓN 4: TU REGISTRO GRATUITO INCLUYE */}
      <section className="bg-[#F4F5F7] py-16 text-neutral-950 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-balance text-center text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
            Tu registro gratuito incluye
          </h2>

          <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {FREE_PLAN_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
                >
                  <Icon
                    className="h-8 w-8 text-[#FF5A1F]"
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                  <h3 className="mt-4 text-lg font-extrabold leading-snug text-neutral-950">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-neutral-600">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECCIÓN 5: RESUELVE TUS DUDAS */}
      <section className="bg-white py-16 text-neutral-950 sm:py-20">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <h2 className="text-balance text-center text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl">
            Resuelve tus dudas
          </h2>

          <div className="mt-10 divide-y divide-neutral-200 border-y border-neutral-200">
            {FAQ_ITEMS.map((faq) => {
              const isOpen = openFaqId === faq.id;
              return (
                <div key={faq.id}>
                  <button
                    type="button"
                    onClick={() => toggleFaq(faq.id)}
                    aria-expanded={isOpen}
                    className="flex w-full cursor-pointer items-center justify-between gap-4 py-5 text-left transition-colors duration-150 hover:bg-neutral-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FF5A1F]"
                  >
                    <div className="flex flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-0">
                      <span className="text-base font-bold text-neutral-950 sm:w-[44%] sm:pr-5">
                        {faq.question}
                      </span>
                      <span className="text-sm text-neutral-600 sm:flex-1 sm:border-l sm:border-neutral-200 sm:pl-5 sm:text-base">
                        {faq.shortAnswer}
                      </span>
                    </div>
                    <ChevronDown
                      className={`h-5 w-5 shrink-0 text-neutral-500 transition-transform duration-150 ${
                        isOpen ? 'rotate-180 text-[#FF5A1F]' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {isOpen && (
                    <div className="pb-5 pr-8 text-sm leading-relaxed text-neutral-600 sm:pl-[calc(44%+1.25rem)]">
                      {faq.detail}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </EmpiezaLayout>
  );
};

export default AfiliadosHotmartPage;
