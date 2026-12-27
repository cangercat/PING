import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {createService} from '../src/service.mjs';
import {startBoard} from '../src/local.mjs';
import {groupInbox} from '../src/inbox.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const executablePath=process.env.CHROME_PATH||['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync);
const at='2026-12-26T01:00:00Z';
const rows=Array.from({length:80},(_,i)=>{
  const repo=['orchard/launcher','spring/garden','maple/mod-tools','light/gallery','cafe/settings','pond/package'][Math.min(i,5)];
  const url='https://github.com/'+repo+'/pull/'+(100+i);
  const signal=['changes','thread','comment','ci','ci','ci','ci','conflict'][i]||'waiting';
  return {url,activityUrl:url+(signal==='ci'?'/checks':'#issuecomment-1'),repo,ref:repo+'#'+(100+i),head:(i===6?'e7223b8d':'eeb047c9').repeat(5),threadCount:i===1?2:0,
    title:['在载入整合包前检查模组目录','保留迁移前的自定义键位','Restore the previous selection on launch','Use the configured output folder','检查已选择的存档路径','Release notes for desktop','Update the docs preview','<script>bad</script> '+('abcd'.repeat(80))][i]||'Example #'+i,
    signals:[signal],failureNames:signal==='ci'?[i>=5?'Tests / PyPy':'Docs / Preview build']:[],updatedAt:at};
});
const groups=groupInbox(rows);
const data={login:'demo',items:rows,groups,received:80,repositories:6,attention:7,at,warnings:[]};
const home=await mkdtemp(join(tmpdir(),'ping-setup-'));
const service=createService({}, {home});
let inspected=0;
const server=await startBoard({...service,ping_inbox:async()=>data,ping_triage:async input=>{
  inspected++;
  const refs=[input.pr,...input.compare];
  assert.deepEqual(refs,rows.slice(5,7).map(x=>x.ref));
  assert.equal(input.includePrivate,false);
  assert.equal(input.guard.login,'demo');
  assert.deepEqual(input.guard.heads,[rows[5].head,rows[6].head]);
  return {counts:{failedChecks:2,incidents:2,deployments:0},
    items:rows.slice(5,7).map(x=>({ref:x.ref,head:x.head,incidents:[{
      kind:'actions',advice:'shared',checks:['Tests / PyPy'],baseline:'passed',step:'Install dependencies',
      error:{kind:'python-install',subject:'hypothesis',version:'6.179.0'},peers:refs.filter(ref=>ref!==x.ref),
      url:x.url+'/checks',candidates:[{ref:x.repo+'#107',url:'https://github.com/'+x.repo+'/pull/107'}]
    }]}))};
}});
const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']});
try{
 await mkdir('.qa',{recursive:true});
 const page=await browser.newPage({viewport:{width:1320,height:880},locale:'zh-CN'});
 page.setDefaultTimeout(7000);const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(server.url);await page.waitForSelector('.entry');
 assert.equal(await page.locator('.entry').count(),7);
 assert.equal((await fetch(server.url+'ping_run',{method:'POST'})).status,404);
 assert.equal((await fetch(server.url+'inbox',{headers:{origin:'https://example.invalid'}})).status,404);
 assert.equal((await fetch(new URL('/inbox',server.url))).status,404);
 const post={method:'POST',headers:{'content-type':'application/json','x-ping-settings':'1'},body:'{"action":"auto"}'};
 const origin=new URL(server.url).origin;
 assert.equal((await fetch(server.url+'settings',post)).status,404);
 assert.equal((await fetch(server.url+'settings',{...post,headers:{...post.headers,origin:'https://example.invalid'}})).status,404);
 assert.equal((await fetch(server.url+'settings',{...post,headers:{origin,'content-type':'application/json'}})).status,404);
 assert.equal((await fetch(server.url+'settings',{...post,headers:{...post.headers,origin},body:'a'.repeat(34000)})).status,413);
 assert.equal((await fetch(server.url+'ping_run',{...post,headers:{...post.headers,origin}})).status,404);
 assert.equal((await fetch(server.url+'settings',{...post,headers:{...post.headers,origin},body:'{"action":"ping_run"}'})).status,400);
 await page.screenshot({path:'.qa/inbox.png'});
 await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>window.copied=text}}));
 await page.click('#setup');await page.waitForSelector('#preferred');
 await page.selectOption('#preferred','gemini');await page.screenshot({path:'.qa/setup.png'});
 await page.click('#copy-prompt');await page.waitForFunction(()=>window.copied?.includes('ping.settings/1'));
 assert.match(await page.evaluate(()=>window.copied),/gemini/);
 const file=join(home,'node_modules','@google','gemini-cli','bundle','gemini.js');
 await mkdir(dirname(file),{recursive:true});await writeFile(file,'throw Error("must not be launched");');
 const config={format:'ping.settings/1',provider:'gemini',mode:'patch',test:'node',paths:{gemini:file}};
 await page.fill('#paste-settings',JSON.stringify({...config,paths:{gemini:'missing/path'}}));await page.click('#apply-answer');
 await page.waitForFunction(()=>document.querySelector('#setup-status').textContent.includes('paths.gemini'));
 assert(!existsSync(join(home,'settings.json')));
 await page.fill('#paste-settings','```json\n'+JSON.stringify(config)+'\n```');await page.click('#apply-answer');
 await page.waitForFunction(()=>document.querySelector('#setup-status').textContent.includes('已保存'));
 assert.deepEqual(JSON.parse(await readFile(join(home,'settings.json'))),config);
 await page.keyboard.press('Escape');await page.click('#setup');await page.waitForSelector('#preferred');
 assert.equal(await page.inputValue('#preferred'),'gemini');
 await page.click('#manual summary');assert.equal(await page.inputValue('#bin-gemini'),file);
 await page.selectOption('#test','diff');await page.click('#save-paths');
 await page.waitForFunction(()=>document.querySelector('#setup-status').textContent.includes('已保存'));
 assert.equal(JSON.parse(await readFile(join(home,'settings.json'))).test,'diff');
 await page.click('#dismiss');
 await page.click('#refresh');await page.waitForSelector('#refresh:not([disabled])');
 const analyze={headers:{'X-Ping-Triage':'1'}};
 const request=server.url+'triage?pr='+encodeURIComponent(rows[5].ref);
 assert.equal((await fetch(request)).status,404);
 assert.equal((await fetch(request,{...analyze,method:'POST'})).status,404);
 assert.equal((await fetch(request,{headers:{...analyze.headers,origin:'https://example.invalid'}})).status,404);
 assert.equal((await fetch(server.url+'triage?pr=foreign%2Frepo%231',analyze)).status,404);
 assert.equal((await fetch(server.url+'triage?pr='+encodeURIComponent(rows[0].ref),analyze)).status,404);
 assert.equal((await fetch(request+'&other=x',analyze)).status,404);
 await page.click('[data-filter=all]');assert.equal(await page.locator('.entry').count(),79);
 assert.match(await page.textContent('[data-filter=all]'),/79 组/);
 await page.locator('.entry').last().click();assert.equal(await page.evaluate(()=>scrollY),0);
 await page.click('[data-filter=ci]');await page.locator('.entry').last().click();
 assert.equal(await page.locator('.member').count(),2);
 await page.emulateMedia({colorScheme:'dark'});await page.screenshot({path:'.qa/group.png'});
 assert.equal(inspected,0);
 await page.click('[data-triage]');
 await page.waitForSelector('.evidence');
 assert.equal(await page.locator('.evidence').count(),2);assert.equal(inspected,1);
 assert.match(await page.locator('.evidence').first().innerText(),/hypothesis 6.179.0/);
 assert.equal(await page.locator('.evidence a').last().getAttribute('href'),'https://github.com/pond/package/pull/107');
 await page.setViewportSize({width:1320,height:1180});
 await page.screenshot({path:'.qa/triage-zh.png'});
 await page.click('#lang');await page.emulateMedia({colorScheme:'light'});
 await page.screenshot({path:'.qa/triage-en.png'});
 await page.click('#lang');await page.emulateMedia({colorScheme:'dark'});
 await page.setViewportSize({width:1320,height:880});
 await page.click('[data-copy="1"]');
 await page.waitForFunction(()=>window.copied?.includes('ping_triage'));
 const handoff=JSON.parse(await page.evaluate(()=>window.copied));
 assert.deepEqual(handoff[0].arguments,{pr:rows[6].ref,expectedHead:rows[6].head,compare:[rows[5].ref]});
 assert.deepEqual(handoff.map(h=>h.name),['ping_triage','ping_inspect']);
 await page.screenshot({path:'.qa/triage.png'});
 await page.setViewportSize({width:320,height:780});await page.locator('.entry').last().click();await page.click('#lang');
 assert.match(await page.locator('.evidence').first().innerText(),/Possible fix #107/);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.screenshot({path:'.qa/triage-mobile.png',fullPage:true});
 await page.click('#back');await page.click('#lang');await page.setViewportSize({width:1320,height:880});
 await page.click('[data-filter=all]');await page.fill('#query','<script>');
 assert.equal(await page.locator('.entry').count(),1);
 assert.equal(await page.locator('#detail script').count(),0);
 for(const width of [375,320]){
   await page.setViewportSize({width,height:800});await page.locator('.entry').click();
   assert(await page.locator('#detail').isVisible());
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.click('#back');assert(await page.locator('#list').isVisible());
 }
 await page.fill('#query','');await page.click('[data-filter=focus]');await page.click('#lang');
 await page.screenshot({path:'.qa/mobile.png'});
 await page.click('#setup');await page.waitForSelector('#preferred');
 assert.equal(await page.innerText('#setup-title'),'Tool settings');
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth));
 await page.screenshot({path:'.qa/setup-mobile.png'});
 await page.fill('#paste-settings','x');await page.press('#paste-settings','/');
 assert.equal(await page.inputValue('#paste-settings'),'x/');
 await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('denied')}}}));
 await page.click('#copy-prompt');await page.waitForSelector('#copy-fallback');
 assert.match(await page.inputValue('#copy-fallback'),/Help me locate/);
 await page.keyboard.press('Escape');
 await page.locator('.entry').nth(1).click();await page.screenshot({path:'.qa/mobile-detail.png',fullPage:true});
 await page.click('#back');assert(await page.locator('#list').isVisible());
 assert.equal(await page.textContent('h1'),'PR inbox');
 assert.deepEqual(errors,[]);
 console.log('PASS · read-only GitHub, 80 PRs, on-demand CI checks, handoff, theme, mobile, i18n, prompt and fallback, import, invalid path, manual setup, reload, origin and size limits');
}finally{await browser.close();server.close()}
