import assert from "node:assert/strict";
import { openAsBlob, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { groundAt, roadLabel } from "../fuji-ground.js";
import test from "node:test";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, terrain, viewpoint } from "../alignment.js";
import { displacement } from "../alignment.mjs";
import { importFujiPack } from "../fuji-pack.js";
import { fujiVerdict } from "../fuji-data.js";
import { readFujiPoint } from "../fuji-point.js";
import { demPoint, findFujiShots, fujiBounds, inFuji, nextFujiDay, separateShots, shotWindow } from "../fuji-search.js";
import { orbitCamera } from "../fuji-scene.js";
import { fujiPlan } from "../studio-plan.js";

globalThis.Astronomy = Astronomy;
const zip = process.env.FUJI_PACK_ZIP;

test("후지산 네 구역만 허용하고 잘못된 표고, 출처, 취소를 거른다", async () => {
  for (const pair of [[35.31,138.55],[35.55,138.82],[35.46,138.945],[35.17,138.53]]) {
    assert.ok(inFuji(...pair));
  }
  for (const pair of [[35.5,138.6],[35.17,138.77],[NaN,138.6],[35.36,Infinity]]) {
    assert.ok(!inFuji(...pair));
  }
  assert.equal(demPoint(35.36,138.73,NaN,"DEM5A"), null);
  assert.equal(demPoint(35.36,138.73,3700,"unknown"), null);
  await assert.rejects(readFujiPoint(35.36,138.73,null,AbortSignal.abort()), {name:"AbortError"});
  await assert.rejects(findFujiShots({plan:fujiPlan(), signal:AbortSignal.abort()}), {name:"AbortError"});
});

test("가까운 시각의 지점도 거리와 자료 완전성 순으로 묶는다", () => {
  const a = {ll:[35.3,138.57], rank:1, error:.02};
  const b = {ll:[35.3,138.5703], rank:5, error:.0001};
  const c = {ll:[35.3,138.59], rank:1, error:.04};
  assert.deepEqual(separateShots([b,c,a]),[a,c]);
});

test("카메라에서 전경으로 보는 방위와 반경을 360도 회전 중 유지한다", () => {
  const camera = {lat:35.225,lon:138.614,ground:122.9};
  for (const point of [[35.3579237,138.7262321],[35.375,138.75],[35.54,138.812]]) {
    const start = displacement([camera.lat,camera.lon],point);
    for (const az of [...Array(361).keys(), 359.975, .001]) {
      const p = orbitCamera(point,camera,az);
      const view = displacement([p.lat,p.lon],point);
      assert.ok(Math.abs(view.metres - start.metres) < .001);
      assert.ok(Math.abs((view.bearing - az + 540) % 360 - 180) < .00001);
    }
  }
  assert.equal(orbitCamera([camera.lat,camera.lon],camera,10),undefined);
  assert.equal(orbitCamera([35.36,138.73],camera,NaN),undefined);
});

test("일직선은 같은 판정 등급에서 도로 거리보다 작은 구도 오차를 우선한다", () => {
  const near = {ll:[35.3,138.57],rank:1,error:.08,guide:{roadM:1}};
  const exact = {ll:[35.3,138.5703],rank:1,error:.0003,guide:{roadM:20}};
  assert.deepEqual(separateShots([near,exact]),[near]);
  assert.deepEqual(separateShots([near,exact],125,true),[exact]);
  assert.deepEqual(separateShots([near,{...exact,rank:5}],125,true),[near]);
});

const ground = JSON.parse(gunzipSync(readFileSync(new URL("../examples/fuji/ground.bin",import.meta.url))));
test("네 지역의 지도상 수면과 길을 확인하고, 자료 밖은 미확인으로 둔다", () => {
  assert.equal(Object.keys(ground).length,1094);
  for (const ll of [[35.344,138.56],[35.51,138.77],[35.415,138.874]]) {
    assert.deepEqual(groundAt(ground,ll),{ water:true });
  }
  assert.equal(groundAt(ground,[35.340916,138.555908]).roadM,4);
  assert.equal(groundAt(ground,[35.34204,138.56142]).roadM,33);
  assert.equal(groundAt(ground,[35.225,138.614]).roadM,16);
  assert.match(roadLabel(groundAt(ground,[0,0])),/미확인/);
  assert.match(roadLabel(groundAt(undefined,[35.35,138.7])),/미확인/);
});
test("호수 영역의 섬과 타일 경계 건너편 길을 구별한다", () => {
  const around = [[-20,-20],[20,-20],[20,20],[-20,20]];
  const island = around.map(p => p.map(x => x/2));
  const tile = {"16384/16384":[[[around,island]],[]],"16383/16384":[[],[[4086,-50,4086,50]]]};
  assert.equal(groundAt(tile,[0,0]).water,false);
  tile["16384/16384"][0][0].pop();
  assert.equal(groundAt(tile,[0,0]).water,true);
  tile["16384/16384"][0] = [];
  tile["16383/16383"] = [[],[]];
  tile["16384/16383"] = [[],[]];
  assert.equal(groundAt(tile,[0,0]).roadM,3);
});

test("실제 ZIP에서 예시에 없는 좌표의 전경, 촬영지와 분 단위 구간을 교차 검사한다", {skip:!zip}, async t => {
  const pack = await importFujiPack(await openAsBlob(zip));
  const signal = new AbortController().signal;
  const height = await terrain(35.36,138.73,{pack,signal});
  const base = fujiPlan();
  for (const [lat,lon] of [[35.34204,138.56142],[35.51,138.77],[35.345,138.85],[35.225,138.614]]) {
    const point = await readFujiPoint(lat,lon,pack,signal);
    height(lat,lon);
    await height.load();
    assert.deepEqual(point,demPoint(lat,lon,height(lat,lon),height.sourceAt(lat,lon)));
  }
  await t.test("일직선 구도와 카메라 방위 제한을 모든 촬영지에 함께 적용한다",async () => {
    const plan = {...base, focalLengthMm:105,offsetXDeg:0,offsetYDeg:1.934,toleranceXDeg:.001,
      direction:{az:90,width:10}};
    const {matches} = await findFujiShots({plan,pack,signal,ground});
    assert.ok(matches.length>0);
    for (const {site,answer} of matches) {
      assert.ok(Math.abs(site.az-90)<=10);
      assert.ok(Math.abs(answer.x)<=.001);
      assert.ok(Math.abs(answer.y-1.934)<=.2);
    }
    const reverse = await findFujiShots({plan:{...plan,direction:{az:270,width:3}},pack,signal,ground});
    assert.ok(reverse.stats.direction>0);
    assert.ok(reverse.matches.every(p => Math.abs(p.site.az-270)<=3));
  });
  await t.test("네 구역 모서리 16곳에서 원본 경계 표고와 시선 검사 높이를 일치시킨다", async () => {
    assert.deepEqual(pack.manifest.zones.map(z => z.bbox),fujiBounds);
    for (const [w,s,e,n] of fujiBounds) for (const lat of [s,n]) for (const lon of [w,e]) {
      const selected = await readFujiPoint(lat,lon,pack,signal);
      height(lat,lon);
      await height.load();
      assert.deepEqual(selected,demPoint(lat,lon,height(lat,lon),height.sourceAt(lat,lon)));
    }
  });
  await t.test("동쪽 사면의 좌표를 움직이지 않고 같은 고정 위치에서 일치 여부를 재계산한다", async () => {
    const plan = {...base, ...await readFujiPoint(35.375,138.75,pack,signal), demSurface:true};
    const {matches,rows} = await findFujiShots({plan,pack,signal,ground});
    assert.ok(matches.every(shot => shot.guide?.water === false));
    assert.ok(Number.isFinite(matches[0].guide.roadM));
    assert.ok(matches.length >= 3);
    assert.ok(matches.every(p => inFuji(...p.ll)));
    for (const [i,p] of matches.entries()) {
      assert.ok(matches.slice(i+1).every(q => displacement(p.ll,q.ll).metres >= 125));
    }
    assert.equal(plan.latitude,35.375);
    assert.equal(plan.longitude,138.75);
    const shot = matches[0];
    const {start,end} = await shotWindow(plan,shot,rows,signal);
    assert.ok(start <= shot.best && shot.best <= end);
    const expected = shot.partial ? "partial" : "passed";
    for (let j = start-1; j <= end+1; j++) {
      if (!rows[j]) continue;
      let state;
      do {
        const site = viewpoint(plan,...shot.ll,height);
        state = fujiVerdict(site,alignment(plan,site,rows[j].time))[1];
      } while (await height.load());
      assert.equal(state === expected, j >= start && j <= end);
    }
    const closed = {kind:"closed",points:[[35,138],[36,138],[36,139],[35,139]]};
    const timed = matches.find(s => s.label === "04:25");
    assert.ok(timed);
    const openSpan = await shotWindow(plan,timed,rows,signal);
    assert.ok(openSpan.end > timed.best);
    const since = +rows[timed.best+1].time;
    const gated = await shotWindow(plan,timed,rows,signal,[{...closed,start:since,end:since+60000}]);
    assert.equal(gated.end,timed.best);
    assert.equal(gated.start,openSpan.start);
    const bad = {...plan, elevationM:plan.elevationM+1};
    await assert.rejects(findFujiShots({plan:bad,pack,signal}), /높이가 다릅니다/);
  });
  await t.test("호수 위로 향한 실제 교차점은 촬영지에서 뺀다", async () => {
    const point = await readFujiPoint(35.36044,138.733991,pack,signal);
    const {stats, matches} = await findFujiShots({plan:{...base,...point},pack,signal,ground});
    assert.ok(stats.water > 0);
    assert.ok(matches.length > 0);
    assert.ok(matches.every(p => !groundAt(ground,p.ll)?.water));
  });
  await t.test("전경을 그대로 두고 결과가 있는 첫 현지 날짜만 제안한다", async () => {
    const point = await readFujiPoint(35.32125,138.64375,pack,signal);
    const plan = Object.freeze({...base,...point});
    const {matches,stats,reasons,example} = await findFujiShots({plan,pack,signal,ground});
    assert.equal(matches.length,0);
    assert.equal(stats.blocked,reasons.foreground+reasons.sky+reasons.building);
    assert.equal(stats.missing,reasons.heights+reasons.coverage+reasons.unknown);
    assert.ok(reasons.heights > 0 && example.distance > 0);
    assert.ok(inFuji(...example.at));
    assert.equal(groundAt(ground,example.from).water,false);
    const searched = [];
    const next = await nextFujiDay({plan,pack,signal,ground,progress:d => searched.push(d)});
    assert.deepEqual(searched,["2027-02-21"]);
    assert.equal(next.date,searched[0]);
    assert.equal(next.count,2);
    assert.equal(next.label,"18:41");
    assert.equal(plan.date,"2027-02-20");
    assert.equal(point.latitude,plan.latitude);
    const abort = new AbortController();
    await assert.rejects(nextFujiDay({plan:{...plan,date:"2028-02-28"},pack,signal:abort.signal,
      progress(day) { assert.equal(day,"2028-02-29"); abort.abort(); }}), {name:"AbortError"});
  });
  await t.test("후보가 없는 주는 날짜를 바꾸지 않고 7일에서 멈춘다", async () => {
    const point = await readFujiPoint(35.17000212,138.68250132,pack,signal);
    const plan = {...base,...point,date:"2027-12-29"};
    const days = [];
    const result = await nextFujiDay({plan,pack,signal,ground,progress:d => days.push(d)});
    assert.equal(days.length,7);
    assert.deepEqual(result,{date:"2028-01-05",count:0});
    await assert.rejects(nextFujiDay({plan,pack,signal,after:"2027-12-11"}),/날짜/);
    const stop = new AbortController();
    await assert.rejects(nextFujiDay({plan,pack,signal:stop.signal,after:result.date,
      progress(day) {assert.equal(day,"2028-01-06");stop.abort();}}),{name:"AbortError"});
  });
  await t.test("분화구 안쪽을 몰래 옮기지 않고 별도 능선을 제안한다", async () => {
    const point = await readFujiPoint(35.363,138.731,pack,signal);
    const plan = {...base, ...point};
    const {stats,alternative,matches} = await findFujiShots({plan,pack,signal});
    assert.equal(matches.length,0);
    assert.ok(stats.blocked > 0);
    assert.ok(alternative.distance > 0 && alternative.distance <= 1500);
    assert.notEqual(alternative.point.latitude,plan.latitude);
    assert.equal(plan.latitude,point.latitude);
    const next = await findFujiShots({plan:{...plan,...alternative.point},pack,signal});
    assert.ok(next.matches.length);
  });
  await t.test("다른 천체와 날짜를 독립 계산하고 진행 중 취소를 전달한다", async () => {
    const point = await readFujiPoint(35.3592187,138.7314677,pack,signal);
    const plan = {...base,...point, target:"M31", date:"2027-01-08", offsetYDeg:2, frameY:60};
    const {matches} = await findFujiShots({plan,pack,signal});
    assert.ok(matches.length > 0);
    const abort = new AbortController();
    await assert.rejects(findFujiShots({plan,pack,signal:abort.signal,progress:() => abort.abort()}),{name:"AbortError"});
  });
});
