"""날짜 편집과 탐색 취소, 호숫가 자료 재시도의 화면 상태를 검사한다."""
from datetime import date, timedelta
from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase
from tests.test_map import FLAT_DEM


class DatesProperties(BrowserCase):
    def open_dates(self) -> None:
        self.settings()
        self.q("#calculate").click()
        self.q("#dates summary").click()

    def enter_range(self, start: date, end: date) -> None:
        self.q("#dates [name=from]").fill(start.isoformat())
        self.q("#dates [name=until]").fill(end.isoformat())

    def test_removal_focus(self) -> None:
        rng = Random(174)
        self.open_dates()
        start = date(2026, 12, rng.randint(16, 20))
        days = [start + timedelta(days=i) for i in range(rng.randint(4, 5))]
        self.enter_range(start, days[-1])
        self.q("#dates form button").first.click()
        buttons = self.q("#dates div.dateFields button")
        while len(days) > 1:
            index = len(days) - 1 if len(days) == 3 else rng.randrange(len(days) - 1)
            removed = days.pop(index)
            self.q(f'#dates [aria-label="{removed} 제외"]').press(rng.choice(["Enter", "Space"]))
            expect(buttons).to_have_count(len(days))
            if len(days) == 1:
                expect(self.q("#dates [name=from]")).to_be_focused()
                expect(buttons).to_be_disabled()
                expect(buttons).to_have_text(days[0].isoformat())
                expect(self.q("#dates")).to_contain_text("최소 1일")
            else:
                adjacent = days[min(index, len(days) - 1)]
                expect(self.q(f'#dates [aria-label="{adjacent} 제외"]')).to_be_focused()

    def test_add_replace_counts(self) -> None:
        rng = Random(175)
        self.open_dates()
        panel = self.q("#dates")
        days = self.q("#dayMap button")
        replace = self.q("#dates form button").first
        start = date(2026, 12, rng.randint(16, 19))
        end = start + timedelta(days=rng.randint(1, 2))
        self.enter_range(start, end)
        replace.click()
        selected = {start + timedelta(days=i) for i in range((end - start).days + 1)}
        expect(days).to_have_text([d.isoformat() for d in sorted(selected)])
        replacement = panel.inner_text()
        initial_count = len(selected)
        for extra in (rng.randint(1, 2), 0):
            self.enter_range(end, end + timedelta(days=extra))
            added = {end + timedelta(days=i) for i in range(extra + 1)}
            delta = len(added - selected)
            selected.update(added)
            self.q("#dates [value=add]").click()
            expect(days).to_have_text([d.isoformat() for d in sorted(selected)])
            expect(panel).to_contain_text(f"{delta}일 추가 · {len(selected)}일 선택")
        self.assertIn(f"선택 교체 완료 · {initial_count}일 선택", replacement)
        replace.click()
        expect(days).to_have_text([end.isoformat()])
        expect(panel).to_contain_text("선택 교체 완료 · 1일 선택")

    def test_invalid_range_preserves_selection(self) -> None:
        rng = Random(176)
        self.open_dates()
        start = date(2026, 12, rng.randint(16, 20))
        end = start + timedelta(days=1)
        self.enter_range(start, end)
        replace = self.q("#dates form button").first
        replace.click()
        days = self.q("#dayMap button")
        expected = [start.isoformat(), end.isoformat()]
        expect(days).to_have_text(expected)
        days.last.click()
        time = self.q("#when").inner_text()
        until = self.q("#dates [name=until]")
        alert = self.q("#dates [role=alert]")
        for offset in (-rng.randint(1, 5), 31, rng.randint(32, 36)):
            until.fill((start + timedelta(days=offset)).isoformat())
            replace.click()
            expect(alert).to_contain_text("앞설" if offset < 0 else "31일")
            expect(days).to_have_text(expected)
            expect(days.last).to_have_attribute("aria-pressed", "true")
            expect(self.q("#when")).to_have_text(time)
            expect(until).to_be_focused()
            expect(until).to_have_attribute("aria-invalid", "true")
            self.assertEqual(until.get_attribute("aria-describedby"), alert.get_attribute("id"))
            until.fill("")
            expect(alert).to_be_empty()
            self.assertIsNone(until.get_attribute("aria-invalid"))
        replace.click()
        expect(days).to_have_text([start.isoformat()])

    def test_cancel_keeps_completed_days(self) -> None:
        rng = Random(117)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=FLAT_DEM, headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("[name=target]").select_option("M31")
        self.open_map("fuji.html")
        self.q("#dates summary").click()
        start = date(2026, 12, rng.randint(17, 20))
        dates = [start + timedelta(days=i) for i in range(rng.randint(3, 4))]
        self.enter_range(start, dates[-1])
        self.q("#dates form button").first.click()
        self.map_ready()
        self.q("#grid button").nth(17).click()
        check = self.q("#checkDates")
        rows = self.q("#dateWindows .dayRow")
        for completed in rng.sample([1, 2], 2):
            # 완료 행이 k개가 되면 다음 날의 첫 양보 지점에서 재개를 보류한다.
            self.page.evaluate("""k => {
                const list = document.querySelector("#dateWindows");
                const now = performance.now.bind(performance);
                const timer = window.setTimeout;
                window.releaseDay = null;
                performance.now = () => now() + (list.childElementCount === k ? 100 : 0);
                window.setTimeout = (fn, delay, ...args) => {
                    if (delay === 0 && list.childElementCount === k) {
                        window.setTimeout = timer;
                        performance.now = now;
                        window.releaseDay = () => fn(...args);
                        return 0;
                    }
                    return timer(fn, delay, ...args);
                };
            }""", completed)
            check.click()
            self.page.wait_for_function("() => !!window.releaseDay", timeout=20000)
            before = rows.all_text_contents()
            self.assertEqual([text[:10] for text in before], [d.isoformat() for d in dates[:completed]])
            check.click()
            self.assertEqual(rows.all_text_contents(), before)
            self.page.evaluate("window.releaseDay()")
            self.assertEqual(rows.all_text_contents(), before)
            remaining = ", ".join(d.isoformat() for d in dates[completed:])
            expect(self.q("#dateProgress")).to_contain_text(f"취소 · 날짜 {completed}/{len(dates)}일 완료")
            expect(self.q("#dateProgress")).to_contain_text(f"미검사 {len(dates) - completed}일: {remaining}")

    def test_lake_loading_visibility(self) -> None:
        rng = Random(168)
        pending = []
        url = "**/examples/lakeside.json"
        self.page.route(url, lambda route: pending.append(route))
        for width in (rng.randint(360, 420), rng.randint(1100, 1300)):
            self.page.set_viewport_size({"width": width, "height": 844})
            with self.page.expect_request(url):
                self.page.goto(self.root)
            for selector in ("#map", "#minute", "#fixed", "#preview"):
                expect(self.q(selector)).to_be_hidden()
            pending.pop().fulfill(json=self.data)
            self.map_ready()
            for selector in ("#map", "#minute", "#fixed", "#preview"):
                expect(self.q(selector)).to_be_visible()

    def test_lake_retry_sequence(self) -> None:
        rng = Random(169)
        pending = []
        self.page.expose_function("receivedCount", lambda: len(pending))
        url = "**/examples/lakeside.json"
        self.page.route(url, lambda route: pending.append(route))
        with self.page.expect_request(url):
            self.page.goto(self.root)
        retry = self.page.get_by_role("button", name="다시 시도")
        message = self.q("#load-message:visible, #status:visible")
        failures = rng.sample(["network", "json", "http"], 3)
        for index, failure in enumerate(failures):
            self.page.wait_for_function("async i => await receivedCount() > i", arg=index)
            request = pending[index]
            if failure == "network":
                request.abort()
                expect(message).to_contain_text("네트워크")
            elif failure == "json":
                request.fulfill(body="{", content_type="application/json")
                expect(message).to_contain_text("자료 형식")
            else:
                status = rng.choice([404, 502, 503])
                request.fulfill(status=status)
                expect(message).to_contain_text(f"HTTP {status}")
                self.errors.remove(f"{status} {self.root}examples/lakeside.json")
            expect(self.q("#map")).to_be_hidden()
            expect(retry).to_be_enabled()
            with self.page.expect_request(url):
                retry.press(rng.choice(["Enter", "Space"]))
            expect(retry).to_be_disabled()
            expect(self.q("#minute")).to_be_hidden()
        self.page.wait_for_function("async n => await receivedCount() > n", arg=len(failures))
        pending[-1].fulfill(json=self.data)
        self.map_ready()
        expect(self.q("#minute")).to_be_focused()
        expect(self.q("#location")).to_contain_text("전망대")
        expect(self.q("#places [data-site=deck]")).to_have_count(1)
        expect(retry).to_be_hidden()
        self.assertEqual(len(pending), len(failures) + 1)
