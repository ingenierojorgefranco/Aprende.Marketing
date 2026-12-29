import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';
import { HostingEngagementResponse } from '../../../../types/commercialIntelligence';
import {
  WHATSAPP_INTENT_LABELS,
  formatDurationSec,
  formatInt,
  formatPct,
  resolveFaqQuestion
} from '../../../../utils/commercialIntelligenceExport';
import { InfoCallout, KpiMetricCard, SectionCard } from './CommercialUiPrimitives';

const OFFICIAL_SECTION_KEYS = new Set([
  'hero',
  'pro_tools',
  'benefits',
  'comparison',
  'methodology',
  'how_it_works',
  'reviews',
  'faq',
  'final_cta'
]);

// --- TAB D: RENDIMIENTO DE VÍDEOS ---

export const VideosTab: React.FC<{ engagement: HostingEngagementResponse }> = ({ engagement }) => {
  const retentionChartData = useMemo(
    () =>
      engagement.videos.map((v) => ({
        name: v.placement === 'hero_main_video' ? 'Vídeo Hero' : 'Vídeo Modal Guía',
        'Inicio (%)': v.startRatePct ?? 0,
        '25% (desde inicio)': v.retention.pct25.retentionFromStartPct ?? 0,
        '50% (desde inicio)': v.retention.pct50.retentionFromStartPct ?? 0,
        '75% (desde inicio)': v.retention.pct75.retentionFromStartPct ?? 0,
        'Completado (desde inicio)': v.retention.complete.retentionFromStartPct ?? 0
      })),
    [engagement.videos]
  );

  return (
    <div className="space-y-6">
      <InfoCallout tone="info" title="Diferencia de reproducción entre reproductores">
        El reproductor <span className="font-mono">hero_main_video</span> requiere inicio manual por parte del visitante,
        mientras que <span className="font-mono">purchase_guide_modal_video</span> puede arrancar automáticamente al
        abrir el modal de "Cómo comprar". Analízalos siempre por separado y recuerda que el progreso mide cobertura
        efectiva (no simplemente saltar la barra).
      </InfoCallout>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {engagement.videos.map((v) => (
          <SectionCard
            key={v.placement}
            title={v.label}
            subtitle={`Placement: ${v.placement}${v.videoIds.length > 0 ? ` · IDs: ${v.videoIds.join(', ')}` : ''}`}
          >
            <div className="space-y-5">
              <div className="grid grid-cols-3 gap-3">
                <KpiMetricCard
                  label="Sesiones con inicio"
                  value={formatInt(v.startSessions)}
                  subtitle={`${formatInt(v.startEvents)} eventos de inicio`}
                  accent="orange"
                />
                <KpiMetricCard
                  label="Tasa de inicio"
                  value={formatPct(v.startRatePct)}
                  subtitle="Sobre total de sesiones"
                  accent="sky"
                />
                <KpiMetricCard
                  label="Completado (desde inicio)"
                  value={formatPct(v.retention.complete.retentionFromStartPct)}
                  subtitle={`${formatInt(v.retention.complete.sessions)} sesiones (${formatPct(v.retention.complete.sessionRatePct)} total)`}
                  accent="emerald"
                />
              </div>

              {/* Hitos de retención */}
              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                  Retención por hitos de cobertura efectiva
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left tabular-nums">
                    <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
                      <tr>
                        <th className="pb-2">Hito</th>
                        <th className="pb-2 text-right">Sesiones</th>
                        <th className="pb-2 text-right">Retención desde inicio</th>
                        <th className="pb-2 text-right">% sobre sesiones totales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-zinc-200">
                      {[
                        { label: '25% efectivo', m: v.retention.pct25 },
                        { label: '50% efectivo', m: v.retention.pct50 },
                        { label: '75% efectivo', m: v.retention.pct75 },
                        { label: 'Completado', m: v.retention.complete }
                      ].map((row) => (
                        <tr key={row.label}>
                          <td className="py-2 font-medium">{row.label}</td>
                          <td className="py-2 text-right font-semibold text-white">{formatInt(row.m.sessions)}</td>
                          <td className="py-2 text-right text-sky-300">{formatPct(row.m.retentionFromStartPct)}</td>
                          <td className="py-2 text-right text-zinc-400">{formatPct(row.m.sessionRatePct)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Tiempo efectivo */}
              <div className="rounded-lg bg-black/30 border border-white/10 p-3.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-2.5">
                  Tiempo efectivo de visualización
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs tabular-nums">
                  <div>
                    <span className="text-zinc-500 block">Sesiones medidas</span>
                    <span className="font-semibold text-white">{formatInt(v.effectiveWatchTime.measuredSessions)}</span>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">Promedio efectivo</span>
                    <span className="font-semibold text-white">{formatDurationSec(v.effectiveWatchTime.avgSec)}</span>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">Mediana efectiva</span>
                    <span className="font-semibold text-white">{formatDurationSec(v.effectiveWatchTime.medianSec)}</span>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">Máximo registrado</span>
                    <span className="font-semibold text-white">{formatDurationSec(v.effectiveWatchTime.maxSec)}</span>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">Total acumulado</span>
                    <span className="font-semibold text-white">{formatDurationSec(v.effectiveWatchTime.totalSec)}</span>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">Duración media / % visto</span>
                    <span className="font-semibold text-emerald-300">
                      {formatDurationSec(v.effectiveWatchTime.avgDurationSec)} ·{' '}
                      {formatPct(v.effectiveWatchTime.avgWatchedRatioPct)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </SectionCard>
        ))}
      </div>

      <SectionCard
        title="Comparativa visual de retención entre reproductores"
        subtitle="Porcentaje de retención desde inicio para cada hito efectivo."
      >
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={retentionChartData} margin={{ top: 10, right: 16, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
              <XAxis dataKey="name" stroke="#71717A" fontSize={12} />
              <YAxis stroke="#71717A" fontSize={11} unit="%" domain={[0, 100]} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#181A22',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: '8px',
                  fontSize: '12px'
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Bar dataKey="25% (desde inicio)" fill="#38BDF8" radius={[4, 4, 0, 0]} />
              <Bar dataKey="50% (desde inicio)" fill="#22D3EE" radius={[4, 4, 0, 0]} />
              <Bar dataKey="75% (desde inicio)" fill="#2DD4BF" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Completado (desde inicio)" fill="#10B981" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </SectionCard>
    </div>
  );
};

// --- TAB E: ALCANCE DE SECCIONES ---

export const SectionsTab: React.FC<{ engagement: HostingEngagementResponse }> = ({ engagement }) => {
  const [sortBy, setSortBy] = useState<'order' | 'reach' | 'events'>('order');

  const sortedSections = useMemo(() => {
    const items = [...engagement.sections];
    if (sortBy === 'reach') {
      items.sort((a, b) => (b.reachPct ?? -1) - (a.reachPct ?? -1) || b.uniqueSessions - a.uniqueSessions);
    } else if (sortBy === 'events') {
      items.sort((a, b) => b.totalEvents - a.totalEvents);
    } else {
      items.sort((a, b) => a.sectionOrder - b.sectionOrder);
    }
    return items;
  }, [engagement.sections, sortBy]);

  const chartData = sortedSections.map((sec) => ({
    label: sec.label,
    reachPct: sec.reachPct ?? 0,
    uniqueSessions: sec.uniqueSessions
  }));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiMetricCard
          label="Sesiones analizadas"
          value={formatInt(engagement.overview.sessions)}
          accent="orange"
        />
        <KpiMetricCard
          label="Profundidad media de secciones"
          value={
            engagement.overview.avgMaxSectionDepth !== null
              ? `${engagement.overview.avgMaxSectionDepth.toLocaleString('es-ES', { maximumFractionDigits: 2 })} secciones`
              : 'N/D'
          }
          subtitle="Promedio de profundidad máxima alcanzada por sesión"
          accent="sky"
        />
        <KpiMetricCard
          label="Sesiones con interacción activa"
          value={formatInt(engagement.overview.sessionsWithAnyInteraction)}
          secondaryValue={formatPct(engagement.overview.interactionRatePct)}
          subtitle="Excluye vistas pasivas de página o scroll"
          accent="emerald"
        />
      </div>

      <SectionCard
        title="Alcance por sección de la página"
        subtitle="Porcentaje de sesiones que alcanzaron cada bloque instrumentado (incluye secciones históricas si existen)."
        rightSlot={
          <div className="inline-flex rounded-lg bg-black/40 border border-white/10 p-0.5 text-xs">
            {[
              { id: 'order', label: 'Orden página' },
              { id: 'reach', label: 'Mayor alcance' },
              { id: 'events', label: 'Más vistas' }
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortBy(opt.id as any)}
                className={`px-2.5 py-1 rounded-md transition ${
                  sortBy === opt.id ? 'bg-[#FF5A1F] text-white font-semibold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        }
      >
        <div className="h-72 w-full mb-6">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 24, left: 20, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
              <XAxis type="number" domain={[0, 100]} unit="%" stroke="#71717A" fontSize={11} />
              <YAxis type="category" dataKey="label" width={160} stroke="#A1A1AA" fontSize={11} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#181A22',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: '8px',
                  fontSize: '12px'
                }}
              />
              <Bar dataKey="reachPct" name="Alcance (% sesiones)" fill="#FF5A1F" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
              <tr>
                <th className="pb-2 pr-3">#</th>
                <th className="pb-2 pr-3">Sección</th>
                <th className="pb-2 px-3">Clave</th>
                <th className="pb-2 px-3 text-right">Sesiones únicas</th>
                <th className="pb-2 px-3 text-right">Alcance (%)</th>
                <th className="pb-2 px-3 text-right">Visualizaciones totales</th>
                <th className="pb-2 pl-3 text-right">Tiempo medio desde entrada</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-zinc-200">
              {sortedSections.map((sec) => {
                const isLegacy = !OFFICIAL_SECTION_KEYS.has(sec.sectionKey);
                return (
                  <tr key={sec.sectionKey} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 text-zinc-500">{sec.sectionOrder}</td>
                    <td className="py-2.5 pr-3 font-medium text-white">
                      {sec.label}
                      {isLegacy && (
                        <span className="ml-2 px-1.5 py-0.5 text-[10px] rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          Histórica
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-zinc-400">{sec.sectionKey}</td>
                    <td className="py-2.5 px-3 text-right font-semibold text-white">{formatInt(sec.uniqueSessions)}</td>
                    <td className="py-2.5 px-3 text-right text-[#FF7847] font-semibold">{formatPct(sec.reachPct)}</td>
                    <td className="py-2.5 px-3 text-right text-zinc-300">{formatInt(sec.totalEvents)}</td>
                    <td className="py-2.5 pl-3 text-right text-zinc-400">{formatDurationSec(sec.avgTimeSinceEntrySec)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
};

// --- TAB F + G: BOTONES COMERCIALES Y WHATSAPP ---

export const ButtonsAndWhatsappTab: React.FC<{ engagement: HostingEngagementResponse }> = ({ engagement }) => {
  const { ctaClicks, dreamhostOutboundClicks, whatsappClicks } = engagement;

  return (
    <div className="space-y-6">
      <InfoCallout tone="warning" title="Interpretación rigurosa de clics comerciales y WhatsApp">
        Los clics internos (CTA), salidas hacia DreamHost y clics hacia WhatsApp miden{' '}
        <span className="font-semibold text-white">intención e interacción</span>. Ningún clic hacia DreamHost equivale
        a una compra ni demuestra por sí solo que una venta provenga de un botón concreto, y un clic hacia WhatsApp no
        garantiza que el visitante haya enviado un mensaje o iniciado una conversación.
      </InfoCallout>

      {/* F1: DreamHost Outbound Clicks */}
      <SectionCard
        title="Clics salientes hacia DreamHost (personalizados vs genéricos)"
        subtitle="Separados explícitamente de los CTA internos. Diferencia enlaces personalizados de usuario frente a enlaces genéricos."
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
          <KpiMetricCard
            label="Sesiones con clic DreamHost"
            value={formatInt(dreamhostOutboundClicks.totals.uniqueSessions)}
            secondaryValue={formatPct(dreamhostOutboundClicks.totals.sessionRatePct)}
            accent="amber"
          />
          <KpiMetricCard
            label="Eventos salientes totales"
            value={formatInt(dreamhostOutboundClicks.totals.totalEvents)}
          />
          <KpiMetricCard
            label="Clics enlace personalizado"
            value={formatInt(dreamhostOutboundClicks.totals.personalizedEvents)}
            subtitle="Con código opaco de usuario"
            accent="emerald"
          />
          <KpiMetricCard
            label="Clics enlace genérico"
            value={formatInt(dreamhostOutboundClicks.totals.genericEvents)}
            subtitle="Visitante anónimo o sin enlace propio"
          />
        </div>

        {dreamhostOutboundClicks.byPlacement.length === 0 ? (
          <p className="text-xs text-zinc-400">No hay clics salientes hacia DreamHost en el período seleccionado.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
                <tr>
                  <th className="pb-2 pr-3">Botón (elementKey)</th>
                  <th className="pb-2 px-3">Ubicación</th>
                  <th className="pb-2 px-3 text-right">Sesiones únicas</th>
                  <th className="pb-2 px-3 text-right">% sesiones</th>
                  <th className="pb-2 px-3 text-right">Eventos totales</th>
                  <th className="pb-2 px-3 text-right">Personalizados</th>
                  <th className="pb-2 pl-3 text-right">Genéricos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-zinc-200">
                {dreamhostOutboundClicks.byPlacement.map((row) => (
                  <tr key={`${row.elementKey}-${row.placement}`} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-mono text-white">{row.elementKey}</td>
                    <td className="py-2.5 px-3 text-zinc-300">{row.placement}</td>
                    <td className="py-2.5 px-3 text-right font-semibold text-white">{formatInt(row.uniqueSessions)}</td>
                    <td className="py-2.5 px-3 text-right text-amber-300">{formatPct(row.sessionRatePct)}</td>
                    <td className="py-2.5 px-3 text-right">{formatInt(row.totalEvents)}</td>
                    <td className="py-2.5 px-3 text-right text-emerald-300">{formatInt(row.personalizedEvents)}</td>
                    <td className="py-2.5 pl-3 text-right text-zinc-400">{formatInt(row.genericEvents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* F2: CTA Internos */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <SectionCard
          title="Ranking de botones comerciales (CTA internos / modales / anclas)"
          subtitle={`Total: ${formatInt(ctaClicks.totals.uniqueSessions)} sesiones (${formatPct(ctaClicks.totals.sessionRatePct)}) · ${formatInt(ctaClicks.totals.totalEvents)} eventos`}
          className="xl:col-span-2"
        >
          {ctaClicks.byButton.length === 0 ? (
            <p className="text-xs text-zinc-400">No hay clics en botones CTA internos en este período.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left tabular-nums">
                <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
                  <tr>
                    <th className="pb-2 pr-3">Botón</th>
                    <th className="pb-2 px-2">Ubicación</th>
                    <th className="pb-2 px-2">Tipo acción</th>
                    <th className="pb-2 px-2 text-right">Sesiones</th>
                    <th className="pb-2 px-2 text-right">% sesiones</th>
                    <th className="pb-2 pl-2 text-right">Eventos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-zinc-200">
                  {ctaClicks.byButton.map((row) => (
                    <tr key={`${row.elementKey}-${row.placement}-${row.ctaType}`} className="hover:bg-white/[0.02]">
                      <td className="py-2 pr-3 font-mono text-white">{row.elementKey}</td>
                      <td className="py-2 px-2 text-zinc-300">{row.placement}</td>
                      <td className="py-2 px-2 text-zinc-400">{row.ctaType}</td>
                      <td className="py-2 px-2 text-right font-semibold text-white">{formatInt(row.uniqueSessions)}</td>
                      <td className="py-2 px-2 text-right text-sky-300">{formatPct(row.sessionRatePct)}</td>
                      <td className="py-2 pl-2 text-right">{formatInt(row.totalEvents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="CTA por ubicación"
          subtitle="Agrupación por placement en la landing."
        >
          {ctaClicks.byPlacement.length === 0 ? (
            <p className="text-xs text-zinc-400">Sin ubicaciones registradas.</p>
          ) : (
            <div className="space-y-2.5">
              {ctaClicks.byPlacement.map((pl) => (
                <div key={pl.placement} className="rounded-lg bg-black/30 border border-white/10 p-3 flex items-center justify-between text-xs tabular-nums">
                  <div>
                    <div className="font-semibold text-white">{pl.placement}</div>
                    <div className="text-[11px] text-zinc-400">{formatInt(pl.totalEvents)} eventos totales</div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-white">{formatInt(pl.uniqueSessions)} ses.</div>
                    <div className="text-[11px] text-sky-300">{formatPct(pl.sessionRatePct)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {/* G: WhatsApp */}
      <SectionCard
        title="WhatsApp: clics por intención y botón"
        subtitle="Registra clics en botones de WhatsApp (dudas previas vs activación). No acredita conversaciones iniciadas."
      >
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-5">
          <KpiMetricCard
            label="Sesiones con clic WhatsApp"
            value={formatInt(whatsappClicks.totals.uniqueSessions)}
            secondaryValue={formatPct(whatsappClicks.totals.sessionRatePct)}
            subtitle={`${formatInt(whatsappClicks.totals.totalEvents)} eventos totales`}
            accent="emerald"
          />
          {whatsappClicks.byIntent.map((intentRow) => (
            <KpiMetricCard
              key={intentRow.intent}
              label={`Intención: ${WHATSAPP_INTENT_LABELS[intentRow.intent] || intentRow.intent}`}
              value={formatInt(intentRow.uniqueSessions)}
              secondaryValue={formatPct(intentRow.sessionRatePct)}
              subtitle={`${formatInt(intentRow.totalEvents)} eventos registrados`}
            />
          ))}
        </div>

        {whatsappClicks.byPlacementAndIntent.length === 0 ? (
          <p className="text-xs text-zinc-400">No hay clics hacia WhatsApp en el período seleccionado.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
                <tr>
                  <th className="pb-2 pr-3">Botón</th>
                  <th className="pb-2 px-3">Ubicación</th>
                  <th className="pb-2 px-3">Intención</th>
                  <th className="pb-2 px-3 text-right">Sesiones únicas</th>
                  <th className="pb-2 px-3 text-right">% sesiones</th>
                  <th className="pb-2 pl-3 text-right">Eventos totales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-zinc-200">
                {whatsappClicks.byPlacementAndIntent.map((row) => (
                  <tr key={`${row.elementKey}-${row.placement}-${row.intent}`} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-mono text-white">{row.elementKey}</td>
                    <td className="py-2.5 px-3 text-zinc-300">{row.placement}</td>
                    <td className="py-2.5 px-3 text-emerald-300">
                      {WHATSAPP_INTENT_LABELS[row.intent] || row.intent}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-white">{formatInt(row.uniqueSessions)}</td>
                    <td className="py-2.5 px-3 text-right text-emerald-300">{formatPct(row.sessionRatePct)}</td>
                    <td className="py-2.5 pl-3 text-right">{formatInt(row.totalEvents)}</td>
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

// --- TAB H: PREGUNTAS FRECUENTES ---

export const FaqTab: React.FC<{ engagement: HostingEngagementResponse }> = ({ engagement }) => {
  const { faqs } = engagement;

  return (
    <div className="space-y-6">
      <InfoCallout tone="info" title="Comportamiento de faq-1">
        La pregunta <span className="font-mono">faq-1</span> («{resolveFaqQuestion('faq-1')}») aparece abierta por
        defecto al cargar la página. Su contador solo registra aperturas voluntarias si el visitante la cierra y decide
        volver a abrirla.
      </InfoCallout>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiMetricCard
          label="Sesiones con apertura de FAQ"
          value={formatInt(faqs.totals.uniqueSessions)}
          secondaryValue={formatPct(faqs.totals.sessionRatePct)}
          accent="orange"
        />
        <KpiMetricCard
          label="Aperturas voluntarias totales"
          value={formatInt(faqs.totals.totalEvents)}
        />
        <KpiMetricCard
          label="Preguntas distintas abiertas"
          value={formatInt(faqs.byFaq.length)}
        />
      </div>

      <SectionCard
        title="Ranking de preguntas frecuentes más consultadas"
        subtitle="Mapeo automático contra el catálogo oficial de preguntas de /hosting."
      >
        {faqs.byFaq.length === 0 ? (
          <p className="text-xs text-zinc-400">No se registraron aperturas voluntarias de preguntas frecuentes en este período.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="text-[11px] uppercase text-zinc-500 border-b border-white/10">
                <tr>
                  <th className="pb-2 pr-3">ID</th>
                  <th className="pb-2 px-2">Pos.</th>
                  <th className="pb-2 px-3">Pregunta</th>
                  <th className="pb-2 px-3 text-right">Sesiones únicas</th>
                  <th className="pb-2 px-3 text-right">% sesiones</th>
                  <th className="pb-2 pl-3 text-right">Aperturas totales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-zinc-200">
                {faqs.byFaq.map((item) => (
                  <tr key={item.faqId} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-mono text-zinc-400">{item.faqId}</td>
                    <td className="py-2.5 px-2 text-zinc-500">{item.faqIndex ?? '—'}</td>
                    <td className="py-2.5 px-3 font-medium text-white">
                      {resolveFaqQuestion(item.faqId)}
                      {item.faqId === 'faq-1' && (
                        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                          Abierta por defecto
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-white">{formatInt(item.uniqueSessions)}</td>
                    <td className="py-2.5 px-3 text-right text-[#FF7847]">{formatPct(item.sessionRatePct)}</td>
                    <td className="py-2.5 pl-3 text-right text-zinc-300">{formatInt(item.totalEvents)}</td>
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
