import React from "react";
import { AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont } from "@remotion/google-fonts/BlackHanSans";
import { AppIcon, WHITE } from "./shared";

/**
 * 형식 ④ 데이터 릴스(v2, 2026-12-30) — 조회수 높은 쇼츠를 보고 정한 틀.
 * 꽉 찬 음식 화면(무료 스톡, 직접 찍은 영상은 쓰지 않는다) + 첫 프레임부터 굵은 두세 줄 + 나레이션 + 2~8글자씩 끊는 가운데 자막 + 1~2.5초마다 컷.
 * 주제·숫자는 스레드에 올린 글에서만 가져온다. 다음 편은 아래 spec 만 새로 쓴다(시각은 scripts/gen_tts_shock.py 의 words.json).
 */
const { fontFamily } = loadFont("normal", { weights: ["400"], ignoreTooManyRequestsWarning: true });
const FPS = 30;
const Y = "#FFE100", R = "#FF3B30";
type Line = { t: string; c?: string };
export type ShockSpec = {
  id: string; dir: string; total: number;
  hook: { lines: Line[]; until: number };
  shots: { src: string; at: number; from: number; zoom?: [number, number]; x?: number; y?: number }[]; // at = 화면 시작 초, from = 원본 시작 초
  caps: { at: number; to: number; lines: Line[]; big?: boolean }[];
  sfx: { at: number; src: "boom" | "whoosh" | "pop"; vol: number }[];
  card?: { title: string; from: number; to: number; rows: { at: number; a: string; b: string; hot?: boolean }[]; save: { at: number; t: string } }; // 저장용 공식
  ad: { at: number; fridge: number; match: number }; // 끝의 앱 소개: 로고 → 내 냉장고 화면 → 찾은 요리 화면(public/<편>/app1·app2.jpg)
};

// 원래 녹음 시각(words.json) → 1.08배 빠르게 한 화면 시각
const k = (t: number) => t / 1.08;
export const SUGAR: ShockSpec = {
  id: "ShockSugar", dir: "shock_sugar", total: 24.9, // 스레드 t01 + 레시피 450개의 양념 중앙값(=가장 많은 값)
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
  ad: { at: k(19.6), fridge: k(22.7), match: k(24.1) },
  sfx: [
    { at: 0, src: "boom", vol: 0.5 }, { at: k(1.72), src: "whoosh", vol: 0.25 }, { at: k(3.38), src: "boom", vol: 0.8 }, { at: k(4.92), src: "whoosh", vol: 0.22 },
    { at: k(6.0), src: "pop", vol: 0.3 }, { at: k(7.42), src: "boom", vol: 0.6 }, { at: k(9.42), src: "whoosh", vol: 0.25 },
    { at: k(12.5), src: "pop", vol: 0.35 }, { at: k(13.44), src: "pop", vol: 0.35 }, { at: k(14.54), src: "pop", vol: 0.35 }, { at: k(15.4), src: "pop", vol: 0.35 },
    { at: k(16.46), src: "boom", vol: 0.55 }, { at: k(19.52), src: "whoosh", vol: 0.3 }, { at: k(22.7), src: "pop", vol: 0.3 }, { at: k(24.1), src: "pop", vol: 0.3 },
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

const Card: React.FC<{ c: NonNullable<ShockSpec["card"]> }> = ({ c }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = (at: number) => spring({ frame: f - Math.round(at * FPS), fps, config: { damping: 13, mass: 0.35, stiffness: 220 } });
  return (
    <AbsoluteFill style={{ background: "rgba(0,0,0,.35)", fontFamily }}>
      <div style={{ position: "absolute", top: 330, left: 0, right: 0 }}><Txt lines={[{ t: c.title, c: Y }]} size={112} from={c.from} /></div>
      <div style={{ position: "absolute", top: 510, left: 80, right: 80, display: "flex", flexDirection: "column", gap: 18 }}>
        {c.rows.map((r) => (
          <div key={r.a} style={{ height: 146, borderRadius: 28, padding: "0 48px", display: "flex", alignItems: "center", justifyContent: "space-between", background: r.hot ? Y : "rgba(255,255,255,.95)", color: "#111", fontSize: 88, opacity: f >= Math.round(r.at * FPS) ? 1 : 0, transform: `scale(${0.8 + 0.2 * pop(r.at)})` }}>
            <span>{r.a}</span><span style={{ color: r.hot ? "#111" : R }}>{r.b}</span>
          </div>
        ))}
      </div>
      {f >= c.save.at * FPS && <div style={{ position: "absolute", top: 1360, left: 0, right: 0 }}><Txt lines={[{ t: c.save.t }]} size={104} from={c.save.at} /></div>}
    </AbsoluteFill>
  );
};

const Ad: React.FC<{ s: ShockSpec }> = ({ s }) => {
  const f = useCurrentFrame();
  const t = f / FPS;
  const { fps } = useVideoConfig();
  const app = t >= s.ad.fridge;
  const p = spring({ frame: f - Math.round(s.ad.fridge * FPS), fps, config: { damping: 16, mass: 0.5 } });
  return (
    <AbsoluteFill style={{ background: "rgba(0,0,0,.66)", alignItems: "center", fontFamily }}>
      {!app && (
        <>
          <div style={{ marginTop: 560 }}><AppIcon size={260} /></div>
          <div style={{ marginTop: 44 }}><Txt lines={[{ t: "쿡매치 앱", c: Y }, { t: "레시피 5만 개" }, { t: "다 뒤져서 찾음" }]} size={130} from={s.ad.at} /></div>
        </>
      )}
      {app && (
        <>
          <div style={{ marginTop: 235 }}>{t < s.ad.match
            ? <Txt lines={[{ t: "냉장고 재료 넣으면", c: Y }]} size={108} from={s.ad.fridge} />
            : <Txt lines={[{ t: "뭐 해먹을지 찾아줌", c: Y }]} size={108} from={s.ad.match} />}</div>
          <div style={{ marginTop: 34, width: 600, height: 960, borderRadius: 56, overflow: "hidden", border: "14px solid #111", boxShadow: "0 24px 70px rgba(0,0,0,.6)", transform: `translateY(${(1 - p) * 500}px)`, background: WHITE }}>
            <Img src={staticFile(`${s.dir}/${t < s.ad.match ? "app1" : "app2"}.jpg`)} style={{ width: "100%" }} />
          </div>
          <div style={{ position: "absolute", top: 1405, width: 880, whiteSpace: "nowrap", height: 128, borderRadius: 64, background: WHITE, display: "flex", alignItems: "center", gap: 24, padding: "0 30px", boxSizing: "border-box", color: "#111", boxShadow: "0 12px 40px rgba(0,0,0,.5)" }}>
            <AppIcon size={82} />
            <span style={{ fontSize: 66 }}>쿡매치</span>
            <span style={{ marginLeft: "auto", fontSize: 44, color: "#666" }}>앱스토어·플레이스토어 검색</span>
          </div>
        </>
      )}
    </AbsoluteFill>
  );
};

export const Shock: React.FC<{ s: ShockSpec }> = ({ s }) => {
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
      {cap && <div style={{ position: "absolute", top: cap.big ? 760 : 830, left: 0, right: 0 }}><Txt lines={cap.lines} size={cap.big ? 330 : 152} from={cap.at} /></div>}
      {s.card && t >= s.card.from && t < s.card.to && <Card c={s.card} />}
      {t >= s.ad.at && <Ad s={s} />}
      <Audio src={staticFile(`${s.dir}/narr.mp3`)} />
      {s.sfx.map((x, i) => <Sequence key={i} from={Math.round(x.at * FPS)}><Audio src={staticFile(`${s.dir}/${x.src}.wav`)} volume={x.vol} /></Sequence>)}
    </AbsoluteFill>
  );
};

export const SHOCK_REELS = [SUGAR];
