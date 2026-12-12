import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { skyConditions, skyRanges } from "../m31-sky.js";

globalThis.Astronomy = Astronomy;
Astronomy.DefineStar(Astronomy.Body.Star1, 42 / 60 + 44.330 / 3600, 41 + 16 / 60 + 7.50 / 3600, 2500000);
const limits = { sun: -18, illuminated: 30, separation: 40 };
const good = { sun: -19, moon: 10, illuminated: 25, separation: 45 };

test("정렬된 분만 조건별로 묶고 필터를 끄면 원래 두 구간을 복원한다", () => {
  const ranges = [{ start: 0, end: 4 }, { start: 6, end: 7 }];
  const samples = [good, { ...good, sun: -17 }, { ...good, separation: 20 },
    { ...good, illuminated: 31, terrain: "가림" }, { sun: -19, moon: -1 },
    null, { ...limits, moon: 0 }, { ...good, separation: NaN }];
  assert.deepEqual(skyRanges(ranges, i => samples[i], limits).map(r => r.reason),
    ["통과", "태양 고도 초과", "각거리 부족", "달 밝은 면적 초과", "통과", "통과", "미확인"]);
  assert.deepEqual(skyRanges(ranges, i => samples[i], null), ranges);
});

test("지평선 위의 달은 가려져도 두 조건을 적용하고 자료 누락을 통과로 보지 않는다", () => {
  const samples = [{ ...good, moon: 0, separation: 39, illuminated: 31, terrain: "가림" },
    {}, { ...good, moon: undefined }, { ...good, sun: null }, good, good];
  assert.deepEqual(skyRanges([{ start: 0, end: 5 }], i => samples[i], limits), [
    { start: 0, end: 0, reason: "달 밝은 면적 초과 · 각거리 부족" },
    { start: 1, end: 3, reason: "미확인" },
    { start: 4, end: 5, reason: "통과" },
  ]);
});

test("같은 시각에도 촬영지에 따라 고도와 달 시차가 달라지고 높은 능선은 달을 가린다", () => {
  const time = new Date("2026-12-19T09:00:00Z");
  const observer = new Astronomy.Observer(35, 139, 0);
  const east = skyConditions({ observer, lat: 35, lon: 139, eye: 0, distance: 1000, height: () => 5000 }, time);
  const west = skyConditions({ observer: new Astronomy.Observer(-35, -41, 0) }, time);
  assert.ok(east.sun < 0 && west.sun > 0);
  assert.ok(east.moon > 0 && west.moon < 0);
  assert.equal(east.terrain, "가림");
  assert.ok(Math.abs(east.separation - west.separation) > 0.01);
  assert.ok(east.illuminated > 50 && east.illuminated < 90);
  assert.deepEqual(skyConditions({}, time), {});
});
