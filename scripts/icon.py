"""Render the local Drost mark into a Mac icon. No remote assets."""
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

base = Path(__file__).resolve().parents[1]
iconset = base / 'release' / 'Studio.iconset'
iconset.mkdir(parents=True, exist_ok=True)
svg = (base / 'public' / 'hex.svg').read_text()
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    page = browser.new_page(viewport={'width': 1024, 'height': 1024}, offline=True)
    page.set_content('''<style>
        body {margin:0;display:grid;place-items:center;min-height:100vh}
        main {width:824px; height:824px; border-radius:190px;
            background:linear-gradient(155deg,#19292f,#0b1118 65%,#0c1418);
            box-shadow:inset 0 2px 4px #ffffff52,0 15px 26px #0006;
            display:grid;place-items:center}
        svg {width:600px;height:600px}
        </style><main>''' + svg + '</main>')
    png = base / 'release' / 'Studio.png'
    page.screenshot(path=str(png), omit_background=True)
    browser.close()
for dim in (16, 32, 128, 256, 512):
    for scale in (1, 2):
        name = f'icon_{dim}x{dim}' + ('@2x' if scale == 2 else '') + '.png'
        subprocess.run(['sips', '-Z', str(dim * scale), png, '--out', iconset / name],
                       stdout=subprocess.DEVNULL, check=True)
subprocess.run(['iconutil','-c','icns',iconset,'-o',base/'desktop'/'Studio.icns'], check=True)
