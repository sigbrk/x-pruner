const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const P=require('../preview/core.js');
const script=['trace.js','dashboard.js'].map(name=>fs.readFileSync(path.join(__dirname,'../preview',name),'utf8')).join('\n');
async function setupDOM(tabs,options){
  options.saved.deletionMethod='dom';
  return setup(tabs,options);
}
async function setup(initialTabs,{saved={},locks=false,confirmations=[],removalMock=null}={}){
  const elements=new Map();
  const makeElement=()=>({value:'',checked:false,textContent:'',disabled:false,children:[],handlers:{},
    replaceChildren(){this.children=[];},append(...items){this.children.push(...items);},
    addEventListener(name,fn){this.handlers[name]=fn;},setAttribute(name,value){this[name]=value;}
  });
  const el=id=>{
    if(!elements.has(id))elements.set(id,makeElement());
    return elements.get(id);
  };
  el('filter').value='eligible';el('batchScope').value='all';
  const calls=[];
  let nextId=9999;
  const tabs=initialTabs.map(x=>({...x}));
  let progress,tick;
  const B={
    runtime:{getManifest:()=>({version:'1.4.0'}),onMessage:{addListener(fn){progress=fn;}}},
    storage:{local:{get:async()=>saved,set:async(data)=>{if(!removalMock)throw Error('Navigation must not save deletion configuration');Object.assign(saved,data);},remove:async(key)=>{delete saved[key];}},onChanged:{addListener(){}}},
    tabs:{
      get:async id=>({...tabs.find(t=>t.id===id),status:'complete'}),reload:async(id,options)=>{calls.push(['reload',id,options]);},sendMessage:async(id,data)=>{calls.push(['message',id,data.cmd]);return removalMock?.(data);},query:async()=>tabs, // Deliberately return every tab to exercise exact URL filtering.
      update:async(id,changes)=>{calls.push(['update',id,changes]);const t=tabs.find(t=>t.id===id);Object.assign(t,changes);return t;},
      remove:async id=>{calls.push(['remove',id]);tabs.splice(tabs.findIndex(t=>t.id===id),1);},
      create:async(options)=>{calls.push(['create',options]);const t={...options,id:nextId++,windowId:1};tabs.push(t);return t;}
    },
    windows:{update:async(id,changes)=>calls.push(['focus',id,changes])}
  };
  const prompts=[];
  let now=Date.now();
  class Clock extends Date{static now(){return now;}}
  const context=vm.createContext({Date:Clock,AbortSignal,setInterval:fn=>{tick=fn;return 1;},clearInterval:()=>{tick=null;},browser:B,Pruner:P,confirm:message=>{prompts.push(message);return confirmations.shift()??false;},document:{getElementById:el,querySelectorAll:()=>[],createElement:makeElement},navigator:locks?{locks:{request:async(name,options,cb)=>cb({})}}:{},setTimeout:removalMock?((fn,ms=0)=>{now+=ms;fn();return 1;}):setTimeout,clearTimeout,console});
  vm.runInContext(script,context);
  await new Promise(resolve=>setImmediate(resolve));
  return {el,calls,tabs,context,prompts,progress,advance(ms){now+=ms;tick?.();}};
}
test('Open own profile focuses an exact existing profile before cutoff is configured',async()=>{
  const tabs=Array.from({length:300},(_,i)=>({id:i+1,url:'https://x.com/other'+i,windowId:1}));
  tabs.push({id:301,url:'https://x.com/alice2',windowId:2},{id:302,url:'https://x.com/Alice/',windowId:3});
  const h=await setup(tabs);h.el('username').value='@Alice';
  await h.el('openProfile').onclick();
  assert.equal(h.calls.length,2);
  assert.equal(h.calls[0][0],'update');assert.equal(h.calls[0][1],302);assert.equal(h.calls[0][2].active,true);assert.equal(h.calls[0][2].url,undefined);
  assert.equal(h.calls[1][1],3);assert.match(h.el('tabMatch').textContent,/Matched @alice · profile/);
});
test('Open own profile creates a new tab instead of hijacking another account',async()=>{
  const h=await setup([{id:1,url:'https://x.com/alice2',windowId:1}]);
  h.el('username').value='alice';await h.el('openProfile').onclick();
  assert.equal(h.calls[0][0],'create');assert.equal(h.calls[0][1].url,'https://x.com/alice');
  assert.equal(h.tabs[0].url,'https://x.com/alice2');
});
test('Detect profile tab is read-only and updates automatically matched account',async()=>{
  const h=await setup([{id:3,url:'https://x.com/alice',windowId:1},{id:4,url:'https://x.com/bob',windowId:1}]);
  h.el('username').value='alice';await h.el('refresh').onclick();
  assert.match(h.el('tabMatch').textContent,/Matched @alice · profile/);assert.equal(h.calls.length,0);
  h.el('username').value='nobody';await h.el('refresh').onclick();
  assert.match(h.el('tabMatch').textContent,/No matching tab for @nobody/);
});
test('Search uses from alone with a blank cutoff and adds until only with a date',async()=>{
  const h=await setup([{id:3,url:'https://x.com/alice',windowId:1}],{saved:{cfg:{username:'alice',before:'2022-01-01'}}});
  h.el('username').value='alice';h.el('before').value='';await h.el('openSearch').onclick();
  assert.equal(new URL(h.calls[0][1].url).searchParams.get('q'),'from:alice');
  h.calls.length=0;
  h.el('before').value='2022-01-01';await h.el('openSearch').onclick();
  assert.equal(h.calls[0][0],'create');assert.equal(new URL(h.calls[0][1].url).searchParams.get('q'),'from:alice until:2022-01-01');
  await h.el('refresh').onclick();assert.match(h.el('tabMatch').textContent,/Matched @alice · search/);
  assert.equal(await vm.runInContext('chosen()',h.context),10000);
});

const old=Date.parse('2020-01-01T00:00:00Z');
function readyPost(i,extra={}){const id=String(10000+i);return {id,key:'p:'+id,kind:'post',date:old,owner:'alice',live:true,...extra};}
const savedCfg={username:'alice',before:'2022-01-01',reposts:'skip',exclusions:''};
const ownTab={id:3,url:'https://x.com/alice',windowId:1};
test('13 ready posts are included automatically, and no individual review or selection is required',async()=>{
  const h=await setup([ownTab],{saved:{cfg:savedCfg,rows:Array.from({length:13},(_,i)=>readyPost(i))},locks:true});
  assert.match(h.el('counts').textContent,/13 ready to delete/);
  assert.match(h.el('batchSummary').textContent,/All 13 ready posts included/);
  assert.equal(h.el('all').textContent,'Select all (13)');
  assert.equal(h.el('rows').children[0].children[0].children[0].checked,true);
  assert.match(h.el('run').textContent,/up to 5/);
  assert.match(h.el('progressTotal').textContent,/13 remaining/);
  assert.equal(h.calls.length,0);
});
test('individual checkboxes can deselect a post, then Select all restores the entire queue',async()=>{
  const h=await setup([ownTab],{saved:{cfg:savedCfg,rows:[readyPost(1),readyPost(2),readyPost(3)]}});
  const check=h.el('rows').children[0].children[0].children[0];
  assert.equal(check.disabled,false);check.checked=false;check.handlers.change();
  assert.equal(h.el('batchScope').value,'selected');assert.match(h.el('batchSummary').textContent,/2 of 3/);
  h.el('none').onclick();assert.match(h.el('batchSummary').textContent,/0 of 3/);
  h.el('all').onclick();assert.equal(h.el('batchScope').value,'all');assert.match(h.el('batchSummary').textContent,/All 3/);
});
test('previously attempted posts are not counted as ready or included in all',async()=>{
  const h=await setup([ownTab],{saved:{cfg:savedCfg,rows:[readyPost(1),readyPost(2)],log:[{key:'p:10001',state:'confirmed',at:Date.now()-86400001}]},locks:true});
  assert.match(h.el('counts').textContent,/1 ready to delete/);
  assert.match(h.el('counts').textContent,/1 already attempted/);
  assert.equal(h.el('rows').children.length,1);
  assert.match(h.el('run').textContent,/up to 1/);
});
test('delete-all mode ignores dates and thread exclusions, displays its scope and searches without a cutoff',async()=>{
  const h=await setup([ownTab],{saved:{cfg:{...savedCfg,allPosts:true,before:'',exclusions:'10001'},rows:[readyPost(1),readyPost(2,{date:Date.now()}),readyPost(3,{date:null})]},locks:true});
  assert.equal(h.el('allPosts').checked,true);
  assert.match(h.el('counts').textContent,/3 ready to delete/);
  assert.match(h.el('batchMode').textContent,/cutoff and thread exclusions ignored/);
  assert.match(h.el('batchMode').textContent,/All dates and threads/);
  await h.el('openSearch').onclick();assert.equal(new URL(h.calls[0][1].url).searchParams.get('q'),'from:alice');
});
test('explicit manual selection remains respected',async()=>{
  const h=await setup([ownTab],{saved:{cfg:savedCfg,rows:[readyPost(1),readyPost(2)]},locks:true});
  h.el('none').onclick();
  await h.el('run').onclick();assert.match(h.el('status').textContent,/2 posts are ready/);assert.equal(h.prompts.length,0);
  const check=h.el('rows').children[0].children[0].children[0];check.checked=true;check.handlers.change();
  assert.match(h.el('run').textContent,/up to 1/);assert.match(h.el('batchSummary').textContent,/1 of 2/);
});

test('reposts require no extra approval checkbox; date exception is visible before starting',async()=>{
  const h=await setup([ownTab],{saved:{cfg:{...savedCfg,reposts:'all'},rows:[{id:'12345',key:'r:12345',kind:'repost',date:null,owner:'alice',author:'bob',live:true}]},locks:true});
  assert.match(h.el('batchMode').textContent,/Reposts included regardless of date/);
});

test('after a missing success toast the dashboard checks the exact URL without another delete',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)]};
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd})=>{
    switch(cmd){case 'check':return {};case 'prepare':return {nonce:'n'};case 'commit':return {clickSent:true,closed:true,needsVerification:true};case 'verifyRemoval':return {verified:true,unavailable:true,evidence:'Exact post URL reports unavailable after the deletion attempt'};default:throw Error('Unexpected '+cmd);}
  }});
  await h.el('run').onclick();
  assert.equal(saved.log[0].state,'unavailable-after-attempt');
  assert.equal(h.calls.filter(c=>c[0]==='reload').length,0);
  assert.equal(h.calls.filter(c=>c[0]==='update'&&c[1]===3&&c[2].url).length,0);
  assert.equal(h.calls.find(c=>c[2]==='verifyRemoval')[1],10000);
  assert.equal(h.calls.find(c=>c[0]==='create')[1].active,false);
  assert.deepEqual(h.calls.find(c=>c[0]==='remove'),['remove',10000]);
  assert.deepEqual(h.calls.filter(c=>c[0]==='message').map(c=>c[2]),['check','prepare','commit','verifyRemoval']);
  assert.equal(saved.hold,undefined);
});

test('menu selector failure stops with diagnostics without a hold or skipping the post',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)],hold:{at:Date.now(),reason:'Expected exactly one post action menu; found 0.'}};
  const h=await setupDOM([{...ownTab,active:true}],{saved,locks:true,removalMock:({cmd})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')return {blocked:'Post action menu selector mismatch',diagnostics:[{label:'More'}]};
    throw Error('Unexpected '+cmd);
  }});
  await h.el('run').onclick();
  assert.equal(saved.hold,undefined);assert.equal(saved.log,undefined);
  assert.match(h.el('status').textContent,/Stopped: Post action menu selector mismatch/);
  assert.match(h.el('counts').textContent,/2 ready to delete/);
  assert.match(h.el('selectorDetails').textContent,/More/);
  assert.deepEqual(h.calls.filter(c=>c[0]==='message').map(c=>c[2]),['check','prepare']);
});

test('background DOM run never activates the tab or focuses its window',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)]};let prepared=0;
  const h=await setupDOM([{...ownTab,active:false}],{saved,locks:true,removalMock:({cmd})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare'){prepared++;return {nonce:'n'};}
    if(cmd==='commit')return {clickSent:true,closed:true,verified:true};
    throw Error('Unexpected '+cmd);
  }});
  await h.el('run').onclick();
  assert.equal(saved.log.length,1);assert.equal(saved.log[0].state,'confirmed');
  assert.equal(prepared,1);
  assert.equal(h.tabs[0].active,false);
  assert.ok(!h.calls.some(c=>c[0]==='focus'||(c[0]==='update'&&'active' in c[2])));
  assert.deepEqual(h.calls.filter(c=>c[0]==='message').map(c=>c[2]),['check','prepare','commit']);
});

function attempt(id='10002',state='reviewed-no-retry'){
  return {key:'p:'+id,id,kind:'post',at:Date.now()-120000,state,note:`Could not verify ${id}: post still present. No automatic retry.`};
}
test('second post visible on stale read is checked twice, never deleted twice',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2),readyPost(3)]};
  let checks=0;
  const committed=[];
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd,item,nonce})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')return {nonce:item.id};
    if(cmd==='commit'){
      committed.push(nonce);
      return nonce==='10002'?{clickSent:true,closed:true,needsVerification:true}:{clickSent:true,closed:true,verified:true};
    }
    if(cmd==='verifyRemoval'){
      assert.equal(item.id,'10002');
      return ++checks===1?{present:true}:{verified:true,unavailable:true};
    }
  }});
  await h.el('run').onclick();
  assert.deepEqual(committed,['10001','10002','10003']);
  assert.equal(checks,2);
  assert.ok(saved.log[1].at-saved.log[0].at>=60000);
  assert.equal(saved.log[1].state,'unavailable-after-attempt');
  assert.equal(saved.hold,undefined);
});
test('still visible entries move behind fresh work and receive one retry each',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2),readyPost(3)]};
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd,item,nonce})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')return {nonce:item.id};
    if(cmd==='commit')return nonce==='10001'?{clickSent:true,closed:true,verified:true}:{clickSent:true,closed:true,needsVerification:true};
    if(cmd==='verifyRemoval')return {present:true};
  }});
  await h.el('run').onclick();
  assert.deepEqual(Array.from(saved.log,x=>x.id),['10001','10002','10003','10002','10003']);
  assert.equal(saved.log[1].state,'still-present');
  assert.equal(saved.hold,undefined);
  assert.equal(h.el('runState').textContent,'Retries pending');
  assert.equal(h.el('retryCount').textContent,'2');
  assert.equal(h.el('recheck').hidden,false);
  assert.equal(h.calls.filter(c=>c[2]==='commit').length,5);
});
test('legacy reviewed-no-retry and matching stale hold recover across dashboard restart',async()=>{
  const old=attempt();
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2,{archive:true}),readyPost(3)],log:[{...attempt('10001','confirmed'),note:'posted'},old],hold:{at:old.at,reason:old.note}};
  const h=await setupDOM([],{saved,locks:true,removalMock:({cmd,item,nonce})=>{
    if(cmd==='verifyRemoval')return {present:true};
    if(cmd==='check')return {};
    if(cmd==='prepare')return {nonce:item.id};
    if(cmd==='commit')return {clickSent:true,closed:true,verified:true};
  }});
  assert.equal(h.el('hold').textContent,'');
  assert.match(h.el('recovery').textContent,/Previous attempt/);
  assert.match(h.el('recheck').textContent,/10002/);
  await h.el('recheck').onclick();
  assert.equal(saved.hold,undefined);
  assert.equal(h.calls.filter(c=>c[2]==='commit').length,0);
  assert.equal(saved.log[1].state,'requeued');
  assert.equal(saved.log.length,2);
  assert.equal(P.budget(saved.log).remaining,28);
  await h.el('run').onclick();
  assert.match(h.el('liveLog').textContent,/retrying once/);
  assert.equal(saved.log[2].id,'10003');
  assert.equal(saved.log[3].id,'10002');
  assert.doesNotMatch(h.el('currentRun').textContent,/10001|Could not verify/);
  assert.match(h.el('log').textContent,/10001/);
  assert.equal(h.el('recheck').hidden,true);
});
test('recovery of a gone post sends no click, and respects active restrictions',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(2)],log:[attempt('10002','uncertain')],hold:{at:Date.now(),reason:'X returned HTTP 429.'}};
  const h=await setup([ownTab],{saved,locks:true,removalMock:({cmd})=>cmd==='verifyRemoval'?{verified:true,unavailable:true}:{}});
  await h.el('recheck').onclick();
  assert.match(h.el('hold').textContent,/Active hold since .*429/);
  assert.equal(h.calls.length,0);
  delete saved.hold;
  await h.el('recheck').onclick();
  assert.equal(saved.log[0].state,'unavailable-after-attempt');
  assert.equal(h.calls.filter(c=>c[2]==='commit').length,0);
  assert.equal(h.el('recheck').hidden,true);
});
test('new run clears old diagnostics and history stays separate even when cancelled',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)],log:[attempt('10002','confirmed')]};
  const h=await setupDOM([ownTab],{saved,locks:true,confirmations:[false],removalMock:()=>({})});
  h.el('each').checked=true;
  h.el('selectorPanel').hidden=false;h.el('selectorDetails').textContent='last failure';h.el('historyPanel').open=true;
  await h.el('run').onclick();
  assert.equal(h.el('selectorPanel').hidden,true);
  assert.equal(h.el('selectorDetails').textContent,'');
  assert.equal(h.el('historyPanel').open,false);
  assert.doesNotMatch(h.el('currentRun').textContent,/10002|failure/);
  assert.match(h.el('log').textContent,/10002/);
});

test('an open popup or explicit confirmation failure still stops without navigating',async()=>{
  for(const outcome of ['open','failed','unacknowledged']){
    const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)]};
    const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd})=>{
      if(cmd==='check')return {};
      if(cmd==='prepare')return {nonce:'n'};
      if(cmd==='commit'){
        if(outcome==='failed')return {error:'Expected exactly one delete confirmation; found 0.'};
        if(outcome==='open')return {clickSent:true,closed:false,needsVerification:true};
        return {needsVerification:true};
      }
      throw Error('Unexpected '+cmd);
    }});
    await h.el('run').onclick();
    assert.equal(saved.log.length,1);
    assert.equal(saved.log[0].state,'uncertain');
    assert.equal(h.calls.filter(c=>c[0]==='reload'||c[0]==='create').length,1);
    assert.equal(h.calls.filter(c=>c[0]==='update'&&c[2].url).length,0);
    assert.deepEqual(h.calls.filter(c=>c[0]==='message').map(c=>c[2]),['check','prepare','commit']);
  }
});
test('rechecking cannot override exclusions or bypass manual selection',async()=>{
  const row=readyPost(2);
  const saved={cfg:{...savedCfg,exclusions:row.id},rows:[row],log:[attempt()]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:()=>({present:true})});
  h.el('none').onclick();
  await h.el('recheck').onclick();
  assert.match(h.el('status').textContent,/filters protect/);
  assert.match(h.el('counts').textContent,/0 ready to delete/);
  await h.el('run').onclick();
  assert.equal(h.prompts.length,0);
  assert.equal(h.calls.filter(c=>c[2]==='commit').length,0);
});

test('confirmation timeout leaves the post queued and reports raw and visible counts',async()=>{
  for(const stage of ['prepare','commit']){
    const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)]};
    const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd})=>{
      if(cmd==='check')return {};
      if(cmd===stage)return {blocked:'Delete confirmation unavailable',diagnostics:{matched:1,visible:0},notSent:stage==='commit'};
      if(cmd==='prepare')return {nonce:'prepare'};
      throw Error('Unexpected '+cmd);
    }});
    await h.el('run').onclick();
    assert.equal(saved.log?.length||0,0);
    assert.equal(saved.hold,undefined);
    assert.match(h.el('counts').textContent,/2 ready to delete/);
    assert.match(h.el('status').textContent,/Delete confirmation unavailable/);
    assert.equal(JSON.parse(h.el('selectorDetails').textContent).matched,1);
    assert.equal(h.calls.filter(c=>c[2]==='prepare').length,1);
    assert.equal(h.calls.filter(c=>c[2]==='verifyRemoval').length,0);
  }
});

test('live progress reaches dashboard before prepare returns, even if media never finishes loading',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1,{text:'personal text'})]};
  let token,release,expected;
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:m=>{
    if(m.cmd==='check'){expected=m.expectedId;return {};}
    if(m.cmd==='prepare'){
      token=m.traceToken;
      return new Promise(resolve=>{release=resolve;});
    }
    throw Error('Unexpected command');
  }});
  const get=h.context.browser.tabs.get;
  h.context.browser.tabs.get=async id=>({...await get(id),status:'loading'});
  const pending=h.el('run').onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(expected,'10001');
  assert.ok(token);
  assert.ok(!h.tabs[0].active);
  const event={type:'pruner-progress',token,detail:'Clicking More menu'};
  const sender={tab:{id:h.calls.find(c=>c[2]==='prepare')[1]},frameId:0};
  h.progress({...event,detail:'wrong tab'},{...sender,tab:{id:99}});
  h.progress({...event,detail:'wrong frame'},{...sender,frameId:1});
  h.progress({...event,detail:'wrong token',token:'other'},sender);
  h.progress(event,sender);
  h.advance(12500);
  assert.match(h.el('liveStep').textContent,/Clicking More menu · 12s since last event · still waiting/);
  let copied;
  h.context.navigator.clipboard={writeText:async value=>{copied=value;}};
  await h.el('copyTrace').onclick();
  assert.match(copied,/status=loading/);
  assert.match(copied,/\[X \/ prepare\] Clicking More menu/);
  assert.doesNotMatch(copied,/wrong|personal text|10001|alice/);
  release({blocked:'Menu unavailable'});
  await pending;
  h.progress({...event,detail:'stale message'},sender);
  assert.doesNotMatch(h.el('liveLog').textContent,/stale message/);
  assert.match(h.el('liveLog').textContent,/Menu unavailable/);
  h.el('each').checked=true;
  await h.el('run').onclick();
  assert.doesNotMatch(h.el('liveLog').textContent,/Menu unavailable/);
});
test('reconnects on outgoing document and bounds persistent prepare failures',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)]};
  let checks=0,injections=0;
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:m=>{
    if(m.cmd==='check')return ++checks===1?{documentChanged:true}:{};
    throw Error('Tab disconnected');
  }});
  h.context.browser.scripting={executeScript:async options=>{
    injections++;assert.ok(options.injectImmediately);
    return [{}];
  }};
  await h.el('run').onclick();
  assert.equal(injections,1);
  assert.deepEqual(h.calls.filter(c=>c[0]==='message').map(c=>c[2]),['check','check','prepare','check','prepare','check','prepare']);
  assert.equal(h.calls.filter(c=>c[0]==='create').length,3);
  assert.match(h.el('status').textContent,/Could not reconnect/);
  assert.match(h.el('liveLog').textContent,/Outgoing document/);
  assert.match(h.el('liveLog').textContent,/prepare delivery failed/);
  assert.equal(saved.log?.length||0,0);
});

test('clearing a saved cutoff enables all dates and sends null only for the non-excluded post',async()=>{
  const saved={cfg:{...savedCfg,exclusions:'10001'},rows:[readyPost(1,{archive:true}),readyPost(2,{archive:true,date:null})]};
  const prepared=[];
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:m=>{
    if(m.cmd==='check')return {};
    if(m.cmd==='prepare'){prepared.push([m.item.id,m.before]);return {blocked:'Test completed'};}
    throw Error('Unexpected command');
  }});
  assert.match(h.el('batchMode').textContent,/2022-01-01 UTC/);
  assert.match(h.el('counts').textContent,/0 ready to delete/);
  h.el('before').value='';
  await h.el('save').onclick();
  assert.equal(saved.cfg.before,'');
  assert.equal(saved.cfg.allPosts,false);
  assert.match(h.el('counts').textContent,/1 ready to delete/);
  await h.el('run').onclick();
  assert.match(h.el('batchMode').textContent,/All dates · Thread exclusions apply/);
  assert.deepEqual(prepared,[['10002',null]]);
});
test('partial date input cannot accidentally remove the saved cutoff',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:()=>({})});
  h.el('before').value='';
  h.el('before').validity={badInput:true};
  for(const action of ['save','openSearch','run']){
    await h.el(action).onclick();
    assert.match(h.el('status').textContent,/Complete the cutoff/);
  }
  assert.equal(saved.cfg.before,'2022-01-01');
  assert.equal(h.calls.length,0);
  assert.equal(h.prompts.length,0);
});
test('fresh archive import works with only a handle and no cutoff or override',async()=>{
  const saved={};
  const h=await setup([],{saved,locks:true,removalMock:()=>({})});
  h.el('username').value='alice';
  h.el('files').files=[
    {name:'account.js',text:async()=>'window.YTD.account.part0 = [{"account":{"username":"alice"}}]'},
    {name:'tweets.js',text:async()=>'window.YTD.tweets.part0 = [{"tweet":{"id_str":"12345"}},{"tweet":{"id_str":"12346","created_at":"2026-12-01T12:00:00Z"}}]'}
  ];
  await h.el('import').onclick();
  assert.match(h.el('counts').textContent,/2 ready to delete/);
  assert.equal(saved.cfg.before,'');
  assert.equal(saved.cfg.allPosts,false);
  assert.match(h.el('batchMode').textContent,/All dates · No thread exclusions/);
});

test('Copy log masks a bare username, @handles, URLs and IDs even in browser errors',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:({cmd})=>{
    if(cmd==='check')return {};
    throw Error('ALIce @bob https://x.com/carol/status/123456 post_543210');
  }});
  await h.el('run').onclick();
  let copied;
  h.context.navigator.clipboard={writeText:async text=>{copied=text;}};
  await h.el('copyTrace').onclick();
  assert.match(copied,/\[account\] \[account\] \[URL\] post_\[ID\]/);
  assert.doesNotMatch(copied,/alice|bob|carol|123456|543210|10001/i);
});

test('countdown is visible between attempts and Home can open the next post directly',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)]};
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd,item})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')return {nonce:item.id};
    if(cmd==='commit'){
      h.tabs.find(t=>t.id===9999).url='https://x.com/home';
      return {clickSent:true,closed:true,verified:true};
    }
    throw Error('Unexpected '+cmd);
  }});
  const steps=[];
  const delay=h.context.setTimeout;
  h.context.setTimeout=(fn,ms)=>{
    if(ms===1000)steps.push(h.el('liveStep').textContent);
    return delay(fn,ms);
  };
  await h.el('run').onclick();
  assert.deepEqual(h.calls.filter(c=>c[0]==='update').map(c=>[c[1],c[2].url]),[
    [9999,ownTab.url+'/status/10002']
  ]);
  assert.equal(h.tabs[0].url,ownTab.url);
  assert.equal(h.calls.find(c=>c[0]==='create')[1].url,ownTab.url+'/status/10001');
  assert.ok(saved.log[1].at-saved.log[0].at>=60000&&saved.log[1].at-saved.log[0].at<=65000);
  assert.ok(steps.some(s=>s.includes('Next attempt in 59s · 60s minimum interval')));
  assert.match(steps.at(-1),/Next attempt in [12]s/);
  assert.doesNotMatch(h.el('liveLog').textContent,/Next attempt in 59s/);
});

test('pace presets persist separately and invalid custom fields disable starting',async()=>{
  const saved={cfg:savedCfg};
  const h=await setup([ownTab],{saved,locks:true,removalMock:()=>({})});
  for(const [key,daily,days] of [['fast',334,30],['slow',167,60]]){
    h.el('preset').value=key;
    h.el('preset').onchange();
    assert.equal(saved.pacing.daily,daily);
    assert.equal(saved.pacing.batch,daily);
    assert.match(h.el('estimate').textContent,new RegExp('~'+days+' days'));
  }
  h.el('interval').value='0';
  h.el('interval').oninput();
  assert.ok(h.el('run').disabled);
  assert.equal(saved.pacing.interval,60);
  h.el('interval').value='120';
  h.el('interval').oninput();
  assert.equal(saved.pacing.interval,120);
  assert.equal(h.el('preset').value,'custom');
});

const graphPace={method:'graphql',interval:90,daily:3,batch:2};
const mainJS='https://abs.twimg.com/responsive-web/client-web/main.123abc.js';
const client='A'.repeat(85);
test('GraphQL keeps original tab, observes custom pace and verifies every post separately',async()=>{
  const saved={cfg:savedCfg,pacing:graphPace,rows:[readyPost(1),readyPost(2),readyPost(3)]};
  const sent=[];
  const h=await setup([ownTab],{saved,locks:true,removalMock:m=>{
    if(m.cmd==='graphSetup')return {urls:['https://invalid.test/main.js',mainJS]};
    if(m.cmd==='graphRemove'){
      sent.push(m.item.id);
      assert.equal(saved.log.at(-1).state,'pending');
      assert.equal(m.meta.DeleteTweet,'abcdefghijklmnop');
      return {submitted:true,needsVerification:true};
    }
    if(m.cmd==='verifyRemoval')return {verified:true,unavailable:true};
    throw Error(m.cmd);
  }});
  h.context.fetch=async(url,options)=>{
    assert.equal(url,mainJS);
    assert.equal(options.credentials,'omit');
    return {ok:true,text:async()=>`"${client}";{queryId:"abcdefghijklmnop",operationName:"DeleteTweet"}`};
  };
  await h.el('run').onclick();
  assert.deepEqual(sent,['10001','10002'],h.el('status').textContent);
  assert.ok(saved.log[1].at-saved.log[0].at>=90000&&saved.log[1].at-saved.log[0].at<=95000);
  assert.equal(h.calls.filter(c=>c[2]==='verifyRemoval').length,2);
  assert.equal(h.calls.filter(c=>c[0]==='update'&&c[1]===3).length,0);
  assert.ok(!JSON.stringify(saved).includes(client));
  assert.ok(!h.el('liveLog').textContent.includes(client));
});
test('missing operation metadata blocks before logging an attempt',async()=>{
  const saved={cfg:savedCfg,pacing:graphPace,rows:[readyPost(1)]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:()=>({urls:[mainJS]})});
  h.context.fetch=async()=>({ok:true,text:async()=>'"'+client+'"'});
  await h.el('run').onclick();
  assert.match(h.el('status').textContent,/metadata unavailable/);
  assert.equal(saved.log,undefined);
});

function simulateProfileCopy(h){
  const tabs=h.context.browser.tabs;
  tabs.duplicate=async(id,options)=>{
    h.calls.push(['duplicate',id,options.active]);
    const copy={...h.tabs.find(t=>t.id===id),id:799,active:options.active};
    h.tabs.push(copy);
    return copy;
  };
}
test('GraphQL verification recovers from Invalid tab ID after navigation without repeating the mutation',async()=>{
  const saved={cfg:savedCfg,pacing:graphPace,rows:[readyPost(1)]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:m=>{
    if(m.cmd==='graphSetup')return {urls:[mainJS]};
    if(m.cmd==='graphRemove')return {submitted:true,needsVerification:true};
    if(m.cmd==='verifyRemoval')return {verified:true,unavailable:true};
    throw Error(m.cmd);
  }});
  h.context.fetch=async()=>({ok:true,text:async()=>`"${client}";{queryId:"abcdefghijklmnop",operationName:"DeleteTweet"}`});
  simulateProfileCopy(h);
  const tabs=h.context.browser.tabs,get=tabs.get;
  let polls=0;
  tabs.get=async id=>{
    if(id===799&&++polls>=3)throw Error('Invalid tab ID: 799');
    if(id===799&&polls===2)return {url:ownTab.url,status:'loading'};
    return get(id);
  };
  await h.el('run').onclick();
  assert.equal(saved.log[0].state,'unavailable-after-attempt',h.el('status').textContent);
  assert.equal(h.calls.filter(c=>c[2]==='graphRemove').length,1);
  assert.deepEqual(h.calls.find(c=>c[0]==='duplicate'),['duplicate',3,false]);
  assert.equal(h.calls.find(c=>c[0]==='create')[1].url,ownTab.url+'/status/10001');
  assert.equal(h.calls.filter(c=>c[0]==='update'&&c[1]===3).length,0);
  assert.match(h.el('liveLog').textContent,/Retrying only the read/);
});
test('Recheck repairs a previous invalid-tab attempt in a profile copy with no writes to X',async()=>{
  const entry={...attempt('10002','uncertain'),note:'Invalid tab ID: 799'};
  const saved={cfg:savedCfg,rows:[readyPost(2)],log:[entry]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:()=>({verified:true,unavailable:true})});
  simulateProfileCopy(h);
  await h.el('recheck').onclick();
  assert.equal(entry.state,'unavailable-after-attempt');
  assert.deepEqual(h.calls.filter(c=>c[0]==='message'),[['message',799,'verifyRemoval']]);
  assert.equal(h.tabs.length,1);
  assert.equal(h.tabs[0].url,ownTab.url);
});
test('two disappearing verification tabs preserve uncertainty and stop',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(2)],log:[attempt('10002','uncertain')]};
  const h=await setup([],{saved,locks:true,removalMock:()=>({})});
  h.context.browser.tabs.get=async id=>{throw Error('Invalid tab ID: '+id);};
  await h.el('recheck').onclick();
  assert.equal(saved.log[0].state,'uncertain');
  assert.equal(h.calls.filter(c=>c[0]==='create').length,2);
  assert.equal(h.calls.filter(c=>c[0]==='message').length,0);
  assert.match(h.el('status').textContent,/disappeared twice/);
});

test('start immediately and count unavailable once in live progress',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)],pacing:{method:'dom',interval:60,daily:30,batch:1}};
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd})=>{
    if(cmd==='prepare')return {nonce:'n'};
    if(cmd==='commit')return {clickSent:true,closed:true,needsVerification:true};
    if(cmd==='verifyRemoval')return {verified:true,unavailable:true};
    return {};
  }});
  await h.el('run').onclick();
  assert.equal(h.prompts.length,0);
  assert.equal(h.el('progressTotal').textContent,'1 of 2 done · 1 remaining');
  assert.equal(h.el('progressBar').value,1);
  assert.match(h.el('progressDetail').textContent,/0 confirmed deletions · 1 now unavailable/);
  assert.doesNotMatch(h.el('currentRun').textContent,/unavailable-after-attempt/);
  assert.match(h.el('liveLog').textContent,/Done · post no longer available/);
});

test('progress restores latest outcomes and respects inventory filters',async()=>{
  const saved={cfg:{...savedCfg,reposts:'all'},rows:[readyPost(1),readyPost(2),readyPost(3),readyPost(4,{date:Date.now()}),readyPost(5,{key:'r:10005',kind:'repost'})],
    log:[attempt('10001','uncertain'),attempt('10001','confirmed'),attempt('10002','unavailable-after-attempt'),attempt('10003','still-present'),attempt('10004','confirmed'),{...attempt('10005','confirmed'),kind:'repost',key:'r:10005'}]};
  const h=await setup([ownTab],{saved,locks:true});
  assert.equal(h.el('progressTotal').textContent,'3 of 4 done · 1 remaining');
  assert.equal(h.el('progressDetail').textContent,'1 confirmed deletion · 1 now unavailable · 1 repost undone · 1 unresolved');
});

test('opt-in confirmation prompts only for individual item before submission',async()=>{
  const h=await setupDOM([ownTab],{saved:{cfg:savedCfg,rows:[readyPost(1)]},locks:true,removalMock:()=>({})});
  h.el('each').checked=true;
  await h.el('run').onclick();
  assert.equal(h.prompts.length,1);
  assert.match(h.prompts[0],/Remove post 10001/);
  assert.ok(!h.calls.some(c=>c[2]==='prepare'));
});

test('archive import with a missing exclusion queues unrelated posts without manual review',async()=>{
  const h=await setup([ownTab],{saved:{cfg:{...savedCfg,before:'',exclusions:'https://x.com/alice/status/10001\n99999'}},locks:true,removalMock:()=>({})});
  h.el('filter').value='review';
  h.el('files').files=[
    {name:'account.js',text:async()=>JSON.stringify([{account:{username:'alice'}}])},
    {name:'tweets.js',text:async()=>'window.YTD.tweets.part0 = '+JSON.stringify([
      {tweet:{id_str:'10001'}},{tweet:{id_str:'10002',in_reply_to_status_id_str:'10001'}},
      {tweet:{id_str:'10003'}},{tweet:{id_str:'10004',in_reply_to_status_id_str:'88888'}}
    ])}
  ];
  await h.el('import').onclick();
  assert.match(h.el('counts').textContent,/2 ready to delete · 0 needs review · 2 protected/);
  assert.match(h.el('counts').textContent,/missing from inventory: 1 of 2/);
  assert.equal(h.el('filter').value,'eligible');
  assert.equal(h.el('rows').children.length,2);
  assert.match(h.el('batchSummary').textContent,/All 2 ready posts included/);
});

test('a stored HTTP hold reports its age before any X request and can be acknowledged',async()=>{
  const at=Date.now()-3*86400000;
  const saved={cfg:savedCfg,rows:[readyPost(1)],hold:{at,reason:'X returned HTTP 429. Check your account before continuing.'}};
  const h=await setup([ownTab],{saved,locks:true,confirmations:[true],removalMock:()=>({})});
  await h.el('run').onclick();
  assert.equal(h.calls.length,0);
  assert.equal(saved.log,undefined);
  assert.match(h.el('liveLog').textContent,/Saved hold .*No X request sent.*Acknowledge hold/);
  assert.ok(h.el('liveLog').textContent.includes(new Date(at).toISOString()));
  assert.equal(h.el('ack').hidden,false);
  await h.el('ack').onclick();
  assert.equal(saved.hold,undefined);
  assert.equal(h.calls.length,0);
});

test('only removal requests persist 429 holds, including DOM actions, without recording URLs',async()=>{
  let completed;
  const state={activePrune:{tabId:10,verifyTabId:11,started:Date.now()}};
  const browser={action:{onClicked:{addListener(){}}},webRequest:{onCompleted:{addListener(fn){completed=fn;}}},
    storage:{local:{get:async()=>state,set:async patch=>Object.assign(state,patch)}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../preview/background.js'),'utf8'),{browser,URL});
  const send=(operation,tabId=10,method='POST',statusCode=429)=>completed({tabId,method,statusCode,url:'https://x.com/i/api/graphql/q/'+operation+'?private=12345'});
  await send('HomeTimeline',10,'GET');
  await send('TweetDetail',11,'GET');
  await send('DeleteTweet',12);
  await send('DeleteTweet',10,'GET');
  assert.equal(state.hold,undefined);
  for(const op of ['DeleteTweet','DeleteRetweet']){
    await send(op);
    assert.ok(state.hold.reason.includes(op));
    assert.match(state.hold.reason,/429/);
    assert.doesNotMatch(JSON.stringify(state.hold),/private|https:/);
  }
  await send('TweetDetail',11,'GET',403);
  assert.match(state.hold.reason,/403/);
});

test('unclear reads reserve one target slot, fresh posts go first and retry requires positive recheck',async()=>{
  const saved={cfg:savedCfg,rows:[1,2,3].map(i=>readyPost(i))};
  const sent=[];let reads=0;
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd,item,nonce})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')return {nonce:item.id};
    if(cmd==='commit'){
      sent.push(nonce);
      return sent.length===1?{clickSent:true,closed:true,needsVerification:true}:{clickSent:true,closed:true,verified:true};
    }
    if(cmd==='verifyRemoval')return ++reads<=2?{}:{present:true};
  }});
  h.el('target').value='2';
  await h.el('run').onclick();
  assert.deepEqual(sent,['10001','10002','10001']);
  assert.equal(reads,4);
  assert.equal(h.el('runState').textContent,'Completed');
  assert.match(h.el('runDetail').textContent,/2 of 2 done/);
  assert.equal(h.el('retryCount').textContent,'0');
});

test('scheduler crosses batches and rolling limits without exceeding target',async()=>{
  const saved={cfg:savedCfg,rows:[1,2,3,4].map(i=>readyPost(i)),pacing:{interval:10,daily:2,batch:1}};
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd,item})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')return {nonce:item.id};
    if(cmd==='commit')return {clickSent:true,closed:true,verified:true};
  }});
  h.el('target').value='3';h.el('batchPause').value='90';
  await h.el('run').onclick();
  assert.equal(saved.log.length,3);
  assert.ok(saved.log[1].at-saved.log[0].at>=90000);
  assert.ok(saved.log[2].at-saved.log[0].at>=86400000);
  assert.match(h.el('runDetail').textContent,/3 of 3 done/);
});

test('restored retry queue respects filters and never resubmits a gone post',async()=>{
  const saved={cfg:{...savedCfg,exclusions:'10002'},rows:[1,2,3].map(i=>readyPost(i)),
    log:[attempt('10001','uncertain'),attempt('10002','still-present')]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:({cmd})=>{
    assert.equal(cmd,'verifyRemoval');
    return {verified:true,unavailable:true};
  }});
  assert.equal(h.el('retryCount').textContent,'1');
  await h.el('retryOnly').onclick();
  assert.equal(saved.log.length,2);
  assert.equal(saved.log[0].state,'unavailable-after-attempt');
  assert.equal(saved.log[1].state,'still-present');
  assert.equal(h.el('retryCount').textContent,'0');
  assert.equal(h.el('runState').textContent,'Completed');
  assert.equal(h.calls.filter(c=>c[2]==='commit').length,0);
});

test('stopping during the daily wait never opens a tab or sends an attempt',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)],pacing:{batch:1,interval:30,daily:1},log:[attempt('10002','confirmed')]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:()=>({})});
  h.el('target').value='1';
  let state;
  h.context.setTimeout=fn=>{state=h.el('runState').textContent;h.el('stop2').onclick();fn();};
  await h.el('run').onclick();
  assert.equal(state,'Waiting');
  assert.equal(h.el('stickyState').textContent,'Stopped');
  assert.equal(saved.log.length,1);
  assert.equal(h.calls.length,0);
});

test('GraphQL gives fresh work priority over saved uncertainty and keeps inconclusive reads queued',async()=>{
  const saved={cfg:savedCfg,pacing:graphPace,rows:[readyPost(1),readyPost(2)],log:[attempt('10001','uncertain')]};
  const sent=[];
  const h=await setup([ownTab],{saved,locks:true,removalMock:({cmd,item})=>{
    if(cmd==='graphSetup')return {urls:[mainJS]};
    if(cmd==='graphRemove'){sent.push(item.id);return {submitted:true,needsVerification:true};}
    if(cmd==='verifyRemoval')return item.id==='10002'?{verified:true}:{inconclusive:true};
  }});
  h.context.fetch=async()=>({ok:true,text:async()=>`"${client}";{queryId:"abcdefghijklmnop",operationName:"DeleteTweet"}`});
  await h.el('run').onclick();
  assert.deepEqual(sent,['10002']);
  assert.equal(h.el('runState').textContent,'Retries pending');
  assert.equal(h.el('retryCount').textContent,'1');
  assert.equal(saved.log[0].state,'uncertain');
});

test('overlapping multipart imports append once, preserve exclusions, selection and attempts',async()=>{
  const saved={cfg:{...savedCfg,before:'',exclusions:'99999'},rows:[1,2,3,4].map(i=>readyPost(i,{archive:true,live:false,wrapper:String(10000+i),parent:i===4?'99999':null})),
    log:[attempt('10001','confirmed'),attempt('10002','uncertain')]};
  const history=JSON.stringify(saved.log);
  const h=await setup([ownTab],{saved,locks:true,removalMock:()=>({})});
  h.el('batchScope').value='selected';
  vm.runInContext("selected.add('p:10003')",h.context);
  const part=(name,ids)=>({name,text:async()=>JSON.stringify(ids.map(id_str=>({tweet:{id_str}})))});
  h.el('files').files=[{name:'account.js',text:async()=>'[{"account":{"username":"alice"}}]'},
    part('tweets.js',['10001','10002','10003','10004','1234567890123456789']),
    part('tweets-part1.js',['1234567890123456789','1234567890123456790'])];
  for(const added of [2,0]){
    await h.el('import').onclick();
    assert.deepEqual(Array.from(saved.rows,r=>r.id),['10001','10002','10003','10004','1234567890123456789','1234567890123456790']);
    assert.equal(JSON.stringify(saved.log),history);
    assert.match(h.el('counts').textContent,/3 ready to delete · 0 needs review · 1 protected/);
    assert.match(h.el('batchSummary').textContent,/1 of 3/);
    assert.equal(h.el('retryCount').textContent,'1');
    assert.match(h.el('status').textContent,new RegExp(added+' new'));
  }
});

test('failed multipart import does not commit any partial changes',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)],log:[attempt('10001','confirmed')]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:()=>({})});
  const original=JSON.stringify(saved);
  h.el('files').files=[{name:'account.js',text:async()=>'[{"account":{"username":"alice"}}]'},
    {name:'tweets.js',text:async()=>'[{"tweet":{"id_str":"10002"}}]'},
    {name:'tweets-part1.js',text:async()=>'['}];
  await h.el('import').onclick();
  assert.equal(JSON.stringify(saved),original);
  assert.match(h.el('status').textContent,/Stopped/);
});

test('inconclusive verification moves to retry queue and next fresh removal runs',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)],pacing:{batch:2,daily:30,interval:60}};
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd,item,nonce})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')return {nonce:item.id};
    if(cmd==='commit')return nonce==='10001'?{clickSent:true,closed:true,needsVerification:true}:{clickSent:true,closed:true,verified:true};
    if(cmd==='verifyRemoval')return {inconclusive:true};
  }});
  await h.el('run').onclick();
  assert.deepEqual(Array.from(saved.log,e=>e.state),['uncertain','confirmed']);
  assert.equal(h.el('retryCount').textContent,'1');
  assert.equal(h.el('runState').textContent,'Retries pending');
  assert.equal(saved.hold,undefined);
});

function graphFixture(h){
  h.context.fetch=async()=>({ok:true,text:async()=>`"${client}";{queryId:"abcdefghijklmnop",operationName:"DeleteTweet"}`});
}
test('closed source during pacing reconnects to a matching profile and refreshes the client',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)],pacing:graphPace};
  const h=await setup([ownTab,{id:4,url:'https://x.com/bob',windowId:1},{...ownTab,id:5}],{saved,locks:true,removalMock:({cmd,item})=>{
    if(cmd==='graphSetup')return {urls:[mainJS]};
    if(cmd==='graphRemove')return {submitted:true,needsVerification:true};
    if(cmd==='verifyRemoval'){
      if(item.id==='10001')h.tabs.splice(h.tabs.findIndex(t=>t.id===3),1);
      return {verified:true};
    }
  }});
  graphFixture(h);
  await h.el('run').onclick();
  assert.deepEqual(h.calls.filter(c=>c[2]==='graphRemove').map(c=>c[1]),[3,5]);
  assert.equal(h.el('runState').textContent,'Completed');
});
test('lost GraphQL delivery checks the post separately and continues without resending',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)],pacing:graphPace};
  const sent=[];
  const h=await setup([ownTab],{saved,locks:true,removalMock:({cmd,item})=>{
    if(cmd==='graphSetup')return {urls:[mainJS]};
    if(cmd==='graphRemove'){
      sent.push(item.id);
      if(item.id==='10001')throw Error('Could not establish connection. Receiving end does not exist.');
      return {submitted:true,needsVerification:true};
    }
    if(cmd==='verifyRemoval')return {verified:true,unavailable:true};
  }});
  graphFixture(h);
  await h.el('run').onclick();
  assert.deepEqual(sent,['10001','10002']);
  assert.equal(saved.log[0].state,'unavailable-after-attempt');
  assert.match(h.el('liveLog').textContent,/Checking existing profile tab/);
});
test('disconnected prepare starts over on a new profile and confirms only the new nonce',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)]};
  let prepares=0;
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd,nonce})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare'){
      if(!prepares++)throw Error('Tab disconnected');
      return {nonce:'new'};
    }
    if(cmd==='commit'){assert.equal(nonce,'new');return {clickSent:true,closed:true,verified:true};}
  }});
  await h.el('run').onclick();
  assert.equal(prepares,2);
  assert.equal(saved.log.length,1);
  assert.equal(saved.log[0].state,'confirmed');
});

test('lost DOM commit replies use a separate read and never repeat a possibly sent click',async()=>{
  for(const missing of [true,false]){
    const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)]};
    const commits=[];
    const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd,item,nonce})=>{
      if(cmd==='check')return {};
      if(cmd==='prepare')return {nonce:item.id};
      if(cmd==='commit'){
        commits.push(nonce);
        if(nonce==='10002')return {clickSent:true,closed:true,verified:true};
        if(missing)return undefined;
        throw Error('page closed message channel');
      }
      if(cmd==='verifyRemoval')return {present:true};
    }});
    await h.el('run').onclick();
    assert.deepEqual(commits,['10001','10002']);
    assert.deepEqual(Array.from(saved.log,e=>e.state),['still-present','confirmed']);
    assert.equal(h.el('retryCount').textContent,'1');
    assert.equal(h.calls.filter(c=>c[0]==='update'&&c[1]===3&&c[2].url).length,0);
  }
});
test('reconnection refuses mismatched identity and never touches a repurposed tab',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)]};
  let checks=0;
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd,item})=>{
    if(cmd==='check')return ++checks===1?{}:{error:'Signed-in account does not match configuration.'};
    if(cmd==='prepare')return {nonce:item.id};
    if(cmd==='commit'){
      h.tabs[0].url='https://example.org';
      return {clickSent:true,closed:true,verified:true};
    }
  }});
  await h.el('run').onclick();
  assert.equal(h.tabs[0].url,'https://example.org');
  assert.equal(saved.log.length,1);
  assert.match(saved.hold.reason,/does not match/);
  assert.equal(h.el('runState').textContent,'Stopped');
});
test('GraphQL reload reattaches the content script before recording a second submission',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)],pacing:graphPace};
  let attached=true,injected=0;
  const h=await setup([ownTab],{saved,locks:true,removalMock:({cmd})=>{
    if(!attached)throw Error('Could not establish connection. Receiving end does not exist.');
    if(cmd==='graphSetup')return {urls:[mainJS]};
    if(cmd==='graphRemove')return {submitted:true,needsVerification:true};
    if(cmd==='verifyRemoval'){attached=false;return {verified:true};}
  }});
  graphFixture(h);
  h.context.browser.scripting={executeScript:async()=>{injected++;attached=true;return [{}];}};
  await h.el('run').onclick();
  assert.equal(injected,1);
  assert.equal(h.calls.filter(c=>c[2]==='graphRemove').length,2);
  assert.equal(h.el('runState').textContent,'Completed');
});

test('Stop during reconnect prevents new tabs and submissions',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)]};
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')throw Error('Receiving end does not exist.');
  }});
  const delay=h.context.setTimeout;
  h.context.setTimeout=(fn,ms)=>{
    if(h.el('runState').textContent==='Reconnecting')h.el('stop2').onclick();
    return delay(fn,ms);
  };
  await h.el('run').onclick();
  assert.equal(h.calls.filter(c=>c[0]==='create').length,1);
  assert.equal(saved.log,undefined);
  assert.equal(h.el('runState').textContent,'Stopped');
});
test('login redirects stop instead of reconnecting around a challenge',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)]};
  const h=await setupDOM([ownTab],{saved,locks:true,removalMock:({cmd})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')return {nonce:'one'};
    if(cmd==='commit'){h.tabs[0].url='https://x.com/i/flow/login';return {clickSent:true,closed:true,verified:true};}
  }});
  await h.el('run').onclick();
  assert.equal(saved.log.length,1);
  assert.equal(h.calls.filter(c=>c[0]==='create').length,1);
  assert.match(saved.hold.reason,/challenge/);
});

function enforceContainerPermission(h){
  const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../preview/manifest.json'),'utf8'));
  const tabs=h.context.browser.tabs,create=tabs.create;
  tabs.create=async options=>{
    if(options.cookieStoreId&&!manifest.permissions.includes('cookies'))
      throw Error('No permission for cookieStoreId: '+options.cookieStoreId);
    return create(options);
  };
}
test('GraphQL timeout keeps a healthy container profile and verifies once without replay',async()=>{
  const saved={cfg:savedCfg,pacing:graphPace,rows:[readyPost(1),readyPost(2)]};
  const profile={...ownTab,cookieStoreId:'firefox-container-42'};
  const h=await setup([profile],{saved,locks:true,removalMock:({cmd,item})=>{
    if(cmd==='graphSetup')return {urls:[mainJS]};
    if(cmd==='graphRemove')return item.id==='10001'?{disconnected:true,error:'GraphQL response lost.'}:{submitted:true,needsVerification:true};
    if(cmd==='verifyRemoval')return {verified:true,unavailable:true};
  }});
  graphFixture(h);simulateProfileCopy(h);enforceContainerPermission(h);
  await h.el('run').onclick();
  assert.equal(h.el('runState').textContent,'Completed',h.el('status').textContent);
  assert.deepEqual(h.calls.filter(c=>c[2]==='graphRemove').map(c=>c[1]),[3,3]);
  assert.equal(h.calls.filter(c=>c[0]==='create').length,0);
  assert.equal(h.calls.filter(c=>c[2]==='verifyRemoval').length,2);
  assert.equal(saved.log[0].state,'unavailable-after-attempt');
});
test('a closed container profile and direct verification both create tabs in the original store',async()=>{
  const saved={cfg:savedCfg,pacing:graphPace,rows:[readyPost(1)]};
  const profile={...ownTab,cookieStoreId:'firefox-container-8'};
  const h=await setup([profile,{...ownTab,id:4,cookieStoreId:'firefox-container-5'}],{saved,locks:true,removalMock:({cmd})=>{
    if(cmd==='graphSetup')return {urls:[mainJS]};
    if(cmd==='graphRemove'){h.tabs.shift();throw Error('Tab closed');}
    if(cmd==='verifyRemoval')return {verified:true};
  }});
  graphFixture(h);enforceContainerPermission(h);
  await h.el('run').onclick();
  assert.equal(h.el('runState').textContent,'Completed',h.el('status').textContent);
  assert.deepEqual(h.calls.filter(c=>c[0]==='create').map(c=>c[1].cookieStoreId),[profile.cookieStoreId,profile.cookieStoreId]);
  assert.equal(h.calls.filter(c=>c[2]==='graphRemove').length,1);
});
test('verification keeps the run container if the source closes after successful submission',async()=>{
  const profile={...ownTab,cookieStoreId:'firefox-container-26'};
  const saved={cfg:savedCfg,pacing:graphPace,rows:[readyPost(1)]};
  const h=await setup([profile],{saved,locks:true,removalMock:({cmd})=>{
    if(cmd==='graphSetup')return {urls:[mainJS]};
    if(cmd==='graphRemove'){h.tabs.shift();return {submitted:true,needsVerification:true};}
    if(cmd==='verifyRemoval')return {verified:true};
  }});
  graphFixture(h);enforceContainerPermission(h);
  await h.el('run').onclick();
  assert.equal(h.el('runState').textContent,'Completed',h.el('status').textContent);
  assert.deepEqual(h.calls.filter(c=>c[0]==='create').map(c=>c[1].cookieStoreId),[profile.cookieStoreId]);
});
test('switching away after navigation never pulls the active window back before menu preparation',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)]};
  const h=await setupDOM([{...ownTab,active:true},{id:7,windowId:2,url:'https://example.org',active:true}],{saved,locks:true,removalMock:({cmd,item})=>{
    if(cmd==='check'){h.tabs[0].active=false;return {};}
    if(cmd==='prepare')return {nonce:item.id};
    if(cmd==='commit')return {clickSent:true,closed:true,verified:true};
  }});
  await h.el('run').onclick();
  assert.equal(h.el('runState').textContent,'Completed');
  assert.equal(h.calls.filter(c=>c[2]==='commit').length,2);
  assert.ok(!h.calls.some(c=>c[0]==='focus'||(c[0]==='update'&&('active' in c[2]||c[1]===3))));
  assert.equal(h.tabs[0].active,false);
});

test('GraphQL is the default on new installs and upgrades with legacy DOM pacing',async()=>{
  for(const pacing of [undefined,{method:'dom',batch:3,daily:40,interval:42}]){
    const saved={cfg:savedCfg,rows:[readyPost(1)],pacing};
    const h=await setup([ownTab],{saved,locks:true,removalMock:({cmd})=>{
      if(cmd==='graphSetup')return {urls:[mainJS]};
      if(cmd==='graphRemove')return {submitted:true,needsVerification:true};
      if(cmd==='verifyRemoval')return {verified:true};
      throw Error(cmd);
    }});
    graphFixture(h);
    assert.equal(h.el('method').value,'graphql');
    assert.match(h.el('run').textContent,/GraphQL/);
    if(pacing)assert.equal(h.el('interval').value,'42');
    await h.el('run').onclick();
    assert.deepEqual(h.calls.filter(c=>c[0]==='message').map(c=>c[2]),['graphSetup','graphRemove','verifyRemoval']);
    assert.equal(h.tabs[0].url,ownTab.url);
    assert.equal(h.el('runState').textContent,'Completed');
  }
});
test('explicit method survives reload independently of invalid input and presets',async()=>{
  const saved={cfg:savedCfg};
  const h=await setup([ownTab],{saved,removalMock:()=>({})});
  h.el('interval').value='0';
  h.el('method').value='dom';
  await h.el('method').onchange();
  assert.equal(saved.deletionMethod,'dom');
  const again=await setup([ownTab],{saved,removalMock:()=>({})});
  assert.equal(again.el('method').value,'dom');
  again.el('preset').value='slow';
  again.el('preset').onchange();
  assert.equal(again.el('method').value,'dom');
  assert.ok(!('method' in saved.pacing));
});
test('DOM keeps the profile and queues an unavailable menu without consuming a deletion attempt',async()=>{
  const saved={cfg:savedCfg,deletionMethod:'dom',rows:[readyPost(1),readyPost(2)]};
  const h=await setup([ownTab],{saved,locks:true,removalMock:({cmd,item})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare')return item.id==='10001'?{menuUnavailable:true,blocked:'No Delete action',diagnostics:{items:0}}:{nonce:item.id};
    if(cmd==='commit')return {clickSent:true,closed:true,verified:true};
  }});
  await h.el('run').onclick();
  assert.equal(h.tabs[0].url,ownTab.url);
  assert.equal(h.calls.filter(c=>c[2]==='commit').length,1);
  assert.equal(h.el('retryCount').textContent,'1');
  assert.equal(h.el('runState').textContent,'Retries pending');
  assert.equal(P.budget(saved.log,Date.now()+300000).remaining,29);
  const next=await setup([ownTab],{saved,locks:true,removalMock:()=>({})});
  assert.equal(next.el('retryCount').textContent,'1');
  assert.match(next.el('retryList').textContent,/no deletion sent/i);
});
