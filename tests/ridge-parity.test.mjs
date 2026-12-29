import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { ridge, sampleAt, terrain } from "../alignment.js";

globalThis.Astronomy = Astronomy;

const JP = [[138.0, 35.0, 139.5, 36.0], [136.0, 38.0, 142.0, 41.5]];
const plan = {
  latitude: 35.36, longitude: 138.73, elevationM: 3776, cameraM: 901.6, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
  offsetXDeg: 0, offsetYDeg: 2, toleranceDeg: 0.2, target: "moon", mode: "center",
  date: "2026-12-20", timeZone: "Asia/Tokyo", foreground: "mountain",
};

function mockProviders(kind) {
  const coverage = { regions: JP, name: "일본" };
  const fine = {
    id: "fine5", provider: "mock", providerName: "모의 공급처", name: "FINE5", label: "FINE5 5 m",
    spacingM: 5, kind: "ground", kindLabel: "지면", datum: "시험 표고", updated: "2026-12", terms: "시험 이용 조건",
    coverage, zoom: 15, calls: [],
    async readTile(x, y) {
      this.calls.push([x, y]);
      if (kind === "missing" && ((x + y) % 3 === 0)) return { status: "missing", reason: "자료 없음" };
      if (kind === "failed" && ((x * 7 + y) % 5 === 1)) return { status: "temporary", reason: "요청 시간 초과" };
      if (kind === "boundary" && y < 12930) return { status: "missing", reason: "자료 없음" };
      const cells = new Float32Array(65536);
      for (let i = 0; i < 65536; i++) cells[i] = 850 + ((i * 37 + x * 11 + y * 13 + (i % 7) * 19) % 240);
      if (kind === "missing" && (x % 4 === 0)) cells[(y * 17 + x * 23) & 65535] = NaN;
      return { status: "ok", cells };
    },
  };
  const coarse = {
    id: "coarse60", provider: "mock", providerName: "모의 공급처", name: "COARSE60", label: "COARSE60 60 m",
    spacingM: 60, kind: "ground", kindLabel: "지면", datum: "시험 표고", updated: "2026-12", terms: "시험 이용 조건",
    coverage, zoom: 11, calls: [],
    async readTile(x, y) {
      this.calls.push([x, y]);
      if (kind === "failed" && ((x + y) % 4 === 2)) return { status: "temporary", reason: "요청 시간 초과" };
      const cells = new Float32Array(65536);
      for (let i = 0; i < 65536; i++) cells[i] = 840 + ((i * 13 + x * 5 + y * 7) % 90);
      return { status: "ok", cells };
    },
  };
  if (kind === "blocked") {
    fine.datum = "기준 A";
    coarse.datum = "기준 B";
  }
  return { fine, coarse, providers: [{ id: "mock", name: "모의 공급처", sources: [fine, coarse] }] };
}

function surveySite(height, index) {
  const east = (index % 11 - 5) * 250, south = (Math.floor(index / 11) - 3) * 250;
  return sampleAt({ ...plan, shape: undefined }, 35.345, 138.85, height, east, south, 1.6);
}
function pointSite(height, lat, lon) {
  return sampleAt({ ...plan, shape: undefined }, lat, lon, height, 0, 0, 1.6);
}
function lcg(seed) {
  let value = seed >>> 0;
  return () => (value = (value * 1664525 + 1013904223) >>> 0) / 4294967296;
}
const rnd = lcg(277);
const generated = Array.from({ length: 4 }, () => [35.2 + rnd() * 0.3, 138.3 + rnd() * 0.6]);
const azimuthsFor = count => Array.from({ length: count }, (_, i) => (360 * i) / count);

function sweep(site, azimuths) {
  const out = [];
  for (let i = 0; i < azimuths.length; i++) {
    const az = azimuths[i];
    const ray = i % 7 === 0 ? ridge(site, az, 20000) : ridge(site, az);
    out.push([az, ray.missing ? 1 : 0, ray.edges, ray.point ?? null, ray.far ?? null, ray.source ?? null]);
  }
  return out;
}
function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function state(height) {
  return { status: height.status, zoom: height.zoom, provisionalCount: height.provisionalCount,
    notice: digest(height.notice), selection: digest(height.selection), retry: height.retry };
}
async function drain(height, p) {
  const rounds = [];
  for (;;) {
    const f0 = p.fine.calls.length, c0 = p.coarse.calls.length;
    const loaded = await height.load();
    rounds.push({ fine: p.fine.calls.slice(f0), coarse: p.coarse.calls.slice(c0) });
    if (!loaded) break;
  }
  return rounds;
}
const sample = arr => [arr[0], arr[Math.floor(arr.length / 2)], arr[arr.length - 1]];

async function summarize(kind, siteName, azimuths, reload) {
  const p = mockProviders(kind);
  const height = await terrain(35.345, 138.85, { providers: p.providers });
  const site = siteName === "survey18" ? surveySite(height, 17) : surveySite(height, 18);
  const first = sweep(site, azimuths);
  const mid = state(height);
  const rounds = reload ? await drain(height, p) : null;
  const second = reload ? sweep(site, azimuths) : null;
  return {
    sweep: digest(first),
    sample: sample(first),
    mid,
    rounds: rounds ? digest(rounds) : null,
    roundsCount: rounds ? rounds.length : null,
    second: second ? digest(second) : null,
    secondSample: second ? sample(second) : null,
    final: state(height),
  };
}

async function pointSummary(kind, lat, lon, azimuths) {
  const p = mockProviders(kind);
  const height = await terrain(35.345, 138.85, { providers: p.providers });
  const site = pointSite(height, lat, lon);
  const swept = sweep(site, azimuths);
  return { sweep: digest(swept), sample: sample(swept), state: state(height) };
}

async function buildDigests() {
  const out = {};
  out.loaded18 = await summarize("loaded", "survey18", azimuthsFor(1920), false);
  out.loaded19 = await summarize("loaded", "survey19", azimuthsFor(1920), false);
  out.planA = await pointSummary("loaded", 35.36, 138.73, azimuthsFor(120));
  out.planB = await pointSummary("loaded", 35.338, 138.6, azimuthsFor(120));
  out.generated = await Promise.all(generated.slice(0, 2).map(([lat, lon]) => pointSummary("loaded", lat, lon, azimuthsFor(120))));
  out.missing = await summarize("missing", "survey18", azimuthsFor(240), true);
  out.failed = await summarize("failed", "survey18", azimuthsFor(120), false);
  out.boundary = await summarize("boundary", "survey18", azimuthsFor(120), false);
  out.blocked = await summarize("blocked", "survey18", azimuthsFor(60), false);
  out.notloaded = await summarize("loaded", "survey18", azimuthsFor(240), true);
  return out;
}

const PINNED = JSON.parse(readFileSync(new URL("./ridge-parity-pinned.json", import.meta.url), "utf8"));

test("온라인 능선 계산의 판정·기록·요청 순서는 고정 기준과 같다", async () => {
  const result = await buildDigests();
  assert.deepEqual(result, PINNED);
  assert.deepEqual(result.loaded18.sample[0][2], [9.190230025668962]);
  assert.deepEqual(result.loaded18.sample[0][3], [35.35118597263757, 138.85275634183955, 1087]);
  assert.equal(result.loaded18.mid.provisionalCount, 0);
  assert.equal(result.missing.final.status, "fallback");
  assert.ok(result.missing.final.provisionalCount > 0);
  assert.notEqual(result.missing.mid.notice, result.missing.final.notice);
  assert.ok(result.notloaded.final.provisionalCount > 0);
  assert.equal(result.notloaded.roundsCount, 2);
});
