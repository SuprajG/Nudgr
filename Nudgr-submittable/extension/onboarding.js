const pages=[...document.querySelectorAll('.page')];
const el=id=>document.getElementById(id);let step=0,demoDone=false;
function show(){pages.forEach((p,i)=>p.hidden=i!==step);el('progress').textContent=`WELCOME · ${step+1} OF 3`;el('back').hidden=step===0;el('next').textContent=step===2?'Open Your Space →':'Continue →';}
el('test-notification').addEventListener('click',async()=>{
  const r=await chrome.runtime.sendMessage({type:'TEST_NOTIFICATION'});
  el('test-feedback').textContent=r?.ok?'If you saw the alert, check its display style.':r?.error||'Could not create a test alert.';
});
el('demo-generate').addEventListener('click',()=>{
  const valid=el('demo-task').value.trim().replace(/\s+/g,' ').toLowerCase()==='email professor x for a recommendation letter';
  el('demo-error').textContent=valid?'':'For this demonstration, use the sample task exactly as shown.';
  demoDone=valid;el('demo-result').hidden=!valid;
});
el('demo-task').addEventListener('input',()=>{demoDone=false;el('demo-result').hidden=true;});
el('back').addEventListener('click',()=>{step=Math.max(0,step-1);show();});
el('next').addEventListener('click',async()=>{
  if(step===1){
    if(!['check-chrome','check-alerts','check-focus'].every(id=>el(id).checked)){
      el('setup-error').textContent='Please review the notification setup checklist.';return;
    }
    el('setup-error').textContent='';
  }
  if(step===2){
    if(!demoDone){el('demo-error').textContent='Try the sample first step before continuing.';return;}
    await chrome.storage.local.set({onboardingComplete:true});
    await chrome.tabs.create({url:chrome.runtime.getURL('popup.html')});window.close();return;
  }
  step++;show();
});
show();
