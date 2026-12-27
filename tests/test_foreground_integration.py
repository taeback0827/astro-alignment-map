import math

from tests.test_map import BrowserCase, dem_tile, expect


def summit_tiles():
    # ② 앞 둔덕과 ③ 앞 결측만 있는 합성 지형
    tiles = {}
    for lat, value in ((35.36227, "4000"), (35.34913, "e")):
        x = int((138.79138 + 180) / 360 * 2048 * 256)
        y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2048 * 256)
        for i in range(x - 2, x + 3):
            for j in range(y - 2, y + 3):
                key = f"{i // 256}/{j // 256}.txt"
                if key not in tiles:
                    tiles[key] = ["858.99"] * 65536
                tiles[key][j % 256 * 256 + i % 256] = value
    return {key: dem_tile(cells) for key, cells in tiles.items()}


class SummitIntegrationTests(BrowserCase):
    def test_four_references_at_two_sites(self):
        tiles = summit_tiles()
        flat = dem_tile(["858.99"] * 65536)
        self.page.route("https://cyberjapandata.gsi.go.jp/xyz/dem/11/**", lambda route: route.fulfill(
            body=tiles.get(route.request.url.split("/11/")[-1], flat),
            content_type="text/plain", headers={"Access-Control-Allow-Origin": "*"}))
        self.settings()
        self.q("#searchMode").select_option("each")
        for number, (lat, height) in enumerate(((35.36, 3776), (35.375, 3776),
                                                (35.348759, 3776), (35.3609, 3603)), 1):
            if number > 1:
                self.q("#addPoint").click()
            self.q("#pointName").fill(f"사면 {number}")
            self.q('[name="latitude"]').fill(str(lat))
            self.q('[name="elevationM"]').fill(str(height))
            self.q("#pointList input").last.check()
        saved = self.page.evaluate("JSON.parse(localStorage.shootingPlan).options")

        def check_context(number, minute):
            clock = f"00:{minute}"
            label = f"{'①②③④'[number - 1]} 사면 {number} · {clock}"
            expect(self.q("#activePoint")).to_be_visible()
            expect(self.q("#activePoint")).to_have_text(label)
            expect(self.q("#minute")).to_have_attribute("aria-valuetext", label)
            expect(self.q("output[for=minute]")).to_have_text(clock)
            for selector in ("#inspection summary", "#fixedCaption"):
                expect(self.q(selector)).to_be_visible()
                expect(self.q(selector)).to_contain_text(label)

        for point, state in enumerate(("일치", "전경 가림", "자료 부족", "불일치"), 1):
            self.open_map(f"fuji.html?point={point}")
            self.q("#minute").fill("41")
            self.q("#grid button").nth(17).click()
            check_context(point, 41)
            expect(self.q("#location")).to_contain_text(f"35.349497°, 138.852756° · {state}")
            if point == 1:
                expect(self.q("#windows")).to_contain_text("최적 00:41")
            elif point == 2:
                expect(self.q("#sight")).to_contain_text("전경 첫 가림")
            elif point == 3:
                expect(self.q("#sight")).to_contain_text("전경 미확인")
                self.q("#grid button").nth(72).click()
                check_context(3, 41)
                expect(self.q("#location")).to_contain_text("35.338255°, 138.852756° · 일치")
                expect(self.q("#sight")).to_contain_text("전경 가림 없음")
            else:
                expect(self.q("#windows")).to_contain_text("최적 00:45")
                self.q("#minute").fill("45")
                check_context(4, 45)
                expect(self.q("#location")).to_contain_text("35.349497°, 138.852756° · 일치")
            self.assertEqual(self.page.evaluate("JSON.parse(localStorage.shootingPlan).options"), saved)
