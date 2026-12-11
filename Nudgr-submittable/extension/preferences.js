// Shared preferences for the background worker, options and popup.
const DEFAULT_PREFS = Object.freeze({start:'10:00',end:'20:00',dailyNudges:5,enabled:true,developerMode:false});
function minutesOfDay(value) {
  if(typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
  const [h,m]=value.split(':').map(Number); return h*60+m;
}
function validPrefs(p) {
  const start=minutesOfDay(p.start),end=minutesOfDay(p.end);
  return Number.isInteger(p.dailyNudges) && p.dailyNudges>=1 && p.dailyNudges<=10 &&
    end-start>=10*p.dailyNudges;
}
function normalizePrefs(raw={}) {
  const p={...DEFAULT_PREFS,...raw}; p.dailyNudges=Number(p.dailyNudges);
  if(!validPrefs(p)) Object.assign(p,{start:DEFAULT_PREFS.start,end:DEFAULT_PREFS.end,dailyNudges:DEFAULT_PREFS.dailyNudges});
  return {start:p.start,end:p.end,dailyNudges:p.dailyNudges,enabled:p.enabled!==false,developerMode:p.developerMode===true};
}
