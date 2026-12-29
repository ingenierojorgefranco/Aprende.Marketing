import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, Check, Crown, ShieldCheck, Loader2, Star, Sparkles, Zap, Rocket, Shield, ArrowRight,
  ArrowLeft, ChevronDown, Lock, Mail, Video, Layers, HelpCircle, ChevronUp, BookOpen, CreditCard,
  Box, FileText, GraduationCap, RotateCcw, Headphones, Globe, Folder, Gift, CalendarCheck, Youtube
} from 'lucide-react';
import { api } from '../../services/api';
import { Plan, User } from '../../types';
import {
  inferLimitResourceFromReason,
  trackFreePlanLimitReached,
  trackPersonalizedSupportAccess
} from '../../services/commercialActivityTracker';
import { markHostingEntryHint } from '../../services/hostingAnalyticsClient';

interface UpgradeModalProps {
  isOpen: boolean;
  onClose?: () => void;
  user?: User;
  currentPlan?: string;
  reason?: string;
  userId?: string;
  projectId?: string;
  initialBillingPeriod?: 'monthly' | 'yearly';
}

export const UpgradeModal: React.FC<UpgradeModalProps> = ({ 
  isOpen, 
  onClose, 
  user, 
  currentPlan, 
  reason, 
  userId, 
  projectId,
  initialBillingPeriod = 'yearly'
}) => {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [activePaymentMethod, setActivePaymentMethod] = useState<'stripe' | 'hotmart'>('stripe');
  const [processing, setProcessing] = useState<string | null>(null);
  const [project, setProject] = useState<any>(null);
  // Plan mensual deshabilitado temporalmente: se mantiene solo Plan Anual + Convenio DreamHost
  // const [billingPeriod, setBillingPeriod] = useState<'monthly' | 'yearly'>(initialBillingPeriod);
  const [billingPeriod] = useState<'monthly' | 'yearly'>('yearly');
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  const isUserFreePlan = (() => {
    const rawPlan = (currentPlan || user?.planLimits?.planName || (user as any)?.plan || 'starter').toLowerCase();
    return ['starter', 'gratuito', 'free', 'gratis', 'basico', 'básico'].includes(rawPlan);
  })();

  const planOrder = ['starter', 'plan-max-1', 'plan-max-2', 'plan-max-3', 'plan-max-4', 'plan-max-5', 'plan-max-6', 'plan-max-7', 'plan-max-8', 'plan-max-9', 'plan-max-10'];

  useEffect(() => {
    if (isOpen) {
      if (isUserFreePlan && reason && /l[ií]mite|alcanzad|bloquead|plan gratis|plan gratuito|actualiza/i.test(reason)) {
        trackFreePlanLimitReached(inferLimitResourceFromReason(reason));
      }
      // if (initialBillingPeriod) {
      //   setBillingPeriod(initialBillingPeriod);
      // }
      void initialBillingPeriod;
      // console.log("UpgradeModal - Parámetros recibidos:", { currentPlan, reason, userId, projectId });
      setLoading(true);
      
      // Carga de planes públicos, método de pago activo, y proyecto actual
      Promise.all([
        api.getPublicPlans(),
        api.getActivePaymentMethod().catch(() => 'stripe'),
        api.getProjects().catch(() => [])
      ]).then(([plansData, method, projectsList]) => {
        setPlans(plansData);
        setActivePaymentMethod(method as any);

        // Intentar rescatar el proyecto que se está editando o el primero disponible
        if (projectsList && projectsList.length > 0) {
          const found = projectId ? projectsList.find(p => p.id === projectId) : projectsList[0];
          setProject(found || projectsList[0]);
        }
      })
      .catch(err => console.error("Error loading upgrade modal data", err))
      .finally(() => setLoading(false));
    }
  }, [isOpen]);

  const resolveLimit = (val: unknown, fallback: number): number => {
    const parsed = Number(val);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };

  const starterPlan = plans.find((p) =>
    ['starter', 'free', 'gratuito', 'gratis'].includes(String(p.slug || '').toLowerCase())
  );
  const proPlan = plans.find((p) =>
    ['pro', 'pro_anual', 'pro_ilimitado', 'max'].includes(String(p.slug || '').toLowerCase()) || p.isRecommended
  );

  const freeLimits = {
    maxProjects: resolveLimit(starterPlan?.limitsConfig?.maxProjects, 1),
    maxLandings: resolveLimit(starterPlan?.limitsConfig?.maxLandings, 1),
    maxDomains: resolveLimit(starterPlan?.limitsConfig?.maxDomains, 0),
    maxArticles: resolveLimit(starterPlan?.limitsConfig?.maxArticles, 3),
    maxEmailSequences: resolveLimit(starterPlan?.limitsConfig?.maxEmailSequences, 0),
    maxEmailSequencesNurturing: resolveLimit(starterPlan?.limitsConfig?.maxEmailSequencesNurturing, 0),
    maxWhatsAppLaunches: resolveLimit(starterPlan?.limitsConfig?.maxWhatsAppLaunches, 0),
    maxHooks: resolveLimit(starterPlan?.limitsConfig?.maxHooks, 7),
    maxCarousels: resolveLimit(starterPlan?.limitsConfig?.maxCarousels, 3),
  };

  const proLimits = {
    maxProjects: resolveLimit(proPlan?.limitsConfig?.maxProjects, 3),
    maxLandings: resolveLimit(proPlan?.limitsConfig?.maxLandings, 3),
    maxDomains: 1,
    maxArticles: resolveLimit(proPlan?.limitsConfig?.maxArticles, 12),
    maxEmailSequences: resolveLimit(proPlan?.limitsConfig?.maxEmailSequences, 3),
    maxEmailSequencesNurturing: resolveLimit(proPlan?.limitsConfig?.maxEmailSequencesNurturing, 3),
    maxWhatsAppLaunches: resolveLimit(proPlan?.limitsConfig?.maxWhatsAppLaunches, 3),
    maxHooks: resolveLimit(proPlan?.limitsConfig?.maxHooks, 31),
    maxCarousels: resolveLimit(proPlan?.limitsConfig?.maxCarousels, 12),
  };

  const proAnnualHooks = proLimits.maxHooks * 12;
  const proAnnualCarousels = proLimits.maxCarousels * 12;
  const proAnnualArticles = proLimits.maxArticles * 12;
  const proAnnualYoutubeVideos = proLimits.maxArticles * 12;

  const handleUpgrade = async (planOrSlug: Plan | string) => {
    const slug = typeof planOrSlug === 'string' ? planOrSlug : planOrSlug.slug;
    setProcessing(slug);
    // console.log(`[UpgradeModal] Iniciando proceso de pago para plan: ${slug} vía ${activePaymentMethod}`);

    try {
      let plan: Plan | undefined = typeof planOrSlug === 'object' 
        ? planOrSlug 
        : plans.find(p => p.slug === slug || p.slug.includes(slug));

      if (!plan) {
        plan = {
          id: slug,
          slug: slug,
          name: billingPeriod === 'monthly' ? 'Plan Pro Mensual' : `Plan Pro Anual (${proLimits.maxProjects} Proyectos activos)`,
          priceMonthly: billingPeriod === 'monthly' ? 39 : 297,
          currency: 'USD',
          description: billingPeriod === 'monthly' 
            ? `Desbloquea hasta ${proLimits.maxProjects} negocios digitales listos para usar y gestiona todo su sistema de marketing desde un solo lugar.`
            : `Desbloquea y escala hasta ${proLimits.maxProjects} proyectos digitales durante todo el año con ${proAnnualHooks} reels y ganchos con IA al año, ${proAnnualCarousels} carruseles magnéticos, ${proAnnualYoutubeVideos} videos largos de YouTube y 1 dominio propio.`,
          limitsConfig: {} as any,
          uiFeatures: [],
          isActive: true,
          isRecommended: true
        } as unknown as Plan;
      }

      if (activePaymentMethod === 'hotmart') {
        const isAnnual = billingPeriod === 'yearly';
        // Si el usuario seleccionó facturación anual, usar los parámetros anuales (o fallback a los mensuales si no están definidos)
        const targetHotmartId = isAnnual ? (plan.hotmartIdAnnual || plan.hotmartId) : plan.hotmartId;
        const targetHotmartOffer = isAnnual ? (plan.hotmartOfferAnnual || plan.hotmartOffer) : plan.hotmartOffer;
        const targetHotmartCheckoutMode = isAnnual ? (plan.hotmartCheckoutModeAnnual || plan.hotmartCheckoutMode) : plan.hotmartCheckoutMode;

        if (targetHotmartId) {
          const finalUserId = user?.id || userId || localStorage.getItem('plataformadeventacom_user_id') || '0';
          const isUrl = targetHotmartId.startsWith('http://') || targetHotmartId.startsWith('https://');
          const baseUrl = isUrl ? targetHotmartId : `https://pay.hotmart.com/${targetHotmartId}`;
          
          let urlObj: URL;
          try {
            urlObj = new URL(baseUrl);
          } catch (e) {
            urlObj = new URL(`https://pay.hotmart.com/${targetHotmartId}`);
          }
          
          // Estructura oficial Hotmart:
          // off = Código Oferta (ej. 0yieku7c o qmks86cr desde la BD)
          // checkoutMode = Modo Checkout (ej. 6 desde la BD)
          // offDiscount = Cupón de descuento (lanza)
          if (targetHotmartOffer) {
            urlObj.searchParams.set('off', targetHotmartOffer);
          }
          if (targetHotmartCheckoutMode) {
            urlObj.searchParams.set('checkoutMode', targetHotmartCheckoutMode);
          }
          urlObj.searchParams.set('offDiscount', 'lanza');
          
          const srcValue = projectId ? `${finalUserId}-${projectId}` : finalUserId;
          urlObj.searchParams.set('src', srcValue);
          
          const hotmartUrl = urlObj.toString();
          // console.log("🔗 [CHECKOUT HOTMART] Abriendo URL con cupón de descuento 'lanza':", hotmartUrl);
          window.open(hotmartUrl, '_blank');
        } else {
          alert("⚠️ Error: El administrador no ha configurado un ID de Hotmart para este plan.");
        }
      } else {
        // Redirección directa para Stripe Checkout
        const response = await api.createCheckoutSession(plan.slug);
        if (response && response.url) {
          if (response.url === '#') {
            alert("⚠️ MODO OFFLINE DETECTADO\n\nEstás usando la versión Demo/Offline. La redirección a Stripe está simulada.");
          } else {
            window.open(response.url, '_blank');
          }
        } else {
          alert("Error: El servidor no devolvió una URL de pago válida.");
        }
      }
    } catch (error: any) {
      console.error("[UpgradeModal] Payment error critical:", error);
      alert(`❌ Error al iniciar el pago:\n${error.message || JSON.stringify(error)}`);
    } finally {
      setProcessing(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[120] flex justify-end overflow-hidden" id="upgrade-modal-backdrop">
      {/* Semi-transparent dark overlay backdrop that closes the modal on click */}
      <div 
        className="absolute inset-0 bg-black/75 backdrop-blur-sm cursor-pointer"
        onClick={onClose}
        id="upgrade-modal-overlay"
      />

      {/* Main Slide-over Panel pulling from the right - Widened for 3-plan Ecomhunt layout */}
      <motion.div
        initial={{ x: '100%', opacity: 0.8 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: '100%', opacity: 0.8 }}
        transition={{ type: 'spring', damping: 30, stiffness: 180 }}
        className="relative w-full max-w-[98vw] lg:max-w-[95vw] xl:max-w-[92vw] 2xl:max-w-[1600px] h-full bg-[#050505] text-white flex flex-col border-l border-white/5 overflow-y-auto custom-scrollbar z-10 shadow-2xl"
        id="upgrade-modal-panel"
      >
        {/* Sticky Header styled after Image 2 */}
        <header className="bg-[#0b0b0d]/95 backdrop-blur-md border-b border-white/5 sticky top-0 z-[110] w-full py-4 px-6 md:px-8">
          <div className="flex items-center justify-between gap-4">
            {/* Minimal Back Button */}
            <button 
              onClick={onClose} 
              className="text-gray-400 hover:text-white text-xs md:text-sm flex items-center gap-2 font-bold transition-all py-2.5 px-4 bg-zinc-900 border border-zinc-850 rounded-xl hover:bg-zinc-800 hover:border-zinc-700 active:scale-95 group shadow-sm"
              id="back-to-project-btn"
            >
              <ArrowLeft className="w-4 h-4 text-[#FF5A1F] transition-transform group-hover:-translate-x-1" />
              <span>Volver a mi proyecto</span>
            </button>

            {/* Circular Close Button (X) */}
            <button 
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-zinc-900 border border-zinc-850 hover:border-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition-all shadow-md hover:bg-zinc-850 hover:scale-105 active:scale-95"
              title="Cerrar ventana"
              id="close-upgrade-panel-btn"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Content Container */}
        <main className="max-w-[1500px] mx-auto w-full px-4 md:px-8 py-8 md:py-12 flex-1 flex flex-col gap-10">
          
          {loading ? (
            <div className="flex-1 flex items-center justify-center text-gray-500 flex-col gap-4 py-20">
              <Loader2 className="w-12 h-12 animate-spin text-[#FF5A1F]" />
              <p className="font-bold uppercase tracking-widest text-xs font-mono">Sincronizando Planes...</p>
            </div>
          ) : (
            <>
              {/* Heading & Billing Switch (Diseño idéntico a imagen) */}
              <div className="text-center space-y-4 max-w-4xl mx-auto relative">
                {/* Logo Aprende.Marketing con barras */}
                <div className="flex flex-col items-center justify-center gap-1 mb-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex items-end gap-1 h-5">
                      <div className="w-1.5 h-3 bg-[#FF5A1F] rounded-xs"></div>
                      <div className="w-1.5 h-4.5 bg-[#FF5A1F] rounded-xs"></div>
                      <div className="w-1.5 h-6 bg-[#FF5A1F] rounded-xs"></div>
                    </div>
                    <span className="text-2xl sm:text-3xl font-black text-white tracking-tight">
                      Aprende<span className="text-[#FF5A1F]">.Marketing</span>
                    </span>
                  </div>
                  <span className="text-[11px] tracking-[0.3em] font-extrabold text-gray-400 uppercase font-mono">
                    APRENDE • IMPLEMENTA • ESCALA
                  </span>
                </div>

                <h2 className="text-3xl sm:text-5xl lg:text-[44px] font-black text-white tracking-tight leading-tight">
                  Tu sistema de marketing digital, en un solo lugar
                </h2>
                <p className="text-gray-300 text-base sm:text-lg font-normal max-w-2xl mx-auto leading-relaxed">
                  Ideas, herramientas y acompañamiento para que pases de la idea a resultados reales.
                </p>

                {reason && (
                  <div className="mt-3 inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#FF5A1F]/10 border border-[#FF5A1F]/35 text-sm text-orange-100 max-w-2xl mx-auto text-left">
                    <Sparkles className="w-4 h-4 text-[#FF5A1F] shrink-0" />
                    <span>{reason}</span>
                  </div>
                )}

                {/* Switch Mensual vs Anual (comentado temporalmente para mostrar solo Plan Anual + Convenio DreamHost)
                <div className="pt-2 flex items-center justify-center">
                  <div className="p-1.5 bg-zinc-900/95 border border-zinc-800 rounded-full inline-flex items-center shadow-inner gap-1">
                    <button
                      type="button"
                      onClick={() => setBillingPeriod('monthly')}
                      className={`py-2 px-6 rounded-full text-sm sm:text-base font-bold transition-all duration-200 cursor-pointer ${
                        billingPeriod === 'monthly'
                          ? 'bg-[#FF5A1F] text-white shadow-md'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      Mensual
                    </button>
                    <button
                      type="button"
                      onClick={() => setBillingPeriod('yearly')}
                      className={`py-2 px-5 rounded-full text-sm sm:text-base font-bold transition-all duration-200 flex items-center gap-2.5 cursor-pointer ${
                        billingPeriod === 'yearly'
                          ? 'bg-[#FF5A1F] text-white shadow-md'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      <span>Anual</span>
                      <span className="bg-[#00DF8F] text-black text-xs font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                        AHORRA 2 MESES
                      </span>
                    </button>
                  </div>
                </div>
                */}
              </div>

              {/* Opción Destacada: Convenio Oficial DreamHost ($87 por 2 años + 1 Año Plan PRO + Sesión 1-a-1) */}
              <div className="w-full max-w-[1440px] mx-auto">
                <div className="relative overflow-hidden rounded-3xl border-2 border-[#00DF8F]/65 bg-gradient-to-br from-[#071912] via-[#0c1014] to-[#170e09] p-6 sm:p-8 lg:p-9 shadow-[0_0_55px_rgba(0,223,143,0.16)]">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#00DF8F]/15 blur-3xl"
                  />
                  <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-7">
                    <div className="space-y-3.5 max-w-3xl">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#00DF8F] text-black text-[11px] font-black uppercase tracking-wider">
                          <Gift className="w-3.5 h-3.5" />
                          OPCIÓN MÁS INTELIGENTE · CONVENIO DREAMHOST
                        </span>
                        <span className="inline-flex items-center px-3 py-1 rounded-full bg-white/5 border border-[#00DF8F]/35 text-[#00DF8F] text-[11px] font-bold uppercase tracking-wider">
                          AHORRAS $210 USD VS. PLAN ANUAL
                        </span>
                      </div>

                      <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight leading-snug">
                        Llévate 1 Año de Plan PRO (
                        <span className="text-zinc-400 line-through decoration-red-500 decoration-2">$297</span>
                        ) + 2 Años de Hosting y Dominio + Sesión 1-a-1 por solo{' '}
                        <span className="text-[#00DF8F]">$87 USD</span>
                      </h3>

                      <p className="text-sm sm:text-base text-zinc-300 leading-relaxed">
                        {/* Copy anterior con plan mensual: En lugar de cobrarte $39/mes o $297/año, dejamos que ellos nos paguen... */}
                        <strong className="text-white">¿Cómo es posible?</strong> DreamHost nos paga una comisión por recomendarte su hosting. En lugar de cobrarte $297/año, dejamos que ellos nos paguen y te regalamos 12 meses completos de Plan PRO + una sesión personalizada para lanzar tu proyecto.
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs sm:text-sm font-semibold text-zinc-100">
                        <div className="flex items-center gap-2 bg-white/[0.04] border border-white/10 rounded-xl px-3.5 py-2.5">
                          <Globe className="w-4 h-4 text-[#00DF8F] shrink-0" />
                          <span>2 años de Hosting + Dominio (.com)</span>
                        </div>
                        <div className="flex items-center gap-2 bg-white/[0.04] border border-white/10 rounded-xl px-3.5 py-2.5">
                          <Crown className="w-4 h-4 text-[#FF5A1F] shrink-0" />
                          <span>
                            12 meses de Plan PRO (
                            <span className="text-zinc-400 line-through decoration-red-500">$297</span>
                            )
                          </span>
                        </div>
                        <div className="flex items-center gap-2 bg-white/[0.04] border border-white/10 rounded-xl px-3.5 py-2.5">
                          <CalendarCheck className="w-4 h-4 text-[#00DF8F] shrink-0" />
                          <span>1 sesión 1-a-1 personalizada</span>
                        </div>
                      </div>
                    </div>

                    <div className="lg:w-72 shrink-0 flex flex-col items-stretch lg:items-center lg:text-center bg-black/45 border border-white/10 rounded-2xl p-5 space-y-3.5">
                      <div>
                        <span className="text-xs font-bold uppercase tracking-wider text-zinc-400 block">
                          Pago único por 2 años
                        </span>
                        <div className="flex items-baseline lg:justify-center gap-2.5 mt-1">
                          <span className="text-xl font-black text-zinc-500 line-through decoration-red-500 decoration-2">
                            $297
                          </span>
                          <span className="text-4xl font-black text-[#00DF8F] tracking-tight">
                            $87
                          </span>
                          <span className="text-xs font-bold text-zinc-300">USD</span>
                        </div>
                        <p className="text-xs text-zinc-400 mt-1">
                          Solo $3.63/mes · Sin cargos extra por 12 meses
                        </p>
                      </div>

                      <a
                        href="/hosting"
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          markHostingEntryHint('upgrade_modal');
                          trackPersonalizedSupportAccess('upgrade_modal_dreamhost');
                        }}
                        className="w-full py-3.5 px-5 rounded-xl bg-[#00DF8F] hover:bg-[#19f0a3] text-black font-black text-sm sm:text-base transition-all duration-200 cursor-pointer flex items-center justify-center gap-2 shadow-lg shadow-[#00DF8F]/25 active:scale-[0.98]"
                      >
                        <span>Ver beneficio de $87</span>
                        <ArrowRight className="w-4 h-4" />
                      </a>

                      <p className="text-[11px] text-zinc-400 leading-snug">
                        O elige suscripción directa abajo si ya cuentas con tu propio hosting.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Plan Cards Grid con expansión animada */}
              <div className="w-full max-w-[1440px] mx-auto">
                <motion.div 
                  layout
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-8 xl:gap-10 items-stretch w-full"
                >
                  
                  {/* 1. PLAN BÁSICO - GRATIS (Visible junto al Plan PRO Anual) */}
                  {/* Condición anterior cuando existía switch mensual: {billingPeriod === 'monthly' && ( */}
                  <AnimatePresence mode="popLayout" initial={false}>
                      <motion.div 
                        key="plan-gratis"
                        layout
                        initial={{ opacity: 0, scale: 0.94, x: -30 }}
                        animate={{ opacity: 1, scale: 1, x: 0 }}
                        exit={{ opacity: 0, scale: 0.92, x: -30 }}
                        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                        className="lg:col-span-5 bg-[#0c0d12] border border-white/10 rounded-3xl p-7 sm:p-9 xl:p-10 flex flex-col justify-between shadow-xl relative hover:border-white/20 transition-all"
                      >
                        <div>
                          {/* Fila Superior: Título + Badge */}
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <span className="text-xs sm:text-sm font-mono font-bold text-gray-400 uppercase tracking-wider">PLAN BÁSICO</span>
                              <h3 className="text-4xl sm:text-5xl font-black text-white mt-1.5">GRATIS</h3>
                              <div className="flex items-baseline gap-1 mt-3">
                                <span className="text-5xl sm:text-6xl font-black text-white">$0</span>
                                {/* <span className="text-lg sm:text-xl font-medium text-gray-400">/mes</span> */}
                              </div>
                            </div>
                            <span className="border border-[#00DF8F]/40 bg-[#00DF8F]/10 text-[#00DF8F] text-xs sm:text-sm font-bold px-3.5 py-1.5 rounded-full whitespace-nowrap">
                              {isUserFreePlan ? 'Tu plan actual' : 'Ideal para comenzar'}
                            </span>
                          </div>

                          <p className="text-base sm:text-lg text-gray-300 leading-relaxed mt-5 mb-8 font-normal">
                            Empieza tu primer proyecto digital y prueba cómo Aprende.Marketing construye contigo tu propio sistema de marketing.
                          </p>

                          {/* Lista de características */}
                          <div className="space-y-5">
                            <div className="flex items-start gap-4">
                              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                                <Folder className="w-5 h-5" />
                              </div>
                              <div>
                                <h5 className="text-base sm:text-lg font-bold text-white leading-snug">
                                  {freeLimits.maxProjects} {freeLimits.maxProjects === 1 ? 'proyecto activo' : 'proyectos activos'}
                                </h5>
                                <p className="text-sm text-gray-400 mt-0.5 leading-relaxed">Elige tu primer producto digital de la biblioteca que nuestros profesionales han seleccionado por ti.</p>
                              </div>
                            </div>

                            <div className="flex items-start gap-4">
                              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                                <Globe className="w-5 h-5" />
                              </div>
                              <div>
                                <h5 className="text-base sm:text-lg font-bold text-white leading-snug">
                                  {freeLimits.maxLandings} {freeLimits.maxLandings === 1 ? 'landing de captura profesional' : 'landings de captura profesionales'}
                                </h5>
                                <p className="text-sm text-gray-400 mt-0.5 leading-relaxed">Publicada en subdominio de Aprende.Marketing para empezar a atraer tus primeros clientes.</p>
                              </div>
                            </div>

                            <div className="flex items-start gap-4">
                              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                                <Video className="w-5 h-5" />
                              </div>
                              <div>
                                <h5 className="text-base sm:text-lg font-bold text-white leading-snug">
                                  {freeLimits.maxHooks} {freeLimits.maxHooks === 1 ? 'reel / gancho con IA' : 'reels y ganchos con IA'} en total
                                </h5>
                                <p className="text-sm text-gray-400 mt-0.5 leading-relaxed">Hooks y guiones listos para tus primeras publicaciones en video.</p>
                              </div>
                            </div>

                            <div className="flex items-start gap-4">
                              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                                <Layers className="w-5 h-5" />
                              </div>
                              <div>
                                <h5 className="text-base sm:text-lg font-bold text-white leading-snug">
                                  {freeLimits.maxCarousels} {freeLimits.maxCarousels === 1 ? 'carrusel magnético' : 'carruseles magnéticos'}
                                </h5>
                                <p className="text-sm text-gray-400 mt-0.5 leading-relaxed">Carruseles visuales estructurados para educar y captar audiencia en redes.</p>
                              </div>
                            </div>

                            <div className="flex items-start gap-4">
                              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                                <FileText className="w-5 h-5" />
                              </div>
                              <div>
                                <h5 className="text-base sm:text-lg font-bold text-white leading-snug">
                                  {freeLimits.maxArticles} {freeLimits.maxArticles === 1 ? 'artículo de blog SEO' : 'artículos de blog SEO'} con IA
                                </h5>
                                <p className="text-sm text-gray-400 mt-0.5 leading-relaxed">Contenido optimizado con IA para posicionar tu proyecto.</p>
                              </div>
                            </div>

                            <div className="flex items-start gap-4">
                              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                                <Youtube className="w-5 h-5" />
                              </div>
                              <div>
                                <h5 className="text-base sm:text-lg font-bold text-white leading-snug">
                                  1 video largo de YouTube
                                </h5>
                                <p className="text-sm text-gray-400 mt-0.5 leading-relaxed">Guión y estructura optimizada para tu primer video largo en YouTube.</p>
                              </div>
                            </div>

                            <div className="flex items-start gap-4">
                              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                                <Sparkles className="w-5 h-5" />
                              </div>
                              <div>
                                <h5 className="text-base sm:text-lg font-bold text-white leading-snug">Estrategia inicial con IA</h5>
                                <p className="text-sm text-gray-400 mt-0.5 leading-relaxed">Análisis de producto, audiencia y plan de acción.</p>
                              </div>
                            </div>

                            <div className="flex items-start gap-4">
                              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                                <GraduationCap className="w-5 h-5" />
                              </div>
                              <div>
                                <h5 className="text-base sm:text-lg font-bold text-white leading-snug">Acceso a la Academia básica</h5>
                                <p className="text-sm text-gray-400 mt-0.5 leading-relaxed">Formación esencial para empezar.</p>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Botón CTA Gratis */}
                        <div className="pt-8 mt-8 border-t border-white/10">
                          <button
                            type="button"
                            disabled
                            className="w-full py-4 px-6 rounded-2xl bg-zinc-900 border border-zinc-800 text-zinc-300 font-bold text-base sm:text-lg flex items-center justify-center gap-2.5 cursor-default"
                          >
                            <span>{isUserFreePlan ? 'Tu plan actual' : 'Empezar Gratis'}</span>
                            {!isUserFreePlan && <ArrowRight className="w-5 h-5" />}
                          </button>
                          <p className="text-sm text-gray-400 text-center mt-3 font-medium">
                            {isUserFreePlan ? 'Plan activo en tu cuenta' : 'No necesitas tarjeta de crédito'}
                          </p>
                        </div>
                      </motion.div>
                    {/* )} */}
                  </AnimatePresence>

                  {/* 2. PLAN PRO ANUAL (Lado a lado con Plan Gratis; antes se expandía a lg:col-span-12 al alternar switch) */}
                  <motion.div 
                    key="plan-pro"
                    layout
                    transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                    className="lg:col-span-7 p-7 sm:p-9 xl:p-10 bg-[#0b0c10] border-2 border-[#FF5A1F] rounded-3xl flex flex-col justify-between shadow-[0_0_50px_rgba(255,90,31,0.22)] relative"
                  >
                  {/* Badge Superior */}
                  {billingPeriod === 'yearly' ? (
                    <div className="absolute -top-4 left-7 sm:left-10 z-20">
                      <span className="bg-gradient-to-r from-[#FF5A1F] to-[#FF4500] text-white text-xs sm:text-sm font-black px-6 py-2 rounded-full uppercase tracking-wider shadow-lg flex items-center gap-2 font-mono whitespace-nowrap shadow-[#FF5A1F]/40">
                        <Star className="w-4 h-4 fill-white text-white" /> PLAN ANUAL DIRECTO
                      </span>
                    </div>
                  ) : (
                    <div className="absolute -top-4 left-7 sm:left-10 z-20">
                      <span className="bg-gradient-to-r from-red-600 via-amber-500 to-[#FF5A1F] text-white text-xs sm:text-sm font-black px-5 py-2 rounded-full uppercase tracking-wider shadow-lg flex items-center gap-2 font-mono whitespace-nowrap border border-yellow-300/40 shadow-[#FF5A1F]/40 animate-pulse">
                        <Sparkles className="w-4 h-4 fill-white text-yellow-200" /> 🔥 50% OFF · OFERTA DE LANZAMIENTO
                      </span>
                    </div>
                  )}

                  <div>
                    {/* Encabezado Pro */}
                    <div className="space-y-2 pt-2">
                      <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#FF5A1F] uppercase tracking-wider font-mono">
                        <Crown className="w-4 h-4 fill-current text-[#FF5A1F]" /> PLAN PRO
                      </div>
                      <h3 className="text-3xl sm:text-4xl lg:text-5xl font-black text-white tracking-tight">
                        {billingPeriod === 'monthly' ? 'PRO MENSUAL' : 'PRO ANUAL'}
                      </h3>
                      
                      {billingPeriod === 'yearly' ? (
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-4 mt-3">
                            <div>
                              <div className="flex items-baseline gap-3">
                                {/* Precio Regular Anual Tachado */}
                                <span className="text-2xl sm:text-3xl xl:text-4xl font-black text-gray-500 line-through decoration-red-500 decoration-[3px] opacity-80">
                                  $948
                                </span>
                                {/* Precio Promocional Anual */}
                                <div className="flex items-baseline gap-1">
                                  <span className="text-5xl sm:text-6xl xl:text-7xl font-black text-[#00DF8F] tracking-tight drop-shadow-[0_0_25px_rgba(0,223,143,0.3)]">
                                    $297
                                  </span>
                                  <span className="text-xl sm:text-2xl font-extrabold text-gray-300">/año</span>
                                </div>
                              </div>
                              <p className="text-[#00DF8F] text-base sm:text-lg xl:text-xl font-black mt-2.5 tracking-tight flex items-center gap-2 flex-wrap">
                                <span>Equivale a $24.75/mes</span>
                                <span className="text-[#00DF8F]/50">•</span>
                                <span className="text-yellow-300">¡Sólo $0.81 al día!</span>
                              </p>
                            </div>

                            {/* Badge verde de Ahorro Masivo */}
                            <div className="border-2 border-[#00DF8F] bg-[#00DF8F]/10 rounded-2xl px-4 py-3 flex items-center gap-3 shadow-[0_0_30px_rgba(0,223,143,0.18)]">
                              <div className="w-10 h-10 rounded-xl bg-[#00DF8F] flex items-center justify-center text-black shrink-0 -rotate-12 shadow-sm">
                                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                                  <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8 8a2 2 0 0 0 2.828 0l7.172-7.172a2 2 0 0 0 0-2.828l-8-8zM7 8a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/>
                                </svg>
                              </div>
                              <div className="text-left font-mono">
                                <span className="text-[11px] font-black text-[#00DF8F] uppercase tracking-wider block">AHORRAS</span>
                                <span className="text-xl sm:text-2xl font-black text-white block leading-none my-0.5">$651</span>
                                <span className="text-[10px] font-black text-[#00DF8F] uppercase tracking-wider block">AL AÑO (68% OFF)</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-3">
                          <div className="flex flex-wrap items-baseline gap-3">
                            {/* Precio Original Tachado */}
                            <span className="text-3xl sm:text-4xl lg:text-5xl font-black text-gray-500 line-through decoration-red-500 decoration-[4px] opacity-80">
                              $79
                            </span>
                            {/* Precio Promocional 50% OFF */}
                            <div className="flex items-baseline gap-1">
                              <span className="text-6xl sm:text-7xl lg:text-8xl font-black text-[#00DF8F] tracking-tight drop-shadow-[0_0_25px_rgba(0,223,143,0.3)]">
                                $39
                              </span>
                              <span className="text-2xl sm:text-3xl font-extrabold text-gray-300">/mes</span>
                            </div>
                          </div>

                          {/* Pill de Ahorro Directo */}
                          <div className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-red-500/20 via-amber-500/20 to-emerald-500/20 border border-emerald-500/50 shadow-[0_0_20px_rgba(0,223,143,0.15)]">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#00DF8F] animate-ping" />
                            <span className="text-xs sm:text-sm font-black text-[#00DF8F] uppercase tracking-wide">
                              Ahorras $40 USD al mes con la Oferta de Lanzamiento
                            </span>
                          </div>
                        </div>
                      )}

                      <p className="text-base sm:text-lg text-gray-200 mt-4 max-w-3xl leading-relaxed font-normal">
                        {billingPeriod === 'monthly'
                          ? 'Desbloquea hasta 3 negocios digitales listos para usar y gestiona todo su sistema de marketing desde un solo lugar.'
                          : 'Construye y escala varios proyectos digitales durante todo el año con más capacidad y todos los beneficios Pro.'}
                      </p>
                    </div>

                    {/* 3 Bloques destacados en fila */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 my-7">
                      {billingPeriod === 'yearly' ? (
                        <>
                          {/* Bloque 1 Anual */}
                          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 flex flex-col gap-2">
                            <div className="w-10 h-10 rounded-xl bg-[#FF5A1F]/10 border border-[#FF5A1F]/20 flex items-center justify-center text-[#FF5A1F] mb-1">
                              <Folder className="w-5 h-5" />
                            </div>
                            <h4 className="text-base sm:text-lg font-bold text-white">
                              {proLimits.maxProjects} proyectos activos y {proLimits.maxLandings} landings
                            </h4>
                            <p className="text-xs sm:text-sm text-gray-300 leading-relaxed font-medium">
                              Desbloquea y gestiona hasta {proLimits.maxProjects} negocios digitales con sus propias landings listas para facturar.
                            </p>
                          </div>

                          {/* Bloque 2 Anual */}
                          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 flex flex-col gap-2">
                            <div className="w-10 h-10 rounded-xl bg-[#FF5A1F]/10 border border-[#FF5A1F]/20 flex items-center justify-center text-[#FF5A1F] mb-1">
                              <Video className="w-5 h-5" />
                            </div>
                            <h4 className="text-base sm:text-lg font-bold text-white">
                              {proAnnualHooks} reels y ganchos con IA al año
                            </h4>
                            <p className="text-xs sm:text-sm text-gray-300 leading-relaxed font-medium">
                              {proLimits.maxHooks} ganchos y reels con IA cada mes ({proAnnualHooks}/año) + {proLimits.maxCarousels} carruseles magnéticos/mes.
                            </p>
                          </div>

                          {/* Bloque 3 Anual */}
                          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 flex flex-col gap-2">
                            <div className="w-10 h-10 rounded-xl bg-[#FF5A1F]/10 border border-[#FF5A1F]/20 flex items-center justify-center text-[#FF5A1F] mb-1">
                              <Globe className="w-5 h-5" />
                            </div>
                            <h4 className="text-base sm:text-lg font-bold text-white">
                              1 dominio propio con SSL
                            </h4>
                            <p className="text-xs sm:text-sm text-gray-300 leading-relaxed font-medium">
                              Publica tus proyectos bajo tu propio dominio personalizado y marca profesional.
                            </p>
                          </div>
                        </>
                      ) : (
                        <>
                          {/* Bloque 1 Mensual */}
                          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 flex flex-col gap-2">
                            <div className="w-10 h-10 rounded-xl bg-[#FF5A1F]/10 border border-[#FF5A1F]/20 flex items-center justify-center text-[#FF5A1F] mb-1">
                              <Folder className="w-5 h-5" />
                            </div>
                            <h4 className="text-base sm:text-lg font-bold text-white">{proLimits.maxProjects} proyectos activos</h4>
                            <p className="text-xs sm:text-sm text-gray-300 leading-relaxed font-medium">
                              Desbloquea y gestiona hasta {proLimits.maxProjects} negocios digitales con todo su sistema de marketing en un solo lugar.
                            </p>
                          </div>

                          {/* Bloque 2 Mensual */}
                          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 flex flex-col gap-2">
                            <div className="w-10 h-10 rounded-xl bg-[#FF5A1F]/10 border border-[#FF5A1F]/20 flex items-center justify-center text-[#FF5A1F] mb-1">
                              <Video className="w-5 h-5" />
                            </div>
                            <h4 className="text-base sm:text-lg font-bold text-white">{proLimits.maxHooks} Reels y Ganchos con IA al Mes</h4>
                            <p className="text-xs sm:text-sm text-gray-300 leading-relaxed font-medium">
                              Desbloquea {proLimits.maxHooks} ganchos, guiones y {proLimits.maxCarousels} carruseles magnéticos cada mes para atraer audiencia.
                            </p>
                          </div>

                          {/* Bloque 3 Mensual */}
                          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 flex flex-col gap-2">
                            <div className="w-10 h-10 rounded-xl bg-[#FF5A1F]/10 border border-[#FF5A1F]/20 flex items-center justify-center text-[#FF5A1F] mb-1">
                              <Layers className="w-5 h-5" />
                            </div>
                            <h4 className="text-base sm:text-lg font-bold text-white">Tu ecosistema completo</h4>
                            <p className="text-xs sm:text-sm text-gray-300 leading-relaxed font-medium">
                              {proLimits.maxLandings} landings, 1 dominio propio, {proLimits.maxArticles} artículos SEO y {proLimits.maxArticles} videos de YouTube/mes.
                            </p>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Todo lo que incluye */}
                    <div className="space-y-4 pt-1">
                      <p className="text-xs sm:text-sm font-bold text-[#FF5A1F] uppercase tracking-wider font-mono">
                        TODO LO QUE INCLUYE:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3.5 text-sm sm:text-base text-gray-100">
                        {/* Columna 1 */}
                        <div className="space-y-3.5">
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span className="font-bold text-white">
                              {proLimits.maxProjects} proyectos activos simultáneos
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span className="font-bold text-white">
                              {proLimits.maxLandings} landings de captura y embudos
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span className="font-bold text-white">
                              1 dominio propio con SSL
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span className="font-bold text-white">
                              {billingPeriod === 'yearly'
                                ? `${proLimits.maxHooks} reels y ganchos con IA al mes (${proAnnualHooks}/año)`
                                : `${proLimits.maxHooks} reels y ganchos con IA cada mes`}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span className="font-bold text-white">
                              {billingPeriod === 'yearly'
                                ? `${proLimits.maxCarousels} carruseles magnéticos al mes (${proAnnualCarousels}/año)`
                                : `${proLimits.maxCarousels} carruseles magnéticos cada mes`}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span className="font-bold text-white">
                              {billingPeriod === 'yearly'
                                ? `${proLimits.maxArticles} artículos de blog SEO con IA al mes (${proAnnualArticles}/año)`
                                : `${proLimits.maxArticles} artículos de blog SEO con IA al mes`}
                            </span>
                          </div>
                        </div>

                        {/* Columna 2 */}
                        <div className="space-y-3.5">
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span>{proLimits.maxEmailSequences} secuencias de email de conversión</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span>{proLimits.maxEmailSequencesNurturing} secuencias de email de nutrición</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span>{proLimits.maxWhatsAppLaunches} lanzamientos de WhatsApp con guiones</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span className="font-bold text-white">
                              {billingPeriod === 'yearly'
                                ? `${proLimits.maxArticles} videos largos de YouTube al mes (${proAnnualYoutubeVideos}/año)`
                                : `${proLimits.maxArticles} videos largos de YouTube al mes`}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span>Academia Pro y soporte prioritario 1 a 1</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <Check className="w-5 h-5 text-[#FF5A1F] shrink-0" />
                            <span>Nuevas funcionalidades sin costo</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Botón CTA y Subtexto */}
                  <div className="pt-8 mt-8 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => handleUpgrade('pro')}
                      disabled={processing === 'pro'}
                      className="w-full py-4 sm:py-5 px-8 rounded-2xl bg-[#FF5A1F] hover:bg-[#E04E1A] text-white font-bold text-lg sm:text-xl transition-all duration-200 cursor-pointer flex items-center justify-center gap-2.5 shadow-xl shadow-[#FF5A1F]/30 hover:scale-[1.01] active:scale-[0.98]"
                    >
                      {processing === 'pro' ? (
                        <>
                          <Loader2 className="w-6 h-6 animate-spin" />
                          <span>Procesando pago seguro...</span>
                        </>
                      ) : (
                        <>
                          <span>{billingPeriod === 'monthly' ? 'Aprovechar Oferta de $39/mes' : 'Elegir Pro Anual'}</span>
                          <ArrowRight className="w-6 h-6" />
                        </>
                      )}
                    </button>
                    <p className="text-sm sm:text-base text-gray-300 text-center mt-3 font-medium">
                      {billingPeriod === 'monthly'
                        ? 'Precio promocional de $39 USD/mes (Precio regular $79/mes) · Cancela cuando quieras'
                        : 'Pago único de $297 USD/año • Equivale a $24.75/mes (¡Ahorras $651 al año - 68% OFF!)'}
                    </p>
                  </div>
                </motion.div>
              </motion.div>
            </div>

              {/* Sello de confianza (Ampliada a ancho completo max-w-[1440px] acorde al contenido) */}
              <div className="w-full max-w-[1440px] mx-auto border-t border-b border-white/10 py-7 sm:py-9 my-3 sm:my-5">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8 lg:gap-12">
                  <div className="flex items-center justify-start md:justify-center gap-4 px-3 sm:px-6">
                    <CreditCard className="w-7 h-7 sm:w-8 sm:h-8 text-white shrink-0 stroke-[1.75]" />
                    <div>
                      <p className="text-base sm:text-lg font-bold text-white tracking-tight">Pago 100% seguro con Hotmart</p>
                      <p className="text-xs sm:text-sm text-gray-400 font-medium mt-0.5">Tus datos están protegidos</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-start md:justify-center gap-4 px-3 sm:px-6 md:border-l md:border-r border-white/10">
                    <ShieldCheck className="w-7 h-7 sm:w-8 sm:h-8 text-white shrink-0 stroke-[1.75]" />
                    <div>
                      <p className="text-base sm:text-lg font-bold text-white tracking-tight">Cancela cuando quieras</p>
                      <p className="text-xs sm:text-sm text-gray-400 font-medium mt-0.5">Sin permanencias</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-start md:justify-center gap-4 px-3 sm:px-6">
                    <Headphones className="w-7 h-7 sm:w-8 sm:h-8 text-white shrink-0 stroke-[1.75]" />
                    <div>
                      <p className="text-base sm:text-lg font-bold text-white tracking-tight">Soporte real — Te ayudamos en todo el proceso</p>
                      <p className="text-xs sm:text-sm text-gray-400 font-medium mt-0.5">De emprendedores para emprendedores</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Detailed Comparison Table */}
              <div className="border border-white/10 bg-[#0d0e12] rounded-3xl p-6 sm:p-10 space-y-7 shadow-2xl max-w-[1440px] mx-auto w-full">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold tracking-wider uppercase font-mono bg-white/5 border border-white/10 text-zinc-300">
                    <Sparkles className="w-3.5 h-3.5 text-[#FF5A1F]" />
                    {/* Anterior con switch mensual: {billingPeriod === 'yearly' ? 'COMPARATIVA PRO MENSUAL VS. PRO ANUAL' : 'COMPARATIVA DETALLADA'} */}
                    <span>COMPARATIVA DETALLADA</span>
                  </div>
                  <h3 className="text-2xl sm:text-3xl lg:text-4xl font-black text-white tracking-tight">
                    {/* Anterior con plan mensual:
                    {billingPeriod === 'yearly'
                      ? 'Plan Pro Mensual vs. Plan Pro Anual'
                      : 'Plan Gratuito vs. Plan Pro Mensual ($39/mes - Oferta de Lanzamiento)'}
                    */}
                    Plan Gratuito vs. Plan Pro Anual ($297/año)
                  </h3>
                  <p className="text-sm sm:text-base text-zinc-400 font-normal leading-relaxed max-w-3xl">
                    Aprovecha tus {proLimits.maxProjects} proyectos activos, {proLimits.maxLandings} landings, {proAnnualHooks} reels y ganchos con IA al año, {proAnnualCarousels} carruseles magnéticos, {proAnnualYoutubeVideos} videos largos de YouTube y 1 dominio propio con el Plan Pro Anual (o consíguelo gratis por 12 meses con el Convenio DreamHost de ~$87).
                  </p>
                </div>

                <div className="overflow-x-auto -mx-2 sm:mx-0">
                  <table className="w-full text-left border-collapse min-w-[660px]">
                    <thead>
                      <tr className="border-b border-white/10">
                        <th className="pb-4 pt-2 px-4 text-xs font-semibold uppercase tracking-wider text-zinc-400 w-[42%]">
                          Funcionalidad
                        </th>
                        <th className="pb-4 pt-2 px-4 text-center w-[29%]">
                          <div className="space-y-0.5">
                            <span className="text-xs font-bold uppercase tracking-wider text-zinc-300 block">
                              {/* Anterior: {billingPeriod === 'yearly' ? 'Plan Pro Mensual' : 'Plan Gratuito'} */}
                              Plan Gratuito
                            </span>
                            <span className="text-[11px] font-mono text-zinc-500 font-medium block">
                              {/* Anterior: {billingPeriod === 'yearly' ? '$79 USD / mes' : '$0 USD / mes'} */}
                              $0 USD
                            </span>
                          </div>
                        </th>
                        <th className="pb-4 pt-2 px-4 text-center w-[29%]">
                          <div className="space-y-1 bg-white/[0.03] border-t border-x border-white/10 rounded-t-2xl py-3 px-3">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
                              AHORRAS $651 AL AÑO (68% OFF)
                            </span>
                            <span className="text-xs font-bold uppercase tracking-wider text-white block">
                              Plan Pro Anual
                            </span>
                            <span className="text-[11px] font-mono text-zinc-300 font-medium block">
                              $24.75 USD / mes eq. ($297/año)
                            </span>
                          </div>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-sm sm:text-[15px]">
                      {/* Comparativa anterior Pro Mensual vs. Pro Anual comentada para respaldo:
                      [
                        { feature: "Proyectos y negocios activos", col2: "3 proyectos activos", col3: "3 proyectos activos", highlightCol3: true },
                        { feature: "Reels con IA generados", col2: "30 reels al mes", col3: "360 reels con IA al año", highlightCol3: true },
                        { feature: "Dominios propios con SSL incluidos", col2: "3 dominios propios", col3: "3 dominios propios con SSL", highlightCol3: true },
                        { feature: "Artículos de blog para SEO con IA", col2: "Hasta 8 artículos al mes", col3: "Hasta 8 artículos al mes (96 al año)", highlightCol3: true },
                        { feature: "Hooks y guiones persuasivos con IA", col2: "Hasta 30 hooks al mes", col3: "Hasta 360 hooks y guiones al año", highlightCol3: true },
                        { feature: "Páginas de captación y embudos de venta", col2: "Embudos completos para 3 proyectos", col3: "Embudos completos para 3 proyectos", highlightCol3: false },
                        { feature: "Precio y facturación", col2: "$39 USD / mes ($468 al año)", col3: "$24.75 USD / mes eq. ($297 al año — Ahorras $651)", highlightCol3: true, badge: "Ahorras 68%" },
                        { feature: "Mentorías grupales y formación en vivo", col2: "Grabaciones y masterclasses", col3: "En vivo todas las semanas + grabaciones", highlightCol3: false },
                        { feature: "Catálogo y nuevos lanzamientos", col2: "Acceso mes a mes a tu selección", col3: "Pase anual continuo a todos los nichos nuevos", highlightCol3: false },
                        { feature: "Marca Blanca (Sin marca de agua)", col2: "100% Marca Blanca (3 proyectos)", col3: "100% Marca Blanca (3 proyectos)", highlightCol3: false },
                        { feature: "Integración Systeme.io y Webhooks", col2: "Incluida para 3 proyectos", col3: "Totalmente incluida para 3 proyectos", highlightCol3: false },
                        { feature: "Soporte técnico y acompañamiento", col2: "Prioritario por chat", col3: "VIP Prioritario 1 a 1 de máxima prioridad", highlightCol3: false }
                      ]
                      */}
                      {[
                        { 
                          feature: "Proyectos y negocios activos", 
                          col2: `${freeLimits.maxProjects} ${freeLimits.maxProjects === 1 ? 'proyecto activo' : 'proyectos activos'}`, 
                          col3: `${proLimits.maxProjects} proyectos activos simultáneos`,
                          highlightCol3: true
                        },
                        { 
                          feature: "Páginas de captura (Landings)", 
                          col2: `${freeLimits.maxLandings} ${freeLimits.maxLandings === 1 ? 'landing profesional' : 'landings profesionales'}`, 
                          col3: `${proLimits.maxLandings} landings profesionales y embudos`,
                          highlightCol3: true
                        },
                        { 
                          feature: "Dominio propio personalizado", 
                          col2: freeLimits.maxDomains > 0
                            ? `${freeLimits.maxDomains} ${freeLimits.maxDomains === 1 ? 'dominio propio' : 'dominios propios'}`
                            : "Subdominio compartido (0 dominios propios)", 
                          col3: "1 dominio propio con SSL",
                          highlightCol3: true
                        },
                        { 
                          feature: "Reels y ganchos con IA (Ganchos IA)", 
                          col2: `${freeLimits.maxHooks} en total`, 
                          col3: `${proLimits.maxHooks} al mes (${proAnnualHooks} al año)`,
                          highlightCol3: true
                        },
                        { 
                          feature: "Carruseles Magnéticos", 
                          col2: `${freeLimits.maxCarousels} en total`, 
                          col3: `${proLimits.maxCarousels} al mes (${proAnnualCarousels} al año)`,
                          highlightCol3: true
                        },
                        { 
                          feature: "Artículos de blog para SEO con IA", 
                          col2: `${freeLimits.maxArticles} ${freeLimits.maxArticles === 1 ? 'artículo' : 'artículos'} en total`, 
                          col3: `${proLimits.maxArticles} artículos al mes (${proAnnualArticles} al año)`,
                          highlightCol3: true
                        },
                        { 
                          feature: "Videos largos de YouTube con IA", 
                          col2: "1 video largo en total", 
                          col3: `${proLimits.maxArticles} videos largos al mes (${proAnnualYoutubeVideos} al año)`,
                          highlightCol3: true
                        },
                        { 
                          feature: "Secuencias de email de conversión", 
                          col2: freeLimits.maxEmailSequences > 0 ? `${freeLimits.maxEmailSequences}` : "—", 
                          col3: `${proLimits.maxEmailSequences} secuencias de conversión`,
                          highlightCol3: false
                        },
                        { 
                          feature: "Secuencias de email de nutrición", 
                          col2: freeLimits.maxEmailSequencesNurturing > 0 ? `${freeLimits.maxEmailSequencesNurturing}` : "—", 
                          col3: `${proLimits.maxEmailSequencesNurturing} secuencias de nutrición`,
                          highlightCol3: false
                        },
                        { 
                          feature: "Lanzamientos de WhatsApp", 
                          col2: freeLimits.maxWhatsAppLaunches > 0 ? `${freeLimits.maxWhatsAppLaunches}` : "—", 
                          col3: `${proLimits.maxWhatsAppLaunches} lanzamientos de WhatsApp`,
                          highlightCol3: false
                        },
                        { 
                          feature: "Biblioteca de productos digitales", 
                          col2: `${freeLimits.maxProjects} producto de selección inicial`, 
                          col3: "Acceso completo a todos los nichos y productos",
                          highlightCol3: false
                        },
                        { 
                          feature: "Mentorías grupales y formación en vivo", 
                          col2: "—", 
                          col3: "En vivo todas las semanas + grabaciones",
                          highlightCol3: false
                        },
                        { 
                          feature: "Sin marca de agua en páginas", 
                          col2: "Marca Aprende.Marketing visible", 
                          col3: "100% Marca Blanca personalizada",
                          highlightCol3: false
                        },
                        { 
                          feature: "Integración Systeme.io y Webhooks", 
                          col2: "—", 
                          col3: "Totalmente incluida (ventas y leads)",
                          highlightCol3: false
                        },
                        { 
                          feature: "Nivel de soporte técnico", 
                          col2: "Comunidad / Autoservicio", 
                          col3: "Soporte VIP Prioritario 1 a 1",
                          highlightCol3: false
                        }
                      ].map((row, idx, arr) => {
                        const isLast = idx === arr.length - 1;
                        return (
                          <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                            <td className="py-4 px-4 font-medium text-zinc-200">
                              {row.feature}
                            </td>
                            <td className="py-4 px-4 text-center text-zinc-400 font-normal">
                              {row.col2 === "—" ? (
                                <span className="text-zinc-600 font-medium">—</span>
                              ) : (
                                row.col2
                              )}
                            </td>
                            <td className={`py-4 px-4 text-center bg-white/[0.03] border-x border-white/10 ${
                              isLast ? 'border-b rounded-b-2xl' : ''
                            }`}>
                              <span className={`font-medium ${
                                row.highlightCol3 
                                  ? 'text-white font-semibold' 
                                  : 'text-zinc-200'
                              }`}>
                                {row.col3}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-white/10">
                  <p className="text-xs sm:text-sm text-zinc-400">
                    {billingPeriod === 'yearly'
                      ? '✓ Incluye garantía de satisfacción, acceso inmediato a tus 3 proyectos y cancelación en 1 clic.'
                      : '✓ Sin contratos de permanencia. Cancela o cambia de plan en cualquier momento.'}
                  </p>
                  <button
                    onClick={() => handleUpgrade('pro')}
                    disabled={!!processing}
                    className="w-full sm:w-auto px-6 py-3 rounded-xl bg-gradient-to-r from-[#FF5A1F] to-[#FF7A00] text-white font-bold text-sm hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2 shadow-lg shadow-[#FF5A1F]/20 cursor-pointer"
                  >
                    <span>
                      {billingPeriod === 'yearly'
                        ? 'Desbloquear Plan Anual ($24.75/mes eq.)'
                        : 'Desbloquear Plan Pro ($39/mes)'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* 4. Help desk FAQs Accordion */}
              <div className="space-y-6 max-w-[1440px] mx-auto w-full">
                <h3 className="text-2xl md:text-3xl font-black text-white tracking-tight">Preguntas frecuentes</h3>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[
                    {
                      q: "¿Cómo puedo obtener 1 año de Plan PRO + sesión 1-a-1 por ~$87 USD?",
                      a: "Gracias a nuestro convenio oficial con DreamHost, cuando adquieres tu hosting y dominio por 2 años (~$87 USD pago único) con nuestro enlace, DreamHost nos paga una comisión. En lugar de cobrarte $297/año por Aprende.Marketing, dejamos que ellos nos paguen y te activamos 12 meses de Plan PRO + una sesión personalizada 1-a-1 sin costo adicional."
                    },
                    /* FAQs anteriores con Plan Mensual comentadas para respaldo:
                    { 
                      q: "¿Cuál es la diferencia entre el Plan Mensual y el Plan Anual?", 
                      a: "El Plan Mensual ($39/mes en oferta) te permite gestionar hasta 3 proyectos o nichos activos con 30 reels con IA al mes para tus proyectos, 3 dominios propios y hasta 8 artículos de blog al mes. El Plan Anual ($297/año, equivalente a sólo $24.75/mes) te da acceso a 3 proyectos activos, 360 reels con IA al año, 3 dominios propios con SSL, hasta 8 artículos de blog al mes (96 al año) y un ahorro masivo de $651 al año (68% OFF)." 
                    },
                    { 
                      q: "¿Puedo desbloquear más de un proyecto en el Plan Mensual?", 
                      a: "¡Sí! Tanto el Plan Mensual como el Anual te permiten gestionar hasta 3 negocios digitales activos simultáneamente con sus propios dominios y embudos. El Plan Anual te otorga 360 reels con IA al año con el máximo descuento." 
                    },
                    */
                    {
                      q: "¿Cuántos proyectos y recursos puedo desbloquear en el Plan PRO Anual?",
                      a: `El Plan PRO Anual ($297/año, o incluido por 12 meses con el Convenio DreamHost de ~$87) te permite gestionar hasta ${proLimits.maxProjects} proyectos activos simultáneos con ${proLimits.maxLandings} landings, 1 dominio propio con SSL, ${proLimits.maxHooks} reels y ganchos con IA al mes (${proAnnualHooks} al año), ${proLimits.maxCarousels} carruseles magnéticos al mes (${proAnnualCarousels} al año), ${proLimits.maxArticles} artículos SEO al mes (${proAnnualArticles} al año), ${proLimits.maxArticles} videos largos de YouTube al mes (${proAnnualYoutubeVideos} al año), ${proLimits.maxEmailSequences} secuencias de email de conversión, ${proLimits.maxEmailSequencesNurturing} de nutrición y ${proLimits.maxWhatsAppLaunches} lanzamientos de WhatsApp.`
                    },
                    { 
                      q: "¿Puedo cancelar cuando quiera?", 
                      a: "Sí, totalmente sin permanencias forzadas. Mantendrás todas las funciones Pro de tus proyectos hasta finalizar el periodo anual que ya hayas abonado." 
                    },
                    { 
                      q: "¿Necesito conocimientos técnicos para publicar?", 
                      a: "No. La plataforma incluye plantillas maestras prediseñadas, integración con un clic para tus hotlinks, automatizaciones listas y soporte prioritario para asistirte." 
                    }
                  ].map((faq, idx) => {
                    const isFaqOpen = openFaq === idx;
                    return (
                      <div 
                        key={idx}
                        onClick={() => setOpenFaq(isFaqOpen ? null : idx)}
                        className="border border-white/5 bg-[#0c0c0e] hover:bg-[#121216] p-6 rounded-2xl cursor-pointer transition-all space-y-3.5 select-none"
                      >
                        <div className="flex justify-between items-center gap-4">
                          <h4 className="text-sm font-bold text-white tracking-tight flex-1">{faq.q}</h4>
                          <div className={`p-1 rounded-lg bg-white/5 text-gray-400 transition-transform duration-300 ${isFaqOpen ? 'rotate-180 text-[#FF5A1F]' : ''}`}>
                            <ChevronDown className="w-4 h-4" />
                          </div>
                        </div>
                        
                        <AnimatePresence initial={false}>
                          {isFaqOpen && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.2 }}
                              className="overflow-hidden"
                            >
                              <p className="text-xs text-gray-400 leading-relaxed font-semibold pt-2 border-t border-white/5">
                                {faq.a}
                              </p>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 5. Clean footer logos block */}
              <div className="border-t border-white/5 pt-8 flex flex-col md:flex-row justify-between items-center gap-6 text-center md:text-left mb-10">
                <div className="flex gap-4 items-center">
                  <div className="w-10 h-10 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 rounded-xl flex items-center justify-center shrink-0 shadow-md">
                    <Lock className="w-5 h-5" />
                  </div>
                  <div>
                    <h5 className="text-sm font-extrabold text-white tracking-tight">Pago 100% seguro</h5>
                    <p className="text-xs text-gray-500 mt-0.5 font-semibold">Tus datos y pagos están protegidos con cifrado de nivel bancario.</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 bg-white/[0.01] border border-white/5 p-2 rounded-2xl">
                  {["Visa", "Mastercard", "American Express", "Hotmart Seguro"].map((brand, bIdx) => (
                    <span 
                      key={bIdx} 
                      className="text-[10px] font-black text-gray-400 uppercase bg-black/40 px-3 py-1.5 rounded-lg font-mono border border-white/5 shadow-inner"
                    >
                      {brand}
                    </span>
                  ))}
                </div>
              </div>

            </>
          )}

        </main>
      </motion.div>
    </div>
  );
};
