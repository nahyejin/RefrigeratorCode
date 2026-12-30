"""쿡매치 인스타(cook._.match) 릴스 올리기.

    python scripts/instagram_bot.py check                     # 계정·오늘 올린 수(읽기만)
    python scripts/instagram_bot.py upload 영상.mp4 글.md      # 비공개로 서버에 올려 두기 → 컨테이너 id (공개 안 됨, 24시간 뒤 사라짐)
    python scripts/instagram_bot.py publish <컨테이너 id>      # 공개. 사용자가 허락한 것만
    python scripts/instagram_bot.py recent                    # 최근 게시물 주소

글.md 는 store/data_reels/ 형식 — 「## 인스타 본문」 아래부터 다음 「## 」 앞까지를 본문으로 쓴다.
첫 댓글은 권한을 받지 않아(댓글 권한 없음) 자동으로 달지 않는다.
토큰: PC 는 .env.instagram 의 INSTAGRAM_TOKEN(깃 무시), 클라우드는 환경의 네트워크 비밀이 붙인다. 값은 출력하지 않는다.
"""
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ENV = Path(__file__).resolve().parent.parent / ".env.instagram"
IG = "17841430174915037"
API = "https://graph.facebook.com/v27.0/"
UPLOAD = "https://rupload.facebook.com/ig-api-upload/v27.0/"


def auth():
    if not ENV.exists():
        return {}
    return {"Authorization": "Bearer " + ENV.read_text(encoding="utf-8-sig").split("INSTAGRAM_TOKEN=", 1)[1].split()[0]}


def send(url, data=None, method="GET", headers=None):
    req = urllib.request.Request(url, data=data, method=method, headers={**auth(), **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise SystemExit(f"HTTP {e.code} {e.read().decode('utf-8', 'replace')[:600]}")


def api(path, method="GET", **q):
    body = urllib.parse.urlencode(q)
    return send(API + path + ("?" + body if method == "GET" and q else ""), body.encode() if method == "POST" else None, method)


def caption(md):
    m = re.search(r"^## 인스타 본문\s*\n(.*?)(?=^## |\Z)", Path(md).read_text(encoding="utf-8"), re.S | re.M)
    text = m[1].strip()
    if len(text) > 2200 or text.count("#") > 30 or re.search(r"\[[^\]]*\]|https?://", text):
        raise SystemExit("본문을 확인하세요: 2,200자·해시태그 30개 이하, 빈 대괄호·URL 없음")
    return text


def upload(video, md):
    data = Path(video).read_bytes()
    cid = api(f"{IG}/media", "POST", media_type="REELS", upload_type="resumable", caption=caption(md), share_to_feed="true", thumb_offset="0")["id"]
    send(UPLOAD + cid, data, "POST", {"offset": "0", "file_size": str(len(data)), "Content-Type": "application/octet-stream"})
    for _ in range(60):
        st = api(cid, fields="status_code,status")
        if st["status_code"] != "IN_PROGRESS":
            break
        time.sleep(5)
    return {"container": cid, **st}


def publish(cid):
    st = api(cid, fields="status_code")["status_code"]
    if st != "FINISHED":  # 이미 올린 것(PUBLISHED)·만료(EXPIRED)면 다시 올리지 않는다
        raise SystemExit(f"올릴 수 없는 상태: {st}")
    mid = api(f"{IG}/media_publish", "POST", creation_id=cid)["id"]
    return api(mid, fields="id,permalink,timestamp")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cmd, *a = sys.argv[1:] or ["check"]
    out = {
        "check": lambda: [api(IG, fields="username,media_count,followers_count"), api(f"{IG}/content_publishing_limit", fields="quota_usage")],
        "recent": lambda: api(f"{IG}/media", fields="caption,media_type,permalink,timestamp", limit="5"),
        "upload": lambda: upload(*a),
        "publish": lambda: publish(*a),
    }[cmd]()
    print(json.dumps(out, ensure_ascii=False, indent=1))
