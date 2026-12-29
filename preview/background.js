const B = globalThis.browser || globalThis.chrome;
B.action.onClicked.addListener(async () => {
  const url = B.runtime.getURL('dashboard.html');
  const existing = (await B.tabs.query({})).find(t => t.url === url);
  if (existing) { await B.tabs.update(existing.id, {active:true}); await B.windows.update(existing.windowId,{focused:true}); }
  else await B.tabs.create({url});
});
// Persist a safety hold on restriction responses from X in the active pruning tab.
// No request modification, interception of credentials, or response bodies.
B.webRequest.onCompleted.addListener(async d => {
  if (![401,403,420,429].includes(d.statusCode) || d.tabId < 0) return;
  // A tab also loads unrelated X resources. A read limit is not a deletion limit.
  let operation='';
  if(d.statusCode===429){
    const path=new URL(d.url).pathname;
    const match=d.method==='POST'&&path.match(/^\/(?:i\/api\/)?graphql\/[^/]+\/(DeleteTweet|DeleteRetweet)\/?$/);
    if(!match)return;
    operation=' on '+match[1];
  }
  const {activePrune} = await B.storage.local.get('activePrune');
  if ((activePrune?.tabId === d.tabId || activePrune?.verifyTabId === d.tabId) && Date.now()-activePrune.started < 3600000) {
    await B.storage.local.set({hold:{at:Date.now(), reason:`X returned HTTP ${d.statusCode}${operation}. Check your account before continuing.`}});
  }
}, {urls:["https://x.com/*", "https://twitter.com/*"]});
