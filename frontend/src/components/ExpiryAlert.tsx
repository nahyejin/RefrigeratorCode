import React from 'react';
import {
  splitExpiring, daysLabel, expiryTone, SOON_DAYS, STALE_AFTER_DAYS,
  type FridgeItem, type ExpiringItem,
} from '../utils/expiry';
import type { CategoryMap, StorageKind } from '../utils/shelfLife';

/**
 * 곧 상하는 재료를 **앱을 열자마자** 알려 준다.
 *
 * 왜 필요한가:
 *   유통기한은 이미 재료마다 들고 있었지만, 사용자가 재료를 하나씩 눌러 봐야
 *   보였다. 그래서 아무도 안 봤다. **찾아 들어가야 보이는 정보는 없는 것과 같다.**
 *
 * 왜 이게 중요한가:
 *   이 앱이 매일 열릴 이유가 된다. 재료 매칭은 필요할 때 꺼내 쓰는 기능이라
 *   일주일에 두세 번이지만, "양파 2일 남았어요" 는 앱이 먼저 말을 거는 쪽이다.
 *
 * "알림 받기" 버튼은 여기 없다 (2026-09-12 이관):
 *   예전엔 여기서 브라우저 `Notification` 권한을 직접 물었다. 그런데 그건
 *   그 순간 앱이 열려 있어야만 뜨는 로컬 알림이고, 버튼도 "지금 임박한 게
 *   있을 때"만 뜨는 이 카드 안에 있어서 언제든 켜고 끌 수 있는 자리가
 *   아니었다("이게 여기 있는 게 맞나" — 실사용 지적). 앱이 꺼져 있어도 오는
 *   진짜 푸시 알림으로 바꾸면서, 켜고 끄는 설정도 마이페이지로 옮겼다
 *   (`NotificationSettings.tsx`). 이 카드는 "지금 뭐가 임박했는지" 만 보여준다.
 */

const BOX_LABEL: Record<string, string> = {
  frozen: '냉동', fridge: '냉장', room: '실온',
};

interface Props {
  boxes: Partial<Record<StorageKind, FridgeItem[]>>;
  categoryMap: CategoryMap;
  /** 며칠 이내를 "곧" 으로 볼지 */
  within?: number;
  /** 재료 이름을 누르면 (그 재료로 만들 수 있는 요리 보기 등) */
  onPick?: (name: string) => void;
  /** 시트 안처럼 이미 틀이 있는 자리에 넣을 때 — 테두리·닫기(×)를 뺀 목록만 */
  bare?: boolean;
}

const ExpiryAlert: React.FC<Props> = ({ boxes, categoryMap, within = SOON_DAYS, onPick, bare = false }) => {
  const [dismissed, setDismissed] = React.useState(false);

  // 너무 오래 지난 것은 여기서도 뺀다 — 알림은 **오늘 할 일**을 말하는 자리다.
  // 152일 지난 재료를 매일 알리면 알림 자체를 꺼 버린다.
  const { soon, stale } = React.useMemo(
    () => splitExpiring(boxes, categoryMap, within),
    [boxes, categoryMap, within],
  );
  const items: ExpiringItem[] = soon;

  if ((dismissed && !bare) || items.length === 0) return null;

  const past = items.filter(i => i.days < 0);
  const worst = items[0];

  return (
    <div
      style={{
        ...(bare ? {} : {
          border: '1px solid var(--line-200)',
          borderLeft: `4px solid ${past.length ? '#D14343' : 'var(--ink-300)'}`,
          borderRadius: 12,
          background: 'var(--surface)',
          padding: '12px 14px',
        }),
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      {!bare && (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: '#1A1A1E' }}>
          {past.length > 0
            ? `유통기한이 지난 재료 ${past.length}개`
            : `${worst.name} ${daysLabel(worst.days, worst.estimated)}`}
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="닫기"
          style={{
            border: 'none', background: 'transparent', color: 'var(--ink-500)',
            fontSize: 18, lineHeight: 1, cursor: 'pointer', padding: 4,
          }}
        >
          ×
        </button>
      </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {items.slice(0, 8).map(item => (
          <button
            key={item.storage + item.name}
            type="button"
            onClick={() => onPick?.(item.name)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              fontSize: 12, padding: '5px 10px', borderRadius: 9999,
              border: 'none',
              // 내냉장고 D-day 뱃지와 같은 색(2026-10-15 통일)
              background: expiryTone(item.days, item.estimated).bg,
              color: expiryTone(item.days, item.estimated).fg,
              
              cursor: onPick ? 'pointer' : 'default',
            }}
          >
            <b>{item.name}</b>
            <span style={{ fontWeight: 400 }}>
              {daysLabel(item.days, item.estimated)}
            </span>
            <span style={{ fontSize: 10, opacity: 0.7 }}>{BOX_LABEL[item.storage]}</span>
          </button>
        ))}
        {items.length > 8 && (
          <span style={{ fontSize: 12, color: 'var(--ink-500)', alignSelf: 'center' }}>
            외 {items.length - 8}개
          </span>
        )}
      </div>

      {/* "약" 이 붙은 건 짐작값이다. 정직하게 말해 두지 않으면 멀쩡한 재료를
          버리게 만든다.
          예전엔 "N개" 라고만 해서 **뭔지 모른 채** 지워야 했다(실사용 지적,
          2026-09-16) — 이름을 직접 적는다. 여러 개면 다 늘어놓지 않고
          `soon` 목록처럼 몇 개만 보이고 "외 N개" 로 줄인다. 줄바꿈도 자동
          래핑에 맡기지 않고 `<br/>` 로 직접 끊는다(같은 지적, 애매한 줄바꿈
          금지). */}
      {stale.length > 0 && (
        <div style={{ fontSize: 11.5, color: 'var(--ink-500)', lineHeight: 1.6, wordBreak: 'keep-all' }}>
          {/* "14일 넘게 지난 재료" 부분만 빨갛게 — 문장 전체를 다 읽지 않아도
              무엇에 대한 안내인지 한눈에 들어오게(실사용 지적, 2026-09-16). */}
          <b style={{ color: '#C4342B' }}>{STALE_AFTER_DAYS}일 넘게 지난 재료</b>
          {' '}({stale.slice(0, 3).map(i => i.name).join(', ')}
          {stale.length > 3 && ` 외 ${stale.length - 3}개`})는 여기에 안 띄워요.
          <br />
          이미 버리셨다면 목록에서 지워 주세요.
        </div>
      )}

      {items.some(i => i.estimated) && (
        <div style={{ fontSize: 11, color: 'var(--ink-500)', lineHeight: 1.5 }}>
          <b>약</b>은 짐작한 날짜예요. 포장지 날짜를 넣으면 정확해져요.
        </div>
      )}
    </div>
  );
};

export default ExpiryAlert;
