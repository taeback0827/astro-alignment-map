"""디자인 감사 2차 화면 촬영과 측정.

사용법: python docs/design-audit-2/capture.py <출력 폴더> [상태 이름 ...]
(Playwright 내장 Chromium 대신 설치된 브라우저를 쓰려면 CHROME에 실행 파일 경로를 지정한다.)

저장소 루트를 임시 로컬 서버로 열고 외부 요청은 차단한다(표고 타일만 평탄한 합성 응답).
각 상태를 1440×900 데스크톱과 390×844 터치 화면, 주간·야간 표시에서 촬영하고
같은 이름의 JSON에 문서 가로 넘침, 44px 미만 조작부, 14px 미만 글자, 대비 미달,
한쪽 색 띠 테두리를 기록한다. 전후 비교는 같은 상태 이름으로 두 번 실행해 대조한다.
"""
import json
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DATA = json.loads((ROOT / "examples/lakeside.json").read_text(encoding="utf-8"))
FLAT_DEM = "\n".join(",".join(["858.99"] * 256) for _ in range(256))
READY = 20000
VIEWS = {
    "1440": dict(viewport={"width": 1440, "height": 900}),
    "390": dict(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                is_mobile=True, has_touch=True),
}

PROBE = """() => {
  const visible = el => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"
      && !el.closest("[hidden], .leaflet-tile-pane");
  };
  const name = el => el.id ? "#" + el.id : el.tagName.toLowerCase()
    + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/)[0] : "")
    + (el.textContent.trim() ? "「" + el.textContent.trim().slice(0, 16) + "」" : "");
  const rgb = c => (c.match(/[\\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; })
    .reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  const background = el => {
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== "none" || n.tagName === "svg" || n.tagName === "IMG") return null;
      const c = rgb(s.backgroundColor);
      if (c.length === 3 || c[3] === 1) return c.slice(0, 3);
      if (n.tagName === "DIALOG" && n.open && c[3] > .5) return c.slice(0, 3);
    }
    return rgb(getComputedStyle(document.documentElement).backgroundColor).slice(0, 3);
  };
  const interactive = [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [tabindex='0']")]
    .filter(visible).filter(el => !(el.tagName === "A" && el.closest("p, li small, small")));
  const smallTargets = interactive.map(el => {
    let r = el.getBoundingClientRect();
    const label = el.closest("label");
    if ((el.type === "checkbox" || el.type === "radio") && label) r = label.getBoundingClientRect();
    return { el: name(el), w: Math.round(r.width), h: Math.round(r.height) };
  }).filter(t => t.w < 44 || t.h < 44);
  const texts = [...document.querySelectorAll("body *")].filter(el =>
    [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && visible(el)
    && !el.closest("svg"));
  const smallText = [], lowContrast = [];
  for (const el of texts) {
    const s = getComputedStyle(el), size = parseFloat(s.fontSize);
    if (size < 14) smallText.push({ el: name(el), px: size });
    const bg = background(el);
    if (!bg) continue;
    const fg = rgb(s.color), alpha = fg[3] ?? 1;
    const mix = fg.slice(0, 3).map((v, i) => v * alpha * parseFloat(s.opacity) + bg[i] * (1 - alpha * parseFloat(s.opacity)));
    const need = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700) ? 3 : 4.5;
    const r = ratio(mix, bg);
    if (r < need) lowContrast.push({ el: name(el), ratio: +r.toFixed(2), need });
  }
  const edges = [];
  for (const el of document.querySelectorAll("input:not([type=checkbox],[type=radio],[type=range]), select, textarea")) {
    if (!visible(el)) continue;
    const s = getComputedStyle(el), bg = background(el.parentElement) || [255, 255, 255];
    const r = ratio(rgb(s.borderTopColor).slice(0, 3), bg);
    if (parseFloat(s.borderTopWidth) > 0 && r < 3) edges.push({ el: name(el), ratio: +r.toFixed(2), border: s.borderTopColor });
  }
  const page = rgb(getComputedStyle(document.body).backgroundColor).slice(0, 3);
  const filled = [...document.querySelectorAll("button, a.find")].filter(visible).filter(el => {
    const c = rgb(getComputedStyle(el).backgroundColor);
    return !el.disabled && !el.closest("#grid, .leaflet-marker-icon, #depthPlot, .depth-pin, #map")
      && (c.length === 3 || c[3] === 1) && ratio(c.slice(0, 3), page) >= 3;
  }).map(name);
  const bright = !document.documentElement.classList.contains("night-mode") ? [] :
    [...document.querySelectorAll("body *")].filter(visible).filter(el => {
      if (el.closest("svg, canvas, img, .leaflet-tile-pane, .leaflet-marker-pane") || /^(SVG|CANVAS|IMG)$/i.test(el.tagName)) return false;
      const c = rgb(getComputedStyle(el).backgroundColor), r = el.getBoundingClientRect();
      return (c.length === 3 || c[3] > .5) && lum(c.slice(0, 3)) > .35 && r.width * r.height > 900
        && ratio(c.slice(0, 3), page) >= 3 && !filled.includes(name(el));
    }).map(el => name(el) + " " + getComputedStyle(el).backgroundColor);
  const stripes = [...document.querySelectorAll("body *")].filter(visible).filter(el => {
    const s = getComputedStyle(el), side = parseFloat(s.borderLeftWidth);
    return side >= 2 && parseFloat(s.borderRightWidth) === 0 && parseFloat(s.borderTopWidth) === 0
      && !/transparent|rgba\\(0, 0, 0, 0\\)/.test(s.borderLeftColor);
  }).map(name);
  const scrollers = [...document.querySelectorAll("*")].filter(el =>
    /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1 && visible(el)).map(name);
  return {
    url: location.pathname + location.search,
    overflowX: document.scrollingElement.scrollWidth - innerWidth,
    height: document.scrollingElement.scrollHeight,
    night: document.documentElement.classList.contains("night-mode"),
    focused: document.activeElement ? name(document.activeElement) : null,
    smallTargets, smallText, lowContrast, edges, stripes, scrollers, filled, bright,
  };
}"""


class Files(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT), **k)

    def log_message(self, *a):
        pass


def ready(page):
    expect(page.locator("#minute")).to_be_enabled(timeout=READY)


def plan(page, root):
    page.goto(root + "plan.html", wait_until="commit")
    expect(page.locator("#angles")).to_contain_text("°", timeout=READY)


def calculate(page, root, target=None):
    plan(page, root)
    if target:
        page.locator('[name="target"]').select_option(target)
        page.locator('[name="date"]').fill("2026-12-19")
        page.locator('[name="startTime"]').fill("01:17")
        page.locator('[name="focalLengthMm"]').fill("150")
    page.locator("#calculate").click()
    expect(page.locator("#forecast")).to_be_visible(timeout=READY)
    expect(page.locator("#fixCandidate")).to_be_enabled(timeout=READY)


def hold(page, pattern):
    held = []
    page.route(pattern, lambda route: held.append(route))
    return held


def lake_loading(page, root):
    held = hold(page, "**/examples/lakeside.json")
    with page.expect_request("**/examples/lakeside.json"):
        page.goto(root)
    return held


def lake_error(page, root):
    held = lake_loading(page, root)
    held[0].fulfill(status=503)
    expect(page.locator("#retry")).to_be_visible()


def lake_focus(page, root):
    page.goto(root)
    ready(page)
    for _ in range(4):
        page.keyboard.press("Tab")


def lake_hover(page, root):
    page.goto(root)
    ready(page)
    page.locator("#play").hover()


def lake_all(page, root):
    page.goto(root)
    ready(page)
    page.locator("#all-layers").check()


def lake_time(page, root):
    page.goto(root)
    ready(page)
    page.locator("#time-mode").click()


def lake_coords(page, root):
    page.goto(root)
    ready(page)
    page.locator("#enter-point").click()
    expect(page.locator("#coordinates")).to_be_visible()


def lake_wait(page, root):
    page.goto(root + "?scene=wait")
    ready(page)


def plan_files(page, root):
    plan(page, root)
    for sel in ("#planFiles summary", "#library summary"):
        page.locator(sel).click()


def plan_place(page, root):
    plan(page, root)
    page.locator("#findPlace").click()
    expect(page.locator("#placeDialog")).to_be_visible()


def plan_error(page, root):
    plan(page, root)
    page.locator('[name="focalLengthMm"]').fill("0")
    page.locator("#calculate").click()
    expect(page.locator("[aria-invalid=true]").first).to_be_visible()


def plan_m31(page, root):
    plan(page, root)
    page.locator('[name="target"]').select_option("M31")


def forecast(page, root):
    calculate(page, root)


def forecast_pin(page, root):
    calculate(page, root)
    page.locator("#fixCandidate").click()


def forecast_empty(page, root):
    calculate(page, root)
    page.locator("#clock").fill("400")
    expect(page.locator("#fixCandidate")).to_be_disabled()


def forecast_panels(page, root):
    calculate(page, root)
    page.locator("#fixCandidate").click()
    page.locator("#terrain").click()
    for sel in ("#dates > summary", "#accessPanel > summary", "#journey > summary"):
        page.locator(sel).click()


def forecast_m31(page, root):
    calculate(page, root, "M31")
    page.locator("#fixCandidate").click()
    page.locator("#m31Sky button[aria-pressed]").click()


def fuji_empty(page, root):
    page.goto(root + "fuji.html", wait_until="domcontentloaded")


def with_plan(page, root):
    plan(page, root)
    page.locator('[name="focalLengthMm"]').fill("300")


def fuji_loading(page, root):
    with_plan(page, root)
    hold(page, "https://cyberjapandata.gsi.go.jp/**")
    with page.expect_request("https://cyberjapandata.gsi.go.jp/**"):
        page.goto(root + "fuji.html", wait_until="domcontentloaded")


def fuji(page, root):
    with_plan(page, root)
    page.goto(root + "fuji.html", wait_until="commit")
    ready(page)


def fuji_pin(page, root):
    fuji(page, root)
    page.locator("#grid button").nth(17).click()


def fuji_details(page, root):
    fuji_pin(page, root)
    for summary in page.locator("details:not([open]) > summary").all():
        if summary.is_visible():
            summary.click()


def fuji_error(page, root):
    with_plan(page, root)
    page.unroute("https://cyberjapandata.gsi.go.jp/**")
    page.route("https://cyberjapandata.gsi.go.jp/**", lambda route: route.abort())
    page.goto(root + "fuji.html", wait_until="commit")
    expect(page.locator("body")).to_contain_text("미확인", timeout=READY)


STATES = {
    "lake": lambda p, r: (p.goto(r), ready(p)),
    "lake-loading": lake_loading, "lake-error": lake_error, "lake-focus": lake_focus,
    "lake-hover": lake_hover, "lake-all": lake_all, "lake-time": lake_time,
    "lake-coords": lake_coords, "lake-wait": lake_wait,
    "plan": plan, "plan-files": plan_files, "plan-place": plan_place,
    "plan-error": plan_error, "plan-m31": plan_m31,
    "forecast": forecast, "forecast-pin": forecast_pin, "forecast-empty": forecast_empty,
    "forecast-panels": forecast_panels, "forecast-m31": forecast_m31,
    "fuji-empty": fuji_empty, "fuji-loading": fuji_loading, "fuji": fuji,
    "fuji-pin": fuji_pin, "fuji-details": fuji_details, "fuji-error": fuji_error,
}


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    names = sys.argv[2:] or list(STATES)
    server = ThreadingHTTPServer(("127.0.0.1", 0), Files)
    Thread(target=server.serve_forever, daemon=True).start()
    root = f"http://127.0.0.1:{server.server_port}/"
    summary = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROME"))
        for name in names:
            for width, view in VIEWS.items():
                for theme in ("day", "night"):
                    shot = f"{name}-{width}-{theme}"
                    context = browser.new_context(locale="ko-KR", timezone_id="Asia/Seoul", **view)
                    context.add_init_script(f"localStorage.setItem('astro-night', '{'on' if theme == 'night' else 'off'}')")

                    def intercept(route):
                        url = route.request.url
                        if url.startswith(root):
                            route.continue_()
                        elif url.startswith("https://cyberjapandata.gsi.go.jp/"):
                            route.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"})
                        else:
                            route.abort()

                    context.route("**/*", intercept)
                    page = context.new_page()
                    page.set_default_timeout(8000)
                    try:
                        STATES[name](page, root)
                        page.wait_for_load_state("domcontentloaded")
                        metrics = page.evaluate(PROBE)
                        modal = page.evaluate("!!document.querySelector('dialog[open]')")
                        page.screenshot(path=out / f"{shot}.png", full_page=not modal, animations="disabled")
                    except Exception as error:  # 촬영 실패도 결과에 남긴다.
                        metrics = {"error": str(error).splitlines()[0]}
                        try:
                            page.screenshot(path=out / f"{shot}.png", full_page=True)
                        except Exception:
                            pass
                    (out / f"{shot}.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=1), encoding="utf-8")
                    summary[shot] = {k: len(v) if isinstance(v, list) else v for k, v in metrics.items()
                                     if k in ("error", "overflowX", "smallTargets", "smallText", "lowContrast", "edges", "stripes",
                                              "filled", "bright")}
                    print(shot, summary[shot], flush=True)
                    context.close()
        browser.close()
    server.shutdown()
    (out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
