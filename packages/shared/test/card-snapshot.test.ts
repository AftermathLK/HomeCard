import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CARD_SNAPSHOT_MODES,
  createProject,
  defaultPolish,
  prepareCardSurfaceSnapshot,
  surfacePhotosBounds,
  type PhotoElement,
  type PhotoFill,
} from '../src/index';

function fakeFill(ref = 'upload:test.jpg'): PhotoFill {
  return {
    ref,
    width: 3000,
    height: 2000,
    crop: { cx: 0.5, cy: 0.5, zoom: 1, mode: 'auto' },
    polish: defaultPolish(),
  };
}

function fakePhoto(overrides: Partial<PhotoElement> & Pick<PhotoElement, 'id' | 'slot' | 'x' | 'y' | 'w' | 'h' | 'fill'>): PhotoElement {
  return {
    type: 'photo',
    rotation: 0,
    mask: 'rect',
    radius: 0,
    frameStyle: 'none',
    shadow: false,
    opacity: 1,
    ...overrides,
  };
}

test('prepareCardSurfaceSnapshot full mode keeps every element and no crop', () => {
  const p = createProject({ occasionId: 'christmas' });
  const res = prepareCardSurfaceSnapshot(p, 'front', 'full');
  assert.equal(res.crop, null);
  assert.equal(res.project, p);
  assert.deepEqual([...CARD_SNAPSHOT_MODES], ['full', 'no-decor', 'photos-only']);
});

test('prepareCardSurfaceSnapshot no-decor strips non-photo elements and empty frames on target surface only', () => {
  const p = createProject({ occasionId: 'christmas' });
  const front = p.surfaces.find((s) => s.id === 'front')!;
  const back = p.surfaces.find((s) => s.id === 'back')!;
  const backCount = back.elements.length;

  // Fill the first photo slot on front; leave any others empty
  let filledOne = false;
  front.elements = front.elements.map((e) => {
    if (e.type === 'photo' && !filledOne) {
      filledOne = true;
      return { ...e, fill: fakeFill() };
    }
    return e;
  });

  const res = prepareCardSurfaceSnapshot(p, 'front', 'no-decor');
  assert.equal(res.crop, null);
  const resFront = res.project.surfaces.find((s) => s.id === 'front')!;
  const resBack = res.project.surfaces.find((s) => s.id === 'back')!;
  assert.equal(resFront.elements.length, 1);
  assert.equal(resFront.elements[0].type, 'photo');
  assert.equal(resBack.elements.length, backCount);
});

test('surfacePhotosBounds and photos-only compute tight union crop across filled & rotated photos', () => {
  const p = createProject({ occasionId: 'christmas', sizeId: '5x7', orientation: 'portrait' });
  const front = p.surfaces.find((s) => s.id === 'front')!;
  front.elements = [
    fakePhoto({ id: 'p1', slot: 0, x: 0.5, y: 0.5, w: 2, h: 2, fill: fakeFill('upload:a.jpg') }),
    fakePhoto({ id: 'p2', slot: 1, x: 2.5, y: 3.0, w: 2, h: 1.5, fill: fakeFill('upload:b.jpg') }),
    fakePhoto({ id: 'p3', slot: 2, x: 0.1, y: 5.5, w: 4, h: 1, fill: null }),
  ];

  const bounds = surfacePhotosBounds(p, 'front');
  assert.ok(bounds);
  assert.ok(Math.abs(bounds.x - 0.5) < 1e-6);
  assert.ok(Math.abs(bounds.y - 0.5) < 1e-6);
  assert.ok(Math.abs(bounds.w - 4.0) < 1e-6);
  assert.ok(Math.abs(bounds.h - 4.0) < 1e-6);

  const snap = prepareCardSurfaceSnapshot(p, 'front', 'photos-only');
  assert.ok(snap.crop);
  assert.equal(snap.project.surfaces.find((s) => s.id === 'front')!.elements.length, 2);

  // Page with no filled photos returns null bounds
  front.elements = [fakePhoto({ id: 'empty', slot: 0, x: 0, y: 0, w: 5, h: 7, fill: null })];
  assert.equal(surfacePhotosBounds(p, 'front'), null);
});

test('surfacePhotosBounds clamps rotated frames to card trim', () => {
  const p = createProject({ occasionId: 'christmas', sizeId: '5x7', orientation: 'portrait' });
  const front = p.surfaces.find((s) => s.id === 'front')!;
  front.elements = [fakePhoto({ id: 'rot', slot: 0, x: 0, y: 0, w: 5, h: 7, rotation: 15, fill: fakeFill() })];

  const bounds = surfacePhotosBounds(p, 'front');
  assert.ok(bounds);
  assert.equal(bounds.x, 0);
  assert.equal(bounds.y, 0);
  assert.equal(bounds.w, 5);
  assert.equal(bounds.h, 7);
});
