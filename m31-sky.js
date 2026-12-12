import { bodyPosition, sight, skyLimit } from "./alignment.js";

const rad = Math.PI / 180;

function angle(a, b) {
  const x = a.altitude * rad, y = b.altitude * rad;
  const dot = Math.sin(x) * Math.sin(y) + Math.cos(x) * Math.cos(y) * Math.cos((a.azimuth - b.azimuth) * rad);
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

export function skyConditions(site, time) {
  if (!site.observer) return {};
  const sun = bodyPosition(Astronomy.Body.Sun, site, time);
  const moon = bodyPosition(Astronomy.Body.Moon, site, time);
  const center = bodyPosition(Astronomy.Body.Star1, site, time);
  // 촬영지·달·태양 삼각형에서 달을 꼭짓점으로 하는 위상각.
  const elongation = angle(sun, moon);
  const phase = Math.atan2(sun.dist * Math.sin(elongation), moon.dist - sun.dist * Math.cos(elongation));
  const result = {
    sun: sun.altitude, moon: moon.altitude, illuminated: 50 * (1 + Math.cos(phase)),
    separation: angle(moon, center) / rad,
  };
  if (moon.altitude >= 0 && site.height) {
    result.terrain = sight(site, moon.azimuth, moon.altitude, skyLimit(site), false).state;
  }
  return result;
}

function verdict({ sun, moon, illuminated, separation }, limits) {
  if (![sun, moon].every(Number.isFinite) ||
      (moon >= 0 && ![illuminated, separation].every(Number.isFinite))) return "미확인";
  const reasons = [];
  if (sun > limits.sun) reasons.push("태양 고도 초과");
  if (moon >= 0) {
    if (illuminated > limits.illuminated) reasons.push("달 밝은 면적 초과");
    if (separation < limits.separation) reasons.push("각거리 부족");
  }
  return reasons.join(" · ") || "통과";
}

export function skyRanges(ranges, sample, limits) {
  if (!limits) return ranges;
  const groups = [];
  for (const { start, end } of ranges) {
    let group;
    for (let i = start; i <= end; i++) {
      const reason = verdict(sample(i), limits);
      if (group?.reason !== reason) {
        group = { start: i, end: i, reason };
        groups.push(group);
      } else group.end = i;
    }
  }
  return groups;
}

export function skyPanel(panel, jump) {
  panel.hidden = true;
  panel.innerHTML = `
    <h3>촬영지의 M31 하늘 조건</h3>
    <p id="skyNow"></p>
    <div class="tools">
      <label>태양 고도 상한 (°) <input type="number" min="-90" max="90" step="any" required value="-18" name="sun"></label>
      <label>달 밝은 면적 상한 (%) <input type="number" min="0" max="100" step="any" required value="30" name="illuminated"></label>
      <label>달과 M31 최소 각거리 (°) <input type="number" min="0" max="180" step="any" required value="40" name="separation"></label>
      <button type="button" aria-pressed="false">하늘 조건 적용</button>
    </div>
    <p>달 고도 0° 이상이면 지형에 가려져도 산란광이 남을 수 있어 달 조건을 적용합니다. 통과해도 실제 검출을 보장하지 않습니다.</p>
    <div id="skyPass" class="tools" role="status"></div>
    <p id="skyExcluded"></p>`;
  const inputs = [...panel.querySelectorAll("input")];
  const toggle = panel.querySelector("button");
  const passed = panel.querySelector("#skyPass");
  const excluded = panel.querySelector("#skyExcluded");
  let site, minutes, ranges, enabled = false;
  const samples = new Map();
  function sample(i) {
    if (!samples.has(i)) samples.set(i, skyConditions(site, minutes[i].time));
    return samples.get(i);
  }
  function filter() {
    passed.replaceChildren();
    excluded.textContent = "";
    if (enabled && inputs.some(input => !input.validity.valid)) {
      passed.textContent = "조건 미확인 · 상한과 최소 각거리를 범위 안에서 입력하세요.";
      return;
    }
    const limits = enabled ? Object.fromEntries(inputs.map(input => [input.name, input.valueAsNumber])) : null;
    const rejected = [];
    passed.textContent = enabled ? "조건 통과" : "전체 정렬";
    for (const { start, end, reason } of skyRanges(ranges, sample, limits)) {
      const span = minutes[start].label + (end === start ? "" : "–" + minutes[end].label);
      if (reason && reason !== "통과") {
        rejected.push(`${span} ${reason === "미확인" ? reason : "제외: " + reason}`);
      } else {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = span;
        button.onclick = () => jump(start);
        passed.append(button);
      }
    }
    if (!site.observer) passed.textContent = "촬영지 자료 미확인";
    else if (!ranges.length) passed.textContent = "정렬 구간 없음";
    else if (!passed.childElementCount) passed.append(" 없음");
    excluded.textContent = rejected.join(" / ");
  }
  toggle.onclick = () => {
    enabled = !enabled;
    toggle.setAttribute("aria-pressed", enabled);
    toggle.textContent = enabled ? "하늘 조건 해제" : "하늘 조건 적용";
    filter();
  };
  panel.oninput = filter;
  return (current, day, windows, i) => {
    panel.hidden = !current;
    if (!current) return;
    if (site !== current || minutes !== day) samples.clear();
    site = current;
    minutes = day;
    ranges = windows;
    const { sun, moon, illuminated, separation, terrain } = sample(i);
    const value = (n, unit = "°") => Number.isFinite(n) ? n.toFixed(2) + unit : "미확인";
    const mask = moon < 0 ? "지평선 아래" : terrain === "가림" ? "지형·건물 가림" :
      terrain === "통과" ? "검사 범위 내 가림 없음" : "지형 미확인";
    panel.querySelector("#skyNow").textContent =
      `${minutes[i].label} · ${site.height ? "촬영지" : "촬영지(입력 해발)"} 기준 재계산 · 태양 고도 ${value(sun)} · ` +
      `달 고도 ${value(moon)} (${mask}) · 밝은 면적 ${value(illuminated, "%")} · M31 중심과 각거리 ${value(separation)}`;
    filter();
  };
}
