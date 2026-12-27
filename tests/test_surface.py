from tests.test_map import BrowserCase, FLAT_DEM, expect


class SurfaceTests(BrowserCase):
    def test_surface(self):
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.open_map("fuji.html")
        self.q("#grid button").nth(17).click()
        panel = self.q("#surface")
        panel.locator("summary").click()
        result = self.q("#surfaceResult")
        expect(result).to_contain_text("표면·수목 미확인")
        eye = self.q("#surfaceEye").inner_text()
        self.q("#surfaceExample").click()
        expect(result).to_contain_text("수관 간섭 가능")
        expect(result).to_contain_text("866.99")
        expect(result).to_contain_text("달 중심")
        for width, size in [(1280, 100), (360, 100), (360, 150)]:
            self.page.set_viewport_size({"width": width, "height": 960})
            self.page.evaluate("s => document.documentElement.style.fontSize = s + '%'", size)
            self.assertTrue(panel.evaluate("""p => [p, ...p.querySelectorAll('p, input, textarea, button')]
                .every(el => el.scrollWidth <= el.clientWidth + 1)"""))
        rows = self.q("#surfaceRows")
        rows.fill(rows.input_value().rsplit(",", 2)[0] + ", 870, DSM")
        expect(result).to_contain_text("미분류 표면 간섭 가능")
        expect(result).to_contain_text("870.00")
        expect(self.q("#surfaceEye")).to_have_text(eye)
        before = result.inner_text()
        self.q("#minute").fill("41")
        self.assertNotEqual(before, result.inner_text())
        rows.fill("invalid")
        expect(result).to_contain_text("1행")
        self.q("#surfaceClear").click()
        expect(result).to_contain_text("표면·수목 미확인")
        self.q("#clear").click()
        expect(panel).to_be_hidden()
