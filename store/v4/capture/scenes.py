from base import *
J=lambda n: json.load(open(os.path.join(HERE,n+'.json'),encoding='utf-8'))
USE=dict(success=True,balance=30,daily_limit=6,daily_remaining=6,is_guest=False,can_use_ai=True,costs=dict(chat=1,plan=3,vision=2,coach=1),signup_credits=30)
def js(dr,s,*a): return dr.execute_script(s,*a)
def click(dr,text,exact=False,nth=0):
    ok=js(dr,"""const t=arguments[0],e=arguments[1],n=arguments[2];const b=[...document.querySelectorAll('button,[role=button],a')].filter(x=>{const s=(x.innerText||'')+' '+(x.ariaLabel||'');return e?(x.innerText||'').trim()===t||x.ariaLabel===t:s.includes(t)}).filter(x=>x.offsetParent!==null||x.getClientRects().length);if(!b[n])return false;b[n].click();return true""",text,exact,nth)
    if not ok: print('못 찾음:',text)
    return ok
def skip(dr):
    for _ in range(3):
        if not js(dr,"const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='설명 건너뛰기');if(b){b.click();return true}return false"): break
        time.sleep(.6)
def until(dr,cond,sec=15):
    t=time.time()
    while time.time()-t<sec:
        if js(dr,'return !!('+cond+')'): return True
        time.sleep(.25)
    print('기다림 끝:',cond); return False
def ask(dr,text,wait=4):
    from selenium.webdriver.common.by import By
    until(dr,"[...document.querySelectorAll('button')].some(b=>b.ariaLabel==='보내기')"); time.sleep(1)
    e=js(dr,"return document.querySelector('.ai-composer textarea,.ai-composer input,textarea,input:not([type=file])')")
    if e is None: print(js(dr,"return document.querySelector('.ai-composer')?.outerHTML?.slice(0,900)")); return
    e.click(); e.send_keys(text); time.sleep(.5); click(dr,'보내기',True); time.sleep(wait)
def imgs(dr): until(dr,"[...document.images].filter(i=>{const r=i.getBoundingClientRect();return r.top<900&&r.bottom>0&&r.width>30}).every(i=>i.complete&&i.naturalWidth>0)&&!document.querySelector('.animate-pulse,.skeleton')",25); time.sleep(1.2)
def buttons(dr): print([b for b in js(dr,"return [...document.querySelectorAll('button')].map(b=>(b.innerText||b.ariaLabel||'').trim().replace(/\\n/g,'/').slice(0,26)).filter(Boolean)")][-40:])
def run(name):
    u=['GET /api/usage$',USE]
    if name=='ai_home':
        dr=driver([u]); dr.get(SITE+'/cook-ai'); time.sleep(5); shot(dr,name)
    if name=='ai_chat':
        r=J('r_expiry'); r['usage']=USE; r['recipes']=[x for x in r['recipes'] if x['id']!=4720]; r.pop('timing',None); dr=driver([u,['POST /api/chat',r]],login=False); dr.get(SITE+'/cook-ai'); ask(dr,'유통기한 임박한 재료로 뭐 해 먹지?',9); shot(dr,name); js(dr,"[...document.querySelectorAll('*')].filter(e=>e.scrollHeight>e.clientHeight+40&&getComputedStyle(e).overflowY!=='visible').forEach(e=>e.scrollTop=0)"); time.sleep(.5); shot(dr,name+'_top'); buttons(dr)
    if name=='ai_plan':
        q=J('r_planask'); q['usage']=USE; q['meal_plan']['request']='국물 요리도 섞어서 든든한 저녁으로'; p=J('r_plan'); p['usage']=USE
        dr=driver([u,['POST /api/chat',q],['POST /api/plan/suggest',p]],login=False); dr.get(SITE+'/cook-ai'); ask(dr,'국물 요리도 섞어서 일주일 저녁 식단 짜 줘',5); shot(dr,name+'_ask'); buttons(dr); click(dr,'짜기') or click(dr,'크레딧'); time.sleep(6); shot(dr,name); buttons(dr)
    if name=='fridge':
        dr=driver([u],login=False); dr.get(SITE+'/my-fridge'); time.sleep(4); skip(dr); time.sleep(1); js(dr,"const t=[...document.querySelectorAll('*')].find(e=>e.children.length<=1&&/^종류별로 묶기$/.test((e.innerText||'').trim()));const b=t&&(t.closest('button')||t);b&&b.click()"); time.sleep(1.5); js(dr,"const h=[...document.querySelectorAll('h1,h2,h3,div,span')].filter(e=>/^내 재료\\s*\\d*$/.test((e.innerText||'').trim())).pop();window.scrollBy(0,h.getBoundingClientRect().top-78)"); time.sleep(1); shot(dr,name)
    if name=='season':
        c=J('cheap'); R=c['recipes']; full=dict(c,recipes=[R[i] for i in (33,5,28,25,30,35)])
        dr=driver([u,['GET /api/recipes/cheap',full]]); dr.get(SITE+'/popular'); until(dr,"document.body.innerText.includes('제철 밥상')"); time.sleep(1); skip(dr); click(dr,'제철 밥상'); time.sleep(3); imgs(dr); shot(dr,name)
    if name=='match':
        f=J('filter'); R=f['recipes']; f=dict(f,recipes=[R[i] for i in (44,6,29)]); f['total']=f.get('total') or 45000
        dr=driver([u,['GET /api/recipes/filter',f]]); dr.get(SITE+'/recipe-list'); time.sleep(4); skip(dr); js(dr,'window.scrollTo(0,0)'); time.sleep(3); imgs(dr); shot(dr,name)
    if name=='photo':
        mk=lambda n,r,st='fridge': dict(name=n,raw=r,storage=st)
        rec=dict(success=True,usage=USE,purchase_date=T.isoformat(),unmatched=[],ingredients=[mk('우유','아침우유 900ml'),mk('브로콜리','브로컬리'),mk('두부','부침두부 300g'),mk('달걀','신선란 10구'),mk('표고버섯','생표고'),mk('새우','손질새우','frozen')])
        f=FRIDGE; mini=dict(fridge=[x for x in f['fridge'] if x['name'] in('김치','당근','대파','양파','된장','고추장')],frozen=[x for x in f['frozen'] if x['name']!='새우'],room=f['room'])
        dr=driver([u,['POST /api/ingredients/recognize',rec]],fridge=mini); dr.get(SITE+'/my-fridge'); time.sleep(4); skip(dr); time.sleep(.5); js(dr,'window.scrollTo(0,0)'); click(dr,'사진·영수증'); time.sleep(1.5); shot(dr,name+'_menu')
        from selenium.webdriver.common.by import By
        from PIL import Image; Image.new('RGB',(600,900),(240,240,240)).save('blank.jpg')
        fs=dr.find_elements(By.CSS_SELECTOR,'input[type=file]'); print(len(fs)); fs[-1].send_keys(os.path.abspath('blank.jpg')); time.sleep(3); shot(dr,name+'_mid'); buttons(dr)
        if not js(dr,"return document.body.innerText.includes('찾았어요')"): click(dr,'재료 찾기') or click(dr,'읽기') or click(dr,'사용'); time.sleep(4)
        shot(dr,name)
    if name.startswith('coach'):
        r=J('r_coach1'); r['usage']=USE; r['next']=['2인분이면 된장 얼마나?','두부는 언제 넣어요?']
        dr=driver([u,['POST /api/recipes/166894/ask',r]],h=dict(coach_s=560,coach_t=668)[name]); dr.get(SITE+'/recipe-list?open=166894'); time.sleep(3); skip(dr); until(dr,"[...document.querySelectorAll('button')].some(b=>(b.innerText||'').includes('궁금한 걸 물어보세요'))",25); time.sleep(1); skip(dr)
        click(dr,'궁금한 걸 물어보세요'); until(dr,"[...document.querySelectorAll('input,textarea')].some(x=>(x.placeholder||'').includes('이 요리에'))"); time.sleep(1)
        from selenium.webdriver.common.by import By
        e=[x for x in dr.find_elements(By.CSS_SELECTOR,'textarea,input:not([type=file])') if '요리' in (x.get_attribute('placeholder') or '') and x.is_displayed()]; print([x.get_attribute('placeholder') for x in e])
        e[-1].send_keys('청양고추 없는데 뭐로 대신해?'); time.sleep(.4); js(dr,"[...document.querySelectorAll('button')].filter(b=>b.ariaLabel==='보내기').pop().click()"); time.sleep(4); shot(dr,name); buttons(dr)
    dr.quit()
if __name__=='__main__':
    for n in sys.argv[1].split(','): run(n)
