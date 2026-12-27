'use strict';
(()=>{
  const panel=$('settings'),body=$('setup-body'),feedback=$('setup-status');
  const names={gh:'GitHub CLI',git:'Git',codex:'Codex',claude:'Claude Code',gemini:'Gemini CLI',npm:'npm',python:'Python'};
  const ai=['codex','claude','gemini'];
  const messages={
    FORMAT:['需要 ping.settings/1 格式的 JSON。','Use the ping.settings/1 format.'],
    JSON:['请粘贴完整的 JSON 对象。Windows 路径建议使用正斜杠。','Paste one JSON object. Use forward slashes on Windows.'],
    OBJECT:['请按程序名填写路径。','Enter paths by program name.'],
    PATH:['请填写对应程序的本机绝对路径，不要带命令参数。','Use an absolute local path to this program without any arguments.'],
    NOT_FOUND:['没有找到可用程序。请检查路径或重新复制提示词。','No usable program found. Check the path or copy the prompt again.'],
    ENV_OVERRIDE:['环境变量已指定路径，请先检查 PING_*_BIN。','An environment override is active. Check PING_*_BIN.'],
    CHOICE:['选项不受支持。','Unsupported option.'],
    UNKNOWN_KEY:['含有不支持的字段。请移除命令、密钥和额外内容。','Remove unknown fields, commands and secrets.'],
    SIZE:['内容过长，请只粘贴配置。','Too large. Paste only the configuration.']
  };
  let epoch=0;
  function status(text,error=false){
    feedback.textContent=text;feedback.dataset.error=String(error);
  }
  async function request(input){
    const res=await fetch('./settings',input?{method:'POST',headers:{'Content-Type':'application/json','X-Ping-Settings':'1'},body:JSON.stringify(input)}:{cache:'no-store'});
    const result=await res.json();
    if(!result.ok){
      const lines=result.issues?.map(({field,code})=>field+' · '+t(...(messages[code]||messages.JSON)));
      throw Error(lines?.join('\n')||result.error?.message||t('无法读取本机设置。','Local settings unavailable.'));
    }
    return result;
  }
  async function busy(fn){
    const active=epoch;
    status(t('正在核对本机路径…','Checking local paths…'));
    body.inert=true;
    try{await fn(()=>active===epoch)}
    catch(e){if(active===epoch)status(e.message,true)}
    finally{if(active===epoch)body.inert=false}
  }
  async function copy(value){
    const box=$('copy-fallback');
    try{
      await navigator.clipboard.writeText(value);
      box.hidden=true;
      status(t('已复制。','Copied.'));
    }catch{
      box.hidden=false;box.value=value;body.inert=false;box.focus();box.select();
      status(t('浏览器未允许复制，请手动复制选中的文字。','Copy the selected text manually.'));
    }
  }
  const select=(values,current)=>Object.entries(values).map(([key,text])=>`<option value="${key}" ${current===key?'selected':''}>${escape(text)}</option>`).join('');
  function show(result){
    const {settings,checks,mcp}=result;
    const provider=ai.find(name=>name===settings.provider&&checks[name].available)||ai.find(name=>checks[name].available)||settings.provider;
    const paths=Object.keys(names).map(key=>{
      const check=checks[key],locked=check.source==='environment';
      const hint=check.path||t('自动查找','Auto-detect');
      return `<label>${names[key]}${locked?t(' · 环境变量',' · Environment'):''}<input id="bin-${key}" data-key="${key}" type="text" autocomplete="off" spellcheck="false" ${locked?'disabled':''}
        value="${escape(settings.paths[key]||'')}" placeholder="${escape(hint)}" title="${escape(hint)}"></label>`;
    }).join('');
    body.innerHTML=`
      <div class="config-line"><label for="preferred">${t('默认修复工具','Default repair tool')}</label>
        <select id="preferred">${select(Object.fromEntries(ai.map(p=>[p,names[p]])),provider)}</select></div>
      <div id="found" class="config-row"></div>
      <p>${t('仅检查程序位置，不登录或调用模型。','Checks file locations only. No sign-in or model calls.')}</p>
      <div class="config-buttons"><button class="smallbutton primary" id="save-default">${t('保存设置','Save settings')}</button>
        <button class="link-button" id="rescan">${t('重新检测','Scan again')}</button></div>
      <section class="guide"><h3>${t('找不到路径？','Missing a path?')}</h3>
        <p>${t('把提示词交给能查看本机文件的 AI，再把它返回的 JSON 粘贴到这里。','Send the prompt to an assistant with access to this computer. Paste its JSON reply here.')}</p>
        <textarea id="paste-settings" rows="3" maxlength="16384" autocomplete="off" spellcheck="false" aria-label="${t('AI 返回的配置','Assistant configuration')}" placeholder="${t('粘贴 JSON，不要包含密码或密钥','Paste JSON without passwords or tokens')}"></textarea>
        <div class="config-buttons"><button class="smallbutton" id="copy-prompt">${t('复制提示词','Copy prompt')}</button>
          <button class="smallbutton primary" id="apply-answer">${t('校验并应用','Check and apply')}</button></div>
      </section>
      <textarea id="copy-fallback" aria-label="${t('手动复制','Copy manually')}" readonly hidden rows="5"></textarea>
      <details id="manual"><summary>${t('手动指定路径和测试方式','Paths and test options')}</summary>
        <p>${t('留空可自动查找。只用可信的本机安装。','Leave blank for auto-detection. Use trusted local installations.')}</p>
        ${paths}
        <label>${t('修复方式','Repair mode')}<select id="mode">${select({patch:t('结构化补丁','Structured patch'),edit:t('直接编辑副本','Edit the checkout')},settings.mode)}</select></label>
        <label>${t('默认验证','Default check')}<select id="test">${select({diff:t('只检查差异格式','Diff formatting only'),node:'node --test',npm:'npm test',pytest:'pytest'},settings.test)}</select></label>
        <p>${t('项目测试会运行仓库代码，请仅用于信任的项目。','Project tests execute repository code. Use trusted projects only.')}</p>
        <button id="save-paths" class="smallbutton primary">${t('保存设置','Save settings')}</button>
      </details>
      <details><summary>${t('让 AI 直接配置 PING','Let an assistant configure PING')}</summary>
        <p>${t('把安装目录里的 AI-SETUP.md 交给本机助手。支持 MCP 的客户端可合并下方配置，再调用 ping_config。','Give AI-SETUP.md to a local assistant. MCP clients can merge the generated configuration and call ping_config.')}</p>
        <button class="smallbutton" id="copy-mcp">${t('复制 MCP 配置','Copy MCP config')}</button>
      </details>`;
    function update(){
      $('found').innerHTML=['gh','git',$('preferred').value].map(p=>`<span class="${checks[p].available?'':'missing'}">${names[p]} ${checks[p].available?t('已找到','found'):t('未找到','missing')}</span>`).join('');
    }
    $('preferred').onchange=update;update();
    $('rescan').onclick=()=>load();
    $('copy-mcp').onclick=()=>copy(JSON.stringify(mcp,null,2));
    $('copy-prompt').onclick=()=>busy(async current=>{
      const answer=await request({action:'prompt',provider:$('preferred').value,language:en?'en':'zh'});
      if(current())await copy(answer.prompt);
    });
    const save=input=>busy(async current=>{
      const next=await request(input);
      if(!current())return;
      show(next);panel.scrollTop=0;
      status(next.repairAvailable?t('已保存，下一次修复会使用新设置。','Saved for the next repair.'):
        t('已保存。仍缺少 ','Saved. Still missing ')+next.missing.map(n=>names[n]).join(', ')+'.',!next.repairAvailable);
      if(next.checks.gh.available)refresh();
    });
    $('apply-answer').onclick=()=>save({action:'apply',text:$('paste-settings').value});
    $('save-default').onclick=$('save-paths').onclick=()=>{
      const changed={};
      for(const el of body.querySelectorAll('[data-key]')){
        if(!el.disabled&&el.value.trim()!==(settings.paths[el.dataset.key]||''))changed[el.dataset.key]=el.value.trim()||null;
      }
      const config={format:settings.format,mode:$('mode').value,test:$('test').value,paths:changed};
      if(checks[$('preferred').value].available||changed[$('preferred').value]||$('preferred').value!==settings.provider)config.provider=$('preferred').value;
      save({action:'apply',config});
    };
  }
  function load(){
    epoch++;
    return busy(async current=>{
      const state=await request();
      if(current()){show(state);status('')}
    });
  }
  $('dismiss').onclick=()=>panel.close();
  panel.onclose=()=>{epoch++;body.replaceChildren();feedback.textContent=''};
  $('setup').onclick=()=>{
    $('setup-title').textContent=t('工具设置','Tool settings');
    $('dismiss').setAttribute('aria-label',t('关闭','Close'));
    panel.showModal();load();
  };
})();
