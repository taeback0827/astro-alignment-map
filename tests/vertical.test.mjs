import test from "node:test";
import assert from "node:assert/strict";
import { terrain, sight } from "../alignment.js";
import { buildingRay } from "../roof.js";

const lat = 35, lon = 138;
const point = { lat, lon, baseValue: 100, value: 130 };
const raw = new Float32Array(65536).fill(130);
function sources() {
  const a = { id: "A", spacingM: 5, kind: "ground", zoom: 15, datum: "MSL", unit: "m",
    reference: "absolute", coverage: [137, 34, 138.0004, 36], updated: "2026", terms: "합성",
    readTile: () => ({ status: "ok", cells: new Float32Array(65536).fill(100) }) };
  const b = { ...a, id: "B", spacingM: 10, datum: "ELL", reference: "ellipsoid",
    coverage: [137.999, 34, 139, 36],
    geoid: { name: "시험 +30", from: "ELL", to: "MSL", heightM: 30, bounds: [137, 34, 138.01, 36] },
    seam: { base: "A", toleranceM: 0.1, basis: "합성 측량 오차", points: [{ ...point }] },
    readTile: () => ({ status: "ok", cells: raw }) };
  return [a, b];
}

async function check(pair) {
  const height = await terrain(lat, lon, { providers: [{ id: "mock", verticalBase: "A", sources: pair }] });
  const ray = () => sight({ lat, lon, height, eye: 105, errorM: 1 }, 90, 0, 150, false);
  ray();
  await height.load();
  return { height, trace: ray() };
}

test("해발 105 m 시선이 두 평지를 지나 지상 12 m 지붕에 가린다", async () => {
  const pair = sources();
  const { height, trace } = await check(pair);
  assert.equal(trace.state, "통과");
  assert.equal(trace.range, "통과");
  assert.equal(height(lat, lon), 100);
  const east = [lat, lon + 0.001];
  assert.equal(height(...east), 100);
  assert.equal(height.existing(...east), 100);
  assert.equal(height.far(...east), 100);
  assert.equal(height(lat, lon + 0.02), undefined);
  const source = height.cellSource(...east);
  assert.deepEqual(source.vertical.geoid, pair[1].geoid);
  assert.deepEqual(source.vertical.seam.residualsM, [0]);
  assert.equal((await check(pair)).height(...east), 100);
  assert.equal(raw[0], 130);
  const scene = { origin: [0, 0], point: [150, 0, 105], eye: 105, datum: "MSL", buildingDatum: source.datum,
    blocks: [{ id: "지붕", ring: [[90, -1, 1200], [90, 1, 1200]] }],
    roofHeights: { unit: "cm", reference: "ground", groundAt: () => height(...east) } };
  const hit = buildingRay(scene);
  assert.equal(hit.state, "가림");
  assert.equal(hit.hit.height, 112);
  scene.roofHeights.groundAt = () => null;
  assert.equal(buildingRay(scene).state, "자료 부족");
});

test("변환·단위·높이 종류·공통점·허용 근거가 불완전하면 경계를 미확인으로 둔다", async () => {
  for (const invalidate of [
    b => delete b.geoid, b => delete b.unit, b => delete b.reference, b => delete b.seam,
    b => b.geoid.to = "다른 기준", b => b.geoid.bounds = [139, 34, 140, 36],
    b => b.seam.basis = "", b => b.seam.toleranceM = -1, b => b.seam.points = [],
    b => b.seam.points[0].lon = 138.002, b => b.seam.points.push({ ...point, value: 131 }),
  ]) {
    const pair = sources();
    invalidate(pair[1]);
    const { height, trace } = await check(pair);
    assert.equal(height(lat, lon), 100);
    assert.equal(trace.state, "자료 부족", String(invalidate));
    assert.equal(trace.range, "미확인");
  }
});

test("검증점의 허용 잔차를 빼거나 실제 절벽을 평탄화하지 않는다", async () => {
  const pair = sources();
  pair[1].unit = "cm";
  pair[1].seam.points[0].value = 13005;
  pair[1].readTile = () => ({ status: "ok", cells: new Float32Array(65536).fill(15000) });
  const { height, trace } = await check(pair);
  assert.equal(height(lat, lon + 0.001), 120);
  assert.equal(trace.state, "가림");
});

test("원래 절대 표고인 자료에 지오이드 변환을 중복 적용하지 않는다", async () => {
  const pair = sources();
  const b = pair[1];
  b.reference = "absolute";
  b.datum = "MSL";
  b.seam.points[0].value = 100;
  b.readTile = function () {
    assert.equal(this.datum, "MSL");
    return { status: "ok", cells: new Float32Array(65536).fill(100) };
  };
  assert.equal((await check(pair)).trace.state, "자료 부족");
  delete b.geoid;
  assert.equal((await check(pair)).trace.state, "통과");
});
