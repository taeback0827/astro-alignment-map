import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import test from "node:test";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, sampleAt, surveyGrid, terrain, viewpoint } from "../alignment.js";
import { localMinutes } from "../alignment.mjs";
import { fujiVerdict } from "../fuji-data.js";
import { importFujiPack } from "../fuji-pack.js";
import { exampleCenter, fujiExample, rankShot, scanDay, shotOrder } from "../shot-search.js";
import { summitPoint } from "../summit.js";

globalThis.Astronomy = Astronomy;
const zip = process.env.FUJI_PACK_ZIP;

test("낮·부분 통과·접근 미확인을 구분하고 출입 통제·결측·가림은 추천하지 않는다", () => {
  const plan = fujiExample();
  const [lat, lon] = exampleCenter(plan.target);
  const site = { lat, lon, observer:new Astronomy.Observer(lat, lon, plan.cameraM) };
  const day = new Date("2027-01-08T11:39:00+09:00"), night = new Date("2027-01-08T23:51:00+09:00");
  const path = { start: +day, end: +night + 1, open:true, kind:"walkway", points:[[lat, lon-1], [lat, lon+1]] };
  const closed = { ...path, kind:"closed", points:[[35,138], [36,138], [36,139], [35,139]] };
  const rank = (date, evidence = [], kind = "passed", error = .05) =>
    rankShot(plan, site, date, evidence, kind, error);
  assert.equal(rank(day).light, "낮");
  assert.equal(rank(night).light, "밤");
  assert.equal(rank(night, [path, closed]), undefined);
  for (const style of ["unchecked", "missing", "blocked", "building", "outside"])
    assert.equal(rank(night, [], style), undefined);
  assert.equal(rank(night, [], "passed", NaN), undefined);
  const best = rank(night, [path], "passed", .1);
  assert.equal([rank(night), rank(day, [path]), rank(night, [path], "partial"), best].sort(shotOrder)[0], best);
});

test("중단된 탐색은 첫 지점도 처리하지 않는다", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(scanDay({ sites:[{}], signal:controller.signal }), { name:"AbortError" });
});

test("실제 ZIP에서 남서 사면과 달, 남동 능선과 M31의 지도·하루 탐색이 일치한다", {skip:!zip}, async () => {
  const pack = await importFujiPack(await openAsBlob(zip));
  for (const [target, point, best, expected] of [
    ["moon", [51,299], 1079, [[38,1079,1079,1079],[37,1079,1079,1079]]],
    ["M31", [173,262], 1431, [[38,1430,1431,1431],[26,1427,1428,1428]]],
  ]) {
    const plan = { ...fujiExample(target), demSurface:true };
    const center = exampleCenter(target);
    assert.deepEqual(summitPoint(...point), {latitude:plan.latitude, longitude:plan.longitude});
    const rows = localMinutes(plan.date, plan.timeZone);
    const height = await terrain(...center, {pack});
    async function loaded(evaluate) {
      let result;
      do result = evaluate(); while (await height.load());
      return result;
    }
    const sites = await loaded(() => surveyGrid((x,y) => sampleAt(plan, ...center, height, x,y,1.6), 250));
    assert.equal(sites.length, 77);
    const site = sites[38];
    assert.equal(site.trace.estimated, true);
    assert.ok(site.trace.clearanceM > 0);
    assert.ok(site.trace.sameCellM <= 0);
    assert.equal(height(plan.latitude,plan.longitude), plan.elevationM);
    const match = await loaded(() => alignment(plan, site, rows[best].time));
    assert.equal(fujiVerdict(site, match)[1], "passed");
    assert.equal(site.fujiBuilding.state, "통과");
    assert.equal(match.fujiBuilding.state, "통과");
    assert.match(fujiVerdict(site, match)[2], /표면 추정/);
    for (const overrides of [{demSurface:false}, {source:"후지산 직접 입력"}, {elevationM:plan.elevationM-.1}]) {
      const fixed = viewpoint({...plan, ...overrides}, ...center, height);
      assert.equal(fixed.foreground, "자료 부족");
      assert.equal(fixed.trace.estimated, undefined);
    }
    const request = {plan, sites, rows, evidence:[], verdict:fujiVerdict,
      signal:new AbortController().signal, progress:() => {}};
    const found = await scanDay(request);
    assert.deepEqual(found.map(m => [m.index,m.start,m.best,m.end]), expected);
    assert.ok(found.every(m => !m.open && !m.partial));
    assert.equal(found[0].error, match.error);
    assert.equal(sites.filter(s => fujiVerdict(s, alignment(plan,s,rows[699].time))[1] === "passed").length, 0);
    const blocked = { start:+rows[best].time, end:+rows[best].time+60000, kind:"water",
      points:[[35,138],[36,138],[36,139],[35,139]] };
    const filtered = await scanDay({...request, sites:[site], evidence:[blocked], rows:rows.slice(best-1,best+1)});
    assert.ok(filtered.every(m => m.end < 1));
  }
});
