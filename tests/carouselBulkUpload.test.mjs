import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sortFilesNaturally,
  computeTargetSlideNumbers,
  mergeUploadedImagesIntoSlides,
} from '../utils/carouselBulkUpload.ts';

test('sortFilesNaturally ordena correctamente 1, 2, ..., 9, 10, 11 (sin poner 10 antes de 2)', () => {
  const unsorted = [
    { name: '10.png' },
    { name: '2.png' },
    { name: '1.png' },
    { name: '11.png' },
    { name: '3.png' },
    { name: '9.png' },
  ];

  const sorted = sortFilesNaturally(unsorted);
  assert.deepEqual(
    sorted.map((f) => f.name),
    ['1.png', '2.png', '3.png', '9.png', '10.png', '11.png']
  );
});

test('sortFilesNaturally ordena nombres con prefijos y ceros iniciales (slide_01..slide_12)', () => {
  const unsorted = [
    { name: 'slide_10.jpg' },
    { name: 'slide_2.jpg' },
    { name: 'slide_01.jpg' },
    { name: 'slide_12.jpg' },
    { name: 'slide_3.jpg' },
  ];

  const sorted = sortFilesNaturally(unsorted);
  assert.deepEqual(
    sorted.map((f) => f.name),
    ['slide_01.jpg', 'slide_2.jpg', 'slide_3.jpg', 'slide_10.jpg', 'slide_12.jpg']
  );
});

test('mergeUploadedImagesIntoSlides rellena primero un Slide 1 vacío y añade el resto en orden', () => {
  const existing = [
    { slideNumber: 1, title: 'Slide 1: Título llamativo', description: 'Desc 1', image: '' },
  ];

  assert.deepEqual(computeTargetSlideNumbers(existing, 3), [1, 2, 3]);

  const merged = mergeUploadedImagesIntoSlides(existing, [
    'https://storage.googleapis.com/bucket/1.png',
    'https://storage.googleapis.com/bucket/2.png',
    'https://storage.googleapis.com/bucket/3.png',
  ]);

  assert.equal(merged.length, 3);
  assert.equal(merged[0].image, 'https://storage.googleapis.com/bucket/1.png');
  assert.equal(merged[1].image, 'https://storage.googleapis.com/bucket/2.png');
  assert.equal(merged[2].image, 'https://storage.googleapis.com/bucket/3.png');
  assert.equal(merged[1].title, 'Slide 2: Título llamativo');
  assert.equal(merged[2].title, 'Slide 3: Título llamativo');
});

test('mergeUploadedImagesIntoSlides añade a continuación cuando todos los slides existentes ya tienen imagen', () => {
  const existing = [
    { title: 'Slide 1', description: 'Desc 1', image: 'https://storage.googleapis.com/bucket/existing-1.png' },
  ];

  assert.deepEqual(computeTargetSlideNumbers(existing, 2), [2, 3]);

  const merged = mergeUploadedImagesIntoSlides(existing, [
    'https://storage.googleapis.com/bucket/new-2.png',
    'https://storage.googleapis.com/bucket/new-3.png',
  ]);

  assert.equal(merged.length, 3);
  assert.equal(merged[0].image, 'https://storage.googleapis.com/bucket/existing-1.png');
  assert.equal(merged[1].image, 'https://storage.googleapis.com/bucket/new-2.png');
  assert.equal(merged[2].image, 'https://storage.googleapis.com/bucket/new-3.png');
});

test('mergeUploadedImagesIntoSlides funciona cuando el carrusel no tiene ningún slide todavía', () => {
  assert.deepEqual(computeTargetSlideNumbers([], 2), [1, 2]);
  const merged = mergeUploadedImagesIntoSlides([], [
    'https://storage.googleapis.com/bucket/1.png',
    'https://storage.googleapis.com/bucket/2.png',
  ]);

  assert.equal(merged.length, 2);
  assert.equal(merged[0].title, 'Slide 1: Título llamativo');
  assert.equal(merged[1].title, 'Slide 2: Título llamativo');
});
