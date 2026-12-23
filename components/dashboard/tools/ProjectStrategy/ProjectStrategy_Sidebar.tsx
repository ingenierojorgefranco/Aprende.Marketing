import React, { useState, useEffect, useContext } from 'react';
import {
    LayoutDashboard,
    UserSearch,
    Globe,
    FileText,
    Mail,
    Calendar,
    MessageCircle,
    Zap,
    Target,
    PlayCircle,
    ChevronDown,
    Link as LinkIcon,
    CheckCircle2,
    Gift,
    Layers,
    Users,
    Youtube,
    Share2,
    CalendarClock,
} from 'lucide-react';
import { ImplementationGuideContext } from '../../wizard/ImplementationGuideContext';
import {
    IMPLEMENTATION_STEPS,
    ImplementationSectionKey,
} from '../../../../config/implementationSteps';

interface SidebarItem {
    id: ImplementationSectionKey;
    label: string;
    icon: any;
    module: string;
    description?: string;
    stepNumber: number;
}

interface ProjectStrategy_SidebarProps {
    activeSection?: string;
    onSectionChange?: (id: string) => void;
    onUpgradeClick?: () => void;
    user?: any;
    isAdmin?: boolean;
}

const SECTION_ICONS: Record<ImplementationSectionKey, any> = {
    onboarding: LayoutDashboard,
    summary: Target,
    avatar: UserSearch,
    hotlinks: LinkIcon,
    leads: Users,
    web: Globe,
    socials: Share2,
    buffer: CalendarClock,
    hooks: Zap,
    youtube: Youtube,
    carousels: Layers,
    content: FileText,
    leadmagnet: Gift,
    email: Mail,
    evergreen: Calendar,
    whatsapp: MessageCircle,
};

export const ProjectStrategy_Sidebar: React.FC<ProjectStrategy_SidebarProps> = ({
    activeSection = 'summary',
    onSectionChange,
}) => {
    const { completedSteps, completedSections } = useContext(ImplementationGuideContext);

    const stage1Items: SidebarItem[] = [];
    const stage2Items: SidebarItem[] = [];

    IMPLEMENTATION_STEPS.forEach((step, idx) => {
        const stepNumber = idx + 1;
        const item: SidebarItem = {
            id: step.sectionKey,
            label: `${stepNumber}. ${step.title}`,
            icon: SECTION_ICONS[step.sectionKey] || LayoutDashboard,
            module: step.module,
            description: step.description,
            stepNumber,
        };
        if (step.stage === 1) {
            stage1Items.push(item);
        } else {
            stage2Items.push(item);
        }
    });

    const menuItems: { module: string; items: SidebarItem[] }[] = [
        {
            module: 'ETAPA 1 — ACTIVA TU SISTEMA',
            items: stage1Items,
        },
        {
            module: 'ETAPA 2: TU SISTEMA DE VENTAS',
            items: stage2Items,
        },
    ].filter((group) => group.items.length > 0);

    const sectionAliases: Record<string, string> = {};
    IMPLEMENTATION_STEPS.forEach((step, idx) => {
        sectionAliases[String(idx + 1)] = step.sectionKey;
        sectionAliases[step.sectionKey] = step.sectionKey;
    });

    const currentSectionId = sectionAliases[String(activeSection)] || String(activeSection);

    const [openGroups, setOpenGroups] = useState<number[]>(menuItems.map((_, i) => i));

    const toggleGroup = (gIdx: number) => {
        if (openGroups.includes(gIdx)) {
            setOpenGroups(openGroups.filter((idx) => idx !== gIdx));
        } else {
            setOpenGroups([...openGroups, gIdx]);
        }
    };

    useEffect(() => {
        const activeGroupIdx = menuItems.findIndex((group) =>
            group.items.some((item) => item.id === currentSectionId || item.id === String(activeSection))
        );
        if (activeGroupIdx !== -1) {
            setOpenGroups((prev) => (prev.includes(activeGroupIdx) ? prev : [...prev, activeGroupIdx]));
        }
    }, [activeSection, currentSectionId]);

    return (
        <div className="w-full bg-[#0B1120] border border-slate-800 rounded-2xl flex flex-col shadow-2xl transition-all duration-300 overflow-hidden">
            {/* --- HEADER MATCHING GUIA DE IMPLEMENTACION --- */}
            <div className="p-4 sm:p-5 border-b border-slate-800 bg-[#0d1322] flex items-center gap-3">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#FF5A1F]/15 border border-[#FF5A1F]/30 flex items-center justify-center text-[#FF5A1F] shrink-0">
                    <PlayCircle className="w-5 h-5" />
                </div>
                <div>
                    <h3 className="text-sm sm:text-base font-extrabold text-white tracking-wide uppercase leading-tight">
                        Guía de implementación
                    </h3>
                </div>
            </div>

            {/* --- LISTADO DE SECCIONES (LECCIONES) --- */}
            <div className="flex-1 divide-y divide-slate-800 pb-10">
                {menuItems.map((group, gIdx) => {
                    const isOpen = openGroups.includes(gIdx);
                    return (
                        <div key={gIdx} className="border-b border-slate-800/80 last:border-0">
                            {/* Cabecera de Módulo */}
                            <button
                                onClick={() => toggleGroup(gIdx)}
                                className="w-full flex items-center justify-between px-3.5 py-3 sm:px-4 sm:py-3.5 hover:bg-slate-800/60 transition-all text-left bg-slate-900/40 group cursor-pointer border-b border-slate-800/40"
                            >
                                <span className="font-bold text-slate-200 group-hover:text-white text-[11px] sm:text-xs uppercase tracking-wider pr-1.5 transition-colors leading-tight">
                                    {group.module}
                                </span>
                                <ChevronDown className={`w-4 h-4 text-slate-400 group-hover:text-white transition-transform duration-200 shrink-0 ${isOpen ? 'rotate-180 text-[#FF5A1F]' : ''}`} />
                            </button>

                            {isOpen && (
                                <div className="bg-black/20 p-2 space-y-1.5">
                                    {group.items.map((item) => {
                                        const isActive = currentSectionId === item.id || activeSection === item.id;
                                        const isCompleted =
                                            completedSections.includes(item.id) ||
                                            completedSteps.includes(item.stepNumber);

                                        const handleItemClick = () => {
                                            if (onSectionChange) {
                                                onSectionChange(item.id);
                                            }
                                        };

                                        return (
                                            <button
                                                key={item.id}
                                                onClick={handleItemClick}
                                                className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl transition-all duration-200 text-left border group cursor-pointer ${
                                                    isActive
                                                        ? 'bg-gradient-to-r from-[#FF5A1F]/85 via-[#FF5A1F]/30 to-transparent border-[#FF5A1F]/50 text-white font-semibold shadow-lg shadow-[#FF5A1F]/20'
                                                        : 'border-transparent text-[#B0B0B0] hover:bg-gradient-to-r hover:from-[#FF5A1F]/35 hover:via-[#FF5A1F]/10 hover:to-transparent hover:border-[#FF5A1F]/30 hover:text-white font-medium'
                                                }`}
                                            >
                                                {/* Icono Lección */}
                                                <item.icon className={`w-5 h-5 shrink-0 transition-colors ${isActive ? 'text-white' : 'text-[#B0B0B0] group-hover:text-white'}`} />

                                                {/* Titulo del Menu */}
                                                <div className="flex-1 min-w-0">
                                                    <p className={`text-[14.5px] tracking-tight leading-tight ${isActive ? 'text-white font-semibold' : 'text-[#B0B0B0] font-medium group-hover:text-white'}`}>
                                                        {item.label}
                                                    </p>
                                                </div>

                                                {/* Check de completado */}
                                                {isCompleted && (
                                                    <CheckCircle2 className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-emerald-500'}`} />
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};