import { readPlan } from "./plan.js";
import { terrain, viewpoint, alignment } from "./alignment.js";
import { playback, rangesBetween } from "./timeline.js";

const $ = selector => document.querySelector(selector);
const plan = readPlan();
const summary = $("#summary");
const slider = $("#minute");
const period = $("select");
const form = $("form");
const grid = $("#grid");
const status = $("#status");

// UTC 순서로 현지 날짜를 골라 일광 절약 시간 전환 때도 실제 1분씩 진행한다.
function localDay() {
  const clock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: plan.timeZone, dateStyle: "short", timeStyle: "short",
  });
  const midnight = Date.parse(plan.date + "T00:00Z");
  const day = [];
  for (let i = -14 * 60; i < 36 * 60; i++) {
    const date = new Date(midnight + i * 60000);
    const stamp = clock.format(date);
    if (stamp.startsWith(plan.date + " ")) day.push({ date, label: stamp.slice(-5) });
  }
  return day;
}

async function load() {
  if (!plan) {
    summary.textContent = "촬영 구도 설정에서 유효한 계획을 먼저 저장하세요.";
    return;
  }
  if (!window.Astronomy) {
    summary.textContent = "천문 계산 자료를 불러오지 못했습니다. 연결을 확인하세요.";
    return;
  }
  // SIMBAD M 31 (ICRS J2000): 적경은 시간, 적위는 도.
  Astronomy.DefineStar(Astronomy.Body.Star1, 42 / 60 + 44.330 / 3600, 41 + 16 / 60 + 7.50 / 3600, 2500000);
  const day = localDay();
  if (!day.length) {
    summary.textContent = "선택한 시간대에 해당 날짜가 없습니다.";
    return;
  }
  const target = plan.target === "moon" ? "달" : "M31";
  const mode = plan.mode === "center" ? "중심" : "전체 윤곽";
  summary.textContent = `${plan.date} · ${plan.timeZone} · ${target} ${mode} · ${plan.focalLengthMm} mm · ` +
    `오른쪽 ${plan.offsetXDeg}° / 위 ${plan.offsetYDeg}° (각 축 ±${plan.toleranceDeg}°) · ` +
    `전경 ${plan.latitude}°, ${plan.longitude}° / ${plan.elevationM} m · 반경 ${plan.radiusKm} km`;
  if (plan.target === "M31" && plan.mode === "outline") summary.textContent += " · M31 전체 윤곽 미확인";
  for (let i = 0; i < day.length; i += 120) {
    period.add(new Option(`${day[i].label} – ${day[Math.min(i + 119, day.length - 1)].label}`, i));
  }
  const query = new URLSearchParams(location.search);
  for (const field of form.querySelectorAll("input")) {
    if (query.has(field.name)) field.value = query.get(field.name);
  }
  $("#survey").hidden = false;
  if (!form.reportValidity()) {
    status.textContent = "구역 좌표를 확인하세요.";
    return;
  }
  const lat = form.elements.lat.valueAsNumber;
  const lon = form.elements.lon.valueAsNumber;
  const height = await terrain(lat, lon);
  const sites = Array.from({ length: 77 }, (_, i) => viewpoint(plan,
    lat + (3 - Math.floor(i / 11)) * 250 / 111195,
    lon + (i % 11 - 5) * 250 / (111195 * Math.cos(lat * Math.PI / 180)), height));
  const coordinates = s => `${s.lat.toFixed(6)}°, ${s.lon.toFixed(6)}°`;
  let selected;
  let frames;
  const label = m => day[m].label;
  const { jump, pause } = playback(slider, $("#play"), show);
  for (const [i, site] of sites.entries()) {
    const dot = document.createElement("button");
    const shade = Math.max(55, 98 - site.eye / 70);
    dot.style.background = Number.isFinite(shade) ? `hsl(150 18% ${shade}%)` : "#e8ebec";
    dot.onclick = () => {
      pause();
      selected = i;
      show();
    };
    grid.append(dot);
  }
  $("#clear").onclick = () => {
    selected = undefined;
    show();
  };
  function calculate() {
    const start = Number(period.value);
    const end = Math.min(start + 119, day.length - 1);
    slider.min = start;
    slider.max = end;
    $(".ticks").replaceChildren(...[start, end].map(m => {
      const tick = document.createElement("span");
      tick.textContent = label(m);
      return tick;
    }));
    frames = new Map();
    for (let m = start; m <= end; m++) {
      frames.set(m, sites.map(site => alignment(plan, site, day[m].date)));
    }
    jump(start);
  }
  function show() {
    const m = slider.valueAsNumber;
    $("output").value = label(m);
    slider.setAttribute("aria-valuetext", label(m));
    const frame = frames.get(m);
    let count = 0;
    let unknown = 0;
    for (const [i, result] of frame.entries()) {
      const dot = grid.children[i];
      const { state, error } = result;
      dot.className = error !== undefined ? "match" : state.endsWith("가림") ? "blocked"
        : state === "반경 밖" ? "outside" : state === "불일치" ? "" : "unknown";
      if (dot.className === "match") count++;
      if (dot.className === "unknown") unknown++;
      dot.title = `${coordinates(sites[i])} · ${state}`;
      dot.setAttribute("aria-label", dot.title);
      dot.setAttribute("aria-pressed", String(selected === i));
    }
    status.classList.toggle("active", count > 0);
    status.textContent = (count ? `후보 ${count}곳` : unknown ? "확인된 후보 없음" : "후보 없음") +
      (unknown ? ` · 미확인 ${unknown}곳` : "");
    const site = sites[selected];
    $("#clear").disabled = !site;
    $("#location").textContent = site ? `${coordinates(site)} · ${frame[selected].state}` : "표본을 눌러 위치를 고정하세요.";
    $("#detail").textContent = "";
    if (site?.observer) {
      const r = frame[selected];
      $("#detail").textContent = `지면 ${(site.eye - 1.6).toFixed(2)} m · 전경 ${site.foreground} ` +
        `(방위 ${site.az.toFixed(3)}° / 고도 ${site.alt.toFixed(3)}°) · ${target} 방위 ${r.azimuth.toFixed(3)}° / 고도 ${r.altitude.toFixed(3)}° · ` +
        `좌우 ${r.x.toFixed(3)}° / 상하 ${r.y.toFixed(3)}° · ${day[m].date.toISOString()}`;
    }
    const ranges = rangesBetween(+slider.min, +slider.max, minute => {
      const results = frames.get(minute);
      return site ? results[selected].error : results.find(r => r.error !== undefined)?.error;
    });
    $("#availability").replaceChildren();
    $("#windows").replaceChildren();
    const next = ranges.find(range => range.start > m);
    if (next && (site ? frame[selected].error === undefined : !count)) {
      const button = document.createElement("button");
      button.textContent = `다음 가능 시각 ${label(next.start)}`;
      button.onclick = () => jump(next.start);
      $("#availability").append(button);
    }
    if (site) for (const { start, best, end } of ranges) {
      const row = document.createElement("button");
      row.textContent = `시작 ${label(start)} · 최적 ${label(best)} · 종료 ${label(end)}`;
      row.onclick = () => jump(best);
      $("#windows").append(row);
    }
  }
  period.onchange = calculate;
  calculate();
}

load().catch(error => {
  status.textContent = summary.textContent = "계산할 수 없습니다. 촬영 구도와 연결을 확인하세요.";
  console.error(error);
});
