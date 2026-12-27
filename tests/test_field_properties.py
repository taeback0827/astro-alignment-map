"""현장 확인, 사진 검사와 저장된 촬영 설정의 경계 조건."""
import base64
from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase


class FieldProperties(BrowserCase):
    def open_field(self) -> None:
        self.settings()
        self.page.evaluate("""() => {
            Object.defineProperty(navigator, "geolocation", {value: {
                getCurrentPosition(ok, fail) {
                    window.answer = accuracy => {
                        if (accuracy === null) return fail({code: 1});
                        ok({coords: {latitude: 35.335462, longitude: 138.896367, accuracy},
                            timestamp: Date.now()});
                    };
                }
            }});
        }""")
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#fieldCheck summary").click()

    def test_reopen_discards_late_location(self) -> None:
        self.open_field()
        rng = Random(85)
        locate = self.q("#locateOnce")
        status = self.q("#fieldStatus")
        marker = self.q("#geo .field-position")
        for turns in rng.sample(range(1, 4), 3):
            locate.click()
            expect(locate).to_be_disabled()
            # 같은 작업에서 닫고 열어 toggle을 합친다. 관찰자 실행 전후 모두 검사한다.
            self.q("#fieldCheck summary").evaluate("""(summary, turns) => {
                for (let i = 0; i < turns; i++) {
                    summary.click();
                    summary.click();
                }
                if (turns === 1) window.answer(10);
            }""", turns)
            if turns > 1:
                self.page.evaluate("turns => window.answer(turns === 2 ? null : 12)", turns)
            self.assertTrue(self.q("#fieldCheck").evaluate("el => el.open"))
            self.assertEqual(status.inner_text(), "")
            expect(marker).to_have_count(0)
            expect(locate).to_be_enabled()
            radius = rng.randint(15, 30)
            locate.click()
            self.page.evaluate("accuracy => window.answer(accuracy)", radius)
            expect(status).to_contain_text(f"정확도 반경 {radius}.0 m")
            expect(marker).to_have_count(1)

    def test_tiny_radius_keeps_precision_and_ring(self) -> None:
        self.open_field()
        rng = Random(226)
        for mm in (rng.randint(1, 9), rng.randint(11, 49), rng.randint(51, 99)):
            radius = mm / 1000
            self.q("#locateOnce").click()
            self.page.evaluate("accuracy => window.answer(accuracy)", radius)
            status = self.q("#fieldStatus")
            expect(status).to_contain_text("정확도 반경")
            self.assertIn(f"정확도 반경 {radius} m · 주변 8곳", status.inner_text())

    def test_invalid_holdout_clears_residual(self) -> None:
        # 격자 중앙의 지면 0 m, 삼각대 1.6 m. 교차 지형은 검사점 검증에 필요 없다.
        tile = "\n".join([",".join(["0"] * 256)] * 256)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                    headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            const point = {latitude: 35.356, longitude: 138.85, elevationM: 1.72};
            Object.assign(plan, point);
            Object.assign(plan.options.points.find(p => p.active), point);
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html")
        q = self.q
        expect(q("#location")).to_contain_text("고정하세요")
        q("#grid button").nth(38).click()
        q("#fieldOpen").click()
        q("#fieldOriginal").check()
        png = self.page.evaluate("""() => {
            const canvas = document.createElement("canvas");
            canvas.width = 1200;
            canvas.height = 800;
            return canvas.toDataURL().split(",")[1];
        }""")
        q("#fieldFile").set_input_files({"name": "field.png", "mimeType": "image/png",
                                         "buffer": base64.b64decode(png)})
        expect(q("#fieldCanvas")).to_be_visible()
        # test_map의 정북 수평 사진: 네 기준점과 독립된 검사점.
        names = ("X", "Y", "Lat", "Lon", "Elevation")
        controls = (
            (180, 140, 35.35891189930, 138.84892531731, 62.119532),
            (1020, 140, 35.35891189930, 138.85107468269, 62.119532),
            (1020, 660, 35.35891189930, 138.85107468269, -58.541290),
            (180, 660, 35.35891189930, 138.84892531731, -58.541290),
        )
        for point in controls:
            for name, value in zip(names, point):
                q("#field" + name).fill(str(value))
            q("#fieldAdd").click()
        holdout = (780, 470, 35.35893440585, 138.85046132342, -14.480485)
        for name, value in zip(names, holdout):
            q("#field" + name).fill(str(value))
        check, inspect, status = q("#fieldCheck"), q("#fieldInspect"), q("#fieldStatus")
        check.click()
        expect(status).to_contain_text("검사 오차 0.00 px")
        expect(inspect).to_be_enabled()
        rng = Random(224)
        for name, value, maximum in zip(names, holdout, (1200, 800, 90, 180, 10000)):
            field = q("#field" + name)
            for invalid in ("", str(maximum + rng.randint(1, 9))):
                field.fill(invalid)
                check.click()
                expect(inspect).to_be_disabled()
                self.assertNotIn("검사 오차", status.inner_text(), (name, invalid))
                expect(status).to_contain_text("해발")
                field.fill(str(value))
                check.click()
                expect(status).to_contain_text("검사 오차 0.00 px")
                expect(inspect).to_be_enabled()

    def test_invalid_contact_tolerance_uses_default_window(self) -> None:
        self.settings()
        original = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
        rng = Random(105)
        for tolerance in (rng.randint(21, 99) / 100, -rng.randint(1, 20) / 100, 0.2):
            self.page.evaluate("plan => { localStorage.shootingPlan = JSON.stringify(plan); }",
                               {**original, "contactToleranceDeg": tolerance})
            self.page.reload()
            self.q("[name=elevationM]").fill("200")
            self.q("[name=cameraM]").fill("50")
            self.q("[name=startTime]").fill("02:04")
            self.q("[name=offsetYDeg]").fill("0.25")
            self.q("[name=toleranceDeg]").fill("0.02")
            self.q("#calculate").click()
            self.q("#fixCandidate").click()
            self.q("#refraction summary").click()
            self.q("#refractionRule").select_option("lower")
            self.q("#compareRefraction").click()
            result = self.q("#refractionResult").inner_text()
            if tolerance == 0.2:
                self.assertIn("≤ 0.2°", result)
            else:
                self.assertIn("≤ 0.02°", result)
                self.assertIn("02:03:53–02:04:01", result)
                self.assertIn("확인 구간 내 없음", result)

    def test_sensor_conflict_preserves_draft_lens(self) -> None:
        self.settings()
        original = self.page.evaluate("localStorage.shootingPlan")
        rng = Random(101)
        for axis, value in (("Width", rng.randint(29, 34)), ("Height", rng.randint(18, 23))):
            self.page.evaluate("saved => { localStorage.shootingPlan = saved; }", original)
            self.settings()
            other = self.context.new_page()
            other.goto(self.page.url)
            expect(other.locator("#angles")).to_contain_text("10.29°")
            self.q("#equipment > summary").click()
            self.q("#recordArea").select_option("crop")
            self.q("#cropWidth").fill("24")
            self.q("#cropHeight").fill("16")
            self.q("#equipment details summary").click()
            self.q("#referenceDistance").fill("1000")
            self.q("#referenceWidth").fill("100")
            self.q("#applyMeasured").click()
            expect(self.q("#angles")).to_contain_text("5.72°")
            other.locator(f"[name=sensor{axis}Mm]").fill(str(value))
            expect(other.locator("#latestValues")).to_contain_text("240")
            other.locator("#applyChanges").click()
            expect(other.locator("#conflict")).to_be_hidden()
            saved = other.evaluate("JSON.parse(localStorage.shootingPlan)")
            expected = (value, 24, 200) if axis == "Width" else (36, value, 200)
            self.assertEqual((saved["sensorWidthMm"], saved["sensorHeightMm"],
                              saved["focalLengthMm"]), expected)
            self.assertNotIn("camera", saved)
            other.close()
