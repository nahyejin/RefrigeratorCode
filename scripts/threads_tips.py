"""스레드 정보 글 재료 뽑기 — 쿡매치 레시피를 세어 팁을 만든다(읽기만 한다).

    python scripts/threads_tips.py dish 제육볶음   # 그 요리 레시피들의 양념 양 중앙값
    python scripts/threads_tips.py ing 봄동        # 그 재료로 많이 하는 요리
    python scripts/threads_tips.py cheap           # 지금 제철이면서 싼 재료(시세 날짜 포함)

남의 레시피 문장은 옮기지 않는다. 세어서 나온 숫자만 쓴다. 글에는 몇 개를 봤는지 적는다.
"""
import re
import sys
from collections import Counter
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "backend")]
import check_cook_steps_quality as base  # noqa: E402
import market_prices  # noqa: E402
from recipe_visibility import RECIPE_READY  # noqa: E402

SEASONING = {
    "간장": r"(?:진|양조)?간장", "국간장": "국간장", "고추장": "고추장", "고춧가루": "고춧가루|고추가루",
    "설탕": "(?:황|흰|백|흑)?설탕", "올리고당·물엿": "올리고당|물엿|조청", "다진마늘": "다진 ?마늘|간 ?마늘",
    "맛술": "맛술|미림|미향", "참기름": "참기름", "식초": "식초", "굴소스": "굴소스", "된장": "된장", "액젓": "[가-힣]*액젓|참치액",
}
AMOUNT = re.compile(r"(\d+\s*[과와]\s*\d+/\d+|\d+/\d+|\d+(?:\.\d+)?)\s*(큰술|스푼|숟가락|숟갈|숟|T\b|작은술|티스푼|t\b)")


def number(s):
    total = 0
    for part in re.split("[과와]", s.replace(" ", "")):
        a, _, b = part.partition("/")
        total += float(a) / float(b or 1)
    return total


def spoons(detail):
    out = {}
    for line in re.split(r"[\n,]", detail or ""):
        m = AMOUNT.search(line)
        if not m:
            continue
        name = line[:m.start()].strip(" :약")
        for key, pat in SEASONING.items():
            if re.fullmatch(pat, name):
                out[key] = number(m[1]) / (3 if m[2] in ("작은술", "티스푼", "t") else 1)
    return out


def main(cmd, word=""):
    base.load_env()
    con = base.db()
    cur = con.cursor()
    cur.execute("SET SESSION TRANSACTION READ ONLY")
    if cmd == "cheap":
        cur.execute("SELECT * FROM market_prices WHERE as_of=(SELECT MAX(as_of) FROM market_prices)")
        rows = cur.fetchall()
        print("시세 날짜", rows[0]["as_of"])
        for x in market_prices.summarize_cheap(rows, rows[0]["as_of"].month):
            print(x)
    elif cmd == "dish":
        cur.execute(f"SELECT ingredients_detail FROM recipes WHERE {RECIPE_READY} AND REPLACE(recipe_name,' ','')=%s", (word,))
        found = [spoons(r["ingredients_detail"]) for r in cur.fetchall()]
        print(f"{word} 레시피 {len(found)}개 (중앙값, 스푼 / 그 양념 양이 적힌 레시피 수)")
        for key in SEASONING:
            v = [f[key] for f in found if key in f]
            if v:
                print(f"  {key} {median(v):.2g} / {len(v)}")
    elif cmd == "ing":
        cur.execute(f"SELECT recipe_name FROM recipes WHERE {RECIPE_READY} AND FIND_IN_SET(%s, REPLACE(used_ingredients,' ',''))", (word,))
        names = [(r["recipe_name"] or "").replace(" ", "") for r in cur.fetchall()]
        print(f"{word} 레시피 {len(names)}개", Counter(n for n in names if n).most_common(12))
    con.close()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(*sys.argv[1:3])
