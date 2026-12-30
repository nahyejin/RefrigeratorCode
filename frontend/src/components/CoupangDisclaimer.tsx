import * as React from 'react';

/**
 * 쿠팡 파트너스 고지 — **앱 전체가 이 한 문장을 쓴다**(2026-12-30 통일). 고칠 때도 여기만 고친다.
 *
 * 「받을 수 있어요」로 쓰지 않는다: 공정위 추천·보증 심사지침(2024-12-01 시행)이 '수수료를 지급받을 수 있음' 같은
 * 조건부 표현을 명확하지 않은 표시의 예로 든다. 짧게 줄이되 "받아요"로 단정한다.
 *
 * 붙이는 곳은 **광고가 실제로 나오는 자리마다**, 누르기 전에 보이는 곳. 광고가 없으면 문구도 없다.
 */
export const COUPANG_NOTE = '쿠팡 파트너스 활동으로 수수료를 받아요';

const CoupangDisclaimer: React.FC<{ style?: React.CSSProperties }> = ({ style }) => (
  <p style={{ margin: 0, fontSize: 11, lineHeight: 1.45, color: 'var(--ink-500)', wordBreak: 'keep-all', ...style }}>{COUPANG_NOTE}</p>
);

export default CoupangDisclaimer;
