import test from "node:test";
import assert from "node:assert/strict";
import { accessAt, parseEvidence, walkwaySections } from "../access.js";

// 적도에서 경도 1°의 길이로 만든 독립적인 m 단위 도면.
const point = (x, y = 0) => [y / 110574, x / 111319.49];
const box = (a, b) => [point(a,-5), point(b,-5), point(b,5), point(a,5)];
const path = { kind:"walkway", points:[point(-20),point(120)], source:"합성 도면", zone:"제방",
  from:"2026-12-14T18:00+09:00", until:"2026-12-14T23:00+09:00", nightOpen:true };
const gate = { ...path, kind:"closed", points:box(40,60), source:"통제 공지", from:"2026-12-14T20:00+09:00" };
const at = new Date(gate.from);
const records = parseEvidence([path, gate]);

test("구역과 겹친 100 m 중 20시부터 가운데 20 m만 통제한다", () => {
  const sections = time => walkwaySections(records, box(0,100), time);
  const lengths = rows => rows.map(r => Math.round(r.metres));
  assert.deepEqual(lengths(sections(new Date(at - 60000))), [100]);
  assert.deepEqual(lengths(sections(at).filter(r => !r.excluded)), [40,40]);
  assert.deepEqual(lengths(sections(at).filter(r => r.excluded)), [20]);
  assert.match(accessAt(records, point(40), at).text, /통제 공지/);
  assert.deepEqual(walkwaySections(records, box(130,150), at), []);
  assert.deepEqual(walkwaySections(records, [], at), []);
});

test("경로 밖, 근거 만료, 야간 개방 미확인을 구분한다", () => {
  assert.match(accessAt(records, point(25), at).text, /야간 개방 확인/);
  assert.equal(accessAt(records, point(25,0.1), at).text, "접근 미확인");
  assert.equal(accessAt(records, point(50), new Date(path.until)).text, "접근 미확인");
  const unknown = parseEvidence([{ ...path, nightOpen:false }]);
  assert.match(accessAt(unknown, point(25), at).text, /야간 개방 미확인/);
  assert.throws(() => parseEvidence([{ ...path, source:" " }]));
  assert.throws(() => parseEvidence([{ ...path, until:"20:00" }]));
  assert.throws(() => parseEvidence([{ ...path, from:"2026-02-30T20:00+09:00" }]));
});

test("수면과 건물 내부는 보행로 유무에 관계없이 제외한다", () => {
  for (const kind of ["water","building"]) {
    const data = parseEvidence([path,{ ...gate, kind }]);
    assert.ok(accessAt(data, point(50,2), at).excluded);
    assert.ok(accessAt(data, point(50), at).excluded);
    assert.ok(!accessAt(data, point(61), at).excluded);
  }
});
