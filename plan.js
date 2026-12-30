import { planEvidence } from "./access.js";
import { hasPointTiles } from "./fuji-point.js";
import { fitBody, fujiPlan, studioTransfer } from "./studio-plan.js";
import { planetFor } from "./planets.mjs";
import { setupCamera } from "./fuji-camera.js";
import { setupDesk } from "./fuji-desk.js";
import { showForecast } from "./forecast.js";
import { setupWorkspace, jumpTo } from "./workspace.js";
import { fujiExample } from "./shot-search.js";
import { framing, targetError, targetLabel } from "./alignment.mjs";
import { editPoints, pointLabel } from "./points.js";
import { verifiedRoof } from "./roof-pick.js";
import { drawTolerance, toleranceEditor } from "./placement.js";
import { lastCard } from "./field-card.js";
import { copyShape, planFiles } from "./plan-file.js";
import { starEditor } from "./star-editor.js";
import { setupFujiData } from "./fuji-data.js";
import { summitPicker } from "./summit.js";
import { setupEquipment } from "./equipment.js";
import { pathsOf } from "./regions.js";

const key = "shootingPlan";
export let currentPlan;

export function storePlan(plan) {
  try {
    localStorage.setItem(key, JSON.stringify(plan));
    return true;
  } catch {
    return false;
  }
}

export function readPlan(id = null) {
  const plan = readStored();
  if (!plan?.options) return id === null ? plan : null;
  const active = plan.options.points.filter(p => p.active && (id === null || p.id === id));
  if (active.length !== 1 || !verifiedRoof(active[0])) return null;
  const { latitude, longitude, elevationM, foreground, shape, direction } = active[0];
  return { ...plan, latitude, longitude, elevationM, foreground, shape, direction };
}

function withSelectedShape(plan) {
  if (!plan.options) return plan;
  // 이전 버전에서 읽는 단일 형상은 선택이 하나일 때만 함께 기록한다.
  const active = plan.options.points.filter(p => p.active);
  return { ...plan, shape: active.length === 1 ? active[0].shape : undefined };
}

export let saveOptions = plan => storePlan(withSelectedShape(plan));

export function saveReference(plan, id, source, placement) {
  if (!plan.options) return storePlan(plan);
  const saved = readStored();
  const point = saved?.options?.points.find(p => p.id === id && p.active);
  if (!point) return false;
  point.direction = plan.direction;
  if (plan.shape) point.shape = plan.shape;
  else delete point.shape;
  if (source) {
    delete point.roof;
    const { latitude, longitude, elevationM } = plan;
    Object.assign(point, { latitude, longitude, elevationM, manual: true, source });
    if (saved.options.editing === id) Object.assign(saved, { latitude, longitude, elevationM });
  }
  if (placement) {
    delete saved.verticalLock;
    const { date, offsetXDeg, offsetYDeg, toleranceDeg, toleranceXDeg, toleranceYDeg } = plan;
    Object.assign(saved, { date, offsetXDeg, offsetYDeg, toleranceDeg, toleranceXDeg, toleranceYDeg, placement });
  }
  saved.moonCriterion = plan.moonCriterion;
  saved.contactToleranceDeg = plan.contactToleranceDeg;
  return storePlan(withSelectedShape(saved));
}

export function readStored(candidate) {
  try {
    const plan = candidate === undefined ? JSON.parse(localStorage.getItem(key)) : candidate;
    if (!plan || !Number.isFinite(plan.latitude) || !Number.isFinite(plan.longitude)
      || targetError(plan) || !(plan.focalLengthMm > 0)) return null;
    if (plan.rollDeg !== undefined && (!Number.isFinite(plan.rollDeg) || Math.abs(plan.rollDeg) > 180)) return null;
    for (const value of [plan.frameX, plan.frameY]) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 100)) return null;
    }
    const validDirection = d => d == null || (Number.isFinite(d.az) && d.az >= 0 && d.az < 360 &&
      Number.isFinite(d.width) && d.width >= 0 && d.width <= 180);
    if (!validDirection(plan.direction)) return null;
    if (plan.placement) {
      const { x, y, gap, unit, segment } = plan.placement;
      if (![x, y, gap].every(Number.isFinite) || !["deg", "diameter"].includes(unit)) return null;
      if (segment && (!Array.isArray(segment) || segment.length > 65 ||
          segment.some(p => !Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)))) return null;
    }
    // 기존 기기 저장본에는 출처·동점 규칙 등이 없을 수 있다. 새 경계 형식만
    // 파일과 동일하게 검사하고 기기의 측정 메모·ID와 이전 형식은 그대로 둔다.
    function checkRegions(shape) {
      if (shape?.paths !== undefined || shape?.excludedEdges !== undefined ||
          shape?.needsReselection !== undefined) copyShape(shape);
    }
    checkRegions(plan.shape);
    if (plan.options) {
      const { points, mode, editing, nextId } = plan.options;
      if (!Array.isArray(points) || points.length > 4 || !["single", "each"].includes(mode)
        || !Number.isSafeInteger(nextId) || nextId < 1
        || points.some(p => !Number.isSafeInteger(p.id) || p.id < 1 || p.id >= nextId
          || ![1, 2, 3, 4].includes(p.number) || typeof p.name !== "string"
          || typeof p.source !== "string" || typeof p.manual !== "boolean" || typeof p.active !== "boolean"
          || !["building", "mountain"].includes(p.foreground) || !validDirection(p.direction)
          || !Number.isFinite(p.latitude) || Math.abs(p.latitude) > 90
          || !Number.isFinite(p.longitude) || Math.abs(p.longitude) > 180
          || !Number.isFinite(p.elevationM) || p.elevationM < -500 || p.elevationM > 10000)
        || new Set(points.map(p => p.id)).size !== points.length
        || new Set(points.map(p => p.number)).size !== points.length
        || (points.length && !points.some(p => p.id === editing))
        || (mode === "single" && points.filter(p => p.active).length > 1)) return null;
      for (const point of points) checkRegions(point.shape);
      if (plan.shape && !points.some(p => p.shape)) {
        const selected = points.filter(p => p.active);
        if (selected.length !== 1) return null;
        selected[0].shape = plan.shape;
      }
    }
    return plan;
  } catch {
    return null;
  }
}

function setupLibrary() {
  const key = "namedShootingPlans";
  const list = document.querySelector("#savedPlans");
  const name = document.querySelector("#planName");
  const status = document.querySelector("#libraryStatus");
  let records = [];

  function message(text, error = false) {
    status.classList.toggle("error", error);
    status.textContent = text;
  }

  function render(items, index) {
    records = items;
    list.replaceChildren(...items.map(({ name, plan }, i) =>
      new Option(`${i + 1}. ${name} · ${plan.date} ${plan.startTime} · ${plan.focalLengthMm} mm`, i)));
    document.querySelector("#planActions").hidden = !items.length;
    list.selectedIndex = index;
    name.value = items[index]?.name ?? "";
  }

  function load() {
    try {
      const items = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (Array.isArray(items) && items.every(item => typeof item?.name === "string" && item.plan?.options))
        return items;
    } catch { /* 저장소 접근 제한 또는 손상된 목록 */ }
    message("목록을 읽지 못해 저장하지 못했습니다. 브라우저 저장소를 확인하세요.", true);
    return null;
  }

  list.onchange = () => {
    name.value = records[list.selectedIndex].name;
    message("계획 이름을 고친 뒤 ‘이름 변경’을 누르세요.");
  };
  function act(action) {
    const items = load();
    if (!items) return;
    let index = list.selectedIndex;
    const selected = items[index];
    if (action !== "saveNew" && JSON.stringify(selected) !== JSON.stringify(records[index])) {
      render(items, 0);
      message("다른 창에서 목록이 바뀌었습니다. 계획을 다시 선택하세요.", true);
      return;
    }
    if (action === "openPlan") {
      if (!confirm(`‘${selected.name}’을 열면 현재 편집 내용이 바뀝니다. 따로 저장하지 않은 변경을 버리고 열까요?`)) return;
      if (saveOptions(selected.plan)) location.reload();
      else message("현재 계획을 저장하지 못했습니다. 편집 내용을 유지합니다.", true);
      return;
    }
    const title = name.value.trim();
    if ((action === "saveNew" || action === "renamePlan") && !title) {
      message("계획 이름을 입력하세요.", true);
      name.focus();
      return;
    }
    if ((action === "saveNew" || action === "replacePlan") && !currentPlan) {
      message("전경과 촬영 조건을 확인한 뒤 저장하세요.", true);
      return;
    }
    if (action === "saveNew") {
      index = items.push({ name: title, plan: currentPlan }) - 1;
    } else if (action === "copyPlan") {
      index = items.push({ name: `${selected.name.slice(0, 56)} 복사본`, plan: selected.plan }) - 1;
    } else if (action === "renamePlan") {
      selected.name = title;
    } else {
      if (!confirm(`${index + 1}. ‘${selected.name}’을 현재 편집 내용으로 덮어쓸까요?`)) return;
      selected.plan = currentPlan;
    }
    try {
      localStorage.setItem(key, JSON.stringify(items));
    } catch {
      message("저장하지 못했습니다. 기존 목록은 그대로입니다. 저장 공간과 권한을 확인하세요.", true);
      return;
    }
    render(structuredClone(items), index);
    message(`‘${items[index].name}’을 저장했습니다. 편집 중인 계획은 그대로입니다.`);
  }

  for (const button of document.querySelectorAll("#library button")) {
    button.onclick = () => act(button.id);
  }
  const items = load();
  if (items) render(items, 0);
  return { key, load };
}

const form = document.querySelector("#plan");
const query = new URLSearchParams(location.search);
if (form && hasPointTiles() && (query.get("example") === "lake" || query.has("scene")) &&
    !location.pathname.endsWith("/plan.html")) {
  location.replace("lake.html" + location.search + location.hash);
} else if (form && globalThis.L && globalThis.Astronomy) {
  document.getElementById("planStartup")?.remove();
  const library = setupLibrary();
  lastCard(readPlan);
  window.addEventListener("storage", () => lastCard(readPlan));
  const fields = [...form.querySelectorAll("input[name], select[name]:not([data-axes])")];
  const custom = document.querySelector("#customTarget");
  const frame = document.querySelector("#frame");
  const position = document.querySelector("#framePosition");
  const arrangement = document.querySelector("#arrangement");
  const box = document.querySelector("#tolerance");
  const angles = document.querySelector("#angles");
  const result = document.querySelector("#result");
  const problem = document.querySelector("#problem");
  const evidence = planEvidence(form);
  const overlap = document.querySelector("#overlap");
  const vertical = document.querySelector("#vertical");
  const previous = readStored();
  const transfer = studioTransfer(query);
  const fresh = query.has("new") || !previous;
  const saved = transfer ? structuredClone(transfer.plan) :
    fresh ? (hasPointTiles() ? fujiPlan() : null) : structuredClone(previous);
  const example = !query.has("new") && !query.has("import") && ["fuji-m31","fuji-moon"].includes(query.get("example"));
  let locked = saved?.verticalLock === true && saved.offsetXDeg === 0;
  let preview = !!transfer || example || fresh && !!previous;
  let importError;
  if (query.get("import") === "lake") {
    try {
      const startTime = sessionStorage.getItem("lakeStartTime");
      sessionStorage.removeItem("lakeStartTime");
      if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime)) {
        form.elements.startTime.value = startTime;
        if (saved) Object.assign(saved, {startTime, startOccurrence: ""});
      }
    } catch {
      importError = "예제 시각을 읽지 못했습니다.";
    }
  }
  const transferredSection = transfer && location.hash.slice(1);
  if (transfer || query.has("new") || query.has("import")) history.replaceState(null, "", "plan.html");
  // 전경 편집기는 options를 직접 바꾸므로 비교 기준은 별도로 보관한다.
  let base = structuredClone(saved);
  let expected = previous;
  const conflict = document.querySelector("#conflict");
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  document.querySelector("#loadLatest").onclick = () => location.reload();

  function showConflict(draft, latest) {
    // 전경 목록과 편집 중인 지점의 좌표는 항상 한 묶음으로 다룬다.
    const foreground = ["options", "foreground", "latitude", "longitude", "elevationM"];
    // 다른 탭에서 바꾼 천체의 적경과 이 탭의 적위가 섞이지 않게 한다.
    const target = ["target", "mode", "stars", ...[...custom.elements].map(field => field.name).filter(Boolean)];
    const changes = plan => {
      const names = fields.map(field => field.name).filter(name => !foreground.includes(name));
      // 좌우 값은 공통 입력칸을 쓰지만 축별 계획에서는 별도 키로 복원한다.
      names.push("toleranceXDeg");
      const changed = names.filter(name => plan[name] !== base?.[name]);
      // 좌우 간격과 일직선 고정 여부를 함께 복원한다.
      if (changed.includes("offsetXDeg")) changed.push("verticalLock");
      else if (plan.verticalLock !== base?.verticalLock) changed.push("verticalLock", "offsetXDeg");
      if (!same(plan.stars, base?.stars)) changed.push("stars");
      const lens = ["sensorWidthMm", "sensorHeightMm", "focalLengthMm"];
      // 상대 탭에서만 보정했더라도 계산값과 원래 장비를 섞지 않는다.
      const grouped = base?.camera || draft.camera || latest?.camera;
      if (!same(plan.camera, base?.camera) || (grouped && lens.some(key => changed.includes(key)))) {
        changed.push("camera", ...lens.filter(key => !changed.includes(key)));
      }
      if (changed.some(name => target.includes(name)) &&
          [base, draft, latest].some(item => item?.target === "custom")) {
        changed.push(...target.filter(name => !changed.includes(name)));
      }
      if (!same(plan.roofPin, base?.roofPin)) changed.push("roofPin");
      if (foreground.some(name => !same(plan[name], base?.[name]))) changed.push(...foreground);
      return changed;
    };
    const describe = (plan, keys) => {
      const values = [];
      if (keys.includes("stars")) values.push((plan.stars ?? []).map(s =>
        `${s.targetName} ${s.role === "required" ? "필수" : "참고"} ${s.ra} ${s.raUnit} / ${s.dec}°`).join(", ") || "추가 별 없음");
      if (keys.includes("verticalLock")) values.push(plan.verticalLock ? "일직선 고정" : "일직선 해제");
      if (keys.includes("roofPin")) {
        values.push(plan.roofPin ? `촬영지 ${plan.roofPin.index + 1}번 고정` : "촬영지 고정 해제");
      }
      if (keys.includes("options")) {
        for (const point of plan.options?.points ?? [plan]) {
          const label = plan.options ? pointLabel(point) : "전경";
          values.push(`${label} ${point.latitude}°, ${point.longitude}° · ${point.elevationM} m`);
        }
        if (plan.options?.points.length === 0) values.push("전경 없음");
      }
      for (const field of fields) {
        if (foreground.includes(field.name) || !keys.includes(field.name)) continue;
        const value = plan[field.name];
        if (field.name === "toleranceYDeg" && value === undefined) {
          values.push(`중심 허용 오차 함께 설정 ±${plan.toleranceDeg}°`);
          continue;
        }
        if (value === undefined && custom.contains(field)) continue;
        const option = field.options && [...field.options].find(item => item.value === value);
        values.push(`${field.labels?.[0]?.firstChild.textContent ?? "첫 시각 순서"} ${option?.text ?? value}`);
      }
      return values.join(" / ") || "구도 또는 판정 기준 변경";
    };
    const mine = changes(draft);
    const replacePoints = mine.includes("options");
    document.querySelector("#latestValues").textContent = latest ? describe(latest, changes(latest)) : "저장된 계획 없음";
    document.querySelector("#draftValues").textContent = describe(draft, mine);
    const info = document.querySelector("#choiceInfo");
    info.textContent = !latest ? "반영하면 이 탭의 계획을 새로 저장합니다."
      : replacePoints ? "반영하면 최신본의 전경 목록을 이 탭의 목록으로 교체하고 내가 수정한 설정을 저장합니다."
      : "반영하면 최신 전경을 유지하고 내가 수정한 항목만 이 탭의 값으로 저장합니다.";
    conflict.hidden = false;
    document.querySelector("#applyChanges").onclick = () => {
      const now = readStored();
      if (!same(now, latest)) {
        showConflict(draft, now);
        return;
      }
      const merged = latest ? { ...latest } : draft;
      for (const name of mine) merged[name] = draft[name];
      if (mine.some(name => ["target", "offsetXDeg", "offsetYDeg"].includes(name))) {
        merged.placement = draft.placement;
        merged.moonCriterion = draft.moonCriterion;
      }
      if (storePlan(withSelectedShape(merged))) location.reload();
      else info.textContent = "저장하지 못했습니다. 이 탭의 입력은 유지됩니다.";
    };
  }

  // 지붕 지도에서 촬영지를 고정하거나 해제할 때도 같은 기준으로 저장한다.
  saveOptions = plan => {
    const latest = readStored();
    if (!same(latest, expected)) {
      showConflict(plan, latest);
      return false;
    }
    conflict.hidden = true;
    const next = withSelectedShape(plan);
    if (!storePlan(next)) return false;
    lastCard(readPlan);
    expected = base = structuredClone(next);
    return true;
  };
  let stored = false;
  if (saved) {
    for (const field of fields) if (Object.hasOwn(saved, field.name)) field.value = saved[field.name];
  }

  const readStars = starEditor(form, saved, update);
  const equipment = setupEquipment(form, saved, update);
  const tolerances = toleranceEditor(form, saved);
  const points = editPoints(form, saved, update, () => fujiData?.pack);
  setupWorkspace();
  // 정상부 선택기와 시간별 촬영지에서 같은 ZIP과 불러오기 상태를 공유
  let fujiData;
  function useFujiData(change, move) {
    if (fujiData) fujiData.connect(change, move);
    else fujiData = setupFujiData(document.querySelector("#fujiData"), change, move);
    return fujiData;
  }
  summitPicker(points, useFujiData);
  const shapeResults = document.querySelector("#shapeResults");
  const editShape = document.querySelector("#editShape");
  editShape.onclick = () => {
    if (!currentPlan || !stored) {
      problem.textContent = "입력과 저장 상태를 확인한 뒤 정렬 지도를 여세요.";
      return;
    }
    location.assign(`fuji.html?point=${points.current.id}`);
  };
  // 후지산 계획은 델프트 지붕 편집기를 받지 않는다.
  const foreground = form.elements.foreground;
  let roofMap;
  // 지붕 지도와 브라우저 스크롤의 복원 순서가 달라도 누른 버튼의 위치를 유지한다.
  function holdPointTool(event) {
    const button = event.target.closest("button");
    if (!button || !event.isPrimary || event.button !== 0) return;
    const top = button.getBoundingClientRect().top;
    const press = new AbortController();
    const options = { signal: press.signal, passive: true };
    const release = () => press.abort();
    for (const name of ["pointerup", "pointercancel", "wheel", "keydown", "blur", "pagehide"]) {
      window.addEventListener(name, release, options);
    }
    function restore() {
      if (press.signal.aborted || !button.getClientRects().length) return;
      const drift = button.getBoundingClientRect().top - top;
      if (Math.abs(drift) > 1) window.scrollBy({ top: drift, behavior: "instant" });
    }
    window.addEventListener("pageshow", restore, options);
    roofMap.then(restore);
  }
  function prepareRoof() {
    if (foreground.disabled || foreground.value !== "building") return;
    if (roofMap) return roofMap;
    const tools = document.querySelector("#pointTools");
    tools.addEventListener("pointerdown", holdPointTool);
    roofMap = import("./roof-map.js").catch(() => {
      document.querySelector("#pointHint").textContent += " 델프트 지도 파일을 읽을 수 없습니다.";
    }).finally(() => tools.removeEventListener("pointerdown", holdPointTool));
    return roofMap;
  }
  form.addEventListener("planchange", prepareRoof);
  foreground.addEventListener("change", async () => {
    const pending = prepareRoof();
    if (!pending) return;
    const from = document.activeElement;
    await pending;
    const panel = document.querySelector("#roofs");
    if (!panel.hidden && document.activeElement === from) panel.scrollIntoView();
  });

  function showReference(option) {
    const shape = option?.shape;
    document.querySelector("#shapeNotice").hidden = !shape;
    document.querySelector("#confirmPoint").hidden = !!shape;
    editShape.disabled = !option?.active;
    editShape.textContent = option?.active ? "정렬 지도에서 선·면 편집" : "체크 후 선·면 편집";
    for (const name of ["foreground", "latitude", "longitude", "elevationM"]) {
      const field = form.elements[name];
      field.labels[0].hidden = !!shape;
      field.disabled = !option || !!shape;
    }
    if (!shape) return;
    const roof = option.foreground === "building";
    const type = shape.type === "area" ? (roof ? "지붕 면" : "정상부") : (roof ? "처마선" : "능선");
    const count = shape.vertices?.length ?? 0;
    const paths = pathsOf(shape);
    const holeCount = paths.filter(path => path.role === "hole").length;
    const partCount = paths.filter(path => path.role === "part").length;
    const excludedCount = shape.excludedEdges?.length ?? 0;
    const needs = shape.needsReselection === true;
    const segment = !needs && shape.rule === "segment" && shape.segment;
    const fixed = needs ? undefined :
      segment ? segment.point : shape.rule === "fixed" && (shape.index === -1 ? shape.pin : shape.vertices?.[shape.index]);
    const describe = ([lat, lon, z]) => `${lat}°, ${lon}° · 해발 ${z} m`;
    const hasPoint = Array.isArray(fixed) && fixed.length === 3 && fixed.every(Number.isFinite);
    const rule = needs ? "기준점 다시 선택 필요" : {
      fixed: `${shape.index === -1 ? "채택점" : `${shape.index + 1}번 꼭짓점`} 고정 · ${hasPoint ? describe(fixed) : "좌표 또는 높이 미확인"}`,
      segment: segment && `실제 선분 ${segment.start + 1}번 → ${segment.end + 1}번 · ${+(segment.ratio * 100).toFixed(5)}% · ${hasPoint ? describe(fixed) : "높이 미확인"}`,
      highest: `보이는 최고점 · 동점이면 ${shape.tie === "right" ? "오른쪽" : "왼쪽"}`,
      position: `보이는 윤곽의 왼쪽에서 ${shape.percent}%`,
      any: "구간 안 어디든",
    }[shape.rule];
    const incomplete = count < (shape.type === "area" ? 3 : 2);
    document.querySelector("#shapeStatus").textContent = `${type} · 꼭짓점 ${count}개` +
      (holeCount || partCount ? ` · 경로 ${paths.length}개(구멍 ${holeCount} · 분리 ${partCount})` : "") +
      (excludedCount ? ` · 제외한 변 ${excludedCount}개` : "") +
      ` · ${rule ?? "기준 미확인"}` +
      (incomplete ? " · 정렬 지도에서 꼭짓점을 더 지정하세요." : "");
    const point = hasPoint ? fixed : [option.latitude, option.longitude, option.elevationM];
    document.querySelector("#pointInfo").textContent =
      `저장한 형상과 선택 규칙을 지우고 ${!needs && hasPoint ? segment ? "고정한 선분 위치" : "고정한 꼭짓점" : "원래 단일 지점"}(${describe(point)})만 사용합니다.`;
    document.querySelector("#usePoint").onclick = () => {
      if (!currentPlan) {
        form.querySelector(":invalid")?.focus();
        return;
      }
      const [latitude, longitude, elevationM] = point;
      for (const [name, value] of Object.entries({ latitude, longitude, elevationM })) {
        const field = form.elements[name];
        if (!Number.isFinite(value) || value < field.min || value > field.max) {
          document.querySelector("#pointInfo").textContent = "단일 지점 입력 범위를 벗어났습니다. 정렬 지도에서 좌표와 높이를 확인하세요.";
          return;
        }
      }
      const single = structuredClone(currentPlan);
      const pointOption = single.options.points.find(p => p.id === option.id);
      delete pointOption.shape;
      delete pointOption.roof;
      Object.assign(single, { latitude, longitude, elevationM });
      Object.assign(pointOption, { latitude, longitude, elevationM, manual: true, source: "저장한 형상" });
      if (saveOptions(single)) location.reload();
      else if (conflict.hidden) document.querySelector("#pointInfo").textContent = "저장하지 못해 기존 전경을 유지했습니다.";
    };
  }

  const degrees = 180 / Math.PI;
  const angle = (distance, focal) => Math.atan(distance / focal) * degrees;

  function update(event) {
    const roofPin = currentPlan ? currentPlan.roofPin : saved?.roofPin;
    points.sync(event);
    showReference(points.current);
    const shape = points.current?.shape;
    shapeResults.replaceChildren();
    const selected = points.state.points.filter(p => p.active);
    document.querySelector("#calculate").textContent = selected.some(p => p.shape)
      ? (selected.length === 1 ? "저장한 전경으로 정렬 지도 열기" : "전경별 계산 방법 보기")
      : "시간별 촬영지 계산";
    if (["date", "timeZone", "startTime"].includes(event?.target?.name)) {
      form.elements.startOccurrence.value = "";
    }
    currentPlan = null;
    problem.textContent = "";
    document.querySelector("#heightHint").textContent = shape
      ? "정렬 지도에서 전경을 편집하고 촬영 시간대와 카메라 지상 높이를 선택하세요."
      : (form.elements.foreground.value === "building"
        ? "지붕 끝의 해발은 대지 해발에 건물 높이를 더한 값입니다."
        : "산에서 기준으로 삼을 한 점의 위도·경도와 해발을 사용하세요.") +
        " 카메라 해발은 촬영지 지면 해발에 삼각대 높이를 더한 값입니다. 탐색 구역 전체에 같은 값을 적용합니다.";
    const zone = form.elements.timeZone;
    try {
      new Intl.DateTimeFormat("ko", { timeZone: zone.value });
      zone.setCustomValidity("");
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      zone.setCustomValidity("Asia/Tokyo처럼 입력하세요.");
    }
    const manual = form.elements.target.value === "custom";
    custom.hidden = custom.disabled = !manual;
    const stars = manual ? readStars() : [];
    const inputs = stars.length ? [...fields, { name: "stars", value: stars }] : fields;
    const plan = Object.fromEntries(inputs.filter(field =>
      field.name === "stars" || !custom.contains(field) || (manual && (field.type !== "number" || field.value !== ""))
    ).map(field => [field.name, field.type === "number" ? field.valueAsNumber : field.value]));
    const planet = planetFor(plan.target);
    if (planet) plan.mode = "center";
    const problemText = targetError(plan);
    document.querySelector("#targetProblem").textContent = problemText;
    document.querySelector("#planetHint").hidden = !planet;
    const pointOnly = !!planet || manual && (problemText !== "" || plan.majorArcmin === undefined);
    form.elements.mode.querySelector('[value="outline"]').disabled = pointOnly;
    if (pointOnly) plan.mode = form.elements.mode.value = "center";
    const errors = problemText ? [problemText] : [];
    for (const field of fields) {
      const id = `${field.name}-error`;
      const message = document.getElementById(id);
      if (!field.willValidate || field.validity.valid) {
        if (message) {
          message.remove();
          field.removeAttribute("aria-invalid");
          const hint = field.getAttribute("aria-describedby").split(" ").filter(ref => ref !== id);
          if (hint.length) field.setAttribute("aria-describedby", hint.join(" "));
          else field.removeAttribute("aria-describedby");
        }
        continue;
      }
      let reason = "값을 입력하세요.";
      if (field.validity.customError) reason = field.validationMessage;
      if (field.validity.rangeUnderflow || field.validity.rangeOverflow) {
        reason = field.max ? `${field.min} 이상 ${field.max} 이하로 입력하세요.`
          : `화각을 계산하려면 ${field.min} mm 이상으로 입력하세요.`;
      }
      if (field.validity.badInput) reason = "숫자를 입력하세요.";
      const error = message ?? document.createElement("span");
      if (!message) {
        error.id = id;
        error.className = "fieldError";
        error.setAttribute("aria-hidden", "true");
        field.after(error);
        field.setAttribute("aria-invalid", "true");
        field.setAttribute("aria-describedby", [field.getAttribute("aria-describedby"), id].filter(Boolean).join(" "));
      }
      error.textContent = `오류: ${reason}`;
      errors.push(`${field.labels[0].firstChild.textContent}: ${reason}`);
    }
    const lensValues = equipment();
    if (lensValues) Object.assign(plan, lensValues);
    else if (!errors.length) errors.push("기록 영역의 가로·세로를 0.001 mm 이상, 센서 크기 이내로 입력하세요.");
    frame.hidden = errors.length > 0;
    arrangement.hidden = document.querySelector("#frameKey").hidden = frame.hidden;
    hint.hidden = frame.hidden;
    position.textContent = arrangement.textContent = "";
    result.classList.toggle("error", frame.hidden);
    if (frame.hidden) {
      conflict.hidden = true;
      if (points.state.points.length > 1) {
        errors.push("입력 중인 값은 저장하지 않았습니다. 마지막으로 저장한 전경 목록은 유지됩니다.");
      } else if (!shape && event?.detail?.roof === null && same(readStored(), expected)) {
        stored = false;
        try {
          localStorage.removeItem(key);
          expected = null;
        } catch { /* 저장소 접근 제한 */ }
      } else if (stored) {
        errors.push("입력 중인 값은 저장하지 않았습니다. 새로고침하면 마지막으로 저장한 계획을 불러옵니다.");
      }
      angles.textContent = "";
      result.textContent = errors.join(" ");
      form.dispatchEvent(new Event("planchange"));
      return;
    }

    Object.assign(plan, tolerances());
    if (saved) {
      plan.moonCriterion = saved.moonCriterion;
      plan.contactToleranceDeg = saved.contactToleranceDeg;
      if (saved.placement && plan.target === "moon") {
        if (plan.offsetXDeg === saved.offsetXDeg && plan.offsetYDeg === saved.offsetYDeg) {
          plan.placement = saved.placement;
        } else {
          plan.moonCriterion = "center";
        }
      }
    }
    if (plan.offsetXDeg !== 0) locked = false;
    if (locked) plan.verticalLock = true;
    plan.options = points.state;
    if (roofPin && Array.isArray(roofPin.ll) && roofPin.ll.length === 2 &&
        roofPin.ll.every(Number.isFinite) && Number.isFinite(roofPin.cameraM)) plan.roofPin = roofPin;
    const stale = points.state.points.find(p => (p.active || p === points.current) && !verifiedRoof(p));
    if (stale) {
      frame.hidden = arrangement.hidden = hint.hidden = document.querySelector("#frameKey").hidden = true;
      stored = false;
      conflict.hidden = true;
      result.textContent = `전경 ${stale.number}번 · 원자료 또는 부위가 달라졌습니다. 지붕점을 다시 확인하고 확정하세요.`;
      result.classList.add("error");
      form.dispatchEvent(new Event("planchange"));
      return;
    }
    currentPlan = plan;
    stored = !preview && saveOptions(plan);
    const { sensorWidthMm: width, sensorHeightMm: height, focalLengthMm: focal,
      offsetXDeg: x, offsetYDeg: y } = plan;
    const halfX = angle(width / 2, focal);
    const halfY = angle(height / 2, focal);
    overlap.setAttribute("aria-pressed", x === 0 && y === 0);
    vertical.setAttribute("aria-pressed",locked);
    angles.textContent = `가로 ${(2 * halfX).toFixed(2)}° · 세로 ${(2 * halfY).toFixed(2)}°`;
    frame.style.aspectRatio = `${width} / ${height}`;
    document.querySelector("#sketchFigure").style.width = `min(100%, calc(min(52svh, max(224px, 100svh - 510px)) * ${width / height}))`;

    for (const button of form.querySelectorAll("[data-roll]")) {
      button.setAttribute("aria-pressed", Number(button.dataset.roll) === plan.rollDeg);
    }
    document.querySelector("#level").style.transform = `rotate(${-plan.rollDeg}deg)`;
    frame.style.setProperty("--frame-x", `${plan.frameX}%`);
    frame.style.setProperty("--frame-y", `${plan.frameY}%`);
    const lens = framing(plan);
    const point = lens.project(x, y);
    const inside = point && Math.abs(point[0]) <= width / 2 && Math.abs(point[1]) <= height / 2;
    drawTolerance(box, searchPlan(), { x, y });
    document.querySelector("#touchMoon").hidden = plan.target !== "moon";

    const name = targetLabel(plan);
    position.textContent = `${name} 중심 간격 · 좌우 ${x}° / 상하 ${y}°` +
      (plan.target === "moon" ? " · 달 지름은 약 0.5°로 표시합니다." :
        plan.target === "M31" ? " · 타원은 190′ × 60′ 크기 예시이며 방향은 촬영 시각에 따라 달라집니다." : "");
    result.textContent = inside ? `${name} 중심이 화면 안에 있습니다.`
      : `${name} 중심이 화면 밖입니다. 전경 배치나 초점거리를 조절하세요.`;
    if (plan.stars) {
      result.textContent += " 미리보기는 기준별만 표시합니다. 계산하면 정렬 지도에서 같은 시각의 별을 함께 검사합니다.";
    } else if (shape && inside) {
      result.textContent += " 실제 전경과 천체의 정렬은 정렬 지도에서 확인하세요.";
    } else if (plan.mode === "outline" && inside) {
      result.textContent += plan.foreground === "building"
        ? " 네 건물 예제는 중심 정렬만 지원합니다. 전체 윤곽은 델프트 지형·건물 검사에서 확인하세요."
        : " 전체 윤곽의 실제 포함 여부는 후지산 정렬 지도에서 확인하세요.";
    }
    if (preview && example) result.textContent += " 조건을 바꾸거나 계산하면 이 계획을 저장합니다.";
    else if (preview) result.textContent += " 조건을 변경하거나 계산하면 이전 계획을 대체합니다.";
    else if (!stored && conflict.hidden) result.textContent += " 브라우저 저장소에 접근할 수 없어 변경 사항을 저장하지 못했습니다.";
    form.dispatchEvent(new Event("planchange"));
  }

  const place = document.querySelector("#placeFront");
  const hint = document.querySelector("#frameHint");
  // 일직선은 편집 중 좌우를 고정하고 후지산 검색의 가로 오차만 좁힌다.
  function searchPlan() {
    if (!locked || !currentPlan) return currentPlan;
    return { ...currentPlan, toleranceXDeg:Math.min(.001,currentPlan.toleranceXDeg ?? currentPlan.toleranceDeg),
      moonCriterion:"center", placement:undefined };
  }
  const camera = setupCamera(form,points,searchPlan);
  place.onclick = () => {
    if (frame.classList.contains("comparing")) document.querySelector("#showGoal").click();
    const placing = frame.classList.toggle("placing");
    place.setAttribute("aria-pressed", placing);
    camera.describe();
  };
  document.querySelector("#resetFront").onclick = () => {
    form.elements.frameX.value = form.elements.frameY.value = 50;
    if (frame.classList.contains("placing")) place.click();
    update();
  };
  let drag;
  function move(event) {
    if (!currentPlan || event.pointerId !== drag?.id) return;
    const {rect} = drag;
    const horizontal = (event.clientX - rect.left) / rect.width - 0.5;
    const vertical = 0.5 - (event.clientY - rect.top) / rect.height;
    if (frame.classList.contains("placing")) {
      const percent = v => Math.max(0, Math.min(100, 50 + 100 * v)).toFixed(4);
      form.elements.frameX.value = percent(horizontal);
      form.elements.frameY.value = percent(-vertical);
    } else {
      const offsets = framing(currentPlan).offsets(horizontal * currentPlan.sensorWidthMm,
        -vertical * currentPlan.sensorHeightMm);
      if (!offsets) return;
      form.elements.offsetXDeg.value = locked ? "0" : offsets[0].toFixed(5);
      form.elements.offsetYDeg.value = offsets[1].toFixed(5);
    }
    update();
    // 첫 입력으로 위쪽 촬영지 목록이 접혀도 손끝과 사진 위치 유지
    const drift = frame.getBoundingClientRect().top - rect.top;
    if (Math.abs(drift) > 1) window.scrollBy({top:drift, behavior:"instant"});
  }

  frame.addEventListener("pointerdown", event => {
    if (!currentPlan || event.button !== 0 || drag || frame.classList.contains("comparing")) return;
    frame.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId, rect:frame.getBoundingClientRect()};
    move(event);
  });
  frame.addEventListener("pointermove", move);
  frame.addEventListener("lostpointercapture", event => {
    if (event.pointerId === drag?.id) drag = null;
  });
  function center(y, x = 0, lock = false) {
    locked = lock;
    form.elements.offsetXDeg.value = x;
    form.elements.offsetYDeg.value = y;
    update();
  }
  overlap.onclick = () => center(0);
  document.querySelector("#touchMoon").onclick = () => center(.28);
  document.querySelector("#toRight").onclick = () => center(1.5, 1.5);
  for (const button of form.querySelectorAll("[data-roll]")) {
    button.onclick = () => {
      form.elements.rollDeg.value = button.dataset.roll;
      update();
    };
  }
  document.querySelector("#fitBody").onclick = () => {
    if (!currentPlan) return;
    const { offsets, recenter } = fitBody(currentPlan);
    if (!offsets) return;
    if (recenter) form.elements.frameX.value = form.elements.frameY.value = 50;
    center(offsets[1], offsets[0], locked);
  };
  vertical.onclick = () => {
    if (locked) {
      locked = false;
      update();
      return;
    }
    const y = currentPlan?.offsetYDeg;
    const gap = y > 0 ? y : 2;
    const fit = currentPlan && fitBody(currentPlan,0,gap);
    center(fit?.outside && !fit.recenter && fit.offsets ? fit.offsets[1] : gap,0,true);
  };
  form.addEventListener("submit", event => {
    event.preventDefault();
    update();
    if (!conflict.hidden) return;
    if (!currentPlan) {
      fields.find(field => !field.validity.valid)?.focus();
      return;
    }
    const selected = points.state.points.filter(p => p.active);
    if (currentPlan.stars || selected.some(p => p.shape)) {
      if (!stored) {
        problem.textContent = "변경 사항을 저장하지 못해 정렬 지도를 열 수 없습니다.";
        return;
      }
      if (selected.length === 1) {
        location.assign(`fuji.html?point=${selected[0].id}`);
        return;
      }
      problem.textContent = currentPlan.stars ? "별을 함께 검사할 전경을 선택하세요." : "시간별 촬영지 계산은 단일 지점만 지원합니다. 선·면은 전경별 정렬 지도에서 계산하세요.";
      for (const point of selected) {
        const link = document.createElement("a");
        link.href = `fuji.html?point=${point.id}`;
        link.textContent = `${pointLabel(point)} 정렬 지도`;
        shapeResults.append(link);
      }
      if (!currentPlan.stars && selected.some(p => !p.shape)) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "단일 지점만 시간별 계산";
        button.onclick = () => calculate(selected.filter(p => !p.shape));
        shapeResults.append(button);
      }
      return;
    }
    calculate(selected);
  });
  function calculate(selected, view) {
    try {
      showForecast({ ...currentPlan, options: { ...points.state, points: selected } }, useFujiData, evidence, view, expected);
    } catch (error) {
      problem.textContent = error.message || "지도와 계산 설정을 확인하세요.";
    }
  }
  form.addEventListener("input", event => {
    if (!event.target.closest("#options,#quickPack,.pointOptions,#mockSide,.zoomControl,#accessControls")) update(event);
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted && currentPlan && stored && !same(readStored(), expected)) location.reload();
  });
  update();
  form.inert = false;
  if (importError) problem.textContent = importError;
  preview = false;
  try {
    setupDesk({
      points, transfer, useFujiData, evidence, current: searchPlan, draw: camera.show,
      open(shot) {
        const point = points.current;
        const plan = { ...searchPlan(), ...point, options: { ...points.state, points:[point] },
          startTime: shot.label.slice(0,5), startOccurrence: shot.label.includes("두 번째") ? "2" : "",
          cameraM:shot.site.eye };
        const view = { fieldShot:true, minute:shot.best, point:point.id, pin:shot.ll, center:shot.ll,
          zoom:14, follow:false };
        try {
          showForecast(plan, useFujiData, evidence, view, expected);
        } catch (error) {
          document.querySelector("#fieldFeedback").textContent = error.message;
        }
      },
    });
  } catch (error) {
    document.querySelector("#fieldFeedback").textContent = error.message || "지도 파일을 확인하세요.";
    document.querySelector("#fieldActions").hidden = true;
  }
  const view = history.state?.forecast;
  if (view) {
    const navigation = performance.getEntriesByType("navigation")[0];
    if (navigation?.type === "back_forward" && currentPlan && same(view.plan, previous)) {
      calculate(points.state.points.filter(p => p.active && !p.shape), view);
    } else {
      history.replaceState({...history.state, forecast: null}, "");
    }
  }
  planFiles(form, key, readStored, saveOptions, () => stored && currentPlan, library);
  function openExample(target, shot) {
    try {
      showForecast(shot?.plan ?? fujiExample(target), useFujiData, evidence, undefined, undefined, true, shot?.center);
    } catch (error) {
      problem.textContent = error.message || "후지산 예시를 열 수 없습니다.";
    }
  }
  document.querySelector("#openFujiExample").onclick = () => openExample("M31");
  document.querySelector("#openMoonExample").onclick = () => openExample("moon");
  // 입력 처리와 첫 저장이 모두 준비된 뒤 전경으로 돌아간다.
  if (!view && !example && location.hash === "#optionsTitle") document.querySelector("#optionsTitle").focus();
  if (!view && !example && ["settingsBlock","options","frameBlock"].includes(transferredSection)) requestAnimationFrame(() => jumpTo(transferredSection));
  if (!view && example) openExample(query.get("example") === "fuji-m31" ? "M31" : "moon", transfer);
}
