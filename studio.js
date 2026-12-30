import { bindGestures } from "./studio-input.js";
import {
  S,
  db,
  site,
  selected,
  coord,
  clamp,
  shiftText,
  edit,
  refresh,
  initData,
  windowText,
  isGood,
  fixed,
  atMinute,
} from "./studio-model.js";
import {
  linkToPlan,
  formats,
  time,
  defaultShot,
  project,
  unproject,
  fitAngle,
  upper,
  validLens,
  fitBody,
  fujiPlan,
} from "./studio-plan.js";
import { $, all, root, places, ic, btn, active } from "./studio-ui.js";
import {
  editor,
  result,
  shell,
  tickets,
  timeline,
  precisionDialog,
  ridgeDialog,
  aboutDialog,
  detailsDialog,
} from "./studio-panels.js";
import { drawMap, fitMap, adjustZoom, scheduleMap, retryMap } from "./studio-map.js";
import { paintRidge, paintScene } from "./studio-photo.js";

const { abs, max, hypot } = Math;
let tipTimer;
const actionOf = (e) => e?.closest("[data-do]");
function notify(t) {
  const n = $("#notice");
  n.textContent = t;
  n.classList.add("shown");
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => n.classList.remove("shown"), 2600);
}
function setDesired(x, y) {
  const uv = project(x, y, S.lens);
  [x, y] = unproject(clamp(uv[0], 0.006, 0.994), clamp(uv[1], 0.009, 0.991), S.lens);
  S.x = fixed(x);
  S.y = fixed(y);
}
function paintView(anchor = site()) {
  const el = $("#photo");
  if (!el) return;
  const obs = atMinute();
  const target = edit() || S.exam;
  const x = target ? S.x : obs.x,
    y = target ? S.y : obs.y;
  const { u, v, radius, cut, hidden } = paintScene(
    $("#visual"),
    anchor,
    S.lens,
    x,
    y,
    target ? 0.276 : obs.r,
    1080,
    S.guide,
  );
  const width = el.clientWidth,
    height = el.clientHeight;
  const style = el.style;
  style.setProperty("--u", u * 100 + "%");
  style.setProperty("--v", v * 100 + "%");
  style.setProperty("--a", upper * 100 + "%");
  style.setProperty("--moon-d", max(21, width * 2 * radius + 10) + "px");
  const dx = (u - 0.5) * width,
    dy = (v - upper) * height;
  style.setProperty("--line-height", hypot(dx, dy) + "px");
  style.setProperty("--rotate", Math.atan2(dy, dx) + "rad");
  el.classList.toggle("too-close", hypot(dx, dy) < 52);
  el.classList.toggle("side-reverse", u > 0.7 || (u < 0.5 && abs(u - 0.5) < 0.22));
  el.classList.toggle("near-edge", v < 0.11 || v > 0.89);
  el.classList.toggle("blocked", hidden);
  const outside = u < 0 || u > 1 || v < 0 || v > 1;
  el.classList.toggle("outside", outside);
  const tag = $(".off-edge", el);
  tag.textContent = outside
    ? "달이 화각 밖에 있습니다"
    : hidden
      ? "달 중심이 능선 아래입니다"
      : cut
        ? "달 일부가 능선에 겹칩니다"
        : "";
  if ($("#moon")) $("#moon").title = "달 · " + shiftText(S.x, S.y);
  all("[data-angle]").forEach((e) => {
    const z = S[e.dataset.angle];
    e.textContent = (z > 0 ? "+" : "") + z.toFixed(2) + "°";
  });
  $("canvas#visual").setAttribute("aria-label", places[S.target] + " 기준 달 중심 · " + shiftText(x, y));
}
function drawTickets() {
  for (const canvas of all("canvas[data-small]")) {
    const v = S.list[+canvas.dataset.small];
    if (!v) continue;
    paintScene(canvas, v.site, S.lens, v.a, v.b, v.r, 360);
  }
}

function showDialog(key) {
  const box = $("#popover");
  const dialogs = {
    foreground: ["전경 기준점", ridgeDialog],
    precision: ["달의 위치와 초점거리", precisionDialog],
    about: ["지도와 계산 기준", aboutDialog],
    details: ["촬영지 정보", detailsDialog],
    menu: ["촬영 계획과 도구", () => ""],
  };
  const [title, content] = dialogs[key];
  $("#popTitle").textContent = title;
  $("#body").innerHTML = content();
  $("slot[name=menu]").hidden = key !== "menu";
  $("#menuExtra").hidden = key !== "menu";
  box.showModal();
  if (key === "foreground") paintRidge({ $, active, btn, places });
  if (key === "precision") $("#precise input").select();
}

function remember() {
  const { x, y, lens, target, stage, minute, sel, guide, order } = S;
  try {
    history.replaceState(
      { ...history.state, shot: { x, y, lens, target, stage, minute, sel, guide, order } },
      "",
    );
  } catch {
    /* 기록이 차단된 환경에서도 구도 편집은 가능 */
  }
}

function restore() {
  const shot = history.state?.shot;
  if (
    !shot ||
    !db.targets[shot.target] ||
    !Number.isInteger(shot.target) ||
    !validLens(shot.lens) ||
    !Number.isFinite(shot.x) ||
    !Number.isFinite(shot.y) ||
    !fitAngle(shot.x, shot.y, shot.lens)
  )
    return;
  const { x, y, lens, target, sel } = shot;
  Object.assign(S, { x, y, lens, target, sel });
  S.guide = shot.guide !== false;
  S.order = shot.order === "road" ? "road" : "fit";
  refresh(true);
  if (S.list.length && shot.stage === "result") {
    S.stage = "result";
    if (Number.isInteger(shot.minute) && shot.minute >= db.start && shot.minute <= db.end)
      S.minute = shot.minute;
  }
}

function sync() {
  const n = S.list.length;
  const checked = isGood(site(), S.minute);
  const hits = S.list.filter((r) => isGood(r.site, S.minute)).length;
  const count = edit() ? "후보 " + n + "곳" : time(S.minute) + " · " + hits + "곳 일치";
  const extra = edit()
    ? S.water
      ? "수면 " + S.water + "곳 제외"
      : "125 m 간격"
    : checked
      ? "시선 통과"
      : atMinute().k === 0
        ? "자료 부족"
        : atMinute().k === 2
          ? "가림"
          : "구도 밖";
  $(".map-title span").textContent = n + "곳";
  $(".map-key").innerHTML =
    ic("pin", 16) + `<strong>${count}</strong><span>${extra}</span><span>출입 미확인</span>`;
  all("[data-plan]").forEach(
    (a) => (a.href = linkToPlan(S) + (a.classList.contains("date") ? "#frameBlock" : "#options")),
  );
  if (!edit()) {
    const obs = atMinute(),
      r = selected();
    const angle = S.exam ? shiftText(S.x, S.y) : shiftText(obs.x, obs.y);
    $(".sim").textContent = S.exam ? "목표 구도" : "계산 구도 · 모의";
    $("#measure").innerHTML = `<strong>${time(S.minute)} · ${checked ? "구도 일치" : extra}</strong>
      <span>${angle}</span><span>일치 ${windowText(r.site, r.m)}</span>`;
    $("#minuteText").textContent = time(S.minute);
    $("#minute").value = S.minute;
    $("#minute").setAttribute("aria-valuetext", time(S.minute));
    $("#minute").style.setProperty("--amount", (100 * (S.minute - db.start)) / (db.end - db.start) + "%");
    $("[data-do=previous]").disabled = S.minute === db.start;
    $("[data-do=next]").disabled = S.minute === db.end;
    $("[data-check]").href = linkToPlan(S, true);
    all(".ticket").forEach((ticket) => {
      const row = S.list[Number($("canvas", ticket).dataset.small)];
      const live = isGood(row.site, S.minute);
      ticket.classList.toggle("live", live);
      ticket.setAttribute("aria-description", time(S.minute) + (live ? " 구도 일치" : " 일치하지 않음"));
    });
  }
  paintView();
  drawMap();
  remember();
}

function scrollToSelection() {
  const selectedCard = $(".ticket[aria-pressed=true]");
  if (!selectedCard) return;
  const strip = $(".slides");
  const bounds = selectedCard.getBoundingClientRect(),
    view = strip.getBoundingClientRect();
  if (bounds.left < view.left || bounds.right > view.right) {
    strip.scrollLeft += bounds.left - view.left - (view.width - bounds.width) * 0.5;
  }
}

function render(recenter = true, focusKey = null) {
  const old = root.activeElement;
  const key = focusKey ?? old?.getAttribute("data-do");
  const left = $(".slides")?.scrollLeft || 0;
  const panel = $("#panel");
  $("#app").classList.toggle("results", !edit());
  $(".ridge span").textContent = "후지산 " + places[S.target];
  panel.innerHTML = edit() ? editor() : result();
  $("#deck").hidden = $("#clock").hidden = edit();
  if (!edit()) {
    $("#deck").innerHTML = tickets();
    $("#clock").innerHTML = timeline();
    drawTickets();
    $(".slides").scrollLeft = left;
    scrollToSelection();
  }
  if (recenter) fitMap();
  sync();
  if (key && (!old?.isConnected || focusKey)) {
    (key === "moon" ? $("#moon") : $('[data-do="' + key + '"]'))?.focus({ preventScroll: true });
  }
}

function applyEdit() {
  if ($("#app").classList.contains("map-wide")) command("expand");
  S.stage = "edit";
  S.exam = false;
  refresh();
  render();
}

function moveTime(m) {
  if (!Number.isFinite(m) || edit()) return;
  S.minute = clamp(Math.round(m), db.start, db.end);
  S.exam = false;
  $("[data-do=actual]").setAttribute("aria-pressed", "true");
  $("[data-do=goal]").setAttribute("aria-pressed", "false");
  sync();
}

function pick(id) {
  const chosen = S.list.find((r) => r.site.i === id);
  if (!chosen) return;
  if (edit() && $("#app").classList.contains("map-wide")) command("expand");
  S.stage = "result";
  S.sel = id;
  S.minute = chosen.m;
  S.exam = false;
  render(false, "pick-" + id);
  const [x, y] = chosen.site.pos;
  const map = $("#map");
  if (
    abs(x - S.mapX) * S.zoom > map.clientWidth / 2 - 40 ||
    abs(y - S.mapY) * S.zoom > map.clientHeight / 2 - 50
  ) {
    fitMap();
    drawMap();
  }
}

async function copyCoordinates() {
  try {
    await navigator.clipboard.writeText(coord(site()));
    notify("촬영지 좌표를 복사했습니다.");
    $("[data-do=copy]").textContent = "복사 완료";
  } catch {
    const input = document.createElement("input");
    input.readOnly = true;
    input.value = coord(site());
    input.setAttribute("aria-label", "촬영지 좌표 · 직접 복사");
    $("#body").prepend(input);
    input.select();
  }
}

function fitted(x,y,lens) {
  const plan = fujiPlan({target:S.target,lens,x,y});
  const { offsets } = fitBody(plan);
  return offsets ? offsets.map(value => fixed(value)) : [x,y];
}

function command(key) {
  if (key === "menu") return showDialog(key);
  if (key === "close") return $("#popover").close();
  if (key === "reload") return load();
  if (!db) return;
  if (["foreground", "precision", "about", "details"].includes(key)) return showDialog(key);
  if (key === "fitBody") {
    const form = $("#precise");
    if (!form.reportValidity()) return;
    const {x,y,mm} = form.elements;
    [x.value,y.value] = fitted(x.valueAsNumber,y.valueAsNumber,mm.valueAsNumber);
    form.requestSubmit();
    return;
  }
  if (key === "copy") return copyCoordinates();
  if (key === "retry") return retryMap();
  if (key === "grid") {
    S.guide = !S.guide;
    $(".frame-grid").setAttribute("aria-pressed", S.guide);
    return sync();
  }
  if (key === "expand") {
    const expanded = $("#app").classList.toggle("map-wide");
    const toggle = $("[data-do=expand]");
    toggle.setAttribute("aria-pressed", expanded);
    toggle.title = expanded ? "구도와 함께 보기" : "지도 크게 보기";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.innerHTML = ic(expanded ? "shrink" : "expand");
    if (expanded) root.host.scrollIntoView({ block: "start" });
    return;
  }
  if (key === "reset") {
    if ($("#popover").open) $("#popover").close();
    if ($("#app").classList.contains("map-wide")) command("expand");
    Object.assign(S, defaultShot, { guide: true, order: "fit" });
    return applyEdit();
  }
  if (key === "results") return pick(S.sel);
  if (key === "edit") {
    if ($("#app").classList.contains("map-wide")) command("expand");
    S.stage = "edit";
    S.exam = false;
    S.minute = selected().m;
    return render(false, "moon");
  }
  if (key === "near" && S.near) {
    setDesired(S.near.x, S.near.y);
    return applyEdit();
  }
  if (key === "actual" || key === "goal") {
    S.exam = key === "goal";
    return render(false);
  }
  if (key === "next" || key === "previous") return moveTime(S.minute + (key === "next" ? 1 : -1));
  if (key === "best") return moveTime(selected().m);
  if (key === "fitSort" || key === "roadSort") {
    S.order = key === "roadSort" ? "road" : "fit";
    return render(false);
  }
  if (key === "nextSite" || key === "prevSite") {
    const ids = all(".ticket").map((t) => Number(t.dataset.do.split("-")[1]));
    const i = ids.indexOf(S.sel) + (key === "nextSite" ? 1 : -1);
    return pick(ids[(i + ids.length) % ids.length]);
  }
  if (key === "fit") {
    fitMap();
    return drawMap();
  }
  if (key === "zoomIn" || key === "zoomOut") return adjustZoom(key === "zoomIn" ? 1.38 : 1 / 1.38);
  if (/^[xy][+-]$/.test(key)) {
    const d = key[1] === "+" ? 0.05 : -0.05;
    setDesired(S.x + (key[0] === "x" ? d : 0), S.y + (key[0] === "y" ? d : 0));
    return applyEdit();
  }
  const [action, value] = key.split("-"),
    n = Number(value);
  if (action === "pick") return pick(n);
  if (action === "target") {
    $("#popover").close();
    S.target = n;
  } else if (action === "lens") {
    if (!validLens(n)) return;
    S.lens = n;
  } else if (action === "preset") {
    [S.x, S.y] = formats[n];
  } else return;
  if (!fitAngle(S.x,S.y,S.lens)) {
    [S.x,S.y] = fitted(S.x,S.y,S.lens);
    notify("화각에 맞춰 달과 전경의 간격을 줄였습니다.");
  }
  applyEdit();
}

function bind() {
  root.addEventListener("click", (e) => {
    const button = actionOf(e.target);
    if (button) command(button.dataset.do);
  });
  root.addEventListener("input", (e) => {
    if (e.target.id === "minute") moveTime(e.target.valueAsNumber);
  });
  root.addEventListener("submit", (e) => {
    if (e.target.id !== "precise") return;
    e.preventDefault();
    const { x, y, mm } = e.target.elements;
    if (!validLens(mm.valueAsNumber)) return;
    if (!fitAngle(x.valueAsNumber, y.valueAsNumber, mm.valueAsNumber)) {
      $('#precise [data-do="fitBody"]').hidden = Math.abs(x.valueAsNumber)>=90 || Math.abs(y.valueAsNumber)>=90;
      $(".failure").textContent = "달 중심이 화각 밖입니다. 각도를 줄이거나 더 넓은 렌즈를 선택하세요.";
      return;
    }
    S.lens = mm.valueAsNumber;
    S.x = x.valueAsNumber;
    S.y = y.valueAsNumber;
    $("#popover").close();
    applyEdit();
  });
  root.addEventListener("keydown", (e) => {
    if ($("#popover").open || !db) return;
    if (e.key === "Escape" && $("#app").classList.contains("map-wide")) return command("expand");
    const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (e.target.id === "moon" && v) {
      e.preventDefault();
      const step = e.shiftKey ? 0.2 : 0.05;
      setDesired(S.x + v[0] * step, S.y + v[1] * step);
      applyEdit();
    }
    if (e.target.id === "map") {
      if (e.key === "+" || e.key === "=") return adjustZoom(1.3);
      if (e.key === "-") return adjustZoom(1 / 1.3);
      if (v) {
        e.preventDefault();
        S.mapX += (v[0] * 70) / S.zoom;
        S.mapY -= (v[1] * 70) / S.zoom;
        drawMap();
      }
    }
  });
  bindGestures(setDesired, paintView, applyEdit);
  new ResizeObserver(() => {
    if (db && !$("#app").hidden) {
      fitMap();
      drawMap();
      paintView();
      if (!edit()) scrollToSelection();
    }
  }).observe($("#map"));
}

async function load() {
  const controller = new AbortController();
  const expire = setTimeout(() => controller.abort(), 20000);
  const loading = $("#loading");
  loading.hidden = false;
  $("p", loading).textContent = "지형과 달의 위치를 불러오는 중입니다.";
  $("[data-do=reload]")?.remove();
  try {
    await initData(controller.signal);
    restore();
    loading.hidden = true;
    $("#app").hidden = false;
    render();
  } catch (error) {
    $("#app").hidden = true;
    loading.hidden = false;
    $("p", loading).textContent = "지형 자료를 열 수 없습니다. 연결을 확인하거나 상세 계획에서 계속하세요.";
    loading.insertAdjacentHTML(
      "beforeend",
      '<button type="button" class="cta" data-do="reload">다시 시도</button>',
    );
    console.warn("촬영 지도 준비 실패", error);
  } finally {
    clearTimeout(expire);
  }
}

export async function mount() {
  root.innerHTML = '<link rel="stylesheet" href="studio.css">' + shell();
  const host = root.host;
  const link = $("link");
  if (!link.sheet)
    await new Promise((resolve, reject) => {
      link.onload = resolve;
      link.onerror = reject;
    });
  const header = document.querySelector(".site-header");
  const fresh = document.querySelector("#newPlan");
  header.slot = "menu";
  fresh.slot = "new";
  host.append(header, fresh);
  const syncTheme = () =>
    host.toggleAttribute("night", document.documentElement.classList.contains("night-mode"));
  new MutationObserver(syncTheme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  syncTheme();
  document.body.classList.add("studio-home");
  host.hidden = false;
  bind();
  await load();
  document.fonts.ready.then(() => {
    if (db) scheduleMap();
  });
}
