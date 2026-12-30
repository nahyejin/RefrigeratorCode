# -*- coding: utf-8 -*-
"""스토어 이미지 v4(2026-12-30) — 밝은 바탕 + 큰 글자 + 지금 앱 화면. 노랑·검정 꽉 찬 바탕(v3)을 대신한다.

    python store/make_store_assets_v4.py                 # 네 규격 전부 → store/screenshots_v4/<규격>/
    python store/make_store_assets_v4.py play            # 한 규격만(빨리 볼 때)

그림은 store/v4/slides.html(문구·배치), 앱 화면 원본은 store/v4/src/. 크롬(셀레늄)으로 그려 찍는다.
"""
import base64
import functools
import http.server
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from selenium import webdriver
from selenium.webdriver.chrome.options import Options

STORE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(STORE, "screenshots_v4")
SIZES = {"play": (1080, 1920), "ios": (1290, 2796), "ios_1206x2622": (1206, 2622), "tablet_1440x2560": (1440, 2560)}
FEATURE = (1024, 500)  # 구글 플레이 그래픽 이미지
SLIDES = ["ask", "photo", "match", "plan", "coach", "fridge", "season", "more"]  # 번호 = 올리는 순서 = 앱을 쓰는 순서


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def render(size, port, tint=""):
    feat = size == "feature"
    w, h = FEATURE if feat else SIZES[size]
    base = w if feat else 430
    o = Options()
    for a in ("--headless=new", "--hide-scrollbars", "--force-color-profile=srgb"):
        o.add_argument(a)
    dr = webdriver.Chrome(options=o)
    try:
        dr.execute_cdp_cmd("Emulation.setDeviceMetricsOverride", dict(width=base, height=round(h * base / w), deviceScaleFactor=w / base, mobile=False))
        out = os.path.join(OUT, size + ("_tint" if tint else ""))
        os.makedirs(out, exist_ok=True)
        for i, s in enumerate(["feature"] if feat else SLIDES, 1):
            dr.get(f"http://127.0.0.1:{port}/slides.html?s={s}&t={tint}")
            for _ in range(80):
                if dr.title == "ready":
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError(f"{size}/{s} 준비 안 됨")
            png = base64.b64decode(dr.execute_cdp_cmd("Page.captureScreenshot", dict(format="png"))["data"])
            from io import BytesIO
            from PIL import Image
            im = Image.open(BytesIO(png)).convert("RGB")
            if im.size != (w, h):
                im = im.resize((w, h), Image.LANCZOS) if abs(im.height - h) <= 4 else im.crop((0, 0, w, h))
            im.save(os.path.join(out, f"{i:02d}_{s}.png"), optimize=True)
    finally:
        dr.quit()
    return size


if __name__ == "__main__":
    tint = "b" if "tint" in sys.argv else ""  # 옅은 색 바탕 시안
    todo = [a for a in sys.argv[1:] if a in SIZES or a == "feature"] or [*SIZES, "feature"]
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=os.path.join(STORE, "v4")))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    with ThreadPoolExecutor(4) as ex:
        for done in ex.map(lambda s: render(s, srv.server_port, tint), todo):
            print("완료", done, SIZES.get(done, FEATURE))
