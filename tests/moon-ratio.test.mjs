import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, viewpoint } from "../alignment.js";
import { ratioPoint, moonRatio } from "../moon-ratio.js";

globalThis.Astronomy = Astronomy;
const plan = {
  target: "moon", mode: "center", moonCriterion: "center", radiusKm: 10,
  focalLengthMm: 100, sensorWidthMm: 36, sensorHeightMm: 24,
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.1,
};
const time = new Date("2026-12-19T15:41:00Z");
const left = { latitude: 0, longitude: -5 / 111319.49, elevationM: 1.6 };
const right = { ...left, longitude: -left.longitude };
const camera = distance => viewpoint({ ...plan, ...left }, -distance / 110574.28, 0, () => 0);
const disk = { radiusDeg: .2694, frame: "화면 안" };

test("10 m eave at 1 and 2 km, fixed 0.5388 degree disk, 100 and 200 mm", () => {
  for (const distance of [1000, 2000]) {
    const a = camera(distance), b = ratioPoint(right, a);
    assert.ok(a.az > 359 && b.az < 1);
    const [short, long] = [100, 200].map(focalLengthMm =>
      moonRatio({ ...plan, focalLengthMm }, a, disk, a, b, 1, .1));
    assert.ok(Math.abs(short.angle - 2 * Math.atan(5 / distance) * 180 / Math.PI) < 1e-5);
    assert.equal(short.ratio.toFixed(2), distance === 1000 ? "1.06" : "0.53");
    assert.equal(short.within, distance === 1000);
    assert.equal(short.ratio, long.ratio);
    assert.equal(short.frame, "모두 포함");
  }
});

test("oblique sightlines, elevation, blocked point and missing height", () => {
  const a = camera(1000);
  const b = ratioPoint({ ...right, longitude: left.longitude * 2, latitude: 1000 / 110574.28, elevationM: 21.6 }, a);
  const r = moonRatio(plan, a, disk, a, { ...b, foreground: "가림" }, 1, .1);
  assert.ok(Math.abs(r.angle - .5684) < .001);
  assert.equal(r.states[1], "가림");
  const missing = ratioPoint({ ...right, elevationM: null }, a);
  const unknown = moonRatio(plan, a, disk, a, missing, 1, .1);
  assert.equal(unknown.states[1], "높이 누락");
  assert.equal(unknown.within, undefined);
  assert.equal(moonRatio(plan, a, {}, a, b, 1, .1).ratio, undefined);
});

test("topocentric diameter changes by site and time, framing independent of size", () => {
  const a = camera(1000), b = ratioPoint(right, a);
  const now = alignment(plan, a, time);
  assert.notEqual(now.radiusDeg, alignment(plan, camera(2000), time).radiusDeg);
  assert.notEqual(now.radiusDeg, alignment(plan, a, new Date(+time + 60000)).radiusDeg);
  const cropped = moonRatio({ ...plan, focalLengthMm: 2000 }, a, disk, a, b, 1, .1);
  assert.equal(cropped.within, true);
  assert.equal(cropped.frame, "B 화면 밖");
  const clipped = moonRatio(plan, a, { ...disk, frame: "원반 일부 잘림" }, a, b, cropped.ratio, 0);
  assert.equal(clipped.within, true);
  assert.match(clipped.frame, /잘림/);
});
