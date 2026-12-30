import { targets } from "./studio-plan.js";
import { placePicker } from "./place.js";

const el = id => document.getElementById(id);
const numbers = "①②③④";
const keys = ["foreground", "latitude", "longitude", "elevationM"];

export function pointLabel(point) {
  return `${numbers[point.number - 1]} ${point.name || "전경"}`;
}

function updateName(point, next) {
  if (next.shape || !point || point.foreground !== "mountain" && next.foreground !== "mountain") return;
  const known = p => targets.find(t => t.latitude === p.latitude && t.longitude === p.longitude);
  if (point.name && point.name !== known(point)?.name &&
      !["후지산 남동 능선","후지산 선택점","후지산 검봉"].includes(point.name)) return;
  if (next.foreground !== "mountain") point.name = "";
  else if (next.source?.startsWith("후지산 DEM")) point.name = known(next)?.name ?? "후지산 선택점";
  else if (point.latitude !== next.latitude || point.longitude !== next.longitude) point.name = "";
}

export function editPoints(form, saved, update, getPack) {
  const fields = form.elements;
  const values = () => Object.fromEntries(keys.map(key =>
    [key, key === "foreground" ? fields[key].value : fields[key].valueAsNumber]));
  let state = saved?.options ?? {
    mode: "single", editing: 1, nextId: 2,
    points: [{ id: 1, number: 1, name: "", ...values(), active: true,
      manual: false, source: saved ? "기존 계획" : "후지산 예시", shape: saved?.shape, direction: saved?.direction }],
  };
  const current = () => state.points.find(point => point.id === state.editing);
  function validPoint() {
    return !current() || keys.every(key => fields[key].reportValidity());
  }
  let previous, editingField;

  function remember(field) {
    if (!field || field !== editingField) previous = structuredClone(state);
    editingField = field;
    el("undoPoint").disabled = false;
  }
  function render() {
    const { points, mode } = state;
    const point = current();
    el("searchMode").value = mode;
    const exhausted = state.nextId === Number.MAX_SAFE_INTEGER;
    el("addPoint").disabled = points.length === 4 || exhausted;
    el("openSummit").disabled = !point;
    el("pointTools").hidden = !point;
    if (point) {
      el("editing").textContent = numbers[point.number - 1];
      el("pointName").value = point.name;
      el("earlier").disabled = point === points[0];
      el("later").disabled = point === points.at(-1);
      el("confirmPoint").disabled = point.manual;
      el("findPlace").hidden = !!point.shape;
    }
    const active = points.filter(p => p.active);
    el("selection").textContent = active.length
      ? `계산할 전경: ${active.map(pointLabel).join(" · ")}`
      : "계산할 전경을 하나 이상 체크하세요.";
    if (exhausted) el("selection").textContent += " 전경 ID 한도에 도달해 새 전경을 추가할 수 없습니다.";
    el("pointList").replaceChildren(...points.map(p => {
      const row = document.createElement("div");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = p.active;
      check.setAttribute("aria-label", `${pointLabel(p)} 계산`);
      check.onchange = () => {
        if (!validPoint()) {
          check.checked = p.active;
          return;
        }
        remember();
        if (mode === "single") for (const other of points) other.active = false;
        p.active = check.checked;
        refresh();
        el("pointList").querySelectorAll("input")[points.indexOf(p)].focus();
      };
      const wrap = document.createElement("label");
      wrap.append(check);
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-pressed", p === point);
      button.textContent = pointLabel(p);
      const detail = document.createElement("small");
      detail.textContent = p.shape
        ? `${p.shape.type === "area" ? "면" : "선"} · ${({ manual: "직접 입력", dem: "DEM", "3dbag": "3DBAG" })[p.shape.source] ?? "출처 미확인"}`
        : `${p.elevationM}\u00a0m · ${p.source} · ${p.manual ? "확정" : "미확정"}`;
      if (p.direction) detail.textContent += ` · ${p.direction.az}° ±${p.direction.width}°`;
      button.append(detail);
      button.onclick = () => {
        if (!validPoint()) return;
        state.editing = p.id;
        refresh();
        el("pointName").focus();
      };
      row.append(wrap, button);
      return row;
    }));
  }
  function loadPoint() {
    const point = current();
    for (const key of keys) {
      fields[key].disabled = !point;
      if (point) fields[key].value = point[key];
    }
    render();
  }
  function refresh() {
    loadPoint();
    update();
  }
  el("options").hidden = false;
  function setPoint(values) {
    remember();
    let point = current();
    if (!point) {
      if (state.points.length || state.nextId === Number.MAX_SAFE_INTEGER) return;
      point = {id:state.nextId++, number:1, active:true, name:""};
      state.points.push(point);
      state.editing = point.id;
    }
    delete point.roof;
    delete point.shape;
    updateName(point, values);
    Object.assign(point, values, { manual: true });
    refresh();
  }
  placePicker(current, values => setPoint({ source: "지도에서 지정", ...values }), getPack);
  el("searchMode").onchange = event => {
    if (!validPoint()) {
      event.target.value = state.mode;
      return;
    }
    remember();
    state.mode = event.target.value;
    if (state.mode === "single" && state.points.filter(p => p.active).length > 1) {
      for (const p of state.points) p.active = false;
    }
    refresh();
  };
  el("addPoint").onclick = () => {
    if (!validPoint()) return;
    remember();
    const number = [1, 2, 3, 4].find(n => !state.points.some(p => p.number === n));
    const id = state.nextId++;
    state.points.push({ ...structuredClone(current() ?? values()), id, number, name: "", active: false,
      manual: false, direction: undefined, source: current()?.source ?? "이전 입력" });
    state.editing = id;
    refresh();
    el("pointName").focus();
  };
  el("pointName").oninput = event => {
    remember(event.target);
    current().name = event.target.value;
    render();
    update();
  };
  el("confirmPoint").onclick = () => {
    if (!validPoint()) return;
    remember();
    current().manual = true;
    refresh();
  };
  for (const [id, step] of [["earlier", -1], ["later", 1], ["removePoint", 0]]) {
    el(id).onclick = () => {
      if (step && !validPoint()) return;
      remember();
      const index = state.points.indexOf(current());
      const [point] = state.points.splice(index, 1);
      if (step) state.points.splice(index + step, 0, point);
      else state.editing = (state.points[index] ?? state.points.at(-1))?.id ?? null;
      refresh();
    };
  }
  el("undoPoint").onclick = () => {
    state = previous;
    previous = null;
    editingField = null;
    el("undoPoint").disabled = true;
    refresh();
  };
  document.addEventListener("focusout", () => { editingField = null; });
  loadPoint();
  return {
    setPoint,
    setDirection(direction) {
      const point = current();
      if (!point) return;
      remember();
      if (direction) point.direction = direction;
      else delete point.direction;
      render();
      update();
    },
    get state() { return state; },
    get current() { return current(); },
    sync(event) {
      const point = current();
      if (!point || !event || !keys.every(key => fields[key].validity.valid)) return;
      const next = values();
      const roof = event.target === form && event.detail?.roof;
      if (!roof && keys.every(key => next[key] === point[key])) return;
      remember(event.target === form ? null : event.target);
      if (roof) point.roof = roof;
      else delete point.roof;
      point.source = roof ? `3DBAG ${roof.id} ${roof.kind}` : "직접 입력";
      updateName(point, next);
      Object.assign(point, next, { manual: true });
      render();
    },
  };
}
