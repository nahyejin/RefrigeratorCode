import React from "react";
import { AbsoluteFill, Audio, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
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
  end: { at: number; lines: Line[] };
};

export const SUGAR: ShockSpec = {
  id: "ShockSugar", dir: "shock_sugar", total: 17.4, // 스레드 t01
  hook: { lines: [{ t: "다들 말 안 하고" }, { t: "김치찌개에", c: Y }, { t: "이거 넣고 있었음", c: R }], until: 2.8 },
  shots: [
    { src: "stew", at: 0, from: 0, zoom: [1, 1.12] },
    { src: "kimchi", at: 1.5, from: 0.5, zoom: [1.15, 1.25] },
    { src: "sugar", at: 2.8, from: 0.2, zoom: [1.1, 1.25] },
    { src: "kimchi", at: 3.9, from: 2.4, zoom: [1.25, 1.35], y: -6 },
    { src: "stew", at: 5.3, from: 2, zoom: [1.35, 1.5], x: -8 },
    { src: "stew", at: 6.36, from: 3.4, zoom: [1, 1.08] },
    { src: "fall", at: 8.3, from: 0.1, zoom: [1, 1.1] },
    { src: "sugar", at: 9.36, from: 0.4, zoom: [1.25, 1.35] },
    { src: "tofu", at: 10.34, from: 0, zoom: [1, 1.08] },
    { src: "tofu", at: 11.9, from: 2.2, zoom: [1.3, 1.4], x: -6 },
    { src: "stew", at: 13.12, from: 0.5, zoom: [1.25, 1.35], x: 8 },
  ],
  caps: [
    { at: 2.8, to: 3.72, lines: [{ t: "설탕", c: Y }], big: true },
    { at: 3.72, to: 4.84, lines: [{ t: "김치찌개 레시피" }] },
    { at: 4.84, to: 6.36, lines: [{ t: "452개", c: Y }, { t: "다 봤더니" }] },
    { at: 6.36, to: 8.3, lines: [{ t: "절반 넘게", c: Y }, { t: "설탕을 넣음" }] },
    { at: 8.3, to: 9.08, lines: [{ t: "양은" }] },
    { at: 9.08, to: 10.34, lines: [{ t: "반 스푼", c: Y }, { t: "이 제일 많음" }] },
    { at: 10.34, to: 11.54, lines: [{ t: "된장찌개에는" }] },
    { at: 11.54, to: 13.12, lines: [{ t: "열에 셋이" }, { t: "고추장", c: R }] },
    { at: 13.12, to: 15.2, lines: [{ t: "너네 집은" }, { t: "넣어 안 넣어", c: Y }] },
  ],
  sfx: [
    { at: 0, src: "boom", vol: 0.5 }, { at: 1.42, src: "whoosh", vol: 0.25 }, { at: 2.8, src: "boom", vol: 0.8 }, { at: 3.84, src: "whoosh", vol: 0.22 },
    { at: 4.84, src: "pop", vol: 0.3 }, { at: 6.36, src: "boom", vol: 0.6 }, { at: 9.08, src: "pop", vol: 0.35 }, { at: 10.28, src: "whoosh", vol: 0.25 },
    { at: 12.28, src: "pop", vol: 0.35 }, { at: 13.12, src: "whoosh", vol: 0.25 },
  ],
  end: { at: 15.2, lines: [{ t: "쿡매치" }, { t: "레시피 5만 개로 찾았어요" }] },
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
      {t >= s.end.at && (
        <AbsoluteFill style={{ background: "rgba(0,0,0,.55)", alignItems: "center" }}>
          <div style={{ marginTop: 600 }}><AppIcon size={230} /></div>
          <div style={{ marginTop: 40 }}><Txt lines={[s.end.lines[0]]} size={150} from={s.end.at} /></div>
          <div style={{ marginTop: 10 }}><Txt lines={[s.end.lines[1]]} size={84} from={s.end.at} /></div>
        </AbsoluteFill>
      )}
      <Audio src={staticFile(`${s.dir}/narr.mp3`)} />
      {s.sfx.map((x, i) => <Sequence key={i} from={Math.round(x.at * FPS)}><Audio src={staticFile(`${s.dir}/${x.src}.wav`)} volume={x.vol} /></Sequence>)}
    </AbsoluteFill>
  );
};

export const SHOCK_REELS = [SUGAR];
