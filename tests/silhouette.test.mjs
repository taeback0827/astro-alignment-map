import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { ridge, viewpoint } from "../alignment.js";
import { roofEdges } from "../roof.js";
import { centerSight, project } from "../silhouette.js";

globalThis.Astronomy = Astronomy;
const metre = 180 / (Math.PI * 6371000);
const basin = { latitude: 1200 * metre, longitude: 0, elevationM: 61.6, radiusKm: 30 };

test("같은 분지 기준점을 유지하고 앞턱이 보이는 자리만 가린다", () => {
  const height = (lat, lon) => Math.abs(lon / metre) < 20 && Math.round(lat / metre) === 300 ? 20 : 0;
  const front = viewpoint(basin, 0, 0, height);
  const side = viewpoint(basin, 0, 120 * metre, height);
  assert.equal(front.foreground, "가림");
  assert.equal(side.foreground, "통과");
  assert.ok(ridge(front, front.az).edges[0] > front.alt);
  assert.ok(ridge(side, side.az).edges[0] < side.alt);
  assert.ok(Math.abs(front.distance - 1200) < 0.01);
  const raised = viewpoint(basin, 0, 0, height, 8);
  assert.equal(raised.foreground, "통과");
  assert.ok(ridge(raised, raised.az).edges[0] < raised.alt);
});

test("전경 앞 300 m와 천체 중심 앞 900 m 장애물을 독립적으로 구분한다", () => {
  const height = lat => ({ 300: 20, 900: 80 }[Math.round(lat / metre)] ?? 0);
  const site = viewpoint(basin, 0, 0, height);
  assert.equal(site.trace.lastM, 300);
  assert.match(centerSight(site, { azimuth: 0, altitude: 4 }), /중간 지형 가림 · 900 m/);
});

test("표고가 누락된 방위만 비우고 양옆의 경계는 남긴다", () => {
  const site = viewpoint(basin, 0, 0, (lat, lon) =>
    lat > 100 * metre && Math.abs(lon) < metre ? NaN : 0);
  assert.deepEqual(ridge(site, 0), { missing: true, edges: [] });
  for (const az of [-2, 2]) assert.equal(ridge(site, az).edges.length, 1);
});

test("앞 처마에 가린 첨탑이 옆자리에서는 드러나고 높이 결측 뒤에는 남지 않는다", () => {
  const tower = { id: "탑", ring: [[-3, 20, 6], [0, 20, 11], [3, 20, 6]] };
  const eave = { id: "처마", ring: [[-1, 10, 7], [1, 10, 7], [0, 11, 7]] };
  const blocks = [tower, eave];
  const front = roofEdges([0, 0], 1.6, -0.8, blocks);
  assert.equal(front.edges.length, 1);
  assert.ok(Math.abs(front.edges[0] - Math.atan(5.4 / 10) * 180 / Math.PI) < 0.01);
  const side = roofEdges([6, 0], 1.6, -0.8 - Math.atan(6 / 20) * 180 / Math.PI, blocks);
  assert.equal(side.edges.length, 1);
  assert.ok(side.edges[0] > 24 && side.edges[0] < 25);
  eave.ring = eave.ring.map(([x, y]) => [x, y]);
  assert.deepEqual(roofEdges([0, 0], 1.6, -0.8, blocks), { missing: true, edges: [] });
});

test("렌즈 초점거리를 두 배로 바꾸면 지붕과 천체의 센서 간격도 두 배가 된다", () => {
  const site = { az: 359, alt: 10 };
  for (const direction of [{ az: 1, alt: 9 }, { az: 358, alt: 12 }]) {
    const [x, y] = project(site, direction, 100);
    assert.ok(x * y > 0);
    assert.deepEqual(project(site, direction, 200), [2 * x, 2 * y]);
  }
  assert.equal(project(site, { az: 179, alt: 0 }, 200), undefined);
});
