import os

from playwright.sync_api import expect
from tests.test_map import BrowserCase, ROOT


class RatioTests(BrowserCase):
    def test_ratio_map_and_pin(self):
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
        self.open_map("fuji.html?point=1")
        self.q("#period").select_option("840")
        self.q("#minute").fill("880")
        self.q("#grid button").nth(38).click()
        before = self.page.evaluate("localStorage.shootingPlan")
        panel = self.q("#ratioPanel")
        panel.locator("summary").click()
        self.q("#ratioB").select_option("2")
        pin = self.q("#ratioPin")
        expect(pin).to_contain_text("고정 39번")
        for text in ["달 지름", "A #1", "B #2", "달 정렬 #1", "화면"]:
            expect(pin).to_contain_text(text)
        value = pin.locator("strong").inner_text().split(" · ")[1].split("배")[0]
        self.q("#ratioTarget").fill(value)
        self.q("#ratioTarget").blur()
        matched = self.q("#grid [data-ratio]")
        self.assertGreater(matched.count(), 0)
        self.assertLess(matched.count(), 77)
        self.assertIn("범위 안", self.q("#grid button").nth(38).get_attribute("aria-label"))
        for width, zoom in [(1280, 100), (360, 100), (360, 150)]:
            self.page.set_viewport_size({"width": width, "height": 960})
            self.page.evaluate("z => document.documentElement.style.fontSize = z + '%'", zoom)
            self.assertTrue(panel.evaluate("el => el.scrollWidth <= el.clientWidth"))
            if os.environ.get("RATIO_CAPTURE"):
                panel.screenshot(path=ROOT / "docs" / f"95-ratio-{width}-{zoom}.png")
        self.q("#grid button").nth(37).click()
        expect(pin).to_contain_text("고정 38번")
        self.assertNotEqual(pin.locator("strong").inner_text().split(" · ")[1].split("배")[0], value)
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), before)
        self.q("#sample").click()
        before = self.page.evaluate("localStorage.shootingPlan")
        self.map_ready()
        expect(pin).to_contain_text("달 지름")
        self.q("#all").click()
        self.assertIn("배", self.q('[role="img"][aria-label^="촬영 표본 38 "]').first.get_attribute("aria-label"))
        self.q("#ratioTolerance").fill("-1")
        expect(matched).to_have_count(0)
        expect(pin).to_be_empty()
        self.q("#ratioTolerance").fill("0.1")
        self.q("#ratioA").select_option("2")
        expect(self.q("#ratioCount")).to_contain_text("서로 다른")
        self.q("#ratioB").select_option("")
        expect(pin).to_be_empty()
        expect(self.q("#ratioCount")).to_be_empty()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), before)
