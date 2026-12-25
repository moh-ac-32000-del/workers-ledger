const MAX_EVENTS=30;
const ALLOWED_FILES=new Set(['html2pdf.bundle.min.js','app.js','version.js','style.css','sw.js','diagnostics.js','index.html']);
const events=[];
const METRIC_KEYS=new Set(['reportTextChars','reportElements','reportBlocks','reportTables','reportRows','wrapperWidth','wrapperHeight','cloneFound','cloneClientWidth','cloneClientHeight','cloneScrollWidth','cloneScrollHeight','cloneOffsetWidth','cloneOffsetHeight','cloneRectWidth','cloneRectHeight','cloneParentClientWidth','cloneParentClientHeight','cloneParentScrollWidth','cloneParentScrollHeight','cloneParentRectWidth','cloneParentRectHeight','cloneDisplayNone','cloneVisibilityHidden','cloneOpacity','canvasExists','canvasWidth','canvasHeight','canvasNonWhiteSamples','canvasSampleCount','pdfPages','pdfPageStreamCount','pdfPageContentEntries','pdfPageContentChars','pdfPageNonemptyCount','pdfTextOperators','pdfImageOperators','pdfPathOperators','pdfCurrentPage','blobBytes']);
export function sanitizeDiagnosticMetrics(metrics){
  if(!metrics||typeof metrics!=='object')return null;
  const safe={};
  for(const key of METRIC_KEYS){const value=metrics[key];if(typeof value==='number'&&Number.isFinite(value))safe[key]=Math.max(-1,Math.min(100000000,Math.round(value)));}
  return Object.keys(safe).length?safe:null;
}
const fileName=value=>{try{const name=new URL(value,globalThis.location?.href||'https://local.invalid').pathname.split('/').pop();return ALLOWED_FILES.has(name)?name:'other';}catch{return 'other';}};
export function classifyDiagnosticError(error){
  const message=String(error?.message??error??'').toLowerCase();
  if(message.includes('pdf library unavailable'))return 'PDF_LIBRARY_UNAVAILABLE';
  if(message.includes('pdf engine returned no document'))return 'PDF_ENGINE_EMPTY';
  if(message.includes('pdf output is empty'))return 'PDF_OUTPUT_EMPTY';
  if(message.includes('unexpected token'))return 'SCRIPT_PARSE_ERROR';
  if(message.includes('failed to fetch')||message.includes('networkerror')||message.includes('network request failed'))return 'NETWORK_FAILURE';
  if(message.includes('securityerror')||message.includes('operation is insecure'))return 'SECURITY_BLOCKED';
  if(message.includes('notallowederror')||message.includes('permission'))return 'PERMISSION_DENIED';
  if(message.includes('quotaexceedederror'))return 'QUOTA_EXCEEDED';
  if(message.includes('cannot read properties')||message.includes('undefined is not'))return 'JAVASCRIPT_TYPE_ERROR';
  if(message.includes('is not a function'))return 'FUNCTION_MISSING';
  const name=String(error?.name||'Error');
  if(['TypeError','ReferenceError','SyntaxError','RangeError','SecurityError','NotAllowedError','QuotaExceededError','AbortError','NetworkError'].includes(name))return name.toUpperCase();
  return 'UNCLASSIFIED_ERROR';
}
function push(event){
  events.push({time:new Date(event.time||Date.now()).toISOString(),kind:String(event.kind||'runtime').slice(0,40),stage:String(event.stage||'').slice(0,30)||null,errorName:String(event.errorName||'').slice(0,40)||null,code:String(event.code||'').slice(0,50)||null,file:fileName(event.file||''),line:Number.isInteger(event.line)?event.line:null,column:Number.isInteger(event.column)?event.column:null,libraryType:['function','undefined','object','string','number','boolean'].includes(event.libraryType)?event.libraryType:null,metrics:sanitizeDiagnosticMetrics(event.metrics)});
  if(events.length>MAX_EVENTS)events.splice(0,events.length-MAX_EVENTS);
}
export function recordDiagnostic(kind,details={}){
  push({kind,stage:details.stage,errorName:details.error?.name||details.errorName,code:details.code||classifyDiagnosticError(details.error),file:details.file,line:details.line,column:details.column,libraryType:details.libraryType,metrics:details.metrics});
}
export function initDiagnostics(){
  const early=globalThis.__WORKERS_LEDGER_EARLY_ERRORS;
  if(Array.isArray(early)){for(const item of early.slice(-MAX_EVENTS))push(item);delete globalThis.__WORKERS_LEDGER_EARLY_ERRORS;}
  if(typeof window==='undefined')return;
  window.addEventListener('error',event=>{
    const target=event.target;
    if(target&&target!==window){const file=fileName(target.src||target.href||'');if(file!=='other')recordDiagnostic('resource-load',{file,code:'RESOURCE_LOAD_ERROR'});return;}
    recordDiagnostic('javascript',{file:event.filename,line:Number(event.lineno)||null,column:Number(event.colno)||null,error:event.error||{name:'Error',message:event.message}});
  },true);
  window.addEventListener('unhandledrejection',event=>recordDiagnostic('unhandled-rejection',{error:event.reason}));
}
export function getDiagnosticReport(appVersion){
  const scripts=[...document.scripts].map(script=>({file:fileName(script.src),type:script.type||'classic',async:!!script.async,defer:!!script.defer})).filter(item=>item.file!=='other');
  const resources=performance.getEntriesByType('resource').filter(entry=>fileName(entry.name)!=='other').map(entry=>({file:fileName(entry.name),initiator:entry.initiatorType||'unknown',durationMs:Math.round(entry.duration),transferSize:Number.isFinite(entry.transferSize)?entry.transferSize:null,responseStatus:Number.isFinite(entry.responseStatus)?entry.responseStatus:null})).slice(-25);
  const controller=navigator.serviceWorker?.controller;
  return {reportVersion:1,createdAt:new Date().toISOString(),appVersion:String(appVersion||'unknown'),runtime:{secureContext:!!globalThis.isSecureContext,online:navigator.onLine,language:navigator.language||null,pdfLibraryType:typeof globalThis.html2pdf,serviceWorker:{supported:'serviceWorker'in navigator,controlled:!!controller,state:controller?.state||null,scriptFile:controller?fileName(controller.scriptURL):null}},scripts,resources,events:events.slice()};
}
