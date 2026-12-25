import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
globalThis.Astronomy = Astronomy;

import { secondaryForeground } from "../secondary.js";
import { viewpoint, alignment } from "../alignment.js";
import { foregroundAngles, framing } from "../alignment.mjs";
import { project } from "../silhouette.js";
import { fujiBuildings } from "../fuji-buildings.js";

const rad = Math.PI / 180;
const BOX = [.00027, .0043, .00036, .0046];
const RING = [[.00027, .0043], [.00036, .0043], [.00036, .0046], [.00027, .0046], [.00027, .0043]];

function makePlan(extra = {}) {
  return {
    target: "moon", latitude: 0.009, longitude: 0, elevationM: 11.6, radiusKm: 2,
    sensorWidthMm: 200 * Math.tan(5 * rad), sensorHeightMm: 12, focalLengthMm: 100,
    mode: "center", offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.1, moonCriterion: "center",
    ...extra,
  };
}

function pointAt(angle, elevationM = 11.6, extra = {}) {
  return {
    latitude: .009,
    longitude: .009 * .99330562 * Math.tan(angle * rad),
    elevationM,
    ...extra,
  };
}

async function buildingModel(h) {
  const model = await fujiBuildings({
    zones: [{ bbox: [-1, -1, 1, 1] }],
    manifest: { buildings: { tiles: 1 } },
    readBuildingIndex: () => ({
      fields: "x,y,zone_mask,features,west,south,east,north".split(","),
      tiles: [[0, 0, 1, 1, ...BOX]],
    }),
    readBuildings: () => ({
      type: "FeatureCollection",
      features: [{
        id: 71, properties: { h_m: h },
        geometry: { type: "Polygon", coordinates: [RING] },
      }],
    }),
  }, undefined, () => assert.fail("building model failed"), (s, a, l, v) => v(0, l, 0));
  return model;
}

async function frame(planOverride = {}, h = 1) {
  const plan = makePlan(planOverride);
  const model = await buildingModel(h);
  const ground = Object.assign(() => 0, { fujiRay: model.ray });
  const site = viewpoint(plan, 0, 0, ground);
  // A의 시선은 B 앞 건물 타일을 지나지 않는다. B의 첫 시선으로 요청한 뒤 읽는다.
  const initial = secondaryForeground(plan, { site, passed: true }, pointAt(4));
  assert.equal(initial.state, "자료 부족");
  assert.equal(initial.together, false);
  await model.worker();
  const moon = {
    azimuth: site.az, altitude: site.alt,
    dist: 1737.4 / Math.sin(.25 * rad) / Astronomy.KM_PER_AU,
  };
  const when = new Date("2026-12-19T15:41Z");
  const check = () => alignment(plan, site, when, moon);
  return { plan, model, ground, site, moon, when, a: check(), check };
}

function expectedProjection(plan, site, point) {
  const angles = foregroundAngles(point, site.lat, site.lon, site.eye);
  assert.ok([angles.bearing, angles.altitude].every(Number.isFinite));
  const uv = project(site, { az: angles.bearing, alt: angles.altitude },
    plan.focalLengthMm, framing(plan));
  assert.ok(uv && uv.every(Number.isFinite));
  const width = plan.sensorWidthMm, height = plan.sensorHeightMm;
  const tolerance = plan.focalLengthMm * 1e-7 * rad;
  const inside = Math.abs(uv[0]) <= width / 2 + tolerance &&
    Math.abs(uv[1]) <= height / 2 + tolerance;
  const x = 50 + 100 * Math.max(-width / 2, Math.min(width / 2, uv[0])) / width;
  const y = 50 + 100 * Math.max(-height / 2, Math.min(height / 2, uv[1])) / height;
  return { x, y, inside };
}

function independentState(plan, site, ground, point) {
  const target = viewpoint({
    ...plan, radiusKm: Infinity,
    latitude: point.latitude, longitude: point.longitude, elevationM: point.elevationM,
  }, site.lat, site.lon, ground);
  return target.foreground === "통과" ? "통과" :
    target.foreground === "가림" ? "가림" : "자료 부족";
}

test("fixture cases match actual alignment, building geometry, and projection", async () => {
  for (const [angle, h, expected] of [[4, 1, "통과"], [6, 1, "화면 밖"], [4, 30, "가림"], [4, null, "자료 부족"]]) {
    const f = await frame({}, h);
    assert.equal(f.a.state, "전경 겹침");
    assert.equal(f.a.error, 0);
    const point = pointAt(angle);
    const result = secondaryForeground(f.plan, { site: f.site, passed: Number.isFinite(f.a.error) }, point);
    assert.equal(result.state, expected);
    assert.equal(result.together, h === 1 && angle === 4);
    assert.equal(f.check().state, f.a.state, "A alignment verdict must not change");
    assert.equal(f.check().error, f.a.error);

    if (expected === "화면 밖") {
      assert.equal(result.x, undefined);
      assert.equal(result.y, undefined);
    } else {
      const expectedState = independentState(f.plan, f.site, f.ground, point);
      assert.equal(expectedState, expected === "통과" ? "통과" : expected === "가림" ? "가림" : "자료 부족");
      const projected = expectedProjection(f.plan, f.site, point);
      assert.equal(projected.inside, true);
      assert.ok(Math.abs(result.x - projected.x) < 1e-9);
      assert.ok(Math.abs(result.y - projected.y) < 1e-9);
    }
  }
  // Fixture anchor values stay on the real projection from the building model.
  const f = await frame({}, 1);
  const b = secondaryForeground(f.plan, { site: f.site, passed: true }, pointAt(4));
  assert.ok(Math.abs(b.x - 89.9613691809284) < 1e-9);
  assert.ok(Math.abs(b.y - 50.000317860035494) < 1e-9);
});

test("screen edge ±5 degrees is included and beyond is outside", async () => {
  const f = await frame({}, 1);
  const primary = { site: f.site, passed: true };
  for (const [angle, edgeX] of [[5, 100], [-5, 0]]) {
    const point = pointAt(angle);
    // 수평 광축에서 실제 방위와 정확히 5° 차이가 나도록 한다.
    const { bearing } = foregroundAngles(point, 0, 0, f.site.eye);
    const site = { ...f.site, alt: 0, az: bearing - angle };
    const result = secondaryForeground(f.plan, { site, passed: true }, point);
    assert.equal(result.state, "통과");
    assert.equal(result.together, true);
    const projected = expectedProjection(f.plan, site, point);
    assert.equal(projected.inside, true);
    assert.ok(Math.abs(result.x - edgeX) < 1e-6, `angle ${angle} x=${result.x}`);
    assert.ok(Math.abs(result.y - projected.y) < 1e-9);
  }
  for (const angle of [5.1, -5.1]) {
    const point = pointAt(angle);
    const result = secondaryForeground(f.plan, primary, point);
    assert.equal(result.state, "화면 밖");
    assert.equal(result.together, false);
    assert.equal(result.x, undefined);
    assert.equal(result.y, undefined);
    assert.equal(expectedProjection(f.plan, f.site, point).inside, false);
  }
});

test("roll and off-center frame follow the actual lens projection", async () => {
  const base = await frame({}, 1);
  const point = pointAt(4);
  const normal = secondaryForeground(base.plan, { site: base.site, passed: true }, point);
  assert.equal(normal.state, "통과");

  const rolled = await frame({ rollDeg: 25, frameX: 30, frameY: 70 }, 1);
  const result = secondaryForeground(rolled.plan, {
    site: rolled.site, passed: Number.isFinite(rolled.a.error),
  }, point);
  assert.equal(result.state, "통과");
  assert.equal(result.together, Number.isFinite(rolled.a.error));
  const projected = expectedProjection(rolled.plan, rolled.site, point);
  assert.equal(projected.inside, true);
  assert.ok(Math.abs(result.x - projected.x) < 1e-9);
  assert.ok(Math.abs(result.y - projected.y) < 1e-9);
  assert.ok(result.x >= 0 && result.x <= 100 && result.y >= 0 && result.y <= 100);
  assert.ok(Math.abs(result.x - normal.x) > 1e-6 || Math.abs(result.y - normal.y) > 1e-6);
});

test("A failure leaves B visibility computed but together false", async () => {
  const f = await frame({}, 1);
  const point = pointAt(4);
  const result = secondaryForeground(f.plan, { site: f.site, passed: false }, point);
  assert.equal(result.state, "통과");
  assert.equal(result.together, false);
  assert.ok(Number.isFinite(result.x) && Number.isFinite(result.y));

  const noPrimaryVerdict = secondaryForeground(f.plan, { site: f.site }, point);
  assert.deepEqual(noPrimaryVerdict, result);

  const failedAlignment = alignment(f.plan, f.site, f.when, { ...f.moon, altitude: f.moon.altitude + 10 });
  assert.equal(failedAlignment.error, undefined);
  const failedRun = secondaryForeground(f.plan, {
    site: f.site, passed: Number.isFinite(failedAlignment.error),
  }, point);
  assert.deepEqual(failedRun, result);
});

test("missing inputs and unsupported candidates are unavailable", async () => {
  const f = await frame({}, 1);
  const point = pointAt(4);
  const unavailable = { state: "자료 부족", together: false, x: undefined, y: undefined };
  const call = (plan, primary, target) => secondaryForeground(plan, primary, target);

  assert.deepEqual(call(null, { site: f.site, passed: true }, point), unavailable);
  assert.deepEqual(call(f.plan, null, point), unavailable);
  assert.deepEqual(call(f.plan, {}, point), unavailable);
  assert.deepEqual(call(f.plan, { site: f.site, passed: true }, null), unavailable);
  assert.deepEqual(call(f.plan, { site: f.site, passed: true }, { ...point, shape: { type: "line" } }), unavailable);
  assert.deepEqual(call(f.plan, { site: f.site, passed: true }, { ...point, latitude: NaN }), unavailable);
  assert.deepEqual(call(f.plan, { site: f.site, passed: true }, { ...point, latitude: 90.1 }), unavailable);
  assert.deepEqual(call(f.plan, { site: f.site, passed: true }, { ...point, longitude: 180.1 }), unavailable);
  assert.deepEqual(call(f.plan, { site: f.site, passed: true }, { ...point, elevationM: -500.1 }), unavailable);
  assert.deepEqual(call(f.plan, { site: f.site, passed: true }, { ...point, elevationM: 10000.1 }), unavailable);
  assert.deepEqual(call(f.plan, { site: f.site, passed: true }, { ...point, foreground: "house" }), unavailable);
  assert.deepEqual(call({ ...f.plan, focalLengthMm: 0 }, { site: f.site, passed: true }, point), unavailable);
  assert.deepEqual(call({ ...f.plan, sensorWidthMm: NaN }, { site: f.site, passed: true }, point), unavailable);
  assert.deepEqual(call(f.plan, { site: { ...f.site, height: null }, passed: true }, point), unavailable);
  assert.deepEqual(call(f.plan, { site: { ...f.site, lat: NaN }, passed: true }, point), unavailable);
});

test("극점을 지나는 먼 B는 화면 안에 있어도 자료 부족이고, 가까운 B는 A의 반경 밖도 검사한다", () => {
  const plan = makePlan({
    latitude: 35.355, longitude: 138.85, elevationM: 1050,
    sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 12,
  });
  const site = viewpoint(plan, 35.345, 138.85, () => 1000);
  const primary = { site, passed: true };
  const polar = secondaryForeground(plan, primary, { latitude: 65, longitude: -41.15, elevationM: 0 });
  assert.equal(polar.state, "자료 부족");
  assert.equal(polar.together, false);
  assert.ok(polar.x >= 0 && polar.x <= 100 && polar.y >= 0 && polar.y <= 100);

  // 약 3.3 km로 A의 2 km 반경보다 멀지만 지형을 확인할 수 있다.
  const nearby = secondaryForeground(plan, primary, { ...plan, latitude: 35.375 });
  assert.equal(nearby.state, "통과");
  assert.equal(nearby.together, true);
});

test("B direction and radius are ignored and inputs are not mutated", async () => {
  const f = await frame({}, 1);
  const point = pointAt(4);
  const primary = { site: f.site, passed: true };
  const base = secondaryForeground(f.plan, primary, point);
  assert.equal(base.state, "통과");
  assert.equal(base.together, true);

  const directed = {
    ...point,
    foreground: "mountain",
    direction: { az: 200, width: 1 },
    radiusKm: 0.001,
  };
  const planBefore = JSON.stringify(f.plan);
  const pointBefore = JSON.stringify(directed);
  assert.deepEqual(secondaryForeground(f.plan, primary, directed), base);
  assert.equal(JSON.stringify(f.plan), planBefore);
  assert.equal(JSON.stringify(directed), pointBefore);
});
