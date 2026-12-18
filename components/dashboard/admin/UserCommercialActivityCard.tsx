import React from 'react';
import { UserCommercialActivity } from '../../../types';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  Crown,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles
} from 'lucide-react';

interface UserCommercialActivityCardProps {
  activity: UserCommercialActivity | null;
  loading: boolean;
  error?: string | null;
  onRefresh?: () => void;
}

const formatDateTime = (val?: string | null) => {
  if (!val) return 'Pendiente';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return 'Pendiente';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const getStageBadgeClasses = (stageCode?: string) => {
  switch (stageCode) {
    case 'pro_activated':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
    case 'personalized_support_interest':
      return 'bg-orange-500/15 text-orange-300 border-orange-500/35';
    case 'free_limit_reached':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
    case 'content_generated':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    case 'landing_created':
    case 'strategy_configured':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35';
    case 'project_started':
    case 'survey_completed':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
    default:
      return 'bg-gray-800 text-gray-300 border-gray-700';
  }
};

export const UserCommercialActivityCard: React.FC<UserCommercialActivityCardProps> = ({
  activity,
  loading,
  error,
  onRefresh
}) => {
  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-gray-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-[#FF5A1F]" />
        <span>Cargando actividad comercial...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 rounded-xl bg-red-900/20 border border-red-800/60 text-red-300 text-xs flex items-center justify-between gap-3">
        <span>{error}</span>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="px-2.5 py-1 rounded bg-red-900/40 hover:bg-red-900/60 text-red-200 font-semibold shrink-0"
          >
            Reintentar
          </button>
        )}
      </div>
    );
  }

  if (!activity) {
    return (
      <div className="p-6 rounded-xl bg-gray-900/50 border border-gray-800 border-dashed text-center space-y-2">
        <Activity className="w-7 h-7 text-gray-600 mx-auto" />
        <p className="text-sm font-semibold text-gray-300">
          Sin datos de actividad comercial disponibles
        </p>
        <p className="text-xs text-gray-500 max-w-md mx-auto">
          No se encontró información de activación o eventos comerciales para este usuario.
        </p>
      </div>
    );
  }

  const progressPct = activity.progress.totalMilestones > 0
    ? Math.round((activity.progress.completedMilestones / activity.progress.totalMilestones) * 100)
    : 0;

  const summaryCounters = [
    { label: 'Proyectos propios/desbl.', value: activity.counts.projects },
    { label: 'Landings creadas', value: activity.counts.landings },
    { label: 'Reels generados', value: activity.counts.generatedReels },
    { label: 'Carruseles generados', value: activity.counts.generatedCarousels },
    { label: 'Artículos generados', value: activity.counts.generatedArticles },
    { label: 'Topes plan gratuito', value: activity.counts.freePlanLimitHits },
    { label: 'Accesos 1-a-1 / Soporte', value: activity.counts.personalizedSupportHits }
  ];

  return (
    <div className="space-y-4">
      {/* Encabezado resumen (Solo lectura) */}
      <div className="bg-gray-900/80 border border-gray-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#FF5A1F]" />
            <span className="text-xs font-bold uppercase tracking-wider text-gray-300">
              Actividad Comercial y Activación (Solo lectura)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${getStageBadgeClasses(activity.stage.code)}`}>
              <Sparkles className="w-3.5 h-3.5" />
              {activity.stage.label}
            </span>
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                className="p-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-300 transition"
                title="Actualizar actividad comercial"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Barra de progreso + Última actividad relevante */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="bg-black/40 border border-gray-800 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                Progreso del recorrido
              </span>
              <span className="text-xs font-bold text-white">
                {activity.progress.completedMilestones} / {activity.progress.totalMilestones} hitos ({progressPct}%)
              </span>
            </div>
            <div className="h-2 w-full bg-gray-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#FF5A1F] rounded-full transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          <div className="bg-black/40 border border-gray-800 rounded-lg p-3 space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold flex items-center gap-1">
              <Clock className="w-3 h-3 text-sky-400" /> Fecha de última actividad relevante
            </span>
            <p className="text-gray-100 font-semibold">
              {activity.lastRelevantActivity.at ? formatDateTime(activity.lastRelevantActivity.at) : 'Sin registro'}
            </p>
            <p className="text-[11px] text-gray-400">
              {activity.lastRelevantActivity.label}
            </p>
          </div>
        </div>

        {/* Bloque neutral de Activación Efectiva del Plan PRO */}
        <div
          className={`rounded-xl border p-3.5 space-y-2 ${
            activity.proActivation.activatedAt || activity.proActivation.isActivePro
              ? 'bg-amber-950/25 border-amber-700/45'
              : 'bg-gray-950/50 border-gray-800'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Crown
                className={`w-4 h-4 ${
                  activity.proActivation.activatedAt || activity.proActivation.isActivePro
                    ? 'text-amber-400'
                    : 'text-gray-600'
                }`}
              />
              <span className="text-xs font-bold text-white">
                Activación efectiva del plan PRO
              </span>
            </div>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                activity.proActivation.isActivePro
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                  : activity.proActivation.activatedAt
                    ? 'bg-zinc-700/40 text-zinc-300 border-zinc-600/50'
                    : 'bg-gray-800 text-gray-400 border-gray-700'
              }`}
            >
              {activity.proActivation.isActivePro
                ? 'PRO Activo'
                : activity.proActivation.activatedAt
                  ? 'PRO activado anteriormente'
                  : 'Plan gratuito / sin activación PRO'}
            </span>
          </div>

          {activity.proActivation.activatedAt && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] pt-1">
              <div className="bg-black/35 rounded-lg p-2 border border-gray-800/80">
                <span className="text-gray-500 block">Fecha de activación</span>
                <span className="text-gray-200 font-medium">{formatDateTime(activity.proActivation.activatedAt)}</span>
              </div>
              <div className="bg-black/35 rounded-lg p-2 border border-gray-800/80">
                <span className="text-gray-500 block">Origen registrado</span>
                <span className="text-gray-200 font-medium">{activity.proActivation.sourceLabel || 'No especificado'}</span>
              </div>
              <div className="bg-black/35 rounded-lg p-2 border border-gray-800/80">
                <span className="text-gray-500 block">Plan / Nota</span>
                <span className="text-gray-200 font-mono">
                  {activity.proActivation.planSlug || 'pro'}
                  {activity.proActivation.note ? ` · ${activity.proActivation.note}` : ''}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-start gap-2 text-[11px] text-amber-200/85 bg-amber-950/35 border border-amber-800/40 rounded-lg px-3 py-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>{activity.proActivation.disclaimer}</span>
          </div>
        </div>

        {/* Contadores de acciones ejecutadas por el usuario */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {summaryCounters.map((item) => (
            <div
              key={item.label}
              className="bg-black/40 border border-gray-800 rounded-lg p-2.5 text-center"
            >
              <div className="text-base font-bold text-white">{item.value}</div>
              <div className="text-[10px] text-gray-400 leading-tight mt-0.5">{item.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Cronología de hitos de activación */}
      <div className="bg-gray-900/70 border border-gray-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-800">
          <h5 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Hitos del Recorrido Comercial
          </h5>
          <span className="text-[11px] text-gray-500">
            Excluye contenidos heredados automáticamente de proyectos maestros
          </span>
        </div>

        <div className="divide-y divide-gray-800/70">
          {activity.milestones.map((milestone) => (
            <div
              key={milestone.key}
              className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {milestone.completed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-gray-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={milestone.completed ? 'font-semibold text-gray-100' : 'text-gray-400'}>
                      {milestone.label}
                    </span>
                    {milestone.origin === 'tracked' && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
                        Evento registrado
                      </span>
                    )}
                    {milestone.origin === 'existing_table' && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-zinc-700/40 text-zinc-300 border border-zinc-600/40">
                        Registro existente
                      </span>
                    )}
                  </div>
                  {milestone.detail && (
                    <p className="text-[11px] text-gray-400 mt-0.5">{milestone.detail}</p>
                  )}
                </div>
              </div>

              <div className="sm:text-right pl-6 sm:pl-0 shrink-0">
                <span
                  className={`font-mono text-[11px] ${
                    milestone.completed ? 'text-gray-200' : 'text-gray-600'
                  }`}
                >
                  {milestone.completed ? formatDateTime(milestone.occurredAt) : 'Pendiente'}
                </span>
              </div>
            </div>
          ))}
        </div>

        <div className="pt-2 border-t border-gray-800/80 flex items-start gap-2 text-[11px] text-gray-500">
          <Info className="w-3.5 h-3.5 text-gray-500 shrink-0 mt-0.5" />
          <span>
            Vista de solo lectura vinculada a <code className="font-mono text-gray-400">users.id = {activity.userId}</code>.
            Combina la tabla compacta <code className="font-mono text-gray-400">user_commercial_activity</code> con los registros existentes sin almacenar contenido privado ni clasificar activaciones PRO como ventas confirmadas.
          </span>
        </div>
      </div>
    </div>
  );
};
