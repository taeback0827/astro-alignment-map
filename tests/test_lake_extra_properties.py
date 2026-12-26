"""전경, 시선, 표본과 편집 상태를 서로 독립적으로 바꿔 보는 회귀 검사."""
from random import Random
import re

from playwright.sync_api import expect

from tests.test_map import BrowserCase, dem_tile


DEM = "https://cyberjapandata.gsi.go.jp/xyz/dem/11/**"


class LakeExtraProperties(BrowserCase):
    def serve_row(self, row: list[str]) -> None:
        tile = dem_tile(row * 256)
        self.page.route(DEM, lambda route: route.fulfill(
            body=tile, content_type="text/plain", headers={"Access-Control-Allow-Origin": "*"}))

    def test_sky_gap_preserves_foreground(self) -> None:
        # 정상(138.73°, Z11 열 56) 서쪽에만 공백을 둔다. 달 시선은 정상 뒤까지 간다.
        row = ["858.99"] * 256
        for column in Random(11).sample(range(36, 50), 4):
            row[column] = "e"
        self.serve_row(row)
        self.settings()
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).click()
        expect(self.q("#detail")).to_contain_text("전경 통과")
        expect(self.q("#location")).to_contain_text("자료 부족")
        self.q("#add-site").click()
        self.q("#open-compare").click()
        direction = self.q("#views .direction")
        self.q("#compare-minute").fill("0")
        field = re.compile(r"전경 방위.*?(?=달 방위)")
        [foreground] = field.findall(direction.inner_text())
        self.q("#compare-minute").fill("41")
        expect(self.q("#views strong")).to_contain_text("자료 부족")
        self.assertEqual(field.findall(direction.inner_text()), [foreground])
        expect(direction).to_contain_text("천체 방향 지형 미확인")

    def test_layer_verdict_precedence(self) -> None:
        self.open_map("?scene=wait")
        layers = self.q("#layers input")
        # ② 일치 영역 있음, ③ 미확인만, ④ 가림만. ①은 항상 숨긴다.
        layers.nth(1).uncheck()
        for mask in Random(18).sample(range(1, 8), 7):
            for bit in range(3):
                layers.nth(bit + 2).set_checked(bool(mask & (1 << bit)))
            expected = "후보 범위" if mask & 1 else "미확인" if mask & 2 else "후보 없음"
            self.assertEqual(self.q("#status").inner_text(), expected, mask)

    def test_below_search_floor(self) -> None:
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        for minute in Random(32).sample(range(395, 406), 3):
            self.q("#clock").fill(str(minute))
            expect(self.q("#fixCandidate")).to_be_disabled()
            # 탐색을 건너뛴 근거인 실제 고도와 하한을 함께 보고해야 한다.
            angles = re.findall(r"(-?\d+\.\d+)°", self.q("#candidate").inner_text())
            self.assertEqual(len(angles), 2, minute)
            altitude, floor = map(float, angles)
            self.assertEqual(floor, -1.1)
            self.assertLess(altitude, floor)
        self.q("#clock").fill("72")
        expect(self.q("#fixCandidate")).to_be_enabled()

    def survey(self, longitude: float) -> None:
        self.q("#survey [name=lat]").fill("35.345")
        self.q("#survey [name=lon]").fill(str(longitude))
        self.q("#survey").evaluate("form => form.requestSubmit()")

    def test_failed_tiles_are_not_missing_samples(self) -> None:
        self.page.route(DEM, lambda route: route.abort())
        self.settings()
        self.q("#calculate").click()
        self.q("#terrain").click()
        lon = Random(320).choice([138.84, 138.85, 138.86])
        self.survey(lon)
        self.page.wait_for_function("""() =>
            document.querySelector('#geo .sample') ||
            document.querySelector('#sampleInfo').textContent.includes('다시 시도')""")
        self.assertEqual(self.q("#geo .sample").count(), 0)
        expect(self.q("#sampleInfo")).to_contain_text("미검사")
        self.serve_row(["e"] * 256)
        self.survey(lon)
        expect(self.q('#geo .sample[data-state="missing"]')).to_have_count(77)

    def test_foreground_switch_keeps_pin_and_minute(self) -> None:
        self.settings()
        self.q("#overlap").click()
        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q("[name=longitude]").fill("138.732")
        self.q("#pointList input").last.check()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        pin = self.q("#pinText")
        coords = re.compile(r"\d+\.\d{6}, \d+\.\d{6}")
        [fixed] = coords.findall(pin.inner_text())
        for index, minute in zip([1, 0, 1], Random(36).sample([70, 71, 73, 74], 3), strict=True):
            self.q("#clock").fill(str(minute))
            button = self.q("#forecasts button").nth(index)
            button.click()
            expect(button).to_have_attribute("aria-pressed", "true")
            self.assertEqual(coords.findall(pin.inner_text()), [fixed])
            self.assertEqual(self.q("#clock").input_value(), str(minute))

    def test_projected_ridge_boundary(self) -> None:
        self.settings()
        for tilt in Random(45).sample([0, 15, 30], 2):
            error, gap = self.page.evaluate("""async tilt => {
                const {silhouette} = await import("./silhouette.js");
                const w = 1280, h = 240, f = 7000, R = 6371000, a = 3000/R;
                const rad = Math.PI/180, c = Math.cos(tilt*rad), s = Math.sin(tilt*rad);
                // 3 km 능선의 센서 좌표가 y = -x - 0.5가 되도록 지면 높이를 역산한다.
                function height(lat, lon) {
                    const t = Math.sin(lon*rad)/Math.tan(lat*rad);
                    const x = t*(f*c - 0.5*s)/(1 + t*s);
                    if (Math.abs(x) < 10) return NaN;
                    if (Math.abs(Math.cos(lat*rad)*Math.cos(lon*rad) - Math.cos(a)) > 1e-10)
                        return -1000;
                    const y = -x - 0.5;
                    const slope = (f*s - y*c)/Math.hypot(x, f*c + y*s);
                    return R/(Math.cos(a) - slope*Math.sin(a)) - R;
                }
                const site = {lat:0, lon:0, eye:0, az:0, alt:tilt, distance:3000, height};
                const {layer} = silhouette(site, w, h, f);
                const pixels = layer.getContext("2d").getImageData(0, 0, w, h).data;
                const alpha = (x,y) => pixels[4*(y*w+x)+3];
                let error = 0, gap = 0;
                for (let x = 530; x < 750; x++) {
                    if (Math.abs(x - 639.5) < 14) continue;
                    let y = 0;
                    while (y < h && !alpha(x,y)) y++;
                    error = Math.max(error, Math.abs(y - (759-x)));
                }
                for (let y = 0; y < h; y++) gap = Math.max(gap, alpha(640,y));
                return [error, gap];
            }""", tilt)
            self.assertLessEqual(error, 1, tilt)
            self.assertTrue(0 < gap < 255, gap)

    def test_map_click_reselects_exact_sample(self) -> None:
        self.serve_row(["858.99"] * 256)
        self.settings()
        # 화면 픽셀로 반올림하지 않고 실제 표본의 LatLng를 지도 클릭에 전달한다.
        self.page.evaluate("""() => L.Map.addInitHook(function () {
            if (this.getContainer().id === 'geo') window.forecastMap = this;
        })""")
        self.q("#calculate").click()
        self.q("#terrain").click()
        self.survey(138.6)
        samples = self.q("#geo .sample")
        expect(samples).to_have_count(77)
        for index in [38, *Random(48).sample(range(30, 37), 2)]:
            samples.nth(index).evaluate("""node => {
                const map = window.forecastMap;
                let point;
                map.eachLayer(layer => {
                    if (layer.getElement?.() === node) point = layer.getLatLng();
                });
                map.fire('click', {latlng: point});
            }""")
            self.assertEqual(samples.nth(index).get_attribute("aria-pressed"), "true", index)
            expect(self.q('#geo .sample[aria-pressed="true"]')).to_have_count(1)

    def test_shape_controls_wait_for_dem(self) -> None:
        rng = Random(50)
        row = [str(rng.randint(850, 900))] * 256
        for column in range(52, 61):
            row[column] = str(rng.randint(3500, 3776))
        self.serve_row(row)
        self.settings()
        self.page.add_init_script("""{
            const fetchTile = window.fetch.bind(window);
            const gate = new Promise(resolve => window.releaseTiles = resolve);
            window.fetch = async (url, options) => {
                if (String(url.url ?? url).includes('/xyz/dem/11/')) {
                    window.tilePending = true;
                    await gate;
                }
                return fetchTile(url, options);
            };
        }""")
        self.page.goto(self.root + "fuji.html", wait_until="commit")
        self.page.wait_for_function("() => window.tilePending")
        geometry, sample = self.q("#geometry"), self.q("#sample")
        pending = [geometry.is_disabled(), sample.is_disabled()]
        self.page.evaluate("window.releaseTiles()")
        self.map_ready()
        self.assertEqual(pending, [True, True])
        expect(geometry).to_be_enabled()
        expect(sample).to_be_enabled()
        geometry.select_option("area")
        expect(geometry).to_have_value("area")
        expect(self.q("#drawing")).to_be_visible()

    def test_vertex_edit_during_recalculation(self) -> None:
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.open_map("fuji.html")
        rng = Random(62)
        source, target = rng.sample(range(4), 2)
        height, delta = rng.randint(10, 13), rng.choice([0.5, 1.5])
        # 같은 이벤트에서 첫 계산 양보를 강제한다. 잠긴 입력은 focus()를 받지 못한다.
        focused = self.q("#sample").evaluate("""(button, index) => {
            const now = performance.now.bind(performance);
            let tick = now();
            performance.now = () => tick += 50;
            try { button.click(); } finally { delete performance.now; }
            const vertex = document.querySelector('#vertex');
            vertex.value = index;
            vertex.dispatchEvent(new Event('change'));
            const z = document.querySelector('#z');
            z.focus();
            return document.querySelector('#minute').disabled && document.activeElement === z;
        }""", source)
        self.assertTrue(focused, "재계산 중 높이 입력 불가")
        self.q("#z").fill(str(height))
        self.q("#z").press("Tab")
        self.q("#vertex").select_option(str(target))
        self.q("#measureKind").select_option("difference")
        self.q("#reference").select_option(str(source))
        self.q("#measured").fill(str(delta))
        self.q("#datum").select_option("NAP")
        self.q("#applyHeight").click()
        self.map_ready()
        self.page.reload(wait_until="commit")
        self.map_ready()
        for index, expected in [(source, height), (target, height + delta)]:
            self.q("#vertex").select_option(str(index))
            self.assertEqual(float(self.q("#z").input_value()), expected)
