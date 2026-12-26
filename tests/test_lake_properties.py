"""가상 호숫가 자료와 출발 조건을 바꿔 독립된 시각과 지점의 판정을 비교한다."""
from copy import deepcopy
from random import Random

from playwright.sync_api import expect

from tests.test_map import BrowserCase


class LakeProperties(BrowserCase):
    def setUp(self) -> None:
        super().setUp()
        self.original = deepcopy(self.data)
        self.page.route("**/examples/lakeside.json", lambda route: route.fulfill(json=self.data))

    def test_missing_deck(self) -> None:
        others = [p for p in self.original["places"] if p["id"] != "deck"]
        for n in Random(10).sample(range(len(others) + 1), len(others) + 1):
            self.data["places"] = others[:n]
            self.lake()
            self.minute(15)
            expect(self.q("#clear")).to_be_disabled()
            expect(self.q("#status")).to_have_text("후보 범위")

    def test_unclosed_ring(self) -> None:
        for index in Random(11).sample(range(1, 10), 4):
            self.data = deepcopy(self.original)
            self.data["frames"][index]["ring"].pop()
            self.lake()
            self.minute(index + 10)
            expect(self.q("#status")).to_have_text("자료 오류")
            expect(self.q("#area")).to_have_attribute("points", "")
            self.minute(index + 9)
            self.assertTrue(self.q("#area").get_attribute("points"))

    def test_access_evidence(self) -> None:
        deck = next(p for p in self.data["places"] if p["id"] == "deck")
        rng = Random(38)
        for length in range(1, 6):
            deck["evidence"] = "".join(rng.choices(" \t\n", k=length))
            self.lake()
            self.minute(15)
            expect(self.q('#candidates button[value="deck"]')).to_contain_text("접근 미확인")

    def test_uncertain_end(self) -> None:
        for index in Random(39).sample([5, 6, 7, 8], 4):
            self.data = deepcopy(self.original)
            self.data["frames"].pop(index)
            self.lake()
            expect(self.q("#windows button").first).to_contain_text(f"마지막 확인 20:{index + 9}")

    def test_departure_text(self) -> None:
        self.lake()
        self.minute(15)
        departure = self.q("#departure")
        departure.evaluate("el => Object.defineProperty(el, 'valueAsNumber', {value: NaN})")
        rng = Random(56)
        deck = self.q('#candidates button[value="deck"]')
        for margin in rng.sample(range(-5, 6), 8):
            setup, travel = rng.randint(5, 12), rng.randint(8, 20)
            hour, minute = divmod(20 * 60 + 15 - setup - travel - margin, 60)
            departure.fill(f"{hour:02}:{minute:02}")
            self.q("#setup").fill(str(setup))
            self.q("#travel-deck").fill(str(travel))
            label = "여유" if margin >= 0 else "부족"
            expect(deck).to_contain_text(f"목표 20:15까지 {abs(margin)}분 {label}")

    def test_unpinned_bad_frame(self) -> None:
        for index in Random(168).sample(range(1, 10), 3):
            self.data = deepcopy(self.original)
            self.data["frames"][index]["ring"] = [None]
            self.lake()
            self.q("#clear").click()
            self.minute(index + 10)
            expect(self.q("#availability")).to_contain_text("자료 오류")

    def test_jump_focus(self) -> None:
        for index in Random(179).sample(range(1, 10), 3):
            self.data = deepcopy(self.original)
            self.data["frames"][index]["ring"] = []
            self.lake()
            self.q("#clear").click()
            self.minute(index + 10)
            self.q("#availability button").press("Space")
            expect(self.q("#minute")).to_have_value(str(index + 11))
            expect(self.q("#minute")).to_be_focused()
