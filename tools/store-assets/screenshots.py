"""Regenerates the raw store screenshots (store/screenshot-*.png, 1280x800) from the real review page.

Run from the repo root:  python tools/store-assets/screenshots.py
then:                    python tools/store-assets/build.py   (frames them into store/promo/)

It serves src/ on a local port and opens analysis/analysis.html#sample (Morphy's Opera Game) in
headless Chromium, with the rating prompt switched off (?noprompt). Needs: pip install playwright
&& python -m playwright install chromium.
"""
import asyncio, functools, http.server, pathlib, threading
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC, OUT = ROOT / "src", ROOT / "store"
PORT = 8766


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(SRC))
    handler.log_message = lambda *a, **k: None
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


async def main():
    httpd = serve()
    async with async_playwright() as p:
        b = await p.chromium.launch()
        page = await b.new_page(viewport={"width": 1280, "height": 800})
        await page.goto(f"http://127.0.0.1:{PORT}/analysis/analysis.html?noprompt#sample")
        # Wait for the full-depth review to finish (the progress bar hides).
        await page.wait_for_function(r"document.querySelector('#progress') && document.querySelector('#progress').hidden && /\d/.test((document.querySelector('#accuracy') || {}).textContent || '')", timeout=180000)
        await page.wait_for_timeout(800)
        await page.mouse.move(0, 0)

        # 1. The report
        await page.screenshot(path=str(OUT / "screenshot-1-report.png"))

        # 2. The brilliant queen sacrifice, with the coach's explanation
        await page.click("#startReview")
        await page.keyboard.press("End")
        await page.keyboard.press("ArrowLeft")
        await page.keyboard.press("ArrowLeft")
        await page.wait_for_timeout(700)
        await page.mouse.move(0, 0)
        await page.screenshot(path=str(OUT / "screenshot-2-brilliant.png"))

        # 3. Show best move on 9...b5
        await page.keyboard.press("Home")
        for _ in range(18):
            await page.keyboard.press("ArrowRight")
        await page.wait_for_timeout(500)
        await page.click("#arrowBtn")
        await page.wait_for_timeout(1500)
        await page.mouse.move(0, 0)
        await page.screenshot(path=str(OUT / "screenshot-3-best-move.png"))
        await page.click("#arrowBtn")

        # 4. Learn from mistakes (Black's, so flip Black to the bottom first)
        await page.keyboard.press("f")
        await page.click("#tabs button[data-tab=report], .tabs button[data-tab=report]")
        await page.wait_for_timeout(400)
        await page.click("#learnBtn")
        await page.wait_for_timeout(1200)
        await page.mouse.move(0, 0)
        await page.screenshot(path=str(OUT / "screenshot-4-learn.png"))

        # 5. Import a game by link, PGN, or player search.
        await page.click("#loadBtn")
        await page.locator("#pasteBox").wait_for(state="visible")
        await page.locator("#loadByLink").blur()
        await page.mouse.move(0, 0)
        await page.screenshot(path=str(OUT / "screenshot-5-load-game.png"))
        await b.close()
    httpd.shutdown()


asyncio.run(main())
