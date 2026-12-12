import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import {createSearch, localMinutes} from "../alignment.mjs";

globalThis.Astronomy = Astronomy;
const plan = {
  latitude:35.36, longitude:138.73, elevationM:3776, cameraM:901.6,
  radiusKm:30, focalLengthMm:200, sensorWidthMm:36, sensorHeightMm:24,
  offsetXDeg:0, offsetYDeg:0, toleranceDeg:0.2, target:"moon", mode:"center"
};
const time = new Date("2026-12-19T16:12:00Z");

test("호숫가 예제의 시각, 좌표 범위, 닫힌 다각형, 추천 대상", () => {
  const data = JSON.parse(readFileSync(new URL("../examples/lakeside.json",import.meta.url),"utf8"));
  const [west,south,east,north] = data.bounds;
  const ids = new Set(data.places.map(place=>place.id));
  assert.equal(ids.size,data.places.length);
  assert.equal(data.frames.length,11);
  for (const [i,frame] of data.frames.entries()) {
    assert.equal(frame.time,"20:"+(10+i));
    assert.ok(frame.ring.length>=4);
    assert.deepEqual(frame.ring.at(-1),frame.ring[0]);
    for (const point of frame.ring) {
      assert.equal(point.length,2);
      const [x,y] = point;
      assert.ok(point.every(Number.isFinite) && x>=west && x<=east && y>=south && y<=north);
    }
  }
  for (const id of data.expected.recommendedAt2015) {
    assert.ok(ids.has(id));
    const place = data.places.find(p=>p.id===id);
    assert.notEqual(place.access,"prohibited");
    assert.notEqual(place.nightAccess,"prohibited");
  }
});

test("후지산 표본의 달 방향을 PR #14에 기록된 Horizons 굴절 제외 값과 대조", () => {
  const at = createSearch({...plan,latitude:35.349496605,longitude:138.852756342,
    elevationM:860.59+1.6,cameraM:1.6});
  const s = at.sky(new Date("2026-12-19T15:41:00Z"));
  assert.ok(Math.abs(s.azimuth-276.018034)<0.02);
  assert.ok(Math.abs(s.altitude-16.573428)<0.02);
});

test("중심 겹침은 허용 오차를 넓혀도 달 원반을 벗어나지 않음", () => {
  const m = createSearch({...plan,toleranceDeg:4});
  const s = m.sky(time);
  const c = m.candidate(s);
  const radius = Math.asin(1737400/s.distance)*180/Math.PI;
  const ring = m.region(s,c);
  assert.equal(ring.length,64);
  for (const ll of ring) {
    const p = m.matches(s,ll);
    assert.ok(p && p.error<=radius+1e-6);
  }
  const raised = createSearch({...plan,offsetYDeg:2});
  assert.equal(m.matches(s,raised.candidate(s).ll),null);
});

test("하루 동안 달과 M31의 후보를 고정 위치에서 재검증", () => {
  const day = localMinutes("2026-12-20","Asia/Tokyo");
  for (const target of ["moon","M31"]) {
    const model = createSearch({...plan,target});
    let count = 0;
    for (const {time,label} of day) {
      const sky = model.sky(time);
      const c = model.candidate(sky);
      if (!c) continue;
      count++;
      assert.ok(c.metres>0 && c.metres<=30000);
      assert.ok(model.matches(sky,c.ll),target+" "+label);
    }
    assert.ok(count>0 && count<day.length);
  }
});

test("반경, 위경도, 장비와 오차의 잘못된 설정 거부", () => {
  for (const params of [{radiusKm:0},{radiusKm:101},{latitude:84},{longitude:181},
    {cameraM:3776},{focalLengthMm:0},{sensorHeightMm:0},{toleranceDeg:-1},
    {target:"unknown"},{sensorWidthMm:Infinity}]) {
    assert.throws(()=>createSearch({...plan,...params}));
  }
  assert.throws(()=>localMinutes("2026-12-20","No/Such_Zone"));
});
