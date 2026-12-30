"""로컬 정적 서버만 사용하는 지도 회귀 검사."""
import base64
import json
import math
import os
from pathlib import Path
import re
import struct
import zlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
import unittest

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "examples/lakeside.json"
BROWSER = os.environ.get("BROWSER", "chromium")
READY_MS = 20000
if BROWSER not in {"chromium", "firefox", "webkit"}:
    raise ValueError("BROWSER는 chromium, firefox, webkit 중 하나여야 함")


def dem_tile(cells):
    return "\n".join(",".join(cells[i:i + 256]) for i in range(0, len(cells), 256))


def gsi_png(height: float) -> bytes:
    value = round(height * 100) if height >= 0 else 0x1000000 + round(height * 100)
    rgb = bytes([value >> 16 & 255, value >> 8 & 255, value & 255])
    raw = b"".join(b"\x00" + rgb * 256 for _ in range(256))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 256, 256, 8, 2, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


FLAT_DEM = dem_tile(["858.99"] * 65536)


class StaticFiles(SimpleHTTPRequestHandler):
    # 모듈을 여러 개 요청할 때 정적 파일 연결 재사용
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        pass


class MapServer(ThreadingHTTPServer):
    # 동시에 도착하는 지도와 모듈 요청을 기본 5개보다 넉넉히 수용
    request_queue_size = 64


class BrowserCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server = MapServer(("127.0.0.1", 0), StaticFiles)
        cls.addClassCleanup(server.server_close)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(thread.join, 5)
        cls.addClassCleanup(server.shutdown)
        cls.root = f"http://127.0.0.1:{server.server_port}/"
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = getattr(pw, BROWSER).launch(headless=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.errors = []
        self.context = self.browser.new_context(locale="ko-KR", timezone_id="Asia/Seoul",
                                                viewport={"width": 1280, "height": 960})
        self.addCleanup(self.context.close)
        self.context.route("**/*", self.intercept)
        self.page = self.context.new_page()
        self.page.add_init_script("""
            (() => {
                const native = window.fetch;
                window.fetch = (input, init) => {
                    const url = typeof input === "string" ? input : input?.url ?? "";
                    if (!window.__dem5aReal &&
                        url.startsWith("https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/"))
                        return Promise.resolve(new Response(null, {
                            status: 404, headers: {"Access-Control-Allow-Origin": "*"},
                        }));
                    return native.call(window, input, init);
                };
            })();
        """)
        self.page.set_default_timeout(6000)
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.on("response", self.check_response)
        self.q = self.page.locator
        self.data = json.loads(DATA.read_text(encoding="utf-8"))
        self.addCleanup(self.capture_failure)

    def capture_failure(self):
        result = self._outcome.result
        if any(case is self for case, _ in result.failures + result.errors):
            dest = ROOT / "test-results" / f"{BROWSER}-{self._testMethodName}.png"
            dest.parent.mkdir(exist_ok=True)
            self.page.screenshot(path=dest, full_page=True, timeout=5000)

    def intercept(self, route):
        url = route.request.url
        if url.startswith(self.root):
            route.continue_()
        elif url.startswith("https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/"):
            route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"})
        else:
            self.errors.append(f"예기치 않은 외부 요청 {url.split('?')[0]}")
            route.abort()

    def check_response(self, response):
        if response.status >= 400 and not response.url.endswith("/favicon.ico") and "/dem5a_png/" not in response.url:
            self.errors.append(f"{response.status} {response.url}")

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def map_ready(self, timeout=READY_MS):
        # 호숫가는 JSON 적용 후, 정렬 지도는 표고와 천문 계산이 끝난 뒤 시각을 바꿀 수 있다.
        expect(self.q("#minute")).to_be_enabled(timeout=timeout)

    def open_map(self, path, timeout=READY_MS):
        self.page.goto(self.root + path, wait_until="commit")
        self.map_ready(timeout)

    def lake(self):
        self.open_map("")

    def settings(self):
        self.page.goto(self.root + "plan.html", wait_until="commit")
        expect(self.q("#angles")).to_contain_text("10.29°", timeout=READY_MS)

    def minute(self, value):
        self.q("#minute").fill(str(value))
        expect(self.q("output[for=minute]")).to_have_text(f"20:{value}")


class MapTests(BrowserCase):
    def test_lake_ready_before_unrelated_image(self):
        pending = []
        self.page.route("**/pending.png", lambda route: pending.append(route))
        self.page.add_init_script("""
            document.addEventListener("DOMContentLoaded", () => {
                const image = document.createElement("img");
                image.src = "pending.png";
                document.body.append(image);
            });
        """)
        try:
            self.lake()
            self.assertEqual(self.page.evaluate("document.readyState"), "interactive")
            self.minute(15)
            expect(self.q("#status")).to_have_text("후보 범위")
        finally:
            for route in pending:
                route.abort()

    def test_night_contrast_on_map_and_fixed_sample(self):
        def check_text(selector):
            ratio = self.q(selector).first.evaluate("""el => {
                const luminance = color => {
                    const rgb = color.match(/\\d+/g).map(n => n / 255)
                        .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
                    return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
                };
                let panel = el;
                while (getComputedStyle(panel).backgroundColor === "rgba(0, 0, 0, 0)")
                    panel = panel.parentElement;
                const ink = luminance(getComputedStyle(el).color);
                const paper = luminance(getComputedStyle(panel).backgroundColor);
                return (Math.max(ink, paper) + .05) / (Math.min(ink, paper) + .05);
            }""")
            self.assertGreaterEqual(ratio, 4.5, selector)

        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.page.get_by_role("button", name="야간 표시", exact=True).press("Space")
        for selector in ("#geo .leaflet-control-scale-line", "#geo .leaflet-control-attribution a", "#pinText"):
            check_text(selector)

        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).click()
        for selector in ("#sampleInfo", "#location", "#sight", "#clear"):
            check_text(selector)

    def test_map_tooltip_size_night_color_and_zoom_alignment(self):
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        tooltip = self.q("#geo .leaflet-tooltip").first
        expect(tooltip).to_be_visible()
        self.assertGreaterEqual(
            tooltip.evaluate("el => parseFloat(getComputedStyle(el).fontSize)"), 14)
        tops = self.q("#geo .leaflet-control-zoom a").evaluate_all(
            "items => items.map(a => a.getBoundingClientRect().top)")
        self.assertEqual(len(tops), 2)
        self.assertAlmostEqual(tops[0], tops[1], places=1)
        self.page.get_by_role("button", name="야간 표시", exact=True).press("Space")
        self.assertNotEqual(
            tooltip.evaluate("el => getComputedStyle(el).backgroundColor"), "rgb(255, 255, 255)")

    def test_night_coordinate_dialog_edges(self):
        self.lake()
        self.page.get_by_role("button", name="야간 표시", exact=True).press("Space")
        self.q("#enter-point").click()
        ratios = self.q("#coordinates input").evaluate_all("""els => els.map(el => {
            const lum = color => color.match(/\\d+/g).slice(0, 3).map(n => n / 255)
                .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
                .reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
            const s = getComputedStyle(el), a = lum(s.borderTopColor), b = lum(s.backgroundColor);
            return [(Math.max(a, b) + .05) / (Math.min(a, b) + .05), b];
        })""")
        self.assertEqual(len(ratios), 2)
        for edge, background in ratios:
            self.assertGreaterEqual(edge, 3)
            self.assertLess(background, .15)
        self.page.keyboard.press("Escape")

    def test_night_plan_input_edges_and_focus(self):
        ratio = """(el, prop) => {
            const lum = color => color.match(/\\d+/g).slice(0, 3).map(n => n / 255)
                .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
                .reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
            let panel = el.parentElement;
            while (getComputedStyle(panel).backgroundColor === "rgba(0, 0, 0, 0)") panel = panel.parentElement;
            const a = lum(getComputedStyle(el)[prop]), b = lum(getComputedStyle(panel).backgroundColor);
            return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        }"""
        self.settings()
        self.page.get_by_role("button", name="야간 표시", exact=True).press("Space")
        fields = self.q("#plan :is(input:not([type=checkbox]), select):visible")
        self.assertGreater(fields.count(), 10)
        for i in range(fields.count()):
            self.assertGreaterEqual(fields.nth(i).evaluate(ratio, "borderTopColor"), 3, i)
        lens = self.q('[name="focalLengthMm"]')
        lens.fill("0")
        self.q("#calculate").click()
        expect(lens).to_have_attribute("aria-invalid", "true")
        self.assertGreaterEqual(lens.evaluate(ratio, "borderTopColor"), 3)
        lens.focus()
        self.assertGreaterEqual(lens.evaluate(ratio, "outlineColor"), 3)
        lens.fill("200")
        self.q("#calculate").click()
        for selector in ("#departure", "#setupMinutes"):
            self.assertGreaterEqual(self.q(selector).evaluate(ratio, "borderTopColor"), 3, selector)

    def test_night_fuji_grid_and_inputs_stay_dark(self):
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.open_map("fuji.html")
        self.page.get_by_role("button", name="야간 표시", exact=True).press("Space")
        self.q("#grid button").nth(17).click()
        lightness = """els => els.map(el => {
            const c = getComputedStyle(el).backgroundColor.match(/\\d+/g).slice(0, 3).map(n => n / 255)
                .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
            return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
        })"""
        self.assertLess(max(self.q("#grid button").evaluate_all(lightness)), .15)
        inputs = self.q(":is(#shootingDirection, #accessEvidence, #fixed, #references) :is(input, select)")
        self.assertLess(max(inputs.evaluate_all(lightness)), .15)
        edges = inputs.evaluate_all("""els => els.map(el => {
            const lum = color => color.match(/\\d+/g).slice(0, 3).map(n => n / 255)
                .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
                .reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
            const a = lum(getComputedStyle(el).borderTopColor), b = lum(getComputedStyle(el).backgroundColor);
            return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        })""")
        self.assertGreaterEqual(min(edges), 3)

    def test_night_secondary_buttons_keep_edges(self):
        ratio = """el => {
            const lum = color => color.match(/\\d+/g).slice(0, 3).map(n => n / 255)
                .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
                .reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
            let panel = el.parentElement;
            while (getComputedStyle(panel).backgroundColor === "rgba(0, 0, 0, 0)") panel = panel.parentElement;
            const s = getComputedStyle(el), a = lum(s.borderTopColor), b = lum(getComputedStyle(panel).backgroundColor);
            return [(Math.max(a, b) + .05) / (Math.min(a, b) + .05), lum(s.backgroundColor)];
        }"""
        self.settings()
        self.q('[name="target"]').select_option("M31")
        self.q('[name="date"]').fill("2026-12-19")
        self.q('[name="startTime"]').fill("01:17")
        self.q('[name="toleranceDeg"]').fill("0.25")
        self.q('[name="focalLengthMm"]').fill("150")
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#m31Sky button[aria-pressed]").click()
        expect(self.q("#skyPass button").first).to_be_visible()
        self.page.get_by_role("button", name="야간 표시", exact=True).press("Space")
        for selector in ("#skyPass button", "#previous", "#forward", "#edit"):
            edge, background = self.q(selector).first.evaluate(ratio)
            self.assertGreaterEqual(edge, 3, selector)
            self.assertLess(background, .15, selector)

    def test_night_display_preserves_pin_and_plan(self):
        self.lake()
        self.minute(15)
        self.q('[data-site="lot"]').press("Enter")
        expect(self.q("#location")).to_contain_text("공터")
        self.q('[data-site="deck"]').click()
        expect(self.q("#pin")).to_have_attribute("transform", "translate(500,380)")
        night = self.page.get_by_role("button", name="야간 표시", exact=True)
        light = self.q("body").evaluate("el => getComputedStyle(el).backgroundColor")
        night.press("Space")
        expect(night).to_have_attribute("aria-pressed", "true")
        expect(self.q("body")).not_to_have_css("background-color", light)
        expect(self.q("#minute")).to_have_value("15")
        expect(self.q("#location")).to_contain_text("전망대")
        expect(self.q("#pin")).to_have_attribute("transform", "translate(500,380)")
        self.settings()
        expect(night).to_have_attribute("aria-pressed", "true")
        self.q("#overlap").click()
        self.q("#calculate").click()
        expect(self.q("#geo")).to_be_visible()
        when = self.q("#when").inner_text()
        night.press("Enter")
        expect(self.q("body")).to_have_css("background-color", light)
        expect(self.q("#when")).to_have_text(when)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.open_map("fuji.html")
        expect(night).to_have_attribute("aria-pressed", "false")
        expect(self.q("#survey")).to_be_visible()

    def test_no_one_side_colour_stripes(self):
        sides = """el => { const s = getComputedStyle(el);
            return [s.borderLeftWidth, s.borderInlineStartWidth, s.boxShadow]; }"""
        held = []
        self.page.route("**/examples/lakeside.json", lambda route: held.append(route))
        with self.page.expect_request("**/examples/lakeside.json"):
            self.page.goto(self.root)
        self.assertEqual(self.q("#load-state").evaluate(sides), ["0px", "0px", "none"])
        held[0].fulfill(status=503)
        expect(self.q("#retry")).to_be_visible()
        self.errors.remove(f"503 {self.root}examples/lakeside.json")
        self.assertEqual(self.q("#load-state").evaluate(sides), ["0px", "0px", "none"])
        self.settings()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        for selector in ("#pinText", "#tileNote"):
            self.assertEqual(self.q(selector).evaluate(sides)[:2], ["0px", "0px"], selector)
        self.assertEqual(self.q("#pinText").evaluate("el => getComputedStyle(el, '::before').content"), '"● " / ""')

    def test_one_filled_button_and_checked_toggles(self):
        count = """() => [...document.querySelectorAll('button, a.find')].filter(el => {
            const r = el.getBoundingClientRect(), s = getComputedStyle(el);
            const bg = s.backgroundColor.match(/[\\d.]+/g).map(Number);
            const page = getComputedStyle(document.body).backgroundColor.match(/[\\d.]+/g).map(Number);
            const lum = c => c.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
                .reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
            const [hi, lo] = [lum(bg), lum(page)].sort((a, b) => b - a);
            return r.width && !el.disabled && !el.closest('#map, #grid, dialog:not([open])') && (bg[3] ?? 1) === 1
                && (hi + .05) / (lo + .05) >= 3;
        }).map(el => el.textContent.trim())"""
        night = self.page.get_by_role("button", name="야간 표시", exact=True)
        self.lake()
        for _ in range(2):
            self.assertEqual(self.page.evaluate(count), ["새 촬영 계획 시작"])
            spot = self.q("#spot-mode")
            self.assertEqual(spot.evaluate("el => getComputedStyle(el, '::before').content"), '"✓ " / ""')
            expect(spot).to_have_css("box-shadow", "none")
            expect(self.q("#time-mode")).to_have_css("box-shadow", "none")
            expect(self.q('.site-header [aria-current]')).to_have_css("box-shadow", "none")
            night.click()
        width = "el => el.getBoundingClientRect().width"
        pressed = self.q("#spot-mode").evaluate(width)
        self.q("#time-mode").click()
        expect(self.q("#spot-mode")).to_have_attribute("aria-pressed", "false")
        self.assertEqual(self.q("#spot-mode").evaluate(width), pressed)
        self.settings()
        self.assertEqual(self.page.evaluate(count), ["시간별 촬영지 계산"])
        self.q("#calculate").click()
        expect(self.q("#fixCandidate")).to_be_enabled()
        self.assertEqual(self.page.evaluate(count), ["이 후보 고정"])
        night.click()
        self.assertEqual(self.page.evaluate(count), ["이 후보 고정"])

    def test_lake_polygons_and_recommendations(self):
        self.lake()
        for frame in self.data["frames"]:
            self.minute(int(frame["time"][-2:]))
            points = " ".join(f"{x},{600-y}" for x, y in frame["ring"])
            expect(self.q("#area")).to_have_attribute("points", points)
        self.minute(15)
        order = self.q("#candidates button").evaluate_all("items => items.map(x=>x.value)")
        self.assertEqual(order, self.data["expected"]["recommendedAt2015"])
        for place in order:
            self.q(f'#candidates button[value="{place}"]').click()
            window = self.data["expected"][place]
            self.assertEqual(re.findall("20:[0-9]+", self.q("#windows").inner_text()),
                             [window[k] for k in ("first", "best", "last")])
        self.q('[data-site="closed"]').press("Enter")
        expect(self.q("#availability")).to_contain_text("출입 금지")
        expect(self.q("#windows button")).to_have_count(0)

    def test_access_and_time_after_setup(self):
        self.data["places"].insert(0, {"id": "third", "name": "빈터", "xy": [390, 205],
                                       "access": "unknown", "evidence": "경로 추정"})
        self.page.route("**/examples/lakeside.json", lambda route: route.fulfill(json=self.data))
        self.lake()
        self.minute(15)
        self.q("#period").select_option("360")
        self.q("#departure").fill("05:40")
        self.q("#setup").fill("8")
        self.q("#travel-deck").fill("10")
        self.q("#travel-lot").fill("15")
        deck = self.q('#candidates button[value="deck"]')
        lot = self.q('#candidates button[value="lot"]')
        third = self.q('#candidates button[value="third"]')
        expect(deck).to_contain_text("출처: 가상 호숫가 보행로 도면")
        expect(deck).to_contain_text("야간 개방 미확인")
        expect(deck).to_contain_text("목표 06:00까지 2분 여유 · 촬영 종료 06:03까지 5분 여유")
        expect(lot).to_contain_text("목표 06:00까지 3분 부족 · 촬영 종료 06:01까지 2분 부족")
        expect(third).to_contain_text("이동 시간 미확인 · 시간 여유 미확인")
        self.q('[data-site="third"]').press("Enter")
        expect(third).to_have_attribute("aria-pressed", "true")
        expect(third).to_contain_text("접근 미확인")
        expect(third).to_contain_text("경로 추정")
        expect(self.q("#excluded")).to_contain_text("야간 출입 금지")
        expect(self.q('#candidates button[value="closed"]')).to_have_count(0)
        self.q("#travel-third").fill("10")
        expect(self.q("#candidates button").first).to_have_attribute("value", "deck")
        self.q("#travel-deck").fill("13")
        expect(self.q("#candidates button").first).to_have_attribute("value", "third")
        expect(deck).to_contain_text("1분 부족 · 촬영 종료 06:03까지 2분 여유")
        deck.click()
        self.q("#add-site").click()
        self.q("#open-compare").click()
        expect(self.q("#views .access")).to_contain_text("목표 06:00까지 1분 부족")
        self.q("#compare-minute").fill("16")
        expect(self.q("#views .access")).to_contain_text("목표 06:01까지 0분 여유")
        self.q("#comparison header button").click()
        self.q("#travel-deck").fill("")
        expect(deck).to_contain_text("시간 여유 미확인")
        expect(deck).not_to_contain_text("1분 부족")

    def test_departure_without_numeric_time(self):
        self.lake()
        self.minute(15)
        departure = self.q("#departure")
        departure.evaluate("el => Object.defineProperty(el, 'valueAsNumber', {value: NaN})")
        departure.fill("19:57")
        self.q("#setup").fill("8")
        self.q("#travel-deck").fill("10")
        deck = self.q('#candidates button[value="deck"]')
        expect(deck).to_contain_text("목표 20:15까지 0분 여유")
        departure.fill("")
        expect(deck).to_contain_text("시간 여유 미확인")

    def test_early_input_and_morning_layers(self):
        def serve(route):
            self.page.evaluate("""() => {
                document.querySelector('#period').value = '360';
                document.querySelector('#setup').value = '8';
            }""")
            route.fulfill(json=self.data)

        self.page.route("**/examples/lakeside.json", serve)
        self.lake()
        expect(self.q("#setup")).to_have_value("8")
        expect(self.q("#travel-deck")).to_have_value("")
        expect(self.q(".ticks span")).to_have_text(["05:55", "06:00", "06:05"])
        self.q("#minute").fill("15")
        self.q("#all-layers").check()
        expect(self.q("#verdicts span")).to_have_text(["① 일치", "② 일치", "③ 범위 밖", "④ 범위 밖"])
        self.q("#layers input").nth(1).uncheck()
        expect(self.q("#candidates button")).to_have_count(2)
        self.q("#minute").fill("10")
        expect(self.q("#candidates")).to_have_text("추천 지점 없음")
        expect(self.q("#status")).to_have_text("후보 범위")

    def test_foreground_layers_at_one_pin(self):
        self.lake()
        self.minute(15)
        self.q("#all-layers").check()
        box = self.q("#map").bounding_box()

        def pin(x, y):
            self.page.mouse.click(box["x"] + x * box["width"] / 1000,
                                  box["y"] + (600 - y) * box["height"] / 600)

        pin(600, 250)
        expect(self.q("#location")).to_contain_text("고정 위치")
        results = self.q("#verdicts span")
        expect(results).to_have_text(["① 일치", "② 일치", "③ 범위 밖", "④ 범위 밖"])
        fixed = self.q("#pin").get_attribute("transform")
        first = self.q("#area").get_attribute("points")
        self.q("#layers input").nth(2).uncheck()
        expect(results).to_have_text(["① 일치", "③ 범위 밖", "④ 범위 밖"])
        expect(self.q("#area")).to_have_attribute("points", first)
        self.q("#all-layers").check()
        expect(results.nth(1)).to_have_text("② 일치")
        expect(self.q("#pin")).to_have_attribute("transform", fixed)
        expect(self.q("#minute")).to_have_value("15")
        self.q("#layers input").nth(1).uncheck()
        expect(results).to_have_text(["② 일치", "③ 범위 밖", "④ 범위 밖"])
        expect(self.q("#area")).to_have_attribute("points", "")
        self.minute(10)
        expect(results.first).to_have_text("② 가림")
        expect(self.q("#status")).to_have_text("후보 범위")
        expect(self.q("#candidates")).to_have_text("추천 지점 없음")
        expect(self.q("#path-info")).to_be_hidden()
        self.minute(15)
        self.q("#all-layers").check()
        pin(500, 500)
        expect(results).to_have_text([f"{n} 범위 밖" for n in "①②③④"])
        pin(750, 260)
        expect(results.nth(1)).to_have_text("② 가림")
        pin(200, 500)
        expect(results.nth(2)).to_have_text("③ 미확인")
        pin(180, 480)
        expect(results.nth(2)).to_have_text("③ 미확인")
        expect(self.q("#choices button").nth(2)).to_contain_text("첫 확인 20:16")
        self.q("#all-layers").uncheck()
        expect(results).to_have_count(0)
        expect(self.q("#area")).to_have_attribute("points", "")
        expect(self.q("#pin")).to_have_attribute("visibility", "visible")

    def test_lake_coordinate_and_minute_controls(self):
        self.lake()
        self.q("#all-layers").check()
        self.minute(15)
        enter = self.q("#enter-point")
        enter.press("Enter")
        east = self.q('[name="east"]')
        north = self.q('[name="north"]')
        east.fill("1001")
        north.press("Enter")
        expect(self.q("#coordinates")).to_be_visible()
        east.press("Escape")
        expect(enter).to_be_focused()
        expect(self.q("#pin")).to_have_attribute("transform", "translate(500,380)")

        enter.press("Space")
        east.fill("600")
        north.fill("250")
        north.press("Enter")
        expect(enter).to_be_focused()
        expect(self.q("#verdicts span")).to_have_text(["① 일치", "② 일치", "③ 범위 밖", "④ 범위 밖"])
        self.q("#later").click()
        expect(self.q("output[for=minute]")).to_have_text("20:16")
        self.q("#earlier").click()
        expect(self.q("output[for=minute]")).to_have_text("20:15")
        expect(self.q("#pin")).to_have_attribute("transform", "translate(600,350)")
        self.q("#shortcuts").get_by_text("통제 구역").click()
        expect(self.q("#availability")).to_contain_text("출입 금지")
        self.q("#clear").click()
        expect(enter).to_be_focused()
        expect(self.q("#pin")).to_have_attribute("visibility", "hidden")

    def test_wait_or_move_for_same_foreground_and_time(self):
        self.lake()
        self.q("#modes a").click()
        rows = self.q("#choices button")
        expect(rows.nth(0)).to_contain_text("시작 18:09 · 최적 18:10 · 종료 18:11")
        expect(rows.nth(1)).to_contain_text("시작 18:19 · 최적 18:20 · 종료 18:20 (10분 대기)")
        expect(rows.nth(2)).to_contain_text("미확인")
        expect(rows.nth(3)).to_contain_text("가림")
        self.q("#time-mode").click()
        rows.nth(1).click()
        expect(rows.first).to_contain_text("제자리 · 0 m")
        expect(rows.nth(1)).to_contain_text("동쪽 100 m")
        expect(self.q("#move")).to_have_attribute("visibility", "visible")
        expect(self.q("#move circle")).to_have_attribute("transform", "translate(600,380)")
        expect(self.q("#pin")).to_have_attribute("transform", "translate(500,380)")
        expect(self.q("#preview")).to_contain_text("② 18:10 · 일치")
        expect(self.q("#preview")).to_contain_text("600, 220 m")
        expect(self.q("#preview i")).to_be_visible()
        self.q("#spot-mode").click()
        expect(self.q("#move")).to_have_attribute("visibility", "hidden")
        expect(self.q("#map")).to_have_attribute("aria-label", re.compile("② 18:10"))
        expect(self.q("#focus-layer")).to_contain_text("②")
        expect(self.q("output[for=minute]")).to_have_text("18:10")
        expect(self.q("#preview")).to_contain_text("② 18:10 · 범위 밖")
        expect(self.q("#preview")).to_contain_text("500, 220 m")
        self.q('[data-site="lot"]').press("Enter")
        expect(rows.nth(1)).to_contain_text("일치 없음")
        self.q("#time-mode").click()
        expect(rows.nth(1)).to_contain_text("남동쪽 201.6 m")
        rows.nth(2).click()
        expect(self.q("#preview i")).to_be_hidden()
        expect(self.q("#move")).to_have_attribute("visibility", "hidden")
        self.q("#all-layers").uncheck()
        expect(self.q("#preview")).to_be_hidden()
        expect(self.q("#choices button:visible")).to_have_count(0)
        self.q("#layers input").nth(3).check()
        expect(self.q("#status")).to_contain_text("미확인")
        self.q("#layers input").nth(2).check()
        self.q("#play").click()
        self.q('[data-site="closed"]').press("Enter")
        expect(self.q("#play")).to_have_text("재생")
        expect(rows.nth(1)).to_contain_text("추천 제외 · 출입 금지")
        expect(self.q("#move")).to_have_attribute("visibility", "hidden")
        expect(self.q("#preview")).to_be_hidden()

    def test_waiting_scene_invalid_front(self):
        self.data["waitingScene"]["front"]["ring"] = [None]
        self.page.route("**/examples/lakeside.json", lambda route: route.fulfill(json=self.data))
        self.open_map("?scene=wait")
        expect(self.q("#verdicts span").first).to_have_text("① 자료 오류")
        expect(self.q("#preview")).to_contain_text("자료 오류")
        expect(self.q("#choices button").nth(1)).to_contain_text("최적 18:20")

    def test_bad_foreground_does_not_disable_other_layers(self):
        self.page.route("**/examples/lakeside.json", lambda route: route.fulfill(json=self.data))
        options = self.data.pop("alternatives")
        self.lake()
        self.minute(15)
        expect(self.q("#verdicts span")).to_have_text("① 일치")
        self.data["alternatives"] = options
        options[0]["regions"] = []
        options[1]["regions"][0]["ring"] = [None]
        self.lake()
        self.minute(15)
        self.q("#all-layers").check()
        expect(self.q("#verdicts span")).to_have_text(["① 일치", "② 자료 오류", "③ 자료 오류", "④ 범위 밖"])
        expect(self.q("#alternatives polygon")).to_have_count(1)
        self.q("#layers input").nth(1).uncheck()
        expect(self.q("#candidates button")).to_have_count(2)
        expect(self.q("#path-info")).to_be_hidden()

    def test_compare_shared_time_without_moving_map(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.lake()
        self.minute(15)
        self.q("#add-site").click()
        expect(self.q("#add-site")).to_be_disabled()
        self.q("#open-compare").click()
        expect(self.q("#views article")).to_have_count(1)
        expect(self.q("#common")).to_be_hidden()
        self.q("#comparison header button").click()
        self.q('[data-site="lot"]').press("Enter")
        self.q("#add-site").click()
        before = self.q("#map").get_attribute("viewBox"), self.q("#pin").get_attribute("transform")
        self.q("#open-compare").click()
        expect(self.q("#common")).to_contain_text("20:14–20:16")
        cards = self.q("#views article")
        expect(cards).to_have_count(2)
        for i, name in enumerate(["전망대", "공터"]):
            expect(cards.nth(i).locator("h3")).to_have_text(name)
            expect(cards.nth(i).locator("strong")).to_have_text("20:15 · 구도 일치")
            expect(cards.nth(i).locator("button")).to_contain_text("최적 20:15")
        self.q("#compare-minute").fill("12")
        expect(cards.nth(0)).to_contain_text("20:12 · 구도 일치")
        expect(cards.nth(1)).to_contain_text("20:12 · 범위 밖")
        cards.last.locator(".photo").evaluate("photo => photo.scrollIntoView({block: 'center'})")
        expect(cards.last.locator(".photo")).to_be_in_viewport()
        expect(self.q("#comparison header button")).to_be_in_viewport()
        expect(self.q("#compare-minute")).to_be_in_viewport()
        expect(self.q("#compare-sites")).to_contain_text("전망대 / 공터")
        self.assertLessEqual(self.page.evaluate("document.querySelector('dialog').scrollWidth"), 390)
        self.q("#comparison header button").click()
        expect(self.q("#minute")).to_have_value("15")
        self.assertEqual(before, (self.q("#map").get_attribute("viewBox"), self.q("#pin").get_attribute("transform")))
        self.q('[data-site="closed"]').press("Enter")
        self.q("#saved-sites button").first.click()
        expect(self.q("#add-site")).to_be_disabled()

    def test_lake_retry_after_unavailable_data(self):
        pending = []
        self.page.route("**/examples/lakeside.json", lambda route: pending.append(route))
        with self.page.expect_request("**/examples/lakeside.json"):
            self.page.goto(self.root)
        expect(self.q("#map")).to_be_hidden()
        expect(self.q("#minute")).to_be_hidden()
        expect(self.q("#fixed")).to_be_hidden()
        pending[0].fulfill(status=503)
        retry = self.page.get_by_role("button", name="다시 시도")
        expect(retry).to_be_visible()
        self.errors.remove(f"503 {self.root}examples/lakeside.json")
        expect(self.q("#load-message")).to_contain_text("503")
        expect(self.q("#map")).to_be_hidden()
        expect(self.q("#preview")).to_be_hidden()
        expect(self.q("#access")).to_be_hidden()
        with self.page.expect_request("**/examples/lakeside.json"):
            retry.press("Enter")
        expect(retry).to_be_disabled()
        pending[1].fulfill(json=self.data)
        self.map_ready()
        expect(self.q("#minute")).to_be_focused()
        expect(self.q("output[for=minute]")).to_have_text("20:10")
        expect(self.q("#location")).to_contain_text("전망대")
        expect(self.q("#places [data-site=deck]")).to_have_count(1)
        self.assertEqual(len(pending), 2)

    def test_missing_empty_and_corrupt_frame(self):
        def serve(route):
            route.fulfill(json=self.data)

        self.page.route("**/examples/lakeside.json", serve)
        for variant, status in [("missing", "미계산"), ("empty", "후보 없음"), ("bad", "자료 오류")]:
            self.data = json.loads(DATA.read_text(encoding="utf-8"))
            frames = self.data["frames"]
            if variant == "missing":
                frames.pop(5)
            else:
                frames[5]["ring"] = [] if variant == "empty" else [None]
            self.lake()
            self.minute(14)
            self.assertTrue(self.q("#area").get_attribute("points"))
            self.minute(15)
            expect(self.q("#status")).to_have_text(status)
            expect(self.q("#preview figcaption")).to_contain_text(status)
            expect(self.q("#availability")).to_contain_text(status)
            expect(self.q("#availability button")).to_contain_text("20:16")
            if variant == "bad":
                expect(self.q("#availability")).to_contain_text("자료를")
            expect(self.q("#area")).to_have_attribute("points", "")
            expect(self.q("#path-info")).to_be_hidden()
            expect(self.q("#windows button")).to_have_count(2)
            boundary = "종료" if variant == "empty" else "마지막 확인"
            expect(self.q("#windows button").first).to_contain_text(f"{boundary} 20:14")
            self.q("#add-site").click()
            self.q('[data-site="lot"]').press("Enter")
            self.q("#add-site").click()
            self.q("#open-compare").click()
            expect(self.q("#common")).to_have_text("공통 시간대 · 20:14, 20:16")
            expect(self.q("#views strong").first).to_contain_text(status)
            expect(self.q("#views .photo i").first).to_be_hidden()
            self.q("#comparison header button").click()
            self.q("#availability button").click()
            expect(self.q("#minute")).to_have_value("16")

    def test_center_tolerance_axes(self):
        self.settings()
        self.q("[name=offsetXDeg]").fill("0.7")
        self.q("[name=offsetYDeg]").fill("-1")
        self.page.reload()
        axes = self.q("[data-axes]")
        x = self.q("[name=toleranceDeg]")
        y = self.q("[name=toleranceYDeg]")
        axes.select_option("split")
        expect(x).to_have_value("0.2")
        expect(y).to_have_value("0.2")
        y.fill("0.02")
        self.page.reload()
        expect(y).to_have_value("0.02")
        expect(self.q("[name=offsetXDeg]")).to_have_value("0.7")
        expect(self.q("[name=offsetYDeg]")).to_have_value("-1")
        # 선 두께를 제외하고 SVG 경로가 실제 사진에서 차지하는 범위를 잰다.
        def projected_bounds():
            return self.q("#tolerance path").evaluate("""path => {
                const box = path.getBBox(), scale = path.getScreenCTM();
                return {width: box.width * scale.a, height: box.height * scale.d};
            }""")

        bounds = projected_bounds()
        self.assertGreater(bounds["width"], 9 * bounds["height"])
        x.fill("0")
        line = projected_bounds()
        self.assertEqual(line["width"], 0)
        self.assertGreater(line["height"], 0)
        y.fill("0")
        # Firefox의 getBBox는 같은 좌표의 점에도 폭을 붙이므로 경로 길이와 위치를 확인한다.
        length, px, py = self.q("#tolerance path").evaluate("""path => {
            const point = path.getPointAtLength(0);
            return [path.getTotalLength(), point.x, point.y];
        }""")
        self.assertEqual(length, 0)
        self.assertAlmostEqual(px, 50 + 100 * 200 * math.tan(math.radians(0.7)) / 36, places=4)
        self.assertAlmostEqual(py, 50 - 100 * 200 * math.tan(math.radians(-1)) / 24, places=4)
        axes.select_option("both")
        x.fill("0.3")
        self.page.reload()
        axes.select_option("split")
        expect(y).to_have_value("0.3")

    def test_custom_j2000_restore_and_search(self):
        self.settings()
        self.q("#overlap").click()

        def field(name):
            return self.q(f'[name="{name}"]')

        field("target").select_option("custom")
        field("targetName").fill("안드로메다")
        field("ra").fill("00:42:44.330")
        field("dec").fill("+41:16:07.50")
        self.q("#library summary").click()
        self.q("#planName").fill("은하")
        self.q("#saveNew").click()
        field("frameEpoch").select_option("other")
        expect(self.q("#targetProblem")).to_contain_text("J2000")
        field("frameEpoch").select_option("J2000")
        field("targetName").fill("남쪽 별")
        field("raUnit").select_option("degrees")
        field("ra").fill("150")
        field("dec").fill("−00:30")
        field("majorArcmin").fill("10")
        expect(self.q("#targetProblem")).to_contain_text("위치각")
        field("minorArcmin").fill("5")
        field("paDeg").fill("0")
        field("mode").select_option("outline")
        self.q("#planName").fill("별")
        self.q("#saveNew").click()
        expect(self.q("#savedPlans option")).to_have_count(2)
        for index, name, dec, mode in [(0, "안드로메다", "+41:16:07.50", "center"),
                                       (1, "남쪽 별", "−00:30", "outline"),
                                       (0, "안드로메다", "+41:16:07.50", "center")]:
            if not self.q("#savedPlans").is_visible():
                self.q("#library summary").click()
            self.q("#savedPlans").select_option(index=index)
            self.page.once("dialog", lambda dialog: dialog.accept())
            self.q("#openPlan").click()
            expect(field("dec")).to_have_value(dec)
            expect(field("raUnit")).to_have_value("degrees" if index else "hours")
            expect(field("ra")).to_have_value("150" if index else "00:42:44.330")
            expect(field("mode")).to_have_value(mode)
            if mode == "outline":
                expect(field("paDeg")).to_have_value("0")
                field("mode").select_option("center")
            else:
                expect(field("majorArcmin")).to_have_value("")
            self.q("#calculate").click()
            expect(self.q("#summary")).to_contain_text(name)
            self.q("#edit").click()

    def test_camera_roll(self):
        self.settings()
        self.q("[name=offsetYDeg]").fill("0")
        self.q("[name=offsetXDeg]").fill("4")
        marker = self.q("#marker")
        expect(marker).to_be_visible()
        for roll in ("90", "-90"):
            self.q(f'[data-roll="{roll}"]').click()
            expect(marker).to_be_hidden()
        self.q("[name=rollDeg]").fill("30")
        self.page.reload()
        expect(self.q("[name=rollDeg]")).to_have_value("30")
        expect(self.q("[name=sensorWidthMm]")).to_have_value("36")
        expect(self.q("[name=sensorHeightMm]")).to_have_value("24")
        point = marker.bounding_box()
        self.page.mouse.click(point["x"] + point["width"]/2, point["y"] + point["height"]/2)
        self.q('[data-roll="0"]').click()
        self.assertAlmostEqual(float(self.q("[name=offsetXDeg]").input_value()), 4, delta=0.03)
        self.assertAlmostEqual(float(self.q("[name=offsetYDeg]").input_value()), 0, delta=0.03)

    def test_frame_placement_keeps_gap_and_restores(self):
        self.settings()
        self.q("[name=offsetYDeg]").fill("4")
        expect(self.q("#marker")).to_be_hidden()
        self.q("#placeFront").click()
        frame = self.q("#frame")
        size = frame.bounding_box()
        frame.click(position={"x": size["width"] / 3, "y": size["height"] * 2 / 3})
        expect(self.q("#marker")).to_be_visible()
        self.assertAlmostEqual(float(self.q("[name=frameX]").input_value()), 100 / 3, delta=0.5)
        self.q("[name=frameY]").fill("66.6667")
        self.page.reload()
        expect(self.q("[name=frameY]")).to_have_value("66.6667")
        expect(self.q("#marker")).to_be_visible()
        self.q("#resetFront").click()
        expect(self.q("#marker")).to_be_hidden()
        expect(self.q("[name=offsetXDeg]")).to_have_value("0")
        expect(self.q("[name=offsetYDeg]")).to_have_value("4")

    def test_plan_error_recovery_keeps_composition(self):
        self.settings()
        self.q("[name=target]").select_option("M31")
        self.q("[name=mode]").select_option("outline")
        self.q("[name=offsetXDeg]").fill("-1.5")
        frame = self.q("#frame")
        lens = self.q("[name=focalLengthMm]")
        lens.fill("0")
        expect(frame).to_be_hidden()
        expect(lens).to_have_attribute("aria-invalid", "true")
        error = self.q("#" + lens.get_attribute("aria-describedby"))
        expect(error).to_contain_text("0.001 mm")
        lens.fill("200")
        expect(error).to_have_count(0)
        self.assertIsNone(lens.get_attribute("aria-invalid"))
        expect(frame).to_be_visible()
        expect(self.q("#angles")).to_contain_text("10.29°")
        expect(self.q("[name=mode]")).to_have_value("outline")
        expect(self.q("[name=offsetXDeg]")).to_have_value("-1.5")
        refs = frame.get_attribute("aria-describedby").split()
        description = " ".join(self.q("#" + ref).inner_text() for ref in refs)
        self.assertIn("M31", description)
        self.assertIn("-1.5°", description)

    def test_equipment_crop_calibration_and_snapshot(self):
        self.settings()
        self.q("#equipment > summary").click()
        self.q("#recordArea").select_option("crop")
        self.q("#cropWidth").fill("24")
        self.q("#cropHeight").fill("16")
        lens = self.q("[name=focalLengthMm]")
        lens.fill("100")
        self.q("#equivalent").fill("300")
        self.q("#convertLens").click()
        expect(lens).to_have_value("200")
        expect(self.q("#angles")).to_contain_text("6.87°")
        self.q("#equipment details summary").click()
        self.q("#referenceDistance").fill("1000")
        self.q("#referenceWidth").fill("100")
        expect(self.q("#measuredAngle")).to_contain_text("5.72°")
        self.q("#equipmentName").fill("망원")
        self.q("#saveEquipment").click()
        saved = "JSON.parse(localStorage.shootingPlan)"
        self.assertEqual(self.page.evaluate(saved + ".focalLengthMm"), 200)
        self.q("#applyMeasured").click()
        self.q("#equipmentName").fill("실측 망원")
        self.q("#updateEquipment").click()
        lens.fill("85")
        self.page.reload()
        self.q("#equipment > summary").click()
        expect(self.q("#equipmentList")).to_contain_text("실측 망원")
        self.q("#useEquipment").click()
        expect(lens).to_have_value("200")
        expect(self.q("#angles")).to_contain_text("5.72°")
        snapshot = self.page.evaluate(saved)
        self.assertEqual(snapshot["sensorWidthMm"], 24)
        self.assertEqual(snapshot["focalLengthMm"], 240)
        self.q("#deleteEquipment").click()
        expect(self.q("#equipmentList")).to_be_disabled()
        self.page.reload()
        expect(self.q("#angles")).to_contain_text("5.72°")
        self.assertEqual(self.page.evaluate(saved), snapshot)
        self.q("#equipment > summary").click()
        self.q("#cropWidth").fill("37")
        expect(self.q("#frame")).to_be_hidden()
        self.assertEqual(self.page.evaluate(saved), snapshot)

    def test_lens_storage_and_invalid_plan(self):
        self.settings()
        lens = self.q('[name="focalLengthMm"]')
        lens.fill("18")
        expect(self.q("#angles")).to_contain_text("90.00°")
        lens.fill("36")
        self.page.reload()
        expect(self.q("#angles")).to_contain_text("53.13°")
        lens.fill("0")
        expect(self.q("#frame")).to_be_hidden()
        expect(self.q("#result")).to_contain_text("초점거리")
        self.page.evaluate("localStorage.setItem('shootingPlan', '{bad')")
        self.page.reload()
        expect(lens).to_have_value("200")
        self.q('[name="cameraM"]').fill("4000")
        self.q("#calculate").click()
        expect(self.q("#problem")).to_contain_text("카메라보다")
        expect(self.q("#forecast")).to_be_hidden()

    def test_stale_tolerance_edit_keeps_other_axis(self):
        self.settings()
        self.q("[data-axes]").select_option("split")
        other = self.context.new_page()
        other.goto(self.page.url)
        self.q("[name=toleranceYDeg]").fill("0.02")
        other.wait_for_function("JSON.parse(localStorage.shootingPlan).toleranceYDeg === 0.02")
        other.locator("[name=toleranceDeg]").fill("0.4")
        with other.expect_navigation():
            other.locator("#applyChanges").click()
        expect(other.locator("#angles")).to_contain_text("10.29°", timeout=READY_MS)
        expect(other.locator("#conflict")).to_be_hidden()
        expect(other.locator("[name=toleranceDeg]")).to_have_value("0.4")
        expect(other.locator("[name=toleranceYDeg]")).to_have_value("0.02")

    def test_stale_coordinate_edit_keeps_one_target(self):
        self.settings()
        self.q('[name="target"]').select_option("custom")
        self.q('[name="targetName"]').fill("첫 별")
        self.q('[name="ra"]').fill("10")
        self.q('[name="dec"]').fill("−00:30")
        other = self.context.new_page()
        other.goto(self.page.url)
        expect(other.locator('[name="dec"]')).to_have_value("−00:30")
        self.q('[name="focalLengthMm"]').fill("300")
        self.q('[name="targetName"]').fill("둘째 별")
        self.q('[name="raUnit"]').select_option("degrees")
        self.q('[name="ra"]').fill("150")
        other.wait_for_function("JSON.parse(localStorage.shootingPlan).ra === '150'")
        other.locator('[name="dec"]').fill("+12")
        other.locator("#applyChanges").click()
        expect(other.locator("#conflict")).to_be_hidden()
        self.page.reload()
        expect(self.q('[name="targetName"]')).to_have_value("첫 별")
        expect(self.q('[name="raUnit"]')).to_have_value("hours")
        expect(self.q('[name="ra"]')).to_have_value("10")
        expect(self.q('[name="dec"]')).to_have_value("+12")
        expect(self.q('[name="focalLengthMm"]')).to_have_value("300")

    def test_named_plans_preserve_alternatives_and_delft(self):
        self.settings()
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q("#pointList input").last.check()
        self.q("[name=startTime]").fill("14:37")
        def current():
            return self.page.evaluate("JSON.parse(localStorage.shootingPlan)")

        original = current()
        original["options"]["points"][0]["shape"] = {
            "type": "line", "rule": "position", "percent": 30,
            "vertices": [[35.36, 138.73, 3776], [35.361, 138.731, 3770]],
        }
        self.page.evaluate("p => localStorage.setItem('shootingPlan', JSON.stringify(p))", original)
        self.page.reload()
        expect(self.q("#pointList button").first).to_contain_text("선 · 출처 미확인")
        self.q("#library summary").click()
        name = self.q("#planName")
        plans = self.q("#savedPlans")
        name.fill("후지산")
        self.q("#saveNew").click()
        self.q("#copyPlan").click()
        name.fill("후지산 망원")
        self.q("#renamePlan").click()
        self.q("[name=focalLengthMm]").fill("400")
        self.page.once("dialog", lambda d: d.accept())
        self.q("#replacePlan").click()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        roof = current()
        name.fill("델프트")
        self.q("#saveNew").click()
        plans.select_option(index=0)
        name.fill("후지산 원본")
        self.q("#renamePlan").click()
        self.assertEqual(current(), roof)
        expect(self.q("#precision")).to_contain_text("LoD2.2")

        self.page.reload()
        # 복원한 지붕 지도가 나타나면 보관함 위치가 확정된다.
        expect(self.q("#precision")).to_contain_text("LoD2.2")
        for index, expected in enumerate([original, dict(original, focalLengthMm=400), roof]):
            if not plans.is_visible():
                self.q("#library summary").click()
            expect(plans).to_be_visible()
            plans.select_option(index=index)
            self.page.once("dialog", lambda d: d.accept())
            with self.page.expect_navigation():
                self.q("#openPlan").click()
            self.assertEqual(current(), expected)

    def test_same_name_cancel_and_storage_failure(self):
        self.settings()
        self.q("#library summary").click()
        self.q("#planName").fill("산")
        lens = self.q("[name=focalLengthMm]")
        for value in ("200", "300"):
            lens.fill(value)
            self.q("#saveNew").click()
        expect(self.q("#savedPlans option")).to_have_count(2)
        self.q("#savedPlans").select_option(index=0)
        lens.fill("")
        self.page.once("dialog", lambda d: d.dismiss())
        self.q("#openPlan").click()
        expect(lens).to_have_value("")
        lens.fill("500")
        self.page.evaluate("() => { Storage.prototype.setItem = () => { throw new DOMException('quota') } }")
        self.q("#saveNew").click()
        expect(self.q("#libraryStatus")).to_contain_text("저장하지 못했습니다")
        self.page.reload()
        self.q("#library summary").click()
        expect(self.q("#savedPlans option")).to_have_count(2)
        self.q("#savedPlans").select_option(index=0)
        self.page.once("dialog", lambda d: d.accept())
        self.q("#openPlan").click()
        expect(lens).to_have_value("200")

    def test_summit_without_zip_cancel_confirm_and_undo(self):
        self.settings()
        before = self.page.evaluate("localStorage.shootingPlan")
        self.q("#openSummit").click()
        self.q("#summitPeak").click()
        expect(self.q("#summitHeight")).to_have_value("reference")
        expect(self.q("#summitHeight option[value=dem]")).to_have_js_property("disabled", True)
        self.q("#summitHeight").select_option("manual")
        self.q("#summitManual").fill("")
        expect(self.q("#summitApply")).to_be_disabled()
        self.q("#summitManual").fill("3775.5")
        expect(self.q("#summitApply")).to_be_enabled()
        self.q("#summitCancel").click()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), before)
        self.q("#openSummit").click()
        self.q("#summitPeak").click()
        self.q("#summitApply").click()
        expect(self.q("[name=latitude]")).to_have_value("35.360738")
        expect(self.q("[name=longitude]")).to_have_value("138.727373")
        expect(self.q("[name=elevationM]")).to_have_value("3776")
        self.q("#undoPoint").click()
        expect(self.q("[name=latitude]")).to_have_value("35.36")
        expect(self.q("[name=longitude]")).to_have_value("138.73")

    @unittest.skipUnless(os.environ.get("FUJI_PACK_ZIP"), "후지산 v1.0.0 ZIP 경로가 필요합니다")
    def test_fuji_pack_summit_reference(self):
        self.settings()
        self.q("#openSummit").click()
        self.q("#packFile").set_input_files(os.environ["FUJI_PACK_ZIP"])
        canvas = self.q("#summitMap")
        expect(canvas).to_have_attribute("data-ready", "true", timeout=READY_MS)
        self.q("#summitPeak").click()
        expect(self.q("#summitHeight")).to_have_value("reference")
        expect(self.q("#summitPeakInfo")).to_contain_text("격자 3767.8 m (차이 8.2 m)")
        self.q("#summitHeight").select_option("dem")
        self.q("#summitApply").click()
        expect(self.q("[name=elevationM]")).to_have_value("3767.8")
        self.q("#openSummit").click()
        expect(canvas).to_have_attribute("data-ready", "true", timeout=READY_MS)
        self.q("#summitPeak").click()
        self.q("#summitApply").click()
        self.q("#calculate").click()
        self.q("#terrain").click()
        self.q("#fujiData summary").click()
        expect(self.q("#packZones button")).to_have_count(4)
        self.q("#packZones button").nth(2).click()
        self.q("#runSurvey").click()
        expect(self.q("#geo .sample")).to_have_count(77, timeout=READY_MS)
        self.q("#geo .sample").nth(16).press("Enter")
        self.q("#clock").fill("40")
        expect(self.q("#summary")).to_contain_text("35.360738°, 138.727373° / 3776 m")
        self.q("#edit").click()
        expect(self.q("[name=elevationM]")).to_have_value("3776")
        self.open_map("fuji.html", timeout=45000)
        expect(self.q("#sampling")).to_contain_text("Z15")
        self.q("#fujiData summary").click()
        self.q("#packZones button").nth(0).click()
        self.map_ready(timeout=45000)
        self.q("#minute").fill("41")
        self.q("#grid button").nth(7).click()
        expect(self.q("#summary")).to_contain_text("35.360738°, 138.727373° / 3776 m")
        self.settings()
        expect(self.q("[name=elevationM]")).to_have_value("3776")
        self.q("#openSummit").click()
        expect(canvas).to_have_attribute("data-ready", "true", timeout=READY_MS)
        self.q("#summitZoom").select_option("2")
        canvas.click()
        previous = self.q("#summitReadout").inner_text()
        canvas.press("ArrowRight")
        expect(self.q("#summitReadout")).not_to_have_text(previous)
        expect(self.q("#summitHeight")).to_have_value("dem")
        self.q("#summitApply").click()
        chosen = self.page.evaluate("JSON.parse(localStorage.shootingPlan).options.points[0]")
        self.assertNotEqual(chosen["longitude"], 138.727373)
        self.assertTrue(3000 < chosen["elevationM"] < 3776)
        self.page.reload()
        expect(self.q("#angles")).to_contain_text("10.29°", timeout=READY_MS)
        saved = self.page.evaluate("JSON.parse(localStorage.shootingPlan).options.points[0]")
        self.assertEqual(chosen, saved)

    def test_place_keyboard_without_tiles(self):
        self.settings()
        self.page.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.q("#findPlace").click()
        expect(self.q("#placeTiles")).to_contain_text("배경 지도")
        self.q("#placeMap").press("Enter")
        expect(self.q("#placePicked")).to_contain_text("35.360000, 138.730000 · 해발 미확인")
        self.q("#placeHeight").fill("3776")
        self.q("#placeMap").press("Space")
        expect(self.q("#placeHeight")).to_have_value("")
        self.page.keyboard.press("Escape")
        expect(self.q("#findPlace")).to_be_focused()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)

    def test_place_preview_cancel_and_adjust(self):
        self.settings()
        features = [{"properties": {"name": "백산", "city": city, "osm_value": "peak"},
                     "geometry": {"coordinates": [lon, 37]}}
                    for city, lon in [("가시", 127), ("나시", 128)]]
        self.page.route("https://photon.komoot.io/**",
                        lambda route: route.fulfill(json={"features": features}))
        self.page.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
        before = self.page.evaluate("JSON.stringify(localStorage)")
        self.q("#findPlace").click()
        self.q("#placeQuery").fill("백산")
        self.q("#placeQuery").press("Enter")
        second = self.q("#placeResults button").nth(1)
        expect(second).to_contain_text("나시")
        expect(second).to_contain_text("산 정상")
        second.click()
        expect(self.q("#placeReference")).to_contain_text("128.000000")
        expect(self.q("#applyPlace")).to_be_disabled()
        self.q("#placeMap").click(position={"x": 105, "y": 110})
        expect(self.q("#placePicked")).to_contain_text("미확인")
        self.q("#cancelPlace").click()
        self.assertEqual(self.page.evaluate("JSON.stringify(localStorage)"), before)

    def test_offline_coordinates_and_manual_point(self):
        self.settings()
        self.page.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
        self.page.route("https://photon.komoot.io/**", lambda route: route.abort())
        self.q("#findPlace").click()
        query = self.q("#placeQuery")
        for text in ["백산", "99, 200", "52, 4", "35.360738, 138.727373"]:
            query.fill(text)
            query.press("Enter")
            if text == "백산":
                expect(self.q("#placeStatus")).to_contain_text("실패")
                self.q("#placeMap").click(position={"x": 115, "y": 110})
                expect(self.q("#placePicked")).to_contain_text("미확인")
            elif text == "99, 200":
                expect(self.q("#placeStatus")).to_contain_text("범위")
                expect(self.q("#applyPlace")).to_be_disabled()
            elif text == "52, 4":
                choices = self.q("#placeResults button")
                expect(choices).to_have_count(2)
                choices.last.click()
                expect(self.q("#placePicked")).to_contain_text("4.000000, 52.000000")
        expect(self.q("#placePicked")).to_contain_text("35.360738, 138.727373")
        latitude = self.q('[name="latitude"]')
        expect(latitude).to_have_value("35.36")
        self.q("#applyPlace").click()
        expect(latitude).to_have_value("35.36")
        self.q("#placeHeight").fill("3776")
        self.q("#applyPlace").click()
        expect(latitude).to_have_value("35.360738")
        self.page.reload()
        expect(self.q('[name="longitude"]')).to_have_value("138.727373")

    def test_stale_sensor_edit_keeps_calibration_and_lens_together(self):
        self.settings()
        other = self.context.new_page()
        other.goto(self.page.url)
        expect(other.locator("#angles")).to_contain_text("10.29°", timeout=READY_MS)
        self.q("#equipment > summary").click()
        self.q("#recordArea").select_option("crop")
        self.q("#cropWidth").fill("24")
        self.q("#cropHeight").fill("16")
        self.q("#equipment details summary").click()
        self.q("#referenceDistance").fill("1000")
        self.q("#referenceWidth").fill("100")
        self.q("#applyMeasured").click()
        expect(self.q("#angles")).to_contain_text("5.72°")
        other.locator("[name=sensorHeightMm]").fill("20")
        expect(other.locator("#latestValues")).to_contain_text("240")
        expect(other.locator("#draftValues")).to_contain_text("200")
        other.locator("#applyChanges").click()
        expect(other.locator("#conflict")).to_be_hidden()
        expect(other.locator("#angles")).to_contain_text("10.29°")
        saved = other.evaluate("JSON.parse(localStorage.shootingPlan)")
        self.assertEqual((saved["sensorWidthMm"], saved["sensorHeightMm"], saved["focalLengthMm"]),
                         (36, 20, 200))
        self.assertNotIn("camera", saved)

    def test_stale_lens_edit_keeps_latest_foreground(self):
        self.settings()
        other = self.context.new_page()
        other.goto(self.page.url)
        self.q('[name="latitude"]').fill("35.360738")
        self.q('[name="longitude"]').fill("138.727373")
        expect(self.q("#conflict")).to_be_hidden()
        lens = other.locator('[name="focalLengthMm"]')
        other.wait_for_function("JSON.parse(localStorage.shootingPlan).longitude === 138.727373")
        lens.fill("300")
        saved = "JSON.parse(localStorage.shootingPlan)"
        self.assertEqual(self.page.evaluate(saved + ".latitude"), 35.360738)
        conflict = other.locator("#conflict")
        for value in ("35.360738", "138.727373", "300"):
            expect(conflict).to_contain_text(value)
        expect(lens).to_have_value("300")
        other.locator("#loadLatest").click()
        expect(lens).to_have_value("200")
        expect(other.locator('[name="latitude"]')).to_have_value("35.360738")

        self.q('[name="elevationM"]').fill("3775")
        other.wait_for_function(saved + ".elevationM === 3775")
        lens.fill("")
        self.assertEqual(self.page.evaluate(saved + ".elevationM"), 3775)
        lens.fill("300")
        self.q('[name="elevationM"]').fill("3774")
        other.wait_for_function(saved + ".elevationM === 3774")
        other.locator("#applyChanges").click()
        expect(conflict).to_contain_text("3774")
        self.assertEqual(self.page.evaluate(saved + ".focalLengthMm"), 200)
        other.locator("#applyChanges").click()
        expect(conflict).to_be_hidden()
        for tab in (self.page, other):
            tab.reload()
            for name, value in (("latitude", "35.360738"), ("longitude", "138.727373"),
                                ("elevationM", "3774"), ("focalLengthMm", "300")):
                expect(tab.locator(f'[name="{name}"]')).to_have_value(value)
            expect(tab.locator("#conflict")).to_be_hidden()

    def test_custom_target_file_round_trip(self):
        self.settings()
        self.q("[name=target]").select_option("custom")
        self.q("[name=raUnit]").select_option("degrees")
        for key, value in (("targetName", "남쪽 별"), ("ra", "150"), ("dec", "−00:30"),
                           ("majorArcmin", "10"), ("minorArcmin", "5"), ("paDeg", "0")):
            self.q(f"[name={key}]").fill(value)
        self.q("[name=mode]").select_option("outline")
        self.q("#planFiles summary").click()
        with self.page.expect_download(timeout=5000) as download:
            self.q("#exportPlan").click()
        self.q("[name=target]").select_option("moon")
        self.page.reload()
        expect(self.q("#angles")).to_contain_text("10.29°", timeout=READY_MS)
        self.q("#planFiles summary").click()
        self.q("#planFile").set_input_files(download.value.path())
        expect(self.q("#fileChanges")).to_contain_text("−00:30")
        self.q("#applyPlan").click()
        expect(self.q("[name=targetName]")).to_have_value("남쪽 별")
        expect(self.q("[name=raUnit]")).to_have_value("degrees")
        expect(self.q("[name=ra]")).to_have_value("150")
        expect(self.q("[name=dec]")).to_have_value("−00:30")
        expect(self.q("[name=mode]")).to_have_value("outline")
        expect(self.q("[name=paDeg]")).to_have_value("0")

    def test_plan_file_preview_copy_and_cancel(self):
        self.settings()
        self.q("[data-axes]").select_option("split")
        self.q("[name=toleranceDeg]").fill("0")
        self.q("[name=toleranceYDeg]").fill("0.02")
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q("#addPoint").click()
        self.q("#pointList input").nth(2).check()
        self.q("#pointName").fill("동쪽")
        self.q("[name=latitude]").fill("35.38")
        self.q("[name=elevationM]").fill("3501")
        self.q("[name=focalLengthMm]").fill("85")
        self.q("[name=frameX]").fill("25")
        self.q("[name=frameY]").fill("75")
        self.q("[name=rollDeg]").fill("-30")
        self.q("[name=startTime]").fill("20:15")
        self.q("[name=timeZone]").fill("Asia/Seoul")
        self.page.evaluate("""() => {
          const plan = JSON.parse(localStorage.shootingPlan);
          plan.options.points[2].direction = {az:358, width:5};
          localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.page.reload()
        expect(self.q("#selection")).to_contain_text("③ 동쪽", timeout=READY_MS)
        saved = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
        self.q("#planFiles summary").click()
        with self.page.expect_download() as download:
            self.q("#exportPlan").click()
        path = download.value.path()
        data = json.loads(path.read_bytes())
        self.assertEqual(data["version"], 1)
        self.assertEqual(data["units"]["lens"], "mm")
        self.assertEqual(data["plan"]["rollDeg"], -30)

        device = self.browser.new_context()
        self.addCleanup(device.close)
        device.route("**/*", self.intercept)
        page = device.new_page()
        page.goto(self.root + "plan.html")
        q = page.locator
        expect(q("#options")).to_be_visible(timeout=READY_MS)
        q("#removePoint").click()
        original = page.evaluate("localStorage.shootingPlan")
        q("#planFiles summary").click()
        q("#planFile").set_input_files(path)
        expect(q("#fileChanges")).to_contain_text("③ 동쪽")
        expect(q("#fileChanges")).to_contain_text("358° ±5°")
        expect(q("#fileChanges")).to_contain_text("200 → 85")
        expect(q("#fileChanges")).to_contain_text("전경 가로(%): 50 → 25")
        expect(q("#fileChanges")).to_contain_text("전경 세로(%): 50 → 75")
        expect(q("#fileNotice")).to_contain_text("메모")
        self.assertEqual(page.evaluate("localStorage.shootingPlan"), original)
        q("#applyPlan").click()
        expect(q("#selection")).to_contain_text("① 전경 · ③ 동쪽")
        self.assertEqual(page.evaluate("JSON.parse(localStorage.shootingPlan)"), saved)
        q("#planFiles summary").click()
        q("#planFile").set_input_files(path)
        expect(q("#fileStatus")).to_contain_text("식별자")
        expect(q("#fileStatus")).to_contain_text("사본 1")
        q("#cancelPlan").click()
        self.assertEqual(page.evaluate("JSON.parse(localStorage.shootingPlan)"), saved)
        expect(q("#savedPlans option")).to_have_count(2)
        del data["plan"]["rollDeg"]
        del data["plan"]["frameX"]
        del data["plan"]["frameY"]
        q("#planFile").set_input_files({"name": "legacy.json", "mimeType": "application/json",
                                        "buffer": json.dumps(data).encode()})
        expect(q("#fileChanges")).to_contain_text("-30 → 0")
        q("#applyPlan").click()
        expect(q("#savedPlans option")).to_have_count(3)
        expect(q("[name=rollDeg]")).to_have_value("0")
        expect(q("[name=frameX]")).to_have_value("50")
        expect(q("[name=frameY]")).to_have_value("50")
        q("#library summary").click()
        q("#savedPlans").select_option(index=0)
        page.once("dialog", lambda dialog: dialog.accept())
        q("#openPlan").click()
        expect(q("#pointList input")).to_have_count(0)
        self.assertEqual(page.evaluate("localStorage.shootingPlan"), original)

    def test_plan_file_private_fields_and_invalid_references(self):
        self.settings()
        self.page.evaluate("""() => {
          const plan = JSON.parse(localStorage.shootingPlan);
          const p = plan.options.points[0];
          p.deviceId = p.token = 'private';
          p.shape = {type:'line', source:'manual', rule:'fixed', index:1, tie:'left',
            percent:50, errorM:0, vertices:[[35,138,10],[35,139,12]], vertexData:[
              {id:1,source:'manual',originalM:10},
              {id:2,source:'manual',originalM:11,correction:{kind:'absolute',memo:'private',elevationM:12}}
            ]};
          localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.page.reload()
        expect(self.q("#shapeStatus")).to_contain_text("2번 꼭짓점", timeout=READY_MS)
        original = self.page.evaluate("localStorage.shootingPlan")
        self.q("#planFiles summary").click()
        with self.page.expect_download() as download:
            self.q("#exportPlan").click()
        raw = download.value.path().read_bytes()
        self.assertNotIn(b"private", raw)
        data = json.loads(raw)
        point = data["plan"]["options"]["points"][0]
        self.assertEqual(point["shape"]["vertices"][1][2], 12)

        def reject(content, reason):
            self.q("#planFile").set_input_files(
                {"name": "plan.json", "mimeType": "application/json", "buffer": content})
            expect(self.q("#fileStatus")).to_contain_text(reason)
            expect(self.q("#filePreview")).to_be_hidden()
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), original)

        reject(b"{", "손상")
        reject(json.dumps(dict(data, version=999)).encode(), "버전")
        for axis, invalid in (("toleranceXDeg", -1), ("toleranceYDeg", 91)):
            reject(json.dumps(dict(data, plan=dict(data["plan"], **{axis: invalid}))).encode(), "허용 오차")
        reject(json.dumps(dict(data, plan=dict(data["plan"], frameX=101))).encode(), "전경 가로")
        point["shape"]["index"] = 3
        reject(json.dumps(data).encode(), "꼭짓점")
        point["shape"]["index"] = 1
        point["latitude"] = 91
        reject(json.dumps(data).encode(), "좌표")

    def test_single_point_lens_edit_keeps_last_valid_plan(self):
        self.settings()
        latitude = self.q("[name=latitude]")
        longitude = self.q("[name=longitude]")
        lens = self.q("[name=focalLengthMm]")
        latitude.fill("35.360738")
        longitude.fill("138.727373")
        saved = self.page.evaluate("localStorage.shootingPlan")

        for value in ("", "0"):
            lens.fill(value)
            expect(self.q("#result")).to_contain_text("초점거리")
            expect(self.q("#frame")).to_be_hidden()
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)
            self.q("#calculate").click()
            expect(lens).to_be_focused()
            expect(self.q("#forecast")).to_be_hidden()
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)
            self.page.reload()
            expect(latitude).to_have_value("35.360738")
            expect(longitude).to_have_value("138.727373")
            expect(lens).to_have_value("200")

        lens.fill("")
        lens.fill("300")
        self.page.reload()
        expect(latitude).to_have_value("35.360738")
        expect(longitude).to_have_value("138.727373")
        expect(lens).to_have_value("300")
        expect(self.q("#frame")).to_be_visible()

    def test_foreground_choices_survive_reorder_and_calculate_separately(self):
        self.settings()
        self.q("#overlap").click()
        self.q("#searchMode").select_option("each")
        checks = self.q("#pointList input")
        checks.first.uncheck()
        for number in (2, 3, 4):
            self.q("#addPoint").click()
            self.q("#pointName").fill(f"사면 {number}")
            self.q('[name="latitude"]').fill(str(35.36 + number / 1000))
            self.q('[name="elevationM"]').fill(str(3776 + number))
            if number != 3:
                checks.last.check()
        expect(self.q("#addPoint")).to_be_disabled()
        self.q("#pointList button").first.click()
        options = "JSON.parse(localStorage.shootingPlan).options"
        before = self.page.evaluate(options)
        self.q("#removePoint").click()
        self.q("#undoPoint").click()
        self.assertEqual(self.page.evaluate(options), before)
        self.q("#removePoint").click()
        self.q("#pointList button").last.click()
        self.q("#earlier").click()
        self.q("#earlier").click()
        self.page.reload()
        restored = self.page.evaluate(options)
        self.assertEqual(restored["points"], [before["points"][i] for i in (3, 1, 2)])
        self.assertEqual(restored["mode"], "each")
        self.assertEqual([p["active"] for p in restored["points"]], [True, True, False])
        self.assertTrue(all(p["manual"] and p["source"] == "직접 입력" for p in restored["points"]))
        self.q("#calculate").click()
        choices = self.q("#forecasts button")
        expect(choices).to_have_text(["④ 사면 4", "② 사면 2"])
        fourth = self.q("#candidate").inner_text()
        self.q("#fixCandidate").click()
        pin = fourth.split("예상 촬영지")[1].split("·")[0].strip()
        choices.last.click()
        expect(self.q("#unfix")).to_be_visible()
        expect(self.q("#pinText")).to_contain_text(pin)
        second = self.q("#candidate").inner_text()
        self.assertNotEqual(fourth, second)
        self.q("#edit").click()
        self.q("#searchMode").select_option("single")
        self.page.reload()
        self.q("#calculate").click()
        expect(self.q("#forecast")).to_be_hidden()
        expect(self.q("#problem")).to_contain_text("체크")
        checks.nth(1).check()
        self.page.reload()
        self.q("#calculate").click()
        expect(choices).to_have_text(["② 사면 2"])
        expect(self.q("#candidate")).to_have_text(second)

    def test_direction_excludes_only_the_restricted_layer(self):
        self.settings()
        self.q("#overlap").click()
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q("#pointList input").last.check()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            plan.options.points[1].direction = {az: 100, width: 5};
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.page.reload()
        self.q("#calculate").click()
        expect(self.q("#geo .forecast-area")).to_have_count(1)
        self.q("#fixCandidate").click()
        hits = self.q("#verdicts li")
        expect(hits.first).to_contain_text("기하 추정 일치")
        expect(hits.last).to_contain_text("방향 불일치 · 실제 방위 280.26")

    def inspect_default_area(self):
        self.q("#terrain").click()
        self.q("#survey [name=lat]").fill("35.345")
        self.q("#survey [name=lon]").fill("138.85")
        self.q("#runSurvey").click()

    def test_forecast_layers_share_minute_and_pin(self):
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#overlap").click()
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q('[name="longitude"]').fill("138.7302")
        self.q("#pointList input").last.check()
        self.q("#calculate").click()
        areas = self.q("#geo .forecast-area")
        self.assertEqual(areas.count(), 2)
        paths = [area.get_attribute("d") for area in areas.all()]
        self.q("#fixCandidate").click()
        hits = self.q("#verdicts li")
        expect(hits).to_have_text([re.compile(f"{n}.*기하 추정 일치.*미검사") for n in "①②"])
        self.q("#forward").click()
        expect(self.q("#when")).to_have_text("01:13")
        for area, old in zip(areas.all(), paths, strict=True):
            expect(area).not_to_have_attribute("d", old)
        expect(hits.first).to_contain_text("기하 추정 일치")
        expect(hits.last).to_contain_text("기하 추정 밖")
        self.q("#layers button").nth(1).click()
        expect(areas).to_have_count(1)
        expect(hits).to_have_count(1)
        expect(hits).to_contain_text("②")
        expect(self.q("#pinText")).to_contain_text("35.335462, 138.896235")
        expect(self.q("#when")).to_have_text("01:13")
        self.q("#layers button").first.click()
        expect(areas).to_have_count(2)
        self.inspect_default_area()
        samples = self.q("#geo .sample")
        expect(samples).to_have_count(77)
        samples.nth(17).click()
        expect(hits.first).not_to_contain_text("미검사")
        expect(hits.last).to_contain_text("미검사")
        self.q("#forward").click()
        expect(samples.nth(17)).to_have_attribute("title", re.compile("01:14"))
        self.q("#layers button").nth(1).click()
        expect(samples).to_have_count(0)
        expect(hits).to_contain_text("미검사")

    def test_departure_follows_coordinates(self):
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#journey summary").click()
        self.q("#departure").fill("00:50")
        sites = self.q("#destinations section")
        fixed = sites.first
        travel = fixed.locator("input").first
        expect(fixed).to_contain_text("이동 시간 미확인")
        travel.fill("0")
        expect(fixed).to_contain_text("준비 완료 00:58")
        travel.fill("15")
        fixed.locator("input").last.fill("현장 답사")
        expect(fixed).to_contain_text("목표 01:12보다 1분 늦음")
        expect(fixed).to_contain_text("종료 01:13까지 0분 남음")
        self.q("#fixCandidate").click()
        expect(sites).to_have_count(1)
        self.q("#forward").click()
        expect(sites).to_have_count(2)
        expect(fixed).to_contain_text("이동 15분 (현장 답사)")
        expect(fixed).to_contain_text("출발 마감 00:50")
        expect(sites.last).to_contain_text("이동 시간 미확인")
        expect(sites.last.locator("input").last).to_have_value("")
        travel.fill("16")
        expect(fixed).to_contain_text("종료 01:13까지 1분 부족")
        closed = {"kind": "closed", "zone": "고정 위치", "source": "합성 통제",
                  "points": [[35.335, 138.896], [35.336, 138.896], [35.336, 138.897], [35.335, 138.897]],
                  "from": "2026-12-20T01:13+09:00", "until": "2026-12-20T01:14+09:00"}
        self.q("#accessFile").set_input_files({"name": "closed.json", "mimeType": "application/json",
                                               "buffer": json.dumps([closed]).encode()})
        expect(fixed).to_contain_text("추천 제외 · 출입 통제")
        expect(fixed).to_contain_text("1분 부족")
        expect(sites.last).to_contain_text("접근 미확인")
        travel.fill("0")
        expect(fixed).to_contain_text("추천 제외 · 출입 통제")
        expect(fixed).to_contain_text("15분 여유")
        self.q("#previous").click()
        expect(fixed).to_contain_text("접근 미확인")

    def test_compare_wait_and_distance_from_same_pin(self):
        self.settings()
        self.q("#overlap").click()
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q("[name=longitude]").fill("138.732")
        self.q("#pointList input").last.check()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        pin = "35.335462, 138.896235"
        rows = self.q("#compareRows > div")
        expect(rows.first).to_contain_text("01:11–01:13 · 최적 01:12")
        expect(rows.last).to_contain_text("01:12–01:12 · 최적 01:12")
        self.q("#previous").click()
        expect(rows.last).to_contain_text("1분 대기")
        self.q("#forward").click()
        self.q("#forward").click()
        self.q("#forecasts button").last.click()
        expect(rows.last).to_contain_text("종료됨")
        self.q("#holdTime").click()
        expect(self.q("#when")).to_have_text("01:13")
        expect(self.q("#pinText")).to_contain_text(pin)
        expect(rows.last).not_to_contain_text("이동 불필요")
        self.q("#previous").click()
        expect(rows.first).to_contain_text("이동 불필요")
        expect(rows.last).to_contain_text("이동 불필요")
        expect(rows.last).to_contain_text("동쪽 184 m")
        expect(self.q("#pinText")).to_contain_text(pin)
        self.q("#clock").fill("400")
        expect(rows.last).to_contain_text("대표 후보 없음")
        self.q("#holdSite").click()
        rows.first.locator("button").click()
        expect(self.q("#when")).to_have_text("01:12")
        expect(self.q("#pinText")).to_contain_text(pin)
        self.q("#unfix").click()
        expect(self.q("#compareRows")).to_be_hidden()

    def test_switch_foreground_clears_terrain_and_checks_region(self):
        flat = FLAT_DEM
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=flat, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q('[name="latitude"]').fill("36")
        self.q("#pointList input").last.check()
        self.q("#calculate").click()
        self.inspect_default_area()
        expect(self.q("#geo .sample")).to_have_count(77)
        self.q("#geo .sample").nth(17).click()
        self.q("#mapSettings > summary").click()
        self.q("#estimate").click()
        self.q("#forecasts button").first.click()
        expect(self.q("#unfix")).to_be_visible()
        expect(self.q("#geo .sample")).to_have_count(77)
        self.q("#forecasts button").last.click()
        expect(self.q("#unfix")).to_be_visible()
        expect(self.q("#pinText")).to_contain_text("현재 구도 밖")
        expect(self.q("#estimate")).to_have_attribute("aria-pressed", "true")
        expect(self.q("#sampleInfo")).to_be_empty()
        expect(self.q("#terrain")).to_be_visible()
        expect(self.q("#survey")).to_be_hidden()
        expect(self.q("#geo .sample")).to_have_count(0)
        self.q("#forecasts button").first.click()
        expect(self.q("#terrain")).to_be_visible()
        expect(self.q("#survey")).to_be_hidden()

    def test_invalid_foreground_does_not_confirm_or_erase_other_points(self):
        self.settings()
        self.q("#addPoint").click()
        self.q("#pointName").fill("북쪽 사면")
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.q("[name=latitude]").fill("")
        self.q("#confirmPoint").click()
        self.q("#pointList button").first.click()
        self.q("#pointList input").last.click()
        expect(self.q("#pointList input").last).not_to_be_checked()
        expect(self.q("[name=latitude]")).to_have_value("")
        expect(self.q("#pointList button").last).to_contain_text("미확정")
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)
        self.page.reload()
        expect(self.q("#pointList button")).to_have_count(2)
        expect(self.q("#pointName")).to_have_value("북쪽 사면")
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        expect(self.q("#pointList button").last).to_contain_text("3DBAG")
        self.q("[name=latitude]").fill("51.9976")
        expect(self.q("#pointList button").last).to_contain_text("직접 입력")
        self.q("#corners button").last.click()
        self.page.reload()
        expect(self.q("#pointList button")).to_have_count(2)
        self.q("#removePoint").click()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        expect(self.q("#roofs")).to_be_visible()
        self.q("#removePoint").click()
        expect(self.q("#roofs")).to_be_hidden()
        expect(self.q("#pointList button")).to_have_count(0)

    def test_legacy_point_and_deleted_last_choice(self):
        self.settings()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            delete plan.options;
            plan.latitude = 35.357;
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.page.reload()
        expect(self.q("#searchMode")).to_have_value("single")
        expect(self.q("#pointList input")).to_be_checked()
        expect(self.q('[name="latitude"]')).to_have_value("35.357")
        self.q("#removePoint").click()
        self.page.reload()
        expect(self.q("#pointList input")).to_have_count(0)
        self.q("#calculate").click()
        expect(self.q("#problem")).to_contain_text("체크")
        self.q("#addPoint").click()
        expect(self.q("#pointList input")).not_to_be_checked()

    def test_walkway_access(self):
        self.settings()
        self.q('[name="offsetYDeg"]').fill("0.01")
        self.q('[name="date"]').fill("2026-12-14")
        self.q('[name="toleranceDeg"]').fill("1")
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q('[name="longitude"]').fill("139.73")
        self.q("#pointList input").last.check()
        self.q("#calculate").click()
        self.q("#clock").fill("1199")
        self.q("#accessPanel summary").click()
        self.q("#accessFile").set_input_files(ROOT / "examples/access.json")
        paths = self.q("#accessPaths")
        expect(paths).to_contain_text("야간 개방 확인 · 100 m")
        expect(paths).to_contain_text("야간 개방 미확인")
        paths.locator("button").first.click()
        expect(self.q("#pinText")).to_contain_text("야간 개방 확인")
        self.q("#forward").click()
        expect(paths).to_contain_text("통제 · 20 m")
        expect(self.q("#geo .access-open")).to_have_count(2)
        expect(self.q("#pinText")).to_contain_text("추천 제외 · 출입 통제")
        self.q("#forecasts button").last.click()
        expect(paths).to_be_empty()
        expect(self.q("#candidate")).to_contain_text("접근 미확인")
        self.q("#forecasts button").first.click()
        expect(paths).to_contain_text("통제 · 20 m")
        self.q("#fixCandidate").click()
        expect(self.q("#pinText")).to_contain_text("접근 미확인")
        self.q("#clock").fill("400")
        expect(paths).to_be_empty()
        expect(self.q("#pinText")).to_contain_text("접근 미확인")

    def test_resume_plan_from_lake(self):
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.lake()
        expect(self.q(".find")).to_contain_text("새 촬영 계획")
        self.q('nav a[href="fuji.html"]').click()
        self.q(".find").click()
        expect(self.q("#optionsTitle")).to_be_focused()
        lens = self.q('[name="focalLengthMm"]')
        lens.fill("300")
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.q('nav a[href="fuji.html"]').click()
        expect(self.q("#summary")).to_contain_text("300 mm", timeout=READY_MS)
        expect(self.q("#summary")).to_contain_text("UTC+9")
        expect(self.q("#summary")).not_to_contain_text("Asia/Tokyo")
        # 지형 요청이 끝난 뒤에 화면을 떠나야 중단된 요청이 다음 화면 검사에 남지 않는다.
        self.map_ready()
        self.q('nav a[href="./"]').click()
        expect(self.q(".find")).to_contain_text("이어가기")
        self.q(".find").click()
        expect(lens).to_have_value("300")
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)

    def test_compare_minutes_keeps_pin_and_current_area(self):
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        step = self.q("#timeStep")
        edges = self.q("#geo .time-edge")
        area = self.q('#geo path[fill="url(#estimated)"]')
        rows = self.q("#timeRows > div")
        expect(area).to_be_visible()
        original = area.get_attribute("d")
        step.select_option("1")
        expect(edges).to_have_count(2)
        expect(self.q("#geo .edge-label")).to_have_text(["01:11", "01:13"])
        expect(area).to_have_attribute("d", original)
        expect(rows.first).to_contain_text("서쪽 284 m")
        expect(rows.last).to_contain_text("동쪽 295 m")
        expect(rows.filter(has_text="고정 위치 일치")).to_have_count(3)
        step.select_option("5")
        self.q("#fitTimes").click()
        expect(self.q("#geo .edge-label")).to_have_text(["01:07", "01:17"])
        expect(rows.filter(has_text="고정 위치 구도 밖")).to_have_count(2)
        self.q("#mapSettings > summary").click()
        self.q("#estimate").click()
        expect(edges).to_have_count(0)
        expect(self.q("#timeRows")).to_contain_text("기하 추정과 상세 기준 전경을 켜세요")
        self.q("#estimate").click()
        step.select_option("0")
        expect(edges).to_have_count(0)
        expect(self.q("#geo .edge-label")).to_have_count(0)
        expect(self.q("#when")).to_have_text("01:12")
        expect(self.q("#pinText")).to_contain_text("35.335462, 138.896235")
        self.q("#clock").fill("0")
        step.select_option("1")
        expect(rows.first).to_contain_text("검색 날짜 밖")
        expect(self.q("#geo .edge-label")).to_have_text(["00:01"])
        self.q("#clock").fill("400")
        expect(edges).to_have_count(0)
        expect(rows.filter(has_text="계산 고도 밖")).to_have_count(3)

    def test_field_location_is_opt_in_and_ephemeral(self):
        self.page.add_init_script("""(() => {
            Object.defineProperty(navigator, "geolocation", {value: {
                getCurrentPosition(success, fail, options) {
                    window.fieldCalls = (window.fieldCalls || 0) + 1;
                    window.fieldOptions = options;
                    (window.fieldCallbacks ||= []).push({success, fail});
                },
                watchPosition() { window.fieldWatches = (window.fieldWatches || 0) + 1; }
            }});
            window.fieldAnswer = (kind, age = 0, index) => {
                const callbacks = window.fieldCallbacks;
                const entry = callbacks[index ?? callbacks.length - 1];
                if (!entry) throw new Error("no field callback");
                if (kind === "ok") entry.success({coords: {
                    latitude: 35.335462, longitude: 138.896367, accuracy: 20
                }, timestamp: Date.now() - age});
                else if (kind === "deny") entry.fail({code: 1});
                else if (kind === "timeout") entry.fail({code: 3});
                else if (kind === "accuracy") entry.success({coords: {
                    latitude: 35.335462, longitude: 138.896367, accuracy: -1
                }, timestamp: Date.now()});
            };
        })();""")
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#fieldCheck summary").click()
        pin = self.q("#pinText").inner_text()
        saved = self.page.evaluate("JSON.stringify(localStorage)")
        url = self.page.url
        self.assertIsNone(self.page.evaluate("window.fieldCalls || null"))
        self.assertIsNone(self.page.evaluate("window.fieldWatches || null"))
        self.assertIsNone(self.page.evaluate("window.fieldCallbacks || null"))
        requests = []
        self.page.on("request", lambda request: requests.append(request.url))
        locate = self.q("#locateOnce")
        status = self.q("#fieldStatus")
        locate.click()
        expect(locate).to_be_disabled()
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 1)
        options = self.page.evaluate("window.fieldOptions")
        self.assertEqual(options["maximumAge"], 0)
        self.assertTrue(options["enableHighAccuracy"])
        self.assertEqual(options["timeout"], 12000)
        self.page.evaluate("window.fieldAnswer('ok')")
        expect(status).to_contain_text("현장에서 핀까지 직선 서쪽 12.0 m")
        expect(status).to_contain_text("기기 측위")
        expect(status).to_contain_text("UTC+9")
        expect(status).to_contain_text("중심 일치")
        expect(status).to_contain_text("정확도 반경 20.0 m")
        expect(status).to_contain_text("주변 8곳 표본 판정")
        expect(status).to_contain_text("표본 사이 미검사")
        expect(status).to_contain_text("전체의 일치 여부는 미확인")
        expect(status).to_contain_text("가시성도 보장하지 않습니다")
        expect(self.q("#geo .field-position")).to_have_count(1)
        self.q("#clock").fill("400")
        expect(status).to_contain_text("중심 구도 밖")
        self.q("#clock").fill("72")
        expect(status).to_contain_text("중심 일치")
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 1)
        expect(self.q("#geo .field-position")).to_have_count(1)
        locate.click()
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 2)
        self.page.evaluate("window.fieldAnswer('ok', 65000)")
        expect(status).to_contain_text("1분 초과")
        expect(status).to_contain_text("지도에서 지정하거나 좌표를 입력하세요")
        expect(self.q("#geo .field-position")).to_have_count(0)
        expect(locate).to_be_enabled()
        locate.click()
        self.page.evaluate("window.fieldAnswer('deny')")
        expect(status).to_contain_text("권한 거부")
        expect(self.q("#geo .field-position")).to_have_count(0)
        locate.click()
        self.page.evaluate("window.fieldAnswer('timeout')")
        expect(status).to_contain_text("측위 시간 초과")
        expect(self.q("#geo .field-position")).to_have_count(0)
        locate.click()
        self.page.evaluate("window.fieldAnswer('accuracy')")
        expect(status).to_contain_text("위치 정확도 미확인")
        expect(self.q("#geo .field-position")).to_have_count(0)
        self.q("#fieldCoords [name=lat]").fill("35.335462")
        self.q("#fieldCoords [name=lon]").fill("138.896367")
        self.q("#fieldCoords button").click()
        expect(status).to_contain_text("직접 입력")
        expect(status).to_contain_text("서쪽 12.0 m")
        expect(status).to_contain_text("정확도 미확인")
        expect(self.q("#geo .field-position")).to_have_count(1)
        pending = self.page.evaluate("window.fieldCallbacks.length")
        locate.click()
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 6)
        self.q("#fieldCoords [name=lat]").fill("35.335462")
        self.q("#fieldCoords [name=lon]").fill("138.896370")
        self.q("#fieldCoords button").click()
        expect(status).to_contain_text("138.896370")
        self.page.evaluate("([kind, age, index]) => window.fieldAnswer(kind, age, index)",
                           ["ok", 0, pending])
        expect(status).to_contain_text("138.896370")
        expect(status).not_to_contain_text("기기 측위")
        expect(self.q("#geo .field-position")).to_have_count(1)
        self.q("#markField").click()
        expect(self.q("#markField")).to_have_attribute("aria-pressed", "true")
        self.assertIn("mark-field", self.q("#geo").get_attribute("class").split())
        self.q("#geo").click(position={"x": 170, "y": 175})
        expect(status).to_contain_text("지도 지정")
        expect(self.q("#markField")).to_have_attribute("aria-pressed", "false")
        expect(self.q("#geo .field-position")).to_have_count(1)
        pending = self.page.evaluate("window.fieldCallbacks.length")
        locate.click()
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 7)
        self.q("#endField").click()
        self.page.evaluate("([kind, age, index]) => window.fieldAnswer(kind, age, index)",
                           ["ok", 0, pending])
        expect(self.q("#geo .field-position")).to_have_count(0)
        expect(status).to_be_empty()
        expect(self.q("#fieldCoords [name=lat]")).to_have_value("")
        self.assertFalse(self.q("#fieldCheck").evaluate("el => el.open"))
        self.assertEqual(self.q("#pinText").inner_text(), pin)
        expect(self.q("#when")).to_have_text("01:12")
        self.assertEqual(self.page.evaluate("JSON.stringify(localStorage)"), saved)
        self.assertEqual(self.page.url, url)
        self.assertIsNone(self.page.evaluate("window.fieldWatches || null"))
        self.assertEqual([value for value in requests if "/dem/" in value or "tile" in value], [])

    def test_field_location_inside_blocker_and_uncached_height(self):
        # 중심 북쪽 10 m 표본의 전경 시선만 지나고 중심 시선은 비켜 가는 Z11 셀.
        requests = []

        def dem(route):
            requests.append(route.request.url)
            x, y = map(int, route.request.url.removesuffix(".txt").split("/")[-2:])
            cells = ["900"] * 65536
            if (x, y) == (464423 // 256, 207070 // 256):
                cells[207070 % 256 * 256 + 464423 % 256] = "5000"
            route.fulfill(body=dem_tile(cells), headers={"Access-Control-Allow-Origin": "*"})

        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**", dem)
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        pin = self.q("#pinText").inner_text()
        self.q("#terrain").click()
        self.q("#survey [name=lat]").fill("35.335552")
        self.q("#survey [name=lon]").fill("138.896367")
        self.q("#runSurvey").click()
        sample = self.q("#geo .sample").nth(38)
        expect(sample).to_have_attribute("data-state", "blocked", timeout=READY_MS)
        loaded = requests.copy()
        self.page.evaluate("""Object.defineProperty(navigator, "geolocation", {value: {
            getCurrentPosition(ok) {
                ok({coords: {latitude:35.335462, longitude:138.896367, accuracy:20}, timestamp:Date.now()});
            }
        }})""")
        self.q("#fieldCheck summary").click()
        self.q("#locateOnce").click()
        status = self.q("#fieldStatus")
        expect(status).to_contain_text("서쪽 12.0 m")
        expect(status).to_contain_text("중심 일치(기하) · 중심 통과(지형·가림)")
        expect(status).to_contain_text("5 m → 약 60 m")
        expect(status).to_contain_text("정확도 반경 20.0 m · 주변 9곳")
        expect(status).to_contain_text("전경 가림")
        expect(status).to_contain_text("전체의 일치 여부는 미확인")
        self.q("#markField").click()
        sample.press("Enter")
        expect(status).to_contain_text("중심 전경 가림")
        self.assertEqual(self.q("#pinText").inner_text(), pin)
        expect(self.q("#when")).to_have_text("01:12")
        self.q("#fieldCoords [name=lat]").fill("35.34")
        self.q("#fieldCoords [name=lon]").fill("138.42")
        self.q("#fieldCoords button").click()
        self.q("#forward").click()
        expect(status).to_contain_text("01:13")
        expect(status).to_contain_text("미검사 · 이미 읽은 표고 자료 없음")
        self.assertEqual(requests, loaded)
        self.q("#endField").press("Enter")
        expect(self.q("#fieldCheck summary")).to_be_focused()

    def test_field_location_expiry_and_late_callback_after_close(self):
        self.page.add_init_script("""(() => {
            Object.defineProperty(navigator, "geolocation", {value: {
                getCurrentPosition(success, fail, options) {
                    window.fieldCalls = (window.fieldCalls || 0) + 1;
                    window.fieldOptions = options;
                    (window.fieldCallbacks ||= []).push({success, fail});
                }
            }});
            window.fieldAnswer = (kind, age = 0, index) => {
                const callbacks = window.fieldCallbacks;
                const entry = callbacks[index ?? callbacks.length - 1];
                if (kind === "ok") entry.success({coords: {
                    latitude: 35.335462, longitude: 138.896367, accuracy: 20
                }, timestamp: Date.now() - age});
            };
        })();""")
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#fieldCheck summary").click()
        locate = self.q("#locateOnce")
        status = self.q("#fieldStatus")
        locate.click()
        self.page.evaluate("window.fieldAnswer('ok', 59000)")
        expect(status).to_contain_text("현장에서 핀까지 직선 서쪽 12.0 m")
        expect(status).to_contain_text("중심 일치")
        expect(status).to_contain_text("측위 후 1분 초과 · 다시 측위하세요 (자동 재측위 없음)", timeout=5000)
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 1)
        expect(self.q("#geo .field-position")).to_have_count(1)
        expect(self.q("#pinText")).to_contain_text("35.335462, 138.896235")
        self.q("#clock").fill("73")
        expect(self.q("#when")).to_have_text("01:13")
        expect(status).to_contain_text("측위 후 1분 초과")
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 1)
        pending = self.page.evaluate("window.fieldCallbacks.length")
        locate.click()
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 2)
        self.q("#fieldCheck summary").click()
        expect(status).to_be_empty()
        self.assertFalse(self.q("#fieldCheck").evaluate("el => el.open"))
        self.page.evaluate("([kind, age, index]) => window.fieldAnswer(kind, age, index)",
                           ["ok", 0, pending])
        expect(status).to_be_empty()
        expect(self.q("#geo .field-position")).to_have_count(0)
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 2)
        self.q("#fieldCheck summary").click()
        pending = self.page.evaluate("window.fieldCallbacks.length")
        locate.click()
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 3)
        self.page.evaluate("window.dispatchEvent(new Event('pagehide'))")
        self.page.evaluate("([kind, age, index]) => window.fieldAnswer(kind, age, index)",
                           ["ok", 0, pending])
        expect(status).to_be_empty()
        expect(self.q("#geo .field-position")).to_have_count(0)
        self.assertFalse(self.q("#fieldCheck").evaluate("el => el.open"))
        expect(self.q("#pinText")).to_contain_text("35.335462, 138.896235")
        expect(self.q("#when")).to_have_text("01:13")
        self.assertEqual(self.page.evaluate("window.fieldCalls"), 3)

    def test_field_location_coalesced_reopen_discards_previous_fix(self):
        self.settings()
        self.page.evaluate("""Object.defineProperty(navigator, "geolocation", {value: {
            getCurrentPosition(ok) {
                window.answerFix = () => ok({coords: {
                    latitude:35.335462, longitude:138.896367, accuracy:20
                }, timestamp:Date.now()});
            }
        }})""")
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#fieldCheck summary").click()
        self.q("#locateOnce").click()
        # 같은 작업에서 닫고 다시 열면 브라우저가 toggle을 한 번만 보낼 수 있다.
        self.q("#fieldCheck summary").evaluate("""summary => {
            summary.click();
            summary.click();
        }""")
        self.page.evaluate("window.answerFix()")
        expect(self.q("#fieldStatus")).to_be_empty()
        expect(self.q("#geo .field-position")).to_have_count(0)
        expect(self.q("#locateOnce")).to_be_enabled()
        self.q("#locateOnce").click()
        self.page.evaluate("window.answerFix()")
        expect(self.q("#fieldStatus")).to_contain_text("서쪽 12.0 m")
        expect(self.q("#geo .field-position")).to_have_count(1)

    def test_shooting_record_snapshot_and_unknown_zone(self):
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#shootingRecords summary").click()
        form = self.q("#recordForm")
        for name, value in [("lat", "35.335462"), ("lon", "138.896345"), ("heightM", "901.6"),
                            ("actualDate", "2026-12-20"), ("clock", "01:13:30"), ("source", "현장 메모")]:
            form.locator(f"[name={name}]").fill(value)
        preview = self.q("#recordPreview")
        save = self.q("#saveRecord")
        history = self.q("#recordHistory")
        form.locator("button").click()
        expect(preview).to_contain_text("시간차 미확인")
        expect(preview).to_contain_text("실제 조건 재계산 · 시간대 미확인")
        expect(preview).to_contain_text("직접 관측 · 미기록")
        form.locator("[name=zone]").select_option("plan")
        expect(save).to_be_hidden()
        form.locator("[name=observation]").fill("구름에 가림")
        form.locator("button").click()
        expect(preview).to_contain_text("동쪽 10.0 m · 시간차 +90초")
        expect(preview).to_contain_text("실제 조건 재계산 · 해발 901.60 m · 구도 밖 · 좌우 0.207° / 상하 -0.282°")
        expect(preview).to_contain_text("직접 관측 · 구름에 가림")
        expect(history).to_be_empty()
        save.click()
        expect(history.locator("article")).to_have_count(1)
        self.page.reload()
        self.q("[name=focalLengthMm]").fill("220")
        self.q("#calculate").click()
        self.q("#shootingRecords summary").click()
        expect(history).to_contain_text("01:12 Asia/Tokyo")
        expect(history).to_contain_text("36 × 24 mm / 200 mm")
        expect(history).to_contain_text("시간차 +90초")
        expect(history).to_contain_text("직접 관측 · 구름에 가림")
        unchanged = self.page.evaluate("localStorage.shootingPlan")
        history.locator("button").click()
        expect(history).to_be_empty()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), unchanged)

    def test_record_repeated_and_missing_local_time(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.q("#pinRoof").click()
        self.q("#calculate").click()
        self.q("#shootingRecords summary").click()
        form = self.q("#recordForm")
        for name, value in [("lat", "51.997441"), ("lon", "4.366178"), ("heightM", "1.65"),
                            ("actualDate", "2026-03-29"), ("clock", "02:30:00"), ("source", "모의 기록")]:
            form.locator(f"[name={name}]").fill(value)
        form.locator("[name=zone]").select_option("plan")
        form.locator("button").click()
        expect(self.q("#recordPreview")).to_contain_text("존재하지 않는 시각")
        form.locator("[name=actualDate]").fill("2026-10-25")
        form.locator("button").click()
        expect(self.q("#recordPreview")).to_contain_text("반복된 시각")
        form.locator("[name=fold]").select_option("1")
        form.locator("button").click()
        expect(self.q("#recordPreview")).to_contain_text("(2번째)")
        self.q("#saveRecord").click()
        actual = self.page.evaluate("""JSON.parse(localStorage[Object.keys(localStorage)
            .find(key => key.startsWith("shootingRecord.v1."))]).actual.time""")
        self.assertEqual(actual, "2026-10-25T01:30:00.000Z")

    def test_record_uses_exact_location_and_terrain(self):
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#calculate").click()
        self.q("#clock").fill("41")
        self.inspect_default_area()
        self.q("#geo .sample").nth(17).press("Enter")
        self.q("#shootingRecords summary").click()
        form = self.q("#recordForm")
        for name, value in [("lat", "35.349497"), ("lon", "138.852756"), ("heightM", "1.6"),
                            ("actualDate", "2026-12-19"), ("clock", "15:41:00"), ("source", "모의 관측")]:
            form.locator(f"[name={name}]").fill(value)
        form.locator("[name=zone]").select_option("UTC")
        form.locator("[name=heightMode]").select_option("tripod")
        form.locator("button").click()
        preview = self.q("#recordPreview")
        expect(preview).to_contain_text("시간차 0초")
        expect(preview).to_contain_text("실제 조건 재계산 · 해발 860.59 m · 통과")
        form.locator("[name=clock]").fill("15:42:30")
        form.locator("button").click()
        expect(preview).to_contain_text("시간차 +90초")
        expect(preview).to_contain_text("실제 조건 재계산 · 해발 860.59 m · 구도 밖")
        self.q("#forward").click()
        expect(self.q("#saveRecord")).to_be_hidden()
        expect(preview).to_be_empty()

    def test_time_map_and_pin(self):
        self.lake()
        self.q(".find").click()
        expect(self.q("#angles")).to_contain_text("10.29°")
        self.q("#overlap").click()
        self.q("#calculate").click()
        expect(self.q("#when")).to_have_text("01:12")
        expect(self.q("#candidate")).to_contain_text("35.335462, 138.896235")
        area = self.q('#geo path[fill="url(#estimated)"]')
        expect(area).to_be_visible()
        self.q("#mapSettings > summary").click()
        self.q("#track").click()
        self.q("#fixCandidate").click()
        expect(self.q("#ranges")).to_contain_text("01:11–01:13")
        old = area.get_attribute("d")
        self.q("#forward").click()
        expect(area).not_to_have_attribute("d", old)
        self.q("#forward").click()
        expect(self.q("#pinText")).to_contain_text("구도 밖")
        self.q("#ranges button").first.click()
        expect(self.q("#when")).to_have_text("01:12")
        self.q("#clock").fill("400")
        expect(area).to_have_count(0)
        expect(self.q("#fixCandidate")).to_be_disabled()
        expect(self.q("#candidate")).to_contain_text("전경 기준 달 고도 -37.4°")
        expect(self.q("#candidate")).to_contain_text("계산 범위 밖")
        expect(self.q("#pinText")).to_contain_text("현재 구도 밖")
        self.q("#clock").fill("10")
        self.q("#nextMatch").click()
        expect(self.q("#when")).to_have_text("01:11")
        expect(self.q("#pinText")).to_contain_text("35.335462, 138.896235")
        expect(self.q("#pinText")).to_contain_text("구도 일치")

    def test_cancel_dates_and_ignore_late_day(self):
        self.settings()
        self.q("#calculate").click()
        self.q("#dates summary").click()
        self.q("#dates [name=from]").fill("2026-12-19")
        self.q("#dates [name=until]").fill("2026-12-21")
        # 첫 결과를 표시한 다음 날짜의 계산 재개를 보류한다.
        self.page.evaluate("""() => {
            const timer = window.setTimeout;
            window.setTimeout = (fn, delay, ...args) => {
                if (delay === 0 && document.querySelector("#dateProgress").textContent.includes("1/3")) {
                    window.setTimeout = timer;
                    window.releaseDay = () => fn(...args);
                    return 0;
                }
                return timer(fn, delay, ...args);
            };
        }""")
        apply = self.q("#dates form button").first
        apply.click()
        progress = self.q("#dateProgress")
        expect(progress).to_contain_text("1/3일 완료")
        self.q("#geo .leaflet-control-zoom-out").click()
        self.q("#cancelDates").click()
        expect(progress).to_contain_text("취소")
        expect(progress).to_contain_text("미검사 2일: 2026-12-20, 2026-12-21")
        expect(self.q("#ranges .dayRow")).to_have_count(1)
        expect(self.q("#ranges")).to_contain_text("2026-12-19")
        self.q("#dates [name=from]").fill("2026-12-22")
        self.q("#dates [name=until]").fill("")
        apply.click()
        expect(progress).to_contain_text("1/1일 완료")
        self.page.evaluate("window.releaseDay()")
        expect(self.q("#dayMap button")).to_have_text(["2026-12-22"])
        expect(self.q("#ranges .dayRow")).to_have_count(1)
        expect(self.q("#ranges")).to_contain_text("2026-12-22")
        expect(progress).to_contain_text("1/1일 완료")

    def test_cancel_terrain_and_restart(self):
        self.settings()
        self.q("#calculate").click()
        self.page.evaluate("""() => {
            window.pendingTiles = [];
            window.fetch = (url, {signal}) => new Promise((resolve, reject) => {
                pendingTiles.push(signal);
                signal.addEventListener("abort", () => reject(signal.reason));
            });
        }""")
        self.inspect_default_area()
        self.q("#cancelSurvey").click()
        expect(self.q("#surveyProgress")).to_contain_text("미검사 77곳")
        self.assertTrue(self.page.evaluate("pendingTiles.length > 0 && pendingTiles.every(s => s.aborted)"))
        self.page.evaluate("""tile => window.fetch = async url => String(url).includes("dem5a_png")
            ? new Response(null, {status: 404}) : new Response(tile)""", FLAT_DEM)
        self.q("#runSurvey").click()
        expect(self.q("#surveyProgress")).to_contain_text("77/77곳 완료")
        expect(self.q("#geo .sample")).to_have_count(77)

    def test_date_removal_focus_and_invalid_range(self):
        self.settings()
        self.q("#calculate").click()
        self.q("#dates summary").click()
        start = self.q("#dates [name=from]")
        end = self.q("#dates [name=until]")
        replace = self.q("#dates form button").first
        end.fill("2026-12-22")
        replace.click()
        self.q('[aria-label="2026-12-21 제외"]').press("Enter")
        last = self.q('[aria-label="2026-12-22 제외"]')
        expect(last).to_be_focused()
        last.press("Space")
        expect(start).to_be_focused()
        expect(self.q('[aria-label="2026-12-20 제외"]')).to_be_disabled()
        end.fill("2026-12-21")
        self.q('#dates [value="add"]').click()
        days = self.q("#dayMap button")
        expect(days).to_have_text(["2026-12-20", "2026-12-21"])
        days.last.click()
        time = self.q("#when").inner_text()
        for invalid in ["2026-12-19", "2027-01-20"]:
            end.fill(invalid)
            replace.click()
            expect(end).to_be_focused()
            expect(end).to_have_attribute("aria-invalid", "true")
            expect(self.q("#dates [role=alert]")).to_be_visible()
            expect(days).to_have_text(["2026-12-20", "2026-12-21"])
            expect(days.last).to_have_attribute("aria-pressed", "true")
            expect(self.q("#when")).to_have_text(time)
        end.fill("")
        replace.click()
        expect(days).to_have_text(["2026-12-20"])
        expect(self.q("#dates [role=alert]")).to_be_empty()

    def test_date_map_and_exact_pin(self):
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#dates summary").click()
        self.q("#dates [name=from]").fill("2026-12-19")
        self.q("#dates [name=until]").fill("2026-12-21")
        self.q("#dates [name=az]").fill("280")
        apply = self.q("#dates form button").first
        apply.click()
        expect(self.q("#dayMap button")).to_have_count(3)
        self.q("#fixCandidate").click()
        pin = self.q("#coordinates [name=lon]").input_value()
        self.assertAlmostEqual(float(pin), 138.89623472926797, places=8)
        expect(self.q("#ranges button")).to_have_count(3)
        self.q("#ranges button").nth(1).click()
        expect(self.q("#when")).to_have_text("01:11")
        expect(self.q("#coordinates [name=lon]")).to_have_value(pin)
        expect(self.q("#pinText")).to_contain_text("구도 일치")
        self.q("#dates [name=az]").fill("100")
        apply.click()
        expect(self.q("#summary")).to_contain_text("100°")
        expect(self.q("#ranges button")).to_have_count(0)
        expect(self.q("#fixCandidate")).to_be_disabled()
        self.q("#edit").click()
        self.q("[name=target]").select_option("M31")
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#dates [name=from]").fill("2026-12-19")
        self.q("#dates [name=until]").fill("2026-12-21")
        apply.click()
        rows = self.q("#ranges .dayRow")
        expect(rows).to_have_count(3)
        for i, span in enumerate(["01:15–01:17", "01:11–01:13", "01:07–01:09"]):
            expect(rows.nth(i)).to_contain_text(span)
        self.q('[aria-label="2026-12-20 제외"]').click()
        expect(rows).to_have_count(2)
        expect(self.q("#ranges")).not_to_contain_text("2026-12-20")
        rows.last.locator("button").last.click()
        expect(self.q("#when")).to_have_text("01:09")
        expect(self.q("#pinText")).to_contain_text("구도 일치")

    def test_explicit_roof_pin_survives_preview(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").nth(2).click()
        self.q("#delftTime").click()
        self.q("#cameras button").nth(5).click()
        self.q("#roofMinute").fill("900")
        self.q("#pinRoof").click()
        self.q("[name=focalLengthMm]").fill("300")
        expect(self.q("#conflict")).to_be_hidden()
        self.assertEqual(self.page.evaluate("JSON.parse(localStorage.shootingPlan).focalLengthMm"), 300)
        self.q("#cameras button").first.click()
        expect(self.q("#sightline")).to_contain_text("1번")
        self.q("#openArea").click()
        self.q("#areaReturn").click()
        expect(self.q("#areaSight")).to_contain_text("(-20.00, 100.00 m) · 눈높이 1.650 m")
        self.q("#areaCancel").click()
        expect(self.q("#sightline")).to_contain_text("1번")
        self.page.reload()
        expect(self.q("#roofTime")).to_contain_text("15:00")
        expect(self.q("#sightline")).to_contain_text("6번")
        expect(self.q("#sightline")).to_contain_text("26270 높이 없음")
        self.q("#calculate").click()
        expect(self.q("#pinText")).to_contain_text("51.998860, 4.367579")

    def test_different_targets_and_narrow_layout(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.settings()
        self.assertEqual(self.q("#plan").evaluate("p=>getComputedStyle(p).gridTemplateColumns.split(' ').length"), 1)
        self.q("#overlap").click()
        self.q('[name="target"]').select_option("M31")
        self.q("#calculate").click()
        expect(self.q("#candidate")).to_contain_text("35.305186")
        self.q("#edit").click()
        self.q('[name="target"]').select_option("moon")
        self.q('[name="foreground"]').select_option("building")
        for key, value in {"latitude":35.681, "longitude":139.767, "cameraM":8,
                           "elevationM":40, "radiusKm":2}.items():
            self.q(f'[name="{key}"]').fill(str(value))
        self.q("#calculate").click()
        expect(self.q("#candidate")).to_contain_text("지붕 끝")
        expect(self.q("#candidate")).to_contain_text("35.680694")
        self.q("#fixCandidate").click()
        for size in [16, 20]:
            self.page.add_style_tag(content=f"body,button,p,#candidate,#key{{font-size:{size}px!important}}")
            self.assertLessEqual(self.page.evaluate("document.documentElement.scrollWidth-innerWidth"), 1)
            expect(self.q("#clock")).to_be_visible()

    def test_delft_site_margin_at_survey_edge(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.q("#pinRoof").click()
        self.q("#calculate").click()
        self.q("#terrain").click()
        samples = self.q("#geo .sample")
        expect(samples).to_have_count(77)
        samples.first.press("Enter")
        expect(self.q("#marginHeading")).to_contain_text("표본 간격 10 m")
        neighbors = self.q("#marginCards li")
        expect(neighbors).to_have_count(8)
        expect(neighbors.filter(has_text="구역 밖")).to_have_count(5)
        expect(neighbors.nth(3)).to_contain_text("남동 14.1 m")
        self.q("#siteMargin > summary").click()
        self.q("#keepSite").click()
        samples.nth(38).press("Enter")
        expect(self.q("#marginCards article")).to_have_count(2)
        expect(self.q("#marginCards article").first).not_to_contain_text("구역 밖")
        self.q("#runSurvey").click()
        expect(self.q("#marginCards article")).to_have_count(1)
        expect(self.q("#clearSite")).to_be_hidden()

    def test_roof_flat_restore_defers_terrain_until_needed(self):
        modules = []
        self.page.on("request", lambda req: modules.append(req.url)
                     if req.url.endswith("/roof-map.js") else None)
        self.settings()
        expect(self.q("#fieldMap .fieldTarget")).to_be_visible(timeout=READY_MS)
        self.assertEqual(modules, [])
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        expect(self.q("#sightline")).to_contain_text("지면 NAP")
        self.assertEqual(len(modules), 1)
        self.q("#delftTime").click()
        requests = []
        self.page.on("request", lambda req: requests.append(req.url)
                     if req.url.endswith("/delft-dtm.bin") else None)
        self.page.reload()
        expect(self.q("#roofMode")).to_have_value("flat")
        expect(self.q("#sightline")).to_contain_text("구도 일치")
        self.assertEqual(requests, [])
        self.q("#roofMode").select_option("ground")
        expect(self.q("#sightline")).to_contain_text("지면 NAP")
        self.assertEqual(len(requests), 1)

    def test_roof_ground_and_direct_height(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        expect(self.q("#roofMode")).to_have_value("ground")
        expect(self.q("#sightline")).to_contain_text("지면 NAP 0.1785 m · 카메라 NAP 1.7785 m")
        expect(self.q("#sightline")).to_contain_text("지형 미확인")
        self.q("#tripod").fill("2")
        self.q("#cameras button").nth(1).click()
        expect(self.q("#sightline")).to_contain_text("지면 NAP 0.0918 m · 카메라 NAP 2.0918 m")
        self.q("[name=cameraM]").fill("2.3")
        expect(self.q("#roofMode")).to_have_value("direct")
        expect(self.q("#sightline")).to_contain_text("카메라 NAP 2.3 m")
        self.q("#cameras button").nth(4).click()
        expect(self.q("#sightline")).to_contain_text("건물 가림 · 33690")
        self.q("#roofMode").select_option("ground")
        self.q("#cameras button").last.click()
        expect(self.q("#sightline")).to_contain_text("지면 미확인")
        expect(self.q("#sightline")).not_to_contain_text("구도 일치")

    def test_roof_terrain_across_maps(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#tripod").fill("2")
        self.page.reload()
        expect(self.q("#sightline")).to_contain_text("카메라 NAP 2.1785 m")
        self.open_map("fuji.html")
        self.q("#grid button").nth(38).click()
        expect(self.q("#clearance")).to_contain_text("카메라 NAP 2.1785 m")
        expect(self.q("#clearance")).to_contain_text("지형 미확인")
        self.q("#sample").click()
        self.q("#anchor").select_option("0")
        expect(self.q("#minute")).to_be_enabled(timeout=15000)
        expect(self.q("#clearance")).to_contain_text("지형 미확인")
        self.settings()
        self.q("#pointSwitch summary").click()
        self.q("#usePoint").click()
        expect(self.q("#sightline")).to_contain_text("카메라 NAP 2.1785 m")
        self.q("[name=cameraM]").fill("2.3")
        expect(self.q("#roofMode")).to_have_value("direct")
        self.open_map("fuji.html")
        self.q("#grid button").nth(38).click()
        expect(self.q("#clearance")).to_contain_text("카메라 해발 2.3 m 직접 입력")
        expect(self.q("#clearance")).to_contain_text("지형 미확인")

    def test_low_tripod_at_fixed_roof(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.open_map("fuji.html")
        self.q("#grid button").nth(38).click()
        self.q("#low summary").click()
        compare = self.q("#low-form button")
        rows = self.q("#low-results strong")
        compare.click()
        expect(rows).to_have_count(3)
        expect(rows.first).to_contain_text("전경 미확인")
        self.q("#low-form [name=min]").fill("50")
        expect(rows).to_have_count(0)
        compare.click()
        expect(rows).to_have_count(2)
        expect(rows.first).to_contain_text("50 cm")
        self.q("#grid button").nth(39).click()
        expect(rows).to_have_count(0)
        for value in ["0.24", "0.76"]:
            height = self.q("[name=tripodM]")
            height.fill(value)
            height.press("Enter")
            expect(self.q("#minute")).to_be_enabled()
            compare.click()
            expect(rows).to_have_count(2)
            self.q("#low summary").click()
            expect(self.q("#low-results")).to_be_empty()
            expect(height).to_have_value(value)
            self.q("#low summary").click()

    def test_area_direction_preserves_selection_and_waits_for_confirmation(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.q("#openArea").click()
        self.q("#areaPoints button").nth(1).click()
        self.q("#areaYaw").fill("180")
        self.q("#areaDirection").click()
        expect(self.q("#directionDraft")).to_contain_text("북쪽에서 남쪽으로 촬영")
        expect(self.q("#directionState")).to_have_text("방향 제한 없음")
        point = self.page.evaluate("JSON.parse(localStorage.shootingPlan).options.points[0]")
        self.assertEqual(point["roof"]["origin"]["vertex"], 1)
        self.assertNotIn("direction", point)

    def test_area_roof_restore_and_calculation(self):
        self.page.route("**/alignment.mjs", lambda r: r.fulfill(
            content_type="text/javascript", body="""
            export * from "./alignment.mjs?original";
            import { createSearch as original } from "./alignment.mjs?original";
            export function createSearch(plan) {
              const search = original(plan);
              return { ...search, inspect(...args) {
                window.inspected = [plan.latitude, plan.longitude, plan.elevationM];
                return search.inspect(...args);
              }};
            }
            """))
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").nth(1).click()
        self.q("#delftTime").click()
        saved = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
        self.q("#pickArea").check()
        self.q("#corners button").first.click()
        expect(self.q("#roofAreaHint")).to_contain_text("160 × 160 m")
        self.q("#openArea").click()
        expect(self.q("#areaPoints button").first).to_have_attribute("aria-pressed", "true")
        self.q("#areaApply").click()
        for stage in ["확정", "복원"]:
            expect(self.q("#sightline")).to_contain_text("구도 일치")
            expect(self.q("#corners [aria-pressed=true]")).to_have_text("남서 끝")
            plan = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
            point = plan["options"]["points"][0]
            self.assertEqual(point["id"], saved["options"]["editing"], stage)
            self.assertEqual(point["roof"]["point"], [-51.762, -35.998, 11.29], stage)
            origin = point["roof"]["origin"]
            self.assertEqual([origin[k] for k in ("rdX", "rdY", "napM")], [84948.238, 445964.002, 11.29], stage)
            self.assertEqual(self.page.evaluate("window.inspected"), [51.99763417, 4.36714416, 11.29], stage)
            if stage == "확정":
                self.page.reload()
        self.q("[name=elevationM]").fill("12")
        self.assertNotIn("roof", self.page.evaluate("JSON.parse(localStorage.shootingPlan).options.points[0]"))

    def test_area_basin_cancel_and_late_grid(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        expect(self.q("#sightline")).to_contain_text("지면 NAP")
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.page.evaluate("""() => {
          const fetchGrid = window.fetch;
          window.fetch = () => new Promise(resolve => {
            window.releaseGrid = async () => {
              const response = await fetchGrid('./examples/delft-dtm.bin');
              resolve(response);
              await response.clone().arrayBuffer();
            };
          });
        }""")
        self.q("#openArea").click()
        expect(self.q("#areaApply")).to_be_disabled()
        self.q("#areaSource").select_option("basin")
        self.page.evaluate("releaseGrid()")
        self.q("#areaPoints button").nth(2).click()
        expect(self.q("#areaSight")).to_contain_text("① 앞턱에 가림")
        self.q("#areaYaw").fill("180")
        expect(self.q("#areaSight")).to_contain_text("가림 없음")
        self.q("#areaCut").check()
        self.q("#areaReturn").click()
        expect(self.q("#areaCut")).not_to_be_checked()
        expect(self.q("#areaSight")).to_contain_text("촬영 시점 · 지형 가림")
        expect(self.q("#areaPoints [aria-pressed=true]")).to_contain_text("③")
        expect(self.q("#areaApply")).to_be_disabled()
        self.q("#areaCancel").click()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)

    def test_phone_area_section_keeps_decision_visible(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.q("#openArea").click()
        expect(self.q("#areaApply")).to_be_enabled()
        self.q("#areaPoints button").last.press("Space")
        self.q("#areaYaw").fill("180")
        self.q("#areaCut").check()
        expect(self.q("#areaSelection")).to_contain_text("북동 끝 · 해발 10.771 m")
        expect(self.q("#areaPosition")).not_to_be_visible()
        self.q("#areaDetails summary").click()
        expect(self.q("#areaPosition")).to_contain_text("NAP 10.771 m")
        for target in ("#areaData", "#areaTitle"):
            self.q(target).scroll_into_view_if_needed()
            for control in ("#areaSelection", "#areaCancel", "#areaApply"):
                expect(self.q(control)).to_be_in_viewport(ratio=1)
        self.page.keyboard.press("Escape")
        expect(self.q("#openArea")).to_be_focused()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)

    def test_area_invalid_terrain(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        expect(self.q("#sightline")).to_contain_text("지면 NAP")
        saved = self.page.evaluate("localStorage.shootingPlan")
        for response, reason in [
            ("new Response(null, {status: 404})", "타일 누락"),
            ("new Response('NAP0')", "오래된"),
            ("new Response('unknown')", "높이 기준 미확인"),
            ("Promise.reject(new TypeError())", "오프라인"),
        ]:
            self.page.evaluate("""value => Object.defineProperty(navigator, 'onLine',
                {configurable: true, value}) && null""", reason != "오프라인")
            self.page.evaluate(f"() => {{ window.fetch = async () => {response}; }}")
            self.q("#openArea").click()
            expect(self.q("#areaData")).to_contain_text(reason)
            expect(self.q("#areaApply")).to_be_disabled()
            self.q("#areaCancel").click()
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)

    def test_roof_no_dtm_fallback(self):
        self.page.route("**/delft-dtm.bin", lambda r: r.fulfill(body="bad"))
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        expect(self.q("#coverage")).to_contain_text("AHN 파일을 읽지 못했습니다")
        expect(self.q("#sightline")).to_contain_text("지형 미확인")
        expect(self.q("#roofMode")).to_have_value("ground")
        self.q("#delftTime").click()
        expect(self.q("#coverage")).to_contain_text("구도 후보 2곳")

    def test_northeast_roof_in_calculation_and_storage(self):
        # 화면이나 저장값에서 추정하지 않고 실제로 inspect까지 간 계산의 입력을 기록한다.
        self.page.route("**/alignment.mjs", lambda route: route.fulfill(
            content_type="text/javascript", body="""
            export * from "./alignment.mjs?original";
            import { createSearch as original } from "./alignment.mjs?original";
            window.roofInputs = [];
            export function createSearch(plan) {
              const search = original(plan);
              const { latitude, longitude, elevationM } = plan;
              return { ...search, inspect(sky, ll) {
                const result = search.inspect(sky, ll);
                window.roofInputs.push({ ll, bearing: result?.bearing,
                  point: [latitude, longitude, elevationM] });
                return result;
              }};
            }
            """))
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners").get_by_text("북동 끝", exact=True).click()
        self.q("#delftTime").click()

        def check(stage, camera, time, status):
            expect(self.q("#sightline"), f"{stage} · 2026-12-20 {time} Europe/Amsterdam").to_contain_text(
                f"{camera}번 ·")
            sight = self.q("#sightline").inner_text()
            context = f"{stage} · 2026-12-20 {time} Europe/Amsterdam · {sight}"
            self.assertIn(status, sight, context)
            self.assertEqual(self.q("#corners [aria-pressed=true]").all_text_contents(),
                             ["북동 끝"], context)
            self.assertIn("33689", self.q("#precision").inner_text(), context)
            plan = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
            expected = [51.99818360, 4.36777553, 10.771]
            self.assertEqual([plan[k] for k in ("latitude", "longitude", "elevationM")],
                             expected, f"저장 · {context}")
            self.assertEqual(self.q("#roofTime").inner_text(),
                             f"2026-12-20 {time} · Europe/Amsterdam", context)
            inputs = self.page.evaluate("window.roofInputs.splice(0)")
            self.assertTrue(inputs, f"계산 입력 없음 · {context}")
            for row in inputs:
                self.assertEqual(row["point"], expected,
                                 f"계산 · {context} · 촬영점 {row['ll']} 방위 {row['bearing']}°")

        check("선택", 1, "14:40", "건물 가림 · 33689")
        self.q("#cameras button").nth(4).click()
        check("다른 건물에 가림", 5, "14:40", "건물 가림 · 33690")
        self.q("#cameras button").last.click()
        check("높이 누락", 6, "14:40", "자료 부족 · 26270")
        self.q("#roofMinute").fill("900")
        check("시각 변경", 6, "15:00", "자료 부족 · 26270")
        self.page.reload()
        check("복원", 1, "15:00", "건물 가림 · 33689")

    def test_roof_picker_keeps_lower_point(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#roofPicker summary").click()
        self.q("#roofPitch").fill("90")
        view = self.q("#roofView")
        box = view.bounding_box()
        view.click(position={"x": box["width"] * (300 - 7.548 * 2.6) / 600,
                             "y": box["height"] * (170 - 24.518 * 2.6) / 340})
        choices = self.q("#roofChoices button")
        expect(choices.filter(has_text="33690 꼭짓점")).to_contain_text("11.006")
        choices.filter(has_text="33689 꼭짓점").click()
        self.q("#delftTime").click()
        self.q("#roofYaw").fill("90")
        self.q("#roofZoom").fill("3")
        self.q("#cameras button").nth(4).click()
        expect(self.q("#roofFixed")).to_contain_text("건물 가림 · 33690")
        self.q("#roofZoom").fill("1")
        self.page.reload()
        expect(self.q("#sightline")).to_contain_text("건물 가림 · 33689")
        point = self.page.evaluate("JSON.parse(localStorage.shootingPlan).options.points[0]")
        self.assertEqual((point["number"], point["roof"]["id"], point["roof"]["point"]),
                         (1, "33689", [-7.548, 24.518, 10.771]))
        self.page.evaluate("""() => {
          const plan = JSON.parse(localStorage.shootingPlan);
          plan.options.points[0].roof.source = '다른 판본';
          localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.page.reload()
        expect(self.q("#result")).to_contain_text("다시 확인")
        expect(self.q("#inspection")).to_be_hidden()
        self.q("#corners button").nth(2).click()
        expect(self.q("#sightline")).to_contain_text("건물 가림 · 33689")

    def test_roof_plan_and_visibility(self):
        self.settings()
        self.q('[name="foreground"]').select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.page.reload()
        expect(self.q("#precision")).to_contain_text("LoD2.2")
        plan = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
        self.assertAlmostEqual(plan["latitude"], 51.997634, places=6)
        self.assertAlmostEqual(plan["longitude"], 4.367144, places=6)
        self.assertEqual(plan["elevationM"], 11.29)
        expect(self.q("#sightline")).to_contain_text("구도 일치")
        expect(self.q("#coverage")).to_contain_text("구도 후보 2곳")
        expect(self.q("#sightline")).to_contain_text("4.3661783°")
        self.q("#zoomSample").click()
        self.q("#roofMap .roof-sample").click()
        expect(self.q("#sightline")).to_contain_text("4.3661929°")
        self.q("#roofMinute").fill("900")
        expect(self.q("#coverage")).to_contain_text("구도 후보 0곳")
        expect(self.q("#sightline")).to_contain_text("4.3661929°")
        expect(self.q("#sightline")).not_to_contain_text("구도 일치")
        expect(self.q('[name="startTime"]')).to_have_value("15:00")
        self.q("#cameras button").nth(4).click()
        expect(self.q("#sightline")).to_contain_text("건물 가림 · 33690")
        self.q("#corners button").nth(2).click()
        self.q("#cameras button").last.click()
        expect(self.q("#coverage")).to_contain_text("자료 부족 121곳")
        expect(self.q("#sightline")).to_contain_text("26270 높이 없음")
        self.q("#corners button").last.click()
        expect(self.q("#inspection")).to_be_hidden()
        expect(self.q('[name="elevationM"]')).to_have_value("")
        self.assertIsNone(self.page.evaluate("localStorage.getItem('shootingPlan')"))

    def test_roof_blocked_moon_and_storage_failure(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.page.evaluate("""() => {
            Storage.prototype.setItem = () => { throw new Error("quota"); };
            Storage.prototype.removeItem = () => { throw new Error("quota"); };
        }""")
        self.q("[name=offsetXDeg]").fill("-3.6")
        self.q("[name=offsetYDeg]").fill("-0.8")
        self.q("#roofMinute").fill("860")
        expect(self.q("#result")).to_contain_text("저장하지 못했습니다")
        expect(self.q("#roofTime")).to_contain_text("14:20")
        expect(self.q("#sightline")).to_contain_text("천체 방향 건물 가림 · 33689")
        expect(self.q("#sightline")).not_to_contain_text("구도 일치")
        expect(self.q("#cameras button").first).to_have_attribute("title", "천체 방향 건물 가림 · 33689")
        expect(self.q("#coverage")).to_contain_text("구도 후보 0곳")
        self.q("[name=mode]").select_option("outline")
        expect(self.q("#sightline")).to_contain_text("중심 정렬")
        expect(self.q("#eye")).to_be_hidden()
        expect(self.q("#cameras button")).to_have_count(0)
        self.q("#corners button").last.click()
        expect(self.q("#inspection")).to_be_hidden()

    def test_roof_local_time_gap_and_fold(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.q("[name=date]").fill("2026-03-29")
        self.q("[name=startTime]").fill("02:30")
        expect(self.q("#sightline")).to_contain_text("지정한 현지 시각이 없습니다")
        expect(self.q("#coverage")).to_be_empty()
        self.q("[name=date]").fill("2026-10-25")
        expect(self.q("#roofMinute")).to_have_value("150")
        self.q("#roofMinute").fill("210")
        self.page.reload()
        expect(self.q("#roofTime")).to_contain_text("02:30 (두 번째)")
        self.q("#calculate").click()
        expect(self.q("#when")).to_have_text("02:30 (두 번째)")

    def test_moon_refraction_at_pin(self):
        self.settings()
        self.page.evaluate("""() => {
            const saved = JSON.parse(localStorage.shootingPlan);
            localStorage.shootingPlan = JSON.stringify({...saved, contactToleranceDeg: 3});
        }""")
        self.page.reload()
        self.q("[name=elevationM]").fill("200")
        self.q("[name=cameraM]").fill("50")
        self.q("[name=startTime]").fill("02:04")
        self.q("[name=offsetYDeg]").fill("0.25")
        self.q("[name=toleranceDeg]").fill("0.02")
        self.q("#calculate").click()
        expect(self.q("#refraction")).to_be_hidden()
        self.q("#fixCandidate").click()
        pin = self.q("#pinText").inner_text()
        ranges = self.q("#ranges").inner_text()
        self.q("#refraction summary").click()
        self.q("#refractionRule").select_option("lower")
        self.q("#compareRefraction").click()
        result = self.q("#refractionResult")
        expect(result).to_contain_text("≤ 0.02°")
        expect(result).to_contain_text("02:03:53–02:04:01")
        expect(result).to_contain_text("확인 구간 내 없음")
        expect(result).to_contain_text("일치 여부가 달라집니다")
        self.q("#airPressure").fill("0")
        expect(result).to_be_empty()
        self.q("#compareRefraction").click()
        expect(result).to_contain_text("보정 미확인")
        expect(result).not_to_contain_text("확인 구간 내 없음")
        self.assertEqual(self.q("#pinText").inner_text(), pin)
        self.assertEqual(self.q("#ranges").inner_text(), ranges)
        self.q("#forward").click()
        expect(result).to_be_empty()
        self.q("#unfix").click()
        expect(self.q("#refraction")).to_be_hidden()

    def test_m31_sky_at_pin(self):
        self.settings()
        self.q('[name="target"]').select_option("M31")
        self.q('[name="date"]').fill("2026-12-19")
        self.q('[name="startTime"]').fill("01:17")
        self.q('[name="toleranceDeg"]').fill("0.25")
        self.q('[name="focalLengthMm"]').fill("150")
        self.q("#calculate").click()
        expect(self.q("#m31Sky")).to_be_hidden()
        self.q("#fixCandidate").click()
        expect(self.q("#light")).to_contain_text("전경 기준")
        expect(self.q("#skyNow")).to_contain_text("지평선 아래")
        pin = self.q("#pinText").inner_text()
        original = self.q("#ranges").inner_text()
        toggle = self.q("#m31Sky button[aria-pressed]")
        toggle.click()
        expect(self.q("#skyPass")).to_contain_text("01:16–01:18")
        sun = self.q("#m31Sky [name=sun]")
        sun.fill("-90")
        excluded = self.q("#skyExcluded li")
        expect(excluded).to_contain_text("01:16–01:18")
        expect(excluded).to_contain_text("기하 정렬")
        expect(excluded).to_contain_text("태양 고도 초과")
        expect(self.q("#skyPass button")).to_have_count(0)
        sun.fill("-91")
        expect(self.q("#skyExcluded")).to_be_empty()
        expect(sun).to_have_attribute("aria-invalid", "true")
        expect(sun).to_have_accessible_description(re.compile(r"-91°.*-90°.*90°"))
        expect(self.q("#m31Sky [aria-invalid=true]")).to_have_count(1)
        self.assertEqual(self.q("#ranges").inner_text(), original)
        toggle.click()
        self.assertEqual(self.q("#pinText").inner_text(), pin)
        expect(self.q("#skyPass button")).to_have_text("01:16–01:18")
        sun.fill("-18")
        expect(sun).not_to_have_attribute("aria-invalid", "true")
        self.q("#skyPass button").click()
        expect(self.q("#when")).to_have_text("01:16")
        first = self.q("#skyNow").inner_text()
        first_sun = self.q("#skySun").inner_text()
        self.q("#dates summary").click()
        self.q("#dates [name=until]").fill("2026-12-20")
        self.q("#dates form button").first.click()
        self.q("#dayMap button").nth(1).click()
        expect(self.q("#when")).to_have_text("01:16")
        expect(self.q("#skyNow")).not_to_have_text(first, use_inner_text=True)
        expect(self.q("#skySun")).not_to_have_text(first_sun)
        self.q("#dayMap button").first.click()
        expect(self.q("#skyNow")).to_have_text(first, use_inner_text=True)
        expect(self.q("#skySun")).to_have_text(first_sun)
        self.q("#unfix").click()
        expect(self.q("#m31Sky")).to_be_hidden()

    def test_m31_outline_and_comparison(self):
        tile = "\n".join([",".join(["858.99"] * 256)] * 256)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q('[name="target"]').select_option("M31")
        self.q('[name="mode"]').select_option("outline")
        self.q('[name="date"]').fill("2026-12-19")
        self.q('[name="toleranceDeg"]').fill("0.25")
        for focal, state in [("330", "윤곽 잘림"), ("150", "일치")]:
            self.q('[name="focalLengthMm"]').fill(focal)
            self.open_map("fuji.html?lat=35.2958&lon=138.8255")
            self.q("#minute").fill("77")
            self.q("#grid button").nth(38).click()
            expect(self.q("#location")).to_contain_text(state)
            expect(self.q("#light")).to_contain_text("밤")
            expect(self.q("#skyNow")).to_contain_text("M31 중심과 각거리")
            if state == "일치":
                original = self.q("#windows").inner_text()
                self.q("#m31Sky [name=sun]").fill("-90")
                self.q("#m31Sky button[aria-pressed]").click()
                expect(self.q("#skyExcluded")).to_contain_text("태양 고도 초과")
                expect(self.q("#windows")).to_have_text(original)
                with self.page.expect_download() as download:
                    self.q("#saveCard").click()
                card = self.context.new_page()
                card.set_content(download.value.path().read_text(encoding="utf-8"))
                expect(card.get_by_text(original)).to_be_visible()
                expect(card.get_by_text("태양 고도 상한 (°) -90")).to_contain_text("태양 고도 초과")
                card.close()
            self.q("#add-site").click()
            self.q("#open-compare").click()
            expect(self.q(".comparison-details > p")).to_contain_text("전체 윤곽 판정")
            expect(self.q("#views strong")).to_have_text("01:17 · " + state)
            expect(self.q("#views .direction")).to_contain_text("태양 고도")
            self.q("#comparison header button").click()
            self.page.goto(self.root + "plan.html", wait_until="domcontentloaded")
            expect(self.q("[name=target]")).to_have_value("M31")

    def test_basin_distinguishes_first_block_and_earlier_gap(self):
        self.page.goto(self.root + "fuji.html", wait_until="domcontentloaded")
        self.q("#basin summary").click()
        view = self.q("#basin")
        expect(view.locator("svg")).to_have_count(2)
        expect(view).to_contain_text("전경 · 첫 가림 300 m / 해발 20 m")
        expect(view).to_contain_text("천체 중심 · 첫 가림 900 m / 해발 80 m")
        expect(view).to_contain_text("가림 표본 300 m → 이탈 330 m")
        expect(view).to_contain_text("가림 표본 900 m → 이탈 930 m")
        for index in [0, 1, 2, 3]:
            self.q("#ridge").select_option(index=index)
            expect(view).to_contain_text("가로 0~1500 m · 해발 0~107 m")
            if index == 0:
                expect(view).to_contain_text("전경 · 가림 없음")
        self.q("#missing").check()
        expect(view.locator("strong")).to_have_count(2)
        for line in view.locator("strong").all():
            expect(line).to_contain_text("최초 미확인")
        expect(view).not_to_contain_text("첫 가림")

    def test_fuji_form_labels_and_loading_status(self):
        self.settings()
        held = []
        self.page.route("https://cyberjapandata.gsi.go.jp/**", lambda route: held.append(route))
        try:
            self.page.goto(self.root + "fuji.html", wait_until="domcontentloaded")
            expect(self.q("#dates > summary")).to_have_text("여러 날짜와 촬영 방향")
            expect(self.q("#dates")).to_have_text("여러 날짜와 촬영 방향")
            expect(self.page.get_by_text("Details", exact=True)).to_be_hidden()
            expect(self.page.get_by_label("탐색 시간대")).to_be_visible()
            expect(self.q("#loadingState")).to_be_visible()
            expect(self.q("#loadingState")).to_contain_text("표본 77곳")
        finally:
            for route in held:
                route.abort()

    def test_second_saddle_stays_fixed_when_view_changes(self):
        tile = FLAT_DEM
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            plan.shape = {type:"line", source:"manual", index:0, rule:"fixed", percent:50, tie:"left",
                errorM:0, vertices:[[35.356,138.73,3600],[35.357,138.73,3300],[35.358,138.73,3700],
                [35.359,138.73,3700],[35.36,138.73,3300],[35.36,138.732,3750],[35.362,138.732,3500]]};
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html?lat=35.36&lon=138.85")
        rows = self.q("#suggestions > div")
        original = rows.all_text_contents()
        self.assertEqual(sum("동점" in text for text in original), 2)
        self.assertFalse(any("윤곽" in text for text in original))
        rows.nth(2).locator("button").click()
        self.q(".leaflet-control-zoom-in").click()
        self.q(".leaflet-control-zoom-out").click()
        self.q("#suggest").click()
        self.assertEqual(rows.all_text_contents(), original)
        saved = "JSON.parse(localStorage.shootingPlan).shape"
        fixed = self.page.evaluate(saved)
        self.assertEqual(fixed["vertices"][fixed["index"]], [35.36, 138.73, 3300])
        self.q("#grid button").nth(76).click()
        expect(self.q("#pinState")).to_contain_text("통과")
        self.q("#grid button").nth(38).click()
        expect(self.q("#pinState")).to_contain_text("가림")
        expect(self.q("#suggestions")).to_contain_text("윤곽 높은 곳")
        self.assertEqual(self.page.evaluate(saved), fixed)
        rows.nth(4).locator("button").click()
        self.assertEqual(self.page.evaluate(saved)["index"], 1)

    def test_sections_use_fixed_ridge_and_clear_on_missing_height(self):
        tile = FLAT_DEM
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            plan.shape = {type:"line", source:"manual", index:1, rule:"fixed", percent:50,
                          tie:"left", errorM:0, vertices:[[35.361,138.73,3776],[35.36,138.73,3650]]};
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html")
        self.q("#grid button").nth(17).click()
        panel = self.q("#inspection")
        panel.locator("summary").click()
        expect(panel).to_contain_text("선택점 해발 3650 m")
        expect(panel.locator("svg")).to_have_count(2)
        start = panel.inner_text()
        self.q("#minute").fill("41")
        self.assertNotEqual(start, panel.inner_text())
        expect(panel).to_contain_text("달 중심")
        self.q("#anchor").select_option("0")
        expect(panel).to_contain_text("선택점 해발 3776 m", timeout=20000)
        self.q("#vertex").select_option("0")
        self.q("#z").fill("")
        self.q("#z").blur()
        expect(self.q("#location")).to_contain_text("자료 부족", timeout=20000)
        expect(panel).to_be_hidden()
        expect(panel.locator("svg")).to_have_count(0)
        self.q("#undo").click()
        expect(panel).to_contain_text("선택점 해발 3776 m", timeout=20000)
        self.q("#clear").click()
        expect(panel).to_be_hidden()
        expect(panel.locator("svg")).to_have_count(0)

    def test_roof_view_direction_is_only_a_draft(self):
        self.settings()
        self.q('[name="foreground"]').select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.q("#roofPicker summary").click()
        self.q("#roofYaw").fill("90")
        self.q("#applyRoofView").click()
        expect(self.q("#directionDraft")).to_contain_text("서쪽에서 동쪽으로 촬영")
        expect(self.q("#directionState")).to_have_text("방향 제한 없음")
        self.q("#bearing").fill("72")
        self.q("#applyDirection").click()
        self.page.reload()
        expect(self.q("#directionState")).to_contain_text("72° ±5°")
        expect(self.q("#bearing")).to_have_value("72")

    def test_late_roof_restore_keeps_foreground_button_under_pointer(self):
        self.check_late_roof_restore()

    def test_late_roof_restore_after_scroll_reset(self):
        self.check_late_roof_restore(reset=True)

    def test_late_roof_restore_respects_wheel_input(self):
        self.check_late_roof_restore(reset=True, wheel=True)

    def check_late_roof_restore(self, *, reset=False, wheel=False):
        self.settings()
        self.q('[name="foreground"]').select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        pending = []
        self.page.route("**/roof-map.js", lambda route: pending.append(route))
        with self.page.expect_request("**/roof-map.js"):
            self.page.reload(wait_until="domcontentloaded")
        # 브라우저가 스크롤 위치를 자동 보정하지 않는 경우도 재현한다.
        self.page.add_style_tag(content="html, body { overflow-anchor: none }")
        expect(self.q("#pointList button").first).to_contain_text("3DBAG")
        edit = self.q("#editShape")
        edit.scroll_into_view_if_needed()
        before = edit.bounding_box()
        self.page.mouse.move(before["x"] + before["width"] / 2, before["y"] + before["height"] / 2)
        self.page.mouse.down()
        try:
            self.assertEqual(len(pending), 1)
            if wheel:
                edit.dispatch_event("wheel", {"deltaY": -120})
            if reset:
                # 지붕 모듈이 도착하기 전에 스크롤이 맨 위로 돌아간 상황
                self.page.evaluate("window.scrollTo(0, 0)")
            pending[0].continue_()
            expect(self.q("#precision")).to_contain_text("LoD2.2")
            if wheel:
                self.assertEqual(self.page.evaluate("window.scrollY"), 0)
            else:
                self.assertAlmostEqual(edit.bounding_box()["y"], before["y"], delta=1)
        finally:
            self.page.mouse.up()
        if wheel:
            expect(self.q("#roofs")).to_be_visible()
        else:
            expect(self.q("#directionState")).to_have_text("방향 제한 없음", timeout=READY_MS)

    def test_direction_saved_by_foreground_id(self):
        self.settings()
        self.q('[name="foreground"]').select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q("#pointList input").last.check()
        self.q("#editShape").click()
        self.q("#shootingDirection summary").click()
        self.q("#bearing").fill("72")
        self.q("#spread").fill("3")
        self.q("#applyDirection").click()
        self.settings()
        self.q("#earlier").click()
        self.page.reload()
        self.q("#editShape").click()
        expect(self.q("#directionState")).to_contain_text("72° ±3°")
        self.page.goto(self.root + "fuji.html?point=1")
        expect(self.q("#grid button").first).to_be_visible()
        expect(self.q("#directionState")).to_have_text("방향 제한 없음")

    def test_shooting_direction_at_delft_pin(self):
        self.settings()
        self.q('[name="foreground"]').select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.page.goto(self.root + "fuji.html")
        self.q("#sample").click()
        self.q("#period").select_option("840")
        self.q("#minute").fill("880")
        self.q("#shootingDirection summary").click()
        expect(self.q("#directionState")).to_have_text("방향 제한 없음")
        self.q("#grid button").nth(38).click()
        self.q("#usePin").click()
        self.q("#applyDirection").click()
        expect(self.q("#windows")).to_contain_text("최적 14:40")
        detail = self.q("#detail").inner_text()
        self.q("#orbit").fill("180")
        self.q("#useView").click()
        expect(self.q("#directionState")).to_contain_text("72.07")
        self.q("#applyDirection").click()
        expect(self.q("#location")).to_contain_text("방향 불일치 · 실제 방위 72.076°")
        expect(self.q("#windows")).to_be_empty()
        self.q("#clearDirection").click()
        expect(self.q("#windows")).to_contain_text("최적 14:40")
        expect(self.q("#detail")).to_have_text(detail)

    def test_secondary_foreground_choice_and_clear(self):
        self.settings()
        self.q('[name="foreground"]').select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.q("#addPoint").click()
        self.q('[name="foreground"]').select_option("mountain")
        self.q('[name="latitude"]').fill("51.99759")
        self.q('[name="longitude"]').fill("4.36713")
        self.q('[name="elevationM"]').fill("12")
        self.q("#pointList button").first.click()
        stored = json.loads(self.page.evaluate("localStorage.shootingPlan"))
        second = stored["options"]["points"][1]
        self.assertEqual((second["foreground"], second["latitude"], second["longitude"], second["elevationM"]),
                         ("mountain", 51.99759, 4.36713, 12))
        self.open_map("fuji.html?point=1")
        self.q("#sample").click()
        self.q("#period").select_option("840")
        self.q("#minute").fill("880")
        self.q("#grid button").nth(38).click()
        secondary = self.q("#secondaryPoint")
        expect(self.q("#secondaryPhoto")).to_be_visible()
        expect(secondary.locator("option")).to_have_count(2)
        expect(secondary.locator("option").last).to_have_attribute("value", "2")
        expect(secondary).to_have_value("")
        # 델프트 예제 적용은 A의 지붕 형상을 저장한다. 함께 담기 직전과 비교한다.
        before = self.page.evaluate("localStorage.shootingPlan")
        self.assertEqual(json.loads(before)["options"]["points"][1], second)
        secondary.select_option("2")
        expect(secondary).to_have_value("2")
        result = self.q("#secondaryResult")
        expect(result.locator('[data-part="a"]')).to_have_text("A #1 · 일치")
        expect(result.locator('[data-part="b"]')).to_have_text("B #2 · 통과")
        expect(result.locator('[data-part="together"]')).to_have_text("함께 통과")
        expect(self.q("#secondaryAMark")).to_be_visible()
        expect(self.q("#secondaryBMark")).to_be_visible()
        secondary.select_option("")
        expect(secondary).to_have_value("")
        expect(result).to_be_empty()
        expect(self.q("#secondaryAMark")).to_be_hidden()
        expect(self.q("#secondaryBMark")).to_be_hidden()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), before)

    def test_roof_outline_reference(self):
        self.settings()
        self.q('[name="foreground"]').select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.open_map("fuji.html")
        expect(self.q("#geometry")).to_have_value("point")
        self.q("#sample").click()
        self.q("#period").select_option("840")
        expect(self.q("#minute")).to_be_enabled()
        self.q("#minute").fill("880")
        self.q("#all").click()
        self.q('[aria-label^="촬영 표본 39 "]').click()
        expect(self.q("#sampleList option:checked")).to_contain_text("39번 · 일치")
        expect(self.q('[aria-label^="촬영 표본 39 "]')).to_have_attribute("aria-current", "true")
        expect(self.q("#location")).to_contain_text("일치")
        expect(self.q("#cell")).to_be_hidden(timeout=15000)
        expect(self.q("#windows")).to_contain_text("최적 14:40")
        expect(self.q("#inspection")).to_be_hidden()
        self.q("#scan").click()
        expect(self.q("#precision")).to_contain_text("최소 오차 14:40:")
        expect(self.q("#preview")).to_be_visible()
        self.q("#add-site").click()
        self.q("#open-compare").click()
        expect(self.q("#views canvas")).to_be_visible()
        expect(self.q("#views strong")).to_contain_text("14:40 · 일치")
        self.q("#comparison header button").click()
        self.q('[data-at="50"]').click()
        expect(self.q("#precision")).to_be_empty()
        self.q("#scan").click()
        expect(self.q("#precision")).to_contain_text("검사한 범위에서 일치 없음")
        expect(self.q("#location")).to_contain_text("불일치")
        expect(self.q("#detail")).to_contain_text("좌우 16.211°")
        expect(self.q("#windows button")).to_have_count(0)
        expect(self.q("#minute")).to_have_value("880")
        self.q("[name=tripodM]").fill("2")
        self.q("[name=tripodM]").press("Enter")
        expect(self.q("#clearance")).to_contain_text("카메라 해발 2.05 m")
        expect(self.q("#precision")).to_be_empty()
        expect(self.q("#minute")).to_have_value("880")
        expect(self.q("#rule")).to_have_value("position")
        self.q("#vertex").select_option("0")
        self.q("#z").fill("")
        self.q("#z").press("Tab")
        self.q("#rule").select_option("fixed")
        expect(self.q("#location")).to_contain_text("자료 부족")
        expect(self.q("#preview")).to_be_hidden()
        self.q("#undo").click()
        self.q("#undo").click()
        self.q("[name=moonCriterion]").select_option("lower")
        self.q("[name=contactToleranceDeg]").fill("0.04")
        self.q("[name=contactToleranceDeg]").press("Tab")
        self.page.goto(self.root + "plan.html", wait_until="domcontentloaded")
        self.open_map("fuji.html")
        expect(self.q("#rule")).to_have_value("position")
        expect(self.q("#source")).to_have_value("3dbag")
        expect(self.q("#percent")).to_have_value("50")
        expect(self.q("[name=moonCriterion]")).to_have_value("lower")
        expect(self.q("[name=contactToleranceDeg]")).to_have_value("0.04")

    def test_vertex_measurement_round_trip(self):
        self.settings()
        self.q('[name="foreground"]').select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.open_map("fuji.html")
        # 계산이 끝날 때까지 기다리지 않고 예제 클릭과 같은 이벤트에서 편집 가능 여부를 확인한다.
        self.q("#sample").evaluate("""button => button.addEventListener("click", () => {
            const vertex = document.querySelector("#vertex");
            vertex.focus();
            window.vertexFocused = document.activeElement === vertex;
        }, {once: true})""")
        self.q("#sample").click()
        self.assertTrue(self.page.evaluate("window.vertexFocused"), "윤곽 계산 중 꼭짓점 선택 불가")
        shape = "JSON.parse(localStorage.shootingPlan).shape"
        self.q("#vertex").select_option("0")
        self.q("#z").fill("11")
        self.q("#z").press("Tab")
        edited = self.page.evaluate(shape)
        self.assertEqual(edited["source"], "3dbag")
        self.assertEqual(edited["vertices"][0][2], 11)
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            const [a, b] = plan.shape.vertices;
            plan.shape = {...plan.shape, type: "line", vertices: [a, [b[0], b[1], 12], [a[0], a[1], null]],
                          rule: 'fixed', index: 2};
            delete plan.shape.vertexData;
            plan.options.points.find(p => p.active).shape = plan.shape;
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.page.reload(wait_until="commit")
        self.map_ready()
        self.q("#vertex").select_option("2")
        self.q("#measureKind").select_option("difference")
        self.q("#reference").select_option("0")
        self.q("#measured").fill("1.5")
        self.q("#accuracy").fill("0.03")
        self.q("#memo").fill("장식물 끝")
        self.q("#datum").select_option("unknown")
        expect(self.q("#applyHeight")).to_be_disabled()
        self.q("#datum").select_option("NAP")
        expect(self.q("#heightComparison")).to_contain_text("미확인 → 12.5 m")
        self.q("#applyHeight").click()
        saved = self.page.evaluate(shape)
        self.assertEqual([p[2] for p in saved["vertices"]], [11, 12, 12.5])
        self.assertEqual(saved["index"], 2)
        self.assertEqual(saved["vertexData"][1]["source"], "3dbag")
        for _ in range(2):
            self.page.reload(wait_until="commit")
            self.map_ready()
            self.q("#vertex").select_option("2")
            expect(self.q("#memo")).to_have_value("장식물 끝")
            expect(self.q("#accuracy")).to_have_value("0.03")
            self.assertEqual(self.page.evaluate(shape), saved)
        self.q("#removeHeight").click()
        cleared = self.page.evaluate(shape)
        self.assertIsNone(cleared["vertices"][2][2])
        self.assertEqual(cleared["vertexData"][:2], saved["vertexData"][:2])
        self.q("#vertex").select_option("1")
        self.q("#measureKind").select_option("difference")
        self.q("#reference").select_option("2")
        self.q("#measured").fill("-1")
        expect(self.q("#applyHeight")).to_be_disabled()
        self.q("#undo").click()
        self.assertEqual(self.page.evaluate(shape), saved)
        self.q("#measureKind").select_option("absolute")
        self.q("#unit").select_option("cm")
        self.q("#measured").fill("1320")
        self.q("#applyHeight").click()
        direct = self.page.evaluate(shape)
        self.assertEqual(direct["vertices"][1][2], 13.2)
        self.assertEqual(direct["vertexData"][1]["originalM"], 12)
        self.assertEqual(direct["vertexData"][1]["correction"]["unit"], "cm")
        self.assertEqual(direct["vertices"][2][2], 12.5)
        self.q("#removeHeight").click()
        self.assertEqual(self.page.evaluate(shape), saved)

    def test_saved_roof_keeps_chosen_corner_until_explicit_conversion(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.open_map("fuji.html")
        self.q("#sample").click()
        expect(self.q("#minute")).to_be_enabled()
        expect(self.q("#anchor")).to_have_value("")
        self.q("#anchor").select_option("2")
        expect(self.q("#summary")).to_contain_text("3번 꼭짓점 고정")
        plan = "JSON.parse(localStorage.shootingPlan)"
        shape = self.page.evaluate(plan)["shape"]
        self.assertEqual(shape["index"], 2)
        self.settings()
        expect(self.q("#shapeStatus")).to_contain_text("3번 꼭짓점 고정")
        expect(self.q("#shapeStatus")).to_contain_text("10.771 m")
        expect(self.q("#roofs")).to_be_hidden()
        self.q("[name=focalLengthMm]").fill("180")
        self.q("#calculate").click()
        self.map_ready()
        expect(self.q("#anchor")).to_have_value("2")
        expect(self.q("#summary")).to_contain_text("180 mm")
        self.q("#grid button").nth(38).click()
        expect(self.q("#location")).to_contain_text("전경 가림")
        expect(self.q("#detail")).to_contain_text("51.998184, 4.367776 / 10.771 m")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(37).click()
        expect(self.q("#detail")).to_contain_text("51.998184, 4.367776 / 10.771 m")
        expect(self.q("#anchor")).to_have_value("2")
        self.assertEqual(self.page.evaluate(plan)["shape"], shape)
        self.page.goto(self.root + "plan.html", wait_until="domcontentloaded")
        self.q("#pointSwitch summary").click()
        self.q("#usePoint").click()
        expect(self.q("#shapeNotice")).to_be_hidden()
        expect(self.q("#precision")).to_contain_text("LoD2.2")
        saved = self.page.evaluate(plan)
        self.assertNotIn("shape", saved)
        self.assertEqual([saved["latitude"], saved["longitude"], saved["elevationM"]], shape["vertices"][2])

    def test_roof_change_rule_during_period_switch(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.open_map("fuji.html")
        self.q("#sample").click()
        expect(self.q("#minute")).to_be_enabled()
        self.q("#grid button").nth(38).click()
        self.page.evaluate("""() => {
            const period = document.querySelector("#period");
            period.value = "840";
            period.dispatchEvent(new Event("change"));
            const rule = document.querySelector("[name=moonCriterion]");
            rule.value = "lower";
            rule.dispatchEvent(new Event("change"));
        }""")
        expect(self.q("#minute")).to_be_enabled()
        expect(self.q("#minute")).to_have_value("840")
        expect(self.q("#grid button").nth(38)).to_have_attribute("aria-pressed", "true")
        expect(self.q("#detail")).to_contain_text("아래 가장자리 접촉")
        expect(self.q("#summary")).not_to_contain_text("계산할 수 없습니다")

    def test_courtyard_first_edge_requires_new_pin(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.page.evaluate("""() => {
            const p = JSON.parse(localStorage.shootingPlan);
            p.shape = {type:"area", source:"manual", rule:"fixed", index:0, percent:50,
                tie:"left", errorM:0, vertices:[[-20,-20],[-20,20],[20,20],[20,-20]].map(([y,x]) =>
                [p.latitude+y/111195, p.longitude+x/(111195*Math.cos(p.latitude*Math.PI/180)), 12])};
            p.options.points.find(q => q.active).shape = p.shape;
            localStorage.shootingPlan = JSON.stringify(p);
        }""")
        self.open_map("fuji.html")
        area = self.q("#shapeMap")
        box = area.bounding_box()

        def place(x, y):
            area.click(position={"x": box["width"] / 2 + x, "y": box["height"] / 2 + y})
            self.map_ready()

        self.q("#pickPin").click()
        place(0, 27)
        saved = "JSON.parse(localStorage.shootingPlan).shape"
        self.assertIn("pin", self.page.evaluate(saved))
        for order in [[(-27, 27), (27, 27), (27, -27)], [(-27, 27), (27, -27), (27, 27)]]:
            with self.subTest(edge=order):
                self.q("#addHole").click()
                for dx, dy in order:
                    place(dx, dy)
                self.assertTrue(self.page.evaluate(saved).get("needsReselection"))
                self.q("#undo").click()
                place(*order[-1])
                self.assertTrue(self.page.evaluate(saved).get("needsReselection"))
                self.assertNotIn("pin", self.page.evaluate(saved))
            for _ in range(3):
                self.q("#undo").click()
            self.map_ready()
            self.assertIn("pin", self.page.evaluate(saved))
        self.q("#addHole").click()
        for dx, dy in [(-27, 27), (27, 27), (27, -27), (-27, -27)]:
            place(dx, dy)
        self.assertTrue(self.page.evaluate(saved).get("needsReselection"))
        self.assertNotIn("pin", self.page.evaluate(saved))

    def test_legacy_line_exclusion_survives_reopen(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.page.evaluate("""() => {
            const p = JSON.parse(localStorage.shootingPlan);
            p.shape = {type:"line", rule:"position", percent:30,
                vertices:[[p.latitude,p.longitude,10],[p.latitude+0.0001,p.longitude+0.0001,12]]};
            p.options.points.find(q => q.active).shape = p.shape;
            localStorage.shootingPlan = JSON.stringify(p);
        }""")
        self.open_map("fuji.html")
        self.q("#edge").select_option("0")
        self.q("#toggleEdge").click()
        self.map_ready()
        self.settings()
        expect(self.q("#shapeStatus")).to_contain_text("제외한 변 1개")
        self.assertEqual(self.page.evaluate("JSON.parse(localStorage.shootingPlan).shape.percent"), 30)

    def test_courtyard_pin_and_separate_part_round_trip(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            const { latitude, longitude } = plan;
            const east = 111195 * Math.cos(latitude * Math.PI / 180);
            plan.shape = {type: "area", source: "manual", rule: "fixed", index: -1,
                tie: "left", percent: 50, errorM: 0, pin: [latitude, longitude, 12],
                vertices: [[-20,-20], [-20,20], [20,20], [20,-20]].map(([y,x]) =>
                    [latitude + y / 111195, longitude + x / east, 12])};
            plan.options.points.find(p => p.active).shape = plan.shape;
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html")
        saved = "JSON.parse(localStorage.shootingPlan).shape"
        area = self.q("#shapeMap")

        def click_map(x, y):
            box = area.bounding_box()
            area.click(position={"x": box["width"] / 2 + x, "y": box["height"] / 2 + y})
            self.map_ready()

        self.q("#addHole").click()
        for dx, dy in [(-27, 27), (27, 27), (27, -27), (-27, -27)]:
            click_map(dx, dy)
        self.page.reload()
        self.map_ready()
        self.assertTrue(self.page.evaluate(saved)["needsReselection"])
        self.q("#pickPin").click()
        click_map(0, 0)
        expect(self.q("#drawingHint")).to_contain_text("선택할 수 없습니다")
        self.assertNotIn("pin", self.page.evaluate(saved))
        click_map(-27, 0)
        self.q("#fixSegment").click()
        self.map_ready()
        self.page.reload()
        self.map_ready()
        expect(self.q("#edge")).to_have_value("7")
        fixed = self.page.evaluate(saved)
        self.assertNotIn("needsReselection", fixed)
        self.assertEqual(fixed["segment"]["end"], 4)
        self.q("#toggleEdge").click()
        self.map_ready()
        self.assertTrue(self.page.evaluate(saved)["needsReselection"])
        self.q("#undo").click()
        self.map_ready()
        self.assertEqual(self.page.evaluate(saved), fixed)
        self.q("#toggleEdge").click()
        self.map_ready()
        self.q("#addPart").click()
        for dx, dy in [(160, 40), (220, 40), (220, -40), (160, -40)]:
            click_map(dx, dy)
        self.settings()
        self.q("#planFiles summary").click()
        with self.page.expect_download() as download:
            self.q("#exportPlan").click()
        data = json.loads(download.value.path().read_bytes())
        shape = data["plan"]["options"]["points"][0]["shape"]
        self.assertEqual(shape["paths"], [{"role": "outer", "start": 0}, {"role": "hole", "start": 4},
                                          {"role": "part", "start": 8}])
        self.assertEqual(shape["excludedEdges"], [7])
        device = self.browser.new_context()
        self.addCleanup(device.close)
        device.route("**/*", self.intercept)
        page = device.new_page()
        page.goto(self.root + "plan.html")
        q = page.locator
        q("#planFiles summary").click()
        q("#planFile").set_input_files(download.value.path())
        q("#applyPlan").click()
        expect(q("#shapeStatus")).to_contain_text("다시 선택")
        page.goto(self.root + "fuji.html")
        expect(q("#minute")).to_be_enabled(timeout=READY_MS)
        q("#pathSelect").select_option("2")
        self.assertEqual(q("#edge option").all_text_contents()[1:],
                         ["9번 ↔ 10번", "10번 ↔ 11번", "11번 ↔ 12번", "12번 ↔ 9번"])
        q("#pathSelect").select_option("1")
        q("#edge").select_option("7")
        expect(q("#fixSegment")).to_be_disabled()

    def test_boundary_edits_keep_fixed_vertex(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.open_map("fuji.html")
        saved = "JSON.parse(localStorage.shootingPlan).shape"
        self.q("#geometry").select_option("area")
        self.assertIsNone(self.page.evaluate(saved))
        self.q("#sample").click()
        self.q("#anchor").select_option("2")
        original = self.page.evaluate(saved)
        self.q("#edge").select_option("0")
        self.q("#insertVertex").click()
        inserted = self.page.evaluate(saved)
        self.assertEqual(inserted["index"], 3)
        self.assertEqual(inserted["vertices"][1], [
            (a + b) / 2 for a, b in zip(*original["vertices"][:2])
        ])
        self.q("#vertex").select_option("2")
        self.q("#deleteVertex").click()
        self.page.reload(wait_until="commit")
        self.map_ready()
        expect(self.q("#anchor")).to_have_value("2")
        edited = self.page.evaluate(saved)
        self.assertEqual(edited["vertices"][2:], original["vertices"][2:])
        self.assertEqual(edited["vertexData"][2:], original["vertexData"][2:])
        self.q("#vertex").select_option("2")
        self.q("#deleteVertex").click()
        self.q("#replacement").select_option("1")
        self.q("#cancelDelete").click()
        self.assertEqual(self.page.evaluate(saved), edited)
        self.q("#deleteVertex").click()
        self.q("#replacement").select_option("1")
        self.q("#confirmDelete").click()
        expect(self.q("#anchor")).to_have_value("1")
        self.q("#undo").click()
        self.assertEqual(self.page.evaluate(saved), edited)
        self.q("#edge").select_option("4")
        self.q("#insertVertex").click()
        self.assertEqual(self.page.evaluate(saved)["vertices"][:-1], edited["vertices"])
        self.q("#undo").click()
        self.q("#grid button").nth(38).click()
        expect(self.q("#detail")).to_contain_text("51.998184, 4.367776 / 10.771 m")
        self.q("#edge").select_option("2")
        self.q("#fixSegment").click()
        point = self.page.evaluate(saved)["segment"]["point"]
        self.q("#edge").select_option("0")
        self.q("#insertVertex").click()
        segment = self.page.evaluate(saved)["segment"]
        self.assertEqual((segment["start"], segment["end"]), (3, 4))
        self.assertEqual(segment["point"], point)
        self.q("#insertVertex").click()
        split = self.page.evaluate(saved)
        self.assertEqual((split["rule"], split["index"], split["pin"]), ("fixed", -1, point))

    def test_crossing_boundary_stays_out_of_plan(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            plan.shape = {type:"line", source:"manual", index:1, rule:"fixed", percent:50,
                          tie:"left", errorM:0, vertices:[[51.998,4.367,11],[51.999,4.368,12],
                          [51.998,4.368,13],[51.999,4.367,14]]};
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html")
        before = self.page.evaluate("localStorage.shootingPlan")
        self.q("#geometry").select_option("area")
        expect(self.q("#drawingHint")).to_contain_text("교차")
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), before)
        self.q("#undo").click()
        expect(self.q("#geometry")).to_have_value("line")
        expect(self.q("#anchor")).to_have_value("1")

    def test_independent_ridge_and_roof_references(self):
        tile = ",".join(["858.99"] * 65536)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#searchMode").select_option("each")
        checks = self.q("#pointList input")
        checks.first.uncheck()
        self.q("#addPoint").click()
        checks.last.check()
        self.q("#editShape").click()
        self.map_ready()
        self.q("#geometry").select_option("line")
        self.q("#source").select_option("manual")
        for x in (250, 500):
            self.q("#shapeMap").click(position={"x": x, "y": 120})
            expect(self.q("#drawing")).to_have_js_property("inert", False)
        self.q("#rule").select_option("highest")
        expect(self.q("#rule")).to_have_value("highest")
        self.settings()
        self.q("#pointList button").first.click()
        self.q("#addPoint").click()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        checks.last.check()
        self.q("#editShape").click()
        self.map_ready()
        self.q("#sample").click()
        self.q("#anchor").select_option("1")
        saved = "JSON.parse(localStorage.shootingPlan).options.points"
        original = self.page.evaluate(saved)
        self.assertEqual(original[2]["shape"]["index"], 1)
        self.settings()
        self.q("#pointList button").nth(1).click()
        self.q("#editShape").click()
        self.map_ready()
        self.q("#percent").fill("30")
        self.q("#percent").press("Tab")
        expect(self.q("#summary")).to_contain_text("30%", timeout=15000)
        self.settings()
        self.q("#later").click()
        self.page.reload()
        before = self.page.evaluate(saved)
        self.assertEqual(before[:2], [original[0], original[2]])
        self.assertEqual(before[2]["shape"]["rule"], "position")
        self.assertEqual(before[2]["shape"]["percent"], 30)
        self.q("#removePoint").click()
        self.q("#undoPoint").click()
        self.assertEqual(self.page.evaluate(saved), before)
        self.q("#calculate").click()
        expect(self.q("#forecast")).to_be_hidden()
        expect(self.q("#problem")).to_contain_text("단일 지점만")
        links = self.q("#shapeResults a")
        expect(links).to_have_count(2)
        links.first.click()
        self.map_ready()
        expect(self.q("#anchor")).to_have_value("1")
        expect(self.q("#summary")).to_contain_text("2번 꼭짓점 고정")
        self.settings()
        self.q("#addPoint").click()
        self.q("#pointSwitch summary").click()
        self.q("#usePoint").click()
        expect(self.q("#shapeNotice")).to_be_hidden()
        after = self.page.evaluate(saved)
        self.assertEqual(after[:3], before)
        self.assertNotIn("shape", after[3])
        # 선택하지 않은 전경은 지도를 만들지 않고 안내 문구로 로딩이 끝난다.
        self.page.goto(self.root + "fuji.html?point=1", wait_until="commit")
        expect(self.q("#summary")).to_contain_text("체크하지 않은", timeout=READY_MS)

    def test_ridge_edit_and_restore(self):
        tile = FLAT_DEM
        self.page.add_init_script("window.__dem5aReal = true")
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.open_map("fuji.html")
        self.q("#geometry").select_option("line")
        self.q("#source").select_option("manual")
        area = self.q("#shapeMap")
        for x in (250, 500):
            area.click(position={"x": x, "y": 120})
            expect(self.q("#drawing")).to_have_js_property("inert", False)
        self.q("#vertex").select_option("1")
        self.q("#z").fill("3500")
        self.q("#z").press("Tab")
        shape = "JSON.parse(localStorage.shootingPlan).shape"
        before = self.page.evaluate(shape)
        self.assertEqual(before["vertices"][1][2], 3500)
        area.click(position={"x": 450, "y": 60})
        self.assertNotEqual(self.page.evaluate(shape), before)
        self.q("#undo").click()
        pending = []
        pattern = "**/dem5a_png/**"
        self.page.route(pattern, lambda route: pending.append(route))
        try:
            with self.page.expect_request(pattern):
                self.page.reload()
            self.assertTrue(self.q("#geometry").is_disabled())
            self.assertTrue(self.q("#sample").is_disabled())
        finally:
            self.page.unroute(pattern)
            for route in pending:
                route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"})
        expect(self.q("#drawing")).to_be_visible()
        expect(self.q("#geometry")).to_be_enabled()
        expect(self.q("#geometry")).to_have_value("line")
        self.assertEqual(self.page.evaluate(shape), before)
        self.q("#geometry").select_option("point")
        self.assertIsNone(self.page.evaluate(shape))

    def test_point_after_saved_dem_outline(self):
        cells = ["858.99"] * 65536
        cells[179 * 256 + 56] = "3776"  # 기본 전경점이 속한 Z11 셀
        tile = dem_tile(cells)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            plan.shape = {type:"line", source:"dem", index:0, rule:"highest", percent:50,
                          tie:"left", errorM:0, vertices:[[35.36,138.73,3776],[35.361,138.73,858.99]]};
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html")
        self.q("#geometry").select_option("point")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).click()
        expect(self.q("#location")).to_contain_text("자료 부족")
        expect(self.q("#windows button")).to_have_count(0)
        expect(self.q("#detail")).to_contain_text("전경과 같은 표고 셀")

    def test_full_date_contact_returns_to_exact_second(self):
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("[name=offsetXDeg]").fill("0.0865")
        self.q("[name=offsetYDeg]").fill("1.961")
        self.q("[name=toleranceDeg]").fill("0.02")
        self.open_map("fuji.html")
        self.q("#grid button").nth(17).click()
        self.q("#checkDates").click()
        result = self.q("#dateWindows")
        expect(result).to_contain_text("최적 00:41:31", timeout=60000)
        result.get_by_text("시작 00:41:25").click()
        expect(self.q("output[for=minute]")).to_have_text("00:41:25")
        expect(self.q("#detail")).to_contain_text("2026-12-20 00:41:25")
        self.q("#grid button").nth(18).click()
        expect(result).to_be_empty()

    def test_fuji_moon_between_minutes(self):
        tile = FLAT_DEM
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("[name=offsetXDeg]").fill("0.0865")
        self.q("[name=offsetYDeg]").fill("1.961")
        self.q("[name=toleranceDeg]").fill("0.02")
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).click()
        self.q("#add-site").click()
        plan = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
        self.assertEqual([plan["latitude"], plan["longitude"], plan["elevationM"]], [35.36, 138.73, 3776])
        expect(self.q("#windows button")).to_have_count(0)
        self.q("#scan").click()
        result = self.q("#precision")
        expect(result).to_contain_text("시작 00:41:25 · 최소 오차 00:41:31 · 종료 00:41:37")
        sequence = self.q("#sequence")
        expect(sequence).to_contain_text("00:41:25–00:41:33")
        expect(sequence).to_contain_text("00:41:25–00:41:29 · 전체 일치")
        self.q("#duration").fill("2")
        self.q("#shots").fill("3")
        self.q("#shot-spacing").fill("4")
        self.q("#start-second").fill("28")
        self.q("#shutter button").click()
        expect(sequence).to_contain_text("00:41:25–00:41:27")
        expect(sequence).to_contain_text("2장 00:41:32–00:41:34 · 전체 일치")
        expect(sequence).to_contain_text("3장 00:41:36–00:41:38 · 일부 일치 · 확인된 일치 1초")
        expect(sequence.locator("b")).to_contain_text("3번째")
        self.assertLess(sequence.locator("b").bounding_box()["y"],
                        sequence.locator(".photo").bounding_box()["y"])
        expect(self.q("#sequence .gap")).to_have_count(2)
        expect(self.q("#sequence .photo canvas")).to_be_visible()
        expect(self.q("#minute")).to_have_value("41")
        self.q("#shot-spacing").fill("1")
        self.q("#shutter button").click()
        expect(sequence).to_contain_text("노출 시간 이상")
        expect(self.q("#sequence canvas")).to_have_count(0)
        self.q("#shot-spacing").fill("4")
        self.q("[name=tripodM]").fill("5")
        self.q("[name=tripodM]").press("Enter")
        expect(result).to_be_empty()
        expect(self.q("#burst")).to_be_hidden()
        expect(sequence).to_be_empty()
        expect(self.q("#minute")).to_have_value("41")
        expect(self.q("#location")).to_contain_text("35.349497°, 138.852756°")
        self.assertEqual(self.page.evaluate("JSON.parse(localStorage.shootingPlan)"), plan)
        self.q("#open-compare").click()
        direction = self.q("#views .direction").first
        expect(direction).to_contain_text("카메라 해발 863.99 m")
        expect(direction).to_contain_text("전경 방위 275.998° / 고도 14.496°")
        self.q("#comparison header button").click()
        self.q("#scan").click()
        expect(result).to_contain_text("시작 00:41:30 · 최소 오차 00:41:34 · 종료 00:41:39")
        self.q("#period").select_option("120")
        self.map_ready()
        self.q("#scan").click()
        expect(result).to_contain_text("00:00:00–03:59:59")
        self.assertEqual(result.inner_text().count("시작"), 1)
        self.q("[name=moonCriterion]").select_option("disk")
        expect(result).to_be_empty()
        self.q("#scan").click()
        expect(result).to_contain_text("02:00:00–03:59:59")
        self.q("[name=errorM]").fill("12")
        self.q("[name=errorM]").press("Enter")
        expect(result).to_be_empty()
        self.q("#scan").click()
        expect(result).to_contain_text("02:00:00–03:59:59")
        self.q("#grid button").nth(18).click()
        expect(result).to_be_empty()

    def test_moon_scan_partial_boundary(self):
        tile = FLAT_DEM
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("[name=focalLengthMm]").fill("20")
        self.q("[name=offsetXDeg]").fill("11.11651")
        self.q("[name=offsetYDeg]").fill("-13.02100")
        self.q("[name=toleranceDeg]").fill("0.025")
        self.open_map("fuji.html")
        self.q("#grid button").nth(17).click()
        self.q("#scan").click()
        result = self.q("#precision")
        expect(result).to_contain_text("마지막 일치 01:59:59 · 종료 미확인")
        self.q("#period").select_option("120")
        self.map_ready()
        self.q("#scan").click()
        expect(result).to_contain_text("시작 01:59:53 · 최소 오차 02:00:00 · 종료 02:00:07")
        self.assertEqual(result.inner_text().count("시작"), 1)
        expect(result).not_to_contain_text("종료 미확인")

    def test_fuji_moon_criteria(self):
        tile = dem_tile(["860.59"] * 65536)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("[name=offsetYDeg]").fill("0")
        self.q("[name=toleranceDeg]").fill("4")
        self.open_map("fuji.html?lat=35.349496605&lon=138.852756342&contactToleranceDeg=3")
        self.q("#minute").fill("41")
        point = self.q("#grid button").nth(38)
        point.click()
        self.q("#add-site").click()
        for criterion in ("center", "disk", "lower"):
            self.q("[name=moonCriterion]").select_option(criterion)
            state = "일치" if criterion == "center" else "불일치"
            expect(point).to_have_attribute("class", "match" if criterion == "center" else "")
            expect(self.q("#location")).to_contain_text(" · " + state)
            expect(self.q("#detail")).to_contain_text("원반 분리")
            expect(self.q("#windows button")).to_have_count(1 if criterion == "center" else 0)
            self.q("#open-compare").click()
            expect(self.q("#views strong")).to_have_text("00:41 · " + state)
            expect(self.q("#views .error")).to_contain_text("중심 각거리 2.0693°")
            self.q("#comparison header button").click()
        expect(self.q("[name=contactToleranceDeg]")).to_have_value("0.02")
        expect(self.q("#minute")).to_have_value("41")

    def test_fuji_survey_center_and_late_response(self):
        self.settings()
        self.page.evaluate("""() => {
            L.Map.addInitHook(function() { window.mapView = this; });
            window.requests = 0;
            const tile = Array(256).fill(Array(256).fill("858.99").join(",")).join("\\n");
            window.fetch = async url => {
                requests++;
                if (String(url).includes("dem5a_png")) return {ok:false, status:404, text:async () => ""};
                if (window.pending) await pending;
                return {ok:true, status:200, text:async () => tile};
            };
        }""")
        self.q("#calculate").click()
        self.q("#clock").fill("41")
        self.q("#planSummary > summary").click()
        summary = self.q("#summary").inner_text()
        self.page.evaluate("""() => {
            mapView.fire("click", {latlng:L.latLng(35.338,138.600)});
            mapView.setView([35.34,138.63],14);
        }""")
        self.q("#terrain").click()
        self.q("#usePin").click()
        expect(self.q("#geo .survey-area")).to_be_visible()
        expect(self.q("#geo")).to_contain_text("35.338000, 138.600000")
        self.assertEqual(self.page.evaluate("requests"), 0)
        self.q("#runSurvey").click()
        sites = self.q("#geo .sample")
        expect(sites).to_have_count(77)
        expect(sites.nth(38)).to_have_attribute("aria-pressed", "true")
        for i, east, north in [(0, -1250, 750), (38, 0, 0), (76, 1250, -750)]:
            lat, lon = map(float, sites.nth(i).get_attribute("title").split(" · ")[1].split(", "))
            self.assertAlmostEqual((lat - 35.338) * 111195, north, delta=0.1)
            self.assertAlmostEqual((lon - 138.6) * 111195 * math.cos(math.radians(35.338)), east, delta=0.1)

        # 앞서 읽은 고정 핀의 타일과 다른 열을 요청해야 캐시 적중으로 검사가 끝나지 않는다.
        self.q("#survey [name=lon]").fill("139")
        self.page.evaluate("() => { window.pending = new Promise(r => window.release = r); }")
        self.q("#runSurvey").click()
        expect(self.q("#sampleInfo")).to_contain_text("표고를 읽는 중")
        self.page.evaluate("""() => {
            window.pending = null;
            mapView.panTo([35.34,138.63], {animate:false});
        }""")
        expect(self.q("#survey [name=lat]")).to_have_value("35.338")
        expect(self.q("#survey [name=lon]")).to_have_value("139")
        self.q("#useView").click()
        self.q("#runSurvey").click()
        expect(sites.nth(38)).to_have_attribute("title", re.compile("00:41 · 35.340000, 138.630000"))
        self.page.evaluate("() => { release(); return new Promise(requestAnimationFrame); }")
        expect(sites.nth(38)).to_have_attribute("title", re.compile("00:41 · 35.340000, 138.630000"))
        expect(self.q("#pinText")).to_contain_text("35.338000, 138.600000")
        expect(self.q("#summary")).to_have_text(summary)
        self.q("#survey [name=lat]").fill("91")
        expect(self.q("#runSurvey")).to_be_disabled()
        expect(self.q("#areaHint")).to_contain_text("-90~90°")
        expect(self.q("#areaHint")).to_contain_text("-180~180°")
        expect(sites).to_have_count(0)
        expect(self.q("#geo .survey-area")).to_have_count(0)

    def test_keyboard_second_photo_cancel_at_double_text(self):
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.settings()
        self.open_map("fuji.html")
        self.page.add_style_tag(content="html { font-size: 200%; filter: grayscale(1) }")
        key = self.page.keyboard.press
        clock = self.q("#minute-offset")
        clock.press("ControlOrMeta+a")
        self.page.keyboard.type("41")
        key("Enter")
        expect(self.q("#minute")).to_have_value("41")
        dots = self.q("#grid button")
        dots.first.press("ArrowDown")
        for _ in range(6):
            key("ArrowRight")
        key("Enter")
        expect(self.q("#sampleList option:checked")).to_contain_text("18번 · 일치")
        self.q("#add-site").press("Enter")
        self.q("#sampleList").press("ArrowDown")
        expect(dots.nth(18)).to_have_attribute("aria-pressed", "true")
        expect(self.q("#sampleInfo")).to_contain_text("고정 2행 8열")
        self.q("#add-site").press("Enter")
        before = self.page.evaluate("localStorage.shootingPlan")
        pins = self.q("#saved-sites").inner_text()
        expect(self.q("#open-compare")).to_be_focused()
        key("Enter")
        self.q("#compare-minute").press("ArrowRight")
        expect(self.q("#compare-minute-offset")).to_have_value("42")
        self.q("#compare-minute-back").press("Enter")
        expect(self.q("#compare-minute")).to_have_value("41")
        self.q(".placement select").first.press("ArrowDown")
        expect(self.q("#views h3").last).to_contain_text("편집 기준")
        self.q(".placement [name=action]").press("ArrowDown")
        self.q("#pickX").press("ArrowUp")
        expect(self.q("#pickX")).to_have_value("51")
        self.q("#pickPoint").press("Enter")
        expect(self.q("#views article").last.locator(".pick-marker")).to_be_visible()
        self.q('.placement [aria-label="오른쪽"]').press("Space")
        expect(self.q(".placement [name=x]")).to_have_value("0.01")
        for selector in ("#comparison", ".comparison-details", ".placement", "#samplePicker", "#grid"):
            self.assertTrue(self.q(selector).evaluate("el => el.scrollWidth <= el.clientWidth + 1"), selector)
        self.q(".placement [name=cancel]").press("Enter")
        expect(self.q("#open-compare")).to_be_focused()
        for state in ("true", "false"):
            self.q("button.night").press("Enter")
            expect(self.q("button.night")).to_have_attribute("aria-pressed", state)
            expect(dots.nth(18)).to_have_attribute("aria-pressed", "true")
            expect(self.q("#minute")).to_have_value("41")
            self.assertEqual(self.q("#saved-sites").inner_text(), pins)
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), before)
        self.q("#open-compare").press("Enter")
        expect(self.q(".placement [name=x]")).to_have_value("0")
        key("Escape")
        expect(self.q("#open-compare")).to_be_focused()

    def test_photo_moon_draft(self):
        tile = FLAT_DEM
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.settings()
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        for i in (17, 18):
            self.q("#grid button").nth(i).click()
            self.q("#add-site").click()
        pins = self.q("#saved-sites").inner_text()
        before = self.page.evaluate("localStorage.shootingPlan")
        self.q("#open-compare").click()
        marker = self.q("#views .photo i").first
        actual = marker.get_attribute("style")
        self.q(".placement [name=preset]").select_option("touch")
        self.assertAlmostEqual(float(self.q(".placement [name=y]").input_value()), 0.27, delta=0.02)
        self.assertEqual(marker.get_attribute("style"), actual)
        self.q("#compare-minute").press("ArrowRight")
        expect(self.q("#compare-minute")).to_have_value("42")
        self.page.get_by_role("combobox", name="편집 기준", exact=True).select_option(index=1)
        expect(self.q("#views h3").last).to_contain_text("편집 기준")
        self.q('.placement [aria-label="오른쪽"]').press("Space")
        expect(self.q(".placement [name=x]")).to_have_value("0.01")
        self.q(".placement [name=cancel]").press("Enter")
        expect(self.q("#open-compare")).to_be_focused()
        self.assertEqual(self.q("#saved-sites").inner_text(), pins)
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), before)
        expect(self.q("#minute")).to_have_value("41")
        self.q("#open-compare").click()
        expect(self.q(".placement [name=x]")).to_have_value("0")
        self.page.keyboard.press("Escape")
        expect(self.q("#open-compare")).to_be_focused()
        self.q("#open-compare").press("Enter")
        self.q("#views .photo").last.click(position={"x": 210, "y": 80})
        self.assertGreater(float(self.q(".placement [name=x]").input_value()), 0)
        self.q(".placement [name=unit]").select_option("diameter")
        self.q(".placement [name=gap]").fill("0.25")
        expect(self.q(".placement [name=toleranceYDeg]")).to_be_hidden()
        self.q(".placement [data-axes]").select_option("split")
        expect(self.q(".placement [name=toleranceYDeg]")).to_be_visible()
        self.q(".placement [name=toleranceYDeg]").fill("0.02")
        self.q(".placement [type=submit]").click()
        saved = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
        self.assertEqual(saved["options"], json.loads(before)["options"])
        self.assertEqual(saved["placement"]["gap"], 0.25)
        self.q("#comparison header button").click()
        self.assertEqual(self.q("#saved-sites").inner_text(), pins)
        self.q("#open-compare").click()
        expect(self.q(".placement [name=unit]")).to_have_value("diameter")
        expect(self.q(".placement [name=gap]")).to_have_value("0.25")
        expect(self.q(".placement [name=toleranceYDeg]")).to_have_value("0.02")
        expect(self.q(".placement [name=center]")).to_have_value("0.2")

    def test_fuji_rejects_invalid_archive_without_changing_survey(self):
        self.settings()
        self.q("#calculate").click()
        self.q("#terrain").click()
        self.q("#fujiData summary").click()
        expect(self.q("#downloadPack")).to_be_hidden()
        self.q("#packFile").set_input_files(
            {"name": "invalid.zip", "mimeType": "application/zip", "buffer": b"PK"})
        expect(self.q("#packStatus")).to_contain_text("파일 크기")
        expect(self.q("#fujiData summary")).to_contain_text("GSI")
        expect(self.q("#packZones")).to_be_hidden()
        expect(self.q("#switchPack")).to_be_hidden()

    @unittest.skipUnless(os.environ.get("FUJI_PACK_ZIP"), "후지산 v1.0.0 ZIP 경로가 필요합니다")
    def test_fuji_pack_across_maps(self):
        self.settings()
        self.q("#calculate").click()
        self.q("#terrain").click()
        self.q("#fujiData summary").click()
        self.q("#packFile").set_input_files(os.environ["FUJI_PACK_ZIP"])
        expect(self.q("#packStatus")).to_contain_text("저장됨", timeout=READY_MS)
        expect(self.q("#packZones button")).to_have_count(4)
        self.q("#packZones button").nth(2).click()
        self.q("#runSurvey").click()
        expect(self.q("#geo .sample")).to_have_count(77, timeout=READY_MS)
        expect(self.q("#sampleInfo")).to_contain_text("Z15")
        self.q("#clock").fill("41")
        self.q("#geo .sample").nth(17).click()
        expect(self.q("#sampleInfo")).to_contain_text("855.60")
        samples = self.q("#geo .sample")
        expect(samples.nth(17)).to_have_attribute("data-state", "missing")
        expect(self.q("#sampleInfo")).to_contain_text("#209964 높이 누락")
        expect(self.q("#geo .sample[data-state=passed]")).to_have_count(0)
        self.q("#packZones button").nth(3).click()
        self.q("#runSurvey").click()
        expect(samples).to_have_count(77, timeout=READY_MS)
        expect(samples.nth(0)).to_have_attribute("data-state", "missing")
        expect(samples.nth(3)).to_have_attribute("data-state", "building")
        expect(samples.nth(3)).to_have_attribute("aria-label", re.compile(r"#53693 .*6\.72"))
        expect(self.q("#geo .sample[data-state=blocked]")).to_have_count(1)
        expect(self.q("#geo .sample[data-state=building]")).to_have_count(57)
        expect(self.q("#geo .sample[data-state=missing]")).to_have_count(19)
        self.open_map("fuji.html", timeout=45000)
        expect(self.q("#sampling")).to_contain_text("Z15")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).click()
        expect(self.q("#clearance")).to_contain_text("855.60")
        self.q("#fujiData summary").click()
        for i, lon in enumerate(["138.6", "138.77", "138.85", "138.614"]):
            self.q("#packZones button").nth(i).click()
            self.map_ready(timeout=45000)
            expect(self.q("#survey [name=lon]")).to_have_value(lon)
            expect(self.q("#grid button")).to_have_count(77)
        expect(self.q("#grid button[data-state=building]")).to_have_count(57)
        expect(self.q("#grid button[data-state=missing]")).to_have_count(19)
        self.q("#grid button").nth(3).click()
        expect(self.q("#clearance")).to_contain_text("#53693")
        self.open_map("fuji.html?lat=35.68&lon=139", timeout=45000)
        expect(self.q("#sampling")).to_contain_text("자료 구역 밖")
        expect(self.q("#grid .match")).to_have_count(0)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.q("#fujiData summary").click()
        self.q("#deletePack").click()
        expect(self.q("#sampling")).to_contain_text("Z11", timeout=READY_MS)
        expect(self.q("#packZones")).to_be_hidden()
        self.page.reload()
        self.map_ready()
        expect(self.q("#sampling")).to_contain_text("Z11")

    @unittest.skipUnless(os.environ.get("FUJI_PACK_ZIP"), "후지산 v1.0.0 ZIP 경로가 필요합니다")
    def test_fuji_pack_moving_candidates(self):
        self.settings()
        # 연습용 가상 기준점, 실제 검봉 좌표가 아님
        self.q("[name=latitude]").fill("35.3594")
        self.q("[name=longitude]").fill("138.7303")
        self.q("#calculate").click()
        self.q("#clock").fill("39")
        self.q("#terrain").click()
        self.q("#fujiData summary").click()
        self.q("#packFile").set_input_files(os.environ["FUJI_PACK_ZIP"])
        expect(self.q("#packStatus")).to_contain_text("저장됨", timeout=READY_MS)
        self.q("#packZones button").nth(2).click()
        self.q("#runSurvey").click()
        samples = self.q("#geo .sample")
        expect(samples).to_have_count(77, timeout=READY_MS)
        expect(self.q("#sampleLegend")).to_be_visible()
        samples.nth(16).press("Enter")
        self.q("#siteMargin > summary").click()
        self.q("#keepSite").click()
        samples.nth(15).press("Enter")
        cards = self.q("#marginCards article")
        expect(cards).to_have_count(2)
        expect(self.q("#geo .reference-site")).to_have_attribute("aria-label", re.compile("비교 기준 · 00:39"))
        expect(cards.first).to_contain_text("00:39 한 시각만 통과")
        expect(cards.last).to_contain_text("00:39–00:40 · 이전 0분 / 이후 1분")
        expect(cards.last).to_contain_text("서 250 m · ✓ 통과")
        expect(cards.last).to_contain_text("주변 통과 1곳")
        self.q("#clock").fill("40")
        expect(cards.first).to_contain_text("구도 밖")
        expect(cards.last).to_contain_text("00:39–00:40 · 이전 1분 / 이후 0분")
        expect(cards.last).to_contain_text("동 250 m · ✓ 통과")
        self.q("#clearSite").click()
        expect(cards).to_have_count(1)
        expect(self.q("#geo .reference-site")).to_have_count(0)
        samples.nth(16).press("Enter")
        for clock, selector in [("#clock", "#geo .sample"), ("#minute", "#grid button")]:
            if clock == "#minute":
                self.open_map("fuji.html", timeout=45000)
                self.q(selector).nth(16).click()
            markers = self.q(selector)
            for minute, indices in [(39, [15, 16]), (40, [16, 17]), (41, []), (39, [15, 16])]:
                self.q(clock).fill(str(minute))
                expect(self.q(selector + "[data-state=passed]")).to_have_count(len(indices), timeout=READY_MS)
                for i in indices:
                    expect(markers.nth(i)).to_have_attribute("data-state", "passed", timeout=READY_MS)
                if clock == "#clock":
                    expect(markers.nth(16)).to_have_attribute("aria-pressed", "true")
                    expect(self.q("#sampleInfo")).to_contain_text("35.349497, 138.850000")
                else:
                    expect(self.q("#location")).to_contain_text("35.349497")

            # 시각별 후보에서 고른 촬영지를 역으로 조회해 양 끝과 최적 시각 확인
            if clock == "#clock":
                best = self.q("#ranges button").first
                expect(best).to_have_text("00:39–00:40 · 최소 오차 00:40")
            else:
                best = self.q("#windows button").first
                expect(best).to_have_text("시작 00:39 · 최적 00:40 · 종료 00:40")
            best.click()
            expect(self.q(clock)).to_have_value("40")
            expect(markers.nth(16)).to_have_attribute("data-state", "passed")
            markers.nth(13).press("Enter")
            expect(markers.nth(13)).to_have_attribute("data-state", "missing")
            expect(best).to_have_count(0)

    def test_fuji_samples_on_forecast(self):
        flat = ["858.99"] * 65536
        cells = flat.copy()
        # 19번 표본 서쪽의 장애물과 20번 표본의 결측 셀.
        cells[198 * 256 + 237] = "5000"
        cells[198 * 256 + 243] = "e"

        def dem(route):
            tile = cells if route.request.url.endswith("/1813/808.txt") else flat
            route.fulfill(body=dem_tile(tile), content_type="text/plain",
                          headers={"Access-Control-Allow-Origin": "*"})

        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**", dem)
        self.settings()
        self.q("#calculate").click()
        self.q("#clock").fill("41")
        self.inspect_default_area()
        samples = self.q("#geo .sample")
        expect(self.q("#survey")).to_contain_text("건물 가림 미확인 · 접근 미확인")
        expect(samples).to_have_count(77)
        passed = samples.nth(17)
        expect(passed).to_have_attribute("title", re.compile("00:41 · 35.349497, 138.852756 · 통과"))
        expect(samples.nth(18)).to_have_attribute("title", re.compile("전경 가림"))
        expect(samples.nth(19)).to_have_attribute("title", re.compile("자료 부족"))
        self.assertEqual(samples.all_text_contents()[17:20], ["✓", "×", "?"])
        picker = self.q("#samplePicker summary")
        picker.press("Enter")
        choices = self.q("#sampleList button")
        expect(choices).to_have_count(77)
        choices.nth(17).press("Space")
        expect(passed).to_have_attribute("aria-pressed", "true")
        expect(self.q("#pinText")).to_contain_text("35.349497, 138.852756 · ✓ 통과")
        self.page.evaluate("""Object.defineProperty(navigator, "geolocation", {value: {
            getCurrentPosition(ok) {
                ok({coords: {latitude:35.349497, longitude:138.852756, accuracy:260}, timestamp:Date.now()});
            }
        }})""")
        self.q("#fieldCheck summary").click()
        self.q("#locateOnce").click()
        # 기본 해발 901.6 m에서는 상하 2.258°, 지면 + 1.6 m에서는 2.061° (목표 2° ±0.2°).
        expect(self.q("#fieldStatus")).to_contain_text("중심 구도 밖(기하) · 중심 통과(지형·가림)")
        expect(self.q("#fieldStatus")).to_contain_text("전경 가림")
        expect(self.q("#fieldStatus")).to_contain_text("전체의 일치 여부는 미확인")
        self.q("#endField").click()
        choices.nth(18).press("Enter")
        expect(self.q("#pinText")).to_contain_text("× 전경 가림")
        expect(self.q("#marginCards")).to_contain_text("동 250 m · ? 자료 부족")
        expect(self.q("#marginCards")).to_contain_text("서 250 m · ✓ 통과")
        expect(self.q("#marginCards")).to_contain_text("시간 여유 —")
        expect(choices.nth(18)).to_be_focused()
        choices.nth(18).press("Escape")
        expect(picker).to_be_focused()
        samples.nth(18).press("ArrowRight")
        expect(samples.nth(19)).to_be_focused()
        samples.nth(19).press("Enter")
        expect(self.q("#pinText")).to_contain_text("? 자료 부족")
        expect(choices.nth(19)).to_have_attribute("aria-pressed", "true")
        passed.click()
        info = self.q("#sampleInfo")
        expect(info).to_contain_text("지면 해발 858.99 m + 지상 1.6 m = 눈높이 해발 860.59 m · 접근 미확인")
        expect(self.q("#pinText")).to_contain_text("기하 추정(해발 901.6 m)")
        expect(passed).to_have_attribute("aria-pressed", "true")
        self.q("#runSurvey").click()
        expect(passed).to_have_attribute("aria-pressed", "true")
        expect(info).to_contain_text("통과 · 지면")
        samples.nth(18).press("Enter")
        expect(samples.nth(18)).to_be_focused()
        expect(info).to_contain_text("전경 가림")
        passed.press("Space")
        expect(passed).to_be_focused()
        expect(self.q('#geo .sample[aria-pressed=true]')).to_have_count(1)
        # 클릭 준비 중 브라우저가 잘린 버튼을 스크롤하기 전에 측정하지 않는다.
        self.q("#mapSettings > summary").click()
        self.q("#estimate").scroll_into_view_if_needed()
        scroll = self.page.evaluate("window.scrollY")
        before = passed.bounding_box()
        self.q("#estimate").click()
        expect(self.q('#geo path[fill="url(#estimated)"]')).to_have_count(0)
        self.assertEqual(self.page.evaluate("window.scrollY"), scroll)
        self.assertEqual(passed.bounding_box(), before)
        expect(info).to_contain_text("통과")
        other = samples.nth(18).bounding_box()
        self.page.mouse.click((before["x"] + other["x"] + before["width"]) / 2,
                              before["y"] + before["height"] / 2)
        expect(info).to_contain_text("고정 위치 미검사")
        expect(self.q("#siteMargin")).to_be_hidden()
        self.q("#geo").click(position={"x": 100, "y": 120})
        expect(info).to_contain_text("고정 위치 미검사")
        self.q("#terrain").click()
        expect(samples).to_have_count(0)
        self.q("#clock").fill("400")
        self.q("#terrain").click()
        expect(passed).to_have_attribute("title", re.compile("06:40 .*구도 밖"))
        self.q("#survey [name=lat]").fill("35.35")
        expect(samples).to_have_count(0)
        expect(info).to_contain_text("미검사")
        self.q("#runSurvey").click()
        expect(samples.nth(38)).to_have_attribute("title", re.compile("35.350000, 138.850000"))

    def test_mountain_plan_outside_fuji_reaches_unsupported_terrain(self):
        self.settings()
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q("[name=latitude]").fill("37.55")
        self.q("[name=longitude]").fill("127.0")
        self.q("#pointList input").last.check()
        self.q("#calculate").click()
        expect(self.q("#terrain")).to_be_visible()
        self.q("#terrain").click()
        self.q("#survey [name=lat]").fill("37.55")
        self.q("#survey [name=lon]").fill("127.0")
        self.q("#runSurvey").click()
        expect(self.q("#sampleInfo")).to_contain_text("지원 구역 밖")
        expect(self.q("#geo .sample")).to_have_count(0)

    def test_terrain_source_selection_and_failure_notices(self):
        png = gsi_png(900.0)
        seen = []
        self.page.add_init_script("window.__dem5aReal = true")
        def dem5a(route):
            seen.append(route.request.url)
            route.fulfill(body=png, content_type="image/png", headers={"Access-Control-Allow-Origin": "*"})
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/**", dem5a)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#calculate").click()
        self.inspect_default_area()
        info = self.q("#sampleInfo")
        expect(info).to_contain_text("DEM5A")
        expect(info).to_contain_text("5 m")
        expect(info).to_contain_text("지면")
        expect(info).to_contain_text("국토지리원")
        self.assertTrue(seen)
        self.assertTrue(all("/dem5a_png/" in url for url in seen))
        self.page.unroute("https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/**")
        self.settings()
        self.q("#calculate").click()
        self.inspect_default_area()
        expect(info).to_contain_text("Z11")
        expect(info).to_contain_text("DEM5A 자료 없음")
        expect(info).to_contain_text("5 m → 약 60 m")
        expect(info).to_contain_text("대체")
        self.q("#survey [name=lat]").fill("37.55")
        self.q("#survey [name=lon]").fill("127.0")
        self.q("#runSurvey").click()
        expect(info).to_contain_text("지원 구역 밖")
        expect(info).to_contain_text("미검사")
        expect(self.q("#geo .sample")).to_have_count(0)
        self.q("#survey [name=lat]").fill("35.345")
        self.q("#survey [name=lon]").fill("138.85")
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/**", lambda r: r.abort())
        self.q("#runSurvey").click()
        expect(info).to_contain_text("일시적 요청 실패")
        expect(info).to_contain_text("다시 시도")
        expect(info).not_to_contain_text("지원 구역 밖")

    def test_fuji_online_source_selection_labels(self):
        png = gsi_png(900.0)
        self.page.add_init_script("window.__dem5aReal = true")
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/**",
                        lambda r: r.fulfill(body=png, content_type="image/png",
                                            headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.open_map("fuji.html?lat=35.36&lon=138.73", timeout=45000)
        sampling = self.q("#sampling")
        expect(sampling).to_contain_text("DEM5A")
        expect(sampling).to_contain_text("5 m")
        expect(sampling).to_contain_text("국토지리원")
        self.page.unroute("https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/**")
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.page.reload()
        self.map_ready(timeout=45000)
        expect(sampling).to_contain_text("Z11")
        expect(sampling).to_contain_text("5 m → 약 60 m")
        expect(sampling).to_contain_text("대체")

    def test_failed_survey_then_blocked_and_missing_samples(self):
        tiles = "https://cyberjapandata.gsi.go.jp/xyz/dem/11/**"
        self.page.route(tiles, lambda route: route.abort())
        self.settings()
        self.q("#calculate").click()
        self.inspect_default_area()
        info = self.q("#sampleInfo")
        expect(info).to_contain_text("다시 시도")
        expect(info).to_contain_text("미검사")
        expect(self.q("#geo .sample")).to_have_count(0)

        # 서쪽 능선이 전경을 가리고, 한 열(7곳)은 촬영지 표고 자체가 없다.
        row = ["858.99"] * 256
        row[180] = "5000"
        row[243] = "e"
        tile = dem_tile(row * 256)
        self.page.route(tiles, lambda route: route.fulfill(
            body=tile, headers={"Access-Control-Allow-Origin": "*"}))
        self.q("#runSurvey").click()
        expect(self.q('#geo [data-state="blocked"]')).to_have_count(70)
        expect(self.q('#geo [data-state="missing"]')).to_have_count(7)
        for text in ["선택 구역", "지형 통과 0/77", "구도 밖 0곳", "가림 70곳",
                     "자료 부족 7곳", "미검사 0곳", "구역 밖은 미검사"]:
            expect(info).to_contain_text(text)

    def test_terrain_rule_and_failed_request(self):
        flat = FLAT_DEM
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=flat, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#overlap").click()
        self.q("[name=toleranceDeg]").fill("4")
        self.q("[name=startTime]").fill("00:41")
        self.q("#calculate").click()
        self.page.evaluate("""() => {
            const fetch = window.fetch;
            window.fetch = (...args) => {
                window.fetch = fetch;
                return Promise.reject(new DOMException("cancelled", "AbortError"));
            };
        }""")
        self.inspect_default_area()
        expect(self.q("#sampleInfo")).to_contain_text("다시 시도")
        expect(self.q("#geo .sample")).to_have_count(0)
        self.q("#runSurvey").click()
        expect(self.q("#surveyRule")).to_contain_text("달 중심 허용 범위")
        expect(self.q('#geo [data-state="passed"]')).to_have_count(51)
        site = self.q("#geo .sample").nth(17)
        expect(site).to_have_attribute("title", re.compile("00:41 .*통과"))
        self.q("#clock").fill("400")
        expect(site).to_have_attribute("title", re.compile("06:40 .*구도 밖"))
        self.page.evaluate("""localStorage.shootingPlan = JSON.stringify({
            ...JSON.parse(localStorage.shootingPlan), moonCriterion:"disk"
        })""")
        self.page.reload()
        self.q("#calculate").click()
        self.inspect_default_area()
        expect(self.q("#surveyRule")).to_contain_text("원반 안에 전경점 포함")
        expect(site).to_have_attribute("title", re.compile("00:41 .*구도 밖"))

    def test_fuji_refine_empty_cell(self):
        tile = "\n".join([",".join(["858.99"] * 256)] * 256)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                     headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        # WGS84에서 00:36 동쪽 150 m 표본(상하 1.872°)과 00:37 상한(1.833°)을 구분한다.
        self.q("[name=offsetXDeg]").fill("0.027")
        self.q("[name=offsetYDeg]").fill("2.04")
        self.open_map("fuji.html")
        self.q("#minute").fill("36")
        self.q("#grid button").nth(2).click()
        expect(self.q("#coarse")).to_contain_text("검사 완료 4곳 · 일치 0곳")
        self.q("#refine").click()
        expect(self.q("#counts")).to_contain_text("검사 완료 676곳")
        expect(self.q("#plot div").first.locator("i").nth(15)).to_have_class("match")
        expect(self.q("#section")).to_contain_text("150")
        self.q("[name=errorM]").fill("12")
        self.q("[name=errorM]").press("Enter")
        expect(self.q("#fine")).to_be_hidden()
        self.q("#refine").click()
        expect(self.q("#plot i").nth(15)).to_have_class("match uncertain")
        expect(self.q("#section")).to_contain_text("높이 불확실")
        self.page.evaluate("""() => {
            document.querySelector('#refine').click();
            const minute = document.querySelector('#minute');
            minute.value = 37;
            minute.dispatchEvent(new Event('input'));
        }""")
        expect(self.q("#extent")).to_contain_text("00:37")
        expect(self.q("#grid button").nth(2)).to_have_attribute("aria-pressed", "true")
        self.q("#refine").click()
        expect(self.q("#fine")).to_be_visible()
        expect(self.q("#plot i")).to_have_count(676)
        expect(self.q("#plot .match")).to_have_count(0)

    def test_fuji_refine_fixed_vertex_and_cancel_on_undo(self):
        tile = FLAT_DEM
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            plan.shape = {type: "line", source: "manual", rule: "fixed", index: 0,
                          vertices: [[35.361, 138.73, 3776], [35.36, 138.73, 3776]],
                          percent: 50, tie: "left", errorM: 0};
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html", timeout=30000)
        minute = self.q("#minute")
        minute.fill("41")
        self.q("#anchor").select_option("1")
        expect(minute).to_be_enabled(timeout=30000)
        corner = self.q("#grid button").nth(17)
        corner.click()
        expect(self.q("#summary")).to_contain_text("2번 꼭짓점 고정")
        expect(self.q("#detail")).to_contain_text("35.360000, 138.730000 / 3776.00 m")
        saved = "JSON.parse(localStorage.shootingPlan).shape"
        before = self.page.evaluate(saved)
        self.assertEqual(before["index"], 1)

        # 북서 모서리는 원래 격자와 재탐색 격자가 공유하는 촬영점
        for state, css in [("일치", "match"), ("자료 부족", "unknown")]:
            if state == "자료 부족":
                self.q("#vertex").select_option("1")
                self.q("#z").fill("")
                self.q("#z").blur()
                self.assertIsNone(self.page.evaluate(saved)["vertices"][1][2])
            expect(self.q("#location")).to_contain_text(" · " + state, timeout=30000)
            expect(corner).to_have_class(re.compile(rf"\b{css}\b"))
            self.q("#refine").click()
            expect(self.q("#fine")).to_be_visible(timeout=60000)
            expect(self.q("#plot i")).to_have_count(676)
            expect(self.q("#plot i").first).to_have_class(re.compile(rf"\b{css}\b"))

        self.assertTrue(self.page.evaluate("""() => {
            const button = document.querySelector("#refine");
            button.click();
            const running = button.textContent.includes("취소");
            document.querySelector("#undo").click();
            return running;
        }"""))
        expect(self.q("#location")).to_contain_text(" · 일치", timeout=30000)
        expect(self.q("#fine")).to_be_hidden()
        expect(self.q("#counts")).to_be_empty()
        expect(self.q("#plot i")).to_have_count(0)
        expect(corner).to_have_attribute("aria-pressed", "true")
        expect(minute).to_have_value("41")
        self.assertEqual(self.page.evaluate(saved), before)

    def open_two_hills(self):
        # 정북 300 m와 900 m 부근의 두 둔덕을 수평 시선으로 관통한다.
        def dem(route):
            tile = int(route.request.url.rsplit("/", 1)[1].split(".")[0])
            rows = []
            for i in range(256):
                y = (tile * 256 + i + 0.5) / 524288
                lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y))))
                north = (lat - 35.345) * 111195
                high = any(abs(north - m) < 90 for m in (300, 900))
                rows.append(",".join(["20" if high else "0"] * 256))
            route.fulfill(body="\n".join(rows), content_type="text/plain",
                          headers={"Access-Control-Allow-Origin": "*"})

        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**", dem)
        self.settings()
        original = self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            const point = {latitude: 35.356, longitude: 138.85, elevationM: 1.72};
            Object.assign(plan, point);
            Object.assign(plan.options.points.find(p => p.active), point);
            return localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html")
        expect(self.q("#location")).to_contain_text("고정하세요")
        pin = self.q("#grid button").nth(38)
        pin.click()
        return original, pin

    def test_field_photo_holdout_and_cancel(self):
        self.page.add_init_script("window.__dem5aReal = true")
        original, _ = self.open_two_hills()
        q = self.q
        q("#fieldOpen").click()
        q("#fieldOriginal").check()
        # 정북 수평, 200 mm, 36×24 mm. 구면 거리 1550 m에서
        # (지구 반경 + 1.6) × cos(고도각) / cos(고도각 + 중심각)으로 해발을 따로 산출.
        points = [
            (180, 140, 35.35891189930, 138.84892531731, 62.119532),
            (1020, 140, 35.35891189930, 138.85107468269, 62.119532),
            (1020, 660, 35.35891189930, 138.85107468269, -58.541290),
            (180, 660, 35.35891189930, 138.84892531731, -58.541290),
            (780, 470, 35.35893440585, 138.85046132342, -14.480485),
        ]
        png = self.page.evaluate("""points => {
            const canvas = document.createElement("canvas");
            canvas.width = 1200;
            canvas.height = 800;
            const ctx = canvas.getContext("2d");
            for (const [x, y] of points) ctx.fillRect(x - 4, y - 4, 8, 8);
            return canvas.toDataURL().split(",")[1];
        }""", points)
        requests = []
        self.page.on("request", lambda request: requests.append(request.url))
        q("#fieldFile").set_input_files({"name": "field.png", "mimeType": "image/png",
                                         "buffer": base64.b64decode(png)})
        expect(q("#fieldCanvas")).to_be_visible()
        for i, point in enumerate(points):
            for name, value in zip(("X", "Y", "Lat", "Lon", "Elevation"), point):
                q("#field" + name).fill(str(value))
            if i < 4:
                q("#fieldAdd").click()
                expect(q("#fieldInspect")).to_be_disabled()
        q("#fieldX").fill("800")
        q("#fieldCheck").click()
        expect(q("#fieldStatus")).to_contain_text("20.00 px")
        expect(q("#fieldStatus")).to_contain_text("0.17174°")
        expect(q("#fieldInspect")).to_be_disabled()
        expect(q("#useDepth")).to_be_disabled()
        q("#fieldX").fill("780")
        q("#fieldCheck").click()
        expect(q("#fieldStatus")).to_contain_text("검사 오차 0.00 px")
        expect(q("#fieldInspect")).to_be_enabled()
        q("#fieldElevation").fill("")
        q("#fieldCheck").click()
        expect(q("#fieldInspect")).to_be_disabled()
        self.assertNotIn("검사 오차", q("#fieldStatus").inner_text())
        expect(q("#fieldStatus")).to_contain_text("해발")
        q("#fieldElevation").fill(str(points[-1][-1]))
        q("#fieldCheck").click()
        expect(q("#fieldStatus")).to_contain_text("검사 오차 0.00 px")
        expect(q("#fieldInspect")).to_be_enabled()
        q("#fieldCanvas").click()
        hits = q("#depthList button")
        expect(hits).to_have_count(4)
        expect(hits.nth(2)).to_contain_text("782.")
        expect(q("#useDepth")).to_be_disabled()
        hits.nth(2).click()
        expect(q("#useDepth")).to_be_enabled()
        q("#cancelDepth").click()
        expect(hits).to_have_count(0)
        expect(q("#useDepth")).to_be_disabled()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), original)
        q("#fieldCanvas").click()
        hits.nth(2).click()
        q("#fieldClose").click()
        expect(q("#fieldFile")).to_have_value("")
        expect(q("#useDepth")).to_be_disabled()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), original)
        self.assertEqual(requests, [])

    def test_keyboard_hidden_foreground_from_photo(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        original, pin = self.open_two_hills()
        self.q("#editPhoto").press("Enter")
        self.q(".placement [name=action]").press("ArrowDown")
        self.q("#pickPoint").press("Enter")
        reference = self.q(".placement [name=reference]")
        expect(reference).to_be_focused()
        reference.press("ArrowDown")
        reference.press("ArrowDown")
        expect(self.q("#reference-detail")).to_contain_text("가림")
        self.page.keyboard.press("Escape")
        expect(self.q("#editPhoto")).to_be_focused()
        expect(pin).to_have_attribute("aria-pressed", "true")
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), original)

    def test_fuji_hidden_depth(self):
        original, pin = self.open_two_hills()
        self.q("#fixedPhoto").click()
        hits = self.q("#depthList button")
        expect(hits).to_have_count(4)
        expect(hits.first).to_contain_text("보임")
        self.q('#depthPlot [data-depth="2"]').click()
        expect(self.q("#depthLabel")).to_have_text("③ 가림")
        for view in ("depthMap", "depthPlot", "depthList"):
            expect(self.q(f'#{view} [aria-pressed="true"]')).to_have_attribute("data-depth", "2")
        hits.nth(1).press("Space")
        expect(self.q("#depthLabel")).to_have_text("② 가림")
        expect(self.q('#depthMap [aria-pressed="true"]')).to_have_attribute("data-depth", "1")
        hits.nth(1).press("Escape")
        expect(self.q("#centerRay")).to_be_focused()
        expect(self.q("#depthPlot")).to_be_hidden()
        self.q("#centerRay").click()
        self.q("#cancelDepth").click()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), original)
        expect(self.q("#depthLabel")).to_be_hidden()
        self.q("#depthMap").click(position={"x": 90, "y": 150})
        # 폭 740 px 지도 중심에서 서쪽 280 px, 확대 단계 14의 경도 차이.
        west = 138.85 - 280 * 360 / (256 * 2**14)
        expect(self.q("#depthInfo")).to_contain_text("사진 화각 밖")
        coords = self.q("#depthInfo").inner_text().split("°")
        self.assertAlmostEqual(float(coords[1].split(",")[1]), west, delta=0.00009)
        self.q("#centerRay").click()
        hits.nth(2).click()
        expect(self.q("#depthInfo")).to_contain_text("782.")
        self.q("#useDepth").click()
        expect(self.q("#summary")).to_contain_text("35.35203")
        pin.click()
        expect(self.q("#location")).to_contain_text("전경 가림")
        self.q("#inspection summary").click()
        expect(self.q("#inspection")).to_contain_text("검사 한계 782.")
        saved = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
        active = next(p for p in saved["options"]["points"] if p["active"])
        for key in ("latitude", "longitude", "elevationM"):
            self.assertEqual(active[key], saved[key])
        self.assertAlmostEqual((saved["latitude"] - 35.345) * 111195, 782.5, delta=0.1)
        self.assertAlmostEqual(saved["elevationM"], 1.65, delta=0.01)

    def test_ridge_pixels(self):
        self.settings()
        for tilt in (0, 30):
            with self.subTest(tilt=tilt):
                error, gap = self.page.evaluate("""async tilt => {
                    const { silhouette } = await import("./silhouette.js");
                    const rad = Math.PI / 180, earth = 6371000, focal = 960 * 200 / 36;
                    const sin = Math.sin(tilt * rad), cos = Math.cos(tilt * rad);
                    // 적도에서 3 km 떨어진 능선이 센서의 y = -x - 0.5에 놓이도록
                    // 방위별 높이를 정한다. 가운데 24열은 표고가 없다.
                    function height(lat, lon) {
                        const t = Math.sin(lon * rad) / Math.tan(lat * rad);
                        const x = t * (focal * cos - 0.5 * sin) / (1 + t * sin);
                        if (Math.abs(x) < 12) return NaN;
                        const a = 3000 / earth;
                        if (Math.abs(Math.cos(lat * rad) * Math.cos(lon * rad) - Math.cos(a)) > 1e-10)
                            return -1000;
                        const y = -x - 0.5;
                        const slope = (focal * sin - y * cos) / Math.hypot(x, focal * cos + y * sin);
                        return earth / (Math.cos(a) - slope * Math.sin(a)) - earth;
                    }
                    const site = { lat: 0, lon: 0, az: 0, alt: tilt, eye: 0, distance: 3000, height };
                    const { layer } = silhouette(site, 960, 640, focal);
                    const pixels = layer.getContext("2d").getImageData(0, 0, 960, 640).data;
                    const alpha = (col, row) => pixels[4 * (row * 960 + col) + 3];
                    let error = 0;
                    for (let col = 180; col < 780; col++) {
                        if (Math.abs(col - 479.5) < 14) continue;
                        let row = 0;
                        while (row < 640 && !alpha(col, row)) row++;
                        error = Math.max(error, Math.abs(row - (799 - col)));
                    }
                    return [error, Math.max(...Array.from({length: 640}, (_, y) => alpha(480, y)))];
                }""", tilt)
                self.assertLessEqual(error, 1)
                self.assertGreater(gap, 0)
                self.assertLess(gap, 255)

    def test_field_card_offline(self):
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=FLAT_DEM, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#pointName").fill("후지 <b>정상</b>")
        self.q("[name=frameX]").fill("25")
        self.q("[name=frameY]").fill("75")
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).click()
        expect(self.q("#fixedCaption")).to_contain_text("달 중심 시선 통과")
        with self.page.expect_download(timeout=8000) as download:
            self.q("#saveCard").click()
        card = download.value.path().read_text(encoding="utf-8")
        self.assertNotRegex(card, r"\d{4}-\d\d-\d\dT[\d:.]+Z")
        self.assertRegex(card, r"계산 당시 조건 · \d{4}-\d\d-\d\d \d\d:\d\d:\d\d \(이 기기 시간\)")
        self.settings()
        expect(self.q("#lastCard")).to_contain_text("저장 당시 조건")
        self.q("[name=focalLengthMm]").fill("300")
        expect(self.q("#lastCard")).to_contain_text("변경 전")
        self.page.close()
        self.context.set_offline(True)
        self.page = self.context.new_page()
        self.page.set_content(card)
        self.page.emulate_media(media="print")
        for item in ("① 후지 <b>정상</b>", "35.349497°, 138.852756°", "275.998°",
                     "2026-12-20", "UTC+9", "시작 00:41 · 최적 00:41 · 종료 00:42",
                     "200 mm", "접근 미확인", "달 중심 시선 통과"):
            expect(self.page.get_by_text(item).first).to_be_visible()
        image = self.page.locator("img")
        self.assertGreater(image.evaluate("img => img.naturalWidth"), 0)
        cross = image.evaluate("""img => {
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            return [...ctx.getImageData(canvas.width / 4, canvas.height * 3 / 4, 1, 1).data];
        }""")
        self.assertEqual(cross, [255, 255, 255, 255])
        expect(self.page.get_by_role("button", name="인쇄")).to_have_count(0)

    def test_ground_access_does_not_change_terrain(self):
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q('a[href="fuji.html"]').click()
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).click()
        water = dict(kind="water", zone="시험 구역", source="합성 수면",
                     points=[[35, 138], [36, 138], [36, 139], [35, 139]],
                     until="2026-12-20T00:42+09:00")
        water["from"] = "2026-12-20T00:41+09:00"
        self.q("#accessFile").set_input_files({"name": "water.json", "mimeType": "application/json",
                                               "buffer": json.dumps([water]).encode()})
        expect(self.q("#location")).to_contain_text("일치 · 추천 제외 · 수면")
        with self.page.expect_download() as download:
            self.q("#saveCard").click()
        card = self.context.new_page()
        card.set_content(download.value.path().read_text(encoding="utf-8"))
        expect(card.get_by_text("추천 제외 · 수면")).to_be_visible()
        expect(card.get_by_text("접근 미확인")).to_have_count(0)
        card.close()
        self.q("#add-site").click()
        self.q("#open-compare").click()
        expect(self.q("#views .access")).to_contain_text("추천 제외 · 수면")
        self.q("#compare-minute").fill("42")
        expect(self.q("#views .access")).to_contain_text("접근 미확인")

    def test_fuji_sample_navigation(self):
        tile = "\n".join([",".join(["858.99"] * 256)] * 256)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                     headers={"Access-Control-Allow-Origin": "*"}))
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.settings()
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        dots = self.q("#grid button")
        dots.first.focus()
        for key in ("ArrowLeft", "ArrowUp", "End", "ArrowRight"):
            self.page.keyboard.press(key)
        expect(dots.nth(10)).to_be_focused()
        self.q("#sampleRow").select_option(index=1)
        self.q("#sampleCol").select_option(index=6)
        self.q("#pinSample").click()
        pin = dots.nth(17)
        expect(pin).to_have_attribute("aria-pressed", "true")
        expect(self.q("#location")).to_contain_text("일치")
        pin.press("ArrowRight")
        self.page.keyboard.press("ArrowDown")
        expect(dots.nth(29)).to_be_focused()
        expect(pin).to_have_attribute("aria-pressed", "true")
        self.page.keyboard.press("Escape")
        expect(pin).to_be_focused()
        self.page.keyboard.press("Tab")
        expect(self.q("#sampleRow")).to_be_focused()
        self.page.keyboard.press("Shift+Tab")
        expect(pin).to_be_focused()
        self.q("#refine").click()
        point = self.q("#plot i").nth(57)
        point.click()
        expect(self.q("#finePoint")).to_contain_text("동 50 m · 남 20 m · 일치")
        self.q("#east").press("ArrowDown")
        expect(self.q("#finePoint")).to_contain_text("동 60 m · 남 20 m")
        expect(pin).to_have_attribute("aria-pressed", "true")
        dots.nth(18).press("Space")
        expect(dots.nth(18)).to_have_attribute("aria-pressed", "true")
        expect(self.q("#fine")).to_be_hidden()
        pin.press("Enter")
        expect(pin).to_have_attribute("aria-pressed", "true")
        expect(self.q('#grid button[tabindex="0"]')).to_have_count(1)

    def test_fuji_grid_and_missing_terrain(self):
        tile = "\n".join([",".join(["858.99"] * 256)] * 256)
        missing = False

        def dem(route):
            if missing:
                route.abort()
            else:
                route.fulfill(body=tile, content_type="text/plain",
                              headers={"Access-Control-Allow-Origin": "*"})

        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**", dem)
        self.settings()
        self.q('a[href="fuji.html"]').click()
        self.map_ready()
        expect(self.q("#grid button")).to_have_count(77)
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).click()
        expect(self.q("#location")).to_contain_text("일치")
        expect(self.q("#detail")).to_contain_text("전경 방향 마지막 검사")
        expect(self.q("#localTime")).to_contain_text("18번 · 00:41")
        expect(self.q("#localTime")).to_contain_text("UTC+9")
        expect(self.q("#localTime")).not_to_contain_text("Asia/Tokyo")
        expect(self.q("#sight")).to_contain_text("전경 가림 없음")
        self.q("#centerRay").scroll_into_view_if_needed()
        expect(self.q("#verdict")).to_be_in_viewport()
        expect(self.q("#fixedPhoto")).to_be_visible()
        expect(self.q("#fixedPhoto i")).to_be_visible()
        expect(self.q("#fixedCaption")).to_contain_text("달 중심 시선 통과")
        expect(self.q("#windows button").first).to_be_visible()
        window = re.findall(r"\d\d:\d\d", self.q("#windows button").first.inner_text())
        self.q("#add-site").click()
        self.q("#grid button").nth(18).click()
        self.q("#add-site").click()
        self.q("#open-compare").click()
        expect(self.q("#views .direction").first).to_contain_text("해발 860.59 m")
        expect(self.q("#views .direction").first).to_contain_text("달 방위 276.018°")
        expect(self.q("#views button").first).to_contain_text(f"최적 {window[1]}")
        expect(self.q("#views .photo i").first).to_be_visible()
        # 평탄한 시험 지면은 화각 아래에 있다. 두 사진에서 달 원반의
        # 중심은 노란 점과 같고, 지름은 약 0.53°를 센서에 투영한 값이다.
        for photo in self.q("#views .photo").all():
            expect(photo.locator("canvas")).to_be_visible()
            diameter, center_error = photo.evaluate("""photo => {
                const canvas = photo.querySelector("canvas");
                const marker = photo.querySelector("i");
                const x = parseFloat(marker.style.left) * canvas.width / 100;
                const y = parseFloat(marker.style.top) * canvas.height / 100;
                const row = canvas.getContext("2d").getImageData(0, y, canvas.width, 1).data;
                const disc = [];
                for (let i = 0; i < canvas.width; i++) {
                    if (row[4*i+3] > 127) disc.push(i);
                }
                return [disc.length, Math.abs((disc[0] + disc.at(-1) + 1) / 2 - x)];
            }""")
            self.assertAlmostEqual(diameter, 50, delta=2)
            self.assertLess(center_error, 1)
        self.q("#comparison header button").click()
        self.q("[name=tripodM]").fill("2")
        self.q("[name=tripodM]").blur()
        expect(self.q("#clearance")).to_contain_text("지면 해발 858.99 m + 지상 높이 2 m = 카메라 해발 860.99 m")
        expect(self.q("#clearance")).to_contain_text("수직 오차 미확인")
        self.q("[name=errorM]").fill("12")
        self.q("[name=errorM]").blur()
        expect(self.q("#grid button").nth(18)).to_have_attribute("aria-label", re.compile("경계"))
        expect(self.q("#clearance")).to_contain_text("통과·가림 모두 가능")
        expect(self.q("#minute")).to_have_value("41")
        self.q("#open-compare").click()
        expect(self.q("#views .direction").first).to_contain_text("카메라 해발 860.99 m")
        self.q("#comparison header button").click()
        self.q("[name=errorM]").fill("")
        self.q("[name=errorM]").blur()
        expect(self.q("#grid .boundary")).to_have_count(0)
        self.q("#grid button").nth(17).click()
        self.q("#minute").fill("43")
        expect(self.q("#grid button").nth(17)).to_have_attribute("aria-pressed", "true")
        missing = True
        self.page.reload()
        expect(self.q("#grid .unknown")).to_have_count(77)
        expect(self.q("#status")).to_contain_text("미확인 77곳")
        expect(self.q("#grid .match")).to_have_count(0)
        expect(self.q("#windows button")).to_have_count(0)
        self.q("#grid button").nth(17).click()
        expect(self.q("#sight")).to_contain_text("시선 미확인")
        self.q("#refine").click()
        expect(self.q("#counts")).to_contain_text("검사 완료 0곳 · 일치 0곳 · 미검사 676곳")
        expect(self.q("#plot .unknown")).to_have_count(676)
        self.q("#add-site").click()
        self.q("#open-compare").click()
        expect(self.q("#views")).to_contain_text("지형 미확인")
        expect(self.q("#views .photo i")).to_be_hidden()
        expect(self.q("#fixedPhoto")).to_be_hidden()
        expect(self.q("#views button")).to_have_count(0)

    def test_playback_stops_and_restarts(self):
        self.page.clock.install()
        self.lake()
        self.minute(19)
        self.q("#play").click()
        self.page.clock.fast_forward(1100)
        expect(self.q("#minute")).to_have_value("20")
        expect(self.q("#play")).to_have_text("재생")
        self.q("#play").click()
        expect(self.q("#minute")).to_have_value("10")
        self.q("#play").click()
        self.page.clock.fast_forward(2100)
        expect(self.q("#minute")).to_have_value("10")


if __name__ == "__main__":
    unittest.main()
