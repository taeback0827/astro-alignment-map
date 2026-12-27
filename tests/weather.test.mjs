import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseWeather, weatherAt } from "../weather.js";

const sample = JSON.parse(readFileSync(new URL("../examples/weather.json",import.meta.url)));
const camera = [35.329542,138.936096];
const time = new Date("2026-12-20T14:37:00+09:00");

test("현지 시각과 UTC 반개구간, 촬영지·전경 분리", () => {
  const data = parseWeather(sample);
  assert.match(weatherAt(data,camera,time), /24 % · 시정 18.5 km/);
  assert.match(weatherAt(data,[35.36,138.73],time), /76 % · 시정 누락/);
  assert.match(weatherAt(data,[35,138],time), /지역 밖/);
  assert.match(weatherAt(data,camera,new Date("2026-12-20T05:00Z")), /24 %/);
  for (const t of ["2026-12-20T04:59Z","2026-12-20T06:00Z","2030-12-20T05:37Z"])
    assert.match(weatherAt(data,camera,new Date(t)), /범위 밖/);
});

test("자료 간격, 영값, 형식과 범위 오류", () => {
  const file = structuredClone(sample);
  const periods = file.sites[0].periods;
  periods.push({from:"2026-12-20T07:00:00Z", until:"2026-12-20T08:00:00Z", cloudPct:0, visibilityM:0});
  const data = parseWeather(file);
  assert.match(weatherAt(data,camera,new Date("2026-12-20T06:10Z")), /자료 누락/);
  assert.match(weatherAt(data,camera,new Date("2026-12-20T07:10Z")), /0 % · 시정 0 km/);
  const valid = periods[1];
  for (const field of [{cloudPct:101},{visibilityM:-1},{from:periods[0].from},{until:"2026-12-20T08:00:00"}]) {
    periods[1] = {...valid,...field};
    assert.throws(() => parseWeather(file));
  }
  periods[1] = valid;
  assert.throws(() => parseWeather({...file,issued:"2026-02-30T03:00:00Z"}));
});
