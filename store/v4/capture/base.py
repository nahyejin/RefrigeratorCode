import json,time,os,sys,datetime as dt
from selenium import webdriver
from selenium.webdriver.chrome.options import Options
HERE=os.path.dirname(os.path.abspath(__file__)); SITE='https://refrigerator-code.vercel.app'
T=dt.date.today()
def d(n): return (T+dt.timedelta(days=n)).strftime('%Y.%m.%d')
def it(i,n,left): return dict(id=f'd{i}',name=n,purchase=d(-3),expiry=d(left))
FRIDGE=dict(
 fridge=[it(i,n,l) for i,(n,l) in enumerate([('두부',1),('애호박',2),('소고기국거리',2),('시금치',3),('표고버섯',5),('달걀',12),('우유',6),('김치',40),('당근',14),('대파',9),('양파',20),('브로콜리',5)])]+[dict(id=f'c{i}',name=n) for i,n in enumerate(['된장','고추장'])],
 frozen=[it(50+i,n,l) for i,(n,l) in enumerate([('새우',60),('만두',80),('삼겹살',30),('고등어',45)])],
 room=[it(80+i,n,l) for i,(n,l) in enumerate([('감자',18),('마늘',25),('고구마',20),('토마토',6)])]+[dict(id=f's{i}',name=n) for i,n in enumerate(['밥','간장','소금','식용유','후추','설탕','참기름','고춧가루','맛술'])])
STUB=r'''
(() => {
  const S=window.__stubs=JSON.parse(%s); window.__log=[];
  const find=(u,m)=>{ const p=u.replace(/^https?:\/\/[^/]+/,''); window.__log.push(m+' '+p.slice(0,140)); for (const [re,body] of S) if (new RegExp(re).test(m+' '+p)) return body; if (m!=='GET' || /\/api\/(users|households|auth|usage|push|events|track|plan)/.test(p)) return {__status: 200, success:true}; return undefined; };
  const of=window.fetch; window.fetch=async (i,o)=>{ const u=typeof i==='string'?i:i.url; const m=((o&&o.method)||(i&&i.method)||'GET').toUpperCase(); if(/\/api\//.test(u)){ const b=find(u,m); if(b!==undefined){ await new Promise(r=>setTimeout(r,60)); return new Response(JSON.stringify(b),{status:200,headers:{'Content-Type':'application/json'}});} } return of(i,o); };
  const oo=XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open=function(m,u,...a){ if(/\/api\//.test(u)){ const b=find(u,m.toUpperCase()); if(b!==undefined) u='data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(b)); } return oo.call(this,m,u,...a); };
  navigator.sendBeacon=()=>true;
  if('serviceWorker' in navigator) navigator.serviceWorker.register=()=>new Promise(()=>{});
  const L=JSON.parse(%s); if(!sessionStorage.getItem('__seeded')){ for(const k in L) localStorage.setItem(k,L[k]); sessionStorage.setItem('__seeded','1'); sessionStorage.setItem('splashShown','true'); }
})();
'''
def driver(stubs=(),local=None,fridge=FRIDGE,w=390,h=844,scale=1290/390,login=False):
    o=Options(); o.add_argument('--headless=new'); o.add_argument('--hide-scrollbars'); o.add_argument('--no-first-run'); o.add_argument('--force-color-profile=srgb')
    dr=webdriver.Chrome(options=o)
    dr.execute_cdp_cmd('Emulation.setDeviceMetricsOverride',dict(width=w,height=h,deviceScaleFactor=scale,mobile=True))
    dr.execute_cdp_cmd('Emulation.setUserAgentOverride',dict(userAgent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',platform='iPhone',acceptLanguage='ko-KR'))
    dr.execute_cdp_cmd('Emulation.setTouchEmulationEnabled',dict(enabled=True))
    loc=dict(myfridge_ingredients=json.dumps(fridge,ensure_ascii=False),welcome_modal_shown='true',myfridge_guide_shown='true',myfridge_guide_completed='true',recipe_guide_shown='true')
    if login:
        u=dict(id=1,email='demo@example.com',name='도연',nickname='도연',provider='email'); loc.update(auth_token='demo',user=json.dumps(u,ensure_ascii=False),last_active_user_id='1',myfridge_synced_user='1')
        stubs=list(stubs)+[['GET /api/auth/me',dict(success=True,user=u)]]
    loc.update(local or {})
    dr.execute_cdp_cmd('Page.addScriptToEvaluateOnNewDocument',dict(source=STUB%(json.dumps(json.dumps(list(stubs),ensure_ascii=False)),json.dumps(json.dumps(loc,ensure_ascii=False)))))
    return dr
def shot(dr,name,full=False):
    import base64
    p=dict(format='png'); r=dr.execute_cdp_cmd('Page.captureScreenshot',p); f=os.path.join(HERE,name+'.png'); open(f,'wb').write(base64.b64decode(r['data'])); return f
