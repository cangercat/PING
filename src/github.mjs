import {spawn} from 'node:child_process';
import {delimiter,dirname} from 'node:path';
import {context,executable} from './programs.mjs';

export function requireValue(condition, message, code='INVALID_INPUT'){
  if(!condition)throw Object.assign(new Error(message),{code});
}
export function cleanError(e){
  const message=String(e?.message||e||'Unknown error')
    .replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/gi,'[redacted]')
    .replace(/(authorization:\s*(?:bearer|token)\s+)\S+/ig,'$1[redacted]')
    .replace(/\x1b\[[0-9;]*m/g,'').slice(0,540);
  return {code:e?.code||'GITHUB_ERROR',message};
}
export function repoName(value){
  requireValue(typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[\w.-]{1,100}$/.test(value)&&
    !/\/\.{1,2}$/.test(value),'Expected OWNER/REPO');
  return value;
}
export function pullRef(value){
  const m=typeof value==='string'&&value.match(/^(?:https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/|([^#]+)#)([1-9]\d{0,8})\/?$/i);
  requireValue(m,'Expected OWNER/REPO#123 or a github.com pull request URL');
  const repo=repoName(m[1]||m[2]),[owner,name]=repo.split('/');
  return {repo,number:Number(m[3]),owner,name,ref:repo+'#'+m[3],url:'https://github.com/'+repo+'/pull/'+m[3]};
}

// No shell, command text, token extraction, or temporary files. Payloads go through stdin.
export async function invoke(args,input,{maxBytes=32*1024*1024,timeoutMs=60000}={}){
  const [program,...prefix]=await executable('gh').catch(e=>{
    throw Object.assign(new Error('GitHub CLI not found. Check gh in Settings, then run gh auth login.'),{code:'GH_MISSING'});
  });
  const env={...process.env,GH_HOST:'github.com',GH_PROMPT_DISABLED:'1',GH_PAGER:'cat',GH_NO_UPDATE_NOTIFIER:'1',NO_COLOR:'1'};
  if(args[0]==='repo'&&args[1]==='clone'&&(context.getStore()?.paths?.git||process.env.PING_GIT_BIN)){
    const [git]=await executable('git');
    const key=Object.keys(env).find(k=>k.toUpperCase()==='PATH')||'PATH';
    env[key]=dirname(git)+delimiter+(env[key]||'');
  }
  return new Promise((resolve,reject)=>{
    const child=spawn(program,[...prefix,...args],{windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],env});
    const chunks=[],errors=[];
    let size=0,failure;
    const stop=(message,code)=>{failure=Object.assign(new Error(message),{code});child.kill()};
    const timeout=setTimeout(()=>stop('GitHub CLI timed out. Check the PR before retrying a write.','GH_TIMEOUT'),timeoutMs);
    child.stdout.on('data',b=>{
      size+=b.length;
      if(size>maxBytes)stop('Response too large. Narrow the request.','TOO_LARGE');
      else chunks.push(b);
    });
    child.stderr.on('data',b=>{if(errors.length<4)errors.push(b)});
    child.on('error',e=>{clearTimeout(timeout);reject(e.code==='ENOENT'?
      Object.assign(new Error('GitHub CLI not found. Install gh and run gh auth login.'),{code:'GH_MISSING'}):e)});
    child.on('close',code=>{
      clearTimeout(timeout);
      if(failure)return reject(failure);
      if(code!==0)return reject(Object.assign(new Error(Buffer.concat(errors).toString('utf8').trim()||'GitHub CLI failed'),{code:'GH_ERROR'}));
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(input===undefined?undefined:JSON.stringify(input));
  });
}

export function github(exec=invoke){
  const api=async (method,path,body)=>{
    const args=['api','--hostname','github.com','--method',method,path];
    if(body!==undefined)args.push('--input','-');
    const text=await exec(args,body);
    return text.trim()?JSON.parse(text):null;
  };
  const gql=async(query,variables={})=>{
    const response=await api('POST','graphql',{query,variables});
    requireValue(response?.data&&!response.errors?.length,response?.errors?.[0]?.message||'Incomplete GraphQL response','GH_RESPONSE');
    return response.data;
  };
  return {api,gql,exec};
}
