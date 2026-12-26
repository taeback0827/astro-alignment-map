import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import * as terrain from "../alignment.js";

globalThis.Astronomy = Astronomy;
const earth = 6371000;
const metre = 180 / (Math.PI * earth);
const rowAt = lat => Math.floor(Math.asinh(Math.tan(lat * Math.PI / 180)) * 524288 / (2 * Math.PI));

function generator(seed) {
  return (min, max) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return min + Math.floor(seed / 2 ** 32 * (max - min + 1));
  };
}

test("#16 전경과 같은 표고 셀에서 구분할 수 없는 장애물은 미확인이다", () => {
  const pick = generator(160);
  for (let i = 0; i < 64; i++) {
    const row = pick(2, 40);
    const boundary = earth * Math.atan(Math.sinh(row * 2 * Math.PI / 524288));
    const latitude = (boundary + pick(31, 60)) * metre;
    const ground = lat => rowAt(lat) === row ? 200 : 0;
    ground.cellAt = rowAt;
    const plan = { latitude, longitude: 0, elevationM: 100, radiusKm: 4 };
    assert.equal(terrain.viewpoint(plan, 0, 0, ground).foreground, "자료 부족", `seed=160 행 ${row}`);
  }
});

test("#70 하향 시선은 30 m 표본이 아니라 셀 안의 최저 높이에서 가림을 판단한다", () => {
  const pick = generator(700);
  for (let i = 0; i < 64; i++) {
    const eye = pick(1, 300);
    const distance = pick(99, 111);
    // 지구 중심에서 시선에 내린 수선의 길이가 최저점의 지심 거리다.
    const minimum = (earth + eye) * Math.cos(distance / earth) - earth;
    for (const offset of [-1e-6, 1e-6]) {
      const ground = () => minimum + offset;
      ground.cellAt = rowAt;
      const trace = terrain.sight({ lat: 0, lon: 0, eye, height: ground }, 0, -distance * metre, 180, false);
      assert.equal(trace.state, offset > 0 ? "가림" : "통과", `seed=700 최저점 ${distance} m, 눈높이 ${eye} m`);
    }
  }
});

for (const [height, state] of [[200, "가림"], [NaN, "자료 부족"], [0, "통과"]]) {
  test(`#16 전경 직전의 독립된 표본 ${height} m: ${state}`, () => {
    const pick = generator(16);
    for (let i = 0; i < 64; i++) {
      const sample = 30 * pick(4, 100);
      const distance = sample + pick(5, 60);
      const plan = { latitude: distance * metre, longitude: 0, elevationM: pick(20, 120), radiusKm: 4 };
      const ground = lat => Math.abs(lat / metre - sample) < 1 ? height : 0;
      const site = terrain.viewpoint(plan, 0, 0, ground);
      assert.equal(site.foreground, state, `seed=16 표본 ${sample} m, 전경 ${distance} m`);
    }
  });

  test(`#70 두 거리 표본 사이에서만 지나는 셀 ${height} m: ${state}`, () => {
    const pick = generator(70);
    for (let i = 0; i < 64; i++) {
      const az = pick(20, 70);
      const angle = az * Math.PI / 180;
      const entry = pick(32, 45), exit = entry + pick(1, 12);
      // 본초 자오선을 먼저, 적도를 나중에 지난다. 60 m 이내의 평면 근사
      // 오차는 1 mm 미만이므로 30 m·60 m 표본은 모두 남동쪽 셀 밖이다.
      const lat = -exit * Math.cos(angle) * metre;
      const lon = -entry * Math.sin(angle) * metre;
      const ground = (y, x) => y < 0 && x >= 0 ? height : 0;
      ground.cellAt = (y, x) => `${x >= 0}/${y < 0}`;
      const trace = terrain.sight({ lat, lon, height: ground, eye: 1.6 }, az, 0, 60, false);
      assert.equal(trace.state, state, `seed=70 방위 ${az}°, 교차 ${entry}–${exit} m`);
    }
  });
}
