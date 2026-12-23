import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IMPLEMENTATION_STEPS,
  TOTAL_IMPLEMENTATION_STEPS,
  LEGACY_STEP_NUMBER_TO_SECTION_KEY,
  getStepNumberBySection,
  getSectionByStepNumber,
  formatStepLabel,
  resolveCompletedSectionsFromStrategy,
  completedSectionsToStepNumbers,
  NEXT_STEP_BANNER_BY_SECTION,
} from '../config/implementationSteps.ts';

test('IMPLEMENTATION_STEPS coloca Buffer en el paso 8 y renumera automáticamente 9..16', () => {
  assert.equal(TOTAL_IMPLEMENTATION_STEPS, 16);
  assert.equal(IMPLEMENTATION_STEPS.length, 16);

  assert.equal(getStepNumberBySection('socials'), 7);
  assert.equal(getStepNumberBySection('buffer'), 8);
  assert.equal(getStepNumberBySection('hooks'), 9);
  assert.equal(getStepNumberBySection('youtube'), 10);
  assert.equal(getStepNumberBySection('carousels'), 11);
  assert.equal(getStepNumberBySection('content'), 12);
  assert.equal(getStepNumberBySection('leadmagnet'), 13);
  assert.equal(getStepNumberBySection('email'), 14);
  assert.equal(getStepNumberBySection('evergreen'), 15);
  assert.equal(getStepNumberBySection('whatsapp'), 16);

  assert.equal(getSectionByStepNumber(8), 'buffer');
  assert.equal(getSectionByStepNumber(9), 'hooks');
  assert.equal(formatStepLabel('buffer'), '8. Automatizando tus Redes Sociales');
  assert.equal(formatStepLabel('hooks'), '9. Reels Magnéticos');
  assert.equal(formatStepLabel('content'), '12. Artículos Magnéticos');

  // Banners de transición entre socials -> buffer -> hooks existen
  assert.ok(NEXT_STEP_BANNER_BY_SECTION.socials?.title);
  assert.ok(NEXT_STEP_BANNER_BY_SECTION.buffer?.title);
});

test('resolveCompletedSectionsFromStrategy migra completed_steps históricos 1..15 sin marcar Buffer por error', () => {
  assert.equal(LEGACY_STEP_NUMBER_TO_SECTION_KEY[7], 'socials');
  assert.equal(LEGACY_STEP_NUMBER_TO_SECTION_KEY[8], 'hooks');
  assert.equal(LEGACY_STEP_NUMBER_TO_SECTION_KEY[15], 'whatsapp');

  const legacyStrategy = {
    completed_steps: [1, 2, 7, 8, 15],
  };

  const resolved = resolveCompletedSectionsFromStrategy(legacyStrategy);
  assert.deepEqual(resolved, ['onboarding', 'summary', 'socials', 'hooks', 'whatsapp']);
  assert.equal(resolved.includes('buffer'), false);

  // Al convertir a números visibles actuales, hooks=9 y whatsapp=16 (no 8 y 15)
  assert.deepEqual(completedSectionsToStepNumbers(resolved), [1, 2, 7, 9, 16]);
});

test('resolveCompletedSectionsFromStrategy prioriza completed_sections cuando ya existe', () => {
  const modernStrategy = {
    completed_steps: [1, 2, 3],
    completed_sections: ['onboarding', 'socials', 'buffer'],
  };

  const resolved = resolveCompletedSectionsFromStrategy(modernStrategy);
  assert.deepEqual(resolved, ['onboarding', 'socials', 'buffer']);
  assert.deepEqual(completedSectionsToStepNumbers(resolved), [1, 7, 8]);
});
