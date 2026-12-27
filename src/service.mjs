import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pullRef,repoName,requireValue} from './github.mjs';
import {getInbox,inspect} from './inbox.mjs';
import {triage} from './triage.mjs';
import {run} from './actions.mjs';
import {fix} from './repair.mjs';
import {doctor} from './runners.mjs';
import {configure,readSettings} from './config.mjs';
import {context} from './programs.mjs';

function linkFile(home,pr){
  const {repo,number}=pullRef(pr);
  return join(home,'links',repo.replace('/','@').toLowerCase()+'-'+number+'.json');
}
function handoff(input){
  const keys=['job_id','thread_id','session_id'];
  const payload={};
  for(const key of keys){
    if(input[key]===undefined)continue;
    requireValue(typeof input[key]==='string'&&/^[\w:.-]{1,180}$/.test(input[key]),'Invalid MOO identifier');
    payload[key]=input[key];
  }
  requireValue(payload.job_id||payload.thread_id,'Specify job_id or thread_id');
  const job={job_id:payload.job_id,...(payload.session_id?{session_id:payload.session_id}:{})};
  return {...payload,
    ...(payload.job_id?{monitor:{name:'open_codex_monitor',arguments:job}}:{}),
    ...(payload.job_id&&payload.session_id?{status:{name:'codex_status',arguments:job}}:{}),
    ...(payload.job_id&&payload.session_id?{workerStatus:{name:'moo_status',arguments:job}}:{}),
    ...(payload.thread_id?{read:{name:'codex_read_thread',arguments:{thread_id:payload.thread_id}}}:{})};
}
async function link(home,input){
  const path=linkFile(home,input.pr);
  if(input.remove===true){
    await unlink(path).catch(e=>{if(e.code!=='ENOENT')throw e});
    return {removed:true};
  }
  const data=handoff(input);
  await mkdir(join(home,'links'),{recursive:true,mode:0o700});
  const temp=path+'.'+randomUUID()+'.tmp';
  await writeFile(temp,JSON.stringify(data),{mode:0o600,flag:'wx'});
  await rename(temp,path);
  return data;
}
async function lookup(home,pr){
  try{return handoff(JSON.parse(await readFile(linkFile(home,pr),'utf8')))}
  catch(e){if(e.code==='ENOENT')return null;return {error:'Local link unreadable'} }
}
export function createService(client,{home=process.env.PING_HOME||join(homedir(),'.ping-pr')}={}){
  const handlers={
    async ping_inbox(input={}){
      const inbox=await getInbox(client,input);
      await Promise.all(inbox.items.map(async item=>{item.moo=await lookup(home,item.ref)}));
      return inbox;
    },
    async ping_inspect(input){
      const result=await inspect(client,input);
      for(const c of result.checks){
        const prefix=pullRef(input.pr).url.split('/pull/')[0]+'/actions/runs/';
        if(c.link?.toLowerCase().startsWith(prefix.toLowerCase())){
          const id=Number(c.link.slice(prefix.length).split('/')[0]);
          if(Number.isSafeInteger(id)&&id>0)c.runId=id;
        }
      }
      result.moo=await lookup(home,input.pr);
      return result;
    },
    async ping_triage(input){
      const result=await triage(client,input,input.guard);
      await Promise.all(result.items.map(async item=>{item.moo=await lookup(home,item.ref)}));
      return result;
    },
    ping_doctor:()=>doctor(),
    ping_fix:(input,{provider,mode,test})=>fix(client,{provider,mode,test,...input}),
    ping_run:input=>run(client,input),
    async ping_create(input){
      const repo=repoName(input.repo);
      for(const k of ['base','head','title','body'])requireValue(typeof input[k]==='string'&&input[k].trim()&&input[k].length<=(k==='body'?60000:256),'Invalid '+k);
      requireValue(input.draft===undefined||typeof input.draft==='boolean','draft must be boolean');
      const {base,head,title,body,draft=false}=input;
      const result=await client.api('POST','repos/'+repo+'/pulls',{base,head,title,body,draft});
      return {ok:true,pr:repo+'#'+result.number,url:result.html_url,head:result.head?.sha};
    }
  };
  // A request keeps its initial settings even if the board saves a new profile mid-repair.
  const service={ping_link:input=>link(home,input),ping_config:input=>configure(home,input)};
  for(const [name,handler] of Object.entries(handlers))service[name]=async input=>{
    const settings=await readSettings(home);
    return context.run(settings,()=>handler(input,settings));
  };
  return service;
}
