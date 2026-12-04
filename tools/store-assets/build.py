import pathlib, asyncio
from playwright.async_api import async_playwright
# Run from the repo root: python3 tools/store-assets/build.py  (needs: pip install playwright && playwright install chromium)
HERE = pathlib.Path(__file__).resolve().parent
R = HERE.parent.parent/'store'
OUT = R/'promo'; OUT.mkdir(exist_ok=True)
ICON = (R/'icon-source/icon.svg').read_text()
BASE = """<meta charset="utf-8"><style>
*{margin:0;box-sizing:border-box}
body{font-family:Inter,sans-serif;color:#f3f1ec;-webkit-font-smoothing:antialiased;overflow:hidden;
 background:radial-gradient(1200px 700px at 85% 0%,#24483a 0%,rgba(36,72,58,0) 60%),radial-gradient(900px 600px at 0% 100%,#3a2f1a 0%,rgba(58,47,26,0) 55%),#1b1a18}
.icon svg{width:100%;height:100%;display:block}
.green{color:#4fd69a}.gold{color:#ffc94d}
.shot{border-radius:14px;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.08);display:block}
.chip{display:inline-flex;align-items:center;gap:8px;padding:8px 16px;border-radius:999px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);font-weight:600}
.chip i{width:8px;height:8px;border-radius:50%;background:#4fd69a;display:inline-block}
</style>"""
def shot(name): return (R/name).as_uri()

def screenshot_page(img, title, sub):
    return f"""<html><head>{BASE}</head><body style="width:1280px;height:800px">
<div style="height:178px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:0 60px">
 <div style="font-size:50px;font-weight:800;letter-spacing:-1.2px;line-height:1.1">{title}</div>
 <div style="font-size:23px;color:#c9c5bc;margin-top:12px;font-weight:500">{sub}</div>
</div>
<img class="shot" src="{shot(img)}" style="width:960px;height:600px;margin:0 auto"></body></html>"""

shots = [
 ("screenshot-1-report.png","Full game review. <span class=green>Free. Unlimited.</span>","chess.com and Lichess games: accuracy, game rating and every move classified."),
 ("screenshot-2-brilliant.png","Every move rated, from <span style='color:#26c2a3'>Brilliant</span> to <span style='color:#fa412d'>Blunder</span>","Plain-language explanations, engine lines and a clickable eval graph."),
 ("screenshot-3-best-move.png","See the move you <span class=green>should</span> have played","Show best move swaps in Stockfish's choice, then plays the best line out move by move."),
 ("screenshot-4-learn.png","Learn from your <span class=gold>own mistakes</span>","Replay your misses, mistakes and blunders and find the better move, with hints."),
 ("screenshot-5-load-game.png","<span class=green>Load any finished game</span>","Paste a chess.com or Lichess link, import a PGN, or search for a player's recent games."),
]

marquee = f"""<html><head>{BASE}</head><body style="width:1400px;height:560px;position:relative">
<div style="position:absolute;left:80px;top:0;bottom:0;width:640px;display:flex;flex-direction:column;justify-content:center">
 <div style="display:flex;align-items:center;gap:18px"><div class=icon style="width:72px;height:72px">{ICON}</div>
 <div style="font-size:32px;font-weight:700">Free Chess Review</div></div>
 <div style="font-size:66px;font-weight:800;letter-spacing:-2px;line-height:1.02;margin-top:28px">Unlimited game reviews.<br><span class=green>Free forever.</span></div>
 <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:30px;font-size:18px">
  <span class=chip><i></i>Stockfish 19</span><span class=chip><i></i>Runs locally</span><span class=chip><i></i>chess.com &amp; Lichess</span><span class=chip><i></i>No daily limit</span></div>
</div>
<img class="shot" src="{shot('screenshot-1-report.png')}" style="position:absolute;left:760px;top:60px;width:800px;height:500px;transform:rotate(-3deg);transform-origin:left top">
</body></html>"""

tile = f"""<html><head>{BASE}</head><body style="width:440px;height:280px;position:relative">
<div style="position:absolute;left:26px;top:26px;display:flex;align-items:center;gap:10px"><div class=icon style="width:42px;height:42px">{ICON}</div>
<div style="font-size:19px;font-weight:700">Free Chess Review</div></div>
<div style="position:absolute;left:26px;top:90px;font-size:31px;font-weight:800;letter-spacing:-1px;line-height:1.05">Unlimited<br>game reviews.<br><span class=green>Free.</span></div>
<div style="position:absolute;left:26px;bottom:22px;font-size:13px;color:#c9c5bc;font-weight:600">Stockfish 19 · chess.com &amp; Lichess</div>
<div style="position:absolute;left:285px;top:78px;width:300px;height:300px;overflow:hidden;border-radius:12px;transform:rotate(-4deg);box-shadow:0 20px 50px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.1)">
 <img src="{shot('screenshot-1-report.png')}" style="width:600px;margin-left:-125px;margin-top:-108px"></div>
</body></html>"""

pages = [(f"screenshot-{i+1}.png",screenshot_page(*s),1280,800) for i,s in enumerate(shots)]
pages += [("marquee-1400x560.png",marquee,1400,560),("small-tile-440x280.png",tile,440,280)]

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--allow-file-access-from-files'])
        for name,html,w,h in pages:
            f = OUT/(name+'.html'); f.write_text(html, encoding='utf-8')
            pg = await b.new_page(viewport={'width':w,'height':h})
            await pg.goto(f.as_uri()); await pg.wait_for_timeout(300)
            await pg.screenshot(path=str(OUT/name)); await pg.close()
        await b.close()
asyncio.run(main())
