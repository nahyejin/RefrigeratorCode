# -*- coding: utf-8 -*-
"""링크 공유(OG) 이미지 — frontend/public/og_image.png (1200x630, 노랑 바탕 + 마크 + 한 줄 카피).

    PYTHONIOENCODING=utf-8 python scripts/make_og_image.py

마크는 메인 앱 아이콘(frontend/assets/icon.png = 옅은 판: 흰 타일 + 노랑 재료, 2026-11-08 확정)을 앱 아이콘처럼
둥근 모서리(22.37%) 타일로 노랑 바탕 위에 얹는다 — 스토어 목록·홈 화면에서 보는 아이콘과 같은 그림이라 링크 미리보기에서 곧바로 이어진다.
(예전에는 노랑 바탕판을 바탕에 이음매 없이 붙여 마크만 크게 보이게 했다 — 스플래시와 같은 모습. 아이콘이 옅은 판으로 바뀌어 어긋나 보여 바꿨다.)
문구는 사실 확인된 것만: 앱에 보이는 레시피 48,874건(2026-12-30 운영 DB) → 「약 5만 개」, 매일 엄선 수집.
그림을 바꾸면 index.html·download.html 의 `og_image.png?v=` 값도 바꾼다(카톡 등이 옛 그림을 기억하지 않게).
글꼴은 시안과 같은 Noto Sans KR(없으면 맑은 고딕 굵게).
"""
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "frontend", "public", "og_image.png")
ICON = os.path.join(ROOT, "frontend", "assets", "icon.png")
BRAND = (255, 214, 0)
INK = (26, 26, 30)
INK_SUB = (74, 62, 0)       # 노랑 위 보조 글자(대비 확보)
W, H = 1200, 630

FONTS = ["C:/Windows/Fonts/NotoSansKR-VF.ttf", "C:/Windows/Fonts/malgunbd.ttf",
         "/usr/share/fonts/truetype/noto/NotoSansCJK-Black.ttc", "/System/Library/Fonts/AppleSDGothicNeo.ttc"]


def font(size, weight=900):
    for p in FONTS:
        if os.path.exists(p):
            f = ImageFont.truetype(p, size)
            try:
                f.set_variation_by_axes([weight])
            except Exception:  # noqa: BLE001
                pass
            return f
    raise SystemExit("한글 글꼴을 찾지 못했다")


def main():
    im = Image.new("RGB", (W, H), BRAND)
    d = ImageDraw.Draw(im)
    S = 440
    icon = Image.open(ICON).convert("RGB").resize((S, S), Image.LANCZOS)
    m = Image.new("L", (S * 4, S * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, S * 4 - 1, S * 4 - 1], radius=int(S * 4 * 0.2237), fill=255)
    im.paste(icon, (80, (H - S) // 2), m.resize((S, S), Image.LANCZOS))
    x = 580
    f1 = font(56, 900)
    d.text((x, 150), "인기 레시피만 약 5만 개,", font=f1, fill=INK)
    d.text((x, 232), "뭘 골라도 맛집", font=f1, fill=INK)
    f2 = font(29, 600)
    d.text((x, 345), "네이버·유튜브 인기 레시피 약 5만 개를", font=f2, fill=INK_SUB)
    d.text((x, 389), "매일 엄선해서 모아요", font=f2, fill=INK_SUB)
    # 아래: 워드마크(굵은 한글 + 작은 영문) — 앱 헤더와 같은 구성
    d.text((x, 485), "쿡매치", font=font(52, 900), fill=INK)
    d.text((x + 175, 506), "CookMatch", font=font(26, 600), fill=INK_SUB)
    im.save(OUT, optimize=True)
    print("wrote", OUT, im.size)


if __name__ == "__main__":
    main()
