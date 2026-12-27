import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { sightSections, viewpoint } from "../alignment.js";
import { surfaceRay, readSurface } from "../surface.js";

globalThis.Astronomy = Astronomy;
const degree = 180 / (Math.PI * 6371000);
const site = viewpoint({ latitude: 35 + 100 * degree, longitude: 139, elevationM: 110.4, radiusKm: 1 },
  35, 139, () => 100);
const front = { az: site.terrainAz, alt: site.terrainAlt, limit: site.distance };
const sample = (value, kind) => readSurface(`${35 + 50 * degree},139,0.1,${value},${kind}`);

test("지면만으로 카메라와 전경을 결정하고 DSM과 CHM은 각각 한 번만 적용", () => {
  assert.equal(site.eye, 101.6);
  assert.equal(site.trace.state, "통과");
  for (const cells of [sample(108, "DSM"), sample(8, "CHM")]) {
    const { hits, gaps } = surfaceRay(site, front, cells, { distance: 50, id: 18, height: 108 });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].roofId, 18);
    assert.equal(hits[0].top, 108);
    assert.ok(Math.abs(hits[0].line - 106) < 0.01);
    assert.equal(gaps.length, 2);
    assert.equal(site.eye, 101.6);
  }
  assert.equal(surfaceRay(site, front, sample(105, "DSM"), { distance: 50, height: 108 }).hits.length, 0);
  assert.equal(surfaceRay(site, front, []).sampled, false);
});

test("천체 중심과 전경의 방위·고도·검사 범위가 독립적", () => {
  const sky = { azimuth: 90, altitude: 2, overlap: true };
  const sections = sightSections(site, sky, true, 150);
  assert.equal(sections[1].az, 90);
  const cells = sample(8, "CHM");
  const ray = { ...sections[1], alt: sky.altitude };
  assert.equal(surfaceRay(site, ray, cells).sampled, false);
  assert.equal(surfaceRay(site, { ...ray, az: 0 }, cells).hits.length, 1);
  assert.equal(surfaceRay(site, { ...front, alt: 20 }, cells).hits.length, 0);
  assert.equal(surfaceRay(site, { ...front, limit: 40 }, cells).sampled, false);
});

test("지면 결측은 수관 미확인, 절대 표면은 독립 검사", () => {
  for (const value of [undefined, NaN, null, "100"]) {
    const missing = { ...site, height: () => value };
    const result = surfaceRay(missing, front, sample(8, "CHM"));
    assert.equal(result.missing, 1);
    assert.equal(result.sampled, false);
    assert.equal(surfaceRay(missing, front, sample(108, "DSM")).hits.length, 1);
  }
  for (const row of ["35,,1,8,CHM", "35,139,1,-1,CHM", "91,139,1,9,DSM", "35,139,1,8,DTM"])
    assert.throws(() => readSurface(row));
});
