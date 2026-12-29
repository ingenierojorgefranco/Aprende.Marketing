import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveDateRangeFromPreset,
  computePreviousPeriodRange,
  computeNumericDelta,
  computeRateDiffPp,
  sanitizeCsvCell,
  buildCsvString,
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

  const csv = buildCsvString(['Col1', 'Col2'], [['=evil', 'ok']]);
  assert.ok(csv.startsWith('\uFEFF'), 'Debe incluir UTF-8 BOM para compatibilidad Excel');
  assert.ok(csv.includes("'=evil,ok"));
});

test('4. FAQ lookup maps official faq-1..faq-6 IDs to hostingOfferContent question text', () => {
  assert.match(resolveFaqQuestion('faq-1'), /incluye/i);
  assert.match(resolveFaqQuestion('faq-2'), /Plan PRO/i);
  assert.match(resolveFaqQuestion('faq-unknown-99'), /faq-unknown-99/);
});
