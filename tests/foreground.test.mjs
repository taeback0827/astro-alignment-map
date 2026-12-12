import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { match, profile } from "../foreground.js";
import { latLon } from "../roof.js";

globalThis.Astronomy = Astronomy;
const m = 1 / 111195;
const plan = {
  latitude: 1000 * m, longitude: 0, radiusKm: 30, target: "moon",
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.1,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 100,
};
const south = { lat: 0, lon: 0 };
const time = new Date("2026-12-20T13:40Z");

test("앞쪽 평탄부가 뒷봉우리를 가려도 고정점을 바꾸지 않는다", () => {
  const vertices = [[900 * m, -50 * m, 100], [900 * m, 50 * m, 100], [1200 * m, 0, 110]];
  const height = lat => Math.abs(lat / m - 900) < 10 ? 100 : 0;
  const shape = { type: "area", vertices, rule: "fixed", index: 2, percent: 50 };
  const front = profile({ ...plan, shape }, south, height);
  assert.equal(front.anchors[0].point.z, 110);
  assert.equal(match(plan, front, time).state, "전경 가림");
  const reverse = profile({ ...plan, shape }, { lat: 2000 * m, lon: 0 }, height);
  assert.equal(reverse.anchors[0].foreground, "통과");
  shape.rule = "highest";
  assert.equal(profile({ ...plan, shape }, south, height).anchors[0].point.z, 100);
});

test("같은 고도 두 봉우리는 좌우 선택, 누락된 중앙은 보간하지 않는다", () => {
  const vertices = [[1000 * m, -50 * m, 90], [1000 * m, 0, 10], [1000 * m, 50 * m, 90]];
  const shape = { type: "line", vertices, rule: "highest", percent: 50 };
  const view = () => profile({ ...plan, shape }, south, () => 0);
  assert.ok(view().anchors[0].point.longitude < 0);
  shape.tie = "right";
  assert.ok(view().anchors[0].point.longitude > 0);
  vertices[1][2] = null;
  shape.rule = "position";
  assert.equal(match(plan, view(), time).state, "자료 부족");
  shape.rule = "any";
  assert.equal(view().anchors.length, 2);
});

test("면 안의 DEM 봉우리와 선택 영역 바깥 앞산을 모두 검사한다", () => {
  const vertices = [[900, -50], [900, 50], [1200, 50], [1200, -50]].map(v => v.map(n => n * m));
  const shape = { type: "area", vertices, source: "dem", rule: "highest", percent: 50 };
  const height = lat => Math.abs(lat / m - 1050) < 10 ? 100 : 0;
  height.cellAt = lat => Math.round(lat / m / 30);
  const view = profile({ ...plan, shape }, south, height);
  assert.equal(view.anchors[0].point.z, 100);
  const ridge = lat => Math.abs(lat / m - 300) < 10 ? 80 : height(lat);
  ridge.cellAt = height.cellAt;
  const blocked = profile({ ...plan, shape }, south, ridge);
  assert.equal(blocked.anchors[0].foreground, "가림");
});

test("같은 렌즈·시각의 지붕 왼쪽과 중앙, 첨탑, 높이 누락 및 별도 건물", () => {
  const vertices = [[-20, 0, 10], [10, 0, 10], [15, 0, 25], [20, 0, 10]]
    .map(p => [...latLon(p), p[2]]);
  const [latitude, longitude] = latLon([0, 0]);
  const [lat, lon] = latLon([0, -100]);
  const shape = { type: "line", rule: "position", vertices, percent: 0 };
  const roof = { ...plan, latitude, longitude, shape, foreground: "building" };
  const view = (blocks = []) => profile(roof, { lat, lon }, () => 0.05, blocks);
  const left = match(roof, view(), time);
  shape.percent = 50;
  const center = match(roof, view(), time);
  assert.ok(Math.abs(left.x - center.x) > 1);
  assert.equal(center.anchor.point.z, 10);
  shape.rule = "highest";
  const spire = match(roof, view(), time);
  assert.equal(spire.anchor.point.z, 25);
  assert.ok(Math.abs(spire.y - center.y) > 1);
  shape.rule = "fixed";
  shape.index = 2;
  const wall = { id: "벽", ring: [[-30, -50, 20], [30, -50, 20], [30, -45, 20]] };
  assert.equal(match(roof, view([wall]), time).state, "전경 가림");
  vertices[2][2] = null;
  assert.equal(match(roof, view(), time).state, "자료 부족");
});
