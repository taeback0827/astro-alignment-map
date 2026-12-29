import { addTerrain } from "./topography.js";
import { terrainDepths, viewpoint } from "./alignment.js";
import { framing } from "./alignment.mjs";
import { photoDirection, project, skyBetween } from "./silhouette.js";
import { fieldPicker } from "./field-picker.js";

const $ = id => document.getElementById(id);
const number = i => i < 20 ? String.fromCodePoint(0x2460 + i) : String(i + 1);

export function depthPicker(plan, pause, confirm) {
  const lens = framing(plan);
  const photo = $("fixedPhoto"), label = $("depthLabel"), plot = $("depthPlot");
  const canvas = plot.querySelector("canvas"), info = $("depthInfo"), list = $("depthList");
  const { sensorWidthMm: width, sensorHeightMm: height, focalLengthMm: focal } = plan;
  let site, map, marks, profile, direction, selected;
  const pins = {};
  const ratio = $("skyRatio"), gap = $("skyGap");
  const buttons = { ground: $("pinGround"), left: $("pinLeft"), right: $("pinRight") };
  const field = fieldPicker(plan, { pause, reset, inspect });

  function mark(id, ray) {
    const p = project(site, ray, focal, lens);
    const el = $(id);
    el.hidden = !p || Math.abs(p[0]) > width / 2 || Math.abs(p[1]) > height / 2;
    if (el.hidden) return " · 사진 화각 밖";
    el.style.left = `${50 + p[0] / width * 100}%`;
    el.style.top = `${50 + p[1] / height * 100}%`;
    return "";
  }

  function compare() {
    const view = point => viewpoint(point, site.lat, site.lon, site.height, site.tripodM);
    const { ground, left, right } = pins;
    if (ground) {
      const ray = view(ground);
      $("groundResult").textContent = `${ground.label} ${ground.latitude.toFixed(6)}°, ${ground.longitude.toFixed(6)}°` +
        ` · 해발 ${ground.elevationM.toFixed(2)} m · ${ray.foreground}` + mark("groundMark", ray);
    }
    $("skyMark").hidden = true;
    const result = $("skyResult");
    if (!left || !right) {
      if (left || right) result.textContent = `${left ? "오른쪽" : "왼쪽"} 경계를 지정하세요.`;
      return;
    }
    if (!ratio.validity.valid || !gap.validity.valid) {
      result.textContent = "가로 비율(0~100%)과 상하 간격을 입력하세요.";
      return;
    }
    const sky = skyBetween(site, view(left), view(right), ratio.valueAsNumber / 100, gap.valueAsNumber, lens);
    result.textContent = sky.reason ?? (`방위 ${sky.az.toFixed(3)}° · 고도 ${sky.alt.toFixed(3)}°` +
      (gap.valueAsNumber < 0 ? " · 윤곽 아래" : "") + mark("skyMark", sky));
  }

  ratio.oninput = gap.oninput = compare;
  for (const [key, button] of Object.entries(buttons)) {
    const title = button.textContent;
    button.onclick = () => {
      const hit = profile.hits[selected];
      pins[key] = { latitude: hit.lat, longitude: hit.lon, elevationM: hit.height,
        radiusKm: plan.radiusKm, label: number(selected) };
      button.textContent = `${title} · ${number(selected)}`;
      compare();
    };
  }

  function reset(message = "") {
    selected = -1;
    profile = null;
    marks.clearLayers();
    list.replaceChildren();
    plot.hidden = label.hidden = $("useDepth").disabled = true;
    for (const button of Object.values(buttons)) button.disabled = true;
    info.textContent = message;
    if (!site) return;
    const target = [plan.latitude, plan.longitude];
    L.circleMarker(target, { radius: 5, color: "#99420d", interactive: false }).addTo(marks);
    L.circleMarker([site.lat, site.lon], { radius: 5, color: "#006561", interactive: false }).addTo(marks);
    if (field.active) {
      field.controls.forEach((point, i) => {
        const icon = L.divIcon({ className: "field-pin", html: String(i + 1), iconSize: [24, 24] });
        L.marker([point.latitude, point.longitude], { icon, interactive: false, keyboard: false }).addTo(marks);
      });
    } else {
      map.fitBounds([[site.lat, site.lon], target], { padding: [28, 28], maxZoom: 17, animate: false });
    }
  }

  function choose(i) {
    selected = i;
    const { hits, missing } = profile;
    const hit = hits[i];
    for (const group of [list, plot, $("depthMap")]) {
      for (const el of group.querySelectorAll("[data-depth]")) {
        el.setAttribute("aria-pressed", String(+el.dataset.depth === i));
      }
    }
    const p = project(site, field.active && hit ? field.planRay(hit) : direction, focal, lens);
    const inside = p && Math.abs(p[0]) <= width / 2 && Math.abs(p[1]) <= height / 2;
    label.hidden = !inside || !hit;
    $("useDepth").disabled = !hit;
    for (const button of Object.values(buttons)) button.disabled = !hit;
    if (hit) {
      label.textContent = `${number(i)} ${hit.state}`;
      if (inside) {
        label.style.left = `clamp(56px, ${50 + p[0] / width * 100}%, 100% - 56px)`;
        label.style.top = `clamp(18px, ${50 + p[1] / height * 100}%, 100% - 18px)`;
      }
      info.textContent = `${number(i)} ${hit.lat.toFixed(6)}°, ${hit.lon.toFixed(6)}° · ${hit.m.toFixed(1)} m · ${hit.state}` +
        (inside ? "" : " · 예상 사진 화각 밖");
    } else info.textContent = hits.length ? "거리와 해발을 비교해 교차 번호를 선택하세요." : "확인된 교차점 없음";
    info.textContent += ` · ${Math.round(profile.samples.at(-1).m)} m까지 ` +
      (site.height.wordAt ? "DEM 격자" : "30 m 간격 DEM 보간") +
      (missing ? " · 일부 표고 누락" : "");
    if (field.active && hit) info.textContent += field.compare(hit);
  }

  function drawSection() {
    const { samples, hits } = profile;
    const limit = hits.length ? Math.min(samples.at(-1).m, hits.at(-1).m * 1.1 + 60) : samples.at(-1).m;
    const section = samples.filter(s => s.m <= limit);
    const values = section.filter(s => !s.unknown).flatMap(s => [s.height, s.line]);
    const low = Math.min(...values), high = Math.max(...values);
    const x = m => 36 + 888 * m / limit;
    const y = h => 230 - 190 * (h - low) / Math.max(1, high - low);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, 960, 280);
    for (const key of ["height", "line"]) {
      ctx.beginPath();
      ctx.strokeStyle = key === "height" ? "#006561" : "#bd490e";
      ctx.lineWidth = 4;
      let connected = false;
      for (const s of section) {
        if (!s.unknown) ctx[connected ? "lineTo" : "moveTo"](x(s.m), y(s[key]));
        connected = !s.unknown;
      }
      ctx.stroke();
    }
    ctx.fillStyle = "#153a40";
    ctx.font = "24px sans-serif";
    ctx.fillText(`해발 ${low.toFixed(1)} ~ ${high.toFixed(1)} m`, 22, 27);
    ctx.fillText("촬영지 0 m", 22, 268);
    ctx.textAlign = "right";
    ctx.fillText(`${Math.round(limit)} m`, 938, 268);
    ctx.textAlign = "left";
    plot.replaceChildren(canvas);
    plot.hidden = false;
    hits.forEach((hit, i) => {
      const b = button(i);
      b.style.left = `${x(hit.m) / 9.6}%`;
      b.style.top = `${y(hit.height) / 2.8}%`;
      plot.append(b);
    });
    canvas.onclick = e => {
      if (field.active) return;
      const m = (960 * e.offsetX / canvas.clientWidth - 36) * limit / 888;
      const sample = section.reduce((a, b) => Math.abs(a.m - m) < Math.abs(b.m - m) ? a : b);
      if (sample.unknown || !sample.m) return reset("촬영지와 표고 누락 지점은 선택할 수 없습니다.");
      ground(sample.lat, sample.lon, sample.height);
    };
  }

  function button(i) {
    const b = document.createElement("button");
    b.dataset.depth = i;
    b.textContent = number(i);
    b.onclick = () => choose(i);
    return b;
  }

  function inspect(ray, point) {
    pause();
    reset();
    direction = ray;
    profile = terrainDepths(site, ray, point);
    const { hits } = profile;
    drawSection();
    if (hits.length) {
      const path = [[site.lat, site.lon], ...hits.map(h => [h.lat, h.lon])];
      L.polyline(path, { interactive: false, color: "#006561", weight: 2 }).addTo(marks);
      map.fitBounds(path, { padding: [28, 28], maxZoom: 18, animate: false });
    }
    hits.forEach((hit, i) => {
      const b = button(i);
      b.append(` ${hit.m.toFixed(1)} m · 해발 ${hit.height.toFixed(1)} m · ${hit.state} · ${hit.missing ? "앞쪽 결측" : "DEM"}`);
      list.append(b);
      const icon = L.divIcon({ html: button(i), className: "depth-pin", iconSize: [44, 44] });
      L.marker([hit.lat, hit.lon], { icon, keyboard: false }).addTo(marks);
    });
    choose(field.active ? -1 : point ? hits.findIndex(h => h.m === point.m) : 0);
  }

  function ground(lat, lon, elevationM) {
    if (!Number.isFinite(elevationM)) return reset("이 지점은 표고 자료가 없습니다.");
    const ray = viewpoint({ ...plan, latitude: lat, longitude: lon, elevationM }, site.lat, site.lon,
      site.height, site.tripodM);
    if (!ray.observer) return reset(`촬영지와 다른 표고 셀에서 반경 ${plan.radiusKm} km 안의 지점을 선택하세요.`);
    inspect(ray, { lat, lon, m: ray.distance, height: elevationM });
  }

  photo.onclick = e => {
    if (!site || field.active) return;
    const box = photo.getBoundingClientRect();
    inspect(photoDirection(site, ((e.clientX - box.left) / box.width - 0.5) * width,
      ((e.clientY - box.top) / box.height - 0.5) * height, focal, lens));
  };
  $("centerRay").onclick = () => inspect(site);
  $("cancelDepth").onclick = () => {
    field.cancel();
    reset("기존 전경을 유지했습니다.");
    $(field.active ? "fieldInspect" : "centerRay").focus();
  };
  $("depth").onkeydown = event => {
    if (event.key !== "Escape") return;
    if (!plot.hidden) $("cancelDepth").click();
    else if (field.active) $("fieldClose").click();
  };
  $("useDepth").onclick = () => {
    const hit = profile?.hits[selected];
    if (!hit) return;
    confirm({ latitude: hit.lat, longitude: hit.lon, elevationM: hit.height });
  };
  return current => {
    if (site === current) return;
    site = current;
    $("groundMark").hidden = $("skyMark").hidden = true;
    $("depth").hidden = !site;
    if (!site && !map) return;
    if (!map) {
      map = L.map("depthMap", { maxZoom: 21, zoomAnimation: false, scrollWheelZoom: false });
      addTerrain(L, map);
      marks = L.layerGroup().addTo(map);
      const base = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxNativeZoom: 19, maxZoom: 21,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      });
      $("depthBase").onclick = e => {
        map.hasLayer(base) ? base.remove() : base.addTo(map);
        e.target.setAttribute("aria-pressed", String(map.hasLayer(base)));
      };
      map.on("click", e => {
        const { lat, lng } = e.latlng;
        if (field.active) field.locate(lat, lng);
        else ground(lat, lng, site.height(lat, lng));
      });
    }
    field.setSite(site);
    map.invalidateSize();
    reset();
    if (site) compare();
  };
}
