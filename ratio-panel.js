import { moonRatio, ratioPoint } from "./moon-ratio.js";
import { pointLabel } from "./points.js";

export function ratioPanel(plan, active, recalculate, redraw) {
  const $ = id => document.getElementById(id);
  const panel = $("ratioPanel"), summary = $("ratioCount"), detail = $("ratioPin");
  const a = $("ratioA"), b = $("ratioB"), target = $("ratioTarget"), tolerance = $("ratioTolerance");
  const points = plan.options?.points ?? [];
  const enabled = plan.target === "moon" && active && points.length > 1;
  panel.hidden = !enabled;
  panel.inert = true;
  let pairs;
  if (enabled) {
    for (const select of [a, b]) {
      for (const point of points)
        select.add(new Option(`#${point.id} · ${pointLabel(point)}`, point.id));
      select.onchange = recalculate;
    }
    a.value = active.id;
    target.oninput = tolerance.oninput = redraw;
  }
  function prepare(sites) {
    summary.textContent = detail.textContent = "";
    panel.inert = true;
    pairs = undefined;
    if (!enabled || !b.value || a.value === b.value) return;
    const chosen = [a, b].map(select => points.find(p => String(p.id) === select.value));
    pairs = sites.map(site => chosen.map(p => p === active ? null : ratioPoint(p, site)));
  }
  function render(sites, frame, selected) {
    panel.inert = false;
    detail.textContent = "";
    if (!enabled || !b.value) return [];
    if (!pairs || !target.validity.valid || !tolerance.validity.valid || target.valueAsNumber <= 0) {
      summary.textContent = !pairs ? "서로 다른 두 전경을 고르세요." : "목표는 양수, 허용 오차는 0 이상으로 입력하세요.";
      return [];
    }
    let count = 0, unknown = 0;
    const rows = frame.map((result, i) => {
      const anchor = result.anchor ?? sites[i];
      const [first, second] = pairs[i];
      const r = moonRatio(plan, anchor, result, first ?? anchor, second ?? anchor,
        target.valueAsNumber, tolerance.valueAsNumber);
      if (r.within) count++;
      if (r.within === undefined) unknown++;
      const size = r.within === undefined ? "비율 미확인" :
        `${r.ratio.toFixed(3)}배 · 범위 ${r.within ? "안" : "밖"}`;
      const alignment = result.aligned === undefined ? "미확인" : result.aligned ? "일치" : "불일치";
      const sight = `A #${a.value} ${r.states[0]} · B #${b.value} ${r.states[1]}`;
      const checks = `달 정렬 #${active.id} ${alignment} · 화면 ${r.frame}`;
      if (i === selected) {
        const values = r.ratio === undefined ? "" :
          `각거리 ${r.angle.toFixed(4)}° ÷ 달 지름 ${r.diameter.toFixed(4)}°`;
        for (const line of [`고정 ${i + 1}번 · ${size}`, values, sight, checks].filter(Boolean)) {
          const el = document.createElement(line.startsWith("고정") ? "strong" : "div");
          el.textContent = line;
          detail.append(el);
        }
      }
      return { within: r.within, size, text: ` · ${size} · ${sight} · ${checks}` };
    });
    summary.textContent = `비율 범위 안 ${count}곳 · 미확인 ${unknown}곳. 보라색 테두리는 비율만 표시합니다.`;
    if (selected === undefined) detail.textContent = "격자에서 촬영지를 고정하면 각거리와 가림을 확인할 수 있습니다.";
    return rows;
  }
  return { prepare, render };
}
