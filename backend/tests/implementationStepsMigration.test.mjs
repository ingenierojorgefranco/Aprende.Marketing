import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IMPLEMENTATION_SECTION_DEFINITIONS,
  LEGACY_STEP_NUMBER_TO_SECTION_KEY,
  CURRENT_SECTION_KEY_TO_STEP_NUMBER,
  BUFFER_DEFAULT_VIDEOS,
  sanitizeSectionKey,
  backfillMasterStepVideoSectionKeys,
  seedEmptyMasterStepSections,
} from '../implementationStepsConfig.js';

/**
 * Simulador en memoria de la tabla `master_step_videos` de MySQL
 * que soporta exactamente las sentencias SQL usadas por la migración y el seeder.
 */
function createMockMasterStepVideosConnection(initialRows = []) {
  const rows = initialRows.map((r) => ({ ...r }));

  return {
    rows,
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (normalized.startsWith('UPDATE master_step_videos SET section_key = ? WHERE step_number = ?')) {
        const [sectionKey, legacyStep] = params;
        let affectedRows = 0;
        for (const row of rows) {
          const isUnassigned = row.section_key === null || row.section_key === undefined || String(row.section_key).trim() === '';
          if (Number(row.step_number) === Number(legacyStep) && isUnassigned) {
            row.section_key = sectionKey;
            affectedRows += 1;
          }
        }
        return [{ affectedRows }];
      }

      if (normalized.startsWith('SELECT id FROM master_step_videos WHERE section_key = ? LIMIT 1')) {
        const [sectionKey] = params;
        const match = rows.find((r) => r.section_key === sectionKey);
        return [match ? [{ id: match.id }] : []];
      }

      if (normalized.startsWith('INSERT IGNORE INTO master_step_videos')) {
        const [
          id,
          step_number,
          section_key,
          type,
          title,
          subtitle,
          duration,
          video_url,
          poster_image,
          position_order,
        ] = params;

        const exists = rows.some((r) => r.id === id);
        if (!exists) {
          rows.push({
            id,
            step_number,
            section_key,
            type,
            title,
            subtitle,
            duration,
            video_url,
            poster_image,
            position_order,
            is_active: 1,
          });
          return [{ affectedRows: 1 }];
        }
        return [{ affectedRows: 0 }];
      }

      throw new Error(`Unsupported SQL in mock connection: ${normalized}`);
    },
  };
}

test('sanitizeSectionKey valida claves seguras y rechaza entradas inválidas', () => {
  assert.equal(sanitizeSectionKey('buffer'), 'buffer');
  assert.equal(sanitizeSectionKey('  SOCIALS '), 'socials');
  assert.equal(sanitizeSectionKey('custom_step-2'), 'custom_step-2');
  assert.equal(sanitizeSectionKey(''), null);
  assert.equal(sanitizeSectionKey(null), null);
  assert.equal(sanitizeSectionKey('buffer; DROP TABLE users;'), null);
  assert.equal(sanitizeSectionKey('../etc/passwd'), null);
});

test('catálogo backend tiene 16 secciones con buffer en el paso 8 y mapeo histórico 1..15 intacto', () => {
  assert.equal(IMPLEMENTATION_SECTION_DEFINITIONS.length, 16);
  assert.equal(CURRENT_SECTION_KEY_TO_STEP_NUMBER.socials, 7);
  assert.equal(CURRENT_SECTION_KEY_TO_STEP_NUMBER.buffer, 8);
  assert.equal(CURRENT_SECTION_KEY_TO_STEP_NUMBER.hooks, 9);
  assert.equal(CURRENT_SECTION_KEY_TO_STEP_NUMBER.whatsapp, 16);

  assert.equal(LEGACY_STEP_NUMBER_TO_SECTION_KEY[7], 'socials');
  assert.equal(LEGACY_STEP_NUMBER_TO_SECTION_KEY[8], 'hooks');
  assert.equal(LEGACY_STEP_NUMBER_TO_SECTION_KEY[15], 'whatsapp');
  assert.equal(Object.values(LEGACY_STEP_NUMBER_TO_SECTION_KEY).includes('buffer'), false);
  assert.equal(BUFFER_DEFAULT_VIDEOS.length, 5);
});

test('backfill + seeder preservan intactos los videos existentes de producción 1..15 y solo siembran Buffer', async () => {
  // Simula base de datos de producción ANTES del despliegue (15 pasos con videos reales y section_key = NULL)
  const productionRows = [];
  for (let legacyStep = 1; legacyStep <= 15; legacyStep += 1) {
    const count = legacyStep === 7 ? 6 : 2; // Paso 7 (Redes Sociales) tiene 6 videos reales en producción
    for (let pos = 1; pos <= count; pos += 1) {
      productionRows.push({
        id: `prod_step_${legacyStep}_v${pos}`,
        step_number: legacyStep,
        section_key: null,
        type: pos === 1 ? 'Principal' : 'Complementario',
        title: `Video real paso ${legacyStep} #${pos}`,
        subtitle: 'Subtítulo real de producción',
        duration: '5:00',
        video_url: `https://www.youtube.com/embed/prod_${legacyStep}_${pos}`,
        poster_image: 'https://example.com/poster.jpg',
        position_order: pos,
        is_active: 1,
      });
    }
  }

  const initialCount = productionRows.length; // 14*2 + 6 = 34 videos existentes
  const conn = createMockMasterStepVideosConnection(productionRows);

  // Primer arranque del servidor tras desplegar
  await backfillMasterStepVideoSectionKeys(conn);
  await seedEmptyMasterStepSections(conn);

  // 1) Los 6 videos del paso 7 antiguo quedan anclados a 'socials'
  const socialsVideos = conn.rows.filter((r) => r.section_key === 'socials');
  assert.equal(socialsVideos.length, 6);
  assert.deepEqual(
    socialsVideos.map((v) => v.id),
    [
      'prod_step_7_v1',
      'prod_step_7_v2',
      'prod_step_7_v3',
      'prod_step_7_v4',
      'prod_step_7_v5',
      'prod_step_7_v6',
    ]
  );

  // 2) Los videos del antiguo paso 8 (Reels Magnéticos) quedan anclados a 'hooks', NO a 'buffer'
  const hooksVideos = conn.rows.filter((r) => r.section_key === 'hooks');
  assert.equal(hooksVideos.length, 2);
  assert.deepEqual(hooksVideos.map((v) => v.id), ['prod_step_8_v1', 'prod_step_8_v2']);

  // 3) Los videos del antiguo paso 15 (WhatsApp) quedan anclados a 'whatsapp'
  const whatsappVideos = conn.rows.filter((r) => r.section_key === 'whatsapp');
  assert.equal(whatsappVideos.length, 2);
  assert.deepEqual(whatsappVideos.map((v) => v.id), ['prod_step_15_v1', 'prod_step_15_v2']);

  // 4) La nueva sección 'buffer' recibe exactamente los 5 videos semilla editables
  const bufferVideos = conn.rows.filter((r) => r.section_key === 'buffer');
  assert.equal(bufferVideos.length, 5);
  assert.deepEqual(
    bufferVideos.map((v) => v.id),
    ['buffer_v1', 'buffer_v2', 'buffer_v3', 'buffer_v4', 'buffer_v5']
  );

  // 5) No se insertaron videos basura en ninguna de las 15 secciones existentes
  assert.equal(conn.rows.length, initialCount + 5);

  // 6) Simula reinicios repetidos y edición manual del admin (p. ej. admin elimina 4 videos de buffer y edita 1)
  conn.rows.splice(
    conn.rows.findIndex((r) => r.id === 'buffer_v5'),
    1
  );
  const edited = conn.rows.find((r) => r.id === 'buffer_v1');
  edited.title = 'Mi video real grabado de Buffer';
  const countAfterAdminEdit = conn.rows.length;

  // Segundo y tercer arranque del servidor: 100% idempotente
  await backfillMasterStepVideoSectionKeys(conn);
  await seedEmptyMasterStepSections(conn);
  await backfillMasterStepVideoSectionKeys(conn);
  await seedEmptyMasterStepSections(conn);

  assert.equal(conn.rows.length, countAfterAdminEdit);
  assert.equal(conn.rows.find((r) => r.id === 'buffer_v1')?.title, 'Mi video real grabado de Buffer');
  assert.equal(conn.rows.find((r) => r.id === 'prod_step_8_v1')?.section_key, 'hooks');
});
