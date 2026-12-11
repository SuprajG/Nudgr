/* Nudgr consumer service worker. No study endpoints or telemetry. */
importScripts('preferences.js','config.js','scheduler.js');
const FOLLOWUP_PREFIX='nudgr-followup-';
const ALARM_PREFIX='nudgr-checkin-';
const EXPIRY_PREFIX='nudgr-expire-';
const SESSION_MINUTES=30;
let mutations=Promise.resolve();
let generationBusy=false;
function mutate(fn){const p=mutations.then(fn,fn);mutations=p.catch(()=>{});return p;}
function chooseWeightedTask(tasks,lastId) {
  let eligible=tasks.filter(t=>!t.completed);
  if(!eligible.length) return null;
  if(eligible.length>1 && eligible.some(t=>t.id!==lastId)) eligible=eligible.filter(t=>t.id!==lastId);
  const total=eligible.reduce((s,t)=>s+Math.max(1,Number(t.priority)||1),0);
  let pick=Math.random()*total;
  for(const t of eligible){pick-=Math.max(1,Number(t.priority)||1);if(pick<0)return t;}
  return eligible[eligible.length-1];
}
async function generateFirstStepAction(text,generationAttempt=1) {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),45_000);
  const startedAt=Date.now();
  try {
    const response=await fetch(NUDGR_API_URL,{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({task:text,generationAttempt}),signal:controller.signal
    });
    const bodyText=await response.text();
    let data;try{data=JSON.parse(bodyText);}catch{throw new Error(`Worker returned non-JSON data (HTTP ${response.status}).`);}
    if(!response.ok){
      const details=data?.details||{};
      const error=[data.error||'Gemini request failed.',`Worker HTTP ${response.status}`];
      if(details.providerStatus)error.push(`Gemini HTTP ${details.providerStatus}`);
      if(details.code)error.push(String(details.code));
      if(details.message)error.push(String(details.message).slice(0,150));
      if(data.hint)error.push(data.hint);
      const problem=new Error(error.join(' | '));problem.httpStatus=response.status;
      problem.providerStatus=details.providerStatus||null;
      problem.retryable=!([400,401,403,404].includes(details.providerStatus)||[400,401,403,404].includes(response.status));
      throw problem;
    }
    if(!data.action)throw new Error('Gemini returned no action.');
    return {action:data.action,modelUsed:data.modelUsed||null,latencyMs:Date.now()-startedAt};
  }catch(error){
    if(error.name==='AbortError'){const e=new Error('Gemini generation timed out after 45 seconds.');e.retryable=true;throw e;}
    if(error instanceof TypeError){const e=new Error('Could not connect to the Worker.');e.retryable=true;throw e;}
    if(error.retryable===undefined) error.retryable=!error.httpStatus||error.httpStatus===429||error.httpStatus>=500;
    throw error;
  } finally {clearTimeout(timeout);}
}
async function cleanupExpiredReflectionAnswers() {
  const all=await chrome.storage.local.get(null);
  const expired=Object.entries(all).filter(([k,v])=>k.startsWith('reflectionAnswers:') && (!v||v.expiresAt<=Date.now())).map(([k])=>k);
  if(expired.length)await chrome.storage.local.remove(expired);
}
async function sendWeightedNudge({automatic=false,developerTest=false,block=null,taskOverride=null,generationAttempt=1}={}) {
  if(generationBusy)return {ok:false,stale:true,error:'Generation already in progress.'};
  generationBusy=true;
  try {
    const before=await chrome.storage.local.get(['tasks','activeSession','preparedNudges','lastNudgedTaskId','nudgrPrefs']);
    const prefs=normalizePrefs(before.nudgrPrefs);
    if((automatic&&(!prefs.enabled||prefs.developerMode))||(developerTest&&!prefs.developerMode))return {ok:false,stale:true,error:'Nudges are paused.'};
    if(before.activeSession?.activeUntil>Date.now()||Object.keys(before.preparedNudges||{}).length)return {ok:false,stale:true,error:'A nudge or work session is already active.'};
    const task=taskOverride||chooseWeightedTask(before.tasks||[],before.lastNudgedTaskId);
    if(!task)return {ok:false,stale:true,error:'No unfinished tasks available.'};
    const result=await generateFirstStepAction(task.text,generationAttempt);
    // Network generation is outside the mutation queue; recheck current data before committing.
    return await mutate(async()=>{
      const now=Date.now();
      const state=await chrome.storage.local.get(['tasks','activeSession','preparedNudges','nudgrPrefs','schedulerState','onboardingComplete']);
      const p=normalizePrefs(state.nudgrPrefs),current=blockAt(new Date(now),p),s=dailyState(state.schedulerState,now);
      if(state.activeSession?.activeUntil>now||Object.keys(state.preparedNudges||{}).length||
        !(state.tasks||[]).some(t=>t.id===task.id&&!t.completed&&t.text===task.text&&t.priority===task.priority)||
        (developerTest&&!p.developerMode)||
        (automatic&&(!state.onboardingComplete||!p.enabled||p.developerMode||!current||current.key!==block.key||blockAlreadyUsed(s,current,p)||await chrome.idle.queryState(60)==='locked')))
        return {ok:false,stale:true,error:'Task or notification settings changed before delivery.'};
      if(await chrome.notifications.getPermissionLevel()==='denied')return {ok:false,retryable:false,error:'Chrome notifications are disabled.'};
      const notificationId=`nudgr-${crypto.randomUUID()}`,nudgeId=crypto.randomUUID();
      const endAt=automatic?current.endAt:now+10*60000;
      const action=result.action;
      const prepared={nudgeId,taskId:task.id,taskText:task.text,priority:task.priority,action,createdAt:now,expiresAt:endAt,developerTest};
      const preparedNudges={[notificationId]:prepared};
      await chrome.storage.local.set({preparedNudges});
      try {
        await chrome.alarms.create(NOTIFICATION_TIMEOUT+notificationId,{when:endAt});
        await chrome.notifications.create(notificationId,{type:'basic',iconUrl:'icon128.png',title:task.text,
          message:action.notificationTeaser||'A first step is ready.',contextMessage:`Nudgr · Priority ${task.priority}`,
          buttons:[{title:'Start'},{title:'Later'}],priority:1,requireInteraction:true});
      } catch(error) {
        await chrome.storage.local.set({preparedNudges:{}});await chrome.alarms.clear(NOTIFICATION_TIMEOUT+notificationId);throw error;
      }
      if(automatic){s.deliveredAt.push(now);s.blocks[current.key]={...s.blocks[current.key],closed:true};}
      await chrome.storage.local.set({lastNudgedTaskId:task.id,...(automatic?{schedulerState:s}:{})});
      return {ok:true,task,action,notificationId};
    });
  }finally{generationBusy=false;}
}
async function resolveNudge(id) {
  const {preparedNudges={}}=await chrome.storage.local.get('preparedNudges');
  if(!preparedNudges[id])return false;
  delete preparedNudges[id];await chrome.storage.local.set({preparedNudges});
  await chrome.alarms.clear(NOTIFICATION_TIMEOUT+id);await chrome.notifications.clear(id);return true;
}
async function clearSession(session) {
  await chrome.storage.local.remove(['activeSession','latestSession','currentNudge']);
  await chrome.storage.local.set({lastSessionEndedAt:Date.now()});
  await chrome.alarms.clear(ALARM_PREFIX+session.sessionId);await chrome.alarms.clear(EXPIRY_PREFIX+session.sessionId);
  await chrome.notifications.clear(FOLLOWUP_PREFIX+session.sessionId);
}
async function beginNudge(id) {
  const {preparedNudges={},activeSession,tasks=[]}=await chrome.storage.local.get(['preparedNudges','activeSession','tasks']);
  const prepared=preparedNudges[id];if(!prepared)return;
  if(prepared.expiresAt<=Date.now()||activeSession?.activeUntil>Date.now()||!tasks.some(t=>t.id===prepared.taskId&&!t.completed)) {await resolveNudge(id);return;}
  if(activeSession)await clearSession(activeSession);
  const startedAt=Date.now(),sessionId=crypto.randomUUID();
  const session={...prepared,sessionId,startedAt,estimatedDurationMinutes:SESSION_MINUTES,
    activeUntil:startedAt+2*SESSION_MINUTES*60000,status:'working',followupSent:false};
  delete preparedNudges[id];
  await chrome.storage.local.set({preparedNudges,currentNudge:session,activeSession:session,latestSession:session});
  await chrome.alarms.clear(NOTIFICATION_TIMEOUT+id);await chrome.notifications.clear(id);
  await chrome.alarms.create(ALARM_PREFIX+sessionId,{when:startedAt+SESSION_MINUTES*60000});
  await chrome.alarms.create(EXPIRY_PREFIX+sessionId,{when:session.activeUntil});
  await chrome.windows.create({url:chrome.runtime.getURL('workspace.html')+'?session='+sessionId,type:'popup',width:540,height:680,focused:true});
}
async function showFollowup(session) {
  await chrome.notifications.create(FOLLOWUP_PREFIX+session.sessionId,{type:'basic',iconUrl:'icon128.png',title:'Nudgr check-in',
    message:`How did ${session.taskText} go? Open the check-in to choose an outcome.`,priority:1,requireInteraction:true});
}
async function checkin(sessionId,force=false) {
  const {activeSession:s,tasks=[]}=await chrome.storage.local.get(['activeSession','tasks']);
  if(!s||s.sessionId!==sessionId)return {ok:false,error:'No active session.'};
  if(s.activeUntil<=Date.now()||!tasks.some(t=>t.id===s.taskId&&!t.completed)){await clearSession(s);return {ok:false,error:'Session ended.'};}
  if(s.followupSent&&!force)return {ok:true};
  await showFollowup(s);
  const updated={...s,status:'awaiting_response',followupSent:true};
  await chrome.storage.local.set({activeSession:updated,latestSession:updated});
  await chrome.alarms.clear(ALARM_PREFIX+sessionId);return {ok:true};
}
async function respondToSession(sessionId,choice) {
  if(!['finished','made_progress','didnt_start'].includes(choice))return {ok:false,error:'Invalid response.'};
  const {activeSession:s,tasks=[]}=await chrome.storage.local.get(['activeSession','tasks']);
  if(!s||s.sessionId!==sessionId||s.activeUntil<=Date.now()||!tasks.some(t=>t.id===s.taskId&&!t.completed))return {ok:false,error:'This session is no longer active.'};
  if(choice==='finished')await chrome.storage.local.set({tasks:tasks.map(t=>t.id===s.taskId?{...t,completed:true,completedAt:Date.now(),resolution:choice}:t)});
  if(choice==='made_progress')await chrome.storage.local.set({tasks:tasks.map(t=>t.id===s.taskId?{...t,lastProgressAt:Date.now(),resolution:choice}:t)});
  await clearSession(s);return {ok:true};
}
async function removeTaskSession(taskId){
  const {activeSession,preparedNudges={}}=await chrome.storage.local.get(['activeSession','preparedNudges']);
  for(const [id,n] of Object.entries(preparedNudges))if(n.taskId===taskId)await resolveNudge(id);
  if(activeSession?.taskId===taskId)await clearSession(activeSession);
}
function validTask(text,priority){const clean=String(text||'').trim(),p=Number(priority);return clean&&clean.length<=200&&Number.isInteger(p)&&p>=1&&p<=5?{text:clean,priority:p}:null;}
async function addTask(text,priority){
  const v=validTask(text,priority);if(!v)return {ok:false,error:'Enter a valid task and priority.'};
  const {tasks=[]}=await chrome.storage.local.get('tasks');
  const task={...v,id:crypto.randomUUID(),completed:false,createdAt:Date.now()};
  await chrome.storage.local.set({tasks:[...tasks,task]});return {ok:true,task};
}
async function editTask(id,text,priority){
  const v=validTask(text,priority);if(!v)return {ok:false,error:'Enter a valid task and priority.'};
  const {tasks=[]}=await chrome.storage.local.get('tasks'),task=tasks.find(t=>t.id===id);
  if(!task)return {ok:false,error:'Task not found.'};
  if(task.text===v.text&&task.priority===v.priority)return {ok:true};
  // Pending AI content describes the old task; cancel it instead of showing a stale first step.
  await removeTaskSession(id);
  await chrome.storage.local.set({tasks:tasks.map(t=>t.id===id?{...t,...v}:t)});return {ok:true};
}
async function setTaskCompleted(id,completed){
  const {tasks=[]}=await chrome.storage.local.get('tasks');if(!tasks.some(t=>t.id===id))return {ok:false,error:'Task not found.'};
  await chrome.storage.local.set({tasks:tasks.map(t=>t.id===id?{...t,completed,completedAt:completed?Date.now():null,resolution:completed?'manual':null}:t)});
  if(completed)await removeTaskSession(id);return {ok:true};
}
async function deleteTask(id){
  const {tasks=[]}=await chrome.storage.local.get('tasks');if(!tasks.some(t=>t.id===id))return {ok:false,error:'Task not found.'};
  await removeTaskSession(id);await chrome.storage.local.set({tasks:tasks.filter(t=>t.id!==id)});return {ok:true};
}
async function savePreferences(raw){
  const p={...raw,dailyNudges:Number(raw?.dailyNudges)};
  if(!validPrefs(p))return {ok:false,error:'Choose 1–10 nudges and a same-day window with at least 10 minutes per block.'};
  const prefs=normalizePrefs(p);
  const {nudgrPrefs:old,preparedNudges={}}=await chrome.storage.local.get(['nudgrPrefs','preparedNudges']);
  const prev=normalizePrefs(old);
  if(!prefs.enabled||prefs.developerMode||prefs.start!==prev.start||prefs.end!==prev.end||prefs.dailyNudges!==prev.dailyNudges){
    for(const [id,n] of Object.entries(preparedNudges))if(!n.developerTest||!prefs.developerMode)await resolveNudge(id);
  }
  // Pausing automatic nudges does not cancel a work session already in progress.
  await chrome.storage.local.set({nudgrPrefs:prefs});return {ok:true};
}
async function reconcileExpired(){
  return mutate(async()=>{
    const now=Date.now(),{activeSession:s,preparedNudges={}}=await chrome.storage.local.get(['activeSession','preparedNudges']);
    for(const [id,n] of Object.entries(preparedNudges))if(n.expiresAt<=now)await resolveNudge(id);
    if(s){if(s.activeUntil<=now)await clearSession(s);else if(!s.followupSent&&s.startedAt+SESSION_MINUTES*60000<=now)await checkin(s.sessionId);}
  });
}
const reportError=e=>console.error('Nudgr:',e.message);
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  const actions={
    GET_APP_STATE:async()=>({ok:true,...await chrome.storage.local.get(['tasks','latestSession','activeSession','nudgrPrefs'])}),
    ADD_TASK:()=>mutate(()=>addTask(message.text,message.priority)),
    EDIT_TASK:()=>mutate(()=>editTask(message.taskId,message.text,message.priority)),
    SET_TASK_COMPLETED:()=>mutate(()=>setTaskCompleted(message.taskId,Boolean(message.completed))),
    DELETE_TASK:()=>mutate(()=>deleteTask(message.taskId)),
    SAVE_PREFS:()=>mutate(()=>savePreferences(message.prefs)),
    RESPOND_TO_SESSION:()=>mutate(()=>respondToSession(message.sessionId,message.choice)),
    TEST_NOTIFICATION:async()=>{const id='nudgr-setup-'+crypto.randomUUID();if(await chrome.notifications.getPermissionLevel()==='denied')return {ok:false,error:'Chrome notifications are disabled.'};await chrome.notifications.create(id,{type:'basic',iconUrl:'icon128.png',title:'Nudgr test alert',message:'Chrome can display Nudgr notifications.',priority:1});await chrome.alarms.create('nudgr-setup-clear-'+id,{when:Date.now()+15000});return {ok:true};},
    TEST_NUDGE:()=>sendWeightedNudge({developerTest:true}),
    TEST_FOLLOWUP:()=>mutate(async()=>{const {nudgrPrefs,activeSession}=await chrome.storage.local.get(['nudgrPrefs','activeSession']);return normalizePrefs(nudgrPrefs).developerMode?checkin(activeSession?.sessionId,true):{ok:false,error:'Enable developer mode in Settings.'};})
  };
  if(!Object.hasOwn(actions,message?.type))return;
  actions[message.type]().then(reply).catch(e=>{reportError(e);reply({ok:false,error:e.message});});return true;
});
chrome.notifications.onButtonClicked.addListener((id,index)=>{if(id.startsWith(FOLLOWUP_PREFIX)||id.startsWith('nudgr-setup-'))return;mutate(()=>index===0?beginNudge(id):resolveNudge(id)).catch(reportError);});
chrome.notifications.onClicked.addListener(id=>{if(id.startsWith('nudgr-setup-'))return;mutate(async()=>{
  if(id.startsWith(FOLLOWUP_PREFIX)){
    const {activeSession}=await chrome.storage.local.get('activeSession');if(activeSession?.sessionId!==id.slice(FOLLOWUP_PREFIX.length)||activeSession.activeUntil<=Date.now()){await chrome.notifications.clear(id);return;}
    await chrome.windows.create({url:chrome.runtime.getURL('popup.html'),type:'popup',width:430,height:650,focused:true});await chrome.notifications.clear(id);
  }else await beginNudge(id);
}).catch(reportError);});
chrome.notifications.onClosed.addListener((id,byUser)=>{if(byUser&&!id.startsWith(FOLLOWUP_PREFIX))mutate(()=>resolveNudge(id)).catch(reportError);});
chrome.alarms.onAlarm.addListener(alarm=>{
  if(alarm.name===SCHEDULE_ALARM){void scheduleCheck();return;}
  if(alarm.name==='nudgr-reflection-cleanup'){cleanupExpiredReflectionAnswers().catch(reportError);return;}
  mutate(async()=>{
    if(alarm.name.startsWith('nudgr-setup-clear-'))await chrome.notifications.clear(alarm.name.slice('nudgr-setup-clear-'.length));
    else if(alarm.name.startsWith(NOTIFICATION_TIMEOUT))await resolveNudge(alarm.name.slice(NOTIFICATION_TIMEOUT.length));
    else if(alarm.name.startsWith(EXPIRY_PREFIX)){const {activeSession:s}=await chrome.storage.local.get('activeSession');if(s?.sessionId===alarm.name.slice(EXPIRY_PREFIX.length)&&s.activeUntil<=Date.now())await clearSession(s);}
    else if(alarm.name.startsWith(ALARM_PREFIX))await checkin(alarm.name.slice(ALARM_PREFIX.length));
  }).catch(reportError);
});
async function startup(){await chrome.alarms.create('nudgr-reflection-cleanup',{periodInMinutes:60});await cleanupExpiredReflectionAnswers();await initScheduler();}
chrome.runtime.onStartup.addListener(()=>startup().catch(reportError));
chrome.runtime.onInstalled.addListener(details=>{(async()=>{
  await mutate(async()=>{
    const state=await chrome.storage.local.get(['study','tasks','nudgrPrefs','consumerVersion','onboardingComplete','activeSession','preparedNudges']);
    if(state.consumerVersion!==1){
      // Preserve existing local tasks, including previously crossed-off partial progress.
      const tasks=(state.tasks||[]).map(t=>t.resolution==='made_progress'?{...t,completed:false,completedAt:null}:t);
      if(state.activeSession)await clearSession(state.activeSession);
      for(const id of Object.keys(state.preparedNudges||{}))await resolveNudge(id);
      for(const alarm of await chrome.alarms.getAll())if(alarm.name.startsWith('nudgr-'))await chrome.alarms.clear(alarm.name);
      await chrome.storage.local.remove(['study','pendingStudyEvents','dailyStudyStats','studyTaskDay','schedulerState','lastNudgedTaskId','lastSessionEndedAt','currentNudge','latestSession','activeSession','preparedNudges']);
      await chrome.storage.local.set({consumerVersion:1,tasks,nudgrPrefs:normalizePrefs(state.nudgrPrefs),onboardingComplete:false});
    }
  });
  const {onboardingComplete}=await chrome.storage.local.get('onboardingComplete');
  if(!onboardingComplete)await chrome.tabs.create({url:chrome.runtime.getURL('onboarding.html')});
  await startup();
})().catch(reportError);});
