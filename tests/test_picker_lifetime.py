from playwright.sync_api import expect

from tests.test_map import BrowserCase


class PickerLifetime(BrowserCase):
    def test_reopen_before_close_event(self):
        self.page.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
        self.settings()
        self.q("#findPlace").click()
        self.page.evaluate("""() => new Promise(resolve => {
            const dialog = document.querySelector('#placeDialog');
            dialog.addEventListener('close', () => resolve(), {once: true});
            dialog.close();
            document.querySelector('#findPlace').click();
        })""")
        expect(self.q("#placeDialog")).to_be_visible()
        self.q("#placeQuery").fill("35, 138")
        self.q("#placeQuery").press("Enter")
        expect(self.q("#placePicked")).to_contain_text("35.000000, 138.000000")
        expect(self.q("#applyPlace")).to_be_enabled()
