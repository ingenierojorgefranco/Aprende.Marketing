import React, { useEffect, useState, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  PlayCircle,
  X,
  ExternalLink,
  ShieldCheck,
  MessageCircle,
  HelpCircle,
  Star,
  Check,
} from 'lucide-react';
import { User } from '../types';
import { api } from '../services/api';
import { trackPersonalizedSupportAccess } from '../services/commercialActivityTracker';
import {
  buildDreamhostGenericAffiliateLink,
  DREAMHOST_SOURCES,
} from '../shared/dreamhostAffiliateLink';
import {
  HOSTING_OFFER_FULL_BENEFITS,
  HOSTING_OFFER_HIGHLIGHT_BULLETS,
  HOSTING_OFFER_REVIEWS,
  HOSTING_OFFER_SLIDES,
  OFFER_RATING_SUMMARY,
} from '../config/hostingOfferContent';
import { HostingOfferMediaSlider } from './HostingOfferMediaSlider';
import { HostingOfferCountdownBanner } from './HostingOfferCountdownBanner';
import { HostingOfferReviews } from './HostingOfferReviews';

interface HostingOfferPageProps {
  user: User | null;
}

const GENERIC_DREAMHOST_HOSTING_URL = buildDreamhostGenericAffiliateLink({
  source: DREAMHOST_SOURCES.HOSTING_PAGE,
});

const isSafeDreamhostLink = (candidate: unknown): candidate is string => {
  if (typeof candidate !== 'string' || !candidate.trim() || candidate.includes('@')) return false;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'https:' && parsed.hostname.endsWith('dreamhost.com');
  } catch {
    return false;
  }
};

const SUPPORT_WHATSAPP_NUMBER = '34641941902';

const HOW_TO_BUY_VIDEO_EMBED_URL =
  'https://www.youtube.com/embed/_Tr7My6cYD0?autoplay=1&rel=0&modestbranding=1';

export const HostingOfferPage: React.FC<HostingOfferPageProps> = ({ user }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isHowToBuyOpen, setIsHowToBuyOpen] = useState(false);
  const [personalizedHostingUrl, setPersonalizedHostingUrl] = useState<string | null>(null);

  const firstName = useMemo(() => {
    const raw = user?.name?.trim();
    if (!raw) return '';
    return raw.split(/\s+/)[0];
  }, [user?.name]);

  // Identifica la cuenta únicamente a partir de la sesión autenticada (nunca por parámetros URL)
  const accountEmail = useMemo(() => {
    return user?.email?.trim() || '';
  }, [user?.email]);

  useEffect(() => {
    if (!user?.id) {
      setPersonalizedHostingUrl(null);
      return;
    }

    let cancelled = false;
    api
      .getMyDreamhostHostingLink()
      .then((res) => {
        if (cancelled) return;
        if (isSafeDreamhostLink(res?.affiliateLink)) {
          setPersonalizedHostingUrl(res.affiliateLink);
        } else {
          setPersonalizedHostingUrl(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          // Fallback seguro al enlace genérico si falla la recuperación personalizada
          setPersonalizedHostingUrl(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const hostingUrl = personalizedHostingUrl || GENERIC_DREAMHOST_HOSTING_URL;

  const helpWhatsappUrl = useMemo(() => {
    const userLabel = firstName || 'miembro de Aprende.Marketing';
    const emailPart = accountEmail ? ` (${accountEmail})` : '';
    const text = `Hola, soy ${userLabel}${emailPart}. Estoy viendo el beneficio de DreamHost para obtener mis 12 meses de Plan PRO + sesión 1-a-1 y tengo una duda para completar la compra. ¿Me ayudas?`;
    return `https://wa.me/${SUPPORT_WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
  }, [firstName, accountEmail]);

  const activateWhatsappUrl = useMemo(() => {
    const emailPart = accountEmail || '(escribe aquí tu correo de cuenta)';
    const text = `¡Hola! Ya compré mi plan de hosting en DreamHost con el enlace oficial de Aprende.Marketing. Mi correo de cuenta es: ${emailPart}. Te envío mi comprobante para activar mis 12 meses de Plan PRO y agendar nuestra sesión 1-a-1.`;
    return `https://wa.me/${SUPPORT_WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
  }, [accountEmail]);

  useEffect(() => {
    document.title = 'Oferta Plan PRO + Hosting (~$87 en vez de $297) | Aprende.Marketing';
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    if (user?.id) {
      trackPersonalizedSupportAccess('hosting_offer_page', { isPassiveView: true });
    }
  }, [user?.id]);

  useEffect(() => {
    if (!isHowToBuyOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsHowToBuyOpen(false);
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isHowToBuyOpen]);

  const handleGoToLogin = () => {
    if (typeof window !== 'undefined') {
      const targetPath = location.pathname === '/oferta' ? '/oferta' : '/hosting';
      localStorage.setItem('pre_login_redirect', targetPath);
    }
    navigate('/login');
  };

  const scrollToSection = (sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0B0B] text-white font-sans selection:bg-[#FF5A1F] selection:text-white flex flex-col relative overflow-x-hidden">
      {/* Subtle top corporate glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[860px] h-[380px] bg-[#FF5A1F]/12 rounded-full blur-[160px]"
      />

      {/* Clean Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0B0B0B]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigate(user ? '/dashboard' : '/')}
            className="flex items-center gap-2.5 text-left group cursor-pointer"
          >
            <div className="w-8 h-7 bg-[#FF5A1F] rounded-lg flex items-center justify-center font-black text-white text-xs tracking-tight shadow-md shadow-[#FF5A1F]/25 group-hover:brightness-110 transition">
              AM
            </div>
            <span className="text-base sm:text-lg font-extrabold tracking-tight text-white">
              Aprende<span className="text-[#FF5A1F]">.Marketing</span>
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-300">
            <button
              type="button"
              onClick={() => scrollToSection('comparativa')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              $87 vs $297
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('que-incluye')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Qué incluye
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('resenas')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Reseñas ({OFFER_RATING_SUMMARY.score}★)
            </button>
          </nav>

          {user ? (
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-[#FF5A1F]" />
              <span>Volver al panel</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleGoToLogin}
              className="text-xs sm:text-sm font-semibold text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              Iniciar sesión
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 w-full">
        {/* HERO OFFER GRID — Desktop 2-column split, Mobile product-offer flow */}
        <section className="max-w-6xl mx-auto px-4 sm:px-8 pt-6 sm:pt-10 lg:pt-12 pb-12 sm:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-start">
            {/* Left Column: Video + Replaceable Image Slider + Thumbnails */}
            <div className="lg:col-span-7">
              <HostingOfferMediaSlider slides={HOSTING_OFFER_SLIDES} />
            </div>

            {/* Right Column: Social Proof Rating + Headline + Bullets + Urgency Banner + CTA */}
            <div className="lg:col-span-5 flex flex-col gap-5">
              {/* Verified Rating Row (matching Reference Image 4: stacked avatars + 5 stars + verified count) */}
              <div className="space-y-2.5">
                {firstName && (
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#FF5A1F]">
                    Hola, {firstName} · Beneficio exclusivo para miembros
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => scrollToSection('resenas')}
                  className="inline-flex items-center gap-2.5 text-left group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] rounded-lg"
                >
                  <div className="flex -space-x-2">
                    {OFFER_RATING_SUMMARY.featuredAvatars.map((member) => (
                      <img
                        key={member.name}
                        src={member.avatar}
                        alt={member.name}
                        referrerPolicy="no-referrer"
                        className="w-7 h-7 rounded-full object-cover ring-2 ring-[#0B0B0B]"
                      />
                    ))}
                  </div>

                  <div className="flex items-center gap-0.5" aria-hidden="true">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Star
                        key={i}
                        className="w-4 h-4 text-[#F59E0B] fill-[#F59E0B]"
                      />
                    ))}
                  </div>

                  <span className="text-xs sm:text-sm font-semibold text-zinc-200 group-hover:text-white transition-colors tabular-nums">
                    <strong className="text-white">{OFFER_RATING_SUMMARY.score}</strong>
                    {' · '}
                    <span className="underline underline-offset-4 decoration-white/30 group-hover:decoration-[#FF5A1F]">
                      {OFFER_RATING_SUMMARY.totalReviewsCount} reseñas verificadas
                    </span>
                  </span>
                </button>
              </div>

              {/* Offer Title + Anchor Price */}
              <div className="space-y-2">
                <h1 className="text-2xl sm:text-[2rem] lg:text-[2.1rem] font-black tracking-tight leading-[1.12] text-white text-balance">
                  Activa tu Plan PRO + Hosting por{' '}
                  <span className="text-[#FF5A1F] tabular-nums">~$87</span> en vez de{' '}
                  <span className="text-zinc-500 line-through decoration-zinc-500 tabular-nums">
                    $297
                  </span>
                </h1>
                <p className="text-sm sm:text-[15px] text-zinc-300 leading-relaxed">
                  Un solo pago de ~$87 USD por 2 años de hosting y dominio propio en DreamHost — y
                  recibes 12 meses de Plan PRO + sesión 1-a-1 sin costo adicional.
                </p>
              </div>

              {/* Scannable Checkmark Bullets (matching Reference Image 4) */}
              <ul className="space-y-2.5">
                {HOSTING_OFFER_HIGHLIGHT_BULLETS.map((bullet, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 text-sm sm:text-[15px] text-zinc-100 leading-snug"
                  >
                    <span className="w-5 h-5 rounded-full bg-[#FF5A1F] text-white flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </span>
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>

              {/* Urgency Countdown Banner (matching Reference Image 2 in AM branding) */}
              <HostingOfferCountdownBanner />

              {/* Primary + Secondary Conversion Actions */}
              <div className="space-y-3 pt-1">
                <a
                  href={hostingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => user?.id && trackPersonalizedSupportAccess('hosting_dreamhost_cta')}
                  className="w-full py-4 px-6 rounded-xl bg-[#FF5A1F] hover:bg-[#FF6D2E] active:scale-[0.99] text-white font-extrabold text-base sm:text-[17px] tracking-tight shadow-[0_14px_38px_rgba(255,90,31,0.36)] hover:shadow-[0_18px_46px_rgba(255,90,31,0.5)] transition-all duration-200 flex items-center justify-center gap-2.5 group"
                >
                  <span>Activar Plan PRO + Hosting (~$87)</span>
                  <ArrowRight className="w-5 h-5 transition-transform duration-200 group-hover:translate-x-1 shrink-0" />
                </a>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsHowToBuyOpen(true)}
                    className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold text-zinc-200 hover:text-white border border-white/12 hover:border-white/25 bg-white/[0.03] hover:bg-white/[0.06] transition-colors cursor-pointer"
                  >
                    <PlayCircle className="w-4 h-4 text-[#FF5A1F] shrink-0" />
                    <span>Cómo comprar</span>
                  </button>

                  <a
                    href={helpWhatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => user?.id && trackPersonalizedSupportAccess('hosting_whatsapp_help')}
                    className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold text-emerald-300 hover:text-white border border-emerald-500/35 hover:border-emerald-400 bg-emerald-500/[0.07] hover:bg-emerald-500/15 transition-colors"
                  >
                    <MessageCircle className="w-4 h-4 text-[#25D366] shrink-0" />
                    <span>¿Dudas? Escríbeme</span>
                  </a>
                </div>

                <div className="flex items-center justify-center gap-2 text-xs text-zinc-400 pt-0.5">
                  <ShieldCheck className="w-4 h-4 text-[#00DF8F] shrink-0" />
                  <span>Enlace oficial de la alianza Aprende.Marketing &amp; DreamHost</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Hairline Section Divider */}
        <div className="max-w-4xl mx-auto px-5 sm:px-8">
          <div className="h-px bg-gradient-to-r from-transparent via-white/12 to-transparent" />
        </div>

        {/* BODY CONTENT */}
        <article className="max-w-4xl mx-auto px-5 sm:px-8 py-12 sm:py-16 space-y-14 sm:space-y-16">
          {/* Section 1: $297 vs ~$87 Comparison + Transparency Block */}
          <section id="comparativa" className="scroll-mt-24 space-y-7">
            <div className="space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#FF5A1F]">
                Compara antes de decidir
              </p>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-[1.15] text-white text-balance">
                ¿Por qué pagar $297 al año si puedes activarlo por ~$87?
              </h2>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 tabular-nums">
              <div className="rounded-2xl bg-[#121318] border border-white/[0.08] p-5 sm:p-6">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400 mb-2">
                  Plan PRO directo en Aprende.Marketing
                </p>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl sm:text-4xl font-extrabold text-zinc-400 line-through decoration-zinc-500">
                    $297 USD
                  </span>
                  <span className="text-sm text-zinc-500">/ año</span>
                </div>
                <p className="text-sm text-zinc-400 mt-2">
                  Valor regular $948 USD al año · No incluye hosting ni dominio .com propio
                </p>
              </div>

              <div className="rounded-2xl bg-[#FF5A1F]/[0.08] border border-[#FF5A1F]/45 p-5 sm:p-6 shadow-[0_14px_40px_rgba(255,90,31,0.12)]">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#FF5A1F] mb-2">
                  Oferta especial · Alianza DreamHost
                </p>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl sm:text-4xl font-black text-white">~$87 USD</span>
                  <span className="text-sm font-medium text-zinc-200">pago único · 2 años</span>
                </div>
                <p className="text-sm text-zinc-100 mt-2 font-medium">
                  Solo $3,63/mes + 12 meses Plan PRO 100% Gratis + Sesión 1-a-1
                </p>
              </div>
            </div>

            {/* Transparency Block */}
            <div className="rounded-2xl bg-[#0D1612] border border-emerald-500/30 p-5 sm:p-7 space-y-3">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.16em] text-[#00DF8F]">
                <HelpCircle className="w-4 h-4 shrink-0" />
                <span>Transparencia total: ¿por qué solo ~$87 si el Plan PRO cuesta $297/año?</span>
              </div>
              <p className="text-sm sm:text-base text-zinc-200 leading-relaxed">
                Muy sencillo:{' '}
                <strong className="text-white">DreamHost nos paga una comisión oficial</strong> cada
                vez que un miembro contrata su hosting con nuestro enlace. En lugar de cobrarte $297
                al año a ti, dejamos que ellos nos paguen esa comisión y nosotros te entregamos{' '}
                <strong className="text-white">
                  12 meses de Plan PRO + tu sesión 1-a-1 sin costo adicional
                </strong>
                .
              </p>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Todos ganamos: tú te quedas con tu propio hosting y dominio durante 2 años (y ahorras
                $210 USD), y nosotros podemos acompañarte personalmente para que lances tu proyecto.
              </p>
            </div>
          </section>

          {/* Section 2: Complete Benefits Checklist */}
          <section
            id="que-incluye"
            className="scroll-mt-24 bg-[#121318] border border-white/[0.08] rounded-2xl p-6 sm:p-10"
          >
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#FF5A1F] mb-2.5">
              Todo lo que recibes al activar esta oferta
            </p>
            <h2 className="text-xl sm:text-3xl font-extrabold text-white leading-snug mb-7 text-balance">
              Al activar tu alojamiento web con DreamHost, desbloqueas estos 9 beneficios:
            </h2>

            <ul className="divide-y divide-white/[0.06]">
              {HOSTING_OFFER_FULL_BENEFITS.map((benefit, index) => (
                <li
                  key={index}
                  className="py-3.5 first:pt-0 last:pb-0 flex items-start gap-3.5 text-base sm:text-[1.0625rem] leading-relaxed text-zinc-200"
                >
                  <CheckCircle2 className="w-5 h-5 text-[#FF5A1F] shrink-0 mt-1" />
                  <span>{benefit}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Section 3: Concise Opportunity Narrative */}
          <section className="space-y-5 text-base sm:text-[1.075rem] leading-[1.8] text-zinc-300 tabular-nums">
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-[1.18] text-white text-balance">
              No tendrás que construir tu negocio digital solo
            </h2>
            <p>
              Sabemos que uno de los mayores frenos al empezar en internet es no contar con las
              herramientas, el orden ni la orientación real. Por eso, con nuestra alianza oficial
              con <strong className="text-white font-semibold">DreamHost</strong>, resuelves en un
              solo paso tu web profesional (
              <span className="text-zinc-100 font-medium">www.tunegocio.com</span>) por dos años y
              recibes 12 meses completos del Plan PRO de{' '}
              <strong className="text-white font-semibold">Aprende.Marketing</strong>.
            </p>
            <p>
              Únicamente realizas la inversión inicial en el alojamiento de tu página web
              (aproximadamente <strong className="text-white font-semibold">$87 USD por 2 años</strong>
              , equivalente a <strong className="text-white font-semibold">$3,63 al mes</strong>).
              Antes de confirmar el pago verás el precio definitivo, impuestos aplicables y
              condiciones de renovación directamente en DreamHost.
            </p>
            <p className="text-lg sm:text-xl font-bold text-white leading-relaxed pt-1">
              No necesitas experiencia previa, solo ganas de aprender, compromiso y deseos de
              construir algo propio.
            </p>
          </section>

          {/* Section 4: Facebook-Style Verified Client Reviews (Reference Image 3) */}
          <HostingOfferReviews reviews={HOSTING_OFFER_REVIEWS} />

          {/* Section 5: Closing Conversion Block */}
          <section className="rounded-2xl bg-[#121318] border border-white/10 p-7 sm:p-10 text-center space-y-6">
            <div className="space-y-2.5 max-w-2xl mx-auto">
              <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight text-balance">
                {firstName
                  ? `${firstName}, asegura hoy tu Plan PRO + Hosting por ~$87`
                  : 'Asegura hoy tu Plan PRO + Hosting por ~$87'}
              </h3>
              <p className="text-sm sm:text-base text-zinc-300 leading-relaxed">
                Evita pagar $297 al año: obtén 2 años de hosting y dominio propio en DreamHost + 12
                meses de acceso al Plan PRO de Aprende.Marketing + tu sesión personalizada 1-a-1.
              </p>
            </div>

            <div className="max-w-lg mx-auto">
              <HostingOfferCountdownBanner />
            </div>

            <div className="flex flex-col items-center gap-3.5 max-w-md mx-auto pt-1">
              <a
                href={hostingUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => user?.id && trackPersonalizedSupportAccess('hosting_dreamhost_cta')}
                className="w-full py-4 sm:py-[1.125rem] px-8 rounded-xl bg-[#FF5A1F] hover:bg-[#FF6D2E] active:scale-[0.99] text-white font-extrabold text-base sm:text-lg tracking-tight shadow-[0_14px_38px_rgba(255,90,31,0.35)] hover:shadow-[0_18px_46px_rgba(255,90,31,0.48)] transition-all duration-200 flex items-center justify-center gap-2.5 group"
              >
                <span>Activar Plan PRO + Hosting (~$87)</span>
                <ArrowRight className="w-5 h-5 transition-transform duration-200 group-hover:translate-x-1 shrink-0" />
              </a>

              <div className="flex flex-wrap items-center justify-center gap-2.5 w-full">
                <button
                  type="button"
                  onClick={() => setIsHowToBuyOpen(true)}
                  className="inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-lg text-sm font-semibold text-zinc-300 hover:text-white border border-white/10 hover:border-white/25 bg-white/[0.02] hover:bg-white/[0.05] transition-colors cursor-pointer"
                >
                  <PlayCircle className="w-4 h-4 text-[#FF5A1F]" />
                  <span>Cómo comprar</span>
                </button>

                <a
                  href={helpWhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => user?.id && trackPersonalizedSupportAccess('hosting_whatsapp_help')}
                  className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-sm font-semibold text-emerald-300 hover:text-white border border-emerald-500/35 hover:border-emerald-400 bg-emerald-500/[0.07] hover:bg-emerald-500/15 transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-[#25D366] shrink-0" />
                  <span>¿Dudas? Lo hacemos juntos</span>
                </a>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 text-xs text-zinc-400">
              <ShieldCheck className="w-4 h-4 text-[#FF5A1F] shrink-0" />
              <span>Enlace oficial de la alianza Aprende.Marketing &amp; DreamHost</span>
            </div>
          </section>

          {/* Section 6: Post-Purchase Activation Block */}
          <section className="rounded-2xl bg-gradient-to-br from-[#0c1a14] to-[#111417] border border-emerald-500/35 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#00DF8F]">
                Paso final · Activación inmediata
              </p>
              <h3 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                ¿Ya compraste tu hosting en DreamHost?
              </h3>
              <p className="text-sm sm:text-base text-zinc-300 leading-relaxed">
                Envíame una captura de tu comprobante por WhatsApp para activar hoy mismo tus{' '}
                <strong className="text-white">12 meses de Plan PRO</strong>
                {accountEmail ? (
                  <>
                    {' '}en tu cuenta (
                    <span className="text-emerald-300 font-medium">{accountEmail}</span>)
                  </>
                ) : null}{' '}
                y agendar nuestra sesión personalizada 1-a-1.
              </p>
            </div>

            <a
              href={activateWhatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => user?.id && trackPersonalizedSupportAccess('hosting_whatsapp_activate')}
              className="shrink-0 inline-flex items-center justify-center gap-2.5 py-3.5 px-6 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-sm sm:text-base shadow-lg shadow-emerald-950/50 transition-all active:scale-[0.98]"
            >
              <MessageCircle className="w-5 h-5 shrink-0" />
              <span>Activar mi Plan PRO</span>
            </a>
          </section>
        </article>
      </main>

      {/* Quiet Corporate Footer */}
      <footer className="relative z-10 border-t border-white/[0.06] py-8 px-5 sm:px-8 text-xs text-zinc-500">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-5 bg-[#FF5A1F] rounded flex items-center justify-center font-bold text-white text-[10px]">
              AM
            </div>
            <span className="font-bold text-zinc-400">
              Aprende<span className="text-[#FF5A1F]">.Marketing</span>
            </span>
          </div>

          <p>&copy; {new Date().getFullYear()} Aprende.Marketing. Todos los derechos reservados.</p>

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => navigate('/terminos')}
              className="hover:text-zinc-300 transition-colors cursor-pointer"
            >
              Términos
            </button>
            <button
              type="button"
              onClick={() => navigate('/privacidad')}
              className="hover:text-zinc-300 transition-colors cursor-pointer"
            >
              Privacidad
            </button>
            <button
              type="button"
              onClick={() => navigate('/contacto')}
              className="hover:text-zinc-300 transition-colors cursor-pointer"
            >
              Contacto
            </button>
          </div>
        </div>
      </footer>

      {/* Modal: Cómo comprar */}
      {isHowToBuyOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="how-to-buy-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-sm"
          onClick={() => setIsHowToBuyOpen(false)}
        >
          <div
            className="w-full max-w-3xl bg-[#121318] border border-white/12 rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 px-5 sm:px-6 py-4 border-b border-white/[0.08]">
              <h2
                id="how-to-buy-modal-title"
                className="text-base sm:text-lg font-bold text-white tracking-tight"
              >
                Cómo comprar tu Hosting paso a paso
              </h2>
              <button
                type="button"
                onClick={() => setIsHowToBuyOpen(false)}
                aria-label="Cerrar video"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-black aspect-video w-full">
              <iframe
                src={HOW_TO_BUY_VIDEO_EMBED_URL}
                title="Cómo comprar tu Hosting en DreamHost"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
                className="w-full h-full border-0"
              />
            </div>

            <div className="px-5 sm:px-6 py-4 border-t border-white/[0.08] flex flex-col sm:flex-row items-center justify-between gap-3 bg-[#0E0F13]">
              <p className="text-xs sm:text-sm text-zinc-400 text-center sm:text-left">
                ¿Listo para activar tu Plan PRO + hosting y dominio propio?
              </p>
              <a
                href={hostingUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => user?.id && trackPersonalizedSupportAccess('hosting_dreamhost_cta')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-lg bg-[#FF5A1F] hover:bg-[#FF6D2E] text-white font-bold text-sm transition-colors"
              >
                <span>Activar Plan PRO + Hosting</span>
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
