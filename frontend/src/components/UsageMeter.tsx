import React from 'react';
import {
  type Usage,
  getAuthToken,
  getCachedUsage,
  hasPendingRequest,
  isLow,
  refreshUsage,
  remainingRatio,
  requestMoreUsage,
  resetLabel,
  subscribeUsage,
} from '../utils/usage';

/**
 * AI 사용량 표시.
 *
 * 자리마다 성격이 다르다 (USAGE_QUOTA_PLAN.md 5절).
 *  - `badge` : 아이콘 모서리. **부족할 때만** 나온다
 *  - `line`  : 시트·챗 패널 헤더. 기능을 열었을 때 한 줄
 *  - `gauge` : 마이페이지. 막대 + 리셋 시각 + 추가 요청
 *
 * 값은 전부 서버(`/api/usage`)에서 온다. 프론트에서 다시 계산하지 않는다 —
 * 두 곳에서 세면 반드시 어긋난다.
 */

const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
  'https://refrigeratorcode-production.up.railway.app';

/**
 * 이 계정이 관리자인지. 관리자에게만 어드민 입구를 보여주기 위한 것이다.
 *
 * ⚠️ 이건 **화면 편의일 뿐 보안이 아니다.** 실제 권한은 서버가 `/api/admin/*`
 * 마다 DB 의 is_admin 을 확인한다. 여기서 참이 나와도 서버가 거부하면 못 본다.
 */
export function useIsAdmin(loggedIn?: boolean): boolean {
  const [isAdmin, setIsAdmin] = React.useState(false);

  // loggedIn 을 받는 쪽(GNB 는 앱 내내 떠 있다)은 로그인·로그아웃할 때마다 다시 확인한다. 안 넘기면 처음 한 번만.
  React.useEffect(() => {
    let alive = true;
    const token = getAuthToken();
    if (!token) {
      setIsAdmin(false);
      return;
    }
    fetch(`${API_BASE_URL}/api/admin/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : null))
      .then(d => alive && setIsAdmin(!!d?.is_admin))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [loggedIn]);

  return isAdmin;
}

/** 사용량을 구독한다. 화면 어디서 갱신되든 함께 바뀐다. */
export function useUsage(): Usage | null {
  const [usage, setUsage] = React.useState<Usage | null>(getCachedUsage());

  React.useEffect(() => {
    const unsubscribe = subscribeUsage(setUsage);
    if (!getCachedUsage()) void refreshUsage();
    return unsubscribe;
  }, []);

  return usage;
}

const YELLOW = '#FFD600';
const RED = '#D14343';

/**
 * 유료(plus)인지 무료인지를 알리는 배지. **한 곳에서만 정의한다.**
 *
 * GNB(`TopNavBar.tsx`)와 마이페이지 크레딧 카드(이 파일의 `UsageGauge`)가
 * 둘 다 쓴다 — 각자 따로 정의해 두면 나중에 한쪽만 고쳐 색이 어긋난다.
 * PLUS 는 검정 바탕에 노랑(승급 토스트 `PlanUpgradeToast.tsx` 와 같은 값).
 * FREE 는 흐리게 — 기본 상태라 눈에 띌 필요는 없지만, "지금 무료 맞다" 는
 * 확인은 되어야 한다.
 */
export const PlanBadge: React.FC<{ isPaid: boolean }> = ({ isPaid }) => (
  <span
    aria-label={isPaid ? '유료 계정' : '무료 계정'}
    style={{
      flexShrink: 0,
      display: 'inline-flex',
      alignItems: 'center',
      padding: isPaid ? '2px 7px' : '1px 6px',
      borderRadius: 9999,
      fontSize: 10,
      fontWeight: 800,
      letterSpacing: '.03em',
      background: isPaid ? '#1A1A1E' : 'transparent',
      color: isPaid ? '#FFFFFF' : 'var(--ink-500)',
      border: isPaid ? 'none' : '1px solid var(--line-300)',
    }}
  >
    {isPaid ? 'PLUS' : 'FREE'}
  </span>
);

/** 남은 양에 따른 색. 빠듯할 때만 빨강으로 바뀐다. */
function toneOf(ratio: number): string {
  if (ratio <= 0.05) return RED;
  return YELLOW;
}

/**
 * 아이콘 모서리 배지.
 *
 * 평소에는 **아무것도 그리지 않는다.** 많이 남았을 때 숫자를 들이밀면
 * "아껴 써야 하나" 싶어 오히려 안 쓰게 된다. 20% 이하로 떨어질 때만 알린다.
 */
export const UsageBadge: React.FC = () => {
  const usage = useUsage();
  if (!isLow(usage) || !usage) return null;

  const left = Math.min(usage.balance, usage.daily_remaining);
  return (
    <span
      aria-label={`남은 사용량 ${left}`}
      style={{
        position: 'absolute',
        // 우상단은 "AI" 배지(.ai-fab-badge, top/right -4)가 이미 쓰고 있다.
        // 같은 자리에 두면 겹쳐서 보이지 않는다 — 실제로 그렇게 만들었다가 고쳤다.
        bottom: -5,
        left: -5,
        minWidth: 18,
        height: 18,
        padding: '0 5px',
        borderRadius: 9999,
        background: left === 0 ? RED : '#1A1A1E',
        color: '#FFFFFF',
        fontSize: 10,
        fontWeight: 700,
        lineHeight: '18px',
        textAlign: 'center',
        pointerEvents: 'none',
        border: '2px solid #FFFFFF',
        zIndex: 1,
      }}
    >
      {left}
    </span>
  );
};

/**
 * 시트·챗 패널 헤더 한 줄.
 *
 * 기능을 쓰려고 연 시점이 알려주기 가장 좋은 때다. 다 썼을 때는 막다른 길로
 * 끝내지 않고 언제 다시 채워지는지 말해 준다.
 */
export const UsageLine: React.FC<{
  style?: React.CSSProperties;
  compact?: boolean;
  /** 이 자리에서 한 번 누르면 몇 크레딧이 나가나. 알면 넣어 준다. */
  cost?: number;
  /**
   * 그 값이 **무엇 단위인지.**
   *
   * 자리마다 세는 단위가 다르다. 챗봇·식단은 물어본 횟수지만, 사진 인식은
   * **올린 횟수**다 — 다섯 장을 한 번에 올려도 호출은 한 번이라 크레딧도
   * 한 번치다. `1회 질문당` 이라고 적어 두면 장당 나가는 줄로 읽힌다.
   */
  costUnit?: 'ask' | 'upload';
  /**
   * 이번에 나가는 양만 보여 준다. 잔액·오늘 남은 양이 이미 같은 화면 위쪽(챗 패널 머리말)에 있을 때 —
   * 같은 숫자를 두 번 적지 않는다. 다 쓴 상태의 안내는 그대로 나온다.
   */
  costOnly?: boolean;
  /** 어두운 바탕(쿡 코치 카드) 위에 놓을 때 — 글자를 밝게. */
  onDark?: boolean;
  /**
   * 「앞으로 몇 번 더 물어볼 수 있나」 한 줄로 보여 준다(쿡 AI 탭, 2026-12-18 사용자: 「잔여 크레딧·오늘·1회 질문이 모호하다」).
   * 크레딧 숫자 세 개 대신 **횟수 하나**. 전체 잔액은 마이페이지 카드에서 본다. 잔액·오늘 몫이 거의 떨어졌을 때만 이번 주 잔액을 덧붙인다.
   * `cost` 가 있어야 횟수로 환산된다.
   */
  asks?: boolean;
}> = ({ style, compact = false, cost, costUnit = 'ask', costOnly = false, onDark = false, asks = false }) => {
  const usage = useUsage();
  if (!usage) return null;

  /**
   * **두 가지를 다 말한다.**
   *
   * 크레딧은 한 종류가 아니다 — 쌓아 둔 잔액(월요일에 채워짐)과 하루에 쓸 수
   * 있는 양(자정에 돌아옴)이 따로 있고, 둘 중 **하나만 바닥나도** 못 쓴다.
   * 잔액만 보여 주면 "37 남았다는데 왜 안 되지" 가 되고, 반대도 마찬가지다.
   * 그래서 AI 가 붙은 자리마다 둘을 같이 적는다.
   */
  const noBalance = usage.balance <= 0;
  const noToday = usage.daily_remaining <= 0;
  const out = noBalance || noToday;

  let text: React.ReactNode;
  if (usage.is_guest && out) {
    // 다 쓴 뒤에 **얼마를 주는지**로 말한다 — 그때가 가입 의사가 가장 높다.
    text = compact
      ? '가입하면 더'
      : <>체험분을 다 쓰셨어요 · 가입하면 <b>{usage.signup_credits} 크레딧</b></>;
  } else if (noBalance) {
    text = compact ? '크레딧 0' : <>크레딧 소진 · 월요일에 <b>{usage.weekly_credits}</b>까지 채워져요</>;
  } else if (noToday) {
    text = compact ? '금일 소진' : '금일 크레딧 소진 · 자정에 초기화돼요';
  } else if (asks && typeof cost === 'number' && cost > 0) {
    const byToday = Math.floor(usage.daily_remaining / cost);
    const byBalance = Math.floor(usage.balance / cost);
    // 둘 중 **먼저 바닥나는 쪽**이 실제로 남은 횟수다. 오늘 몫이 막으면 「오늘」, 잔액이 막으면 「이번 주 크레딧」이 이유다.
    const left = Math.max(0, Math.min(byToday, byBalance));
    const lowBalance = usage.balance <= cost * 5;
    const lowToday = usage.daily_cap > 0 && byToday <= 3;
    text = (
      <>
        {byBalance < byToday ? '' : '오늘 '}<b style={{ color: onDark ? '#FFFFFF' : 'var(--ink-900)' }}>{left}번</b> 더 물어볼 수 있어요
        {(lowBalance || lowToday) && (
          <>
            <span aria-hidden> · </span>이번 주 크레딧 <b style={{ color: onDark ? '#FFFFFF' : 'var(--ink-900)' }}>{usage.balance}</b> 남음
          </>
        )}
      </>
    );
  } else if (compact) {
    // 챗 패널 헤더는 아바타와 버튼 사이 150px 남짓이다. 두 숫자만 —
    // 이번에 얼마 나가는지는 입력창 바로 위(넓은 자리)에서 말한다.
    text = <>크레딧 <b>{usage.balance}</b> · 오늘 <b>{usage.daily_remaining}</b></>;
  } else {
    /**
     * 세 숫자가 **각각 무엇인지** 말한다 — 전체 남은 것 / 오늘 더 쓸 수 있는 것 / 이번에 나갈 것.
     *
     * 예전엔 `남은 크레딧 14 · 오늘 1/15 · 이번에 3 써요` 처럼 이름 없이 붙어 있어 어느 것이 무엇인지
     * 알 수 없다는 말을 들어 **세 줄**로 나눴다. 이번엔(2026-11-06) 세 줄이 입력창 아래를 너무 차지한다는
     * 지적 — 줄은 합치되 **숫자마다 이름은 그대로** 붙여서 한 줄로 만든다. 폭이 모자라면 줄이 바뀐다(`flexWrap`).
     */
    const num = (n: number | string) => <b style={{ color: onDark ? '#FFFFFF' : 'var(--ink-900)' }}>{n}</b>;
    const costPart = typeof cost === 'number' && cost > 0
      ? (costUnit === 'upload'
          ? <>사진 몇 장이든 1회 {num(cost)}</>
          : <>1회 질문 {num(cost)}</>)
      : null;
    if (costOnly && costPart) {
      text = <>{costPart} 크레딧</>;
    } else {
      const parts: React.ReactNode[] = [<>잔여 크레딧 {num(usage.balance)}</>];
      if (usage.daily_cap > 0) parts.push(<>오늘 {num(usage.daily_remaining)} 남음</>);
      if (costPart) parts.push(costPart);
      text = (
        <>
          {parts.map((p, i) => (
            <React.Fragment key={i}>{i > 0 && <span aria-hidden> · </span>}{p}</React.Fragment>
          ))}
        </>
      );
    }
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        flexWrap: compact ? 'nowrap' : 'wrap',
        overflow: compact ? 'hidden' : undefined,
        whiteSpace: compact ? 'nowrap' : undefined,
        textOverflow: compact ? 'ellipsis' : undefined,
        minWidth: 0,
        fontSize: 12,
        color: out ? (onDark ? '#FF8A80' : RED) : (onDark ? 'rgba(255,255,255,0.62)' : 'var(--ink-500)'),
        fontWeight: out ? 600 : 400,
        ...style,
      }}
    >
      {text}
    </div>
  );
};

/**
 * 마이페이지용 게이지.
 *
 * 여기가 "내 계정 상태"를 보는 자리다. 남은 양과 리셋 시각, 그리고 더 필요할 때
 * 무엇을 하면 되는지까지 한 덩어리로 보여준다.
 */
export const UsageGauge: React.FC = () => {
  const usage = useUsage();
  /**
   * 한도 추가 요청 상태.
   *  null   = 아직 확인 안 함
   *  false  = 요청 가능
   *  true   = 이미 접수됨 (같은 사람이 여러 번 남기지 않도록 서버도 막는다)
   */
  const [pending, setPending] = React.useState<boolean | null>(null);
  const [asking, setAsking] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [result, setResult] = React.useState<string | null>(null);
  /**
   * 카드 아래쪽 설명(기능별 크레딧 · 충전 주기 안내)을 펼쳤나.
   *
   * 마이페이지가 복잡하다는 지적(2026-10-08)에서 이 카드가 가장 길었다. 늘 봐야
   * 하는 것은 **남은 양 두 줄과 `더 필요해요`** 뿐이고, 기능당 몇 크레딧인지·
   * 언제 채워지는지는 **한 번 읽으면 되는 것**이다. 접어 두고 찾는 사람만 편다.
   * (마이캘린더 목표 카드의 `자세히 보기` 와 같은 모양)
   */
  const [detail, setDetail] = React.useState(false);

  React.useEffect(() => {
    void refreshUsage();
  }, []);

  React.useEffect(() => {
    if (usage && !usage.is_guest) void hasPendingRequest().then(setPending);
  }, [usage?.is_guest]);

  const submit = async () => {
    const res = await requestMoreUsage(reason.trim());
    setResult(res.text);
    if (res.ok) {
      setPending(true);
      setAsking(false);
      setReason('');
    }
  };

  if (!usage) return null;

  const ratio = remainingRatio(usage);
  // 잔액에는 "최대치" 가 없다(충전하면 늘어난다). 막대는 가입 지급분을 100 으로
  // 놓고 **남은 양**을 보여 준다 — 채워질수록 좋은 방향이라 직관과 맞다.
  const base = Math.max(1, usage.is_guest ? (usage.guest_trial || 6) : (usage.signup_credits || 30));
  const pct = Math.min(100, (usage.balance / base) * 100);
  const tone = toneOf(ratio);
  // 오늘 한도. 잔액과 **다른 것**이라 막대를 따로 그린다.
  const dailyCap = usage.daily_cap || 0;
  const dailyPct = dailyCap > 0
    ? Math.min(100, Math.max(0, (usage.daily_remaining / dailyCap) * 100))
    : 0;

  return (
    <div
      data-guide-target="usage-card"
      style={{
        border: '1px solid var(--line-200)',
        borderRadius: 14,
        // 박스 안쪽 여백은 앱 전체 한 값(위아래 12·좌우 14·모서리 14) — 화면마다 달랐다.
        padding: '12px 14px',
        background: 'var(--surface)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {/* 머리글은 **요금제 배지(FREE/PLUS)와 `더 필요해요`뿐**이다(2026-10-09, "남은 크레딧 N 은
          필요 없다, 요금제가 뭔지만 필요하다"는 지적 — 두 번째 요청). 남은 양은 아래 막대 줄에
          막대와 함께 적는다. PLUS 인지 FREE 인지를 **명시적으로** 적는다 — 배지가 없을 때
          "무료구나" 로 짐작하게 두면, 아직 안 불러온 상태와 헷갈린다. GNB 의 배지
          (`TopNavBar.tsx`)와 같은 값 — 어디서 봐도 같은 말. 비회원은 요금제가 없어 이 줄이 없다. */}
      {!usage.is_guest && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <PlanBadge isPaid={!!usage.is_paid} />
          </div>
          {/* 모자란 걸 아는 순간이 바로 이 숫자를 볼 때다. 카드 맨 아래 두면
              그 순간과 버튼 사이에 설명이 세 줄 끼어 있다. */}
          {!pending && !asking && (
            <button
              type="button"
              onClick={() => setAsking(true)}
              style={{
                // 마이캘린더 `목표수정` 버튼(24px)과 같은 키(2026-10-09 지적).
                flexShrink: 0, height: 24, padding: '0 9px', borderRadius: 9999,
                border: '1px solid var(--line-300)', background: '#FFFFFF',
                fontSize: 11.5, fontWeight: 600, color: 'var(--ink-700)', cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              더 필요해요
            </button>
          )}
        </div>
      )}

      {/* 막대가 둘이다. **다른 것을 세기 때문**이다 —
          위는 오늘 안에 쓸 수 있는 양(자정에 돌아온다),
          아래는 쌓아 둔 잔액(월요일에 채워진다).
          하나만 두면 "37 남았다는데 왜 안 되지" 가 된다. */}
      {dailyCap > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between',
                        fontSize: 11.5, color: 'var(--ink-500)' }}>
            <span>금일 잔여 크레딧</span>
            <span>
              <b style={{ color: usage.daily_remaining === 0 ? RED : '#1A1A1E' }}>
                {usage.daily_remaining}
              </b>
              {' / '}{dailyCap}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="오늘 남은 사용량"
            aria-valuenow={usage.daily_remaining}
            aria-valuemin={0}
            aria-valuemax={dailyCap}
            style={{ height: 8, borderRadius: 9999, background: 'var(--line-200)', overflow: 'hidden' }}
          >
            <div
              style={{
                width: `${dailyPct}%`,
                height: '100%',
                background: usage.daily_remaining === 0 ? RED : '#1A1A1E',
                borderRadius: 9999,
                transition: 'width .3s ease',
              }}
            />
          </div>
        </div>
      )}

      {/* 머리글에서 `남은 크레딧 N` 을 뺐으므로(위 참고), 이 막대 위 줄에 **금일 잔여 크레딧과
          같은 모양**으로 적는다 — 한때 같은 숫자를 머리글(20px)과 여기서 두 번 적는다는
          지적으로 이 줄을 뺐는데, 이제 머리글에 없으니 여기가 유일한 자리다. */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between',
                      fontSize: 11.5, color: 'var(--ink-500)' }}>
          <span>전체 잔여 크레딧</span>
          {/* 금일 잔여 줄과 같은 `남은 / 전체` 표기 — 분모를 안 적으면 많은 건지 적은 건지
              가늠이 안 된다(2026-10-09 지적). `base` 는 아래 막대가 쓰는 기준(가입 크레딧). */}
          <span>
            <b style={{ color: '#1A1A1E' }}>{usage.balance}</b>
            {' / '}{base}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="남은 크레딧"
          aria-valuenow={usage.balance}
          aria-valuemin={0}
          aria-valuemax={base}
          style={{ height: 8, borderRadius: 9999, background: 'var(--line-200)', overflow: 'hidden' }}
        >
          <div
            style={{
              width: `${Math.min(100, Math.max(0, pct))}%`,
              height: '100%',
              background: tone,
              borderRadius: 9999,
              transition: 'width .3s ease',
            }}
          />
        </div>
      </div>

      <button
        type="button"
        onClick={() => setDetail(v => !v)}
        aria-expanded={detail}
        style={{
          display: 'flex', alignItems: 'center', gap: 3, height: 22, padding: 0,
          background: 'transparent', border: 'none', cursor: 'pointer',
          fontSize: 11.5, fontWeight: 500, color: 'var(--ink-500)',
        }}
      >
        {detail ? '자세히 접기' : '자세히 보기'}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ink-500)"
             strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden
             style={{ transform: detail ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {/* 어디에 쓰이는지 **네 군데를 다 적는다.** 식단 짜기가 빠져 있어서,
          크레딧이 줄어 있는데 왜 줄었는지 알 수 없는 경우가 생겼다.
          값은 서버가 정하는 것이라 서버가 준 값을 그대로 쓴다. */}
      <div style={{ display: detail ? 'flex' : 'none', flexWrap: 'wrap', gap: 6 }}>
        {[
          ['재료 담기', (usage.credits as any)?.vision ?? 2],
          ['쿡 AI', (usage.credits as any)?.chat ?? 1],
          ['쿡 코치', (usage.credits as any)?.coach ?? 1],
          ['식단 짜기', (usage.credits as any)?.plan ?? 3],
        ].map(([label, cost]) => (
          <span key={label as string} style={{
            fontSize: 11.5, padding: '4px 9px', borderRadius: 9999,
            background: 'var(--surface-sub)', color: 'var(--ink-700)',
          }}>
            {label} <b style={{ color: '#1A1A1E' }}>{cost}</b> 크레딧
          </span>
        ))}
      </div>

      {/* 두 막대가 이미 무엇이 얼마인지 말하고 있다. 여기서는 **언제 채워지는지**
          만 짧게 — 막대가 못 하는 말이 그것뿐이다. */}
      {/* 비회원에게는 접지 않는다 — 여기 적힌 `가입 시 N 크레딧 지급` 이
          이 카드가 비회원에게 하는 **유일한 말**이다. */}
      <div style={{ display: (detail || usage.is_guest) ? 'block' : 'none', fontSize: 12, color: 'var(--ink-500)', lineHeight: 1.7 }}>
        {usage.is_guest ? (
          <>가입 시 <b>{usage.signup_credits} 크레딧</b> 지급.</>
        ) : (
          <>
            {/* PLUS 배지는 카드 위쪽에 이미 있다 — 여기 또 두면 같은 카드
                안에서 두 번 말하는 것이라 뺐다. */}
            매주 월요일 <b>{usage.weekly_credits} 크레딧</b>까지 채워져요(안 쓴 건 쌓이지 않아요)
            {dailyCap > 0 && ' · 금일 한도는 자정 초기화'}
            {/* 언제까지인지 안 적으면 어느 날 갑자기 줄어든 것처럼 느낀다. */}
            {usage.is_paid && usage.plan_until && (
              <>
                <br />
                <b>{usage.plan_until}</b> 까지 유료예요. 그 뒤에는 무료로 돌아가요.
              </>
            )}
            {/* **왜 이만큼뿐인지**를 말해 준다. 숫자만 적어 두면 "이게 왜 이거지"
                로 끝나고, 더 받는 길이 있다는 것도 안 보인다. */}
            {!usage.is_paid && (
              <>
                <br />
                지금은 시험 기간이라, 위 <b>더 필요해요</b> 로 요청하시면{' '}
                매주 <b>{usage.weekly_plus ?? 60} 크레딧</b>까지 채워 드려요.
              </>
            )}
          </>
        )}
      </div>

      {usage.is_guest ? null : pending ? (
        /* 이미 요청이 접수된 상태. 버튼을 계속 보여주면 또 누르게 되고,
           관리자 목록만 지저분해진다 (서버도 중복을 막는다). */
        <div style={{
          fontSize: 12.5, lineHeight: 1.7, color: 'var(--ink-700)',
          background: 'var(--surface-sub)', borderRadius: 10, padding: '10px 11px',
        }}>
          <b>요청이 접수됐어요.</b> 확인하고 유료 계정으로 바꿔 드릴게요.
        </div>
      ) : asking ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* **무슨 일이 벌어지는지 먼저 말한다.**
              빈 칸에 "어떻게 쓰시는지 (선택)" 만 있으면, 이걸 적으면 뭐가 되는
              건지 알 수 없어 대부분 그냥 닫는다. 지금은 시험 기간이라 요청하면
              바로 올려 주는 것이 사실이므로 그대로 적는다. */}
          <div style={{
            fontSize: 12.5, lineHeight: 1.7, color: 'var(--ink-700)',
            background: 'var(--surface-sub)', border: '1px solid var(--line-200)',
            borderRadius: 10, padding: '10px 11px',
          }}>
            지금은 <b>시험 기간</b>이라 요청하시면 <b>유료 계정</b>으로 바꿔 드려요.
            <br />
            매주 <b>{usage.weekly_plus ?? 60} 크레딧</b>까지 채워지고, 하루 한도도 함께 올라가요.
          </div>
          <input
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="어떻게 쓰실지 한 줄만 알려 주세요"
            style={{
              minHeight: 40, borderRadius: 8, border: '1px solid var(--line-200)',
              padding: '0 10px', fontSize: 13, width: '100%', boxSizing: 'border-box',
            }}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={submit} style={{
              flex: 1, minHeight: 42, borderRadius: 10, border: 'none',
              background: 'var(--action)', color: '#FFFFFF', fontSize: 13.5, fontWeight: 700, cursor: 'pointer',
            }}>
              유료 계정 전환 요청 보내기
            </button>
            <button type="button" onClick={() => { setAsking(false); setResult(null); }} style={{
              flexShrink: 0, minHeight: 42, padding: '13px 14px', borderRadius: 10,
              border: '1px solid var(--line-200)', background: '#FFFFFF',
              fontSize: 13, fontWeight: 600, color: 'var(--ink-500)', cursor: 'pointer',
            }}>
              취소
            </button>
          </div>
        </div>
      ) : null}

      {result && <div style={{ fontSize: 12, color: 'var(--ink-500)' }}>{result}</div>}
    </div>
  );
};

export default UsageGauge;
