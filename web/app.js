'use strict';
const $=id=>document.getElementById(id);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
let en=!navigator.language.startsWith('zh');
const t=(zh,english)=>en?english:zh;
const labels={
  changes:['要求修改','Changes requested'],thread:['待回讨论','Review thread'],comment:['查看留言','New activity'],
  ci:['检查失败','Checks failed'],conflict:['合并冲突','Merge conflict'],approved:['已批准','Approved'],
  waiting:['等待中','Waiting'],draft:['草稿','Draft'],focus:['待跟进','Attention'],all:['全部','All']
};
const label=k=>t(...labels[k]);
const paths={
  changes:'M4 16 16 4l4 4L8 20H4zM13 7l4 4',comment:'M4 5h16v12H9l-5 4zM8 10h8m-8 3h5',
  thread:'M4 4h14v10H8l-4 3zM11 18h5l4 3V9',ci:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9 9l6 6m0-6-6 6',
  approved:'m4 13 5 5L20 6',conflict:'M12 4 2 20h20zM12 10v4m0 3v.1',draft:'M5 3h10l4 4v14H5zM9 12h6m-6 4h6',
  waiting:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v6l4 2'
};
let data,byRef,selected='',filter='focus',visible=[],refreshing=false,notify=false;
const reports=new Map(),batch=8;
let busyReport='';
const mobile=matchMedia('(max-width:760px)');
function icon(k){return '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[k]+'"/></svg>'}
const stamp=(s)=>new Date(s).toLocaleString(en?'en-GB':'zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const focus=p=>!['draft','approved','waiting'].includes(p);
function status(k){return `<span class="status" data-tone="${k}">${icon(k)}${label(k)}</span>`}
function url(s){
  try{const u=new URL(s);return u.origin==='https://github.com'&&!u.username&&!u.password?escape(u.href):'#'}catch{return '#'}
}
function link(text,to,main=false){
  return `<a target="_blank" rel="noreferrer noopener" class="${main?'mainlink':''}" href="${url(to)}">${escape(text)}</a>`;
}
function locale(){
  document.documentElement.lang=en?'en':'zh-CN';
  document.title='PING · '+t('PR 收件箱','PR inbox');
  document.querySelector('h1').textContent=t('PR 收件箱','PR inbox');
  $('query').placeholder=t('搜索仓库、标题或编号','Find a repo, title or number');
  $('query').setAttribute('aria-label',$('query').placeholder);
  $('lang').textContent=t('EN','中文');
  $('refresh').querySelector('span').textContent=t('刷新','Refresh');
  $('refresh').setAttribute('aria-label',t('刷新','Refresh'));
  $('alerts').textContent=notify?t('关闭提醒','Mute'):t('开启提醒','Notify');
  $('alerts').setAttribute('aria-pressed',String(notify));
  $('setup').querySelector('span').textContent=$('setup').title=t('设置','Settings');
  $('setup').setAttribute('aria-label',$('setup').title);
  $('privacy').textContent=t('按组计数 · GitHub 只读 · 每 5 分钟更新','Grouped counts · Read-only GitHub · Every 5 minutes');
  render();
}
function matches(g,k){
  if(k==='focus')return focus(g.priority);
  if(k==='waiting')return !focus(g.priority);
  if(k==='ci')return g.refs.some(ref=>byRef.get(ref).signals.includes('ci'));
  return true;
}
function render(){
  for(const b of document.querySelectorAll('[data-filter]')){
    const k=b.dataset.filter;
    b.setAttribute('aria-pressed',String(k===filter));
    const count=data?.groups.filter(g=>matches(g,k)).length;
    b.innerHTML=label(k)+(data?'<small>'+count+t(' 组',count===1?' group':' groups')+'</small>':'');
  }
  if(!data){
    $('list').innerHTML='<div class="empty">'+t('正在通过 GitHub CLI 读取 PR…','Checking GitHub CLI…')+'</div>';return;
  }
  $('list').setAttribute('aria-busy','false');
  $('account').textContent='@'+data.login;
  $('summary').textContent=t(`${data.repositories} 个仓库，${data.received} 条开放的 PR，${data.attention} 组待跟进`,
    `${data.repositories} repositories · ${data.received} open PRs · ${data.attention} groups to check`);
  $('stamp').textContent=t('更新于 ','Updated ')+stamp(data.at);
  const needle=$('query').value.trim().toLowerCase();
  visible=data.groups.filter(g=>matches(g,filter)&&(!needle||g.refs.some(ref=>
    (ref+' '+byRef.get(ref).title+' '+g.checks.join(' ')).toLowerCase().includes(needle))));
  if(!visible.some(g=>g.id===selected)){
    selected=visible[0]?.id||'';$('panes').classList.remove('reading');
  }
  $('list').innerHTML=visible.map((g,i)=>{
    const r=byRef.get(g.refs[0]),n=g.refs.length;
    const heading=n>1?t(n+' 条 PR 的检查项相同',n+' PRs with matching checks'):r.title;
    return `<button class="entry" data-row="${i}" aria-current="${selected===g.id}" title="${escape(heading)}">
      <span class="repo"><span class="cut">${escape(n>1?r.repo:r.ref)}</span><time>${stamp(r.updatedAt)}</time></span>
      <strong class="cut">${escape(heading)}</strong>${status(g.priority)}</button>`;
  }).join('')||`<div class="empty"><strong>${needle?t('没有找到匹配项','No matches'):t('这一组暂时为空','Nothing here yet')}</strong>${t('切换到「全部」或换个关键词。','Try All or change the search.')}</div>`;
  detail();
}
function analysis(rows){
  if(!rows.every(x=>x.signals.includes('ci')))return '';
  const parts=rows.filter((_,i)=>i%batch===0).map((x,i)=>{
    const result=reports.get(x.ref),counts=result?.counts,n=Math.min(rows.length-i*batch,batch);
    const loading=busyReport===x.ref;
    const range=rows.length>batch?' · '+(i*batch+1)+'–'+(i*batch+n):'';
    const text=loading?t('正在核对…','Comparing…'):result?t('重新核对','Recheck'):t('分析失败原因','Investigate checks');
    let summary='';
    if(counts){
      const {failedChecks:f,incidents:c,deployments:d}=counts;
      summary=d&&d===c?t(`${f} 个失败项对应 ${d} 次部署`,`${f} failed checks across ${d} deployments`):
        f?t(`${n} 条 PR · ${f} 个失败项，见下方`,`${n} PRs · ${f} failed checks below`):
        t('暂未找到失败项，请刷新收件箱。','No failures found. Refresh the inbox.');
      if(result.partial)summary+=t(' · 部分证据不可用',' · Some evidence is unavailable');
    }else if(result?.error)summary=t('无法核对，请刷新收件箱后重试。','Could not compare. Refresh the inbox and retry.');
    return `<div class="diagnose"><button type="button" class="smallbutton" data-triage="${i}" ${busyReport?'disabled':''}>${text}${range}</button>
      <span class="muted" role="status">${summary}</span></div>`;
  });
  return parts.join('');
}
function evidence(item){
  if(!item)return '';
  const baseline={passed:t('目标分支同项通过','Passing on target'),failed:t('目标分支也失败，原因待查','Also failed on target, cause unverified'),
    'same-error':t('目标分支报错相同','Matching error on target'),'different-error':t('目标分支报错不同','Different error on target'),
    unavailable:t('缺少可比的目标分支检查','No comparable target check')};
  const advice={investigate:t('核对本次改动','Inspect this change'),unknown:t('证据不足','Insufficient evidence'),
    upstream:t('先跟进上游','Check upstream first'),shared:t('一起排查','Investigate together'),deployment:t('查看部署','Review deployment')};
  return item.incidents.map(c=>{
    const dep=c.error?[c.error.subject,c.error.version].filter(Boolean).join(' '):'';
    const description=c.kind==='deployment'?c.provider+' · '+c.checks.length+t(' 个检查',' checks'):
      [c.step,dep||c.checks[0]].filter(Boolean).join(' · ');
    const peers=c.peers?.length?t('相同报错见 ','Same error on ')+c.peers.map(p=>'#'+p.split('#')[1]).join(', '):'';
    const candidate=(c.candidates??[]).map(p=>link(t('候选修复 ','Possible fix ')+'#'+p.ref.split('#')[1],p.url)).join(' · ');
    const reason=c.kind==='actions'?baseline[c.baseline]:'';
    const details=[reason,peers].filter(Boolean).join(' · ');
    const target=c.baseUrl?' · '+link(t('对照结果','Target result'),c.baseUrl):'';
    // Only open external deployment consoles that the parser recognizes.
    const deploy=c.kind==='deployment'&&/^https:\/\/(app\.netlify\.com|vercel\.com)\/[\w/-]+$/.test(c.url);
    const jump=deploy?`<a target="_blank" rel="noreferrer noopener" href="${escape(c.url)}">${t('部署详情','Deployment')}</a>`:
      link(t('检查详情','Check details'),c.url);
    return `<div class="evidence"><strong>${advice[c.advice]}</strong> · ${escape(description)}
      ${details?'<div class="muted">'+escape(details)+'</div>':''}
      <div>${jump}${target}${candidate?' · '+candidate:''}</div></div>`;
  }).join('');
}
function triageRequest(rows,i){
  const group=rows.slice(Math.floor(i/batch)*batch,(Math.floor(i/batch)+1)*batch);
  return {name:'ping_triage',arguments:{pr:rows[i].ref,expectedHead:rows[i].head,
    compare:group.filter(r=>r!==rows[i]).map(r=>r.ref),...(rows[i].private?{includePrivate:true}:{})}};
}
function detail(){
  const group=visible.find(g=>g.id===selected);
  if(!group){$('detail').innerHTML='';return}
  const rows=group.refs.map(ref=>byRef.get(ref)),r=rows[0];
  const many=rows.length>1;
  const hint={
    ci:t('按需比对目标分支与失败日志。相同的检查名可能对应不同的错误。','Compare logs and target checks on demand. Matching names may have different causes.'),
    changes:t('先看评审指出的改动，再核对当前提交。','Review the requested changes against the latest commit.'),
    comment:t('主讨论最后一条非机器人留言来自其他账号，可能已处理。','Another account left the last non-bot comment. It may already be handled.'),
    thread:t('有未解决的行内讨论，先查看对应的代码位置。','Open the unresolved conversation to see the code.'),
    conflict:t('当前分支存在合并冲突。','This branch has merge conflicts.')
  }[group.priority];
  const checks=group.checks.length?`<details ${group.checks.length===1?'open':''}><summary>${t('失败的检查','Failed checks')} · ${group.checks.length}</summary><ul>${group.checks.map(name=>'<li>'+escape(name)+'</li>').join('')}</ul></details>`:'';
  $('detail').innerHTML=`<button id="back" class="smallbutton">${t('返回列表','Back to inbox')}</button>
    <div class="detailtop">${status(group.priority)}<span>${escape(many?r.repo:r.ref)}</span></div>
    <h2>${many?t(rows.length+' 条 PR 共用这组检查',rows.length+' PRs share these checks'):escape(r.title)}</h2>
    ${hint?'<p class="muted">'+hint+'</p>':''}${analysis(rows)}${checks}
    ${rows.map((x,i)=>`<div class="member">${many?'<div class="repo">'+escape(x.ref)+'</div><strong>'+escape(x.title)+'</strong>':''}
      <div class="muted">${t('提交 ','Commit ')}${escape(x.head.slice(0,8))} · ${t('未解决讨论 ','Open threads ')}${x.threadCount}${x.threadTruncated?'+':''}${x.botLast?t(' · 最新为机器人留言',' · Last comment by a bot'):''}</div>
      ${evidence(reports.get(rows[Math.floor(i/batch)*batch].ref)?.items?.find(entry=>entry.ref===x.ref&&entry.head===x.head))}
      <div class="actions">
      ${link(x.activityUrl===x.url?t('打开 PR','Open PR'):group.priority==='ci'?t('查看检查','View checks'):t('定位讨论','Discussion'),x.activityUrl,true)}
      ${x.activityUrl!==x.url?link(t('打开 PR','Open PR'),x.url):''}
      ${x.signals.includes('ci')&&group.priority!=='ci'?link(t('检查失败','Checks failed'),x.url+'/checks'):''}
      <button data-copy="${i}">${t('复制交接指令','Copy handoff')}</button></div></div>`).join('')}`;
  $('back').onclick=()=>{$('panes').classList.remove('reading');$('list').querySelector('[aria-current=true]')?.focus()};
  for(const b of $('detail').querySelectorAll('[data-triage]')){
    b.onclick=async()=>{
      if(busyReport)return;
      const first=rows[Number(b.dataset.triage)*batch].ref,prior=data;
      busyReport=first;detail();
      try{
        const res=await fetch('./triage?pr='+encodeURIComponent(first),{headers:{'X-Ping-Triage':'1'},cache:'no-store'});
        const report=await res.json();
        if(prior===data)reports.set(first,res.ok?report:{error:true});
      }catch{if(prior===data)reports.set(first,{error:true})}
      finally{busyReport='';detail()}
    };
  }
  for(const b of $('detail').querySelectorAll('[data-copy]')){
    b.onclick=async()=>{
      const x=rows[+b.dataset.copy];
      const text=JSON.stringify([...(x.signals.includes('ci')?[triageRequest(rows,+b.dataset.copy)]:[]),
        {name:'ping_inspect',arguments:{pr:x.ref,diff:true}},...[x.moo?.workerStatus||x.moo?.status||x.moo?.monitor,x.moo?.read].filter(Boolean)],null,2);
      try{await navigator.clipboard.writeText(text);b.textContent=t('已复制','Copied')}
      catch{const box=document.createElement('textarea');box.value=text;box.readOnly=true;b.after(box);box.select()}
    };
  }
}
function notice(text){$('notice').hidden=!text;$('notice').textContent=text}
async function refresh(){
  if(refreshing)return;
  refreshing=true;$('refresh').disabled=true;
  try{
    const res=await fetch('./inbox',{cache:'no-store'}),next=await res.json();
    if(!res.ok)throw Error(next.error?.message||String(res.status));
    const prior=new Set(data?.items.map(x=>x.ref+' '+x.updatedAt+' '+x.signals.join(',')));
    const fresh=next.items.filter(x=>focus(x.signals[0])&&!prior.has(x.ref+' '+x.updatedAt+' '+x.signals.join(',')));
    if(data&&notify&&fresh.length&&Notification.permission==='granted'){
      try{new Notification('PING',{body:t(fresh.length+' 条 PR 有新的跟进信号',fresh.length+' PRs need a look')})}catch{}
    }
    reports.clear();data=next;byRef=new Map(data.items.map(x=>[x.ref,x]));
    notice(data.warnings.length?t('部分数据未取得，已保留能读取的记录。','Partial results. Some check details are unavailable.'):'');
    render();
  }catch(e){
    if(!data){
      $('list').setAttribute('aria-busy','false');
      $('list').innerHTML='<div class="empty"><strong>'+t('还没有可用的记录。','No inbox loaded.')+'</strong><button class="smallbutton" id="open-tools">'+t('检查 GitHub CLI 设置','Check GitHub CLI settings')+'</button></div>';
      $('open-tools').onclick=()=>$('setup').click();
    }
    notice(t('刷新失败。检查 gh auth status 和网络连接，保留启动窗口，再点刷新。','Refresh failed. Keep PING running and check gh auth status and your connection. ')+String(e.message).slice(0,180));
  }finally{refreshing=false;$('refresh').disabled=false}
}
$('list').onclick=e=>{
  const row=e.target.closest('[data-row]');if(!row)return;
  selected=visible[+row.dataset.row].id;
  for(const b of $('list').children)b.setAttribute('aria-current',String(b===row));
  detail();$('detail').scrollTop=0;
  if(mobile.matches){$('panes').classList.add('reading');$('back').focus()}
};
$('query').oninput=()=>{render();$('list').scrollTop=0};
$('refresh').onclick=refresh;
$('lang').onclick=()=>{en=!en;locale()};
$('alerts').onclick=async()=>{
  if(!notify&&(!('Notification'in window)||await Notification.requestPermission()!=='granted')){
    notice(t('浏览器未开启通知，仍可在收件箱内查看。','Notifications are unavailable in this browser.'));return;
  }
  notify=!notify;locale();
};
for(const b of document.querySelectorAll('[data-filter]'))b.onclick=()=>{
  filter=b.dataset.filter;$('panes').classList.remove('reading');render();$('list').scrollTop=0;
};
document.onkeydown=e=>{
  if($('settings').open)return;
  if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&document.activeElement!==$('query')){
    e.preventDefault();$('panes').classList.remove('reading');$('query').focus();
  }
  if(e.key==='Escape'&&$('panes').classList.contains('reading'))$('back')?.click();
};
locale();refresh();setInterval(refresh,300000);
