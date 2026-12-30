import { axis, project, rad } from "./studio-plan.js";
import { S, db, dem, clamp } from "./studio-model.js";

const { abs, sin, cos, tan, atan, round, floor, hypot, max } = Math;
const TAU = Math.PI * 2;
function surface(w, h) {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  return el;
}
function random(seed = 1873) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}
const peaks = new Map();
function makeNoise() {
  const rng = random(71),
    n = 256,
    values = Float32Array.from({ length: n * n }, () => rng() - 0.5);
  const get = (x, y) => values[((y & 255) << 8) + (x & 255)];
  return (x, y) => {
    const a = floor(x),
      b = floor(y);
    let u = x - a,
      v = y - b;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    return (
      (get(a, b) * (1 - u) + get(a + 1, b) * u) * (1 - v) +
      (get(a, b + 1) * (1 - u) + get(a + 1, b + 1) * u) * v
    );
  };
}
const noise = makeNoise();
function bilinear(data, w, x, y) {
  const i = x | 0,
    j = y | 0,
    k = i + w * j,
    u = x - i,
    v = y - j;
  return (
    0.25 *
    ((data[k] * (1 - u) + data[k + 1] * u) * (1 - v) + (data[k + w] * (1 - u) + data[k + w + 1] * u) * v)
  );
}
// 음영과 설면은 모의 표현. 능선은 격자 높이를 투영해 결정
function tintRock(px, k, G, w, x, y, z, d) {
  const a = round(x) + round(y) * w,
    raw = G[a],
    coarse = 7 * w;
  const east = (G[a + 1] - G[a - 1]) * 0.032,
    south = (G[a + w] - G[a - w]) * 0.032;
  const dx = (G[a + 7] - G[a - 7]) * 0.00456,
    dy = (G[a + coarse] - G[a - coarse]) * 0.00456;
  const crest = (raw * 4 - G[a + 7] - G[a - 7] - G[a + coarse] - G[a - coarse]) * 0.025;
  const mid = G[a + 3] + G[a - 3] + G[a + 3 * w] + G[a - 3 * w] - 4 * raw;
  const gravel = noise(x * 0.89, y * 0.76),
    stain = noise(x * 0.039, y * 0.094);
  const chalk = noise(x * 0.095, y * 0.19) * 0.8 + stain * 0.65 + gravel * 0.46;
  const leeward = max(0, 0.5 * dy + 0.5 * south);
  const exposure = clamp(
    0.36 * east + 0.75 * south + 0.5 * dy + 0.22 * dx + 0.04 + crest * 0.06 + gravel * 0.11,
    -0.5,
    1.25,
  );
  const direct = clamp(exposure * 0.97 + 0.32, 0.02, 1);
  const hard = clamp(0.55 + 0.9 * (exposure - 0.09), 0, 1);
  const slope = hypot(east, south);
  const v = clamp(
    mid * 0.025 -
      crest * 0.9 +
      chalk * 0.49 +
      noise(x * 0.0031, y * 0.019) * 0.5 +
      (z - 2920) * 0.00165 -
      0.55 * (slope - 0.48) -
      0.21 * leeward -
      0.09,
    0,
    1,
  );
  const snow = v * v * (3 - 2 * v);
  const light = clamp(0.53 * hard + 0.47 * direct, 0, 1);
  const grit = gravel * 17 + chalk * 8 + 12 * crest;
  const ice = clamp(snow * (1 - 0.5 * max(0, slope - 0.78)), 0, 1);
  const shade = 1 - ice,
    base = clamp((z - 1600) / 1700, 0, 1);
  const r = shade * (22 + light * 49 + base * 13) + ice * (109 + light * 151) + grit;
  const g = shade * (33 + light * 34 + base * 7) + ice * (134 + light * 93) + grit * 0.82;
  const b = shade * (57 + light * 22 + base * 12) + ice * (181 + light * 30) + grit * 0.67;
  const haze = clamp(0.04 + (0.26 - base * 0.22) + (d - 14000) * 0.000013, 0.035, 0.23);
  px[k] = r * (1 - haze) + 201 * haze;
  px[k + 1] = g * (1 - haze) + 160 * haze;
  px[k + 2] = b * (1 - haze) + 169 * haze;
  px[k + 3] = 255;
}
// 원경은 약 62 m 간격이다. 음영은 저해상도 표고 기울기와 거리만 반영한다.
function tintDistant(px,k,area,x,y,z,d) {
  const j = Math.floor(x)+Math.floor(y)*area.w;
  const east = (area.arr[j+1] - area.arr[j]) / 248;
  const south = (area.arr[j+area.w] - area.arr[j]) / 248;
  const light = clamp(.42 + .38*east + .68*south,0,1);
  const haze = clamp(d/48000,0,.6);
  const shade = light * 32 + noise(x*.89,y*.94)*4 + noise(x*5.37,y*3.11)*3;
  const snow = clamp((z-2720)/700,0,1);
  px[k] = 25 + shade + 139*haze + snow*53;
  px[k+1] = 38 + shade*.84 + 114*haze + snow*72;
  px[k+2] = 58 + shade*.68 + 97*haze + snow*91;
  px[k+3] = 255;
}

export function mountain(p, l = 200, W = 1212) {
  const area = p.surroundings ?? (!p.patch && dem.surroundings);
  const key = [p.lat, p.lon, p.az, p.alt, p.ground, p.tripodM, p.patch?.x, p.patch?.y, p.patch?.w, !!area, l, W].join("/");
  if (peaks.has(key)) return peaks.get(key);
  const H = round((W * 2) / 3),
    c = surface(W, H),
    ctx = c.getContext("2d"),
    image = ctx.createImageData(W, H);
  const px = image.data,
    { arr: G, w, h, x: x0, y: y0 } = p.patch ?? dem,
    R = 6371000;
  const a = p.az * rad,
    pitch = p.alt * rad + axis(l).b,
    cf = cos(pitch),
    sf = sin(pitch),
    sa = sin(a),
    ca = cos(a),
    eye = p.ground + (p.tripodM ?? 1.6);
  // WGS84의 동서·남북 곡률 차이를 반영해 망원에서도 표고와 십자가 같은 점을 가리킨다.
  const lat = p.lat * rad, e2 = .00669437999014, factor = 1 - e2 * sin(lat)**2;
  const unit = 2 ** 23 / (cos(lat) * TAU * (p.patch ? 6378137 / Math.sqrt(factor) : R));
  const northUnit = p.patch ? unit * factor / (1-e2) : unit;
  const cur = tan(lat) / R;
  const baseX = p.pos[0] - x0,
    baseY = p.pos[1] - y0;
  // 축소 격자보다 가까운 발밑 표고는 모의 카메라를 덮을 수 있어 원경만 겹친다.
  const start = area ? max(2, p.distance*.38, p.distance-14500) : p.patch ? max(2, p.distance - 5100) : max(5700, p.distance - 8700),
    end = p.distance + (area ? 15000 : p.patch ? 4800 : 1410);
  const fx = (W * l) / 36,
    perStep = max(2.8, (2.7 * 1500) / W);
  const ridge = new Float32Array(W);
  for (let i = 0; i < W; i++) {
    const q = (i + 0.5 - W * 0.5) / fx;
    let previous = H - 1,
      delta = 0,
      oldZ = 0,
      oldX = 0,
      oldY = 0,
      oldD = 0,
      memo = H + 1, oldFar = false, step = perStep;
    for (let d = start; d <= end; d += step) {
      const lateral = q * (cf * d + sf * delta);
      const east = d * sa + lateral * ca,
        north = d * ca - lateral * sa;
      let u = baseX + unit * (east + east * north * cur),
        v = baseY - northUnit * (north + (north * north - east * east) * cur * 0.5);
      const far = u < 10 || v < 10 || u >= w - 10 || v >= h - 10;
      let z;
      if (!far) {
        step = perStep;
        z = bilinear(G,w,u,v);
      } else {
        if (!area) continue;
        step = 28;
        u = (u + x0 - area.x) / area.step;
        v = (v + y0 - area.y) / area.step;
        if (u<0 || v<0 || u>=area.w-1 || v>=area.h-1) continue;
        z = bilinear(area.arr,area.w,u,v);
      }
      if (!Number.isFinite(z)) continue;
      delta = z - eye - (d * d + lateral * lateral) / (2 * R);
      const line = H / 2 - (fx * (delta * cf - d * sf)) / (d * cf + delta * sf);
      // 첫 유효 표고가 프레임 안에서 시작하면 앞쪽 자료가 없는 영역을 같은 색으로 늘리지 않는다.
      if (!oldD && (p.patch || area) && line < previous - 1) {
        while (previous > line && previous >= 0) {
          const k = (i + previous * W) * 4;
          const tone = 1 - previous/H;
          px[k] = 29 + 28*tone;
          px[k+1] = 42 + 40*tone;
          px[k+2] = 61 + 50*tone;
          px[k+3] = 255;
          previous--;
        }
      }
      if (line <= previous + 0.5) {
        while (previous + 0.5 >= line && previous >= 0) {
          const f = oldD && far === oldFar && memo > line ? clamp((previous + 0.5 - line) / (memo - line), 0, 1) : 0;
          if (far) tintDistant(px,(i+previous*W)*4,area,u,v,z,d);
          else tintRock(
            px,
            (i + previous * W) * 4,
            G,
            w,
            u + (oldX - u) * f,
            v + (oldY - v) * f,
            z + (oldZ - z) * f,
            d,
          );
          previous--;
        }
      }
      oldX = u;
      oldY = v;
      oldFar = far;
      oldZ = z;
      oldD = d;
      memo = line;
    }
    ridge[i] = (previous + 1) / H;
  }
  ctx.putImageData(image, 0, 0);
  c.ridge = ridge;
  if (peaks.size >= 14) peaks.delete(peaks.keys().next().value);
  peaks.set(key, c);
  return c;
}
const skies = new Map();
export function paintSky(W = 1200, H = 800, light = "박명") {
  const id = W + "." + H + light;
  if (skies.has(id)) return skies.get(id);
  const c = surface(W, H),
    g = c.getContext("2d"),
    a = g.createImageData(W, H),
    px = a.data,
    rng = random(812);
  const tones = light === "밤" ? [
    [0, 9, 18, 40], [.4, 19, 42, 71], [.67, 53, 76, 105], [1, 88, 93, 119],
  ] : light === "낮" ? [
    [0, 42, 106, 165], [.52, 123, 180, 220], [1, 219, 230, 230],
  ] : [
    [0, 35, 70, 117],
    [0.21, 89, 125, 168],
    [0.42, 182, 175, 200],
    [0.555, 246, 192, 168],
    [0.69, 254, 212, 173],
    [1, 202, 174, 170],
  ];
  for (let j = 0; j < H; j++) {
    const v = j / H;
    for (let i = 0; i < W; i++) {
      const u = i / W,
        k = (j * W + i) * 4,
        t = clamp(v + 0.045 * u - 0.01, 0, 0.999);
      let z = 1;
      while (tones[z][0] < t) z++;
      const A = tones[z - 1],
        B = tones[z],
        f = (t - A[0]) / (B[0] - A[0]);
      const w = v * 0.84 + 0.01 * noise(u * 9, v * 51) + 0.032 * noise(u * 2, v * 6) + 0.02 * u;
      const cover =
        noise(u * 3, w * 36) * 0.65 +
        noise(u * 6, w * 64) * 0.36 +
        noise(u * 13, w * 92) * 0.21 +
        noise(u * 24, w * 172) * 0.13 +
        noise(u * 40, w * 331) * 0.05;
      const cloud = clamp(cover - 0.04, 0, 0.52) * (1 - abs(0.45 - v) * 2);
      const grit = (rng() - 0.5) * 4.8;
      for (let l = 0; l < 3; l++)
        px[k + l] = A[l + 1] * (1 - f) + B[l + 1] * f + grit + cloud * (light === "밤" ? 13 : [112, 65, 41][l]);
      px[k + 3] = 255;
    }
  }
  g.putImageData(a, 0, 0);
  skies.set(id, c);
  return c;
}
export function disk(g, x, y, r) {
  g.save();
  const glow = g.createRadialGradient(x, y, r * 0.7, x, y, r * 2.6);
  glow.addColorStop(0, "rgba(255,247,222,.32)");
  glow.addColorStop(0.4, "rgba(255,236,210,.08)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = glow;
  g.fillRect(x - r * 3, y - r * 3, 6 * r, 6 * r);
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.clip();
  g.fillStyle = "#fff8e4";
  g.fill();
  const rng = random(571);
  const seas = [
    [-0.22, -0.3, 0.29],
    [-0.43, -0.03, 0.24],
    [0.29, -0.19, 0.2],
    [0.415, 0.07, 0.13],
    [0.17, -0.47, 0.13],
    [-0.26, 0.24, 0.17],
    [0.64, -0.08, 0.12],
    [-0.7, 0.03, 0.13],
    [0.4, 0.32, 0.14],
  ];
  for (const [u, v, s] of seas) {
    for (let i = 0; i < 63; i++) {
      const b = TAU * rng(),
        l = s * Math.sqrt(rng());
      g.beginPath();
      g.arc(x + r * (u + cos(b) * l), y + r * (v + sin(b) * l), max(0.25, r * s * rng() * 0.64), 0, TAU);
      g.fillStyle = "rgba(127,112,108," + (0.015 + 0.065 * rng()) + ")";
      g.fill();
    }
  }
  for (let j = 0; j < 320; j++) {
    const u = rng() * 2 - 1,
      v = rng() * 2 - 1;
    g.fillStyle = "rgba(126,109,105," + 0.2 * rng() + ")";
    g.beginPath();
    g.arc(x + u * r, y + v * r, rng() * r * 0.052, 0, TAU);
    g.fill();
  }
  g.restore();
}
export function paintScene(el, p, l, x, y, r = 0.276, quality = 1248, showGrid = false) {
  const W = el.width,
    H = el.height,
    g = el.getContext("2d");
  const mount = mountain(p, l, quality);
  g.drawImage(paintSky(), 0, 0, W, H);
  const [u, v] = project(x, y, l);
  const radius = (l * tan(r * rad)) / 36;
  if (u > -radius * 1.5 && u < 1 + radius * 1.5 && v > -2 * radius && v < 1 + radius * 2)
    disk(g, u * W, v * H, radius * W);
  g.drawImage(mount, 0, 0, W, H);
  if (showGrid) {
    g.save();
    g.lineWidth = max(W / 1450, 0.9);
    g.strokeStyle = "rgba(250,251,255,.34)";
    g.beginPath();
    for (let i = 1; i < 3; i++) {
      g.moveTo((W * i) / 3, 0);
      g.lineTo((W * i) / 3, H);
      g.moveTo(0, (H * i) / 3);
      g.lineTo(W, (H * i) / 3);
    }
    g.stroke();
    g.restore();
  }
  const head = mount.ridge[clamp(round(u * (mount.width - 1)), 0, mount.width - 1)];
  return { u, v, radius, head, cut: v + radius * 1.5 > head, hidden: v >= head };
}

export function paintRidge({ $, active, btn, places }) {
  const c = $("#ridge-photo"),
    g = c.getContext("2d"),
    W = c.width,
    H = c.height;
  const base = db.targets[0].points.find((p) => p.i === 38);
  // 동일한 남쪽 촬영지에서 각 표고 셀을 향한 방위각과 고도
  const aims = [
    [83.2433336, 10.8800688],
    [82.0953618, 11.4585752],
    [81.0368526, 11.2002754],
  ];
  const p = { ...base, az: aims[1][0], alt: aims[1][1] },
    l = 420;
  const ridge = mountain(p, l, W);
  g.drawImage(paintSky(), 0, 0, W, H);
  g.drawImage(ridge, 0, 0, W, H);
  const locs = [
    [0.805, 0.386],
    [0.5, 0.245],
    [0.18, 0.378],
  ];
  for (let i = 0; i < 3; i++) {
    const [a, h] = aims[i],
      az = rad * (a - p.az),
      b = h * rad,
      f = p.alt * rad;
    const dep = sin(b) * sin(f) + cos(b) * cos(f) * cos(az);
    const x = atan((cos(b) * sin(az)) / dep) / rad,
      y = atan((sin(b) * cos(f) - cos(b) * sin(f) * cos(az)) / dep) / rad;
    const [u, v] = project(x, y, l);
    const [tx, ty] = locs[i];
    g.beginPath();
    g.moveTo(tx * W, ty * H);
    g.lineTo(u * W, v * H);
    g.lineWidth = 7;
    g.strokeStyle = "rgba(4,20,32,.53)";
    g.stroke();
    g.lineWidth = 3;
    g.strokeStyle = "#fff";
    g.stroke();
    g.fillStyle = i === S.target ? "#0e5b40" : "#273648";
    g.beginPath();
    g.arc(u * W, v * H, i === S.target ? 18 : 14, 0, TAU);
    g.fill();
    g.strokeStyle = "#fff";
    g.lineWidth = 6;
    g.stroke();
    $("#pick-ridge").insertAdjacentHTML(
      "beforeend",
      btn(
        "target-" + i,
        "",
        places[i] + " 선택",
        "ridge-btn",
        "<b>" + (3 - i) + "</b><span>" + places[i] + "</span>",
        'style="left:' + tx * 100 + "%;top:" + ty * 100 + '%" ' + active(i === S.target),
      ),
    );
  }
}
