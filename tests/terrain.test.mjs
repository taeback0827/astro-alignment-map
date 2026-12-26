import test from "node:test";
import assert from "node:assert/strict";
import { terrain, sight } from "../alignment.js";

const lat = 35.360738, lon = 138.727373;
const z11 = { sourceId: "gsi-dem-z11" };
const rows = Array.from({ length: 256 }, (_, i) => Array(256).fill(i).join(","));
const tile = rows.join("\n");

test("행 경계와 열 수, 숫자 형식은 셀 총개수와 별도로 검사한다", async t => {
  let data;
  t.mock.method(globalThis, "fetch", async () => new Response(data));
  for (data of [tile.replace("\n", ","), tile.replace("0,0\n1", "0\n0,1"),
    ...["", " ", "NaN", "Infinity", "0x10", "1m"].map(value => tile.replace(/^0/, value))]) {
    const height = await terrain(lat, lon, { ...z11, edition: "format" });
    assert.equal(height(lat, lon), undefined);
    assert.match(height.notice, /응답 형식 오류/);
  }
  const cells = rows[178].split(",");
  cells[53] = "e";
  cells[54] = "-1.25";
  data = rows.with(178, cells.join(",")).join("\r\n") + "\r\n";
  const height = await terrain(lat, lon, { ...z11, edition: "format" });
  assert.equal(height(lat, lon), 178);
  assert.ok(Number.isNaN(height(lat, lon + 360 / 524288)));
  assert.equal(height(lat, lon + 720 / 524288), -1.25);
  assert.match(height.notice, /자료 없음/);
});

test("시간 초과된 중앙 타일만 다시 읽고 새 검사에만 반영한다", async t => {
  const urls = [];
  let timedOut = false;
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(url);
    if (!timedOut && url.endsWith("/1813/808.txt")) {
      timedOut = true;
      throw new DOMException("timeout", "TimeoutError");
    }
    return new Response(tile);
  });
  const scan = () => terrain(lat, lon, { ...z11, edition: "retry" });
  const state = height => sight({ lat, lon, height, eye: 200 }, 0, 0, 60, false).state;
  const before = await scan();
  assert.equal(state(before), "자료 부족");
  assert.match(before.notice, /요청 시간 초과/);
  assert.equal(before.retry, true);
  const failed = urls[0];
  const after = await scan();
  assert.equal(urls[1], failed);
  assert.equal(urls.filter(url => url === failed).length, 2);
  assert.equal(new Set(urls).size, urls.length - 1);
  assert.equal(state(after), "통과");
  assert.equal(after.notice, "");
  assert.equal(state(before), "자료 부족");
});

test("출처·판본·해상도·타일 좌표별로 정상 응답만 재사용한다", async t => {
  let value = 0;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response(tile.replace(/\d+/g, String(value))));
  for (const options of [{ ...z11, edition: "a" }, { ...z11, edition: "b" },
    { edition: "b", source: "https://example.org/dem" }, { ...z11, edition: "b", zoom: 10 }]) {
    value++;
    for (let i = 0; i < 2; i++) {
      const height = await terrain(lat, lon, options);
      assert.equal(height(lat, lon), value);
    }
    assert.equal(fetch.mock.callCount(), 9 * value);
  }
  await terrain(lat, lon + 360 / 2048, { ...z11, edition: "a" });
  assert.equal(fetch.mock.callCount(), 39);
});
