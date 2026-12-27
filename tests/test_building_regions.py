from playwright.sync_api import expect

from tests.test_map import BrowserCase


class BuildingTests(BrowserCase):
    def test_building_regions(self):
        requests = []
        self.page.on("request", lambda req: requests.append(req.url.split("/")[-1])
                     if "/examples/building-" in req.url else None)
        self.settings()
        self.q("#library summary").click()
        self.q("#planName").fill("구역 삭제 검증")
        self.q("#saveNew").click()
        expect(self.q("#savedPlans")).to_contain_text("구역 삭제 검증")
        self.q("#buildingData summary").click()
        region = self.q("#buildingRegion")
        status = self.q("#buildingStatus")
        load = self.q("#getBuilding")
        self.assertEqual(requests, [])
        load.click()
        expect(status).to_contain_text("정밀 형상")
        self.assertEqual(requests, ["building-A.json"])
        for width, scale in [(1280, 100), (360, 100), (360, 150)]:
            self.page.set_viewport_size({"width": width, "height": 960})
            self.page.evaluate("n => document.documentElement.style.fontSize = n + '%'", scale)
            self.assertTrue(self.q("#buildingData").evaluate(
                "el => [el,...el.querySelectorAll('select,button,p')].every(e => e.scrollWidth <= e.clientWidth + 1)"))
        region.select_option("B")
        load.click()
        expect(status).to_contain_text("높이 미확인")
        region.select_option("C")
        expect(status).to_have_text("미지원")
        expect(load).to_be_disabled()
        region.select_option("A")
        self.q("#removeBuilding").click()
        expect(status).to_contain_text("삭제 완료")
        self.page.reload()
        self.q("#buildingData").evaluate("el => el.open = true")
        region.select_option("A")
        expect(self.q("#removeBuilding")).to_be_disabled()
        region.select_option("B")
        expect(status).to_contain_text("높이 미확인")
        expect(self.q("#savedPlans")).to_contain_text("구역 삭제 검증")
        self.assertEqual(requests, ["building-A.json", "building-B.json"])

    def test_building_real_excerpt(self):
        self.settings()
        self.q("#buildingData summary").click()
        self.q("#buildingRegion").select_option("amsterdam")
        self.q("#getBuilding").click()
        expect(self.q("#buildingStatus")).to_contain_text("16개 · NAP 4.334–17.521 m")
        expect(self.q("#buildingPreview polygon")).to_have_count(16)
        self.q("#buildingRegion").select_option("tokyo")
        expect(self.q("#buildingPreview")).to_be_hidden()
        expect(self.q("#getBuilding")).to_be_disabled()

    def test_building_data_validation(self):
        self.settings()
        self.q("#buildingData summary").click()
        self.page.route("**/building-A.json", lambda route: route.fulfill(
            json={"region": "A", "version": 1, "type": "roof", "rings": [[[1, 2]] * 4]}))
        self.q("#getBuilding").click()
        expect(self.q("#buildingStatus")).to_contain_text("확인 실패")
        expect(self.q("#removeBuilding")).to_be_disabled()
        self.page.evaluate("localStorage.setItem('buildingRegion:B', 'x'.repeat(65536))")
        self.page.unroute("**/building-A.json")
        self.q("#getBuilding").click()
        expect(self.q("#buildingStatus")).to_contain_text("한도 초과")
        expect(self.q("#removeBuilding")).to_be_disabled()
