import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import * as rays from "../alignment.js";

globalThis.Astronomy = Astronomy;
const metre = 180 / (Math.PI * 6371000);
const date = new Date("2026-12-19T15:41:00Z");
const plan = {
  latitude: 1000 * metre, longitude: 0, elevationM: 50, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 100,
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.2, target: "moon", mode: "center",
};

function generator(seed) {
  let state = seed;
  return n => {
    state = (1664525 * state + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * n);
  };
}

test("같은 광선에서 앞쪽 결측 뒤의 확정 가림은 표고 오차를 반영해도 남는다", () => {
  const pick = generator(0xb2a550a);
  for (let i = 0; i < 8; i++) {
    const gap = 30 * (2 + pick(12));
    const ridge = gap + 30 * (2 + pick(15));
    const error = (1 + pick(10)) / 10;
    const run = height => rays.sight({
      lat: 0, lon: 0, eye: 1.6, height: lat => {
        const m = Math.round(lat / metre);
        return m === gap ? NaN : m === ridge ? height : 0;
      },
    }, 0, 0, 1000, false, error);
    const label = `gap=${gap}, ridge=${ridge}, error=${error}`;
    assert.equal(run(0).state, "자료 부족", label);
    const trace = run(2.6 + error);
    assert.equal(trace.state, "가림", label);
    assert.equal(trace.range, "가림", label);
    assert.equal(trace.lastM, ridge, label);
    assert.equal(trace.missing, true, label);
  }
});

test("달 윤곽의 확정 가림은 다른 광선인 중심선의 결측보다 우선한다", () => {
  const pick = generator(0x9b18296);
  const frame = { ...plan, longitude: 139, mode: "outline" };
  const site = rays.viewpoint(frame, 0, 139, () => 0);
  const eq = Astronomy.Equator(Astronomy.Body.Moon, date, site.observer, true, true);
  const { azimuth, altitude } = Astronomy.Horizon(date, site.observer, eq.ra, eq.dec);
  const angle = azimuth * Math.PI / 180;
  for (let i = 0; i < 6; i++) {
    const distance = 3000 + 30 * pick(120);
    const side = i % 2 ? 1 : -1;
    // 같은 거리에서 중심 폭 4 m만 결측으로 두고 한쪽 가장자리에 능선을 놓는다.
    const run = peak => rays.alignment(frame, {
      ...site, az: azimuth, alt: altitude,
      height(lat, lon) {
        const north = lat / metre;
        const east = (lon - site.lon) / metre;
        if (Math.abs(Math.hypot(north, east) - distance) > 10) return 0;
        const across = east * Math.cos(angle) - north * Math.sin(angle);
        if (Math.abs(across) < 2) return NaN;
        return side * across > 5 ? peak : 0;
      },
    }, date);
    const label = `distance=${distance}, side=${side}`;
    assert.equal(run(0).state, "자료 부족", label);
    const result = run(3000);
    assert.equal(result.state, "천체 가림", label);
    assert.equal(result.trace.lastM, distance, label);
    assert.equal(result.trace.missing, true, label);
  }
});

function* lowRays(seed) {
  const pick = generator(seed);
  for (let i = 0; i < 5; i++) {
    const front = (i % 2 ? 15000 : 2000) + pick(3000);
    const basic = Math.max(15000, front + 2000);
    const near = basic - 300 - pick(1000);
    const far = basic + 500 + pick(20000);
    const altitude = (7 + pick(12)) / 10;
    // 먼 전경도 수평선에 놓이도록 지구 곡률만큼 높인다.
    const elevationM = 1.6 + front ** 2 / (2 * 6371000);
    const frame = { ...plan, latitude: front * metre, elevationM, offsetYDeg: altitude };
    const sky = { azimuth: 0, altitude, dist: 0.00257 };
    const label = `front=${front}, near=${near}, far=${far}, altitude=${altitude}`;
    function run(start, height) {
      const site = rays.viewpoint(frame, 0, 0, lat => {
        const m = lat / metre;
        return m >= start && m < start + 150 ? height : 0;
      });
      assert.equal(site.foreground, "통과", label);
      return { site, result: rays.alignment(frame, site, date, sky) };
    }
    yield { run, sky, near, far, label };
  }
}

test("원거리 능선은 기본 범위를 지난 낮은 천체만 가리고 단면과 일치한다", () => {
  for (const { run, sky, far, label } of lowRays(0xdd08b96)) {
    const { site, result } = run(far, 2000);
    assert.equal(result.state, "천체 가림", label);
    assert.ok(result.trace.lastM >= far && result.trace.lastM < far + 150, label);
    const [front, skySection] = rays.sightSections(site, sky);
    assert.equal(front.blocks.length, 0, label);
    assert.equal(skySection.first.m, result.trace.lastM, label);
  }
});

test("원거리 결측은 기본 구간의 자료 부족 및 전 구간 통과와 구별한다", () => {
  for (const { run, near, far, label } of lowRays(0x88)) {
    const clear = run(far, 0).result;
    assert.equal(clear.state, "일치", label);
    assert.equal(clear.far, undefined, label);
    const basic = run(near, NaN).result;
    assert.equal(basic.state, "자료 부족", label);
    assert.equal(basic.far, undefined, label);
    const distant = run(far, NaN).result;
    assert.equal(distant.state, "일치 · 원거리 미확인", label);
    assert.equal(distant.skyTrace.state, "통과", label);
    assert.equal(distant.far.state, "자료 부족", label);
    const { start } = distant.far.partial;
    assert.ok(start >= far && start < far + 150, label);
  }
});
