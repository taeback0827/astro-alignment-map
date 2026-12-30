import { copyFile, cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { terrainOverview } from "./overview.mjs";
import { fujiRelease, readFujiPack } from "../fuji-pack.js";

// 검증한 배포본과 실행 파일만 빈 폴더에 복사
const zip = await readFile(process.env.FUJI_PACK_ZIP);
const pack = await readFujiPack(new Blob([zip]));
await mkdir("dist");
await writeFile("dist/" + fujiRelease.name, zip);
// 전경 지정은 선택한 한 타일만 읽는다. 건물·시선 검사용 원본 ZIP은 별도 유지.
const tiles = "fuji-v" + fujiRelease.version;
const paths = [...pack.terrainPaths()];
const overview = terrainOverview(paths);
for (let i = 0; i < paths.length; i += 12) {
  await Promise.all(paths.slice(i, i + 12).map(async path => {
    const [, , x, y] = path.split("/");
    const dir = "dist/" + tiles + "/" + x;
    await mkdir(dir, {recursive: true});
    const row = parseInt(y,10);
    const bytes = await pack.readTerrain(+x,row);
    await overview.add(+x,row,bytes);
    await writeFile(dir + "/" + y, bytes);
  }));
}
for (const name of await readdir(".")) {
  if (/\.(css|m?js)$/.test(name) || name === "LICENSE" || name === "icon.svg") await copyFile(name, "dist/" + name);
}
for (const dir of ["examples", "vendor"]) await cp(dir, "dist/" + dir, { recursive: true });

await writeFile("dist/examples/fuji/surroundings.bin",overview.encode());

// 후지산 작업 화면에서 연습용 다누키호와 호숫가 링크를 분리
for (const name of ["index.html", "plan.html", "fuji.html"]) {
  const destination = name === "index.html" ? "lake.html" : name;
  const html = (await readFile(name, "utf8"))
    .replace('class="tryLake" href="index.html"', 'class="tryLake" href="tanuki.html"')
    .replaceAll('href="./"', 'href="lake.html"')
    .replace("</head>", `  <meta name="fuji-pack" content="${fujiRelease.name}">\n  <meta name="fuji-height" content="${tiles}">\n  <meta name="fuji-surroundings" content="1">\n</head>`);
  await writeFile("dist/" + destination, html);
}
const tanuki = (await readFile("dist/lake.html", "utf8"))
  .replace("</head>", '  <link rel="preload" as="image" href="examples/fuji/terrain/overview.webp">\n  <link rel="modulepreload" href="studio.js">\n</head>')
  .replace("<body>", "<body data-home>")
  .replace('href="?example=lake"', 'href="lake.html"')
  .replace('href="lake.html" aria-current="page"', 'href="lake.html"');
await writeFile("dist/tanuki.html", tanuki);
const home = await readFile("dist/plan.html", "utf8");
await writeFile("dist/index.html", home);
