
import { LandingPage, Lead, GeneratedPageContent, Article, User, Project, PlanLimits, Course, Comment, CourseLesson, Plan, SystemLog, UserUsageStats, StrategyJSON, CRMContact, CRMActivity, DashboardNews, EmailSequence, EmailMessage, WhatsAppLaunch, SupportTicket, ProjectHook, ProjectCarousel, MasterStepVideo, UserAttribution, AdminUserAttributionResponse, UserCommercialActivity, AdminUserCommercialActivityResponse, UserCommercialTracking, AdminUserCommercialTrackingResponse, DreamhostOperation, DreamhostOperationPayload } from "../types";
import type {
  HostingFunnelResponse,
  HostingEngagementResponse,
  HostingAttributionResponse,
  AdminUserCommercialIntelligenceResponse
} from "../types/commercialIntelligence";
import { buildDreamhostGenericAffiliateLink, DREAMHOST_SOURCES } from "../shared/dreamhostAffiliateLink";
import { MOCK_USER, MOCK_PROJECTS, MOCK_PAGES, MOCK_ARTICLES, MOCK_LEADS, MOCK_CREDENTIALS, MOCK_COURSES, MOCK_COMMENTS, MOCK_CRM_CONTACTS, MOCK_CRM_ACTIVITIES, MOCK_NEWS, MOCK_EMAIL_SEQUENCES, MOCK_EMAIL_MESSAGES, MOCK_MASTER_STRATEGY, MOCK_PROJECT_HOOKS } from "./mockData";
import { ProjectMasterStrategy } from "./strategySchema";
import { RegistrationAttributionPayload, consumeAttributionAfterRegistration, clearStoredAttribution } from "./attributionTracker";
import {
  clearHostingAnalyticsSessionOnLogout,
  getPendingHostingSessionForAuth,
  markHostingSessionStitched,
} from "./hostingAnalyticsClient";

// --- HELPER PARA OBTENER BASE URL ---
const getBaseUrl = () => {
    const anyImportMeta = import.meta as any;
    const envUrl = anyImportMeta?.env?.VITE_API_URL;

    if (envUrl) {
        const cleanUrl = envUrl.replace(/\/$/, '');
        if (cleanUrl.endsWith('/api')) return cleanUrl;
        return `${cleanUrl}/api`;
    }
    
    return "/api";
};

const API_URL = getBaseUrl();

// --- CONFIGURACIÓN ---
let isMockMode = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname.includes('ais-dev'));

// --- IN-MEMORY DATA STORAGE FOR MOCK MODE ---
let localPages: LandingPage[] = [...MOCK_PAGES];
let localArticles: Article[] = [...MOCK_ARTICLES];
let localProjects: Project[] = [...MOCK_PROJECTS];
let localLeads: Lead[] = [...MOCK_LEADS];
let localSupportTickets: SupportTicket[] = [
  {
    id: "ticket-1",
    userId: "user-1",
    userName: "Marta Gómez",
    userEmail: "marta@example.com",
    itemName: "Facturación",
    reason: "Quiero cambiar mi tarjeta de crédito para el cobro de mi plan mensual.",
    status: "pending",
    createdAt: new Date().toISOString()
  },
  {
    id: "ticket-2",
    userId: "user-2",
    userName: "Carlos Sánchez",
    userEmail: "carlos@example.com",
    itemName: "Soporte Técnico",
    reason: "No puedo descargar el video del hook generado, me sale un error de carga.",
    status: "resolved",
    createdAt: new Date(Date.now() - 86400000).toISOString()
  }
];

const getStoredCourses = (): Course[] => {
    if (typeof window !== 'undefined') {
        try {
            const stored = localStorage.getItem('plataformadeventacom_courses');
            if (stored) {
                const parsed = JSON.parse(stored);
                if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            }
        } catch (e) {
            console.warn('Error al leer cursos de localStorage:', e);
        }
    }
    return [...MOCK_COURSES];
};

let localCourses: Course[] = getStoredCourses();

const persistLocalCourses = () => {
    if (typeof window !== 'undefined') {
        try {
            localStorage.setItem('plataformadeventacom_courses', JSON.stringify(localCourses));
        } catch (e) {
            console.warn('Error al guardar cursos en localStorage:', e);
        }
    }
};

let localComments: Comment[] = [...MOCK_COMMENTS];
let localCrmContacts: CRMContact[] = [...MOCK_CRM_CONTACTS];
let localCrmActivities: CRMActivity[] = [...MOCK_CRM_ACTIVITIES];
let localMasterStepVideos: MasterStepVideo[] = [
    // onboarding
    {
        id: 's1_v1',
        stepNumber: 1,
        sectionKey: 'onboarding',
        type: 'Principal',
        title: 'Video Tutorial – EMPIEZA AQUÍ',
        subtitle: '¿Cómo empezar tu primer proyecto en Aprende Marketing?',
        duration: '4:06',
        videoUrl: 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },
    {
        id: 's1_v2',
        stepNumber: 1,
        sectionKey: 'onboarding',
        type: 'Complementario',
        title: 'Video Tutorial – Conociendo tu Producto Digital',
        subtitle: 'Descubre las principales características de tu Producto Digital',
        duration: '6:11',
        videoUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 2
    },
    {
        id: 's1_v3',
        stepNumber: 1,
        sectionKey: 'onboarding',
        type: 'Complementario',
        title: 'Video Tutorial – ¿Cómo funcionará tu Ecosistema?',
        subtitle: 'Descubre las principales características de tu Producto Digital Descubre las...',
        duration: '16:30',
        videoUrl: 'https://www.youtube.com/embed/L_LUpnjgPso?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 3
    },

    // summary
    {
        id: 's2_v1',
        stepNumber: 2,
        sectionKey: 'summary',
        type: 'Principal',
        title: 'Estrategia Digital de tu Producto',
        subtitle: 'Resumen de tu producto, comisiones y embudo estratégico',
        duration: '4:36',
        videoUrl: 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },
    {
        id: 's2_v2',
        stepNumber: 2,
        sectionKey: 'summary',
        type: 'Complementario',
        title: 'Análisis de tu Modelo de Negocio',
        subtitle: 'Cómo interpretar precio, porcentaje y ganancia por venta',
        duration: '3:15',
        videoUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 2
    },

    // avatar
    {
        id: 's3_v1',
        stepNumber: 3,
        sectionKey: 'avatar',
        type: 'Principal',
        title: 'Conoce a tu Comprador Ideal',
        subtitle: 'Diagnóstico de dolores, deseos y psicología de compra',
        duration: '4:15',
        videoUrl: 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },
    {
        id: 's3_v2',
        stepNumber: 3,
        sectionKey: 'avatar',
        type: 'Complementario',
        title: 'Identifica los dolores de tu avatar',
        subtitle: 'Análisis detallado de necesidades del comprador',
        duration: '2:45',
        videoUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 2
    },

    // hotlinks
    {
        id: 's4_v1',
        stepNumber: 4,
        sectionKey: 'hotlinks',
        type: 'Principal',
        title: 'Configura tus enlaces de afiliado',
        subtitle: 'Asegura tus comisiones vinculando tus enlaces correctamente',
        duration: '3:50',
        videoUrl: 'https://www.youtube.com/embed/2yez3O8ibzA?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // leads
    {
        id: 's5_v1',
        stepNumber: 5,
        sectionKey: 'leads',
        type: 'Principal',
        title: 'Gestión de Leads Capturados',
        subtitle: 'Cómo revisar y hacer seguimiento a los prospectos de tu sistema',
        duration: '4:40',
        videoUrl: 'https://www.youtube.com/embed/bTV5aFTchJ8?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // web
    {
        id: 's6_v1',
        stepNumber: 6,
        sectionKey: 'web',
        type: 'Principal',
        title: 'Tu Página de Captura y Embudo',
        subtitle: 'Cómo configurar y publicar tu página web de alta conversión',
        duration: '4:20',
        videoUrl: 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // socials
    {
        id: 's7_v1',
        stepNumber: 7,
        sectionKey: 'socials',
        type: 'Principal',
        title: 'Creación y Configuración de Redes Sociales',
        subtitle: 'Paso a paso para crear tu canal de YouTube, cuenta de Instagram y TikTok',
        duration: '5:30',
        videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // buffer: Automatizando tus Redes Sociales
    {
        id: 'buffer_v1',
        stepNumber: 8,
        sectionKey: 'buffer',
        type: 'Principal',
        title: 'Introducción a Buffer y Cómo Crear tu Cuenta Gratis',
        subtitle: 'Por qué automatizar tus redes y cómo activar tu cuenta gratuita paso a paso',
        duration: '4:30',
        videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },
    {
        id: 'buffer_v2',
        stepNumber: 8,
        sectionKey: 'buffer',
        type: 'Complementario',
        title: 'Cómo Conectar Instagram y Facebook a Buffer',
        subtitle: 'Vincula tu cuenta profesional de Instagram y tu Fanpage sin errores de permisos',
        duration: '5:15',
        videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 2
    },
    {
        id: 'buffer_v3',
        stepNumber: 8,
        sectionKey: 'buffer',
        type: 'Complementario',
        title: 'Cómo Conectar TikTok a Buffer',
        subtitle: 'Autoriza tu perfil de TikTok y deja lista la publicación directa automática',
        duration: '4:10',
        videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 3
    },
    {
        id: 'buffer_v4',
        stepNumber: 8,
        sectionKey: 'buffer',
        type: 'Complementario',
        title: 'Cómo Conectar YouTube Shorts a Buffer',
        subtitle: 'Conecta tu canal de YouTube para programar tus Shorts junto al resto de redes',
        duration: '4:20',
        videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 4
    },
    {
        id: 'buffer_v5',
        stepNumber: 8,
        sectionKey: 'buffer',
        type: 'Complementario',
        title: 'Cómo Programar tu Semana Completa en 15 Minutos',
        subtitle: 'Organiza horarios y publica tus Reels, Shorts y Carruseles en piloto automático',
        duration: '6:00',
        videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 5
    },

    // hooks
    {
        id: 's8_v1',
        stepNumber: 9,
        sectionKey: 'hooks',
        type: 'Principal',
        title: 'Ganchos y Guiones de Atracción',
        subtitle: 'Estrategias de contenido de alto impacto para Reels y TikTok',
        duration: '4:40',
        videoUrl: 'https://www.youtube.com/embed/bTV5aFTchJ8?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // youtube
    {
        id: 's9_v1',
        stepNumber: 10,
        sectionKey: 'youtube',
        type: 'Principal',
        title: 'Estrategia de Atracción con YouTube',
        subtitle: 'Aprovecha NotebookLM y guiones para crear videos optimizados',
        duration: '4:15',
        videoUrl: 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // carousels
    {
        id: 's10_v1',
        stepNumber: 11,
        sectionKey: 'carousels',
        type: 'Principal',
        title: 'Video Tutorial Carruseles Magnéticos',
        subtitle: 'Diseña y publica carruseles visuales de alta conversión',
        duration: '3:45',
        videoUrl: 'https://www.youtube.com/embed/bTV5aFTchJ8?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // content
    {
        id: 's11_v1',
        stepNumber: 12,
        sectionKey: 'content',
        type: 'Principal',
        title: 'Estrategia de Contenidos y Artículos SEO',
        subtitle: 'Planificación de publicaciones para atraer prospectos',
        duration: '4:20',
        videoUrl: 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // leadmagnet
    {
        id: 's12_v1',
        stepNumber: 13,
        sectionKey: 'leadmagnet',
        type: 'Principal',
        title: 'LeadMagnet de WhatsApp',
        subtitle: 'Entrega manual de recursos para romper el hielo',
        duration: '4:00',
        videoUrl: 'https://www.youtube.com/embed/WUqaWRJG92c?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // email
    {
        id: 's13_v1',
        stepNumber: 14,
        sectionKey: 'email',
        type: 'Principal',
        title: 'Secuencias de Email Marketing (Conversión)',
        subtitle: 'Automatización de correos de nutrición y venta',
        duration: '5:00',
        videoUrl: 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // evergreen
    {
        id: 's14_v1',
        stepNumber: 15,
        sectionKey: 'evergreen',
        type: 'Principal',
        title: 'Secuencia Evergreen y Confianza',
        subtitle: 'Ventas continuas en piloto automático',
        duration: '4:10',
        videoUrl: 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    },

    // whatsapp
    {
        id: 's15_v1',
        stepNumber: 16,
        sectionKey: 'whatsapp',
        type: 'Principal',
        title: 'Scripts de Cierre por WhatsApp',
        subtitle: 'Conversión de prospectos calificados por chat',
        duration: '4:55',
        videoUrl: 'https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: 1
    }
];

const apiCache: {
    pages: LandingPage[] | null;
    projects: Project[] | null;
    masterLibrary: Project[] | null;
    leads: Lead[] | null;
    articles: Article[] | null;
    contacts: CRMContact[] | null;
    summary: any | null;
    weekly: any[] | null;
    courses: any[] | null;
    plans: Plan[] | null;
    publicPlans: Plan[] | null;
    loginRedirect: string | null;
    activePaymentMethod: ('stripe' | 'hotmart') | null;
    systemMode: ('production' | 'launch') | null;
    wizardEnabled: boolean | null;
    hotmartData: any | null;
    usersList: User[] | null;
    currentUser: User[] | null;
    crmStats: any | null;
    newsFeed: DashboardNews[] | null;
    adminNews: DashboardNews[] | null;
    newsHistory: Record<string, DashboardNews[] | null>;
    integrationSettings: Record<string, any> | null;
    lastGeneratedTitles: any[] | null;
    pageDetails: Record<string, LandingPage | null>;
    projectDetails: Record<string, Project | null>;
    articleDetails: Record<string, Article | null>;
    courseDetails: Record<string, any | null>;
    moduleLessons: Record<string, CourseLesson[] | null>;
    lessonComments: Record<string, any[] | null>;
    adminUserResources: Record<string, any[] | null>;
    systemLogs: Record<string, any[] | null>;
    contactHistory: Record<string, CRMActivity[] | null>;
    publicBlogArticles: Record<string, Article[] | null>;
    publicArticleDetails: Record<string, Article | null>;
    userUsageStats: Record<string, UserUsageStats | null>;
    userPayments: Record<string, any[] | null>;
    userSubscriptions: Record<string, any[] | null>;
    siteAnalysis: Record<string, any | null>;
    publicPages: Record<string, LandingPage | null>;
    masterStrategies: Record<string, ProjectMasterStrategy | null>;
    emailSequences: EmailSequence[] | null;
    waLaunches: WhatsAppLaunch[] | null;
    supportTickets: SupportTicket[] | null;
} = {
    pages: null,
    projects: null,
    masterLibrary: null,
    leads: null,
    articles: null,
    contacts: null,
    summary: null,
    weekly: null,
    courses: null,
    plans: null,
    publicPlans: null,
    loginRedirect: null,
    activePaymentMethod: null,
    systemMode: null,
    wizardEnabled: null,
    hotmartData: null,
    usersList: null,
    currentUser: null,
    crmStats: null,
    newsFeed: null,
    adminNews: null,
    newsHistory: {},
    integrationSettings: null,
    lastGeneratedTitles: null,
    pageDetails: {},
    projectDetails: {},
    articleDetails: {},
    courseDetails: {},
    moduleLessons: {},
    lessonComments: {},
    adminUserResources: {},
    systemLogs: {},
    contactHistory: {},
    publicBlogArticles: {},
    publicArticleDetails: {},
    userUsageStats: {},
    userPayments: {},
    userSubscriptions: {},
    siteAnalysis: {},
    publicPages: {},
    masterStrategies: {},
    emailSequences: null,
    waLaunches: null,
    supportTickets: null
};

const clearCache = (key?: keyof typeof apiCache, id?: string) => {
    if (key) {
        if (id && (key === 'pageDetails' || key === 'projectDetails' || key === 'articleDetails' || key === 'courseDetails' || key === 'moduleLessons' || key === 'lessonComments' || key === 'adminUserResources' || key === 'systemLogs' || key === 'contactHistory' || key === 'publicBlogArticles' || key === 'publicArticleDetails' || key === 'userUsageStats' || key === 'userPayments' || key === 'userSubscriptions' || key === 'siteAnalysis' || key === 'publicPages' || key === 'masterStrategies')) {
            delete (apiCache[key] as any)[id];
        } else {
            if (key === 'pageDetails' || key === 'projectDetails' || key === 'articleDetails' || key === 'courseDetails' || key === 'moduleLessons' || key === 'lessonComments' || key === 'adminUserResources' || key === 'systemLogs' || key === 'contactHistory' || key === 'publicBlogArticles' || key === 'publicArticleDetails' || key === 'userUsageStats' || key === 'userPayments' || key === 'userSubscriptions' || key === 'siteAnalysis' || key === 'publicPages' || key === 'masterStrategies') {
                (apiCache[key] as any) = {};
            } else if (key === 'newsHistory') {
                apiCache.newsHistory = {};
            } else {
                (apiCache[key] as any) = null;
            }
        }
        
        if (key === 'pages' || key === 'projects' || key === 'articles') {
            apiCache.summary = null;
            apiCache.weekly = null;
            if (key === 'pages') apiCache.pageDetails = {};
            if (key === 'projects') apiCache.projectDetails = {};
            if (key === 'articles') apiCache.articleDetails = {};
        }

        if (key === 'contacts') {
            apiCache.crmStats = null;
        }
    } else {
        apiCache.pages = null;
        apiCache.projects = null;
        apiCache.masterLibrary = null;
        apiCache.leads = null;
        apiCache.articles = null;
        apiCache.contacts = null;
        apiCache.summary = null;
        apiCache.weekly = null;
        apiCache.courses = null;
        apiCache.plans = null;
        apiCache.publicPlans = null;
        apiCache.loginRedirect = null;
        apiCache.activePaymentMethod = null;
        apiCache.systemMode = null;
        apiCache.hotmartData = null;
        apiCache.usersList = null;
        apiCache.currentUser = null;
        apiCache.crmStats = null;
        apiCache.newsFeed = null;
        apiCache.adminNews = null;
        apiCache.newsHistory = {};
        apiCache.integrationSettings = null;
        apiCache.lastGeneratedTitles = null;
        apiCache.pageDetails = {};
        apiCache.projectDetails = {};
        apiCache.articleDetails = {};
        apiCache.courseDetails = {};
        apiCache.moduleLessons = {};
        apiCache.lessonComments = {};
        apiCache.adminUserResources = {};
        apiCache.systemLogs = {};
        apiCache.contactHistory = {};
        apiCache.publicBlogArticles = {};
        apiCache.publicArticleDetails = {};
        apiCache.userUsageStats = {};
        apiCache.userPayments = {};
        apiCache.userSubscriptions = {};
        apiCache.siteAnalysis = {};
        apiCache.publicPages = {};
        apiCache.masterStrategies = {};
        apiCache.emailSequences = null;
        apiCache.waLaunches = null;
        apiCache.supportTickets = null;
    }
};

const fetchWithFallback = async (endpoint: string, options?: RequestInit) => {
    const url = `${API_URL}${endpoint.startsWith('/') ? endpoint : '/' + endpoint}`;

    const timeoutPromise = new Promise((_, reject) => 
        setTimeout(() => reject(new Error("Timeout: Servidor tardó demasiado")), 180000)
    );

    const fetchPromise = fetch(url, options);
    const res = await Promise.race([fetchPromise, timeoutPromise]) as Response;

    if (!res.ok) {
        let errorMsg = res.statusText;
        let errorBody: any = null;
        try {
            errorBody = await res.json();
            if (errorBody.error) errorMsg = errorBody.error;
        } catch(e) {}
        
        if (res.status >= 500) {
            console.error(`[API 500 ERROR] Endpoint: ${endpoint}`, {
                status: res.status,
                msg: errorMsg,
                body: errorBody
            });
        }

        const error = new Error(`HTTP Error ${res.status}: ${errorMsg}`) as any;
        error.status = res.status;
        error.body = errorBody;
        throw error;
    }
    
    return await res.json();
};

const getAuthHeaders = () => {
    const token = localStorage.getItem('plataformadeventacom_token');
    return {
        'Content-Type': 'application/json',
        'Authorization': token ? `Bearer ${token}` : ''
    };
};

const safeJsonParse = (data: any, fieldName: string = 'unknown') => {
    if (!data) return null;
    if (typeof data === 'object') return data;

    const tryParse = (str: string) => {
        try {
            let p = JSON.parse(str);
            if (typeof p === 'string') p = JSON.parse(p);
            return p;
        } catch (e) {
            return null;
        }
    };

    let result = tryParse(data);
    if (result) return result;

    try {
        console.warn(`[API Repair] Intentando reparar JSON malformado para: ${fieldName}`);
        let repaired = data.toString().trim();
        repaired = repaired.replace(/^```json/, "").replace(/```$/, "").trim();

        const suspiciousQuotesRegex = /([^:{\[,])"([^,}\]])/g;
        let iteration = 0;
        while (suspiciousQuotesRegex.test(repaired) && iteration < 10) {
            repaired = repaired.replace(suspiciousQuotesRegex, '$1\\InternalQuotePlaceholder$2');
            iteration++;
        }

        result = tryParse(repaired);
        if (result) {
            // console.log(`[API Repair] Éxito reparando JSON de ${fieldName}`);
            return result;
        }
    } catch (e) {}

    console.error(`[API Error] safeJsonParse(${fieldName}) falló definitivamente:`, data);
    return data;
};

export const api = {
  getBaseUrl,

  enableMockMode: () => {
      isMockMode = true;
      // console.log("🟡 MODO MOCK ACTIVADO: Usando datos locales de prueba.");
  },

  disableMockMode: () => {
      isMockMode = false;
      // console.log("🔴 MODO MOCK DESACTIVADO: Usando Base de Datos real.");
  },
  
  isUsingMockData: () => isMockMode,

  login: async (email: string, password: string): Promise<User> => {
      if (isMockMode) {
          await new Promise(resolve => setTimeout(resolve, 800));
          if (email === MOCK_CREDENTIALS.email && password === MOCK_CREDENTIALS.password) {
              clearStoredAttribution();
              return MOCK_USER;
          } else {
              throw new Error("Credenciales inválidas para el Modo Offline Demo.");
          }
      }

      const hostingSession = getPendingHostingSessionForAuth();
      const user = await fetchWithFallback('/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            password,
            ...(hostingSession ? { hostingSession } : {}),
          })
      });
      if (user.token) localStorage.setItem('plataformadeventacom_token', user.token);
      if (hostingSession && user?.user?.id) {
        markHostingSessionStitched(user.user.id);
      }
      clearStoredAttribution();
      clearCache();
      return user.user;
  },

  register: async (payload: { name: string; email: string; password: string; attribution?: RegistrationAttributionPayload }): Promise<User> => {
      const isLocal = window.location.hostname === 'localhost' || window.location.hostname.includes('ais-dev');
      
      if (isMockMode || isLocal) {
          await new Promise(resolve => setTimeout(resolve, 800));
          // Reset data for new user simulation in local/mock mode
          localPages = [];
          localProjects = [];
          localArticles = [];
          localCrmContacts = [];
          localCrmActivities = [];
          consumeAttributionAfterRegistration();
          clearCache();
          return MOCK_USER;
      }
      const hostingSession = getPendingHostingSessionForAuth();
      const user = await fetchWithFallback('/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...payload,
            ...(hostingSession ? { hostingSession } : {}),
          })
      });
      if (user.token) localStorage.setItem('plataformadeventacom_token', user.token);
      if (hostingSession && user?.user?.id) {
        markHostingSessionStitched(user.user.id);
      }
      consumeAttributionAfterRegistration();
      clearCache();
      return user.user;
  },

  logout: async (): Promise<void> => {
      clearCache();
      clearStoredAttribution();
      clearHostingAnalyticsSessionOnLogout();
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < sessionStorage.length; i++) {
          const key = sessionStorage.key(i);
          if (key && (key.startsWith('session_library_articles_') || key.startsWith('session_library_carousels_') || key.startsWith('session_library_hooks_'))) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach(k => sessionStorage.removeItem(k));
      } catch {}
      if (isMockMode) return;
      try {
          await fetchWithFallback('/auth/logout', { method: 'POST', headers: getAuthHeaders() });
      } catch (e) {
          console.warn("Server logout failed, clearing local session only.");
      }
  },

  getCurrentUser: async (): Promise<User | null> => {
      if (isMockMode) return MOCK_USER;
      try {
          const user = await fetchWithFallback('/auth/me', { headers: getAuthHeaders() });
          return user;
      } catch (e) {
          return null;
      }
  },

  updateProfile: async (data: Partial<User>): Promise<User> => {
      if (isMockMode) {
          MOCK_USER.name = data.name || MOCK_USER.name;
          MOCK_USER.email = data.email || MOCK_USER.email;
          MOCK_USER.avatarUrl = data.avatarUrl || MOCK_USER.avatarUrl;
          MOCK_USER.birthDate = data.birthDate || MOCK_USER.birthDate;
          if (data.phone !== undefined) MOCK_USER.phone = data.phone;
          return Promise.resolve({ ...MOCK_USER });
      }
      clearCache('usersList');
      clearCache('currentUser');
      return await fetchWithFallback('/auth/profile', {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify(data)
      });
  },

  updateWhatsappPhone: async (phone: string): Promise<{ success: boolean; phone: string }> => {
      if (isMockMode) {
          const digits = phone.replace(/\D/g, '');
          const normalized = digits ? `+${digits}` : '';
          MOCK_USER.phone = normalized;
          return Promise.resolve({ success: true, phone: normalized });
      }
      const res = await fetchWithFallback('/auth/whatsapp', {
          method: 'PATCH',
          headers: getAuthHeaders(),
          body: JSON.stringify({ phone })
      });
      clearCache('currentUser');
      clearCache('usersList');
      return res;
  },

  submitSurvey: async (formData: any): Promise<void> => {
      if (isMockMode) {
          // console.log("Mock Survey Submitted:", formData);
          return Promise.resolve();
      }
      await fetchWithFallback('/auth/survey', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(formData)
      });
      clearCache('currentUser');
  },

  createCheckoutSession: async (planSlug: string): Promise<{ url: string }> => {
      if (isMockMode) {
          return Promise.resolve({ url: '#' });
      }
      return await fetchWithFallback('/stripe/create-checkout-session', {
          method: 'POST',
          headers: { ...getAuthHeaders() },
          body: JSON.stringify({ planSlug })
      });
  },

  submitLead: async (data: { pageId: string; name: string; email: string; phone?: string }): Promise<void> => {
      if (isMockMode) {
          // console.log("Mock Lead Submitted:", data);
          return Promise.resolve();
      }
      await fetchWithFallback('/public/leads/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
      });
      clearCache('leads');
      clearCache('contacts');
      clearCache('summary');
      clearCache('weekly');
  },

  getPages: async (): Promise<LandingPage[]> => {
    if (isMockMode) return Promise.resolve([...localPages]);
    if (apiCache.pages) return apiCache.pages;

    const pages = await fetchWithFallback('/pages', { method: 'GET', headers: getAuthHeaders() });
    const mapped = pages.map((p: any) => {
        const content = safeJsonParse(p.content, 'page.content');
        if (p.thankyoupage_json && !content.thankYouPage) {
            content.thankYouPage = safeJsonParse(p.thankyoupage_json, 'page.thankyoupage');
        }
        return {
            ...p,
            id: String(p.id),
            shortCode: p.short_code || p.shortCode,
            short_code: p.short_code || p.shortCode,
            isPublished: !!(p.isPublished || p.is_published),
            customDomain: p.custom_domain || p.customDomain,
            projectId: p.project_id ? String(p.project_id) : undefined,
            projectName: p.project_name,
            content: content,
            whatsappClicks: p.whatsapp_clicks ?? p.whatsappClicks ?? 0,
            whatsapp_clicks: p.whatsapp_clicks ?? p.whatsappClicks ?? 0,
            createdAt: new Date(p.created_at || p.createdAt)
        };
    });
    apiCache.pages = mapped;
    return mapped;
  },

  getPageById: async (id: string): Promise<LandingPage | null> => {
      if (isMockMode) {
          const page = localPages.find(p => p.id === id);
          return page ? Promise.resolve(page) : Promise.resolve(null);
      }
      if (apiCache.pageDetails[id]) return apiCache.pageDetails[id];
      const pages = await api.getPages();
      const page = pages.find(p => String(p.id) === String(id)) || null;
      if (page) apiCache.pageDetails[id] = page;
      return page;
  },

  getPublicPage: async (slug: string, userSlug?: string): Promise<LandingPage | null> => {
      if (isMockMode) return localPages.find(p => p.subdomain.includes(slug) || p.shortCode === slug || p.short_code === slug) || null;
      const cacheKey = userSlug ? `${userSlug}_${slug}` : slug;
      if (apiCache.publicPages[cacheKey]) return apiCache.publicPages[cacheKey];

      let endpoint = userSlug 
          ? `/api/public/pages/by-user/${encodeURIComponent(userSlug)}/${encodeURIComponent(slug)}`
          : `/api/public/pages/${encodeURIComponent(slug)}`;

      try {
          const data = await fetchWithFallback(endpoint);
          const normalized: LandingPage = {
              id: data.id?.toString() ?? slug,
              shortCode: data.short_code || data.shortCode,
              short_code: data.short_code || data.shortCode,
              name: data.name || "Landing no encontrada",
              niche: data.niche || "",
              goal: data.goal || "",
              isPublished: !!data.is_published,
              subdomain: data.subdomain || slug,
              visits: data.visits ?? 0,
              conversions: data.conversions ?? 0,
              whatsappClicks: data.whatsapp_clicks ?? data.whatsappClicks ?? 0,
              whatsapp_clicks: data.whatsapp_clicks ?? data.whatsappClicks ?? 0,
              projectId: data.project_id?.toString(),
              project: data.project, // Incluimos el objeto proyecto si viene
              createdAt: data.created_at ? new Date(data.created_at) : new Date(),
              content: typeof data.content === "string" ? JSON.parse(data.content) : data.content,
          };
          apiCache.publicPages[cacheKey] = normalized;
          return normalized;
      } catch (e) {
          return null;
      }
  },

  createPage: async (page: LandingPage, projectContext?: Project): Promise<LandingPage> => {
    // Lógica de asignación automática de multimedia desde Proyecto Maestro o Contexto - 18/03/2026
    try {
        let multimediaSource: Project | null | undefined = projectContext;
        
        // Si no se pasó el contexto pero hay projectId, intentamos obtenerlo (usando el caché de la API)
        if (!multimediaSource && page.projectId) {
            multimediaSource = await api.getProjectById(page.projectId);
        }

        // Si el proyecto es hijo e incompleto, intentamos buscar el multimedia en el padre (Maestro)
        if (multimediaSource && multimediaSource.masterParentId) {
            const hasLocalMultimedia = multimediaSource.multimedia_json && 
                (Array.isArray(multimediaSource.multimedia_json.heroImages) && multimediaSource.multimedia_json.heroImages.length > 0 || !!multimediaSource.multimedia_json.instructorImage);
            
            if (!hasLocalMultimedia) {
                const master = await api.getProjectById(multimediaSource.masterParentId);
                if (master && master.multimedia_json) {
                    multimediaSource = master;
                }
            }
        }

        if (multimediaSource && multimediaSource.multimedia_json) {
            const mm = multimediaSource.multimedia_json;
            
            // 1. Hero Image (Aleatoria si hay varias)
            if (mm.heroImages && mm.heroImages.length > 0) {
                const validHeroes = mm.heroImages.filter(img => img && typeof img === 'string' && img.trim() !== '');
                if (validHeroes.length > 0) {
                    page.content.hero.heroImage = validHeroes[Math.floor(Math.random() * validHeroes.length)];
                }
            }
            
            // 2. Instructor Image
            if (mm.instructorImage && typeof mm.instructorImage === 'string' && mm.instructorImage.trim() !== '') {
                page.content.instructor.imageUrl = mm.instructorImage;
            }
            
            // 3. Descriptive Images (Intro section - Aleatoria)
            if (mm.descriptiveImages && mm.descriptiveImages.length > 0) {
                const validDescs = mm.descriptiveImages.filter(img => img && typeof img === 'string' && img.trim() !== '');
                if (validDescs.length > 0) {
                    page.content.intro.imageUrl = validDescs[Math.floor(Math.random() * validDescs.length)];
                }
            }

            // 4. Lead Magnet asignado a Thank You Page
            const ty = page.content.thankYouPage || ({} as any);
            page.content.thankYouPage = ty;
            if (!ty.leadMagnetUrl || !ty.leadMagnetName) {
                const lms = Array.isArray(mm.leadMagnets) && mm.leadMagnets.length > 0 ? mm.leadMagnets : [];
                if (lms.length > 0) {
                    const projId = page.projectId || multimediaSource.id;
                    const assignedKey = projId ? `assigned_lm_${projId}` : null;
                    let chosenLM: any = null;
                    if (assignedKey) {
                        try {
                            const stored = localStorage.getItem(assignedKey);
                            if (stored) chosenLM = JSON.parse(stored);
                        } catch {}
                    }
                    if (!chosenLM) {
                        chosenLM = lms[0];
                    }

                    if (chosenLM) {
                        ty.leadMagnetName = chosenLM.name || ty.leadMagnetName || "Guía Práctica Digital";
                        ty.leadMagnetUrl = chosenLM.url || ty.leadMagnetUrl || "";
                        ty.leadMagnetImageUrl = chosenLM.imageUrl || ty.leadMagnetImageUrl || "";
                        ty.leadMagnetDescription = chosenLM.description || ty.leadMagnetDescription || "";
                        if (!ty.bookTitle) ty.bookTitle = chosenLM.name;
                        if (!ty.step2BonusTitle) ty.step2BonusTitle = chosenLM.name || "Libro Digital GRATIS";
                        if (!ty.offerHeadline) ty.offerHeadline = `Descarga: ${chosenLM.name || "Libro Digital"}`;
                        if (!ty.offerDescription && chosenLM.description) ty.offerDescription = chosenLM.description;
                    }
                }
            }
        }
    } catch (err) {
        console.error("Error auto-asignando multimedia:", err);
    }

    const generateCode = () => {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        let res = '';
        for (let i = 0; i < 6; i++) res += chars.charAt(Math.floor(Math.random() * chars.length));
        return res;
    };
    const code = page.shortCode || page.short_code || generateCode();
    page.shortCode = code;
    page.short_code = code;

    if (isMockMode) {
        const newPage = { ...page, id: `mock-page-${Date.now()}`, shortCode: code, short_code: code, createdAt: new Date() };
        localPages.unshift(newPage);
        return Promise.resolve(newPage);
    }
    const data = await fetchWithFallback('/pages', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
            name: page.name,
            niche: page.niche,
            goal: page.goal,
            subdomain: page.subdomain,
            shortCode: code,
            short_code: code,
            content: page.content,
            projectId: page.projectId
        })
    });
    clearCache('pages');
    clearCache('userUsageStats');
    return { ...page, id: data.id.toString(), subdomain: data.subdomain, shortCode: data.shortCode || code, short_code: data.short_code || code };
  },

  updatePage: async (page: LandingPage): Promise<LandingPage> => {
    if (isMockMode) {
        localPages = localPages.map(p => p.id === page.id ? page : p);
        return Promise.resolve(page);
    }
    await fetchWithFallback(`/pages/${page.id}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({
            name: page.name,
            niche: page.niche,
            content: page.content,
            isPublished: page.isPublished,
            projectId: page.projectId,
            subdomain: page.subdomain,
            customDomain: page.customDomain,
            custom_domain: page.customDomain
        })
    });
    clearCache('pages');
    clearCache('pageDetails', page.id);
    clearCache('publicPages');
    return page;
  },

  deletePage: async (id: string): Promise<void> => {
    if (isMockMode) {
        localPages = localPages.filter(p => p.id !== id);
        return Promise.resolve();
    }
    await fetchWithFallback(`/pages/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
    clearCache('pages');
    clearCache('pageDetails', id);
    clearCache('userUsageStats');
    clearCache('publicPages');
  },

  recordWhatsAppClick: async (pageId: string): Promise<void> => {
    try {
      await fetch(`/api/public/pages/${pageId}/whatsapp-click`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      clearCache('pages');
    } catch (e) {
      console.warn('Error recording WhatsApp click:', e);
    }
  },

  getProjects: async (): Promise<Project[]> => {
      if (isMockMode) return Promise.resolve([...localProjects]);
      if (apiCache.projects) return apiCache.projects;

      const projects = await fetchWithFallback('/projects', {
          method: 'GET',
          headers: { ...getAuthHeaders() }
      });
      const mapped = projects.map((p: any) => {
          const strategyObj = safeJsonParse(p.strategy_json, 'proj.strategyJson');
          return {
              ...p,
              id: String(p.id),
              painPoints: safeParseJsonList(p.pain_points),
              keyBenefits: safeParseJsonList(p.key_benefits),
              affiliateLinks: safeParseJsonList(p.affiliate_links),
              strategy_json: strategyObj, 
              multimedia_json: safeJsonParse(p.multimedia_json, 'proj.multimediaJson') || { heroImages: [], videoUrls: [], descriptiveImages: [] },
              targetAudience: p.target_audience || p.targetAudience,
              brandTone: p.brand_tone || p.brandTone,
              product_name: p.product_name || p.productName,
              shortDescription: strategyObj?.meta?.shortDescription || p.short_description,
              mainGoal: p.main_goal || p.mainGoal,
              salesPageUrl: p.sales_page_url || p.salesPageUrl,
              fullPrice: p.full_price ? parseFloat(p.full_price) : (p.fullPrice || 0),
              commissionRate: p.commission_rate ? parseFloat(p.commission_rate) : (p.commissionRate || 0),
              leadMagnetType: p.lead_magnet_type || p.leadMagnetType,
              leadMagnetUrl: p.lead_magnet_url || p.leadMagnetUrl,
              digitalProductUrl: p.digital_product_url || p.digitalProductUrl,
              createdAt: new Date(p.created_at || p.createdAt),
              isMaster: !!p.is_master,
              isActive: p.is_active !== undefined && p.is_active !== null ? (p.is_active !== 0 && p.is_active !== false && p.is_active !== '0') : (p.isActive !== undefined && p.isActive !== null ? Boolean(p.isActive) : true),
              isUnlocked: !!p.is_unlocked,
              masterParentId: p.master_parent_id
          };
      });
      apiCache.projects = mapped;
      return mapped;
  },

  getMasterLibrary: async (): Promise<Project[]> => {
    if (isMockMode) return MOCK_PROJECTS;
    if (apiCache.masterLibrary) return apiCache.masterLibrary;

    const projects = await fetchWithFallback('/projects/master-library', {
        method: 'GET',
        headers: getAuthHeaders()
    });
    const mapped = projects.map((p: any) => {
        const strategyObj = safeJsonParse(p.strategy_json, 'proj.masterStrategy');
        return {
            ...p,
            id: String(p.id),
            painPoints: safeParseJsonList(p.pain_points),
            keyBenefits: safeParseJsonList(p.key_benefits),
            affiliateLinks: safeParseJsonList(p.affiliate_links),
            strategy_json: strategyObj,
            multimedia_json: safeJsonParse(p.multimedia_json, 'proj.multimediaJson') || { heroImages: [], videoUrls: [], descriptiveImages: [] },
            shortDescription: strategyObj?.meta?.shortDescription || p.short_description,
            fullPrice: p.full_price ? parseFloat(p.full_price) : (p.fullPrice || 0),
            commissionRate: p.commission_rate ? parseFloat(p.commission_rate) : (p.commissionRate || 0),
            isMaster: true,
            isActive: p.is_active !== undefined && p.is_active !== null ? (p.is_active !== 0 && p.is_active !== false && p.is_active !== '0') : (p.isActive !== undefined && p.isActive !== null ? Boolean(p.isActive) : true),
            leadMagnetUrl: p.lead_magnet_url || p.leadMagnetUrl,
            digitalProductUrl: p.digital_product_url || p.digitalProductUrl,
            createdAt: new Date(p.created_at)
        };
    });
    apiCache.masterLibrary = mapped;
    return mapped;
  },

  unlockProject: async (projectId: string, userData: any): Promise<{ id: string }> => {
    if (isMockMode) return { id: projectId };
    const res = await fetchWithFallback(`/projects/unlock/${projectId}`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(userData)
    });
    clearCache('projects');
    clearCache('masterLibrary');
    return res;
  },

  getProjectById: async (id: string): Promise<Project | null> => {
      if (isMockMode) {
          const proj = localProjects.find(p => p.id === id);
          return proj ? Promise.resolve(proj) : Promise.resolve(null);
      }
      if (apiCache.projectDetails[id]) return apiCache.projectDetails[id];
      try {
          const p = await fetchWithFallback(`/projects/${id}`, {
              method: 'GET',
              headers: getAuthHeaders()
          });
          const strategyObj = safeJsonParse(p.strategy_json, 'proj.strategyJson');
          const mappedProject = {
              ...p,
              id: String(p.id),
              painPoints: safeParseJsonList(p.pain_points),
              keyBenefits: safeParseJsonList(p.key_benefits),
              affiliateLinks: safeParseJsonList(p.affiliate_links),
              strategy_json: strategyObj,
              multimedia_json: safeJsonParse(p.multimedia_json, 'proj.multimediaJson') || { heroImages: [], videoUrls: [], descriptiveImages: [] },
              targetAudience: p.target_audience || p.targetAudience,
              brandTone: p.brand_tone || p.brandTone,
              productName: p.product_name || p.productName,
              shortDescription: strategyObj?.meta?.shortDescription || p.short_description,
              mainGoal: p.main_goal || p.mainGoal,
              salesPageUrl: p.sales_page_url || p.salesPageUrl,
              fullPrice: p.full_price ? parseFloat(p.full_price) : (p.fullPrice || 0),
              commissionRate: p.commission_rate ? parseFloat(p.commission_rate) : (p.commissionRate || 0),
              leadMagnetType: p.lead_magnet_type || p.leadMagnetType,
              leadMagnetUrl: p.lead_magnet_url || p.leadMagnetUrl,
              digitalProductUrl: p.digital_product_url || p.digitalProductUrl,
              createdAt: new Date(p.created_at || p.createdAt),
              isMaster: !!p.is_master,
              isActive: p.is_active !== undefined && p.is_active !== null ? (p.is_active !== 0 && p.is_active !== false && p.is_active !== '0') : (p.isActive !== undefined && p.isActive !== null ? Boolean(p.isActive) : true),
              masterParentId: p.master_parent_id
          };
          apiCache.projectDetails[id] = mappedProject;
          return mappedProject;
      } catch (e: any) {
          return null;
      }
  },

  getProjectStrategy: async (id: string): Promise<ProjectMasterStrategy | null> => {
      // En modo mock o local, siempre retornamos algo para evitar pantallas en blanco
      if (isMockMode || window.location.hostname === 'localhost' || window.location.hostname.includes('ais-dev')) {
          const proj = localProjects.find(p => String(p.id) === String(id));
          if (proj && proj.strategy_json) return Promise.resolve(proj.strategy_json as ProjectMasterStrategy);
          
          if (isMockMode) {
            // console.log("🛠️ Inyectando MOCK_MASTER_STRATEGY por defecto para ID:", id);
            return Promise.resolve(MOCK_MASTER_STRATEGY);
          }
      }

      if (apiCache.masterStrategies[id]) return apiCache.masterStrategies[id];
      try {
          const project = await api.getProjectById(id);
          if (project && project.strategy_json) {
              try {
                  const strategy = typeof project.strategy_json === 'string' 
                    ? JSON.parse(project.strategy_json) 
                    : project.strategy_json;
                  
                  if (strategy && typeof strategy === 'object') {
                      apiCache.masterStrategies[id] = strategy;
                      return strategy;
                  }
              } catch (e) {
                  console.error("Error parsing strategy_json:", e);
              }
          }
          // Si no hay estrategia o está corrupta, retornamos un objeto mínimo para evitar crasheos en los componentes
          return {
              meta: { projectName: "Cargando...", createdAt: "", niche: "", productType: "", objective: "", price: 0, commissionRate: 0, projection: [], insights: { overview: { title: "", items: [] }, niche: { title: "", description: "" }, product: { title: "", description: "" }, objective: { title: "", description: "" } } },
              avatars: [],
              psychology: { pains: [], solutions: [], awarenessStages: { stage1_pain: "", stage2_solution: "", stage3_barrier: "" }, conversionStrategy: { mainFocus: [], tacticalNote: "" } },
              modules: { 
                  web: { landingPageTabs: {}, thankYouPageTabs: {} }, 
                  content: [],
                  emails: { conversion: [], nurturing: [], evergreen: [] },
                  whatsapp: { scripts: [] },
                  training: { modules: [] },
                  crm: { pipelines: [] }
              }
          } as any as ProjectMasterStrategy;
      } catch (e: any) {
          return {
              meta: { projectName: "Cargando...", createdAt: "", niche: "", productType: "", objective: "", price: 0, commissionRate: 0, projection: [], insights: { overview: { title: "", items: [] }, niche: { title: "", description: "" }, product: { title: "", description: "" }, objective: { title: "", description: "" } } },
              avatars: [],
              psychology: { pains: [], solutions: [], awarenessStages: { stage1_pain: "", stage2_solution: "", stage3_barrier: "" }, conversionStrategy: { mainFocus: [], tacticalNote: "" } },
              modules: { 
                  web: { landingPageTabs: {}, thankYouPageTabs: {} }, 
                  content: [],
                  emails: { conversion: [], nurturing: [], evergreen: [] },
                  whatsapp: { scripts: [] },
                  training: { modules: [] },
                  crm: { pipelines: [] }
              }
          } as any as ProjectMasterStrategy;
      }
  },

  createProject: async (project: Omit<Project, 'id' | 'createdAt'>): Promise<Project> => {
      if (isMockMode) {
          const newProject: Project = { ...project, id: `mock-proj-${Date.now()}`, createdAt: new Date() };
          localProjects.unshift(newProject);
          return Promise.resolve(newProject);
      }
      const data = await fetchWithFallback('/projects', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(project)
        });
        clearCache('projects');
        clearCache('masterLibrary');
        clearCache('userUsageStats');
        return { ...project, id: data.id.toString(), createdAt: new Date() };
    },
  
    updateProject: async (id: string, project: Omit<Project, 'id' | 'createdAt'>): Promise<void> => {
        if (isMockMode) {
            localProjects = localProjects.map(p => p.id === id ? { ...project, id, createdAt: p.createdAt } : p);
            clearCache('projectDetails', id);
            clearCache('masterStrategies', id);
            clearCache('masterLibrary');
            return Promise.resolve();
        }
        await fetchWithFallback(`/projects/${id}`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify(project)
        });
        clearCache('projects');
        clearCache('masterLibrary');
        clearCache('pages');
        clearCache('projectDetails', id);
        clearCache('masterStrategies', id);
    },

    toggleProjectActive: async (id: string, isActive: boolean): Promise<any> => {
        if (isMockMode) {
            localProjects = localProjects.map(p => p.id === id ? { ...p, isActive } : p);
            clearCache('projectDetails', id);
            return { success: true, isActive };
        }
        const res = await fetchWithFallback(`/projects/${id}/toggle-active`, {
            method: 'PATCH',
            headers: getAuthHeaders(),
            body: JSON.stringify({ isActive })
        });
        clearCache('projects');
        clearCache('projectDetails', id);
        clearCache('masterLibrary');
        return res;
    },

    bulkCreateLibraryAssets: async (
        projectId: string,
        payload: {
            titles: string[];
            targets: { reels: boolean; carousels: boolean; articles: boolean };
            ctaCopy?: string;
        }
    ): Promise<{
        success: boolean;
        created: { reels: number; carousels: number; articles: number; total: number };
        skipped: { reels: number; carousels: number; articles: number; total: number };
    }> => {
        if (isMockMode) {
            const count = payload.titles.length;
            const reels = payload.targets.reels ? count : 0;
            const carousels = payload.targets.carousels ? count : 0;
            const articles = payload.targets.articles ? count : 0;
            return {
                success: true,
                created: { reels, carousels, articles, total: reels + carousels + articles },
                skipped: { reels: 0, carousels: 0, articles: 0, total: 0 }
            };
        }
        const res = await fetchWithFallback(`/projects/${projectId}/bulk-library-assets`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(payload)
        });
        clearCache('projectDetails', projectId);
        clearCache('masterLibrary');
        return res;
    },

    updateProjectStrategy: async (projectId: string, strategy: ProjectMasterStrategy): Promise<void> => {
        if (isMockMode) {
            const project = localProjects.find(p => String(p.id) === String(projectId));
            if (project) {
                project.strategy_json = strategy;
                clearCache('projectDetails', projectId);
                clearCache('masterStrategies', projectId);
            }
            return Promise.resolve();
        }
        const project = await api.getProjectById(projectId);
        if (!project) throw new Error("Proyecto no encontrado");
        await api.updateProject(projectId, { ...project, strategy_json: strategy } as any);
        clearCache('projectDetails', projectId);
        clearCache('masterStrategies', projectId);
    },
  
    deleteProject: async (id: string): Promise<void> => {
        if (isMockMode) {
            localProjects = localProjects.filter(p => p.id !== id);
            return Promise.resolve();
        }
        await fetchWithFallback(`/projects/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
        clearCache('projects');
        clearCache('projectDetails', id);
        clearCache('userUsageStats');
        clearCache('masterStrategies', id);
    },

    updateProjectTestimonials: async (projectId: string, testimonials: any[]): Promise<void> => {
        if (isMockMode) {
            const project = localProjects.find(p => p.id === projectId);
            if (!project) return;
            const strategy = project.strategy_json || { modules: { testimonials: [] } };
            if (!strategy.modules) strategy.modules = {};
            strategy.modules.testimonials = testimonials;
            project.strategy_json = strategy;
            
            clearCache('projectDetails', projectId);
            clearCache('masterStrategies', projectId);
            return;
        }

        const project = await api.getProjectById(projectId);
        if (!project) throw new Error("Proyecto no encontrado");
        
        const strategy = project.strategy_json || { modules: { testimonials: [] } };
        if (!strategy.modules) strategy.modules = {};
        strategy.modules.testimonials = testimonials;
        
        await api.updateProject(projectId, { ...project, strategy_json: strategy } as any);

        clearCache('projectDetails', projectId);
        clearCache('masterStrategies', projectId);
    },
  
    analyzeSite: async (url: string): Promise<{ productName: string, description: string, niche: string }> => {
        if (isMockMode) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            return { productName: "Producto Demo Analizado", description: "Descripción...", niche: "Nicho de Prueba" };
        }
        if (apiCache.siteAnalysis[url]) return apiCache.siteAnalysis[url];
        const analysis = await fetchWithFallback('/projects/analyze-site', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ url })
        });
        apiCache.siteAnalysis[url] = analysis;
        return analysis;
    },
  
    generateProjectStrategyFull: async (projectId: string): Promise<StrategyJSON> => {
        if (isMockMode) {
            return Promise.resolve({
                avatar: { name: "Mock Avatar", age: "30", occupation: "Tester", story: "Fake story", frustrations: [], desires: [] } as any,
                psychology: { emotionalTriggers: [], objections: [], falseBeliefs: [] },
                funnel: { leadMagnetIdea: "Free Ebook", tripwireIdea: "Mini Course", coreOfferPitch: "Masterclass", funnelSteps: [] },
                assets: { emailSequence: [], whatsappScripts: [], adCopies: [] }
            });
        }
        const strategy = await fetchWithFallback(`/projects/${projectId}/generate-strategy`, {
            method: 'POST',
            headers: getAuthHeaders()
        });
        clearCache('projects');
        clearCache('projectDetails', projectId);
        clearCache('masterStrategies', projectId);
        return strategy;
    },
  
    getLeads: async (): Promise<Lead[]> => {
        if (isMockMode) return Promise.resolve([...localLeads]);
        if (apiCache.leads) return apiCache.leads;
        const leads = await fetchWithFallback('/leads', { headers: getAuthHeaders() });
        const mapped = leads.map((l: any) => ({
            id: String(l.id),
            name: l.name,
            email: l.email,
            sourcePage: l.page_name || 'Desconocida',
            date: new Date(l.captured_at).toLocaleDateString(),
            synced: !!l.synced
        }));
        apiCache.leads = mapped;
        return mapped;
    },
  
    getWeeklyAnalytics: async (): Promise<{date: string, visits: number, conversions: number}[]> => {
        if (isMockMode) {
            const days = ['Dom', 'Lun', 'Mar', 'Mie', 'Jue', 'Vie', 'Sab'];
            const today = new Date();
            const data = [];
            for(let i=6; i>=0; i--) {
                const d = new Date(today);
                d.setDate(today.getDate() - i);
                data.push({
                    date: d.toISOString().split('T')[0],
                    visits: Math.floor(Math.random() * 50) + 10,
                    conversions: Math.floor(Math.random() * 5)
                });
            }
            return Promise.resolve(data);
        }
        if (apiCache.weekly) return apiCache.weekly;
        const data = await fetchWithFallback('/analytics/weekly', { headers: getAuthHeaders() });
        apiCache.weekly = data;
        return data;
    },
  
    getAnalyticsSummary: async (options?: { forceRefresh?: boolean }): Promise<{
        totalVisits: number;
        totalConversions: number;
        totalPages: number;
        totalArticles: number;
        totalProjects: number;
        totalHooks: number;
        totalCarousels?: number;
        allTimeArticles?: number;
        allTimeHooks?: number;
        allTimeCarousels?: number;
        cycleStartDate?: string;
        renewalDate?: string;
        daysUntilRenewal?: number;
    }> => {
        if (isMockMode) {
            const totalVisits = localPages.reduce((acc, p) => acc + p.visits, 0);
            const totalConversions = localPages.reduce((acc, p) => acc + p.conversions, 0);
            return Promise.resolve({ totalVisits, totalConversions, totalPages: localPages.length, totalArticles: localArticles.length, totalProjects: localProjects.length, totalHooks: 0, totalCarousels: 0 });
        }
        if (!options?.forceRefresh && apiCache.summary) return apiCache.summary;
        const summary = await fetchWithFallback('/analytics/summary', { headers: getAuthHeaders() });
        apiCache.summary = summary;
        return summary;
    },
  
    getArticles: async (): Promise<Article[]> => {
        if (isMockMode) return Promise.resolve([...localArticles]);
        if (apiCache.articles) return apiCache.articles;

        const articles = await fetchWithFallback('/articles', { method: 'GET', headers: getAuthHeaders() });
        const mapped = articles.map((a: any) => ({
            id: a.id.toString(),
            projectId: (a.project_id || a.projectId) ? String(a.project_id || a.projectId) : undefined,
            pageId: a.page_id ? a.page_id.toString() : undefined,
            pageSubdomain: a.page_subdomain,
            pageName: a.page_name,
            isGenerated: a.isGenerated !== undefined ? !!a.isGenerated : !!a.is_generated,
            isUnlocked: a.isUnlocked !== undefined ? !!a.isUnlocked : !!a.is_unlocked,
            isActive: !!a.is_active,
            psychologicalStrategy: typeof a.psychological_strategy === 'string' ? JSON.parse(a.psychological_strategy) : a.psychological_strategy,
            title: a.title,
            slug: a.slug,
            description: a.description || '',
            contentHtml: a.content_html,
            featuredImage: a.featured_image,
            keyword: a.keyword,
            seoScore: a.seo_score,
            metaTitle: a.meta_title,
            metaDescription: a.meta_description || '',
            status: a.status || 'published',
            publishedAt: a.published_at ? new Date(a.published_at) : (a.publishedAt ? new Date(a.publishedAt) : (a.created_at ? new Date(a.created_at) : new Date())),
            createdAt: a.created_at ? new Date(a.created_at) : new Date()
        })).sort((a: any, b: any) => {
            const timeA = new Date(a.publishedAt || a.createdAt || 0).getTime();
            const timeB = new Date(b.publishedAt || b.createdAt || 0).getTime();
            return timeB - timeA;
        });
        apiCache.articles = mapped;
        return mapped;
    },

    getArticlesByProject: async (projectId: string, options?: { skipMaster?: boolean; limitMaster?: number; search?: string }): Promise<Article[]> => {
        if (isMockMode) {
            let list = localArticles.filter(a => String(a.projectId) === String(projectId));
            if (options?.search && options.search.trim()) {
                const s = options.search.toLowerCase();
                list = list.filter(a => a.title.toLowerCase().includes(s) || (a.keyword && a.keyword.toLowerCase().includes(s)));
            } else if (options?.limitMaster && list.length > options.limitMaster) {
                list = list.slice(0, options.limitMaster);
            }
            return Promise.resolve(
                list.sort((a, b) => {
                    const timeA = new Date(a.publishedAt || a.createdAt || 0).getTime();
                    const timeB = new Date(b.publishedAt || b.createdAt || 0).getTime();
                    return timeB - timeA;
                })
            );
        }
        const params = new URLSearchParams();
        if (options?.search && options.search.trim()) params.append('search', options.search.trim());
        if (options?.skipMaster) params.append('skipMaster', 'true');
        if (options?.limitMaster) params.append('limitMaster', String(options.limitMaster));
        const qs = params.toString() ? `?${params.toString()}` : '';
        const articles = await fetchWithFallback(`/articles/project/${projectId}${qs}`, { method: 'GET', headers: getAuthHeaders() });
        return articles.map((a: any) => ({
            id: a.id.toString(),
            projectId: (a.project_id || a.projectId) ? String(a.project_id || a.projectId) : undefined,
            pageId: a.page_id ? a.page_id.toString() : undefined,
            pageSubdomain: a.page_subdomain,
            pageName: a.page_name,
            isGenerated: a.isGenerated !== undefined ? !!a.isGenerated : !!a.is_generated,
            isUnlocked: a.isUnlocked !== undefined ? !!a.isUnlocked : !!a.is_unlocked,
            isActive: !!a.is_active,
            unlockedAt: a.unlockedAt || a.unlocked_at,
            masterArticleId: a.master_article_id ? String(a.master_article_id) : undefined,
            psychologicalStrategy: typeof a.psychological_strategy === 'string' ? JSON.parse(a.psychological_strategy) : a.psychological_strategy,
            title: a.title,
            slug: a.slug,
            description: a.description || '',
            contentHtml: a.content_html,
            featuredImage: a.featured_image,
            keyword: a.keyword,
            seoScore: a.seo_score,
            metaTitle: a.meta_title,
            metaDescription: a.meta_description || '',
            status: a.status || 'published',
            publishedAt: a.published_at ? new Date(a.published_at) : (a.publishedAt ? new Date(a.publishedAt) : (a.created_at ? new Date(a.created_at) : new Date())),
            published_at: a.published_at || a.publishedAt,
            createdAt: a.created_at ? new Date(a.created_at) : (a.createdAt ? new Date(a.createdAt) : new Date()),
            updatedAt: a.updated_at || a.updatedAt
        })).sort((a: any, b: any) => {
            const timeA = new Date(a.publishedAt || a.createdAt || 0).getTime();
            const timeB = new Date(b.publishedAt || b.createdAt || 0).getTime();
            return timeB - timeA;
        });
    },

    unlockArticle: async (projectId: string, masterArticleId: string): Promise<{ id: string }> => {
        if (isMockMode) {
            const newId = `unlocked-${Date.now()}`;
            const master = localArticles.find(a => String(a.id) === String(masterArticleId) || String(a.masterArticleId) === String(masterArticleId));
            const now = new Date();
            const newArt: Article = {
                id: newId,
                projectId,
                masterArticleId,
                title: master?.title || 'Artículo Desbloqueado',
                slug: master?.slug || `articulo-${Date.now()}`,
                description: master?.description || '',
                contentHtml: master?.contentHtml || '',
                keyword: master?.keyword || '',
                seoScore: 0,
                status: 'draft',
                isUnlocked: true,
                isGenerated: false,
                isActive: true,
                createdAt: now,
                publishedAt: now,
                psychologicalStrategy: master?.psychologicalStrategy
            };
            localArticles.unshift(newArt);
            return { id: newId };
        }
        const res = await fetchWithFallback('/articles/unlock-article', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, masterArticleId })
        });
        apiCache.summary = null;
        return res;
    },
  
    getArticleById: async (id: string): Promise<Article | null> => {
      if (isMockMode) {
          const art = localArticles.find(a => a.id === id);
          return art ? Promise.resolve(art) : Promise.resolve(null);
      }
      if (apiCache.articleDetails[id]) return apiCache.articleDetails[id];
      try {
          const a = await fetchWithFallback(`/articles/${id}`, { headers: getAuthHeaders() });
          const mapped: Article = {
                id: a.id.toString(),
                projectId: (a.project_id || a.projectId) ? String(a.project_id || a.projectId) : undefined,
                masterArticleId: a.master_article_id ? String(a.master_article_id) : undefined,
                pageId: a.page_id ? a.page_id.toString() : undefined,
                isActive: !!a.is_active,
                title: a.title,
                slug: a.slug,
                description: a.description || '',
                contentHtml: a.content_html,
                featuredImage: a.featured_image,
                keyword: a.keyword,
                seoScore: a.seo_score || 0,
                metaTitle: a.meta_title,
                metaDescription: a.meta_description || '',
                psychologicalStrategy: typeof a.psychological_strategy === 'string' ? JSON.parse(a.psychological_strategy) : a.psychological_strategy,
                status: a.status || 'published',
                publishedAt: a.published_at ? new Date(a.published_at) : (a.publishedAt ? new Date(a.publishedAt) : (a.created_at ? new Date(a.created_at) : new Date())),
                createdAt: a.created_at ? new Date(a.created_at) : new Date()
          };
          apiCache.articleDetails[id] = mapped;
          return mapped;
      } catch (e) { return null; }
    },
  
    saveArticle: async (article: Omit<Article, 'id' | 'createdAt'>): Promise<Article> => {
        const now = new Date();
        if (isMockMode) {
            const newArticle: Article = { 
                ...article, 
                id: `mock-art-${Date.now()}`, 
                createdAt: now,
                publishedAt: article.publishedAt ? new Date(article.publishedAt) : now,
                updatedAt: now
            } as any;
            localArticles.unshift(newArticle);
            return Promise.resolve(newArticle);
        }
        const saved = await fetchWithFallback('/articles', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({
                page_id: article.pageId,
                project_id: article.projectId,
                master_article_id: article.masterArticleId,
                is_generated: article.isGenerated,
                psychological_strategy: article.psychologicalStrategy,
                title: article.title,
                slug: article.slug,
                description: article.description,
                content_html: article.contentHtml,
                featured_image: article.featuredImage,
                keyword: article.keyword,
                seo_score: article.seoScore,
                meta_title: article.metaTitle,
                meta_description: article.metaDescription,
                status: article.status,
                published_at: article.publishedAt || now,
                is_active: article.isActive !== false
            })
        });
        clearCache('articles');
        clearCache('userUsageStats');
        return { 
            ...article, 
            id: saved.id.toString(), 
            createdAt: now,
            publishedAt: article.publishedAt ? new Date(article.publishedAt) : now
        } as any;
    },
  
    updateArticle: async (id: string, article: Partial<Article>): Promise<void> => {
      const now = new Date();
      if (isMockMode) {
          let found = false;
          localArticles = localArticles.map(a => {
              if (String(a.id) === String(id)) {
                  found = true;
                  return { 
                      ...a, 
                      ...article, 
                      publishedAt: article.publishedAt ? new Date(article.publishedAt) : (article.isGenerated ? now : a.publishedAt),
                      updatedAt: now 
                  };
              }
              return a;
          });
          if (!found) {
              const newArt: Article = {
                  id: String(id),
                  title: article.title || 'Artículo',
                  slug: article.slug || `articulo-${Date.now()}`,
                  description: article.description || '',
                  contentHtml: article.contentHtml || '',
                  status: article.status || 'published',
                  isGenerated: article.isGenerated !== undefined ? article.isGenerated : true,
                  isUnlocked: true,
                  isActive: article.isActive !== undefined ? article.isActive : true,
                  createdAt: now,
                  publishedAt: article.publishedAt ? new Date(article.publishedAt) : now,
                  updatedAt: now,
                  ...article
              } as any;
              localArticles.unshift(newArt);
          }
          return Promise.resolve();
      }

      const body: any = {};
      if (article.pageId !== undefined) body.page_id = article.pageId;
      if (article.projectId !== undefined) body.project_id = article.projectId;
      if (article.masterArticleId !== undefined) body.master_article_id = article.masterArticleId;
      if (article.isGenerated !== undefined) body.is_generated = article.isGenerated;
      if (article.psychologicalStrategy !== undefined) body.psychological_strategy = article.psychologicalStrategy;
      if (article.title !== undefined) body.title = article.title;
      if (article.slug !== undefined) body.slug = article.slug;
      if (article.description !== undefined) body.description = article.description;
      if (article.contentHtml !== undefined) body.content_html = article.contentHtml;
      if (article.featuredImage !== undefined) body.featured_image = article.featuredImage;
      if (article.keyword !== undefined) body.keyword = article.keyword;
      if (article.seoScore !== undefined) body.seo_score = article.seoScore;
      if (article.metaTitle !== undefined) body.meta_title = article.metaTitle;
      if (article.metaDescription !== undefined) body.meta_description = article.metaDescription;
      if (article.status !== undefined) body.status = article.status;
      if (article.publishedAt !== undefined) {
          body.published_at = article.publishedAt instanceof Date ? article.publishedAt.toISOString() : article.publishedAt;
      } else if (article.isGenerated) {
          body.published_at = now.toISOString();
      }
      if (article.isActive !== undefined) body.is_active = article.isActive;

      await fetchWithFallback(`/articles/${id}`, {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify(body)
      });
      clearCache('articles');
      clearCache('articleDetails', id);
    },
  
    deleteArticle: async (id: string): Promise<void> => {
      if (isMockMode) {
          localArticles = localArticles.filter(p => p.id !== id);
          return Promise.resolve();
      }
      await fetchWithFallback(`/articles/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
      clearCache('articles');
      clearCache('articleDetails', id);
      clearCache('userUsageStats');
    },
  
    getPublicBlogArticles: async (pageId: string): Promise<Article[]> => {
        if (isMockMode) return Promise.resolve(localArticles.filter(a => a.pageId === pageId));
        if (apiCache.publicBlogArticles[pageId]) return apiCache.publicBlogArticles[pageId];
        const articles = await fetchWithFallback(`/public/pages/${pageId}/blog`);
        const mapped = articles.map((a: any) => ({
            id: a.id.toString(),
            title: a.title,
            slug: a.slug,
            description: a.description,
            metaDescription: a.meta_description, 
            featuredImage: a.featured_image,
            publishedAt: new Date(a.published_at),
            contentHtml: '' 
        } as Article));
        apiCache.publicBlogArticles[pageId] = mapped;
        return mapped;
    },
  
    getPublicArticle: async (slug: string): Promise<Article | null> => {
        if (isMockMode) {
            const art = localArticles.find(a => a.slug === slug);
            return art ? Promise.resolve(art) : Promise.resolve(null);
        }
        if (apiCache.publicArticleDetails[slug]) return apiCache.publicArticleDetails[slug];
        const article = await fetchWithFallback(`/public/articles/${slug}`);
        const mapped = {
            id: article.id.toString(),
            title: article.title,
            slug: article.slug,
            description: article.description,
            contentHtml: article.content_html,
            featuredImage: article.featured_image,
            metaTitle: article.meta_title,
            metaDescription: article.meta_description,
            psychologicalStrategy: safeJsonParse(article.psychological_strategy, 'article.psychological_strategy'),
            publishedAt: new Date(article.published_at),
            status: article.status,
            createdAt: new Date(article.created_at),
            keyword: '',
            seoScore: 0
        };
        apiCache.publicArticleDetails[slug] = mapped;
        return mapped;
    },
    
    testConnection: async (): Promise<{ success: boolean; message: string }> => {
        if (isMockMode) return { success: true, message: "Mock Mode Active" };
        try {
            const data = await fetchWithFallback('/debug/db-status');
            return { success: data.status === 'online', message: data.server_version || 'OK' };
        } catch (error: any) {
            return { success: false, message: error.message };
        }
    },
  
    getUsers: async (): Promise<User[]> => {
        if (isMockMode) return Promise.resolve([MOCK_USER]);
        if (apiCache.usersList) return apiCache.usersList;
        const users = await fetchWithFallback('/admin/users', { headers: getAuthHeaders() });
        apiCache.usersList = users;
        return users;
    },
  
    updateUser: async (id: string, data: { role: string, planLimits: PlanLimits, isActive: boolean, password?: string }) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback(`/admin/users/${id}`, { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify(data) });
        clearCache('adminUserResources');
        clearCache('usersList');
        clearCache('userSubscriptions');
        clearCache('projects');
        clearCache('summary');
        try {
            window.dispatchEvent(new CustomEvent('app-plan-updated', { detail: { userId: id } }));
            localStorage.setItem('app_last_plan_update', Date.now().toString());
        } catch {}
    },
  
    deleteUser: async (id: string) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback(`/admin/users/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
        clearCache('adminUserResources');
        clearCache('usersList');
    },
  
    getAdminUserResources: async (userId: string, type: 'projects' | 'pages' | 'articles' | 'emails' | 'whatsapp' | 'hooks' | 'carousels'): Promise<any[]> => {
        if (isMockMode) {
            if (type === 'projects') return Promise.resolve([...localProjects]);
            if (type === 'pages') return Promise.resolve([...localPages]);
            if (type === 'articles') return Promise.resolve([...localArticles]);
            return Promise.resolve([]);
        }
        const cacheKey = `${userId}_${type}`;
        if (apiCache.adminUserResources[cacheKey]) return apiCache.adminUserResources[cacheKey];
        const resources = await fetchWithFallback(`/admin/users/${userId}/resources?type=${type}`, { headers: getAuthHeaders() });
        apiCache.adminUserResources[cacheKey] = resources;
        return resources;
    },
  
    getUserPayments: async (userId: string): Promise<any[]> => {
        if (apiCache.userPayments[userId]) return apiCache.userPayments[userId];
        const payments = await fetchWithFallback(`/admin/users/${userId}/payments`, { headers: getAuthHeaders() });
        apiCache.userPayments[userId] = payments;
        return payments;
    },

    getMyBillingHistory: async (): Promise<any[]> => {
        if (isMockMode) return Promise.resolve([]);
        return await fetchWithFallback('/auth/me/billing-history', { headers: getAuthHeaders() });
    },

    getUserSubscriptions: async (userId: string): Promise<any[]> => {
        if (isMockMode) return Promise.resolve([]);
        if (apiCache.userSubscriptions[userId]) return apiCache.userSubscriptions[userId];
        const subscriptions = await fetchWithFallback(`/admin/users/${userId}/subscriptions`, { headers: getAuthHeaders() });
        apiCache.userSubscriptions[userId] = subscriptions;
        return subscriptions;
    },

    getAllPayments: async (): Promise<any[]> => {
        return await fetchWithFallback('/admin/all-payments', { headers: getAuthHeaders() });
    },

    getAllSubscriptions: async (): Promise<any[]> => {
        return await fetchWithFallback('/admin/all-subscriptions', { headers: getAuthHeaders() });
    },

    adminUpdateSubscription: async (subscriptionId: string, data: any): Promise<void> => {
        await fetchWithFallback(`/admin/subscriptions/${subscriptionId}`, { 
            method: 'PUT', 
            headers: getAuthHeaders(), 
            body: JSON.stringify(data) 
        });
        clearCache('userSubscriptions');
        clearCache('usersList');
        clearCache('projects');
        clearCache('summary');
        try {
            window.dispatchEvent(new CustomEvent('app-plan-updated', { detail: { subscriptionId } }));
            localStorage.setItem('app_last_plan_update', Date.now().toString());
        } catch {}
    },

    adminCreateSubscription: async (
        userId: string,
        planId: string,
        options?: {
            periodicity?: 'Mensual' | 'Anual';
            price?: number;
            startDate?: string;
            expiresAt?: string;
            paymentMethod?: string;
            recordPayment?: boolean;
        }
    ): Promise<any> => {
        const res = await fetchWithFallback(`/admin/users/${userId}/subscriptions`, { 
            method: 'POST', 
            headers: getAuthHeaders(), 
            body: JSON.stringify({ planId, status: 'active', ...(options || {}) }) 
        });
        clearCache('userSubscriptions');
        clearCache('usersList');
        clearCache('projects');
        clearCache('summary');
        try {
            window.dispatchEvent(new CustomEvent('app-plan-updated', { detail: { userId } }));
            localStorage.setItem('app_last_plan_update', Date.now().toString());
        } catch {}
        return res;
    },

    adminUpdateProject: async (projectId: string, data: any): Promise<void> => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback(`/admin/projects/${projectId}`, { 
            method: 'PUT', 
            headers: getAuthHeaders(), 
            body: JSON.stringify(data) 
        });
        clearCache('projects');
    },
  
    getSystemLogs: async (page: number, filters: { action?: string, search?: string }): Promise<SystemLog[]> => {
        if (isMockMode) return Promise.resolve([]);
        const cacheKey = `${page}_${JSON.stringify(filters)}`;
        if (apiCache.systemLogs[cacheKey]) return apiCache.systemLogs[cacheKey];
        let query = `?page=${page}`;
        if (filters.action) query += `&action=${filters.action}`;
        if (filters.search) query += `&search=${filters.search}`;
        const logs = await fetchWithFallback('/admin/logs' + query, { headers: getAuthHeaders() });
        apiCache.systemLogs[cacheKey] = logs;
        return logs;
    },
  
    getUserUsageStats: async (userId: string): Promise<UserUsageStats> => {
        if (isMockMode) return Promise.resolve({ projects: 5, landings: 2, articles: 1, hooks: 0 });
        if (apiCache.userUsageStats[userId]) return apiCache.userUsageStats[userId];
        const stats = await fetchWithFallback(`/admin/users/${userId}/stats`, { headers: getAuthHeaders() });
        apiCache.userUsageStats[userId] = stats;
        return stats;
    },

    getAdminUserAttribution: async (userId: string): Promise<AdminUserAttributionResponse> => {
        if (isMockMode) {
            return Promise.resolve({
                attribution: null,
                diagnostic: {
                    state: 'legacy_user',
                    label: 'Usuario anterior a Fase 1A',
                    description: 'Modo demo local sin registro de atribución en base de datos.',
                    errorCode: null,
                    recordedAt: null
                }
            });
        }
        const res = await fetchWithFallback(`/admin/users/${userId}/attribution`, { headers: getAuthHeaders() });
        return {
            attribution: (res?.attribution as UserAttribution | null) ?? null,
            diagnostic: res?.diagnostic ?? {
                state: res?.attribution ? 'captured' : 'legacy_user',
                label: res?.attribution ? 'Atribución capturada' : 'Usuario anterior a Fase 1A',
                description: res?.attribution
                    ? 'Origen de adquisición registrado.'
                    : 'Cuenta creada antes de activar el sistema de atribución.',
                errorCode: null,
                recordedAt: res?.attribution?.createdAt ?? null
            }
        };
    },

    getAdminUserCommercialActivity: async (userId: string): Promise<AdminUserCommercialActivityResponse> => {
        if (isMockMode) {
            return Promise.resolve({
                commercialActivity: null
            });
        }
        const res = await fetchWithFallback(`/admin/users/${userId}/commercial-activity`, { headers: getAuthHeaders() });
        return {
            commercialActivity: (res?.commercialActivity as UserCommercialActivity | null) ?? null
        };
    },

    getAdminUserCommercialTracking: async (userId: string): Promise<AdminUserCommercialTrackingResponse> => {
        if (isMockMode) {
            return Promise.resolve({ tracking: null });
        }
        const res = await fetchWithFallback(`/admin/users/${userId}/commercial-tracking`, { headers: getAuthHeaders() });
        return {
            tracking: (res?.tracking as UserCommercialTracking | null) ?? null
        };
    },

    getAdminHostingFunnel: async (
        params: Record<string, string | number | null | undefined> = {}
    ): Promise<HostingFunnelResponse> => {
        const qs = new URLSearchParams();
        Object.entries(params).forEach(([k, v]) => {
            if (v !== undefined && v !== null && String(v).trim() !== '') {
                qs.set(k, String(v).trim());
            }
        });
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        const res = await fetch(`${API_URL}/admin/commercial-intelligence/hosting/funnel${suffix}`, {
            method: 'GET',
            headers: getAuthHeaders()
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err: any = new Error(body?.error || `Error ${res.status} al consultar el embudo comercial.`);
            err.status = res.status;
            err.code = body?.code || 'HTTP_ERROR';
            throw err;
        }
        return body as HostingFunnelResponse;
    },

    getAdminHostingEngagement: async (
        params: Record<string, string | number | null | undefined> = {}
    ): Promise<HostingEngagementResponse> => {
        const qs = new URLSearchParams();
        Object.entries(params).forEach(([k, v]) => {
            if (v !== undefined && v !== null && String(v).trim() !== '') {
                qs.set(k, String(v).trim());
            }
        });
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        const res = await fetch(`${API_URL}/admin/commercial-intelligence/hosting/engagement${suffix}`, {
            method: 'GET',
            headers: getAuthHeaders()
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err: any = new Error(body?.error || `Error ${res.status} al consultar el engagement comercial.`);
            err.status = res.status;
            err.code = body?.code || 'HTTP_ERROR';
            throw err;
        }
        return body as HostingEngagementResponse;
    },

    getAdminHostingAttribution: async (
        params: Record<string, string | number | null | undefined> = {}
    ): Promise<HostingAttributionResponse> => {
        const qs = new URLSearchParams();
        Object.entries(params).forEach(([k, v]) => {
            if (v !== undefined && v !== null && String(v).trim() !== '') {
                qs.set(k, String(v).trim());
            }
        });
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        const res = await fetch(`${API_URL}/admin/commercial-intelligence/hosting/attribution${suffix}`, {
            method: 'GET',
            headers: getAuthHeaders()
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err: any = new Error(body?.error || `Error ${res.status} al consultar la atribución comercial.`);
            err.status = res.status;
            err.code = body?.code || 'HTTP_ERROR';
            throw err;
        }
        return body as HostingAttributionResponse;
    },

    getAdminUserCommercialIntelligence: async (
        userId: string | number,
        params: Record<string, string | number | null | undefined> = {}
    ): Promise<AdminUserCommercialIntelligenceResponse> => {
        const qs = new URLSearchParams();
        Object.entries(params).forEach(([k, v]) => {
            if (v !== undefined && v !== null && String(v).trim() !== '') {
                qs.set(k, String(v).trim());
            }
        });
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        const res = await fetch(`${API_URL}/admin/users/${encodeURIComponent(String(userId))}/commercial-intelligence${suffix}`, {
            method: 'GET',
            headers: getAuthHeaders()
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err: any = new Error(body?.error || `Error ${res.status} al consultar la inteligencia comercial del usuario.`);
            err.status = res.status;
            err.code = body?.code || 'HTTP_ERROR';
            throw err;
        }
        return body as AdminUserCommercialIntelligenceResponse;
    },

    updateAdminUserWhatsappContact: async (
        userId: string,
        payload: { whatsappExternalId: string | null; commercialNote?: string | null }
    ): Promise<AdminUserCommercialTrackingResponse> => {
        const res = await fetchWithFallback(`/admin/users/${userId}/commercial-tracking/contact`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify(payload)
        });
        return {
            tracking: (res?.tracking as UserCommercialTracking | null) ?? null
        };
    },

    generateAdminUserDreamhostReferralLink: async (
        userId: string,
        regenerate = false
    ): Promise<{
        referralCode: string;
        affiliateLink: string;
        created: boolean;
        previousReferralCode?: string | null;
        tracking: UserCommercialTracking | null;
    }> => {
        const res = await fetchWithFallback(`/admin/users/${userId}/commercial-tracking/referral-link`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ regenerate })
        });
        return {
            referralCode: res?.referralCode,
            affiliateLink: res?.affiliateLink,
            created: Boolean(res?.created),
            previousReferralCode: res?.previousReferralCode ?? null,
            tracking: (res?.tracking as UserCommercialTracking | null) ?? null
        };
    },

    createAdminUserDreamhostOperation: async (
        userId: string,
        payload: DreamhostOperationPayload
    ): Promise<{ operation: DreamhostOperation | null; tracking: UserCommercialTracking | null }> => {
        const res = await fetchWithFallback(`/admin/users/${userId}/commercial-tracking/dreamhost-operations`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(payload)
        });
        return {
            operation: (res?.operation as DreamhostOperation | null) ?? null,
            tracking: (res?.tracking as UserCommercialTracking | null) ?? null
        };
    },

    updateAdminUserDreamhostOperation: async (
        userId: string,
        operationId: number,
        payload: DreamhostOperationPayload
    ): Promise<{ operation: DreamhostOperation | null; tracking: UserCommercialTracking | null }> => {
        const res = await fetchWithFallback(`/admin/users/${userId}/commercial-tracking/dreamhost-operations/${operationId}`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify(payload)
        });
        return {
            operation: (res?.operation as DreamhostOperation | null) ?? null,
            tracking: (res?.tracking as UserCommercialTracking | null) ?? null
        };
    },

    getMyDreamhostHostingLink: async (): Promise<{
        affiliateLink: string;
        referralCode: string | null;
        source: string;
        whatsappPendingAssignment: boolean;
        created: boolean;
    }> => {
        const genericFallback = buildDreamhostGenericAffiliateLink({ source: DREAMHOST_SOURCES.HOSTING_PAGE });
        if (isMockMode) {
            return {
                affiliateLink: genericFallback,
                referralCode: null,
                source: DREAMHOST_SOURCES.HOSTING_PAGE,
                whatsappPendingAssignment: true,
                created: false
            };
        }
        const res = await fetchWithFallback('/auth/me/dreamhost-link', {
            headers: getAuthHeaders()
        });
        return {
            affiliateLink: typeof res?.affiliateLink === 'string' && res.affiliateLink.trim() ? res.affiliateLink : genericFallback,
            referralCode: typeof res?.referralCode === 'string' ? res.referralCode : null,
            source: typeof res?.source === 'string' ? res.source : DREAMHOST_SOURCES.HOSTING_PAGE,
            whatsappPendingAssignment: Boolean(res?.whatsappPendingAssignment),
            created: Boolean(res?.created)
        };
    },

    getUserResources: async (type: string, params?: { projectId?: string, page?: number, limit?: number }): Promise<any> => {
        if (isMockMode) return Promise.resolve([]);
        let url = `/auth/me/resources?type=${type}`;
        if (params) {
            if (params.projectId) url += `&projectId=${params.projectId}`;
            if (params.page) url += `&page=${params.page}`;
            if (params.limit) url += `&limit=${params.limit}`;
        }
        return await fetchWithFallback(url, { headers: getAuthHeaders() });
    },
  
    getCoursesList: async (): Promise<any[]> => {
        if (isMockMode) return Promise.resolve(localCourses);
        if (apiCache.courses) return apiCache.courses;
        const courses = await fetchWithFallback('/courses', { headers: getAuthHeaders() });
        apiCache.courses = courses;
        return courses;
    },
  
    getCourseBySlug: async (slug: string): Promise<any> => {
        if (isMockMode) {
            const course = localCourses.find(c => c.slug === slug);
            if (course) return Promise.resolve({ ...course, learningPoints: [], modules: course.modules?.map(m => ({...m, lessons: []})) || [] });
            return Promise.resolve({ id: 'mock-course', title: 'Curso Mock (Modo Offline)', modules: [] });
        }
        if (apiCache.courseDetails[slug]) return apiCache.courseDetails[slug];
        const course = await fetchWithFallback(`/courses/${slug}`, { headers: getAuthHeaders() });
        apiCache.courseDetails[slug] = course;
        return course;
    },
  
    getModuleLessons: async (moduleId: string): Promise<CourseLesson[]> => {
        if (isMockMode) {
            const module = localCourses.flatMap(c => c.modules).find(m => m.id === moduleId);
            return Promise.resolve(module?.lessons || []);
        }
        if (apiCache.moduleLessons[moduleId]) return apiCache.moduleLessons[moduleId];
        const lessons = await fetchWithFallback(`/modules/${moduleId}/lessons`, { headers: getAuthHeaders() });
        apiCache.moduleLessons[moduleId] = lessons;
        return lessons;
    },
  
    getAdminCourses: async (): Promise<Course[]> => {
        if (isMockMode) return Promise.resolve(localCourses);
        const courses = await fetchWithFallback('/admin/courses', { headers: getAuthHeaders() });
        if (Array.isArray(courses) && courses.length > 0) {
            localCourses = courses;
            persistLocalCourses();
        }
        return courses;
    },
  
    saveCourse: async (course: Course): Promise<Course> => {
        if (isMockMode) {
            if (course.id) {
                localCourses = localCourses.map(c => c.id === course.id ? course : c);
                persistLocalCourses();
                return Promise.resolve(course);
            } else {
                const newCourse = { ...course, id: `new-${Date.now()}` };
                localCourses.push(newCourse);
                persistLocalCourses();
                return Promise.resolve(newCourse);
            }
        }
        const method = course.id ? 'PUT' : 'POST';
        const endpoint = course.id ? `/admin/courses/${course.id}` : '/admin/courses';
        const res = await fetchWithFallback(endpoint, { method: method, headers: getAuthHeaders(), body: JSON.stringify(course) });
        
        // Mantener sincronizado localCourses y localStorage
        if (course.id) {
            localCourses = localCourses.map(c => c.id === course.id ? course : c);
        } else if (res?.id) {
            localCourses.push({ ...course, id: res.id.toString() });
        }
        persistLocalCourses();

        clearCache('courses');
        if (course.slug) clearCache('courseDetails', course.slug);
        return res;
    },

    toggleModuleDefaultExpanded: async (courseId: string, moduleId: string, isExpanded?: boolean): Promise<{ success: boolean; is_expanded_default: boolean }> => {
        // 1. Actualizar estado en memoria y persistir en localStorage inmediatamente
        let newStatus = isExpanded;
        localCourses = localCourses.map(c => {
            if (String(c.id) === String(courseId) && c.modules) {
                return {
                    ...c,
                    modules: c.modules.map(m => {
                        if (String(m.id) === String(moduleId)) {
                            newStatus = isExpanded !== undefined ? isExpanded : !m.is_expanded_default;
                            return { ...m, is_expanded_default: newStatus };
                        }
                        return m;
                    })
                };
            }
            return c;
        });
        persistLocalCourses();

        // 2. Limpiar cachés
        clearCache('courses');
        const course = localCourses.find(c => String(c.id) === String(courseId));
        if (course?.slug) clearCache('courseDetails', course.slug);

        if (isMockMode) {
            return Promise.resolve({ success: true, is_expanded_default: !!newStatus });
        }

        // 3. Persistir en base de datos vía API
        try {
            const res = await fetchWithFallback(`/admin/modules/${moduleId}/toggle-expanded`, {
                method: 'PATCH',
                headers: getAuthHeaders(),
                body: JSON.stringify({ is_expanded_default: newStatus, courseId })
            });
            return res;
        } catch (err) {
            console.warn('[API] PATCH /modules/:moduleId/toggle-expanded falló, aplicando guardado completo de curso como respaldo:', err);
            if (course) {
                await api.saveCourse(course);
                return { success: true, is_expanded_default: !!newStatus };
            }
            throw err;
        }
    },
  
    reorderCourses: async (orderedIds: string[]): Promise<void> => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback('/admin/courses/reorder', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ orderedIds }) });
        clearCache('courses');
    },
  
    deleteCourse: async (id: string): Promise<void> => {
        if (isMockMode) {
            localCourses = localCourses.filter(c => c.id !== id);
            persistLocalCourses();
            return Promise.resolve();
        }
        await fetchWithFallback(`/admin/courses/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
        localCourses = localCourses.filter(c => c.id !== id);
        persistLocalCourses();
        clearCache('courses');
    },
  
    getAdminComments: async (): Promise<Comment[]> => {
        if (isMockMode) return Promise.resolve(localComments);
        return await fetchWithFallback('/admin/comments', { headers: getAuthHeaders() });
    },
  
    moderateComment: async (id: string, action: 'toggle_publish' | 'delete'): Promise<void> => {
        if (isMockMode) {
            if (action === 'delete') localComments = localComments.filter(c => c.id !== id);
            else localComments = localComments.map(c => c.id === id ? { ...c, isApproved: !c.isApproved } : c);
            return Promise.resolve();
        }
        await fetchWithFallback(`/admin/comments/${id}`, { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ action }) });
        clearCache('lessonComments');
    },
  
    getComments: async (lessonId: string): Promise<any[]> => {
        if (isMockMode) return Promise.resolve(localComments.filter(c => c.lessonId === lessonId));
        if (apiCache.lessonComments[lessonId]) return apiCache.lessonComments[lessonId];
        const comments = await fetchWithFallback(`/lessons/${lessonId}/comments`, { headers: getAuthHeaders() });
        apiCache.lessonComments[lessonId] = comments;
        return comments;
    },
  
    postComment: async (lessonId: string, content: string, parentId?: string): Promise<void> => {
        if (isMockMode) {
            const newComment: any = { id: `c-${Date.now()}`, lessonId, text: content, user: MOCK_USER.name, userId: MOCK_USER.id, date: new Date().toISOString(), likes: 0, isApproved: false };
            if (parentId) newComment.parentId = parentId;
            localComments.unshift(newComment);
            return Promise.resolve();
        }
        await fetchWithFallback('/comments', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ lessonId, content, parentId }) });
        clearCache('lessonComments', lessonId);
    },
  
    likeComment: async (commentId: string): Promise<void> => {
        if (isMockMode) {
            const comment = localComments.find(c => c.id === commentId);
            if (comment) comment.likes = (comment.likes || 0) + 1;
            return Promise.resolve();
        }
        await fetchWithFallback(`/comments/${commentId}/like`, { method: 'POST', headers: getAuthHeaders() });
    },
  
    getLoginRedirect: async (): Promise<string> => {
        if (isMockMode) return "/dashboard";
        if (apiCache.loginRedirect) return apiCache.loginRedirect;
        try {
            const data = await fetchWithFallback('/settings/redirect');
            apiCache.loginRedirect = data.url;
            return data.url;
        } catch (e) { return "/dashboard"; }
    },

    getActivePaymentMethod: async (): Promise<'stripe' | 'hotmart'> => {
        if (isMockMode) return 'stripe';
        if (apiCache.activePaymentMethod) return apiCache.activePaymentMethod;
        try {
            const data = await fetchWithFallback('/settings/payment-method');
            apiCache.activePaymentMethod = data.method;
            return data.method;
        } catch (e) { return 'stripe'; }
    },

    getSystemMode: async (): Promise<'production' | 'launch'> => {
        if (isMockMode) return 'production';
        if (apiCache.systemMode) return apiCache.systemMode;
        try {
            const data = await fetchWithFallback('/system/mode');
            apiCache.systemMode = data.mode;
            return data.mode;
        } catch (e) { return 'production'; }
    },

    getWizardMode: async (): Promise<boolean> => {
        if (isMockMode) return false;
        if (apiCache.wizardEnabled !== null) return apiCache.wizardEnabled;
        try {
            const data = await fetchWithFallback('/settings/wizard-mode');
            apiCache.wizardEnabled = data.enabled;
            return data.enabled;
        } catch (e) { return true; }
    },
  
    updateLoginRedirect: async (url: string) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback('/admin/settings', { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify({ key: 'after_login_url', value: url }) });
        clearCache('loginRedirect');
    },

    updateActivePaymentMethod: async (method: 'stripe' | 'hotmart') => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback('/admin/settings', { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify({ key: 'active_payment_method', value: method }) });
        clearCache('activePaymentMethod');
    },

    updateSystemMode: async (mode: 'production' | 'launch') => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback('/admin/settings', { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify({ key: 'system_mode', value: mode }) });
        clearCache('systemMode');
    },

    updateWizardMode: async (enabled: boolean) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback('/admin/settings', { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify({ key: 'wizard_enabled', value: enabled ? 'true' : 'false' }) });
        clearCache('wizardEnabled');
    },

    getGlobalSystemeIoSettings: async (): Promise<{ globalKey: string; defaultTagId: string; enabled: boolean; tags: any[]; googleAnalyticsId: string; facebookPixelId: string; googleTagManagerId: string; googleAdsConversionLabel: string }> => {
        if (isMockMode) return { globalKey: '', defaultTagId: '', enabled: false, tags: [], googleAnalyticsId: '', facebookPixelId: '', googleTagManagerId: '', googleAdsConversionLabel: '' };
        return await fetchWithFallback('/admin/systemeio/global-settings', { headers: getAuthHeaders() });
    },

    updateGlobalSystemeIoSettings: async (data: { globalKey: string; defaultTagId: string; enabled: boolean; googleAnalyticsId?: string; facebookPixelId?: string; googleTagManagerId?: string; googleAdsConversionLabel?: string }) => {
        if (isMockMode) return Promise.resolve();
        return await fetchWithFallback('/admin/systemeio/global-settings', { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify(data) });
    },

    getTrackingSettings: async (): Promise<{ googleAnalyticsId: string; facebookPixelId: string; googleTagManagerId: string; googleAdsConversionLabel: string }> => {
        if (isMockMode) return { googleAnalyticsId: '', facebookPixelId: '', googleTagManagerId: '', googleAdsConversionLabel: '' };
        return await fetchWithFallback('/settings/tracking');
    },

    syncPendingUsersToSystemeIo: async (userIds?: string[]): Promise<{ success: boolean; count: number; message: string }> => {
        if (isMockMode) return { success: true, count: 0, message: "Modo mock activo" };
        const res = await fetchWithFallback('/admin/systemeio/sync-users', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ userIds }) });
        clearCache('usersList');
        return res;
    },

    syncUserToSystemeIo: async (userId: string): Promise<{ success: boolean; message: string }> => {
        if (isMockMode) return { success: true, message: "Modo mock activo" };
        const res = await fetchWithFallback(`/admin/systemeio/sync-user/${userId}`, { method: 'POST', headers: getAuthHeaders() });
        clearCache('usersList');
        return res;
    },
  
    getPlans: async (): Promise<Plan[]> => {
        if (isMockMode) return Promise.resolve([]); 
        if (apiCache.plans) return apiCache.plans;
        const plans = await fetchWithFallback('/admin/plans', { headers: getAuthHeaders() });
        apiCache.plans = plans;
        return plans;
    },
  
    getPublicPlans: async (): Promise<Plan[]> => {
        if (isMockMode) {
            const mockPlans: Plan[] = [
                { 
                  id: 'starter', 
                  name: 'Plan Free', 
                  slug: 'starter', 
                  description: 'Plan base para probar la plataforma y crear tu primer proyecto.', 
                  priceMonthly: 0, 
                  currency: 'USD', 
                  limitsConfig: { 
                    planName: 'starter', 
                    maxProjects: 1, 
                    maxLandings: 1, 
                    maxArticles: 3, 
                    maxDomains: 0, 
                    maxEmailSequences: 0,
                    maxEmailSequencesNurturing: 0,
                    maxWhatsAppLaunches: 0, 
                    maxHooks: 7,
                    maxCarousels: 3,
                    features: { whatsappBot: false, blogGenerator: false, emailMarketing: false, removeBranding: false, emailStrategy: false, evergreenStrategy: false } 
                  }, 
                  uiFeatures: ['1 Proyecto Activo', '1 Landing de Captura', '7 Reels y Ganchos IA', '3 Carruseles Magnéticos', '3 Artículos SEO', '1 Video Largo de YouTube'], 
                  isActive: true, 
                  isRecommended: false 
                },
                {
                  id: 'pro',
                  name: 'Pro_Ilimitado',
                  slug: 'pro',
                  description: 'Desbloquea 3 proyectos activos, 3 landings, 1 dominio propio, 31 ganchos IA/mes, 12 carruseles/mes, 12 artículos SEO/mes y 12 videos largos de YouTube/mes.',
                  priceMonthly: 79,
                  currency: 'USD',
                  stripePriceId: 'price_1SdGwIRJVKdziYWKRDtjacOl',
                  limitsConfig: {
                    planName: 'pro',
                    maxProjects: 3,
                    maxLandings: 3,
                    maxArticles: 12,
                    maxDomains: 1,
                    maxEmailSequences: 3,
                    maxEmailSequencesNurturing: 3,
                    maxWhatsAppLaunches: 3,
                    maxHooks: 31,
                    maxCarousels: 12,
                    features: { whatsappBot: true, blogGenerator: true, emailMarketing: true, removeBranding: true, emailStrategy: true, evergreenStrategy: true }
                  },
                  uiFeatures: [
                    '3 Proyectos Activos',
                    '3 Landings y 1 Dominio Propio',
                    '31 Reels y Ganchos IA al mes',
                    '12 Carruseles Magnéticos al mes',
                    '12 Artículos SEO al mes',
                    '12 Videos Largos de YouTube al mes',
                    '3 Secuencias Email Conversión y 3 Nutrición',
                    '3 Lanzamientos WhatsApp',
                    'Soporte Prioritario VIP 1 a 1'
                  ],
                  isActive: true,
                  isRecommended: true
                }
            ];
            return Promise.resolve(mockPlans);
        }
        if (apiCache.publicPlans) return apiCache.publicPlans;
        const plans = await fetchWithFallback('/public/plans');
        const mappedPlans = (plans || []).map((p: any) => ({
            ...p,
            priceMonthly: Number(p.priceMonthly),
            limitsConfig: typeof (p.limits_config || p.limitsConfig) === 'string' ? JSON.parse(p.limits_config || p.limitsConfig) : (p.limits_config || p.limitsConfig),
            uiFeatures: typeof p.uiFeatures === 'string' ? JSON.parse(p.uiFeatures) : p.uiFeatures,
            hotmartId: p.hotmartId,
            hotmartOffer: p.hotmartOffer,
            hotmartCheckoutMode: p.hotmartCheckoutMode,
            isActive: p.isActive === 1 || p.isActive === true,
            isRecommended: p.isRecommended === 1 || p.isRecommended === true
        }));
        apiCache.publicPlans = mappedPlans;
        return mappedPlans;
    },

    getPublicMasterProducts: async (): Promise<Array<{
        id: string;
        name: string;
        productName?: string;
        niche: string;
        description: string;
        shortDescription: string;
        imageUrl: string;
        fullPrice: number;
        commissionRate: number;
    }>> => {
        try {
            const products = await fetchWithFallback('/public/master-products');
            if (Array.isArray(products)) {
                return products;
            }
            return [];
        } catch (err) {
            console.warn('[API] Public master products unavailable:', err);
            return [];
        }
    },
  
    savePlan: async (plan: Plan) => {
        if (isMockMode) return Promise.resolve();
        const method = plan.id ? 'PUT' : 'POST';
        const endpoint = plan.id ? `/admin/plans/${plan.id}` : '/admin/plans';
        const res = await fetchWithFallback(endpoint, { method: method, headers: getAuthHeaders(), body: JSON.stringify(plan) });
        clearCache('plans');
        clearCache('publicPlans');
    },
  
    deletePlan: async (id: string) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback(`/admin/plans/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
        clearCache('plans');
        clearCache('publicPlans');
    },

    getSubscriptionSuccessDetails: async (queryParams: Record<string, string>): Promise<any> => {
        try {
            const search = new URLSearchParams(queryParams).toString();
            const url = `/auth/subscription-success${search ? `?${search}` : ''}`;
            const res = await fetchWithFallback(url, { headers: getAuthHeaders() });
            if (res && res.success) return res;
        } catch (e) {
            console.warn("[API] subscription-success endpoint fallback to mock", e);
        }

        const planSlug = (queryParams.plan || 'pro').toLowerCase();
        const isAnnual = (planSlug === 'annual' || planSlug === 'anual' || planSlug === 'pro-anual' || planSlug === 'yearly');
        const rawAprobado = String(queryParams.aprobado || queryParams.status || '1');
        const buyerName = queryParams.c_name || queryParams.name || queryParams.buyer_name || 'Comprador Hotmart';
        const buyerEmail = queryParams.email || queryParams.buyer_email || '';
        const affCode = queryParams.aff || queryParams.affiliate || '';

        let approvalStatus = 'approved';
        let approvalTitle = '¡Tu Suscripción está 100% Activa!';
        let approvalBadge = 'Pago Aprobado';
        let approvalMessage = 'Hemos procesado tu pedido de Hotmart con éxito. Tu cuenta ya cuenta con todas las herramientas desbloqueadas para que comiences a escalar de inmediato.';

        if (rawAprobado === '2') {
            approvalStatus = 'pending_cash';
            approvalTitle = '¡Orden Registrada! Esperando Pago en Efectivo';
            approvalBadge = 'Pago en Efectivo Pendiente';
            approvalMessage = 'Tu solicitud de pago en efectivo (Baloto, Efecty, OXXO, Boleto, etc.) ha sido generada correctamente en Hotmart. En cuanto realices el pago y el banco lo confirme (suele tardar de 24 a 48 hs), tu suscripción se activará automáticamente.';
        } else if (rawAprobado === '3') {
            approvalStatus = 'pending_paypal';
            approvalTitle = 'Procesando Pago con PayPal';
            approvalBadge = 'Confirmación de PayPal Pendiente';
            approvalMessage = 'Estamos a la espera de la confirmación final por parte de PayPal y Hotmart. Una vez acreditado el pago, tu cuenta se activará de forma inmediata.';
        }

        const calculatedAmount = queryParams.price 
            ? parseFloat(queryParams.price) 
            : (isAnnual ? 470 : 79);

        return {
            success: true,
            approval: {
                code: rawAprobado,
                status: approvalStatus,
                title: approvalTitle,
                badge: approvalBadge,
                message: approvalMessage
            },
            purchase: {
                transactionId: queryParams.transaction || `HP${Date.now().toString().slice(-9)}`,
                status: approvalStatus,
                amount: calculatedAmount,
                currency: queryParams.currency || 'USD',
                date: new Date().toISOString(),
                paymentMethod: rawAprobado === '2' ? 'Efectivo' : (rawAprobado === '3' ? 'PayPal' : 'Hotmart'),
                affiliateCode: affCode
            },
            plan: {
                id: 'pro',
                name: isAnnual ? 'Plan Pro Anual' : 'Plan Pro All-Access',
                slug: isAnnual ? 'annual' : 'pro',
                interval: isAnnual ? 'annual' : 'monthly',
                description: isAnnual 
                    ? 'Acceso total durante 1 año con todas las herramientas de automatización, IA y soporte VIP.' 
                    : 'Acceso completo a la suite de automatización con IA y herramientas para escalar en Hotmart.',
                price: calculatedAmount,
                priceMonthly: 79,
                priceAnnual: 470,
                currency: queryParams.currency || 'USD',
                uiFeatures: [
                    'Generador de Landing Pages con IA de Alta Conversión',
                    'Estrategia de Hooks Persuasivos y Guiones Virales',
                    'Embudos de Venta Ilimitados y Optimizados',
                    'Secuencias Automatizadas de Email Marketing',
                    'Lanzamientos Estratégicos por WhatsApp',
                    'Conexión de Dominios Personalizados',
                    'Acceso VIP a la Academia y Entrenamientos'
                ]
            },
            buyer: {
                name: buyerName,
                email: buyerEmail,
                affiliateCode: affCode,
                isRegistered: false,
                isLoggedIn: false
            }
        };
    },

    activateHotmartAccount: async (data: { email: string; password: string; name?: string; transaction?: string; plan?: string }): Promise<any> => {
        try {
            const res = await fetchWithFallback('/auth/activate-hotmart-account', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            if (res && res.user) return res;
        } catch (e) {
            console.warn("[API] activate-hotmart-account fallback to mock", e);
        }

        const mockUser: User = {
            id: `usr-${Date.now()}`,
            name: data.name || data.email.split('@')[0],
            email: data.email,
            role: 'user',
            planLimits: {
                planName: 'pro',
                maxProjects: 9999,
                maxLandings: 9999,
                maxArticles: 9999,
                maxDomains: 9999,
                maxEmailSequences: 9999,
                maxEmailSequencesNurturing: 9999,
                maxWhatsAppLaunches: 9999,
                maxHooks: 9999,
                features: { whatsappBot: true, blogGenerator: true, emailMarketing: true, removeBranding: true, emailStrategy: true, evergreenStrategy: true }
            }
        };
        const mockToken = `mock-token-${Date.now()}`;
        localStorage.setItem('plataformadeventacom_token', mockToken);
        return { success: true, user: mockUser, token: mockToken };
    },
  
    getContacts: async (): Promise<CRMContact[]> => {
        if (isMockMode) return Promise.resolve([...localCrmContacts]);
        if (apiCache.contacts) return apiCache.contacts;
        const contacts = await fetchWithFallback('/crm/contacts', { headers: getAuthHeaders() });
        const mapped = contacts.map((c: any) => ({
            ...c,
            id: c.id.toString(),
            pageId: c.page_id ? c.page_id.toString() : undefined,
            pageSlug: c.page_slug, 
            lastContactedAt: c.last_contacted_at ? new Date(c.last_contacted_at) : undefined,
            createdAt: new Date(c.created_at),
            updatedAt: new Date(c.updated_at)
        }));
        apiCache.contacts = mapped;
        return mapped;
    },
  
  createContact: async (contact: Omit<CRMContact, 'id' | 'createdAt' | 'updatedAt' | 'lastContactedAt'>): Promise<CRMContact> => {
        if (isMockMode) {
            const newContact: CRMContact = { ...contact, id: `mock-crm-${Date.now()}`, lastContactedAt: undefined, createdAt: new Date(), updatedAt: new Date() };
            localCrmContacts.unshift(newContact);
            return Promise.resolve(newContact);
        }
        const res = await fetchWithFallback('/crm/contacts', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(contact) });
        clearCache('contacts');
        return { ...contact, id: res.id.toString(), createdAt: new Date(), updatedAt: new Date() };
    },
  
    updateContact: async (contact: CRMContact) => {
        if (isMockMode) {
            localCrmContacts = localCrmContacts.map(c => c.id === contact.id ? { ...contact, updatedAt: new Date() } : c);
            return Promise.resolve();
        }
        await fetchWithFallback(`/crm/contacts/${contact.id}`, { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify(contact) });
        clearCache('contacts');
    },
  
    deleteContact: async (id: string) => {
        if (isMockMode) {
            localCrmContacts = localCrmContacts.filter(c => c.id !== id);
            return Promise.resolve();
        }
        await fetchWithFallback(`/crm/contacts/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
        clearCache('contacts');
    },
  
    getContactHistory: async (contactId: string): Promise<CRMActivity[]> => {
        if (isMockMode) return Promise.resolve(localCrmActivities.filter(a => a.contactId === contactId));
        if (apiCache.contactHistory[contactId]) return apiCache.contactHistory[contactId];
        const activities = await fetchWithFallback(`/crm/contacts/${contactId}/history`, { headers: getAuthHeaders() });
        const mapped = activities.map((a: any) => ({
            id: a.id.toString(),
            contact_id: a.contact_id.toString(),
            type: a.type,
            content: a.content,
            createdAt: new Date(a.created_at)
        }));
        apiCache.contactHistory[contactId] = mapped;
        return mapped;
    },
  
    addContactNote: async (contactId: string, content: string) => {
        if (isMockMode) {
            localCrmActivities.unshift({ id: `act-${Date.now()}`, contactId, type: 'note', content, createdAt: new Date() });
            return Promise.resolve();
        }
        await fetchWithFallback(`/crm/contacts/${contactId}/notes`, { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ content }) });
        clearCache('contactHistory', contactId);
    },

    getHotmartData: async (): Promise<any> => {
        if (isMockMode) return Promise.resolve(null);
        if (apiCache.hotmartData) return apiCache.hotmartData;
        try {
            const data = await fetchWithFallback('/admin/hotmart/summary', { headers: getAuthHeaders() });
            apiCache.hotmartData = data;
            return data;
        } catch (e) {
            return null;
        }
    },

    getCRMStats: async (): Promise<any> => {
        if (isMockMode) return { newLeads: 5, contacted: 12, closed: 3 };
        if (apiCache.crmStats) return apiCache.crmStats;
        
        try {
            const stats = await fetchWithFallback('/crm/stats', { headers: getAuthHeaders() });
            apiCache.crmStats = stats;
            return stats;
        } catch (e) {
            return null;
        }
    },

    getNewsFeed: async (): Promise<DashboardNews[]> => {
        if (isMockMode) return MOCK_NEWS;
        if (apiCache.newsFeed) return apiCache.newsFeed;
        
        try {
            const news = await fetchWithFallback('/system/news', { headers: getAuthHeaders() });
            apiCache.newsFeed = news;
            return news;
        } catch (e) {
            return MOCK_NEWS;
        }
    },

    getAdminNews: async (): Promise<DashboardNews[]> => {
        if (isMockMode) return MOCK_NEWS;
        if (apiCache.adminNews) return apiCache.adminNews;
        const news = await fetchWithFallback('/admin/news', { headers: getAuthHeaders() });
        const mapped = news.map((n: any) => ({
            id: n.id.toString(),
            title: n.title,
            content: n.content,
            date: new Date(n.created_at).toLocaleDateString(),
            iconType: n.icon_type
        }));
        apiCache.adminNews = mapped;
        return mapped;
    },

    saveNews: async (news: Partial<DashboardNews>) => {
        if (isMockMode) return;
        const method = news.id ? 'PUT' : 'POST';
        const endpoint = news.id ? `/admin/news/${news.id}` : '/admin/news';
        await fetchWithFallback(endpoint, {
            method: method,
            headers: getAuthHeaders(),
            body: JSON.stringify({
                title: news.title,
                content: news.content,
                icon_type: news.iconType
            })
        });
        clearCache('adminNews');
        clearCache('newsFeed');
        clearCache('newsHistory');
    },

    deleteNews: async (id: string) => {
        if (isMockMode) return;
        await fetchWithFallback(`/admin/news/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
        clearCache('adminNews');
        clearCache('newsFeed');
        clearCache('newsHistory');
    },

    getNewsHistory: async (month?: number, year?: number): Promise<DashboardNews[]> => {
        const cacheKey = `${month || 'all'}_${year || 'all'}`;
        if (apiCache.newsHistory[cacheKey]) return apiCache.newsHistory[cacheKey]!;
        
        let query = '';
        if (month || year) {
            query = '?';
            if (month) query += `month=${month}&`;
            if (year) query += `year=${year}`;
        }
        
        const news = await fetchWithFallback(`/system/news/history${query}`, { headers: getAuthHeaders() });
        apiCache.newsHistory[cacheKey] = news;
        return news;
    },

    getIntegrationSettings: async (): Promise<Record<string, any>> => {
        if (isMockMode) return { getResponseKey: 'gr_mock_key', systemeIoKey: 'sys_mock_key', waWebhook: 'https://wa.mock' };
        if (apiCache.integrationSettings) return apiCache.integrationSettings;
        
        try {
            const settings = await fetchWithFallback('/system/integrations', { headers: getAuthHeaders() });
            apiCache.integrationSettings = settings;
            return settings;
        } catch (e) {
            return {};
        }
    },

    updateIntegrationSettings: async (settings: Record<string, any>) => {
        if (isMockMode) return;
        await fetchWithFallback('/system/integrations', { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify(settings) });
        clearCache('integrationSettings');
    },

    syncPendingLeads: async (tagId?: string): Promise<{ success: boolean; count: number; message: string }> => {
        if (isMockMode) {
            return Promise.resolve({ success: true, count: 2, message: "Sincronización simulada exitosa (Mock Mode)" });
        }
        const res = await fetchWithFallback('/system/integrations/sync-pending', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ tagId })
        });
        clearCache('leads');
        return res;
    },

    syncSingleLead: async (leadId: string, tagId?: string): Promise<{ success: boolean; message: string }> => {
        if (isMockMode) {
            return Promise.resolve({ success: true, message: "Sincronización individual simulada exitosa." });
        }
        return await fetchWithFallback('/system/integrations/sync-single', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ leadId, tagId })
        });
    },

    getSystemeIoTags: async (): Promise<any[]> => {
        if (isMockMode) return [{ id: 1, name: 'Tag Mock A' }, { id: 2, name: 'Tag Mock B' }];
        return await fetchWithFallback('/system/integrations/systemeio/tags', {
            headers: getAuthHeaders()
        });
    },

    createSystemeIoTag: async (name: string): Promise<any> => {
        if (isMockMode) return { id: Date.now(), name };
        return await fetchWithFallback('/system/integrations/systemeio/tags', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ name })
        });
    },

    getEmailSequences: async (): Promise<EmailSequence[]> => {
        if (isMockMode) return Promise.resolve([...MOCK_EMAIL_SEQUENCES]);
        if (apiCache.emailSequences) return apiCache.emailSequences;
        const data = await fetchWithFallback('/email/sequences', { headers: getAuthHeaders() });
        const mapped = data.map((seq: any) => ({
            ...seq,
            id: String(seq.id),
            projectId: String(seq.project_id),
            projectName: seq.project_name,
            tagName: seq.tag_name || 'Sin etiqueta',
            type: seq.type || 'conversion',
            createdAt: new Date(seq.created_at),
            generatedDays: seq.generatedDays || []
        }));
        apiCache.emailSequences = mapped;
        return mapped;
    },

    createEmailSequence: async (projectId: string, name?: string, type: 'conversion' | 'nurturing' = 'conversion'): Promise<{ id: string; isNew: boolean }> => {
        if (isMockMode) return Promise.resolve({ id: 'mock-seq-1', isNew: true });
        const res = await fetchWithFallback('/email/sequences', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, name, type })
        });
        clearCache('emailSequences');
        return res;
    },

    deleteEmailSequence: async (id: string) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback(`/email/sequences/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
        clearCache('emailSequences');
    },

    getSequenceMessages: async (sequenceId: string): Promise<EmailMessage[]> => {
        if (isMockMode) return Promise.resolve(MOCK_EMAIL_MESSAGES.filter(m => m.sequenceId === sequenceId));
        return await fetchWithFallback(`/email/sequences/${sequenceId}/messages`, { headers: getAuthHeaders() });
    },

    updateEmailMessage: async (messageId: string, data: Partial<EmailMessage>) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback(`/email/messages/${messageId}`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify(data)
        });
        clearCache('emailSequences');
    },

    deleteEmailMessage: async (messageId: string) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback(`/email/messages/${messageId}`, { method: 'DELETE', headers: getAuthHeaders() });
        clearCache('emailSequences');
    },

    upsertEmailMessage: async (data: { sequenceId: string, dayIndex: number, subject: string, contentHtml: string, type: 'conversion' | 'nurturing', pilarType?: string, purpose?: string, redirectType?: string, redirectUrl?: string }) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback(`/email/messages/upsert`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(data)
        });
        clearCache('emailSequences');
    },

    generateFullEmailSequence: async (projectId: string, sequenceData: any[], type: 'conversion' | 'nurturing' = 'conversion'): Promise<void> => {
        if (isMockMode) {
            await new Promise(resolve => setTimeout(resolve, 3000));
            return Promise.resolve();
        }
        await fetchWithFallback(`/email/sequences/generate-full`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, sequenceData, type })
        });
        clearCache('emailSequences');
        clearCache('projectDetails', projectId);
    },

    generateEvergreenEmail: async (projectId: string, articleData: { title: string, description: string, contentHtml: string, slug?: string }): Promise<any> => {
        if (isMockMode) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            return { subject: "Email de Nutrición (Mock)", body: "<p>Contenido del correo generado en modo mock.</p>" };
        }
        return await fetchWithFallback('/email/generate-evergreen', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, articleData })
        });
    },

    getWhatsAppLaunches: async (): Promise<WhatsAppLaunch[]> => {
        if (isMockMode) return [];
        if (apiCache.waLaunches) return apiCache.waLaunches;
        const data = await fetchWithFallback('/whatsapp-launch/launches', { headers: getAuthHeaders() });
        const mapped = data.map((l: any) => ({
            ...l,
            id: String(l.id),
            projectId: String(l.project_id),
            projectName: l.project_name,
            createdAt: new Date(l.created_at),
            messages: typeof l.data_json === 'string' ? JSON.parse(l.data_json) : (l.data_json || []),
            launchDate: l.launch_date ? new Date(l.launch_date) : undefined,
            launchTime: l.launch_time || undefined
        }));
        apiCache.waLaunches = mapped;
        return mapped;
    },

    getWhatsAppLaunchByProject: async (projectId: string): Promise<WhatsAppLaunch | null> => {
        if (isMockMode) return null;
        try {
            const l = await fetchWithFallback(`/whatsapp-launch/launches/by-project/${projectId}`, { headers: getAuthHeaders() });
            return {
                ...l,
                id: String(l.id),
                projectId: String(l.project_id),
                projectName: l.project_name,
                createdAt: new Date(l.created_at),
                messages: typeof l.data_json === 'string' ? JSON.parse(l.data_json) : (l.data_json || []),
                launchDate: l.launch_date ? new Date(l.launch_date) : undefined,
                launchTime: l.launch_time || undefined
            };
        } catch (e) {
            return null;
        }
    },

    createWhatsAppLaunch: async (projectId: string, name?: string): Promise<{ id: string }> => {
        if (isMockMode) return Promise.resolve({ id: 'mock-wa-1' });
        const res = await fetchWithFallback('/whatsapp-launch/launches', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, name })
        });
        clearCache('waLaunches');
        return res;
    },

    updateWhatsAppLaunch: async (launchId: string, data: Partial<WhatsAppLaunch>) => {
        if (isMockMode) return Promise.resolve();
        const payload = { ...data };
        if (payload.messages) {
            (payload as any).data_json = JSON.stringify(payload.messages);
            delete payload.messages;
        }
        if (payload.launchDate) {
            (payload as any).launch_date = typeof payload.launchDate === 'string' ? payload.launchDate : (payload.launchDate as Date).toISOString().split('T')[0];
            delete payload.launchDate;
        }
        if (payload.launchTime) {
            (payload as any).launch_time = payload.launchTime;
            delete payload.launchTime;
        }
        await fetchWithFallback(`/whatsapp-launch/launches/${launchId}`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify(payload)
        });
        clearCache('waLaunches');
    },

    deleteWhatsAppLaunch: async (id: string) => {
        if (isMockMode) return Promise.resolve();
        await fetchWithFallback(`/whatsapp-launch/launches/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
        clearCache('waLaunches');
    },

    ////////// Actualización: Métodos para Tickets de Soporte - 12/06/2025 //////////
    submitSupportTicket: async (data: { itemName: string; reason: string; userName?: string; userEmail?: string }): Promise<void> => {
        if (isMockMode) {
            // console.log("Mock Support Ticket Submitted:", data);
            const newTicket: SupportTicket = {
                id: `ticket-${Date.now()}`,
                userId: "user-1",
                userName: data.userName || MOCK_USER.name || "Usuario Demo",
                userEmail: data.userEmail || MOCK_USER.email || "beta@gmail.com",
                itemName: data.itemName,
                reason: data.reason,
                status: 'pending',
                createdAt: new Date().toISOString()
            };
            localSupportTickets = [newTicket, ...localSupportTickets];
            return Promise.resolve();
        }
        await fetchWithFallback('/support/tickets', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(data)
        });
        clearCache('supportTickets');
    },

    getAdminSupportTickets: async (): Promise<SupportTicket[]> => {
        if (isMockMode) return localSupportTickets;
        if (apiCache.supportTickets) return apiCache.supportTickets;
        const tickets = await fetchWithFallback('/admin/support/tickets', { headers: getAuthHeaders() });
        apiCache.supportTickets = tickets;
        return tickets;
    },
    ////////// Fin de actualización //////////

    /* Actualización: Métodos para el sistema dinámico de Hooks de Atracción - 01/01/2026 */
    getProjectHooks: async (projectId: string, options?: { skipMaster?: boolean; limitMaster?: number; search?: string }): Promise<ProjectHook[]> => {
        if (isMockMode) return MOCK_PROJECT_HOOKS;
        let url = `/hooks/project/${projectId}`;
        if (options) {
            const params = new URLSearchParams();
            if (options.search && options.search.trim()) params.append('search', options.search.trim());
            if (options.skipMaster) params.append('skipMaster', 'true');
            if (options.limitMaster) params.append('limitMaster', String(options.limitMaster));
            const qs = params.toString();
            if (qs) url += `?${qs}`;
        }
        return await fetchWithFallback(url, { headers: getAuthHeaders() });
    },

    getHooksLibrary: async (page: number, limit: number, masterProjectId?: string, projectId?: string): Promise<{ hooks: any[], total: number }> => {
        if (isMockMode) {
            const start = (page - 1) * limit;
            const end = start + limit;
            return {
                hooks: MOCK_PROJECT_HOOKS.slice(start, end),
                total: MOCK_PROJECT_HOOKS.length
            };
        }
        let url = `/hooks/library?page=${page}&limit=${limit}`;
        if (masterProjectId) url += `&masterProjectId=${masterProjectId}`;
        if (projectId) url += `&projectId=${projectId}`;
        return await fetchWithFallback(url, { headers: getAuthHeaders() });
    },

    unlockSingleHook: async (projectId: string, masterHookId: string, isGenerated?: boolean): Promise<{ id: string }> => {
        if (isMockMode) return { id: `unlocked-${Date.now()}` };
        const cleanMasterId = String(masterHookId).replace('available-', '');
        const res = await fetchWithFallback('/hooks/unlock-single', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, masterHookId: cleanMasterId, isGenerated })
        });
        apiCache.summary = null;
        return res;
    },

    unlockMultipleHooks: async (projectId: string, masterHookIds?: string[], isGenerated?: boolean, count?: number): Promise<{ success: boolean; results: any[] }> => {
        if (isMockMode) return { success: true, results: (masterHookIds || []).map(id => ({ id: `unlocked-${id}-${Date.now()}` })) };
        const cleanIds = (masterHookIds || []).map(id => String(id).replace('available-', '')).filter(Boolean);
        const res = await fetchWithFallback('/hooks/unlock-multiple', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, masterHookIds: cleanIds, isGenerated, count: count || 3 })
        });
        apiCache.summary = null;
        return res;
    },

    unlockMoreHooks: async (projectId: string): Promise<{ success: boolean; count: number; message: string }> => {
        if (isMockMode) return { success: true, count: 10, message: "10 nuevos ganchos añadidos a tu estrategia." };
        const res = await fetchWithFallback(`/hooks/unlock-more/${projectId}`, {
            method: 'POST',
            headers: getAuthHeaders()
        });
        apiCache.summary = null;
        return res;
    },

    updateProjectHook: async (hookId: string, data: Partial<ProjectHook>): Promise<void> => {
        if (isMockMode) return;
        const cleanId = String(hookId).replace('available-', '');
        await fetchWithFallback(`/hooks/${cleanId}`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify(data)
        });
    },
    
    createProjectHook: async (projectId: string, hookData: any): Promise<any> => {
        if (isMockMode) return { id: `manual-${Date.now()}`, ...hookData };
        const res = await fetchWithFallback('/hooks', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, ...hookData })
        });
        apiCache.summary = null;
        return res;
    },

    deleteProjectHook: async (hookId: string): Promise<void> => {
        if (isMockMode) return;
        const cleanId = String(hookId).replace('available-', '');
        await fetchWithFallback(`/hooks/${cleanId}`, {
            method: 'DELETE',
            headers: getAuthHeaders()
        });
        apiCache.summary = null;
    },

    /* Métodos para el nuevo sistema dinámico de Carruseles Magnéticos - 28/09/2026 */
    getProjectCarousels: async (projectId: string, options?: { skipMaster?: boolean; limitMaster?: number; search?: string }): Promise<ProjectCarousel[]> => {
        if (isMockMode) return [];
        let url = `/carousels/project/${projectId}`;
        if (options) {
            const params = new URLSearchParams();
            if (options.search && options.search.trim()) params.append('search', options.search.trim());
            if (options.skipMaster) params.append('skipMaster', 'true');
            if (options.limitMaster) params.append('limitMaster', String(options.limitMaster));
            const qs = params.toString();
            if (qs) url += `?${qs}`;
        }
        return await fetchWithFallback(url, { headers: getAuthHeaders() });
    },

    getCarouselsLibrary: async (page: number, limit: number, masterProjectId?: string, projectId?: string): Promise<{ carousels: any[], total: number }> => {
        if (isMockMode) {
            return {
                carousels: [],
                total: 0
            };
        }
        let url = `/carousels/library?page=${page}&limit=${limit}`;
        if (masterProjectId) url += `&masterProjectId=${masterProjectId}`;
        if (projectId) url += `&projectId=${projectId}`;
        return await fetchWithFallback(url, { headers: getAuthHeaders() });
    },

    unlockSingleCarousel: async (projectId: string, masterCarouselId: string, isGenerated?: boolean): Promise<{ id: string }> => {
        if (isMockMode) return { id: `unlocked-${Date.now()}` };
        const cleanMasterId = String(masterCarouselId).replace('available-', '');
        const res = await fetchWithFallback('/carousels/unlock-single', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, masterCarouselId: cleanMasterId, isGenerated })
        });
        apiCache.summary = null;
        return res;
    },

    unlockMultipleCarousels: async (projectId: string, masterCarouselIds: string[], isGenerated?: boolean): Promise<{ success: boolean; results: any[] }> => {
        if (isMockMode) return { success: true, results: masterCarouselIds.map(id => ({ id: `unlocked-${id}-${Date.now()}` })) };
        const cleanIds = masterCarouselIds.map(id => String(id).replace('available-', ''));
        const res = await fetchWithFallback('/carousels/unlock-multiple', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, masterCarouselIds: cleanIds, isGenerated })
        });
        apiCache.summary = null;
        return res;
    },

    unlockMoreCarousels: async (projectId: string): Promise<{ success: boolean; count: number; message: string }> => {
        if (isMockMode) return { success: true, count: 10, message: "10 nuevos carruseles añadidos a tu estrategia." };
        const res = await fetchWithFallback(`/carousels/unlock-more/${projectId}`, {
            method: 'POST',
            headers: getAuthHeaders()
        });
        apiCache.summary = null;
        return res;
    },

    updateProjectCarousel: async (carouselId: string, data: Partial<ProjectCarousel>): Promise<void> => {
        if (isMockMode) return;
        const cleanId = String(carouselId).replace('available-', '');
        await fetchWithFallback(`/carousels/${cleanId}`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify(data)
        });
    },
    
    createProjectCarousel: async (projectId: string, carouselData: any): Promise<any> => {
        if (isMockMode) return { id: `manual-${Date.now()}`, ...carouselData };
        const res = await fetchWithFallback('/carousels', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId, ...carouselData })
        });
        apiCache.summary = null;
        return res;
    },

    deleteProjectCarousel: async (carouselId: string): Promise<void> => {
        if (isMockMode) return;
        const cleanId = String(carouselId).replace('available-', '');
        await fetchWithFallback(`/carousels/${cleanId}`, {
            method: 'DELETE',
            headers: getAuthHeaders()
        });
        apiCache.summary = null;
    },

    generateFullWhatsAppSequence: async (projectId: string): Promise<{ messages: any[]; launchId: string }> => {
        if (isMockMode) return { messages: [], launchId: 'mock-123' };
        const res = await fetchWithFallback('/whatsapp-launch/launches/generate-full-sequence', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ projectId })
        });
        clearCache('waLaunches');
        return res;
    },

    /* Fin de actualización */

    getLastGeneratedTitles: () => apiCache.lastGeneratedTitles,
    setLastGeneratedTitles: (titles: any[]) => { apiCache.lastGeneratedTitles = titles; },

    generateWithIA: async (prompt: string, config: any = {}): Promise<{ text: string }> => {
        if (isMockMode) {
            return { text: JSON.stringify({ subject: "Asunto Mock", body: "Cuerpo del correo mock." }) };
        }
        return await fetchWithFallback('/gemini', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({
                contents: prompt,
                config: config
            })
        });
    },

    // --- MASTER STEP VIDEOS (Nivel general / global, anclado por sectionKey) ---
    getMasterStepVideos: async (stepNumber?: number, sectionKey?: string): Promise<MasterStepVideo[]> => {
        const filterLocal = () => {
            if (sectionKey) {
                return localMasterStepVideos.filter(v => v.sectionKey === sectionKey);
            }
            if (stepNumber !== undefined) {
                return localMasterStepVideos.filter(v => v.stepNumber === stepNumber);
            }
            return [...localMasterStepVideos];
        };

        if (isMockMode) {
            return filterLocal();
        }
        try {
            const url = sectionKey
                ? `/master-step-videos/section/${encodeURIComponent(sectionKey)}`
                : stepNumber
                    ? `/master-step-videos/step/${stepNumber}`
                    : '/master-step-videos';
            const data = await fetchWithFallback(url, { headers: getAuthHeaders() });
            return data;
        } catch (e) {
            console.warn("Falló llamada API master-step-videos, usando almacenamiento local:", e);
            return filterLocal();
        }
    },

    createMasterStepVideo: async (videoData: Partial<MasterStepVideo>): Promise<MasterStepVideo> => {
        const newId = videoData.id || `v_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
        const fullVideo: MasterStepVideo = {
            id: newId,
            stepNumber: videoData.stepNumber || 1,
            sectionKey: videoData.sectionKey,
            type: videoData.type || 'Complementario',
            title: videoData.title || 'Nuevo Video',
            subtitle: videoData.subtitle || '',
            duration: videoData.duration || '3:00',
            videoUrl: videoData.videoUrl || '',
            posterImage: videoData.posterImage || 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&q=80&w=1200&h=675',
            positionOrder: videoData.positionOrder || (localMasterStepVideos.length + 1)
        };

        if (isMockMode) {
            localMasterStepVideos.push(fullVideo);
            return fullVideo;
        }

        try {
            const res = await fetchWithFallback('/master-step-videos', {
                method: 'POST',
                headers: getAuthHeaders(),
                body: JSON.stringify(fullVideo)
            });
            localMasterStepVideos.push(res || fullVideo);
            return res || fullVideo;
        } catch (e) {
            console.warn("Falló creación API master-step-videos, usando guardado local:", e);
            localMasterStepVideos.push(fullVideo);
            return fullVideo;
        }
    },

    updateMasterStepVideo: async (id: string, videoData: Partial<MasterStepVideo>): Promise<MasterStepVideo> => {
        const index = localMasterStepVideos.findIndex(v => v.id === id);
        if (index !== -1) {
            localMasterStepVideos[index] = { ...localMasterStepVideos[index], ...videoData };
        }

        if (isMockMode) {
            return localMasterStepVideos[index] || { id, ...videoData } as MasterStepVideo;
        }

        try {
            const res = await fetchWithFallback(`/master-step-videos/${id}`, {
                method: 'PUT',
                headers: getAuthHeaders(),
                body: JSON.stringify(videoData)
            });
            return res;
        } catch (e) {
            console.warn("Falló actualización API master-step-videos, usando guardado local:", e);
            return localMasterStepVideos[index] || { id, ...videoData } as MasterStepVideo;
        }
    },

    deleteMasterStepVideo: async (id: string): Promise<void> => {
        localMasterStepVideos = localMasterStepVideos.filter(v => v.id !== id);

        if (isMockMode) return;

        try {
            await fetchWithFallback(`/master-step-videos/${id}`, {
                method: 'DELETE',
                headers: getAuthHeaders()
            });
        } catch (e) {
            console.warn("Falló eliminación API master-step-videos, usando borrado local:", e);
        }
    },

    getWatchedStepVideos: async (stepNumber?: number): Promise<string[]> => {
        const getPerUserStorageKey = (): string | null => {
            try {
                const token = localStorage.getItem('plataformadeventacom_token');
                if (!token) return null;
                const parts = token.split('.');
                if (parts.length < 2) return null;
                const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
                const payload = JSON.parse(atob(base64));
                if (payload?.id !== undefined && payload?.id !== null) {
                    return `watched_step_video_ids_v2_${payload.id}`;
                }
            } catch {}
            return null;
        };

        const storageKey = getPerUserStorageKey();
        let localWatched: string[] = [];
        if (storageKey) {
            try {
                const stored = localStorage.getItem(storageKey);
                if (stored) {
                    const parsed = JSON.parse(stored);
                    if (Array.isArray(parsed)) localWatched = parsed;
                }
            } catch (e) {
                console.warn('Error al leer videos vistos de localStorage:', e);
            }
        }

        if (isMockMode) return localWatched;

        try {
            const url = stepNumber !== undefined ? `/master-step-videos/watched?step=${stepNumber}` : '/master-step-videos/watched';
            const res = await fetchWithFallback(url, { headers: getAuthHeaders() });
            const remoteWatched: string[] = Array.isArray(res)
                ? res
                : (Array.isArray(res?.watchedVideoIds) ? res.watchedVideoIds : []);
            const uniqueRemote = Array.from(new Set(remoteWatched.map(String)));
            if (storageKey) {
                try {
                    localStorage.setItem(storageKey, JSON.stringify(uniqueRemote));
                } catch {}
            }
            return uniqueRemote;
        } catch (e) {
            return localWatched;
        }
    },

    markStepVideoWatched: async (videoId: string): Promise<string[]> => {
        const getPerUserStorageKey = (): string | null => {
            try {
                const token = localStorage.getItem('plataformadeventacom_token');
                if (!token) return null;
                const parts = token.split('.');
                if (parts.length < 2) return null;
                const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
                const payload = JSON.parse(atob(base64));
                if (payload?.id !== undefined && payload?.id !== null) {
                    return `watched_step_video_ids_v2_${payload.id}`;
                }
            } catch {}
            return null;
        };

        const storageKey = getPerUserStorageKey();
        let localWatched: string[] = [];
        if (storageKey) {
            try {
                const stored = localStorage.getItem(storageKey);
                if (stored) {
                    const parsed = JSON.parse(stored);
                    if (Array.isArray(parsed)) localWatched = parsed;
                }
            } catch {}

            if (!localWatched.includes(videoId)) {
                localWatched.push(videoId);
                try {
                    localStorage.setItem(storageKey, JSON.stringify(localWatched));
                } catch {}
            }
        }

        if (isMockMode) return localWatched;

        try {
            const res = await fetchWithFallback('/master-step-videos/watched', {
                method: 'POST',
                headers: getAuthHeaders(),
                body: JSON.stringify({ videoId })
            });
            if (res?.watchedVideoIds && Array.isArray(res.watchedVideoIds)) {
                const uniqueRemote: string[] = Array.from(new Set<string>(res.watchedVideoIds.map(String)));
                if (storageKey) {
                    try {
                        localStorage.setItem(storageKey, JSON.stringify(uniqueRemote));
                    } catch {}
                }
                return uniqueRemote;
            }
        } catch (e) {
            console.warn('Falló guardado de watched video en servidor, mantenido localmente:', e);
        }
        return localWatched;
    },

    uploadFile: async (file: File, options?: { projectId?: string | number; folderType?: string; articleId?: string; carouselId?: string | number }): Promise<{ url: string; fileName: string }> => {
        const formData = new FormData();
        formData.append("file", file);
        if (options?.projectId) {
            formData.append("projectId", String(options.projectId));
        }
        if (options?.folderType) {
            formData.append("folderType", options.folderType);
        }
        if (options?.articleId) {
            formData.append("articleId", String(options.articleId));
        }
        if (options?.carouselId) {
            formData.append("carouselId", String(options.carouselId));
        }
        const token = localStorage.getItem('plataformadeventacom_token');
        const res = await fetchWithFallback("/upload", {
            method: "POST",
            headers: {
                'Authorization': token ? `Bearer ${token}` : ''
            },
            body: formData,
        });
        return { url: res.url, fileName: res.fileName || file.name };
    },

    uploadImage: async (file: File, options?: { projectId?: string | number; folderType?: string; articleId?: string }): Promise<string> => {
        const res = await api.uploadFile(file, { projectId: options?.projectId, folderType: options?.folderType || 'images', articleId: options?.articleId });
        return res.url;
    },

    deleteFile: async (url: string): Promise<{ success: boolean; deleted?: boolean; message?: string }> => {
        if (!url || typeof url !== 'string') return { success: false };
        const token = localStorage.getItem('plataformadeventacom_token');
        try {
            return await fetchWithFallback("/upload/delete", {
                method: "POST",
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': token ? `Bearer ${token}` : ''
                },
                body: JSON.stringify({ url: url.trim() }),
            });
        } catch (e) {
            console.warn("Error eliminando archivo de almacenamiento:", e);
            return { success: false };
        }
    },

    deleteImage: async (url: string): Promise<{ success: boolean; deleted?: boolean; message?: string }> => {
        return api.deleteFile(url);
    },
};
  
function safeParseJsonList(data: any): any[] {
    if (!data) return [];
    if (Array.isArray(data)) return data;
    try { return typeof data === 'string' ? JSON.parse(data) : data; } catch (e) { return []; }
}
