import React from 'react';
import DatePickerField from '../components/DatePickerField';
import PullToRefresh from '../components/PullToRefresh';
import Portal from '../components/Portal';
import { useNavigate } from 'react-router-dom';
import { getAuthToken } from '../utils/usage';

/**
 * 어드민 — 사용자 목록 · 한도 조정 · 대시보드.
 *
 * 지금은 사용자 앱과 **같은 프론트** 안에 있다. 관리자 1명, 사용자 10명 아래
 * 규모에서 별도 어드민 앱은 과하다. 다만 나중에 떼기 쉬운 모양은 지킨다:
 *
 *  - 이 화면은 `lazy()` 로만 불러온다 → 일반 사용자 번들에 안 실린다
 *  - 서버 경로는 전부 `/api/admin/*` → 나중에 그 경로만 IP 제한 뒤로 넣거나
 *    프론트를 분리할 수 있다
 *  - 권한은 **서버가** 매번 확인한다. 여기서 화면을 숨기는 건 편의일 뿐 보안이 아니다
 *
 * 떼어낼 때의 신호는 사용자 수가 아니라 관리자 수와 위험도다 —
 * 관리자가 여러 명이 되고 되돌리기 어려운 작업(환불·계정 삭제)이 늘면 그때.
 */

const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
  'https://refrigeratorcode-production.up.railway.app';

interface AdminUser {
  id: number;
  email: string;
  nickname: string;
  provider: string;
  created_at: string | null;
  deleted_at: string | null;
  household_id: number | null;
  is_admin: boolean;
  exclude_from_stats: boolean;
  plan: string;
  balance: number;
  granted: number;
  used_total: number;
  daily_cap: number;
  /** 이 상한이 사람이 넣은 숫자인가(true), 잔액에서 계산된 값인가(false). */
  daily_cap_manual: boolean;
  note: string | null;
  ingredient_count: number;
  week_credits: number;
  week_tokens: number;
  today_credits: number;
}

interface UsageRow {
  kind: string;
  credits: number;
  detail: string | null;
  model: string | null;
  images: number | null;
  prompt_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  created_at: string | null;
}

function authHeaders(): Record<string, string> {
  // 키 이름은 `auth_token` 이다 (utils/usage.ts 의 getAuthToken 설명 참고).
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(init?.headers || {}) },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `요청 실패 (${res.status})`);
  return data;
}

const shortDate = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
const num = (n: number) => n.toLocaleString('ko-KR');

/**
 * 어드민의 모든 표가 쓰는 스크롤 상자(`.adm-scroll`).
 *  - 높이: min(60vh, 520px) — 휴대폰에서도 표 위아래로 페이지를 밀 자리가 남는다
 *  - 머리 행(thead)·합계 행(tfoot)·첫 열은 붙어 있다(sticky). 붙은 칸은 뒤가 비치지 않게 바탕을 칠한다
 *  - border-collapse: collapse 면 sticky 칸의 테두리가 사라져서 separate 로 바꾼다
 *  - `.adm-grid`(ActivityTable)는 2단 머리라 sticky 를 스스로 정한다 — 첫 열 규칙만 뺀다
 */
const ADMIN_TABLE_CSS = `
/* index.css 가 모든 select 에 z-index(드롭다운 층)를 준다. 줄 배치(flex) 안에서는 그게 먹어서, 스크롤하면 위에 붙은 탭 줄 위로
   떠 보였다(2026-10-29 사용자). 어드민에서는 끈다 — 이 스타일이 index.css 보다 뒤에 들어가 같은 세기에서 이긴다. */
div select { z-index: auto !important; }
.adm-scroll { overflow: auto; max-height: min(60vh, 520px); -webkit-overflow-scrolling: touch; }
/* 줄 수가 정해진 짧은 표(어디서 들어왔나)는 높이를 자르지 않는다 — 옆으로 밀기만(2026-10-29 사용자) */
.adm-scroll.adm-full { max-height: none; }
.adm-scroll > table { border-collapse: separate !important; border-spacing: 0; }
.adm-scroll thead th { position: sticky; top: 0; z-index: 2; background: var(--surface); }
.adm-scroll tfoot td, .adm-scroll tfoot th { position: sticky; bottom: 0; z-index: 2; background: var(--surface-sub); }
.adm-scroll:not(.adm-grid) tr > :first-child { position: sticky; left: 0; z-index: 1; background: var(--surface); }
.adm-scroll:not(.adm-grid) thead tr > :first-child, .adm-scroll:not(.adm-grid) tfoot tr > :first-child { z-index: 3; }
.adm-scroll:not(.adm-grid) tfoot tr > :first-child { background: var(--surface-sub); }
`;


/** llm_usage.kind → 화면 이름. 예전엔 vision 이 아니면 전부 '요리 AI' 라 식단 짜기가 챗봇과 구분이 안 됐다. (2026-11-06 이름: 쿡 픽·쿡 코치·식단 짜기.) */
const AI_KIND: Record<string, string> = { chat: '쿡 AI', coach: '쿡 코치', vision: 'AI 사진 등록', plan: '식단 짜기(AI)' };
const aiKindName = (kind: string) => AI_KIND[kind] || kind;

const S = {
  page: { minHeight: '100vh', background: 'var(--surface-sub)', padding: '16px 12px 48px' } as React.CSSProperties,
  card: {
    background: 'var(--surface)', border: '1px solid var(--line-200)',
    borderRadius: 14, padding: 16, marginBottom: 12,
  } as React.CSSProperties,
  h2: { fontSize: 16, fontWeight: 700, color: '#1A1A1E', margin: '0 0 10px' } as React.CSSProperties,
  th: {
    textAlign: 'left' as const, fontSize: 11, fontWeight: 600, color: 'var(--ink-500)',
    padding: '8px 10px', whiteSpace: 'nowrap' as const, borderBottom: '1px solid var(--line-200)',
  },
  td: {
    fontSize: 13, padding: '9px 10px', borderBottom: '1px solid var(--line-200)',
    whiteSpace: 'nowrap' as const,
  } as React.CSSProperties,
  input: {
    height: 34, borderRadius: 8, border: '1px solid var(--line-200)',
    padding: '0 10px', fontSize: 13, minWidth: 0,
  } as React.CSSProperties,
  btn: {
    height: 34, padding: '0 12px', borderRadius: 8, border: '1px solid var(--line-200)',
    background: '#FFFFFF', fontSize: 13, fontWeight: 600, cursor: 'pointer',
  } as React.CSSProperties,
  primary: {
    height: 34, padding: '0 14px', borderRadius: 8, border: 'none',
    background: '#FFD600', color: '#1A1A1E', fontSize: 13, fontWeight: 700, cursor: 'pointer',
  } as React.CSSProperties,
};


/**
 * 한도 정책 한 장.
 *
 * 관리자가 "이 사람 한도를 얼마로 올려 줄까" 를 정하려면 **기준이 눈앞에 있어야
 * 한다.** 문서를 찾아보게 만들면 결국 감으로 정하게 된다.
 *
 * 숫자는 서버가 지금 실제로 쓰는 값이다(환경변수로 바뀐 값도 그대로 따라온다).
 * 화면에 하드코딩하면 값을 바꿨을 때 화면만 옛 숫자를 말하게 된다.
 */
const PolicyCard: React.FC<{ policy: any }> = ({ policy }) => {
  const [open, setOpen] = React.useState(false);
  if (!policy) return null;

  const label: Record<string, string> = { guest: '비회원', free: '회원 (free)', plus: '회원 (plus)' };
  const chat = policy.credits?.chat ?? 1;
  const vision = policy.credits?.vision ?? 2;
  const plan = policy.credits?.plan ?? 3;
  const coach = policy.credits?.coach ?? 1;

  return (
    <div style={{ ...S.card, marginBottom: 10 }}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        style={{
          width: '100%', border: 'none', background: 'transparent', padding: 0,
          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          textAlign: 'left',
        }}
      >
        <span style={{ fontSize: 15, fontWeight: 700, color: '#1A1A1E' }}>한도 정책</span>
        <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>
          {open ? '접기 ▲' : '펼치기 ▼'}
        </span>
      </button>

      {open && (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ overflowX: 'auto' }}>
            <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 320 }}>
              <thead><tr>{['구분', '하루 상한 기본값'].map(h => (
                <th key={h} style={S.th}>{h}</th>))}</tr></thead>
              <tbody>
                {(policy.plans || []).map((p: any) => (
                  <tr key={p.key}>
                    <td style={S.td}>{label[p.key] || p.key}</td>
                    <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{p.daily}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>

          {/* 표의 숫자는 **하한**이다. 이 줄이 없으면 "일 상한 15" 만 보고
              크레딧을 많이 준 계정이 왜 15에 안 막히는지 설명이 안 된다. */}
          <div style={{ fontSize: 12.5, color: 'var(--ink-700)', lineHeight: 1.8 }}>
            <b>표의 숫자는 가장 낮은 값이에요</b> — 실제 하루 상한은 위 값, 사용자별로 넣은 숫자,{' '}
            <b>잔액 ÷ {policy.daily_burn_days ?? 7}일</b> 중 <b>가장 큰 값</b>이에요.
            크레딧을 300개 줬는데 하루 15개씩만 쓸 수 있으면 다 쓰는 데 20일이
            걸린다 — 준 걸 못 쓰게 하는 셈이라, 잔액이 많으면 상한도 같이 올라가요.
          </div>

          <div style={{ fontSize: 12.5, color: 'var(--ink-700)', lineHeight: 1.8 }}>
            <b>한 번 쓸 때 드는 크레딧</b> — 쿡 AI 질문 <b>{chat}</b>, 쿡 코치 질문 <b>{coach}</b>, AI 사진 등록 <b>{vision}</b>
            (사진 장수와 무관), 식단 짜기(조건을 적어 AI 가 짤 때) <b>{plan}</b>.
            <br />
            사진이 여러 장이어도 LLM 호출은 한 번이라, 장수만큼 매기면 여러 장을 한 번에
            올리는 것에 벌금을 매기는 꼴이 된다.
            <br />
            <br />
            <b>한도가 아니라 잔액이다</b>
            <br />
            가입할 때 <b>{policy.signup_credits}</b>개를 주고, 매주 월요일에
            <b> {policy.weekly_credits}</b>개씩 더 준다. 쓰면 줄고 저절로 원상복구되지
            않는다. 모자라면 충전하거나 관리자에게 요청한다.
            <br />
            <br />
            매주 가득 채워 주던 방식을 버린 이유 — <b>다 쓸 일이 없으면 부족함을 못
            느끼고, 그러면 결제할 이유가 영영 안 생긴다.</b> 잔액은 실제로 소진된다.
            <br />
            <br />
            매주 조금이라도 주는 이유 — <b>0이 되면 앱을 아예 안 열게 된다.</b>
            앱을 안 열면 결제도 안 한다.
            <br />
            <br />
            <b>일 상한을 함께 두는 이유</b> — 잔액이 있어도 하루에 몰아 쓰면
            "어제 다 써서 오늘 못 쓴다" 가 된다. 그 경험은 한도가 있다는 사실보다
            앱을 더 나쁘게 기억하게 만든다.
            <br />
            <br />
            <b>비회원</b> — 기기마다 체험 크레딧 <b>{policy.guest_trial ?? 6}</b>크레딧(매주 다시 채우지 않음).
            다 쓰면 가입해야 크레딧이 생긴다.
            <br />
            <b>다음 주간 지급</b> — {String(policy.resets_at || '').slice(0, 10)}
          </div>

          <div style={{ background: 'var(--surface-sub)', borderRadius: 10, padding: '12px 14px',
                        fontSize: 12.5, color: 'var(--ink-700)', lineHeight: 1.8 }}>
            <b>가입 {policy.signup_credits}개가 실제로 얼마인가</b>
            <br />
            · 챗봇만 쓰면 <b>{Math.floor((policy.signup_credits || 0) / chat)}회</b> 질문
            <br />
            · 사진만 쓰면 <b>{Math.floor((policy.signup_credits || 0) / vision)}회</b> 인식
            <br />
            · 첫 주 전형 — 영수증 2장 + 재료 사진 3회 + 챗봇 8회
            = {2 * vision + 3 * vision + 8 * chat} 크레딧
            (쓰고도 {(policy.signup_credits || 0) - (2 * vision + 3 * vision + 8 * chat)} 남음)
            <br />
            · 보통 사용자가 쓰는 양은 <b>주 11~16</b> 정도로 본다
            (요리 3~4회 × 챗봇 2~3번 + 장보기 1회)
          </div>

          <div style={{ fontSize: 12, color: 'var(--ink-500)', lineHeight: 1.7 }}>
            <b>더 줄 때</b>: 아래 사용자 목록 → <b>자세히</b> → 크레딧 지급에 숫자를
            적으면 그 사람 잔액에 더해집니다. <b>메모는 필수</b>예요 — 몇 달 뒤에
            왜 이 사람만 다른지 알 수 없게 됩니다.
            <br />
            <b>기준을 바꿀 때</b>: 감으로 바꾸지 말고 대시보드의 <b>크레딧 환산 점검</b>
            (종류별 크레딧당 실제 토큰)을 먼저 보세요. 값 자체는 환경변수
            <code> CREDITS_SIGNUP</code>, <code>CREDITS_WEEKLY</code>,
            <code> QUOTA_FREE_DAILY</code> 로 조정합니다.
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * 크레딧 지급 · 플랜 조정 패널. 메모를 안 적으면 저장되지 않는다 (서버도 막는다).
 *
 * 크레딧은 한도가 아니라 **잔액**이라 "설정" 이 아니라 "지급" 이다. 숫자를
 * 덮어쓰게 두면 실수로 남의 잔액을 깎을 수 있어서, 보태기만 되게 했다.
 */
const QuotaEditor: React.FC<{ user: AdminUser; onSaved: () => void }> = ({ user, onSaved }) => {
  const [plan, setPlan] = React.useState(user.plan);
  const [grant, setGrant] = React.useState('');
  // 비워 두면 "잔액에 맞춰 자동". 계산된 값을 칸에 미리 채워 두면, 저장을
  // 누르는 순간 그 숫자가 **고정**돼 잔액이 늘어도 상한이 안 따라온다.
  const [daily, setDaily] = React.useState(user.daily_cap_manual ? String(user.daily_cap) : '');
  const [note, setNote] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const save = async () => {
    setError(null);
    if (!note.trim()) {
      setError('왜 바꾸는지 메모를 남겨 주세요. 몇 달 뒤에 이유를 알 수 없게 됩니다.');
      return;
    }
    setSaving(true);
    try {
      await api(`/api/admin/users/${user.id}/quota`, {
        method: 'PUT',
        body: JSON.stringify({
          plan,
          grant_credits: grant === '' ? null : Number(grant),
          daily_cap: daily === '' ? null : Number(daily),
          note: note.trim(),
        }),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 12, color: 'var(--ink-500)', lineHeight: 1.7 }}>
        지금 잔액 <b style={{ color: '#1A1A1E' }}>{user.balance}</b>
        <span style={{ color: 'var(--ink-500)' }}> (받은 {user.granted} · 쓴 {user.used_total})</span>
        <br />
        <b>크레딧 지급</b>은 잔액에 <b>더합니다</b>. 덮어쓰지 않아요 —
        실수로 남의 잔액을 깎는 일이 없도록.
        <br />
        일 상한은 <b>비워 두면 잔액에 맞춰 자동</b>이에요 — 플랜 기본값
        (free 15 · plus 50)과 <b>잔액 ÷ 7일</b> 중 큰 쪽. 여기 넣는 숫자는
        <b> 더 올리는 데만</b> 쓰여요(내려서 묶지는 못합니다 — 이미 준 크레딧을
        못 쓰게 하는 일이 없도록).
        {' '}지금 적용되는 값 <b style={{ color: '#1A1A1E' }}>{user.daily_cap}</b>
        {user.daily_cap_manual ? ' (직접 지정)' : ' (자동)'}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={plan} onChange={e => setPlan(e.target.value)} style={S.input}>
          <option value="free">free</option>
          <option value="plus">plus</option>
        </select>
        <label style={{ fontSize: 12, color: 'var(--ink-500)' }}>
          크레딧 지급{' '}
          <input
            value={grant}
            onChange={e => setGrant(e.target.value)}
            placeholder="+100"
            style={{ ...S.input, width: 84 }}
          />
        </label>
        <label style={{ fontSize: 12, color: 'var(--ink-500)' }}>
          일{' '}
          <input
            value={daily}
            onChange={e => setDaily(e.target.value)}
            placeholder={`자동 ${user.daily_cap}`}
            style={{ ...S.input, width: 88 }}
          />
        </label>
      </div>
      {/* width:100% 만 주면 표 칸(td) 안에서 내용 너비를 밀어내 표 전체가
          가로로 늘어난다. 최대 폭을 묶고 box-sizing 을 맞춰야 좁은 화면에서
          제자리에 머문다. */}
      <input
        value={note}
        onChange={e => setNote(e.target.value)}
        placeholder="왜 바꾸는지 (필수)"
        style={{ ...S.input, width: '100%', maxWidth: 420, boxSizing: 'border-box' }}
      />
      {user.note && (
        <div style={{ fontSize: 12, color: 'var(--ink-500)' }}>지난 메모: {user.note}</div>
      )}
      {error && <div style={{ fontSize: 12, color: '#D14343' }}>{error}</div>}
      <button type="button" onClick={save} disabled={saving} style={S.primary}>
        {saving ? '저장 중...' : '한도 저장'}
      </button>
    </div>
  );
};

/**
 * 관리자 권한 주기/뺏기.
 *
 * 왜 필요한가: 관리자 표시가 계정 하나에만 있으면 **그 계정이 탈퇴할 때 어드민에
 * 들어갈 사람이 없어진다.** 떠나기 전에 후임을 지정할 수 있어야 한다.
 * 마지막 한 명은 서버가 해제를 막는다 — 실수로 잠기는 상황을 만들지 않는다.
 */
/**
 * 이 계정을 대시보드 집계에서 뺄지.
 *
 * 만든 사람 본인 계정이 여러 개라 통계를 통째로 덮는다. 그렇다고 **데이터를
 * 지우면 되돌릴 수 없다** — 나중에 "그때 그 세션이 뭐였지" 를 못 묻는다.
 * 표시만 해 두고 볼 때 뺀다.
 */
const StatsExcludeToggle: React.FC<{ user: AdminUser; onChanged: () => void }> = ({ user, onChanged }) => {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const toggle = async () => {
    setBusy(true); setError(null);
    try {
      await api('/api/admin/users/' + user.id + '/stats-exclude', {
        method: 'PUT', body: JSON.stringify({ exclude: !user.exclude_from_stats }),
      });
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : '바꾸지 못했어요.');
    } finally { setBusy(false); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13 }}>
          대시보드 집계에 <b>{user.exclude_from_stats ? '안 들어갑니다' : '들어갑니다'}</b>
        </span>
        <button type="button" style={user.exclude_from_stats ? S.primary : S.btn}
                disabled={busy} onClick={toggle}>
          {busy ? '바꾸는 중...' : user.exclude_from_stats ? '다시 넣기' : '집계에서 빼기'}
        </button>
      </div>
      {error && <div style={{ fontSize: 12, color: '#D14343' }}>{error}</div>}
      <div style={{ fontSize: 12, color: 'var(--ink-500)', lineHeight: 1.6 }}>
        <b>데이터는 그대로 둡니다.</b> 대시보드에서 볼 때만 빠져요 — 만든 사람 본인
        계정처럼 통계를 덮는 것에 씁니다. 이 계정으로 <b>로그인 전에</b> 남은
        기록(기기 단위)도 함께 빠집니다.
      </div>
    </div>
  );
};

const AdminToggle: React.FC<{ user: AdminUser; onChanged: () => void }> = ({ user, onChanged }) => {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const toggle = async () => {
    setBusy(true); setError(null);
    try {
      await api('/api/admin/users/' + user.id + '/admin', {
        method: 'PUT', body: JSON.stringify({ is_admin: !user.is_admin }),
      });
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : '바꾸지 못했어요.');
    } finally { setBusy(false); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13 }}>
          지금 <b>{user.is_admin ? '관리자입니다' : '일반 사용자입니다'}</b>
        </span>
        <button type="button" style={user.is_admin ? S.btn : S.primary} disabled={busy} onClick={toggle}>
          {busy ? '바꾸는 중...' : user.is_admin ? '관리자 해제' : '관리자로 지정'}
        </button>
      </div>
      {error && <div style={{ fontSize: 12, color: '#D14343' }}>{error}</div>}
      <div style={{ fontSize: 12, color: 'var(--ink-500)', lineHeight: 1.6 }}>
        탈퇴하기 전에 다른 사람을 먼저 지정해 두세요. 마지막 관리자는 해제되지 않습니다.
      </div>
    </div>
  );
};

/** 한 사용자의 최근 호출 이력. 크레딧과 **실제 토큰**을 나란히 본다. */
const UsageHistory: React.FC<{ userId: number }> = ({ userId }) => {
  const [rows, setRows] = React.useState<UsageRow[] | null>(null);

  React.useEffect(() => {
    let alive = true;
    api(`/api/admin/users/${userId}/usage`)
      .then(d => alive && setRows(d.history || []))
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, [userId]);

  if (!rows) return <div style={{ fontSize: 13, color: 'var(--ink-500)' }}>불러오는 중...</div>;
  if (rows.length === 0) return <div style={{ fontSize: 13, color: 'var(--ink-500)' }}>아직 사용 기록이 없어요.</div>;

  return (
    <div style={{ overflowX: 'auto' }}>
      <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 520 }}>
        <thead>
          <tr>
            {['시각', '종류', '크레딧', '사진', '토큰', '모델'].map(h => (
              <th key={h} style={S.th}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td style={S.td}>{(r.created_at || '').replace('T', ' ').slice(0, 16)}</td>
              <td style={S.td}>{aiKindName(r.kind)}</td>
              <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{r.credits}</td>
              <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{r.images ?? '-'}</td>
              <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>
                {r.total_tokens != null ? num(r.total_tokens) : '-'}
              </td>
              <td style={{ ...S.td, color: 'var(--ink-500)', fontSize: 12 }}>{r.model || '-'}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
};


/**
 * 한도 추가 요청 목록.
 *
 * 결제를 붙이지 않기로 했으므로 여기가 "유료 전환" 자리를 대신한다. 요청이
 * 꾸준히 들어오기 시작하면 그때 결제를 붙일 근거가 생긴다 —
 * 그 전까지는 이 목록 자체가 수요 측정이다.
 */
const Requests: React.FC = () => {
  const [rows, setRows] = React.useState<any[] | null>(null);
  const [showAll, setShowAll] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    api(`/api/admin/requests?status=${showAll ? 'all' : 'open'}`)
      .then(d => setRows(d.requests || []))
      .catch(e => setError(e.message));
  }, [showAll]);

  React.useEffect(load, [load]);

  const handle = async (id: number, status: string) => {
    await api(`/api/admin/requests/${id}`, { method: 'PUT', body: JSON.stringify({ status }) });
    load();
  };

  /**
   * **유료로 올리고 요청도 닫는다.**
   *
   * 예전엔 여기서 요청만 닫고, 실제로 올리는 건 사용자 탭에 가서 따로 해야
   * 했다. "올려 줬다" 와 "요청을 닫았다" 를 섞지 않으려던 것인데, 실제로는
   * 두 화면을 오가다 한쪽을 빠뜨리기 십상이다 — 요청은 닫혔는데 그대로 무료인
   * 사람이 남는다. 가장 흔한 처리(유료로 올림)만 한 번에 하고, 그 밖의
   * 조정은 여전히 사용자 탭에서 한다.
   */
  const upgrade = async (r: any, months: number) => {
    const label = months ? `${months}개월` : '기한 없이';
    if (!window.confirm(`${r.nickname || r.email} 님을 ${label} 유료로 올릴까요?
매주 60 크레딧이 충전됩니다.`)) return;
    try {
      await api(`/api/admin/users/${r.user_id}/quota`, {
        method: 'PUT',
        body: JSON.stringify({
          plan: 'plus',
          months: months || undefined,
          note: `요청 #${r.id} 승인 — 유료 ${label}`,
        }),
      });
      await handle(r.id, 'done');
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (error) return <div style={S.card}>{error}</div>;
  if (!rows) return <div style={S.card}>불러오는 중...</div>;

  return (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--ink-500)' }}>
          <input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} />
          처리한 것도 보기
        </label>
      </div>

      {rows.length === 0 ? (
        <div style={S.card}>
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>대기 중인 요청이 없어요</div>
          <div style={{ fontSize: 13, color: 'var(--ink-500)', lineHeight: 1.6 }}>
            요청이 주 5건을 넘기 시작하면 결제를 붙일 때가 된 것입니다
            (USAGE_QUOTA_PLAN.md 6절).
          </div>
        </div>
      ) : (
        <div style={{ ...S.card, padding: 0, overflowX: 'auto' }}>
          {/* 칸마다 폭을 정해 준다.
              전에는 `minWidth: 640` 에 사유 칸만 `maxWidth: 260` 이었는데,
              표에서 `maxWidth` 는 거의 무시된다 — 다른 칸을 채우고 남는
              만큼만 가져간다. 기간 버튼(1·3·6·12개월·무기한)이 들어가면서
              동작 칸이 넓어지자 사유 칸이 눌려 **글자가 세로로 쌓였다.**
              `table-layout: fixed` 로 정한 폭을 지키게 하고, 표가 좁아지면
              칸을 줄이는 대신 **가로로 스크롤**한다(바깥에 이미 걸려 있다). */}
          <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%',
                          minWidth: 980, tableLayout: 'fixed' }}>
            <colgroup>
              <col style={{ width: 84 }} />{/* 요청일 */}
              <col style={{ width: 180 }} />{/* 이메일 */}
              <col style={{ width: 96 }} />{/* 닉네임 */}
              <col style={{ width: 56 }} />{/* 플랜 */}
              <col style={{ width: 240 }} />{/* 사유 */}
              <col style={{ width: 64 }} />{/* 상태 */}
              <col style={{ width: 260 }} />{/* 동작 */}
            </colgroup>
            <thead>
              <tr>{['요청일', '이메일', '닉네임', '플랜', '사유', '상태', ''].map(h => (
                <th key={h} style={S.th}>{h}</th>
              ))}</tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} style={{ opacity: r.status === 'open' ? 1 : 0.55 }}>
                  <td style={S.td}>{shortDate(r.created_at)}</td>
                  <td style={{ ...S.td, overflow: 'hidden', textOverflow: 'ellipsis' }}
                      title={r.email}>{r.email}</td>
                  <td style={{ ...S.td, overflow: 'hidden', textOverflow: 'ellipsis' }}
                      title={r.nickname}>{r.nickname}</td>
                  <td style={S.td}>{r.plan}</td>
                  {/* 두 줄까지만. 길게 적어 온 사람 하나 때문에 줄 높이가
                      다 늘어나면 목록을 훑을 수가 없다. 전문은 마우스를 올리면 뜬다. */}
                  <td style={{ ...S.td, whiteSpace: 'normal', wordBreak: 'break-word' }}
                      title={r.message || ''}>
                    <span style={{
                      display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                      overflow: 'hidden', lineHeight: 1.5,
                    }}>
                      {r.message || '-'}
                    </span>
                  </td>
                  <td style={S.td}>{r.status}</td>
                  <td style={S.td}>
                    {r.status === 'open' ? (
                      <span style={{ display: 'flex', gap: 4, flexWrap: 'nowrap' }}>
                        {/* 유료는 **기간이 있는 것**이다. 몇 달인지 안 정하면
                            영원히 유료인 계정이 쌓이고, 결제를 붙일 때 그
                            사람들을 어떻게 할지가 문제가 된다.
                            `무기한` 은 시험 기간용으로만 남긴다. */}
                        {r.plan !== 'plus' && ([1, 3, 6, 12] as const).map(m => (
                          <button key={m} type="button"
                                  style={{ ...S.primary, height: 28, padding: '0 8px' }}
                                  onClick={() => upgrade(r, m)}>{m}개월</button>
                        ))}
                        {r.plan !== 'plus' && (
                          <button type="button" style={{ ...S.btn, height: 28, padding: '0 8px' }}
                                  onClick={() => upgrade(r, 0)}>무기한</button>
                        )}
                        <button type="button" style={{ ...S.btn, height: 28, padding: '0 10px' }}
                                onClick={() => handle(r.id, 'done')}>처리함</button>
                        <button type="button" style={{ ...S.btn, height: 28, padding: '0 10px' }}
                                onClick={() => handle(r.id, 'rejected')}>거절</button>
                      </span>
                    ) : (
                      <button type="button" style={{ ...S.btn, height: 28, padding: '0 10px' }}
                              onClick={() => handle(r.id, 'open')}>되돌리기</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}
      <div style={{ fontSize: 12, color: 'var(--ink-500)', padding: '0 4px', lineHeight: 1.7 }}>
        <b>개월 수</b>를 누르면 그 기간만큼 유료로 올리고 요청도 함께 닫습니다 — 매주 60 크레딧.
        기간이 지나면 <b>자동으로 무료로 돌아갑니다</b>(따로 배치가 돌지 않고, 읽을 때 판단합니다).
        <br />
        크레딧을 따로 얹어 주거나 일 상한을 손보려면 <b>사용자 탭 → 자세히 → 한도 조정</b>에서 합니다.
      </div>
    </>
  );
};




/**
 * 대표어 고르기 — 치면 걸러서 목록으로 보여준다.
 *
 * 처음엔 `<datalist>` 를 썼는데 브라우저마다 동작이 달라 목록이 아예 안 뜨거나
 * 앞글자만 맞아야 걸리는 경우가 있었다. 1,300개 중에서 고르는 일이라 "치면 바로
 * 후보가 보이는" 게 핵심이라 직접 만들었다.
 */
const KeywordPicker: React.FC<{
  value: string;
  keywords: string[];
  onPick: (keyword: string) => void;
}> = ({ value, keywords, onPick }) => {
  const [text, setText] = React.useState(value || '');
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => { setText(value || ''); }, [value]);

  const matches = React.useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q) return [];
    const hit = keywords.filter(k => k.toLowerCase().includes(q));
    // 정확히 같은 것 → 앞에서 시작하는 것 → 나머지. 짧은 것 먼저.
    return hit
      .sort((a, b) => {
        const rank = (k: string) =>
          k.toLowerCase() === q ? 0 : k.toLowerCase().startsWith(q) ? 1 : 2;
        return rank(a) !== rank(b) ? rank(a) - rank(b) : a.length - b.length;
      })
      .slice(0, 30);
  }, [text, keywords]);

  return (
    <div style={{ position: 'relative', minWidth: 180, flex: '1 1 180px', maxWidth: 280 }}>
      <input
        value={text}
        onChange={e => { setText(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="대표어 검색 (예: 상추)"
        style={{ ...S.input, height: 30, width: '100%', boxSizing: 'border-box' }}
      />
      {open && matches.length > 0 && (
        <div style={{
          position: 'absolute', top: 34, left: 0, right: 0, zIndex: 5,
          maxHeight: 200, overflowY: 'auto', background: 'var(--surface)',
          border: '1px solid var(--line-200)', borderRadius: 8,
          boxShadow: '0 8px 24px rgba(0,0,0,.12)',
        }}>
          {matches.map(k => (
            <button
              key={k}
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => { setText(k); setOpen(false); onPick(k); }}
              style={{
                display: 'block', width: '100%', textAlign: 'left', border: 'none',
                background: 'transparent', padding: '8px 10px', fontSize: 13, cursor: 'pointer',
                color: 'var(--ink-900)',
              }}
            >
              {k}
            </button>
          ))}
        </div>
      )}
      {open && text.trim() && matches.length === 0 && (
        <div style={{
          position: 'absolute', top: 34, left: 0, right: 0, zIndex: 5,
          background: 'var(--surface)', border: '1px solid var(--line-200)',
          borderRadius: 8, padding: '8px 10px', fontSize: 12, color: 'var(--ink-500)',
        }}>
          사전에 없는 이름이에요. 새 재료로 추가하시겠어요?
        </div>
      )}
    </div>
  );
};

/** 대표어가 어느 분류에 있는지 (선택지 목록에서 찾는다) */
function pathOfKeyword(keyword: string, opts: any) {
  if (!keyword || !opts?.keywordPaths) return null;
  return opts.keywordPaths[keyword] || null;
}

/** 분류 한 줄로 (빈 칸은 건너뛴다) */
function pathText(sug: any) {
  const parts = [sug['중분류'], sug['소분류'], sug['세분류'], sug['세세분류']]
    .map((x: string) => (x || '').trim())
    .filter(Boolean);
  return parts.length ? parts.join(' › ') : '';
}

/**
 * 제안 한 건.
 *
 * **어디로 들어가는지가 보여야 승인할 수 있다.** 처음에는 동의어일 때 분류를
 * `-` 로 비워 뒀는데, 그러면 관리자는 "청상추를 상추의 동의어로" 만 보고
 * 그게 사전 어디에 붙는지 모른 채 승인하게 된다.
 * 그래서 동의어면 **대상 대표어가 있는 분류**를 그대로 보여주고,
 * 새 재료면 **분류를 직접 고르게** 한다.
 */
const SuggestionRow: React.FC<{
  sug: any;
  opts: any;
  onPatch: (patch: any) => void;
  onTarget: (keyword: string) => void;
  onAsk: (decision: string) => Promise<void>;
}> = ({ sug, opts, onPatch, onTarget, onAsk }) => {
  const skip = sug.decision === 'skip';
  const [asking, setAsking] = React.useState(false);

  /**
   * 판단을 바꾸면 **분류도 다시 물어본다.**
   *
   * 관리자가 "이건 새 재료야" 라고만 정하고 분류는 329개 목록에서 직접 찾게 하면
   * 사실상 못 쓴다. 판단은 사람이, 나머지는 AI 가 채우는 게 맞다.
   * (채워진 뒤에도 아래 드롭다운으로 고칠 수 있다)
   */
  const changeDecision = async (next: string) => {
    onPatch({ decision: next });
    if (next === 'skip') return;
    setAsking(true);
    try {
      await onAsk(next);
    } finally {
      setAsking(false);
    }
  };
  const paths: any[] = opts?.paths || [];
  const pathKey = (p: any) =>
    [p['중분류'], p['소분류'], p['세분류'], p['세세분류']].join('|');

  return (
    <div style={{
      border: '1px solid var(--line-200)', borderRadius: 12, padding: '12px 14px',
      background: skip ? 'var(--surface-sub)' : 'var(--surface)', opacity: skip ? 0.65 : 1,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 15 }}>{sug.raw}</b>
        <select
          value={sug.decision}
          onChange={e => { void changeDecision(e.target.value); }}
          disabled={asking}
          style={{ ...S.input, height: 30 }}
        >
          <option value="synonym">기존 재료의 다른 이름</option>
          <option value="keyword">새 재료로 추가</option>
          <option value="skip">넣지 않음</option>
        </select>
        {asking && <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>AI가 분류를 정하는 중...</span>}
      </div>

      {sug.decision === 'synonym' && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: 'var(--ink-500)' }}>어느 재료의 다른 이름인가요?</span>
            <KeywordPicker
              value={sug.keyword || ''}
              keywords={opts?.keywords || []}
              onPick={onTarget}
            />
          </div>
          <div style={{ fontSize: 12.5, color: pathText(sug) ? 'var(--ink-700)' : '#D14343' }}>
            {pathText(sug)
              ? <>들어갈 자리 — <b>{pathText(sug)}</b> 의 <b>{sug.keyword}</b> 아래</>
              : '대표어를 정하면 어느 분류로 들어가는지 여기 나와요'}
          </div>
        </div>
      )}

      {sug.decision === 'keyword' && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: 'var(--ink-500)' }}>어느 분류에 넣을까요?</span>
            <select
              value={pathKey(sug)}
              onChange={e => {
                const found = paths.find(p => pathKey(p) === e.target.value);
                if (found) onPatch(found);
              }}
              style={{ ...S.input, height: 30, maxWidth: '100%' }}
            >
              <option value={pathKey(sug)}>
                {pathText(sug) || '(고르세요)'}
              </option>
              {paths.filter(p => pathKey(p) !== pathKey(sug)).map(p => (
                <option key={pathKey(p)} value={pathKey(p)}>
                  {[p['중분류'], p['소분류'], p['세분류'], p['세세분류']].filter(Boolean).join(' › ')}
                </option>
              ))}
            </select>
          </div>
          <div style={{ fontSize: 12.5, color: pathText(sug) ? 'var(--ink-700)' : '#D14343' }}>
            {pathText(sug)
              ? <>들어갈 자리 — <b>{pathText(sug)}</b> 에 새 재료 <b>{sug.keyword || sug.raw}</b></>
              : '분류를 골라야 반영할 수 있어요'}
          </div>
        </div>
      )}

      {sug.reason && (
        <div style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.5 }}>
          {sug.reason}
        </div>
      )}
    </div>
  );
};

/**
 * 재료 사전 보강.
 *
 * 사진에서 읽혔지만 사전에 없던 이름들을 관리자가 골라 LLM 에게 물어보고,
 * **승인한 것만** 사전에 들어간다. 바로 넣지 않는 이유는 사진 인식과 같다 —
 * LLM 은 틀리고, 사전은 모든 사용자의 레시피 매칭 기준이라 영향이 넓다.
 */
const Dictionary: React.FC = () => {
  const [misses, setMisses] = React.useState<any[] | null>(null);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [suggestions, setSuggestions] = React.useState<any[] | null>(null);
  /** 판단을 고칠 때 쓸 선택지 — 쓸 수 있는 분류 조합과 기존 대표어 목록 */
  const [opts, setOpts] = React.useState<{ paths: any[]; keywords: string[] } | null>(null);
  const [additions, setAdditions] = React.useState<any[] | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  /** 몇 회 이상만 볼지. 한 번만 나온 이름이 전체의 3분의 2라 기본은 2회다. */
  const [minHits, setMinHits] = React.useState(2);
  const [scope, setScope] = React.useState<any>(null);

  const load = React.useCallback(() => {
    api(`/api/admin/dictionary/misses?min_hits=${minHits}`)
      .then(d => {
        setMisses(d.misses || []);
        setScope({ total: d.total, matching: d.matching, shown: d.shown });
        setPicked(new Set());
        setSuggestions(null);
      })
      .catch(e => setError(e.message));
  }, [minHits]);
  React.useEffect(load, [load]);

  React.useEffect(() => {
    api('/api/admin/dictionary/options').then(setOpts).catch(() => {});
    api('/api/admin/dictionary/additions').then(d => setAdditions(d.additions || [])).catch(() => {});
  }, []);

  const toggle = (name: string) => {
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const ask = async () => {
    clearMessages();
    setBusy('제안 받는 중...');
    try {
      const d = await api('/api/admin/dictionary/suggest', {
        method: 'POST', body: JSON.stringify({ names: [...picked] }),
      });
      setSuggestions(d.suggestions || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : '제안을 받지 못했어요.');
    } finally { setBusy(null); }
  };

  const applyApproved = async () => {
    clearMessages();
    const items = (suggestions || []).filter(x => x.decision !== 'skip');
    const skipped = (suggestions || []).filter(x => x.decision === 'skip').map(x => x.raw);
    if (items.length === 0 && skipped.length === 0) { setNote('반영할 항목이 없어요.'); return; }
    setBusy('반영 중...');
    try {
      let savedCount = 0;
      if (items.length > 0) {
        const d = await api('/api/admin/dictionary/apply', {
          method: 'POST', body: JSON.stringify({ items }),
        });
        savedCount = d.saved || 0;
      }
      // "넣지 않음"으로 고른 것도 여기서 같이 목록에서 치운다 — 안 그러면
      // 사전에 넣지도 않고 지우지도 않은 채 남아서 다음에 또 판단하게 된다.
      if (skipped.length > 0) {
        await drop(skipped);
      }
      setNote(
        [
          savedCount > 0 ? savedCount + '개를 사전에 넣었어요. 바로 인식에 쓰입니다.' : null,
          skipped.length > 0 ? skipped.length + '개는 목록에서 치웠어요(다시 안 뜸).' : null,
        ].filter(Boolean).join(' ')
      );
      load();
      api('/api/admin/dictionary/additions').then(x => setAdditions(x.additions || [])).catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : '반영하지 못했어요.');
    } finally { setBusy(null); }
  };

  const drop = async (names: string[]) => {
    if (names.length === 0) return;
    clearMessages();
    setBusy('지우는 중...');
    try {
      const d = await api('/api/admin/dictionary/misses', {
        method: 'DELETE', body: JSON.stringify({ names }),
      });
      setNote(d.deleted + '개를 목록에서 지웠어요.');
      setPicked(new Set());
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '지우지 못했어요.');
    } finally { setBusy(null); }
  };

  const dropPicked = () => drop([...picked]);

  /** 제안 하나를 고친다. LLM 이 틀렸을 때 관리자가 바로잡을 수 있어야 한다. */
  const patchSuggestion = (raw: string, patch: any) => {
    setSuggestions(prev => (prev || []).map(x => (x.raw === raw ? { ...x, ...patch } : x)));
  };

  /**
   * 지난 안내를 지운다.
   *
   * 이걸 안 하면 **앞선 동작의 오류가 화면에 남아** 방금 한 일이 실패한 것처럼
   * 보인다. 실제로 "되돌리기" 는 성공했는데 이전 "제안 받기" 의 오류가 그대로
   * 떠 있어서 되돌리기가 실패한 줄 알았던 일이 있었다.
   */
  const clearMessages = () => { setError(null); setNote(null); };

  /** 사전에 보탠 것을 되돌린다 (아직 파일에 안 들어간 것만). */
  const cancelAddition = async (raw: string) => {
    clearMessages();
    try {
      await api('/api/admin/dictionary/additions', {
        method: 'DELETE', body: JSON.stringify({ raw_name: raw }),
      });
      setNote(raw + ' 을(를) 되돌렸어요.');
      api('/api/admin/dictionary/additions').then(x => setAdditions(x.additions || [])).catch(() => {});
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '되돌리지 못했어요.');
    }
  };

  /**
   * 판단을 바꿨을 때 그 한 건만 다시 물어본다.
   *
   * 판단(동의어냐 새 재료냐)은 사람이 정하고, 대표어·분류는 AI 가 채운다.
   * 사람이 329개 분류 목록에서 직접 찾게 하면 사실상 쓰이지 않는다.
   */
  const askAgain = async (raw: string, decision: string) => {
    try {
      const d = await api('/api/admin/dictionary/suggest', {
        method: 'POST', body: JSON.stringify({ names: [raw], force: decision }),
      });
      const got = (d.suggestions || [])[0];
      if (got) patchSuggestion(raw, { ...got, decision });
    } catch {
      /* 실패하면 사람이 직접 고르면 된다 */
    }
  };

  /** 동의어 대상을 바꾸면 **그 대표어가 있는 분류**도 따라 바뀌어야 한다. */
  const setSynonymTarget = (raw: string, keyword: string) => {
    const path = pathOfKeyword(keyword, opts);
    patchSuggestion(raw, { keyword, ...(path || { 중분류: '', 소분류: '', 세분류: '', 세세분류: '' }) });
  };

  if (error && !misses) return <div style={S.card}>{error}</div>;
  if (!misses) return <div style={S.card}>불러오는 중...</div>;

  const unresolved = misses.filter(m => !m.now_resolves_to);
  const solvedNames = misses.filter(m => m.now_resolves_to).map(m => m.raw_name);

  return (
    <>
      <div style={S.card}>
        <h2 style={S.h2}>사전에 없던 이름</h2>
        <div style={{ fontSize: 13, color: 'var(--ink-500)', lineHeight: 1.7, marginBottom: 12 }}>
          <b>사진</b>에서 읽혔거나 <b>레시피 본문</b>에서 뽑혔는데, 사전에 없어서
          버려진 이름들이에요. 넣을 것을 고른 뒤 <b>제안 받기</b>를 누르면 어느
          분류에 넣을지, 기존 재료의 다른 이름인지를 알려 줘요.
          <b> 승인한 것만</b> 사전에 들어갑니다.
          <br />
          <b>많이 나온 순</b>으로 정렬돼 있어요. 위쪽부터 보시면 됩니다 —
          한 번 나온 오타를 고치는 것보다 <b>천 번 버려진 이름</b>을 넣는 게
          훨씬 많이 바뀝니다.
          <br />
          주류 브랜드·가게 이름처럼 <b>일부러 안 넣을 것</b>은 목록에서 지워 두세요.
          안 지우면 볼 때마다 다시 판단하게 됩니다.
          <br />
          <b>요리 이름이라고 무조건 빼지 마세요.</b> 가르는 기준은 &quot;요리인가&quot;가
          아니라 <b>&quot;이걸 사다가 다른 요리에 넣거나 냉장고에 두는가&quot;</b>입니다 —
          김치·어묵·만두·아이스크림·계란말이는 재료입니다. 그 자체로 한 끼가 되고
          다른 요리에 안 넣는 것(된장찌개·제육볶음)만 빼면 됩니다.
          <br />
          <b>매일 새벽 06:30 에 2회 이상 나온 이름은 자동으로 반영됩니다.</b>
          여기 남는 것은 그보다 적게 나온 꼬리라, 급하지 않으면 안 봐도 됩니다.
          <br />
          <b>취소선</b>이 그어진 줄은 그 사이 사전이 보강돼 <b>이제는 잡히는</b>
          이름이라 더 볼 필요가 없어요 — <b>이제 잡히는 것 치우기</b>로 한 번에 치우세요.
        </div>

        {/* "처리해도 계속 300개가 나온다" 는 오해를 없앤다 — 한 번에 300줄만
            보여 주는 것이고, 뒤에 얼마가 남았는지 숫자로 밝힌다. */}
        {scope && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
            marginBottom: 10, padding: '9px 11px', borderRadius: 10,
            background: 'var(--surface-sub)', fontSize: 12.5, color: 'var(--ink-700)',
          }}>
            <span>
              치우지 않은 것 <b>{num(scope.total)}개</b>
              {' · '}이 기준에 드는 것 <b>{num(scope.matching)}개</b>
              {' · '}지금 보는 것 <b>{num(scope.shown)}개</b>
              {scope.matching > scope.shown && (
                <span style={{ color: 'var(--ink-500)' }}>
                  {' '}(많이 나온 순 300개씩. 치우면 다음 300개가 올라와요)
                </span>
              )}
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, marginLeft: 'auto' }}>
              <span style={{ color: 'var(--ink-500)' }}>몇 회 이상</span>
              {[2, 5, 10, 50].map(n => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setMinHits(n)}
                  style={{
                    height: 26, padding: '0 9px', borderRadius: 8, cursor: 'pointer',
                    border: minHits === n ? '1px solid #1A1A1E' : '1px solid var(--line-200)',
                    background: minHits === n ? '#FFD600' : 'var(--surface)',
                    fontSize: 11.5, fontWeight: minHits === n ? 700 : 500, color: '#1A1A1E',
                  }}
                >
                  {n}회
                </button>
              ))}
            </span>
          </div>
        )}

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          <button type="button" style={S.primary} disabled={!picked.size || !!busy} onClick={ask}>
            {busy === '제안 받는 중...' ? busy : '제안 받기 (' + picked.size + ')'}
          </button>
          <button type="button" style={S.btn} disabled={!picked.size || !!busy} onClick={dropPicked}>
            목록에서 지우기
          </button>
          {/* 한 번 더 누르면 풀려야 한다. 고르기만 되고 풀리지 않으면
              잘못 골랐을 때 새로고침 말고는 되돌릴 방법이 없다. */}
          <button type="button" style={S.btn} onClick={() => {
            const all = unresolved.map(m => m.raw_name);
            const allPicked = all.length > 0 && all.every(n => picked.has(n));
            setPicked(allPicked ? new Set() : new Set(all));
          }}>
            {unresolved.length > 0 && unresolved.every(m => picked.has(m.raw_name))
              ? '전체 해제'
              : '안 잡히는 것 모두 고르기'}
          </button>
          {/* 취소선 그어진 줄 — 그 사이 사전이 보강돼 **이제는 잡히는** 이름들이다.
              고를 수도 없게 막아 뒀더니 손댈 방법이 아예 없어서, 다 끝난 일인데도
              목록에 영영 남아 매번 눈에 걸렸다. 한 번에 치운다. */}
          {solvedNames.length > 0 && (
            <button type="button" style={S.btn} disabled={!!busy}
                    onClick={() => drop(solvedNames)}>
              이제 잡히는 것 {solvedNames.length}개 치우기
            </button>
          )}
        </div>

        {note && <div style={{ fontSize: 12, color: 'var(--ink-700)', marginBottom: 8 }}>{note}</div>}
        {error && <div style={{ fontSize: 12, color: '#D14343', marginBottom: 8 }}>{error}</div>}

        {misses.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--ink-500)' }}>지금은 못 잡은 이름이 없어요.</div>
        ) : (() => {
          // 표로 둔다.
          //
          // 알약으로 늘어놓으면 **몇 번 나온 것인지가 안 읽힌다.** 숫자가 이름
          // 뒤에 붙어 있어 줄이 안 맞고, 15,000번짜리와 1번짜리가 똑같은 크기의
          // 알약으로 나란히 있어 무엇부터 볼지 판단이 안 된다. 지금은 후보가
          // 수천 종이라 더 그렇다.
          const total = (m: any) => (m.total_hits ?? ((m.hit_count || 0) + (m.recipe_hits || 0)));
          const peak = Math.max(1, ...misses.map(total));
          // 최대 300건까지 나오는 목록을 그대로 펼치면 페이지 전체가 한없이
          // 길어져서(끝없이 스크롤) 밑에 있는 "제안"/"사전에 보탠 것" 카드에
          // 닿기까지 한참 걸렸다. 이 표만 정해진 높이 안에서 스크롤되게 가둔다.
          return (
            <div style={{ maxHeight: 480, overflowY: 'auto', overflowX: 'auto', border: '1px solid var(--line-200)', borderRadius: 8 }}>
              <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 460 }}>
                <thead>
                  <tr>
                    <th style={{ ...S.th, width: 34, position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 1 }} />
                    <th style={{ ...S.th, position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 1 }}>이름</th>
                    <th style={{ ...S.th, position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 1 }}>나온 횟수</th>
                    <th style={{ ...S.th, position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 1 }}>어디서</th>
                  </tr>
                </thead>
                <tbody>
                  {misses.map(m => {
                    const on = picked.has(m.raw_name);
                    const solved = !!m.now_resolves_to;
                    const n = total(m);
                    return (
                      <tr
                        key={m.raw_name}
                        onClick={() => { if (!solved) toggle(m.raw_name); }}
                        style={{
                          cursor: solved ? 'default' : 'pointer',
                          background: on ? '#FFF8CC' : 'transparent',
                        }}
                      >
                        <td style={{ ...S.td, textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={solved}
                            onChange={() => { if (!solved) toggle(m.raw_name); }}
                            onClick={e => e.stopPropagation()}
                            aria-label={m.raw_name}
                          />
                        </td>
                        <td style={{
                          ...S.td,
                          color: solved ? 'var(--ink-500)' : 'var(--ink-900)',
                          textDecoration: solved ? 'line-through' : 'none',
                        }}>
                          {m.raw_name}
                          {solved && (
                            <span style={{ fontSize: 11, color: 'var(--ink-500)', textDecoration: 'none' }}>
                              {' → ' + m.now_resolves_to + ' 로 이제 잡혀요'}
                            </span>
                          )}
                        </td>
                        {/* 숫자만 있으면 15,000 과 800 의 차이가 안 와닿는다.
                            막대를 옆에 둬서 눈으로 바로 크기를 재게 한다. */}
                        <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums', width: 140 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ minWidth: 46, textAlign: 'right' }}>{num(n)}</span>
                            <span style={{ flex: 1, height: 4, borderRadius: 2,
                                           background: 'var(--line-200)', minWidth: 40 }}>
                              <span style={{ display: 'block', width: (n / peak) * 100 + '%',
                                             height: '100%', borderRadius: 2, background: '#FFD600' }} />
                            </span>
                          </div>
                        </td>
                        <td style={{ ...S.td, fontSize: 11.5, color: 'var(--ink-500)' }}>
                          {[
                            (m.recipe_hits || 0) > 0 ? '레시피 ' + num(m.recipe_hits) : '',
                            (m.hit_count || 0) > 0 ? '사진 ' + num(m.hit_count) : '',
                          ].filter(Boolean).join(' · ') || '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
            </div>
          );
        })()}
      </div>

      {additions && additions.length > 0 && (
        <div style={S.card}>
          <h2 style={S.h2}>사전에 보탠 것 {additions.length}건</h2>
          <div style={{ fontSize: 12, color: 'var(--ink-500)', marginBottom: 10, lineHeight: 1.7 }}>
            승인한 순간 <b>바로 인식에 쓰입니다.</b> 아래 <b>파일 반영</b>은 그것과
            별개로, 저장소의 사전 파일(CSV)에 옮겨졌는지예요 —
            <b> 매일 새벽 4시 30분</b>에 자동으로 옮겨집니다.
            (서버가 도는 곳은 파일시스템이 임시라 서버가 직접 못 고쳐요)
            <br />
            <b style={{ color: '#D14343' }}>실패</b>가 뜨면 이유가 함께 나와요. 원인을 고치면
            다음 새벽에 자동으로 다시 시도합니다. 아니면 <b>되돌리기</b>로 치우세요.
          </div>

          {/* 카드로 둔다. 표로 두면 좁은 화면에서 가로 스크롤이 생기고
              첫 열(이름)이 화면 밖으로 밀려 무엇에 대한 줄인지 안 보였다.
              위 목록과 마찬가지로 **정해진 높이 안에서만** 스크롤한다 —
              보탠 것이 쌓이면 이 카드 하나가 페이지를 끝없이 늘렸다. */}
          <div style={{
            display: 'flex', flexDirection: 'column', gap: 8,
            maxHeight: 480, overflowY: 'auto',
            border: '1px solid var(--line-200)', borderRadius: 8, padding: 8,
          }}>
            {additions.map((a: any) => {
              const failed = !!a.apply_error;
              return (
                <div key={a.raw_name} style={{
                  border: '1px solid var(--line-200)', borderRadius: 10, padding: '10px 12px',
                  display: 'flex', flexDirection: 'column', gap: 4,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <b style={{ fontSize: 14 }}>{a.raw_name}</b>
                    <span style={{
                      fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 9999,
                      background: a.applied_to_csv ? '#E8F0E4' : failed ? '#FBE3E0' : '#FFF3B0',
                      color: a.applied_to_csv ? '#3A6B2E' : failed ? '#B03A28' : '#7A5C00',
                    }}>
                      {a.applied_to_csv ? '파일 반영 완료' : failed ? '반영 실패' : '반영 대기'}
                    </span>
                    {!a.applied_to_csv && (
                      <button
                        type="button"
                        onClick={() => { void cancelAddition(a.raw_name); }}
                        style={{ ...S.btn, height: 26, padding: '0 10px', fontSize: 12 }}
                      >
                        되돌리기
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-700)' }}>
                    {a.kind === 'synonym' ? a.keyword + ' 의 다른 이름' : '새 재료 ' + a.keyword}
                    {' · '}
                    <span style={{ color: 'var(--ink-500)' }}>
                      {[a['중분류'], a['소분류']].filter(Boolean).join(' › ') || '분류 없음'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-500)' }}>
                    승인 {String(a.created_at || '').replace('T', ' ').slice(0, 16)}
                    {a.applied_at && ' · 파일 반영 ' + String(a.applied_at).replace('T', ' ').slice(0, 16)}
                  </div>
                  {failed && (
                    <div style={{ fontSize: 12, color: '#D14343' }}>실패 이유 — {a.apply_error}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {suggestions && (
        <div style={S.card}>
          <h2 style={S.h2}>제안 — 승인할 것만 남기세요</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {suggestions.map(sug => (
              <SuggestionRow
                key={sug.raw}
                sug={sug}
                opts={opts}
                onPatch={(patch: any) => patchSuggestion(sug.raw, patch)}
                onTarget={(kw: string) => setSynonymTarget(sug.raw, kw)}
                onAsk={(decision: string) => askAgain(sug.raw, decision)}
              />
            ))}
          </div>
          <div style={{ marginTop: 12 }}>
            <button type="button" style={S.primary} disabled={!!busy} onClick={applyApproved}>
              {busy === '반영 중...' ? busy : '사전에 반영'}
            </button>
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
            반영하면 <b>바로 인식에 쓰입니다.</b> 저장소의 사전 파일로 옮기는 것은
            <b> 매일 새벽 4시 30분에 자동으로</b> 진행돼요(아래 목록에서 확인할 수 있어요).
          </div>
        </div>
      )}
    </>
  );
};


const daysSince = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return Math.floor((Date.now() - d.getTime()) / 86400000);
};

/** 설명 속 **굵게** 표시를 실제 굵은 글씨로. 화면에 별표가 그대로 보이지 않게 한다. */
const boldText = (text: string) => text.split('**').map((part, i) => (i % 2 === 1 ? <b key={i}>{part}</b> : <React.Fragment key={i}>{part}</React.Fragment>));

/**
 * 자동 작업이 **무슨 일을 하는지**.
 *
 * 표에 이름·상태·시각만 있으면 "CookMatch-DailyLLMIngredients 성공" 이 무슨
 * 뜻인지 알 수가 없다. 실패했을 때 그게 큰일인지 아닌지도 판단이 안 된다.
 * 그래서 **하는 일 / 안 돌면 무슨 일이 생기나**를 같이 적는다.
 */
const TASK_INFO: Record<string, { when: string; does: string; ifNot: string; off?: boolean }> = {
  'CookMatch-DailyChain': {
    when: '매일 07:00 (아침, 끝나기까지 5~6시간)',
    does: '**지금 도는 자동 작업은 사실상 이것 하나입니다.** 아침 7시에 아래 일곱 단계를 한 줄로 이어서 돌립니다. '
        + '한 단계가 실패해도 다음 단계는 계속 돕니다(기록: daily_chain.log).\n'
        + '① **유통기한 알림** — 마이페이지에서 알림을 켠 로그인 사용자에게 곧 상하는 재료를 웹 푸시로 보냅니다. 탈퇴 후 365일이 지난 계정도 이때 정리합니다.\n'
        + '② **크롤러** — 네이버 블로그·네이버 인플루언서·유튜브에서 새 레시피 글을 가져옵니다(약 5시간). 제목·본문·썸네일을 저장하고 규칙 기반으로 재료를 한 번 훑습니다. 이 값은 임시라 앱에는 아직 안 보입니다.\n'
        + '③ **LLM 재료 추출** — 재료가 비어 있는 글부터 최신순으로 AI 가 재료와 조리 순서를 뽑습니다(하루 최대 약 5,000건). 요리 글이 아닌 것·한 글에 요리가 여럿인 것·재료를 못 뽑은 것은 이때 지웁니다. 사전에 없는 이름은 사전 탭에 쌓습니다.\n'
        + '④ **사전 반영** — 어드민에서 승인한 사전 추가분과 AI 가 자동 판정한 이름을 사전 파일로 옮기고, 새 재료의 보관 일수·Feature 를 채우고, 대체 재료 표와 프리미엄 목록을 다시 만들어 푸시합니다. 이 단계 끝에서 이 화면의 운영 상태도 갱신합니다.\n'
        + '⑤ **대체 재료 사전** — 레시피마다 「이 재료가 없으면 이걸로」를 AI 로 미리 계산해 저장합니다(하루 1,500건·최대 60분, 무료 한도(429)가 나오면 멈추고 다음 날 이어서 합니다). 쿡 코치와 레시피 화면의 대체 재료가 이 값을 씁니다.\n'
        + '⑥ **유튜브 조리 순서 구제** — 조리 순서가 없는 유튜브 글을 한국어 자막+AI 로 채웁니다(하루 300건 이하·최대 45분). 유튜브가 요청을 막으면 그 자리에서 멈추고 우회하지 않습니다.\n'
        + '⑦ **DB 백업** — 운영 DB 를 날짜별 .sql 로 프로젝트 밖(CookMatchBackups)에 저장하고 최근 7개만 남깁니다.\n'
        + '끝나면 컴퓨터를 절전할지 확인하지만, 지금은 「꺼지지 않게 하는 표시(no_shutdown.flag)」가 있어 계속 켜 둡니다.',
    ifNot: '새 글 수집·재료 추출·사전 반영·대체 재료·백업이 **전부 그날 멈춥니다.** 앱에는 새 글이 안 나타나고(재료가 임시값이라 숨김), 백업도 그날은 비며, 다음 날 배치가 밀린 것을 이어서 처리합니다. '
         + '중간에 멈춘 날(시작 기록만 있고 끝 기록이 없는 날)은 daily_chain.log 를 보세요. 이 컴퓨터가 켜져 있어야 돕니다.',
  },
  'CookMatch-ExpiryPush': {
    when: '꺼짐 — 매일 배치의 ① 단계로 합쳐짐',
    off: true,
    does: '곧 상하는 재료가 있는 로그인 사용자에게 웹 푸시를 보내고, 탈퇴 후 365일이 지난 계정을 정리합니다. '
        + '예전에는 아침 07:00 에 따로 돌았고, 지금은 매일 배치(CookMatch-DailyChain)의 첫 단계에서 같은 일을 합니다.',
    ifNot: '꺼져 있는 것이 정상입니다. 매일 배치가 대신 하므로 알림은 계속 나갑니다.',
  },
  'CookMatch-WeeklyCrawler': {
    when: '꺼짐 — 매일 배치의 ② 단계로 합쳐짐',
    off: true,
    does: '네이버 블로그·유튜브에서 새 레시피 글을 긁어 옵니다. 제목·본문·썸네일 1장을 저장하고, '
        + '이어서 규칙 기반으로 재료를 한 번 훑습니다.\n'
        + '이 규칙 기반 값은 **임시입니다.** 사전에 있는 이름을 본문에서 글자로 찾는 방식이라 '
        + '"여러 가지 방법" 의 가지, "참기름" 에 딸려 오는 식용유 같은 것이 섞입니다. '
        + '그래서 새로 들어온 글은 **앱에 아직 안 보입니다** — 뒤이어 도는 AI 재료 추출이 '
        + '재료를 제대로 뽑고 조리 순서까지 채운 뒤에야 목록에 나타납니다.\n'
        + '규칙 기반은 **AI 가 아직 한 번도 손대지 않은 글만** 건드립니다. 2026-09-05 에 '
        + '이 조건이 잘못돼 9일치 AI 결과를 통째로 덮어쓴 적이 있어, 지금은 AI 가 값을 쓴 '
        + '시각(llm_ingredients_at)을 따로 기록해 두고 그것이 없는 글만 채웁니다.\n'
        + '예전에는 밤 22:00 에 따로 돌았고, 지금은 매일 배치(CookMatch-DailyChain)의 두 번째 단계로 돕니다.',
    ifNot: '꺼져 있는 것이 정상입니다. 매일 배치가 대신 하므로 새 레시피는 계속 들어옵니다. '
         + '매일 배치가 멈추면 새 레시피가 안 들어오고 앱 목록이 그날부터 멈춥니다.',
  },
  'CookMatch-DailyLLMIngredients': {
    when: '꺼짐 — 매일 배치의 ③ 단계로 합쳐짐',
    off: true,
    does: '긁어 온 글의 본문을 AI 에게 읽혀 재료와 조리 순서를 뽑습니다. '
        + '사전에 없는 재료 이름은 사전 탭의 "사전에 없던 이름" 으로 쌓아 둡니다.\n'
        + '이 배치가 지우는 글은 네 가지입니다 — ① 요리 글이 아닌 것(보관법·손질법·제품 '
        + '후기·맛집·광고, 그리고 "옥수수 삶는법"처럼 재료 하나를 익히기만 하는 글 — '
        + '익히는 과정이 있어도 그것만으로는 한 끼가 안 됩니다), ② 한 글에 요리가 여럿인 것("밑반찬 3종", "저녁상 10가지" '
        + '처럼 요리마다 재료와 만드는 법이 따로 나오는 글), ③ 재료를 하나도 못 뽑은 것, '
        + '④ 재료가 하나뿐인 것.\n'
        + '②를 지우는 이유: 식단은 "이 날 이걸 만든다" 를 정하는 것인데, 한 글에 반찬이 '
        + '넷이면 그 날 무엇을 만들지가 안 정해지고 재료·조리 순서가 네 요리 것으로 '
        + '섞여 매칭률이 엉킵니다. 한 요리를 만들면서 곁들임 소스를 함께 설명하는 것은 '
        + '한 요리로 봅니다.\n'
        + '예전에는 새벽 05:00 에 따로 돌았고, 지금은 매일 배치(CookMatch-DailyChain)의 세 번째 단계로 돕니다.',
    ifNot: '꺼져 있는 것이 정상입니다. 매일 배치가 대신 합니다. 이 단계가 안 돌면 새 글이 **앱에 안 나타납니다** — 재료가 임시값이라 목록에서 빼 두기 때문입니다. '
         + '다음 날 이어서 처리되므로 기록이 사라지진 않고, 밀린 만큼 공개가 늦어집니다. '
         + '아래 표의 "재료가 아직 안 채워져 숨는 것" 이 며칠째 늘기만 하면 매일 배치를 보세요.',
  },
  'CookMatch-DictionarySync': {
    when: '꺼짐 — 매일 배치의 ④ 단계로 합쳐짐',
    off: true,
    does: '**사전을 스스로 키우는 일입니다.** 여섯 가지를 순서대로 합니다.\n'
        + '① 사전에 없어 버려진 이름을 AI 가 판정해 넣습니다 — 레시피에서 '
        + '**2번 이상** 나온 것이 대상이고, 사람 승인을 기다리지 않습니다. '
        + '가게 이름·영수증 항목·알 수 없는 글자는 AI 가 걸러 냅니다.\n'
        + '② 승인분(자동·수동)을 저장소 CSV 두 개로 옮깁니다.\n'
        + '③ 새 재료의 **보관 일수**와 **Feature(맛·식감·쓰임)** 를 채웁니다. '
        + 'Feature 가 비면 대체 재료가 "분류가 같다" 는 이유만으로 붙습니다.\n'
        + '④ **대체 재료 표**를 그 사전으로 다시 만듭니다.\n'
        + '⑤ 새 재료 중 **「특별한 날」 감**을 골라 프리미엄 목록에 넣습니다 — '
        + '카탈로그의 1% 넘게 나오는 흔한 재료는 자동으로 빼서, 그 섹션이 '
        + '"아무 날" 이 되지 않게 합니다.\n'
        + '⑥ 사전이 정상으로 읽히는지 확인하고, 깨졌으면 되돌리고 푸시하지 '
        + '않습니다. 커밋 대상은 **사전 파일 네 개뿐**입니다.\n'
        + '예전에는 06:30 에 따로 돌았고, 지금은 매일 배치(CookMatch-DailyChain)의 네 번째 단계로 돕니다.',
    ifNot: '꺼져 있는 것이 정상입니다. 매일 배치가 대신 합니다. 이 단계가 안 돌면 서버를 새로 띄울 때 승인분이 사라집니다(서버 파일시스템이 임시라 직접 못 고침). '
         + '새 재료가 사전에 안 들어가면 카드의 재료가 그만큼 비고 매칭률도 낮게 잡힙니다.',
  },
  'CookMatch-EveningShutdown': {
    when: '매일 19:00 (평일 저녁)',
    does: '저녁 7시에 컴퓨터를 **완전히 끕니다**(전기·발열 절약). 다음 날 아침에는 BIOS 의 예약 켜짐(06:55)이 전원을 켜서 07:00 매일 배치가 돌게 합니다.\n'
        + '끄기 전에 확인합니다 — 「꺼지지 않게 하는 표시(no_shutdown.flag)」가 있으면 끄지 않고, 최근 15분 안에 마우스·키보드를 썼거나 Claude Code 가 작업 중이면 10분 뒤 다시 보며, 토·일은 끄지 않습니다. '
        + '지금은 그 표시가 있어서 이 작업이 돌아도 컴퓨터는 꺼지지 않고 기록(daily_chain.log)에만 남깁니다.',
    ifNot: '컴퓨터가 밤새 켜져 있을 뿐 서비스에는 영향이 없습니다. 반대로 이 작업이 컴퓨터를 꺼 버리면 다음 날 아침 켜짐 예약이 실패한 경우 매일 배치가 못 돕니다.',
  },
  'CookMatch-EveningSleep': {
    when: '꺼짐 — 저녁 종료(EveningShutdown)로 바뀜',
    off: true,
    does: '예전에 저녁 19:25 에 컴퓨터를 **절전**(대기 모드)으로 보내던 작업입니다. 절전 후 깨우는 데 시간이 걸려 아침 배치가 늦게 시작되는 날이 있어, '
        + '2026-10-22 부터 완전히 끄는 방식(CookMatch-EveningShutdown)으로 바꾸고 이 작업은 껐습니다.',
    ifNot: '꺼져 있는 것이 정상입니다.',
  },
  'CookMatch-EveningWake': {
    when: '꺼짐 — 절전 방식을 접으면서 불필요해짐',
    off: true,
    does: '예전에 평일 16:00 에 잠든 컴퓨터를 깨워 두던 안전망입니다(퇴근길 원격 접속용). 절전 방식을 접고 저녁에 완전히 끄는 방식으로 바뀌면서 필요가 없어져 껐습니다.',
    ifNot: '꺼져 있는 것이 정상입니다.',
  },
};

/** 작업 스케줄러가 돌려주는 결과 코드 — 숫자만 봐서는 알 수 없다. */
const TASK_RESULT: Record<number, string> = {
  0: '성공',
  267009: '지금 실행 중',
  267011: '아직 한 번도 안 돌았어요',
  267014: '시간 제한에 걸려 중단됨',
  [-2147020576]: '시간 제한에 걸려 중단됨',
  3221225786: 'Ctrl+C·창 닫힘으로 중단됨',
};

/**
 * 운영 상태 — 손으로 관리해야 하는 자료들과 자동 작업.
 *
 * 서버는 이 값을 **만들지 못한다.** "파일을 언제 마지막으로 고쳤는지"는 git
 * 이력이고, "크롤러가 몇 시에 도는지"는 윈도우 작업 스케줄러인데, 둘 다
 * 개발 컴퓨터에만 있다. 그쪽에서 매일 `scripts/report_ops_status.py --write`
 * 로 DB 에 적어 두고 여기서는 읽기만 한다.
 *
 * 그래서 **언제 적힌 값인지**를 맨 위에 크게 보여준다. 그 스크립트가 며칠 안
 * 돌았으면 화면의 숫자도 그만큼 오래된 것이다.
 */
const Maintenance: React.FC = () => {
  const [data, setData] = React.useState<any>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    api('/api/admin/maintenance').then(d => setData(d)).catch(e => setError(e.message));
  }, []);

  if (error) return <div style={S.card}>{error}</div>;
  if (!data) return <div style={S.card}>불러오는 중...</div>;

  const st = data.status;
  if (!st) {
    return (
      <div style={S.card}>
        <h2 style={S.h2}>아직 기록된 상태가 없어요</h2>
        <div style={{ fontSize: 13, color: 'var(--ink-500)', lineHeight: 1.7 }}>
          개발 컴퓨터에서 아래를 한 번 돌리면 여기에 나옵니다. 매일 배치에도 들어 있어요.
          <br />
          <code>python scripts/report_ops_status.py --write</code>
        </div>
      </div>
    );
  }

  const stale = daysSince(st.generated_at);

  return (
    <>
      <div style={S.card}>
        <h2 style={S.h2}>운영 상태</h2>
        <div style={{ fontSize: 13, color: stale !== null && stale > 2 ? '#D14343' : 'var(--ink-500)', lineHeight: 1.6 }}>
          {(st.generated_at || '').replace('T', ' ').slice(0, 16)} 기준
          {stale !== null && (stale <= 0 ? ' (오늘)' : ' (' + stale + '일 전)')}
          {stale !== null && stale > 2 && ' — 개발 컴퓨터의 기록 배치가 며칠째 안 돌았어요'}
        </div>
      </div>

      <div style={S.card}>
        <h2 style={S.h2}>손으로 관리하는 자료</h2>
        <div style={{ overflowX: 'auto' }}>
          <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 620 }}>
            <thead>
              <tr>{['자료', '내용', '최근 수정', '왜 관리하나'].map(h => (
                <th key={h} style={S.th}>{h}</th>
              ))}</tr>
            </thead>
            <tbody>
              {(st.files || []).map((f: any) => {
                const old = daysSince(f.last_commit_at);
                return (
                  <tr key={f.path}>
                    <td style={S.td}><b>{f.label}</b></td>
                    <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>
                      {num(f.rows || 0)}행
                      {f.filled !== undefined && (
                        <span style={{ color: f.filled < 10 ? '#D14343' : 'var(--ink-500)' }}>
                          {' · 링크 ' + f.filled + '개'}
                        </span>
                      )}
                    </td>
                    <td style={{ ...S.td, color: old !== null && old > 120 ? '#D14343' : undefined }}>
                      {(f.last_commit_at || '').slice(0, 10)}
                      {old !== null && <span style={{ color: 'var(--ink-500)', fontSize: 12 }}>{' (' + old + '일)'}</span>}
                    </td>
                    <td style={{ ...S.td, whiteSpace: 'normal', maxWidth: 300, fontSize: 12,
                                 color: 'var(--ink-500)' }}>{f.why}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        </div>

        {/* **손으로 채워야 하는 것**이라 이 카드에 둔다.
            대체재 유사도는 `Feature`(맛·식감)로 계산한다. 어드민에서 새로 만든
            대표어는 분류와 상위어만 들어오고 Feature 가 비어 있어서, 그런 재료는
            맛·식감이 아니라 분류가 비슷하다는 이유로만 묶인다.
            처음에는 이 안내를 `자동으로 도는 작업` 쪽에 뒀는데, 하는 말은
            "사람이 적어 넣으세요" 라 자리가 맞지 않았다. 고칠 파일이 바로 위
            표의 `재료 사전` 이므로 그 옆이 맞다. */}
        {st.dictionary && (
          <div style={{
            marginTop: 12, padding: '10px 12px', borderRadius: 10,
            border: '1px solid var(--line-200)', background: 'var(--surface-sub)',
            fontSize: 12.5, lineHeight: 1.7, color: 'var(--ink-700)',
          }}>
            재료 <b>{st.dictionary.ingredients}</b>개 · 동의어 <b>{st.dictionary.synonyms}</b>개
            {st.dictionary.no_feature?.length > 0 ? (
              <>
                <br />
                <b style={{ color: '#B4780A' }}>
                  손볼 것 — Feature 가 없어 분류로만 묶이는 재료 {st.dictionary.no_feature.length}개
                </b>
                {' : '}{st.dictionary.no_feature.slice(0, 8).join(', ')}
                {st.dictionary.no_feature.length > 8 && ' 외'}
                <br />
                <span style={{ color: 'var(--ink-500)' }}>
                  위 <b>재료 사전</b> 의 <code>Feature</code> 칸에 맛·식감을 적어 넣으면
                  (예: <code>감칠맛, 짠맛, 액상</code>) 다음 새벽 06:30 에 제대로 된 대체재가
                  붙습니다. 상위어에 Feature 가 있으면 자동으로 물려받으니, 상위어가
                  사전에 있는 재료는 손댈 필요 없어요.
                </span>
              </>
            ) : (
              <>
                {' · '}
                <span style={{ color: '#3A6B2E' }}>Feature 가 빠진 재료 없음</span>
              </>
            )}
          </div>
        )}
      </div>

      {/* **레시피가 앱에 나오기까지 어디쯤 와 있나.**
          2026-09-06 부터 재료가 다 채워지기 전에는 목록에 안 띄운다. 그러면
          "지금 몇 건이 기다리는가" 가 보여야 한다 — 배치가 며칠 안 돌면 이
          숫자가 늘어나는 것으로 먼저 드러난다. */}
      {st.recipes && (
        <div style={S.card}>
          <h2 style={S.h2}>레시피가 앱에 나오기까지</h2>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {[
              ['앱에 보이는 것', st.recipes.ready, 'var(--ink-900)',
               '재료를 AI 가 뽑아 둔 글. 이것만 목록·검색·식단에 나옵니다'],
              ['아직 숨는 것', st.recipes.waiting,
               st.recipes.waiting > 3000 ? '#D14343' : '#B4780A',
               '재료가 규칙 기반 임시값이라 빼 둔 글. 새벽 배치가 처리하는 대로 나타납니다'],
              ['AI 가 다시 볼 차례', st.recipes.llm_pending, 'var(--ink-500)',
               '하루 5,280건씩 줄어듭니다. 재판정을 예약하면 여기가 다시 늘어납니다'],
              ['조리 순서 있는 것', st.recipes.with_steps, 'var(--ink-500)',
               '음성으로 읽어 주는 부분. AI 가 재료와 함께 뽑습니다'],
            ].map(([label, value, color, why]: any) => (
              <div key={label} style={{
                flex: '1 1 150px', minWidth: 150, padding: '10px 12px',
                borderRadius: 10, background: 'var(--surface-sub)',
                border: '1px solid var(--line-200)',
              }}>
                <div style={{ fontSize: 12, color: 'var(--ink-500)' }}>{label}</div>
                <div style={{ fontSize: 20, fontWeight: 700, color,
                              fontVariantNumeric: 'tabular-nums' }}>{num(value)}</div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-500)', lineHeight: 1.5,
                              marginTop: 4 }}>{why}</div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-500)', lineHeight: 1.7, marginTop: 10 }}>
            크롤러는 <b>AI 를 기다리지 않습니다</b> — 규칙 기반으로 훑은 임시 재료를 붙여
            먼저 넣어 둡니다. 그 값은 사전에 있는 이름을 본문에서 글자로 찾는 방식이라
            <b> 본문에 없는 재료</b>가 섞입니다(“여러 가지 방법” 의 가지, “참기름” 에 딸려
            오는 식용유). 그래서 <b>다 채워지기 전에는 앱에 안 띄웁니다.</b>
            <br />
            저장한 레시피·완료한 요리·즐겨찾기와 상세 페이지는 예외입니다 — 이미 본 것이
            사라지면 안 되니까요.
          </div>
        </div>
      )}

      <div style={S.card}>
        <h2 style={S.h2}>자동으로 도는 작업</h2>
        <div style={{ fontSize: 12.5, color: 'var(--ink-500)', lineHeight: 1.7, marginBottom: 10 }}>
          개발 컴퓨터의 <b>윈도우 작업 스케줄러</b>가 돌립니다 — 서버가 아니라 그 컴퓨터가
          켜져 있어야 돕니다. 지금은 아침 <b>07:00</b> 의 <b>매일 배치(CookMatch-DailyChain)</b> 하나가
          유통기한 알림 → 크롤러 → AI 재료 추출 → 사전 반영 → 대체 재료 → 유튜브 조리 순서 구제 → DB 백업을
          <b>차례로</b> 돌립니다. 예전에 따로 돌던 작업(크롤러·재료 추출·사전·알림)은 이 배치 안으로 합쳐지면서
          <b>꺼져 있고</b>, 표에 「꺼짐」으로 남아 있는 것이 정상입니다. 저녁 <b>19:00</b> 에는 컴퓨터를 끄는 작업이
          있지만 지금은 꺼지지 않게 하는 표시가 있어 계속 켜 둡니다.
          <br />
          <b>맨 아래 칸 「무슨 일을 하나」</b>에 각 작업이 하는 일과 안 돌면 생기는 일이 적혀 있습니다.
          사전 반영은 <b>사전을 스스로 키우는</b> 일이라 <b>사람 승인을 기다리지 않습니다</b> —
          사전 탭의 "사전에 없던 이름" 은 확인용이지 할 일 목록이 아닙니다.
        </div>
        <div style={{ overflowX: 'auto' }}>
          <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 860 }}>
            <thead>
              <tr>{['작업', '마지막 실행', '결과', '다음 실행', '무슨 일을 하나'].map(h => (
                <th key={h} style={S.th}>{h}</th>
              ))}</tr>
            </thead>
            <tbody>
              {(st.tasks || []).map((t: any, i: number) => {
                const info = TASK_INFO[t.name];
                const off = t.state === 'Disabled';
                const ok = off || t.last_result === 0;
                return (
                <tr key={t.name || i}>
                  <td style={{ ...S.td, whiteSpace: 'normal', maxWidth: 170 }}>
                    <b>{t.name || t.error || '?'}</b>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 2 }}>
                      {info ? info.when : (t.state === 'Disabled' ? '꺼져 있음' : (t.state || '-'))}
                    </div>
                  </td>
                  <td style={S.td}>
                    {String(t.last_run || '-').slice(0, 16)}
                    {/* 이번 새벽엔 작업 스케줄러를 못 읽었다는 뜻. 작업이 없어진
                        게 아니라 **지난번에 읽어 둔 값**을 보여 주는 중이다. */}
                    {t.stale && (
                      <div style={{ fontSize: 11, color: '#B4780A', marginTop: 2 }}>
                        이번엔 못 읽어서 지난 값이에요
                      </div>
                    )}
                  </td>
                  <td style={{ ...S.td, color: ok ? 'var(--ink-500)' : '#D14343',
                               fontWeight: ok ? 400 : 700, whiteSpace: 'normal', maxWidth: 130 }}>
                    {off ? '꺼짐(정상)' : ok ? '성공' : (TASK_RESULT[t.last_result] || '실패')}
                    {!ok && (
                      <div style={{ fontSize: 11, fontWeight: 400, color: 'var(--ink-500)', marginTop: 2 }}>
                        코드 {t.last_result}
                      </div>
                    )}
                  </td>
                  <td style={S.td}>{off ? '-' : String(t.next_run || '-').slice(0, 16)}</td>
                  {/* 이 열이 이 표의 핵심이다. 나머지 칸은 "돌았나" 만 말하는데,
                      정작 알아야 할 건 "안 돌면 뭐가 잘못되나" 이다. */}
                  <td style={{ ...S.td, whiteSpace: 'normal', minWidth: 300, fontSize: 12,
                               color: 'var(--ink-700)', lineHeight: 1.65 }}>
                    {info ? (
                      <>
                        {/* 설명이 여러 문단이다. `
` 을 그대로 두면 한 줄로
                            붙어서 읽히지 않는다. */}
                        <span style={{ whiteSpace: 'pre-line' }}>{boldText(info.does)}</span>
                        <div style={{ marginTop: 6, color: 'var(--ink-500)' }}>
                          <b style={{ color: ok ? 'var(--ink-700)' : '#D14343' }}>{info.off ? '꺼져 있어도' : '안 돌면'}</b> {boldText(info.ifNot)}
                        </div>
                      </>
                    ) : (
                      <span style={{ color: 'var(--ink-500)' }}>설명이 등록되지 않은 작업이에요.</span>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table></div>
        </div>
      </div>

      {(st.logs || []).length > 0 && (
        <div style={S.card}>
          <h2 style={S.h2}>배치 로그 마지막 줄</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {st.logs.map((l: any) => (
              <div key={l.file}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
                  {l.file}
                  <span style={{ fontWeight: 400, color: 'var(--ink-500)' }}>
                    {' · ' + String(l.modified_at || '').replace('T', ' ').slice(0, 16)}
                  </span>
                </div>
                <pre style={{
                  margin: 0, padding: '8px 10px', borderRadius: 8, background: 'var(--surface-sub)',
                  fontSize: 11, lineHeight: 1.6, overflowX: 'auto', whiteSpace: 'pre-wrap',
                  color: 'var(--ink-700)',
                }}>{(l.tail || []).join('\n')}</pre>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
};

/**
 * 추이 그래프의 계열 색.
 *
 * 이웃한 두 색이 **색각 이상(적록·청황)에서도 구분되는지 검증한 조합**이라
 * 순서를 바꾸거나 색을 갈아 끼우지 않는다. 계열이 5개를 넘으면 색을 새로
 * 만들지 말고 상위 5개만 그리고 나머지는 아래 표로 보낸다 — 색을 늘리는 순간
 * 어느 선이 어느 화면인지 아무도 못 읽는다.
 */
const SERIES_COLORS = ['#2563EB', '#B4780A', '#0F9D58', '#B0518A', '#7C3AED'];

/**
 * 계열마다 점 모양도 다르게 둔다.
 *
 * 색만으로 구분하게 두면 색각 이상이거나 흑백으로 뽑았을 때 선이 뒤섞인다.
 * 모양은 색과 별개로 살아남는다.
 */
const SERIES_SHAPES = ['circle', 'square', 'triangle', 'diamond', 'donut'];

const Mark: React.FC<{ shape: string; x: number; y: number; color: string; r?: number }> =
  ({ shape, x, y, color, r = 4 }) => {
    // 겹치는 점은 배경색 테두리로 떼어 놓는다. 안 그러면 두 선이 만나는 자리에서
    // 한 덩어리로 뭉쳐 어느 쪽이 위인지 안 보인다.
    const ring = { stroke: 'var(--surface)', strokeWidth: 2 };
    if (shape === 'square') {
      return <rect x={x - r} y={y - r} width={r * 2} height={r * 2} fill={color} {...ring} />;
    }
    if (shape === 'triangle') {
      return <polygon points={`${x},${y - r - 1} ${x + r + 1},${y + r} ${x - r - 1},${y + r}`}
                      fill={color} {...ring} />;
    }
    if (shape === 'diamond') {
      return <polygon points={`${x},${y - r - 1.5} ${x + r + 1.5},${y} ${x},${y + r + 1.5} ${x - r - 1.5},${y}`}
                      fill={color} {...ring} />;
    }
    if (shape === 'donut') {
      return <circle cx={x} cy={y} r={r - 0.5} fill="var(--surface)" stroke={color} strokeWidth={2.5} />;
    }
    return <circle cx={x} cy={y} r={r} fill={color} {...ring} />;
  };

/** 보기 단위. `count` 는 가로축에 세울 칸 수. */
const UNITS: Record<string, { label: string; count: number; note: string }> = {
  day: { label: '일자별', count: 14, note: '최근 2주' },
  month: { label: '월별', count: 12, note: '최근 12개월' },
  year: { label: '년도별', count: 6, note: '최근 6년' },
};

/**
 * 보기 단위 고르개.
 *
 * `<select>` 였는데, 안드로이드 웹뷰는 네이티브 목록을 **화면 맨 위 레이어**에
 * 그린다 — 고정 헤더(GNB)를 덮고, z-index 로는 못 이긴다. 고를 것이 셋뿐이라
 * 아예 펼쳐 두는 편이 낫다. 옆의 `조회수/이탈` 세그먼트와 생김새도 맞는다.
 */
const UnitTabs: React.FC<{ value: string; onChange: (v: string) => void; compact?: boolean }> =
  ({ value, onChange, compact }) => (
  <div role="group" aria-label="보기 단위" style={{
    display: 'inline-flex', flexShrink: 0, borderRadius: 8, overflow: 'hidden',
    border: '1px solid var(--line-200)',
  }}>
    {Object.keys(UNITS).map(k => (
      <button
        key={k}
        type="button"
        onClick={() => onChange(k)}
        aria-pressed={value === k}
        style={{
          height: compact ? 30 : 32, padding: compact ? '0 8px' : '0 10px',
          border: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
          fontSize: 12.5, fontWeight: value === k ? 700 : 500, color: '#1A1A1E',
          background: value === k ? '#FFD600' : 'var(--surface)',
        }}
      >
        {UNITS[k].label}
      </button>
    ))}
  </div>
);

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 날짜(YYYY-MM-DD)를 보기 단위의 칸 이름으로 접는다. */
const bucketOf = (date: string, unit: string) =>
  unit === 'year' ? date.slice(0, 4) : unit === 'month' ? date.slice(0, 7) : date;

/**
 * 빈 칸까지 포함한 가로축을 만든다.
 *
 * 기록이 있는 날만 이으면 **없는 날이 사라져** 선이 붙어 버린다. 뜸했던 기간이
 * 활발했던 것처럼 보이는데, 그게 이 그래프로 가장 하기 쉬운 착각이다.
 */
const axisBuckets = (unit: string, oldest: string | null): string[] => {
  const today = new Date();
  const out: string[] = [];
  const n = UNITS[unit].count;
  if (unit === 'day') {
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      out.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`);
    }
  } else if (unit === 'month') {
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      out.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
    }
  } else {
    const thisYear = today.getFullYear();
    const first = oldest ? Number(oldest.slice(0, 4)) : thisYear;
    for (let y = Math.max(first, thisYear - n + 1); y <= thisYear; y++) out.push(String(y));
  }
  return out;
};

const tickLabel = (b: string, unit: string) =>
  unit === 'day' ? b.slice(5).replace('-', '/')
    : unit === 'month' ? b.slice(2).replace('-', '/')
      : b;

const fullLabel = (b: string, unit: string) =>
  unit === 'day' ? b
    : unit === 'month' ? `${b.slice(0, 4)}년 ${Number(b.slice(5))}월`
      : `${b}년`;

/**
 * 세로축 눈금 간격을 1·2·5·10… 중에서 고른다.
 *
 * 꼭대기만 올려 잡고 4등분하면 `0 / 13 / 25 / 38 / 50` 같은 눈금이 나온다.
 * 읽을 때마다 머릿속에서 반올림해야 해서, 간격을 먼저 반듯한 수로 정하고
 * 꼭대기를 거기에 맞춘다.
 */
const niceStep = (x: number) => {
  if (!(x > 0)) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 5, 10]) {
    if (x <= mag * m) return mag * m;
  }
  return mag * 10;
};

/**
 * 화면별 추이 꺾은선.
 *
 * 왜 표가 아니라 선인가: 표는 "지금 어느 화면이 많나" 에 답하지만
 * **"늘고 있나 줄고 있나"** 에는 답하지 못한다. 광고를 켠 뒤 무엇이 달라졌는지는
 * 시간축이 있어야 보인다.
 */
const TrendChart: React.FC<{ rows: any[]; unit: string }> = ({ rows, unit }) => {
  const [at, setAt] = React.useState<number | null>(null);

  const oldest = rows.length
    ? rows.reduce((a: string, r: any) => (r.date < a ? r.date : a), rows[0].date)
    : null;
  const buckets = axisBuckets(unit, oldest);

  // 계열은 **전 기간 합계** 상위 5개로 고정한다.
  // 칸마다 순위로 색을 주면 단위를 바꿀 때마다 색이 옮겨 다녀, 같은 색이 어제는
  // 홈이고 오늘은 레시피가 된다.
  const totals = new Map<string, number>();
  rows.forEach((r: any) => totals.set(r.screen, (totals.get(r.screen) || 0) + r.views));
  const names = [...totals.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, SERIES_COLORS.length)
    .map(([k]) => k);

  const cell = new Map<string, number>();
  rows.forEach((r: any) => {
    const k = r.screen + '|' + bucketOf(r.date, unit);
    cell.set(k, (cell.get(k) || 0) + r.views);
  });
  const value = (screen: string, b: string) => cell.get(screen + '|' + b) || 0;

  if (names.length === 0 || buckets.length === 0) {
    return (
      <div style={{ fontSize: 13, color: 'var(--ink-500)', padding: '18px 0' }}>
        아직 화면 기록이 없어요. 앱을 몇 번 돌아다니면 여기에 쌓입니다.
      </div>
    );
  }

  const W = 720, H = 230, padL = 48, padR = 16, padT = 12, padB = 28;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const peak = Math.max(...names.flatMap(nm => buckets.map(b => value(nm, b))));
  const gap = niceStep(Math.max(peak, 1) / 4);
  const top = Math.max(gap, Math.ceil(peak / gap) * gap);
  const x = (i: number) => buckets.length === 1
    ? padL + plotW / 2
    : padL + (i * plotW) / (buckets.length - 1);
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const ticks: number[] = [];
  for (let t = 0; t <= top + 1e-9; t += gap) ticks.push(t);
  const labelEvery = Math.ceil(buckets.length / 7);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    const i = buckets.length === 1
      ? 0
      : Math.round(((vx - padL) / plotW) * (buckets.length - 1));
    setAt(Math.max(0, Math.min(buckets.length - 1, i)));
  };

  return (
    <div style={{ position: 'relative' }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block', touchAction: 'none' }}
        onPointerMove={onMove}
        onPointerLeave={() => setAt(null)}
        role="img"
        aria-label="화면별 추이"
      >
        {/* 눈금은 뒤로 물러나 있어야 한다. 선을 읽는 걸 방해하면 안 된다. */}
        {ticks.map(t => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)}
                  stroke="var(--line-200)" strokeWidth={1} />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--ink-500)">
              {num(t)}
            </text>
          </g>
        ))}
        {buckets.map((b, i) => (
          (i % labelEvery === 0 || i === buckets.length - 1) ? (
            <text key={b} x={x(i)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--ink-500)">
              {tickLabel(b, unit)}
            </text>
          ) : null
        ))}
        {at !== null && (
          <line x1={x(at)} x2={x(at)} y1={padT} y2={padT + plotH}
                stroke="var(--ink-500)" strokeWidth={1} strokeDasharray="3 3" />
        )}
        {names.map((nm, si) => (
          <polyline key={nm} fill="none" stroke={SERIES_COLORS[si]} strokeWidth={2}
                    strokeLinejoin="round" strokeLinecap="round"
                    points={buckets.map((b, i) => `${x(i)},${y(value(nm, b))}`).join(' ')} />
        ))}
        {names.map((nm, si) => buckets.map((b, i) => (
          <Mark key={nm + b} shape={SERIES_SHAPES[si]}
                x={x(i)} y={y(value(nm, b))} color={SERIES_COLORS[si]} />
        )))}
      </svg>

      {at !== null && (
        <div style={{
          position: 'absolute', top: 0,
          left: `${(x(at) / W) * 100}%`,
          transform: x(at) > W / 2 ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)',
          background: 'var(--surface)', border: '1px solid var(--line-200)', borderRadius: 10,
          boxShadow: '0 6px 18px rgba(0,0,0,.10)', padding: '8px 10px',
          pointerEvents: 'none', fontSize: 12, minWidth: 140, zIndex: 2,
        }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>{fullLabel(buckets[at], unit)}</div>
          {names.map((nm, si) => (
            <div key={nm} style={{ display: 'flex', alignItems: 'center', gap: 6, lineHeight: 1.8 }}>
              <svg width={11} height={11} viewBox="0 0 11 11" aria-hidden>
                <Mark shape={SERIES_SHAPES[si]} x={5.5} y={5.5} r={4} color={SERIES_COLORS[si]} />
              </svg>
              <span style={{ flex: 1, color: 'var(--ink-700)', whiteSpace: 'nowrap' }}>{nm}</span>
              <b style={{ fontVariantNumeric: 'tabular-nums' }}>{num(value(nm, buckets[at]))}</b>
            </div>
          ))}
        </div>
      )}

      {/* 색만으로는 못 읽는 사람이 있으므로 이름표는 항상 둔다. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', marginTop: 8 }}>
        {names.map((nm, si) => (
          <span key={nm} style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            fontSize: 12, color: 'var(--ink-700)',
          }}>
            <svg width={14} height={12} viewBox="0 0 14 12" aria-hidden>
              <line x1={0} y1={6} x2={14} y2={6} stroke={SERIES_COLORS[si]} strokeWidth={2} />
              <Mark shape={SERIES_SHAPES[si]} x={7} y={6} r={3.5} color={SERIES_COLORS[si]} />
            </svg>
            {nm}
          </span>
        ))}
      </div>
    </div>
  );
};

/** ISO 시각에서 날짜만. */
const dayOf = (iso?: string | null) => (iso ? String(iso).slice(0, 10) : null);

/** "2026-08-01 ~ 2026-09-02" 꼴. 기록이 없으면 그렇다고 말한다. */
const spanOf = (from?: string | null, to?: string | null) =>
  from ? `${dayOf(from)} ~ ${dayOf(to) || '오늘'}` : '아직 기록 없음';

/**
 * 이 카드의 숫자가 **언제부터 언제까지의 것인지** 적는 줄.
 *
 * 카드마다 집계 구간이 다르다(누적 / 이번 주 / 최근 30일 / 기록을 켠 뒤부터).
 * 안 적어 두면 볼 때마다 "이게 언제 거지" 를 되묻게 되고, 결국 잘못 비교한다.
 */
/** 대시보드 위에서 고른 기간의 이름(「최근 7일」·「전체」·「10/01 ~ 10/05」). Range 의 노란 표시가 읽는다. */
const PeriodContext = React.createContext<string | null>(null);

/**
 * 표시 두 가지(2026-10-17) — 대시보드에 「고른 기간을 따르는 카드」 와 「늘 같은 구간인 카드」 가 섞여 있는데
 * 둘 다 같은 회색 「기간」 표시라 어느 카드가 기간 버튼에 반응하는지 알 수 없었다(사용자).
 *  - `mode="period"`: 노란 「고른 기간 · 최근 7일」 — 위 기간 버튼(선택 시 노랑)과 같은 색이라 이어져 보인다
 *  - `mode="fixed"` : 회색 「기간 무관」 — 기간을 바꿔도 안 변한다
 *  - 없으면 예전 회색 「기간」(대시보드 밖 탭)
 */
const Range: React.FC<{ children: React.ReactNode; inline?: boolean; mode?: 'period' | 'fixed' }> = ({ children, inline, mode }) => {
  const period = React.useContext(PeriodContext);
  const chip = mode === 'period'
    ? { text: `고른 기간 · ${period ?? ''}`, bg: '#FFF3B0', fg: '#5C4700', border: '1px solid #EBCB3A' }
    : mode === 'fixed'
      ? { text: '기간 무관', bg: 'var(--surface-sub)', fg: 'var(--ink-500)', border: '1px solid var(--line-200)' }
      : { text: '기간', bg: 'var(--surface-sub)', fg: 'var(--ink-500)', border: '1px solid transparent' };
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
      margin: inline ? 0 : '-4px 0 12px',
    }}>
      <span style={{
        fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 9999,
        background: chip.bg, color: chip.fg, border: chip.border, whiteSpace: 'nowrap',
      }}>{chip.text}</span>
      <span style={{ fontSize: 11.5, color: 'var(--ink-500)' }}>{children}</span>
    </div>
  );
};

/** 숫자 카드 한 장 — 「새로 들어온 기기」 누적 칸과 기간 칸이 같이 쓴다. */
const StatTile: React.FC<{ title: string; value: string | number; sub?: string }> = ({ title, value, sub }) => (
  <div style={{ flex: '1 1 150px', background: 'var(--surface-2, #f4f4f2)', borderRadius: 10, padding: '10px 12px' }}>
    <div style={{ fontSize: 11.5, color: 'var(--ink-500)', fontWeight: 600 }}>{title}</div>
    <div style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{typeof value === 'number' ? num(value) : value}</div>
    {sub && <div style={{ fontSize: 11, color: 'var(--ink-500)', marginTop: 2, lineHeight: 1.45 }}>{sub}</div>}
  </div>
);

/**
 * 사람(또는 기기) 한 줄씩 늘어놓는 활동 표 — 「사람별 활동」·「로그인 없이 들어온 기기」 가 같이 쓴다.
 *
 * - 숫자 칸은 묶음(group)으로 2단 머리글을 만든다. 칸 이름만 있으면 "완료" 가 지금 남은
 *   수인지 누른 횟수인지 읽을 수 없어서, 묶음 이름에 그 뜻을 적는다.
 * - 맨 아래 합계 줄. `noTotal` 칸은 더하면 뜻이 없는 숫자(그룹원이 같은 냉장고 등)라 '-'.
 * - 20줄이 넘으면 표 안에서 스크롤하고 머리글·합계는 붙어 있다(sticky). 사람이 늘면
 *   페이지 전체가 끝없이 길어져 아래 카드를 못 찾게 된다.
 */
type ActivityCol = { key: string; label: string; group: string; noTotal?: boolean };
type ActivityText = { label: string; render: (r: any) => React.ReactNode };
const ActivityTable: React.FC<{
  rows: any[];
  rowKey: (r: any) => string | number;
  lead: ActivityText[];
  cols: ActivityCol[];
  tail: ActivityText[];
  badge?: (r: any, key: string) => React.ReactNode;
  unit: string;
}> = ({ rows, rowKey, lead, cols, tail, badge, unit }) => {
  const groups = cols.reduce<{ name: string; span: number }[]>((acc, c) => {
    const last = acc[acc.length - 1];
    if (last && last.name === c.group) last.span += 1;
    else acc.push({ name: c.group, span: 1 });
    return acc;
  }, []);
  const total = (key: string) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);
  const head = { ...S.th, position: 'sticky' as const, background: 'var(--surface)', zIndex: 1 };
  const cellNum = { ...S.td, fontVariantNumeric: 'tabular-nums' as const, textAlign: 'right' as const };
  const edge = (i: number) =>
    i === 0 || cols[i - 1].group !== cols[i].group ? { borderLeft: '1px solid var(--line-200)' } : {};
  // 첫 열(닉네임·기기)은 옆으로 밀어도 붙어 있게 — 모서리 칸은 위·옆 둘 다 붙으므로 가장 위층.
  const pinFirst = (z: number) => ({ position: 'sticky' as const, left: 0, zIndex: z });
  const foot = {
    ...cellNum, fontWeight: 700, position: 'sticky' as const, bottom: 0,
    background: 'var(--surface-sub)', borderTop: '1px solid var(--line-300)',
  };
  return (
    <div className="adm-scroll adm-grid" style={{ marginTop: 10 }}>
      <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%', minWidth: 980 }}>
        <thead>
          <tr>
            {lead.map((c, i) => <th key={c.label} rowSpan={2} style={{ ...head, top: 0, ...(i === 0 ? pinFirst(3) : {}) }}>{c.label}</th>)}
            {groups.map(g => (
              <th key={g.name} colSpan={g.span}
                  style={{ ...head, top: 0, textAlign: 'center', color: 'var(--ink-700)',
                           borderLeft: '1px solid var(--line-200)' }}>
                {g.name}
              </th>
            ))}
            {tail.map(c => <th key={c.label} rowSpan={2} style={{ ...head, top: 0 }}>{c.label}</th>)}
          </tr>
          <tr>
            {cols.map((c, i) => (
              <th key={c.key} style={{ ...head, top: 31, textAlign: 'right', ...edge(i) }}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={rowKey(r)}>
              {lead.map((c, i) => <td key={c.label} style={{ ...S.td, ...(i === 0 ? { ...pinFirst(1), background: 'var(--surface)' } : {}) }}>{c.render(r)}</td>)}
              {cols.map((c, i) => (
                <td key={c.key} style={{ ...cellNum, ...edge(i),
                                         color: Number(r[c.key]) ? undefined : 'var(--ink-300)' }}>
                  {num(Number(r[c.key]) || 0)}
                  {badge ? badge(r, c.key) : null}
                </td>
              ))}
              {tail.map(c => <td key={c.label} style={S.td}>{c.render(r)}</td>)}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            {lead.map((c, i) => (
              <td key={c.label} style={{ ...foot, textAlign: 'left',
                                          ...(i > 0 ? { fontWeight: 400, color: 'var(--ink-500)' } : pinFirst(3)) }}>
                {i === 0 ? '합계' : i === 1 ? `${num(rows.length)}${unit}` : ''}
              </td>
            ))}
            {cols.map((c, i) => (
              <td key={c.key} style={{ ...foot, ...edge(i) }}>{c.noTotal ? '-' : num(total(c.key))}</td>
            ))}
            {tail.map(c => <td key={c.label} style={foot} />)}
          </tr>
        </tfoot>
      </table>
    </div>
  );
};

/**
 * 한 사람(회원 또는 로그인 안 한 기기)이 **시간 순으로 무엇을 했는지**(2026-10-23 사용자 요청).
 *
 * 새 회원이 가입하기까지 어느 화면을 보고, 어떤 가입 유도 팝업을 보고 눌렀는지, 몇 번째 방문에 가입했는지를
 * 최대한 자세히 본다. 같은 기기에서 가입 **전**에 남긴 기록도 이어 붙여 온다(서버 `/api/admin/activity/timeline`).
 */
const TL_PLATFORM: Record<string, string> = { android: '안드로이드', ios: '아이폰(iOS)', web: '웹' };
const TL_PROVIDER: Record<string, string> = { kakao: '카카오', naver: '네이버', google: '구글', apple: '애플', local: '이메일' };
const TL_CTA: Record<string, string> = {
  ingredient_limit: '재료 3개 한도', favorite_limit: '즐겨찾기 3개 한도', write_limit: '기록 3개 한도',
  done_limit: '완료 3개 한도', ai_out: 'AI 체험 소진', return_visit: '두 번째 방문', welcome: '첫 시작(기본 재료)', save_prompt: '레시피 본 뒤 저장 제안',
};
const TL_ACTION: Record<string, string> = {
  favorite_add: '즐겨찾기 추가', favorite_remove: '즐겨찾기 취소', complete_add: '완료 추가', complete_remove: '완료 취소',
  record_add: '기록 추가', record_remove: '기록 취소', plan_add: '요리 계획 담기', plan_remove: '요리 계획 빼기', plan_apply: '식단 적용', share_link: '레시피 링크 복사(공유)',
};
const TL_AI: Record<string, string> = { chat: '쿡 AI', coach: '쿡 코치', vision: '사진 인식', plan: '식단 짜기' };

/** 한 줄 설명과 색 구분(kind): 화면/행동/팝업/AI/가입 */
function describeEvent(e: any): { text: string; kind: 'screen' | 'act' | 'cta' | 'ai' | 'auth' | 'visit' } {
  const d = e.detail as string | null;
  switch (e.name) {
    case 'session_start': return { text: '앱·웹을 열었어요 (새 방문)', kind: 'visit' };
    case 'screen_view': return { text: `${e.screen || '화면'} 화면`, kind: 'screen' };
    case 'recipe_open': return { text: '레시피를 열어 봤어요', kind: 'act' };
    case 'recipe_action': return { text: TL_ACTION[d || ''] || `레시피 ${d || '행동'}`, kind: 'act' };
    case 'ingredient_add': return { text: `재료 ${d || 1}개 담기`, kind: 'act' };
    case 'ingredient_remove': return { text: `재료 ${d || 1}개 빼기`, kind: 'act' };
    case 'chat_use': return { text: d ? `챗봇·AI 질문 (${d})` : '챗봇에 질문', kind: 'ai' };
    case 'vision_use': return { text: `사진으로 재료 인식${d ? ` (${d})` : ''}`, kind: 'ai' };
    case 'coupang_click': return { text: '쿠팡 링크를 눌렀어요', kind: 'act' };
    case 'review_ask': return { text: d === 'menu' ? '「평가 남기기」를 눌러 스토어로 갔어요' : `스토어 평가 창을 부탁했어요 (${d === 'done' ? '요리 완료 뒤' : '두 개째 저장 뒤'})`, kind: 'act' };
    case 'store_click': return {
      text: d === 'app_store' ? '다운로드 화면에서 [App Store]를 눌렀어요'
        : d === 'play_store' ? '다운로드 화면에서 [Google Play]를 눌렀어요'
        : d === 'web' ? '다운로드 화면에서 [웹에서 바로 시작하기]를 눌렀어요'
        : d === 'app_store_auto' ? 'App Store로 바로 넘어갔어요 (아이폰)'
        : d === 'play_store_auto' ? 'Google Play로 바로 넘어갔어요 (안드로이드)'
        : `다운로드 화면 이동 (${d || '?'})`,
      kind: 'act',
    };
    case 'signup': return { text: `가입 완료 (${TL_PROVIDER[d || ''] || d || '?'})`, kind: 'auth' };
    case 'login': return { text: `로그인 (${TL_PROVIDER[d || ''] || d || '?'})`, kind: 'auth' };
    case 'cta_view': return { text: `「${TL_CTA[d || ''] || d}」 팝업이 떴어요`, kind: 'cta' };
    case 'cta_click': return { text: `「${TL_CTA[d || ''] || d}」 팝업에서 [로그인하기]를 눌렀어요`, kind: 'cta' };
    case 'cta_dismiss': return { text: `「${TL_CTA[d || ''] || d}」 팝업을 닫았어요`, kind: 'cta' };
    case 'cta_start': return { text: `「${TL_CTA[d || ''] || d}」 팝업에서 [이대로 시작]을 눌렀어요 (로그인 없이)`, kind: 'cta' };
    case 'fridge_edit': return {
      text: d === 'photo' ? '재료를 사진으로 담았어요 (비회원)' : d === 'seed_trim' ? '기본 재료에서 없는 재료를 뺐어요 (비회원)' : '재료를 직접 담았어요 (비회원)',
      kind: 'act',
    };
    case 'ai_use': return { text: `AI ${TL_AI[d || ''] || d} 사용 (${e.credits || 0}크레딧)`, kind: 'ai' };
    default: return { text: `${e.name}${d ? ` (${d})` : ''}`, kind: 'act' };
  }
}

const KIND_STYLE: Record<string, { dot: string; bg?: string }> = {
  screen: { dot: '#C8C8CE' },
  visit: { dot: '#1A1A1E' },
  act: { dot: '#4C8DF6' },
  cta: { dot: '#F28C28' },
  ai: { dot: '#8A5CF6' },
  auth: { dot: '#1B9B5A', bg: '#E6F4EA' },
};

const fmtGap = (sec: number) => {
  if (sec < 90) return `${Math.max(1, Math.round(sec))}초`;
  const m = Math.round(sec / 60);
  if (m < 90) return `${m}분`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h}시간`;
  return `${Math.round(h / 24)}일`;
};
const tlTime = (iso: string) => iso.replace('T', ' ').slice(5, 19); // 10-22 22:31:51

const PersonTimeline: React.FC<{ target: { user_id?: number; device_id?: string; title: string }; onClose: () => void }> = ({ target, onClose }) => {
  const [d, setD] = React.useState<any>(null);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    setD(null);
    setErr(null);
    const q = target.user_id ? `user_id=${target.user_id}` : `device_id=${encodeURIComponent(target.device_id || '')}`;
    api(`/api/admin/activity/timeline?${q}`).then(setD).catch(e => setErr(e.message));
  }, [target.user_id, target.device_id]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const sm = d?.summary;
  const events: any[] = d?.events || [];
  const signupIdx = d && sm?.signup_at ? events.findIndex(e => e.name === 'signup') : -1;
  const plat = (d?.platforms || []).map((p: string) => TL_PLATFORM[p] || p).join(' · ') || '모름';
  const row = (label: string, val: React.ReactNode) => (
    <div style={{ display: 'flex', gap: 10, fontSize: 13, lineHeight: 1.7 }}>
      <span style={{ width: 92, flexShrink: 0, color: 'var(--ink-500)' }}>{label}</span>
      <span style={{ minWidth: 0, flex: 1 }}>{val}</span>
    </div>
  );
  const dur = sm?.minutes_to_signup;
  const durText = dur == null ? '-' : dur < 1 ? '1분도 안 걸렸어요' : dur < 90 ? `${dur}분 만에` : dur < 60 * 36 ? `${Math.round(dur / 60)}시간 만에` : `${Math.round(dur / 1440)}일 만에`;

  let lastSession = '';
  // PullToRefresh(transform)·sticky 조상 안에서는 position: fixed 가 화면이 아니라 그 조상 기준이 된다 —
  // body 로 옮겨 그린다(Portal).
  return (
    <Portal>
    <div role="dialog" aria-modal="true" onClick={onClose}
         style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()}
           style={{ width: '100%', maxWidth: 720, maxHeight: '92vh', overflowY: 'auto', background: 'var(--surface)',
                    borderRadius: '18px 18px 0 0', padding: '18px 16px 28px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
          <h2 style={{ ...S.h2, margin: 0 }}>{target.title}</h2>
          <button type="button" onClick={onClose} aria-label="닫기"
                  style={{ border: '1px solid var(--line-300)', background: 'var(--surface)', borderRadius: 8, padding: '4px 12px', cursor: 'pointer', fontSize: 13 }}>
            닫기
          </button>
        </div>
        {err && <div style={{ color: '#B3261E', fontSize: 13 }}>{err}</div>}
        {!d && !err && <div style={{ fontSize: 13, color: 'var(--ink-500)' }}>불러오는 중...</div>}
        {d && (
          <>
            <div style={{ background: 'var(--surface-sub)', borderRadius: 12, padding: '12px 14px', margin: '6px 0 14px' }}>
              {d.user && row('계정', <>{d.user.nickname} · {TL_PROVIDER[d.user.provider] || d.user.provider} · {d.user.email || '이메일 없음'}</>)}
              {row('기기', <>{plat}{d.devices?.length ? <span style={{ color: 'var(--ink-500)' }}> (기기 …{d.devices.join(', …')})</span> : null}</>)}
              {row('처음 들어온 때', sm.first_at ? tlTime(sm.first_at) : '-')}
              {sm.signup_at && row('가입한 때', <b>{tlTime(sm.signup_at)} <span style={{ fontWeight: 400, color: 'var(--ink-500)' }}>· 처음 온 뒤 {durText}</span></b>)}
              {row('유입 경로', sm.source || '(직접 / 모름)')}
              {row(d.user ? '가입 전 방문' : '지금까지 방문', `${num(sm.visits_before)}번 · 화면 ${num(sm.screen_views_before)}번`)}
              {sm.top_screens?.length > 0 && row(d.user ? '가입 전 본 화면' : '많이 본 화면',
                sm.top_screens.map(([n, c]: [string, number]) => `${n} ${c}`).join(' · '))}
              {Object.keys(sm.cta_before || {}).length > 0 && row(d.user ? '가입 전 팝업' : '본 팝업', (
                <span>{Object.entries(sm.cta_before).map(([k, v]: [string, any]) =>
                  `${TL_CTA[k] || k}: 뜸 ${v.view} · 누름 ${v.click} · 닫음 ${v.dismiss}`).join(' / ')}</span>
              ))}
              {Object.keys(sm.ai_credits_before || {}).length > 0 && row(d.user ? '가입 전 AI 체험' : 'AI 체험',
                Object.entries(sm.ai_credits_before).map(([k, v]) => `${TL_AI[k] || k} ${v}크레딧`).join(' · '))}
              {sm.fridge_edits_before > 0 && row('비회원 냉장고 편집', `${sm.fridge_edits_before}번`)}
              {row('기록 수', `${num(sm.total_events)}건${d.truncated ? ' (너무 많아 앞부분만)' : ''}`)}
            </div>

            <div style={{ fontSize: 12, color: 'var(--ink-500)', margin: '0 0 8px' }}>
              시간 순서 · 방문이 바뀌면 줄을 띄우고, 30분 넘게 쉰 뒤에는 쉰 시간을 적어요. 색 점: 검정 새 방문 · 회색 화면 · 파랑 행동 · 주황 가입 유도 팝업 · 보라 AI · 초록 가입/로그인.
            </div>
            {events.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink-500)' }}>남은 기록이 없어요.</div>}
            <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {events.map((e, i) => {
                const prevAt = i > 0 ? Date.parse(events[i - 1].at) : null;
                const gap = prevAt != null ? (Date.parse(e.at) - prevAt) / 1000 : 0;
                const info = describeEvent(e);
                const st = KIND_STYLE[info.kind];
                const newVisit = e.name === 'session_start' || (e.session && e.session !== lastSession && lastSession !== '');
                if (e.session) lastSession = e.session;
                const isSignup = e.name === 'signup';
                return (
                  <React.Fragment key={i}>
                    {i === signupIdx && null}
                    {gap >= 1800 && (
                      <li style={{ fontSize: 11.5, color: 'var(--ink-500)', textAlign: 'center', padding: '8px 0' }}>
                        — {fmtGap(gap)} 뒤 —
                      </li>
                    )}
                    {newVisit && gap < 1800 && i > 0 && <li aria-hidden style={{ height: 6 }} />}
                    <li style={{ display: 'flex', gap: 10, alignItems: 'baseline', padding: '3px 6px', borderRadius: 6,
                                 background: st.bg || 'transparent', opacity: signupIdx >= 0 && i < signupIdx ? 1 : 1 }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: st.dot, flexShrink: 0, alignSelf: 'center' }} />
                      <span style={{ width: 104, flexShrink: 0, fontSize: 11.5, color: 'var(--ink-500)', fontVariantNumeric: 'tabular-nums' }}>
                        {tlTime(e.at)}
                      </span>
                      <span style={{ fontSize: 13, minWidth: 0, flex: 1, fontWeight: isSignup ? 700 : 400 }}>
                        {info.text}
                      </span>
                      {e.platform && (
                        <span style={{ fontSize: 10.5, color: 'var(--ink-400, #9A9AA2)', flexShrink: 0 }}>{TL_PLATFORM[e.platform] || e.platform}</span>
                      )}
                    </li>
                    {isSignup && (
                      <li style={{ fontSize: 11.5, color: 'var(--ink-500)', textAlign: 'center', padding: '6px 0 4px' }}>▲ 가입 전 · 가입 후 ▼</li>
                    )}
                  </React.Fragment>
                );
              })}
            </ol>
          </>
        )}
      </div>
    </div>
    </Portal>
  );
};

/**
 * 날짜별 막대그래프 (한 계열).
 *
 * 전에는 막대만 그리고 값은 `title`(마우스 올림)로만 보여 줬다. **폰에는 마우스가
 * 없어서 숫자를 볼 방법이 아예 없었다.** 그래서 세로 눈금과 막대 위 숫자를 둘 다
 * 그린다 — 어느 쪽으로도 읽힌다.
 *
 * 기록이 있는 날만 그리지 않고 **빈 날도 0으로 세운다.** 있는 날만 이으면 뜸했던
 * 기간이 사라져 활발했던 것처럼 보인다.
 */
const DailyBars: React.FC<{ rows: [string, number][]; unit: string }> = ({ rows, unit }) => {
  const [at, setAt] = React.useState<number | null>(null);

  // 날짜별 값을 보기 단위로 접는다. 꺾은선 쪽과 같은 규칙을 쓴다 — 두 그래프가
  // 서로 다른 방식으로 묶으면 같은 화면에서 숫자가 안 맞아 보인다.
  const folded = new Map<string, number>();
  rows.forEach(([date, v]) => {
    const key = bucketOf(date, unit);
    folded.set(key, (folded.get(key) || 0) + v);
  });
  const oldest = rows.length ? rows.map(r => r[0]).sort()[0] : null;
  const buckets = axisBuckets(unit, oldest);
  const values = buckets.map(b => folded.get(b) || 0);
  const total = values.reduce((a, b) => a + b, 0);

  const W = 720, H = 180, padL = 44, padR = 14, padT = 20, padB = 26;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const peak = Math.max(...values, 0);
  const gap = niceStep(Math.max(peak, 1) / 3);
  const top = Math.max(gap, Math.ceil(peak / gap) * gap);
  const ticks: number[] = [];
  for (let t = 0; t <= top + 1e-9; t += gap) ticks.push(t);

  const slot = plotW / buckets.length;
  // 막대 사이에 배경색 틈을 두고, 칸이 적을 때(연도별) 막대가 무한정 뚱뚱해지지
  // 않게 상한을 둔다. 6칸짜리 그래프에서 막대 하나가 100px 이면 그래프가 아니라
  // 색 블록처럼 보인다.
  const barW = Math.min(48, Math.max(6, slot - 6));
  const x = (i: number) => padL + slot * i + slot / 2;
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const labelEvery = Math.ceil(buckets.length / 7);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    setAt(Math.max(0, Math.min(buckets.length - 1, Math.floor((vx - padL) / slot))));
  };

  return (
    <div style={{ position: 'relative' }}>
      <div style={{ fontSize: 12, color: 'var(--ink-500)', marginBottom: 4 }}>
        이 기간 합계 <b style={{ color: '#1A1A1E' }}>{num(total)}</b> 크레딧
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block', touchAction: 'none' }}
        onPointerMove={onMove}
        onPointerLeave={() => setAt(null)}
        role="img"
        aria-label="일별 크레딧"
      >
        {ticks.map(t => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)}
                  stroke="var(--line-200)" strokeWidth={1} />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--ink-500)">
              {num(t)}
            </text>
          </g>
        ))}
        {buckets.map((b, i) => {
          const v = values[i];
          if (!v) return null;
          const h = Math.max(3, padT + plotH - y(v));
          return (
            <rect key={b} x={x(i) - barW / 2} y={y(v)} width={barW} height={h}
                  rx={4} fill="#FFD600" />
          );
        })}
        {/* 막대 위에 숫자. 노란 막대는 배경과 대비가 약해서, 숫자가 없으면
            "몇인지 모르겠다" 가 된다. 0인 날은 적지 않는다(눈만 어지럽다). */}
        {buckets.map((b, i) => (
          values[i] ? (
            <text key={b} x={x(i)} y={y(values[i]) - 6} textAnchor="middle"
                  fontSize={11} fontWeight={700} fill="#1A1A1E">
              {num(values[i])}
            </text>
          ) : null
        ))}
        {buckets.map((b, i) => (
          (i % labelEvery === 0 || i === buckets.length - 1) ? (
            <text key={b} x={x(i)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--ink-500)">
              {tickLabel(b, unit)}
            </text>
          ) : null
        ))}
      </svg>

      {at !== null && (
        <div style={{
          position: 'absolute', top: 18,
          left: `${(x(at) / W) * 100}%`,
          transform: x(at) > W / 2 ? 'translateX(calc(-100% - 8px))' : 'translateX(8px)',
          background: 'var(--surface)', border: '1px solid var(--line-200)', borderRadius: 10,
          boxShadow: '0 6px 18px rgba(0,0,0,.10)', padding: '6px 10px',
          pointerEvents: 'none', fontSize: 12, whiteSpace: 'nowrap', zIndex: 2,
        }}>
          <b>{fullLabel(buckets[at], unit)}</b> · {num(values[at])} 크레딧
        </div>
      )}
    </div>
  );
};

/**
 * 대시보드 전체가 볼 기간.
 *
 * 카드마다 기간이 다르면 숫자를 나란히 놓고 비교할 수가 없다. 한 곳에서 고르고
 * **모든 카드가 같은 기간을 본다.**
 */
const RANGES: { key: string; label: string; days?: number }[] = [
  { key: 'all', label: '전체' },
  { key: '1', label: '오늘', days: 1 },
  { key: '3', label: '최근 3일', days: 3 },
  { key: '7', label: '최근 7일', days: 7 },
  { key: '30', label: '최근 30일', days: 30 },
  { key: 'custom', label: '직접 지정' },
];

export interface StatsFilter {
  range: string;
  from: string;
  to: string;
  excludeMine: boolean;
}

/** 서버에 보낼 질의 문자열. 필터가 없으면 빈 문자열. */
export function filterQuery(f: StatsFilter): string {
  const p = new URLSearchParams();
  if (f.range === 'custom') {
    if (f.from) p.set('from', f.from);
    if (f.to) p.set('to', f.to);
  } else if (f.range !== 'all') {
    p.set('days', f.range);
  }
  const q = p.toString();
  return q ? `?${q}` : '';
}

const StatsBar: React.FC<{
  value: StatsFilter;
  onChange: (f: StatsFilter) => void;
  excludedCount: number;
}> = ({ value, onChange, excludedCount }) => {
  /**
   * 직접 지정한 날짜는 **누르기 전에는 안 걸린다.**
   *
   * 고칠 때마다 바로 질의하면, 시작일만 고른 순간 "그날부터 오늘까지" 로 한 번
   * 조회되고 종료일을 고르면 또 조회된다. 화면이 두 번 깜빡이는데 그 중간 결과는
   * 아무도 원한 적이 없다. 여기 담아 뒀다가 [적용하기] 에서 한 번에 올린다.
   */
  const [draft, setDraft] = React.useState({ from: value.from, to: value.to });
  React.useEffect(() => { setDraft({ from: value.from, to: value.to }); },
                  [value.from, value.to]);
  const dirty = draft.from !== value.from || draft.to !== value.to;

  return (
  // 고정하지 않는다(2026-09-22) — 탭 줄이 상단에 고정되면서 이 기간 카드까지 붙어 있으면 화면을 너무 가린다
  <div style={S.card}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
      {RANGES.map(r => {
        const on = value.range === r.key;
        return (
          <button
            key={r.key}
            type="button"
            onClick={() => onChange({ ...value, range: r.key })}
            style={{
              height: 30, padding: '0 11px', borderRadius: 8,
              border: on ? '1px solid #1A1A1E' : '1px solid var(--line-200)',
              background: on ? '#FFD600' : 'var(--surface)',
              fontSize: 12.5, fontWeight: on ? 700 : 500,
              color: '#1A1A1E', cursor: 'pointer',
            }}
          >
            {r.label}
          </button>
        );
      })}
    </div>

    {value.range === 'custom' && (
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
        {/* 시스템 달력 대신 우리 달력 — 같은 앱에서 날짜 고르는 방법이 둘이면 안 된다 */}
        <DatePickerField value={draft.from}
                         onChange={v => setDraft(d => ({ ...d, from: v }))}
                         placeholder="시작일" style={{ height: 30 }} />
        <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>~</span>
        <DatePickerField value={draft.to}
                         onChange={v => setDraft(d => ({ ...d, to: v }))}
                         placeholder="종료일" style={{ height: 30 }} />
        <button
          type="button"
          disabled={!draft.from && !draft.to}
          onClick={() => onChange({ ...value, from: draft.from, to: draft.to })}
          style={{
            height: 30, padding: '0 12px', borderRadius: 8, border: '1px solid #1A1A1E',
            background: dirty ? '#FFD600' : 'var(--surface)',
            fontSize: 12.5, fontWeight: 700, color: '#1A1A1E',
            cursor: (!draft.from && !draft.to) ? 'default' : 'pointer',
            opacity: (!draft.from && !draft.to) ? 0.45 : 1,
          }}
        >
          적용하기
        </button>
        {dirty && (
          <span style={{ fontSize: 11.5, color: '#B4780A', fontWeight: 600 }}>
            아직 적용 안 됐어요
          </span>
        )}
      </div>
    )}

    {/* 어느 카드가 이 기간을 따르는지 — 카드마다 붙은 표시와 같은 모양으로 보여 준다(2026-10-17). */}
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 10,
                  fontSize: 11.5, color: 'var(--ink-500)', lineHeight: 1.6 }}>
      <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 9999,
                     background: '#FFF3B0', color: '#5C4700', border: '1px solid #EBCB3A' }}>고른 기간</span>
      표시가 붙은 카드만 이 기간으로 바뀌어요.
      <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 9999,
                     background: 'var(--surface-sub)', color: 'var(--ink-500)', border: '1px solid var(--line-200)' }}>기간 무관</span>
      은 늘 같은 구간이에요.
    </div>

    {/* 만든 사람 본인 계정이 여러 개라 통계를 통째로 덮는다. 데이터를 지우지
        않고 **볼 때만** 뺀다 — 지우면 되돌릴 수 없다. */}
    <label style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 10,
                    fontSize: 12.5, color: 'var(--ink-700)', cursor: 'pointer' }}>
      <input
        type="checkbox"
        checked={value.excludeMine}
        onChange={e => onChange({ ...value, excludeMine: e.target.checked })}
        style={{ width: 16, height: 16 }}
      />
      내 활동 빼고 보기
      <span style={{ color: 'var(--ink-500)' }}>
        (사용자 탭에서 표시한 {excludedCount}개 계정)
      </span>
    </label>
  </div>
  );
};

/**
 * 「들어온 기기」를 **겹치지 않는 세 묶음**으로 보여 준다(2026-10-24 사용자 지적: 앱·웹·다운로드 링크·구분 전이 한 줄에
 * 섞여 있어 서로 겹치는지 합이 전체인지 알 수 없었다). 서버는 기기 식별자 하나를 **정확히 한 칸**에만 넣는다:
 *
 *   ① 쿡매치 화면까지 본 기기  = 안드로이드 앱 + 아이폰 앱 + 웹 + 앱·웹 모름(플랫폼을 기록하기 전인 10/12 이전)
 *   ② 다운로드 페이지만 본 기기 = 아이폰 + 안드로이드 + PC 등 (프로필 링크로 설치 안내 페이지만 열고 끝난 브라우저)
 *   ③ 사람 아닌 것            = 개인정보처리방침·약관만 열었거나 링크 미리보기 봇 — 합계에서 **뺀다**
 *
 * 기기 수 ≠ 사람 수: 같은 사람이 브라우저로 다운로드 페이지를 보고(②) 앱을 설치해 열면(①) 브라우저와 앱이 각각 기기
 * 한 대로 잡힌다.
 */
const DeviceBreakdown: React.FC<{ c: Record<string, number>; periodNote?: string; title?: string }> = ({ c, periodNote, title }) => {
  const g = (k: string) => Number(c[k] || 0);
  const app = g('android') + g('ios');
  const web = g('web');
  const unknown = g('unknown');
  const used = app + web + unknown;
  const link = g('link_ios') + g('link_android') + g('link_web');
  const other = g('other');
  const people = used + link;
  const COLOR = { app: '#1A1A1E', web: '#4C8DF6', unknown: '#B8B8C0', link: '#F28C28', other: '#E3E3E8' };
  const seg = (v: number, color: string, label: string) => v > 0 ? (
    <div key={label} title={`${label} ${num(v)}`} style={{ width: `${(v / Math.max(people + other, 1)) * 100}%`, background: color, height: '100%' }} />
  ) : null;
  const dot = (color: string) => <span aria-hidden style={{ width: 9, height: 9, borderRadius: '50%', background: color, flexShrink: 0, display: 'inline-block' }} />;
  const line = (color: string, label: string, v: number, hint?: string) => (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '3px 0', fontSize: 13 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
        {dot(color)}
        <span style={{ minWidth: 0 }}>{label}{hint && <span style={{ color: 'var(--ink-500)', fontSize: 11.5 }}> · {hint}</span>}</span>
      </span>
      <b style={{ fontVariantNumeric: 'tabular-nums' }}>{num(v)}</b>
    </div>
  );
  const box = (title: string, total: number, children: React.ReactNode, note: string, muted?: boolean) => (
    <div style={{ border: '1px solid var(--line-200)', borderRadius: 12, padding: '10px 12px', background: muted ? 'var(--surface-sub)' : 'var(--surface)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 13.5, fontWeight: 700 }}>{title}</span>
        <span style={{ fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{num(total)}</span>
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-500)', margin: '1px 0 6px', lineHeight: 1.5 }}>{note}</div>
      {children}
    </div>
  );
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5, color: 'var(--ink-500)', fontWeight: 600 }}>{title || '들어온 기기 합계 (봇·안내만 뺀 것)'}</span>
        <span style={{ fontSize: 30, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{num(people)}대</span>
        <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>= ① {num(used)} + ② {num(link)} (둘은 겹치지 않아요){periodNote ? ` · ${periodNote}` : ''}</span>
      </div>
      <div role="img" aria-label="기기 구성 비율" style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', background: 'var(--line-200)', margin: '8px 0 10px' }}>
        {seg(app, COLOR.app, '앱')}{seg(web, COLOR.web, '웹')}{seg(unknown, COLOR.unknown, '앱·웹 모름')}{seg(link, COLOR.link, '다운로드 페이지를 본 기기')}{seg(other, COLOR.other, '봇·안내만')}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
        {box('① 쿡매치 안까지 들어온 기기', used, (
          <>
            {line(COLOR.app, '안드로이드 앱', g('android'), '설치하고 열어 본 기기')}
            {line(COLOR.app, '아이폰 앱', g('ios'), '설치하고 열어 본 기기')}
            {line(COLOR.web, '웹(브라우저)', web, '앱이 아니라 브라우저로 봄 · 휴대폰 브라우저도 여기예요')}
            {line(COLOR.unknown, '앱·웹 모름', unknown, '10/12 이전 기록(앱·웹 표시를 시작하기 전이라 구분 못 함)')}
          </>
        ), '쿡매치 안(홈·냉장고요리 등)을 본 기기예요. 다운로드 페이지를 거쳐 왔어도 여기에 들어가요. 앱인지 웹인지는 아래 칸으로 나뉘어요.')}
        {box('② 다운로드 페이지까지만 온 기기', link, (
          <>
            {line(COLOR.link, '아이폰', g('link_ios'))}
            {line(COLOR.link, '안드로이드', g('link_android'), '10/24 전엔 기록이 빠졌어요')}
          </>
        ), '프로필 링크로 설치 안내 페이지는 열었지만, 쿡매치 안에서의 기록은 없는 기기예요. 스토어로 넘어가 설치했을 수도 있어요 — 설치하고 앱을 열면 앱 기기로 따로 ①에 잡혀요(설치만 하고 안 열면 안 보여요).')}
        {box('③ 사람 아닌 것', other, null,
          '개인정보처리방침·약관만 열어 봄(스토어 심사 등), 링크 미리보기 봇, PC 등(아이폰·안드로이드가 아닌 접속)에서 다운로드 페이지만 연 기기(봇 의심). 합계에서 뺐어요.', true)}
      </div>
      {people > 0 && (
        <div style={{ marginTop: 10, border: '1px solid var(--line-200)', borderRadius: 12, padding: '10px 12px', background: 'var(--surface)' }}>
          <div style={{ fontSize: 13.5, fontWeight: 700 }}>기기가 어디까지 왔나</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-500)', margin: '1px 0 8px', lineHeight: 1.5 }}>
            막대가 짧아지는 건 <b>같은 사람이 줄어든 게 아니에요</b>(바로 안으로 들어온 사람도 있어서). 단계 사이의 전환율이 아니라, 기기를 어디까지 왔는지로 나눈 분포예요.
          </div>
          {([
            ['기록된 기기 전체', people, '#B8B8C0', '봇·안내만 뺀 합계'],
            ['쿡매치 안까지 들어온 기기', used, '#4C8DF6', '①'],
            ['그중 앱으로 연 기기', app, '#1A1A1E', '앱·웹을 구분하기 시작한 10/12 이후만 셀 수 있어요'],
          ] as [string, number, string, string][]).map(([label, v, color, hint]) => (
            <div key={label} style={{ marginBottom: 6 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, fontSize: 12.5 }}>
                <span>{label} <span style={{ color: 'var(--ink-500)', fontSize: 11 }}>· {hint}</span></span>
                <b style={{ fontVariantNumeric: 'tabular-nums' }}>{num(v)}</b>
              </div>
              <div style={{ height: 14, background: 'var(--line-200)', borderRadius: 4, overflow: 'hidden' }}>
                <div style={{ width: `${Math.max((v / Math.max(people, 1)) * 100, v > 0 ? 1.5 : 0)}%`, height: '100%', background: color }} />
              </div>
            </div>
          ))}
        </div>
      )}
      {app > 0 && (() => {
        // 앱을 연 기기가 어떤 길로 설치됐는지는 서버가 모른다. 다만 「다운로드 페이지에서 왔을 수 있는 기기」는 모바일(아이폰·안드로이드)
        // 다운로드 페이지 방문 기기 수를 넘을 수 없으므로, 앱을 연 기기에서 그 수를 뺀 만큼은 **최소한** 다른 길(스토어 직접 검색·지인 추천 등)이다.
        // 안드로이드 다운로드 페이지 방문은 2026-10-24 전에 누락돼 이 최소치가 실제보다 높게 나올 수 있다.
        const viaPage = g('link_ios') + g('link_android');
        const maxPage = Math.min(app, viaPage);
        const minOther = app - maxPage;
        return (
          <div style={{ marginTop: 8, border: '1px dashed var(--line-200)', borderRadius: 10, padding: '8px 12px', fontSize: 12, lineHeight: 1.7, background: 'var(--surface-sub)' }}>
            <b>(추정) 앱을 연 기기 {num(app)}대는 어디서 왔을까</b>
            <div>· 다운로드 페이지를 거쳤을 수 있는 기기: <b>최대 {num(maxPage)}대</b> <span style={{ color: 'var(--ink-500)' }}>(휴대폰 다운로드 페이지 방문 기기 수가 상한)</span></div>
            <div>· 스토어 직접 검색·지인 추천 등 다른 길: <b>최소 {num(minOther)}대</b></div>
            <div style={{ color: 'var(--ink-500)', fontSize: 11.5 }}>
              서버는 설치 경로를 모르니 확정이 아니라 범위예요. 안드로이드 다운로드 페이지 방문은 10/24 전에 빠져 있어서, 최소치가 실제보다 높게 나올 수 있어요.
            </div>
          </div>
        );
      })()}
      <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
        <b>①과 ②는 겹치지 않아요.</b> 쿡매치 안까지 들어왔으면 ①, 다운로드 페이지에서 기록이 끝났으면 ②예요. ③은 사람이 아닌 것(약관만 열어 본 심사·미리보기 봇)이고요. ①+②+③ = 전체 {num(people + other)}대.
        다만 <b>기기 수는 사람 수가 아니에요</b> — 같은 사람이 브라우저로 다운로드 페이지를 보고(②) 앱을 설치해 열면(①) 기기가 두 대로 잡혀요. 안드로이드는 다운로드 페이지에서 Play 스토어로 바로 넘어가는데, 그 순간의 기록이 빠지던 문제를 2026-10-24 에 고쳤어요(그 전 안드로이드 다운로드 페이지 방문은 거의 안 잡혔어요).
      </div>
    </div>
  );
};

/**
 * 「게시물」 탭(옛 「릴스」, 2026-10-29 스레드 글·인스타 게시물도 기록) — 올린 날과 그 전후의 신규 기기·가입을 나란히(2026-10-24 사용자 요청: 올린 영상을 계속 알려 줄 테니 누적해서 대시보드에).
 *
 * 한계를 화면에 적어 둔다: 프로필 링크가 하나라 **어느 릴스에서 왔는지는 기록되지 않는다.** 올린 날과 올린 다음 날의
 * 신규 기기·가입을 보여 줄 뿐이라, 같은 날 여러 편이면 편 수로 나눈 몫이다. 원인을 증명하는 표가 아니다.
 */
// 범례 색은 서로 확실히 달라야 한다(막대의 노랑과도 겹치지 않게): 파랑·주황·초록·보라·회색.
// 스레드 글·인스타 게시물도 같은 탭에 기록한다(2026-10-29) — 청록·분홍을 더했다.
const KIND_COLOR: Record<string, string> = { overview: '#1C7ED6', hook: '#E8590C', cooking: '#2F9E44', selfie: '#9C36B5', threads: '#0C8599', ig_post: '#D6336C', other: '#868E96' };

const ReelsTab: React.FC = () => {
  const [data, setData] = React.useState<any>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [excludeMine, setExcludeMine] = React.useState(true);
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const [form, setForm] = React.useState({ posted_on: today, title: '', kind: 'hook', note: '' });
  const [saving, setSaving] = React.useState(false);
  const [sel, setSel] = React.useState<string | null>(null);   // 막대그래프에서 고른 날
  const chartRef = React.useRef<HTMLDivElement>(null);

  const load = React.useCallback(() => {
    api(`/api/admin/reels${excludeMine ? '' : '?keep_excluded=1'}`).then(setData).catch(e => setError(e.message));
  }, [excludeMine]);
  React.useEffect(() => { load(); }, [load]);
  // 막대가 많아 옆으로 밀어 보는 그래프라, 열면 가장 최근(오른쪽 끝)부터 보이게 한다.
  React.useEffect(() => {
    if (chartRef.current) chartRef.current.scrollLeft = chartRef.current.scrollWidth;
  }, [data]);

  const add = async () => {
    if (!form.title.trim()) { setError('제목(내용)을 적어 주세요.'); return; }
    setSaving(true);
    try {
      await api('/api/admin/reels', { method: 'POST', body: JSON.stringify(form) });
      setForm({ ...form, title: '', note: '' });
      setError(null);
      load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };
  const remove = async (id: number, title: string) => {
    if (!window.confirm(`「${title}」 기록을 지울까요?`)) return;
    try {
      await api(`/api/admin/reels/${id}`, { method: 'DELETE' });
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (!data) return <div style={S.card}>{error || '불러오는 중...'}</div>;
  const labels: Record<string, string> = data.kind_labels || {};
  const badge = (kind: string) => (
    <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 7px', borderRadius: 9999, color: '#fff',
                   background: KIND_COLOR[kind] || '#8A8A93', whiteSpace: 'nowrap' }}>{labels[kind] || kind}</span>
  );
  const days: any[] = data.days || [];
  const posts: any[] = [...(data.posts || [])].reverse();
  const maxNew = Math.max(1, ...days.map((d: any) => d.new));
  const BAR_H = 120;
  const selDay = days.find(d => d.date === sel) || days[days.length - 1];
  const md = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;

  return (
    <>
      <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: 'var(--ink-700)', cursor: 'pointer',
                      background: 'var(--surface)', border: '1px solid var(--line-200)', borderRadius: 12, padding: '10px 14px', marginBottom: 12 }}>
        <input type="checkbox" checked={excludeMine} onChange={e => setExcludeMine(e.target.checked)} style={{ width: 16, height: 16 }} />
        내 활동 빼고 보기
        <span style={{ color: 'var(--ink-500)' }}>(사용자 탭에서 표시한 {data.filters?.excluded_users || 0}개 계정)</span>
      </label>

      <div style={S.card}>
        <h2 style={S.h2}>오늘 올렸어요 — 릴스·스레드·인스타 게시물</h2>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <input type="date" value={form.posted_on} onChange={e => setForm({ ...form, posted_on: e.target.value })} style={{ ...S.input, width: 140 }} />
          <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} style={{ ...S.input, width: 150 }}>
            {Object.entries(labels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder={form.kind === 'threads' ? '스레드 글 첫 줄' : '제목·내용'}
                 onKeyDown={e => e.key === 'Enter' && add()} style={{ ...S.input, flex: '1 1 200px' }} />
          <input value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="메모(선택)" style={{ ...S.input, flex: '1 1 140px' }} />
          <button type="button" style={S.primary} disabled={saving} onClick={add}>{saving ? '저장 중' : '추가'}</button>
        </div>
        {error && <div style={{ color: '#B4452B', fontSize: 12, marginTop: 8 }}>{error}</div>}
        <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
          올린 날짜·종류·내용을 적으면 아래 표에 바로 반영돼요. 스레드 글은 종류에서 「스레드 글」을 고르고 첫 줄을 적으면 돼요. <b>어느 글에서 왔는지는 기록되지 않아요</b>(프로필 링크가 하나) —
          올린 날과 그 다음 날의 신규 기기·가입을 나란히 보여 주는 것이고, 같은 날 여러 편이면 편 수로 나눈 몫이에요. 원인을 증명하는 표가 아니에요.
        </div>
      </div>

      {(data.kinds || []).length > 0 && (
        <div style={S.card}>
          <h2 style={S.h2}>종류별 — 1편당 평균</h2>
          <div style={{ fontSize: 12, color: 'var(--ink-700)', marginBottom: 8, lineHeight: 1.6 }}>
            아래 숫자는 모두 <b>1편당 평균</b>이에요(스레드 글도 1편으로 셈). 올린 날과 다음 날, 이틀 동안 늘어난 수를 그 종류 편수로 나눈 값이에요.
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
            {data.kinds.map((k: any) => (
              <div key={k.kind} style={{ background: 'var(--surface-2, #f4f4f2)', borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {badge(k.kind)}<span style={{ fontSize: 11.5, color: 'var(--ink-500)' }}>{k.count}편의 평균</span>
                </div>
                <div style={{ marginTop: 8, fontSize: 11.5, color: 'var(--ink-500)' }}>1편당 새로 들어온 기기</div>
                <div style={{ fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{k.avg_new}<span style={{ fontSize: 12, fontWeight: 600 }}> 대</span></div>
                <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--ink-500)' }}>1편당 회원가입</div>
                <div style={{ fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{k.avg_signups}<span style={{ fontSize: 12, fontWeight: 600 }}> 명</span></div>
                <div style={{ fontSize: 11, color: 'var(--ink-500)', marginTop: 2 }}>
                  {k.avg_signups >= 1 ? `1편에 약 ${k.avg_signups}명` : k.avg_signups > 0 ? `약 ${Math.round(1 / k.avg_signups)}편에 1명 꼴` : '가입한 사람 없음'}
                </div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
            <b>새로 들어온 기기</b> = 쿡매치(앱·웹)에 처음 들어온 폰·브라우저, <b>회원가입</b> = 실제로 가입한 사람이에요.
            같은 날 여러 편이면 나눠 셈해요. 다음 날까지 안 끝난 편은 뺐어요. 표본이 적을수록 우연이 크니 방향만 보세요.
          </div>
        </div>
      )}

      <div style={S.card}>
        <h2 style={S.h2}>올린 게시물 {posts.length}개</h2>
        <div className="adm-scroll">
          <table style={{ width: '100%', minWidth: 560 }}>
            <thead>
              <tr>
                <th style={S.th}>날짜</th><th style={S.th}>종류</th><th style={S.th}>내용</th>
                <th style={{ ...S.th, textAlign: 'right' }}>이틀간 새 기기(대)</th><th style={{ ...S.th, textAlign: 'right' }}>이틀간 가입(명)</th><th style={S.th} />
              </tr>
            </thead>
            <tbody>
              {posts.map(p => (
                <tr key={p.id} title={p.note || undefined}>
                  <td style={S.td}>{p.posted_on.slice(5).replace('-', '/')}</td>
                  <td style={S.td}>{badge(p.kind)}</td>
                  <td style={{ ...S.td, whiteSpace: 'normal', minWidth: 160 }}>
                    {p.title}{p.note && <div style={{ fontSize: 11, color: 'var(--ink-500)' }}>{p.note}</div>}
                  </td>
                  <td style={{ ...S.td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {p.window_new}{p.same_day_posts > 1 && <span style={{ color: 'var(--ink-500)' }}> (÷{p.same_day_posts}={p.share_new})</span>}
                    {p.window_open && <span style={{ color: 'var(--ink-500)' }}> 집계 중</span>}
                  </td>
                  <td style={{ ...S.td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{p.window_signups}</td>
                  <td style={S.td}>
                    <button type="button" style={{ ...S.btn, height: 26, padding: '0 8px', fontSize: 11 }} onClick={() => remove(p.id, p.title)}>삭제</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div style={S.card}>
        <h2 style={S.h2}>날짜별 — 막대를 누르면 그날 내용이 아래에 나와요</h2>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--ink-500)', marginBottom: 8, alignItems: 'center' }}>
          <span><span style={{ display: 'inline-block', width: 10, height: 10, background: '#FFD600', borderRadius: 2, marginRight: 4 }} />막대 = 그날 새로 들어온 기기(대)</span>
          <span><span style={{ display: 'inline-block', background: '#1A1A1E', color: '#fff', fontSize: 10, fontWeight: 700, borderRadius: 4, padding: '0 4px', marginRight: 4 }}>2</span>검은 칸 = 그날 가입한 사람(명)</span>
          <span>색 점 = 그날 올린 게시물</span>
          {Object.entries(labels).map(([k, v]) => (
            <span key={k}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 9999, background: KIND_COLOR[k] || '#8A8A93', marginRight: 3 }} />{v}</span>
          ))}
        </div>
        <div ref={chartRef} style={{ overflowX: 'auto', paddingBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 3, minWidth: days.length * 25 }}>
            {days.map((d: any, i: number) => {
              const h = Math.max(d.new ? 3 : 1, Math.round((d.new / maxNew) * BAR_H));
              const on = !!selDay && selDay.date === d.date;
              const first = i === 0 || d.date.slice(8) === '01';
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => setSel(d.date)}
                  aria-label={`${md(d.date)} 신규 기기 ${d.new}대 가입 ${d.signups}명 게시물 ${d.posts.length}개`}
                  style={{ width: 22, flexShrink: 0, border: 'none', cursor: 'pointer', padding: '0 0 4px', borderRadius: 6,
                           background: on ? 'var(--surface-sub)' : 'transparent', display: 'flex', flexDirection: 'column', alignItems: 'center' }}
                >
                  <span style={{ fontSize: 10, height: 14, fontVariantNumeric: 'tabular-nums', color: 'var(--ink-700)' }}>{d.new || ''}</span>
                  <div style={{ height: BAR_H, display: 'flex', alignItems: 'flex-end' }}>
                    <div style={{ width: 14, height: h, background: '#FFD600', borderRadius: '3px 3px 0 0', opacity: d.new ? 1 : 0.35 }} />
                  </div>
                  <span style={{ fontSize: first ? 8.5 : 9.5, marginTop: 3, whiteSpace: 'nowrap', color: 'var(--ink-500)', fontWeight: on ? 700 : 400 }}>
                    {first ? md(d.date) : d.date.slice(8)}
                  </span>
                  <div style={{ height: 17, marginTop: 2, display: 'flex', alignItems: 'center' }}>
                    {d.signups > 0 && (
                      <span style={{ background: '#1A1A1E', color: '#fff', fontSize: 10, fontWeight: 700, borderRadius: 4, padding: '0 4px', minWidth: 14, textAlign: 'center' }}>{d.signups}</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, minHeight: 12 }}>
                    {d.kinds.slice(0, 4).map((k: string, j: number) => (
                      <span key={j} style={{ width: 8, height: 8, borderRadius: 9999, background: KIND_COLOR[k] || '#8A8A93' }} />
                    ))}
                    {d.kinds.length > 4 && <span style={{ fontSize: 9, color: 'var(--ink-500)' }}>+{d.kinds.length - 4}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
        {selDay && (
          <div style={{ marginTop: 10, background: 'var(--surface-sub)', borderRadius: 10, padding: '10px 12px', fontSize: 12.5, lineHeight: 1.7 }}>
            <b>{md(selDay.date)}</b> · 새로 들어온 기기 <b>{selDay.new}대</b>(그중 인스타 표시 {selDay.ig}대 · 스레드 표시 {selDay.th || 0}대) · 다운로드 화면 본 기기 {selDay.downloads}대 · 회원가입 <b>{selDay.signups}명</b>
            {selDay.posts.length > 0 ? (
              <div style={{ marginTop: 4 }}>
                {selDay.posts.map((t: string, i: number) => (
                  <div key={i} style={{ display: 'flex', gap: 5, alignItems: 'baseline' }}>{badge(selDay.kinds[i])}<span>{t}</span></div>
                ))}
              </div>
            ) : (
              <div style={{ color: 'var(--ink-500)' }}>이날 올린 게시물 없음</div>
            )}
          </div>
        )}
        <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
          「인스타 표시」·「스레드 표시」는 그날 새로 들어온 기기 중 프로필 링크 꼬리표(<code>?utm_source=instagram</code> / <code>threads</code>)가 붙어 온 기기예요. 꼬리표를 안 붙이면 못 잡아요. 그래프는 처음 올린 날 전날부터 오늘까지예요.
        </div>
      </div>
    </>
  );
};

/**
 * 「몇 번 들어왔나」 — N번 이상 들어온 기기 막대(2026-10-25 사용자 요청: 회원가입 기준이 아니라 **기기** 기준).
 *
 * 서버가 기기마다 방문(=세션: 30분 넘게 쉬었다 다시 오면 새 방문) 횟수를 센 분포(`visit_hist`: 1..10, 10은 10번 이상)를 준다.
 * 사람이 아닌 기기(③)는 빼고, 「내 활동 빼고 보기」와 대시보드의 기간을 그대로 따른다(같은 `act` 응답).
 * 같은 기기 집단 안의 비율이라 「전체 기기 중 N번 이상 비율」은 읽어도 된다(단계 사이 전환율이 아니다).
 */
const RevisitBars: React.FC<{ hist?: Record<string, number>; dayHist?: Record<string, number>; mode?: 'period' | 'fixed'; note?: string }> = ({ hist, dayHist, mode = 'fixed', note }) => {
  // 두 가지로 센다: ① 방문 횟수(30분 넘게 쉬었다 오면 새 방문, 하루에 여러 번도 각각) ② 며칠에 걸쳐(하루에 몇 번을 열든 하루).
  const group = (title: string, sub: string, h: Record<string, number>, unit: '번' | '일') => {
    const total = Object.values(h).reduce((a, n) => a + Number(n || 0), 0);
    // 「N번 이상」 누적: N 이상인 칸을 모두 더한다.
    const atLeast = (n: number) => Object.entries(h).reduce((a, [k, v]) => a + (Number(k) >= n ? Number(v || 0) : 0), 0);
    const rows = Array.from({ length: 10 }, (_, i) => i + 1).map(n => ({ n, v: atLeast(n) }));
    return (
      <div style={{ marginTop: 10 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700 }}>{title}</div>
        <div style={{ fontSize: 11.5, color: 'var(--ink-500)', margin: '1px 0 6px', lineHeight: 1.5 }}>{sub}</div>
        {total === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--ink-500)' }}>이 기간에는 기록이 없어요.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {rows.map(({ n, v }) => (
              <div key={n} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ width: 66, fontSize: 12, fontWeight: 600, flexShrink: 0 }}>{n === 1 ? `전체(1${unit}+)` : `${n}${unit} 이상`}</div>
                <div style={{ flex: 1, minWidth: 0, height: 16, background: 'var(--line-200)', borderRadius: 4, overflow: 'hidden' }}>
                  <div style={{ width: `${(v / total) * 100}%`, minWidth: v > 0 ? 3 : 0, height: '100%', background: unit === '번' ? '#FFD600' : '#4C8DF6' }} />
                </div>
                <div style={{ width: 84, textAlign: 'right', fontSize: 12, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                  <b>{num(v)}</b>대 · {Math.round((v / total) * 100)}%
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };
  const total = Object.values(hist || {}).reduce((a, n) => a + Number(n || 0), 0);
  return (
    <div style={S.card}>
      <h2 style={S.h2}>얼마나 자주 들어왔나 — N번·N일 이상 들어온 기기</h2>
      <Range mode={mode}>{note || '기기 기준(회원가입 기준 아님) · 사람 아닌 것 제외'}</Range>
      {group('① 방문 횟수 — N번 이상 들어온 기기', '앱·웹을 열어 쓰다가 30분 넘게 쉬었다 다시 들어오면 새 방문이에요. 같은 날 두 번 들어와도 두 번.', hist || {}, '번')}
      {group('② 며칠에 걸쳐 — N일 이상 들어온 기기', '하루에 몇 번을 열든 그날은 하루로 세요. 며칠에 걸쳐 돌아왔는지(다시 찾아온 기기)를 보는 쪽이에요.', dayHist || {}, '일')}
      <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 10, lineHeight: 1.6 }}>
        퍼센트는 <b>그 기간에 기록된 기기 전체</b> 중 비율이에요(전체 {num(total)}대). 같은 사람이 폰·PC 로 들어오면 두 기기, 앱을 지웠다 다시 깔면 새 기기로 세요. 로그인하지 않은 기기도 포함해요.
      </div>
    </div>
  );
};

/** 「어디서 들어왔나」 표의 유입 이름(utm_source)을 사람 말로 풀어 준다(2026-10-29 사용자: 이름만 봐서는 어디서 온 건지 모르겠다).
 *  내가 붙인 꼬리표는 이름 규칙으로, 꼬리표가 없을 땐 앱이 대신 적어 둔 「온 사이트 주소」로 푼다. */
const SOURCE_GUIDE: { tag: string; means: string; link?: string }[] = [
  { tag: 'portfolio_web', means: '포트폴리오의 「웹에서 바로 써보기」 버튼', link: '/?utm_source=portfolio_web' },
  { tag: 'portfolio_app', means: '포트폴리오의 「앱 다운로드」 버튼', link: '/download?utm_source=portfolio_app' },
  { tag: 'resume_web', means: '이력서의 웹 링크', link: '/?utm_source=resume_web' },
  { tag: 'resume_app', means: '이력서의 앱 다운로드 링크', link: '/download?utm_source=resume_app' },
  { tag: 'ig_profile_main', means: '인스타 본계정 프로필의 링크', link: '/download?utm_source=ig_profile_main' },
  { tag: 'ig_profile_cookmatch', means: '인스타 쿡매치 계정 프로필의 링크', link: '/download?utm_source=ig_profile_cookmatch' },
  { tag: 'ig_profile_ddong', means: '인스타 똥글이 계정 프로필의 링크', link: '/download?utm_source=ig_profile_ddong' },
  { tag: 'ig_profile', means: '계정 구분 없이 붙였던 인스타 프로필 링크(세 계정이 섞여 있어요)', link: '/download?utm_source=ig_profile' },
  { tag: 'threads', means: '스레드 글에 붙인 링크', link: '/?utm_source=threads' },
  { tag: 'instagram', means: '인스타그램 릴스·스토리·게시물 글에 붙인 링크', link: '/?utm_source=instagram' },
  { tag: 'recipe_pdf_shrimp_alioolio', means: '레시피 PDF(새우 알리오올리오) 맨 아래 「여기를 누르면 쿡매치 받기」. 레시피마다 recipe_pdf_요리이름', link: '/download?utm_source=recipe_pdf_shrimp_alioolio&utm_medium=pdf&utm_campaign=recipe_pdf' },
];

function sourceLabel(src: string): string {
  const t = (src || '').toLowerCase();
  if (t === '(직접)') return '꼬리표 없음 — 주소 직접 입력·북마크·홈 화면 아이콘, 또는 출처를 안 알려주는 링크(PDF·메신저 등)';
  const kind = t.endsWith('_web') ? ' · 웹 첫 화면' : t.endsWith('_app') ? ' · 앱 다운로드 페이지' : '';
  if (t.startsWith('portfolio')) return '포트폴리오에서 온 방문' + kind;
  if (t.startsWith('resume')) return '이력서에서 온 방문' + kind;
  if (t === 'ig_profile') return '인스타그램 프로필 링크 — 계정 구분 없이 붙인 것(본계정·쿡매치·똥글이가 섞임)';
  if (t === 'ig') return '인스타그램 꼬리표(ig) — 어느 링크인지까지는 구분 안 됨';
  if (t === 'ig_profile_main') return '인스타 본계정 프로필 링크';
  if (t === 'ig_profile_cookmatch') return '인스타 쿡매치 계정 프로필 링크';
  if (t === 'ig_profile_ddong') return '인스타 똥글이 계정 프로필 링크';
  if (t.startsWith('recipe_pdf')) return '레시피 PDF의 「쿡매치 받기」 링크' + (t.length > 11 ? ` (${t.slice(11)})` : '');
  if (t === 'ig_ad') return '인스타그램 광고';
  if (t.startsWith('ig_') || t.startsWith('instagram')) return '인스타그램 글에 붙인 링크';
  if (t.startsWith('threads')) return '스레드 글에 붙인 링크';
  if (t.includes('.')) {
    // 꼬리표가 없어서 앱이 「어느 사이트에서 왔나」 로 대신 적은 것
    if (t.includes('instagram')) return '꼬리표 없음 — 인스타그램에서 눌러 들어옴';
    if (t.includes('threads')) return '꼬리표 없음 — 스레드에서 눌러 들어옴';
    if (/google|naver|daum|bing/.test(t)) return '꼬리표 없음 — 검색해서 들어옴';
    if (t.includes('vercel.app')) return '꼬리표 없음 — 쿡매치 다른 페이지에서 이어짐';
    return '꼬리표 없음 — 이 사이트의 링크를 눌러 들어옴';
  }
  return '';
}

/** 같은 곳에서 온 유입 이름들을 한 묶음으로(2026-10-29 사용자: 인스타 꼬리표는 계정마다 다른데 하위로 구분돼야 한다).
 *  인스타그램 아래에 프로필(본계정·쿡매치·똥글이)·릴스·꼬리표 없이 인스타에서 눌러 들어온 것이 한 단계 아래로 들어간다. */
function sourceFamily(src: string): string | null {
  const t = (src || '').toLowerCase();
  if (t === '(직접)') return null;
  if (t.startsWith('portfolio')) return '포트폴리오';
  if (t.startsWith('resume')) return '이력서';
  if (t === 'ig' || t.startsWith('ig_') || t.startsWith('instagram') || t.includes('instagram.')) return '인스타그램';
  if (t.startsWith('threads') || t.includes('threads.')) return '스레드';
  return null;
}

/** 묶음이 2줄 이상이면 합계 줄(_group) + 아래 줄(_depth=1)로 펼쳐 준다. 방문·재료·가입 수는 합산(방문은 줄마다 겹치지 않는다). */
function groupSources(rows: any[]): any[] {
  const fam = new Map<string, any[]>();
  const order: { key: string; sessions: number; rows: any[]; name?: string }[] = [];
  for (const r of rows) {
    const f = sourceFamily(r.source);
    if (!f) { order.push({ key: r.source, sessions: r.sessions || 0, rows: [r] }); continue; }
    if (!fam.has(f)) fam.set(f, []);
    fam.get(f)!.push(r);
  }
  fam.forEach((members, name) => {
    if (members.length < 2) {
      order.push({ key: members[0].source, sessions: members[0].sessions || 0, rows: members });
      return;
    }
    const sum = (k: string) => members.reduce((a, m) => a + (m[k] || 0), 0);
    const firsts = members.map(m => m.first_at).filter(Boolean).sort();
    const lasts = members.map(m => m.last_at).filter(Boolean).sort();
    const head = {
      source: name, _group: true, _n: members.length,
      sessions: sum('sessions'), people: sum('people'), views: sum('views'),
      added: sum('added'), ai: sum('ai'), signups: sum('signups'), coupang: sum('coupang'),
      landing: '', first_at: firsts[0] || null, last_at: lasts[lasts.length - 1] || null,
    };
    const kids = [...members].sort((a, b) => (b.sessions || 0) - (a.sessions || 0)).map(m => ({ ...m, _depth: 1 }));
    order.push({ key: name, sessions: head.sessions, rows: [head, ...kids] });
  });
  order.sort((a, b) => b.sessions - a.sessions);
  return order.flatMap(o => o.rows);
}

/** 탭 맨 위 한 줄 — 요약과 대시보드가 같은 카드를 일부 같이 쓰므로, 이 탭을 무엇에 쓰는지 먼저 적어 둔다(2026-10-29 사용자: 두 탭의 역할이 분명치 않음. 항목은 하나도 빼지 않는 조건). */
const TabRole: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div style={{ margin: '0 2px 10px', fontSize: 12.5, lineHeight: 1.6, color: 'var(--ink-700)' }}>
    <b>{title}</b> <span style={{ color: 'var(--ink-500)' }}>{children}</span>
  </div>
);

/**
 * 「이 기간에 들어온 기기 = 새로 들어온 + 다시 들어온」 박스(2026-10-29 사용자 지적: 오늘인데 퍼널 「들어온 사람」 12 vs 「새로 들어온 기기」 3).
 * 들어온 기기 = 그 기간에 기록이 있는 기기(퍼널 맨 앞 칸과 같은 숫자). 사람 아닌 기기(링크 미리보기 봇 등)는 따로 보여 준다.
 * 대시보드와 요약 탭이 함께 쓴다.
 */
const PeriodDevicesBox: React.FC<{ pd?: { active: number; new: number; returning: number; non_person?: number; review?: number }; ranged: boolean; showFunnelNote?: boolean }> = ({ pd, ranged, showFunnelNote }) => {
  if (!pd) return null;
  return (
    <div style={{ margin: '0 0 12px', padding: '10px 12px', borderRadius: 12, background: 'var(--surface-sub)', border: '1px solid var(--line-200)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5, color: 'var(--ink-500)', fontWeight: 600 }}>{ranged ? '이 기간에 들어온 기기' : '들어온 기기'}(사람, 기록이 있는 기기)</span>
        <span style={{ fontSize: 30, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{num(pd.active)}대</span>
      </div>
      <div style={{ fontSize: 13, marginTop: 2 }}>
        = <b>새로 들어온 {num(pd.new)}대</b> <span style={{ color: 'var(--ink-500)' }}>(처음 기록된 기기)</span>
        {' + '}<b>다시 들어온 {num(pd.returning)}대</b> <span style={{ color: 'var(--ink-500)' }}>(예전에 온 적 있는 기기)</span>
      </div>
      {(pd.review ?? 0) > 0 && (
        <div style={{ fontSize: 12, marginTop: 4, color: 'var(--ink-700)' }}>
          <b>심사·테스트 기기 {num(pd.review ?? 0)}대</b>는 뺐어요(스토어 심사 기기, 비공개 테스트 기기, 우리 점검용).
        </div>
      )}
      {(pd.non_person ?? 0) > 0 && (
        <div style={{ fontSize: 12, marginTop: 4, color: 'var(--ink-700)' }}>
          이 밖에 <b>사람 아닌 기기 {num(pd.non_person ?? 0)}대</b>가 더 기록됐어요(링크 미리보기 봇·약관만 열어 본 기기 등) — 위 숫자와 퍼널에서는 뺐어요.
        </div>
      )}
      {showFunnelNote && (
        <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 4, lineHeight: 1.5 }}>
          아래 「어디까지 오고 어디서 멈추나」의 「들어온 사람」이 이 숫자예요. 아래 칸들은 이 중 <b>새로 들어온 기기</b>만 나눠 보여 줘요.
        </div>
      )}
    </div>
  );
};

/**
 * 「요약」 탭 — 기간과 상관없이 지금까지의 전반적인 숫자만 카드로(2026-10-24 사용자 요청: 일자별 분석은 대시보드 탭에 두고,
 * 전체 누적은 따로 한눈에 보게).
 */
const Overview: React.FC = () => {
  const [summary, setSummary] = React.useState<any>(null);
  const [data, setData] = React.useState<any>(null);
  const [error, setError] = React.useState<string | null>(null);
  // 「내 활동 빼고 보기」 — 대시보드 탭과 **같은 규칙**: 켜 두면(기본) 사용자 탭에서 표시한 내 계정·기기를 빼고, 끄면 `keep_excluded=1`.
  const [excludeMine, setExcludeMine] = React.useState(true);
  React.useEffect(() => {
    const q = excludeMine ? '' : '?keep_excluded=1';
    setSummary(null);
    setData(null);
    api(`/api/admin/summary${q}`).then(setSummary).catch(e => setError(e.message));
    api(`/api/admin/dashboard${q}`).then(setData).catch(() => {});
  }, [excludeMine]);
  if (error) return <div style={S.card}>{error}</div>;
  // 위·아래 카드와 간격을 둔 카드 안에 둔다(2026-10-29 사용자: 이 줄이 너무 붙어 있음).
  const mineToggle = (
    <div style={S.card}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: 'var(--ink-700)', cursor: 'pointer' }}>
        <input type="checkbox" checked={excludeMine} onChange={e => setExcludeMine(e.target.checked)} style={{ width: 16, height: 16 }} />
        내 활동 빼고 보기
        <span style={{ color: 'var(--ink-500)' }}>
          (사용자 탭에서 표시한 {(summary?.filters?.excluded_users ?? data?.filters?.excluded_users) || 0}개 계정)
        </span>
      </label>
    </div>
  );
  const head = (
    <TabRole title="요약 — 지금 어떤 상황인지 한눈에.">
      오늘·어제·최근 7일·전체를 나란히 보고, 회원 현황을 봐요. 기간을 골라 보는 기기 구성·재방문·퍼널·추이 같은 분석은 「대시보드」에서 해요(같은 숫자는 두 탭이 똑같이 나와요).
    </TabRole>
  );
  if (!summary) return <>{head}{mineToggle}<div style={S.card}>불러오는 중...</div></>;

  const periods: any[] = summary.periods || [];
  const U = data?.users || {};
  const mineNote = excludeMine ? '내 계정·기기 제외' : '내 계정·기기 포함';
  const th: React.CSSProperties = { ...S.th, textAlign: 'right', padding: '8px 4px', fontSize: 10.5 };
  const rowLabel = (text: string, sub?: string, indent?: boolean) => (
    <td style={{ ...S.td, whiteSpace: 'normal', paddingLeft: indent ? 14 : 4, paddingRight: 4, fontSize: indent ? 12 : 13, color: indent ? 'var(--ink-700)' : undefined, fontWeight: indent ? 400 : 700 }}>
      {text}{sub && <div style={{ fontSize: 10.5, color: 'var(--ink-500)', fontWeight: 400 }}>{sub}</div>}
    </td>
  );
  const cell = (v: number, strong?: boolean, sub?: string) => (
    <td style={{ ...S.td, textAlign: 'right', padding: '9px 4px', fontVariantNumeric: 'tabular-nums', fontWeight: strong ? 800 : 500, fontSize: strong ? 15 : 13 }}>
      {num(v)}{sub && <div style={{ fontSize: 10, color: 'var(--ink-500)', fontWeight: 400 }}>{sub}</div>}
    </td>
  );
  const row = (label: string, key: string, opts: { strong?: boolean; indent?: boolean; sub?: string } = {}) => (
    <tr key={label}>
      {rowLabel(label, opts.sub, opts.indent)}
      {periods.map(p => cell(p[key] || 0, opts.strong, key === 'new' && p.key === 'week' ? `하루 평균 ${((p.new || 0) / 7).toFixed(1)}` : undefined))}
    </tr>
  );

  return (
    <>
      {head}
      {mineToggle}
      <div style={S.card}>
        <h2 style={S.h2}>앱 사용자 — 오늘·어제·최근 7일·전체</h2>
        <Range mode="fixed">기기 기준(심사용·사람 아닌 것 제외) · {mineNote} · 기간을 바꿔 자세히 보려면 「대시보드」 탭</Range>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
            <colgroup><col style={{ width: '34%' }} /><col style={{ width: '15%' }} /><col style={{ width: '15%' }} /><col style={{ width: '18%' }} /><col style={{ width: '18%' }} /></colgroup>
            <thead>
              <tr>
                <th style={{ ...S.th, padding: '8px 10px' }} />
                {periods.map(p => <th key={p.key} style={th}>{p.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {row('앱 사용자', 'app', { strong: true, sub: '설치해서 열어 본 사람' })}
              {row('└ 처음 온', 'app_new', { indent: true })}
              {row('└ 다시 온', 'app_returning', { indent: true })}
              {row('들어온 기기', 'active', { strong: true, sub: '앱 + 웹 + 다운로드 페이지' })}
              {row('└ 새로 들어온', 'new', { indent: true, sub: '처음 기록된 기기' })}
              {row('└ 다시 들어온', 'returning', { indent: true, sub: '예전에도 온 기기' })}
              {row('심사·테스트 기기', 'review', { sub: '스토어 심사 등(위에서 뺌)' })}
              {row('사람 아닌 기기', 'non_person', { sub: '봇 등(위에서 뺌)' })}
              {row('신규 가입', 'signups', { strong: true, sub: '그 기간 가입 계정' })}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
          <b>앱 사용자</b>가 제일 믿을 만한 숫자예요. 들어온 기기에는 웹을 스쳐 간 접속도 섞여 있어요. 앱·웹 구분은 10/12부터라 그 전 앱 사용자는 「들어온 기기」에만 있어요.
        </div>
      </div>

      <div style={S.card}>
        <h2 style={S.h2}>회원</h2>
        <Range mode="fixed">전체 누적 · {excludeMine ? '내 계정 제외' : '내 계정 포함'}</Range>
        {data ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <StatTile title="현재 회원" value={U.active ?? 0} sub="탈퇴하지 않은 계정" />
            <StatTile title="누적 가입" value={U.total ?? 0} sub="탈퇴 포함" />
            <StatTile title="탈퇴" value={U.deleted ?? 0} />
            <StatTile title="식구 그룹 소속" value={U.in_household ?? 0} />
          </div>
        ) : <div style={{ fontSize: 13, color: 'var(--ink-500)' }}>불러오는 중...</div>}
      </div>
    </>
  );
};

const Dashboard: React.FC = () => {
  const [data, setData] = React.useState<any>(null);
  const [act, setAct] = React.useState<any>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<StatsFilter>({
    range: 'all', from: '', to: '', excludeMine: true,
  });
  // 추이 그래프 보기. 기본은 일자별 — 어제 뭘 했는지가 가장 자주 궁금하다.
  const [unit, setUnit] = React.useState<string>('day');
  const [metric, setMetric] = React.useState<'views' | 'exits'>('views');
  // 크레딧 그래프는 화면 추이와 **따로** 고른다. 둘을 한 상태로 묶으면
  // 한쪽을 월별로 보려다 다른 쪽까지 바뀌어 비교하던 걸 놓친다.
  const [creditUnit, setCreditUnit] = React.useState<string>('day');
  // 사람·기기를 눌렀을 때 뜨는 시간 순 행동 기록(2026-10-23). 훅이라 아래 early return 보다 위에 둔다.
  const [timeline, setTimeline] = React.useState<{ user_id?: number; device_id?: string; title: string } | null>(null);

  React.useEffect(() => {
    // 기간을 바꾸면 두 요청을 **함께** 다시 보낸다. 하나만 갱신하면 같은 화면에
    // 서로 다른 기간의 숫자가 섞인다.
    const q = filterQuery(filter);
    const mine = filter.excludeMine ? '' : (q ? '&keep_excluded=1' : '?keep_excluded=1');
    setData(null);
    api(`/api/admin/dashboard${q}${mine}`).then(setData).catch(e => setError(e.message));
    api(`/api/admin/activity${q}${mine}`).then(setAct).catch(() => {});
  }, [filter]);

  if (error) return <div style={S.card}>{error}</div>;
  if (!data) return <div style={S.card}>불러오는 중...</div>;

  const P = data.periods || {};
  const AP = (act && act.periods) || {};
  // 노란 「고른 기간 · …」 표시에 들어갈 이름
  const periodLabel = filter.range === 'custom'
    ? `${filter.from ? filter.from.slice(5).replace('-', '/') : '처음'} ~ ${filter.to ? filter.to.slice(5).replace('-', '/') : '오늘'}`
    : (RANGES.find(r => r.key === filter.range)?.label || '전체');

  const daily: any[] = data.usage_daily || [];
  const byDate = new Map<string, number>();
  daily.forEach(d => byDate.set(d.date, (byDate.get(d.date) || 0) + d.credits));
  // DailyBars 가 빈 날을 0으로 채우므로 여기서는 자르지 않고 그대로 넘긴다.
  const recent: [string, number][] = [...byDate.entries()];

  return (
    <PeriodContext.Provider value={periodLabel}>
      {timeline && <PersonTimeline target={timeline} onClose={() => setTimeline(null)} />}
      {/* 전체 누적 기기 카드는 「요약」 탭으로 옮겼다(2026-10-24). 이 탭은 날짜를 고르는 분석만 둔다. */}
      <TabRole title="대시보드 — 기간을 골라 왜 그런지 파고드는 분석.">
        기기 구성(①②③)·몇 번/며칠 들어왔나·일자별 표·퍼널(어디서 멈추나)·화면 추이·크레딧·사람별 활동을 봐요. 「전체」를 고르면 처음부터 지금까지예요. 오늘·어제·최근 7일을 한 줄로 비교하는 건 「요약」이 더 빨라요(같은 숫자는 두 탭이 똑같이 나와요).
      </TabRole>

      <StatsBar
        value={filter}
        onChange={setFilter}
        excludedCount={(act?.filters?.excluded_users ?? data?.filters?.excluded_users) || 0}
      />

      {act && (
        <>
          {act.today_kst && (
            <div style={S.card}>
              {/* 이름 변천(2026-10-17): 「새로 들어온 기기」 → 「앱 다운로드」(찾기 쉽게) → 다시 「새로 들어온 기기」.
                  「앱 다운로드 누적 286」 이 스토어 다운로드 286회처럼 읽혔는데, 실제론 웹 첫 방문 브라우저와
                  앱·웹 구분 전 기기까지 섞인 숫자였다. 앱과 웹을 따로 보이고 이름에 무엇을 세는지 적는다. */}
              <h2 style={S.h2}>새로 들어온 기기 — 고른 기간 <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-500)' }}>(그 기간에 처음 기록된 기기)</span></h2>
              <Range mode="period">
                {act.filters?.ranged
                  ? `위에서 고른 「${periodLabel}」 에 서버에 처음 기록된 기기만 · 내 계정·기기 제외`
                  : '「전체」 = 서버에 처음 기록된 날부터 지금까지(「요약」 탭 누적과 같아요, 날짜별 표는 최근 31일까지) · 내 계정·기기 제외'}
              </Range>
              {(() => {
                // 맨 위의 기간 설정을 그대로 따른다(기간을 안 골랐으면 최근 7일).
                // 앱스토어·플레이스토어의 다운로드 수는 이 서버가 모른다(두 스토어가 하루 이틀 늦게 알려 준다).
                // 서버가 아는 건 앱을 처음 열어 기록이 남은 기기뿐 — 광고로 설치해서 처음 열어 본 사람에 가장 가까운 숫자.
                const nd: { date: string; platform: string; n: number }[] = act.new_devices || [];
                const today: string = act.today_kst;
                const shift = (base: string, offset: number) => {
                  const d = new Date(base + 'T12:00:00Z');
                  d.setUTCDate(d.getUTCDate() + offset);
                  return d.toISOString().slice(0, 10);
                };
                const ranged = !!act.filters?.ranged;
                const to: string = ranged && act.filters?.to ? String(act.filters.to).slice(0, 10) : today;
                // 「전체」(기간을 안 골랐을 때)는 처음 기록된 날부터 오늘까지. 예전엔 최근 7일만 합쳐서 요약 탭 누적과 숫자가 달랐다.
                const firstSeen = nd.length ? nd.reduce((a, r) => (r.date < a ? r.date : a), nd[0].date) : shift(to, -6);
                const from: string = ranged && act.filters?.from ? String(act.filters.from).slice(0, 10) : firstSeen;
                const all: string[] = [];
                for (let d = to; d >= from && all.length < 400; d = shift(d, -1)) all.push(d);
                const MAX_ROWS = 31;
                const days = all.slice(0, MAX_ROWS);
                const on = (date: string, plat?: string) =>
                  nd.filter((r) => r.date === date && (!plat ? r.platform !== 'other' /* 합계엔 봇·안내만 기기를 넣지 않는다 */ : plat === 'link' ? r.platform.startsWith('link_') : r.platform === plat)).reduce((a, r) => a + r.n, 0);
                const sumOf = (list: string[], plat?: string) => list.reduce((a, d) => a + on(d, plat), 0);
                const total = sumOf(all);
                const label = (d: string) =>
                  d === today ? '오늘' : d === shift(today, -1) ? '어제' : d.slice(5).replace('-', '/');
                const tile = (title: string, value: string | number, sub?: string) => (
                  <div style={{ flex: '1 1 130px', background: 'var(--surface-2, #f4f4f2)', borderRadius: 10, padding: '10px 12px' }}>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-500)' }}>{title}</div>
                    <div style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{typeof value === 'number' ? num(value) : value}</div>
                    {sub && <div style={{ fontSize: 11, color: 'var(--ink-500)', marginTop: 2 }}>{sub}</div>}
                  </div>
                );
                return (
                  <>
                    <div style={{ margin: '4px 0 6px' }}>
                      <Range inline mode="period">{ranged ? '이 기간에 처음 기록된 기기(기간 안에서 처음 기록된 날 기준)' : '「전체」 = 처음 기록된 날부터 지금까지'}</Range>
                    </div>
                    <PeriodDevicesBox pd={act.period_devices} ranged={ranged} showFunnelNote />
                    <div style={{ margin: '0 0 12px' }}>
                      <DeviceBreakdown
                        title="새로 들어온 기기 합계 (봇·안내만 뺀 것)"
                        c={{
                          android: sumOf(all, 'android'), ios: sumOf(all, 'ios'), web: sumOf(all, 'web'), unknown: sumOf(all, 'unknown'),
                          link_ios: sumOf(all, 'link_ios'), link_android: sumOf(all, 'link_android'), link_web: sumOf(all, 'link_web'),
                          other: sumOf(all, 'other'),
                        }}
                        periodNote={`하루 평균 ${all.length ? (total / all.length).toFixed(1) : '0'}대 · ${all.length}일`}
                      />
                    </div>
                    <div style={{ overflowX: 'auto' }}>
                    <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 460 }}>
                      <thead><tr>{['날짜', '합계(봇 제외)', '안드로이드 앱', '아이폰 앱', '웹', '다운로드 페이지 열람', '앱·웹 모름', '봇·안내만'].map((h) => (
                        <th key={h} style={S.th}>{h}</th>))}</tr></thead>
                      {/* 합계 줄은 맨 아래(tfoot) — 스크롤해도 바닥에 붙어 있다 */}
                      <tfoot>
                        <tr>
                          <td style={{ ...S.td, fontWeight: 700 }}>{ranged ? '기간 합계' : '전체 합계'}</td>
                          <td style={{ ...S.td, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{num(total)}</td>
                          {['android', 'ios', 'web', 'link', 'unknown', 'other'].map((pl) => (
                            <td key={pl} style={{ ...S.td, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{num(sumOf(all, pl))}</td>
                          ))}
                        </tr>
                      </tfoot>
                      <tbody>
                        {days.map((d) => (
                          <tr key={d}>
                            <td style={S.td}>{label(d)}</td>
                            <td style={{ ...S.td, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{num(on(d))}</td>
                            {['android', 'ios', 'web', 'link', 'unknown', 'other'].map((pl) => (
                              <td key={pl} style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(on(d, pl))}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table></div>
                    </div>
                    {all.length > MAX_ROWS && (
                      <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 6 }}>
                        최근 {MAX_ROWS}일만 줄로 보여 줘요. 앞선 {all.length - MAX_ROWS}일은 위 합계에 들어 있어요.
                      </div>
                    )}
                  </>
                );
              })()}
              <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
                <b>스토어 다운로드 수가 아니에요.</b> 앱은 설치하고 <b>처음 열어 본</b> 기기만 잡혀요(설치만 하고 안 열면 안 보여요). 합계는 사람 수가 아니라 <b>기기 수</b>예요.
                스토어 숫자는{' '}
                <a href="https://play.google.com/console" target="_blank" rel="noreferrer">구글 플레이 콘솔</a> 「통계」와{' '}
                <a href="https://appstoreconnect.apple.com/analytics" target="_blank" rel="noreferrer">앱스토어 커넥트</a> 「분석」에서
                하루 이틀 늦게 나와요. 웹은 다운로드·개인정보처리방침 같은 안내 페이지가 아니라 홈·냉장고요리 같은 쿡매치 화면까지 본 브라우저만 셉니다(주소를 직접 치거나 검색·공유로 들어온 사람, PC 에서 「웹에서 바로 시작하기」를 누른 사람). 「다운로드 페이지 열람」은 프로필 링크(다운로드 페이지)를 열었고 그 브라우저에서는 쿡매치 화면 기록이 없는 기기예요 — 스토어에서 실제로 설치했는지는 몰라요(설치하고 앱을 열면 앱 기기로 따로 잡혀요). 「봇·안내만」은 사람이 아니거나(인스타·페이스북 링크 미리보기, 앱 모음 사이트) 개인정보처리방침·약관만 열어 본 기기라 새 사용자로 보지 않아요.
                앱·웹 구분은 10/12 이후부터 기록돼서 그 전 기기는 「앱·웹 모름」에 들어가요(쿡매치 화면은 본 기기예요).
              </div>
            </div>
          )}

          <RevisitBars hist={act.visit_hist} dayHist={act.day_hist} mode="period" note="위에서 고른 기간 안의 방문 · 기기 기준(회원가입 기준 아님) · 사람 아닌 것 제외" />

          <div style={S.card}>
            <h2 style={S.h2}>어디까지 오고 어디서 멈추나</h2>
            <Range mode="period">
              {act.filters?.ranged
                ? `들어온 사람: ${spanOf(act.filters?.from, act.filters?.to)} 에 앱·웹을 연 사람 · 그 아래: 같은 기간에 가입한 사람`
                : `들어온 사람: 화면 기록을 켠 뒤부터 앱·웹을 연 사람(${dayOf(AP.events_from) || '-'} ~) · 그 아래: 전체 기간 가입자 누적(첫 가입 ${dayOf(AP.users_from) || '-'} ~ 오늘 ${dayOf(AP.now) || '-'})`}
            </Range>
            <div style={{ fontSize: 12, color: 'var(--ink-500)', marginBottom: 12, lineHeight: 1.6 }}>
              {act.filters?.ranged
                ? <>맨 위 <b>들어온 사람</b>은 그 기간에 앱·웹을 열어 본 사람(비회원 포함)이고, 그 아래는 그 기간에 <b>가입한 사람</b>이 각 단계까지 얼마나 왔는지예요 (활동은 오늘까지 봅니다).</>
                : <>맨 위 <b>들어온 사람</b>은 앱·웹을 열어 본 사람(비회원 포함)이고, 그 아래는 가입한 사람이 각 단계까지 얼마나 오는지예요. 들어온 사람 → 가입에서 줄어드는 폭이 광고로 들어온 사람의 첫 이탈이에요. 로그인 안 한 사람은 <b>기기 하나를 한 명</b>으로 세서, 앱을 지웠다 다시 깔거나 다른 브라우저로 열면 새 사람으로 보일 수 있어요.</>}
              {' '}<b>많이 줄어드는 칸이 고칠 곳</b>입니다.
              <br />
              <b>숫자 옆 %</b>는 맨 위 칸(들어온 사람) 대비 남은 비율이고, <b style={{ color: '#D14343' }}>빨간 -%</b>는 <b>바로 윗 칸보다 줄어든 비율</b>(그 칸에서 빠진 사람 몫)이에요.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(act.steps || []).map((st: any, i: number) => {
                const base = act.steps[0]?.count || 1;
                const pct = Math.round((st.count / base) * 100);
                // 「└ 즐겨찾기」 같은 세부 칸은 단계가 아니라 바로 윗 칸의 쪼갬이므로 줄어든 비율(빨간 -%)을 계산하지 않고,
                // 윗 단계 비교도 그 세부 칸을 건너뛴 **진짜 단계**끼리 한다.
                if (st.sub) {
                  return (
                    <div key={st.label} title={st.why} style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: -3 }}>
                      <div style={{ width: 100, fontSize: 12, color: 'var(--ink-500)', flexShrink: 0, paddingLeft: 8 }}>{st.label}</div>
                      <div style={{ flex: 1, minWidth: 0, height: 12, background: 'var(--line-200)', borderRadius: 4, overflow: 'hidden' }}>
                        <div style={{ width: pct + '%', height: '100%', background: '#FFE97A' }} />
                      </div>
                      <div style={{ width: 108, textAlign: 'right', fontSize: 11.5, color: 'var(--ink-500)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                        <b style={{ color: 'var(--ink-900)' }}>{st.count}</b>명 · {pct}%
                      </div>
                    </div>
                  );
                }
                let pi = i - 1;
                while (pi >= 0 && act.steps[pi].sub) pi -= 1;
                const prev = pi >= 0 ? act.steps[pi].count : null;
                const drop = prev !== null && prev > 0 ? Math.round(((prev - st.count) / prev) * 100) : null;
                const visitTimes: number = act.sessions?.total ?? 0;
                return (
                  <React.Fragment key={st.label}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ width: 100, fontSize: 12.5, fontWeight: 600, flexShrink: 0 }}>{st.label}</div>
                    <div style={{ flex: 1, minWidth: 0, height: 22, background: 'var(--line-200)',
                                  borderRadius: 6, overflow: 'hidden' }}>
                      <div style={{ width: pct + '%', height: '100%', background: '#FFD600' }} />
                    </div>
                    <div style={{ width: 108, textAlign: 'right', fontSize: 12,
                                  fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                      <b>{st.count}</b>명 · {pct}%
                      {drop !== null && drop > 0 && (
                        // 빨간 -%는 바로 윗 단계 숫자보다 얼마나 줄었는지(= 그 단계에서 빠진 사람 비율).
                        <span style={{ color: '#D14343' }} title={`바로 윗 단계(${act.steps[pi].label})보다 ${drop}% 줄었어요`}>{' -' + drop + '%'}</span>
                      )}
                    </div>
                  </div>
                  {st.label === '들어온 사람' && (
                    // 명 기준 바로 아래에 횟수 기준을 덧붙인다(같은 사람이 여러 번 열면 각각 센다).
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: -2 }}>
                      <div style={{ width: 100, fontSize: 12, color: 'var(--ink-500)', flexShrink: 0, paddingLeft: 8 }}>└ 들어온 횟수</div>
                      <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--ink-500)' }}>
                        같은 사람이 여러 번 열면 열 때마다 셉니다(30분 넘게 쉬었다 열면 새 방문)
                        {st.count > 0 && <> · 1명당 평균 <b>{(visitTimes / st.count).toFixed(1)}</b>번</>}
                      </div>
                      <div style={{ width: 108, textAlign: 'right', fontSize: 12, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                        <b>{num(visitTimes)}</b>회
                      </div>
                    </div>
                  )}
                  </React.Fragment>
                );
              })}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 10, lineHeight: 1.6 }}>
              탈퇴 {act.churned}명.
              <br />
              <b>아직 못 보는 것</b>: {(act.blind_spots || []).join(' / ')}
            </div>
          </div>

          {(act.screens || []).length > 0 && (
            <div style={S.card}>
              <h2 style={S.h2}>어느 화면을 보고 어디서 나가나</h2>
              <Range mode="period">
                {act.filters?.ranged
                  ? spanOf(act.filters?.from, act.filters?.to)
                  : `화면 기록을 켠 뒤 전부 · ${spanOf(AP.events_from, AP.events_to)}`}
              </Range>
              <div style={{ fontSize: 12, color: 'var(--ink-500)', marginBottom: 12, lineHeight: 1.6 }}>
                방문 {act.sessions?.total ?? 0}회 · 기기 {act.sessions?.people ?? 0}대(사람 아닌 것 제외) ·
                두 번 이상 온 기기 <b>{act.sessions?.returning ?? 0}대</b>
                {(act.sessions?.people ?? 0) > 0 &&
                  ' (' + Math.round(((act.sessions?.returning ?? 0) / act.sessions.people) * 100) + '%)'}
              </div>

              {/* 고르는 것들은 그래프 **위 한 줄**에 모은다. 흩어 두면 무엇이
                  무엇을 바꾸는지 매번 찾아야 한다. */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8,
                            alignItems: 'center', margin: '2px 0 10px' }}>
                <div style={{ display: 'inline-flex', border: '1px solid var(--line-200)',
                              borderRadius: 8, overflow: 'hidden' }}>
                  {([['views', '많이 본 화면'], ['exits', '마지막으로 본 화면']] as const).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setMetric(k)}
                      aria-pressed={metric === k}
                      style={{
                        height: 32, padding: '0 12px', border: 'none', cursor: 'pointer',
                        fontSize: 12.5, fontWeight: metric === k ? 700 : 500, color: '#1A1A1E',
                        background: metric === k ? '#FFD600' : 'var(--surface)',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <UnitTabs value={unit} onChange={setUnit} />
                <span style={{ fontSize: 11.5, color: 'var(--ink-500)' }}>
                  {UNITS[unit].note} · 많이 {metric === 'views' ? '본' : '나간'} 화면 5개만
                </span>
              </div>

              <TrendChart
                rows={metric === 'views' ? (act.screen_series || []) : (act.exit_series || [])}
                unit={unit}
              />
              <div style={{ fontSize: 11.5, color: 'var(--ink-500)', margin: '6px 0 16px', lineHeight: 1.6 }}>
                {metric === 'views'
                  ? '그 칸 동안 각 화면에 들어온 횟수예요.'
                  : '그 칸 동안 끝난 방문을, 마지막으로 본 화면으로 나눈 수예요. 높은 선이 사람을 놓치는 자리입니다.'}
              </div>

              {/* 칸이 좁으면(폰) 표가 카드 밖으로 삐져나가던 것 수정: 그리드 칸에 minWidth 0, 표는 칸 안에서 가로 스크롤 */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 18 }}>
                <div style={{ minWidth: 0, overflowX: 'auto' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>많이 본 화면</div>
                  <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%' }}>
                    <thead><tr>{['화면', '본 횟수', '본 방문'].map(h => (
                      <th key={h} style={S.th}>{h}</th>))}</tr></thead>
                    <tbody>
                      {act.screens.map((r: any) => (
                        <tr key={r.screen}>
                          <td style={S.td}>{r.screen}</td>
                          <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(r.views)}</td>
                          <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(r.sessions)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table></div>
                </div>

                <div style={{ minWidth: 0, overflowX: 'auto' }}>
                  {/* 방문의 마지막 화면 = 그 사람이 나간 자리.
                      상위에 뜨는 화면이 곧 손볼 곳이다. */}
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
                    마지막으로 본 화면 <span style={{ fontWeight: 400, color: 'var(--ink-500)' }}>(= 나간 자리)</span>
                  </div>
                  <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%' }}>
                    <thead><tr>{['화면', '여기서 끝난 방문'].map(h => (
                      <th key={h} style={S.th}>{h}</th>))}</tr></thead>
                    <tbody>
                      {(act.exits || []).map((r: any) => (
                        <tr key={r.screen}>
                          <td style={S.td}>{r.screen}</td>
                          <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(r.n)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table></div>
                </div>
              </div>

              {(act.sources || []).length > 0 && (() => {
                // 광고를 어디에 더 쓸지는 **방문 수가 아니라 전환율**로 정한다.
                // 3천 명이 들어와 아무도 재료를 안 담는 유입보다, 300명이 들어와
                // 절반이 담는 유입이 낫다. 그래서 비율을 옆에 붙여 둔다.
                const totalSessions = act.sources.reduce(
                  (a: number, r: any) => a + (r.sessions || 0), 0) || 1;
                const cols = ['유입', '방문 수', '사람 수', '방문당 본 화면',
                              '재료 담은 방문', 'AI 쓴 방문', '가입한 방문', '쿠팡 누른 방문', '처음 본 화면', '들어온 기간'];
                return (
                  <div style={{ marginTop: 18 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>어디서 들어왔나</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-500)', marginBottom: 10, lineHeight: 1.7 }}>
                      방문이 시작될 때의 <code>utm_source</code> 로 나눴어요.
                      표시가 없으면 <b>(직접)</b> — 주소를 직접 치거나 북마크·홈 화면
                      아이콘으로 들어온 방문입니다.
                      <br />
                      괄호 안 비율은 모두 <b>그 유입의 방문 수 대비</b>예요.
                      <b> 방문이 많은 쪽</b>이 아니라 <b>재료 담기·가입 비율이 높은 쪽</b>에
                      광고를 더 쓰면 됩니다.
                      <br />
                      표가 넓어서 폰에서는 <b>표를 옆으로 밀어야</b> 오른쪽 숫자(재료 담은 방문·가입한 방문 등)가 보여요.
                      <br />
                      <b>재료 담은 방문</b>은 회원의 재료 담기와 비회원의 직접·사진 담기를 함께 센 값이에요
                      (비회원 기록은 10/22부터라 그 전 방문은 0으로 나와요. 팝업에서 기본 재료를 빼는 건 담기에 안 세요).
                      <br />
                      <b>인스타그램·스레드·포트폴리오·이력서</b>는 이름이 둘 이상이면 <b>합친 줄</b> 아래에 계정·링크별로 나뉘어 보여요.
                      합친 줄의 사람 수는 아래 줄을 더한 값이라, 같은 기기가 두 줄에 있으면 겹쳐 셀 수 있어요.
                    </div>
                    <div style={{ overflowX: 'auto' }}>
                      <div className="adm-scroll adm-full"><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 780 }}>
                        <thead><tr>{cols.map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
                        <tbody>
                          {groupSources(act.sources).map((r: any) => {
                            const share = Math.round((r.sessions / totalSessions) * 100);
                            const rate = (n: number) => (r.sessions ? Math.round((n / r.sessions) * 100) : 0);
                            const cellNum = { ...S.td, fontVariantNumeric: 'tabular-nums' as const };
                            const pct = (n: number) => (
                              <>
                                {num(n || 0)}
                                <span style={{ fontSize: 11, color: 'var(--ink-500)' }}>
                                  {' (' + rate(n || 0) + '%)'}
                                </span>
                              </>
                            );
                            return (
                              <tr key={(r._depth ? 'k:' : '') + r.source} style={r._group ? { background: 'var(--surface-sub)' } : undefined}>
                                <td style={{ ...S.td, width: 170, minWidth: 170, maxWidth: 170, whiteSpace: 'normal', wordBreak: 'break-all',
                                             paddingLeft: r._depth ? 24 : undefined,
                                             background: r._group ? 'var(--surface-sub)' : undefined }}>
                                  <b>{r._depth ? '└ ' : ''}{r.source}</b>
                                  {r._group ? (
                                    <div style={{ fontSize: 11, color: 'var(--ink-500)', marginTop: 2, lineHeight: 1.45, fontWeight: 400 }}>
                                      아래 {r._n}개를 합친 줄
                                    </div>
                                  ) : sourceLabel(r.source) && (
                                    <div style={{ fontSize: 11, color: 'var(--ink-500)', marginTop: 2, lineHeight: 1.45, fontWeight: 400 }}>
                                      {sourceLabel(r.source)}
                                    </div>
                                  )}
                                </td>
                                <td style={cellNum}>
                                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
                                    <span>{num(r.sessions)}</span>
                                    <span style={{ fontSize: 11, color: 'var(--ink-500)' }}>{share}%</span>
                                  </div>
                                  <div style={{ height: 3, borderRadius: 2, background: 'var(--line-200)',
                                                marginTop: 3, minWidth: 56 }}>
                                    <div style={{ width: share + '%', height: '100%',
                                                  borderRadius: 2, background: '#FFD600' }} />
                                  </div>
                                </td>
                                <td style={cellNum}>{num(r.people || 0)}</td>
                                <td style={cellNum}>
                                  {r.sessions ? (r.views / r.sessions).toFixed(1) : '-'}
                                </td>
                                <td style={cellNum}>{pct(r.added)}</td>
                                <td style={cellNum}>{pct(r.ai)}</td>
                                <td style={cellNum}>{pct(r.signups)}</td>
                                <td style={cellNum}>{pct(r.coupang)}</td>
                                <td style={S.td}>{r.landing || '-'}</td>
                                <td style={{ ...S.td, fontSize: 11.5, color: 'var(--ink-500)' }}>
                                  {dayOf(r.first_at) || '-'} ~ {dayOf(r.last_at) || '-'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table></div>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 10, lineHeight: 1.7 }}>
                      <b>방문당 화면</b>이 1에 가까우면 첫 화면만 보고 바로 나갔다는 뜻이에요 —
                      그 유입은 사람은 데려오지만 앱을 못 붙잡고 있는 겁니다.
                      <br />
                      <b>첫 화면</b>은 그 유입으로 들어온 사람이 가장 먼저 닿은 화면이에요.
                      광고 링크가 엉뚱한 곳으로 떨어지고 있진 않은지 여기서 확인하세요.
                      <br />
                      광고·게시물 링크 뒤에 <code>?utm_source=instagram</code> 처럼 붙이면
                      어느 글에서 왔는지 이 표에 나뉘어 보입니다
                      (<code>instagram_story</code>, <code>threads_0902</code> 처럼 글마다
                      다르게 붙이면 글 단위로도 볼 수 있어요).
                    </div>
                    <details style={{ marginTop: 10, fontSize: 12, color: 'var(--ink-700)', lineHeight: 1.7 }}>
                      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>
                        내가 심어 둔 꼬리표 목록 · 링크 (눌러서 펼치기)
                      </summary>
                      <div className="adm-scroll" style={{ marginTop: 6 }}>
                        <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 520 }}>
                          <thead><tr>{['표에 뜨는 이름', '어디서 온 건가', '심을 링크 (앞에 refrigerator-code.vercel.app 붙이기)'].map(h => (
                            <th key={h} style={S.th}>{h}</th>))}</tr></thead>
                          <tbody>
                            {SOURCE_GUIDE.map(g => (
                              <tr key={g.tag}>
                                <td style={S.td}><b>{g.tag}</b></td>
                                <td style={S.td}>{g.means}</td>
                                <td style={{ ...S.td, fontSize: 11.5 }}><code>{g.link}</code></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div style={{ marginTop: 6, color: 'var(--ink-500)' }}>
                        이름 뒤에 <code>_web</code> 은 웹 첫 화면, <code>_app</code> 은 다운로드 페이지로 보낸 링크예요.
                        목록에 없는 이름도 표에 그대로 뜨고, 이름 규칙(portfolio·resume·ig·threads로 시작)에 맞으면 설명도 같이 붙어요.
                      </div>
                    </details>
                  </div>
                );
              })()}
            </div>
          )}

          {(act.features || []).length > 0 && (
            <div style={S.card}>
              <h2 style={S.h2}>어떤 기능을 쓰나</h2>
              <Range mode="period">
                {act.filters?.ranged ? spanOf(act.filters?.from, act.filters?.to) : `전체 · ${spanOf(AP.usage_from, AP.usage_to)}`}
              </Range>
              <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead><tr>{['기능', '쓴 사람', '쓴 횟수', '쓴 크레딧'].map(h => (
                  <th key={h} style={S.th}>{h}</th>))}</tr></thead>
                <tbody>
                  {act.features.map((f: any) => (
                    <tr key={f.kind}>
                      <td style={S.td}>{aiKindName(f.kind)}</td>
                      <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{f.users}</td>
                      <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(f.calls)}</td>
                      <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(f.credits)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </div>
          )}

          {(() => {
            // 칸을 「지금 가진 것」 과 「한 일(횟수)」 로 나눈다. 예전 「재료」 는 지금
            // 냉장고 개수인지 담은 횟수인지, 「AI」 는 호출인지 크레딧인지 알 수 없었다.
            const people: any[] = act.people || [];
            const when = (t: string | null | undefined) => String(t || '').replace('T', ' ').slice(0, 16);
            const VISIT: ActivityCol[] = [
              { key: 'visits', label: '방문', group: '방문' },
              { key: 'visit_days', label: '방문한 날', group: '방문' },
            ];
            // 사람별 표에만: 로그인 횟수(2026-10-20부터 기록)
            const LOGIN_COL: ActivityCol = { key: 'logins', label: '로그인', group: '방문' };
            const PROVIDER_LABEL: Record<string, string> = { kakao: '카카오', naver: '네이버', google: '구글', apple: '애플', local: '이메일' };
            const AI: ActivityCol[] = [
              { key: 'ai_chat', label: '쿡 AI', group: 'AI (쓴 횟수)' },
              { key: 'ai_vision', label: '사진 등록', group: 'AI (쓴 횟수)' },
              { key: 'ai_plan', label: '식단 짜기', group: 'AI (쓴 횟수)' },
              { key: 'ai_coach', label: '쿡 코치', group: 'AI (쓴 횟수)' },
            ];
            const COLS: ActivityCol[] = [
              ...VISIT,
              LOGIN_COL,
              { key: 'ingredients', label: '냉장고', group: '재료', noTotal: true },
              { key: 'ing_added', label: '담기', group: '재료' },
              { key: 'ing_removed', label: '빼기', group: '재료' },
              { key: 'favorites', label: '즐겨찾기', group: '레시피 (지금)' },
              { key: 'completed', label: '완료', group: '레시피 (지금)' },
              { key: 'recorded', label: '기록', group: '레시피 (지금)' },
              ...AI,
              { key: 'credits', label: '쓴 크레딧', group: 'AI (쓴 횟수)' },
            ];

            // 로그인 없이 들어온 사람 — 계정이 없으니 기기 하나를 한 사람으로 본다.
            const guests: any[] = act.guests || [];
            const returning = guests.filter(g => (g.visits || 0) >= 2).length;
            const GUEST_COLS: ActivityCol[] = [
              ...VISIT,
              { key: 'views', label: '본 화면', group: '방문' },
              ...AI,
            ];
            const PLATFORM: Record<string, string> = { android: '안드로이드', ios: '아이폰(iOS)', web: '웹' };
            const filterSpan = act.filters?.ranged ? spanOf(act.filters?.from, act.filters?.to) : '전체 기간';

            // 비회원 로그인 유도 팝업(2026-10-22): 어느 팝업이 몇 번 뜨고 눌리고 닫혔나 + 가입 직전 마지막으로 누른 팝업
            const CTA_LABEL: Record<string, string> = {
              ingredient_limit: '재료 3개 한도', favorite_limit: '즐겨찾기 3개 한도', write_limit: '기록 3개 한도',
              done_limit: '완료 3개 한도', ai_out: 'AI 체험 소진', return_visit: '두 번째 방문',
              welcome: '첫 시작(기본 재료 고르기)', save_prompt: '레시피 본 뒤 저장 제안',
            };
            const cta: any[] = act.cta || [];
            const signupAfter: any[] = act.signup_after_cta || [];
            const signupTotal = signupAfter.reduce((a, r) => a + (r.n || 0), 0);

            return (
              <>
                <div style={{ ...S.card }}>
                  <h2 style={{ ...S.h2, margin: 0 }}>가입 유도 팝업</h2>
                  <div style={{ fontSize: 12, color: '#6A6A73', margin: '4px 0 10px', lineHeight: 1.6 }}>
                    {filterSpan} · 앱에 이 팝업이 들어간 새 버전부터 쌓입니다. 「누름」은 [로그인하기]를 누른 횟수, 「닫음」은 취소·나중에·X.
                    「첫 시작(기본 재료 고르기)」은 처음 앱을 열면 뜨는 팝업이에요 — 「그냥 시작」=[이 재료로 요리 보기](예전 빌드는 [이대로 시작]), 「닫음」=X, 「누름」=[로그인하고 시작](예전 빌드만). 「레시피 본 뒤 저장 제안」은 처음 레시피를 연 3.5초 뒤 한 번 뜨는 「이 냉장고, 저장해 둘까요?」예요. 새 앱 빌드부터 쌓여요.
                  </div>
                  {cta.length === 0 ? (
                    <div style={{ fontSize: 13, color: '#6A6A73' }}>아직 기록이 없어요.</div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 360 }}>
                        <thead><tr>{['팝업', '본 사람', '뜬 횟수', '누름', '그냥 시작', '닫음', '누른 비율'].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
                        <tbody>
                          {cta.map(r => (
                            <tr key={r.tag}>
                              <td style={S.td}>{CTA_LABEL[r.tag] || r.tag || '(알 수 없음)'}</td>
                              <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(r.viewers)}</td>
                              <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(r.views)}</td>
                              <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{num(r.clicks)}</td>
                              <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{r.tag === 'welcome' ? num(r.starts) : '-'}</td>
                              <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(r.dismisses)}</td>
                              <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{r.views ? `${Math.round((r.clicks / r.views) * 100)}%` : '-'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <h3 style={{ fontSize: 14, margin: '16px 0 4px' }}>가입 직전에 마지막으로 누른 팝업</h3>
                  <div style={{ fontSize: 12, color: '#6A6A73', marginBottom: 8, lineHeight: 1.6 }}>
                    같은 기기에서 가입 시각 이전의 마지막 [로그인하기] 클릭 기준. 「팝업 없이」는 팝업을 누르지 않고 가입한 경우입니다(가입 {num(signupTotal)}건).
                  </div>
                  {signupAfter.length === 0 ? (
                    <div style={{ fontSize: 13, color: '#6A6A73' }}>이 기간에 가입 기록이 없어요.</div>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {signupAfter.map(r => (
                        <div key={r.tag} style={{ border: '1px solid #E6E6EA', borderRadius: 10, padding: '8px 12px', fontSize: 13 }}>
                          <div style={{ color: '#6A6A73', fontSize: 12 }}>{CTA_LABEL[r.tag] || r.tag}</div>
                          <div style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{num(r.n)}건</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ ...S.card, padding: 0 }}>
                  <h2 style={{ ...S.h2, padding: '16px 16px 0', margin: 0 }}>사람별 활동</h2>
                  <div style={{ padding: '0 16px' }}>
                    <Range mode="period">
                      {act.filters?.ranged
                        ? `이 기간에 가입한 사람만 · 칸의 숫자는 가입 뒤 전부(누적)`
                        : '모든 회원 · 칸의 숫자는 가입 뒤 전부(누적)'}
                      {' · '}{AP.actions_from
                        ? `재료 담기·빼기는 ${dayOf(AP.actions_from)}부터`
                        : '재료 담기·빼기는 2026-10-16 이후 기록부터'} · 탈퇴 제외 {num(people.length)}명
                    </Range>
                  </div>
                  {/* 가입일이 있어야 "언제 들어온 사람이 아직 쓰고 있나" 를 읽을 수 있다.
                      마지막 활동만 보면 어제 가입해서 어제 쓴 사람과 반년 전에 가입해
                      계속 쓰는 사람이 똑같아 보인다. */}
                  <ActivityTable
                    rows={people}
                    rowKey={u => u.id}
                    unit="명"
                    lead={[
                      // 닉네임을 누르면 그 사람이 가입 전부터 지금까지 무엇을 했는지 시간 순으로 열린다.
                      { label: '닉네임', render: u => (
                        <button type="button" onClick={() => setTimeline({ user_id: u.id, title: `${u.nickname} 님의 행동 기록` })}
                                title="가입 전부터 지금까지 한 일을 시간 순으로 봐요"
                                style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', font: 'inherit',
                                         color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3, textAlign: 'left' }}>
                          {u.nickname}
                        </button>
                      ) },
                      { label: '기기', render: u => (
                        <span style={{ fontSize: 12, color: 'var(--ink-500)', whiteSpace: 'nowrap' }}>
                          {(u.platforms || []).length ? (u.platforms as string[]).map(p => TL_PLATFORM[p] || p).join('·') : '모름'}
                        </span>
                      ) },
                      { label: '가입일', render: u => (
                        <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>{dayOf(u.created_at) || '-'}</span>
                      ) },
                      { label: '가입 방법', render: u => (
                        <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>{PROVIDER_LABEL[u.provider] || u.provider || '-'}</span>
                      ) },
                    ]}
                    cols={COLS}
                    tail={[{ label: '마지막 활동', render: u => when(u.last_active) }]}
                    badge={(u, key) => key === 'ingredients' && u.in_household ? (
                      <span title="식구 그룹 냉장고 — 그룹원 모두 같은 숫자"
                            style={{ fontSize: 10, color: 'var(--ink-500)', marginLeft: 3 }}>그룹</span>
                    ) : null}
                  />
                  <div style={{ fontSize: 12, color: 'var(--ink-500)', padding: '10px 16px 14px', lineHeight: 1.8 }}>
                    <b>닉네임</b>을 누르면 그 사람이 <b>가입 전부터 지금까지 무엇을 했는지</b> 시간 순으로 열려요(본 화면·가입 유도 팝업·재료·AI).
                    <b>기기</b> 로그인해서 쓴 기록의 플랫폼(아이폰·안드로이드·웹, 둘 이상 썼으면 모두).
                    <br />
                    <b>가입 방법</b> 어느 계정으로 가입했는지. <b>로그인</b> 로그인한 횟수(가입 때 한 번 포함) — 2026-10-20부터 기록돼서 그 전에 로그인한 건 빠져 있어요.
                    <br />
                    <b>방문</b> 앱·웹을 연 횟수. 30분 넘게 아무것도 안 하다 다시 쓰면 새 방문이에요.
                    로그인 전에 둘러보다 그 방문 안에서 로그인했으면 그 사람 방문으로 쳐요.
                    <b> 방문한 날</b>은 그중 서로 다른 날짜 수 — 2 이상이면 다른 날 다시 온 사람이에요.
                    <br />
                    <b>냉장고</b> 지금 냉장고에 든 재료 수. 식구 그룹이면 그룹 냉장고 하나를 같이 쓰므로
                    그룹원 모두 같은 숫자예요(그래서 합계는 내지 않아요).
                    <br />
                    <b>담기 / 빼기</b> 직접 입력·사진 등록·챗봇 등 어떤 길로든 냉장고에 넣고 뺀 재료 개수.
                    가입 직후 기본 재료가 들어가는 첫 저장은 세지 않아요.
                    <br />
                    <b>즐겨찾기 · 완료 · 기록</b> 지금 남아 있는 레시피 수. 취소하면 줄어들고,
                    같은 레시피를 두 번 완료해도 1이에요.
                    <br />
                    <b>AI</b> 기능별로 쓴 횟수. <b>크레딧</b>은 그 횟수에 기능별 가격을 곱해 차감된 합이에요.
                  </div>
                </div>

                <div style={{ ...S.card, padding: 0 }}>
                  <h2 style={{ ...S.h2, padding: '16px 16px 0', margin: 0 }}>로그인 없이 들어온 기기</h2>
                  <div style={{ padding: '0 16px' }}>
                    <Range mode="period">{act.filters?.ranged ? '이 기간에 들어온 기록이 있는 기기' : filterSpan} · 한 번도 로그인하지 않은 기기 {num(guests.length)}대</Range>
                    <div style={{ fontSize: 13, color: 'var(--ink-700)', margin: '-4px 0 0' }}>
                      다시 온 기기(방문 2번 이상) <b>{num(returning)}대</b>
                      {guests.length ? ` · ${Math.round((returning / guests.length) * 100)}%` : ''}
                    </div>
                  </div>
                  {guests.length === 0 ? (
                    <div style={{ fontSize: 13, color: 'var(--ink-500)', padding: '12px 16px 16px' }}>
                      이 기간에 로그인 없이 들어온 기기가 없어요.
                    </div>
                  ) : (
                    <ActivityTable
                      rows={guests}
                      rowKey={g => g.device_id}
                      unit="대"
                      lead={[
                        // 기기 식별자는 앱이 만든 무작위 값이라 개인정보는 아니지만 길어서 끝 6자리만 보인다.
                        { label: '기기', render: g => (
                          <button type="button" title="이 기기가 한 일을 시간 순으로 봐요"
                                  onClick={() => setTimeline({ device_id: g.device_id, title: `비회원 기기 …${String(g.device_id).slice(-6)} 의 행동 기록` })}
                                  style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'monospace', fontSize: 12,
                                           color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                            …{String(g.device_id).slice(-6)}
                          </button>
                        ) },
                        { label: '플랫폼', render: g => (
                          <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>
                            {PLATFORM[g.platform] || '모름'}
                          </span>
                        ) },
                        { label: '유입', render: g => (
                          <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>{g.source || '(직접)'}</span>
                        ) },
                      ]}
                      cols={GUEST_COLS}
                      tail={[
                        { label: '처음 온 때', render: g => when(g.first_at) },
                        { label: '마지막 방문', render: g => when(g.last_at) },
                      ]}
                    />
                  )}
                  <div style={{ fontSize: 12, color: 'var(--ink-500)', padding: '10px 16px 14px', lineHeight: 1.8 }}>
                    계정이 없으니 <b>기기 하나를 한 사람</b>으로 봐요. 그 기기에서 한 번이라도 로그인했으면
                    위 「사람별 활동」 에 있으므로 여기서는 빠져요.
                    <br />
                    앱을 지웠다 다시 깔거나 브라우저 기록을 지우면 새 기기로 보여요 — 같은 사람이 두 줄로 잡힐 수 있어요.
                    <br />
                    <b>플랫폼</b> 「모름」 은 플랫폼을 기록하기 전(2026-10-12 이전)에만 들어온 기기예요.
                    비회원은 재료를 기기에만 저장해서 재료 담기는 셀 수 없어요.
                  </div>
                </div>
              </>
            );
          })()}
        </>
      )}

      <div style={S.card}>
        <h2 style={S.h2}>한눈에</h2>
        <Range mode="period">
          {data.filters?.ranged ? '타일 아래 문구가 그 기간 기준으로 바뀌어요' : '「전체」 — 누적(크레딧·AI 쓴 횟수는 이번 주, 쿠팡은 최근 30일)'}
        </Range>
        {/* 타일마다 집계 구간이 다르다. 한 줄로 뭉뚱그리면 '이번 주' 와 '누적' 이
            나란히 놓인 걸 못 알아채므로 **타일마다** 적는다. */}
        {/* 기간을 골랐으면 **모든 타일이 그 기간**을 센다. 예전에는 타일마다
            누적·이번 주·30일로 제각각이라, 위에서 기간을 좁혀도 여기 숫자는
            꿈쩍도 안 했다. 그러면 고른 기간이 안 먹은 것처럼 보인다. */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 }}>
          {(() => {
            const R = !!data.filters?.ranged;
            const span = R ? spanOf(data.filters?.from, data.filters?.to) : null;
            // 「전체 사용자」 하나만 있을 땐 탈퇴를 뺀 숫자인지 누적 가입인지 읽을 수 없었다
            // (2026-10-16 사용자 지적). 현재 회원과 누적 가입을 나란히 두고 뜻을 적는다.
            return [
            [R ? '가입 후 남은 회원' : '현재 회원', num(data.users?.active ?? 0),
             R ? `${span}에 가입해서 지금도 탈퇴 안 한 계정` : '지금 탈퇴하지 않은 계정'],
            [R ? '가입' : '누적 가입', num(data.users?.total ?? 0),
             R ? `${span}에 가입한 계정 (그 뒤 탈퇴 포함)` : '지금까지 가입한 계정 전부 (탈퇴 포함)'],
            ['탈퇴', num(data.users?.deleted ?? 0),
             R ? `${span}에 탈퇴한 계정 (가입은 그 전일 수 있음)` : '지금까지 탈퇴한 계정 전부'],
            ['식구 그룹 소속', num(data.users?.in_household ?? 0),
             R ? `${span} 가입자 중 지금 그룹에 있는 회원` : '지금 그룹에 있는 회원'],
            [R ? '쓴 크레딧' : '이번 주 쓴 크레딧', num(data.this_week?.credits ?? 0),
             span || `${dayOf(P.week_start) || '월요일'}부터`],
            [R ? 'AI 쓴 횟수' : '이번 주 AI 쓴 횟수', num(data.this_week?.calls ?? 0),
             span || `${dayOf(P.week_start) || '월요일'}부터`],
            ['쿠팡 링크 누름', num(data.coupang_clicks_30d ?? 0),
             span || `${dayOf(P.since_30d) || '30일 전'}부터`],
          ]; })().map(([label, value, when]) => (
            <div key={label as string} style={{ background: 'var(--surface-sub)', borderRadius: 10, padding: '10px 12px' }}>
              <div style={{ fontSize: 11, color: 'var(--ink-500)' }}>{label}</div>
              <div style={{ fontSize: 19, fontWeight: 700, color: '#1A1A1E', fontVariantNumeric: 'tabular-nums' }}>
                {value}
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--ink-500)', marginTop: 2 }}>{when}</div>
            </div>
          ))}
        </div>
      </div>

      <div style={S.card}>
        <h2 style={S.h2}>크레딧 사용 추이</h2>
        {/* 기간 줄과 단위 선택을 **한 줄에** 둔다. 아래위로 나누면 두 줄을
            잡아먹는데, 둘은 "지금 무엇을 보고 있나" 하나를 말하는 정보다. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8,
                      flexWrap: 'nowrap', margin: '-4px 0 12px' }}>
          <div style={{ minWidth: 0, flex: 1, overflow: 'hidden' }}>
            <Range inline mode="fixed">{UNITS[creditUnit].note} · 기록이 없는 칸은 0</Range>
          </div>
          <UnitTabs value={creditUnit} onChange={setCreditUnit} compact />
        </div>
        <DailyBars rows={recent} unit={creditUnit} />
      </div>

      {/* 크레딧 환산이 맞는지 확인하는 자리. 종류별 "크레딧당 실제 토큰"이 크게
          벌어지면 CREDITS_VISION 을 조정한다 — 감으로 바꾸지 말 것. */}
      <div style={S.card}>
        <h2 style={S.h2}>크레딧 환산 점검</h2>
        <Range mode="period">
          {data.filters?.ranged ? spanOf(data.filters?.from, data.filters?.to) : `전체 · ${spanOf(P.usage_from, P.usage_to)}`}
        </Range>
        {(data.credit_check || []).length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--ink-500)' }}>토큰이 기록된 AI 사용이 아직 없어요.</div>
        ) : (
          <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr>{['기능', '쓴 횟수', '1회 평균 토큰', '크레딧 1당 토큰'].map(h => <th key={h} style={S.th}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {data.credit_check.map((r: any) => (
                <tr key={r.kind}>
                  <td style={S.td}>{aiKindName(r.kind)}</td>
                  <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(r.n)}</td>
                  <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(r.avg_tokens || 0)}</td>
                  <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>
                    {num(r.tokens_per_credit || 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <div style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
          두 줄의 <b>크레딧당 토큰</b>이 크게 벌어지면 환산이 어긋난 것입니다.
          그때 <code>CREDITS_VISION</code> 을 조정하세요.
        </div>
      </div>

    </PeriodContext.Provider>
  );
};

/**
 * 사용자 표 정렬 — 머리글을 누르면 그 열로 정렬, 한 번 더 누르면 반대로, 세 번째엔 원래 순서(가입 최신순).
 * 숫자·날짜는 큰 것/최근 것부터, 글자는 가나다순부터 시작한다 — 보통 궁금한 쪽이 먼저 오게.
 */
type UserSortKey = 'id' | 'email' | 'nickname' | 'created_at' | 'provider' | 'ingredient_count'
  | 'today_credits' | 'week_credits' | 'week_tokens' | 'plan' | 'deleted_at' | 'manage';
const USER_COLUMNS: { key: UserSortKey; label: string; text?: boolean }[] = [
  { key: 'id', label: 'id' },
  { key: 'email', label: '이메일', text: true },
  { key: 'nickname', label: '닉네임', text: true },
  { key: 'created_at', label: '가입일' },
  { key: 'provider', label: '가입 방법', text: true },
  { key: 'ingredient_count', label: '냉장고 재료' },
  { key: 'today_credits', label: '오늘 쓴 크레딧 / 하루 상한' },
  { key: 'week_credits', label: '이번 주 쓴 크레딧 · 잔액' },
  { key: 'week_tokens', label: '이번 주 토큰' },
  { key: 'plan', label: '플랜', text: true },
  { key: 'deleted_at', label: '탈퇴일' },
  // 관리 열은 버튼뿐이라 "관리자 → 집계 제외 → 나머지" 표시로 정렬한다
  { key: 'manage', label: '관리' },
];
const userSortValue = (u: AdminUser, key: UserSortKey): string | number => {
  switch (key) {
    case 'created_at': return u.created_at ? Date.parse(u.created_at) : 0;
    case 'deleted_at': return u.deleted_at ? Date.parse(u.deleted_at) : 0;
    case 'manage': return (u.is_admin ? 2 : 0) + (u.exclude_from_stats ? 1 : 0);
    case 'email': case 'nickname': case 'provider': case 'plan': return (u[key] || '').toString();
    default: return Number(u[key]) || 0;
  }
};

const Admin: React.FC = () => {
  const navigate = useNavigate();
  const [allowed, setAllowed] = React.useState<boolean | null>(null);
  // 대시보드가 첫 탭이다 — 어드민을 여는 이유는 대개 "지금 어떤 상태지" 이기 때문.
  // 사전은 가끔 손보는 것이라 맨 뒤.
  const [tab, setTab] = React.useState<'overview' | 'dashboard' | 'reels' | 'users' | 'requests' | 'ops' | 'dictionary'>('overview');
  const [users, setUsers] = React.useState<AdminUser[] | null>(null);
  const [policy, setPolicy] = React.useState<any>(null);
  const [keyword, setKeyword] = React.useState('');
  const [showDeleted, setShowDeleted] = React.useState(false);
  const [openId, setOpenId] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sort, setSort] = React.useState<{ key: UserSortKey; dir: 'asc' | 'desc' } | null>(null);
  // 당겨서 새로고침 — 대시보드·요청·운영·사전 탭은 열릴 때 스스로 불러오므로 key 를 바꿔 다시 연다
  const [refreshKey, setRefreshKey] = React.useState(0);

  React.useEffect(() => {
    api('/api/admin/me')
      .then(d => setAllowed(!!d.is_admin))
      .catch(() => setAllowed(false));
  }, []);

  const loadUsers = React.useCallback(() => {
    const params = new URLSearchParams();
    if (keyword.trim()) params.set('q', keyword.trim());
    if (showDeleted) params.set('deleted', '1');
    return api(`/api/admin/users?${params}`)
      .then(d => { setUsers(d.users || []); setPolicy(d.policy || null); })
      .catch(e => setError(e.message));
  }, [keyword, showDeleted]);

  React.useEffect(() => {
    if (allowed && tab === 'users') loadUsers();
  }, [allowed, tab, loadUsers]);

  const refresh = React.useCallback(async () => {
    setError(null);
    if (tab === 'users') await loadUsers();
    else setRefreshKey(k => k + 1);
  }, [tab, loadUsers]);

  const sortedUsers = React.useMemo(() => {
    if (!users || !sort) return users || [];
    const col = USER_COLUMNS.find(c => c.key === sort.key);
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...users].sort((a, b) => {
      const va = userSortValue(a, sort.key), vb = userSortValue(b, sort.key);
      const cmp = col?.text ? String(va).localeCompare(String(vb), 'ko') : (va as number) - (vb as number);
      return cmp !== 0 ? cmp * sign : b.id - a.id;
    });
  }, [users, sort]);

  const toggleSort = (key: UserSortKey) => {
    const first: 'asc' | 'desc' = USER_COLUMNS.find(c => c.key === key)?.text ? 'asc' : 'desc';
    setSort(prev => {
      if (!prev || prev.key !== key) return { key, dir: first };
      if (prev.dir === first) return { key, dir: first === 'asc' ? 'desc' : 'asc' };
      return null; // 세 번째 누르면 원래 순서
    });
  };

  if (allowed === null) {
    return <div style={{ ...S.page, padding: 32 }}>확인 중...</div>;
  }
  if (!allowed) {
    return (
      <div style={{ ...S.page, padding: 32 }}>
        <div style={S.card}>
          <h2 style={S.h2}>관리자만 볼 수 있어요</h2>
          <p style={{ fontSize: 13, color: 'var(--ink-500)', lineHeight: 1.6 }}>
            관리자 계정으로 로그인한 뒤 다시 들어와 주세요.
          </p>
          <button type="button" style={S.btn} onClick={() => navigate('/')}>홈으로</button>
        </div>
      </div>
    );
  }

  return (
    <PullToRefresh onRefresh={refresh}>
    <div style={S.page}>
      {/* 어드민 표 공통(2026-10-17): 표가 화면보다 높으면 표 바깥을 밀 자리가 없어 페이지가 안 내려갔다.
          표 높이를 화면의 60% 남짓으로 묶고, 머리 행·첫 열·맨 아래 합계 행은 스크롤해도 붙어 있게. */}
      <style>{ADMIN_TABLE_CSS}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <h1 style={{ fontSize: 18, fontWeight: 700, margin: 0, flex: 1 }}>쿡매치 어드민</h1>
        <button type="button" style={S.btn} onClick={() => navigate('/')}>앱으로</button>
      </div>

      {/* 탭 줄은 스크롤해도 위에 붙어 있게 — 긴 표를 내려 본 뒤 다른 탭으로 가려고 맨 위까지 올릴 필요가 없다.
          top 은 공통 GNB 높이(56px). 배경을 페이지 배경과 같게 칠해 아래 내용이 비치지 않게 한다. */}
      <div style={{ display: 'flex', gap: 6, position: 'sticky', top: 56, zIndex: 20, overflowX: 'auto',
                    background: 'var(--surface-sub)', margin: '0 -12px 12px', padding: '8px 12px' }}>
        {([['overview', '요약'], ['dashboard', '대시보드'], ['reels', '게시물'], ['users', '사용자'], ['requests', '요청'], ['ops', '운영'], ['dictionary', '사전']] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            style={{
              ...S.btn,
              // 탭이 여섯 개가 돼서 폰에서 「요약」이 두 줄로 꺾였다 — 한 줄로 두고 모자라면 옆으로 민다.
              whiteSpace: 'nowrap', flexShrink: 0,
              background: tab === key ? '#1A1A1E' : '#FFFFFF',
              color: tab === key ? '#FFFFFF' : 'var(--ink-700)',
              border: tab === key ? '1px solid #1A1A1E' : S.btn.border,
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' ? (
        <Overview key={refreshKey} />
      ) : tab === 'dashboard' ? (
        <Dashboard key={refreshKey} />
      ) : tab === 'reels' ? (
        <ReelsTab key={refreshKey} />
      ) : tab === 'requests' ? (
        <Requests key={refreshKey} />
      ) : tab === 'dictionary' ? (
        <Dictionary key={refreshKey} />
      ) : tab === 'ops' ? (
        <Maintenance key={refreshKey} />
      ) : (
        <>
          <PolicyCard policy={policy} />

          <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
            <input
              value={keyword}
              onChange={e => setKeyword(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && loadUsers()}
              placeholder="이메일 · 닉네임 검색"
              style={{ ...S.input, flex: 1 }}
            />
            <button type="button" style={S.btn} onClick={loadUsers}>검색</button>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--ink-500)' }}>
              <input type="checkbox" checked={showDeleted} onChange={e => setShowDeleted(e.target.checked)} />
              탈퇴 포함
            </label>
          </div>

          {error && <div style={{ ...S.card, color: '#D14343' }}>{error}</div>}

          {/* "사용량" 과 "토큰" 이 뭔지 매번 헷갈리므로 표 옆에 적어 둔다. */}
          <div style={{ fontSize: 12, color: 'var(--ink-500)', lineHeight: 1.7, padding: '0 4px 8px' }}>
            <b>오늘 / 이번 주</b>는 <b>쓴 크레딧</b>이에요 — 쿡 AI {policy?.credits?.chat ?? 1}, 쿡 코치 {policy?.credits?.coach ?? 1},
            AI 사진 등록 {policy?.credits?.vision ?? 2}, 식단 짜기 {policy?.credits?.plan ?? 3}.
            사용자에게 보이는 숫자가 이것이고, 막히는 것도 이 단위예요 —
            <b> 잔액</b>이 0이 되거나 그날 <b>하루 상한</b>만큼 썼으면 못 써요.
            <br />
            <b>토큰</b>은 LLM 이 실제로 쓴 양(원가)이에요. 화면엔 안 나오고,
            "사진 2크레딧이 적정한가" 를 감이 아니라 근거로 판단하려고 기록만 합니다.
            아직 아무도 AI 를 안 썼다면 전부 0 입니다.
          </div>

          <div style={{ ...S.card, padding: 0, overflowX: 'auto' }}>
            <div className="adm-scroll"><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 760 }}>
              <thead>
                <tr>
                  {USER_COLUMNS.map(c => {
                    const on = sort?.key === c.key;
                    return (
                      <th key={c.key} style={{ ...S.th, padding: 0 }}
                          aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" onClick={() => toggleSort(c.key)}
                                style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%',
                                         boxSizing: 'border-box', padding: '8px 10px',
                                         color: on ? '#1A1A1E' : 'var(--ink-500)', fontWeight: on ? 700 : 600 }}>
                          {c.label}
                          <span style={{ marginLeft: 3, opacity: on ? 1 : 0.35 }}>
                            {on ? (sort!.dir === 'asc' ? '▲' : '▼') : '↕'}
                          </span>
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {sortedUsers.map(u => (
                  <React.Fragment key={u.id}>
                    <tr style={{ opacity: u.deleted_at ? 0.5 : 1 }}>
                      <td style={S.td}>{u.id}</td>
                      <td style={S.td}>
                        {u.email}
                        {u.is_admin && (
                          <span style={{
                            marginLeft: 6, fontSize: 10, fontWeight: 700, padding: '1px 6px',
                            borderRadius: 9999, background: '#FFD600', color: '#1A1A1E',
                          }}>
                            admin
                          </span>
                        )}
                        {/* 집계에서 뺀 계정은 표에서 바로 보이게 — 전엔 "자세히"를 열어야만 알 수 있어서
                            뺀 계정을 다시 넣으려 해도 어느 것인지 찾기 어려웠다 */}
                        {u.exclude_from_stats && (
                          <span style={{
                            marginLeft: 6, fontSize: 10, fontWeight: 700, padding: '1px 6px',
                            borderRadius: 9999, background: 'var(--line-200)', color: 'var(--ink-700)',
                          }}>
                            집계 제외
                          </span>
                        )}
                      </td>
                      <td style={S.td}>{u.nickname}</td>
                      <td style={S.td}>{shortDate(u.created_at)}</td>
                      <td style={S.td}>{u.provider}</td>
                      <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{u.ingredient_count}</td>
                      <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>
                        {u.today_credits} / {u.daily_cap}
                      </td>
                      <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>
                        {u.week_credits} · 잔액 {u.balance}
                      </td>
                      <td style={{ ...S.td, fontVariantNumeric: 'tabular-nums' }}>{num(u.week_tokens)}</td>
                      <td style={S.td}>{u.plan}</td>
                      <td style={{ ...S.td, color: '#D14343' }}>{shortDate(u.deleted_at)}</td>
                      <td style={S.td}>
                        <button
                          type="button"
                          style={{ ...S.btn, height: 28, padding: '0 10px' }}
                          onClick={() => setOpenId(openId === u.id ? null : u.id)}
                        >
                          {openId === u.id ? '닫기' : '자세히'}
                        </button>
                      </td>
                    </tr>
                    {openId === u.id && (
                      <tr>
                        <td colSpan={12} style={{ padding: 14, background: 'var(--surface-sub)' }}>
                          {/* 표는 가로로 스크롤되지만 상세 패널까지 늘어나면
                              내용이 화면 밖으로 나간다. 보이는 폭에 묶어 둔다. */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 14,
                                        maxWidth: 'min(560px, calc(100vw - 60px))' }}>
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>한도 조정</div>
                              <QuotaEditor user={u} onSaved={loadUsers} />
                            </div>
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>관리자 권한</div>
                              <AdminToggle user={u} onChanged={loadUsers} />
                            </div>
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>대시보드 집계</div>
                              <StatsExcludeToggle user={u} onChanged={loadUsers} />
                            </div>
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>최근 사용 이력</div>
                              <UsageHistory userId={u.id} />
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table></div>
          </div>

          {users && users.length === 0 && (
            <div style={S.card}>조건에 맞는 사용자가 없어요.</div>
          )}
        </>
      )}
    </div>
    </PullToRefresh>
  );
};

export default Admin;
