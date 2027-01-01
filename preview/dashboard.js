'use strict';
const B=globalThis.browser||globalThis.chrome,P=Pruner,$=x=>document.getElementById(x),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const defaults={username:'',before:'',reposts:'skip',exclusions:'',allPosts:false};let cfg={...defaults},rows=[],reviewed=[],selected=new Set(),log=[],hold=null,working=false,stopped=false,page=0,view=[],tabId=null,tabOwner=null;
const trace=createTrace(B,$);
const status=s=>{
  if(s.startsWith('Stopped:')||s.startsWith('Safety hold:'))trace.state('Stopped',s.slice(s.indexOf(':')+1).trim());
  $('status').textContent=s;
  const countdown=s.match(/^Next attempt in (\d+)s/);
  if(!countdown||Number(countdown[1])%10===0||Number(countdown[1])<=3)trace.write(s);
  else trace.countdown(s);
};const err=e=>status('Stopped: '+(e.message||e));
const configs=['username','before','reposts','exclusions'];
function readBefore(){
  const input=$('before');
  // Firefox can expose an incomplete date as an empty value.
  if(!$('allPosts').checked&&input.validity?.badInput)throw Error('Complete the cutoff date or clear it for all dates.');
  return input.value;
}
function scopeText(){
  if(cfg.allPosts)return 'All dates and threads (cutoff and thread exclusions ignored).';
  const dates=cfg.before?`Posts strictly before ${cfg.before} UTC`:'All dates';
  return dates+(cfg.exclusions.trim()?' · Thread exclusions apply.':' · No thread exclusions.');
}
function readCfg(){return {username:P.handle($('username').value.trim()),before:readBefore(),reposts:$('reposts').value,exclusions:$('exclusions').value,allPosts:$('allPosts').checked};}
function readyRows(){return view.filter(r=>r.status==='eligible');}
function allBatch(){return $('batchScope').value!=='selected';}
function syncScopeControls(){
  $('before').disabled=working||$('allPosts').checked;
  $('exclusions').disabled=working||$('allPosts').checked;
}
const unresolved=entry=>['uncertain','pending'].includes(entry.state);
let runStart=null,runId=null;
const inRun=entry=>runId!==null&&entry.runId===runId;
const clock=at=>new Date(at).toLocaleString();
function latestAttempts(){
  return new Map(log.map(entry=>[entry.key,entry]));
}
function excludedAttempts(){
  return new Set([...latestAttempts()].filter(([,entry])=>entry.state!=='requeued').map(([key])=>key));
}
function recoverable(){
  const keys=new Set(rows.filter(r=>r.owner===cfg.username).map(r=>r.key));
  const latest=[...latestAttempts().values()].filter(e=>keys.has(e.key)&&(!e.owner||e.owner===cfg.username));
  return latest.find(unresolved)||latest.reverse().find(entry=>
    entry.state==='still-present'||(entry.state==='reviewed-no-retry'&&/^Could not verify \d+[:.]/.test(entry.note||'')&&!entry.dismissed));
}
function beginRun(){
  runStart=Date.now();
  runId=String(runStart);
  $('selectorDetails').textContent='';
  $('selectorPanel').hidden=true;
  $('historyPanel').open=false;
  $('status').textContent='';
  renderLog();
}
const presets={
  default:{daily:30,batch:5,interval:60},
  slow:{daily:167,batch:167,interval:60},
  fast:{daily:334,batch:334,interval:60}
};
let pace=presets.default;
function scheduleOptions(){
  const raw=$('target').value.trim();
  const target=raw?Number(raw):null;
  const pause=Number($('batchPause').value||300);
  if($('target').validity?.badInput||$('batchPause').validity?.badInput)throw Error('Complete the schedule fields.');
  if(raw&&(!Number.isSafeInteger(target)||target<1))throw Error('Choose a positive whole number of items.');
  if(!Number.isInteger(pause)||pause<1||pause>86400)throw Error('Batch pause must be 1–86400 seconds.');
  return {target,pause};
}
function readPace(){
  return P.pacing(Object.fromEntries(['interval','daily','batch'].map(k=>[k,Number($(k).value)])));
}
function updatePace(){
  const graph=$('method').value!=='dom';
  $('methodHint').textContent=graph?
    'Uses your signed-in X tab and an unofficial API. Keep the tab open. A temporary background tab checks each result.':
    'Uses a separate background tab for post menus. Your profile stays open.';
  const n=allBatch()?readyRows().length:selected.size;
  try{
    pace=readPace();
    const {interval,daily,batch}=pace;
    const budget=P.budget(log,Date.now(),pace);
    const {target,pause}=scheduleOptions();
    const queued=n+(allBatch()?retryItems().length:0);
    const size=Math.min(queued,target??Math.min(batch,budget.remaining));
    const capacity=Math.min(daily,86400/interval);
    const total=queued||10000;
    const minutes=Math.ceil((Math.min(daily,batch,total)-1)*interval/60);
    $('estimate').textContent=`${total.toLocaleString('en-US')} ${queued?'queued':'example'} items · ~${Math.ceil(total/capacity)} days at full pace · up to ${Math.ceil(Math.min(daily,total)/batch)} batches per daily limit · ~${minutes} min between first and last attempt per full batch.`;
    if(target){
      const batches=Math.ceil(size/batch);
      const duration=P.scheduleDuration(log,Date.now(),pace,size,pause);
      const when=new Date(Date.now()+duration).toLocaleString();
      $('estimate').textContent=size?`${size} items · ${batches} batches · earliest finish ${when}, before verification, retries and jitter.`:'No items match the current scope.';
    }
    $('run').textContent=`Start ${target?'schedule':'batch'} (up to ${size}) · ${graph?'GraphQL':'DOM'}`;
    $('run').disabled=working;
  }catch(e){
    $('estimate').textContent=e.message;
    $('run').disabled=true;
  }
}
function applyPace(options){
  let values=presets.default;
  if(options)try{values=P.pacing(options);}catch{}
  for(const key of Object.keys(values))$(key).value=String(values[key]);
  $('preset').value=Object.keys(presets).find(k=>Object.keys(values).every(f=>values[f]===presets[k][f]))||'custom';
  updatePace();
}
function changePace(){
  if(working)return;
  updatePace();
  renderLog();
  if(!$('run').disabled)B.storage.local.set({pacing:pace}).catch(err);
}
$('target').oninput=$('batchPause').oninput=updatePace;
$('method').onchange=()=>{
  if(working)return;
  updatePace();
  return B.storage.local.set({deletionMethod:$('method').value}).catch(err);
};
$('preset').onchange=()=>{
  const preset=presets[$('preset').value];
  if(preset)applyPace(preset);
  changePace();
};
for(const key of ['interval','daily','batch'])$(key).oninput=()=>{
  $('preset').value='custom';
  changePace();
};
// Count each eligible inventory key once, across batches and restarts.
let progressKeys=new Set(),inFlight=null;
function outcomeText(entry){
  if(entry.noSubmission&&entry.state==='unavailable-after-attempt')return 'Done · already unavailable on recheck';
  if(entry.state==='unavailable-after-attempt')return 'Done · post no longer available after removal';
  if(entry.state==='menu-deferred')return 'Retry queued · menu unavailable, no deletion sent';
  if(entry.state==='confirmed')return entry.kind==='repost'?'Done · repost undone':'Done · deletion confirmed by X';
  return entry.state+' '+(entry.note||'');
}
function renderProgress(){
  let deleted=0,gone=0,reposts=0,waiting=0;
  for(const entry of latestAttempts().values()){
    if(!progressKeys.has(entry.key)||(entry.owner&&entry.owner!==cfg.username))continue;
    if(entry.state==='confirmed'){
      if(entry.kind==='repost')reposts++;else deleted++;
    }else if(entry.state==='unavailable-after-attempt')gone++;
    else if(entry.state!=='requeued')waiting++;
  }
  const done=deleted+gone+reposts;
  const detail=`${deleted} confirmed deletion${deleted===1?"":"s"} · ${gone} now unavailable · ${reposts} repost${reposts===1?"":"s"} undone`+
    (waiting?` · ${waiting} unresolved`:'');
  trace.progress(done,progressKeys.size,detail);
  return `${done} done · ${progressKeys.size-done} remaining`;
}
function retryItems(){
  return P.retryQueue(rows.filter(r=>progressKeys.has(r.key)),latestAttempts(),cfg.username);
}
function renderLog(){
  const latest=latestAttempts();
  const retries=retryItems().filter(r=>r.key!==inFlight);
  $('retryCount').textContent=String(retries.length);
  $('retryOnly').disabled=working||!retries.length||!allBatch();
  $('retryList').textContent=retries.map(r=>r.kind+' · '+r.id+(latest.get(r.key)?.state==='menu-deferred'?' · Menu unavailable, no deletion sent':'')).join('\n')||'No retries waiting.';
  renderProgress();
  const budget=P.budget(log,Date.now(),pace);
  $('budget').textContent=`${budget.remaining} attempts remaining in rolling 24h. ${budget.wait?Math.ceil(budget.wait/1000)+'s until next attempt.':''}`;
  $('hold').textContent=hold?`Active hold since ${clock(hold.at)} · ${hold.reason}`:'';
  $('ack').hidden=!hold;
  $('resolve').hidden=!budget.pending;
  const entry=recoverable();
  $('recheck').hidden=!entry;
  $('recheck').textContent=entry?`Recheck ${entry.id} and requeue if present`:'';
  $('recovery').textContent=entry?
    `${inRun(entry)?'Current run':'Previous attempt'} · ${clock(entry.at)} · ${entry.id} · ${entry.state==='still-present'?'still visible':'needs a fresh check'}`:'';
  const line=l=>`${clock(l.at)} · ${l.key} · ${outcomeText(l)}`;
  $('currentRun').textContent=runStart?`Run started ${clock(runStart)}\n`+log.filter(inRun).map(line).join('\n'):'';
  $('log').textContent=log.filter(e=>!inRun(e)).slice(-100).reverse().map(line).join('\n')||'No previous attempts.';
}
function exclusionSummary(){
  if(cfg.allPosts||!cfg.exclusions.trim())return '';
  const ids=P.exclusionIds(cfg.exclusions);
  if(!ids.length)return '';
  const missing=new Set(ids);
  for(const r of rows){
    for(const id of [r.id,r.wrapper,r.parent,r.conv])missing.delete(id);
    if(!missing.size)break;
  }
  return missing.size
    ? ` · Exclusion IDs missing from inventory: ${missing.size} of ${ids.length}. Only known thread links are protected. Check the listed IDs.`
    : ` · All ${ids.length} exclusion IDs matched`;
}
function render(){
  let summary="";
  try{
    const attempted=excludedAttempts();
    const latest=latestAttempts();
    const classified=P.classify(rows,cfg);
    summary=exclusionSummary();
    progressKeys=new Set(classified.filter(r=>r.status==='eligible').map(r=>r.key));
    view=classified.map(r=>attempted.has(r.key)?{...r,status:latest.get(r.key)?.state==='menu-deferred'?'deferred':'attempted',reason:latest.get(r.key)?.state==='menu-deferred'?'Menu unavailable · retry queued, no deletion sent':'See attempt history'}:r);
  }catch{view=[];progressKeys.clear();}
  const ready=readyRows(),allowed=new Set(ready.map(r=>r.key));
  selected=new Set([...selected].filter(k=>allowed.has(k)));
  const included=allBatch()?ready.length:selected.size;
  const counts=[`${ready.length} ready to delete`,`${view.filter(r=>r.status==='review').length} needs review`,`${view.filter(r=>r.status==='keep').length} protected / skipped`,`${view.filter(r=>r.status==='attempted').length} already attempted`];
  const deferred=view.filter(r=>r.status==='deferred').length;
  if(deferred)counts.push(deferred+' queued without submission');
  $('counts').textContent=`${rows.length} discovered · ${counts.join(' · ')} · ${included} included in batch queue`+summary;
  $('all').textContent=`Select all (${ready.length})`;
  $('all').disabled=working||!ready.length;
  $('none').disabled=working||!included;
  $('batchSummary').textContent=allBatch()?`All ${ready.length} ready posts included — no selection needed.`:`${selected.size} of ${ready.length} ready posts individually selected.`;
  $('batchMode').textContent=scopeText()+(cfg.reposts==='all'?' Reposts included regardless of date.':'');
  updatePace();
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
    const body=document.createElement('div');const title=document.createElement('p');const labels={eligible:'Ready to delete',review:'Needs review',keep:'Protected / skipped',attempted:'Already attempted',deferred:'Queued without submission'};
    title.textContent=`${r.kind==='repost'?'Repost':'Post/reply'} · ${r.date==null?'Date unknown':new Date(r.date).toISOString().slice(0,10)} · ${labels[r.status]}`;body.append(title);
    const t=document.createElement('p');t.textContent=r.text||'(No text captured)';body.append(t);
    if(r.id){const a=document.createElement('a');a.href=`https://x.com/i/web/status/${r.id}`;a.target='_blank';a.rel='noreferrer';a.textContent=r.id;body.append(a);}
    if(r.reason){const p=document.createElement('p');p.textContent=r.reason;body.append(p);}
    entry.append(body);box.append(entry);
  }
  renderLog();
}
async function persist(){await B.storage.local.set({cfg,rows,reviewed});}
async function reload(){const data=await B.storage.local.get(['cfg','rows','reviewed','log','hold']);cfg={...defaults,...data.cfg};rows=data.rows||[];reviewed=data.reviewed||[];log=data.log||[];hold=data.hold||null;}
async function save(){const next=readCfg();P.classify(rows,next);if(rows.length&&next.username!==cfg.username)throw Error('Clear inventory before switching account.');if(JSON.stringify(next)!==JSON.stringify(cfg)){selected.clear();reviewed=[];$('filter').value='eligible';page=0;}cfg=next;await persist();render();status('Configuration saved.');}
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
  if(!tab&&allowPrevious&&rows.some(r=>r.owner===owner)){
    tab=await B.tabs.create({url:`https://x.com/${owner}`,active:false});
  }
  if(!tab){reportTab(null,owner);throw Error('No matching X profile or search tab. Click Open own profile first.');}
  tabId=tab.id;tabOwner=owner;reportTab(tab,owner);return tab.id;
}
async function checkHold(beforeBatch=false){
  const d=await B.storage.local.get('hold');
  hold=d.hold||null;
  if(!hold)return;
  const when=Number.isFinite(hold.at)?new Date(hold.at).toISOString():'(time unknown)';
  const context=beforeBatch?'No X request sent this batch. ':'';
  throw Error(`Saved hold from ${when} · ${hold.reason} ${context}Check X, then use Acknowledge hold after manual inspection if unrestricted.`);
}
class ConnectionLost extends Error {}
function transportFailure(e){
  return e instanceof ConnectionLost||/invalid tab id|no tab with id|tab (?:was |has been )?closed|receiving end does not exist|message (?:port|channel) closed|frame (?:was )?removed|extension context invalidated/i.test(e.message);
}
async function message(tab,cmd,extra={}){
  await checkHold();
  const token=trace.beginRequest(tab,cmd);
  const request={pruner:true,cmd,...extra,traceToken:token};
  const begin=Date.now();
  const readOnly=['scan','check','graphSetup','browseScan','verifyRemoval'].includes(cmd);
  try{
    let response;
    const retries=readOnly&&(extra.expectedId||cmd==='graphSetup')?8:2;
    for(let attempt=0;attempt<=retries;attempt++){
      if(stopped&&cmd!=='commit')throw Error('Stopped by user.');
      try{
        response=await B.tabs.sendMessage(tab,request);
        if(response?.documentChanged&&readOnly){
          trace.write('Outgoing document still attached · waiting for requested post');
          response=null;
          await sleep(600);
        }else if(response||!readOnly)break;
      }catch(e){
        trace.write(`Tab ${tab} · ${cmd} delivery failed · ${e.message}`);
        if(!readOnly||/invalid tab id|no tab with id/i.test(e.message))
          throw new ConnectionLost(cmd+' delivery interrupted');
      }
      if(attempt===retries||Date.now()-begin>15000)break;
      // A navigation may still be replacing the outgoing document. Reconnect
      // only for read-only commands. Never replay a menu or confirmation click.
      trace.write(`Tab ${tab} · loading page.js · connection attempt ${attempt+1}/${retries}`);
      if(attempt)await sleep(Math.min(1500,attempt*400));
      await checkHold();
      try{
        const frames=await B.scripting.executeScript({target:{tabId:tab},files:['page.js'],injectImmediately:true});
        if(frames?.[0]?.error)throw Error(frames[0].error.message||'Content script initialization failed.');
      }catch(e){
        trace.write('Script injection failed · '+e.message);
        if(transportFailure(e)||attempt+1>=retries)throw new ConnectionLost(cmd+' could not attach to tab');
        await sleep(400);
      }
    }

    if(!response&&cmd==='verifyRemoval')throw new UnclearRead('Verification tab did not respond.');
    if(response?.disconnected)throw new ConnectionLost(cmd+' · '+response.error);
    if(!response)throw new ConnectionLost(cmd+' response lost');
    if(response.error)throw Error(response.error);
    const outcome=response.inconclusive?'inconclusive':response.blocked?'blocked':response.unavailable?'unavailable':response.needsVerification?'verification needed':response.present?'still present':'ok';
    trace.write(`Tab ${tab} · ${cmd} returned ${outcome} in ${((Date.now()-begin)/1000).toFixed(2)}s`);
    return response;
  }finally{trace.endRequest(token);}
}
async function openStatus(tab,url){
  const id=P.statusId(url);
  const current=await B.tabs.get(tab);
  const navigate=!P.sameStatusPage(current.url,id);
  trace.write(`Tab ${tab} · ${navigate?'navigating to post':'already on target URL'} · active=${!!current.active}`);
  // Leave tab selection and window focus entirely under user control.
  if(navigate)await B.tabs.update(tab,{url});
  await waitForStatus(tab,id);
}
async function waitForStatus(tab,id,probe=false){
  const deadline=Date.now()+25000;
  let last='',nextReport=0;
  while(Date.now()<deadline){
    if(stopped)throw Error('Stopped by user.');
    await checkHold();
    const t=await B.tabs.get(tab);
    const exact=P.sameStatusPage(t.url,id);
    const state=`status=${t.status} active=${!!t.active} discarded=${!!t.discarded} exactURL=${exact}`;
    if(last!==state||Date.now()>=nextReport){
      trace.write(`Tab ${tab} · ${state}`);
      last=state;nextReport=Date.now()+3000;
    }
    // Don't block on unrelated images or video. The content script independently
    // checks its own location, signed-in profile and the exact article.
    if(exact){
      if(t.status!=='complete')await sleep(350);
      return;
    }
    await sleep(300);
  }
  if(probe)throw new UnclearRead('Verification page did not load.');
  throw new ConnectionLost('Post navigation timed out.');
}
// Old builds persisted ordinary page errors in the same field as HTTP holds.
function pageError(reason){
  return /^(?:Expected (?:exactly one |UI did not appear)|Could not verify \d+[:.]|X page did not load\.|X tab navigated or extension context disconnected\.|Missing X tab response\.|Deletion not verified\.|Removal of \d+ not verified\.|Stopped by user\.|Stale success toast|Close existing menus and dialogs first\.|Exact post \d+ disappeared)/.test(reason||'');
}
async function clearOldPageError(){
  if(!pageError(hold?.reason))return;
  const saved=await B.storage.local.get('hold');
  if(saved.hold?.reason===hold.reason&&saved.hold.at===hold.at)await B.storage.local.remove('hold');
  hold=null;
}
async function markActive(tab){await B.storage.local.set({activePrune:{tabId:tab,started:Date.now()}});}
async function stopHold(reason){
  // The current run already shows ordinary UI and navigation failures.
  // Persist only safety-related errors. The background owns HTTP holds.
  if(!/account|challenge|restriction|wrong site|ownership mismatch|author mismatch|cutoff mismatch|suspended|rate limit/i.test(reason))return;
  const data=await B.storage.local.get('hold');
  hold=data.hold||{at:Date.now(),reason};
  await B.storage.local.set({hold});
}
async function task(fn,{stateful=true,retriesOnly=false}={}){
  if(working)return;working=true;stopped=false;
  const operation=fn===run?'batch':fn===recheck?'recheck':fn===browseCollect?'browse':fn===scanOne||fn===scanMany?'scan':null;
  if(operation)trace.start(operation);
  if(fn===run||fn===recheck){beginRun();trace.state('Checking',fn===run?'Preparing schedule':'Checking previous attempt');}
  const controls=[...document.querySelectorAll('input,textarea,select,button')].filter(e=>!['stop','stop2','copyTrace','popTrace'].includes(e.id));
  controls.forEach(e=>e.disabled=true);
  try{
    const execute=async()=>{
      if(stateful){
        trace.write('Lock acquired · checking saved configuration and inventory');
        const latest=await B.storage.local.get(['cfg','rows','reviewed','log','hold']);
        if(JSON.stringify({...defaults,...latest.cfg})!==JSON.stringify(cfg)||JSON.stringify(latest.rows||[])!==JSON.stringify(rows)||JSON.stringify(latest.reviewed||[])!==JSON.stringify(reviewed))throw Error('Another dashboard changed the inventory. Reload this dashboard.');
        log=latest.log||[];hold=latest.hold||null;
      }
      if(stateful)await clearOldPageError();
      trace.write('Inventory checked · '+rows.length+' records');
      if(fn===run)await run(retriesOnly);else await fn();
    };
    if(!stateful)await execute(); // Read-only detection and focus/create navigation never mutate an existing X page.
    else if(navigator.locks)await navigator.locks.request('x-pruner-exclusive',{ifAvailable:true},async lock=>{if(!lock)throw Error('Another extension dashboard is busy.');await execute();});
    else throw Error('Web Locks unavailable; cannot safely coordinate extension windows.');
  }catch(e){err(e);}finally{if(operation)trace.finish();working=false;controls.forEach(e=>e.disabled=false);render();}
}
const scanOne=()=>scan(false),scanMany=()=>scan(true);
async function scan(more){await save();const tab=await chosen();tabId=tab;await markActive(tab);try{for(let i=0;i<(more?10:1)&&!stopped;i++){const result=await message(tab,'scan',{owner:cfg.username,reposts:cfg.reposts});rows=P.mergeRows(rows,result.rows);await persist();status(`Discovered ${rows.length} unique records · screen ${i+1}/${more?10:1}`);if(more&&i<9&&!stopped){await message(tab,'scroll',{owner:cfg.username});await sleep(2000);}}}catch(e){await stopHold(e.message);throw e;}finally{await B.storage.local.remove('activePrune');}render();}
async function browseCollect(){
  await save();const tab=await chosen();tabId=tab;await markActive(tab);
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
async function importArchive(){
  const files=[...$('files').files];
  const accounts=files.filter(f=>f.name==='account.js');
  const parts=files.filter(f=>/^tweets(?:-part\d+)?\.js$/i.test(f.name));
  if(accounts.length!==1||!parts.length)throw Error('Select account.js and all tweets*.js archive parts together.');
  const entries=P.archiveJSON(await accounts[0].text());
  const name=P.handle(entries[0]?.account?.username||entries[0]?.username);
  const next=readCfg();
  if(name!==next.username)throw Error('Archive account does not match configured handle.');
  if(rows.length&&next.username!==cfg.username)throw Error('Clear inventory before switching account.');
  const incoming=[];
  for(const file of parts){
    const data=P.archiveJSON(await file.text());
    for(const row of P.archiveRows(data,name))incoming.push(row);
  }
  const result=P.mergeArchive(rows,incoming);
  P.classify(result.rows,next);
  const changed=JSON.stringify(next)!==JSON.stringify(cfg);
  // Commit once, after all files parse. Keep the attempt log and retry queue.
  await B.storage.local.set({cfg:next,rows:result.rows,reviewed:changed?[]:reviewed});
  if(changed){selected.clear();reviewed=[];}
  cfg=next;
  rows=result.rows;
  $('filter').value='eligible';
  page=0;
  render();
  status(`Archive merged · ${result.added} new · ${result.known} already known · ${result.duplicates} duplicates in export · ${rows.length} total · ${readyRows().length} ready`);
}
function postURL(item){
  const author=item.kind==='post'?cfg.username:/^[a-z0-9_]{1,15}$/i.test(item.author||'')?item.author:'i/web';
  return `https://x.com/${author}/status/${item.id}`;
}
// Never navigate the source tab during verification. Duplicating a profile
// keeps the read in its Firefox container. Direct opens use the same store.
class ProbeLost extends Error {}
class UnclearRead extends Error {}
class ProbeUnavailable extends UnclearRead {}
function sameContext(tab,context){
  return !context||(tab.incognito===context.incognito&&tab.cookieStoreId===context.cookieStoreId);
}
function tabOptions(url,context){
  const options={url,active:false};
  if(context?.cookieStoreId?.startsWith('firefox-container-'))options.cookieStoreId=context.cookieStoreId;
  if(context?.incognito)options.windowId=context.windowId;
  return options;
}
async function readFreshStatus(source,item,alternate=false,context=null){
  const url=postURL(item);
  const origin=source==null?P.pickDiscoveryTab(await xTabs(),cfg.username,tabId):
    await B.tabs.get(source).catch(()=>null);
  if(origin?.id!=null&&!sameContext(origin,context))throw Error('Verification source changed Firefox browsing context.');
  const store=context||origin;
  const duplicate=!alternate&&B.tabs.duplicate&&origin&&P.discoveryKind(origin.url,cfg.username);
  const options=tabOptions(url,store);
  if(origin?.windowId!=null)options.windowId=origin.windowId;
  let probe;
  if(duplicate){
    try{probe=await B.tabs.duplicate(origin.id,{active:false});}
    catch{trace.write('Profile duplication unavailable · opening post directly');}
  }
  const copied=!!probe;
  if(!probe){
    try{probe=await B.tabs.create(options);}
    catch(e){
      if(/invalid window id|no window with id/i.test(e.message))throw new ProbeLost('Source window closed during verification.');
      throw e;
    }
  }
  if(!Number.isInteger(probe?.id)||probe.id===origin?.id)throw Error('No independent verification tab. Use Recheck.');
  try{
    if(!sameContext(probe,store))throw new ProbeLost('Verification tab opened in a different Firefox context.');
    await B.storage.local.set({activePrune:{tabId:source,verifyTabId:probe.id,started:Date.now()}});
    await checkHold();
    if(stopped)throw Error('Stopped by user.');
    trace.write(`Read-only verification in background tab ${probe.id} · ${copied?'profile copy':'direct URL'}`);
    if(copied){
      const copy=await B.tabs.get(probe.id);
      if(copy.active||copy.url!==origin.url)throw new ProbeLost('Profile copy changed before navigation.');
      await B.tabs.update(probe.id,{url});
    }
    await waitForStatus(probe.id,item.id,true);
    if(stopped)throw Error('Stopped by user.');
    const result=await message(probe.id,'verifyRemoval',{item,owner:cfg.username,expectedId:item.id});
    await checkHold();
    return result;
  }catch(e){
    if(transportFailure(e)){
      throw new ProbeLost(`Verification tab ${probe.id} closed or was replaced.`);
    }
    throw e;
  }finally{
    const current=await B.tabs.get(probe.id).catch(()=>null);
    if(current&&!current.active&&(current.url==='about:blank'||P.sameStatusPage(current.url,item.id)||
        (copied&&current.url===origin.url))){
      await B.tabs.remove(probe.id).catch(()=>{});
    }
    if(source!=null)await markActive(source);
  }
}
async function readWithRecovery(tab,item,context){
  try{return await readFreshStatus(tab,item,false,context);}
  catch(e){
    if(!(e instanceof ProbeLost))throw e;
    trace.write(e.message+' Retrying only the read in a fresh tab.');
    await sleep(500);
    await checkHold();
    if(stopped)throw Error('Stopped by user.');
    try{return await readFreshStatus(tab,item,true,context);}
    catch(next){
      if(!(next instanceof ProbeLost))throw next;
      throw new ProbeUnavailable('Verification tab disappeared twice. Use Recheck. No second deletion sent.');
    }
  }
}
async function verification(tab,item,{checks=2,context=null}={}){
  let result;
  for(let i=0;i<checks;i++){
    if(stopped)throw Error('Stopped by user.');
    if(i)await sleep(3000);
    if(stopped)throw Error('Stopped by user.');
    await checkHold();
    status(`Checking ${item.id} · read-only ${i+1}/${checks}`);
    try{
      result=await readWithRecovery(tab,item,context);
      if(result.verified)return result;
      if(!result.present)throw new UnclearRead(`Could not verify ${item.id}. No clear result.`);
    }catch(e){
      if(i+1===checks||!(e instanceof UnclearRead)||stopped||e instanceof ProbeUnavailable)throw e;
    }
  }
  return result;
}
async function saveOutcome(entry,result){
  if(result.present){
    entry.state='still-present';
    entry.note='Still visible after fresh checks. No second deletion sent.';
  }else if(result.verified){
    entry.state=result.unavailable?'unavailable-after-attempt':'confirmed';
    entry.note=result.evidence||'Confirmed';
  }else throw Error(`Could not verify ${entry.id}. No clear result.`);
  await B.storage.local.set({log});
  renderLog();
}
async function recheck(){
  await checkHold();
  const entry=recoverable();
  if(!entry){status('Nothing to recheck.');trace.state('Ready','Nothing to recheck.');return;}
  const item=rows.find(r=>r.key===entry.key&&r.id===entry.id&&r.owner===cfg.username);
  if(!item||!P.id(item.id)||entry.owner&&entry.owner!==cfg.username)throw Error('Load the matching account and archive to recheck this attempt.');
  try{
    const result=await verification(null,item);
    await checkHold();
    if(result.present){
      entry.state='requeued';
      entry.note='Still present on recheck. Eligible for a new batch under current settings.';
      await B.storage.local.set({log});
      const eligible=P.classify(rows,cfg).some(r=>r.key===entry.key&&r.status==='eligible');
      if(eligible)selected.add(entry.key);
      trace.state('Ready',eligible?'Still visible. Added to the end of the queue.':'Protected by your filters.');
      status(eligible?`Post ${item.id} is still visible. Requeued for the next batch.`:`Post ${item.id} is still visible. Current filters protect it.`);
    }else{
      await saveOutcome(entry,result);
      trace.state('Completed',outcomeText(entry));
      status(`${item.id} · ${outcomeText(entry)}. No deletion sent.`);
    }
  }catch(e){await stopHold(e.message);throw e;}
  finally{await B.storage.local.remove('activePrune');}
}
function showBlocked(result){
  if(result.diagnostics){
    $('selectorDetails').textContent=JSON.stringify(result.diagnostics,null,2);
    $('selectorPanel').hidden=false;
    $('selectorPanel').open=true;
  }
  status('Stopped: '+(result.blocked||result.unavailable));
}
async function checkPostTab(tab,item){
  const current=await B.tabs.get(tab);
  if(!P.sameStatusPage(current.url,item.id))throw new ConnectionLost('The X tab changed before the menu opened.');
}
// Read only public client metadata. Never execute downloaded JavaScript.
async function graphMetadata(urls,operations){
  const meta={};
  let loaded=0;
  for(const url of [...new Set(urls)].slice(0,12)){
    if(stopped)throw Error('Stopped by user.');
    if(!/^https:\/\/abs\.twimg\.com\/responsive-web\/[\w-]+\/[\w.-]+\.js$/.test(url))continue;
    let source;
    try{
      trace.write('GraphQL · checking public script '+(loaded+1));
      const res=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!res.ok)continue;
      source=await res.text();
      loaded++;
    }catch{continue;}
    meta.client??=source.match(/["'](AAAAA[A-Za-z0-9%_-]{60,240})["']/)?.[1];
    for(const match of source.matchAll(/["']?queryId["']?\s*:\s*["']([\w-]{10,80})["']\s*,\s*["']?operationName["']?\s*:\s*["'](DeleteTweet|DeleteRetweet)["']/g))
      meta[match[2]]=match[1];
    for(const match of source.matchAll(/["']?operationName["']?\s*:\s*["'](DeleteTweet|DeleteRetweet)["']\s*,\s*["']?queryId["']?\s*:\s*["']([\w-]{10,80})["']/g))
      meta[match[1]]=match[2];
    if(meta.client&&operations.every(k=>meta[k]))return meta;
  }
  trace.write(`GraphQL · scripts read=${loaded} client found=${!!meta.client} missing operations=${operations.filter(k=>!meta[k]).join(', ')||'none'}`);
  throw Error('GraphQL client metadata unavailable. Reload X or select Page controls. No deletion sent.');
}
async function setupGraph(tab,items,cached){
  trace.write('GraphQL · checking signed-in tab and locating X client metadata');
  const deadline=Date.now()+15000;
  while(!P.xURL((await B.tabs.get(tab)).url)){
    if(stopped||Date.now()>=deadline)throw new ConnectionLost('X tab unavailable. No request sent.');
    await sleep(300);
  }
  const {urls}=await message(tab,'graphSetup',{owner:cfg.username});
  if(cached)return cached;
  if(!urls?.length)throw new ConnectionLost('X client scripts have not loaded.');
  const operations=[...new Set(items.map(r=>r.kind==='post'?'DeleteTweet':'DeleteRetweet'))];
  const meta=await graphMetadata(urls,operations);
  trace.write('GraphQL ready · '+operations.join(', '));
  return meta;
}
async function executeRemoval(tab,item,nonce,meta,before,context){
  const entry={key:item.key,id:item.id,kind:item.kind,owner:cfg.username,at:Date.now(),state:'pending',runId};
  trace.write(meta?'GraphQL · saving pending attempt':'Popup ready · saving pending attempt before final click');
  log.push(entry);
  await B.storage.local.set({log});
  renderLog();
  try{
    status(meta?'GraphQL · submitting removal':`Confirming ${item.id} and waiting for X to close the popup…`);
    if(meta&&stopped)throw Error('Stopped before GraphQL request. Use Recheck.');
    let result;
    try{
      result=meta?await message(tab,'graphRemove',{item,owner:cfg.username,before,meta}):
        await message(tab,'commit',{nonce});
    }catch(e){
      if(!(e instanceof ConnectionLost))throw e;
      // The previous document may already have submitted the removal.
      // Persist uncertainty before any further tab operations. Never replay it.
      entry.state='uncertain';
      entry.note='Connection lost during submission. Awaiting read-only verification.';
      entry.lostReply=true;
      await B.storage.local.set({log});
      trace.write(entry.note);
      return entry;
    }
    if(meta&&(!result.submitted||!result.needsVerification))throw Error('Unknown GraphQL result. Use Recheck.');
    if(result.notSent===true&&result.blocked){
      // Only the explicit pre-click response can cancel a pending entry.
      // A lost response still requires read-only verification.
      const remaining=log.filter(e=>e!==entry);
      await B.storage.local.set({log:remaining});
      log=remaining;
      return result;
    }
    if(!meta&&(result.clickSent!==true||result.closed!==true)){
      throw Error('No confirmation that the popup closed. Inspect X and use Recheck.');
    }
    if(result.needsVerification){
      result=await checkForRetry(tab,item,context);
      if(!result){
        entry.state='uncertain';
        entry.note='Queued for a later read-only check.';
        await B.storage.local.set({log});
        selected.delete(item.key);
        renderLog();
        return entry;
      }
    }
    await saveOutcome(entry,result);
    trace.write(outcomeText(entry)+' · '+renderProgress());
    selected.delete(item.key);
    return entry;
  }catch(e){
    entry.state='uncertain';
    entry.note=e.message;
    await B.storage.local.set({log});
    throw e;
  }
}

// Only inconclusive reads after submission can be deferred. Authentication,
// restrictions, failed submissions and unclosed dialogs still stop immediately.
async function checkForRetry(tab,item,context){
  try{return await verification(tab,item,{context});}
  catch(e){
    if(stopped||!(e instanceof UnclearRead))throw e;
    await checkHold();
    trace.write('Verification inconclusive · '+e.message);
    return null;
  }
}
async function waitSlot(end,summary){
  while(!stopped&&Date.now()<end){
    const ms=end-Date.now();
    const seconds=Math.ceil(ms/1000);
    const when=new Date(end).toLocaleTimeString();
    const remaining=seconds>=3600?Math.floor(seconds/3600)+'h '+Math.floor(seconds%3600/60)+'m':
      seconds>=60?Math.floor(seconds/60)+'m '+seconds%60+'s':seconds+'s';
    trace.state('Waiting',summary+' · Next at '+when+' · '+remaining);
    if(seconds>120){
      $('status').textContent=`Next at ${when} · ${remaining} left · ${summary}`;
      trace.countdown($('status').textContent);
    }else status(`Next attempt in ${seconds}s · ${pace.interval}s minimum interval · ${summary}`);
    await sleep(Math.min(ms,ms>120000?5000:1000));
    await checkHold();
  }
}
async function run(retriesOnly=false){

  pace=readPace();
  const graph=$('method').value!=='dom';
  const desired=readCfg();
  if(JSON.stringify(desired)!==JSON.stringify(cfg))throw Error('Save configuration before starting a batch.');
  const data=await B.storage.local.get(['cfg','rows','reviewed','log','hold']);
  if(JSON.stringify({...defaults,...data.cfg})!==JSON.stringify(cfg)||JSON.stringify(data.rows||[])!==JSON.stringify(rows)||JSON.stringify(data.reviewed||[])!==JSON.stringify(reviewed))throw Error('Inventory changed in another dashboard; reload this page.');
  log=data.log||[];hold=data.hold||null;
  await checkHold(true);
  const {target,pause}=scheduleOptions();
  const latest=latestAttempts(),useAll=allBatch();
  const eligible=P.classify(rows,cfg).filter(r=>r.status==='eligible');
  const available=eligible.filter(r=>!latest.has(r.key)||latest.get(r.key).state==='requeued');
  const fresh=retriesOnly?[]:available.filter(r=>useAll||selected.has(r.key));
  const previous=useAll?P.retryQueue(eligible,latest,cfg.username):[];
  const budget=P.budget(log,Date.now(),pace);
  if(!target&&!budget.remaining)throw Error('Rolling 24-hour attempt limit reached. Set a schedule target to wait for capacity.');
  const limit=target??Math.min(pace.batch,budget.remaining);
  const plan=[...fresh.filter(r=>!latest.has(r.key)),...fresh.filter(r=>latest.has(r.key)),...previous].slice(0,limit);
  if(!plan.length)throw Error(available.length?`${available.length} posts are ready. Click Select all or choose All ready posts as the batch scope.`:'No matching items left in this queue.');
  const before=cfg.allPosts?null:P.cutoff(cfg.before),each=$('each').checked;
  const count=plan.length;
  // At most one additional check and retry per new item, always after fresh work.
  const queue=plan.map(item=>({item,prior:latest.get(item.key)}));
  let attempts=0,completed=0,batchEnd=0;
  const summary=(next=false)=>`${completed} of ${count} done · ${attempts} attempts · batch ${Math.max(1,Math.ceil((attempts+Number(next))/pace.batch))}`;
  trace.write(`Plan · ${graph?'GraphQL':'DOM'} · ${count} items · ${pace.batch} per batch · ${pace.interval}s minimum · ${pace.daily} per rolling 24h · ${scopeText()}`);
  let tab=null,meta=null,context=null;
  // Keep a stable browsing context across replacements. Never repurpose an
  // unrelated tab just because Firefox kept its numeric ID after navigation.
  function checkedPath(current){
    const path=P.xURL(current?.url)?.pathname;
    if(path&&/^\/(account\/access|i\/flow|challenge|login)(\/|$)/.test(path))
      throw Error('Login or account challenge detected.');
    return path;
  }
  async function connect(replace){
    if(stopped)throw Error('Stopped by user.');
    await checkHold();
    if(replace){
      meta=null;
      const tabs=await xTabs();
      checkedPath(tabs.find(t=>t.id===tab));
      const matches=tabs.filter(t=>t.id!==tab&&!t.discarded&&
        sameContext(t,context)&&
        P.discoveryKind(t.url,cfg.username)==='profile');
      const options=tabOptions('https://x.com/'+cfg.username,context);
      if(stopped)throw Error('Stopped by user.');
      const replacement=matches[0]||await B.tabs.create(options);
      tab=tabId=replacement.id;
      tabOwner=cfg.username;
      reportTab(replacement,cfg.username);
      trace.write('Connected to replacement profile tab '+tab);
    }else if(tab===null)tab=await chosen(true);
    let current=await B.tabs.get(tab);
    // A new tab can briefly expose about:blank. Never navigate a foreign page.
    const deadline=Date.now()+10000;
    while(current?.id===tab&&current.status==='loading'&&(!current.url||current.url==='about:blank')&&Date.now()<deadline){
      if(stopped)throw Error('Stopped by user.');
      await sleep(300);
      await checkHold();
      current=await B.tabs.get(tab);
    }
    if(current?.id!==tab||current.discarded)throw new ConnectionLost('Tab closed or discarded');
    context??=current;
    if(!sameContext(current,context))
      throw Error('Replacement tab has a different Firefox browsing context.');
    const path=checkedPath(current);
    if(!P.discoveryKind(current.url,cfg.username)&&path!=='/home')
      throw new ConnectionLost('Cleanup tab navigated away');
    await markActive(tab);
  }
  // Only navigate a background tab created by this run. The matched profile
  // remains available for subsequent operations and verification.
  let worker=null;
  async function releaseWorker(){
    if(!worker)return;
    const {id,post}=worker;
    worker=null;
    const t=await B.tabs.get(id).catch(()=>null);
    if(t&&!t.active&&sameContext(t,context)&&P.sameStatusPage(t.url,post))
      await B.tabs.remove(id).catch(()=>{});
  }
  async function openWorker(item){
    const url=postURL(item);
    if(worker){
      const t=await B.tabs.get(worker.id).catch(()=>null);
      const path=checkedPath(t);
      if(!t||t.active||t.discarded||!sameContext(t,context)||
          (!P.sameStatusPage(t.url,worker.post)&&path!=='/home'))worker=null;
    }
    if(!worker){
      const t=await B.tabs.create(tabOptions(url,context));
      if(!sameContext(t,context)||t.id===tab)throw Error('Cannot open a separate post tab in the selected context.');
      worker={id:t.id,post:item.id};
    }
    worker.post=item.id;
    await markActive(worker.id);
    await openStatus(worker.id,url);
  }
  async function connected(action,replace=false){
    for(let n=replace?1:0;n<=2;n++){
      try{
        if(n){
          const detail='Reconnecting to profile · '+n;
          trace.state('Reconnecting',summary());
          status(detail);
          await sleep(600*n);
        }
        if(n&&!graph)await releaseWorker();
        const profile=n&&!graph?await B.tabs.get(tab).catch(()=>null):null;
        await connect(n>0&&(!profile||profile.discarded||!P.discoveryKind(profile.url,cfg.username)));
        if(stopped)throw Error('Stopped by user.');
        await checkHold();
        return await action();
      }catch(e){
        if(stopped||!transportFailure(e))throw e;
        trace.write('Tab '+tab+' · '+e.message);
        if(n===2)throw Error('Could not reconnect to X. Open your profile and start again.');
      }
    }
  }
  try{
    for(const {item,prior} of queue){
      if(stopped||(!target&&attempts>=limit))break;
      await checkHold();
      const slot=P.nextSlot(log,Date.now(),pace,batchEnd);
      const end=Math.max(slot,prior?prior.at+60000:0);
      if(end>Date.now())await B.storage.local.remove('activePrune');
      await waitSlot(end,summary(true));
      if(stopped)break;
      if(prior){
        const result=await connected(async()=>{
          trace.state('Rechecking',summary());
          return checkForRetry(tab,item,context);
        });
        await checkHold();
        if(stopped)break;
        if(!result){
          if(prior.state==='requeued'){
            prior.state='uncertain';
            prior.note='No clear result on retry check.';
            await B.storage.local.set({log});
          }
          continue;
        }
        if(result.verified){
          await saveOutcome(prior,result);
          completed++;
          continue;
        }
        if(!result.present)continue;
        trace.write('Still visible on fresh check · retrying once');
      }
      if(stopped)break;
      trace.state('Running',summary(true)+(prior?' · Retrying':''));
      let nonce,approved=!each,blocked;
      await connected(async()=>{
        if(graph){
          status(`GraphQL · ${item.kind} ${attempts+1}`);
          // Read-only handshake restores the content script after a reload.
          meta=await setupGraph(tab,plan,meta);
        }else{
          status(`Opening ${item.kind} ${item.id} · ${attempts+1}`);
          await openWorker(item);
          await message(worker.id,'check',{owner:cfg.username,expectedId:item.id});
        }
        if(stopped)return;
        if(!approved){
          trace.state('Awaiting approval',summary());
          approved=confirm(`Remove ${item.kind} ${item.id}?\n\n${item.text}\n\nCancel stops the batch.`);
          if(!approved){stopped=true;return;}
        }
        trace.state('Running',summary(true));
        if(graph)return;
        await checkPostTab(worker.id,item);
        if(stopped)return;
        status(`Opening the menu and waiting for confirmation · ${item.id}`);
        const prep=await message(worker.id,'prepare',{item,owner:cfg.username,before,expectedId:item.id});
        if(prep.documentChanged)throw new ConnectionLost('Post changed before preparation');
        if(prep.blocked||prep.unavailable){blocked=prep;return;}
        if(!prep.nonce)throw Error('Missing X tab response.');
        nonce=prep.nonce;
      });
      if(blocked?.menuUnavailable){
        await checkHold();
        if(stopped)break;
        const entry={key:item.key,id:item.id,kind:item.kind,owner:cfg.username,at:Date.now(),runId,
          state:'menu-deferred',noSubmission:true,note:blocked.blocked};
        await B.storage.local.set({log:[...log,entry]});
        log.push(entry);
        selected.delete(item.key);
        trace.write(outcomeText(entry)+' · '+blocked.blocked);
        $('selectorDetails').textContent=JSON.stringify(blocked.diagnostics,null,2);
        $('selectorPanel').hidden=false;
        renderLog();
        await releaseWorker();
        continue;
      }
      if(blocked)return showBlocked(blocked);
      await checkHold();
      if(stopped)break;
      attempts++;
      let entry;
      inFlight=item.key;
      try{entry=await executeRemoval(graph?tab:worker.id,item,nonce,meta,before,context);}
      finally{inFlight=null;renderLog();}
      if(entry.notSent)return showBlocked(entry);
      if(entry.lostReply&&!stopped){
        // A failed fetch can leave the profile fully usable. Only DOM commits
        // need an isolated replacement because a dialog may still be open.
        if(graph)trace.write('Checking existing profile tab before read-only verification');
        await connected(async()=>{
          trace.state('Rechecking',summary());
          const result=await checkForRetry(tab,item,context);
          if(result)await saveOutcome(entry,result);
        },!graph);
        selected.delete(item.key);
      }
      if(entry.state==='still-present'||entry.state==='uncertain'){
        trace.write('Moved to retry queue · continuing with next item');
        if(!prior&&!entry.lostReply)queue.push({item,prior:entry});
      }else completed++;
      batchEnd=attempts%pace.batch===0?Date.now()+pause*1000:0;
      await checkHold();
    }
    const left=retryItems().length;
    const label=stopped?'Stopped':completed===count?'Completed':'Retries pending';
    const detail=summary()+' · '+left+' in retry queue';
    trace.state(label,detail);
    status(label+' · '+detail+' · '+renderProgress()+' across matching items.');
  }catch(e){await stopHold(e.message);throw e;}
  finally{await B.storage.local.remove('activePrune');await releaseWorker();}
}
function openView(kind){return task(async()=>{
  const owner=inputOwner();
  const search=kind==='search';
  const date=search&&!$('allPosts').checked?readBefore():'';
  const query='from:'+owner+(P.cutoff(date)===null?'':' until:'+date);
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
$('retryOnly').onclick=()=>task(run,{retriesOnly:true});
$('recheck').onclick=()=>task(recheck);
$('save').onclick=()=>task(save);$('refresh').onclick=()=>task(refresh,{stateful:false});$('openSearch').onclick=()=>openView('search');$('openProfile').onclick=()=>openView('profile');$('scan').onclick=()=>task(scanOne);$('scanMore').onclick=()=>task(scanMany);$('browse').onclick=()=>task(browseCollect);$('import').onclick=()=>task(importArchive);$('stop').onclick=$('stop2').onclick=()=>{stopped=true;trace.state('Stopping','Waiting for the current operation.');status('Stop requested. An in-flight action may finish.');};$('all').onclick=()=>{selected=new Set(readyRows().map(r=>r.key));$('batchScope').value='all';render();};$('none').onclick=()=>{selected.clear();$('batchScope').value='selected';render();};$('batchScope').onchange=()=>{render();};$('allPosts').onchange=syncScopeControls;$('filter').onchange=()=>{$('reviewPanel').open=true;page=0;render();};$('prev').onclick=()=>{page--;render();};$('next').onclick=()=>{page++;render();};$('run').onclick=()=>task(run);$('export').onclick=()=>{const blob=new Blob([JSON.stringify({config:cfg,inventory:view,batchScope:allBatch()?'all':'selected',selected:allBatch()?readyRows().map(r=>r.key):[...selected]},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='x-pruner-preview.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};$('ack').onclick=()=>task(async()=>{if(!confirm('Have you manually checked X and confirmed there are no account restrictions or challenges?'))return;await B.storage.local.remove('hold');hold=null;render();trace.state('Ready','Local hold cleared.');status('Local hold acknowledged.');});$('resolve').onclick=()=>task(async()=>{if(!confirm('Have you individually inspected every uncertain post? They will never be retried automatically.'))return;const d=await B.storage.local.get('log');log=d.log||[];for(const l of log)if(unresolved(l)){l.state='reviewed-no-retry';l.dismissed=true;}await B.storage.local.set({log});render();});$('clear').onclick=()=>task(async()=>{if(!confirm('Clear all discovered posts and manual thread reviews? Attempt history and hold remain.'))return;rows=[];reviewed=[];selected.clear();await persist();render();});
B.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.hold){hold=changes.hold.newValue||null;if(hold&&working){stopped=true;status('Safety hold: '+hold.reason);}}});
let refreshTimer;
function scheduleRefresh(){clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{if(!working)refresh().catch(err);},150);}
$('username').addEventListener('input',scheduleRefresh);
if(B.tabs.onUpdated)B.tabs.onUpdated.addListener((id,change,tab)=>{if(id===tabId||P.discoveryKind(change.url||tab.url,P.handle($('username').value.trim())))scheduleRefresh();});
if(B.tabs.onRemoved)B.tabs.onRemoved.addListener(id=>{if(id===tabId)scheduleRefresh();});
if(B.tabs.onActivated)B.tabs.onActivated.addListener(scheduleRefresh);
(async()=>{try{$('version').textContent=B.runtime?.getManifest?.().version||'';await reload();const settings=await B.storage.local.get(['pacing','deletionMethod']);
  // Legacy pacing saved the default DOM value even when no method was chosen.
  $('method').value=settings.deletionMethod==='dom'?'dom':'graphql';
  applyPace(settings.pacing);if(pageError(hold?.reason))hold=null;if(hold)trace.state('Stopped','Saved hold · '+hold.reason);for(const k of configs)$(k).value=cfg[k];$('allPosts').checked=cfg.allPosts===true;await refresh();render();}catch(e){err(e);}})();
