import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, sightSections, viewpoint } from "../alignment.js";
import { compareHeight, heightsCm, visibility } from "../tripod.js";

globalThis.Astronomy = Astronomy;
const metre = 180 / (Math.PI * 6371000);
const plan = {
  latitude: 60 * metre, longitude: 0, elevationM: 102, radiusKm: 1,
  target: "moon", mode: "center", sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
  offsetXDeg: 0, offsetYDeg: 1, toleranceDeg: 0.03,
};
const times = [0, 1, 2, 3].map(m => new Date(Date.UTC(2026, 11, 19, 20, m)));
const positions = [2.671, 2.432, 2.193, 1.382].map(altitude => ({ azimuth: 0, altitude, dist: 0.00257 }));
const heights = [0.25, 0.5, 0.75, 1.6];
function section(tripod, hill, error, cameraM) {
  const height = lat => Math.abs(lat / metre - 30) < 0.01 ? hill : 100;
  height.cameraM = cameraM;
  return viewpoint(plan, 0, 0, height, tripod, error);
}

test("60 m 앞 고정점과 중간 둔덕 사이 여유는 25 cm에서만 음수다", () => {
  const lines = [101.125, 101.250, 101.375, 101.800];
  for (const [i, m] of heights.entries()) {
    const site = section(m, 101.22);
    const [front] = sightSections(site, positions[i]);
    assert.ok(Math.abs(front.samples[1].line - lines[i]) < 0.001); // 구면과 평면 단면 차이
    assert.equal(site.foreground, i === 0 ? "가림" : "통과");
  }
});

test("둔덕이 낮으면 지상 높이에 따라 20:00부터 1분씩 최적 시각이 늦어진다", () => {
  for (const [i, m] of heights.entries()) {
    const site = section(m, 101.10);
    const { results, ranges } = compareHeight(plan, site, times, positions);
    assert.deepEqual(results, times.map((time, j) => alignment(plan, site, time, positions[j])));
    assert.deepEqual(ranges.map(({ start, best, end }) => [start, best, end]), [[i, i, i]]);
  }
});

test("직접 입력은 지상 높이를 더하지 않고 결측과 경계를 구분한다", () => {
  const direct = section(1.6, 101.22, 0.05, 100.5);
  const half = section(0.5, 101.22, 0.05);
  assert.equal(direct.eye, half.eye);
  assert.deepEqual(direct.trace, half.trace);
  assert.equal(half.trace.range, "경계");
  const missing = section(0.5, NaN);
  const result = alignment(plan, missing, times[1], positions[1]);
  assert.match(visibility(plan, missing, result), /전경 미확인 · 천체 미확인/);
  const blocked = section(0.25, 101.22);
  assert.match(visibility(plan, blocked, alignment(plan, blocked, times[0], positions[0])), /전경 가림 · 천체 통과/);
});

test("낮은 구도만 범위를 제한하고 장비 한계 사이의 실제 표본만 남긴다", () => {
  const range = { start: 25, end: 75, step: 25 };
  assert.deepEqual(heightsCm(range), [25, 50, 75]);
  assert.deepEqual(heightsCm({ ...range, min: 50 }), [50, 75]);
  assert.deepEqual(heightsCm({ ...range, step: 12, min: 30, max: 50 }), [37, 49]);
  assert.deepEqual(heightsCm({ ...range, start: 75 }), [75]);
  for (const change of [{ start: NaN }, { start: 24 }, { end: 76 }, { start: 55, end: 40 },
    { step: 0 }, { step: -1 }, { min: 70, max: 60 }]) {
    assert.throws(() => heightsCm({ ...range, ...change }), RangeError);
  }
  for (const m of [0.24, 0.76]) assert.equal(section(m, 101.22).eye, 100 + m);
});
