"""촬영 지도에서의 구도 편집, 후보 전환, 상세 계획 연결과 오류 복구."""

import os
import unittest
from playwright.sync_api import expect
from tests.test_map import BrowserCase, READY_MS


class StudioTests(BrowserCase):
    def start(self):
        self.page.goto(self.root + "index.html")
        expect(self.q("#studio .map-dot")).to_have_count(3, timeout=READY_MS)
        expect(self.q("#studio #visual")).to_be_visible()
        expect(self.q("#lake-content")).to_be_hidden()

    def act(self, key):
        self.q(f'#studio [data-do="{key}"]:visible').first.click()

    def test_demo_custom_lens_and_transfer(self):
        self.start()
        q = self.q
        for mm in ("18","137.5","600"):
            self.act("precision")
            q("#precise [name=mm]").fill(mm)
            q("#precise [type=submit]").click()
            if mm == "600":
                expect(q("#precise [role=alert]")).to_contain_text("화각 밖")
                self.act("fitBody")
            expect(q("#popover")).to_be_hidden()
            self.assertIn("lens="+mm, q("#panel .advanced").get_attribute("href"))
        self.act("preset-0")
        q("#panel .advanced").click()
        expect(q("#lensMm")).to_have_value("600",timeout=READY_MS)
        expect(q("#marker")).to_be_visible()
        expect(q("[name=offsetXDeg]")).to_have_value("0")

    def test_drag_lens_precision_and_clear(self):
        self.start()
        q = self.q
        expect(q(".map-key")).to_contain_text("수면 1곳 제외")
        expect(q(".map-key")).to_contain_text("출입 미확인")
        q("#studio #moon").press("ArrowRight")
        expect(q("[data-angle=x]")).to_have_text("+0.05°")
        q("#studio #moon").press("Shift+ArrowDown")
        expect(q("[data-angle=y]")).to_have_text("+2.10°")
        pos = q("#studio #moon").bounding_box()
        x, y = pos["x"] + pos["width"]/2, pos["y"] + pos["height"]/2
        self.page.mouse.move(x, y)
        self.page.mouse.down()
        self.page.mouse.move(x + 36, y + 22, steps=4)
        self.page.mouse.up()
        self.assertGreater(float(q("[data-angle=x]").inner_text().rstrip("°")), .35)
        self.act("precision")
        q("#precise [name=x]").fill("30")
        q("#precise [type=submit]").click()
        expect(q("#precise [role=alert]")).to_contain_text("화각 밖")
        q("#precise [name=x]").fill("0")
        q("#precise [name=y]").fill("2.30")
        q("#precise [type=submit]").click()
        expect(q("#studio .map-dot")).to_have_count(3)
        for lens, angle in ((105, "19.5°"), (300, "6.9°"), (200, "10.3°")):
            self.act("lens-" + str(lens))
            expect(q(".decision")).to_contain_text(angle)
        for preset, count in ((1, 8), (2, 4), (0, 3)):
            self.act(f"preset-{preset}")
            expect(q("#studio .map-dot")).to_have_count(count)
        self.act("grid")
        expect(q("#studio .frame-grid")).to_have_attribute("aria-pressed", "false")
        self.act("reset")
        expect(q("#studio .frame-grid")).to_have_attribute("aria-pressed", "true")
        self.assertIsNone(self.page.evaluate("localStorage.shootingPlan"))

    def test_drag_reserves_only_the_active_touch_surface(self):
        self.start()
        q = self.q

        def can_scroll(selector):
            return q("#studio " + selector).evaluate("""el =>
                el.dispatchEvent(new Event('touchmove', {bubbles:true, cancelable:true}))""")

        for selector in ("#moon", "#terrain"):
            handle = q("#studio " + selector)
            self.assertTrue(can_scroll(selector))
            rect = handle.bounding_box()
            self.page.mouse.move(rect["x"] + rect["width"]/2, rect["y"] + rect["height"]*.25)
            self.page.mouse.down()
            try:
                self.assertFalse(can_scroll(selector))
                self.assertTrue(can_scroll(".mast"))
            finally:
                self.page.mouse.up()
            self.assertTrue(can_scroll(selector))
            self.act("reset")
            expect(q("[data-angle=x]")).to_have_text("0.00°")

    def test_ridge_and_zero_match_never_silently_shift(self):
        self.start()
        q = self.q
        self.act("preset-1")
        q(".anchor-link").click()
        expect(q(".ridge-btn")).to_have_count(3)
        q(".target-list [data-do=target-1]").click()
        expect(q(".ridge")).to_contain_text("검봉")
        expect(q("#studio .map-dot")).to_have_count(0)
        expect(q("[data-angle=y]")).to_have_text("+0.28°")
        expect(q(".decision")).to_contain_text("일치 없음")
        self.act("near")
        expect(q("#studio .map-dot").first).to_be_visible()
        self.act("preset-0")
        expect(q("#studio .map-dot")).to_have_count(2)
        q(".ridge").click()
        q("#pick-ridge [data-do=target-2]").click()
        expect(q(".ridge")).to_contain_text("서쪽 능선")

    def test_time_and_comparison_preserve_selected_site(self):
        self.start()
        q = self.q
        self.act("results")
        expect(q(".ticket canvas")).to_have_count(3)
        expect(q("#studio #minute")).to_have_value("1079")
        expect(q("#studio .map-dot.live")).to_have_count(1)
        self.act("roadSort")
        expect(q(".ticket").first).to_contain_text("17:57")
        expect(q(".ticket[aria-pressed=true]")).to_contain_text("17:59")
        q(".ticket").first.click()
        expect(q("#minuteText")).to_have_text("17:57")
        expect(q(".map-dot.current")).to_contain_text("17:57")
        self.act("goal")
        expect(q(".sim")).to_contain_text("목표 구도")
        q("#studio #minute").fill("1109")
        expect(q(".sim")).to_contain_text("계산 구도")
        expect(q("#studio [data-do=next]")).to_be_disabled()
        expect(q("#studio .map-dot.live")).to_have_count(0)
        self.act("best")
        expect(q("#minuteText")).to_have_text("17:57")
        self.act("expand")
        expect(q("#studio #panel")).to_be_hidden()
        self.act("zoomIn")
        self.act("fit")
        self.act("expand")
        self.act("details")
        expect(q("#popover")).to_contain_text("35.340916, 138.555908")
        self.page.keyboard.press("Escape")
        self.page.reload()
        expect(q("#minuteText")).to_have_text("17:57", timeout=READY_MS)
        self.act("edit")
        expect(q("[data-angle=y]")).to_have_text("+2.30°")

    def test_advance_to_plan_keeps_reference_and_previous(self):
        self.settings()
        q = self.q
        q("[name=focalLengthMm]").fill("155")
        previous = self.page.evaluate("localStorage.shootingPlan")
        self.start()
        self.act("lens-300")
        self.act("preset-1")
        q(".ridge").click()
        q(".target-list [data-do=target-2]").click()
        q("#panel .advanced").click()
        expect(q("[name=focalLengthMm]")).to_have_value("300")
        expect(q("#arrangement")).to_contain_text("서쪽 능선")
        expect(q("#previewMode")).to_contain_text("다누키호", timeout=READY_MS)
        expect(q("[name=frameY]")).to_have_value("59")
        expect(q("[name=offsetYDeg]")).to_have_value("0.28")
        self.assertEqual(previous, self.page.evaluate("localStorage.shootingPlan"))
        q("#toRight").click()
        expect(q("[name=offsetXDeg]")).to_have_value("1.5")
        q("#touchMoon").click()
        expect(q("[name=offsetYDeg]")).to_have_value("0.28")
        q("#addPoint").click()
        expect(q("#pointList input")).to_have_count(2)
        self.page.reload()
        expect(q("#pointList input")).to_have_count(2)
        self.page.goto(self.root + "index.html")
        self.act("menu")
        expect(q("#resume")).to_be_visible()
        expect(q("#resume")).to_contain_text("2027-02-20")
        q("#resume").click()
        expect(q("[name=focalLengthMm]")).to_have_value("300")

    def test_recover_after_missing_data_and_map(self):
        self.page.route("**/angles.bin", lambda route: route.abort(), times=1)
        self.page.goto(self.root+"index.html")
        expect(self.q("#studio #loading")).to_contain_text("자료를 열 수 없습니다", timeout=READY_MS)
        expect(self.q("#newPlan")).to_be_visible()
        self.page.route("**/terrain/*.webp", lambda route: route.abort())
        self.act("reload")
        expect(self.q("#terrainNote")).to_be_visible(timeout=READY_MS)
        expect(self.q("#studio .map-dot")).to_have_count(3)
        self.page.unroute("**/terrain/*.webp")
        self.act("retry")
        expect(self.q("#terrainNote")).to_be_hidden()
        self.act("menu")
        self.q(".site-header .night").click()
        expect(self.q("#studio")).to_have_attribute("night","")
        self.page.keyboard.press("Escape")
        self.act("zoomIn")
        expect(self.q("#studio #visual")).to_be_visible()

    def test_overview_keeps_map_visible_until_detail_retry(self):
        pattern = "**/terrain/*-*.webp"
        self.page.route(pattern, lambda route: route.abort())
        self.start()
        q = self.q
        expect(q("#terrainNote")).to_be_visible(timeout=READY_MS)
        self.page.wait_for_function("""() => {
            const el = document.querySelector('#studio').shadowRoot.querySelector('#terrain');
            const ctx = el.getContext('2d');
            return [.2, .4, .6, .8].every(u =>
                [.2, .4, .6, .8].every(v => ctx.getImageData(u*el.width, v*el.height, 1, 1).data[3] === 255));
        }""", timeout=READY_MS)
        self.page.unroute(pattern)
        with self.page.expect_response(lambda r: r.url.endswith("/0-5.webp") and r.ok):
            self.act("retry")
        expect(q("#terrainNote")).to_be_hidden()
        expect(q(".map-dot")).to_have_count(3)
        self.assertEqual(self.page.locator("link[rel=icon]").get_attribute("href"), "icon.svg")

    def test_phone_map_keyboard_and_large_text(self):
        self.page.set_viewport_size({"width":390,"height":844})
        self.start()
        for stage in ("edit", "results"):
            if stage=="results":
                self.act("results")
            for width,height,scale in ((390,844,100),(320,568,100),(360,780,125),(1280,800,125),(1440,900,100)):
                self.page.set_viewport_size({"width":width,"height":height})
                self.page.evaluate("n=>document.documentElement.style.fontSize=n+'%'",scale)
                self.page.evaluate("document.fonts.ready")
                self.assertLessEqual(self.page.evaluate("document.documentElement.scrollWidth"),width)
                for selector in ["#studio #map", "#studio .frame", "#studio .cta", "#studio .mast"]:
                    box=self.q(selector).bounding_box()
                    self.assertGreaterEqual(box["x"], -1)
                    self.assertLessEqual(box["x"]+box["width"], width+1)
                self.assertTrue(self.q(".map-btns").evaluate(
                    "(b)=>b.getBoundingClientRect().bottom<=b.parentNode.querySelector('.zoom').getBoundingClientRect().top+1"))
        self.q("#studio #map").press("+")
        self.q("#studio #map").press("ArrowRight")
        self.act("fit")
        self.act("expand")
        self.q("#studio #map").press("Escape")
        expect(self.q("#studio #panel")).to_be_visible()

    def test_menu_and_advanced_conditions_remain_available(self):
        self.start()
        q = self.q
        self.act("menu")
        expect(q('#studio #popover')).to_be_visible()
        expect(q('#resume')).to_have_attribute("aria-disabled", "true")
        expect(q('#studio a[href="fuji.html"]')).to_be_visible()
        expect(q('#studio a[href="?example=lake"]')).to_be_visible()
        expect(q('#menuExtra a[href*="fuji-m31"]')).to_be_visible()
        self.page.keyboard.press("Escape")
        self.act("lens-105")
        self.act("preset-2")
        q(".mast .date").click()
        expect(q("#angles")).to_contain_text("19.46°", timeout=READY_MS)
        expect(q("[name=offsetXDeg]")).to_have_value("1.5")
        expect(q("[name=offsetYDeg]")).to_have_value("1.5")
        expect(q("[name=date]")).to_have_value("2027-02-20")
        self.page.go_back()
        expect(q("#studio .map-dot")).to_have_count(4, timeout=READY_MS)
        expect(q('[data-do="lens-105"]')).to_have_attribute("aria-pressed","true")
        expect(q('[data-do="preset-2"]')).to_have_attribute("aria-pressed","true")

    def test_narrow_ridge_buttons_do_not_cover_each_other(self):
        self.page.set_viewport_size({"width":320,"height":568})
        self.start()
        self.act("foreground")
        q=self.q
        for size in [100,125,200]:
            self.page.evaluate("z => document.documentElement.style.fontSize=z+'%'", size)
            self.page.evaluate("document.fonts.ready")
            expect(q(".target-row")).to_have_count(3)
            self.assertTrue(q("#pick-ridge .ridge-btn").evaluate_all("""buttons=>{
              const frame=buttons[0].parentNode.getBoundingClientRect()
              const rects=buttons.map(b=>b.getBoundingClientRect())
              return rects.every((a,i)=>a.left>=frame.left && a.right<=frame.right
                && rects.slice(i+1).every(b=>a.right<=b.left || a.left>=b.right || a.bottom<=b.top || a.top>=b.bottom))
            }"""))
        q("#pick-ridge [data-do=target-1]").click()
        expect(q(".ridge")).to_contain_text("검봉")

    @unittest.skipUnless(os.environ.get("FUJI_PACK_ZIP"), "후지산 ZIP 필요")
    def test_fuji_pack_rechecks_studio_site_and_day(self):
        self.start()
        q = self.q
        q(".map-dot[data-do=pick-186]").click()
        expect(q("#minuteText")).to_have_text("17:57")
        q("#studio [data-check]").click()
        expect(q("#clock")).to_have_value("1077",timeout=READY_MS)
        expect(q("#geo .fuji-terrain").first).to_be_attached()
        q("#packFile").set_input_files(os.environ["FUJI_PACK_ZIP"])
        expect(q("#shotSummary")).to_contain_text("통과 1곳",timeout=45000)
        expect(q("#photoTitle")).to_contain_text("35.340916, 138.555908")
        expect(q("#photoTitle")).to_contain_text("접근 미확인")
        expect(q("#dayChoices button").first).to_contain_text("17:57",timeout=45000)
        expect(q("#dayChoices canvas").first).to_be_attached()
        expect(q("#photoSource")).to_contain_text("모의 표현")
        q("#clock").fill("284")
        expect(q("#photoTitle")).to_contain_text("04:44")
        expect(q("#photoSource")).not_to_contain_text("모의 표현")
        q("#clock").fill("1077")
        expect(q("#photoSource")).to_contain_text("모의 표현")
        q("#edit").click()
        expect(q("[name=startTime]")).to_have_value("17:57")
        self.assertIsNone(self.page.evaluate("localStorage.shootingPlan"))
