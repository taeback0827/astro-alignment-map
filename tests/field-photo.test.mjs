import test from "node:test";
import assert from "node:assert/strict";
import { fitPhoto, photoHullContains, photoRay, projectPhoto, validatePhoto } from "../field-photo.js";

// 초점거리 2000 px, 오른쪽·아래·앞 → 동·북·상 회전 행렬
// [0.8,-0.6,0; 0.168,0.224,0.96; -0.576,-0.768,0.28]로 따로 계산한 방향.
const camera = { width: 1200, height: 800, sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 60 };
const controls = [
  { x: 180, y: 140, az: 354.2615380354, alt: 29.0905119258 },
  { x: 1020, y: 140, az: 14.2849031144, alt: 14.5561079954 },
  { x: 1020, y: 660, az: 5.0209036939, alt: 3.2947770113 },
  { x: 180, y: 660, az: 345.5382810889, alt: 16.9978450620 },
];
const fifth = { x: 780, y: 470, az: 2.9700770496, alt: 11.5573124786 };

test("북쪽을 가로지르는 기울어진 원본에서 검사점은 보정 회전에 영향을 주지 않는다", () => {
  const fit = fitPhoto(camera, controls);
  assert.ok(fit.quality);
  const offset = validatePhoto(fit, { ...fifth, x: 800 }, 2);
  assert.ok(Math.abs(offset.px - 20) < 1e-6);
  assert.ok(Math.abs(offset.angleDeg - 0.5674873193) < 1e-8);
  assert.ok(offset.allowanceDeg > offset.angleDeg);
  assert.equal(offset.quality, false);
  const exact = validatePhoto(fit, fifth);
  assert.ok(exact.quality && exact.px < 1e-5);
  const ray = photoRay(fit, fifth.x, fifth.y);
  assert.ok(Math.abs(ray.az - fifth.az) < 1e-8 && Math.abs(ray.alt - fifth.alt) < 1e-8);
  assert.equal(projectPhoto(fit, { az: 180, alt: -16 }), null);
  assert.equal(photoHullContains(fit, 780, 470), true);
  assert.equal(photoHullContains(fit, 1150, 470), false);
});

test("기준점 부족·중복·편중·일직선과 잘못된 기록 영역에서는 선택을 보류한다", () => {
  assert.equal(fitPhoto(camera, controls.slice(1)), null);
  assert.equal(fitPhoto(camera, [...controls, controls[0]]), null);
  assert.equal(fitPhoto(camera, controls.map(p => ({ ...p, x: p.x / 2 }))), null);
  assert.equal(fitPhoto(camera, controls.map((p, i) => ({ ...p, x: 120 + 300 * i, y: 100 + 200 * i }))), null);
  assert.equal(fitPhoto({ ...camera, height: 600 }, controls), null);
  assert.equal(fitPhoto({ ...camera, focalLengthMm: 0 }, controls), null);
  assert.equal(fitPhoto(camera, [...controls, { ...fifth, alt: NaN }]), null);
  const fit = fitPhoto(camera, controls);
  assert.equal(validatePhoto(fit, { ...controls[0], x: 260 }), null);
  assert.equal(validatePhoto(fit, { ...fifth, x: -1 }), null);
});

test("좌우를 뒤집거나 기준점 하나를 잘못 짝지으면 정밀 보정으로 채택하지 않는다", () => {
  const mirror = fitPhoto(camera, controls.map(p => ({ ...p, x: camera.width - p.x })));
  assert.ok(!mirror || !mirror.quality);
  const bad = fitPhoto(camera, [{ ...controls[0], x: 250 }, ...controls.slice(1)]);
  assert.equal(bad.quality, false);
  assert.ok(bad.maxResidualPx > 30);
});
