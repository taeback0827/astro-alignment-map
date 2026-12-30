// 원본 표고 셀의 중심이 구역 밖이지만 칸 일부가 구역 안에 있을 때만 수록
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fujiRelease, readFujiPack } from "../fuji-pack.js";
import { decodeGsiTerrain, decodeTerrain } from "../terrain-png.js";

const [, , root, output] = process.argv;
if (!root || !output) throw new Error("node scripts/fuji-edge.mjs <fuji_v1> <새 JS 파일>");
const archive = process.env.FUJI_PACK_ZIP || join(root,"release",fujiRelease.name);
const pack = await readFujiPack(new Blob([await readFile(archive)]));
const pixels = new Map();
const width = 256 * 2 ** 15;
const x = lon => Math.floor((lon+180) / 360 * width);
const y = lat => Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*width/2);
function mark(col,row) {
  const key = (col>>8) + "/" + (row>>8);
  if (!pixels.has(key)) pixels.set(key, new Set());
  pixels.get(key).add(((row&255)<<8) + (col&255));
}
for (const {bbox:[west,south,east,north]} of pack.manifest.zones) {
  const l=x(west), r=x(east), t=y(north), b=y(south);
  for (let col=l;col<=r;col++) { mark(col,t); mark(col,b); }
  for (let row=t;row<=b;row++) { mark(l,row); mark(r,row); }
}

async function original(folder,col,row) {
  try {
    return await decodeGsiTerrain(await readFile(join(root,folder,col+"_"+row+".png")));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

const out = [
  "// 국토지리원 DEM5A·DEM10B. scripts/fuji-edge.mjs로 생성한 v1.0.0 경계 보완 자료.",
  "// 각 행은 [첫 칸, 증가량, ...높이(dm)]. DEM10B로 보완한 칸은 50000을 더했다.",
  "export default {",
];
let total = 0, tiles = 0;
for (const [key, indices] of [...pixels.entries()].sort(([a],[b]) => a.localeCompare(b))) {
  const [col,row] = key.split("/").map(Number);
  const rgb = await decodeTerrain(await pack.readTerrain(col,row));
  const cells = [...indices].filter(i => !rgb[i*3+2]).sort((a,b) => a-b);
  if (!cells.length) continue;
  const fine = await original("dem5a_png",col,row);
  const coarse = await original("dem_png",col>>1,row>>1);
  const groups = [];
  let last;
  for (const i of cells) {
    const j = (((row&1)*128+(i>>9))<<8) + (col&1)*128 + ((i&255)>>1);
    const known = Number.isFinite(fine?.[i]);
    const altitude = known ? fine[i] : coarse?.[j];
    if (!(altitude>=0 && altitude<4000)) throw new Error(key + " " + i + " 원본 높이 오류");
    const value = Math.floor((Math.round(altitude*100)+5)/10)+(known ? 0 : 50000);
    const delta = i-last, run = groups.at(-1);
    if ((delta===1 || delta===256) && (run?.length===3 || run?.[1]===delta)) {
      run[1] = delta;
      run.push(value);
    } else groups.push([i,1,value]);
    total++;
    last = i;
  }
  out.push("  " + JSON.stringify(key) + ": " + JSON.stringify(groups) + ",");
  tiles++;
}
out.push("};","");
await writeFile(output,out.join("\n"), {flag:"wx"});
console.log(tiles + "개 경계 타일, " + total + "개 표고 셀");
