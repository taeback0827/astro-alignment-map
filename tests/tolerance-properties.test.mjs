import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { createSearch } from "../alignment.mjs";
import { alignment, viewpoint } from "../alignment.js";
import { match, profile } from "../foreground.js";

globalThis.Astronomy = Astronomy;
const time = new Date("2026-12-19T16:12Z");
const flat = () => 0;
const plan = {
  latitude: 35.36, longitude: 138.73, elevationM: 3776, cameraM: 1.6, radiusKm: 60,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 100,
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.6, target: "moon", mode: "center",
};

function random(seed) {
  let state = seed;
  return () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 2 ** 32;
}

// 탐색에서 재투영한 두 시선을 눈높이 판정에도 그대로 넣는다.
function decisions(input, sky, ll) {
  const search = createSearch(input);
  const p = search.inspect(sky, ll);
  const site = { ...viewpoint(input, ...ll, flat), az: p.bearing, alt: p.altitude };
  assert.equal(site.foreground, "통과");
  const eye = alignment(input, site, time, {
    azimuth: p.skyAzimuth, altitude: p.skyAltitude, dist: sky.distance / 1000 / Astronomy.KM_PER_AU,
  });
  return { search: Boolean(search.matches(sky, ll)), eye: Number.isFinite(eye.error) };
}

test("달 중심 명시 여부에 따라 원반 밖의 허용점 판정이 달라진다", () => {
  const next = random(94);
  const sky = createSearch(plan).sky(time);
  const radius = Math.asin(1737400 / sky.distance) * 180 / Math.PI;
  for (let i = 0; i < 8; i++) {
    const angle = (i + next()) * Math.PI / 4;
    const r = radius + (plan.toleranceDeg - radius) * (0.1 + 0.8 * next());
    const point = createSearch({ ...plan, offsetXDeg: r * Math.cos(angle),
      offsetYDeg: r * Math.sin(angle) }).candidate(sky);
    const distance = Math.hypot(point.x, point.y);
    assert.ok(radius < distance && distance <= plan.toleranceDeg);
    const note = JSON.stringify({ i, radius, distance, ll: point.ll });
    assert.deepEqual(decisions(plan, sky, point.ll), { search: false, eye: false }, note);
    assert.deepEqual(decisions({ ...plan, moonCriterion: "center" }, sky, point.ll),
      { search: true, eye: true }, note);
  }
});

test("중심 경계의 미세 오차는 달과 M31의 탐색과 눈높이에서 똑같이 처리한다", () => {
  const next = random(9401);
  for (const target of ["moon", "M31"]) {
    const input = { ...plan, target, moonCriterion: "center" };
    const search = createSearch(input);
    const sky = search.sky(time);
    const { ll, x, y } = search.candidate(sky);
    for (const axis of ["x", "y"]) for (const sign of [-1, 1]) {
      const toleranceDeg = 0.03 + next() * 0.18;
      for (const delta of [-5e-8, 0, 5e-8, 1.5e-7]) {
        const d = sign * (toleranceDeg + delta);
        const options = { ...input, toleranceDeg, offsetXDeg: axis === "x" ? x - d : x,
          offsetYDeg: axis === "y" ? y - d : y };
        const expected = delta <= 1e-7;
        assert.deepEqual(decisions(options, sky, ll), { search: expected, eye: expected },
          JSON.stringify({ target, axis, sign, toleranceDeg, delta }));
      }
    }
  }
});

function* ridges(t, seed, toleranceDeg) {
  const next = random(seed);
  const m = 1 / 111195;
  const sky = {};
  t.mock.method(Astronomy, "Horizon", () => sky);
  for (let i = 0; i < 6; i++) {
    const north = 800 + next() * 500;
    const width = 360 + next() * 220;
    const z = 80 + next() * 60;
    // 48등분한 한 칸의 가운데 절반에서 실제 목표점을 고른다.
    const fraction = (Math.floor(next() * 48) + 0.25 + next() / 2) / 48;
    const east = width * (fraction - 0.5);
    const vertices = [-width / 2, width / 2].map(x => [north * m, x * m, z]);
    const input = { ...plan, latitude: north * m, longitude: 0, elevationM: z,
      moonCriterion: "center", toleranceDeg };
    const witness = viewpoint({ ...input, longitude: east * m }, 0, 0, flat);
    assert.equal(witness.foreground, "통과");
    sky.azimuth = witness.az;
    sky.altitude = witness.alt;
    function find(percent) {
      const options = { ...input, shape: { type: "line", source: "manual", rule: "any", vertices, percent } };
      return match(options, profile(options, { lat: 0, lon: 0 }, flat), time);
    }
    const note = JSON.stringify({ seed, i, north, width, z, east, fraction });
    yield { find, fraction, input, east, m, note };
  }
}

test("구간 안 어디든은 숨은 가로 비율이 달라도 일치 지점과 오차가 같다", t => {
  for (const { find, fraction, note } of ridges(t, 72, 0.8)) {
    const saved = find(100 * fraction);
    const other = find(0);
    assert.ok(Number.isFinite(saved.error) && Number.isFinite(other.error), note);
    assert.equal(other.state, saved.state, note);
    assert.equal(other.error, saved.error, note);
    assert.deepEqual(other.anchor.point, saved.anchor.point, note);
  }
});

test("좁은 능선 일치 범위가 표본 사이에 있어도 보이는 실점을 찾는다", t => {
  for (const { find, input, east, m, note } of ridges(t, 7201, 0.012)) {
    const found = find(0);
    assert.ok(Number.isFinite(found.error), `${note}: ${found.state}`);
    const { latitude, longitude, z } = found.anchor.point;
    assert.equal(latitude, input.latitude, note);
    assert.equal(z, input.elevationM, note);
    assert.ok(Math.abs(longitude / m - east) < 0.4, note);
    const site = viewpoint({ ...input, longitude }, 0, 0, flat);
    assert.equal(site.foreground, "통과", note);
    const check = alignment(input, site, time);
    assert.ok(Math.max(Math.abs(check.x), Math.abs(check.y)) <= input.toleranceDeg, note);
    assert.equal(found.error, check.error, note);
  }
});
