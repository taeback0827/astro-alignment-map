import test from "node:test";
import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { pixel, terrain, sight, sightSections, ridge, terrainDepths, viewpoint, sampleAt } from "../alignment.js";
import { terrainSuggestions } from "../ridge.js";
import { profile } from "../foreground.js";
import { importFujiPack } from "../fuji-pack.js";

globalThis.Astronomy = Astronomy;
const lat = 35.360738, lon = 138.727373;
const manifest = { terrain: { zoom: 15, tile_size: 256 } };

function chunk(name, data) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(name, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

// 실제 ZIP 없이도 분할 IDAT와 B 채널 결측을 검사하는 합성 격자
function tile(x, y, source, dm = 100) {
  const raw = Buffer.alloc(769 * 256);
  for (let i = 0; i < 256; i++) {
    for (let j = 0; j < 256; j++) raw[i * 769 + 3 * j + 3] = 5;
  }
  const offset = y * 769 + x * 3 + 1;
  raw.writeUInt16BE(dm, offset);
  raw[offset + 2] = source;
  const data = deflateSync(raw);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.from("00000100000001000802000000", "hex")),
    chunk("IDAT", data.subarray(0, 7)), chunk("IDAT", data.subarray(7)), chunk("IEND", Buffer.alloc(0))]);
}

test("Z15의 6 cm 대각선 셀을 전경·천체·단면·능선·사진 깊이에서 빠짐없이 검사한다", async () => {
  const png = tile(71, 36, 10, 37678);
  const pack = { manifest, readTerrain: async () => png };
  const height = await terrain(lat, lon, { pack });
  assert.equal(height.zoom, 15);
  assert.equal(height(lat, lon), 0);
  assert.equal(height.sourceAt(lat, lon), "DEM5A");
  assert.deepEqual(pixel(lat, lon, 15), [7426886, 3312425]);
  const site = { lat, lon, eye: 1.6, ground: 0, height, distance: 40, az: 25, alt: 0 };
  for (const section of sightSections(site, { azimuth: 25, altitude: 0 }, false, 40)) {
    assert.equal(section.trace.state, "가림");
    assert.deepEqual(section.trace.sources, ["DEM5A", "DEM10B"]);
    assert.ok(section.first.m > 17.55 && section.first.m < 17.57);
    assert.equal(section.first.source, "DEM10B");
    assert.equal(section.first.height, 3767.8);
  }
  const ray = ridge(site, 25);
  assert.equal(ray.point[2], 3767.8);
  assert.equal(ray.source, "DEM10B");
  assert.equal(height(ray.point[0], ray.point[1]), ray.point[2]);
  const { samples } = terrainDepths(site, site);
  assert.ok(samples.some(s => s.height === 3767.8 && s.m > 17.55 && s.m < 17.63));
});

test("누락·외부·잘못된 PNG는 Z11로 대체하지 않고 요청을 합친다", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("외부 요청"); });
  for (const png of [null, tile(71, 36, 0), tile(71, 36, 7), new Uint8Array(80)]) {
    const calls = [];
    const pack = { manifest, async readTerrain(x, y) { calls.push([x, y]); return png; } };
    const height = await terrain(lat, lon, { pack });
    assert.deepEqual(calls, [[29011, 12939]]);
    const trace = sight({ lat, lon, eye: 1.6, height }, 25, 0, 40, false);
    assert.equal(trace.state, "자료 부족");
    if (height(lat, lon) === 0) assert.ok(trace.partial.start > 17.55);
    else assert.equal(height.sourceAt(lat, lon), undefined);
    height(lat, lon + 0.02);
    height(lat, lon + 0.02);
    await Promise.all([height.load(), height.load()]);
    assert.equal(height.load(), undefined);
    assert.equal(calls.length, 2);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("사진 타일 예약과 실제 능선의 경선·위선·위도 정점 통과가 일치한다", async () => {
  const png = tile(71, 36, 10);
  const pack = { manifest, readTerrain: async () => png };
  const height = await terrain(lat, lon, { pack });
  const site = { lat, lon, eye: 1.6, distance: 16000, height };
  const azimuths = [0, 89.92, 90, 180, 243.5, 270.05];
  assert.equal(height.queueRays(site, azimuths), true);
  await height.load();
  assert.equal(height.queueRays(site, azimuths), false);
  for (const az of azimuths) assert.equal(ridge(site, az).missing, false);
  assert.equal(height.load(), undefined);
});

test("Z15 읽기 전·도중 취소가 누락이나 재시도로 바뀌지 않는다", async () => {
  const controller = new AbortController();
  let calls = 0;
  const pack = { manifest, async readTerrain() { calls++; controller.abort(); return null; } };
  await assert.rejects(terrain(lat, lon, { pack, signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(calls, 0);
  await assert.rejects(terrain(lat, lon, { pack, signal: controller.signal }), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("Z15 면의 한 셀 봉우리를 윤곽과 추천에 반영하고 과대 영역을 미확인으로 남긴다", async () => {
  const png = tile(70, 41, 5, 1000);
  const height = await terrain(lat, lon, { pack: { manifest, readTerrain: async () => png } });
  const vertices = [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([y, x]) => [lat + y * 0.00015, lon + x * 0.00015]);
  const shape = { vertices, type: "area", source: "dem", rule: "highest", percent: 50 };
  const plan = { latitude: lat, longitude: lon, elevationM: 100, radiusKm: 30, shape };
  const camera = viewpoint(plan, lat - 0.001, lon, height);
  assert.equal(profile(plan, camera, height).anchors[0].point.z, 100);
  assert.deepEqual(terrainSuggestions(shape, height).result.map(r => r.value), [100]);
  const large = { ...shape, vertices: [[32, 128], [32, 139], [40, 139], [40, 128]] };
  assert.equal(terrainSuggestions(large, height).missing, true);
});

const zip = process.env.FUJI_PACK_ZIP;
test("배포 ZIP의 검봉 격자와 전경 기준점을 구별하고 두 원자료의 시선을 확인한다", { skip: !zip }, async () => {
  const pack = await importFujiPack(await openAsBlob(zip));
  const height = await terrain(lat, lon, { pack });
  assert.equal(height(lat, lon), 3767.8);
  assert.equal(height.sourceAt(lat, lon), "DEM5A");
  const plan = { latitude: lat, longitude: lon, elevationM: 3776, radiusKm: 30 };
  let site;
  do site = viewpoint(plan, 35.36, 138.554, height);
  while (await height.load());
  assert.equal(site.ground, 840.6);
  assert.equal(site.eye, 842.2);
  assert.equal(site.trace.state, "통과");
  assert.equal(site.foreground, "가림");
  assert.equal(site.fujiBuilding.hit.id, 16);
  assert.equal(site.fujiBuilding.hit.h_m, 11.18);
  assert.ok(Math.abs(site.distance - site.fujiBuilding.hit.distance - 16.97) < 0.02);
  assert.deepEqual(site.trace.sources, ["DEM5A", "DEM10B"]);
  assert.ok(site.trace.sameCellM > 8);

  // 서쪽 8·9번은 정상 약 8 m 앞의 다른 DEM 셀에서 가림
  for (const [east, clearance] of [[500, -0.696], [750, -0.736]]) {
    do site = sampleAt(plan, 35.338, 138.6, height, east, -750, 1.6, 1);
    while (await height.load());
    assert.equal(site.foreground, "가림");
    assert.equal(site.trace.range, "경계");
    assert.ok(Math.abs(site.trace.clearanceM - clearance) < 0.01);
    assert.ok(Math.abs(site.distance - site.trace.lastM - 8.22) < 0.02);
  }
});
