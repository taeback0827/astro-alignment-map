import { centerLimits, compareMoon, moonRefraction, moonSite } from "./alignment.mjs";
import { bodyPosition, pointGeometry } from "./alignment.js";
import { moonWindows } from "./timeline.js";

// 현지 하루를 벗어나지 않고 실제 경과 초로 검사한다. 중복 시각 표기도 원본 분을 따른다.
export function contactComparison(plan, pin, { rows, index, weather }) {
  const site = moonSite(plan, pin);
  if (!site) return null;
  const first = Math.max(0, index * 60 - 300);
  const last = Math.min(rows.length * 60 - 1, index * 60 + 300);
  const label = offset => {
    const second = first + offset;
    return rows[Math.floor(second / 60)].label.replace(/^..:../, time =>
      `${time}:${String(second % 60).padStart(2, "0")}`);
  };
  const evaluate = position => {
    const { result, error } = pointGeometry(plan, site, position);
    const gap = plan.moonCriterion === "lower" ? result.y - result.radiusDeg : result.y;
    return { gap, error: position.altitude > 0 ? error : undefined };
  };
  const before = [], after = [];
  let current, changed = false;
  for (let s = first; s <= last; s++) {
    const time = new Date(rows[0].time.getTime() + s * 1000);
    const moon = bodyPosition(Astronomy.Body.Moon, site, time);
    const correction = moonRefraction(moon.altitude, weather);
    const pair = compareMoon(moon, evaluate, correction);
    if (s === index * 60) current = { ...pair, correction, altitude: moon.altitude };
    const raw = pair.before.error ?? null;
    const adjusted = pair.after ? pair.after.error ?? null : undefined;
    before.push(raw);
    after.push(adjusted);
    if (pair.after && (raw === null) !== (adjusted === null)) changed = true;
  }
  return { current, changed, label, span: `${label(0)}–${label(last - first)}`,
    before: moonWindows(before), after: moonWindows(after) };
}

export function refractionPanel(pause) {
  const el = id => document.getElementById(id);
  const panel = el("refraction"), output = el("refractionResult");
  const pressure = el("airPressure"), temperature = el("airTemperature");
  const criterion = el("refractionRule");
  const clear = () => output.replaceChildren();
  panel.open = false;
  panel.oninput = clear;
  panel.ontoggle = () => {
    if (panel.open) pause();
    else clear();
  };
  return (plan, pin, rows, index) => {
    clear();
    panel.hidden = !pin || plan.target !== "moon";
    if (panel.hidden) {
      panel.open = false;
      return;
    }
    el("compareRefraction").onclick = () => {
      pause();
      clear();
      const lower = criterion.value === "lower";
      const tolerance = plan.contactToleranceDeg ?? 0.02;
      const settings = { ...plan, moonCriterion: criterion.value, contactToleranceDeg: tolerance,
        placement: undefined };
      const weather = { pressure: pressure.valueAsNumber, temperature: temperature.valueAsNumber };
      const comparison = contactComparison(settings, pin, { rows, index, weather });
      function line(text) {
        const p = document.createElement("p");
        p.textContent = text;
        output.append(p);
      }
      if (!comparison) {
        line("반경 안에서 전경을 올려다보는 위치를 고정하세요. 보정 미확인.");
        return;
      }
      const { current, label, span, before, after, changed } = comparison;
      const limits = centerLimits(plan);
      const rule = lower ? `아래 끝과 전경점의 각거리 ≤ ${tolerance}°` :
        `중심 좌우 ${plan.offsetXDeg}° ±${limits.x}°, 상하 ${plan.offsetYDeg}° ±${limits.y}°`;
      line(`${plan.date} ${span} · 1초 간격 · ${rule}`);
      const ranges = values => values.map(({ start, end }) =>
        start === end ? label(start) : `${label(start)}–${label(end)}`).join(", ");
      function row(name, now, data) {
        const gap = now ? `상하 간격 ${now.gap.toFixed(4)}° · ${now.error === undefined ? "불일치" : "일치"}` : "보정 미확인";
        const windows = ranges(data.windows) || (data.checked.length ? "확인 구간 내 없음" : "미확인");
        line(`${name} · ${gap} · 일치 시간대: ${windows}`);
      }
      const amount = current.after ? `+${current.correction.toFixed(4)}°` : "보정 미확인";
      line(`${rows[index].label} 달 중심 고도 ${current.altitude.toFixed(4)}° · ${amount}`);
      row("무굴절", current.before, before);
      row("굴절 적용", current.after, after);
      if (before.windows.length === 1 && after.windows.length === 1) {
        const [a] = before.windows, [b] = after.windows;
        const delta = seconds => `${seconds > 0 ? "+" : ""}${seconds}초`;
        if (a.startKnown && b.startKnown && a.endKnown && b.endKnown)
          line(`무굴절 대비 시작 ${delta(b.start - a.start)} · 종료 ${delta(b.end - a.end)}`);
      }
      if (after.missing.length) line(`보정 미확인: ${ranges(after.missing)}. 고도와 기압·기온 범위를 확인하세요.`);
      if (changed) line("굴절 가정에 따라 일치 여부가 달라집니다. 하나의 확정 시각으로 볼 수 없습니다.");
    };
  };
}
