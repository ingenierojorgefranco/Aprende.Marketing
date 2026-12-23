import React, { useState, useEffect, useRef } from 'react';
import { Play, Check, Clock, Plus, ChevronLeft, ChevronRight, X, Video, Pencil, Trash2, Loader2, Eye, EyeOff } from 'lucide-react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { MasterStepVideo, User } from '../../../types';
import { api } from '../../../services/api';
import { getSectionByStepNumber, getStepNumberBySection } from '../../../config/implementationSteps';

export interface VideoItem {
  id: string;
  stepNumber?: number;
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

interface StepVideoContainerProps {
  videos?: VideoItem[];
  videoUrl?: string;
  posterImage?: string;
  title?: string;
  isAdmin?: boolean;
  stepNumber?: number;
  sectionKey?: string;
  user?: User | any;
}

export const StepVideoContainer: React.FC<StepVideoContainerProps> = ({
  videos: customVideos,
  videoUrl = "https://www.youtube.com/embed/vGfXD9VbfXo?rel=0&controls=1&showinfo=0",
  posterImage = "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=1200&h=675",
  title = "Entiende tu proyecto",
  isAdmin: isAdminProp,
  stepNumber: propStepNumber,
  sectionKey: propSectionKey,
  user: userProp,
}) => {
  const resolvedSectionKey = propSectionKey || getSectionByStepNumber(propStepNumber ?? 1);
  const stepNumber = propSectionKey
    ? getStepNumberBySection(propSectionKey)
    : (propStepNumber ?? 1);
  // Resolver usuario actual desde prop o desde el contexto de la aplicación (Outlet)
  let contextUser: any = null;
  try {
    const ctx = useOutletContext() as any;
    if (ctx && ctx.user) {
      contextUser = ctx.user;
    }
  } catch {
    // Si se renderiza fuera de OutletContext no falla
  }

  const activeUser = userProp || contextUser;

  // Lógica estricta de administrador:
  // Solo es admin si isAdmin prop es explícitamente true, O si no se especificó isAdmin pero activeUser tiene role === 'admin'
  const isUserAdmin = typeof isAdminProp === 'boolean'
    ? isAdminProp
    : Boolean(activeUser && activeUser.role === 'admin');

  // Helper para generar videos por defecto independientes según el paso
  const getStepDefaultVideos = (step: number): VideoItem[] => {
    if (customVideos && customVideos.length > 0) return customVideos;
    return [
      {
        id: `sec_${resolvedSectionKey}_v1`,
        stepNumber: step,
        sectionKey: resolvedSectionKey,
        type: 'Principal',
        duration: '4:36',
        title: title || `Video Lección Principal - Paso ${step}`,
        subtitle: 'Resumen del módulo, objetivos y recorrido',
        videoUrl: videoUrl,
        posterImage: posterImage,
      },
      {
        id: `sec_${resolvedSectionKey}_v2`,
        stepNumber: step,
        sectionKey: resolvedSectionKey,
        type: 'Complementario',
        duration: '2:18',
        title: `Guía Complementaria - Paso ${step}`,
        subtitle: 'Recomendaciones y mejores prácticas',
        videoUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&controls=1&showinfo=0',
        posterImage: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200&h=675',
      },
    ];
  };

  const [videoList, setVideoList] = useState<VideoItem[]>(() => getStepDefaultVideos(stepNumber));
  const [loading, setLoading] = useState<boolean>(false);
  const [activeVideoId, setActiveVideoId] = useState<string>('');
  const [watchedVideoIds, setWatchedVideoIds] = useState<Set<string>>(new Set());
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  // Modals state
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [showEditModal, setShowEditModal] = useState<boolean>(false);
  const [editingVideo, setEditingVideo] = useState<VideoItem | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Form state
  const [formTitle, setFormTitle] = useState('');
  const [formSubtitle, setFormSubtitle] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formDuration, setFormDuration] = useState('3:00');
  const [formType, setFormType] = useState<'Principal' | 'Complementario'>('Complementario');
  const [formPositionOrder, setFormPositionOrder] = useState<number>(1);
  const [formIsActive, setFormIsActive] = useState<boolean>(true);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [searchParams] = useSearchParams();
  const rawVideoParam = searchParams.get('video');
  const parsedVideoParam = rawVideoParam ? parseInt(rawVideoParam, 10) : NaN;
  const requestedVideoNumber = !isNaN(parsedVideoParam) && parsedVideoParam >= 1 ? parsedVideoParam : null;

  // Cargar videos desde la base de datos (master_step_videos) y sus estados de visto guardados
  useEffect(() => {
    let isMounted = true;
    const fetchMasterVideos = async () => {
      setLoading(true);
      try {
        const [data, watchedList] = await Promise.all([
          api.getMasterStepVideos(stepNumber, resolvedSectionKey),
          api.getWatchedStepVideos(stepNumber)
        ]);

        if (isMounted) {
          let listToSet: VideoItem[];
          if (data && data.length > 0) {
            listToSet = data;
          } else if (customVideos && customVideos.length > 0) {
            listToSet = customVideos;
          } else {
            listToSet = getStepDefaultVideos(stepNumber);
          }

          // Asegurar que estén ordenados por positionOrder o por su índice por defecto y mapear isActive
          const sortedList = [...listToSet]
            .map((v: any, idx) => ({
              ...v,
              isActive: v.isActive ?? v.is_active ?? true,
              positionOrder: v.positionOrder !== undefined && v.positionOrder > 0 ? v.positionOrder : idx + 1
            }))
            .sort((a, b) => (a.positionOrder || 0) - (b.positionOrder || 0));

          setVideoList(sortedList);
          const visibleList = isUserAdmin
            ? sortedList
            : sortedList.filter((v) => v.isActive !== false && (v as any).is_active !== false);

          if (visibleList.length > 0) {
            if (requestedVideoNumber !== null) {
              const targetIdx = Math.min(requestedVideoNumber - 1, visibleList.length - 1);
              setActiveVideoId(visibleList[targetIdx].id);
            } else {
              setActiveVideoId(visibleList[0].id);
            }
          } else {
            setActiveVideoId('');
          }
          setIsPlaying(false);

          if (watchedList && Array.isArray(watchedList)) {
            setWatchedVideoIds(new Set(watchedList));
          } else {
            setWatchedVideoIds(new Set());
          }
        }
      } catch (err) {
        console.error("Error al obtener master_step_videos o videos vistos:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchMasterVideos();
    return () => { isMounted = false; };
  }, [stepNumber, resolvedSectionKey]);

  // Filtrar videos según rol: Administradores ven todos (incluso ocultos), usuarios normales solo ven videos activos (visibles)
  const displayVideos = isUserAdmin
    ? videoList
    : videoList.filter((v) => v.isActive !== false && (v as any).is_active !== false);

  // Responder dinámicamente si cambia el parámetro ?video=N mientras el componente ya está montado
  useEffect(() => {
    if (requestedVideoNumber === null || displayVideos.length === 0) return;
    const targetIdx = Math.min(requestedVideoNumber - 1, displayVideos.length - 1);
    const targetVideo = displayVideos[targetIdx];
    if (targetVideo) {
      setActiveVideoId(targetVideo.id);
      setIsPlaying(false);
    }
  }, [requestedVideoNumber, displayVideos.length]);

  const activeVideoIndex = displayVideos.findIndex((v) => v.id === activeVideoId);
  const activeVideo = displayVideos[activeVideoIndex >= 0 ? activeVideoIndex : 0] || displayVideos[0];

  // Total cards including admin add button
  const totalCardsCount = displayVideos.length + (isUserAdmin ? 1 : 0);
  const isMarquee = totalCardsCount > 3;

  const handleReorderVideo = async (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= videoList.length) return;

    const newList = [...videoList];
    const [movedItem] = newList.splice(fromIndex, 1);
    newList.splice(toIndex, 0, movedItem);

    // Re-asignar posiciones continuas 1..N
    const updatedList = newList.map((item, idx) => ({
      ...item,
      positionOrder: idx + 1,
    }));

    setVideoList(updatedList);

    // Persistir orden en backend
    try {
      await Promise.all(
        updatedList.map((item) =>
          api.updateMasterStepVideo(item.id, {
            stepNumber: stepNumber,
            sectionKey: resolvedSectionKey,
            type: item.type,
            title: item.title,
            subtitle: item.subtitle,
            duration: item.duration,
            videoUrl: item.videoUrl,
            posterImage: item.posterImage,
            positionOrder: item.positionOrder,
            isActive: item.isActive,
          })
        )
      );
    } catch (err) {
      console.error("Error al guardar nuevo orden de videos:", err);
    }
  };

  const handleSelectVideo = async (video: VideoItem) => {
    setActiveVideoId(video.id);
    // Mantener autoplay=0 al cambiar de video evita bloqueos/pantallas en blanco en Safari, móviles y navegadores estrictos
    setIsPlaying(false);

    // Actualización inmediata del estado local
    setWatchedVideoIds((prev) => new Set([...Array.from(prev), video.id]));

    // Guardado persistente en base de datos / localStorage
    try {
      const updatedList = await api.markStepVideoWatched(video.id);
      if (updatedList && Array.isArray(updatedList)) {
        setWatchedVideoIds(new Set(updatedList));
      }
    } catch (err) {
      console.error("Error al guardar estado de video visto en BD:", err);
    }
  };

  const getEmbedUrl = (url: string, autoPlay: boolean = false) => {
    if (!url) return '';
    const cleanUrl = url.trim();
    const autoplayParam = autoPlay ? '1' : '0';

    // Check if it's a YouTube URL (supports watch, youtu.be, embed, youtube-nocookie, studio, /live/, /shorts/, /v/)
    const ytRegex = /(?:youtu\.be\/|(?:(?:www\.|m\.|studio\.)?(?:youtube\.com|youtube-nocookie\.com))\/(?:embed\/|v\/|live\/|shorts\/|video\/|watch\?(?:.*&)?v=))([a-zA-Z0-9_-]{11})/i;
    const ytMatch = cleanUrl.match(ytRegex);
    if (ytMatch && ytMatch[1]) {
      return `https://www.youtube.com/embed/${ytMatch[1]}?rel=0&modestbranding=1&playsinline=1&autoplay=${autoplayParam}`;
    }
    
    // Check if it's a Vimeo URL
    const vimeoRegex = /(?:vimeo\.com\/|player\.vimeo\.com\/video\/)([0-9]+)/i;
    const vimeoMatch = cleanUrl.match(vimeoRegex);
    if (vimeoMatch && vimeoMatch[1]) {
      return `https://player.vimeo.com/video/${vimeoMatch[1]}?autoplay=${autoplayParam}`;
    }
    
    // Fallback for pre-formatted embed URLs or others
    if (cleanUrl.includes('autoplay=')) {
      return cleanUrl.replace(/autoplay=\d/, `autoplay=${autoplayParam}`);
    }
    return `${cleanUrl}${cleanUrl.includes('?') ? '&' : '?'}autoplay=${autoplayParam}`;
  };

  const handleScrollLeft = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollBy({ left: -320, behavior: 'smooth' });
    }
  };

  const handleScrollRight = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollBy({ left: 320, behavior: 'smooth' });
    }
  };

  const resetForm = () => {
    setFormTitle('');
    setFormSubtitle('');
    setFormUrl('');
    setFormDuration('3:00');
    setFormType('Complementario');
    setFormPositionOrder(1);
    setFormIsActive(true);
  };

  const handleOpenAddModal = () => {
    if (!isUserAdmin) return;
    resetForm();
    setFormPositionOrder(videoList.length + 1);
    setFormIsActive(true);
    setShowAddModal(true);
  };

  const handleOpenEditModal = (video: VideoItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!isUserAdmin) return;
    setEditingVideo(video);
    setFormTitle(video.title);
    setFormSubtitle(video.subtitle || '');
    setFormUrl(video.videoUrl);
    setFormDuration(video.duration || '3:00');
    setFormType(video.type);
    setFormIsActive(video.isActive ?? (video as any).is_active ?? true);
    const currentIdx = videoList.findIndex(v => v.id === video.id);
    setFormPositionOrder(currentIdx >= 0 ? currentIdx + 1 : (video.positionOrder || 1));
    setShowEditModal(true);
  };

  const handleAddVideoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isUserAdmin || !formTitle.trim() || !formUrl.trim()) return;

    setIsSubmitting(true);
    try {
      const newPosOrder = videoList.length + 1;
      const created = await api.createMasterStepVideo({
        stepNumber: stepNumber,
        sectionKey: resolvedSectionKey,
        type: formType,
        title: formTitle.trim(),
        subtitle: formSubtitle.trim() || 'Video explicativo de la lección',
        duration: formDuration.trim() || '3:00',
        videoUrl: formUrl.trim(),
        posterImage: 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&q=80&w=1200&h=675',
        positionOrder: newPosOrder,
        isActive: formIsActive,
      });

      const newItem: VideoItem = {
        ...created,
        positionOrder: newPosOrder,
        isActive: formIsActive,
      };

      setVideoList((prev) => [...prev, newItem]);
      setActiveVideoId(created.id);
      setWatchedVideoIds((prev) => new Set([...Array.from(prev), created.id]));
      setIsPlaying(true);
      setShowAddModal(false);
      resetForm();
    } catch (error) {
      console.error("Error al añadir video:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditVideoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isUserAdmin || !editingVideo || !formTitle.trim() || !formUrl.trim()) return;

    setIsSubmitting(true);
    try {
      const currentIdx = videoList.findIndex((v) => v.id === editingVideo.id);
      const targetOrderIdx = Math.max(0, Math.min(videoList.length - 1, formPositionOrder - 1));

      const updatedItem: VideoItem = {
        ...editingVideo,
        type: formType,
        title: formTitle.trim(),
        subtitle: formSubtitle.trim(),
        duration: formDuration.trim() || '3:00',
        videoUrl: formUrl.trim(),
        positionOrder: formPositionOrder,
        isActive: formIsActive,
      };

      let newList = videoList.map((v) => (v.id === editingVideo.id ? updatedItem : v));

      // Si cambió de posición en la lista, reordenar
      if (currentIdx !== -1 && currentIdx !== targetOrderIdx) {
        const [moved] = newList.splice(currentIdx, 1);
        newList.splice(targetOrderIdx, 0, moved);
      }

      // Asignar nuevas posiciones 1..N
      newList = newList.map((v, idx) => ({ ...v, positionOrder: idx + 1 }));

      setVideoList(newList);

      // Persistir todos los cambios de orden y contenido
      await Promise.all(
        newList.map((item) =>
          api.updateMasterStepVideo(item.id, {
            stepNumber: stepNumber,
            sectionKey: resolvedSectionKey,
            type: item.type,
            title: item.title,
            subtitle: item.subtitle,
            duration: item.duration,
            videoUrl: item.videoUrl,
            posterImage: item.posterImage,
            positionOrder: item.positionOrder,
            isActive: item.isActive,
          })
        )
      );

      setShowEditModal(false);
      setEditingVideo(null);
      resetForm();
    } catch (error) {
      console.error("Error al editar video:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteVideo = async (videoId: string) => {
    if (!isUserAdmin) return;
    if (!window.confirm('¿Estás seguro de que deseas eliminar este video?')) return;

    setIsSubmitting(true);
    try {
      await api.deleteMasterStepVideo(videoId);
      
      const filtered = videoList.filter((v) => v.id !== videoId);
      const reindexed = filtered.map((v, idx) => ({ ...v, positionOrder: idx + 1 }));
      setVideoList(reindexed);

      if (activeVideoId === videoId && reindexed.length > 0) {
        setActiveVideoId(reindexed[0].id);
      }

      // Guardar reindexado en backend
      await Promise.all(
        reindexed.map((item) =>
          api.updateMasterStepVideo(item.id, {
            stepNumber: stepNumber,
            sectionKey: resolvedSectionKey,
            type: item.type,
            title: item.title,
            subtitle: item.subtitle,
            duration: item.duration,
            videoUrl: item.videoUrl,
            positionOrder: item.positionOrder,
            isActive: item.isActive,
          })
        )
      );

      setShowEditModal(false);
      setEditingVideo(null);
      resetForm();
    } catch (error) {
      console.error("Error al eliminar video:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-5xl mx-auto space-y-6 text-left relative">
      {/* Reproductor Principal */}
      <div className="space-y-2.5 w-full">
        {/* Etiqueta compacta fuera y encima del video (sin tapar el reproductor) */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 bg-[#FF5A1F]/15 text-[#FF5A1F] border border-[#FF5A1F]/30 text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-lg shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF5A1F] animate-pulse" />
              <span>{`Video ${activeVideoIndex >= 0 ? activeVideoIndex + 1 : 1}`}</span>
            </span>

            <span className="text-slate-100 text-xs sm:text-sm font-semibold truncate max-w-[230px] sm:max-w-md md:max-w-xl">
              {activeVideo?.title || ''}
            </span>
          </div>

          {/* Botón Editar para Administrador */}
          {isUserAdmin && activeVideo && (
            <button
              onClick={(e) => handleOpenEditModal(activeVideo, e)}
              className="bg-slate-800/90 hover:bg-[#FF5A1F] text-slate-200 hover:text-white text-[11px] font-bold px-2.5 py-1 rounded-lg border border-slate-700/80 hover:border-[#FF5A1F] flex items-center gap-1.5 transition-all shrink-0 cursor-pointer"
              title="Editar este video"
            >
              <Pencil className="w-3 h-3" />
              <span>Editar</span>
            </button>
          )}
        </div>

        <div className="relative bg-[#060a12] rounded-2xl sm:rounded-3xl overflow-hidden border border-slate-800 shadow-2xl w-full">
          {/* Video Area */}
          <div className="relative aspect-video w-full bg-black">
            <iframe 
              key={`iframe-${activeVideo?.id}-${activeVideo?.videoUrl || videoUrl}`}
              className="absolute inset-0 w-full h-full border-0 bg-black"
              src={getEmbedUrl(activeVideo?.videoUrl || videoUrl, isPlaying)} 
              title={activeVideo?.title || 'Video'} 
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" 
              allowFullScreen
            />
          </div>
        </div>
      </div>

      {/* Sección: VIDEOS DE ESTE PASO */}
      <div className="space-y-3 pt-1">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-wider">
              VIDEOS DE ESTE PASO
            </h3>
            {isUserAdmin && (
              <span className="text-[10px] bg-amber-500/10 text-amber-400 font-bold px-2 py-0.5 rounded-md border border-amber-500/20">
                ADMIN MASTER
              </span>
            )}
            {loading && (
              <Loader2 className="w-3.5 h-3.5 text-[#FF5A1F] animate-spin ml-1" />
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs font-medium inline-flex items-center gap-1">
              <strong className="text-emerald-400 font-bold">{`${displayVideos.filter(v => watchedVideoIds.has(v.id)).length} de ${displayVideos.length}`}</strong>
              <span className="text-slate-400">vistos</span>
            </span>

            {/* Carousel Navigation Buttons (only if > 3 cards) */}
            {isMarquee && (
              <div className="flex items-center gap-1.5 ml-2">
                <button
                  onClick={handleScrollLeft}
                  className="w-7 h-7 rounded-lg bg-slate-800/90 border border-slate-700 text-slate-200 hover:text-white hover:bg-slate-700 hover:border-[#FF5A1F]/50 flex items-center justify-center transition-all shadow-sm cursor-pointer"
                  title="Video anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={handleScrollRight}
                  className="w-7 h-7 rounded-lg bg-slate-800/90 border border-slate-700 text-slate-200 hover:text-white hover:bg-slate-700 hover:border-[#FF5A1F]/50 flex items-center justify-center transition-all shadow-sm cursor-pointer"
                  title="Siguiente video"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Tarjetas de videos (Marquesina si >3 tarjetas, de lo contrario Grid estática) */}
        <div
          ref={scrollContainerRef}
          className={
            isMarquee
              ? "flex items-stretch gap-3.5 sm:gap-4 overflow-x-auto scrollbar-none snap-x pb-2"
              : "grid grid-cols-1 md:grid-cols-3 gap-3.5 sm:gap-4"
          }
        >
          {displayVideos.map((video, idx) => {
            const isActive = video.id === activeVideoId;
            const isWatched = watchedVideoIds.has(video.id);
            const isHidden = video.isActive === false || (video as any).is_active === false;

            return (
              <div
                key={video.id}
                onClick={() => handleSelectVideo(video)}
                className={`relative p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between text-left group min-h-[165px] ${
                  isMarquee
                    ? 'w-[280px] sm:w-[305px] md:w-[315px] max-w-[315px] snap-start shrink-0 flex-none'
                    : 'w-full'
                } ${
                  isActive
                    ? isWatched
                      ? 'bg-[#FF5A1F]/[0.05] border-emerald-500 ring-2 ring-emerald-500/70 shadow-lg shadow-emerald-500/10'
                      : 'bg-[#FF5A1F]/[0.05] border-[#FF5A1F] ring-1 ring-[#FF5A1F]/60 shadow-lg shadow-orange-500/10'
                    : isWatched
                    ? 'bg-[#0B1120] border-emerald-500 ring-1 ring-emerald-500/50 shadow-md shadow-emerald-500/10 hover:border-emerald-400 hover:bg-[#0E1628]'
                    : 'bg-[#0B1120] border-slate-800/90 hover:border-slate-700 hover:bg-[#0E1628]'
                } ${isHidden ? 'opacity-75 border-dashed border-red-500/40 bg-red-950/10' : ''}`}
              >
                <div>
                  {/* Top: Video Number Badge + Hidden Badge + Admin Order Selector */}
                  <div className="flex items-center justify-between gap-2 mb-3.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-black tracking-wide border shadow-sm transition-all ${
                        isActive
                          ? 'bg-[#FF5A1F]/10 border-[#FF5A1F]/40 text-[#FF5A1F]'
                          : isWatched
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                          : 'bg-[#162238]/90 border-slate-700/50 text-slate-200'
                      }`}>
                        <span className={`w-2 h-2 rounded-full shrink-0 ${
                          isActive
                            ? 'bg-[#FF5A1F] animate-pulse'
                            : isWatched
                            ? 'bg-emerald-500'
                            : 'bg-slate-400'
                        }`} />
                        <span>{`Video ${idx + 1}`}</span>
                      </div>

                      {/* Insignia de Oculto para Administradores */}
                      {isUserAdmin && isHidden && (
                        <span className="inline-flex items-center gap-1 bg-red-900/60 text-red-300 border border-red-700/60 text-[10px] font-bold px-2 py-0.5 rounded-md" title="Video deshabilitado (solo visible para admin)">
                          <EyeOff className="w-3 h-3 text-red-400" />
                          <span>Oculto</span>
                        </span>
                      )}

                      {/* Selector directo de Orden para Administrador */}
                      {isUserAdmin && videoList.length > 1 && (
                        <div 
                          onClick={(e) => e.stopPropagation()} 
                          className="inline-flex items-center gap-1 bg-slate-900/90 border border-slate-700 hover:border-[#FF5A1F] rounded-lg px-2 py-0.5 text-xs text-slate-300 transition-colors"
                          title="Cambiar orden de este video"
                        >
                          <span className="text-[10px] text-slate-400 font-bold uppercase">Orden:</span>
                          <select
                            value={videoList.findIndex(v => v.id === video.id) + 1}
                            onChange={(e) => {
                              e.stopPropagation();
                              const fromIdx = videoList.findIndex(v => v.id === video.id);
                              handleReorderVideo(fromIdx, Number(e.target.value) - 1);
                            }}
                            className="bg-transparent text-[#FF5A1F] font-black text-xs focus:outline-none cursor-pointer"
                          >
                            {videoList.map((_, vIdx) => (
                              <option key={vIdx} value={vIdx + 1} className="bg-[#0B1120] text-white">
                                {vIdx + 1}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    {isWatched && (
                      <div className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0 shadow-md">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </div>
                    )}
                  </div>

                  {/* Body: Play Icon + Title & Subtitle */}
                  <div className="flex items-start gap-3 my-1 min-w-0">
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 mt-0.5 transition-all group-hover:scale-105 ${
                      isActive
                        ? 'bg-[#FF5A1F] text-white shadow-md shadow-orange-500/30'
                        : isWatched
                        ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 group-hover:bg-emerald-500 group-hover:text-white'
                        : 'bg-slate-800/90 border border-slate-700 text-slate-200 group-hover:border-[#FF5A1F]/50 group-hover:text-[#FF5A1F]'
                    }`}>
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </div>
                    <div className="space-y-1 min-w-0 flex-1">
                      <h4 className={`text-sm font-bold leading-snug break-words transition-colors ${
                        isActive ? 'text-white' : 'text-slate-200 group-hover:text-white'
                      }`}>
                        {video.title}
                      </h4>
                      {video.subtitle && (
                        <p className="text-xs text-slate-400 font-normal leading-relaxed line-clamp-2 break-words">
                          {video.subtitle}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Bottom Badge: Reproduciendo / Visto / Pendiente + Video Duration on the Right */}
                <div className="mt-4 pt-2 border-t border-slate-800/40 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    {isActive ? (
                      <span key="status-active" className="inline-flex items-center gap-1.5 bg-[#FF5A1F] text-white text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md shadow-sm">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                        <span>REPRODUCIENDO</span>
                      </span>
                    ) : isWatched ? (
                      <span key="status-watched" className="inline-flex items-center gap-1 text-emerald-400 text-[11px] font-bold">
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        <span>Visto</span>
                      </span>
                    ) : (
                      <span key="status-pending" className="inline-flex items-center gap-1 text-slate-400 text-[11px] font-medium">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Pendiente</span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-flex items-center gap-1 text-[11px] font-black text-slate-400 bg-slate-900/60 px-2.5 py-1 rounded-full border border-slate-800/60 shadow-inner">
                      <Clock className="w-3 h-3 text-slate-500" />
                      {video.duration}
                    </span>
                    {/* Botón Editar en tarjeta SOLO para Administrador */}
                    {isUserAdmin && (
                      <button
                        onClick={(e) => handleOpenEditModal(video, e)}
                        className="text-[11px] text-slate-400 hover:text-white hover:bg-slate-800 px-2 py-1 rounded-md border border-slate-800 hover:border-slate-700 flex items-center gap-1 transition-all cursor-pointer"
                        title="Editar video"
                      >
                        <Pencil className="w-3 h-3 text-[#FF5A1F]" />
                        <span>Editar</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Admin "Añadir video" Card */}
          {isUserAdmin && (
            <div
              onClick={handleOpenAddModal}
              className={`relative p-4 rounded-2xl border-2 border-dashed border-slate-800 hover:border-[#FF5A1F]/70 bg-[#070D1A]/50 hover:bg-[#FF5A1F]/[0.03] transition-all cursor-pointer flex flex-col items-center justify-center text-center group min-h-[165px] ${
                isMarquee
                  ? 'w-[280px] sm:w-[305px] md:w-[315px] max-w-[315px] snap-start shrink-0 flex-none'
                  : 'w-full'
              }`}
            >
              <div className="w-11 h-11 rounded-full bg-slate-800/80 border border-slate-700 text-[#FF5A1F] flex items-center justify-center mb-2 group-hover:scale-110 group-hover:bg-[#FF5A1F] group-hover:text-white transition-all shadow-md">
                <Plus className="w-5 h-5 stroke-[2.5]" />
              </div>
              <h4 className="text-sm font-bold text-white group-hover:text-[#FF5A1F] transition-colors">
                Añadir video
              </h4>
              <p className="text-xs text-slate-400 mt-1 max-w-[200px]">
                Agregar nuevo contenido a la lección de este paso
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Modal para Administrador: Añadir Video */}
      {showAddModal && isUserAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#0B1120] border border-slate-800 rounded-2xl sm:rounded-3xl w-full max-w-md p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FF5A1F]/10 border border-[#FF5A1F]/20 flex items-center justify-center text-[#FF5A1F]">
                  <Video className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">Añadir Video</h3>
                  <p className="text-xs text-slate-400">Nuevo video para este paso</p>
                </div>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="w-8 h-8 rounded-lg bg-slate-800/80 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddVideoSubmit} className="space-y-4 text-left">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  TÍTULO DEL VIDEO *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej. Estrategia de Cierre Rápido"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  SUBTÍTULO O DESCRIPCIÓN BREVE
                </label>
                <input
                  type="text"
                  placeholder="Ej. Explicación paso a paso del embudo"
                  value={formSubtitle}
                  onChange={(e) => setFormSubtitle(e.target.value)}
                  className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                    TIPO DE VIDEO
                  </label>
                  <select
                    value={formType}
                    onChange={(e) => setFormType(e.target.value as 'Principal' | 'Complementario')}
                    className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  >
                    <option value="Complementario">Complementario</option>
                    <option value="Principal">Principal</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                    DURACIÓN
                  </label>
                  <input
                    type="text"
                    placeholder="3:00"
                    value={formDuration}
                    onChange={(e) => setFormDuration(e.target.value)}
                    className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#FF5A1F]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  URL DEL VIDEO (YOUTUBE / VIMEO / EMBED) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="https://www.youtube.com/embed/..."
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>

              {/* Control de visibilidad del video (Habilitado / Deshabilitado) */}
              <div className="bg-[#060a12] border border-slate-800 rounded-xl p-3.5 flex items-center justify-between">
                <div>
                  <label className="block text-xs font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                    {formIsActive ? <Eye className="w-3.5 h-3.5 text-emerald-400" /> : <EyeOff className="w-3.5 h-3.5 text-red-400" />}
                    <span>ESTADO DEL VIDEO</span>
                  </label>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {formIsActive ? 'Visible para todos los usuarios' : 'Oculto (desactivado para usuarios)'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFormIsActive(!formIsActive)}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                    formIsActive ? 'bg-emerald-500' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      formIsActive ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 rounded-xl text-sm font-bold bg-[#FF5A1F] text-white hover:bg-[#ff6d38] transition-all shadow-lg shadow-orange-500/20 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Guardar Video</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal para Administrador: Editar / Eliminar Video */}
      {showEditModal && editingVideo && isUserAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#0B1120] border border-slate-800 rounded-2xl sm:rounded-3xl w-full max-w-md p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FF5A1F]/10 border border-[#FF5A1F]/20 flex items-center justify-center text-[#FF5A1F]">
                  <Pencil className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">Editar Video</h3>
                  <p className="text-xs text-slate-400">Modifica los detalles del video master</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowEditModal(false);
                  setEditingVideo(null);
                }}
                className="w-8 h-8 rounded-lg bg-slate-800/80 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditVideoSubmit} className="space-y-4 text-left">
              {/* Campo ORDEN DE APARICIÓN */}
              <div>
                <label className="block text-xs font-semibold text-amber-400 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                  <span>ORDEN DE APARICIÓN (POSICIÓN)</span>
                  <span className="text-[10px] text-slate-400 normal-case font-normal">Posición del video en la lista</span>
                </label>
                <select
                  value={formPositionOrder}
                  onChange={(e) => setFormPositionOrder(Number(e.target.value))}
                  className="w-full bg-[#060a12] border border-amber-500/50 rounded-xl px-3.5 py-2.5 text-sm text-white font-bold focus:outline-none focus:border-[#FF5A1F]"
                >
                  {videoList.map((_, idx) => (
                    <option key={idx} value={idx + 1} className="bg-[#0B1120] text-white">
                      Orden {idx + 1} {idx + 1 === (videoList.findIndex(v => v.id === editingVideo.id) + 1) ? '(Posición actual)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  TÍTULO DEL VIDEO *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej. Estrategia de Cierre Rápido"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  SUBTÍTULO O DESCRIPCIÓN BREVE
                </label>
                <input
                  type="text"
                  placeholder="Ej. Explicación paso a paso del embudo"
                  value={formSubtitle}
                  onChange={(e) => setFormSubtitle(e.target.value)}
                  className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                    TIPO DE VIDEO
                  </label>
                  <select
                    value={formType}
                    onChange={(e) => setFormType(e.target.value as 'Principal' | 'Complementario')}
                    className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  >
                    <option value="Complementario">Complementario</option>
                    <option value="Principal">Principal</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                    DURACIÓN
                  </label>
                  <input
                    type="text"
                    placeholder="3:00"
                    value={formDuration}
                    onChange={(e) => setFormDuration(e.target.value)}
                    className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#FF5A1F]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  URL DEL VIDEO (YOUTUBE / VIMEO / EMBED) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="https://www.youtube.com/embed/..."
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  className="w-full bg-[#060a12] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>

              {/* Control de visibilidad del video (Habilitado / Deshabilitado) */}
              <div className="bg-[#060a12] border border-slate-800 rounded-xl p-3.5 flex items-center justify-between">
                <div>
                  <label className="block text-xs font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                    {formIsActive ? <Eye className="w-3.5 h-3.5 text-emerald-400" /> : <EyeOff className="w-3.5 h-3.5 text-red-400" />}
                    <span>ESTADO DEL VIDEO</span>
                  </label>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {formIsActive ? 'Visible para todos los usuarios' : 'Oculto (desactivado para usuarios)'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFormIsActive(!formIsActive)}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                    formIsActive ? 'bg-emerald-500' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      formIsActive ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Botón Eliminar abajo en el modal de edición + botones de Acción */}
              <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => handleDeleteVideo(editingVideo.id)}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white border border-red-500/30 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="Eliminar este video"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Eliminar video</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowEditModal(false);
                      setEditingVideo(null);
                    }}
                    className="px-3.5 py-2 rounded-xl text-sm font-semibold text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-4 py-2 rounded-xl text-sm font-bold bg-[#FF5A1F] text-white hover:bg-[#ff6d38] transition-all shadow-lg shadow-orange-500/20 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>Guardar Cambios</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
