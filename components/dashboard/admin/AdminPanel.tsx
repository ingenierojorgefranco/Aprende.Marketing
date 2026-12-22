import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { User, PlanLimits, Plan, UserUsageStats, SupportTicket, UserAttribution, AttributionDiagnostic, UserCommercialActivity, UserCommercialTracking } from '../../../types';
import { api } from '../../../services/api';
import {
    containsGtmContainerId,
    extractFacebookPixelId,
    extractGoogleAdsConversionTarget,
    extractGoogleAnalyticsId,
    extractGoogleTagIds
} from '../../../services/trackingEvents';
import { UserAttributionCard } from './UserAttributionCard';
import { UserCommercialActivityCard } from './UserCommercialActivityCard';
import { UserCommercialTrackingPanel } from './UserCommercialTrackingPanel';
import { Loader2, Shield, Users, Edit, Trash2, Save, AlertTriangle, RefreshCw, CreditCard, ExternalLink, Zap, Eye, X, Rocket, Layout, MessageCircle, Clock, CheckCircle, Wand2, RotateCcw, Calendar } from 'lucide-react';

////////// Actualización: Implementación de Lazy Load para el componente de auditoría - 05/06/2025 21:30 //////////
const UserContentModal = React.lazy(() => import('./UserContentModal'));
////////// Fin de actualización - 05/06/2025 21:30 //////////

// FIX: Added missing Input component definition
const Input = ({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input className={`w-full bg-gray-900 border border-gray-800 rounded-lg px-3 py-2 text-white text-sm focus:border-primary outline-none transition ${className || ''}`} {...props} />
);

const normalizePlanSlugHelper = (s?: string) => {
    if (!s) return 'starter';
    const clean = String(s).toLowerCase().trim().replace(/[\s_-]+/g, '');
    if (clean === 'free' || clean === 'starter' || clean === 'planfree' || clean === 'plangratuito' || clean === 'gratuito' || clean === 'gratis') return 'starter';
    if (clean.includes('pro')) return 'pro';
    return clean;
};

const matchPlanSlugs = (a?: string, b?: string) => {
    return normalizePlanSlugHelper(a) === normalizePlanSlugHelper(b);
};

type UserCommercialRowStatus = 'pro' | 'opaque_link' | 'normal';

const getUserRowStatus = (user: User): UserCommercialRowStatus => {
    if (
        user.commercialRowStatus === 'pro' ||
        user.commercialRowStatus === 'opaque_link' ||
        user.commercialRowStatus === 'normal'
    ) {
        return user.commercialRowStatus;
    }
    const isPro = user.hasProPlan !== undefined
        ? Boolean(user.hasProPlan)
        : normalizePlanSlugHelper(user.planSlug || user.planLimits?.planName) === 'pro';
    if (isPro) return 'pro';
    if (user.hasOpaqueDreamhostLink) return 'opaque_link';
    return 'normal';
};

const formatUserDate = (dateVal?: string | Date, includeTime = false) => {
    if (!dateVal) return null;
    const date = new Date(dateVal);
    if (isNaN(date.getTime())) return null;
    if (includeTime) {
        return date.toLocaleDateString('es-ES', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }
    return date.toLocaleDateString('es-ES', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
    });
};

export const AdminPanel: React.FC = () => {
    const [searchParams] = useSearchParams();
    const tabParam = searchParams.get('tab');
    const [viewMode, setViewMode] = useState<'users' | 'tickets'>(tabParam === 'tickets' ? 'tickets' : 'users');

    useEffect(() => {
        if (tabParam === 'tickets') {
            setViewMode('tickets');
        } else if (tabParam === 'users') {
            setViewMode('users');
        }
    }, [tabParam]);
    const [users, setUsers] = useState<User[]>([]);
    const [userRowStatusFilter, setUserRowStatusFilter] = useState<'all' | UserCommercialRowStatus>('all');
    const [tickets, setTickets] = useState<SupportTicket[]>([]);
    const [plans, setPlans] = useState<Plan[]>([]);
    const [loading, setLoading] = useState(true);
    
    // Edit User State
    const [editingUser, setEditingUser] = useState<User | null>(null);
    const [newPassword, setNewPassword] = useState<string>('');
    const [viewingUser, setViewingUser] = useState<User | null>(null); 
    const [tempPlanLimits, setTempPlanLimits] = useState<PlanLimits | null>(null);
    const [userOriginalLimits, setUserOriginalLimits] = useState<PlanLimits | null>(null);
    const [planDrafts, setPlanDrafts] = useState<Record<string, PlanLimits>>({});
    const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
    
    // Usage Stats State (Lazy Loaded)
    const [userStats, setUserStats] = useState<UserUsageStats | null>(null);
    const [loadingStats, setLoadingStats] = useState(false);
    
    // Payment History State (Lazy Loaded)
    const [paymentHistory, setPaymentHistory] = useState<any[]>([]);
    const [loadingPayments, setLoadingPayments] = useState(false);

    // Attribution State (Lazy Loaded, Read-Only)
    const [userAttribution, setUserAttribution] = useState<UserAttribution | null>(null);
    const [attributionDiagnostic, setAttributionDiagnostic] = useState<AttributionDiagnostic | null>(null);
    const [attributionLoaded, setAttributionLoaded] = useState(false);
    const [loadingAttribution, setLoadingAttribution] = useState(false);
    const [attributionError, setAttributionError] = useState<string | null>(null);

    // Commercial Activity State (Lazy Loaded, Read-Only - Phase 1B)
    const [userCommercialActivity, setUserCommercialActivity] = useState<UserCommercialActivity | null>(null);
    const [commercialLoaded, setCommercialLoaded] = useState(false);
    const [loadingCommercial, setLoadingCommercial] = useState(false);
    const [commercialError, setCommercialError] = useState<string | null>(null);

    // Commercial Tracking State (Lazy Loaded - Phase 2: WhatsApp & DreamHost)
    const [userCommercialTracking, setUserCommercialTracking] = useState<UserCommercialTracking | null>(null);
    const [trackingLoaded, setTrackingLoaded] = useState(false);
    const [loadingTracking, setLoadingTracking] = useState(false);
    const [trackingError, setTrackingError] = useState<string | null>(null);
    
    // Tabs state for modal
    const [activeTab, setActiveTab] = useState<'profile' | 'plan' | 'usage' | 'payments' | 'attribution' | 'commercial' | 'tracking'>('profile');

    // System Settings
    const [redirectUrl, setRedirectUrl] = useState('');
    ////////// Estado para el método de pago activo - 24/05/2025 10:30 //////////
    const [paymentMethod, setPaymentMethod] = useState<'stripe' | 'hotmart'>('stripe');
    ////////// Fin de actualización - 24/05/2025 10:30 //////////
    
    ////////// Estado para el modo del sistema - 08/06/2025 //////////
    const [systemMode, setSystemMode] = useState<'production' | 'launch'>('production');
    ////////// Fin de actualización //////////

    ////////// Estado para el modo del Wizard //////////
    const [wizardEnabled, setWizardEnabled] = useState<boolean>(true);
    ////////// Fin de actualización //////////

    ////////// Estado para la Integración Global de Systeme.io //////////
    const [globalSystemeKey, setGlobalSystemeKey] = useState('');
    const [globalSystemeTagId, setGlobalSystemeTagId] = useState('');
    const [globalSystemeEnabled, setGlobalSystemeEnabled] = useState(false);
    const [systemeTags, setSystemeTags] = useState<{ id: string | number; name: string }[]>([]);
    const [loadingGlobalSysteme, setLoadingGlobalSysteme] = useState(false);
    const [syncingUsers, setSyncingUsers] = useState(false);
    const [syncingUserSingleId, setSyncingUserSingleId] = useState<string | null>(null);
    ////////// Fin de estado //////////

    ////////// Estado para Píxeles y Etiquetas de Seguimiento (GA4, Meta Pixel, GTM & Google Ads) //////////
    const [googleAnalyticsId, setGoogleAnalyticsId] = useState('');
    const [facebookPixelId, setFacebookPixelId] = useState('');
    const [googleTagManagerId, setGoogleTagManagerId] = useState('');
    const [googleAdsConversionLabel, setGoogleAdsConversionLabel] = useState('');
    const [globalSaveFeedback, setGlobalSaveFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    ////////// Fin de estado //////////
    
    const [loadingSettings, setLoadingSettings] = useState(false);

    useEffect(() => {
        loadData();
    }, [viewMode]);

    const loadData = async () => {
        setLoading(true);
        try {
            if (viewMode === 'users') {
                const [usersData, plansData, settingsData, pMethodData, modeData, wizardData, sysGlobalData] = await Promise.all([
                    api.getUsers(),
                    api.getPlans(),
                    api.getLoginRedirect().catch(() => '/dashboard'),
                    api.getActivePaymentMethod().catch(() => 'stripe'),
                    api.getSystemMode().catch(() => 'production'),
                    api.getWizardMode().catch(() => true),
                    api.getGlobalSystemeIoSettings().catch(() => ({
                        globalKey: '',
                        defaultTagId: '',
                        enabled: false,
                        tags: [],
                        googleAnalyticsId: '',
                        facebookPixelId: '',
                        googleTagManagerId: '',
                        googleAdsConversionLabel: ''
                    }))
                ]);
                setUsers(usersData);
                setPlans(plansData);
                setRedirectUrl(settingsData || '/dashboard');
                setPaymentMethod(pMethodData as any);
                setSystemMode(modeData as any);
                setWizardEnabled(wizardData);
                if (sysGlobalData) {
                    setGlobalSystemeKey(sysGlobalData.globalKey || '');
                    setGlobalSystemeTagId(sysGlobalData.defaultTagId || '');
                    setGlobalSystemeEnabled(sysGlobalData.enabled || false);
                    setSystemeTags(sysGlobalData.tags || []);
                    setGoogleAnalyticsId(sysGlobalData.googleAnalyticsId || '');
                    setFacebookPixelId(sysGlobalData.facebookPixelId || '');
                    setGoogleTagManagerId(sysGlobalData.googleTagManagerId || '');
                    setGoogleAdsConversionLabel(sysGlobalData.googleAdsConversionLabel || '');
                }
            } else {
                const ticketsData = await api.getAdminSupportTickets();
                setTickets(ticketsData);
            }
        } catch (error) {
            console.error("Error loading admin data:", error);
        } finally {
            setLoading(false);
        }
    };

    const handleSaveGlobalSystemeIo = async () => {
        setLoadingGlobalSysteme(true);
        setGlobalSaveFeedback(null);
        try {
            const response: any = await api.updateGlobalSystemeIoSettings({
                globalKey: globalSystemeKey,
                defaultTagId: globalSystemeTagId,
                enabled: globalSystemeEnabled,
                googleAnalyticsId,
                facebookPixelId,
                googleTagManagerId,
                googleAdsConversionLabel
            });

            if (response?.tracking) {
                setGoogleAnalyticsId(response.tracking.googleAnalyticsId || '');
                setFacebookPixelId(response.tracking.facebookPixelId || '');
                setGoogleTagManagerId(response.tracking.googleTagManagerId || '');
                setGoogleAdsConversionLabel(response.tracking.googleAdsConversionLabel || '');
            }

            setGlobalSaveFeedback({
                type: 'success',
                message: 'Configuración global y etiquetas de seguimiento guardadas y normalizadas correctamente.'
            });
            const sysData = await api.getGlobalSystemeIoSettings();
            setSystemeTags(sysData.tags || []);
        } catch (e: any) {
            setGlobalSaveFeedback({
                type: 'error',
                message: e?.message || 'Error de conexión al guardar la configuración.'
            });
        } finally {
            setLoadingGlobalSysteme(false);
        }
    };

    const handleSyncPendingUsers = async () => {
        if (!globalSystemeKey || !globalSystemeTagId) {
            alert("Por favor, configura y guarda primero la API Key y la Etiqueta Predeterminada de Systeme.io en la Configuración Global.");
            return;
        }
        const pendingCount = users.filter(u => !u.systemio_registrado).length;
        if (pendingCount === 0) {
            alert("No hay usuarios pendientes por registrar en Systeme.io.");
            return;
        }
        if (!window.confirm(`¿Deseas asignar la etiqueta en Systeme.io a los ${pendingCount} usuarios pendientes?`)) return;

        setSyncingUsers(true);
        try {
            const res = await api.syncPendingUsersToSystemeIo();
            alert(res.message);
            await loadData();
        } catch (e: any) {
            alert("Error al sincronizar usuarios: " + (e.message || 'Error de conexión'));
        } finally {
            setSyncingUsers(false);
        }
    };

    const handleSyncSingleUser = async (userId: string) => {
        if (!globalSystemeKey || !globalSystemeTagId) {
            alert("Por favor, configura primero la API Key y la Etiqueta Predeterminada de Systeme.io en la Configuración Global.");
            return;
        }
        setSyncingUserSingleId(userId);
        try {
            const res = await api.syncUserToSystemeIo(userId);
            alert(res.message);
            await loadData();
        } catch (e: any) {
            alert("Error al sincronizar usuario: " + (e.message || 'Error de conexión'));
        } finally {
            setSyncingUserSingleId(null);
        }
    };

    const handleSaveSettings = async () => {
        setLoadingSettings(true);
        try {
            await api.updateLoginRedirect(redirectUrl);
            ////////// Se guarda la configuración del método de pago activo - 24/05/2025 10:30 //////////
            await api.updateActivePaymentMethod(paymentMethod);
            ////////// Se guarda la configuración del modo del sistema - 08/06/2025 //////////
            await api.updateSystemMode(systemMode);
            ////////// Se guarda la configuración del modo del Wizard //////////
            await api.updateWizardMode(wizardEnabled);
            ////////// Fin de actualización - 24/05/2025 10:30 //////////
            alert("Configuración actualizada.");
        } catch (e) {
            alert("Error al guardar configuración.");
        } finally {
            setLoadingSettings(false);
        }
    };

    const handleEditClick = (user: User) => {
        setEditingUser(user);
        setNewPassword('');
        const currentLimits: PlanLimits = user.planLimits ? {
            ...user.planLimits,
            maxHooks: user.planLimits.maxHooks || 10, // Ensure maxHooks exists
            maxCarousels: user.planLimits.maxCarousels !== undefined ? user.planLimits.maxCarousels : 50,
            maxEmailSequences: user.planLimits.maxEmailSequences !== undefined ? user.planLimits.maxEmailSequences : 1,
            maxEmailSequencesNurturing: user.planLimits.maxEmailSequencesNurturing !== undefined ? user.planLimits.maxEmailSequencesNurturing : 15
        } : {
            planName: 'starter',
            maxProjects: 1,
            maxLandings: 3,
            maxDomains: 1,
            maxArticles: 2,
            maxEmailSequences: 1,
            maxEmailSequencesNurturing: 15,
            maxWhatsAppLaunches: 1,
            maxHooks: 10,
            maxCarousels: 50,
            features: {
                whatsappBot: false,
                blogGenerator: false,
                emailMarketing: false,
                removeBranding: false,
                emailStrategy: false,
                evergreenStrategy: false
            }
        };
        
        // Asegurar la propiedad maxWhatsAppLaunches, maxHooks, maxCarousels y secuencias si faltan
        if (currentLimits.maxWhatsAppLaunches === undefined) currentLimits.maxWhatsAppLaunches = 1;
        if (currentLimits.maxEmailSequences === undefined) currentLimits.maxEmailSequences = 1;
        if (currentLimits.maxEmailSequencesNurturing === undefined) currentLimits.maxEmailSequencesNurturing = 15;
        if (currentLimits.maxHooks === undefined) currentLimits.maxHooks = 10;
        if (currentLimits.maxCarousels === undefined) currentLimits.maxCarousels = 50;
        
        const cloned = JSON.parse(JSON.stringify(currentLimits));
        setUserOriginalLimits(cloned);

        // Sembrar borrador inicial con los límites del usuario
        const planKey = (cloned.planName || 'starter').toLowerCase();
        setPlanDrafts({
            [planKey]: JSON.parse(JSON.stringify(cloned))
        });

        setTempPlanLimits(cloned);
        setActiveTab('profile'); // Reset tab
        setUserStats(null); // Clear previous stats
        setPaymentHistory([]);
        setUserAttribution(null);
        setAttributionDiagnostic(null);
        setAttributionLoaded(false);
        setAttributionError(null);
        setUserCommercialActivity(null);
        setCommercialLoaded(false);
        setCommercialError(null);
        setUserCommercialTracking(null);
        setTrackingLoaded(false);
        setTrackingError(null);
    };

    // Mantener sincronizado el borrador de cada plan cada vez que se modifique un input
    useEffect(() => {
        if (tempPlanLimits && tempPlanLimits.planName) {
            const key = tempPlanLimits.planName.toLowerCase();
            setPlanDrafts(prev => ({
                ...prev,
                [key]: { ...tempPlanLimits }
            }));
        }
    }, [tempPlanLimits]);

    const closeEditModal = () => {
        setEditingUser(null);
        setTempPlanLimits(null);
        setUserOriginalLimits(null);
        setPlanDrafts({});
        setUserAttribution(null);
        setAttributionDiagnostic(null);
        setAttributionLoaded(false);
        setAttributionError(null);
        setUserCommercialActivity(null);
        setCommercialLoaded(false);
        setCommercialError(null);
        setUserCommercialTracking(null);
        setTrackingLoaded(false);
        setTrackingError(null);
    };

    const loadCommercialActivity = async (userId: string) => {
        setLoadingCommercial(true);
        setCommercialError(null);
        try {
            const data = await api.getAdminUserCommercialActivity(userId);
            setUserCommercialActivity(data.commercialActivity);
            setCommercialLoaded(true);
        } catch (e: any) {
            console.error("Failed to load user commercial activity", e);
            setCommercialError(e?.message || 'No se pudo cargar la actividad comercial de este usuario.');
        } finally {
            setLoadingCommercial(false);
        }
    };

    const loadCommercialTracking = async (userId: string) => {
        setLoadingTracking(true);
        setTrackingError(null);
        try {
            const data = await api.getAdminUserCommercialTracking(userId);
            setUserCommercialTracking(data.tracking);
            setTrackingLoaded(true);
        } catch (e: any) {
            console.error("Failed to load user commercial tracking", e);
            setTrackingError(e?.message || 'No se pudo cargar el seguimiento comercial de este usuario.');
        } finally {
            setLoadingTracking(false);
        }
    };

    const handleTabChange = async (tab: 'profile' | 'plan' | 'usage' | 'payments' | 'attribution' | 'commercial' | 'tracking') => {
        setActiveTab(tab);
        if (tab === 'usage' && editingUser && !userStats) {
            // Lazy load stats
            setLoadingStats(true);
            try {
                const stats = await api.getUserUsageStats(editingUser.id);
                setUserStats(stats);
            } catch (e) {
                console.error("Failed to load stats", e);
            } finally {
                setLoadingStats(false);
            }
        } else if (tab === 'payments' && editingUser && paymentHistory.length === 0) {
            // Lazy load payments
            setLoadingPayments(true);
            try {
                const payments = await api.getUserPayments(editingUser.id);
                setPaymentHistory(payments);
            } catch (e) {
                console.error("Failed to load payments", e);
            } finally {
                setLoadingPayments(false);
            }
        } else if (tab === 'attribution' && editingUser && !attributionLoaded) {
            setLoadingAttribution(true);
            setAttributionError(null);
            try {
                const data = await api.getAdminUserAttribution(editingUser.id);
                setUserAttribution(data.attribution);
                setAttributionDiagnostic(data.diagnostic);
                setAttributionLoaded(true);
            } catch (e: any) {
                console.error("Failed to load user attribution", e);
                setAttributionError(e?.message || 'No se pudo cargar la atribución de este usuario.');
            } finally {
                setLoadingAttribution(false);
            }
        } else if (tab === 'commercial' && editingUser && !commercialLoaded) {
            await loadCommercialActivity(editingUser.id);
        } else if (tab === 'tracking' && editingUser && !trackingLoaded) {
            await loadCommercialTracking(editingUser.id);
        }
    };

    const handleSaveUser = async () => {
        if (!editingUser || !tempPlanLimits) return;

        try {
            const planLimitsWithCustomFlag = {
                ...tempPlanLimits,
                isCustom: true
            };

            const updatedMaxHooks = tempPlanLimits.maxHooks !== undefined ? tempPlanLimits.maxHooks : editingUser.maxHooks;

            // Update Full User Profile including Role and Plan Limits
            await api.updateUser(editingUser.id, {
                role: editingUser.role || 'user',
                planLimits: planLimitsWithCustomFlag,
                maxHooks: updatedMaxHooks,
                isActive: true, // Assuming active for now
                name: editingUser.name,
                email: editingUser.email,
                phone: editingUser.phone ?? '',
                avatarUrl: editingUser.avatarUrl,
                birthDate: editingUser.birthDate,
                customRedirectUrl: editingUser.customRedirectUrl,
                password: newPassword ? newPassword : undefined
            } as any); 

            // Refresh list
            const updatedHasProPlan = normalizePlanSlugHelper(
                (planLimitsWithCustomFlag as any)?.planSlug || planLimitsWithCustomFlag.planName
            ) === 'pro';
            setUsers(prev => prev.map(u => {
                if (u.id !== editingUser.id) return u;
                const hasOpaque = Boolean(u.hasOpaqueDreamhostLink);
                return {
                    ...editingUser,
                    planLimits: planLimitsWithCustomFlag,
                    maxHooks: updatedMaxHooks,
                    hasProPlan: updatedHasProPlan,
                    hasOpaqueDreamhostLink: hasOpaque,
                    commercialRowStatus: updatedHasProPlan ? 'pro' : hasOpaque ? 'opaque_link' : 'normal'
                };
            }));
            
            closeEditModal();
        } catch (error) {
            alert("Error al guardar cambios");
        }
    };

    const handleDeleteUser = async (id: string) => {
        try {
            await api.deleteUser(id);
            setUsers(prev => prev.filter(u => u.id !== id));
            setShowDeleteConfirm(null);
        } catch (error) {
            alert("Error eliminando usuario");
        }
    };

    const applyTemplate = (plan: Plan) => {
        const targetSlug = plan.slug;

        // 1. ¿Existe un borrador editado en esta misma sesión para este plan?
        const existingDraftKey = Object.keys(planDrafts).find(k => matchPlanSlugs(k, targetSlug));
        if (existingDraftKey && planDrafts[existingDraftKey]) {
            setTempPlanLimits({
                ...planDrafts[existingDraftKey],
                planName: targetSlug
            });
            return;
        }

        // 2. ¿El usuario original ya tenía límites configurados para este plan en la base de datos?
        if (userOriginalLimits && matchPlanSlugs(userOriginalLimits.planName, targetSlug)) {
            setTempPlanLimits({
                ...userOriginalLimits,
                planName: targetSlug
            });
            return;
        }

        // 3. Si no hay datos personalizados previos, se aplica la plantilla por defecto del plan
        const factoryLimits: PlanLimits = {
            planName: targetSlug,
            maxProjects: plan.limitsConfig.maxProjects,
            maxLandings: plan.limitsConfig.maxLandings,
            maxDomains: plan.limitsConfig.maxDomains || 1,
            maxArticles: plan.limitsConfig.maxArticles || 0,
            maxEmailSequences: plan.limitsConfig.maxEmailSequences !== undefined ? plan.limitsConfig.maxEmailSequences : 1,
            maxEmailSequencesNurturing: plan.limitsConfig.maxEmailSequencesNurturing !== undefined ? plan.limitsConfig.maxEmailSequencesNurturing : 15,
            maxWhatsAppLaunches: plan.limitsConfig.maxWhatsAppLaunches ?? 0,
            maxHooks: plan.limitsConfig.maxHooks || 10,
            maxCarousels: plan.limitsConfig.maxCarousels !== undefined ? plan.limitsConfig.maxCarousels : 50,
            features: { ...plan.limitsConfig.features }
        };
        setTempPlanLimits(factoryLimits);
    };

    const resetToFactoryTemplate = (plan: Plan) => {
        if (window.confirm(`¿Deseas restablecer los límites del plan "${plan.name}" a sus valores de fábrica? Se descartarán las personalizaciones manuales.`)) {
            const factoryLimits: PlanLimits = {
                planName: plan.slug,
                maxProjects: plan.limitsConfig.maxProjects,
                maxLandings: plan.limitsConfig.maxLandings,
                maxDomains: plan.limitsConfig.maxDomains || 1,
                maxArticles: plan.limitsConfig.maxArticles || 0,
                maxEmailSequences: plan.limitsConfig.maxEmailSequences !== undefined ? plan.limitsConfig.maxEmailSequences : 1,
                maxEmailSequencesNurturing: plan.limitsConfig.maxEmailSequencesNurturing !== undefined ? plan.limitsConfig.maxEmailSequencesNurturing : 15,
                maxWhatsAppLaunches: plan.limitsConfig.maxWhatsAppLaunches ?? 0,
                maxHooks: plan.limitsConfig.maxHooks || 10,
                maxCarousels: plan.limitsConfig.maxCarousels !== undefined ? plan.limitsConfig.maxCarousels : 50,
                features: { ...plan.limitsConfig.features }
            };
            const targetKey = plan.slug.toLowerCase();
            setPlanDrafts(prev => {
                const copy = { ...prev };
                Object.keys(copy).forEach(k => {
                    if (matchPlanSlugs(k, plan.slug)) delete copy[k];
                });
                copy[targetKey] = factoryLimits;
                return copy;
            });
            setTempPlanLimits(factoryLimits);
        }
    };

    // Helper for Feature Label
    const getFeatureLabel = (key: string) => {
        const labels: Record<string, string> = {
            whatsappBot: 'Bot de WhatsApp',
            blogGenerator: 'Generador de Blog',
            emailMarketing: 'Email Marketing',
            removeBranding: 'Quitar Branding',
            emailStrategy: 'Secuencia 7 días',
            evergreenStrategy: 'Secuencia 30 días'
        };
        return labels[key] || key.replace(/([A-Z])/g, ' $1').trim();
    };

    // Helper for Usage Bar
    const UsageBar = ({ label, current, max }: { label: string, current: number, max: number }) => {
        const percent = max > 0 ? Math.min(100, (current / max) * 100) : 0;
        let color = 'bg-green-500';
        if (percent > 60) color = 'bg-yellow-500';
        if (percent >= 90) color = 'bg-red-500';

        return (
            <div className="mb-4">
                <div className="flex justify-between text-xs text-gray-400 mb-1">
                    <span>{label}</span>
                    <span className="font-mono">{current} / {max}</span>
                </div>
                <div className="w-full h-2 bg-gray-800 rounded-full overflow-hidden">
                    <div className={`h-full ${color} transition-all duration-500`} style={{ width: `${percent}%` }}></div>
                </div>
            </div>
        );
    };

    if (loading && users.length === 0 && tickets.length === 0) {
        return <div className="flex justify-center p-20"><Loader2 className="w-10 h-10 animate-spin text-primary" /></div>;
    }

    return (
        <div className="space-y-8 animate-in fade-in">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                <h1 className="text-3xl font-bold text-white flex items-center gap-3">
                    <Shield className="w-8 h-8 text-red-500" /> Panel de Administración
                </h1>
                
                {/* Selector de Vista Principal */}
                <div className="flex bg-gray-900 p-1 rounded-xl border border-gray-800 shadow-inner">
                    <button 
                        onClick={() => setViewMode('users')}
                        className={`px-6 py-2.5 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${viewMode === 'users' ? 'bg-[#FF5A1F] text-white shadow-lg' : 'text-gray-500 hover:text-white'}`}
                    >
                        <Users className="w-4 h-4 inline mr-2" /> Usuarios y Configuración
                    </button>
                    <button 
                        onClick={() => setViewMode('tickets')}
                        className={`px-6 py-2.5 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${viewMode === 'tickets' ? 'bg-[#FF5A1F] text-white shadow-lg' : 'text-gray-500 hover:text-white'}`}
                    >
                        <MessageCircle className="w-4 h-4 inline mr-2" /> Tickets de Soporte
                    </button>
                </div>
            </div>

            {viewMode === 'users' ? (
                <>
                    {/* System Configuration Section */}
                    <div className="bg-gray-900 border border-gray-800 rounded-xl p-6 shadow-lg">
                        <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
                            <span className="text-primary font-bold">#</span> Configuración Global
                        </h2>
                        <div className="max-w-2xl space-y-6">
                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">URL de Redirección (Login/Registro Exitoso)</label>
                                <Input 
                                    type="text" 
                                    value={redirectUrl}
                                    onChange={(e) => setRedirectUrl(e.target.value)}
                                    placeholder="/dashboard"
                                />
                                <p className="text-xs text-gray-500 mt-2">Define a dónde van los usuarios inmediatamente después de iniciar sesión por defecto.</p>
                            </div>

                            {/* ////////// Selector visual para el método de pago activo global - 24/05/2025 10:30 ////////// */}
                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">Método de Pago Activo (Global)</label>
                                <div className="grid grid-cols-2 gap-4">
                                    <button 
                                        onClick={() => setPaymentMethod('stripe')}
                                        className={`flex items-center justify-center gap-3 p-4 rounded-xl border transition-all ${paymentMethod === 'stripe' ? 'bg-primary/20 border-primary text-white shadow-lg' : 'bg-black border-gray-700 text-gray-500 hover:border-gray-500'}`}
                                    >
                                        <CreditCard className={`w-6 h-6 ${paymentMethod === 'stripe' ? 'text-primary' : ''}`} />
                                        <div className="text-left">
                                            <p className="font-bold text-sm">Stripe</p>
                                            <p className="text-[10px] opacity-70 uppercase tracking-widest">Suscripciones</p>
                                        </div>
                                    </button>
                                    <button 
                                        onClick={() => setPaymentMethod('hotmart')}
                                        className={`flex items-center justify-center gap-3 p-4 rounded-xl border transition-all ${paymentMethod === 'hotmart' ? 'bg-orange-500/20 border-orange-500 text-white shadow-lg' : 'bg-black border-gray-700 text-gray-500 hover:border-gray-500'}`}
                                    >
                                        <ExternalLink className={`w-6 h-6 ${paymentMethod === 'hotmart' ? 'text-orange-500' : ''}`} />
                                        <div className="text-left">
                                            <p className="font-bold text-sm">Hotmart</p>
                                            <p className="text-[10px] opacity-70 uppercase tracking-widest">Pago Único/Recurrente</p>
                                        </div>
                                    </button>
                                </div>
                                <p className="text-xs text-gray-500 mt-3 italic">* El método seleccionado se aplicará a todos los usuarios que intenten comprar un plan.</p>
                            </div>
                            {/* ////////// Fin de actualización - 24/05/2025 10:30 ////////// */}

                            {/* ////////// Nueva Sección: Estado del Sistema (Modo Lanzamiento) ////////// */}
                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">Estado del Sistema</label>
                                <div className="grid grid-cols-2 gap-4">
                                    <button 
                                        onClick={() => setSystemMode('production')}
                                        className={`flex items-center justify-center gap-3 p-4 rounded-xl border transition-all ${systemMode === 'production' ? 'bg-emerald-500/20 border-emerald-500 text-white shadow-lg' : 'bg-black border-gray-700 text-gray-500 hover:border-gray-500'}`}
                                    >
                                        <Layout className={`w-6 h-6 ${systemMode === 'production' ? 'text-emerald-500' : ''}`} />
                                        <div className="text-left">
                                            <p className="font-bold text-sm">En Producción</p>
                                            <p className="text-[10px] opacity-70 uppercase tracking-widest">Modo Normal</p>
                                        </div>
                                    </button>
                                    <button 
                                        onClick={() => setSystemMode('launch')}
                                        className={`flex items-center justify-center gap-3 p-4 rounded-xl border transition-all ${systemMode === 'launch' ? 'bg-blue-500/20 border-blue-500 text-white shadow-lg' : 'bg-black border-gray-700 text-gray-500 hover:border-gray-500'}`}
                                    >
                                        <Rocket className={`w-6 h-6 ${systemMode === 'launch' ? 'text-blue-500' : ''}`} />
                                        <div className="text-left">
                                            <p className="font-bold text-sm">En Lanzamiento</p>
                                            <p className="text-[10px] opacity-70 uppercase tracking-widest">Modo Lista de Espera</p>
                                        </div>
                                    </button>
                                </div>
                                <p className="text-xs text-gray-500 mt-3 italic">* El Modo Lanzamiento restringe el acceso de usuarios normales a una lista de espera.</p>
                            </div>
                            {/* ////////// Fin de actualización ////////// */}

                            {/* ////////// Nueva Sección: Configuración del Wizard ////////// */}
                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">Estado del Wizard de Inicio</label>
                                <div className="grid grid-cols-2 gap-4">
                                    <button 
                                        type="button"
                                        onClick={() => setWizardEnabled(true)}
                                        className={`flex items-center justify-center gap-3 p-4 rounded-xl border transition-all ${wizardEnabled === true ? 'bg-primary/20 border-primary text-white shadow-lg' : 'bg-black border-gray-700 text-gray-500 hover:border-gray-500'}`}
                                    >
                                        <Wand2 className={`w-6 h-6 ${wizardEnabled === true ? 'text-primary' : ''}`} />
                                        <div className="text-left">
                                            <p className="font-bold text-sm">Wizard Activo</p>
                                            <p className="text-[10px] opacity-70 uppercase tracking-widest">Ejecutar tras encuesta</p>
                                        </div>
                                    </button>
                                    <button 
                                        type="button"
                                        onClick={() => setWizardEnabled(false)}
                                        className={`flex items-center justify-center gap-3 p-4 rounded-xl border transition-all ${wizardEnabled === false ? 'bg-gray-500/20 border-gray-500 text-white shadow-lg' : 'bg-black border-gray-700 text-gray-500 hover:border-gray-500'}`}
                                    >
                                        <X className={`w-6 h-6 ${wizardEnabled === false ? 'text-gray-400' : ''}`} />
                                        <div className="text-left">
                                            <p className="font-bold text-sm">Desactivado</p>
                                            <p className="text-[10px] opacity-70 uppercase tracking-widest">Redirección directa</p>
                                        </div>
                                    </button>
                                </div>
                                <p className="text-xs text-gray-500 mt-3 italic">* Si está activo, el usuario verá el asistente de estrategia IA después de completar su perfil inicial. Si está desactivado, el sistema permitirá que el usuario llene la encuesta pero no se ejecutará el wizard y redirigirá al usuario normalmente.</p>
                            </div>
                            {/* ////////// Fin de actualización ////////// */}

                            {/* ////////// Nueva Sección: Integración Global de Systeme.io (Aprende Marketing) ////////// */}
                            <div className="pt-6 border-t border-gray-800 space-y-4">
                                <div className="flex items-center justify-between">
                                    <div>
                                        <h3 className="text-sm font-bold text-white flex items-center gap-2">
                                            <span className={`w-2.5 h-2.5 rounded-full ${globalSystemeEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-gray-600'}`}></span>
                                            Integración Global de Systeme.io (Aprende.Marketing)
                                        </h3>
                                        <p className="text-xs text-gray-400 mt-1">
                                            Asigna automáticamente la etiqueta configurada a los usuarios al registrarse en Aprende.Marketing para incluirlos en tu campaña de correos.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setGlobalSystemeEnabled(!globalSystemeEnabled)}
                                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${globalSystemeEnabled ? 'bg-emerald-500' : 'bg-gray-700'}`}
                                    >
                                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${globalSystemeEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
                                    </button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-bold text-gray-400 uppercase mb-1">API Key Global de Systeme.io</label>
                                        <Input
                                            type="password"
                                            value={globalSystemeKey}
                                            onChange={(e) => setGlobalSystemeKey(e.target.value)}
                                            placeholder="Ingresa tu API Key de Systeme.io"
                                        />
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Etiqueta Predeterminada (`systemio_registrado`)</label>
                                        <select
                                            value={globalSystemeTagId}
                                            onChange={(e) => setGlobalSystemeTagId(e.target.value)}
                                            className="w-full bg-gray-900 border border-gray-800 rounded-lg px-3 py-2 text-white text-sm focus:border-primary outline-none transition"
                                        >
                                            <option value="">-- Selecciona una etiqueta --</option>
                                            {systemeTags.map((tag: any) => (
                                                <option key={tag.id} value={tag.id}>{tag.name} (ID: {tag.id})</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>

                                 {/* ////////// Nueva Sección: Píxeles y Etiquetas de Seguimiento ////////// */}
                                <div className="pt-6 border-t border-gray-800 space-y-4">
                                    <div>
                                        <h3 className="text-sm font-bold text-white flex items-center gap-2">
                                            <span className="w-2.5 h-2.5 rounded-full bg-indigo-500"></span>
                                            Píxeles y Etiquetas de Seguimiento (GA4, Google Tag Manager, Google Ads &amp; Meta Pixel)
                                        </h3>
                                        <p className="text-xs text-gray-400 mt-1">
                                            Puedes pegar el ID directo o el código <code className="text-gray-300 font-mono">&lt;script&gt;</code> completo de Google o Meta: el sistema extrae y valida automáticamente cada identificador para medir visitas SPA, eventos <code className="text-emerald-400 font-mono">sign_up</code> y conversiones respetando Google Consent Mode v2.
                                        </p>
                                    </div>

                                    {(() => {
                                        const detectedGa = extractGoogleAnalyticsId(googleAnalyticsId);
                                        const misplacedGtmInGa = !detectedGa ? containsGtmContainerId(googleAnalyticsId) : null;
                                        const detectedFb = extractFacebookPixelId(facebookPixelId);
                                        const detectedGoogleTags = extractGoogleTagIds(googleTagManagerId);
                                        const detectedGoogleTagList = [
                                            detectedGoogleTags.gtmId,
                                            detectedGoogleTags.adsId,
                                            detectedGoogleTags.gtId
                                        ].filter(Boolean) as string[];
                                        const detectedAdsConversion = extractGoogleAdsConversionTarget(
                                            googleAdsConversionLabel,
                                            detectedGoogleTags.adsId
                                        );

                                        return (
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                <div>
                                                    <label className="block text-xs font-bold text-gray-400 uppercase mb-1">
                                                        Google Tag Manager / Google Ads (GTM / AW)
                                                    </label>
                                                    <Input
                                                        type="text"
                                                        value={googleTagManagerId}
                                                        onChange={(e) => setGoogleTagManagerId(e.target.value)}
                                                        placeholder="Ej: GTM-XXXXXXX (recomendado) o AW-XXXXXXXXX"
                                                    />
                                                    <p className="text-[11px] text-gray-500 mt-1">
                                                        Campo oficial para tu contenedor <code className="text-primary font-mono">GTM-XXXXXXX</code> (o etiqueta directa <code className="text-primary font-mono">AW-XXXXXXXXX</code>). Acepta el ID o el código <code className="text-gray-400 font-mono">&lt;script&gt;</code>.
                                                    </p>
                                                    {googleTagManagerId.trim() !== '' && (
                                                        <p className={`text-[11px] mt-1 font-mono ${detectedGoogleTagList.length > 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                                                            {detectedGoogleTagList.length > 0
                                                                ? `ID detectado: ${detectedGoogleTagList.join(', ')}`
                                                                : 'No se detectó un ID GTM-, AW- o GT- válido'}
                                                        </p>
                                                    )}
                                                </div>

                                                <div>
                                                    <label className="block text-xs font-bold text-gray-400 uppercase mb-1">
                                                        Google Analytics 4 Directo (Opcional — solo sin GTM)
                                                    </label>
                                                    <Input
                                                        type="text"
                                                        value={googleAnalyticsId}
                                                        onChange={(e) => setGoogleAnalyticsId(e.target.value)}
                                                        placeholder="Ej: G-XXXXXXXXXX (dejar vacío si GA4 corre en GTM)"
                                                    />
                                                    <p className="text-[11px] text-gray-500 mt-1">
                                                        Solo para ID directo <code className="text-primary font-mono">G-XXXXXXXXXX</code>. Si GA4 ya está dentro de tu contenedor GTM, déjalo vacío para evitar medición duplicada.
                                                    </p>
                                                    {googleAnalyticsId.trim() !== '' && (
                                                        <p className={`text-[11px] mt-1 font-mono ${detectedGa ? 'text-emerald-400' : 'text-amber-400'}`}>
                                                            {detectedGa
                                                                ? `ID detectado: ${detectedGa}`
                                                                : misplacedGtmInGa
                                                                    ? `Detectado ${misplacedGtmInGa}: muévelo al campo de Google Tag Manager y deja este campo vacío.`
                                                                    : 'No se detectó un ID directo GA4 válido (G-XXXXXXXXXX)'}
                                                        </p>
                                                    )}
                                                </div>

                                                <div>
                                                    <label className="block text-xs font-bold text-gray-400 uppercase mb-1">
                                                        Conversión Directa Google Ads (Opcional — solo sin GTM)
                                                    </label>
                                                    <Input
                                                        type="text"
                                                        value={googleAdsConversionLabel}
                                                        onChange={(e) => setGoogleAdsConversionLabel(e.target.value)}
                                                        placeholder="Ej: AW-XXXXXXXXX/AbCdEfGhIjKl (dejar vacío si usas GTM)"
                                                    />
                                                    <p className="text-[11px] text-gray-500 mt-1">
                                                        Si usas GTM, deja este campo vacío y activa la conversión en GTM con el evento <code className="text-emerald-400 font-mono">sign_up</code> y la variable <code className="text-emerald-400 font-mono">transaction_id</code>.
                                                    </p>
                                                    {googleAdsConversionLabel.trim() !== '' && (
                                                        <p className={`text-[11px] mt-1 font-mono ${detectedAdsConversion ? 'text-emerald-400' : 'text-amber-400'}`}>
                                                            {detectedAdsConversion
                                                                ? `Destino detectado: ${detectedAdsConversion}`
                                                                : 'Formato esperado: AW-XXXXXXXXX/EtiquetaDeConversion'}
                                                        </p>
                                                    )}
                                                </div>

                                                <div>
                                                    <label className="block text-xs font-bold text-gray-400 uppercase mb-1">
                                                        Píxel de Facebook / Meta (Opcional)
                                                    </label>
                                                    <Input
                                                        type="text"
                                                        value={facebookPixelId}
                                                        onChange={(e) => setFacebookPixelId(e.target.value)}
                                                        placeholder="Ej: 1234567890123456 o código <script> completo"
                                                    />
                                                    <p className="text-[11px] text-gray-500 mt-1">
                                                        Ingresa tu ID numérico del Píxel de Meta (<code className="text-primary font-mono">1234567890123456</code>) o el fragmento oficial.
                                                    </p>
                                                    {facebookPixelId.trim() !== '' && (
                                                        <p className={`text-[11px] mt-1 font-mono ${detectedFb ? 'text-emerald-400' : 'text-amber-400'}`}>
                                                            {detectedFb ? `ID detectado: ${detectedFb}` : 'No se detectó un Pixel ID numérico válido'}
                                                        </p>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })()}
                                </div>
                                {/* ////////// Fin de actualización Píxeles de Seguimiento ////////// */}

                                {globalSaveFeedback && (
                                    <div
                                        className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                                            globalSaveFeedback.type === 'success'
                                                ? 'border-emerald-700/70 bg-emerald-950/60 text-emerald-200'
                                                : 'border-red-700/70 bg-red-950/60 text-red-200'
                                        }`}
                                    >
                                        {globalSaveFeedback.message}
                                    </div>
                                )}

                                <button
                                    type="button"
                                    onClick={handleSaveGlobalSystemeIo}
                                    disabled={loadingGlobalSysteme}
                                    className="bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider transition flex items-center justify-center gap-2 w-full md:w-auto"
                                >
                                    {loadingGlobalSysteme ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                                    Guardar Configuración e Integraciones Globales
                                </button>
                            </div>
                            {/* ////////// Fin de actualización Systeme.io & Píxeles Global ////////// */}

                            <button 
                                onClick={handleSaveSettings}
                                disabled={loadingSettings}
                                className="bg-primary hover:bg-indigo-600 text-white px-6 py-3 rounded-xl font-bold transition flex items-center justify-center gap-2 w-full md:w-auto"
                            >
                                {loadingSettings ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
                                Guardar Cambios del Sistema
                            </button>
                        </div>
                    </div>

                    {/* Users Table */}
                    <div className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden shadow-lg">
                        <div className="p-4 border-b border-gray-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
                            <div>
                                <h2 className="text-xl font-bold text-white flex items-center gap-2">
                                    <Users className="w-5 h-5 text-blue-400" /> Usuarios Registrados
                                </h2>
                                <p className="text-xs text-gray-400 mt-1">
                                    Pendientes por etiquetar en Systeme.io: <span className="font-bold text-orange-400">{users.filter(u => !u.systemio_registrado).length}</span> de {users.length} usuarios
                                </p>
                            </div>

                            <button
                                onClick={handleSyncPendingUsers}
                                disabled={syncingUsers}
                                className="bg-orange-500 hover:bg-orange-600 text-white px-4 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider transition flex items-center justify-center gap-2"
                            >
                                {syncingUsers ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                                Sincronizar Pendientes a Systeme.io
                            </button>
                        </div>

                        {(() => {
                            const statusCounts = users.reduce(
                                (acc, u) => {
                                    const st = getUserRowStatus(u);
                                    acc[st] += 1;
                                    return acc;
                                },
                                { pro: 0, opaque_link: 0, normal: 0 }
                            );
                            const filterOptions: Array<{
                                id: 'all' | UserCommercialRowStatus;
                                label: string;
                                count: number;
                                dotClass?: string;
                                activeClass: string;
                                inactiveClass: string;
                            }> = [
                                {
                                    id: 'all',
                                    label: 'Todos',
                                    count: users.length,
                                    activeClass: 'bg-gray-700 text-white border-gray-500',
                                    inactiveClass: 'bg-gray-900/80 text-gray-300 border-gray-800 hover:border-gray-700'
                                },
                                {
                                    id: 'pro',
                                    label: 'Plan PRO',
                                    count: statusCounts.pro,
                                    dotClass: 'bg-emerald-400',
                                    activeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/70',
                                    inactiveClass: 'bg-emerald-500/[0.06] text-emerald-300/90 border-emerald-500/25 hover:bg-emerald-500/[0.12]'
                                },
                                {
                                    id: 'opaque_link',
                                    label: 'Enlace opaco',
                                    count: statusCounts.opaque_link,
                                    dotClass: 'bg-amber-400',
                                    activeClass: 'bg-amber-500/20 text-amber-200 border-amber-400/70',
                                    inactiveClass: 'bg-amber-500/[0.06] text-amber-300/90 border-amber-500/25 hover:bg-amber-500/[0.12]'
                                },
                                {
                                    id: 'normal',
                                    label: 'Normales',
                                    count: statusCounts.normal,
                                    dotClass: 'bg-gray-500',
                                    activeClass: 'bg-gray-700 text-gray-100 border-gray-500',
                                    inactiveClass: 'bg-gray-900/80 text-gray-400 border-gray-800 hover:border-gray-700'
                                }
                            ];
                            const filteredUsers = userRowStatusFilter === 'all'
                                ? users
                                : users.filter(u => getUserRowStatus(u) === userRowStatusFilter);

                            return (
                                <>
                                    <div className="px-4 py-3 border-b border-gray-800 bg-gray-950/50 flex flex-wrap items-center justify-between gap-3">
                                        <div className="flex flex-wrap items-center gap-2">
                                            {filterOptions.map(opt => {
                                                const isActive = userRowStatusFilter === opt.id;
                                                return (
                                                    <button
                                                        key={opt.id}
                                                        type="button"
                                                        onClick={() => setUserRowStatusFilter(opt.id)}
                                                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
                                                            isActive ? opt.activeClass : opt.inactiveClass
                                                        }`}
                                                    >
                                                        {opt.dotClass && (
                                                            <span className={`w-2 h-2 rounded-full ${opt.dotClass}`} />
                                                        )}
                                                        <span>{opt.label}</span>
                                                        <span className="font-mono text-[11px] opacity-80">({opt.count})</span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        <span className="text-[11px] text-gray-500">
                                            Prioridad visual: Plan PRO prevalece sobre enlace opaco
                                        </span>
                                    </div>

                                    <table className="w-full text-left">
                                        <thead className="bg-gray-800 text-gray-400 text-xs uppercase tracking-wider">
                                            <tr>
                                                <th className="p-4">Usuario</th>
                                                <th className="p-4">WhatsApp</th>
                                                <th className="p-4">Rol</th>
                                                <th className="p-4">Registro / Último Acceso</th>
                                                <th className="p-4">Plan Actual</th>
                                                <th className="p-4">Límites (Proy / Landings)</th>
                                                <th className="p-4 text-center">Systeme.io (`systemio_registrado`)</th>
                                                <th className="p-4 text-right">Acciones</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-800 text-sm">
                                            {filteredUsers.length === 0 ? (
                                                <tr>
                                                    <td colSpan={8} className="p-8 text-center text-gray-400 text-sm">
                                                        No hay usuarios en esta categoría.
                                                    </td>
                                                </tr>
                                            ) : filteredUsers.map(user => {
                                                const waDigits = (user.phone || '').replace(/\D/g, '');
                                                const rowStatus = getUserRowStatus(user);
                                                const rowHighlightClass =
                                                    rowStatus === 'pro'
                                                        ? 'bg-emerald-500/[0.12] hover:bg-emerald-500/[0.18] border-l-4 border-l-emerald-400'
                                                        : rowStatus === 'opaque_link'
                                                            ? 'bg-amber-500/[0.12] hover:bg-amber-500/[0.18] border-l-4 border-l-amber-400'
                                                            : 'hover:bg-gray-800/50 border-l-4 border-l-transparent';
                                                return (
                                                <tr key={user.id} className={`${rowHighlightClass} transition`}>
                                                    <td className="p-4">
                                                        <div className="font-bold text-white">{user.name}</div>
                                                        <div className={rowStatus === 'normal' ? 'text-gray-500' : 'text-gray-300/80'}>{user.email}</div>
                                                    </td>
                                                    <td className="p-4 whitespace-nowrap">
                                                        {waDigits ? (
                                                            <div className="flex items-center gap-2">
                                                                <span className="text-gray-200 font-mono text-xs">{user.phone}</span>
                                                                <a
                                                                    href={`https://wa.me/${waDigits}`}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/30 text-[11px] font-bold transition"
                                                                    title={`Abrir WhatsApp con ${user.name}`}
                                                                >
                                                                    <MessageCircle className="w-3.5 h-3.5" />
                                                                    <span>Chat</span>
                                                                </a>
                                                            </div>
                                                        ) : (
                                                            <span className="text-xs text-gray-500 italic">Sin registrar</span>
                                                        )}
                                                    </td>
                                                    <td className="p-4">
                                                        <span className={`px-2 py-1 rounded text-xs font-bold ${user.role === 'admin' ? 'bg-red-900/30 text-red-400 border border-red-900' : 'bg-blue-900/30 text-blue-400 border border-blue-900'}`}>
                                                            {user.role?.toUpperCase()}
                                                        </span>
                                                    </td>
                                                    <td className="p-4 text-xs whitespace-nowrap">
                                                        <div className="text-gray-300 font-medium flex items-center gap-1.5" title="Fecha de Registro">
                                                            <Calendar className="w-3.5 h-3.5 text-gray-400" />
                                                            <span>{formatUserDate(user.createdAt || user.created_at) || 'N/A'}</span>
                                                        </div>
                                                        <div className="text-gray-400 text-[11px] flex items-center gap-1.5 mt-1" title="Último Acceso">
                                                            <Clock className="w-3 h-3 text-emerald-400" />
                                                            <span>{formatUserDate(user.lastLoginAt || user.last_login_at, true) || <span className="text-gray-500 font-normal">Nunca</span>}</span>
                                                        </div>
                                                    </td>
                                                    <td className="p-4">
                                                        <span className={`capitalize ${rowStatus === 'pro' ? 'text-emerald-300 font-semibold' : 'text-gray-300'}`}>
                                                            {user.planLimits?.planName || 'N/A'}
                                                        </span>
                                                    </td>
                                                    <td className="p-4 text-gray-300/90">
                                                        {user.planLimits?.maxProjects} / {user.planLimits?.maxLandings}
                                                    </td>
                                        <td className="p-4 text-center">
                                            {user.systemio_registrado ? (
                                                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-950/60 text-emerald-400 border border-emerald-800/50 inline-flex items-center gap-1.5">
                                                    <CheckCircle className="w-3.5 h-3.5 text-emerald-400" /> Registrado
                                                </span>
                                            ) : (
                                                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-gray-800/80 text-orange-400 border border-orange-900/40 inline-flex items-center gap-1.5">
                                                    <Clock className="w-3.5 h-3.5 text-orange-400" /> Pendiente
                                                </span>
                                            )}
                                        </td>
                                        <td className="p-4 text-right flex justify-end gap-2">
                                            {!user.systemio_registrado && (
                                                <button 
                                                    onClick={() => handleSyncSingleUser(user.id)}
                                                    disabled={syncingUserSingleId === user.id}
                                                    className="p-2 hover:bg-emerald-900/30 text-emerald-400 rounded transition" title="Asignar Etiqueta en Systeme.io"
                                                >
                                                    {syncingUserSingleId === user.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                                                </button>
                                            )}
                                            <button 
                                                onClick={() => setViewingUser(user)}
                                                className="p-2 hover:bg-purple-900/30 text-purple-400 rounded transition" title="Ver Contenido Generado"
                                            >
                                                <Eye className="w-4 h-4" />
                                            </button>
                                            <button 
                                                onClick={() => handleEditClick(user)}
                                                className="p-2 hover:bg-blue-900/30 text-blue-400 rounded transition" title="Editar Usuario"
                                            >
                                                <Edit className="w-4 h-4" />
                                            </button>
                                            <button 
                                                onClick={() => setShowDeleteConfirm(user.id)}
                                                className="p-2 hover:bg-red-900/30 text-red-400 rounded transition" title="Eliminar Usuario"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </td>
                                    </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                                </>
                            );
                        })()}
                    </div>
                </>
            ) : (
                /* VISTA: TICKETS DE SOPORTE */
                <div className="space-y-6 animate-in slide-in-from-right-4 duration-500">
                    <div className="bg-[#111] border border-white/5 rounded-[2.5rem] overflow-hidden shadow-2xl">
                        <div className="p-8 border-b border-white/5 flex justify-between items-center bg-black/20">
                            <div>
                                <h2 className="text-xl font-black text-white uppercase tracking-tight">Solicitudes de Eliminación Manual</h2>
                                <p className="text-xs text-gray-500 font-bold mt-1 uppercase tracking-widest">Gestiona los tickets de soporte enviados por los usuarios</p>
                            </div>
                            <button 
                                onClick={loadData}
                                className="p-3 bg-white/5 border border-white/10 rounded-xl hover:bg-white/10 transition-all text-[#FF5A1F]"
                            >
                                {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <RefreshCw className="w-5 h-5" />}
                            </button>
                        </div>
                        
                        <div className="overflow-x-auto">
                            <table className="w-full text-left">
                                <thead className="bg-black text-gray-500 text-[10px] font-black uppercase tracking-[0.2em]">
                                    <tr>
                                        <th className="p-6">Usuario</th>
                                        <th className="p-6">Activo a Eliminar</th>
                                        <th className="p-6">Motivo de Solicitud</th>
                                        <th className="p-6">Fecha</th>
                                        <th className="p-6 text-center">Estado</th>
                                        <th className="p-6 text-right">Acciones</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5">
                                    {tickets.length > 0 ? tickets.map((ticket) => (
                                        <tr key={ticket.id} className="hover:bg-white/[0.02] transition-colors group">
                                            <td className="p-6">
                                                <p className="text-white font-bold">{ticket.userName}</p>
                                                <p className="text-xs text-gray-500 font-medium">{ticket.userEmail}</p>
                                            </td>
                                            <td className="p-6 text-orange-400 font-bold">
                                                {ticket.itemName}
                                            </td>
                                            <td className="p-6">
                                                <p className="text-gray-400 text-sm leading-relaxed max-w-xs italic">"{ticket.reason}"</p>
                                            </td>
                                            <td className="p-6">
                                                <div className="flex items-center gap-2 text-gray-500 text-xs font-medium">
                                                    <Clock className="w-3.5 h-3.5" />
                                                    {new Date(ticket.createdAt).toLocaleString()}
                                                </div>
                                            </td>
                                            <td className="p-6 text-center">
                                                <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase border ${ticket.status === 'pending' ? 'bg-yellow-900/20 text-yellow-500 border-yellow-900/30' : 'bg-emerald-900/20 text-emerald-400 border-emerald-900/30'}`}>
                                                    {ticket.status === 'pending' ? 'Pendiente' : 'Resuelto'}
                                                </span>
                                            </td>
                                            <td className="p-6 text-right">
                                                <div className="flex justify-end gap-2">
                                                    <button className="p-2 bg-[#FF5A1F]/10 hover:bg-[#FF5A1F] text-[#FF5A1F] hover:text-white rounded-lg transition-all" title="Resolver Ticket">
                                                        <CheckCircle className="w-4 h-4" />
                                                    </button>
                                                    <button className="p-2 bg-red-900/10 hover:bg-red-900 text-red-500 hover:text-white rounded-lg transition-all" title="Eliminar Permanente">
                                                        <Trash2 className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    )) : (
                                        <tr>
                                            <td colSpan={6} className="p-20 text-center text-gray-600 font-medium italic">
                                                No hay solicitudes de eliminación pendientes.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {/* ////////// Actualización: Integración de Suspense para UserContentModal Lazy - 05/06/2025 21:30 ////////// */}
            <React.Suspense fallback={null}>
                {viewingUser && (
                    <UserContentModal 
                        user={viewingUser} 
                        onClose={() => setViewingUser(null)} 
                        onUserUpdated={loadData}
                    />
                )}
            </React.Suspense>
            {/* ////////// Fin de actualización - 05/06/2025 21:30 ////////// */}

            {/* Edit User Modal */}
            {editingUser && tempPlanLimits && (
                <div 
                    onClick={closeEditModal}
                    className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
                >
                    <div 
                        onClick={(e) => e.stopPropagation()}
                        className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
                    >
                        <div className="p-6 border-b border-gray-800 flex justify-between items-center bg-gray-850 shrink-0">
                            <h3 className="text-xl font-bold text-white flex items-center gap-2">
                                <Edit className="w-5 h-5 text-blue-400" /> Editar Usuario: {editingUser.name}
                            </h3>
                            <button onClick={closeEditModal} className="text-gray-500 hover:text-white"><X className="w-6 h-6" /></button>
                        </div>

                        {/* Navigation Tabs */}
                        <div className="flex overflow-x-auto border-b border-gray-800 bg-gray-900 shrink-0">
                            <button onClick={() => handleTabChange('profile')} className={`flex-1 min-w-[70px] py-3 px-2 text-xs sm:text-sm font-bold border-b-2 transition ${activeTab === 'profile' ? 'border-primary text-white' : 'border-transparent text-gray-500'}`}>Perfil</button>
                            <button onClick={() => handleTabChange('plan')} className={`flex-1 min-w-[60px] py-3 px-2 text-xs sm:text-sm font-bold border-b-2 transition ${activeTab === 'plan' ? 'border-primary text-white' : 'border-transparent text-gray-500'}`}>Plan</button>
                            <button onClick={() => handleTabChange('usage')} className={`flex-1 min-w-[78px] py-3 px-2 text-xs sm:text-sm font-bold border-b-2 transition ${activeTab === 'usage' ? 'border-primary text-white' : 'border-transparent text-gray-500'}`}>Consumo</button>
                            <button onClick={() => handleTabChange('payments')} className={`flex-1 min-w-[68px] py-3 px-2 text-xs sm:text-sm font-bold border-b-2 transition ${activeTab === 'payments' ? 'border-primary text-white' : 'border-transparent text-gray-500'}`}>Pagos</button>
                            <button onClick={() => handleTabChange('attribution')} className={`flex-1 min-w-[86px] py-3 px-2 text-xs sm:text-sm font-bold border-b-2 transition ${activeTab === 'attribution' ? 'border-primary text-white' : 'border-transparent text-gray-500'}`}>Atribución</button>
                            <button onClick={() => handleTabChange('commercial')} className={`flex-1 min-w-[126px] py-3 px-2 text-xs sm:text-sm font-bold border-b-2 transition whitespace-nowrap ${activeTab === 'commercial' ? 'border-primary text-white' : 'border-transparent text-gray-500'}`}>Actividad comercial</button>
                            <button onClick={() => handleTabChange('tracking')} className={`flex-1 min-w-[138px] py-3 px-2 text-xs sm:text-sm font-bold border-b-2 transition whitespace-nowrap ${activeTab === 'tracking' ? 'border-primary text-white' : 'border-transparent text-gray-500'}`}>Seguimiento comercial</button>
                        </div>
                        
                        <div className="p-6 space-y-6 overflow-y-auto flex-1 min-h-0">
                            
                            {/* TAB: PROFILE */}
                            {activeTab === 'profile' && (
                                <div className="space-y-6 animate-in fade-in slide-in-from-left-4 duration-500">
                                    <div className="space-y-4 pb-6 border-b border-gray-800">
                                        <h4 className="text-sm font-bold text-white flex items-center gap-2 mb-2">
                                            <span className="text-primary font-bold">#</span> Datos Personales
                                        </h4>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div>
                                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Nombre</label>
                                                <input 
                                                    type="text" 
                                                    value={editingUser.name} 
                                                    onChange={(e) => setEditingUser({...editingUser, name: e.target.value})}
                                                    className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-white"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Email</label>
                                                <input 
                                                    type="email" 
                                                    value={editingUser.email} 
                                                    onChange={(e) => setEditingUser({...editingUser, email: e.target.value})}
                                                    className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-white"
                                                />
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div>
                                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">WhatsApp / Teléfono</label>
                                                <input 
                                                    type="tel" 
                                                    value={editingUser.phone || ''} 
                                                    onChange={(e) => setEditingUser({...editingUser, phone: e.target.value})}
                                                    placeholder="+573001234567"
                                                    className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-white font-mono text-sm"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Fecha Nacimiento</label>
                                                <input 
                                                    type="date" 
                                                    value={editingUser.birthDate ? new Date(editingUser.birthDate).toISOString().split('T')[0] : ''}
                                                    onChange={(e) => setEditingUser({...editingUser, birthDate: e.target.value})}
                                                    className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-white"
                                                    style={{ colorScheme: 'dark' }} 
                                                />
                                            </div>
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Avatar URL</label>
                                            <input 
                                                type="text" 
                                                value={editingUser.avatarUrl || ''} 
                                                onChange={(e) => setEditingUser({...editingUser, avatarUrl: e.target.value})}
                                                placeholder="https://..."
                                                className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-white"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Nueva Contraseña (Dejar vacío para mantener la actual)</label>
                                            <input 
                                                type="password" 
                                                autoComplete="new-password"
                                                value={newPassword} 
                                                onChange={(e) => setNewPassword(e.target.value)}
                                                placeholder="Ingresa una nueva contraseña para este usuario"
                                                className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-white"
                                            />
                                        </div>
                                    </div>

                                    {/* System Settings Section */}
                                    <div className="space-y-4">
                                        <h4 className="text-sm font-bold text-white flex items-center gap-2 mb-2">
                                            <Shield className="w-4 h-4 text-red-400" /> Configuración de Sistema
                                        </h4>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div>
                                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Rol</label>
                                                <select 
                                                    value={editingUser.role} 
                                                    onChange={(e) => setEditingUser({...editingUser, role: e.target.value as any})}
                                                    className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-white"
                                                >
                                                    <option value="user">Usuario Normal</option>
                                                    <option value="admin">Administrador</option>
                                                </select>
                                            </div>
                                            <div>
                                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Redirección Personalizada</label>
                                                <input 
                                                    type="text" 
                                                    value={editingUser.customRedirectUrl || ''} 
                                                    onChange={(e) => setEditingUser({...editingUser, customRedirectUrl: e.target.value})}
                                                    placeholder="URL prioritaria al login"
                                                    className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-blue-300 placeholder-gray-600"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Límite Individual Ganchos (Prioritario)</label>
                                                <input 
                                                    type="number" 
                                                    value={editingUser.maxHooks || ''} 
                                                    onChange={(e) => setEditingUser({...editingUser, maxHooks: parseInt(e.target.value) || undefined})}
                                                    placeholder="Ej: 50"
                                                    className="w-full bg-black border border-gray-700 rounded px-3 py-2 text-orange-400 placeholder-gray-600"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* TAB: PLAN */}
                            {activeTab === 'plan' && (
                                <div className="space-y-6 animate-in slide-in-from-right-4 duration-500">
                                    <div className="flex justify-between items-center mb-2">
                                        <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                            <Zap className="w-4 h-4 text-green-400" /> Configuración de Límites y Características
                                        </h4>
                                    </div>

                                    {/* Dynamic Plan Templates */}
                                    <div>
                                        <div className="flex items-center justify-between mb-2">
                                            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider">Plan Base / Plantilla</label>
                                            {plans.some(p => matchPlanSlugs(tempPlanLimits.planName, p.slug)) && (
                                                <button 
                                                    type="button"
                                                    onClick={() => {
                                                        const currentPlan = plans.find(p => matchPlanSlugs(tempPlanLimits.planName, p.slug));
                                                        if (currentPlan) resetToFactoryTemplate(currentPlan);
                                                    }}
                                                    className="text-xs text-orange-400 hover:text-orange-300 flex items-center gap-1.5 transition font-medium hover:underline cursor-pointer"
                                                    title="Restablecer los límites a los valores por defecto oficiales de este plan"
                                                >
                                                    <RotateCcw className="w-3.5 h-3.5" />
                                                    Restablecer a valores de fábrica
                                                </button>
                                            )}
                                        </div>
                                        <div className="flex flex-wrap gap-2">
                                            {plans.map(plan => {
                                                const isActive = matchPlanSlugs(tempPlanLimits.planName, plan.slug);
                                                return (
                                                    <button 
                                                        key={plan.id}
                                                        type="button"
                                                        onClick={() => applyTemplate(plan)} 
                                                        className={`px-3 py-1.5 border rounded text-xs transition font-bold ${
                                                            isActive 
                                                                ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20' 
                                                                : 'bg-gray-800 text-gray-300 border-gray-600 hover:border-gray-500'
                                                        }`}
                                                    >
                                                        {plan.name}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 gap-6 bg-black/40 p-5 rounded-2xl border border-gray-800">
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Máx Proyectos</label>
                                            <input 
                                                type="number" 
                                                value={tempPlanLimits.maxProjects}
                                                onChange={(e) => setTempPlanLimits({...tempPlanLimits, maxProjects: parseInt(e.target.value) || 0})}
                                                className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white text-sm outline-none focus:border-primary transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Máx Landing Pages</label>
                                            <input 
                                                type="number" 
                                                value={tempPlanLimits.maxLandings}
                                                onChange={(e) => setTempPlanLimits({...tempPlanLimits, maxLandings: parseInt(e.target.value) || 0})}
                                                className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white text-sm outline-none focus:border-primary transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Máx Dominios</label>
                                            <input 
                                                type="number" 
                                                value={tempPlanLimits.maxDomains || 0}
                                                onChange={(e) => setTempPlanLimits({...tempPlanLimits, maxDomains: parseInt(e.target.value) || 0})}
                                                className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white text-sm outline-none focus:border-primary transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Máx Artículos SEO</label>
                                            <input 
                                                type="number" 
                                                value={tempPlanLimits.maxArticles || 0}
                                                onChange={(e) => setTempPlanLimits({...tempPlanLimits, maxArticles: parseInt(e.target.value) || 0})}
                                                className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white text-sm outline-none focus:border-primary transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Secuencias Email Conversión</label>
                                            <input 
                                                type="number" 
                                                value={tempPlanLimits.maxEmailSequences !== undefined ? tempPlanLimits.maxEmailSequences : 0}
                                                onChange={(e) => setTempPlanLimits({...tempPlanLimits, maxEmailSequences: parseInt(e.target.value) || 0})}
                                                className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white text-sm outline-none focus:border-primary transition"
                                                placeholder="Ej: 1"
                                            />
                                            <p className="text-[10px] text-gray-500 mt-1">Secuencias de venta directa / prospección</p>
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Secuencias Email Nutrición</label>
                                            <input 
                                                type="number" 
                                                value={tempPlanLimits.maxEmailSequencesNurturing !== undefined ? tempPlanLimits.maxEmailSequencesNurturing : 0}
                                                onChange={(e) => setTempPlanLimits({...tempPlanLimits, maxEmailSequencesNurturing: parseInt(e.target.value) || 0})}
                                                className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white text-sm outline-none focus:border-primary transition"
                                                placeholder="Ej: 15"
                                            />
                                            <p className="text-[10px] text-gray-500 mt-1">Secuencias de calentamiento / relación de valor</p>
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Máx Lanzamientos WhatsApp</label>
                                            <input 
                                                type="number" 
                                                value={tempPlanLimits.maxWhatsAppLaunches || 0}
                                                onChange={(e) => setTempPlanLimits({...tempPlanLimits, maxWhatsAppLaunches: parseInt(e.target.value) || 0})}
                                                className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white text-sm outline-none focus:border-primary transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Máx Ganchos IA</label>
                                            <input 
                                                type="number" 
                                                value={tempPlanLimits.maxHooks || 0}
                                                onChange={(e) => setTempPlanLimits({...tempPlanLimits, maxHooks: parseInt(e.target.value) || 0})}
                                                className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white text-sm outline-none focus:border-primary transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1.5">Máx Carruseles Magnéticos</label>
                                            <input 
                                                type="number" 
                                                value={tempPlanLimits.maxCarousels !== undefined ? tempPlanLimits.maxCarousels : 0}
                                                onChange={(e) => setTempPlanLimits({...tempPlanLimits, maxCarousels: parseInt(e.target.value) || 0})}
                                                className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white text-sm outline-none focus:border-primary transition"
                                                placeholder="Ej: 50"
                                            />
                                            <p className="text-[10px] text-gray-500 mt-1">Bolsa global de carruseles de marca compartida</p>
                                        </div>
                                    </div>

                                    {/* Features Toggles */}
                                    <div>
                                        <label className="block text-xs font-bold text-gray-500 uppercase mb-4 tracking-widest">Funcionalidades (Feature Flags)</label>
                                        <div className="grid grid-cols-2 gap-4">
                                            {Object.entries(tempPlanLimits.features).map(([key, value]) => (
                                                <label key={key} className={`flex items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer group ${value ? 'bg-green-900/10 border-green-500/30' : 'bg-black border-gray-800 hover:border-gray-700'}`}>
                                                    <div className={`w-10 h-5 rounded-full relative transition-colors ${value ? 'bg-green-600' : 'bg-gray-700'}`}>
                                                        <input 
                                                            type="checkbox" 
                                                            className="hidden"
                                                            checked={value}
                                                            onChange={(e) => setTempPlanLimits({
                                                                ...tempPlanLimits, 
                                                                features: { ...tempPlanLimits.features, [key]: e.target.checked }
                                                            })}
                                                        />
                                                        <div className={`w-3 h-3 bg-white rounded-full absolute top-1 transition-transform shadow-md ${value ? 'left-6' : 'left-1'}`}></div>
                                                    </div>
                                                    <span className={`text-sm font-medium transition-colors ${value ? 'text-green-300' : 'text-gray-400 group-hover:text-gray-200'}`}>
                                                        {getFeatureLabel(key)}
                                                    </span>
                                                </label>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* TAB: USAGE STATS (LAZY LOADED) */}
                            {activeTab === 'usage' && (
                                <div className="space-y-6 animate-in slide-in-from-right-4 duration-500">
                                    <h4 className="text-sm font-bold text-white flex items-center gap-2 mb-4">
                                        <RefreshCw className="w-4 h-4 text-orange-400" /> Consumo Mensual Actual
                                    </h4>
                                    
                                    {loadingStats ? (
                                        <div className="flex justify-center py-10"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
                                    ) : userStats ? (
                                        <div className="space-y-6 bg-gray-900/50 p-6 rounded-xl border border-gray-800">
                                            <UsageBar 
                                                label="Proyectos Generados" 
                                                current={userStats.projects} 
                                                max={tempPlanLimits.maxProjects} 
                                            />
                                            <UsageBar 
                                                label="Páginas Creadas" 
                                                current={userStats.landings} 
                                                max={tempPlanLimits.maxLandings} 
                                            />
                                            <UsageBar 
                                                label="Artículos Escritos" 
                                                current={userStats.articles} 
                                                max={tempPlanLimits.maxArticles || 2} 
                                            />
                                            <UsageBar 
                                                label="Ganchos Creados" 
                                                current={userStats.hooks} 
                                                max={tempPlanLimits.maxHooks} 
                                            />
                                            
                                            <div className="pt-4 border-t border-gray-700 flex justify-end">
                                                <button 
                                                    onClick={() => handleTabChange('usage')}
                                                    className="text-xs text-blue-400 hover:text-white flex items-center gap-1"
                                                >
                                                    <RefreshCw className="w-3 h-3" /> Actualizar Datos
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="text-center py-10 text-gray-500">No se pudieron cargar los datos.</div>
                                    )}
                                </div>
                            )}

                            {/* TAB: PAYMENTS HISTORY (NEW) */}
                            {activeTab === 'payments' && (
                                <div className="space-y-6 animate-in slide-in-from-right-4 duration-500">
                                    <h4 className="text-sm font-bold text-white flex items-center gap-2 mb-4">
                                        <CreditCard className="w-4 h-4 text-green-400" /> Historial de Transacciones
                                    </h4>
                                    
                                    {loadingPayments ? (
                                        <div className="flex justify-center py-10"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
                                    ) : paymentHistory.length > 0 ? (
                                        <div className="space-y-3">
                                            {paymentHistory.map((payment) => (
                                                <div key={payment.id} className="bg-gray-900 border border-gray-800 rounded-xl p-4 flex items-center justify-between">
                                                    <div>
                                                        <div className="flex items-center gap-2 mb-1">
                                                            <span className={`text-sm font-bold ${payment.status === 'succeeded' ? 'text-emerald-400' : 'text-red-400'}`}>
                                                                {payment.status === 'succeeded' ? 'Pago Exitoso' : 'Pago Fallido'}
                                                            </span>
                                                            <span className="text-xs text-gray-500">• {new Date(payment.created_at).toLocaleString()}</span>
                                                        </div>
                                                        <div className="text-xs text-gray-400 font-mono flex items-center gap-2">
                                                            ID: {payment.stripe_id}
                                                            <a href={`https://dashboard.stripe.com/payments/${payment.stripe_id}`} target="_blank" rel="noreferrer" className="text-blue-500 hover:text-blue-400" title="Ver en Stripe">
                                                                <ExternalLink className="w-3 h-3" />
                                                            </a>
                                                        </div>
                                                    </div>
                                                    <div className="text-right">
                                                        <span className={`text-lg font-bold ${payment.status === 'succeeded' ? 'text-white' : 'text-red-500 line-through'}`}>
                                                            {payment.amount} {payment.currency?.toUpperCase()}
                                                        </span>
                                                        {payment.payment_method && (
                                                            <p className="text-[10px] text-gray-500 uppercase">{payment.payment_method}</p>
                                                        )}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="text-center py-10 bg-gray-900/50 rounded-xl border border-gray-800 border-dashed">
                                            <p className="text-gray-500 text-sm">No hay registros de pagos para este usuario.</p>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* TAB: ATTRIBUTION (READ-ONLY) */}
                            {activeTab === 'attribution' && (
                                <div className="space-y-4 animate-in slide-in-from-right-4 duration-500">
                                    <UserAttributionCard
                                        attribution={userAttribution}
                                        diagnostic={attributionDiagnostic}
                                        loading={loadingAttribution}
                                        error={attributionError}
                                    />
                                </div>
                            )}

                            {/* TAB: COMMERCIAL ACTIVITY (READ-ONLY - PHASE 1B) */}
                            {activeTab === 'commercial' && (
                                <div className="space-y-4 animate-in slide-in-from-right-4 duration-500">
                                    <UserCommercialActivityCard
                                        activity={userCommercialActivity}
                                        loading={loadingCommercial}
                                        error={commercialError}
                                        onRefresh={editingUser ? () => loadCommercialActivity(editingUser.id) : undefined}
                                    />
                                </div>
                            )}

                            {/* TAB: COMMERCIAL TRACKING (PHASE 2: WHATSAPP & DREAMHOST) */}
                            {activeTab === 'tracking' && editingUser && (
                                <div className="space-y-4 animate-in slide-in-from-right-4 duration-500">
                                    <UserCommercialTrackingPanel
                                        userId={editingUser.id}
                                        tracking={userCommercialTracking}
                                        loading={loadingTracking}
                                        error={trackingError}
                                        onRefresh={() => loadCommercialTracking(editingUser.id)}
                                        onTrackingUpdated={(next) => {
                                            setUserCommercialTracking(next);
                                            const hasOpaque = Boolean(
                                                next?.profile?.referralCode ||
                                                (next?.profile?.previousReferralCodes && next.profile.previousReferralCodes.length > 0)
                                            );
                                            const isProFromTracking = next?.proContext?.isActivePro;
                                            setUsers(prev => prev.map(u => {
                                                if (u.id !== editingUser.id) return u;
                                                const hasPro = isProFromTracking !== undefined
                                                    ? Boolean(isProFromTracking)
                                                    : (u.hasProPlan !== undefined
                                                        ? Boolean(u.hasProPlan)
                                                        : normalizePlanSlugHelper(u.planSlug || u.planLimits?.planName) === 'pro');
                                                return {
                                                    ...u,
                                                    hasProPlan: hasPro,
                                                    hasOpaqueDreamhostLink: hasOpaque,
                                                    commercialRowStatus: hasPro ? 'pro' : hasOpaque ? 'opaque_link' : 'normal'
                                                };
                                            }));
                                        }}
                                    />
                                </div>
                            )}
                        </div>

                        <div className="p-6 bg-gray-800 border-t border-gray-700 flex justify-end gap-3 shrink-0">
                            <button onClick={closeEditModal} className="px-4 py-2 text-gray-400 hover:text-white transition">Cancelar</button>
                            <button onClick={handleSaveUser} className="px-6 py-2 bg-primary hover:bg-indigo-600 text-white rounded-lg font-bold flex items-center gap-2 transition">
                                <Save className="w-4 h-4" /> Guardar Cambios
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Delete Confirmation */}
            {showDeleteConfirm && (
                <div 
                    onClick={() => setShowDeleteConfirm(null)}
                    className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
                >
                    <div 
                        onClick={(e) => e.stopPropagation()}
                        className="bg-gray-900 border border-red-900/50 p-6 rounded-xl max-w-sm w-full text-center"
                    >
                        <AlertTriangle className="w-12 h-12 text-red-500 mx-auto mb-4" />
                        <h3 className="text-xl font-bold text-white mb-2">¿Eliminar Usuario?</h3>
                        <p className="text-gray-400 text-sm mb-6">Esta acción borrará permanentemente al usuario y todos sus datos.</p>
                        <div className="flex justify-center gap-3">
                            <button onClick={() => setShowDeleteConfirm(null)} className="px-4 py-2 border border-gray-700 rounded text-gray-300">Cancelar</button>
                            <button onClick={() => handleDeleteUser(showDeleteConfirm!)} className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded font-bold">Sí, Eliminar</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
