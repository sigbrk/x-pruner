const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../preview/page.js'),'utf8').replace(/\}\)\(\);\s*$/, 'globalThis.lookup={target,waitTarget,prepare,observeRemoval,waitAction,postActionMenus};})();');
const old=Date.parse('2021-01-01T00:00:00Z');
const snowflake=String((BigInt(old)-1288834974657n)<<22n);
function fixture({profileDelay=0,id='12345',author='alice',linkSuffix='',headerId=null,headerDate=null,quoted=false,missing=false,delay=false,toast=null,notice=null,quotedNotice=null,hold=null,buttons=[],cellButtons=[],quoteButtons=[],cellTestId="cellInnerDiv",otherArticle=false}={}){
  const node=(tag,attrs={},children=[])=>{
    const n={tagName:tag,attrs,children,parent:null,href:attrs.href,textContent:attrs.text||'',getClientRects:()=>[1],getAttribute:k=>attrs[k]??null,contains:e=>e===n||children.some(c=>c.contains(e))};
    children.forEach(c=>{c.parent=n;c.parentElement=n;});
    const matches=(e,sel)=>sel.split(',').some(raw=>{
      const s=raw.trim();
      const split=s.lastIndexOf(' ');if(split>=0){const left=s.slice(0,split),right=s.slice(split+1);if(!matches(e,right))return false;for(let p=e.parent;p;p=p.parent)if(matches(p,left))return true;return false;}
      const m=s.match(/^([a-z]+)?(?:\[([\w-]+)(?:="([^"]+)")?\])?(?::not\(a\))?$/);
      return m&&(!m[1]||e.tagName===m[1].toUpperCase())&&(!m[2]||m[2] in e.attrs&&(m[3]===undefined||e.attrs[m[2]]===m[3]))&&(!s.endsWith(':not(a)')||e.tagName!=='A');
    });
    n.closest=sel=>{for(let e=n;e;e=e.parent)if(matches(e,sel))return e;return null;};
    n.querySelectorAll=sel=>children.flatMap(c=>[...(matches(c,sel)?[c]:[]),...c.querySelectorAll(sel)]);
    return n;
  };
  const a=(href,children=[])=>node('A',{href:'https://x.com'+href},children);
  const profile=node('A',{'data-testid':'AppTabBar_Profile_Link',href:'https://x.com/alice'});
  const name=node('DIV',{'data-testid':'User-Name'},[a('/'+author),...(headerId?[a('/'+author+'/status/'+headerId,[node('TIME',{datetime:headerDate})])]:[])]);
  const link=a('/'+author+'/status/'+id+linkSuffix);
  const makeButtons=specs=>specs.map(attrs=>node('BUTTON',attrs));
  const article=node('ARTICLE',{'data-testid':'tweet'},[name,quoted?node('DIV',{'role':'link'},[link]):link,...makeButtons(buttons),...(quoteButtons.length?[node('DIV',{'role':'link'},makeButtons(quoteButtons))]:[])]);
  const cell=node('DIV',{'data-testid':cellTestId},[article,...makeButtons(cellButtons),...(otherArticle?[node('ARTICLE',{},[])]:[])]);
  let visible=!missing&&!delay,clicks=0,dispatch,observer;
  const events=[],progress=[];
  let overlay=null,afterSleep=null;
  const afterTick=fn=>{afterSleep=fn;};
  function connectMenu({miss=0,menuAttrs={role:"menuitem",text:"Delete"},duplicateAction=false,flash=false,delaySheet=0,wrong=false,duplicate=false,disabled=false,stayOpen=false,slowClose=false}={}){
    const button=article.querySelectorAll('button')[0];
    button.click=()=>{
      events.push("menu");
      if(miss-->0)return;
      const del=node('BUTTON',menuAttrs);
      overlay=node('DIV',{role:'menu'},duplicateAction?[del,node('BUTTON',menuAttrs)]:[del]);
      del.click=()=>{
        events.push('menu Delete');
        // Match the observed nested button and separate Cancel control.
        const label=node('SPAN',{text:'Delete'});
        const confirm=node('BUTTON',{'data-testid':'confirmationSheetConfirm',role:'button',type:'button'},
          [node('DIV',{},[node('DIV',{},[node('SPAN',{},[label])])])]);
        confirm.textContent=label.textContent;
        confirm.disabled=disabled;
        const cancel=node('BUTTON',{text:'Cancel'});
        const sheet=node('DIV',{role:'alertdialog',text:wrong?'Delete message?':'Delete post?'},[confirm,cancel,...(duplicate?[node('BUTTON',confirm.attrs)]:[])]);
        overlay=null;
        function show(){events.push('popup');overlay=sheet;}
        if(delaySheet)afterTick(()=>{clock+=delaySheet;show();});
        else show();
        confirm.click=()=>{
          clicks++;events.push('confirm');
          if(stayOpen)return;
          if(slowClose){afterTick(()=>{events.push('closed');visible=false;overlay=null;});return;}
          visible=false;overlay=null;
          if(flash){
            overlay=node('DIV',{'data-testid':'toast',text:'Your post was deleted.'});
            observer?.();
            overlay=null;
          }
        };
      };
    };
  }
  class Watcher{
    constructor(fn){this.fn=fn;}
    observe(){observer=this.fn;}
    disconnect(){observer=null;}
  }
  const toastNode=toast?node('DIV',{'data-testid':'toast',text:toast}):null;
  const noticeNode=notice?node('SPAN',{text:notice}):null;
  const quoteNode=quotedNotice?node('ARTICLE',{},[node('SPAN',{text:quotedNotice})]):null;
  const document={querySelectorAll:sel=>node('DIV',{},[...(clock-old>=profileDelay?[profile]:[]),node('DIV',{'data-testid':'primaryColumn'},[...(visible?[cell]:[]),...(noticeNode?[noticeNode]:[]),...(quoteNode?[quoteNode]:[])]),...(toastNode?[toastNode]:[]),...(overlay?[overlay]:[])]).querySelectorAll(sel)};
  let clock=old;
  class FakeDate extends Date{static now(){return clock;}}
  const context=vm.createContext({document,MutationObserver:Watcher,crypto:{randomUUID:()=>String(clock)},location:new URL('https://x.com/'+author+'/status/'+id),URL,URLSearchParams,Date:FakeDate,getComputedStyle:()=>({visibility:'visible'}),browser:{storage:{local:{get:async()=>({hold})}},runtime:{sendMessage:async m=>progress.push(m),onMessage:{addListener(fn){dispatch=fn;}}}},clearTimeout:()=>{},setTimeout:fn=>{clock+=250;if(delay)visible=true;const pending=afterSleep;afterSleep=null;pending?.();fn();}});
  vm.runInContext(source,context);
  return {context,events,progress,article,node,advance:ms=>{clock+=ms;},replaceButton(){
    const original=article.querySelectorAll('button')[0];
    const fresh=node('BUTTON',original.attrs);
    fresh.parent=fresh.parentElement=article;
    fresh.click=original.click;
    original.isConnected=false;
    original.click=()=>{throw Error('Clicked detached button');};
    article.children.splice(article.children.indexOf(original),1,fresh);
  },connectMenu,hideSheet(){const sheet=overlay;overlay=null;return ()=>{overlay=sheet;};},afterTick,clicks:()=>clicks,send:(cmd,data)=>dispatch({pruner:true,cmd,...data}),lookup:context.lookup,item:{id,kind:'post',author,date:old}};
}
test('full purge matches exact ID and author with no timestamp element',()=>{
  const {lookup,item}=fixture();assert.equal(lookup.target(item,'alice',null).id,item.id);
});
test('detail permalink outside header works with filtered mode using snowflake date',()=>{
  const {lookup,item}=fixture({id:snowflake});assert.equal(lookup.target(item,'alice',old+1000).id,item.id);
  assert.throws(()=>lookup.target(item,'alice',old),/cutoff mismatch/);
});
test('quoted target or different outer post must not be identified',()=>{
  for(const opts of [{quoted:true},{headerId:'99999',headerDate:'2021-01-01T00:00:00Z'}]){
    const {lookup,item}=fixture(opts);assert.equal(lookup.target(item,'alice',null),null);
  }
});
test('different owner rejected even in full purge',()=>{
  const {lookup,item}=fixture({author:'bob'});assert.throws(()=>lookup.target(item,'alice',null),/ownership mismatch/);
});
test('waits for late rendering and never clicks an absent target',async()=>{
  const delayed=fixture({delay:true});assert.equal((await delayed.lookup.waitTarget(delayed.item,'alice',null)).id,delayed.item.id);
  const missing=fixture({missing:true});const result=await missing.lookup.prepare(missing.item,'alice',null);assert.match(result.unavailable,/no action taken/);
});

test('recognizes alternate X success toast wording',async()=>{
  for(const toast of ['Your post was deleted.','Your post has been deleted.','Post successfully deleted','Successfully deleted your tweet']){
    const {lookup,item}=fixture({missing:true,toast});assert.equal((await lookup.observeRemoval(item,'alice',false,500)).verified,true);
  }
});
test('missing toast triggers read-only verification, not an error or another click',async()=>{
  const {lookup,item}=fixture({missing:true});assert.equal((await lookup.observeRemoval(item,'alice',false,500)).needsVerification,true);
});
test('fresh verification requires an explicit unavailable state outside quoted posts',async()=>{
  const good=fixture({missing:true,notice:'This Post is unavailable.'});
  const result=await good.lookup.observeRemoval(good.item,'alice',true,500);assert.equal(result.verified,true);assert.equal(result.unavailable,true);
  for(const options of [{missing:true},{missing:true,quotedNotice:'This Post is unavailable.'}]){
    const {lookup,item}=fixture(options);await assert.rejects(()=>lookup.observeRemoval(item,'alice',true,500),/Could not verify/);
  }
});
test('verification still stops on an account warning or existing hold',async()=>{
  const {lookup,item}=fixture({missing:true,toast:'Your post was deleted.',hold:{reason:'HTTP 429'}});
  await assert.rejects(()=>lookup.observeRemoval(item,'alice',false,500),/HTTP 429/);
});

test('action menu lookup uses real button labels as well as the previous caret selector',async()=>{
  for(const options of [
    {buttons:[{'data-testid':'caret'}]},
    {buttons:[{'aria-label':'More'}]},
    {buttons:[{'aria-label':'More options'},{'aria-label':'Share post'}]},
    {cellButtons:[{'aria-label':'More'}]},
    {cellTestId:'detailWrapper',cellButtons:[{'aria-label':'More','data-testid':'caret'}]},
    {buttons:[{'aria-haspopup':'menu'}]},
    {buttons:[{'aria-label':'More'}],quoteButtons:[{'data-testid':'caret'}]}
  ]){
    const {lookup,item}=fixture(options);
    assert.ok((await lookup.waitAction(item,'alice',null,500)).control);
  }
});
test('missing or ambiguous action controls block the batch, without skipping or clicking',async()=>{
  for(const options of [{},{buttons:[{'aria-label':'More'},{'aria-label':'More actions'}]},{quoteButtons:[{'data-testid':'caret'}]},{otherArticle:true,cellButtons:[{'data-testid':'caret'}]}]){
    const {lookup,item}=fixture(options);
    const result=await lookup.prepare(item,'alice',null);
    assert.match(result.blocked,/selector matched [02] controls/);
    assert.equal(result.unavailable,undefined);
    assert.ok(Array.isArray(result.diagnostics));
  }
});

test('a matching live post takes precedence over an unrelated unavailable notice',async()=>{
  const {lookup,item}=fixture({notice:'This Post is unavailable.'});
  const result=await lookup.observeRemoval(item,'alice',true,500);
  assert.equal(result.present,true);
  assert.equal(result.verified,undefined);
});
test('a page-level missing-page message with search suggestion is recognized',async()=>{
  const {lookup,item}=fixture({missing:true,notice:'Hmm…this page doesn’t exist. Try searching for something else.'});
  const result=await lookup.observeRemoval(item,'alice',true,500);
  assert.equal(result.unavailable,true);
});

test('full content-script path captures a transient toast and consumes each nonce once',async()=>{
  for(const flash of [true,false]){
    const h=fixture({buttons:[{'aria-label':'More','data-testid':'caret',role:'button','aria-haspopup':'menu'}]});
    h.connectMenu({flash});
    const prep=await h.send('prepare',{item:h.item,owner:'alice',before:null});
    assert.ok(prep.nonce,prep.error);
    assert.equal(h.clicks(),0);
    const result=await h.send('commit',{nonce:prep.nonce});
    if(flash)assert.equal(result.verified,true,result.error);
    else assert.equal(result.needsVerification,true,result.error);
    const again=await h.send('commit',{nonce:prep.nonce});
    assert.match(again.error,/stale/);assert.equal(h.clicks(),1);
  }
});

test('a late timer still checks the mounted sheet before reporting a timeout',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret'}]});
  h.connectMenu({flash:true,delaySheet:21000});
  const prep=await h.send('prepare',{item:h.item,owner:'alice',before:null});
  assert.ok(prep.nonce,JSON.stringify(prep));
  assert.equal(h.clicks(),0);
  const result=await h.send('commit',{nonce:prep.nonce});
  assert.equal(result.verified,true);
  assert.equal(h.clicks(),1);
});
test('a temporarily missing sheet during commit is reacquired without replaying the menu',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret'}]});
  h.connectMenu({flash:true});
  const prep=await h.send('prepare',{item:h.item,owner:'alice',before:null});
  h.afterTick(h.hideSheet());
  const result=await h.send('commit',{nonce:prep.nonce});
  assert.equal(result.verified,true);
  assert.equal(h.clicks(),1);
});
test('an absent sheet at commit returns an explicit no-click result',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret'}]});
  h.connectMenu({flash:true});
  const prep=await h.send('prepare',{item:h.item,owner:'alice',before:null});
  h.hideSheet();
  const result=await h.send('commit',{nonce:prep.nonce});
  assert.equal(result.notSent,true);
  assert.equal(result.diagnostics.matched,0);
  assert.equal(h.clicks(),0);
});
test('wrong, ambiguous and disabled confirmations never authorize a click',async()=>{
  for(const spec of [{wrong:true},{duplicate:true},{disabled:true}]){
    const h=fixture({buttons:[{'data-testid':'caret'}]});
    h.connectMenu(spec);
    const prep=await h.send('prepare',{item:h.item,owner:'alice',before:null});
    assert.match(prep.blocked,/No deletion sent/);
    assert.equal(prep.nonce,undefined);
    assert.equal(h.clicks(),0);
  }
});

test('menu, Delete, delayed popup, one confirmation, dismissal, then verification',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret'}]});
  h.connectMenu({delaySheet:2000,slowClose:true});
  const prep=await h.send('prepare',{item:h.item,owner:'alice',before:null});
  assert.deepEqual(h.events,['menu','menu Delete','popup']);
  const result=await h.send('commit',{nonce:prep.nonce});
  assert.deepEqual(h.events,['menu','menu Delete','popup','confirm','closed']);
  assert.equal(result.clickSent,true);assert.equal(result.closed,true);
  assert.equal(result.needsVerification,true);
  assert.equal(h.clicks(),1);
});
test('popup remaining open stops after one click and never requests a reload',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret'}]});
  h.connectMenu({stayOpen:true});
  const prep=await h.send('prepare',{item:h.item,owner:'alice',before:null});
  const result=await h.send('commit',{nonce:prep.nonce});
  assert.match(result.error,/popup did not close/);
  assert.equal(result.needsVerification,undefined);
  assert.equal(h.clicks(),1);
});

test('detail analytics identifies exact post without permalink but never a quote or conflicting article',()=>{
  const f=fixture({linkSuffix:'/analytics'});
  assert.equal(f.lookup.target(f.item,'alice',null).via,'analytics');
  for(const spec of [{quoted:true},{headerId:'98765'},{linkSuffix:'/photo/1'}]){
    const h=fixture({linkSuffix:'/analytics',...spec});
    assert.equal(h.lookup.target(h.item,'alice',null),null);
  }
});
test('check rejects the outgoing document before reading its account',async()=>{
  const h=fixture();
  const result=await h.send('check',{expectedId:'654321',owner:'bob',traceToken:'test'});
  assert.equal(result.documentChanged,true);
  assert.equal(h.events.length,0);
});
test('uses the remounted button and streams menu, delayed popup, confirmation and dismissal in order',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret',role:'button','aria-label':'More'}]});
  h.connectMenu({delaySheet:3500,flash:true});
  h.afterTick(h.replaceButton);
  const prep=await h.send('prepare',{item:h.item,owner:'alice',before:null,traceToken:'a'});
  assert.ok(prep.nonce,prep.error);
  assert.equal(h.clicks(),0);
  assert.ok(h.progress.every(m=>m.token==='a'&&m.type==='pruner-progress'));
  const result=await h.send('commit',{nonce:prep.nonce,traceToken:'b'});
  assert.ok(result.verified,result.error);
  assert.equal(h.clicks(),1);
  const trace=h.progress.map(m=>m.detail).join('\n');
  assert.match(trace,/replaced after scroll=true.*Clicking More menu.*Delete matches=1.*Delete menu item clicked.*matched=0.*matched=1.*ready and stable.*Clicking final Delete button.*Waiting for popup to close.*Removal verified/s);
  assert.doesNotMatch(trace,/alice|12345|https:|nonce/);
  assert.equal(h.progress.at(-1).token,'b');
});
test('missing article reports progress through timeout without any click',async()=>{
  const h=fixture({missing:true});
  const r=await h.send('prepare',{item:h.item,owner:'alice',before:null,traceToken:'t'});
  assert.ok(r.unavailable);
  assert.ok(h.progress.filter(m=>m.detail.includes('articles=0')).length>=6);
  assert.equal(h.events.length,0);
});

function graphFixture(){
  const h=fixture();
  h.context.document.cookie='ct0=testcsrf';
  h.context.AbortSignal=AbortSignal;
  const meta={client:'A'.repeat(80),DeleteTweet:'1234567890abc',DeleteRetweet:'abcdefghijk'};
  h.remove=(extra={})=>h.send('graphRemove',{item:{...h.item,owner:'alice'},before:null,owner:'alice',meta,...extra});
  return h;
}
test('post and repost requests are same-origin and require independent verification',async()=>{
  for(const kind of ['post','repost']){
    const h=graphFixture();
    let request;
    h.context.fetch=async(url,options)=>{
      request={url,options};
      return {ok:true,status:200,json:async()=>({data:{delete_tweet:{}}})};
    };
    const result=await h.remove({item:{...h.item,owner:'alice',kind}});
    assert.ok(result.needsVerification,result.error);
    assert.equal(result.verified,undefined);
    assert.equal(request.options.credentials,'same-origin');
    assert.equal(request.options.redirect,'error');
    assert.ok(request.url.endsWith(kind==='post'?'/DeleteTweet':'/DeleteRetweet'));
    const body=JSON.parse(request.options.body);
    assert.equal(body.variables[kind==='post'?'tweet_id':'source_tweet_id'],h.item.id);
    assert.equal(h.clicks(),0);
  }
});
test('wrong owner, cutoff or missing session never sends a mutation',async()=>{
  const h=graphFixture();
  let calls=0;
  h.context.fetch=async()=>{calls++;};
  assert.match((await h.remove({owner:'bob'})).error,/target/);
  assert.match((await h.remove({before:old})).error,/cutoff/);
  h.context.document.cookie='';
  assert.match((await h.remove()).error,/session/);
  assert.equal(calls,0);
});
test('HTTP failures, GraphQL errors and dropped replies stop without replay or leaking the body',async()=>{
  for(const mode of ['429','errors','disconnect','empty']){
    const h=graphFixture();
    let calls=0;
    h.context.fetch=async()=>{
      calls++;
      if(mode==='disconnect')throw Error('sensitive');
      if(mode==='429')return {ok:false,status:429,headers:{get:()=>null}};
      return {ok:true,status:200,json:async()=>mode==='empty'?{}:{errors:[{code:326,message:'sensitive'}]}};
    };
    const result=await h.remove();
    assert.match(result.error,/Recheck/);
    assert.doesNotMatch(result.error,/sensitive/);
    assert.equal(calls,1);
  }
});

test('a slow background profile can still verify after five seconds',async()=>{
  const f=fixture({profileDelay:11000,missing:true,notice:'This Post is unavailable.'});
  const result=await f.send('verifyRemoval',{item:f.item,owner:'alice'});
  assert.equal(result.unavailable,true,result.error);
});
test('missing profile is inconclusive only on a read, mismatches and holds still stop',async()=>{
  const f=fixture({profileDelay:Infinity});
  assert.equal((await f.send('verifyRemoval',{item:f.item,owner:'alice'})).inconclusive,true);
  assert.match((await f.send('check',{owner:'alice'})).error,/signed-in profile link/);
  const other=fixture({profileDelay:6500});
  assert.match((await other.send('verifyRemoval',{item:other.item,owner:'bob'})).error,/does not match/);
  const restricted=fixture({profileDelay:Infinity,hold:{reason:'HTTP 429'}});
  assert.match((await restricted.send('verifyRemoval',{item:restricted.item,owner:'alice'})).error,/429/);
});

test('a hidden tab can mount its More button when the exact article scrolls into view',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret','aria-label':'More'}]});
  h.context.document.visibilityState='hidden';
  const button=h.article.querySelectorAll('button')[0];
  let positioned=false;
  button.getClientRects=()=>positioned?[1]:[];
  h.article.scrollIntoView=()=>{positioned=true;};
  const result=await h.lookup.waitAction(h.item,'alice',null,1000);
  assert.ok(result.control===button);
});
test('a throttled background timer still performs the final menu lookup',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret'}]});
  const button=h.article.querySelectorAll('button')[0];
  button.getClientRects=()=>[];
  h.afterTick(()=>{h.advance(10000);button.getClientRects=()=>[1];});
  assert.ok((await h.lookup.waitAction(h.item,'alice',null)).control===button);
});
test('a nested caret resolves only to its own button',()=>{
  const h=fixture({buttons:[{},{"aria-label":"Share"}]});
  const button=h.article.querySelectorAll('button')[0];
  const marker=h.node('SPAN',{'data-testid':'caret'});
  marker.parent=marker.parentElement=button;
  button.children.push(marker);
  const matches=h.lookup.postActionMenus(h.article);
  assert.equal(matches.length,1);
  assert.ok(matches[0]===button);
});
test('a delayed article is checked after a background timer misses the deadline',async()=>{
  const h=fixture({delay:true});
  h.afterTick(()=>h.advance(20000));
  const result=await h.lookup.waitTarget(h.item,'alice',null);
  assert.equal(result?.id,h.item.id);
});
test('menu diagnostics distinguish a hidden caret from an absent one',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret'}]});
  h.context.document.visibilityState='hidden';
  h.article.querySelectorAll('button')[0].getClientRects=()=>[];
  const result=await h.lookup.waitAction(h.item,'alice',null,500);
  assert.equal(result.diagnostics[0].caretsInPost,1);
  assert.equal(result.diagnostics[0].matched,0);
  assert.equal(result.diagnostics[0].tab,'hidden');
  assert.equal(result.diagnostics[1].visible,false);
  assert.equal(h.clicks(),0);
});

test('a lost More click is retried on the same post before any Delete action',async()=>{
  const h=fixture({buttons:[{'data-testid':'caret'}]});
  h.connectMenu({miss:1});
  const result=await h.send('prepare',{item:h.item,owner:'alice',before:null});
  assert.ok(result.nonce,result.error);
  assert.deepEqual(h.events,['menu','menu','menu Delete','popup']);
  assert.equal(h.clicks(),0);
});
test('Delete actions support accessible buttons within the open menu',async()=>{
  for(const menuAttrs of [{'aria-label':'Delete post'},{role:'menuitem','aria-label':'Delete'},{text:'Delete'}]){
    const h=fixture({buttons:[{'data-testid':'caret'}]});
    h.connectMenu({menuAttrs});
    const result=await h.send('prepare',{item:h.item,owner:'alice',before:null});
    assert.ok(result.nonce,result.error);
    assert.deepEqual(h.events,['menu','menu Delete','popup']);
  }
});
test('a different action or ambiguous Delete menu cannot authorize a click',async()=>{
  for(const options of [{duplicateAction:true},{menuAttrs:{role:'menuitem',text:'Delete bookmark'}}]){
    const h=fixture({buttons:[{'data-testid':'caret'}]});
    h.connectMenu(options);
    const result=await h.send('prepare',{item:h.item,owner:'alice',before:null});
    assert.ok(result.blocked);
    assert.equal(result.diagnostics.menus,1);
    assert.deepEqual(h.events,['menu']);
  }
});
