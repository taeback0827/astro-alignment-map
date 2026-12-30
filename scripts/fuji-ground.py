"""일본 국토지리원 실험 벡터 지도 Z15에서 수면과 길의 선형만 추출."""
import argparse
import gzip
import json
from itertools import chain
from pathlib import Path


def number(data, pos):
    value = 0
    for shift in range(0, 70, 7):
        if pos >= len(data):
            break
        byte = data[pos]
        pos += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, pos
    raise ValueError("잘못된 벡터 타일 정수")


def fields(data):
    pos = 0
    while pos < len(data):
        header, pos = number(data, pos)
        kind = header & 7
        if kind == 0:
            value, pos = number(data, pos)
        else:
            if kind == 2:
                size, pos = number(data, pos)
            elif kind in (1, 5):
                size = 8 if kind == 1 else 4
            else:
                raise ValueError("알 수 없는 필드")
            if pos + size > len(data):
                raise ValueError("잘려 있는 타일")
            value = data[pos:pos+size]
            pos += size
        yield header >> 3, value


def paths(data):
    # MVT의 이동, 선분, 폐곡선 명령. 닫는 점은 별도로 저장하지 않는다.
    pos = x = y = 0
    lines = []
    while pos < len(data):
        header, pos = number(data, pos)
        op = header & 7
        if op == 7:
            continue
        if op not in (1, 2) or (op == 2 and not lines):
            raise ValueError("잘못된 선형")
        for _ in range(header >> 3):
            a, pos = number(data, pos)
            b, pos = number(data, pos)
            x += (a >> 1) ^ -(a & 1)
            y += (b >> 1) ^ -(b & 1)
            if op == 1:
                lines.append([])
            lines[-1].append((x, y))
    return lines


def extract(data):
    water, roads = [], []
    for tag, raw in fields(data):
        if tag != 3:
            continue
        layer = list(fields(raw))
        info = dict(layer)
        name = info[1]
        if name not in (b"waterarea", b"road"):
            continue
        if info.get(5, 4096) != 4096:
            raise ValueError("예상과 다른 타일 좌표 단위")
        for key, feature in layer:
            if key != 2:
                continue
            shape = dict(fields(feature))
            if name == b"waterarea" and shape[3] == 3:
                water.append(paths(shape[4]))
            elif name == b"road" and shape[3] == 2:
                roads.extend(list(chain.from_iterable(line)) for line in paths(shape[4]))
            else:
                raise ValueError("예상과 다른 도형 종류")
    return water, roads


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Z15 x_y.pbf 폴더")
    parser.add_argument("output", type=Path, help="새 gzip JSON 경로")
    args = parser.parse_args()
    cells = {}
    for path in sorted(args.source.glob("*.pbf")):
        x, y = map(int, path.stem.split("_"))
        cells[f"{x}/{y}"] = extract(path.read_bytes())
    if len(cells) != 1094:
        raise ValueError("후지산 v1.0.0의 1,094개 타일 필요")
    payload = json.dumps(cells, separators=(",", ":")).encode()
    with args.output.open("xb") as out:
        out.write(gzip.compress(payload, compresslevel=7, mtime=0))


if __name__ == "__main__":
    main()