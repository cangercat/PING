import {spawn} from 'node:child_process';
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {executable,providers} from './programs.mjs';
export {executable,providers,tests,npmLauncher} from './programs.mjs';
export function invocation(name,mode='patch'){
  if(mode==='patch'){
    const schema=fileURLToPath(new URL('edits.schema.json',import.meta.url));
    if(name==='codex')return ['exec','--ephemeral','--ignore-user-config','--sandbox','read-only','--output-schema',schema,'-'];
    if(name==='claude')return ['-p','--no-session-persistence','--tools','Read,Glob,Grep','--output-format','text'];
    if(name==='gemini')return ['--approval-mode','plan','--prompt','Return only the requested JSON. Do not edit files.'];
  }
  switch(name){
    case 'codex':return ['exec','--ephemeral','--ignore-user-config','--sandbox','workspace-write','-'];
    case 'claude':return ['-p','--no-session-persistence','--permission-mode','acceptEdits','--tools','Read,Edit,Write,Glob,Grep','--output-format','text'];
    case 'gemini':return ['--approval-mode','auto_edit','--prompt','Follow the task on standard input. Edit the working copy only.'];
    default:throw Error('Unsupported CLI');
  }
}
export async function doctor(){
  const tools={};
  for(const name of providers){
    try{await executable(name);tools[name]={available:true}}
    catch(e){tools[name]={available:false,message:e.message}}
  }
  return tools;
}

// Separate PATH lookup from the checkout. A PR cannot choose the executable or a shell command.
export async function executeFile(command,args,{cwd,input='',timeout=600_000,raw=false}={}){
  const [program,...prefix]=await executable(command);
  cwd=await realpath(cwd);
  return new Promise((resolve,reject)=>{
    const env={...process.env,GIT_TERMINAL_PROMPT:'0',NO_COLOR:'1'};
    for(const k of ['GH_TOKEN','GITHUB_TOKEN','GH_ENTERPRISE_TOKEN','GITHUB_ENTERPRISE_TOKEN','GIT_DIR','GIT_WORK_TREE','GIT_COMMON_DIR','GIT_INDEX_FILE','GIT_ASKPASS','NODE_TEST_CONTEXT'])delete env[k];
    const child=spawn(program,[...prefix,...args],{shell:false,windowsHide:true,cwd,env,stdio:['pipe','pipe','pipe']});
    let out='',errTail='',timedOut=false,tooLarge=false;
    const timer=setTimeout(()=>{timedOut=true;child.kill()},timeout);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',d=>{
      out+=d;
      if(raw&&out.length>4*1024*1024){tooLarge=true;child.kill()}
      if(!raw&&out.length>16000)out=out.slice(-16000);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',chunk=>{errTail=(errTail+chunk).slice(-500)});
    child.stdin.on('error',()=>{});
    child.on('error',e=>{clearTimeout(timer);reject(e)});
    child.on('close',status=>{
      clearTimeout(timer);
      if(timedOut||tooLarge||status!==0){
        const err=timedOut?'timed out':tooLarge?'returned too much data':'exited with code '+status;
        const details=providers.includes(command)?errTail.split(/\r?\n/).filter(l=>/^\s*(error|fatal|warning)/i.test(l)).at(-1):null;
        return reject(Object.assign(Error(command+' '+err+'. '+(details||'Check installation, sign-in and the local workspace.')),{code:timedOut?'TIMEOUT':'PROCESS_FAILED'}));
      }
      resolve(out);
    });
    child.stdin.end(input);
  });
}
