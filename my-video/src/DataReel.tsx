import React from "react";
import { AbsoluteFill, Easing, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { AppIcon, FONT_FAMILY, INK, WHITE, Wordmark, useCustomFont } from "./shared";
import artJson from "./dataReelArt.json";

/**
 * 형식 ④ 데이터 순위 릴스 — **스레드에 올린 글을 그대로** 영상으로 옮긴다(2026-12-30 사용자).
 * 다음 편은 아래 spec 만 새로 쓴다(글의 문장·순위·숫자를 바꾸지 않는다). 재료 그림은 앱 그림(ingredientArt.ts)에서 뽑은 dataReelArt.json.
 * 첫 프레임에 질문이 다 보여야 한다(인스타 커버). 위 220px·아래 380px 는 인스타 버튼에 가리므로 비워 둔다.
 */
const ART = artJson as Record<string, { bg: string; svg: string }>;
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

type Item = { name: string; pct: number; color: string };
export type RankSpec = {
  id: string;
  hook: [string, string]; // 스레드 첫 문장(두 줄로)
  notThis: { name: string; line: string }; // 「소금 아님」
  answer: string; // 「마늘이야」
  note: string; // 1위가 나온 뒤 한 줄
  items: Item[]; // 1위부터
};

export const GARLIC: RankSpec = {
  id: "DataRankGarlic", // 스레드 t02
  hook: ["집밥에 제일 많이", "들어가는 거 뭔지 알아?"],
  notThis: { name: "소금", line: "소금 아님" },
  answer: "마늘이야",
  note: "레시피 절반 넘게 들어가",
  items: [
    { name: "마늘", pct: 54, color: "#B79BC4" },
    { name: "소금", pct: 50, color: "#6FB2DE" },
    { name: "간장", pct: 45, color: "#8A5A44" },
    { name: "대파", pct: 36, color: "#6DBB5C" },
    { name: "양파", pct: 34, color: "#E3A257" },
  ],
};

const HOOK = 78; // 질문 화면
const GAP = 38; // 5위 → 2위 사이
const SUSPENSE = 36; // 2위 뒤 1위까지 뜸
const HOLD = 96; // 1위가 나온 뒤 다 보이는 시간
const OUTRO = 96;
const rankAt = (rank: number, n: number) => 12 + (n - rank) * GAP + (rank === 1 ? SUSPENSE : 0);
export const rankTotal = (s: RankSpec) => HOOK + rankAt(1, s.items.length) + HOLD + OUTRO;

const Art: React.FC<{ name: string; size: number }> = ({ name, size }) => (
  <div style={{ width: size, height: size, borderRadius: size * 0.28, background: ART[name].bg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
    <svg viewBox="0 0 48 48" width={size * 0.74} height={size * 0.74} dangerouslySetInnerHTML={{ __html: ART[name].svg }} />
  </div>
);

const Hook: React.FC<{ s: RankSpec }> = ({ s }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cross = interpolate(f, [30, 42], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const pop = spring({ frame: f - 38, fps, config: { damping: 13, mass: 0.6 } });
  return (
    <AbsoluteFill style={{ alignItems: "center" }}>
      <div style={{ position: "absolute", top: 380, textAlign: "center", fontSize: 112, lineHeight: 1.28, color: INK, letterSpacing: -2 }}>
        {s.hook[0]}<br />{s.hook[1]}
      </div>
      <div style={{ position: "absolute", top: 800, width: 420, height: 420 }}>
        <Art name={s.notThis.name} size={420} />
        <svg viewBox="0 0 100 100" style={{ position: "absolute", inset: 0 }}>
          <path d="M14 14L86 86M86 14L14 86" stroke="#E5483B" strokeWidth={8} strokeLinecap="round" fill="none" strokeDasharray={204} strokeDashoffset={204 * (1 - cross)} opacity={cross > 0 ? 1 : 0} />
        </svg>
      </div>
      <div style={{ position: "absolute", top: 1275, fontSize: 104, color: "#E5483B", opacity: Math.min(1, pop), transform: `scale(${0.7 + 0.3 * pop})` }}>{s.notThis.line}</div>
    </AbsoluteFill>
  );
};

const Row: React.FC<{ item: Item; rank: number; at: number; max: number }> = ({ item, rank, at, max }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const first = rank === 1;
  const shown = f >= at;
  const inP = spring({ frame: f - at, fps, config: { damping: first ? 11 : 18, mass: 0.6 } });
  const grow = interpolate(f, [at + 2, at + (first ? 26 : 20)], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const h = first ? 250 : 172;
  const wait = first && !shown ? 1 + Math.sin(f / 4) * 0.03 : 1;
  const art = first ? 190 : 132;
  const BAR = first ? 560 : 600;
  return (
    <div style={{ height: h, display: "flex", alignItems: "center", gap: 30, padding: "0 44px 0 34px", borderRadius: 44, background: first ? "#FFFFFF" : "transparent", boxShadow: first ? "0 10px 40px rgba(26,26,30,.09)" : "none" }}>
      <div style={{ width: 58, fontSize: first ? 92 : 66, color: INK, textAlign: "center", opacity: shown || first ? 1 : 0.25 }}>{rank}</div>
      {shown ? (
        <div style={{ transform: `scale(${0.6 + 0.4 * inP})`, opacity: Math.min(1, inP * 1.4) }}><Art name={item.name} size={art} /></div>
      ) : (
        <div style={{ width: art, height: art, borderRadius: art * 0.28, background: "rgba(26,26,30,.06)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: art * 0.6, color: "rgba(26,26,30,.35)", transform: `scale(${wait})`, flexShrink: 0 }}>?</div>
      )}
      <div style={{ flex: 1, opacity: shown ? 1 : 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", width: BAR, color: INK }}>
          <span style={{ fontSize: first ? 96 : 66 }}>{item.name}</span>
          <span style={{ fontSize: first ? 84 : 56, fontVariantNumeric: "tabular-nums" }}>{Math.round(item.pct * grow)}%</span>
        </div>
        <div style={{ marginTop: 10, width: BAR, height: first ? 34 : 24, borderRadius: 20 }}>
          <div style={{ width: `${(item.pct / max) * 100 * grow}%`, height: "100%", borderRadius: 20, background: item.color }} />
        </div>
      </div>
    </div>
  );
};

const Chart: React.FC<{ s: RankSpec }> = ({ s }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const n = s.items.length;
  const win = rankAt(1, n);
  const ans = spring({ frame: f - win, fps, config: { damping: 12, mass: 0.6 } });
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", top: 245, left: 0, right: 0, height: 210, textAlign: "center", color: INK }}>
        {f < win ? (
          <div style={{ fontSize: 76, lineHeight: "210px" }}>집밥에 많이 들어가는 재료</div>
        ) : (
          <div style={{ transform: `scale(${0.75 + 0.25 * ans})` }}>
            <div style={{ fontSize: 118, lineHeight: 1.15 }}>{s.answer}</div>
            <div style={{ fontSize: 56, color: "rgba(26,26,30,.6)" }}>{s.note}</div>
          </div>
        )}
      </div>
      <div style={{ position: "absolute", top: 485, left: 50, right: 50, display: "flex", flexDirection: "column", gap: 10 }}>
        {s.items.map((it, i) => <Row key={it.name} item={it} rank={i + 1} at={rankAt(i + 1, n)} max={60} />)}
      </div>
    </AbsoluteFill>
  );
};

const Outro: React.FC = () => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const a = spring({ frame: f, fps, config: { damping: 20, mass: 0.7 } });
  const b = interpolate(f, [16, 30], [0, 1], clamp);
  return (
    <AbsoluteFill style={{ background: WHITE, alignItems: "center", color: INK }}>
      <div style={{ position: "absolute", top: 470, display: "flex", flexDirection: "column", alignItems: "center", gap: 26, opacity: Math.min(1, a), transform: `scale(${0.92 + 0.08 * a})` }}>
        <AppIcon size={260} />
        <Wordmark size={80} />
      </div>
      <div style={{ position: "absolute", top: 930, textAlign: "center", fontSize: 78, lineHeight: 1.35, opacity: Math.min(1, a) }}>쿡매치에 모인<br />레시피 약 5만 개로 셌어</div>
      <div style={{ position: "absolute", top: 1230, textAlign: "center", fontSize: 60, color: "rgba(26,26,30,.6)", opacity: b }}>너네 집 1위는 뭐야?</div>
    </AbsoluteFill>
  );
};

export const DataRank: React.FC<{ s: RankSpec }> = ({ s }) => {
  useCustomFont();
  const chart = rankAt(1, s.items.length) + HOLD;
  return (
    <AbsoluteFill style={{ background: "#F6F4F0", fontFamily: FONT_FAMILY }}>
      <Sequence durationInFrames={HOOK}><Hook s={s} /></Sequence>
      <Sequence from={HOOK} durationInFrames={chart}><Chart s={s} /></Sequence>
      <Sequence from={HOOK + chart} durationInFrames={OUTRO}><Outro /></Sequence>
    </AbsoluteFill>
  );
};

export const DATA_REELS = [GARLIC];
