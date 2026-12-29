export type HostingDateBasis = 'visit' | 'purchase' | 'verification' | 'activation';

export type HostingDatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7d'
  | 'last_14d'
  | 'last_30d'
  | 'last_90d'
  | 'current_month'
  | 'previous_month'
  | 'custom'
  | 'all_time';

export interface HostingCommercialFilters {
  preset: HostingDatePreset;
  from: string | null;
  to: string | null;
  dateBasis: HostingDateBasis;
  pagePath: string;
  device: string;
  channel: string;
  campaign: string;
  entrySource: string;
  landingVersion: string;
}

export interface HostingBiMeta {
  apiVersion: string;
  endpoint: string;
  readOnly: boolean;
  generatedAt: string;
  piiExcluded: boolean;
  truncated: boolean;
  tablesInitialized: boolean;
  conversionRateBasis?: string;
  filtersApplied: {
    from: string | null;
    to: string | null;
    dateBasis: HostingDateBasis;
    dateBasisDescription?: string;
    timezone: string;
    channel: string | null;
    campaign: string | null;
    device: string | null;
    landingVersion: string | null;
    pagePath: string | null;
    entrySource: string | null;
  };
}

export interface HostingBiDataLimitation {
  code: string;
  severity: 'important' | 'info' | string;
  message: string;
}

export interface HostingActionCount {
  uniqueSessions: number;
  totalEvents: number;
}

export interface ConversionTierSummary {
  total: number;
  uniqueUsers: number;
  directAttributed: {
    total: number;
    uniqueUsers: number;
    uniqueSessions: number;
    highConfidenceOutboundClick: number;
    mediumConfidencePriorVisit: number;
  };
  inferred: {
    total: number;
    uniqueUsers: number;
  };
  ambiguous: {
    total: number;
    uniqueUsers: number;
  };
  unattributedOrUnknown: {
    total: number;
    uniqueUsers: number;
  };
}

export interface HostingPeriodVolumeRatios {
  basis: string;
  isTrueConversionRate: boolean;
  note?: string;
  verifiedPurchasesToPeriodSessionsPct: number | null;
  verifiedPurchasesToPeriodDreamhostClickSessionsPct: number | null;
  proActivationsToPeriodSessionsPct: number | null;
  proActivationsToPeriodVerifiedPurchasesPct: number | null;
}

export interface CurrencyCommissionSummary {
  currency: string;
  verifiedPurchasesCount: number;
  estimated: { count: number; amount: number };
  pending: { count: number; amount: number };
  approved: { count: number; amount: number };
  paid: { count: number; amount: number };
  approvedOrPaidTotalAmount: number;
  cancelled: { count: number; estimatedAmountLost: number };
}

export interface HostingFunnelDailyPoint {
  date: string;
  sessions: number;
  uniqueVisitors: number;
  authenticatedUsers: number;
  videoStartSessions: number;
  videoCompleteSessions: number;
  dreamhostClickSessions: number;
  dreamhostClickEvents: number;
  whatsappClickSessions: number;
  whatsappClickEvents: number;
  verifiedPurchasesAttributed: number;
  proActivationsAttributed: number;
}

export interface HostingFunnelResponse {
  meta: HostingBiMeta;
  summary: {
    sessions: number;
    uniqueIdentifiableVisitors: number;
    sessionsWithoutVisitorId: number;
    authenticatedUsers: number;
    authenticatedSessions: number;
    anonymousSessions: number;
    stitchedSessions: number;
    actions: {
      pageViews: HostingActionCount;
      videoStarts: HostingActionCount;
      videoProgress25: HostingActionCount;
      videoProgress50: HostingActionCount;
      videoProgress75: HostingActionCount;
      videoCompletes: HostingActionCount;
      ctaClicks: HostingActionCount;
      whatsappClicks: HostingActionCount;
      faqOpens: HostingActionCount;
      dreamhostOutboundClicks: HostingActionCount;
    };
    conversions: {
      verifiedPurchases: ConversionTierSummary;
      proActivations: ConversionTierSummary;
    };
  };
  conversionRates: {
    basis: string;
    comparableVisitCohort: boolean;
    sessionToVideoStartPct: number | null;
    videoStartTo25Pct: number | null;
    videoStartTo50Pct: number | null;
    videoStartTo75Pct: number | null;
    videoStartToCompletePct: number | null;
    sessionToDreamhostClickPct: number | null;
    sessionToWhatsappClickPct: number | null;
    sessionToVerifiedPurchasePct: number | null;
    dreamhostClickSessionToVerifiedPurchasePct: number | null;
    sessionToProActivationPct: number | null;
    verifiedPurchaseToProActivationPct: number | null;
  };
  periodVolumeRatios: HostingPeriodVolumeRatios | null;
  commissionsByCurrency: CurrencyCommissionSummary[];
  nonDirectAttributedCommissionsByCurrency: CurrencyCommissionSummary[];
  dailySeries: HostingFunnelDailyPoint[];
  dataQuality: {
    excludedRevokedSessionsCount: number;
    missingVerificationTimestampCount: number;
    nonLinearFunnel: boolean;
    ratesNullWhenDenominatorZero: boolean;
  };
  dataLimitations: HostingBiDataLimitation[];
}

export interface HostingEngagementSectionItem {
  sectionKey: string;
  sectionOrder: number;
  label: string;
  uniqueSessions: number;
  reachPct: number | null;
  totalEvents: number;
  avgTimeSinceEntrySec: number | null;
}

export interface HostingVideoMilestoneMetric {
  sessions: number;
  retentionFromStartPct: number | null;
  sessionRatePct: number | null;
}

export interface HostingEngagementVideoItem {
  placement: string;
  label: string;
  videoIds: string[];
  startSessions: number;
  startEvents: number;
  startRatePct: number | null;
  retention: {
    pct25: HostingVideoMilestoneMetric;
    pct50: HostingVideoMilestoneMetric;
    pct75: HostingVideoMilestoneMetric;
    complete: HostingVideoMilestoneMetric;
  };
  effectiveWatchTime: {
    measuredSessions: number;
    avgSec: number | null;
    medianSec: number | null;
    maxSec: number | null;
    totalSec: number;
    avgDurationSec: number | null;
    avgWatchedRatioPct: number | null;
  };
}

export interface HostingEngagementResponse {
  meta: HostingBiMeta;
  overview: {
    sessions: number;
    avgMaxSectionDepth: number | null;
    sessionsWithAnyInteraction: number;
    interactionRatePct: number | null;
  };
  sections: HostingEngagementSectionItem[];
  videos: HostingEngagementVideoItem[];
  ctaClicks: {
    totals: { uniqueSessions: number; totalEvents: number; sessionRatePct: number | null };
    byButton: Array<{
      elementKey: string;
      placement: string;
      ctaType: string;
      linkMode: string;
      uniqueSessions: number;
      totalEvents: number;
      sessionRatePct: number | null;
    }>;
    byPlacement: Array<{
      placement: string;
      uniqueSessions: number;
      totalEvents: number;
      sessionRatePct: number | null;
    }>;
  };
  dreamhostOutboundClicks: {
    totals: {
      uniqueSessions: number;
      totalEvents: number;
      sessionRatePct: number | null;
      personalizedEvents: number;
      genericEvents: number;
    };
    byPlacement: Array<{
      elementKey: string;
      placement: string;
      uniqueSessions: number;
      totalEvents: number;
      sessionRatePct: number | null;
      personalizedEvents: number;
      genericEvents: number;
    }>;
  };
  whatsappClicks: {
    totals: { uniqueSessions: number; totalEvents: number; sessionRatePct: number | null };
    byPlacementAndIntent: Array<{
      elementKey: string;
      placement: string;
      intent: string;
      uniqueSessions: number;
      totalEvents: number;
      sessionRatePct: number | null;
    }>;
    byIntent: Array<{
      intent: string;
      uniqueSessions: number;
      totalEvents: number;
      sessionRatePct: number | null;
    }>;
  };
  faqs: {
    totals: { uniqueSessions: number; totalEvents: number; sessionRatePct: number | null };
    byFaq: Array<{
      faqId: string;
      faqIndex: number | null;
      uniqueSessions: number;
      totalEvents: number;
      sessionRatePct: number | null;
    }>;
  };
  dataQuality: {
    excludedRevokedSessionsCount: number;
    ratesNullWhenDenominatorZero: boolean;
  };
  dataLimitations: HostingBiDataLimitation[];
}

export interface AttributionSegmentItem {
  key: string;
  label: string;
  isPaid?: boolean;
  landingChannel?: string;
  campaign?: string | null;
  campaignId?: string | null;
  originType?: string;
  sessions: number;
  uniqueVisitors: number;
  videoStartSessions: number;
  videoCompleteSessions: number;
  whatsappClickSessions: number;
  dreamhostOutboundClickSessions: number;
  dreamhostOutboundClickEvents: number;
  conversions: {
    directAttributed: { verifiedPurchases: number; proActivations: number };
    inferred: { verifiedPurchases: number; proActivations: number };
    ambiguous: { verifiedPurchases: number; proActivations: number };
    unattributedOrUnknown: { verifiedPurchases: number; proActivations: number };
  };
  conversionRates: {
    basis: string;
    comparableVisitCohort: boolean;
    sessionToVideoStartPct: number | null;
    sessionToDreamhostClickPct: number | null;
    sessionToVerifiedPurchasePct: number | null;
    dreamhostClickSessionToVerifiedPurchasePct: number | null;
    dreamhostClickToVerifiedPurchasePct: number | null;
    sessionToProActivationPct: number | null;
    verifiedPurchaseToProActivationPct: number | null;
  };
  periodVolumeRatios: HostingPeriodVolumeRatios | null;
}

export type AttributionBreakdownKey =
  | 'byAcquisitionChannel'
  | 'byLandingChannel'
  | 'byCampaign'
  | 'byDevice'
  | 'byOriginType'
  | 'byEntrySource'
  | 'byAuthGroup'
  | 'byAuthState'
  | 'byLandingVersion';

export interface HostingAttributionResponse {
  meta: HostingBiMeta;
  attributionSummary: {
    sessions: number;
    dreamhostOutboundClickSessions: number;
    verifiedPurchases: ConversionTierSummary;
    proActivations: ConversionTierSummary;
    conversionRates: {
      basis: string;
      comparableVisitCohort: boolean;
      sessionToVerifiedPurchasePct: number | null;
      dreamhostClickSessionToVerifiedPurchasePct: number | null;
      dreamhostClickToVerifiedPurchasePct: number | null;
      sessionToProActivationPct: number | null;
      verifiedPurchaseToProActivationPct: number | null;
    };
    periodVolumeRatios: HostingPeriodVolumeRatios | null;
    commissionsByAttributionTier: {
      directAttributed: CurrencyCommissionSummary[];
      inferred: CurrencyCommissionSummary[];
      ambiguous: CurrencyCommissionSummary[];
      unattributedOrUnknown: CurrencyCommissionSummary[];
    };
  };
  breakdowns: Record<AttributionBreakdownKey, AttributionSegmentItem[]>;
  dataQuality: {
    excludedRevokedSessionsCount: number;
    missingVerificationTimestampCount: number;
    ratesNullWhenDenominatorZero: boolean;
  };
  dataLimitations: HostingBiDataLimitation[];
}

// --- INTELIGENCIA COMERCIAL INDIVIDUAL POR USUARIO ---

export interface UserCommercialIndicator {
  code: string;
  label: string;
  tone: 'neutral' | 'info' | 'positive' | 'warning' | 'accent';
  description: string;
}

export interface UserCommercialSessionItem {
  visitSessionId: string;
  firstEventAt: string | null;
  lastEventAt: string | null;
  pagePath: string;
  deviceType: string;
  deviceLabel: string;
  osFamily: string | null;
  browserFamily: string | null;
  viewportBucket: string | null;
  channelCode: string;
  channelLabel: string;
  campaign: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  consentMarketing: boolean;
  landingVersion: string;
  entrySource: string;
  entrySourceLabel: string;
  authState: string;
  authStateLabel: string;
  stitchedAt: string | null;
  metrics: {
    videoStarted: boolean;
    videoCompleted: boolean;
    maxVideoProgressPct: number;
    effectiveVideoWatchSec: number;
    maxSectionDepth: number;
    ctaClicksCount: number;
    whatsappClicksCount: number;
    faqOpensCount: number;
    outboundClicksCount: number;
    totalEvents: number;
  };
  detail: {
    sectionsViewed: string[];
    buttonsClicked: Array<{
      eventName: string;
      elementKey: string;
      placement: string | null;
      linkMode: string | null;
      intent: string | null;
      occurredAt: string | null;
    }>;
    faqsOpened: string[];
  };
}

export interface UserCommercialTimelineItem {
  id: string;
  eventName: string;
  eventSource: 'frontend' | 'backend';
  occurredAt: string | null;
  dateKey: string | null;
  pagePath: string | null;
  visitSessionId: string | null;
  elementKey: string | null;
  numericValue: number | null;
  details: Record<string, any>;
}

export interface AdminUserCommercialIntelligenceResponse {
  meta: {
    userId: number;
    generatedAt: string;
    readOnly: boolean;
    tablesInitialized: boolean;
    sessionsTruncated: boolean;
    eventsTruncated: boolean;
  };
  user: {
    id: number;
    name: string | null;
    email: string | null;
    createdAt: string | null;
  };
  summary: {
    hasRecordedActivity: boolean;
    totalSessions: number;
    pageViews: number;
    firstVisitAt: string | null;
    lastVisitAt: string | null;
    interactiveSessions: number;
    videoStarts: number;
    videoCompletions: number;
    maxEffectiveVideoProgressPct: number;
    ctaClicks: number;
    dreamhostClicks: number;
    whatsappClicks: number;
    faqOpens: number;
    verifiedPurchases: number;
    unverifiedPurchases: number;
    offerRelatedProActivations: number;
    proPlanStatus: {
      isProActive: boolean;
      status: string;
      label: string;
      planName: string;
      planSlug: string | null;
      activeSubscriptionId: number | null;
      startDate: string | null;
      renewalDate: string | null;
    };
    commissionsByCurrency: CurrencyCommissionSummary[];
  };
  descriptiveIndicators: UserCommercialIndicator[];
  sessions: {
    items: UserCommercialSessionItem[];
    pagination: { page: number; pageSize: number; total: number; totalPages: number };
    availableSessionIds: Array<{ visitSessionId: string; firstEventAt: string | null; pagePath: string }>;
  };
  videos: Array<{
    placement: string;
    label: string;
    videoIds: string[];
    playCount: number;
    sessionsWithActivity: number;
    firstPlayAt: string | null;
    lastPlayAt: string | null;
    milestonesReached: { pct25: boolean; pct50: boolean; pct75: boolean; complete: boolean };
    maxProgressPct: number;
    maxEffectiveWatchSec: number;
    totalEffectiveWatchSec: number;
    durationSec: number | null;
    completionsCount: number;
    completedSessionsCount: number;
  }>;
  sections: Array<{
    sectionKey: string;
    sectionOrder: number;
    label: string;
    isLegacy: boolean;
    viewed: boolean;
    totalViews: number;
    sessionsCount: number;
    firstSeenAt: string | null;
    lastSeenAt: string | null;
  }>;
  interactions: {
    buttons: Array<{
      elementKey: string;
      placement: string;
      ctaType: string;
      totalClicks: number;
      sessionsCount: number;
      firstClickAt: string | null;
      lastClickAt: string | null;
    }>;
    dreamhostClicks: Array<{
      elementKey: string;
      placement: string;
      linkMode: string;
      totalClicks: number;
      sessionsCount: number;
      firstClickAt: string | null;
      lastClickAt: string | null;
    }>;
    whatsappClicks: Array<{
      elementKey: string;
      placement: string;
      intent: string;
      totalClicks: number;
      sessionsCount: number;
      firstClickAt: string | null;
      lastClickAt: string | null;
    }>;
    faqs: Array<{
      faqId: string;
      faqIndex: number | null;
      totalOpens: number;
      sessionsCount: number;
      firstOpenAt: string | null;
      lastOpenAt: string | null;
    }>;
  };
  acquisition: {
    originalAcquisition: {
      channelCode: string;
      channelLabel: string;
      isPaid: boolean;
      consentStatus: string;
      utmSource: string | null;
      utmMedium: string | null;
      utmCampaign: string | null;
      referrerDomain: string | null;
      recordedAt: string | null;
    };
    sessionOriginBreakdown: {
      authenticatedEntrySessions: number;
      stitchedSessions: number;
    };
    landingChannels: Array<{ code: string; label: string; sessions: number }>;
    campaigns: Array<{ label: string; sessions: number }>;
    devices: Array<{ code: string; label: string; sessions: number }>;
    entrySources: Array<{ code: string; label: string; sessions: number }>;
    landingVersions: Array<{ version: string; sessions: number }>;
  };
  commerce: {
    operations: Array<{
      operationId: number;
      purchaseVerificationStatus: string;
      reportedPurchaseDate: string | null;
      purchaseVerifiedAt: string | null;
      commissionStatus: string;
      currency: string;
      estimatedCommission: number | null;
      actualCommission: number | null;
      approvedAt: string | null;
      paidAt: string | null;
      proActivationLinked: boolean;
      proSubscriptionId: number | null;
      proActivatedAt: string | null;
      visitSessionId: string | null;
      attributionTier: string;
      attributionConfidence: string;
      attributionSubType: string;
      attributionMatchMethod: string | null;
      linkageType: string | null;
      createdAt: string | null;
    }>;
    proActivations: Array<{
      eventUid: string;
      proSubscriptionId: number | null;
      dreamhostOperationId: number | null;
      proActivatedAt: string | null;
      visitSessionId: string | null;
      linkageType: string | null;
      attributionTier: string;
      attributionConfidence: string;
      attributionSubType: string;
      planSlug: string | null;
    }>;
    commissionsByCurrency: CurrencyCommissionSummary[];
    subscriptions: Array<{
      id: number;
      planSlug: string | null;
      planName: string;
      isPro: boolean;
      status: string;
      startDate: string | null;
      renewalDate: string | null;
    }>;
  };
  timeline: {
    items: UserCommercialTimelineItem[];
    pagination: { page: number; pageSize: number; total: number; totalPages: number };
    filtersApplied: {
      from: string | null;
      to: string | null;
      eventType: string | null;
      pagePath: string | null;
      sessionId: string | null;
    };
  };
  dataQuality: {
    excludedRevokedSessionsCount: number;
    tablesInitialized: boolean;
    sessionsTruncated: boolean;
    eventsTruncated: boolean;
    limitations: HostingBiDataLimitation[];
    noActivityNotice: string;
  };
}
