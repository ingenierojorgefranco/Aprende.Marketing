import React, { useState, useEffect, useRef, useMemo } from 'react';
import confetti from 'canvas-confetti';
import { Zap, Sparkles, Check, Target, Loader2, PlayCircle, X, PenTool, Brain, ArrowRight, ChevronLeft, ChevronRight, Video, Megaphone, Layout, Image as ImageIcon, Copy, CheckCircle2, ChevronDown, ChevronUp, Download, Plus, Unlock, Save, Trash2, Lock, Shield, AlertTriangle, Wand2, Search, Play, Crown } from 'lucide-react';
import { useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../../../services/api';
import { UpgradeModal } from '../../UpgradeModal';
import { DeletionRestrictionModal } from '../../DeletionRestrictionModal';
import { ProjectHook } from '../../../../types';
import { StepHeaderCard } from '../../wizard/StepHeaderCard';
import { StepVideoContainer } from '../../wizard/StepVideoContainer';

interface ProjectStrategy_HooksProps {
  strategyData?: any;
  activeHook?: number;
  setActiveHook?: (idx: number) => void;
  handleTooltipHover?: (e: React.MouseEvent, content: string[]) => void;
  handleTooltipLeave?: () => void;
  overrideProjectId?: string;
  totalSteps?: number;
}

const getSessionLibraryCache = (projId: string, usrId?: string): any[] | null => {
    try {
        const key = `session_library_hooks_${projId}_${usrId || 'anon'}`;
        const raw = sessionStorage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        const todayStr = new Date().toISOString().slice(0, 10);
        if (parsed && parsed.date === todayStr && Array.isArray(parsed.hooks)) {
            return parsed.hooks;
        }
        return null;
    } catch {
        return null;
    }
};

const setSessionLibraryCache = (projId: string, usrId: string | undefined, hooks: any[]) => {
    try {
        const key = `session_library_hooks_${projId}_${usrId || 'anon'}`;
        const todayStr = new Date().toISOString().slice(0, 10);
        sessionStorage.setItem(key, JSON.stringify({
            date: todayStr,
            hooks
        }));
    } catch (e) {
        console.warn("Could not save library hooks to sessionStorage:", e);
    }
};

const seededShuffle = (array: any[], seed: number) => {
  const shuffled = [...array];
  const random = (s: number) => {
    const x = Math.sin(s) * 10000;
    return x - Math.floor(x);
  };
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random(seed + i) * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
};

export const ProjectStrategy_Hooks: React.FC<ProjectStrategy_HooksProps> = ({
  activeHook: propActiveHook,
  setActiveHook: propSetActiveHook,
  handleTooltipHover = () => {},
  handleTooltipLeave = () => {},
  overrideProjectId,
  totalSteps
}) => {
  const [localActiveHook, setLocalActiveHook] = useState<number>(0);
  const activeHook = propActiveHook !== undefined ? propActiveHook : localActiveHook;
  const setActiveHook = propSetActiveHook || setLocalActiveHook;
  const { id: routeProjectId } = useParams() as { id: string };
  const projectId = overrideProjectId || routeProjectId;
  const context = useOutletContext() as any;
  const user = context?.user;
  const isSimulating = context?.isSimulating;
  const hookCount = context?.hookCount;
  const planLimits = user?.planLimits;
  const isRealAdmin = user?.role === 'admin' && !isSimulating;
  const initialSelectionDone = useRef(false);
  const skipReset = useRef(false);
  const sessionSeed = useRef(Math.random());
  const initialTabSet = useRef(false);
  
  const [hooks, setHooks] = useState<ProjectHook[]>([]);
  const [availablePool, setAvailablePool] = useState<any[]>([]);
  const [loadingHooks, setLoadingHooks] = useState(true);
  const [unlockingMore, setUnlockingMore] = useState(false);
  const [unlockingSingle, setUnlockingSingle] = useState(false);
  const [isClone, setIsClone] = useState(false);
  const [isMaster, setIsMaster] = useState(false);
  const [masterParentId, setMasterParentId] = useState<string | null>(null);
  const [projectChecked, setProjectChecked] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showUpgradeModalLocal, setShowUpgradeModalLocal] = useState(false);
  // const [showLockModal, setShowLockModal] = useState(false); // Modal intermedia Plan PRO deshabilitada temporalmente
  const showLockModal = false;
  const setShowLockModal = (open: boolean) => {
    if (open) setShowUpgradeModalLocal(true);
  };
  const [showRestrictionModal, setShowRestrictionModal] = useState(false);
  
  const [globalHookCount, setGlobalHookCount] = useState<number | null>(null);
  const [renewalDateStr, setRenewalDateStr] = useState<string | null>(null);
  const [daysUntilRenewal, setDaysUntilRenewal] = useState<number | null>(null);

  const fetchGlobalHookCount = async () => {
    try {
      const summary = await api.getAnalyticsSummary({ forceRefresh: true });
      if (summary && typeof summary.totalHooks === 'number') {
        setGlobalHookCount(summary.totalHooks);
      }
      if (summary?.renewalDate) {
        setRenewalDateStr(summary.renewalDate);
      } else {
        setRenewalDateStr(null);
      }
      if (typeof summary?.daysUntilRenewal === 'number') {
        setDaysUntilRenewal(summary.daysUntilRenewal);
      } else {
        setDaysUntilRenewal(null);
      }
    } catch (e) {
      console.error("Error fetching global hook count:", e);
    }
  };

  const isFreePlan = useMemo(() => {
    if (isRealAdmin) return false;
    const rawPlan = String(planLimits?.planName || user?.planLimits?.planName || 'starter').toLowerCase().trim();
    return ['starter', 'gratuito', 'free', 'gratis', 'basico', 'básico', 'plan free', 'plan starter'].includes(rawPlan);
  }, [isRealAdmin, planLimits?.planName, user?.planLimits?.planName]);

  const formattedRenewalDate = useMemo(() => {
    if (isFreePlan) return null;
    const raw = renewalDateStr || planLimits?.renewalDate || user?.planLimits?.renewalDate;
    if (!raw) return null;
    try {
      const d = new Date(raw);
      if (isNaN(d.getTime())) return null;
      return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
    } catch {
      return null;
    }
  }, [isFreePlan, renewalDateStr, planLimits?.renewalDate, user?.planLimits?.renewalDate]);
  
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [loadingStep, setLoadingStep] = useState(0);
  const [generationStatus, setGenerationStatus] = useState<'idle' | 'generating' | 'success'>('idle');
  const [progress, setProgress] = useState(0);
  const [secondsElapsed, setSecondsElapsed] = useState(0);
  const [activeKitTab, setActiveKitTab] = useState<'video' | 'ads' | 'thumbs' | 'publish'>('video');
  const [openAccordion, setOpenAccordion] = useState<number | null>(0);

  const [saving, setSaving] = useState(false);

  // Lógica de 7 por página y 7 aleatorios en biblioteca
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 7;
  const LIBRARY_COUNT = 7;

  const [searchTerm, setSearchTerm] = useState('');
  const [searchLibraryHooks, setSearchLibraryHooks] = useState<any[]>([]);
  const [isSearchingLibraryHooks, setIsSearchingLibraryHooks] = useState(false);
  const [activeTab, setActiveTab] = useState<'library' | 'generated'>('generated');
  const [libraryHooks, setLibraryHooks] = useState<any[]>([]);
  const [libraryTotal, setLibraryTotal] = useState(0);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [activeLibraryHook, setActiveLibraryHook] = useState(0);

  const [localTitle, setLocalTitle] = useState("");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [localStrategy, setLocalStrategy] = useState("");
  const [strategyItems, setStrategyItems] = useState<string[]>(["", "", ""]);
  const [activeHookTabImage1, setActiveHookTabImage1] = useState<"Hook" | "Guion del Hook" | "Publicacion y CTA">("Hook");
  const [isEditingTitle, setIsEditingTitle] = useState(false);

  const parseStrategyItems = (strategyRaw: any): string[] => {
    if (!strategyRaw) {
      return [
        "Usa voz o texto en pantalla",
        "Mantén el encuadre simple",
        "Continúa con el desarrollo del valor"
      ];
    }
    if (Array.isArray(strategyRaw)) {
      const items = strategyRaw.map(s => String(s).trim()).filter(Boolean);
      while (items.length < 3) items.push("");
      return items.slice(0, 3);
    }
    if (typeof strategyRaw === 'string') {
      const trimmed = strategyRaw.trim();
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            const items = parsed.map(s => String(s).trim()).filter(Boolean);
            while (items.length < 3) items.push("");
            return items.slice(0, 3);
          }
        } catch (e) {
          // fallback
        }
      }
      const lines = trimmed.split(/\r?\n|\|\|/).map(l => l.replace(/^[•\-\*\d+\.\s]+/, '').trim()).filter(Boolean);
      if (lines.length >= 3) {
        return lines.slice(0, 3);
      } else if (lines.length === 2) {
        return [lines[0], lines[1], "Continúa con el desarrollo del valor"];
      } else if (lines.length === 1 && lines[0]) {
        return [lines[0], "Mantén el encuadre simple", "Continúa con el desarrollo del valor"];
      }
    }
    return [
      "Usa voz o texto en pantalla",
      "Mantén el encuadre simple",
      "Continúa con el desarrollo del valor"
    ];
  };

  const DEFAULT_HOOK_WHY_IT_WORKS = "Publicar este reel te permite mantener activas tus redes sociales, aportar contenido a tu audiencia y generar oportunidades para que más personas descubran tu negocio.";
  const LEGACY_DEFAULT_HOOK_WHY_IT_WORKS = "Hook que llama la atención en los primeros 3 segundos y atrae audiencia cualificada para tu oferta digital.";

  const getSingleStrategyText = (strategyRaw: any): { text: string; isCustom: boolean } => {
    if (!strategyRaw) {
      return { text: DEFAULT_HOOK_WHY_IT_WORKS, isCustom: false };
    }

    let textToParse = strategyRaw;
    if (Array.isArray(strategyRaw)) {
      textToParse = strategyRaw.join(" ");
    } else if (typeof strategyRaw === 'string') {
      const trimmed = strategyRaw.trim();
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            const isGenericBullets = parsed.every((item: string) => 
              !item || 
              item.includes("Usa voz o texto") || 
              item.includes("Mantén el encuadre") || 
              item.includes("Continúa con el desarrollo") ||
              item.includes("Atrae atención rápido") ||
              item.includes("Educa y genera confianza") ||
              item.includes("Convierte vistas en clientes")
            );
            if (isGenericBullets) {
              return { text: DEFAULT_HOOK_WHY_IT_WORKS, isCustom: false };
            }
            textToParse = parsed.filter(Boolean).join(" ");
          }
        } catch (e) {
          textToParse = trimmed;
        }
      }
    }

    const cleanStr = String(textToParse || "").trim();
    if (!cleanStr || cleanStr === "N/A" || cleanStr === DEFAULT_HOOK_WHY_IT_WORKS || cleanStr === LEGACY_DEFAULT_HOOK_WHY_IT_WORKS) {
      return { text: DEFAULT_HOOK_WHY_IT_WORKS, isCustom: false };
    }

    if (cleanStr.includes("Usa voz o texto") && cleanStr.includes("Mantén el encuadre") && cleanStr.includes("Continúa con el desarrollo")) {
      return { text: DEFAULT_HOOK_WHY_IT_WORKS, isCustom: false };
    }
    if (cleanStr.includes("Atrae atención rápido") && cleanStr.includes("Educa y genera confianza") && cleanStr.includes("Convierte vistas en clientes")) {
      return { text: DEFAULT_HOOK_WHY_IT_WORKS, isCustom: false };
    }

    return { text: cleanStr, isCustom: true };
  };

  const updateStrategyItem = (index: number, val: string) => {
    const updated = [...strategyItems];
    updated[index] = val;
    setStrategyItems(updated);
    setLocalStrategy(JSON.stringify(updated));
  };

  const handleBlurStrategyItems = (updatedItems: string[]) => {
    const jsonStr = JSON.stringify(updatedItems);
    handleUpdateMessage('psychological_strategy', jsonStr);
  };

  const [isEditingScript, setIsEditingScript] = useState(false);
  const [tempScript, setTempScript] = useState("");
  const [isEditingAds, setIsEditingAds] = useState(false);
  const [tempAds, setTempAds] = useState("");
  const [tempPinnedComment, setTempPinnedComment] = useState("");
  const [tempReelTitle, setTempReelTitle] = useState("");
  const [localVideoUrl, setLocalVideoUrl] = useState("");
  const [savingVideoUrl, setSavingVideoUrl] = useState(false);
  const [savedVideoUrlFeedback, setSavedVideoUrlFeedback] = useState(false);

  const handleDownloadVideo = () => {
    const videoUrl = (currentKit?.downloadUrl || currentKit?.videoUrl || "").trim();
    if (!videoUrl) return;
    let urlToOpen = videoUrl;
    const driveMatch = videoUrl.match(/(?:file\/d\/|id=)([\w-]+)/);
    if (driveMatch && driveMatch[1]) {
      urlToOpen = `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
    }
    window.open(urlToOpen, "_blank", "noopener,noreferrer");
  };

  const loadingMessages = [
    "Analizando ángulo psicológico...",
    "Redactando guion de alto impacto...",
    "Optimizando copy para anuncios...",
    "Diseñando conceptos visuales..."
  ];

  // Carga de ganchos con selección aleatoria de 7 en biblioteca y caché en sessionStorage
  const loadHooksData = async (targetHookId?: string) => {
    if (!projectId) return [];
    setLoadingHooks(true);
    try {
        const rawData = await api.getProjectHooks(projectId);
        const userUnlocked = (rawData || []).filter(
            (h: any) => h.isUnlocked || h.isGenerated
        );
        const masterAvailable = (rawData || []).filter(
            (h: any) => !h.isUnlocked && !h.isGenerated
        );

        setHooks(userUnlocked);
        setAvailablePool(masterAvailable);

        // Mantener lógica de tab inicial:
        // Si el usuario no tiene ganchos generados/desbloqueados -> 'library' (Biblioteca de Hooks)
        // Si ya tiene ganchos generados/desbloqueados -> 'generated' (Hooks Creados)
        if (!initialTabSet.current) {
            const hasGenerated = userUnlocked.some((h: any) => h.isGenerated);
            if (hasGenerated) {
                setActiveTab('generated');
            } else {
                setActiveTab('library');
            }
            initialTabSet.current = true;
        }

        // Gestión de los 7 ganchos aleatorios con caché de sesión
        const cachedLibrary = getSessionLibraryCache(projectId, user?.id);
        const unlockedMasterIds = new Set(userUnlocked.map((u: any) => String(u.masterHookId || u.id)));
        const unlockedTitles = new Set(userUnlocked.map((u: any) => (u.title || '').toLowerCase().trim()));

        let newLibrary: any[] = [];
        if (cachedLibrary && cachedLibrary.length > 0) {
            // Filtrar los que ya hayan sido generados o desbloqueados en la sesión
            const validCached = cachedLibrary.filter(h => {
                const cleanMasterId = String(h.masterHookId || h.id).replace('available-', '');
                return !unlockedMasterIds.has(cleanMasterId) && !unlockedTitles.has((h.title || '').toLowerCase().trim());
            });

            if (validCached.length >= LIBRARY_COUNT) {
                newLibrary = validCached.slice(0, LIBRARY_COUNT);
            } else {
                // Rellenar hasta 7 con los disponibles restantes
                const usedIds = new Set(validCached.map(h => String(h.id)));
                const availableRemaining = masterAvailable.filter(h => !usedIds.has(String(h.id)));
                const needed = LIBRARY_COUNT - validCached.length;
                const fill = availableRemaining.slice(0, needed);
                newLibrary = [...validCached, ...fill];
            }
        } else {
            // Primera vez en la sesión de hoy: barajar aleatoriamente los ganchos maestros disponibles y tomar 7
            const randomized = [...masterAvailable].sort(() => Math.random() - 0.5);
            newLibrary = randomized.slice(0, LIBRARY_COUNT);
        }

        // Guardar en sessionStorage para mantener la misma lista en la sesión activa
        setSessionLibraryCache(projectId, user?.id, newLibrary);
        setLibraryHooks(newLibrary);
        setLibraryTotal(newLibrary.length);

        if (targetHookId) {
            const genIdx = userUnlocked.findIndex((h: any) => String(h.id) === String(targetHookId) || String(h.masterHookId) === String(targetHookId).replace('available-', ''));
            if (genIdx !== -1) {
                setActiveHook(genIdx);
                setCurrentPage(Math.floor(genIdx / itemsPerPage) + 1);
            }
        }
        return userUnlocked;
    } catch (e) {
        console.error("Error cargando ganchos:", e);
        setHooks([]);
        return [];
    } finally {
        setLoadingHooks(false);
        setLoadingLibrary(false);
    }
  };

  const formatRelativeTime = (dateInput: any) => {
    if (!dateInput) return "";
    const date = new Date(dateInput);
    const now = new Date();
    const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);

    if (diffInSeconds < 60) return `Hace ${diffInSeconds} segundos`;
    const diffInMinutes = Math.floor(diffInSeconds / 60);
    if (diffInMinutes < 60) return `Hace ${diffInMinutes} ${diffInMinutes === 1 ? 'minuto' : 'minutos'}`;
    const diffInHours = Math.floor(diffInMinutes / 60);
    if (diffInHours < 24) return `Hace ${diffInHours} ${diffInHours === 1 ? 'hora' : 'horas'}`;
    const diffInDays = Math.floor(diffInHours / 24);
    return `Hace ${diffInDays} ${diffInDays === 1 ? 'día' : 'días'}`;
  };

  const getHookNumericId = (h: any): number => {
    if (h.masterHookId) {
      const n = parseInt(String(h.masterHookId).replace(/\D+/g, ''), 10);
      if (!isNaN(n) && n > 0) return n;
    }
    if (h.id) {
      const n = parseInt(String(h.id).replace(/\D+/g, ''), 10);
      if (!isNaN(n) && n > 0) return n;
    }
    return 0;
  };

  useEffect(() => {
    const term = searchTerm.trim();
    if (!term || activeTab !== 'library' || !projectId) {
      setSearchLibraryHooks([]);
      setIsSearchingLibraryHooks(false);
      return;
    }

    setIsSearchingLibraryHooks(true);
    const timer = setTimeout(async () => {
      try {
        const rawResults = await api.getProjectHooks(projectId, { search: term });
        const unlockedIds = new Set(hooks.map(h => String(h.masterHookId || h.id).replace('available-', '')));
        const unlockedTitles = new Set(hooks.map(h => (h.title || '').toLowerCase().trim()));

        const filtered = (rawResults || [])
          .filter((h: any) => !h.isUnlocked && !h.isGenerated)
          .filter((h: any) => {
            const cleanId = String(h.masterHookId || h.id).replace('available-', '');
            return !unlockedIds.has(cleanId) && !unlockedTitles.has((h.title || '').toLowerCase().trim());
          });

        setSearchLibraryHooks(filtered);
        setActiveLibraryHook(0);
      } catch (err) {
        console.error("Error searching hooks in DB:", err);
      } finally {
        setIsSearchingLibraryHooks(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [searchTerm, projectId, activeTab, hooks]);

  const displayLibraryHooks = useMemo(() => {
    if (searchTerm.trim() !== '') {
      return searchLibraryHooks;
    }
    return libraryHooks;
  }, [searchTerm, searchLibraryHooks, libraryHooks]);

  const displayGeneratedHooks = useMemo(() => {
    return hooks
        .filter(h => isRealAdmin ? (h.isGenerated || (h as any).isUnlocked) : h.isGenerated)
        .sort((a, b) => {
            const dateA = new Date((a as any).updatedAt || (a as any).createdAt || 0).getTime();
            const dateB = new Date((b as any).updatedAt || (b as any).createdAt || 0).getTime();
            return dateB - dateA;
        });
  }, [hooks, isRealAdmin]);

  useEffect(() => {
    const checkProject = async () => {
        if (!projectId) return;
        try {
            const p = await api.getProjectById(projectId);
            if (p?.masterParentId) {
                setIsClone(true);
                setMasterParentId(String(p.masterParentId));
            }
            if (p?.isMaster) setIsMaster(true);
            await loadHooksData();
            await fetchGlobalHookCount();
        } catch (e) {
            console.error("Error al revisar proyecto para hooks:", e);
        } finally {
            setProjectChecked(true);
        }
    };
    checkProject();
  }, [projectId]);

  const defaultKitContent = {
    script: "Aquí ingresa el guion del video persuasivo...",
    reelTitle: "🎬 Título sugerido para tu Reel...",
    ads: "🔥 Aquí ingresa la descripción para tus anuncios...\n\n✅ Beneficio 1\n✅ Beneficio 2\n\n🔗 [LINK]",
    pinnedComment: "📌 Comentario fijado sugerido para este video...",
    videoUrl: "",
    downloadUrl: "",
    thumbs: [
      "Diseño Sugerido 1",
      "Diseño Sugerido 2",
      "Diseño Sugerido 3"
    ]
  };

  const filteredHooks = useMemo(() => {
    const currentData = activeTab === 'library' ? displayLibraryHooks : displayGeneratedHooks;
    if (!searchTerm.trim()) return currentData;
    const term = searchTerm.toLowerCase();
    return currentData.filter(hook => 
        (hook.title || '').toLowerCase().includes(term) ||
        ((hook as any).psychological_strategy || hook.psychologicalStrategy || '').toLowerCase().includes(term)
    );
  }, [activeTab, displayLibraryHooks, displayGeneratedHooks, searchTerm]);

  const totalPages = Math.ceil(filteredHooks.length / itemsPerPage);
    
  const paginatedHooks = filteredHooks.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const currentHook = useMemo(() => {
    return filteredHooks[activeTab === 'library' ? activeLibraryHook : activeHook] || { 
      id: '', 
      projectId: '', 
      title: "Selecciona un gancho", 
      psychologicalStrategy: "N/A", 
      contentJson: null, 
      isGenerated: false 
    } as ProjectHook;
  }, [filteredHooks, activeTab, activeLibraryHook, activeHook]);

  const isCurrentUnlocked = isRealAdmin || (currentHook as any).isUnlocked || !(currentHook as any).masterHookId;
  const canGenerate = isCurrentUnlocked && !currentHook.isGenerated && !isRealAdmin;

  useEffect(() => {
    if (currentHook && currentHook.id) {
        setLocalTitle(currentHook.title || "");
        const strat = (currentHook as any).psychological_strategy || currentHook.psychologicalStrategy || "";
        const resolvedStrategy = getSingleStrategyText(strat).text;
        setLocalStrategy(resolvedStrategy);
        setStrategyItems(parseStrategyItems(strat));
        setIsEditingTitle(false);
        setIsEditingScript(false);
        setIsEditingAds(false);
        const vUrl = (currentHook.contentJson && typeof currentHook.contentJson === 'object')
            ? ((currentHook.contentJson as any).downloadUrl || (currentHook.contentJson as any).download_url || (currentHook.contentJson as any).videoUrl || (currentHook.contentJson as any).video_url || "")
            : "";
        setLocalVideoUrl(vUrl);
        setSavedVideoUrlFeedback(false);
    }
  }, [currentHook]);

  const [searchParams] = useSearchParams();
  const hookIdFromUrl = searchParams.get('hookId');

  useEffect(() => {
    if (hookIdFromUrl && hooks.length > 0 && !initialSelectionDone.current) {
        // Buscamos específicamente en los ganchos generados
        const index = displayGeneratedHooks.findIndex(h => String(h.id) === String(hookIdFromUrl));
        if (index !== -1) {
            skipReset.current = true;
            setActiveTab('generated');
            setActiveHook(index);
            // Calcular y establecer la página correcta para la lista interna
            const calculatedPage = Math.floor(index / itemsPerPage) + 1;
            setCurrentPage(calculatedPage);
            initialSelectionDone.current = true;
        }
    }
  }, [hookIdFromUrl, hooks, setActiveHook, itemsPerPage, displayGeneratedHooks, setActiveTab]);

  const handleUnlockMore = async () => {
    setUnlockingMore(true);
    try {
        const res = await api.unlockMoreHooks(projectId);
        await loadHooksData();
        await fetchGlobalHookCount();
        setActiveTab('generated');
        setActiveHook(0);
        setCurrentPage(1);
        alert(res.message || "¡10 nuevos ganchos añadidos a tu estrategia!");
    } catch (e: any) {
        alert(e.message || "Error al cargar más ganchos.");
    } finally {
        setUnlockingMore(false);
    }
  };

  const handleUnlockSingle = () => {
    setShowConfirmModal(true);
  };

  const executeUnlock = async () => {
    const hook = currentHook;
    
    if (!hook || !projectId || !(hook as any).masterHookId) return;
    
    if (!isRealAdmin && totalUsedHooks >= maxHooks) {
        alert("Has alcanzado el límite global de ganchos de tu plan. Actualiza tu plan para desbloquear más.");
        return;
    }

    setShowConfirmModal(false);
    setUnlockingSingle(true);
    setGenerationStatus('generating');
    setProgress(0);
    setSecondsElapsed(0);

    const timerInterval = setInterval(() => {
        setSecondsElapsed(prev => prev + 1);
    }, 1000);

    let currentProgress = 0;
    const progressInterval = setInterval(() => {
        if (currentProgress < 99) {
            currentProgress += 1;
            setProgress(currentProgress);
            const msgIdx = Math.min(Math.floor((currentProgress / 100) * loadingMessages.length), loadingMessages.length - 1);
            setLoadingStep(msgIdx);
        }
    }, 909);
    
    try {
        const res = await api.unlockSingleHook(projectId, (hook as any).masterHookId);
        await handleGenerateKit(res.id);
        
        clearInterval(progressInterval);
        clearInterval(timerInterval);
        setProgress(100);

        // Recargar datos y seleccionar el nuevo gancho generado
        await loadHooksData(res.id);
        await fetchGlobalHookCount();
        setActiveTab('generated');
        
        // Seleccionar el primer gancho (el más nuevo) en la primera página
        setActiveHook(0);
        setCurrentPage(1);
        
        setGenerationStatus('success');
        
        // Efecto Confeti Total (Cañón Izquierdo, Derecho y Central) - 2 segundos
        const end = Date.now() + (2 * 1000);
        const colors = ['#FF5A1F', '#10B981', '#FFFFFF'];

        (function frame() {
            confetti({
                particleCount: 2,
                angle: 60,
                spread: 55,
                origin: { x: 0, y: 0.6 },
                colors: colors,
                zIndex: 1000
            });
            confetti({
                particleCount: 2,
                angle: 120,
                spread: 55,
                origin: { x: 1, y: 0.6 },
                colors: colors,
                zIndex: 1000
            });
            confetti({
                particleCount: 3,
                angle: 90,
                spread: 100,
                origin: { x: 0.5, y: 0.8 },
                colors: colors,
                zIndex: 1000
            });

            if (Date.now() < end) {
                requestAnimationFrame(frame);
            }
        }());
    } catch (e: any) {
        clearInterval(progressInterval);
        clearInterval(timerInterval);
        alert("Error al desbloquear gancho: " + e.message);
        setGenerationStatus('idle');
    } finally {
        setUnlockingSingle(false);
    }
  };

  const handleUpdateMessage = async (field: string, value: any, hookIdOverride?: string) => {
    const targetId = hookIdOverride || currentHook.id;
    if (!targetId) return;

    const previousHooks = [...hooks];
    const previousLibraryHooks = [...libraryHooks];
    const cleanTargetId = String(targetId).replace('available-', '');

    // Actualización optimista inmediata en la UI
    setHooks(prev => prev.map(h => {
        const isMatch = h.id === targetId || 
                        String(h.id) === String(targetId) || 
                        String(h.id) === cleanTargetId || 
                        String(h.id).replace('available-', '') === cleanTargetId ||
                        (h.masterHookId && String(h.masterHookId).replace('available-', '') === cleanTargetId);
        if (isMatch) {
            const updated = { ...h, [field]: value };
            if (field === 'psychological_strategy') {
                (updated as any).psychologicalStrategy = value;
            }
            return updated;
        }
        return h;
    }));

    setLibraryHooks(prev => prev.map(h => {
        const isMatch = h.id === targetId || 
                        String(h.id) === String(targetId) || 
                        String(h.id) === cleanTargetId || 
                        String(h.id).replace('available-', '') === cleanTargetId ||
                        (h.masterHookId && String(h.masterHookId).replace('available-', '') === cleanTargetId);
        if (isMatch) {
            const updated = { ...h, [field]: value };
            if (field === 'psychological_strategy') {
                (updated as any).psychologicalStrategy = value;
            }
            return updated;
        }
        return h;
    }));

    try {
        await api.updateProjectHook(targetId, { [field]: value });
    } catch (e: any) {
        console.error("Error updating hook:", e);
        // Rollback
        setHooks(previousHooks);
        setLibraryHooks(previousLibraryHooks);
        alert("Error al actualizar gancho: " + (e.message || "Error desconocido"));
    }
  };

  // Resetear página al buscar o cambiar pestaña
  useEffect(() => {
    // Si estamos procesando una selección inicial por URL, no reseteamos
    if (skipReset.current) {
        skipReset.current = false;
        return;
    }

    setCurrentPage(1);
    setActiveHook(0);
    setActiveLibraryHook(0);
  }, [searchTerm, activeTab]);

  const currentKit = useMemo(() => {
    const raw = (currentHook && currentHook.contentJson && typeof currentHook.contentJson === 'object') ? currentHook.contentJson : {};
    const vUrl = raw.videoUrl || raw.video_url || "";
    const dUrl = raw.downloadUrl || raw.download_url || vUrl || "";
    return {
      script: raw.script || defaultKitContent.script,
      reelTitle: raw.reelTitle || raw.reel_title || currentHook.reelTitle || currentHook.title || defaultKitContent.reelTitle,
      ads: raw.ads || raw.caption || raw.description || defaultKitContent.ads,
      pinnedComment: raw.pinnedComment || raw.pinned_comment || defaultKitContent.pinnedComment,
      videoUrl: vUrl,
      downloadUrl: dUrl,
      thumbs: raw.thumbs || defaultKitContent.thumbs,
      ...raw
    };
  }, [currentHook]);

  const hasVideoUrl = Boolean((currentKit?.downloadUrl || currentKit?.videoUrl || "").trim());

  const rawScript = (currentHook?.contentJson && typeof currentHook.contentJson === 'object') ? (currentHook.contentJson as any).script : null;
  const scriptText = (rawScript || "").trim();
  const hasScript = Boolean(scriptText && scriptText.length > 0 && scriptText !== "Aquí ingresa el guion del video persuasivo...");

  const rawAds = (currentHook?.contentJson && typeof currentHook.contentJson === 'object')
    ? ((currentHook.contentJson as any).ads || (currentHook.contentJson as any).caption || (currentHook.contentJson as any).description)
    : null;
  const adsText = (rawAds || "").trim();
  const hasAds = Boolean(
    adsText &&
    adsText.length > 0 &&
    !adsText.includes("Aquí ingresa la descripción para tus anuncios")
  );

  const rawPinned = (currentHook?.contentJson && typeof currentHook.contentJson === 'object')
    ? ((currentHook.contentJson as any).pinnedComment || (currentHook.contentJson as any).pinned_comment)
    : null;
  const pinnedText = (rawPinned || "").trim();
  const hasPinnedComment = Boolean(
    pinnedText &&
    pinnedText.length > 0 &&
    !pinnedText.includes("Comentario fijado sugerido")
  );

  const hasPublicationTab = hasAds || hasPinnedComment;

  useEffect(() => {
    if (!isRealAdmin && !hasScript && activeHookTabImage1 === "Guion del Hook") {
      setActiveHookTabImage1("Hook");
    }
    if (!isRealAdmin && !hasPublicationTab && activeHookTabImage1 === "Publicacion y CTA") {
      setActiveHookTabImage1("Hook");
    }
  }, [isRealAdmin, hasScript, hasPublicationTab, activeHookTabImage1]);

  const handleSaveVideoUrl = async (urlToSave?: string) => {
    if (!currentHook.id) return;
    const value = (urlToSave !== undefined ? urlToSave : localVideoUrl).trim();
    setSavingVideoUrl(true);
    setSavedVideoUrlFeedback(false);
    try {
        const cleanTargetId = String(currentHook.id).replace('available-', '');
        const updatedKit = { 
            ...currentKit, 
            downloadUrl: value,
            videoUrl: value,
            download_url: value,
            video_url: value
        };
        await api.updateProjectHook(currentHook.id, { contentJson: updatedKit });
        
        const updateHookMatch = (h: ProjectHook) => {
            const isMatch = h.id === currentHook.id || 
                            String(h.id) === String(currentHook.id) || 
                            String(h.id) === cleanTargetId || 
                            String(h.id).replace('available-', '') === cleanTargetId ||
                            (h.masterHookId && String(h.masterHookId).replace('available-', '') === cleanTargetId);
            if (isMatch) {
                return { ...h, contentJson: updatedKit };
            }
            return h;
        };

        setHooks(prev => prev.map(updateHookMatch));
        setLibraryHooks(prev => prev.map(updateHookMatch));
        setLocalVideoUrl(value);
        setSavedVideoUrlFeedback(true);
        setTimeout(() => setSavedVideoUrlFeedback(false), 3500);
    } catch (e: any) {
        console.error("Error updating video URL:", e);
        alert("Error al guardar URL del video: " + (e.message || "Error desconocido"));
    } finally {
        setSavingVideoUrl(false);
    }
  };

  const handleUpdateKitJson = async (field: string, value: any) => {
    if (!currentHook.id) return;
    try {
        const cleanTargetId = String(currentHook.id).replace('available-', '');
        let updatedKit = { ...currentKit, [field]: value };
        if (field === 'downloadUrl' || field === 'videoUrl') {
            updatedKit.downloadUrl = value;
            updatedKit.videoUrl = value;
            updatedKit.download_url = value;
            updatedKit.video_url = value;
        }
        await api.updateProjectHook(currentHook.id, { contentJson: updatedKit });
        
        const updateHookMatch = (h: ProjectHook) => {
            const isMatch = h.id === currentHook.id || 
                            String(h.id) === String(currentHook.id) || 
                            String(h.id) === cleanTargetId || 
                            String(h.id).replace('available-', '') === cleanTargetId ||
                            (h.masterHookId && String(h.masterHookId).replace('available-', '') === cleanTargetId);
            if (isMatch) {
                return { ...h, contentJson: updatedKit };
            }
            return h;
        };

        setHooks(prev => prev.map(updateHookMatch));
        setLibraryHooks(prev => prev.map(updateHookMatch));
    } catch (e: any) {
        console.error("Error updating kit json:", e);
        alert("Error al actualizar contenido: " + (e.message || "Error de red"));
    }
  };

  const handleSaveScript = async () => {
    if (!currentHook.id) return;
    setSaving(true);
    try {
        const cleanTargetId = String(currentHook.id).replace('available-', '');
        const updatedKit = { ...currentKit, script: tempScript };
        await api.updateProjectHook(currentHook.id, { contentJson: updatedKit });

        const updateHookMatch = (h: ProjectHook) => {
            const isMatch = h.id === currentHook.id || 
                            String(h.id) === String(currentHook.id) || 
                            String(h.id) === cleanTargetId || 
                            String(h.id).replace('available-', '') === cleanTargetId ||
                            (h.masterHookId && String(h.masterHookId).replace('available-', '') === cleanTargetId);
            if (isMatch) {
                return { ...h, contentJson: updatedKit };
            }
            return h;
        };

        setHooks(prev => prev.map(updateHookMatch));
        setLibraryHooks(prev => prev.map(updateHookMatch));
        setIsEditingScript(false);
    } catch (e) {
        alert("Error al guardar el guion");
    } finally {
        setSaving(false);
    }
  };

  const handleSaveAds = async () => {
    if (!currentHook.id) return;
    setSaving(true);
    try {
        const cleanTargetId = String(currentHook.id).replace('available-', '');
        const updatedKit = { ...currentKit, ads: tempAds, pinnedComment: tempPinnedComment, reelTitle: tempReelTitle };
        await api.updateProjectHook(currentHook.id, { contentJson: updatedKit });

        const updateHookMatch = (h: ProjectHook) => {
            const isMatch = h.id === currentHook.id || 
                            String(h.id) === String(currentHook.id) || 
                            String(h.id) === cleanTargetId || 
                            String(h.id).replace('available-', '') === cleanTargetId ||
                            (h.masterHookId && String(h.masterHookId).replace('available-', '') === cleanTargetId);
            if (isMatch) {
                return { ...h, contentJson: updatedKit };
            }
            return h;
        };

        setHooks(prev => prev.map(updateHookMatch));
        setLibraryHooks(prev => prev.map(updateHookMatch));
        setIsEditingAds(false);
    } catch (e) {
        alert("Error al guardar los cambios");
    } finally {
        setSaving(false);
    }
  };

  const handleGenerateKit = async (hookIdOverride?: string) => {
    const hookId = hookIdOverride || currentHook.id;
    if (!hookId) return;

    if (!hookIdOverride) {
        setGenerationStatus('generating');
        setProgress(0);
        setSecondsElapsed(0);
    }

    const timerInterval = setInterval(() => {
        setSecondsElapsed(prev => prev + 1);
    }, 1000);

    let currentProgress = 0;
    const progressInterval = setInterval(() => {
        if (currentProgress < 99) {
            currentProgress += 1;
            setProgress(currentProgress);
            const msgIdx = Math.min(Math.floor((currentProgress / 100) * loadingMessages.length), loadingMessages.length - 1);
            setLoadingStep(msgIdx);
        }
    }, 909);

    try {
        const now = new Date().toISOString();
        // Guardamos explícitamente el timestamp en la base de datos
        await api.updateProjectHook(hookId, { isGenerated: true, updatedAt: now });
        setHooks(prev => prev.map(h => h.id === hookId ? { ...h, isGenerated: true, updatedAt: now } : h));
        
        // Si no es un override (es decir, viene de executeUnlock), esperamos un poco para simular
        if (!hookIdOverride) {
            await new Promise(resolve => setTimeout(resolve, 3000));
        }

        clearInterval(progressInterval);
        clearInterval(timerInterval);
        
        if (!hookIdOverride) {
            setProgress(100);
            setGenerationStatus('success');
            
            // Efecto Confeti Total (Cañón Izquierdo, Derecho y Central) - 2 segundos
            const end = Date.now() + (2 * 1000);
            const colors = ['#FF5A1F', '#10B981', '#FFFFFF'];

            (function frame() {
                confetti({
                    particleCount: 2,
                    angle: 60,
                    spread: 55,
                    origin: { x: 0, y: 0.6 },
                    colors: colors,
                    zIndex: 1000
                });
                confetti({
                    particleCount: 2,
                    angle: 120,
                    spread: 55,
                    origin: { x: 1, y: 0.6 },
                    colors: colors,
                    zIndex: 1000
                });
                confetti({
                    particleCount: 3,
                    angle: 90,
                    spread: 100,
                    origin: { x: 0.5, y: 0.8 },
                    colors: colors,
                    zIndex: 1000
                });

                if (Date.now() < end) {
                    requestAnimationFrame(frame);
                }
            }());
        }
    } catch (e) {
        clearInterval(progressInterval);
        clearInterval(timerInterval);
        if (!hookIdOverride) setGenerationStatus('idle');
        throw e;
    }
  };

  const handleCreateManualHook = async () => {
    if (isLimitReached) {
        setShowLockModal(true);
        return;
    }
    if (window.confirm("¿Deseas crear el hook manualmente?")) {
        setSaving(true);
        try {
            const now = new Date().toISOString();
            const hookData = {
                title: 'Nuevo Gancho Manual',
                psychological_strategy: DEFAULT_HOOK_WHY_IT_WORKS,
                contentJson: defaultKitContent,
                isGenerated: false,
                updatedAt: now
            };
            const res = await api.createProjectHook(projectId, hookData);
            await loadHooksData(res?.id);
            await fetchGlobalHookCount();
            setActiveTab('generated');
            setCurrentPage(1);
            
            alert("¡Gancho manual creado!");
        } catch (e: any) {
            alert("Error al crear gancho: " + e.message);
        } finally {
            setSaving(false);
        }
    }
  };

  const handleDeleteHook = async () => {
    if (!isRealAdmin) {
      setShowRestrictionModal(true);
      return;
    }

    if (window.confirm("¿Deseas eliminar este hook? No se puede recuperar")) {
        setSaving(true);
        try {
            await api.deleteProjectHook(currentHook.id);
            await loadHooksData();
            await fetchGlobalHookCount();
            setActiveHook(0);
            setActiveLibraryHook(0);
            alert("Gancho eliminado correctamente.");
        } catch (e: any) {
            alert("Error al eliminar: " + e.message);
        } finally {
            setSaving(false);
        }
    }
  };

  const [copiedField, setCopiedField] = useState<string | null>(null);

  const handleCopyField = (text: string, fieldId: string) => {
    if (!text || text.trim() === '') return;
    try {
      navigator.clipboard.writeText(text);
      setCopiedField(fieldId);
      setTimeout(() => {
        setCopiedField(prev => (prev === fieldId ? null : prev));
      }, 2500);
    } catch (e) {
      console.error("Error al copiar al portapapeles:", e);
    }
  };

  const handleCopy = (text: string, fieldId = 'general') => {
    handleCopyField(text, fieldId);
  };

  const maxHooks = planLimits?.maxHooks || user?.maxHooks || 0;
  // Conteo global de ganchos usados en la cuenta (bolsa global compartida entre todos los proyectos)
  const totalUsedHooks = globalHookCount !== null 
    ? globalHookCount 
    : (typeof hookCount === 'number' ? hookCount : hooks.filter(h => h.isGenerated || (h as any).isUnlocked).length);
  const isLimitReached = !isRealAdmin && totalUsedHooks >= maxHooks;
  const usagePercent = maxHooks > 0 ? Math.min(100, (totalUsedHooks / maxHooks) * 100) : 0;
  
  let progressColor = "bg-orange-500";
  if (usagePercent >= 100) progressColor = isRealAdmin ? "bg-orange-500" : "bg-red-500";

  return (
    <div className="space-y-6 text-left animate-in fade-in duration-500">
      <style>{`
        @keyframes loading-shine {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
        .animate-loading-shine {
          animation: loading-shine 2s infinite;
        }
      `}</style>
      
      {/* Div agrupador para encabezado y video */}
      {!overrideProjectId && (
        <div className="space-y-6">
            {/* --- HEADER CARD --- */}
            <StepHeaderCard
                sectionKey="hooks"
                totalSteps={totalSteps}
                stageNumber={2}
                categoryTitle="Reels Magnéticos"
                title={<>Video Reels <span className="text-[#FF5A1F]">de Atracción</span></>}
                description="Crea videos con hooks de atracción para captar la atención desde los primeros segundos, despertar interés y llevar más personas hacia tu oferta."
            />

            {/* --- VIDEO TUTORIAL --- */}
            <div className="bg-[#0B1120] border border-slate-800 rounded-2xl p-6 sm:p-8 space-y-8 shadow-xl">
                <StepVideoContainer 
                    sectionKey="hooks"
                    videoUrl="https://www.youtube.com/embed/bTV5aFTchJ8?rel=0&controls=1&showinfo=0"
                    title="Video Tutorial Hooks"
                />
            </div>
        </div>
      )}

      {generationStatus === 'generating' && (
        <div className="fixed inset-0 z-[300] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 !mt-0">
            <div className="bg-[#0B0B0B] border border-white/5 rounded-[2.5rem] w-full max-w-xl p-12 text-center shadow-2xl animate-in fade-in duration-500 flex flex-col items-center space-y-10">
                {/* Icono de la varita con efecto de brillo */}
                <div className="relative">
                    <div className="absolute inset-0 bg-orange-500/20 blur-2xl rounded-full"></div>
                    <div className="relative w-24 h-24 bg-gray-900 rounded-[2rem] flex items-center justify-center border border-orange-500/30 shadow-2xl shadow-orange-500/10">
                        <Wand2 className="w-12 h-12 text-orange-400 animate-pulse" />
                    </div>
                </div>

                {/* Texto de generación en negrita y profesional */}
                <div className="text-center space-y-3">
                    <h3 className="text-2xl md:text-3xl font-black text-white leading-tight max-w-2xl mx-auto">
                        Redactando tu Kit de Contenido
                    </h3>
                    <p className="text-orange-400/80 font-bold text-sm uppercase tracking-[0.2em] animate-pulse">
                        {loadingMessages[loadingStep]}
                    </p>
                </div>

                {/* Badge de advertencia resaltado en amarillo */}
                <div className="px-6 py-3 bg-amber-950/40 border-2 border-amber-400/80 rounded-2xl shadow-[0_0_25px_rgba(251,191,36,0.25)] flex items-center justify-center gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
                    <p className="text-amber-300 font-extrabold text-xs sm:text-sm tracking-wide uppercase text-center">
                        No cierres esta ventana mientras terminamos de generar tus reels
                    </p>
                </div>

                {/* Sección de contador con degradado oscuro */}
                <div className="w-full max-w-md bg-gradient-to-br from-gray-900 to-black p-8 rounded-[2.5rem] border border-white/5 shadow-2xl text-center space-y-4">
                    <p className="text-gray-400 font-bold uppercase tracking-widest text-xs">Tu kit estará listo en:</p>
                    <div className="text-white font-mono text-6xl font-black tracking-tighter">
                        {Math.floor(Math.max(0, 90 - secondsElapsed) / 60).toString().padStart(2, '0')}:{(Math.max(0, 90 - secondsElapsed) % 60).toString().padStart(2, '0')}
                    </div>
                </div>

                {/* Barra de progreso profesional */}
                <div className="w-full max-w-xl space-y-4">
                    <div className="flex justify-between text-[11px] font-black text-gray-500 uppercase tracking-widest px-1">
                        <span>Psicología de Atracción</span>
                        <span>{Math.round(progress)}%</span>
                    </div>
                    <div className="w-full h-8 bg-gray-900 rounded-full overflow-hidden border border-white/5 shadow-inner relative">
                        <div 
                            className="h-full bg-gradient-to-r from-orange-600 to-amber-400 transition-all duration-300 ease-out shadow-[0_0_20px_rgba(234,88,12,0.3)] relative"
                            style={{ width: `${progress}%` }}
                        >
                            <div className="absolute top-0 left-0 h-full w-full bg-gradient-to-r from-transparent via-white/20 to-transparent animate-loading-shine"></div>
                        </div>
                    </div>
                </div>

                <p className="text-gray-500 font-medium text-[10px] uppercase tracking-widest">Sincronizando con tu estrategia Maestra...</p>
            </div>
        </div>
      )}

      {generationStatus === 'success' && (
        <div className="fixed inset-0 z-[400] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-500 !mt-0">
            <div className="bg-[#0B0B0B] border border-white/10 rounded-[2.5rem] w-full max-w-xl p-12 text-center shadow-2xl animate-in zoom-in-95 duration-500 flex flex-col items-center space-y-8 relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-1.5 bg-gradient-to-r from-emerald-600 via-emerald-400 to-emerald-600"></div>
                
                <div className="w-24 h-24 bg-emerald-500/10 text-emerald-500 rounded-[2rem] flex items-center justify-center border border-emerald-500/20 shadow-lg shadow-emerald-900/10">
                    <CheckCircle2 className="w-12 h-12" />
                </div>
                
                <div className="space-y-4">
                    <h3 className="text-3xl font-black text-white uppercase tracking-tight leading-tight">¡Video Hook Desbloqueado Correctamente!</h3>
                    <p className="text-gray-400 text-lg font-medium leading-relaxed max-w-lg mx-auto">
                        Tu Video Hook, guión y descripción de anuncios y están listos para ser utilizados.
                    </p>
                </div>

                <div className="w-full max-w-sm pt-4">
                    <button 
                        onClick={() => setGenerationStatus('idle')}
                        className="w-full py-6 bg-orange-600 hover:bg-orange-500 text-white font-black text-xl uppercase tracking-[0.2em] rounded-2xl transition-all shadow-[0_20px_50px_rgba(234,88,12,0.3)] transform hover:scale-105 active:scale-95 flex items-center justify-center gap-4 group"
                    >
                        Ver Hook Desbloqueado <ArrowRight className="w-6 h-6 group-hover:translate-x-2 transition-transform" />
                    </button>
                    <p className="text-gray-600 text-[10px] font-black uppercase tracking-widest mt-6 flex items-center justify-center gap-2">
                        <Shield className="w-3 h-3" /> Acceso Instantáneo Desbloqueado
                    </p>
                </div>
            </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* LISTADO DE HOOKS */}
        <div id="psd-hook-list-col" className="lg:col-span-5 space-y-6 lg:sticky lg:top-24 lg:self-start">
          <div className="bg-[#111] p-6 rounded-[2.5rem] border border-white/5 flex flex-col shadow-xl">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-orange-900/30 rounded-lg text-orange-400 border border-orange-900/50">
                  <Target className="w-6 h-6" />
                </div>
                <div>
                  <h4 className="text-xl font-bold text-white">Video Reels de Atracción</h4>
                </div>
              </div>
              {isRealAdmin && (
                <div className="flex gap-2">
                  <button 
                      onClick={handleCreateManualHook}
                      disabled={saving}
                      className="p-2 bg-[#FF5A1F]/10 border border-[#FF5A1F]/20 text-[#FF5A1F] rounded-xl hover:bg-[#FF5A1F] hover:text-white transition-all group"
                      title="Añadir Manualmente"
                  >
                      {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Plus className="w-5 h-5" />}
                  </button>
                </div>
              )}
            </div>

            {/* Barra de Progreso de Hooks */}
            <div className="w-full mb-6">
              <div className="bg-black/30 backdrop-blur-md rounded-xl p-4 border border-white/10 w-full shadow-inner">
                <div className="flex justify-between items-center mb-2 text-sm">
                  <span className="text-gray-300 font-medium text-[1rem] leading-[2rem]">Reels Desbloqueados</span>
                  <span className="text-white font-bold">{isRealAdmin ? '∞' : `${totalUsedHooks} / ${maxHooks}`}</span>
                </div>
                <div className="w-full bg-gray-700 h-2.5 rounded-full overflow-hidden shadow-inner">
                  <div className={`h-full transition-all duration-1000 ease-out shadow-lg ${progressColor}`} style={{ width: `${isRealAdmin ? (totalUsedHooks > 0 ? 100 : 0) : usagePercent}%` }}></div>
                </div>
                {!isRealAdmin && formattedRenewalDate && (
                  <div className="flex justify-between items-center mt-3 pt-2.5 border-t border-white/5 text-xs text-gray-400">
                    <span className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-orange-400 inline-block animate-pulse"></span>
                      Renovación de créditos:
                    </span>
                    <span className="text-orange-300 font-semibold">{formattedRenewalDate}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Buscador de Hooks */}
            <div className="relative mb-4">
                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    {isSearchingLibraryHooks ? (
                        <Loader2 className="h-4 w-4 text-orange-400 animate-spin" />
                    ) : (
                        <Search className="h-4 w-4 text-gray-500" />
                    )}
                </div>
                <input
                    type="text"
                    placeholder={activeTab === 'library' ? "Buscar Hooks en toda la base de datos..." : "Buscar Hooks por título..."}
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="block w-full pl-11 pr-4 py-3 bg-black/40 border border-white/10 rounded-xl text-sm text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-orange-500/50 focus:border-orange-500/50 transition-all"
                />
                {searchTerm && (
                    <button 
                        onClick={() => setSearchTerm('')}
                        className="absolute inset-y-0 right-0 pr-4 flex items-center text-gray-500 hover:text-white transition-colors"
                    >
                        <X className="h-4 w-4" />
                    </button>
                )}
            </div>

            {/* Badge informativo de resultados de búsqueda en base de datos */}
            {searchTerm.trim() !== '' && activeTab === 'library' && !isSearchingLibraryHooks && (
                <div className="mb-4 px-3 py-1.5 bg-orange-500/10 border border-orange-500/20 rounded-lg flex items-center justify-between text-xs text-orange-300">
                    <span>Resultados en base de datos: <strong>{filteredHooks.length}</strong></span>
                    <span className="text-[10px] text-gray-400">Búsqueda global</span>
                </div>
            )}

            {/* Selector de Pestañas */}
            <div className="flex bg-black/40 p-1 rounded-xl border border-white/5 mb-6">
              {hooks.filter(h => isRealAdmin ? (h.isGenerated || (h as any).isUnlocked) : h.isGenerated).length === 0 ? (
                <>
                  <button 
                    onClick={() => { setActiveTab('library'); setActiveLibraryHook(0); setCurrentPage(1); }}
                    className={`flex-1 py-2 px-4 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'library' ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-900/40' : 'text-gray-500 hover:text-white'}`}
                  >
                    Biblioteca de Hooks
                  </button>
                  <button 
                    onClick={() => { setActiveTab('generated'); setActiveHook(0); setCurrentPage(1); }}
                    className={`flex-1 py-2 px-4 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'generated' ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-900/40' : 'text-gray-500 hover:text-white'}`}
                  >
                    Hooks Creados
                  </button>
                </>
              ) : (
                <>
                  <button 
                    onClick={() => { setActiveTab('generated'); setActiveHook(0); setCurrentPage(1); }}
                    className={`flex-1 py-2 px-4 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'generated' ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-900/40' : 'text-gray-500 hover:text-white'}`}
                  >
                    Hooks Creados
                  </button>
                  <button 
                    onClick={() => { setActiveTab('library'); setActiveLibraryHook(0); setCurrentPage(1); }}
                    className={`flex-1 py-2 px-4 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'library' ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-900/40' : 'text-gray-500 hover:text-white'}`}
                  >
                    Biblioteca de Hooks
                  </button>
                </>
              )}
            </div>
            
            <div className="space-y-4">
              {isRealAdmin && activeTab === 'library' && !loadingLibrary && displayLibraryHooks.length > 0 && (
                <div className="px-1 pb-1">
                  <span className="text-orange-500/70 text-[10px] font-bold uppercase tracking-widest">
                    {displayLibraryHooks.length} Hooks en la biblioteca
                  </span>
                </div>
              )}
              {(activeTab === 'library' ? (loadingLibrary || isSearchingLibraryHooks) : loadingHooks) ? (
                <div className="flex flex-col items-center justify-center py-12 space-y-3 bg-black/20 rounded-xl border border-white/5">
                  <Loader2 className="w-6 h-6 text-orange-400 animate-spin" />
                  <p className="text-xs text-gray-400">Buscando en toda la base de datos...</p>
                </div>
              ) : paginatedHooks.length > 0 ? (
                paginatedHooks.map((hook: ProjectHook, idxInPage: number) => {
                  const globalIdx = (currentPage - 1) * itemsPerPage + idxInPage;
                  const isCardSelected = activeTab === 'library' ? activeLibraryHook === idxInPage : activeHook === globalIdx;
                  const isUnlocked = (hook as any).isUnlocked || activeTab === 'generated';
                  const isGenerated = hook.isGenerated;
                  const isHookActive = hook.isActive !== false && (hook.isActive as any) !== 0;

                  return (
                    <div 
                      key={hook.id || `hook-${idxInPage}`}
                      onClick={() => {
                        if (activeTab === 'library') {
                          setActiveLibraryHook(idxInPage);
                        } else {
                          setActiveHook(globalIdx);
                        }
                        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                          document.getElementById('psd-hook-detail-col')?.scrollIntoView({ behavior: 'smooth' });
                        }
                      }}
                      className={`w-full text-left p-4 rounded-xl border transition-all group cursor-pointer flex items-center justify-between gap-3 relative overflow-hidden ${
                        isCardSelected 
                          ? (activeTab === 'library' ? 'bg-orange-900/40 border-orange-500/50' : 'bg-emerald-900/40 border-emerald-500/50') 
                          : 'bg-black/20 border-gray-800 hover:border-gray-700'
                      } ${isCardSelected ? 'translate-x-2' : ''} ${(!isRealAdmin && !isUnlocked && (hook as any).masterHookId) ? 'opacity-60 grayscale' : ''}`}
                    >
                      <div className="flex-1">
                        <h4 className={`text-white text-[1.2rem] leading-[1.8rem] font-light ${
                          isCardSelected 
                            ? (activeTab === 'library' ? 'text-orange-300' : 'text-emerald-300') 
                            : 'text-white group-hover:text-white'
                        } flex items-center gap-2`}>
                            {!isRealAdmin && !isUnlocked && <Lock className="w-4 h-4 text-gray-500" />}
                            {isRealAdmin && `${getHookNumericId(hook) || String(hook.id).replace('available-', '')} - `}{hook.title}
                        </h4>
                        {isGenerated && activeTab === 'generated' && (
                          <span className="text-[10px] text-emerald-500/60 font-medium uppercase tracking-wider">
                            {isRealAdmin ? (
                              <>Creado: {formatRelativeTime((hook as any).createdAt || (hook as any).updatedAt)}</>
                            ) : (
                              <>Desbloqueado: {formatRelativeTime((hook as any).unlockedAt || (hook as any).unlocked_at || (hook as any).createdAt || (hook as any).updatedAt)}</>
                            )}
                          </span>
                        )}
                      </div>
                      <div 
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isRealAdmin) {
                            handleUpdateMessage('isActive', !isHookActive, hook.id);
                          }
                        }}
                        title={isRealAdmin ? (isHookActive ? "Hook habilitado (clic para deshabilitar)" : "Hook inhabilitado (clic para habilitar)") : undefined}
                        className={`w-7 h-7 rounded-full border-2 flex items-center justify-center transition-all duration-300 grayscale-0 ${
                          isHookActive
                            ? 'bg-emerald-500 border-emerald-500 text-white shadow-md shadow-emerald-500/20'
                            : 'border-zinc-600 bg-zinc-900/80 hover:border-zinc-400 text-transparent'
                        } ${isRealAdmin ? 'cursor-pointer hover:scale-110 active:scale-95' : ''}`}>
                        <Check className={`w-4 h-4 font-bold stroke-[3] transition-opacity ${isHookActive ? 'text-white opacity-100' : 'opacity-0'}`} />
                      </div>
                    </div>
                  );
                })
              ) : searchTerm.trim() ? (
                <div className="text-center py-10 px-4 bg-black/20 rounded-xl border border-white/5 space-y-2">
                  <Search className="w-8 h-8 text-gray-500 mx-auto opacity-50" />
                  <p className="text-sm text-gray-300 font-medium">No se encontraron hooks</p>
                  <p className="text-xs text-gray-500">No encontramos coincidencias para "{searchTerm}" en la base de datos.</p>
                </div>
              ) : (
                <div className="py-10 text-center text-gray-500 italic">No hay ganchos disponibles.</div>
              )}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between mt-6 pt-6 border-t border-gray-800">
                <button 
                  disabled={currentPage === 1} 
                  onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))} 
                  className="p-2 rounded-lg bg-black/40 border border-white/5 text-gray-500 hover:text-orange-400 disabled:opacity-20 transition-all cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">
                  Pág. <span className="text-white">{currentPage}</span> de <span className="text-white">{totalPages}</span>
                </span>
                <button 
                  disabled={currentPage === totalPages} 
                  onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))} 
                  className="p-2 rounded-lg bg-black/40 border border-white/5 text-gray-500 hover:text-orange-400 disabled:opacity-20 transition-all cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>
            )}

            {activeTab === 'generated' && (
              <button 
                onClick={() => { setActiveTab('library'); setActiveLibraryHook(0); setCurrentPage(1); }}
                className="w-full mt-6 py-5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-black text-sm uppercase tracking-widest transition-all flex items-center justify-center gap-2 shadow-lg shadow-orange-950/20 cursor-pointer"
              >
                <span>CREAR MÁS HOOKS</span>
                <ArrowRight className="w-4 h-4 stroke-[3]" />
              </button>
            )}
          </div>
        </div>

        {/* DETALLE Y RESULTADO */}
        <div id="psd-hook-detail-col" className="lg:col-span-7 space-y-8 scroll-mt-24">
            <div className="lg:hidden flex items-center justify-between pb-2">
                <button 
                    type="button"
                    onClick={() => document.getElementById('psd-hook-list-col')?.scrollIntoView({ behavior: 'smooth' })}
                    className="text-xs text-[#FF5A1F] hover:underline flex items-center gap-1 font-bold cursor-pointer"
                >
                    <ChevronLeft className="w-4 h-4" /> Volver a la lista de Hooks
                </button>
            </div>
            {/* VISTA DE GANCHO BLOQUEADO */}
            {!isCurrentUnlocked && currentHook.id && !isRealAdmin && (
                <div className="bg-gradient-to-br from-gray-900 via-gray-900 to-orange-900/10 border border-gray-800 rounded-[2.5rem] p-8 md:p-12 flex flex-col items-center text-center relative overflow-hidden shadow-2xl animate-in zoom-in-95">
                    <div className="absolute top-0 right-0 p-10 opacity-5 pointer-events-none"><Lock className="w-40 h-40 text-orange-500" /></div>
                    
                    <div className="w-full text-left mb-8">
                      <h3 className="text-white mb-6 font-medium tracking-tight" style={{ fontSize: '1.6rem', lineHeight: '2.2rem' }}>{currentHook.title}</h3>
                      
                      <div className="bg-orange-500/5 rounded-2xl p-6 border border-orange-500/20 backdrop-blur-sm mb-8 text-left">
                        <div className="flex items-center gap-2 mb-3">
                          <Brain className="w-5 h-5 text-orange-400" />
                          <span className="text-white font-bold text-xs uppercase tracking-widest">¿Por qué funciona?</span>
                        </div>
                        <p className="text-zinc-200 text-xs md:text-sm leading-relaxed font-normal">
                          {getSingleStrategyText((currentHook as any).psychological_strategy || currentHook.psychologicalStrategy).text}
                        </p>
                      </div>
                    </div>

                    <div className="w-20 h-20 bg-orange-500/10 rounded-2xl flex items-center justify-center mb-6 border border-orange-500/20 shadow-lg animate-pulse">
                        <Lock className="w-10 h-10 text-orange-500" />
                    </div>

                    <h4 className="text-2xl font-black text-white mb-2 uppercase tracking-tight">Hooks Disponibles para Desbloquear</h4>
                    <p className="text-white font-medium leading-relaxed max-w-md mx-auto mb-10" style={{ fontSize: '1.1rem' }}>Nuestro sistema ha generado este Hook de Atracción por ti. Haz clic en Desbloquear para ver todo el contenido.</p>

                    <button 
                        onClick={isLimitReached ? () => setShowLockModal(true) : handleUnlockSingle}
                        disabled={unlockingSingle}
                        className={`w-full py-5 rounded-2xl ${isLimitReached ? 'bg-gradient-to-r from-[#FF5D1E] to-orange-600 hover:brightness-110' : 'bg-orange-600 hover:bg-orange-500'} text-white font-black text-xl uppercase tracking-widest shadow-xl transition-all transform hover:scale-[1.02] flex items-center justify-center gap-3 group disabled:opacity-70 cursor-pointer`}
                    >
                        {unlockingSingle ? (
                            <Loader2 className="w-6 h-6 animate-spin" />
                        ) : isLimitReached ? (
                            <Crown className="w-6 h-6 fill-current text-white animate-pulse" />
                        ) : (
                            <Unlock className="w-6 h-6 group-hover:rotate-12 transition-transform" />
                        )}
                        {unlockingSingle ? 'Desbloqueando...' : isLimitReached ? 'Actualizar a PRO 👑' : 'Desbloquear Hook'}
                    </button>
                    
                    <div className="mt-8 flex items-center gap-3 text-[10px] font-black text-gray-600 uppercase tracking-widest">
                        <Shield className="w-3 h-3" /> Acceso Instantáneo tras Desbloqueo
                    </div>
                </div>
            )}

            {/* VISTA COMPLETA IMAGEN 1 (Actualizada según requerimientos) */}
            {isCurrentUnlocked && currentHook.id && (
                <div className="bg-[#08080c] border border-white/10 rounded-[24px] p-6 md:p-8 space-y-6 shadow-2xl mb-8 text-left">
                    {/* Header Card (Ficha de la Imagen 1) */}
                    <div className="bg-[#0c0c11]/80 border border-white/10 p-5 md:p-6 rounded-[20px] flex flex-col justify-between gap-4 shadow-2xl">
                        <div className="space-y-2 text-left">
                            <div className="flex items-center justify-between w-full">
                                <span className="text-[10px] md:text-xs font-black tracking-widest text-[#FF5D1E] uppercase">
                                    VIDEO HOOK #{currentHook.id || (activeTab === 'library' ? activeLibraryHook : activeHook) + 1}
                                </span>
                                <button
                                    onClick={() => {
                                        if (!isRealAdmin) {
                                            setShowRestrictionModal(true);
                                        } else {
                                            setShowDeleteConfirm(true);
                                        }
                                    }}
                                    className="text-[10px] md:text-xs font-black text-red-500 hover:text-red-400 bg-red-500/10 hover:bg-red-500/20 px-3 py-1.5 rounded-full border border-red-500/30 transition-all cursor-pointer flex items-center gap-1.5 uppercase shrink-0"
                                    title="Eliminar Hook completo"
                                >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Eliminar Hook</span>
                                </button>
                            </div>
                            {isRealAdmin && isEditingTitle ? (
                                <div className="w-full max-w-3xl my-1">
                                    <input
                                        autoFocus
                                        type="text"
                                        value={localTitle}
                                        onChange={(e) => setLocalTitle(e.target.value)}
                                        onBlur={() => { handleUpdateMessage('title', localTitle); setIsEditingTitle(false); }}
                                        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                                        className="w-full bg-black/80 border border-orange-500 rounded-xl px-4 py-2 text-white font-bold text-sm sm:text-base md:text-lg outline-none transition-all shadow-inner"
                                    />
                                </div>
                            ) : (
                                <div className="relative group/maintitle max-w-3xl">
                                    <h2
                                        onClick={() => isRealAdmin && setIsEditingTitle(true)}
                                        className={`text-sm sm:text-base md:text-lg font-bold text-white tracking-tight leading-relaxed flex items-center gap-2 ${
                                            isRealAdmin ? 'cursor-pointer hover:text-orange-400 transition-colors' : ''
                                        }`}
                                    >
                                        <span>{localTitle || currentHook.title || ""}</span>
                                        {isRealAdmin && (
                                            <span className="opacity-0 group-hover/maintitle:opacity-100 transition-opacity text-[10px] font-medium text-orange-400 bg-orange-500/10 border border-orange-500/20 px-2 py-0.5 rounded shrink-0">
                                                Editar
                                            </span>
                                        )}
                                    </h2>
                                </div>
                            )}
                            <div className="pt-2 flex flex-wrap items-center justify-end gap-2.5 w-full">
                                {hasScript && (
                                    <button
                                        onClick={() => {
                                            const copyText = currentKit?.script || localTitle || currentHook.title || "";
                                            handleCopyField(copyText, 'script_top');
                                        }}
                                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-sm ml-auto ${
                                            copiedField === 'script_top'
                                                ? 'bg-emerald-600 text-white border border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                                                : 'bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 hover:text-white'
                                        }`}
                                    >
                                        {copiedField === 'script_top' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                                        <span>{copiedField === 'script_top' ? '¡Guión Copiado!' : 'Copiar Guion'}</span>
                                    </button>
                                )}
                                <button
                                    onClick={handleDownloadVideo}
                                    disabled={!hasVideoUrl}
                                    title={!hasVideoUrl ? "Sin URL de video configurada" : "Descargar video"}
                                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#FF5D1E] to-orange-600 hover:brightness-110 text-white text-xs font-bold transition-all shadow-[0_2px_8px_rgba(255,93,30,0.25)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:brightness-100 disabled:shadow-none ${!hasScript ? 'ml-auto' : ''}`}
                                >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>Descargar video</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Tabs Row de Imagen 1 */}
                    <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-white/[0.08]">
                        {["Hook", "Guion del Hook", "Publicacion y CTA"]
                            .filter((tab) => {
                                if (tab === "Guion del Hook") return isRealAdmin || hasScript;
                                if (tab === "Publicacion y CTA") return isRealAdmin || hasPublicationTab;
                                return true;
                            })
                            .map((tab) => {
                                const isActive = activeHookTabImage1 === tab;
                                return (
                                    <button
                                        key={tab}
                                        onClick={() => setActiveHookTabImage1(tab as any)}
                                        className={`px-4 py-2 text-xs md:text-sm font-bold whitespace-nowrap border-b-2 transition-all cursor-pointer duration-200 tracking-wide ${
                                            isActive
                                                ? "border-[#FF5D1E] text-[#FF5D1E]"
                                                : "border-transparent text-zinc-400 hover:text-white"
                                        }`}
                                    >
                                        {tab}
                                    </button>
                                );
                            })}
                    </div>

                    {/* Content Box de Imagen 1 */}
                    <div className="pt-2">
                        {activeHookTabImage1 === "Hook" && (
                            <div className="p-6 md:p-8 bg-[#0c0c11]/90 border border-white/[0.06] rounded-[24px] text-left space-y-6">
                                <div className="flex flex-col md:flex-row gap-6 items-start">
                                    {/* Left: Video Thumbnail */}
                                    {(() => {
                                        const videoUrl = currentKit?.downloadUrl || currentKit?.videoUrl || "";
                                        const driveMatch = videoUrl.match(/(?:file\/d\/|id=)([\w-]+)/);
                                        const driveId = driveMatch ? driveMatch[1] : null;
                                        
                                        let thumbUrl = "https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?q=80&w=600&auto=format&fit=crop";
                                        if (driveId) {
                                            thumbUrl = `https://drive.google.com/thumbnail?id=${driveId}&sz=w800`;
                                        } else {
                                            const ytMatch = videoUrl.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i);
                                            if (ytMatch && ytMatch[1]) {
                                                thumbUrl = `https://img.youtube.com/vi/${ytMatch[1]}/hqdefault.jpg`;
                                            }
                                        }

                                        return (
                                            <div className="w-[140px] h-[190px] md:w-[160px] md:h-[220px] rounded-2xl bg-zinc-900 border border-white/10 relative overflow-hidden shrink-0 shadow-md">
                                                <img
                                                    src={thumbUrl}
                                                    alt="Hook aesthetic content thumbnail"
                                                    className="w-full h-full object-cover"
                                                    referrerPolicy="no-referrer"
                                                    onError={(e) => {
                                                        (e.currentTarget as HTMLImageElement).src = "https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?q=80&w=600&auto=format&fit=crop";
                                                    }}
                                                />
                                                <div className="absolute inset-0 bg-black/20" />
                                                <div className="absolute inset-0 flex items-center justify-center">
                                                    <button 
                                                        onClick={() => {
                                                            if (videoUrl) {
                                                                window.open(videoUrl, "_blank", "noopener,noreferrer");
                                                            } else {
                                                                alert("No hay URL de video configurada aún.");
                                                            }
                                                        }}
                                                        title={videoUrl ? "Ver / Reproducir Video" : "Sin URL de video"}
                                                        className="w-12 h-12 rounded-full border border-white bg-black/10 backdrop-blur-sm flex items-center justify-center text-white shadow-lg cursor-pointer hover:scale-105 transition-transform"
                                                    >
                                                        <Play className="w-5 h-5 fill-white stroke-none ml-0.5" />
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {/* Right: Info */}
                                    <div className="flex-1 space-y-5">
                                        <div className="pl-4 border-l-2 border-[#FF5D1E] space-y-1 text-left">
                                            <span className="text-xs text-zinc-400 font-medium">Primeros 3 segundos</span>
                                            <p className="italic text-zinc-100 font-medium text-sm md:text-base leading-relaxed">
                                                {localTitle || currentHook.title || ""}
                                            </p>
                                        </div>

                                        <div className="border-t border-white/[0.06] pt-5 text-left">
                                            <div className="flex items-center justify-between mb-3">
                                                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                                    <Brain className="w-4 h-4 text-[#FF5D1E]" />
                                                    <span>¿Por qué funciona?</span>
                                                </h4>
                                                {isRealAdmin && (
                                                    <span className={`text-[10px] font-extrabold tracking-wider uppercase px-2.5 py-0.5 rounded-full border ${
                                                        getSingleStrategyText(localStrategy || (currentHook as any).psychological_strategy || currentHook.psychologicalStrategy).isCustom
                                                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                                                            : 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                                                    }`}>
                                                        {getSingleStrategyText(localStrategy || (currentHook as any).psychological_strategy || currentHook.psychologicalStrategy).isCustom
                                                            ? '🟢 Texto personalizado'
                                                            : '🟡 Usando plantilla predeterminada'}
                                                    </span>
                                                )}
                                            </div>

                                            {isRealAdmin ? (
                                                <div className="space-y-2">
                                                    <textarea
                                                        value={localStrategy}
                                                        onChange={(e) => {
                                                            setLocalStrategy(e.target.value);
                                                        }}
                                                        onBlur={() => {
                                                            handleUpdateMessage('psychological_strategy', localStrategy);
                                                        }}
                                                        rows={3}
                                                        className="w-full bg-black/60 border border-white/10 rounded-xl p-3 text-zinc-100 text-xs md:text-sm font-normal outline-none focus:border-[#FF5D1E] focus:ring-1 focus:ring-[#FF5D1E] transition-all resize-y"
                                                        placeholder="Escribe la explicación de por qué funciona este hook..."
                                                    />
                                                    <p className="text-[11px] text-zinc-400">
                                                        Puedes personalizar este texto. Si lo dejas vacío, los usuarios verán la plantilla predeterminada.
                                                    </p>
                                                </div>
                                            ) : (
                                                <div className="bg-black/30 border border-white/5 rounded-xl p-3.5 text-zinc-200 text-xs md:text-sm leading-relaxed font-normal">
                                                    {getSingleStrategyText(localStrategy || (currentHook as any).psychological_strategy || currentHook.psychologicalStrategy).text}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>


                                {/* Campo URL de Video para Administrador */}
                                {isRealAdmin && (
                                    <div className="pt-4 border-t border-white/[0.06] space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[10px] text-[#FF5D1E] font-black uppercase tracking-widest flex items-center gap-1.5 ml-1">
                                                <Video className="w-3.5 h-3.5 text-[#FF5D1E]" />
                                                <span>URL del Video a Descargar (Solo Admin)</span>
                                            </label>
                                            {savedVideoUrlFeedback && (
                                                <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-1 animate-pulse">
                                                    <Check className="w-3 h-3 stroke-[3]" />
                                                    ¡Guardado en base de datos!
                                                </span>
                                            )}
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <div className="flex-1 flex items-center gap-2 bg-black/60 border border-white/10 rounded-xl px-3.5 py-2.5 focus-within:border-[#FF5D1E] transition-all">
                                                <input 
                                                    type="text"
                                                    value={localVideoUrl}
                                                    onChange={(e) => {
                                                        setLocalVideoUrl(e.target.value);
                                                        setSavedVideoUrlFeedback(false);
                                                    }}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') {
                                                            e.preventDefault();
                                                            handleSaveVideoUrl();
                                                        }
                                                    }}
                                                    onBlur={() => {
                                                        const currentSaved = (currentKit?.downloadUrl || currentKit?.videoUrl || '').trim();
                                                        if (localVideoUrl.trim() !== currentSaved) {
                                                            handleSaveVideoUrl();
                                                        }
                                                    }}
                                                    placeholder="https://drive.google.com/... o enlace de video"
                                                    className="w-full bg-transparent text-white text-xs md:text-sm font-mono outline-none"
                                                />
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => handleSaveVideoUrl()}
                                                disabled={savingVideoUrl || localVideoUrl.trim() === (currentKit?.downloadUrl || currentKit?.videoUrl || '').trim()}
                                                className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-md ${
                                                    localVideoUrl.trim() !== (currentKit?.downloadUrl || currentKit?.videoUrl || '').trim()
                                                        ? 'bg-[#FF5D1E] hover:bg-orange-600 text-white cursor-pointer hover:scale-105 active:scale-95'
                                                        : 'bg-zinc-800 text-zinc-500 cursor-default'
                                                } disabled:opacity-50`}
                                                title={localVideoUrl.trim() !== (currentKit?.downloadUrl || currentKit?.videoUrl || '').trim() ? "Guardar URL en la base de datos" : "Sin cambios por guardar"}
                                            >
                                                {savingVideoUrl ? (
                                                    <>
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                                                        <span>Guardando...</span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <Check className="w-3.5 h-3.5" />
                                                        <span>Guardar</span>
                                                    </>
                                                )}
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {/* Botones Grandes de Acción de Abajo */}
                                <div className={`grid grid-cols-1 ${hasScript ? 'sm:grid-cols-2' : ''} gap-3 pt-5 border-t border-white/[0.08]`}>
                                    {hasScript && (
                                        <button
                                            onClick={() => {
                                                const copyText = currentKit?.script || localTitle || currentHook.title || "";
                                                handleCopyField(copyText, 'script_bottom');
                                            }}
                                            className={`w-full py-3.5 px-5 rounded-xl border text-sm md:text-base font-bold flex items-center justify-center gap-2.5 transition-all cursor-pointer shadow-md hover:scale-[1.01] ${
                                                copiedField === 'script_bottom'
                                                    ? 'bg-emerald-600 text-white border-emerald-400 shadow-[0_0_14px_rgba(16,185,129,0.35)]'
                                                    : 'bg-zinc-800 hover:bg-zinc-700 border-white/15 text-white'
                                            }`}
                                        >
                                            {copiedField === 'script_bottom' ? <Check className="w-4 h-4 text-white" /> : <Copy className="w-4 h-4 text-zinc-300" />}
                                            <span>{copiedField === 'script_bottom' ? '¡Guión Copiado!' : 'Copiar Guion'}</span>
                                        </button>
                                    )}
                                    <button
                                        onClick={handleDownloadVideo}
                                        disabled={!hasVideoUrl}
                                        title={!hasVideoUrl ? "Sin URL de video configurada" : "Descargar video"}
                                        className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-[#FF5D1E] to-orange-600 hover:brightness-110 text-white text-sm md:text-base font-black flex items-center justify-center gap-2.5 transition-all cursor-pointer shadow-[0_4px_16px_rgba(255,93,30,0.3)] hover:scale-[1.01] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:scale-100 disabled:hover:brightness-100 disabled:shadow-none"
                                    >
                                        <Download className="w-4.5 h-4.5" />
                                        <span>Descargar video</span>
                                    </button>
                                </div>
                            </div>
                        )}

                        {activeHookTabImage1 === "Guion del Hook" && (
                            <div className="p-6 md:p-8 bg-[#0c0c11]/90 border border-white/[0.06] rounded-[24px] text-left space-y-5">
                                <div className="flex items-center justify-between">
                                    <h4 className="text-sm font-bold text-white uppercase tracking-wider">GUION DE VIDEO</h4>
                                    {isRealAdmin && (
                                        !isEditingScript ? (
                                            <button 
                                                onClick={() => {
                                                    setTempScript(currentKit.script || "");
                                                    setIsEditingScript(true);
                                                }}
                                                className="text-xs font-black text-[#FF5D1E] uppercase bg-[#FF5D1E]/10 px-3.5 py-1.5 rounded-lg border border-[#FF5D1E]/30 flex items-center gap-1.5 hover:bg-[#FF5D1E]/20 transition-all cursor-pointer"
                                            >
                                                <PenTool className="w-3.5 h-3.5 text-[#FF5D1E]" />
                                                <span>Editar Guion (Admin)</span>
                                            </button>
                                        ) : (
                                            <div className="flex items-center gap-2">
                                                <button 
                                                    onClick={() => setIsEditingScript(false)}
                                                    className="text-xs font-bold text-zinc-400 bg-zinc-800 px-3 py-1.5 rounded-lg border border-white/10"
                                                >
                                                    Cancelar
                                                </button>
                                                <button 
                                                    onClick={handleSaveScript}
                                                    disabled={saving}
                                                    className="text-xs font-black text-emerald-400 uppercase bg-emerald-500/10 px-3.5 py-1.5 rounded-lg border border-emerald-500/30 flex items-center gap-1.5 hover:bg-emerald-500/20 transition-all cursor-pointer"
                                                >
                                                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                                                    <span>Guardar Guion</span>
                                                </button>
                                            </div>
                                        )
                                    )}
                                </div>
                                {isEditingScript ? (
                                    <textarea
                                        value={tempScript}
                                        onChange={(e) => setTempScript(e.target.value)}
                                        rows={8}
                                        className="w-full bg-black/60 border border-white/10 rounded-xl p-5 text-white text-sm md:text-base font-normal leading-relaxed outline-none focus:border-[#FF5D1E] resize-y"
                                        placeholder="Escribe el guion aquí..."
                                    />
                                ) : (
                                    <div className="bg-black/50 border border-white/10 rounded-xl p-5 md:p-6 text-zinc-200 text-sm md:text-base whitespace-pre-wrap leading-relaxed">
                                        {currentKit?.script || "Aquí ingresa el guion del video persuasivo..."}
                                    </div>
                                )}
                                <div className="pt-2">
                                    <button
                                        onClick={() => {
                                            const scriptText = currentKit?.script || localTitle || currentHook.title || "";
                                            navigator.clipboard.writeText(scriptText);
                                            alert("¡Guión copiado al portapapeles!");
                                        }}
                                        className="w-full py-3.5 px-5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-white text-sm md:text-base font-bold flex items-center justify-center gap-2.5 transition-all cursor-pointer shadow-md hover:scale-[1.01]"
                                    >
                                        <Copy className="w-4 h-4 text-zinc-300" />
                                        <span>Copiar Guion</span>
                                    </button>
                                </div>
                            </div>
                        )}

                        {activeHookTabImage1 === "Publicacion y CTA" && (
                            <div className="p-6 md:p-8 bg-[#0c0c11]/90 border border-white/[0.06] rounded-[24px] text-left space-y-6">
                                {/* Admin Header Bar with Edit Button */}
                                {isRealAdmin && (
                                    <div className="flex items-center justify-between pb-4 border-b border-white/[0.06]">
                                        <div className="flex items-center gap-2">
                                            <span className="text-xs font-black text-[#FF5D1E] uppercase tracking-wider">Modo Administrador</span>
                                        </div>
                                        {!isEditingAds ? (
                                            <button 
                                                onClick={() => {
                                                    setTempReelTitle(currentKit?.reelTitle || localTitle || currentHook.title || "");
                                                    const hookText = localTitle || currentHook.title || "";
                                                    const originalAds = currentKit?.ads || "";
                                                    let initialAds = originalAds;
                                                    if (hookText && !originalAds.includes(hookText)) {
                                                        initialAds = `${hookText}\n\n${originalAds}`;
                                                    }
                                                    setTempAds(initialAds);
                                                    setTempPinnedComment(currentKit?.pinnedComment || "");
                                                    setIsEditingAds(true);
                                                }}
                                                className="text-xs font-black text-[#FF5D1E] uppercase bg-[#FF5D1E]/10 px-3.5 py-1.5 rounded-lg border border-[#FF5D1E]/30 flex items-center gap-1.5 hover:bg-[#FF5D1E]/20 transition-all cursor-pointer"
                                            >
                                                <PenTool className="w-3.5 h-3.5 text-[#FF5D1E]" />
                                                <span>Editar Contenido (Admin)</span>
                                            </button>
                                        ) : (
                                            <div className="flex items-center gap-2">
                                                <button 
                                                    onClick={() => setIsEditingAds(false)}
                                                    className="text-xs font-bold text-zinc-400 bg-zinc-800 px-3 py-1.5 rounded-lg border border-white/10"
                                                >
                                                    Cancelar
                                                </button>
                                                <button 
                                                    onClick={handleSaveAds}
                                                    disabled={saving}
                                                    className="text-xs font-black text-emerald-400 uppercase bg-emerald-500/10 px-3.5 py-1.5 rounded-lg border border-emerald-500/30 flex items-center gap-1.5 hover:bg-emerald-500/20 transition-all cursor-pointer"
                                                >
                                                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                                                    <span>Guardar Cambios</span>
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {isEditingAds ? (
                                    <div className="space-y-6">
                                        {/* Edit Card 2: Caption / Descripción Sugerida */}
                                        <div className="bg-black/50 border border-white/10 rounded-xl p-5 md:p-6 space-y-3 text-left">
                                            <div className="flex items-center justify-between">
                                                <label className="text-[11px] font-black text-emerald-400 uppercase tracking-widest block">CAPTION / DESCRIPCIÓN SUGERIDA</label>
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopyField(tempAds, 'edit_caption')}
                                                    disabled={!tempAds}
                                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                                        copiedField === 'edit_caption'
                                                            ? 'bg-emerald-600 text-white border border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                                                            : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white border border-white/10'
                                                    }`}
                                                >
                                                    {copiedField === 'edit_caption' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5 text-zinc-400" />}
                                                    <span>{copiedField === 'edit_caption' ? '¡Copiado!' : 'Copiar Caption'}</span>
                                                </button>
                                            </div>
                                            <textarea 
                                                value={tempAds}
                                                onChange={(e) => setTempAds(e.target.value)}
                                                rows={8}
                                                className="w-full bg-black/60 border border-white/10 rounded-xl p-3.5 text-white text-sm md:text-base font-normal leading-relaxed outline-none focus:border-[#FF5D1E] transition-all resize-y"
                                                placeholder="Ingresa la descripción para el post..."
                                            />
                                        </div>

                                        {/* Edit Card 3: Comentario Fijado */}
                                        <div className="bg-black/50 border border-white/10 rounded-xl p-5 md:p-6 space-y-3 text-left">
                                            <div className="flex items-center justify-between">
                                                <label className="text-[11px] font-black text-emerald-400 uppercase tracking-widest block">COMENTARIO FIJADO (DE VALOR)</label>
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopyField(tempPinnedComment, 'edit_pinnedComment')}
                                                    disabled={!tempPinnedComment}
                                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                                        copiedField === 'edit_pinnedComment'
                                                            ? 'bg-emerald-600 text-white border border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                                                            : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white border border-white/10'
                                                    }`}
                                                >
                                                    {copiedField === 'edit_pinnedComment' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5 text-zinc-400" />}
                                                    <span>{copiedField === 'edit_pinnedComment' ? '¡Copiado!' : 'Copiar Comentario'}</span>
                                                </button>
                                            </div>
                                            <textarea 
                                                value={tempPinnedComment}
                                                onChange={(e) => setTempPinnedComment(e.target.value)}
                                                rows={4}
                                                className="w-full bg-black/60 border border-white/10 rounded-xl p-3.5 text-white text-sm md:text-base font-normal italic outline-none focus:border-[#FF5D1E] transition-all resize-y"
                                                placeholder="Ingresa el comentario fijado..."
                                            />
                                        </div>
                                    </div>
                                ) : (
                                    <>
                                        {/* Card 2: Caption / Descripción Sugerida */}
                                        {(isRealAdmin || hasAds) && (() => {
                                            const hookText = localTitle || currentHook.title || "";
                                            const originalAds = currentKit?.ads || "";
                                            const captionText = (hookText && !originalAds.includes(hookText))
                                                ? `${hookText}\n\n${originalAds}`
                                                : (originalAds || "");
                                            const isCopied = copiedField === 'caption';

                                            return (
                                                <div className="bg-black/50 border border-white/10 rounded-xl p-5 md:p-6 space-y-4 text-left">
                                                    <div className="flex items-center justify-between text-[11px] font-black tracking-widest uppercase">
                                                        <span className="text-emerald-400 font-bold">CAPTION / DESCRIPCIÓN</span>
                                                        <span className="text-zinc-400 font-bold flex items-center gap-1.5">
                                                            <Megaphone className="w-3.5 h-3.5 text-zinc-400" />
                                                            DESCRIPCIÓN SUGERIDA
                                                        </span>
                                                    </div>
                                                    <div className="text-zinc-200 text-sm md:text-base font-normal leading-relaxed whitespace-pre-wrap">
                                                        {captionText || "Sin descripción definida"}
                                                    </div>

                                                    {/* Botón para copiar Caption / Descripción */}
                                                    <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-3">
                                                        <span className="text-[11px] text-zinc-400 font-medium hidden sm:inline-block">
                                                            Copia esta descripción para publicarla en tu video
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCopyField(captionText, 'caption')}
                                                            disabled={!captionText}
                                                            className={`ml-auto inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed ${
                                                                isCopied
                                                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400 shadow-[0_0_14px_rgba(16,185,129,0.4)]'
                                                                    : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white border border-white/10 hover:border-white/20'
                                                            }`}
                                                            title="Copiar contenido de Caption / Descripción"
                                                        >
                                                            {isCopied ? (
                                                                <>
                                                                    <Check className="w-3.5 h-3.5 text-white" />
                                                                    <span>¡Caption Copiado!</span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Copy className="w-3.5 h-3.5 text-zinc-400" />
                                                                    <span>Copiar Caption</span>
                                                                </>
                                                            )}
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })()}

                                        {/* Card 3: Comentario Fijado */}
                                        {(isRealAdmin || hasPinnedComment) && (() => {
                                            const commentText = currentKit?.pinnedComment || "";
                                            const isCopied = copiedField === 'pinnedComment';

                                            return (
                                                <div className="bg-black/50 border border-white/10 rounded-xl p-5 md:p-6 space-y-3 text-left">
                                                    <div className="flex items-center justify-between text-[11px] font-black tracking-widest uppercase">
                                                        <span className="text-emerald-400 font-bold">COMENTARIO FIJADO</span>
                                                        <span className="text-emerald-400 font-bold flex items-center gap-1.5">
                                                            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                                                            COMENTARIO DE VALOR
                                                        </span>
                                                    </div>
                                                    <div className="text-zinc-200 text-sm md:text-base font-normal italic leading-relaxed whitespace-pre-wrap">
                                                        {commentText || "Sin comentario fijado"}
                                                    </div>

                                                    {/* Botón para copiar Comentario Fijado */}
                                                    <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-3">
                                                        <span className="text-[11px] text-zinc-400 font-medium hidden sm:inline-block">
                                                            Copia este comentario para fijarlo en tu publicación
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCopyField(commentText, 'pinnedComment')}
                                                            disabled={!commentText}
                                                            className={`ml-auto inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed ${
                                                                isCopied
                                                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400 shadow-[0_0_14px_rgba(16,185,129,0.4)]'
                                                                    : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white border border-white/10 hover:border-white/20'
                                                            }`}
                                                            title="Copiar contenido de Comentario Fijado"
                                                        >
                                                            {isCopied ? (
                                                                <>
                                                                    <Check className="w-3.5 h-3.5 text-white" />
                                                                    <span>¡Comentario Copiado!</span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Copy className="w-3.5 h-3.5 text-zinc-400" />
                                                                    <span>Copiar Comentario</span>
                                                                </>
                                                            )}
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })()}
                                    </>
                                )}

                                {/* Botón Descargar Video */}
                                <div className="pt-2">
                                    <button
                                        onClick={handleDownloadVideo}
                                        disabled={!hasVideoUrl}
                                        title={!hasVideoUrl ? "Sin URL de video configurada" : "Descargar video"}
                                        className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-[#FF5D1E] to-orange-600 hover:brightness-110 text-white text-sm md:text-base font-black flex items-center justify-center gap-2.5 transition-all cursor-pointer shadow-[0_4px_16px_rgba(255,93,30,0.3)] hover:scale-[1.01] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:scale-100 disabled:hover:brightness-100 disabled:shadow-none"
                                    >
                                        <Download className="w-4.5 h-4.5" />
                                        <span>Descargar video</span>
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}


        </div>
      </div>
      
      {/* --- MODAL DE CONFIRMACIÓN DE LÍMITES TÉCNICOS --- */}
      {showConfirmModal && (
          <div 
              onClick={() => setShowConfirmModal(false)}
              className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/90 backdrop-blur-xl animate-in fade-in" 
          >
              <div className="bg-[#0B0B0B] border border-orange-500/20 rounded-[2.5rem] w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-500 flex flex-col relative" onClick={e => e.stopPropagation()}>
                  <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-orange-500 to-amber-500"></div>
                  <div className="p-8 md:p-10 space-y-8 flex-1 text-center">
                      <div className="w-20 h-20 bg-orange-500/10 text-orange-400 rounded-3xl flex items-center justify-center mx-auto border border-orange-500/20 shadow-lg animate-pulse">
                          <Sparkles className="w-10 h-10" />
                      </div>
                      <h3 className="text-3xl font-black text-white uppercase tracking-tight italic">Confirmar Consumo de Créditos</h3>
                      <p className="text-gray-400 text-lg leading-relaxed font-medium">
                        {(!isRealAdmin && totalUsedHooks >= maxHooks) 
                          ? (formattedRenewalDate 
                              ? `Has alcanzado el límite de reels de tu plan para este ciclo. Se renovará el ${formattedRenewalDate}.`
                              : "Has alcanzado el límite de reels de tu plan actual. Actualiza tu plan para continuar.")
                          : (formattedRenewalDate
                              ? `Al desbloquear este Video Hook consumirás 1 crédito mensual de tu plan (${totalUsedHooks + 1} de ${maxHooks} este mes).`
                              : `Al desbloquear este Video Hook consumirás 1 crédito de tu plan (${totalUsedHooks + 1} de ${maxHooks}).`)}
                      </p>
                      {!isRealAdmin && totalUsedHooks < maxHooks && formattedRenewalDate && (
                        <p className="text-xs text-orange-400/90 font-medium">
                          Tus créditos se renuevan el {formattedRenewalDate}.
                        </p>
                      )}
                      <div className="bg-white/5 border border-white/5 p-6 rounded-[2rem] shadow-inner text-left">
                          <div className="flex justify-between items-center mb-3">
                              <span className="text-gray-500 text-[10px] font-black uppercase tracking-[0.2em]">Reels Desbloqueados</span>
                              <span className="text-white font-mono font-bold text-sm">{isRealAdmin ? '∞' : `${totalUsedHooks} / ${maxHooks}`}</span>
                          </div>
                          <div className="w-full bg-gray-700 h-2.5 rounded-full overflow-hidden p-0.5 border border-white/5">
                              <div className={`h-full ${progressColor} rounded-full transition-all duration-[1500ms] ease-out shadow-[0_0_10px_rgba(249,115,22,0.5)]`} style={{ width: `${isRealAdmin ? (totalUsedHooks > 0 ? 100 : 0) : usagePercent}%` }}></div>
                          </div>
                      </div>
                  </div>
                  <div className="p-8 bg-black/40 border-t border-white/5 flex gap-4 shrink-0">
                      <button onClick={() => setShowConfirmModal(false)} className="flex-1 py-4 rounded-xl bg-white/5 text-gray-400 font-black text-[10px] uppercase tracking-widest transition-all">No, cancelar</button>
                      {(!isRealAdmin && totalUsedHooks >= maxHooks) ? (
                          <button onClick={() => { setShowConfirmModal(false); setShowLockModal(true); }} className="flex-1 py-4 rounded-xl bg-gradient-to-r from-amber-500 to-[#FF5D1E] text-white font-black text-[10px] uppercase shadow-xl transform hover:scale-105 transition-all">Actualizar Plan</button>
                      ) : (
                          <button onClick={executeUnlock} className="flex-1 py-4 rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 text-white font-black text-[10px] uppercase shadow-xl transform hover:scale-105 transition-all">Confirmar y Desbloquear</button>
                      )}
                  </div>
              </div>
          </div>
      )}

      {/* --- MODAL DE CONFIRMACIÓN DE ELIMINACIÓN --- */}
      {showDeleteConfirm && (
          <div 
              onClick={() => setShowDeleteConfirm(false)}
              className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/90 backdrop-blur-xl animate-in fade-in" 
          >
              <div className="bg-[#0B0B0B] border border-red-500/20 rounded-[2.5rem] w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-500 flex flex-col relative" onClick={e => e.stopPropagation()}>
                  <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-red-500 to-orange-500"></div>
                  <div className="p-8 md:p-10 space-y-8 flex-1 text-center">
                      <div className="w-20 h-20 bg-red-500/10 text-red-400 rounded-3xl flex items-center justify-center mx-auto border border-red-500/20 shadow-lg">
                          <Trash2 className="w-10 h-10" />
                      </div>
                      <h3 className="text-3xl font-black text-white uppercase tracking-tight italic">¿Eliminar este Hook?</h3>
                      <p className="text-gray-400 text-lg leading-relaxed font-medium">
                          ¿Estás seguro de que deseas eliminar este hook estratégico por completo? Esta acción no se puede deshacer.
                      </p>
                      <div className="bg-white/5 border border-white/5 p-4 rounded-2xl text-left">
                          <p className="text-xs text-zinc-400 font-bold uppercase tracking-wider mb-1">Hook seleccionado:</p>
                          <p className="text-zinc-200 text-sm font-medium italic">
                              "{localTitle || currentHook.title || ""}"
                          </p>
                      </div>
                  </div>
                  <div className="p-8 bg-black/40 border-t border-white/5 flex gap-4 shrink-0">
                      <button 
                          onClick={() => setShowDeleteConfirm(false)} 
                          className="flex-1 py-4 rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white font-black text-xs uppercase tracking-widest transition-all cursor-pointer"
                      >
                          No, Cancelar
                      </button>
                      <button 
                          onClick={async () => {
                              setShowDeleteConfirm(false);
                              if (!isRealAdmin) {
                                  setShowRestrictionModal(true);
                                  return;
                              }
                              setSaving(true);
                              try {
                                  await api.deleteProjectHook(currentHook.id);
                                  await loadHooksData();
                                  setActiveHook(0);
                                  setActiveLibraryHook(0);
                                  alert("Gancho eliminado correctamente.");
                              } catch (e: any) {
                                  alert("Error al eliminar: " + e.message);
                              } finally {
                                  setSaving(false);
                              }
                          }} 
                          className="flex-1 py-4 rounded-xl bg-gradient-to-r from-red-600 to-orange-600 text-white font-black text-xs uppercase shadow-xl transform hover:scale-105 transition-all cursor-pointer"
                      >
                          Sí, Eliminar
                      </button>
                  </div>
              </div>
          </div>
      )}
       <UpgradeModal isOpen={showUpgradeModalLocal} onClose={() => setShowUpgradeModalLocal(false)} currentPlan={planLimits?.planName} />
       {/* Modal intermedia Plan PRO comentada temporalmente para dirigir directo al panel de pago
       {showLockModal && (
           <div className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/90 backdrop-blur-xl animate-in fade-in" onClick={() => setShowLockModal(false)}>
               <div className="bg-[#0B0B0B] border border-amber-500/20 rounded-[2.5rem] w-full max-w-lg shadow-2xl overflow-hidden animate-in zoom-in-95 duration-500 flex flex-col relative" onClick={e => e.stopPropagation()}>
                   <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-amber-500 to-[#FF5D1E]"></div>
                   <div className="p-8 md:p-10 space-y-6 flex-1 overflow-y-auto text-center">
                       <div className="w-16 h-16 bg-amber-500/10 text-amber-400 rounded-2xl flex items-center justify-center mx-auto border border-amber-500/20 shadow-lg shadow-amber-950/20 animate-pulse">
                           <Lock className="w-8 h-8" />
                       </div>
                       
                       <h2 className="text-2xl md:text-3xl font-black text-white leading-tight">
                           Característica Exclusiva <span className="text-amber-400">Plan PRO</span>
                       </h2>
                       
                       <div className="space-y-4 text-slate-300 text-sm sm:text-base leading-relaxed text-left bg-white/[0.02] border border-white/5 p-5 rounded-2xl">
                           <p className="font-bold text-white text-center text-base mb-2">
                               ¡Multiplica tu Alcance Orgánico! 🚀
                           </p>
                           <p>
                               Generar Video Hooks de alto impacto con Inteligencia Artificial aumentará exponencialmente la retención de tus videos y atraerá prospectos calificados en automático.
                           </p>
                           <p className="border-t border-white/5 pt-3">
                               Adquiriendo el <strong className="text-amber-400 font-black">Plan PRO</strong> obtendrás acceso ilimitado para generar y desbloquear Hooks de atracción optimizados profesionalmente para capturar la atención de tu cliente ideal.
                           </p>
                       </div>
                   </div>
                   
                   <div className="p-8 bg-black/40 border-t border-white/5 flex gap-4 shrink-0">
                       <button 
                           onClick={() => setShowLockModal(false)} 
                           className="flex-1 py-4 rounded-xl bg-white/5 text-gray-300 font-black text-xs sm:text-sm uppercase tracking-widest hover:bg-white/10 transition-all cursor-pointer"
                       >
                           Cancelar
                       </button>
                       <button 
                           onClick={() => {
                               setShowLockModal(false);
                               setShowUpgradeModalLocal(true);
                           }} 
                           className="flex-1 py-4 rounded-xl bg-gradient-to-r from-amber-500 to-[#FF5D1E] text-white font-black text-xs sm:text-sm uppercase tracking-widest shadow-lg shadow-amber-900/20 transform hover:scale-[1.02] active:scale-[0.98] transition-all animate-pulse cursor-pointer"
                       >
                           👑 Obtener Plan PRO
                       </button>
                   </div>
               </div>
           </div>
       )}
       */}
       <DeletionRestrictionModal 
        isOpen={showRestrictionModal}
        onClose={() => setShowRestrictionModal(false)}
        itemName={localTitle || currentHook?.title || "Hook de Atracción"}
        userEmail={user?.email || ''}
        userName={user?.name || ''}
      />
    </div>
  );
};