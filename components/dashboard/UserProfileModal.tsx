
import React, { useState, useEffect } from 'react';
import { User, UserUsageStats } from '../../types';
import { api } from '../../services/api';
////////// Adición de iconos para el nuevo panel multitab - 27/05/2025 13:00 //////////
import { 
    X, Save, Upload, User as UserIcon, Mail, Calendar, 
    ShieldCheck, Crown, Clock, Loader2, Sparkles, 
    CreditCard, BarChart, RefreshCw, ExternalLink, Zap, Info,
    ChevronDown, ChevronUp, Briefcase, FileText, BookOpen, Smartphone
} from 'lucide-react';
import { UpgradeModal } from './UpgradeModal';

interface UserProfileModalProps {
    user: User;
    onClose: () => void;
    onUpdateUser: (user: User) => void;
    initialTab?: 'profile' | 'plan' | 'usage' | 'payments';
}

const UserProfileModal: React.FC<UserProfileModalProps> = ({ user, onClose, onUpdateUser, initialTab = 'plan' }) => {
    ////////// Estado de pestañas y edición - 27/05/2025 13:00 //////////
    const [activeTab, setActiveTab] = useState<'profile' | 'plan' | 'usage' | 'payments'>(initialTab);

    useEffect(() => {
        if (initialTab) {
            setActiveTab(initialTab);
        }
    }, [initialTab]);
    const [isEditing, setIsEditing] = useState(false);
    const [loading, setLoading] = useState(false);
    const [showUpgrade, setShowUpgrade] = useState(false);
    
    // Form State
    const [name, setName] = useState(user.name);
    const [email, setEmail] = useState(user.email);
    const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl || '');
    const [birthDate, setBirthDate] = useState(user.birthDate ? new Date(user.birthDate).toISOString().split('T')[0] : '');

    // Lazy Data States
    const [usageStats, setUsageStats] = useState<UserUsageStats | null>(null);
    const [loadingStats, setLoadingStats] = useState(false);
    const [payments, setPayments] = useState<any[]>([]);
    const [loadingPayments, setLoadingPayments] = useState(false);
    const [expandedPaymentId, setExpandedPaymentId] = useState<any | null>(null);

    // Resource Data for Accordion
    const [resources, setResources] = useState<{
        projects: any[],
        pages: any[],
        articles: any[],
        hooks: any[],
        emails: any[],
        whatsapp: any[]
    }>({
        projects: [],
        pages: [],
        articles: [],
        hooks: [],
        emails: [],
        whatsapp: []
    });
    const [loadingResources, setLoadingResources] = useState(false);
    const [expandedResource, setExpandedResource] = useState<string | null>(null);

    ////////// Fin de actualización - 27/05/2025 13:00 /////////

    const formatPlanName = (name?: string) => {
        if (!name) return 'Gratuito';
        const lower = name.toLowerCase();
        if (lower === 'starter' || lower === 'free' || lower === 'gratuito' || lower === 'gratis') return 'Gratuito';
        if (lower === 'pro_mensual') return 'Pro_llimitado (Mensual)';
        if (lower === 'pro_anual') return 'Pro_llimitado (Anual)';
        if (lower === 'pro') return 'Pro_llimitado';
        if (lower === 'max') return 'Pro_llimitado';
        return name;
    };

    const isFreePlan = user.role !== 'admin' && ['starter', 'gratuito', 'free', 'gratis', 'basico', 'básico', 'plan free', 'plan starter'].includes(
        String(user.planLimits?.planName || 'starter').toLowerCase().trim()
    );

    const memberDays = user.createdAt 
        ? Math.floor((new Date().getTime() - new Date(user.createdAt).getTime()) / (1000 * 3600 * 24))
        : 0;

    const loadBillingHistory = async () => {
        setLoadingPayments(true);
        try {
            const history = await api.getMyBillingHistory();
            setPayments(Array.isArray(history) ? history : []);
        } catch (e) {
            console.error("Error cargando historial de transacciones", e);
        } finally {
            setLoadingPayments(false);
        }
    };

    const loadUsageData = async () => {
        setLoadingStats(true);
        setLoadingResources(true);
        try {
            const [summary, projectsRes, pagesRes, articlesRes, emailsRes, whatsappRes, hooksRes] = await Promise.all([
                api.getAnalyticsSummary().catch(() => null),
                api.getUserResources('projects').catch(() => []),
                api.getUserResources('pages').catch(() => []),
                api.getUserResources('articles').catch(() => []),
                api.getUserResources('emails').catch(() => []),
                api.getUserResources('whatsapp').catch(() => []),
                api.getUserResources('hooks').catch(() => [])
            ]);

            const toList = (res: any) => Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
            const projects = toList(projectsRes);
            const pages = toList(pagesRes);
            const articles = toList(articlesRes);
            const emails = toList(emailsRes);
            const whatsapp = toList(whatsappRes);
            const hooks = toList(hooksRes);

            setResources({
                projects,
                pages,
                articles,
                hooks,
                emails,
                whatsapp
            });

            setUsageStats({
                projects: typeof summary?.totalProjects === 'number' ? summary.totalProjects : projects.length,
                landings: typeof summary?.totalPages === 'number' ? summary.totalPages : pages.length,
                articles: typeof summary?.totalArticles === 'number' ? summary.totalArticles : articles.length,
                hooks: typeof summary?.totalHooks === 'number' ? summary.totalHooks : hooks.length
            });
        } catch (e) {
            console.error("Error cargando datos de uso", e);
        } finally {
            setLoadingStats(false);
            setLoadingResources(false);
        }
    };

    useEffect(() => {
        if (activeTab === 'payments') {
            loadBillingHistory();
        } else if (activeTab === 'usage') {
            loadUsageData();
        }
    }, [activeTab]);

    ////////// Lógica de carga de datos bajo demanda según pestaña - 27/05/2025 13:10 //////////
    const handleTabChange = (tab: 'profile' | 'plan' | 'usage' | 'payments') => {
        if (tab === activeTab) {
            if (tab === 'usage') loadUsageData();
            if (tab === 'payments') loadBillingHistory();
            return;
        }
        setActiveTab(tab);
    };
    ////////// Fin de actualización - 27/05/2025 13:10 /////////

    const handleSave = async () => {
        if (!name || !email) return alert("Nombre y Email son obligatorios.");
        setLoading(true);
        try {
            const updatedUser = await api.updateProfile({
                name,
                email,
                avatarUrl,
                birthDate
            });
            onUpdateUser(updatedUser);
            setIsEditing(false);
        } catch (error) {
            alert("Error al actualizar perfil. Intenta de nuevo.");
        } finally {
            setLoading(false);
        }
    };

    ////////// Componente interno de Barra de Consumo - 27/05/2025 13:15 //////////
    const UsageBar = ({ label, current, max }: { label: string, current: number, max: number }) => {
        const percent = max > 0 ? Math.min(100, (current / max) * 100) : 0;
        let color = 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.3)]';
        if (percent > 60) color = 'bg-yellow-500 shadow-[0_0_10px_rgba(234,179,8,0.3)]';
        if (percent >= 90) color = 'bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.3)]';

        return (
            <div className="mb-6 animate-in slide-in-from-left-4 duration-500">
                <div className="flex justify-between text-xs font-black uppercase tracking-widest text-gray-500 mb-2">
                    <span>{label}</span>
                    <span className="text-white font-mono">{current} / {max}</span>
                </div>
                <div className="w-full h-3 bg-black border border-white/5 rounded-full overflow-hidden p-0.5 shadow-inner">
                    <div className={`h-full ${color} rounded-full transition-all duration-1000 ease-out`} style={{ width: `${percent}%` }}></div>
                </div>
            </div>
        );
    };
    ////////// Fin de actualización - 27/05/2025 13:15 /////////

    return (
        <div 
            onClick={() => onClose()}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
        >
            <div 
                onClick={(e) => e.stopPropagation()}
                className="bg-[#0f1115] border border-gray-800 rounded-[3rem] w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            >
                
                {/* Header with Cover */}
                <div className="h-32 bg-gradient-to-r from-gray-900 via-[#111] to-[#0a0a0a] relative">
                    <button onClick={onClose} className="absolute top-4 right-4 p-2 bg-black/20 hover:bg-black/40 text-white rounded-full transition backdrop-blur-md">
                        <X className="w-5 h-5" />
                    </button>
                    <div className="absolute inset-0 bg-[linear-gradient(to_right,#1f2937_1px,transparent_1px),linear-gradient(to_bottom,#1f2937_1px,transparent_1px)] bg-[size:20px_20px] opacity-10 pointer-events-none"></div>
                </div>

                <div className="px-8 pb-8 -mt-12 flex flex-col flex-1 overflow-hidden relative z-10">
                    
                    {/* User Hero Section */}
                    <div className="flex flex-col md:flex-row items-center md:items-end gap-6 mb-8">
                        <div className="w-24 h-24 rounded-[2rem] border-4 border-[#0f1115] bg-gray-800 flex items-center justify-center shadow-xl overflow-hidden relative group">
                            {avatarUrl ? (
                                <img src={avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                            ) : (
                                <UserIcon className="w-10 h-10 text-gray-500" />
                            )}
                            {isEditing && (
                                <div className="absolute inset-0 bg-black/60 flex items-center justify-center opacity-0 group-hover:opacity-100 transition cursor-pointer">
                                    <Upload className="w-6 h-6 text-white" />
                                </div>
                            )}
                        </div>
                        <div className="text-center md:text-left flex-1">
                            <h2 className="text-3xl font-black text-white tracking-tight">{user.name}</h2>
                            <p className="text-gray-400 text-sm font-medium">{user.email}</p>
                            <div className="flex items-center justify-center md:justify-start gap-4 mt-3 text-[10px] font-black uppercase tracking-widest text-gray-500">
                                <span className="flex items-center gap-1.5 bg-[#FF5A1F]/10 text-[#FF5A1F] px-3 py-1 rounded-full border border-[#FF5A1F]/20">
                                    <ShieldCheck className="w-3 h-3" /> {user.role === 'admin' ? 'Administrador' : `Plan ${formatPlanName(user.planLimits?.planName)}`}
                                </span>
                                <span className="flex items-center gap-1.5">
                                    <Clock className="w-3 h-3" /> Miembro hace {memberDays} {memberDays === 1 ? 'día' : 'días'}
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* ////////// SISTEMA DE PESTAÑAS PARA AUTOGESTIÓN - 27/05/2025 13:20 ////////// */}
                    <div className="flex border-b border-white/5 bg-black/20 rounded-xl mb-8 p-1">
                        <button onClick={() => handleTabChange('plan')} className={`flex-1 py-3 text-[11px] font-black uppercase tracking-[0.2em] rounded-lg transition-all ${activeTab === 'plan' ? 'bg-[#FF5A1F] text-white shadow-lg shadow-[#FF5A1F]/20' : 'text-gray-500 hover:text-white hover:bg-white/5'}`}>Suscripción</button>
                        <button onClick={() => handleTabChange('profile')} className={`flex-1 py-3 text-[11px] font-black uppercase tracking-[0.2em] rounded-lg transition-all ${activeTab === 'profile' ? 'bg-[#FF5A1F] text-white shadow-lg shadow-[#FF5A1F]/20' : 'text-gray-500 hover:text-white hover:bg-white/5'}`}>Perfil</button>
                        <button onClick={() => handleTabChange('usage')} className={`flex-1 py-3 text-[11px] font-black uppercase tracking-[0.2em] rounded-lg transition-all ${activeTab === 'usage' ? 'bg-[#FF5A1F] text-white shadow-lg shadow-[#FF5A1F]/20' : 'text-gray-500 hover:text-white hover:bg-white/5'}`}>Consumo</button>
                        <button onClick={() => handleTabChange('payments')} className={`flex-1 py-3 text-[11px] font-black uppercase tracking-[0.2em] rounded-lg transition-all ${activeTab === 'payments' ? 'bg-[#FF5A1F] text-white shadow-lg shadow-[#FF5A1F]/20' : 'text-gray-500 hover:text-white hover:bg-white/5'}`}>Facturación</button>
                    </div>

                    <div className="flex-1 overflow-y-auto custom-scrollbar pr-2 min-h-[400px]">
                        
                        {/* TAB: PROFILE */}
                        {activeTab === 'profile' && (
                            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                                <div className="flex justify-between items-center">
                                    <h4 className="text-sm font-black text-gray-500 uppercase tracking-widest flex items-center gap-2"><UserIcon className="w-4 h-4" /> Datos de Perfil</h4>
                                    <button 
                                        onClick={() => isEditing ? handleSave() : setIsEditing(true)}
                                        className={`px-6 py-2 rounded-xl font-bold text-xs uppercase tracking-widest transition flex items-center gap-2 ${isEditing ? 'bg-green-600 hover:bg-green-500 text-white' : 'bg-white/10 text-white border border-white/10 hover:bg-[#FF5A1F] hover:border-[#FF5A1F]'}`}
                                        disabled={loading}
                                    >
                                        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : isEditing ? <Save className="w-4 h-4" /> : <Zap className="w-4 h-4" />}
                                        {isEditing ? 'Guardar' : 'Editar Datos'}
                                    </button>
                                </div>
                                <div className="grid md:grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest ml-1">Nombre</label>
                                        <input 
                                            type="text" value={name} onChange={(e) => setName(e.target.value)} disabled={!isEditing}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-[#FF5A1F] transition disabled:opacity-50"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest ml-1">Email</label>
                                        <input 
                                            type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!isEditing}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-[#FF5A1F] transition disabled:opacity-50"
                                        />
                                    </div>
                                </div>
                                <div className="grid md:grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest ml-1">Fecha de Nacimiento</label>
                                        <input 
                                            type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} disabled={!isEditing}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-[#FF5A1F] transition disabled:opacity-50"
                                            style={{ colorScheme: 'dark' }} 
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest ml-1">Avatar URL</label>
                                        <input 
                                            type="text" value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} disabled={!isEditing}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-[#FF5A1F] transition disabled:opacity-50 placeholder:text-gray-700"
                                            placeholder="https://..."
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* TAB: PLAN (READ ONLY) */}
                        {activeTab === 'plan' && (() => {
                            const subDetails = user.planLimits?.subscriptionDetails;
                            const isPro = !['starter', 'gratuito', 'free', 'gratis', 'basico', 'básico', 'plan free'].includes((user.planLimits?.planName || 'starter').toLowerCase());
                            const periodicity = subDetails?.periodicity || user.planLimits?.periodicity || (user.planLimits?.planName === 'pro_anual' ? 'Anual' : 'Mensual');
                            const priceDisplay = subDetails?.price ? `$${subDetails.price} USD` : (periodicity === 'Anual' ? '$297 USD' : '$39 USD');
                            const planDays = subDetails?.planDays || user.planLimits?.planDays || (periodicity === 'Anual' ? 365 : 30);
                            const rawStart = subDetails?.startDate || user.planLimits?.startDate;
                            const startDateFormatted = rawStart
                                ? new Date(rawStart).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })
                                : (user.createdAt ? new Date(user.createdAt).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Hoy');
                            const rawRenewal = subDetails?.renewalDate || user.planLimits?.renewalDate;
                            const renewalDateFormatted = rawRenewal
                                ? new Date(rawRenewal).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })
                                : new Date(Date.now() + (planDays * 24 * 60 * 60 * 1000)).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });

                            return (
                                <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
                                    <div className="bg-gradient-to-br from-[#FF5A1F]/10 to-indigo-900/10 p-8 sm:p-10 rounded-[2.5rem] border border-white/5 relative overflow-hidden group shadow-2xl">
                                        <div className="absolute top-0 right-0 p-8 opacity-5 group-hover:scale-110 transition-transform">
                                            <Crown className="w-32 h-32 text-white" />
                                        </div>
                                        <div className="relative z-10">
                                            <div className="flex items-center gap-3 mb-2">
                                                <span className="text-[10px] font-black text-[#FF5A1F] uppercase tracking-[0.3em] block">Tu Suscripción</span>
                                                {isPro && (
                                                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black tracking-widest uppercase border ${periodicity === 'Anual' ? 'bg-amber-500/20 text-amber-300 border-amber-500/30' : 'bg-orange-500/20 text-orange-300 border-orange-500/30'}`}>
                                                        Plan {periodicity}
                                                    </span>
                                                )}
                                            </div>
                                            <h3 className="text-4xl sm:text-5xl font-black text-white capitalize leading-none mb-6">
                                                {subDetails?.planName || formatPlanName(user.planLimits?.planName)}
                                            </h3>
                                            
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-6 border-t border-white/5">
                                                <div className="flex items-center gap-4">
                                                    <div className="p-3 bg-white/5 rounded-2xl text-blue-400 border border-white/5">
                                                        <Calendar className="w-6 h-6" />
                                                    </div>
                                                    <div>
                                                        <p className="text-[9px] font-black text-gray-500 uppercase tracking-widest">Fecha de Inicio</p>
                                                        <p className="text-lg font-bold text-white">{startDateFormatted}</p>
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-4">
                                                    <div className="p-3 bg-white/5 rounded-2xl text-emerald-400 border border-white/5">
                                                        {isPro ? <Clock className="w-6 h-6" /> : <ShieldCheck className="w-6 h-6" />}
                                                    </div>
                                                    <div>
                                                        <p className="text-[9px] font-black text-gray-500 uppercase tracking-widest">
                                                            {isPro ? 'Próxima Renovación' : 'Acceso'}
                                                        </p>
                                                        <p className="text-base sm:text-lg font-bold text-emerald-400">
                                                            {isPro ? renewalDateFormatted : 'Gratuito de por vida / Sin cobros'}
                                                        </p>
                                                    </div>
                                                </div>
                                                {isPro && (
                                                    <div className="flex items-center gap-4">
                                                        <div className="p-3 bg-white/5 rounded-2xl text-amber-400 border border-white/5">
                                                            <Sparkles className="w-6 h-6" />
                                                        </div>
                                                        <div>
                                                            <p className="text-[9px] font-black text-gray-500 uppercase tracking-widest">Periodicidad ({planDays} días)</p>
                                                            <p className="text-lg font-bold text-white">{periodicity}</p>
                                                        </div>
                                                    </div>
                                                )}
                                                <div className="flex items-center gap-4">
                                                    <div className="p-3 bg-white/5 rounded-2xl text-purple-400 border border-white/5">
                                                        <CreditCard className="w-6 h-6" />
                                                    </div>
                                                    <div>
                                                        <p className="text-[9px] font-black text-gray-500 uppercase tracking-widest">Estado</p>
                                                        <p className="text-lg font-bold text-emerald-400">Activa</p>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    {!isPro && (
                                        <button 
                                            onClick={() => setShowUpgrade(true)}
                                            className="w-full py-6 rounded-2xl bg-[#FF5A1F] hover:bg-[#D94A1E] text-white font-black text-xl shadow-xl shadow-[#FF5A1F]/20 transition-all flex items-center justify-center gap-3 transform hover:scale-[1.02] active:scale-95 uppercase"
                                        >
                                            <Sparkles className="w-7 h-7 fill-current" /> Actualizar a Plan Pro ($39 USD - 50% OFF)
                                        </button>
                                    )}
                                </div>
                            );
                        })()}

                        {/* TAB: USAGE STATS */}
                        {activeTab === 'usage' && (
                            <div className="space-y-8 animate-in fade-in duration-500">
                                <div className="flex justify-between items-center mb-2">
                                    <h4 className="text-sm font-black text-gray-500 uppercase tracking-widest flex items-center gap-2"><BarChart className="w-4 h-4 text-primary" /> Uso de Recursos del Plan</h4>
                                    <button onClick={() => handleTabChange('usage')} className="p-2 hover:bg-white/5 text-gray-500 hover:text-white rounded-lg transition-colors">
                                        <RefreshCw className={`w-4 h-4 ${loadingStats ? 'animate-spin' : ''}`} />
                                    </button>
                                </div>

                                {loadingStats ? (
                                    <div className="flex justify-center py-20 text-[#FF5A1F]"><Loader2 className="w-12 h-12 animate-spin" /></div>
                                ) : usageStats ? (
                                    <div className="space-y-4">
                                        {/* Accordion Sections */}
                                        <div className="space-y-3">
                                            {/* Projects Section */}
                                            <div className="bg-black/30 border border-white/5 rounded-2xl overflow-hidden">
                                                <button 
                                                    onClick={() => setExpandedResource(expandedResource === 'projects' ? null : 'projects')}
                                                    className="w-full px-6 py-4 flex items-center justify-between hover:bg-white/5 transition-colors"
                                                >
                                                    <div className="flex items-center gap-3">
                                                        <Briefcase className="w-5 h-5 text-blue-400" />
                                                        <span className="text-sm font-bold text-white">Proyectos ({resources.projects.length} / {user.planLimits?.maxProjects || 1})</span>
                                                    </div>
                                                    {expandedResource === 'projects' ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                                                </button>
                                                {expandedResource === 'projects' && (
                                                    <div className="px-6 pb-4 space-y-2 border-t border-white/5 pt-4 animate-in slide-in-from-top-2 duration-300">
                                                        {resources.projects.length > 0 ? resources.projects.map(p => (
                                                            <div key={p.id} className="flex items-center justify-between py-2 border-b border-white/5 last:border-0">
                                                                <span className="text-xs text-gray-300 truncate max-w-[200px]">{p.name}</span>
                                                                <a href={`#/dashboard/projects/${p.id}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[10px] font-black uppercase text-[#FF5A1F] hover:text-white transition-colors">
                                                                    Ver <ExternalLink className="w-3 h-3" />
                                                                </a>
                                                            </div>
                                                        )) : <p className="text-xs text-gray-600 italic">No tienes proyectos creados.</p>}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Hooks Section */}
                                            <div className="bg-black/30 border border-white/5 rounded-2xl overflow-hidden">
                                                <button 
                                                    onClick={() => setExpandedResource(expandedResource === 'hooks' ? null : 'hooks')}
                                                    className="w-full px-6 py-4 flex items-center justify-between hover:bg-white/5 transition-colors"
                                                >
                                                    <div className="flex items-center gap-3">
                                                        <Zap className="w-5 h-5 text-orange-400" />
                                                        <span className="text-sm font-bold text-white">Ganchos Magnéticos ({Math.max(0, (user.planLimits?.maxHooks || 10) - (usageStats?.hooks ?? resources.hooks.length))} / {user.planLimits?.maxHooks || 10} {isFreePlan ? 'reels disponibles' : 'reels disponibles este mes'})</span>
                                                    </div>
                                                    {expandedResource === 'hooks' ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                                                </button>
                                                {expandedResource === 'hooks' && (
                                                    <div className="px-6 pb-4 space-y-2 border-t border-white/5 pt-4 animate-in slide-in-from-top-2 duration-300">
                                                        {resources.hooks.length > 0 ? resources.hooks.map(h => (
                                                            <div key={h.id} className="flex items-center justify-between py-2 border-b border-white/5 last:border-0">
                                                                <div className="flex flex-col">
                                                                    <span className="text-xs text-gray-300 truncate max-w-[200px]">{h.title}</span>
                                                                    <span className="text-[9px] text-gray-500 uppercase font-black tracking-tighter">Proyecto: {h.project_name}</span>
                                                                </div>
                                                                <a href={`#/dashboard/projects/${h.project_id}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[10px] font-black uppercase text-[#FF5A1F] hover:text-white transition-colors">
                                                                    Ver <ExternalLink className="w-3 h-3" />
                                                                </a>
                                                            </div>
                                                        )) : <p className="text-xs text-gray-600 italic">No tienes ganchos creados.</p>}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Pages Section */}
                                            <div className="bg-black/30 border border-white/5 rounded-2xl overflow-hidden">
                                                <button 
                                                    onClick={() => setExpandedResource(expandedResource === 'pages' ? null : 'pages')}
                                                    className="w-full px-6 py-4 flex items-center justify-between hover:bg-white/5 transition-colors"
                                                >
                                                    <div className="flex items-center gap-3">
                                                        <FileText className="w-5 h-5 text-emerald-400" />
                                                        <span className="text-sm font-bold text-white">Landing Pages ({resources.pages.length} / {user.planLimits?.maxLandings || 3})</span>
                                                    </div>
                                                    {expandedResource === 'pages' ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                                                </button>
                                                {expandedResource === 'pages' && (
                                                    <div className="px-6 pb-4 space-y-2 border-t border-white/5 pt-4 animate-in slide-in-from-top-2 duration-300">
                                                        {resources.pages.length > 0 ? resources.pages.map(p => (
                                                            <div key={p.id} className="flex items-center justify-between py-2 border-b border-white/5 last:border-0">
                                                                <span className="text-xs text-gray-300 truncate max-w-[200px]">{p.name}</span>
                                                                <a href={`#/dashboard/pages`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[10px] font-black uppercase text-[#FF5A1F] hover:text-white transition-colors">
                                                                    Ver <ExternalLink className="w-3 h-3" />
                                                                </a>
                                                            </div>
                                                        )) : <p className="text-xs text-gray-600 italic">No tienes páginas creadas.</p>}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Articles Section */}
                                            <div className="bg-black/30 border border-white/5 rounded-2xl overflow-hidden">
                                                <button 
                                                    onClick={() => setExpandedResource(expandedResource === 'articles' ? null : 'articles')}
                                                    className="w-full px-6 py-4 flex items-center justify-between hover:bg-white/5 transition-colors"
                                                >
                                                    <div className="flex items-center gap-3">
                                                        <BookOpen className="w-5 h-5 text-purple-400" />
                                                        <span className="text-sm font-bold text-white">Artículos SEO ({usageStats?.articles ?? resources.articles.length} / {user.planLimits?.maxArticles || 2} {isFreePlan ? 'usados' : 'usados este mes'})</span>
                                                    </div>
                                                    {expandedResource === 'articles' ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                                                </button>
                                                {expandedResource === 'articles' && (
                                                    <div className="px-6 pb-4 space-y-2 border-t border-white/5 pt-4 animate-in slide-in-from-top-2 duration-300">
                                                        {resources.articles.length > 0 ? resources.articles.map(a => (
                                                            <div key={a.id} className="flex items-center justify-between py-2 border-b border-white/5 last:border-0">
                                                                <span className="text-xs text-gray-300 truncate max-w-[200px]">{a.title}</span>
                                                                <a href={`#/dashboard/articles`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[10px] font-black uppercase text-[#FF5A1F] hover:text-white transition-colors">
                                                                    Ver <ExternalLink className="w-3 h-3" />
                                                                </a>
                                                            </div>
                                                        )) : <p className="text-xs text-gray-600 italic">No tienes artículos creados.</p>}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Emails Section */}
                                            <div className="bg-black/30 border border-white/5 rounded-2xl overflow-hidden">
                                                <button 
                                                    onClick={() => setExpandedResource(expandedResource === 'emails' ? null : 'emails')}
                                                    className="w-full px-6 py-4 flex items-center justify-between hover:bg-white/5 transition-colors"
                                                >
                                                    <div className="flex items-center gap-3">
                                                        <Mail className="w-5 h-5 text-yellow-400" />
                                                        <span className="text-sm font-bold text-white">Secuencias Email ({resources.emails.length} / {user.planLimits?.maxEmailSequences || 1})</span>
                                                    </div>
                                                    {expandedResource === 'emails' ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                                                </button>
                                                {expandedResource === 'emails' && (
                                                    <div className="px-6 pb-4 space-y-2 border-t border-white/5 pt-4 animate-in slide-in-from-top-2 duration-300">
                                                        {resources.emails.length > 0 ? resources.emails.map(e => (
                                                            <div key={e.id} className="flex items-center justify-between py-2 border-b border-white/5 last:border-0">
                                                                <span className="text-xs text-gray-300 truncate max-w-[200px]">{e.name}</span>
                                                                <a href={`#/dashboard/email`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[10px] font-black uppercase text-[#FF5A1F] hover:text-white transition-colors">
                                                                    Ver <ExternalLink className="w-3 h-3" />
                                                                </a>
                                                            </div>
                                                        )) : <p className="text-xs text-gray-600 italic">No tienes secuencias creadas.</p>}
                                                    </div>
                                                )}
                                            </div>

                                            {/* WhatsApp Section */}
                                            <div className="bg-black/30 border border-white/5 rounded-2xl overflow-hidden">
                                                <button 
                                                    onClick={() => setExpandedResource(expandedResource === 'whatsapp' ? null : 'whatsapp')}
                                                    className="w-full px-6 py-4 flex items-center justify-between hover:bg-white/5 transition-colors"
                                                >
                                                    <div className="flex items-center gap-3">
                                                        <Smartphone className="w-5 h-5 text-rose-400" />
                                                        <span className="text-sm font-bold text-white">Lanzamientos WhatsApp ({resources.whatsapp.length} / {user.planLimits?.maxWhatsAppLaunches ?? 0})</span>
                                                    </div>
                                                    {expandedResource === 'whatsapp' ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                                                </button>
                                                {expandedResource === 'whatsapp' && (
                                                    <div className="px-6 pb-4 space-y-2 border-t border-white/5 pt-4 animate-in slide-in-from-top-2 duration-300">
                                                        {resources.whatsapp.length > 0 ? resources.whatsapp.map(w => (
                                                            <div key={w.id} className="flex items-center justify-between py-2 border-b border-white/5 last:border-0">
                                                                <span className="text-xs text-gray-300 truncate max-w-[200px]">{w.name}</span>
                                                                <a href={`#/dashboard/whatsapp-launch`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[10px] font-black uppercase text-[#FF5A1F] hover:text-white transition-colors">
                                                                    Ver <ExternalLink className="w-3 h-3" />
                                                                </a>
                                                            </div>
                                                        )) : <p className="text-xs text-gray-600 italic">No tienes lanzamientos creados.</p>}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                        
                                        {!isFreePlan && (
                                            <div className="mt-8 pt-8 border-t border-white/5 text-center">
                                                <p className="text-xs text-gray-500 font-medium italic">
                                                    Los límites se reinician automáticamente cada mes en tu fecha de facturación.
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <div className="text-center py-20 text-gray-500 italic font-medium">Error al cargar estadísticas. Reintenta.</div>
                                )}
                            </div>
                        )}

                        {/* TAB: PAYMENTS */}
                        {activeTab === 'payments' && (
                            <div className="space-y-6 animate-in fade-in duration-500">
                                <div className="flex items-center justify-between mb-4">
                                    <h4 className="text-sm font-black text-gray-500 uppercase tracking-widest flex items-center gap-2">
                                        <RefreshCw className="w-4 h-4 text-emerald-400" /> Historial de Transacciones
                                    </h4>
                                    <button
                                        type="button"
                                        onClick={loadBillingHistory}
                                        disabled={loadingPayments}
                                        className="p-2 hover:bg-white/5 text-gray-500 hover:text-white rounded-lg transition-colors cursor-pointer"
                                        title="Actualizar historial"
                                    >
                                        <RefreshCw className={`w-4 h-4 ${loadingPayments ? 'animate-spin text-[#FF5A1F]' : ''}`} />
                                    </button>
                                </div>
                                
                                {loadingPayments ? (
                                    <div className="flex justify-center py-20 text-[#FF5A1F]"><Loader2 className="w-12 h-12 animate-spin" /></div>
                                ) : payments.length > 0 ? (
                                    <div className="space-y-4">
                                        <p className="text-xs text-gray-400 mb-2">Haz clic en un registro para expandir y ver los detalles de tu suscripción.</p>
                                        {payments.map((item) => {
                                            const isExpanded = expandedPaymentId === item.id;
                                            const rawStatus = String(item.status || '').toLowerCase();
                                            const isActive = rawStatus === 'active' || rawStatus === 'approved' || rawStatus === 'succeeded' || rawStatus === 'completed';
                                            const isReplaced = rawStatus === 'replaced';
                                            const isCanceled = rawStatus === 'canceled' || rawStatus === 'expired' || rawStatus === 'inactive';

                                            const statusLabel = rawStatus === 'active'
                                                ? 'Activa'
                                                : (rawStatus === 'approved' || rawStatus === 'succeeded' || rawStatus === 'completed')
                                                    ? 'Aprobada'
                                                    : isReplaced
                                                        ? 'Reemplazada'
                                                        : rawStatus === 'pending_cancellation'
                                                            ? 'Activa (Cancela al vencer)'
                                                            : isCanceled
                                                                ? 'Finalizada'
                                                                : 'Fallida';

                                            const statusBadgeClass = isActive
                                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                                : isReplaced
                                                    ? 'bg-gray-500/10 text-gray-400 border-white/10'
                                                    : isCanceled
                                                        ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                                                        : 'bg-red-500/10 text-red-400 border-red-500/20';

                                            const startFmt = item.startDate || item.createdAt
                                                ? new Date(item.startDate || item.createdAt).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })
                                                : '—';
                                            const renewalFmt = item.renewalDate
                                                ? new Date(item.renewalDate).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })
                                                : null;
                                            const isAnnual = String(item.periodicity || '').toLowerCase() === 'anual';

                                            return (
                                                <div 
                                                    key={item.id} 
                                                    onClick={() => setExpandedPaymentId(isExpanded ? null : item.id)}
                                                    className="bg-white/5 border border-white/5 p-5 sm:p-6 rounded-2xl flex flex-col gap-4 group hover:border-[#FF5A1F]/30 transition-all cursor-pointer select-none"
                                                >
                                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                                        <div className="flex items-start sm:items-center gap-4">
                                                            <div className={`p-3 bg-black/40 rounded-xl border border-white/5 shrink-0 ${isAnnual ? 'text-amber-400' : 'text-gray-400 group-hover:text-[#FF5A1F]'} transition-colors`}>
                                                                {isAnnual ? <Crown className="w-5 h-5" /> : <CreditCard className="w-5 h-5" />}
                                                            </div>
                                                            <div className="space-y-1">
                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    <span className="text-sm font-black text-white">
                                                                        {item.planName || formatPlanName(item.planSlug)}
                                                                    </span>
                                                                    <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${statusBadgeClass}`}>
                                                                        {statusLabel}
                                                                    </span>
                                                                </div>
                                                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-400">
                                                                    <span className="flex items-center gap-1">
                                                                        <Calendar className="w-3 h-3 text-blue-400" />
                                                                        Registro: <strong className="text-gray-200">{startFmt}</strong>
                                                                    </span>
                                                                    {renewalFmt && (
                                                                        <span className="flex items-center gap-1">
                                                                            <Clock className="w-3 h-3 text-emerald-400" />
                                                                            Renovación: <strong className="text-emerald-400">{renewalFmt}</strong>
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <div className="text-left sm:text-right shrink-0 flex sm:flex-col items-center sm:items-end justify-between gap-1.5">
                                                            {item.periodicity && (
                                                                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${isAnnual ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' : 'bg-orange-500/15 text-orange-300 border-orange-500/30'}`}>
                                                                    {item.periodicity}
                                                                </span>
                                                            )}
                                                            <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">
                                                                {item.paymentMethod || (item.source === 'manual' ? 'Asignación administrativa' : 'Hotmart')}
                                                            </p>
                                                        </div>
                                                    </div>

                                                    {isExpanded && (
                                                        <div className="border-t border-white/5 pt-4 mt-1 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs animate-in slide-in-from-top-2 duration-300">
                                                            <div className="space-y-1">
                                                                <p className="text-gray-500 uppercase font-bold text-[9px] tracking-widest">Referencia</p>
                                                                <p className="text-gray-300 font-mono text-[11px] select-all break-all">{item.referenceId || 'N/A'}</p>
                                                            </div>
                                                            <div className="space-y-1">
                                                                <p className="text-gray-500 uppercase font-bold text-[9px] tracking-widest">Modalidad / Duración</p>
                                                                <p className="text-gray-300 font-medium">
                                                                    {item.periodicity || 'Suscripción'}{item.planDays ? ` (${item.planDays} días)` : ''}
                                                                </p>
                                                            </div>
                                                            <div className="space-y-1">
                                                                <p className="text-gray-500 uppercase font-bold text-[9px] tracking-widest">Fecha de Registro / Inicio</p>
                                                                <p className="text-gray-300">{startFmt}</p>
                                                            </div>
                                                            <div className="space-y-1">
                                                                <p className="text-gray-500 uppercase font-bold text-[9px] tracking-widest">Fecha de Renovación / Vencimiento</p>
                                                                <p className="text-emerald-400 font-semibold">{renewalFmt || 'Sin vencimiento'}</p>
                                                            </div>
                                                            <div className="space-y-1">
                                                                <p className="text-gray-500 uppercase font-bold text-[9px] tracking-widest">Método / Origen</p>
                                                                <p className="text-gray-300">{item.paymentMethod || (item.source === 'manual' ? 'Asignación administrativa' : 'Hotmart')}</p>
                                                            </div>
                                                            <div className="space-y-1">
                                                                <p className="text-gray-500 uppercase font-bold text-[9px] tracking-widest">Estado</p>
                                                                <p className="text-gray-300">{statusLabel}</p>
                                                            </div>
                                                            {item.approvalCode && (
                                                                <div className="space-y-1">
                                                                    <p className="text-gray-500 uppercase font-bold text-[9px] tracking-widest">Código de Aprobación</p>
                                                                    <p className="text-gray-300 font-mono">{item.approvalCode}</p>
                                                                </div>
                                                            )}
                                                            {item.receiptUrl && (
                                                                <div className="sm:col-span-2 pt-2 border-t border-white/5">
                                                                    <a 
                                                                        href={item.receiptUrl} 
                                                                        target="_blank" 
                                                                        rel="noreferrer" 
                                                                        className="inline-flex items-center gap-1.5 text-xs text-[#FF5A1F] hover:text-white transition-colors"
                                                                        onClick={(e) => e.stopPropagation()}
                                                                    >
                                                                        Ver Recibo Oficial <ExternalLink className="w-3.5 h-3.5" />
                                                                    </a>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div className="text-center py-20 bg-black/20 rounded-[2.5rem] border border-white/5 border-dashed">
                                        <p className="text-gray-600 text-sm font-medium italic">No hay transacciones disponibles asociadas a tu cuenta.</p>
                                    </div>
                                )}
                            </div>
                        )}

                    </div>
                </div>
            </div>

            <UpgradeModal 
                isOpen={showUpgrade} 
                onClose={() => setShowUpgrade(false)} 
                currentPlan={user.planLimits?.planName}
            />
        </div>
    );
};

export default UserProfileModal;
