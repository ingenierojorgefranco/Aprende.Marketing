import React, { useMemo, useState } from 'react';
import { Search, ArrowUpDown, CheckCircle2, AlertTriangle } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import {
  AttributionBreakdownKey,
  CurrencyCommissionSummary,
  HostingAttributionResponse,
  HostingEngagementResponse,
  HostingFunnelResponse
} from '../../../../types/commercialIntelligence';
import {
  DATE_BASIS_LABELS,
  formatDateTimeUtc,
  formatInt,
  formatMoney,
  formatPct,
  summarizeConversionTierTotals
} from '../../../../utils/commercialIntelligenceExport';
import { InfoCallout, KpiMetricCard, NonCohortNotice, SectionCard } from './CommercialUiPrimitives';

const BREAKDOWN_OPTIONS: Array<{
  key: AttributionBreakdownKey;
  label: string;
  description: string;
}> = [
  {
    key: 'byLandingChannel',
    label: 'Canal de visita a /hosting',
    description: 'Canal con el que el visitante llegó específicamente a la oferta (distinto al canal de registro).'
  },
  {
    key: 'byAcquisitionChannel',
    label: 'Canal original de adquisición',
    description: 'Canal histórico con el que el usuario se registró en Aprende Marketing (tabla user_attribution).'
  },
  {
    key: 'byCampaign',
    label: 'Campaña (UTM / ID)',
    description: 'Campañas registradas únicamente cuando existe consentimiento de marketing.'
  },
  {
    key: 'byDevice',
    label: 'Dispositivo',
    description: 'Rendimiento comercial separado entre móvil, escritorio, tablet y desconocido.'
  },
  {
    key: 'byOriginType',
    label: 'Tipo de origen',
    description: 'Tráfico interno desde el SaaS vs tráfico externo/directo vs desconocido.'
  },
  {
    key: 'byEntrySource',
    label: 'Punto de entrada',
    description: 'UpgradeModal, banner del panel, navegación interna, referrer externo o tráfico directo.'
  },
  {
    key: 'byAuthGroup',
    label: 'Grupo de autenticación',
    description: 'Usuarios autenticados (al entrar o stitched) frente a visitantes anónimos.'
  },
  {
    key: 'byAuthState',
    label: 'Estado de autenticación detallado',
    description: 'Diferencia usuarios autenticados al entrar, anónimos vinculados después (stitched) y anónimos.'
  },
  {
    key: 'byLandingVersion',
    label: 'Versión de landing',
    description: 'Comparativa entre versiones de la página (por ejemplo v2_pro_offer vs v2_pro_offer_video_right).'
  }
];

// --- TAB I: ADQUISICIÓN Y ATRIBUCIÓN ---

export const AttributionTab: React.FC<{ attribution: HostingAttributionResponse }> = ({ attribution }) => {
  const [selectedBreakdown, setSelectedBreakdown] = useState<AttributionBreakdownKey>('byLandingChannel');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<'sessions' | 'clicks' | 'purchases' | 'pro' | 'rate'>('sessions');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  const isVisitCohort = attribution.meta.filtersApplied.dateBasis === 'visit';
  const activeOption = BREAKDOWN_OPTIONS.find((o) => o.key === selectedBreakdown)!;
  const rawRows = attribution.breakdowns[selectedBreakdown] || [];
  const vpTotals = summarizeConversionTierTotals(attribution.attributionSummary.verifiedPurchases);
  const paTotals = summarizeConversionTierTotals(attribution.attributionSummary.proActivations);

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? rawRows.filter(
          (row) =>
            row.label.toLowerCase().includes(q) ||
            row.key.toLowerCase().includes(q) ||
            (row.landingChannel && row.landingChannel.toLowerCase().includes(q))
        )
      : [...rawRows];

    const mult = sortDir === 'desc' ? -1 : 1;
    filtered.sort((a, b) => {
      if (sortField === 'clicks') return (a.dreamhostOutboundClickSessions - b.dreamhostOutboundClickSessions) * mult;
      if (sortField === 'purchases') {
        return (
          (a.conversions.directAttributed.verifiedPurchases - b.conversions.directAttributed.verifiedPurchases) * mult
        );
      }
      if (sortField === 'pro') {
        return (a.conversions.directAttributed.proActivations - b.conversions.directAttributed.proActivations) * mult;
      }
      if (sortField === 'rate') {
        const ra = a.conversionRates.sessionToVerifiedPurchasePct ?? -1;
        const rb = b.conversionRates.sessionToVerifiedPurchasePct ?? -1;
        return (ra - rb) * mult;
      }
      return (a.sessions - b.sessions) * mult;
    });
    return filtered;
  }, [rawRows, searchQuery, sortField, sortDir]);

  const topChartRows = useMemo(
    () =>
      filteredAndSorted.slice(0, 10).map((r) => ({
        name: r.label.length > 26 ? `${r.label.slice(0, 26)}…` : r.label,
        Sesiones: r.sessions,
        'Clics DH': r.dreamhostOutboundClickSessions,
        Compras: r.conversions.directAttributed.verifiedPurchases
      })),
    [filteredAndSorted]
  );

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  return (
    <div className="space-y-6">
      <NonCohortNotice
        dateBasis={attribution.meta.filtersApplied.dateBasis}
        periodVolumeRatios={attribution.attributionSummary.periodVolumeRatios}
      />

      <InfoCallout tone="info" title="Separación estricta entre canal original de adquisición y canal de visita">
        El <span className="font-semibold text-white">canal original de adquisición</span> refleja cómo llegó el usuario
        cuando creó su cuenta en Aprende Marketing; el <span className="font-semibold text-white">canal de visita</span>{' '}
        refleja cómo llegó específicamente a <span className="font-mono">/hosting</span> o{' '}
        <span className="font-mono">/oferta</span>. Sin consentimiento de marketing o evidencia atribuible, los segmentos
        aparecen como <span className="font-mono">unknown</span>.
      </InfoCallout>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiMetricCard
          label="Compras verificadas (total comercial)"
          value={formatInt(vpTotals?.allTiersTotal)}
          subtitle={`Directas: ${formatInt(vpTotals?.directTotal)} · Otros niveles: ${formatInt(vpTotals?.nonDirectTotal)}`}
          accent="emerald"
        />
        <KpiMetricCard
          label="Compras atribuidas directamente"
          value={formatInt(vpTotals?.directTotal)}
          subtitle={`${formatInt(vpTotals?.directUniqueUsers)} usuarios únicos · ${formatInt(vpTotals?.directUniqueSessions)} sesiones`}
          accent="emerald"
        />
        <KpiMetricCard
          label="Activaciones PRO (total comercial)"
          value={formatInt(paTotals?.allTiersTotal)}
          subtitle={`Directas: ${formatInt(paTotals?.directTotal)} · Otros niveles: ${formatInt(paTotals?.nonDirectTotal)}`}
          accent="violet"
        />
        <KpiMetricCard
          label="Activaciones PRO atribuidas"
          value={formatInt(paTotals?.directTotal)}
          subtitle={`${formatInt(paTotals?.directUniqueUsers)} usuarios únicos · ${formatInt(paTotals?.directUniqueSessions)} sesiones`}
          accent="violet"
        />
      </div>

      {/* Selector de dimensión */}
      <div className="flex flex-wrap gap-2">
        {BREAKDOWN_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() => {
              setSelectedBreakdown(opt.key);
              setSearchQuery('');
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
              selectedBreakdown === opt.key
                ? 'bg-[#FF5A1F] border-[#FF5A1F] text-white'
                : 'bg-[#12141B] border-white/10 text-zinc-300 hover:border-white/25 hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {topChartRows.length > 0 && (
        <SectionCard title={`Comparativa: ${activeOption.label}`} subtitle={activeOption.description}>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topChartRows} margin={{ top: 8, right: 16, left: -10, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="name" stroke="#A1A1AA" fontSize={11} interval={0} angle={-12} textAnchor="end" height={46} />
                <YAxis stroke="#71717A" fontSize={11} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#181A22',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: '8px',
                    fontSize: '12px'
                  }}
                />
                <Bar dataKey="Sesiones" fill="#FF5A1F" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Clics DH" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Compras" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>
      )}

      <SectionCard
        title={`Tabla detallada: ${activeOption.label}`}
        subtitle={`${filteredAndSorted.length} segmentos mostrados`}
        rightSlot={
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar segmento..."
              className="pl-8 pr-3 py-1.5 rounded-lg bg-black/40 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#FF5A1F]"
            />
          </div>
        }
      >
        {filteredAndSorted.length === 0 ? (
          <p className="text-xs text-zinc-400">No hay segmentos que coincidan con la búsqueda actual.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
                <tr>
                  <th className="pb-2 pr-3">Segmento</th>
                  <th className="pb-2 px-2 text-right">
                    <button type="button" onClick={() => toggleSort('sessions')} className="inline-flex items-center gap-1 hover:text-white">
                      Sesiones <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="pb-2 px-2 text-right">Visitantes</th>
                  <th className="pb-2 px-2 text-right">Vídeo ini / comp</th>
                  <th className="pb-2 px-2 text-right">WhatsApp</th>
                  <th className="pb-2 px-2 text-right">
                    <button type="button" onClick={() => toggleSort('clicks')} className="inline-flex items-center gap-1 hover:text-white">
                      Clics DH <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="pb-2 px-2 text-right">
                    <button type="button" onClick={() => toggleSort('purchases')} className="inline-flex items-center gap-1 hover:text-white">
                      Compras (dir) <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="pb-2 px-2 text-right">
                    <button type="button" onClick={() => toggleSort('pro')} className="inline-flex items-center gap-1 hover:text-white">
                      PRO (dir) <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="pb-2 px-2 text-right">
                    <button type="button" onClick={() => toggleSort('rate')} className="inline-flex items-center gap-1 hover:text-white">
                      {isVisitCohort ? 'Ses -> Compra' : 'Ratio vol.'} <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="pb-2 px-2 text-right">Clic DH → Compra</th>
                  <th className="pb-2 pl-2 text-right">Compra → PRO</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-zinc-200">
                {filteredAndSorted.map((row) => (
                  <tr key={row.key} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-white">{row.label}</div>
                      <div className="text-[10px] font-mono text-zinc-500">
                        {row.landingChannel ? `Canal: ${row.landingChannel}` : row.key}
                        {row.isPaid ? ' · Pago' : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold text-white">{formatInt(row.sessions)}</td>
                    <td className="py-2.5 px-2 text-right text-zinc-300">{formatInt(row.uniqueVisitors)}</td>
                    <td className="py-2.5 px-2 text-right text-zinc-300">
                      {formatInt(row.videoStartSessions)} / {formatInt(row.videoCompleteSessions)}
                    </td>
                    <td className="py-2.5 px-2 text-right text-zinc-300">{formatInt(row.whatsappClickSessions)}</td>
                    <td className="py-2.5 px-2 text-right text-amber-300">
                      {formatInt(row.dreamhostOutboundClickSessions)}
                      <span className="text-zinc-500 text-[10px] ml-1">({formatInt(row.dreamhostOutboundClickEvents)} ev)</span>
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold text-emerald-400">
                      {formatInt(row.conversions.directAttributed.verifiedPurchases)}
                      {row.conversions.inferred.verifiedPurchases +
                        row.conversions.ambiguous.verifiedPurchases +
                        row.conversions.unattributedOrUnknown.verifiedPurchases >
                        0 && (
                        <span className="block text-[10px] font-normal text-zinc-500">
                          +
                          {formatInt(
                            row.conversions.inferred.verifiedPurchases +
                              row.conversions.ambiguous.verifiedPurchases +
                              row.conversions.unattributedOrUnknown.verifiedPurchases
                          )}{' '}
                          otros niveles
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold text-violet-300">
                      {formatInt(row.conversions.directAttributed.proActivations)}
                      {row.conversions.inferred.proActivations +
                        row.conversions.ambiguous.proActivations +
                        row.conversions.unattributedOrUnknown.proActivations >
                        0 && (
                        <span className="block text-[10px] font-normal text-zinc-500">
                          +
                          {formatInt(
                            row.conversions.inferred.proActivations +
                              row.conversions.ambiguous.proActivations +
                              row.conversions.unattributedOrUnknown.proActivations
                          )}{' '}
                          otros niveles
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      {isVisitCohort
                        ? formatPct(row.conversionRates.sessionToVerifiedPurchasePct)
                        : formatPct(row.periodVolumeRatios?.verifiedPurchasesToPeriodSessionsPct)}
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      {isVisitCohort
                        ? formatPct(row.conversionRates.dreamhostClickSessionToVerifiedPurchasePct)
                        : 'N/D'}
                    </td>
                    <td className="py-2.5 pl-2 text-right">
                      {formatPct(row.conversionRates.verifiedPurchaseToProActivationPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
};

// --- TAB J + K: COMPRAS, ACTIVACIONES PRO Y COMISIONES DREAMHOST ---

const CommissionCurrencyTable: React.FC<{
  rows: CurrencyCommissionSummary[];
  emptyMessage: string;
}> = ({ rows, emptyMessage }) => {
  if (rows.length === 0) {
    return <p className="text-xs text-zinc-400">{emptyMessage}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs text-left tabular-nums">
        <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
          <tr>
            <th className="pb-2 pr-3">Moneda</th>
            <th className="pb-2 px-2 text-right">Compras verif.</th>
            <th className="pb-2 px-2 text-right">Estimadas</th>
            <th className="pb-2 px-2 text-right">Pendientes</th>
            <th className="pb-2 px-2 text-right">Aprobadas (sin pagar)</th>
            <th className="pb-2 px-2 text-right">Pagadas</th>
            <th className="pb-2 px-2 text-right">Aprobadas + Pagadas</th>
            <th className="pb-2 pl-2 text-right">Canceladas (est. perdida)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5 text-zinc-200">
          {rows.map((r) => (
            <tr key={r.currency} className="hover:bg-white/[0.02]">
              <td className="py-2.5 pr-3 font-bold text-white">{r.currency}</td>
              <td className="py-2.5 px-2 text-right font-semibold">{formatInt(r.verifiedPurchasesCount)}</td>
              <td className="py-2.5 px-2 text-right">
                {formatMoney(r.estimated.amount, r.currency)}
                <span className="block text-[10px] text-zinc-500">{formatInt(r.estimated.count)} ops</span>
              </td>
              <td className="py-2.5 px-2 text-right text-amber-300">
                {formatMoney(r.pending.amount, r.currency)}
                <span className="block text-[10px] text-zinc-500">{formatInt(r.pending.count)} ops</span>
              </td>
              <td className="py-2.5 px-2 text-right text-sky-300">
                {formatMoney(r.approved.amount, r.currency)}
                <span className="block text-[10px] text-zinc-500">{formatInt(r.approved.count)} ops</span>
              </td>
              <td className="py-2.5 px-2 text-right text-emerald-400 font-semibold">
                {formatMoney(r.paid.amount, r.currency)}
                <span className="block text-[10px] text-zinc-500">{formatInt(r.paid.count)} ops</span>
              </td>
              <td className="py-2.5 px-2 text-right text-white font-semibold">
                {formatMoney(r.approvedOrPaidTotalAmount, r.currency)}
              </td>
              <td className="py-2.5 pl-2 text-right text-rose-300">
                {formatInt(r.cancelled.count)} ({formatMoney(r.cancelled.estimatedAmountLost, r.currency)})
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export const PurchasesAndCommissionsTab: React.FC<{ attribution: HostingAttributionResponse }> = ({ attribution }) => {
  const { attributionSummary } = attribution;
  const vp = attributionSummary.verifiedPurchases;
  const pa = attributionSummary.proActivations;
  const vpTotals = summarizeConversionTierTotals(vp);
  const paTotals = summarizeConversionTierTotals(pa);
  const rates = attributionSummary.conversionRates;
  const tiers = attributionSummary.commissionsByAttributionTier;

  return (
    <div className="space-y-6">
      <NonCohortNotice
        dateBasis={attribution.meta.filtersApplied.dateBasis}
        periodVolumeRatios={attributionSummary.periodVolumeRatios}
      />

      {/* J: Compras verificadas y Activaciones PRO */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <SectionCard
          title="Compras verificadas por nivel de atribución"
          subtitle={`Total comercial (todos los niveles): ${formatInt(vpTotals?.allTiersTotal)} compras · Directas: ${formatInt(vpTotals?.directTotal)} (${formatInt(vpTotals?.directUniqueUsers)} usuarios únicos en este nivel)`}
        >
          <div className="space-y-3 text-xs tabular-nums">
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-3.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-300">Atribuidas directamente a /hosting</span>
                <span className="text-lg font-bold text-white">{formatInt(vpTotals?.directTotal)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2 pt-2 border-t border-emerald-500/20 text-[11px] text-emerald-100/90">
                <div>Usuarios únicos: <span className="font-semibold">{formatInt(vpTotals?.directUniqueUsers)}</span></div>
                <div>Sesiones únicas: <span className="font-semibold">{formatInt(vpTotals?.directUniqueSessions)}</span></div>
                <div>Confianza alta (clic DreamHost): <span className="font-semibold">{formatInt(vpTotals?.highConfidenceOutboundClick)}</span></div>
                <div>Confianza media (visita previa): <span className="font-semibold">{formatInt(vpTotals?.mediumConfidencePriorVisit)}</span></div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-lg bg-black/30 border border-white/10 p-3">
                <span className="text-sky-300 font-medium block">Inferidas</span>
                <span className="text-base font-bold text-white">{formatInt(vpTotals?.inferredTotal)}</span>
                <span className="block text-[11px] text-zinc-500">{formatInt(vpTotals?.inferredUniqueUsers)} usuarios</span>
              </div>
              <div className="rounded-lg bg-black/30 border border-white/10 p-3">
                <span className="text-amber-300 font-medium block">Ambiguas</span>
                <span className="text-base font-bold text-white">{formatInt(vpTotals?.ambiguousTotal)}</span>
                <span className="block text-[11px] text-zinc-500">{formatInt(vpTotals?.ambiguousUniqueUsers)} usuarios</span>
              </div>
              <div className="rounded-lg bg-black/30 border border-white/10 p-3">
                <span className="text-zinc-400 font-medium block">No atribuidas</span>
                <span className="text-base font-bold text-white">{formatInt(vpTotals?.unattributedTotal)}</span>
                <span className="block text-[11px] text-zinc-500">{formatInt(vpTotals?.unattributedUniqueUsers)} usuarios</span>
              </div>
            </div>
            <p className="text-[11px] text-zinc-500">
              Total comercial suma operaciones de los 4 niveles mutuamente excluyentes. Los usuarios únicos se muestran
              exclusivamente por nivel y no se suman entre niveles.
            </p>
          </div>
        </SectionCard>

        <SectionCard
          title="Activaciones Plan PRO por nivel de atribución"
          subtitle={`Total comercial (todos los niveles): ${formatInt(paTotals?.allTiersTotal)} activaciones · Directas: ${formatInt(paTotals?.directTotal)} (${formatInt(paTotals?.directUniqueUsers)} usuarios únicos en este nivel)`}
        >
          <div className="space-y-3 text-xs tabular-nums">
            <div className="rounded-lg bg-violet-500/10 border border-violet-500/30 p-3.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-violet-300">Atribuidas directamente a /hosting</span>
                <span className="text-lg font-bold text-white">{formatInt(paTotals?.directTotal)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2 pt-2 border-t border-violet-500/20 text-[11px] text-violet-100/90">
                <div>Usuarios únicos: <span className="font-semibold">{formatInt(paTotals?.directUniqueUsers)}</span></div>
                <div>Sesiones únicas: <span className="font-semibold">{formatInt(paTotals?.directUniqueSessions)}</span></div>
                <div>Compra verificada → PRO: <span className="font-semibold">{formatPct(rates.verifiedPurchaseToProActivationPct)}</span></div>
                <div>Sesión → Activación PRO: <span className="font-semibold">{formatPct(rates.sessionToProActivationPct)}</span></div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-lg bg-black/30 border border-white/10 p-3">
                <span className="text-sky-300 font-medium block">Inferidas</span>
                <span className="text-base font-bold text-white">{formatInt(paTotals?.inferredTotal)}</span>
                <span className="block text-[11px] text-zinc-500">{formatInt(paTotals?.inferredUniqueUsers)} usuarios</span>
              </div>
              <div className="rounded-lg bg-black/30 border border-white/10 p-3">
                <span className="text-amber-300 font-medium block">Ambiguas</span>
                <span className="text-base font-bold text-white">{formatInt(paTotals?.ambiguousTotal)}</span>
                <span className="block text-[11px] text-zinc-500">{formatInt(paTotals?.ambiguousUniqueUsers)} usuarios</span>
              </div>
              <div className="rounded-lg bg-black/30 border border-white/10 p-3">
                <span className="text-zinc-400 font-medium block">No atribuidas</span>
                <span className="text-base font-bold text-white">{formatInt(paTotals?.unattributedTotal)}</span>
                <span className="block text-[11px] text-zinc-500">{formatInt(paTotals?.unattributedUniqueUsers)} usuarios</span>
              </div>
            </div>
            <p className="text-[11px] text-zinc-500">
              Total comercial suma activaciones de los 4 niveles mutuamente excluyentes. Los usuarios únicos se muestran
              exclusivamente por nivel y no se suman entre niveles.
            </p>
          </div>
        </SectionCard>
      </div>

      {/* K: Comisiones DreamHost por moneda y nivel de atribución */}
      <InfoCallout tone="warning" title="Lectura financiera de comisiones DreamHost">
        Las comisiones <span className="font-semibold text-white">estimadas</span> no equivalen a dinero cobrado. Las
        comisiones <span className="font-semibold text-white">pagadas</span> reflejan el estado actual observado de las
        operaciones seleccionadas por el filtro temporal, no necesariamente un cobro en caja ejecutado dentro de esas
        fechas. Nunca se suman monedas distintas.
      </InfoCallout>

      <SectionCard
        title="Comisiones atribuidas directamente a /hosting (por moneda)"
        subtitle="Operaciones verificadas con evidencia temporal acreditada previa en /hosting."
      >
        <CommissionCurrencyTable
          rows={tiers.directAttributed}
          emptyMessage="No hay comisiones atribuidas directamente en este período."
        />
      </SectionCard>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <SectionCard title="Comisiones inferidas" subtitle="Vínculo inferido o ventana administrativa.">
          <CommissionCurrencyTable rows={tiers.inferred} emptyMessage="Sin comisiones inferidas." />
        </SectionCard>
        <SectionCard title="Comisiones ambiguas" subtitle="Mismo día sin hora acreditada (date_only).">
          <CommissionCurrencyTable rows={tiers.ambiguous} emptyMessage="Sin comisiones ambiguas." />
        </SectionCard>
        <SectionCard title="Comisiones no atribuidas / desconocidas" subtitle="Sin sesión previa acreditada en /hosting.">
          <CommissionCurrencyTable rows={tiers.unattributedOrUnknown} emptyMessage="Sin comisiones no atribuidas." />
        </SectionCard>
      </div>
    </div>
  );
};

// --- TAB L: CALIDAD DE LOS DATOS ---

interface DataQualityTabProps {
  funnel: HostingFunnelResponse | null;
  engagement: HostingEngagementResponse | null;
  attribution: HostingAttributionResponse | null;
  endpointStatus: {
    funnel: 'idle' | 'loading' | 'ready' | 'error';
    engagement: 'idle' | 'loading' | 'ready' | 'error';
    attribution: 'idle' | 'loading' | 'ready' | 'error';
  };
}

export const DataQualityTab: React.FC<DataQualityTabProps> = ({
  funnel,
  engagement,
  attribution,
  endpointStatus
}) => {
  const primaryMeta = funnel?.meta || engagement?.meta || attribution?.meta || null;
  const limitations = funnel?.dataLimitations || engagement?.dataLimitations || attribution?.dataLimitations || [];
  const totalSessions = funnel?.summary.sessions ?? engagement?.overview.sessions ?? attribution?.attributionSummary.sessions ?? 0;
  const excludedRevoked =
    funnel?.dataQuality.excludedRevokedSessionsCount ??
    engagement?.dataQuality.excludedRevokedSessionsCount ??
    attribution?.dataQuality.excludedRevokedSessionsCount ??
    0;
  const missingVerification =
    funnel?.dataQuality.missingVerificationTimestampCount ??
    attribution?.dataQuality.missingVerificationTimestampCount ??
    0;
  const isTruncated = Boolean(funnel?.meta.truncated || engagement?.meta.truncated || attribution?.meta.truncated);
  const tablesInitialized = primaryMeta ? primaryMeta.tablesInitialized : true;
  const lowSampleWarning = totalSessions > 0 && totalSessions < 30;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiMetricCard
          label="Tablas de analítica"
          value={tablesInitialized ? 'Inicializadas' : 'Pendientes'}
          accent={tablesInitialized ? 'emerald' : 'amber'}
          subtitle={primaryMeta ? `API BI v${primaryMeta.apiVersion}` : 'Sin respuesta'}
        />
        <KpiMetricCard
          label="Sesiones excluidas (revocación / sin consent.)"
          value={formatInt(excludedRevoked)}
          subtitle="Excluidas automáticamente por privacidad"
          accent={excludedRevoked > 0 ? 'amber' : 'default'}
        />
        <KpiMetricCard
          label="Sin fecha acreditada de verificación"
          value={formatInt(missingVerification)}
          subtitle="Eventos sin purchase_verified_at fiable"
          accent={missingVerification > 0 ? 'amber' : 'default'}
        />
        <KpiMetricCard
          label="Estado de truncamiento"
          value={isTruncated ? 'Truncado' : 'Completo'}
          subtitle={isTruncated ? 'Acota el rango temporal para evitar corte' : 'Dentro del límite de agregación'}
          accent={isTruncated ? 'amber' : 'emerald'}
        />
      </div>

      {lowSampleWarning && (
        <InfoCallout tone="warning" title="Muestra reducida en el período seleccionado">
          El volumen actual es de {formatInt(totalSessions)} sesiones. Con menos de 30 sesiones, las tasas porcentuales
          presentan alta varianza y deben interpretarse con cautela.
        </InfoCallout>
      )}

      {!tablesInitialized && (
        <InfoCallout tone="warning" title="Tablas aún no inicializadas en esta base de datos">
          El backend respondió de forma segura sin fallar porque las tablas <span className="font-mono">hosting_visit_sessions</span>{' '}
          o <span className="font-mono">hosting_commercial_events</span> todavía no existen en esta instancia.
        </InfoCallout>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <SectionCard title="Metadatos y filtros efectivos aplicados" subtitle="Confirmación exacta de la consulta ejecutada por el backend.">
          {primaryMeta ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div>
                <dt className="text-zinc-500">Última generación</dt>
                <dd className="text-white font-medium mt-0.5">{formatDateTimeUtc(primaryMeta.generatedAt)}</dd>
              </div>
              <div>
                <dt className="text-zinc-500">Zona horaria</dt>
                <dd className="text-white font-mono mt-0.5">{primaryMeta.filtersApplied.timezone || 'UTC'}</dd>
              </div>
              <div>
                <dt className="text-zinc-500">Base temporal</dt>
                <dd className="text-white font-medium mt-0.5">
                  {DATE_BASIS_LABELS[primaryMeta.filtersApplied.dateBasis]} ({primaryMeta.filtersApplied.dateBasis})
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Rango aplicado</dt>
                <dd className="text-white font-mono mt-0.5">
                  {primaryMeta.filtersApplied.from || 'Inicio'} {'->'} {primaryMeta.filtersApplied.to || 'Actualidad'}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Página / Dispositivo</dt>
                <dd className="text-zinc-300 mt-0.5">
                  {primaryMeta.filtersApplied.pagePath || 'Todas'} · {primaryMeta.filtersApplied.device || 'Todos'}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Canal / Campaña</dt>
                <dd className="text-zinc-300 mt-0.5">
                  {primaryMeta.filtersApplied.channel || 'Todos'} · {primaryMeta.filtersApplied.campaign || 'Todas'}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Origen / Versión landing</dt>
                <dd className="text-zinc-300 mt-0.5">
                  {primaryMeta.filtersApplied.entrySource || 'Todos'} · {primaryMeta.filtersApplied.landingVersion || 'Todas'}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Cero PII en consultas globales</dt>
                <dd className="text-emerald-300 mt-0.5">{primaryMeta.piiExcluded ? 'Garantizado (solo lectura)' : 'Revisar'}</dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-zinc-400">Sin metadatos cargados todavía.</p>
          )}
        </SectionCard>

        <SectionCard title="Estado de las fuentes de datos (carga diferida)" subtitle="Cada servicio se consulta bajo demanda al abrir la pestaña correspondiente.">
          <div className="space-y-2.5 text-xs">
            {[
              { id: 'funnel', label: 'Embudo y evolución (/hosting/funnel)', state: endpointStatus.funnel },
              { id: 'engagement', label: 'Vídeos, secciones, botones y FAQ (/hosting/engagement)', state: endpointStatus.engagement },
              { id: 'attribution', label: 'Adquisición, atribución y comisiones (/hosting/attribution)', state: endpointStatus.attribution }
            ].map((item) => (
              <div key={item.id} className="flex items-center justify-between rounded-lg bg-black/30 border border-white/10 px-3.5 py-2.5">
                <span className="text-zinc-200">{item.label}</span>
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                    item.state === 'ready'
                      ? 'text-emerald-400'
                      : item.state === 'error'
                        ? 'text-rose-400'
                        : item.state === 'loading'
                          ? 'text-amber-300'
                          : 'text-zinc-500'
                  }`}
                >
                  {item.state === 'ready' && <CheckCircle2 className="w-3.5 h-3.5" />}
                  {item.state === 'error' && <AlertTriangle className="w-3.5 h-3.5" />}
                  {item.state === 'ready'
                    ? 'Consultado'
                    : item.state === 'loading'
                      ? 'Consultando...'
                      : item.state === 'error'
                        ? 'Error en consulta'
                        : 'Pendiente (carga diferida)'}
                </span>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      <SectionCard
        title="Limitaciones conocidas y advertencias metodológicas"
        subtitle="Documentación transparente reportada directamente por el servicio de analítica."
      >
        <div className="space-y-2.5">
          {limitations.map((lim) => (
            <div
              key={lim.code}
              className={`rounded-lg border p-3 text-xs ${
                lim.severity === 'important'
                  ? 'bg-amber-500/10 border-amber-500/25 text-amber-100'
                  : 'bg-white/[0.03] border-white/10 text-zinc-300'
              }`}
            >
              <div className="font-mono text-[10px] uppercase tracking-wider opacity-75 mb-0.5">{lim.code}</div>
              <div>{lim.message}</div>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
};
