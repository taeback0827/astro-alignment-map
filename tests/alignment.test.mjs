import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { skyConditions } from "../m31-sky.js";
import { alignment, skyPosition } from "../alignment.js";
import { photoDirection, project } from "../silhouette.js";
import { createSearch, framing, localMinutes, minuteIndex, inDirection, shootingTime } from "../alignment.mjs";

globalThis.Astronomy = Astronomy;
const plan = {
  latitude:35.36, longitude:138.73, elevationM:3776, cameraM:901.6, radiusKm:30,
  sensorWidthMm:36, sensorHeightMm:24, focalLengthMm:200,
  offsetXDeg:0, offsetYDeg:0, toleranceDeg:0.2, target:"moon", mode:"center"
};
const times = localMinutes("2026-12-20","Asia/Tokyo");
const sample = times[72].time;

test("달과 M31의 후보 경계와 고정 위치는 좌우·상하 오차를 따로 검사한다", () => {
  for (const target of ["moon", "M31"]) {
    const options = {...plan,target,toleranceXDeg:0.2,toleranceYDeg:0.02};
    const m = createSearch(options);
    const sky = m.sky(sample);
    const at = (offsetXDeg,offsetYDeg) =>
      createSearch({...plan,target,offsetXDeg,offsetYDeg}).candidate(sky).ll;
    for (const [x,y,expected] of [[0.18,0.01,true],[-0.20,0.02,true],[0.01,0.03,false]]) {
      const ll = at(x,y);
      assert.equal(m.inspect(sky,ll).matched,expected);
      assert.equal(Boolean(m.matches(sky,ll)),expected);
    }
    const ring = m.region(sky,m.candidate(sky)).map(ll=>m.inspect(sky,ll));
    assert.ok(ring.every(p=>p.matched && Math.abs(p.y)<=0.0200001));
    assert.ok(ring.some(p=>p.x>0.19999 && p.y>0.01999));
    const line = createSearch({...options,toleranceXDeg:0});
    assert.ok(line.matches(sky,at(0,0.01)));
    assert.equal(line.matches(sky,at(0.001,0.01)),null);
    const path = line.region(sky,line.candidate(sky));
    assert.ok(path.length >= 2 && path.every(ll=>line.matches(sky,ll)));
    const point = createSearch({...options,toleranceXDeg:0,toleranceYDeg:0});
    assert.deepEqual(point.region(sky,point.candidate(sky)),[]);
  }
});

const manual = { ...plan, target:"custom", targetName:"안드로메다", frameEpoch:"J2000",
  raUnit:"hours", ra:"00:42:44.330", dec:"+41:16:07.50" };

test("직접 입력한 J2000 방향은 다른 계획과 번갈아 계산해도 유지된다", () => {
  const first = createSearch(manual);
  const southern = {...manual,raUnit:"degrees",ra:"150",dec:"−00:30"};
  const other = createSearch(southern);
  const decimal = createSearch({...manual,ra:"10",dec:"-0.5"});
  const site = {observer:new Astronomy.Observer(plan.latitude,plan.longitude,plan.elevationM)};
  first.sky(sample);
  const separation = skyConditions(site,sample).separation;
  for (const model of [first, createSearch(JSON.parse(JSON.stringify(manual)))]) {
    const second = other.sky(sample);
    assert.deepEqual(second,decimal.sky(sample));
    assert.equal(skyConditions(site,sample).separation,separation);
    const terrain = skyPosition(southern,site,sample);
    assert.equal(terrain.azimuth,second.azimuth);
    assert.equal(terrain.altitude,second.altitude);
    assert.deepEqual(other.sky(sample),second);
    const sky = model.sky(sample);
    assert.ok(Math.abs(sky.azimuth-309.335361)<0.001);
    assert.ok(Math.abs(sky.altitude-16.723032)<0.001);
    assert.notDeepEqual(second,sky);
    assert.ok(model.candidate(sky));
  }
});

test("지원하지 않는 기준과 좌표 범위, 불완전한 타원은 거부한다", () => {
  for (const change of [{targetName:" "},{frameEpoch:"B1950"},{raUnit:"rad"},{ra:"24"},
    {raUnit:"degrees",ra:"360"},{ra:"-1"},{dec:"-90:00:01"},{dec:"+00:60"},
    {majorArcmin:2},{majorArcmin:1,minorArcmin:2,paDeg:0}]) {
    assert.throws(()=>createSearch({...manual,...change}), /직접 입력/);
  }
});

test("센서를 바꾸지 않고 세로 구도에서 오른쪽 4도 표식을 제외한다", () => {
  const camera = { ...plan, offsetXDeg: 4 };
  assert.doesNotThrow(() => createSearch(camera));
  for (const rollDeg of [-90, 90]) {
    assert.throws(() => createSearch({ ...camera, rollDeg }), /화각/);
    assert.doesNotThrow(() => createSearch({ ...camera, rollDeg, offsetXDeg: 0, offsetYDeg: 4 }));
  }
});

test("시계 방향으로 카메라를 돌리면 수평선은 반대로 돌고 역투영은 같은 하늘을 가리킨다", () => {
  const site = { az: 120, alt: 0 };
  const [x, y] = project(site, { az: 124, alt: 0 }, 200, framing({ ...plan, rollDeg: 30 }));
  assert.ok(Math.abs(Math.atan2(y, x) + Math.PI / 6) < 1e-12);
  for (const roll of [0, 30, -90, 90, 173]) {
    const lens = framing({ ...plan, rollDeg: roll, frameX: 100 / 3, frameY: 200 / 3 });
    const [u, v] = project(site, site, 200, lens);
    assert.ok(Math.abs(u + 6) < 1e-10 && Math.abs(v - 4) < 1e-10);
    const p = project(site, { az: 119, alt: 2 }, 200, lens);
    const sky = photoDirection(site, ...p, 200, lens);
    assert.ok(Math.abs(sky.az - 119) < 1e-10 && Math.abs(sky.alt - 2) < 1e-10);
  }
});

test("화면 배치를 바꿔도 같은 목표의 촬영지는 이동하지 않는다", () => {
  const target = { ...plan, offsetYDeg:4 };
  assert.throws(() => createSearch(target), /화각/);
  const wide = createSearch({ ...target, focalLengthMm:100 });
  const shifted = createSearch({ ...target, frameY:200/3 });
  const sky = wide.sky(sample);
  const point = wide.candidate(sky);
  assert.ok(point);
  assert.deepEqual(shifted.candidate(sky).ll, point.ll);
  assert.ok(shifted.inspect(sky, point.ll).matched);
});

test("05:40 출발, 설치 8분: 06:00 목표와 06:05 종료를 따로 비교한다", () => {
  assert.deepEqual(shootingTime(340,10,8,360,365),
    {ready:358, deadline:342, margin:2, remaining:7});
  assert.deepEqual(shootingTime(340,15,8,360,365),
    {ready:363, deadline:337, margin:-3, remaining:2});
});

test("진북 양쪽 경계는 포함하고 촬영 방향과 천체 간격은 따로 판정한다", () => {
  const settings = {...plan,target:"M31",offsetXDeg:1};
  for (const az of [359,1,5,355,6,180]) {
    const site = {az,alt:0,observer:{},foreground:"통과",height:()=>0,eye:10,distance:1000};
    const sky = {azimuth:az+1,altitude:0};
    const check = direction => alignment({...settings,direction},site,sample,sky);
    assert.ok(check().error < 1e-9);
    const r = check({az:0,width:5});
    if ([6,180].includes(az)) {
      assert.equal(r.state,"방향 불일치");
      assert.equal(r.error,undefined);
    } else assert.ok(r.error < 1e-9);
  }
});

test("대표 후보와 고정 위치에 같은 촬영 방향을 적용한다", () => {
  const search = az => createSearch({...plan,direction:{az,width:5}});
  const model = search(280), sky = model.sky(sample);
  const candidate = model.candidate(sky);
  assert.ok(model.matches(sky,candidate.ll));
  const opposite = search(100);
  assert.equal(opposite.candidate(sky),null);
  assert.equal(opposite.matches(sky,candidate.ll),null);
  assert.equal(opposite.inspect(sky,candidate.ll).bearing,candidate.bearing);
  const restricted = createSearch({...plan,direction:{az:100,width:5},dateDirection:{az:280,width:5}});
  assert.equal(restricted.candidate(sky),null);
  assert.equal(restricted.inspect(sky,candidate.ll).matched,false);
});

test("현지 날짜, 자정, 서머타임 누락과 중복", () => {
  assert.equal(sample.toISOString(), "2026-12-19T16:12:00.000Z");
  assert.equal(times.length,1440);
  const spring = localMinutes("2026-03-08","America/New_York");
  const autumn = localMinutes("2026-11-01","America/New_York");
  assert.equal(spring.length,1380);
  assert.ok(!spring.some(t=>t.label==="02:30"));
  assert.equal(autumn.length,1500);
  assert.ok(autumn.some(t=>t.label==="01:30 (두 번째)"));
  const second = minuteIndex(autumn, {startTime:"01:30", startOccurrence:"2"});
  assert.equal(autumn[second].time.toISOString(), "2026-11-01T06:30:00.000Z");
  assert.throws(() => minuteIndex(spring, {startTime:"02:30"}), /시각/);
});

test("전경 방위 제한은 후보와 고정 위치에 같은 방향으로 적용한다", () => {
  assert.ok(inDirection(359.5, {az:0, width:1}));
  const pin = [35.33546206162248, 138.89623472926797];
  for (const az of [280,100]) {
    const m = createSearch({...plan,direction:{az,width:1}});
    const sky = m.sky(sample);
    assert.equal(Boolean(m.candidate(sky)),az===280);
    assert.equal(Boolean(m.matches(sky,pin)),az===280);
  }
  const m = createSearch({...plan,offsetYDeg:2});
  const [lat,lon] = m.candidate(m.sky(sample)).ll;
  assert.ok(Math.abs(lat-35.329542)<1e-6 && Math.abs(lon-138.936096)<1e-6);
});

test("달과 M31의 방향을 독립 계산과 대조", () => {
  // PyEphem 4.2.1, 기압 0, 기준점의 방위각·고도와 후보 위치의 방위각
  for (const [target,az,alt,bearing] of [
    ["moon",280.164879,10.668554,280.261049],
    ["M31",309.335361,16.723032,309.382571]
  ]) {
    const model = createSearch({...plan,target});
    const s = model.sky(sample);
    const point = model.candidate(s);
    assert.ok(Math.abs(s.azimuth-az)<0.001);
    assert.ok(Math.abs(s.altitude-alt)<0.001);
    assert.ok(Math.abs(point.bearing-bearing)<0.001);
    assert.ok(model.matches(s,point.ll));
    const ring = model.region(s,point);
    assert.equal(ring.length,64);
    for (const ll of ring) assert.ok(model.matches(s,ll));
  }
});

for (const [offsetXDeg,offsetYDeg,toleranceDeg,fixed,minutes] of [
  [0.25,9,0.5,[35.354425,138.718569],[1049,1050,1051]],
  [0.01,-8,0.02,[35.357697,138.736014],[1210]],
]) {
  for (const minute of minutes) {
    test(`M31 고정 위치가 일치하는 ${times[minute].label}에 지도 후보도 일치`, () => {
      const model = createSearch({...plan,target:"M31",focalLengthMm:70,
        offsetXDeg,offsetYDeg,toleranceDeg});
      const s = model.sky(times[minute].time);
      assert.ok(model.matches(s,fixed), "고정 위치 불일치");
      const point = model.candidate(s);
      assert.ok(point, "지도 후보 없음");
      assert.ok(model.matches(s,point.ll), "지도 후보 재투영 불일치");
    });
  }
}

test("후보를 고정한 뒤 같은 위치의 일치 시각을 역산", () => {
  const m = createSearch(plan);
  const c = m.candidate(m.sky(sample));
  const hits = times.filter(t=>m.matches(m.sky(t.time),c.ll));
  assert.deepEqual(hits.map(t=>t.label),["01:11","01:12","01:13"]);
  assert.equal(m.candidate(m.sky(times[400].time)),null);
  const raised = createSearch({...plan,offsetYDeg:2});
  const sky = raised.sky(sample);
  assert.ok(raised.candidate(sky).metres > c.metres);
  assert.equal(raised.matches(sky,c.ll),null);
});

test("지붕 기준점과 카메라 높이 변경, 오차 0°", () => {
  const roof = {...plan,latitude:35.681,longitude:139.767,elevationM:40,cameraM:8,radiusKm:2,toleranceDeg:0};
  const m = createSearch(roof);
  const s = m.sky(sample);
  const c = m.candidate(s);
  const when = `2026-12-20 ${times[72].label} Asia/Tokyo · 달 방위 ${s.azimuth}°`;
  assert.ok(c, `후보 없음 · ${when} · 전경 35.681, 139.767 / 40 m`);
  const site = `${when} · 촬영지 ${c.ll} / 8 m`;
  // 184 m 이내의 국소 평면 근사. 원래 지붕까지의 동·북 거리와 높이를 두 경로에서 독립 대조한다.
  const east = (139.767 - c.ll[1]) * 90525.4;
  const north = (35.681 - c.ll[0]) * 110953.1;
  const reverse = m.matches(s,c.ll);
  assert.ok(reverse, `고정 위치 불일치 · ${site}`);
  for (const [stage, result] of [["후보", c], ["고정 위치", reverse]]) {
    const bearing = result.bearing * Math.PI / 180;
    const height = 8 + result.metres * Math.tan((s.altitude - result.y) * Math.PI / 180);
    for (const [axis, actual, expected] of [
      ["동", result.metres * Math.sin(bearing), east],
      ["북", result.metres * Math.cos(bearing), north],
      ["해발", height, 40],
    ]) {
      assert.ok(Math.abs(actual - expected) < 0.05,
        `${stage} · ${site} · 방위 ${result.bearing}° · ${axis} 예상 ${expected} m, 실제 ${actual} m`);
    }
  }
  assert.ok(Math.abs(c.metres-183.47)<0.1);
  assert.deepEqual(m.region(s,c),[]);
  const higher = createSearch({...roof,cameraM:12});
  assert.ok(higher.candidate(higher.sky(sample)).metres < c.metres);
  assert.throws(()=>createSearch({...roof,cameraM:40}),/카메라보다/);
});

test("탐색 반경과 화각에서 잘리는 구역도 동일한 투영 기준 적용", () => {
  const m = createSearch({...plan,offsetXDeg:2,offsetYDeg:-2,toleranceDeg:3});
  const s = m.sky(times[110].time);
  const c = m.candidate(s);
  assert.ok(c && m.matches(s,c.ll));
  for (const ll of m.region(s,c)) assert.ok(m.matches(s,ll));
  assert.throws(()=>createSearch({...plan,offsetYDeg:10}),/화각/);
  assert.throws(()=>createSearch({...plan,mode:"outline"}),/윤곽/);
  assert.throws(()=>createSearch({...plan,longitude:NaN}),/좌표/);
});
