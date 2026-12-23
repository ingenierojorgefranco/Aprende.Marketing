
////////// Actualización: Definición de tipos para el Feed de Noticias del Dashboard - 24/05/2024 16:45 //////////
export interface DashboardNews {
    id: string;
    title: string;
    content: string;
    date: string;
    iconType: 'update' | 'tip' | 'ia';
}

export interface MasterStepVideo {
  id: string;
  stepNumber: number;
  sectionKey?: string;
  type: 'Principal' | 'Complementario';
  title: string;
  subtitle?: string;
  duration: string;
  videoUrl: string;
  posterImage?: string;
  positionOrder?: number;
  isActive?: boolean;
  is_active?: boolean;
}
////////// Fin de actualización - 24/05/2024 16:45 /////////

/* */ /* Actualización: Definición de interfaces para el sistema de Email Marketing con persistencia - 24/06/2024 16:20 */
export interface EmailSequence {
  id: string;
  userId: string;
  projectId: string;
  projectName: string;
  name: string;
  status: 'activa' | 'borrador';
  tagName: string;
  type?: 'conversion' | 'nurturing';
  createdAt: Date;
  generatedDays: number[];
}

export interface EmailMessage {
  id: string;
  sequenceId: string;
  dayIndex: number;
  subject: string;
  pilarType: string;
  purpose: string;
  contentHtml: string;
  isGenerated: boolean;
  type: 'conversion' | 'nurturing';
  createdAt?: Date | string;
  redirectType?: 'landing' | 'hotlink' | 'external' | 'lead_magnet';
  redirectUrl?: string;
}
/* Fin de actualización - 24/06/2024 16:20 */

////////// Actualización: Interfaces para WhatsApp Lanzamientos (Tabla Única con JSON) - 10/06/2025 11:00 //////////
export interface WhatsAppLaunchMessage {
  id: string; // wl1 a wl14
  name: string;
  momentText: string;
  objective: string;
  pilarType: string; // Nuevo: Pilar estratégico del momento
  purpose: string;   // Nuevo: Propósito detallado para la IA
  content: string;
  isGenerated: boolean;
}

export interface WhatsAppLaunch {
  id: string;
  userId: string;
  projectId: string;
  projectName: string;
  name: string;
  status: 'activa' | 'borrador';
  createdAt: Date;
  messages: WhatsAppLaunchMessage[]; // Inmerso en data_json
  launchDate?: Date | string; // Añadido: Fecha de lanzamiento persistente
  launchTime?: string; // Nuevo: Hora del lanzamiento (HH:mm)
}
////////// Fin de actualización - 10/06/2025 11:00 //////////

////////// Actualización: Interfaz para Tickets de Soporte - 12/06/2025 //////////
export interface SupportTicket {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  itemName: string;
  reason: string;
  status: 'pending' | 'resolved';
  createdAt: string;
}
////////// Fin de actualización //////////

/* Actualización: Interfaz para el nuevo sistema dinámico de Hooks de Atracción - 01/01/2026 */
export interface ProjectHook {
  id: string;
  projectId: string;
  masterHookId?: string;
  title: string;
  reelTitle?: string; // New: Specific title for the reel/video
  psychologicalStrategy: string;
  landingPageUrl?: string;
  contentJson: any;
  isGenerated: boolean;
  isActive?: boolean;
  isUnlocked?: boolean; // Added dynamically for library status
  createdAt?: string;
  updatedAt?: string;
}
/* Fin de actualización */

/* Actualización: Interfaz para el nuevo sistema dinámico de Carruseles Magnéticos - 28/09/2026 */
export interface ProjectCarousel {
  id: string;
  projectId: string;
  masterCarouselId?: string;
  title: string;
  psychologicalStrategy: string;
  landingPageUrl?: string;
  contentJson: any;
  isGenerated: boolean;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}
/* Fin de actualización */

export enum ViewState {
  PUBLIC_HOME = 'PUBLIC_HOME',
  LOGIN = 'LOGIN',
  DASHBOARD = 'DASHBOARD',
  GENERATOR = 'GENERATOR',
  EDITOR = 'EDITOR',
  PREVIEW_PAGE = 'PREVIEW_PAGE',
  WHATSAPP = 'WHATSAPP',
  EMAIL_MARKETING = 'EMAIL_MARKETING',
  MY_PAGES = 'MY_PAGES',
  COPY_PRO = 'COPY_PRO',
  ARTICLE_CREATOR = 'ARTICLE_CREATOR',
  ARTICLES_LIST = 'ARTICLES_LIST'
}

export interface PlanFeatures {
  whatsappBot: boolean;
  blogGenerator: boolean;
  emailMarketing: boolean;
  removeBranding: boolean;
  emailStrategy: boolean; // Nueva feature: Secuencia 7 días
  evergreenStrategy: boolean; // Nueva feature: Secuencia 30 días
}

export interface PlanLimits {
  planName: 'free' | 'starter' | 'pro' | 'max' | 'custom' | string;
  planDisplayName?: string;
  planSlug?: string;
  periodicity?: string; // 'Mensual' | 'Anual'
  price?: number;
  planDays?: number;
  startDate?: string;
  renewalDate?: string;
  cycleStartDate?: string;
  cycleEndDate?: string;
  daysUntilRenewal?: number;
  monthlyCycle?: {
    cycleStart: string;
    cycleEnd: string;
    renewalDate: string;
    daysLeft: number;
  };
  subscriptionDetails?: {
    planName: string;
    planSlug: string;
    periodicity: string;
    price: number;
    planDays: number;
    startDate: string;
    renewalDate: string;
    status: string;
  };
  maxProjects: number;
  maxLandings: number;
  maxDomains: number; // Nuevo límite de dominios
  maxArticles: number; // Actualizado a obligatorio
  maxEmailSequences: number; // Nuevo límite solicitado
  maxEmailSequencesNurturing: number; // Nuevo límite para nutrición
  maxWhatsAppLaunches: number; // Nuevo límite añadido para control de cuotas
  maxHooks: number; // Nuevo: Límite de Hooks de Atracción
  maxCarousels?: number; // Nuevo: Límite de Carruseles Magnéticos
  features: PlanFeatures;
  annual?: Partial<PlanLimits>; // Límites específicos para suscripción anual dentro del mismo plan
  allActivePlans?: string[]; // Nuevo: Lista de todos los planes activos del usuario
  projectLimits?: Record<string, PlanLimits>; // Nuevo: Mapa de límites específicos por proyecto
  fromCache?: boolean; // Nuevo: Indicador de si los datos vienen de caché
}

// NEW: Database Plan Structure
export interface Plan {
  id: string;
  name: string;
  slug: string; // e.g. 'starter', 'pro'
  description: string;
  priceMonthly: number;
  priceAnnual?: number;
  currency: string;
  stripePriceId?: string; // NEW: Dynamic ID for Stripe
  ////////// Se añade hotmartId a la interfaz Plan para soporte de Hotmart - 24/05/2025 10:30 //////////
  hotmartId?: string;
  hotmartOffer?: string;
  hotmartCheckoutMode?: string;
  // Campos para Hotmart - Plan / Oferta Anual
  hotmartIdAnnual?: string;
  hotmartOfferAnnual?: string;
  hotmartCheckoutModeAnnual?: string;
  limitsConfig: PlanLimits;
  uiFeatures: string[]; // List of strings for the pricing card bullets
  isActive: boolean;
  isRecommended: boolean;
}

// NEW: User Subscription Type for Admin Management
export interface UserSubscription {
    id: string;
    userId: string;
    planId: string;
    planName: string;
    planSlug: string;
    periodicity?: string;
    price?: number;
    planDays?: number;
    startDate?: string | Date;
    renewalDate?: string | Date;
    status: 'active' | 'inactive' | 'canceled' | 'pending_cancellation' | 'replaced';
    createdAt: string | Date;
    nextBillingAt?: string | Date;
    amount?: number;
    currency?: string;
    trackingParams?: Record<string, any>;
}

export interface AttributionTouch {
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  utm_content?: string | null;
  utm_term?: string | null;
  utm_id?: string | null;
  campaign_id?: string | null;
  adgroup_id?: string | null;
  ad_id?: string | null;
  gclid?: string | null;
  gbraid?: string | null;
  wbraid?: string | null;
  fbclid?: string | null;
  landing_page?: string | null;
  referrer_domain?: string | null;
  visited_at?: string | null;
}

export interface UserAttribution {
  id: number;
  userId: string | number;
  acquisitionChannel: string;
  acquisitionChannelLabel: string;
  firstTouchChannel: string;
  firstTouchChannelLabel: string;
  lastTouchChannel: string;
  lastTouchChannelLabel: string;
  lastPaidTouchChannel?: string | null;
  lastPaidTouchChannelLabel?: string | null;
  consentStatus: 'granted' | 'denied' | 'pending' | 'unknown' | string;
  consentUpdatedAt?: string | null;
  consentPolicyVersion?: string | null;
  revokedAt?: string | null;
  firstTouch: AttributionTouch;
  lastPaidTouch?: AttributionTouch | null;
  lastTouch: AttributionTouch;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type AttributionDiagnosticState =
  | 'captured'
  | 'no_consent'
  | 'no_attribution'
  | 'persistence_error'
  | 'legacy_user';

export interface AttributionDiagnostic {
  state: AttributionDiagnosticState;
  label: string;
  description: string;
  errorCode?: string | null;
  recordedAt?: string | null;
}

export interface AdminUserAttributionResponse {
  attribution: UserAttribution | null;
  diagnostic: AttributionDiagnostic;
}

export interface CommercialActivityMilestone {
  key:
    | 'user_registered'
    | 'survey_completed'
    | 'first_project'
    | 'first_strategy_configured'
    | 'first_landing_created'
    | 'first_reel_generated'
    | 'first_carousel_generated'
    | 'first_article_generated'
    | 'free_plan_limit_reached'
    | 'personalized_support_accessed'
    | 'pro_activated'
    | string;
  label: string;
  completed: boolean;
  occurredAt: string | null;
  detail: string | null;
  meta?: Record<string, any> | null;
  origin: 'tracked' | 'existing_table' | null;
}

export interface UserCommercialActivity {
  userId: string;
  stage: {
    code: string;
    label: string;
  };
  progress: {
    completedMilestones: number;
    totalMilestones: number;
  };
  milestones: CommercialActivityMilestone[];
  counts: {
    projects: number;
    landings: number;
    generatedReels: number;
    generatedCarousels: number;
    generatedArticles: number;
    freePlanLimitHits: number;
    personalizedSupportHits: number;
  };
  proActivation: {
    isActivePro: boolean;
    activatedAt: string | null;
    source: 'hotmart' | 'stripe' | 'admin_manual' | 'other_or_legacy' | null;
    sourceLabel: string | null;
    planSlug: string | null;
    note: string | null;
    isConfirmedSale: false;
    disclaimer: string;
  };
  lastRelevantActivity: {
    at: string | null;
    type: string | null;
    label: string;
  };
  hasDedicatedRecord: boolean;
  updatedAt: string | null;
}

export interface AdminUserCommercialActivityResponse {
  commercialActivity: UserCommercialActivity | null;
}

export type DreamhostVerificationStatus = 'unverified' | 'verified' | 'rejected';
export type DreamhostCommissionStatus = 'pending' | 'approved' | 'paid' | 'cancelled';

export interface DreamhostOperation {
  id: number;
  userId: string;
  referralCode: string;
  reportedPurchaseDate: string | null;
  externalTransactionId: string | null;
  estimatedCommission: number | null;
  actualCommission: number | null;
  currency: string;
  purchaseVerificationStatus: DreamhostVerificationStatus;
  purchaseVerificationLabel: string;
  commissionStatus: DreamhostCommissionStatus;
  commissionStatusLabel: string;
  approvedAt: string | null;
  paidAt: string | null;
  proActivationLinked: boolean;
  proSubscriptionId: number | null;
  proActivationNote: string | null;
  notes: string | null;
  isCountedAsCollectedRevenue: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DreamhostOperationPayload {
  referralCode?: string;
  reportedPurchaseDate?: string | null;
  externalTransactionId?: string | null;
  estimatedCommission?: number | string | null;
  actualCommission?: number | string | null;
  currency?: string;
  purchaseVerificationStatus?: DreamhostVerificationStatus;
  commissionStatus?: DreamhostCommissionStatus;
  approvedAt?: string | null;
  paidAt?: string | null;
  proActivationLinked?: boolean;
  proSubscriptionId?: number | string | null;
  proActivationNote?: string | null;
  notes?: string | null;
}

export interface UserCommercialTracking {
  userId: string;
  profile: {
    whatsappExternalId: string | null;
    whatsappLinkedAt: string | null;
    whatsappPendingAssignment: boolean;
    referralCode: string | null;
    referralCreatedAt: string | null;
    previousReferralCodes: string[];
    affiliateLink: string | null;
    affiliateBaseUrl: string;
    affiliateSubParam: string;
    affiliateOpaqueParam: string;
    affiliateWhatsappPlaceholder: string;
    affiliateCompatibilityNote: string;
    commercialNote: string | null;
    updatedAt: string | null;
  };
  attributionSummary: {
    hasAttribution: boolean;
    acquisitionChannel: string;
    acquisitionChannelLabel: string;
    lastPaidTouchChannel: string | null;
    lastPaidTouchChannelLabel: string | null;
    campaign: string | null;
    adIdentifier: string | null;
    consentStatus: string;
    revokedAt: string | null;
  };
  proContext: {
    isActivePro: boolean;
    activatedAt: string | null;
    source: string | null;
    sourceLabel: string | null;
    planSlug: string | null;
    autoActivationDisabledNote: string;
    subscriptions: {
      id: number;
      planSlug: string;
      planName: string;
      periodicity: string | null;
      status: string;
      startDate: string | null;
    }[];
  };
  summary: {
    counts: {
      total: number;
      verified: number;
      unverified: number;
      rejected: number;
      pending: number;
      approved: number;
      paid: number;
      cancelled: number;
      proLinked: number;
    };
    byCurrency: {
      currency: string;
      collectedRevenue: number;
      approvedPendingPayout: number;
      pendingEstimated: number;
      cancelledEstimated: number;
    }[];
    revenuePolicyNote: string;
  };
  operations: DreamhostOperation[];
}

export interface AdminUserCommercialTrackingResponse {
  tracking: UserCommercialTracking | null;
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role?: 'admin' | 'user';
  planLimits?: PlanLimits;
  planId?: string; // NEW: Global plan ID for the user (legacy or base)
  planSlug?: string; // NEW: Global plan slug
  maxHooks?: number; // New: Individual hook limit override
  avatarUrl?: string; // New
  birthDate?: string; // New
  createdAt?: Date | string;   // New
  created_at?: string;
  lastLoginAt?: Date | string;
  last_login_at?: string;
  customRedirectUrl?: string; // New: User specific redirect
  survey_json?: any;
  main_goal?: string;
  experience_level?: string;
  budget_range?: string;
  main_obstacle?: string;
  createdsurvey_at?: string;
  updatedsurvey_at?: string;
  niche?: string;
  urgency_level?: string;
  systemio_registrado?: boolean | number;
  hasProPlan?: boolean;
  hasOpaqueDreamhostLink?: boolean;
  commercialRowStatus?: 'pro' | 'opaque_link' | 'normal';
}

// NEW: System Log Type
export interface SystemLog {
    id: string;
    user_id: string | null;
    user_name: string;
    action_type: string;
    entity_type: string | null;
    entity_id: string | null;
    details: string | null; // JSON String
    created_at: string;
}

// NEW: User Usage Stats
export interface UserUsageStats {
    projects: number;
    landings: number;
    articles: number;
    hooks: number; // Nuevo: Conteo de ganchos creados
}

// --- CRM TYPES ---
export type CRMStatus = 'new' | 'contacted' | 'interested' | 'closed' | 'lost';
export type CRMInterest = 'cold' | 'warm' | 'hot';

export interface CRMContact {
    id: string;
    pageId?: string; // ID de la landing page de origen (opcional)
    pageSlug?: string; // Slug de la landing page para enlaces públicos
    name: string;
    email: string;
    phone?: string;
    country?: string;
    address?: string;
    source: string; // Landing Page Name or 'Manual'
    status: CRMStatus;
    interestLevel: CRMInterest;
    lastContactedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

export interface CRMActivity {
    id: string;
    contactId: string;
    type: 'note' | 'status_change' | 'system' | 'lead_submission';
    content: string;
    createdAt: Date;
}

export type ColorPalette = 
  | 'modern-blue' 
  | 'elegant-purple' 
  | 'energetic-orange' 
  | 'nature-green' 
  | 'dark-luxury'
  | 'ocean-teal'
  | 'crimson-red'
  | 'corporate-slate'
  | 'gold-prestige'
  | 'minimal-mono';

export type StructureType = 
  | 'classic-sales'       // Estilo clásico: Hero -> Beneficios -> Contenido
  | 'vsl-focused'         // Video Sales Letter: Headline -> Video grande -> CTA
  | 'webinar-funnel'      // Registro Webinar: 2 Columnas (Info izq, Form der)
  | 'minimal-capture';    // Captura minimalista: Centrado, poco texto, foco en form

export type DestinationType = 'form' | 'whatsapp' | 'external_url';

export interface DestinationConfig {
  type: DestinationType;
  url?: string;
  whatsappPhone?: string;
  whatsappMessage?: string;
}

export interface ThankYouPageConfig {
  // General
  showSocials?: boolean;
  ctaLink?: string;

  // Hero
  progressBarText?: string;
  greenBadgeText?: string;
  headline?: string;
  subheadline?: string;

  // Step 1
  step1Title?: string;
  step1Desc?: string;
  step1Warning?: string;
  step1Subject?: string;

  // Step 2
  step2Title?: string;
  step2Desc?: string;
  step2Badge?: string;
  step2BonusTitle?: string;
  step2BonusValue?: string;

  // Offer / Book
  offerTopTitle?: string;
  offerHeadline?: string;
  offerDescription?: string;
  bookTitle?: string;
  bookSubtitle?: string;
  bookFooter?: string;
  offerPriceRegular?: string;
  offerPriceFree?: string;
  offerBadge?: string;
  
  // Lists & CTA
  offerBullets?: string[];
  ctaButtonText?: string;

  // Extra Sections
  learningTitle?: string;
  learningSubtitle?: string;
  learningItems?: Array<{ title: string; description: string }>;
  
  socialTitle?: string;
  socialSubtitle?: string;
  socialCountText?: string;
  socialItems?: Array<{ name: string; location: string; text: string }>;
  
  faqTitle?: string;
  faqItems?: Array<{ question: string; answer: string }>;

  // Lead Magnet específico seleccionado para la página de gracias
  leadMagnetName?: string;
  leadMagnetUrl?: string;
  leadMagnetImageUrl?: string;
  leadMagnetDescription?: string;
  leadMagnetDescriptionTitle?: string;

  // NUEVO DISEÑO: Masterclass en Video + Formación + WhatsApp + Onboarding
  headerLogoText?: string;
  headerLogoIcon?: string;
  emailNotificationText?: string;

  // Sección 1: Clase Gratuita (Video)
  videoBadge?: string;
  videoTitle?: string;
  videoSubtitle?: string;
  videoUrl?: string;
  videoPosterUrl?: string;
  videoDuration?: string;
  videoNoticeText?: string;

  // Sección 1 (Inferior): Formación Completa / Upsell
  upsellTitle?: string;
  upsellSubtitle?: string;
  upsellProductName?: string;
  upsellInstructorName?: string;
  upsellInstructorTitle?: string;
  upsellBullets?: string[];
  upsellButtonText?: string;
  upsellButtonUrl?: string;
  upsellImageUrl?: string;

  // Sección 2: Regalo Adicional (WhatsApp + Guía)
  whatsappBadge?: string;
  whatsappTitle?: string;
  whatsappSubtitle?: string;
  whatsappGuideTitle?: string;
  whatsappGuideBullets?: string[];
  whatsappButtonText?: string;
  whatsappGuideImageUrl?: string;

  // Sección 3: Onboarding "¿Qué ocurre ahora?"
  stepsTitle?: string;
  stepsSubtitle?: string;
  stepsItems?: Array<{ number: number; title: string; desc: string; icon?: string }>;

  // Footer personalizado
  footerTagline?: string;
  
  // Legacy fields fallback
  ctaText?: string; 
}

// Structure for the AI generated landing page
export interface GeneratedPageContent {
  palette: ColorPalette;
  structure: StructureType;
  destination: DestinationConfig; // Configuration for where the button leads
  targetAudience?: string;
  
  // New specific fields for better UX
  brandName?: string; // Visible name next to logo
  brandIcon?: string; // Icon name for the brand/logo
  topTagline?: string; // e.g. "🔥 Clase Gratuita Online - Uñas"
  navCta?: string; // Short CTA for navbar e.g. "Reservar Cupo"
  navLinks?: Array<{ label: string; href: string }>; // Editable menu items
  testimonialTitle?: string; // e.g. "Ellas ya cambiaron su historia:"
  testimonialSubtitle?: string; // e.g. "Ellas ya dieron el paso..."
  avatarImages?: string[]; // Array of avatar images from project strategy
  closingOfferText?: string; // New: Text above the final CTA e.g. "Quedan pocos cupos..."
  logoSvg?: string; // AI Generated SVG Logo string

  // New section for capture form details
  capture?: {
    timerLabel?: string;
    timerDuration?: number; // in minutes
    cardTitle?: string;
    cardDesc?: string;
    helpText?: string;
    guaranteeText?: string;
    socialProofLabel?: string;
    securityText?: string;
  };

  hero: {
    headline: string;
    subheadline: string;
    ctaText: string;
    heroImage?: string; // URL for the hero image/video cover
    videoUrl?: string; // New: Actual video URL (YouTube, Vimeo, MP4)
    videoTitle?: string; // Title inside the image card e.g. "Clase Gratuita: Estrategia Exclusiva"
    videoDuration?: string; // e.g. "Duración: 45 Minutos"
    spotsLeft?: string; // e.g. "¡Quedan 7 cupos!"
    socialProofCount?: string; // e.g. "2,458"
  };
  testimonials: Array<{
    name: string;
    location?: string; // New: City/Country
    text: string;
    rating: number;
    image?: string; // New: Custom photo URL
  }>;
  intro: {
    title: string;
    description: string;
    imageUrl?: string; // New independent image field
  };
  benefits: {
    title: string;
    subtitle?: string; // e.g. "Recibe el arsenal completo..."
    items: Array<{ 
      title: string; 
      description: string;
      icon?: string; // Icon name e.g. 'DollarSign'
      color?: string; // Color name e.g. 'blue', 'green'
    }>;
  };
   whatYouWillLearn: {
    title: string;
    items: {
      title: string;
      description: string;
      points: string[];
      icon?: string;
    }[];
  };
  faq: Array<{
    question: string;
    answer: string;
  }>;
  instructor: {
    title?: string; // New: "Conoce a tu Mentor"
    name: string;
    bio: string;
    imageUrl?: string;
    // New editable fields for badges
    badgeText?: string; // "Top Rated"
    badgeSubtext?: string; // "Mentor 2024"
    statsStudents?: string; // "5k+ Alumnos"
    statsRating?: string; // "4.9/5 Rating"
  };
  footer: {
    copyright: string;
    contact: string;
    socials?: {
      facebook?: string;
      instagram?: string;
      twitter?: string;
    }
  };
  thankYouMessage: string;
  redirectUrl: string;
  
  // NEW: Configuration for the Thank You Page
  thankYouPage?: ThankYouPageConfig;
}

export interface LandingPage {
  id: string;
  shortCode?: string;
  short_code?: string;
  name: string;
  niche: string;
  goal: string;
  isPublished: boolean;
  subdomain: string;
  customDomain?: string; // New: Supports custom domains
  projectId?: string; // NEW: Linked Project ID
  projectName?: string; // NEW: Project Name for UI
  project?: Project; // NEW: Pre-loaded project data for public views
  content: GeneratedPageContent;
  createdAt: Date;
  visits: number;
  conversions: number;
  whatsappClicks?: number;
  whatsapp_clicks?: number;
  user_id?: string;
}

export interface Article {
  id: string;
  projectId?: string; // NEW: Linked Project ID
  masterArticleId?: string; // NEW: Reference to master article
  projectName?: string; // NEW: Project Name for UI
  pageId?: string; // Link to a landing page
  pageName?: string; // Name of linked page
  pageSubdomain?: string; // Subdomain/Slug of the linked page for URL construction
  title: string;
  slug: string;
  description: string;
  contentHtml: string;
  featuredImage?: string;
  keyword: string;
  seoScore: number;
  metaTitle?: string;
  metaDescription?: string;
  psychologicalStrategy?: {
    focus: string;
    keyword: string;
    searchVolume: string;
    searchIntent?: string;
    targetUrl: string;
  };
  status: 'published' | 'draft' | 'scheduled';
  isGenerated?: boolean;
  isUnlocked?: boolean;
  isActive?: boolean;
  unlockedAt?: string | Date;
  publishedAt: Date;
  createdAt: Date;
  updatedAt?: Date | string;
}

export interface Lead {
  id: string;
  name: string;
  email: string;
  sourcePage: string;
  date: string;
  synced: boolean;
}

export interface WhatsAppMessage {
  id: string;
  sender: 'user' | 'agent' | 'bot';
  text: string;
  timestamp: Date;
}

export interface WhatsAppContact {
  id: string;
  name: string;
  phone: string;
  messages: WhatsAppMessage[];
  botEnabled: boolean;
  lastMessage: string;
  unreadCount: number;
}

// --- PROJECT SYSTEM TYPES ---

export interface AffiliateLink {
  label: string; // e.g. "Checkout Principal", "Webinar"
  url: string;
}

/* */ /* Actualización: Enriquecimiento de la interfaz StrategyJSON con campos de manifestación diaria y razón emocional para mejorar el copywriting de la IA - 15/06/2024 18:50 */
// NEW: Strategy JSON Structure (Legacy/Simple IA Gen)
export interface StrategyJSON {
  avatar: {
    name: string;
    age: string;
    occupation: string;
    story: string;
    frustrations: string[];
    desires: string[];
    daily_manifestation: string; // Nuevo: Cómo se ve el dolor en el día a día
    emotional_reason: string;    // Nuevo: El para qué emocional de su deseo
  };
  psychology: {
    emotionalTriggers: string[];
    objections: string[];
    falseBeliefs: string[];
  };
  funnel: {
    leadMagnetIdea: string;
    tripwireIdea: string;
    coreOfferPitch: string;
    funnelSteps: string[];
  };
  assets: {
    emailSequence: Array<{ subject: string; body: string; delay: string }>;
    whatsappScripts: Array<{ scenario: string; script: string }>;
    adCopies: Array<{ platform: string; headline: string; body: string }>;
  };
}
/* Fin de actualización - 15/06/2024 18:50 */

/* */ /* Actualización: Ajuste de la interfaz Project para centralizar shortDescription dentro de la estrategia (strategy_json), eliminando su uso como columna independiente - 25/06/2024 11:30 */
export interface Project {
  id: string;
  name: string; // e.g. "Curso de Uñas Pro"
  masterName?: string;
  niche: string; // e.g. "Belleza / Manicure"
  description: string; // Internal description
  shortDescription?: string; // */ Sigue presente para el frontend, pero poblado desde el JSON - 25/06/2024 11:30
  targetAudience: string; // "Mujeres de 25-40 años que quieren emprender"
  brandTone: string; // "Amigable, Profesional, Urgente"
  productName: string; // "Masterclass Uñas Perfectas"
  
  // New fields for conversational AI and financial tracking
  salesPageUrl?: string;
  fullPrice?: number;
  commissionRate?: number;
  leadMagnetType?: string;
  leadMagnetUrl?: string; // */ Se añade para almacenar el enlace del regalo - 11/03/2025 15:45
  digitalProductUrl?: string; // Nuevo: URL del producto digital de Hotmart
  whatsappGroupUrl?: string; // Nuevo: Enlace del grupo de WhatsApp para la página de gracias
  whatsapp_group_url?: string;
  
  // Strategy Assets
  mainGoal: string; // "Venta Directa"
  painPoints: string[]; // ["No tienen tiempo", "Cursos caros", "Miedo a empezar"]
  keyBenefits: string[]; // ["Certificado Incluido", "Acceso de por vida", "Baja inversión"]
  
  affiliateLinks: AffiliateLink[]; // Centralized links
  selectedHotlinkUrl?: string; // Hotlink seleccionado para el botón de la página de gracias
  thankYouPageConfig?: any; // Configuración de página de gracias del proyecto
  
  planId?: string; // NEW: Plan ID assigned to this specific project
  planSlug?: string; // NEW: Plan slug assigned to this specific project
  isBlocked?: boolean; // NEW: Status for project blocking based on slots
  limitsConfig?: PlanLimits; // NEW: Specific limits for this project
  isActive?: boolean; // NEW: Status of the project plan
  
  hotmart_rating?: string;
  hotmart_temperature?: string;
  hotmart_blueprint?: string;
  hotmartRating?: string;
  hotmartTemperature?: string;
  hotmartBlueprint?: string;
  
  strategy_json?: StrategyJSON | any; // Updated to accept both types
  multimedia_json?: {
    heroImages?: string[];
    videoUrls?: string[];
    descriptiveImages?: string[];
    instructorImage?: string;
    whatsappGroupUrl?: string;
    instructor?: {
      name?: string;
      bio?: string;
      title?: string;
      statsStudents?: string;
      statsRating?: string;
    };
    leadMagnets?: { 
      name: string; 
      url: string; 
      imageUrl?: string; 
      description?: string; 
      fromMaster?: boolean;
    }[];
    thankYouPage?: {
      videoUrl?: string;
      videoTitle?: string;
      videoSubtitle?: string;
      videoPosterUrl?: string;
      videoDuration?: string;
      videoNoticeText?: string;
      upsellTitle?: string;
      upsellSubtitle?: string;
      upsellProductName?: string;
      upsellImageUrl?: string;
      upsellBullets?: string[];
      upsellButtonText?: string;
      upsellButtonUrl?: string;
      whatsappBadge?: string;
      whatsappTitle?: string;
      whatsappSubtitle?: string;
      whatsappGuideTitle?: string;
      whatsappGuideBullets?: string[];
      whatsappButtonText?: string;
      whatsappGuideImageUrl?: string;
    };
  };
  
  createdAt: Date;
  ////////// Actualización: Campos para el sistema de Proyectos Maestros - 05/03/2025 10:00 //////////
  isMaster?: boolean;
  isUnlocked?: boolean;
  masterParentId?: string; // Nuevo: Referencia al proyecto maestro original
  ////////// Fin de actualización - 05/03/2025 10:00 //////////
}
/* Fin de actualización - 25/06/2024 11:30 */

// --- COURSE SYSTEM TYPES (LMS) ---

export interface CourseLesson {
  id: string;
  title: string;
  duration: string;
  video_url: string;
  description: string;
  learning_points: string[];
  cta_title?: string;
  cta_url?: string;
  is_published?: boolean;
  order_index: number;
}

export interface CourseModule {
  id: string;
  title: string;
  order_index: number;
  is_expanded_default?: boolean;
  lessons: CourseLesson[];
}

export interface Course {
  id: string;
  title: string;
  subtitle: string;
  badge_text?: string;
  description: string;
  slug: string;
  thumbnail: string;
  modules: CourseModule[];
  createdAt: Date;
  is_active?: boolean;
}

export interface Comment {
  id: string;
  lessonId: string;
  lessonTitle?: string;
  courseTitle?: string;
  courseSlug?: string;
  user: string;
  userId: string;
  date: string;
  text: string;
  isApproved: boolean;
  replies?: Comment[];
  parentId?: string;
  likes?: number;
}
