import { bodyPosition, centerTrace } from "./alignment.js";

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
    const { trace, far } = centerTrace(site, moon.azimuth, moon.altitude, false);
    result.terrain = far ? "원거리 미확인" : trace.state;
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
    <div id="skyNow">
      <strong id="skyTime"></strong>
      <div>
        <span>태양 고도 <b id="skySun"></b></span>
        <label><span>태양 고도 </span>상한 (°) <input type="number" min="-90" max="90" step="any" required value="-18" name="sun"></label>
      </div>
      <div>
        <span>달 고도 <b id="skyMoon"></b></span>
        <span id="skyMask"></span>
      </div>
      <div>
        <span>달 밝은 면적 <b id="skyLight"></b></span>
        <label><span>달 밝은 면적 </span>상한 (%) <input type="number" min="0" max="100" step="any" required value="30" name="illuminated"></label>
      </div>
      <div>
        <span>M31 중심과 각거리 <b id="skyAngle"></b></span>
        <label><span>달과 M31 각거리 </span>하한 (°) <input type="number" min="0" max="180" step="any" required value="40" name="separation"></label>
      </div>
    </div>
    <p>달 고도 0° 이상이면 지형에 가려져도 산란광이 남을 수 있어 달 조건을 적용합니다. 통과해도 실제 검출을 보장하지 않습니다.</p>
    <button type="button" aria-pressed="false">하늘 조건 적용</button>
    <div id="skyPass" role="status"></div>
    <ul id="skyExcluded"></ul>`;
  const inputs = [...panel.querySelectorAll("input")];
  const toggle = panel.querySelector("button");
  const passed = panel.querySelector("#skyPass");
  const excluded = panel.querySelector("#skyExcluded");
  let site, minutes, ranges, index, enabled = false;
  const samples = new Map();
  function sample(i) {
    if (!samples.has(i)) samples.set(i, skyConditions(site, minutes[i].time));
    return samples.get(i);
  }
  function filter() {
    passed.replaceChildren();
    excluded.textContent = "";
    const invalid = inputs.filter(input => !input.validity.valid);
    for (const input of inputs) {
      const row = input.closest("div");
      const hint = row.querySelector("small");
      if (!invalid.includes(input)) {
        hint?.remove();
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-describedby");
        continue;
      }
      const error = hint || document.createElement("small");
      const unit = input.name === "illuminated" ? "%" : "°";
      error.id = `sky-error-${input.name}`;
      error.textContent = `입력 오류: ${input.value ? input.value + unit : "숫자 필요"} · ${input.min}${unit} 이상 ${input.max}${unit} 이하로 입력하세요.`;
      if (!hint) row.append(error);
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", error.id);
    }
    if (enabled && invalid.length) {
      passed.textContent = `하늘 조건 미확인 · 입력 오류 ${invalid.length}개`;
      return;
    }
    const limits = enabled ? Object.fromEntries(inputs.map(input => [input.name, input.valueAsNumber])) : null;
    passed.textContent = enabled ? "기하 정렬 중 하늘 조건 통과" : "전체 기하 정렬 · 하늘 조건 미적용";
    for (const { start, end, reason } of skyRanges(ranges, sample, limits)) {
      const span = minutes[start].label + (end === start ? "" : "–" + minutes[end].label);
      if (reason && reason !== "통과") {
        const row = document.createElement("li");
        for (const text of [span, "기하 정렬", reason === "미확인" ? "하늘 미확인" : "하늘 제외: " + reason]) {
          const cell = document.createElement("span");
          cell.textContent = text;
          row.append(cell);
        }
        excluded.append(row);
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
    if (enabled && site.observer) passed.prepend("현재 하늘: " + verdict(sample(index), limits) + " · ");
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
    index = i;
    const { sun, moon, illuminated, separation, terrain } = sample(i);
    const value = (n, unit = "°") => Number.isFinite(n) ? n.toFixed(2) + unit : "미확인";
    const mask = terrain === "가림" ? "지형·건물 가림" :
      terrain === "통과" ? "검사 범위 내 가림 없음" :
      terrain === "원거리 미확인" ? "기본 범위 내 가림 없음 · 원거리 지형 미확인" : "지형 미확인";
    const aligned = ranges.some(({ start, end }) => start <= i && i <= end);
    panel.querySelector("#skyTime").textContent =
      `${minutes[i].label} · ${site.height ? "촬영지" : "촬영지(입력 해발)"} 기준 · ${!site.observer ? "기하 미확인" : aligned ? "기하 정렬" : "기하 미정렬"}`;
    panel.querySelector("#skySun").textContent = value(sun);
    panel.querySelector("#skyMoon").textContent = value(moon);
    panel.querySelector("#skyMask").textContent = !Number.isFinite(moon) ? "달 조건 미확인" :
      moon < 0 ? "0° 미만 · 지평선 아래로 달 조건 생략" : `0° 이상 · ${mask}`;
    panel.querySelector("#skyLight").textContent = value(illuminated, "%");
    panel.querySelector("#skyAngle").textContent = value(separation);
    filter();
  };
}
