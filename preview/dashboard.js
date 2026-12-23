'use strict';
const B=globalThis.browser||globalThis.chrome,P=Pruner,$=x=>document.getElementById(x),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const defaults={username:'',before:'',reposts:'skip',exclusions:'',allPosts:false};const missingKeys=new Map();let cfg={...defaults},rows=[],reviewed=[],selected=new Set(),log=[],hold=null,working=false,stopped=false,page=0,view=[],tabId=null,lastTarget=null,tabOwner=null;
const status=s=>$('status').textContent=s;const err=e=>status('Stopped: '+(e.message||e));
const configs=['username','before','reposts','exclusions'];
function readCfg(){return {username:P.handle($('username').value.trim()),before:$('before').value,reposts:$('reposts').value,exclusions:$('exclusions').value,allPosts:$('allPosts').checked};}
function readyRows(){return view.filter(r=>r.status==='eligible');}
function allBatch(){return $('batchScope').value!=='selected';}
function syncScopeControls(){
  $('before').disabled=working||$('allPosts').checked;
  $('exclusions').disabled=working||$('allPosts').checked;
}
function render(){
  try{
    const attempted=new Set(log.map(l=>l.key));
    view=P.classify(rows,cfg,reviewed).map(r=>attempted.has(r.key)?{...r,status:'attempted',reason:'Previously attempted; not retried automatically'}:missingKeys.has(r.key)&&r.status==='eligible'?{...r,status:'unavailable',reason:missingKeys.get(r.key)+' Scan again or reload to retry.'}:r);
  }catch{view=[];}
  const ready=readyRows(),allowed=new Set(ready.map(r=>r.key));
  selected=new Set([...selected].filter(k=>allowed.has(k)));
  const included=allBatch()?ready.length:selected.size;
  const counts=[`${ready.length} ready to delete`,`${view.filter(r=>r.status==='review').length} needs review`,`${view.filter(r=>r.status==='keep').length} protected / skipped`,`${view.filter(r=>r.status==='attempted').length} already attempted`,`${view.filter(r=>r.status==='unavailable').length} unavailable`];
  $('counts').textContent=`${rows.length} discovered · ${counts.join(' · ')} · ${included} included in batch queue`;
  $('all').textContent=`Select all (${ready.length})`;
  $('all').disabled=working||!ready.length;
  $('none').disabled=working||!included;
  $('batchSummary').textContent=allBatch()?`All ${ready.length} ready posts included — no selection needed.`:`${selected.size} of ${ready.length} ready posts individually selected.`;
  $('batchMode').textContent=cfg.allPosts?'All discovered posts: cutoff and thread exclusions ignored.':'Only posts matching the saved cutoff and thread exclusions.';
  $('run').textContent=`Start batch (up to ${Math.min(5,included,P.budget(log).remaining)})`;
  syncScopeControls();
  const type=$('filter').value;
  const list=view.filter(r=>type==='all'||r.status===type).sort((a,b)=>(a.date??0)-(b.date??0));
  const max=Math.max(0,Math.ceil(list.length/40)-1);page=Math.min(max,Math.max(0,page));$('page').textContent=`Page ${page+1} / ${max+1}`;$('prev').disabled=working||page===0;$('next').disabled=working||page>=max;
  const box=$('rows');box.replaceChildren();
  for(const r of list.slice(page*40,page*40+40)){
    const entry=document.createElement('div');entry.className='entry';
    const check=document.createElement('input');check.type='checkbox';check.disabled=working||!allowed.has(r.key);check.checked=allowed.has(r.key)&&(allBatch()||selected.has(r.key));
    check.setAttribute('aria-label',`Include ${r.kind} ${r.id||r.key}`);
    check.addEventListener('change',()=>{
      if(allBatch()){selected=new Set(ready.map(p=>p.key));$('batchScope').value='selected';}
      if(check.checked)selected.add(r.key);else selected.delete(r.key);
      render();
    });
    const toggle=document.createElement('label');toggle.className='entry-toggle';toggle.append(check);entry.append(toggle);
    const body=document.createElement('div');const title=document.createElement('p');const labels={eligible:'Ready to delete',review:'Needs review',keep:'Protected / skipped',attempted:'Already attempted',unavailable:'Unavailable'};
    title.textContent=`${r.kind==='repost'?'Repost':'Post/reply'} · ${r.date==null?'Date unknown':new Date(r.date).toISOString().slice(0,10)} · ${labels[r.status]}`;body.append(title);
    const t=document.createElement('p');t.textContent=r.text||'(No text captured)';body.append(t);
    if(r.id){const a=document.createElement('a');a.href=`https://x.com/i/web/status/${r.id}`;a.target='_blank';a.rel='noreferrer';a.textContent=r.id;body.append(a);}
    if(r.reason){const p=document.createElement('p');p.textContent=r.reason;body.append(p);}
    if(r.status==='review'&&r.id&&r.reason.startsWith('Verify')){const button=document.createElement('button');button.disabled=working;button.textContent='Verified outside excluded threads';button.onclick=()=>task(async()=>{if(!confirm('Have you inspected this post and verified that it belongs to none of your excluded threads?'))return;reviewed=[...new Set([...reviewed,r.key])];await persist();render();});body.append(button);}
    entry.append(body);box.append(entry);
  }
  const b=P.budget(log);$('budget').textContent=`${b.remaining} attempts remaining in rolling 24h. ${b.wait?Math.ceil(b.wait/1000)+'s until next attempt.':''}`;$('hold').textContent=hold?`Safety hold: ${hold.reason}`:b.pending?'Uncertain attempt requires manual review.':'';$('log').textContent=log.slice(-100).reverse().map(l=>`${new Date(l.at).toISOString()} ${l.key} ${l.state} ${l.note||''}`).join('\n');
}
async function persist(){await B.storage.local.set({cfg,rows,reviewed});}
async function reload(){const data=await B.storage.local.get(['cfg','rows','reviewed','log','hold']);cfg={...defaults,...data.cfg};rows=data.rows||[];reviewed=data.reviewed||[];log=data.log||[];hold=data.hold||null;}
async function save(){const next=readCfg();P.classify(rows,next,reviewed);if(rows.length&&next.username!==cfg.username)throw Error('Clear inventory before switching account.');if(JSON.stringify(next)!==JSON.stringify(cfg)){selected.clear();reviewed=[];}cfg=next;await persist();render();status('Configuration saved.');}
async function xTabs(){return B.tabs.query({url:['https://x.com/*','https://twitter.com/*']});}
function inputOwner(){const owner=P.handle($('username').value.trim());if(!/^[a-z0-9_]{1,15}$/.test(owner))throw Error('Enter your X handle first.');return owner;}
function reportTab(tab,owner){const kind=tab&&P.discoveryKind(tab.url,owner);$('tabMatch').textContent=tab?`Matched @${owner} · ${kind||'previous cleanup tab'}`:`No matching tab for @${owner}. Click Open own profile.`;}
async function refresh(){
  const owner=P.handle($('username').value.trim());
  if(!/^[a-z0-9_]{1,15}$/.test(owner)){$('tabMatch').textContent='Enter your handle to detect your profile.';return;}
  const tabs=await xTabs();
  if(P.handle($('username').value.trim())!==owner)return;
  const tab=P.pickDiscoveryTab(tabs,owner,tabOwner===owner?tabId:null);
  if(tab){tabId=tab.id;tabOwner=owner;}
  reportTab(tab,owner);
}
async function chosen(allowPrevious=false){
  const owner=cfg.username,tabs=await xTabs();
  let tab=P.pickDiscoveryTab(tabs,owner,tabOwner===owner?tabId:null);
  // Only reuse a non-discovery page if this dashboard opened that exact post
  // during a previous batch. Never choose an arbitrary timeline or other account.
  if(!tab&&allowPrevious&&lastTarget?.owner===owner){
    tab=tabs.find(t=>t.id===lastTarget.tabId&&P.sameStatusPage(t.url,lastTarget.id))||null;
  }
  if(!tab){reportTab(null,owner);throw Error('No matching X profile or search tab. Click Open own profile first.');}
  tabId=tab.id;tabOwner=owner;reportTab(tab,owner);return tab.id;
}
async function checkHold(){const d=await B.storage.local.get('hold');hold=d.hold||null;if(hold)throw Error(hold.reason);}
async function message(tab,cmd,extra={}){await checkHold();let response;try{response=await B.tabs.sendMessage(tab,{pruner:true,cmd,...extra});}catch(e){if(!['scan','check','browseScan','verifyRemoval'].includes(cmd))throw Error('X tab navigated or extension context disconnected.');await B.scripting.executeScript({target:{tabId:tab},files:['page.js']});response=await B.tabs.sendMessage(tab,{pruner:true,cmd,...extra});}if(!response||response.error)throw Error(response?.error||'Missing X tab response.');return response;}
async function nav(tab,url,{fresh=false}={}){lastTarget={owner:cfg.username,tabId:tab,id:P.statusId(url)};const current=fresh?await B.tabs.get(tab):null;if(current&&P.sameStatusPage(current.url,P.statusId(url)))await B.tabs.reload(tab,{bypassCache:true});else await B.tabs.update(tab,{url});const deadline=Date.now()+20000;while(Date.now()<deadline){if(stopped)throw Error('Stopped by user.');await checkHold();const t=await B.tabs.get(tab);if(t.status==='complete'&&P.statusId(t.url)===P.statusId(url)){await sleep(1500);return;}await sleep(300);}throw Error('X page did not load.');}
async function markActive(tab){await B.storage.local.set({activePrune:{tabId:tab,started:Date.now()}});}
async function stopHold(reason){const data=await B.storage.local.get('hold');hold=data.hold||{at:Date.now(),reason};await B.storage.local.set({hold});}
async function task(fn,{stateful=true}={}){
  if(working)return;working=true;stopped=false;
  const controls=[...document.querySelectorAll('input,textarea,select,button')].filter(e=>!['stop','stop2'].includes(e.id));
  controls.forEach(e=>e.disabled=true);
  try{
    const execute=async()=>{
      if(stateful){
        const latest=await B.storage.local.get(['cfg','rows','reviewed','log','hold']);
        if(JSON.stringify({...defaults,...latest.cfg})!==JSON.stringify(cfg)||JSON.stringify(latest.rows||[])!==JSON.stringify(rows)||JSON.stringify(latest.reviewed||[])!==JSON.stringify(reviewed))throw Error('Another dashboard changed the inventory. Reload this dashboard.');
        log=latest.log||[];hold=latest.hold||null;
      }
      await fn();
    };
    if(!stateful)await execute(); // Read-only detection and focus/create navigation never mutate an existing X page.
    else if(navigator.locks)await navigator.locks.request('x-pruner-exclusive',{ifAvailable:true},async lock=>{if(!lock)throw Error('Another extension dashboard is busy.');await execute();});
    else throw Error('Web Locks unavailable; cannot safely coordinate extension windows.');
  }catch(e){err(e);}finally{working=false;controls.forEach(e=>e.disabled=false);render();}
}
async function scan(more){await save();missingKeys.clear();const tab=await chosen();tabId=tab;await markActive(tab);try{for(let i=0;i<(more?10:1)&&!stopped;i++){const result=await message(tab,'scan',{owner:cfg.username,reposts:cfg.reposts});rows=P.mergeRows(rows,result.rows);await persist();status(`Discovered ${rows.length} unique records · screen ${i+1}/${more?10:1}`);if(more&&i<9&&!stopped){await message(tab,'scroll',{owner:cfg.username});await sleep(2000);}}}catch(e){await stopHold(e.message);throw e;}finally{await B.storage.local.remove('activePrune');}render();}
async function browseCollect(){
  await save();missingKeys.clear();const tab=await chosen();tabId=tab;await markActive(tab);
  let reason='10-minute collection limit';
  try{
    const initial=await B.tabs.get(tab);const originalURL=initial.url;
    await B.tabs.update(tab,{active:true});await B.windows.update(initial.windowId,{focused:true});
    const deadline=Date.now()+600000;
    while(Date.now()<deadline&&!stopped){
      await checkHold();const current=await B.tabs.get(tab);
      if(!current.active||current.url!==originalURL){reason='Tab changed or navigated';break;}
      const result=await message(tab,'browseScan',{owner:cfg.username,reposts:cfg.reposts});
      if(result.ended){reason=result.reason;break;}
      const merged=P.mergeRows(rows,result.rows);
      if(JSON.stringify(merged)!==JSON.stringify(rows)){rows=merged;await persist();}
      status(`Collecting as you browse · ${rows.length} unique records · switch back to finish`);
      await sleep(1000);
    }
    status(`Collection ended: ${stopped?'Stop requested':reason}. ${rows.length} unique records.`);
  }catch(e){await stopHold(e.message);throw e;}finally{await B.storage.local.remove('activePrune');}
  render();
}
async function importArchive(){await save();const files=[...$('files').files];const account=files.find(f=>f.name==='account.js');const parts=files.filter(f=>/^tweets(?:-part\d+)?\.js$/i.test(f.name));if(!account||!parts.length)throw Error('Select account.js and all tweets*.js archive parts together.');const entries=P.archiveJSON(await account.text());const name=P.handle(entries[0]?.account?.username||entries[0]?.username);if(name!==cfg.username)throw Error('Archive account does not match configured handle.');let imported=[];for(const f of parts)imported=P.mergeRows(imported,P.archiveRows(P.archiveJSON(await f.text()),name));rows=P.mergeRows(rows,imported);reviewed=[];selected.clear();await persist();render();status(`Imported ${imported.length} unique records; ${rows.length} total.`);}
async function record(l){log.push(l);await B.storage.local.set({log});}
async function run(){
  const desired=readCfg();
  if(JSON.stringify(desired)!==JSON.stringify(cfg))throw Error('Save configuration before starting a batch.');
  const data=await B.storage.local.get(['cfg','rows','reviewed','log','hold']);
  if(JSON.stringify({...defaults,...data.cfg})!==JSON.stringify(cfg)||JSON.stringify(data.rows||[])!==JSON.stringify(rows)||JSON.stringify(data.reviewed||[])!==JSON.stringify(reviewed))throw Error('Inventory changed in another dashboard; reload this page.');
  log=data.log||[];hold=data.hold||null;
  // v1.2.2's zero-menu error happened before any deletion click or attempt log.
  // Retire only that exact stale selector hold, never a restriction or pending attempt.
  if(hold?.reason==='Expected exactly one post action menu; found 0.'&&!P.budget(log).pending){
    const latest=await B.storage.local.get(['hold','activePrune']);
    if(latest.hold?.reason===hold.reason&&!latest.activePrune){await B.storage.local.remove('hold');hold=null;}
  }
  await checkHold();
  if(P.budget(log).pending)throw Error('Resolve uncertain attempts first.');
  const done=new Set(log.map(l=>l.key));
  const available=P.classify(rows,cfg,reviewed).filter(r=>r.status==='eligible'&&!done.has(r.key)&&!missingKeys.has(r.key));
  if(!available.length)throw Error('No remaining posts are ready to delete. Check the protected/review/attempted/unavailable counts or discover more posts.');
  const useAll=allBatch();
  const plan=available.filter(r=>useAll||selected.has(r.key));
  if(!plan.length)throw Error(`${available.length} posts are ready. Click Select all or choose All ready posts as the batch scope.`);
  if(!P.budget(log).remaining)throw Error('Rolling 24-hour attempt limit reached.');
  const tab=await chosen(true),before=cfg.allPosts?null:P.cutoff(cfg.before),each=$('each').checked;tabId=tab;
  const count=Math.min(5,plan.length,P.budget(log).remaining);
  const scope=cfg.allPosts?'All dates and threads (previous exclusions ignored).':'Saved cutoff and thread exclusions apply to authored posts.';
  const repostNote=!cfg.allPosts&&plan.some(r=>r.kind==='repost')?'\nReposts included regardless of date.':'';
  if(!confirm(`Permanently remove up to ${count} of ${plan.length} ${useAll?'ready':'selected'} items from @${cfg.username}?\n${scope}${repostNote}`)){status('Batch cancelled. Nothing deleted.');return;}
const unavailable=[];let attempts=0;$('selectorDetails').textContent='';$('selectorPanel').hidden=true;
await markActive(tab);try{for(const item of plan){if(attempts>=count||unavailable.length>=5)break;if(stopped)break;await checkHold();const b=P.budget(log);if(!b.remaining)break;if(b.pending)throw Error('Unresolved pending attempt.');if(b.wait){status(`Waiting ${Math.ceil(b.wait/1000)} seconds before next action. Stop is available.`);const end=Date.now()+b.wait;while(Date.now()<end&&!stopped){await sleep(Math.min(1000,end-Date.now()));await checkHold();}}if(stopped)break;
status(`Opening ${item.kind} ${item.id}…`);const itemUrl=`https://x.com/${item.kind==='post'?cfg.username:item.author&&/^[a-z0-9_]{1,15}$/i.test(item.author)?item.author:'i/web'}/status/${item.id}`;await nav(tab,itemUrl);await message(tab,'check',{owner:cfg.username});if(each&&!confirm(`Remove ${item.kind} ${item.id}?\n\n${item.text}\n\nCancel stops the batch.`))break;if(stopped)break;await checkHold();let prep=await message(tab,'prepare',{item,owner:cfg.username,before});if(stopped)break;
if(prep.blocked&&item.kind==='post'){
  // Some X layouts don't fully render controls in an inactive browser tab.
  const current=await B.tabs.get(tab);
  if(!current.active){status('Activating the X tab to locate the post menu…');await B.tabs.update(tab,{active:true});await B.windows.update(current.windowId,{focused:true});await sleep(1000);if(stopped)break;prep=await message(tab,'prepare',{item,owner:cfg.username,before});}
}
if(stopped)break;if(prep.blocked){$('selectorDetails').textContent=JSON.stringify(prep.diagnostics||[],null,2);$('selectorPanel').hidden=false;$('selectorPanel').open=true;status('Stopped: '+prep.blocked);return;}if(prep.unavailable){unavailable.push(prep.unavailable);missingKeys.set(item.key,prep.unavailable);status(prep.unavailable);continue;}await checkHold();const entry={key:item.key,id:item.id,kind:item.kind,at:Date.now(),state:'pending'};await record(entry);attempts++;try{
let result;
try{result=await message(tab,'commit',{nonce:prep.nonce});}catch(e){if(e.message!=='X tab navigated or extension context disconnected.')throw e;result={needsVerification:true};}
if(result.needsVerification){status(`Checking removal of ${item.id} on its original URL…`);await nav(tab,itemUrl,{fresh:true});result=await message(tab,'verifyRemoval',{item,owner:cfg.username});}
if(!result.verified)throw Error(`Removal of ${item.id} not verified.`);
entry.state=result.unavailable?'unavailable-after-attempt':'confirmed';entry.note=result.evidence;await B.storage.local.set({log});selected.delete(item.key);status(result.unavailable?`Post unavailable after attempt: ${item.id}`:`Confirmed removal: ${item.id}`);}
catch(e){entry.state='uncertain';entry.note=e.message;await B.storage.local.set({log});throw e;}await checkHold();}
status(stopped?'Stopped. Inspect X for any open confirmation dialog.':`Batch ended: ${attempts} removal attempts.${unavailable.length?' Skipped: '+unavailable.join(' '):''}`);}catch(e){await stopHold(e.message);throw e;}finally{await B.storage.local.remove('activePrune');render();}}
function openView(kind){return task(async()=>{
  const owner=inputOwner();
  const search=kind==='search';
  if(search&&!$('allPosts').checked)P.cutoff($('before').value);
  const query='from:'+owner+($('allPosts').checked?'':' until:'+$('before').value);
  const url=search?`https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query&f=live`:`https://x.com/${owner}`;
  const candidates=(await xTabs()).filter(t=>{
    if(P.discoveryKind(t.url,owner)!==(search?'search':'profile'))return false;
    if(!search)return true;
    const u=P.xURL(t.url);return u.searchParams.get('q')?.toLowerCase()===query&&u.searchParams.get('f')==='live';
  });
  let tab=P.pickDiscoveryTab(candidates,owner,tabOwner===owner?tabId:null);
  if(tab){await B.tabs.update(tab.id,{active:true});}
  else tab=await B.tabs.create({url,active:true});
  tabId=tab.id;tabOwner=owner;
  await B.windows.update(tab.windowId,{focused:true});
  $('tabMatch').textContent=`Matched @${owner} · ${search?'search':'profile'}`;
  status('X opened. Wait for results, then return to this dashboard and scan.');
},{stateful:false});}
$('save').onclick=()=>task(save);$('refresh').onclick=()=>task(refresh,{stateful:false});$('openSearch').onclick=()=>openView('search');$('openProfile').onclick=()=>openView('profile');$('scan').onclick=()=>task(()=>scan(false));$('scanMore').onclick=()=>task(()=>scan(true));$('browse').onclick=()=>task(browseCollect);$('import').onclick=()=>task(importArchive);$('stop').onclick=$('stop2').onclick=()=>{stopped=true;status('Stop requested. An in-flight action may finish.');};$('all').onclick=()=>{selected=new Set(readyRows().map(r=>r.key));$('batchScope').value='all';render();};$('none').onclick=()=>{selected.clear();$('batchScope').value='selected';render();};$('batchScope').onchange=()=>{render();};$('allPosts').onchange=syncScopeControls;$('filter').onchange=()=>{page=0;render();};$('prev').onclick=()=>{page--;render();};$('next').onclick=()=>{page++;render();};$('run').onclick=()=>task(run);$('export').onclick=()=>{const blob=new Blob([JSON.stringify({config:cfg,inventory:view,batchScope:allBatch()?'all':'selected',selected:allBatch()?readyRows().map(r=>r.key):[...selected]},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='x-pruner-preview.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};$('ack').onclick=()=>task(async()=>{if(!confirm('Have you manually checked X and confirmed there are no account restrictions or challenges?'))return;await B.storage.local.remove('hold');hold=null;render();status('Local hold acknowledged.');});$('resolve').onclick=()=>task(async()=>{if(!confirm('Have you individually inspected every uncertain post? They will never be retried automatically.'))return;const d=await B.storage.local.get('log');log=d.log||[];for(const l of log)if(['pending','uncertain'].includes(l.state))l.state='reviewed-no-retry';await B.storage.local.set({log});render();});$('clear').onclick=()=>task(async()=>{if(!confirm('Clear all discovered posts and manual thread reviews? Attempt history and hold remain.'))return;rows=[];reviewed=[];selected.clear();missingKeys.clear();await persist();render();});
B.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.hold){hold=changes.hold.newValue||null;if(hold&&working){stopped=true;status('Safety hold: '+hold.reason);}}});
let refreshTimer;
function scheduleRefresh(){clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{if(!working)refresh().catch(err);},150);}
$('username').addEventListener('input',scheduleRefresh);
if(B.tabs.onUpdated)B.tabs.onUpdated.addListener((id,change,tab)=>{if(id===tabId||P.discoveryKind(change.url||tab.url,P.handle($('username').value.trim())))scheduleRefresh();});
if(B.tabs.onRemoved)B.tabs.onRemoved.addListener(id=>{if(id===tabId)scheduleRefresh();});
if(B.tabs.onActivated)B.tabs.onActivated.addListener(scheduleRefresh);
(async()=>{try{await reload();for(const k of configs)$(k).value=cfg[k];$('allPosts').checked=cfg.allPosts===true;await refresh();render();}catch(e){err(e);}})();
