from scenes import *
names=['굴','배추','두부','애호박','소고기','시금치','표고버섯','달걀','우유','김치','당근','대파','양파','브로콜리','새우','고등어','감자','마늘','고구마','토마토','레몬','파프리카','가지','오이','연어','딸기','귤','버터','치즈','옥수수']
f=dict(fridge=[it(i,n,30) for i,n in enumerate(names)],frozen=[],room=[])
dr=driver(fridge=f,h=3000); dr.get(SITE+'/my-fridge'); time.sleep(4); skip(dr); click(dr,'모두 펼치기'); time.sleep(1.5)
for _ in range(6):
    if not js(dr,"const b=[...document.querySelectorAll('button')].find(x=>/개 더 보기/.test(x.innerText));if(b){b.click();return true}return false"): break
    time.sleep(.6)
r=js(dr,"""const N=arguments[0],o={};document.querySelectorAll('svg[viewBox="0 0 48 48"]').forEach(s=>{let p=s.parentElement,n;for(let i=0;i<7&&p&&!n;i++){const L=(p.innerText||'').split('\\n').map(y=>y.trim());const h=N.filter(x=>L.includes(x));if(h.length>1)break;n=h[0];p=p.parentElement}if(n&&!o[n])o[n]={svg:s.innerHTML,bg:getComputedStyle(s.parentElement).backgroundColor}});return o""",names)
json.dump(r,open('art.json','w',encoding='utf-8'),ensure_ascii=False); print(js(dr,"return document.querySelectorAll('svg[viewBox=\"0 0 48 48\"]').length")); print(len(r),[n for n in names if n not in r]); dr.quit()
