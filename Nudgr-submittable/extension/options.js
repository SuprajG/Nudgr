const el=id=>document.getElementById(id);
function read(){return {start:el('start').value,end:el('end').value,dailyNudges:Number(el('frequency').value),enabled:el('enabled').checked,developerMode:el('developer').checked};}
function preview(){const p=read();el('frequency-value').textContent=p.dailyNudges;el('preview').textContent=validPrefs(p)?`Up to ${p.dailyNudges} automatic nudges per day, in blocks of about ${Math.round((minutesOfDay(p.end)-minutesOfDay(p.start))/p.dailyNudges)} minutes.`:'Choose a same-day window with at least 10 minutes per block.';el('save').disabled=!validPrefs(p);}
(async()=>{const {nudgrPrefs}=await chrome.storage.local.get('nudgrPrefs');const p=normalizePrefs(nudgrPrefs);el('start').value=p.start;el('end').value=p.end;el('frequency').value=p.dailyNudges;el('enabled').checked=p.enabled;el('developer').checked=p.developerMode;preview();})().catch(e=>el('message').textContent=e.message);
for(const id of ['start','end','frequency','enabled','developer'])el(id).addEventListener('input',preview);
el('save').addEventListener('click',async()=>{
  el('save').disabled=true;
  try{const r=await chrome.runtime.sendMessage({type:'SAVE_PREFS',prefs:read()});if(!r?.ok)throw new Error(r?.error||'Could not save settings.');el('message').textContent='Settings saved.';el('message').style.color='#54745c';}
  catch(e){el('message').textContent=e.message;el('message').style.color='#b14c42';}finally{preview();}
});
el('open-onboarding').addEventListener('click',()=>chrome.tabs.create({url:chrome.runtime.getURL('onboarding.html')}));
