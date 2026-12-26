import { viewpoint } from "./alignment.js";
import { foregroundAngles } from "./alignment.mjs";
import { fitPhoto, photoHullContains, photoRay, projectPhoto, validatePhoto } from "./field-photo.js";
import { drawField, fieldOutline } from "./field-view.js";

const $ = name => document.getElementById("field" + name);

export function fieldPicker(plan, depth) {
  const panel = $("Panel"), file = $("File"), canvas = $("Canvas"), status = $("Status");
  const x = $("X"), y = $("Y"), lat = $("Lat"), lon = $("Lon"), elevation = $("Elevation");
  const fields = [x, y, lat, lon, elevation];
  const controls = [];
  let site, image, fit, check, cursor, outline = [], revision = 0;

  function draw() {
    if (image) drawField(canvas, image, { controls, outline, check, cursor });
  }

  function cancel() {
    cursor = null;
    $("Result").textContent = "";
    draw();
  }

  function clearPhoto() {
    revision++;
    image?.close();
    image = fit = check = cursor = null;
    controls.length = 0;
    outline = [];
    canvas.width = canvas.height = 0;
    $("Editor").hidden = true;
    $("Pairs").replaceChildren();
    status.textContent = $("Result").textContent = $("Outline").textContent = "";
    $("Check").disabled = $("Undo").disabled = $("Inspect").disabled = true;
    for (const input of fields) input.value = "";
    depth.reset();
  }

  function close() {
    file.value = "";
    file.disabled = panel.hidden = true;
    clearPhoto();
    $("Original").checked = document.getElementById("centerRay").disabled = false;
    $("Open").setAttribute("aria-expanded", "false");
  }
  $("Close").onclick = () => { close(); $("Open").focus(); };
  $("Open").onclick = () => {
    if (!panel.hidden) return close();
    depth.pause();
    depth.reset();
    panel.hidden = false;
    $("Open").setAttribute("aria-expanded", "true");
    document.getElementById("centerRay").disabled = true;
    const angle = mm => (360 / Math.PI * Math.atan(mm / (2 * plan.focalLengthMm))).toFixed(2);
    $("Site").textContent = `촬영지 ${site.lat.toFixed(6)}°, ${site.lon.toFixed(6)}° · 카메라 해발 ${site.eye.toFixed(2)} m` +
      ` · 화각 ${angle(plan.sensorWidthMm)}° × ${angle(plan.sensorHeightMm)}° · ${plan.focalLengthMm} mm`;
  };
  $("Original").onchange = () => {
    clearPhoto();
    file.value = "";
    file.disabled = !$("Original").checked;
  };
  file.onchange = async () => {
    clearPhoto();
    const source = file.files[0], request = revision;
    if (!source) return;
    if (!["image/jpeg", "image/png"].includes(source.type)) {
      status.textContent = "JPEG 또는 PNG 원본을 선택하세요.";
      return;
    }
    status.textContent = "사진을 읽는 중입니다.";
    let bitmap;
    try {
      bitmap = await createImageBitmap(source);
    } catch {
      if (request === revision) status.textContent = "사진을 읽지 못했습니다. 다른 원본을 선택하세요.";
      return;
    }
    if (request !== revision) return bitmap.close();
    const { width, height } = bitmap;
    if (Math.abs(width / height * plan.sensorHeightMm / plan.sensorWidthMm - 1) > 0.02) {
      bitmap.close();
      status.textContent = "사진과 센서의 가로세로 비율이 다릅니다. 원본 방향과 장비 설정을 확인하세요.";
      return;
    }
    image = bitmap;
    const scale = Math.min(1, 2048 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    x.max = width;
    y.max = height;
    $("Editor").hidden = false;
    status.textContent = `원본 ${width} × ${height} px · 첫 기준점을 선택하세요.`;
    draw();
  };

  function pair() {
    if (!fields.every(input => input.reportValidity())) {
      status.textContent = "사진 좌표와 위도·경도·해발을 모두 입력하고 범위를 확인하세요.";
      return;
    }
    const target = { latitude: lat.valueAsNumber, longitude: lon.valueAsNumber,
      elevationM: elevation.valueAsNumber, radiusKm: plan.radiusKm };
    const ray = viewpoint(target, site.lat, site.lon, site.height, site.tripodM);
    if (!ray.observer || !Number.isFinite(ray.terrainAlt)) {
      status.textContent = `촬영지와 다른 표고 셀에서 반경 ${plan.radiusKm} km 안의 지점을 선택하세요.`;
      return;
    }
    return { x: x.valueAsNumber, y: y.valueAsNumber, az: ray.terrainAz, alt: ray.terrainAlt, ...target };
  }

  async function calibrate() {
    depth.reset();
    check = cursor = null;
    outline = [];
    $("Result").textContent = $("Outline").textContent = "";
    $("Undo").disabled = !controls.length;
    $("Inspect").disabled = true;
    $("Pairs").replaceChildren(...controls.map(p => {
      const item = document.createElement("li");
      item.textContent = `(${p.x.toFixed(1)}, ${p.y.toFixed(1)}) px ↔ ${p.latitude.toFixed(6)}°, ${p.longitude.toFixed(6)}° · ${p.elevationM.toFixed(2)} m`;
      return item;
    }));
    const request = ++revision;
    fit = fitPhoto({ ...plan, width: image.width, height: image.height }, controls);
    $("Check").disabled = !fit?.quality;
    draw();
    if (!fit) {
      status.textContent = controls.length < 4 ? `기준점 ${controls.length}개 · 네 점 이상 필요합니다.` :
        "정밀 선택 보류 · 중복을 피하고 사진 중심 위아래와 양옆으로 기준점을 넓게 분산하세요.";
      return;
    }
    status.textContent = `기준점 최대 오차 ${fit.maxResidualPx.toFixed(2)} px · ` +
      (fit.quality ? "보정에 쓰지 않은 지점을 검사하세요." : "정밀 선택 보류 · 기준점을 다시 확인하세요.");
    if (!fit.quality) return;
    $("Outline").textContent = "예상 지형 윤곽을 확인하는 중입니다.";
    try {
      const points = await fieldOutline(site, fit, () => request === revision);
      if (request !== revision) return;
      outline = points;
      const visible = points.some(p => p && p.x >= 0 && p.x <= image.width && p.y >= 0 && p.y <= image.height);
      $("Outline").textContent = visible ? "청록색 점은 예상 DEM 윤곽입니다. 표고가 빠진 방향은 비웁니다." :
        "화각 안에 확인된 DEM 윤곽이 없습니다.";
      draw();
    } catch {
      if (request === revision) $("Outline").textContent = "예상 윤곽을 읽지 못했습니다. 표고 자료를 확인하세요.";
    }
  }

  $("Add").onclick = () => {
    const p = pair();
    if (!p) return;
    controls.push(p);
    for (const input of fields) input.value = "";
    calibrate();
  };
  $("Undo").onclick = () => { controls.pop(); calibrate(); };
  $("Check").onclick = () => {
    depth.reset();
    status.textContent = "";
    check = null;
    $("Inspect").disabled = true;
    cancel();
    const p = pair();
    if (!p) return;
    const residual = validatePhoto(fit, p, image.width / canvas.clientWidth);
    if (!residual) {
      status.textContent = "기준점과 다른 검사점을 사진 안에서 선택하세요.";
      return;
    }
    check = { ...p, ...residual };
    $("Inspect").disabled = !check.quality;
    status.textContent = `검사 오차 ${check.px.toFixed(2)} px · ${check.angleDeg.toFixed(5)}°` +
      (check.extrapolated ? " · 기준점 영역 밖" : "") +
      (check.quality ? " · 사진을 눌러 후보를 확인하세요." : " · 정밀 선택 보류 · 검사점이나 기준점을 다시 확인하세요.");
    draw();
  };

  function inspect() {
    if (!check?.quality || !x.reportValidity() || !y.reportValidity()) return;
    cursor = { x: x.valueAsNumber, y: y.valueAsNumber };
    const ray = photoRay(fit, cursor.x, cursor.y);
    const error = validatePhoto(fit, check, image.width / canvas.clientWidth).allowanceDeg;
    $("Result").textContent = `DEM 방위 ${ray.az.toFixed(4)}° · 고도 ${ray.alt.toFixed(4)}° · 경험적 오차 범위 ±${error.toFixed(5)}°` +
      (photoHullContains(fit, cursor.x, cursor.y) ? "" : " · 기준점 영역 밖 추정") + " · 아래에서 교차 번호를 선택하세요.";
    draw();
    depth.inspect(ray);
  }
  $("Inspect").onclick = inspect;
  canvas.onclick = event => {
    const box = canvas.getBoundingClientRect();
    x.value = (event.clientX - box.left) * image.width / box.width;
    y.value = (event.clientY - box.top) * image.height / box.height;
    if (check?.quality) return inspect();
    cursor = { x: x.valueAsNumber, y: y.valueAsNumber };
    draw();
  };
  for (const input of fields) input.oninput = () => {
    if (cursor) { cancel(); depth.reset(); }
  };
  return {
    controls,
    get active() { return !panel.hidden; },
    setSite(value) {
      if (!panel.hidden) close();
      site = value;
    },
    cancel,
    locate(latitude, longitude) {
      if (!image) return;
      cancel();
      depth.reset();
      lat.value = latitude;
      lon.value = longitude;
      const h = site.height(latitude, longitude);
      elevation.value = Number.isFinite(h) ? h : "";
      $("Result").textContent = Number.isFinite(h) ? "지도 좌표와 DEM 해발을 입력했습니다." : "표고 미확인 · 알고 있는 해발을 입력하세요.";
    },
    planRay(hit) {
      const target = { latitude: hit.lat, longitude: hit.lon, elevationM: hit.height };
      const { bearing, altitude } = foregroundAngles(target, site.lat, site.lon, site.eye);
      return { az: bearing, alt: altitude };
    },
    compare(hit) {
      const projected = projectPhoto(fit, this.planRay(hit));
      return projected ? ` · 계획(WGS84)과 클릭 차이 ${Math.hypot(projected.x - cursor.x, projected.y - cursor.y).toFixed(2)} px` :
        " · 계획(WGS84) 투영 불가";
    },
  };
}
