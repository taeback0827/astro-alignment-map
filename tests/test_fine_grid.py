from playwright.sync_api import expect

from tests.test_map import BrowserCase, FLAT_DEM


class FineGrid(BrowserCase):
    def test_right_edge_stays_inside_plot(self):
        self.page.route("**/xyz/dem/11/**", lambda r: r.fulfill(
            body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).press("Enter")
        self.q("#refine").click()
        dots = self.q("#plot i")
        expect(dots).to_have_count(676, timeout=20000)
        for width in (390, 1280):
            self.page.set_viewport_size({"width": width, "height": 960})
            inside = self.q("#plot").evaluate("""plot => {
                const box = plot.getBoundingClientRect();
                return [...plot.querySelectorAll("i")].every(dot => {
                    const r = dot.getBoundingClientRect();
                    return r.width > 0 && r.left >= box.left && r.right <= box.right;
                });
            }""")
            self.assertTrue(inside, width)
            for index in (179, 675):
                dot = dots.nth(index)
                dot.click()
                expect(self.q("#finePoint")).to_have_text(dot.get_attribute("title"))
