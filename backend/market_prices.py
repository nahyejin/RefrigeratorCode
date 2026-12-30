# -*- coding: utf-8 -*-
"""「싸게 해 먹기」 — 시장 시세가 내려간 주재료로 레시피를 고른다.

무엇이 싼가(시세)와 어디서 사나(쿠팡)는 나눈다.
    시세: KAMIS(aT 농산물유통정보) 일별 소매가격. 매일 배치
          (`scripts/fetch_market_prices.py`)가 `market_prices` 표에 쌓는다.
    구매: 지금처럼 쿠팡 링크. 쿠팡 가격은 모으지 않는다(크롤링 금지·약관).

**가격은 가산점이지 거름망이 아니다.** 시세가 없는 재료(어묵·두부·양념 등
가공식품)는 '모름'일 뿐 감점하지 않는다. 그래서 이 구역에 나오는 레시피는
「내린 재료가 주재료로 들어간 것」뿐이고, 다른 구역(인기 레시피 등)의 순서는
전혀 건드리지 않는다.

정책(화면정의서 「요즘 싸게 해 먹기」와 같은 숫자):
    - 싼 재료 기준(2026-12-30): **제철이면 평년보다 5% 이상, 아니면 15% 이상** 싸고,
      1주일 전보다 3% 넘게 오르지 않았을 것. 장 보는 사람이 찾는 건 '제철이면서 싼 것'이라
      제철 재료가 앞이고, 요리 추천·카드 표시·내 냉장고 한 줄은 제철 재료만 쓴다.
      평년은 최근 5년 같은 시기 평균이다. 지난주와 견주면 제철이 되어 해마다
      내리는 것까지 '싸졌다'가 되고, 몇 주째 싼 재료는 빠진다.
    - 이미 깔린 앱(iOS 1.0.15 · Android 1.0.18 이하)은 「지난주보다 N% 내렸어요」라고 적으므로
      옛 기준(1주일 전보다 10% 이상 하락 · 평년 이하)을 그대로 준다(`summarize_drops`).
    - 주재료: 레시피 제목에 들어간 재료. 대파 한 줌 들어가는 요리를 '대파가 싸서'
      추천하면 의미가 없다. (재료 목록은 가나다순이라 앞에 있다고 주재료가 아니다)
    - 점수: 0.7 × 인기 + 0.3 × 하락폭. 가격 비중은 30%를 넘기지 않는다.
"""

from __future__ import annotations

import re
from typing import Iterable

# ---------------------------------------------------------------------------
# KAMIS 품목 → 쿡매치 재료 이름
#
# KAMIS 품목명(`item_name`)과 품종명(`kind_name`)으로 고르고, 레시피 재료 토큰과
# 견줄 이름(`names`)을 붙인다. 품종이 레시피 재료 이름과 다른 경우(돼지고기
# 삼겹살 → `삼겹살`)는 품종으로 나눈다. `kind` 가 None 이면 품종을 가리지 않는다
# (여러 품종의 변동률을 평균한다).
#
# **`item` 은 KAMIS 응답에 실제로 오는 글자 그대로여야 한다**(「대파」가 아니라 「파」/「대파」). 짐작으로 적었다가 11개가
# 한 번도 안 잡혔다(2026-12-30). 콩나물은 지금 KAMIS 에 없지만 다시 나올 수 있어 남겨 둔다.
#
# 처음에는 자주 쓰이는 신선 재료만 넣는다. 늘릴 때 기준은 `coupang_ads.csv`
# 의 rank(레시피에서 많이 쓰이는 순)다.
# ---------------------------------------------------------------------------
MARKET_ITEMS: list[dict] = [
    # 채소
    {'item': '배추', 'kind': None, 'name': '배추', 'names': ['배추', '알배추', '알배기배추']},
    {'item': '양배추', 'kind': None, 'name': '양배추', 'names': ['양배추']},
    {'item': '무', 'kind': None, 'name': '무', 'names': ['무']},
    {'item': '당근', 'kind': None, 'name': '당근', 'names': ['당근']},
    {'item': '감자', 'kind': None, 'name': '감자', 'names': ['감자']},
    {'item': '고구마', 'kind': None, 'name': '고구마', 'names': ['고구마']},
    {'item': '양파', 'kind': None, 'name': '양파', 'names': ['양파']},
    {'item': '파', 'kind': '대파', 'name': '대파', 'names': ['대파', '파']},
    {'item': '파', 'kind': '쪽파', 'name': '쪽파', 'names': ['쪽파']},
    {'item': '깐마늘(국산)', 'kind': None, 'name': '마늘', 'names': ['마늘', '통마늘', '깐마늘']},
    {'item': '호박', 'kind': '애호박', 'name': '애호박', 'names': ['애호박']},
    {'item': '오이', 'kind': None, 'name': '오이', 'names': ['오이']},
    {'item': '토마토', 'kind': None, 'name': '토마토', 'names': ['토마토']},
    {'item': '방울토마토', 'kind': None, 'name': '방울토마토', 'names': ['방울토마토']},
    {'item': '시금치', 'kind': None, 'name': '시금치', 'names': ['시금치']},
    {'item': '상추', 'kind': None, 'name': '상추', 'names': ['상추']},
    {'item': '깻잎', 'kind': None, 'name': '깻잎', 'names': ['깻잎']},
    {'item': '파프리카', 'kind': None, 'name': '파프리카', 'names': ['파프리카']},
    {'item': '피망', 'kind': None, 'name': '피망', 'names': ['피망']},
    {'item': '풋고추', 'kind': None, 'name': '풋고추', 'names': ['풋고추', '청양고추', '고추']},
    {'item': '브로콜리', 'kind': None, 'name': '브로콜리', 'names': ['브로콜리']},
    {'item': '느타리버섯', 'kind': None, 'name': '느타리버섯', 'names': ['느타리버섯', '느타리']},
    {'item': '팽이버섯', 'kind': None, 'name': '팽이버섯', 'names': ['팽이버섯', '팽이']},
    {'item': '새송이버섯', 'kind': None, 'name': '새송이버섯', 'names': ['새송이버섯', '새송이']},
    {'item': '콩나물', 'kind': None, 'name': '콩나물', 'names': ['콩나물']},
    {'item': '미나리', 'kind': None, 'name': '미나리', 'names': ['미나리']},
    # 과일
    {'item': '사과', 'kind': None, 'name': '사과', 'names': ['사과']},
    {'item': '바나나', 'kind': None, 'name': '바나나', 'names': ['바나나']},
    # 축산
    {'item': '돼지', 'kind': '삼겹살', 'name': '삼겹살', 'names': ['삼겹살', '대패삼겹살']},
    {'item': '돼지', 'kind': '목심', 'name': '목살', 'names': ['목살', '목심']},
    {'item': '돼지', 'kind': '앞다리', 'name': '돼지 앞다리살', 'names': ['앞다리살', '돼지앞다리살', '돼지고기']},
    {'item': '소', 'kind': None, 'name': '소고기', 'names': ['소고기', '쇠고기', '양지', '국거리소고기']},
    {'item': '닭', 'kind': '육계', 'name': '닭고기', 'names': ['닭고기', '닭', '생닭', '닭다리살', '닭가슴살']},
    {'item': '계란', 'kind': None, 'name': '계란', 'names': ['계란', '달걀']},
    # 수산
    {'item': '고등어', 'kind': None, 'name': '고등어', 'names': ['고등어']},
    {'item': '물오징어', 'kind': None, 'name': '오징어', 'names': ['오징어']},
    {'item': '갈치', 'kind': None, 'name': '갈치', 'names': ['갈치']},
    {'item': '명태', 'kind': None, 'name': '명태', 'names': ['명태', '동태', '황태', '코다리']},
    {'item': '새우', 'kind': None, 'name': '새우', 'names': ['새우', '새우살', '칵테일새우']},
    {'item': '굴', 'kind': None, 'name': '굴', 'names': ['굴', '생굴']},
]

# 제철 달 [(시작, 끝)] — 해를 넘기면 (11, 2). 없는 재료(버섯 일부·콩나물·바나나·축산)는 연중 나와 제철을 말하지 않는다.
# 한데 모은 공식 표가 없어 공개 자료의 달·계절에 주 수확기를 맞춰 잡았다. `# *` 는 자료에서 달을 못 찾아
# 일반적인 수확·어획기로 넣은 것 — 고칠 때 먼저 볼 것.
SEASONS: dict[str, list[tuple[int, int]]] = {
    '배추': [(11, 2)], '무': [(10, 2)], '당근': [(9, 2)], '대파': [(11, 2)], '시금치': [(11, 3)], '브로콜리': [(11, 3)],
    '미나리': [(1, 5)], '상추': [(4, 6)], '마늘': [(5, 6)], '양파': [(5, 7)], '감자': [(6, 9)], '오이': [(5, 8)],
    '토마토': [(5, 8)], '애호박': [(6, 9)], '피망': [(6, 9)], '풋고추': [(6, 9)], '깻잎': [(6, 9)],
    '고구마': [(8, 11)], '느타리버섯': [(9, 11)], '사과': [(9, 12)],
    '양배추': [(3, 6)],                      # * 자료마다 갈림(5·7·8·10월)
    '방울토마토': [(5, 8)],                  # * 토마토와 같게
    '파프리카': [(5, 7)],                    # *
    '쪽파': [(3, 4), (9, 11)],               # *
    # 명태(냉동 원양·수입)·새우(수입 냉동)는 시세가 냉동이라 제철을 말하지 않는다.
    '굴': [(11, 2)], '고등어': [(9, 2)],
    '갈치': [(7, 10)], '오징어': [(7, 11)],  # *
}

# 염장·냉동·수입이 섞인 생선은 **국산 냉장** 값이 쌀 때만 제철로 친다(냉동 갈치가 싼 걸 '제철'이라 하지 않게).
SEASON_KIND = {'고등어': '국산(냉장)', '갈치': '국산(냉장)', '오징어': '연근해(냉장)', '굴': '국산(냉장)'}

SEASON_MIN_PCT = 5         # 제철 재료: 평년보다 이만큼(%) 이상 싸면 된다(제철이라 이미 싼 때다)
NORMAL_MIN_PCT = 15        # 제철이 아니면: 평년보다 이만큼(%) 이상 싸야 '싼 재료'
RISE_MAX_PCT = 3           # 1주일 전보다 이만큼(%) 넘게 올랐으면 뺀다
DROP_MIN_PCT = 10          # (옛 앱) 1주일 전보다 이만큼(%) 이상 내려야 '하락'
PRICE_WEIGHT = 0.3         # 최종 점수에서 가격이 차지하는 최대 비중
DROP_CAP_PCT = 50          # 하락폭 점수는 50% 에서 꽉 찬다(100% 하락 같은 이상값 방지)

TABLE_SQL = """
CREATE TABLE IF NOT EXISTS market_prices (
    id INT AUTO_INCREMENT PRIMARY KEY,
    as_of DATE NOT NULL,
    ingredient VARCHAR(50) NOT NULL,
    item_name VARCHAR(50) NOT NULL,
    kind_name VARCHAR(80) NOT NULL DEFAULT '',
    unit VARCHAR(40) NOT NULL DEFAULT '',
    price_now INT NULL,
    price_week_ago INT NULL,
    price_normal INT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'KAMIS',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_market_day_item (as_of, item_name, kind_name),
    KEY idx_market_as_of (as_of)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
"""


def ensure_table(cursor) -> None:
    cursor.execute(TABLE_SQL)


# ---------------------------------------------------------------------------
# KAMIS 응답 읽기
# ---------------------------------------------------------------------------

def _to_int(value) -> int | None:
    """'12,340' → 12340. '-', '', None → None."""
    if value is None:
        return None
    text = str(value).replace(',', '').strip()
    if not text or text == '-':
        return None
    try:
        return int(float(text))
    except ValueError:
        return None


def _price_by_label(row: dict, *labels: str) -> int | None:
    """`dayN` 의 이름표로 `dprN` 을 찾는다.

    KAMIS 응답은 `day1..day7`(이름표: '당일', '1주일전', '평년' …)과
    `dpr1..dpr7`(값)을 짝으로 준다. 몇 번째 칸이 무엇인지를 숫자로 박아 두면
    KAMIS 가 칸 순서를 바꿀 때 조용히 틀린다 — 이름표로 찾는다.
    """
    for i in range(1, 10):
        day = str(row.get(f'day{i}') or '')
        if any(label in day for label in labels):
            return _to_int(row.get(f'dpr{i}'))
    return None


def _match_item(item_name: str, kind_name: str) -> dict | None:
    for spec in MARKET_ITEMS:
        if spec['item'] != item_name:
            continue
        if spec['kind'] and spec['kind'] not in kind_name:
            continue
        return spec
    return None


def parse_kamis_rows(items: Iterable[dict]) -> list[dict]:
    """KAMIS `dailyPriceByCategoryList` 의 item 배열 → 저장할 행.

    같은 품목·품종이 등급(상품/중품)별로 여러 줄 온다. 첫 줄(상품)만 쓴다 —
    등급끼리 섞어 평균을 내면 등급 비율이 바뀌는 것만으로 '하락'이 생긴다.
    """
    rows, seen = [], set()
    for raw in items or []:
        item_name = str(raw.get('item_name') or '').strip()
        kind_name = str(raw.get('kind_name') or '').strip()
        spec = _match_item(item_name, kind_name)
        if not spec:
            continue
        key = (item_name, kind_name)
        if key in seen:
            continue
        seen.add(key)
        now = _price_by_label(raw, '당일')
        if now is None:
            continue
        rows.append({
            'ingredient': spec['name'],
            'item_name': item_name,
            'kind_name': kind_name,
            'unit': str(raw.get('unit') or '').strip(),
            'price_now': now,
            'price_week_ago': _price_by_label(raw, '1주일전', '1주전'),
            'price_normal': _price_by_label(raw, '평년'),
        })
    return rows


# ---------------------------------------------------------------------------
# 이번 주 싼 재료
# ---------------------------------------------------------------------------

def _pct(now, base) -> float | None:
    if not now or not base:
        return None
    return round((now - base) / base * 100, 1)


def season_label(name: str, month: int) -> str | None:
    """그 달이 제철이면 '11~2월', 아니면 None."""
    for a, b in SEASONS.get(name, []):
        if (a <= month <= b) if a <= b else (month >= a or month <= b):
            return f'{a}~{b}월'
    return None


def summarize_cheap(rows: Iterable[dict], month: int) -> list[dict]:
    """하루치 행 → 싼 재료 [{name, pct, season, …}] (제철 먼저, 그 안에서 많이 싼 순). `pct` 는 **평년 대비**.

    `month` 는 시세 날짜의 달. `season` 은 제철이면 '11~2월', 아니면 None.

    품종이 여럿이면 싼지는 평균으로 정하고, 화면에 적을 금액·퍼센트는 기준을 넘긴 품종 중
    평균에 가장 가까운 **하나의 값**을 쓴다 — 금액과 퍼센트가 서로 다른 품종이면 계산이 안 맞아 보인다.
    """
    by_name: dict[str, list] = {}
    for r in rows:
        wow = _pct(r.get('price_now'), r.get('price_week_ago'))
        vs_normal = _pct(r.get('price_now'), r.get('price_normal'))
        if wow is not None and vs_normal is not None:
            by_name.setdefault(r['ingredient'], []).append((wow, vs_normal, r))

    cheap = []
    for name, kinds in by_name.items():
        season = season_label(name, month)
        if season and name in SEASON_KIND:
            fresh = [k for k in kinds if SEASON_KIND[name] in (k[2].get('kind_name') or '')]
            kinds, season = (fresh, season) if fresh else (kinds, None)
        wow = sum(k[0] for k in kinds) / len(kinds)
        avg = sum(k[1] for k in kinds) / len(kinds)
        need = SEASON_MIN_PCT if season else NORMAL_MIN_PCT
        if avg > -need or wow > RISE_MAX_PCT:
            continue
        _, vs_normal, rep = min((k for k in kinds if k[1] <= -need), key=lambda k: abs(k[1] - avg))
        cheap.append({
            'name': name,
            'pct': round(-vs_normal),
            'season': season,
            'vs_normal': round(vs_normal),
            'unit': rep.get('unit') or '',
            'price_now': rep.get('price_now'),
            'price_week_ago': rep.get('price_week_ago'),
            'price_normal': rep.get('price_normal'),
        })
    cheap.sort(key=lambda d: (d['season'] is None, -d['pct']))
    return cheap


def summarize_drops(rows: Iterable[dict]) -> list[dict]:
    """(옛 앱용) 하루치 행 → 재료별 [{name, pct, vs_normal}] (내린 것만, 많이 내린 순).

    한 재료에 품종이 여럿이면(소고기 부위 등) 변동률을 평균한다.
    화면에 적을 **원 단위 가격**은 그 재료의 첫 행(대표 품종) 값을 쓴다 —
    '삼겹살 100g 2,400원'처럼 사람이 믿는 건 퍼센트보다 금액이다.
    """
    by_name: dict[str, dict] = {}
    for r in rows:
        wow = _pct(r.get('price_now'), r.get('price_week_ago'))
        if wow is None:
            continue
        vs_normal = _pct(r.get('price_now'), r.get('price_normal'))
        acc = by_name.setdefault(r['ingredient'], {'wow': [], 'normal': [], 'rep': r})
        acc['wow'].append(wow)
        if vs_normal is not None:
            acc['normal'].append(vs_normal)

    drops = []
    for name, acc in by_name.items():
        wow = sum(acc['wow']) / len(acc['wow'])
        vs_normal = sum(acc['normal']) / len(acc['normal']) if acc['normal'] else None
        if wow > -DROP_MIN_PCT:
            continue
        # 평년보다 비싸면 '내렸다'고 하지 않는다.
        if vs_normal is not None and vs_normal > 0:
            continue
        rep = acc['rep']
        drops.append({
            'name': name,
            'pct': round(-wow),
            'vs_normal': None if vs_normal is None else round(vs_normal),
            'unit': rep.get('unit') or '',
            'price_now': rep.get('price_now'),
            'price_week_ago': rep.get('price_week_ago'),
            'price_normal': rep.get('price_normal'),
        })
    drops.sort(key=lambda d: -d['pct'])
    return drops


STALE_DAYS = 7              # 이보다 오래된 시세는 '이번 주'라고 말하지 않는다


def is_stale(as_of: str | None) -> bool:
    if not as_of:
        return False
    import datetime as _dt
    try:
        day = _dt.date.fromisoformat(str(as_of)[:10])
    except ValueError:
        return False
    return (_dt.date.today() - day).days > STALE_DAYS


def latest_drops(cursor, vs_normal: bool = True) -> tuple[str | None, list[dict]]:
    """가장 최근 수집일과 그날의 싼 재료(`vs_normal=False` 면 옛 앱용 하락 재료). 표가 없거나 비었으면 (None, []).

    배치가 도는 PC 가 며칠 꺼져 있으면 마지막 값이 오래된다. 열흘 전 시세에
    '이번 주 내렸어요'를 붙이면 거짓말이 되므로, `STALE_DAYS` 보다 오래됐으면
    수집일은 돌려주되 하락 재료는 비운다(화면은 '새로 모으는 중').
    """
    try:
        cursor.execute("SELECT MAX(as_of) AS d FROM market_prices")
        row = cursor.fetchone()
    except Exception:
        return None, []
    as_of = row and (row.get('d') if isinstance(row, dict) else row[0])
    if not as_of:
        return None, []
    if is_stale(str(as_of)):
        return str(as_of), []
    cursor.execute(
        "SELECT ingredient, kind_name, unit, price_now, price_week_ago, price_normal "
        "FROM market_prices WHERE as_of = %s ORDER BY id", [as_of]
    )
    rows = cursor.fetchall()
    if not vs_normal:
        return str(as_of), summarize_drops(rows)
    return str(as_of), summarize_cheap(rows, int(str(as_of)[5:7]))


# ---------------------------------------------------------------------------
# 레시피 판정
# ---------------------------------------------------------------------------

def _norm(text: str) -> str:
    return (text or '').replace(' ', '').lower()


_NAMES_BY_INGREDIENT = {}
for _spec in MARKET_ITEMS:
    _NAMES_BY_INGREDIENT.setdefault(_spec['name'], set()).update(_spec['names'])


def names_for(ingredient: str) -> list[str]:
    """화면 이름(예: '목살') → 레시피 토큰과 견줄 이름들."""
    return sorted(_NAMES_BY_INGREDIENT.get(ingredient, {ingredient}), key=len, reverse=True)


# 한 글자 재료가 제목 단어 첫머리에 와도 재료가 아닌 말.
_TITLE_FALSE_STARTS = {'무침', '무조건', '무한', '무료', '무지개', '굴림'}


def _in_title(name: str, title_n: str, title_words: list[str]) -> bool:
    """재료 이름이 제목에 '요리 이름의 일부'로 들어갔나.

    두 글자 이상은 그냥 들어 있으면 된다(애호박전 · 대패삼겹살볶음).
    한 글자(무·굴·파)는 **제목 단어의 첫머리**일 때만 — '굴국밥'·'무생채'는 맞고,
    '단무지'·'콩나물무침'은 아니다.
    """
    if len(name) >= 2:
        return name in title_n
    return any(w.startswith(name) and not any(w.startswith(x) for x in _TITLE_FALSE_STARTS)
               for w in title_words)


def main_ingredient_drops(title: str, tokens: list[str], drops: list[dict]) -> list[dict]:
    """이 레시피의 **주재료**(제목에 들어간 재료) 중 내린 것. 많이 내린 순.

    제목만 보면 '굴소스'·'무침' 같은 말에 걸리므로 재료 목록에도 **통째로** 있어야 한다.
    """
    all_tokens = {_norm(t) for t in tokens}
    title_n = _norm(title)
    title_words = [w for w in re.split(r'[^0-9A-Za-z가-힣]+', title or '') if w]
    hits = []
    for d in drops:
        names = [_norm(n) for n in names_for(d['name'])]
        if any(n in all_tokens for n in names) and any(_in_title(n, title_n, title_words) for n in names):
            hits.append({'name': d['name'], 'pct': d['pct']})
    hits.sort(key=lambda h: -h['pct'])
    return hits


def price_score(hits: list[dict]) -> float:
    """주재료 하락폭(가장 큰 것) → 0~1."""
    if not hits:
        return 0.0
    return min(hits[0]['pct'], DROP_CAP_PCT) / DROP_CAP_PCT
