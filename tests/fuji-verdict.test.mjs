import test from "node:test";
import assert from "node:assert/strict";
import { fujiVerdict, inspectFujiSky } from "../fuji-data.js";

const pass = { state: "통과" };
const block = { state: "가림" };
const unknown = { state: "자료 부족", reason: "건물 #7 높이 누락" };
const site = { trace: pass, fujiBuilding: pass };
const match = { state: "일치", error: 0, skyTrace: pass, fujiBuilding: pass };

test("후지산 표본은 전경과 천체의 지형·건물 검사 네 가지가 모두 끝나야 통과한다", () => {
  assert.equal(fujiVerdict(site, match)[1], "passed");
  assert.equal(fujiVerdict(site, { ...match, far: unknown })[1], "partial");
  for (const field of ["trace", "fujiBuilding"]) {
    assert.equal(fujiVerdict({ ...site, [field]: unknown }, match)[1], "missing");
  }
  for (const field of ["skyTrace", "fujiBuilding"]) {
    assert.equal(fujiVerdict(site, { ...match, [field]: undefined })[1], "missing");
  }
  assert.match(fujiVerdict(site, { ...unknown, fujiBuilding: unknown })[2], /높이 누락/);
  assert.equal(fujiVerdict(site, { state: "반경 밖" })[1], "unchecked");
  assert.equal(fujiVerdict(site, { state: "불일치" })[1], "outside");
});

test("후지산 건물만 가린 시선과 지형도 가린 시선을 구분한다", () => {
  const front = { state: "전경 가림", anchor: { trace: unknown, fujiBuilding: block } };
  assert.equal(fujiVerdict(site, front)[1], "building");
  const sky = { state: "천체 가림", trace: pass, fujiBuilding: block };
  assert.equal(fujiVerdict(site, sky)[1], "building");
  const both = fujiVerdict(site, { ...sky, trace: block });
  assert.equal(both[1], "blocked");
  assert.match(both[2], /지형·건물/);
});

test("고정 지점의 다른 시각을 상세 검사해도 원래 지도 판정을 유지한다", () => {
  const camera = { observer: {}, height: { fujiRay: () => block }, distance: 1000, trace: block };
  const result = { state: "전경 가림", azimuth: 30, altitude: 4 };
  const detail = inspectFujiSky(camera, result);
  assert.equal(detail.fujiBuilding, block);
  assert.equal(result.fujiBuilding, undefined);
  assert.deepEqual(fujiVerdict(camera, detail), fujiVerdict(camera, result));
});
