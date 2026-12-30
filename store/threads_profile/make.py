import sys,subprocess,glob,os
from PIL import Image,ImageDraw,ImageFont
o=sys.argv[1]
K='#2b2320'
rough='<filter id="r" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="2" seed="4"/><feDisplacementMap in="SourceGraphic" scale="16"/></filter>'
def svg(bg,body): return f'<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080"><defs>{rough}</defs><rect width="1080" height="1080" fill="{bg}"/><g filter="url(#r)" stroke-linecap="round" stroke-linejoin="round">{body}</g></svg>'
egg='M540 190 C660 150 760 215 800 300 C905 330 950 440 905 540 C945 660 870 770 760 790 C700 890 560 900 480 850 C370 890 240 840 220 720 C120 650 125 510 205 440 C200 310 310 230 410 250 C450 215 495 200 540 190Z'
burn=f'<path d="{egg}" fill="#8a4b22" stroke="{K}" stroke-width="20"/><path d="{egg}" transform="translate(540 530) scale(.9) translate(-540 -530)" fill="#fffdf6"/>'
glass=lambda x1,x2,y,r:f'<g fill="#ffffff" fill-opacity=".55" stroke="{K}" stroke-width="22"><circle cx="{x1}" cy="{y}" r="{r}"/><circle cx="{x2}" cy="{y}" r="{r}"/></g><path d="M{x1+r} {y-8} Q{(x1+x2)/2} {y-36} {x2-r} {y-8}" fill="none" stroke="{K}" stroke-width="22"/>'
# 1 탄 계란프라이 + 안경
a=svg('#ff8a5c','<g transform="translate(540 540) scale(1.17) translate(-535 -540)">'+burn+f'<circle cx="540" cy="530" r="215" fill="#ffc52e" stroke="{K}" stroke-width="18"/>'+glass(445,635,505,82)+f'<circle cx="458" cy="512" r="17" fill="{K}"/><circle cx="648" cy="512" r="17" fill="{K}"/><path d="M485 655 q28 -26 55 0 t55 0" fill="none" stroke="{K}" stroke-width="20"/>'+'</g>')
# 2 노른자가 원그래프
b=svg('#3f6b5c','<g transform="translate(540 540) scale(1.17) translate(-535 -540)">'+burn+f'<circle cx="540" cy="530" r="225" fill="#ffc52e"/><path d="M540 530 L540 305 A225 225 0 0 1 754 600Z" fill="#f2683c"/><path d="M540 530 L754 600 A225 225 0 0 1 600 747Z" fill="#fff1c9"/><g fill="none" stroke="{K}" stroke-width="18"><circle cx="540" cy="530" r="225"/><path d="M540 305V530L754 600M540 530L600 747"/></g>'+'</g>')
# 3 냄비 뒤집어쓴 엄마
c=svg('#ffd54a',f'''<path d="M300 560 C250 700 250 830 300 930 L780 930 C830 830 830 700 780 560Z" fill="#33241f"/>
<path d="M190 1100 C200 930 380 890 540 890 C700 890 880 930 890 1100Z" fill="#fff" stroke="{K}" stroke-width="20"/>
<path d="M335 470 C320 720 400 880 540 880 C680 880 760 720 745 470Z" fill="#ffd9bd" stroke="{K}" stroke-width="20"/>
<path d="M255 480 L275 225 Q280 180 330 180 H750 Q800 180 805 225 L825 480Z" fill="#e5533d" stroke="{K}" stroke-width="20"/>
<path d="M330 245 L320 400" stroke="#ffb3a0" stroke-width="26" fill="none"/>
<path d="M225 480H855" stroke="{K}" stroke-width="40"/><path d="M268 300 H170 V390 H262M812 300 H910 V390 H818" fill="none" stroke="{K}" stroke-width="28"/>
'''+glass(445,635,620,80)+f'<circle cx="462" cy="600" r="17" fill="{K}"/><circle cx="652" cy="600" r="17" fill="{K}"/><path d="M490 775 Q540 750 590 775" fill="none" stroke="{K}" stroke-width="20"/><circle cx="385" cy="735" r="30" fill="#ff9f8a"/><circle cx="695" cy="735" r="30" fill="#ff9f8a"/>')
# 4 낙서체 똥머리 엄마 (흑백+한 색)
d=svg('#f4efe6',f'''<path d="M200 1100 C215 930 380 880 540 880 C700 880 865 930 880 1100Z" fill="#4c7dff" stroke="{K}" stroke-width="20"/>
<path d="M290 600 C230 300 400 250 540 250 C680 250 850 300 790 600 C800 800 680 890 540 890 C400 890 280 800 290 600Z" fill="#fff" stroke="{K}" stroke-width="20"/>
<path d="M285 590 C300 480 400 470 460 400 C560 490 720 480 795 590 C830 330 700 235 540 235 C380 235 250 330 285 590Z" fill="{K}"/>
<circle cx="540" cy="165" r="100" fill="{K}"/><path d="M455 90 L400 40M630 95 L690 55M640 175L725 165" stroke="{K}" stroke-width="16"/>
<path d="M420 215 L700 95" stroke="#e9a23b" stroke-width="26"/><path d="M700 95 l42 -18" stroke="{K}" stroke-width="26"/>
'''+glass(430,650,640,92)+f'<circle cx="440" cy="650" r="16" fill="{K}"/><circle cx="660" cy="650" r="16" fill="{K}"/><path d="M490 800 q26 -24 50 0 t50 0" fill="none" stroke="{K}" stroke-width="18"/>')
N=['1_안경 쓴 탄 계란','2_노른자가 그래프','3_냄비 쓴 엄마','4_낙서 엄마']
ch=[g for g in glob.glob('my-video/node_modules/.remotion/**/*.exe',recursive=True) if 'headless' in os.path.basename(g)][0]
ims=[]
for n,s in zip(N,(a,b,c,d)):
    h=f'{o}/{n[0]}.html'; open(h,'w',encoding='utf-8').write(f'<body style="margin:0">{s}')
    p=f'{o}/{n[0]}.png'; subprocess.run([ch,'--headless','--hide-scrollbars','--window-size=1080,1080',f'--screenshot={p}','file:///'+h],capture_output=True); ims.append(Image.open(p).convert('RGB'))
F=lambda s:ImageFont.truetype('C:/Windows/Fonts/malgunbd.ttf',s)
S=Image.new('RGB',(1360,500),'white'); D=ImageDraw.Draw(S)
def circ(m,z):
    k=Image.new('L',(z*4,z*4)); ImageDraw.Draw(k).ellipse((0,0,z*4,z*4),fill=255); return m.resize((z,z),Image.LANCZOS),k.resize((z,z))
for i,m in enumerate(ims):
    x=20+i*335; q,k=circ(m,310); S.paste(q,(x,60),k); D.text((x+155,14),N[i].replace('_',' '),font=F(24),fill='black',anchor='ma')
    q,k=circ(m,76); S.paste(q,(x,400),k); D.text((x+90,408),'yoalmot.mom',font=F(21),fill='black'); D.text((x+90,440),'떡국 육수 뭐로 내?',font=F(19),fill='black')
S.save(o+'/cmp.png')
