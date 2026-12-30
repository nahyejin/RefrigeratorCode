"""
**「같이 인정」 표** — 냉장고에 X 가 있으면 레시피의 Y 도 「있음」으로 친다.

왜 필요한가 (2026-12-09 사용자 지적):
  매칭은 사전 대표어가 **정확히 같아야** 「있음」이다. 그런데 사는 모양과 레시피가
  적는 이름이 갈리는 재료가 많다 — 들깨를 담았더니 들깨가루 레시피(964건)가 하나도
  안 잡혔다. 레시피 46,599건을 세어 보니 마늘↔다진마늘(2만 건), 참깨↔통깨(1.1만 건),
  청양고추→「고추」, 대파→「파」 같은 것이 줄줄이 있었다.

왜 사전에서 동의어로 접지 않나:
  제 줄이 있는 재료를 남의 동의어로 접으면 그 줄의 보관일·분류가 죽는다
  (`ingredient_dictionary.py` 「제 줄이 이긴다」). 다진마늘은 마늘보다 훨씬 빨리 상한다.
  그래서 **이름은 그대로 두고 매칭할 때만** 넓힌다.

표: `ingredient_owned_equivalents.csv`
  같음  names 끼리 서로 다 인정 (들깨|들깨가루). 이름이 아예 다르면(식용유|현미유) 화면엔 「현미유 → 식용유」로 보인다
  포함  names 각각이 counts_as 를 인정, 한 방향 (청양고추 → 고추)
  표는 끝까지 따라간다(체다치즈 → 슬라이스치즈 → 치즈).

화면(앱)은 `/api/ingredient-equivalents` 로 같은 표를 받는다 — 표만 고치면 앱 업데이트
없이 반영된다. 받지 못하면 앱에 묶인 `frontend/public/ingredient_owned_equivalents.json`
(`scripts/build_owned_equivalents.py` 가 이 CSV 로 만든다)을 쓴다.
"""

import csv
import os
import threading

_HERE = os.path.dirname(os.path.abspath(__file__))
CSV_PATH = os.path.join(_HERE, "ingredient_owned_equivalents.csv")

_lock = threading.Lock()
_cache = None


def _split(cell):
    return [x.strip() for x in str(cell or "").split("|") if x.strip()]


def _closure(direct):
    out = {}
    for start in direct:
        seen, stack = set(), list(direct[start])
        while stack:
            n = stack.pop()
            if n == start or n in seen:
                continue
            seen.add(n)
            stack.extend(direct.get(n, ()))
        out[start] = sorted(seen)
    return out


def build_maps(path=None):
    """(full, same)
    full: {가진 재료: [같이 인정되는 재료, ...]} — 같음·포함 모두, 끝까지 따라간 결과(자기 자신 제외).
          매칭 %·목록 정렬·식단·쿡 픽은 이걸 쓴다.
    same: 같음 묶음 가운데 **읽는 사람에게도 같은 말인 것만**(마늘 ↔ 다진마늘, 버터 ↔ 무염버터).
          화면 칩은 이것만 「있음」으로 보이고, full 에만 있는 것(청양고추 → 고추, 코인육수 → 다시마육수,
          식용유 → 현미유)은 「대체」 칩(`다시마육수 → 코인육수`)으로 보인다
          — 초보는 코인육수로 다시마육수를 대신할 수 있는지 모를 수 있어서(2026-12-09 사용자).
          2026-12-30: 냉장고에 식용유만 있는데 「현미유 있음」으로 나와 「없는데 왜 있대?」 = 오류로 보인다는 지적.
          매칭 %는 그대로(full) 두고, 이름이 다르면 화면에서 내 재료 이름을 함께 보여 준다
          (무엇이 같은 말인지는 `recipe_ingredient_items.is_same_pair`).
    """
    full, same = {}, {}
    with open(path or CSV_PATH, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            kind = (row.get("type") or "").strip()
            names = _split(row.get("names"))
            if kind == "같음":
                for a in names:
                    others = [n for n in names if n != a]
                    full.setdefault(a, set()).update(others)
                    same.setdefault(a, set()).update(others)
            elif kind == "포함":
                targets = _split(row.get("counts_as"))
                for a in names:
                    full.setdefault(a, set()).update(t for t in targets if t != a)
    from recipe_ingredient_items import is_same_pair
    # 「파」라고 적힌 레시피의 파는 대파다. 포함 관계지만 「있음」으로 보인다.
    same.setdefault("대파", set()).add("파")
    shown = {}
    for mine, needs in _closure(same).items():
        keep = [n for n in needs if is_same_pair(n, mine)]
        if keep:
            shown[mine] = keep
    return _closure(full), shown


def build_map(path=None):
    return build_maps(path)[0]


def get_maps():
    """(full, same) — 못 읽으면 ({}, {}) 로 예전처럼(넓히지 않고) 돈다."""
    global _cache
    with _lock:
        if _cache is None:
            try:
                _cache = build_maps()
            except Exception as e:  # noqa: BLE001 — 표가 없어도 매칭은 예전처럼 돈다
                print(f"[ingredient_equivalents] 표를 못 읽어 넓히지 않음: {e}")
                _cache = ({}, {})
        return _cache


def get_map():
    return get_maps()[0]


def get_same_map():
    return get_maps()[1]


def expand_owned(names):
    """내 재료 목록 + 같이 인정되는 재료. 순서는 원래 것 먼저, 중복 없이."""
    m = get_map()
    out, seen = [], set()
    for n in names:
        n = str(n).strip()
        if n and n not in seen:
            seen.add(n)
            out.append(n)
    for n in list(out):
        for extra in m.get(n, ()):
            if extra not in seen:
                seen.add(extra)
                out.append(extra)
    return out
