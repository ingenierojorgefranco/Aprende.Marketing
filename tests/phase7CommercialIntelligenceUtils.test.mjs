import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveDateRangeFromPreset,
  computePreviousPeriodRange,
  computeNumericDelta,
  computeRateDiffPp,
  summarizeConversionTierTotals,
  formatInt,
  sanitizeCsvCell,
  buildCsvString,
  buildFunnelSummaryCsvTable,
  buildAttributionBreakdownCsvTable,
  buildPurchasesAndCommissionsCsvTable,
  resolveFaqQuestion
} from '../utils/commercialIntelligenceExport.ts';

test('1. Date presets & previous period calculation respect exact UTC inclusive lengths and return null on all_time', () => {
  const fixedNow = new Date('2026-05-15T18:30:00.000Z');

  assert.deepEqual(resolveDateRangeFromPreset('today', fixedNow), { from: '2026-05-15', to: '2026-05-15' });
  assert.deepEqual(resolveDateRangeFromPreset('yesterday', fixedNow), { from: '2026-05-14', to: '2026-05-14' });
  assert.deepEqual(resolveDateRangeFromPreset('last_7d', fixedNow), { from: '2026-05-09', to: '2026-05-15' });
  assert.deepEqual(resolveDateRangeFromPreset('current_month', fixedNow), { from: '2026-05-01', to: '2026-05-15' });
  assert.deepEqual(resolveDateRangeFromPreset('previous_month', fixedNow), { from: '2026-04-01', to: '2026-04-30' });
  assert.deepEqual(resolveDateRangeFromPreset('all_time', fixedNow), { from: null, to: null });

  const prev7 = computePreviousPeriodRange('2026-05-09', '2026-05-15');
  assert.deepEqual(prev7, { from: '2026-05-02', to: '2026-05-08', daysCount: 7 });

  assert.equal(computePreviousPeriodRange(null, null), null);
});

test('2. Period comparison delta & percentage-point math handles zero denominators safely without fabricating percentages', () => {
  assert.deepEqual(computeNumericDelta(120, 100), { absolute: 20, relativePct: 20 });
  assert.deepEqual(computeNumericDelta(5, 0), { absolute: 5, relativePct: null });
  assert.equal(computeNumericDelta(null, 10), null);

  assert.equal(computeRateDiffPp(12.5, 10), 2.5);
  assert.equal(computeRateDiffPp(null, 10), null);
});

test('3. CSV export neutralizes spreadsheet formula injection (=, +, -, @) and quotes special characters cleanly', () => {
  assert.equal(sanitizeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('-1+2'), "'-1+2");
  assert.equal(sanitizeCsvCell('@HYPERLINK'), "'@HYPERLINK");
  assert.equal(sanitizeCsvCell('Hola, "Mundo"'), '"Hola, ""Mundo"""');
  assert.equal(sanitizeCsvCell(undefined), '');
  assert.equal(sanitizeCsvCell(Number.NaN), 'N/D');

  const csv = buildCsvString(['Col1', 'Col2'], [['=evil', 'ok']]);
  assert.ok(csv.startsWith('\uFEFF'), 'Debe incluir UTF-8 BOM para compatibilidad Excel');
  assert.ok(csv.includes("'=evil,ok"));
});

test('4. FAQ lookup maps official faq-1..faq-6 IDs to hostingOfferContent question text', () => {
  assert.match(resolveFaqQuestion('faq-1'), /incluye/i);
  assert.match(resolveFaqQuestion('faq-2'), /Plan PRO/i);
  assert.match(resolveFaqQuestion('faq-unknown-99'), /faq-unknown-99/);
});

test('5. Regression: summarizeConversionTierTotals computes exact totals from real summarizeConversionTiers contract (without top-level total/uniqueUsers) and never sums uniqueUsers across tiers', () => {
  // Contrato exacto devuelto por backend/biHostingService.js (sin .total ni .uniqueUsers en raíz)
  const onePurchaseBackendPayload = {
    directAttributed: {
      total: 1,
      uniqueUsers: 1,
      uniqueSessions: 1,
      highConfidenceOutboundClick: 1,
      mediumConfidencePriorVisit: 0
    },
    inferred: { total: 0, uniqueUsers: 0 },
    ambiguous: { total: 0, uniqueUsers: 0 },
    unattributedOrUnknown: { total: 0, uniqueUsers: 0 }
  };

  const singleTotals = summarizeConversionTierTotals(onePurchaseBackendPayload);
  assert.ok(singleTotals);
  assert.equal(singleTotals.directTotal, 1);
  assert.equal(singleTotals.allTiersTotal, 1);
  assert.equal(singleTotals.nonDirectTotal, 0);
  assert.equal(singleTotals.directUniqueUsers, 1);
  assert.equal(formatInt(singleTotals.allTiersTotal), '1', 'Nunca debe mostrar "No disponible" con 1 compra real');

  // Caso multi-nivel: 4 niveles mutuamente excluyentes suman operaciones, pero NO suma uniqueUsers entre niveles
  const multiTierPayload = {
    directAttributed: {
      total: 2,
      uniqueUsers: 2,
      uniqueSessions: 2,
      highConfidenceOutboundClick: 1,
      mediumConfidencePriorVisit: 1
    },
    inferred: { total: 1, uniqueUsers: 1 },
    ambiguous: { total: 1, uniqueUsers: 1 },
    unattributedOrUnknown: { total: 3, uniqueUsers: 2 }
  };
  const multiTotals = summarizeConversionTierTotals(multiTierPayload);
  assert.ok(multiTotals);
  assert.equal(multiTotals.directTotal, 2);
  assert.equal(multiTotals.nonDirectTotal, 5);
  assert.equal(multiTotals.allTiersTotal, 7);
  assert.equal(multiTotals.directUniqueUsers, 2);
  assert.equal(multiTotals.inferredUniqueUsers, 1);
  assert.equal(multiTotals.ambiguousUniqueUsers, 1);
  assert.equal(multiTotals.unattributedUniqueUsers, 2);
  assert.equal('allTiersUniqueUsers' in multiTotals, false, 'Nunca debe fabricar suma de usuarios únicos entre niveles');

  // Caso cero: 0 real debe mostrarse como "0", NO como "No disponible"
  const zeroPayload = {
    directAttributed: { total: 0, uniqueUsers: 0, uniqueSessions: 0, highConfidenceOutboundClick: 0, mediumConfidencePriorVisit: 0 },
    inferred: { total: 0, uniqueUsers: 0 },
    ambiguous: { total: 0, uniqueUsers: 0 },
    unattributedOrUnknown: { total: 0, uniqueUsers: 0 }
  };
  const zeroTotals = summarizeConversionTierTotals(zeroPayload);
  assert.equal(zeroTotals?.allTiersTotal, 0);
  assert.equal(formatInt(zeroTotals?.allTiersTotal), '0');

  // Caso ausente: null -> "No disponible"
  assert.equal(summarizeConversionTierTotals(null), null);
  assert.equal(formatInt(summarizeConversionTierTotals(null)?.allTiersTotal), 'No disponible');
});

test('6. Regression: CSV export tables for funnel, attribution, and purchases/commissions render exact totals with 1 purchase + 1 PRO activation and zero "undefined"', () => {
  const oneDirectTier = {
    directAttributed: {
      total: 1,
      uniqueUsers: 1,
      uniqueSessions: 1,
      highConfidenceOutboundClick: 1,
      mediumConfidencePriorVisit: 0
    },
    inferred: { total: 0, uniqueUsers: 0 },
    ambiguous: { total: 0, uniqueUsers: 0 },
    unattributedOrUnknown: { total: 0, uniqueUsers: 0 }
  };

  const realFunnelPayload = {
    meta: {
      apiVersion: '1.0',
      endpoint: '/api/bi/v1/hosting/funnel',
      readOnly: true,
      generatedAt: '2026-05-15T10:00:00.000Z',
      piiExcluded: true,
      truncated: false,
      tablesInitialized: true,
      filtersApplied: {
        from: '2026-05-01',
        to: '2026-05-15',
        dateBasis: 'visit',
        channel: null,
        campaign: null,
        device: null,
        landingVersion: null,
        pagePath: null,
        entrySource: null
      }
    },
    summary: {
      sessions: 10,
      uniqueIdentifiableVisitors: 8,
      sessionsWithoutVisitorId: 0,
      authenticatedUsers: 2,
      authenticatedSessions: 3,
      anonymousSessions: 7,
      stitchedSessions: 1,
      actions: {
        pageViews: { uniqueSessions: 10, totalEvents: 12 },
        videoStarts: { uniqueSessions: 6, totalEvents: 7 },
        videoProgress25: { uniqueSessions: 5, totalEvents: 5 },
        videoProgress50: { uniqueSessions: 4, totalEvents: 4 },
        videoProgress75: { uniqueSessions: 3, totalEvents: 3 },
        videoCompletes: { uniqueSessions: 2, totalEvents: 2 },
        ctaClicks: { uniqueSessions: 4, totalEvents: 5 },
        whatsappClicks: { uniqueSessions: 2, totalEvents: 2 },
        faqOpens: { uniqueSessions: 3, totalEvents: 4 },
        dreamhostOutboundClicks: { uniqueSessions: 2, totalEvents: 3 }
      },
      conversions: {
        verifiedPurchases: oneDirectTier,
        proActivations: oneDirectTier
      }
    },
    conversionRates: {
      basis: 'visit_cohort',
      comparableVisitCohort: true,
      sessionToVideoStartPct: 60,
      videoStartTo25Pct: 83.33,
      videoStartTo50Pct: 66.67,
      videoStartTo75Pct: 50,
      videoStartToCompletePct: 33.33,
      sessionToDreamhostClickPct: 20,
      sessionToWhatsappClickPct: 20,
      sessionToVerifiedPurchasePct: 10,
      dreamhostClickSessionToVerifiedPurchasePct: 50,
      sessionToProActivationPct: 10,
      verifiedPurchaseToProActivationPct: 100
    },
    periodVolumeRatios: null,
    commissionsByCurrency: [],
    nonDirectAttributedCommissionsByCurrency: [],
    dailySeries: [],
    dataQuality: {
      excludedRevokedSessionsCount: 0,
      missingVerificationTimestampCount: 0,
      nonLinearFunnel: true,
      ratesNullWhenDenominatorZero: true
    },
    dataLimitations: []
  };

  const funnelCsvTable = buildFunnelSummaryCsvTable(realFunnelPayload);
  const funnelCsvText = buildCsvString(funnelCsvTable.headers, funnelCsvTable.rows);
  assert.equal(funnelCsvText.includes('undefined'), false, 'El CSV de embudo nunca debe contener "undefined"');
  assert.equal(funnelCsvText.includes('NaN'), false, 'El CSV de embudo nunca debe contener "NaN"');
  assert.match(funnelCsvText, /Compras verificadas atribuidas directamente,1,Total comercial \(todos los niveles\): 1/);
  assert.match(funnelCsvText, /Activaciones PRO atribuidas directamente,1,Total comercial \(todos los niveles\): 1/);

  const realAttributionPayload = {
    meta: realFunnelPayload.meta,
    attributionSummary: {
      sessions: 10,
      dreamhostOutboundClickSessions: 2,
      verifiedPurchases: oneDirectTier,
      proActivations: oneDirectTier,
      conversionRates: {
        basis: 'visit_cohort',
        comparableVisitCohort: true,
        sessionToVerifiedPurchasePct: 10,
        dreamhostClickSessionToVerifiedPurchasePct: 50,
        dreamhostClickToVerifiedPurchasePct: 50,
        sessionToProActivationPct: 10,
        verifiedPurchaseToProActivationPct: 100
      },
      periodVolumeRatios: null,
      commissionsByAttributionTier: {
        directAttributed: [
          {
            currency: 'USD',
            verifiedPurchasesCount: 1,
            estimated: { count: 1, amount: 65 },
            pending: { count: 0, amount: 0 },
            approved: { count: 0, amount: 0 },
            paid: { count: 1, amount: 65 },
            approvedOrPaidTotalAmount: 65,
            cancelled: { count: 0, estimatedAmountLost: 0 }
          }
        ],
        inferred: [],
        ambiguous: [],
        unattributedOrUnknown: []
      }
    },
    breakdowns: {
      byAcquisitionChannel: [],
      byLandingChannel: [
        {
          key: 'youtube_organic',
          label: 'YouTube Orgánico',
          sessions: 10,
          uniqueVisitors: 8,
          videoStartSessions: 6,
          videoCompleteSessions: 2,
          whatsappClickSessions: 2,
          dreamhostOutboundClickSessions: 2,
          dreamhostOutboundClickEvents: 3,
          conversions: {
            directAttributed: { verifiedPurchases: 1, proActivations: 1 },
            inferred: { verifiedPurchases: 0, proActivations: 0 },
            ambiguous: { verifiedPurchases: 0, proActivations: 0 },
            unattributedOrUnknown: { verifiedPurchases: 0, proActivations: 0 }
          },
          conversionRates: {
            basis: 'visit_cohort',
            comparableVisitCohort: true,
            sessionToVideoStartPct: 60,
            sessionToDreamhostClickPct: 20,
            sessionToVerifiedPurchasePct: 10,
            dreamhostClickSessionToVerifiedPurchasePct: 50,
            dreamhostClickToVerifiedPurchasePct: 50,
            sessionToProActivationPct: 10,
            verifiedPurchaseToProActivationPct: 100
          },
          periodVolumeRatios: null
        }
      ],
      byCampaign: [],
      byDevice: [],
      byOriginType: [],
      byEntrySource: [],
      byAuthGroup: [],
      byAuthState: [],
      byLandingVersion: []
    },
    dataQuality: {
      excludedRevokedSessionsCount: 0,
      missingVerificationTimestampCount: 0,
      ratesNullWhenDenominatorZero: true
    },
    dataLimitations: []
  };

  const purchasesCsvTable = buildPurchasesAndCommissionsCsvTable(realAttributionPayload);
  const purchasesCsvText = buildCsvString(purchasesCsvTable.headers, purchasesCsvTable.rows);
  assert.equal(purchasesCsvText.includes('undefined'), false, 'El CSV de compras/comisiones nunca debe contener "undefined"');
  assert.match(purchasesCsvText, /RESUMEN_CONVERSIONES,Total comercial \(todos los niveles\),ALL,1,1/);
  assert.match(purchasesCsvText, /COMISIONES,directAttributed,USD,1,,65,0,0,65,65/);

  const attrCsvTable = buildAttributionBreakdownCsvTable(realAttributionPayload);
  const attrCsvText = buildCsvString(attrCsvTable.headers, attrCsvTable.rows);
  assert.equal(attrCsvText.includes('undefined'), false, 'El CSV de atribución nunca debe contener "undefined"');
  assert.match(attrCsvText, /YouTube Orgánico,10,8,6,2,1,1,1,1,10/);
});
