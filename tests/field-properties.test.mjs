import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { displacement } from "../alignment.mjs";
import { viewpoint } from "../alignment.js";
import { secondaryForeground } from "../secondary.js";

globalThis.Astronomy = Astronomy;

function randomFrom(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

test("#85 날짜변경선과 양극에서도 작은 정확도 원주의 여덟 거리와 방위를 보존한다", async () => {
  // #71 시점에는 field.mjs가 아직 없다.
  const { fieldProbes } = await import("../field.mjs");
  const random = randomFrom(0x85);
  for (let i = 0; i < 12; i++) {
    const radius = 0.001 * 150 ** (i / 11);
    const lat = random() * 160 - 80;
    const lon = 180 - random() * 1e-9;
    const meridian = random() * 360 - 180;
    for (const origin of [[lat, lon], [lat, -lon], [90, meridian], [-90, meridian]]) {
      const label = JSON.stringify({ origin, radius });
      const { probes, ringSkipped } = fieldProbes(origin, radius);
      assert.equal(ringSkipped, false, label);
      assert.equal(probes.length, 8, label);
      for (const [index, point] of probes.entries()) {
        const { metres, bearing } = displacement(origin, [point.lat, point.lon]);
        assert.ok(Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180, label);
        assert.ok(Math.abs(metres - radius) < 1e-6, `${label} ${index}: ${metres} m`);
        const error = (bearing - index * 45 + 540) % 360 - 180;
        assert.ok(Math.abs(error) < 0.001, `${label} ${index}: ${bearing}°`);
      }
      if (Math.abs(origin[0]) < 90) {
        assert.ok(probes.some(point => point.lon * origin[1] < 0), label);
      }
    }
  }
});

// 같은 자오선을 따라 적도 쪽을 본다. 평지에서 A는 약 1 km, B는 A의 탐색 반경 밖이다.
function checkSecondary(lat, lon, km) {
  const direction = Math.sign(lat);
  const plan = {
    latitude: lat - direction * 0.009, longitude: lon, elevationM: 20, radiusKm: 2,
    sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 35,
  };
  const site = viewpoint(plan, lat, lon, () => 0);
  const point = {
    latitude: lat - direction * km / 6371 * 180 / Math.PI,
    longitude: lon, elevationM: 20 * km,
  };
  const label = JSON.stringify({ lat, lon, km });
  let traced = false;
  const height = (y, x) => {
    if (y !== lat || x !== lon) traced = true;
    return 0;
  };
  const primary = { site: { ...site, height }, passed: true };
  const { state, together, x, y } = secondaryForeground(plan, primary, point);
  const supported = Math.abs(lat) <= 83 && km <= 100;
  assert.ok(x >= 0 && x <= 100 && y >= 0 && y <= 100, label);
  assert.equal(state, supported ? "통과" : "자료 부족", label);
  assert.equal(together, supported, label);
  assert.equal(traced, supported, label);
}

test("#71 화면 안의 보조 전경은 주 전경 반경과 무관하게 100 km를 넘으면 지형 검사를 생략한다", () => {
  const random = randomFrom(0x7101);
  for (const sign of [-1, 1]) {
    const lat = sign * (10 + random() * 40);
    const lon = random() * 360 - 180;
    const delta = 0.01 + random() * 0.5;
    checkSecondary(lat, lon, 100 - delta);
    checkSecondary(lat, lon, 100 + delta);
  }
});

test("#71 양극 쪽 촬영지는 절대위도 83도를 넘으면 가까운 보조 전경도 지형 검사를 생략한다", () => {
  const random = randomFrom(0x7102);
  for (const sign of [-1, 1]) {
    const lon = random() * 360 - 180;
    const km = 3 + random() * 2;
    checkSecondary(sign * 83, lon, km);
    checkSecondary(sign * (83.001 + random() * 0.1), lon, km);
  }
});
