# -*- coding: utf-8 -*-
"""KAMIS 일별 소매가격을 받아 `market_prices` 표에 쌓는다 (「싸게 해 먹기」 재료).

왜 KAMIS 인가:
    쿠팡·마트 가격을 긁어 오면 약관 위반이고, 사이트마다 단위·묶음이 달라
    '싸다'를 비교할 수 없다. KAMIS(aT)는 농·축·수산물 소매가격을 같은 단위로
    매일 공개하고, **1주일 전·평년 가격을 함께 준다** — 우리가 따로 쌓지 않아도
    첫날부터 '이번 주에 내렸나 / 평년보다 싼가'를 말할 수 있다.

    가공식품(두부·어묵·양념)은 KAMIS 에 없다. 그런 재료는 시세 '모름'으로 두고
    감점하지 않는다(`backend/market_prices.py` 머리말 참고).

준비:
    1. https://www.kamis.or.kr → 정보공개 → OpenAPI → 이용 신청(무료, 바로 발급)
    2. `backend/.env` 에 두 줄 추가 (공개 저장소라 코드에 적지 않는다)
           KAMIS_CERT_KEY=발급받은_인증키
           KAMIS_CERT_ID=신청한_아이디

쓰는 법:
    python scripts/fetch_market_prices.py              # 미리보기(받아서 보여 주기만)
    python scripts/fetch_market_prices.py --write      # DB 에 저장
    python scripts/fetch_market_prices.py --date 2026-12-18 --write
    python scripts/fetch_market_prices.py --dump raw.json   # 응답 원문 저장(필드 확인용)

    주말·공휴일은 KAMIS 가 값을 내지 않는다. 그날 값이 비거나 일부만 있으면 하루씩 거슬러
    최대 5일 전까지 찾아 그 날짜로 저장한다(화면에 '기준일'로 그대로 나온다).
"""

import argparse
import datetime as dt
import json
import os
import sys
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, 'backend'))

from db_env import connect, _load_env  # noqa: E402
from market_prices import ensure_table, parse_kamis_rows, summarize_cheap  # noqa: E402

API = 'http://www.kamis.or.kr/service/price/xml.do'
# 100 식량작물 · 200 채소류 · 300 특용작물(버섯·견과) · 400 과일류 · 500 축산물 · 600 수산물
CATEGORIES = ['100', '200', '300', '400', '500', '600']
LOOKBACK_DAYS = 5
# 아침에는 '당일' 칸이 축산물만 차고 채소·과일·수산은 '-' 로 온다. 이보다 적게 맞으면 아직 덜 나온 날로 본다.
MIN_ROWS = 15


def fetch_category(day: dt.date, category: str, key: str, cert_id: str) -> list[dict]:
    params = {
        'action': 'dailyPriceByCategoryList',
        'p_product_cls_code': '01',          # 01 소매 · 02 도매
        'p_country_code': '',                # 전국 평균
        'p_item_category_code': category,
        'p_regday': day.isoformat(),
        'p_convert_kg_yn': 'N',
        'p_cert_key': key,
        'p_cert_id': cert_id,
        'p_returntype': 'json',
    }
    url = API + '?' + urllib.parse.urlencode(params)
    with urllib.request.urlopen(url, timeout=30) as res:
        body = json.loads(res.read().decode('utf-8'))
    data = body.get('data')
    # 값이 없는 날은 data 가 ['001'] 같은 오류 코드 배열로 온다.
    if not isinstance(data, dict):
        return []
    items = data.get('item') or []
    return items if isinstance(items, list) else [items]


def fetch_day(day: dt.date, key: str, cert_id: str, dump: list | None) -> list[dict]:
    raw = []
    for category in CATEGORIES:
        for attempt in range(3):  # KAMIS 가 응답을 중간에 끊는 일이 있다(IncompleteRead)
            try:
                got = fetch_category(day, category, key, cert_id)
                break
            except Exception as e:
                print(f'  [{category}] 실패({attempt + 1}/3): {e}')
        else:  # 한 부류가 끝내 실패해도 나머지는 받는다
            continue
        raw.extend(got)
        if dump is not None:
            dump.append({'date': day.isoformat(), 'category': category, 'items': got})
    return parse_kamis_rows(raw)


def save(rows: list[dict], day: dt.date) -> int:
    conn = connect()
    try:
        with conn.cursor() as cur:
            ensure_table(cur)
            for r in rows:
                cur.execute(
                    """
                    INSERT INTO market_prices
                        (as_of, ingredient, item_name, kind_name, unit,
                         price_now, price_week_ago, price_normal, source)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'KAMIS')
                    ON DUPLICATE KEY UPDATE
                        ingredient = VALUES(ingredient), unit = VALUES(unit),
                        price_now = VALUES(price_now),
                        price_week_ago = VALUES(price_week_ago),
                        price_normal = VALUES(price_normal)
                    """,
                    [day, r['ingredient'], r['item_name'], r['kind_name'], r['unit'],
                     r['price_now'], r['price_week_ago'], r['price_normal']],
                )
        conn.commit()
    finally:
        conn.close()
    return len(rows)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--date', help='YYYY-MM-DD (기본: 오늘)')
    ap.add_argument('--write', action='store_true', help='DB 에 저장')
    ap.add_argument('--dump', help='응답 원문을 이 파일에 저장')
    args = ap.parse_args()

    _load_env()
    key, cert_id = os.getenv('KAMIS_CERT_KEY'), os.getenv('KAMIS_CERT_ID')
    if not key or not cert_id:
        print('KAMIS_CERT_KEY / KAMIS_CERT_ID 가 없습니다. backend/.env 에 넣어 주세요 (머리말 참고).')
        return 2

    start = dt.date.fromisoformat(args.date) if args.date else dt.date.today()
    dump = [] if args.dump else None
    rows, best_day = [], start
    for back in range(LOOKBACK_DAYS + 1):
        day = start - dt.timedelta(days=back)
        got = fetch_day(day, key, cert_id, dump)
        if len(got) > len(rows):
            rows, best_day = got, day
        if len(got) >= MIN_ROWS:
            break
        print(f'{day}: 맞춘 품목 {len(got)}개(아직 덜 나왔거나 주말·공휴일) — 하루 전으로')
    day = best_day

    if args.dump:
        with open(args.dump, 'w', encoding='utf-8') as f:
            json.dump(dump, f, ensure_ascii=False, indent=2)
        print(f'원문 저장: {args.dump}')

    if not rows:
        print('받은 값이 없습니다. 인증키·아이디를 확인하거나 --dump 로 응답을 보세요.')
        return 1

    print(f'기준일 {day} · 맞춘 품목 {len(rows)}개')
    for r in rows:
        print(f"  {r['ingredient']:<8} {r['item_name']}/{r['kind_name']:<12} "
              f"{r['price_now']:>8,}원  1주전 {r['price_week_ago'] or '-'}  평년 {r['price_normal'] or '-'}  ({r['unit']})")
    drops = summarize_cheap(rows, int(str(day)[5:7]))
    print('싼 재료(*제철): ' + (', '.join(f"{'*' if d['season'] else ''}{d['name']} -{d['pct']}%" for d in drops) or '없음'))

    if args.write:
        n = save(rows, day)
        print(f'저장 완료: {n}행')
    else:
        print('(미리보기 — 저장하려면 --write)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
