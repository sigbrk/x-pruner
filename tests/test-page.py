"""Offline simulated X pages, not real X. Optional developer test only."""
from pathlib import Path
import re
import os
from playwright.sync_api import sync_playwright

# Use a synthetic location in an about:blank fixture; no external navigation.
SCRIPT = re.sub(r"\blocation\b", "testLocation", (Path(__file__).resolve().parents[1] / "preview" / "page.js").read_text()).replace("crypto.randomUUID()", "String(Math.random())")
FIXTURE = '''<!doctype html><meta charset="utf-8"><body>
<a data-testid="AppTabBar_Profile_Link" href="/alice">Profile</a>
<article data-testid="tweet"><div data-testid="User-Name"><a href="/alice">Alice</a><a href="/alice/status/12345"><time datetime="2021-12-31T23:59:59.000Z">Dec 31</time></a></div>
<div data-testid="tweetText">Example post</div><button data-testid="caret" onclick="menu()">More</button></article>
<script>
window.clicks=0;window.mockHold=null;window.browser={storage:{local:{get:async()=>({hold:window.mockHold})}},runtime:{onMessage:{addListener:f=>window.dispatch=f}}};
function menu(){const el=document.createElement('div');el.setAttribute('role','menu');el.innerHTML='<button role="menuitem">Delete</button>';document.body.append(el);el.firstChild.onclick=()=>{el.remove();const d=document.createElement('div');d.setAttribute('role','dialog');d.innerHTML='<h2>Delete post?</h2><p>This can’t be undone.</p><button role="button" data-testid="confirmationSheetConfirm" type="button"><div dir="ltr"><div><span><span>Delete</span></span></div></div></button><button type="button">Cancel</button>';setTimeout(()=>document.body.append(d),100);d.querySelector('button').onclick=()=>{window.clicks++;setTimeout(()=>d.remove(),800);document.querySelector('article').remove();const toast=document.createElement('div');toast.dataset.testid='toast';toast.textContent='Your post was deleted.';document.body.append(toast);};};}
</script></body>'''

def send(page, cmd, **data):
    return page.evaluate('(m)=>window.dispatch(m)', dict(pruner=True,cmd=cmd,**data))

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), headless=True)
    page=browser.new_page()
    page.route('**/*', lambda route: route.fulfill(status=200,content_type='text/html',body=FIXTURE))
    def reset(path='/alice/status/12345'):
        page.goto('about:blank');page.set_content(FIXTURE);page.evaluate('(path)=>window.testLocation=new URL(path,"https://x.com")',path);page.add_script_tag(content=SCRIPT)
    item={'id':'12345','kind':'post','date':1640995199000,'author':'alice'}
    before=1640995200000
    reset('/alice'); result=send(page,'scan',owner='alice',reposts='skip');assert result['rows'][0]['id']=='12345';print('PASS live discovery')
    reset(); prep=send(page,'prepare',item=item,owner='alice',before=before);assert 'nonce' in prep,prep;assert page.evaluate('window.clicks')==0
    result=send(page,'commit',nonce=prep['nonce']);assert result.get('verified') is True,result;assert result['closed'] and result['clickSent'];assert page.locator('[role=dialog]').count()==0;assert page.evaluate('window.clicks')==1;print('PASS explicit prepare/commit and success toast')
    reset(); result=send(page,'prepare',item=item,owner='bob',before=before);assert 'error' in result;assert page.evaluate('window.clicks')==0;print('PASS wrong account stops')
    reset(); result=send(page,'prepare',item=item,owner='alice',before=item['date']);assert 'error' in result;assert page.evaluate('window.clicks')==0;print('PASS cutoff rechecked on live page')
    reset(); prep=send(page,'prepare',item=item,owner='alice',before=before);page.evaluate("window.mockHold={reason:'HTTP 429'}");result=send(page,'commit',nonce=prep['nonce']);assert 'error' in result;assert page.evaluate('window.clicks')==0;print('PASS restriction between prepare and commit stops')
    reset(); prep=send(page,'prepare',item=item,owner='alice',before=before);result=send(page,'commit',nonce='bad');assert 'error' in result;assert page.evaluate('window.clicks')==0;print('PASS stale approval rejected')
    reset('/alice');page.evaluate("""()=>{const a=document.querySelector('article');a.querySelector('[data-testid=User-Name]').innerHTML='<a href="/bob">Bob</a><a href="/bob/status/12345"><time datetime="2023-01-01T00:00:00Z">Jan 1</time></a>';const c=document.createElement('div');c.dataset.testid='socialContext';c.textContent='You reposted';a.append(c);const b=document.createElement('button');b.dataset.testid='unretweet';b.textContent='Reposted';a.append(b);b.onclick=()=>{const u=document.createElement('button');u.dataset.testid='unretweetConfirm';u.textContent='Undo repost';document.body.append(u);u.onclick=()=>{window.clicks++;u.remove();b.dataset.testid='retweet';};};}""");assert send(page,'scan',owner='alice',reposts='skip')['rows']==[];r=send(page,'scan',owner='alice',reposts='all')['rows'][0];assert r['kind']=='repost' and r['date'] is None;page.evaluate("window.testLocation=new URL('https://x.com/bob/status/12345')");prep=send(page,'prepare',item=r,owner='alice',before=before);assert 'nonce' in prep,prep;assert send(page,'commit',nonce=prep['nonce']).get('verified') is True;assert page.evaluate('window.clicks')==1;print('PASS repost discovery, skip mode and explicit undo')
    reset('/alice'); result=send(page,'browseScan',owner='alice',reposts='skip');assert result['rows'][0]['id']=='12345';assert page.evaluate('window.clicks')==0;print('PASS browse collection without clicks')
    reset('/alice');page.evaluate("Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'})");result=send(page,'browseScan',owner='alice',reposts='skip');assert result=={'ended':True,'reason':'X tab hidden'},result;print('PASS hidden tab stops browse collection')
    reset(); prep=send(page,'prepare',item=dict(item,date=None),owner='alice',before=None);assert 'nonce' in prep,prep;assert send(page,'commit',nonce=prep['nonce']).get('verified') is True;print('PASS all-posts scope without archive timestamp')
    reset(); result=send(page,'prepare',item=item,owner='bob',before=None);assert 'error' in result;assert page.evaluate('window.clicks')==0;print('PASS all-posts scope still checks account')
    browser.close()
