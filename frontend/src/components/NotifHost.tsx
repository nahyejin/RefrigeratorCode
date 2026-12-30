import React from 'react';
import { useNavigate } from 'react-router-dom';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import Portal from './Portal';
import { openCookMode } from '../utils/cookMode';
import { track } from '../utils/track';
import {
  NOTIF_ASK_EVENT, NOTIF_CHANGED_EVENT, type NotifAskKind,
  canAskNotif, initNotifs, isNotifOn, markAsked, notifAvailable, rescheduleNotifs, turnNotifOn,
} from '../utils/localNotif';

/**
 * 「알림 받기」 앱 쪽 배선 — 화면은 한 줄 권유뿐이다(2026-12-08 시안 확정).
 *
 *  1) 앱을 켤 때·다시 볼 때·재료/계획/즐겨찾기가 바뀔 때 앞으로 7일 알림을 다시 예약한다(utils/localNotif.ts).
 *  2) 알림을 누르면 그 레시피 창을 연다(계획은 마이캘린더, 소비기한은 냉장고요리로 먼저 이동).
 *  3) 계획 담기·즐겨찾기·재료 넣기 **직후** 알림이 꺼져 있으면 아래에 한 줄을 띄운다:
 *     「12월 9일에 담았어요 · 그날 아침에 알려 드릴까요? [알림 받기]」.
 *     재료는 한 번에 여러 개 넣으니 **넣기를 마칠 때 한 번**(마지막 추가 뒤 2.5초 조용하면).
 *     하루 한 번·다 합쳐 5번까지, 안 누르면 6초 뒤 사라진다(「나중에」 버튼 없음).
 *
 * 웹에서는 아무것도 안 한다(휴대폰 예약 알림이 없다 — 웹은 마이페이지의 예전 푸시 토글).
 */

const FAVORITES_KEY = 'my_favorite_recipes';
const FRIDGE_KEY = 'myfridge_ingredients';

type Ask = { kind: NotifAskKind; head: string; question: string };
type Shown = Ask | { kind: 'result'; text: string };

function dateLabel(key?: string): string | null {
  const m = key?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[2])}월 ${Number(m[3])}일` : null;
}

function buildAsk(kind: NotifAskKind, detail: { date?: string; count?: number }): Ask {
  if (kind === 'plan') {
    const d = dateLabel(detail.date);
    return { kind, head: d ? `${d}에 담았어요` : '계획에 담았어요', question: '그날 아침에 알려 드릴까요?' };
  }
  if (kind === 'fav') {
    const late = new Date().getHours() >= 16;
    return { kind, head: '즐겨찾기에 담았어요', question: late ? '내일 4시에 다시 알려 드릴까요?' : '4시에 다시 알려 드릴까요?' };
  }
  const n = detail.count || 0;
  return { kind, head: n > 0 ? `재료 ${n}개를 넣었어요` : '재료를 넣었어요', question: '상하기 전에 알려 드릴까요?' };
}

const NotifHost: React.FC = () => {
  const navigate = useNavigate();
  const [shown, setShown] = React.useState<Shown | null>(null);
  const hideTimer = React.useRef<number | null>(null);
  const fridgeTimer = React.useRef<number | null>(null);
  const fridgeCount = React.useRef(0);
  const reschedTimer = React.useRef<number | null>(null);

  const show = React.useCallback((s: Shown, ms: number) => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    setShown(s);
    hideTimer.current = window.setTimeout(() => setShown(null), ms);
  }, []);

  // 1) 예약 — 시작·다시 볼 때·데이터가 바뀔 때(몰아서 3초 뒤 한 번)
  React.useEffect(() => {
    if (!notifAvailable()) return;
    void initNotifs();
    const later = () => {
      if (!isNotifOn()) return;
      if (reschedTimer.current) window.clearTimeout(reschedTimer.current);
      reschedTimer.current = window.setTimeout(() => { void rescheduleNotifs(); }, 3000);
    };
    const onStorage = (e: Event) => {
      const key = (e as CustomEvent).detail?.key;
      if (key === FAVORITES_KEY || key === FRIDGE_KEY) later();
    };
    window.addEventListener('localStorageChange', onStorage);
    window.addEventListener('cookmatch:plan-changed', later);
    let appHandle: { remove: () => void } | null = null;
    let gone = false;
    App.addListener('appStateChange', s => { if (s.isActive) later(); })
      .then(h => { if (gone) h.remove(); else appHandle = h; }).catch(() => {});
    return () => {
      gone = true;
      window.removeEventListener('localStorageChange', onStorage);
      window.removeEventListener('cookmatch:plan-changed', later);
      appHandle?.remove();
    };
  }, []);

  // 2) 알림을 눌러 들어왔을 때
  React.useEffect(() => {
    if (!notifAvailable()) return;
    let handle: { remove: () => void } | null = null;
    let gone = false;
    LocalNotifications.addListener('localNotificationActionPerformed', action => {
      const extra = (action.notification?.extra || {}) as { kind?: string; recipeId?: number; url?: string };
      track('push_open', extra.kind || '');
      if (typeof extra.url === 'string' && extra.url.startsWith('/')) navigate(extra.url);
      const id = Number(extra.recipeId);
      if (Number.isFinite(id) && id > 0) window.setTimeout(() => openCookMode({ id }), 400);
    }).then(h => { if (gone) h.remove(); else handle = h; }).catch(() => {});
    return () => { gone = true; handle?.remove(); };
  }, [navigate]);

  // 3) 한 줄 권유
  React.useEffect(() => {
    if (!notifAvailable()) return;
    const ask = async (kind: NotifAskKind, detail: { date?: string; count?: number }) => {
      if (!(await canAskNotif())) return;
      markAsked();
      track('cta_view', `push_${kind}`);
      show(buildAsk(kind, detail), 6000);
    };
    const onAsk = (e: Event) => {
      const d = ((e as CustomEvent).detail || {}) as { kind: NotifAskKind; date?: string; count?: number };
      if (d.kind === 'fridge') {
        // 재료는 여러 개를 연달아 넣는다 — 마지막 추가 뒤 2.5초 조용하면 한 번
        fridgeCount.current += d.count || 1;
        if (fridgeTimer.current) window.clearTimeout(fridgeTimer.current);
        fridgeTimer.current = window.setTimeout(() => {
          const count = fridgeCount.current;
          fridgeCount.current = 0;
          void ask('fridge', { count });
        }, 2500);
        return;
      }
      // 화면이 먼저 띄우는 「담았어요」 토스트(약 1.6초)가 지나간 뒤에
      window.setTimeout(() => { void ask(d.kind, d); }, 1700);
    };
    const onChanged = () => { if (isNotifOn()) setShown(s => (s && s.kind !== 'result' ? null : s)); };
    window.addEventListener(NOTIF_ASK_EVENT, onAsk);
    window.addEventListener(NOTIF_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(NOTIF_ASK_EVENT, onAsk);
      window.removeEventListener(NOTIF_CHANGED_EVENT, onChanged);
    };
  }, [show]);

  const accept = async (kind: NotifAskKind) => {
    track('cta_click', `push_${kind}`);
    setShown(null);
    const r = await turnNotifOn();
    if (r === 'ok') show({ kind: 'result', text: '알림을 켰어요' }, 2200);
    else if (r === 'denied') show({ kind: 'result', text: '휴대폰 설정에서 쿡매치 알림을 허용해 주세요' }, 3500);
  };

  if (!shown) return null;

  const box: React.CSSProperties = {
    position: 'fixed', left: 12, right: 12, margin: '0 auto', maxWidth: 420,
    bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))',
    background: '#1A1A1E', color: '#FFFFFF', borderRadius: 16,
    boxShadow: '0 10px 28px rgba(0,0,0,0.22)', zIndex: 'var(--z-toast)' as React.CSSProperties['zIndex'],
  };

  if (shown.kind === 'result') {
    return (
      <Portal>
        <div role="status" style={{ ...box, padding: '14px 16px', fontSize: 14, fontWeight: 700, textAlign: 'center' }}>
          {shown.text}
        </div>
      </Portal>
    );
  }

  const a = shown;
  return (
    <Portal>
      <div role="status" data-notif-ask style={{ ...box, padding: '14px 14px 14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: 14, fontWeight: 700 }}>{a.head}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'rgba(255,255,255,0.82)', lineHeight: 1.45 }}>
            {a.question}
          </span>
          <button
            type="button"
            onClick={() => accept(a.kind)}
            style={{
              flex: 'none', height: 40, padding: '0 14px', border: 'none', borderRadius: 10,
              background: '#FFFFFF', color: '#1A1A1E', fontSize: 14, fontWeight: 800, cursor: 'pointer',
            }}
          >
            알림 받기
          </button>
        </div>
      </div>
    </Portal>
  );
};

export default NotifHost;
