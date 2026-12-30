"""스레드 자동화 — 새 댓글 모으기 / 검토 끝난 답글·새 글 올리기.

    python scripts/threads_bot.py fetch            # 내가 아직 답 안 한 남의 답글 → JSON 출력
    python scripts/threads_bot.py post FILE.json   # 승인된 항목 올리기 → 결과 JSON 출력
    python scripts/threads_bot.py next             # store/threads_queue.json 의 다음 글 하나 올리기(하루 1개)
    python scripts/threads_bot.py stats            # 최근 글 조회·답글·좋아요

토큰은 .env.threads 의 THREADS_TOKEN(깃 무시). 값은 절대 출력하지 않는다.
post 입력 = [{"id": 검토 문서 id, "kind": "reply"|"post", "text": ..., "reply_to": 답글 id(reply만),
              "image_urls": 공개 주소 목록(post에서 선택, .mp4/.mov 는 영상), "first_reply": 올린 뒤 바로 달 첫 답글(post에서 선택)}]
"""
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ENV = Path(__file__).resolve().parent.parent / ".env.threads"
API = "https://graph.threads.net/v1.0/"
ME = "yoalmot.mom"


def token():
    if not ENV.exists():  # 클라우드: 토큰은 환경의 네트워크 비밀(graph.threads.net)로 프록시가 붙인다
        return None
    for line in ENV.read_text(encoding="utf-8-sig").splitlines():
        if line.startswith("THREADS_TOKEN="):
            return line.split("=", 1)[1].strip()
    raise SystemExit(".env.threads 에 THREADS_TOKEN 이 없어요")


def call(path, method="GET", **q):
    t = token()
    if t:
        q["access_token"] = t
    data = urllib.parse.urlencode(q)
    url = API + path + ("?" + data if method == "GET" else "")
    req = urllib.request.Request(url, data=data.encode() if method == "POST" else None, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError(e.read().decode("utf-8", "replace"))


def my_posts(limit=15):
    return call("me/threads", fields="id,text,timestamp,permalink", limit=limit)["data"]


def conversation(post_id):
    """글 하나의 대화 전체. 한 번에 25개만 오므로 끝까지 넘겨 읽는다(첫 쪽만 읽으면 단 답글을 못 보고 또 단다)."""
    rows, after = [], {}
    while True:
        r = call(post_id + "/conversation", fields="id,text,username,timestamp,replied_to", reverse="false", **after)
        rows += r.get("data", [])
        paging = r.get("paging", {})
        if not paging.get("next"):
            return rows
        after = {"after": paging["cursors"]["after"]}


def fetch():
    """최근 내 글들의 대화에서, 남이 쓴 답글 중 내가 아직 답 안 한 것."""
    out = []
    for p in my_posts():
        conv = conversation(p["id"])
        byid = {c["id"]: c for c in conv}
        mine = [c for c in conv if c.get("username") == ME and c.get("replied_to")]
        for c in conv:
            if c.get("username") == ME:
                continue
            # 답한 것 = 이 답글에 직접 답했거나, 이 답글 뒤에 같은 사람의 다른 답글에 답함
            # (폰에서 맨 위 답글에 한꺼번에 답하는 경우가 많다)
            if any(m["replied_to"]["id"] == c["id"] or
                   (m["timestamp"] > c["timestamp"] and byid.get(m["replied_to"]["id"], {}).get("username") == c.get("username"))
                   for m in mine):
                continue
            parent = byid.get((c.get("replied_to") or {}).get("id"))
            out.append({
                "id": c["id"], "username": c.get("username"), "text": c.get("text") or "",
                "timestamp": c.get("timestamp"), "post_id": p["id"], "post_text": p.get("text") or "",
                "permalink": p.get("permalink"),
                # 내 답글에 다시 단 답이면 그 맥락도 같이
                "parent_text": parent.get("text") if parent else None,
                "parent_user": parent.get("username") if parent else None,
            })
    return out


def wait_ready(cid):
    for _ in range(90):  # 영상은 처리에 1~2분 걸린다
        st = call(cid, fields="status,error_message")
        if st.get("status") == "FINISHED":
            return
        if st.get("status") in ("ERROR", "EXPIRED"):
            raise RuntimeError(st.get("error_message") or st.get("status"))
        time.sleep(2)
    raise RuntimeError("컨테이너 준비 시간 초과")


def media(u, **extra):
    """주소 확장자로 사진/영상을 가른다."""
    if u.lower().split("?")[0].endswith((".mp4", ".mov")):
        return dict(media_type="VIDEO", video_url=u, **extra)
    return dict(media_type="IMAGE", image_url=u, **extra)


def publish(item):
    q = {"text": item["text"]}
    imgs = item.get("image_urls") or []
    if item["kind"] == "reply":
        q.update(media_type="TEXT", reply_to_id=item["reply_to"])
    elif len(imgs) > 1:  # 사진·영상 여러 개 = 캐러셀(2~20개): 하나마다 항목 컨테이너 → 묶음 컨테이너
        kids = []
        for u in imgs[:20]:
            k = call("me/threads", "POST", **media(u, is_carousel_item="true"))["id"]
            wait_ready(k)
            kids.append(k)
        q.update(media_type="CAROUSEL", children=",".join(kids))
    elif imgs or item.get("image_url"):
        q.update(media(imgs[0] if imgs else item["image_url"]))
    else:
        q.update(media_type="TEXT")
    cid = call("me/threads", "POST", **q)["id"]
    wait_ready(cid)
    mid = call("me/threads_publish", "POST", creation_id=cid)["id"]
    link = call(mid, fields="permalink").get("permalink")
    if item["kind"] == "post" and item.get("first_reply"):  # 가이드: 결론·다음 편 예고는 올리자마자 첫 답글로
        time.sleep(5)
        publish({"id": item["id"], "kind": "reply", "text": item["first_reply"], "reply_to": mid})
    return {"id": item["id"], "ok": True, "media_id": mid, "permalink": link}


def post(path):
    """답글은 올리기 직전에 다시 읽어, 이미 답한 댓글이면 건너뛴다(같은 댓글에 두 번 달지 않게)."""
    items = json.loads(Path(path).read_text(encoding="utf-8"))
    todo = {c["id"] for c in fetch()} if any(i["kind"] == "reply" for i in items) else set()
    res = []
    for i in items:
        if i["kind"] == "reply" and i["reply_to"] not in todo:
            res.append({"id": i["id"], "ok": False, "skipped": "이미 답했거나 최근 글 15개의 댓글이 아님"})
            continue
        todo.discard(i.get("reply_to"))
        res += post_items([i])
    return res


def post_items(items):
    res = []
    for item in items:
        try:
            res.append(publish(item))
        except Exception as e:  # 하나 실패해도 나머지는 계속
            res.append({"id": item["id"], "ok": False, "error": str(e)[:300]})
    return res


QUEUE = Path(__file__).resolve().parent.parent / "store" / "threads_queue.json"


def next_post():
    """순서표에서 다음 글 하나를 올리고 표시한다. 오늘(한국 시간) 이미 올린 글이 있거나 같은 글이 있으면 올리지 않는다."""
    q = json.loads(QUEUE.read_text(encoding="utf-8"))
    kst = timezone(timedelta(hours=9))
    today = datetime.now(kst).date()
    recent = my_posts(25)
    extra = {it.get("link") for it in q if it.get("extra")}  # 사용자가 따로 시켜 올린 글은 하루 1개에 세지 않는다
    if any(x.get("permalink") not in extra and datetime.strptime(x["timestamp"], "%Y-%m-%dT%H:%M:%S%z").astimezone(kst).date() == today for x in recent):
        return {"skipped": "오늘 올린 글이 이미 있음"}
    seen = {(x.get("text") or "").strip() for x in recent}
    for it in q:
        if it["status"] != "ready":
            continue
        if it["text"].strip() in seen:
            it["status"] = "posted"
            continue
        # 올리는 중 끊겨도 두 번 올라가지 않게 먼저 표시한다
        it["status"] = "posting"
        QUEUE.write_text(json.dumps(q, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        res = post_items([{"id": it["id"], "kind": "post", "text": it["text"]}])[0]
        it.update(status="posted", link=res["permalink"], date=str(today)) if res["ok"] else it.update(status="failed", error=res["error"])
        QUEUE.write_text(json.dumps(q, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        return {**res, "left": sum(x["status"] == "ready" for x in q)}
    QUEUE.write_text(json.dumps(q, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return {"skipped": "올릴 글이 없음", "left": 0}


def stats():
    out = []
    for p in my_posts(10):
        ins = call(p["id"] + "/insights", metric="views,likes,replies,reposts,quotes,shares")["data"]
        out.append({"id": p["id"], "date": p["timestamp"][:10], "first_line": (p.get("text") or "").split("\n")[0],
                    **{i["name"]: i["values"][0]["value"] for i in ins}})
    return out


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cmd = sys.argv[1] if len(sys.argv) > 1 else "fetch"
    result = {"fetch": fetch, "stats": stats, "next": next_post}.get(cmd)
    print(json.dumps(result() if result else post(sys.argv[2]), ensure_ascii=False, indent=1))
