import test from "node:test";
import assert from "node:assert/strict";
import { framing } from "../alignment.mjs";
import { actualFocal, measuredFocal, recording } from "../equipment.js";

test("전체·환산·중앙 기록은 같은 실제 화각을 한 번만 적용한다", () => {
  const full = { width: 36, height: 24, focal: 300 };
  const small = { width: 24, height: 16, focal: 200 };
  const converted = actualFocal(300, recording(small));
  assert.equal(converted, 200);
  for (const camera of [full, small, { ...small, focal: converted },
    { ...full, focal: 200, crop: { width: 24, height: 16 } }]) {
    const plan = recording(camera);
    const [x, y] = framing(plan).offsets(plan.sensorWidthMm / 2, -plan.sensorHeightMm / 2);
    assert.ok(Math.abs(2 * x - 6.87) < 0.005);
    assert.ok(Math.abs(2 * y - 4.58) < 0.005);
  }
});

test("정사각형 기록에서는 대각선만 같고 가로와 세로 화각은 서로 같다", () => {
  const sensor = recording({ width: 24, height: 24, focal: 200 });
  const focal = actualFocal(300, sensor);
  const [x, y] = framing({ ...sensor, focalLengthMm: focal }).offsets(12, -12);
  assert.equal(x, y);
  assert.ok(2 * x < 6.87 && 2 * y > 4.58);
  assert.ok(Math.abs(Math.SQRT2 * 24 / focal - Math.hypot(36, 24) / 300) < 1e-12);
});

test("실측 보정과 기록 영역은 원래 렌즈를 덮어쓰지 않는다", () => {
  const camera = { width: 36, height: 24, focal: 200, crop: { width: 24, height: 16 } };
  const calibrated = measuredFocal(24, 1000, 100);
  const adjusted = recording({ ...camera, calibrated });
  assert.equal(adjusted.focalLengthMm, 240);
  assert.equal(adjusted.camera.focal, 200);
  assert.equal(recording(camera).focalLengthMm, 200);
  for (const n of [NaN, Infinity, 0, -1]) {
    assert.equal(measuredFocal(24, n, 100), null);
    assert.equal(measuredFocal(24, 1000, n), null);
  }
  for (const crop of [{ width: 37, height: 16 }, { width: 24, height: 25 }, { width: 24 }])
    assert.equal(recording({ ...camera, crop }), null);
});
