const planets = new Map([
  ["venus", { name: "금성", body: "Venus" }],
  ["jupiter", { name: "목성", body: "Jupiter" }],
]);

export const planetFor = target => planets.get(target);

export function planetDateError(target, date) {
  if (!planetFor(target)) return "";
  const year = Number(typeof date === "string" && date.split("-")[0]);
  return year >= 1900 && year <= 2100 ? "" : "행성 계산 범위 밖입니다. 현지 날짜 1900~2100년을 선택하세요.";
}

export function planetDirection(name, position) {
  const { azimuth, altitude } = position;
  return `${name} 중심 방위각 ${azimuth.toFixed(3)}° · 고도 ${altitude.toFixed(3)}°` +
    (altitude < 0 ? " · 지평선 아래로 촬영 부적합" : altitude === 0 ? " · 지평선 경계로 촬영 부적합" : "");
}
