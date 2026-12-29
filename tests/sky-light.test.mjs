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
  const wrapped = new Map();
  return new Proxy(real, {
    get(target, key) {
      const value = target[key];
      if ((key === "MoonPhase" || key === "Equator" || key === "Horizon") && typeof value === "function") {
        if (!wrapped.has(key)) {
          const fn = (...args) => {
            counter[key] = (counter[key] ?? 0) + 1;
            return value.apply(target, args);
          };
          wrapped.set(key, fn);
        }
        return wrapped.get(key);
      }
      return value;
    },
  });
}

function expectedLight(date) {
  const moon = bodyPosition(Astronomy.Body.Moon, site, date);
  return moonLight(moon, bodyPosition(Astronomy.Body.Sun, site, date), Astronomy.MoonPhase(date));
}

test("달 위치와 밝기는 같은 값을 내고 표시할 때만 태양·위상을 계산한다", () => {
  const real = Astronomy;
  try {
    for (const date of dates) {
      const expected = expectedLight(date);
      const counts = {};
      globalThis.Astronomy = countingAstronomy(counts);
      const position = skyPosition(plan, site, date);
      assert.equal(counts.MoonPhase ?? 0, 0);
      assert.equal(counts.Equator ?? 0, 1);
      assert.equal(counts.Horizon ?? 0, 1);
      const light = position.light;
      assert.equal(counts.MoonPhase, 1);
      assert.equal(counts.Equator, 2);
      assert.equal(counts.Horizon, 2);
      assert.equal(position.light, light);
      assert.deepEqual(light, expected);

      const again = skyPosition(plan, site, new Date(date.getTime()));
      again.light;
      assert.equal(counts.MoonPhase, 1);
      assert.deepEqual(again.light, expected);
      skyPosition(plan, site, new Date(date.getTime() + 1000)).light;
      assert.equal(counts.MoonPhase, 2);
    }
    globalThis.Astronomy = real;
    const date = dates[0];
    const astroTime = Astronomy.MakeTime(date);
    assert.deepEqual(skyPosition(plan, site, astroTime).light, expectedLight(astroTime));
    assert.deepEqual(skyPosition(plan, site, 9500).light, expectedLight(9500));

    const first = skyPosition(plan, site, date).light;
    const originalMoonPhase = Astronomy.MoonPhase;
    try {
      Astronomy.MoonPhase = () => 270;
      const moon = bodyPosition(Astronomy.Body.Moon, site, date);
      assert.deepEqual(skyPosition(plan, site, date).light, moonLight(moon, bodyPosition(Astronomy.Body.Sun, site, date), 270));
      assert.deepEqual(skyPosition(plan, site, date).light.trend, "waning");
    } finally {
      Astronomy.MoonPhase = originalMoonPhase;
    }
    assert.deepEqual(skyPosition(plan, site, date).light, first);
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
    assert.deepEqual(noFilter.light, eager.light);
    assert.equal(counts.MoonPhase, 1);
    const filter = { phaseFilter: { min: 0, max: 100, trend: "waxing" } };
    const filtered = pointGeometry({ ...plan, ...filter }, site, lazy).result;
    assert.equal(filtered.phaseExcluded, false);
    assert.deepEqual(filtered.light, eager.light);
    const eagerFiltered = pointGeometry({ ...plan, ...filter }, site, eager).result;
    assert.deepEqual(JSON.parse(JSON.stringify(filtered)), JSON.parse(JSON.stringify(eagerFiltered)));
  } finally {
    globalThis.Astronomy = real;
  }
});

test("같은 계획의 구도 행렬은 재사용하고 여섯 필드가 바뀌면 다시 계산한다", () => {
  const p = { ...plan, frameX: 40, frameY: 60, sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, rollDeg: 0 };
  const base = framing(p);
  assert.equal(framing(p), base);
  const baseProjection = base.project(10, 10);
  const baseOffsets = base.offsets(10, 10);
  const fresh = framing({ ...p });
  assert.deepEqual(fresh.project(10, 10), baseProjection);
  assert.deepEqual(fresh.offsets(10, 10), baseOffsets);

  p.rollDeg = -0;
  const negativeZero = framing(p);
  assert.notEqual(negativeZero, base);
  assert.ok(Object.is(negativeZero.sr, -0));
  assert.ok(Object.is(framing({ ...p }).sr, -0));
  p.rollDeg = 0;
  assert.deepEqual(framing(p).project(10, 10), baseProjection);

  for (const [field, value] of [["frameX", 30], ["frameY", 70], ["sensorWidthMm", 24],
    ["sensorHeightMm", 16], ["focalLengthMm", 100], ["rollDeg", 12]]) {
    const before = framing(p);
    const beforeProjection = before.project(10, 10);
    p[field] = value;
    const after = framing(p);
    assert.notEqual(after, before, field);
    assert.notDeepEqual(after.project(10, 10), beforeProjection, field);
    const reference = framing({ ...p });
    assert.deepEqual(after.project(10, 10), reference.project(10, 10), field);
    assert.deepEqual(after.offsets(10, 10), reference.offsets(10, 10), field);
    p[field] = { frameX: 40, frameY: 60, sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, rollDeg: 0 }[field];
    assert.deepEqual(framing(p).project(10, 10), baseProjection, field);
  }
});
