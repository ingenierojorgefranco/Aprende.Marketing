import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  PlayCircle,
  X,
  ExternalLink,
  MessageCircle,
  HelpCircle,
  Star,
  Check,
  Monitor,
  Clapperboard,
  Layers,
  FileText,
  Target,
  Link2,
  Plus,
  Minus,
} from 'lucide-react';
import { User } from '../types';
import { api } from '../services/api';
import { trackPersonalizedSupportAccess } from '../services/commercialActivityTracker';
import { hasAnalyticsConsent, subscribeConsentChange } from '../services/consentManager';
import {
  hostingAnalytics,
  HostingSectionKey,
  HostingWhatsAppIntent,
  normalizeHostingPagePath,
} from '../services/hostingAnalyticsClient';
import {
  buildDreamhostGenericAffiliateLink,
  DREAMHOST_SOURCES,
} from '../shared/dreamhostAffiliateLink';
import {
  EDITORIAL_CREATOR_IMAGE_URL,
  HOSTING_OFFER_FAQS,
  HOSTING_OFFER_FULL_BENEFITS,
  HOSTING_OFFER_HIGHLIGHT_BULLETS,
  HOSTING_OFFER_REVIEWS,
  HOSTING_OFFER_TOOLS,
  HostingOfferToolItem,
  OFFER_RATING_SUMMARY,
} from '../config/hostingOfferContent';
import { HostingOfferCountdownBanner } from './HostingOfferCountdownBanner';
import { HostingOfferReviews } from './HostingOfferReviews';
import { HostingTrackedYouTubePlayer } from './HostingTrackedYouTubePlayer';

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

const MAIN_VIDEO_ID = 'BLsUomgV88c';
const HOW_TO_BUY_VIDEO_ID = '_Tr7My6cYD0';

const TRACKED_HOSTING_SECTIONS: ReadonlyArray<{ key: HostingSectionKey; order: number }> = [
  { key: 'hero', order: 1 },
  { key: 'pro_tools', order: 2 },
  { key: 'benefits', order: 3 },
  { key: 'comparison', order: 4 },
  { key: 'methodology', order: 5 },
  { key: 'how_it_works', order: 6 },
  { key: 'reviews', order: 7 },
  { key: 'faq', order: 8 },
  { key: 'final_cta', order: 9 },
];

const renderToolIcon = (iconKey: HostingOfferToolItem['iconKey']) => {
  switch (iconKey) {
    case 'web':
      return <Monitor className="w-5 h-5 text-[#FF5A1F] shrink-0" />;
    case 'reels':
      return <Clapperboard className="w-5 h-5 text-[#FF5A1F] shrink-0" />;
    case 'carousels':
      return <Layers className="w-5 h-5 text-[#FF5A1F] shrink-0" />;
    case 'blog':
      return <FileText className="w-5 h-5 text-[#FF5A1F] shrink-0" />;
    case 'strategy':
    default:
      return <Target className="w-5 h-5 text-[#FF5A1F] shrink-0" />;
  }
};

export const HostingOfferPage: React.FC<HostingOfferPageProps> = ({ user }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isHowToBuyOpen, setIsHowToBuyOpen] = useState(false);
  const [personalizedHostingUrl, setPersonalizedHostingUrl] = useState<string | null>(null);
  const [linkResolutionReady, setLinkResolutionReady] = useState<boolean>(() => !user?.id);
  const [openFaqId, setOpenFaqId] = useState<string | null>(HOSTING_OFFER_FAQS[0]?.id || null);
  const [analyticsConsentGranted, setAnalyticsConsentGranted] = useState<boolean>(() =>
    hasAnalyticsConsent()
  );

  const sectionRefs = useRef<Partial<Record<HostingSectionKey, HTMLElement | null>>>({});
  const setSectionRef = useCallback(
    (sectionKey: HostingSectionKey) => (el: HTMLElement | null) => {
      sectionRefs.current[sectionKey] = el;
    },
    []
  );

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
    setAnalyticsConsentGranted(hasAnalyticsConsent());
    const unsubscribe = subscribeConsentChange((prefs) => {
      setAnalyticsConsentGranted(prefs.status === 'granted' && prefs.analytics === true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!user?.id) {
      setPersonalizedHostingUrl(null);
      setLinkResolutionReady(true);
      return;
    }

    let cancelled = false;
    setLinkResolutionReady(false);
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
      })
      .finally(() => {
        if (!cancelled) {
          setLinkResolutionReady(true);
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
    document.title = 'Activa tu Plan PRO por solo $87 USD | Aprende.Marketing';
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

  // Inicializa la sesión comercial propia solo con consentimiento de analítica
  useEffect(() => {
    if (!analyticsConsentGranted || !linkResolutionReady) return;

    const explicitEntrySource =
      location.state && typeof location.state === 'object' && 'entrySource' in location.state
        ? String((location.state as { entrySource?: string }).entrySource || '')
        : null;

    hostingAnalytics.initVisit({
      pagePath: normalizeHostingPagePath(location.pathname),
      hasPersonalizedLink: Boolean(personalizedHostingUrl),
      countdownActive: true,
      explicitEntrySource,
      authenticatedUserId: user?.id ?? null,
    });

    if (user?.id) {
      void hostingAnalytics.stitchSessionIfNeeded(user.id);
    }
  }, [
    analyticsConsentGranted,
    linkResolutionReady,
    location.pathname,
    location.state,
    personalizedHostingUrl,
    user?.id,
  ]);

  // Seguimiento de secciones mediante IntersectionObserver sin duplicados por sesión
  // Espera linkResolutionReady para que initVisit cree primero la sesión con identidad autenticada y entrySource exacto.
  useEffect(() => {
    if (!analyticsConsentGranted || !linkResolutionReady || typeof IntersectionObserver === 'undefined') return;

    const orderByKey = new Map<HostingSectionKey, number>(
      TRACKED_HOSTING_SECTIONS.map((item) => [item.key, item.order])
    );

    const observer = new IntersectionObserver(
      (entries) => {
        const viewportH = typeof window !== 'undefined' ? window.innerHeight || 720 : 720;
        const minVisiblePx = Math.min(180, viewportH * 0.3);

        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const isMeaningfullyVisible =
            entry.intersectionRatio >= 0.2 || entry.intersectionRect.height >= minVisiblePx;
          if (!isMeaningfullyVisible) continue;

          const sectionKey = entry.target.getAttribute('data-analytics-section') as
            | HostingSectionKey
            | null;
          if (!sectionKey) continue;

          const sectionOrder = orderByKey.get(sectionKey);
          if (sectionOrder) {
            hostingAnalytics.trackSectionView(sectionKey, sectionOrder);
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: [0, 0.05, 0.1, 0.2, 0.35] }
    );

    for (const { key } of TRACKED_HOSTING_SECTIONS) {
      const el = sectionRefs.current[key];
      if (el) {
        observer.observe(el);
      }
    }

    return () => {
      observer.disconnect();
    };
  }, [analyticsConsentGranted, linkResolutionReady]);

  // Envío seguro de eventos pendientes al ocultar pestaña o salir de la página
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void hostingAnalytics.flush({ urgent: true, isUnload: true });
      }
    };

    const handlePageHide = () => {
      void hostingAnalytics.flush({ urgent: true, isUnload: true });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      void hostingAnalytics.flush({ urgent: true });
    };
  }, []);

  const handleGoToLogin = () => {
    hostingAnalytics.trackCtaClick({
      elementKey: 'cta_top_nav_login',
      ctaType: 'internal',
      placement: 'top_nav',
      linkMode: 'internal',
    });
    if (typeof window !== 'undefined') {
      const targetPath = location.pathname === '/oferta' ? '/oferta' : '/hosting';
      localStorage.setItem('pre_login_redirect', targetPath);
    }
    navigate('/login');
  };

  const scrollToSection = (sectionId: string, placement: 'top_nav' | 'hero' | 'footer' = 'top_nav') => {
    const normalizedId = sectionId.replace(/[^a-z0-9_]+/gi, '_').toLowerCase();
    hostingAnalytics.trackCtaClick({
      elementKey: `cta_${placement}_${normalizedId}`,
      ctaType: 'anchor',
      placement,
      linkMode: 'internal',
    });
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleDreamhostOutboundClick = (
    placement: 'top_nav' | 'hero' | 'comparison' | 'final_cta' | 'how_to_buy_modal'
  ) => {
    if (user?.id) {
      trackPersonalizedSupportAccess('hosting_dreamhost_cta');
    }
    hostingAnalytics.trackOutboundClick({
      elementKey: `outbound_${placement}`,
      placement,
      destinationUrl: hostingUrl,
      linkMode: personalizedHostingUrl ? 'personalized' : 'generic',
      targetBlank: true,
    });
  };

  const handleOpenHowToBuyModal = (placement: 'hero' | 'how_it_works' | 'final_cta') => {
    hostingAnalytics.trackCtaClick({
      elementKey: `cta_${placement}_how_to_buy`,
      ctaType: 'modal',
      placement,
      linkMode: 'internal',
    });
    setIsHowToBuyOpen(true);
  };

  const handleWhatsAppClick = (
    placement: 'hero' | 'how_it_works' | 'final_cta',
    intent: HostingWhatsAppIntent
  ) => {
    if (user?.id) {
      trackPersonalizedSupportAccess(
        intent === 'activation' ? 'hosting_whatsapp_activate' : 'hosting_whatsapp_help'
      );
    }
    hostingAnalytics.trackWhatsAppClick({
      elementKey: `whatsapp_${placement}_${intent}`,
      intent,
      placement,
    });
  };

  const handleToggleFaq = (faqId: string, faqIndex: number) => {
    const willOpen = openFaqId !== faqId;
    if (willOpen) {
      hostingAnalytics.trackFaqOpen(faqId, faqIndex);
    }
    setOpenFaqId(willOpen ? faqId : null);
  };

  return (
    <div className="min-h-screen bg-[#0B0B0C] text-white font-sans selection:bg-[#FF5A1F] selection:text-white flex flex-col overflow-x-hidden">
      {/* ================================================================= */}
      {/* TOP NAVIGATION BAR                                                */}
      {/* ================================================================= */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0A0A0B]/92 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => {
              hostingAnalytics.trackCtaClick({
                elementKey: 'cta_top_nav_brand',
                ctaType: 'internal',
                placement: 'top_nav',
                linkMode: 'internal',
              });
              navigate(user ? '/dashboard' : '/');
            }}
            className="flex items-center gap-2.5 text-left group cursor-pointer shrink-0"
          >
            <div className="w-10 h-8 bg-[#FF5A1F] rounded-lg flex items-center justify-center font-black text-white text-sm tracking-tight shadow-md shadow-[#FF5A1F]/25 group-hover:brightness-110 transition">
              AM
            </div>
            <span className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
              Aprende<span className="text-[#FF5A1F]">.Marketing</span>
            </span>
          </button>

          <nav className="hidden lg:flex items-center gap-7 text-base font-medium text-zinc-200">
            <button
              type="button"
              onClick={() => scrollToSection('que-es', 'top_nav')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Qué es
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('que-incluye', 'top_nav')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Qué incluye
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('como-funciona', 'top_nav')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Cómo funciona
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('resenas', 'top_nav')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Opiniones
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('preguntas', 'top_nav')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Preguntas
            </button>
          </nav>

          <div className="flex items-center gap-3 sm:gap-4 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => {
                  hostingAnalytics.trackCtaClick({
                    elementKey: 'cta_top_nav_dashboard',
                    ctaType: 'internal',
                    placement: 'top_nav',
                    linkMode: 'internal',
                  });
                  navigate('/dashboard');
                }}
                className="inline-flex items-center gap-1.5 text-sm sm:text-base font-semibold text-zinc-200 hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-[#FF5A1F]" />
                <span className="hidden sm:inline">Volver al panel</span>
                <span className="sm:hidden">Panel</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleGoToLogin}
                className="text-sm sm:text-base font-semibold text-zinc-200 hover:text-white transition-colors cursor-pointer"
              >
                Iniciar sesión
              </button>
            )}

            <a
              href={hostingUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handleDreamhostOutboundClick('top_nav')}
              className="inline-flex items-center justify-center px-4 sm:px-5 py-2.5 rounded-xl bg-[#FF5A1F] hover:bg-[#FF6D2E] text-white font-bold text-sm sm:text-base tracking-tight shadow-md shadow-[#FF5A1F]/25 transition-colors whitespace-nowrap"
            >
              Activar mi Plan PRO
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full">
        {/* ================================================================= */}
        {/* BAND 1: DARK ATMOSPHERIC HERO                                     */}
        {/* ================================================================= */}
        <section
          ref={setSectionRef('hero')}
          data-analytics-section="hero"
          className="relative bg-[#0B0B0C] overflow-hidden"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -left-24 w-[620px] h-[520px] bg-amber-600/12 rounded-full blur-[140px]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-10 right-0 w-[560px] h-[420px] bg-[#FF5A1F]/12 rounded-full blur-[150px]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/60 to-transparent"
          />

          <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 pt-8 sm:pt-12 lg:pt-14 pb-16 lg:pb-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start lg:items-center">
              {/* Left Column: Reviews Strip + Offer Headline + Price Anchoring + Bullets + CTAs */}
              <div className="lg:col-span-5 flex flex-col gap-5">
                {/* Verified Rating Summary */}
                <button
                  type="button"
                  onClick={() => scrollToSection('resenas', 'hero')}
                  className="inline-flex items-center gap-3 text-left group cursor-pointer w-fit focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] rounded-lg"
                >
                  <div className="flex -space-x-2">
                    {OFFER_RATING_SUMMARY.featuredAvatars.map((member) => (
                      <img
                        key={member.name}
                        src={member.avatar}
                        alt={member.name}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-full object-cover ring-2 ring-[#0B0B0C]"
                      />
                    ))}
                  </div>

                  <div className="flex items-center gap-0.5" aria-hidden="true">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Star key={i} className="w-4 h-4 sm:w-5 sm:h-5 text-[#F59E0B] fill-[#F59E0B]" />
                    ))}
                  </div>

                  <span className="text-base font-semibold text-zinc-200 group-hover:text-white transition-colors tabular-nums">
                    <strong className="text-white">{OFFER_RATING_SUMMARY.score}</strong>
                    {' · '}
                    <span className="underline underline-offset-4 decoration-white/30 group-hover:decoration-[#FF5A1F]">
                      {OFFER_RATING_SUMMARY.totalReviewsCount} reseñas verificadas
                    </span>
                  </span>
                </button>

                <div className="space-y-3.5">
                  <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#FF5A1F]">
                    {firstName ? `Hola, ${firstName} · Oferta especial` : 'Oferta especial'}
                  </p>

                  <h1 className="text-4xl sm:text-5xl lg:text-[3.1rem] font-black tracking-tight leading-[1.08] text-white text-balance">
                    Activa tu Plan PRO por solo{' '}
                    <span className="text-[#FF5A1F] tabular-nums whitespace-nowrap">$87 USD</span>
                  </h1>

                  <p className="text-lg sm:text-xl text-zinc-200 leading-relaxed">
                    12 meses gratis de Aprende.Marketing PRO al contratar tu Alojamiento Web con
                    DreamHost.
                  </p>
                </div>

                {/* Price Anchoring Row: $297 USD strikethrough + AHORRA $210 USD */}
                <div className="flex flex-wrap items-center gap-3.5 tabular-nums">
                  <span className="text-2xl sm:text-3xl font-bold text-zinc-400 line-through decoration-zinc-500">
                    $297 USD
                  </span>
                  <span className="inline-flex items-center px-4 py-1.5 rounded-lg bg-[#FF5A1F] text-white text-sm sm:text-base font-extrabold uppercase tracking-wide shadow-md shadow-[#FF5A1F]/25 whitespace-nowrap">
                    Ahorra $210 USD
                  </span>
                </div>

                {/* Scannable Checkmark Bullets */}
                <ul className="space-y-3.5">
                  {HOSTING_OFFER_HIGHLIGHT_BULLETS.map((bullet, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-3 text-base sm:text-lg text-zinc-100 leading-snug font-medium"
                    >
                      <span className="w-6 h-6 rounded-full bg-[#FF5A1F] text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </span>
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>

                {/* Primary CTA + Secondary Actions */}
                <div className="space-y-3.5 pt-1">
                  <a
                    href={hostingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => handleDreamhostOutboundClick('hero')}
                    className="w-full py-4 sm:py-[1.125rem] px-6 rounded-xl bg-[#FF5A1F] hover:bg-[#FF6D2E] active:scale-[0.99] text-white font-black text-lg sm:text-xl tracking-tight shadow-[0_14px_38px_rgba(255,90,31,0.36)] hover:shadow-[0_18px_46px_rgba(255,90,31,0.5)] transition-all duration-200 flex items-center justify-center gap-2.5 group whitespace-nowrap"
                  >
                    <span>Activar mi Plan PRO</span>
                    <ArrowRight className="w-5 h-5 transition-transform duration-200 group-hover:translate-x-1 shrink-0" />
                  </a>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => handleOpenHowToBuyModal('hero')}
                      className="inline-flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl text-base font-bold text-zinc-100 hover:text-white border border-white/15 hover:border-white/30 bg-white/[0.04] hover:bg-white/[0.08] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <PlayCircle className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                      <span>Cómo comprar</span>
                    </button>

                    <a
                      href={helpWhatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => handleWhatsAppClick('hero', 'doubts')}
                      className="inline-flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl text-base font-bold text-emerald-300 hover:text-white border border-emerald-500/40 hover:border-emerald-400 bg-emerald-500/[0.08] hover:bg-emerald-500/15 transition-colors whitespace-nowrap"
                    >
                      <MessageCircle className="w-5 h-5 text-[#25D366] shrink-0" />
                      <span>¿Dudas? Escríbeme</span>
                    </a>
                  </div>
                </div>
              </div>

              {/* Right Column (wider): Countdown Banner on top + Main Video */}
              <div className="lg:col-span-7 space-y-5">
                <HostingOfferCountdownBanner />

                <div className="w-full rounded-2xl overflow-hidden bg-[#121318] border border-white/12 shadow-[0_24px_75px_rgba(0,0,0,0.68)] aspect-video">
                  <HostingTrackedYouTubePlayer
                    videoId={MAIN_VIDEO_ID}
                    placement="hero_main_video"
                    title="¡Hagamos realidad tu negocio digital! - Aprende.Marketing"
                    autoplay={false}
                    trackingEnabled={analyticsConsentGranted}
                    className="w-full h-full border-0"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* BAND 2: WARM CREAM LIGHT BAND — CREA, COMUNICA Y VENDE + 9 ITEMS  */}
        {/* ================================================================= */}
        <section
          id="que-es"
          className="scroll-mt-16 bg-[#FBF7F2] text-[#171615] py-16 sm:py-24 border-y border-[#E9E0D5]"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-8 space-y-14 sm:space-y-16">
            {/* Full-width Intro Block on top + Full-width 5 Editorial Tool Cards underneath */}
            <div
              ref={setSectionRef('pro_tools')}
              data-analytics-section="pro_tools"
              className="space-y-10"
            >
              <div className="w-full space-y-4">
                <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#FF5A1F]">
                  Crea, comunica y vende
                </p>
                <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight leading-[1.1] text-[#141414]">
                  Todo lo que necesitas para tu negocio digital
                </h2>
                <p className="text-lg sm:text-xl text-[#4A453F] leading-relaxed max-w-4xl">
                  Aprende.Marketing PRO te da las herramientas y procesos para crear tu presencia
                  online, producir contenido constante y aplicar una estrategia clara.
                </p>
              </div>

              <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-6">
                {HOSTING_OFFER_TOOLS.map((tool) => (
                  <div key={tool.id} className="group flex flex-col">
                    <div className="aspect-[4/3] w-full rounded-2xl overflow-hidden bg-[#EDE4D8] border border-[#E5DACB] shadow-sm mb-4">
                      <img
                        src={tool.imageUrl}
                        alt={tool.imageAlt}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                    </div>
                    <div className="flex items-center gap-2 mb-2">
                      {renderToolIcon(tool.iconKey)}
                      <h3 className="text-lg font-extrabold text-[#141414] leading-snug">
                        {tool.title}
                      </h3>
                    </div>
                    <p className="text-base text-[#44403B] leading-relaxed">{tool.description}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Full 9-Benefit Checklist */}
            <div
              id="que-incluye"
              ref={setSectionRef('benefits')}
              data-analytics-section="benefits"
              className="scroll-mt-24 pt-12 border-t border-[#E6DDD1]"
            >
              <div className="rounded-3xl bg-white border border-[#E6DDD1] shadow-[0_12px_36px_rgba(20,16,12,0.05)] p-7 sm:p-11">
                <div className="max-w-4xl mb-8 space-y-2.5">
                  <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#FF5A1F]">
                    Todo lo que incluye este beneficio
                  </p>
                  <h3 className="text-2xl sm:text-3xl lg:text-4xl font-black text-[#141414] tracking-tight leading-snug text-balance">
                    Al activar tu alojamiento web con DreamHost, desbloqueas estos 9 beneficios:
                  </h3>
                </div>

                <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-5">
                  {HOSTING_OFFER_FULL_BENEFITS.map((benefit, index) => (
                    <li
                      key={index}
                      className="flex items-start gap-3.5 text-lg sm:text-[1.15rem] leading-relaxed text-[#24211E] font-medium"
                    >
                      <CheckCircle2 className="w-6 h-6 text-[#FF5A1F] shrink-0 mt-1" />
                      <span>{benefit}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* BAND 3: DARK COMPARISON BAND — COMPARA Y ELIGE + TRANSPARENCIA    */}
        {/* ================================================================= */}
        <section
          id="comparativa"
          ref={setSectionRef('comparison')}
          data-analytics-section="comparison"
          className="scroll-mt-16 bg-[#0C0C0E] text-white py-16 sm:py-24"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-8 space-y-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 items-stretch">
              {/* Left Intro Column */}
              <div className="lg:col-span-4 flex flex-col justify-center space-y-4">
                <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#FF5A1F]">
                  Compara y elige
                </p>
                <h2 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-black tracking-tight leading-[1.1] text-white text-balance">
                  ¿Por qué activar el Plan PRO con esta promoción?
                </h2>
                <p className="text-lg sm:text-xl text-zinc-300 leading-relaxed">
                  Obtienes 12 meses de nuestro plan más completo por un precio preferencial, al
                  contratar tu propio alojamiento y dominio con DreamHost.
                </p>
              </div>

              {/* Middle Card: Regular Price $297 USD */}
              <div className="lg:col-span-4 rounded-2xl bg-[#141417] border border-white/10 p-7 sm:p-8 flex flex-col justify-between tabular-nums">
                <div>
                  <p className="text-lg font-bold text-zinc-200">Plan PRO (precio regular)</p>
                  <div className="mt-3 flex items-baseline gap-2">
                    <span className="text-4xl sm:text-5xl font-black text-white">$297 USD</span>
                    <span className="text-base sm:text-lg text-zinc-400">/ año</span>
                  </div>
                  <p className="text-base text-zinc-400 mt-2.5">
                    Valor regular $948 USD al año · Sin hosting ni dominio propio
                  </p>

                  <div className="h-px bg-white/[0.08] my-6" />

                  <ul className="space-y-4 text-base sm:text-lg text-zinc-200">
                    <li className="flex items-start gap-3">
                      <Check className="w-5 h-5 text-zinc-400 shrink-0 mt-1" />
                      <span>Acceso por 12 meses al Plan PRO</span>
                    </li>
                    <li className="flex items-start gap-3">
                      <Check className="w-5 h-5 text-zinc-400 shrink-0 mt-1" />
                      <span>Herramientas y plantillas completas</span>
                    </li>
                    <li className="flex items-start gap-3">
                      <Check className="w-5 h-5 text-zinc-400 shrink-0 mt-1" />
                      <span>Procesos paso a paso en la plataforma</span>
                    </li>
                    <li className="flex items-start gap-3">
                      <Check className="w-5 h-5 text-zinc-400 shrink-0 mt-1" />
                      <span>Soporte en la comunidad</span>
                    </li>
                  </ul>
                </div>
              </div>

              {/* Right Card: Highlighted Promo $87 USD */}
              <div className="lg:col-span-4 rounded-2xl bg-gradient-to-b from-[#1E1410] to-[#131112] border border-[#FF5A1F]/70 p-7 sm:p-8 flex flex-col justify-between shadow-[0_20px_50px_rgba(255,90,31,0.14)] tabular-nums">
                <div>
                  <p className="text-lg font-bold text-[#FF7A45]">
                    Plan PRO + Hosting <span className="text-zinc-200 font-medium">(promoción)</span>
                  </p>
                  <div className="mt-3 flex items-baseline gap-2 flex-wrap">
                    <span className="text-4xl sm:text-5xl font-black text-white">$87 USD</span>
                    <span className="text-base sm:text-lg text-zinc-300">pago único · 2 años</span>
                  </div>
                  <div className="mt-3.5">
                    <span className="inline-flex items-center px-4 py-1.5 rounded-lg bg-[#FF5A1F] text-white text-sm font-extrabold uppercase tracking-wide">
                      Ahorra $210 USD
                    </span>
                  </div>

                  <div className="h-px bg-white/10 my-6" />

                  <ul className="space-y-4 text-base sm:text-lg text-zinc-100">
                    <li className="flex items-start gap-3">
                      <span className="w-5 h-5 rounded-full bg-[#FF5A1F] text-white flex items-center justify-center shrink-0 mt-1">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </span>
                      <span>12 meses de Plan PRO 100% gratis</span>
                    </li>
                    <li className="flex items-start gap-3">
                      <span className="w-5 h-5 rounded-full bg-[#FF5A1F] text-white flex items-center justify-center shrink-0 mt-1">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </span>
                      <span>2 años de alojamiento web DreamHost ($3,63/mes)</span>
                    </li>
                    <li className="flex items-start gap-3">
                      <span className="w-5 h-5 rounded-full bg-[#FF5A1F] text-white flex items-center justify-center shrink-0 mt-1">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </span>
                      <span>Tu dominio propio (www.tunegocio.com)</span>
                    </li>
                    <li className="flex items-start gap-3">
                      <span className="w-5 h-5 rounded-full bg-[#FF5A1F] text-white flex items-center justify-center shrink-0 mt-1">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </span>
                      <span>Sesión personalizada 1-a-1 incluida sin costo extra</span>
                    </li>
                  </ul>
                </div>

                <a
                  href={hostingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => handleDreamhostOutboundClick('comparison')}
                  className="mt-7 w-full py-4 px-5 rounded-xl bg-[#FF5A1F] hover:bg-[#FF6D2E] text-white font-black text-lg tracking-tight flex items-center justify-center gap-2 transition-colors"
                >
                  <span>Activar esta promoción</span>
                  <ArrowRight className="w-5 h-5" />
                </a>
              </div>
            </div>

            {/* Transparency Block */}
            <div className="rounded-2xl bg-[#0D1713] border border-emerald-500/30 p-6 sm:p-9 space-y-3.5">
              <div className="flex items-center gap-2.5 text-sm sm:text-base font-extrabold uppercase tracking-[0.14em] text-[#00DF8F]">
                <HelpCircle className="w-5 h-5 shrink-0" />
                <span>Transparencia total: ¿por qué solo $87 si el Plan PRO cuesta $297/año?</span>
              </div>
              <p className="text-lg sm:text-xl text-zinc-100 leading-relaxed">
                Muy sencillo:{' '}
                <strong className="text-white">DreamHost nos paga una comisión oficial</strong> cada
                vez que un miembro contrata su hosting con nuestro enlace. En lugar de cobrarte $297
                al año a ti, dejamos que ellos nos paguen esa comisión y nosotros te entregamos{' '}
                <strong className="text-white">
                  12 meses de Plan PRO + tu sesión 1-a-1 sin costo adicional
                </strong>
                .
              </p>
              <p className="text-base sm:text-lg text-zinc-300 leading-relaxed">
                Todos ganamos: tú te quedas con tu propio hosting y dominio durante 2 años (ahorrando
                $210 USD), y nosotros podemos acompañarte personalmente para que lances tu proyecto.
              </p>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* BAND 4: EDITORIAL DARK SPLIT BAND — METODOLOGÍA Y ACOMPAÑAMIENTO  */}
        {/* ================================================================= */}
        <section
          ref={setSectionRef('methodology')}
          data-analytics-section="methodology"
          className="relative bg-[#09090B] border-y border-white/[0.06] overflow-hidden"
        >
          <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 items-center">
            <div className="lg:col-span-6 relative h-[320px] sm:h-[420px] lg:h-[560px] w-full overflow-hidden">
              <img
                src={EDITORIAL_CREATOR_IMAGE_URL}
                alt="Emprendedor digital construyendo su negocio con Aprende.Marketing"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover object-center"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#09090B] via-transparent to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-[#09090B]/35 lg:to-[#09090B]"
              />
            </div>

            <div className="lg:col-span-6 px-4 sm:px-8 lg:px-12 py-12 lg:py-16 space-y-5">
              <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#FF5A1F]">
                Una estrategia real para tu proyecto
              </p>
              <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight leading-[1.1] text-white text-balance">
                Construye tu negocio digital con una metodología clara
              </h2>
              <p className="text-lg sm:text-xl text-zinc-200 leading-relaxed">
                Sabemos que uno de los mayores obstáculos al empezar es no contar con las
                herramientas ni la orientación necesaria. Aquí aprendes a crear, comunicar y hacer
                crecer tu proyecto con tu propia web (
                <span className="text-white font-semibold">www.tunegocio.com</span>), sin tener que
                hacerlo solo.
              </p>
              <p className="text-lg sm:text-xl text-zinc-300 leading-relaxed">
                No necesitas experiencia previa, solo ganas de aprender, compromiso y deseos de
                construir algo propio. La sesión personalizada está incluida sin costo adicional
                para que pongamos en marcha tu proyecto paso a paso.
              </p>

              <ul className="space-y-3.5 pt-2">
                {[
                  'Aplica una estrategia clara y probada desde el día uno.',
                  'Crea tus activos digitales: web, reels, carruseles y blog.',
                  'Convierte tu proyecto en un sistema real de ventas online.',
                ].map((item, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-3 text-lg sm:text-xl font-semibold text-zinc-100"
                  >
                    <span className="w-6 h-6 rounded-full bg-[#FF5A1F] text-white flex items-center justify-center shrink-0 mt-1">
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* BAND 5: WARM CREAM LIGHT BAND — ACTIVACIÓN EN 3 PASOS + WHATSAPP  */}
        {/* ================================================================= */}
        <section
          id="como-funciona"
          ref={setSectionRef('how_it_works')}
          data-analytics-section="how_it_works"
          className="scroll-mt-16 bg-[#FBF7F2] text-[#171615] py-16 sm:py-24 border-b border-[#E9E0D5]"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-8 space-y-14">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
              <div className="lg:col-span-3 space-y-3">
                <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#FF5A1F]">
                  Activación en 3 pasos
                </p>
                <h2 className="text-3xl sm:text-4xl font-black tracking-tight leading-[1.1] text-[#141414]">
                  ¿Cómo funciona?
                </h2>
                <p className="text-lg text-[#4A453F] leading-relaxed">
                  Activa tu Plan PRO en pocos minutos y empieza a trabajar en tu proyecto hoy mismo.
                </p>
              </div>

              <div className="lg:col-span-9 grid grid-cols-1 md:grid-cols-3 gap-7 relative">
                {/* Step 1 */}
                <div className="relative flex flex-col">
                  <div className="flex items-center justify-between mb-4">
                    <div className="w-14 h-14 rounded-2xl bg-[#FFF0E8] border border-[#FFD6C2] text-[#FF5A1F] flex items-center justify-center">
                      <Monitor className="w-7 h-7" />
                    </div>
                    <ArrowRight className="hidden md:block w-6 h-6 text-[#FF5A1F]/70" />
                  </div>
                  <h3 className="text-xl font-extrabold text-[#141414] mb-2">
                    1. Contrata el alojamiento
                  </h3>
                  <p className="text-base sm:text-lg text-[#44403B] leading-relaxed">
                    Adquiere tu plan de alojamiento por 2 años con DreamHost usando el botón oficial
                    de esta página.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleOpenHowToBuyModal('how_it_works')}
                    className="mt-3.5 inline-flex items-center gap-2 text-base font-bold text-[#FF5A1F] hover:underline w-fit cursor-pointer"
                  >
                    <PlayCircle className="w-5 h-5" />
                    <span>Ver video: Cómo comprar paso a paso</span>
                  </button>
                </div>

                {/* Step 2 */}
                <div className="relative flex flex-col">
                  <div className="flex items-center justify-between mb-4">
                    <div className="w-14 h-14 rounded-2xl bg-[#FFF0E8] border border-[#FFD6C2] text-[#FF5A1F] flex items-center justify-center">
                      <Link2 className="w-7 h-7" />
                    </div>
                    <ArrowRight className="hidden md:block w-6 h-6 text-[#FF5A1F]/70" />
                  </div>
                  <h3 className="text-xl font-extrabold text-[#141414] mb-2">
                    2. Activa tu acceso
                  </h3>
                  <p className="text-base sm:text-lg text-[#44403B] leading-relaxed">
                    Envíanos tu comprobante por WhatsApp y activamos tus 12 meses de Plan PRO junto
                    a tu sesión 1-a-1.
                  </p>
                </div>

                {/* Step 3 */}
                <div className="relative flex flex-col">
                  <div className="flex items-center justify-between mb-4">
                    <div className="w-14 h-14 rounded-2xl bg-[#FFF0E8] border border-[#FFD6C2] text-[#FF5A1F] flex items-center justify-center">
                      <PlayCircle className="w-7 h-7" />
                    </div>
                  </div>
                  <h3 className="text-xl font-extrabold text-[#141414] mb-2">
                    3. Crea tus activos
                  </h3>
                  <p className="text-base sm:text-lg text-[#44403B] leading-relaxed">
                    Construye tu página web, reels, carruseles y artículos de blog, y aplica tu
                    estrategia con acompañamiento.
                  </p>
                </div>
              </div>
            </div>

            {/* Post-Purchase Immediate WhatsApp Activation Card */}
            <div className="rounded-3xl bg-[#0D1A14] text-white border border-emerald-500/35 p-7 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6 shadow-xl">
              <div className="space-y-3 max-w-2xl">
                <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#00DF8F]">
                  Paso final · Activación inmediata
                </p>
                <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
                  ¿Ya compraste tu hosting en DreamHost?
                </h3>
                <p className="text-lg sm:text-xl text-zinc-200 leading-relaxed">
                  Envíame una captura de tu comprobante por WhatsApp para activar hoy mismo tus{' '}
                  <strong className="text-white">12 meses de Plan PRO</strong>
                  {accountEmail ? (
                    <>
                      {' '}en tu cuenta (
                      <span className="text-emerald-300 font-semibold">{accountEmail}</span>)
                    </>
                  ) : null}{' '}
                  y agendar nuestra sesión personalizada 1-a-1.
                </p>
              </div>

              <a
                href={activateWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleWhatsAppClick('how_it_works', 'activation')}
                className="shrink-0 inline-flex items-center justify-center gap-2.5 py-4 px-8 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-extrabold text-lg shadow-lg shadow-emerald-950/50 transition-all active:scale-[0.98]"
              >
                <MessageCircle className="w-6 h-6 shrink-0" />
                <span>Activar mi Plan PRO</span>
              </a>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* BAND 6: DARK REVIEWS BAND — OPINIONES DE LA COMUNIDAD (FACEBOOK)  */}
        {/* ================================================================= */}
        <section
          ref={setSectionRef('reviews')}
          data-analytics-section="reviews"
          className="bg-[#0C0C0E] text-white py-16 sm:py-24"
        >
          <div className="max-w-5xl mx-auto px-4 sm:px-8">
            <HostingOfferReviews reviews={HOSTING_OFFER_REVIEWS} />
          </div>
        </section>

        {/* ================================================================= */}
        {/* BAND 7: WARM CREAM FAQ BAND + DARK-ORANGE CLOSING CTA BANNER      */}
        {/* ================================================================= */}
        <section
          id="preguntas"
          className="scroll-mt-16 bg-[#FBF7F2] text-[#171615] py-16 sm:py-24"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-8 space-y-16">
            <div
              ref={setSectionRef('faq')}
              data-analytics-section="faq"
              className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start"
            >
              <div className="lg:col-span-4 space-y-3.5">
                <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#FF5A1F]">
                  Preguntas frecuentes
                </p>
                <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight leading-[1.1] text-[#141414]">
                  Resuelve tus dudas
                </h2>
                <p className="text-lg sm:text-xl text-[#4A453F] leading-relaxed">
                  Aquí encontrarás respuestas claras a las preguntas más comunes sobre la promoción
                  con DreamHost y el Plan PRO.
                </p>
              </div>

              <div className="lg:col-span-8 divide-y divide-[#E5DCCF] border-y border-[#E5DCCF]">
                {HOSTING_OFFER_FAQS.map((faq, index) => {
                  const isOpen = openFaqId === faq.id;
                  return (
                    <div key={faq.id} className="py-5 sm:py-6">
                      <button
                        type="button"
                        onClick={() => handleToggleFaq(faq.id, index + 1)}
                        aria-expanded={isOpen}
                        className="w-full flex items-center justify-between gap-4 text-left cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] rounded-lg py-1"
                      >
                        <span className="text-lg sm:text-xl font-bold text-[#141414] group-hover:text-[#FF5A1F] transition-colors">
                          {faq.question}
                        </span>
                        <span className="w-9 h-9 rounded-full border border-[#DDD2C3] bg-white text-[#141414] flex items-center justify-center shrink-0">
                          {isOpen ? <Minus className="w-5 h-5" /> : <Plus className="w-5 h-5" />}
                        </span>
                      </button>
                      {isOpen && (
                        <p className="mt-3.5 pr-8 text-base sm:text-lg text-[#403C38] leading-relaxed">
                          {faq.answer}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Closing Dark-to-Orange Gradient CTA Banner */}
            <div
              ref={setSectionRef('final_cta')}
              data-analytics-section="final_cta"
              className="relative overflow-hidden rounded-3xl bg-[#0D0C0C] text-white p-8 sm:p-11 lg:px-12 lg:py-12 shadow-[0_24px_60px_rgba(20,14,10,0.28)] border border-black/15"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -left-20 top-1/2 -translate-y-1/2 w-80 h-80 rounded-full bg-[#FF5A1F]/40 blur-[90px]"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-16 top-1/2 -translate-y-1/2 w-72 h-72 rounded-full bg-[#FF5A1F]/30 blur-[90px]"
              />

              <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
                <div className="space-y-1.5 lg:max-w-sm">
                  <h2 className="text-3xl sm:text-4xl font-black tracking-tight leading-[1.1] text-white">
                    {firstName ? `${firstName}, activa hoy tu Plan PRO` : 'Activa hoy tu Plan PRO'}{' '}
                    <span className="block sm:inline">
                      por solo <span className="text-[#FF5A1F] tabular-nums">$87 USD</span>
                    </span>
                  </h2>
                </div>

                <div className="lg:border-l lg:border-white/15 lg:pl-8 lg:max-w-md space-y-3.5">
                  <p className="text-lg text-zinc-200 leading-relaxed">
                    Contrata el alojamiento con DreamHost, activa tu acceso a Aprende.Marketing PRO
                    durante 12 meses + sesión 1-a-1 y construye tu propio ecosistema digital.
                  </p>
                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    <button
                      type="button"
                      onClick={() => handleOpenHowToBuyModal('final_cta')}
                      className="inline-flex items-center gap-2 text-base font-semibold text-zinc-200 hover:text-white transition-colors cursor-pointer"
                    >
                      <PlayCircle className="w-5 h-5 text-[#FF5A1F]" />
                      <span>Ver cómo comprar</span>
                    </button>
                    <span className="text-zinc-600">·</span>
                    <a
                      href={helpWhatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => handleWhatsAppClick('final_cta', 'doubts')}
                      className="inline-flex items-center gap-2 text-base font-semibold text-emerald-300 hover:text-white transition-colors"
                    >
                      <MessageCircle className="w-5 h-5 text-[#25D366]" />
                      <span>¿Dudas? Lo hacemos juntos</span>
                    </a>
                  </div>
                </div>

                <div className="shrink-0">
                  <a
                    href={hostingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => handleDreamhostOutboundClick('final_cta')}
                    className="w-full lg:w-auto inline-flex items-center justify-center gap-2.5 py-4 sm:py-5 px-8 rounded-xl bg-[#FF5A1F] hover:bg-[#FF6D2E] active:scale-[0.99] text-white font-black text-lg sm:text-xl tracking-tight shadow-[0_14px_38px_rgba(255,90,31,0.42)] transition-all group whitespace-nowrap"
                  >
                    <span>Activar mi Plan PRO</span>
                    <ArrowRight className="w-5 h-5 transition-transform duration-200 group-hover:translate-x-1" />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ================================================================= */}
      {/* QUIET DARK CORPORATE FOOTER                                       */}
      {/* ================================================================= */}
      <footer className="bg-[#09090B] border-t border-white/[0.08] py-9 px-4 sm:px-8 text-base text-zinc-300">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-5">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-6 bg-[#FF5A1F] rounded flex items-center justify-center font-black text-white text-xs">
              AM
            </div>
            <span className="font-bold text-zinc-100">
              Aprende<span className="text-[#FF5A1F]">.Marketing</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 text-zinc-300">
            <button
              type="button"
              onClick={() => scrollToSection('que-es', 'footer')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Qué es
            </button>
            <span className="text-zinc-700">|</span>
            <button
              type="button"
              onClick={() => scrollToSection('que-incluye', 'footer')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Qué incluye
            </button>
            <span className="text-zinc-700">|</span>
            <button
              type="button"
              onClick={() => scrollToSection('como-funciona', 'footer')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Cómo funciona
            </button>
            <span className="text-zinc-700">|</span>
            <button
              type="button"
              onClick={() => scrollToSection('preguntas', 'footer')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Preguntas
            </button>
          </div>

          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => navigate('/terminos')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Términos
            </button>
            <button
              type="button"
              onClick={() => navigate('/privacidad')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Privacidad
            </button>
            <button
              type="button"
              onClick={() => navigate('/contacto')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Contacto
            </button>
          </div>
        </div>
      </footer>

      {/* ================================================================= */}
      {/* MODAL: CÓMO COMPRAR                                               */}
      {/* ================================================================= */}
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
                className="text-lg sm:text-xl font-bold text-white tracking-tight"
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
              <HostingTrackedYouTubePlayer
                videoId={HOW_TO_BUY_VIDEO_ID}
                placement="purchase_guide_modal_video"
                title="Cómo comprar tu Hosting en DreamHost"
                autoplay={true}
                trackingEnabled={analyticsConsentGranted}
                className="w-full h-full border-0"
              />
            </div>

            <div className="px-5 sm:px-6 py-4 border-t border-white/[0.08] flex flex-col sm:flex-row items-center justify-between gap-3 bg-[#0E0F13]">
              <p className="text-base text-zinc-300 text-center sm:text-left">
                ¿Listo para activar tu Plan PRO + hosting y dominio propio?
              </p>
              <a
                href={hostingUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleDreamhostOutboundClick('how_to_buy_modal')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 py-3 px-6 rounded-xl bg-[#FF5A1F] hover:bg-[#FF6D2E] text-white font-bold text-base transition-colors"
              >
                <span>Activar mi Plan PRO</span>
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
