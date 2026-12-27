"""오프라인 기상 예보와 기하 결과의 독립성."""
import json
from pathlib import Path

from playwright.sync_api import expect
from tests.test_map import BrowserCase

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "examples/weather.json"


class WeatherTests(BrowserCase):
    def upload(self, data):
        self.q("#weather input").set_input_files({
            "name": "test.json", "mimeType": "application/json", "buffer": json.dumps(data).encode()
        })

    def test_weather(self):
        self.page.clock.set_fixed_time("2026-12-22T00:00:00Z")
        self.settings()
        self.q("#calculate").click()
        self.q("#fixCandidate").click()
        panel = self.q("#weather")
        current = self.q(".weather-current")
        self.q("#weather summary").click()
        self.q("#weather input").set_input_files(SAMPLE)
        expect(current).to_contain_text("예보 범위 밖")
        expect(self.q(".weather-windows")).to_contain_text("최소 오차 01:12")
        self.q("#clock").fill(str(14 * 60 + 37))
        expect(current).to_contain_text("오래된 예보")
        expect(current).to_contain_text("14:37")
        expect(current).to_contain_text("24 % · 시정 18.5 km")
        expect(current).to_contain_text("76 % · 시정 누락")
        for width, scale in [(1280, 100), (360, 100), (360, 150)]:
            self.page.set_viewport_size({"width": width, "height": 960})
            self.page.evaluate("scale => document.documentElement.style.fontSize = scale+'%'", scale)
            self.assertTrue(panel.evaluate("e => e.scrollWidth <= e.clientWidth"))

        self.q("#clock").fill(str(15 * 60))
        expect(current).to_contain_text("예보 범위 밖")
        expect(current).not_to_contain_text("24 %")
        result = self.q("#candidate, #pinText, #ranges, #verdicts").all_text_contents()
        self.q("#weather summary").click()
        expect(current).to_be_hidden()
        self.assertEqual(result, self.q("#candidate, #pinText, #ranges, #verdicts").all_text_contents())

    def test_latest(self):
        self.page.clock.set_fixed_time("2026-12-22T00:00:00Z")
        self.settings()
        self.q("#calculate").click()
        self.q("#weather summary").click()
        data = json.loads(SAMPLE.read_text(encoding="utf8"))
        data["issued"] = "2026-12-19T12:00:00Z"
        data["sites"][0]["periods"][0]["from"] = "2026-12-19T16:00:00Z"
        self.page.evaluate("""() => {
          const original = File.prototype.text;
          File.prototype.text = function() {
            File.prototype.text = original;
            const text = original.call(this);
            return new Promise(resolve => window.release = async () => resolve(await text));
          };
        }""")
        self.upload(data)
        data["issued"] = "2026-12-19T13:00:00Z"
        data["sites"][0]["periods"][0]["cloudPct"] = 35
        self.upload(data)
        current = self.q(".weather-current")
        expect(current).to_contain_text("예상 촬영지")
        expect(current).to_contain_text("35 %")
        self.page.evaluate("release()")
        self.q("#fixCandidate").click()
        expect(current).to_contain_text("고정 촬영지")
        expect(current).to_contain_text("35 %")
        expect(self.q(".weather-windows")).to_contain_text("35 %")
        self.upload({})
        expect(self.q("#weather [role=status]")).to_contain_text("조회 오류")
        self.q("#weather button").click()
        expect(current).to_be_empty()
