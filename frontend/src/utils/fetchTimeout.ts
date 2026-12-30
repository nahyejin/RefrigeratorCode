/** 제한 시간이 있는 `fetch`. 서버가 답을 안 주면 「불러오는 중」이 끝나지 않으므로, 시간이 지나면 실패로 끝낸다(2026-12-30 마이캘린더). */
export async function fetchTimeout(url: string, init: RequestInit = {}, ms = 15000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const body = await res.blob(); // 본문까지 받아야 끝난 것이다
    return new Response(res.status === 204 || res.status === 304 ? null : body, { status: res.status, headers: res.headers });
  } finally {
    clearTimeout(timer);
  }
}
