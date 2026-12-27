import {mkdir,readFile,rename,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {checkedProgram,executable,programPath,programs,providers,tests} from './programs.mjs';

export const format='ping.settings/1';
const initial=()=>({format,provider:'codex',mode:'patch',test:'diff',paths:{}});
const options={provider:providers,mode:['patch','edit'],test:tests};
const isObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const file=home=>join(home,'settings.json');
const issue=(field,code)=>({field,code});
const bad=issues=>({ok:false,saved:false,issues});
const missing=(program,checks)=>!checks[program]?.available;
const maxBytes=16384;
export function parseConfig(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>maxBytes)return null;
  text=text.trim();
  const block=/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  try{return JSON.parse(block?block[1]:text)}catch{return null}
}

function merge(current,patch){
  const issues=[];
  if(!isObject(patch)||patch.format!==format)return {issues:[issue('format','FORMAT')]};
  if(Object.keys(patch).some(k=>!['format','provider','mode','test','paths'].includes(k)))issues.push(issue('config','UNKNOWN_KEY'));
  const settings={...current,paths:{...current.paths}};
  for(const [field,values] of Object.entries(options)){
    if(!Object.hasOwn(patch,field))continue;
    if(!values.includes(patch[field]))issues.push(issue(field,'CHOICE'));
    else settings[field]=patch[field];
  }
  if(Object.hasOwn(patch,'paths')){
    if(!isObject(patch.paths))issues.push(issue('paths','OBJECT'));
    else for(const [name,value] of Object.entries(patch.paths)){
      if(!programs.includes(name)){issues.push(issue('paths','UNKNOWN_KEY'));continue}
      if(value===null){delete settings.paths[name];continue}
      const path=programPath(name,value);
      if(path)settings.paths[name]=path;
      else issues.push(issue('paths.'+name,'PATH'));
    }
  }
  return {settings,issues};
}

export async function readSettings(home){
  let text;
  try{text=await readFile(file(home),'utf8')}catch(e){if(e.code==='ENOENT')return initial();throw e}
  const result=merge(initial(),parseConfig(text));
  if(result.issues.length)throw Object.assign(Error('Invalid local settings.json. Check the file or restore it from backup.'),{code:'SETTINGS_INVALID'});
  return result.settings;
}
async function writeSettings(home,settings){
  const temp=file(home)+'.'+randomUUID()+'.tmp';
  await mkdir(home,{recursive:true,mode:0o700});
  const text=JSON.stringify(settings,null,2)+'\n';
  if(Buffer.byteLength(text)>maxBytes)throw Error('Settings too large');
  await writeFile(temp,text,{mode:0o600,flag:'wx'});
  try{await rename(temp,file(home))}catch(e){await unlink(temp).catch(()=>{});throw e}
}

async function scan(settings){
  const checks=Object.fromEntries(await Promise.all(programs.map(async name=>{
    const source=process.env['PING_'+name.toUpperCase()+'_BIN']?'environment':settings.paths[name]?'saved':'auto';
    try{
      const path=(await executable(name,settings)).at(-1);
      return [name,{available:true,source,path}];
    }catch{return [name,{available:false,source}]}
  })));
  const {provider,test}=settings;
  const needed=['gh','git',provider,...(test==='npm'?['npm']:test==='pytest'?['python']:[])];
  const absent=needed.filter(name=>missing(name,checks));
  return {checks,missing:absent,inboxAvailable:checks.gh.available,repairAvailable:absent.length===0};
}

// No private filesystem paths, repository names, GitHub identity or other user data in this prompt.
function prompt(settings,state,language){
  const os={darwin:'macOS',win32:'Windows',linux:'Linux'}[process.platform]||process.platform;
  const wanted=[...new Set(['gh','git',settings.provider,...state.missing])];
  const missingList=state.missing.join(', ')||(language==='en'?'none':'无');
  const pattern=JSON.stringify({...settings,paths:{}});
  const search=process.platform==='win32'?'Get-Command -All '+wanted.join(', ')+' | Select-Object Name,Source'+
    (settings.provider==='codex'?"\nGet-AppxPackage -Name OpenAI.Codex | ForEach-Object { Join-Path $_.InstallLocation 'app/resources/codex.exe' }":''):'command -v '+wanted.join(' ');
  return language==='en'?[
    'Help me locate PING programs on this '+os+' machine. Target: '+wanted.join(', ')+'. Missing or invalid: '+missingList+'.',
    'Inspect installed files locally, read-only. Never install, log in, run a model, edit files or read secrets. Suggested lookup commands',search,
    'If you cannot inspect this computer, ask for the lookup results. Never invent a path. If a required program is missing, explain which one first.',
    'When verified, reply with just one JSON object in this format: '+pattern,
    'Fill paths with absolute paths for the missing tools, using the exact tool names as keys. Use forward slashes on Windows. Omit auto-detected entries. No commands, parameters, credentials, or extra fields.'
  ].join('\n'):[
    '请帮我在这台 '+os+' 电脑上为小叮 PING 查找 '+wanted.join('、')+'。当前缺失或路径失效的程序为 '+missingList+'。',
    '只读检查本机已安装的文件。不要安装、登录、调用模型、修改文件或读取密钥。可参考以下查询命令。',search,
    '如果看不到本机文件，请先让我提供查询结果。不要猜路径，缺少必要软件时先告诉我缺什么。',
    '确认文件存在后，只返回一个符合下面格式的 JSON 对象。'+pattern,
    '把缺失程序的名称作为 paths 的键，绝对路径作为值，Windows 路径用正斜杠。已识别的可省略。不要附带命令、参数、凭据或其他字段。'
  ].join('\n');
}
const mcp={mcpServers:{ping:{command:process.execPath,args:[fileURLToPath(new URL('../ping.mjs',import.meta.url)),'mcp']}}};
export async function configure(home,request={}){
  if(!isObject(request)||Object.keys(request).some(k=>!['action','config','text','language','provider'].includes(k)))return bad([issue('request','UNKNOWN_KEY')]);
  const {action='get',config,text,provider,language='zh'}=request;
  const editing=action==='apply'||action==='validate';
  if(!['get','prompt','validate','apply','auto'].includes(action)||!['zh','en'].includes(language)||
    (provider!==undefined&&(!providers.includes(provider)||action!=='prompt'))||
    (editing?((config===undefined)===(text===undefined)):config!==undefined||text!==undefined))return bad([issue('request','CHOICE')]);
  const current=await readSettings(home);
  let settings=current;
  if(editing){
    const patch=text===undefined?config:parseConfig(text);
    if(!patch||Buffer.byteLength(JSON.stringify(patch))>maxBytes)return bad([issue('config','JSON')]);
    const result=merge(current,patch);
    if(result.issues.length)return bad(result.issues);
    settings=result.settings;
    const errors=[];
    for(const [name,path] of Object.entries(settings.paths)){
      if(!await checkedProgram(name,path))errors.push(issue('paths.'+name,'NOT_FOUND'));
      else if(patch.paths?.[name]&&process.env['PING_'+name.toUpperCase()+'_BIN'])errors.push(issue('paths.'+name,'ENV_OVERRIDE'));
    }
    if(errors.length)return bad(errors);
  }else if(action==='prompt'&&provider)settings={...settings,provider};
  let result=await scan(settings);
  if(action==='auto'){
    const detected=[current.provider,...providers].find(name=>result.checks[name].available);
    if(!detected)return bad([issue('provider','NOT_FOUND')]);
    settings={...current,provider:detected};
    result=await scan(settings);
  }
  if(action==='prompt')return {ok:true,prompt:prompt(settings,result,language)};
  if(editing){
    const patch=config??parseConfig(text);
    if(patch.provider&&missing(settings.provider,result.checks))return bad([issue('paths.'+settings.provider,'NOT_FOUND')]);
  }
  const saved=action==='apply'||action==='auto';
  if(saved)await writeSettings(home,settings);
  return {ok:true,saved,settings,...result,mcp};
}
