from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase, FLAT_DEM


class TargetProperties(BrowserCase):
    def check_target(self, selector: str, seed: int) -> None:
        control = self.q(selector)
        expect(control).to_be_visible()
        for width in Random(seed).sample(range(340, 421), 3):
            self.page.set_viewport_size({"width": width, "height": 800})
            height, width_px = control.evaluate("""el => {
                const rect = el.getBoundingClientRect();
                return [rect.height, rect.width];
            }""")
            self.assertGreaterEqual(min(height, width_px), 44, (selector, width, height, width_px))

    def fuji(self) -> None:
        self.page.route("**/xyz/dem/11/**", lambda r: r.fulfill(
            body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.open_map("fuji.html")

    def test_header_link(self) -> None:
        self.lake()
        self.check_target('header a[href="fuji.html"]', 166)

    def test_lake_slider(self) -> None:
        self.lake()
        self.check_target("#minute", 169)

    def test_compare_slider(self) -> None:
        self.lake()
        self.q("#add-site").click()
        self.q('[data-site="lot"]').press("Enter")
        self.q("#add-site").click()
        self.q("#open-compare").click()
        self.check_target("#compare-minute", 177)

    def test_foreground_checkbox(self) -> None:
        self.settings()
        self.check_target("#pointList input", 168)

    def test_plan_file_summary(self) -> None:
        self.settings()
        self.check_target("#planFiles summary", 191)

    def test_date_summary(self) -> None:
        self.settings()
        self.q("#calculate").click()
        self.check_target("#dates summary", 174)

    def test_coordinate_summary(self) -> None:
        self.settings()
        self.q("#calculate").click()
        self.check_target("details:has(> #coordinates) > summary", 173)

    def test_map_zoom(self) -> None:
        self.page.route("https://tile.openstreetmap.org/**", lambda r: r.abort())
        self.settings()
        self.q("#findPlace").press("Enter")
        self.check_target("#placeMap .leaflet-control-zoom-in", 172)

    def test_direction_summary(self) -> None:
        self.fuji()
        self.q("#grid button").nth(17).click()
        self.check_target("#shootingDirection summary", 188)

    def test_terrain_slider(self) -> None:
        self.fuji()
        self.check_target("#minute", 175)

    def test_enlarged_survey_label(self) -> None:
        self.fuji()
        button = self.q("#survey > form > button").first
        for width in Random(1751).sample(range(340, 421), 3):
            self.page.set_viewport_size({"width": width, "height": 800})
            fits = button.evaluate("""el => {
                el.style.fontSize = '32px';
                const text = document.createRange();
                text.selectNodeContents(el);
                const box = el.getBoundingClientRect();
                return [...text.getClientRects()].every(r => r.left >= box.left &&
                    r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom);
            }""")
            self.assertTrue(fits, width)
