import { localMinutes, minuteIndex } from "./alignment.mjs";
import { segmentPoint } from "./foreground.js";
import { verifiedRoof } from "./roof-pick.js";
import { validateShape, pathsOf, edgeFor, eligibleVertex, containsEligible } from "./regions.js";
import { pointLabel } from "./points.js";

const units = { coordinates: "WGS84 deg", elevation: "m", radius: "km", lens: "mm", angle: "deg" };
const targetFields = {
  targetName: "천체 이름", frameEpoch: "기준·분점", raUnit: "적경 단위", ra: "적경", dec: "적위(°)",
  majorArcmin: "장축(′)", minorArcmin: "단축(′)", paDeg: "위치각(°)",
};
const labels = {
  ...targetFields,
  target: "천체", date: "날짜", startTime: "첫 시각", startOccurrence: "반복 시각",
  timeZone: "시간대", cameraM: "카메라 해발(m)", radiusKm: "반경(km)",
  sensorWidthMm: "센서 가로(mm)", sensorHeightMm: "센서 세로(mm)", focalLengthMm: "초점거리(mm)",
  rollDeg: "카메라 기울기(°)",
  frameX: "전경 가로(%)", frameY: "전경 세로(%)",
  verticalLock: "일직선 고정", offsetXDeg: "좌우(°)", offsetYDeg: "상하(°)", toleranceDeg: "허용 오차(°)", mode: "포함 조건",
  toleranceXDeg: "좌우 허용 오차(°)", toleranceYDeg: "상하 허용 오차(°)",
  moonCriterion: "달 판정", contactToleranceDeg: "접촉 오차(°)",
};
const pick = (value, keys) => Object.fromEntries(keys.map(key => [key, value[key]]));
const range = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const height = z => z === null || range(z, -500, 10000);
const vertex = v => Array.isArray(v) && v.length === 3 &&
  range(v[0], -90, 90) && range(v[1], -180, 180) && height(v[2]);

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

export function copyShape(input) {
  const shape = pick(input, ["type", "source", "vertices", "rule", "index", "tie", "percent", "errorM", "needsReselection"]);
  const { type, source, vertices, rule, index } = shape;
  check(["line", "area"].includes(type) && ["manual", "dem", "3dbag"].includes(source) &&
    Array.isArray(vertices) && vertices.length <= 24 && vertices.every(vertex), "전경 경계 좌표를 확인하세요.");
  if (shape.needsReselection !== undefined && typeof shape.needsReselection !== "boolean")
    throw new Error("기준점 다시 선택 표시가 잘못되었습니다.");
  if (!shape.needsReselection) delete shape.needsReselection;
  if (input.paths !== undefined) {
    check(Array.isArray(input.paths), "전경 경로 목록을 확인하세요.");
    shape.paths = input.paths.map(path => {
      check(path && Number.isInteger(path.start) && ["outer", "hole", "part"].includes(path.role),
        "전경 경로 역할을 확인하세요.");
      return { start: path.start, role: path.role };
    });
  }
  if (input.excludedEdges !== undefined) {
    check(Array.isArray(input.excludedEdges) && input.excludedEdges.every(Number.isInteger),
      "제외한 변 목록을 확인하세요.");
    shape.excludedEdges = [...input.excludedEdges];
  }
  const error = validateShape(shape);
  check(!error, error);
  check(["fixed", "segment", "highest", "position", "any"].includes(rule) &&
    ["left", "right"].includes(shape.tie) && range(shape.percent, 0, 100) &&
    Number.isFinite(shape.errorM) && shape.errorM >= 0, "윤곽 선택 규칙이나 높이 오차가 잘못되었습니다.");
  if (index === -1 && vertex(input.pin)) shape.pin = input.pin;
  if (shape.needsReselection) {
    check(rule === "fixed" && index === -1 && input.pin === undefined && input.segment === undefined,
      "다시 선택이 필요한 형상은 고정점을 비워 둡니다.");
  } else if (rule === "fixed" && index === -1) {
    check(vertex(shape.pin) && containsEligible(shape, shape.pin), "고정한 채택점이 제외 영역에 있습니다.");
  } else if (rule === "fixed") {
    check(Number.isInteger(index) && vertices[index] && eligibleVertex(shape, index) &&
      containsEligible(shape, vertices[index]), "고정 꼭짓점이 제외 영역에 있습니다.");
  } else check(Number.isInteger(index) && index >= -1 && index < vertices.length, "고정 꼭짓점 참조가 잘못되었습니다.");
  if (rule === "segment") {
    const { start, end, ratio, point } = input.segment ?? {};
    const edge = edgeFor(shape, start, end);
    check(Number.isInteger(start) && Number.isInteger(end) && vertices[start] && vertices[end] &&
      edge && !edge.excluded && range(ratio, 0, 1) &&
      input.segment.source === source && vertex(point) && containsEligible(shape, point),
      "선분 참조가 잘못되었거나 제외한 변입니다.");
    shape.segment = segmentPoint(shape, start, end, ratio, () => point[2]);
    check(shape.segment.point.every((v, i) => v === point[i] ||
      (Number.isFinite(v) && Number.isFinite(point[i]) && Math.abs(v - point[i]) < 1e-9)),
    "선분과 고정 위치가 일치하지 않습니다.");
  }
  // 원본 측정 기록과 메모 대신 계산에 쓰는 높이만 전달한다. DEM을 다시 읽어도 보정값은 유지한다.
  if (input.vertexData !== undefined) {
    check(Array.isArray(input.vertexData) && input.vertexData.length === vertices.length,
      "꼭짓점별 높이 자료가 맞지 않습니다.");
    shape.vertexData = input.vertexData.map((data, i) => {
      check(height(data.originalM) && ["manual", "dem", "3dbag"].includes(data.source),
        "원래 높이 또는 출처를 확인하세요.");
      const row = { id: i + 1, source: data.source, originalM: data.originalM };
      if (data.correction) {
        check(data.correction.elevationM === vertices[i][2], "보정 높이가 일치하지 않습니다.");
        row.correction = { kind: "estimate", elevationM: vertices[i][2] };
      }
      return row;
    });
  }
  return shape;
}

function copyPoint(input) {
  const point = pick(input, ["id", "number", "name", "active", "manual", "source",
    "foreground", "latitude", "longitude", "elevationM"]);
  check(typeof point.name === "string" && point.name.length <= 32 && typeof point.source === "string" &&
    point.source.length <= 80, "전경 이름이나 출처를 확인하세요.");
  if (input.direction != null) point.direction = pick(input.direction, ["az", "width"]);
  if (input.shape !== undefined) point.shape = copyShape(input.shape);
  if (input.roof !== undefined) {
    point.roof = pick(input.roof, ["id", "kind", "point", "source", "datum"]);
    check(verifiedRoof(point), "지붕 자료의 판본 또는 부위가 맞지 않아 복원할 수 없습니다.");
  }
  return point;
}

function transferPlan(input, form, validate) {
  const plan = pick(input, Object.keys(labels));
  if (input.stars !== undefined) {
    check(plan.target === "custom" && Array.isArray(input.stars) && input.stars.length <= 12 &&
      input.stars.every(s => s && typeof s === "object"), "별 목록을 확인하세요.");
    if (input.stars.length) plan.stars = input.stars.map(s => pick(s, ["role", "targetName", "frameEpoch", "raUnit", "ra", "dec"]));
  }
  check(plan.verticalLock === undefined || (plan.verticalLock === true && plan.offsetXDeg === 0),
    "일직선 고정은 좌우 간격이 0°일 때만 사용할 수 있습니다.");
  if (plan.rollDeg === undefined) plan.rollDeg = 0;
  if (plan.frameX === undefined) plan.frameX = 50;
  if (plan.frameY === undefined) plan.frameY = 50;
  for (const [key, label] of Object.entries(labels)) {
    if (key === "toleranceXDeg" || key === "toleranceYDeg") {
      check(plan[key] === undefined || range(plan[key], 0, 90), `${label} 범위를 확인하세요.`);
      continue;
    }
    if (Object.hasOwn(targetFields, key) && plan.target !== "custom") {
      delete plan[key];
      continue;
    }
    const field = form.elements[key]?.cloneNode(true);
    if (!field) continue;
    const value = plan[key];
    if (value === undefined && !field.required && field.type === "number") continue;
    field.value = value;
    check(field.validity.valid && (field.type === "number" ? field.valueAsNumber : field.value) === value,
      `${label} 형식 또는 범위를 확인하세요.`);
  }
  check(["", "2"].includes(plan.startOccurrence), "반복 시각을 확인하세요.");
  try {
    minuteIndex(localMinutes(plan.date, plan.timeZone), plan);
  } catch {
    throw new Error("날짜·현지 시각 또는 시간대가 잘못되었습니다.");
  }
  check((plan.moonCriterion === undefined || ["center", "lower", "disk", "contour"].includes(plan.moonCriterion)) &&
    (plan.contactToleranceDeg === undefined || range(plan.contactToleranceDeg, 0, 0.2)), "달 판정 조건을 확인하세요.");
  if (input.placement !== undefined) {
    const placement = pick(input.placement, ["x", "y", "gap", "unit", "segment"]);
    check(plan.target === "moon" && (placement.segment == null ||
      (Array.isArray(placement.segment) && placement.segment.every(vertex))), "달 배치 기준을 확인하세요.");
    plan.placement = placement;
  }
  const options = pick(input.options, ["mode", "editing", "nextId", "points"]);
  check(Array.isArray(options.points) && options.points.length > 0 && options.points.length <= 4,
    "전경은 1~4개여야 합니다.");
  options.points = options.points.map(copyPoint);
  plan.options = options;
  const current = options.points.find(p => p.id === options.editing);
  check(current, "편집할 전경 번호를 찾을 수 없습니다.");
  const position = ["foreground", "latitude", "longitude", "elevationM"];
  check(position.every(key => current[key] === input[key]), "편집 중인 전경과 기준 좌표가 일치하지 않습니다.");
  Object.assign(plan, pick(current, position));
  check(validate(plan), "전경 번호·선택·좌표·높이·촬영 방향 또는 달 배치가 잘못되었습니다.");
  return plan;
}

function changes(before, after) {
  const rows = [];
  function compare(label, a, b) {
    if (a !== b) rows.push(`${label}: ${a ?? "없음"} → ${b ?? "없음"}`);
  }
  for (const [key, label] of Object.entries(labels)) {
    const text = value => key === "verticalLock" ? (value ? "켬" : "끔") :
      key === "startOccurrence" ? (value === "2" ? "두 번째" : "첫 번째") : value;
    compare(label, text(before[key]), text(after[key]));
  }
  const coordinate = v => v && `${v[0]}°, ${v[1]}° · ${v[2] === null ? "높이 미상" : `${v[2]} m`}`;
  const stars = plan => plan.stars?.map(s => `${s.targetName} (${s.role === "required" ? "필수" : "참고"}) J2000 ${s.ra} ${s.raUnit} / ${s.dec}°`).join(", ");
  compare("함께 담을 별", stars(before), stars(after));
  function vertices(label, a = [], b = []) {
    for (let i = 0; i < Math.max(a.length, b.length); i++)
      compare(`${label} ${i + 1}번`, coordinate(a[i]), coordinate(b[i]));
  }
  for (const [key, label] of [["x", "좌우"], ["y", "상하"], ["gap", "간격"]]) {
    const value = p => p && `${p[key]}${p.unit === "deg" ? "°" : " 달 지름"}`;
    compare(`달 배치 ${label}`, value(before.placement), value(after.placement));
  }
  vertices("달 기준선", before.placement?.segment ?? [], after.placement?.segment ?? []);
  const describe = ({ mode, points }) =>
    `${mode === "each" ? "각각" : "한 곳"} · ${points.filter(p => p.active).map(pointLabel).join(", ") || "선택 없음"}`;
  compare("계산", describe(before.options), describe(after.options));
  compare("편집 중인 전경 ID", before.options.editing, after.options.editing);
  const pointText = p => p && `${pointLabel(p)} (ID ${p.id}) · ${p.foreground === "building" ? "건물" : "산"} · ` +
    `${p.latitude}°, ${p.longitude}° · ${p.elevationM} m · ${p.source} · ${p.manual ? "확정" : "미확정"}`;
  for (let i = 0; i < 4; i++) {
    const a = before.options.points[i], b = after.options.points[i];
    compare(`전경 ${i + 1}`, pointText(a), pointText(b));
    const bearing = p => p?.direction && `${p.direction.az}° ±${p.direction.width}°`;
    compare(`촬영 방향 ${i + 1}`, bearing(a), bearing(b));
    const edge = `경계 ${i + 1}`;
    const shapeText = s => s && `${s.type === "area" ? "면" : "선"} · ${s.source} ±${s.errorM} m · 경로 ${pathsOf(s).length}개` +
      (s.excludedEdges?.length ? ` · 제외한 변 ${s.excludedEdges.length}개` : "");
    compare(edge, shapeText(a?.shape), shapeText(b?.shape));
    const pathsText = s => s?.paths
      ? s.paths.map(path => `${path.role}@${path.start + 1}`).join(", ") : "기본 바깥 경계";
    compare(`${edge} 경로 구성`, pathsText(a?.shape), pathsText(b?.shape));
    const excludedText = s => s?.excludedEdges?.length
      ? s.excludedEdges.map(index => `${index + 1}번 변`).join(", ") : "없음";
    compare(`${edge} 제외한 변`, excludedText(a?.shape), excludedText(b?.shape));
    compare(`${edge} 기준 다시 선택`, a?.shape?.needsReselection ? "필요" : undefined,
      b?.shape?.needsReselection ? "필요" : undefined);
    const reference = s => {
      if (!s) return;
      if (s.needsReselection) return "다시 선택 필요";
      if (s.rule === "segment") {
        const { start, end, ratio, point } = s.segment;
        return `${start + 1}번에서 ${end + 1}번까지 ${ratio * 100}% · ${coordinate(point)}`;
      }
      if (s.rule === "fixed") return `고정 ${coordinate(s.pin) ?? `${s.index + 1}번`}`;
      const rule = { highest: "최고점", position: "지정 위치", any: "구간 안 어디든" };
      return `${rule[s.rule]} · ${s.percent}% · ${s.tie === "left" ? "왼쪽" : "오른쪽"}`;
    };
    compare(`${edge} 기준`, reference(a?.shape), reference(b?.shape));
    vertices(`${edge} 꼭짓점`, a?.shape?.vertices, b?.shape?.vertices);
  }
  return rows;
}

export function planFiles(form, key, validate, save, current, library) {
  const el = id => document.getElementById(id);
  const file = el("planFile"), preview = el("filePreview"), status = el("fileStatus");
  const list = el("savedPlans");
  function showTarget() {
    el("replaceTarget").textContent = list.selectedOptions[0]?.textContent ?? "";
  }
  list.addEventListener("change", showTarget);
  el("library").addEventListener("click", showTarget);
  showTarget();
  let revision = 0;
  function reset(message, error = false) {
    revision++;
    preview.hidden = true;
    el("applyPlan").onclick = null;
    status.classList.toggle("error", error);
    status.textContent = message;
  }
  function show(next, name) {
    const before = current();
    check(before, "현재 입력과 저장 상태를 먼저 확인하세요.");
    const snapshot = localStorage.getItem(key);
    const original = JSON.parse(snapshot);
    check(JSON.stringify(original.options) === JSON.stringify(before.options) &&
      JSON.stringify(original.stars) === JSON.stringify(before.stars) && Object.keys(labels).every(k => original[k] === before[k]), "저장본이 바뀌었습니다. 새로고침 후 다시 선택하세요.");
    const saved = localStorage.getItem(library.key);
    const items = library.load();
    check(items, "기기에 저장한 계획 목록을 읽을 수 없습니다.");
    const names = new Set(items.map(item => item.name));
    function unique(title) {
      let value = title;
      for (let i = 1; names.has(value); i++) value = `${title.slice(0, 48)} 사본 ${i}`;
      names.add(value);
      return value;
    }
    const copy = unique(name);
    const conflict = copy !== name || next.options.points.some(p =>
      before.options.points.some(old => old.id === p.id || (p.name && p.name === old.name)));
    // 편집기를 다시 열면 필드 순서와 단일 선택용 shape 사본이 달라질 수 있다.
    const content = ({ shape, ...plan }) => JSON.stringify(plan, (_, value) =>
      value && typeof value === "object" && !Array.isArray(value) ? pick(value, Object.keys(value).sort()) : value);
    const previous = content(original);
    if (!items.some(item => content(item.plan) === previous)) {
      items.push({ name: unique(`가져오기 전 ${before.date} ${before.startTime}`), plan: original });
    }
    items.push({ name: copy, plan: next });
    status.textContent = (conflict ? "같은 이름이나 식별자가 있습니다. " : "") +
      `현재 계획을 기기에 보관하고 새 사본 ‘${copy}’을 엽니다.`;
    const rows = changes(before, next);
    el("fileChanges").replaceChildren(...(rows.length ? rows : ["촬영 조건과 전경이 같습니다."]).map(text => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }));
    el("fileNotice").textContent =
      "개인 메모·측정 이력·고정 촬영지·지도 타일은 복원되지 않습니다. 보정한 높이는 추정값으로 옮깁니다.";
    preview.hidden = false;
    preview.querySelector("h2").focus({ preventScroll: true });
    status.scrollIntoView({ block: "nearest" });
    el("applyPlan").onclick = () => {
      try {
        check(localStorage.getItem(key) === snapshot && localStorage.getItem(library.key) === saved,
          "저장본이 바뀌었습니다. 파일을 다시 선택하세요.");
        localStorage.setItem(library.key, JSON.stringify(items));
        if (!save(next)) {
          if (saved === null) localStorage.removeItem(library.key);
          else localStorage.setItem(library.key, saved);
          throw new Error("사본을 저장하지 못했습니다. 기존 계획을 유지합니다.");
        }
        location.reload();
      } catch (error) {
        reset(error instanceof DOMException ? "저장 공간을 확인하세요. 기존 계획을 유지합니다." : error.message, true);
        el("choosePlan").focus();
      }
    };
  }
  el("exportPlan").onclick = () => {
    reset("");
    try {
      check(current(), "입력값과 저장 상태를 확인하세요.");
      const plan = transferPlan(current(), form, validate);
      const name = `촬영 계획 ${plan.date} ${plan.startTime}`;
      const json = JSON.stringify({ format: "astro-alignment-map", version: 1, name, units, plan }, null, 2);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      link.download = `plan-${plan.date}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      status.textContent = "계획 파일을 만들었습니다. 개인 메모와 고정 촬영지는 제외했습니다.";
    } catch (error) {
      reset(error.message, true);
    }
  };
  el("choosePlan").onclick = () => {
    reset("");
    file.click();
  };
  file.onchange = async () => {
    const selected = file.files[0];
    file.value = "";
    reset("");
    if (!selected) return;
    const request = revision;
    try {
      check(selected.size <= 1024 * 1024, "1 MB 이하의 계획 파일을 선택하세요.");
      const text = await selected.text();
      if (request !== revision) return;
      const data = JSON.parse(text);
      check(data?.format === "astro-alignment-map", "촬영 계획 파일 형식이 아닙니다.");
      check(data.version === 1, "지원하지 않는 파일 버전입니다. 버전 1을 선택하세요.");
      check(Object.keys(units).every(k => units[k] === data.units?.[k]), "파일의 단위가 맞지 않습니다.");
      check(typeof data.name === "string" && data.name.trim() && data.name.length <= 60, "계획 이름을 확인하세요.");
      show(transferPlan(data.plan, form, validate), data.name.trim());
    } catch (error) {
      if (request === revision) reset(error instanceof SyntaxError || error instanceof TypeError
        ? "JSON 파일이 손상되었거나 필수 항목이 없습니다." : error.message, true);
    }
  };
  el("cancelPlan").onclick = () => {
    reset("취소했습니다. 현재 계획을 유지합니다.");
    el("choosePlan").focus();
  };
  el("planFiles").addEventListener("keydown", event => {
    if (event.key === "Escape" && !preview.hidden) el("cancelPlan").click();
  });
  form.addEventListener("planchange", () => reset(""));
}
