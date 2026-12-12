import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, sightSections } from "../alignment.js";
import { match, profile, segmentPoint } from "../foreground.js";
import { outlineSuggestions, terrainSuggestions } from "../ridge.js";
import { buildings, latLon } from "../roof.js";
import { boundaryError } from "../shape-map.js";
import { facingWall } from "../direction.js";

test("남쪽 외벽을 정면으로 보는 방향은 외곽선 순서와 무관하게 북쪽이다", () => {
  const ring = [[0, 0], [10, 0], [10, 5], [0, 5]];
  assert.equal(facingWall(ring, 0), 0);
  assert.equal(facingWall(ring, 1), 270);
  assert.equal(facingWall(ring.reverse(), 2), 0);
  assert.equal(facingWall([[0, 0], [1, 0], [2, 0]], 0), undefined);
});

globalThis.Astronomy = Astronomy;
const m = 1 / 111195;
const plan = {
  latitude: 1000 * m, longitude: 0, radiusKm: 30, target: "moon",
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.1,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 100,
};
const south = { lat: 0, lon: 0 };
const time = new Date("2026-12-20T13:40Z");

test("경계 오류는 문제 번호를 가리키고 같은 위치의 서로 다른 높이는 보존한다", () => {
  const a = [0, 0, 10], b = [0, 1, 11], c = [1, 1, 12], d = [1, 0, 13];
  const check = vertices => boundaryError({ type: "area", vertices });
  assert.match(check([a, b]), /3번/);
  assert.match(check([a, b, b, c]), /2–3번.*중복/);
  assert.match(check([a, b, c, a]), /4–1번.*중복/);
  assert.match(check([a, b, [0, 2, 12]]), /면적이 0/);
  assert.match(check([a, c, b, d]), /1–2번.*3–4번.*교차/);
  assert.match(check([a, b, d, c]), /2–3번.*4–1번.*교차/);
  const vertical = [a, b, [0, 1, 15], c, d];
  assert.equal(check(vertical), "");
  assert.deepEqual(vertical.slice(1, 3), [[0, 1, 11], [0, 1, 15]]);
  assert.equal(boundaryError({ type: "line", vertices: [a, c, b, d] }), "");
});

test("실제 처마 중점은 화면 중앙과 다르고 옆자리와 가림에서도 고정된다", () => {
  const vertices = [[100 * m, -50 * m, 10], [200 * m, 50 * m, 20]];
  const shape = { type: "line", source: "manual", vertices, rule: "position", percent: 50 };
  const view = (camera, height = () => 0) =>
    profile({ ...plan, shape: JSON.parse(JSON.stringify(shape)) }, camera, height).anchors[0];
  const xyz = ({ point }) => [point.longitude / m, point.latitude / m, point.z].map(n => +n.toFixed(2));
  const side = { lat: 0, lon: 40 * m };
  assert.deepEqual(xyz(view(south)), [-16.67, 133.33, 13.33]);
  assert.notDeepEqual(xyz(view(side)), xyz(view(south)));
  shape.rule = "segment";
  shape.segment = segmentPoint(shape, 0, 1, 0.5);
  assert.deepEqual(xyz(view(south)), [0, 150, 15]);
  assert.deepEqual(xyz(view(side)), [0, 150, 15]);
  const blocked = view(south, lat => lat > 20 * m ? 50 : 0);
  assert.equal(blocked.foreground, "가림");
  assert.deepEqual(xyz(blocked), [0, 150, 15]);
  const a = segmentPoint(shape, 0, 1, 0.25);
  const b = segmentPoint(shape, 1, 0, 0.75);
  assert.deepEqual(a.point, b.point);
  assert.equal(a.point[2], 12.5);
});

test("능선은 선택 좌표의 DEM만 쓰며 처마나 지면의 결측은 보간으로 메우지 않는다", () => {
  const vertices = [[100 * m, -50 * m, 10], [200 * m, 50 * m, null]];
  const shape = { type: "line", source: "manual", vertices, rule: "segment", percent: 50 };
  const fixed = height => {
    shape.segment = segmentPoint(shape, 0, 1, 0.5, height);
    return profile({ ...plan, shape }, south, height).anchors[0];
  };
  assert.equal(fixed(() => 0).foreground, "자료 부족");
  shape.source = "dem";
  assert.equal(fixed((lat, lon) => Math.abs(lat / m - 150) < 0.01 && lon === 0 ? 37 : 0).point.z, 37);
  assert.equal(fixed(() => NaN).foreground, "자료 부족");
});

test("높이 누락 너머를 잇지 않고 해발 동점과 평탄부를 그린 순서대로 남긴다", () => {
  const vertices = [6, 3, 7, 7, 7, 3, 6, null, 1, 7].map((z, i) => [0, i * m, z]);
  const shape = { type: "line", source: "manual", vertices };
  const { result, missing } = terrainSuggestions(shape);
  assert.ok(missing);
  assert.deepEqual(result.map(s => [s.kind, s.point]), [
    ["안부", vertices[1]], ["봉우리", vertices[3]], ["안부", vertices[5]],
  ]);
  assert.deepEqual(result[1].points, vertices.slice(2, 5));
});

test("윤곽은 해발이 아니라 고도각을 비교하며 가림을 건너뛰지 않는다", () => {
  const columns = [1, 3, 1, 2, 4, 1].map((alt, i) => ({
    top: { alt, point: { latitude: 0, longitude: i * m, z: 100 - i }, foreground: i === 3 ? "가림" : "통과" },
  }));
  assert.deepEqual(outlineSuggestions(columns).map(s => s.point), [[0, m, 99]]);
});

test("면 내부 DEM의 두 봉우리 사이 안부를 채택해도 원래 경계를 바꾸지 않는다", () => {
  const unit = 360 / 524288;
  const vertices = [[10, -3], [10, 4], [17, 4], [17, -3]].map(([y, x]) => [y * unit, x * unit, 0]);
  const shape = { vertices, source: "dem", type: "area", rule: "fixed", percent: 50, index: -1 };
  const height = (lat, lon) => Math.floor(lat / unit) === 13 ? [80, 50, 80][Math.floor(lon / unit) + 1] ?? 0 : 0;
  const { result } = terrainSuggestions(shape, height);
  assert.deepEqual(result.map(s => [s.kind, s.value]), [["봉우리", 80], ["안부", 50], ["봉우리", 80]]);
  shape.pin = result[1].point;
  const { point } = profile({ ...plan, shape }, south, height).anchors[0];
  assert.deepEqual([point.latitude, point.longitude, point.z], shape.pin);
  assert.equal(vertices.length, 4);
});

test("델프트 33689와 33690의 공통 모서리에서 선택한 지붕 높이를 계산에 쓴다", () => {
  const first = buildings.find(b => b.id === "33689").ring[2];
  const second = buildings.find(b => b.id === "33690").ring.at(-1);
  assert.deepEqual(first.slice(0, 2), second.slice(0, 2));
  const vertices = [first, second].map(p => [...latLon(p), p[2]]);
  const [latitude, longitude] = vertices[0];
  const [lat, lon] = latLon([-118.39, -56.52]);
  const shape = { type: "line", source: "3dbag", vertices, rule: "fixed", percent: 50 };
  const roof = { ...plan, foreground: "building", latitude, longitude, shape };
  for (const [index, z] of [10.771, 11.006].entries()) {
    shape.index = index;
    const result = match(roof, profile(roof, { lat, lon }, () => 0.05), time);
    assert.equal(result.anchor.point.index, index);
    assert.equal(result.anchor.point.z, z);
  }
});

test("같은 평면 좌표의 두 꼭짓점과 카메라 뒤 꼭짓점이 있어도 고정 번호를 유지한다", () => {
  const vertices = [[1000 * m, 0, 10], [1000 * m, 0, 90]];
  const shape = { type: "line", source: "manual", vertices, rule: "fixed", index: 1, percent: 50 };
  const fixed = () => profile({ ...plan, shape }, south, () => 0).anchors[0];
  assert.equal(fixed().point.z, 90);
  vertices.push([-100 * m, 30 * m, 10]);
  assert.equal(fixed().foreground, "통과");
  assert.equal(fixed().point.z, 90);
  shape.index = 0;
  assert.equal(fixed().point.z, 10);
});

test("전경과 같은 셀의 차폐는 고정점에서 미확인, DEM 윤곽에서는 추정으로 구분한다", () => {
  const height = lat => lat / m > 935 ? 110 : 0;
  height.cellAt = lat => lat / m > 935 ? 1 : 0;
  const vertices = [[1000 * m, 0, 50], [1000 * m, 20 * m, 50]];
  const shape = { type: "line", source: "manual", vertices, rule: "fixed", index: 0, percent: 50 };
  const anchor = () => profile({ ...plan, shape }, south, height).anchors[0];
  assert.equal(anchor().foreground, "자료 부족");
  shape.source = "dem";
  assert.equal(anchor().foreground, "자료 부족");
  shape.rule = "highest";
  const peak = anchor();
  assert.equal(peak.foreground, "통과");
  assert.equal(peak.uncertain, true);
  assert.equal(peak.trace.estimated, true);
  assert.ok(peak.trace.clearanceM > 0 && peak.trace.sameCellM < 0);
  assert.equal(peak.point.z, 110);
});

test("구간 안 어디든은 저장한 비율과 무관하게 표본 사이의 실제 지점을 찾는다", t => {
  const vertices = [[1000 * m, -240 * m, 100], [1000 * m, 240 * m, 100]];
  // 적도에서 WGS84 곡률 반경은 동서 6378137 m, 남북 약 6335439 m다.
  const bearing = east => Math.atan2(east * 6378137, 1000 * 6335439) * 180 / Math.PI;
  const sky = { azimuth: bearing(5), altitude: 5.64654 };
  t.mock.method(Astronomy, "Horizon", () => sky);
  function find(rule, percent, height = () => 0, source = "manual") {
    const shape = { type: "line", source, rule, vertices, percent };
    const input = { ...plan, shape, toleranceDeg: 0.02, moonCriterion: "center" };
    return match(input, profile(input, south, height), time);
  }
  const middle = find("position", 50);
  assert.equal(middle.state, "불일치");
  assert.ok(Math.abs(middle.x - 0.2870) < 0.0001);
  const saved = find("any", 245 / 480 * 100);
  const found = find("any", 50);
  assert.ok(found.error < 0.001, `저장 비율에 따른 오차: ${found.error}, ${saved.error}`);
  assert.ok(Math.abs(found.anchor.point.longitude / m - 5) < 0.01);
  assert.equal(found.error, Math.hypot(found.x, found.y));
  assert.deepEqual(found.anchor.point, saved.anchor.point);
  assert.equal(found.error, saved.error);

  // 북쪽 480 m에서 동쪽 2.4 m를 지나는 시선만 끊는다.
  const barrier = z => (lat, lon) =>
    Math.abs(lat / m - 480) < 1 && Math.abs(lon / m - 2.4) < 0.3 ? z : 0;
  assert.equal(find("any", 50, barrier(200)).error, undefined);
  assert.equal(find("any", 50, barrier(null)).state, "자료 부족");

  sky.azimuth = bearing(3.3);
  assert.ok(Math.abs(find("any", 50).anchor.point.longitude / m - 3.3) < 0.1);
  // 고도각이 급변하는 DEM 경계에서 양 끝을 보간해 가짜 일치를 만들지 않는다.
  const step = (lat, lon) => lat / m < 999.999 ? 0 : lon / m < 3.3 ? 50 : 150;
  const unresolved = find("any", 50, step, "dem");
  assert.equal(unresolved.state, "자료 부족");
  assert.equal(unresolved.error, undefined);
});

test("구간 안 어디든 모드에서 누락된 열은 일치가 없을 때 미확인으로 남긴다", t => {
  const vertices = [[1000 * m, -50 * m, 90], [1000 * m, 0, null], [1000 * m, 50 * m, 90]];
  const shape = { type: "line", source: "manual", rule: "any", vertices, percent: 50 };
  const view = profile({ ...plan, shape }, south, () => 0);
  const left = view.anchors[0];
  const sky = { azimuth: 0, altitude: left.alt };
  t.mock.method(Astronomy, "Horizon", () => sky);
  const unknown = match(plan, view, time);
  assert.equal(unknown.state, "자료 부족");
  assert.equal(unknown.error, undefined);
  assert.equal(unknown.anchor.observer, undefined);
  sky.azimuth = left.az;
  assert.equal(match(plan, view, time).anchor, left);
  assert.ok(match(plan, view, time).error < 1e-9);
});

test("달 원반과 아래 끝의 지붕 접촉만 허용하고 뒤쪽 건물과 높이 누락은 검사한다", () => {
  const [latitude, longitude] = latLon([0, 0]);
  const [lat, lon] = latLon([0, -100]);
  const shape = { type: "point", rule: "fixed", index: 0, percent: 0, vertices: [[latitude, longitude, 10]] };
  const roof = { ...plan, latitude, longitude, shape, foreground: "building", contactToleranceDeg: 0.02 };
  const selected = { id: "선택 지붕", ring: [[-10, 0, 10], [10, 0, 10], [10, 5, 10], [-10, 5, 10]] };
  const rear = { id: "뒤 건물", ring: [[-20, 49, 25], [20, 49, 25], [20, 50, 25], [-20, 50, 25]] };
  const missing = { id: "미상", ring: rear.ring.map(([x, y]) => [x, y]) };
  const radius = Math.asin(1737.4 / 384000) * 180 / Math.PI;
  for (const moonCriterion of ["disk", "lower"]) {
    function result(...blocks) {
      const site = profile(roof, { lat, lon }, () => 0.05, [selected, ...blocks]).anchors[0];
      assert.equal(site.foreground, "통과");
      const altitude = site.alt + (moonCriterion === "lower" ? radius : 0);
      return alignment({ ...roof, moonCriterion }, site, time,
        { azimuth: site.az, altitude, dist: 384000 / Astronomy.KM_PER_AU });
    }
    assert.equal(result().state, moonCriterion === "disk" ? "전경 겹침" : "아래 접촉");
    assert.equal(result(missing).state, "자료 부족");
    assert.equal(result(rear).state, "천체 가림");
    assert.equal(result(missing, rear).trace.reason, "건물 가림 · 뒤 건물");
  }
});

test("DEM에 없는 수동 능선의 앞쪽 표본도 단면에 표시한다", () => {
  const vertices = [[905 * m, -50 * m, 100], [905 * m, 50 * m, 100], [1200 * m, 0, 110]];
  const shape = { type: "area", vertices, rule: "fixed", index: 2, percent: 50, source: "manual" };
  const site = profile({ ...plan, shape }, south, () => 0).anchors[0];
  const [front, sky] = sightSections(site, { azimuth: 0, altitude: 4 });
  assert.equal(front.blocks.length, 0);
  assert.equal(Math.round(front.shapeBlock.m), 905);
  assert.equal(front.shapeBlock.height, 100);
  assert.equal(sky.shapeBlock, undefined);
});

test("고정점보다 앞에 있는 능선 높이가 빠지면 통과로 단정하지 않는다", () => {
  const vertices = [[905 * m, -50 * m, null], [905 * m, 50 * m, 100], [1200 * m, 0, 110]];
  const shape = { type: "area", vertices, rule: "fixed", index: 2, percent: 50, source: "manual" };
  const fixed = () => profile({ ...plan, shape }, south, () => 0).anchors[0];
  assert.equal(fixed().point.index, 2);
  assert.equal(fixed().foreground, "자료 부족");
  vertices[0][2] = 10;
  assert.equal(fixed().foreground, "통과");
  vertices[0][2] = null;
  vertices[2][0] = 800 * m;
  assert.equal(fixed().foreground, "통과");
});

test("대각선 고정 시선과 보간점의 높이 누락을 단면에도 유지한다", () => {
  const diagonal = { type: "line", source: "manual", rule: "fixed", index: 1, percent: 50,
    vertices: [[905 * m, 905 * m, null], [1200 * m, 1200 * m, 110]] };
  const point = profile({ ...plan, shape: diagonal }, south, () => 0).anchors[0];
  assert.equal(point.foreground, "자료 부족");
  assert.ok(point.observer);
  assert.equal(point.point.index, 1);
  assert.ok(sightSections(point, { azimuth: 0, altitude: 10 })[0].gaps.length);
  diagonal.vertices[0][2] = 130;
  assert.equal(profile({ ...plan, shape: diagonal }, south, () => 0).anchors[0].foreground, "가림");
  const shape = { type: "line", rule: "fixed", index: 2, percent: 50, source: "dem",
    vertices: [[905 * m, -50 * m, 40], [905 * m, 50 * m, 100], [1200 * m, 0, 110]] };
  const ground = (lat, lon) => Math.abs(lat / m - 905) < 0.1 && Math.abs(lon) < m ? NaN :
    Math.abs(lat / m - 1200) < 0.001 ? 110 : 0;
  assert.equal(profile({ ...plan, shape }, south, ground).anchors[0].foreground, "자료 부족");
  shape.source = "manual";
  shape.vertices[0][2] = 160;
  assert.equal(profile({ ...plan, shape }, south,
    lat => Math.abs(lat / m - 600) < 1 ? NaN : 0).anchors[0].foreground, "가림");
});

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
