/**
 * Utilidades de validación y extracción segura de IDs de seguimiento (backend).
 * Mantiene estrictamente diferenciadas las funciones de:
 * - Google Analytics directo (`G-`, `UA-`)
 * - Google Tag Manager (`GTM-`) / Google Ads (`AW-`, `GT-`)
 * - Etiqueta directa de conversión de Google Ads (`AW-.../...`)
 * - Meta Pixel (ID numérico)
 *
 * Nunca almacena ni sirve bloques <script> arbitrarios: extrae únicamente identificadores
 * oficiales validados por expresión regular.
 */

const MAX_RAW_TRACKING_LENGTH = 8000;

const cleanRaw = (value) => {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, MAX_RAW_TRACKING_LENGTH);
};

export const extractGoogleAnalyticsId = (rawValue) => {
  const raw = cleanRaw(rawValue);
  if (!raw) return '';
  const match = raw.match(/\b(G-[A-Z0-9]{4,20}|UA-\d{4,12}-\d{1,4})\b/i);
  return match ? match[1].toUpperCase() : '';
};

export const extractGoogleTagManagerOrAdsId = (rawValue) => {
  const raw = cleanRaw(rawValue);
  if (!raw) return '';

  const ids = [];
  const gtmMatch = raw.match(/\b(GTM-[A-Z0-9]{4,20})\b/i);
  if (gtmMatch) ids.push(gtmMatch[1].toUpperCase());

  const awMatch = raw.match(/\b(AW-\d{6,15})\b/i);
  if (awMatch) ids.push(awMatch[1].toUpperCase());

  const gtMatch = raw.match(/\b(GT-[A-Z0-9]{4,20})\b/i);
  if (gtMatch) ids.push(gtMatch[1].toUpperCase());

  return Array.from(new Set(ids)).join(',');
};

export const extractGoogleAdsConversionLabel = (rawValue) => {
  const raw = cleanRaw(rawValue);
  if (!raw) return '';

  // Formato completo oficial: AW-123456789/AbCdEfGhIjKlMnOpQr (también presente en 'send_to': 'AW-.../...')
  const fullMatch = raw.match(/(?:^|[^A-Za-z0-9_-])(AW-\d{6,15}\/[A-Za-z0-9_-]{6,64})(?![A-Za-z0-9_-])/i);
  if (fullMatch) {
    const [prefix, label] = fullMatch[1].split('/');
    return `${prefix.toUpperCase()}/${label}`;
  }

  // Etiqueta corta sin prefijo AW- (solo caracteres seguros)
  if (/^[A-Za-z0-9_-]{6,64}$/.test(raw)) {
    return raw;
  }

  return '';
};

export const extractFacebookPixelId = (rawValue) => {
  const raw = cleanRaw(rawValue);
  if (!raw) return '';

  if (/^\d{8,20}$/.test(raw)) return raw;

  const initMatch = raw.match(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{8,20})['"]/i);
  if (initMatch) return initMatch[1];

  const imgMatch = raw.match(/facebook\.com\/tr\?id=(\d{8,20})/i);
  if (imgMatch) return imgMatch[1];

  const fallbackMatch = raw.match(/\b(\d{12,20})\b/);
  return fallbackMatch ? fallbackMatch[1] : '';
};

export const validateAndNormalizeTrackingPayload = ({
  googleAnalyticsId,
  facebookPixelId,
  googleTagManagerId,
  googleAdsConversionLabel
} = {}) => {
  const errors = [];

  const rawGa = cleanRaw(googleAnalyticsId);
  const normalizedGa = extractGoogleAnalyticsId(rawGa);
  if (rawGa && !normalizedGa) {
    const accidentalGtm = rawGa.match(/\b(GTM-[A-Z0-9]{4,20})\b/i);
    if (accidentalGtm) {
      errors.push(
        `Google Analytics (GA4): detectamos el contenedor de Tag Manager (${accidentalGtm[1].toUpperCase()}). Colócalo en el campo "Google Tag Manager / Google Ads" y deja GA4 vacío si ya gestionas GA4 dentro de GTM.`
      );
    } else {
      errors.push(
        'Google Analytics (GA4): ingresa un ID directo válido (ej. G-XXXXXXXXXX) o déjalo vacío si gestionas GA4 desde Google Tag Manager.'
      );
    }
  }

  const rawFb = cleanRaw(facebookPixelId);
  const normalizedFb = extractFacebookPixelId(rawFb);
  if (rawFb && !normalizedFb) {
    errors.push('Píxel de Meta: ingresa un ID numérico válido (ej. 1234567890123456) o el fragmento oficial del píxel.');
  }

  const rawGtm = cleanRaw(googleTagManagerId);
  const normalizedGtm = extractGoogleTagManagerOrAdsId(rawGtm);
  if (rawGtm && !normalizedGtm) {
    errors.push('Google Tag Manager / Google Ads: ingresa un ID válido (ej. GTM-XXXXXXX, AW-XXXXXXXXX o GT-XXXXXXX) o el código oficial.');
  }

  const rawAdsConv = cleanRaw(googleAdsConversionLabel);
  const normalizedAdsConv = extractGoogleAdsConversionLabel(rawAdsConv);
  if (rawAdsConv && !normalizedAdsConv) {
    errors.push('Conversión de Google Ads: ingresa el destino completo (ej. AW-XXXXXXXXX/AbCdEfGhIjKl) o el fragmento de evento de conversión.');
  }

  return {
    valid: errors.length === 0,
    errors,
    normalized: {
      googleAnalyticsId: normalizedGa,
      facebookPixelId: normalizedFb,
      googleTagManagerId: normalizedGtm,
      googleAdsConversionLabel: normalizedAdsConv
    }
  };
};
