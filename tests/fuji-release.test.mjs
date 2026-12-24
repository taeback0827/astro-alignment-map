import test from "node:test";
import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, sampleAt, sight, surveyGrid, terrain, viewpoint } from "../alignment.js";
import { localMinutes } from "../alignment.mjs";
import { fujiVerdict } from "../fuji-data.js";
import { importFujiPack } from "../fuji-pack.js";
import { rangesBetween } from "../timeline.js";

globalThis.Astronomy = Astronomy;
const zip = process.env.FUJI_PACK_ZIP;
// 검봉의 정상 건물과 주변 능선을 피해 가림 원인을 분리하는 연습용 전경
const plan = {
  latitude: 35.3594, longitude: 138.7303, elevationM: 3776, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
  target: "moon", moonCriterion: "center", offsetXDeg: 0, offsetYDeg: 2, toleranceDeg: 0.2,
};

test("후지산 v1.0.0 배포 ZIP의 구역별 가림과 양방향 역산", { skip: !zip }, async t => {
  const pack = await importFujiPack(await openAsBlob(zip));
  const height = await terrain(plan.latitude, plan.longitude, { pack });
  const day = localMinutes("2026-12-20", "Asia/Tokyo");
  async function loaded(evaluate) {
    let result;
    do result = evaluate();
    while (await height.load());
    return result;
  }
  function grid(zone) {
    const { lat, lon } = pack.zones.find(z => z.id === zone).center;
    return loaded(() => surveyGrid((x, y) => sampleAt(plan, lat, lon, height, x, y, 1.6, 1), 250));
  }
  const verdict = (site, minute) => fujiVerdict(site, alignment(plan, site, day[minute].time))[1];

  await t.test("A 다누키호에서 건물은 통과하지만 가까운 지형이 전경을 가린다", async () => {
    const site = await loaded(() => viewpoint(plan, 35.337, 138.562, height, 1.6, 1));
    assert.equal(site.fujiBuilding.state, "통과");
    assert.equal(site.trace.state, "가림");
    assert.equal(site.trace.range, "가림");
    assert.ok(Math.abs(site.trace.lastM - 5.94) < 0.02);
    assert.ok(Math.abs(site.trace.clearanceM + 6.33) < 0.02);
    assert.equal(verdict(site, 39), "blocked");
  });

  for (const { name, lat, lon, tile, id, src, h_m, distance, terrainState, state } of [
    { name: "B 가와구치호 항공 레이저 추정 높이", lat: 35.503, lon: 138.756,
      tile: [29013, 12923], id: 216570, src: "median", h_m: 6.54, distance: 14.69,
      terrainState: "가림", state: "blocked" },
    { name: "C 고텐바 시선 중간의 PLATEAU 건물", lat: 35.310248, lon: 138.927755,
      tile: [29029, 12944], id: 154062, src: "22215", h_m: 11.06, distance: 51.19,
      terrainState: "통과", state: "building" },
  ]) {
    await t.test(name, async () => {
      const raw = (await pack.readBuildings(...tile)).features.find(f => f.id === id);
      assert.equal(raw.properties.src, src);
      assert.equal(raw.properties.h_m, h_m);
      const site = await loaded(() => viewpoint(plan, lat, lon, height));
      const { terrainAz: az, terrainAlt: alt, fujiBuilding: building } = site;
      assert.equal(site.trace.state, terrainState);
      assert.equal(building.state, "가림");
      const { hit } = building;
      assert.equal(hit.id, id);
      assert.equal(hit.src, src);
      assert.equal(hit.h_m, h_m);
      assert.ok(Math.abs(hit.distance - distance) < 0.02);
      assert.equal(hit.height, height(hit.lat, hit.lon) + h_m);
      assert.ok(hit.height > hit.line);
      // B는 먼 지형도 가리므로 건물 진입 전후 1 m 구간을 따로 검사
      assert.equal(sight(site, az, alt, distance + 1, false).state, "통과");
      assert.equal(height.fujiRay(site, az, alt, distance - 1).state, "통과");
      assert.equal(height.fujiRay(site, az, alt, distance + 1).hit.id, id);
      assert.equal(height.fujiRay({ ...site, eye: site.eye + h_m }, az, alt, distance + 1).state, "통과");
      assert.equal(verdict(site, 39), state);
    });
  }

  await t.test("D 후지노미야 시가지에서 여러 건물의 가림과 높이 누락을 구분한다", async () => {
    const sites = await grid("D");
    const hits = sites.map(site => site.fujiBuilding.hit).filter(Boolean);
    assert.equal(new Set(hits.map(hit => hit.id)).size, 56);
    assert.ok(hits.every(hit => hit.src === "22207"));
    assert.equal(hits.filter(hit => hit.distance === 0).length, 23);
    const states = sites.map(site => verdict(site, 39));
    assert.equal(states.filter(state => state === "building").length, 56);
    assert.equal(states.filter(state => state === "blocked").length, 1);
    assert.equal(states.filter(state => state === "missing").length, 20);
    for (const site of sites.filter(site => !site.fujiBuilding.hit)) {
      assert.match(site.fujiBuilding.reason, /높이 누락/);
    }
  });

  await t.test("C 촬영지 역산과 표시 좌표로 다시 구한 하루 촬영 시간·최적 시각이 일치한다", async () => {
    const sites = await grid("C");
    assert.equal(sites.length, 77);
    assert.equal(day.length, 1440);
    const minutes = [38, 39, 40, 41];
    const candidates = await loaded(() => minutes.map(m =>
      sites.flatMap((site, i) => verdict(site, m) === "passed" ? [i] : [])));
    assert.deepEqual(candidates, [[], [15, 16], [16, 17], []]);

    // 양옆의 불일치 지점도 포함해 지도에 표시한 소수점 여섯 자리 좌표로 재계산
    const indices = [14, 15, 16, 17, 18];
    const fixed = await loaded(() => indices.map(i => {
      const { lat, lon } = sites[i];
      return viewpoint(plan, Number(lat.toFixed(6)), Number(lon.toFixed(6)), height);
    }));
    assert.deepEqual([fixed[2].lat, fixed[2].lon], [35.349497, 138.85]);
    const windows = await loaded(() => fixed.map(site =>
      rangesBetween(0, day.length - 1, m => alignment(plan, site, day[m].time).error)));
    assert.deepEqual(windows.map(ranges => ranges.map(r => [r.start, r.best, r.end])),
      [[], [[39, 39, 39]], [[39, 40, 40]], [[40, 40, 40]], []]);
    assert.deepEqual(minutes.map(m => windows.flatMap((ranges, i) =>
      ranges.some(r => r.start <= m && m <= r.end) ? [indices[i]] : [])), candidates);
  });
});
