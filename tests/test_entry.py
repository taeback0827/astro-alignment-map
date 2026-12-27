"""새 계획, 예제 가져오기와 캐시 없는 뒤로 가기 검증."""
from playwright.sync_api import expect

from tests.test_map import BrowserCase


class EntryTests(BrowserCase):
    def test_reload_and_revisit_open_editor(self):
        self.settings()
        for visit in (self.page.reload, self.settings):
            self.q("#calculate").click()
            expect(self.q("#clock")).to_be_visible()
            visit()
            expect(self.q("#calculate")).to_be_visible()
            expect(self.q("#forecast")).to_be_hidden()
            self.assertIsNone(self.page.evaluate("history.state?.forecast"))

    def test_example_back(self):
        self.page.add_init_script("""document.addEventListener("load", event => {
            if (event.target.src?.endsWith("/leaflet.js")) {
                L.Map.addInitHook(function () {
                    if (this.getContainer().id === "geo") window.testMap = this;
                });
            }
        }, true);""")
        self.settings()

        def camera():
            return self.page.evaluate("""() => {
                const {lat, lng} = testMap.getCenter();
                return [lat, lng, testMap.getZoom()];
            }""")

        self.q("#searchMode").select_option("each")
        self.q("#addPoint").click()
        self.q("#pointList input").nth(1).check()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#forecasts button").nth(1).click()
        self.q("#fixCandidate").click()
        self.q("#clock").fill("74")
        self.q(".leaflet-control-zoom-out").click()
        self.page.evaluate("() => { testMap.panBy([80, 45], {animate:false}); }")
        before = camera()
        original = self.q("#pinText").inner_text()
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.q("#forecast header a").click()
        self.minute(15)
        self.assertEqual(saved, self.page.evaluate("localStorage.shootingPlan"))
        self.page.go_back()
        expect(self.q("#clock")).to_be_visible()
        expect(self.q("#clock")).to_have_value("74")
        expect(self.q("#forecasts button").nth(1)).to_have_attribute("aria-pressed", "true")
        expect(self.q("#pinText")).to_have_text(original)
        for a, b in zip(before, camera()):
            self.assertAlmostEqual(a, b, places=6)
        self.assertEqual(saved, self.page.evaluate("localStorage.shootingPlan"))

    def test_new_and_import(self):
        self.page.goto(self.root + "index.html")
        expect(self.q("#lake-content")).to_be_hidden()
        expect(self.q("#resume")).to_have_attribute("aria-disabled", "true")
        self.q("#newPlan").click()
        expect(self.q("#angles")).to_contain_text("10.29°")
        lens = self.q("[name=focalLengthMm]")
        lens.fill("300")
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.page.goto(self.root)
        self.q("#newPlan").click()
        expect(self.q("#angles")).to_contain_text("10.29°")
        expect(lens).not_to_have_value("300")
        self.assertEqual(saved, self.page.evaluate("localStorage.shootingPlan"))
        self.page.goto(self.root)
        self.q("#start a").last.click()
        self.map_ready()
        self.minute(17)
        self.q("#importTime").click()
        expect(self.q("[name=startTime]")).to_have_value("20:17")
        expect(lens).to_have_value("300")
        self.page.reload()
        expect(self.q("[name=startTime]")).to_have_value("20:17")
