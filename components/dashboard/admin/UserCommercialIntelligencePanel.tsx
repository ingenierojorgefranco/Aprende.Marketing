import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Info,
  Loader2,
  RefreshCw,
  Video,
  XCircle
} from 'lucide-react';
import { api } from '../../../services/api';
import { AdminUserCommercialIntelligenceResponse } from '../../../types/commercialIntelligence';
import {
  ATTRIBUTION_TIER_LABELS,
  COMMISSION_STATUS_LABELS,
  EVENT_NAME_LABELS,
  WHATSAPP_INTENT_LABELS,
  formatDateOnly,
  formatDateTimeUtc,
  formatDurationSec,
  formatInt,
  formatMoney,
  resolveFaqQuestion
} from '../../../utils/commercialIntelligenceExport';

interface UserCommercialIntelligencePanelProps {
  userId: string;
}

type IndividualSubTab =
  | 'summary'
  | 'sessions'
  | 'videos_sections'
  | 'interactions'
  | 'commerce'
  | 'timeline';

const INDICATOR_TONE_CLASSES: Record<string, string> = {
  positive: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  info: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  warning: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  accent: 'bg-[#FF5A1F]/15 text-[#FF8C61] border-[#FF5A1F]/35',
  neutral: 'bg-zinc-800/80 text-zinc-400 border-zinc-700'
};

export const UserCommercialIntelligencePanel: React.FC<UserCommercialIntelligencePanelProps> = ({ userId }) => {
  const [subTab, setSubTab] = useState<IndividualSubTab>('summary');
  const [data, setData] = useState<AdminUserCommercialIntelligenceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Paginación de sesiones y expansión de detalle
  const [sessionsPage, setSessionsPage] = useState(1);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);

  // Filtros y paginación de cronología
  const [timelinePage, setTimelinePage] = useState(1);
  const [timelineFrom, setTimelineFrom] = useState('');
  const [timelineTo, setTimelineTo] = useState('');
  const [timelineEventType, setTimelineEventType] = useState('');
  const [timelinePagePath, setTimelinePagePath] = useState('');
  const [timelineSessionId, setTimelineSessionId] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminUserCommercialIntelligence(userId, {
        sessionsPage,
        sessionsPageSize: 10,
        timelinePage,
        timelinePageSize: 20,
        from: timelineFrom || undefined,
        to: timelineTo || undefined,
        eventType: timelineEventType || undefined,
        pagePath: timelinePagePath || undefined,
        sessionId: timelineSessionId || undefined
      });
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'No se pudo cargar la inteligencia comercial del usuario.');
    } finally {
      setLoading(false);
    }
  }, [
    userId,
    sessionsPage,
    timelinePage,
    timelineFrom,
    timelineTo,
    timelineEventType,
    timelinePagePath,
    timelineSessionId
  ]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-10 gap-2.5 text-xs text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#FF5A1F]" />
        Cargando inteligencia comercial del usuario...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-4 flex items-center justify-between gap-3 text-xs text-rose-200">
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{error}</span>
        </div>
        <button
          type="button"
          onClick={loadData}
          className="px-3 py-1.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-semibold shrink-0"
        >
          Reintentar
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { summary, descriptiveIndicators, sessions, videos, sections, interactions, acquisition, commerce, timeline, dataQuality } = data;

  return (
    <div className="space-y-4 text-xs text-zinc-200">
      {/* Cabecera: Indicadores descriptivos factuales (I) + Actualizar */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Indicadores descriptivos de actividad (basados exclusivamente en registros)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {descriptiveIndicators.map((ind) => (
              <span
                key={ind.code}
                title={ind.description}
                className={`inline-flex items-center px-2.5 py-1 rounded-md border text-[11px] font-medium ${
                  INDICATOR_TONE_CLASSES[ind.tone] || INDICATOR_TONE_CLASSES.neutral
                }`}
              >
                {ind.label}
              </span>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 text-[11px] font-medium shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      {/* Aviso de ausencia de actividad sin asumir que nunca visitó */}
      {!summary.hasRecordedActivity && (
        <div className="rounded-lg bg-sky-500/10 border border-sky-500/25 p-3.5 flex items-start gap-2.5 text-sky-200">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">No hay actividad registrada</p>
            <p className="text-[11px] opacity-90 mt-0.5">{dataQuality.noActivityNotice}</p>
          </div>
        </div>
      )}

      {dataQuality.excludedRevokedSessionsCount > 0 && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-3 flex items-start gap-2 text-amber-200 text-[11px]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Este usuario tiene {formatInt(dataQuality.excludedRevokedSessionsCount)} sesión(es) excluidas por falta o
            revocación de consentimiento analítico; su telemetría no se muestra.
          </span>
        </div>
      )}

      {/* Sub-pestañas */}
      <div className="flex flex-wrap gap-1.5 border-b border-white/10 pb-2">
        {[
          { id: 'summary', label: 'Resumen y adquisición' },
          { id: 'sessions', label: `Visitas (${sessions.pagination.total})` },
          { id: 'videos_sections', label: 'Vídeos y secciones' },
          { id: 'interactions', label: 'Botones, WhatsApp y FAQ' },
          { id: 'commerce', label: `Compras y PRO (${commerce.operations.length})` },
          { id: 'timeline', label: `Cronología (${timeline.pagination.total})` }
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as IndividualSubTab)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              subTab === t.id
                ? 'bg-[#FF5A1F] text-white'
                : 'bg-zinc-900 text-zinc-400 hover:text-white border border-white/10'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* SUB-TAB 1: RESUMEN (A) Y ADQUISICIÓN (F) */}
      {subTab === 'summary' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 tabular-nums">
            <div className="rounded-lg bg-zinc-900/90 border border-white/10 p-3">
              <div className="text-[11px] text-zinc-400">Sesiones en /hosting y /oferta</div>
              <div className="text-xl font-bold text-white mt-0.5">{formatInt(summary.totalSessions)}</div>
              <div className="text-[10px] text-zinc-500 mt-0.5">
                {formatInt(summary.pageViews)} vistas · {formatInt(summary.interactiveSessions)} interactivas
              </div>
            </div>
            <div className="rounded-lg bg-zinc-900/90 border border-white/10 p-3">
              <div className="text-[11px] text-zinc-400">Consumo de vídeo</div>
              <div className="text-xl font-bold text-sky-300 mt-0.5">{summary.maxEffectiveVideoProgressPct}%</div>
              <div className="text-[10px] text-zinc-500 mt-0.5">
                {formatInt(summary.videoStarts)} inicios · {formatInt(summary.videoCompletions)} completados
              </div>
            </div>
            <div className="rounded-lg bg-zinc-900/90 border border-white/10 p-3">
              <div className="text-[11px] text-zinc-400">Interacciones clave</div>
              <div className="text-xl font-bold text-amber-300 mt-0.5">{formatInt(summary.dreamhostClicks)} DH</div>
              <div className="text-[10px] text-zinc-500 mt-0.5">
                {formatInt(summary.whatsappClicks)} WhatsApp · {formatInt(summary.faqOpens)} FAQ · {formatInt(summary.ctaClicks)} CTA
              </div>
            </div>
            <div className="rounded-lg bg-zinc-900/90 border border-white/10 p-3">
              <div className="text-[11px] text-zinc-400">Compras y Plan PRO</div>
              <div className="text-sm font-bold text-emerald-400 mt-1">{summary.proPlanStatus.label}</div>
              <div className="text-[10px] text-zinc-500 mt-1">
                {formatInt(summary.verifiedPurchases)} compras verif. · {formatInt(summary.offerRelatedProActivations)} activ. oferta
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
            <div className="rounded-lg bg-zinc-900/70 border border-white/10 p-3.5 space-y-2">
              <div className="font-semibold text-white">Ventana de actividad y comisiones</div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Primera visita registrada:</span>
                <span className="text-zinc-200">{formatDateTimeUtc(summary.firstVisitAt)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Última actividad registrada:</span>
                <span className="text-zinc-200">{formatDateTimeUtc(summary.lastVisitAt)}</span>
              </div>
              <div className="pt-2 border-t border-white/10">
                <span className="text-zinc-400 block mb-1">Resumen de comisiones vinculadas (por moneda):</span>
                {summary.commissionsByCurrency.length === 0 ? (
                  <span className="text-zinc-500">Sin compras verificadas con comisiones.</span>
                ) : (
                  <div className="space-y-1 tabular-nums">
                    {summary.commissionsByCurrency.map((c) => (
                      <div key={c.currency} className="flex flex-wrap justify-between gap-2 text-zinc-200">
                        <span className="font-semibold">{c.currency}:</span>
                        <span>
                          Est. {formatMoney(c.estimated.amount, c.currency)} · Aprob. {formatMoney(c.approved.amount, c.currency)} ·{' '}
                          <strong className="text-emerald-400">Pag. {formatMoney(c.paid.amount, c.currency)}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* F: Adquisición individual */}
            <div className="rounded-lg bg-zinc-900/70 border border-white/10 p-3.5 space-y-2">
              <div className="font-semibold text-white">Adquisición individual y vinculación de sesiones</div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Canal original de registro:</span>
                <span className="text-white font-medium">{acquisition.originalAcquisition.channelLabel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Sesiones autenticadas al entrar vs stitched:</span>
                <span className="text-zinc-200 tabular-nums">
                  {formatInt(acquisition.sessionOriginBreakdown.authenticatedEntrySessions)} entrada auth ·{' '}
                  {formatInt(acquisition.sessionOriginBreakdown.stitchedSessions)} stitched
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400 shrink-0">Canales en /hosting:</span>
                <span className="text-zinc-200 text-right">
                  {acquisition.landingChannels.length > 0
                    ? acquisition.landingChannels.map((c) => `${c.label} (${c.sessions})`).join(', ')
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400 shrink-0">Campañas:</span>
                <span className="text-zinc-200 text-right">
                  {acquisition.campaigns.length > 0
                    ? acquisition.campaigns.map((c) => `${c.label} (${c.sessions})`).join(', ')
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400 shrink-0">Dispositivos / Orígenes / Versiones:</span>
                <span className="text-zinc-300 text-right">
                  {acquisition.devices.map((d) => `${d.label} (${d.sessions})`).join(', ') || '—'} ·{' '}
                  {acquisition.entrySources.map((e) => e.label).join(', ') || '—'} ·{' '}
                  {acquisition.landingVersions.map((v) => v.version).join(', ') || '—'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: HISTORIAL DE VISITAS (B) */}
      {subTab === 'sessions' && (
        <div className="space-y-3">
          {sessions.items.length === 0 ? (
            <p className="text-zinc-400 py-4 text-center">No hay sesiones acreditadas registradas para este usuario.</p>
          ) : (
            <>
              <div className="space-y-2">
                {sessions.items.map((sess) => {
                  const isOpen = expandedSessionId === sess.visitSessionId;
                  return (
                    <div key={sess.visitSessionId} className="rounded-lg bg-zinc-900/80 border border-white/10 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setExpandedSessionId(isOpen ? null : sess.visitSessionId)}
                        className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-white/[0.03] transition"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white/10 text-white">
                            {sess.pagePath}
                          </span>
                          <span className="font-medium text-white">{formatDateTimeUtc(sess.firstEventAt)}</span>
                          <span className="text-zinc-400">· {sess.deviceLabel} · {sess.channelLabel}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/25">
                            {sess.authState === 'authenticated_entry' ? 'Auth al entrar' : 'Stitched'}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 tabular-nums text-[11px] text-zinc-300">
                          <span>Vídeo: {sess.metrics.maxVideoProgressPct}%</span>
                          <span>DH: {sess.metrics.outboundClicksCount}</span>
                          <span>WA: {sess.metrics.whatsappClicksCount}</span>
                          <span>{sess.metrics.totalEvents} ev.</span>
                          {isOpen ? <ChevronUp className="w-4 h-4 text-zinc-400" /> : <ChevronDown className="w-4 h-4 text-zinc-400" />}
                        </div>
                      </button>

                      {isOpen && (
                        <div className="px-3.5 py-3 border-t border-white/10 bg-black/40 space-y-2.5 text-[11px]">
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            <div><span className="text-zinc-500">Sesión ID:</span> <span className="font-mono">{sess.visitSessionId}</span></div>
                            <div><span className="text-zinc-500">Última actividad:</span> {formatDateTimeUtc(sess.lastEventAt)}</div>
                            <div><span className="text-zinc-500">Versión landing:</span> <span className="font-mono">{sess.landingVersion}</span></div>
                            <div><span className="text-zinc-500">Origen entrada:</span> {sess.entrySourceLabel}</div>
                            <div><span className="text-zinc-500">Campaña:</span> {sess.campaign || (sess.consentMarketing ? 'Sin campaña' : 'Sin consent. marketing')}</div>
                            <div><span className="text-zinc-500">Navegador / OS:</span> {sess.browserFamily || '—'} / {sess.osFamily || '—'}</div>
                          </div>
                          <div className="pt-2 border-t border-white/10 grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <div>
                              <div className="text-zinc-400 font-semibold mb-1">Secciones vistas ({sess.detail.sectionsViewed.length})</div>
                              <div className="text-zinc-300">{sess.detail.sectionsViewed.join(', ') || 'Ninguna'}</div>
                            </div>
                            <div>
                              <div className="text-zinc-400 font-semibold mb-1">Botones / clics ({sess.detail.buttonsClicked.length})</div>
                              <div className="space-y-0.5 text-zinc-300">
                                {sess.detail.buttonsClicked.length === 0
                                  ? 'Ninguno'
                                  : sess.detail.buttonsClicked.map((b, i) => (
                                      <div key={i} className="font-mono text-[10px]">
                                        {b.elementKey} {b.linkMode ? `(${b.linkMode})` : b.intent ? `(${b.intent})` : ''}
                                      </div>
                                    ))}
                              </div>
                            </div>
                            <div>
                              <div className="text-zinc-400 font-semibold mb-1">FAQs abiertas ({sess.detail.faqsOpened.length})</div>
                              <div className="text-zinc-300">{sess.detail.faqsOpened.join(', ') || 'Ninguna'}</div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {sessions.pagination.totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-[11px] text-zinc-400">
                  <span>
                    Página {sessions.pagination.page} de {sessions.pagination.totalPages} ({sessions.pagination.total} sesiones)
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={sessionsPage <= 1}
                      onClick={() => setSessionsPage((p) => Math.max(1, p - 1))}
                      className="px-2 py-1 rounded bg-zinc-800 border border-white/10 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={sessionsPage >= sessions.pagination.totalPages}
                      onClick={() => setSessionsPage((p) => p + 1)}
                      className="px-2 py-1 rounded bg-zinc-800 border border-white/10 disabled:opacity-40"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 3: VÍDEOS (C) Y SECCIONES (D) */}
      {subTab === 'videos_sections' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {videos.map((v) => (
              <div key={v.placement} className="rounded-lg bg-zinc-900/80 border border-white/10 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-white flex items-center gap-1.5">
                    <Video className="w-4 h-4 text-[#FF5A1F]" /> {v.label}
                  </div>
                  <span className="font-mono text-[10px] text-zinc-400">{v.placement}</span>
                </div>
                <div className="grid grid-cols-3 gap-2 tabular-nums text-[11px]">
                  <div className="bg-black/40 rounded p-2">
                    <div className="text-zinc-500">Reproducciones</div>
                    <div className="font-bold text-white">{formatInt(v.playCount)} ({v.sessionsWithActivity} ses.)</div>
                  </div>
                  <div className="bg-black/40 rounded p-2">
                    <div className="text-zinc-500">Máx. progreso</div>
                    <div className="font-bold text-sky-300">{v.maxProgressPct}%</div>
                  </div>
                  <div className="bg-black/40 rounded p-2">
                    <div className="text-zinc-500">Tiempo efectivo</div>
                    <div className="font-bold text-emerald-300">{formatDurationSec(v.totalEffectiveWatchSec)}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  {[
                    { label: '25%', ok: v.milestonesReached.pct25 },
                    { label: '50%', ok: v.milestonesReached.pct50 },
                    { label: '75%', ok: v.milestonesReached.pct75 },
                    { label: `Completado (${v.completionsCount})`, ok: v.milestonesReached.complete }
                  ].map((m) => (
                    <span
                      key={m.label}
                      className={`px-2 py-0.5 rounded border ${
                        m.ok
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-zinc-800/70 text-zinc-500 border-zinc-700'
                      }`}
                    >
                      {m.label}
                    </span>
                  ))}
                </div>
                <div className="text-[10px] text-zinc-500 flex justify-between">
                  <span>1.ª reprod.: {formatDateTimeUtc(v.firstPlayAt)}</span>
                  <span>Última: {formatDateTimeUtc(v.lastPlayAt)}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-lg bg-zinc-900/80 border border-white/10 p-3.5">
            <div className="font-semibold text-white mb-2">Secciones visualizadas ({sections.filter((s) => s.viewed).length}/{sections.length})</div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] text-left tabular-nums">
                <thead className="text-zinc-500 uppercase border-b border-white/10">
                  <tr>
                    <th className="pb-1.5 pr-2">Sección</th>
                    <th className="pb-1.5 px-2 text-center">Vista</th>
                    <th className="pb-1.5 px-2 text-right">Vistas</th>
                    <th className="pb-1.5 px-2 text-right">Sesiones</th>
                    <th className="pb-1.5 px-2">Primera vista</th>
                    <th className="pb-1.5 pl-2">Última vista</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {sections.map((sec) => (
                    <tr key={sec.sectionKey}>
                      <td className="py-1.5 pr-2 font-medium text-zinc-200">
                        {sec.label} <span className="font-mono text-[10px] text-zinc-500">({sec.sectionKey})</span>
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        {sec.viewed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 mx-auto" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-zinc-600 mx-auto" />
                        )}
                      </td>
                      <td className="py-1.5 px-2 text-right">{formatInt(sec.totalViews)}</td>
                      <td className="py-1.5 px-2 text-right">{formatInt(sec.sessionsCount)}</td>
                      <td className="py-1.5 px-2 text-zinc-400">{formatDateTimeUtc(sec.firstSeenAt)}</td>
                      <td className="py-1.5 pl-2 text-zinc-400">{formatDateTimeUtc(sec.lastSeenAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: BOTONES, WHATSAPP Y FAQ (E) */}
      {subTab === 'interactions' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-lg bg-zinc-900/80 border border-white/10 p-3.5">
              <div className="font-semibold text-white mb-2">Clics hacia DreamHost ({interactions.dreamhostClicks.length})</div>
              {interactions.dreamhostClicks.length === 0 ? (
                <p className="text-zinc-500 text-[11px]">Sin clics registrados hacia DreamHost.</p>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  {interactions.dreamhostClicks.map((d, idx) => (
                    <div key={idx} className="flex items-center justify-between bg-black/40 rounded px-2.5 py-1.5">
                      <div>
                        <span className="font-mono text-white">{d.elementKey}</span>{' '}
                        <span className="text-zinc-400">· {d.placement}</span>
                        <span className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] ${d.linkMode === 'personalized' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-800 text-zinc-400'}`}>
                          {d.linkMode === 'personalized' ? 'Personalizado' : 'Genérico'}
                        </span>
                      </div>
                      <span className="font-semibold tabular-nums">{d.totalClicks} clics ({d.sessionsCount} ses.)</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg bg-zinc-900/80 border border-white/10 p-3.5">
              <div className="font-semibold text-white mb-2">Clics hacia WhatsApp ({interactions.whatsappClicks.length})</div>
              {interactions.whatsappClicks.length === 0 ? (
                <p className="text-zinc-500 text-[11px]">Sin clics registrados hacia WhatsApp.</p>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  {interactions.whatsappClicks.map((w, idx) => (
                    <div key={idx} className="flex items-center justify-between bg-black/40 rounded px-2.5 py-1.5">
                      <div>
                        <span className="font-mono text-white">{w.elementKey}</span>{' '}
                        <span className="text-emerald-300">· {WHATSAPP_INTENT_LABELS[w.intent] || w.intent}</span>
                      </div>
                      <span className="font-semibold tabular-nums">{w.totalClicks} clics ({w.sessionsCount} ses.)</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-lg bg-zinc-900/80 border border-white/10 p-3.5">
              <div className="font-semibold text-white mb-2">Botones CTA internos ({interactions.buttons.length})</div>
              {interactions.buttons.length === 0 ? (
                <p className="text-zinc-500 text-[11px]">Sin clics en botones internos.</p>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  {interactions.buttons.map((b, idx) => (
                    <div key={idx} className="flex items-center justify-between bg-black/40 rounded px-2.5 py-1.5">
                      <div>
                        <span className="font-mono text-white">{b.elementKey}</span>{' '}
                        <span className="text-zinc-400">· {b.placement} ({b.ctaType})</span>
                      </div>
                      <span className="font-semibold tabular-nums">{b.totalClicks} clics</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg bg-zinc-900/80 border border-white/10 p-3.5">
              <div className="font-semibold text-white mb-2">Preguntas frecuentes abiertas ({interactions.faqs.length})</div>
              {interactions.faqs.length === 0 ? (
                <p className="text-zinc-500 text-[11px]">Sin aperturas voluntarias de FAQ.</p>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  {interactions.faqs.map((f) => (
                    <div key={f.faqId} className="flex items-center justify-between gap-2 bg-black/40 rounded px-2.5 py-1.5">
                      <div>
                        <span className="text-white">{resolveFaqQuestion(f.faqId)}</span>
                        <span className="block font-mono text-[10px] text-zinc-500">{f.faqId}</span>
                      </div>
                      <span className="font-semibold tabular-nums shrink-0">{f.totalOpens}x</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 5: COMPRAS, PRO Y COMISIONES (G) */}
      {subTab === 'commerce' && (
        <div className="space-y-4">
          <div className="rounded-lg bg-zinc-900/80 border border-white/10 p-3.5">
            <div className="font-semibold text-white mb-2">Operaciones DreamHost registradas ({commerce.operations.length})</div>
            {commerce.operations.length === 0 ? (
              <p className="text-zinc-500 text-[11px]">Este usuario no tiene operaciones DreamHost registradas.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] text-left tabular-nums">
                  <thead className="text-zinc-500 uppercase border-b border-white/10">
                    <tr>
                      <th className="pb-1.5 pr-2">Op #</th>
                      <th className="pb-1.5 px-2">Verificación</th>
                      <th className="pb-1.5 px-2">Fecha compra</th>
                      <th className="pb-1.5 px-2">Verificada el</th>
                      <th className="pb-1.5 px-2">Atribución</th>
                      <th className="pb-1.5 px-2">Comisión</th>
                      <th className="pb-1.5 pl-2">PRO vinculado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {commerce.operations.map((op) => (
                      <tr key={op.operationId}>
                        <td className="py-2 pr-2 font-mono text-zinc-300">#{op.operationId}</td>
                        <td className="py-2 px-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                              op.purchaseVerificationStatus === 'verified'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : op.purchaseVerificationStatus === 'rejected'
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {op.purchaseVerificationStatus}
                          </span>
                        </td>
                        <td className="py-2 px-2">{formatDateOnly(op.reportedPurchaseDate)}</td>
                        <td className="py-2 px-2 text-zinc-400">{formatDateTimeUtc(op.purchaseVerifiedAt)}</td>
                        <td className="py-2 px-2">
                          <span className="text-zinc-200">{ATTRIBUTION_TIER_LABELS[op.attributionTier] || op.attributionTier}</span>
                          <span className="block text-[10px] text-zinc-500">Confianza: {op.attributionConfidence}</span>
                        </td>
                        <td className="py-2 px-2">
                          <div>{COMMISSION_STATUS_LABELS[op.commissionStatus] || op.commissionStatus}</div>
                          <div className="text-[10px] text-zinc-400">
                            Est: {formatMoney(op.estimatedCommission, op.currency)} · Real: {formatMoney(op.actualCommission, op.currency)}
                          </div>
                        </td>
                        <td className="py-2 pl-2">
                          {op.proActivationLinked ? (
                            <span className="text-violet-300 font-medium">
                              Sí {op.proSubscriptionId ? `(Sub #${op.proSubscriptionId})` : ''}
                            </span>
                          ) : (
                            <span className="text-zinc-500">No</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-lg bg-zinc-900/80 border border-white/10 p-3.5">
            <div className="font-semibold text-white mb-2">
              Activaciones Plan PRO en eventos comerciales ({commerce.proActivations.length})
            </div>
            {commerce.proActivations.length === 0 ? (
              <p className="text-zinc-500 text-[11px]">Sin activaciones PRO vinculadas a eventos de oferta.</p>
            ) : (
              <div className="space-y-1.5 text-[11px]">
                {commerce.proActivations.map((act) => (
                  <div key={act.eventUid} className="flex flex-wrap items-center justify-between gap-2 bg-black/40 rounded px-2.5 py-2">
                    <div>
                      <span className="font-medium text-violet-300">{formatDateTimeUtc(act.proActivatedAt)}</span>
                      <span className="text-zinc-400"> · Vínculo: {act.linkageType || 'N/D'} · Nivel: {ATTRIBUTION_TIER_LABELS[act.attributionTier] || act.attributionTier}</span>
                    </div>
                    <div className="font-mono text-[10px] text-zinc-400">
                      {act.proSubscriptionId ? `Sub #${act.proSubscriptionId}` : ''} {act.dreamhostOperationId ? `· Op #${act.dreamhostOperationId}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 6: CRONOLOGÍA COMERCIAL INDIVIDUAL (H) */}
      {subTab === 'timeline' && (
        <div className="space-y-3">
          {/* Filtros de cronología */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 bg-zinc-900/80 border border-white/10 rounded-lg p-2.5">
            <input
              type="date"
              aria-label="Desde"
              value={timelineFrom}
              onChange={(e) => {
                setTimelineFrom(e.target.value);
                setTimelinePage(1);
              }}
              className="bg-black/50 border border-white/10 rounded px-2 py-1 text-[11px] text-white"
            />
            <input
              type="date"
              aria-label="Hasta"
              value={timelineTo}
              onChange={(e) => {
                setTimelineTo(e.target.value);
                setTimelinePage(1);
              }}
              className="bg-black/50 border border-white/10 rounded px-2 py-1 text-[11px] text-white"
            />
            <select
              aria-label="Tipo de evento"
              value={timelineEventType}
              onChange={(e) => {
                setTimelineEventType(e.target.value);
                setTimelinePage(1);
              }}
              className="bg-black/50 border border-white/10 rounded px-2 py-1 text-[11px] text-white"
            >
              <option value="">Todos los eventos</option>
              {Object.entries(EVENT_NAME_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
            <select
              aria-label="Página"
              value={timelinePagePath}
              onChange={(e) => {
                setTimelinePagePath(e.target.value);
                setTimelinePage(1);
              }}
              className="bg-black/50 border border-white/10 rounded px-2 py-1 text-[11px] text-white"
            >
              <option value="">Todas las páginas</option>
              <option value="/hosting">/hosting</option>
              <option value="/oferta">/oferta</option>
            </select>
            <select
              aria-label="Sesión"
              value={timelineSessionId}
              onChange={(e) => {
                setTimelineSessionId(e.target.value);
                setTimelinePage(1);
              }}
              className="bg-black/50 border border-white/10 rounded px-2 py-1 text-[11px] text-white"
            >
              <option value="">Todas las sesiones</option>
              {sessions.availableSessionIds.map((s) => (
                <option key={s.visitSessionId} value={s.visitSessionId}>
                  {s.pagePath} · {s.firstEventAt ? s.firstEventAt.slice(0, 10) : s.visitSessionId.slice(0, 8)}
                </option>
              ))}
            </select>
          </div>

          {timeline.items.length === 0 ? (
            <p className="text-zinc-400 text-center py-4">No hay eventos en la cronología con los filtros seleccionados.</p>
          ) : (
            <div className="space-y-1.5">
              {timeline.items.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-lg bg-zinc-900/70 border border-white/10 px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-[11px]"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          ev.eventSource === 'backend'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-white/10 text-zinc-200'
                        }`}
                      >
                        {EVENT_NAME_LABELS[ev.eventName] || ev.eventName}
                      </span>
                      {ev.elementKey && <span className="font-mono text-zinc-300">{ev.elementKey}</span>}
                      {ev.pagePath && <span className="font-mono text-[10px] text-zinc-500">{ev.pagePath}</span>}
                      {ev.details?.milestonePct != null && (
                        <span className="text-sky-300 font-medium">{ev.details.milestonePct}%</span>
                      )}
                      {ev.details?.linkMode && (
                        <span className="text-amber-300">({ev.details.linkMode})</span>
                      )}
                      {ev.details?.intent && (
                        <span className="text-emerald-300">({ev.details.intent})</span>
                      )}
                    </div>
                    {ev.details?.observedCommissionStatus && (
                      <div className="text-[10px] text-zinc-400 mt-0.5">
                        Estado actual observado de comisión: <strong>{ev.details.observedCommissionStatus}</strong> ({ev.details.observedCommissionCurrency})
                      </div>
                    )}
                  </div>
                  <div className="text-[10px] text-zinc-400 shrink-0 tabular-nums">
                    {formatDateTimeUtc(ev.occurredAt)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {timeline.pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-[11px] text-zinc-400">
              <span>
                Página {timeline.pagination.page} de {timeline.pagination.totalPages} ({timeline.pagination.total} eventos)
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={timelinePage <= 1}
                  onClick={() => setTimelinePage((p) => Math.max(1, p - 1))}
                  className="px-2 py-1 rounded bg-zinc-800 border border-white/10 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={timelinePage >= timeline.pagination.totalPages}
                  onClick={() => setTimelinePage((p) => p + 1)}
                  className="px-2 py-1 rounded bg-zinc-800 border border-white/10 disabled:opacity-40"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
