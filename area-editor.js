import { buildings, loadDelftTerrain, latLon, localPoint, obstruction, roofSight } from "./roof.js";
import { basin, drawArea, mesh } from "./area-view.js";

const el = id => document.getElementById(id);
const labels = ["남서 끝", "남동 끝", "북동 끝"];
const source = {
  objectId: "NL.IMBAG.Pand.0503100000033689", source: "© 3DBAG by tudelft3d and 3DGI",
  edition: "AHN5 2023", license: "CC BY 4.0", resolution: "LoD2.2 · 1 mm 기록",
  horizontal: "RD New EPSG:28992", vertical: "NAP EPSG:5709",
};

export function setupArea(map, corners, snapshot, apply, openDirection) {
  const dialog = el("areaEditor"), pick = el("pickArea"), open = el("openArea");
  const yaw = el("areaYaw"), pitch = el("areaPitch"), zoom = el("areaZoom"), cut = el("areaCut");
  let center, rectangle, request, scene, shot, shooting;
  function selectArea(point) {
    center = point;
    rectangle?.remove();
    rectangle = L.rectangle([[-80, -80], [80, 80]].map(([x, y]) =>
      latLon([point[0] + x, point[1] + y])), {
      color: "#006760", dashArray: "6 5", weight: 2, interactive: false, fillOpacity: 0.06,
    }).addTo(map);
    el("roofAreaHint").textContent = "선택 구역 · 160 × 160 m";
  }
  pick.onchange = () => {
    if (pick.checked) el("roofAreaHint").textContent = "지도나 지붕 끝을 누르세요.";
    else {
      center = null;
      rectangle?.remove();
      el("roofAreaHint").textContent = "";
    }
  };
  map.on("click", ({ latlng }) => {
    if (pick.checked) selectArea(localPoint(latlng.lat, latlng.lng));
  });
  open.onclick = () => {
    shot = snapshot();
    const active = corners.find(p => {
      const [lat, lon] = latLon(p);
      return shot.plan?.latitude === lat && shot.plan.longitude === lon && shot.plan.elevationM === p[2];
    });
    const origin = center ?? active ?? corners[0];
    const points = corners.filter(p => Math.abs(p[0] - origin[0]) <= 80 && Math.abs(p[1] - origin[1]) <= 80);
    if (!points.length) {
      el("roofAreaHint").textContent = "구역에 높이가 확인된 지붕 끝이 없습니다. 다른 구역을 선택하세요.";
      return;
    }
    shot.points = points;
    shot.selection = points.includes(origin) ? origin : active;
    shot.center = [...origin.slice(0, 2), 0];
    shot.target = shot.fixed ?? active ?? points[0];
    el("areaSource").value = "delft";
    el("areaDetails").open = false;
    dialog.showModal();
    dialog.querySelector(".pickerBody").scrollTop = 0;
    load();
  };
  async function load() {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    const demo = el("areaSource").value === "basin";
    const points = demo ? basin.points : shot.points;
    const selected = demo ? 2 : Math.max(0, points.indexOf(shot.selection));
    scene = { demo, points, selected, center: demo ? basin.points[2] : shot.center,
      faces: [], select(index) { scene.selected = index; render(); } };
    shooting = cut.checked = false;
    yaw.value = 0;
    pitch.value = demo ? 10 : 30;
    zoom.value = 1;
    el("areaPoints").replaceChildren(...points.map((p, i) => {
      const button = document.createElement("button");
      button.textContent = demo ? ["① 앞턱", "② 서봉", "③ 분지 바닥", "④ 동봉"][i]
        : `${i + 1} · ${labels[corners.indexOf(p)]}`;
      button.onclick = () => scene.select(i);
      return button;
    }));
    scene.error = "표고 읽는 중";
    render();
    const result = demo ? { grid: basin } : await loadDelftTerrain(signal);
    if (signal.aborted) return;
    scene.grid = result.grid;
    scene.error = result.error;
    if (scene.grid) scene.faces = mesh(scene.grid, scene.center, demo);
    render();
  }
  function render() {
    const { demo, points, selected, grid, error } = scene;
    const point = points[selected];
    const position = demo ? [0, -38] : shot.position;
    const target = demo ? basin.points[2] : shot.target;
    const mode = demo ? "direct" : shot.mode;
    const height = demo ? 2 : shot.height;
    const sight = roofSight(position, point, demo ? { ...basin, datum: "NAP" } : grid, mode, height);
    const camera = [...position, sight.eye];
    const dx = target[0] - position[0], dy = target[1] - position[1];
    const ready = Number.isFinite(sight.eye);
    el("areaReturn").disabled = !ready;
    const angle = Math.PI / 180;
    const view = shooting ? {
      camera, yaw: Math.atan2(dx, dy), pitch: Math.atan2(sight.eye - target[2], Math.hypot(dx, dy)),
      zoom: 1, target,
    } : { yaw: yaw.valueAsNumber * angle, pitch: pitch.valueAsNumber * angle,
      zoom: zoom.valueAsNumber, cut: cut.checked };
    drawArea(el("areaTop"), scene, { top: true, yaw: 0, pitch: Math.PI / 2, zoom: 1 });
    drawArea(el("areaOrbit"), scene, view);
    el("yawDegrees").value = `${yaw.value}°`;
    for (const [i, button] of [...el("areaPoints").children].entries()) {
      button.setAttribute("aria-pressed", i === selected);
    }
    const wall = !demo && ready && obstruction(position, sight.eye, point, buildings);
    let status = [wall, sight.terrain].filter(Boolean).join(" · ");
    if (demo && !shooting && selected === 2) {
      const south = Math.cos(view.yaw);
      const blocked = south > 0 && basin.at(-20 * Math.tan(view.yaw), -20) > 20 * Math.tan(view.pitch) / south;
      status = cut.checked ? "단면" : blocked ? "① 앞턱에 가림" : "① 앞턱 가림 없음";
    }
    el("areaSight").textContent = `${shooting ? "촬영 시점" : "편집 시점"} · ${status} · ` +
      `촬영점 고정 (${position.map(v => v.toFixed(2)).join(", ")} m) · 눈높이 ${ready ? sight.eye.toFixed(3) + " m" : "미확인"}`;
    const name = el("areaPoints").children[selected].textContent;
    const terrain = error ?? (scene.faces.length ? "" : "구역 표고 누락");
    el("areaSelection").textContent = demo ? `${name} · 가상 높이 ${point[2]} m · 저장 안 됨`
      : `${name} · 해발 ${point[2].toFixed(3)} m · ${terrain || "가림 정밀도 미확인"}`;
    el("areaPosition").textContent = demo ? `가상 좌표 (${point.join(", ")}) m · 실제 계획에는 저장하지 않습니다.`
      : `33689 · RD ${(85000 + point[0]).toFixed(3)}, ${(446000 + point[1]).toFixed(3)} m · ` +
        `NAP ${point[2].toFixed(3)} m · ${latLon(point).join("°, ")}°`;
    el("areaData").textContent = demo ? "합성 표고 1 m · 번호는 가려져도 유지합니다."
      : `${terrain || "AHN DTM NAP1 · CC0 · 0.5 m (표시 2 m, 빈 곳은 결측)"} · ` +
        `${Object.values(source).join(" · ")}. 회색은 외곽만, 지붕 내부·가림 정밀도 미확인.`;
    el("areaApply").disabled = demo || !!error || !scene.faces.length || !shot.plan;
    const options = shot.plan?.options;
    el("areaDirection").disabled = el("areaApply").disabled || (!shooting && pitch.valueAsNumber === 90) ||
      !options?.points.some(p => p.id === options.editing && p.active);
  }
  for (const control of [yaw, pitch, zoom, cut]) control.oninput = () => {
    shooting = false;
    render();
  };
  el("areaReturn").onclick = () => {
    cut.checked = false;
    shooting = true;
    render();
  };
  el("areaSource").onchange = load;
  const close = () => { request.abort(); dialog.close(); };
  dialog.oncancel = () => request.abort();
  el("areaCancel").onclick = close;
  function confirm() {
    const point = scene.points[scene.selected];
    close();
    pick.checked = false;
    pick.onchange();
    const origin = { ...source, vertex: corners.indexOf(point), rdX: 85000 + point[0],
      rdY: 446000 + point[1], napM: point[2] };
    apply(point, { id: buildings[0].id, kind: "꼭짓점", point, origin });
    map.panTo(latLon(point));
  }
  el("areaApply").onclick = confirm;
  el("areaDirection").onclick = () => {
    confirm();
    openDirection(yaw.valueAsNumber, shooting ? shot.position : null);
  };
  return selectArea;
}
