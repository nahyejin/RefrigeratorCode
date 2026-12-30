# -*- coding: utf-8 -*-
"""형식 ④ 릴스 나레이션 — public/<폴더>/lines.json 전체를 **한 번에** 읽혀 narr.mp3 로(요청 1번, 무료 한도 때문).
사용: python scripts/gen_tts_shock.py shock_sugar
단어 시각은 Whisper 로 재서 words.json 에 적는다([단어, 시작초, 끝초]). 자막은 이 시각에 맞춘다. 429 면 멈춘다(우회하지 않음)."""
import json, os, subprocess, sys, urllib.error, wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import gen_tts_v2 as g

STYLE = "빠르고 또렷하게, 친구한테 놀라운 비밀을 알려 주듯 생기 있는 말투로 읽어 줘. 문장 사이는 짧게 쉬어: "

d = os.path.join(HERE, "..", "public", sys.argv[1])
mp3 = os.path.join(d, "narr.mp3")
if not os.path.exists(mp3) or "--force" in sys.argv:
    try:
        pcm = g.synth(STYLE + " ".join(json.load(open(os.path.join(d, "lines.json"), encoding="utf-8"))), g.key())
    except urllib.error.HTTPError as e:
        raise SystemExit(f"HTTP {e.code} {e.read().decode('utf-8', 'replace')[:700]}")
    wav = mp3[:-4] + ".wav"
    with wave.open(wav, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000); w.writeframes(pcm)
    # 문장 사이 침묵은 0.18초까지만 남긴다
    cut = "silenceremove=start_periods=1:start_threshold=-42dB:stop_periods=-1:stop_duration=0.18:stop_threshold=-42dB,atempo=1.1"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-af", cut, "-q:a", "2", mp3], check=True)
    os.remove(wav)
import numpy as np
from faster_whisper import WhisperModel
pcm16 = subprocess.check_output(["ffmpeg", "-v", "error", "-i", mp3, "-f", "s16le", "-ac", "1", "-ar", "16000", "-"])
audio = np.frombuffer(pcm16, np.int16).astype(np.float32) / 32768
segs, _ = WhisperModel("small", device="cpu", compute_type="int8").transcribe(audio, language="ko", word_timestamps=True)
words = [[w.word.strip(), round(w.start, 2), round(w.end, 2)] for s in segs for w in s.words]
json.dump(words, open(os.path.join(d, "words.json"), "w", encoding="utf-8"), ensure_ascii=False)
print(words)
