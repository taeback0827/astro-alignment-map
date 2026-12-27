"""계획과 촬영지 사이에서 지도와 시각을 잃지 않는지 확인."""
import os
import unittest

from playwright.sync_api import expect

from tests.test_map import BrowserCase, READY_MS


class WorkspaceTests(BrowserCase):
    def go(self, section):
        button = self.q(f'[data-jump="{section}"]')
        button.click()
        expect(button).to_have_attribute("aria-current", "location")
        expect(self.q("#" + section)).to_be_focused()

    def test_phone_shortcuts_validate_and_return_to_map(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.settings()
        q = self.q
        self.go("savedBoard")
        expect(q("#planFiles summary")).to_be_in_viewport()
        self.go("settingsBlock")
        lens = q("[name=focalLengthMm]")
        lens.fill("0")
        q("#goCalculate").click()
        expect(lens).to_be_focused()
        expect(lens).to_be_in_viewport()
        expect(q("#forecast")).to_be_hidden()
        lens.fill("200")
        self.go("frameBlock")
        expect(q("#frame")).to_be_in_viewport()
        q("#overlap").click()
        q("#goCalculate").click()
        expect(q("#geo")).to_be_in_viewport()
        expect(q("#clock")).to_be_in_viewport()
        expect(q("#forecasts")).to_be_hidden()
        expect(q("#dayMap")).to_be_hidden()
        self.go("viewBoard")
        q("#fixCandidate").click()
        expect(q("#geo")).to_be_in_viewport()
        q("#clock").fill("10")
        self.go("viewBoard")
        expect(q("#clock")).to_be_in_viewport()
        q("#nextMatch").click()
        expect(q("#when")).to_have_text("01:11")
        expect(q("#geo")).to_be_in_viewport()
        self.go("timeBoard")
        q("#ranges button").first.click()
        expect(q("#when")).to_have_text("01:12")
        expect(q("#geo")).to_be_in_viewport()
        self.go("fieldBoard")
        expect(q("#weather summary")).to_be_in_viewport()
        self.go("mapBoard")
        expect(q("#geo")).to_be_in_viewport()
        q("#edit").click()
        expect(q("#pointList")).to_be_in_viewport()

    def test_desktop_keeps_the_map_and_time_while_using_tools(self):
        self.settings()
        q = self.q
        q("#calculate").click()
        expect(q("#estimate")).to_be_hidden()
        self.assertLess(q("#geo").bounding_box()["x"], q("#viewBoard").bounding_box()["x"])
        for section in ["timeBoard", "surveyBoard", "fieldBoard"]:
            self.go(section)
            expect(q("#geo")).to_be_in_viewport(ratio=.95)
            expect(q("#clock")).to_be_in_viewport()
        q("#mapSettings summary").click()
        expect(q("#estimate")).to_be_in_viewport()
        q("#both").click()
        expect(q("#estimate")).to_be_hidden()
        expect(q("#geo")).to_be_in_viewport()
        self.go("viewBoard")
        q("details:has(> #coordinates) > summary").click()
        q("#coordinates [name=lat]").fill("35.338")
        q("#coordinates [name=lon]").fill("138.600")
        q("#coordinates button").click()
        expect(q("#pinText")).to_contain_text("35.338000, 138.600000")
        expect(q("#geo")).to_be_in_viewport()
        self.go("fieldBoard")
        q("#edit").click()
        q("#goCalculate").click()
        self.go("viewBoard")
        expect(q("#geo")).to_be_in_viewport()

    def test_compact_nav_with_enlarged_type(self):
        self.settings()
        for stage in ["planNav", "resultNav"]:
            for width, scale in [(320, 100), (360, 125), (320, 200), (390, 200), (1024, 200)]:
                self.page.set_viewport_size({"width": width, "height": 820})
                self.page.evaluate("size => document.documentElement.style.fontSize = size", f"{scale}%")
                metrics = self.q("#" + stage).evaluate("""nav => {
                    const buttons = [...nav.querySelectorAll('button')];
                    return [document.documentElement.scrollWidth,
                        buttons.every(b => b.clientWidth + 1 >= b.scrollWidth && b.offsetHeight >= 44)];
                }""")
                self.assertLessEqual(metrics[0], width, (stage, width, scale))
                self.assertTrue(metrics[1], (stage, width, scale))
            if stage == "planNav":
                self.q("#goCalculate").click()
                expect(self.q("#forecast")).to_be_visible()

    @unittest.skipUnless(os.environ.get("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_lake_moon_on_phone_switches_between_preview_and_map(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        q = self.q
        self.page.goto(self.root + "plan.html?example=fuji-moon")
        q("#packFile").set_input_files(os.environ["FUJI_PACK_ZIP"])
        expect(q("#photoSource")).to_contain_text("국토지리원 DEM", timeout=45000)
        for width, height, scale, section in [
            (844, 390, 100, "mapBoard"), (568, 320, 100, "mapBoard"),
            (1440, 900, 200, "fieldBoard"), (320, 568, 200, "mapBoard")
        ]:
            self.page.set_viewport_size({"width": width, "height": height})
            self.page.evaluate("s => document.documentElement.style.fontSize = s", f"{scale}%")
            self.go(section)
            expect(q("#clock")).to_be_in_viewport(ratio=.95)
            expect(q("#geo")).to_be_in_viewport(ratio=.95)
            nav = q("#resultNav").bounding_box()
            self.assertGreaterEqual(q("#geo").bounding_box()["y"], nav["y"] + nav["height"] - 1)
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.evaluate("document.documentElement.style.fontSize = ''")
        q("#clock").fill("284")
        self.go("viewBoard")
        expect(q("#photoView")).to_be_in_viewport()
        expect(q("#clock")).to_be_in_viewport()
        expect(q("#skyKey")).to_contain_text("화면 밖")
        q("#forward").click()
        expect(q("#when")).to_have_text("04:45")
        expect(q("#photoView")).to_be_in_viewport()
        expect(q("#nextMatch")).to_contain_text("17:59")
        q("#nextMatch").click()
        expect(q("#when")).to_have_text("17:59")
        expect(q("#geo")).to_be_in_viewport()
        self.go("viewBoard")
        expect(q("#photoView")).to_be_in_viewport()
        expect(q("#photoSight")).to_contain_text("건물 통과", timeout=READY_MS)
        expect(q("#photoTitle")).to_contain_text("접근 미확인")
        q("#nextMatch").click()
        expect(q("#timeHeading")).to_be_in_viewport()
        self.go("viewBoard")
        q("#unfix").click()
        expect(q("#siteView")).to_be_hidden()
        expect(q("#pinText")).to_be_visible()
