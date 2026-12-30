/**
 * 마이캘린더 완료 기록의 기기 사본(2026-12-30) — 달마다 마지막으로 받은 서버 답. 열자마자 보여 주고, 서버가 답하면 바꾼다.
 * 서버가 느리거나 끊겼을 때 달력이 텅 비어 「기록이 다 날아갔다」로 보이던 문제 때문에 만들었다. 로그아웃·계정 전환 때 `AuthContext` 가 지운다.
 */
export const CALENDAR_CACHE_KEY = 'cookmatch_calendar_cache';
const MAX_MONTHS = 6;
interface Store { uid: string; months: [string, unknown[]][] }

function read(uid: string): Store {
  try {
    const s = JSON.parse(localStorage.getItem(CALENDAR_CACHE_KEY) || 'null');
    if (s && s.uid === uid && Array.isArray(s.months)) return s;
  } catch { /* 깨졌으면 새로 시작 */ }
  return { uid, months: [] };
}

export function cachedMonth<T>(uid: string | number, month: string): T[] | null {
  return (read(String(uid)).months.find(([m]) => m === month)?.[1] as T[] | undefined) ?? null;
}

export function cacheMonth(uid: string | number, month: string, entries: unknown[]): void {
  const s = read(String(uid));
  const months = [[month, entries] as [string, unknown[]], ...s.months.filter(([m]) => m !== month)].slice(0, MAX_MONTHS);
  try { localStorage.setItem(CALENDAR_CACHE_KEY, JSON.stringify({ uid: s.uid, months })); } catch { /* 못 남기면 다음에도 서버를 기다린다 */ }
}
