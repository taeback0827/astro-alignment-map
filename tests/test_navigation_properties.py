"""선택 경로와 취소·복구 전후의 지도, 설명, 초점을 대조한다."""
import json
import math
import re
from random import Random

from playwright.sync_api import Route, expect

from tests.test_map import BrowserCase, FLAT_DEM, dem_tile


def luminance(color: str) -> float:
    rgb = [int(n) / 255 for n in re.findall(r"\d+", color)[:3]]
    r, g, b = (v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in rgb)
    return .2126 * r + .7152 * g + .0722 * b


class NavigationProperties(BrowserCase):
    def description(self, selector: str) -> str:
        return self.q(selector).evaluate("""el => (el.getAttribute('aria-describedby') || '')
            .split(/\\s+/).map(id => document.getElementById(id)?.textContent).join(' ')""")

    def readable(self, selector: str) -> None:
        element = self.q(selector).first
        expect(element).to_be_visible()
        ink, paper = element.evaluate("""el => {
            let panel = el;
            while (getComputedStyle(panel).backgroundColor === 'rgba(0, 0, 0, 0)')
                panel = panel.parentElement;
            return [getComputedStyle(el).color, getComputedStyle(panel).backgroundColor];
        }""")
        low, high = sorted(map(luminance, (ink, paper)))
        self.assertGreaterEqual((high + .05) / (low + .05), 4.5, (selector, ink, paper))

    def test_survey_disclosure(self) -> None:
        self.settings()
        self.q("#calculate").click()
        toggle = self.q("#terrain")
        expect(toggle).to_be_visible()
        self.q('[data-jump="surveyBoard"]').click()
        expect(self.q("#geo")).to_be_in_viewport()
        for step, key in enumerate(Random(81).sample(["Enter", "Space"] * 2, 4)):
            before = self.q("#geo").bounding_box()
            scroll = self.page.evaluate("scrollY")
            toggle.press(key)
            opened = self.q("#survey").is_visible()
            self.assertEqual(opened, step % 2 == 0)
            self.assertEqual(toggle.get_attribute("aria-expanded"), str(opened).lower())
            self.assertEqual(self.q("#geo").bounding_box(), before)
            self.assertAlmostEqual(self.page.evaluate("scrollY"), scroll, delta=1)

    def test_sample_pin_agreement(self) -> None:
        cells = ["858.99"] * 65536
        cells[198 * 256 + 237], cells[198 * 256 + 243] = "5000", "e"
        tile = dem_tile(cells)
        self.page.route("**/xyz/dem/11/**", lambda r: r.fulfill(
            body=tile if r.request.url.endswith("/1813/808.txt") else FLAT_DEM,
            headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#calculate").click()
        self.q("#clock").fill("41")
        self.q("#terrain").click()
        self.q("#survey [name=lat]").fill("35.345")
        self.q("#survey [name=lon]").fill("138.85")
        self.q("#runSurvey").click()
        markers = self.q("#geo .sample")
        expect(markers).to_have_count(77)
        for index in Random(173).sample([17, 18, 19], 3):
            marker = markers.nth(index)
            marker.press("Enter")
            for minute in ("41", "42"):
                self.q("#clock").fill(minute)
                coords = re.search(r"\d+\.\d{6}, \d+\.\d{6}", marker.get_attribute("title"))[0]
                verdict = marker.text_content()
                self.assertIn(f"{coords} · {verdict} ", self.q("#pinText").text_content())
                choice = self.q("#sampleList [aria-pressed=true]")
                expect(choice).to_have_count(1)
                self.assertTrue(choice.text_content().startswith(verdict + " "))
                self.assertTrue(choice.text_content().endswith(coords))
            marker.press("ArrowRight")
            expect(markers.nth(index + 1)).to_be_focused()
            self.q("#samplePicker summary").press("Enter")
            self.q("#sampleList button").nth(index + 1).press("Space")
            expect(markers.nth(index + 1)).to_have_attribute("aria-pressed", "true")
            self.page.keyboard.press("Escape")
            expect(self.q("#samplePicker summary")).to_be_focused()

    def test_playback_announces_only_stop(self) -> None:
        self.settings()
        self.q("#calculate").click()
        clock = self.q("#clock")
        expect(clock).to_be_visible()
        for ticks, automatic in enumerate(Random(187).sample([True, False], 2), 2):
            start = int(clock.get_attribute("max")) - ticks if automatic else 40
            clock.fill(str(start))
            # Run the actual interval callback synchronously so no wall-clock tick can intervene.
            during, stopped = self.q("#animate").evaluate("""(button, [count, auto]) => {
                const live = document.querySelectorAll(
                    '#forecast :is(#when,#verdicts,#candidate,#forecastStatus):is(output,[aria-live],[role=status])');
                const observer = new MutationObserver(() => {});
                for (const el of live) observer.observe(el, {childList:true, subtree:true, characterData:true});
                const changes = () => observer.takeRecords().map(r => r.target.textContent);
                let tick;
                const original = window.setInterval;
                window.setInterval = callback => { tick = callback; return -1; };
                try { button.click(); } finally { window.setInterval = original; }
                for (let i = 0; i < count - Number(auto); i++) tick();
                const during = changes();
                if (auto) tick(); else button.click();
                return [during, changes()];
            }""", [ticks, automatic])
            self.assertEqual(clock.input_value(), str(start + ticks))
            self.assertEqual(during, [])
            self.assertEqual(len(stopped), 1)
            self.assertIn(self.q("#when").inner_text(), stopped[0])
            self.assertIn(self.q("#candidate").text_content(), stopped[0])

    def test_error_recovery_description(self) -> None:
        self.settings()
        self.q("[name=target]").select_option("M31")
        lens = self.q("[name=focalLengthMm]")
        zone = self.q("[name=timeZone]")
        hint = self.description("[name=timeZone]")
        for gap in Random(170).sample([-1.5, .75], 2):
            self.q("[name=offsetXDeg]").fill(str(gap))
            lens.fill("0")
            zone.fill("")
            expect(self.q("#frame")).to_be_hidden()
            self.assertEqual(lens.get_attribute("aria-invalid"), "true")
            self.assertIn(lens.get_attribute("min"), self.description("[name=focalLengthMm]"))
            self.assertNotIn(f"{gap}°", self.description("#frame"))
            lens.fill("200")
            self.assertIsNone(lens.get_attribute("aria-invalid"))
            self.assertEqual(zone.get_attribute("aria-invalid"), "true")
            self.assertTrue(self.description("[name=timeZone]").startswith(hint))
            zone.fill("Asia/Tokyo")
            expect(self.q("#frame")).to_be_visible()
            self.assertEqual(self.description("[name=timeZone]"), hint)
            self.assertIn(f"{gap}°", self.description("#frame"))

    def test_center_pick_discards_height(self) -> None:
        self.page.route("https://tile.openstreetmap.org/**", lambda r: r.abort())
        self.settings()
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.q("#findPlace").press("Enter")
        for key, lat in zip(("Enter", "Space"), Random(172).sample(range(31, 39), 2)):
            query = self.q("#placeQuery")
            query.fill(f"{lat}, 138")
            query.press("Enter")
            self.q("#placeHeight").fill("321")
            self.q("#placeMap").press(key)
            self.assertEqual(self.q("#placeHeight").input_value(), "")
            self.assertIn(f"{lat}.000000, 138.000000", self.q("#placePicked").inner_text())
        self.page.keyboard.press("Escape")
        expect(self.q("#findPlace")).to_be_focused()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)

    def test_roof_decision(self) -> None:
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#openArea").click()
        expect(self.q("#areaApply")).to_be_enabled()
        points = self.q("#areaPoints button")
        for index in Random(189).sample(range(points.count()), 2):
            points.nth(index).press("Space")
            self.q("#areaCut").press("Space")
            self.q("#areaTitle").scroll_into_view_if_needed()
            for control in ("#areaApply", "#areaCancel"):
                expect(self.q(control)).to_be_in_viewport(ratio=1)
            height = re.search(r"NAP ([\d.]+ m)", self.q("#areaPosition").text_content())[1]
            statuses = self.q("#areaEditor [role=status]").all_text_contents()
            self.assertTrue(any(points.nth(index).inner_text() in s and height in s for s in statuses))

    def test_depth_cancel(self) -> None:
        def hills(route: Route) -> None:
            tile = int(route.request.url.rsplit("/", 1)[1].split(".")[0])
            rows = []
            for i in range(256):
                y = (tile * 256 + i + .5) / 524288
                north = (math.degrees(math.atan(math.sinh(math.pi * (1 - 2*y)))) - 35.345) * 111195
                high = any(abs(north - m) < 90 for m in (300, 900))
                rows.append(",".join(["20" if high else "0"] * 256))
            route.fulfill(body="\n".join(rows), headers={"Access-Control-Allow-Origin": "*"})

        self.page.route("**/xyz/dem/11/**", hills)
        self.settings()
        saved = self.page.evaluate("""() => {
            const plan = JSON.parse(localStorage.shootingPlan);
            const point = {latitude:35.356, longitude:138.85, elevationM:1.72};
            Object.assign(plan, point);
            Object.assign(plan.options.points.find(p => p.active), point);
            return localStorage.shootingPlan = JSON.stringify(plan);
        }""")
        self.open_map("fuji.html")
        self.q("#grid button").nth(38).click()
        for index, cancel in zip(Random(176).sample(range(1, 4), 2), (True, False)):
            self.q("#centerRay").click()
            for selector in ("#depthPlot button", ".depth-pin button"):
                sizes = self.q(selector).evaluate_all("""buttons => buttons.map(b => {
                    const r = b.getBoundingClientRect();
                    return Math.min(r.width, r.height);
                })""")
                self.assertTrue(sizes, selector)
                self.assertGreaterEqual(min(sizes), 44, selector)
            self.q("#depthList button").nth(index).press("Space")
            for view in ("depthMap", "depthPlot", "depthList"):
                expect(self.q(f"#{view} [aria-pressed=true]")).to_have_attribute("data-depth", str(index))
            if cancel:
                self.q("#cancelDepth").press("Enter")
            else:
                self.page.keyboard.press("Escape")
            self.assertTrue(self.q("#depthPlot").is_hidden())
            self.assertTrue(self.q("#centerRay").evaluate("el => el === document.activeElement"))
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)

    def test_fixed_sight_summary(self) -> None:
        self.page.route("**/xyz/dem/11/**", lambda r: r.fulfill(
            body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.open_map("fuji.html")
        for index in Random(190).sample([17, 18, 38], 2):
            minute = index + 23
            self.q("#minute").fill(str(minute))
            self.q("#grid button").nth(index).click()
            if not self.q("#inspection").evaluate("el => el.open"):
                self.q("#inspection summary").click()
            expect(self.q("#inspection strong")).to_have_count(2)
            rows = self.q("#inspection strong").all_text_contents()
            summary = self.q("#location").evaluate("el => el.parentElement.textContent")
            self.assertIn(f"{index + 1}번", summary)
            self.assertIn(f"{minute // 60:02}:{minute % 60:02}", summary)
            for row in rows:
                self.assertIn(row.split(" / ")[0].replace(" · ", " ", 1), summary)

    def test_partial_shot_indices(self) -> None:
        self.page.route("**/xyz/dem/11/**", lambda r: r.fulfill(
            body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        for field, value in (("offsetXDeg", "0.0865"), ("offsetYDeg", "1.961"), ("toleranceDeg", "0.02")):
            self.q(f"[name={field}]").fill(value)
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        self.q("#grid button").nth(17).click()
        self.q("#scan").click()
        self.q("#duration").fill("2")
        self.q("#shots").fill("3")
        self.q("#shot-spacing").fill("4")
        for start in Random(11).sample([26, 28, 32, 36], 4):
            self.q("#start-second").fill(str(start))
            self.q("#shutter button").click()
            rows = self.q("#sequence > div").all_text_contents()
            shots = [s for s in rows if re.match(r"\d+장 ", s)]
            self.assertEqual(len(shots), 3)
            partial = [str(i) for i, s in enumerate(shots, 1) if "일부 일치" in s]
            self.assertEqual(re.findall(r"\d+", "".join(self.q("#sequence > b").all_text_contents())), partial)

    def test_overwrite_selection(self) -> None:
        self.settings()
        self.q("#library summary").click()
        self.q("#planName").fill("동쪽")
        self.q("#saveNew").click()
        self.q("#copyPlan").click()
        self.q("#planName").fill("동쪽")
        self.q("#renamePlan").click()
        plans = self.q("#savedPlans")
        for index in Random(171).sample([0, 1], 2):
            plans.select_option(index=index)
            self.assertIn(plans.evaluate("el => el.selectedOptions[0].text"), self.description("#replacePlan"))

    def test_file_preview_cancel(self) -> None:
        self.settings()
        self.q("#planFiles summary").click()
        with self.page.expect_download() as download:
            self.q("#exportPlan").click()
        data = json.loads(download.value.path().read_bytes())
        saved = self.page.evaluate("localStorage.shootingPlan")
        for unit, suffix in Random(191).sample([("deg", "°"), ("diameter", " 달 지름")], 2):
            data["plan"]["placement"] = {"x": -1.5, "y": 2, "gap": .25, "unit": unit,
                                         "segment": [[35.36, 138.73, 3776], [35.37, 138.74, 3750]]}
            self.q("#planFile").set_input_files({"name": "draft.json", "mimeType": "application/json",
                                                  "buffer": json.dumps(data).encode()})
            expect(self.q("#filePreview")).to_be_visible()
            rows = self.q("#fileChanges").inner_text()
            self.assertIn(f"→ -1.5{suffix}", rows)
            self.assertIn("2번: 없음 → 35.37°, 138.74° · 3750 m", rows)
            expect(self.q("#filePreview h2")).to_be_focused()
            if unit == "deg":
                self.page.keyboard.press("Escape")
            else:
                self.q("#cancelPlan").press("Enter")
            expect(self.q("#filePreview")).to_be_hidden()
            expect(self.q("#choosePlan")).to_be_focused()
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)
            expect(self.q("#savedPlans option")).to_have_count(0)

    def test_stop_before_legend(self) -> None:
        self.lake()
        self.q("#all-layers").check()
        for width in Random(1690).sample([360, 390, 412], 3):
            self.page.set_viewport_size({"width": width, "height": 800})
            self.q("#play").press("Enter")
            self.assertTrue(self.page.evaluate("""() => {
                const rect = s => document.querySelector(s).getBoundingClientRect();
                return rect("#play").bottom <= rect(".legend").top;
            }"""))
            self.q("#play").press("Enter")

    def test_legend_scales(self) -> None:
        self.lake()
        self.page.set_viewport_size({"width": 390, "height": 800})
        for size in Random(1670).sample([16, 20, 24], 3):
            actual = self.q(".legend").evaluate("""(el, size) => {
                document.documentElement.style.fontSize = size + "px";
                return parseFloat(getComputedStyle(el).fontSize);
            }""", size)
            self.assertGreaterEqual(actual, size * .875)

    def test_selection_distinct_from_play(self) -> None:
        self.lake()
        for mode in Random(1671).sample(["spot", "time"], 2):
            selected = self.q(f"#{mode}-mode")
            selected.press("Enter")
            expect(selected).to_have_attribute("aria-pressed", "true")
            fill = "el => getComputedStyle(el).backgroundColor"
            self.assertNotEqual(selected.evaluate(fill), self.q("#play").evaluate(fill))

    def test_keyboard_focus_ring(self) -> None:
        self.settings()
        for selector in Random(1672).sample(["#planFiles summary", "[name=target]"], 2):
            control = self.q(selector)
            control.focus()
            self.page.keyboard.press("Tab")
            self.page.keyboard.press("Shift+Tab")
            expect(control).to_be_focused()
            width = control.evaluate("el => parseFloat(getComputedStyle(el).outlineWidth)")
            self.assertGreaterEqual(width, 3)

    def test_forecast_label_size(self) -> None:
        self.settings()
        self.q("#calculate").click()
        for width in Random(202).sample([390, 1280], 2):
            self.page.set_viewport_size({"width": width, "height": 844})
            label = self.q("#geo .leaflet-tooltip").first
            expect(label).to_be_visible()
            self.assertGreaterEqual(label.evaluate("el => parseFloat(getComputedStyle(el).fontSize)"), 14)

    def test_dark_preference_and_override(self) -> None:
        self.page.emulate_media(color_scheme="dark")
        self.lake()
        for minute in Random(167).sample(range(11, 20), 2):
            self.minute(minute)
            self.q("[data-site=lot]").press("Enter")
            pin = self.q("#pin").get_attribute("transform")
            dark = self.q("body").evaluate("el => getComputedStyle(el).backgroundColor")
            self.assertLess(luminance(dark), .15)
            self.q("button.night").press("Space")
            self.assertEqual(self.q("#pin").get_attribute("transform"), pin)
            self.assertEqual(self.q("#minute").input_value(), str(minute))
            self.settings()
            expect(self.q("#editor button.night")).to_have_attribute("aria-pressed", "false")
            self.assertGreater(luminance(self.q("body").evaluate("el => getComputedStyle(el).backgroundColor")), .5)
            self.q("#editor button.night").press("Enter")
            self.lake()

    def test_marker_gap_matches_keyboard(self) -> None:
        self.lake()
        for site in Random(185).sample(["deck", "lot"], 2):
            marker = self.q(f'[data-site="{site}"]')
            marker.press("Enter")
            pin = self.q("#pin").get_attribute("transform")
            for fraction in (.55, .65):
                self.q("#clear").click()
                marker.scroll_into_view_if_needed()
                x, y = marker.evaluate("""(el, fraction) => {
                    const y = Number(el.querySelector('text').getAttribute('y')) * fraction;
                    const p = new DOMPoint(0, y).matrixTransform(el.getScreenCTM());
                    return [p.x, p.y];
                }""", fraction)
                self.page.mouse.click(x, y)
                self.assertEqual(self.q("#pin").get_attribute("transform"), pin)
                self.assertTrue(marker.evaluate("el => el.classList.contains('selected')"))

    def test_night_forecast_contrast(self) -> None:
        self.settings()
        self.q("[name=target]").select_option("M31")
        self.q("[name=date]").fill("2026-12-19")
        self.q("[name=startTime]").fill("01:17")
        self.q("[name=toleranceDeg]").fill("0.25")
        self.q("[name=focalLengthMm]").fill("150")
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        self.q("#forecast button.night").press("Space")
        self.q("#m31Sky button[aria-pressed]").click()
        self.q("#dates summary").click()
        for width in Random(192).sample([390, 1280], 2):
            self.page.set_viewport_size({"width": width, "height": 844})
            self.q("#dates [name=until]").fill("2026-12-18")
            self.q("#dates form button").first.click()
            self.readable("#dateError")
            sun = self.q("#m31Sky [name=sun]")
            sun.fill("-91")
            self.readable("#skyNow small")
            sun.fill("-18")
            self.readable("#skyTime")
            for selector in ("#pinText", "#geo .leaflet-control-scale-line", "#geo .leaflet-control-attribution a"):
                self.readable(selector)

    def test_night_sight_contrast(self) -> None:
        self.page.route("**/xyz/dem/11/**", lambda r: r.fulfill(
            body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#editor button.night").press("Space")
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        for index in Random(193).sample([17, 18], 2):
            self.q("#grid button").nth(index).click()
            self.q("#inspection summary").click()
            expect(self.q("#inspection strong")).to_have_count(2)
            for selector in ("#localTime", "#location", "#sight", "#inspection > div > div:last-child"):
                self.readable(selector)
            self.q("#inspection summary").click()

    def test_minute_hover_contrast(self) -> None:
        self.lake()
        for minute in Random(194).sample([11, 15, 19], 3):
            self.minute(minute)
            for selector in ("#earlier", "#later"):
                self.q(selector).hover()
                self.readable(selector)
                self.assertEqual(self.q("#minute").input_value(), str(minute))
