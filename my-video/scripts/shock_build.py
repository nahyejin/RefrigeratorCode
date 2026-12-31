# -*- coding: utf-8 -*-
"""형식 ④ 릴스 만들기 — PC·클라우드 공통.
    python scripts/shock_build.py clips shock_sugar              # clips.json 대로 Pexels 무료 영상을 받아 세로 1080x1920 으로 자름
    python scripts/shock_build.py render ShockSugar out/x.mp4    # 앞·뒤로 나눠 동시에 그리고 이어 붙임
clips.json: [{"out": 이름, "pexels": 번호, "from": 시작초, "len": 길이초, "x": 가로로 어디를 자를지(왼쪽 끝의 비율, 가로 영상만)}]
사진은 {"out": 이름, "photo": public/stock 의 파일 이름, "len": 길이초, "x": 왼쪽 끝의 비율}
"""
import glob, json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
os.chdir(ROOT)


def run(*a):
    subprocess.run(a, check=True)


def clip(folder, c):
    os.makedirs("public/stock", exist_ok=True)
    if "photo" in c:  # 사진: public/stock/ 의 파일을 멈춘 화면으로(확대는 ShockReel 의 zoom)
        out = f"public/{folder}/{c['out']}.mp4"
        vf = f"crop='min(iw,ih*9/16)':ih:'min(iw*{c.get('x', 0)},iw-min(iw,ih*9/16))':0,scale=1080:1920:flags=lanczos,unsharp=5:5:0.5,fps=30,eq=saturation=1.1:contrast=1.04"
        run("ffmpeg", "-v", "error", "-y", "-loop", "1", "-t", str(c["len"]), "-i", f"public/stock/{c['photo']}", "-vf", vf,
            "-c:v", "libx264", "-crf", "17", "-preset", "veryfast", "-pix_fmt", "yuv420p", out)
        return out, os.path.getsize(out)
    src = f"public/stock/p{c['pexels']}.mp4"
    if not os.path.exists(src):
        run("curl", "-sSfL", "-A", "Mozilla/5.0", "--max-time", "120", "-o", src, f"https://www.pexels.com/download/video/{c['pexels']}/")
    crop = f"crop='min(iw,ih*9/16)':ih:'min(iw*{c.get('x', 0)},iw-min(iw,ih*9/16))':0"
    vf = crop + ",scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,fps=30,eq=saturation=1.15:contrast=1.05"
    out = f"public/{folder}/{c['out']}.mp4"
    run("ffmpeg", "-v", "error", "-y", "-ss", str(c["from"]), "-t", str(c["len"]), "-i", src, "-an", "-vf", vf,
        "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p", out)
    return out, os.path.getsize(out)


def render(comp, out):
    spec = open("src/ShockReel.tsx", encoding="utf-8").read()
    total = float(re.search(r'id: "%s".*?total: ([\d.]+)' % comp, spec, re.S)[1])
    last, mid = round(total * 30) - 1, round(total * 15)
    shell = sorted(glob.glob("/opt/pw-browsers/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))
    browser = [f"--browser-executable={shell[-1]}"] if shell else []  # 클라우드에 이미 깔린 브라우저
    npx = "npx.cmd" if os.name == "nt" else "npx"
    parts = [(f"{out}.a.mp4", 0, mid - 1), (f"{out}.b.mp4", mid, last)]

    def one(p):
        run(npx, "remotion", "render", comp, p[0], f"--frames={p[1]}-{p[2]}", "--log=error", "--concurrency=2" if shell else "--concurrency=4", "--crf=20", *browser)

    with ThreadPoolExecutor(2) as ex:
        list(ex.map(one, parts))
    with open(f"{out}.txt", "w", encoding="utf-8") as f:
        f.writelines(f"file '{os.path.basename(p[0])}'\n" for p in parts)
    run("ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", f"{out}.txt", "-c", "copy", out)
    for p in [f"{out}.txt", *(p[0] for p in parts)]:
        os.remove(p)
    print(out, os.path.getsize(out), subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out], text=True).strip())


if __name__ == "__main__":
    if sys.argv[1] == "clips":
        for c in json.load(open(f"public/{sys.argv[2]}/clips.json", encoding="utf-8")):
            print(*clip(sys.argv[2], c))
    else:
        os.makedirs(os.path.dirname(sys.argv[3]) or ".", exist_ok=True)
        render(sys.argv[2], sys.argv[3])
