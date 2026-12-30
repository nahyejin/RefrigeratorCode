"""스토어 검색 순위 재기 — 검색어마다 우리 앱이 몇 번째인지(애플·구글, 한국).

    python scripts/store_rank.py            # 재서 화면에 보여 준다
    python scripts/store_rank.py --save     # store/STORE_RANK_LOG.csv 에 날짜와 함께 덧붙인다

애플은 공개 검색 API(최대 200개), 구글은 로그인 안 한 검색 첫 화면(약 6~50개)이라 휴대폰에서 보이는 순위와
조금 다를 수 있다. 같은 방법으로 전후를 견주는 용도. 「-」 = 그 안에 없음. 읽기만 하고 스토어를 바꾸지 않는다.
"""
import concurrent.futures as futures
import csv
import json
import re
import sys
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

APPLE_ID, PLAY_ID = 6814209983, 'kr.cookmatch.app'
WORDS = ['쿡매치', '냉장고 파먹기', '냉장고 재료 레시피', '냉장고 레시피', '냉털', '냉파', '냉장고 털기', '남은 재료',
         '재료로 레시피 찾기', '냉장고 관리', '유통기한 관리', '식단표', '메뉴 추천', '메뉴 추천 AI', '저녁 메뉴 추천',
         '저녁 뭐 먹지', '오늘 뭐 먹지', 'AI 레시피', '레시피', '냉장고']
LOG = Path(__file__).resolve().parent.parent / 'store' / 'STORE_RANK_LOG.csv'
HEADERS = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36',
           'Accept-Language': 'ko-KR'}


def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=25).read().decode('utf-8', 'ignore')


def apple(word):
    query = urllib.parse.urlencode({'term': word, 'country': 'kr', 'entity': 'software', 'limit': 200, 'lang': 'ko_kr'})
    rows = json.loads(fetch('https://itunes.apple.com/search?' + query))['results']
    return next((i for i, a in enumerate(rows, 1) if a['trackId'] == APPLE_ID), None), len(rows)


def play(word):
    query = urllib.parse.urlencode({'q': word, 'c': 'apps', 'hl': 'ko', 'gl': 'KR'})
    ids = list(dict.fromkeys(re.findall(r'/store/apps/details\?id=([\w.]+)', fetch('https://play.google.com/store/search?' + query))))
    return next((i for i, a in enumerate(ids, 1) if a == PLAY_ID), None), len(ids)


def safe(fn, word):
    try:
        return fn(word)
    except Exception as e:  # noqa: BLE001
        print(f'  {word}: 못 읽음({type(e).__name__})', file=sys.stderr)
        return 'X', 0


def main():
    with futures.ThreadPoolExecutor(4) as pool:
        a = list(pool.map(lambda w: safe(apple, w), WORDS))
        g = list(pool.map(lambda w: safe(play, w), WORDS))
    rows = [[date.today().isoformat(), w, x[0] or '-', x[1], y[0] or '-', y[1]] for w, x, y in zip(WORDS, a, g)]
    for r in rows:
        print(f'{r[1]:<14} 애플 {r[2]}/{r[3]}   구글 {r[4]}/{r[5]}')
    if '--save' in sys.argv:
        new = not LOG.exists()
        with LOG.open('a', newline='', encoding='utf-8-sig' if new else 'utf-8') as f:
            out = csv.writer(f)
            if new:
                out.writerow(['날짜', '검색어', '애플 순위', '애플 결과 수', '구글 순위', '구글 결과 수'])
            out.writerows(rows)
        print('저장:', LOG)


if __name__ == '__main__':
    main()
