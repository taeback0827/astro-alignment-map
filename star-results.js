import { inspectStars } from "./alignment.js";

export function starPlaces(panel, frames, plan, label, coordinates, choose) {
  const best = new Map();
  for (const [minute, frame] of frames) {
    frame.forEach((result, index) => {
      if (!result.group || (result.error === undefined && result.group.state !== "자료 부족")) return;
      const pending = result.error === undefined;
      const error = Math.hypot(result.x - plan.offsetXDeg, result.y - plan.offsetYDeg);
      const previous = best.get(index);
      if (!previous || pending < previous.pending || pending === previous.pending && error < previous.error)
        best.set(index, { index, minute, pending, error, reason: result.group.reason });
    });
  }
  const entries = [...best.values()].sort((a, b) => a.pending - b.pending || a.error - b.error);
  const count = entries.filter(entry => !entry.pending).length;
  const heading = document.createElement("strong");
  heading.textContent = `선택 시간대 · 동시 통과 ${count}곳 · 확인 보류 ${entries.length - count}곳`;
  panel.replaceChildren(heading);
  panel.hidden = false;
  if (!entries.length) {
    panel.append(" · 다른 시간대나 구역을 선택하거나 화각을 넓혀 보세요.");
    return;
  }
  const select = document.createElement("select");
  select.setAttribute("aria-label", "촬영지별 기준별 오차가 가장 작은 시각");
  for (const { index, minute, pending, reason, error } of entries)
    select.add(new Option(`${pending ? "보류" : "통과"} · ${index + 1}번 · ${label(minute)} · ${coordinates(index)} · ${error.toFixed(3)}°` +
      (pending ? " · " + reason : "")));
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "이 시각·지점 보기";
  button.onclick = () => choose(entries[select.selectedIndex]);
  panel.append(select, button);
}

export function starDetails(panel, plan, site, date, result, label) {
  panel.hidden = !plan.stars?.length || !site?.observer;
  if (panel.hidden) return;
  const group = result.group ?? inspectStars(plan, site, date, result);
  const heading = document.createElement("strong");
  heading.textContent = `${label} · ${result.error !== undefined ? "동시 통과" : result.state} · 기울기 ${plan.rollDeg ?? 0}°`;
  panel.replaceChildren(heading);
  const roles = { reference:"기준", required:"필수", optional:"참고" };
  group.rows.forEach(({ name, role, az, alt, frame, terrain, building }, index) => {
    const line = document.createElement("div");
    const title = document.createElement("b");
    title.textContent = `${index + 1}. ${name} · ${roles[role]}`;
    line.append(title, ` · 방위 ${az.toFixed(3)}° / 고도 ${alt.toFixed(3)}°`, document.createElement("br"),
      `${frame} · 지형 ${terrain} · 건물 ${building}`);
    panel.append(line);
  });
  return group;
}

export function paintStars(ctx, group, pixel) {
  if (!group) return;
  ctx.save();
  ctx.font = "bold 20px sans-serif";
  for (const [i, star] of group.rows.entries()) {
    if (!i || star.frame !== "화면 안") continue;
    const [x, y] = pixel(star);
    ctx.fillStyle = star.role === "optional" ? "#a7dcff" : "#fff6cd";
    ctx.strokeStyle = "#112430";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fill();
    const dx = x > 0 ? -32 : 10, dy = y > 0 ? -8 : 23;
    ctx.strokeText(String(i + 1), x + dx, y + dy);
    ctx.fillText(String(i + 1), x + dx, y + dy);
  }
  ctx.restore();
}
