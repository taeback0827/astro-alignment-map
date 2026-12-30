"""Compare control state with independent projections, saved values and input paths."""
import json
import math
import re
from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase, FLAT_DEM


class ControlsProperties(BrowserCase):
    def test_invalid_run_focus(self) -> None:
        self.settings()
        tolerance = self.q("[name=toleranceDeg]")
        for bad in Random(96).sample(["-1", "91"], 2):
            saved = self.page.evaluate("localStorage.shootingPlan")
            tolerance.fill(bad)
            self.q("#calculate").press("Enter")
            expect(tolerance).to_be_focused()
            expect(self.q("#frame")).to_be_hidden()
            expect(self.q("#forecast")).to_be_hidden()
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)
            tolerance.fill("0.3")

    def test_exact_target(self) -> None:
        self.settings()
        self.q("[name=toleranceDeg]").fill("0")
        for x, y in Random(94).sample([(-2, 1), (1, -2), (0, 0)], 3):
            self.q("[name=offsetXDeg]").fill(str(x))
            self.q("[name=offsetYDeg]").fill(str(y))
            expect(self.q("#marker")).to_be_visible()
            box = self.q("#tolerance")
            self.assertFalse(box.evaluate("b => b.hidden"))
            length, u, v = box.evaluate("""b => {
                const path = b.querySelector('path');
                if (!path) return [parseFloat(b.style.width) + parseFloat(b.style.height),
                                   parseFloat(b.style.left), parseFloat(b.style.top)];
                const p = path.getPointAtLength(0);
                return [path.getTotalLength(), p.x, p.y];
            }""")
            self.assertEqual(length, 0)
            self.assertAlmostEqual(u, 50 + 20000 * math.tan(math.radians(x)) / 36, delta=.001)
            self.assertAlmostEqual(v, 50 - 20000 * math.tan(math.radians(y)) / 24, delta=.001)

    def test_stale_axes(self) -> None:
        self.settings()
        self.q("[data-axes]").select_option("split")
        other = self.context.new_page()
        for x, y in Random(145).sample([(0, .08), (.55, 0)], 2):
            other.goto(self.page.url)
            self.q("[name=toleranceYDeg]").fill(str(y))
            other.wait_for_function("y => JSON.parse(localStorage.shootingPlan).toleranceYDeg === y", arg=y)
            other.locator("[name=toleranceDeg]").fill(str(x))
            apply = other.locator("#applyChanges")
            if apply.is_visible():
                with other.expect_navigation():
                    apply.click()
            else:
                other.reload()
            expect(other.locator("#angles")).to_contain_text("10.29°")
            expect(other.locator("[name=toleranceYDeg]")).to_have_value(str(y))
            expect(other.locator("[name=toleranceDeg]")).to_have_value(str(x))
            self.page.reload()

    def test_off_axis_corners(self) -> None:
        self.settings()
        self.q("[name=focalLengthMm]").fill("35")
        self.q("[name=toleranceDeg]").fill("4")
        for fx, fy in Random(1450).sample([(22, 28), (74, 69)], 2):
            self.q("[name=frameX]").fill(str(fx))
            self.q("[name=frameY]").fill(str(fy))
            self.q("#overlap").click()
            # The legacy overlay is a CSS rectangle. Compare its actual corners,
            # or the SVG vertices, with four separately projected target markers.
            corners = self.q("#tolerance").evaluate("""b => {
                const path = b.querySelector('path');
                if (path) return path.getAttribute('d').match(/[-+\\d.e]+,[-+\\d.e]+/g)
                    .map(pair => pair.split(',').map(Number));
                const {left, top, right, bottom} = b.getBoundingClientRect();
                const f = b.parentElement.getBoundingClientRect();
                return [left,right].flatMap(x => [top,bottom].map(y =>
                    [100*(x-f.left)/f.width,100*(y-f.top)/f.height]));
            }""")
            self.assertEqual(len(corners), 4)
            for x, y in [(-4, -4), (4, -4), (4, 4), (-4, 4)]:
                self.q("[name=offsetXDeg]").fill(str(x))
                self.q("[name=offsetYDeg]").fill(str(y))
                marker = self.q("#marker")
                expect(marker).to_be_visible()
                point = marker.evaluate("m => [parseFloat(m.style.left), parseFloat(m.style.top)]")
                self.assertLess(min(math.dist(point, c) for c in corners), .02)

    def test_frame_transfer(self) -> None:
        self.settings()
        self.q("#planFiles summary").click()
        x, y = Random(158).sample([17, 38, 72, 86], 2)
        self.q("[name=frameX]").fill(str(x))
        self.q("[name=frameY]").fill(str(y))
        with self.page.expect_download() as download:
            self.q("#exportPlan").click()
        data = json.loads(download.value.path().read_bytes())
        plan = data["plan"]
        self.assertEqual((plan.get("frameX"), plan.get("frameY")), (x, y))
        del plan["frameX"]
        self.q("#planFile").set_input_files({"name": "legacy.json", "mimeType": "application/json",
                                             "buffer": json.dumps(data).encode()})
        with self.page.expect_navigation():
            self.q("#applyPlan").click()
        expect(self.q("[name=frameX]")).to_have_value("50")
        expect(self.q("[name=frameY]")).to_have_value(str(y))

    def _fuji(self) -> None:
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda r: r.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).press("Enter")

    def test_grid_cursor(self) -> None:
        self._fuji()
        dots = self.q("#grid button")
        self.assertEqual(dots.evaluate_all("ds => ds.filter(d => d.tabIndex === 0).length"), 1)
        for start in Random(175).sample([0, 10, 66, 76], 4):
            dots.nth(start).focus()
            dx = 1 if start % 11 == 0 else -1
            dy = 11 if start < 11 else -11
            for key in ("ArrowLeft" if dx > 0 else "ArrowRight", "ArrowUp" if dy > 0 else "ArrowDown"):
                self.page.keyboard.press(key)
                expect(dots.nth(start)).to_be_focused()
            self.page.keyboard.press("ArrowRight" if dx > 0 else "ArrowLeft")
            self.page.keyboard.press("ArrowDown" if dy > 0 else "ArrowUp")
            expect(dots.nth(start + dx + dy)).to_be_focused()
            expect(dots.nth(17)).to_have_attribute("aria-pressed", "true")
            self.page.keyboard.press("Escape")
            expect(dots.nth(17)).to_be_focused()

    def test_refined_point(self) -> None:
        self._fuji()
        self.q("#refine").click()
        dots = self.q("#plot i")
        expect(dots).to_have_count(676, timeout=20000)
        for row, col in Random(1750).sample([(6, 23), (19, 1)], 2):
            self.q("#south").select_option(index=0)
            dot = dots.nth(row * 26 + col)
            dot.click()
            self.assertEqual(self.q("#south").input_value(), str(row))
            expect(self.q("#finePoint")).to_have_text(dot.get_attribute("title"))
            self.q("#east").select_option(index=25 - col)
            other = dots.nth(row * 26 + 25 - col)
            expect(self.q("#finePoint")).to_have_text(other.get_attribute("title"))

    def test_resume_entry(self) -> None:
        self.lake()
        entry = self.q(".find")
        initial = entry.inner_text()
        editor = self.context.new_page()
        editor.goto(self.root + "plan.html")
        for day in Random(166).sample(range(11, 19), 2):
            date = f"2026-12-{day}"
            editor.locator("[name=date]").fill(date)
            saved = editor.evaluate("localStorage.shootingPlan")
            expect(entry).to_contain_text(date)
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)
            editor.evaluate("localStorage.shootingPlan = '{'")
            expect(entry).to_have_text(initial)
            editor.evaluate("s => localStorage.shootingPlan = s", saved)
            expect(entry).to_contain_text(date)
        entry.click()
        expect(self.q("[name=date]")).to_have_value(date)
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)

    def test_navigation_consistency(self) -> None:
        routes = ["", "plan.html", "fuji.html?point=999"]
        menus = []
        for path in Random(1660).sample(routes, 3):
            self.page.goto(self.root + path)
            links = self.q("main header nav a").evaluate_all("""links => links.map(a =>
                [a.pathname, a.innerText, a.getAttribute('aria-current')])""")
            current = "/" + path.split("?")[0]
            self.assertEqual([url for url, _, state in links if state == "page"], [current])
            menus.append([(url, name) for url, name, _ in links])
        self.assertEqual(menus[1:], menus[:1] * 2)

    def test_recovery_focus(self) -> None:
        self.page.add_init_script("""
            document.addEventListener("DOMContentLoaded", () => {
                const options = document.querySelector("#options");
                if (options && !options.hidden) window.initialFocus = document.activeElement.id;
            }, {once:true});
        """)
        for suffix in ("", f"?point={Random(181).randint(100, 999)}"):
            self.page.goto(self.root + "fuji.html" + suffix)
            self.q('a[href="plan.html#optionsTitle"]').press("Enter")
            expect(self.q("#optionsTitle")).to_be_focused()
            # Firefox는 모듈의 focus() 직후 DOMContentLoaded보다 먼저 반환할 수 있다.
            self.page.wait_for_load_state("domcontentloaded")
            self.assertEqual(self.page.evaluate("window.initialFocus"), "optionsTitle")

    def test_compare_reasons(self) -> None:
        self.lake()
        add = self.q("#add-site")
        reasons = []
        for site in Random(177).sample(["deck", "lot"], 2):
            self.q("#clear").click()
            expect(add).to_be_disabled()
            expect(add).to_have_accessible_description(re.compile(r"\S"))
            missing = add.evaluate("b => document.getElementById(b.getAttribute('aria-describedby')).innerText")
            self.q(f'[data-site="{site}"]').press("Enter")
            expect(add).to_be_enabled()
            expect(add).to_have_accessible_description("")
            add.click()
            expect(add).to_be_disabled()
            reasons.append(add.evaluate("b => document.getElementById(b.getAttribute('aria-describedby')).innerText"))
        self.q("#clear").click()
        expect(add).to_have_accessible_description(reasons[1])
        self.q("#saved-sites button").first.click()
        expect(add).to_have_accessible_description(missing)
        self.assertEqual(len({missing, *reasons}), 3)

    def test_compare_scroll(self) -> None:
        self.lake()
        self.q("#add-site").click()
        self.q('[data-site="lot"]').press("Enter")
        self.q("#add-site").click()
        opener = self.q("#open-compare")
        for width in Random(182).sample([375, 390], 2):
            self.page.set_viewport_size({"width": width, "height": 760})
            self.q("#minute").focus()
            opener.evaluate("b => b.click()")
            self.q("#views .photo").last.evaluate("p => p.scrollIntoView({block:'center'})")
            expect(self.q("#views .photo").last).to_be_in_viewport()
            expect(self.q("#comparison header button")).to_be_in_viewport()
            expect(self.q("#compare-minute")).to_be_in_viewport()
            self.page.keyboard.press("Escape")
            expect(opener).to_be_focused()

    def test_edit_reference(self) -> None:
        self._fuji()
        self.q("#add-site").click()
        self.q("#grid button").nth(18).press("Enter")
        self.q("#add-site").click()
        before = self.page.evaluate("localStorage.shootingPlan")
        self.q("#open-compare").press("Enter")
        photos = self.q("#views .photo")
        titles = self.q("#views h3")
        for i in Random(1770).sample([0, 1], 2):
            photos.nth(i).click()
            self.q("#compare-minute").fill(str(41 + i))
            self.q(".placement [name=x]").fill(str(i + .1))
            self.assertIn("편집 기준", titles.nth(i).inner_text())
            self.assertNotIn("편집 기준", titles.nth(1 - i).inner_text())
            picker = self.q(".placement select").first
            self.assertEqual(picker.evaluate("s => s.selectedIndex"), i)
            picker.select_option(index=1 - i)
            expect(titles.nth(1 - i)).to_contain_text("편집 기준")
            expect(self.q(".placement [name=reference]")).to_have_accessible_description(
                re.compile(r"\d+\.\d+, \d+\.\d+.*\d+\.\d+ m"))
        self.q(".placement [name=cancel]").press("Enter")
        expect(self.q("#open-compare")).to_be_focused()
        expect(self.q("#minute")).to_have_value("41")
        expect(self.q("#grid button").nth(18)).to_have_attribute("aria-pressed", "true")
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), before)

    def test_axis_visibility(self) -> None:
        self._fuji()
        self.q("#add-site").click()
        self.q("#open-compare").click()
        y = self.q(".placement [name=toleranceYDeg]")
        for value in Random(7295).sample(["0", "0.45"], 2):
            self.q(".placement [name=center]").fill(value)
            self.q(".placement [data-axes]").select_option("split")
            expect(y).to_be_visible()
            expect(y).to_be_enabled()
            expect(y).to_have_value(value)
            self.q(".placement [data-axes]").select_option("both")
            expect(y).to_be_disabled()
            self.assertFalse(y.is_visible())

    def _sky(self) -> None:
        self.settings()
        self.q("[name=target]").select_option("M31")
        for name, value in (("date", "2026-12-19"), ("startTime", "01:17"),
                            ("toleranceDeg", "0.25"), ("focalLengthMm", "150")):
            self.q(f"[name={name}]").fill(value)
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#m31Sky button[aria-pressed]").click()
        expect(self.q("#skyPass button")).to_have_text("01:16–01:18")

    def test_sky_errors(self) -> None:
        self._sky()
        fields = [("sun", -90, 90, "°"), ("illuminated", 0, 100, "%"), ("separation", 0, 180, "°")]
        rng = Random(178)
        for name, low, high, unit in rng.sample(fields, 3):
            field = self.q(f"#m31Sky [name={name}]")
            value = rng.choice([low - 1, high + 1])
            field.fill(str(value))
            self.assertEqual(field.get_attribute("aria-invalid"), "true")
            expect(field).to_have_accessible_description(re.compile(f"{value}{unit}.*{low}{unit}.*{high}{unit}"))
            expect(self.q("#skyExcluded")).to_be_empty()
            expect(self.q("#skyPass button")).to_have_count(0)
        for remaining, (name, low, high, _) in enumerate(rng.sample(fields, 3)):
            field = self.q(f"#m31Sky [name={name}]")
            field.fill(str(rng.choice([low, high])))
            self.assertIsNone(field.get_attribute("aria-describedby"))
            expect(self.q("#m31Sky [aria-invalid=true]")).to_have_count(2 - remaining)

    def test_sky_partition(self) -> None:
        self._sky()
        ranges = self.q("#ranges").inner_text()
        pin = self.q("#pinText").inner_text()
        self.q("#m31Sky [name=illuminated]").fill("0")
        self.q("#m31Sky [name=separation]").fill("180")
        clock = self.q("#clock")
        start = int(clock.input_value())
        for limit in Random(183).sample([-90, 90], 2):
            self.q("#m31Sky [name=sun]").fill(str(limit))
            self.assertIn("기하 정렬", self.q("#skyNow").inner_text())
            clock.fill(str(start + 3))
            expect(self.q("#skyNow")).to_contain_text("기하 미정렬")
            clock.fill(str(start))
            expect(self.q("#skyNow")).to_contain_text("기하 정렬")
            self.assertEqual(self.q("#ranges").inner_text(), ranges)
            if limit < 0:
                expect(self.q("#skyPass button")).to_have_count(0)
                expect(self.q("#skyExcluded")).to_contain_text("01:16–01:18")
                expect(self.q("#skyExcluded")).to_contain_text("기하 정렬")
                expect(self.q("#skyExcluded")).to_contain_text("태양 고도 초과")
            else:
                expect(self.q("#skyPass button")).to_have_text("01:16–01:18")
                expect(self.q("#skyExcluded")).to_be_empty()
        self.q("#m31Sky button[aria-pressed]").click()
        self.assertEqual(self.q("#pinText").inner_text(), pin)
        expect(self.q("#skyPass button")).to_have_text("01:16–01:18")

    def test_pin_role(self) -> None:
        self.lake()
        self.q("#all-layers").check()
        for i in Random(169).sample(range(4), 4):
            self.q("#choices button").nth(i).click()
            pin = self.q("#pin").get_attribute("transform")
            for mode, role in [("time", "출발점"), ("spot", "고정 위치")]:
                self.q(f"#{mode}-mode").click()
                location = self.q("#location").inner_text()
                self.assertIn(role, location)
                self.assertIn("500, 220", location)
                self.assertEqual(self.q("#pin").get_attribute("transform"), pin)
                expect(self.q("#focus-layer")).to_contain_text("①②③④"[i])
                expect(self.q("#focus-layer")).to_contain_text(["실선", "파선", "점선", "일점쇄선"][i])

    def test_clear_and_repin(self) -> None:
        self.lake()
        for place in Random(184).sample(self.data["places"], 2):
            self.q(f'[data-site="{place["id"]}"]').press("Enter")
            pin = self.q("#pin").get_attribute("transform")
            name = self.q("#location").inner_text()
            self.q("#clear").press("Enter")
            expect(self.q("#pin")).to_have_attribute("visibility", "hidden")
            self.assertTrue(self.page.evaluate("document.activeElement.matches('button:enabled')"))
            self.page.keyboard.press("Enter")
            x, y = place["xy"]
            self.q("[name=east]").fill(str(x))
            self.q("[name=north]").fill(str(y))
            self.q("[name=north]").press("Enter")
            expect(self.q("#location")).to_have_text(name)
            expect(self.q("#pin")).to_have_attribute("transform", pin)
            self.q("#enter-point").press("Enter")
            self.q("[name=north]").fill("601")
            self.q("[name=north]").press("Enter")
            expect(self.q("#coordinates")).to_be_visible()
            self.page.keyboard.press("Escape")
            expect(self.q("#location")).to_have_text(name)
            self.q("#clear").click()
            self.q("#shortcuts").get_by_text(place["name"]).click()
            expect(self.q("#location")).to_have_text(name)
            for minute, direction, step in [(10, "later", 1), (20, "earlier", -1)]:
                self.minute(minute)
                expect(self.q("#earlier" if step == 1 else "#later")).to_be_disabled()
                self.q("#" + direction).click()
                expect(self.q("#minute")).to_have_value(str(minute + step))
                expect(self.q("#pin")).to_have_attribute("transform", pin)
