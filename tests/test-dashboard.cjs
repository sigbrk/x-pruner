const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const P=require('../preview/core.js');
const script=fs.readFileSync(path.join(__dirname,'../preview/dashboard.js'),'utf8');
async function setup(initialTabs,{saved={},locks=false}={}){
  const elements=new Map();
  const el=id=>{
    if(!elements.has(id))elements.set(id,{value:'',checked:false,textContent:'',disabled:false,replaceChildren(){},append(){},addEventListener(){}});
    return elements.get(id);
  };
  el('filter').value='eligible';
  const calls=[];
  const tabs=initialTabs.map(x=>({...x}));
  const B={
    storage:{local:{get:async()=>saved,set:async()=>{throw Error('Navigation must not save deletion configuration');}},onChanged:{addListener(){}}},
    tabs:{
      query:async()=>tabs, // Deliberately return every tab to exercise exact URL filtering.
      update:async(id,changes)=>{calls.push(['update',id,changes]);const t=tabs.find(t=>t.id===id);Object.assign(t,changes);return t;},
      create:async(options)=>{calls.push(['create',options]);const t={...options,id:9999,windowId:1};tabs.push(t);return t;}
    },
    windows:{update:async(id,changes)=>calls.push(['focus',id,changes])}
  };
  const context=vm.createContext({browser:B,Pruner:P,document:{getElementById:el,querySelectorAll:()=>[],createElement:()=>({})},navigator:locks?{locks:{request:async(name,options,cb)=>cb({})}}:{},setTimeout,clearTimeout,console});
  vm.runInContext(script,context);
  await new Promise(resolve=>setImmediate(resolve));
  return {el,calls,tabs,context};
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
