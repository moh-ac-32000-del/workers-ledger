import {initializeLock,lockSettings} from './lock.js';
import {initDiagnostics,recordDiagnostic,getDiagnosticReport,classifyDiagnosticError} from './diagnostics.js';
initDiagnostics();
import {createPortableTransferCode,parsePortableTransferCode,transferSummary,prepareRestore} from './transfer.js';
import {createReports,monthlyOperations,sortMonthlyOperations,sortWorkers} from './report.js';
import {totals,debt,addEntry,closeMonth,cleanup,round,removeEntry,updateEntry,parseWorkDuration,removeWorker,setWorkerSalary,periodRules,DEFAULT_MONTHLY_RULES,setMonthlyRules,workDurationParts,DEFAULT_WEEKLY_RULES,setWeeklyRules,createWeeklyLedger,closeWeek,dateInPeriod,addCalendarDays,calendarMonthBounds,selectPeriod,periodWorkers,weekStart,validIsoDate} from './ledger.js';
import {openStore,read,write,valid,ensureDailyBackup,createSafetyBackup,listBackups,readBackup} from './storage.js';
import {translate} from './i18n.js';
import {createBackupReminderIcs} from './calendar-reminder.js';
const APP_VERSION=globalThis.WORKERS_LEDGER_VERSION;
const app=document.querySelector('#app'),dialog=document.querySelector('#dialog');
let newerVersionAvailable=false;
let payrollKind='monthly';
let state,page='calc',selected=null,installPrompt,reportContext=null,restoreDialogAfterPrint=false;
const openSettingsGroups=new Set();
const deletingWorkers=new Set();
const uuid=()=>crypto.randomUUID();
const date=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const weeklyKeys={month:'weeklyPeriod',close:'closeWeek',review:'reviewWeek',closeNote:'closeWeekNote',confirm:'confirmWeek',activity:'weeklyActivity',nextSalary:'nextWeeklySalary',deleteWorkerNote:'deleteWeeklyWorkerNote',salary:'weeklySalary',monthlyStatement:'weeklyStatement',empty:'emptyWeekly',days:'weeklyAbsenceDays'};
const t=k=>translate(payrollKind==='weekly'?(weeklyKeys[k]??k):k,state.settings.lang),num=n=>new Intl.NumberFormat(state.settings.lang,{maximumFractionDigits:2}).format(n),amount=n=>`<span class="amount">${num(n)}</span>`;
const btn=(text,action,cls='')=>`<button type="button" class="${cls}" data-action="${action}">${text}</button>`;
const field=(key,type='text',value='',extra='')=>`<label for="${key}">${t(key)}</label><input id="${key}" name="${key}" type="${type}" value="${esc(value)}" ${extra}>`;
const reports=createReports({t:k=>t(k),num:n=>num(n),esc,amount:n=>amount(n),btn:(...args)=>btn(...args)});
function activeLedger(root=state,kind=payrollKind){return kind==='weekly'?{...root.weekly,settings:root.settings}:root;}
function replaceLedger(root,updated,kind=payrollKind){
  const next=structuredClone(root),target=kind==='weekly'?next.weekly:next;
  for(const key of ['workers','month','debts','archives','openPeriods'])target[key]=updated[key];
  return next;
}
function normalizeState(root){
  root.settings.operationLogOrder??='oldestFirst';root.settings.workerSortOrder??='oldestFirst';root.settings.backupReminderIntervalDays??=3;root.settings.backupReminderTime??='21:00';root.settings.monthlyRules??={...DEFAULT_MONTHLY_RULES};root.settings.weeklyRules??={...DEFAULT_WEEKLY_RULES};
  root.month.rules??={...DEFAULT_MONTHLY_RULES};root.month.kind='monthly';root.openPeriods??={};
  root.weekly??=createWeeklyLedger(date(),root.settings.weeklyRules);root.weekly.month.kind='weekly';root.weekly.month.rules??={...DEFAULT_WEEKLY_RULES};root.weekly.openPeriods??={};
  return root;
}
function periodLabel(period=activeLedger().month){return period.kind==='weekly'?`${period.key} — ${addCalendarDays(period.key,6)}`:period.key;}
function payrollWorkers(){return periodWorkers(activeLedger());}
function keyForDate(iso){return payrollKind==='weekly'?weekStart(iso):iso.slice(0,7);}
function confirmPeriodChange(ledger,key,undoPaid=false){
  const closed=ledger.archives.some(a=>a.key===key);
  const message=undoPaid&&(closed||ledger.month.paidTotals)?t('undoPaidWarning'):closed?t('reopenPeriodWarning'):t('switchPeriodWarning');
  return confirm(message.replace('{target}',key).replace('{current}',ledger.month.key));
}
function periodPicker(){
  const weekly=payrollKind==='weekly';
  const ledger=activeLedger();const saved=[...new Set([ledger.month.key,...Object.keys(ledger.openPeriods??{}),...ledger.archives.map(a=>a.key)])].sort().reverse();
  modal(t('selectPeriod'),`<p class="settings-help">${t('periodPickerHelp')}</p><label for="saved-period">${t('savedPeriods')}</label><select id="saved-period"><option value="">${t('choosePeriodOrNew')}</option>${saved.map(key=>`<option value="${key}">${key} · ${t(ledger.archives.some(a=>a.key===key)?'closedPeriod':'openPeriodStatus')}</option>`).join('')}</select><label for="period-key">${t(weekly?'selectWeekDate':'selectMonth')}</label><input id="period-key" name="key" type="${weekly?'date':'month'}" required value="${weekly?date():date().slice(0,7)}"><label class="row"><span>${t('createNewPeriod')}</span><input type="checkbox" name="createNew"></label><p class="settings-help">${t('createNewPeriodHelp')}</p><label class="row"><span>${t('undoAccidentalPayment')}</span><input type="checkbox" name="undoPaid"></label><p class="settings-help">${t('undoPaymentHelp')}</p><div class="actions">${btn(t('cancel'),'dismiss')}<button class="primary" type="submit">${t('openPeriod')}</button></div>`,async f=>{
    const raw=String(f.get('key')),key=weekly?weekStart(raw):raw,ledger=activeLedger(),exists=saved.includes(key);
    if(!exists&&!f.has('createNew')){dialog.querySelector('#form-error').textContent=t('createNewPeriodHelp');return;}
    if(!exists&&!confirm(t('createNewPeriodConfirm').replace('{target}',key).replace('{current}',ledger.month.key)))return;
    if((key!==ledger.month.key||f.has('undoPaid')&&ledger.month.paidTotals)&&!confirmPeriodChange(ledger,key,f.has('undoPaid')))return;
    const next=selectPeriod(ledger,key,{reopen:ledger.archives.some(a=>a.key===key),undoPaid:f.has('undoPaid')});
    await persist(replaceLedger(state,next));reportContext=null;dialog.close();toast(t('periodChanged'));
  });
  dialog.querySelector('#saved-period').onchange=e=>{if(e.target.value){dialog.querySelector('#period-key').value=e.target.value;dialog.querySelector('[name="createNew"]').checked=false;}};
}
function calendarInfo(){
  const iso=date();
  const monthName=new Intl.DateTimeFormat(state.settings.lang,{month:'long',year:'numeric',calendar:'gregory',timeZone:'UTC'}).format(new Date(iso.slice(0,7)+'-01T12:00:00Z'));
  return `${t('calendarNow')}: ${esc(monthName)} · <bdi>${iso}</bdi>`;
}
function accountingPeriodNote(){
  const period=activeLedger().month;
  if(period.kind==='weekly')return '';
  const bounds=calendarMonthBounds(period.key);
  return `<p class="calendar-period-note">${t('calendarPeriod')}: <bdi>${bounds.start} — ${bounds.end}</bdi> (${num(bounds.days)} ${t('dayUnit')}). ${t('calendarDivisorNote')}</p>`;
}
function periodTransitionNotice(){
  const period=activeLedger().month,calendarKey=period.kind==='weekly'?weekStart(date()):date().slice(0,7);
  if(calendarKey===period.key)return '';
  const label=period.kind==='weekly'?t('weeklyPeriod'):t('month');
  return `<div class="period-transition-notice" role="status"><strong aria-hidden="true">⚠</strong> ${t('periodAdvancedNotice')} · ${esc(label)}: <bdi>${esc(period.key)}</bdi> ${btn(t('reviewPeriod'),'period-picker','compact-button')}</div>`;
}
function scopeTabs(){return `<div class="payroll-tabs" role="group" aria-label="${t('payrollType')}">${['monthly','weekly'].map(kind=>`<button type="button" data-action="scope:${kind}" aria-pressed="${payrollKind===kind}" class="${payrollKind===kind?'active':''}">${t(kind==='weekly'?'weeklyPayroll':'monthlyPayroll')}</button>`).join('')}</div>`;}
function toast(msg){const e=document.querySelector('#toast');e.textContent=msg;e.style.display='block';setTimeout(()=>e.style.display='none',3500);}
async function persist(next,{refresh=true}={}){normalizeState(next);try{await ensureDailyBackup();}catch{}try{await write(next);}catch(e){if(e.message==='conflict'){state=await read();render();toast(t('conflict'));}throw e;}try{await ensureDailyBackup();}catch{toast(t('backupDailyFailure'));}state=next;if(refresh)render();else appearance();}
function appearance(theme=state.settings.theme){
  const root=document.documentElement;
  const dark=theme==='dark'||theme==='system'&&matchMedia('(prefers-color-scheme:dark)').matches;
  root.lang=state.settings.lang;
  root.dir=state.settings.lang==='ar'?'rtl':'ltr';
  root.dataset.theme=dark?'dark':'light';
  root.style.colorScheme=dark?'dark':'light';
  document.body.classList.toggle('dark',dark);
  document.querySelector('meta[name="theme-color"]').content=dark?'#0c1220':'#f3f6fc';
}
function modal(title,body,onSubmit){dialog.className='';dialog.innerHTML=`<form><div class="row dialog-heading"><h2>${esc(title)}</h2><button type="button" data-action="dismiss" aria-label="${t('cancel')}">×</button></div>${body}<p class="error" id="form-error" role="alert"></p></form>`;dialog.querySelector('form').onsubmit=async e=>{e.preventDefault();try{await onSubmit?.(new FormData(e.target));}catch(err){recordDiagnostic('modal-submit',{error:err});dialog.querySelector('#form-error').textContent=t(err.message==='duration'?'durationError':err.message==='advance-period'?'advancePeriodError':err.message==='date'?'dateError':err.message==='missing-period-worker'?'missingPeriodWorker':err.message==='settled-period-debt'?'settledPeriodDebt':['debt','funds'].includes(err.message)?'debtError':'invalid');}};dialog.showModal();dialog.scrollTop=0;}
function actions(){return `<div class="actions">${btn(t('cancel'),'dismiss')}<button class="primary" type="submit">${t('save')}</button></div>`;}
function operationLog(){
  const ledger=activeLedger();
  const rows=sortMonthlyOperations(monthlyOperations({workers:payrollWorkers(),month:ledger.month,debts:ledger.debts,rules:periodRules(ledger.month)}),state.settings.operationLogOrder??'oldestFirst',state.settings.lang);
  const detail=row=>{
    if(row.type==='absence')return `${num(row.value)} ${t('dayUnit')}`;
    if(row.type==='late'||row.type==='overtime'){
      const parts=workDurationParts(row.value);
      return [parts.hours?`${num(parts.hours)} ${t('hourUnit')}`:'',parts.minutes?`${num(parts.minutes)} ${t('minuteUnit')}`:''].filter(Boolean).join(' ')||`0 ${t('hourUnit')}`;
    }
    return row.note?esc(row.note):'—';
  };
  return `<details class="operation-log"><summary><span>${t('operationLog')}</span><span class="operation-log-count">${num(rows.length)}</span><span class="entry-chevron" aria-hidden="true"></span></summary>${rows.length?`<div class="table operation-log-table"><table><thead><tr><th>${t('name')}</th><th>${t('operationType')}</th><th>${t('operationDetail')}</th><th>${t('operationAmount')}</th><th>${t('date')}</th></tr></thead><tbody>${rows.map(row=>`<tr><td>${esc(row.workerName)}</td><td>${t(row.type)}</td><td>${detail(row)}</td><td><strong class="${row.amount<0?'operation-deduction':'operation-addition'}">${row.amount>0?'+':''}${num(row.amount)}</strong></td><td><time datetime="${esc(row.date)}"><bdi>${esc(row.date)}</bdi></time></td></tr>`).join('')}</tbody></table></div>`:`<p>${t('none')}</p>`}</details>`;
}
function sortVisibleWorkers(workers){return sortWorkers(workers,state.settings.workerSortOrder??'oldestFirst',state.settings.lang);}
function render(){appearance();const visibleWorkers=sortVisibleWorkers(payrollWorkers()),pays=payrollWorkers().reduce((a,w)=>a+totals(w,activeLedger().month).payable,0),debts=payrollWorkers().reduce((a,w)=>a+debt(activeLedger(),w.id),0);app.innerHTML=`<div class="shell"><header><div class="brand"><div class="logo">▦</div><div><h1>${t('app')}</h1><small>${t('tag')}</small></div></div><div class="row">${installPrompt?btn(t('install'),'install'):''}${btn(esc(periodLabel())+' · '+t('selectPeriod'),'period-picker','pill period-picker')}${newerVersionAvailable?btn(t('updateReady'),'update-app','primary'):''}</div></header><div class="calendar-info">${calendarInfo()}</div>${periodTransitionNotice()}${(page==='calc'||page==='weekly')?`<div class="row"><div><h2>${t('month')}</h2><p>${t('choose')}</p>${accountingPeriodNote()}</div><div class="actions">${visibleWorkers.length?btn(t('printAll'),'print-all','compact-button'):''}${visibleWorkers.length?btn(t('sharePdfAll'),'share-all-pdf','primary compact-button'):''}${payrollWorkers().length?btn(t('close'),'close','primary'):''}</div></div><div class="grid dashboard-stats"><div class="card stat"><small>${t('workers')}</small><strong>${num(payrollWorkers().length)}</strong></div><div class="card stat"><small>${t('payable')}</small><strong>${amount(pays)}</strong></div><div class="card stat"><small>${t('debts')}</small><strong>${amount(debts)}</strong></div></div>${operationLog()}${visibleWorkers.length?`<ul class="worker-list">${visibleWorkers.map(w=>`<li><button type="button" class="worker-row" data-action="worker:${w.id}"><span class="worker-avatar" aria-hidden="true">${esc(w.name[0])}</span><span class="worker-info"><strong class="worker-name">${esc(w.name)}</strong><span class="worker-finances"><span>${t('payable')}: <strong>${amount(totals(w,activeLedger().month).payable)}</strong></span><span>${t('debts')}: <strong>${amount(debt(activeLedger(),w.id))}</strong></span></span></span><span class="worker-chevron" aria-hidden="true"></span></button></li>`).join('')}</ul>`:`<div class="empty"><h2>${t('empty')}</h2>${btn(t('add'),'add','primary')}</div>`}`:page==='settings'?settings():archives()}</div><nav aria-label="${t('app')}">${['calc','weekly','archive','settings'].map(k=>btn(t(k),`page:${k}`,page===k?'active':'')).join('')}</nav>`;}
function monthlyRulesForm(){
  const rules=state.settings.monthlyRules??DEFAULT_MONTHLY_RULES;
  const hours=workDurationParts(rules.hoursPerDay);
  return `<details class="rule-panel" data-section="monthly-calculation" ${openSettingsGroups.has('monthly-calculation')?'open':''}><summary>${t('monthlyRules')}</summary><form id="monthly-rules" class="rules-form"><p class="settings-help">${t('rulesFormula')}</p><label for="monthly-days">${t('monthlyDays')}</label><input id="monthly-days" name="days" type="number" min="1" max="31" step="1" required value="${rules.days}"><label for="monthly-hours">${t('dailyHours')}</label><input id="monthly-hours" name="hours" type="text" inputmode="decimal" required dir="ltr" value="${hours.hours}.${String(hours.minutes).padStart(2,'0')}"><p class="theme-hint">${t('durationHelp')}</p><label for="monthly-overtime">${t('overtimeFactor')}</label><input id="monthly-overtime" name="overtime" type="number" min="0" max="100" step="0.01" required value="${rules.overtimeMultiplier}"><p class="settings-help">${t('rulesNextPeriod')}</p><label class="row"><span>${t('applyCurrentRules')}</span><input type="checkbox" name="applyCurrent"></label><div class="actions">${btn(t('restoreDefaultRules'),'default-rules','compact-button')}<button class="primary" type="submit">${t('save')}</button></div><p id="rules-error" class="error" role="alert"></p><div class="current-rules"><small>${t('currentMonthRules')}</small>${reports.ruleSummary(periodRules(state.month))}</div></form></details>`;
}
function weeklyRulesForm(){
  const rules=state.settings.weeklyRules??DEFAULT_WEEKLY_RULES,hours=workDurationParts(rules.hoursPerDay);
  return `<details class="rule-panel" data-section="weekly-calculation" ${openSettingsGroups.has('weekly-calculation')?'open':''}><summary>${t('weeklyRules')}</summary><form id="weekly-rules" class="rules-form"><p class="settings-help">${t('weeklyRulesFormula')}</p><label for="weekly-days">${t('weeklyDays')}</label><input id="weekly-days" name="days" type="number" min="0.01" max="7" step="any" required value="${rules.days}"><label for="weekly-hours">${t('dailyHours')}</label><input id="weekly-hours" name="hours" type="text" inputmode="decimal" required dir="ltr" value="${hours.hours}.${String(hours.minutes).padStart(2,'0')}"><p class="theme-hint">${t('durationHelp')}</p><label for="weekly-overtime">${t('overtimeFactor')}</label><input id="weekly-overtime" name="overtime" type="number" min="0" max="100" step="0.01" required value="${rules.overtimeMultiplier}"><p class="settings-help">${t('weeklyRulesNextPeriod')}</p><label class="row"><span>${t('applyCurrentWeeklyRules')}</span><input type="checkbox" name="applyCurrent"></label><div class="actions">${btn(t('restoreWeeklyDefaults'),'default-rules:weekly','compact-button')}<button class="primary" type="submit">${t('save')}</button></div><p id="weekly-rules-error" class="error" role="alert"></p><div class="current-rules"><small>${t('currentWeeklyRules')}</small>${reports.ruleSummary(periodRules(state.weekly.month))}</div></form></details>`;
}
function settings(){
  const icons={workers:'<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 5"/>',preferences:'<path d="M4 7h7m6 0h3M4 17h3m6 0h7"/><circle cx="14" cy="7" r="3"/><circle cx="10" cy="17" r="3"/>',backup:'<path d="M7 15V3m-4 4 4-4 4 4M17 9v12m-4-4 4 4 4-4"/>'};
  const group=(id,title,icon,content,badge='')=>`<details class="settings-group" data-section="${id}" ${openSettingsGroups.has(id)?'open':''}><summary><span class="settings-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[icon]}</svg></span><span class="settings-group-label">${t(title)}</span>${badge?`<span class="settings-count">${badge}</span>`:''}<span class="settings-chevron" aria-hidden="true"></span></summary><div class="settings-group-body">${content}</div></details>`;
  const activeWorkers=sortVisibleWorkers(activeLedger().workers.filter(worker=>worker.active!==false));const workers=`${scopeTabs()}<div class="settings-tools">${btn('+ '+t('add'),'add','primary compact-button')}</div>${activeWorkers.length?`<ul class="worker-list settings-worker-list">${activeWorkers.map(w=>`<li><div class="worker-row settings-worker-row"><span class="worker-avatar" aria-hidden="true">${esc(w.name[0])}</span><span class="worker-info"><strong class="worker-name">${esc(w.name)}</strong><span class="worker-finances"><span>${t('salary')}: <strong>${amount(w.salary)}</strong></span><span>${t('debts')}: <strong>${amount(debt(activeLedger(),w.id))}</strong></span></span></span>${btn(t('edit'),`edit:${w.id}`,'compact-button')}</div></li>`).join('')}</ul>`:`<p class="muted">${t('none')}</p>`}<p class="settings-help">${t('nextSalary')}</p>${reports.ruleSummary(periodRules(activeLedger().month))}`;
  const preferences=`<form id="preferences"><label for="lang">${t('language')}</label><select id="lang" name="lang">${[['ar','العربية'],['tr','Türkçe'],['en','English']].map(([k,v])=>`<option value="${k}" ${state.settings.lang===k?'selected':''}>${v}</option>`).join('')}</select><label for="theme">${t('theme')}</label><select id="theme" name="theme">${['system','light','dark'].map(k=>`<option value="${k}" ${state.settings.theme===k?'selected':''}>${t(k)}</option>`).join('')}</select><p class="theme-hint">${t('themeInstant')}</p><label for="operationLogOrder">${t('operationLogOrder')}</label><select id="operationLogOrder" name="operationLogOrder">${['oldestFirst','newestFirst','alphabetical'].map(k=>`<option value="${k}" ${(state.settings.operationLogOrder??'oldestFirst')===k?'selected':''}>${t(k)}</option>`).join('')}</select><label for="workerSortOrder">${t('workerSortOrder')}</label><select id="workerSortOrder" name="workerSortOrder">${['oldestFirst','newestFirst','alphabetical'].map(k=>`<option value="${k}" ${(state.settings.workerSortOrder??'oldestFirst')===k?'selected':''}>${t(k)}</option>`).join('')}</select><label for="backupReminderIntervalDays">${t('backupReminderFrequency')}</label><select id="backupReminderIntervalDays" name="backupReminderIntervalDays">${[3,1].map(days=>`<option value="${days}" ${Number(state.settings.backupReminderIntervalDays??3)===days?'selected':''}>${t(days===1?'daily':'everyThreeDays')}</option>`).join('')}</select><label for="backupReminderTime">${t('backupReminderTime')}</label><input id="backupReminderTime" name="backupReminderTime" type="time" required value="${esc(state.settings.backupReminderTime??'21:00')}"><p class="settings-help">${t('backupReminderSettingsHelp')}</p><div class="actions"><button class="primary" type="submit">${t('save')}</button></div></form>${lockSettings()}${monthlyRulesForm()}${weeklyRulesForm()}`;
  const diagnostics=`<p class="settings-help">${t('diagnosticsDescription')}</p>${btn(t('openDiagnostics'),'diagnostics','compact-button')}`;
  const backup=`<p class="settings-help">${t('copyAllDescription')}</p><div class="backup-actions">${btn(t('copyAllData'),'copy-all','primary')}${btn(t('pasteAllData'),'import-code')}</div><p class="settings-help">${t('local')}</p><div class="backup-actions">${btn(t('backup'),'backup')}${btn(t('restore'),'restore')} ${btn(t('localRestore'),'restore-local')}</div><p class="settings-help">${t('calendarReminderHelp')}</p><div class="backup-actions">${btn(t('calendarReminder'),'calendar-reminder','primary')}</div><input type="file" id="restore-file" accept="application/json" hidden>`;
  return `<h2>${t('settings')}</h2><div class="settings-groups">${group('workers','workers','workers',workers,num(state.workers.filter(w=>w.active!==false).length+state.weekly.workers.filter(w=>w.active!==false).length))}${group('preferences','preferences','preferences',preferences)}${group('backup','backupRestore','backup',backup)}${group('diagnosticsTitle','diagnosticsTitle','preferences',diagnostics)}</div><div class="app-update-row"><small>${t('version')} ${APP_VERSION}</small>${btn(t('updateApp'),'update-app','compact-button')}</div>`;
}
function table(entries,editable=false){return entries.length?`<div class="table"><table><thead><tr><th>${t('date')}</th><th>${t('activity')}</th><th>${t('value')}</th><th>${t('note')}</th></tr></thead><tbody>${entries.map(x=>`<tr><td>${esc(x.date)}</td><td>${t(x.type)}</td><td>${amount(x.value)}</td><td>${esc(x.note)}</td>${(editable===true||editable==='debt'&&x.type==='cash'&&x.month===activeLedger().month.key)?`<td>${btn(t('editEntryAction'),`edit-entry:${x.id}`)}${btn(t('delete'),`remove:${x.id}`,'danger')}</td>`:''}</tr>`).join('')}</tbody></table></div>`:`<p>${t('none')}</p>`;}
function worker(id){
  selected=id;
  reportContext={type:'worker',id};
  const w=activeLedger().workers.find(w=>w.id===id),s=totals(w,activeLedger().month);
  const entries=activeLedger().month.entries.filter(x=>x.workerId===id);
  modal(w.name,`<div class="profile-month">${btn(esc(periodLabel())+' · '+t('selectPeriod'),'period-picker','pill period-picker')} ${btn(t('printStatement'),'print','no-print')}${btn(t('sharePdf'),'share-pdf','primary')}</div><div class="profile-balances"><div class="balance-primary"><span>${t('payable')}</span><strong>${amount(s.payable)}</strong></div><div><span>${t('debts')}</span><strong>${amount(debt(activeLedger(),id))}</strong></div></div>${s.previousPaid?`<p class="notice">${t('previouslyPaid')}: ${amount(s.previousPaid)}. ${t('priorPaymentNote')}</p>`:''}${s.deficit?`<p class="pending-deficit">${t('pendingDeficit')}: ${amount(s.deficit)}</p>`:''}${reports.ruleSummary(periodRules(activeLedger().month))}${reports.attendanceCards(w,entries,s.salary,periodRules(activeLedger().month))}<section class="profile-section"><h3>${t('recordActivity')}</h3><div class="quick-actions">${['absence','late','overtime','extra','advance','convert','deduct','cash'].map(k=>btn(t(k),`entry:${k}`)).join('')}</div></section>${reports.salarySummary(s)}<section class="profile-section"><h3>${t('activity')}</h3>${reports.activityGroups(entries,s.salary,true,periodRules(activeLedger().month))}</section><details class="profile-section debt-details"><summary>${t('debtHistory')}</summary>${table(activeLedger().debts.filter(x=>x.workerId===id),'debt')}</details>`);
  dialog.className='worker-dialog';
}

async function requestDeleteWorker(id){
  if(deletingWorkers.has(id))return;
  const worker=activeLedger().workers.find(item=>item.id===id);
  if(!worker)throw Error('worker');
  if(!confirm(`${worker.name}\n\n${t('deleteWorkerNote')}`))return;
  deletingWorkers.add(id);
  try{
    const next=structuredClone(state);
    const updated=removeWorker(activeLedger(next),id);
    await persist(replaceLedger(next,updated));
    if(selected===id)selected=null;
    reportContext=null;
    if(dialog.open)dialog.close();
    toast(t('workerDeleted'));
  }finally{
    deletingWorkers.delete(id);
  }
}

function entry(type,editing=null){
  dialog.close();
  const isDuration=['late','overtime'].includes(type);
  const sources=activeLedger().month.entries.filter(x=>x.workerId===selected&&x.type==='advance').map(x=>({...x,remaining:round(x.value-activeLedger().month.entries.filter(c=>c.type==='convert'&&c.sourceId===x.id).reduce((a,c)=>a+c.value,0))})).filter(x=>x.remaining>0);
  const valueField=isDuration
    ? `<input id="value" name="value" type="text" required inputmode="decimal" dir="ltr" placeholder="0.30" aria-describedby="duration-help"><p id="duration-help" class="duration-help">${t('durationHelp')}</p>`
    : `<input id="value" name="value" type="number" required min="${type==='absence'&&payrollKind!=='weekly'?1:0.01}" step="${type==='absence'&&payrollKind!=='weekly'?1:'any'}" inputmode="decimal">`;
  modal(editing?t('editEntryAction')+' · '+t(type):t(type),`${type==='convert'&&!editing?`<label for="sourceId">${t('source')}</label><select required id="sourceId" name="sourceId">${sources.map(x=>`<option value="${x.id}">${esc(x.date)} · ${num(x.remaining)}</option>`).join('')}</select>`:''}<label for="value">${t(type==='absence'?'days':isDuration?'hours':'value')}</label>${valueField}${field('date','date',editing?.date??date(),'required')}<p class="settings-help">${t('entryDateHelp')}</p>${field('note','text',editing?.note??'')}${actions()}`,async f=>{
    const iso=String(f.get('date'));if(!validIsoDate(iso))throw Error('date');
    const value=isDuration?parseWorkDuration(f.get('value')):Number(f.get('value'));
    if(editing){try{await persist(replaceLedger(state,updateEntry(activeLedger(),editing.id,{value,date:iso,note:f.get('note')})));dialog.close();worker(selected);}catch{dialog.querySelector('#form-error').textContent=t('linked');}return;}
    const ledger=activeLedger();
    addEntry(ledger,{id:uuid(),workerId:selected,type,value,date:iso,recordedAt:new Date().toISOString(),accountingPeriod:ledger.month.key,note:f.get('note'),...(type==='convert'?{sourceId:f.get('sourceId')}:{})});
    await persist(replaceLedger(state,ledger));dialog.close();worker(selected);
  });
  if(editing){const parts=isDuration?workDurationParts(editing.value):null;dialog.querySelector('#value').value=isDuration?parts.hours+'.'+String(parts.minutes).padStart(2,'0'):editing.value;}
  dialog.querySelector('#value').focus();
}
function editWorker(id){const w=activeLedger().workers.find(x=>x.id===id);const current=w?(activeLedger().month.salaries[id]??w.salary):0;modal(t(w?'edit':'add'),`${field('name','text',w?.name??'','required maxlength="80"')}${field('salary','number',w?current:'','required min="0" step="0.01"')}${w?`<label for="salary-effective">${t('salaryEffective')}</label><select id="salary-effective" name="effective"><option value="current">${t('salaryCurrentPeriod')}</option><option value="next" selected>${t('salaryNextPeriod')}</option></select>`:` ${field('opening','number',0,'min="0" step="0.01" required')}`}${actions()}${w?`<div class="worker-delete-area">${btn(t('deleteWorker'),`delete-worker:${w.id}`,'danger')}</div>`:''}`,async f=>{const next=structuredClone(state),ledger=activeLedger(next),name=String(f.get('name')).trim(),salary=Number(f.get('salary')),opening=Number(f.get('opening')??0);if(!name||!Number.isFinite(salary)||salary<0||!Number.isFinite(opening)||opening<0)throw Error('invalid');if(w){const updated=setWorkerSalary(ledger,id,salary,String(f.get('effective')));updated.workers.find(x=>x.id===id).name=name;await persist(replaceLedger(next,updated));}else{const wid=uuid();ledger.workers.push({id:wid,name,salary,active:true});ledger.month.salaries[wid]=salary;if(ledger.month.workerIds)ledger.month.workerIds.push(wid);if(opening)ledger.debts.push({id:uuid(),workerId:wid,type:'opening',value:opening,date:date(),note:''});await persist(next);}dialog.close();if(w){page='settings';render();toast(t(f.get('effective')==='current'?'salaryUpdatedCurrent':'salaryUpdatedNext'));}});}
function archives(){return `<h2>${t('archive')}</h2>${scopeTabs()}${activeLedger().archives.length?activeLedger().archives.map((a,i)=>`<div class="card row archive-item"><div><h3>${esc(periodLabel(a))}</h3><small>${esc(a.closedAt.slice(0,10))} · ${t('paid')}: ${amount(a.workers.reduce((s,w)=>s+w.payable,0))}</small></div><div class="actions">${btn(t('viewStatement'),`archive:${i}`)}</div></div>`).join(''):`<div class="empty">${t('none')}</div>`}`;}
function archive(i){
  const a=activeLedger().archives[i];reportContext={type:'archive',index:i};
  const entries=[...a.entries,...(a.debtEntries??[]).filter(e=>e.type==='cash')];
  modal(periodLabel(a),`<div class="archive-toolbar">${btn(t('printAll'),'print','compact-button')}${btn(t('sharePdfAll'),'share-pdf','primary')}</div>${a.workers.map(w=>`<details class="archive-worker"><summary><span class="archive-worker-name">${esc(w.name)}<small>${t('debts')}: ${amount(w.debtAfter??w.debtBefore)}</small></span><span class="archive-worker-paid"><small>${t(w.previousPaid?'paidInClosing':'paid')}</small><strong>${amount(w.payable)}</strong></span><span class="entry-chevron" aria-hidden="true"></span></summary>${reports.workerReport({worker:w,summary:w,entries,month:periodLabel(a),balance:w.debtAfter??w.debtBefore,paid:true,rules:periodRules(a)})}</details>`).join('')}`);
  dialog.className='archive-dialog';
}
function reportMarkup(context=reportContext){
  if(context?.type==='archive'){
    const a=activeLedger().archives[context.index];if(!a)return '';
    const entries=[...a.entries,...(a.debtEntries??[]).filter(e=>e.type==='cash')];
    return sortVisibleWorkers(a.workers).map(w=>reports.workerReport({worker:w,summary:w,entries,month:periodLabel(a),balance:w.debtAfter??w.debtBefore,paid:true,rules:periodRules(a)})).join('');
  }
  const workers=context?.type==='worker'?payrollWorkers().filter(w=>w.id===context.id):sortVisibleWorkers(payrollWorkers());
  const entries=[...activeLedger().month.entries,...activeLedger().debts.filter(e=>e.type==='cash'&&e.month===activeLedger().month.key)];
  return workers.map(w=>reports.workerReport({worker:w,summary:totals(w,activeLedger().month),entries,month:periodLabel(),balance:debt(activeLedger(),w.id),rules:periodRules(activeLedger().month)})).join('');
}
function buildPrintReport(context=reportContext){
  let root=document.querySelector('#print-root');
  if(!root){root=document.createElement('div');root.id='print-root';document.body.append(root);}
  root.innerHTML=reportMarkup(context);
  return root;
}
let pdfExportInProgress=false;
let lastDiagnosticReport='';
function showDiagnostics(){
  lastDiagnosticReport=JSON.stringify(getDiagnosticReport(APP_VERSION),null,2);
  modal(t('diagnosticsTitle'),`<p class="settings-help">${t('diagnosticsPrivacy')}</p><pre class="diagnostic-report" dir="ltr">${esc(lastDiagnosticReport)}</pre><div class="actions">${btn(t('copyDiagnostics'),'copy-diagnostics','primary')}${btn(t('diagnosticsTitleClose'),'dismiss')}</div>`);
}
async function copyDiagnostics(){
  if(!lastDiagnosticReport)return;
  try{await navigator.clipboard.writeText(lastDiagnosticReport);toast(t('diagnosticsCopied'));}
  catch{modal(t('diagnosticsTitle'),`<p>${t('diagnosticsCopyFallback')}</p><textarea id="diagnostics-copy-fallback" rows="10" readonly dir="ltr">${esc(lastDiagnosticReport)}</textarea><div class="actions">${btn(t('diagnosticsTitleClose'),'dismiss')}</div>`);const field=dialog.querySelector('#diagnostics-copy-fallback');field?.focus();field?.select();}
}
async function sharePdf(){
  if(pdfExportInProgress)return;
  let stage='report';
  let wrapper=null;
  const context=reportContext??{type:'all'};
  try{
    stage='report';
    const markup=reportMarkup(context);
    if(!markup){toast(t('none'));return;}
    stage='library';
    if(typeof window.html2pdf!=='function')throw Object.assign(new Error('PDF library unavailable'),{pdfStage:'library'});
    pdfExportInProgress=true;
    stage='prepare';
    wrapper=document.createElement('div');wrapper.className='pdf-export';wrapper.innerHTML=markup;
    // Keep the source in the viewport: html2canvas can fail or produce an empty
    // canvas when its target is positioned thousands of pixels off-screen.
    Object.assign(wrapper.style,{position:'static',width:'186mm',minHeight:'10mm',padding:'0',margin:'0',background:'#fff',color:'#111',visibility:'hidden',opacity:'0',pointerEvents:'none',overflow:'visible'});
    document.body.append(wrapper);
    stage='fonts';
    if(document.fonts?.ready)await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const filename=`workers-ledger-${context.type==='worker'?'worker-':''}${date()}.pdf`;
    stage='render';
    const pdfCloneMetrics={};
    const sourceMetrics={
      reportTextChars:(wrapper.innerText||wrapper.textContent||'').trim().length,
      reportElements:wrapper.querySelectorAll('*').length,
      reportBlocks:wrapper.querySelectorAll('.worker-report').length,
      reportTables:wrapper.querySelectorAll('table').length,
      reportRows:wrapper.querySelectorAll('tr').length,
      wrapperWidth:Math.round(wrapper.getBoundingClientRect().width),
      wrapperHeight:Math.round(wrapper.getBoundingClientRect().height)
    };
    stage='render';
    const worker=window.html2pdf().set({
      margin:[10,10,10,10],filename,
      image:{type:'jpeg',quality:0.96},
      html2canvas:{
        scale:1.5,useCORS:true,backgroundColor:'#ffffff',
        scrollX:0,scrollY:0,windowWidth:Math.max(document.documentElement.clientWidth,wrapper.scrollWidth),
        onclone:clonedDocument=>{
          // html2pdf places its cloned container inside an off-screen, clipped overlay.
          // Bring that overlay into the clone viewport so html2canvas can capture the full report.
          const overlay=clonedDocument.querySelector('.html2pdf__overlay');
          if(overlay)Object.assign(overlay.style,{position:'fixed',left:'0',right:'auto',top:'0',bottom:'auto',width:'max-content',height:'auto',overflow:'visible'});
          const cloned=clonedDocument.querySelector('.html2pdf__container .pdf-export');
          if(cloned){
            cloned.style.opacity='1';cloned.style.visibility='visible';cloned.style.position='static';cloned.style.left='auto';cloned.style.top='auto';cloned.style.zIndex='auto';cloned.style.pointerEvents='auto';
            const rect=cloned.getBoundingClientRect();
            const parent=cloned.closest('.html2pdf__container')||cloned.parentElement;
            const parentRect=parent?.getBoundingClientRect();
            const metrics={
              cloneFound:1,
              cloneClientWidth:cloned.clientWidth,
              cloneClientHeight:cloned.clientHeight,
              cloneScrollWidth:cloned.scrollWidth,
              cloneScrollHeight:cloned.scrollHeight,
              cloneOffsetWidth:cloned.offsetWidth,
              cloneOffsetHeight:cloned.offsetHeight,
              cloneRectWidth:Math.round(rect.width),
              cloneRectHeight:Math.round(rect.height),
              cloneParentClientWidth:parent?.clientWidth||0,
              cloneParentClientHeight:parent?.clientHeight||0,
              cloneParentScrollWidth:parent?.scrollWidth||0,
              cloneParentScrollHeight:parent?.scrollHeight||0,
              cloneParentRectWidth:Math.round(parentRect?.width||0),
              cloneParentRectHeight:Math.round(parentRect?.height||0),
              cloneDisplayNone:getComputedStyle(cloned).display==='none'?1:0,
              cloneVisibilityHidden:getComputedStyle(cloned).visibility==='hidden'?1:0,
              cloneOpacity:Math.round((Number.parseFloat(getComputedStyle(cloned).opacity)||0)*1000)
            };
            Object.assign(pdfCloneMetrics,metrics);
          }else{
            pdfCloneMetrics.cloneFound=0;
          }
        }
      },
      jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},
      pagebreak:{mode:['css','legacy'],avoid:['tr','table','h3']}
    }).from(wrapper).toPdf();
    const pdf=await worker.get('pdf');
    const canvas=await worker.get('canvas');
    stage='blob';
    if(!pdf||typeof pdf.output!=='function')throw Error('PDF engine returned no document');
    const blob=pdf.output('blob');
    if(!(blob instanceof Blob)||blob.size===0)throw Error('PDF output is empty');
    let canvasNonWhiteSamples=-1,canvasSampleCount=0;
    if(canvas&&canvas.width>0&&canvas.height>0){
      try{
        const context2d=canvas.getContext('2d',{willReadFrequently:true});
        if(context2d){
          const grid=20;
          for(let y=0;y<grid;y++)for(let x=0;x<grid;x++){
            const px=Math.min(canvas.width-1,Math.floor((x+0.5)*canvas.width/grid));
            const py=Math.min(canvas.height-1,Math.floor((y+0.5)*canvas.height/grid));
            const pixel=context2d.getImageData(px,py,1,1).data;
            canvasSampleCount++;
            if(pixel[3]>0&&(pixel[0]<245||pixel[1]<245||pixel[2]<245))canvasNonWhiteSamples++;
          }
        }
      }catch{canvasNonWhiteSamples=-1;}
    }
    const pdfPages=Number(pdf.internal?.getNumberOfPages?.())||0;
    const pdfPageStreams=Array.isArray(pdf.internal?.pages)?pdf.internal.pages:null;
    let pdfPageStreamCount=pdfPageStreams?Math.max(0,pdfPageStreams.length-1):-1;
    let pdfPageContentEntries=0,pdfPageContentChars=0,pdfPageNonemptyCount=0;
    let pdfTextOperators=0,pdfImageOperators=0,pdfPathOperators=0;
    if(pdfPageStreams){
      for(let pageIndex=1;pageIndex<pdfPageStreams.length;pageIndex++){
        const page=pdfPageStreams[pageIndex];
        if(!Array.isArray(page))continue;
        let pageChars=0;
        for(const command of page){
          if(typeof command!=='string')continue;
          pdfPageContentEntries++;pageChars+=command.length;
          pdfTextOperators+=(command.match(/\b(?:BT|Tj|TJ|ET)\b/g)||[]).length;
          pdfImageOperators+=(command.match(/\bDo\b/g)||[]).length;
          pdfPathOperators+=(command.match(/\b(?:re|m|l|c|h|S|s|f|F|B|b)\b/g)||[]).length;
        }
        pdfPageContentChars+=pageChars;
        if(pageChars>0)pdfPageNonemptyCount++;
      }
    }
    const pdfCurrentPage=Number(pdf.internal?.getCurrentPageInfo?.().pageNumber)||0;
    const renderMetrics={...sourceMetrics,...pdfCloneMetrics,canvasExists:canvas?1:0,canvasWidth:Number(canvas?.width)||0,canvasHeight:Number(canvas?.height)||0,canvasNonWhiteSamples,canvasSampleCount,pdfPages,pdfPageStreamCount,pdfPageContentEntries,pdfPageContentChars,pdfPageNonemptyCount,pdfTextOperators,pdfImageOperators,pdfPathOperators,pdfCurrentPage,blobBytes:blob.size};
    const renderCode=sourceMetrics.reportTextChars===0||sourceMetrics.reportBlocks===0?'PDF_SOURCE_EMPTY':pdfPages===0?'PDF_PAGES_MISSING':pdfPageStreams===null?'PDF_PAGE_STREAMS_UNAVAILABLE':pdfPageContentEntries===0||pdfPageContentChars===0?'PDF_PAGE_CONTENT_EMPTY':pdfTextOperators+pdfImageOperators+pdfPathOperators===0?'PDF_PAGE_NO_DRAW_OPERATORS':'PDF_PAGE_DRAW_OPERATORS_PRESENT';
    recordDiagnostic('pdf-render-metrics',{stage:'render',code:renderCode,metrics:renderMetrics});
    stage='share';
    const canShareFiles=typeof File==='function'&&typeof navigator.share==='function'&&typeof navigator.canShare==='function';
    if(canShareFiles){
      const file=new File([blob],filename,{type:'application/pdf'});
      let shareSupported=false;
      try{shareSupported=navigator.canShare({files:[file]});}catch(error){recordDiagnostic('pdf-share-capability',{stage:'share',error});console.warn('PDF file sharing capability check failed',error?.name||'Error');}
      if(shareSupported){
        try{await navigator.share({files:[file],title:t('sharePdf')});toast(t('pdfReady'));return;}
        catch(error){
          if(error?.name==='AbortError')return;
          recordDiagnostic('pdf-share-fallback',{stage:'share',error});
          console.warn('Native PDF sharing failed; falling back to file download',error?.name||'Error');
        }
      }
    }
    stage='download';
    downloadPdf(blob,filename);
    toast(t('pdfReady'));
  }catch(error){
    const failedStage=error?.pdfStage||stage;
    const labels={report:'بناء التقرير',library:'تحميل مكتبة PDF',prepare:'تجهيز التقرير',fonts:'تحميل الخطوط وتجهيز الصفحة',render:'تحويل التقرير إلى PDF',blob:'إنشاء ملف PDF النهائي',share:'مشاركة الملف',download:'تنزيل الملف'};
    // Log only the failing stage and error class; never log report markup or payroll data.
    recordDiagnostic('pdf-export',{stage:failedStage,error,libraryType:typeof window.html2pdf});
    console.error('PDF export failed at stage:',failedStage,'error:',error?.name||'Error');
    toast(`${t('pdfError')} · ${labels[failedStage]||failedStage}`);
  }finally{
    wrapper?.remove();
    pdfExportInProgress=false;
  }
}
function downloadPdf(blob,filename){
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=filename;a.rel='noopener';
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

window.addEventListener('beforeprint',()=>{buildPrintReport(reportContext);restoreDialogAfterPrint=dialog.open;if(dialog.open)dialog.close();});
window.addEventListener('afterprint',()=>{if(restoreDialogAfterPrint){dialog.showModal();restoreDialogAfterPrint=false;}});
function review(){if(!payrollWorkers().length)return;modal(t('review'),`<p class="notice">${t('closeNote')}</p><div class="table"><table><thead><tr><th>${t('name')}</th><th>${t('payable')}</th><th>${t('deficit')}</th></tr></thead><tbody>${payrollWorkers().map(w=>{const s=totals(w,activeLedger().month);return `<tr><td>${esc(w.name)}</td><td>${amount(s.payable)}</td><td>${amount(s.deficit)}</td></tr>`}).join('')}</tbody></table></div><div class="actions">${btn(t('cancel'),'dismiss')}<button class="primary" type="submit">${t('confirm')}</button></div>`,async()=>{const ledger=structuredClone(activeLedger());(payrollKind==='weekly'?closeWeek:closeMonth)(ledger);await persist(replaceLedger(state,ledger));dialog.close();toast(t('saved'));});}
async function copyAllData(){
  // Read the latest stored snapshot so another window's saved records are included.
  const latest=await read();
  const code=await createPortableTransferCode(latest??state);
  try{
    if(!navigator.clipboard?.writeText)throw Error('clipboard');
    await navigator.clipboard.writeText(code);toast(t('allDataCopied')+' · '+num(code.length)+' '+t('codeCharacters'));
  }catch{
    modal(t('copyAllData'),`<p class="settings-help">${t('manualCopyHelp')} (${num(code.length)} ${t('codeCharacters')})</p><label for="manual-copy-text">${t('fullDataCode')}</label><textarea id="manual-copy-text" readonly dir="ltr" spellcheck="false">${esc(code)}</textarea><div class="actions"><button type="button" id="manual-copy-button" class="primary">${t('copyAllData')}</button>${btn(t('cancel'),'dismiss')}</div>`);
    const input=dialog.querySelector('#manual-copy-text');input.focus();input.select();
    dialog.querySelector('#manual-copy-button').onclick=()=>{
      input.focus();input.select();input.setSelectionRange(0,input.value.length);
      try{if(document.execCommand('copy'))toast(t('allDataCopied'));}catch{/* Native selection remains available. */}
    };
  }
}
function importCodeDialog(){
  modal(t('pasteAllData'),`<p class="settings-help">${t('pasteAllDescription')}</p><label for="transfer-input">${t('fullDataCode')}</label><textarea id="transfer-input" name="code" required dir="ltr" spellcheck="false" autocomplete="off" placeholder="WORKERS-LEDGER-…"></textarea><p id="code-length" class="settings-help" role="status"></p><p id="paste-help" class="settings-help" role="status"></p><div class="actions">${btn(t('pasteClipboard'),'paste-code')}<button class="primary" type="submit">${t('previewRestore')}</button>${btn(t('cancel'),'dismiss')}</div>`,async f=>{
    let candidate;
    try{candidate=await parsePortableTransferCode(f.get('code'));}catch(error){const key={'backup-empty':'backupEmpty','backup-incomplete':'backupIncomplete','backup-format':'backupFormat','backup-schema':'backupSchema','backup-version':'backupVersion'}[error.code]??'restoreError';dialog.querySelector('#form-error').textContent=t(key);return;}
    dialog.close();confirmCodeRestore(candidate);
  });
  const input=dialog.querySelector('#transfer-input');input.oninput=updateCodeLength;input.focus();
}
function updateCodeLength(){const input=dialog.querySelector('#transfer-input'),output=dialog.querySelector('#code-length');if(input&&output)output.textContent=t('codeLength')+': '+num(input.value.length)+' '+t('codeCharacters');}
async function pasteCode(){
  const input=dialog.querySelector('#transfer-input');if(!input)return;
  try{
    if(!navigator.clipboard?.readText)throw Error('clipboard');
    input.value=await navigator.clipboard.readText();updateCodeLength();input.focus();
  }catch{dialog.querySelector('#paste-help').textContent=t('manualPasteHelp');input.focus();}
}
async function localBackupDialog(){
  const backups=await listBackups();
  if(!backups.length){toast(t('localBackupNone'));return;}
  const options=backups.map((item,index)=>`<option value="${esc(item.id)}">${index+1}. ${esc(item.createdAt.replace('T',' ').slice(0,16))} · ${item.reason==='daily'?t('dailyBackupLabel'):t('preRestoreBackupLabel')}</option>`).join('');
  modal(t('restore'),`<p class="settings-help">اختر نسخة محفوظة على هذا الجهاز. سيتم حفظ نسخة أمان من البيانات الحالية قبل الاستعادة.</p><label for="local-backup-id">النسخة المحلية</label><select id="local-backup-id" name="id" required>${options}</select><div class="actions">${btn(t('cancel'),'dismiss')}<button class="primary" type="submit">${t('restore')}</button></div>`,async form=>{
    const item=await readBackup(String(form.get('id')));
    if(!item||!valid(item.state)){dialog.querySelector('#form-error').textContent=t('localBackupInvalid');return;}
    dialog.close();confirmCodeRestore(item.state);
  });
}
function confirmCodeRestore(candidate){
  const summary=transferSummary(candidate);
  const labels={monthlyWorkers:'monthlyPayroll',weeklyWorkers:'weeklyPayroll',openEntries:'openEntries',debtRecords:'debtRecords',archivedPeriods:'archivedPeriods'};
  modal(t('previewRestore'),`<p class="notice">${t('replaceAllNotice')}</p><dl class="salary-breakdown">${Object.entries(summary).map(([key,value])=>`<div><dt>${t(labels[key])}</dt><dd>${num(value)}</dd></div>`).join('')}</dl><div class="actions">${btn(t('cancel'),'dismiss')}<button class="primary" type="submit">${t('restoreAllData')}</button></div>`,async()=>{
    try{await createSafetyBackup('pre-restore');}catch{dialog.querySelector('#form-error').textContent=t('preRestoreBackupFailure');return;}
    candidate=prepareRestore(candidate,state);
    // Import every copied record; retention cleanup is not part of the restore operation.
    await persist(candidate);reportContext=null;selected=null;dialog.close();toast(t('allDataRestored'));
  });
}
function downloadCalendarReminder(){const intervalDays=Number(state.settings.backupReminderIntervalDays??3),time=state.settings.backupReminderTime??'21:00',content=createBackupReminderIcs({intervalDays,time,title:t('calendarReminderTitle'),description:t('calendarReminderDescription')});const blob=new Blob([content],{type:'text/calendar;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='workers-ledger-backup-reminder.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast(t('calendarReminderDownloaded'));}
async function download(){const latest=await read()??state,blob=new Blob([JSON.stringify(latest,null,2)],{type:'application/json'}),file=new File([blob],`workers-ledger-${date()}.json`,{type:'application/json'});if(navigator.canShare?.({files:[file]})&&navigator.share){try{await navigator.share({files:[file],title:'Workers Ledger backup'});toast(t('shareBackupReady'));return;}catch(error){if(error.name==='AbortError')return;}}const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-action]');if(!b)return;if(b.closest('form'))b.type='button';const [action,id]=b.dataset.action.split(':');try{if(action==='page'){page=id;if(id==='calc')payrollKind='monthly';if(id==='weekly')payrollKind='weekly';reportContext=null;render();}else if(action==='scope'){payrollKind=id;reportContext=null;render();}else if(action==='period-picker'){if(dialog.open)dialog.close();periodPicker();}else if(action==='dismiss')dialog.close();else if(action==='worker')worker(id);else if(action==='edit-entry'){const existing=activeLedger().month.entries.find(e=>e.id===id)??activeLedger().debts.find(e=>e.id===id&&e.type==='cash'&&e.month===activeLedger().month.key);if(existing){selected=existing.workerId;entry(existing.type,existing);}}else if(action==='entry')entry(id);else if(action==='add')editWorker();else if(action==='edit')editWorker(id);else if(action==='salary')editSalary(id);else if(action==='delete-worker')await requestDeleteWorker(id);else if(action==='close')review();else if(action==='archive')archive(Number(id));else if(action==='remove'&&confirm(t('deleteEntry'))){try{await persist(replaceLedger(state,removeEntry(activeLedger(),id)));dialog.close();worker(selected);}catch{toast(t('linked'));}}else if(action==='default-rules'){const prefix=id==='weekly'?'weekly':'monthly';document.querySelector('#'+prefix+'-days').value=prefix==='weekly'?6:30;document.querySelector('#'+prefix+'-hours').value='10.00';document.querySelector('#'+prefix+'-overtime').value=1.5;}else if(action==='update-app')location.assign('./update.html?v='+APP_VERSION);else if(action==='copy-all')await copyAllData();else if(action==='import-code')importCodeDialog();else if(action==='paste-code')await pasteCode();else if(action==='backup')download();else if(action==='calendar-reminder')downloadCalendarReminder();else if(action==='restore')document.querySelector('#restore-file').click();else if(action==='restore-local')await localBackupDialog();else if(action==='print'){buildPrintReport(reportContext);window.print();}else if(action==='print-all'){reportContext={type:'all'};buildPrintReport(reportContext);window.print();}else if(action==='share-all-pdf'){reportContext={type:'all'};await sharePdf();}else if(action==='share-pdf')await sharePdf();else if(action==='diagnostics')showDiagnostics();else if(action==='copy-diagnostics')await copyDiagnostics();else if(action==='install'){await installPrompt.prompt();installPrompt=null;render();}}catch(error){recordDiagnostic('user-action',{stage:action,error});toast(t('invalid'));}});
document.addEventListener('toggle',e=>{
  if(!e.target.matches?.('.settings-group,.rule-panel')||!e.target.isConnected)return;
  const key=e.target.dataset.section;
  if(e.target.open)openSettingsGroups.add(key);else openSettingsGroups.delete(key);
},true);
document.addEventListener('submit',async e=>{
  if(!['monthly-rules','weekly-rules'].includes(e.target.id))return;
  const weekly=e.target.id==='weekly-rules';
  e.preventDefault();const f=new FormData(e.target);
  const error=document.querySelector(weekly?'#weekly-rules-error':'#rules-error');error.textContent='';
  try{
    const rules={days:Number(f.get('days')),hoursPerDay:parseWorkDuration(f.get('hours')),overtimeMultiplier:Number(f.get('overtime'))};
    const applyCurrent=f.has('applyCurrent');
    const next=(weekly?setWeeklyRules:setMonthlyRules)(state,rules,applyCurrent);
    if(applyCurrent&&(weekly?state.weekly.month:state.month).entries.length&&!confirm(t(weekly?'recalculateWeeklyConfirm':'recalculateRulesConfirm')))return;
    await persist(next);toast(t(weekly?(applyCurrent?'weeklyRulesApplied':'weeklyRulesSaved'):(applyCurrent?'rulesApplied':'rulesSaved')));
  }catch(err){recordDiagnostic('rules-submit',{error:err});error.textContent=t(err.message==='duration'?'durationError':weekly?'weeklyRulesError':'rulesError');}
});
document.addEventListener('submit',async e=>{if(e.target.id!=='preferences')return;e.preventDefault();const f=new FormData(e.target);try{const next=structuredClone(state);next.settings={...next.settings,lang:f.get('lang'),theme:f.get('theme'),operationLogOrder:f.get('operationLogOrder'),workerSortOrder:f.get('workerSortOrder'),backupReminderIntervalDays:Number(f.get('backupReminderIntervalDays')),backupReminderTime:String(f.get('backupReminderTime'))};if(![1,3].includes(next.settings.backupReminderIntervalDays)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(next.settings.backupReminderTime))throw Error('invalid');await persist(next);toast(t('saved'));}catch(error){recordDiagnostic('preferences-submit',{error});toast(t('invalid'));}});
document.addEventListener('change',async e=>{
  if(e.target.id!=='theme')return;
  const select=e.target,theme=select.value;
  if(!['system','light','dark'].includes(theme))return;
  select.disabled=true;
  try{
    const next=structuredClone(state);next.settings.theme=theme;
    // Apply immediately, and keep any unsaved settings inputs in place.
    appearance(theme);
    await persist(next,{refresh:false});
  }catch(error){
    recordDiagnostic('theme-change',{error});select.value=state.settings.theme;appearance();toast(t('invalid'));
  }finally{select.disabled=false;}
});
document.addEventListener('change',async e=>{if(e.target.id!=='restore-file'||!e.target.files[0])return;try{const next=JSON.parse(await e.target.files[0].text());if(!valid(next))throw Error();if(confirm(t('restoreNote'))){try{await createSafetyBackup('pre-restore');}catch{throw Error('pre-restore-backup');}await persist(prepareRestore(next,state));}}catch(error){recordDiagnostic('backup-restore',{error});toast(t('restoreError'));}e.target.value='';});
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;if(state)render();});
matchMedia('(prefers-color-scheme:dark)').addEventListener('change',()=>state&&appearance());
window.addEventListener('device-lock-change',()=>{if(state)render();});
await initializeLock();
try{await openStore();state=await read()??{version:1,workers:[],debts:[],archives:[],month:{key:date().slice(0,7),entries:[],salaries:{}},settings:{lang:'ar',theme:'system',retention:365,autoDelete:false,operationLogOrder:'oldestFirst'}};if(!valid(state))throw Error();normalizeState(state);await persist(cleanup(state));navigator.storage?.persist?.();if('serviceWorker'in navigator)startUpdates();}catch(error){recordDiagnostic('startup',{error});app.textContent='تعذر فتح البيانات المحلية. يرجى السماح بالتخزين وإعادة المحاولة. / Local storage unavailable. Please enable storage and retry.';}

async function startUpdates(){
  try{
    navigator.serviceWorker.addEventListener('message',event=>{
      if(event.data?.type==='UPDATE_READY'&&event.data.version!==APP_VERSION){
        newerVersionAvailable=true;
        // Keep unsaved form fields intact while offering an explicit refresh.
        const existing=document.querySelector('[data-action="update-app"]');
        if(existing)existing.textContent=t('updateReady');
        else{
          const button=document.createElement('button');button.type='button';button.dataset.action='update-app';button.className='update-notice';button.textContent=t('updateReady');document.body.append(button);
        }
      }
    });
    const registration=await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});
    const check=()=>registration.update().catch(()=>{});
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')check();});
    window.addEventListener('online',check);
    check();
  }catch(error){recordDiagnostic('service-worker-registration',{error});/* The payroll remains available even if the update check fails offline. */}
}

function refreshCalendarInfo(){const node=document.querySelector('.calendar-info');if(node&&state){node.innerHTML=calendarInfo();const periodNote=document.querySelector('.calendar-period-note');if(periodNote)periodNote.outerHTML=accountingPeriodNote();const transition=document.querySelector('.period-transition-notice');if(transition)transition.outerHTML=periodTransitionNotice();}}
window.addEventListener('focus',refreshCalendarInfo);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshCalendarInfo();});
