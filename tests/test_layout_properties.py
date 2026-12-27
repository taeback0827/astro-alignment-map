"""Browser properties for the map, terrain refresh and photo editor."""
from datetime import datetime, timedelta, timezone
from random import Random

from playwright.sync_api import Route, expect

from tests.test_map import BrowserCase, FLAT_DEM


TILES = "https://cyberjapandata.gsi.go.jp/xyz/dem/11/**"
MARKERS = '#shapeMap [aria-label^="촬영 표본 "]'


def flat(route: Route) -> None:
    route.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"})


class LayoutProperties(BrowserCase):
    def fuji(self, *, shape: str = "", failed: bool = False) -> None:
        self.page.route(TILES, (lambda route: route.abort()) if failed else flat)
        self.settings()
        if shape:
            self.page.evaluate("""source => {
                const p = JSON.parse(localStorage.shootingPlan);
                p.shape = {type:"line", source, index:1, rule:"fixed", percent:50,
                    tie:"left", errorM:0, vertices:[[35.361,138.73,3776],[35.36,138.73,3650]]};
                p.options.points.find(q => q.active).shape = p.shape;
                localStorage.shootingPlan = JSON.stringify(p);
            }""", shape)
        self.open_map("fuji.html")

    def widths(self, seed: int) -> list[int]:
        rng = Random(seed)
        return [390, rng.randint(360, 383), rng.randint(412, 480)]

    def test_coordinate_digits_fit(self) -> None:
        self.fuji()
        for width in self.widths(13):
            self.page.set_viewport_size({"width": width, "height": 844})
            for name, value in (("lat", "35.349496605"), ("lon", "138.852756342")):
                field = self.q(f'#survey form input[name="{name}"]')
                field.fill(value)
                spare = field.evaluate("""el => {
                    const s = getComputedStyle(el);
                    const ctx = document.createElement('canvas').getContext('2d');
                    ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
                    return el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
                        - ctx.measureText(el.value).width;
                }""")
                self.assertGreaterEqual(spare, 0, (width, name))

    def night_edges(self, selector: str, prop: str = "borderTopColor") -> None:
        values = self.q(selector).evaluate_all(r"""(items, prop) => items.map(el => {
            const lum = color => color.match(/\d+/g).slice(0, 3).map(n => n / 255)
                .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
                .reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
            let panel = el.parentElement;
            while (getComputedStyle(panel).backgroundColor === 'rgba(0, 0, 0, 0)')
                panel = panel.parentElement;
            const s = getComputedStyle(el), a = lum(s[prop]), b = lum(getComputedStyle(panel).backgroundColor);
            return [el.id || el.name, lum(s.backgroundColor), (Math.max(a,b)+.05)/(Math.min(a,b)+.05)];
        })""", prop)
        self.assertTrue(values, selector)
        for name, background, ratio in values:
            self.assertLess(background, .15, name)
            self.assertGreaterEqual(ratio, 3, name)

    def test_night_dates(self) -> None:
        self.settings()
        self.q("#calculate").click()
        self.q("button.night:visible").press("Space")
        self.q("#dates summary").press("Enter")
        for day in Random(89).sample(range(20, 25), 2):
            self.q("#dates [name=until]").fill(f"2026-12-{day}")
            self.night_edges("#dates input:visible", "color")
        self.lake()
        self.minute(15)
        self.night_edges("#earlier, #later", "color")
        self.q("#enter-point").press("Enter")
        self.night_edges("#cancel-point", "color")

    def test_night_coordinates(self) -> None:
        self.lake()
        self.q("button.night:visible").press("Space")
        self.q("#enter-point").press("Enter")
        for name in Random(95).sample(["east", "north"], 2):
            field = self.q(f"#coordinates [name={name}]")
            for value in (int(field.get_attribute("min")), int(field.get_attribute("max")) + 1):
                field.fill(str(value))
                field.press("Tab")
                self.night_edges("#coordinates input")

    def test_night_lens_focus(self) -> None:
        self.settings()
        self.q("button.night:visible").press("Space")
        lens = "#plan [name=focalLengthMm]"
        for value in Random(94).sample(["0", "-1"], 2):
            self.q(lens).fill(value)
            self.q("#calculate").press("Enter")
            expect(self.q(lens)).to_have_attribute("aria-invalid", "true")
            self.q(lens).press("Tab")
            self.page.keyboard.press("Shift+Tab")
            expect(self.q(lens)).to_be_focused()
            self.night_edges(lens, "outlineColor")
            self.night_edges(lens)
        self.q(lens).fill("200")
        self.q("#calculate").press("Enter")
        self.night_edges("#departure, #setupMinutes")

    def test_night_terrain(self) -> None:
        self.fuji()
        grid = self.q("#grid button")
        for index in Random(91).sample(range(77), 2):
            grid.nth(index).press("Enter")
            self.q("button.night:visible").press("Space")
            expect(grid.nth(index)).to_have_attribute("aria-pressed", "true")
            self.night_edges("#bearing, #spread, #accessFile")
            light = grid.evaluate_all(r"""els => els.map(el => {
                const rgb = getComputedStyle(el).backgroundColor.match(/\d+/g).slice(0,3).map(Number);
                return (Math.max(...rgb) + Math.min(...rgb)) / 510;
            })""")
            self.assertLessEqual(max(light), .34)
            self.q("button.night:visible").press("Space")

    def test_forecast_controls(self) -> None:
        self.settings()
        self.q("#overlap").click()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        for width in self.widths(96):
            self.page.set_viewport_size({"width": width, "height": 844})
            plus, minus = self.q("#geo .leaflet-control-zoom a").evaluate_all(
                "els => els.map(el => el.getBoundingClientRect().toJSON())")
            self.assertGreater(plus["height"], 0)
            self.assertAlmostEqual(plus["top"], minus["top"], delta=.5)
            self.assertGreaterEqual(minus["left"] - plus["right"], 7.5)
            self.q("button.night:visible").press("Space")

    def test_night_actions(self) -> None:
        self.settings()
        self.q("[name=target]").select_option("M31")
        self.q("[name=date]").fill("2026-12-19")
        self.q("[name=startTime]").fill("01:17")
        self.q("[name=toleranceDeg]").fill("0.25")
        self.q("[name=focalLengthMm]").fill("150")
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#m31Sky button[aria-pressed]").click()
        expect(self.q("#skyPass button").first).to_be_visible()
        self.q("button.night:visible").press("Space")
        for width in self.widths(97):
            self.page.set_viewport_size({"width": width, "height": 844})
            self.night_edges("#skyPass button:not([aria-pressed=true])")
            self.night_edges("#forecast :is(#previous, #forward, #edit):enabled")

    def test_plan_clock(self) -> None:
        self.fuji()
        self.q("#grid button").nth(17).press("Enter")
        for minute in Random(90).sample(range(40, 44), 3):
            self.q("#minute").fill(str(minute))
            expect(self.q("#detail")).to_contain_text(f"2026-12-20 00:{minute}:00")
            expect(self.q("#localTime")).to_contain_text(f"00:{minute}")
            expect(self.q("#localTime")).to_contain_text("UTC+9")

    def test_card_clock(self) -> None:
        instant = datetime(2026, 12, 31, 15, 7, Random(97).randrange(60), tzinfo=timezone.utc)
        self.page.clock.set_fixed_time(instant)
        self.fuji()
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).press("Enter")
        with self.page.expect_download() as saved:
            self.q("#saveCard").press("Enter")
        card = saved.value.path().read_text(encoding="utf-8")
        local = instant.astimezone(timezone(timedelta(hours=9)))
        self.assertIn(local.strftime("%Y-%m-%d %H:%M:%S"), card)

    def test_phase_pairs(self) -> None:
        self.fuji()
        for width in self.widths(93):
            self.page.set_viewport_size({"width": width, "height": 844})
            self.q("#filterPhase").press("Space")
            self.map_ready()
            box = self.q("#phase").evaluate("""el => {
                const rect = id => el.querySelector(id).getBoundingClientRect();
                const c = el.querySelector('#filterPhase'), label = c.labels[0].getBoundingClientRect();
                const a = rect('#phaseMin'), b = rect('#phaseMax'), check = rect('#filterPhase');
                return [a.top-b.top, b.left-a.right, check.top+check.height/2-label.top-label.height/2];
            }""")
            self.assertAlmostEqual(box[0], 0, delta=1)
            self.assertGreater(box[1], 0)
            self.assertAlmostEqual(box[2], 0, delta=2)
            for select in ("#period", "#trend"):
                self.assertTrue(self.q(select).evaluate(
                    "s => [...s.labels].some(l => l.getClientRects().length && l.firstChild.textContent.trim())"))

    def test_pending_verdict(self) -> None:
        self.settings()
        held = []
        self.page.route(TILES, lambda route: held.append(route))
        try:
            with self.page.expect_request(TILES):
                self.page.goto(self.root + "fuji.html", wait_until="domcontentloaded")
            expect(self.q("#minute")).to_be_disabled()
            pending = self.q('#fixed > p[role=status]:visible')
            self.assertTrue(any(text.strip() for text in pending.all_inner_texts()))
            self.assertEqual(self.q("#dates > summary").count(), 1)
        finally:
            self.page.route(TILES, flat)
            for route in held:
                flat(route)
        self.map_ready()
        self.assertEqual(pending.count(), 0)

    def test_retry_replaces_samples(self) -> None:
        self.fuji(failed=True)
        dots = self.q("#grid button")
        self.q("#minute").fill("41")
        expect(self.q("#grid .unknown")).to_have_count(77)
        colors = "els => els.map(el => getComputedStyle(el).backgroundColor)"
        before = dots.evaluate_all(colors)
        for index in Random(98).sample(range(77), 2):
            dots.nth(index).press("Enter")
            self.q("#add-site").press("Enter")
        expect(self.q("#saved-sites button")).to_have_count(2)
        self.page.route(TILES, flat)
        self.q("#sampling button").press("Enter")
        expect(self.q("#grid button.match:nth-child(18)")).to_have_count(1, timeout=20000)
        self.map_ready()
        self.assertEqual(self.q("#saved-sites button").count(), 0)
        self.assertEqual(self.q('#grid [aria-pressed=true]').count(), 0)
        after = dots.evaluate_all(colors)
        self.assertNotEqual(before, after)
        self.page.reload()
        self.map_ready()
        self.assertEqual(after, dots.evaluate_all(colors))

    def test_retry_vertices(self) -> None:
        self.fuji(shape="dem", failed=True)
        vertices = Random(215).sample(["0", "1"], 2)
        self.q("#vertex").select_option(vertices[0])
        expect(self.q("#z")).to_have_value("")
        self.page.route(TILES, flat)
        self.q("#sampling button").press("Enter")
        expect(self.q("#sampling button")).to_have_count(0, timeout=20000)
        self.map_ready()
        for vertex in vertices:
            self.q("#vertex").select_option(vertex)
            self.assertAlmostEqual(self.q("#z").evaluate("el => el.valueAsNumber"), 858.99, places=2)

    def test_retry_pending(self) -> None:
        self.fuji(shape="manual", failed=True)
        markers = self.q(MARKERS)
        expect(markers).to_have_count(77)
        previous = self.q("#status").inner_text()
        held = []
        self.page.route(TILES, lambda route: held.append(route))
        try:
            with self.page.expect_request(TILES):
                self.q("#sampling button").press("Enter")
            self.assertEqual(markers.count(), 0)
            self.assertTrue(self.q("#minute").is_disabled())
            self.assertNotEqual(self.q("#status").inner_text(), previous)
            self.assertFalse(self.q("#status").evaluate("el => el.classList.contains('active')"))
        finally:
            self.page.route(TILES, flat)
            for route in held:
                flat(route)
        self.map_ready()
        expect(markers).to_have_count(77)

    def test_sample_identity(self) -> None:
        self.fuji(shape="manual")
        dots = self.q("#grid button")
        for index in Random(112).sample([17, 18, 38], 2):
            dots.nth(index).press("Enter")
            self.q("#minute").press("ArrowRight")
            expect(dots.nth(index)).to_have_attribute("aria-pressed", "true")
            current = self.q(MARKERS + '[aria-current="true"]')
            self.assertEqual(current.count(), 1)
            self.assertIn(f"표본 {index + 1} ·", current.get_attribute("aria-label"))
            self.assertIn(f"{index + 1}번", dots.nth(index).get_attribute("aria-label"))
            self.q("#clear").press("Enter")
            self.assertEqual(current.count(), 0)

    def test_photo_keyboard_parity(self) -> None:
        self.fuji(shape="manual")
        self.q("#minute").fill("41")
        original = self.page.evaluate("localStorage.shootingPlan")
        reference = self.q(".placement [name=reference]")
        for index in Random(115).sample([17, 18, 38], 2):
            self.q("#grid button").nth(index).press("Enter")
            for pointer in (True, False):
                self.q("#editPhoto").press("Enter")
                self.q(".placement [name=action]").press("ArrowDown")
                if pointer:
                    self.q("#views .photo").click()
                    choices = reference.locator("option").all_text_contents()
                    self.assertGreater(len(choices), 1)
                else:
                    # Exercise the focus path from the original reference selector.
                    reference.press("Tab")
                    if self.page.evaluate("document.activeElement.type === 'number'"):
                        self.page.keyboard.press("Enter")
                    self.assertEqual(reference.locator("option").all_text_contents(), choices)
                    expect(reference).to_be_focused()
                self.page.keyboard.press("Escape")
                expect(self.q("#editPhoto")).to_be_focused()
                self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), original)

    def test_completed_preview(self) -> None:
        self.fuji()
        self.q("#minute").fill("41")
        self.page.evaluate("""() => {
            const proto = CanvasRenderingContext2D.prototype, create = proto.createImageData;
            window.rasters = 0;
            proto.createImageData = function(...args) {
                if (!this.canvas.isConnected && this.canvas.width === document.querySelector('#preview').width)
                    window.rasters++;
                return create.apply(this, args);
            };
        }""")
        previous = 0
        for index in Random(230).sample([17, 18], 2):
            self.q("#grid button").nth(index).press("Enter")
            expect(self.q("#saveCard")).to_be_enabled()
            previous_count = self.page.evaluate("window.rasters")
            self.assertGreater(previous_count, previous)
            self.q("#editPhoto").press("Enter")
            expect(self.q("#views canvas")).to_be_visible()
            self.assertEqual(self.page.evaluate("window.rasters"), previous_count)
            self.page.keyboard.press("Escape")
            previous = previous_count

    def test_enlarged_editor(self) -> None:
        self.fuji()
        size = "el => parseFloat(getComputedStyle(el).fontSize)"
        normal = self.q("#sampleInfo").evaluate(size)
        self.page.add_style_tag(content="html { font-size: 200% }")
        self.q("#minute").fill("41")
        for index in (17, 18):
            self.q("#grid button").nth(index).press("Enter")
            self.q("#add-site").press("Enter")
        plan = self.page.evaluate("localStorage.shootingPlan")
        for width in self.widths(230):
            self.page.set_viewport_size({"width": width, "height": 844})
            self.q("#open-compare").press("Enter")
            self.q(".placement [name=action]").press("ArrowDown")
            self.q(".placement [name=cancel]").press("Tab")
            apply = self.q(".placement [type=submit]")
            expect(apply).to_be_focused()
            expect(apply).to_be_in_viewport()
            self.assertTrue(self.q(".comparison-details").evaluate(
                "el => el.scrollHeight <= el.clientHeight + 1"), width)
            self.assertTrue(self.q("#comparison").evaluate(
                "el => el.scrollWidth <= el.clientWidth + 1 && el.scrollTop > 0"), width)
            self.page.keyboard.press("Escape")
            expect(self.q("#open-compare")).to_be_focused()
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), plan)
            self.assertAlmostEqual(self.q("#sampleInfo").evaluate(size), normal * 2, delta=.5)
