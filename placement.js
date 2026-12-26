import { moonTarget, terrainDepths } from "./alignment.js";
import { centerLimits, framing } from "./alignment.mjs";
import { photoDirection, project } from "./silhouette.js";
import { eligibleVertex, containsEligible } from "./regions.js";
import { rangePanel } from "./focal-range.js";

const rad = Math.PI / 180;
const round = value => Number(value.toFixed(7));

export function drawTolerance(box, plan, goal) {
  const { sensorWidthMm: width, sensorHeightMm: height, focalLengthMm: focal } = plan;
  const { x, y } = goal;
  const { x: tx, y: ty } = centerLimits(plan);
  const lens = framing(plan);
  // 전경이 중앙에서 벗어나면 허용 범위도 기울어진다. 외접 사각형으로 넓히지 않는다.
  const tangent = angle => Math.tan(Math.max(-89.999999, Math.min(89.999999, angle)) * rad);
  const corners = [[-1,-1], [1,-1], [1,1], [-1,1]].map(([i,j]) =>
    lens.rotate(tangent(x + i * tx), tangent(y + j * ty), 1));
  const points = [];
  const add = ([u, v, z]) => points.push(`${50 + 100 * focal * u / (width * z)},${50 - 100 * focal * v / (height * z)}`);
  // 카메라 뒤로 넘어간 변은 투영 전에 자르고 화면 밖은 SVG 뷰포트에서 자른다.
  const near = 1e-6;
  for (const [i, a] of corners.entries()) {
    const b = corners[(i + 1) % corners.length];
    if (a[2] >= near) add(a);
    if ((a[2] >= near) !== (b[2] >= near)) {
      const t = (near - a[2]) / (b[2] - a[2]);
      add(a.map((v, k) => v + t * (b[k] - v)));
    }
  }
  if (!box.firstChild) box.innerHTML = '<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path vector-effect="non-scaling-stroke"/></svg>';
  box.hidden = !points.length;
  box.dataset.shape = tx && ty ? "area" : tx || ty ? "line" : "point";
  box.querySelector("path").setAttribute("d", points.length ? `M${points.join(" L")}${tx && ty ? " Z" : ""}` : "");
}

export function toleranceEditor(form, plan) {
  const mode = form.querySelector("[data-axes]");
  const x = form.elements.toleranceDeg ?? form.elements.center;
  const y = form.elements.toleranceYDeg;
  const label = x.labels[0].firstChild;
  const common = label.textContent;
  if (plan) {
    const limits = centerLimits(plan);
    x.value = limits.x;
    y.value = limits.y;
    if (plan.toleranceXDeg !== undefined || plan.toleranceYDeg !== undefined) mode.value = "split";
  }
  function sync() {
    const split = mode.value === "split";
    label.textContent = split ? "좌우 X (±°)" : common;
    if (split && !y.value) y.value = x.value;
    y.labels[0].hidden = y.disabled = !split;
  }
  sync();
  mode.oninput = () => {
    y.value = x.value;
    sync();
  };
  return () => ({
    toleranceDeg: x.valueAsNumber,
    toleranceXDeg: y.disabled ? undefined : x.valueAsNumber,
    toleranceYDeg: y.disabled ? undefined : y.valueAsNumber,
  });
}

export function placementEditor(dialog, entries, reopen, plan, sceneAt, apply) {
  dialog.querySelector(".placement")?.remove();
  const form = document.querySelector("#moonEditor").content.firstElementChild.cloneNode(true);
  dialog.querySelector("#views").before(form);
  const fields = form.elements;
  const { x, y, gap, unit, rule, zoom, preset, reference } = fields;
  const hint = form.querySelector(".hint");
  const initial = plan.placement ?? { x: plan.offsetXDeg, y: plan.offsetYDeg, gap: 0, unit: "deg" };
  fields.date.value = plan.date;
  unit.value = initial.unit;
  rule.value = plan.moonCriterion;
  const tolerances = toleranceEditor(form, plan);
  fields.contact.value = plan.contactToleranceDeg;
  gap.value = initial.gap;
  x.value = initial.x;
  y.value = initial.y;
  const { sensorWidthMm: width, sensorHeightMm: height, focalLengthMm: focal } = plan;
  const lens = framing(plan);
  const photos = [...dialog.querySelectorAll(".photo")];
  let minute, active = 0, candidates = [];
  const scene = i => sceneAt(entries[i].key, minute, photos[i].querySelector("canvas"));
  const radius = () => scene(active).result.radiusDeg;
  const range = rangePanel(form, plan, () => scene(active));
  const scale = () => unit.value === "deg" ? 1 : 2 * radius();
  const coordinates = ([lat, lon, z]) => `${lat.toFixed(6)}, ${lon.toFixed(6)} · ${z.toFixed(2)} m`;
  const current = plan.shape ? `기존 형상 · ${document.querySelector("#rule").selectedOptions[0].text}` :
    coordinates([plan.latitude, plan.longitude, plan.elevationM]);
  reference.add(new Option("기존 기준점", ""));
  const referenceDetail = document.createElement("p");
  referenceDetail.id = "reference-detail";
  reference.setAttribute("aria-describedby", referenceDetail.id);
  reference.closest(".tools").after(referenceDetail);
  const picker = document.createElement("fieldset");
  picker.id = "photoPick";
  referenceDetail.before(picker);
  picker.innerHTML = `
    <legend>사진에서 전경 찾기</legend>
    <div class="axes">
      <label>왼쪽부터 (%)<input id="pickX" type="number" min="0" max="100" step="1" value="50" required></label>
      <label>위에서 (%)<input id="pickY" type="number" min="0" max="100" step="1" value="50" required></label>
    </div>
    <div class="tools">
      <button type="button" data-pick="0" aria-label="전경 왼쪽">←</button>
      <button type="button" data-pick="1" aria-label="전경 오른쪽">→</button>
      <button type="button" data-pick="2" aria-label="전경 위">↑</button>
      <button type="button" data-pick="3" aria-label="전경 아래">↓</button>
      <button type="button" id="pickPoint">후보 찾기</button>
    </div>`;
  const [px, py] = picker.querySelectorAll("input");
  const pickButton = picker.querySelector("#pickPoint");
  pickButton.onclick = () => {
    if (!px.reportValidity() || !py.reportValidity()) return;
    pick(active, (px.valueAsNumber / 100 - .5) * width, (py.valueAsNumber / 100 - .5) * height);
    reference.focus();
  };
  for (const button of picker.querySelectorAll("[data-pick]")) button.onclick = () => {
    const direction = Number(button.dataset.pick);
    const field = direction < 2 ? px : py;
    if (direction % 2) field.stepUp();
    else field.stepDown();
    draw();
  };
  picker.onkeydown = event => {
    if (event.key === "Enter" && event.target.tagName === "INPUT") {
      event.preventDefault();
      pickButton.click();
    }
  };
  const sitePicker = document.createElement("select");
  if (entries.length > 1) {
    const label = document.createElement("label");
    entries.forEach((_, i) => sitePicker.add(new Option(`${i + 1}번 사진`)));
    label.append("편집 기준", sitePicker);
    reference.closest(".tools").prepend(label);
    sitePicker.oninput = () => { active = sitePicker.selectedIndex; };
  }
  const change = () => ({
    moonCriterion: rule.value, ...tolerances(),
    contactToleranceDeg: fields.contact.valueAsNumber,
    placement: { x: x.valueAsNumber, y: y.valueAsNumber, gap: gap.valueAsNumber, unit: unit.value,
      segment: reference.value === "" ? initial.segment : candidates[reference.value].segment },
  });
  function draw() {
    if (!Number.isFinite(radius())) active = photos.findIndex((_, i) => Number.isFinite(scene(i).result.radiusDeg));
    form.hidden = active < 0;
    range();
    if (form.hidden) {
      active = 0;
      return;
    }
    const fixed = rule.value === "lower";
    picker.hidden = picker.disabled = fields.action.selectedIndex === 0;
    sitePicker.selectedIndex = active;
    referenceDetail.textContent = reference.value === "" ? current :
      `${candidates[reference.value].name} · ${coordinates(candidates[reference.value].point)}`;
    if (fixed) {
      x.value = 0;
      y.value = round(radius() / scale() + gap.valueAsNumber);
    }
    form.querySelector(".step").textContent = unit.value === "deg" ? "한 번에 0.01°" : "한 번에 지름의 1/100";
    hint.textContent = fixed ? "고정점에서 달 아랫끝까지의 간격만 판정합니다. X·Y를 바꾸면 중심 판정으로 전환합니다." :
      rule.value === "contour" ? "보이는 구간과 원반 사이: 분리 + / 접촉 0 / 겹침 −. 선·면이나 높이가 없으면 미확인입니다." :
      "중심 판정은 좌우와 상하를 따로 검사합니다.";
    photos.forEach((photo, i) => {
      photo.classList.toggle("active", i === active);
      photo.parentElement.querySelector("h3").textContent =
        entries[i].name + (i === active ? " · 편집 기준" : "");
      const { result, anchor } = scene(i);
      const cursor = photo.querySelector(".pick-marker");
      cursor.hidden = picker.hidden || i !== active || !px.validity.valid || !py.validity.valid;
      cursor.style.left = `${px.value}%`;
      cursor.style.top = `${py.value}%`;
      const target = photo.querySelector(".target");
      const bounds = photo.querySelector(".tolerance");
      const note = photo.nextElementSibling;
      target.hidden = !Number.isFinite(result.radiusDeg) || !form.checkValidity();
      if (target.hidden) {
        bounds.hidden = true;
        note.textContent = "달 배치 미확인";
        return;
      }
      const draft = change();
      const goal = moonTarget(draft, result.radiusDeg);
      drawTolerance(bounds, { ...plan, ...draft }, goal);
      const p = lens.project(goal.x, goal.y);
      const left = p ? 50 + 100 * p[0] / width : -100;
      const top = p ? 50 + 100 * p[1] / height : -100;
      target.hidden = !p;
      target.style.left = `${left}%`;
      target.style.top = `${top}%`;
      target.style.width = `${200 * focal * Math.tan(result.radiusDeg * rad) / width}%`;
      photo.style.setProperty("--zoom", zoom.value);
      if (photo.dataset.zoom !== zoom.value) {
        photo.dataset.zoom = zoom.value;
        photo.style.setProperty("--origin", `${left}% ${top}%`);
      }
      const delta = (v, t) => (v - t).toFixed(4);
      note.textContent = `목표 (${goal.x.toFixed(4)}°, ${goal.y.toFixed(4)}°) · 실제 − 목표 ` +
        `(${delta(result.x, goal.x)}°, ${delta(result.y, goal.y)}°)` +
        (left < 0 || left > 100 || top < 0 || top > 100 ? " · 목표가 사진 밖입니다." : "");
      if (result.contact) {
        note.textContent += ` · 실제 윤곽 간격 ${result.contact.gap.toFixed(4)}°`;
        for (const name of ["point", "edge"]) {
          const p = project(anchor, result.contact[name], focal, lens);
          const mark = photo.querySelector(`.${name}`);
          mark.hidden = !p;
          if (!p) continue;
          mark.style.left = `${50 + 100 * p[0] / width}%`;
          mark.style.top = `${50 + 100 * p[1] / height}%`;
        }
      } else {
        for (const mark of photo.querySelectorAll(".point,.edge")) mark.hidden = true;
      }
    });
  }
  function pick(i, u, v) {
    const { anchor, rays, columns } = scene(i);
    const distance = direction => {
      const p = project(anchor, direction, focal, lens);
      return p ? Math.hypot(p[0] - u, p[1] - v) : Infinity;
    };
    const near = 22 * width / photos[i].querySelector("canvas").getBoundingClientRect().width;
    candidates = [];
    if (plan.shape) {
      for (const { sites } of columns) for (const site of sites) {
        if (!site.observer || site.eligible === false || distance(site) > near ||
            !Number.isInteger(site.point.index) || site.point.index < 0) continue;
        const { latitude, longitude, z, index } = site.point;
        candidates.push({ point: [latitude, longitude, z], index, name: `${index + 1}번 · ${site.foreground}`, d: distance(site) });
      }
    } else {
      for (const [index, ray] of rays.entries()) ray.edges.forEach((alt, j) => {
        const d = distance({ az: ray.az, alt });
        const point = ray.points?.[j] ?? ray.point;
        if (point && !ray.missing && d <= near) {
          candidates.push({ point, d, index, edge: ray.segments?.[j], name: ray.points ? `처마 ${j + 1}` : "능선" });
        }
      });
    }
    candidates.sort((a, b) => a.d - b.d);
    if (!plan.shape) {
      const seen = new Set();
      candidates = candidates.filter(c => {
        if (seen.has(c.name)) return false;
        seen.add(c.name);
        return true;
      });
      // 화면상의 순번은 다른 자리에서 바뀐다. 선택한 연속 구간의 실제 좌표만 보존한다.
      for (const c of candidates) {
        c.segment = [c.point];
        for (const step of [-1, 1]) {
          let last = c.point;
          for (let k = 1; k <= 32; k++) {
            const ray = rays[c.index + step * k];
            if (!ray || ray.missing) break;
            const p = ray.points ? ray.points[ray.segments.indexOf(c.edge)] : ray.point;
            if (!p || Math.hypot(p[0] - last[0], p[1] - last[1]) * 111195 > 100) break;
            if (step < 0) c.segment.unshift(p);
            else c.segment.push(p);
            last = p;
          }
        }
      }
      if (!anchor.buildingTrace && !anchor.scene) {
        const { hits } = terrainDepths(anchor, photoDirection(anchor, u, v, focal, lens));
        hits.forEach(({ lat, lon, height, state, m }, j) => {
          candidates.push({ point: [lat, lon, height], name: `${j + 1}번 ${m.toFixed(1)} m · ${state}` });
        });
      }
    }
    reference.length = 1;
    candidates.forEach((candidate, j) => reference.add(new Option(`후보 ${j + 1} · ${candidate.name}`, j)));
    draw();
    hint.textContent = candidates.length ? "기준점 후보를 선택하고 좌표와 높이를 확인하세요. 적용하면 사진을 다시 투영합니다." :
      "선택할 표본이 없습니다. 기존 기준점을 유지합니다.";
  }
  function manual() {
    preset.value = "";
    if (rule.value !== "contour") rule.value = "center";
  }
  photos.forEach((photo, i) => {
    photo.classList.add("editable");
    const plane = document.createElement("div");
    plane.className = "plane";
    plane.append(...photo.childNodes);
    plane.insertAdjacentHTML("beforeend", '<div class="tolerance"></div><span class="target"></span><b class="point" hidden></b><b class="edge" hidden></b>');
    plane.insertAdjacentHTML("beforeend", '<span class="pick-marker" hidden></span>');
    photo.append(plane);
    photo.after(document.createElement("p"));
    function move(event) {
      const box = plane.getBoundingClientRect();
      const u = ((event.clientX - box.left) / box.width - 0.5) * width;
      const v = ((event.clientY - box.top) / box.height - 0.5) * height;
      if (fields.action.selectedIndex) {
        px.value = Math.round(100 * (u / width + .5));
        py.value = Math.round(100 * (v / height + .5));
        return pick(i, u, v);
      }
      const offsets = lens.offsets(u, v);
      if (!offsets) return;
      manual();
      x.value = round(offsets[0] / scale());
      y.value = round(offsets[1] / scale());
      draw();
    }
    photo.onpointerdown = event => {
      if (!event.isPrimary || event.button || !scene(i).anchor.observer) return;
      active = i;
      photo.setPointerCapture(event.pointerId);
      move(event);
    };
    photo.onpointermove = event => {
      if (photo.hasPointerCapture(event.pointerId) && !fields.action.selectedIndex) move(event);
    };
  });
  unit.onchange = () => {
    const factor = unit.value === "deg" ? 2 * radius() : 1 / (2 * radius());
    for (const field of [x, y, gap]) field.value = round(field.valueAsNumber * factor);
    draw();
  };
  preset.onchange = () => {
    if (!preset.value) return;
    const touch = preset.value === "touch";
    const amount = touch ? 0.5 : Number(preset.value);
    rule.value = touch ? "lower" : "center";
    x.value = 0;
    y.value = round(amount * 2 * radius() / scale());
    gap.value = round((amount - 0.5) * 2 * radius() / scale());
    draw();
  };
  form.oninput = event => {
    if (event.target === x || event.target === y) manual();
    if (event.target !== unit && event.target !== preset) draw();
  };
  for (const button of form.querySelectorAll("[data-axis]")) button.onclick = () => {
    const field = fields[button.dataset.axis];
    manual();
    field.value = round(field.valueAsNumber + Number(button.dataset.step) * 0.01);
    draw();
  };
  fields.cancel.onclick = () => dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    const draft = change();
    if (candidates[reference.value] && plan.shape) {
      const candidate = candidates[reference.value];
      const point = plan.shape.vertices[candidate.index];
      if (!Number.isInteger(candidate.index) || !point || !eligibleVertex(plan.shape, candidate.index) ||
          !containsEligible(plan.shape, point)) {
        hint.textContent = "제외된 기준점입니다. 다른 기준점을 선택하세요.";
        return;
      }
    }
    draft.date = fields.date.value;
    const goal = moonTarget(draft, radius());
    if (Math.abs(goal.x) >= 90 || Math.abs(goal.y) >= 90 || (rule.value === "lower" && goal.y <= 0)) {
      hint.textContent = "입력 오류: 각 축을 ±90° 안에 두고 고정점 접촉에서는 달 중심을 기준점 위에 두세요.";
      return;
    }
    draft.offsetXDeg = goal.x;
    draft.offsetYDeg = goal.y;
    form.inert = true;
    try {
      await apply(draft, candidates[reference.value], minute);
    } catch (error) {
      hint.textContent = error.message;
      form.inert = false;
      return;
    }
    if (dialog.open) reopen();
  };
  return m => {
    minute = m;
    draw();
  };
}
