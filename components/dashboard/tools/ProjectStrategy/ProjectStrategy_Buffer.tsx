import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Circle,
  ExternalLink,
  Facebook,
  Instagram,
  Repeat,
  ShieldAlert,
  Sparkles,
  Video,
  Youtube,
  Clock,
  ArrowRight,
} from 'lucide-react';
import { useOutletContext, useParams } from 'react-router-dom';
import { StepHeaderCard } from '../../wizard/StepHeaderCard';
import { StepVideoContainer, VideoItem } from '../../wizard/StepVideoContainer';
import {
  TOTAL_IMPLEMENTATION_STEPS,
  formatStepLabel,
  getStepNumberBySection,
} from '../../../../config/implementationSteps';

interface ProjectStrategy_BufferProps {
  totalSteps?: number;
  overrideProjectId?: string;
  user?: any;
  isAdmin?: boolean;
  onGoToNextStep?: () => void;
}

type BufferChannelId = 'instagram' | 'facebook' | 'tiktok' | 'youtube';

interface BufferChannelItem {
  id: BufferChannelId;
  name: string;
  subtitle: string;
  requirementTitle: string;
  requirementTip: string;
  icon: React.ReactNode;
  accentBorder: string;
}

const BUFFER_DEFAULT_FALLBACK_VIDEOS: VideoItem[] = [
  {
    id: 'buffer_v1',
    stepNumber: getStepNumberBySection('buffer'),
    sectionKey: 'buffer',
    type: 'Principal',
    title: 'Introducción a Buffer y Cómo Crear tu Cuenta Gratis',
    subtitle: 'Por qué automatizar tus redes y cómo activar tu cuenta gratuita paso a paso',
    duration: '4:30',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 1,
  },
  {
    id: 'buffer_v2',
    stepNumber: getStepNumberBySection('buffer'),
    sectionKey: 'buffer',
    type: 'Complementario',
    title: 'Cómo Conectar Instagram y Facebook a Buffer',
    subtitle: 'Vincula tu cuenta profesional de Instagram y tu Fanpage sin errores de permisos',
    duration: '5:15',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 2,
  },
  {
    id: 'buffer_v3',
    stepNumber: getStepNumberBySection('buffer'),
    sectionKey: 'buffer',
    type: 'Complementario',
    title: 'Cómo Conectar TikTok a Buffer',
    subtitle: 'Autoriza tu perfil de TikTok y deja lista la publicación directa automática',
    duration: '4:10',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 3,
  },
  {
    id: 'buffer_v4',
    stepNumber: getStepNumberBySection('buffer'),
    sectionKey: 'buffer',
    type: 'Complementario',
    title: 'Cómo Conectar YouTube Shorts a Buffer',
    subtitle: 'Conecta tu canal de YouTube para programar tus Shorts junto al resto de redes',
    duration: '4:20',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 4,
  },
  {
    id: 'buffer_v5',
    stepNumber: getStepNumberBySection('buffer'),
    sectionKey: 'buffer',
    type: 'Complementario',
    title: 'Cómo Programar tu Semana Completa en 15 Minutos',
    subtitle: 'Organiza horarios y publica tus Reels, Shorts y Carruseles en piloto automático',
    duration: '6:00',
    videoUrl: 'https://www.youtube.com/embed/x4NdPhJTXxM?rel=0&controls=1&showinfo=0',
    posterImage: 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?auto=format&fit=crop&q=80&w=1200&h=675',
    positionOrder: 5,
  },
];

const BUFFER_CHANNELS: BufferChannelItem[] = [
  {
    id: 'instagram',
    name: 'Instagram',
    subtitle: 'Reels y Carruseles en piloto automático',
    requirementTitle: 'Requisito clave antes de conectar',
    requirementTip:
      'Tu cuenta debe estar en modo Profesional (Creador o Empresa) y vinculada a una Página de Facebook para que Meta autorice la publicación automática.',
    icon: <Instagram className="w-5 h-5 text-pink-500" />,
    accentBorder: 'hover:border-pink-500/40',
  },
  {
    id: 'facebook',
    name: 'Facebook (Fanpage)',
    subtitle: 'Publicación simultánea junto con Instagram',
    requirementTitle: 'Requisito clave antes de conectar',
    requirementTip:
      'Conecta siempre tu Página (Fanpage), no tu perfil personal, y asegúrate de aceptar todos los permisos de administrador en la ventana de Meta.',
    icon: <Facebook className="w-5 h-5 text-blue-500" />,
    accentBorder: 'hover:border-blue-500/40',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    subtitle: 'Videos cortos diarios sin publicar a mano',
    requirementTitle: 'Requisito clave antes de conectar',
    requirementTip:
      'Al vincular tu perfil en Buffer, habilita los permisos de publicación directa para que tus videos salgan solos sin tener que aprobar notificaciones.',
    icon: <Video className="w-5 h-5 text-cyan-400" />,
    accentBorder: 'hover:border-cyan-500/40',
  },
  {
    id: 'youtube',
    name: 'YouTube (Shorts)',
    subtitle: 'Reutiliza cada Reel como Short automáticamente',
    requirementTitle: 'Requisito clave antes de conectar',
    requirementTip:
      'Si administras varios canales con el mismo correo, selecciona específicamente el canal o Cuenta de Marca de tu proyecto al autorizar Google.',
    icon: <Youtube className="w-5 h-5 text-red-500" />,
    accentBorder: 'hover:border-red-500/40',
  },
];

export const ProjectStrategy_Buffer: React.FC<ProjectStrategy_BufferProps> = ({
  totalSteps = TOTAL_IMPLEMENTATION_STEPS,
  overrideProjectId,
  user: propUser,
  isAdmin: propIsAdmin,
  onGoToNextStep,
}) => {
  const { id: routeProjectId } = useParams() as { id: string };
  const projectId = overrideProjectId || routeProjectId || 'default';
  const context = useOutletContext() as any;
  const activeUser = propUser || context?.user;
  const isAdmin = propIsAdmin ?? (activeUser?.role === 'admin' || activeUser?.role === 'superuser');

  const storageKey = `buffer_connected_channels_v1_${projectId}`;
  const [connectedChannels, setConnectedChannels] = useState<BufferChannelId[]>([]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setConnectedChannels(parsed);
          return;
        }
      }
      setConnectedChannels([]);
    } catch {
      setConnectedChannels([]);
    }
  }, [storageKey]);

  const toggleChannel = (channelId: BufferChannelId) => {
    setConnectedChannels((prev) => {
      const next = prev.includes(channelId)
        ? prev.filter((id) => id !== channelId)
        : [...prev, channelId];
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const connectedCount = connectedChannels.length;
  const checklistPercentage = Math.round((connectedCount / BUFFER_CHANNELS.length) * 100);
  const currentStepNumber = getStepNumberBySection('buffer');

  return (
    <div className="space-y-8 text-left w-full mx-auto pb-12 animate-in fade-in duration-300">
      {/* Step Header */}
      <StepHeaderCard
        sectionKey="buffer"
        stepNumber={currentStepNumber}
        totalSteps={totalSteps}
        stageNumber={2}
        categoryTitle={formatStepLabel('buffer')}
        title={
          <>
            Automatiza tus <span className="text-[#FF5A1F]">Redes Sociales</span> con Buffer
          </>
        }
        description="Conecta tus perfiles una sola vez para programar tus Reels, Shorts y Carruseles en bloque y publicar todos los días en piloto automático."
      />

      {/* Video Lecciones del Paso (Ancladas por sectionKey="buffer") */}
      <div className="bg-[#0B1120] border border-slate-800/90 rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-xl">
        <StepVideoContainer
          sectionKey="buffer"
          stepNumber={currentStepNumber}
          videos={BUFFER_DEFAULT_FALLBACK_VIDEOS}
          title="Automatización de Redes Sociales con Buffer"
          user={activeUser}
          isAdmin={isAdmin}
        />
      </div>

      {/* Bloque 1: Tarjeta de Acción Rápida para crear cuenta gratuita en Buffer */}
      <div className="bg-[#0B1120] border border-slate-800 rounded-2xl sm:rounded-3xl p-5 sm:p-7 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FF5A1F]/10 border border-[#FF5A1F]/25 text-[#FF5A1F] text-xs font-bold uppercase tracking-wider">
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Herramienta recomendada · Plan gratuito disponible</span>
            </div>
            <h3 className="text-xl sm:text-2xl font-extrabold text-white">
              Crea tu cuenta en Buffer y deja lista tu máquina de publicación
            </h3>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              No necesitas pagar nada para empezar: el plan gratuito de Buffer te permite conectar tus primeros{' '}
              <strong className="text-white">3 canales sin costo</strong> y programar tus publicaciones de la semana en
              un solo lugar, ahorrándote horas cada semana y evitando que abandones por falta de tiempo.
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                Hasta 3 redes gratis para empezar
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                Un mismo video para Reels, TikTok y Shorts
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                Cola automática de horarios diarios
              </span>
            </div>
          </div>

          <div className="shrink-0 flex flex-col sm:flex-row lg:flex-col gap-3">
            <a
              href="https://buffer.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#FF5A1F] hover:bg-[#E04814] text-white font-bold text-sm uppercase tracking-wider shadow-lg shadow-[#FF5A1F]/20 transition-all"
            >
              <span>Crear cuenta gratis en Buffer</span>
              <ExternalLink className="w-4 h-4" />
            </a>
            <span className="text-[11px] text-slate-400 text-center">
              Se abre en una pestaña nueva para que sigas viendo los videos
            </span>
          </div>
        </div>
      </div>

      {/* Bloque 2: Checklist interactivo de conexión de las 4 redes + tips anti-bloqueos */}
      <div className="bg-[#0B1120] border border-slate-800 rounded-2xl sm:rounded-3xl p-5 sm:p-7 space-y-6 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <Repeat className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg sm:text-xl font-extrabold text-white">
                Checklist de Conexión a Buffer
              </h3>
              <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                Marca cada red social conforme la vayas vinculando y revisa el requisito clave para evitar bloqueos.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-xs font-bold text-white">
                {connectedCount} de {BUFFER_CHANNELS.length} conectadas
              </div>
              <div className="w-32 h-1.5 bg-slate-800 rounded-full overflow-hidden mt-1">
                <div
                  className="h-full bg-emerald-400 rounded-full transition-all duration-300"
                  style={{ width: `${checklistPercentage}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {BUFFER_CHANNELS.map((channel) => {
            const isConnected = connectedChannels.includes(channel.id);
            return (
              <div
                key={channel.id}
                onClick={() => toggleChannel(channel.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggleChannel(channel.id);
                  }
                }}
                className={`p-5 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between gap-4 ${
                  isConnected
                    ? 'bg-emerald-500/[0.08] border-emerald-500/40 shadow-md shadow-emerald-500/5'
                    : `bg-[#070C18]/90 border-slate-800 ${channel.accentBorder}`
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
                      {channel.icon}
                    </div>
                    <div>
                      <h4 className="text-base font-bold text-white">{channel.name}</h4>
                      <p className="text-xs text-slate-400">{channel.subtitle}</p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 ${
                      isConnected
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-slate-800/80 text-slate-400 border-slate-700'
                    }`}
                  >
                    {isConnected ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Conectada</span>
                      </>
                    ) : (
                      <>
                        <Circle className="w-3.5 h-3.5 text-slate-500" />
                        <span>Pendiente</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="bg-amber-500/[0.06] border border-amber-500/20 rounded-xl p-3 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="text-xs leading-relaxed">
                    <span className="font-bold text-amber-300 block mb-0.5">{channel.requirementTitle}:</span>
                    <span className="text-slate-300">{channel.requirementTip}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bloque 3: Rutina semanal de 15 minutos con Aprende.Marketing */}
      <div className="bg-[#0B1120] border border-slate-800 rounded-2xl sm:rounded-3xl p-5 sm:p-7 space-y-5 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg sm:text-xl font-extrabold text-white">
              Tu Rutina Semanal en Piloto Automático (15 minutos)
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Aplica este flujo simple cada semana para mantener tus redes activas sin depender de publicar a diario.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-[#070C18]/90 border border-slate-800 rounded-2xl p-4 space-y-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#FF5A1F]">
              <Clock className="w-3.5 h-3.5" /> Paso 1 · Produce en bloque
            </span>
            <h4 className="text-sm font-bold text-white">Prepara 3 a 5 piezas a la vez</h4>
            <p className="text-xs text-slate-400 leading-relaxed">
              Usa los guiones del siguiente paso (Reels Magnéticos, YouTube y Carruseles) para crear el contenido de
              toda la semana en una sola sesión.
            </p>
          </div>

          <div className="bg-[#070C18]/90 border border-slate-800 rounded-2xl p-4 space-y-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#FF5A1F]">
              <CalendarClock className="w-3.5 h-3.5" /> Paso 2 · Sube a Buffer
            </span>
            <h4 className="text-sm font-bold text-white">Programa una sola vez para todas</h4>
            <p className="text-xs text-slate-400 leading-relaxed">
              Carga cada video corto o carrusel en Buffer, selecciona tus canales conectados y elige un horario fijo
              (por ejemplo 1 publicación diaria o Lunes, Miércoles y Viernes).
            </p>
          </div>

          <div className="bg-[#070C18]/90 border border-slate-800 rounded-2xl p-4 space-y-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" /> Paso 3 · Dirige a tu embudo
            </span>
            <h4 className="text-sm font-bold text-white">Convierte vistas en prospectos</h4>
            <p className="text-xs text-slate-400 leading-relaxed">
              Asegúrate de incluir siempre el llamado a la acción hacia tu página de captura o biografía para que el
              tráfico automático se transforme en leads reales.
            </p>
          </div>
        </div>

        {onGoToNextStep && (
          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={onGoToNextStep}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-[#FF5A1F] text-white text-xs font-bold uppercase tracking-wider border border-slate-700 hover:border-[#FF5A1F] transition-all cursor-pointer"
            >
              <span>Ir a {formatStepLabel('hooks')}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
