'use strict';
// One dashboard session. No storage writes or network traffic.
function createTrace(browser,el){
  const lines=[];
  let active=false,started=0,last=0,step='',timer,viewer,serial=0,request=null;
  const version=browser.runtime?.getManifest?.().version||'dev';
  function sanitize(value){
    let text=String(value).replace(/(?:https?|moz-extension):\/\/\S+/gi,'[URL]')
      .replace(/@[a-z0-9_]+/ig,'[account]').replace(/\d{5,}/g,'[ID]');
    // Also cover a bare configured handle in browser or extension errors.
    const handle=el('username').value.trim().replace(/^@/,'');
    if(/^[a-z0-9_]{1,15}$/i.test(handle)){
      text=text.replace(new RegExp('\\b'+handle+'\\b','gi'),'[account]');
    }
    return text.replace(/[\r\n\t]+/g,' ').slice(0,450);
  }
  function screens(){
    const views=[el];
    try{if(viewer&&!viewer.closed&&viewer.document.getElementById('liveLog'))views.push(id=>viewer.document.getElementById(id));}
    catch{viewer=null;}
    return views;
  }
  function draw(updateLines=true){
    for(const get of screens()){
      const now=Date.now(),idle=Math.floor((now-last)/1000);
      get('liveStep').textContent=active?
        `${step} · ${idle}s since last event${idle>=10?' · still waiting':''}`:
        lines.length?'Finished · '+step:'Ready';
      if(!updateLines)continue;
      const out=get('liveLog');
      const follow=out.scrollHeight-out.scrollTop-out.clientHeight<30||!out.textContent;
      out.textContent=lines.join('\n');
      if(follow)out.scrollTop=out.scrollHeight;
    }
  }
  function countdown(message){
    if(!active)return;
    step=sanitize(message);last=Date.now();
    draw(false);
  }
  function write(message,source='dashboard'){
    if(!active)return;
    last=Date.now();
    step=sanitize(message);
    lines.push(`${new Date(last).toISOString().slice(11,23)} +${((last-started)/1000).toFixed(1)}s [${source}] ${step}`);
    if(lines.length>600)lines.splice(0,lines.length-600);
    draw();
  }
  function start(label){
    lines.length=0;active=true;started=Date.now();request=null;
    for(const get of screens())get('traceFeedback').textContent='';
    write(`X Pruner ${version} · ${label} · UTC`);
    if(typeof setInterval==='function')timer=setInterval(()=>draw(false),1000);
  }
  function finish(){
    if(!active)return;
    active=false;request=null;
    if(timer)clearInterval(timer);
    draw();
  }
  function beginRequest(tab,cmd){
    if(!active)return null;
    const token=`${started}-${++serial}`;
    request={tab,token,cmd};
    write(`Tab ${tab} · sending ${cmd}`);
    return token;
  }
  function endRequest(token){if(request?.token===token)request=null;}
  browser.runtime?.onMessage?.addListener((event,sender)=>{
    if(!active||!request||event?.type!=='pruner-progress'||event.token!==request.token||
      sender.tab?.id!==request.tab||sender.frameId!==0||typeof event.detail!=='string')return;
    write(event.detail,'X / '+request.cmd);
  });
  function setup(get){
    get('copyTrace').onclick=async()=>{
      try{
        await navigator.clipboard.writeText(lines.join('\n'));
        get('traceFeedback').textContent='Copied';
      }catch{
        const out=get('liveLog'),doc=out.ownerDocument;
        const range=doc.createRange();range.selectNodeContents(out);
        const selection=doc.getSelection();selection.removeAllRanges();selection.addRange(range);
        get('traceFeedback').textContent='Log selected · use Ctrl/Cmd+C';
      }
    };
  }
  setup(el);
  el('popTrace').onclick=()=>{
    if(viewer&&!viewer.closed){viewer.focus();return;}
    viewer=window.open('','_blank','popup,width=740,height=540');
    if(!viewer){el('traceFeedback').textContent='Log window blocked';return;}
    const doc=viewer.document;
    doc.title='X Pruner · Live log';
    const css=doc.createElement('link');
    css.rel='stylesheet';css.href=browser.runtime.getURL('style.css');doc.head.append(css);
    const panel=el('tracePanel').cloneNode(true);
    panel.querySelector('#popTrace').remove();
    panel.querySelector('#logPanel').open=true;
    doc.body.className='logWindow';doc.body.replaceChildren(panel);
    setup(id=>doc.getElementById(id));
    draw();
    const out=doc.getElementById('liveLog');
    out.scrollTop=out.scrollHeight;
  };
  function progress(done,total,detail){
    for(const get of screens()){
      get('progressTotal').textContent=`${done} of ${total} done · ${total-done} remaining`;
      get('progressBar').max=total||1;
      get('progressBar').value=done;
      get('progressDetail').textContent=detail;
    }
  }
  function state(label,detail){
    el('stickyState').textContent=label;
    for(const get of screens()){
      get('runState').textContent=label;
      get('runDetail').textContent=sanitize(detail);
      get('runPanel').className=label.toLowerCase().replace(/[^a-z]+/g,'-');
    }
  }
  return {state,start,finish,write,countdown,beginRequest,endRequest,progress};
}
