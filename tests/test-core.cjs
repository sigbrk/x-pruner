const assert=require('node:assert/strict'),test=require('node:test'),P=require('../preview/core.js');
const cfg={username:'alice',before:'2022-01-01',reposts:'skip',exclusions:''};const old=Date.parse('2021-12-31T23:59:59Z'),boundary=Date.parse('2022-01-01T00:00:00Z');
function post(id,date=old,more={}){return {key:'p:'+id,id,kind:'post',date,owner:'alice',archive:true,live:false,...more};}
const row=(rows,config=cfg,reviewed=[])=>P.classify(rows,config,reviewed).map(x=>x.status);
test('exclusive UTC cutoff, missing dates, wrong account',()=>{assert.deepEqual(row([post('11111'),post('22222',boundary),post('33333',null),post('44444',old,{owner:'bob'})]),['eligible','keep','keep','keep']);assert.throws(()=>P.cutoff('2022-02-30'));});
test('all connected archived thread members protected even if reviewed',()=>{const a=post('11111'),b=post('22222',old,{parent:a.id}),c=post('33333',old,{parent:b.id}),d=post('44444');assert.deepEqual(row([a,b,c,d],{...cfg,exclusions:'https://x.com/alice/status/22222'},[c.key]),['keep','keep','keep','eligible']);});
test('unknown exclusion does not block unrelated posts; direct protection cannot be overridden',()=>{const a=post('11111'),b=post('22222');assert.deepEqual(row([a,b],{...cfg,exclusions:'99999'}),['eligible','eligible']);assert.deepEqual(row([a,b],{...cfg,exclusions:'99999'},[a.key]),['eligible','eligible']);assert.deepEqual(row([a],{...cfg,exclusions:'11111'},[a.key]),['keep']);});
test('incomplete chains and live-only records stay eligible unless linked',()=>{const a=post('11111'),b=post('22222',old,{parent:'99999'}),c=post('33333',old,{archive:false,live:true}),d=post('44444',old,{replyHint:true});assert.deepEqual(row([a,b,c,d],{...cfg,exclusions:'11111'}),['keep','eligible','eligible','eligible']);});
test('reposts skip by default or all regardless of date; missing ID reviewed',()=>{const r={key:'r:12345',kind:'repost',id:'12345',date:boundary,owner:'alice'},unknown={...r,key:'r:23456',id:null};assert.deepEqual(row([r,unknown]),['keep','keep']);assert.deepEqual(row([r,unknown],{...cfg,reposts:'all'}),['eligible','review']);assert.deepEqual(row([r],{...cfg,reposts:'all',exclusions:'12345'}),['keep']);});
test('archive parser treats data as JSON, preserves string IDs and reply parent',()=>{const js='window.YTD.tweets.part0 = '+JSON.stringify([{tweet:{id_str:'1234567890123456789',in_reply_to_status_id_str:'9876543210987654321',created_at:'Fri Dec 31 23:59:59 +0000 2021',full_text:'hi'}}]);const [r]=P.archiveRows(P.archiveJSON(js),'Alice');assert.equal(r.id,'1234567890123456789');assert.equal(r.parent,'9876543210987654321');assert.equal(r.date,old);assert.throws(()=>P.archiveJSON('window.YTD.tweets.part0 = evil()'));});
test('live+archive merge preserves links and checks newer live timestamp',()=>{const a=post('11111',old,{parent:'22222'}),l=post('11111',boundary,{archive:false,live:true,liveDate:boundary,parent:null});for(const merged of [P.mergeRows([a],[l]),P.mergeRows([l],[a])]){assert.equal(merged[0].parent,'22222');assert.equal(merged[0].archive,true);assert.equal(merged[0].liveDate,boundary);assert.deepEqual(row(merged),['keep']);}});
test('long IDs never parsed as numbers; invalid exclusions rejected',()=>{assert.equal(P.statusId('https://x.com/a/status/1234567890123456789?s=20'),'1234567890123456789');assert.equal(P.statusId('https://example.org/a/status/12345'),null);assert.throws(()=>P.exclusionIds('bad'));});
test('pacing, daily budget, pending hold',()=>{const now=1700000000000;const logs=Array.from({length:30},(_,i)=>({at:now-1000*i,state:'confirmed'}));assert.equal(P.budget(logs,now).remaining,0);assert.equal(P.budget(logs,now).wait,60000);assert.equal(P.budget([{at:now-90000000,state:'pending'}],now).pending,true);});
test('profile matching requires exact handle, own replies or account-scoped search',()=>{
  assert.equal(P.discoveryKind('https://x.com/ALICE/?s=20','@alice'),'profile');
  assert.equal(P.discoveryKind('https://twitter.com/alice/with_replies','alice'),'replies');
  assert.equal(P.discoveryKind('https://x.com/search?q=from%3Aalice%20until%3A2022-01-01','alice'),'search');
  for(const url of ['https://x.com/alice2','https://x.com/alice/status/12345','https://x.com/bob','https://x.com/home','https://x.com/search?q=from%3Aalice2','https://x.com/search?q=from%3Aalice%20OR%20from%3Abob','https://x.com.evil.example/alice','http://x.com/alice',undefined])assert.equal(P.discoveryKind(url,'alice'),null,url);
});
test('auto-match ignores hundreds of other tabs, prefers own profile, preserves an explicitly opened search',()=>{
  const tabs=Array.from({length:500},(_,i)=>({id:i+1,url:i%2?'https://x.com/other'+i:'https://example.com/alice'}));
  tabs.push({id:501,url:'https://x.com/alice/with_replies'},{id:502,url:'https://x.com/alice'},{id:503,url:'https://x.com/search?q=from%3Aalice'});
  assert.equal(P.pickDiscoveryTab(tabs,'alice').id,502);
  assert.equal(P.pickDiscoveryTab(tabs,'alice',503).id,503);
  assert.equal(P.pickDiscoveryTab(tabs,'alice',107).id,502);
  assert.equal(P.pickDiscoveryTab(tabs.slice(0,500),'alice'),null);
});
test('previous cleanup page must be the exact X status, not an unrelated URL',()=>{
  assert.equal(P.sameStatusPage('https://x.com/bob/status/12345','12345'),true);
  assert.equal(P.sameStatusPage('https://x.com/i/web/status/12345','12345'),true);
  for(const url of ['https://x.com/bob/status/12346','https://evil.example/bob/status/12345','https://x.com/bob/status/12345/photo/1','https://x.com/home'])assert.equal(P.sameStatusPage(url,'12345'),false);
});

test('all-posts scope removes date and thread filters, but keeps owner, ID and repost checks',()=>{
  const r={kind:'repost',key:'r:12345',id:'12345',owner:'alice',date:null};
  const all={...cfg,allPosts:true,before:'',exclusions:'11111'};
  const posts=[post('11111',boundary),post('22222',null,{archive:false,live:true}),post('33333',old,{owner:'bob'}),{...post('44444'),id:null},r];
  assert.deepEqual(row(posts,all),['eligible','eligible','keep','review','keep']);
  assert.deepEqual(row(posts,{...all,reposts:'all'}),['eligible','eligible','keep','review','eligible']);
  assert.deepEqual(row(posts,{...all,allPosts:false}),['keep','eligible','keep','review','keep']);
});

test('blank cutoff includes undated and recent posts while protecting excluded conversations',()=>{
  const posts=[post('11111'),post('22222',boundary,{parent:'11111'}),post('33333',null),post('44444',Date.now())];
  assert.equal(P.cutoff(''),null);
  assert.deepEqual(row(posts,{...cfg,before:'',exclusions:'11111'}),['keep','keep','eligible','eligible']);
  for(const value of ['2026-02-30','2026-',' ',null])assert.throws(()=>P.cutoff(value));
});

test('changing pace retains previous attempts, rolling expiration and unresolved holds',()=>{
  const now=1700000000000,pace=P.pacing({daily:2,batch:1,interval:120});
  const log=[{at:now-86400000},{at:now-30000},{at:now-50000}];
  assert.deepEqual(P.budget(log,now,pace),{remaining:0,wait:90000,pending:false});
  assert.equal(P.budget(log,now,{...pace,daily:167}).remaining,165);
  assert.ok(P.budget([...log,{at:now-86400001,state:'uncertain'}],now,pace).pending);
  for(const batch of [0,1.1,NaN,Infinity,-1])assert.throws(()=>P.pacing({...pace,batch}));
});

test('missing roots, referenced replies and repost wrappers protect only linked records',()=>{
  const rows=P.archiveRows([
    {id_str:'10001',referenced_tweets:[{type:'replied_to',id:'90001'}]},
    {id_str:'10002',in_reply_to_status_id_str:'10001'},
    {id_str:'10003',conversation_id_str:'90001'},
    {id_str:'10004',in_reply_to_status_id_str:'90002'},
    {id_str:'10005',retweeted_status_id_str:'90003'},
    {id_str:'10006',retweeted_status_id_str:'90004'}
  ],'alice');
  assert.deepEqual(row(rows,{...cfg,before:'',reposts:'all',exclusions:'10002\n10005\n99999'}),
    ['keep','keep','keep','eligible','keep','eligible']);
});

test('jitter respects hard interval, batch pause, rolling window and lowered limits',()=>{
  const now=1800000000000, pace={interval:60,daily:2};
  const log=[{at:now-20000},{at:now-120000},{at:now-240000}];
  assert.equal(P.nextSlot([],now,pace,0,1),now);
  for(const random of [0,0.25,0.5,0.75,1]){
    const offset=Math.max(0,(random*2-1)*5000);
    assert.equal(P.nextSlot(log.slice(0,1),now,pace,0,random),now+40000+offset);
    assert.equal(P.nextSlot(log,now,pace,0,random),now+86400000-120000+offset);
    assert.equal(P.nextSlot([],now,pace,now+180000,random),now+180000+offset);
  }
});

test('finish estimate includes current allowance and batch pauses',()=>{
  const pace={daily:2,interval:10,batch:2},now=1800000000000;
  assert.equal(P.scheduleDuration([{at:now-60000}],now,pace,2,90),86400000-60000);
  assert.equal(P.scheduleDuration([],now,{...pace,daily:30},3,90),100000);
});

test('new archive resolves a repost source in place without duplicating its wrapper',()=>{
  const archive=data=>P.archiveRows(data,'alice');
  const sparse=archive([{id_str:'11111',full_text:'RT @bob: hello'}]);
  const complete=archive([{id_str:'11111',retweeted_status_id_str:'22222'}]);
  const result=P.mergeArchive(sparse,complete);
  assert.equal(result.added,0);
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].key,'r:22222');
  const again=P.mergeArchive(result.rows,sparse);
  assert.equal(again.rows.length,1);
  assert.equal(again.rows[0].id,'22222');
  assert.deepEqual(row(again.rows,{...cfg,reposts:'all',exclusions:'11111'}),['keep']);
});
