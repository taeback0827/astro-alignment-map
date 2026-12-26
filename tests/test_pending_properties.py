from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase, FLAT_DEM


class PendingProperties(BrowserCase):
    def setUp(self):
        super().setUp()
        self.page.route("**/xyz/dem/11/**", lambda r: r.fulfill(
            body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        # 실제 표고 함수는 유지하고 후속 타일 묶음의 완료 순서만 제어한다.
        self.page.route("**/alignment.js", lambda r: r.fulfill(
            content_type="text/javascript", body="""
            export * from './alignment.js?original';
            import {terrain as original} from './alignment.js?original';
            export async function terrain(...args) {
                const height = await original(...args);
                const load = height.load;
                height.load = () => window.pending?.() ?? load();
                return height;
            }
        """))
        self.settings()

    def survey(self):
        self.q("#calculate").click()
        self.q("#clock").fill("41")
        self.q("#terrain").click()
        self.q("#survey [name=lat]").fill("35.345")
        self.q("#survey [name=lon]").fill("138.85")
        self.q("#runSurvey").click()
        expect(self.q("#geo .sample")).to_have_count(77)

    def test_refresh_preserves_playback(self):
        self.survey()
        for site, ticks in zip(Random(216).sample(range(77), 2), [2, 4], strict=True):
            marker = self.q("#geo .sample").nth(site)
            marker.press("Enter")
            start = int(self.q("#clock").input_value())
            self.q("#animate").evaluate("""(button, ticks) => {
                let tick;
                const interval = window.setInterval;
                window.setInterval = fn => { tick = fn; return -1; };
                try { button.click(); } finally { window.setInterval = interval; }
                let finish;
                const batch = new Promise(resolve => { finish = resolve; });
                window.loads = 0;
                window.pending = () => { window.loads++; return batch; };
                for (let i = 0; i < ticks; i++) tick();
                delete window.pending;
                finish(true);
            }""", ticks)
            self.assertEqual(self.q("#animate").text_content(), "일시정지")
            self.assertEqual(self.page.evaluate("window.loads"), 1)
            expect(marker).to_have_attribute("aria-pressed", "true")
            self.assertEqual(int(self.q("#clock").input_value()), start + ticks)
            self.q("#dayMap button").first.evaluate("el => el.click()")
            self.assertEqual(self.q("#animate").text_content(), "재생")

    def test_failed_refresh_clears_samples(self):
        self.survey()
        for minute in Random(116).sample(range(42, 49), 2):
            self.page.evaluate("""() => {
                window.pending = () => {
                    delete window.pending;
                    return Promise.reject(new Error("terrain unavailable"));
                };
            }""")
            self.q("#clock").fill(str(minute))
            expect(self.q("#sampleInfo")).to_contain_text("terrain unavailable")
            self.assertEqual(self.q("#geo .sample").count(), 0)
            self.assertEqual(self.q("#sampleList button").count(), 0)
            self.q("#runSurvey").click()
            expect(self.q("#geo .sample")).to_have_count(77)

    def hold_date(self, rounds):
        self.q("[name=target]").select_option("M31")
        self.open_map("fuji.html")
        self.q("#grid button").nth(Random(117).randrange(77)).click()
        self.page.evaluate("""rounds => {
            window.pending = () => {
                if (--rounds > 0) return Promise.resolve(true);
                delete window.pending;
                return new Promise(resolve => { window.release = resolve; });
            };
        }""", rounds)
        self.q("#checkDates").click()
        self.page.wait_for_function("() => !!window.release")

    def test_first_request_is_cancellable(self):
        self.hold_date(1)
        self.assertIn("취소", self.q("#checkDates").text_content())
        self.q("#checkDates").click()
        self.page.evaluate("window.release(true)")
        expect(self.q("#dateProgress")).to_contain_text("취소")
        self.assertEqual(self.q("#dateWindows .dayRow").count(), 0)

    def test_wait_for_last_batch_before_counting(self):
        self.hold_date(Random(86).randint(2, 5))
        self.assertIn("표본 0/1440개 완료", self.q("#dateProgress").text_content())
        self.page.evaluate("window.release(true)")
        expect(self.q("#dateWindows .dayRow")).to_have_count(1)

    def test_opening_completed_day_keeps_cancel_enabled(self):
        self.q("[name=target]").select_option("M31")
        self.q("[name=focalLengthMm]").fill("20")
        site, x, y = Random(1171).choice([
            (17, 32.5494, 4.3792), (18, 32.6852, 4.7087), (19, 32.8161, 5.0252),
        ])
        self.q("[name=offsetXDeg]").fill(str(x))
        self.q("[name=offsetYDeg]").fill(str(y))
        self.q("[name=toleranceDeg]").fill("0.02")
        self.open_map("fuji.html")
        self.q("#dates summary").click()
        self.q("#dates [name=from]").fill("2026-12-20")
        self.q("#dates [name=until]").fill("2026-12-22")
        self.q("#dates form button").first.click()
        self.map_ready()
        self.q("#grid button").nth(site).click()
        self.page.evaluate("""() => {
            window.pending = () => {
                if (!document.querySelector('#dateWindows .dayRow')) return;
                delete window.pending;
                return new Promise(resolve => { window.resumeSearch = resolve; });
            };
        }""")
        check = self.q("#checkDates")
        check.click()
        self.page.wait_for_function("() => !!window.resumeSearch")
        self.page.evaluate("""() => {
            window.pending = () => {
                delete window.pending;
                return new Promise(resolve => { window.resumeMap = resolve; });
            };
        }""")
        self.q("#dateWindows .dayRow button").first.click()
        self.page.wait_for_function("() => !!window.resumeMap")
        self.assertTrue(check.is_enabled())
        check.click()
        self.page.evaluate("() => { window.resumeSearch(true); window.resumeMap(true); }")
        self.map_ready()
        expect(self.q("#dateWindows .dayRow")).to_have_count(1)
