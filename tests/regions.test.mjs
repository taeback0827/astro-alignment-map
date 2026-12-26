import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { contourContact } from "../alignment.js";
import { match, profile, segmentPoint } from "../foreground.js";
import { terrainSuggestions } from "../ridge.js";
import { latLon, north } from "../roof.js";
import { containsEligible, edgeFor, validateShape } from "../regions.js";

globalThis.Astronomy = Astronomy;
const m = 1 / 111195;
const plan = {
  latitude: 1000 * m, longitude: 0, radiusKm: 30, target: "moon", moonCriterion: "center",
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.001,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 100,
};
const south = { lat: 0, lon: 0, eye: 1.6 };
const flat = () => 0;
const time = new Date("2026-12-20T13:40Z");
const ring = d => [[-d, -d], [-d, d], [d, d], [d, -d]].map(([y, x]) => [(1000 + y) * m, x * m, 10]);
const outer = { start: 0, role: "outer" };
const courtyard = {
  type: "area", source: "manual", vertices: [...ring(20), ...ring(5)],
  paths: [outer, { start: 4, role: "hole" }], rule: "fixed", index: -1, percent: 50,
};

test("시선과 겹치는 제외 변의 DEM 봉우리는 면 내부 표본으로도 선택하지 않는다", () => {
  const shape = { type: "area", source: "dem", percent: 50, excludedEdges: [3],
    vertices: [[900, 0], [900, 100], [1100, 100], [1100, 0]].map(([y, x]) => [y * m, x * m, 10]) };
  for (const zoom of [11, 15]) {
    const width = zoom === 15 ? 4 : 0.001;
    const height = (lat, lon) => Math.abs(lon / m) < 0.01 && Math.abs(lat / m - 930) < width ? 500 : 10;
    height.zoom = zoom;
    for (const rule of ["highest", "any"]) {
      const view = profile({ ...plan, shape: { ...shape, rule } }, south, height);
      assert.equal(Math.max(...view.anchors.map(a => a.point.z)), 10);
      const peak = view.columns.flatMap(c => c.sites).find(s => s.point.z === 500);
      assert.equal(peak.eligible, false);
    }
  }
});

test("두 번째 능선의 고정 선분이 첫 번째 능선과 가상의 달 접촉을 만들지 않는다", () => {
  const shape = { type: "line", source: "dem", rule: "segment", percent: 50,
    vertices: [[1000, -200], [1000, -2], [900, 0], [1100, 0], [1100, 220]]
      .map(([y, x]) => [y * m, x * m, 0]), paths: [outer, { start: 2, role: "part" }] };
  const height = lat => Math.abs(lat / m - 1000) < 0.001 ? 100 : 0;
  shape.segment = segmentPoint(shape, 2, 3, 0.5, height);
  for (const selected of [shape, { ...shape, rule: "fixed", index: -1, pin: shape.segment.point }]) {
    const { columns } = profile({ ...plan, shape: selected }, south, height);
    const contact = contourContact({ azimuth: 359.94232, altitude: 5.896613, radiusDeg: 0.25 }, columns);
    assert.ok(contact.gap > 0.006 && contact.gap < 0.007, `실제 간격: ${contact.gap}`);
  }
});

test("40 m 지붕의 10 m 중정 내부는 고정할 수 없고 안쪽 처마는 양방향으로 고정된다", () => {
  for (const hole of [ring(5), ring(5).reverse()]) {
    const shape = { ...courtyard, vertices: [...ring(20), ...hole], pin: [1000 * m, 0, 10] };
    assert.equal(validateShape(shape), "");
    assert.equal(profile({ ...plan, shape }, south, flat).anchors[0].needsReselection, true);
    assert.equal(containsEligible(shape, hole[0]), true);
    assert.equal(edgeFor(shape, 3, 4), undefined);
    for (const [a, b] of [[4, 7], [7, 4]]) {
      shape.rule = "segment";
      shape.segment = segmentPoint(shape, a, b, 0.5);
      const anchor = profile({ ...plan, shape }, south, flat).anchors[0];
      assert.ok(Math.abs(anchor.point.longitude / m + 5) < 1e-8);
    }
  }
});

test("서로 닿거나 포함되는 구멍과 존재하지 않는 변은 거부한다", () => {
  for (const d of [2, 5, 10, 25]) {
    assert.notEqual(validateShape({ ...courtyard, vertices: [...courtyard.vertices, ...ring(d)],
      paths: [...courtyard.paths, { start: 8, role: "hole" }] }), "");
  }
  for (const excludedEdges of [[-1], [8], [1, 1], ["1"]])
    assert.notEqual(validateShape({ ...courtyard, excludedEdges }), "");
  assert.equal(containsEligible({ type: "line", vertices: ring(20) }, [1000 * m, 0]), false);
});

test("표본보다 좁은 두 정상 사이에서만 맞는 달은 불일치이며 윤곽도 끊긴다", t => {
  const shape = { type: "line", source: "manual", rule: "any", percent: 50,
    vertices: [-200, 1, 3, 200].map(x => [1000 * m, x * m, 100]),
    paths: [outer, { start: 2, role: "part" }] };
  const sky = { azimuth: Math.atan2(2 * 6378137, 1000 * 6335439) * 180 / Math.PI, altitude: 5.64654 };
  t.mock.method(Astronomy, "Horizon", () => sky);
  const result = s => match(plan, profile({ ...plan, shape: s }, south, flat), time);
  assert.ok(result({ ...shape, paths: undefined }).error < 0.001);
  assert.equal(result(shape).state, "불일치");
  assert.equal(result({ ...shape, rule: "position", percent: 50.5 }).state, "불일치");
  const view = profile({ ...plan, shape }, south, flat);
  const contact = contourContact({ ...sky, radiusDeg: 0.01 }, view.columns);
  assert.ok(contact.gap > 0.04);
  assert.deepEqual(terrainSuggestions({ ...shape, vertices: shape.vertices.map(([y, x], i) =>
    [y, x, [90, 10, 90, 70][i]]) }).result, []);
});

test("제외한 앞턱은 최고점 후보가 아니지만 뒷봉우리 시선을 가린다", () => {
  const shape = { type: "line", source: "manual", rule: "fixed", index: 2, percent: 50,
    vertices: [[905, -50, 100], [905, 50, 100], [1200, 0, 110], [1200, 100, 100]]
      .map(([y, x, z]) => [y * m, x * m, z]),
    paths: [outer, { start: 2, role: "part" }], excludedEdges: [0] };
  const view = (camera = south) => profile({ ...plan, shape }, camera, flat);
  assert.equal(view().anchors[0].foreground, "가림");
  assert.equal(view({ lat: 2000 * m, lon: 0 }).anchors[0].foreground, "통과");
  shape.rule = "highest";
  assert.ok(view().anchors[0].point.latitude > 1199 * m);
  shape.rule = "fixed";
  shape.vertices[0][2] = null;
  assert.equal(view().anchors[0].foreground, "자료 부족");
});

test("중정을 지나는 열에서 제외 내부만 빼고 앞쪽 DEM 봉우리와 Z15 고정 번호를 보존한다", () => {
  const shape = { ...courtyard, source: "dem", rule: "highest", vertices: [...ring(100), ...ring(25)] };
  const height = (lat, lon) => Math.abs(lon / m) < 15 && Math.abs(lat / m - 930) < 0.001 ? 500 :
    Math.abs(lat / m - 1000) < 15 && Math.abs(lon / m) < 15 ? 900 : 10;
  assert.equal(profile({ ...plan, shape }, south, height).anchors[0].point.z, 500);
  height.zoom = 15;
  const fixed = profile({ ...plan, shape: { ...shape, rule: "fixed", index: 3 } }, south, height);
  assert.equal(fixed.anchors[0].point.index, 3);
});

test("중정 통과는 실제 벽과 개구부 자료로만 확정하며 전경과 천체를 함께 검사한다", () => {
  const wall = { id: "중정", ring: [[-5, -5, 25], [5, -5, 25], [5, 5, 25], [-5, 5, 25]] };
  const shape = { ...courtyard, pin: [...latLon([0, 18]), 20],
    vertices: [[-20, -20, 1], [20, -20, 1], [20, 20, 30], [-20, 20, 30], ...wall.ring]
      .map(p => [...latLon(p), p[2]]) };
  const [lat, lon] = latLon([0, -100]);
  const check = blocks => {
    const site = profile({ ...plan, shape, foreground: "building" }, { lat, lon }, flat, blocks).anchors[0];
    return [site.foreground, site.buildingTrace(-north * 180 / Math.PI, 8, 150, false).state];
  };
  assert.deepEqual(check([]), ["자료 부족", "자료 부족"]);
  assert.deepEqual(check([wall]), ["가림", "가림"]);
  assert.deepEqual(check([{ ...wall, openEdges: [0, 2] }]), ["통과", "통과"]);
  assert.deepEqual(check([{ id: "앞 건물", ring: [[-10, -50, 20], [10, -50, 20]] }]), ["가림", "가림"]);
});
