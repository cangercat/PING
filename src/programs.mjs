import {access,readdir,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {delimiter,join,isAbsolute,extname,basename,dirname,normalize} from 'node:path';
import {homedir} from 'node:os';
import {AsyncLocalStorage} from 'node:async_hooks';

export const context=new AsyncLocalStorage();
export const programs=['gh','git','codex','claude','gemini','npm','python'];

const packages={
  codex:['@openai/codex/bin/codex.js'],
  claude:['@anthropic-ai/claude-code/bin/claude.exe','@anthropic-ai/claude-code/cli.js'],
  gemini:['@google/gemini-cli/bundle/gemini.js','@google/gemini-cli/dist/index.js'],
  npm:['npm/bin/npm-cli.js']
};
const win=process.platform==='win32';
async function launchable(p){
  try{
    if(!isAbsolute(p)||(await stat(p)).isFile()===false)return;
    const ext=extname(p).toLowerCase();
    if(['.mjs','.js','.cjs'].includes(ext))return [process.execPath,p];
    if(win&&ext!=='.exe')return;
    await access(p,constants.X_OK);return [p];
  }catch{}
}
export async function npmLauncher(path,name){
  if(!Object.hasOwn(packages,name))return;
  for(const file of packages[name]){
    const bin=await launchable(join(path,'node_modules',file));
    if(bin)return bin;
  }
}
// A pasted answer may only point at a named local executable or a known npm entry.
// Never hand a .cmd or PowerShell shim to a command interpreter.
export function programPath(name,value){
  if(!programs.includes(name)||typeof value!=='string'||value.length>2048)return;
  const path=value.trim().replace(/^"([^"]+)"$/,'$1');
  if(!isAbsolute(path)||/^[\\/]{2}|[\x00-\x1f"<>|*?]/.test(path)||path.split(/[\\/]/).includes('..')||
    (win&&!/^[a-z]:[\\/][^:]+$/i.test(path)))return;
  const filename=basename(path).toLowerCase(),plain=win?filename.replace(/\.exe$/,''):filename;
  if(plain===name||(name==='python'&&/^python3(?:\.\d+)?$/.test(plain))||
    (win&&Object.hasOwn(packages,name)&&[name+'.cmd',name+'.ps1'].includes(filename))||
    (packages[name]||[]).some(entry=>path.replaceAll('\\','/').toLowerCase().endsWith('/node_modules/'+entry.toLowerCase())))return normalize(path);
}
export async function checkedProgram(name,value){
  const path=programPath(name,value);
  if(!path)return;
  if(win&&/\.(?:cmd|ps1)$/i.test(path)){
    if(!(await stat(path).catch(()=>null))?.isFile())return;
    return npmLauncher(dirname(path),name);
  }
  return launchable(path);
}
export async function executable(name,settings=context.getStore()){
  if(!programs.includes(name)&&name!=='node')throw Error('Unknown program');
  if(name==='node')return [process.execPath];
  const key='PING_'+name.toUpperCase()+'_BIN';
  const configured=process.env[key]||settings?.paths?.[name]||(name==='codex'?process.env.CODEX_BINARY_PATH:'');
  if(configured){
    const saved=!process.env[key]&&settings?.paths?.[name];
    const bin=saved?await checkedProgram(name,configured):await launchable(configured);
    if(bin)return bin;
    if(saved)throw Object.assign(Error('paths.'+name+' is no longer available. Update it or use automatic detection.'),{code:'PROGRAM_MISSING'});
    if(process.env[key])throw Error(key+' must be an absolute executable or Node entry point');
  }
  const paths=[...(process.env.PATH||'').split(delimiter),join(homedir(),'.local','bin')];
  if(win&&process.env.APPDATA)paths.push(join(process.env.APPDATA,'npm'));
  if(win&&process.env.ProgramFiles)paths.push(join(process.env.ProgramFiles,'Git','cmd'),join(process.env.ProgramFiles,'GitHub CLI'),join(process.env.ProgramFiles,'nodejs'));
  if(!win)paths.push('/opt/homebrew/bin','/usr/local/bin','/usr/bin');
  if(process.platform==='darwin'&&name==='codex')paths.push('/Applications/Codex.app/Contents/Resources',join(homedir(),'Applications','Codex.app','Contents','Resources'));
  for(let path of new Set(paths)){
    path=path.replace(/^"|"$/g,'');
    if(!isAbsolute(path))continue;
    const found=await launchable(join(path,name+(win?'.exe':'')))||(!win&&name==='python'&&await launchable(join(path,'python3')));
    if(found)return found;
    if(win&&Object.hasOwn(packages,name)){
      const js=await npmLauncher(path,name);
      if(js)return js;
    }
  }
  if(win&&name==='codex'&&process.env.ProgramFiles){
    const apps=join(process.env.ProgramFiles,'WindowsApps');
    const dirs=await readdir(apps).catch(()=>[]);
    for(const dir of dirs.filter(n=>/^OpenAI\.Codex_[\d.]+_[^_]+__2p2nqsd0c76g0$/i.test(n)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))){
      const found=await launchable(join(apps,dir,'app','resources','codex.exe'));
      if(found)return found;
    }
  }
  throw Object.assign(Error(name+' is unavailable. Install it or set '+key+' to its absolute path.'),{code:'PROGRAM_MISSING'});
}
export const providers=['codex','claude','gemini'];
export const tests=['diff','node','npm','pytest'];
