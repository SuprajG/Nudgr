/* Nudgr v1.0 expanded regression suite. Node.js 20+; no packages or credentials.
 * From the project root: node --test tests/test_regression.cjs
 * Uses the actual extension and local Worker source with simulated Chrome APIs,
 * a deterministic clock and mocked Gemini. Does not contact any live service.
 */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const dir = path.join(__dirname, '../extension');
const MIN = 60000;
const at = (h=10,m=0,d=5) => new Date(2026,11,d,h,m).getTime();
const basePrefs = {start:'10:00',end:'20:00',dailyNudges:10,enabled:true,developerMode:false};
const baseAction = {actionType:'simple_action',notificationTeaser:'Try this',title:'First step',content:'Write one sentence.',estimatedDurationMinutes:30};
const quiet = {log(){},warn(){},error(){}};
const event = () => ({listeners:[],addListener(fn){this.listeners.push(fn);}});
function harness(prefs={}, initial={}) {
  let now=at(10,1), random=0, permission='granted', idle='active', data={onboardingComplete:true,consumerVersion:1,nudgrPrefs:{...basePrefs,...prefs},...structuredClone(initial)};
  let responder=async()=>Response.json({action:baseAction});
  let failNotification=false;
  const alarms={}, notifications={}, opens=[], requests=[], history=[];
  class Clock extends Date {constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}}
  const math=Object.create(Math);math.random=()=>random;
  const storage={async get(keys){const k=keys==null?Object.keys(data):typeof keys==='string'?[keys]:keys;return structuredClone(Object.fromEntries(k.filter(x=>x in data).map(x=>[x,data[x]])));},async set(v){Object.assign(data,structuredClone(v));},async remove(keys){for(const k of Array.isArray(keys)?keys:[keys])delete data[k];}};
  const chrome={storage:{local:storage,onChanged:event()},alarms:{onAlarm:event(),async create(name,o){alarms[name]=structuredClone(o);},async clear(name){delete alarms[name];},async getAll(){return Object.keys(alarms).map(name=>({name,...alarms[name]}));}},idle:{onStateChanged:event(),async queryState(){return idle;}},notifications:{onClicked:event(),onClosed:event(),onButtonClicked:event(),async getPermissionLevel(){return permission;},async create(id,o){if(failNotification)throw Error('simulated notification failure');notifications[id]=structuredClone(o);history.push({id,at:now});return id;},async clear(id){delete notifications[id];}},runtime:{onStartup:event(),onInstalled:event(),onMessage:event(),getURL:x=>x},tabs:{async create(o){opens.push(o);}},windows:{async create(o){opens.push(o);}}};
  const ctx=vm.createContext({chrome,Date:Clock,Math:math,crypto:webcrypto,console:quiet,setTimeout,clearTimeout,AbortController,URL,fetch:async(url,o)=>{requests.push({url,body:JSON.parse(o.body),headers:o.headers});return responder(url,o);}});
  ctx.importScripts=(...files)=>files.forEach(f=>vm.runInContext(fs.readFileSync(path.join(dir,f),'utf8'),ctx,{filename:f}));
  ctx.importScripts('background.js');
  const run=s=>vm.runInContext(s,ctx);
  const call=(type,p={})=>new Promise((resolve,reject)=>{if(!chrome.runtime.onMessage.listeners[0]({type,...p},{},resolve))reject(Error('Unrecognized message '+type));});
  // Event listeners enqueue mutations without returning promises. Wait for the queue.
  const fire=async(e,...a)=>{for(const fn of e.listeners)fn(...a);await run('mutate(async()=>{})');};
  const h={data,alarms,notifications,opens,requests,history,chrome,storage,run,call,fire,
    get now(){return now;},time(t){now=t;},advance(m){now+=m*MIN;},random(v){random=v;},permission(v){permission=v;},idle(v){idle=v;},respond(fn){responder=fn;},failNotification(v){failNotification=v;},
    async tick(){await run('scheduleCheck()');},async add(text='Write a note',priority=3){const r=await call('ADD_TASK',{text,priority});assert.equal(r.ok,true);return r.task;},
    pending(){return Object.keys(data.preparedNudges||{})[0];},async start(){const id=h.pending();assert.ok(id,'prepared notification exists');await fire(chrome.notifications.onButtonClicked,id,0);assert.ok(data.activeSession,'Start created session');return data.activeSession;},
    async later(){const id=h.pending();assert.ok(id);await fire(chrome.notifications.onButtonClicked,id,1);assert.equal(h.pending(),undefined);},
    async alarm(name){await fire(chrome.alarms.onAlarm,{name});},async outcome(choice,s=data.activeSession){return call('RESPOND_TO_SESSION',{sessionId:s.sessionId,choice});},
    async save(p){return call('SAVE_PREFS',{prefs:{...data.nudgrPrefs,...p}});}};
  return h;
}
async function started(prefs={},initial={}) {const h=harness(prefs,initial);await h.add();await h.tick();await h.start();return h;}

// Scheduler and task lifecycle: direct regression assertions against actual source.
test('scheduler: all 1–10 counts cover the window, with no overlap and exclusive end',()=>{
  const h=harness();for(let n=1;n<=10;n++){
    let last=0;for(let m=0;m<600;m++){
      const block=h.run(`blockAt(new Date(${at(10,0)+m*MIN}),{start:'10:00',end:'20:00',dailyNudges:${n}})`);
      assert.ok(block);assert.ok(block.index>=last&&block.index<=last+1);assert.ok(at(10,0)+m*MIN>=block.startAt&&at(10,0)+m*MIN<block.endAt);last=block.index;
    }assert.equal(last,n-1);assert.equal(h.run(`blockAt(new Date(${at(20,0)}),{start:'10:00',end:'20:00',dailyNudges:${n}})`),null);
  }
});
test('preferences: reject overnight, out-of-range, fractional and <10-minute blocks',async()=>{
  const h=harness();for(const p of [{start:'20:00',end:'10:00'},{dailyNudges:0},{dailyNudges:11},{dailyNudges:1.5},{end:'10:09',dailyNudges:1},{start:'25:00'}])assert.equal((await h.save(p)).ok,false);assert.deepEqual(h.data.nudgrPrefs,basePrefs);
  assert.equal((await h.save({end:'11:40',dailyNudges:10})).ok,true);assert.equal(h.data.nudgrPrefs.end,'11:40');
});
test('task validation, trimming, priority bounds and 200-character limit',async()=>{
  const h=harness();for(const [text,priority] of [[' ',3],['x'.repeat(201),3],['x',0],['x',6],['x',2.5]])assert.equal((await h.call('ADD_TASK',{text,priority})).ok,false);
  assert.equal(h.data.tasks,undefined);const t=await h.add('  Draft  ',5);assert.equal(t.text,'Draft');assert.equal(t.priority,5);await h.add('x'.repeat(200),1);assert.equal(h.data.tasks.length,2);
});
test('no onboarding, no tasks or only completed tasks: no generation',async()=>{
  const h=harness({}, {onboardingComplete:false});const t=await h.add();await h.tick();assert.equal(h.requests.length,0);h.data.onboardingComplete=true;await h.call('SET_TASK_COMPLETED',{taskId:t.id,completed:true});await h.tick();assert.equal(h.requests.length,0);await h.call('DELETE_TASK',{taskId:t.id});await h.tick();assert.equal(h.requests.length,0);
});
test('single task: exactly one automatic delivery per block; Later leaves task available',async()=>{
  const h=harness();await h.add();await h.tick();assert.ok(h.pending());assert.equal(h.requests[0].body.generationAttempt,1);assert.equal(h.requests[0].headers.Authorization,undefined);assert.deepEqual(Object.keys(h.requests[0].body).sort(),['generationAttempt','task']);await h.later();await h.tick();assert.equal(h.requests.length,1);assert.equal(h.data.tasks[0].completed,false);h.time(at(11,1));await h.tick();assert.equal(h.requests.length,2);assert.ok(h.pending());
});
test('notification expiry clears prepared content and prevents late Start',async()=>{
  const h=harness();await h.add();await h.tick();const id=h.pending();h.time(at(11,0));await h.alarm('nudgr-notification-timeout-'+id);assert.equal(h.pending(),undefined);assert.equal(h.notifications[id],undefined);await h.fire(h.chrome.notifications.onButtonClicked,id,0);assert.equal(h.data.activeSession,undefined);
});
test('notification body click opens workspace; dismissal clears pending notification',async()=>{
  const h=harness();await h.add();await h.tick();let id=h.pending();await h.fire(h.chrome.notifications.onClosed,id,true);assert.equal(h.pending(),undefined);h.time(at(11,1));await h.tick();id=h.pending();await h.fire(h.chrome.notifications.onClicked,id);assert.ok(h.data.activeSession);assert.match(h.opens.at(-1).url,/workspace\.html\?session=/);
});
for(const minutes of [10,20,30])test(`short ${minutes}-minute blocks: Start, independent check-in, no interruption`,async()=>{
  const end=minutes===10?'11:40':minutes===20?'13:20':'15:00';const h=await started({end});const s=h.data.activeSession;const check='nudgr-checkin-'+s.sessionId;assert.equal(h.alarms[check].when,s.startedAt+30*MIN);
  h.advance(29);await h.tick();assert.equal(h.data.activeSession.followupSent,false);assert.equal(h.requests.length,1);
  h.advance(1);await h.alarm(check);assert.equal(h.data.activeSession.followupSent,true);assert.ok(h.notifications['nudgr-followup-'+s.sessionId]);await h.tick();assert.equal(h.requests.length,1);assert.equal(h.history.filter(x=>x.id.startsWith('nudgr-followup-')).length,1);
});
test('follow-up occurs outside notification hours and after pausing',async()=>{
  const h=await started({start:'10:00',end:'10:10',dailyNudges:1});const s=h.data.activeSession;assert.equal((await h.save({enabled:false})).ok,true);h.advance(30);await h.tick();assert.equal(h.data.activeSession.followupSent,true);assert.ok(h.notifications['nudgr-followup-'+s.sessionId]);assert.equal(h.requests.length,1);
  await h.fire(h.chrome.notifications.onClicked,'nudgr-followup-'+s.sessionId);assert.equal(h.opens.at(-1).url,'popup.html');
});
test('unanswered session expires at 60 minutes and ignores stale responses',async()=>{
  const h=await started();const s=h.data.activeSession;h.advance(30);await h.alarm('nudgr-checkin-'+s.sessionId);h.advance(29);await h.tick();assert.ok(h.data.activeSession);h.advance(1);await h.alarm('nudgr-expire-'+s.sessionId);assert.equal(h.data.activeSession,undefined);assert.equal(h.data.currentNudge,undefined);assert.equal(h.notifications['nudgr-followup-'+s.sessionId],undefined);assert.equal((await h.outcome('finished',s)).ok,false);assert.equal(h.data.tasks[0].completed,false);
});
for(const [choice,complete] of [['finished',true],['made_progress',false],['didnt_start',false]])test(`session outcome: ${choice}`,async()=>{
  const h=await started();const s=h.data.activeSession;assert.equal((await h.outcome('invalid')).ok,false);assert.equal((await h.outcome(choice)).ok,true);assert.equal(h.data.tasks[0].completed,complete);assert.equal(h.data.activeSession,undefined);assert.equal(h.alarms['nudgr-checkin-'+s.sessionId],undefined);assert.equal(h.alarms['nudgr-expire-'+s.sessionId],undefined);assert.equal((await h.outcome(choice,s)).ok,false);if(choice==='made_progress')assert.equal(h.data.tasks[0].lastProgressAt,h.now);
});
test('task editing or completing cancels stale prepared content',async()=>{
  const h=harness();const t=await h.add();await h.tick();let id=h.pending();assert.equal((await h.call('EDIT_TASK',{taskId:t.id,text:'Revised',priority:5})).ok,true);assert.equal(h.data.tasks[0].text,'Revised');assert.equal(h.data.tasks[0].priority,5);assert.equal(h.pending(),undefined);assert.equal(h.notifications[id],undefined);h.time(at(11,1));await h.tick();id=h.pending();assert.equal(h.requests.at(-1).body.task,'Revised');await h.call('SET_TASK_COMPLETED',{taskId:t.id,completed:true});assert.equal(h.pending(),undefined);assert.equal(h.notifications[id],undefined);
});
test('deletion during active session clears session, alarms and task',async()=>{
  const h=await started();const s=h.data.activeSession;assert.equal((await h.call('DELETE_TASK',{taskId:s.taskId})).ok,true);assert.equal(h.data.tasks.length,0);assert.equal(h.data.activeSession,undefined);assert.equal(h.alarms['nudgr-checkin-'+s.sessionId],undefined);assert.equal(h.alarms['nudgr-expire-'+s.sessionId],undefined);
});
test('day rollover preserves tasks and resets opportunity count',async()=>{
  const h=harness({dailyNudges:1});const t=await h.add();await h.tick();await h.later();assert.equal(h.data.schedulerState.deliveredAt.length,1);h.time(at(10,1,6));await h.tick();assert.equal(h.data.tasks[0].id,t.id);assert.equal(h.data.schedulerState.deliveredAt.length,1);assert.equal(h.requests.length,2);
});
test('pause cancels pending automatic nudge; resume respects consumed block',async()=>{
  const h=harness();await h.add();await h.tick();assert.ok(h.pending());assert.equal((await h.save({enabled:false})).ok,true);assert.equal(h.pending(),undefined);h.time(at(11,1));await h.tick();assert.equal(h.requests.length,1);await h.save({enabled:true});await h.tick();assert.equal(h.requests.length,2);await h.later();await h.tick();assert.equal(h.requests.length,2);
});
test('decreasing daily cap does not create extra deliveries',async()=>{
  const h=harness();await h.add();await h.tick();await h.later();h.time(at(11,1));await h.tick();await h.later();await h.save({dailyNudges:1});h.time(at(12,1));await h.tick();assert.equal(h.requests.length,2);
});
test('weighted selection excludes completed tasks and avoids last task if possible',()=>{
  const h=harness();const expr=`chooseWeightedTask([{id:'a',priority:1},{id:'b',priority:5},{id:'c',priority:5,completed:true}],LAST)?.id`;
  h.random(0);assert.equal(h.run(expr.replace('LAST','null')),'a');h.random(0.5);assert.equal(h.run(expr.replace('LAST','null')),'b');assert.equal(h.run(expr.replace('LAST',"'b'")),'a');assert.equal(h.run("chooseWeightedTask([{id:'a',priority:1}],'a').id"),'a');
});
test('locked device suppresses generation; denied notifications never mark delivery',async()=>{
  const h=harness();await h.add();h.idle('locked');await h.tick();assert.equal(h.requests.length,0);h.idle('active');h.permission('denied');await h.tick();assert.equal(h.pending(),undefined);assert.equal(h.data.schedulerState.deliveredAt.length,0);assert.equal(h.history.length,0);assert.equal((await h.call('TEST_NOTIFICATION')).ok,false);
});
test('developer nudge requires developer mode and bypasses daily count',async()=>{
  const h=harness();await h.add();assert.equal((await h.call('TEST_NUDGE')).ok,false);await h.save({developerMode:true});await h.tick();assert.equal(h.requests.length,0);assert.equal((await h.call('TEST_NUDGE')).ok,true);await h.start();assert.equal((await h.call('TEST_FOLLOWUP')).ok,true);assert.equal(h.data.activeSession.followupSent,true);assert.equal(h.data.schedulerState,undefined);
});
test('retryable Gemini failures use five spaced attempts, then stop',async()=>{
  const h=harness();await h.add();h.respond(async()=>Response.json({error:'temporary'},{status:502}));await h.tick();assert.equal(h.requests.length,1);await h.tick();assert.equal(h.requests.length,1);
  for(const delta of [1,2,3,5]){h.advance(delta);await h.tick();}assert.deepEqual(h.requests.map(r=>r.body.generationAttempt),[1,2,3,4,5]);h.advance(5);await h.tick();assert.equal(h.requests.length,5);assert.equal(h.data.schedulerState.deliveredAt.length,0);
});
test('non-retryable provider error closes block without additional requests',async()=>{
  const h=harness();await h.add();h.respond(async()=>Response.json({error:'bad configuration',details:{providerStatus:403}},{status:502}));await h.tick();h.advance(5);await h.tick();assert.equal(h.requests.length,1);assert.equal(h.pending(),undefined);
});
test('in-flight edit prevents obsolete AI response from becoming notification',async()=>{
  const h=harness();const t=await h.add();let release,arrived;const ready=new Promise(r=>arrived=r);h.respond(()=>{arrived();return new Promise(r=>release=r);});const tick=h.tick();await ready;await h.call('EDIT_TASK',{taskId:t.id,text:'New description',priority:4});release(Response.json({action:baseAction}));await tick;assert.equal(h.pending(),undefined);assert.equal(h.data.schedulerState.deliveredAt.length,0);assert.equal(h.history.length,0);
});
test('notification creation failure rolls back pending state and delivery count',async()=>{
  const h=harness();await h.add();h.failNotification(true);await h.tick();assert.equal(h.pending(),undefined);assert.equal(h.data.schedulerState.deliveredAt.length,0);assert.equal(Object.keys(h.alarms).filter(a=>a.startsWith('nudgr-notification-timeout-')).length,0);
});
test('service worker restart simulation recovers due check-in from persisted state',async()=>{
  const h=await started();const s=h.data.activeSession;const fresh=harness({},h.data);fresh.time(s.startedAt+31*MIN);await fresh.run('startup()');assert.equal(fresh.data.activeSession.sessionId,s.sessionId);assert.equal(fresh.data.activeSession.followupSent,true);assert.equal(fresh.requests.length,0);
});
test('reflection cleanup removes expired answers but preserves unexpired answers',async()=>{
  const h=harness({}, {'reflectionAnswers:expired':{expiresAt:at(10,0),answers:['x']},'reflectionAnswers:keep':{expiresAt:at(11,0),answers:['y']}});await h.run('cleanupExpiredReflectionAnswers()');assert.equal(h.data['reflectionAnswers:expired'],undefined);assert.deepEqual(h.data['reflectionAnswers:keep'].answers,['y']);
});

// Workspace: execute real DOM handler with a minimal in-memory DOM (not a browser).
async function workspace(action, {expired=false,mismatch=false}={}){
  const nodes=new Map(), clipboard=[], saved={currentNudge:{sessionId:'s1',taskId:'t1',taskText:'Example task',activeUntil:at(11,0),action}};let load;
  const el=tag=>({tag,children:[],listeners:{},hidden:false,value:'',textContent:'',appendChild(x){this.children.push(x);},append(...x){this.children.push(...x);},addEventListener(n,f){this.listeners[n]=f;}});
  const document={createElement:el,getElementById(id){if(!nodes.has(id))nodes.set(id,el(id));return nodes.get(id);},addEventListener(n,f){if(n==='DOMContentLoaded')load=f;}};
  const chrome={storage:{local:{async get(keys){return Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(k=>k in saved).map(k=>[k,structuredClone(saved[k])]));},async set(v){Object.assign(saved,structuredClone(v));},async remove(k){delete saved[k];}}}};
  class Clock extends Date{static now(){return expired?at(12,0):at(10,1);}}
  vm.runInNewContext(fs.readFileSync(path.join(dir,'workspace.js'),'utf8'),{document,chrome,Date:Clock,URLSearchParams,location:{search:mismatch?'?session=wrong':'?session=s1'},navigator:{clipboard:{async writeText(v){clipboard.push(v);}}},setTimeout:()=>0,console:quiet});await load();return {nodes,content:document.getElementById('actionContent'),buttons:document.getElementById('actionButtons'),clipboard,saved};
}
test('workspace: link opens prepared URL safely',async()=>{const w=await workspace({...baseAction,actionType:'link',url:'https://example.com/search'});const a=w.buttons.children[0];assert.equal(a.href,'https://example.com/search');assert.equal(a.target,'_blank');assert.equal(a.rel,'noopener noreferrer');});
test('workspace: editable generated content copies edited text',async()=>{const w=await workspace({...baseAction,actionType:'generated_content'});const editor=w.content.children[0];assert.equal(editor.value,baseAction.content);editor.value='Edited draft';await w.buttons.children[0].listeners.click();assert.deepEqual(w.clipboard,['Edited draft']);});
test('workspace: practice answer starts hidden and toggles',async()=>{const w=await workspace({...baseAction,actionType:'practice_question',answer:'Correct answer'});const box=w.content.children[1],button=w.buttons.children[0];assert.equal(box.hidden,true);button.listeners.click();assert.equal(box.hidden,false);assert.equal(box.children[1].textContent,'Correct answer');button.listeners.click();assert.equal(box.hidden,true);});
test('workspace: reflection renders, saves, copies and clears local answers',async()=>{const w=await workspace({...baseAction,actionType:'reflection',reflectionQuestions:['First?','Second?']});const a=w.content.children[0].children[1];a.value='My answer';a.listeners.input();await new Promise(setImmediate);assert.equal(w.saved['reflectionAnswers:s1'].answers[0],'My answer');assert.equal(w.saved['reflectionAnswers:s1'].expiresAt,at(10,1)+24*60*MIN);await w.buttons.children[0].listeners.click();assert.match(w.clipboard[0],/My answer/);await w.buttons.children[1].listeners.click();assert.equal(w.saved['reflectionAnswers:s1'],undefined);assert.equal(a.value,'');});
test('workspace: simple action has no completion button',async()=>{const w=await workspace(baseAction);assert.equal(w.content.children[0].textContent,baseAction.content);assert.equal(w.buttons.children.length,0);});
test('workspace: rejects expired or mismatched session',async()=>{for(const opt of [{expired:true},{mismatch:true}]){const w=await workspace(baseAction,opt);assert.equal(w.nodes.get('taskText').textContent,'No prepared nudge found.');assert.equal(w.buttons.children.length,0);}});

// Local Worker checks. Detect original packaged variant rather than silently
// pretending it matches the dashboard deployment. Override path if desired.
const workerPath=process.env.NUDGR_WORKER_FILE||path.join(__dirname,'../server/worker.js');
const workerSource=fs.readFileSync(workerPath,'utf8');
const legacyBindings=/env\.(CLIENT_LIMIT|SERVICE_LIMIT)/.test(workerSource);
const quotaBinding=/env\.QUOTA_DB/.test(workerSource);
console.log('Worker under test:',workerPath);
console.log(legacyBindings||quotaBinding?'NOTE: local Worker still uses quota bindings; it does not match the final database-free dashboard deployment.':'Worker variant: database-free dashboard source.');
function workerHarness(){
  let action={...baseAction,answer:null,url:null,buttonLabel:null,reflectionQuestions:[]},providerStatus=200;const seen=[];
  const ctx=vm.createContext({crypto:webcrypto,Response,Request,URL,TextEncoder,TextDecoder,Uint8Array,AbortController,setTimeout,clearTimeout,console:quiet,Date,Math,Set,Intl,fetch:async(url,o)=>{seen.push(JSON.parse(o.body));return providerStatus===200?Response.json({steps:[{type:'model_output',content:[{type:'text',text:JSON.stringify(action)}]}]}):Response.json({error:{status:'UNAVAILABLE',message:'Mock provider error'}},{status:providerStatus});}});
  vm.runInContext(workerSource.replace(/export\s+default\s*\{/,'const worker = {'),ctx);const worker=vm.runInContext('worker',ctx);
  const allow={limit:async()=>({success:true})};const env={GEMINI_API_KEY:'mock-not-real',...(legacyBindings?{CLIENT_LIMIT:allow,SERVICE_LIMIT:allow}:{}),...(quotaBinding?{QUOTA_DB:{prepare:()=>({bind:()=>({first:async()=>({id:1})})})}}:{})};
  return {seen,env,action(a){action=a;},status(s){providerStatus=s;},get:(p,e=env)=>worker.fetch(new Request('https://example.test'+p),e),post:(b,p='/generate',e=env)=>worker.fetch(new Request('https://example.test'+p,{method:'POST',headers:{'Content-Type':'application/json'},body:typeof b==='string'?b:JSON.stringify(b)}),e)};
}
test('Worker: health, removed study route, missing secret, methods and invalid bodies',async()=>{
  const w=workerHarness();assert.equal((await w.get('/health')).status,200);assert.equal((await w.post({task:'x'},'/study/enroll')).status,404);assert.equal((await w.get('/generate')).status,405);assert.equal((await w.post({task:'x'},'/generate',{})).status,503);for(const b of ['{',{}, {task:' '},{task:'x'.repeat(201)}])assert.equal((await w.post(b)).status,400);assert.equal((await w.post({task:'x'.repeat(5000)})).status,413);assert.equal(w.seen.length,0);
});
test('Worker: primary and fallback routing, valid schema and model override',async()=>{
  const w=workerHarness();for(const [attempt,model] of [[1,'gemini-3.8-flash'],[2,'gemini-3.8-flash'],[3,'gemini-3.5-flash-lite'],[5,'gemini-3.5-flash-lite']]){const r=await w.post({task:'Example',generationAttempt:attempt});assert.equal(r.status,200);const body=await r.json();assert.equal(body.modelUsed,model);assert.equal(body.action.content,baseAction.content);assert.equal(w.seen.at(-1).model,model);}const r=await w.post({task:'Example'},'/generate',{...w.env,GEMINI_MODEL:'mock-override'});assert.equal((await r.json()).modelUsed,'mock-override');
});
test('Worker: all five supported actions validate; invalid link, question and reflection reject',async()=>{
  const w=workerHarness();for(const extra of [{actionType:'simple_action'},{actionType:'generated_content'},{actionType:'link',url:'https://example.com'},{actionType:'practice_question',answer:'Answer'},{actionType:'reflection',reflectionQuestions:['A?','B?']}]){w.action({...baseAction,...extra});assert.equal((await w.post({task:'Example'})).status,200);}
  for(const extra of [{actionType:'link',url:'javascript:alert(1)'},{actionType:'practice_question',answer:''},{actionType:'reflection',reflectionQuestions:['Only one?']},{actionType:'unknown'}]){w.action({...baseAction,...extra});assert.equal((await w.post({task:'Example'})).status,502);}
});
test('Worker: provider failure propagates as error, not fabricated action',async()=>{const w=workerHarness();w.status(429);const r=await w.post({task:'Example'});assert.equal(r.status,502);const body=await r.json();assert.equal(body.details.providerStatus,429);assert.equal(body.action,undefined);});
