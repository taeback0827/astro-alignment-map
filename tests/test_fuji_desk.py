"""후지산에서 임의 전경을 찍고 같은 구도와 시간으로 이어가는 흐름."""
import json
import os
import unittest
from zipfile import ZipFile

from playwright.sync_api import expect

from tests.test_map import BrowserCase, READY_MS, ROOT


class FujiDeskTests(BrowserCase):
    def coordinates(self):
        return self.page.evaluate("""() => ['latitude','longitude','elevationM'].map(
          key => document.querySelector('#plan').elements[key].valueAsNumber)""")

    def choose(self, pair):
        if self.q("#fieldInput").is_hidden():
            self.q("#fieldCoord").click()
        self.q("#fieldPair").fill(pair)
        self.q("#fieldPair").press("Enter")

    def test_zoom_range_and_vertical_drag(self):
        self.settings()
        q = self.q
        zoom = q("#zoomLens")
        mm = q("#lensMm")
        zoom.press("Home")
        expect(mm).to_have_value("18")
        expect(q("#angles")).to_contain_text("90.00°")
        zoom.press("ArrowRight")
        expect(q("[name=focalLengthMm]")).to_have_value("19")
        mm.fill("137")
        expect(zoom).to_have_value("137")
        expect(q("[data-mm][aria-pressed=true]")).to_have_count(0)
        saved = self.page.evaluate("localStorage.shootingPlan")
        for bad in ["", "17", "601"]:
            mm.fill(bad)
            expect(q("#searchFuji")).to_be_disabled()
            expect(mm).to_have_attribute("aria-invalid","true")
            self.assertEqual(saved, self.page.evaluate("localStorage.shootingPlan"))
        mm.press("Escape")
        expect(mm).to_have_value("137")
        zoom.press("End")
        expect(mm).to_have_value("600")
        expect(q("#angles")).to_contain_text("3.44°")
        expect(q("#fitBody")).to_be_visible()
        q("#fitBody").click()
        expect(q("#marker")).to_be_visible()
        expect(q("#searchFuji")).to_be_enabled()
        q("[name=offsetYDeg]").fill("1.1")
        expect(q("#fitBody")).to_have_text("간격 줄여 달 전체 넣기")
        expect(q("#searchFuji")).to_be_enabled()
        q("#fitBody").click()
        self.assertLess(float(q("[name=offsetYDeg]").input_value()),1.1)
        q("[name=frameY]").fill("1")
        expect(q("#fitBody")).to_contain_text("전경을 중앙에")
        q("#fitBody").click()
        expect(q("[name=frameY]")).to_have_value("50")
        q("[name=focalLengthMm]").fill("105")
        expect(mm).to_have_value("105")
        expect(zoom).to_have_value("105")
        q("[name=offsetXDeg]").fill("0.191")
        q("[name=offsetYDeg]").fill("1.934")
        q("#vertical").click()
        expect(q("[name=offsetXDeg]")).to_have_value("0")
        expect(q("[name=offsetYDeg]")).to_have_value("1.934")
        self.page.reload(wait_until="domcontentloaded")
        expect(q("#vertical")).to_have_attribute("aria-pressed","true",timeout=READY_MS)
        expect(q("[name=offsetYDeg]")).to_have_value("1.934")
        q("#frame").click(position={"x":68,"y":65})
        expect(q("[name=offsetXDeg]")).to_have_value("0")
        expect(q("[name=offsetYDeg]")).not_to_have_value("1.934")
        q("#vertical").click()
        q("#frame").click(position={"x":68,"y":65})
        self.assertNotEqual(float(q("[name=offsetXDeg]").input_value()),0)
        self.page.reload(wait_until="domcontentloaded")
        expect(mm).to_have_value("105",timeout=READY_MS)
        expect(q("#vertical")).to_have_attribute("aria-pressed","false")

    def test_caption_clears_the_subject_and_enlarged_view(self):
        self.settings()
        q = self.q
        expect(q("#previewMode")).to_be_visible(timeout=READY_MS)

        def caption_below():
            photo = q("#frame").bounding_box()
            caption = q("#previewMode").bounding_box()
            self.assertGreaterEqual(caption["y"],photo["y"] + photo["height"] - 1)
            self.assertLessEqual(caption["x"] + caption["width"],self.page.viewport_size["width"] + 1)

        q("[name=frameY]").fill("85")
        caption_below()
        q("[name=frameY]").fill("50")
        self.page.set_viewport_size({"width":320,"height":568})
        self.page.evaluate("document.documentElement.style.fontSize='200%'")
        caption_below()
        q("[name=focalLengthMm]").fill("")
        expect(q("#frame")).to_be_hidden()
        expect(q("#previewMode")).to_be_hidden()

    def test_view_direction_is_a_preview_until_applied(self):
        self.settings()
        q = self.q
        saved = self.page.evaluate("localStorage.shootingPlan")
        expect(q("#mockSide")).to_be_visible(timeout=READY_MS)
        q("#mockSide summary").click()
        base = self.coordinates()
        q("#viewSide").select_option("west")
        expect(q("#previewMode")).to_contain_text("다누키호")
        q("[data-az='90']").click()
        expect(q("#viewLabel")).to_contain_text("서쪽에서 동쪽으로 · 90°")
        expect(q("#viewAz")).to_have_value("90")
        q("#viewDegrees").fill("361")
        expect(q("#useDirection")).to_be_disabled()
        q("#viewDegrees").fill("270.25")
        expect(q("#viewLabel")).to_contain_text("동쪽에서 서쪽으로 · 270.25°")
        expect(q("#useDirection")).to_be_enabled()
        q("#viewAz").press("End")
        expect(q("#viewLabel")).to_contain_text("남쪽에서 북쪽으로 · 0°")
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"),saved)
        q("#viewWidth").select_option("5")
        q("#useDirection").click()
        self.assertEqual(self.coordinates(),base)
        point = "JSON.parse(localStorage.shootingPlan).options.points[0]"
        self.assertEqual(self.page.evaluate(point+".direction"),{"az":0,"width":5})
        self.page.reload(wait_until="domcontentloaded")
        expect(q("#limitText")).to_contain_text("0° ±5°",timeout=READY_MS)
        expect(q("#viewLabel")).to_contain_text("남쪽에서 북쪽으로",timeout=READY_MS)
        q("#clearDirection").click()
        expect(q("#directionLimit")).to_be_hidden()
        self.assertNotIn("direction",self.page.evaluate(point))

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP") and os.getenv("FUJI_PAGES_DIST"), "후지산 공개본 필요")
    def test_fuji_pack_same_point_keeps_view_controls(self):
        q = self.q
        self.page.goto(self.root + os.environ["FUJI_PAGES_DIST"] + "/plan.html")
        expect(q("#mockSide")).to_be_visible(timeout=READY_MS)
        self.choose("35.34204, 138.56142")
        expect(q("#fieldFeedback")).to_contain_text("선택했습니다",timeout=READY_MS)
        expect(q("#mockSide")).to_be_visible(timeout=READY_MS)
        q("#mockSide summary").click()
        west = q("#viewSide option[value=west]")
        expect(west).to_have_js_property("disabled",True,timeout=READY_MS)
        q("#viewDegrees").fill("90")
        expect(q("#viewLabel")).to_contain_text("90°")
        self.choose("35.345, 138.85")
        expect(q("#fieldFeedback")).to_contain_text("선택했습니다",timeout=READY_MS)
        expect(west).to_have_js_property("disabled",False,timeout=READY_MS)
        expect(q("#viewSide option[value=east]")).to_have_js_property("disabled",True,timeout=READY_MS)

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP") and os.getenv("FUJI_PAGES_DIST"), "후지산 공개본 필요")
    def test_fuji_pack_search_retains_camera_and_only_compares_on_request(self):
        q = self.q
        self.page.goto(self.root + os.environ["FUJI_PAGES_DIST"] + "/")
        expect(q("#mockSide")).to_be_visible(timeout=READY_MS)
        q("[data-mm='105']").click()
        q("[name=offsetXDeg]").fill("0.191")
        q("[name=offsetYDeg]").fill("1.934")
        q("#vertical").click()
        q("#mockSide summary").click()
        q("[data-az='90']").click()
        expect(q("#viewLabel")).to_contain_text("90°")
        q("#useDirection").click()
        expect(q("#limitText")).to_contain_text("90° ±10°")
        plan = self.page.evaluate("localStorage.shootingPlan")
        self.page.evaluate("window.beforePhoto = document.querySelector('#sceneSketch').toDataURL()")
        same = "window.beforePhoto === document.querySelector('#sceneSketch').toDataURL()"
        q("#searchFuji").click()
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        expect(q("#showGoal")).to_have_attribute("aria-pressed","true")
        expect(q("#vertical")).to_have_attribute("aria-pressed","true")
        expect(q("#arrangement")).to_contain_text("위 1.934°")
        self.assertTrue(self.page.evaluate(same))
        q("#shotList button").filter(has_text="18:19").click()
        expect(q("#shotDetail")).to_contain_text("35.35142")
        q("#openShot").click()
        expect(q("#pinText")).to_contain_text("천체 건물 통과",timeout=45000)
        expect(q("#pinText")).to_contain_text("기하 추정(해발 709.8 m)")
        expect(q("#summary")).to_contain_text("카메라 해발 709.8 m")
        q("#edit").click()
        expect(q("#vertical")).to_have_attribute("aria-pressed","true")
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"),plan)
        self.assertTrue(self.page.evaluate(same))
        q("#shotList button").first.click()
        self.assertTrue(self.page.evaluate(same))
        q("#showSite").click()
        expect(q("#previewMode")).to_contain_text("선택 촬영지")
        self.assertFalse(self.page.evaluate(same))
        self.page.set_viewport_size({"width":320,"height":568})
        self.page.evaluate("document.documentElement.style.fontSize='200%'")
        self.assertTrue(self.page.evaluate("""() =>
          document.querySelector('#previewMode').getBoundingClientRect().top >=
          document.querySelector('#frame').getBoundingClientRect().bottom - 1"""))
        expect(q("#frontKey")).to_be_visible()
        expect(q("#bodyKey")).to_be_visible()
        expect(q("#frameKey > span:last-child")).to_be_hidden()
        q("#showGoal").click()
        self.assertTrue(self.page.evaluate("""() =>
          document.querySelector('#frame').getBoundingClientRect().top >=
          document.querySelector('#planNav').getBoundingClientRect().bottom - 1"""))
        self.assertTrue(self.page.evaluate(same))
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"),plan)
        expect(q("#viewLabel")).to_contain_text("90°")
        expect(q("#lensMm")).to_have_value("105")
        q("#mockSide summary").click()
        q("[data-az='270']").click()
        expect(q("#viewLabel")).to_contain_text("270°")
        expect(q("#limitText")).to_contain_text("90° ±10°")
        expect(q("#fieldShots")).to_be_visible()
        q("#useDirection").click()
        expect(q("#fieldShots")).to_be_hidden()

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP") and os.getenv("FUJI_PAGES_DIST"), "후지산 공개본 필요")
    def test_fuji_pack_turn_preview_and_retry_only_unsets_the_direction(self):
        q = self.q
        self.page.goto(self.root + os.environ["FUJI_PAGES_DIST"] + "/plan.html")
        expect(q("#mockSide")).to_be_visible(timeout=READY_MS)
        q("#vertical").click()
        q("#lensMm").fill("105")
        q("#mockSide summary").click()
        q("#viewSide").select_option("west")
        expect(q("#previewMode")).to_contain_text("다누키호")
        q("#useDirection").click()
        expect(q("#previewMode")).to_contain_text("다누키호")
        q("#clearDirection").click()
        saved = json.loads(self.page.evaluate("localStorage.shootingPlan"))
        q("#mockSide summary").click()
        q("[data-az='270']").click()
        expect(q("#ridgeWarning")).to_be_visible()
        q("[data-az='0']").click()
        expect(q("#ridgeWarning")).to_be_hidden()
        q("#viewWidth").select_option("3")
        q("#useDirection").click()
        q("#searchFuji").click()
        expect(q("#fieldFeedback")).to_contain_text("촬영 방향 밖",timeout=60000)
        expect(q("#fieldShots")).to_be_hidden()
        q("#retryAllDirections").click()
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        expect(q("#directionLimit")).to_be_hidden()
        expect(q("#vertical")).to_have_attribute("aria-pressed","true")
        self.assertEqual(json.loads(self.page.evaluate("localStorage.shootingPlan")),saved)

    def test_plan_load_error_can_retry_without_changing_saved_plan(self):
        self.settings()
        q = self.q
        q("[data-mm='105']").click()
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.assertEqual(json.loads(saved)["focalLengthMm"], 105)
        failed = []

        def unavailable(route):
            route.fulfill(status=503, content_type="text/plain", body="Service Unavailable")
            failed.append(route.request.url)

        self.page.route("**/fuji-point.js", unavailable, times=1)
        self.page.reload(wait_until="domcontentloaded", timeout=READY_MS)
        # Firefox는 모듈을 거부할 때 response 이벤트를 생략할 수 있다.
        self.assertEqual(failed, [self.root + "fuji-point.js"])
        expected = f"503 {failed[0]}"
        if expected in self.errors:
            self.errors.remove(expected)
        expect(q("#planStartup")).to_contain_text("열지 못했습니다")
        for item in ("#planNav", "#plan", "#pointEditor", "#tryFuji", "#savedBoard"):
            expect(q(item)).to_be_hidden()
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)
        q("#planStartup a").click()
        expect(q("#fieldMap .leaflet-map-pane")).to_be_attached(timeout=READY_MS)
        expect(q("#planStartup")).to_be_hidden()
        expect(q("[name=focalLengthMm]")).to_have_value("105")

    def test_no_tiles_and_invalid_pick_keep_previous_point(self):
        self.settings()
        q = self.q
        previous = self.coordinates()
        self.choose("35,invalid")
        expect(q("#fieldFeedback")).to_contain_text("위도")
        self.choose("35.50,138.55")
        expect(q("#fieldFeedback")).to_contain_text("범위 밖")
        expect(q("#searchFuji")).to_be_disabled()
        q("#cancelPoint").click()
        self.choose("35.363,138.731")
        expect(q("#fieldFeedback")).to_contain_text("ZIP")
        self.assertEqual(self.coordinates(),previous)
        expect(q("#forecast")).to_be_hidden()
        q("#cancelPoint").click()
        expect(q("#searchFuji")).to_be_enabled()
        self.assertEqual(self.coordinates(),previous)

    def test_frame_and_desk_navigation_at_large_text(self):
        self.page.set_viewport_size({"width":320,"height":568})
        self.settings()
        q = self.q
        expect(q('#planNav [data-jump="options"]')).to_have_attribute("aria-current","location")
        self.page.evaluate("document.documentElement.style.fontSize='200%'")
        q("#editor .night").click()
        expect(q("#fieldMap .leaflet-map-pane")).to_have_css("filter","none")
        expect(q("#fieldMap .fuji-terrain").first).to_be_attached(timeout=READY_MS)
        self.assertLessEqual(self.page.evaluate("document.documentElement.scrollWidth"),320)
        q("#toFrame").click()
        expect(q("#frameBlock")).to_be_focused()
        q("[data-mm='105']").click()
        expect(q("[name=focalLengthMm]")).to_have_value("105")
        q("#editor [data-jump='options']").click()
        expect(q("#options")).to_be_focused()
        self.assertLessEqual(self.page.evaluate("document.documentElement.scrollWidth"),320)

    def test_large_text_keeps_map_target_and_date_clear(self):
        self.page.set_viewport_size({"width":912,"height":720})
        self.settings()
        self.page.evaluate("document.documentElement.style.fontSize='200%'")
        expect(self.q("#fieldMap .fieldTarget i")).to_be_visible(timeout=READY_MS)
        self.page.wait_for_function("""() => {
            const rect = s => document.querySelector(s).getBoundingClientRect();
            const point = rect('#fieldMap .fieldTarget i'), date = rect('.fieldWhen input');
            return point.bottom < rect('#pickHelp').top && point.top > rect('.fieldBar').bottom &&
                date.width >= 8.5 * parseFloat(getComputedStyle(document.querySelector('.fieldWhen input')).fontSize);
        }""", timeout=READY_MS)
        self.assertLessEqual(self.page.evaluate("document.documentElement.scrollWidth"),912)

    def pages(self):
        archive = ZipFile(os.environ["FUJI_PACK_ZIP"])
        self.addCleanup(archive.close)
        self.downloads = []
        html = (ROOT/"plan.html").read_text(encoding="utf-8").replace("</head>",
            '<meta name="fuji-height" content="fuji-v1.0.0">'
            '<meta name="fuji-pack" content="fuji-abcd-v1.0.0.zip"></head>')

        def tile(route):
            name = route.request.url.split("/fuji-v1.0.0/")[1]
            route.fulfill(body=archive.read("terrain/15/"+name),content_type="image/png")

        def download(route):
            self.downloads.append(route.request.url)
            route.fulfill(path=os.environ["FUJI_PACK_ZIP"],content_type="application/zip")

        self.page.route("**/plan.html", lambda route: route.fulfill(body=html,content_type="text/html; charset=utf-8"))
        self.page.route("**/fuji-v1.0.0/*/*.png",tile)
        self.page.route("**/fuji-abcd-v1.0.0.zip",download)
        self.settings()

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_arbitrary_desk_click_and_forecast(self):
        self.pages()
        q = self.q
        standard = self.coordinates()
        q("#fieldMap").click(position={"x":411,"y":294})
        expect(q("#fieldFeedback")).to_contain_text("선택했습니다",timeout=READY_MS)
        self.assertNotEqual(self.coordinates(),standard)
        self.choose("35.375, 138.750")
        expect(q("#fieldInput")).to_be_hidden()
        self.assertEqual(self.coordinates(),[35.375,138.75,2717.6])
        expect(q("#fieldSubject")).to_contain_text("DEM5A")
        self.assertEqual(self.downloads,[])
        q("#searchFuji").click()
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        self.assertEqual(len(self.downloads),1)
        expect(q("#fieldMap .fieldSite.focus")).to_be_visible()
        expect(q("#fieldMap .fieldSite")).to_have_count(q("#shotList button").count())
        self.assertTrue(q("#fieldMap").evaluate("""el => {
            const map = el.getBoundingClientRect();
            return [...el.querySelectorAll(".fieldSite")].every(pin => {
                const box = pin.getBoundingClientRect();
                return box.left >= map.left && box.right <= map.right &&
                    box.top >= map.top && box.bottom <= map.bottom;
            });
        }"""))
        times = [s.split()[-1] for s in q("#shotList button").all_text_contents()]
        self.assertEqual(sorted(times),times)
        candidate = q("#shotList button").nth(2)
        candidate.click()
        expect(q("#shotTime")).to_contain_text("촬영지 3")
        q("#shotForward").click()
        expect(q("#shotTime")).to_contain_text("촬영지 4")
        q("#shotBack").click()
        expect(candidate).to_have_attribute("aria-pressed","true")
        q("#fieldRay").click()
        expect(q("#fieldMap .fieldTarget")).to_be_in_viewport()
        chosen = candidate.inner_text().split()[-1]
        expect(q("#shotOffset")).to_contain_text(chosen)
        expect(q("#showGoal")).to_have_attribute("aria-pressed","true")
        q("#showSite").click()
        expect(q("#previewMode")).to_contain_text(chosen)
        expect(q("#shotDetail")).to_contain_text("출입 미확인")
        expect(q("#shotDetail")).not_to_contain_text("수면·길 미확인")
        self.page.set_viewport_size({"width":390,"height":844})
        q("#toFrame").click()
        expect(q("#frameSteps")).to_be_in_viewport()
        q("#frameForward").click()
        expect(q("#frameSite")).to_contain_text("촬영지 4 /")
        expect(q("#previewMode")).to_contain_text(times[3])
        q("#frameBack").click()
        expect(candidate).to_have_attribute("aria-pressed","true")
        q("#goCalculate").click()
        expect(q("#fieldMap")).to_be_in_viewport()
        self.page.set_viewport_size({"width":1440,"height":920})
        previous = self.page.evaluate("localStorage.shootingPlan")
        q("#openShot").click()
        expect(q("#when")).to_have_text(chosen,timeout=READY_MS)
        expect(q("#pinText")).to_contain_text("천체 건물 통과",timeout=45000)
        q("#edit").click()
        expect(candidate).to_have_attribute("aria-pressed","true")
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"),previous)
        q("#fieldMap").click(position={"x":290,"y":211})
        expect(q("#fieldApply")).to_have_text("새 전경으로 선택")
        expect(q("#fieldPair")).not_to_have_value("35.375, 138.75")
        q("#dismissPair").click()
        expect(candidate).to_have_attribute("aria-pressed","true")
        self.assertEqual(self.coordinates(),[35.375,138.75,2717.6])
        q("[name=date]").fill("2027-02-21")
        expect(q("#fieldShots")).to_be_hidden()
        expect(q("#fieldMap .fieldSite")).to_have_count(0)

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_search_preserves_library_focus(self):
        self.page.set_viewport_size({"width":390,"height":844})
        self.pages()
        q = self.q
        pending = []
        self.page.route("**/fuji-abcd-v1.0.0.zip",lambda route: pending.append(route))
        with self.page.expect_request("**/fuji-abcd-v1.0.0.zip"):
            q("#searchFuji").click()
        q('#planNav [data-jump="savedBoard"]').click()
        expect(q("#savedBoard")).to_be_focused()
        pending[0].fulfill(path=os.environ["FUJI_PACK_ZIP"],content_type="application/zip")
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        expect(q("#savedBoard")).to_be_focused()
        expect(q("#savedBoard")).to_be_in_viewport()
        q("#goCalculate").click()
        expect(q("#options")).to_be_focused()
        expect(q("#fieldMap")).to_be_in_viewport()

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_drag_preserves_frame_after_results(self):
        self.page.set_viewport_size({"width":390,"height":844})
        self.pages()
        q = self.q
        q("#searchFuji").click()
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        q("#toFrame").click()
        expect(q("#frameBlock")).to_be_focused()
        rect = q("#frame").bounding_box()
        x = rect["x"] + rect["width"] * .576
        y = rect["y"] + rect["height"] * .372
        mouse = self.page.mouse
        mouse.move(rect["x"] + rect["width"] * .5,rect["y"] + rect["height"] * .254)
        mouse.down()
        mouse.move(x,y,steps=6)
        mouse.up()
        expect(q("#fieldShots")).to_be_hidden()
        self.assertAlmostEqual(q("#frame").bounding_box()["y"],rect["y"],delta=1.1)
        marker = q("#marker").bounding_box()
        self.assertAlmostEqual(marker["x"] + marker["width"] / 2,x,delta=1.5)
        self.assertAlmostEqual(marker["y"] + marker["height"] / 2,y,delta=1.5)
        mouse.click(rect["x"] + rect["width"] / 2,y)
        expect(q("[name=offsetXDeg]")).to_have_value("0.00000")

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_next_day_respects_selected_point_and_original_plan(self):
        self.page.set_viewport_size({"width":390,"height":844})
        self.pages()
        q = self.q
        self.choose("35.32125,138.64375")
        expect(q("#fieldInput")).to_be_hidden()
        original = self.coordinates()
        saved = self.page.evaluate("localStorage.shootingPlan")
        q("#searchFuji").click()
        expect(q("#otherDay")).to_be_visible(timeout=60000)
        expect(q("#fieldFeedback")).to_contain_text("2027-02-20 · 촬영지 0곳")
        q("#exclusionTitle").click()
        expect(q("#exclusionReasons")).to_contain_text("건물 높이 누락")
        expect(q("#fieldMap .sightBlock")).to_be_visible()
        expect(q("#fieldMap .sightCamera")).to_be_visible()
        expect(q("#fieldMap .fieldSite")).to_have_count(0)
        expect(q("#goCalculate")).to_have_text("검사 결과")
        self.page.set_viewport_size({"width":944,"height":650})
        self.page.wait_for_function("""() => {
            const rect = selector => document.querySelector(selector).getBoundingClientRect();
            const map = rect('#fieldMap'), keys = rect('#fieldCanvas .mapKeys');
            return innerWidth === 944 && map.left > 0 && ['.fieldTarget','.sightCamera','.sightBlock'].every(selector => {
                const r = rect(selector);
                return r.left >= map.left && r.right <= map.right && r.top >= map.top && r.bottom <= map.bottom &&
                    (r.right <= keys.left || r.top >= keys.bottom);
            });
        }""")
        self.page.set_viewport_size({"width":390,"height":844})
        q("#exclusionTitle").click()
        expect(q("#fieldMap .sightBlock")).to_have_count(0)
        q("#otherDay").click()
        expect(q("#otherDay")).to_contain_text("취소")
        q("#otherDay").click()
        expect(q("#dayStatus")).to_contain_text("취소")
        q("#otherDay").click()
        expect(q("#otherDay")).to_contain_text("2027-02-21",timeout=60000)
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"),saved)
        self.assertEqual(self.coordinates(),original)
        expect(q("[name=date]")).to_have_value("2027-02-20")
        q("#otherDay").click()
        expect(q("#shotTime")).to_contain_text("18:41",timeout=60000)
        expect(q("#shotList button")).to_have_count(2)
        expect(q("[name=date]")).to_have_value("2027-02-21")
        self.assertEqual(self.coordinates(),original)
        expect(q("#emptyShots")).to_be_hidden()
        q("#restoreDay").click()
        expect(q("[name=date]")).to_have_value("2027-02-20")
        expect(q("#otherDay")).to_be_visible(timeout=60000)
        expect(q("#restoreDay")).to_be_hidden()
        q("#otherDay").click()
        q("[name=date]").fill("2027-02-23")
        expect(q("#otherDay")).to_be_hidden()
        expect(q("#fieldShots")).to_be_hidden()
        expect(q("#searchFuji")).to_be_enabled()
        self.assertEqual(len(self.downloads),1)

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_crater_opt_in_and_restore(self):
        self.page.set_viewport_size({"width":390,"height":844})
        self.pages()
        q = self.q
        self.choose("35.363,138.731")
        expect(q("#fieldInput")).to_be_hidden()
        original = self.coordinates()
        self.assertEqual(original,[35.363,138.731,3537.4])
        q("#toFrame").click()
        q("#searchFuji").click()
        expect(q("#tryRidge")).to_be_visible(timeout=60000)
        expect(q("#fieldFeedback")).to_contain_text("가림")
        self.assertEqual(self.coordinates(),original)
        expect(q("#fieldShots")).to_be_hidden()
        q("#tryRidge").click()
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        self.assertNotEqual(self.coordinates(),original)
        q("#restoreRidge").click()
        self.assertEqual(self.coordinates(),original)
        expect(q("#fieldShots")).to_be_hidden()
        expect(q("#fieldFeedback")).not_to_contain_text("가림")
        self.assertEqual(len(self.downloads),1)

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_late_response_and_manual_elevation(self):
        self.pages()
        q = self.q
        pending = []
        self.page.route("**/fuji-v1.0.0/*/*.png",lambda route: pending.append(route),times=1)
        self.choose("35.35,138.72")
        expect(q("#fieldFeedback")).to_contain_text("확인 중")
        self.choose("35.375,138.75")
        expect(q("#fieldInput")).to_be_hidden()
        self.assertEqual(len(pending),1)
        pending[0].fallback()
        expect(q("#fieldLocation")).to_contain_text("2717.6")
        q("[name=latitude]").fill("35.345")
        q("[name=longitude]").fill("138.85")
        q("[name=longitude]").press("Tab")
        expect(q("[name=elevationM]")).to_have_value("880",timeout=READY_MS)
        q("[name=elevationM]").fill("904")
        expect(q("#fieldSubject")).to_contain_text("직접 입력")
        self.assertEqual(self.coordinates(),[35.345,138.85,904])
        self.assertEqual(self.downloads,[])

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_tile_error_retries_exact_point_from_archive(self):
        self.pages()
        q = self.q
        original = self.coordinates()
        self.page.route("**/fuji-v1.0.0/*/*.png",lambda route: route.abort())
        self.choose("35.375,138.75")
        expect(q("#fieldFeedback")).to_contain_text("표고를 읽지 못했습니다")
        self.assertEqual(self.coordinates(),original)
        expect(q("#searchFuji")).to_be_disabled()
        q("#retryWithPack").click()
        expect(q("#fieldFeedback")).to_contain_text("선택했습니다",timeout=45000)
        self.assertEqual(self.coordinates(),[35.375,138.75,2717.6])
        self.assertEqual(len(self.downloads),1)
        expect(q("#pendingChoice")).to_be_hidden()
        expect(q("#searchFuji")).to_be_enabled()
        q("#searchFuji").click()
        q("#stopFuji").click()
        expect(q("#fieldFeedback")).to_contain_text("취소")
        expect(q("#fieldShots")).to_be_hidden()
        self.assertEqual(self.coordinates(),[35.375,138.75,2717.6])

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_network_error_offers_manual_file_without_stale_result(self):
        self.pages()
        q = self.q
        original = self.coordinates()
        self.page.route("**/fuji-abcd-v1.0.0.zip",lambda route: route.abort())
        q("#searchFuji").click()
        expect(q("#fieldFeedback")).to_contain_text("내려받지 못했습니다")
        expect(q("#fieldBrowse")).to_be_visible()
        expect(q("#fieldShots")).to_be_hidden()
        self.assertEqual(self.coordinates(),original)
        q("#fieldZip").set_input_files(os.environ["FUJI_PACK_ZIP"])
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        expect(q("#quickPack")).to_be_hidden()
        self.assertEqual(self.coordinates(),original)

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_access_window_shared_with_detail(self):
        self.pages()
        q = self.q
        closed = {"kind":"closed", "source":"일시 통제 시험", "zone":"네 구역",
                  "points":[[35,138],[36,138],[36,139],[35,139]],
                  "from":"2027-02-20T00:00+09:00","until":"2027-02-21T00:00+09:00"}
        upload = {"name":"closed.json","mimeType":"application/json",
                  "buffer":json.dumps([closed],ensure_ascii=False).encode()}
        q("#searchFuji").click()
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        q("#openShot").click()
        expect(q("#pinText")).to_contain_text("지형 통과",timeout=45000)
        q("#accessFile").set_input_files(upload)
        expect(q("#pinText")).to_contain_text("추천 제외 · 출입 통제")
        q("#edit").click()
        expect(q("#fieldShots")).to_be_hidden()
        expect(q("#searchHelp")).to_contain_text("현장 근거 1건")
        q("#planAccess summary").click()
        expect(q("#accessFile")).to_be_visible()
        q("#accessFile").set_input_files({**upload, "buffer":b"invalid"})
        expect(q("#accessStatus")).to_contain_text("이전 근거 1건 유지")
        q("#searchFuji").click()
        expect(q("#fieldFeedback")).to_contain_text("출입 제한",timeout=60000)
        expect(q("#fieldShots")).to_be_hidden()
        q("#clearAccess").click()
        expect(q("#searchHelp")).not_to_contain_text("현장 근거")
        q("#searchFuji").click()
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        self.assertNotIn("일시 통제 시험",self.page.evaluate("JSON.stringify(localStorage)"))
        self.assertEqual(len(self.downloads),1)

    @unittest.skipUnless(os.getenv("FUJI_PACK_ZIP"), "후지산 배포 자료 필요")
    def test_fuji_pack_m31_daylight_is_not_dark_sky(self):
        self.pages()
        q = self.q
        self.choose("35.3592187,138.7314677")
        expect(q("#fieldInput")).to_be_hidden()
        q("[name=target]").select_option("M31")
        q("[name=date]").fill("2027-08-10")
        q("[name=focalLengthMm]").fill("135")
        q("[name=offsetXDeg]").fill("0.27")
        q("[name=offsetYDeg]").fill("-0.1")
        q("[name=frameY]").fill("60")
        q("#searchFuji").click()
        expect(q("#shotTime")).to_contain_text("일치",timeout=60000)
        expect(q("#shotDetail")).to_contain_text("하늘이 밝아 M31 관측이 어렵습니다")

    @unittest.skipUnless(os.getenv("FUJI_PAGES_DIST"), "정적 배포 파일 필요")
    def test_fuji_pack_published_routes_and_height_tiles(self):
        folder = os.environ["FUJI_PAGES_DIST"]
        dist = ROOT / folder
        self.assertEqual((dist/"index.html").read_bytes(),(dist/"plan.html").read_bytes())
        with ZipFile(os.environ["FUJI_PACK_ZIP"]) as archive:
            paths = [s.removeprefix("terrain/15/") for s in archive.namelist()
                     if s.startswith("terrain/15/") and s.endswith(".png")]
            self.assertGreater(len(paths),1000)
            for name in paths:
                self.assertEqual((dist/"fuji-v1.0.0"/name).stat().st_size,
                                 archive.getinfo("terrain/15/"+name).file_size)
        url = self.root + folder + "/"
        q = self.q
        downloads = []
        self.page.on("request", lambda r: downloads.append(r.url) if r.url.endswith(".zip") else None)
        self.page.goto(url)
        expect(q("#fieldMap")).to_be_visible(timeout=READY_MS)
        self.page.set_viewport_size({"width":390,"height":844})
        self.choose("35.225, 138.614")
        expect(q("#fieldInput")).to_be_hidden(timeout=READY_MS)
        self.assertEqual(self.coordinates(),[35.225,138.614,122.9])
        q("#fieldAll").click()
        expect(q(".fieldTarget")).to_be_visible()
        self.assertTrue(q("#fieldCanvas").evaluate("""el => {
            const area = el.getBoundingClientRect();
            const tools = [...el.querySelectorAll(".fieldBar,.mapKeys,#pickHelp,#fieldCoord")]
                .filter(control => control.offsetWidth).map(control => control.getBoundingClientRect());
            return [...el.querySelectorAll(".fieldTarget,.fieldTarget span")].every(pin => {
                const box = pin.getBoundingClientRect();
                return box.left >= area.left && box.right <= area.right &&
                    box.top >= area.top && box.bottom <= area.bottom &&
                    tools.every(t => t.right <= box.left || t.left >= box.right ||
                        t.bottom <= box.top || t.top >= box.bottom);
            });
        }"""))
        q("#fieldPeak").click()
        self.choose("35.4, 138.55")
        expect(q("#fieldFeedback")).to_contain_text("선택했습니다",timeout=READY_MS)
        self.assertEqual(self.coordinates(),[35.4,138.55,923.7])
        self.choose("35.368984, 138.743182")
        expect(q("#fieldFeedback")).to_contain_text("선택했습니다",timeout=READY_MS)
        expect(q("#previewMode")).to_contain_text("모의 구도",timeout=READY_MS)
        self.assertEqual(self.coordinates()[:2],[35.368984,138.743182])
        self.assertEqual(downloads,[])
        q("#goCalculate").click()
        expect(q("#fieldActions")).to_be_in_viewport()
        expect(q("#forecast")).to_be_hidden()
        saved = self.page.evaluate("localStorage.shootingPlan")
        q(".tryLake").click()
        expect(self.page).to_have_url(url+"tanuki.html")
        expect(q(".map-dot").first).to_be_visible(timeout=READY_MS)
        self.page.goto(url+"?example=lake")
        expect(self.page).to_have_url(url+"lake.html?example=lake")
        self.map_ready()
        self.page.goto(url+"plan.html")
        expect(q("#fieldMap")).to_be_visible()
        self.assertEqual(self.coordinates()[:2],[35.368984,138.743182])
        self.assertEqual(self.page.evaluate("localStorage.shootingPlan"),saved)
