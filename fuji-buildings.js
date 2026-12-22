const rad = Math.PI / 180, earth = 6371000;
const epsilon = 1e-6;

// 경도는 단조, 위도는 대권의 정점 양쪽에서 각각 단조. 구역과 타일 모두 실제 시선 구간으로 자른다.
function path(site, az, limit) {
  const phi = site.lat * rad, sin = Math.sin(phi), cos = Math.cos(phi);
  const east = Math.sin(az * rad), north = Math.cos(az * rad);
  const rise = cos * north;
  const turn = Math.atan2(rise, sin) * earth;
  const latitude = m => Math.asin(sin * Math.cos(m / earth) + rise * Math.sin(m / earth)) / rad;
  const longitude = m => site.lon + Math.atan2(east * Math.sin(m / earth),
    cos * Math.cos(m / earth) - sin * north * Math.sin(m / earth)) / rad;
  const point = m => ({ lat: latitude(m), lon: longitude(m) });
  const end = longitude(limit);
  const left = Math.min(site.lon, end), right = Math.max(site.lon, end);
  const span = lon => {
    const t = Math.tan((lon - site.lon) * rad);
    return earth * Math.atan(cos * t / (east + sin * north * t));
  };
  const low = Math.min(site.lat, latitude(limit));
  const high = latitude(Math.max(0, Math.min(turn, limit)));
  function intersects([w, s, e, n], intervals) {
    if (e < left || w > right || n < low || s > high) return false;
    const a = w <= left ? (east < 0 ? limit : 0) : span(w);
    const b = e >= right ? (east < 0 ? 0 : limit) : span(e);
    const start = Math.min(a, b), stop = Math.max(a, b);
    const first = latitude(start), last = latitude(stop);
    const peak = turn > start && turn < stop;
    if (Math.min(first, last) > n || (peak ? high : Math.max(first, last)) < s) return false;
    if (!intervals) return true;
    // 네 구역의 연속 피복 검사. 경계 근만 이분 탐색
    function part(x, y, p, q) {
      if (Math.min(p, q) > n || Math.max(p, q) < s) return;
      function cut(level) {
        let lo = x, hi = y;
        while (hi - lo > epsilon / 4) {
          const mid = (lo + hi) / 2;
          if ((latitude(mid) < level) === (p < q)) lo = mid;
          else hi = mid;
        }
        return (lo + hi) / 2;
      }
      intervals.push([p < s ? cut(s) : p > n ? cut(n) : x, q < s ? cut(s) : q > n ? cut(n) : y]);
    }
    if (peak) {
      part(start, turn, first, high);
      part(turn, stop, high, last);
    } else part(start, stop, first, last);
    return true;
  }
  // 대권을 직선으로 보내는 심사 도법. 건물 내부와 구멍의 진입·이탈을 함께 정렬
  function project([lon, lat]) {
    const delta = (lon - site.lon) * rad;
    const z = Math.sin(lat * rad), r = Math.cos(lat * rad);
    const x = r * Math.sin(delta), y = cos * z - sin * r * Math.cos(delta);
    const scale = earth / (sin * z + cos * r * Math.cos(delta));
    const side = (x * north - y * east) * scale;
    return [(x * east + y * north) * scale, Math.abs(side) < epsilon ? 0 : side];
  }
  // 대권 평면에서 건물 중심까지의 거리가 외접 반경보다 크면 꼭짓점 투영 생략
  const origin = site.lon * rad;
  const nx = east * sin * Math.cos(origin) - north * Math.sin(origin);
  const ny = east * sin * Math.sin(origin) + north * Math.cos(origin);
  const nz = -east * cos;
  function crossings(block, hits) {
    if (Math.abs(block.x * nx + block.y * ny + block.z * nz) > block.radius) return;
    const { rings, id, h_m, src } = block;
    const cuts = [];
    function add(a, b) {
      const start = Math.max(0, earth * Math.atan(a / earth));
      const stop = Math.min(limit, earth * Math.atan(b / earth));
      if (start <= stop && start < limit) hits.push({ start, stop, id, h_m, src });
    }
    for (const ring of rings) {
      let [x, y] = project(ring[0]);
      for (let i = 1; i < ring.length; i++) {
        const [u, v] = project(ring[i]);
        if ((y > 0) !== (v > 0)) cuts.push(x + (u - x) * y / (y - v));
        if (!y) add(v ? x : Math.min(x, u), v ? x : Math.max(x, u));
        x = u;
        y = v;
      }
    }
    cuts.sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i += 2) add(cuts[i - 1], cuts[i]);
  }
  return { intersects, crossings, point };
}

function validBox(box) {
  return Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) &&
    box[0] <= box[2] && box[1] <= box[3];
}

function polygons(data, count) {
  if (data?.type !== "FeatureCollection" || data.features?.length !== count) throw new Error("건물 수 불일치");
  const result = [];
  for (const { id, properties, geometry } of data.features) {
    const { type, coordinates } = geometry;
    const blocks = type === "Polygon" ? [coordinates] : type === "MultiPolygon" ? coordinates : null;
    if (!blocks?.length) throw new Error("건물 형식 오류");
    for (const rings of blocks) {
      let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
      for (const ring of rings) {
        if (ring.length < 4 || ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) {
          throw new Error("건물 경계 오류");
        }
        for (const [x, y] of ring) {
          if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("건물 좌표 오류");
          w = Math.min(w, x);
          s = Math.min(s, y);
          e = Math.max(e, x);
          n = Math.max(n, y);
        }
      }
      if (!rings.length) throw new Error("건물 경계 누락");
      const lon = (w + e) * rad / 2, lat = (s + n) * rad / 2;
      result.push({ x: Math.cos(lat) * Math.cos(lon), y: Math.cos(lat) * Math.sin(lon), z: Math.sin(lat),
        radius: Math.hypot(e - w, n - s) * rad / 2 + epsilon / earth,
        rings, id, h_m: properties?.h_m, src: properties?.src });
    }
  }
  return result;
}

export async function fujiBuildings(pack, signal, issue, cells) {
  const pending = new Set();
  let tiles, zones;
  function failed(error) {
    signal?.throwIfAborted();
    if (error?.name === "AbortError") throw error;
    issue();
  }
  try {
    signal?.throwIfAborted();
    const index = await pack.readBuildingIndex(signal);
    signal?.throwIfAborted();
    zones = (pack.zones ?? pack.manifest.zones).map(z => z.bbox);
    if (!zones.length || !zones.every(validBox) ||
        index.fields.join() !== "x,y,zone_mask,features,west,south,east,north" ||
        index.tiles.length !== pack.manifest.buildings.tiles) throw new Error("건물 색인 오류");
    tiles = index.tiles.map(([x, y, , count, ...box]) => {
      if (![x, y, count].every(Number.isInteger) || count < 1 || !validBox(box)) throw new Error("건물 범위 오류");
      return { x, y, count, box };
    });
  } catch (error) {
    failed(error);
  }
  async function worker() {
    while (pending.size) {
      signal?.throwIfAborted();
      const tile = pending.values().next().value;
      pending.delete(tile);
      tile.blocks = null;
      try {
        const data = await pack.readBuildings(tile.x, tile.y, signal);
        signal?.throwIfAborted();
        tile.blocks = polygons(data, tile.count);
      } catch (error) {
        failed(error);
      }
    }
  }
  function ray(site, az, alt, limit) {
    const unknown = reason => ({ state: "자료 부족", reason, limit });
    if (!tiles) return unknown("건물 색인 오류");
    if (![site.lat, site.lon, site.eye, az, alt, limit].every(Number.isFinite) || limit <= 0) return unknown("시선 오류");
    const line = path(site, az, limit), intervals = [], hits = [];
    for (const zone of zones) line.intersects(zone, intervals);
    let covered = 0;
    for (const [a, b] of intervals.sort((a, b) => a[0] - b[0])) {
      if (a > covered + epsilon) break;
      covered = Math.max(covered, b);
    }
    let missing = covered < limit - epsilon ? "건물 구역 밖" : undefined;
    for (const tile of tiles) {
      if (!line.intersects(tile.box)) continue;
      if (!tile.blocks) {
        if (tile.blocks === undefined) pending.add(tile);
        missing ??= tile.blocks === null ? "건물 타일 오류" : "건물 읽는 중";
        continue;
      }
      for (const block of tile.blocks) line.crossings(block, hits);
    }
    let hit;
    if (hits.length) {
      hits.sort((a, b) => a.start - b.start);
      const slope = Math.tan(alt * rad), lowest = -earth * Math.atan(slope);
      let first = 0;
      // 교차 구간에 걸친 각 DEM 셀에서 지상고를 더하고 구면 시선 최저점과 비교
      cells(site, az, limit, (start, stop, ground) => {
        while (first < hits.length && hits[first].stop < start) first++;
        if (first === hits.length || hit && hit.distance < start) return false;
        for (let i = first; i < hits.length && hits[i].start <= stop; i++) {
          const block = hits[i];
          if (block.stop < start) continue;
          const { id, h_m, src } = block;
          if (!Number.isFinite(h_m) || h_m <= 0 || !Number.isFinite(ground)) {
            missing ??= !Number.isFinite(ground) ? "건물 지면 누락" : `건물 #${id} 높이 누락`;
            continue;
          }
          const distance = Math.max(start, block.start, Math.min(stop, block.stop, lowest));
          const t = distance / earth, scale = Math.cos(t) - slope * Math.sin(t);
          if (scale <= 0) continue;
          const height = ground + h_m, z = (earth + site.eye) / scale - earth;
          if (height >= z && (!hit || distance < hit.distance)) {
            hit = { id, src, ...line.point(distance), distance, line: z, height, h_m };
          }
        }
      });
    }
    return hit ? { state: "가림", reason: `건물 #${hit.id} 가림`, limit, hit } :
      missing ? unknown(missing) : { state: "통과", reason: "건물 통과", limit };
  }
  return { pending, worker, ray };
}
