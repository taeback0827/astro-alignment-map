import { gzipSync } from "node:zlib";
import { decodeTerrain } from "../terrain-png.js";

// 배포 시 미리보기 전용 표고를 합성한다. 16×16칸의 유효 표고 평균, 0.25 m 단위.
export function terrainOverview(paths) {
  const cols = paths.map(path => +path.split("/")[2]);
  const rows = paths.map(path => parseInt(path.split("/")[3],10));
  const left = Math.min(...cols), top = Math.min(...rows);
  const step = 16, side = 256 / step;
  const w = (Math.max(...cols) - left + 1)*side, h = (Math.max(...rows) - top + 1)*side;
  const data = new ArrayBuffer(20 + w*h*2);
  new Int32Array(data,0,5).set([left*256,top*256,w,h,step]);
  const heights = new Int16Array(data,20).fill(-32768);
  async function add(x,y,bytes) {
    const rgb = await decodeTerrain(bytes);
    const start = (y-top)*side*w + (x-left)*side;
    for (let row=0; row<side; row++) for (let col=0; col<side; col++) {
      let total = 0, count = 0;
      for (let j=0; j<step; j++) {
        let k = ((row*step+j)*256 + col*step) * 3;
        for (let i=0; i<step; i++,k+=3) {
          if (!rgb[k+2]) continue;
          total += rgb[k]*256 + rgb[k+1];
          count++;
        }
      }
      if (count) heights[start+row*w+col] = Math.round(.4*total/count);
    }
  }
  return { add, encode:() => gzipSync(new Uint8Array(data)) };
}
