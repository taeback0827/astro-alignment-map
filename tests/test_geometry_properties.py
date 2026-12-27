"""경계 편집과 재진입 전후에 저장된 전경과 실제 판정을 비교한다."""
from copy import deepcopy
from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase, dem_tile


class GeometryProperties(BrowserCase):
    def _roof(self) -> tuple[float, float]:
        self.settings()
        self.q("[name=foreground]").select_option("building")
        self.q("#corners button").first.click()
        self.q("#delftTime").click()
        plan = self.page.evaluate("JSON.parse(localStorage.shootingPlan)")
        return plan["latitude"], plan["longitude"]

    def _open_shape(self, shape: dict[str, object]) -> None:
        self.page.evaluate("""shape => {
            const plan = JSON.parse(localStorage.shootingPlan);
            plan.shape = shape;
            const active = plan.options?.points?.find(p => p.active);
            if (active) active.shape = shape;
            localStorage.shootingPlan = JSON.stringify(plan);
        }""", shape)
        self.open_map("fuji.html")
        expect(self.q("#geometry")).to_have_value(str(shape["type"]))

    def test_invalid_closure_keeps_line(self) -> None:
        self._roof()
        rng = Random(65)
        # 교차, 점 부족, 닫는 변 중복, 영면적. 열린 선에서는 모두 유효하다.
        for order in ("ACBD", "AB", "ABCA", "AEB"):
            step = rng.randint(10, 25) / 100000
            y, x = 51.998, 4.367
            points = {"A": [y, x, 11], "B": [y, x + step, 12],
                      "C": [y + step, x + step, 13], "D": [y + step, x, 14],
                      "E": [y, x + step / 2, 15]}
            index = rng.randrange(len(order))
            self._open_shape({"type": "line", "source": "manual", "rule": "fixed",
                              "index": index, "tie": "left", "percent": 50, "errorM": 0,
                              "vertices": [points[key] for key in order]})
            before = self.page.evaluate("localStorage.shootingPlan")
            self.q("#geometry").select_option("area")
            expect(self.q("#geometry")).to_have_value("area")
            self.assertEqual(self.page.evaluate("localStorage.shootingPlan"), before, order)
            self.q("#undo").click()
            self.map_ready()
            expect(self.q("#geometry")).to_have_value("line")
            expect(self.q("#anchor")).to_have_value(str(index))

    def test_local_roof_height(self) -> None:
        self._roof()
        self.open_map("fuji.html")
        self.q("#sample").click()
        self.map_ready()
        saved = "JSON.parse(localStorage.shootingPlan).shape"
        original = self.page.evaluate(saved)["vertices"]
        rng = Random(66)
        for index in rng.sample(range(len(original)), 2):
            expected = deepcopy(original)
            expected[index][2] = rng.randint(1400, 1650) / 100
            self.q("#vertex").select_option(str(index))
            value = f"{expected[index][2]:g}"
            self.q("#z").fill(value)
            self.q("#z").press("Tab")
            self.map_ready()
            edited = self.page.evaluate(saved)
            self.assertEqual(edited["vertices"], expected)
            self.assertEqual(edited["source"], "3dbag")
            self.assertEqual([(v["source"], v["originalM"]) for v in edited["vertexData"]],
                             [("3dbag", p[2]) for p in original])
            self.page.reload(wait_until="commit")
            self.map_ready()
            self.q("#vertex").select_option(str(index))
            expect(self.q("#z")).to_have_value(value)
            self.q("#removeHeight").click()
            self.map_ready()
            self.assertEqual(self.page.evaluate(saved)["vertices"], original)

    def test_legacy_exclusion(self) -> None:
        lat, lon = self._roof()
        rng = Random(780)
        for edge, percent in enumerate(rng.sample(range(15, 86, 5), 2)):
            self._open_shape({"type": "line", "rule": "position", "percent": percent,
                              **({"source": "manual"} if edge else {}),
                              "vertices": [[lat, lon, 10], [lat + .0001, lon + .0001, 12],
                                           [lat, lon + .0002, 11]]})
            self.q("#edge").select_option(str(edge))
            self.q("#toggleEdge").click()
            self.map_ready()
            self.settings()
            expect(self.q("#shapeStatus")).to_contain_text("제외한 변 1개")
            expect(self.q("#shapeStatus")).to_contain_text(f"{percent}%")
            shape = self.page.evaluate("JSON.parse(localStorage.shootingPlan).shape")
            self.assertEqual(shape["excludedEdges"], [edge])
            self.assertEqual(shape["percent"], percent)

    def _courtyard(self, *, redraw: bool) -> None:
        lat, lon = self._roof()
        dy, dx = .00018, .00029
        corners = [(-dy, -dx), (-dy, dx), (dy, dx), (dy, -dx)]
        self._open_shape({"type": "area", "source": "manual", "rule": "fixed", "index": 0,
                          "tie": "left", "percent": 50, "errorM": 0,
                          "vertices": [[lat + y, lon + x, 12] for y, x in corners]})
        area = self.q("#shapeMap")
        box = area.bounding_box()
        self.assertIsNotNone(box)

        def place(x: int, y: int) -> None:
            area.click(position={"x": box["width"] / 2 + x, "y": box["height"] / 2 + y})
            self.map_ready()

        saved = "JSON.parse(localStorage.shootingPlan).shape"
        rng = Random(782 if redraw else 781)
        y = rng.randint(24, 30)
        self.q("#pickPin").click()
        place(0, y)
        pin = self.page.evaluate(saved)["pin"]
        for first_edge in (True, False):
            width = rng.randint(24, 33)
            right, top = (width, y), (width, -rng.randint(23, 31))
            self.q("#addHole").click()
            place(-width, y)
            place(*(right if first_edge else top))
            last = top if first_edge else right
            place(*last)
            closed = self.page.evaluate(saved)
            self.assertEqual(len(closed["vertices"]), 7)
            self.assertNotIn("pin", closed)
            self.assertTrue(closed["needsReselection"])
            if redraw:
                self.q("#undo").click()
                self.map_ready()
                place(last[0] + 6, last[1])
                revised = self.page.evaluate(saved)
                self.assertEqual(len(revised["vertices"]), 7)
                self.assertNotEqual(revised["vertices"][-1], closed["vertices"][-1])
                self.assertNotIn("pin", revised)
                self.assertTrue(revised["needsReselection"])
            for _ in range(3):
                self.q("#undo").click()
                self.map_ready()
            self.assertEqual(self.page.evaluate(saved)["pin"], pin)

    def test_courtyard_edge_invalidates_pin(self) -> None:
        self._courtyard(redraw=False)

    def test_courtyard_redraw_keeps_reselection(self) -> None:
        self._courtyard(redraw=True)

    def test_point_after_dem(self) -> None:
        self.settings()
        cells = ["858.99"] * 65536
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**",
                        lambda route: route.fulfill(body=tile, content_type="text/plain",
                                                   headers={"Access-Control-Allow-Origin": "*"}))
        for height in Random(50).sample(range(3776, 3801), 2):
            cells[179 * 256 + 56] = str(height)
            tile = dem_tile(cells)
            self._open_shape({"type": "line", "source": "dem", "rule": "highest", "index": 0,
                              "tie": "left", "percent": 50, "errorM": 0,
                              "vertices": [[35.36, 138.73, height], [35.361, 138.73, 858.99]]})
            self.q("#geometry").select_option("point")
            self.map_ready()
            for reopen in (False, True):
                if reopen:
                    self.page.reload(wait_until="commit")
                    self.map_ready()
                expect(self.q("#geometry")).to_have_value("point")
                self.q("#minute").fill("41")
                self.q("#grid button").nth(17).click()
                expect(self.q("#location")).to_contain_text("자료 부족")
                expect(self.q("#windows button")).to_have_count(0)
                expect(self.q("#detail")).to_contain_text("전경과 같은 표고 셀")
