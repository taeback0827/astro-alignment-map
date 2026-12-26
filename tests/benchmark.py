# /// script
# requires-python = ">=3.12"
# dependencies = ["playwright==1.63.0"]
# ///
"""기준 측정: python -m tests.benchmark (화면 검사와 같은 Chromium 환경)."""
import json
from http.server import ThreadingHTTPServer
from statistics import median
from threading import Thread
from typing import Final

from playwright.sync_api import Page, Route, sync_playwright

from tests import test_map

GROUND: Final = test_map.gsi_png(900)
RIDGE: Final = test_map.gsi_png(2000)
RUNS: Final = 5


def dem(route: Route) -> None:
    """시야 안에 능선이 생기도록 서쪽 한 열만 높인다. 실제 지형이 아니다."""
    tile = RIDGE if "/15/29017/" in route.request.url else GROUND
    route.fulfill(body=tile, content_type="image/png", headers={"Access-Control-Allow-Origin": "*"})


def picture(page: Page, results: dict[str, str], name: str) -> None:
    """측정 후 원본 RGBA 전체를 브라우저 안에서 해시한다."""
    results[name] = page.evaluate("""async () => {
        const canvas = document.querySelector('#preview');
        const {width, height} = canvas;
        const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
        if (width !== 960 || height !== 640 ||
            !data.some((v,i) => i%4 === 0 && v === 39 && data[i+1] === 93 && data[i+2] === 99))
            throw Error('960×640 지형 윤곽 없음');
        const hash = await crypto.subtle.digest("SHA-256", data);
        return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
    }""")
    results[name + "-caption"] = page.locator("#fixedCaption").inner_text()


def measure(page: Page, root: str) -> tuple[dict[str, float], dict[str, str]]:
    times: dict[str, float] = {}
    results: dict[str, str] = {}
    q = page.locator

    def record(name: str, ready: str) -> None:
        """탐색 시작 또는 입력 이벤트부터 결과를 그릴 기회가 한 번 지난 프레임까지."""
        page.wait_for_function(ready, timeout=120_000).dispose()
        times[name] = page.evaluate("""() => new Promise(resolve => requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(performance.now() - (window.inputStart ?? 0)))))""")
        if not times[name] > 0:
            raise AssertionError(f"{name} 측정 시간 오류")

    page.set_default_timeout(120_000)
    _ = page.add_init_script("""
        const start = () => { window.inputStart = performance.now(); };
        document.addEventListener('click', start, true);
        document.addEventListener('input', start, true);
        // 슬라이더의 change는 이미 그린 뒤에 온다. 높이만 change에서 다시 계산한다.
        document.addEventListener('change', e => {
            if (e.target.name === 'tripodM') start();
        }, true);
    """)
    _ = page.goto(root + "index.html", wait_until="commit")
    record("index", "() => !!document.querySelector('#minute:enabled')")
    q("#minute").fill("15")
    record("lake-minute", """() =>
        document.querySelector('output[for=minute]').value === '20:15'""")
    results["lake"] = q("#status").inner_text()

    _ = page.goto(root + "plan.html", wait_until="commit")
    record("plan", "() => document.querySelector('#angles')?.textContent.includes('10.29°')")
    q("#overlap").click()
    q("#calculate").click()
    record("search", """() =>
        document.querySelector('#when').textContent.trim() === '01:12' &&
        document.querySelector('#candidate').textContent.includes('35.335462, 138.896235')""")
    results["candidate"] = q("#candidate").inner_text()
    q("#terrain").click()
    q("#survey [name=lat]").fill("35.345")
    q("#survey [name=lon]").fill("138.85")
    q("#runSurvey").click()
    record("terrain", """() =>
        document.querySelector('#surveyProgress').textContent.includes('77/77') &&
        document.querySelector('#sampleInfo').textContent.includes('DEM5A') &&
        document.querySelectorAll('#geo .sample').length === 77""")
    results["terrain"] = q("#sampleInfo").inner_text()
    q("#forward").click()
    record("forecast-minute", "() => document.querySelector('#when').textContent.trim() === '01:13'")
    results["samples"] = q("#geo .sample").evaluate_all(
        "nodes => JSON.stringify(nodes.map(n => [n.dataset.state,n.getAttribute('aria-label'),n.title]))"
    )

    _ = page.goto(root + "fuji.html", wait_until="commit")
    record("fuji", """() => !!document.querySelector('#minute:enabled') &&
        document.querySelectorAll('#grid button').length === 77 &&
        document.querySelector('#sampling').textContent.includes('DEM5A')""")
    q("#minute").fill("41")
    record("grid-minute", """() =>
        document.querySelector('#minute').getAttribute('aria-valuetext').includes('00:41')""")
    for index, name in [(17, "picture"), (18, "change-site")]:
        q("#grid button").nth(index).click()
        record(name, f"""() =>
            document.querySelector('#localTime').textContent.includes('{index+1}번 · 00:41') &&
            document.querySelector('#fixedCaption').textContent.includes('1921개')""")
        picture(page, results, name)
    q("#minute").fill("42")
    record("picture-minute", """() =>
        document.querySelector('#localTime').textContent.includes('19번 · 00:42') &&
        document.querySelector('#fixedCaption').textContent.includes('1921개')""")
    picture(page, results, "picture-minute")
    results["grid"] = q("#grid button").evaluate_all("nodes => JSON.stringify(nodes.map(n => n.title))")
    q("[name=tripodM]").fill("2")
    q("[name=tripodM]").blur()
    record("tripod", """() =>
        document.querySelector('#clearance').textContent.includes('902.00') &&
        document.querySelector('#fixedCaption').textContent.includes('1921개')""")
    picture(page, results, "tripod")
    results["tripod-grid"] = q("#grid button").evaluate_all("nodes => JSON.stringify(nodes.map(n => n.title))")
    return times, results


def benchmark(root: str) -> None:
    samples: dict[str, list[float]] = {}
    reference = None
    with sync_playwright() as pw, pw.chromium.launch() as browser:
        print(json.dumps({"chromium": browser.version}), flush=True)
        for _ in range(RUNS):
            with browser.new_context(locale="ko-KR", timezone_id="Asia/Seoul",
                                     viewport={"width": 1280, "height": 960}) as context:
                errors: list[str] = []
                _ = context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(root) else r.abort())
                _ = context.route("https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/15/**", dem)
                page = context.new_page()
                page.on("pageerror", lambda error, log=errors: log.append(str(error)))
                times, results = measure(page, root)
                if errors:
                    raise RuntimeError(errors)
                if reference is None:
                    reference = results
                    _ = page.locator("#fixedPhoto").screenshot(path="test-results/benchmark-tripod.png")
                    print(json.dumps(results, ensure_ascii=False), flush=True)
                elif reference != results:
                    raise AssertionError([k for k in results if results[k] != reference[k]])
                print(json.dumps(times), flush=True)
                for name, ms in times.items():
                    samples.setdefault(name, []).append(ms)
    for name, values in samples.items():
        print(f"{name}: {median(values):.1f} ms [{min(values):.1f}, {max(values):.1f}]")


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), test_map.StaticFiles) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            benchmark(f"http://127.0.0.1:{server.server_port}/")
        finally:
            server.shutdown()
            thread.join()
