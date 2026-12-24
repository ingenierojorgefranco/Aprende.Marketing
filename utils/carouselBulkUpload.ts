export interface CarouselSlideItem {
  slideNumber?: number;
  title?: string;
  description?: string;
  image?: string;
  [key: string]: any;
}

const naturalCollator = new Intl.Collator('es', {
  numeric: true,
  sensitivity: 'base',
});

/**
 * Extrae el primer número entero del nombre del archivo (sin extensión) si existe,
 * para priorizar el orden numérico natural de archivos como `1.png`, `2.png`, `10.png`
 * o `slide-1.png`, `slide-2.png`, `slide-10.png`.
 */
const extractLeadingOrPrimaryNumber = (fileName: string): number | null => {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '').trim();
  const leadingMatch = withoutExt.match(/^(\d+)/);
  if (leadingMatch) {
    return parseInt(leadingMatch[1], 10);
  }
  const anyNumberMatch = withoutExt.match(/(\d+)/);
  if (anyNumberMatch) {
    return parseInt(anyNumberMatch[1], 10);
  }
  return null;
};

/**
 * Ordena archivos de imagen usando orden numérico natural (`1, 2, 3... 9, 10, 11`)
 * en lugar de orden alfabético puro (`1, 10, 2`).
 */
export function sortFilesNaturally<T extends { name: string }>(files: readonly T[]): T[] {
  return [...files].sort((a, b) => {
    const numA = extractLeadingOrPrimaryNumber(a.name);
    const numB = extractLeadingOrPrimaryNumber(b.name);

    // Si ambos empiezan directamente por un número (ej: "1.png", "10.png", "2_portada.png"),
    // comparar primero numéricamente y desempatar con collator natural.
    if (numA !== null && numB !== null && numA !== numB) {
      const aStartsWithNum = /^\d+/.test(a.name.trim());
      const bStartsWithNum = /^\d+/.test(b.name.trim());
      if (aStartsWithNum && bStartsWithNum) {
        return numA - numB;
      }
    }

    return naturalCollator.compare(a.name, b.name);
  });
}

/**
 * Calcula qué número de slide (1-based) corresponderá a cada nueva imagen
 * al aplicar la estrategia inteligente:
 * - Si existen slides vacíos (sin URL de imagen), se rellenan primero en orden.
 * - Las imágenes restantes se añaden como nuevos slides al final.
 */
export function computeTargetSlideNumbers(
  existingSlides: readonly CarouselSlideItem[],
  incomingCount: number
): number[] {
  const emptyIndices: number[] = [];
  existingSlides.forEach((slide, idx) => {
    if (!slide?.image || !String(slide.image).trim()) {
      emptyIndices.push(idx);
    }
  });

  const targets: number[] = [];
  let nextNewIndex = existingSlides.length;

  for (let i = 0; i < incomingCount; i += 1) {
    if (i < emptyIndices.length) {
      targets.push(emptyIndices[i] + 1);
    } else {
      targets.push(nextNewIndex + 1);
      nextNewIndex += 1;
    }
  }

  return targets;
}

/**
 * Combina las URLs recién subidas en `existingSlides` exactamente con la misma
 * estructura que usa `handleAddSlide` / `handleUpdateSlideField`:
 * - Rellena primero cualquier slide vacío sin imagen (por ejemplo, Slide 1 inicial vacío).
 * - Añade el resto al final conservando el orden exacto de `uploadedUrls`.
 */
export function mergeUploadedImagesIntoSlides(
  existingSlides: readonly CarouselSlideItem[],
  uploadedUrls: readonly string[]
): CarouselSlideItem[] {
  const updated: CarouselSlideItem[] = existingSlides.map((s) => ({ ...s }));
  const emptyIndices: number[] = [];

  updated.forEach((slide, idx) => {
    if (!slide?.image || !String(slide.image).trim()) {
      emptyIndices.push(idx);
    }
  });

  let emptyCursor = 0;

  for (const url of uploadedUrls) {
    if (!url) continue;

    if (emptyCursor < emptyIndices.length) {
      const targetIdx = emptyIndices[emptyCursor];
      emptyCursor += 1;
      updated[targetIdx] = {
        ...updated[targetIdx],
        image: url,
      };
    } else {
      const nextNum = updated.length + 1;
      updated.push({
        title: `Slide ${nextNum}: Título llamativo`,
        description: `Descripción del slide ${nextNum} para retener audiencia.`,
        image: url,
      });
    }
  }

  return updated;
}
