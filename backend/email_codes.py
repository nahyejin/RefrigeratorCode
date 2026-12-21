"""이메일 인증코드 — 서버 메모리에 저장하지 않고 **계산으로** 만든다 (2026-12-21 보안 2차).

왜 바꿨나:
    예전에는 보낸 코드를 서버 메모리 사전에 넣어 두고 맞는지 비교했다.
    그런데 서버는 gunicorn 워커 2개(`-w 2`)로 돌고, 워커마다 메모리가 따로다.
    「코드 보내기」를 받은 워커와 「코드 확인」·「비밀번호 바꾸기」를 받은 워커가
    다르면 **「인증 코드가 만료되었거나 존재하지 않습니다」**가 난다. 요청이
    워커에 나뉘는 건 운에 달려서, 비밀번호 찾기가 반쯤 실패할 수 있었다.
    같은 이유로 서버가 가입 때 인증 여부를 확인할 수도 없었다(그래서
    `REQUIRE_EMAIL_VERIFICATION` 이 꺼져 있었다).

어떻게 하나:
    코드 = HMAC(서버 비밀키, 「이메일|10분 칸 번호」) 의 앞 6자리 숫자.
    워커가 몇 개든 같은 이메일·같은 시각이면 **같은 코드**가 나오므로 저장이
    필요 없다. 코드는 발급된 칸과 바로 앞 칸에서 맞는 것으로 본다(10~20분).
    비밀키를 모르면 코드를 미리 계산할 수 없다.

틀린 횟수 제한은 이 모듈이 아니라 호출하는 쪽(app.py `_code_check`)이 한다 —
코드를 「버려서」 막던 예전 방식은 쓸 수 없어서 **시간당 횟수**로 막는다.
"""

import hashlib
import hmac
import time

# 코드 한 칸의 길이(초). 코드는 발급된 칸 + 바로 앞 칸에서 유효하다 → 최소 10분, 최대 20분.
CODE_WINDOW = 600


def _bucket(now=None):
    return int((time.time() if now is None else now) // CODE_WINDOW)


def _code_for(email, bucket, secret):
    key = (str(secret) + ':email-code').encode('utf-8')
    msg = f'{str(email).strip().lower()}|{bucket}'.encode('utf-8')
    digest = hmac.new(key, msg, hashlib.sha256).digest()
    return str(int.from_bytes(digest[:8], 'big') % 1_000_000).zfill(6)


def issue(email, secret, now=None):
    """이 이메일로 지금 보낼 6자리 코드."""
    return _code_for(email, _bucket(now), secret)


def matches(email, code, secret, now=None):
    """입력한 코드가 지금 유효한가(발급된 칸 또는 바로 앞 칸). 상수 시간으로 비교한다."""
    given = str(code or '').strip().encode('utf-8')
    b = _bucket(now)
    ok = False
    for bucket in (b, b - 1):  # 먼저 맞아도 멈추지 않는다 — 걸린 시간으로 어느 칸인지 새지 않게
        if hmac.compare_digest(_code_for(email, bucket, secret).encode('utf-8'), given):
            ok = True
    return ok
