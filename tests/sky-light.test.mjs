import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { bodyPosition, moonLight, pointGeometry, skyPosition } from "../alignment.js";
import { framing } from "../alignment.mjs";

globalThis.Astronomy = Astronomy;

const plan = {
  target: "moon", mode: "center", moonCriterion: "center", cameraM: 50, radiusKm: 30,
  latitude: 35.36, longitude: 138.73, elevationM: 200,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.02,
};
const site = Object.freeze({ az: 180, alt: 1, observer: new Astronomy.Observer(35.36, 138.73, 200) });
const dates = [new Date("2026-12-19T15:41:00Z"), new Date("2026-12-20T03:10:00Z")];

function countingAstronomy(counter) {
  const real = Astronomy;
  return new Proxy(real, {
    get(target, key) {
      const value = target[key];
      if ((key === "MoonPhase" || key === "Equator" || key === "Horizon") && typeof value === "function") {
        return (...args) => {
          counter[key] = (counter[key] ?? 0) + 1;
          return value.apply(target, args);
        };
      }
      return value;
    },
  });
}

test("달 위치와 밝기는 같은 값을 내고 표시할 때만 태양·위상을 계산한다", () => {
  const real = Astronomy;
  try {
    for (const date of dates) {
      const expectedMoon = bodyPosition(Astronomy.Body.Moon, site, date, plan);
      const expectedLight = moonLight(expectedMoon, bodyPosition(Astronomy.Body.Sun, site, date), Astronomy.MoonPhase(date));
      const counts = {};
      globalThis.Astronomy = countingAstronomy(counts);
      const position = skyPosition(plan, site, date);
      assert.equal(counts.MoonPhase ?? 0, 0);
      assert.equal(counts.Equator ?? 0, 1);
      assert.equal(counts.Horizon ?? 0, 1);
      assert.equal(position.azimuth, expectedMoon.azimuth);
      assert.equal(position.altitude, expectedMoon.altitude);
      assert.equal(position.dist, expectedMoon.dist);
      const light = position.light;
      assert.equal(counts.MoonPhase, 1);
      assert.equal(counts.Equator, 2);
      assert.equal(counts.Horizon, 2);
      assert.equal(position.light, light);
      assert.deepEqual(light, expectedLight);

      const again = skyPosition(plan, site, new Date(date.getTime()));
      again.light;
      assert.equal(counts.MoonPhase, 1);
      skyPosition(plan, site, new Date(date.getTime() + 1000)).light;
      assert.equal(counts.MoonPhase, 2);
    }
  } finally {
    globalThis.Astronomy = real;
  }
});

test("점 구도는 밝기를 읽지 않고 네이티브 조회 없이 같은 결과를 낸다", () => {
  const date = dates[0];
  const real = Astronomy;
  try {
    const moon = bodyPosition(Astronomy.Body.Moon, site, date);
    const eager = { ...moon, light: moonLight(moon, bodyPosition(Astronomy.Body.Sun, site, date), Astronomy.MoonPhase(date)) };
    const eagerResult = pointGeometry(plan, site, eager).result;
    const eagerJSON = JSON.parse(JSON.stringify(eagerResult));
    const counts = {};
    globalThis.Astronomy = countingAstronomy(counts);
    const lazy = skyPosition(plan, site, date);
    const noFilter = pointGeometry(plan, site, lazy).result;
    assert.equal(counts.MoonPhase ?? 0, 0);
    assert.equal(counts.Equator ?? 0, 1);
    assert.equal(counts.Horizon ?? 0, 1);
    assert.equal(typeof Object.getOwnPropertyDescriptor(noFilter, "light").get, "function");
    for (const key of Object.keys(eagerJSON)) {
      if (key === "light") continue;
      assert.deepEqual(noFilter[key], eagerJSON[key], key);
    }
    const filter = { phaseFilter: { min: 0, max: 100, trend: "waxing" } };
    const filtered = pointGeometry({ ...plan, ...filter }, site, lazy).result;
    assert.equal(counts.MoonPhase, 1);
    assert.equal(filtered.phaseExcluded, false);
    assert.deepEqual(JSON.parse(JSON.stringify({ ...filtered, light: lazy.light })), JSON.parse(JSON.stringify(pointGeometry({ ...plan, ...filter }, site, eager).result)));
  } finally {
    globalThis.Astronomy = real;
  }
});

test("같은 계획의 구도 행렬은 재사용하고 필드가 바뀌면 다시 계산한다", () => {
  const lens = framing(plan);
  assert.equal(framing(plan), lens);
  const fresh = framing({ ...plan });
  for (const [x, y] of [[0, 0], [12, -8], [-20, 5]]) {
    assert.deepEqual(lens.project(x, y), fresh.project(x, y));
    assert.deepEqual(lens.offsets(x, y), fresh.offsets(x, y));
  }
  const original = lens.project(10, 10);
  plan.rollDeg = 12;
  const rolled = framing(plan);
  assert.notEqual(rolled, lens);
  assert.deepEqual(rolled.project(10, 10), framing({ ...plan, rollDeg: 12 }).project(10, 10));
  assert.notDeepEqual(rolled.project(10, 10), original);
  delete plan.rollDeg;
  assert.deepEqual(framing(plan).project(10, 10), original);
  const refocused = framing({ ...plan, focalLengthMm: 300 });
  assert.deepEqual(refocused.offsets(10, 10), framing({ ...plan, focalLengthMm: 300 }).offsets(10, 10));
  assert.notDeepEqual(refocused.project(10, 10), original);
});
