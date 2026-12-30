import { roadLabel } from "./fuji-ground.js";
import { framing, targetLabel } from "./alignment.mjs";
import { skyLimit, pointGeometry, skyPosition } from "./alignment.js";
import { paintBody, project, silhouette } from "./silhouette.js";
import { accessAt } from "./access.js";
import { tag } from "./composition.js";
import { previewFor, landscape, scene as sketch } from "./fuji-scene.js";
import { paintSky } from "./studio-photo.js";
import { lightAt, rankShot, scanDay, shotOrder } from "./shot-search.js";

const el = id => document.getElementById(id);
const coords = site => [site.lat, site.lon].map(n => n.toFixed(6)).join(", ");
const sight = (what, terrain, building) =>
  `${what}  ·  지형 ${terrain?.state ?? "미검사"}  ·  건물 ${building?.state ?? "미검사"}`;

function paintPhoto(plan, site, result, scene, minute, light) {
  const canvas = el("photoView");
  const lens = framing(plan);
  const scale = 480 / Math.max(plan.sensorWidthMm, plan.sensorHeightMm);
  const focal = plan.focalLengthMm * scale;
  canvas.width = Math.max(1, Math.round(plan.sensorWidthMm * scale));
  canvas.height = Math.max(1, Math.round(plan.sensorHeightMm * scale));
  const ctx = canvas.getContext("2d");
  const w = canvas.width / 2, h = canvas.height / 2;
  const pixel = dir => project(site, dir, focal, lens);
  const center = pixel({ az: result.azimuth, alt: result.altitude });
  const inside = center && Math.abs(center[0]) <= w && Math.abs(center[1]) <= h;
  const cross = pixel({ az: site.az, alt: site.alt });
  const name = targetLabel(plan);
  const terrain = inside && site.height?.sourceAt && previewFor(plan, site);
  if (terrain) ctx.drawImage(paintSky(1200,800,light),0,0,canvas.width,canvas.height);
  ctx.translate(w, h);
  const gold = "#ffcf71";
  if (inside && cross) {
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.moveTo(...cross);
    ctx.lineTo(...center);
    ctx.strokeStyle = "#f9e8bcaa";
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (result.ellipse || result.radiusDeg) {
    const disk = paintBody(ctx, site, result, pixel, plan.target === "moon");
    if (inside && result.ellipse) {
      ctx.fillStyle = "#ffcf7126";
      ctx.fill(disk);
    }
  }
  if (inside && plan.target !== "moon") {
    ctx.fillStyle = gold;
    ctx.beginPath();
    ctx.arc(...center, 3.5, 0, 2 * Math.PI);
    ctx.fill();
  }
  if (scene?.site !== site || !scene.rays.length) {
    scene = { site, ...silhouette(site, canvas.width, canvas.height, focal, lens, skyLimit(site), !!site.height?.sourceAt) };
  }
  // 가림 검사의 실제 윤곽으로 설면을 자른다. 결측 사선과 건물 윤곽은 그대로 둔다.
  ctx.drawImage(scene.layer, -w, -h);
  if (terrain && scene.mask) {
    if (!scene.texture || scene.textureLight !== light) {
      const texture = document.createElement("canvas");
      texture.width = canvas.width;
      texture.height = canvas.height;
      const brush = texture.getContext("2d");
      brush.putImageData(scene.mask, 0, 0);
      brush.globalCompositeOperation = "source-in";
      landscape(brush, plan, {...terrain, light}, 720);
      scene.texture = texture;
      scene.textureLight = light;
    }
    ctx.drawImage(scene.texture, -w, -h);
  }
  if (cross) {
    ctx.translate(...cross);
    ctx.beginPath();
    ctx.moveTo(-10, 0);
    ctx.lineTo(10, 0);
    ctx.moveTo(0, -10);
    ctx.lineTo(0, 10);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#0b2131";
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "white";
    ctx.stroke();
  }
  const format = (az, alt) => `방위 ${az.toFixed(2)}° · 고도 ${alt.toFixed(2)}°`;
  const off = inside ? "" : " · 중심이 화면 밖";
  const near = inside && cross && Math.abs(center[0]-cross[0]) < 100 && Math.abs(center[1]-cross[1]) < 36;
  const place = (id, label, p, hide) => tag(el(id), label, p ? 50 + 50*p[0]/w : 0,
    p ? 50 + 50*p[1]/h : 0, hide || !p || Math.abs(p[1]) > .82*h, id === "photoSkyTag" ? 34 : 16);
  place("photoFrontTag", "전경", cross, false);
  place("photoSkyTag", name, center, !inside || near || name.length > 8);
  el("photoFrontName").textContent = plan.name || "전경";
  el("photoHatch").hidden = !scene.rays.some(ray => ray.missing);
  el("skyKey").textContent = name + off;
  const shift = (n, negative, positive) => Math.abs(n) < .005 ? "0°" : (n < 0 ? negative : positive) + " " + Math.abs(n).toFixed(2) + "°";
  const relative = inside && Number.isFinite(result.x) && Number.isFinite(result.y)
    ? `${shift(result.x, "왼쪽", "오른쪽")} · ${shift(result.y, "아래", "위")}`
    : result.altitude < 0 ? "지평선 아래" : "화각 밖";
  el("photoOffset").textContent = `${name} 중심 · ${relative}`;
  el("photoDirection").textContent = `전경 ${format(site.az, site.alt)}\n${name} ${format(result.azimuth, result.altitude)}${off}`;
  el("photoSight").textContent = [
    sight("전경", site.trace, site.fujiBuilding),
    sight("천체", result.trace ?? result.skyTrace, result.fujiBuilding),
  ].join("\n");
  el("photoSource").textContent = `${scene.caption} · 지상 ${site.tripodM} m · ${plan.focalLengthMm} mm` +
    (site.trace?.estimated ? " · 전경 셀 내부는 표면으로 추정" : "") +
    " · 건물은 시선만 검사하며 수목과 실제 밝기는 반영하지 않습니다.";
  if (terrain) el("photoSource").textContent += " · 하늘·설면은 모의 표현";
  canvas.setAttribute("aria-label", `${el("photoTitle").textContent} · ${el("photoDirection").textContent} · ${scene.caption}`);
  return scene;
}

function frontAdvice(sites) {
  if (sites.some(s => s.observer && s.foreground === "통과")) return "";
  if (sites.every(s => s.foreground === "반경 밖")) return "모두 검색 반경 밖입니다. 전경에 가까운 구역으로 옮기세요.";
  if (sites.every(s => !Number.isFinite(s.ground))) return "지면 표고가 없습니다. 자료 범위와 연결 상태를 확인하세요.";
  if (sites.some(s => s.trace?.reason === "전경과 같은 표고 셀")) {
    return "전경과 같은 표고 셀의 가림을 구별할 수 없습니다. 다른 기준점을 고르거나 정상부에서 선택한 셀의 표면 추정을 검토하세요.";
  }
  return "전경까지 시선이 통과한 지점이 없습니다. 시간 대신 검사 구역을 옮기거나 보이는 능선으로 기준점을 바꾸세요.";
}

// 한 구역 안에서 시각을 바꿔도 하루 탐색 결과와 같은 지점의 지형은 재사용한다.
export function shotFinder(choose, pause, verdict) {
  const panel = el("shotFinder"), action = el("findDay"), note = el("searchNote");
  const choices = el("dayChoices"), more = el("moreShots");
  let current, controller, scene, matches;
  function reset() {
    controller?.abort();
    current = controller = scene = matches = undefined;
    el("shotSummary").textContent = el("photoSource").textContent = note.textContent = "";
    if (!el("siteView").hidden) el("locationDetail").open = true;
    panel.hidden = el("daySearch").hidden = el("siteView").hidden = el("dayShots").hidden = true;
    el("mapDay").textContent = "하루 후보 찾기";
    action.textContent = "이 구역 하루 탐색";
    choices.replaceChildren();
    el("nowShots").replaceChildren();
  }
  function buttons(container, list, minute, limit) {
    const { sites, rows, packed } = current;
    const items = list.slice(0, limit);
    for (const [i, shot] of items.entries()) {
      let button = container.children[i];
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        container.append(button);
      }
      const site = sites[shot.index];
      const time = minute === undefined ? shot.best : minute;
      const range = shot.start === shot.end ? rows[time].label :
        `${rows[shot.start].label}–${rows[shot.end].label} · 최적 ${rows[time].label}`;
      const scope = packed ? (shot.partial ? "원거리 미확인" : "지형·건물 통과") :
        (shot.partial ? "건물·원거리 미확인" : "건물 미확인");
      const summary = `${range} · ${shot.light} · ${scope} · ${shot.open ? "개방 근거 있음" : "접근 미확인"}\n${coords(site)}`;
      const terrain = packed && current.plan.target==="moon" && previewFor(current.plan,site);
      const key = summary + (terrain ? ":image" : "");
      if (button.dataset.summary !== key) {
        button.dataset.summary=key;
        button.replaceChildren();
        if (terrain) {
          const sky = skyPosition(current.plan, site, rows[time].time);
          const { result } = pointGeometry(current.plan, site, sky);
          const point = framing(current.plan).project(result.x,result.y);
          const photo=document.createElement("canvas");
          const scale=204/Math.max(current.plan.sensorWidthMm,current.plan.sensorHeightMm);
          photo.width=Math.max(1,Math.round(scale*current.plan.sensorWidthMm));
          photo.height=Math.max(1,Math.round(scale*current.plan.sensorHeightMm));
          photo.setAttribute("aria-hidden","true");
          terrain.light = shot.light;
          sketch(photo.getContext("2d"),current.plan,terrain,point,result.radiusDeg,300);
          button.append(photo);
        }
        const caption=document.createElement("span");
        caption.textContent=summary;
        button.append(caption);
      }
      button.setAttribute("aria-pressed", current.fixed === site && current.minute === time);
      button.onclick = () => {
        if (current?.sites !== sites || current.rows !== rows) return;
        choose(site, time);
      };
    }
    while (container.children.length > items.length) container.lastChild.remove();
  }
  function findDay() {
    if (!controller && !matches && current) action.click();
  }
  function showMatches() {
    const limit = more.getAttribute("aria-expanded") === "true" ? matches.length : 3;
    buttons(choices, matches, undefined, limit);
    more.hidden = matches.length <= 3;
    more.textContent = limit === 3 ? `나머지 ${matches.length - 3}개 보기` : "세 개만 보기";
  }
  more.onclick = () => {
    more.setAttribute("aria-expanded", more.getAttribute("aria-expanded") !== "true");
    showMatches();
  };
  action.onclick = async () => {
    if (controller) {
      controller.abort();
      return;
    }
    pause();
    const { plan, sites, rows, evidence, packed } = current;
    controller = new AbortController();
    const { signal } = controller;
    action.textContent = "하루 탐색 취소";
    el("mapDay").textContent = "탐색 진행 보기";
    el("dayShots").hidden = false;
    more.hidden = true;
    more.setAttribute("aria-expanded", "false");
    matches = undefined;
    choices.replaceChildren();
    el("nowShots").hidden = false;
    const progress = n => { note.textContent = `${plan.date} · ${n}/${sites.length}곳 검사 중`; };
    progress(0);
    try {
      const results = await scanDay({ plan, sites, rows, evidence, verdict, signal, progress });
      signal.throwIfAborted();
      matches = results;
      el("nowShots").hidden = results.length > 0;
      const count = new Set(results.map(s => s.index)).size;
      const complete = results.filter(s => !s.partial);
      const night = new Set(complete.filter(s => s.light === "밤").map(s => s.index)).size;
      const when = `${plan.date} · ${plan.timeZone} · 1분 간격`;
      const scope = packed ? "지형·건물" : "지형만 (건물 미확인)";
      const found = `${scope} · 후보 ${count}곳, ${results.length}구간` + (["M31","custom"].includes(plan.target) ? ` · 야간 통과 ${night}곳` : "");
      note.textContent = results.length ? `${when} · ${found}. 시각을 누르면 해당 촬영지로 이동합니다.` :
        `${when} · 추천할 수 있는 구간이 없습니다. ${frontAdvice(sites) || "구역이나 날짜를 바꿔 보세요. 자료 부족과 출입 제한 지점은 제외합니다."}`;
      showMatches();
      el("shotHelp").textContent = "";
    } catch (error) {
      if (controller?.signal === signal)
        note.textContent = signal.aborted ? "하루 탐색을 취소했습니다." : "탐색 중단 · " + error.message;
    } finally {
      if (controller?.signal === signal) {
        action.textContent = "이 구역 하루 탐색";
        el("mapDay").textContent = matches ? "하루 결과 보기" : "하루 후보 찾기";
        controller = undefined;
      }
    }
  };
  function show(data, checks, counts, result) {
    const { sites, rows, minute, plan, evidence, packed, fixed } = data;
    if (current?.sites !== sites || current.rows !== rows || current.evidence !== evidence ||
        current.plan.dateDirection !== plan.dateDirection) reset();
    current = data;
    panel.hidden = el("daySearch").hidden = false;
    const { time, label } = rows[minute];
    const shots = [];
    for (const [index, check] of checks.entries()) {
      const shot = rankShot(plan, sites[index], time, evidence, check.style, check.error);
      if (shot) shots.push({ ...shot, index, best: minute });
    }
    shots.sort(shotOrder);
    const passed = shots.filter(s => !s.partial).length;
    const partial = shots.length - passed;
    el("mapCount").textContent = `${label} · ${packed ? "지형·건물" : "지형만"} 통과 ${passed}곳` + (partial ? ` · 원거리 미확인 ${partial}곳` : "");
    const subject = packed ? "구도·지형·건물" : "구도·지형";
    el("shotSummary").textContent = `${label} · ${subject} 통과 ${passed}곳` +
      (partial ? ` · 원거리 미확인 ${partial}곳` : "") + (!packed ? " · 건물 미확인" : "");
    const excluded = counts.passed + counts.partial - shots.length;
    const missingHeights = checks.filter(c => c.style === "missing" && c.state.includes("높이 누락")).length;
    const missingDetail = missingHeights ? ` (건물 높이 누락 ${missingHeights}곳)` : "";
    const why = [
      counts.outside && `구도 밖 ${counts.outside}곳`, counts.blocked && `지형 가림 ${counts.blocked}곳`,
      counts.building && `건물 가림 ${counts.building}곳`, counts.missing && `자료 부족 ${counts.missing}곳${missingDetail}`,
      counts.unchecked && `미검사 ${counts.unchecked}곳`, excluded && `수면·접근 제한 ${excluded}곳`,
    ].filter(Boolean);
    const help = matches ? "" : shots.length ? (shots.length > 3 ? "상위 3곳 표시" : "") :
      frontAdvice(sites) || "하루 탐색으로 위치와 시간을 함께 찾으세요.";
    const origin = fixed?.observer ? fixed : sites.find(s => s.observer);
    const light = origin && lightAt(origin, time);
    const warning = light && light !== "밤" && ["M31","custom"].includes(plan.target)
      ? `지금은 ${light}입니다. 어두운 하늘이 필요한 대상입니다. ` : "";
    el("shotWhy").textContent = [why.join(" · "), warning].filter(Boolean).join(". ");
    el("shotHelp").textContent = help;
    buttons(el("nowShots"), shots, minute, 3);
    el("nowShots").hidden = !!matches?.length;
    if (matches) showMatches();
    const visible = !!(packed && fixed?.observer && Number.isFinite(result?.altitude) && Number.isFinite(result.azimuth));
    // 1분 단위로 갱신할 때 사용자가 펼친 상세 정보는 그대로 둔다.
    const wasVisible = !el("siteView").hidden;
    if (visible !== wasVisible) el("locationDetail").open = !visible;
    el("siteView").hidden = !visible;
    if (!visible) return;
    const check = checks[sites.indexOf(fixed)];
    const state = check.style === "passed" ? "구도 일치" : check.state;
    const access = accessAt(evidence, [fixed.lat, fixed.lon], time);
    const road = fixed.mapGround ? " · " + roadLabel(fixed.mapGround) : "";
    el("photoTitle").textContent = `${label} · ${coords(fixed)} · ${state} · ${access.label ?? access.text}${road}`;
    scene = paintPhoto(plan, fixed, result, scene, minute, light);
  }
  return { reset, show, findDay };
}
