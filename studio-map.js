import { fov, rad, time } from "./studio-plan.js";
import {
  S,
  db,
  isGood,
  clamp,
  atMinute,
  selected,
  site,
  edit,
  trackIndex,
  pointName,
} from "./studio-model.js";
import { $, all, btn, active, ic } from "./studio-ui.js";
import { atlasUrl } from "./topography.js";

const { abs, tan, round, hypot, min, max } = Math;
const TAU = Math.PI * 2;
const pieces = new Map();
const overview = new Image();
overview.onload = scheduleMap;
overview.src = atlasUrl("overview");

function paintTiles(g, x0, y0, x1, y1) {
  const note = $("#terrainNote");
  let missing = false;
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      const x = i * 1024,
        y = j * 1024;
      if (x >= x1 || y >= y1 || x + 1024 < x0 || y + 1024 < y0) continue;
      const row = j + 5;
      const name = i + "-" + row;
      if (!pieces.has(name)) {
        const tile = new Image();
        tile.onload = tile.onerror = scheduleMap;
        tile.src = atlasUrl(name);
        pieces.set(name, tile);
      }
      const image = pieces.get(name);
      if (image.complete && image.naturalWidth) {
        g.drawImage(image, x, y, 1024, 1024);
      } else {
        // 상세 지도가 늦거나 빠진 구역에도 같은 범위의 128px 축소 지도를 유지
        if (overview.naturalWidth) {
          g.drawImage(overview, i * 128, row * 128, 128, 128, x, y, 1024, 1024);
        }
        if (image.complete) missing = true;
      }
    }
  note.hidden = !missing;
}

export function retryMap() {
  pieces.clear();
  scheduleMap();
}

const strokes = (ctx, x, y, t, color, size, outline, outer = 3, align = "center", weight = 650) => {
  ctx.font = weight + " " + size + 'px "ShotFont","Malgun Gothic",sans-serif';
  ctx.textBaseline = "middle";
  ctx.textAlign = align;
  ctx.lineJoin = "round";
  if (outer) {
    ctx.lineWidth = outer;
    ctx.strokeStyle = outline;
    ctx.strokeText(t, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(t, x, y);
};
const names = [
  [808, 765, "다누키호", "lake", 0.34],
  [938, 606, "시바강", "river", 0.83],
  [1167, 580, "시즈오카 축산기술연구소", "place", 1.1],
  [1193, 1007, "우치노", "area", 0.62],
  [627, 884, "규카무라 후지", "stay", 0.54],
  [816, 852, "남쪽 야영장", "tent", 0.55],
  [713, 722, "북쪽 야영장", "tent", 1.46],
  [442, 687, "도카이 자연보도", "trail", 0.66],
  [186, 853, "조자가타케", "peak", 0.55],
  [233, 1199, "텐시가타케", "peak", 0.55],
  [764, 527, "오다누키 습원", "trail", 0.76],
  [524, 586, "806 m", "height", 1.1],
  [546, 789, "679 m", "height", 1.6],
  [861, 1043, "672 m", "height", 1.42],
  [823, 651, "728 m", "height", 1.53],
  [1105, 872, "618 m", "height", 1.33],
  [1040, 458, "665 m", "height", 1.4],
  [1250, 1125, "니시후지 골프장", "place", 1.15],
  [629, 1316, "사오리", "area", 0.53],
  [929, 184, "이노카시라", "area", 0.62],
  [1674, 937, "가미이데", "area", 0.55],
  [1109, 1190, "아시가타", "area", 0.69],
  [1498, 268, "히토아나", "area", 0.72],
];
function mark(g, x, y, type, c, scale = 1) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  g.lineWidth = 1.7;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.beginPath();
  g.arc(0, 0, 10, 0, TAU);
  g.fillStyle = c;
  g.fill();
  g.strokeStyle = "#fff";
  g.stroke();
  g.strokeStyle = "#fff";
  g.lineWidth = 1.4;
  g.stroke(
    new Path2D(
      {
        tent: "M-6 4L1.2 -5M6 4L-1.2 -5M-5 4H5M0 1V4",
        peak: "M-6 4L-1 -5L3 2L4 0L6 4ZM-3 -1L-1 0L1 -1",
        trail: "M0 -6L-4 -.5H-2L-5 3H5L2 -.5H4ZM0 3V6",
        stay: "M-6 -3V4M-6 2H6M-2 2V-2H5Q6 -2 6 0V4M-4 -1L-4 0",
      }[type],
    ),
  );
  g.restore();
}
const screen = (x, y, w, h) => [w * 0.5 + (x - S.mapX) * S.zoom, h * 0.5 + (y - S.mapY) * S.zoom];
function mapNames(g, w, h, boxes = []) {
  const front = "#273f32";
  const halo = "rgba(255,252,238,.92)";
  for (const [a, b, s, t, z] of names) {
    if (S.zoom < z) continue;
    const [x, y] = screen(a, b, w, h);
    const lake = t === "lake",
      height = t === "height",
      area = t === "area",
      poi = ["trail", "tent", "stay", "peak"].includes(t);
    const fs = (lake ? 17 : height ? 11 : area ? 16 : 13) * (w < 500 ? 0.9 : w > 1460 ? 1.15 : 1);
    let width = s.length * fs + (poi ? 23 : 0);
    const x1 = x - width * 0.5,
      x2 = x + width * 0.5;
    if (x1 < 4 || x2 > w - 4 || y < 13 || y > h - 13) continue;
    if (boxes.some(([l, tp, r, bt]) => x2 > l && x1 < r && y + 12 > tp && y - 12 < bt)) continue;
    const color =
      lake || t === "river"
        ? "#154754"
        : height
          ? "#62583d"
          : poi
            ? t === "stay"
              ? "#7a446f"
              : "#29613d"
            : front;
    g.save();
    g.translate(x, y);
    if (lake) g.rotate(-0.16);
    if (poi) mark(g, -width / 2 + 7, 0, t, t === "stay" ? "#95608b" : "#36583f", w < 500 ? 0.91 : 1);
    strokes(
      g,
      poi ? 10 : 0,
      0,
      s,
      color,
      fs,
      halo,
      lake ? 2.5 : 3.5,
      "center",
      height ? 550 : lake ? 740 : 660,
    );
    g.restore();
    boxes.push([x1 - 6, y - 11, x2 + 6, y + 11]);
  }
}
function renderBase(el, w, h, dpr = 1.5) {
  if (el.width !== round(w * dpr) || el.height !== round(h * dpr)) {
    el.width = round(w * dpr);
    el.height = round(h * dpr);
  }
  const g = el.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const z = S.zoom,
    x0 = S.mapX - w / (2 * z),
    y0 = S.mapY - h / (2 * z);
  g.save();
  g.scale(z, z);
  g.translate(-x0, -y0);
  paintTiles(g, x0, y0, x0 + w / z, y0 + h / z);
  g.restore();
  return g;
}

function limits(w, h) {
  const zmin = max(w / db.map.size[0], h / db.map.size[1], 0.44);
  S.zoom = clamp(S.zoom, zmin, max(zmin, 5.5));
  const dx = w / S.zoom / 2,
    dy = h / S.zoom / 2;
  S.mapX = clamp(S.mapX, dx, db.map.size[0] - dx);
  S.mapY = clamp(S.mapY, dy, db.map.size[1] - dy);
}
export function fitMap(follow = false) {
  const el = $("#map");
  if (!el) return;
  const w = el.clientWidth,
    h = el.clientHeight,
    [l, t, r, b] = [0, 0, w, h];
  const W = max(220, r - l),
    H = max(130, b - t);
  const a = follow && selected() ? [site().pos] : S.list.map((v) => v.site.pos);
  if (!a.length) a.push([811, 784]);
  const X = a.map((p) => p[0]),
    Y = a.map((p) => p[1]);
  const Wspan = max(...X) - min(...X),
    Hspan = max(...Y) - min(...Y);
  const useW = follow ? 265 : 550;
  const useH = follow ? 190 : 405;
  const z = max(
    0.44,
    min(W / useW, H / useH, (W - (W < 515 ? 70 : 112)) / max(Wspan, 2), (H - 101) / max(Hspan, 2)),
  );
  S.zoom = max(w / db.map.size[0], h / db.map.size[1], z);
  const mx = (min(...X) + max(...X)) / 2,
    my = (min(...Y) + max(...Y)) / 2;
  const ax = follow ? 0.42 : W < 550 ? 0.45 : 0.43,
    ay = follow ? 0.56 : H < 315 ? 0.47 : 0.61;
  const marginX = min(W / 2, (Wspan * S.zoom) / 2 + (W < 515 ? 31 : 46));
  const marginY = min(H / 2, (Hspan * S.zoom) / 2 + 42);
  S.mapX = mx + (w * 0.5 - l - clamp(W * ax, marginX, W - marginX)) / S.zoom;
  S.mapY = my + (h * 0.5 - t - clamp(H * ay, marginY, H - marginY)) / S.zoom;
  limits(w, h);
}
function viewLine(g, w, h, x, y, p) {
  const val = atMinute(),
    degrees = p.az;
  const e = (degrees - 90) * rad,
    offset = (val?.az - p.az) * rad;
  const half = (fov(S.lens) * rad) / 2;
  const theme = ["#10573e", "#164e34", "#fff"];
  const beam = hypot(w, h) * 1.4;
  const l = 0;

  g.save();
  g.translate(x, y);
  g.rotate(e);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(beam, -tan(half) * beam);
  g.lineTo(beam, tan(half) * beam);
  g.closePath();
  g.fillStyle = theme[0] + "2e";
  g.fill();
  g.strokeStyle = theme[0] + "88";
  g.lineWidth = 1.1;
  g.stroke();
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(beam, 0);
  g.lineWidth = 2;
  g.strokeStyle = theme[0];
  g.stroke();
  if (abs(offset) > 0.012) {
    g.rotate(offset);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(beam, 0);
    g.setLineDash([6, 5]);
    g.strokeStyle = theme[0];
    g.lineWidth = 1.5;
    g.stroke();
    g.setLineDash([]);
    g.rotate(-offset);
  }
  g.restore();
  const width = 140;
  if (w >= 570 && w - x > width * 1.04 + 33 && x > l - 80 && y > 0 && y < h) {
    const px = w - width - 18,
      py = y + tan(e) * (px - x);
    if (py < 82 || py > h - 164) return;
    const label = "후지산 · " + (p.distance / 1000).toFixed(1) + " km";
    g.save();
    g.translate(px, py);
    g.fillStyle = theme[1];
    g.beginPath();
    g.roundRect(0, -15, width, 30, 6);
    g.fill();
    g.fillStyle = theme[2];
    const m = new Path2D("M0 6 7 -6 11 0 14 -3 19 6Z");
    g.save();
    g.translate(10, 0);
    g.scale(0.87, 0.87);
    g.fill(m);
    g.restore();
    strokes(g, 33, 0, label, theme[2], 13.2, "", 0, "left", 740);
    g.restore();
  }
}
// 가까운 보정 위치부터 탐색해 서로 겹친 마커를 실제 표본과 인출선으로 연결
const shifts = [[0, 0]];
for (let ring = 1; ring <= 8; ring++) {
  for (let i = -ring; i <= ring; i++) {
    for (let j = -ring; j <= ring; j++) {
      if (max(abs(i), abs(j)) === ring) shifts.push([i * 18, j * 18]);
    }
  }
}
shifts.sort(([x, y], [a, b]) => hypot(x, y) - hypot(a, b));

function placeTags(w, h) {
  const markers = $("#pins"),
    boxes = [];
  const order = [selected(), ...S.list.filter((r) => r !== selected())].filter(Boolean);
  const large = w > 535,
    short = h < 375;
  const coords = order.map((r) => screen(...r.site.pos, w, h));
  const root = $("#map").getBoundingClientRect();
  const avoid = all(".map-container .avoid")
    .filter((e) => e.offsetWidth > 0)
    .map((e) => {
      const b = e.getBoundingClientRect();
      return [b.left - root.left - 3, b.top - root.top - 3, b.right - root.left + 3, b.bottom - root.top + 3];
    });
  if (selected()) {
    const [x, y] = coords[0],
      ey = y + (w - 90 - x) * tan((site().az - 90) * rad);
    if (w >= 570 && x < w - 170) avoid.push([w - (large ? 164 : 118), ey - 21, w, ey + 21]);
  }
  const intersect = (p, q) => p[0] < q[2] + 3 && p[2] > q[0] - 3 && p[1] < q[3] + 3 && p[3] > q[1] - 3;
  // 표본 좌표는 유지하고 좁은 곳의 터치 영역만 분리
  const shifted = [];
  for (const [x, y] of coords) {
    let target = [x, y];
    if (x >= 0 && x <= w && y >= 0 && y <= h) {
      for (const [u, v] of shifts) {
        const a = x + u,
          b = y + v;
        if (a < 19 || a > w - 19 || b < 19 || b > h - 19) continue;
        if (shifted.some(([i, j]) => max(abs(i - a), abs(j - b)) < 35)) continue;
        if (avoid.some((box) => intersect([a - 18, b - 18, a + 18, b + 18], box))) continue;
        target = [a, b];
        break;
      }
    }
    shifted.push(target);
  }
  const balls = shifted.map(([x, y]) => [x - 17, y - 22, x + 17, y + 17]);
  coords.forEach(([x, y], i) => {
    if (x !== shifted[i][0] || y !== shifted[i][1]) balls.push([x - 4, y - 4, x + 4, y + 4]);
  });
  const captions = [];
  for (const [j, r] of order.entries()) {
    const [x, y] = shifted[j],
      select = j === 0;
    const sx = coords[j][0] - x,
      sy = coords[j][1] - y;
    const stem =
      sx || sy
        ? '<i class="sample-link" style="width:' +
          hypot(sx, sy) +
          "px;transform:rotate(" +
          Math.atan2(sy, sx) +
          'rad)"></i>'
        : "";
    const compact = (!large || S.list.length > 5) && !select;
    const wide = large && !compact && S.list.length <= 4;
    let bw = wide ? 108 : compact ? 59 : 83,
      bh = wide ? 48 : 32,
      dx = 0,
      dy = -41,
      ok = false;
    const propose =
      short || !large
        ? [
            [0, -43],
            [0, 39],
            [-bw * 0.5 - 19, 0],
            [bw * 0.5 + 19, 0],
            [0, -73],
            [0, 70],
            [-18, -43],
            [18, -43],
            [-18, 39],
            [18, 39],
          ]
        : [
            [0, -44],
            [0, 41],
            [-bw * 0.5 - 18, -19],
            [bw * 0.5 + 18, 19],
            [0, -87],
            [-bw * 0.55, 46],
            [bw * 0.55, -46],
          ];
    for (let [offsetX, offsetY] of propose) {
      const tx = clamp(x + offsetX, bw / 2 + 6, w - bw / 2 - 6);
      const ty = y + offsetY + (wide ? 8 * Math.sign(offsetY) : 0);
      const box = [tx - bw / 2, ty - bh / 2, tx + bw / 2, ty + bh / 2];
      if (ty < bh / 2 + 5 || ty > h - bh / 2 - 5 || abs(tx - x) > bw + 10) continue;
      if ([...balls, ...boxes, ...avoid].some((b) => intersect(b, box))) continue;
      boxes.push(box);
      dx = tx - x;
      dy = ty - y;
      ok = true;
      break;
    }
    const label = trackIndex(S.list.indexOf(r)),
      timeCaption = time(r.m);
    const inFrame = x >= -10 && x <= w + 10 && y >= -10 && y <= h + 10;
    if (!inFrame) continue;
    const sl = ok ? max(0, hypot(dx, dy) - 13) : 0;
    const css =
      "--pin-x:" +
      x +
      "px;--pin-y:" +
      y +
      "px;--tag-x:" +
      dx +
      "px;--tag-y:" +
      dy +
      "px;--bw:" +
      bw +
      "px;--bh:" +
      bh +
      "px;--pin-angle:" +
      Math.atan2(dy, dx) +
      "rad;--leader:" +
      sl +
      "px;";
    const extra = wide ? "<small>길까지 " + r.site.road + " m</small>" : "";
    const box = ok
      ? '<i class="pinline"></i><span class="pinlabel"><span>' +
        (compact ? "" : "<b>" + label + "</b>") +
        timeCaption +
        "</span>" +
        extra +
        "</span>"
      : "";
    const hit = !edit() && isGood(r.site, S.minute);
    const status = select ? " current" : "";
    captions.push(
      btn(
        "pick-" + r.site.i,
        "",
        label + " " + pointName(r.site) + " " + timeCaption,
        "map-dot" + status + (hit ? " live" : edit() ? "" : " inactive") + (ok ? "" : " plain"),
        stem + box + '<i class="spot">' + (select ? ic("photo", 18) : label) + "</i>",
        'style="' + css + '" ' + active(select),
      ),
    );
  }
  const sig = captions.join("");
  if (markers._old !== sig) {
    markers._old = sig;
    markers.innerHTML = sig;
  }
  return [...boxes, ...balls, ...avoid];
}
export function drawMap() {
  const map = $("#map"),
    c = $("#terrain");
  if (!map || !c || !db) return;
  const w = map.clientWidth,
    h = map.clientHeight;
  if (!w || !h) return;
  limits(w, h);
  const g = renderBase(c, w, h, clamp(window.devicePixelRatio, 1, 2));
  const blocked = placeTags(w, h);
  mapNames(g, w, h, blocked);
  if (selected()) {
    const p = site(),
      [x, y] = screen(...p.pos, w, h);
    viewLine(g, w, h, x, y, p);
  }
  const m = 3.897 / S.zoom;
  const scale = [2000, 1000, 500, 250, 200, 100, 50, 20, 10].find((v) => v / m < min(125, w * 0.23)) ?? 10;
  const bar = $(".bar-scale");
  bar.style.width = scale / m + "px";
  bar.textContent = scale >= 1000 ? scale / 1000 + " km" : scale + " m";
  $("[data-do=zoomIn]").disabled = S.zoom >= 5.5;
  $("[data-do=zoomOut]").disabled = S.zoom <= max(w / db.map.size[0], h / db.map.size[1], 0.44) + 0.001;
}
let pendingMap;
export function scheduleMap() {
  if (pendingMap) return;
  pendingMap = requestAnimationFrame(() => {
    pendingMap = 0;
    drawMap();
  });
}

export function adjustZoom(f, x, y) {
  const el = $("#map"),
    w = el.clientWidth,
    h = el.clientHeight,
    z = S.zoom;
  x = (x ?? w / 2) - w / 2;
  y = (y ?? h / 2) - h / 2;
  S.zoom = clamp(z * f, max(0.44, w / db.map.size[0], h / db.map.size[1]), 5.5);
  S.mapX += x / z - x / S.zoom;
  S.mapY += y / z - y / S.zoom;
  limits(w, h);
  scheduleMap();
}
