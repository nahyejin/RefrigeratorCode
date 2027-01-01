import React, { useEffect, useState } from "react";
import { AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { AppIcon, WHITE, Wordmark } from "./shared";

/**
 * 형식 ④ 데이터 릴스(v2, 2026-12-30) — 조회수 높은 쇼츠를 보고 정한 틀.
 * 꽉 찬 음식 화면(무료 스톡, 직접 찍은 영상은 쓰지 않는다) + 첫 프레임부터 굵은 두세 줄 + 나레이션 + 2~8글자씩 끊는 가운데 자막 + 1~2.5초마다 컷.
 * 주제·숫자는 스레드에 올린 글에서만 가져온다. 다음 편은 아래 spec 만 새로 쓴다(시각은 scripts/gen_tts_shock.py 의 words.json).
 */
// Black Han Sans(SIL OFL) — 클라우드에서는 구글 글꼴 서버에서 못 받아 저장소에 둔다
const fontFamily = "BlackHanSansLocal";
const useShockFont = () => {
  const [h] = useState(() => delayRender("Black Han Sans"));
  useEffect(() => {
    const load = (name: string, file: string) => new FontFace(name, `url(${staticFile(file)})`).load().then((x) => document.fonts.add(x));
    Promise.all([load(fontFamily, "BlackHanSans-Regular.ttf"), load(CALM, "IBMPlexSansKR-SemiBold.ttf")]).then(() => continueRender(h));
  }, [h]);
};
const FPS = 30;
const Y = "#FFE100", R = "#FF3B30";
type Line = { t: string; c?: string };
export type ShockSpec = {
  id: string; dir: string; total: number;
  hook: { lines: Line[]; until: number };
  shots: { src: string; at: number; from: number; zoom?: [number, number]; x?: number; y?: number }[]; // at = 화면 시작 초, from = 원본 시작 초
  caps: { at: number; to: number; lines: Line[]; big?: boolean; size?: number; count?: { to: number; end: number; note?: string } }[]; // count = 0 부터 to 까지 end 초에 다 올라가는 숫자(2026-12-31 사용자)
  sfx: { at: number; src: "boom" | "whoosh" | "pop"; vol: number }[];
  card?: { title: string; from: number; to: number; rows: { at: number; a: string; b: string; hot?: boolean }[]; note?: { at: number; t: string }; save: { at: number; t: string } }; // 저장용 공식
  ad: number; // 앞부분 말이 끝나는 초 = 공통 앱 소개(10초)가 시작하는 초. total = ad + 9.6
};

// 원래 녹음 시각(words.json) → 1.08배 빠르게 한 화면 시각
const k = (t: number) => t / 1.08;
export const SUGAR: ShockSpec = {
  id: "ShockSugar", dir: "shock_sugar", total: 27.8, // 스레드 t01 + 레시피 450개의 양념 중앙값(=가장 많은 값)
  hook: { lines: [{ t: "다들 말 안 하고" }, { t: "김치찌개에", c: Y }, { t: "이거 넣고 있었음", c: R }], until: k(3.38) },
  shots: [
    { src: "stew", at: 0, from: 0, zoom: [1, 1.12] },
    { src: "kimchi", at: k(1.8), from: 0.5, zoom: [1.15, 1.25] },
    { src: "sugar", at: k(3.38), from: 0.2, zoom: [1.1, 1.25] },
    { src: "kimchi", at: k(5.0), from: 2.4, zoom: [1.25, 1.35], y: -6 },
    { src: "stew", at: k(6.4), from: 2, zoom: [1.35, 1.5], x: -8 },
    { src: "stew", at: k(7.42), from: 3.4, zoom: [1, 1.08] },
    { src: "kimchi", at: k(9.5), from: 0, zoom: [1.3, 1.45], y: -8 },
    { src: "stew", at: k(12.4), from: 0.2, zoom: [1.1, 1.2] },
    { src: "sugar", at: k(16.0), from: 0.2, zoom: [1.15, 1.25] },
    { src: "stew", at: k(17.98), from: 3.5, zoom: [1.2, 1.3] },
  ],
  caps: [
    { at: k(3.38), to: k(5.0), lines: [{ t: "설탕", c: Y }], big: true },
    { at: k(5.0), to: k(6.0), lines: [{ t: "김치찌개 레시피" }] },
    { at: k(6.0), to: k(7.42), lines: [{ t: "450개", c: Y }, { t: "다 봤더니" }] },
    { at: k(7.42), to: k(9.5), lines: [{ t: "절반 넘게", c: Y }, { t: "설탕을 넣음" }] },
    { at: k(9.5), to: k(10.9), lines: [{ t: "제일 많이 쓰는" }] },
    { at: k(10.9), to: k(12.4), lines: [{ t: "양념 비율", c: Y }] },
  ],
  card: {
    title: "김치찌개 양념 공식", from: k(12.4), to: k(19.6),
    rows: [
      { at: k(12.5), a: "물", b: "500ml" }, { at: k(13.44), a: "고춧가루", b: "1스푼" }, { at: k(14.54), a: "다진마늘", b: "1스푼" },
      { at: k(15.4), a: "국간장", b: "1스푼" }, { at: k(16.46), a: "설탕", b: "반 스푼", hot: true },
    ],
    save: { at: k(17.98), t: "저장해두세요" },
  },
  ad: k(19.6),
  sfx: [
    { at: 0, src: "boom", vol: 0.5 }, { at: k(1.72), src: "whoosh", vol: 0.25 }, { at: k(3.38), src: "boom", vol: 0.8 }, { at: k(4.92), src: "whoosh", vol: 0.22 },
    { at: k(6.0), src: "pop", vol: 0.3 }, { at: k(7.42), src: "boom", vol: 0.6 }, { at: k(9.42), src: "whoosh", vol: 0.25 },
    { at: k(12.5), src: "pop", vol: 0.35 }, { at: k(13.44), src: "pop", vol: 0.35 }, { at: k(14.54), src: "pop", vol: 0.35 }, { at: k(15.4), src: "pop", vol: 0.35 },
    { at: k(16.46), src: "boom", vol: 0.55 }, { at: k(19.52), src: "whoosh", vol: 0.3 },
  ],
};

const j = (t: number) => t / 1.2; // 이 편은 천천히 읽혀 1.2배
export const TTEOKGUK: ShockSpec = {
  id: "ShockTteokguk", dir: "shock_tteokguk", total: 30.7, // 스레드 t03 + 소고기 떡국 레시피의 가장 많은 값
  hook: { lines: [{ t: "떡국 국물 1위" }, { t: "사골 아님", c: R }], until: j(1.45) },
  shots: [
    { src: "bowl", at: 0, from: 0, zoom: [1, 1.1] },
    { src: "bone", at: j(1.45), from: 0.3, zoom: [1, 1.1] },
    { src: "egg", at: j(3.38), from: 0, zoom: [1.12, 1.2] },
    { src: "soups", at: j(4.55), from: 0.5, zoom: [1, 1.08] },
    { src: "bowl", at: j(5.76), from: 0, zoom: [1.3, 1.45] },
    { src: "beef", at: j(8.1), from: 0, zoom: [1, 1.06] },
    { src: "beef", at: j(9.0), from: 0, zoom: [1.5, 1.6], x: 6, y: -10 },
    { src: "anchovy", at: j(9.98), from: 0, zoom: [1, 1.12] },
    { src: "egg", at: j(11.9), from: 0, zoom: [1.2, 1.3], y: -5 },
    { src: "beef", at: j(13.94), from: 0, zoom: [1.1, 1.2] },
    { src: "pot", at: j(15.2), from: 1, zoom: [1.1, 1.2] },
    { src: "bowl", at: j(17.0), from: 0, zoom: [1.1, 1.2] },
    { src: "onion", at: j(19.4), from: 0.5, zoom: [1.1, 1.2] },
    { src: "egg", at: j(22.0), from: 0, zoom: [1.1, 1.2] },
  ],
  caps: [
    { at: j(1.45), to: j(2.06), lines: [{ t: "사골은" }], size: 200 },
    { at: j(2.06), to: j(3.38), lines: [{ t: "넷 중 하나도", c: R }, { t: "안 됨", c: R }], size: 180 },
    { at: j(3.38), to: j(4.55), lines: [{ t: "구독 50만 이상", c: Y }, { t: "요리 유튜버" }], size: 150 },
    { at: j(4.55), to: j(5.76), lines: [{ t: "네이버" }, { t: "인플루언서", c: Y }], size: 170 },
    { at: j(5.76), to: j(8.1), lines: [{ t: "인기 레시피" }], size: 150, count: { to: 50000, end: j(7.3), note: "요리 블로그 포함" } },
    { at: j(8.1), to: j(9.0), lines: [{ t: "1위는" }], size: 220 },
    { at: j(9.0), to: j(9.98), lines: [{ t: "1위" }, { t: "소고기", c: Y }], size: 260 },
    { at: j(9.98), to: j(11.9), lines: [{ t: "2위" }, { t: "멸치", c: Y }], size: 220 },
    { at: j(11.9), to: j(13.94), lines: [{ t: "1위 소고기 떡국", c: Y }, { t: "레시피만" }], size: 140 },
    { at: j(13.94), to: j(15.2), lines: [{ t: "전부 모아서" }], size: 180 },
    { at: j(15.2), to: j(17.0), lines: [{ t: "가장 많이 쓰는" }, { t: "비율", c: Y }], size: 140 },
  ],
  card: {
    title: "소고기 떡국 비율", from: j(17.0), to: j(25.1),
    rows: [
      { at: j(17.2), a: "떡국떡", b: "400g" }, { at: j(18.24), a: "소고기", b: "100g" }, { at: j(19.5), a: "국간장", b: "1스푼", hot: true },
      { at: j(20.3), a: "액젓", b: "1스푼", hot: true }, { at: j(20.8), a: "참기름", b: "1스푼", hot: true }, { at: j(21.36), a: "다진마늘", b: "1스푼", hot: true },
    ],
    save: { at: j(23.2), t: "내일 아침용 저장" },
  },
  ad: j(25.2),
  sfx: [
    { at: 0, src: "boom", vol: 0.5 }, { at: j(2.3), src: "boom", vol: 0.55 }, { at: j(3.3), src: "whoosh", vol: 0.22 }, { at: j(4.62), src: "pop", vol: 0.3 },
    ...[5.82, 6.0, 6.18, 6.36, 6.54, 6.72, 6.9, 7.08].map((t) => ({ at: j(t), src: "pop" as const, vol: 0.14 })), { at: j(7.3), src: "boom", vol: 0.6 },
    { at: j(9.0), src: "boom", vol: 0.8 }, { at: j(9.98), src: "pop", vol: 0.35 }, { at: j(11.8), src: "whoosh", vol: 0.25 }, { at: j(13.94), src: "pop", vol: 0.3 },
    { at: j(17.2), src: "pop", vol: 0.35 }, { at: j(18.24), src: "pop", vol: 0.35 }, { at: j(19.5), src: "pop", vol: 0.35 }, { at: j(20.3), src: "pop", vol: 0.35 },
    { at: j(20.8), src: "pop", vol: 0.35 }, { at: j(21.36), src: "pop", vol: 0.35 }, { at: j(22.1), src: "boom", vol: 0.45 }, { at: j(25.1), src: "whoosh", vol: 0.3 },
  ],
};

const q = (t: number) => t / 1.25;
export const TTEOKBOKKI: ShockSpec = {
  id: "ShockTteokbokki", dir: "shock_tteokbokki", total: 32.3, // 스레드 w1231-8 + 떡볶이 레시피의 가장 많은 값(틀 ④ 외우는 공식)
  hook: { lines: [{ t: "떡볶이 양념" }, { t: "숫자 하나면 끝", c: R }], until: q(2.1) },
  shots: [
    { src: "bowl", at: 0, from: 0, zoom: [1, 1.12] },
    { src: "mix", at: q(2.1), from: 0, zoom: [1.05, 1.2] },
    { src: "pot", at: q(3.6), from: 0, zoom: [1, 1.08] },
    { src: "table", at: q(4.72), from: 0, zoom: [1, 1.08] },
    { src: "plate", at: q(5.84), from: 0, zoom: [1, 1.14] },
    { src: "bowl", at: q(7.62), from: 0, zoom: [1.3, 1.36] },
    { src: "jar", at: q(8.34), from: 0, zoom: [1.1, 1.18] },
    { src: "mix", at: q(9.26), from: 0, zoom: [1.35, 1.42] },
    { src: "soy", at: q(9.92), from: 0, zoom: [1, 1.06] },
    { src: "sugar", at: q(10.46), from: 0.2, zoom: [1.1, 1.18] },
    { src: "pot", at: q(11.14), from: 0, zoom: [1.25, 1.35] },
    { src: "mix", at: q(12.24), from: 0, zoom: [1.1, 1.25] },
    { src: "fry", at: q(14.2), from: 0, zoom: [1, 1.1] },
    { src: "noodle", at: q(16.28), from: 0, zoom: [1.05, 1.15] },
    { src: "bowl", at: q(18.2), from: 0, zoom: [1.1, 1.2] },
    { src: "pot", at: q(20.3), from: 0, zoom: [1.1, 1.2] },
    { src: "plate", at: q(23.72), from: 0, zoom: [1.1, 1.2] },
  ],
  caps: [
    { at: q(2.1), to: q(3.6), lines: [{ t: "전부" }, { t: "2스푼", c: Y }], size: 270 },
    { at: q(3.6), to: q(4.72), lines: [{ t: "구독 50만 이상", c: Y }, { t: "요리 유튜버" }], size: 150 },
    { at: q(4.72), to: q(5.84), lines: [{ t: "네이버" }, { t: "인플루언서", c: Y }], size: 170 },
    { at: q(5.84), to: q(7.62), lines: [{ t: "인기 레시피" }], size: 150, count: { to: 50000, end: q(7.0), note: "요리 블로그 포함" } },
    { at: q(7.62), to: q(8.34), lines: [{ t: "떡볶이는" }], size: 200 },
    { at: q(8.34), to: q(9.26), lines: [{ t: "고추장", c: Y }], size: 250 },
    { at: q(9.26), to: q(9.92), lines: [{ t: "고춧가루", c: Y }], size: 230 },
    { at: q(9.92), to: q(10.46), lines: [{ t: "간장", c: Y }], size: 250 },
    { at: q(10.46), to: q(11.14), lines: [{ t: "설탕", c: Y }], size: 250 },
    { at: q(11.14), to: q(12.24), lines: [{ t: "가장 많이" }, { t: "쓰는 양이" }], size: 180 },
    { at: q(12.24), to: q(14.2), lines: [{ t: "넷 다" }, { t: "2스푼", c: Y }], size: 270 },
    { at: q(14.2), to: q(16.28), lines: [{ t: "떡볶이 레시피만", c: Y }, { t: "전부 모아서" }], size: 145 },
    { at: q(16.28), to: q(18.2), lines: [{ t: "떡이랑 물 양까지", c: Y }], size: 135 },
  ],
  card: {
    title: "떡볶이 양념 공식", from: q(18.2), to: 22.7,
    rows: [
      { at: q(18.24), a: "떡볶이떡", b: "300g" }, { at: q(19.18), a: "물", b: "500ml" }, { at: q(20.32), a: "고추장", b: "2스푼", hot: true },
      { at: q(20.92), a: "고춧가루", b: "2스푼", hot: true }, { at: q(21.5), a: "간장", b: "2스푼", hot: true }, { at: q(21.96), a: "설탕", b: "2스푼", hot: true },
    ],
    note: { at: q(23.9), t: "5개 중 1개는 다시다도" },
    save: { at: q(26.2), t: "떡볶이 할 때 보게 저장" },
  },
  ad: 22.7,
  sfx: [
    { at: 0, src: "boom", vol: 0.5 }, { at: q(2.5), src: "boom", vol: 0.75 }, { at: q(3.5), src: "whoosh", vol: 0.22 }, { at: q(4.76), src: "pop", vol: 0.3 },
    ...[5.9, 6.06, 6.22, 6.38, 6.54, 6.7, 6.86].map((t) => ({ at: q(t), src: "pop" as const, vol: 0.14 })), { at: q(7.0), src: "boom", vol: 0.6 },
    ...[8.34, 9.28, 9.94, 10.48].map((t) => ({ at: q(t), src: "pop" as const, vol: 0.35 })), { at: q(12.88), src: "boom", vol: 0.75 }, { at: q(14.1), src: "whoosh", vol: 0.25 },
    ...[18.24, 19.18, 20.32, 20.92, 21.5, 21.96].map((t) => ({ at: q(t), src: "pop" as const, vol: 0.35 })), { at: q(23.04), src: "boom", vol: 0.45 }, { at: q(24.84), src: "pop", vol: 0.35 }, { at: q(28.0), src: "whoosh", vol: 0.3 },
  ],
};

const Txt: React.FC<{ lines: Line[]; size: number; from: number }> = ({ lines, size, from }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = from === 0 ? 1 : spring({ frame: f - Math.round(from * FPS), fps, config: { damping: 12, mass: 0.35, stiffness: 220 } });
  return (
    <div style={{ textAlign: "center", fontFamily, lineHeight: 1.16, transform: `scale(${0.72 + 0.28 * p})` }}>
      {lines.map((l) => (
        <div key={l.t} style={{ fontSize: size, color: l.c ?? WHITE, WebkitTextStroke: `${size * 0.17}px #000`, paintOrder: "stroke fill", filter: "drop-shadow(0 8px 10px rgba(0,0,0,.5))", whiteSpace: "nowrap" }}>{l.t}</div>
      ))}
    </div>
  );
};

// 0 → to 로 올라가는 큰 숫자. 자릿수가 바뀌어도 흔들리지 않게 숫자 칸 너비를 고정한다
const Count: React.FC<{ from: number; c: { to: number; end: number; note?: string } }> = ({ from, c }) => {
  const f = useCurrentFrame();
  const a = Math.round(from * FPS), b = Math.round(c.end * FPS);
  const p = interpolate(f, [a, b], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const n = p >= 1 ? c.to : Math.round(c.to * (1 - (1 - p) ** 2) / 7) * 7; // 끝에서 천천히
  const pop = 1 + 0.14 * interpolate(f, [b, b + 3, b + 9], [0, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const size = 270;
  const edge: React.CSSProperties = { WebkitTextStroke: `${size * 0.15}px #000`, paintOrder: "stroke fill", filter: "drop-shadow(0 8px 10px rgba(0,0,0,.5))" };
  return (
    <div style={{ textAlign: "center", fontFamily, whiteSpace: "nowrap" }}>
      <div style={{ fontSize: size, lineHeight: 1.1, color: Y, transform: `scale(${pop})`, ...edge }}>
        {[...n.toLocaleString("en-US")].map((ch, i) => <span key={i} style={{ display: "inline-block", width: ch === "," ? "0.3em" : "0.6em" }}>{ch}</span>)}
      </div>
      {c.note && <div style={{ fontSize: 64, color: WHITE, marginTop: 14, WebkitTextStroke: "11px #000", paintOrder: "stroke fill" }}>{c.note}</div>}
    </div>
  );
};

const Card: React.FC<{ c: NonNullable<ShockSpec["card"]> }> = ({ c }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = (at: number) => spring({ frame: f - Math.round(at * FPS), fps, config: { damping: 13, mass: 0.35, stiffness: 220 } });
  return (
    <AbsoluteFill style={{ background: "rgba(0,0,0,.35)", fontFamily }}>
      <div style={{ position: "absolute", top: 330, left: 0, right: 0 }}><Txt lines={[{ t: c.title, c: Y }]} size={c.title.length > 10 ? 94 : 112} from={c.from} /></div>
      <div style={{ position: "absolute", top: 510, left: 80, right: 80, display: "flex", flexDirection: "column", gap: c.rows.length > 5 ? 14 : 18 }}>
        {c.rows.map((r) => (
          <div key={r.a} style={{ height: c.rows.length > 5 ? 122 : 146, borderRadius: 28, padding: "0 48px", display: "flex", alignItems: "center", justifyContent: "space-between", background: r.hot ? Y : "rgba(255,255,255,.95)", color: "#111", fontSize: c.rows.length > 5 ? 78 : 88, opacity: f >= Math.round(r.at * FPS) ? 1 : 0, transform: `scale(${0.8 + 0.2 * pop(r.at)})` }}>
            <span>{r.a}</span><span style={{ color: r.hot ? "#111" : R }}>{r.b}</span>
          </div>
        ))}
      </div>
      {c.note && f >= c.note.at * FPS && f < c.save.at * FPS && <div style={{ position: "absolute", top: 1360, left: 0, right: 0 }}><Txt lines={[{ t: c.note.t }]} size={104} from={c.note.at} /></div>}
      {f >= c.save.at * FPS && <div style={{ position: "absolute", top: 1360, left: 0, right: 0 }}><Txt lines={[{ t: c.save.t }]} size={104} from={c.save.at} /></div>}
    </AbsoluteFill>
  );
};

/**
 * 끝의 앱 소개 — 모든 편 공통 10초(2026-12-30 사용자: 글자 많고 길다, 노란 글씨+검정 테두리는 너무 튄다).
 * 잘된 영상처럼 짧고 차분하게: 근거 한 줄 → 이름 → 화면만 휙휙 → 검색. 앞부분의 굵은 자막 글꼴은 여기서 쓰지 않는다.
 */
const CALM = "IBMPlexSansKRLocal";
const BEATS = [
  { at: 3.55, img: "app3", t: "사진 찍으면 재료 등록", sub: "제품 · 구매 목록 · 영수증 모두" },
  { at: 5.15, img: "app1", t: "냉장고 재고 관리", sub: "곧 상할 재료부터" },
  { at: 5.95, img: "app4", t: "AI 메뉴 추천", sub: "내 재료 기반으로" },
  { at: 6.72, img: "app6", t: "AI 요리 코치", sub: "하다가 막히면" },
  { at: 7.5, img: "app7", t: "지금 싼 제철 재료", sub: "추천까지" },
];
// 소리의 첫 문장(「레시피 5만 개를 분석한 결과예요」, 1.8초)은 건너뛴다 — 출처는 앞부분에서 50만 유튜버까지 다 말한다(2026-12-31 사용자)
const AD_SKIP = 54;
// 로고 화면을 0.9초 더 보여 준다 — 소리 없이 보는 사람이 「이 앱에서 찾았어요」를 읽을 시간(2027-01-01 사용자)
const AD_SPLIT = 103, AD_HOLD = 27; // 원래 소리의 103프레임(3.43초, 말 사이 빈 곳)에서 27프레임 멈춤
const Ad: React.FC = () => {
  const g = useCurrentFrame() + AD_SKIP;
  const f = g < AD_SPLIT ? g : Math.max(AD_SPLIT, g - AD_HOLD);
  const t = f / FPS;
  const { fps } = useVideoConfig();
  const show = (at: number) => spring({ frame: f - Math.round(at * FPS), fps, config: { damping: 22, mass: 0.5, stiffness: 160 } });
  const rise = (at: number) => ({ opacity: Math.min(1, show(at)), transform: `translateY(${(1 - show(at)) * 26}px)` });
  const beat = t >= 8.4 ? undefined : [...BEATS].reverse().find((b) => t >= b.at);
  const mid: React.CSSProperties = { position: "absolute", left: 0, right: 0, textAlign: "center" };
  return (
    <AbsoluteFill style={{ background: "#FAF8F4", fontFamily: CALM, color: "#1A1A1E", letterSpacing: -1.5 }}>
      {t < 3.55 && (
        <div style={{ ...mid, top: 430, display: "flex", flexDirection: "column", alignItems: "center", ...rise(1.75) }}>
          <div style={{ fontSize: 84, lineHeight: 1.35, marginBottom: 90 }}>
            <div>이 <span style={{ background: "linear-gradient(transparent 58%, #FFE04D 58%)", padding: "0 8px" }}>인기 레시피 5만 개</span></div>
            <div>이 앱에서 찾았어요</div>
          </div>
          <AppIcon size={250} />
          <div style={{ marginTop: 34 }}><Wordmark size={96} /></div>
          <div style={{ fontSize: 58, marginTop: 40 }}>냉장고 재료로 오늘 메뉴 찾는 앱</div>
        </div>
      )}
      {beat && (
        <>
          <div key={beat.t} style={{ ...mid, top: 265, ...rise(beat.at) }}>
            <div style={{ fontSize: 84 }}>{beat.t}</div>
            <div style={{ fontSize: 46, marginTop: 14, color: "#77757A", letterSpacing: -0.5 }}>{beat.sub}</div>
          </div>
          <div style={{ position: "absolute", top: 500, left: 215, width: 650, height: 1010, borderRadius: 60, overflow: "hidden", border: "12px solid #1A1A1E", boxSizing: "border-box", boxShadow: "0 30px 70px rgba(26,26,30,.18)", background: WHITE }}>
            <Img src={staticFile(`shock_common/${beat.img}.jpg`)} style={{ width: "100%", opacity: Math.min(1, 0.35 + show(beat.at)) }} />
          </div>
        </>
      )}
      {t >= 8.4 && (
        <div style={{ ...mid, top: 640, display: "flex", flexDirection: "column", alignItems: "center", ...rise(8.4) }}>
          <AppIcon size={250} />
          <div style={{ marginTop: 34 }}><Wordmark size={96} /></div>
          <div style={{ marginTop: 60, fontSize: 50, padding: "26px 52px", borderRadius: 70, background: "#1A1A1E", color: WHITE, letterSpacing: -0.5 }}>앱스토어 · Play 스토어에서 검색</div>
        </div>
      )}
      <Sequence durationInFrames={AD_SPLIT - AD_SKIP}><Audio src={staticFile("shock_common/ad.mp3")} startFrom={AD_SKIP} /></Sequence>
      <Sequence from={AD_SPLIT - AD_SKIP + AD_HOLD}><Audio src={staticFile("shock_common/ad.mp3")} startFrom={AD_SPLIT} /></Sequence>
    </AbsoluteFill>
  );
};

export const Shock: React.FC<{ s: ShockSpec }> = ({ s }) => {
  useShockFont();
  const f = useCurrentFrame();
  const t = f / FPS;
  const cap = s.caps.find((c) => t >= c.at && t < c.to);
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      {s.shots.map((h, i) => {
        const a = Math.round(h.at * FPS), b = Math.round((s.shots[i + 1]?.at ?? s.total) * FPS);
        const z = interpolate(f, [a, b], h.zoom ?? [1, 1.08], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
        return (
          <Sequence key={i} from={a} durationInFrames={b - a}>
            <AbsoluteFill style={{ transform: `scale(${z}) translate(${h.x ?? 0}%, ${h.y ?? 0}%)` }}>
              <OffthreadVideo muted src={staticFile(`${s.dir}/${h.src}.mp4`)} startFrom={Math.round(h.from * FPS)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </AbsoluteFill>
          </Sequence>
        );
      })}
      <AbsoluteFill style={{ background: "linear-gradient(rgba(0,0,0,.12),rgba(0,0,0,.3) 45%,rgba(0,0,0,.12))" }} />
      {t < s.hook.until && <div style={{ position: "absolute", top: 780, left: 0, right: 0 }}><Txt lines={s.hook.lines} size={150} from={0} /></div>}
      {cap && <div style={{ position: "absolute", top: cap.count ? 690 : cap.big ? 760 : 830, left: 0, right: 0 }}><Txt lines={cap.lines} size={cap.size ?? (cap.big ? 330 : 152)} from={cap.at} />{cap.count && <Count from={cap.at} c={cap.count} />}</div>}
      {s.card && t >= s.card.from && t < s.card.to && <Card c={s.card} />}
      {t >= s.ad && <Sequence from={Math.round(s.ad * FPS)}><Ad /></Sequence>}
      <Audio src={staticFile(`${s.dir}/narr.mp3`)} />
      {s.sfx.map((x, i) => <Sequence key={i} from={Math.round(x.at * FPS)}><Audio src={staticFile(`${s.dir}/${x.src}.wav`)} volume={x.vol} /></Sequence>)}
    </AbsoluteFill>
  );
};

export const SHOCK_REELS = [SUGAR, TTEOKGUK, TTEOKBOKKI];
