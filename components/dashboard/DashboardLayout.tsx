import React, { useState, useEffect, useMemo, useCallback, Suspense } from 'react';
import { User, Plan } from '../../types';
////////// Adición de iconos HelpCircle, Send y CheckCircle para el sistema de ayuda - 05/06/2025 10:00 //////////
import { LayoutDashboard, PlusCircle, MessageSquare, MessageCircle, Mail, LogOut, FileText, Menu, X, ChevronDown, ChevronRight, ChevronLeft, PenTool, Wrench, BookOpen, List, Briefcase, Plus, Database, Shield, GraduationCap, PlayCircle, Bot, Video, Users, Sparkles, Crown, CreditCard, Settings, Loader2, Activity, Wifi, WifiOff, Eye, ShoppingCart, HelpCircle, Send, CheckCircle, Newspaper, Layers, Rocket, Smartphone, Zap, Bell, ChevronsUpDown, RefreshCw, User as UserIcon, Gift, ArrowRight, BarChart3 } from 'lucide-react';
import { Link, useLocation, useNavigate, Outlet, useSearchParams } from 'react-router-dom';
import { api } from '../../services/api';
import { UpgradeModal } from './UpgradeModal';
import { SubscriptionSuccessModal } from './SubscriptionSuccessModal';
import { NewsHistoryModal } from './NewsHistoryModal';
import { getCurrentUser } from '../../services/auth';
import { WaitlistView } from './WaitlistView';
import { WhatsAppPromptModal, WHATSAPP_GROUP_URL, markWhatsAppGroupJoined } from './WhatsAppPhoneCapture';
import { markHostingEntryHint } from '../../services/hostingAnalyticsClient';

// Lazy Load User Profile Modal
const UserProfileModal = React.lazy(() => import('./UserProfileModal'));

import { OnboardingWizard } from './wizard/OnboardingWizard';

interface DashboardLayoutProps {
  user: User;
  onLogout: () => void;
  isOffline?: boolean;
  onUpdateUser?: (updatedUser: User) => void;
}

type MenuItem = {
  id: string;
  label: string;
  icon: any;
  path?: string;
  onClick?: () => void;
  subItems?: { label: string; path: string; icon?: any }[];
  adminOnly?: boolean;
};

export const DashboardLayout = ({
  user,
  onLogout,
  isOffline,
  onUpdateUser
}: DashboardLayoutProps) => {
  const location = useLocation();
  const navigate = useNavigate();

  const [systemMode, setSystemMode] = useState<'production' | 'launch'>('production');
  const [wizardEnabled, setWizardEnabled] = useState<boolean>(true);
  const [loadingMode, setLoadingMode] = useState(true);

  // Ocultar la barra lateral principal si estamos en los detalles de un proyecto
  const isProjectDetailRoute = location.pathname.match(/^\/dashboard\/projects\/([^\/]+)(?:\/.*)?$/) && location.pathname !== '/dashboard/projects/create';

  /* */ /* Actualización: Mejora de la lógica de detección de categoría activa y resaltado de sub-ítems para incluir rutas de asistentes (generator, content-creator) y editores, asegurando persistencia visual en el menú lateral - 22/05/2024 11:30 */
  const getActiveMenuId = (pathname: string) => {
    if (pathname === '/dashboard') return 'dashboard';
    
    // Categoría: Mis Proyectos
    if (pathname.startsWith('/dashboard/projects')) return 'projects';

    // Categoría: Contactos (CRM)
    if (pathname.startsWith('/dashboard/crm')) return 'crm';

    // Categoría: Academia / Entrenamiento
    if (pathname.startsWith('/dashboard/training')) return 'training';
    
    // Categoría: Inteligencia Comercial (Admin)
    if (pathname.startsWith('/dashboard/admin/commercial-intelligence')) return 'commercial-intelligence';

    // Categoría: Administración
    if (pathname.startsWith('/dashboard/admin')) return 'admin';
    
    // Categoría: Tu Sistema
    const sistemaPrefixes = [
        '/dashboard/pages',
        '/dashboard/generator',
        '/dashboard/editor',
        '/dashboard/articles',
        '/dashboard/content-creator',
        '/dashboard/email',
        '/dashboard/whatsapp-launch',
        '/dashboard/hooks'
    ];
    if (sistemaPrefixes.some(prefix => pathname.startsWith(prefix))) return 'sistema';
    
    return null;
  };

  // Función auxiliar para determinar si un sub-ítem específico debe estar activo basándose en rutas relacionadas
  const isSubItemActive = (subPath: string, currentPath: string) => {
    if (currentPath === subPath) return true;
    if (subPath === '/dashboard/admin') return currentPath === '/dashboard/admin';
    
    // Lógica para Mis Proyectos
    if (subPath === '/dashboard/projects' && currentPath.startsWith('/dashboard/projects/')) return true;
    
    // Lógica para Páginas de Venta (incluye generador y editor)
    if (subPath === '/dashboard/pages' && (currentPath.startsWith('/dashboard/generator') || currentPath.startsWith('/dashboard/editor'))) return true;
    
    // Lógica para Contenidos Automáticos (incluye creador de contenido)
    if (subPath === '/dashboard/articles' && currentPath.startsWith('/dashboard/content-creator')) return true;

    // Lógica para WhatsApp Lanzamientos
    if (subPath === '/dashboard/whatsapp-launch' && currentPath.startsWith('/dashboard/whatsapp-launch/create')) return true;

    // Default: Empieza por el path
    return currentPath.startsWith(subPath);
  };
  /* Fin de actualización - 22/05/2024 11:30 */

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [expandedMenu, setExpandedMenu] = useState<string | null>('sistema');
  const [courseItems, setCourseItems] = useState<{ label: string; path: string; icon: any }[]>([]);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState<'profile' | 'plan' | 'usage' | 'payments'>('plan');
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [showNewsModal, setShowNewsModal] = useState(false);
  const [headerUserMenuOpen, setHeaderUserMenuOpen] = useState(false);
  const headerUserMenuRef = React.useRef<HTMLDivElement>(null);
  const [isWizardGenerating, setIsWizardGenerating] = useState(false);
  const [whatsappPromptDismissed, setWhatsappPromptDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return sessionStorage.getItem(`whatsapp_prompt_dismissed_${user.id}`) === 'true';
  });
  const [hostingBannerDismissed, setHostingBannerDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return sessionStorage.getItem(`hosting_banner_dismissed_${user.id}`) === 'true';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setHostingBannerDismissed(sessionStorage.getItem(`hosting_banner_dismissed_${user.id}`) === 'true');
  }, [user.id]);

  const handleDismissHostingBanner = () => {
    setHostingBannerDismissed(true);
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(`hosting_banner_dismissed_${user.id}`, 'true');
    }
  };

  const [upgradeInitialPeriod, setUpgradeInitialPeriod] = useState<'monthly' | 'yearly'>('monthly');

  useEffect(() => {
    const urlParams = new URLSearchParams(location.search);
    const hasUpgradeQuery = urlParams.get('upgrade') === 'true' || 
                            urlParams.get('upgrade') === '1' ||
                            urlParams.get('subscription') === 'true' || 
                            urlParams.get('pricing') === 'true' ||
                            urlParams.get('section') === 'subscription' ||
                            urlParams.get('section') === 'upgrade' ||
                            location.search.includes('upgrade=true') ||
                            location.search.includes('subscription=true');
                            
    const hasStorageUpgrade = typeof window !== 'undefined' && localStorage.getItem('open_upgrade_modal') === 'true';

    const isYearly = urlParams.get('period') === 'yearly' || 
                     urlParams.get('period') === 'anual' || 
                     (typeof window !== 'undefined' && localStorage.getItem('upgrade_billing_period') === 'yearly');

    if (hasUpgradeQuery || hasStorageUpgrade) {
      if (typeof window !== 'undefined') {
        localStorage.removeItem('open_upgrade_modal');
        localStorage.removeItem('upgrade_billing_period');
      }
      setUpgradeInitialPeriod(isYearly ? 'yearly' : 'monthly');
      setShowUpgradeModal(true);
    }
  }, [location.search]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (headerUserMenuRef.current && !headerUserMenuRef.current.contains(event.target as Node)) {
        setHeaderUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);
  
  ////////// Estados para la ventana modal de ayuda - 05/06/2025 10:00 //////////
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [sendingHelp, setSendingHelp] = useState(false);
  const [helpSuccess, setHelpSuccess] = useState(false);
  const [helpForm, setHelpForm] = useState({
    reason: 'Soporte Técnico',
    message: ''
  });
  ////////// Fin de actualización - 05/06/2025 10:00 //////////

  const [projectCount, setProjectCount] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [articleCount, setArticleCount] = useState(0);
  const [hookCount, setHookCount] = useState(0);
  const [carouselCount, setCarouselCount] = useState(0);
  const [availablePlans, setAvailablePlans] = useState<Plan[]>([]);
  
  const [simulatedPlanSlug, setSimulatedPlanSlug] = useState<string | null>(() => {
      return localStorage.getItem('admin_simulated_plan') || null;
  });

  // --- Sincronización Inmediata y Reactiva del Usuario (Plan, Límites, Encuesta, Rol) ---
  const syncCurrentUser = useCallback(async () => {
    try {
      const latestUser = await getCurrentUser();
      if (latestUser && onUpdateUser) {
        const latestPlanName = (latestUser as any).planLimits?.planName || (latestUser as any).planSlug;
        const currentPlanName = user.planLimits?.planName || user.planSlug;
        const hasPlanChanged = latestPlanName !== currentPlanName || 
          JSON.stringify((latestUser as any).planLimits) !== JSON.stringify(user.planLimits);
        const hasSurveyChanged = (latestUser as any).survey_json && !user.survey_json;
        const hasRoleChanged = latestUser.role !== user.role;
        const latestPhone = (latestUser as any).phone || '';
        const hasPhoneChanged = latestPhone !== (user.phone || '');

        if (hasPlanChanged || hasSurveyChanged || hasRoleChanged || hasPhoneChanged) {
          const formattedUser: User = {
            ...user,
            ...latestUser,
            id: latestUser.id.toString(),
            phone: latestPhone,
            role: (latestUser.role === 'admin' ? 'admin' : 'user') as 'admin' | 'user',
            planSlug: latestPlanName || user.planSlug,
            planLimits: (latestUser as any).planLimits || user.planLimits,
            survey_json: (latestUser as any).survey_json || user.survey_json
          };
          onUpdateUser(formattedUser);
        }
      }
    } catch (e) {
      console.error("Error en sincronización reactiva de usuario:", e);
    }
  }, [user, onUpdateUser]);

  useEffect(() => {
    syncCurrentUser();

    const handleFocus = () => syncCurrentUser();
    window.addEventListener('focus', handleFocus);

    const handlePlanUpdate = () => syncCurrentUser();
    window.addEventListener('app-plan-updated', handlePlanUpdate);
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'app_last_plan_update') syncCurrentUser();
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('app-plan-updated', handlePlanUpdate);
      window.removeEventListener('storage', handleStorage);
    };
  }, [syncCurrentUser]);

  useEffect(() => {
    syncCurrentUser();
  }, [location.pathname, syncCurrentUser]);

  useEffect(() => {
      if (simulatedPlanSlug) {
          localStorage.setItem('admin_simulated_plan', simulatedPlanSlug);
      } else {
          localStorage.removeItem('admin_simulated_plan');
      }
  }, [simulatedPlanSlug]);

  useEffect(() => {
      const loadData = async () => {
          try {
              const [mode, list, summary, wizard] = await Promise.all([
                  api.getSystemMode(),
                  api.getCoursesList(),
                  api.getAnalyticsSummary(),
                  api.getWizardMode().catch(() => true)
              ]);
              
              setSystemMode(mode);
              setWizardEnabled(wizard);
              setLoadingMode(false);

              const items = list.map((c: any) => ({
                  label: c.title,
                  path: `/dashboard/training/${c.slug}`,
                  icon: PlayCircle 
              }));
              setCourseItems(items);

              setProjectCount(summary.totalProjects || 0);
              setPageCount(summary.totalPages || 0);
              setArticleCount(summary.totalArticles || 0);
              setHookCount(summary.totalHooks || 0);
              setCarouselCount(summary.totalCarousels || 0);

              if (user.role === 'admin') {
                  const plansData = await api.getPlans();
                  setAvailablePlans(plansData);
              }
          } catch (e) {
              console.error("Error loading dashboard data", e);
              setLoadingMode(false);
          }
      };
      loadData();
  }, [user.role, location.pathname]);

  const effectiveUser = useMemo(() => {
      if (!simulatedPlanSlug || user.role !== 'admin') return user;
      const plan = availablePlans.find(p => p.slug === simulatedPlanSlug);
      if (!plan) return user;
      
      // Aseguramos que los límites tengan el nombre del plan simulado
      const limitsWithPlanName = { 
          ...plan.limitsConfig, 
          planName: plan.slug 
      };
      
      return { 
          ...user, 
          role: 'user' as const, // Forzamos rol de usuario para simular la experiencia real
          planLimits: limitsWithPlanName 
      };
  }, [user, simulatedPlanSlug, availablePlans]);

  const userInitials = useMemo(() => {
    if (!effectiveUser.name) return 'AM';
    const parts = effectiveUser.name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return effectiveUser.name.slice(0, 2).toUpperCase();
  }, [effectiveUser.name]);

  useEffect(() => {
    const activeId = getActiveMenuId(location.pathname);
    if (activeId && activeId !== expandedMenu) {
      setExpandedMenu(activeId);
    }
  }, [location.pathname]);

  const menuStructure: MenuItem[] = useMemo(() => {
    // Si estamos en modo lanzamiento y no es admin Y NO HA HECHO LA ENCUESTA, menú ultra simplificado
    if (systemMode === 'launch' && user.role !== 'admin' && !user.survey_json) {
        return [
            { id: 'waitlist', label: 'Lista de Espera', icon: Rocket, path: '/dashboard' }
        ];
    }

    // Si el usuario no es admin y no tiene proyectos creados, solo mostrar Academia apuntando al curso digital-products
    if (user.role !== 'admin' && projectCount === 0) {
        return [
            { id: 'training', label: 'Academia', icon: GraduationCap, path: '/dashboard/training/digital-products' }
        ];
    }

    const SHOW_TU_SISTEMA_MENU = false; // Ocultado según instrucción. Cambiar a true para reactivar.

    return [
        { id: 'dashboard', label: 'Panel Principal', icon: LayoutDashboard, path: '/dashboard' },
        { id: 'projects', label: 'Proyectos', icon: Briefcase, path: '/dashboard/projects' },
        { id: 'training', label: 'Academia', icon: GraduationCap, path: '/dashboard/training' },
        { id: 'crm', label: 'Leads Capturados', icon: Users, path: '/dashboard/crm' },
        ...(SHOW_TU_SISTEMA_MENU ? [{ id: 'sistema', label: 'Tu Sistema', icon: Layers, subItems: [
            { label: 'Mis Proyectos', path: '/dashboard/projects', icon: Briefcase },
            { label: 'Hooks de Atracción', path: '/dashboard/hooks', icon: Zap },
            { label: 'Páginas de Captura', path: '/dashboard/pages', icon: FileText },
            { label: 'Contenidos SEO', path: '/dashboard/articles', icon: BookOpen },
            { label: 'Email Marketing', path: '/dashboard/email', icon: Mail },
            { label: 'WhatsApp Lanzamientos', path: '/dashboard/whatsapp-launch', icon: Smartphone }
          ]
        }] : []),
        { id: 'commercial-intelligence', label: 'Inteligencia Comercial', icon: BarChart3, adminOnly: true, subItems: [
              { label: 'Rendimiento de Hosting y Plan PRO', path: '/dashboard/admin/commercial-intelligence/hosting', icon: Activity }
          ]
        },
        { id: 'admin', label: 'Administración', icon: Shield, adminOnly: true, subItems: [
              { label: 'Usuarios', path: '/dashboard/admin', icon: Users },
              { label: 'Tickets de Soporte', path: '/dashboard/admin?tab=tickets', icon: HelpCircle },
              { label: 'Panel Hotmart', path: '/dashboard/admin/hotmart', icon: ShoppingCart },
              { label: 'Gestionar Suscripciones', path: '/dashboard/admin/subscriptions', icon: RefreshCw },
              { label: 'Planes y Precios', path: '/dashboard/admin/plans', icon: CreditCard },
              { label: 'Gestionar Cursos', path: '/dashboard/admin/courses', icon: Video },
              { label: 'Gestionar Comentarios', path: '/dashboard/admin/comments', icon: MessageSquare },
              { label: 'Gestionar Novedades', path: '/dashboard/admin/news', icon: Newspaper },
              { label: 'Logs del Sistema', path: '/dashboard/admin/logs', icon: Activity }
          ]
        }
      ];
  }, [systemMode, user.role, courseItems, projectCount]);

  const NavItemRender: React.FC<{ item: MenuItem }> = ({ item }) => {
    if (item.adminOnly && user.role !== 'admin') return null;
    const hasSubItems = !!item.subItems && item.subItems.length > 0; 
    const isExpanded = item.id === 'sistema' ? true : expandedMenu === item.id;
    const activeId = getActiveMenuId(location.pathname);
    const isActive = item.id === 'account' 
      ? showProfileModal 
      : (activeId === item.id || (item.id === 'waitlist' && location.pathname === '/dashboard'));

    return (
      <div className="mb-3">
        <div
          onClick={() => {
            if (item.onClick) {
              item.onClick();
              setMobileMenuOpen(false);
            }
            else if (hasSubItems) {
              if (item.id === 'sistema') return;
              setExpandedMenu(isExpanded ? null : item.id);
            }
            else if (item.path) { navigate(item.path); setMobileMenuOpen(false); }
          }}
          className={`relative w-full flex items-center justify-between px-5 py-4 rounded-xl transition-all duration-200 cursor-pointer overflow-hidden border ${
            isActive 
              ? 'bg-gradient-to-r from-[#FF5A1F]/85 via-[#FF5A1F]/30 to-transparent border-[#FF5A1F]/50 text-white font-semibold shadow-lg shadow-[#FF5A1F]/20 before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-1.5 before:bg-[#FF5A1F] before:rounded-r-full before:shadow-[0_0_8px_#FF5A1F]' 
              : 'border-transparent text-[#B0B0B0] hover:bg-gradient-to-r hover:from-[#FF5A1F]/35 hover:via-[#FF5A1F]/10 hover:to-transparent hover:border-[#FF5A1F]/30 hover:text-white font-medium hover:before:absolute hover:before:left-0 hover:before:top-2 hover:before:bottom-2 hover:before:w-1 hover:before:bg-[#FF5A1F]/70 hover:before:rounded-r-full'
          }`}
        >
          <div className="flex items-center gap-4 relative z-10">
            <item.icon className={`w-6 h-6 shrink-0 ${isActive ? 'text-white' : 'text-[#B0B0B0]'}`} />
            <span className="text-[16px] font-semibold tracking-tight">{item.label}</span>
          </div>
          {hasSubItems && (isExpanded ? <ChevronDown className="w-4.5 h-4.5 opacity-50 shrink-0 relative z-10" /> : <ChevronRight className="w-4.5 h-4.5 opacity-50 shrink-0 relative z-10" />)}
        </div>
        {hasSubItems && (
          <div className={`overflow-hidden transition-all duration-300 ${isExpanded ? 'max-h-[500px] opacity-100 mt-1' : 'max-h-0 opacity-0'}`}>
            <div className="ml-4 pl-3 border-l border-white/10 space-y-2 my-2">
              {item.subItems?.map((sub, idx) => (
                <Link key={idx} to={sub.path} onClick={() => setMobileMenuOpen(false)}
                  className={`relative w-full flex items-center gap-3 px-3.5 py-3 rounded-lg text-[14px] transition-all duration-200 overflow-hidden border ${
                    isSubItemActive(sub.path, location.pathname) 
                      ? 'bg-gradient-to-r from-[#FF5A1F]/75 via-[#FF5A1F]/20 to-transparent border-[#FF5A1F]/40 text-white font-semibold before:absolute before:left-0 before:top-1 before:bottom-1 before:w-1 before:bg-[#FF5A1F] before:rounded-r-full' 
                      : 'border-transparent text-[#B0B0B0] hover:bg-gradient-to-r hover:from-[#FF5A1F]/30 hover:via-[#FF5A1F]/08 hover:to-transparent hover:border-[#FF5A1F]/25 hover:text-white font-medium hover:before:absolute hover:before:left-0 hover:before:top-1.5 hover:before:bottom-1.5 hover:before:w-1 hover:before:bg-[#FF5A1F]/60 hover:before:rounded-r-full'
                  }`}
                >
                  {sub.icon && <sub.icon className="w-4 h-4 shrink-0 relative z-10" />}
                  <span className="truncate relative z-10">{sub.label}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const currentPlan = effectiveUser.planLimits?.planName || 'starter';
  const isFreePlan = ['starter', 'gratuito', 'free', 'gratis', 'basico', 'básico', 'plan free', 'plan starter'].includes(currentPlan.toLowerCase());
  const showUpgradeOption = isFreePlan && effectiveUser.role !== 'admin';

  const handleHelpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingHelp(true);
    try {
        await api.submitSupportTicket({
            itemName: helpForm.reason,
            reason: helpForm.message,
            userName: effectiveUser.name,
            userEmail: effectiveUser.email
        });
        setSendingHelp(false);
        setHelpSuccess(true);
        setTimeout(() => {
            setHelpSuccess(false);
            setShowHelpModal(false);
            setHelpForm({ reason: 'Soporte Técnico', message: '' });
        }, 2000);
    } catch (err) {
        console.error("Error al enviar ticket:", err);
        setSendingHelp(false);
    }
  };

  const hasCompletedSurvey = useMemo(() => {
    if (user.role === 'admin') return true;
    const survey = user.survey_json;
    if (!survey) return false;
    
    // Si es un objeto, verificar que tenga datos
    if (typeof survey === 'object') {
        return Object.keys(survey).length > 0;
    }
    
    // Si es un string, verificar longitud y que no sea un JSON vacío "{}"
    if (typeof survey === 'string') {
        const trimmed = survey.trim();
        if (trimmed === '{}' || trimmed === '') return false;
        return trimmed.length > 2;
    }
    
    return !!survey;
  }, [user.survey_json, user.role]);

  const hasUserActivity = projectCount > 0 || pageCount > 0;
  const isLaunchRestricted = false;
  const isSurveyPending = false;
  const showWelcomeVideo = !loadingMode && user.role !== 'admin' && !hasUserActivity && typeof window !== 'undefined' && localStorage.getItem(`welcome_video_seen_${user.id}`) !== 'true';
  const isWizardRoute = location.pathname.startsWith('/wizard') || location.pathname.startsWith('/onboarding');
  
  const isWizardCompleted = typeof window !== 'undefined' && (
    localStorage.getItem('wizard_completed') === 'true' ||
    localStorage.getItem('wizard_dismissed') === 'true' ||
    localStorage.getItem(`has_projects_${user.id}`) === 'true' ||
    hasUserActivity
  );
  const isWizardDismissed = typeof window !== 'undefined' && localStorage.getItem('wizard_dismissed') === 'true';
 
  // showWizard SOLO debe ser true si la ruta actual es una ruta de wizard (/wizard/* o /onboarding)
  const showWizard = isWizardRoute;
 
  useEffect(() => {
    if (!loadingMode && showWelcomeVideo && location.pathname !== '/welcome') {
      navigate('/welcome', { replace: true });
    }
  }, [loadingMode, showWelcomeVideo, location.pathname, navigate]);

  useEffect(() => {
    // Si aún está cargando los datos del backend, NUNCA tomar decisiones de redirección
    if (loadingMode) return;

    // Si ya tiene actividad/proyectos, sincronizar en localStorage
    if (hasUserActivity && typeof window !== 'undefined') {
      localStorage.setItem('wizard_completed', 'true');
      localStorage.setItem(`has_projects_${user.id}`, 'true');
    }

    // Regla estricta para usuarios normales sin proyectos creados
    if (user.role !== 'admin' && !hasUserActivity) {
      if (typeof window !== 'undefined') {
        localStorage.removeItem('wizard_completed');
        localStorage.removeItem('wizard_dismissed');
      }

      const welcomeSeen = typeof window !== 'undefined' && localStorage.getItem(`welcome_video_seen_${user.id}`) === 'true';

      // 1. Si no ha hecho clic en crear proyecto en la pantalla de bienvenida, enviar a /welcome
      if (!welcomeSeen) {
        if (location.pathname !== '/welcome') {
          navigate('/welcome', { replace: true });
        }
        return;
      }

      // 2. Si ya vio bienvenida pero NO TIENE PROYECTOS CREADOS:
      // Cualquier intento de acceder a /dashboard (o subrutas) debe redirigir a /onboarding/step-1
      if (
        location.pathname.startsWith('/dashboard') || 
        location.pathname === '/onboarding' || 
        location.pathname === '/wizard' || 
        location.pathname === '/wizard/dashboard'
      ) {
        navigate('/onboarding/step-1', { replace: true });
        return;
      }

      return;
    }

    // Si el usuario navegó intencionalmente a cualquier ruta del dashboard y tiene proyectos, limpiar force_wizard_step
    if (location.pathname.startsWith('/dashboard') && typeof window !== 'undefined') {
      const forced = localStorage.getItem('force_wizard_step');
      if (forced && forced !== 'success') {
        localStorage.removeItem('force_wizard_step');
      }
    }
 
    const searchParams = new URLSearchParams(location.search);
    const targetProjId = searchParams.get('projectId');

    // Si el usuario está en el wizard u onboarding, permitirle navegar
    if (location.pathname.startsWith('/onboarding') || location.pathname.startsWith('/wizard')) {
      if (location.pathname === '/onboarding' && targetProjId) {
        navigate(`/onboarding/step-2?projectId=${targetProjId}`, { replace: true });
      }
      return;
    }
  }, [loadingMode, location.pathname, showWelcomeVideo, navigate, isWizardCompleted, isWizardDismissed, hasUserActivity, wizardEnabled, user.role, user.id]);
 
  if (loadingMode) {
      return (
          <div className="h-screen bg-black flex items-center justify-center">
              <Loader2 className="w-10 h-10 text-[#FF5A1F] animate-spin" />
          </div>
      );
  }
 
  return (
    <div className="h-screen overflow-hidden bg-[#030712] text-[#FFFFFF] flex font-sans">
      {(!showWelcomeVideo && !showWizard && !isProjectDetailRoute) && (
        <aside className={`fixed md:relative top-0 left-0 h-full w-64 md:w-[17rem] shrink-0 bg-[#030712] border-r border-slate-800/60 shadow-2xl z-40 transition-all duration-300 flex flex-col ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}>
          <div className="p-6 pb-5 flex justify-between items-center">
            <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-[#FF5A1F] rounded-xl flex items-center justify-center font-black text-white text-sm shadow-md shadow-[#FF5A1F]/20 shrink-0">AM</div>
                <div className="leading-tight">
                    <h2 className="text-lg font-bold text-white tracking-tight">Aprende.<span className="text-[#FF5A1F]">Marketing</span></h2>
                    <p className="text-[10px] text-[#808080] uppercase tracking-widest mt-0.5 font-bold">Tu Panel de Control</p>
                </div>
            </div>
            <button onClick={() => setMobileMenuOpen(false)} className="md:hidden text-[#B0B0B0]"><X className="w-5 h-5" /></button>
          </div>
          <nav className="flex-1 px-4 py-4 space-y-4 overflow-y-auto custom-scrollbar">
            <div>
              {menuStructure.map(item => <NavItemRender key={item.id} item={item} />)}
            </div>

            {!isLaunchRestricted && !(user.role !== 'admin' && projectCount === 0) && (
              <div className="pt-1">
                <div className="rounded-2xl bg-[#14171D] border border-white/10 hover:border-emerald-500/30 transition-colors p-4 space-y-3.5 shadow-lg">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#16A34A] flex items-center justify-center shrink-0 shadow-md shadow-emerald-950/50 mt-0.5">
                      <MessageCircle className="w-5 h-5 text-white" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13px] font-bold text-white leading-snug">
                        Grupo Privado de WhatsApp
                      </p>
                      <p className="text-[11px] text-emerald-400 mt-0.5 leading-snug font-medium">
                        Sesiones en vivo y soporte
                      </p>
                    </div>
                  </div>

                  <p className="text-[11.5px] leading-relaxed text-zinc-300">
                    Recibe avisos de sesiones en vivo, resuelve dudas de tu proyecto y accede a estrategias semanales con el equipo.
                  </p>

                  <a
                    href={WHATSAPP_GROUP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      markWhatsAppGroupJoined(effectiveUser.id);
                      setMobileMenuOpen(false);
                    }}
                    className="block w-full py-2.5 px-3 rounded-xl bg-[#15803D] hover:bg-[#16A34A] text-white font-bold text-[12px] leading-tight text-center transition-colors shadow-md shadow-emerald-950/40"
                  >
                    Unirme al grupo de WhatsApp
                  </a>
                </div>
              </div>
            )}
          </nav>
          
          {user.role === 'admin' && (
              <div className="mt-auto px-6 py-2">
                  <div className="bg-[#FF5A1F]/5 border border-[#FF5A1F]/20 p-3 rounded-xl">
                      <label className="flex items-center gap-2 text-[10px] font-black text-[#FF5A1F] uppercase mb-2"><Eye className="w-3 h-3" /> Modo Pruebas</label>
                      <select value={simulatedPlanSlug || ''} onChange={(e) => setSimulatedPlanSlug(e.target.value || null)} className="w-full bg-[#0B1120] border border-slate-800 text-white text-xs rounded-lg p-2 outline-none">
                          <option value="">Admin (Real)</option>
                          {availablePlans.map(p => <option key={p.id} value={p.slug}>{p.name}</option>)}
                      </select>
                  </div>
              </div>
          )}

          {!isLaunchRestricted && (
              <div className="border-t border-slate-800/60 bg-[#030712] px-3.5 py-3.5 mt-auto">
                  <button
                      onClick={() => {
                          setProfileInitialTab('plan');
                          setShowProfileModal(true);
                          setMobileMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between p-2 rounded-xl border bg-zinc-900/60 hover:bg-zinc-800/60 border-white/5 hover:border-white/15 transition-all cursor-pointer group text-left shadow-sm"
                      title="Ver detalles de tu plan y cuenta"
                  >
                      <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[#FF5A1F]/15 border border-[#FF5A1F]/30 flex items-center justify-center text-[#FF5A1F] shrink-0 shadow-inner group-hover:scale-105 transition-transform">
                              <Crown className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold text-zinc-100 group-hover:text-white truncate leading-tight">
                                  Tu Plan
                              </p>
                              <p className="text-[11px] font-bold text-[#FF5A1F] uppercase tracking-wider mt-0.5">
                                  {effectiveUser.role === 'admin' ? 'Admin' : (!isFreePlan ? 'Plan Pro' : 'Gratuito')}
                              </p>
                          </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:text-zinc-200 shrink-0 ml-1 group-hover:translate-x-0.5 transition-transform" />
                  </button>
              </div>
          )}
        </aside>
      )}
      <main className="flex-1 flex flex-col h-screen overflow-hidden relative">
        {mobileMenuOpen && <div className="fixed inset-0 bg-black/80 z-30 md:hidden" onClick={() => setMobileMenuOpen(false)}></div>}
        <header className="h-16 sm:h-20 bg-[#030712]/95 backdrop-blur-md border-b border-slate-800/60 flex items-center justify-between px-3 sm:px-6 shrink-0 z-30">
             <div className={`flex items-center gap-2.5 sm:gap-4 ${isWizardGenerating ? 'w-full justify-center' : ''}`}>
                 {showWelcomeVideo || showWizard ? (
                    <div className="flex items-center gap-2 sm:gap-3">
                        <div className="w-10 sm:w-12 h-8 bg-[#FF5A1F] rounded-lg flex items-center justify-center font-bold text-white text-xs sm:text-sm shadow-lg shadow-[#FF5A1F]/20 px-1">AM</div>
                        <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">Aprende.<span className="text-[#FF5A1F]">Marketing</span></h2>
                    </div>
                 ) : isProjectDetailRoute ? (
                    <div className="flex items-center gap-2 sm:gap-4">
                        <button 
                            onClick={() => navigate('/dashboard/projects')} 
                            className="p-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-gray-300 hover:text-white transition-all shadow-sm"
                            title="Volver a Mis Proyectos"
                        >
                            <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
                        </button>
                        <div className="flex items-center gap-2 sm:gap-3">
                            <div className="w-9 h-9 sm:w-10 sm:h-10 bg-[#FF5A1F] rounded-xl flex items-center justify-center font-black text-white text-xs sm:text-sm shadow-md shadow-[#FF5A1F]/20 shrink-0">AM</div>
                            <div className="leading-tight hidden sm:block">
                                <h2 className="text-lg font-bold text-white tracking-tight">Aprende.<span className="text-[#FF5A1F]">Marketing</span></h2>
                                <p className="text-[10px] text-[#808080] uppercase tracking-widest mt-0.5 font-bold">Tu Panel de Control</p>
                            </div>
                        </div>
                    </div>
                 ) : (
                    <button onClick={() => setMobileMenuOpen(true)} className="md:hidden text-[#B0B0B0]"><Menu className="w-6 h-6" /></button>
                 )}
             </div>
             
             {!isWizardGenerating && (
                 <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
                     {/* Tarjeta de usuario colocada antes de ACTUALIZA A PRO */}
                     {!isLaunchRestricted && !(user.role !== 'admin' && projectCount === 0) && (
                         <div className="relative" ref={headerUserMenuRef}>
                             <button
                                 onClick={() => setHeaderUserMenuOpen(!headerUserMenuOpen)}
                                 className={`flex items-center gap-1.5 sm:gap-2.5 py-1 px-2 sm:py-1.5 sm:px-3 rounded-xl border transition-all cursor-pointer group text-left ${headerUserMenuOpen ? 'bg-zinc-800/90 border-white/20 shadow-lg' : 'bg-zinc-900/60 hover:bg-zinc-800/60 border-white/10 hover:border-white/20'}`}
                                 title="Perfil y configuración"
                             >
                                 <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-zinc-800 border border-white/10 flex items-center justify-center text-xs font-bold text-zinc-200 shrink-0 overflow-hidden shadow-inner">
                                     {effectiveUser.avatarUrl ? (
                                         <img src={effectiveUser.avatarUrl} alt={effectiveUser.name} className="w-full h-full object-cover" />
                                     ) : (
                                         userInitials
                                     )}
                                 </div>
                                 <div className="min-w-0 leading-tight hidden sm:block">
                                     <p className="text-xs sm:text-sm font-semibold text-zinc-100 group-hover:text-white truncate max-w-[110px] sm:max-w-[140px]">
                                         {effectiveUser.name}
                                     </p>
                                     <p className="text-[10px] sm:text-[11px] font-bold text-[#FF5A1F] lowercase tracking-normal mt-0.5 truncate max-w-[115px] sm:max-w-[145px] block">
                                         {effectiveUser.email}
                                     </p>
                                 </div>
                                 <ChevronsUpDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-zinc-400 group-hover:text-zinc-200 shrink-0 ml-0.5" />
                             </button>

                             {/* Menú desplegable flotante de usuario en header */}
                             {headerUserMenuOpen && (
                                 <div className="absolute right-0 top-full mt-2 w-56 rounded-2xl bg-[#12141a] border border-white/10 shadow-2xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150 backdrop-blur-xl">
                                     <div className="px-3 py-2 border-b border-white/5 mb-1 sm:hidden">
                                         <p className="text-xs font-bold text-white truncate">{effectiveUser.name}</p>
                                         <p className="text-[10px] text-[#FF5A1F] font-bold lowercase truncate max-w-[180px] block">{effectiveUser.email}</p>
                                     </div>
                                     {showUpgradeOption && (
                                         <button
                                             onClick={() => {
                                                 setHeaderUserMenuOpen(false);
                                                 setShowUpgradeModal(true);
                                             }}
                                             className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer group"
                                         >
                                             <Sparkles className="w-4 h-4 text-zinc-400 group-hover:text-amber-400 transition-colors shrink-0" />
                                             <span>Actualizar a Pro</span>
                                         </button>
                                     )}
                                     <button
                                         onClick={() => {
                                             setHeaderUserMenuOpen(false);
                                             setProfileInitialTab('profile');
                                             setShowProfileModal(true);
                                         }}
                                         className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer group"
                                     >
                                         <Settings className="w-4 h-4 text-zinc-400 group-hover:text-white transition-colors shrink-0" />
                                         <span>Cuenta</span>
                                     </button>
                                     <a
                                         href={WHATSAPP_GROUP_URL}
                                         target="_blank"
                                         rel="noopener noreferrer"
                                         onClick={() => {
                                             markWhatsAppGroupJoined(effectiveUser.id);
                                             setHeaderUserMenuOpen(false);
                                         }}
                                         className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer group"
                                     >
                                         <Users className="w-4 h-4 text-[#FF5A1F] transition-colors shrink-0" />
                                         <span>Grupo de WhatsApp</span>
                                     </a>
                                     <button
                                         onClick={() => {
                                             setHeaderUserMenuOpen(false);
                                             setShowHelpModal(true);
                                         }}
                                         className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer group"
                                     >
                                         <HelpCircle className="w-4 h-4 text-[#FF5A1F] transition-colors shrink-0" />
                                         <span>Ayuda y Soporte</span>
                                     </button>
                                     <button
                                         onClick={() => {
                                             setHeaderUserMenuOpen(false);
                                             onLogout();
                                         }}
                                         className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors cursor-pointer group border-t border-white/5 mt-1 pt-2 sm:hidden"
                                     >
                                         <LogOut className="w-4 h-4 text-red-400 transition-colors shrink-0" />
                                         <span>Cerrar sesión</span>
                                     </button>
                                 </div>
                             )}
                         </div>
                     )}

                     {/* Botón Comunidad de WhatsApp (entre usuario y ACTUALIZA A PRO) */}
                     {!isLaunchRestricted && !(user.role !== 'admin' && projectCount === 0) && (
                         <a
                             href={WHATSAPP_GROUP_URL}
                             target="_blank"
                             rel="noopener noreferrer"
                             onClick={() => markWhatsAppGroupJoined(effectiveUser.id)}
                             className="flex items-center gap-1.5 sm:gap-2 py-1.5 px-2.5 sm:px-3.5 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/60 hover:border-emerald-400 text-emerald-200 hover:text-white transition-all duration-200 group cursor-pointer shadow-[0_0_15px_rgba(16,185,129,0.12)] hover:shadow-[0_0_22px_rgba(16,185,129,0.25)] active:scale-[0.98] whitespace-nowrap shrink-0"
                             title="Recibe sesiones en vivo, soporte y estrategias semanales en el grupo de WhatsApp"
                         >
                             <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-[#16A34A] flex items-center justify-center shadow-md shadow-emerald-950/40 shrink-0 group-hover:scale-105 transition-transform">
                                 <MessageCircle className="w-3.5 h-3.5 text-white" />
                             </div>
                             <span className="text-[11px] sm:text-xs font-extrabold tracking-wide text-emerald-200 group-hover:text-white">
                                 <span className="md:hidden">WhatsApp</span>
                                 <span className="hidden md:inline">Grupo de WhatsApp</span>
                             </span>
                         </a>
                     )}

                     {/* Botón ACTUALIZA A PRO (Optimizado y compacto en móviles) */}
                     {!isLaunchRestricted && !(user.role !== 'admin' && projectCount === 0) && showUpgradeOption && (
                         <button 
                             onClick={() => setShowUpgradeModal(true)} 
                             className="relative overflow-hidden flex items-center justify-between gap-1.5 sm:gap-2.5 py-1.5 px-2.5 sm:px-3.5 rounded-xl bg-gradient-to-r from-amber-500/15 via-yellow-500/10 to-amber-600/15 border border-yellow-500/60 hover:border-yellow-400 text-yellow-300 transition-all duration-300 group cursor-pointer shadow-[0_0_15px_rgba(234,179,8,0.12)] hover:shadow-[0_0_22px_rgba(234,179,8,0.25)] active:scale-[0.98] whitespace-nowrap shrink-0"
                             title="Actualiza a Plan Pro"
                         >
                             <div className="flex items-center gap-1.5 sm:gap-2.5 relative z-10">
                                 <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-gradient-to-br from-yellow-400 via-amber-500 to-yellow-600 flex items-center justify-center shadow-md shadow-amber-950/40 shrink-0 group-hover:scale-105 transition-transform">
                                     <Crown className="w-3.5 h-3.5 text-black fill-black/20" />
                                 </div>
                                 <span className="text-[11px] sm:text-xs font-black tracking-wider uppercase text-transparent bg-clip-text bg-gradient-to-r from-yellow-200 via-amber-300 to-yellow-400 group-hover:from-white group-hover:to-yellow-200">
                                     <span className="sm:hidden">PRO</span>
                                     <span className="hidden sm:inline">ACTUALIZA A PRO</span>
                                 </span>
                             </div>
                             <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-yellow-400/80 group-hover:text-yellow-300 group-hover:translate-x-0.5 transition-all relative z-10 ml-0.5 hidden sm:block" />
                         </button>
                     )}

                     <button
                         id="btn-header-logout"
                         onClick={onLogout}
                         className="flex items-center gap-1.5 sm:gap-2 py-1.5 sm:py-2 px-2.5 sm:px-4 rounded-xl bg-[#FF5A1F] hover:bg-[#E04E1A] text-white font-bold text-xs sm:text-sm shadow-md shadow-[#FF5A1F]/20 hover:shadow-lg hover:shadow-[#FF5A1F]/30 transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
                         title="Cerrar sesión"
                     >
                         <LogOut className="w-4 h-4 shrink-0" />
                         <span className="hidden md:inline">Cerrar sesión</span>
                     </button>
                 </div>
             )}
        </header>

        <div id="dashboard-scroll-container" className={`flex-1 overflow-y-auto bg-[#030712] p-4 sm:p-8 relative ${(showWelcomeVideo || showWizard) ? 'flex flex-col items-center' : ''} ${isWizardGenerating ? '!overflow-hidden' : ''}`}>
            <div className={`w-full max-w-[1600px] ${(showWelcomeVideo || showWizard) ? 'max-w-6xl mx-auto mt-0' : 'mx-auto'}`}>
                {showWelcomeVideo ? (
                    <WaitlistView 
                        user={effectiveUser} 
                        onUpdateUser={onUpdateUser}
                        forceSuccess={true}
                        onComplete={async () => {
                            if (typeof window !== 'undefined') {
                                localStorage.setItem(`welcome_video_seen_${user.id}`, 'true');
                            }
                            try {
                                const redirectUrl = await api.getLoginRedirect();
                                if (redirectUrl) {
                                    window.location.href = redirectUrl;
                                } else {
                                    window.location.reload();
                                }
                            } catch (e) {
                                window.location.reload();
                            }
                        }} 
                    />
                ) : showWizard ? (
                    <OnboardingWizard 
                        user={effectiveUser} 
                        onComplete={(targetProjectId) => {
                            localStorage.removeItem('force_wizard_step');
                            localStorage.setItem('wizard_completed', 'true');
                            if (typeof window !== 'undefined') {
                              sessionStorage.setItem('trigger_project_confetti', 'true');
                            }
                            if (targetProjectId) {
                                navigate(`/dashboard/projects/${targetProjectId}/strategy?section=onboarding`);
                            } else {
                                navigate('/dashboard/projects');
                            }
                        }} 
                        onLogout={onLogout}
                        onGenerationStateChange={setIsWizardGenerating}
                        onUpdateUser={onUpdateUser}
                    />
                ) : (
                    <>
                        {!isLaunchRestricted && showUpgradeOption && !(user.role !== 'admin' && projectCount === 0) && !hostingBannerDismissed && (
                            <div className="mb-5 rounded-2xl bg-gradient-to-r from-[#0c1a14] via-[#11151a] to-[#1a110c] border border-[#00DF8F]/30 px-4 py-3 sm:px-5 sm:py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
                                <div className="flex items-start sm:items-center gap-3 min-w-0">
                                    <div className="w-8 h-8 rounded-xl bg-[#00DF8F]/15 border border-[#00DF8F]/35 text-[#00DF8F] flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
                                        <Gift className="w-4 h-4" />
                                    </div>
                                    <p className="text-xs sm:text-sm text-zinc-200 leading-snug">
                                        <span className="font-extrabold text-[#00DF8F]">Beneficio exclusivo:</span>{' '}
                                        Consigue <strong className="text-white">1 año de Plan PRO</strong> (
                                        <span className="text-zinc-400 line-through decoration-red-500">$297</span>
                                        ) +{' '}
                                        <strong className="text-white">1 sesión 1-a-1</strong> + 2 años de hosting y dominio propio por solo{' '}
                                        <strong className="text-[#00DF8F]">$87</strong>.
                                    </p>
                                </div>

                                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                                    <a
                                        href="/hosting"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={() => markHostingEntryHint('dashboard_banner')}
                                        className="inline-flex items-center gap-1.5 py-2 px-3.5 rounded-xl bg-[#00DF8F] hover:bg-[#19f0a3] text-black font-extrabold text-xs transition-all cursor-pointer active:scale-[0.98] whitespace-nowrap shadow-md shadow-[#00DF8F]/20"
                                    >
                                        <span>Ver beneficio</span>
                                        <ArrowRight className="w-3.5 h-3.5" />
                                    </a>
                                    <button
                                        type="button"
                                        onClick={handleDismissHostingBanner}
                                        aria-label="Cerrar aviso"
                                        title="Ocultar por esta sesión"
                                        className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                                    >
                                        <X className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                        )}
                        <Outlet context={{ 
                            user: effectiveUser, 
                            projectCount, 
                            pageCount, 
                            articleCount, 
                            hookCount,
                            carouselCount,
                            isSimulating: !!simulatedPlanSlug,
                            setShowProfileModal,
                            setShowUpgradeModal,
                            onUpdateUser
                        }} />
                    </>
                )}
            </div>
        </div>
      </main>

      {showHelpModal && (
        <div 
            onClick={() => !sendingHelp && setShowHelpModal(false)}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-300"
        >
            <div 
                onClick={(e) => e.stopPropagation()}
                className="bg-[#0B1120] border border-slate-800 rounded-[2.5rem] w-full max-w-lg shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300 flex flex-col"
            >
                <div className="p-8 border-b border-white/5 flex justify-between items-center bg-gradient-to-r from-[#FF5A1F]/10 to-transparent">
                    <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-[#FF5A1F]/20 rounded-2xl flex items-center justify-center text-[#FF5A1F]">
                            <HelpCircle className="w-6 h-6" />
                        </div>
                        <div>
                            <h3 className="text-xl font-bold text-white">Centro de Soporte</h3>
                            <p className="text-xs text-[#B0B0B0] uppercase font-black tracking-widest mt-1">Estamos para apoyarte</p>
                        </div>
                    </div>
                    <button onClick={() => !sendingHelp && setShowHelpModal(false)} className="text-gray-500 hover:text-white transition p-2 hover:bg-white/5 rounded-full">
                        <X className="w-6 h-6" />
                    </button>
                </div>

                <div className="p-8">
                    {helpSuccess ? (
                        <div className="py-12 text-center space-y-6 animate-in zoom-in-95 duration-500">
                            <div className="w-20 h-20 bg-green-500/10 text-green-500 rounded-full flex items-center justify-center mx-auto shadow-lg border border-green-500/20">
                                <CheckCircle className="w-10 h-10" />
                            </div>
                            <h2 className="text-2xl font-black text-white tracking-tight">¡Ticket Enviado!</h2>
                            <p className="text-[#B0B0B0] leading-relaxed">Tu solicitud ha sido recibida. Un experto de soporte te contactará vía email en menos de 24 horas hábiles.</p>
                        </div>
                    ) : (
                        <form onSubmit={handleHelpSubmit} className="space-y-6">
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-gray-500 uppercase tracking-[0.2em]">Nombre</label>
                                    <div className="w-full bg-black/40 border border-white/5 rounded-xl px-4 py-3 text-[#B0B0B0] text-sm font-medium">
                                        {effectiveUser.name}
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-gray-500 uppercase tracking-[0.2em]">Email</label>
                                    <div className="w-full bg-black/40 border border-white/5 rounded-xl px-4 py-3 text-[#B0B0B0] text-sm font-medium truncate">
                                        {effectiveUser.email}
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-2">
                                    <label className="text-[10px] font-black text-gray-500 uppercase tracking-[0.2em]">Motivo del Contacto</label>
                                <select 
                                    className="w-full bg-black border border-white/10 rounded-xl px-4 py-3 outline-none focus:border-[#FF5A1F] text-white transition appearance-none cursor-pointer"
                                    value={helpForm.reason}
                                    onChange={(e) => setHelpForm({...helpForm, reason: e.target.value})}
                                    disabled={sendingHelp}
                                >
                                    <option value="Soporte Técnico">Soporte Técnico</option>
                                    <option value="Facturación">Facturación y Planes</option>
                                    <option value="Estrategia">Dudas de Estrategia</option>
                                    <option value="Sugerencia">Sugerencia de Mejora</option>
                                </select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-[10px] font-black text-gray-500 uppercase tracking-[0.2em]">Descripción detallada</label>
                                <textarea 
                                    required rows={4}
                                    className="w-full bg-black border border-white/10 rounded-xl px-4 py-3 outline-none focus:border-[#FF5A1F] text-white transition resize-none placeholder:text-gray-700"
                                    placeholder="Describe brevemente tu problema o duda para poder ayudarte mejor..."
                                    value={helpForm.message}
                                    onChange={(e) => setHelpForm({...helpForm, message: e.target.value})}
                                    disabled={sendingHelp}
                                ></textarea>
                            </div>

                            <button 
                                type="submit"
                                disabled={sendingHelp || !helpForm.message.trim()}
                                className="w-full py-5 bg-[#FF5A1F] hover:bg-[#D94A1E] text-white font-black text-lg rounded-2xl transition shadow-lg shadow-[#FF5A1F]/20 flex items-center justify-center gap-3 transform active:scale-[0.98] disabled:opacity-50 disabled:grayscale disabled:cursor-not-allowed"
                            >
                                {sendingHelp ? <Loader2 className="w-6 h-6 animate-spin" /> : <Send className="w-5 h-5" />}
                                {sendingHelp ? 'Enviando solicitud...' : 'Enviar mensaje al soporte'}
                            </button>
                        </form>
                    )}
                </div>
                
                <div className="p-6 bg-black/40 border-t border-white/5 text-center">
                    <p className="text-[10px] text-gray-500 font-bold uppercase tracking-widest">Aprende.Marketing v2.9 — Sistema de Ayuda Directa</p>
                </div>
            </div>
        </div>
      )}

      <Suspense fallback={null}>{showProfileModal && <UserProfileModal user={effectiveUser} onClose={() => setShowProfileModal(false)} onUpdateUser={onUpdateUser!} initialTab={profileInitialTab} />}</Suspense>
      <UpgradeModal 
        isOpen={showUpgradeModal} 
        onClose={() => setShowUpgradeModal(false)} 
        user={effectiveUser}
        userId={effectiveUser.id}
        currentPlan={effectiveUser.planLimits?.planName} 
        initialBillingPeriod={upgradeInitialPeriod}
      />
      {showSuccessModal && <SubscriptionSuccessModal onClose={() => setShowSuccessModal(false)} planName={effectiveUser.planLimits?.planName} />}
      <NewsHistoryModal isOpen={showNewsModal} onClose={() => setShowNewsModal(false)} />
      <WhatsAppPromptModal
        isOpen={
          !loadingMode &&
          !showWelcomeVideo &&
          !showWizard &&
          user.role !== 'admin' &&
          !simulatedPlanSlug &&
          (!user.phone || user.phone.trim() === '') &&
          !whatsappPromptDismissed
        }
        userId={user.id}
        userName={user.name}
        onSaved={(savedPhone) => {
          setWhatsappPromptDismissed(true);
          if (onUpdateUser) {
            onUpdateUser({ ...user, phone: savedPhone });
          }
        }}
        onDismiss={() => {
          if (typeof window !== 'undefined') {
            sessionStorage.setItem(`whatsapp_prompt_dismissed_${user.id}`, 'true');
          }
          setWhatsappPromptDismissed(true);
        }}
      />
    </div>
  );
};