"""
「같이 인정」 표(backend/ingredient_owned_equivalents.csv)를 검사하고, 앱에 묶을 JSON 을 만든다.

  python scripts/build_owned_equivalents.py          # 검사만
  python scripts/build_owned_equivalents.py --write  # frontend/public/ingredient_owned_equivalents.json 갱신

검사: 표에 적은 이름이 전부 재료 사전의 **대표어**여야 한다. 동의어(예: 계란)를 적으면
레시피 재료칸(대표어로 저장)과 절대 안 맞아 조용히 아무 일도 안 한다.

표를 고친 뒤 이걸 --write 로 돌려 두면, 서버가 꺼져 있을 때도 앱이 같은 표를 쓴다.
(서버가 살아 있으면 앱은 /api/ingredient-equivalents 로 최신 표를 받는다.)
"""
import argparse
import csv
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))

from ingredient_equivalents import CSV_PATH, build_maps  # noqa: E402

DICT = os.path.join(ROOT, "frontend", "public", "ingredient_profile_dict_with_substitutes.csv")
OUT = os.path.join(ROOT, "frontend", "public", "ingredient_owned_equivalents.json")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args()

    keywords = set()
    with open(DICT, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            if (r.get("대분류") or "").strip() in ("재료", "포장/제품"):
                keywords.add((r.get("keyword") or "").strip())

    bad = []
    with open(CSV_PATH, encoding="utf-8-sig", newline="") as f:
        for i, r in enumerate(csv.DictReader(f), start=2):
            if (r.get("type") or "").strip() not in ("같음", "포함"):
                bad.append(f"{i}행: type 은 같음/포함 중 하나 — {r.get('type')!r}")
            for n in (r.get("names", "") + "|" + r.get("counts_as", "")).split("|"):
                n = n.strip()
                if n and n not in keywords:
                    bad.append(f"{i}행: 사전 대표어가 아님 — {n}")
    if bad:
        print("\n".join(bad))
        sys.exit(1)

    m, same = build_maps()
    print(f"표 검사 통과 — 가진 재료 {len(m)}개에 같이 인정 {sum(len(v) for v in m.values())}개")
    if args.write:
        with open(OUT, "w", encoding="utf-8", newline="\n") as f:
            json.dump({"map": m, "same": same}, f, ensure_ascii=False, separators=(",", ":"))
            f.write("\n")
        print(f"썼음: {OUT}")


if __name__ == "__main__":
    main()
