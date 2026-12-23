(function(root){
'use strict';
const id = v => typeof v === 'string' && /^\d{5,25}$/.test(v) ? v : null;
const handle = v => String(v||'').replace(/^@/,'').toLowerCase();
function statusId(value){
  const s=String(value||'').trim(); if(id(s))return s;
  try { const u=new URL(s); if(!['x.com','twitter.com','www.x.com','www.twitter.com'].includes(u.hostname))return null; return id(u.pathname.match(/\/(?:status|statuses)\/(\d+)(?:\/|$)/)?.[1]); } catch{return null;}
}
// Match only the intended account's discovery pages, never arbitrary X tabs.
function xURL(value){
  try {const u=new URL(value);return u.protocol==='https:'&&['x.com','twitter.com'].includes(u.hostname)&&!u.username&&!u.password&&!u.port?u:null;}catch{return null;}
}
function discoveryKind(value,owner){
  owner=handle(owner);if(!/^[a-z0-9_]{1,15}$/.test(owner))return null;
  const u=xURL(value);if(!u)return null;
  const path=u.pathname.toLowerCase().replace(/\/$/,'');
  if(path==='/'+owner)return 'profile';
  if(path==='/'+owner+'/with_replies')return 'replies';
  if(path==='/search'){
    const terms=(u.searchParams.get('q')||'').toLowerCase().trim().split(/\s+/);
    const authors=terms.filter(term=>/^from:/.test(term));
    if(authors.length===1&&authors[0]==='from:'+owner)return 'search';
  }
  return null;
}
function pickDiscoveryTab(tabs,owner,preferredId=null){
  const rank={profile:0,replies:1,search:2};
  const matches=tabs.filter(t=>Number.isInteger(t.id)&&discoveryKind(t.url,owner));
  const preferred=matches.find(t=>t.id===preferredId);
  return preferred||matches.sort((a,b)=>rank[discoveryKind(a.url,owner)]-rank[discoveryKind(b.url,owner)]||(b.lastAccessed||0)-(a.lastAccessed||0)||a.id-b.id)[0]||null;
}
function sameStatusPage(value,postId){
  const u=xURL(value);return !!u&&/^\/(?:[a-z0-9_]{1,15}|i\/web)\/status\/\d{5,25}\/?$/i.test(u.pathname)&&statusId(u.href)===postId;
}
function exclusionIds(text){const lines=String(text||'').split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!l.startsWith('#'));const a=lines.map(statusId);if(a.some(x=>!x))throw Error('Invalid exclusion: use exact post URLs or IDs, one per line.');return [...new Set(a)];}
function cutoff(date){
  if(date==='')return null;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))throw Error('Invalid cutoff date.');
  const t=Date.parse(date+'T00:00:00Z');if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==date)throw Error('Invalid date.');return t;}
function archiveJSON(text){const s=String(text).replace(/^\uFEFF/,'').trim();const p=s.indexOf('=');const raw=s.startsWith('[')?s:(p>=0?s.slice(p+1).trim():s);const data=JSON.parse(raw.replace(/;\s*$/,''));if(!Array.isArray(data))throw Error('Expected an X archive array.');return data;}
function exactId(v){return id(v);}
function archiveRows(data,owner){return data.map(r=>{
  const t=r.tweet||r; const wrapper=exactId(t.id_str)||exactId(t.id);if(!wrapper)return null;
  const text=String(t.full_text||t.text||'').slice(0,350);const parent=exactId(t.in_reply_to_status_id_str)||exactId(t.in_reply_to_status_id); const conv=exactId(t.conversation_id_str)||exactId(t.conversation_id);
  const refs=Array.isArray(t.referenced_tweets)?t.referenced_tweets:[];const original=exactId(t.retweeted_status_id_str)||exactId(t.retweeted_status_id)||exactId(t.retweeted_status?.id_str)||exactId(t.retweeted_status?.id)||exactId(refs.find(x=>x.type==='retweeted')?.id);
  const replyHint=Boolean(t.in_reply_to_user_id_str||t.in_reply_to_user_id||t.in_reply_to_screen_name||t.in_reply_to_status_id_str||t.in_reply_to_status_id);const repost=Boolean(original||/^RT\s+@\w+:/i.test(text)); const date=Date.parse(t.created_at||'');
  return {key:repost?'r:'+(original||wrapper):'p:'+wrapper,id:repost?original:wrapper,wrapper,kind:repost?'repost':'post',date:Number.isFinite(date)?date:null,owner:handle(owner),author:repost?null:handle(owner),parent,conv,replyHint,text,archive:true,live:false};
}).filter(Boolean);}
function mergeRows(old,rows){const m=new Map(old.map(r=>[r.key,r]));for(const r of rows){const o=m.get(r.key);if(!o){m.set(r.key,r);continue;}if(o.owner!==r.owner)throw Error('Inventory contains a different account. Reset first.');const a=r.archive?r:o.archive?o:null;const l=r.live?r:o.live?o:null;const newer=o.kind==='repost'&&o.archive&&r.archive&&Number(o.date)>Number(r.date)?o:a; m.set(r.key,{...o,...r,...(newer?.archive?{wrapper:newer.wrapper,parent:newer.parent,conv:newer.conv,replyHint:newer.replyHint,date:newer.date,archive:true}:{}),...(l?{live:true,author:l.author||r.author||o.author,text:l.text||r.text||o.text,liveDate:l.liveDate??l.date}:{} )});}return [...m.values()];}
function classify(rows,cfg,reviewed=[]){const owner=handle(cfg.username);if(!/^[a-z0-9_]{1,15}$/.test(owner))throw Error('Enter your X handle.');const all=cfg.allPosts===true, before=all?null:cutoff(cfg.before), ex=all?[]:exclusionIds(cfg.exclusions), yes=new Set(reviewed);
  const graph=new Map(), own=new Map();function join(a,b){if(!a||!b)return;if(!graph.has(a))graph.set(a,new Set());if(!graph.has(b))graph.set(b,new Set());graph.get(a).add(b);graph.get(b).add(a);}
  if(ex.length)for(const r of rows){if(r.kind==='post'&&r.archive){own.set(r.id,r);join(r.id,r.parent);join(r.id,r.conv);}if(r.kind==='repost'&&r.wrapper&&r.id)join(r.wrapper,r.id);}
  const protectedIds=new Set(ex), todo=[...ex];while(todo.length){for(const n of graph.get(todo.pop())||[]){if(!protectedIds.has(n)){protectedIds.add(n);todo.push(n);}}}
  // Archive reply chain is complete only if each parent is known, or an explicit
  // conversation root is present. Live-only posts need individual thread review.
  function known(r){if(!r.archive||r.kind!=='post')return false;if(r.conv)return true;let a=r;const seen=new Set();while(a.parent){if(seen.has(a.id))return false;seen.add(a.id);a=own.get(a.parent);if(!a)return false;if(a.conv)return true;}return !a.replyHint;}
  const unknownEx=ex.some(x=>!own.has(x)&&!graph.has(x));
  return rows.map(r=>{let status='eligible',reason='';if(r.owner!==owner){status='keep';reason='Different account';}
    else if([r.id,r.wrapper,r.parent,r.conv].some(x=>x&&protectedIds.has(x))){status='keep';reason='Excluded thread';}
    else if(r.kind==='repost'&&cfg.reposts!=='all'){status='keep';reason='Reposts disabled';}
    else if(before!==null&&r.kind==='post'&&(!Number.isFinite(r.date)||r.date>=before||Number.isFinite(r.liveDate)&&r.liveDate>=before)){status='keep';reason='At/after cutoff or unknown date';}
    else if(!id(r.id)){status='review';reason='Exact post ID missing';}
    else if(ex.length&&(unknownEx||!known(r))&&!yes.has(r.key)){status='review';reason='Verify outside every excluded thread';}
    return {...r,status,reason};});}
function pacing({daily,interval,batch}){
  if(![daily,interval,batch].every(n=>Number.isInteger(n)&&n>=1&&n<=86400))
    throw Error('Enter whole numbers from 1 to 86400 for all pacing fields.');
  return {daily,interval,batch};
}
function budget(log,now=Date.now(),{daily=30,interval=60}={}){const recent=log.filter(x=>x.at>now-86400000);return {remaining:Math.max(0,daily-recent.length),wait:Math.max(0,interval*1000-(now-Math.max(0,...recent.map(x=>x.at)))),pending:log.some(x=>x.state==='pending'||x.state==='uncertain')};}
const api={id,handle,statusId,xURL,discoveryKind,pickDiscoveryTab,sameStatusPage,exclusionIds,cutoff,archiveJSON,archiveRows,mergeRows,classify,budget,pacing};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.Pruner=api;
})(globalThis);
