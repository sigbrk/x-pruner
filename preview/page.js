(()=>{
'use strict';
if(globalThis.__xPrunerInstalled)return;globalThis.__xPrunerInstalled=true;
const B=globalThis.browser||globalThis.chrome;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const qs=(sel,root=document)=>Array.from(root.querySelectorAll(sel)).filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
const one=(arr,label)=>{if(arr.length!==1)throw Error(`Expected exactly one ${label}; found ${arr.length}.`);return arr[0];};
const txt=e=>(e.innerText||e.textContent||'').trim();
const test=(s,root=document)=>qs(`[data-testid="${s}"]`,root);
function identity(){const a=one(test('AppTabBar_Profile_Link'),'signed-in profile link');const m=new URL(a.href||a.getAttribute('href'),location.origin).pathname.match(/^\/([a-z0-9_]{1,15})\/?$/i);if(!m)throw Error('Cannot identify signed-in X account.');return m[1].toLowerCase();}
async function health(owner){if(!['x.com','twitter.com'].includes(location.hostname)||!/^[a-z0-9_]{1,15}$/.test(owner))throw Error('Wrong site/account.');if(/\/(?:account\/access|i\/flow|challenge|login)(?:\/|$)/i.test(location.pathname))throw Error('Login or account challenge detected.');if(qs('iframe[src*="captcha"], iframe[src*="arkoselabs"], iframe[src*="challenge"]').length)throw Error('Challenge detected.');if(qs('[role="alert"], [role="alertdialog"], [role="dialog"], [data-testid="toast"]').some(e=>/rate limit|temporarily (?:restricted|locked|limited)|account (?:is |has been )?(?:suspended|locked)|verify (?:that )?you are human|unusual activity|try again later|something went wrong/i.test(txt(e))))throw Error('X warning or restriction detected.');const {hold}=await B.storage.local.get('hold');if(hold)throw Error(hold.reason);if(identity()!==owner)throw Error('Signed-in account does not match configuration.');}
function cardInfo(a){
  // Only the outer post's own timestamp and author, not quoted/nested posts.
  const names=test('User-Name',a).filter(e=>e.closest('article')===a);if(!names.length)return null;
  const primary=names[0];const times=qs('time[datetime]',primary).filter(t=>t.closest('article')===a);
  if(times.length!==1)return null;const time=times[0], link=time.closest('a[href]');if(!link)return null;
  const u=new URL(link.href,location.origin);if(!['x.com','twitter.com'].includes(u.hostname))return null;
  const m=u.pathname.match(/^\/([a-z0-9_]{1,15})\/status\/(\d{5,25})(?:\/|$)/i);if(!m)return null;
  const date=Date.parse(time.getAttribute('datetime'));if(!Number.isFinite(date))return null;
  const author=m[1].toLowerCase();const usernames=qs('a[href]',primary).some(x=>new URL(x.href,location.origin).pathname.toLowerCase()===`/${author}`);if(!usernames)return null;
  const postText=test('tweetText',a).filter(x=>x.closest('article')===a)[0];return {id:m[2],author,date,text:(postText?txt(postText):'').slice(0,350),a};
}
const cards=()=>test('tweet').filter(a=>a.tagName==='ARTICLE').map(cardInfo).filter(Boolean);
function scanPage(owner,reposts){const path=location.pathname.toLowerCase();const isProfile=path===`/${owner}`||path===`/${owner}/with_replies`;const query=new URLSearchParams(location.search).get('q')||'';const isSearch=path==='/search'&&query.toLowerCase().split(/\s+/).includes('from:'+owner);if(!isProfile&&!isSearch)throw Error('Open your own profile, Replies, or the configured old-post search.');const out=[];for(const c of cards()){
  const social=test('socialContext',c.a).map(txt);const isRepost=isProfile&&social.some(s=>/^you (?:reposted|retweeted)$/i.test(s))&&test('unretweet',c.a).length===1;
  if(isRepost){if(reposts==='all')out.push({key:'r:'+c.id,id:c.id,kind:'repost',date:null,owner,author:c.author,text:c.text,live:true,archive:false});continue;}
  if(c.author!==owner||social.some(s=>/reposted|retweeted/i.test(s)))continue;
  out.push({key:'p:'+c.id,id:c.id,kind:'post',date:c.date,liveDate:c.date,owner,author:c.author,text:c.text,live:true,archive:false});
}return out;}
function target(item,owner,before){const path=location.pathname.match(/\/status\/(\d+)(?:\/|$)/);if(path?.[1]!==item.id)throw Error('Unexpected post page.');const c=one(cards().filter(c=>c.id===item.id),'exact post');if(item.kind==='post'){
  if(c.author!==owner)throw Error('Post ownership mismatch.');
  // An explicit null cutoff is only sent for the user's all-posts mode.
  // Missing/invalid cutoff values never silently disable date protection.
  if(before!==null&&(!Number.isFinite(before)||!Number.isFinite(item.date)||c.date>=before||Math.abs(c.date-item.date)>=1000))throw Error('Post timestamp or cutoff mismatch.');
}if(item.kind==='repost'&&item.author&&c.author!==item.author)throw Error('Repost source author mismatch.');return c;}
async function waitFor(fn,ms=12000){const end=Date.now()+ms;let last;while(Date.now()<end){try{const v=fn();if(v)return v;}catch(e){last=e;}await sleep(250);}throw Error(last?.message||'Expected UI did not appear.');}
let prepared=null;
async function prepare(item,owner,before){prepared=null;await health(owner);const c=target(item,owner,before);if(qs('[role="dialog"], [role="menu"]').length)throw Error('Close existing menus and dialogs first.');if(item.kind==='repost'){
  one(test('unretweet',c.a),'existing repost button').click();const control=await waitFor(()=>one(test('unretweetConfirm'),'Undo repost control'));if(!/^undo (?:repost|retweet)$/i.test(txt(control)))throw Error('Unexpected repost menu action.');
}else{
  one(test('caret',c.a),'post action menu').click();const del=await waitFor(()=>one(qs('[role="menuitem"]').filter(e=>/^delete$/i.test(txt(e))),'Delete menu item'));del.click();await waitFor(()=>one(test('confirmationSheetConfirm'),'delete confirmation'));
}await health(owner);const nonce=crypto.randomUUID();prepared={nonce,item,owner,before};return {nonce};}
async function commit(nonce){const p=prepared;prepared=null;if(!p||p.nonce!==nonce)throw Error('Missing or stale confirmation.');const {item,owner,before}=p;await health(owner);const c=target(item,owner,before);
if(item.kind==='repost'){
  one(test('unretweet',c.a),'existing repost button');const b=one(test('unretweetConfirm'),'Undo repost control');if(!/^undo (?:repost|retweet)$/i.test(txt(b)))throw Error('Unexpected repost action.');b.click();await waitFor(()=>{const x=target(item,owner,before);return !test('unretweet',x.a).length&&test('retweet',x.a).length===1;});
}else{
  const b=one(test('confirmationSheetConfirm'),'delete confirmation');const d=b.closest('[role="dialog"], [role="alertdialog"]');if(!d||!/^delete$/i.test(txt(b))||!/delete (?:this |your )?(?:post|tweet)/i.test(txt(d)))throw Error('Unexpected confirmation text.');if(test('toast').some(e=>/(?:post|tweet) (?:was )?deleted/i.test(txt(e))))throw Error('Stale success toast; wait for it to disappear.');b.click();await waitFor(()=>test('toast').some(e=>/(?:your (?:post|tweet) was deleted|(?:post|tweet) deleted|successfully deleted)/i.test(txt(e))));
}await health(owner);return {verified:true};}
B.runtime.onMessage.addListener(m=>{if(!m?.pruner)return;return(async()=>{try{switch(m.cmd){case 'scan':await health(m.owner);return {rows:scanPage(m.owner,m.reposts)};case 'browseScan':if(document.visibilityState!=='visible')return {ended:true,reason:'X tab hidden'};await health(m.owner);if(document.visibilityState!=='visible')return {ended:true,reason:'X tab hidden'};return {rows:scanPage(m.owner,m.reposts)};case 'scroll':await health(m.owner);window.scrollBy(0,Math.max(300,Math.floor(innerHeight*.8)));return {};case 'check':await health(m.owner);return {};case 'prepare':return await prepare(m.item,m.owner,m.before);case 'commit':return await commit(m.nonce);default:throw Error('Unknown command.');}}catch(e){return {error:String(e.message||e)};}})();});
})();
