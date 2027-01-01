(()=>{
'use strict';
if(globalThis.__xPrunerInstalled)return;globalThis.__xPrunerInstalled=true;
const B=globalThis.browser||globalThis.chrome;
// Progress is best effort. A closed dashboard must never stall the click path.
let traceToken=null;
function report(detail){
  if(!traceToken)return;
  try{B.runtime.sendMessage({type:'pruner-progress',token:traceToken,detail}).catch(()=>{});}catch{}
}
function progress(label,ms){
  const start=Date.now();
  let next=0,last='';
  return detail=>{
    const now=Date.now();
    if(!traceToken||(detail===last&&now<next))return;
    last=detail;next=now+2000;
    report(`${label} · ${((now-start)/1000).toFixed(1)}/${ms/1000}s · ${detail}`);
  };
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const qs=(sel,root=document)=>Array.from(root.querySelectorAll(sel)).filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
const one=(arr,label)=>{if(arr.length!==1)throw Error(`Expected exactly one ${label}; found ${arr.length}.`);return arr[0];};
const txt=e=>(e.innerText||e.textContent||'').trim();
const test=(s,root=document)=>qs(`[data-testid="${s}"]`,root);
function identity(){const a=one(test('AppTabBar_Profile_Link'),'signed-in profile link');const m=new URL(a.href||a.getAttribute('href'),location.origin).pathname.match(/^\/([a-z0-9_]{1,15})\/?$/i);if(!m)throw Error('Cannot identify signed-in X account.');return m[1].toLowerCase();}
async function checkWarnings(owner){if(!['x.com','twitter.com'].includes(location.hostname)||!/^[a-z0-9_]{1,15}$/.test(owner))throw Error('Wrong site/account.');if(/\/(?:account\/access|i\/flow|challenge|login)(?:\/|$)/i.test(location.pathname))throw Error('Login or account challenge detected.');if(qs('iframe[src*="captcha"], iframe[src*="arkoselabs"], iframe[src*="challenge"]').length)throw Error('Challenge detected.');if(qs('[role="alert"], [role="alertdialog"], [role="dialog"], [data-testid="toast"]').some(e=>/rate limit|temporarily (?:restricted|locked|limited)|account (?:is |has been )?(?:suspended|locked)|verify (?:that )?you are human|unusual activity|try again later|something went wrong/i.test(txt(e))))throw Error('X warning or restriction detected.');const {hold}=await B.storage.local.get('hold');if(hold)throw Error(hold.reason); }
class ProfileNotReady extends Error {}
class DocumentChanged extends Error {}
async function health(owner,waitMs=0,verification=false){
  const deadline=Date.now()+waitMs,update=waitMs&&progress('Signed-in account',waitMs);
  do{
    await checkWarnings(owner);
    const profiles=test('AppTabBar_Profile_Link').length;
    if(update)update(`profile links=${document.querySelectorAll('[data-testid="AppTabBar_Profile_Link"]').length} visible=${profiles}`);
    if(!profiles&&verification&&Date.now()>=deadline){
      report('Profile link unavailable in verification tab · inconclusive read');
      throw new UnclearObservation('Verification profile did not load.');
    }
    if(!profiles&&Date.now()>=deadline)throw new ProfileNotReady('Expected exactly one signed-in profile link; found 0.');
    if(profiles){
      if(identity()!==owner)throw Error('Signed-in account does not match configuration.');
      return;
    }
    await sleep(250);
  }while(true);
}
// Exclude quote/embedded cards and body links, even when X renders them inside
// the outer article rather than as a nested article.
function outer(e,a){const embedded=e.closest('[data-testid="quoteTweet"], [data-testid="card.wrapper"], [role="link"]:not(a), [data-testid="tweetText"]');return e.closest('article')===a&&(!embedded||embedded===a||!a.contains(embedded));}
function permalink(link,detail=false){
  if(!link)return null;
  const u=new URL(link.href,location.origin);
  if(!['x.com','twitter.com'].includes(u.hostname))return null;
  const m=u.pathname.match(/^\/([a-z0-9_]{1,15})\/status\/(\d{5,25})(\/analytics)?\/?$/i);
  if(!m||(!detail&&m[3]))return null;
  return {author:m[1].toLowerCase(),id:m[2],via:m[3]?'analytics':'permalink'};
}
function snowflakeDate(id){if(!/^\d{15,25}$/.test(id))return null;const date=Number((BigInt(id)>>22n)+1288834974657n);return Number.isSafeInteger(date)&&date>=1288834974657&&date<=Date.now()?date:null;}
function cardInfo(a,detailId=null,stats){
  const names=test('User-Name',a).filter(e=>outer(e,a));if(!names.length)return null;
  if(stats)stats.headers++;
  const primary=names[0];const times=qs('time[datetime]',primary).filter(t=>outer(t,a));
  const profileLinks=qs('a[href]',primary).filter(e=>outer(e,a)).map(e=>new URL(e.href,location.origin)).filter(u=>['x.com','twitter.com'].includes(u.hostname));
  const ownsHeader=author=>profileLinks.some(u=>u.pathname.toLowerCase().replace(/\/$/,'')===`/${author}`);
  let post,date;
  if(detailId){
    // Detail views can have an analytics link but no linked timestamp.
    // Never rely on page position, quoted posts or an ID from the post body.
    const outerLinks=qs('a[href]',a).filter(e=>outer(e,a))
      .map(link=>({link,post:permalink(link,true)})).filter(x=>x.post);
    if(stats)stats.exactLinks+=outerLinks.filter(x=>x.post.id===detailId).length;
    if(outerLinks.some(x=>x.post.id!==detailId&&
        (ownsHeader(x.post.author)||primary.contains(x.link)))){
      if(stats)stats.conflicts++;
      return null;
    }
    const links=outerLinks.filter(({post})=>post.id===detailId&&ownsHeader(post.author));
    if(!links.length||new Set(links.map(x=>x.post.author)).size!==1)return null;
    const match=links.find(x=>qs('time[datetime]',x.link).length)||links[0];post=match.post;const time=qs('time[datetime]',match.link)[0];
    date=time?Date.parse(time.getAttribute('datetime')):null;
    if(!Number.isFinite(date))date=snowflakeDate(post.id);
  }else if(times.length===1){
    post=permalink(times[0].closest('a[href]'));date=Date.parse(times[0].getAttribute('datetime'));
    if(!post||!ownsHeader(post.author))return null;
    if(!Number.isFinite(date))date=snowflakeDate(post.id);
  }else return null;
  const postText=test('tweetText',a).filter(x=>x.closest('article')===a)[0];return {...post,date,text:(postText?txt(postText):'').slice(0,350),a};
}
function cards(detailId=null,stats){
  const articles=test('tweet').filter(a=>a.tagName==='ARTICLE');
  if(stats)stats.articles=articles.length;
  return articles.map(a=>cardInfo(a,detailId,stats)).filter(Boolean);
}
function scanPage(owner,reposts){const path=location.pathname.toLowerCase();const isProfile=path===`/${owner}`||path===`/${owner}/with_replies`;const query=new URLSearchParams(location.search).get('q')||'';const isSearch=path==='/search'&&query.toLowerCase().split(/\s+/).includes('from:'+owner);if(!isProfile&&!isSearch)throw Error('Open your own profile, Replies, or the configured post search.');const out=[];for(const c of cards()){
  const social=test('socialContext',c.a).map(txt);const isRepost=isProfile&&social.some(s=>/^you (?:reposted|retweeted)$/i.test(s))&&test('unretweet',c.a).length===1;
  if(isRepost){if(reposts==='all')out.push({key:'r:'+c.id,id:c.id,kind:'repost',date:null,owner,author:c.author,text:c.text,live:true,archive:false});continue;}
  if(c.author!==owner||social.some(s=>/reposted|retweeted/i.test(s)))continue;
  out.push({key:'p:'+c.id,id:c.id,kind:'post',date:c.date,liveDate:c.date,owner,author:c.author,text:c.text,live:true,archive:false});
}return out;}
function target(item,owner,before,stats){
  if(!onStatus(item.id))throw new DocumentChanged('Unexpected post page.');
  const matches=cards(item.id,stats).filter(c=>c.id===item.id);
  if(!matches.length)return null;const c=one(matches,'exact post');if(item.kind==='post'){
  if(c.author!==owner)throw Error('Post ownership mismatch.');
  // A blank date or the all-posts override sends an explicit null cutoff.
  // Missing/invalid cutoff values never silently disable date protection.
  if(before!==null&&(!Number.isFinite(before)||!Number.isFinite(item.date)||!Number.isFinite(c.date)||c.date>=before||Math.abs(c.date-item.date)>=1000))throw Error('Post timestamp or cutoff mismatch.');
}if(item.kind==='repost'&&item.author&&c.author!==item.author)throw Error('Repost source author mismatch.');return c;}
async function waitTarget(item,owner,before,ms=15000){
  const end=Date.now()+ms,update=progress('Finding exact post',ms);
  while(true){
    await health(owner);
    const stats={headers:0,exactLinks:0,conflicts:0};
    const c=target(item,owner,before,stats);
    if(traceToken)update(`articles=${stats.articles} headers=${stats.headers} exactLinks=${stats.exactLinks} conflicts=${stats.conflicts} carets=${test('caret').length}`);
    if(c){report('Matched exact post and author via '+c.via);return c;}
    if(Date.now()>=end)return null;
    await sleep(250);
  }
}
function requireTarget(item,owner,before){const c=target(item,owner,before);if(!c)throw Error(`Exact post ${item.id} disappeared after preparation.`);return c;}
async function waitFor(fn,ms=12000){const end=Date.now()+ms;let last;for(;;){try{const v=fn();if(v)return v;}catch(e){last=e;}if(Date.now()>=end)break;await sleep(250);}throw Error(last?.message||'Expected UI did not appear.');}
function deletionToast(){
  const success=/^(?:(?:your |the )?(?:post|tweet) (?:(?:was|has been|is) )?(?:successfully )?deleted(?: successfully)?|successfully deleted (?:your |the )?(?:post|tweet)|(?:post|tweet) deletion successful)[.!]?$/i;
  return qs('[data-testid="toast"],[role="status"],[role="alert"]').some(e=>
    !e.closest('article')&&[e,...qs('span',e)].some(n=>success.test(txt(n).replace(/\s+/g,' '))));
}
function onStatus(id){return location.pathname.match(/^\/(?:[a-z0-9_]{1,15}|i\/web)\/status\/(\d+)\/?$/i)?.[1]===id;}
function unavailableNotice(){
  const unavailable=/^(?:this (?:post|tweet) (?:is (?:unavailable|no longer available)|(?:was|has been) deleted(?: by (?:its|the) author)?)|(?:hmm[. …]* ?)?this page (?:doesn['’]t|does not) exist(?:[.!]? try searching for something else)?|(?:post|tweet) not found)[.!]?$/i;
  return qs('[data-testid="primaryColumn"] [data-testid="emptyState"], [data-testid="primaryColumn"] [data-testid="error-detail"], [data-testid="primaryColumn"] span').some(e=>
    !e.closest('article,[role="link"]')&&unavailable.test(txt(e).replace(/\s+/g,' ')));
}
function repostState(c){
  const own=name=>test(name,c.a).filter(e=>outer(e,c.a)).length;
  const active=own('unretweet'),inactive=own('retweet');
  if(active===1&&!inactive)return 'present';
  if(inactive===1&&!active)return 'removed';
  return 'unknown';
}
class UnclearObservation extends Error {}
async function observeRemoval(item,owner,fresh=false,ms=12000,sawToast=()=>false){
  // Let a background tab establish identity before timing the post observation.
  if(fresh)await health(owner,15000,true);
  const deadline=Date.now()+ms;
  const update=progress(fresh?'Read-only verification':'Checking removal',ms);
  let state='unknown',since=0;
  do{
    // Navigation can unmount the profile link immediately after the click.
    // Never treat a redirect, a blank page or a lost message as success.
    update(`samePage=${onStatus(item.id)} state=${state} successToast=${sawToast()}`);
    if(!fresh&&!onStatus(item.id)){
      await checkWarnings(owner);
      if(test('AppTabBar_Profile_Link').length!==1)return {needsVerification:true};
    }
    await health(owner,fresh?Math.min(2000,Math.max(0,deadline-Date.now())):0,fresh);
    if(!fresh&&item.kind==='post'&&(sawToast()||deletionToast())){
      return {verified:true,evidence:'X deletion confirmation'};
    }
    if(!onStatus(item.id))break;
    if(fresh||item.kind==='repost'){
      const c=target(item,owner,null);
      let observed='unknown';
      if(c)observed=item.kind==='post'?'present':repostState(c);
      else if(fresh&&item.kind==='post'&&unavailableNotice())observed='unavailable';
      if(state!==observed){state=observed;since=Date.now();}
      if(state==='removed')return {verified:true,evidence:'Repost no longer active'};
      if(state==='unavailable'&&Date.now()-since>=Math.min(ms/2,750)){
        return {verified:true,unavailable:true,evidence:'Post unavailable on its own page after the attempt'};
      }
    }
    await sleep(250);
  }while(Date.now()<deadline);
  if(!fresh)return {needsVerification:true};
  if(!onStatus(item.id))throw new UnclearObservation(`Could not verify ${item.id}. X redirected away from the post.`);
  if(state==='present'&&Date.now()-since>=Math.min(ms,2000)){
    return {present:true,evidence:item.kind==='post'?'Post still visible':'Repost still active'};
  }
  throw new UnclearObservation(`Could not verify ${item.id}. X showed no clear result.`);
}
function sheetOpen(dialog){
  // The button may be removed before the surrounding dialog finishes closing.
  return !!(dialog?.isConnected&&dialog.getClientRects().length&&
    getComputedStyle(dialog).visibility!=='hidden'&&dialog.getAttribute('aria-hidden')!=='true')||
    test('confirmationSheetConfirm').length>0;
}
async function waitForDismissal(dialog,owner){
  const deadline=Date.now()+15000;
  let closedAt=null;
  const update=progress('Waiting for popup to close',15000);
  while(true){
    await checkWarnings(owner);
    const open=sheetOpen(dialog);
    update('open='+open);
    if(open)closedAt=null;
    else if(closedAt===null)closedAt=Date.now();
    else if(Date.now()-closedAt>=500)return;
    if(Date.now()>=deadline)throw Error('Delete popup did not close. Batch paused on this post. Inspect X before using Recheck.');
    await sleep(125);
  }
}
async function clickAndObserve(button,item,owner,dialog=null){
  // Start observing before the single irreversible click. Background timers
  // can miss a brief toast between polls, particularly after a route change.
  let seen=false;
  const watcher=typeof MutationObserver==='function'&&item.kind==='post'
    ?new MutationObserver(()=>{if(!seen)seen=deletionToast();}):null;
  try{
    watcher?.observe(document.body,{childList:true,subtree:true,characterData:true});
    report(item.kind==='post'?'Clicking final Delete button':'Clicking Undo repost');
    button.click();
    report('Confirmation click dispatched');
    if(dialog)await waitForDismissal(dialog,owner);
    const result=await observeRemoval(item,owner,false,12000,()=>seen);
    if(dialog&&sheetOpen(dialog))throw Error('Delete popup reopened. Batch paused on this post.');
    report(result.verified?'Removal verified · '+result.evidence:'No conclusive signal · read-only check needed');
    return {...result,clickSent:true,closed:true};
  }finally{watcher?.disconnect();}
}
// The actual X button uses data-testid="caret" and aria-label="More".
function postScopes(article){
  const scopes=[article];
  // Detail views can place the control beside article. Only walk a few ancestors
  // while they contain this exact article and no other article.
  for(let p=article.parentElement,depth=0;p&&depth<8;depth++,p=p.parentElement){
    if(['BODY','HTML','MAIN'].includes(p.tagName)||p.getAttribute('data-testid')==='primaryColumn'||p.querySelectorAll('article').length!==1)break;
    scopes.push(p);
    if(p.getAttribute('data-testid')==='cellInnerDiv')break;
  }
  return scopes;
}
function belongsToPost(e,article){
  if(article.contains(e))return outer(e,article);
  return !e.closest('article,[data-testid="quoteTweet"],[data-testid="card.wrapper"],[data-testid="tweetText"],[role="link"]:not(a)');
}
function postActionMenus(article){
  const enabled=e=>!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&
    !e.closest('[inert],[hidden],[aria-hidden="true"]');
  const valid=e=>belongsToPost(e,article)&&enabled(e);
  const scopes=postScopes(article);
  // Prefer the actual test ID in every safe scope before accessible-name fallbacks.
  for(const root of scopes){
    // X can label the button or an element inside it. Resolve back to the
    // visible, enabled button and never escape the matched post's scope.
    const buttons=new Set(qs('button,[role="button"]',root).filter(valid));
    const byId=[...new Set(test('caret',root)
      .filter(marker=>belongsToPost(marker,article))
      .map(marker=>marker.closest('button,[role="button"]'))
      .filter(button=>buttons.has(button)))];
    if(byId.length)return byId;
  }
  for(const root of scopes){
    const buttons=qs('button,[role="button"]',root).filter(valid);
    const named=buttons.filter(e=>/^(?:more|more options|more actions|post options|tweet options)(?:[. …]*| for (?:this )?(?:post|tweet))$/i.test((e.getAttribute('aria-label')||e.getAttribute('title')||'').trim()));
    if(named.length)return named;
  }
  for(const root of scopes){
    const controls=qs('button,[role="button"]',root).filter(e=>valid(e)&&e.getAttribute('aria-haspopup')==='menu'&&!e.getAttribute('aria-label')&&!e.getAttribute('title'));
    if(controls.length)return controls;
  }
  return [];
}
function menuDiagnostics(article){
  if(!article)return [];
  const scopes=postScopes(article),root=scopes.at(-1);
  return Array.from(root.querySelectorAll('button,[role="button"],[aria-haspopup],[data-testid="caret"]')).filter(e=>belongsToPost(e,article)).slice(0,50).map(e=>({
    scope:article.contains(e)?'post':'wrapper',
    disabled:!!e.disabled||e.getAttribute('aria-disabled')==='true',
    hiddenAncestor:!!e.closest('[inert],[hidden],[aria-hidden="true"]'),
    tag:e.tagName,
    testid:e.getAttribute('data-testid'),
    label:e.getAttribute('aria-label')?.slice(0,120)||null,
    title:e.getAttribute('title')?.slice(0,120)||null,
    haspopup:e.getAttribute('aria-haspopup'),
    visible:!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'
  }));
}
function actionControls(item,c){
  return item.kind==='repost'?test('unretweet',c.a).filter(e=>outer(e,c.a)&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'):postActionMenus(c.a);
}
async function waitAction(item,owner,before,ms=8000){
  const update=progress('Finding '+(item.kind==='post'?'More menu':'repost button'),ms);
  const end=Date.now()+ms;
  let count=0,diagnostics,positioned=null;
  // Timers in hidden tabs can resume after the deadline. Always sample the
  // current DOM before deciding that a timeout has actually occurred.
  while(true){
    await health(owner);
    const c=target(item,owner,before);
    count=0;
    if(c){
      const controls=actionControls(item,c);
      count=controls.length;
      update(`usable=${count} caretsInPost=${test('caret',c.a).length}`);
      if(count===0&&positioned!==c.a){
        // Virtualized detail views may not mount the header until it is in view.
        positioned=c.a;
        c.a.scrollIntoView?.({block:'start',inline:'nearest',behavior:'instant'});
        report('Positioned exact post · waiting for its controls');
      }
      if(count===1){
        controls[0].scrollIntoView?.({block:'center',inline:'nearest',behavior:'instant'});
        await sleep(200);
        await health(owner);
        const live=target(item,owner,before);
        const current=live?actionControls(item,live):[];
        count=current.length;
        if(count===1&&current[0].isConnected!==false){
          report('Control ready · replaced after scroll='+String(current[0]!==controls[0]));
          return {control:current[0]};
        }
        update('After scroll · usable='+count);
      }
      if(item.kind==='repost'&&count===0&&test('retweet',c.a).filter(e=>outer(e,c.a)).length===1)return {unavailable:`Repost ${item.id} is no longer active; no action taken.`};
    }
    if(Date.now()>=end){
      const live=target(item,owner,before);
      diagnostics=[{stage:'post controls',tab:document.visibilityState,postFound:!!live,
        caretsInPost:live?live.a.querySelectorAll('[data-testid="caret"]').length:0,
        matched:count},...menuDiagnostics(live?.a)];
      break;
    }
    await sleep(250);
  }
  return {menuUnavailable:item.kind==='post'&&count===0,blocked:`Post ${item.id}: ${item.kind==='repost'?'undo repost':'action menu'} selector matched ${count} controls. No deletion attempted; see selector diagnostics.`,diagnostics};
}
// The final sheet is mounted outside the post article. Find its button in
// the document, then verify the surrounding dialog before allowing a click.
function confirmationState(){
  const raw=Array.from(document.querySelectorAll('[data-testid="confirmationSheetConfirm"]'));
  const visible=raw.filter(e=>e.getClientRects().length&&
    !['hidden','collapse'].includes(getComputedStyle(e).visibility)&&
    !e.closest('[hidden],[inert],[aria-hidden="true"]'));
  const diagnostics={stage:'delete confirmation',tab:document.visibilityState,
    matched:raw.length,visible:visible.length};
  if(visible.length!==1)return {diagnostics};
  const button=visible[0];
  if(button.disabled||button.getAttribute('aria-disabled')==='true'){
    return {diagnostics:{...diagnostics,disabled:true}};
  }
  const dialog=button.closest('[role="dialog"],[role="alertdialog"],[aria-modal="true"],[data-testid="confirmationSheetDialog"],dialog');
  const correctLabel=/^delete$/i.test(txt(button));
  const correctDialog=!!dialog&&/\bdelete (?:this |your )?(?:post|tweet)\s*\?/i.test(txt(dialog));
  if(!correctLabel||!correctDialog||button.closest('article')){
    return {diagnostics:{...diagnostics,correctDialog,correctLabel}};
  }
  // During opening animations the button may already have a layout box
  // while an overlay still intercepts the click.
  if(document.elementFromPoint&&button.getBoundingClientRect){
    const box=button.getBoundingClientRect();
    const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
    if(!hit||!button.contains(hit)||getComputedStyle(button).pointerEvents==='none'){
      return {diagnostics:{...diagnostics,obscured:true}};
    }
  }
  return {button,dialog,diagnostics};
}

// A background tab can suspend timers until after the deadline. React can
// also replace the control between preparation and commit. Wake on DOM changes
// and always examine the current document before deciding the wait expired.
function waitForSheet(ms,settleMs=0){
  return new Promise((resolve,reject)=>{
    let timer,observer,finished=false,previous=null,readyAt=0;
    const update=progress('Delete popup',ms);
    let end=Date.now()+ms;
    let extended=false;
    function cleanup(){
      finished=true;
      observer?.disconnect();
      if(timer!==undefined)clearTimeout(timer);
    }
    function probe(){
      if(finished)return;
      try{
        const state=confirmationState();
        const now=Date.now();
        update(Object.entries(state.diagnostics).map(([key,value])=>key+'='+value).join(' ')+' ready='+!!state.button);
        if(state.button!==previous){
          previous=state.button;
          readyAt=now+settleMs;
          // Allow a final settling interval if the browser delayed the timer.
          if(previous&&readyAt>=end&&!extended){end=readyAt+500;extended=true;}
        }
        if(state.button&&now>=readyAt){
          cleanup();
          report('Delete popup ready and stable');
          resolve(state);
        }else if(now>=end){
          cleanup();
          resolve({diagnostics:{...state.diagnostics,settling:!!state.button}});
        }
      }catch(e){cleanup();reject(e);}
    }
    function poll(){
      probe();
      if(!finished)timer=setTimeout(poll,Math.min(250,Math.max(1,end-Date.now())));
    }
    if(typeof MutationObserver==='function'){
      observer=new MutationObserver(probe);
      observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,
        attributeFilter:['role','data-testid','style','class','hidden','inert','aria-hidden','disabled','aria-disabled']});
    }
    poll();
  });
}
function sheetFailure(item,state){
  const d=state.diagnostics;
  const reason=!d.matched?'did not appear':d.visible!==1?
    'was hidden or ambiguous':d.disabled?'was disabled':d.obscured?'was covered':
    d.settling?'did not settle':d.dialogReplaced?'changed before confirmation':'did not match the Delete post dialog';
  return {blocked:`Delete confirmation for ${item.id} ${reason}. No deletion sent. See selector diagnostics.`,
    diagnostics:d};
}
// Only accept an unambiguous Delete action from the newly opened menu.
function deleteAction(){
  const menus=qs('[role="menu"]');
  const controls=menus.length===1?qs('[role="menuitem"],button,[role="button"]',menus[0]):
    qs('[role="menuitem"]').filter(e=>!e.closest('article'));
  const named=controls.filter(e=>{
    const name=(e.getAttribute('aria-label')||txt(e)).replace(/\s+/g,' ').trim();
    return /^delete(?: (?:this )?(?:post|tweet))?$/i.test(name)&&!e.disabled&&
      e.getAttribute('aria-disabled')!=='true'&&!e.closest('[hidden],[inert],[aria-hidden="true"]');
  });
  const matches=named.filter(e=>!named.some(other=>other!==e&&other.contains(e)));
  const diagnostics={stage:'Delete menu',tab:document.visibilityState,menus:menus.length,
    items:controls.length,matches:matches.length};
  return {button:menus.length<=1&&matches.length===1?matches[0]:null,diagnostics};
}
async function waitDeleteAction(item,owner,before,update){
  let state;
  for(let pass=0;pass<2;pass++){
    const end=Date.now()+12000;
    do{
      state=deleteAction();
      const d=state.diagnostics;
      update(`menus=${d.menus} items=${d.items} Delete matches=${d.matches}`);
      if(state.button){
        await health(owner);
        requireTarget(item,owner,before);
        state=deleteAction();
        if(state.button)return state;
      }
      if(Date.now()>=end)break;
      await sleep(250);
    }while(true);
    await health(owner);
    const controls=actionControls(item,requireTarget(item,owner,before));
    const overlay=qs('[role="menu"],[role="menuitem"],[role="dialog"],[role="alertdialog"],[aria-modal="true"],[data-testid="confirmationSheetConfirm"]');
    if(pass||overlay.length||controls.length!==1||controls[0].getAttribute('aria-expanded')==='true')break;
    report('Menu is closed · reopening More on the same post');
    controls[0].click();
  }
  return state;
}
let prepared=null;
async function prepare(item,owner,before){
  prepared=null;
  const c=await waitTarget(item,owner,before);
  if(!c)return {unavailable:`Post ${item.id} not found after waiting for X; no action taken.`};
  const overlays=qs('[role="dialog"],[role="alertdialog"],[role="menu"],[aria-modal="true"],[data-testid="confirmationSheetConfirm"]');
  report(`Before opening menu · visible overlays=${overlays.length} menus=${qs('[role="menu"]').length} sheets=${test('confirmationSheetConfirm').length}`);
  if(overlays.length){
    throw Error('Close existing menus and dialogs first.');
  }
  const action=await waitAction(item,owner,before);
  if(action.unavailable||action.blocked)return action;
  const current=actionControls(item,requireTarget(item,owner,before));
  if(current.length!==1||current[0].isConnected===false)throw Error('Post control changed before click.');
  report(item.kind==='post'?'Clicking More menu':'Clicking repost control');
  current[0].click();
  report(`Menu click dispatched · expanded=${current[0].getAttribute('aria-expanded')==='true'} · waiting for action`);
  const update=progress('Menu',12000);
  let dialog=null;
  if(item.kind==='repost'){
    const control=await waitFor(()=>{
      const controls=test('unretweetConfirm');
      update('Undo repost controls='+controls.length);
      return one(controls,'Undo repost control');
    });
    if(!/^undo (?:repost|retweet)$/i.test(txt(control)))throw Error('Unexpected repost menu action.');
  }else{
    const action=await waitDeleteAction(item,owner,before,update);
    if(!action.button){
      const diagnostics=action.diagnostics;
      return {menuUnavailable:true,blocked:`Delete menu unavailable · ${diagnostics.menus} menus · ${diagnostics.items} items · ${diagnostics.matches} matches`,diagnostics};
    }
    report('Clicking Delete menu item');
    action.button.click();
    report('Delete menu item clicked · waiting for confirmation popup');
    const sheet=await waitForSheet(20000,500);
    if(!sheet.button){await health(owner);return sheetFailure(item,sheet);}
    dialog=sheet.dialog;
  }
  await health(owner);
  const nonce=crypto.randomUUID();
  prepared={nonce,item,owner,before,dialog};
  return {nonce};
}
async function commit(nonce){
  const p=prepared;
  prepared=null;
  if(!p||p.nonce!==nonce)throw new DocumentChanged('Missing or stale confirmation.');
  const {item,owner,before}=p;
  if(item.kind==='repost'){
    await health(owner);
    const c=requireTarget(item,owner,before);
    one(test('unretweet',c.a).filter(e=>outer(e,c.a)),'existing repost button');
    const b=one(test('unretweetConfirm'),'Undo repost control');
    if(!/^undo (?:repost|retweet)$/i.test(txt(b)))throw Error('Unexpected repost action.');
    return clickAndObserve(b,item,owner);
  }
  report('Rechecking confirmation popup, account and target');
  const settled=await waitForSheet(4000,250);
  await health(owner);
  requireTarget(item,owner,before);
  const state=settled.button?confirmationState():settled;
  if(!state.button||state.button!==settled.button||state.dialog!==p.dialog){
    if(state.button)state.diagnostics.dialogReplaced=true;
    return {...sheetFailure(item,state),notSent:true};
  }
  if(deletionToast())throw Error('Stale success toast; wait for it to disappear.');
  return clickAndObserve(state.button,item,owner,state.dialog);
}
function clientScripts(){
  const files=[...Array.from(document.scripts,s=>s.src),
    ...performance.getEntriesByType('resource').map(r=>r.name)];
  const priority=url=>/\/main\./.test(url)?0:/\/(?:api|vendor)\./.test(url)?1:2;
  return [...new Set(files.filter(s=>/^https:\/\/abs\.twimg\.com\/responsive-web\/[\w-]+\/[\w.-]+\.js$/.test(s)))]
    .sort((a,b)=>priority(a)-priority(b)).slice(0,12);
}
function csrf(){
  const value=document.cookie.split(/;\s*/).find(c=>c.startsWith('ct0='))?.slice(4);
  if(!value||!/^\w+$/.test(value))throw Error('X session unavailable. Sign in again.');
  return value;
}
async function graphRemove({item,owner,before,meta}){
  if(location.origin!=='https://x.com'||item.owner!==owner||!/^\d{5,25}$/.test(item.id)||
      !['post','repost'].includes(item.kind))throw Error('Invalid GraphQL target.');
  const repost=item.kind==='repost';
  if(!repost&&item.author&&item.author!==owner)throw Error('Post ownership mismatch.');
  if(!repost&&before!==null&&(!Number.isFinite(before)||!Number.isFinite(item.date)||item.date>=before||
      (Number.isFinite(item.liveDate)&&item.liveDate>=before)))throw Error('GraphQL cutoff mismatch.');
  const op=repost?'DeleteRetweet':'DeleteTweet';
  const queryId=meta[op];
  if(!/^[\w-]{10,80}$/.test(queryId||'')||!/^AAAAA[\w%-]{60,240}$/.test(meta.client))
    throw Error('Invalid GraphQL metadata.');
  await health(owner);
  const variables=repost?{source_tweet_id:item.id,dark_request:false}:{tweet_id:item.id,dark_request:false};
  const headers={'content-type':'application/json',authorization:'Bearer '+meta.client,
    'x-csrf-token':csrf(),'x-twitter-active-user':'yes','x-twitter-auth-type':'OAuth2Session'};
  report('GraphQL · sending '+op);
  let response;
  try{
    response=await fetch('/i/api/graphql/'+queryId+'/'+op,{
      method:'POST',credentials:'same-origin',redirect:'error',headers,
      body:JSON.stringify({variables,queryId}),signal:AbortSignal.timeout(20000)
    });
  }catch{return {disconnected:true,error:'GraphQL response lost. Use Recheck before continuing.'};}
  report('GraphQL · HTTP '+response.status);
  if(!response.ok){
    const reset=Number(response.headers.get('x-rate-limit-reset'))*1000;
    const wait=response.status===429&&reset>Date.now()&&Number.isFinite(reset)?
      ' Reset in '+Math.ceil((reset-Date.now())/60000)+' min.':'';
    throw Error('GraphQL HTTP '+response.status+'.'+wait+' Use Recheck.');
  }
  const data=await response.json().catch(()=>null);
  if(data?.errors?.length){
    const code=Number(data.errors[0]?.code);
    const reason=[88,226,326].includes(code)?' restriction':' error';
    throw Error('GraphQL'+reason+(Number.isInteger(code)?' '+code:'')+'. Use Recheck.');
  }
  if(!data?.data)throw Error('GraphQL response missing data. Use Recheck.');
  report('GraphQL · checking actual post state separately');
  return {needsVerification:true,submitted:true};
}
B.runtime.onMessage.addListener(m=>{
  if(!m?.pruner)return;
  return (async()=>{
    if(traceToken)return {error:'X tab is already processing another command.'};
    traceToken=m.traceToken||null;
    try{
      report(`Page connected · state=${document.readyState} visibility=${document.visibilityState}`);
      if(m.expectedId&&!onStatus(m.expectedId))return {documentChanged:true};
      switch(m.cmd){
        case 'scan':
          await health(m.owner);
          return {rows:scanPage(m.owner,m.reposts)};
        case 'browseScan':
          if(document.visibilityState!=='visible')return {ended:true,reason:'X tab hidden'};
          await health(m.owner);
          if(document.visibilityState!=='visible')return {ended:true,reason:'X tab hidden'};
          return {rows:scanPage(m.owner,m.reposts)};
        case 'scroll':
          await health(m.owner);
          window.scrollBy(0,Math.max(300,Math.floor(innerHeight*.8)));
          return {};
        case 'graphSetup':
          await health(m.owner,12000);
          if(location.origin!=='https://x.com')throw Error('Open your profile on x.com.');
          csrf();
          return {urls:clientScripts()};
        case 'graphRemove':return await graphRemove(m);
        case 'check':
          await health(m.owner,12000);
          if(m.expectedId&&!onStatus(m.expectedId))return {documentChanged:true};
          report('Signed-in account matches');
          return {};
        case 'prepare':return await prepare(m.item,m.owner,m.before);
        case 'commit':return await commit(m.nonce);
        case 'verifyRemoval':return await observeRemoval(m.item,m.owner,true);
        default:throw Error('Unknown command.');
      }
    }catch(e){
      if(e instanceof UnclearObservation)return {inconclusive:true};
      if((e instanceof ProfileNotReady||e instanceof DocumentChanged)&&['check','prepare','commit','graphSetup','graphRemove'].includes(m.cmd))
        return {disconnected:true,error:e.message};
      return {error:String(e.message||e)};
    }
    finally{traceToken=null;}
  })();
});
})();
