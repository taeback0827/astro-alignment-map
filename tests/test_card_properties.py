from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase


class CardProperties(BrowserCase):
    def test_independent_pin_is_not_a_vertex(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            const {latitude, longitude} = plan;
            const east = 111195 * Math.cos(latitude * Math.PI / 180);
            plan.shape = {type:"area", source:"manual", rule:"fixed", index:-1,
                tie:"left", percent:50, errorM:0, pin:[latitude,longitude,12],
                vertices:[[-15,-15],[-15,15],[15,15],[15,-15]].map(([n,e]) =>
                    [latitude + n / 111195, longitude + e / east, 12])};
            plan.options.points.find(p => p.active).shape = plan.shape;
            localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html")
        self.q("#minute").fill("60")
        for index in Random(78).sample([36, 42], 2):
            self.q("#grid button").nth(index).click()
            self.q("#add-site").click()
        self.q("#open-compare").click()
        self.q(".placement [name=action]").select_option(index=1)
        photos = self.q("#views .photo")
        expect(photos).to_have_count(2)
        picker = self.q(".placement [name=reference]")
        for photo in photos.all():
            photo.click()
            options = picker.locator("option").all_text_contents()
            self.assertTrue(options)
            self.assertFalse(any("· 0번" in item for item in options), options)
            for index in range(1, len(options)):
                picker.select_option(index=index)
                self.assertFalse(self.q("#reference-detail").inner_text().startswith("0번"))

    def test_roof_missing_sky_source(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        self.q("[name=focalLengthMm]").fill("20")
        self.q("[name=toleranceDeg]").fill("40")
        self.open_map("fuji.html")
        self.q("#delftMode").select_option("flat")
        self.map_ready()
        self.q("[name=moonCriterion]").select_option("center")
        self.q("#period").select_option("720")
        self.map_ready()
        self.q("#minute").fill("810")
        for n in Random(51).sample([1, 2, 3], 2):
            self.q("#grid button").nth(n - 1).click()
            self.q("#add-site").click()
        self.q("#open-compare").click()
        directions = self.q("#views .direction")
        expect(directions).to_have_count(2)
        for n in range(2):
            text = directions.nth(n).inner_text()
            self.assertTrue("천체 방향 건물 미확인" in text or
                            "달 중심 시선 자료 부족 · 26270 높이 없음" in text, text)
            self.assertNotIn("천체 방향 지형 미확인", text)

    def test_grid_labels(self):
        for pixels in Random(219).sample([20, 22, 24], 3):
            self.settings()
            self.page.evaluate("n => document.documentElement.style.fontSize = n + 'px'", pixels)
            self.q("#calculate").click()
            expect(self.q("#geo .degree").first).to_be_visible()
            labels = self.q("#geo").evaluate("""el => {
                const box = el.getBoundingClientRect();
                return [...el.querySelectorAll('.degree')].map(label => {
                    const range = document.createRange();
                    range.selectNodeContents(label);
                    const rect = range.getBoundingClientRect();
                    return [rect.left - box.left, box.right - rect.right, range.getClientRects().length];
                });
            }""")
            for left, right, rows in labels:
                self.assertGreaterEqual(min(left, right), 0, labels)
                self.assertEqual(rows, 1)
