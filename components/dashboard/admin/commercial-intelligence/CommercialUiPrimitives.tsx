import React from 'react';
import { AlertTriangle, Info, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import { HostingDateBasis, HostingPeriodVolumeRatios } from '../../../../types/commercialIntelligence';
import { DATE_BASIS_LABELS, formatPct } from '../../../../utils/commercialIntelligenceExport';

interface KpiMetricCardProps {
  label: string;
  value: string;
  subtitle?: string;
  secondaryValue?: string;
  accent?: 'default' | 'orange' | 'emerald' | 'sky' | 'amber' | 'violet';
  delta?: {
    absolute?: number | null;
    relativePct?: number | null;
    ppDiff?: number | null;
  } | null;
  showComparison?: boolean;
}

const ACCENT_BORDER: Record<NonNullable<KpiMetricCardProps['accent']>, string> = {
  default: 'border-white/10',
  orange: 'border-[#FF5A1F]/35',
  emerald: 'border-emerald-500/35',
  sky: 'border-sky-500/35',
  amber: 'border-amber-500/35',
  violet: 'border-violet-500/35'
};

const ACCENT_VALUE: Record<NonNullable<KpiMetricCardProps['accent']>, string> = {
  default: 'text-white',
  orange: 'text-[#FF7847]',
  emerald: 'text-emerald-400',
  sky: 'text-sky-400',
  amber: 'text-amber-300',
  violet: 'text-violet-300'
};

export const DeltaBadge: React.FC<{
  absolute?: number | null;
  relativePct?: number | null;
  ppDiff?: number | null;
  compact?: boolean;
}> = ({ absolute, relativePct, ppDiff, compact = false }) => {
  if (ppDiff !== undefined) {
    if (ppDiff === null) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500 tabular-nums">
          <Minus className="w-3 h-3" /> Sin base comparable
        </span>
      );
    }
    const isUp = ppDiff > 0;
    const isDown = ppDiff < 0;
    const tone = isUp
      ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25'
      : isDown
        ? 'text-rose-400 bg-rose-500/10 border-rose-500/25'
        : 'text-zinc-400 bg-zinc-800/80 border-zinc-700';
    return (
      <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-medium tabular-nums ${tone}`}>
        {isUp ? <TrendingUp className="w-3 h-3" /> : isDown ? <TrendingDown className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
        {ppDiff > 0 ? '+' : ''}
        {ppDiff.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} pp
      </span>
    );
  }

  if (absolute === null || absolute === undefined) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500 tabular-nums">
        <Minus className="w-3 h-3" /> N/D
      </span>
    );
  }

  const isUp = absolute > 0;
  const isDown = absolute < 0;
  const tone = isUp
    ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25'
    : isDown
      ? 'text-rose-400 bg-rose-500/10 border-rose-500/25'
      : 'text-zinc-400 bg-zinc-800/80 border-zinc-700';

  const absStr = `${absolute > 0 ? '+' : ''}${absolute.toLocaleString('es-ES', { maximumFractionDigits: 2 })}`;
  const relStr =
    relativePct !== null && relativePct !== undefined
      ? ` (${relativePct > 0 ? '+' : ''}${relativePct.toLocaleString('es-ES', { maximumFractionDigits: 1 })}%)`
      : '';

  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-medium tabular-nums ${tone}`}>
      {isUp ? <TrendingUp className="w-3 h-3" /> : isDown ? <TrendingDown className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
      {absStr}
      {!compact && relStr}
    </span>
  );
};

export const KpiMetricCard: React.FC<KpiMetricCardProps> = ({
  label,
  value,
  subtitle,
  secondaryValue,
  accent = 'default',
  delta,
  showComparison = false
}) => {
  const isUnavailable = value === 'N/D' || value === 'No disponible';
  return (
    <div className={`rounded-xl bg-[#12141B] border ${ACCENT_BORDER[accent]} p-4 flex flex-col justify-between gap-2`}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-zinc-400 leading-snug">{label}</span>
      </div>
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <span className={`text-2xl font-bold tracking-tight tabular-nums ${isUnavailable ? 'text-zinc-500' : ACCENT_VALUE[accent]}`}>
          {value}
        </span>
        {secondaryValue && (
          <span className="text-xs font-medium text-zinc-400 tabular-nums">{secondaryValue}</span>
        )}
      </div>
      {(subtitle || (showComparison && delta)) && (
        <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-white/5">
          {subtitle && <span className="text-[11px] text-zinc-500 leading-tight">{subtitle}</span>}
          {showComparison && delta && (
            <DeltaBadge absolute={delta.absolute} relativePct={delta.relativePct} ppDiff={delta.ppDiff} />
          )}
        </div>
      )}
    </div>
  );
};

export const SectionCard: React.FC<{
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, subtitle, rightSlot, children, className = '' }) => (
  <section className={`rounded-xl bg-[#12141B] border border-white/10 overflow-hidden ${className}`}>
    <div className="px-5 py-4 border-b border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
      <div>
        <h3 className="text-sm font-semibold text-white tracking-tight">{title}</h3>
        {subtitle && <p className="text-xs text-zinc-400 mt-0.5">{subtitle}</p>}
      </div>
      {rightSlot && <div className="flex items-center gap-2 shrink-0">{rightSlot}</div>}
    </div>
    <div className="p-5">{children}</div>
  </section>
);

export const InfoCallout: React.FC<{
  tone?: 'info' | 'warning';
  title?: string;
  children: React.ReactNode;
}> = ({ tone = 'info', title, children }) => {
  const styles =
    tone === 'warning'
      ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
      : 'bg-sky-500/10 border-sky-500/25 text-sky-200';
  const Icon = tone === 'warning' ? AlertTriangle : Info;
  return (
    <div className={`rounded-lg border px-4 py-3 text-xs leading-relaxed flex items-start gap-2.5 ${styles}`}>
      <Icon className="w-4 h-4 shrink-0 mt-0.5" />
      <div>
        {title && <p className="font-semibold mb-0.5">{title}</p>}
        <div className="opacity-90">{children}</div>
      </div>
    </div>
  );
};

export const NonCohortNotice: React.FC<{
  dateBasis: HostingDateBasis;
  periodVolumeRatios: HostingPeriodVolumeRatios | null;
}> = ({ dateBasis, periodVolumeRatios }) => {
  if (dateBasis === 'visit') return null;
  return (
    <InfoCallout
      tone="warning"
      title={`Base temporal activa: ${DATE_BASIS_LABELS[dateBasis]} (no es cohorte de visita)`}
    >
      <p>
        Con <span className="font-mono">{dateBasis}</span>, las sesiones y las conversiones del período provienen de
        poblaciones distintas. Las tasas de conversión de cohorte dependientes de visita se muestran como{' '}
        <span className="font-semibold">N/D</span> y las proporciones de volumen del período se separan explícitamente
        como ratios de referencia.
      </p>
      {periodVolumeRatios && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2.5 pt-2.5 border-t border-amber-500/20 tabular-nums">
          <div>
            <span className="block text-[11px] opacity-80">Compras / sesiones período</span>
            <span className="font-semibold">{formatPct(periodVolumeRatios.verifiedPurchasesToPeriodSessionsPct)}</span>
          </div>
          <div>
            <span className="block text-[11px] opacity-80">Compras / sesiones clic DH</span>
            <span className="font-semibold">
              {formatPct(periodVolumeRatios.verifiedPurchasesToPeriodDreamhostClickSessionsPct)}
            </span>
          </div>
          <div>
            <span className="block text-[11px] opacity-80">Activ. PRO / sesiones período</span>
            <span className="font-semibold">{formatPct(periodVolumeRatios.proActivationsToPeriodSessionsPct)}</span>
          </div>
          <div>
            <span className="block text-[11px] opacity-80">Activ. PRO / compras período</span>
            <span className="font-semibold">
              {formatPct(periodVolumeRatios.proActivationsToPeriodVerifiedPurchasesPct)}
            </span>
          </div>
        </div>
      )}
    </InfoCallout>
  );
};

export const LoadingTabSkeleton: React.FC<{ label?: string }> = ({ label = 'Cargando métricas comerciales...' }) => (
  <div className="space-y-4">
    <div className="text-xs text-zinc-400">{label}</div>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {Array.from({ length: 8 }).map((_, idx) => (
        <div key={idx} className="h-24 rounded-xl bg-[#12141B] border border-white/10 animate-pulse" />
      ))}
    </div>
    <div className="h-72 rounded-xl bg-[#12141B] border border-white/10 animate-pulse" />
  </div>
);

export const ErrorTabBanner: React.FC<{
  message: string;
  code?: string | null;
  onRetry?: () => void;
}> = ({ message, code, onRetry }) => (
  <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
    <div className="flex items-start gap-3">
      <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
      <div>
        <h4 className="text-sm font-semibold text-rose-200">No se pudieron cargar los datos de esta vista</h4>
        <p className="text-xs text-rose-200/80 mt-1">{message}</p>
        {code && <p className="text-[11px] font-mono text-rose-300/70 mt-1">Código: {code}</p>}
      </div>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="px-3.5 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-xs font-semibold text-rose-100 transition shrink-0"
      >
        Reintentar consulta
      </button>
    )}
  </div>
);
