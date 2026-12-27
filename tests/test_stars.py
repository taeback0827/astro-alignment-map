from playwright.sync_api import expect
from tests.test_map import BrowserCase, FLAT_DEM


class StarTests(BrowserCase):
    def test_star_group(self):
        self.settings()
        self.q("[name=target]").select_option("custom")
        self.q("#orionStars").click()
        rows = self.q(".starRow")
        expect(rows).to_have_count(2)
        rows.last.locator("[data-key=role]").select_option("optional")
        rows.first.locator("[data-key=dec]").fill("91")
        expect(self.q("#targetProblem")).to_contain_text("적위")
        rows.first.locator("[data-key=dec]").fill("-00:17:56.7")
        self.page.reload()
        expect(rows.last.locator("[data-key=role]")).to_have_value("optional")
        expect(rows.first.locator("[data-key=dec]")).to_have_value("-00:17:56.7")
        self.q("#orionStars").click()
        for width, size in ((1280, 100), (360, 100), (360, 150)):
            self.page.set_viewport_size({"width": width, "height": 920})
            self.page.evaluate("size => document.documentElement.style.fontSize = size + '%'", size)
            self.assertTrue(self.q("#starGroup").evaluate("e => e.scrollWidth <= e.clientWidth + 1"))
        self.page.set_viewport_size({"width": 1280, "height": 960})
        self.page.evaluate("document.documentElement.style.fontSize = ''")
        self.q("#overlap").click()
        for name, value in (("targetName", "중앙"), ("ra", "00:42:44.330"), ("dec", "+41:16:07.50"),
                            ("toleranceDeg", "0.6"), ("rollDeg", "15")):
            self.q(f"[name={name}]").fill(value)
        for i, ra in enumerate(("00:40", "00:45")):
            for key, value in (("targetName", ("왼쪽", "오른쪽")[i]), ("ra", ra), ("dec", "+41:16")):
                rows.nth(i).locator(f"[data-key={key}]").fill(value)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.q("#calculate").click()
        self.page.wait_for_url("**/fuji.html?point=*")
        self.map_ready(timeout=45000)
        expect(self.q("#minute")).to_have_value("72")
        expect(self.q("#summary")).to_contain_text("오른쪽 (필수)")
        expect(self.q("#starPlaces")).to_be_visible()
        self.open_map("fuji.html?lat=35.2958&lon=138.8255", timeout=45000)
        expect(self.q("#minute")).to_have_value("72")
        expect(self.q("#starPlaces")).to_contain_text("동시 통과 0곳")
        self.q("#starPlaces button").click()
        details = self.q("#starDetails")
        expect(details).to_contain_text("기울기 15°")
        expect(details.locator("div")).to_have_count(3)
        expect(details.locator("div").last).to_contain_text("건물 자료 부족")
        self.assertEqual(self.q("#grid .match").count(), 0)
        for size in (100, 150):
            self.page.set_viewport_size({"width": 360, "height": 920})
            self.page.evaluate("size => document.documentElement.style.fontSize = size + '%'", size)
            self.assertTrue(details.evaluate("e => e.scrollWidth <= e.clientWidth + 1"))
        self.q("#clear").click()
        expect(details).to_be_hidden()
