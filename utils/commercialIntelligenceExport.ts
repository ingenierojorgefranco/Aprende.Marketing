import { HOSTING_OFFER_FAQS } from '../config/hostingOfferContent';
import {
  ConversionTierSummary,
  HostingAttributionResponse,
  HostingDateBasis,
  HostingDatePreset,
  HostingFunnelResponse
} from '../types/commercialIntelligence';

const MS_PER_DAY = 86400000;

export const toUtcDateKey = (date: Date): string => date.toISOString().slice(0, 10);

export const resolveDateRangeFromPreset = (
  preset: HostingDatePreset,
  now: Date = new Date()
): { from: string | null; to: string | null } => {
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const todayStr = toUtcDateKey(todayUtc);

  switch (preset) {
    case 'today':
      return { from: todayStr, to: todayStr };
    case 'yesterday': {
      const y = new Date(todayUtc.getTime() - MS_PER_DAY);
      const yStr = toUtcDateKey(y);
      return { from: yStr, to: yStr };
    }
    case 'last_7d': {
      const start = new Date(todayUtc.getTime() - 6 * MS_PER_DAY);
      return { from: toUtcDateKey(start), to: todayStr };
    }
    case 'last_14d': {
      const start = new Date(todayUtc.getTime() - 13 * MS_PER_DAY);
      return { from: toUtcDateKey(start), to: todayStr };
    }
    case 'last_30d': {
      const start = new Date(todayUtc.getTime() - 29 * MS_PER_DAY);
      return { from: toUtcDateKey(start), to: todayStr };
    }
    case 'last_90d': {
      const start = new Date(todayUtc.getTime() - 89 * MS_PER_DAY);
      return { from: toUtcDateKey(start), to: todayStr };
    }
    case 'current_month': {
      const start = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 1));
      return { from: toUtcDateKey(start), to: todayStr };
    }
    case 'previous_month': {
      const start = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth() - 1, 1));
      const end = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 0));
      return { from: toUtcDateKey(start), to: toUtcDateKey(end) };
    }
    case 'all_time':
      return { from: null, to: null };
    case 'custom':
    default:
      return { from: toUtcDateKey(new Date(todayUtc.getTime() - 29 * MS_PER_DAY)), to: todayStr };
  }
};

/**
 * Calcula el período inmediatamente anterior de idéntica duración (en días inclusivos UTC).
 * Devuelve null si el rango actual no está acotado (`all_time` o inválido).
 */
export const computePreviousPeriodRange = (
  from: string | null,
  to: string | null
): { from: string; to: string; daysCount: number } | null => {
  if (!from || !to) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const startMs = Date.parse(`${from}T00:00:00.000Z`);
  const endMs = Date.parse(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;

  const daysCount = Math.floor((endMs - startMs) / MS_PER_DAY) + 1;
  const prevEndMs = startMs - MS_PER_DAY;
  const prevStartMs = prevEndMs - (daysCount - 1) * MS_PER_DAY;

  return {
    from: toUtcDateKey(new Date(prevStartMs)),
    to: toUtcDateKey(new Date(prevEndMs)),
    daysCount
  };
};

export interface NumericDeltaResult {
  absolute: number;
  relativePct: number | null;
}

export const computeNumericDelta = (
  current: number | null | undefined,
  previous: number | null | undefined
): NumericDeltaResult | null => {
  if (current === null || current === undefined || previous === null || previous === undefined) {
    return null;
  }
  const c = Number(current);
  const p = Number(previous);
  if (!Number.isFinite(c) || !Number.isFinite(p)) return null;

  const absolute = Math.round((c - p) * 100) / 100;
  const relativePct = p > 0 ? Math.round(((c - p) / p) * 10000) / 100 : null;
  return { absolute, relativePct };
};

/**
 * Diferencia en puntos porcentuales (pp) entre dos tasas. Devuelve null si alguna es null.
 */
export const computeRateDiffPp = (
  currentPct: number | null | undefined,
  previousPct: number | null | undefined
): number | null => {
  if (currentPct === null || currentPct === undefined || previousPct === null || previousPct === undefined) {
    return null;
  }
  const c = Number(currentPct);
  const p = Number(previousPct);
  if (!Number.isFinite(c) || !Number.isFinite(p)) return null;
  return Math.round((c - p) * 100) / 100;
};

export interface ResolvedConversionTierTotals {
  directTotal: number;
  inferredTotal: number;
  ambiguousTotal: number;
  unattributedTotal: number;
  nonDirectTotal: number;
  allTiersTotal: number;
  directUniqueUsers: number;
  directUniqueSessions: number;
  highConfidenceOutboundClick: number;
  mediumConfidencePriorVisit: number;
  inferredUniqueUsers: number;
  ambiguousUniqueUsers: number;
  unattributedUniqueUsers: number;
}

const toFiniteCountOrNull = (val: unknown): number | null => {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/**
 * Calcula los totales comerciales globales a partir de la estructura real de `summarizeConversionTiers`
 * (`directAttributed`, `inferred`, `ambiguous`, `unattributedOrUnknown`).
 *
 * Reglas:
 * - Suma únicamente los conteos de operaciones de los 4 niveles mutuamente excluyentes para obtener `allTiersTotal`.
 * - Nunca suma `uniqueUsers` ni `uniqueSessions` entre niveles distintos (evita doble conteo de usuarios).
 * - Devuelve `null` únicamente cuando no existe resumen válido (preserva el valor `0` sin convertirlo en "No disponible").
 */
export const summarizeConversionTierTotals = (
  summary: ConversionTierSummary | null | undefined
): ResolvedConversionTierTotals | null => {
  if (!summary || typeof summary !== 'object') return null;

  const directTotal = toFiniteCountOrNull(summary.directAttributed?.total);
  const inferredTotal = toFiniteCountOrNull(summary.inferred?.total);
  const ambiguousTotal = toFiniteCountOrNull(summary.ambiguous?.total);
  const unattributedTotal = toFiniteCountOrNull(summary.unattributedOrUnknown?.total);

  if (
    directTotal === null ||
    inferredTotal === null ||
    ambiguousTotal === null ||
    unattributedTotal === null
  ) {
    return null;
  }

  const nonDirectTotal = inferredTotal + ambiguousTotal + unattributedTotal;

  return {
    directTotal,
    inferredTotal,
    ambiguousTotal,
    unattributedTotal,
    nonDirectTotal,
    allTiersTotal: directTotal + nonDirectTotal,
    directUniqueUsers: toFiniteCountOrNull(summary.directAttributed?.uniqueUsers) ?? 0,
    directUniqueSessions: toFiniteCountOrNull(summary.directAttributed?.uniqueSessions) ?? 0,
    highConfidenceOutboundClick: toFiniteCountOrNull(summary.directAttributed?.highConfidenceOutboundClick) ?? 0,
    mediumConfidencePriorVisit: toFiniteCountOrNull(summary.directAttributed?.mediumConfidencePriorVisit) ?? 0,
    inferredUniqueUsers: toFiniteCountOrNull(summary.inferred?.uniqueUsers) ?? 0,
    ambiguousUniqueUsers: toFiniteCountOrNull(summary.ambiguous?.uniqueUsers) ?? 0,
    unattributedUniqueUsers: toFiniteCountOrNull(summary.unattributedOrUnknown?.uniqueUsers) ?? 0
  };
};

// --- FORMATTERS ---

export const formatInt = (val: number | null | undefined): string => {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return 'No disponible';
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 }).format(Number(val));
};

export const formatPct = (val: number | null | undefined): string => {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return 'N/D';
  return `${Number(val).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
};

export const formatMoney = (amount: number | null | undefined, currency = 'USD'): string => {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return 'N/D';
  return `${Number(amount).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
};

export const formatDurationSec = (sec: number | null | undefined): string => {
  if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return 'N/D';
  const total = Math.round(Number(sec));
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
};

export const formatDateTimeUtc = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC'
  }) + ' UTC';
};

export const formatDateOnly = (val: string | null | undefined): string => {
  if (!val) return '—';
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(val) ? `${val}T00:00:00.000Z` : val;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  });
};

// --- CATALOG LABELS & FAQ MAPPING ---

export const DATE_PRESET_LABELS: Record<HostingDatePreset, string> = {
  today: 'Hoy',
  yesterday: 'Ayer',
  last_7d: 'Últimos 7 días',
  last_14d: 'Últimos 14 días',
  last_30d: 'Últimos 30 días',
  last_90d: 'Últimos 90 días',
  current_month: 'Mes actual',
  previous_month: 'Mes anterior',
  custom: 'Rango personalizado',
  all_time: 'Histórico completo'
};

export const DATE_BASIS_LABELS: Record<HostingDateBasis, string> = {
  visit: 'Fecha de visita (cohorte)',
  purchase: 'Fecha original de compra',
  verification: 'Fecha de verificación',
  activation: 'Fecha de activación PRO'
};

export const FAQ_TEXT_MAP: Record<string, { index: number; question: string }> = HOSTING_OFFER_FAQS.reduce(
  (acc, item, idx) => {
    acc[item.id] = { index: idx + 1, question: item.question };
    return acc;
  },
  {} as Record<string, { index: number; question: string }>
);

export const resolveFaqQuestion = (faqId: string): string => {
  return FAQ_TEXT_MAP[faqId]?.question || `Pregunta registrada (${faqId})`;
};

export const EVENT_NAME_LABELS: Record<string, string> = {
  hosting_page_view: 'Vista de página',
  hosting_video_start: 'Inicio de vídeo',
  hosting_video_progress: 'Progreso de vídeo',
  hosting_video_complete: 'Vídeo completado',
  hosting_section_view: 'Sección visualizada',
  hosting_cta_click: 'Clic en botón comercial (CTA)',
  hosting_whatsapp_click: 'Clic hacia WhatsApp',
  hosting_faq_open: 'Apertura de pregunta frecuente',
  hosting_outbound_click: 'Clic hacia DreamHost',
  dreamhost_purchase_confirmed: 'Compra verificada DreamHost',
  hosting_pro_activated: 'Activación Plan PRO'
};

export const ATTRIBUTION_TIER_LABELS: Record<string, string> = {
  direct_attributed: 'Atribuida directamente',
  inferred: 'Inferida',
  ambiguous: 'Ambigua (mismo día sin hora)',
  unattributed_or_unknown: 'No atribuida / desconocida'
};

export const WHATSAPP_INTENT_LABELS: Record<string, string> = {
  doubts: 'Dudas previas a la compra',
  activation: 'Activación de Plan PRO / soporte post-compra'
};

export const COMMISSION_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendiente',
  approved: 'Aprobada (sin cobrar)',
  paid: 'Pagada',
  cancelled: 'Cancelada'
};

// --- SAFE CSV EXPORT (WITH SPREADSHEET FORMULA NEUTRALIZATION) ---

const FORMULA_TRIGGER_REGEX = /^[\t\r]*[=+\-@]/;

export const sanitizeCsvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && !Number.isFinite(value)) return 'N/D';
  let str = String(value);
  if (FORMULA_TRIGGER_REGEX.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

export const buildCsvString = (headers: string[], rows: Array<Array<unknown>>): string => {
  const headerLine = headers.map(sanitizeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(sanitizeCsvCell).join(','));
  return '\uFEFF' + [headerLine, ...dataLines].join('\r\n');
};

export interface CsvTablePayload {
  headers: string[];
  rows: Array<Array<unknown>>;
}

const formatCsvCount = (val: number | null | undefined): number | string =>
  val === null || val === undefined || !Number.isFinite(Number(val)) ? 'N/D' : Number(val);

export const buildFunnelSummaryCsvTable = (funnel: HostingFunnelResponse): CsvTablePayload => {
  const vp = summarizeConversionTierTotals(funnel.summary.conversions.verifiedPurchases);
  const pa = summarizeConversionTierTotals(funnel.summary.conversions.proActivations);

  return {
    headers: ['Métrica', 'Sesiones únicas / Valor', 'Eventos totales / Nota'],
    rows: [
      ['Sesiones registradas', funnel.summary.sessions, `Vistas: ${funnel.summary.actions.pageViews.totalEvents}`],
      [
        'Visitantes únicos identificables',
        funnel.summary.uniqueIdentifiableVisitors,
        `Sin visitorId: ${funnel.summary.sessionsWithoutVisitorId}`
      ],
      [
        'Usuarios autenticados',
        funnel.summary.authenticatedUsers,
        `Sesiones auth: ${funnel.summary.authenticatedSessions}`
      ],
      ['Sesiones anónimas', funnel.summary.anonymousSessions, `Stitched: ${funnel.summary.stitchedSessions}`],
      [
        'Inicio de vídeo',
        funnel.summary.actions.videoStarts.uniqueSessions,
        funnel.summary.actions.videoStarts.totalEvents
      ],
      [
        'Vídeo 25%',
        funnel.summary.actions.videoProgress25.uniqueSessions,
        funnel.summary.actions.videoProgress25.totalEvents
      ],
      [
        'Vídeo 50%',
        funnel.summary.actions.videoProgress50.uniqueSessions,
        funnel.summary.actions.videoProgress50.totalEvents
      ],
      [
        'Vídeo 75%',
        funnel.summary.actions.videoProgress75.uniqueSessions,
        funnel.summary.actions.videoProgress75.totalEvents
      ],
      [
        'Vídeo completado',
        funnel.summary.actions.videoCompletes.uniqueSessions,
        funnel.summary.actions.videoCompletes.totalEvents
      ],
      [
        'Botones comerciales (CTA)',
        funnel.summary.actions.ctaClicks.uniqueSessions,
        funnel.summary.actions.ctaClicks.totalEvents
      ],
      [
        'Clics DreamHost',
        funnel.summary.actions.dreamhostOutboundClicks.uniqueSessions,
        funnel.summary.actions.dreamhostOutboundClicks.totalEvents
      ],
      [
        'Clics WhatsApp',
        funnel.summary.actions.whatsappClicks.uniqueSessions,
        funnel.summary.actions.whatsappClicks.totalEvents
      ],
      [
        'Aperturas FAQ',
        funnel.summary.actions.faqOpens.uniqueSessions,
        funnel.summary.actions.faqOpens.totalEvents
      ],
      [
        'Compras verificadas atribuidas directamente',
        formatCsvCount(vp?.directTotal),
        `Total comercial (todos los niveles): ${formatCsvCount(vp?.allTiersTotal)} | Usuarios únicos directos: ${formatCsvCount(vp?.directUniqueUsers)}`
      ],
      [
        'Compras verificadas (total comercial todos los niveles)',
        formatCsvCount(vp?.allTiersTotal),
        `Directas: ${formatCsvCount(vp?.directTotal)} | Inferidas: ${formatCsvCount(vp?.inferredTotal)} | Ambiguas: ${formatCsvCount(vp?.ambiguousTotal)} | No atribuidas: ${formatCsvCount(vp?.unattributedTotal)}`
      ],
      [
        'Activaciones PRO atribuidas directamente',
        formatCsvCount(pa?.directTotal),
        `Total comercial (todos los niveles): ${formatCsvCount(pa?.allTiersTotal)} | Usuarios únicos directos: ${formatCsvCount(pa?.directUniqueUsers)}`
      ],
      [
        'Activaciones PRO (total comercial todos los niveles)',
        formatCsvCount(pa?.allTiersTotal),
        `Directas: ${formatCsvCount(pa?.directTotal)} | Inferidas: ${formatCsvCount(pa?.inferredTotal)} | Ambiguas: ${formatCsvCount(pa?.ambiguousTotal)} | No atribuidas: ${formatCsvCount(pa?.unattributedTotal)}`
      ],
      [
        'Tasa Sesión -> Compra (%)',
        funnel.conversionRates.sessionToVerifiedPurchasePct ?? 'N/D',
        funnel.conversionRates.basis
      ],
      [
        'Tasa Clic DreamHost -> Compra (%)',
        funnel.conversionRates.dreamhostClickSessionToVerifiedPurchasePct ?? 'N/D',
        funnel.conversionRates.basis
      ],
      [
        'Tasa Sesión -> Activación PRO (%)',
        funnel.conversionRates.sessionToProActivationPct ?? 'N/D',
        funnel.conversionRates.basis
      ],
      [
        'Tasa Compra -> PRO (%)',
        funnel.conversionRates.verifiedPurchaseToProActivationPct ?? 'N/D',
        funnel.conversionRates.basis
      ]
    ]
  };
};

export const buildAttributionBreakdownCsvTable = (attribution: HostingAttributionResponse): CsvTablePayload => ({
  headers: [
    'Canal de visita',
    'Sesiones',
    'Visitantes',
    'Inicios vídeo',
    'Clics DreamHost',
    'Compras atribuidas directamente',
    'Compras total comercial (todos los niveles)',
    'Activaciones PRO atribuidas directamente',
    'Activaciones PRO total comercial (todos los niveles)',
    'Ses -> Compra (%)'
  ],
  rows: attribution.breakdowns.byLandingChannel.map((row) => {
    const purchasesAllTiers =
      row.conversions.directAttributed.verifiedPurchases +
      row.conversions.inferred.verifiedPurchases +
      row.conversions.ambiguous.verifiedPurchases +
      row.conversions.unattributedOrUnknown.verifiedPurchases;
    const proAllTiers =
      row.conversions.directAttributed.proActivations +
      row.conversions.inferred.proActivations +
      row.conversions.ambiguous.proActivations +
      row.conversions.unattributedOrUnknown.proActivations;

    return [
      row.label,
      row.sessions,
      row.uniqueVisitors,
      row.videoStartSessions,
      row.dreamhostOutboundClickSessions,
      row.conversions.directAttributed.verifiedPurchases,
      purchasesAllTiers,
      row.conversions.directAttributed.proActivations,
      proAllTiers,
      row.conversionRates.sessionToVerifiedPurchasePct ?? 'N/D'
    ];
  })
});

export const buildPurchasesAndCommissionsCsvTable = (attribution: HostingAttributionResponse): CsvTablePayload => {
  const vp = summarizeConversionTierTotals(attribution.attributionSummary.verifiedPurchases);
  const pa = summarizeConversionTierTotals(attribution.attributionSummary.proActivations);
  const tiers = attribution.attributionSummary.commissionsByAttributionTier;

  const summaryRows: Array<Array<unknown>> = [
    [
      'RESUMEN_CONVERSIONES',
      'Atribuida directamente',
      'ALL',
      formatCsvCount(vp?.directTotal),
      formatCsvCount(pa?.directTotal),
      '',
      '',
      '',
      '',
      '',
      `Usuarios únicos (solo este nivel) — Compras: ${formatCsvCount(vp?.directUniqueUsers)} | PRO: ${formatCsvCount(pa?.directUniqueUsers)}`
    ],
    [
      'RESUMEN_CONVERSIONES',
      'Inferida',
      'ALL',
      formatCsvCount(vp?.inferredTotal),
      formatCsvCount(pa?.inferredTotal),
      '',
      '',
      '',
      '',
      '',
      `Usuarios únicos (solo este nivel) — Compras: ${formatCsvCount(vp?.inferredUniqueUsers)} | PRO: ${formatCsvCount(pa?.inferredUniqueUsers)}`
    ],
    [
      'RESUMEN_CONVERSIONES',
      'Ambigua',
      'ALL',
      formatCsvCount(vp?.ambiguousTotal),
      formatCsvCount(pa?.ambiguousTotal),
      '',
      '',
      '',
      '',
      '',
      `Usuarios únicos (solo este nivel) — Compras: ${formatCsvCount(vp?.ambiguousUniqueUsers)} | PRO: ${formatCsvCount(pa?.ambiguousUniqueUsers)}`
    ],
    [
      'RESUMEN_CONVERSIONES',
      'No atribuida / desconocida',
      'ALL',
      formatCsvCount(vp?.unattributedTotal),
      formatCsvCount(pa?.unattributedTotal),
      '',
      '',
      '',
      '',
      '',
      `Usuarios únicos (solo este nivel) — Compras: ${formatCsvCount(vp?.unattributedUniqueUsers)} | PRO: ${formatCsvCount(pa?.unattributedUniqueUsers)}`
    ],
    [
      'RESUMEN_CONVERSIONES',
      'Total comercial (todos los niveles)',
      'ALL',
      formatCsvCount(vp?.allTiersTotal),
      formatCsvCount(pa?.allTiersTotal),
      '',
      '',
      '',
      '',
      '',
      'Suma exclusiva de operaciones de los 4 niveles mutuamente excluyentes (sin sumar usuarios únicos entre niveles)'
    ]
  ];

  const commissionRows: Array<Array<unknown>> = (
    ['directAttributed', 'inferred', 'ambiguous', 'unattributedOrUnknown'] as const
  ).flatMap((tier) =>
    (tiers[tier] || []).map((row) => [
      'COMISIONES',
      tier,
      row.currency,
      row.verifiedPurchasesCount,
      '',
      row.estimated.amount,
      row.pending.amount,
      row.approved.amount,
      row.paid.amount,
      row.approvedOrPaidTotalAmount,
      `Canceladas: ${row.cancelled.count} (${row.cancelled.estimatedAmountLost} ${row.currency})`
    ])
  );

  return {
    headers: [
      'Bloque',
      'Nivel atribución',
      'Moneda',
      'Compras verificadas',
      'Activaciones PRO',
      'Comisión estimada',
      'Comisión pendiente',
      'Comisión aprobada',
      'Comisión pagada',
      'Aprobadas+Pagadas',
      'Detalle / Canceladas'
    ],
    rows: [...summaryRows, ...commissionRows]
  };
};

export const downloadCsvFile = (filename: string, headers: string[], rows: Array<Array<unknown>>): void => {
  const safeName = filename.replace(/[^a-z0-9_.-]/gi, '_');
  const csvContent = buildCsvString(headers, rows);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName.endsWith('.csv') ? safeName : `${safeName}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const triggerPrintReport = (): void => {
  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print();
  }
};
