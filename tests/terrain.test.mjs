import test from "node:test";
import assert from "node:assert/strict";
import { terrain, sight } from "../alignment.js";

const lat = 35.360738, lon = 138.727373;
const rows = Array.from({ length: 256 }, (_, i) => Array(256).fill(i).join(","));
const tile = rows.join("\n");

test("행 경계와 열 수, 숫자 형식은 셀 총개수와 별도로 검사한다", async t => {
  let data;
  t.mock.method(globalThis, "fetch", async () => new Response(data));
  for (data of [tile.replace("\n", ","), tile.replace("0,0\n1", "0\n0,1"),
    ...["", " ", "NaN", "Infinity", "0x10", "1m"].map(value => tile.replace(/^0/, value))]) {
    const height = await terrain(lat, lon, { edition: "format" });
    assert.equal(height(lat, lon), undefined);
    assert.match(height.notice, /응답 형식 오류/);
  }
  const cells = rows[178].split(",");
  cells[53] = "e";
  cells[54] = "-1.25";
  data = rows.with(178, cells.join(",")).join("\r\n") + "\r\n";
  const height = await terrain(lat, lon, { edition: "format" });
  assert.equal(height(lat, lon), 178);
  assert.ok(Number.isNaN(height(lat, lon + 360 / 524288)));
  assert.equal(height(lat, lon + 720 / 524288), -1.25);
  assert.match(height.notice, /자료 없음/);
});

test("시간 초과된 중앙 타일만 다시 읽고 새 검사에만 반영한다", async t => {
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(url);
    if (urls.length === 5) throw new DOMException("timeout", "TimeoutError");
    return new Response(tile);
  });
  const scan = () => terrain(lat, lon, { edition: "retry" });
  const state = height => sight({ lat, lon, height, eye: 200 }, 0, 0, 60, false).state;
  const before = await scan();
  assert.equal(urls.length, 9);
  assert.equal(state(before), "자료 부족");
  assert.match(before.notice, /요청 시간 초과/);
  const after = await scan();
  assert.deepEqual(urls.slice(9), [urls[4]]);
  assert.equal(state(after), "통과");
  assert.equal(after.notice, "");
  assert.equal(state(before), "자료 부족");
});

test("출처·판본·해상도·타일 좌표별로 정상 응답만 재사용한다", async t => {
  let value = 0;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response(tile.replace(/\d+/g, String(value))));
  for (const options of [{ edition: "a" }, { edition: "b" },
    { edition: "b", source: "https://example.org/dem" }, { edition: "b", zoom: 10 }]) {
    value++;
    for (let i = 0; i < 2; i++) {
      const height = await terrain(lat, lon, options);
      assert.equal(height(lat, lon), value);
    }
    assert.equal(fetch.mock.callCount(), 9 * value);
  }
  await terrain(lat, lon + 360 / 2048, { edition: "a" });
  assert.equal(fetch.mock.callCount(), 39);
});
