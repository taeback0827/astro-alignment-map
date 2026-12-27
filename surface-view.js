import { rayPosition } from "./alignment.js";
import { readSurface, surfaceRay } from "./surface.js";

function describe(name, ray, check) {
  const lines = [`${name} · 방위 ${ray.az.toFixed(2)}°`];
  if (!check.sampled) lines.push("표면·수목 미확인");
  else if (!check.hits.length) lines.push("확인한 표본에서 간섭 없음");
  for (const hit of check.hits) {
    const kind = hit.kind === "CHM" ? "수관" : "미분류 표면";
    const overlap = hit.roofId == null ? "" : ` · 건물 #${hit.roofId} 교차점과 중복 가능`;
    lines.push(`${kind} 간섭 가능 · ${hit.distance.toFixed(2)} m (${hit.lat.toFixed(6)}, ${hit.lon.toFixed(6)})` +
      ` · 시선 최저 ${hit.line.toFixed(2)} m / 표면 ${hit.top.toFixed(2)} m${overlap}`);
  }
  if (check.missing) lines.push(`수관 아래 지면 누락 ${check.missing}곳 · 미확인`);
  if (check.gaps.length) lines.push("자료 없음 · " +
    check.gaps.map(([a, b]) => `${a.toFixed(1)}–${b.toFixed(1)} m`).join(", "));
  return lines.join("\n");
}

export function surfacePanel(panel) {
  const field = id => panel.querySelector("#surface" + id);
  const rows = field("Rows"), source = field("Source"), result = field("Result");
  const example = field("Example");
  let site, rays;
  function render() {
    if (panel.hidden || !panel.open) return;
    example.disabled = Boolean(rows.value.trim() || source.value.trim());
    field("Eye").textContent = `지면(DTM) ${site.ground.toFixed(2)} m · 카메라 해발 ${site.eye.toFixed(2)} m`;
    result.replaceChildren();
    try {
      const cells = readSurface(rows.value);
      if (cells.length) result.textContent = source.value.trim() || "출처·측정 시기·계절 미확인";
      for (const ray of rays) {
        // 전체 윤곽의 최단 건물 교차가 천체 중심과 다를 수 있음
        const roof = cells.length && ray.center && ray.roof
          ? site.height.fujiRay(site, ray.az, ray.alt, ray.basicM).hit : ray.roof;
        const check = surfaceRay(site, ray, cells, roof);
        const box = document.createElement("p");
        box.textContent = describe(ray.name, ray, check);
        box.classList.toggle("interference", check.hits.length > 0);
        result.append(box);
      }
    } catch (error) {
      result.textContent = error.message;
    }
  }
  panel.ontoggle = panel.oninput = render;
  example.onclick = () => {
    const distance = Math.min(20, site.distance / 2);
    const { lat, lon } = rayPosition(site, rays[0].az * Math.PI / 180, distance / 6371000);
    rows.value = `${lat.toFixed(7)}, ${lon.toFixed(7)}, ${Math.min(2, distance).toFixed(2)}, 8, CHM`;
    source.value = "합성 예시 · 시기·계절 미지정";
    render();
  };
  field("Clear").onclick = () => {
    source.value = rows.value = "";
    render();
  };
  return (current, body, sections, target) => {
    panel.hidden = !sections;
    if (!sections) {
      result.replaceChildren();
      return;
    }
    site = current;
    rays = [
      { name: "전경", az: sections[0].az, limit: sections[0].limit,
        alt: site.terrainAlt ?? site.alt, roof: site.fujiBuilding?.hit },
      { name: target + " 중심", az: sections[1].az, limit: sections[1].limit,
        alt: body.altitude, center: true, basicM: sections[1].basicM, roof: body.fujiBuilding?.hit }
    ];
    render();
  };
}
