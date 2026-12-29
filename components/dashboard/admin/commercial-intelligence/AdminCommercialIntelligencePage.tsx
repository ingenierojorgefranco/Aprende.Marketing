import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Calendar,
  Download,
  Filter,
  GitCompare,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck
} from 'lucide-react';
import { api } from '../../../../services/api';
import {
  HostingAttributionResponse,
  HostingCommercialFilters,
  HostingDateBasis,
  HostingDatePreset,
  HostingEngagementResponse,
  HostingFunnelResponse
} from '../../../../types/commercialIntelligence';
import {
  DATE_BASIS_LABELS,
  DATE_PRESET_LABELS,
  computePreviousPeriodRange,
  downloadCsvFile,
  formatDateTimeUtc,
  resolveDateRangeFromPreset,
  resolveFaqQuestion,
  triggerPrintReport
} from '../../../../utils/commercialIntelligenceExport';
import { ErrorTabBanner, LoadingTabSkeleton } from './CommercialUiPrimitives';
import { EvolutionTab, FunnelTab, OverviewTab } from './OverviewAndFunnelTabs';
import { ButtonsAndWhatsappTab, FaqTab, SectionsTab, VideosTab } from './EngagementTabs';
import { AttributionTab, DataQualityTab, PurchasesAndCommissionsTab } from './AttributionAndFinanceTabs';

type DashboardTabId =
  | 'overview'
  | 'funnel'
  | 'evolution'
  | 'videos'
  | 'sections'
  | 'buttons_whatsapp'
  | 'faq'
  | 'attribution'
  | 'purchases_commissions'
  | 'data_quality';

const TABS: Array<{
  id: DashboardTabId;
  label: string;
  requires: Array<'funnel' | 'engagement' | 'attribution'>;
}> = [
  { id: 'overview', label: 'Resumen general', requires: ['funnel', 'engagement'] },
  { id: 'funnel', label: 'Embudo', requires: ['funnel'] },
  { id: 'evolution', label: 'Evolución', requires: ['funnel'] },
  { id: 'videos', label: 'Vídeos', requires: ['engagement'] },
  { id: 'sections', label: 'Secciones', requires: ['engagement'] },
  { id: 'buttons_whatsapp', label: 'Botones y WhatsApp', requires: ['engagement'] },
  { id: 'faq', label: 'FAQ', requires: ['engagement'] },
  { id: 'attribution', label: 'Adquisición y atribución', requires: ['attribution'] },
  { id: 'purchases_commissions', label: 'Compras, PRO y comisiones', requires: ['attribution'] },
  { id: 'data_quality', label: 'Calidad de datos', requires: ['funnel', 'engagement', 'attribution'] }
];

const DATE_PRESET_ORDER: HostingDatePreset[] = [
  'today',
  'yesterday',
  'last_7d',
  'last_14d',
  'last_30d',
  'last_90d',
  'current_month',
  'previous_month',
  'custom',
  'all_time'
];

const CHANNEL_OPTIONS = [
  { value: '', label: 'Todos los canales' },
  { value: 'youtube_ads', label: 'YouTube Ads' },
  { value: 'google_ads_unspecified', label: 'Google Ads (origen no especificado)' },
  { value: 'facebook_ads', label: 'Facebook Ads' },
  { value: 'instagram_ads', label: 'Instagram Ads' },
  { value: 'youtube_organic', label: 'YouTube Orgánico' },
  { value: 'facebook_organic', label: 'Facebook Orgánico' },
  { value: 'instagram_organic', label: 'Instagram Orgánico' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'other_referral', label: 'Otro referido' },
  { value: 'direct', label: 'Directo' },
  { value: 'unknown', label: 'Desconocido (unknown)' }
];

const ENTRY_SOURCE_OPTIONS = [
  { value: '', label: 'Todos los orígenes' },
  { value: 'upgrade_modal', label: 'Modal de mejora (UpgradeModal)' },
  { value: 'dashboard_banner', label: 'Banner del panel' },
  { value: 'internal_nav', label: 'Navegación interna' },
  { value: 'external', label: 'Referrer externo' },
  { value: 'direct', label: 'Tráfico directo' },
  { value: 'unknown', label: 'Desconocido' }
];

const createDefaultFilters = (): HostingCommercialFilters => {
  const { from, to } = resolveDateRangeFromPreset('last_30d');
  return {
    preset: 'last_30d',
    from,
    to,
    dateBasis: 'visit',
    pagePath: '',
    device: '',
    channel: '',
    campaign: '',
    entrySource: '',
    landingVersion: ''
  };
};

interface EndpointState<T> {
  status: 'idle' | 'loading' | 'ready' | 'error';
  data: T | null;
  error: string | null;
  errorCode: string | null;
  filterKey: string | null;
}

const emptyEndpointState = <T,>(): EndpointState<T> => ({
  status: 'idle',
  data: null,
  error: null,
  errorCode: null,
  filterKey: null
});

export const AdminCommercialIntelligencePage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<DashboardTabId>('overview');
  const [filters, setFilters] = useState<HostingCommercialFilters>(() => createDefaultFilters());
  const [draftCampaign, setDraftCampaign] = useState('');
  const [draftLandingVersion, setDraftLandingVersion] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [funnelState, setFunnelState] = useState<EndpointState<HostingFunnelResponse>>(emptyEndpointState);
  const [prevFunnelState, setPrevFunnelState] = useState<EndpointState<HostingFunnelResponse>>(emptyEndpointState);
  const [engagementState, setEngagementState] = useState<EndpointState<HostingEngagementResponse>>(emptyEndpointState);
  const [attributionState, setAttributionState] = useState<EndpointState<HostingAttributionResponse>>(emptyEndpointState);

  const requestVersionRef = useRef(0);

  const apiQueryParams = useMemo(() => {
    const params: Record<string, string> = {
      dateBasis: filters.dateBasis
    };
    if (filters.from) params.from = filters.from;
    if (filters.to) params.to = filters.to;
    if (filters.pagePath) params.pagePath = filters.pagePath;
    if (filters.device) params.device = filters.device;
    if (filters.channel) params.channel = filters.channel;
    if (filters.campaign.trim()) params.campaign = filters.campaign.trim();
    if (filters.entrySource) params.entrySource = filters.entrySource;
    if (filters.landingVersion.trim()) params.landingVersion = filters.landingVersion.trim();
    return params;
  }, [filters]);

  const filterKey = useMemo(
    () => `${JSON.stringify(apiQueryParams)}|r=${refreshNonce}`,
    [apiQueryParams, refreshNonce]
  );

  const previousRange = useMemo(
    () => computePreviousPeriodRange(filters.from, filters.to),
    [filters.from, filters.to]
  );

  const prevFilterKey = useMemo(() => {
    if (!compareEnabled || !previousRange) return null;
    return `${JSON.stringify({ ...apiQueryParams, from: previousRange.from, to: previousRange.to })}|r=${refreshNonce}`;
  }, [apiQueryParams, compareEnabled, previousRange, refreshNonce]);

  const fetchEndpoint = useCallback(
    async (kind: 'funnel' | 'engagement' | 'attribution', version: number) => {
      if (kind === 'funnel') {
        setFunnelState((prev) => ({ ...prev, status: 'loading', error: null, errorCode: null }));
        try {
          const data = await api.getAdminHostingFunnel(apiQueryParams);
          if (requestVersionRef.current !== version) return;
          setFunnelState({ status: 'ready', data, error: null, errorCode: null, filterKey });
        } catch (err: any) {
          if (requestVersionRef.current !== version) return;
          setFunnelState({
            status: 'error',
            data: null,
            error: err?.message || 'Error consultando embudo comercial.',
            errorCode: err?.code || null,
            filterKey
          });
        }
      } else if (kind === 'engagement') {
        setEngagementState((prev) => ({ ...prev, status: 'loading', error: null, errorCode: null }));
        try {
          const data = await api.getAdminHostingEngagement(apiQueryParams);
          if (requestVersionRef.current !== version) return;
          setEngagementState({ status: 'ready', data, error: null, errorCode: null, filterKey });
        } catch (err: any) {
          if (requestVersionRef.current !== version) return;
          setEngagementState({
            status: 'error',
            data: null,
            error: err?.message || 'Error consultando engagement comercial.',
            errorCode: err?.code || null,
            filterKey
          });
        }
      } else {
        setAttributionState((prev) => ({ ...prev, status: 'loading', error: null, errorCode: null }));
        try {
          const data = await api.getAdminHostingAttribution(apiQueryParams);
          if (requestVersionRef.current !== version) return;
          setAttributionState({ status: 'ready', data, error: null, errorCode: null, filterKey });
        } catch (err: any) {
          if (requestVersionRef.current !== version) return;
          setAttributionState({
            status: 'error',
            data: null,
            error: err?.message || 'Error consultando atribución comercial.',
            errorCode: err?.code || null,
            filterKey
          });
        }
      }
    },
    [apiQueryParams, filterKey]
  );

  // Al cambiar filtros o refrescar manualmente, invalidar versión y marcar cachés como desactualizadas
  useEffect(() => {
    requestVersionRef.current += 1;
  }, [filterKey]);

  // Carga diferida por pestaña: solo pide los endpoints que requiere la pestaña activa y no estén vigentes
  useEffect(() => {
    const version = requestVersionRef.current;
    const activeTabConfig = TABS.find((t) => t.id === activeTab);
    if (!activeTabConfig) return;

    if (
      activeTabConfig.requires.includes('funnel') &&
      (funnelState.filterKey !== filterKey || funnelState.status === 'idle')
    ) {
      fetchEndpoint('funnel', version);
    }
    if (
      activeTabConfig.requires.includes('engagement') &&
      (engagementState.filterKey !== filterKey || engagementState.status === 'idle')
    ) {
      fetchEndpoint('engagement', version);
    }
    if (
      activeTabConfig.requires.includes('attribution') &&
      (attributionState.filterKey !== filterKey || attributionState.status === 'idle')
    ) {
      fetchEndpoint('attribution', version);
    }
  }, [
    activeTab,
    filterKey,
    funnelState.filterKey,
    funnelState.status,
    engagementState.filterKey,
    engagementState.status,
    attributionState.filterKey,
    attributionState.status,
    fetchEndpoint
  ]);

  // Carga del período anterior cuando la comparativa está activa en Resumen o Evolución
  useEffect(() => {
    if (!compareEnabled || !previousRange || !prevFilterKey) {
      setPrevFunnelState(emptyEndpointState());
      return;
    }
    if (activeTab !== 'overview' && activeTab !== 'evolution') return;
    if (prevFunnelState.filterKey === prevFilterKey && prevFunnelState.status === 'ready') return;

    const version = requestVersionRef.current;
    setPrevFunnelState((prev) => ({ ...prev, status: 'loading', error: null, errorCode: null }));
    api
      .getAdminHostingFunnel({
        ...apiQueryParams,
        from: previousRange.from,
        to: previousRange.to
      })
      .then((data) => {
        if (requestVersionRef.current !== version) return;
        setPrevFunnelState({ status: 'ready', data, error: null, errorCode: null, filterKey: prevFilterKey });
      })
      .catch((err: any) => {
        if (requestVersionRef.current !== version) return;
        setPrevFunnelState({
          status: 'error',
          data: null,
          error: err?.message || 'Error consultando período anterior.',
          errorCode: err?.code || null,
          filterKey: prevFilterKey
        });
      });
  }, [activeTab, apiQueryParams, compareEnabled, prevFilterKey, prevFunnelState.filterKey, prevFunnelState.status, previousRange]);

  const handlePresetChange = (preset: HostingDatePreset) => {
    const resolved = resolveDateRangeFromPreset(preset);
    setFilters((prev) => ({
      ...prev,
      preset,
      from: preset === 'custom' ? prev.from || resolved.from : resolved.from,
      to: preset === 'custom' ? prev.to || resolved.to : resolved.to
    }));
    if (preset === 'all_time') {
      setCompareEnabled(false);
    }
  };

  const handleResetFilters = () => {
    setFilters(createDefaultFilters());
    setDraftCampaign('');
    setDraftLandingVersion('');
    setCompareEnabled(false);
  };

  const handleManualRefresh = () => {
    setFunnelState(emptyEndpointState());
    setPrevFunnelState(emptyEndpointState());
    setEngagementState(emptyEndpointState());
    setAttributionState(emptyEndpointState());
    setRefreshNonce((n) => n + 1);
  };

  const handleExportCsv = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    if ((activeTab === 'overview' || activeTab === 'funnel' || activeTab === 'evolution') && funnelState.data) {
      const f = funnelState.data;
      if (activeTab === 'evolution') {
        downloadCsvFile(
          `inteligencia-comercial-evolucion-${stamp}.csv`,
          [
            'Fecha (UTC)',
            'Sesiones',
            'Visitantes únicos (día)',
            'Usuarios autenticados',
            'Inicios vídeo (sesiones)',
            'Vídeos completados (sesiones)',
            'Clics DreamHost (sesiones)',
            'Clics DreamHost (eventos)',
            'Clics WhatsApp (sesiones)',
            'Clics WhatsApp (eventos)',
            'Compras verificadas atribuidas',
            'Activaciones PRO atribuidas'
          ],
          f.dailySeries.map((d) => [
            d.date,
            d.sessions,
            d.uniqueVisitors,
            d.authenticatedUsers,
            d.videoStartSessions,
            d.videoCompleteSessions,
            d.dreamhostClickSessions,
            d.dreamhostClickEvents,
            d.whatsappClickSessions,
            d.whatsappClickEvents,
            d.verifiedPurchasesAttributed,
            d.proActivationsAttributed
          ])
        );
        return;
      }

      downloadCsvFile(
        `inteligencia-comercial-embudo-${stamp}.csv`,
        ['Métrica', 'Sesiones únicas / Valor', 'Eventos totales / Nota'],
        [
          ['Sesiones registradas', f.summary.sessions, `Vistas: ${f.summary.actions.pageViews.totalEvents}`],
          ['Visitantes únicos identificables', f.summary.uniqueIdentifiableVisitors, `Sin visitorId: ${f.summary.sessionsWithoutVisitorId}`],
          ['Usuarios autenticados', f.summary.authenticatedUsers, `Sesiones auth: ${f.summary.authenticatedSessions}`],
          ['Sesiones anónimas', f.summary.anonymousSessions, `Stitched: ${f.summary.stitchedSessions}`],
          ['Inicio de vídeo', f.summary.actions.videoStarts.uniqueSessions, f.summary.actions.videoStarts.totalEvents],
          ['Vídeo 25%', f.summary.actions.videoProgress25.uniqueSessions, f.summary.actions.videoProgress25.totalEvents],
          ['Vídeo 50%', f.summary.actions.videoProgress50.uniqueSessions, f.summary.actions.videoProgress50.totalEvents],
          ['Vídeo 75%', f.summary.actions.videoProgress75.uniqueSessions, f.summary.actions.videoProgress75.totalEvents],
          ['Vídeo completado', f.summary.actions.videoCompletes.uniqueSessions, f.summary.actions.videoCompletes.totalEvents],
          ['Botones comerciales (CTA)', f.summary.actions.ctaClicks.uniqueSessions, f.summary.actions.ctaClicks.totalEvents],
          ['Clics DreamHost', f.summary.actions.dreamhostOutboundClicks.uniqueSessions, f.summary.actions.dreamhostOutboundClicks.totalEvents],
          ['Clics WhatsApp', f.summary.actions.whatsappClicks.uniqueSessions, f.summary.actions.whatsappClicks.totalEvents],
          ['Aperturas FAQ', f.summary.actions.faqOpens.uniqueSessions, f.summary.actions.faqOpens.totalEvents],
          ['Compras verificadas atribuidas', f.summary.conversions.verifiedPurchases.directAttributed.total, `Total período: ${f.summary.conversions.verifiedPurchases.total}`],
          ['Activaciones PRO atribuidas', f.summary.conversions.proActivations.directAttributed.total, `Total período: ${f.summary.conversions.proActivations.total}`],
          ['Tasa Sesión -> Compra (%)', f.conversionRates.sessionToVerifiedPurchasePct ?? 'N/D', f.conversionRates.basis],
          ['Tasa Clic DreamHost -> Compra (%)', f.conversionRates.dreamhostClickSessionToVerifiedPurchasePct ?? 'N/D', f.conversionRates.basis],
          ['Tasa Compra -> PRO (%)', f.conversionRates.verifiedPurchaseToProActivationPct ?? 'N/D', f.conversionRates.basis]
        ]
      );
      return;
    }

    if ((activeTab === 'videos' || activeTab === 'sections' || activeTab === 'buttons_whatsapp' || activeTab === 'faq') && engagementState.data) {
      const e = engagementState.data;
      if (activeTab === 'videos') {
        downloadCsvFile(
          `inteligencia-comercial-videos-${stamp}.csv`,
          [
            'Reproductor',
            'Sesiones inicio',
            'Eventos inicio',
            'Tasa inicio (%)',
            '25% sesiones',
            '50% sesiones',
            '75% sesiones',
            'Completado sesiones',
            'Retención completado (%)',
            'Promedio efectivo (s)',
            'Mediana efectiva (s)',
            'Máximo (s)',
            '% medio visto'
          ],
          e.videos.map((v) => [
            v.label,
            v.startSessions,
            v.startEvents,
            v.startRatePct ?? 'N/D',
            v.retention.pct25.sessions,
            v.retention.pct50.sessions,
            v.retention.pct75.sessions,
            v.retention.complete.sessions,
            v.retention.complete.retentionFromStartPct ?? 'N/D',
            v.effectiveWatchTime.avgSec ?? 'N/D',
            v.effectiveWatchTime.medianSec ?? 'N/D',
            v.effectiveWatchTime.maxSec ?? 'N/D',
            v.effectiveWatchTime.avgWatchedRatioPct ?? 'N/D'
          ])
        );
        return;
      }
      if (activeTab === 'sections') {
        downloadCsvFile(
          `inteligencia-comercial-secciones-${stamp}.csv`,
          ['Orden', 'Sección', 'Clave', 'Sesiones únicas', 'Alcance (%)', 'Visualizaciones totales', 'Tiempo medio entrada (s)'],
          e.sections.map((s) => [
            s.sectionOrder,
            s.label,
            s.sectionKey,
            s.uniqueSessions,
            s.reachPct ?? 'N/D',
            s.totalEvents,
            s.avgTimeSinceEntrySec ?? 'N/D'
          ])
        );
        return;
      }
      if (activeTab === 'faq') {
        downloadCsvFile(
          `inteligencia-comercial-faq-${stamp}.csv`,
          ['FAQ ID', 'Posición', 'Pregunta', 'Sesiones únicas', '% sesiones', 'Aperturas totales'],
          e.faqs.byFaq.map((f) => [
            f.faqId,
            f.faqIndex ?? '',
            resolveFaqQuestion(f.faqId),
            f.uniqueSessions,
            f.sessionRatePct ?? 'N/D',
            f.totalEvents
          ])
        );
        return;
      }
      downloadCsvFile(
        `inteligencia-comercial-botones-whatsapp-${stamp}.csv`,
        ['Categoría', 'Botón', 'Ubicación', 'Tipo / Intención', 'Sesiones únicas', '% sesiones', 'Eventos totales'],
        [
          ...e.dreamhostOutboundClicks.byPlacement.map((b) => [
            'DreamHost Outbound',
            b.elementKey,
            b.placement,
            `Personalizados: ${b.personalizedEvents} / Genéricos: ${b.genericEvents}`,
            b.uniqueSessions,
            b.sessionRatePct ?? 'N/D',
            b.totalEvents
          ]),
          ...e.ctaClicks.byButton.map((b) => [
            'CTA Interno',
            b.elementKey,
            b.placement,
            b.ctaType,
            b.uniqueSessions,
            b.sessionRatePct ?? 'N/D',
            b.totalEvents
          ]),
          ...e.whatsappClicks.byPlacementAndIntent.map((w) => [
            'WhatsApp',
            w.elementKey,
            w.placement,
            w.intent,
            w.uniqueSessions,
            w.sessionRatePct ?? 'N/D',
            w.totalEvents
          ])
        ]
      );
      return;
    }

    if (attributionState.data) {
      const a = attributionState.data;
      if (activeTab === 'purchases_commissions') {
        downloadCsvFile(
          `inteligencia-comercial-comisiones-${stamp}.csv`,
          ['Nivel atribución', 'Moneda', 'Compras verif.', 'Estimadas', 'Pendientes', 'Aprobadas', 'Pagadas', 'Aprobadas+Pagadas', 'Canceladas'],
          (['directAttributed', 'inferred', 'ambiguous', 'unattributedOrUnknown'] as const).flatMap((tier) =>
            a.attributionSummary.commissionsByAttributionTier[tier].map((row) => [
              tier,
              row.currency,
              row.verifiedPurchasesCount,
              row.estimated.amount,
              row.pending.amount,
              row.approved.amount,
              row.paid.amount,
              row.approvedOrPaidTotalAmount,
              row.cancelled.count
            ])
          )
        );
        return;
      }

      downloadCsvFile(
        `inteligencia-comercial-atribucion-${stamp}.csv`,
        ['Canal de visita', 'Sesiones', 'Visitantes', 'Inicios vídeo', 'Clics DreamHost', 'Compras atribuidas', 'Activaciones PRO', 'Ses -> Compra (%)'],
        a.breakdowns.byLandingChannel.map((row) => [
          row.label,
          row.sessions,
          row.uniqueVisitors,
          row.videoStartSessions,
          row.dreamhostOutboundClickSessions,
          row.conversions.directAttributed.verifiedPurchases,
          row.conversions.directAttributed.proActivations,
          row.conversionRates.sessionToVerifiedPurchasePct ?? 'N/D'
        ])
      );
    }
  };

  const currentRangeLabel =
    filters.from && filters.to ? `${filters.from} a ${filters.to} (UTC)` : 'Histórico completo (UTC)';
  const previousRangeLabel = previousRange ? `${previousRange.from} a ${previousRange.to} (UTC)` : null;

  const isAnyLoading =
    funnelState.status === 'loading' ||
    engagementState.status === 'loading' ||
    attributionState.status === 'loading';

  const latestGeneratedAt =
    funnelState.data?.meta.generatedAt ||
    engagementState.data?.meta.generatedAt ||
    attributionState.data?.meta.generatedAt ||
    null;

  const renderTabContent = () => {
    if (activeTab === 'overview') {
      if (funnelState.status === 'error') {
        return (
          <ErrorTabBanner
            message={funnelState.error || 'Error de consulta'}
            code={funnelState.errorCode}
            onRetry={handleManualRefresh}
          />
        );
      }
      if (!funnelState.data || funnelState.filterKey !== filterKey) {
        return <LoadingTabSkeleton label="Cargando resumen ejecutivo..." />;
      }
      return (
        <OverviewTab
          funnel={funnelState.data}
          previousFunnel={prevFunnelState.data}
          engagement={engagementState.filterKey === filterKey ? engagementState.data : null}
          compareEnabled={compareEnabled}
          previousRangeLabel={previousRangeLabel}
        />
      );
    }

    if (activeTab === 'funnel') {
      if (funnelState.status === 'error') {
        return <ErrorTabBanner message={funnelState.error || 'Error'} code={funnelState.errorCode} onRetry={handleManualRefresh} />;
      }
      if (!funnelState.data || funnelState.filterKey !== filterKey) {
        return <LoadingTabSkeleton label="Cargando embudo de conversión..." />;
      }
      return <FunnelTab funnel={funnelState.data} />;
    }

    if (activeTab === 'evolution') {
      if (funnelState.status === 'error') {
        return <ErrorTabBanner message={funnelState.error || 'Error'} code={funnelState.errorCode} onRetry={handleManualRefresh} />;
      }
      if (!funnelState.data || funnelState.filterKey !== filterKey) {
        return <LoadingTabSkeleton label="Cargando evolución diaria..." />;
      }
      return (
        <EvolutionTab
          funnel={funnelState.data}
          previousFunnel={prevFunnelState.data}
          compareEnabled={compareEnabled}
          currentRangeLabel={currentRangeLabel}
          previousRangeLabel={previousRangeLabel}
        />
      );
    }

    if (activeTab === 'videos' || activeTab === 'sections' || activeTab === 'buttons_whatsapp' || activeTab === 'faq') {
      if (engagementState.status === 'error') {
        return (
          <ErrorTabBanner
            message={engagementState.error || 'Error consultando engagement'}
            code={engagementState.errorCode}
            onRetry={handleManualRefresh}
          />
        );
      }
      if (!engagementState.data || engagementState.filterKey !== filterKey) {
        return <LoadingTabSkeleton label="Cargando métricas de comportamiento y engagement..." />;
      }
      if (activeTab === 'videos') return <VideosTab engagement={engagementState.data} />;
      if (activeTab === 'sections') return <SectionsTab engagement={engagementState.data} />;
      if (activeTab === 'buttons_whatsapp') return <ButtonsAndWhatsappTab engagement={engagementState.data} />;
      return <FaqTab engagement={engagementState.data} />;
    }

    if (activeTab === 'attribution' || activeTab === 'purchases_commissions') {
      if (attributionState.status === 'error') {
        return (
          <ErrorTabBanner
            message={attributionState.error || 'Error consultando atribución'}
            code={attributionState.errorCode}
            onRetry={handleManualRefresh}
          />
        );
      }
      if (!attributionState.data || attributionState.filterKey !== filterKey) {
        return <LoadingTabSkeleton label="Cargando atribución, compras y comisiones..." />;
      }
      if (activeTab === 'attribution') return <AttributionTab attribution={attributionState.data} />;
      return <PurchasesAndCommissionsTab attribution={attributionState.data} />;
    }

    return (
      <DataQualityTab
        funnel={funnelState.filterKey === filterKey ? funnelState.data : null}
        engagement={engagementState.filterKey === filterKey ? engagementState.data : null}
        attribution={attributionState.filterKey === filterKey ? attributionState.data : null}
        endpointStatus={{
          funnel: funnelState.filterKey === filterKey ? funnelState.status : 'idle',
          engagement: engagementState.filterKey === filterKey ? engagementState.status : 'idle',
          attribution: attributionState.filterKey === filterKey ? attributionState.status : 'idle'
        }}
      />
    );
  };

  return (
    <div className="min-h-screen bg-[#0B0C10] text-zinc-100 p-4 md:p-6 lg:p-8 print:bg-white print:text-black">
      <div className="max-w-[1440px] mx-auto space-y-6">
        {/* Cabecera */}
        <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#FF7847] uppercase tracking-wider mb-1">
              <BarChart3 className="w-4 h-4" />
              Centro de Inteligencia Comercial
            </div>
            <h1 className="text-2xl md:text-3xl font-bold text-white tracking-tight">
              Rendimiento de Hosting y Plan PRO
            </h1>
            <p className="text-xs text-zinc-400 mt-1">
              Analítica comercial unificada de <span className="font-mono text-zinc-300">/hosting</span> y{' '}
              <span className="font-mono text-zinc-300">/oferta</span> · Rango: {currentRangeLabel} · Base:{' '}
              <span className="text-zinc-200 font-medium">{DATE_BASIS_LABELS[filters.dateBasis]}</span>
              {latestGeneratedAt && ` · Actualizado: ${formatDateTimeUtc(latestGeneratedAt)}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isAnyLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161922] hover:bg-[#1E222E] border border-white/10 text-xs font-medium text-zinc-200 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isAnyLoading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161922] hover:bg-[#1E222E] border border-white/10 text-xs font-medium text-zinc-200 transition"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar CSV
            </button>
            <button
              type="button"
              onClick={triggerPrintReport}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#FF5A1F] hover:bg-[#E84D15] text-xs font-semibold text-white transition"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimir / PDF
            </button>
          </div>
        </header>

        {/* Barra de filtros globales */}
        <div className="rounded-xl bg-[#12141B] border border-white/10 p-4 space-y-3 print:hidden">
          <div className="flex flex-wrap items-center gap-3">
            {/* Preset temporal */}
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-zinc-400 shrink-0" />
              <select
                aria-label="Período"
                value={filters.preset}
                onChange={(e) => handlePresetChange(e.target.value as HostingDatePreset)}
                className="bg-black/50 border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
              >
                {DATE_PRESET_ORDER.map((preset) => (
                  <option key={preset} value={preset}>
                    {DATE_PRESET_LABELS[preset]}
                  </option>
                ))}
              </select>
            </div>

            {filters.preset === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <input
                  type="date"
                  aria-label="Desde"
                  value={filters.from || ''}
                  onChange={(e) => setFilters((prev) => ({ ...prev, from: e.target.value || null }))}
                  className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
                />
                <span className="text-zinc-500">a</span>
                <input
                  type="date"
                  aria-label="Hasta"
                  value={filters.to || ''}
                  onChange={(e) => setFilters((prev) => ({ ...prev, to: e.target.value || null }))}
                  className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>
            )}

            {/* Base temporal */}
            <select
              aria-label="Base temporal"
              value={filters.dateBasis}
              onChange={(e) => setFilters((prev) => ({ ...prev, dateBasis: e.target.value as HostingDateBasis }))}
              className="bg-black/50 border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
            >
              {(['visit', 'purchase', 'verification', 'activation'] as HostingDateBasis[]).map((basis) => (
                <option key={basis} value={basis}>
                  Base: {DATE_BASIS_LABELS[basis]}
                </option>
              ))}
            </select>

            {/* Página */}
            <select
              aria-label="Página"
              value={filters.pagePath}
              onChange={(e) => setFilters((prev) => ({ ...prev, pagePath: e.target.value }))}
              className="bg-black/50 border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
            >
              <option value="">Todas las páginas (/hosting y /oferta)</option>
              <option value="/hosting">/hosting</option>
              <option value="/oferta">/oferta</option>
            </select>

            {/* Dispositivo */}
            <select
              aria-label="Dispositivo"
              value={filters.device}
              onChange={(e) => setFilters((prev) => ({ ...prev, device: e.target.value }))}
              className="bg-black/50 border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
            >
              <option value="">Todos los dispositivos</option>
              <option value="mobile">Móvil</option>
              <option value="desktop">Escritorio</option>
              <option value="tablet">Tablet</option>
              <option value="unknown">Desconocido</option>
            </select>

            {/* Toggle Comparativa */}
            <button
              type="button"
              disabled={!previousRange}
              onClick={() => setCompareEnabled((v) => !v)}
              title={previousRange ? `Comparar contra ${previousRange.from} a ${previousRange.to}` : 'Requiere un rango acotado'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition disabled:opacity-40 ${
                compareEnabled
                  ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                  : 'bg-black/40 border-white/15 text-zinc-300 hover:text-white'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5" />
              Comparar período anterior
            </button>

            <button
              type="button"
              onClick={() => setShowAdvancedFilters((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-zinc-300 hover:text-white transition"
            >
              <Filter className="w-3.5 h-3.5" />
              {showAdvancedFilters ? 'Ocultar filtros' : 'Más filtros'}
            </button>

            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white transition ml-auto"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restablecer
            </button>
          </div>

          {showAdvancedFilters && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-white/10">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Canal de visita</label>
                <select
                  value={filters.channel}
                  onChange={(e) => setFilters((prev) => ({ ...prev, channel: e.target.value }))}
                  className="w-full bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
                >
                  {CHANNEL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Origen de entrada</label>
                <select
                  value={filters.entrySource}
                  onChange={(e) => setFilters((prev) => ({ ...prev, entrySource: e.target.value }))}
                  className="w-full bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
                >
                  {ENTRY_SOURCE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Campaña (UTM o ID)</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={draftCampaign}
                    onChange={(e) => setDraftCampaign(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setFilters((prev) => ({ ...prev, campaign: draftCampaign }));
                    }}
                    placeholder="Ej. pro_offer_q2"
                    className="flex-1 bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#FF5A1F]"
                  />
                  <button
                    type="button"
                    onClick={() => setFilters((prev) => ({ ...prev, campaign: draftCampaign }))}
                    className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
                  >
                    Aplicar
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Versión de landing</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={draftLandingVersion}
                    onChange={(e) => setDraftLandingVersion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setFilters((prev) => ({ ...prev, landingVersion: draftLandingVersion }));
                    }}
                    placeholder="Ej. v2_pro_offer_video_right"
                    className="flex-1 bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#FF5A1F]"
                  />
                  <button
                    type="button"
                    onClick={() => setFilters((prev) => ({ ...prev, landingVersion: draftLandingVersion }))}
                    className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
                  >
                    Aplicar
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Navegación por pestañas */}
        <nav
          aria-label="Secciones de Inteligencia Comercial"
          className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-white/10 print:hidden"
        >
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-t-lg text-xs font-medium whitespace-nowrap border-b-2 transition ${
                  isActive
                    ? 'border-[#FF5A1F] text-white bg-white/[0.04]'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.02]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Contenido de la pestaña activa */}
        <main>{renderTabContent()}</main>

        {/* Pie informativo de solo lectura */}
        <footer className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500/80" />
            Consultas de solo lectura protegidas por rol administrador · Zona horaria UTC · Cero PII en reportes globales.
          </span>
          <span>Infraestructura comercial Fases 1–4</span>
        </footer>
      </div>
    </div>
  );
};
