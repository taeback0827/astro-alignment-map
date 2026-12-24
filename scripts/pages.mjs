import { copyFile, cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fujiRelease } from "../fuji-pack.js";

// 검증한 배포본과 실행 파일만 빈 폴더에 복사
const zip = await readFile(process.env.FUJI_PACK_ZIP);
if (zip.length !== fujiRelease.bytes || createHash("sha256").update(zip).digest("hex") !== fujiRelease.sha256) {
  throw new Error("후지산 배포본이 일치하지 않습니다.");
}
await mkdir("dist");
await writeFile("dist/" + fujiRelease.name, zip);
for (const name of await readdir(".")) {
  if (/\.(css|m?js)$/.test(name) || name === "LICENSE") await copyFile(name, "dist/" + name);
}
for (const dir of ["examples", "vendor"]) await cp(dir, "dist/" + dir, { recursive: true });

// 로컬 호숫가 예제 경로는 유지하고 공개 사이트는 촬영 계획으로 시작
for (const name of ["index.html", "plan.html", "fuji.html"]) {
  const destination = name === "index.html" ? "lake.html" : name;
  const html = (await readFile(name, "utf8"))
    .replaceAll('href="./"', 'href="lake.html"')
    .replace("</head>", `  <meta name="fuji-pack" content="${fujiRelease.name}">\n</head>`);
  await writeFile("dist/" + destination, html);
}
await copyFile("dist/plan.html", "dist/index.html");
