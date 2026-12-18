import React from 'react';
import {
  UserAttribution,
  AttributionTouch,
  AttributionDiagnostic
} from '../../../types';
import {
  Loader2,
  Compass,
  ShieldCheck,
  ShieldAlert,
  Clock,
  Globe,
  Link2,
  Tag,
  Megaphone,
  Layers,
  Info,
  AlertTriangle,
  Sparkles
} from 'lucide-react';

interface UserAttributionCardProps {
  attribution: UserAttribution | null;
  diagnostic?: AttributionDiagnostic | null;
  loading: boolean;
  error?: string | null;
}

const formatDateTime = (val?: string | null) => {
  if (!val) return 'No registrada';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return 'No registrada';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const getChannelBadgeClasses = (channel?: string | null) => {
  switch (channel) {
    case 'youtube_ads':
      return 'bg-red-500/15 text-red-300 border-red-500/30';
    case 'google_ads_unspecified':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'facebook_ads':
      return 'bg-blue-500/15 text-blue-300 border-blue-500/30';
    case 'instagram_ads':
      return 'bg-pink-500/15 text-pink-300 border-pink-500/30';
    case 'youtube_organic':
      return 'bg-rose-900/30 text-rose-300 border-rose-700/40';
    case 'facebook_organic':
      return 'bg-sky-900/30 text-sky-300 border-sky-700/40';
    case 'instagram_organic':
      return 'bg-fuchsia-900/30 text-fuchsia-300 border-fuchsia-700/40';
    case 'whatsapp':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'other_referral':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
    case 'direct':
      return 'bg-zinc-700/40 text-zinc-200 border-zinc-600/50';
    default:
      return 'bg-gray-800 text-gray-400 border-gray-700';
  }
};

const getConsentBadge = (status?: string, revokedAt?: string | null) => {
  if (revokedAt) {
    return {
      label: 'Consentimiento revocado',
      classes: 'bg-red-500/15 text-red-300 border-red-500/30',
      Icon: ShieldAlert
    };
  }
  switch (status) {
    case 'granted':
      return {
        label: 'Consentimiento concedido',
        classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        Icon: ShieldCheck
      };
    case 'denied':
      return {
        label: 'Consentimiento rechazado',
        classes: 'bg-red-500/15 text-red-300 border-red-500/30',
        Icon: ShieldAlert
      };
    case 'pending':
      return {
        label: 'Sin decisión de consentimiento',
        classes: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        Icon: Clock
      };
    default:
      return {
        label: 'Estado desconocido',
        classes: 'bg-gray-800 text-gray-400 border-gray-700',
        Icon: Info
      };
  }
};

const getDiagnosticStyle = (state?: AttributionDiagnostic['state']) => {
  switch (state) {
    case 'captured':
      return {
        container: 'bg-emerald-950/30 border-emerald-800/50 text-emerald-200',
        badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        Icon: ShieldCheck
      };
    case 'no_consent':
      return {
        container: 'bg-amber-950/30 border-amber-800/50 text-amber-200',
        badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        Icon: ShieldAlert
      };
    case 'no_attribution':
      return {
        container: 'bg-zinc-900/70 border-zinc-700/60 text-zinc-200',
        badge: 'bg-zinc-700/40 text-zinc-300 border-zinc-600/50',
        Icon: Info
      };
    case 'persistence_error':
      return {
        container: 'bg-red-950/40 border-red-800/60 text-red-200',
        badge: 'bg-red-500/20 text-red-300 border-red-500/40',
        Icon: AlertTriangle
      };
    case 'legacy_user':
    default:
      return {
        container: 'bg-gray-900/60 border-gray-800 text-gray-300',
        badge: 'bg-gray-800 text-gray-400 border-gray-700',
        Icon: Compass
      };
  }
};

const DiagnosticBanner: React.FC<{ diagnostic: AttributionDiagnostic }> = ({ diagnostic }) => {
  const style = getDiagnosticStyle(diagnostic.state);
  const Icon = style.Icon;
  return (
    <div className={`rounded-xl border p-3.5 flex flex-wrap items-start justify-between gap-3 ${style.container}`}>
      <div className="flex items-start gap-2.5">
        <Icon className="w-4 h-4 mt-0.5 shrink-0" />
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold">{diagnostic.label}</span>
            <span className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase border ${style.badge}`}>
              {diagnostic.state}
            </span>
          </div>
          <p className="text-xs opacity-85">{diagnostic.description}</p>
          {(diagnostic.errorCode || diagnostic.recordedAt) && (
            <p className="text-[11px] opacity-70 font-mono pt-0.5">
              {diagnostic.errorCode ? `Código técnico: ${diagnostic.errorCode}` : ''}
              {diagnostic.errorCode && diagnostic.recordedAt ? ' • ' : ''}
              {diagnostic.recordedAt ? `Registrado: ${formatDateTime(diagnostic.recordedAt)}` : ''}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

const TouchDetailBlock: React.FC<{
  title: string;
  subtitle: string;
  channel?: string | null;
  channelLabel?: string | null;
  touch?: AttributionTouch | null;
  accent?: 'default' | 'paid';
  emptyMessage?: string;
}> = ({
  title,
  subtitle,
  channel,
  channelLabel,
  touch,
  accent = 'default',
  emptyMessage = 'Sin parámetros ni referentes capturados en este punto de contacto.'
}) => {
  const rows: { label: string; value?: string | null; mono?: boolean }[] = touch
    ? [
        { label: 'Fecha de visita', value: formatDateTime(touch.visited_at) },
        { label: 'Página de entrada', value: touch.landing_page, mono: true },
        { label: 'Dominio referente', value: touch.referrer_domain, mono: true },
        { label: 'utm_source', value: touch.utm_source, mono: true },
        { label: 'utm_medium', value: touch.utm_medium, mono: true },
        { label: 'utm_campaign', value: touch.utm_campaign, mono: true },
        { label: 'utm_content', value: touch.utm_content, mono: true },
        { label: 'utm_term', value: touch.utm_term, mono: true },
        { label: 'utm_id', value: touch.utm_id, mono: true },
        { label: 'campaign_id', value: touch.campaign_id, mono: true },
        { label: 'adgroup_id', value: touch.adgroup_id, mono: true },
        { label: 'ad_id', value: touch.ad_id, mono: true },
        { label: 'gclid', value: touch.gclid, mono: true },
        { label: 'gbraid', value: touch.gbraid, mono: true },
        { label: 'wbraid', value: touch.wbraid, mono: true },
        { label: 'fbclid', value: touch.fbclid, mono: true }
      ]
    : [];

  const hasAnySignal = rows.some((r) => r.label !== 'Fecha de visita' && Boolean(r.value));
  const isPaidAccent = accent === 'paid';

  return (
    <div
      className={`rounded-xl p-4 space-y-3 border ${
        isPaidAccent
          ? 'bg-orange-950/15 border-[#FF5A1F]/35'
          : 'bg-gray-900/70 border-gray-800'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-gray-800">
        <div>
          <h5 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
            {isPaidAccent ? (
              <Sparkles className="w-3.5 h-3.5 text-[#FF5A1F]" />
            ) : (
              <Layers className="w-3.5 h-3.5 text-[#FF5A1F]" />
            )}
            {title}
          </h5>
          <p className="text-[11px] text-gray-500 mt-0.5">{subtitle}</p>
        </div>
        {channelLabel ? (
          <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${getChannelBadgeClasses(channel)}`}>
            {channelLabel}
          </span>
        ) : (
          <span className="px-2.5 py-1 rounded-lg text-[11px] font-medium border bg-gray-800/80 text-gray-400 border-gray-700">
            Sin contacto de pago
          </span>
        )}
      </div>

      {!touch || !hasAnySignal ? (
        <p className="text-xs text-gray-500 italic py-2">{emptyMessage}</p>
      ) : (
        <div className="space-y-1.5 text-xs">
          {rows.map((row) => {
            if (!row.value) return null;
            return (
              <div
                key={row.label}
                className="flex items-start justify-between gap-3 py-1 border-b border-gray-800/60 last:border-b-0"
              >
                <span className="text-gray-400 shrink-0">{row.label}</span>
                <span
                  className={`text-right text-gray-200 break-all ${row.mono ? 'font-mono text-[11px]' : 'font-medium'}`}
                >
                  {row.value}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const UserAttributionCard: React.FC<UserAttributionCardProps> = ({
  attribution,
  diagnostic,
  loading,
  error
}) => {
  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-gray-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-[#FF5A1F]" />
        <span>Cargando datos de atribución...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 rounded-xl bg-red-900/20 border border-red-800/60 text-red-300 text-xs">
        {error}
      </div>
    );
  }

  if (!attribution) {
    if (diagnostic) {
      return (
        <div className="space-y-3">
          <DiagnosticBanner diagnostic={diagnostic} />
          <div className="p-5 rounded-xl bg-gray-900/50 border border-gray-800 border-dashed text-center space-y-1.5">
            {diagnostic.state === 'persistence_error' ? (
              <AlertTriangle className="w-6 h-6 text-red-400 mx-auto" />
            ) : (
              <Compass className="w-6 h-6 text-gray-600 mx-auto" />
            )}
            <p className="text-sm font-semibold text-gray-300">
              {diagnostic.state === 'persistence_error'
                ? 'Error técnico al guardar la atribución en el registro'
                : 'Sin registro en user_attribution'}
            </p>
            <p className="text-xs text-gray-500 max-w-md mx-auto">
              {diagnostic.description}
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="p-6 rounded-xl bg-gray-900/50 border border-gray-800 border-dashed text-center space-y-2">
        <Compass className="w-7 h-7 text-gray-600 mx-auto" />
        <p className="text-sm font-semibold text-gray-300">
          Sin datos de atribución registrados
        </p>
        <p className="text-xs text-gray-500 max-w-md mx-auto">
          Este usuario fue registrado antes de activar la atribución de Fase 1A o no cuenta con un registro asociado en <code className="font-mono text-gray-400">user_attribution</code>.
        </p>
      </div>
    );
  }

  const consentBadge = getConsentBadge(attribution.consentStatus, attribution.revokedAt);
  const ConsentIcon = consentBadge.Icon;
  const primaryCampaign =
    attribution.lastPaidTouch?.utm_campaign ||
    attribution.firstTouch?.utm_campaign ||
    attribution.lastTouch?.utm_campaign ||
    attribution.lastPaidTouch?.campaign_id ||
    attribution.firstTouch?.campaign_id ||
    attribution.lastTouch?.campaign_id ||
    'No especificada';
  const primaryAd =
    attribution.lastPaidTouch?.ad_id ||
    attribution.firstTouch?.ad_id ||
    attribution.lastTouch?.ad_id ||
    attribution.lastPaidTouch?.utm_content ||
    attribution.firstTouch?.utm_content ||
    attribution.lastTouch?.utm_content ||
    'No especificado';

  return (
    <div className="space-y-4">
      {diagnostic && <DiagnosticBanner diagnostic={diagnostic} />}

      {/* Encabezado resumen (Solo lectura) */}
      <div className="bg-gray-900/80 border border-gray-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-[#FF5A1F]" />
            <span className="text-xs font-bold uppercase tracking-wider text-gray-300">
              Resumen de Adquisición (Solo lectura)
            </span>
          </div>
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${consentBadge.classes}`}>
            <ConsentIcon className="w-3.5 h-3.5" />
            {consentBadge.label}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="bg-black/40 border border-gray-800 rounded-lg p-3">
            <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold block mb-1">
              Canal Principal
            </span>
            <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold border ${getChannelBadgeClasses(attribution.acquisitionChannel)}`}>
              {attribution.acquisitionChannelLabel}
            </span>
          </div>

          <div className="bg-black/40 border border-[#FF5A1F]/25 rounded-lg p-3">
            <span className="text-[10px] uppercase tracking-wider text-[#FF5A1F] font-bold flex items-center gap-1 mb-1">
              <Sparkles className="w-3 h-3" /> Last Paid Touch
            </span>
            {attribution.lastPaidTouchChannelLabel ? (
              <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold border ${getChannelBadgeClasses(attribution.lastPaidTouchChannel)}`}>
                {attribution.lastPaidTouchChannelLabel}
              </span>
            ) : (
              <span className="text-gray-500 italic text-[11px]">Sin contacto de pago</span>
            )}
          </div>

          <div className="bg-black/40 border border-gray-800 rounded-lg p-3">
            <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold flex items-center gap-1 mb-1">
              <Tag className="w-3 h-3 text-blue-400" /> Campaña
            </span>
            <p className="text-gray-200 font-mono text-[11px] break-all">{primaryCampaign}</p>
          </div>

          <div className="bg-black/40 border border-gray-800 rounded-lg p-3">
            <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold flex items-center gap-1 mb-1">
              <Link2 className="w-3 h-3 text-purple-400" /> Anuncio / Creatividad
            </span>
            <p className="text-gray-200 font-mono text-[11px] break-all">{primaryAd}</p>
          </div>

          <div className="bg-black/40 border border-gray-800 rounded-lg p-3">
            <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold flex items-center gap-1 mb-1">
              <Globe className="w-3 h-3 text-emerald-400" /> Fecha de Captación
            </span>
            <p className="text-gray-200 font-medium">{formatDateTime(attribution.createdAt)}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-500">
          {attribution.consentUpdatedAt && (
            <span>
              Consentimiento actualizado: <span className="text-gray-300">{formatDateTime(attribution.consentUpdatedAt)}</span>
              {attribution.consentPolicyVersion ? ` • Versión: ${attribution.consentPolicyVersion}` : ''}
            </span>
          )}
          {attribution.revokedAt && (
            <span className="text-red-400">
              Revocado el: <span className="font-semibold">{formatDateTime(attribution.revokedAt)}</span> (identificadores purgados)
            </span>
          )}
        </div>
      </div>

      {/* Coexistencia de First Touch, Last Paid Touch y Last Touch */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <TouchDetailBlock
          title="First Touch"
          subtitle="Primer origen de adquisición observado"
          channel={attribution.firstTouchChannel}
          channelLabel={attribution.firstTouchChannelLabel}
          touch={attribution.firstTouch}
        />
        <TouchDetailBlock
          title="Last Paid Touch"
          subtitle="Último contacto publicitario de pago conservado"
          channel={attribution.lastPaidTouchChannel}
          channelLabel={attribution.lastPaidTouchChannelLabel}
          touch={attribution.lastPaidTouch}
          accent="paid"
          emptyMessage="Sin contacto publicitario de pago registrado (o purgado tras revocación de consentimiento)."
        />
        <TouchDetailBlock
          title="Last Touch"
          subtitle="Último origen identificable antes del registro"
          channel={attribution.lastTouchChannel}
          channelLabel={attribution.lastTouchChannelLabel}
          touch={attribution.lastTouch}
        />
      </div>
    </div>
  );
};
