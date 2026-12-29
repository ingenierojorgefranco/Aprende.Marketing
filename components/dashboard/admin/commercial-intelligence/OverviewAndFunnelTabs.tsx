import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';
import {
  HostingEngagementResponse,
  HostingFunnelResponse
} from '../../../../types/commercialIntelligence';
import {
  computeNumericDelta,
  computeRateDiffPp,
  formatInt,
  formatMoney,
  formatPct,
  summarizeConversionTierTotals
} from '../../../../utils/commercialIntelligenceExport';
import {
  DeltaBadge,
  InfoCallout,
  KpiMetricCard,
  NonCohortNotice,
  SectionCard
} from './CommercialUiPrimitives';

interface OverviewTabProps {
  funnel: HostingFunnelResponse;
  previousFunnel: HostingFunnelResponse | null;
  engagement: HostingEngagementResponse | null;
  compareEnabled: boolean;
  previousRangeLabel: string | null;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  funnel,
  previousFunnel,
  engagement,
  compareEnabled,
  previousRangeLabel
}) => {
  const s = funnel.summary;
  const p = previousFunnel?.summary || null;
  const r = funnel.conversionRates;
  const pr = previousFunnel?.conversionRates || null;
  const showComp = Boolean(compareEnabled && previousFunnel);
  const vpTotals = summarizeConversionTierTotals(s.conversions.verifiedPurchases);
  const paTotals = summarizeConversionTierTotals(s.conversions.proActivations);
  const prevVpTotals = p ? summarizeConversionTierTotals(p.conversions.verifiedPurchases) : null;
  const prevPaTotals = p ? summarizeConversionTierTotals(p.conversions.proActivations) : null;

  return (
    <div className="space-y-6">
      <NonCohortNotice
        dateBasis={funnel.meta.filtersApplied.dateBasis}
        periodVolumeRatios={funnel.periodVolumeRatios}
      />

      {showComp && previousRangeLabel && (
        <InfoCallout tone="info" title="Comparativa activa frente al período anterior">
          Comparando contra el período inmediatamente anterior de igual duración ({previousRangeLabel}). Los visitantes
          únicos se consultan directamente como cohorte de cada período en el backend y nunca se suman día a día.
        </InfoCallout>
      )}

      {/* Bloque 1: Audiencia y sesiones */}
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-3">
          Audiencia y sesiones acreditadas
        </h3>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <KpiMetricCard
            label="Sesiones registradas"
            value={formatInt(s.sessions)}
            subtitle={`Vistas de página: ${formatInt(s.actions.pageViews.totalEvents)} eventos`}
            accent="orange"
            showComparison={showComp}
            delta={p ? computeNumericDelta(s.sessions, p.sessions) : null}
          />
          <KpiMetricCard
            label="Visitantes únicos identificables"
            value={formatInt(s.uniqueIdentifiableVisitors)}
            subtitle={`Sin visitorId: ${formatInt(s.sessionsWithoutVisitorId)} sesiones`}
            accent="sky"
            showComparison={showComp}
            delta={p ? computeNumericDelta(s.uniqueIdentifiableVisitors, p.uniqueIdentifiableVisitors) : null}
          />
          <KpiMetricCard
            label="Usuarios autenticados"
            value={formatInt(s.authenticatedUsers)}
            subtitle={`Sesiones auth: ${formatInt(s.authenticatedSessions)} · Stitched: ${formatInt(s.stitchedSessions)}`}
            showComparison={showComp}
            delta={p ? computeNumericDelta(s.authenticatedUsers, p.authenticatedUsers) : null}
          />
          <KpiMetricCard
            label="Sesiones anónimas"
            value={formatInt(s.anonymousSessions)}
            subtitle={
              engagement
                ? `Tasa interacción: ${formatPct(engagement.overview.interactionRatePct)}`
                : 'Cargando interacción...'
            }
            showComparison={showComp}
            delta={p ? computeNumericDelta(s.anonymousSessions, p.anonymousSessions) : null}
          />
        </div>
      </div>

      {/* Bloque 2: Interacciones comerciales (Sesiones únicas vs Eventos totales) */}
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-3">
          Interacción comercial (sesiones únicas vs eventos totales)
        </h3>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
          <KpiMetricCard
            label="Inicios de vídeo (sesiones)"
            value={formatInt(s.actions.videoStarts.uniqueSessions)}
            secondaryValue={formatPct(r.sessionToVideoStartPct)}
            subtitle={`${formatInt(s.actions.videoStarts.totalEvents)} eventos · Completados: ${formatInt(s.actions.videoCompletes.uniqueSessions)}`}
            showComparison={showComp}
            delta={
              p
                ? computeNumericDelta(
                    s.actions.videoStarts.uniqueSessions,
                    p.actions.videoStarts.uniqueSessions
                  )
                : null
            }
          />
          <KpiMetricCard
            label="Botones comerciales / CTA"
            value={formatInt(s.actions.ctaClicks.uniqueSessions)}
            subtitle={`${formatInt(s.actions.ctaClicks.totalEvents)} clics totales (sesiones únicas arriba)`}
            showComparison={showComp}
            delta={
              p
                ? computeNumericDelta(s.actions.ctaClicks.uniqueSessions, p.actions.ctaClicks.uniqueSessions)
                : null
            }
          />
          <KpiMetricCard
            label="Clics hacia DreamHost"
            value={formatInt(s.actions.dreamhostOutboundClicks.uniqueSessions)}
            secondaryValue={formatPct(r.sessionToDreamhostClickPct)}
            subtitle={`${formatInt(s.actions.dreamhostOutboundClicks.totalEvents)} clics salientes (intención, no compra)`}
            accent="amber"
            showComparison={showComp}
            delta={
              p
                ? computeNumericDelta(
                    s.actions.dreamhostOutboundClicks.uniqueSessions,
                    p.actions.dreamhostOutboundClicks.uniqueSessions
                  )
                : null
            }
          />
          <KpiMetricCard
            label="Clics hacia WhatsApp"
            value={formatInt(s.actions.whatsappClicks.uniqueSessions)}
            secondaryValue={formatPct(r.sessionToWhatsappClickPct)}
            subtitle={`${formatInt(s.actions.whatsappClicks.totalEvents)} eventos totales`}
            showComparison={showComp}
            delta={
              p
                ? computeNumericDelta(
                    s.actions.whatsappClicks.uniqueSessions,
                    p.actions.whatsappClicks.uniqueSessions
                  )
                : null
            }
          />
          <KpiMetricCard
            label="Aperturas de FAQ"
            value={formatInt(s.actions.faqOpens.uniqueSessions)}
            subtitle={`${formatInt(s.actions.faqOpens.totalEvents)} aperturas voluntarias`}
            showComparison={showComp}
            delta={
              p ? computeNumericDelta(s.actions.faqOpens.uniqueSessions, p.actions.faqOpens.uniqueSessions) : null
            }
          />
        </div>
      </div>

      {/* Bloque 3: Conversiones verificadas y tasas principales */}
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-3">
          Conversiones atribuidas directamente y tasas nativas
        </h3>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <KpiMetricCard
            label="Compras verificadas atribuidas"
            value={formatInt(vpTotals?.directTotal)}
            secondaryValue={formatPct(r.sessionToVerifiedPurchasePct)}
            subtitle={`Total comercial (todos los niveles): ${formatInt(vpTotals?.allTiersTotal)} · Directas: ${formatInt(vpTotals?.directUniqueUsers)} usuarios únicos`}
            accent="emerald"
            showComparison={showComp}
            delta={
              prevVpTotals && vpTotals
                ? computeNumericDelta(vpTotals.directTotal, prevVpTotals.directTotal)
                : null
            }
          />
          <KpiMetricCard
            label="Clic DreamHost -> Compra"
            value={formatPct(r.dreamhostClickSessionToVerifiedPurchasePct)}
            subtitle="Sesiones con clic DreamHost y compra vinculada a ese clic"
            accent="emerald"
            showComparison={showComp}
            delta={
              pr
                ? {
                    ppDiff: computeRateDiffPp(
                      r.dreamhostClickSessionToVerifiedPurchasePct,
                      pr.dreamhostClickSessionToVerifiedPurchasePct
                    )
                  }
                : null
            }
          />
          <KpiMetricCard
            label="Activaciones PRO atribuidas"
            value={formatInt(paTotals?.directTotal)}
            secondaryValue={formatPct(r.sessionToProActivationPct)}
            subtitle={`Total comercial (todos los niveles): ${formatInt(paTotals?.allTiersTotal)} · Directas: ${formatInt(paTotals?.directUniqueUsers)} usuarios únicos`}
            accent="violet"
            showComparison={showComp}
            delta={
              prevPaTotals && paTotals
                ? computeNumericDelta(paTotals.directTotal, prevPaTotals.directTotal)
                : null
            }
          />
          <KpiMetricCard
            label="Compra verificada -> Plan PRO"
            value={formatPct(r.verifiedPurchaseToProActivationPct)}
            subtitle="Operaciones verificadas con activación PRO vinculada"
            accent="violet"
            showComparison={showComp}
            delta={
              pr
                ? {
                    ppDiff: computeRateDiffPp(
                      r.verifiedPurchaseToProActivationPct,
                      pr.verifiedPurchaseToProActivationPct
                    )
                  }
                : null
            }
          />
        </div>
      </div>

      {/* Bloque 4: Comisiones por moneda + Resumen de niveles de atribución */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <SectionCard
          title="Comisiones DreamHost atribuidas directamente (por moneda)"
          subtitle="Separadas estrictamente por divisa. Las comisiones pagadas reflejan el estado actual observado."
        >
          {funnel.commissionsByCurrency.length === 0 ? (
            <p className="text-xs text-zinc-400">
              No hay compras verificadas directamente atribuidas con comisiones en el período seleccionado.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left tabular-nums">
                <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
                  <tr>
                    <th className="pb-2 pr-3">Moneda</th>
                    <th className="pb-2 px-2 text-right">Estimadas</th>
                    <th className="pb-2 px-2 text-right">Pendientes</th>
                    <th className="pb-2 px-2 text-right">Aprobadas</th>
                    <th className="pb-2 px-2 text-right">Pagadas</th>
                    <th className="pb-2 pl-2 text-right">Canceladas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-zinc-200">
                  {funnel.commissionsByCurrency.map((row) => (
                    <tr key={row.currency}>
                      <td className="py-2.5 pr-3 font-semibold text-white">{row.currency}</td>
                      <td className="py-2.5 px-2 text-right">{formatMoney(row.estimated.amount, row.currency)}</td>
                      <td className="py-2.5 px-2 text-right text-amber-300">{formatMoney(row.pending.amount, row.currency)}</td>
                      <td className="py-2.5 px-2 text-right text-sky-300">{formatMoney(row.approved.amount, row.currency)}</td>
                      <td className="py-2.5 px-2 text-right text-emerald-400 font-semibold">{formatMoney(row.paid.amount, row.currency)}</td>
                      <td className="py-2.5 pl-2 text-right text-zinc-400">
                        {formatInt(row.cancelled.count)} ({formatMoney(row.cancelled.estimatedAmountLost, row.currency)})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Desglose por nivel de confianza de atribución"
          subtitle="Las conversiones inferidas, ambiguas o no atribuidas no inflan las tasas directas de la landing."
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
                <tr>
                  <th className="pb-2 pr-3">Nivel de atribución</th>
                  <th className="pb-2 px-2 text-right">Compras verificadas</th>
                  <th className="pb-2 pl-2 text-right">Activaciones PRO</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-zinc-200">
                <tr>
                  <td className="py-2.5 pr-3 font-medium text-emerald-300">Atribuida directamente</td>
                  <td className="py-2.5 px-2 text-right font-semibold">
                    {formatInt(s.conversions.verifiedPurchases.directAttributed.total)}
                  </td>
                  <td className="py-2.5 pl-2 text-right font-semibold">
                    {formatInt(s.conversions.proActivations.directAttributed.total)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-sky-300">Inferida</td>
                  <td className="py-2.5 px-2 text-right">{formatInt(s.conversions.verifiedPurchases.inferred.total)}</td>
                  <td className="py-2.5 pl-2 text-right">{formatInt(s.conversions.proActivations.inferred.total)}</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-amber-300">Ambigua (mismo día sin hora)</td>
                  <td className="py-2.5 px-2 text-right">{formatInt(s.conversions.verifiedPurchases.ambiguous.total)}</td>
                  <td className="py-2.5 pl-2 text-right">{formatInt(s.conversions.proActivations.ambiguous.total)}</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-zinc-400">No atribuida / desconocida</td>
                  <td className="py-2.5 px-2 text-right">
                    {formatInt(vpTotals?.unattributedTotal)}
                  </td>
                  <td className="py-2.5 pl-2 text-right">
                    {formatInt(paTotals?.unattributedTotal)}
                  </td>
                </tr>
              </tbody>
              <tfoot className="border-t border-white/15 bg-white/[0.03] text-white">
                <tr>
                  <td className="py-2.5 pr-3 font-semibold">Total comercial (todos los niveles)</td>
                  <td className="py-2.5 px-2 text-right font-bold text-emerald-300">
                    {formatInt(vpTotals?.allTiersTotal)}
                  </td>
                  <td className="py-2.5 pl-2 text-right font-bold text-violet-300">
                    {formatInt(paTotals?.allTiersTotal)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </SectionCard>
      </div>
    </div>
  );
};

// --- TAB B: EMBUDO NO LINEAL ---

export const FunnelTab: React.FC<{ funnel: HostingFunnelResponse }> = ({ funnel }) => {
  const s = funnel.summary;
  const r = funnel.conversionRates;
  const baseSessions = Math.max(1, s.sessions);
  const vpTotals = summarizeConversionTierTotals(s.conversions.verifiedPurchases);
  const paTotals = summarizeConversionTierTotals(s.conversions.proActivations);

  const funnelSteps = [
    {
      key: 'sessions',
      label: 'Sesiones registradas',
      uniqueSessions: s.sessions,
      totalEvents: s.actions.pageViews.totalEvents,
      eventsLabel: 'vistas de página',
      pctOfSessions: s.sessions > 0 ? 100 : null,
      barColor: 'bg-[#FF5A1F]'
    },
    {
      key: 'page_views',
      label: 'Sesiones con vista de página',
      uniqueSessions: s.actions.pageViews.uniqueSessions,
      totalEvents: s.actions.pageViews.totalEvents,
      eventsLabel: 'eventos',
      pctOfSessions: s.sessions > 0 ? Math.round((s.actions.pageViews.uniqueSessions / baseSessions) * 10000) / 100 : null,
      barColor: 'bg-orange-400'
    },
    {
      key: 'video_start',
      label: 'Inicio de vídeo',
      uniqueSessions: s.actions.videoStarts.uniqueSessions,
      totalEvents: s.actions.videoStarts.totalEvents,
      eventsLabel: 'reproducciones',
      pctOfSessions: r.sessionToVideoStartPct,
      barColor: 'bg-sky-500'
    },
    {
      key: 'video_25',
      label: 'Vídeo 25% (cobertura efectiva)',
      uniqueSessions: s.actions.videoProgress25.uniqueSessions,
      totalEvents: s.actions.videoProgress25.totalEvents,
      eventsLabel: 'hitos',
      pctOfSessions: s.sessions > 0 ? Math.round((s.actions.videoProgress25.uniqueSessions / baseSessions) * 10000) / 100 : null,
      barColor: 'bg-sky-400'
    },
    {
      key: 'video_50',
      label: 'Vídeo 50% (cobertura efectiva)',
      uniqueSessions: s.actions.videoProgress50.uniqueSessions,
      totalEvents: s.actions.videoProgress50.totalEvents,
      eventsLabel: 'hitos',
      pctOfSessions: s.sessions > 0 ? Math.round((s.actions.videoProgress50.uniqueSessions / baseSessions) * 10000) / 100 : null,
      barColor: 'bg-cyan-400'
    },
    {
      key: 'video_75',
      label: 'Vídeo 75% (cobertura efectiva)',
      uniqueSessions: s.actions.videoProgress75.uniqueSessions,
      totalEvents: s.actions.videoProgress75.totalEvents,
      eventsLabel: 'hitos',
      pctOfSessions: s.sessions > 0 ? Math.round((s.actions.videoProgress75.uniqueSessions / baseSessions) * 10000) / 100 : null,
      barColor: 'bg-teal-400'
    },
    {
      key: 'video_complete',
      label: 'Vídeo completado',
      uniqueSessions: s.actions.videoCompletes.uniqueSessions,
      totalEvents: s.actions.videoCompletes.totalEvents,
      eventsLabel: 'completados',
      pctOfSessions: s.sessions > 0 ? Math.round((s.actions.videoCompletes.uniqueSessions / baseSessions) * 10000) / 100 : null,
      barColor: 'bg-emerald-400'
    },
    {
      key: 'cta',
      label: 'Interacciones con botones / CTA',
      uniqueSessions: s.actions.ctaClicks.uniqueSessions,
      totalEvents: s.actions.ctaClicks.totalEvents,
      eventsLabel: 'clics',
      pctOfSessions: s.sessions > 0 ? Math.round((s.actions.ctaClicks.uniqueSessions / baseSessions) * 10000) / 100 : null,
      barColor: 'bg-indigo-400'
    },
    {
      key: 'whatsapp',
      label: 'Clics hacia WhatsApp',
      uniqueSessions: s.actions.whatsappClicks.uniqueSessions,
      totalEvents: s.actions.whatsappClicks.totalEvents,
      eventsLabel: 'clics',
      pctOfSessions: r.sessionToWhatsappClickPct,
      barColor: 'bg-green-500'
    },
    {
      key: 'dreamhost',
      label: 'Clics hacia DreamHost (salida)',
      uniqueSessions: s.actions.dreamhostOutboundClicks.uniqueSessions,
      totalEvents: s.actions.dreamhostOutboundClicks.totalEvents,
      eventsLabel: 'clics',
      pctOfSessions: r.sessionToDreamhostClickPct,
      barColor: 'bg-amber-400'
    },
    {
      key: 'purchases',
      label: 'Compras verificadas atribuidas',
      uniqueSessions: s.conversions.verifiedPurchases.directAttributed.uniqueSessions,
      totalEvents: s.conversions.verifiedPurchases.directAttributed.total,
      eventsLabel: 'operaciones verificadas',
      pctOfSessions: r.sessionToVerifiedPurchasePct,
      barColor: 'bg-emerald-500'
    },
    {
      key: 'pro',
      label: 'Activaciones PRO atribuidas',
      uniqueSessions: s.conversions.proActivations.directAttributed.uniqueSessions,
      totalEvents: s.conversions.proActivations.directAttributed.total,
      eventsLabel: 'activaciones PRO',
      pctOfSessions: r.sessionToProActivationPct,
      barColor: 'bg-violet-500'
    }
  ];

  const nativeRates = [
    { label: 'Sesión -> Inicio de vídeo', value: r.sessionToVideoStartPct, basis: 'Sesiones con inicio / sesiones totales' },
    { label: 'Inicio de vídeo -> 25%', value: r.videoStartTo25Pct, basis: 'Sesiones con hito 25% / sesiones que iniciaron vídeo' },
    { label: 'Inicio de vídeo -> 50%', value: r.videoStartTo50Pct, basis: 'Sesiones con hito 50% / sesiones que iniciaron vídeo' },
    { label: 'Inicio de vídeo -> 75%', value: r.videoStartTo75Pct, basis: 'Sesiones con hito 75% / sesiones que iniciaron vídeo' },
    { label: 'Inicio de vídeo -> Vídeo completado', value: r.videoStartToCompletePct, basis: 'Sesiones con vídeo completado / sesiones que iniciaron' },
    { label: 'Sesión -> Clic DreamHost', value: r.sessionToDreamhostClickPct, basis: 'Sesiones con clic saliente / sesiones totales' },
    { label: 'Sesión -> Clic WhatsApp', value: r.sessionToWhatsappClickPct, basis: 'Sesiones con clic WhatsApp / sesiones totales' },
    { label: 'Sesión -> Compra verificada', value: r.sessionToVerifiedPurchasePct, basis: 'Sesiones con compra directa / sesiones totales (solo cohorte visit)' },
    { label: 'Clic DreamHost -> Compra verificada', value: r.dreamhostClickSessionToVerifiedPurchasePct, basis: 'Sesiones con clic DreamHost y compra vinculada a ese clic / sesiones con clic' },
    { label: 'Sesión -> Activación PRO', value: r.sessionToProActivationPct, basis: 'Sesiones con activación PRO directa / sesiones totales (solo cohorte visit)' },
    { label: 'Compra verificada -> Activación PRO', value: r.verifiedPurchaseToProActivationPct, basis: 'Operaciones verificadas con PRO vinculado / operaciones verificadas' }
  ];

  return (
    <div className="space-y-6">
      <NonCohortNotice
        dateBasis={funnel.meta.filtersApplied.dateBasis}
        periodVolumeRatios={funnel.periodVolumeRatios}
      />

      <InfoCallout tone="info" title="Embudo comercial no lineal">
        Los visitantes pueden hacer clic en DreamHost o WhatsApp sin reproducir el vídeo ni recorrer todas las secciones.
        Cada barra representa <span className="font-semibold text-white">sesiones únicas</span> de forma independiente
        (junto a sus eventos totales), sin presentar interacciones independientes como abandono secuencial probado.
      </InfoCallout>

      <SectionCard
        title="Acciones del recorrido comercial"
        subtitle="Sesiones únicas comparadas contra el volumen total de sesiones del período."
      >
        <div className="space-y-3">
          {funnelSteps.map((step) => {
            const widthPct =
              s.sessions > 0 ? Math.min(100, Math.max(step.uniqueSessions > 0 ? 2 : 0, (step.uniqueSessions / baseSessions) * 100)) : 0;
            return (
              <div key={step.key} className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-zinc-200">{step.label}</span>
                  <div className="flex items-center gap-3 tabular-nums">
                    <span className="text-white font-semibold">{formatInt(step.uniqueSessions)} sesiones</span>
                    <span className="text-zinc-400">
                      ({formatInt(step.totalEvents)} {step.eventsLabel})
                    </span>
                    <span className="w-16 text-right font-semibold text-zinc-300">{formatPct(step.pctOfSessions)}</span>
                  </div>
                </div>
                <div className="h-2.5 w-full rounded-full bg-white/5 overflow-hidden">
                  <div className={`h-full rounded-full transition-all duration-300 ${step.barColor}`} style={{ width: `${widthPct}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 pt-3.5 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs tabular-nums">
          <div className="rounded-lg bg-black/30 border border-emerald-500/25 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-emerald-300 block">Compras verificadas (todos los niveles)</span>
              <span className="text-[11px] text-zinc-400">
                Directas: {formatInt(vpTotals?.directTotal)} · Otros niveles: {formatInt(vpTotals?.nonDirectTotal)}
              </span>
            </div>
            <span className="text-base font-bold text-white">{formatInt(vpTotals?.allTiersTotal)}</span>
          </div>
          <div className="rounded-lg bg-black/30 border border-violet-500/25 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-violet-300 block">Activaciones PRO (todos los niveles)</span>
              <span className="text-[11px] text-zinc-400">
                Directas: {formatInt(paTotals?.directTotal)} · Otros niveles: {formatInt(paTotals?.nonDirectTotal)}
              </span>
            </div>
            <span className="text-base font-bold text-white">{formatInt(paTotals?.allTiersTotal)}</span>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="Tasas de conversión nativas del backend"
        subtitle="Fórmulas validadas contra cohorte comparable. Devuelven N/D cuando el denominador es 0 o la cohorte no es comparable."
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {nativeRates.map((rate) => (
            <div key={rate.label} className="rounded-lg bg-black/30 border border-white/10 p-3.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-zinc-300">{rate.label}</span>
                <span className={`text-lg font-bold tabular-nums ${rate.value === null ? 'text-zinc-500' : 'text-white'}`}>
                  {formatPct(rate.value)}
                </span>
              </div>
              <p className="text-[11px] text-zinc-500 mt-1">{rate.basis}</p>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
};

// --- TAB C: EVOLUCIÓN TEMPORAL Y COMPARATIVA DE PERÍODOS ---

interface EvolutionTabProps {
  funnel: HostingFunnelResponse;
  previousFunnel: HostingFunnelResponse | null;
  compareEnabled: boolean;
  currentRangeLabel: string;
  previousRangeLabel: string | null;
}

export const EvolutionTab: React.FC<EvolutionTabProps> = ({
  funnel,
  previousFunnel,
  compareEnabled,
  currentRangeLabel,
  previousRangeLabel
}) => {
  const [clickMetricMode, setClickMetricMode] = useState<'sessions' | 'events'>('sessions');
  const series = funnel.dailySeries;

  const comparisonRows = useMemo(() => {
    if (!compareEnabled || !previousFunnel) return [];
    const cur = funnel.summary;
    const prev = previousFunnel.summary;
    const curR = funnel.conversionRates;
    const prevR = previousFunnel.conversionRates;

    return [
      {
        label: 'Sesiones registradas',
        current: formatInt(cur.sessions),
        previous: formatInt(prev.sessions),
        delta: computeNumericDelta(cur.sessions, prev.sessions),
        isRate: false
      },
      {
        label: 'Visitantes únicos identificables (cohorte período)',
        current: formatInt(cur.uniqueIdentifiableVisitors),
        previous: formatInt(prev.uniqueIdentifiableVisitors),
        delta: computeNumericDelta(cur.uniqueIdentifiableVisitors, prev.uniqueIdentifiableVisitors),
        isRate: false
      },
      {
        label: 'Usuarios autenticados',
        current: formatInt(cur.authenticatedUsers),
        previous: formatInt(prev.authenticatedUsers),
        delta: computeNumericDelta(cur.authenticatedUsers, prev.authenticatedUsers),
        isRate: false
      },
      {
        label: 'Inicios de vídeo (sesiones)',
        current: formatInt(cur.actions.videoStarts.uniqueSessions),
        previous: formatInt(prev.actions.videoStarts.uniqueSessions),
        delta: computeNumericDelta(cur.actions.videoStarts.uniqueSessions, prev.actions.videoStarts.uniqueSessions),
        isRate: false
      },
      {
        label: 'Vídeos completados (sesiones)',
        current: formatInt(cur.actions.videoCompletes.uniqueSessions),
        previous: formatInt(prev.actions.videoCompletes.uniqueSessions),
        delta: computeNumericDelta(cur.actions.videoCompletes.uniqueSessions, prev.actions.videoCompletes.uniqueSessions),
        isRate: false
      },
      {
        label: 'Clics DreamHost (sesiones)',
        current: formatInt(cur.actions.dreamhostOutboundClicks.uniqueSessions),
        previous: formatInt(prev.actions.dreamhostOutboundClicks.uniqueSessions),
        delta: computeNumericDelta(
          cur.actions.dreamhostOutboundClicks.uniqueSessions,
          prev.actions.dreamhostOutboundClicks.uniqueSessions
        ),
        isRate: false
      },
      {
        label: 'Clics WhatsApp (sesiones)',
        current: formatInt(cur.actions.whatsappClicks.uniqueSessions),
        previous: formatInt(prev.actions.whatsappClicks.uniqueSessions),
        delta: computeNumericDelta(cur.actions.whatsappClicks.uniqueSessions, prev.actions.whatsappClicks.uniqueSessions),
        isRate: false
      },
      {
        label: 'Compras verificadas atribuidas directamente',
        current: formatInt(cur.conversions.verifiedPurchases.directAttributed.total),
        previous: formatInt(prev.conversions.verifiedPurchases.directAttributed.total),
        delta: computeNumericDelta(
          cur.conversions.verifiedPurchases.directAttributed.total,
          prev.conversions.verifiedPurchases.directAttributed.total
        ),
        isRate: false
      },
      {
        label: 'Compras verificadas (total comercial todos los niveles)',
        current: formatInt(summarizeConversionTierTotals(cur.conversions.verifiedPurchases)?.allTiersTotal),
        previous: formatInt(summarizeConversionTierTotals(prev.conversions.verifiedPurchases)?.allTiersTotal),
        delta: computeNumericDelta(
          summarizeConversionTierTotals(cur.conversions.verifiedPurchases)?.allTiersTotal,
          summarizeConversionTierTotals(prev.conversions.verifiedPurchases)?.allTiersTotal
        ),
        isRate: false
      },
      {
        label: 'Activaciones PRO atribuidas directamente',
        current: formatInt(cur.conversions.proActivations.directAttributed.total),
        previous: formatInt(prev.conversions.proActivations.directAttributed.total),
        delta: computeNumericDelta(
          cur.conversions.proActivations.directAttributed.total,
          prev.conversions.proActivations.directAttributed.total
        ),
        isRate: false
      },
      {
        label: 'Activaciones PRO (total comercial todos los niveles)',
        current: formatInt(summarizeConversionTierTotals(cur.conversions.proActivations)?.allTiersTotal),
        previous: formatInt(summarizeConversionTierTotals(prev.conversions.proActivations)?.allTiersTotal),
        delta: computeNumericDelta(
          summarizeConversionTierTotals(cur.conversions.proActivations)?.allTiersTotal,
          summarizeConversionTierTotals(prev.conversions.proActivations)?.allTiersTotal
        ),
        isRate: false
      },
      {
        label: 'Tasa Sesión -> Inicio vídeo',
        current: formatPct(curR.sessionToVideoStartPct),
        previous: formatPct(prevR.sessionToVideoStartPct),
        ppDiff: computeRateDiffPp(curR.sessionToVideoStartPct, prevR.sessionToVideoStartPct),
        isRate: true
      },
      {
        label: 'Tasa Sesión -> Clic DreamHost',
        current: formatPct(curR.sessionToDreamhostClickPct),
        previous: formatPct(prevR.sessionToDreamhostClickPct),
        ppDiff: computeRateDiffPp(curR.sessionToDreamhostClickPct, prevR.sessionToDreamhostClickPct),
        isRate: true
      },
      {
        label: 'Tasa Clic DreamHost -> Compra verificada',
        current: formatPct(curR.dreamhostClickSessionToVerifiedPurchasePct),
        previous: formatPct(prevR.dreamhostClickSessionToVerifiedPurchasePct),
        ppDiff: computeRateDiffPp(
          curR.dreamhostClickSessionToVerifiedPurchasePct,
          prevR.dreamhostClickSessionToVerifiedPurchasePct
        ),
        isRate: true
      },
      {
        label: 'Tasa Sesión -> Activación PRO',
        current: formatPct(curR.sessionToProActivationPct),
        previous: formatPct(prevR.sessionToProActivationPct),
        ppDiff: computeRateDiffPp(curR.sessionToProActivationPct, prevR.sessionToProActivationPct),
        isRate: true
      }
    ];
  }, [compareEnabled, funnel, previousFunnel]);

  return (
    <div className="space-y-6">
      <NonCohortNotice
        dateBasis={funnel.meta.filtersApplied.dateBasis}
        periodVolumeRatios={funnel.periodVolumeRatios}
      />

      {series.length === 0 ? (
        <SectionCard title="Evolución diaria" subtitle="No existen registros diarios para los filtros actuales.">
          <p className="text-xs text-zinc-400">
            Ajusta el rango temporal o los filtros de segmentación para consultar la serie diaria.
          </p>
        </SectionCard>
      ) : (
        <>
          <SectionCard
            title="Evolución diaria de tráfico y consumo de vídeo"
            subtitle="Sesiones, visitantes identificables diarios, usuarios autenticados, inicios y vídeos completados."
          >
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                  <XAxis dataKey="date" stroke="#71717A" fontSize={11} />
                  <YAxis stroke="#71717A" fontSize={11} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#181A22',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px'
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area type="monotone" dataKey="sessions" name="Sesiones" stroke="#FF5A1F" fill="#FF5A1F" fillOpacity={0.18} strokeWidth={2} />
                  <Area type="monotone" dataKey="uniqueVisitors" name="Visitantes únicos (día)" stroke="#38BDF8" fill="#38BDF8" fillOpacity={0.1} strokeWidth={2} />
                  <Area type="monotone" dataKey="authenticatedUsers" name="Usuarios auth (día)" stroke="#A78BFA" fill="#A78BFA" fillOpacity={0.08} strokeWidth={1.5} />
                  <Area type="monotone" dataKey="videoStartSessions" name="Inicios vídeo" stroke="#FBBF24" fill="transparent" strokeWidth={1.8} />
                  <Area type="monotone" dataKey="videoCompleteSessions" name="Vídeos completados" stroke="#34D399" fill="transparent" strokeWidth={1.8} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </SectionCard>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <SectionCard
              title="Clics diarios hacia DreamHost y WhatsApp"
              subtitle="Alterna entre sesiones únicas y eventos totales diarios."
              rightSlot={
                <div className="inline-flex rounded-lg bg-black/40 border border-white/10 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setClickMetricMode('sessions')}
                    className={`px-2.5 py-1 rounded-md transition ${
                      clickMetricMode === 'sessions' ? 'bg-[#FF5A1F] text-white font-semibold' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Sesiones únicas
                  </button>
                  <button
                    type="button"
                    onClick={() => setClickMetricMode('events')}
                    className={`px-2.5 py-1 rounded-md transition ${
                      clickMetricMode === 'events' ? 'bg-[#FF5A1F] text-white font-semibold' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Eventos totales
                  </button>
                </div>
              }
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="date" stroke="#71717A" fontSize={11} />
                    <YAxis stroke="#71717A" fontSize={11} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#181A22',
                        border: '1px solid rgba(255,255,255,0.12)',
                        borderRadius: '8px',
                        fontSize: '12px'
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey={clickMetricMode === 'sessions' ? 'dreamhostClickSessions' : 'dreamhostClickEvents'}
                      name={clickMetricMode === 'sessions' ? 'DreamHost (sesiones)' : 'DreamHost (eventos)'}
                      fill="#F59E0B"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey={clickMetricMode === 'sessions' ? 'whatsappClickSessions' : 'whatsappClickEvents'}
                      name={clickMetricMode === 'sessions' ? 'WhatsApp (sesiones)' : 'WhatsApp (eventos)'}
                      fill="#22C55E"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionCard>

            <SectionCard
              title="Compras verificadas y activaciones PRO atribuidas"
              subtitle="Evolución diaria de conversiones atribuidas directamente."
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="date" stroke="#71717A" fontSize={11} />
                    <YAxis stroke="#71717A" fontSize={11} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#181A22',
                        border: '1px solid rgba(255,255,255,0.12)',
                        borderRadius: '8px',
                        fontSize: '12px'
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="verifiedPurchasesAttributed" name="Compras verificadas" fill="#10B981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="proActivationsAttributed" name="Activaciones PRO" fill="#8B5CF6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionCard>
          </div>
        </>
      )}

      {/* Comparativa entre períodos */}
      <SectionCard
        title="Comparativa entre períodos"
        subtitle={
          compareEnabled && previousFunnel && previousRangeLabel
            ? `Período actual (${currentRangeLabel}) vs período inmediatamente anterior (${previousRangeLabel}).`
            : 'Activa "Comparar período anterior" en la barra de filtros con un rango acotado para ver variaciones.'
        }
      >
        {!compareEnabled || !previousFunnel ? (
          <p className="text-xs text-zinc-400">
            {funnel.meta.filtersApplied.from && funnel.meta.filtersApplied.to
              ? 'Activa el interruptor "Comparar período anterior" en la cabecera para calcular diferencias absolutas, porcentuales y en puntos porcentuales (pp).'
              : 'La comparativa de períodos requiere un rango temporal acotado (no aplica en "Histórico completo").'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
                <tr>
                  <th className="pb-2 pr-4">Métrica</th>
                  <th className="pb-2 px-3 text-right">Período actual</th>
                  <th className="pb-2 px-3 text-right">Período anterior</th>
                  <th className="pb-2 pl-3 text-right">Variación</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-zinc-200">
                {comparisonRows.map((row) => (
                  <tr key={row.label} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-4 font-medium text-zinc-200">{row.label}</td>
                    <td className="py-2.5 px-3 text-right font-semibold text-white">{row.current}</td>
                    <td className="py-2.5 px-3 text-right text-zinc-400">{row.previous}</td>
                    <td className="py-2.5 pl-3 text-right">
                      {row.isRate ? (
                        <DeltaBadge ppDiff={(row as any).ppDiff} />
                      ) : (
                        <DeltaBadge absolute={row.delta?.absolute} relativePct={row.delta?.relativePct} />
                      )}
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
