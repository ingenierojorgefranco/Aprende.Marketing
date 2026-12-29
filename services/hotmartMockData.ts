export const BASE_TOTAL_INCOME = 24650.00;
export const BASE_AVAILABLE = 1120.00;
export const BASE_PENDING = 840.00;

export type HotmartProductId = 'academia_pro' | 'sistema_embudos' | 'pack_reels';

export interface HotmartProduct {
  id: HotmartProductId;
  name: string;
  price: number;
}

export const HOTMART_PRODUCTS: HotmartProduct[] = [
  { id: 'academia_pro', name: 'Programa Ventas Escalables (US$ 45)', price: 45 },
  { id: 'sistema_embudos', name: 'Sistema Embudos Express (US$ 35)', price: 35 },
  { id: 'pack_reels', name: 'Taller Reels que Venden (US$ 23)', price: 23 }
];

export interface HotmartProductDayMetrics {
  transactions: number;
  cancellations: number;
}

export interface HotmartDailyRecord {
  dateKey: string; // YYYY-MM-DD (calendario local)
  date: Date;
  byProduct: Record<HotmartProductId, HotmartProductDayMetrics>;
  transactions: number;
  cancellations: number;
  grossIncome: number;
  cancellationAmount: number;
  netIncome: number;
}

/**
 * Generador determinista (Mulberry32) para garantizar que cada fecha calendario
 * conserve exactamente los mismos registros en cada recarga sin repeticiones artificiales
 * entre meses consecutivos.
 */
const createSeededRandom = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// Factores suaves de estacionalidad mensual (0 = Enero .. 11 = Diciembre)
const MONTH_ACTIVITY_FACTOR = [
  1.12, // Enero (arranque de año)
  0.96, // Febrero
  1.05, // Marzo
  1.02, // Abril
  1.08, // Mayo
  0.94, // Junio
  0.91, // Julio
  0.97, // Agosto
  1.04, // Septiembre
  1.07, // Octubre
  1.14, // Noviembre
  1.10  // Diciembre
];

// Patrón semanal realista (0 = Domingo .. 6 = Sábado)
const WEEKDAY_FACTOR = [0.76, 1.02, 1.15, 1.18, 1.12, 0.96, 0.80];

const buildDailyRecord = (year: number, monthIndex: number, day: number, rand: () => number): HotmartDailyRecord => {
  const date = new Date(year, monthIndex, day, 0, 0, 0, 0);
  const dow = date.getDay();
  const monthFactor = MONTH_ACTIVITY_FACTOR[monthIndex] ?? 1;
  const weekdayFactor = WEEKDAY_FACTOR[dow] ?? 1;

  // Impulso natural cerca de quincenas y fin de mes
  const paydayBoost = (day >= 1 && day <= 4) || (day >= 14 && day <= 17) || day >= 28 ? 1.16 : 1.0;

  // Pequeños picos de campaña ocasionales (~9% de los días) y días tranquilos (~6%)
  const rEvent = rand();
  let eventMultiplier = 1.0;
  if (rEvent < 0.06) {
    eventMultiplier = 0.25;
  } else if (rEvent > 0.91) {
    eventMultiplier = 1.65;
  }

  const baseDailyExpected = 3.25 * monthFactor * weekdayFactor * paydayBoost * eventMultiplier;

  // Distribución realista entre los 3 productos ($45, $35, $23)
  const rawTotalSales =
    rEvent < 0.045
      ? 0
      : Math.max(0, Math.min(9, Math.round(baseDailyExpected + (rand() - 0.45) * 2.8)));

  let p45 = 0;
  let p35 = 0;
  let p23 = 0;

  for (let i = 0; i < rawTotalSales; i += 1) {
    const pick = rand();
    if (pick < 0.36) {
      p45 += 1;
    } else if (pick < 0.70) {
      p35 += 1;
    } else {
      p23 += 1;
    }
  }

  // Cancelaciones realistas (~7.5% por transacción, con tope sobre ventas del producto ese día)
  let c45 = 0;
  let c35 = 0;
  let c23 = 0;

  for (let i = 0; i < p45; i += 1) {
    if (rand() < 0.078) c45 += 1;
  }
  for (let i = 0; i < p35; i += 1) {
    if (rand() < 0.072) c35 += 1;
  }
  for (let i = 0; i < p23; i += 1) {
    if (rand() < 0.082) c23 += 1;
  }

  const byProduct: Record<HotmartProductId, HotmartProductDayMetrics> = {
    academia_pro: { transactions: p45, cancellations: c45 },
    sistema_embudos: { transactions: p35, cancellations: c35 },
    pack_reels: { transactions: p23, cancellations: c23 }
  };

  const transactions = p45 + p35 + p23;
  const cancellations = c45 + c35 + c23;
  const grossIncome = p45 * 45 + p35 * 35 + p23 * 23;
  const cancellationAmount = c45 * 45 + c35 * 35 + c23 * 23;
  const netIncome = grossIncome - cancellationAmount;

  const dateKey = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return {
    dateKey,
    date,
    byProduct,
    transactions,
    cancellations,
    grossIncome,
    cancellationAmount,
    netIncome
  };
};

/**
 * Genera el calendario continuo completo día a día desde Diciembre 2025 hasta Diciembre 2027
 * (sin días duplicados, sin huecos y sin bloques mensuales repetidos).
 */
const generateContinuousHistory = (): HotmartDailyRecord[] => {
  const rand = createSeededRandom(20251201);
  const records: HotmartDailyRecord[] = [];

  const cursor = new Date(2025, 11, 1, 0, 0, 0, 0); // 1 de diciembre de 2025
  const end = new Date(2027, 11, 31, 0, 0, 0, 0);    // 31 de diciembre de 2027

  while (cursor <= end) {
    records.push(buildDailyRecord(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), rand));
    cursor.setDate(cursor.getDate() + 1);
  }

  return records;
};

export const MOCK_HOTMART_HISTORY: HotmartDailyRecord[] = generateContinuousHistory();

export const computeDayMetricsForProduct = (
  record: HotmartDailyRecord,
  productFilter: 'all' | HotmartProductId
): {
  transactions: number;
  cancellationsCount: number;
  grossIncome: number;
  cancellationAmount: number;
  netIncome: number;
} => {
  if (productFilter === 'all') {
    return {
      transactions: record.transactions,
      cancellationsCount: record.cancellations,
      grossIncome: record.grossIncome,
      cancellationAmount: record.cancellationAmount,
      netIncome: record.netIncome
    };
  }

  const product = HOTMART_PRODUCTS.find((p) => p.id === productFilter);
  const price = product ? product.price : 0;
  const stats = record.byProduct[productFilter];
  const grossIncome = stats.transactions * price;
  const cancellationAmount = stats.cancellations * price;

  return {
    transactions: stats.transactions,
    cancellationsCount: stats.cancellations,
    grossIncome,
    cancellationAmount,
    netIncome: grossIncome - cancellationAmount
  };
};
