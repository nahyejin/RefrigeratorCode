"""DB 접속 재사용(2026-12-30).

요청마다 DB 에 새로 접속했는데, 그 접속이 **가끔 3~5초** 걸렸다(운영 실측: DB 를 안 쓰는 요청은 늘 0.2초, 쓰는 요청만 간헐적으로 +3초).
이미 맺은 접속은 바로 답하므로 버리지 않고 돌려쓴다.

부르는 쪽은 그대로다 — `get_db()` 로 받고 `close()` 로 놓는다. `close()` 는 되돌리기(rollback) 후 보관함에 넣는다.
커밋 안 한 변경이 사라지는 것은 진짜로 끊던 때와 같다. 놓은 뒤에 다시 쓰면 오류가 난다(남의 요청에 끼어들지 못하게).
"""
import threading
import time

import pymysql

MAX_IDLE = 8          # 프로세스마다 보관하는 접속 수
KEEP_WARM = 8         # 한가할 때도 이만큼은 살려 둔다(프로세스의 스레드 수와 같게 — 몰려도 새로 맺지 않는다)
CHECK_AFTER = 20      # 이만큼(초) 쉬었으면 쓰기 전에 살아 있는지 묻는다
KEEPER_EVERY = 45     # 쉬는 접속을 확인하는 간격(초)
MAX_AGE = 3600        # 한 접속을 쓰는 최대 시간(초)
PING_TIMEOUT = 2      # 죽은 접속을 붙들고 오래 기다리지 않게


class PooledConnection:
    """빌려 준 접속. 놓으면(`close`) 껍데기만 못 쓰게 되고 속의 접속은 보관함으로 돌아간다."""

    def __init__(self, pool, raw, born):
        self._pool, self._raw, self._born = pool, raw, born

    def __getattr__(self, name):
        raw = self.__dict__.get('_raw')
        if raw is None:
            raise pymysql.err.InterfaceError(0, '이미 놓은 DB 접속입니다')
        return getattr(raw, name)

    def close(self):
        raw, self._raw = self._raw, None
        if raw is not None:
            self._pool._give_back(raw, self._born)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


class Pool:
    def __init__(self, connect):
        self._connect = connect
        self._lock = threading.Lock()
        self._idle = []            # [(접속, 만든 때, 놓은 때)] — 맨 뒤가 가장 최근
        self._keeper = None

    def get(self):
        self._start_keeper()
        while True:
            with self._lock:
                item = self._idle.pop() if self._idle else None
            if item is None:
                return PooledConnection(self, self._connect(), time.monotonic())
            raw, born, since = item
            if time.monotonic() - since < CHECK_AFTER or self._alive(raw):
                return PooledConnection(self, raw, born)
            self._discard(raw)

    def _give_back(self, raw, born):
        try:
            if not raw.open or time.monotonic() - born > MAX_AGE:
                raise pymysql.err.OperationalError('버릴 접속')
            raw.rollback()
        except Exception:
            self._discard(raw)
            return
        with self._lock:
            if len(self._idle) < MAX_IDLE:
                self._idle.append((raw, born, time.monotonic()))
                return
        self._discard(raw)

    @staticmethod
    def _alive(raw):
        before = raw._read_timeout
        try:
            raw._read_timeout = PING_TIMEOUT
            raw.ping(reconnect=False)
            return True
        except Exception:
            return False
        finally:
            raw._read_timeout = before

    @staticmethod
    def _discard(raw):
        try:
            raw.close()
        except Exception:
            pass

    # ── 한가할 때 살려 두기 ─────────────────────────────
    def _start_keeper(self):
        if self._keeper is not None:
            return
        with self._lock:
            if self._keeper is None:
                self._keeper = threading.Thread(target=self._keep, name='db-pool-keeper', daemon=True)
                self._keeper.start()

    def _keep(self):
        while True:
            try:
                self.maintain()
            except Exception as e:  # DB 가 잠깐 안 돼도 이 일꾼은 살아 있어야 한다
                print(f'[db_pool] 접속 유지 실패: {type(e).__name__}')
            time.sleep(KEEPER_EVERY)

    def maintain(self):
        """오래 쉰 것부터 하나씩 꺼내 확인하고, `KEEP_WARM` 개까지 채운다. 확인하는 동안에도 나머지는 빌려 갈 수 있다."""
        with self._lock:
            n = len(self._idle)
        kept = 0
        for _ in range(n):
            with self._lock:
                if not self._idle:
                    break
                raw, born, _since = self._idle.pop(0)
            if kept < KEEP_WARM and time.monotonic() - born <= MAX_AGE and self._alive(raw):
                kept += 1
                with self._lock:
                    self._idle.append((raw, born, time.monotonic()))
            else:
                self._discard(raw)
        while True:
            with self._lock:
                if len(self._idle) >= KEEP_WARM:
                    return
            raw = self._connect()
            with self._lock:
                self._idle.append((raw, time.monotonic(), time.monotonic()))
