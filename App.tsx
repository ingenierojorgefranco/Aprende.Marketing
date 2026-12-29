
import React, { useState, useEffect, Suspense } from "react";
import {
  Routes,
  Route,
  Navigate,
  useNavigate,
  useLocation,
  useParams,
} from "react-router-dom";

import { PublicHome } from "./components/PublicHome";
import { Login } from "./components/Login";
import { Register } from "./components/Register";
import { PublicLandingView } from "./components/PublicLandingView";
import { SubscriptionSuccessPage } from "./components/SubscriptionSuccessPage";
////////// Importación de nuevas páginas legales y contacto - 14/06/2025 01:15 //////////
import { ContactPage } from "./components/ContactPage";
import { TermsPage } from "./components/TermsPage";
import { PrivacyPage } from "./components/PrivacyPage";
import { JorgeFrancoPage } from "./components/cv/jorge-franco/JorgeFrancoPage";
import { AprendeMarketingProjectPage } from "./components/cv/jorge-franco/AprendeMarketingProjectPage";
import { AprendeMarketingBienvenida } from "./components/AprendeMarketingBienvenida";
import { HostingOfferPage } from "./components/HostingOfferPage";
import { SmartRedirect } from "./components/SmartRedirect";
import { TrackingManager } from "./components/TrackingManager";
import { ConsentBanner } from "./components/ConsentBanner";
import { trackPersonalizedSupportAccess } from "./services/commercialActivityTracker";
////////// Fin de importación - 14/06/2025 01:15 //////////

// Landings de campañas Google Ads (/empieza/*) cargadas con code-splitting
const AfiliadosHotmartPage = React.lazy(() => import("./components/campaigns/empieza/AfiliadosHotmartPage"));
const PrimerasVentasPage = React.lazy(() => import("./components/campaigns/empieza/PrimerasVentasPage"));
const DesdeCeroPage = React.lazy(() => import("./components/campaigns/empieza/DesdeCeroPage"));

const EmpiezaRouteFallback: React.FC = () => (
  <div className="min-h-screen bg-[#0B0B0B] text-white flex items-center justify-center">
    <div className="h-8 w-8 rounded-full border-2 border-[#FF5A1F] border-t-transparent animate-spin" />
  </div>
);

const AprendeMarketingProjectPageWrapper: React.FC = () => {
  const { lang } = useParams() as { lang?: string };
  return <AprendeMarketingProjectPage lang={lang === 'en' ? 'en' : 'es'} />;
};

const SESION_WHATSAPP_URL =
  "https://wa.me/573146270784?text=Hola%20Jorge%2C%20me%20gustar%C3%ADa%20postularme%20a%20la%20sesi%C3%B3n%20personalizada%20para%20construir%20mi%20negocio%20digital%20a%20trav%C3%A9s%20de%20Aprende.Marketing.%20Env%C3%ADame%20por%20favor%20el%20formulario%20para%20postularme";

const ExternalRedirect: React.FC<{ to: string; trackChannel?: 'sesion_whatsapp_redirect' }> = ({ to, trackChannel }) => {
  useEffect(() => {
    if (trackChannel) {
      trackPersonalizedSupportAccess(trackChannel, { keepalive: true });
    }
    window.location.replace(to);
  }, [to, trackChannel]);

  return (
    <div className="min-h-screen bg-[#0B0B0B] text-white flex flex-col items-center justify-center p-6 text-center">
      <div className="w-10 h-10 border-4 border-[#FF5A1F] border-t-transparent rounded-full animate-spin mb-5" />
      <p className="text-lg font-bold mb-2">Redirigiendo a WhatsApp...</p>
      <a
        href={to}
        className="text-sm text-[#FF5A1F] hover:underline"
      >
        Si no eres redirigido automáticamente, haz clic aquí
      </a>
    </div>
  );
};

// Dashboard Core
import { DashboardLayout } from "./components/dashboard/DashboardLayout";
import { DashboardHome } from "./components/dashboard/DashboardHome";
import { WelcomePage } from "./components/dashboard/WelcomePage";
import { SurveyPage } from "./components/dashboard/SurveyPage";
import { WelcomeVideoPage } from "./components/dashboard/WelcomeVideoPage";

// Dashboard Admin
import { AdminPanel } from "./components/dashboard/admin/AdminPanel";
import { AdminCourses } from "./components/dashboard/admin/AdminCourses";
import { AdminComments } from "./components/dashboard/admin/AdminComments";
import { AdminPlans } from "./components/dashboard/admin/AdminPlans"; 
import { AdminLogs } from "./components/dashboard/admin/AdminLogs";
import { AdminSubscriptions } from "./components/dashboard/admin/AdminSubscriptions";
////////// Importación del Panel Hotmart - 01/06/2025 12:00 //////////
import { AdminHotmartPanel } from "./components/dashboard/admin/AdminHotmartPanel";
////////// Fin de actualización - 01/06/2025 12:00 //////////
////////// Importación del Panel de Novedades - 07/06/2025 10:00 //////////
import { AdminNews } from "./components/dashboard/admin/AdminNews";
////////// Fin de actualización - 07/06/2025 10:00 //////////
const AdminCommercialIntelligencePage = React.lazy(() =>
  import("./components/dashboard/admin/commercial-intelligence/AdminCommercialIntelligencePage").then((m) => ({
    default: m.AdminCommercialIntelligencePage,
  }))
);

// Dashboard Training
import { AcademyCatalog } from "./components/dashboard/training/AcademyCatalog";
import { TrainingViewer } from "./components/dashboard/training/TrainingViewer";

// Dashboard Editor
import { Editor } from "./components/dashboard/editor/Editor";

// Dashboard Tools
import { Generator } from "./components/dashboard/tools/Generator";
import { EmailMarketing } from "./components/dashboard/tools/EmailMarketing";
////////// Actualización: Importación de WhatsApp Lanzamientos - 10/06/2025 10:00 //////////
import { WhatsAppLaunchManager } from "./components/dashboard/tools/WhatsAppLaunchManager";
import { WhatsAppLaunchWizard } from "./components/dashboard/tools/WhatsAppLaunchWizard";
////////// Fin de actualización - 10/06/2025 10:00 //////////

import { ContentGenerator } from "./components/dashboard/tools/ContentGenerator";
import { ArticlesList } from "./components/dashboard/tools/ArticlesList";
import { ProjectWizard } from "./components/dashboard/tools/ProjectWizard";
import { ProjectsList } from "./components/dashboard/tools/ProjectsList";
import { HooksList } from "./components/dashboard/tools/HooksList";
import { MyPages } from "./components/dashboard/tools/MyPages";
import { ProjectStrategyDashboard } from "./components/dashboard/tools/ProjectStrategyDashboard";
import WizardDashboard from "./components/dashboard/wizard/WizardDashboard";

// Dashboard CRM
import { CRM_Layout } from "./components/dashboard/crm/CRM_Layout";

import { User, LandingPage } from "./types";
import {
  Loader2,
  PenTool,
  AlertTriangle,
} from "lucide-react";
import { api } from "./services/api";
import { getCurrentUser, logout } from "./services/auth";

// --- WRAPPER PARA EDITOR (Carga de datos por ID desde API) ---
const EditorRouteWrapper = () => {
  const { id } = useParams() as { id: string };
  const navigate = useNavigate();
  const [page, setPage] = useState<LandingPage | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
      const fetchPage = async () => {
          if (!id) return;
          try {
              const p = await api.getPageById(id);
              setPage(p);
          } catch (e) {
              console.error("Error cargando página en editor:", e);
          } finally {
              setLoading(false);
          }
      };
      fetchPage();
  }, [id]);

  const handleSave = async (updatedPage: LandingPage) => {
      try {
          await api.updatePage(updatedPage);
          setPage(updatedPage);
      } catch (e) {
          alert("Error actualizando la página");
      }
  };

  if (loading) {
      return (
        <div className="min-h-screen bg-black flex flex-col items-center justify-center text-white">
          <Loader2 className="animate-spin w-10 h-10 text-primary mb-4" />
          <p>Iniciando Editor Pro...</p>
        </div>
      );
  }

  if (!page) {
      return (
        <div className="min-h-screen bg-black flex flex-col items-center justify-center text-white p-10 text-center">
          <AlertTriangle className="w-12 h-12 text-yellow-500 mb-4" />
          <h2 className="text-2xl font-bold mb-2">Página no encontrada</h2>
          <p className="text-gray-400 mb-6">El ID especificado no existe o no tienes permisos.</p>
          <button onClick={() => navigate("/dashboard/pages")} className="px-6 py-2 bg-primary rounded-lg font-bold">Volver a Mis Páginas</button>
        </div>
      );
  }

  return (
    <Editor
      page={page}
      onSave={handleSave}
      onBack={() => navigate("/dashboard/pages")}
    />
  );
};

// Componente 404
const NotFoundPage = () => {
  const location = useLocation();
  return (
    <div className="min-h-screen bg-black flex flex-col items-center justify-center text-white p-6 text-center">
      <AlertTriangle className="w-16 h-16 text-yellow-500 mb-4" />
      <h1 className="text-3xl font-bold mb-2">404 - Ruta no encontrada</h1>
      <p className="text-gray-400 mb-6 max-w-md">
        Lo sentimos, la dirección que buscas no existe o ha sido movida.
      </p>

      <div className="bg-gray-900 p-4 rounded-lg font-mono text-xs text-gray-300 border border-gray-800 mb-8 max-w-lg break-all">
        <p><span className="text-blue-400">Path:</span> {location.pathname}</p>
      </div>

      <button
        onClick={() => window.location.href = '/'}
        className="px-8 py-3 bg-primary rounded-xl font-bold hover:bg-indigo-600 transition shadow-lg shadow-primary/20"
      >
        Volver al Inicio
      </button>
    </div>
  );
};

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [domainSlug, setDomainSlug] = useState<string | null>(null);
  const [isCustomDomainHost, setIsCustomDomainHost] = useState(false);
  const [domainLoading, setDomainLoading] = useState(true);

  const navigate = useNavigate();
  const location = useLocation();

  // --- DETECCIÓN DINÁMICA DE DOMINIO PERSONALIZADO ---
  useEffect(() => {
    const resolveDomain = async () => {
      const hostname = typeof window !== "undefined" ? window.location.hostname : "";
      const systemDomains = [
        "localhost",
        "127.0.0.1",
        "aprende.marketing",
        "plataformadeventa.com",
        "generatorlanding.com",
        "run.app",
      ];
      const isSystem = !hostname || systemDomains.some(d => hostname.includes(d));

      if (!isSystem) {
        setIsCustomDomainHost(true);
        try {
          const token = localStorage.getItem("plataformadeventacom_token");
          const headers: HeadersInit = {};
          if (token) {
            headers["Authorization"] = `Bearer ${token}`;
          }
          const res = await fetch(`/api/public/pages/by-domain?domain=${encodeURIComponent(hostname)}&skipVisit=true`, {
            headers
          });
          if (res.ok) {
            const data = await res.json();
            // Asumimos que el backend retorna el objeto de la página y usamos su subdomain/slug
            setDomainSlug(data.subdomain);
            setDomainLoading(false);
            return;
          }
        } catch (e) {
          console.error("Error resolviendo dominio dinámico:", e);
        }
        setDomainSlug(null);
        setDomainLoading(false);
        return;
      }

      setIsCustomDomainHost(false);
      setDomainSlug(null);
      setDomainLoading(false);
    };
    resolveDomain();
  }, []);

  // Restaurar sesión
  useEffect(() => {
    const restoreSession = async () => {
      const token = localStorage.getItem("plataformadeventacom_token");
      if (token) {
        try {
          const authUser = await getCurrentUser();
          if (authUser) {
            setUser({
              id: authUser.id.toString(),
              name: authUser.name,
              email: authUser.email,
              phone: (authUser as any).phone || '',
              role: (authUser as any).role,
              planSlug: (authUser as any).planSlug || (authUser as any).planLimits?.planName,
              planLimits: (authUser as any).planLimits,
              maxHooks: (authUser as any).maxHooks,
              avatarUrl: (authUser as any).avatarUrl,
              birthDate: (authUser as any).birthDate,
              createdAt: (authUser as any).createdAt,
              customRedirectUrl: (authUser as any).customRedirectUrl,
              survey_json: (authUser as any).survey_json,
              niche: (authUser as any).niche,
              urgency_level: (authUser as any).urgency_level
            });
          }
        } catch (error) {
          logout();
        }
      }
      setAuthLoading(false);
    };
    restoreSession();
  }, []);

  // Check Modo Offline
  useEffect(() => {
      if (user && location.pathname.startsWith("/dashboard")) {
          setIsOffline(api.isUsingMockData());
      }
  }, [user, location.pathname]);

  const handleLoginSubmit = (loggedInUser: User) => {
    if (typeof window !== "undefined" && loggedInUser?.id) {
      sessionStorage.removeItem(`whatsapp_prompt_dismissed_${loggedInUser.id}`);
    }
    setUser(loggedInUser);
  };

  const handleLogout = async () => {
    if (typeof window !== "undefined" && user?.id) {
      sessionStorage.removeItem(`whatsapp_prompt_dismissed_${user.id}`);
    }
    try { await api.logout(); } catch (e) {}
    logout();
    setUser(null);
    navigate("/");
  };

  const handlePageGenerated = async (savedPage: LandingPage) => {
    // La página ya ha sido guardada en la base de datos por el componente Generator para habilitar la edición en nueva pestaña.
    // Solo redirigimos si el usuario decide editarla en la pestaña actual (opcional), pero el componente Generator ya ofrece el link target="_blank".
    navigate(`/dashboard/editor/${savedPage.id}`);
  };

  const handleArticleSave = async (articleData: any) => {
    try {
      if (articleData.id) {
          await api.updateArticle(articleData.id, articleData);
      } else {
          await api.saveArticle(articleData);
      }
    } catch (e) {
      throw e; 
    }
  };

  if (authLoading || domainLoading) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <Loader2 className="w-10 h-10 text-primary animate-spin" />
      </div>
    );
  }

  const ProtectedRoute = ({ children }: { children?: React.ReactNode }) => {
    if (!user) return <Navigate to="/login" replace />;
    return <>{children}</>;
  };

  const AdminRoute = ({ children }: { children?: React.ReactNode }) => {
    if (!user || user.role !== 'admin') return <Navigate to="/dashboard" replace />;
    return <>{children}</>;
  };

  const RedirectIfAuthenticated = ({ children }: { children?: React.ReactNode }) => {
    if (user) {
      const preLoginRedirect = typeof window !== 'undefined' ? localStorage.getItem('pre_login_redirect') : null;
      const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
      const redirectParam = urlParams.get('redirect');
      const targetRedirect = preLoginRedirect || redirectParam;

      if (targetRedirect && targetRedirect.startsWith('/')) {
        if (typeof window !== 'undefined') {
          localStorage.removeItem('pre_login_redirect');
        }
        return <Navigate to={targetRedirect} replace />;
      }
      return <Navigate to="/dashboard" replace />;
    }
    return <>{children}</>;
  };

  // AISLAMIENTO TOTAL DE DOMINIOS PERSONALIZADOS:
  // En un dominio de cliente solo deben existir las rutas propias de su landing, nunca /login, /register, /dashboard ni rutas de Aprende.Marketing.
  if (isCustomDomainHost) {
    if (!domainSlug) {
      return <NotFoundPage />;
    }
    return (
      <Routes>
        <Route path="/" element={<PublicLandingView forcedSlug={domainSlug} />} />
        <Route path="/blog" element={<PublicLandingView forcedSlug={domainSlug} />} />
        <Route path="/blog/*" element={<PublicLandingView forcedSlug={domainSlug} />} />
        <Route path="/gracias" element={<PublicLandingView forcedSlug={domainSlug} />} />
        <Route path="/privacidad" element={<PublicLandingView forcedSlug={domainSlug} />} />
        <Route path="/terminos" element={<PublicLandingView forcedSlug={domainSlug} />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    );
  }

  return (
    <>
      <TrackingManager user={user} />
      <ConsentBanner />
      <Routes>
        {/* RUTAS PÚBLICAS */}
        <Route path="/suscripcion/exito" element={<SubscriptionSuccessPage user={user} onLogin={handleLoginSubmit} />} />
        <Route path="/admin/lp/:slug/*" element={<PublicLandingView />} />
        <Route path="/lp/:slug/*" element={<PublicLandingView />} />

        <Route
          path="/"
          element={<PublicHome user={user} onLogout={handleLogout} onUpdateUser={setUser} />}
        />

        <Route path="/login" element={<RedirectIfAuthenticated><Login onLogin={handleLoginSubmit} /></RedirectIfAuthenticated>} />
        <Route path="/register" element={<RedirectIfAuthenticated><Register onLogin={handleLoginSubmit} /></RedirectIfAuthenticated>} />

        {/* PÁGINAS DE BIENVENIDA APRENDE MARKETING */}
        <Route path="/aprendemarketing/bienvenida" element={<AprendeMarketingBienvenida />} />
        <Route path="/bienvenida" element={<Navigate to="/aprendemarketing/bienvenida" replace />} />
        <Route path="/aprendemarketing" element={<Navigate to="/aprendemarketing/bienvenida" replace />} />
        <Route path="/hosting" element={<HostingOfferPage user={user} />} />
        <Route path="/oferta" element={<HostingOfferPage user={user} />} />

        {/* LANDINGS DE CAMPAÑAS GOOGLE ADS (/empieza/*) */}
        <Route
          path="/empieza/afiliados-hotmart"
          element={
            <Suspense fallback={<EmpiezaRouteFallback />}>
              <AfiliadosHotmartPage />
            </Suspense>
          }
        />
        <Route
          path="/empieza/primeras-ventas"
          element={
            <Suspense fallback={<EmpiezaRouteFallback />}>
              <PrimerasVentasPage />
            </Suspense>
          }
        />
        <Route
          path="/empieza/desde-cero"
          element={
            <Suspense fallback={<EmpiezaRouteFallback />}>
              <DesdeCeroPage />
            </Suspense>
          }
        />
        <Route path="/empieza" element={<Navigate to="/empieza/desde-cero" replace />} />

        {/* REDIRECCIONES EXTERNAS DIRECTAS */}
        <Route path="/sesion" element={<ExternalRedirect to={SESION_WHATSAPP_URL} trackChannel="sesion_whatsapp_redirect" />} />

        {/* RUTAS INTELIGENTES UNIVERSALES DE REDIRECCIÓN (/go/:destination) */}
        <Route path="/go/:destination" element={<SmartRedirect />} />
        <Route path="/go" element={<SmartRedirect />} />

        {/* ////////// Nuevas rutas legales y de contacto - 27/05/2025 01:15 ////////// */}
        <Route path="/contacto" element={<ContactPage />} />
        <Route path="/terminos" element={<TermsPage />} />
        <Route path="/privacidad" element={<PrivacyPage />} />
        <Route path="/jorge-franco" element={<Navigate to="/jorge-franco/es" replace />} />
        <Route path="/jorge-franco/:lang" element={<JorgeFrancoPage />} />
        <Route path="/jorge-franco/proyectos/aprende-marketing" element={<Navigate to="/jorge-franco/es/proyectos/aprende-marketing" replace />} />
        <Route path="/jorge-franco/:lang/proyectos/aprende-marketing" element={<AprendeMarketingProjectPageWrapper />} />
        {/* ////////// Fin de nuevas rutas - 27/05/2025 01:15 ////////// */}

        <Route 
          path="/welcome" 
          element={
            <ProtectedRoute>
              <WelcomeVideoPage user={user!} onLogout={handleLogout} onUpdateUser={setUser} />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/survey" 
          element={
            <ProtectedRoute>
              <SurveyPage user={user!} onUpdateUser={setUser} />
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/survey/:stepParam" 
          element={
            <ProtectedRoute>
              <SurveyPage user={user!} onUpdateUser={setUser} />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/onboarding" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/onboarding/step-1" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/onboarding/step-2" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/onboarding/step-3" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/onboarding/step-4" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/onboarding/step-5" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/wizard/step-1" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/wizard/step-2" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/wizard/step-3" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/wizard/step-4" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/wizard/step-5" 
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          } 
        />

        <Route 
          path="/wizard" 
          element={<Navigate to="/wizard/step-1" replace />} 
        />

        <Route 
          path="/wizard/dashboard" 
          element={
            <ProtectedRoute>
              <WizardDashboard user={user!} onLogout={handleLogout} />
            </ProtectedRoute>
          } 
        />

        {/* RUTAS DEL DASHBOARD (PROTEGIDAS) */}
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <DashboardLayout
                user={user!}
                onLogout={handleLogout}
                isOffline={isOffline}
                onUpdateUser={setUser}
              />
            </ProtectedRoute>
          }
        >
          <Route index element={<DashboardHome />} />
          <Route path="bienvenido" element={<WelcomePage />} />

          {/* ADMIN */}
          <Route path="admin" element={<AdminRoute><AdminPanel /></AdminRoute>} />
           <Route path="admin/courses" element={<AdminRoute><AdminCourses /></AdminRoute>} />
          <Route path="admin/comments" element={<AdminRoute><AdminComments /></AdminRoute>} />
          <Route path="admin/plans" element={<AdminRoute><AdminPlans /></AdminRoute>} />
          <Route path="admin/logs" element={<AdminRoute><AdminLogs /></AdminRoute>} />
          <Route path="admin/subscriptions" element={<AdminRoute><AdminSubscriptions /></AdminRoute>} />
          {/* ////////// Ruta del Panel Hotmart - 01/06/2025 12:00 ////////// */}
          <Route path="admin/hotmart" element={<AdminRoute><AdminHotmartPanel /></AdminRoute>} />
          {/* ////////// Fin de actualización - 01/06/2025 12:00 ////////// */}
          {/* ////////// Ruta del Panel de Novedades - 07/06/2025 10:00 ////////// */}
          <Route path="admin/news" element={<AdminRoute><AdminNews /></AdminRoute>} />
          {/* ////////// Fin de actualización - 07/06/2025 10:00 ////////// */}
          <Route
            path="admin/commercial-intelligence"
            element={<AdminRoute><Navigate to="/dashboard/admin/commercial-intelligence/hosting" replace /></AdminRoute>}
          />
          <Route
            path="admin/commercial-intelligence/hosting"
            element={
              <AdminRoute>
                <Suspense fallback={<EmpiezaRouteFallback />}>
                  <AdminCommercialIntelligencePage />
                </Suspense>
              </AdminRoute>
            }
          />

          {/* ACADEMIA */}
          <Route path="training" element={<AcademyCatalog />} />
          <Route path="training/:moduleId" element={<TrainingViewer />} />

          {/* CRM */}
          <Route path="crm" element={<CRM_Layout />} />

          {/* PROYECTOS */}
          <Route path="projects" element={<ProjectsList />} />
          <Route path="hooks" element={<HooksList />} />
          <Route path="projects/create" element={<ProjectWizard />} />
          <Route path="projects/edit/:id" element={<ProjectWizard />} />
          <Route path="projects/:id/strategy" element={<ProjectStrategyDashboard />} />

          {/* PÁGINAS */}
          <Route path="pages" element={<MyPages />} />
          <Route path="generator" element={<Generator onPageGenerated={handlePageGenerated} />} />
          <Route path="editor/:id" element={<EditorRouteWrapper />} />

          {/* CONTENIDO SEO */}
          <Route path="articles" element={<ArticlesList />} />
          <Route path="content-creator" element={<ContentGenerator onSave={handleArticleSave} />} />
          <Route path="articles/edit/:id" element={<ContentGenerator onSave={handleArticleSave} />} />

          {/* HERRAMIENTAS ADICIONALES */}
          <Route path="email" element={<EmailMarketing />} />
          
          {/* ////////// Actualización: Registro de rutas para WhatsApp Lanzamientos - 10/06/2025 10:00 ////////// */}
          <Route path="whatsapp-launch" element={<WhatsAppLaunchManager />} />
          <Route path="whatsapp-launch/create" element={<WhatsAppLaunchWizard />} />
          <Route path="whatsapp-launch/editor/:launchId" element={<WhatsAppLaunchWizard />} />
          {/* ////////// Fin de actualización - 10/06/2025 10:00 ////////// */}

        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </>
  );
};

export default App;
