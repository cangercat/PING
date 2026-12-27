// Keep raw logs out of the report, clipboard and model context. A matching job
// title, exit code or generic "process failed" is not a shared error signature.
const secret=/\b(?:gh[pousr]_|github_pat_|sk-[a-z0-9]{18}|AKIA[A-Z0-9]{16})|(?:^|[^a-z])(?:password|secret|token)\s*[=:]/i;
export function label(s){
  const text=String(s??'').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
  return secret.test(text)?'[redacted]':text.slice(0,160);
}
export function signature(log){
  // Only allow a short package identifier, version or test ID in the result.
  // Ignore inline arguments, URL parameters, paths in stack traces and free text.
  const lines=log.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').split('\n');
  for(let i=lines.length-1;i>=0;i--){
    const s=lines[i].slice(0,1000).replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s+/,'').trim();
    if(secret.test(s))continue;
    const dep=s.match(/^(?:error: Distribution |ERROR: (?:No matching distribution found for |Could not find a version that satisfies the requirement ))[`'"]?([\w.-]{1,72})==(\d[\w.+-]{0,38})(?=[\s`'"]|$)/i);
    if(dep)return {kind:'python-install',subject:dep[1].toLowerCase(),version:dep[2]};
    const npm=s.match(/^npm (?:error|ERR!) notarget No matching version found for ((?:@[\w-]+\/)?[\w.-]{1,72})@(\d[\w.+-]{0,38})\.?$/i);
    if(npm)return {kind:'npm-install',subject:npm[1].toLowerCase(),version:npm[2].replace(/\.$/,'')};
    const absent=s.match(/^(?:E\s+)?ModuleNotFoundError: No module named ['"]([a-zA-Z_][\w.]{0,78})['"]/);
    if(absent)return {kind:'python-import',subject:absent[1]};
    const test=s.match(/^FAILED ((?:[\w.-]{1,50}\/){0,6}[\w.-]+\.py(?:::[\w.-]{1,72}){1,3})(?=\s|$)/);
    if(test&&test[1].length<=160&&!test[1].includes('..'))return {kind:'pytest',subject:test[1]};
  }
  return null;
}
export const failed=c=>['FAILURE','TIMED_OUT','ACTION_REQUIRED','STARTUP_FAILURE','ERROR','CANCELLED'].includes(c.conclusion??c.state);
export const title=c=>[c.checkSuite?.workflowRun?.workflow?.name,c.name??c.context].filter(Boolean).join(' / ');
export function locate(c,repo){
  // The API only receives verified GitHub job IDs. Other URLs are never
  // requested. Allow distinct checks to share a deployment only by stable ID.
  let u;
  try{u=new URL(c.detailsUrl??c.targetUrl)}catch{return null}
  if(u.protocol!=='https:'||u.port||u.username||u.password)return null;
  if(u.hostname==='github.com'){
    const m=u.pathname.match(/^\/([^/]+\/[^/]+)\/actions\/runs\/(\d{1,16})\/job\/(\d{1,16})\/?$/);
    if(!m||m[1].toLowerCase()!==repo.toLowerCase())return null;
    return {kind:'actions',run:m[2],id:m[3],url:u.origin+u.pathname};
  }
  if(u.hostname==='app.netlify.com'&&/^\/(?:sites|projects)\/[\w-]+\/deploys\/[a-f\d]{12,64}\/?$/i.test(u.pathname))
    return {kind:'deployment',provider:'Netlify',url:u.origin+u.pathname.replace(/\/$/,'')};
  if(u.hostname==='vercel.com'&&/^\/[\w-]+\/[\w-]+\/[a-zA-Z0-9]{16,64}\/?$/.test(u.pathname))
    return {kind:'deployment',provider:'Vercel',url:u.origin+u.pathname.replace(/\/$/,'')};
  return null;
}

export async function readJob(client,repo,job,sha){
  const path=`repos/${repo}/actions/jobs/${job.id}`;
  try{
    const meta=await client.api('GET',path);
    if(meta?.head_sha!==sha||String(meta.id)!==job.id||String(meta.run_id)!==job.run||meta.conclusion!=='failure')
      return {log:'mismatch'};
    const steps=meta.steps?.filter(s=>s.conclusion==='failure')??[];
    if(steps.length!==1)return {log:'ambiguous-step'};
    const step=label(steps[0].name);
    if(!step||step==='[redacted]')return {log:'ambiguous-step'};
    try{
      // Recent gh versions reject terminal escapes even on a private pipe.
      // Never forward the byte stream. Older builds do not have this flag.
      const args=['api','--hostname','github.com','--method','GET',path+'/logs'];
      const limits={maxBytes:4*1024*1024,timeoutMs:18000};
      let text;
      try{text=await client.exec([...args,'--allow-escape-sequences'],undefined,limits)}
      catch(e){
        if(!/unknown flag: --allow-escape-sequences/i.test(e.message))throw e;
        text=await client.exec(args,undefined,limits);
      }
      const error=signature(text);
      return error?{step,log:'identified',error}:{step,log:'unrecognized'};
    }catch{return {step,log:'unavailable'}}
  }catch{return {log:'unavailable'}}
}
