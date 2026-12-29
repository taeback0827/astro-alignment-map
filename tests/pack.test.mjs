import test from "node:test";
import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import { createHash } from "node:crypto";
import { fujiRelease, importFujiPack, restoreFujiPack, deleteFujiPack } from "../fuji-pack.js";

// 브라우저 없이 저장소 경계와 커밋 실패 재현
function storage(t, initial, failCommit = false) {
  const original = globalThis.indexedDB;
  t.after(() => {
    if (original === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = original;
  });
  const records = new Map();
  if (initial) records.set(fujiRelease.name, initial);
  const store = {
    get: key => ({ result: records.get(key) }),
    put(value, key) {
      if (!failCommit) records.set(key, value);
      return { result: key };
    },
    delete: key => ({ result: records.delete(key) }),
  };
  globalThis.indexedDB = {
    open() {
      const request = { result: {
        close() {},
        transaction() {
          const tx = { objectStore: () => store };
          queueMicrotask(() => {
            if (!failCommit) return tx.oncomplete();
            tx.error = new DOMException("quota", "QuotaExceededError");
            tx.onabort();
          });
          return tx;
        },
      } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  return records;
}

test("잘못된 입력과 취소 요청은 기존 자료를 덮어쓰지 않는다", async t => {
  const previous = new Blob(["previous"]);
  const records = storage(t, previous);
  await assert.rejects(importFujiPack(null), /파일 크기/);
  await assert.rejects(importFujiPack(new Blob()), /파일 크기/);
  await assert.rejects(importFujiPack(null, undefined, AbortSignal.abort()), { name: "AbortError" });
  await assert.rejects(restoreFujiPack(), /파일 크기/);
  assert.equal(records.get(fujiRelease.name), previous);
  await deleteFujiPack();
  assert.equal(await restoreFujiPack(), null);
});

test("배포본과 크기가 같은 손상된 ZIP도 색인 해석 전에 거부한다", async t => {
  const records = storage(t);
  const file = new Blob([new Uint8Array(fujiRelease.bytes)]);
  const steps = [];
  await assert.rejects(importFujiPack(file, (text, percent) => steps.push(percent)), /SHA-256이 일치하지/);
  assert.deepEqual(steps, [5, 35]);
  assert.equal(records.size, 0);
});

test("저장소가 차단되면 복원·삭제 성공으로 오인하지 않는다", async t => {
  storage(t);
  globalThis.indexedDB.open = () => { throw new DOMException("denied", "SecurityError"); };
  await assert.rejects(restoreFujiPack(), /확인할 수 없습니다/);
  await assert.rejects(deleteFujiPack(), /삭제하지 못했습니다/);
});

const zip = process.env.FUJI_PACK_ZIP;
test("공식 ZIP의 구역·정상 타일을 불러오고 복원과 삭제를 검증한다", { skip: !zip }, async t => {
  const records = storage(t);
  const steps = [];
  const pack = await importFujiPack(await openAsBlob(zip), (text, percent) => steps.push(percent));
  assert.equal(pack.saved, true);
  assert.equal(pack.warning, "");
  assert.equal(records.get(fujiRelease.name).size, fujiRelease.bytes);
  assert.deepEqual(steps, [5, 35, 65, 85, 100]);
  assert.equal(pack.manifest.terrain.tiles, 1094);
  assert.deepEqual(pack.zones.map(z => z.id), ["A", "B", "C", "D"]);
  for (const { bbox: [west, south, east, north], center: { lat, lon } } of pack.zones) {
    assert.ok(west < lon && lon < east && south < lat && lat < north);
  }
  const png = await pack.readTerrain(29011, 12939);
  assert.equal(createHash("sha256").update(png).digest("hex"),
    "2701b0ffac688cadec1095f7808432f79c7ee6c572b401b9a76477b95222fe72");
  png.fill(0);
  assert.equal((await pack.readTerrain(29011, 12939))[0], 137);
  assert.equal(await pack.readTerrain(0, 0), null);
  await assert.rejects(pack.readTerrain(29011, 12939, AbortSignal.abort()), { name: "AbortError" });
  const index = await pack.readBuildingIndex();
  assert.equal(index.tiles.length, 692);
  assert.equal(index.tiles.reduce((sum, row) => sum + row[3], 0), 276732);
  const tile = await pack.readBuildings(29000, 12953);
  assert.equal(tile.features.length, index.tiles.find(([x, y]) => x === 29000 && y === 12953)[3]);
  assert.equal(tile.features.find(f => f.id === 50304).properties.h_m, 4.96);
  assert.equal(tile.features.find(f => f.id === 181499).properties.h_m, null);
  assert.equal(await pack.readBuildings(0, 0), null);
  assert.equal(await pack.readBuildings("29000", 12953), null);
  await assert.rejects(pack.readBuildingIndex(AbortSignal.abort()), { name: "AbortError" });
  const controller = new AbortController();
  const pending = pack.readBuildings(29000, 12953, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  const restored = await restoreFujiPack();
  assert.deepEqual(await restored.readBuildingIndex(), index);
  assert.equal((await restored.readBuildings(29000, 12953)).features.length, tile.features.length);
  assert.deepEqual(restored.zones, pack.zones);
  assert.deepEqual(await restored.readTerrain(29011, 12939), await pack.readTerrain(29011, 12939));
  await deleteFujiPack();
  assert.equal(await restoreFujiPack(), null);
});

test("저장 용량이 부족해도 검증된 ZIP은 현재 화면에서 유지한다", { skip: !zip }, async t => {
  const records = storage(t, undefined, true);
  const pack = await importFujiPack(await openAsBlob(zip));
  assert.equal(records.size, 0);
  assert.equal(pack.saved, false);
  assert.match(pack.warning, /현재 화면/);
  assert.ok(await pack.readTerrain(29011, 12939));
});

test("저장본 복원은 가져올 때 저장한 색인과 위치를 쓰고 전체 해시는 첫 화면 뒤 verify로 미룬다", { skip: !zip }, async t => {
  const records = storage(t);
  const pack = await importFujiPack(await openAsBlob(zip));
  assert.ok(records.has(fujiRelease.name + ".meta"));
  const digest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
  const sizes = [];
  globalThis.crypto.subtle.digest = (...args) => {
    const data = args[1];
    sizes.push(data?.byteLength ?? data?.length ?? 0);
    return digest(...args);
  };
  t.after(() => { globalThis.crypto.subtle.digest = digest; });
  const steps = [];
  const restored = await restoreFujiPack((text, percent) => steps.push(percent));
  // 복원 진행 단계 문구와 값은 예전과 같다
  assert.deepEqual(steps, [5, 35, 65, 100]);
  assert.equal(restored.saved, true);
  assert.equal(restored.warning, "");
  assert.ok(!sizes.includes(fujiRelease.bytes), "첫 복원에서 62 MB 해시를 하지 않는다");
  assert.deepEqual(restored.manifest, pack.manifest);
  assert.deepEqual(restored.zones, pack.zones);
  assert.deepEqual(await restored.readBuildingIndex(), await pack.readBuildingIndex());
  assert.deepEqual(await restored.readBuildings(29000, 12953), await pack.readBuildings(29000, 12953));
  assert.deepEqual(await restored.readTerrain(29011, 12939), await pack.readTerrain(29011, 12939));
  assert.equal(await restored.readTerrain(0, 0), null);
  assert.equal(await restored.readBuildings("29000", 12953), null);
  const first = await restored.readTerrain(29011, 12939);
  first.fill(0);
  assert.equal((await restored.readTerrain(29011, 12939))[0], 137);
  await assert.rejects(restored.readTerrain(29011, 12939, AbortSignal.abort()), { name: "AbortError" });
  await assert.rejects(restored.readBuildings(29000, 12953, AbortSignal.abort()), { name: "AbortError" });
  await assert.rejects(restored.readBuildingIndex(AbortSignal.abort()), { name: "AbortError" });
  const big = () => sizes.filter(size => size === fujiRelease.bytes).length;
  assert.equal(big(), 0);
  await restored.verify();
  assert.equal(big(), 1);
  await restored.verify();
  assert.equal(big(), 1);
});

test("손상된 저장본은 main과 같은 오류로 걸러지거나 전체 검증으로 되돌아간다", { skip: !zip }, async t => {
  const file = await openAsBlob(zip);
  const records = storage(t);
  const pack = await importFujiPack(file);
  const metaKey = fujiRelease.name + ".meta";
  const meta = records.get(metaKey);
  const digest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
  const sizes = [];
  globalThis.crypto.subtle.digest = (...args) => {
    const data = args[1];
    sizes.push(data?.byteLength ?? data?.length ?? 0);
    return digest(...args);
  };
  t.after(() => { globalThis.crypto.subtle.digest = digest; });
  const big = () => sizes.filter(size => size === fujiRelease.bytes).length;
  // 1) 잘린 Blob: main과 같은 크기 오류로 즉시 거부한다
  records.set(fujiRelease.name, file.slice(0, file.size - 1));
  await assert.rejects(restoreFujiPack(), /파일 크기가 맞지 않습니다/);
  // 2) 같은 크기에서 셀 바이트가 뒤집힌 경우: 첫 복원은 통과하고 verify가 SHA 오류로 걸러낸다
  const raw = new Uint8Array(await file.arrayBuffer());
  const flipped = raw.slice();
  flipped[5000] ^= 1;
  records.set(fujiRelease.name, new Blob([flipped]));
  sizes.length = 0;
  const late = await restoreFujiPack();
  assert.equal(big(), 0);
  await assert.rejects(late.verify(), /SHA-256이 일치하지 않습니다/);
  assert.equal(big(), 1);
  // 3) 저장한 색인·위치 기록이 바이트와 어긋나면 전체 해시·색인 경로로 되돌아간다
  records.set(fujiRelease.name, file);
  const broken = JSON.parse(meta.text);
  broken[4].find(row => row[0] === "terrain/15/29011/12939.png")[1] += 1;
  records.set(metaKey, { hash: meta.hash, text: JSON.stringify(broken) });
  sizes.length = 0;
  const fallback = await restoreFujiPack();
  assert.equal(big(), 1);
  assert.equal((await fallback.readTerrain(29011, 12939))[0], 137);
  // 4) 해시를 다시 맞춰도 색인 오프셋이 바이트와 다르면 매니페스트·색인 대조에서 되돌아간다
  const brokenIndex = JSON.parse(meta.text);
  brokenIndex[4].find(row => row[0] === "buildings/index.json")[1] += 1;
  const text = JSON.stringify(brokenIndex);
  records.set(metaKey, { hash: createHash("sha256").update(text).digest("hex"), text });
  sizes.length = 0;
  const fallbackIndex = await restoreFujiPack();
  assert.equal(big(), 1);
  assert.deepEqual(await fallbackIndex.readBuildingIndex(), await pack.readBuildingIndex());
  assert.deepEqual(await fallbackIndex.readTerrain(29011, 12939), await pack.readTerrain(29011, 12939));
  // 5) 예전 앱이 저장한 색인 없는 기록과 깨진 기록은 전체 검증으로 연다
  records.delete(metaKey);
  sizes.length = 0;
  const old = await restoreFujiPack();
  assert.equal(big(), 1);
  assert.equal((await old.readTerrain(29011, 12939))[0], 137);
  records.set(metaKey, { hash: "bad", text: "not json" });
  sizes.length = 0;
  const restored = await restoreFujiPack();
  assert.equal(big(), 1);
  assert.deepEqual(await restored.readTerrain(29011, 12939), await pack.readTerrain(29011, 12939));
  // 6) 쓰기가 중간에 끊긴 흔적: 색인만 남으면 main처럼 null, Blob만 남으면 예전 기록처럼 연다
  records.delete(fujiRelease.name);
  assert.equal(await restoreFujiPack(), null);
  records.set(fujiRelease.name, file);
  records.delete(metaKey);
  sizes.length = 0;
  const blobOnly = await restoreFujiPack();
  assert.equal(big(), 1);
  assert.deepEqual(blobOnly.zones, pack.zones);
  // 7) 예전 기록의 바이트가 같은 크기로 뒤집히면 main처럼 SHA 오류로 거부한다
  const corrupt = new Uint8Array(await file.arrayBuffer());
  corrupt[100] ^= 1;
  records.set(fujiRelease.name, new Blob([corrupt]));
  sizes.length = 0;
  await assert.rejects(restoreFujiPack(), /SHA-256이 일치하지 않습니다/);
  assert.equal(big(), 1);
});
