"""스레드 정보 글 재료 뽑기 — 쿡매치 레시피를 세어 팁을 만든다(읽기만 한다).

    python scripts/threads_tips.py dish 제육볶음   # 그 요리 레시피들의 양념 양 중앙값
    python scripts/threads_tips.py ing 봄동        # 그 재료로 많이 하는 요리
    python scripts/threads_tips.py cheap           # 지금 제철이면서 싼 재료(시세 날짜 포함)
    python scripts/threads_tips.py ask FILE.json   # 여러 질문을 한 번에(아래 ask 참고)
    python scripts/threads_tips.py apply FILE.json # 순서표(store/threads_queue.json) 갈아 끼우기(아래 apply 참고)

남의 레시피 문장은 옮기지 않는다. 세어서 나온 숫자만 쓴다. 글에는 「구독 50만 이상 요리 유튜버부터 네이버 인플루언서, 요리 블로그까지 5만개 분석」을 적고, 센 개수는 why 에만 적는다.
"""
import json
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


def ask(cur, questions):
    """질문 목록 → 답. 요리 이름은 `dish`(들어 있으면 맞음), 빼기는 `not`(정규식). 문자열 값은 정규식이다.
    {"q":"share","dish":"김치찌개","words":{"설탕":"설탕"}}      재료칸 %, 분량칸 %, 두 값이 비슷해야 믿는다
    {"q":"steps","dish":"콩나물무침","words":{"덮고":"뚜껑.{0,4}덮"}} 조리 순서 % 와 실제 문장 조각(꼭 읽어 볼 것)
    {"q":"amounts","dish":"제육볶음"}                            양념 스푼 중앙값(이름이 똑같은 요리만)
    {"q":"dishes","word":"봄동"}                                 그 재료로 많이 하는 요리
    {"q":"rank","top":40} / {"q":"names","top":80}               많이 쓰는 재료 / 많은 요리
    """
    cur.execute(f"SELECT recipe_name, used_ingredients, ingredients_detail FROM recipes WHERE {RECIPE_READY}")
    rows = [((r["recipe_name"] or "").replace(" ", ""), r["used_ingredients"] or "", r["ingredients_detail"] or "") for r in cur.fetchall()]
    out = []
    for q in questions:
        kind, dish = q["q"], q.get("dish", "").replace(" ", "")
        hit = [r for r in rows if dish in r[0] and not (q.get("not") and re.search(q["not"], r[0]))]
        n = len(hit)
        if kind == "share":
            ans = {k: [round(100 * sum(bool(re.search(w, r[i])) for r in hit) / max(1, n)) for i in (1, 2)] for k, w in q["words"].items()}
        elif kind == "steps":
            cur.execute(f"SELECT recipe_name, cook_steps FROM recipes WHERE {RECIPE_READY} AND LENGTH(cook_steps) > 60 "
                        "AND REPLACE(recipe_name,' ','') LIKE %s", (f"%{dish}%",))
            steps = [str(r["cook_steps"]) for r in cur.fetchall() if not (q.get("not") and re.search(q["not"], r["recipe_name"]))]
            n, ans = len(steps), {}
            for k, w in q["words"].items():
                found = [m for m in (re.search(w, t) for t in steps) if m]
                ans[k] = {"pct": round(100 * len(found) / max(1, n)),
                          "보기": [m.string[max(0, m.start() - 25):m.end() + 25] for m in found[:5]]}
        elif kind == "amounts":
            same = [spoons(r[2]) for r in rows if r[0] == dish]
            n, ans = len(same), {}
            for key in SEASONING:
                v = [f[key] for f in same if key in f]
                if len(v) >= max(5, n * 0.2):
                    ans[key] = [round(median(v), 2), len(v)]
        elif kind == "dishes":
            names = [r[0] for r in rows if q["word"] in r[1].replace(" ", "").split(",")]
            n, ans = len(names), Counter(x for x in names if x).most_common(12)
        elif kind == "rank":
            n, ans = len(rows), Counter(i for r in rows for i in set(r[1].replace(" ", "").split(","))).most_common(q.get("top", 40))
        else:
            n, ans = len(rows), Counter(r[0] for r in rows if r[0]).most_common(q.get("top", 80))
        out.append({**q, "n": n, "답": ans})
    return out


QUEUE = ROOT / "store" / "threads_queue.json"


def apply(plan, queue=QUEUE):
    """{"add":[{"id","text","why"}], "drop":[id], "order":[아직 안 올린 id 를 올릴 순서대로]} — 이미 올린 글은 건드리지 않는다."""
    q = json.loads(queue.read_text(encoding="utf-8"))
    done = [x for x in q if x["status"] != "ready"]
    ready = {x["id"]: x for x in q if x["status"] == "ready"}
    used = {x["id"] for x in q}
    texts = {x["text"].strip() for x in q}
    for i in plan.get("drop", []):
        ready.pop(i)  # 없거나 이미 올린 글이면 여기서 멈춘다
    for x in plan.get("add", []):
        t = x["text"].strip()
        problem = ("이미 있는 id" if x["id"] in used else "같은 글이 있음" if t in texts else "너무 김" if len(t) > 400
                   else "채우지 않은 대괄호" if "[" in t else "앱 이름" if re.search("쿡매치|cookmatch|http", t, re.I) else "")
        if problem:
            raise SystemExit(f"{x['id']}: {problem} — 아무것도 바꾸지 않음")
        used.add(x["id"])
        texts.add(t)
        ready[x["id"]] = {"id": x["id"], "status": "ready", "text": t, "why": x.get("why", "")}
    order = plan.get("order") or list(ready)
    if sorted(order) != sorted(ready):
        raise SystemExit(f"order 가 남은 글과 다름: {sorted(set(order) ^ set(ready))} — 아무것도 바꾸지 않음")
    queue.write_text(json.dumps(done + [ready[i] for i in order], ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return [f"{n + 1}. {i} {ready[i]['text'].splitlines()[0]}" for n, i in enumerate(order)]


def main(cmd, word=""):
    if cmd == "apply":
        print("\n".join(apply(json.loads(Path(word).read_text(encoding="utf-8")))))
        return
    base.load_env()
    con = base.db()
    cur = con.cursor()
    cur.execute("SET SESSION TRANSACTION READ ONLY")
    if cmd == "ask":
        for x in ask(cur, json.loads(Path(word).read_text(encoding="utf-8"))):
            print(json.dumps(x, ensure_ascii=False))
    elif cmd == "cheap":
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
