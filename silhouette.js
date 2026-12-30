import { coverage, ridge, sightSections, skyEdge, skyLimit } from "./alignment.js";
import { localPoint, roofBlocker, roofEdges } from "./roof.js";

const rad = Math.PI / 180;

// 센서 중심에서 오른쪽·아래쪽으로 잰 좌표를 촬영지의 방위와 고도로 되돌린다.
export function photoDirection(site, x, y, focal, lens) {
  if (lens) {
    [x, y, focal] = lens.inverse(x, -y, focal);
    y = -y;
  }
  const sin = Math.sin(site.alt * rad), cos = Math.cos(site.alt * rad);
  const forward = focal * cos + y * sin;
  return { az: site.az + Math.atan2(x, forward) / rad,
    alt: Math.atan2(focal * sin - y * cos, Math.hypot(x, forward)) / rad };
}

// 전경 기준 방향을 광축으로 회전한다. +x는 오른쪽, +y는 사진 아래쪽이다.
export function project(site, { az, alt }, focal, lens) {
  const d = (az - site.az) * rad, h = alt * rad, f = site.alt * rad;
  const ahead = Math.cos(h) * Math.cos(d);
  let depth = Math.sin(h) * Math.sin(f) + ahead * Math.cos(f);
  let x = Math.cos(h) * Math.sin(d), y = Math.sin(h) * Math.cos(f) - ahead * Math.sin(f);
  if (lens) [x, y, depth] = lens.rotate(x, y, depth);
  if (depth <= 0) return;
  const k = focal / depth;
  return [k * x, -k * y];
}

// 같은 지점과 렌즈로 투영한 달 위상 또는 천체 윤곽
export function paintBody(ctx, a, r, pixel, moon, disk = new Path2D()) {
  ctx.fillStyle = ctx.strokeStyle = "#ffcd63";
  ctx.lineWidth = 2;
  let connected = false, complete = true;
  for (let j = 0; r.ellipse !== null && j <= 120; j++) {
    const p = pixel(skyEdge(a, r, j * Math.PI / 60));
    if (p) {
      if (connected) disk.lineTo(...p);
      else disk.moveTo(...p);
    }
    connected = !!p;
    complete &&= connected;
  }
  if (moon && complete && r.light) {
    const { fraction, angle } = r.light;
    ctx.save();
    ctx.clip(disk);
    ctx.fillStyle = fraction === 1 ? "#ffcd63" : "#293948";
    ctx.strokeStyle = "#bfccd5";
    ctx.fill(disk);
    ctx.stroke(disk);
    if (angle !== null) {
      const arc = new Path2D(), boundary = new Path2D();
      // 태양 방향을 +x로 놓고 반원의 x만 줄이거나 뒤집어 명암 경계를 만든다.
      for (let j = 0; j <= 60; j++) {
        const t = (j - 30) * Math.PI / 60;
        const x = (1 - 2 * fraction) * Math.cos(t), y = Math.sin(t);
        const limb = pixel(skyEdge(a, r, angle + t));
        const terminator = pixel(skyEdge(a, r, angle + Math.atan2(y, x), Math.hypot(x, y)));
        if (limb) arc.lineTo(...limb);
        if (terminator) boundary.lineTo(...terminator);
      }
      const lit = new Path2D(arc);
      lit.addPath(boundary);
      ctx.fillStyle = ctx.strokeStyle = "#ffcd63";
      ctx.fill(lit, "evenodd");
      ctx.stroke(arc);
      ctx.strokeStyle = "#fff8de";
      ctx.lineWidth = 1.5;
      ctx.stroke(boundary);
    }
    ctx.restore();
  } else ctx.stroke(disk);
  return disk;
}

// 지점이 아닌 사진 속 방향이다. 초점거리로 나눈 센서 좌표에서 비율을 적용한다.
export function skyBetween(site, left, right, ratio, gap, lens) {
  for (const [side, edge] of [["왼쪽", left], ["오른쪽", right]]) {
    if (edge.foreground !== "통과") return { reason: `${side} 경계 ${edge.foreground}` };
  }
  const a = project(site, left, 1, lens), b = project(site, right, 1, lens);
  if (!a || !b) return { reason: "경계가 카메라 뒤에 있습니다." };
  if (Math.abs(b[0] - a[0]) < 1e-9) return { reason: "두 경계가 겹칩니다." };
  if (a[0] > b[0]) return { reason: "좌우 경계의 순서가 바뀌었습니다." };
  const x = a[0] + (b[0] - a[0]) * ratio;
  // 기울어진 카메라에서는 같은 열도 높이에 따라 방위가 달라진다.
  // 윤곽과 간격을 반영한 방향이 원래 열에 돌아오는지 확인한다.
  let y = 0;
  for (let i = 0; i < 12; i++) {
    const { az } = photoDirection(site, x, y, 1, lens);
    const line = ridge(site, az);
    if (line.missing || !line.edges.length) return { reason: "윤곽 표고 미확인" };
    const alt = line.edges[0] + gap;
    const sky = { az: (az + 360) % 360, alt };
    const p = project(site, sky, 1, lens);
    if (!p || Math.abs(alt) >= 90) return { reason: "간격이 투영 범위를 벗어납니다." };
    if (Math.abs(p[0] - x) < 1e-8) return sky;
    y = p[1];
  }
  return { reason: "이 가로 위치에서 윤곽 방향을 확정할 수 없습니다." };
}

export function centerSight(site, result, contact) {
  if (result.buildings) return result.buildings.center.reason;
  if (site.buildingTrace) return roofBlocker(site, result.azimuth, result.altitude);
  const [, sky] = sightSections(site, result, contact);
  const entry = sky.blocks[0]?.entry;
  if (!entry) {
    if (!sky.gaps.length) return `통과 · ${(sky.limit / 1000).toFixed(1)} km까지 검사`;
    return (sky.gaps[0].m >= skyLimit(site) ? "기본 범위 통과 · 원거리 미확인" : "표고 미확인") + coverage(sky.trace);
  }
  const { m } = entry;
  const where = Math.abs(m - site.distance) <= 30 ? "전경 부근" :
    m < site.distance ? "중간 지형" : "전경 뒤 지형";
  return (sky.first ? "" : "최초 위치 미확인 · ") + `${where} 가림 · ${Math.round(m)} m` + coverage(sky.trace);
}

// 기울어진 사진에서는 같은 방위도 행마다 x가 다르다. 각 화소를 역투영해
// 그 방향의 가장 가까운 가시 면만 칠하고, 자료 공백을 가로질러 잇지 않는다.
export function silhouette(site, width, height, focal, lens, limitM, maskTerrain = false) {
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  const ctx = layer.getContext("2d");
  const image = ctx.createImageData(width, height);
  const { pitch = 0, c = 1, s = 0, cr = 1, sr = 0 } = lens ?? {};
  const sin = Math.sin(site.alt * rad + pitch), cos = Math.cos(site.alt * rad + pitch);
  const span = Math.abs(cr) * width + Math.abs(sr) * height;
  const rise = Math.abs(sr) * width + Math.abs(cr) * height;
  const near = focal * c * cos - rise / 2 * Math.abs(sin) - span / 2 * Math.abs(s * cos);
  const half = near <= 0 ? Math.PI : Math.atan2(span / 2 * c + focal * Math.abs(s), near);
  const origin = site.scene?.origin ?? (site.buildingTrace && localPoint(site.lat, site.lon));
  // 지형은 사진 한 열당 두 구간으로 방위를 나눈다. 이웃한 능선의 높이는 섞지 않는다.
  const count = Math.ceil(span) * (origin ? 1 : 2);
  const azimuths = Array.from({ length: count + 1 }, (_, i) => site.az + (2 * i / count - 1) * half / rad);
  if (!origin && site.height.queueRays?.(site, azimuths, limitM)) {
    return { layer, caption: "시선 방향 표고를 읽는 중", rays: [] };
  }
  const rays = azimuths.map(az => {
    const ray = origin ? roofEdges(origin, site.eye, az, site.scene?.blocks, site.scene?.limit) : ridge(site, az, limitM);
    return { az, ...ray };
  });
  // 표고를 아는 시선만 모의 설면으로 채울 수 있게 한다.
  const mask = maskTerrain && !origin ? ctx.createImageData(width, height) : null;
  const line = [159, 224, 213, 255], face = [39, 93, 99, 255], rear = [65, 119, 123, 255];
  const unknown = [231, 202, 153, 145];
  for (let row = 0; row < height; row++) {
    const v = row + 0.5 - height / 2;
    for (let col = 0; col < width; col++) {
      const dx = col + 0.5 - width / 2;
      const u = cr * dx - sr * v, y = sr * dx + cr * v;
      const x = c * u - s * focal, depth = c * focal + s * u;
      const forward = depth * cos + y * sin;
      const up = depth * sin - y * cos;
      const ray = rays[Math.round((Math.atan2(x, forward) / half + 1) * count / 2)];
      const alt = Math.atan2(up, Math.hypot(x, forward)) / rad;
      const index = ray.edges.findIndex(edge => edge >= alt);
      const offset = 4 * (row * width + col);
      if (index >= 0) {
        const edge = (!ray.missing || origin) && (ray.edges[index] - alt) * rad * focal < 3;
        image.data.set(edge ? line : index ? rear : face, offset);
        if (mask && !ray.missing) mask.data[offset + 3] = 255;
      } else if (ray.missing && alt <= ray.blockedBelow) {
        image.data.set((col + row) % 18 < 3 ? line : face, offset);
      } else if (ray.missing && (col + row) % 18 < 3) {
        image.data.set(unknown, offset);
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  const missing = rays.some(ray => ray.missing);
  const known = rays.some(ray => ray.edges.length);
  const source = origin ? "3DBAG LoD2.2 지붕" : "국토지리원 DEM 능선";
  const caption = !known && !missing ? `${source} · 화각 내 표본 없음` :
    source + (missing ? ` · ${known ? "일부" : "전체"} 높이 미확인(사선)` : "") +
    (rays.some(ray => ray.far) ? " · 원거리 능선 일부 미확인" : "");
  return { layer, caption, rays, mask };
}
