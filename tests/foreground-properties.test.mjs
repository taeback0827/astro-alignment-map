import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import * as terrain from "../alignment.js";
import { profile } from "../foreground.js";

globalThis.Astronomy = Astronomy;
const m = 1 / 111195;
const camera = { lat: 0, lon: 0 };
const plan = { latitude: 0, longitude: 0, radiusKm: 5, target: "moon" };

function* scenes() {
  for (let seed = 50; seed < 82; seed++) {
    const near = 605 + 30 * (seed % 13);
    const far = near + 200 + (seed * 71) % 400;
    const width = 20 + (seed * 23) % 80;
    yield { near, far, width, seed };
  }
}

function fixed(vertices, source = "manual", ground = () => 0) {
  const shape = { type: "line", source, rule: "fixed", index: vertices.length - 1, percent: 50, vertices };
  return profile({ ...plan, shape }, camera, ground).anchors[0];
}

test("#48 같은 시선의 첫 장애물은 꼭짓점 입력 순서와 무관하다", () => {
  for (const { near, far, seed } of scenes()) {
    const blockers = [[far * m, 0, 180], [near * m, 0, 180]];
    for (const order of [blockers, blockers.toReversed()]) {
      const point = fixed([...order, [(far + 500) * m, 0, 110]]);
      assert.equal(point.foreground, "가림");
      assert.ok(Math.abs(point.trace.lastM - near) < 0.01, `seed=${seed} 첫 가림 ${point.trace.lastM} m`);
    }
  }
});

test("#50 앞 변의 결측은 미확인이고 뒤 변의 결측은 고정점 판정에 영향을 주지 않는다", () => {
  for (const { near, far, width, seed } of scenes()) {
    for (const [edge, target, expected] of [[near, far, "자료 부족"], [far, near, "통과"]]) {
      const points = [[edge * m, -width * m, null], [edge * m, width * m, 10], [target * m, 0, 110]];
      const anchor = fixed(points);
      assert.equal(anchor.point.index, 2, `seed=${seed}`);
      assert.equal(anchor.foreground, expected, `seed=${seed} 변 ${edge} m`);
    }
  }
});

test("#56 대각선의 앞쪽 결측도 고정점과 관측자, 단면 거리를 유지한다", () => {
  for (const { near, far, seed } of scenes()) {
    const sign = seed % 2 ? 1 : -1;
    const point = fixed([[near * m, sign * near * m, null], [far * m, sign * far * m, 110]]);
    assert.equal(point.foreground, "자료 부족", `seed=${seed}`);
    assert.equal(point.point.index, 1);
    assert.ok(point.observer);
    assert.ok(Math.abs(point.trace.shapeGap - Math.SQRT2 * near) < 1e-6);
    const [section] = terrain.sightSections(point, { azimuth: 0, altitude: 10 });
    for (const samples of [section.gaps, section.samples]) {
      assert.ok(samples.some(p => p.unknown && p.m === point.trace.shapeGap));
    }
  }
});

test("#56 같은 시선의 높은 앞점을 좌우로 반사해도 고정점이 가려진다", () => {
  for (const { near, far, seed } of scenes()) {
    for (const sign of [-1, 1]) {
      const point = fixed([[near * m, sign * near * m, 180], [far * m, sign * far * m, 110]]);
      assert.equal(point.foreground, "가림", `seed=${seed} 방향 ${sign}`);
    }
  }
});

test("#56 DEM 교점의 결측을 양 끝점의 보간 높이로 대체하지 않는다", () => {
  for (const { near, far, width, seed } of scenes()) {
    const vertices = [[near * m, -width * m, 10], [near * m, width * m, 10], [far * m, 0, 110]];
    const height = (lat, lon) => Math.abs(lat / m - near) < 0.01 && Math.abs(lon) < m ? NaN :
      Math.abs(lat / m - far) < 0.001 ? 110 : 0;
    assert.equal(fixed(vertices, "dem", height).foreground, "자료 부족", `seed=${seed}`);
  }
});

test("#56 앞 지형에 결측이 있어도 확인한 능선 가림은 남긴다", () => {
  for (const { near, far, width, seed } of scenes()) {
    const vertices = [[near * m, -width * m, 180], [near * m, width * m, 180], [far * m, 0, 110]];
    const gap = 30 * (1 + seed % 15);
    const point = fixed(vertices, "manual", lat => Math.abs(lat / m - gap) < 1 ? NaN : 0);
    assert.equal(point.foreground, "가림", `seed=${seed} 결측 ${gap} m`);
    assert.equal(point.trace.shapeBlock.height, 180);
  }
});
