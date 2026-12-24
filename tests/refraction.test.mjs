import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { compareMoon, localMinutes, moonRefraction } from "../alignment.mjs";
import { pointGeometry } from "../alignment.js";
import { contactComparison } from "../refraction.js";

globalThis.Astronomy = Astronomy;
const plan = {
  target: "moon", mode: "center", moonCriterion: "center", cameraM: 50, radiusKm: 30,
  latitude: 35.36, longitude: 138.73, elevationM: 200,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.02,
};
const weather = { pressure: 1010, temperature: 10 };

test("전경 +1°와 달 +0.90°에서 시험 보정 +0.10°는 달 중심에만 적용된다", () => {
  const site = Object.freeze({ az: 180, alt: 1 });
  const moon = Object.freeze({ azimuth: 180, altitude: 0.90, dist: 0.00257 });
  const evaluate = position => pointGeometry(plan, site, position);
  const original = evaluate(moon);
  const { before, after } = compareMoon(moon, evaluate, 0.10);
  assert.deepEqual(before, original);
  assert.equal(before.error, undefined);
  assert.ok(Math.abs(before.result.y + 0.10) < 1e-10);
  assert.ok(after.error < 1e-10);
  assert.equal(after.result.radiusDeg, before.result.radiusDeg);
  assert.deepEqual(compareMoon(moon, evaluate, 0).after, original);
  assert.equal(compareMoon(moon, evaluate, null).after, null);
});

test("표준 대기에서 지평선 보정은 약 29분각이며 적용 범위 밖은 미확인이다", () => {
  assert.ok(Math.abs(moonRefraction(0, weather) * 60 - 29) < 0.1);
  assert.ok(moonRefraction(15, weather) > 0);
  assert.ok(moonRefraction(1, { ...weather, pressure: 800 }) < moonRefraction(1, weather));
  assert.ok(moonRefraction(1, { ...weather, temperature: -5 }) > moonRefraction(1, weather));
  for (const altitude of [-0.001, 15.001, NaN, Infinity]) assert.equal(moonRefraction(altitude, weather), null);
  for (const change of [{ pressure: 0 }, { pressure: 1101 }, { pressure: NaN },
    { temperature: -81 }, { temperature: 61 }, { temperature: null }])
    assert.equal(moonRefraction(1, { ...weather, ...change }), null);
});

test("같은 고정점에서 분 사이의 아래 끝 접촉과 보정 미확인을 구별한다", () => {
  const rows = localMinutes("2026-12-20", "Asia/Tokyo");
  const pin = [35.31280029, 138.91397408];
  const lower = { ...plan, moonCriterion: "lower", contactToleranceDeg: 0.02 };
  const compare = weather => contactComparison(lower, pin, { rows, index: 124, weather });
  const raw = compare({ pressure: NaN, temperature: 10 });
  assert.equal(raw.after.checked.length, 0);
  assert.equal(raw.changed, false);
  const result = compare(weather);
  assert.deepEqual(result.before, raw.before);
  assert.equal(result.changed, true);
  assert.equal(result.before.windows.length, 1);
  const [window] = result.before.windows;
  assert.ok(window.start < 300 && window.end > 300 && window.end - window.start < 15);
  assert.equal(result.after.windows.length, 0);
  assert.ok(result.after.checked.length > 0 && result.after.missing.length > 0);
  assert.equal(result.label(300), "02:04:00");
  assert.equal(contactComparison(lower, [0, 0], { rows, index: 124, weather }), null);
});
