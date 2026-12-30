import { scene } from "./fuji-scene.js";
import { targetEllipse } from "./alignment.js";
import { targetLabel } from "./alignment.mjs";

const el = id => document.getElementById(id);
const rad = Math.PI / 180;
const angle = n => Number(n.toFixed(3)) + "°";
const ground = new Path2D("M-2000 1500V650L-420 196 -296 110 -240 86 -218 83 -165 52 -144 47 -88 19 -77 10 -67 7 -57 -1 -37 3 -26 1 -19 4 -7 2 0 0 13 5 28 7 49 3 74 18 82 18 121 42 146 50 192 78 209 80 257 116 354 152 2000 700V1500Z");
const snow = new Path2D("M-255 74L-181 64 -168 58 -195 83 -131 54 -143 63 -112 51 -52 16 -87 54 -60 32 -74 57 -24 13 -43 53 -29 40 -32 56 -6 15 -11 33 4 15 16 61 16 39 28 65 22 25 49 61 34 30 57 52 55 43 83 65 60 28 108 62 99 49 158 78 149 68 234 103 169 -120H-240Z");
const flank = new Path2D("M-500 184L-152 85 -225 133 -98 74 -48 43 -141 135 -5 48 -35 111 4 44 10 87 17 75 16 105 28 128 25 72 85 140 72 108 96 127 56 65 194 157 168 123 514 230V900H-500Z");

function backdrop(ctx, building) {
  if (building) {
    ctx.fillStyle = "#162e40";
    ctx.fillRect(-75,32,150,1200);
    ctx.fillRect(-50,20,100,22);
    ctx.fillRect(-25,0,50,30);
    ctx.fillStyle = "#41768a";
    ctx.fillRect(-75,32,52,1200);
    ctx.fillRect(-50,20,27,12);
    ctx.fillRect(-25,0,10,20);
    ctx.fillStyle = "#9ac6cd";
    for (let y=44; y<600; y+=14) {
      for (let x=-68; x<68; x+=14) ctx.fillRect(x,y,5,6);
    }
    return;
  }
  ctx.fillStyle = "#3d657d";
  ctx.fill(ground);
  ctx.clip(ground);
  ctx.fillStyle = "#b5d6df";
  ctx.fill(snow);
  const shade = ctx.createLinearGradient(0,30,0,250);
  shade.addColorStop(0,"#2a5065");
  shade.addColorStop(1,"#0c2032");
  ctx.fillStyle = shade;
  ctx.fill(flank);
}

export function tag(node, text, x, y, hide, gap = 16) {
  node.textContent = text;
  node.hidden = hide;
  if (hide) return;
  const left = x > 58;
  node.style.left = x+"%";
  node.style.top = y+"%";
  const gapCss = typeof gap === "number" ? gap + "px" : gap;
  const distance = left ? `calc(-100% - ${gapCss})` : gapCss;
  node.style.transform = `translate(${distance}, -50%)`;
}

export function drawSketch(plan, point, reference, terrain, shot, quality) {
  const canvas = el("sceneSketch");
  const { sensorWidthMm:w, sensorHeightMm:h, focalLengthMm:f, frameX, frameY, rollDeg, offsetXDeg:x, offsetYDeg:y } = plan;
  const scale = 1000 / Math.max(w,h);
  canvas.width = Math.max(1,Math.round(w*scale));
  canvas.height = Math.max(1,Math.round(h*scale));
  const ctx = canvas.getContext("2d");
  const px = frameX/100*canvas.width, py = frameY/100*canvas.height;
  const building = plan.foreground === "building";
  const front = !reference ? "전경 미선택" : reference.name || (building ? "건물 기준점" : reference.source?.startsWith("후지산") ? "후지산 기준점" : "산 기준점");
  const body = targetLabel(plan);
  const target = body === "M31" ? "M31 안드로메다은하" : body;
  const rel = [Math.abs(x) >= .0005 && (x>0 ? "오른쪽 " : "왼쪽 ")+angle(Math.abs(x)),Math.abs(y) >= .0005 && (y>0 ? "위 " : "아래 ")+angle(Math.abs(y))].filter(Boolean);
  el("arrangement").textContent = reference
    ? `${front}${rel.length ? "에서 " + rel.join(" / ") : "과 겹침"} · ${body} 중심`
    : "전경을 추가하면 선택한 기준점에 맞춰 구도를 설정할 수 있습니다.";
  el("frontKey").textContent = front;
  el("bodyKey").textContent = target+" 중심";
  const rot = -(rollDeg || 0)*rad;
  const caption = terrain ? terrain.name + " · 모의 구도" : "배치 예시";
  el("previewMode").textContent = shot ? shot.label + " · " + caption : caption;
  const frame = el("frame");
  frame.classList.toggle("moonPhoto", !!terrain && plan.target === "moon");
  if (terrain) {
    terrain.light = shot?.light || (plan.target === "M31" ? "밤" : "박명");
    const radius = shot?.answer.radiusDeg ?? .26;
    frame.style.setProperty("--moon-size", (200 * f * Math.tan(radius*rad) / w) + "%");
    scene(ctx, plan, terrain, point, radius, quality);
    ctx.save();
    ctx.strokeStyle = "rgba(250,251,255,.35)";
    ctx.beginPath();
    for (const f of [1/3,2/3]) {
      ctx.moveTo(canvas.width*f,0); ctx.lineTo(canvas.width*f,canvas.height);
      ctx.moveTo(0,canvas.height*f); ctx.lineTo(canvas.width,canvas.height*f);
    }
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.save();
    ctx.translate(px,py);
    ctx.rotate(rot);
    ctx.scale(1.5,1.5);
    backdrop(ctx,building);
    ctx.restore();
  }

  const tx = point ? 50 + point[0]/w*100 : -1, ty = point ? 50 + point[1]/h*100 : -1;
  const show = tx>=0 && tx<=100 && ty>=0 && ty<=100;
  frame.classList.toggle("captionBelow",frameY >= 70 || show && ty >= 70);
  const dx = (tx-frameX)*canvas.width/100, dy = (ty-frameY)*canvas.height/100;
  const collision = Math.abs(ty-frameY)<14 && Math.abs(tx-frameX)<38;
  const moon = terrain && plan.target === "moon";
  const diameter = moon ? 2 * f * Math.tan((shot?.answer.radiusDeg ?? .26)*rad) / w : 0;
  const bodyGap = moon ? "max(20px, calc(var(--moon-pixels) / 2 + 9px))" : plan.target==="M31" ? 48 : 20;
  frame.style.setProperty("--moon-pixels", diameter*100 + "cqw");
  frame.classList.toggle("tight", !!moon && Math.hypot(tx-frameX,ty-frameY)<6);
  tag(el("frontTag"),building ? "건물" : "전경",frameX,frameY,frameY<9 || frameY>91);
  tag(el("bodyTag"),body,tx,ty,!show || collision || ty<9 || ty>91 || body.length>8,bodyGap);
  if (!show) return;
  ctx.strokeStyle = "#fff9";
  ctx.setLineDash([7,7]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  const gap = terrain && plan.target === "moon" ? Math.max(12, f * scale * Math.tan((shot?.answer.radiusDeg ?? .26)*rad) + 6) : 0;
  const length = Math.hypot(dx,dy);
  if (length > gap + 10) {
    ctx.moveTo(px+dx*10/length,py+dy*10/length);
    ctx.lineTo(px+dx*(1-gap/length),py+dy*(1-gap/length));
    ctx.stroke();
  }
  if (terrain && plan.target === "moon") return;

  const oval = targetEllipse(plan);
  if (!oval && plan.target !== "moon") return;
  const radius = degrees => Math.min(1e5,Math.tan(degrees*rad)*f*scale);
  const a = radius(oval ? oval.majorArcmin/120 : .25);
  const b = radius(oval ? oval.minorArcmin/120 : .25);
  if (!(a>0 && b>0)) return;
  ctx.translate(px+dx,py+dy);
  ctx.rotate(rot-(oval ? .41 : 0));
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.ellipse(0,0,a,b,0,0,Math.PI*2);
  ctx.strokeStyle = "#ffda91";
  ctx.stroke();
  ctx.clip();
  if (oval) {
    ctx.scale(a,b);
    const gradient = ctx.createRadialGradient(0,0,0,0,0,1);
    gradient.addColorStop(0,"#fff4cf");
    gradient.addColorStop(.3,"#ffc77c8a");
    gradient.addColorStop(1,"#ffd49812");
    ctx.fillStyle = gradient;
    ctx.fillRect(-1,-1,2,2);
  } else {
    ctx.fillStyle = "#ffe7ad";
    ctx.fill();
  }
}
