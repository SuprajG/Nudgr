/* One randomized nudge opportunity per block; a day is local calendar time. */
const SCHEDULE_ALARM='nudgr-schedule-tick';
const NOTIFICATION_TIMEOUT='nudgr-notification-timeout-';
const RETRY_DELAYS=[0,30_000,90_000,180_000,300_000];
const FIVE_MINUTES=5*60000;
let schedulerBusy=false;
function dateKey(d=new Date()) {return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function blockAt(now,prefs=DEFAULT_PREFS) {
  if(!validPrefs(prefs))return null;
  const start=minutesOfDay(prefs.start),end=minutesOfDay(prefs.end),count=prefs.dailyNudges;
  const minute=now.getHours()*60+now.getMinutes();
  if(minute<start||minute>=end)return null;
  const dur=(end-start)/count;
  const boundaries=Array.from({length:count+1},(_,i)=>Math.round(start+i*dur));
  const index=boundaries.findIndex((m,i)=>i<count&&minute>=m&&minute<boundaries[i+1]);
  const localAt=m=>{const d=new Date(now.getFullYear(),now.getMonth(),now.getDate());d.setMinutes(Math.round(m));return d.getTime();};
  return {key:`${dateKey(now)}:${prefs.start}:${prefs.end}:${count}:${index}`,index,startAt:localAt(boundaries[index]),endAt:localAt(boundaries[index+1])};
}
function dailyState(raw,now=Date.now()) {
  return raw?.day===dateKey(new Date(now)) && Array.isArray(raw.deliveredAt) ? raw : {day:dateKey(new Date(now)),deliveredAt:[],blocks:{}};
}
function blockAlreadyUsed(s,block,prefs) {
  return s.deliveredAt.length>=prefs.dailyNudges || s.deliveredAt.some(t=>t>=block.startAt&&t<block.endAt) || !!s.blocks[block.key]?.closed;
}
async function scheduleCheck(){
  if(schedulerBusy)return;
  schedulerBusy=true;
  try{
    await reconcileExpired();
    const now=Date.now();
    const state=await chrome.storage.local.get(['nudgrPrefs','onboardingComplete','schedulerState','activeSession','tasks','preparedNudges','lastNudgedTaskId','lastSessionEndedAt']);
    const prefs=normalizePrefs(state.nudgrPrefs);
    if(!state.onboardingComplete||!prefs.enabled||prefs.developerMode)return;
    const block=blockAt(new Date(now),prefs);
    if(!block)return;
    const s=dailyState(state.schedulerState,now);
    if(blockAlreadyUsed(s,block,prefs))return;
    if(Object.keys(state.preparedNudges||{}).length||state.activeSession?.activeUntil>now)return;
    if(await chrome.idle.queryState(60)==='locked')return;
    if((state.lastSessionEndedAt||0)+FIVE_MINUTES>now)return;
    const tasks=(state.tasks||[]).filter(t=>!t.completed);
    if(!tasks.length)return;
    // Randomize a target in the first half of each window, leaving time for retries.
    const r=s.blocks[block.key]||{count:0,nextAt:0,targetAt:block.startAt+Math.floor(Math.random()*(block.endAt-block.startAt)/2)};
    s.blocks[block.key]=r;
    if(now<Math.max(r.targetAt,r.nextAt)) {await chrome.storage.local.set({schedulerState:s});return;}
    if(r.count>=5){r.closed=true;await chrome.storage.local.set({schedulerState:s});return;}
    const task=tasks.find(t=>t.id===r.taskId)||chooseWeightedTask(tasks,state.lastNudgedTaskId);
    r.taskId=task.id;r.count++;
    await chrome.storage.local.set({schedulerState:s});
    let result;
    try {result=await sendWeightedNudge({automatic:true,block,taskOverride:task,generationAttempt:r.count});}
    catch(error){result={ok:false,error:error.message,retryable:error.retryable!==false};}
    if(!result.ok){
      // Preserve any delivery history written while generation was in flight.
      const {schedulerState:latest}=await chrome.storage.local.get('schedulerState');
      const current=dailyState(latest);
      if(current.day!==s.day)return;
      if(result.stale){delete current.blocks[block.key];}
      else {r.nextAt=Date.now()+(RETRY_DELAYS[r.count]||300000);r.closed=result.retryable===false||r.count>=5||r.nextAt>=block.endAt;current.blocks[block.key]=r;}
      await chrome.storage.local.set({schedulerState:current});
      console.warn('Nudgr: automatic nudge not delivered:',result.error);
    }
  }catch(e){console.error('Nudgr scheduler:',e.message);}
  finally{schedulerBusy=false;}
}
async function initScheduler(){await chrome.alarms.create(SCHEDULE_ALARM,{periodInMinutes:1});await scheduleCheck();}
chrome.idle.onStateChanged.addListener(()=>{void scheduleCheck();});
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local'&&(changes.tasks||changes.nudgrPrefs||changes.onboardingComplete))void scheduleCheck();
});
