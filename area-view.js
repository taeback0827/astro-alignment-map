import { buildings, north } from "./roof.js";

// 남쪽의 ① 앞턱을 지나야 ③에 닿는다. 북쪽에서는 같은 점까지 평탄하다.
export const basin = {
  points: [[0, -20, 16], [-24, 0, 23], [0, 0, 0], [24, 0, 23]],
  at(x, y) {
    return Math.max(0, 16 - Math.abs(y + 20) * 2 - Math.abs(x) / 2,
      23 - Math.hypot(Math.abs(x) - 24, y));
  },
};

// 화면용 삼각망만 성기게 만든다. 결측 셀을 포함한 면은 잇지 않는다.
export function mesh(grid, [cx, cy], demo) {
  const step = demo ? 1 : 2;
  const faces = [];
  const left = Math.floor(cx) - 40 * step + (demo ? 0 : 0.25);
  const bottom = Math.floor(cy) - 40 * step + (demo ? 0 : 0.25);
  for (let i = 0; i < 80; i++) for (let j = 0; j < 80; j++) {
    const x = left + i * step, y = bottom + j * step;
    let missing = false;
    if (!demo) {
      for (let u = 0; u <= step && !missing; u += 0.5) for (let v = 0; v <= step; v += 0.5) {
        if (!Number.isFinite(grid.at(x + u, y + v))) {
          missing = true;
          break;
        }
      }
    }
    if (missing) continue;
    const a = [x, y, grid.at(x, y)], b = [x + step, y, grid.at(x + step, y)];
    const c = [x + step, y + step, grid.at(x + step, y + step)];
    const d = [x, y + step, grid.at(x, y + step)];
    faces.push([a, b, c], [a, c, d]);
  }
  return faces;
}

export function drawArea(canvas, scene, view) {
  const { points, selected, faces, demo, center } = scene;
  const { yaw, pitch, zoom, cut, camera, top } = view;
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  const focus = top ? center : points[selected];
  const origin = camera ?? focus;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const tilt = Math.sin(pitch), level = Math.cos(pitch);
  const scale = height / (demo ? 90 : 180) * zoom;
  const distance = camera ? Math.hypot(...view.target.map((n, i) => n - camera[i])) : 0;
  function project([x, y, z]) {
    const dx = x - origin[0], dy = y - origin[1], dz = z - origin[2];
    const forward = dx * sin + dy * cos;
    const depth = forward * level - dz * tilt;
    if ((camera && depth < 0.5) || (cut && forward < -1e-8)) return null;
    const k = camera ? scale * distance / depth : scale;
    return [width / 2 + k * (dx * cos - dy * sin),
      height / 2 - k * (forward * tilt + dz * level), depth];
  }
  ctx.fillStyle = "#eaf2f2";
  ctx.fillRect(0, 0, width, height);
  const shapes = [];
  function add(vertices, color, fill) {
    const path = vertices.map(project);
    if (path.includes(null)) return;
    shapes.push({ path, color, fill, depth: path.reduce((sum, p) => sum + p[2], 0) / path.length });
  }
  for (const face of faces) {
    const light = Math.min(84, 65 + face[0][2] * 0.8);
    add(face, "#427b7140", `hsl(155 26% ${light}%)`);
  }
  if (!demo) for (const { ring, ground } of buildings) {
    const outline = ring[0].length === 2;
    const vertices = outline ? ring.map(p => [...p, ground]) : ring;
    // 발췌된 처마만 표시한다. 지붕 내부와 벽의 형상을 추정하지 않는다.
    vertices.forEach((p, i) => {
      const q = vertices[(i + 1) % vertices.length];
      let start = 0, end = 1;
      for (const axis of [0, 1]) {
        const delta = q[axis] - p[axis], offset = center[axis] - p[axis];
        if (!delta) {
          if (Math.abs(offset) > 80) return;
          continue;
        }
        const a = (offset - 80) / delta, b = (offset + 80) / delta;
        start = Math.max(start, Math.min(a, b));
        end = Math.min(end, Math.max(a, b));
      }
      if (start >= end) return;
      add([start, end].map(t => p.map((v, j) => v + t * (q[j] - v))), outline ? "#6d727e" : "#14536a");
    });
  }
  for (const { path, color, fill } of shapes.sort((a, b) => b.depth - a.depth)) {
    ctx.beginPath();
    ctx.moveTo(...path[0].slice(0, 2));
    for (const [x, y] of path.slice(1)) ctx.lineTo(x, y);
    if (fill) {
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.lineWidth = fill ? 0.7 : 4;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  const markers = points.map(project);
  ctx.textAlign = "center";
  ctx.font = "bold 22px sans-serif";
  markers.forEach((p, i) => {
    if (!p) return;
    ctx.beginPath();
    ctx.arc(p[0], p[1], 15, 0, 2 * Math.PI);
    ctx.fillStyle = i === selected ? "#ffb53a" : "white";
    ctx.fill();
    ctx.strokeStyle = ctx.fillStyle = "#153a40";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillText(i + 1, p[0], p[1] + 8);
  });
  ctx.save();
  ctx.translate(52, 55);
  ctx.rotate((demo ? 0 : north) - yaw);
  ctx.fillText("↑", 0, 6);
  ctx.restore();
  ctx.fillText("진북", 52, 94);
  const metres = demo ? 10 : 20;
  ctx.fillRect(22, height - 24, metres * scale, 4);
  ctx.textAlign = "left";
  ctx.fillText(`${metres} m${camera ? " · 기준 거리" : ""}`, 22, height - 34);
  canvas.onclick = event => {
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * width / rect.width;
    const y = (event.clientY - rect.top) * height / rect.height;
    const index = markers.findIndex(p => p && Math.hypot(p[0] - x, p[1] - y) <= 22);
    if (index >= 0) scene.select(index);
  };
}
