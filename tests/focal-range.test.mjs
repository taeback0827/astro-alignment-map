import test from "node:test";
import assert from "node:assert/strict";
import { focalRange } from "../focal-range.js";

const plan = { sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200 };
const scene = {
  anchor: { az: 0, alt: 0 },
  result: { azimuth: 0, altitude: 0, radiusDeg: 0.2694 },
  points: [{ name: "첨탑", az: 4, alt: 0 }],
};
const lenses = [180, 200, 220].map(focal => ({ name: String(focal), camera: { focal } }));
const limits = { margin: 0.1, diameter: 0.05, lenses };

test("가로 36 mm, 달 0.5388°, 오른쪽 4° 첨탑: 5%는 200 mm만, 6%는 불가능", () => {
  const fit = focalRange(plan, scene, limits);
  assert.ok(Math.abs(fit.min - 191.4) < 0.1);
  assert.ok(Math.abs(fit.max - 205.9) < 0.1);
  assert.match(fit.reason, /첨탑.*오른쪽/);
  assert.deepEqual(fit.matches.map(m => m.name), ["200"]);
  const larger = focalRange(plan, scene, { ...limits, diameter: 0.06 });
  assert.ok(Math.abs(larger.min - 229.7) < 0.1);
  assert.equal(larger.state, "불가능");
  assert.deepEqual(larger.matches, []);
});

test("줌의 교집합과 실측 단렌즈를 검사하고 장비가 없어도 범위를 유지한다", () => {
  const zoom = { name: "망원", camera: { focal: 180 }, zoom: [100, 202] };
  const prime = { name: "실측", camera: { focal: 220, calibrated: 200 } };
  const fit = focalRange(plan, scene, { ...limits, lenses: [zoom, prime] });
  assert.deepEqual(fit.matches, [{ name: "망원", min: fit.min, max: 202 },
    { name: "실측", min: 200, max: 200 }]);
  const empty = focalRange(plan, scene, { ...limits, lenses: [] });
  assert.equal(empty.state, "가능");
  assert.deepEqual(empty.matches, []);
});

test("광축·회전 고정, 높이 미확인과 카메라 뒤쪽을 구분한다", () => {
  const rotated = focalRange({ ...plan, rollDeg: 90 }, scene, limits);
  assert.ok(Math.abs(rotated.max - 137.29) < 0.1);
  const offset = focalRange({ ...plan, frameX: 75 }, { ...scene, points: [] }, limits);
  // 현재 200 mm에서 중심 오른쪽 9 mm. 달 오른쪽 끝이 14.4 mm에 닿을 때까지.
  const edge = Math.atan(9 / 200) + 0.2694 * Math.PI / 180;
  assert.ok(Math.abs(offset.max - 14.4 / Math.tan(edge)) < 1e-8);
  const withPoint = point => focalRange(plan, { ...scene, points: [point] }, limits);
  assert.equal(withPoint({ name: "높이 누락", az: 4 }).state, "미확인");
  assert.equal(withPoint({ name: "뒤", az: 180, alt: 0 }).state, "불가능");
});
