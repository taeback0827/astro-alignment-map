from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase
from tests.test_navigation_properties import luminance


class AccessProperties(BrowserCase):
    def test_first_calculation_before_extra_edits(self):
        self.settings()
        for target in Random(170).sample(["moon", "M31"], 2):
            self.q("[name=target]").select_option(target)
            order = self.page.evaluate("""() => {
                const nodes = [...document.querySelectorAll('button, input, select')];
                return ['[name=target]', '#calculate', '#addPoint'].map(s =>
                    nodes.indexOf(document.querySelector(s)));
            }""")
            self.assertGreaterEqual(min(order), 0)
            self.assertEqual(order, sorted(order))

    def test_zone_description(self):
        self.settings()
        zone = self.q("[name=timeZone]")
        for city in Random(1701).sample(["Tokyo", "Seoul"], 2):
            zone.fill("Asia/" + city)
            description = zone.evaluate("""el => (el.getAttribute("aria-describedby") || "")
                .split(" ").map(id => document.getElementById(id)?.textContent).join(" ")""")
            self.assertIn("현지", description)
            self.assertIn(city, description)

    def test_day_input_border(self):
        self.settings()
        for name in Random(1702).sample(["focalLengthMm", "radiusKm", "timeZone"], 3):
            border = self.q(f"[name={name}]").evaluate("el => getComputedStyle(el).borderTopColor")
            self.assertGreaterEqual(1.05 / (luminance(border) + .05), 3, name)

    def test_summary_before_initialization(self):
        self.settings()
        self.page.route("**/fuji.js", lambda r: r.fulfill(content_type="text/javascript", body=""))
        for width in Random(201).sample([375, 1280], 2):
            self.page.set_viewport_size({"width": width, "height": 844})
            self.page.goto(self.root + "fuji.html")
            self.assertTrue(self.q("#dates").evaluate(
                "el => !!el.querySelector('summary')?.textContent.trim()"))

    def test_place_action_at_night(self):
        self.page.route("https://tile.openstreetmap.org/**", lambda r: r.abort())
        self.settings()
        self.q("button.night:visible").press("Space")
        for width in Random(198).sample([390, 1280], 2):
            self.page.set_viewport_size({"width": width, "height": 844})
            self.q("#findPlace").press("Enter")
            button = self.q("#applyPlace")
            expect(button).to_be_disabled()
            color = button.evaluate("el => getComputedStyle(el).backgroundColor")
            self.assertLess(luminance(color), .5)
            self.page.keyboard.press("Escape")

    def test_roof_slider(self):
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").nth(2).click()
        self.q("#delftTime").click()
        self.q("#cameras button").nth(5).click()
        slider = self.q("#roofMinute")
        expect(slider).to_be_visible()
        for width in Random(172).sample(range(340, 421), 3):
            self.page.set_viewport_size({"width": width, "height": 800})
            self.assertGreaterEqual(slider.evaluate("el => el.getBoundingClientRect().height"), 44)
