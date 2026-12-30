import test from "node:test";
import assert from "node:assert/strict";
import { openAsBlob, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { framing, localMinutes } from "../alignment.mjs";
import { alignment, sampleAt, surveyGrid, terrain } from "../alignment.js";
import { importFujiPack } from "../fuji-pack.js";
import { fujiVerdict } from "../fuji-data.js";
import { exampleCenter, fujiExample } from "../shot-search.js";
import {
  targets,
  lenses,
  formats,
  fitAngle,
  project,
  unproject,
  studioTransfer,
  linkToPlan,
} from "../studio-plan.js";
import { solveView } from "../studio-model.js";

globalThis.Astronomy = Astronomy;
const unpack = (name) =>
  gunzipSync(readFileSync(new URL("../examples/fuji/" + name + ".bin", import.meta.url)));
const db = JSON.parse(unpack("angles"));
const solve = (t, x, y, l = 200) => solveView(x, y, l, db.targets[t], db.start);
const shot = (target, x, y, lens, row) => ({
  target,
  x,
  y,
  lens,
  list: [row],
  sel: row.site.i,
  minute: row.m,
});
const query = (s, check = true) => new URL(linkToPlan(s, check), "https://example.test/").searchParams;

test("간편 화면의 투영과 상세 계획의 사진 좌표가 세 렌즈에서 일치", () => {
  for (const lens of lenses) {
    const camera = framing({ ...fujiExample("moon"), frameX: 50, frameY: 59, focalLengthMm: lens });
    for (const u of [0, 0.1, 0.33, 0.5, 0.72, 1])
      for (const v of [0, 0.22, 0.59, 0.78, 1]) {
        const [x, y] = unproject(u, v, lens),
          [a, b] = project(x, y, lens);
        const [h, k] = camera.project(x, y);
        assert.ok(Math.hypot(a - u, b - v) < 1e-11);
        assert.ok(Math.hypot(0.5 + h / 36 - u, 0.5 + k / 24 - v) < 1e-11);
      }
    assert.ok(!fitAngle(180, 0, lens));
  }
});

test("125 m 조사 격자의 전경별 후보, 수면 제외, 최적 시각과 불일치 대안", () => {
  const terrainData = unpack("summit");
  assert.equal(terrainData.length, 16 + terrainData.readInt32LE(8) * terrainData.readInt32LE(12) * 2);
  assert.equal(db.start, 1050);
  assert.equal(db.end, 1109);
  assert.deepEqual(
    db.targets.map((t, i) => formats.map(([x, y]) => solve(i, x, y).list.length)),
    [
      [3, 8, 4],
      [2, 0, 2],
      [2, 1, 0],
    ],
  );
  const { list, water } = solve(0, 0, 2.3);
  assert.equal(water, 1);
  assert.deepEqual(
    list.map((r) => [r.site.i, r.m, r.site.road]),
    [
      [38, 1079, 33],
      [186, 1077, 4],
      [164, 1081, 12],
    ],
  );
  const { near } = solve(1, 0, 0.28);
  assert.ok(!near.p.lake);
  assert.ok(solve(1, near.x, near.y).list.length);
  for (const [i, t] of db.targets.entries()) {
    assert.equal(t.elev, targets[i].elevationM);
    for (const site of t.points) {
      assert.equal(site.frames.length, 60);
      assert.ok(Number.isFinite(site.road) && site.road >= 0);
      assert.ok(
        site.frames.every(
          (frame) => frame.length === 6 && frame.every(Number.isInteger) && [0, 1, 2].includes(frame[5]),
        ),
      );
    }
  }
});

test("임의 링크와 새 계획은 격리하고 가져온 전경의 편집·추가 상태를 보존", () => {
  const row = solve(2, 0, 0.28, 300).list[0];
  const q = query(shot(2, 0, 0.28, 300, row), false);
  const { plan } = studioTransfer(q);
  assert.equal(plan.options.editing, 1);
  assert.equal(plan.options.nextId, 2);
  assert.equal(plan.options.points[0].latitude, targets[2].latitude);
  assert.equal(plan.startTime, "17:56");
  assert.equal(plan.frameY, 59);
  assert.equal(plan.cameraM, Number((row.site.ground + 1.6).toFixed(2)));
  for (const [key, value] of [
    ["ridge", "12"],
    ["lens", "0"],
    ["lens", "17.99"],
    ["lens", "600.1"],
    ["x", "NaN"],
    ["y", ""],
    ["x", "360"],
    ["minute", "1110"],
    ["new", ""],
    ["example", "fuji-m31"],
    ["import", "lake"],
    ["from", "unknown"],
  ]) {
    const rejected = new URLSearchParams(q);
    rejected.set(key, value);
    assert.equal(studioTransfer(rejected), undefined, key);
  }
});

test(
  "후지산 세 기준점의 273개 위치와 프리셋의 매분 판정을 배포 ZIP으로 재검사",
  { skip: !process.env.FUJI_PACK_ZIP },
  async () => {
    const pack = await importFujiPack(await openAsBlob(process.env.FUJI_PACK_ZIP));
    const center = exampleCenter("moon"),
      height = await terrain(...center, { pack });
    const original = { ...fujiExample("moon"), demSurface: true, frameY: 59 };
    const rows = localMinutes(original.date, original.timeZone);
    async function loaded(f) {
      let val;
      do {
        val = f();
      } while (await height.load());
      return val;
    }
    for (const [index, t] of db.targets.entries()) {
      const spec = { ...original, ...targets[index] };
      const sites = await loaded(() => {
        const sample = (x, y) => sampleAt(spec, ...center, height, x, y, 1.6);
        const samples = surveyGrid(sample, 250);
        for (let v = -6; v <= 6; v++)
          for (let u = -10; u <= 10; u++) if (u % 2 || v % 2) samples.push(sample(u * 125, v * 125));
        return samples;
      });
      assert.equal(sites.length, 273);
      assert.deepEqual(
        sites.flatMap((s, i) => (s.foreground === "통과" ? [i] : [])),
        t.points.map((p) => p.i),
      );
      for (const p of t.points) {
        const { center: at } = studioTransfer(query(shot(index, 0, 2.3, 200, { site: p, m: 1079 })));
        assert.deepEqual(at, [sites[p.i].lat, sites[p.i].lon]);
        assert.ok(Math.abs(at[0] - p.lat) <= 0.000001 && Math.abs(at[1] - p.lon) <= 0.000001);
        assert.ok(Math.abs(sites[p.i].ground - p.ground) <= 0.01);
      }
      for (const focalLengthMm of lenses)
        for (const [x, y] of formats) {
          const plan = { ...spec, focalLengthMm, offsetXDeg: x, offsetYDeg: y };
          const expected = [],
            recorded = [];
          for (const p of t.points) {
            const site = sites[p.i];
            for (let m = db.start; m <= db.end; m++) {
              const [a, b, , , , v] = p.frames[m - db.start];
              if (
                v === 1 &&
                fitAngle(a / 1e5, b / 1e5, focalLengthMm) &&
                Math.abs(a / 1e5 - x) <= 0.200000001 &&
                Math.abs(b / 1e5 - y) <= 0.200000001
              )
                recorded.push([p.i, m]);
              const result = await loaded(() => alignment(plan, site, rows[m].time));
              if (fujiVerdict(site, result)[1] === "passed") expected.push([p.i, m]);
            }
          }
          assert.deepEqual(recorded, expected);
          const { list } = solve(index, x, y, focalLengthMm);
          const dry = new Set(t.points.filter((p) => !p.lake).map((p) => p.i));
          const valid = expected.filter(([i]) => dry.has(i));
          assert.deepEqual(new Set(list.map((r) => r.site.i)), new Set(valid.map(([i]) => i)));
          for (const row of list) {
            assert.ok(valid.some(([i, m]) => i === row.site.i && m === row.m));
          }
        }
    }
  },
);
