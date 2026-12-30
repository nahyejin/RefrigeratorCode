import functools
import threading
import db_pool
from flask import Flask, jsonify, request, redirect, session
from flask_cors import CORS
import pymysql
import os
from dotenv import load_dotenv
import requests
import jwt
import secrets
import hashlib
import json
import base64
import hmac
from collections import Counter
from html import escape as html_escape
from datetime import datetime, timedelta
from werkzeug.security import generate_password_hash, check_password_hash
import random
import re
import string
import smtplib
import time
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart

# **레시피 카드를 내보낼 조건은 여기 하나뿐이다.** 왜 그런지는 그 파일에.
import search_terms
from recipe_visibility import RECIPE_READY, WHERE_READY
from ingredient_equivalents import expand_owned, get_map as get_owned_equivalents, get_same_map as get_same_equivalents
import filter_terms
from apple_signin import (
    verify_identity_token, AppleTokenError,
    revocation_configured, exchange_authorization_code, revoke_refresh_token,
)

# 환경변수 로드
# - 개발환경에서만 현재 디렉토리의 .env를 로드
# - 배포환경(Railway 등)에서는 플랫폼이 주입한 환경변수 사용
# .env 파일이 있으면 로드 (기존 환경변수는 덮어쓰지 않음)
if os.getenv('FLASK_ENV', '').lower() == 'development' or not os.getenv('GOOGLE_CLIENT_ID'):
    load_dotenv(override=False)  # 기존 환경변수가 있으면 덮어쓰지 않음

# SMTP 설정 확인 (디버깅용)
print(f"[환경변수 로드 확인] SMTP_HOST: {os.getenv('SMTP_HOST', 'NOT SET')}")
print(f"[환경변수 로드 확인] SMTP_USER: {os.getenv('SMTP_USER', 'NOT SET')}")
print(f"[환경변수 로드 확인] SMTP_PASSWORD: {'SET' if os.getenv('SMTP_PASSWORD') else 'NOT SET'}")

# OAuth 환경변수 확인 (디버깅용)
print(f"[환경변수 로드 확인] GOOGLE_CLIENT_ID: {'SET' if os.getenv('GOOGLE_CLIENT_ID') else 'NOT SET'}")
print(f"[환경변수 로드 확인] KAKAO_CLIENT_ID: {'SET' if os.getenv('KAKAO_CLIENT_ID') else 'NOT SET'}")
print(f"[환경변수 로드 확인] NAVER_CLIENT_ID: {'SET' if os.getenv('NAVER_CLIENT_ID') else 'NOT SET'}")
print(f"[환경변수 로드 확인] FLASK_ENV: {os.getenv('FLASK_ENV', 'NOT SET')}")
print(f"[환경변수 로드 확인] RAILWAY_ENVIRONMENT: {os.getenv('RAILWAY_ENVIRONMENT', 'NOT SET')}")

app = Flask(__name__)
app.secret_key = os.getenv('SECRET_KEY', secrets.token_hex(32))
# 요청 본문 상한(2026-12-21 보안 2차) — 이보다 큰 본문은 읽지 않고 413 으로 끊는다.
# 가장 큰 정상 요청은 사진 인식(사진 5장 합 16MB)이라 그 위로 넉넉히 잡았다.
app.config['MAX_CONTENT_LENGTH'] = 20 * 1024 * 1024

# 재료 매칭률 계산에서 조미료는 낮은 가중치, 나머지 식재료는 높은 가중치를 준다.
# chat_service.py의 _load_seasoning_set() / frontend/src/utils/recipeUtils.ts의
# SEASONING_INGREDIENTS 와 반드시 같은 재료·같은 가중치로 맞춘다 — 셋 중 하나만
# 고치면 챗봇/냉장고요리·요즘인기 서버 정렬/카드 표시 매칭률이 서로 달라진다.
# (재료 사전엔 이 분류가 287개 있지만, 여긴 사용자가 가진 재료 수만큼만 반복하므로
# chat_service.py 와 달리 성능 문제는 없다 — 그래도 세 곳의 숫자를 갈라지게 두지
# 않으려고 일부러 같은 15개로 맞췄다)
SEASONING_WEIGHT = 0.3
CORE_WEIGHT = 1.0
SEASONING_INGREDIENTS = {
    '소금', '후추', '설탕', '식용유', '참기름', '들기름', '맛술', '미림',
    '식초', '물', '간장', '올리고당', '굴소스', '다시다', '미원',
}

# 한글이 유니코드 이스케이프 시퀀스로 변환되지 않도록 설정
app.config['JSON_AS_ASCII'] = False

# CORS 설정 - 환경변수에서 허용할 origin 가져오기
default_origins = 'http://localhost:5173,http://localhost:5177,http://localhost:5178,https://refrigerator-code.vercel.app'
cors_origins = os.getenv('CORS_ORIGINS', default_origins).split(',')

# 앱(Capacitor WebView)에서 오는 요청의 출처.
#
# 앱은 화면을 기기 안에서 띄우므로 웹 주소가 없다. 대신 안드로이드는
# `https://localhost`, iOS 는 `capacitor://localhost` 라는 고정된 출처를 쓴다.
# 여기 없으면 **앱의 모든 API 호출이 preflight 에서 막힌다** — 웹에서는 멀쩡한데
# 앱에서만 전부 실패하는, 원인 찾기 제일 어려운 종류의 오류가 된다.
for native_origin in ('https://localhost', 'capacitor://localhost', 'http://localhost'):
    if native_origin not in cors_origins:
        cors_origins.append(native_origin)

# Railway 배포 환경에서는 Vercel 도메인 명시적으로 추가
if os.getenv('RAILWAY_ENVIRONMENT') or os.getenv('RAILWAY_ENVIRONMENT_NAME'):
    if 'https://refrigerator-code.vercel.app' not in cors_origins:
        cors_origins.append('https://refrigerator-code.vercel.app')
    # 모든 localhost 포트 허용
    for port in [5173, 5177, 5178, 3000, 8080]:
        localhost_origin = f'http://localhost:{port}'
        if localhost_origin not in cors_origins:
            cors_origins.append(localhost_origin)

# CORS 설정 - 와일드카드 대신 명시적 도메인 사용
CORS(app, 
     origins=[origin.strip() for origin in cors_origins if origin.strip()], 
     supports_credentials=True,
     # X-Device-Id: 비회원 사용량을 세기 위한 기기 식별자.
     # 여기 빠뜨리면 브라우저가 preflight 에서 막아 요청 자체가 안 나간다
     # (서버에서 직접 호출하면 CORS 가 없어 멀쩡히 되므로 원인을 찾기 어렵다).
     allow_headers=['Content-Type', 'Authorization', 'X-Device-Id'],
     methods=['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])

def _connect_db():
    host = (
        os.getenv('DB_HOST')
        or os.getenv('MYSQLHOST')
        or os.getenv('MYSQL_HOST')
        or 'localhost'
    )
    user = (
        os.getenv('DB_USER')
        or os.getenv('MYSQLUSER')
        or os.getenv('MYSQL_USER')
        or 'root'
    )
    password = (
        os.getenv('DB_PASSWORD')
        or os.getenv('MYSQLPASSWORD')
        or os.getenv('MYSQL_PASSWORD')
        or ''
    )
    db_name = (
        os.getenv('DB_NAME')
        or os.getenv('MYSQLDATABASE')
        or os.getenv('MYSQL_DATABASE')
        or 'refrigerator'
    )
    port = int(
        os.getenv('DB_PORT')
        or os.getenv('MYSQLPORT')
        or os.getenv('MYSQL_PORT')
        or 3306
    )

    return pymysql.connect(
        host=host,
        user=user,
        password=password,
        db=db_name,
        port=port,
        charset='utf8mb4',
        cursorclass=pymysql.cursors.DictCursor,
        # 네트워크 환경(원격 DB)에서 간헐적 타임아웃을 방지하기 위한 옵션
        connect_timeout=10,
        read_timeout=120,
        write_timeout=120,
        autocommit=False,
        # Railway MySQL 서버 시계가 UTC라, 세션 타임존을 KST로 고정해 둔다.
        # 이걸 안 하면 NOW()/CURRENT_TIMESTAMP로 채워지는 모든 created_at/updated_at이
        # 한국 시간보다 9시간 느리게 찍혀서 SELECT로 직접 봐도, 날짜별로 묶는 화면
        # (요리 캘린더 등)에서도 자정~오전9시 기록이 하루 전으로 새는 문제가 있었다.
        init_command="SET time_zone = '+09:00'"
    )


_db_pool = db_pool.Pool(_connect_db)


def get_db():
    """DB 접속을 빌린다 — 새로 맺는 데 가끔 3~5초 걸려 한 번 맺은 것을 돌려쓴다(`db_pool.py`). 다 쓰면 `close()`."""
    return _db_pool.get()

def _once_per_process(fn):
    """「표가 없으면 만든다」는 준비 함수를 **서버가 켜진 뒤 한 번만** 돌린다(2026-12-30).

    예전엔 요청마다 돌았다. 표·칸이 있는지 DB 에 스무 번 넘게 차례로 묻고 `CREATE TABLE` 까지 하느라, 캘린더처럼 요청을 여러 개
    함께 보내는 화면은 서버 앞에 줄이 서서 「불러오는 중」에 머물렀다. 표 모양은 배포할 때만 바뀌고, 배포하면 프로세스가 새로 뜬다.
    실패(예외·`False`)는 기억하지 않는다.
    """
    lock = threading.Lock()
    done = False

    @functools.wraps(fn)
    def wrapper():
        nonlocal done
        if done:
            return
        with lock:
            if not done and fn() is not False:
                done = True
    return wrapper


@app.route('/api/recipes')
def get_recipes():
    page = int(request.args.get('page', 1))
    size = int(request.args.get('size', 20))
    offset = (page - 1) * size
    db = get_db()
    cursor = db.cursor()
    # 전체 개수 구하기
    # 재료가 아직 임시값(룰베이스)인 글은 빼고 센다 — 목록과 개수가 어긋나면
    # "총 N건인데 N개가 안 보인다" 가 된다.
    cursor.execute(f"SELECT COUNT(*) as total FROM recipes {WHERE_READY}")
    total = cursor.fetchone()['total']
    # 페이징 적용 쿼리
    cursor.execute(f"SELECT * FROM recipes {WHERE_READY} "
                   "ORDER BY id DESC LIMIT %s OFFSET %s", (size, offset))
    recipes = cursor.fetchall()
    db.close()
    return jsonify({
        'recipes': recipes,
        'total': total,
        'page': page,
        'size': size
    })

@app.route('/api/recipes/ingredients', methods=['POST'])
def get_recipes_ingredients():
    """레시피 여러 개의 **재료만** 한 번에.

    왜 필요한가: 요리 캘린더는 계획을 `{날짜, 레시피 id, 제목}` 으로만 들고
    있다(기기 저장). "이번 주에 뭘 사야 하나" 를 말하려면 그 레시피들의 재료가
    있어야 하는데, 한 장씩 부르면 일곱 번을 왕복한다.

    본문: `{"ids": [1, 2, 3]}`  ·  응답: `{"items": [{id, title, ingredients: []}]}`
    """
    body = request.get_json(silent=True) or {}
    raw = body.get('ids') or []
    ids = []
    for x in raw[:60]:          # 한 주에 스물몇 개면 충분하다. 상한을 둔다.
        try:
            ids.append(int(x))
        except (TypeError, ValueError):
            continue
    if not ids:
        return jsonify({'items': []})

    db = get_db()
    cursor = db.cursor()
    try:
        marks = ','.join(['%s'] * len(ids))
        cursor.execute(
            f"SELECT id, title, used_ingredients FROM recipes WHERE id IN ({marks})",
            tuple(ids),
        )
        items = []
        for row in cursor.fetchall():
            raw_ing = (row.get('used_ingredients') or '').strip()
            items.append({
                'id': row['id'],
                'title': row['title'],
                'ingredients': [w.strip() for w in raw_ing.split(',') if w.strip()],
            })
        return jsonify({'items': items})
    finally:
        db.close()


@app.route('/api/recipes/search')
def search_recipes():
    """키워드 기반 레시피 검색 (전체 데이터 대상)"""
    keyword = request.args.get('keyword', '').strip()
    page = int(request.args.get('page', 1))
    size = int(request.args.get('size', 50))
    offset = (page - 1) * size
    
    if not keyword:
        return jsonify({'recipes': [], 'total': 0, 'page': page, 'size': size})
    
    db = get_db()
    cursor = db.cursor()
    
    # 키워드가 title 또는 content에 포함된 레시피 검색
    search_pattern = f'%{keyword}%'
    
    # 전체 개수 구하기
    cursor.execute(
        "SELECT COUNT(*) as total FROM recipes "
        f"{WHERE_READY} AND (title LIKE %s OR content LIKE %s)",
        (search_pattern, search_pattern)
    )
    total = cursor.fetchone()['total']
    
    # 페이징 적용 쿼리
    cursor.execute(
        f"""SELECT * FROM recipes
           {WHERE_READY} AND (title LIKE %s OR content LIKE %s)
           ORDER BY id DESC 
           LIMIT %s OFFSET %s""",
        (search_pattern, search_pattern, size, offset)
    )
    recipes = cursor.fetchall()
    
    db.close()
    return jsonify({
        'recipes': recipes,
        'total': total,
        'page': page,
        'size': size
    })

@app.route('/api/recipes/popular')
def get_popular_recipes():
    size = int(request.args.get('size', 30))
    period_type = request.args.get('period_type', 'month')  # today, week, month, custom
    start_date = request.args.get('start_date')
    end_date = request.args.get('end_date')
    
    db = get_db()
    cursor = db.cursor()
    
    # 기간별 WHERE 조건 생성
    # (`llm_ingredients_at IS NOT NULL` — 재료가 아직 임시값인 글은 내보내지
    #  않는다. 냉장고 요리 목록과 같은 기준이다. 요즘인기는 최근 글만 보여
    #  주는 화면이라 이 조건이 특히 크게 걸린다 — 어제 크롤링된 글이 곧바로
    #  1위에 오르면 재료가 틀린 채로 가장 잘 보이는 자리에 놓인다.)
    if period_type == 'custom' and start_date and end_date:
        where_clause = f"{WHERE_READY} AND post_time >= %s AND post_time <= %s"
        params = [start_date, end_date]
    else:
        # 기본 기간 설정
        if period_type == 'today':
            days = 1
        elif period_type == 'week':
            days = 7
        else:  # month
            days = 30

        where_clause = (f"{WHERE_READY} "
                        "AND post_time >= DATE_SUB(NOW(), INTERVAL %s DAY)")
        params = [days]
    
    # 유튜브 인기 레시피
    cursor.execute(
        f"""
        SELECT * FROM recipes
        {where_clause}
        AND platform LIKE %s
        ORDER BY (1.0 * COALESCE(likes, 0) + 2.0 * COALESCE(comments, 0) + 0.5 * COALESCE(hits, 0)) DESC
        LIMIT %s
        """, params + ['%youtube%', size]
    )
    youtube_recipes = cursor.fetchall()
    
    # 네이버 인기 레시피
    cursor.execute(
        f"""
        SELECT * FROM recipes
        {where_clause}
        AND platform LIKE %s
        ORDER BY (1.0 * COALESCE(likes, 0) + 2.0 * COALESCE(comments, 0)) DESC
        LIMIT %s
        """, params + ['%naver%', size]
    )
    naver_recipes = cursor.fetchall()
    
    db.close()
    return jsonify({
        'youtube': youtube_recipes, 
        'naver': naver_recipes, 
        'size': size, 
        'period_type': period_type,
        'start_date': start_date,
        'end_date': end_date
    })

@app.route('/api/recipes/premium')
def get_premium_recipes():
    """「특별한 날 특별한 음식」 — **카탈로그 전체**에서 고른다.

    예전에는 화면이 인기 목록(유튜브 30 + 네이버 30) 안에서만 프리미엄을 골랐다.
    인기 목록은 원래 집밥 위주라, 정리를 마친 기준으로는 110건 중 7건밖에
    안 걸렸다 — 섹션이 거의 비어 보였다.

    **기간 범위는 그대로 지킨다.** 화면 위 기간 바는 아래 모든 섹션에 걸리는
    조건이라, 이 섹션만 전 기간을 훑으면 사용자가 고른 조건이 조용히 무시된다.
    (`/api/recipes/popular` 와 같은 파라미터·같은 `llm_ingredients_at` 조건)

    두 단계로 고른다:
      1) DB 에서 `used_ingredients LIKE` 로 **거칠게** 후보만 줄인다.
      2) 파이썬에서 `premium_ingredients` 의 제외어·요리명 규칙으로 **정확히**
         거른다. 이 규칙은 SQL 로 쓰면 읽을 수 없게 길어진다.
    """
    import premium_ingredients as premium

    size = int(request.args.get('size', 20))
    size = max(1, min(size, 60))
    period_type = request.args.get('period_type', 'month')
    start_date = request.args.get('start_date')
    end_date = request.args.get('end_date')

    if period_type == 'custom' and start_date and end_date:
        where_clause = f"{WHERE_READY} AND post_time >= %s AND post_time <= %s"
        params = [start_date, end_date]
    else:
        if period_type == 'today':
            days = 1
        elif period_type == 'week':
            days = 7
        else:
            days = 30
        where_clause = (f"{WHERE_READY} "
                        "AND post_time >= DATE_SUB(NOW(), INTERVAL %s DAY)")
        params = [days]

    # 1) 거친 예선. 이름 글자가 들어간 것만 인기 순으로 넉넉히 받아 온다.
    #    `size` 의 몇 배를 받는 이유: 2) 에서 제외어·요리명으로 꽤 걸러진다.
    like_sql = " OR ".join(["used_ingredients LIKE %s"] * len(premium.PREMIUM_NAMES))
    like_params = ["%" + name + "%" for name in premium.PREMIUM_NAMES]
    prefetch = max(size * 30, 600)

    popularity = ("(1.0 * COALESCE(likes, 0) + 2.0 * COALESCE(comments, 0) "
                  "+ 0.5 * COALESCE(hits, 0))")

    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute(
            f"""
            SELECT * FROM recipes
            {where_clause}
            AND ({like_sql})
            ORDER BY {popularity} DESC
            LIMIT %s
            """, params + like_params + [prefetch]
        )
        candidates = cursor.fetchall()
    finally:
        db.close()

    # 2) 정확한 판정. 등급(rank) 이 먼저다.
    #
    #    같은 등급 안에서는 **날마다 순서를 돌린다.** 풀을 카탈로그 전체로
    #    넓히면 기간 안에서 늘 같은 것이 1등이라, 30일 기준으로 보는 사람은
    #    한 달 내내 같은 카드를 보게 된다. 기간 범위가 도는 것만으로는
    #    부족하다 — 안에 든 글이 수백 개인데 보여 주는 건 스무 개다.
    #
    #    그래서 `레시피 id + 오늘 날짜` 를 섞은 값으로 등급 안 순서를 정한다.
    #    같은 날에는 누가 봐도 같은 순서(새로고침해도 안 흔들린다)이고,
    #    날이 바뀌면 조합이 바뀐다.
    import hashlib
    today_seed = datetime.now().strftime('%Y-%m-%d')

    def _daily_key(recipe_id):
        h = hashlib.md5(f"{today_seed}:{recipe_id}".encode('utf-8')).hexdigest()
        return int(h[:8], 16)

    scored = []
    for index, recipe in enumerate(candidates):
        tokens = premium.split_tokens(recipe.get('used_ingredients'))
        hits = premium.premium_hits(tokens)
        if not hits:
            continue
        recipe['premium_ingredients'] = [name for _, name, _ in hits]
        recipe['premium_rank'] = hits[0][0]
        scored.append((hits[0][0], _daily_key(recipe.get('id') or index), recipe, hits[0][1]))
    scored.sort(key=lambda x: (x[0], x[1]))

    # **한 재료가 목록을 다 먹지 않게 한다.** 풀을 카탈로그 전체로 넓히자
    # 최근 30일 목록이 `전복죽`·`전복버터구이`·`전복삼계탕`… 으로 열두 줄이
    # 이어졌다. 등급 순으로만 세우면 그 등급에 글이 많은 재료가 화면을 통째로
    # 가져간다 — 섹션이 "특별한 날 모음" 이 아니라 "전복 특집" 이 된다.
    # 재료당 몇 개까지만 먼저 채우고, 자리가 남으면 나머지로 메운다.
    PER_NAME = 3
    picked, used, leftover = [], {}, []
    for rank, _, recipe, name in scored:
        if used.get(name, 0) < PER_NAME:
            used[name] = used.get(name, 0) + 1
            picked.append(recipe)
        else:
            leftover.append(recipe)
    picked = (picked + leftover)[:size]

    return jsonify({
        'recipes': picked,
        'matched': len(scored),
        'scanned': len(candidates),
        'size': size,
        'period_type': period_type,
        'start_date': start_date,
        'end_date': end_date,
    })


_CHEAP_CACHE = {}
# 시세는 하루 한 번 바뀌고 열쇠에 시세 날짜(as_of)가 들어 있다. 10분이던 때는 만료될 때마다 5초 넘게 다시 훑느라
# 작업자 둘 중 하나가 묶여, 같은 순간 내 냉장고를 여는 사람까지 기다렸다(2026-12-30).
_CHEAP_CACHE_TTL = 6 * 3600


@app.route('/api/recipes/cheap')
def get_cheap_recipes():
    """「제철 요리」 — 제철이면서 싼 재료(`basis=normal`: 평년 대비)가 **주재료**인 레시피.

    `falling` 에는 제철이 아닌데 싼 재료도 뒤에 붙는다(`season: null`). 레시피는 제철 재료로만 고르고,
    제철 재료가 하나도 없는 날에만 나머지로 고른다.

    시세는 매일 배치(`scripts/fetch_market_prices.py`)가 KAMIS 에서 받아
    `market_prices` 표에 둔다. 표가 없거나 비었으면 빈 목록과 `as_of: null`
    을 돌려준다 — 화면은 '시세 준비 중'을 보여 주고, 다른 구역은 그대로다.

    고르는 법(규칙은 `market_prices.py` 머리말):
      1) DB 에서 내린 재료 이름 `LIKE` 로 거칠게 후보를 줄인다(인기 순).
      2) 파이썬에서 '주재료인가'를 정확히 본다(제목에 있고 재료 목록에도 있나).
      3) 점수 = 0.7 × 인기(후보 안 순위) + 0.3 × 하락폭.
      4) 한 재료가 목록을 다 먹지 않게 재료당 3개까지 먼저 채운다.

    `ingredient` 를 주면 그 재료가 주재료인 레시피만 준다(화면의 재료 칩).

    기간: 화면은 `period_type=all`(올린 날짜를 따지지 않음)로 부른다. 이 구역의
    '요즘'은 **시세**이지 글이 올라온 날이 아니다 — '최근 7일'로 묶으면 무가
    내린 주에 무국 레시피가 한두 개밖에 안 남는다. 다른 값도 premium 과 같게 받는다.
    """
    import market_prices as market
    import premium_ingredients as premium

    try:
        size = int(request.args.get('size', 20))
    except (TypeError, ValueError):
        size = 20
    size = max(1, min(size, 60))
    period_type = request.args.get('period_type', 'month')
    start_date = request.args.get('start_date')
    end_date = request.args.get('end_date')
    only = (request.args.get('ingredient') or '').strip()
    # 이 값을 안 보내는 옛 앱은 `pct` 를 「지난주보다 N% 내렸어요」로 읽는다 → 옛 기준으로 준다.
    vs_normal = request.args.get('basis') == 'normal'

    if period_type == 'all':
        where_clause, params = f"{WHERE_READY}", []
    elif period_type == 'custom' and start_date and end_date:
        where_clause = f"{WHERE_READY} AND post_time >= %s AND post_time <= %s"
        params = [start_date, end_date]
    else:
        days = {'today': 1, 'week': 7}.get(period_type, 30)
        where_clause = (f"{WHERE_READY} "
                        "AND post_time >= DATE_SUB(NOW(), INTERVAL %s DAY)")
        params = [days]

    popularity = ("(1.0 * COALESCE(likes, 0) + 2.0 * COALESCE(comments, 0) "
                  "+ 0.5 * COALESCE(hits, 0))")

    db = get_db()
    cursor = db.cursor()
    try:
        as_of, drops = market.latest_drops(cursor, vs_normal)
        targets = [d for d in drops if d['name'] == only] if only else (
            [d for d in drops if d.get('season')] or drops)
        # 같은 시세·같은 조건이면 여섯 시간 동안 다시 훑지 않는다 — 재료 칩을 누를 때마다
        # 카탈로그 4만여 건을 다시 거르지 않게. (시세는 하루 한 번 바뀐다)
        cache_key = (as_of, only, period_type, start_date, end_date, vs_normal)
        hit = _CHEAP_CACHE.get(cache_key)
        if hit and time.time() - hit[0] < _CHEAP_CACHE_TTL:
            scored = hit[1]
        else:
            candidates = []
            if targets:
                # 이름은 **통째로** 맞춘다. `LIKE '%무%'` 로 거르면 단무지·무염버터·양파('%파%')가
                # 인기 순 후보 자리를 먼저 차지해 진짜 무 요리가 후보에서 밀려난다(한 글자 재료).
                names = sorted({n.replace(' ', '') for d in targets for n in market.names_for(d['name'])})
                marks = ",".join(["%s"] * len(names))
                # 주재료는 제목에도 있어야 하므로 여기서 미리 거른다 — 안 그러면 양파처럼 어디에나 들어가는
                # 재료가 인기 순 후보 자리를 다 차지해 굴 요리가 밀려난다.
                title_sql = "(" + " OR ".join(["REPLACE(recipes.title, ' ', '') LIKE %s"] * len(names)) + ")"
                title_params = ["%" + n + "%" for n in names]
                limit = 1200
                if _ingredient_index_ready(cursor):
                    cursor.execute(
                        f"""
                        SELECT recipes.* FROM recipes
                        JOIN (SELECT DISTINCT recipe_id FROM recipe_ingredient
                              WHERE ingredient IN ({marks})) hit_ri ON hit_ri.recipe_id = recipes.id
                        {where_clause} AND {title_sql}
                        ORDER BY {popularity} DESC
                        LIMIT %s
                        """, names + params + title_params + [limit]
                    )
                else:
                    token_sql = " OR ".join(
                        ["CONCAT(',', REPLACE(used_ingredients, ' ', ''), ',') LIKE %s"] * len(names))
                    cursor.execute(
                        f"""
                        SELECT * FROM recipes
                        {where_clause}
                        AND ({token_sql}) AND {title_sql}
                        ORDER BY {popularity} DESC
                        LIMIT %s
                        """, params + ["%," + n + ",%" for n in names] + title_params + [limit]
                    )
                candidates = cursor.fetchall()

            scored = []
            total = max(len(candidates), 1)
            for index, recipe in enumerate(candidates):
                tokens = premium.split_tokens(recipe.get('used_ingredients'))
                hits = market.main_ingredient_drops(recipe.get('title') or '', tokens, targets)
                if not hits:
                    continue
                base = 1 - index / total            # 후보는 이미 인기 순
                score = (1 - market.PRICE_WEIGHT) * base + market.PRICE_WEIGHT * market.price_score(hits)
                recipe['price_drops'] = hits
                scored.append((score, recipe, hits[0]['name']))
            scored.sort(key=lambda x: -x[0])
            if len(_CHEAP_CACHE) > 64:
                _CHEAP_CACHE.clear()
            _CHEAP_CACHE[cache_key] = (time.time(), scored)
    finally:
        db.close()

    PER_NAME = 3
    picked, used, leftover = [], {}, []
    for _, recipe, name in scored:
        if only or used.get(name, 0) < PER_NAME:
            used[name] = used.get(name, 0) + 1
            picked.append(recipe)
        else:
            leftover.append(recipe)
    picked = (picked + leftover)[:size]

    # 레시피가 하나도 안 걸린 재료는 칩에서 뺀다 — 눌러도 빈 화면이면 안 된다.
    with_recipes = {h['name'] for _, r, _ in scored for h in r['price_drops']}
    looked = {d['name'] for d in targets}      # 레시피를 찾아본 재료만 그렇게 거른다(제철 아닌 것은 안 찾아봤다)
    falling = [d for d in drops if d['name'] in with_recipes or d['name'] not in looked or only == d['name']]
    # 화면이 '냉장고에 이미 있나'를 볼 이름들(목살 = 목살·목심, 닭고기 = 닭·닭다리살 …).
    falling = [{**d, 'aliases': market.names_for(d['name'])} for d in falling]

    return jsonify({
        'recipes': picked,
        'falling': falling if vs_normal else falling[:8],   # 새 화면은 「더 보기」로 다 보여 준다
        'as_of': as_of,
        'stale': market.is_stale(as_of),
        'source': 'KAMIS',
        'matched': len(scored),
        'size': size,
        'period_type': period_type,
    })


def _ingredient_index_ready(cursor):
    """역색인 표가 준비돼 있나. 한 번만 확인하고 기억한다.

    없으면 예전 식으로 돌아간다 — 두 방식의 숫자가 같으므로 어느 쪽이 돌아도
    사용자에게는 차이가 없다. (`scripts/build_ingredient_index.py` 가 만든다)
    """
    global _INGREDIENT_INDEX_READY
    if _INGREDIENT_INDEX_READY is not None:
        return _INGREDIENT_INDEX_READY
    try:
        cursor.execute("SHOW TABLES LIKE 'recipe_ingredient'")
        ok = bool(cursor.fetchone())
        if ok:
            cursor.execute("SHOW COLUMNS FROM recipes LIKE 'ing_weight_total'")
            ok = bool(cursor.fetchone())
        _INGREDIENT_INDEX_READY = ok
        print("[역색인] %s" % ("씁니다" if ok else "표가 없어 예전 방식으로 갑니다"),
              flush=True)
    except Exception as e:  # noqa: BLE001
        print(f"[역색인] 확인 실패(예전 방식으로 감): {e}", flush=True)
        _INGREDIENT_INDEX_READY = False
    return _INGREDIENT_INDEX_READY


_INGREDIENT_INDEX_READY = None


# 검색창 단어 → 같은 뜻 이름 묶음. 재료 사전(동의어)을 처음 한 번만 읽는다.
_SEARCH_ALIAS = {}
# 거의 모든 레시피 글에 들어 있어 조건으로 걸면 의미가 없는 말 — 다른 단어가 있을 때만 뺀다.
_SEARCH_STOPWORDS = {'레시피', '만들기', '만드는법', '요리법', '방법', '황금레시피'}
_SEARCH_MAX_TERMS = 5
_SEARCH_MAX_VARIANTS = 6


def _search_term_groups(keyword):
    """검색어를 단어별 [같은 뜻 이름들] 목록으로. 예) '오뎅 잔멸치' → [['오뎅','어묵',…], ['잔멸치']]"""
    # 괄호·쉼표·슬래시도 띄어쓰기처럼 단어 구분으로 본다(「김치(볶음)」 → 김치·볶음)
    words = [w for w in re.split(r'[\s,()\[\]/·]+', keyword.strip()) if w][:_SEARCH_MAX_TERMS]
    meaningful = [w for w in words if w not in _SEARCH_STOPWORDS]
    words = meaningful or words
    if 'a2c' not in _SEARCH_ALIAS:
        try:
            from ingredient_dictionary import load_alias_to_canonical
            a2c = load_alias_to_canonical()
            groups = {}
            for alias, canon in a2c.items():
                groups.setdefault(canon, set()).add(alias)
            _SEARCH_ALIAS['a2c'], _SEARCH_ALIAS['groups'] = a2c, groups
        except Exception as e:  # 사전이 없어도 검색은 된다 — 그 단어만으로
            print(f"[검색] 재료 사전을 못 읽어 동의어 없이 찾음: {e}")
            _SEARCH_ALIAS['a2c'], _SEARCH_ALIAS['groups'] = {}, {}
    a2c, groups = _SEARCH_ALIAS['a2c'], _SEARCH_ALIAS['groups']
    out = []
    for w in words:
        canon = a2c.get(re.sub(r'\s+', '', w))
        variants = [w]
        if canon:
            # 짧은 이름부터(「오뎅」 처럼 넓게 쓰이는 말) 몇 개만 — 너무 많으면 느려진다
            for v in [canon] + sorted(groups.get(canon, ()), key=len):
                if v not in variants:
                    variants.append(v)
                if len(variants) >= _SEARCH_MAX_VARIANTS:
                    break
        out.append(variants)
    return out


_SIMILAR_MIN_SCORE = 0.85  # 0.8 에서 올림(2026-12-19): 「보리새우」에 칵테일새우·생새우·대하까지 같이 나왔다
_INCLUDE_MAX_VARIANTS = 12


_KEYWORD_PLANS = {}       # 검색어 → (찾을 말, 넓혀 찾을지, 고친 말). 쪽마다 같은 답이어야 해서 기억해 둔다
_BROAD_IF_FEWER = 10
_SPELLER = {}
_SPELLER_LOCK = threading.Lock()


def _search_speller(cursor):
    """우리 글의 제목·요리 이름으로 만든 오타 고치기 사전. 처음 필요할 때 읽고 하루 쓴다."""
    with _SPELLER_LOCK:
        if not _SPELLER or time.time() - _SPELLER['at'] > 86400:
            cursor.execute(f"SELECT title, recipe_name FROM recipes WHERE {RECIPE_READY}")
            rows = cursor.fetchall()
            _SPELLER['it'] = search_terms.Speller([r['title'] or '' for r in rows], [r['recipe_name'] or '' for r in rows])
            _SPELLER['at'] = time.time()
        return _SPELLER['it']


def _keyword_conditions(cursor, keyword):
    """검색어 → (조건, 값, 「얼마나 그 요리인가」 식, 그 값, 고친 검색어).

    결과가 몇 건 안 되는 말만 넓게 찾고(재료 사전·낱말 가르기), 한 건도 없으면 비슷한 이름으로 고쳐 본다.
    식의 값: 요리 이름에 다 있으면 2, 제목까지 봐서 다 있으면 1, 재료 칸에만 있으면 0(넓혀 찾은 것은 그 아래)."""
    _search_term_groups('')  # 재료 사전 캐시를 채운다
    a2c, groups = _SEARCH_ALIAS['a2c'], _SEARCH_ALIAS['groups']

    def found(planned):
        clauses, params = search_terms.to_sql(planned)
        cursor.execute(f"SELECT id FROM recipes WHERE {RECIPE_READY} AND {' AND '.join(clauses)} LIMIT {_BROAD_IF_FEWER}", params)
        return len(cursor.fetchall())

    def decide(word):
        """(넓혀 찾을지, 몇 건이나 있나)"""
        n = found(search_terms.plan(word, a2c, groups))
        if n >= _BROAD_IF_FEWER:
            return False, n
        wide = search_terms.plan(word, a2c, groups, broad=True)
        return True, found(wide)

    if not search_terms.words_of(keyword):
        return [], [], None, [], None
    known = _KEYWORD_PLANS.get(keyword)
    if known is None:
        word, fixed = keyword, None
        broad, n = decide(word)
        if n == 0:
            better = _search_speller(cursor).correct(keyword)
            if better:
                b2, n2 = decide(better)
                if n2:
                    word, fixed, broad = better, better, b2
        if len(_KEYWORD_PLANS) >= 1000:
            _KEYWORD_PLANS.clear()
        known = _KEYWORD_PLANS[keyword] = (word, broad, fixed)
    word, broad, fixed = known
    narrow = search_terms.plan(word, a2c, groups)
    clauses, params = search_terms.to_sql(search_terms.plan(word, a2c, groups, broad=True) if broad else narrow)
    rank, rank_params = [], []
    for scope in ('name', 'title'):
        c, p = search_terms.to_sql(narrow, scope)
        rank.append('(' + ' AND '.join(c) + ')')
        rank_params += p
    return clauses, params, '(' + ' + '.join(rank) + ')', rank_params, fixed


def _group_variants(cursor, word):
    """쿡 AI 가 준 낱말 하나 → 찾을 이름들. 흔한 요리 이름이면 사전으로 넓히지 않는다(「냉면」 → 「면」 전부)."""
    if _search_speller(cursor).count(word) >= _BROAD_IF_FEWER:
        return [word]
    return [word] + _ingredient_variants(word, with_similar=False)


def _ingredient_variants(ing, with_similar):
    """필터 재료 하나 → 레시피 재료칸(used_ingredients, 공백 없음)에서 찾을 이름들.
    대표어·동의어(재료 사전), with_similar 면 대체표에서 유사도 0.85 이상인 재료까지."""
    name = re.sub(r'\s+', '', str(ing))
    _search_term_groups('')  # 사전(동의어) 캐시를 채운다
    a2c, groups = _SEARCH_ALIAS.get('a2c', {}), _SEARCH_ALIAS.get('groups', {})
    canon = a2c.get(name, name)
    out = [name]
    for v in [canon] + sorted(groups.get(canon, ()), key=len):
        if v not in out:
            out.append(v)
    if with_similar:
        if 'similar' not in _SEARCH_ALIAS:
            sim = {}
            try:
                import csv as _csv
                here = os.path.dirname(os.path.abspath(__file__))
                # 운영(Railway)엔 frontend/ 가 안 올라가서 backend/ 의 유사 쌍 파일(0.8↑로 만들고 읽을 때 0.85↑만 쓴다)을 먼저 본다
                # (generate_substitutes.py 가 매일 같이 만든다). 로컬에선 원본 대체표로도 된다.
                for path in (os.path.join(here, 'ingredient_similar_pairs.csv'),
                             os.path.join(here, '..', 'frontend', 'public', 'ingredient_substitute_table.csv')):
                    if os.path.exists(path):
                        with open(path, encoding='utf-8-sig', newline='') as f:
                            for row in _csv.DictReader(f):
                                try:
                                    score = float(row.get('similarity_score') or 0)
                                except ValueError:
                                    continue
                                if score >= _SIMILAR_MIN_SCORE:
                                    a = re.sub(r'\s+', '', row.get('ingredient_a') or '')
                                    b = re.sub(r'\s+', '', row.get('ingredient_b') or '')
                                    if a and b:
                                        sim.setdefault(a, []).append((score, b))
                        break
            except Exception as e:
                print(f"[필터] 대체표를 못 읽어 비슷한 재료 없이 찾음: {e}")
            for k in sim:
                sim[k].sort(reverse=True)
            _SEARCH_ALIAS['similar'] = sim
        for _score, v in _SEARCH_ALIAS['similar'].get(canon, []) + _SEARCH_ALIAS['similar'].get(name, []):
            v = a2c.get(v, v)
            if v not in out:
                out.append(v)
    return out[:_INCLUDE_MAX_VARIANTS]


@app.route('/api/recipes/filter')
def get_filtered_recipes():
    # 페이징
    page = int(request.args.get('page', 1))
    size = int(request.args.get('size', 20))
    offset = (page - 1) * size

    # 필터/정렬 파라미터
    sort_by = request.args.get('sort_by', 'match_rate')  # match_rate, date, popular
    platform = request.args.get('platform', '').strip().lower()
    keyword = request.args.get('keyword', '').strip()
    my_ingredients_raw = request.args.get('my_ingredients', '').strip()
    my_ingredients = [i.strip() for i in my_ingredients_raw.split(',') if i.strip()]
    # 「계란」·「국수」처럼 적힌 이름을 레시피 쪽 대표어(「달걀」·「면」)로 맞춘다. 앱도 바꿔서 보내지만 앱을 막 켠 때는
    # 사전을 다 읽기 전이라 적힌 그대로 와서, 같은 냉장고인데 첫 화면과 다음 화면의 결과가 달랐다(2026-12-30).
    if my_ingredients:
        _search_term_groups('')  # 사전(동의어) 캐시를 채운다
        _a2c = _SEARCH_ALIAS.get('a2c', {})
        my_ingredients = [_a2c.get(re.sub(r'\s+', '', i), i) for i in my_ingredients]
    # 들깨가 있으면 들깨가루도, 청양고추가 있으면 그냥 「고추」도 있는 것으로 친다(ingredient_equivalents.py).
    # 지금 깔린 앱이 보내는 목록에도 서버에서 넓혀 줘서, 앱 업데이트 전에도 정렬·필터가 맞는다.
    my_ingredients = expand_owned(my_ingredients)

    # 재료 매칭도 필터
    match_rate_min = request.args.get('match_rate_min', None)
    match_rate_max = request.args.get('match_rate_max', None)
    if match_rate_min is not None:
        try:
            match_rate_min = int(match_rate_min)
        except:
            match_rate_min = None
    if match_rate_max is not None:
        try:
            match_rate_max = int(match_rate_max)
        except:
            match_rate_max = None
    
    # 필터 파라미터 추가
    include_ingredients_raw = request.args.get('include_ingredients', '').strip()
    include_ingredients = [i.strip() for i in include_ingredients_raw.split(',') if i.strip()]
    
    exclude_ingredients_raw = request.args.get('exclude_ingredients', '').strip()
    exclude_ingredients = [i.strip() for i in exclude_ingredients_raw.split(',') if i.strip()]
    
    # 카테고리 키워드 (JSON 형태로 전달)
    category_keywords_json = request.args.get('category_keywords', '').strip()
    category_keywords = {}
    if category_keywords_json:
        try:
            import json
            category_keywords = json.loads(category_keywords_json)
        except:
            pass

    # 임박재료 필터
    applied_expiry_ingredients_raw = request.args.get('applied_expiry_ingredients', '').strip()
    applied_expiry_ingredients = [i.strip() for i in applied_expiry_ingredients_raw.split(',') if i.strip()]

    db = get_db()
    cursor = db.cursor()

    # WHERE - 필터가 가장 우선적으로 적용
    #
    # **아직 LLM 이 재료를 안 뽑은 글은 내보내지 않는다.**
    #
    #   크롤러는 LLM 을 기다리지 않는다 — 본문에서 룰베이스로 재료를 훑어
    #   바로 넣는다. 그 값은 어디까지나 임시라, 그대로 내보내면 사람이 카드에서
    #   **본문에 없는 재료**를 보게 된다("여러 가지 방법" 의 `가지`, `참기름`
    #   에서 딸려 온 `식용유`). 매칭률도 그만큼 틀린다.
    #
    #   그래서 `llm_ingredients_at`(= LLM 이 실제로 값을 쓴 시각)이 있는 글만
    #   보여 준다. 새로 크롤링된 글은 그날 밤 배치를 지나야 목록에 나타난다.
    #   조리 순서·요리명도 같은 배치에서 함께 채워지므로, 나타나는 순간에는
    #   카드가 **완성된 상태**다.
    where_clauses = [RECIPE_READY]
    base_params = []
    
    # 중요: 재료 파라미터를 먼저 저장 (match_rate 계산식에서 먼저 사용됨)
    # match_rate 계산식이 SELECT 절에 있으므로, 재료 파라미터가 먼저 와야 함
    match_rate_params = []
    if my_ingredients:
        match_rate_params = my_ingredients.copy()
    
    # 채널 필터
    if platform:
        where_clauses.append("platform LIKE %s")
        base_params.append(f"%{platform}%")
    
    # 키워드 필터 — 포털처럼 **단어별로** 찾는다(2026-10-08).
    #
    # 예전엔 검색어 전체를 한 덩어리로 `LIKE '%오뎅 잔멸치%'` 했다. 제목·본문에 그 글자가 **붙은 채로**
    # 있어야만 걸려서, 「오뎅」 347건·「잔멸치」 356건인데 「오뎅 잔멸치」는 0건이었다(사용자 지적).
    # 이제 띄어쓰기로 나눈 단어가 **모두**(AND) 제목·재료 중 어딘가에 있으면 걸리고(붙어 있을 필요는 없다),
    # 단어마다 재료 사전의 같은 뜻 이름(오뎅↔어묵, 계란↔달걀)도 함께 찾는다(OR).
    # 매칭도·임박재료·필터 조건은 다른 WHERE 와 그대로 AND 로 걸린다.
    #   찾는 곳은 **제목 + 레시피 재료 목록**(used_ingredients, LLM 이 본문에서 뽑아 둔 짧은 칸) — 사용자 선택.
    #   본문(긴 TEXT)까지 훑으면 한 번에 6~8초였고, 본문에 한 번 스친 말로도 걸려 엉뚱한 글이 섞였다
    #   (「오뎅」 → 「아기국수 간장국수」가 맨 위). 제목+재료는 0.4~1초(운영 DB 실측, 2026-10-08).
    #   단어 하나 = 정규식 한 번(동의어를 | 로 묶음). DB 의 FULLTEXT 색인은 기본 파서(띄어쓰기 단위)라
    #   「어묵볶음」 처럼 붙여 쓰는 한글을 못 찾아 못 쓴다.
    # 2026-12-30: 맞춤법·표기 차이(된장찌게·돈까스)·붙여쓰기(소고기미역국)까지 찾는다 — 규칙은 search_terms.py 한 곳에.
    title_hit_sql, title_hit_params, corrected_keyword = None, [], None
    if keyword:
        clauses, vals, title_hit_sql, title_hit_params, corrected_keyword = _keyword_conditions(cursor, keyword)
        where_clauses += clauses
        base_params += vals

    # 같은 뜻 낱말 묶음(쿡 픽 전용, 2026-12-18) — `keyword_groups=[["두부"],["매운","매콤","얼큰"]]` (JSON).
    # 바깥 칸은 **모두**(AND) 제목·재료에 있어야 하고, 한 칸 안의 낱말은 **하나만**(OR) 있으면 된다.
    # 검색창은 낱말 하나에 사전 동의어만 묶지만, 쿡 픽은 AI 가 「매운 → 매콤·얼큰·칼칼」처럼 같은 뜻 말을 한 칸에 담아 준다.
    # 칸 안의 낱말에도 재료 사전의 같은 뜻 이름을 더한다. 위 `keyword` 와 함께 와도 둘 다 AND 로 걸린다.
    group_clauses, group_params = [], []
    keyword_groups_json = request.args.get('keyword_groups', '').strip()
    if keyword_groups_json:
        try:
            import json as _json
            groups = _json.loads(keyword_groups_json)
        except Exception:
            groups = []
        if isinstance(groups, list):
            for terms in groups[:4]:
                if not isinstance(terms, list):
                    continue
                variants = []
                _search_term_groups('')
                for t in terms[:8]:
                    t = str(t).strip()
                    if not t:
                        continue
                    for v in _group_variants(cursor, t):
                        if v and v not in variants:
                            variants.append(v)
                variants = variants[:16]
                if variants:
                    group_clauses.append("CONCAT(title, ' ', IFNULL(recipe_name, ''), ' ', IFNULL(used_ingredients, '')) REGEXP %s")
                    # 표기 차이·띄어쓰기도 검색창과 같은 규칙으로(김치찌개 = 「김치 찌개」)
                    group_params.append(search_terms.pattern_of(variants))
    
    # 요리 이름 후보(쿡 AI 전용, 2026-12-30) — 「비 오는 날」「손님상」처럼 글자로 못 찾는 말은 AI 가 어울리는 요리 이름을 떠올려 보내고,
    # 여기서는 그중 하나라도 **제목·요리 이름**에 있는 글을 찾는다. 재료 칸은 보지 않는다(「짬뽕」이 재료 이름에 걸리지 않게).
    # `exclude_dishes` 는 반대로 요리 이름이 그 말로 끝나면 뺀다(「국 말고」 → 소고기무국·미역국). 「국수」는 「국」으로 끝나지 않아 남는다.
    def _json_names(key, limit):
        import json as _json
        try:
            raw = _json.loads(request.args.get(key, '') or '[]')
        except Exception:
            return []
        return [n for n in (re.sub(r'\s+', ' ', str(x)).strip()[:20] for x in raw if isinstance(x, str)) if n][:limit] if isinstance(raw, list) else []

    dish_names = _json_names('dish_names', 14)
    dish_name_sql, dish_name_pattern = "(CONCAT(title, ' ', IFNULL(recipe_name, '')) REGEXP %s)", search_terms.pattern_of(dish_names) if dish_names else ''
    # 한 번의 검색으로 끝낸다: only = 떠올린 요리만 / or = 낱말 칸을 다 만족하거나 떠올린 요리 / flag = 거르지 않고 표시(`is_idea`)만.
    dish_mode = request.args.get('dish_names_mode', 'only') if dish_names else ''
    if dish_mode == 'or' and group_clauses:
        where_clauses.append(f"(({' AND '.join(group_clauses)}) OR {dish_name_sql})")
        base_params += group_params + [dish_name_pattern]
    else:
        where_clauses += group_clauses
        base_params += group_params
        if dish_mode == 'only':
            where_clauses.append(dish_name_sql)
            base_params.append(dish_name_pattern)
    exclude_dishes = _json_names('exclude_dishes', 8)
    if exclude_dishes:
        tails = '|'.join(re.escape(re.sub(r'\s+', '', n)) for n in exclude_dishes)
        where_clauses.append("REPLACE(COALESCE(NULLIF(recipe_name, ''), title), ' ', '') NOT REGEXP %s")
        base_params.append(f"({tails})(\\(|$)")

    # 포함할 재료 필터 (AND 조건: 재료마다 모두 포함)
    #
    # 재료 하나는 **같은 뜻(사전 동의어) + 아주 비슷한 재료(대체표 유사도 0.85↑)** 중 하나만 있으면 된다
    # (2026-10-08 사용자 선택). 예전엔 이름이 정확히 같아야 해서 「보리새우」(전체 37개)+「어묵」이
    # 1건뿐이었다 — 레시피 작성자 대부분은 「새우」(877)·「생새우」 등으로 적는다.
    # `exact_ingredients=1`(쿡 AI): 사용자가 재료를 **직접 말한** 경우라 비슷한 재료(알배추→양배추)는 넓히지 않는다. 같은 뜻 동의어만 쓴다(2026-12-19).
    exact_ingredients = request.args.get('exact_ingredients') == '1'
    if include_ingredients:
        for ing in include_ingredients:
            variants = _ingredient_variants(ing, with_similar=not exact_ingredients)
            if exact_ingredients:
                # 「소고기국거리로」라고 하면 재료 칸에 「소고기」라고만 적힌 글도 그 재료로 만들 수 있다(매칭률과 같은 표, 2026-12-30).
                # 이 표는 사람이 정한 「같이 인정」만 담고 있어 알배추 → 양배추처럼 번지지 않는다.
                variants += [v for v in (x.replace(' ', '') for x in expand_owned([ing])) if v not in variants]
            where_clauses.append(
                "(" + " OR ".join(["FIND_IN_SET(%s, REPLACE(used_ingredients,' ','')) > 0"] * len(variants)) + ")"
            )
            base_params.extend(variants)

    # 제외할 재료 필터 (AND 조건: 모두 제외) — 같은 뜻까지만 넓힌다(비슷한 재료까지 빼면 너무 많이 사라진다)
    if exclude_ingredients:
        for ing in exclude_ingredients:
            for v in _ingredient_variants(ing, with_similar=False):
                where_clauses.append("FIND_IN_SET(%s, REPLACE(used_ingredients,' ','')) = 0")
                base_params.append(v)
    
    # 카테고리 키워드 필터 (FULLTEXT 인덱스 사용으로 성능 최적화)
    # FULLTEXT 인덱스 존재 여부는 한 번만 확인하고 캐싱 (성능 최적화)
    #
    # **분류끼리는 모두(AND), 한 분류 안의 낱말은 하나만(OR)**(2026-12-30). 예전엔 전부 한데 묶어 OR 라서
    # 「다이어트」에 「캠핑」을 더 고르면 좁혀지기는커녕 결과가 늘었다. 마이페이지 목록(myListView.ts)과 같은 규칙.
    keyword_sets = [list(v) for v in category_keywords.values() if v] if isinstance(category_keywords, dict) else []
    for fulltext_keywords in keyword_sets:
        
        # **미리 센 표로 찾을 수 있는 낱말은 본문을 읽지 않고 그 표에서 찾는다**(서버 비용 — backend/filter_terms.py 참고).
        # 필터 낱말(Filter_Keywords.csv)은 정해져 있어 글이 들어올 때 한 번 세어 둔다. 예전엔 필터를 쓸 때마다
        # `content LIKE` 로 본문 194MB 전체를 읽었다. 표가 없거나 덜 채워졌으면(table_ready) 아래 예전 방식 그대로.
        # 표에 없는 낱말(사전이 늘었는데 아직 안 센 것)도 예전 방식으로 찾는다 — 둘은 OR 로 묶는다.
        indexed_cond = None
        indexed_n_before = len(where_clauses)
        if fulltext_keywords and filter_terms.table_ready(cursor):
            vocab = filter_terms.vocab_set()
            indexed_terms = []
            for kw in fulltext_keywords:
                k = kw.strip().lower()
                if k in vocab and k not in indexed_terms:
                    indexed_terms.append(k)
            if indexed_terms:
                fulltext_keywords = [kw for kw in fulltext_keywords if kw.strip().lower() not in vocab]
                indexed_cond = (
                    f"id IN (SELECT recipe_id FROM {filter_terms.TABLE} WHERE term IN ("
                    + ",".join(["%s"] * len(indexed_terms)) + "))"
                )
                base_params.extend(indexed_terms)

        if fulltext_keywords:
            # FULLTEXT 인덱스 존재 여부 확인 (캐싱하여 매번 쿼리하지 않음)
            # 전역 변수로 인덱스 존재 여부 캐싱 (앱 시작 시 한 번만 확인)
            if not hasattr(get_filtered_recipes, '_fulltext_index_checked'):
                try:
                    check_index_sql = """
                        SELECT COUNT(*) as cnt 
                        FROM information_schema.statistics 
                        WHERE table_schema = DATABASE() 
                        AND table_name = 'recipes' 
                        AND index_name = 'ft_title_content'
                    """
                    cursor.execute(check_index_sql)
                    result = cursor.fetchone()
                    get_filtered_recipes._fulltext_index_exists = result['cnt'] > 0
                    get_filtered_recipes._fulltext_index_checked = True
                    print(f"[필터링] FULLTEXT 인덱스 확인: {result['cnt']}개 발견, 존재 여부: {get_filtered_recipes._fulltext_index_exists}")
                except Exception as e:
                    get_filtered_recipes._fulltext_index_exists = False
                    get_filtered_recipes._fulltext_index_checked = True
                    print(f"[필터링] FULLTEXT 인덱스 확인 중 오류: {e}")
            
            # FULLTEXT 인덱스 사용 (성능 최적화)
            # 4자 미만 단어는 LIKE로 처리하고, 4자 이상은 FULLTEXT로 처리
            use_fulltext = getattr(get_filtered_recipes, '_fulltext_index_exists', False)
            
            if use_fulltext:
                # MySQL FULLTEXT 검색은 기본적으로 4자 미만 단어를 무시함
                # 따라서 4자 이상 키워드는 FULLTEXT로, 4자 미만은 LIKE로 처리
                fulltext_keywords_long = [kw for kw in fulltext_keywords if len(kw.strip()) >= 4]
                fulltext_keywords_short = [kw for kw in fulltext_keywords if len(kw.strip()) < 4]
                
                keyword_conditions = []
                
                # 4자 이상 키워드는 FULLTEXT 검색 사용
                if fulltext_keywords_long:
                    # FULLTEXT BOOLEAN MODE에서 공백은 OR를 의미
                    # 공백이 포함된 키워드는 따옴표로 감싸기
                    formatted_keywords = []
                    for kw in fulltext_keywords_long:
                        kw_clean = kw.strip()
                        if ' ' in kw_clean:
                            # 공백이 있으면 따옴표로 감싸기
                            formatted_keywords.append(f'"{kw_clean}"')
                        else:
                            formatted_keywords.append(kw_clean)
                    keyword_string = ' '.join(formatted_keywords)
                    keyword_conditions.append("MATCH(title, content) AGAINST(%s IN BOOLEAN MODE)")
                    base_params.append(keyword_string)
                    print(f"[필터링] FULLTEXT 인덱스 사용 (4자 이상): {keyword_string}")
                
                # 4자 미만 키워드는 LIKE 검색 사용
                if fulltext_keywords_short:
                    like_conditions = []
                    for kw in fulltext_keywords_short:
                        kw_clean = kw.strip()
                        if kw_clean:
                            like_conditions.append("(title LIKE %s OR content LIKE %s)")
                            base_params.extend([f"%{kw_clean}%", f"%{kw_clean}%"])
                    if like_conditions:
                        keyword_conditions.append(f"({' OR '.join(like_conditions)})")
                        print(f"[필터링] LIKE 검색 사용 (4자 미만): {len(like_conditions)}개 키워드")
                
                # FULLTEXT와 LIKE 조건을 OR로 연결
                if keyword_conditions:
                    final_keyword_condition = f"({' OR '.join(keyword_conditions)})"
                    where_clauses.append(final_keyword_condition)
                    print(f"[필터링] 최종 키워드 조건: {final_keyword_condition}")
                else:
                    print(f"[필터링] 경고: 키워드 조건이 생성되지 않음")
            else:
                # LIKE로 폴백 - 모든 키워드를 LIKE로 검색
                keyword_conditions = []
                for kw in fulltext_keywords:
                    kw_clean = kw.strip()
                    if kw_clean:
                        keyword_conditions.append("(title LIKE %s OR content LIKE %s)")
                        base_params.extend([f"%{kw_clean}%", f"%{kw_clean}%"])
                if keyword_conditions:
                    # OR 조건으로 변경: 하나라도 매칭되면 통과
                    final_condition = f"({' OR '.join(keyword_conditions)})"
                    where_clauses.append(final_condition)
        if indexed_cond:
            if len(where_clauses) > indexed_n_before:
                # 표로 못 찾는 낱말의 예전 방식 조건이 하나 더 있다 — 표 조건과 OR (하나라도 맞으면 통과).
                rest_cond = where_clauses.pop()
                where_clauses.append(f"({indexed_cond} OR {rest_cond})")
            else:
                where_clauses.append(indexed_cond)
    
    # 임박재료 필터 (OR 조건: 하나라도 포함)
    expiry_conditions, expiry_rank_params = [], []
    if applied_expiry_ingredients:
        for ing in applied_expiry_ingredients:
            # 냉장고에 「계란」이라 적어도 레시피의 「달걀」을 찾는다(꼭 넣을 재료와 같은 규칙, 2026-12-30)
            names = _ingredient_variants(ing, with_similar=False)
            cond = "(" + " OR ".join(["FIND_IN_SET(%s, REPLACE(used_ingredients,' ','')) > 0"] * len(names)) + ")"
            expiry_conditions.append(cond)
            base_params.extend(names)
            expiry_rank_params.extend(names)
        if expiry_conditions:
            where_clauses.append(f"({' OR '.join(expiry_conditions)})")

    # 인기순은 "게시일 대비 반응 속도"로 줄을 세운다 (아래 order_by 참고).
    # 게시일이 없으면 그 점수를 못 매기는데(전체의 약 7%), 예전엔 인기순을 고른 동안 그런 레시피를 아예 뺐다(2026-09-13 「빼는 게 맞다」).
    # 그러면 **정렬만 바꿨는데 결과 범위가 달라진다**(47,640건 → 44,451건). 정렬은 줄만 세우고 범위는 같아야 한다는 사용자 지적(2026-12-19)에 따라
    # 이제 뺀 게 아니라 **맨 뒤에 둔다**(점수가 NULL 이면 DESC 정렬에서 저절로 맨 뒤).

    where_sql = " AND ".join(where_clauses) if where_clauses else "1=1"

    # match_rate 계산식 최적화
    # 성능 최적화: 재료마다 FIND_IN_SET을 반복하지 않고, OR 조건으로 묶어서 한 번에 처리
    total_ing_expr = """
      CASE WHEN used_ingredients IS NULL OR used_ingredients=''
           THEN 0
           ELSE LENGTH(REPLACE(used_ingredients,' ','')) - LENGTH(REPLACE(REPLACE(used_ingredients,' ',''),',','')) + 1
      END
    """

    # 조미료만 지운 문자열(재료 가중치 계산용). 콤마로 앞뒤를 감싸서(",a,b,")
    # 정확히 그 항목만 지운다 — 부분 문자열로 다른 재료 이름 일부가 잘리지 않게.
    # SEASONING_INGREDIENTS는 고정 상수(사용자 입력 아님)라 SQL에 직접 넣어도
    # 인젝션 위험이 없다.
    _seasoning_free_expr = "CONCAT(',', REPLACE(used_ingredients,' ',''), ',')"
    for _seasoning in SEASONING_INGREDIENTS:
        _quoted = "'" + _seasoning.replace("\\", "\\\\").replace("'", "\\'") + "'"
        _seasoning_free_expr = f"REPLACE({_seasoning_free_expr}, CONCAT(',', {_quoted}, ','), ',')"
    non_seasoning_ing_expr = f"""
      CASE WHEN used_ingredients IS NULL OR used_ingredients=''
                OR {_seasoning_free_expr} = ',,'
           THEN 0
           ELSE LENGTH({_seasoning_free_expr})
                - LENGTH(REPLACE({_seasoning_free_expr}, ',', '')) - 1
      END
    """
    # 가중치 적용 분모 = 조미료 아닌 개수*CORE_WEIGHT + 조미료 개수*SEASONING_WEIGHT
    #                = 전체*SEASONING_WEIGHT + (조미료 아닌 개수)*(CORE_WEIGHT - SEASONING_WEIGHT)
    weighted_total_ing_expr = (
        f"(({total_ing_expr}) * {SEASONING_WEIGHT} "
        f"+ ({non_seasoning_ing_expr}) * {CORE_WEIGHT - SEASONING_WEIGHT})"
    )
    
    # match_rate 계산은 정렬이 match_rate이거나 match_rate 필터가 있을 때만 수행
    # 「부족해도 되는 재료 N개까지」 — 예전엔 화면이 **받아 온 200건 안에서만** 걸러서, 뒤에 더 있어도 안 나왔다(2026-12-30).
    max_lack = request.args.get('max_lack', type=int)
    need_match_rate = (sort_by == 'match_rate' or match_rate_min is not None or match_rate_max is not None
                       or max_lack is not None)
    
    # 성능 최적화: match_rate 계산이 필요 없으면 WHERE 절에서 재료 필터링도 생략 가능
    # 하지만 include_ingredients나 exclude_ingredients는 여전히 필요하므로 유지
    
    # ── 매칭률을 **역색인**으로 구한다 ──────────────────────────────
    #
    # 아래 예전 식은 레시피 42,127건 **하나하나**에 대해 REGEXP 한 번 +
    # FIND_IN_SET 을 냉장고 재료 수만큼 + 조미료를 빼는 REPLACE 사슬을 돌린다.
    # 재료가 14개면 한 요청에 59만 번이고, 그 값으로 정렬까지 하니 전부
    # 계산해야 끝난다. `used_ingredients` 가 쉼표로 이어 붙인 글자라
    # **인덱스를 탈 수가 없다** — 실측 2초가 여기서 나온다.
    #
    # `recipe_ingredient(ingredient, recipe_id, weight)` 는 재료 하나가 한 줄이라
    # **내 재료가 실제로 든 줄만** 훑는다. 분모는 `recipes.ing_weight_total` 에
    # 미리 넣어 뒀다. (`scripts/build_ingredient_index.py` 가 만든다)
    #
    #   실측 (재료 14개)      목록 1,996ms -> 593ms (3.4배)
    #                         COUNT 1,830ms -> 472ms (3.9배)
    #   매칭률은 42,127건 전부 같았다 — 다른 것 0건.
    #
    # LEFT JOIN 인 이유: 내 재료가 하나도 안 든 레시피도 매칭률 0%로 남아야
    # 한다. 안쪽이 recipe_id 로 묶여 있어 레시피당 최대 한 줄이라, 조인해도
    # 건수는 늘지 않는다.
    #
    # 역색인 표가 아직 없으면(처음 배포 등) 예전 식으로 간다.
    from_sql = "recipes"
    use_index = bool(my_ingredients) and need_match_rate and _ingredient_index_ready(cursor)

    # `core_ingredients`(쿡 AI, `per_dish` 와 함께) — 양념을 뺀 주재료로만 줄을 세운다. 소금·간장·마늘은 거의 모든 글에 들어 있어
    # 그것까지 세면 색인 36만 줄을 훑느라 2.3초가 걸렸고(재료 52개), 고르는 기준으로도 맞지 않는다. 보여 줄 매칭률은 뽑힌 글만 아래에서 다시 센다.
    core_ingredients = [i.strip() for i in request.args.get('core_ingredients', '').split(',') if i.strip()]
    exact_rate_for = []
    if use_index and core_ingredients and request.args.get('per_dish', type=int):
        exact_rate_for, my_ingredients = my_ingredients, expand_owned(core_ingredients)

    if use_index:
        marks = ",".join(["%s"] * len(my_ingredients))
        from_sql = (
            "recipes LEFT JOIN ("
            " SELECT recipe_id, SUM(weight) AS matched, COUNT(*) AS matched_cnt FROM recipe_ingredient"
            f" WHERE ingredient IN ({marks}) GROUP BY recipe_id"
            ") mi ON mi.recipe_id = recipes.id"
        )
        match_rate_expr = (
            "CASE WHEN recipes.ing_weight_total IS NULL OR recipes.ing_weight_total <= 0 "
            "THEN 0 ELSE ROUND(COALESCE(mi.matched, 0) / recipes.ing_weight_total * 100) END"
        )
        # 이 파라미터는 FROM 절(조인 안쪽)에 들어간다. SELECT 절에는 파라미터가
        # 없으므로 예전과 같은 자리 — WHERE 파라미터 **앞** — 에 오면 된다.
        match_rate_params = [ing.replace(" ", "") for ing in my_ingredients]

    elif my_ingredients and need_match_rate:
        # 성능 최적화: 모든 재료를 REGEXP로 묶어서 한 번의 정규식 검색으로 처리
        # 각 재료마다 FIND_IN_SET을 반복하지 않고, 하나의 REGEXP 패턴으로 모든 재료를 한 번에 검색
        # 정확한 단어 매칭을 위해 쉼표로 감싸서 검색
        normalized_ingredients = "CONCAT(',', REPLACE(used_ingredients,' ',''), ',')"
        
        # 모든 재료를 OR로 묶은 정규식 패턴 생성 (예: ,(재료1|재료2|재료3),)
        # 이스케이프가 필요한 특수문자 처리
        escaped_ingredients = [ing.replace('\\', '\\\\').replace('|', '\\|').replace('(', '\\(').replace(')', '\\)').replace('[', '\\[').replace(']', '\\]').replace('.', '\\.') for ing in my_ingredients]
        regex_pattern = ',' + '|'.join(escaped_ingredients) + ','
        
        # REGEXP로 한 번에 모든 재료를 검색하고, 매칭된 개수를 계산
        # REGEXP_REPLACE나 LENGTH를 사용하여 매칭 개수 계산
        # MySQL 8.0+에서는 REGEXP_REPLACE를 사용할 수 있지만, 호환성을 위해 다른 방법 사용
        # 대신 각 재료가 매칭되면 1씩 더하는 방식 사용
        # 하지만 이렇게 하면 여전히 반복이 발생하므로, 더 효율적인 방법 사용
        
        # 방법: REGEXP로 매칭 여부를 확인하고, 매칭된 재료 개수를 계산
        # REGEXP로 매칭되면 최소 1개 이상 매칭된 것이므로, 개별 계산 필요
        # 실제로는 각 재료를 체크해야 하므로, REGEXP로 필터링 후 개별 계산
        
        # 최적화: REGEXP로 한 번 필터링한 후, 매칭된 재료만 개별 계산
        # 하지만 이는 서브쿼리가 필요하므로 복잡함
        
        # 실용적인 최적화: 모든 재료를 하나의 정규식으로 묶어서 매칭 여부 확인
        # 매칭 개수는 여전히 각 재료를 체크해야 하므로, 최적화된 FIND_IN_SET 사용
        # 또는 LENGTH와 REPLACE를 사용하여 매칭 개수 계산
        
        # 가장 효율적인 방법: 모든 재료를 OR 조건으로 묶어서 한 번의 REGEXP 검색
        # 매칭 개수는 REGEXP로 매칭된 후, 각 재료를 개별적으로 체크 (하지만 이미 필터링된 결과에 대해서만)
        
        # 실용적 접근: REGEXP로 전체 매칭 여부를 확인하고, 매칭된 경우에만 개별 계산
        # 하지만 이는 복잡하므로, 더 간단한 방법 사용
        
        # 최종 방법: 모든 재료를 하나의 문자열로 합쳐서 한 번의 LIKE 검색
        # 하지만 이는 정확도가 떨어지므로, REGEXP 사용
        
        # REGEXP를 사용한 최적화된 방법
        # 모든 재료를 OR로 묶은 정규식 패턴으로 한 번에 검색
        match_conditions = []
        for ing in my_ingredients:
            # 정확한 단어 매칭을 위해 쉼표로 감싸서 검색
            match_conditions.append(f"{normalized_ingredients} LIKE CONCAT('%,', %s, ',%')")
        
        # 모든 조건을 OR로 묶어서 한 번에 처리
        # 하지만 여전히 각 재료마다 LIKE를 반복하므로, REGEXP 사용
        regex_escaped = [ing.replace('\\', '\\\\').replace('|', '\\|').replace('(', '\\(').replace(')', '\\)').replace('[', '\\[').replace(']', '\\]').replace('.', '\\.') for ing in my_ingredients]
        regex_pattern_param = ',' + '|'.join(regex_escaped) + ','
        
        # REGEXP로 매칭 여부 확인 (한 번의 검색)
        # 매칭 개수는 여전히 각 재료를 체크해야 하므로, 최적화된 방법 사용
        # REGEXP로 매칭되면 최소 1개 이상 매칭된 것이므로, 개별 계산 필요
        
        # 실용적인 최적화: REGEXP로 전체 매칭 여부를 확인하고, 매칭된 경우에만 개별 계산
        # 하지만 이는 복잡하므로, 더 간단한 방법 사용
        
        # 최적화: REGEXP로 한 번에 모든 재료를 검색하고, 매칭된 경우에만 개별 계산
        # 이렇게 하면 매칭되지 않은 레시피는 개별 체크를 생략하여 성능 향상
        # 정규식 패턴: ,(재료1|재료2|재료3), 형태로 모든 재료를 OR 조건으로 묶음
        regex_pattern_param = ',' + '|'.join(escaped_ingredients) + ','
        
        # REGEXP로 한 번에 모든 재료를 검색 (매칭 여부만 확인)
        # 매칭 개수는 REGEXP로 매칭된 경우에만 각 재료를 개별적으로 체크
        # 매칭되지 않은 레시피는 개별 체크를 생략하여 성능 향상
        # 재료마다 가중치를 다르게 준다: 조미료는 SEASONING_WEIGHT, 나머지는 CORE_WEIGHT
        match_count_parts = [
            f"(CASE WHEN FIND_IN_SET(%s, REPLACE(used_ingredients,' ','')) > 0 "
            f"THEN {SEASONING_WEIGHT if ing in SEASONING_INGREDIENTS else CORE_WEIGHT} ELSE 0 END)"
            for ing in my_ingredients
        ]
        match_count_expr = f"""
            CASE
                WHEN {normalized_ingredients} REGEXP %s THEN ({' + '.join(match_count_parts)})
                ELSE 0
            END
        """

        # REGEXP 패턴을 첫 번째 파라미터로 추가, 그 다음 재료들 추가
        match_rate_params = [regex_pattern_param] + my_ingredients.copy()

        # weighted_total_ing_expr(가중치 적용 분모)는 used_ingredients가 있으면
        # SEASONING_WEIGHT > 0 이라 항상 0보다 크다 — "0인지" 재확인 대신 이미 계산해
        # 둔 total_ing_expr의 0/공백 체크를 그대로 재사용해서, 무거운 조미료 제외
        # 문자열(weighted_total_ing_expr 안의 REPLACE 체인)을 한 번만 평가한다.
        match_rate_expr = f"CASE WHEN used_ingredients IS NULL OR used_ingredients='' THEN 0 ELSE ROUND(({match_count_expr})/({weighted_total_ing_expr})*100) END"
    else:
        # match_rate가 필요 없을 때는 계산 생략하여 성능 향상
        match_rate_expr = "0"
        match_rate_params = []

    lack_filter = max_lack is not None and (use_index or not my_ingredients)
    if lack_filter:
        have = "COALESCE(mi.matched_cnt, 0)" if use_index else "0"
        where_sql += f" AND (({total_ing_expr}) - {have}) <= {int(max_lack)}"

    # ORDER BY
    extra_select = ""
    select_params = []      # SELECT 절에 들어가는 값 — 맨 앞에 온다
    if sort_by == 'match_rate':
        # 예전엔 `match_rate DESC` 하나뿐이었다. 같은 매칭률끼리는 정해진 순서가 없어 DB 저장 순서대로
        # 잘려 나가 날마다 같은 레시피만 위에 왔다(2026-10-08 지적).
        # 그다음엔 10% 구간(90~100% 한 구간) → 최근 7일 먼저 → 날짜별 순서로 바꿨는데, 「재료매칭순인데
        # 96% 가 100% 보다 위」·「여전히 같은 게 위」라는 지적(2026-10-08)을 받아 지금 규칙으로:
        #   1) **정확한 매칭률** 높은 순
        #   2) 같은 매칭률 안에서는 `shuffle_seed` 로 섞은 순서 — 화면이 새로 받을 때마다(앱을 새로
        #      열거나 새로고침) 새 seed 를 보내 매번 다르게 나오고, 같은 seed 로 받는 다음 페이지와는
        #      순서가 이어진다. seed 가 없으면(예전 앱) 날짜.
        # 프론트 `compareByMatchRateThenLatest` 가 같은 규칙(매칭률·day_key)으로 다시 정렬한다.
        # seed 는 int 로 바꾼 숫자만 SQL 에 넣으므로 안전하다.
        shuffle_seed = request.args.get('shuffle_seed', type=int)
        if shuffle_seed is None:
            shuffle_seed = int((datetime.utcnow() + timedelta(hours=9)).strftime('%Y%m%d'))  # KST 고정 +9
        extra_select = (
            ", (recipes.collected_at >= NOW() - INTERVAL 7 DAY) AS is_new"
            f", CRC32(CONCAT(recipes.id, ':', {abs(shuffle_seed)})) AS day_key"
        )
        order_by = "match_rate DESC, day_key, recipes.id DESC"
        # 검색했을 때는 **그 요리 먼저** — 요리 이름 > 제목 > 재료 칸. 「파스타」를 찾는데 재료 칸에 파스타가 든 감바스가 맨 위였다(2026-12-30).
        if title_hit_sql:
            extra_select += f", {title_hit_sql} AS title_hit"
            select_params += title_hit_params
            order_by = "title_hit DESC, " + order_by
        # 임박순 — 임박 재료를 많이 쓰는 것 먼저. 화면이 받아 온 것 안에서만 세우면 뒤쪽에 있는 더 좋은 것이 안 보인다.
        if expiry_conditions and request.args.get('expiry_first') == '1':
            extra_select += f", ({' + '.join(expiry_conditions)}) AS expiry_hit"
            select_params += expiry_rank_params
            order_by = "expiry_hit DESC, " + order_by
    elif sort_by == 'date':
        order_by = "post_time DESC, recipes.id DESC"  # 같은 시각이 여럿이면 쪽마다 순서가 달라져 겹치거나 빠졌다
    elif sort_by == 'popular':
        # "좋아요순/댓글순/조회수순" 을 없애고 이거 하나로 합쳤다(2026-09-13).
        #
        # 좋아요·댓글·조회수는 전부 **누적값**이라, 그냥 큰 순으로 세우면
        # 오래전에(게시일 기준) 올라와 반응을 쌓을 시간이 훨씬 길었던 글이
        # 항상 이긴다 — 실제로 2021년 유튜브 영상이 2025년까지 4년 동안
        # 쌓은 조회수 8,800만 건이 부동의 1위였다(실사용 지적).
        #
        # 그래서 "게시일부터 수집일까지 경과일" 로 나눠 **하루 평균 반응**으로
        # 줄을 세운다. `collected_at`(수집 시각) 기준인 이유: 우리가 가진
        # 좋아요·댓글·조회수 숫자는 지금 이 순간의 값이 아니라 **수집한 그
        # 순간에 멈춰 있는 스냅샷**이다. `NOW()` 로 나누면 그 스냅샷 이후로도
        # 시간이 계속 흐른 것처럼 계산돼 값이 실제보다 훨씬 작게 나온다.
        # 가중치(1.0/2.0/0.5)는 요즘인기 화면(위쪽 `get_popular_recipes`)과
        # 맞춘다 — 앱 안에서 "인기" 의 기준이 두 가지면 안 된다.
        order_by = (
            "(1.0*COALESCE(likes,0) + 2.0*COALESCE(comments,0) + 0.5*COALESCE(hits,0)) "
            "/ GREATEST(DATEDIFF(collected_at, post_time), 1) DESC, recipes.id DESC"
        )
    else:
        order_by = "post_time DESC, recipes.id DESC"  # 같은 시각이 여럿이면 쪽마다 순서가 달라져 겹치거나 빠졌다

    # 쿡 AI 가 후보를 **매칭률순으로 뽑고 나서** 인기순으로 다시 세울 수 있게, 요청이 원하면 인기 점수를 열로 같이 준다(`with_popularity=1`).
    # 식은 위 인기순과 같다. 정렬만 바꿨는데 후보 자체가 달라지지 않게 하려는 것이다(2026-12-19).
    if request.args.get('with_popularity') == '1':
        extra_select += (
            ", (1.0*COALESCE(likes,0) + 2.0*COALESCE(comments,0) + 0.5*COALESCE(hits,0))"
            " / GREATEST(DATEDIFF(collected_at, post_time), 1) AS popularity"
        )

    if dish_names:
        extra_select += f", {dish_name_sql} AS is_idea"
        select_params += [dish_name_pattern]

    # COUNT 쿼리 최적화: match_rate 필터가 없으면 간단한 COUNT만 실행
    # match_rate 필터가 있을 때만 서브쿼리 사용
    #
    # 추가 최적화: 프론트(RecipeList.tsx)는 1페이지만 total을 실제로 쓰고
    # 백그라운드로 이어받는 2페이지 이후는 total을 아예 무시한다(같은 필터
    # 조건이라 1페이지에서 이미 받았으므로). 그런데도 이 COUNT 서브쿼리는
    # match_rate 계산식을 전체 매칭 행에 대해 다시 실행하는 무거운 연산이라,
    # 페이지마다 매번 다시 돌리면 "페이지가 늘어날수록 다음 페이지가 점점
    # 느려진다" — 매 요청이 거의 전체 재계산과 맞먹는 비용을 다시 치르기
    # 때문. page>1이면 이 무거운 COUNT를 건너뛰고 이전에 이미 받은 total을
    # 그대로 쓰게 한다(0으로 반환 — 프론트가 어차피 안 씀).
    count_start = time.time()

    if page > 1 or request.args.get('skip_total') == '1':  # 쿡 AI 는 몇 건인지 안 쓴다 — 전체를 한 번 더 훑지 않는다
        total = 0
        count_time = time.time() - count_start
        print(f"[필터링] COUNT 쿼리 생략(page={page} > 1, 프론트가 total을 안 씀)")
    elif match_rate_min is not None or match_rate_max is not None or lack_filter:
        # **match_rate 로 걸러낼 때만** 서브쿼리를 쓴다.
        #
        # 예전 조건에는 `or need_match_rate` 가 붙어 있었다. 그런데
        # `need_match_rate` 는 "결과에 매칭률을 실어 달라" 는 뜻이지 **몇 건인지가
        # 달라진다는 뜻이 아니다.** 매칭률 하한·상한이 없으면 세는 결과는
        # `WHERE` 만으로 정해지므로, 매칭률을 다시 계산할 이유가 없다.
        #
        # 그 한 줄 때문에 1페이지에서 **같은 전체 스캔이 두 번** 돌았다.
        # 스캔 한 번이 레시피 45,000행마다 FIND_IN_SET 20번 + REGEXP + REPLACE
        # 사슬을 평가한다 — 실측 2.4~2.7초 중 절반이 아무도 안 쓰는 COUNT 였다.
        count_params = match_rate_params + base_params
        count_sql = f"""
          SELECT COUNT(*) AS total 
          FROM (
            SELECT {match_rate_expr} AS match_rate
            FROM {from_sql}
            WHERE {where_sql}
        """
        
        # HAVING 절 추가 (match_rate 필터) - 서브쿼리 안에 추가
        if match_rate_min is not None or match_rate_max is not None:
            having_clauses = []
            if match_rate_min is not None:
                having_clauses.append("match_rate >= %s")
                count_params = count_params + [match_rate_min]
            if match_rate_max is not None:
                having_clauses.append("match_rate <= %s")
                count_params = count_params + [match_rate_max]
            if having_clauses:
                count_sql += " HAVING " + " AND ".join(having_clauses)
        
        count_sql += " ) AS subquery"
        cursor.execute(count_sql, count_params)
    else:
        # match_rate 계산이 필요 없으면 간단한 COUNT만 실행 (훨씬 빠름)
        count_sql = f"SELECT COUNT(*) AS total FROM recipes WHERE {where_sql}"
        cursor.execute(count_sql, base_params)

    if page <= 1 and request.args.get('skip_total') != '1':
        total = cursor.fetchone()['total']
        count_time = time.time() - count_start
        print(f"[필터링] COUNT 쿼리 실행 시간: {count_time:.3f}초, 필터링된 전체 개수 (total): {total}")

    # 메인 쿼리 최적화: content는 큰 TEXT 컬럼이므로 선택적으로 가져오기
    # 프론트엔드에서 content를 사용하는지 확인 필요 (일단 제외하여 성능 향상)
    # 필요하면 별도 API로 가져오거나, 페이징된 결과에만 포함
    select_cols = "recipes.id, title, thumbnail, platform, likes, comments, hits, post_time, used_ingredients, link, recipe_name"
    per_dish = request.args.get('per_dish', type=int)
    if per_dish:
        # 줄 세우는 데 드는 값만 먼저 고르고, 긴 글자 칸은 아래에서 뽑힌 것만 따로 읽는다(4만 건의 제목·재료를 들고 정렬하면 느리다)
        select_cols = ("recipes.id, likes, comments, hits, post_time, collected_at,"
                       " LEFT(REPLACE(COALESCE(NULLIF(recipe_name, ''), title), ' ', ''), 40) AS dish")
    # content는 제외하여 네트워크 전송량과 메모리 사용량 감소
    main_sql = f"""
      SELECT {select_cols},
             {match_rate_expr} AS match_rate{extra_select}
      FROM {from_sql}
      WHERE {where_sql}
    """
    # 파라미터 순서: 재료 파라미터(match_rate 계산용) → WHERE 절 파라미터(키워드 등)
    # match_rate 계산식이 SELECT 절에 먼저 나오므로, 재료 파라미터가 먼저 와야 함
    main_params = select_params + match_rate_params + base_params
    
    # HAVING 절 추가 (match_rate 필터)
    if match_rate_min is not None or match_rate_max is not None:
        having_clauses = []
        if match_rate_min is not None:
            having_clauses.append("match_rate >= %s")
            main_params = main_params + [match_rate_min]
        if match_rate_max is not None:
            having_clauses.append("match_rate <= %s")
            main_params = main_params + [match_rate_max]
        if having_clauses:
            main_sql += " HAVING " + " AND ".join(having_clauses)
    
    # `per_dish=2` — 요리 이름이 같은 글은 순서가 앞선 것부터 그 수만큼만(쿡 AI, 2026-12-30).
    # 매칭률순 앞 60건 중 42건이 「소고기무국」이라, AI 가 아무리 잘 골라도 같은 국만 여러 개 나왔다.
    if per_dish:
        outer_order = order_by.replace('recipes.id', 'id')
        main_sql = (f"SELECT * FROM (SELECT q.*, ROW_NUMBER() OVER (PARTITION BY dish ORDER BY {outer_order}) AS dish_no"
                    f" FROM ({main_sql}) q) d WHERE dish_no <= {int(per_dish)} ORDER BY {outer_order} LIMIT %s OFFSET %s")
    else:
        main_sql += f" ORDER BY {order_by} LIMIT %s OFFSET %s"
    main_params = main_params + [size, offset]
    
    # 쿼리 실행 시간 측정 (성능 모니터링)
    query_start = time.time()
    
    cursor.execute(main_sql, main_params)
    rows = cursor.fetchall()
    if per_dish and rows:
        ids = [row['id'] for row in rows]
        cursor.execute("SELECT id, title, thumbnail, platform, used_ingredients, link, recipe_name FROM recipes"
                       f" WHERE id IN ({','.join(['%s'] * len(ids))})", ids)
        texts = {row['id']: row for row in cursor.fetchall()}
        if exact_rate_for:
            cursor.execute("SELECT r.id, ROUND(COALESCE(SUM(i.weight), 0) / r.ing_weight_total * 100) AS rate FROM recipes r"
                           f" LEFT JOIN recipe_ingredient i ON i.recipe_id = r.id AND i.ingredient IN ({','.join(['%s'] * len(exact_rate_for))})"
                           f" WHERE r.id IN ({','.join(['%s'] * len(ids))}) AND r.ing_weight_total > 0 GROUP BY r.id, r.ing_weight_total",
                           [x.replace(' ', '') for x in exact_rate_for] + ids)
            rates = {row['id']: row['rate'] for row in cursor.fetchall()}
            for row in rows:
                row['match_rate'] = rates.get(row['id'], 0)
        rows = [{**{k: v for k, v in row.items() if k not in ('collected_at', 'dish', 'dish_no')}, **texts[row['id']]}
                for row in rows if row['id'] in texts]
    query_time = time.time() - query_start
    print(f"[필터링] 메인 쿼리 실행 시간: {query_time:.3f}초, 결과 개수: {len(rows)}")

    db.close()
    # corrected_keyword: 검색어가 어디에도 없어 비슷한 이름으로 고쳐 찾았을 때만(댄장찌개 → 된장찌개)
    return jsonify({"recipes": rows, "total": total, "page": page, "size": size, "corrected_keyword": corrected_keyword})


def search_via_filter_route(params):
    """쿡 픽이 **냉장고요리와 같은 검색**을 쓰게 하는 다리(2026-12-18).

    쿡 픽은 따로 SQL 을 갖고 있어서 냉장고요리가 고친 것(모든 낱말 포함·동의어 사전·비슷한 재료 인정·역색인 매칭률)이
    쿡 픽에는 안 따라갔다. 같은 길로 보내면 한 곳만 고치면 된다. 위 `/api/recipes/filter` 를 요청이 온 것처럼 불러
    돌려받은 줄(row)만 꺼낸다. `params` 는 그 주소의 쿼리 문자열과 같은 이름·값이다.
    """
    with app.test_request_context('/api/recipes/filter', query_string=params):
        resp = get_filtered_recipes()
    # DB 가 막혀 검색이 500 으로 끝났을 때 「결과 0건」으로 읽히면 챗봇이 「조건에 맞는 글을 못 찾았어요」라고 거짓말을 한다(2026-12-18).
    # 실패는 실패로 알린다 — 부르는 쪽(chat_service)이 예전 검색으로 가거나 오류 안내를 한다.
    if getattr(resp, 'status_code', 200) >= 400:
        raise RuntimeError(f'냉장고요리 검색 실패(HTTP {resp.status_code})')
    data = resp.get_json(silent=True) if hasattr(resp, 'get_json') else None
    return (data or {}).get('recipes') or []

# =====================
# 소셜 로그인 설정
# =====================

# OAuth 클라이언트 ID 및 시크릿 (환경변수에서 가져오기)
GOOGLE_CLIENT_ID = os.getenv('GOOGLE_CLIENT_ID', '')
GOOGLE_CLIENT_SECRET = os.getenv('GOOGLE_CLIENT_SECRET', '')
KAKAO_CLIENT_ID = os.getenv('KAKAO_CLIENT_ID', '')
KAKAO_CLIENT_SECRET = os.getenv('KAKAO_CLIENT_SECRET', '')
NAVER_CLIENT_ID = os.getenv('NAVER_CLIENT_ID', '')
NAVER_CLIENT_SECRET = os.getenv('NAVER_CLIENT_SECRET', '')

# 환경변수 로드 확인 (디버깅용)
print(f"[OAuth 환경변수 확인] GOOGLE_CLIENT_ID: {'SET (' + str(len(GOOGLE_CLIENT_ID)) + ' chars)' if GOOGLE_CLIENT_ID else 'NOT SET'}")
print(f"[OAuth 환경변수 확인] KAKAO_CLIENT_ID: {'SET (' + str(len(KAKAO_CLIENT_ID)) + ' chars)' if KAKAO_CLIENT_ID else 'NOT SET'}")
print(f"[OAuth 환경변수 확인] NAVER_CLIENT_ID: {'SET (' + str(len(NAVER_CLIENT_ID)) + ' chars)' if NAVER_CLIENT_ID else 'NOT SET'}")
print(f"[OAuth 환경변수 확인] FRONTEND_URL: {os.getenv('FRONTEND_URL', 'NOT SET')}")
print(f"[OAuth 환경변수 확인] BACKEND_URL: {os.getenv('BACKEND_URL', 'NOT SET')}")

# 프론트엔드 URL (콜백용)
FRONTEND_URL = os.getenv('FRONTEND_URL', 'http://localhost:5178')
# 백엔드 URL (OAuth 콜백용)
BACKEND_URL = os.getenv('BACKEND_URL', 'http://localhost:5000')

# 요리 캘린더 절약액 추정의 기본 "한 끼당 절약액"(원). households/users의
# savings_per_meal이 NULL(직접 설정 안 함)일 때만 이 기본값을 쓴다.
ESTIMATED_SAVINGS_PER_MEAL_DEFAULT = 8000

# JWT 서명 키가 없으면 app.secret_key(기동할 때마다 새로 만드는 난수)로 떨어진다.
# 이 경우 서버를 재시작하는 순간 **이미 발급한 토큰이 전부 무효**가 되는데,
# 프론트는 토큰을 서버에 확인하지 않고 payload 만 읽어 쓰기 때문에
# 화면에는 여전히 로그인 상태로 보이고, 인증이 필요한 동작에서만
# "유효하지 않은 토큰입니다" 가 뜬다. 원인을 찾기 매우 어려운 형태라 기동 시 경고한다.
if not os.getenv('JWT_SECRET_KEY'):
    print('[경고] JWT_SECRET_KEY 가 설정되지 않았습니다. '
          '서버를 재시작하면 발급된 로그인 토큰이 모두 무효가 됩니다.')


def generate_jwt_token(user_id, email, nickname, provider=None):
    """JWT 토큰 생성"""
    payload = {
        'user_id': user_id,
        'email': email,
        'nickname': nickname,
        'exp': datetime.utcnow() + timedelta(days=30),
        'iat': datetime.utcnow()
    }
    if provider:
        payload['provider'] = provider
    secret_key = os.getenv('JWT_SECRET_KEY', app.secret_key)
    return jwt.encode(payload, secret_key, algorithm='HS256')

def verify_jwt_token(token):
    """JWT 토큰 검증"""
    try:
        secret_key = os.getenv('JWT_SECRET_KEY', app.secret_key)
        payload = jwt.decode(token, secret_key, algorithms=['HS256'])
        return payload
    except jwt.ExpiredSignatureError:
        return None
    except jwt.InvalidTokenError:
        return None

@_once_per_process
def ensure_users_table():
    """users 테이블이 없으면 생성하고, password 필드가 없으면 추가"""
    db = get_db()
    cursor = db.cursor()
    
    try:
        # 테이블 생성
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) NOT NULL,
                nickname VARCHAR(255) NOT NULL,
                provider VARCHAR(50) NOT NULL,
                provider_id VARCHAR(255) NOT NULL,
                password VARCHAR(255) NULL,
                deleted_at DATETIME NULL,
                created_at DATETIME NOT NULL,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY unique_provider_user (email, provider),
                INDEX idx_provider_id (provider, provider_id),
                INDEX idx_deleted_at (deleted_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        db.commit()
        
        # 기본 재료를 한 번이라도 넣어 준 계정인지 (기존 테이블 마이그레이션)
        #
        # 왜 서버에 두나: 예전엔 이 표시를 브라우저 localStorage 에만 뒀다. 그래서
        # 재료를 전부 지운 뒤 **앱을 지우거나 캐시를 비우면 표시도 함께 사라져**,
        # 다시 들어올 때 기본 재료가 되살아났다(실제로 그렇게 보고됨).
        # 계정에 딸린 사실이므로 계정과 함께 남아야 한다.
        try:
            cursor.execute(
                "ALTER TABLE users ADD COLUMN fridge_seeded TINYINT(1) NOT NULL DEFAULT 0"
            )
            db.commit()
        except Exception:
            pass  # 이미 있으면 무시

        # password 필드가 없으면 추가 (기존 테이블 마이그레이션)
        try:
            cursor.execute("ALTER TABLE users ADD COLUMN password VARCHAR(255) NULL")
            db.commit()
        except Exception as e:
            # 필드가 이미 존재하면 무시
            if 'Duplicate column name' not in str(e):
                print(f"Error adding password column: {e}")
            db.rollback()
        
        # deleted_at 필드가 없으면 추가 (기존 테이블 마이그레이션)
        try:
            cursor.execute("ALTER TABLE users ADD COLUMN deleted_at DATETIME NULL")
            cursor.execute("ALTER TABLE users ADD INDEX idx_deleted_at (deleted_at)")
            db.commit()
        except Exception as e:
            # 필드가 이미 존재하면 무시
            if 'Duplicate column name' not in str(e):
                print(f"Error adding deleted_at column: {e}")
            db.rollback()
    except Exception as e:
        db.rollback()
        print(f"Error creating users table: {e}")
        return False  # 실패는 기억하지 않는다 — 다음 요청이 다시 해 본다
    finally:
        db.close()

def _log_auth_event(user_id, name, provider=None):
    """가입(signup)·로그인(login)을 화면 기록(user_events)에 남긴다 — 어드민 「사람별 활동」용(2026-10-20).

    이름은 예전부터 허용 목록에 있었지만 남기는 코드가 한 곳도 없어서 가입·로그인이 기록에 하나도 없었다.
    기록 실패가 로그인·가입을 막으면 안 되므로 예외는 삼킨다.
    """
    try:
        import user_events
        user_events.log_action(get_db, user_id, name, (provider or None))
    except Exception as e:  # noqa: BLE001
        print(f"[events] {name} 기록 실패(무시): {e}", flush=True)


def grant_new_user_credits(user_id, email=None, provider=None, provider_id=None):
    """새로 만든 계정에 가입 크레딧을 준다.

    **한 사람에게 한 번만** 준다. 탈퇴하고 다시 가입하거나 이메일만 바꿔
    가입하면 지문(소셜 provider_id / 이메일 / 기기)이 걸려 다시 안 준다.

    지급이 실패해도 가입 자체는 성공시킨다 — 크레딧 때문에 로그인이 막히면
    본말이 전도된다.
    """
    _log_auth_event(user_id, 'signup', provider)  # 새 계정을 만든 모든 길(소셜·이메일)이 여기를 지난다
    try:
        import usage_quota

        device_id = None
        try:
            _, device_id = usage_quota.caller_identity()
        except Exception:  # noqa: BLE001
            pass  # 요청 밖에서 불릴 수도 있다
        given, why = usage_quota.grant_signup(
            get_db, user_id, email=email, provider=provider,
            provider_id=provider_id, device_id=device_id,
        )
        print(f"[크레딧] 가입 지급 user_id={user_id}: {why}", flush=True)
    except Exception as e:  # noqa: BLE001
        print(f"[크레딧] 가입 지급 실패(무시) user_id={user_id}: {e}", flush=True)


def get_or_create_user(email, nickname, provider, provider_id, email_verified=False):
    """사용자 조회 또는 생성 (탈퇴한 사용자 제외)

    같은 이메일이면 **로그인 수단이 달라도 같은 계정**으로 들어간다.
    예전에는 유니크 키가 `(email, provider)` 라 네이버로 로그인한 계정과 그
    이메일로 직접 가입한 계정이 서로 다른 냉장고를 갖게 됐다 — 사용자가
    예상하지 못하는 동작이었다. 이미 갈라진 것은
    `scripts/merge_duplicate_accounts.py` 로 합쳤다.
    """
    # 테이블이 없으면 생성
    ensure_users_table()
    
    db = get_db()
    cursor = db.cursor()
    
    try:
        # 기존 사용자 조회 (탈퇴하지 않은 사용자만)
        cursor.execute(
            "SELECT id, email, nickname FROM users WHERE email = %s AND provider = %s AND deleted_at IS NULL",
            (email, provider)
        )
        user = cursor.fetchone()
        
        if user:
            db.commit()
            return user

        # 같은 이메일의 **다른 로그인 수단** 계정이 이미 있으면 그리로 들어간다.
        #
        # ⚠️ `email_verified` 일 때만 한다. 여기서 "확인됐다"는 **그 제공자가
        # 이메일 소유를 확인해 줬다**는 뜻이다. 확인 안 된 이메일로 계정을 연결해
        # 주면, 남의 이메일을 적어 둔 계정으로 로그인해 그 사람의 계정에 들어갈
        # 수 있다. 판단은 각 로그인 콜백이 한다:
        #   구글  — userinfo 의 verified_email (없으면 참으로 본다)
        #   네이버 — 이메일을 실제로 받았을 때만 (없으면 아이디로 만들어 내는데,
        #           그건 진짜 이메일이 아니라 연결하면 안 된다)
        #   카카오 — kakao_account.is_email_verified (이메일이 선택 항목이라 미확인 가능)
        if email_verified:
            cursor.execute(
                "SELECT id, email, nickname, provider FROM users "
                "WHERE email = %s AND provider <> %s AND deleted_at IS NULL "
                "ORDER BY created_at LIMIT 1",
                (email, provider)
            )
            linked = cursor.fetchone()
            if linked:
                db.commit()
                print(f"[로그인] {provider} 로 들어왔지만 같은 이메일의 기존 계정으로 연결: "
                      f"id={linked['id']} (원래 {linked['provider']})")
                return {'id': linked['id'], 'email': linked['email'], 'nickname': linked['nickname']}

        # 탈퇴한 사용자가 있는지 확인
        cursor.execute(
            "SELECT id, email, nickname FROM users WHERE email = %s AND provider = %s AND deleted_at IS NOT NULL",
            (email, provider)
        )
        deleted_user = cursor.fetchone()
        
        if deleted_user:
            # 탈퇴한 사용자가 같은 이메일을 붙들고 있으면 새 계정을 만들 수 없다.
            #
            # 유니크 키가 `unique_provider_user (email, provider)` 뿐이라
            # deleted_at 을 구분하지 않기 때문이다. 예전 코드는 여기서 그냥
            # INSERT 를 해서 재가입할 때마다
            #   (1062, "Duplicate entry '...-kakao' for key 'users.unique_provider_user'")
            # 로 로그인 자체가 막혔다.
            #
            # 그래서 탈퇴 행의 email 을 비켜 놓아 자리를 비운 뒤 새 계정을 만든다.
            # 탈퇴 행은 그대로 남으므로 그 계정에 딸린 데이터(재료·즐겨찾기 등)는
            # 새 계정에 딸려 오지 않는다 — "탈퇴했으면 새로 시작" 이라는 뜻.
            # 로컬(이메일) 가입도 같은 정책이다 (/api/auth/signup).
            # id 를 접두어에 넣어 같은 이메일이 여러 번 탈퇴해도 서로 부딪히지 않는다.
            released_email = f"deleted+{deleted_user['id']}+{email}"[:255]
            cursor.execute(
                "UPDATE users SET email = %s, updated_at = NOW() WHERE id = %s",
                (released_email, deleted_user['id'])
            )
            cursor.execute(
                "INSERT INTO users (email, nickname, provider, provider_id, created_at) VALUES (%s, %s, %s, %s, NOW())",
                (email, nickname, provider, provider_id)
            )
            user_id = cursor.lastrowid
            db.commit()
            print(f"[로그인] 탈퇴 계정(id={deleted_user['id']}) 이메일을 비우고 새 계정 생성: id={user_id}")
            grant_new_user_credits(user_id, email, provider, provider_id)

            return {
                'id': user_id,
                'email': email,
                'nickname': nickname
            }
        
        # 새 사용자 생성
        cursor.execute(
            "INSERT INTO users (email, nickname, provider, provider_id, created_at) VALUES (%s, %s, %s, %s, NOW())",
            (email, nickname, provider, provider_id)
        )
        user_id = cursor.lastrowid
        db.commit()
        grant_new_user_credits(user_id, email, provider, provider_id)
        
        return {
            'id': user_id,
            'email': email,
            'nickname': nickname
        }
    except Exception as e:
        db.rollback()
        raise e
    finally:
        db.close()

# =====================
# 네이티브 앱(Capacitor) 소셜 로그인
# =====================
#
# 웹은 콜백 끝에서 `FRONTEND_URL/auth/success?token=...` 으로 돌려보내지만, 앱은
# 화면이 인터넷 주소가 아니라서(https://localhost 등) 거기로 갈 수 없다. 그래서
# 앱은 **시스템 브라우저**(안드로이드 Custom Tabs / iOS SFSafariViewController)로
# 기존 웹 로그인 주소(`/api/auth/<provider>`)를 그대로 열고, 끝나면 앱 전용
# 스킴(`com.cookmatch.app://auth?code=...`)으로 돌아온다. 구글·카카오·네이버 콘솔에
# 새로 등록할 것이 없다(콜백 주소는 지금 것 그대로).
#
# 앱 스킴은 다른 앱도 같은 이름으로 가로챌 수 있어서 **로그인 토큰을 직접 싣지 않는다.**
# PKCE 처럼, 앱이 시작할 때 `challenge`(= 비밀값 verifier 의 SHA-256)를 넘기고,
# 돌아올 때는 1회용 짧은 `code` 만 싣는다. 앱이 `verifier` 와 함께 code 를 서버에
# 내야(`/api/auth/native/exchange`) 진짜 토큰을 받으므로, code 만 가로채서는 쓸 수 없다.

NATIVE_APP_SCHEME = 'com.cookmatch.app'
NATIVE_CODE_TTL_SECONDS = 120
_NATIVE_CHALLENGE_RE = re.compile(r'^[A-Za-z0-9_-]{43}$')  # SHA-256 을 base64url 로 쓴 길이


def _native_code_key():
    # 로그인 토큰과 **다른 키**로 서명한다. 같은 키면 이 code 가 (user_id 만 있으면
    # 통과시키는) 인증 토큰 검증도 통과해, 가로챈 code 하나로 로그인이 되어 버린다.
    return (os.getenv('JWT_SECRET_KEY') or app.secret_key) + ':native-login-code'


def _remember_native_login():
    """로그인 시작 요청이 앱에서 온 것이면 challenge 를 세션에 적어 둔다."""
    challenge = request.args.get('challenge', '')
    if request.args.get('app') == '1' and _NATIVE_CHALLENGE_RE.match(challenge):
        session['oauth_native_challenge'] = challenge
    else:
        session.pop('oauth_native_challenge', None)


def _oauth_success_response(token, user, provider):
    """소셜 로그인 성공 뒤 돌려줄 응답 — 웹이면 프론트로, 앱이면 앱으로 돌아가는 페이지."""
    _log_auth_event((user or {}).get('id') if isinstance(user, dict) else None, 'login', provider)
    challenge = session.pop('oauth_native_challenge', None)
    if not challenge:
        return redirect(f"{FRONTEND_URL}/auth/success?token={token}")

    code = jwt.encode({
        'typ': 'native_login',
        'uid': user['id'],
        'email': user['email'],
        'nickname': user['nickname'],
        'provider': provider,
        'cc': challenge,
        'exp': datetime.utcnow() + timedelta(seconds=NATIVE_CODE_TTL_SECONDS),
    }, _native_code_key(), algorithm='HS256')
    app_url = f"{NATIVE_APP_SCHEME}://auth?code={code}"
    # 302 로 바로 스킴에 보내면 iOS 사파리 뷰가 "주소를 열 수 없음"을 띄우는 경우가
    # 있어서, 자동으로 열어 보고 안 되면 누를 수 있는 버튼이 있는 페이지를 준다.
    safe_url = html_escape(app_url, quote=True)
    page = f"""<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>쿡매치 로그인</title>
<style>
body{{font-family:-apple-system,system-ui,sans-serif;text-align:center;padding:72px 24px;color:#222}}
a{{display:inline-block;margin-top:24px;padding:14px 28px;border-radius:12px;background:#FFD600;color:#000;font-weight:700;text-decoration:none}}
</style></head><body>
<h2>로그인됐어요</h2>
<p>쿡매치 앱으로 돌아가는 중이에요.</p>
<a href="{safe_url}">쿡매치 앱으로 돌아가기</a>
<script>setTimeout(function(){{location.href={json.dumps(app_url)};}},150);</script>
</body></html>"""
    resp = app.response_class(page, mimetype='text/html')
    resp.headers['Cache-Control'] = 'no-store'
    resp.headers['Referrer-Policy'] = 'no-referrer'
    return resp


@app.route('/api/auth/native/exchange', methods=['POST'])
def native_login_exchange():
    """앱이 돌려받은 1회용 code 를 verifier 와 함께 내고 로그인 토큰을 받는다."""
    data = request.get_json(silent=True) or {}
    code = data.get('code') or ''
    verifier = data.get('verifier') or ''
    if not code or not verifier:
        return jsonify({'error': 'code and verifier required'}), 400
    try:
        payload = jwt.decode(code, _native_code_key(), algorithms=['HS256'])
    except jwt.InvalidTokenError:
        return jsonify({'error': 'Invalid or expired code'}), 400
    if payload.get('typ') != 'native_login':
        return jsonify({'error': 'Invalid code'}), 400

    digest = hashlib.sha256(verifier.encode('utf-8')).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b'=').decode('ascii')
    if not hmac.compare_digest(challenge, str(payload.get('cc', ''))):
        return jsonify({'error': 'Invalid verifier'}), 400

    token = generate_jwt_token(
        payload['uid'], payload['email'], payload['nickname'],
        provider=payload.get('provider'),
    )
    return jsonify({'token': token})


# =====================
# Apple 로그인 (iOS 앱 전용)
# =====================
#
# 구글·카카오·네이버처럼 소셜 로그인을 제공하는 iOS 앱은 Sign in with Apple 도 제공해야
# 한다(App Store 심사 가이드라인 4.8). 다른 로그인과 달리 브라우저를 거치지 않고, 앱이
# iOS 의 Apple 로그인 창에서 받은 identity token 을 이 주소로 보낸다. 검증은
# `apple_signin.py`.

@_once_per_process
def ensure_apple_tokens_table():
    """Apple 로그인 사용자의 refresh token 보관 표 — 탈퇴할 때 Apple 에 취소를 요청하려고 둔다."""
    db = get_db()
    try:
        cursor = db.cursor()
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS apple_refresh_tokens (
                user_id INT NOT NULL PRIMARY KEY,
                refresh_token TEXT NOT NULL,
                updated_at DATETIME NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        db.commit()
    finally:
        db.close()


def _save_apple_refresh_token(user_id, authorization_code):
    """로그인 때 받은 1회용 authorization code 를 refresh token 으로 바꿔 저장한다.

    실패해도 로그인은 그대로 진행한다(취소는 탈퇴 때 best-effort)."""
    if not authorization_code or not revocation_configured():
        return
    try:
        refresh_token = exchange_authorization_code(authorization_code)
        ensure_apple_tokens_table()
        db = get_db()
        try:
            cursor = db.cursor()
            cursor.execute(
                "INSERT INTO apple_refresh_tokens (user_id, refresh_token, updated_at) VALUES (%s, %s, NOW()) "
                "ON DUPLICATE KEY UPDATE refresh_token = VALUES(refresh_token), updated_at = NOW()",
                (user_id, refresh_token)
            )
            db.commit()
        finally:
            db.close()
    except Exception as e:
        print(f"[Apple 로그인] refresh token 저장 실패(로그인은 계속): {e}")


def revoke_apple_token_for_user(user_id):
    """탈퇴하는 계정에 Apple refresh token 이 있으면 Apple 에 취소를 요청한다(가이드라인 5.1.1(v)).

    탈퇴 자체를 막지 않도록 어떤 실패도 삼키고 로그만 남긴다. 취소에 실패하면 토큰 행을 남겨
    나중에 수동으로 다시 시도할 수 있게 한다."""
    if not revocation_configured():
        return
    try:
        ensure_apple_tokens_table()
        db = get_db()
        try:
            cursor = db.cursor()
            cursor.execute("SELECT refresh_token FROM apple_refresh_tokens WHERE user_id = %s", (user_id,))
            row = cursor.fetchone()
            if not row:
                return
            if revoke_refresh_token(row['refresh_token']):
                cursor.execute("DELETE FROM apple_refresh_tokens WHERE user_id = %s", (user_id,))
                db.commit()
                print(f"[Apple 로그인] 탈퇴 계정 id={user_id} 의 Apple 토큰을 취소함")
            else:
                print(f"[Apple 로그인] ⚠ 탈퇴 계정 id={user_id} 의 Apple 토큰 취소 실패 — 행을 남겨 둠")
        finally:
            db.close()
    except Exception as e:
        print(f"[Apple 로그인] ⚠ Apple 토큰 취소 중 오류(탈퇴는 계속): {e}")


@app.route('/api/auth/apple/native', methods=['POST'])
def apple_native_login():
    data = request.get_json(silent=True) or {}
    identity_token = data.get('identity_token') or ''
    nonce = data.get('nonce') or ''
    full_name = str(data.get('full_name') or '').strip()
    authorization_code = str(data.get('authorization_code') or '')

    try:
        claims = verify_identity_token(identity_token, nonce)
    except AppleTokenError as e:
        print(f"[Apple 로그인] 토큰 검증 실패: {e}")
        return jsonify({'error': 'Invalid Apple token'}), 401

    sub = claims['sub']
    try:
        ensure_users_table()
        db = get_db()
        try:
            cursor = db.cursor()
            # Apple 은 이메일·이름을 처음 한 번만 확실히 주고, 이메일은 사용자가 숨길 수도
            # 있다. 그래서 두 번째부터는 이메일이 아니라 Apple 의 사용자 고유값(sub)으로 찾는다.
            cursor.execute(
                "SELECT id, email, nickname FROM users "
                "WHERE provider = 'apple' AND provider_id = %s AND deleted_at IS NULL",
                (sub,)
            )
            user = cursor.fetchone()
        finally:
            db.close()

        if not user:
            email = claims['email'] or f"apple_{sub}@apple.com"
            nickname = full_name[:100] or f"애플사용자_{sub[-4:]}"
            user = get_or_create_user(
                email=email,
                nickname=nickname,
                provider='apple',
                provider_id=sub,
                email_verified=bool(claims['email'] and claims['email_verified']),
            )

        _save_apple_refresh_token(user['id'], authorization_code)

        token = generate_jwt_token(user['id'], user['email'], user['nickname'], provider='apple')
        _log_auth_event(user['id'], 'login', 'apple')
        return jsonify({'token': token})
    except Exception as e:
        print(f"[Apple 로그인] 처리 실패: {e}")
        return jsonify({'error': 'Apple login failed'}), 500


# =====================
# 구글 로그인
# =====================

@app.route('/api/auth/google')
def google_login():
    """구글 로그인 시작 - 인증 URL로 리다이렉트"""
    if not GOOGLE_CLIENT_ID:
        return jsonify({'error': 'Google OAuth not configured'}), 500
    
    # CSRF 방지를 위한 state 생성
    state = secrets.token_urlsafe(32)
    session['oauth_state'] = state
    session['oauth_provider'] = 'google'
    _remember_native_login()
    
    redirect_uri = f"{BACKEND_URL}/api/auth/google/callback"
    google_auth_url = (
        f"https://accounts.google.com/o/oauth2/v2/auth?"
        f"client_id={GOOGLE_CLIENT_ID}&"
        f"redirect_uri={redirect_uri}&"
        f"response_type=code&"
        f"scope=openid email profile&"
        f"state={state}"
    )
    
    return redirect(google_auth_url)

@app.route('/api/auth/google/callback')
def google_callback():
    """구글 로그인 콜백 처리"""
    code = request.args.get('code')
    state = request.args.get('state')
    
    print(f"[Google Callback] Code: {code[:20] if code else None}...")
    print(f"[Google Callback] State: {state}")
    print(f"[Google Callback] Session state: {session.get('oauth_state')}")
    
    # State 검증
    if state != session.get('oauth_state'):
        print(f"[Google Callback] State mismatch!")
        return jsonify({'error': 'Invalid state'}), 400
    
    if not code:
        print(f"[Google Callback] No code provided!")
        return jsonify({'error': 'Authorization code not provided'}), 400
    
    try:
        # 토큰 교환
        redirect_uri = f"{BACKEND_URL}/api/auth/google/callback"
        print(f"[Google Callback] Redirect URI: {redirect_uri}")
        print(f"[Google Callback] Client ID: {GOOGLE_CLIENT_ID[:20] if GOOGLE_CLIENT_ID else 'None'}...")
        
        token_response = requests.post('https://oauth2.googleapis.com/token', data={
            'client_id': GOOGLE_CLIENT_ID,
            'client_secret': GOOGLE_CLIENT_SECRET,
            'code': code,
            'grant_type': 'authorization_code',
            'redirect_uri': redirect_uri
        })
        
        print(f"[Google Callback] Token response status: {token_response.status_code}")
        token_data = token_response.json()
        print(f"[Google Callback] Token response: {token_data}")
        
        if 'access_token' not in token_data:
            return jsonify({'error': 'Failed to get access token', 'details': token_data}), 400
        
        # 사용자 정보 가져오기
        user_response = requests.get(
            'https://www.googleapis.com/oauth2/v2/userinfo',
            headers={'Authorization': f"Bearer {token_data['access_token']}"}
        )
        print(f"[Google Callback] User response status: {user_response.status_code}")
        user_data = user_response.json()
        print(f"[Google Callback] User data: {user_data}")
        
        # 사용자 조회 또는 생성
        user = get_or_create_user(
            email=user_data.get('email'),
            nickname=user_data.get('name', user_data.get('email', '').split('@')[0]),
            provider='google',
            provider_id=str(user_data.get('id')),
            # 구글은 계정 이메일을 확인해 준다. 필드가 없으면 참으로 본다.
            email_verified=bool(user_data.get('verified_email', True)),
        )
        print(f"[Google Callback] User created/found: {user}")
        
        # JWT 토큰 생성
        token = generate_jwt_token(user['id'], user['email'], user['nickname'], provider='google')
        print(f"[Google Callback] JWT token generated")
        
        # 프론트엔드로 리다이렉트 (토큰을 쿼리 파라미터로 전달)
        return _oauth_success_response(token, user, 'google')
        
    except Exception as e:
        import traceback
        print(f"[Google Callback] Error: {str(e)}")
        print(f"[Google Callback] Traceback: {traceback.format_exc()}")
        # 내부 오류 내용·트레이스백은 응답으로 내보내지 않는다(로그에만 남김) — 2026-12-19 보안 점검
        return jsonify({'error': '구글 로그인 중 오류가 발생했습니다.'}), 500

# =====================
# 카카오 로그인
# =====================

@app.route('/api/auth/kakao')
def kakao_login():
    """카카오 로그인 시작"""
    if not KAKAO_CLIENT_ID:
        return jsonify({'error': 'Kakao OAuth not configured'}), 500
    
    state = secrets.token_urlsafe(32)
    session['oauth_state'] = state
    session['oauth_provider'] = 'kakao'
    _remember_native_login()
    
    redirect_uri = f"{BACKEND_URL}/api/auth/kakao/callback"
    # 카카오 로그인에서 이메일과 닉네임을 받기 위한 scope 설정
    kakao_auth_url = (
        f"https://kauth.kakao.com/oauth/authorize?"
        f"client_id={KAKAO_CLIENT_ID}&"
        f"redirect_uri={redirect_uri}&"
        f"response_type=code&"
        f"state={state}&"
        f"scope=profile_nickname,account_email"
    )
    
    return redirect(kakao_auth_url)

@app.route('/api/auth/kakao/callback')
def kakao_callback():
    """카카오 로그인 콜백 처리"""
    code = request.args.get('code')
    state = request.args.get('state')
    
    if state != session.get('oauth_state'):
        return jsonify({'error': 'Invalid state'}), 400
    
    if not code:
        return jsonify({'error': 'Authorization code not provided'}), 400
    
    try:
        # 토큰 교환
        redirect_uri = f"{BACKEND_URL}/api/auth/kakao/callback"
        token_response = requests.post('https://kauth.kakao.com/oauth/token', data={
            'grant_type': 'authorization_code',
            'client_id': KAKAO_CLIENT_ID,
            'client_secret': KAKAO_CLIENT_SECRET,
            'redirect_uri': redirect_uri,
            'code': code
        })
        
        token_data = token_response.json()
        if 'access_token' not in token_data:
            return jsonify({'error': 'Failed to get access token'}), 400
        
        # 사용자 정보 가져오기 (이메일과 닉네임을 받기 위해 property_keys 지정)
        user_response = requests.get(
            'https://kapi.kakao.com/v2/user/me',
            headers={'Authorization': f"Bearer {token_data['access_token']}"},
            params={'property_keys': '["kakao_account.email", "kakao_account.profile.nickname"]'}
        )
        user_data = user_response.json()
        
        print(f"[Kakao Callback] User data: {user_data}")  # 디버깅용
        
        kakao_account = user_data.get('kakao_account', {})
        email = kakao_account.get('email', '')
        profile = kakao_account.get('profile', {})
        nickname = profile.get('nickname', '') if profile else ''
        
        if not email:
            email = f"kakao_{user_data.get('id')}@kakao.com"
        if not nickname:
            nickname = f"카카오사용자_{user_data.get('id')}"
        
        # 사용자 조회 또는 생성
        # 카카오 이메일은 선택 항목이라 없거나 미확인일 수 있다. 확인된 경우에만
        # 같은 이메일의 기존 계정으로 연결한다 (EMAIL_TRUSTED_PROVIDERS 설명 참고).
        kakao_email_verified = bool(kakao_account.get('is_email_verified'))
        user = get_or_create_user(
            email=email,
            nickname=nickname,
            provider='kakao',
            provider_id=str(user_data.get('id')),
            email_verified=kakao_email_verified,
        )
        
        # JWT 토큰 생성
        token = generate_jwt_token(user['id'], user['email'], user['nickname'], provider='kakao')
        
        return _oauth_success_response(token, user, 'kakao')
        
    except Exception as e:
        print(f"[Kakao Callback] Error: {e}")
        return jsonify({'error': '카카오 로그인 중 오류가 발생했습니다.'}), 500

# =====================
# 네이버 로그인
# =====================

@app.route('/api/auth/naver')
def naver_login():
    """네이버 로그인 시작"""
    if not NAVER_CLIENT_ID:
        return jsonify({'error': 'Naver OAuth not configured'}), 500
    
    state = secrets.token_urlsafe(32)
    session['oauth_state'] = state
    session['oauth_provider'] = 'naver'
    _remember_native_login()
    
    redirect_uri = f"{BACKEND_URL}/api/auth/naver/callback"
    naver_auth_url = (
        f"https://nid.naver.com/oauth2.0/authorize?"
        f"response_type=code&"
        f"client_id={NAVER_CLIENT_ID}&"
        f"redirect_uri={redirect_uri}&"
        f"state={state}"
    )
    
    return redirect(naver_auth_url)

@app.route('/api/auth/naver/callback')
def naver_callback():
    """네이버 로그인 콜백 처리"""
    code = request.args.get('code')
    state = request.args.get('state')
    
    if state != session.get('oauth_state'):
        return jsonify({'error': 'Invalid state'}), 400
    
    if not code:
        return jsonify({'error': 'Authorization code not provided'}), 400
    
    try:
        # 토큰 교환
        redirect_uri = f"{BACKEND_URL}/api/auth/naver/callback"
        token_response = requests.post('https://nid.naver.com/oauth2.0/token', data={
            'grant_type': 'authorization_code',
            'client_id': NAVER_CLIENT_ID,
            'client_secret': NAVER_CLIENT_SECRET,
            'redirect_uri': redirect_uri,
            'code': code,
            'state': state
        })
        
        token_data = token_response.json()
        if 'access_token' not in token_data:
            return jsonify({'error': 'Failed to get access token'}), 400
        
        # 사용자 정보 가져오기
        user_response = requests.get(
            'https://openapi.naver.com/v1/nid/me',
            headers={'Authorization': f"Bearer {token_data['access_token']}"}
        )
        user_data = user_response.json()
        
        response_data = user_data.get('response', {})
        email = response_data.get('email', '')
        nickname = response_data.get('nickname', '')
        
        # 이메일이 없으면 아이디로 만들어 낸다. **그건 진짜 이메일이 아니므로**
        # 같은 이메일의 기존 계정으로 연결해서는 안 된다.
        naver_real_email = bool(email)
        if not email:
            email = f"naver_{response_data.get('id')}@naver.com"
        # 네이버는 별명을 '9208****' 처럼 마스킹해서 내려주는 경우가 있어 그대로 쓰면 안 됨
        if not nickname or '*' in nickname:
            nickname = email.split('@')[0] or f"네이버사용자_{response_data.get('id')}"
        
        # 사용자 조회 또는 생성
        user = get_or_create_user(
            email=email,
            nickname=nickname,
            provider='naver',
            provider_id=response_data.get('id'),
            email_verified=naver_real_email,
        )
        
        # JWT 토큰 생성
        token = generate_jwt_token(user['id'], user['email'], user['nickname'], provider='naver')
        
        return _oauth_success_response(token, user, 'naver')
        
    except Exception as e:
        print(f"[Naver Callback] Error: {e}")
        return jsonify({'error': '네이버 로그인 중 오류가 발생했습니다.'}), 500

# =====================
# 일반 회원가입/로그인
# =====================

@app.route('/api/auth/signup', methods=['POST'])
def signup():
    """일반 회원가입"""
    try:
        data = request.get_json()
        email = data.get('email', '').strip()
        password = data.get('password', '').strip()
        nickname = data.get('nickname', '').strip()
        
        # 유효성 검사
        if not email or not password:
            return jsonify({'error': '이메일과 비밀번호를 입력해주세요.'}), 400
        
        if not nickname:
            return jsonify({'error': '닉네임을 입력해주세요.'}), 400
        
        # 이메일 형식 검사 (간단한 검사)
        if '@' not in email:
            return jsonify({'error': '올바른 이메일 형식이 아닙니다.'}), 400
        
        # 비밀번호 길이 검사
        if len(password) < PASSWORD_MIN_LEN:
            return jsonify({'error': f'비밀번호는 {PASSWORD_MIN_LEN}자 이상이어야 해요.'}), 400
        
        # 남용 방지(2026-12-21): 가짜 이메일로 계정을 대량으로 만들어 가입 크레딧을 긁어 가는 자동 가입을 막는다.
        # IP 별(공유 와이파이를 생각해 넉넉히) + 서버 전체(평소 가입은 하루 몇 건이라 닿지 않는 값).
        _sg_ip = f'signup:ip:{_client_ip()}'
        if _rl_over(_sg_ip, SIGNUP_IP_LIMIT, 3600) or _rl_over('signup:all', SIGNUP_ALL_LIMIT, 3600):
            return jsonify({'error': '가입 요청이 몰렸어요. 잠시 뒤에 다시 시도해 주세요.'}), 429
        _rl_add(_sg_ip, 3600)
        _rl_add('signup:all', 3600)

        # 이메일 인증 확인 — 기본은 필수(2026-12-21). 메일이 안 가는 등 급할 때만 Railway 변수 REQUIRE_EMAIL_VERIFICATION=false 로 끈다.
        require_email_verification = os.getenv('REQUIRE_EMAIL_VERIFICATION', 'true').lower() != 'false'
        if require_email_verification:
            # 화면에서 인증한 코드를 가입 요청에 같이 보낸다. 서버는 그 코드가 맞는지 다시 계산해 본다.
            if not str(data.get('code') or '').strip():
                return jsonify({'error': '이메일 인증이 필요합니다.'}), 400
            _ok, _err = _code_check(email, data.get('code'))
            if not _ok:
                return _err
        
        ensure_users_table()
        db = get_db()
        cursor = db.cursor()
        
        try:
            # 이미 존재하는 사용자 확인 (같은 이메일, 같은 provider, 탈퇴하지 않은 사용자만)
            cursor.execute(
                "SELECT id FROM users WHERE email = %s AND provider = 'local' AND deleted_at IS NULL",
                (email,)
            )
            existing_user = cursor.fetchone()
            
            if existing_user:
                return jsonify({'error': '이미 가입된 이메일입니다.'}), 400

            # 같은 이메일이 소셜로 이미 가입돼 있으면 **새로 만들지 않고 안내한다.**
            #
            # 예전에는 그냥 새 계정이 만들어졌고, 같은 이메일인데 냉장고가 둘이
            # 되어 사용자가 헷갈렸다(실제로 그런 계정이 둘 있어서
            # scripts/merge_duplicate_accounts.py 로 합쳤다).
            # 소셜 쪽에서는 이메일이 확인되면 자동으로 연결되므로, 여기서는
            # 기존 방법으로 들어오게 안내하는 것이 맞다.
            cursor.execute(
                "SELECT provider FROM users WHERE email = %s AND provider <> 'local' "
                "AND deleted_at IS NULL ORDER BY created_at LIMIT 1",
                (email,)
            )
            social = cursor.fetchone()
            if social:
                label = {'google': '구글', 'kakao': '카카오', 'naver': '네이버'}.get(
                    social['provider'], social['provider']
                )
                return jsonify({
                    'error': f'이 이메일은 {label} 로그인으로 가입돼 있어요. {label}로 로그인해 주세요.',
                    'provider': social['provider'],
                }), 409
            
            # 탈퇴한 사용자가 있는지 확인
            cursor.execute(
                "SELECT id FROM users WHERE email = %s AND provider = 'local' AND deleted_at IS NOT NULL",
                (email,)
            )
            deleted_user = cursor.fetchone()
            
            # 비밀번호 해싱
            password_hash = generate_password_hash(password)
            print(f"[회원가입] 이메일: {email}, 비밀번호 해시 생성 완료, 해시 길이: {len(password_hash)}")
            
            if deleted_user:
                # 탈퇴한 계정으로 다시 가입하면 **새 계정으로 시작한다.**
                # (소셜 로그인 get_or_create_user() 와 같은 정책 — 예전엔 여기만
                #  재활성화라 같은 이메일이어도 로그인 수단에 따라 결과가 달랐다)
                #
                # 유니크 키가 (email, provider) 뿐이라 탈퇴 행이 그 이메일을 붙들고
                # 있으면 새 행을 넣을 수 없으므로, 탈퇴 행의 email 을 비켜 놓아
                # 자리를 비운 뒤 새로 만든다. 탈퇴 행은 그대로 남으므로 그 계정에
                # 딸린 데이터(재료·즐겨찾기 등)는 새 계정에 딸려 오지 않는다.
                released_email = f"deleted+{deleted_user['id']}+{email}"[:255]
                cursor.execute(
                    "UPDATE users SET email = %s, updated_at = NOW() WHERE id = %s",
                    (released_email, deleted_user['id'])
                )
                cursor.execute(
                    "INSERT INTO users (email, nickname, provider, provider_id, password, created_at) VALUES (%s, %s, 'local', %s, %s, NOW())",
                    (email, nickname, email, password_hash)
                )
                user_id = cursor.lastrowid
                db.commit()
                print(f"[회원가입] 탈퇴 계정(id={deleted_user['id']}) 이메일을 비우고 새 계정 생성: id={user_id}")
                grant_new_user_credits(user_id, email, 'local', email)
            else:
                # 새 사용자 생성
                cursor.execute(
                    "INSERT INTO users (email, nickname, provider, provider_id, password, created_at) VALUES (%s, %s, 'local', %s, %s, NOW())",
                    (email, nickname, email, password_hash)  # provider_id는 이메일 사용
                )
                user_id = cursor.lastrowid
                db.commit()
                print(f"[회원가입] 사용자 생성 완료, ID: {user_id}")
                grant_new_user_credits(user_id, email, 'local', email)
            
            # JWT 토큰 생성
            token = generate_jwt_token(user_id, email, nickname, provider='local')
            
            return jsonify({
                'message': '회원가입이 완료되었습니다.',
                'token': token,
                'user': {
                    'id': user_id,
                    'email': email,
                    'nickname': nickname
                }
            }), 201
            
        except Exception as e:
            db.rollback()
            print(f"Signup error: {e}")
            return jsonify({'error': '회원가입 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Signup error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/auth/login', methods=['POST'])
def login():
    """일반 로그인"""
    try:
        data = request.get_json()
        email = data.get('email', '').strip()
        password = data.get('password', '').strip()
        
        # 유효성 검사
        if not email or not password:
            return jsonify({'error': '이메일과 비밀번호를 입력해주세요.'}), 400

        # 무차별 대입 방지: 틀린 횟수를 이메일·IP 별로 세어 넘으면 잠시 막는다(맞게 로그인하면 이메일 쪽은 지운다)
        _lk_e, _lk_i = f'login:e:{email.lower()}', f'login:ip:{_client_ip()}'
        if _rl_over(_lk_e, LOGIN_FAIL_LIMIT, LOGIN_WINDOW) or _rl_over(_lk_i, LOGIN_IP_FAIL_LIMIT, LOGIN_WINDOW):
            return jsonify({'error': '로그인 시도가 너무 많아요. 15분 뒤에 다시 시도해 주세요.'}), 429

        def _fail():
            _rl_add(_lk_e, LOGIN_WINDOW)
            _rl_add(_lk_i, LOGIN_WINDOW)
            return jsonify({'error': '이메일 또는 비밀번호가 올바르지 않습니다.'}), 401

        ensure_users_table()
        db = get_db()
        cursor = db.cursor()
        
        try:
            # 사용자 조회
            cursor.execute(
                "SELECT id, email, nickname, password FROM users WHERE email = %s AND provider = 'local' AND deleted_at IS NULL",
                (email,)
            )
            user = cursor.fetchone()
            
            if not user:
                return _fail()
            
            # DictCursor를 사용하므로 딕셔너리로 접근
            user_id = user['id']
            user_email = user['email']
            user_nickname = user['nickname']
            password_hash = user['password']
            
            # 디버깅 로그
            print(f"[로그인 시도] 이메일: {email}, 비밀번호 해시 존재: {bool(password_hash)}")
            
            # 비밀번호 확인
            if not password_hash:
                print(f"[로그인 실패] 비밀번호 해시가 없습니다.")
                return _fail()
            
            password_match = check_password_hash(password_hash, password)
            print(f"[비밀번호 검증] 결과: {password_match}")
            
            if not password_match:
                print(f"[로그인 실패] 비밀번호가 일치하지 않습니다.")
                return _fail()
            
            # JWT 토큰 생성
            token = generate_jwt_token(user_id, user_email, user_nickname, provider='local')
            _log_auth_event(user_id, 'login', 'local')
            _rl_clear(_lk_e)
            
            return jsonify({
                'message': '로그인되었습니다.',
                'token': token,
                'user': {
                    'id': user_id,
                    'email': user_email,
                    'nickname': user_nickname
                }
            }), 200
            
        except Exception as e:
            print(f"Login error: {e}")
            return jsonify({'error': '로그인 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Login error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

# =====================
# 이메일 중복 체크 및 인증
# =====================

# 인증 코드는 서버 메모리에 저장하지 않는다 — 워커(-w 2)마다 메모리가 따로라 보낸 쪽과 확인하는 쪽이 다르면
# 「코드가 없다」가 났다(비밀번호 찾기가 반쯤 실패). 이메일·시각으로 계산해 어느 워커든 같은 코드를 낸다(email_codes.py).
import email_codes

# ── 시도 횟수 제한(2026-12-19 보안 점검) ──────────────────────────────────────────
# 로그인·인증코드·이메일 찾기에 횟수 제한이 없어서, 비밀번호나 6자리 코드를 기계로 계속 넣어 볼 수 있었다.
# 서버 메모리에 「최근 N초 동안 몇 번」을 센다(서버가 다시 시작되면 초기화, 워커가 2개라 실제 허용치는 최대 2배 — 기본 방어용).
import threading as _threading
_rl_lock = _threading.Lock()
_rl_hits = {}


def _client_ip():
    """요청 IP. 프록시(Railway) 뒤라 `X-Forwarded-For` 의 첫 값을 쓴다(속여도 자기 한도만 피할 뿐 남을 막지는 못한다)."""
    xff = (request.headers.get('X-Forwarded-For') or '').split(',')[0].strip()
    return xff or request.remote_addr or '?'


def _rl_recent(key, window, now):
    q = [t for t in _rl_hits.get(key, ()) if now - t < window]
    if q:
        _rl_hits[key] = q
    else:
        _rl_hits.pop(key, None)
    return q


def _rl_over(key, limit, window):
    """최근 `window`초 동안 `key` 가 `limit` 번 이상 기록됐으면 True."""
    with _rl_lock:
        return len(_rl_recent(key, window, time.time())) >= limit


def _rl_add(key, window):
    with _rl_lock:
        now = time.time()
        q = _rl_recent(key, window, now)
        q.append(now)
        _rl_hits[key] = q
        if len(_rl_hits) > 20000:  # 메모리 보호 — 오래된 절반을 버린다
            for k in sorted(_rl_hits, key=lambda x: _rl_hits[x][-1])[:10000]:
                _rl_hits.pop(k, None)


def _rl_clear(key):
    with _rl_lock:
        _rl_hits.pop(key, None)


PASSWORD_MIN_LEN = 8      # 새 비밀번호(가입·재설정·변경)의 최소 길이. 이미 가입한 사람의 로그인은 길이를 보지 않는다(2026-12-21)
CODE_MAX_TRIES = 5        # 같은 이메일로 30분 안에 5번 틀리면(워커별) 맞는 코드도 잠시 받지 않는다
CODE_FAIL_WINDOW = 1800
CODE_IP_FAIL_LIMIT = 30   # 같은 IP 에서 30분 안에 30번 틀려도 막는다
SIGNUP_IP_LIMIT = 10      # 같은 IP 에서 한 시간에 가입 시도 10번까지
SIGNUP_ALL_LIMIT = 40     # 서버 전체(한 워커 기준)로 한 시간에 40번까지 — 평소 가입은 하루 몇 건
CHECK_IP_LIMIT = 120      # 이메일·닉네임 중복 확인은 한 시간에 같은 IP 120번까지(가입 여부 긁어 가기 방지)
LOGIN_FAIL_LIMIT = 10     # 같은 이메일로 15분 안에 10번 틀리면 잠시 막는다
LOGIN_IP_FAIL_LIMIT = 40  # 같은 IP 에서 15분 안에 40번 틀려도 막는다
LOGIN_WINDOW = 900


def _code_secret():
    """인증코드를 만드는 비밀값 — 로그인 토큰과 같은 서버 키(없으면 이 프로세스의 임시 키)."""
    return os.getenv('JWT_SECRET_KEY') or os.getenv('SECRET_KEY') or app.secret_key


def _code_check(email, code):
    """인증코드가 맞는지 본다. 돌려줄 (맞음?, 틀렸을 때의 (응답, 상태코드)).

    코드를 저장해 두지 않으므로 예전처럼 「5번 틀리면 코드를 버린다」를 못 한다. 대신 **틀린 횟수**를 세어
    같은 이메일로 30분에 5번(워커 2개라 실제론 최대 10번)을 넘으면 맞는 코드도 잠시 받지 않는다.
    """
    _ek, _ik = f'codefail:e:{email.lower()}', f'codefail:ip:{_client_ip()}'
    if _rl_over(_ek, CODE_MAX_TRIES, CODE_FAIL_WINDOW) or _rl_over(_ik, CODE_IP_FAIL_LIMIT, CODE_FAIL_WINDOW):
        return False, (jsonify({'error': '인증 코드를 너무 많이 틀렸어요. 잠시 뒤에 다시 해 주세요.'}), 429)
    if email_codes.matches(email, code, _code_secret()):
        _rl_clear(_ek)
        return True, None
    _rl_add(_ek, CODE_FAIL_WINDOW)
    _rl_add(_ik, CODE_FAIL_WINDOW)
    return False, (jsonify({'error': '인증 코드가 올바르지 않거나 만료됐어요.'}), 400)


def _codes_equal(a, b):
    return hmac.compare_digest(str(a).encode('utf-8'), str(b).encode('utf-8'))

def generate_verification_code():
    """6자리 인증 코드 생성"""
    return ''.join(secrets.choice(string.digits) for _ in range(6))

def send_verification_email(email, code):
    """인증 코드 이메일 발송"""
    try:
        smtp_host = os.getenv('SMTP_HOST', '')
        smtp_port = int(os.getenv('SMTP_PORT', '587'))
        smtp_user = os.getenv('SMTP_USER', '')
        smtp_password = os.getenv('SMTP_PASSWORD', '')
        smtp_from = os.getenv('SMTP_FROM', smtp_user)
        
        print(f"[이메일 발송 시도] SMTP_HOST: {smtp_host}, SMTP_USER: {smtp_user}, 이메일: {email}")
        
        # SMTP 설정이 없으면 콘솔에 출력 (개발용)
        if not smtp_host or not smtp_user:
            print(f"[이메일 인증 코드 - SMTP 미설정] {email}: {code}")
            return True
        
        print(f"[이메일 발송 시작] {email}로 인증 코드 발송 시도...")
        
        # 이메일 발송
        msg = MIMEMultipart('alternative')
        msg['Subject'] = '[쿡매치] 이메일 인증 코드'
        msg['From'] = smtp_from
        msg['To'] = email
        
        # 머리글은 이미지 없이 글자로만 — 새 로고(2026-11-07) 노랑 #FFD600 바탕 + 검정 글자. 메일 클라이언트는 외부 이미지를 막는 경우가 많고
        # 마크 PNG 의 공개 주소가 아직 확정되지 않아 이미지는 쓰지 않는다(공개 https 주소가 생기면 머리글 안에 <img> 한 줄 추가).
        html_content = f"""
        <html>
          <body style="margin:0; padding:0; background:#ffffff;">
            <div style="background:#FFD600; padding:18px 24px;">
              <span style="font-size:24px; font-weight:900; color:#1A1A1E;">쿡매치</span>
              <span style="font-size:13px; font-weight:600; color:#524200; margin-left:6px;">CookMatch</span>
            </div>
            <div style="padding:20px 24px;">
            <h2>이메일 인증 코드</h2>
            <p>안녕하세요,</p>
            <p>쿡매치 인증 코드입니다.</p>
            <p style="font-size: 24px; font-weight: bold; color: #3c3c3c; letter-spacing: 4px;">{code}</p>
            <p>이 코드는 10분간 유효합니다.</p>
            <p>본인이 요청하지 않은 경우 이 이메일을 무시하세요.</p>
            </div>
          </body>
        </html>
        """
        
        text_content = f"""
이메일 인증 코드

안녕하세요,

쿡매치 인증 코드입니다.

{code}

이 코드는 10분간 유효합니다.

본인이 요청하지 않은 경우 이 이메일을 무시하세요.
        """
        
        part1 = MIMEText(text_content, 'plain', 'utf-8')
        part2 = MIMEText(html_content, 'html', 'utf-8')
        
        msg.attach(part1)
        msg.attach(part2)
        
        print(f"[SMTP 연결 시도] {smtp_host}:{smtp_port}")
        with smtplib.SMTP(smtp_host, smtp_port) as server:
            print(f"[TLS 시작]")
            server.starttls()
            print(f"[로그인 시도] 사용자: {smtp_user}")
            server.login(smtp_user, smtp_password)
            print(f"[이메일 발송] {email}로 메시지 전송 중...")
            server.send_message(msg)
            print(f"[이메일 발송 성공] {email}로 인증 코드 발송 완료")
        
        return True
    except smtplib.SMTPAuthenticationError as e:
        print(f"[이메일 발송 오류 - 인증 실패] {e}")
        print(f"[개발 모드] 이메일 인증 코드: {email}: {code}")
        return False
    except smtplib.SMTPException as e:
        print(f"[이메일 발송 오류 - SMTP 오류] {e}")
        print(f"[개발 모드] 이메일 인증 코드: {email}: {code}")
        return False
    except Exception as e:
        import traceback
        print(f"[이메일 발송 오류] {e}")
        print(f"[트레이스백] {traceback.format_exc()}")
        print(f"[개발 모드] 이메일 인증 코드: {email}: {code}")
        # 개발 환경에서는 오류가 나도 계속 진행
        if os.getenv('FLASK_ENV', '').lower() == 'development':
            return True
        return False

@app.route('/api/auth/check-email', methods=['POST'])
def check_email():
    """이메일 중복 체크"""
    try:
        data = request.get_json()
        email = data.get('email', '').strip()
        
        if not email:
            return jsonify({'error': '이메일을 입력해주세요.'}), 400
        
        if '@' not in email:
            return jsonify({'error': '올바른 이메일 형식이 아닙니다.'}), 400
        
        # 남용 방지(2026-12-21): 가입 여부·닉네임을 기계로 긁어 가는 걸 막는다.
        _ck = f'check:ip:{_client_ip()}'
        if _rl_over(_ck, CHECK_IP_LIMIT, 3600):
            _m = '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.'
            return jsonify({'available': False, 'message': _m, 'error': _m}), 429
        _rl_add(_ck, 3600)

        ensure_users_table()
        db = get_db()
        cursor = db.cursor()
        
        try:
            # 일반 회원가입 사용자 확인 (탈퇴하지 않은 사용자만)
            cursor.execute(
                "SELECT id FROM users WHERE email = %s AND provider = 'local' AND deleted_at IS NULL",
                (email,)
            )
            existing_user = cursor.fetchone()
            
            if existing_user:
                return jsonify({
                    'available': False,
                    'message': '이미 사용 중인 이메일입니다.'
                }), 200
            
            return jsonify({
                'available': True,
                'message': '사용 가능한 이메일입니다.'
            }), 200
            
        except Exception as e:
            print(f"Check email error: {e}")
            return jsonify({'error': '이메일 확인 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Check email error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/auth/send-verification-code', methods=['POST'])
def send_verification_code():
    """이메일 인증 코드 발송"""
    try:
        data = request.get_json()
        email = data.get('email', '').strip()
        
        if not email:
            return jsonify({'error': '이메일을 입력해주세요.'}), 400
        
        if '@' not in email:
            return jsonify({'error': '올바른 이메일 형식이 아닙니다.'}), 400

        # 남용 방지: 같은 이메일로 60초 안에 다시 못 보내고(메일 폭탄·SMTP 비용), 한 시간에 5번·같은 IP 는 20번까지
        _ek, _ik = f'code:e:{email.lower()}', f'code:ip:{_client_ip()}'
        if _rl_over(_ek, 1, 60) or _rl_over(_ek, 5, 3600) or _rl_over(_ik, 20, 3600):
            return jsonify({'error': '인증 코드를 너무 자주 요청했어요. 잠시 뒤에 다시 시도해 주세요.'}), 429
        _rl_add(_ek, 3600)
        _rl_add(_ik, 3600)

        # 인증 코드 생성
        code = email_codes.issue(email, _code_secret())
        
        # 저장하지 않는다 — 코드는 이메일·시각으로 계산되고, 확인할 때 다시 계산한다(10~20분 유효).
        
        # 이메일 발송
        print(f"[인증 코드 발송 API] 이메일: {email}, 코드 생성 완료")
        send_result = send_verification_email(email, code)
        print(f"[인증 코드 발송 API] 이메일 발송 결과: {send_result}")
        
        # 개발 환경에서는 인증 코드를 응답에 포함
        is_development = os.getenv('FLASK_ENV', '').lower() == 'development'
        smtp_configured = bool(os.getenv('SMTP_HOST', '') and os.getenv('SMTP_USER', ''))
        
        print(f"[인증 코드 발송 API] 개발 모드: {is_development}, SMTP 설정됨: {smtp_configured}")
        
        response_data = {
            'message': '인증 코드가 발송되었습니다.',
            'email': email
        }
        
        # 개발 환경이고 SMTP가 설정되지 않았으면 코드를 응답에 포함
        if is_development and not smtp_configured:
            response_data['dev_code'] = code  # 개발용: 인증 코드를 응답에 포함
            response_data['dev_message'] = '개발 모드: 인증 코드가 화면에 표시됩니다.'
        
        # 개발 환경에서는 이메일 발송 실패해도 코드를 응답에 포함
        if is_development:
            if not send_result:
                print(f"[인증 코드 발송 API] 개발 모드: 이메일 발송 실패했지만 코드를 응답에 포함")
                response_data['dev_code'] = code
                response_data['dev_message'] = '개발 모드: 이메일 발송 실패, 인증 코드가 화면에 표시됩니다.'
            return jsonify(response_data), 200
        
        if send_result:
            return jsonify(response_data), 200
        else:
            return jsonify({'error': '이메일 발송에 실패했습니다.'}), 500
            
    except Exception as e:
        import traceback
        print(f"[인증 코드 발송 API] 오류 발생: {e}")
        print(f"[인증 코드 발송 API] 트레이스백:\n{traceback.format_exc()}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/auth/verify-email-code', methods=['POST'])
def verify_email_code():
    """이메일 인증 코드 검증"""
    try:
        data = request.get_json()
        email = data.get('email', '').strip()
        code = data.get('code', '').strip()
        
        if not email or not code:
            return jsonify({'error': '이메일과 인증 코드를 입력해주세요.'}), 400
        
        # 코드 확인 — 저장된 것과 비교하지 않고 계산으로 맞춰 본다(워커가 달라도 된다). 틀린 횟수는 시간당 제한.
        _ok, _err = _code_check(email, code)
        if not _ok:
            return _err
        
        return jsonify({
            'message': '이메일 인증이 완료되었습니다.',
            'verified': True
        }), 200
        
    except Exception as e:
        print(f"Verify email code error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

# =====================
# 사용자 정보 관리
# =====================

@app.route('/api/auth/check-nickname', methods=['POST'])
def check_nickname():
    """닉네임 중복 체크"""
    try:
        data = request.get_json()
        nickname = data.get('nickname', '').strip()
        
        if not nickname:
            return jsonify({'error': '닉네임을 입력해주세요.'}), 400
        
        # 남용 방지(2026-12-21): 가입 여부·닉네임을 기계로 긁어 가는 걸 막는다.
        _ck = f'check:ip:{_client_ip()}'
        if _rl_over(_ck, CHECK_IP_LIMIT, 3600):
            _m = '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.'
            return jsonify({'available': False, 'message': _m, 'error': _m}), 429
        _rl_add(_ck, 3600)

        ensure_users_table()
        db = get_db()
        cursor = db.cursor()
        
        try:
            # 닉네임 중복 확인 (탈퇴하지 않은 사용자만)
            cursor.execute(
                "SELECT id FROM users WHERE nickname = %s AND deleted_at IS NULL",
                (nickname,)
            )
            existing_user = cursor.fetchone()
            
            if existing_user:
                return jsonify({
                    'available': False,
                    'message': '이미 사용 중인 닉네임입니다.'
                }), 200
            
            return jsonify({
                'available': True,
                'message': '사용 가능한 닉네임입니다.'
            }), 200
            
        except Exception as e:
            print(f"Check nickname error: {e}")
            return jsonify({'error': '닉네임 확인 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Check nickname error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

# 회원 탈퇴 즉시 지우는 그 사람 자신의 콘텐츠 — (테이블, 계정을 가리키는 컬럼).
# 여기 없는 것(users 행, credit_grants·credit_identity_claims·user_quota·llm_usage·
# usage_requests·user_events)은 재가입 혜택 중복 방지·남용 확인용으로 1년 보관 후
# scripts/purge_deleted_accounts.py 가 지운다. 가족 식구가 남긴 행(주인이 다른 식구인 요리 기록·
# 식단)은 그 식구의 데이터라 건드리지 않는다. 사용자 콘텐츠 테이블이 새로 생기면 여기에 추가할 것.
WITHDRAWAL_CONTENT_TABLES = [
    ("user_ingredients", "user_id"),
    ("user_favorite_recipes", "user_id"),
    ("user_recorded_recipes", "user_id"),
    ("user_completed_recipes", "user_id"),
    ("user_manual_cook_logs", "user_id"),
    ("user_meal_plans", "user_id"),
    ("ai_meal_plan_history", "user_id"),
    ("family_action_notifications", "target_user_id"),
    ("push_subscriptions", "user_id"),
    ("push_device_tokens", "user_id"),
]


def delete_user_content_on_withdrawal(cursor, user_id):
    """탈퇴한 계정의 콘텐츠 행을 지운다. 아직 만들어지지 않은 테이블은 건너뛴다(첫 사용 때 생성되는 표들)."""
    for table, col in WITHDRAWAL_CONTENT_TABLES:
        try:
            cursor.execute(f"DELETE FROM {table} WHERE {col} = %s", (user_id,))
        except pymysql.err.ProgrammingError as e:
            # 1146 = 테이블 없음 — 그 기능을 아직 아무도 안 써서 표가 없는 경우
            if e.args and e.args[0] == 1146:
                continue
            raise


@app.route('/api/auth/delete-account', methods=['POST'])
def delete_account():
    """회원탈퇴"""
    try:
        # JWT 토큰 확인
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        
        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        
        if not payload:
            return jsonify({'error': '유효하지 않은 토큰입니다.'}), 401
        
        user_id = payload.get('user_id')
        email = payload.get('email')
        provider = payload.get('provider', 'local')

        ensure_users_table()
        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()

        try:
            # 사용자 존재 확인 (탈퇴하지 않은 사용자만)
            # 토큰의 provider 는 "로그인한 수단"이고, 같은 이메일의 기존 계정으로 연결돼 들어온
            # 경우(get_or_create_user) 그 계정의 provider 와 다를 수 있다. id·이메일이 맞으면
            # 본인이므로 provider 는 조건에서 빼고, 실제 행의 provider 를 쓴다.
            cursor.execute(
                "SELECT id, provider FROM users WHERE id = %s AND email = %s AND deleted_at IS NULL",
                (user_id, email)
            )
            user = cursor.fetchone()

            if not user:
                return jsonify({'error': '사용자를 찾을 수 없습니다.'}), 404
            provider = user['provider']

            # 그룹에 속해 있는데 그룹을 나가지 않고 바로 탈퇴하면, 이 사람이
            # 그룹의 재료 저장 계정(storage_user_id)이었을 경우 그룹 재료가
            # 탈퇴한 계정에 그대로 남아 아무도 못 보게 된다 — leave_household()와
            # 같은 방식으로 남은 멤버에게 저장 위치를 넘겨준다(데이터는 복사).
            # 남은 멤버가 없으면(그룹에 혼자였으면) 그룹 자체를 정리한다.
            household = get_household_by_user(cursor, user_id)
            if household and household['storage_user_id'] == user_id:
                cursor.execute(
                    "SELECT id FROM users WHERE household_id = %s AND id != %s ORDER BY id ASC LIMIT 1",
                    (household['id'], user_id)
                )
                next_owner = cursor.fetchone()
                if next_owner:
                    _copy_ingredients(cursor, user_id, next_owner['id'], datetime.now())
                    cursor.execute(
                        "UPDATE households SET storage_user_id = %s WHERE id = %s",
                        (next_owner['id'], household['id'])
                    )
                else:
                    cursor.execute("DELETE FROM households WHERE id = %s", (household['id'],))

            # Soft Delete: 실제 삭제 대신 deleted_at을 현재 시간으로 설정 (한국 시간대)
            # UTC+9 시간대 적용 (한국 시간)
            # (datetime/timedelta는 파일 상단에서 이미 import됨 — 여기서 다시
            # `from datetime import datetime, ...`을 하면 그 순간부터 datetime이
            # 이 함수 전체에서 지역 변수 취급돼, 위에서 먼저 쓴 datetime.now()가
            # UnboundLocalError로 터진다. timezone만 추가로 가져온다.)
            from datetime import timezone

            # 한국 시간대 (KST, UTC+9)
            kst = timezone(timedelta(hours=9))
            current_time_kst = datetime.now(kst)

            cursor.execute(
                "UPDATE users SET deleted_at = %s, household_id = NULL, ingredients_merged = 0 WHERE id = %s AND email = %s AND provider = %s",
                (current_time_kst.strftime('%Y-%m-%d %H:%M:%S'), user_id, email, provider)
            )

            # 계정이 쓰던 콘텐츠(냉장고·기록·식단·AI 대화·알림 구독)는 탈퇴 즉시 지운다.
            # 남기는 건 계정 행과 가입 혜택·사용량 기록뿐 — 재가입 혜택 중복 방지용이며 탈퇴 1년 뒤
            # scripts/purge_deleted_accounts.py 가 지운다(계정 삭제 안내 /account-deletion 과 같은 약속).
            delete_user_content_on_withdrawal(cursor, user_id)

            db.commit()

            # Apple 로그인 사용자면 Apple 에도 연결 취소를 요청한다(심사 가이드라인 5.1.1(v)).
            # 탈퇴는 이미 끝났으므로 실패해도 응답에는 영향이 없다.
            revoke_apple_token_for_user(user_id)

            return jsonify({
                'message': '회원탈퇴가 완료되었습니다.'
            }), 200
            
        except Exception as e:
            db.rollback()
            print(f"Delete account error: {e}")
            return jsonify({'error': '회원탈퇴 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Delete account error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/auth/find-email', methods=['POST'])
def find_email():
    """이메일 찾기 (닉네임으로)"""
    try:
        data = request.get_json()
        nickname = data.get('nickname', '').strip()
        
        if not nickname:
            return jsonify({'error': '닉네임을 입력해주세요.'}), 400

        # 닉네임을 바꿔 가며 이메일을 긁어 가지 못하게 한 시간에 같은 IP 20번까지
        if _rl_over(f'findemail:ip:{_client_ip()}', 20, 3600):
            return jsonify({'error': '요청이 너무 많아요. 잠시 뒤에 다시 시도해 주세요.'}), 429
        _rl_add(f'findemail:ip:{_client_ip()}', 3600)
        
        ensure_users_table()
        db = get_db()
        cursor = db.cursor()
        
        try:
            # 일반 로그인 사용자만 조회 (소셜 로그인은 이메일 찾기 불필요, 탈퇴하지 않은 사용자만)
            cursor.execute(
                "SELECT email FROM users WHERE nickname = %s AND provider = 'local' AND deleted_at IS NULL",
                (nickname,)
            )
            user = cursor.fetchone()
            
            if not user:
                return jsonify({'error': '해당 닉네임으로 등록된 이메일을 찾을 수 없습니다.'}), 404
            
            email = user[0]
            # 이메일 일부 마스킹 (예: abc@example.com -> ab***@example.com)
            email_parts = email.split('@')
            if len(email_parts[0]) > 2:
                masked_email = email_parts[0][:2] + '*' * (len(email_parts[0]) - 2) + '@' + email_parts[1]
            else:
                masked_email = '*' * len(email_parts[0]) + '@' + email_parts[1]
            
            # 가린 이메일만 돌려준다. 전체 이메일(`full_email`)은 닉네임만 알면 누구나 남의 이메일을 알아낼 수 있어 뺐다(앱은 쓰지 않음).
            return jsonify({
                'email': masked_email,
            }), 200
            
        except Exception as e:
            print(f"Find email error: {e}")
            return jsonify({'error': '이메일 찾기 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Find email error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/auth/me', methods=['GET'])
def get_me():
    """토큰이 아직 유효한지 확인하고 현재 사용자 정보를 돌려준다.

    프론트는 저장된 JWT 의 payload 만 base64 로 풀어 화면을 그리기 때문에,
    서명이 깨진(=서버가 거부하는) 토큰을 들고도 로그인 상태로 보인다.
    앱을 열 때 이 엔드포인트로 한 번 확인해서 죽은 세션을 정리하도록 한다.
    """
    auth_header = request.headers.get('Authorization')
    if not auth_header or not auth_header.startswith('Bearer '):
        return jsonify({'error': '인증이 필요합니다.'}), 401

    payload = verify_jwt_token(auth_header.split(' ')[1])
    if not payload:
        return jsonify({'error': '유효하지 않은 토큰입니다.'}), 401

    db = get_db()
    cursor = db.cursor()
    new_token = None
    try:
        cursor.execute(
            "SELECT id, email, nickname, provider FROM users WHERE id = %s AND deleted_at IS NULL",
            (payload.get('user_id'),)
        )
        user = cursor.fetchone()

        if not user:
            # 중복 계정을 합치면서 닫힌 계정일 수 있다.
            #
            # 그 경우 로그아웃시키면 안 된다 — 사용자는 아무것도 안 했는데 갑자기
            # 로그인이 풀리고, 자기 재료가 사라진 것처럼 보인다. 합쳤다는 건
            # "이 사람은 저 계정" 이라는 뜻이므로 **살아 있는 쪽으로 넘겨준다.**
            # (직접 탈퇴한 `deleted+` 는 넘기지 않는다. 그건 "새로 시작" 이다)
            cursor.execute(
                "SELECT email FROM users WHERE id = %s AND email LIKE 'merged+%%'",
                (payload.get('user_id'),)
            )
            closed = cursor.fetchone()
            if closed:
                original = closed['email'].split('+', 2)[-1]
                cursor.execute(
                    "SELECT id, email, nickname, provider FROM users "
                    "WHERE email = %s AND deleted_at IS NULL LIMIT 1",
                    (original,)
                )
                user = cursor.fetchone()
                if user:
                    new_token = generate_jwt_token(
                        user['id'], user['email'], user['nickname'], user['provider']
                    )
                    print(f"[세션] 합쳐진 계정 {payload.get('user_id')} 의 토큰을 "
                          f"{user['id']} 로 넘김")
    finally:
        db.close()

    # 토큰은 멀쩡한데 계정이 사라진 경우(탈퇴 등)도 로그인 상태로 두면 안 된다
    if not user:
        return jsonify({'error': '존재하지 않는 계정입니다.'}), 401

    body = {'user': {
        'id': user['id'],
        'email': user['email'],
        'nickname': user['nickname'],
        'provider': user['provider'],
    }}
    # 계정이 넘어갔으면 새 토큰도 함께 준다. 프론트가 이걸 저장해야 다음 요청부터
    # 살아 있는 계정으로 나간다.
    if new_token:
        body['token'] = new_token
        body['merged'] = True
    else:
        # **쓰는 동안엔 로그아웃되지 않게** 토큰을 이어 준다(2026-10-08).
        # 토큰 유효기간이 「발급일부터 30일 고정」이라 매일 앱을 써도 30일째에 로그인이 풀렸다 —
        # 사용자에겐 「앱 업데이트하니 로그아웃됐다」처럼 보였다. 앱을 열 때마다 이 API 를 부르므로,
        # 발급된 지 하루가 지났으면 새 30일 토큰을 준다(프론트 AuthContext 가 data.token 을 저장한다).
        # 30일 동안 한 번도 안 열면 그때만 만료된다.
        try:
            issued = int(payload.get('iat') or 0)
        except (TypeError, ValueError):
            issued = 0
        if time.time() - issued > 24 * 60 * 60:
            body['token'] = generate_jwt_token(
                user['id'], user['email'], user['nickname'], user['provider']
            )
            body['renewed'] = True
    return jsonify(body), 200


@app.route('/api/auth/update-profile', methods=['POST'])
def update_profile():
    """사용자 프로필 업데이트 (닉네임, 비밀번호)"""
    try:
        # JWT 토큰 확인
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        
        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        
        if not payload:
            return jsonify({'error': '유효하지 않은 토큰입니다.'}), 401
        
        user_id = payload.get('user_id')
        email = payload.get('email')
        provider = payload.get('provider', 'local')
        
        data = request.get_json()
        nickname = data.get('nickname', '').strip()
        password = data.get('password', '').strip()
        
        if not nickname:
            return jsonify({'error': '닉네임을 입력해주세요.'}), 400
        
        ensure_users_table()
        db = get_db()
        cursor = db.cursor()
        
        try:
            # 닉네임 중복 확인 (현재 사용자 제외, 탈퇴하지 않은 사용자만)
            cursor.execute(
                "SELECT id FROM users WHERE nickname = %s AND id != %s AND deleted_at IS NULL",
                (nickname, user_id)
            )
            existing_user = cursor.fetchone()
            
            if existing_user:
                return jsonify({
                    'error': '이미 사용 중인 닉네임입니다.'
                }), 400
            
            # 업데이트할 필드 구성
            update_fields = []
            update_values = []
            
            # 닉네임 업데이트
            update_fields.append("nickname = %s")
            update_values.append(nickname)
            
            # 비밀번호 업데이트 (일반 로그인 사용자만, 비밀번호가 제공된 경우만)
            if provider == 'local' and password:
                if len(password) < PASSWORD_MIN_LEN:
                    return jsonify({'error': f'비밀번호는 {PASSWORD_MIN_LEN}자 이상이어야 해요.'}), 400
                from werkzeug.security import generate_password_hash
                password_hash = generate_password_hash(password)
                update_fields.append("password = %s")
                update_values.append(password_hash)
            
            # 업데이트 실행
            update_values.append(user_id)
            update_query = f"UPDATE users SET {', '.join(update_fields)} WHERE id = %s"
            cursor.execute(update_query, update_values)
            db.commit()
            
            return jsonify({
                'success': True,
                'message': '프로필이 업데이트되었습니다.',
                'user': {
                    'id': user_id,
                    'email': email,
                    'nickname': nickname,
                    'provider': provider
                }
            }), 200
            
        except Exception as e:
            db.rollback()
            print(f"Update profile error: {e}")
            return jsonify({'error': '프로필 업데이트 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Update profile error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/auth/reset-password', methods=['POST'])
def reset_password():
    """비밀번호 재설정"""
    try:
        data = request.get_json()
        email = data.get('email', '').strip()
        code = data.get('code', '').strip()
        new_password = data.get('new_password', '').strip()
        
        if not email or not code or not new_password:
            return jsonify({'error': '이메일, 인증 코드, 새 비밀번호를 모두 입력해주세요.'}), 400
        
        # 비밀번호 길이 검사
        if len(new_password) < PASSWORD_MIN_LEN:
            return jsonify({'error': f'비밀번호는 {PASSWORD_MIN_LEN}자 이상이어야 해요.'}), 400
        
        # 코드 확인 — 맞는 코드를 아는 것이 곧 이메일 인증이다(저장된 인증 표시를 따로 보지 않는다).
        _ok, _err = _code_check(email, code)
        if not _ok:
            return _err
        
        ensure_users_table()
        db = get_db()
        cursor = db.cursor()
        
        try:
            # 사용자 확인 (일반 로그인 사용자만, 탈퇴하지 않은 사용자만)
            cursor.execute(
                "SELECT id FROM users WHERE email = %s AND provider = 'local' AND deleted_at IS NULL",
                (email,)
            )
            user = cursor.fetchone()
            
            if not user:
                return jsonify({'error': '해당 이메일로 등록된 사용자를 찾을 수 없습니다.'}), 404
            
            # 비밀번호 해싱 및 업데이트
            password_hash = generate_password_hash(new_password)
            print(f"[비밀번호 재설정] 이메일: {email}, 새 비밀번호 해시 생성 완료, 해시 길이: {len(password_hash)}")
            cursor.execute(
                "UPDATE users SET password = %s WHERE email = %s AND provider = 'local'",
                (password_hash, email)
            )
            db.commit()
            print(f"[비밀번호 재설정] 비밀번호 업데이트 완료")
            
            # (코드를 저장하지 않으므로 지울 것이 없다 — 10~20분 뒤 저절로 못 쓰게 된다)
            
            return jsonify({
                'message': '비밀번호가 성공적으로 변경되었습니다.'
            }), 200
            
        except Exception as e:
            db.rollback()
            print(f"Reset password error: {e}")
            return jsonify({'error': '비밀번호 재설정 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Reset password error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

# =====================
# 사용자 재료 및 레시피 관리
# =====================

@_once_per_process
def ensure_user_data_tables():
    """사용자 재료 및 레시피 테이블 생성"""
    db = get_db()
    cursor = db.cursor()
    
    try:
        # 사용자 재료 테이블
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_ingredients (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                name VARCHAR(255) NOT NULL,
                storage_box ENUM('frozen', 'fridge', 'room') NOT NULL,
                expiry_date DATE NULL,
                purchase_date DATE NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                saved_at DATETIME NULL COMMENT '사용자가 저장 버튼을 눌러 저장한 시점',
                INDEX idx_user_id (user_id),
                INDEX idx_storage_box (storage_box),
                INDEX idx_saved_at (saved_at),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        
        # 기존 테이블에 saved_at 컬럼이 없으면 추가
        try:
            cursor.execute("""
                SELECT COUNT(*) as count 
                FROM INFORMATION_SCHEMA.COLUMNS 
                WHERE TABLE_SCHEMA = DATABASE() 
                AND TABLE_NAME = 'user_ingredients' 
                AND COLUMN_NAME = 'saved_at'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                print("[ensure_user_data_tables] saved_at 컬럼 추가 시작")
                cursor.execute("""
                    ALTER TABLE user_ingredients 
                    ADD COLUMN saved_at DATETIME NULL COMMENT '사용자가 저장 버튼을 눌러 저장한 시점' AFTER updated_at
                """)
                # 인덱스가 이미 존재하는지 확인 후 추가
                try:
                    cursor.execute("""
                        SELECT COUNT(*) as count 
                        FROM INFORMATION_SCHEMA.STATISTICS 
                        WHERE TABLE_SCHEMA = DATABASE() 
                        AND TABLE_NAME = 'user_ingredients' 
                        AND INDEX_NAME = 'idx_saved_at'
                    """)
                    idx_result = cursor.fetchone()
                    if not idx_result or idx_result['count'] == 0:
                        cursor.execute("""
                            ALTER TABLE user_ingredients 
                            ADD INDEX idx_saved_at (saved_at)
                        """)
                except Exception as idx_error:
                    print(f"[ensure_user_data_tables] 인덱스 추가 중 오류 (무시 가능): {idx_error}")
                db.commit()
                print("[ensure_user_data_tables] saved_at 컬럼 추가 완료")
        except Exception as e:
            print(f"[ensure_user_data_tables] saved_at 컬럼 추가 중 오류: {e}")
            db.rollback()
        
        # 사용자 기록한 레시피 테이블
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_recorded_recipes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                recipe_id INT NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY unique_user_recipe (user_id, recipe_id),
                INDEX idx_user_id (user_id),
                INDEX idx_recipe_id (recipe_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        
        # 사용자 완료한 레시피 테이블
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_completed_recipes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                recipe_id INT NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY unique_user_recipe (user_id, recipe_id),
                INDEX idx_user_id (user_id),
                INDEX idx_recipe_id (recipe_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)

        # 사용자 즐겨찾기 레시피 테이블
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_favorite_recipes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                recipe_id INT NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY unique_user_recipe (user_id, recipe_id),
                INDEX idx_user_id (user_id),
                INDEX idx_recipe_id (recipe_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)

        # 앱이 추천하지 않은 요리(레시피 DB에 없는 것)를 그냥 오늘 만들었다고만
        # 남기고 싶을 때 쓰는 수동 기록. `recipe_id`가 없어 완료 테이블과는
        # 따로 둔다 — 제목만 있는 메모다. 요리 캘린더에 완료 기록과 같이 섞여
        # 보인다(사용자 요청, 2026-09-14).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_manual_cook_logs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL COMMENT '이 기록의 주인(실제 요리한 사람)',
                added_by_user_id INT NOT NULL COMMENT '버튼을 누른 사람. 본인이면 user_id와 같다',
                log_date DATE NOT NULL,
                title VARCHAR(255) NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_user_date (user_id, log_date),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)

        # 아직 만들지 않은(앞으로 하기로 한) 요리 계획. 예전엔 기기(localStorage)
        # 에만 있어서 그룹원끼리 서로의 계획을 볼 수 없었다 — 완료 기록은 서버에
        # 있어 그룹원끼리 보이는데 계획만 안 보여 "그룹 전체 계획 삭제" 같은
        # 개념 자체가 성립하지 않았다. 완료 기록과 같은 모양으로 서버에도 둔다
        # (기기 저장은 비회원을 위해 그대로 유지 — utils/mealPlan.ts 참고).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_meal_plans (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL COMMENT '이 계획의 주인',
                added_by_user_id INT NOT NULL COMMENT '버튼을 누른 사람. 본인이면 user_id와 같다',
                plan_date DATE NOT NULL,
                recipe_id INT NOT NULL,
                title VARCHAR(255) NOT NULL,
                link TEXT NULL,
                thumbnail TEXT NULL,
                why VARCHAR(255) NULL COMMENT 'AI가 이 날 이걸 고른 이유',
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY unique_user_date_recipe (user_id, plan_date, recipe_id),
                INDEX idx_user_date (user_id, plan_date),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)

        # 가족 구성원이 나 대신(혹은 내 것을) 완료·수동 기록·요리 계획을
        # 추가/삭제했을 때 남기는 알림. 당사자가 다음에 앱을 열면 이 표를 확인해
        # 팝업으로 보여주고, "복구"를 누르면 여기 남긴 스냅샷으로 되돌린다.
        # (가족 대리 추가/삭제 요청, 2026-09-14)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS family_action_notifications (
                id INT AUTO_INCREMENT PRIMARY KEY,
                target_user_id INT NOT NULL COMMENT '알림을 받을 당사자',
                actor_user_id INT NOT NULL COMMENT '대신 처리한 사람',
                action_type VARCHAR(10) NOT NULL COMMENT "'add' 또는 'delete'",
                entity_type VARCHAR(20) NOT NULL COMMENT "'completed_recipe'/'manual_log'/'meal_plan'",
                recipe_id INT NULL,
                manual_log_id INT NULL COMMENT '삭제된 수동 기록의 원래 id(참조용, 복구 시 새 id 발급)',
                title VARCHAR(255) NOT NULL COMMENT '알림에 보여줄 이름',
                snapshot_log_date DATE NULL COMMENT '수동 기록·요리 계획 삭제 복구용 날짜',
                snapshot_created_at DATETIME NULL COMMENT '완료 기록 삭제 복구용(원래 완료 시각)',
                snapshot_link TEXT NULL COMMENT '요리 계획 삭제 복구용',
                snapshot_thumbnail TEXT NULL COMMENT '요리 계획 삭제 복구용',
                read_at DATETIME NULL,
                undone_at DATETIME NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_target_unread (target_user_id, read_at),
                FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)

        # `family_action_notifications`가 먼저 배포된 뒤에 snapshot_link/
        # snapshot_thumbnail(요리 계획 복구용)을 추가했다 — 기존 테이블에는
        # `CREATE TABLE IF NOT EXISTS`가 안 먹으므로 없으면 직접 붙인다.
        for col, ddl in (
            ('snapshot_link', "ALTER TABLE family_action_notifications ADD COLUMN snapshot_link TEXT NULL COMMENT '요리 계획 삭제 복구용' AFTER snapshot_created_at"),
            ('snapshot_thumbnail', "ALTER TABLE family_action_notifications ADD COLUMN snapshot_thumbnail TEXT NULL COMMENT '요리 계획 삭제 복구용' AFTER snapshot_link"),
        ):
            try:
                cursor.execute(
                    """SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
                       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'family_action_notifications'
                       AND COLUMN_NAME = %s""",
                    (col,)
                )
                if cursor.fetchone()['c'] == 0:
                    cursor.execute(ddl)
            except Exception as e:
                print(f"[ensure_user_data_tables] family_action_notifications.{col} 추가 중 오류: {e}")

        db.commit()
    except Exception as e:
        db.rollback()
        print(f"Error creating user data tables: {e}")
        return False  # 실패는 기억하지 않는다 — 다음 요청이 다시 해 본다
    finally:
        db.close()


# =====================
# 가족 그룹(household) / 초대 코드
#
# 같은 냉장고를 쓰는 가족이 각자 계정으로 접속해도 재료를 공유할 수 있게
# 하는 기능. 스키마를 크게 바꾸는 대신, "그룹에 속한 사용자의 냉장고 재료는
# 그룹을 만든 사람(storage_user_id)의 user_ingredients 행을 그대로 읽고
# 쓴다"는 리다이렉션 방식을 쓴다 — user_ingredients 테이블 구조도, 기존
# get/save 엔드포인트를 부르는 프론트 코드도 전혀 바꿀 필요가 없다.
#
# 즐겨찾기/완료/기록 레시피는 의도적으로 그룹과 무관하게 계정별로 그대로
# 둔다 — 취향 데이터라 합치면 "누가 좋아했는지"가 사라지기 때문. 그룹
# 화면에서 "OO님이 즐겨찾기함" 배지로 보여주는 건 범위 밖으로 남겨둔다.
# =====================

@_once_per_process
def ensure_households_table():
    """households 테이블 생성 + users.household_id 컬럼 추가"""
    db = get_db()
    cursor = db.cursor()

    try:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS households (
                id INT AUTO_INCREMENT PRIMARY KEY,
                invite_code VARCHAR(12) NOT NULL,
                storage_user_id INT NOT NULL COMMENT '이 그룹의 냉장고 재료가 실제로 저장되는 계정',
                created_by INT NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY unique_invite_code (invite_code),
                INDEX idx_storage_user_id (storage_user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        db.commit()

        # 새로 참여하는 사람이 자기 재료를 그룹 재료에 합칠 수 있는지.
        # 기존 그룹원 입장에서는 낯선 사람의 재료가 마음대로 섞이는 게 싫을 수
        # 있으므로, 그룹 차원에서 아예 막아 둘 수 있게 한다(그룹원 누구나 변경 가능
        # — "모두 동등" 원칙). 꺼두면 참여자가 뭘 선택하든 항상 개인 재료를
        # 보존한 채로 참여하게 된다.
        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'households'
                AND COLUMN_NAME = 'allow_ingredient_merge'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE households ADD COLUMN allow_ingredient_merge TINYINT(1) NOT NULL DEFAULT 1")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] allow_ingredient_merge 컬럼 추가 중 오류: {e}")
            db.rollback()

        # 기존 users 테이블에 household_id 컬럼이 없으면 추가
        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'users'
                AND COLUMN_NAME = 'household_id'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE users ADD COLUMN household_id INT NULL")
                cursor.execute("ALTER TABLE users ADD INDEX idx_household_id (household_id)")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] household_id 컬럼 추가 중 오류: {e}")
            db.rollback()

        # 그룹에서 내 즐겨찾기/완료/기록을 다른 멤버에게도 보여줄지(배지 표시용).
        # 참여할 때 사용자가 고를 수 있고, 기본값은 보여주기(1).
        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'users'
                AND COLUMN_NAME = 'share_recipe_actions'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE users ADD COLUMN share_recipe_actions TINYINT(1) NOT NULL DEFAULT 1")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] share_recipe_actions 컬럼 추가 중 오류: {e}")
            db.rollback()

        # 그룹 참여 시 "내 재료를 그룹에 합쳤는지" 기록.
        # 합친 적이 없으면(merge_ingredients=false로 참여), 그룹을 나갈 때 그룹의
        # 현재 재료가 아니라 참여 전 내 개인 재료를 그대로 돌려받아야 한다 —
        # 한 번도 섞이지 않았던 재료이므로 원래 그대로 보존해 주는 게 맞다.
        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'users'
                AND COLUMN_NAME = 'ingredients_merged'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE users ADD COLUMN ingredients_merged TINYINT(1) NOT NULL DEFAULT 0")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] ingredients_merged 컬럼 추가 중 오류: {e}")
            db.rollback()

        # 요리 캘린더의 "이번 달 목표" 달성률용. 처음부터 설정해야 하는 건
        # 번거로우니 기본값(월 20회)을 채워 둔다.
        # users.monthly_cooking_goal: 그룹이 없을 때(혼자) 쓰는 개인 목표.
        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'users'
                AND COLUMN_NAME = 'monthly_cooking_goal'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE users ADD COLUMN monthly_cooking_goal INT NOT NULL DEFAULT 20")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] monthly_cooking_goal 컬럼 추가 중 오류: {e}")
            db.rollback()

        # households.monthly_cooking_goal: 그룹에 속해 있을 때는 이 값이
        # 목표다 — 개인별로 따로 갖는 게 아니라 그룹 전체가 공유하는 하나의
        # 목표. 그룹원 누구나 바꿀 수 있다("모두 동등" 원칙, allow_ingredient_merge와
        # 같은 방식).
        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'households'
                AND COLUMN_NAME = 'monthly_cooking_goal'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE households ADD COLUMN monthly_cooking_goal INT NOT NULL DEFAULT 20")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] households.monthly_cooking_goal 컬럼 추가 중 오류: {e}")
            db.rollback()

        # 절약액 추정에 쓰는 "실제 같이 먹는 인원수". 계정 수(연동된 멤버 수)와
        # 다를 수 있다 — 아이가 있으면 계정은 없어도 같이 먹으니까. NULL이면
        # 계정 수(그룹) 또는 1(혼자)을 기본값으로 대신 쓴다.
        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'households'
                AND COLUMN_NAME = 'family_size'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE households ADD COLUMN family_size INT NULL")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] households.family_size 컬럼 추가 중 오류: {e}")
            db.rollback()

        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'users'
                AND COLUMN_NAME = 'family_size'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE users ADD COLUMN family_size INT NULL")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] users.family_size 컬럼 추가 중 오류: {e}")
            db.rollback()

        # 절약액 추정에 쓰는 "한 끼당 절약액". 기본은 8,000원이지만 지역/식습관에
        # 따라 체감이 다를 수 있어 식구 수처럼 직접 조정 가능하게 한다. NULL이면
        # ESTIMATED_SAVINGS_PER_MEAL_DEFAULT(8,000원)를 대신 쓴다.
        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'households'
                AND COLUMN_NAME = 'savings_per_meal'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE households ADD COLUMN savings_per_meal INT NULL")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] households.savings_per_meal 컬럼 추가 중 오류: {e}")
            db.rollback()

        try:
            cursor.execute("""
                SELECT COUNT(*) as count
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'users'
                AND COLUMN_NAME = 'savings_per_meal'
            """)
            result = cursor.fetchone()
            if result and result['count'] == 0:
                cursor.execute("ALTER TABLE users ADD COLUMN savings_per_meal INT NULL")
                db.commit()
        except Exception as e:
            print(f"[ensure_households_table] users.savings_per_meal 컬럼 추가 중 오류: {e}")
            db.rollback()

        # 즐겨찾기/완료/기록 비공개인 멤버에게 "공유해 달라"고 요청하는 기능용.
        # 앱을 완전히 꺼도 오는 푸시 알림까지는 아니고, 앱을 열었을 때(마이페이지
        # 진입 시) 대기 중인 요청이 있으면 팝업으로 물어보는 정도로 범위를 좁혔다.
        try:
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS household_share_requests (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    household_id INT NOT NULL,
                    requester_id INT NOT NULL,
                    target_id INT NOT NULL,
                    status VARCHAR(20) NOT NULL DEFAULT 'pending',
                    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    responded_at DATETIME NULL,
                    INDEX idx_target_status (target_id, status),
                    INDEX idx_household (household_id)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            """)
            db.commit()
        except Exception as e:
            print(f"[ensure_households_table] household_share_requests 생성 중 오류: {e}")
            db.rollback()
    except Exception as e:
        db.rollback()
        print(f"Error creating households table: {e}")
        return False  # 실패는 기억하지 않는다 — 다음 요청이 다시 해 본다
    finally:
        db.close()


def generate_invite_code():
    """0/O, 1/I/L처럼 헷갈리기 쉬운 문자를 뺀 8자리 초대 코드"""
    alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
    return ''.join(secrets.choice(alphabet) for _ in range(8))


def get_household_by_user(cursor, user_id):
    """user_id가 속한 household row (없으면 None)"""
    cursor.execute(
        """SELECT h.* FROM households h
           INNER JOIN users u ON u.household_id = h.id
           WHERE u.id = %s""",
        (user_id,)
    )
    return cursor.fetchone()


def resolve_ingredient_storage_user_id(cursor, user_id):
    """이 user의 냉장고 재료를 실제로 읽고 쓸 user_id.
    그룹에 속해 있으면 그룹의 storage_user_id, 아니면 자기 자신."""
    household = get_household_by_user(cursor, user_id)
    return household['storage_user_id'] if household else user_id


def is_same_household(cursor, user_id_a, user_id_b):
    """두 사용자가 같은 그룹(household) 소속인가. 완료·기록 등을 **대신**
    처리하는 요청을 허용할지 판단하는 기준이다 — 남남끼리는 안 된다."""
    if user_id_a == user_id_b:
        return True
    household = get_household_by_user(cursor, user_id_a)
    if not household:
        return False
    cursor.execute(
        "SELECT 1 FROM users WHERE id = %s AND household_id = %s AND deleted_at IS NULL",
        (user_id_b, household['id'])
    )
    return cursor.fetchone() is not None


def record_family_action_notification(
    cursor, *, target_user_id, actor_user_id, action_type, entity_type, title,
    recipe_id=None, manual_log_id=None, snapshot_log_date=None, snapshot_created_at=None,
    snapshot_link=None, snapshot_thumbnail=None,
):
    """가족이 나 대신 뭔가를 추가/삭제했을 때 당사자에게 남길 알림.

    본인이 스스로 한 일이면(actor == target) 알릴 이유가 없어 아무것도
    남기지 않는다 — 호출부에서 매번 조건을 검사하지 않아도 되게 여기서 막는다."""
    if actor_user_id == target_user_id:
        return
    cursor.execute(
        """INSERT INTO family_action_notifications
           (target_user_id, actor_user_id, action_type, entity_type, recipe_id,
            manual_log_id, title, snapshot_log_date, snapshot_created_at,
            snapshot_link, snapshot_thumbnail, created_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW())""",
        (target_user_id, actor_user_id, action_type, entity_type, recipe_id,
         manual_log_id, title, snapshot_log_date, snapshot_created_at,
         snapshot_link, snapshot_thumbnail)
    )


def _delete_meal_plan_with_notification(cursor, user_id, actor_user_id, plan_date, recipe_id):
    """요리 계획 한 끼를 지우고, 대신 지운 것이면 복구용 알림을 남긴다.
    `save_user_meal_plans`(overwrite 모드)와 `delete_user_meal_plans` 둘 다 쓴다."""
    cursor.execute(
        "SELECT title, link, thumbnail FROM user_meal_plans WHERE user_id = %s AND plan_date = %s AND recipe_id = %s",
        (user_id, plan_date, recipe_id)
    )
    existing = cursor.fetchone()
    if not existing:
        return
    cursor.execute(
        "DELETE FROM user_meal_plans WHERE user_id = %s AND plan_date = %s AND recipe_id = %s",
        (user_id, plan_date, recipe_id)
    )
    if actor_user_id != user_id:
        record_family_action_notification(
            cursor, target_user_id=user_id, actor_user_id=actor_user_id,
            action_type='delete', entity_type='meal_plan',
            title=existing['title'], recipe_id=recipe_id, snapshot_log_date=plan_date,
            snapshot_link=existing['link'], snapshot_thumbnail=existing['thumbnail'],
        )


def _issue_unique_invite_code(cursor):
    invite_code = generate_invite_code()
    for _ in range(5):
        cursor.execute("SELECT id FROM households WHERE invite_code = %s", (invite_code,))
        if not cursor.fetchone():
            break
        invite_code = generate_invite_code()
    return invite_code


@app.route('/api/households/me', methods=['GET'])
def get_my_household():
    """내가 속한 그룹 정보. 그룹이 없으면 in_household: false"""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if not household:
                return jsonify({'in_household': False}), 200

            cursor.execute(
                """SELECT id, nickname, share_recipe_actions, ingredients_merged FROM users
                   WHERE household_id = %s AND deleted_at IS NULL ORDER BY id ASC""",
                (household['id'],)
            )
            members = cursor.fetchall()
            my_row = next((m for m in members if m['id'] == user_id), None)
            return jsonify({
                'in_household': True,
                'invite_code': household['invite_code'],
                'allow_ingredient_merge': bool(household.get('allow_ingredient_merge', 1)),
                'my_ingredients_merged': bool(my_row['ingredients_merged']) if my_row else False,
                'members': [
                    {'id': m['id'], 'nickname': m['nickname'], 'share_recipe_actions': bool(m['share_recipe_actions'])}
                    for m in members
                ],
            }), 200
        finally:
            db.close()
    except Exception as e:
        print(f"Get my household error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households', methods=['POST'])
def create_household():
    """새 그룹 만들기. 이미 그룹에 속해 있으면 에러.

    keep_ingredients(기본 true): 지금 내 재료를 그대로 그룹 재료로 쓸지.
    false면 빈 상태로 시작한다(내 재료를 비운다 — 그룹의 저장 계정이 곧
    내 계정이라, "가져가지 않기"는 곧 지금 재료를 없애는 것과 같다).
    share_recipe_actions(기본 true): 내 즐겨찾기·완료·기록을 그룹원에게
    보여줄지."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        data = request.get_json(silent=True) or {}
        keep_ingredients = data.get('keep_ingredients', True)
        share_recipe_actions = data.get('share_recipe_actions', True)

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        import fridge_history
        fridge_history.ensure_table(cursor)  # 재료 기록 표(DDL)는 쓰기 전에
        try:
            cursor.execute("SELECT household_id FROM users WHERE id = %s", (user_id,))
            row = cursor.fetchone()
            if row and row['household_id']:
                return jsonify({'error': '이미 그룹에 속해 있습니다. 먼저 그룹에서 나가주세요.'}), 400

            invite_code = _issue_unique_invite_code(cursor)
            cursor.execute(
                "INSERT INTO households (invite_code, storage_user_id, created_by, created_at) VALUES (%s, %s, %s, NOW())",
                (invite_code, user_id, user_id)
            )
            household_id = cursor.lastrowid
            cursor.execute(
                "UPDATE users SET household_id = %s, share_recipe_actions = %s WHERE id = %s",
                (household_id, 1 if share_recipe_actions else 0, user_id)
            )
            if not keep_ingredients:
                before = _fridge_rows(cursor, user_id)
                cursor.execute("DELETE FROM user_ingredients WHERE user_id = %s", (user_id,))
                _record_fridge_change(cursor, user_id, user_id, before, 'household')
            db.commit()
            return jsonify({'invite_code': invite_code}), 201
        except Exception as e:
            db.rollback()
            print(f"Create household error: {e}")
            return jsonify({'error': '그룹 생성 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Create household error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


# 식구 그룹 최대 인원. 이 앱의 "그룹"은 한 집의 냉장고를 같이 쓰는 식구·룸메이트라
# 10명이면 충분하고, 달력의 멤버 색 팔레트(프론트 CookingCalendar `MEMBER_COLORS`)도 10색이다.
# 초대 코드가 새어 나갔을 때 낯선 사람이 무제한으로 들어와 냉장고·기록을 보는 것도 막는다.
# 늘리려면 환경변수 HOUSEHOLD_MAX_MEMBERS 를 바꾸고, 프론트 팔레트도 함께 늘릴 것.
HOUSEHOLD_MAX_MEMBERS = int(os.getenv('HOUSEHOLD_MAX_MEMBERS', '10'))


@app.route('/api/households/join', methods=['POST'])
def join_household():
    """초대 코드로 그룹 참여.

    두 가지를 참여자가 직접 고를 수 있다:
    - merge_ingredients(기본 true): 지금 갖고 있던 개인 재료를 그룹 재료로
      합칠지. 합치면 이름+보관위치가 같은 항목은 하나로 취급하고, 유통기한이
      있는 쪽(둘 다 있으면 더 임박한 날짜)을 남긴다. false면 내 개인 재료는
      건드리지 않고 그룹의 기존 재료만 그대로 보게 된다.
    - share_recipe_actions(기본 true): 내 즐겨찾기·완료·기록을 다른
      그룹원이 배지로 볼 수 있게 할지. 실제 데이터를 합치는 게 아니라
      계정별 기록은 그대로 두고 조회 시점에만 표시 여부를 결정한다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        data = request.get_json() or {}
        invite_code = (data.get('invite_code') or '').strip().upper()
        if not invite_code:
            return jsonify({'error': '초대 코드를 입력해주세요.'}), 400
        merge_ingredients = data.get('merge_ingredients', True)
        share_recipe_actions = data.get('share_recipe_actions', True)

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        import fridge_history
        fridge_history.ensure_table(cursor)  # 재료 기록 표(DDL)는 쓰기 전에
        try:
            cursor.execute("SELECT household_id FROM users WHERE id = %s", (user_id,))
            row = cursor.fetchone()
            if row and row['household_id']:
                return jsonify({'error': '이미 그룹에 속해 있습니다. 먼저 그룹에서 나가주세요.'}), 400

            cursor.execute("SELECT * FROM households WHERE invite_code = %s", (invite_code,))
            household = cursor.fetchone()
            if not household:
                return jsonify({'error': '유효하지 않은 초대 코드입니다.'}), 404

            cursor.execute(
                "SELECT COUNT(*) AS n FROM users WHERE household_id = %s AND deleted_at IS NULL",
                (household['id'],)
            )
            if (cursor.fetchone() or {}).get('n', 0) >= HOUSEHOLD_MAX_MEMBERS:
                return jsonify({
                    'error': f'이 그룹은 인원이 가득 찼어요. (최대 {HOUSEHOLD_MAX_MEMBERS}명)'
                }), 409

            # 그룹이 "새로 들어오는 사람 재료 합치기"를 아예 막아 뒀으면, 참여자가
            # 뭘 골랐든 무시하고 항상 보존(merge 안 함)으로 강제한다 — 기존
            # 그룹원 동의 없이 낯선 재료가 섞이는 걸 막기 위함.
            merge_denied_by_policy = merge_ingredients and not household.get('allow_ingredient_merge', 1)
            if merge_denied_by_policy:
                merge_ingredients = False

            storage_user_id = household['storage_user_id']

            if merge_ingredients:
                cursor.execute(
                    "SELECT name, storage_box, expiry_date, purchase_date FROM user_ingredients WHERE user_id = %s",
                    (user_id,)
                )
                # pymysql은 결과가 0건이면 fetchall()이 list가 아니라 빈 tuple을
                # 돌려준다 — 그 상태로 아래에서 group_ings + personal 을 하면
                # "새 계정이라 개인 재료가 0개"인 아주 흔한 경우에 list+tuple
                # TypeError로 죽는다. list()로 감싸 항상 list를 보장한다.
                personal = list(cursor.fetchall())
                cursor.execute(
                    "SELECT name, storage_box, expiry_date, purchase_date FROM user_ingredients WHERE user_id = %s",
                    (storage_user_id,)
                )
                group_ings = list(cursor.fetchall())

                def better(a, b):
                    if a['expiry_date'] and b['expiry_date']:
                        return a if a['expiry_date'] <= b['expiry_date'] else b
                    return a if a['expiry_date'] else b

                merged = {}
                for ing in group_ings + personal:
                    key = (ing['name'], ing['storage_box'])
                    merged[key] = better(merged[key], ing) if key in merged else ing

                saved_at = datetime.now()
                before = _fridge_rows(cursor, storage_user_id)
                cursor.execute("DELETE FROM user_ingredients WHERE user_id = %s", (storage_user_id,))
                for ing in merged.values():
                    cursor.execute(
                        """INSERT INTO user_ingredients (user_id, name, storage_box, expiry_date, purchase_date, saved_at)
                           VALUES (%s, %s, %s, %s, %s, %s)""",
                        (storage_user_id, ing['name'], ing['storage_box'], ing['expiry_date'], ing['purchase_date'], saved_at)
                    )
                # 그룹 냉장고 기록에 "OO 님이 들어오며 N개 담음" 으로 남는다
                _record_fridge_change(cursor, storage_user_id, user_id, before, 'household')
            # merge_ingredients가 false면 내 개인 재료는 그대로 두고 아무것도
            # 옮기지 않는다 — 그룹에 들어가는 순간부터는 어차피 storage_user_id로
            # 리다이렉션되어 그룹의 기존 재료를 보게 된다.

            cursor.execute(
                "UPDATE users SET household_id = %s, share_recipe_actions = %s, ingredients_merged = %s WHERE id = %s",
                (household['id'], 1 if share_recipe_actions else 0, 1 if merge_ingredients else 0, user_id)
            )
            db.commit()
            return jsonify({
                'message': '그룹에 참여했습니다.',
                'merge_denied_by_policy': merge_denied_by_policy,
            }), 200
        except Exception as e:
            db.rollback()
            print(f"Join household error: {e}")
            return jsonify({'error': '그룹 참여 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Join household error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


def _fridge_rows(cursor, storage_user_id):
    """재료 기록(fridge_history.diff)에 넣을 모양으로 지금 냉장고를 읽는다."""
    cursor.execute(
        "SELECT name, storage_box, expiry_date, purchase_date FROM user_ingredients WHERE user_id = %s",
        (storage_user_id,),
    )
    return [{'name': r['name'], 'box': r['storage_box'], 'expiry': r['expiry_date'], 'purchase': r['purchase_date']}
            for r in cursor.fetchall()]


def _record_fridge_change(cursor, storage_user_id, actor_user_id, before, source):
    """그룹 만들기·참여·나가기처럼 저장 API 밖에서 냉장고가 바뀐 것도 「재료 기록」에 남긴다(2026-10-19).
    예전엔 남지 않아서 재료가 '말없이' 사라진 것처럼 보였다. 기록이 실패해도 본 작업은 살린다.
    호출 전에 fridge_history.ensure_table 을 불러 둘 것(DDL 은 진행 중인 트랜잭션을 커밋한다)."""
    import fridge_history
    try:
        cursor.execute("SAVEPOINT fridge_household_sp")
        fridge_history.record(cursor, storage_user_id, actor_user_id,
                              fridge_history.diff(before, _fridge_rows(cursor, storage_user_id)),
                              source=source, client=request.headers.get('User-Agent'))
    except Exception as e:
        cursor.execute("ROLLBACK TO SAVEPOINT fridge_household_sp")
        print(f'[household] 재료 기록 실패(무시): {e}')


def _copy_ingredients(cursor, from_user_id, to_user_id, saved_at):
    """from_user_id의 현재 재료를 그대로 to_user_id 소유로 복사(덮어쓰기)."""
    cursor.execute(
        "SELECT name, storage_box, expiry_date, purchase_date FROM user_ingredients WHERE user_id = %s",
        (from_user_id,)
    )
    rows = cursor.fetchall()
    cursor.execute("DELETE FROM user_ingredients WHERE user_id = %s", (to_user_id,))
    for row in rows:
        cursor.execute(
            """INSERT INTO user_ingredients (user_id, name, storage_box, expiry_date, purchase_date, saved_at)
               VALUES (%s, %s, %s, %s, %s, %s)""",
            (to_user_id, row['name'], row['storage_box'], row['expiry_date'], row['purchase_date'], saved_at)
        )


@app.route('/api/households/leave', methods=['POST'])
def leave_household():
    """그룹에서 나가기.

    - 참여할 때 내 재료를 그룹에 합쳤던 사람(ingredients_merged=1): 나가는 시점의
      **그룹 재료 스냅샷**을 그대로 들고 나간다 — 가족과 냉장고를 나눠 쓰다가
      분가하면서 지금 있는 재료를 챙겨 나가는 것과 같은 그림.
    - 합친 적이 없는 사람(merge_ingredients=false로 참여): 애초에 자기 재료를
      그룹에 섞은 적이 없으므로, **참여 전 개인 재료**가 그대로 보존돼 있다가
      그대로 돌아온다 — 나갈 때 그룹의 최신 상태로 덮어쓰지 않는다.
    - 그룹을 만든 사람(그룹의 storage_user_id 본인)이 나가는 경우: 남은 멤버가
      있으면 그 사람 쪽으로 저장 위치를 옮겨준다(데이터는 그대로 복사) — 남은
      사람들이 계속 같은 데이터를 보게 하기 위함. 내 몫은 원래 있던 자리에
      그대로 남으므로(같은 행이었으므로) 따로 처리할 게 없다.

    즐겨찾기/완료/기록은 애초에 그룹과 무관하게 항상 계정별 개인 기록이었으므로
    나가도 전혀 바뀌지 않는다.
    """
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        import fridge_history
        fridge_history.ensure_table(cursor)  # 재료 기록 표(DDL)는 쓰기 전에
        try:
            household = get_household_by_user(cursor, user_id)
            if not household:
                return jsonify({'error': '속한 그룹이 없습니다.'}), 400

            cursor.execute("SELECT ingredients_merged FROM users WHERE id = %s", (user_id,))
            row = cursor.fetchone()
            ingredients_merged = bool(row and row['ingredients_merged'])

            storage_user_id = household['storage_user_id']
            saved_at = datetime.now()

            if storage_user_id == user_id:
                # 내가 이 그룹의 저장 계정이었던 경우, 남은 멤버가 있으면
                # 그 사람 쪽으로 저장 위치를 옮겨준다(데이터는 그대로 복사).
                cursor.execute(
                    "SELECT id FROM users WHERE household_id = %s AND id != %s ORDER BY id ASC LIMIT 1",
                    (household['id'], user_id)
                )
                next_owner = cursor.fetchone()
                if next_owner:
                    _copy_ingredients(cursor, storage_user_id, next_owner['id'], saved_at)
                    cursor.execute(
                        "UPDATE households SET storage_user_id = %s WHERE id = %s",
                        (next_owner['id'], household['id'])
                    )
                # 남은 멤버가 없으면 내 재료가 곧 그룹 재료였으므로 따로 복사할 것도 없다.
            elif ingredients_merged:
                # 예전에 내 재료를 그룹에 합쳤다면, 지금 그룹 재료를 그대로 복사해 온다.
                before = _fridge_rows(cursor, user_id)
                _copy_ingredients(cursor, storage_user_id, user_id, saved_at)
                _record_fridge_change(cursor, user_id, user_id, before, 'household')
            # else: 합친 적이 없으면 내 user_ingredients 행은 참여 이후 한 번도
            # 건드리지 않았으므로 — 참여 전 재료가 이미 그대로 보존돼 있다.

            cursor.execute(
                "UPDATE users SET household_id = NULL, ingredients_merged = 0 WHERE id = %s",
                (user_id,)
            )
            db.commit()
            return jsonify({'message': '그룹에서 나갔습니다.'}), 200
        except Exception as e:
            db.rollback()
            print(f"Leave household error: {e}")
            return jsonify({'error': '그룹 나가기 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Leave household error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/regenerate-code', methods=['POST'])
def regenerate_household_code():
    """초대 코드 재발급 (코드가 원치 않는 곳에 퍼졌을 때 등). 그룹원 누구나 가능."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if not household:
                return jsonify({'error': '속한 그룹이 없습니다.'}), 400

            invite_code = _issue_unique_invite_code(cursor)
            cursor.execute("UPDATE households SET invite_code = %s WHERE id = %s", (invite_code, household['id']))
            db.commit()
            return jsonify({'invite_code': invite_code}), 200
        except Exception as e:
            db.rollback()
            print(f"Regenerate household code error: {e}")
            return jsonify({'error': '초대 코드 재발급 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Regenerate household code error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/settings', methods=['POST'])
def update_household_settings():
    """그룹 설정 변경. 지금은 allow_ingredient_merge 하나뿐 — 새로 들어오는
    사람이 자기 재료를 그룹 재료에 합칠 수 있게 허용할지. 그룹원 누구나 바꿀 수
    있다("모두 동등" 원칙)."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        data = request.get_json() or {}
        if 'allow_ingredient_merge' not in data:
            return jsonify({'error': '변경할 설정이 없습니다.'}), 400
        allow_ingredient_merge = bool(data.get('allow_ingredient_merge'))

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if not household:
                return jsonify({'error': '속한 그룹이 없습니다.'}), 400

            cursor.execute(
                "UPDATE households SET allow_ingredient_merge = %s WHERE id = %s",
                (1 if allow_ingredient_merge else 0, household['id'])
            )
            db.commit()
            return jsonify({'allow_ingredient_merge': allow_ingredient_merge}), 200
        except Exception as e:
            db.rollback()
            print(f"Update household settings error: {e}")
            return jsonify({'error': '설정 변경 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Update household settings error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/members/<int:member_id>/stats', methods=['GET'])
def get_household_member_stats(member_id):
    """같은 그룹원의 즐겨찾기/완료/기록 개수 요약. 공유 요청 팝업에서
    "이 사람 활동이 이 정도예요" 를 보여주는 용도라 개수만 준다(목록 아님)."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if not household:
                return jsonify({'error': '속한 그룹이 없습니다.'}), 400
            cursor.execute(
                "SELECT id, nickname FROM users WHERE id = %s AND household_id = %s",
                (member_id, household['id'])
            )
            member = cursor.fetchone()
            if not member:
                return jsonify({'error': '같은 그룹의 멤버가 아닙니다.'}), 403

            counts = {}
            for key, table in _HOUSEHOLD_ACTION_TABLES.items():
                cursor.execute(f"SELECT COUNT(*) as c FROM {table} WHERE user_id = %s", (member_id,))
                counts[key] = cursor.fetchone()['c']

            return jsonify({'nickname': member['nickname'], **counts}), 200
        finally:
            db.close()
    except Exception as e:
        print(f"Get household member stats error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


# 레시피를 가족에게 푸시로 보내기(2026-10-16 사용자 요청) — 레시피 카드 「공유」에서 그룹이 있으면 고른다.
# 「OOO님이 레시피를 보냈어요 / "제목"」 알림을 누르면 냉장고요리에서 그 레시피 패널이 열리고,
# 닫을 때 「언제 해먹을까요?」를 묻는다(프론트 RecipeShareOpener). 발송은 push_send(서버에서 바로).
SHARE_PUSH_HOURLY_LIMIT = 30


def ensure_recipe_shares_table(cursor):
    cursor.execute(
        """CREATE TABLE IF NOT EXISTS recipe_shares (
               id INT AUTO_INCREMENT PRIMARY KEY,
               from_user_id INT NOT NULL,
               to_user_id INT NOT NULL,
               recipe_id INT NOT NULL,
               delivered INT NOT NULL DEFAULT 0,
               created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
               INDEX idx_from_time (from_user_id, created_at),
               INDEX idx_to_time (to_user_id, created_at)
           ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""
    )


@app.route('/api/households/share-recipe', methods=['POST'])
def share_recipe_to_household():
    """같은 가족 그룹 식구에게 레시피를 푸시로 보낸다. body: {recipe_id, to_user_ids?(없으면 나 빼고 전원)}"""
    user_id, err = _auth_user_id()
    if err:
        return err
    data = request.get_json() or {}
    try:
        recipe_id = int(data.get('recipe_id'))
    except (TypeError, ValueError):
        return jsonify({'error': 'recipe_id가 필요합니다.'}), 400
    wanted = data.get('to_user_ids')

    ensure_households_table()
    ensure_push_device_tokens_table()
    ensure_push_subscriptions_table()
    db = get_db()
    cursor = db.cursor()
    try:
        household = get_household_by_user(cursor, user_id)
        if not household:
            return jsonify({'error': '가족 그룹이 없어요.'}), 400
        cursor.execute(
            "SELECT id, nickname FROM users WHERE household_id = %s AND deleted_at IS NULL",
            (household['id'],)
        )
        members = {m['id']: m for m in cursor.fetchall()}
        me = members.get(user_id)
        others = [uid for uid in members if uid != user_id]
        if isinstance(wanted, list) and wanted:
            targets = [int(u) for u in wanted if str(u).isdigit() and int(u) in others]
        else:
            targets = others
        if not targets:
            return jsonify({'error': '보낼 식구가 없어요.'}), 400

        ensure_recipe_shares_table(cursor)
        cursor.execute(
            "SELECT COUNT(*) AS n FROM recipe_shares WHERE from_user_id = %s AND created_at > NOW() - INTERVAL 1 HOUR",
            (user_id,)
        )
        if (cursor.fetchone() or {}).get('n', 0) >= SHARE_PUSH_HOURLY_LIMIT:
            return jsonify({'error': '잠시 후 다시 보내 주세요.'}), 429

        cursor.execute("SELECT title FROM recipes WHERE id = %s", (recipe_id,))
        row = cursor.fetchone()
        if not row:
            return jsonify({'error': '레시피를 찾을 수 없어요.'}), 404
        title = (row['title'] or '').strip()
        if len(title) > 60:
            title = title[:58] + '…'
        sender = (me or {}).get('nickname') or '식구'
        from push_send import send_to_users
        results = send_to_users(
            cursor, targets,
            title=f"{sender}님이 레시피를 보냈어요",
            body=f"“{title}”",
            url=f"/recipe-list?open={recipe_id}&from=family",
            channel_id="family",
        )
        for uid in targets:
            cursor.execute(
                "INSERT INTO recipe_shares (from_user_id, to_user_id, recipe_id, delivered) VALUES (%s, %s, %s, %s)",
                (user_id, uid, recipe_id, results[uid]['sent'])
            )
        db.commit()
        return jsonify({
            'ok': True,
            'recipients': [
                {'id': uid, 'nickname': members[uid]['nickname'], 'delivered': results[uid]['sent']}
                for uid in targets
            ],
        }), 200
    except Exception as e:
        print(f"share_recipe_to_household error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500
    finally:
        db.close()


@app.route('/api/households/share-requests', methods=['POST'])
def create_share_request():
    """"내 즐겨찾기 등을 그룹에 공유해 달라" 요청 보내기. 대상이 이미
    공유 중이면(share_recipe_actions=1) 보낼 이유가 없으니 막는다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        data = request.get_json() or {}
        target_id = data.get('target_id')
        if not target_id:
            return jsonify({'error': 'target_id가 필요합니다.'}), 400

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if not household:
                return jsonify({'error': '속한 그룹이 없습니다.'}), 400

            cursor.execute(
                "SELECT id, share_recipe_actions FROM users WHERE id = %s AND household_id = %s",
                (target_id, household['id'])
            )
            target = cursor.fetchone()
            if not target:
                return jsonify({'error': '같은 그룹의 멤버가 아닙니다.'}), 403
            if target['share_recipe_actions']:
                return jsonify({'error': '이미 공유 중인 멤버예요.'}), 400

            cursor.execute(
                """SELECT id FROM household_share_requests
                   WHERE household_id = %s AND requester_id = %s AND target_id = %s AND status = 'pending'""",
                (household['id'], user_id, target_id)
            )
            if cursor.fetchone():
                return jsonify({'error': '이미 요청을 보냈어요. 응답을 기다려주세요.'}), 400

            cursor.execute(
                """INSERT INTO household_share_requests (household_id, requester_id, target_id, created_at)
                   VALUES (%s, %s, %s, NOW())""",
                (household['id'], user_id, target_id)
            )
            db.commit()
            return jsonify({'message': '공유 요청을 보냈어요.'}), 201
        except Exception as e:
            db.rollback()
            print(f"Create share request error: {e}")
            return jsonify({'error': '요청 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Create share request error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/share-requests/pending', methods=['GET'])
def get_pending_share_requests():
    """내가 응답해야 할(target_id=나) 대기 중인 공유 요청. 앱을 열 때(마이페이지
    진입 시) 이걸 확인해서 팝업으로 물어본다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute(
                """SELECT r.id, r.requester_id, u.nickname AS requester_nickname, r.created_at
                   FROM household_share_requests r
                   INNER JOIN users u ON u.id = r.requester_id
                   WHERE r.target_id = %s AND r.status = 'pending'
                   ORDER BY r.created_at ASC""",
                (user_id,)
            )
            rows = cursor.fetchall()
            for row in rows:
                row['created_at'] = row['created_at'].isoformat()
            return jsonify({'requests': rows}), 200
        finally:
            db.close()
    except Exception as e:
        print(f"Get pending share requests error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/share-requests/<int:request_id>/respond', methods=['POST'])
def respond_share_request(request_id):
    """공유 요청 수락/거절. 수락하면 내(target) share_recipe_actions를 켠다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        data = request.get_json() or {}
        accept = bool(data.get('accept'))

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute(
                "SELECT * FROM household_share_requests WHERE id = %s AND target_id = %s AND status = 'pending'",
                (request_id, user_id)
            )
            req = cursor.fetchone()
            if not req:
                return jsonify({'error': '요청을 찾을 수 없습니다.'}), 404

            cursor.execute(
                "UPDATE household_share_requests SET status = %s, responded_at = NOW() WHERE id = %s",
                ('accepted' if accept else 'declined', request_id)
            )
            if accept:
                cursor.execute("UPDATE users SET share_recipe_actions = 1 WHERE id = %s", (user_id,))
            db.commit()
            return jsonify({'accepted': accept}), 200
        except Exception as e:
            db.rollback()
            print(f"Respond share request error: {e}")
            return jsonify({'error': '응답 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Respond share request error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/my-sharing', methods=['POST'])
def update_my_sharing():
    """내 즐겨찾기·완료·기록 공유 여부를 내가 직접 켜고 끈다.

    전에는 끄고 나면 다른 그룹원이 "공유 요청"을 보내고 내가 수락해야만
    다시 켜지는 경로만 있었다 — 정작 본인이 스스로 켜고 싶을 때 그럴
    방법이 없었다. 그룹 여부와 무관하게(그룹을 나중에 만들 수도 있으니)
    항상 허용한다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        data = request.get_json() or {}
        share = bool(data.get('share_recipe_actions'))

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute("UPDATE users SET share_recipe_actions = %s WHERE id = %s", (1 if share else 0, user_id))
            db.commit()
            return jsonify({'share_recipe_actions': share}), 200
        except Exception as e:
            db.rollback()
            print(f"Update my sharing error: {e}")
            return jsonify({'error': '설정 변경 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Update my sharing error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


_HOUSEHOLD_ACTION_TABLES = {
    'favorite': 'user_favorite_recipes',
    'completed': 'user_completed_recipes',
    'recorded': 'user_recorded_recipes',
}


def _get_household_action_recipes(user_id, action):
    """그룹원 전체(+나 자신은 항상 포함)의 즐겨찾기/완료/기록 레시피를
    하나로 합친 목록. 같은 레시피를 여러 명이 했으면 한 장으로 합치고
    'acted_by'에 누가 했는지 닉네임을 전부 담아 준다.

    실제로 레코드를 합치는 게 아니라 조회 시점에만 모으는 것이라, 계정별
    user_favorite_recipes 등은 그대로 유지된다(개인 기록 원칙). 그룹이
    없으면 자연스럽게 "내 기록만 있는 목록"이 된다.

    share_recipe_actions=0인 멤버는 **다른 사람에게는** 안 보이지만, 본인
    자신에게는 항상 보여야 하므로 요청한 user_id는 그 값과 무관하게 포함한다.
    """
    table = _HOUSEHOLD_ACTION_TABLES[action]
    ensure_households_table()
    ensure_user_data_tables()
    db = get_db()
    cursor = db.cursor()
    try:
        household = get_household_by_user(cursor, user_id)
        if household:
            cursor.execute(
                """SELECT id FROM users WHERE household_id = %s AND deleted_at IS NULL
                   AND (share_recipe_actions = 1 OR id = %s)""",
                (household['id'], user_id)
            )
            member_ids = [r['id'] for r in cursor.fetchall()]
        else:
            member_ids = []
        if user_id not in member_ids:
            member_ids.append(user_id)

        placeholders = ','.join(['%s'] * len(member_ids))
        cursor.execute(
            f"""SELECT r.*, MAX(action.created_at) AS user_saved_at,
                       GROUP_CONCAT(DISTINCT u.nickname ORDER BY u.nickname SEPARATOR '||') AS acted_by_raw,
                       GROUP_CONCAT(CONCAT(u.nickname, '@@', DATE_FORMAT(action.created_at, '%%Y-%%m-%%dT%%H:%%i:%%s'))
                                    ORDER BY action.created_at DESC SEPARATOR '||') AS acted_at_raw
                FROM recipes r
                INNER JOIN {table} action ON r.id = action.recipe_id
                INNER JOIN users u ON u.id = action.user_id
                WHERE action.user_id IN ({placeholders})
                GROUP BY r.id
                ORDER BY user_saved_at DESC, r.id DESC""",
            member_ids
        )
        rows = cursor.fetchall()
        for row in rows:
            raw = row.pop('acted_by_raw', None) or ''
            row['acted_by'] = raw.split('||') if raw else []
            # **누가 언제** — 사람마다 가장 최근 시각 하나씩, 최근 순. 마이페이지 완료
            # 목록 카드에 "도아아빠 · 9/13" 처럼 띄우려고 준다(2026-09-15 요청).
            # 시각은 KST 로 저장된 값을 시간대 표시 없이 그대로 준다 — jsonify 가
            # datetime 에 'GMT' 를 붙여 브라우저가 9시간 밀어 읽는 일을 피한다.
            acted = []
            seen_nicks = set()
            for part in (row.pop('acted_at_raw', None) or '').split('||'):
                if '@@' not in part:
                    continue
                nick, at = part.rsplit('@@', 1)
                if nick in seen_nicks:
                    continue
                seen_nicks.add(nick)
                acted.append({'nickname': nick, 'at': at})
            row['acted'] = acted
        return rows
    finally:
        db.close()


def _household_action_recipes_endpoint(action):
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        recipes = _get_household_action_recipes(user_id, action)
        return jsonify({'recipes': recipes}), 200
    except Exception as e:
        print(f"Get household {action} recipes error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/me/favorite-recipes', methods=['GET'])
def get_household_favorite_recipes():
    """그룹원 전체(+나)의 즐겨찾기 레시피를 합친 목록. 마이페이지의
    '내가 즐겨찾는 레시피' 영역이 그룹에 속해 있을 때 이 엔드포인트를 쓴다."""
    return _household_action_recipes_endpoint('favorite')


@app.route('/api/households/me/completed-recipes', methods=['GET'])
def get_household_completed_recipes():
    """그룹원 전체(+나)의 완료 레시피를 합친 목록."""
    return _household_action_recipes_endpoint('completed')


@app.route('/api/households/me/recorded-recipes', methods=['GET'])
def get_household_recorded_recipes():
    """그룹원 전체(+나)의 기록 레시피를 합친 목록."""
    return _household_action_recipes_endpoint('recorded')


@app.route('/api/households/me/monthly-progress', methods=['GET'])
def get_household_monthly_progress():
    """달마다 **누가 몇 번** 했는지.

    왜 필요한가: 목표 카드는 `이번 달` 하나만 말한다. 지난달엔 얼마나 했는지,
    식구 중 누가 얼마나 했는지는 아무 데도 안 남는다 — 목표를 세워 두는 의미가
    "이번 달 게이지" 로만 끝난다.

    한계를 분명히 해 둔다: **지난달의 목표가 몇이었는지는 저장하지 않는다.**
    목표는 지금 값 하나뿐이라, 지난달 달성률은 `지금 목표` 기준으로 셈한
    참고값이다. 화면에서도 그렇게 말한다.

    쿼리: months (기본 12, 최대 36)
    """
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        try:
            months = max(1, min(36, int(request.args.get('months', 12))))
        except (TypeError, ValueError):
            months = 12

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if household:
                cursor.execute(
                    """SELECT id, nickname FROM users WHERE household_id = %s
                       AND deleted_at IS NULL AND (share_recipe_actions = 1 OR id = %s)""",
                    (household['id'], user_id)
                )
                member_rows = list(cursor.fetchall())
                goal = household['monthly_cooking_goal']
            else:
                member_rows = []
                cursor.execute("SELECT monthly_cooking_goal FROM users WHERE id = %s", (user_id,))
                row = cursor.fetchone()
                goal = row['monthly_cooking_goal'] if row else 20
            member_ids = [r['id'] for r in member_rows]
            if user_id not in member_ids:
                cursor.execute("SELECT id, nickname FROM users WHERE id = %s", (user_id,))
                me = cursor.fetchone()
                if me:
                    member_rows.append(me)
                    member_ids.append(user_id)

            placeholders = ','.join(['%s'] * len(member_ids))
            # **달력(`/completed-calendar`)·이번 달 목표 게이지와 같은 기준으로 센다**(2026-11-05 지적: 월별 기록 팝업 숫자가 하단
            # 요리 기록과 안 맞음 — 10월 팝업 11 / 달력 16). 달력은 완료 기록 + **직접 적은 수동 기록**(`user_manual_cook_logs`,
            # 날짜는 log_date)을 같이 세고 레시피가 지워진 완료는 뺀다(INNER JOIN recipes). 여기만 완료 기록만 세서 어긋났다.
            cursor.execute(
                f"""SELECT t.month, t.user_id, u.nickname, COUNT(*) AS n
                    FROM (
                        SELECT DATE_FORMAT(a.created_at, '%%Y-%%m') AS month, a.user_id
                        FROM user_completed_recipes a
                        INNER JOIN recipes r ON r.id = a.recipe_id
                        WHERE a.user_id IN ({placeholders})
                          AND a.created_at >= DATE_SUB(
                                DATE_FORMAT(CURDATE(), '%%Y-%%m-01'), INTERVAL %s MONTH)
                        UNION ALL
                        SELECT DATE_FORMAT(l.log_date, '%%Y-%%m') AS month, l.user_id
                        FROM user_manual_cook_logs l
                        WHERE l.user_id IN ({placeholders})
                          AND l.log_date >= DATE_SUB(
                                DATE_FORMAT(CURDATE(), '%%Y-%%m-01'), INTERVAL %s MONTH)
                    ) t
                    INNER JOIN users u ON u.id = t.user_id
                    GROUP BY t.month, t.user_id, u.nickname
                    ORDER BY t.month DESC, n DESC""",
                member_ids + [months - 1] + member_ids + [months - 1]
            )
            rows = cursor.fetchall()

            by_month = {}
            for r in rows:
                m = by_month.setdefault(r['month'], {'month': r['month'], 'total': 0, 'by': []})
                m['total'] += int(r['n'])
                m['by'].append({
                    'user_id': r['user_id'],
                    'nickname': r['nickname'] or '',
                    'n': int(r['n']),
                })

            return jsonify({
                'goal': goal,
                # 지난달 목표는 저장하지 않는다. 화면이 이 사실을 말할 수 있게 알려 준다.
                'goal_is_current_only': True,
                'members': [{'user_id': r['id'], 'nickname': r['nickname'] or ''} for r in member_rows],
                'months': sorted(by_month.values(), key=lambda x: x['month'], reverse=True),
            }), 200
        finally:
            db.close()
    except Exception as e:
        print(f"Get monthly progress error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/me/completed-calendar', methods=['GET'])
def get_household_completed_calendar():
    """요리 캘린더용: 날짜별로 누가 어떤 레시피를 완료했는지.

    `/completed-recipes`(레시피별로 묶어서 한 장씩)와 달리, 여기서는 레시피
    단위로 합치지 않는다 — 같은 레시피를 여러 명이 다른 날 완료했으면 각각
    별도 행으로 준다(달력에 날짜별로 찍어야 하므로 날짜 정보를 뭉개면 안 됨).

    쿼리 파라미터: start, end (YYYY-MM-DD, 둘 다 포함). 기본값은 이번 달."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        today = datetime.now().date()
        start_str = request.args.get('start') or today.replace(day=1).isoformat()
        end_str = request.args.get('end') or today.isoformat()
        try:
            start_date = datetime.strptime(start_str, '%Y-%m-%d').date()
            end_date = datetime.strptime(end_str, '%Y-%m-%d').date()
        except ValueError:
            return jsonify({'error': 'start/end는 YYYY-MM-DD 형식이어야 합니다.'}), 400

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if household:
                cursor.execute(
                    """SELECT id, nickname FROM users WHERE household_id = %s
                       AND deleted_at IS NULL AND (share_recipe_actions = 1 OR id = %s)""",
                    (household['id'], user_id)
                )
                # fetchall()이 0건일 때 tuple을 돌려주는 pymysql 특성 때문에
                # 아래 member_rows.append(me)가 터질 수 있어 list로 감싼다.
                member_rows = list(cursor.fetchall())
            else:
                member_rows = []
            member_ids = [r['id'] for r in member_rows]
            if user_id not in member_ids:
                cursor.execute("SELECT id, nickname FROM users WHERE id = %s", (user_id,))
                me = cursor.fetchone()
                if me:
                    member_rows.append(me)
                    member_ids.append(user_id)

            # 그룹이 있으면 목표는 그룹 전체가 공유하는 하나의 값(개인별로 따로
            # 안 둠). 그룹이 없으면 내 개인 목표.
            if household:
                group_goal = household['monthly_cooking_goal']
                my_personal_goal = None
                household_size = len(member_ids)
                raw_family_size = household.get('family_size')
                family_size = raw_family_size if raw_family_size else household_size
                raw_savings_per_meal = household.get('savings_per_meal')
                savings_per_meal = raw_savings_per_meal if raw_savings_per_meal else ESTIMATED_SAVINGS_PER_MEAL_DEFAULT
            else:
                cursor.execute("SELECT monthly_cooking_goal, family_size, savings_per_meal FROM users WHERE id = %s", (user_id,))
                row = cursor.fetchone()
                group_goal = None
                my_personal_goal = row['monthly_cooking_goal'] if row else 20
                household_size = 1
                raw_family_size = row.get('family_size') if row else None
                family_size = raw_family_size if raw_family_size else 1
                raw_savings_per_meal = row.get('savings_per_meal') if row else None
                savings_per_meal = raw_savings_per_meal if raw_savings_per_meal else ESTIMATED_SAVINGS_PER_MEAL_DEFAULT

            # DB 커넥션 자체를 KST(+09:00)로 고정해 두고(get_db() 참고), 과거 데이터도
            # 한 번 KST로 보정해 뒀기 때문에 created_at은 이미 KST 기준 값이다.
            # (예전엔 서버 시계가 UTC라 여기서 매번 +9시간을 더해야 했다 — 이제는 저장값
            # 자체가 KST라 이 쿼리에서 따로 보정할 필요가 없다.)
            placeholders = ','.join(['%s'] * len(member_ids))
            cursor.execute(
                f"""SELECT DATE(action.created_at) AS day,
                           action.created_at AS created_at,
                           r.id AS recipe_id, r.title, r.thumbnail, action.user_id, u.nickname,
                           'recipe' AS entry_type, NULL AS manual_log_id
                    FROM user_completed_recipes action
                    INNER JOIN recipes r ON r.id = action.recipe_id
                    INNER JOIN users u ON u.id = action.user_id
                    WHERE action.user_id IN ({placeholders})
                      AND DATE(action.created_at) BETWEEN %s AND %s
                    ORDER BY action.created_at ASC""",
                member_ids + [start_date, end_date]
            )
            rows = cursor.fetchall()
            for row in rows:
                row['day'] = row['day'].isoformat()
                row['created_at'] = row['created_at'].isoformat()

            # 앱이 추천 안 한(레시피 DB에 없는) 요리를 직접 적어 둔 수동 기록.
            # 완료 기록과 같은 모양(day/created_at/title/user_id/nickname)으로
            # 맞춰서 캘린더에 함께 섞어 보여준다 — recipe_id·thumbnail은 없다.
            cursor.execute(
                f"""SELECT log.log_date AS day, log.created_at AS created_at,
                           NULL AS recipe_id, log.title, NULL AS thumbnail,
                           log.user_id, u.nickname, 'manual' AS entry_type, log.id AS manual_log_id
                    FROM user_manual_cook_logs log
                    INNER JOIN users u ON u.id = log.user_id
                    WHERE log.user_id IN ({placeholders})
                      AND log.log_date BETWEEN %s AND %s
                    ORDER BY log.created_at ASC""",
                member_ids + [start_date, end_date]
            )
            manual_rows = cursor.fetchall()
            for row in manual_rows:
                row['day'] = row['day'].isoformat()
                row['created_at'] = row['created_at'].isoformat()
            # pymysql 은 0건이면 list 가 아니라 빈 tuple 을 준다 — 한쪽만 0건인 달에
            # list + tuple 로 TypeError(500)가 나 그 달 달력이 통째로 비었다(2026-10-04,
            # 수동 기록 없는 10월). 둘 다 list 로 감싼다.
            rows = sorted(list(rows) + list(manual_rows), key=lambda r: r['created_at'])

            return jsonify({
                'entries': rows,
                'group_goal': group_goal,
                'my_personal_goal': my_personal_goal,
                'household_size': household_size,
                'family_size': family_size,
                'family_size_is_custom': bool(raw_family_size),
                'savings_per_meal': savings_per_meal,
                'savings_per_meal_is_custom': bool(raw_savings_per_meal),
            }), 200
        finally:
            db.close()
    except Exception as e:
        print(f"Get household completed calendar error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/monthly-goal', methods=['POST'])
def update_monthly_cooking_goal(user_id):
    """요리 캘린더의 이번 달 목표(완료 횟수) 변경 — 그룹이 없을 때(혼자)
    쓰는 개인 목표. 그룹에 속해 있으면 이 값 대신 households.monthly_cooking_goal
    (공동 목표, POST /api/households/goal)이 쓰인다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        data = request.get_json() or {}
        goal = data.get('monthly_cooking_goal')
        if not isinstance(goal, int) or goal < 0 or goal > 200:
            return jsonify({'error': '목표는 0~200 사이의 숫자여야 합니다.'}), 400

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute("UPDATE users SET monthly_cooking_goal = %s WHERE id = %s", (goal, user_id))
            db.commit()
            return jsonify({'monthly_cooking_goal': goal}), 200
        except Exception as e:
            db.rollback()
            print(f"Update monthly cooking goal error: {e}")
            return jsonify({'error': '목표 저장 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Update monthly cooking goal error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/goal', methods=['POST'])
def update_household_goal():
    """그룹의 이번 달 공동 목표 변경. 개인별로 따로 있는 게 아니라 그룹
    전체가 공유하는 하나의 값이라, 그룹원 누구나 바꿀 수 있다("모두 동등")."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        data = request.get_json() or {}
        goal = data.get('monthly_cooking_goal')
        if not isinstance(goal, int) or goal < 0 or goal > 200:
            return jsonify({'error': '목표는 0~200 사이의 숫자여야 합니다.'}), 400

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if not household:
                return jsonify({'error': '속한 그룹이 없습니다.'}), 400
            cursor.execute(
                "UPDATE households SET monthly_cooking_goal = %s WHERE id = %s",
                (goal, household['id'])
            )
            db.commit()
            return jsonify({'monthly_cooking_goal': goal}), 200
        except Exception as e:
            db.rollback()
            print(f"Update household goal error: {e}")
            return jsonify({'error': '목표 저장 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Update household goal error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/family-size', methods=['POST'])
def update_household_family_size():
    """절약액 추정에 쓰는 "실제 같이 먹는 식구 수". 연동 계정 수와 다를 수
    있어(아이가 있으면 계정 없이도 같이 먹음) 그룹원이 직접 조정할 수 있게
    한다. family_size에 null/0을 보내면 다시 계정 수 기준 자동값으로 돌아간다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        data = request.get_json() or {}
        family_size = data.get('family_size')
        if family_size is not None:
            if not isinstance(family_size, int) or family_size < 1 or family_size > 20:
                return jsonify({'error': '식구 수는 1~20 사이의 숫자여야 합니다.'}), 400

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if not household:
                return jsonify({'error': '속한 그룹이 없습니다.'}), 400
            cursor.execute(
                "UPDATE households SET family_size = %s WHERE id = %s",
                (family_size, household['id'])
            )
            db.commit()
            return jsonify({'family_size': family_size}), 200
        except Exception as e:
            db.rollback()
            print(f"Update household family size error: {e}")
            return jsonify({'error': '저장 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Update household family size error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/family-size', methods=['POST'])
def update_user_family_size(user_id):
    """혼자(그룹 미가입) 쓰는 식구 수 — households.family_size와 같은 용도의
    개인용 버전."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        data = request.get_json() or {}
        family_size = data.get('family_size')
        if family_size is not None:
            if not isinstance(family_size, int) or family_size < 1 or family_size > 20:
                return jsonify({'error': '식구 수는 1~20 사이의 숫자여야 합니다.'}), 400

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute("UPDATE users SET family_size = %s WHERE id = %s", (family_size, user_id))
            db.commit()
            return jsonify({'family_size': family_size}), 200
        except Exception as e:
            db.rollback()
            print(f"Update user family size error: {e}")
            return jsonify({'error': '저장 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Update user family size error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/savings-per-meal', methods=['POST'])
def update_household_savings_per_meal():
    """절약액 추정에 쓰는 "한 끼당 절약액"을 그룹 전체가 공유하는 값으로
    변경. family_size와 같은 패턴 — 그룹원 누구나 바꿀 수 있고, null을
    보내면 기본값(ESTIMATED_SAVINGS_PER_MEAL_DEFAULT)으로 되돌아간다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        data = request.get_json() or {}
        savings_per_meal = data.get('savings_per_meal')
        if savings_per_meal is not None:
            if not isinstance(savings_per_meal, int) or savings_per_meal < 0 or savings_per_meal > 100000:
                return jsonify({'error': '한 끼 추정액은 0~100,000원 사이의 숫자여야 합니다.'}), 400

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if not household:
                return jsonify({'error': '속한 그룹이 없습니다.'}), 400
            cursor.execute(
                "UPDATE households SET savings_per_meal = %s WHERE id = %s",
                (savings_per_meal, household['id'])
            )
            db.commit()
            return jsonify({'savings_per_meal': savings_per_meal}), 200
        except Exception as e:
            db.rollback()
            print(f"Update household savings per meal error: {e}")
            return jsonify({'error': '저장 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Update household savings per meal error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/savings-per-meal', methods=['POST'])
def update_user_savings_per_meal(user_id):
    """혼자(그룹 미가입) 쓰는 한 끼당 절약액 — households.savings_per_meal과
    같은 용도의 개인용 버전."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        data = request.get_json() or {}
        savings_per_meal = data.get('savings_per_meal')
        if savings_per_meal is not None:
            if not isinstance(savings_per_meal, int) or savings_per_meal < 0 or savings_per_meal > 100000:
                return jsonify({'error': '한 끼 추정액은 0~100,000원 사이의 숫자여야 합니다.'}), 400

        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute("UPDATE users SET savings_per_meal = %s WHERE id = %s", (savings_per_meal, user_id))
            db.commit()
            return jsonify({'savings_per_meal': savings_per_meal}), 200
        except Exception as e:
            db.rollback()
            print(f"Update user savings per meal error: {e}")
            return jsonify({'error': '저장 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Update user savings per meal error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/ingredients', methods=['GET'])
def get_user_ingredients(user_id):
    """사용자 재료 조회"""
    try:
        # JWT 토큰 확인
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            print(f"[get_user_ingredients] 인증 실패: Authorization 헤더 없음, user_id={user_id}")
            return jsonify({'error': '인증이 필요합니다.'}), 401
        
        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        
        if not payload or payload.get('user_id') != user_id:
            print(f"[get_user_ingredients] 권한 없음: user_id={user_id}, payload={payload}")
            return jsonify({'error': '권한이 없습니다.'}), 403
        
        print(f"[get_user_ingredients] 재료 조회 시작: user_id={user_id}")

        ensure_user_data_tables()
        ensure_households_table()
        db = get_db()
        cursor = db.cursor()

        try:
            # 그룹에 속해 있으면 그룹의 공유 재료를 읽는다.
            storage_user_id = resolve_ingredient_storage_user_id(cursor, user_id)
            cursor.execute(
                "SELECT id, name, storage_box, expiry_date, purchase_date FROM user_ingredients WHERE user_id = %s ORDER BY created_at DESC",
                (storage_user_id,)
            )
            ingredients = cursor.fetchall()

            print(f"[get_user_ingredients] DB 조회 결과: user_id={user_id}, storage_user_id={storage_user_id}, count={len(ingredients)}")
            
            # storage_box별로 그룹화
            result = {
                'frozen': [],
                'fridge': [],
                'room': []
            }
            
            for ing in ingredients:
                box = ing['storage_box']
                result[box].append({
                    'id': str(ing['id']),
                    'name': ing['name'],
                    'expiry': ing['expiry_date'].strftime('%Y-%m-%d') if ing['expiry_date'] else None,
                    'purchase': ing['purchase_date'].strftime('%Y-%m-%d') if ing['purchase_date'] else None,
                })
            
            # 기본 재료를 넣어 준 적이 있는 계정인지 함께 알려 준다.
            # 프론트는 이 값으로 "이미 초기화된 계정" 을 판단한다 (기기를 바꾸거나
            # 앱을 지워도 유지돼야 하므로 localStorage 표시로는 부족하다).
            try:
                cursor.execute("SELECT fridge_seeded FROM users WHERE id = %s", (user_id,))
                row = cursor.fetchone()
                result['fridge_seeded'] = bool(row and row.get('fridge_seeded'))
            except Exception as e:
                print(f"[get_user_ingredients] fridge_seeded 조회 실패(무시): {e}")
                result['fridge_seeded'] = False

            print(f"[get_user_ingredients] 재료 조회 완료: user_id={user_id}, frozen={len(result['frozen'])}, fridge={len(result['fridge'])}, room={len(result['room'])}")
            
            return jsonify(result), 200
            
        except Exception as e:
            print(f"Get user ingredients error: {e}")
            return jsonify({'error': '재료 조회 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Get user ingredients error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/ingredients', methods=['POST'])
def save_user_ingredients(user_id):
    """사용자 재료 저장"""
    try:
        # JWT 토큰 확인
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        
        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403
        
        data = request.get_json()
        ingredients = data.get('ingredients', {})

        ensure_user_data_tables()
        ensure_households_table()
        db = get_db()
        cursor = db.cursor()

        try:
            # 그룹에 속해 있으면 그룹의 공유 재료에 쓴다.
            storage_user_id = resolve_ingredient_storage_user_id(cursor, user_id)

            # 저장 시점 기록
            saved_at = datetime.now()

            # 기록 표는 **쓰기 전에** 만든다. CREATE TABLE 은 MySQL 에서 진행 중인 트랜잭션을
            # 몰래 커밋하므로, 재료를 지운 뒤에 만들면 지우기만 먼저 확정될 수 있다.
            import fridge_history
            fridge_history.ensure_table(cursor)

            # 저장은 "전부 지우고 다시 넣기" 라서 무엇을 담고 뺐는지가 따로 안 남는다.
            # 지우기 전 목록과 새 목록을 이름으로 견줘 담은 개수·뺀 개수를 센다 —
            # 어드민 「사람별 활동」의 재료 담기/빼기 (2026-10-16).
            # FOR UPDATE — 같은 냉장고에 저장이 동시에 들어오면 하나씩 처리한다(아래 base 비교가 의미 있으려면).
            cursor.execute(
                "SELECT name, storage_box, expiry_date, purchase_date FROM user_ingredients WHERE user_id = %s FOR UPDATE",
                (storage_user_id,),
            )
            before_rows = [
                {'name': r['name'], 'box': r['storage_box'],
                 'expiry': r['expiry_date'], 'purchase': r['purchase_date']}
                for r in cursor.fetchall()
            ]
            after_rows = [
                {'name': ing['name'], 'box': box, 'expiry': ing.get('expiry'), 'purchase': ing.get('purchase')}
                for box in ['frozen', 'fridge', 'room'] for ing in ingredients.get(box, [])
            ]
            before_names = Counter(r['name'] for r in before_rows)
            after_names = Counter(r['name'] for r in after_rows)

            # **옛 목록으로 덮어쓰기 막기** (2026-10-19). 저장은 "통째로 바꾸기" 라, 서버 목록을 못 받아 온
            # 기기나 오래 열어 둔 탭이 저장하면 그새 바뀐 재료가 통째로 사라진다 — 하지도 않은 「40개 뺌」이
            # 기록된 사고. 앱이 "내가 마지막으로 본 서버 목록"(base, 재료 이름들)을 함께 보내면, 지금 서버
            # 목록과 다를 때 저장하지 않고 409 로 최신 목록을 돌려준다. base 를 안 보내는 옛 앱·다른 화면은 예전대로.
            base = data.get('base')
            if isinstance(base, list) and Counter(str(n) for n in base) != before_names:
                db.rollback()
                current = {'frozen': [], 'fridge': [], 'room': []}
                for r in before_rows:
                    current.setdefault(r['box'], []).append({
                        'name': r['name'],
                        'expiry': r['expiry'].strftime('%Y-%m-%d') if r['expiry'] else None,
                        'purchase': r['purchase'].strftime('%Y-%m-%d') if r['purchase'] else None,
                    })
                print(f'[save_user_ingredients] 옛 목록 저장 거절: user_id={user_id}, '
                      f'base={sum(Counter(base).values())}개, server={len(before_rows)}개, after={len(after_rows)}개')
                return jsonify({'error': 'conflict', 'message': '다른 곳에서 냉장고가 바뀌었어요.',
                                'current': current}), 409
            cursor.execute("SELECT fridge_seeded FROM users WHERE id = %s", (user_id,))
            seeded_row = cursor.fetchone()
            was_seeded = bool(seeded_row and seeded_row.get('fridge_seeded'))

            # 기존 재료 삭제
            cursor.execute("DELETE FROM user_ingredients WHERE user_id = %s", (storage_user_id,))

            # 새 재료 저장
            for box in ['frozen', 'fridge', 'room']:
                box_ingredients = ingredients.get(box, [])
                for ing in box_ingredients:
                    expiry_date = ing.get('expiry') if ing.get('expiry') else None
                    purchase_date = ing.get('purchase') if ing.get('purchase') else None

                    cursor.execute(
                        """INSERT INTO user_ingredients (user_id, name, storage_box, expiry_date, purchase_date, saved_at)
                           VALUES (%s, %s, %s, %s, %s, %s)""",
                        (storage_user_id, ing['name'], box, expiry_date, purchase_date, saved_at)
                    )
            
            # 한 번이라도 저장했으면 이 계정은 초기화가 끝난 것이다. 표시를 남겨야
            # 나중에 재료를 전부 지우고 앱을 지웠다 다시 들어와도 기본 재료가
            # 되살아나지 않는다. (빈 목록 저장도 "내가 정한 상태" 이므로 포함)
            try:
                cursor.execute('UPDATE users SET fridge_seeded = 1 WHERE id = %s', (user_id,))
            except Exception as e:
                print(f'[save_user_ingredients] fridge_seeded 표시 실패(무시): {e}')

            # 내냉장고 「재료 기록」 — 누가 무엇을 바꿨나. 첫 저장(기본 재료 넣기)은 남기지 않는다.
            # 기록이 실패해도 재료 저장은 살린다: SAVEPOINT 로 기록만 되돌린다.
            if was_seeded:
                try:
                    cursor.execute("SAVEPOINT fridge_history_sp")
                    fridge_history.record(
                        cursor, storage_user_id, user_id,
                        fridge_history.diff(before_rows, after_rows),
                        source=(data.get('source') or 'manual'),
                        client=request.headers.get('User-Agent'),
                    )
                except Exception as e:
                    cursor.execute("ROLLBACK TO SAVEPOINT fridge_history_sp")
                    print(f'[save_user_ingredients] 재료 기록 실패(무시): {e}')
            db.commit()

            # 이 계정의 **첫 저장**은 세지 않는다 — 가입 직후 기본 재료를 넣거나 비회원 때
            # 담아 둔 것을 옮기는 저장이라, 세면 모든 신규 가입자가 "재료 10개 담음" 으로 보인다.
            if was_seeded:
                import user_events
                added = sum((after_names - before_names).values())
                removed = sum((before_names - after_names).values())
                if added:
                    user_events.log_action(get_db, user_id, 'ingredient_add', str(added))
                if removed:
                    user_events.log_action(get_db, user_id, 'ingredient_remove', str(removed))
            return jsonify({'message': '재료가 저장되었습니다.', 'saved_at': saved_at.strftime('%Y-%m-%d %H:%M:%S')}), 200
            
        except Exception as e:
            db.rollback()
            print(f"Save user ingredients error: {e}")
            return jsonify({'error': '재료 저장 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Save user ingredients error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/ingredients/history/revert', methods=['POST'])
def revert_user_ingredient_history(user_id):
    """「재료 기록」 한 줄을 되돌린다 (2026-10-19).

    body: {batch_id, mode, dry_run?}  — dry_run 이면 바꾸지 않고 개수만 돌려준다(확인 팝업 미리보기)
      mode='undo'    — 그 저장 하나만 취소(그 뒤에 바꾼 것은 그대로)
      mode='restore' — 그 저장 **직전** 상태로 냉장고를 되돌림(그 뒤의 저장도 함께 되돌아감)

    되돌린 것도 한 번의 저장으로 기록에 남는다(source=undo/restore, ref_batch=되돌린 저장) —
    그래서 되돌린 것을 다시 「실행 취소」할 수 있다.
    """
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        data = request.get_json(silent=True) or {}
        batch_id = str(data.get('batch_id') or '')
        mode = data.get('mode')
        if not re.fullmatch(r'[0-9a-f]{32}', batch_id) or mode not in ('undo', 'restore'):
            return jsonify({'error': '잘못된 요청이에요.'}), 400

        import fridge_history
        ensure_user_data_tables()
        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            fridge_history.ensure_table(cursor)  # DDL 은 쓰기 전에(묵시적 커밋)
            storage_user_id = resolve_ingredient_storage_user_id(cursor, user_id)
            planned = fridge_history.plan_revert(cursor, storage_user_id, batch_id, mode)
            if planned is None:
                db.rollback()
                return jsonify({'error': '그 기록을 찾지 못했어요. 3달이 지나 지워졌을 수 있어요.'}), 404
            if planned == 'too_old':
                db.rollback()
                return jsonify({'error': f'{fridge_history.RESTORE_DAYS}일보다 오래된 기록으로는 되돌릴 수 없어요.'}), 400
            after_rows, _ = planned

            cursor.execute(
                "SELECT name, storage_box, expiry_date, purchase_date FROM user_ingredients WHERE user_id = %s",
                (storage_user_id,),
            )
            before_rows = [
                {'name': r['name'], 'box': r['storage_box'],
                 'expiry': r['expiry_date'], 'purchase': r['purchase_date']}
                for r in cursor.fetchall()
            ]
            changes = fridge_history.diff(before_rows, after_rows)
            if data.get('dry_run'):
                # 확인 팝업의 미리보기 — "재료 37개 → 40개". 아무것도 바꾸지 않는다.
                # 함께 되돌아가는 것 중 다른 화면에서 생긴 냉장고 변경 — "장보기 2개·요리 완료 1개 포함".
                # 장보기 체크·완료 기록 자체는 그대로라 "샀다고 했는데 냉장고엔 없음" 을 미리 알려 준다.
                cursor.execute(
                    "SELECT MIN(id) AS first_id FROM fridge_history WHERE storage_user_id = %s AND batch_id = %s",
                    (storage_user_id, batch_id),
                )
                first_id = cursor.fetchone()['first_id']
                if mode == 'undo':
                    cursor.execute(
                        "SELECT source, COUNT(*) AS n FROM fridge_history "
                        "WHERE storage_user_id = %s AND batch_id = %s GROUP BY source",
                        (storage_user_id, batch_id),
                    )
                else:
                    cursor.execute(
                        "SELECT source, COUNT(*) AS n FROM fridge_history "
                        "WHERE storage_user_id = %s AND id >= %s GROUP BY source",
                        (storage_user_id, first_id),
                    )
                by_source = {r['source']: int(r['n']) for r in cursor.fetchall()
                             if r['source'] in ('shopping', 'cooked', 'household')}
                db.rollback()
                return jsonify({
                    'by_source': by_source,
                    'before_count': len(before_rows),
                    'after_count': len(after_rows),
                    'added': sum(1 for c in changes if c['action'] == 'add'),
                    'removed': sum(1 for c in changes if c['action'] == 'remove'),
                    'changed': len(changes),
                }), 200
            if not changes:
                db.rollback()
                return jsonify({'message': '이미 그 상태예요.', 'changed': 0}), 200

            saved_at = datetime.now()
            cursor.execute("DELETE FROM user_ingredients WHERE user_id = %s", (storage_user_id,))
            for it in after_rows:
                box = it['box'] if it['box'] in ('frozen', 'fridge', 'room') else 'fridge'
                cursor.execute(
                    """INSERT INTO user_ingredients (user_id, name, storage_box, expiry_date, purchase_date, saved_at)
                       VALUES (%s, %s, %s, %s, %s, %s)""",
                    (storage_user_id, it['name'], box, it.get('expiry'), it.get('purchase'), saved_at),
                )
            fridge_history.record(
                cursor, storage_user_id, user_id, changes,
                source=mode, ref_batch=batch_id, client=request.headers.get('User-Agent'),
            )
            db.commit()
            return jsonify({'message': '되돌렸어요.', 'changed': len(changes)}), 200
        except Exception:
            db.rollback()
            raise
        finally:
            cursor.close()
            db.close()
    except Exception as e:
        print(f"Revert ingredient history error: {e}")
        return jsonify({'error': '되돌리지 못했어요. 잠시 뒤 다시 해 주세요.'}), 500

@app.route('/api/users/<int:user_id>/ingredients/history', methods=['GET'])
def get_user_ingredient_history(user_id):
    """내냉장고 「재료 기록」 — 최근 90일 동안 누가 무엇을 담고·빼고·옮기고·바꿨나.

    그룹에 속해 있으면 **그룹 냉장고**의 기록을 준다(식구가 넣은 것도 보인다).
    """
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        import fridge_history
        ensure_user_data_tables()
        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            storage_user_id = resolve_ingredient_storage_user_id(cursor, user_id)
            rows = fridge_history.load(cursor, storage_user_id)
            # 그룹을 만든 사람은 냉장고가 자기 계정이라 storage_user_id 로는 그룹인지 못 가린다.
            cursor.execute("SELECT household_id FROM users WHERE id = %s", (user_id,))
            me = cursor.fetchone() or {}
            # 식구 색은 요리캘린더와 같게 — 그룹원 id 오름차순의 몇 번째인지로 정한다.
            member_ids = [user_id]
            if me.get('household_id'):
                cursor.execute(
                    "SELECT id FROM users WHERE household_id = %s AND deleted_at IS NULL ORDER BY id",
                    (me['household_id'],),
                )
                member_ids = [r['id'] for r in cursor.fetchall()]
            db.commit()  # 표를 처음 만든 경우
            return jsonify({
                'items': rows,
                'keep_days': fridge_history.KEEP_DAYS,
                'restore_days': fridge_history.RESTORE_DAYS,
                'shared': bool(me.get('household_id')),
                'member_ids': member_ids,
            }), 200
        finally:
            cursor.close()
            db.close()
    except Exception as e:
        print(f"Get ingredient history error: {e}")
        return jsonify({'error': '재료 기록을 불러오지 못했어요.'}), 500


@app.route('/api/users/<int:user_id>/recorded-recipes', methods=['GET'])
def get_user_recorded_recipes(user_id):
    """사용자 기록한 레시피 조회"""
    try:
        # JWT 토큰 확인
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        
        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403
        
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        
        try:
            cursor.execute(
                """SELECT r.*, urr.created_at AS user_saved_at FROM recipes r
                   INNER JOIN user_recorded_recipes urr ON r.id = urr.recipe_id
                   WHERE urr.user_id = %s
                   ORDER BY urr.created_at DESC, urr.id DESC""",
                (user_id,)
            )
            recipes = cursor.fetchall()
            
            return jsonify({'recipes': recipes}), 200
            
        except Exception as e:
            print(f"Get user recorded recipes error: {e}")
            return jsonify({'error': '레시피 조회 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Get user recorded recipes error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/recorded-recipes', methods=['POST'])
def add_user_recorded_recipe(user_id):
    """사용자 기록한 레시피 추가"""
    try:
        # JWT 토큰 확인
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        
        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403
        
        data = request.get_json()
        recipe_id = data.get('recipe_id')
        
        if not recipe_id:
            return jsonify({'error': '레시피 ID가 필요합니다.'}), 400
        
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        
        try:
            cursor.execute(
                """INSERT INTO user_recorded_recipes (user_id, recipe_id) 
                   VALUES (%s, %s)
                   ON DUPLICATE KEY UPDATE created_at = created_at""",
                (user_id, recipe_id)
            )
            db.commit()
            import user_events
            user_events.log_action(get_db, user_id, 'recipe_action', 'record_add')
            return jsonify({'message': '레시피가 기록되었습니다.'}), 200
            
        except Exception as e:
            db.rollback()
            print(f"Add user recorded recipe error: {e}")
            return jsonify({'error': '레시피 기록 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Add user recorded recipe error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/recorded-recipes/<int:recipe_id>', methods=['DELETE'])
def remove_user_recorded_recipe(user_id, recipe_id):
    """사용자 기록한 레시피 삭제"""
    try:
        # JWT 토큰 확인
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        
        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403
        
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        
        try:
            cursor.execute(
                "DELETE FROM user_recorded_recipes WHERE user_id = %s AND recipe_id = %s",
                (user_id, recipe_id)
            )
            db.commit()
            import user_events
            user_events.log_action(get_db, user_id, 'recipe_action', 'record_remove')
            return jsonify({'message': '레시피 기록이 삭제되었습니다.'}), 200
            
        except Exception as e:
            db.rollback()
            print(f"Remove user recorded recipe error: {e}")
            return jsonify({'error': '레시피 삭제 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Remove user recorded recipe error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/completed-recipes', methods=['GET'])
def get_user_completed_recipes(user_id):
    """사용자 완료한 레시피 조회"""
    try:
        # JWT 토큰 확인
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        
        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403
        
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        
        try:
            # **레시피 한 장에 한 줄.** 같은 레시피를 두 번 완료하면 예전엔
            # 두 줄이 나왔는데, 그룹 목록(`/households/me/completed-recipes`)은
            # `GROUP BY r.id` 로 묶어서 준다. 두 목록의 세는 단위가 달라서
            # "우리 식구 모두 25 / 나의 것만 26" 처럼 비교가 안 되는 숫자가 나왔다.
            cursor.execute(
                """SELECT r.*, MAX(ucr.created_at) AS user_saved_at FROM recipes r
                   INNER JOIN user_completed_recipes ucr ON r.id = ucr.recipe_id
                   WHERE ucr.user_id = %s
                   GROUP BY r.id
                   ORDER BY user_saved_at DESC, r.id DESC""",
                (user_id,)
            )
            recipes = cursor.fetchall()
            
            return jsonify({'recipes': recipes}), 200
            
        except Exception as e:
            print(f"Get user completed recipes error: {e}")
            return jsonify({'error': '레시피 조회 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
            
    except Exception as e:
        print(f"Get user completed recipes error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/completed-recipes', methods=['POST'])
def add_user_completed_recipe(user_id):
    """사용자 완료한 레시피 추가.

    그룹 소속이면 **다른 식구 대신** 추가할 수도 있다 — 실제로 요리한 사람이
    로그인은 안 해 뒀을 수 있다는 요청(2026-09-14). 대신 추가하면 당사자에게
    알림을 남겨, 잘못됐으면 되돌릴 수 있게 한다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401

        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        actor_user_id = payload.get('user_id')

        data = request.get_json()
        recipe_id = data.get('recipe_id')

        if not recipe_id:
            return jsonify({'error': '레시피 ID가 필요합니다.'}), 400

        ensure_user_data_tables()
        ensure_households_table()
        db = get_db()
        cursor = db.cursor()

        try:
            if actor_user_id != user_id and not is_same_household(cursor, actor_user_id, user_id):
                return jsonify({'error': '권한이 없습니다.'}), 403

            # 이 레시피를 예전에 한 번 완료했다가 취소하지 않고 다시 완료 버튼을
            # 누른 경우(기기를 바꿨거나 로컬 캐시가 지워진 경우 등) — UNIQUE
            # 제약 때문에 새 행이 아니라 기존 행에 그대로 걸린다. 예전엔 여기서
            # `created_at = created_at`(아무것도 안 바꿈)이라, 화면엔 "완료했다"
            # 토스트가 뜨는데도 마이캘린더엔 옛 날짜 그대로 남아 "반영이 안 된다"는
            # 지적을 받았다(2026-09-18) — 방금 누른 거니 지금 날짜로 갱신해야 한다.
            cursor.execute(
                """INSERT INTO user_completed_recipes (user_id, recipe_id)
                   VALUES (%s, %s)
                   ON DUPLICATE KEY UPDATE created_at = NOW()""",
                (user_id, recipe_id)
            )
            if actor_user_id != user_id:
                cursor.execute("SELECT title FROM recipes WHERE id = %s", (recipe_id,))
                recipe_row = cursor.fetchone()
                record_family_action_notification(
                    cursor, target_user_id=user_id, actor_user_id=actor_user_id,
                    action_type='add', entity_type='completed_recipe',
                    title=(recipe_row['title'] if recipe_row else '레시피'), recipe_id=recipe_id,
                )
            db.commit()
            # 식구가 대신 눌렀으면 **누른 사람**의 활동으로 센다.
            import user_events
            user_events.log_action(get_db, actor_user_id, 'recipe_action', 'complete_add')
            return jsonify({'message': '레시피가 완료되었습니다.'}), 200

        except Exception as e:
            db.rollback()
            print(f"Add user completed recipe error: {e}")
            return jsonify({'error': '레시피 완료 처리 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()

    except Exception as e:
        print(f"Add user completed recipe error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/completed-recipes/<int:recipe_id>', methods=['DELETE'])
def remove_user_completed_recipe(user_id, recipe_id):
    """사용자 완료한 레시피 삭제. 그룹 소속이면 다른 식구 것도 대신 지울 수
    있다(당사자에게 알림 + 복구용 스냅샷 남김)."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401

        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        actor_user_id = payload.get('user_id')

        ensure_user_data_tables()
        ensure_households_table()
        db = get_db()
        cursor = db.cursor()

        try:
            if actor_user_id != user_id and not is_same_household(cursor, actor_user_id, user_id):
                return jsonify({'error': '권한이 없습니다.'}), 403

            existing = None
            if actor_user_id != user_id:
                cursor.execute(
                    """SELECT ucr.created_at, r.title FROM user_completed_recipes ucr
                       INNER JOIN recipes r ON r.id = ucr.recipe_id
                       WHERE ucr.user_id = %s AND ucr.recipe_id = %s""",
                    (user_id, recipe_id)
                )
                existing = cursor.fetchone()

            cursor.execute(
                "DELETE FROM user_completed_recipes WHERE user_id = %s AND recipe_id = %s",
                (user_id, recipe_id)
            )
            if actor_user_id != user_id and existing:
                record_family_action_notification(
                    cursor, target_user_id=user_id, actor_user_id=actor_user_id,
                    action_type='delete', entity_type='completed_recipe',
                    title=existing['title'], recipe_id=recipe_id,
                    snapshot_created_at=existing['created_at'],
                )
            db.commit()
            import user_events
            user_events.log_action(get_db, actor_user_id, 'recipe_action', 'complete_remove')
            return jsonify({'message': '레시피 완료가 취소되었습니다.'}), 200

        except Exception as e:
            db.rollback()
            print(f"Remove user completed recipe error: {e}")
            return jsonify({'error': '레시피 삭제 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()

    except Exception as e:
        print(f"Remove user completed recipe error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/completed-recipes/<int:recipe_id>/date', methods=['PATCH'])
def update_user_completed_recipe_date(user_id, recipe_id):
    """완료 기록의 날짜만 수정한다(시각은 기존 값 유지).

    완료 버튼을 실제로 요리한 날 바로 안 누르고 나중에(예: 하루 지나서) 누르면
    캘린더에 엉뚱한 날짜로 찍힌다 — 이 엔드포인트로 사용자가 직접 날짜를
    바로잡을 수 있게 한다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401

        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)

        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        data = request.get_json() or {}
        new_date_str = (data.get('date') or '').strip()

        try:
            new_date = datetime.strptime(new_date_str, '%Y-%m-%d').date()
        except ValueError:
            return jsonify({'error': '날짜 형식이 올바르지 않습니다(YYYY-MM-DD).'}), 400

        if new_date > datetime.now().date():
            return jsonify({'error': '미래 날짜로는 수정할 수 없습니다.'}), 400

        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()

        try:
            cursor.execute(
                "SELECT created_at FROM user_completed_recipes WHERE user_id = %s AND recipe_id = %s",
                (user_id, recipe_id)
            )
            row = cursor.fetchone()
            if not row:
                return jsonify({'error': '완료 기록을 찾을 수 없습니다.'}), 404

            # 시각은 원래 완료 버튼을 누른 시각을 그대로 두고 날짜만 바꾼다.
            existing_time = row['created_at'].time()
            new_created_at = datetime.combine(new_date, existing_time)

            cursor.execute(
                "UPDATE user_completed_recipes SET created_at = %s WHERE user_id = %s AND recipe_id = %s",
                (new_created_at, user_id, recipe_id)
            )
            db.commit()
            return jsonify({'message': '완료 날짜가 수정되었습니다.', 'created_at': new_created_at.isoformat()}), 200

        except Exception as e:
            db.rollback()
            print(f"Update completed recipe date error: {e}")
            return jsonify({'error': '날짜 수정 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()

    except Exception as e:
        print(f"Update completed recipe date error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/manual-cook-logs', methods=['POST'])
def add_manual_cook_log(user_id):
    """앱이 추천하지 않은(레시피 DB에 없는) 요리를 오늘 만들었다고만 짧게
    남기는 수동 기록. `recipe_id` 없이 날짜 + 제목만 받는다.

    그룹 소속이면 다른 식구 몫으로도 남길 수 있다(대신 추가 + 당사자 알림)."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401

        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        actor_user_id = payload.get('user_id')

        data = request.get_json() or {}
        title = (data.get('title') or '').strip()
        log_date_str = (data.get('log_date') or '').strip()
        if not title:
            return jsonify({'error': '요리 이름을 입력해 주세요.'}), 400
        try:
            log_date = datetime.strptime(log_date_str, '%Y-%m-%d').date()
        except ValueError:
            return jsonify({'error': '날짜 형식이 올바르지 않습니다(YYYY-MM-DD).'}), 400
        if log_date > datetime.now().date():
            return jsonify({'error': '미래 날짜로는 기록할 수 없습니다.'}), 400

        ensure_user_data_tables()
        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            if actor_user_id != user_id and not is_same_household(cursor, actor_user_id, user_id):
                return jsonify({'error': '권한이 없습니다.'}), 403

            cursor.execute(
                """INSERT INTO user_manual_cook_logs (user_id, added_by_user_id, log_date, title)
                   VALUES (%s, %s, %s, %s)""",
                (user_id, actor_user_id, log_date, title)
            )
            new_id = cursor.lastrowid
            if actor_user_id != user_id:
                record_family_action_notification(
                    cursor, target_user_id=user_id, actor_user_id=actor_user_id,
                    action_type='add', entity_type='manual_log',
                    title=title, manual_log_id=new_id, snapshot_log_date=log_date,
                )
            db.commit()
            return jsonify({'id': new_id, 'message': '기록을 추가했습니다.'}), 200
        except Exception as e:
            db.rollback()
            print(f"Add manual cook log error: {e}")
            return jsonify({'error': '기록 추가 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Add manual cook log error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/manual-cook-logs/<int:log_id>', methods=['DELETE'])
def remove_manual_cook_log(user_id, log_id):
    """수동 기록 삭제. 그룹 소속이면 다른 식구 것도 대신 지울 수 있다
    (당사자 알림 + 복구용 스냅샷)."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401

        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        actor_user_id = payload.get('user_id')

        ensure_user_data_tables()
        ensure_households_table()
        db = get_db()
        cursor = db.cursor()
        try:
            if actor_user_id != user_id and not is_same_household(cursor, actor_user_id, user_id):
                return jsonify({'error': '권한이 없습니다.'}), 403

            cursor.execute(
                "SELECT title, log_date FROM user_manual_cook_logs WHERE id = %s AND user_id = %s",
                (log_id, user_id)
            )
            existing = cursor.fetchone()
            if not existing:
                return jsonify({'error': '기록을 찾을 수 없습니다.'}), 404

            cursor.execute(
                "DELETE FROM user_manual_cook_logs WHERE id = %s AND user_id = %s",
                (log_id, user_id)
            )
            if actor_user_id != user_id:
                record_family_action_notification(
                    cursor, target_user_id=user_id, actor_user_id=actor_user_id,
                    action_type='delete', entity_type='manual_log',
                    title=existing['title'], manual_log_id=log_id,
                    snapshot_log_date=existing['log_date'],
                )
            db.commit()
            return jsonify({'message': '기록을 삭제했습니다.'}), 200
        except Exception as e:
            db.rollback()
            print(f"Remove manual cook log error: {e}")
            return jsonify({'error': '기록 삭제 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Remove manual cook log error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/me/meal-plans', methods=['GET'])
def get_household_meal_plans():
    """그룹(또는 혼자면 나 혼자)의 **아직 만들지 않은** 요리 계획.

    완료 기록(`completed-calendar`)과 같은 모양(day/user_id/nickname)으로
    준다 — 계획도 이제 서버에 있어 그룹원끼리 서로 볼 수 있다(2026-09-14,
    예전엔 기기에만 있어서 안 보였다)."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        user_id = payload.get('user_id')

        start_str = request.args.get('start') or datetime.now().date().isoformat()
        end_str = request.args.get('end')
        try:
            start_date = datetime.strptime(start_str, '%Y-%m-%d').date()
            end_date = datetime.strptime(end_str, '%Y-%m-%d').date() if end_str else (start_date + timedelta(days=90))
        except ValueError:
            return jsonify({'error': 'start/end는 YYYY-MM-DD 형식이어야 합니다.'}), 400

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, user_id)
            if household:
                cursor.execute(
                    """SELECT id, nickname FROM users WHERE household_id = %s
                       AND deleted_at IS NULL AND (share_recipe_actions = 1 OR id = %s)""",
                    (household['id'], user_id)
                )
                member_rows = list(cursor.fetchall())
            else:
                member_rows = []
            member_ids = [r['id'] for r in member_rows]
            if user_id not in member_ids:
                member_ids.append(user_id)

            placeholders = ','.join(['%s'] * len(member_ids))
            cursor.execute(
                f"""SELECT p.id, p.plan_date AS day, p.recipe_id, p.title, p.link, p.thumbnail,
                           p.why, p.user_id, u.nickname
                    FROM user_meal_plans p
                    INNER JOIN users u ON u.id = p.user_id
                    WHERE p.user_id IN ({placeholders})
                      AND p.plan_date BETWEEN %s AND %s
                    ORDER BY p.plan_date ASC, p.created_at ASC""",
                member_ids + [start_date, end_date]
            )
            rows = cursor.fetchall()
            for row in rows:
                row['day'] = row['day'].isoformat()

            return jsonify({'plans': rows}), 200
        finally:
            db.close()
    except Exception as e:
        print(f"Get household meal plans error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


# =====================
# AI 식단 추천 "지난 대화" — 호환용 빈 응답 (2026-11-07 정리)
# =====================
#
# 2026-09-20 ~ 11-05 에는 로그인한 사람의 지난 대화(최대 10개)를 계정별로 서버(표 ai_plan_chat_sessions)에
# 두었다. 2026-11-06 「식단 짜기」 개편으로 AI 대화 화면과 이 저장이 화면에서 사라졌고, 새 프론트는 아래
# 엔드포인트를 부르지 않는다. 다만 **스토어에 이미 나간 앱 빌드 중 9/20 이후 것(iOS ≤1.0.10, Android ≤1.0.13)은
# 로그인·식단 화면에서 아직 부른다** → 404 로 두면 옛 앱에서 오류가 날 수 있어 삭제하지 않고, 인증만 확인한 뒤 DB 에 닿지 않고
# 빈 목록/성공을 돌려준다. 표를 새로 만들지도, 읽지도, 쓰지도 않는다(옛 행은 scripts/drop_ai_plan_chat_sessions.py 로 정리).
# 옛 앱 빌드가 거의 사라지면 이 두 엔드포인트도 지워도 된다.


def _auth_user_id():
    """Authorization 헤더의 로그인 사용자 id. 없으면 (None, 응답)."""
    auth_header = request.headers.get('Authorization')
    if not auth_header or not auth_header.startswith('Bearer '):
        return None, (jsonify({'error': '인증이 필요합니다.'}), 401)
    payload = verify_jwt_token(auth_header.split(' ')[1])
    if not payload or not payload.get('user_id'):
        return None, (jsonify({'error': '권한이 없습니다.'}), 403)
    return payload['user_id'], None


_shopping_memo_ready = False


def ensure_shopping_memo_table():
    """장보기 목록 「샀어요」 체크를 계정에 둔다 (2026-10-19). 예전엔 기기(localStorage)에만 있어서
    로그아웃·계정 전환·앱 재설치·기기 변경 때 사라졌다."""
    global _shopping_memo_ready
    if _shopping_memo_ready:
        return
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_shopping_memos (
                user_id INT NOT NULL PRIMARY KEY,
                memo_json MEDIUMTEXT NOT NULL,
                client_updated_at VARCHAR(40) NOT NULL,   -- 앱이 정한 수정 시각(ISO) — 늦게 도착한 옛 저장을 거른다
                updated_at DATETIME NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        db.commit()
        _shopping_memo_ready = True
    finally:
        db.close()


@app.route('/api/users/me/shopping-memo', methods=['GET'])
def get_shopping_memo():
    user_id, err = _auth_user_id()
    if err:
        return err
    ensure_shopping_memo_table()
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("SELECT memo_json FROM user_shopping_memos WHERE user_id = %s", (user_id,))
        row = cursor.fetchone()
        return jsonify({'memo': json.loads(row['memo_json']) if row else None})
    finally:
        db.close()


@app.route('/api/users/me/shopping-memo', methods=['PUT'])
def put_shopping_memo():
    """body: {memo: {rangeLabel, items, bought, updatedAt} | null}

    **더 최근 것만 남긴다** — 서버에 있는 것이 이 저장보다 새것(updatedAt 이 더 늦음)이면 바꾸지 않고
    서버 것을 돌려준다. 오래 열어 둔 다른 기기의 옛 체크가 최신 체크를 덮지 않게."""
    user_id, err = _auth_user_id()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    memo = data.get('memo')
    if memo is not None:
        if (not isinstance(memo, dict) or not isinstance(memo.get('items'), list)
                or not isinstance(memo.get('bought'), list) or not isinstance(memo.get('updatedAt'), str)
                or len(memo['items']) > 300 or len(memo['bought']) > 300):
            return jsonify({'error': '잘못된 형식입니다.'}), 400
        memo = {
            'weekKey': 'all',
            'rangeLabel': str(memo.get('rangeLabel') or '')[:40],
            'items': [str(x)[:60] for x in memo['items']],
            'bought': [str(x)[:60] for x in memo['bought']],
            'updatedAt': memo['updatedAt'][:40],
        }
    stamp = memo['updatedAt'] if memo else (str(data.get('updatedAt') or '')[:40] or datetime.utcnow().isoformat() + 'Z')

    ensure_shopping_memo_table()
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute(
            "SELECT memo_json, client_updated_at FROM user_shopping_memos WHERE user_id = %s FOR UPDATE",
            (user_id,),
        )
        row = cursor.fetchone()
        # ISO 문자열(같은 형식)은 글자 순서가 곧 시간 순서다
        if row and row['client_updated_at'] > stamp:
            db.rollback()
            return jsonify({'ok': False, 'stale': True, 'memo': json.loads(row['memo_json'])}), 200
        cursor.execute(
            """INSERT INTO user_shopping_memos (user_id, memo_json, client_updated_at, updated_at)
               VALUES (%s, %s, %s, %s)
               ON DUPLICATE KEY UPDATE memo_json = VALUES(memo_json),
                 client_updated_at = VALUES(client_updated_at), updated_at = VALUES(updated_at)""",
            (user_id, json.dumps(memo, ensure_ascii=False), stamp, datetime.now()),
        )
        db.commit()
        return jsonify({'ok': True})
    except Exception as e:
        db.rollback()
        print(f'[shopping-memo] 저장 실패: {e}')
        return jsonify({'error': '저장하지 못했어요.'}), 500
    finally:
        db.close()


@app.route('/api/users/me/ai-chat-sessions', methods=['GET'])
def get_ai_chat_sessions():
    """(호환용) 옛 앱이 부르는 AI 식단 지난 대화 목록 — 서버에 더는 두지 않아 항상 빈 목록."""
    _user_id, err = _auth_user_id()
    if err:
        return err
    return jsonify({'sessions': []})


@app.route('/api/users/me/ai-chat-sessions', methods=['PUT'])
def put_ai_chat_sessions():
    """(호환용) 옛 앱이 올리는 지난 대화 — 서버에 더는 두지 않으므로 인증만 확인하고 받은 것을 버린다.
    옛 앱은 성공(ok)을 받아야 오류 없이 넘어가므로 200 을 돌려준다. 앱 안의 기기 저장분은 그대로다."""
    _user_id, err = _auth_user_id()
    if err:
        return err
    return jsonify({'ok': True, 'count': 0})


@app.route('/api/users/<int:user_id>/meal-plans', methods=['POST'])
def save_user_meal_plans(user_id):
    """요리 계획을 저장한다. 그룹 소속이면 다른 식구 몫으로도 저장할 수
    있다(대신 추가 + 당사자 알림).

    body: { meals: [{date, recipe_id, title, link?, thumbnail?, why?}], mode }
    - mode 'overwrite'(기본): meals에 담긴 **날짜들**은 그 날의 기존 계획을
      통째로 새 것으로 바꾼다.
    - mode 'fill': 이미 계획이 있는 날은 그대로 두고, 빈 날에만 넣는다.
    - mode 'add': 기존 계획은 그대로 두고 하나 더 넣는다(하루 여러 끼, 2026-10-14).
    (프론트 utils/mealPlan.ts의 savePlan()과 같은 규칙 — 로컬 저장 로직을
    그대로 서버에도 반영해야 두 저장소가 어긋나지 않는다.)"""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        actor_user_id = payload.get('user_id')

        data = request.get_json() or {}
        meals = data.get('meals') or []
        mode = data.get('mode') or 'overwrite'
        if not isinstance(meals, list) or not meals:
            return jsonify({'error': 'meals가 필요합니다.'}), 400

        parsed = []
        for m in meals:
            try:
                d = datetime.strptime(m['date'], '%Y-%m-%d').date()
                parsed.append({
                    'date': d, 'recipe_id': int(m['recipe_id']),
                    'title': (m.get('title') or '')[:255],
                    'link': m.get('link'), 'thumbnail': m.get('thumbnail'),
                    'why': (m.get('why') or None) and str(m.get('why'))[:255],
                })
            except (KeyError, ValueError, TypeError):
                return jsonify({'error': '계획 형식이 올바르지 않습니다.'}), 400

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        try:
            if actor_user_id != user_id and not is_same_household(cursor, actor_user_id, user_id):
                return jsonify({'error': '권한이 없습니다.'}), 403

            dates = sorted({p['date'] for p in parsed})
            if mode == 'fill':
                # 이미 하나라도 있는 날은 건드리지 않는다.
                placeholders = ','.join(['%s'] * len(dates))
                cursor.execute(
                    f"SELECT DISTINCT plan_date FROM user_meal_plans WHERE user_id = %s AND plan_date IN ({placeholders})",
                    [user_id] + dates
                )
                taken = {r['plan_date'] for r in cursor.fetchall()}
                parsed = [p for p in parsed if p['date'] not in taken]
                dates = sorted({p['date'] for p in parsed})
            elif mode == 'add':
                # 하나 더 넣기 — 그 날의 기존 계획은 그대로 두고 옆에 더한다.
                # 같은 날 같은 레시피는 아래 INSERT 의 ON DUPLICATE KEY 로 한 번만 남는다.
                pass
            else:
                # overwrite — 이 날짜들의 기존 계획은 통째로 비우고 새로 넣는다.
                for d in dates:
                    cursor.execute(
                        "DELETE FROM user_meal_plans WHERE user_id = %s AND plan_date = %s",
                        (user_id, d)
                    )

            for p in parsed:
                cursor.execute(
                    """INSERT INTO user_meal_plans
                       (user_id, added_by_user_id, plan_date, recipe_id, title, link, thumbnail, why)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                       ON DUPLICATE KEY UPDATE title = VALUES(title), link = VALUES(link),
                         thumbnail = VALUES(thumbnail), why = VALUES(why)""",
                    (user_id, actor_user_id, p['date'], p['recipe_id'], p['title'],
                     p['link'], p['thumbnail'], p['why'])
                )
                if actor_user_id != user_id:
                    record_family_action_notification(
                        cursor, target_user_id=user_id, actor_user_id=actor_user_id,
                        action_type='add', entity_type='meal_plan',
                        title=p['title'], recipe_id=p['recipe_id'], snapshot_log_date=p['date'],
                    )
            db.commit()
            return jsonify({'message': '계획을 저장했습니다.', 'saved': len(parsed)}), 200
        except Exception as e:
            db.rollback()
            print(f"Save user meal plans error: {e}")
            return jsonify({'error': '계획 저장 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Save user meal plans error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/meal-plans', methods=['DELETE'])
def delete_user_meal_plans(user_id):
    """요리 계획 삭제. `date`+`recipe_id` 쿼리 파라미터가 있으면 그 한 끼만,
    없으면 이 사람의 **앞으로의 계획 전체**를 지운다("요리 계획 전체 삭제"의
    "내 것만" 선택지). 그룹 소속이면 다른 식구 것도 대신 지울 수 있다
    (당사자 알림 + 복구용 스냅샷)."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        actor_user_id = payload.get('user_id')

        date_str = request.args.get('date')
        recipe_id_str = request.args.get('recipe_id')

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        try:
            if actor_user_id != user_id and not is_same_household(cursor, actor_user_id, user_id):
                return jsonify({'error': '권한이 없습니다.'}), 403

            if date_str and recipe_id_str:
                try:
                    plan_date = datetime.strptime(date_str, '%Y-%m-%d').date()
                    recipe_id = int(recipe_id_str)
                except ValueError:
                    return jsonify({'error': '날짜/레시피 ID 형식이 올바르지 않습니다.'}), 400
                _delete_meal_plan_with_notification(cursor, user_id, actor_user_id, plan_date, recipe_id)
            else:
                cursor.execute(
                    "SELECT plan_date, recipe_id, title, link, thumbnail FROM user_meal_plans "
                    "WHERE user_id = %s AND plan_date >= %s",
                    (user_id, datetime.now().date())
                )
                for row in cursor.fetchall():
                    if actor_user_id != user_id:
                        record_family_action_notification(
                            cursor, target_user_id=user_id, actor_user_id=actor_user_id,
                            action_type='delete', entity_type='meal_plan',
                            title=row['title'], recipe_id=row['recipe_id'],
                            snapshot_log_date=row['plan_date'],
                            snapshot_link=row['link'], snapshot_thumbnail=row['thumbnail'],
                        )
                cursor.execute(
                    "DELETE FROM user_meal_plans WHERE user_id = %s AND plan_date >= %s",
                    (user_id, datetime.now().date())
                )
            db.commit()
            return jsonify({'message': '계획을 삭제했습니다.'}), 200
        except Exception as e:
            db.rollback()
            print(f"Delete user meal plans error: {e}")
            return jsonify({'error': '계획 삭제 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Delete user meal plans error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/households/me/meal-plans', methods=['DELETE'])
def delete_household_meal_plans():
    """그룹 전체(나 포함 모든 식구)의 **앞으로의 계획**을 한 번에 지운다
    ("요리 계획 전체 삭제"의 "우리 식구 전체" 선택지). 내가 아닌 식구 것은
    지워지면서 그 당사자에게 알림이 간다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload:
            return jsonify({'error': '권한이 없습니다.'}), 403
        actor_user_id = payload.get('user_id')

        ensure_households_table()
        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        try:
            household = get_household_by_user(cursor, actor_user_id)
            member_ids = [actor_user_id]
            if household:
                cursor.execute(
                    "SELECT id FROM users WHERE household_id = %s AND deleted_at IS NULL",
                    (household['id'],)
                )
                member_ids = list({r['id'] for r in cursor.fetchall()} | {actor_user_id})

            today = datetime.now().date()
            placeholders = ','.join(['%s'] * len(member_ids))
            cursor.execute(
                f"""SELECT user_id, plan_date, recipe_id, title, link, thumbnail
                    FROM user_meal_plans WHERE user_id IN ({placeholders}) AND plan_date >= %s""",
                member_ids + [today]
            )
            for row in cursor.fetchall():
                if row['user_id'] != actor_user_id:
                    record_family_action_notification(
                        cursor, target_user_id=row['user_id'], actor_user_id=actor_user_id,
                        action_type='delete', entity_type='meal_plan',
                        title=row['title'], recipe_id=row['recipe_id'],
                        snapshot_log_date=row['plan_date'],
                        snapshot_link=row['link'], snapshot_thumbnail=row['thumbnail'],
                    )
            cursor.execute(
                f"DELETE FROM user_meal_plans WHERE user_id IN ({placeholders}) AND plan_date >= %s",
                member_ids + [today]
            )
            db.commit()
            return jsonify({'message': '그룹 전체 계획을 삭제했습니다.'}), 200
        except Exception as e:
            db.rollback()
            print(f"Delete household meal plans error: {e}")
            return jsonify({'error': '계획 삭제 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Delete household meal plans error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/family-notifications', methods=['GET'])
def get_family_action_notifications(user_id):
    """가족이 나 대신 처리한 완료/수동 기록 중, 아직 확인 안 한 것.
    앱을 열 때 팝업으로 보여주기 위한 목록이다."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute(
                """SELECT n.id, n.actor_user_id, u.nickname AS actor_nickname,
                          n.action_type, n.entity_type, n.title, n.created_at
                   FROM family_action_notifications n
                   INNER JOIN users u ON u.id = n.actor_user_id
                   WHERE n.target_user_id = %s AND n.read_at IS NULL
                   ORDER BY n.created_at ASC""",
                (user_id,)
            )
            rows = cursor.fetchall()
            for row in rows:
                row['created_at'] = row['created_at'].isoformat()
            return jsonify({'notifications': rows}), 200
        finally:
            db.close()
    except Exception as e:
        print(f"Get family notifications error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/family-notifications/<int:notif_id>/dismiss', methods=['POST'])
def dismiss_family_action_notification(user_id, notif_id):
    """알림 확인만 하고 그대로 둔다(복구하지 않음)."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute(
                "UPDATE family_action_notifications SET read_at = NOW() WHERE id = %s AND target_user_id = %s",
                (notif_id, user_id)
            )
            db.commit()
            return jsonify({'message': '확인했습니다.'}), 200
        except Exception as e:
            db.rollback()
            print(f"Dismiss family notification error: {e}")
            return jsonify({'error': '처리 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Dismiss family notification error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/family-notifications/<int:notif_id>/undo', methods=['POST'])
def undo_family_action_notification(user_id, notif_id):
    """가족이 대신 처리한 것을 되돌린다.
    - 대신 '추가'했던 것 → 그 기록을 지운다(취소).
    - 대신 '삭제'했던 것 → 남겨둔 스냅샷으로 다시 만든다(복구)."""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401
        payload = verify_jwt_token(auth_header.split(' ')[1])
        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute(
                "SELECT * FROM family_action_notifications WHERE id = %s AND target_user_id = %s",
                (notif_id, user_id)
            )
            notif = cursor.fetchone()
            if not notif:
                return jsonify({'error': '알림을 찾을 수 없습니다.'}), 404
            if notif['undone_at']:
                return jsonify({'error': '이미 되돌렸습니다.'}), 400

            if notif['entity_type'] == 'completed_recipe':
                if notif['action_type'] == 'add':
                    cursor.execute(
                        "DELETE FROM user_completed_recipes WHERE user_id = %s AND recipe_id = %s",
                        (user_id, notif['recipe_id'])
                    )
                else:  # 'delete' 복구 — 원래 완료 시각으로 되살린다
                    cursor.execute(
                        """INSERT INTO user_completed_recipes (user_id, recipe_id, created_at)
                           VALUES (%s, %s, %s)
                           ON DUPLICATE KEY UPDATE created_at = VALUES(created_at)""",
                        (user_id, notif['recipe_id'], notif['snapshot_created_at'])
                    )
            elif notif['entity_type'] == 'manual_log':
                if notif['action_type'] == 'add':
                    if notif['manual_log_id']:
                        cursor.execute(
                            "DELETE FROM user_manual_cook_logs WHERE id = %s AND user_id = %s",
                            (notif['manual_log_id'], user_id)
                        )
                else:  # 'delete' 복구 — 새 id로 다시 만든다(지운 행의 id는 재사용 안 함)
                    cursor.execute(
                        """INSERT INTO user_manual_cook_logs (user_id, added_by_user_id, log_date, title)
                           VALUES (%s, %s, %s, %s)""",
                        (user_id, user_id, notif['snapshot_log_date'], notif['title'])
                    )
            elif notif['entity_type'] == 'meal_plan':
                if notif['action_type'] == 'add':
                    cursor.execute(
                        "DELETE FROM user_meal_plans WHERE user_id = %s AND plan_date = %s AND recipe_id = %s",
                        (user_id, notif['snapshot_log_date'], notif['recipe_id'])
                    )
                else:  # 'delete' 복구 — 스냅샷으로 다시 만든다
                    cursor.execute(
                        """INSERT INTO user_meal_plans (user_id, added_by_user_id, plan_date, recipe_id, title, link, thumbnail)
                           VALUES (%s, %s, %s, %s, %s, %s, %s)
                           ON DUPLICATE KEY UPDATE title = VALUES(title), link = VALUES(link), thumbnail = VALUES(thumbnail)""",
                        (user_id, user_id, notif['snapshot_log_date'], notif['recipe_id'],
                         notif['title'], notif['snapshot_link'], notif['snapshot_thumbnail'])
                    )

            cursor.execute(
                "UPDATE family_action_notifications SET undone_at = NOW(), read_at = NOW() WHERE id = %s",
                (notif_id,)
            )
            db.commit()
            return jsonify({'message': '되돌렸습니다.'}), 200
        except Exception as e:
            db.rollback()
            print(f"Undo family notification error: {e}")
            return jsonify({'error': '처리 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()
    except Exception as e:
        print(f"Undo family notification error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500


@app.route('/api/users/<int:user_id>/favorite-recipes', methods=['GET'])
def get_user_favorite_recipes(user_id):
    """사용자 즐겨찾기 레시피 조회"""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401

        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)

        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()

        try:
            cursor.execute(
                """SELECT r.*, ufr.created_at AS user_saved_at FROM recipes r
                   INNER JOIN user_favorite_recipes ufr ON r.id = ufr.recipe_id
                   WHERE ufr.user_id = %s
                   ORDER BY ufr.created_at DESC, ufr.id DESC""",
                (user_id,)
            )
            recipes = cursor.fetchall()

            return jsonify({'recipes': recipes}), 200

        except Exception as e:
            print(f"Get user favorite recipes error: {e}")
            return jsonify({'error': '레시피 조회 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()

    except Exception as e:
        print(f"Get user favorite recipes error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/favorite-recipes', methods=['POST'])
def add_user_favorite_recipe(user_id):
    """사용자 즐겨찾기 레시피 추가"""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401

        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)

        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        data = request.get_json()
        recipe_id = data.get('recipe_id')

        if not recipe_id:
            return jsonify({'error': '레시피 ID가 필요합니다.'}), 400

        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()

        try:
            cursor.execute(
                """INSERT INTO user_favorite_recipes (user_id, recipe_id)
                   VALUES (%s, %s)
                   ON DUPLICATE KEY UPDATE created_at = CURRENT_TIMESTAMP""",
                (user_id, recipe_id)
            )
            db.commit()
            import user_events
            user_events.log_action(get_db, user_id, 'recipe_action', 'favorite_add')
            return jsonify({'message': '레시피가 즐겨찾기에 추가되었습니다.'}), 200

        except Exception as e:
            db.rollback()
            print(f"Add user favorite recipe error: {e}")
            return jsonify({'error': '레시피 즐겨찾기 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()

    except Exception as e:
        print(f"Add user favorite recipe error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/users/<int:user_id>/favorite-recipes/<int:recipe_id>', methods=['DELETE'])
def remove_user_favorite_recipe(user_id, recipe_id):
    """사용자 즐겨찾기 레시피 삭제"""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            return jsonify({'error': '인증이 필요합니다.'}), 401

        token = auth_header.split(' ')[1]
        payload = verify_jwt_token(token)

        if not payload or payload.get('user_id') != user_id:
            return jsonify({'error': '권한이 없습니다.'}), 403

        ensure_user_data_tables()
        db = get_db()
        cursor = db.cursor()

        try:
            cursor.execute(
                "DELETE FROM user_favorite_recipes WHERE user_id = %s AND recipe_id = %s",
                (user_id, recipe_id)
            )
            db.commit()
            import user_events
            user_events.log_action(get_db, user_id, 'recipe_action', 'favorite_remove')
            return jsonify({'message': '레시피 즐겨찾기가 취소되었습니다.'}), 200

        except Exception as e:
            db.rollback()
            print(f"Remove user favorite recipe error: {e}")
            return jsonify({'error': '레시피 삭제 중 오류가 발생했습니다.'}), 500
        finally:
            db.close()

    except Exception as e:
        print(f"Remove user favorite recipe error: {e}")
        return jsonify({'error': '서버 오류가 발생했습니다.'}), 500

@app.route('/api/chat', methods=['POST'])
def chat_with_recipes():
    """냉장고 재료 + 대화 의도로 레시피 DB를 검색해 링크를 돌려준다."""
    from chat_service import handle_chat, handle_chat_stream
    # 앱은 진행 상황을 실시간으로 받으려고 `Accept: application/x-ndjson` 을 보낸다. 안 보내면(옛 앱·다른 호출) 예전과 같은 한 덩어리 JSON.
    if 'application/x-ndjson' in (request.headers.get('Accept') or ''):
        return handle_chat_stream(get_db, filter_search=search_via_filter_route)
    return handle_chat(get_db, filter_search=search_via_filter_route)


@_once_per_process
def ensure_ingredient_miss_table():
    """사진에서 읽혔지만 재료 사전에 없던 이름을 모아 두는 표."""
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS ingredient_dictionary_misses (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                raw_name VARCHAR(255) NOT NULL,
                hit_count INT NOT NULL DEFAULT 1,      -- 사진에서 읽힌 횟수
                recipe_hits INT NOT NULL DEFAULT 0,    -- 레시피 본문에서 뽑힌 횟수
                last_mode VARCHAR(20) NULL,       -- receipt / file / food-*
                first_seen DATETIME NOT NULL,
                last_seen DATETIME NOT NULL,
                UNIQUE KEY unique_raw_name (raw_name),
                INDEX idx_hit_count (hit_count)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        # 이미 만들어진 표에 없으면 채운다.
        #
        # 왜 칸을 나누나: 사진에서 3번 읽힌 것과 레시피 본문 1,799건에서 나온 것은
        # **무게가 전혀 다르다.** 한 칸에 더해 버리면 어느 쪽이 급한지 못 가린다.
        cursor.execute("SHOW COLUMNS FROM ingredient_dictionary_misses LIKE 'recipe_hits'")
        if not cursor.fetchone():
            cursor.execute(
                "ALTER TABLE ingredient_dictionary_misses "
                "ADD COLUMN recipe_hits INT NOT NULL DEFAULT 0"
            )
        # "넣지 않음"으로 치운 이름이 다음 배치에서 같은 이름을 또 만나면
        # (매일 새 레시피 수만 건을 훑으므로 거의 확실히 다시 만난다) 예전엔
        # DELETE로 지웠다가 INSERT ... ON DUPLICATE KEY로 그대로 되살아났다.
        # 물리적으로 지우는 대신 이 플래그만 세워 두면, 같은 이름이 다시 잡혀도
        # ON DUPLICATE KEY UPDATE가 hit_count/last_seen만 건드리고 dismissed는
        # 그대로 둬서 목록에 다시 안 뜬다.
        cursor.execute("SHOW COLUMNS FROM ingredient_dictionary_misses LIKE 'dismissed'")
        if not cursor.fetchone():
            cursor.execute(
                "ALTER TABLE ingredient_dictionary_misses "
                "ADD COLUMN dismissed TINYINT(1) NOT NULL DEFAULT 0"
            )
        db.commit()
    finally:
        cursor.close()
        db.close()


_NOT_A_NAME = ('{', '}', '[', ']', '"', "':")


def _record_dictionary_misses(unmatched, mode):
    """사전에 없어서 담지 못한 이름을 쌓아 둔다.

    왜 모으나: 사진 인식 품질은 모델보다 **사전이 얼마나 두꺼운지**에 더 크게
    좌우된다(실측으로 확인됐다). 무엇이 자주 걸리는지 알아야 사전을 보강할 수
    있는데, 그냥 흘려보내면 다시 알 방법이 없다.

    조회:
        SELECT raw_name, hit_count, last_seen
        FROM ingredient_dictionary_misses ORDER BY hit_count DESC LIMIT 50;

    기록에 실패해도 인식 자체는 성공시켜야 하므로 예외를 삼킨다.
    """
    names = [str(u.get('raw') or '').strip() for u in unmatched]
    # **이름 같지 않은 것은 남기지 않는다.**
    #
    # 파싱이 어긋나면 응답 덩어리가 이름으로 흘러들어 온다. 한 번 저장되면
    # 관리자 화면의 "사전에 없던 이름" 목록을 채워 버리고 사람이 하나씩 지워야
    # 한다. 들어오는 자리에서 막는 편이 싸다.
    names = [n for n in names
             if n and len(n) <= 40 and not any(m in n for m in _NOT_A_NAME)][:50]
    if not names:
        return
    try:
        ensure_ingredient_miss_table()
        db = get_db()
        cursor = db.cursor()
        try:
            for name in names:
                cursor.execute(
                    """
                    INSERT INTO ingredient_dictionary_misses
                        (raw_name, hit_count, last_mode, first_seen, last_seen)
                    VALUES (%s, 1, %s, NOW(), NOW())
                    ON DUPLICATE KEY UPDATE
                        hit_count = hit_count + 1,
                        last_mode = VALUES(last_mode),
                        last_seen = NOW()
                    """,
                    (name[:255], (mode or '')[:20]),
                )
            db.commit()
        finally:
            cursor.close()
            db.close()
    except Exception as e:  # noqa: BLE001
        print(f"[recognize] 미매칭 재료 기록 실패(무시): {e}")


@app.route('/api/ingredient-equivalents', methods=['GET'])
def api_ingredient_equivalents():
    """「같이 인정」 표 — {가진 재료: [같이 인정되는 재료]}. 화면 매칭률·레시피 창 칩이 쓴다.

    앱에도 같은 표가 묶여 있지만(frontend/public/ingredient_owned_equivalents.json) 여기서 받으면
    표만 고쳐도 앱 업데이트 없이 반영된다. 하루 캐시라 길게 붙잡히지 않는다.
    """
    resp = jsonify({'map': get_owned_equivalents(), 'same': get_same_equivalents()})
    resp.headers['Cache-Control'] = 'public, max-age=3600'
    return resp


@app.route('/api/ingredients/recognize', methods=['POST'])
def recognize_ingredients_from_image():
    """사진(영수증/재료)에서 재료를 인식해 담을 후보를 돌려준다.

    담는 것까지 하지 않고 후보만 돌려준다 — OCR 은 반드시 틀리므로 사용자가
    확인한 뒤에 담아야 한다. 재료명은 레시피와 같은 사전으로 정규화되므로
    여기서 담은 재료는 그대로 레시피 매칭에 쓰인다.
    """
    # 이미지 인식 모듈은 pandas 와 재료 사전 CSV 를 쓴다. 배포 환경에서 그 중
    # 하나라도 없으면 import 자체가 터지는데, 그대로 두면 라우트가 500 을 내며
    # 원인이 응답에 전혀 안 남는다(실제로 그렇게 한 번 헤맸다). 여기서 잡아
    # 로그를 남기고 사용자에게는 "설정이 안 됐다"고 알려 준다.
    try:
        import chat_service
        from ingredient_vision import (
            ALLOWED_MIME, MAX_IMAGE_BYTES, MAX_IMAGES, MAX_TOTAL_BYTES,
            QuotaExceeded, recognize,
        )
    except Exception as e:
        import traceback
        print(f"[recognize] 모듈 로드 실패: {e}")
        traceback.print_exc()
        return jsonify({'error': '이미지 인식이 아직 준비되지 않았어요. 잠시 후 다시 시도해 주세요.'}), 503

    uploads = request.files.getlist('image')
    if not uploads:
        return jsonify({'error': '이미지가 없습니다.'}), 400
    if len(uploads) > MAX_IMAGES:
        return jsonify({'error': f'사진은 한 번에 {MAX_IMAGES}장까지 올릴 수 있어요.'}), 413

    images = []
    total = 0
    for upload in uploads:
        image_bytes = upload.read()
        if not image_bytes:
            return jsonify({'error': '이미지가 비어 있습니다.'}), 400
        if len(image_bytes) > MAX_IMAGE_BYTES:
            return jsonify({'error': '이미지가 너무 큽니다. 8MB 이하로 올려 주세요.'}), 413
        total += len(image_bytes)
        if total > MAX_TOTAL_BYTES:
            return jsonify({'error': '사진 용량이 너무 커요. 장수를 줄여 주세요.'}), 413
        mime_type = (upload.mimetype or '').lower()
        if mime_type not in ALLOWED_MIME:
            return jsonify({'error': '지원하지 않는 이미지 형식입니다.'}), 415
        images.append((image_bytes, mime_type))

    mode = (request.form.get('mode') or 'receipt').strip()

    # 챗봇과 **같은 지갑**을 쓴다 (usage_quota). 사용자에게는 "이번 주 62/100"
    # 하나로만 보이는 편이 이해하기 쉽고, 실제로 같은 무료 키를 나눠 쓴다.
    # 여러 장이어도 LLM 호출은 1회라 크레딧도 장수와 무관하게 고정이다.
    import usage_quota
    quota_user_id, quota_device_id = usage_quota.caller_identity()
    try:
        usage = usage_quota.consume(
            get_db, 'vision',
            user_id=quota_user_id, device_id=quota_device_id,
            detail=f'{mode}/{len(images)}',
        )
    except usage_quota.QuotaDenied as denied:
        return jsonify({
            'error': usage_quota.denied_message(denied),
            'usage': denied.status,
        }), 429
    except Exception as e:  # noqa: BLE001
        # 한도 계산이 깨졌다고 인식을 막지는 않는다 (표가 아직 없는 첫 배포 등).
        print(f"[recognize] 사용량 차감 실패(무시): {e}", flush=True)
        usage = None

    try:
        result = recognize(images, mode=mode)
        # 실제로 쓴 토큰을 원장 행에 붙인다 (크레딧 환산이 맞는지 나중에 검증용)
        if usage:
            usage_quota.attach_tokens(get_db, usage.get('usage_id'))
        _record_dictionary_misses(result.get('unmatched') or [], mode)
    except QuotaExceeded:
        return jsonify({'error': '지금 요청이 몰려 있어요. 잠시 후 다시 시도해 주세요.'}), 429
    except RuntimeError as e:
        print(f"[recognize] 설정 오류: {e}")
        return jsonify({'error': '이미지 인식이 아직 설정되지 않았습니다.'}), 503
    except Exception as e:
        # 원인을 응답으로 구분할 수 있게 나눠 둔다. 예전엔 전부 같은 502 라
        # "사전 파일이 없다" 와 "LLM 호출이 실패했다" 를 구별할 수 없었고,
        # 배포 로그를 볼 수 없는 상황에서 원인을 좁히지 못했다.
        import traceback
        from ingredient_dictionary import DictionaryUnavailable

        traceback.print_exc()
        if isinstance(e, DictionaryUnavailable):
            print(f"[recognize] 재료 사전 없음: {e}")
            return jsonify({'error': '재료 사전을 불러오지 못했어요. 관리자에게 알려 주세요.'}), 503
        print(f"[recognize] 인식 실패: {type(e).__name__}: {e}")
        return jsonify({
            'error': '이미지를 읽지 못했어요. 다시 찍어 주세요.',
            'detail': type(e).__name__,
        }), 502

    result['usage'] = usage
    return jsonify(result)


@app.route('/api/recipes/<int:recipe_id>/cook', methods=['GET'])
def get_recipe_cook_steps(recipe_id):
    """요리 모드에 필요한 것만 — 재료(분량 포함)와 조리 순서.

    왜 목록 API 에 안 싣나:
        조리 순서는 한 건에 수백 자다. 목록에 실으면 20건만 불러도 응답이 몇 배가
        된다. 정작 대부분은 열어 보지도 않는 레시피다. **열 때 가져온다.**

    `steps` 가 비어 있으면 본문에 만드는 과정이 없다는 뜻이다(영상으로만 설명한
    유튜브 등). 그때는 화면이 원문 링크만 보여 준다 — 없는 걸 지어내지 않는다.
    """
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute(
            "SELECT id, title, link, platform, thumbnail, author, "
            "       used_ingredients, ingredients_detail, cook_steps "
            "FROM recipes WHERE id = %s",
            (recipe_id,),
        )
        row = cursor.fetchone()
        # 레시피별로 미리 계산해 둔 「이 요리에서 바꿔 써도 되는 재료」(대체 재료 3단계, backend/recipe_substitutes.py).
        # 아직 안 돌린 레시피·표가 없는 환경이면 None → 아래에서 키를 생략해 화면이 기존(표 기반) 후보로 간다.
        substitutes = None
        if row:
            try:
                import recipe_substitutes
                substitutes = recipe_substitutes.load_for_recipe(db, recipe_id)
            except Exception as e:  # noqa: BLE001
                print(f"[recipe cook] 대체 재료 조회 실패(무시): {e}", flush=True)
    finally:
        cursor.close()
        db.close()

    if not row:
        return jsonify({'error': '레시피를 찾을 수 없어요.'}), 404

    def lines(text):
        return [x.strip() for x in (text or '').split('\n') if x.strip()]

    payload = {
        'id': row['id'],
        'title': row['title'],
        'link': row['link'],
        'platform': row['platform'],
        'thumbnail': row['thumbnail'],
        'author': row['author'],
        # 사전 대표어 목록 — 냉장고 대조에 쓰는 이름들
        'ingredients': [x.strip() for x in (row['used_ingredients'] or '').split(',') if x.strip()],
        # 분량이 붙은 원문 그대로의 재료 — 화면에 보여 줄 것
        'ingredients_detail': lines(row['ingredients_detail']),
        'steps': lines(row['cook_steps']),
    }
    # 위 목록과 아래 배지가 같은 재료를 같은 이름으로 말하게 짝을 지어 준다(recipe_ingredient_items.py, 2026-12-30).
    # `ingredients` 는 그대로 둔다 — 이미 설치된 앱과 즐겨찾기 저장이 대표어 목록으로 쓴다.
    try:
        from recipe_ingredient_items import build_items
        payload['ingredient_items'], payload['ingredients_detail'] = build_items(
            payload['ingredients'], payload['ingredients_detail'])
    except Exception as e:  # noqa: BLE001 — 짝짓기가 안 돼도 레시피는 열려야 한다
        print(f"[recipe cook] 재료 짝짓기 실패(무시): {type(e).__name__}: {e}", flush=True)
    if substitutes is not None:
        # {재료: [대체 이름…]} — 빈 객체 {} 는 「처리했는데 대체할 만한 게 없다」(화면이 표 후보로 되돌아가지 않게 구분)
        payload['substitutes'] = substitutes
    return jsonify(payload)


@app.route('/api/recipes/<int:recipe_id>/ask', methods=['POST'])
def ask_about_recipe(recipe_id):
    """요리 드로어 안의 도우미 「쿡 코치」 — 이 요리 한 건에 대한 질문에만 답한다."""
    from recipe_coach import handle_recipe_ask
    return handle_recipe_ask(get_db, recipe_id)


def _josa(word, with_final, without_final):
    """받침에 맞는 조사. `_josa("달걀", "은", "는")` → "달걀은".

    없으면 "달걀는", "애호박 를" 같은 말이 화면에 그대로 나간다. 문장을 사람이
    아니라 코드가 쓰기 때문에 여기서 맞춰 줘야 한다.
    """
    text = str(word or "").strip()
    if not text:
        return without_final
    last = text[-1]
    if not ("가" <= last <= "힣"):
        return without_final          # 숫자·영문으로 끝나면 어차피 어색하다
    return with_final if (ord(last) - 0xAC00) % 28 else without_final


def _plan_summary(plan, have, basket, request_text, ai_note, expiring=None, bold=False):
    """식단을 왜 이렇게 골랐는지 **사실로** 적는다.

    `bold` — 앱이 `**굵게**` 를 그릴 수 있다고 알려 왔으면(요청 `markdown: true`) 재료 이름과 결론 구절을 굵게 쓴다(2026-11-08).

    왜 서버가 쓰나: LLM 은 요리를 고르는 시점에 답을 쓴다. 그런데 장바구니는
    그 뒤에 최종 식단에서 계산된다 — 그래서 LLM 이 숫자를 말하면 반드시 화면과
    어긋난다. 실제로 "추가로 장볼 필요 없이 0개짜리만 엄선했어요" 라고 해 놓고
    화면에는 장보기 여섯 개가 떴다.

    그래서 나누어 맡는다:
      - **무엇을 썼고 무엇을 사야 하나** → 여기서 센다 (사실)
      - **조건을 어떻게 읽었나** → LLM 이 한 문장 (판단)
    """
    have_set = {str(x).strip() for x in (have or []) if str(x).strip()}

    # 냉장고에서 실제로 **여러 번 쓰인** 것부터. 한 번씩 스친 재료를 다 부르면
    # 문장이 재료 목록이 된다.
    used = {}
    for c in plan:
        for name in (c.get('ingredients') or []):
            name = str(name).strip()
            if name and name in have_set:
                used[name] = used.get(name, 0) + 1
    # 간장·설탕·다진마늘은 어느 요리에나 들어가 「주로 썼어요」가 아무 뜻이 없다 — 주재료부터 말한다(2026-12-30).
    # 주재료가 하나도 없을 때만 양념이라도 말한다.
    basics = SEASONING_INGREDIENTS | {'고춧가루', '고추장', '된장', '다진마늘', '마늘', '생강', '깨', '참깨', '통깨', '후춧가루', '물엿', '청주',
                                      '액젓', '멸치액젓', '까나리액젓', '국간장', '진간장', '매실액', '카놀라유', '올리브유', '케첩', '마요네즈'}
    ranked = [n for n, _ in sorted(used.items(), key=lambda kv: (-kv[1], kv[0]))]
    top = [n for n in ranked if n not in basics][:4] or ranked[:4]

    # 사야 할 것 중 **여러 날에 나눠 쓰는** 것. 이게 이 기능의 요점이다 —
    # 하나 사서 세 끼를 먹으면 돈도 덜 들고 남아서 버리지도 않는다.
    reuse = {}
    for name in basket:
        n = sum(1 for c in plan if name in (c.get('ingredients') or []))
        if n >= 2:
            reuse[name] = n

    # 곧 상하는 것 중 **실제로 이번 식단에 들어간** 것. 안 들어갔으면 말하지
    # 않는다 — 습관처럼 붙이면 사실이 아닌 문장이 된다.
    soon_set = {str(x).strip() for x in (expiring or []) if str(x).strip()}
    soon_used = []
    for c in plan:
        for name in (c.get('ingredients') or []):
            name = str(name).strip()
            if name in soon_set and name not in soon_used:
                soon_used.append(name)

    B = (lambda x: f"**{x}**") if bold else (lambda x: x)
    parts = []
    if top:
        parts.append("냉장고의 " + "·".join(B(n) for n in top) + _josa(top[-1], "을", "를") + " 주로 썼어요.")
    if soon_used:
        names = soon_used[:3]
        parts.append("곧 상하는 " + "·".join(B(n) for n in names) + _josa(names[-1], "을", "를")
                     + " 먼저 쓰도록 앞쪽에 뒀고요.")
    if not basket:
        parts.append(B("장은 안 봐도 돼요") + " — 전부 있는 재료로 됩니다.")
    else:
        line = "새로 살 건 " + "·".join(B(n) for n in basket[:6])
        if len(basket) > 6:
            line += f" 외 {len(basket) - 6}가지"
        line += ", " + B(f"모두 {len(basket)}개") + "예요."
        parts.append(line)
        if reuse:
            best = sorted(reuse.items(), key=lambda kv: -kv[1])[:2]
            parts.append(
                "그중 " + "·".join(f"{n}{_josa(n, '은', '는')} {k}끼" for n, k in best)
                + "에 나눠 쓰도록 골라서, 하나 사면 여러 날 가요."
            )

    base = "새로 살 재료가 가장 적어지는 조합"
    if soon_set:
        base += "으로, 유통기한이 임박한 것을 먼저 쓰는 쪽"
    why = ("말씀하신 조건에 맞으면서 " + base + "으로 골랐어요."
           if (request_text or "").strip() else base + "으로 골랐어요.")
    parts.append(why)

    # LLM 이 쓴 문장은 **조건 해석만** 덧붙인다. 숫자가 섞여 있으면 화면과
    # 어긋날 수 있으므로 그 문장은 버린다.
    note = " ".join(str(ai_note or "").split())
    if not bold:
        note = note.replace("**", "")  # 굵게를 못 그리는 예전 앱엔 별표가 보이므로
    if note and not re.search(r"\d", note):
        parts.append(note)

    return " ".join(parts)


# **최근에 만든 것은 며칠 동안 비켜 두나.**
#
# 식단은 "이번 주에 뭐 먹지" 에 답하는 기능이라, 지난주에 만든 요리가 이번 주에
# 또 나오면 짜 준 값이 없다. 그렇다고 영영 빼면 좋아해서 여러 번 만드는 요리를
# 못 보게 된다. 한 달 정도 비켜 뒀다가 다시 후보로 돌린다.
PLAN_SKIP_RECENT_DAYS = 30


def meal_plan_days(body):
    """며칠치를 짜나. 화면이 7일을 보여 주므로 기본은 7이다."""
    try:
        n = int(body.get('days') or 7)
    except (TypeError, ValueError):
        n = 7
    return max(1, min(14, n))


# =====================
# AI 식단 「지난 식단」 (2026-11-08)
# =====================
#
# 크레딧을 쓰고 받은 AI 식단이 화면을 나가거나 「다시 추천」을 누르면 사라졌다(기기에 마지막 1개만, 7일). 사용자 지적
# 「크레딧까지 써가며 받은 추천은 어디 목록으로 저장돼서 다시 볼 수 있어야」 → 로그인한 사람은 짤 때마다 서버에 한 줄씩 남기고,
# **최근 2개월(60일)** 것만 둔다(사용자 결정). 오래된 행은 저장·조회 때 그 사람 것만 지운다(따로 도는 정리 작업 없음).
AI_PLAN_HISTORY_DAYS = 60
AI_PLAN_HISTORY_LIMIT = 30
_ai_plan_history_ready = False


def ensure_ai_plan_history_table():
    global _ai_plan_history_ready
    if _ai_plan_history_ready:
        return
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS ai_meal_plan_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                request_text VARCHAR(300) NOT NULL DEFAULT '' COMMENT '사용자가 적은 조건',
                summary TEXT NULL COMMENT '화면 위 AI 설명 문단',
                basket_json TEXT NULL,
                plan_json MEDIUMTEXT NOT NULL COMMENT '하루 하나씩, 화면에 나간 순서 그대로',
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_user_created (user_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        db.commit()
        _ai_plan_history_ready = True
    finally:
        db.close()


_PLAN_HISTORY_KEYS = ('id', 'title', 'link', 'thumbnail', 'used_ingredients', 'ingredients', 'match_rate', 'why')


def save_ai_plan_history(user_id, request_text, summary, basket, plan):
    """짠 식단을 남긴다. 실패해도 식단 응답은 나가야 하므로 예외를 삼키고 None."""
    try:
        ensure_ai_plan_history_table()
        slim = [{k: c.get(k) for k in _PLAN_HISTORY_KEYS if c.get(k) is not None} for c in plan]
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute(
                "INSERT INTO ai_meal_plan_history (user_id, request_text, summary, basket_json, plan_json) "
                "VALUES (%s, %s, %s, %s, %s)",
                (user_id, (request_text or '')[:300], summary or '',
                 json.dumps(basket, ensure_ascii=False) if basket is not None else None,
                 json.dumps(slim, ensure_ascii=False)))
            new_id = cursor.lastrowid
            cursor.execute(
                "DELETE FROM ai_meal_plan_history WHERE user_id = %s AND created_at < NOW() - INTERVAL %s DAY",
                (user_id, AI_PLAN_HISTORY_DAYS))
            db.commit()
            return new_id
        finally:
            db.close()
    except Exception as e:  # noqa: BLE001
        print(f"[식단 기록] 저장 실패(무시): {e}", flush=True)
        return None


@app.route('/api/plan/history', methods=['GET'])
def get_ai_plan_history():
    """로그인한 사람의 최근 60일 AI 식단, 새것부터."""
    user_id, err = _auth_user_id()
    if err:
        return err
    ensure_ai_plan_history_table()
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute(
            "DELETE FROM ai_meal_plan_history WHERE user_id = %s AND created_at < NOW() - INTERVAL %s DAY",
            (user_id, AI_PLAN_HISTORY_DAYS))
        db.commit()
        cursor.execute(
            "SELECT id, request_text, summary, basket_json, plan_json, created_at FROM ai_meal_plan_history "
            "WHERE user_id = %s ORDER BY created_at DESC, id DESC LIMIT %s",
            (user_id, AI_PLAN_HISTORY_LIMIT))
        items = []
        for r in cursor.fetchall():
            try:
                plan = json.loads(r['plan_json'] or '[]')
            except ValueError:
                continue
            try:
                basket = json.loads(r['basket_json']) if r.get('basket_json') else None
            except ValueError:
                basket = None
            ca = r['created_at']
            items.append({
                'id': r['id'], 'request': r['request_text'] or '', 'summary': r['summary'] or '',
                'basket': basket, 'plan': plan,
                # DB 세션이 KST(+09:00)로 고정돼 있어 CURRENT_TIMESTAMP 도 KST 다(get_db 참고).
                'created_at': ca.strftime('%Y-%m-%dT%H:%M:%S+09:00') if hasattr(ca, 'strftime') else str(ca),
            })
        return jsonify({'items': items, 'days': AI_PLAN_HISTORY_DAYS})
    finally:
        db.close()


@app.route('/api/plan/history/<int:item_id>', methods=['DELETE'])
def delete_ai_plan_history(item_id):
    user_id, err = _auth_user_id()
    if err:
        return err
    ensure_ai_plan_history_table()
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("DELETE FROM ai_meal_plan_history WHERE id = %s AND user_id = %s", (item_id, user_id))
        db.commit()
        return jsonify({'ok': True})
    finally:
        db.close()


@app.route('/api/plan/suggest', methods=['POST'])
def suggest_meal_plan():
    """냉장고 재료로 이번 주 식단을 **LLM 이** 짜 준다.

    규칙 기반 식단(`/api/recipes/filter` 를 화면에서 정렬)과 다른 점은
    **사용자의 말을 받는다**는 것이다 — "담백하게", "아이 먹을 것 위주로",
    "국물은 빼줘" 같은 요구는 규칙으로 못 받는다.

    후보는 우리가 고르고 LLM 은 **배치만** 한다. 레시피를 지어내게 두면 우리
    DB 에 없는 요리를 추천하게 되고, 그러면 조리 순서도 쿠팡 링크도 못 붙인다.
    """
    import usage_quota

    body = request.get_json(silent=True) or {}
    have = [str(x).strip() for x in (body.get('ingredients') or []) if str(x).strip()][:80]
    expiring = [str(x).strip() for x in (body.get('expiring') or []) if str(x).strip()][:20]
    request_text = str(body.get('request') or '')[:300]

    if not have:
        return jsonify({'error': '냉장고에 재료를 먼저 넣어 주세요.'}), 400

    # 레시피 고르기·장보기 계산에는 같이 인정되는 재료까지 넓힌다(들깨 → 들깨가루, 청양고추 → 고추).
    # AI 에게 보여 주는 「내 재료」 문장(have)은 사용자가 실제로 담은 이름 그대로 둔다.
    have_match = expand_owned(have)[:120]

    user_id, device_id = usage_quota.caller_identity()

    # 크레딧을 **먼저** 깎는다. 호출해 놓고 나중에 깎으면 한도를 넘겨 쓰게 된다.
    try:
        usage = usage_quota.consume(
            get_db, 'plan', user_id=user_id, device_id=device_id,
            detail=('요청' if request_text else '기본'),
        )
    except usage_quota.QuotaDenied as e:
        return jsonify({
            'error': usage_quota.denied_message(e),
            'usage': e.status,
        }), 429

    # 사용자가 적은 말을 **찾을 수 있는 말**로 바꾼다.
    #
    # 전에는 이 글이 후보 선정에 전혀 안 쓰였다. 재료 매칭만으로 40개를 뽑아
    # LLM 에게 넘겼으니, "아이 먹을 거" 라고 적어도 그 40개 안에 아이가 먹을
    # 만한 게 없으면 나올 수가 없었다. 고르기 **전에** 걸러야 한다.
    import plan_intent
    want, hints, avoid = plan_intent.read(request_text)

    # 요청에 맞는 것을 위로 올린다. 걸러 내지는 않는다 — 딱 맞는 게 적을 때
    # 후보가 0개가 되면 아무것도 못 짜기 때문이다. 순서를 바꾸는 것으로 충분하다.
    want_sql, want_args = "0", []
    if want:
        want_sql = " + ".join(["(title LIKE %s OR content LIKE %s)"] * len(want))
        for w in want:
            want_args.extend([f"%{w}%", f"%{w}%"])

    avoid_sql, avoid_args = "0", []
    if avoid:
        avoid_sql = " + ".join(["(title LIKE %s)"] * len(avoid))
        avoid_args.extend([f"%{w}%" for w in avoid])

    # ── 최근에 만든 것은 이번 주에 또 올리지 않는다 ──────────────────
    #
    # 식단은 "이번 주에 뭐 먹지" 에 답하는 기능이다. 지난주에 만든 요리가
    # 이번 주에 또 나오면 짜 준 값이 없다.
    #
    # **완전히 빼지는 않는다.** 좋아해서 여러 번 만드는 요리도 있는데 그걸
    # 영영 못 보게 되면 그것대로 손해다. 최근 것만 비켜 둔다.
    recent_sql, recent_args = "", []
    if user_id:
        recent_sql = f"""
              AND id NOT IN (
                  SELECT recipe_id FROM user_completed_recipes
                  WHERE user_id = %s
                    AND created_at >= NOW() - INTERVAL {PLAN_SKIP_RECENT_DAYS} DAY
              )
        """
        recent_args = [user_id]

    marks = ",".join(["%s"] * len(have_match))

    def candidate_sql(recent_clause):
        """후보 SQL. `recent_clause` 만 갈아 끼운다 — 다 걸러졌을 때 빼고 다시 돌린다."""
        return f"""
            SELECT id, title, link, thumbnail, used_ingredients,
                   ( {" + ".join(["(FIND_IN_SET(%s, REPLACE(used_ingredients,' ','')) > 0)"] * len(have_match))} )
                     AS hit,
                   ( {want_sql} ) AS want_hit,
                   ( {avoid_sql} ) AS avoid_hit
            FROM recipes
            WHERE {RECIPE_READY}
              AND used_ingredients IS NOT NULL AND used_ingredients <> ''
              {recent_clause}
            -- 재료가 아직 임시값(룰베이스)인 글은 후보에서 뺀다. 식단은 재료를
            -- 그대로 믿고 일주일 장바구니를 짜는 기능이라, 본문에 없는 재료가
            -- 하나 섞이면 "집에 있는 걸로 된다" 고 잘못 세게 된다.
            -- 냉장고 재료를 **하나라도** 쓰는 레시피가 후보다.
            -- 전에는 `have[0]` 하나만 WHERE 에 넣어서, 첫 번째 재료가 든
            -- 레시피만 후보가 됐다. 재료를 20개 넣어도 그중 하나로만 걸렀다.
            HAVING hit > 0
            -- 요청에 맞는 것 먼저, 빼 달라고 한 것은 뒤로, 그다음 매칭률.
            ORDER BY (want_hit > 0) DESC, avoid_hit ASC, want_hit DESC, hit DESC, id DESC
            -- 장보기를 최소로 고르려면 **고를 거리가 많아야** 한다. 60개로는
            -- 재료가 겹치는 조합을 찾을 여지가 없다.
            LIMIT 300
        """

    base_args = list(have_match) + want_args + avoid_args
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute(candidate_sql(recent_sql), tuple(base_args + recent_args))
        rows = cursor.fetchall()
        if not rows and recent_sql:
            # 최근에 만든 것을 빼고 나니 아무것도 안 남았다. 그럴 땐 빼지 않는다 —
            # 식단을 못 짜 주는 것보다 겹치는 편이 낫다.
            cursor.execute(candidate_sql(""), tuple(base_args))
            rows = cursor.fetchall()
    finally:
        cursor.close()
        db.close()

    candidates = [{
        'id': r['id'],
        'title': r['title'],
        'link': r['link'],
        'thumbnail': r['thumbnail'],
        'want_hit': int(r.get('want_hit') or 0),
        'ingredients': [x.strip() for x in (r['used_ingredients'] or '').split(',') if x.strip()],
    } for r in rows]

    # ── 빼 달라고 한 것은 **후보에서 아예 뺀다** ──────────────────
    #
    # 예전엔 `avoid_hit ASC` 로 **뒤로 미루기만** 했다. 그런데 뒤에서 장보기를
    # 최소로 고르는 그리디는 그 순서를 안 본다 — 장바구니만 보고 고르므로
    # 밀어 둔 것이 그대로 다시 올라왔다. 그래서 "고기 없이" 라고 적어도 고기
    # 요리가 떴다. 미루는 것으로는 안 되고 **없애야** 한다.
    #
    # 제목과 재료를 같이 본다: 재료에 `삼겹살` 만 있고 제목엔 `고기` 가 없는
    # 경우도, 제목이 `제육볶음` 이고 재료엔 안 적힌 경우도 있다.
    if avoid:
        def _banned(c):
            hay = (c['title'] or '') + ' ' + ' '.join(c['ingredients'])
            return any(w in hay for w in avoid)

        kept = [c for c in candidates if not _banned(c)]
        # 다 걸러지면 아무것도 못 준다. 그때는 걸러내지 않고 그대로 둔다 —
        # 빈 화면보다는 "조건에 덜 맞는 것" 이 낫고, LLM 이 한 번 더 거른다.
        if kept:
            candidates = kept

    # 매칭률(가진 재료 비율)을 얹어 둔다 — 장보기를 줄이는 계산에서 동점을
    # 가를 때 쓴다.
    have_set = {x.strip() for x in have_match if x.strip()}
    for c in candidates:
        n = len(c['ingredients'])
        c['match_rate'] = round(100 * len(have_set & set(c['ingredients'])) / n) if n else 0

    # ── 장보기를 최소로 ────────────────────────────────────────────
    #
    # 여기가 AI 식단이 무료 추천보다 나은 지점이다. 매칭률 순으로 위에서
    # 자르면 일곱 요리가 저마다 다른 재료를 요구해 장이 열다섯 개가 된다.
    # 사야 할 재료의 **합집합**이 작아지도록 고르면 "두세 개만 사면 일주일" 이
    # 된다 — 싱싱한 재료를 몇 개 사서 나눠 쓰는, 사람이 실제로 장 보는 방식.
    #
    # LLM 에게는 이렇게 좁힌 것을 넘긴다. 그러면 조건 해석과 요일 배치는
    # LLM 이 하고, **장보기가 작다는 사실은 우리가 보장한다.**
    import shopping_plan

    # **딱 필요한 만큼만** 고르게 한다.
    #
    # 넉넉히 고르라고 하면(7일치인데 12개) 장바구니가 7개에서 16개로 뛴다 —
    # 뒤로 갈수록 겹치는 게 없어서 새 재료를 계속 사게 된다. 재 보고 정한 값이다.
    days_n = meal_plan_days(body)
    lean, basket = shopping_plan.choose(candidates, have_match, days=days_n, soon=expiring)
    # 넉넉히 넘겨 LLM 이 고를 여지를 준다. 다만 앞쪽(장보기가 적은 것)부터다.
    # **이 안에서만** 고르게 한다.
    #
    # 후보를 몇 개만 더 얹어 줬더니 LLM 이 그쪽으로 새어 나가 장바구니가
    # 일곱에서 열아홉으로 늘었다. 프롬프트로 타이르는 것보다 **줄 수 있는 것을
    # 줄이는 쪽**이 확실하다. 조건 해석과 요일 배치는 여전히 LLM 이 한다.
    for_llm = lean

    # 각 요리가 **무엇을 새로 사게 하는지** 프롬프트에 적어 준다.
    #
    # 예전엔 여기서 `- basket_set` 까지 빼고 있었다. `basket` 은 좁혀 둔 일곱 개
    # 전부의 장바구니라, 그걸 빼면 **모든 후보가 반드시 0** 이 된다. 그래서 LLM 이
    # "추가로 장볼 필요 없이 0개짜리만 엄선했어요" 라고 말해 놓고 화면에는 장보기
    # 여섯 개가 뜨는 일이 벌어졌다. 이 요리가 쓰는 **자기 몫**을 적어야 한다.
    for c in for_llm:
        extra = sorted(set(c['ingredients']) - have_set)
        c['buy_extra'] = len(extra)
        c['buy_names'] = extra

    try:
        import meal_plan

        picked, meta, ai_summary = meal_plan.suggest(
            for_llm, have, expiring, request_text, hints=hints,
            bold=bool(body.get('markdown')))  # 굵게를 그릴 줄 아는 앱만 보낸다(2026-11-08)
        # `meal_plan.suggest` 는 이미 벗겨 낸 `usageMetadata` 를 돌려준다.
        # 그걸 `note_gemini_usage` 에 넘기면 안에서 한 번 더 `usageMetadata` 를
        # 찾다가 빈 값이 되어, **식단은 토큰이 하나도 안 쌓이고 있었다**
        # (원장에서 plan 30건이 전부 NULL). 다시 씌워서 넘긴다.
        usage_quota.note_gemini_usage({'usageMetadata': meta}, model=meal_plan.MODEL)
        usage_quota.attach_tokens(get_db, usage.get('usage_id'))
    except RuntimeError as e:
        print(f"[식단] 설정 오류: {e}", flush=True)
        return jsonify({'error': '지금은 식단을 짤 수 없어요. 잠시 뒤 다시 시도해 주세요.', 'usage': usage}), 503
    except Exception as e:  # noqa: BLE001
        import traceback

        traceback.print_exc()
        status = getattr(getattr(e, 'response', None), 'status_code', None)
        if status == 429:
            message = '요청이 몰렸어요. 잠시 뒤에 다시 눌러 주세요.'
        elif status and 500 <= status < 600:
            message = 'AI 쪽이 잠시 불안정해요. 잠시 뒤에 다시 눌러 주세요.'
        else:
            message = '식단을 짜지 못했어요. 잠시 뒤에 다시 눌러 주세요.'
        return jsonify({'error': message, 'usage': usage}), 502

    by_id = {c['id']: c for c in candidates}
    plan = []
    for item in picked:
        c = by_id.get(item['recipe_id'])
        if not c:
            continue
        plan.append({**c, 'why': item['why']})

    # 모자라면 **미리 골라 둔 것에서 채운다.**
    #
    # LLM 이 일곱 개를 달라고 해도 세 개만 주는 일이 있다(조건에 안 맞는다고
    # 판단하거나 그냥 빠뜨린다). 그런데 화면은 7일치를 약속한 자리다.
    # 같은 `lean` 에서 채우므로 장바구니도 안 커진다.
    used = {c['id'] for c in plan}
    for c in lean:
        if len(plan) >= days_n:
            break
        if c['id'] in used:
            continue
        plan.append({**c, 'why': ''})
        used.add(c['id'])

    # 장바구니는 **화면에 나갈 그 식단**에서 센다.
    #
    # 미리 좁혀 둔 것(`lean`)에서 세면 안 된다 — LLM 이 그 밖의 후보를 고를 수도
    # 있어서, "장보기 7개" 라고 적어 놓고 실제로는 열세 개를 사야 하는 일이
    # 생긴다. 화면의 숫자는 화면의 식단과 같아야 한다.
    final_basket = set()
    for c in plan:
        final_basket |= (set(c.get('ingredients') or []) - have_set)
    basket_info = shopping_plan.summary(plan, sorted(final_basket), have_match)

    # 요약의 **숫자는 서버가 쓴다.**
    #
    # LLM 은 식단을 고르는 시점에 답을 쓰는데, 장바구니는 그 뒤에 정해진다.
    # 그래서 LLM 이 숫자를 말하면 반드시 화면과 어긋난다(실제로 "0개짜리만
    # 엄선했다" 고 해 놓고 여섯 개가 떴다). LLM 에게는 **조건을 어떻게 읽었는지**
    # 한 문장만 맡기고, 무엇을 썼고 무엇을 사야 하는지는 여기서 센다.
    summary_text = _plan_summary(plan, have, sorted(final_basket), request_text,
                                 ai_summary, expiring=expiring, bold=bool(body.get('markdown')))

    history_id = save_ai_plan_history(user_id, request_text, summary_text, basket_info, plan) if user_id else None
    return jsonify({'plan': plan, 'usage': usage, 'basket': basket_info,
                    'summary': summary_text, 'history_id': history_id})


@app.route('/api/events', methods=['GET', 'POST'])
def collect_events():
    """화면 진입·핵심 행동 기록을 받는다.

    로그인하지 않아도 받는다 — **비회원이 어디서 나가는지가 오히려 더 궁금하다**
    (광고로 들어온 사람은 대부분 비회원 상태로 둘러본다).

    실패해도 절대 사용자에게 티나지 않게 한다. 기록은 부수적인 일이라, 이것 때문에
    화면이 멈추거나 오류가 뜨면 본말이 전도된다. 항상 200 을 돌려준다.
    """
    # GET 은 기록하지 않는 점검용 — 이 서버가 text/plain 본문(sendBeacon)을 읽는 버전인지 배포 뒤에 확인하려고 둔다.
    if request.method == 'GET':
        return jsonify({'ok': True, 'accepts_text_plain': True})
    try:
        import usage_quota
        import user_events

        user_id, device_id = usage_quota.caller_identity()
        # force=True: `text/plain` 으로 온 본문도 JSON 으로 읽는다. 다운로드 페이지가 스토어로 넘어가기 직전에 쓰는
        # `navigator.sendBeacon(주소, 문자열)` 은 Content-Type 이 text/plain 이라(사전 확인 요청이 필요 없는 단순 요청 —
        # 페이지가 사라져도 나간다) 예전 방식(application/json fetch)이 중간에 끊기는 안드로이드에서 기록이 안 남았다.
        body = request.get_json(silent=True, force=True) or {}
        if not device_id:
            device_id = str(body.get('device_id') or '').strip()[:64] or None
        # 앱이 platform 을 안 보내는 옛 버전이어도 요청 머리글(Origin)로 안드로이드·iOS·웹을 구분한다.
        hint = user_events.platform_from_headers(
            request.headers.get('Origin'), request.headers.get('User-Agent')
        )
        saved = user_events.record(
            get_db, body.get('events'), user_id=user_id, device_id=device_id,
            platform_hint=hint,
        )
        return jsonify({'saved': saved})
    except Exception as e:  # noqa: BLE001
        print(f"[events] 기록 실패(무시): {e}", flush=True)
        return jsonify({'saved': 0})


@app.route('/api/usage/request', methods=['GET', 'POST'])
def usage_request():
    """한도를 더 달라는 요청. 결제 대신 **사람이 처리**하는 창구다.

    로그인한 사용자만 받는다 — 비회원은 애초에 "가입하면 더 쓸 수 있다"가 답이라
    요청을 받을 이유가 없다.

    같은 사람이 여러 번 눌러도 대기 중인 요청은 하나만 남는다. 관리자가 처리해야
    할 것은 "사람" 이지 "클릭 횟수" 가 아니다.
    """
    try:
        import usage_quota

        user_id, _ = usage_quota.caller_identity()
        if user_id is None:
            return jsonify({'error': '로그인이 필요해요.'}), 401

        if request.method == 'GET':
            pending = usage_quota.open_request(get_db, user_id)
            return jsonify({'pending': bool(pending)})

        body = request.get_json(silent=True) or {}
        row, created = usage_quota.create_request(get_db, user_id, body.get('message'))
        return jsonify({
            'pending': True,
            'created': created,
            'message': ('요청을 남겼어요. 확인하고 늘려 드릴게요.'
                        if created else '이미 요청이 접수돼 있어요. 확인 중이에요.'),
        })
    except Exception as e:  # noqa: BLE001
        print(f"[usage_request] {e}", flush=True)
        return jsonify({'error': '요청을 남기지 못했어요. 잠시 후 다시 시도해 주세요.'}), 503


# 어드민 라우트(/api/admin/*)는 별도 파일에 모아 둔다 — 나중에 프론트만 떼거나
# 그 경로만 IP 제한 뒤로 넣기 쉽도록. 권한 검사는 모든 엔드포인트에서 서버가 한다.
try:
    import admin_api

    admin_api.register(app, get_db)

    # 어드민에서 승인한 사전 추가분을 사전 로더가 함께 읽도록 연결한다.
    # (서버가 도는 곳은 파일시스템이 임시라 CSV 에 못 쓴다 — dictionary_curation 참고)
    import dictionary_curation
    from ingredient_dictionary import set_extra_aliases_provider

    set_extra_aliases_provider(lambda: dictionary_curation.load_additions(get_db))
except Exception as _e:  # noqa: BLE001
    print(f"[admin] 라우트 등록 실패(어드민만 비활성): {_e}", flush=True)


@app.route('/api/usage', methods=['GET'])
def get_usage():
    """이번 주 남은 AI 사용량. 화면 세 곳(아이콘 배지 / 시트 헤더 / 마이페이지)이
    같은 값을 쓰도록 한 곳에서만 계산한다.

    로그인 여부와 무관하게 200을 준다 — 비회원도 한도가 있고, 그 값을 보여줘야
    "가입하면 더 쓸 수 있다"고 말할 수 있다.
    """
    try:
        import usage_quota
        user_id, device_id = usage_quota.caller_identity()
        return jsonify(usage_quota.status(get_db, user_id=user_id, device_id=device_id))
    except Exception as e:  # noqa: BLE001
        print(f"[usage] 조회 실패: {e}", flush=True)
        return jsonify({'error': '사용량을 불러오지 못했어요.'}), 503


# =====================
# 쿠팡 링크 클릭 측정
# =====================

@_once_per_process
def ensure_coupang_click_table():
    """쿠팡 클릭 로그 테이블 생성 (없을 때만)"""
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS coupang_clicks (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                source VARCHAR(20) NOT NULL,        -- 'pill' | 'card_cta'
                ingredient VARCHAR(100) NULL,       -- 어떤 재료를 눌렀는지
                lacking_count INT NULL,             -- 그 카드의 부족 재료 개수
                recipe_id INT NULL,
                page VARCHAR(120) NULL,             -- 어느 화면에서 눌렀는지
                created_at DATETIME NOT NULL,
                INDEX idx_created_at (created_at),
                INDEX idx_source (source),
                INDEX idx_ingredient (ingredient)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        db.commit()
    finally:
        db.close()


@app.route('/api/track/coupang-click', methods=['POST'])
def track_coupang_click():
    """쿠팡 링크 클릭을 기록한다.

    광고 자리를 늘리기 전에 "어떤 경로가 실제로 눌리는지"를 알기 위한 것.
    측정 실패가 사용자 동작을 막으면 안 되므로 어떤 경우에도 200 을 반환한다.
    """
    try:
        data = request.get_json(silent=True) or {}
        source = (data.get('source') or '')[:20]
        # feed_card(목록 사이 광고 카드)는 화면이 보내고 있었는데 여기서 빠져 있어 조용히 버려졌다.
        # cheap = 「싸게 해 먹기」 시세 카드의 '사러 가기'(2026-12-21).
        if source not in ('pill', 'card_cta', 'feed_card', 'cheap'):
            return jsonify({'ok': True}), 200

        ensure_coupang_click_table()
        db = get_db()
        cursor = db.cursor()
        try:
            cursor.execute(
                """INSERT INTO coupang_clicks
                   (source, ingredient, lacking_count, recipe_id, page, created_at)
                   VALUES (%s, %s, %s, %s, %s, NOW())""",
                (
                    source,
                    (data.get('ingredient') or '')[:100] or None,
                    data.get('lackingCount') if isinstance(data.get('lackingCount'), int) else None,
                    data.get('recipeId') if isinstance(data.get('recipeId'), int) else None,
                    (data.get('page') or '')[:120] or None,
                ),
            )
            db.commit()
        finally:
            db.close()
        return jsonify({'ok': True}), 200
    except Exception as e:
        print(f"[track_coupang_click] {e}", flush=True)
        return jsonify({'ok': True}), 200


@_once_per_process
def ensure_push_subscriptions_table():
    """웹 푸시 구독 테이블 생성 (없을 때만).

    로그인한 사용자만 대상이다 — 서버가 "이 사람 냉장고에 뭐가 곧 상하는지"를
    계산하려면 user_ingredients 를 봐야 하는데, 비회원 냉장고는 브라우저
    localStorage 에만 있어 서버가 애초에 알 방법이 없다.
    """
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS push_subscriptions (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                endpoint VARCHAR(500) NOT NULL,
                p256dh VARCHAR(255) NOT NULL,
                auth VARCHAR(255) NOT NULL,
                created_at DATETIME NOT NULL,
                last_seen_at DATETIME NOT NULL,
                UNIQUE INDEX uniq_endpoint (endpoint(255)),
                INDEX idx_user_id (user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        db.commit()
    finally:
        db.close()


@app.route('/api/push/vapid-public-key', methods=['GET'])
def push_vapid_public_key():
    """프론트가 `pushManager.subscribe()` 에 쓸 공개키. 비밀이 아니라 로그인 불필요."""
    # 실제 배포(Railway)에 환경변수를 안 넣어도 동작하도록 기본값을 박아 둔다 —
    # 이 키는 "공개"키라 코드에 있어도 안전하다(개인키만 backend/.env, 로컬 전용).
    key = os.getenv('VAPID_PUBLIC_KEY') or (
        'BHPWKH0mxUwZ5cnliY2nZQ6acTWhU3vFnxEefprYG7aL5grF1tiweAXQR_XnB_U7'
        'AChXYCQC3R7WHjOSQucCP2w'
    )
    return jsonify({'publicKey': key})


def _push_auth_user_id():
    """Authorization 헤더의 JWT 에서 user_id 를 뽑는다. 없거나 무효면 None."""
    auth_header = request.headers.get('Authorization') or ''
    if not auth_header.startswith('Bearer '):
        return None
    payload = verify_jwt_token(auth_header.split(' ', 1)[1])
    return payload.get('user_id') if payload else None


@app.route('/api/push/subscribe', methods=['POST'])
def push_subscribe():
    """이 기기를 구독 목록에 넣는다(이미 있으면 최신 시각만 갱신)."""
    user_id = _push_auth_user_id()
    if not user_id:
        return jsonify({'error': '로그인이 필요합니다.'}), 401

    data = request.get_json(silent=True) or {}
    endpoint = (data.get('endpoint') or '').strip()
    keys = data.get('keys') or {}
    p256dh = (keys.get('p256dh') or '').strip()
    auth = (keys.get('auth') or '').strip()
    if not endpoint or not p256dh or not auth:
        return jsonify({'error': '구독 정보가 올바르지 않습니다.'}), 400

    ensure_push_subscriptions_table()
    db = get_db()
    cursor = db.cursor()
    try:
        # 같은 기기가 다시 구독해도 행이 늘지 않게 endpoint 로 upsert.
        cursor.execute(
            """INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at, last_seen_at)
               VALUES (%s, %s, %s, %s, NOW(), NOW())
               ON DUPLICATE KEY UPDATE
                 user_id = VALUES(user_id), p256dh = VALUES(p256dh),
                 auth = VALUES(auth), last_seen_at = NOW()""",
            (user_id, endpoint[:500], p256dh[:255], auth[:255]),
        )
        db.commit()
    finally:
        db.close()
    return jsonify({'ok': True})


@app.route('/api/push/unsubscribe', methods=['POST'])
def push_unsubscribe():
    """이 기기를 구독 목록에서 뺀다."""
    data = request.get_json(silent=True) or {}
    endpoint = (data.get('endpoint') or '').strip()
    if not endpoint:
        return jsonify({'error': 'endpoint 가 없습니다.'}), 400

    ensure_push_subscriptions_table()
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("DELETE FROM push_subscriptions WHERE endpoint = %s", (endpoint[:500],))
        db.commit()
    finally:
        db.close()
    return jsonify({'ok': True})


@_once_per_process
def ensure_push_device_tokens_table():
    """네이티브 앱(안드로이드/iOS) 푸시 토큰 테이블 생성 (없을 때만).

    웹 푸시 구독(`push_subscriptions`: endpoint + 암호화 키 2개)과 모양이 전혀 달라서
    — 네이티브는 FCM 토큰 문자열 하나뿐 — 같은 테이블에 억지로 넣지 않고 따로 둔다.
    발송 배치(`scripts/send_expiry_push_notifications.py`)가 두 테이블을 다 본다.
    """
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS push_device_tokens (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                token VARCHAR(512) NOT NULL,
                platform VARCHAR(16) NOT NULL,
                created_at DATETIME NOT NULL,
                last_seen_at DATETIME NOT NULL,
                UNIQUE INDEX uniq_token (token(255)),
                INDEX idx_user_id (user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        db.commit()
    finally:
        db.close()


@app.route('/api/push/native/register', methods=['POST'])
def push_native_register():
    """네이티브 앱 기기의 FCM 토큰을 등록한다(이미 있으면 주인·시각만 갱신).

    앱은 켤 때마다 토큰을 새로 받아 여기로 다시 보낸다(토큰이 조용히 바뀔 수 있어서) —
    같은 토큰이면 행이 늘지 않고, 같은 폰에서 다른 계정으로 로그인했으면 주인이 바뀐다.
    """
    user_id = _push_auth_user_id()
    if not user_id:
        return jsonify({'error': '로그인이 필요합니다.'}), 401

    data = request.get_json(silent=True) or {}
    token = (data.get('token') or '').strip()
    platform = (data.get('platform') or '').strip().lower()
    if not token or len(token) > 512 or platform not in ('android', 'ios'):
        return jsonify({'error': '토큰 정보가 올바르지 않습니다.'}), 400

    ensure_push_device_tokens_table()
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute(
            """INSERT INTO push_device_tokens (user_id, token, platform, created_at, last_seen_at)
               VALUES (%s, %s, %s, NOW(), NOW())
               ON DUPLICATE KEY UPDATE
                 user_id = VALUES(user_id), platform = VALUES(platform), last_seen_at = NOW()""",
            (user_id, token, platform),
        )
        db.commit()
    finally:
        db.close()
    return jsonify({'ok': True})


@app.route('/api/push/native/unregister', methods=['POST'])
def push_native_unregister():
    """네이티브 앱 기기의 토큰을 뺀다(앱에서 알림을 끔)."""
    data = request.get_json(silent=True) or {}
    token = (data.get('token') or '').strip()
    if not token:
        return jsonify({'error': 'token 이 없습니다.'}), 400

    ensure_push_device_tokens_table()
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("DELETE FROM push_device_tokens WHERE token = %s", (token[:512],))
        db.commit()
    finally:
        db.close()
    return jsonify({'ok': True})


@app.route('/api/push/status', methods=['GET'])
def push_status():
    """지금 로그인한 사용자가 (어느 기기로든 — 웹이든 네이티브 앱이든) 구독 중인지."""
    user_id = _push_auth_user_id()
    if not user_id:
        return jsonify({'subscribed': False})

    ensure_push_subscriptions_table()
    ensure_push_device_tokens_table()
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("SELECT 1 FROM push_subscriptions WHERE user_id = %s LIMIT 1", (user_id,))
        found = cursor.fetchone() is not None
        if not found:
            cursor.execute("SELECT 1 FROM push_device_tokens WHERE user_id = %s LIMIT 1", (user_id,))
            found = cursor.fetchone() is not None
    finally:
        db.close()
    return jsonify({'subscribed': found})


@app.route('/api/push/server-ready', methods=['GET'])
def push_server_ready():
    """서버가 바로 푸시를 보낼 수 있는지(인증 정보가 읽히는지)만 예/아니오로 — 비밀 값은 내보내지 않는다(2026-10-16)."""
    import push_send
    out = {}
    try:
        out['android'] = bool(push_send._load_fcm()[0])
    except Exception as e:
        out['android'] = False
        out['android_error'] = type(e).__name__
    try:
        cfg = push_send._load_apns()
        out['ios'] = bool(cfg and push_send._apns_bearer(cfg))
    except Exception as e:
        out['ios'] = False
        out['ios_error'] = type(e).__name__
    try:
        import pywebpush  # noqa: F401
        out['web'] = bool(os.getenv('VAPID_PRIVATE_KEY'))
    except ImportError:
        out['web'] = False
    return jsonify(out)


@app.route('/api/health')
def health_check():
    return jsonify({
        'status': 'healthy',
        'environment': os.getenv('FLASK_ENV', 'development'),
        'debug': os.getenv('FLASK_DEBUG', 'false')
    })

if __name__ == '__main__':
    debug_mode = os.getenv('FLASK_DEBUG', 'false').lower() == 'true'
    app.run(host='0.0.0.0', port=5000, debug=debug_mode)