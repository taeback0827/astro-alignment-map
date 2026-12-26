from playwright.sync_api import expect

from tests.test_map import BrowserCase, FLAT_DEM


class MapLifetime(BrowserCase):
    def test_playback_waits_for_reloaded_grid(self):
        pattern = "**/xyz/dem/11/**"
        headers = {"Access-Control-Allow-Origin": "*"}
        self.page.route(pattern, lambda route: route.fulfill(body=FLAT_DEM, headers=headers))
        self.settings()
        self.open_map("fuji.html")
        self.q("#minute").fill("41")
        expect(self.q("#play")).to_be_enabled()
        pending = []

        def hold(route):
            pending.append(route)

        self.page.route(pattern, hold)
        try:
            with self.page.expect_request(pattern):
                self.page.reload()
            self.assertEqual(self.q("#grid button").count(), 0)
            self.assertEqual(self.page.evaluate("""() =>
                ["minute", "play"].map(id => document.getElementById(id).disabled)"""), [True, True])
        finally:
            self.page.unroute(pattern, hold)
            for route in pending:
                route.fulfill(body=FLAT_DEM, headers=headers)
        self.map_ready()
        expect(self.q("#grid button")).to_have_count(77)
        expect(self.q("#play")).to_be_enabled()
