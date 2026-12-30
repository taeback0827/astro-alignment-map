"""촬영 계획의 입력 복구, 탭 사이 저장, 파일 왕복을 검사한다."""
import json
import math
from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase


class PlanProperties(BrowserCase):
    def test_point_id_exhaustion_preserves_saved_plan(self) -> None:
        self.settings()
        limit = 2**53 - 1
        options = "JSON.parse(localStorage.shootingPlan).options"
        self.page.evaluate("""nextId => {
            const plan = JSON.parse(localStorage.shootingPlan);
            plan.options.nextId = nextId;
            plan.options.points[0].name = "원본";
            localStorage.shootingPlan = JSON.stringify(plan);
        }""", limit - 1)
        self.page.reload()
        add = self.q("#addPoint")
        expect(self.q("#pointName")).to_have_value("원본")
        add.click()
        last = self.page.evaluate(options)
        self.assertEqual(last["editing"], limit - 1)
        self.assertEqual(last["nextId"], limit)
        self.q("#undoPoint").click()
        expect(add).to_be_enabled()
        add.click()
        self.assertEqual(self.page.evaluate(options), last)
        add.evaluate("button => button.click()")
        self.assertEqual(self.page.evaluate(options), last)
        expect(add).to_be_disabled()
        expect(self.q("#selection")).to_contain_text("전경 ID")
        self.q("#pointName").fill("마지막")
        self.page.reload()
        expect(self.q("#pointName")).to_have_value("마지막")
        restored = self.page.evaluate(options)
        self.assertEqual([p["id"] for p in restored["points"]], [1, limit - 1])
        self.assertEqual(restored["points"][0]["name"], "원본")
        expect(add).to_be_disabled()

    def test_malformed_plan_recovers(self) -> None:
        self.settings()
        rng = Random(10)
        lens = self.q("[name=focalLengthMm]")
        for focal in rng.sample(range(40, 160), 3):
            raw = json.dumps({"focalLengthMm": focal, "target": "moon"})
            broken = raw[:rng.randrange(1, len(raw))]
            self.page.evaluate("s => localStorage.setItem('shootingPlan', s)", broken)
            self.page.reload()
            expect(self.q("#angles")).to_contain_text("10.29°")
            expect(lens).to_have_value("200")
            lens.fill(str(focal))
            self.assertEqual(self.page.evaluate("JSON.parse(localStorage.shootingPlan).focalLengthMm"), focal)

    def test_denied_write_keeps_preview(self) -> None:
        self.settings()
        saved = self.page.evaluate("localStorage.shootingPlan")
        self.page.evaluate("""() => {
            const write = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key, value) {
                if (key === 'shootingPlan') throw new DOMException('quota', 'QuotaExceededError');
                return write.call(this, key, value);
            };
        }""")
        for focal in Random(101).sample(range(18, 150), 3):
            self.q("[name=focalLengthMm]").fill(str(focal))
            width = 2 * math.degrees(math.atan(18 / focal))
            expect(self.q("#angles")).to_contain_text(f"{width:.2f}°")
            expect(self.q("#result")).to_contain_text("저장하지 못했습니다")
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)

    def test_invalid_lens_preserves_plan(self) -> None:
        self.settings()
        rng = Random(96)
        lens = self.q("[name=focalLengthMm]")
        for focal in rng.sample(range(60, 180), 2):
            lens.fill(str(focal))
            saved = self.page.evaluate("localStorage.shootingPlan")
            self.assertEqual(json.loads(saved)["focalLengthMm"], focal)
            for bad in rng.sample(["", "0", str(-rng.randint(1, 20))], 3):
                lens.fill(bad)
                expect(self.q("#frame")).to_be_hidden()
                self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)
            self.page.reload()
            expect(lens).to_have_value(str(focal))
            expect(self.q("#frame")).to_be_visible()

    def test_first_invalid_camera_focus(self) -> None:
        self.settings()
        rng = Random(961)
        fields = ["sensorWidthMm", "sensorHeightMm", "focalLengthMm"]
        for first in rng.sample(range(3), 3):
            for name in reversed(fields[first:]):
                self.q(f"[name={name}]").fill(rng.choice(["", "0", "-1"]))
            self.q("#calculate").press("Enter")
            expect(self.q(f"[name={fields[first]}]")).to_be_focused()
            expect(self.q("#forecast")).to_be_hidden()
            self.page.reload()

    def test_stale_lens_keeps_foreground(self) -> None:
        self.settings()
        rng = Random(98)
        other = self.context.new_page()
        other.goto(self.page.url)
        expect(other.locator("#angles")).to_contain_text("10.29°")
        height = self.q("[name=elevationM]")
        lens = other.locator("[name=focalLengthMm]")
        first, second, latest = rng.sample(range(3200, 3700), 3)
        discard, keep = rng.sample(range(220, 400), 2)
        for elevation, focal in ((first, discard), (second, keep)):
            height.fill(str(elevation))
            other.wait_for_function(f"JSON.parse(localStorage.shootingPlan).elevationM === {elevation}")
            lens.fill(str(focal))
            saved = other.evaluate("JSON.parse(localStorage.shootingPlan)")
            self.assertEqual((saved["elevationM"], saved["focalLengthMm"]), (elevation, 200))
            if elevation == first:
                with other.expect_navigation():
                    other.locator("#loadLatest").click()
                expect(lens).to_have_value("200")
                expect(other.locator("[name=elevationM]")).to_have_value(str(first))

        height.fill(str(latest))
        other.wait_for_function(f"JSON.parse(localStorage.shootingPlan).elevationM === {latest}")
        apply = other.locator("#applyChanges")
        apply.click()
        expect(other.locator("#conflict")).to_contain_text(str(latest))
        self.assertEqual(other.evaluate("JSON.parse(localStorage.shootingPlan).focalLengthMm"), 200)
        with other.expect_navigation():
            apply.click()
        expect(lens).to_have_value(str(keep))
        expect(other.locator("[name=elevationM]")).to_have_value(str(latest))

    def test_pageshow_refreshes_lens(self) -> None:
        self.settings()
        other = self.context.new_page()
        other.goto(self.page.url)
        expect(other.locator("#angles")).to_contain_text("10.29°")
        options = self.page.evaluate("JSON.parse(localStorage.shootingPlan).options")
        lens = self.q("[name=focalLengthMm]")
        previous = "200"
        for focal in Random(981).sample(range(75, 170), 2):
            other.locator("[name=focalLengthMm]").fill(str(focal))
            self.page.wait_for_function(f"JSON.parse(localStorage.shootingPlan).focalLengthMm === {focal}")
            self.assertEqual(self.page.evaluate("JSON.parse(localStorage.shootingPlan).options"), options)
            expect(lens).to_have_value(previous)
            self.page.evaluate("() => dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))")
            expect(lens).to_have_value(str(focal))
            previous = str(focal)

    def export_bytes(self) -> bytes:
        if not self.q("#planFiles[open]").count():
            self.q("#planFiles summary").click()
        with self.page.expect_download() as download:
            self.q("#exportPlan").click()
        return download.value.path().read_bytes()

    def upload(self, payload: bytes) -> None:
        self.q("#planFile").set_input_files({
            "name": "plan.json", "mimeType": "application/json", "buffer": payload,
        })

    def test_frame_file_round_trip(self) -> None:
        self.settings()
        data = json.loads(self.export_bytes())
        rng = Random(163)
        x, y = rng.randint(1, 49), rng.randint(51, 99)
        for axes in ({"frameX": x, "frameY": y}, {"frameY": y}, {"frameX": x}):
            plan = data["plan"]
            plan.pop("frameX", None)
            plan.pop("frameY", None)
            plan.update(axes)
            self.upload(json.dumps(data).encode())
            with self.page.expect_navigation():
                self.q("#applyPlan").click()
            restored = json.loads(self.export_bytes())["plan"]
            for key in ("frameX", "frameY"):
                self.assertEqual(restored.get(key), axes.get(key, 50))

    def test_vertical_lock_round_trip_and_invalid_offset(self) -> None:
        self.settings()
        self.q("#lensMm").fill("137")
        self.q("#vertical").click()
        original = json.loads(self.export_bytes())
        self.assertIs(original["plan"]["verticalLock"], True)
        self.q("#toRight").click()
        self.upload(json.dumps(original).encode())
        with self.page.expect_navigation():
            self.q("#applyPlan").click()
        expect(self.q("#vertical")).to_have_attribute("aria-pressed", "true")
        expect(self.q("#lensMm")).to_have_value("137")
        saved = self.page.evaluate("localStorage.shootingPlan")
        original["plan"]["offsetXDeg"] = 1
        self.upload(json.dumps(original).encode())
        expect(self.q("#fileStatus")).to_contain_text("일직선")
        expect(self.q("#filePreview")).to_be_hidden()
        self.assertEqual(saved, self.page.evaluate("localStorage.shootingPlan"))

    def test_axis_file_round_trip(self) -> None:
        self.settings()
        data = json.loads(self.export_bytes())
        rng = Random(94)
        common = data["plan"]["toleranceDeg"]
        for x, y in ((0, 90), (None, rng.randint(1, 40)), (rng.randint(41, 89), None)):
            for key, value in (("toleranceXDeg", x), ("toleranceYDeg", y)):
                data["plan"].pop(key, None)
                if value is not None:
                    data["plan"][key] = value
            self.upload(json.dumps(data).encode())
            with self.page.expect_navigation():
                self.q("#applyPlan").click()
            restored = json.loads(self.export_bytes())["plan"]
            self.assertEqual(restored.get("toleranceXDeg"), common if x is None else x)
            self.assertEqual(restored.get("toleranceYDeg"), common if y is None else y)

    def test_invalid_axis_file_rejected(self) -> None:
        self.settings()
        data = json.loads(self.export_bytes())
        saved = self.page.evaluate("localStorage.shootingPlan")
        rng = Random(941)
        for key in ("toleranceXDeg", "toleranceYDeg"):
            for value in (-rng.randint(1, 5), 90 + rng.randint(1, 5)):
                data["plan"][key] = value
                self.upload(json.dumps(data).encode())
                expect(self.q("#fileStatus")).to_contain_text("범위")
                expect(self.q("#filePreview")).to_be_hidden()
                self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), saved)
            del data["plan"][key]
