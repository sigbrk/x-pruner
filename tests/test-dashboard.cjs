const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const P=require('../preview/core.js');
const script=fs.readFileSync(path.join(__dirname,'../preview/dashboard.js'),'utf8');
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
  const tabs=initialTabs.map(x=>({...x}));
  const B={
    storage:{local:{get:async()=>saved,set:async(data)=>{if(!removalMock)throw Error('Navigation must not save deletion configuration');Object.assign(saved,data);},remove:async(key)=>{delete saved[key];}},onChanged:{addListener(){}}},
    tabs:{
      get:async id=>({...tabs.find(t=>t.id===id),status:'complete'}),reload:async(id,options)=>{calls.push(['reload',id,options]);},sendMessage:async(id,data)=>{calls.push(['message',id,data.cmd]);return removalMock?.(data);},query:async()=>tabs, // Deliberately return every tab to exercise exact URL filtering.
      update:async(id,changes)=>{calls.push(['update',id,changes]);const t=tabs.find(t=>t.id===id);Object.assign(t,changes);return t;},
      create:async(options)=>{calls.push(['create',options]);const t={...options,id:9999,windowId:1};tabs.push(t);return t;}
    },
    windows:{update:async(id,changes)=>calls.push(['focus',id,changes])}
  };
  const prompts=[];
  const context=vm.createContext({browser:B,Pruner:P,confirm:message=>{prompts.push(message);return confirmations.shift()??false;},document:{getElementById:el,querySelectorAll:()=>[],createElement:makeElement},navigator:locks?{locks:{request:async(name,options,cb)=>cb({})}}:{},setTimeout:removalMock?(fn)=>{fn();return 1;}:setTimeout,clearTimeout,console});
  vm.runInContext(script,context);
  await new Promise(resolve=>setImmediate(resolve));
  return {el,calls,tabs,context,prompts};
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
test('Search requires date but not saved config, and remains preferred for discovery',async()=>{
  const h=await setup([{id:3,url:'https://x.com/alice',windowId:1}],{saved:{cfg:{username:'alice',before:'2022-01-01'}}});
  h.el('username').value='alice';h.el('before').value='';await h.el('openSearch').onclick();
  assert.equal(h.calls.length,0);assert.match(h.el('status').textContent,/cutoff/);
  h.el('before').value='2022-01-01';await h.el('openSearch').onclick();
  assert.equal(h.calls[0][0],'create');assert.match(h.calls[0][1].url,/from%3Aalice/);
  await h.el('refresh').onclick();assert.match(h.el('tabMatch').textContent,/Matched @alice · search/);
  assert.equal(await vm.runInContext('chosen()',h.context),9999);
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
  await h.el('run').onclick();
  assert.match(h.prompts[0],/up to 5 of 13 ready items/);
  assert.match(h.el('status').textContent,/Batch cancelled/);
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
  await h.el('run').onclick();
  assert.match(h.prompts[0],/up to 1 of 1 ready items/);
});
test('delete-all mode ignores dates and thread exclusions, displays its scope and searches without a cutoff',async()=>{
  const h=await setup([ownTab],{saved:{cfg:{...savedCfg,allPosts:true,before:'',exclusions:'10001'},rows:[readyPost(1),readyPost(2,{date:Date.now()}),readyPost(3,{date:null})]},locks:true});
  assert.equal(h.el('allPosts').checked,true);
  assert.match(h.el('counts').textContent,/3 ready to delete/);
  assert.match(h.el('batchMode').textContent,/cutoff and thread exclusions ignored/);
  await h.el('run').onclick();assert.match(h.prompts[0],/All dates and threads/);
  await h.el('openSearch').onclick();assert.equal(new URL(h.calls[0][1].url).searchParams.get('q'),'from:alice');
});
test('explicit manual selection remains respected',async()=>{
  const h=await setup([ownTab],{saved:{cfg:savedCfg,rows:[readyPost(1),readyPost(2)]},locks:true});
  h.el('none').onclick();
  await h.el('run').onclick();assert.match(h.el('status').textContent,/2 posts are ready/);assert.equal(h.prompts.length,0);
  const check=h.el('rows').children[0].children[0].children[0];check.checked=true;check.handlers.change();
  await h.el('run').onclick();assert.match(h.prompts[0],/up to 1 of 1 selected items/);
});

test('reposts require no extra approval checkbox; date exception is in the single confirmation',async()=>{
  const h=await setup([ownTab],{saved:{cfg:{...savedCfg,reposts:'all'},rows:[{id:'12345',key:'r:12345',kind:'repost',date:null,owner:'alice',author:'bob',live:true}]},locks:true});
  await h.el('run').onclick();
  assert.equal(h.prompts.length,1);assert.match(h.prompts[0],/Reposts included regardless of date/);
  assert.match(h.el('status').textContent,/Batch cancelled/);assert.equal(h.calls.length,0);
});

test('after a missing success toast the dashboard checks the exact URL without another delete',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)]};
  const h=await setup([ownTab],{saved,locks:true,confirmations:[true],removalMock:({cmd})=>{
    switch(cmd){case 'check':return {};case 'prepare':return {nonce:'n'};case 'commit':return {needsVerification:true};case 'verifyRemoval':return {verified:true,unavailable:true,evidence:'Exact post URL reports unavailable after the deletion attempt'};default:throw Error('Unexpected '+cmd);}
  }});
  await h.el('run').onclick();
  assert.equal(saved.log[0].state,'unavailable-after-attempt');
  assert.equal(h.calls.filter(c=>c[0]==='reload').length,1);
  assert.deepEqual(h.calls.filter(c=>c[0]==='message').map(c=>c[2]),['check','prepare','commit','verifyRemoval']);
  assert.equal(saved.hold,undefined);
});

test('menu selector failure stops with diagnostics without a hold or skipping the post',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1),readyPost(2)],hold:{at:Date.now(),reason:'Expected exactly one post action menu; found 0.'}};
  const h=await setup([{...ownTab,active:true}],{saved,locks:true,confirmations:[true],removalMock:({cmd})=>{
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

test('inactive X tab gets one foreground selector retry without skipping or repeating deletion',async()=>{
  const saved={cfg:savedCfg,rows:[readyPost(1)]};let prepared=0;
  const h=await setup([{...ownTab,active:false}],{saved,locks:true,confirmations:[true],removalMock:({cmd})=>{
    if(cmd==='check')return {};
    if(cmd==='prepare'){prepared++;return prepared===1?{blocked:'menu missing',diagnostics:[]}:{nonce:'n'};}
    if(cmd==='commit')return {verified:true};
    throw Error('Unexpected '+cmd);
  }});
  await h.el('run').onclick();
  assert.equal(saved.log.length,1);assert.equal(saved.log[0].state,'confirmed');
  assert.deepEqual(h.calls.filter(c=>c[0]==='message').map(c=>c[2]),['check','prepare','prepare','commit']);
});
