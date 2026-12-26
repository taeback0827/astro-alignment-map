const diagonal = Math.hypot(36, 24);
const valid = mm => Number.isFinite(mm) && mm >= 0.001;
const angle = (size, focal) => (360 / Math.PI * Math.atan(size / (2 * focal))).toFixed(2);
const mm = value => +value.toFixed(5);

// 저장한 계획과 공유 파일은 유효 크기와 계산용 초점거리만으로도 재현할 수 있다.
export function recording(camera) {
  const { width, height, focal, crop, calibrated } = camera;
  const w = crop ? crop.width : width, h = crop ? crop.height : height;
  const f = calibrated ?? focal;
  if (![width, height, focal, w, h, f].every(valid) || w > width || h > height) return null;
  return { sensorWidthMm: w, sensorHeightMm: h, focalLengthMm: f,
    ...(crop || calibrated ? { camera } : {}) };
}

export function actualFocal(equivalent, { sensorWidthMm, sensorHeightMm }) {
  return equivalent * (Math.hypot(sensorWidthMm, sensorHeightMm) / diagonal);
}

export function measuredFocal(width, distance, span) {
  if (![distance, span].every(value => Number.isFinite(value) && value > 0)) return null;
  const focal = width * (distance / span);
  return valid(focal) ? focal : null;
}

export function setupEquipment(form, saved, update) {
  const el = id => document.getElementById(id);
  const { sensorWidthMm: width, sensorHeightMm: height, focalLengthMm: focal } = form.elements;
  const area = el("recordArea"), cropWidth = el("cropWidth"), cropHeight = el("cropHeight");
  const distance = el("referenceDistance"), span = el("referenceWidth");
  const status = el("equipmentStatus");
  let calibrated, measured;

  function camera() {
    const values = { width: width.valueAsNumber, height: height.valueAsNumber, focal: focal.valueAsNumber };
    if (area.value === "crop") values.crop = { width: cropWidth.valueAsNumber, height: cropHeight.valueAsNumber };
    if (calibrated) values.calibrated = calibrated;
    return values;
  }
  function restore(values) {
    width.value = values.width;
    height.value = values.height;
    focal.value = values.focal;
    area.value = values.crop ? "crop" : "full";
    cropWidth.value = values.crop?.width ?? "";
    cropHeight.value = values.crop?.height ?? "";
    calibrated = values.calibrated;
    el("equivalent").value = distance.value = span.value = "";
  }
  if (saved?.camera) {
    const snapshot = recording(saved.camera);
    if (snapshot && snapshot.sensorWidthMm === saved.sensorWidthMm &&
        snapshot.sensorHeightMm === saved.sensorHeightMm && snapshot.focalLengthMm === saved.focalLengthMm)
      restore(saved.camera);
  }

  function render() {
    const values = camera();
    const plan = recording(values);
    const summary = el("lensSummary");
    el("cropSize").hidden = !values.crop;
    el("resetMeasured").hidden = !calibrated;
    measured = plan && measuredFocal(plan.sensorWidthMm, distance.valueAsNumber, span.valueAsNumber);
    el("applyMeasured").disabled = !measured;
    el("measuredAngle").textContent = measured
      ? `가로 화각: 실제 렌즈 ${angle(plan.sensorWidthMm, values.focal)}° → 실측 ${angle(plan.sensorWidthMm, measured)}°`
      : "정면에서 잰 거리와 화면 양 끝 사이의 폭을 0보다 크게 입력하세요.";
    if (!plan) {
      summary.textContent = values.crop ? "기록 영역은 센서 크기 이내로 입력하세요." : "";
      return null;
    }
    const { sensorWidthMm: w, sensorHeightMm: h, focalLengthMm: f } = plan;
    const equivalent = mm(values.focal * (diagonal / Math.hypot(w, h)));
    summary.textContent = `${values.crop ? "중앙 기록" : "전체 기록"} · 유효 ${w} × ${h} mm · 실제 ${values.focal} mm · ` +
      `35 mm 환산 ${equivalent} mm` + (calibrated ? ` · 보정 적용 ${mm(f)} mm 상당` : "") +
      ` · 가로 ${angle(w, f)}° · 세로 ${angle(h, f)}°`;
    return plan;
  }
  function reset() {
    calibrated = undefined;
    status.textContent = "";
  }
  for (const field of [width, height, focal]) field.addEventListener("input", reset);
  el("equipment").oninput = event => {
    // 환산·실측 입력은 승인 전까지 계획의 자동 저장과 분리한다.
    event.stopPropagation();
    status.textContent = "";
    if ([area, cropWidth, cropHeight].includes(event.target)) {
      reset();
      update();
    } else render();
  };
  el("convertLens").onclick = () => {
    const plan = recording({ ...camera(), focal: 1 });
    const actual = plan && actualFocal(el("equivalent").valueAsNumber, plan);
    if (!valid(actual)) {
      status.textContent = "센서와 기록 영역, 환산값을 확인하세요. 실제 초점거리는 0.001 mm 이상이어야 합니다.";
      return;
    }
    reset();
    focal.value = actual;
    update();
  };
  el("applyMeasured").onclick = () => {
    calibrated = measured;
    update();
  };
  el("resetMeasured").onclick = () => {
    reset();
    update();
  };
  equipmentLibrary(camera, values => {
    restore(values);
    update();
  });
  return render;
}

const key = "shootingEquipment";
const validZoom = zoom => Array.isArray(zoom) && zoom.length === 2 &&
  zoom.every(valid) && zoom[0] <= zoom[1];

export function savedEquipment() {
  try {
    const items = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(items) && items.every(item => typeof item?.name === "string" &&
        item.camera && recording(item.camera) && (item.zoom === undefined || validZoom(item.zoom)))) return items;
  } catch { /* 손상되거나 접근이 제한된 저장소는 덮어쓰지 않는다. */ }
  return null;
}

function equipmentLibrary(camera, apply) {
  const list = document.querySelector("#equipmentList");
  const name = document.querySelector("#equipmentName");
  name.closest("label").insertAdjacentHTML("afterend", `
    <p class="hint">줌 렌즈라면 실제 초점거리 범위를 입력하세요. 비워 두면 단렌즈로 저장합니다.</p>
    <label>줌 최단 (mm)<input id="zoomMin" inputmode="decimal"></label>
    <label>줌 최장 (mm)<input id="zoomMax" inputmode="decimal"></label>`);
  const ends = [document.querySelector("#zoomMin"), document.querySelector("#zoomMax")];
  const status = document.querySelector("#equipmentStatus");
  const update = document.querySelector("#updateEquipment");
  const use = document.querySelector("#useEquipment");
  const remove = document.querySelector("#deleteEquipment");
  let records = [];
  function load() {
    const items = savedEquipment();
    if (!items) status.textContent = "장비 목록을 읽지 못했습니다. 브라우저 저장소를 확인하세요.";
    return items;
  }
  function select() {
    const item = records[list.selectedIndex];
    name.value = item?.name ?? "";
    ends.forEach((input, i) => { input.value = item?.zoom?.[i] ?? ""; });
  }
  function render(items, index) {
    records = items;
    list.replaceChildren(...items.map(item => new Option(
      `${item.name} · ${item.zoom?.join("–") ?? mm(item.camera.focal)} mm`)));
    if (!items.length) list.add(new Option("저장한 조합 없음"));
    list.selectedIndex = index;
    select();
    list.disabled = update.disabled = use.disabled = remove.disabled = !items.length;
  }
  list.onchange = select;
  function act(event) {
    const items = load();
    if (!items) return;
    const button = event.currentTarget;
    let index = list.selectedIndex;
    if (JSON.stringify(items) !== JSON.stringify(records)) {
      render(items, 0);
      status.textContent = "다른 창에서 목록이 바뀌었습니다. 조합을 다시 선택하세요.";
      return;
    }
    if (button === use) {
      apply(items[index].camera);
      status.textContent = "장비 값을 입력했습니다. 계획의 저장 상태는 예상 사진에서 확인하세요.";
      return;
    }
    if (button === remove) {
      items.splice(index, 1);
      index = 0;
    } else {
      const item = { name: name.value.trim(), camera: camera() };
      if (!item.name || !recording(item.camera)) {
        status.textContent = "장비 이름과 센서·기록 영역·실제 초점거리를 확인하세요.";
        return;
      }
      if (ends.some(input => input.value.trim())) {
        item.zoom = ends.map(input => Number(input.value));
        if (!validZoom(item.zoom) || item.camera.focal < item.zoom[0] || item.camera.focal > item.zoom[1]) {
          status.textContent = "줌 최단과 최장 사이에 현재 실제 초점거리가 들어가도록 입력하세요.";
          return;
        }
      }
      if (button === update) items[index] = item;
      else index = items.push(item) - 1;
    }
    try {
      localStorage.setItem(key, JSON.stringify(items));
    } catch {
      status.textContent = "저장하지 못했습니다. 저장 공간과 권한을 확인하세요.";
      return;
    }
    render(items, index);
    status.textContent = button === remove ? "조합만 삭제했습니다. 계획은 그대로입니다." : "장비 조합을 저장했습니다.";
  }
  for (const button of [document.querySelector("#saveEquipment"), update, use, remove]) button.onclick = act;
  render(load() ?? [], 0);
}
