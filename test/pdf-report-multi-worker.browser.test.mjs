import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createReports} from '../report.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const css=await readFile(path.join(root,'style.css'),'utf8');
const html2pdfPath=path.join(root,'html2pdf.bundle.min.js');
const t=key=>key;
const num=value=>String(value);
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const amount=value=>'<span class="amount">'+num(value)+'</span>';
const reports=createReports({t,num,esc,amount,btn:label=>'<button>'+label+'</button>'});

const workers=[
  {id:'fixture-a',name:'Synthetic worker A',salary:1200},
  {id:'fixture-b',name:'Synthetic worker B',salary:1450},
  {id:'fixture-c',name:'Synthetic worker C',salary:1700}
];
const types=['absence','overtime','late','extra','advance','convert','deduct','cash'];
const entries=workers.flatMap((worker,workerIndex)=>types.flatMap((type,typeIndex)=>Array.from({length:7},(_,rowIndex)=>({
  id:worker.id+'-'+type+'-'+rowIndex,
  workerId:worker.id,
  type,
  value:type==='absence'?1:type==='late'||type==='overtime'?0.5:25+rowIndex,
  date:'2099-'+String(1+Math.floor(rowIndex/28)).padStart(2,'0')+'-'+String(1+(rowIndex%28)).padStart(2,'0'),
  note:'Fixture '+type+' record '+(rowIndex+1)+' for worker '+(workerIndex+1)+' with a realistic explanatory note.'
}))));
const markup=workers.map((worker,index)=>reports.workerReport({
  worker,
  summary:{salary:worker.salary,overtime:0,extra:0,absence:0,late:0,advances:0,deduction:0,payable:worker.salary,previousPaid:0,deficit:0},
  entries,
  month:'2099-01',
  balance:index*10,
  rules:{days:30,hoursPerDay:10,overtimeMultiplier:1.5}
})).join('');

if((markup.match(/class="worker-report"/g)||[]).length!==3)throw new Error('createReports did not produce exactly three worker reports');
if(!workers.every(worker=>markup.includes(worker.name)))throw new Error('A worker report is missing from report.js output');
if((markup.match(/class="activity-table"/g)||[]).length!==workers.length*types.length)throw new Error('The fixture does not cover every activity table for every worker');

const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>'+css+'</style></head><body></body></html>');
  await page.addScriptTag({path:html2pdfPath});
  const result=await page.evaluate(async({markup})=>{
    const wrapper=document.createElement('div');
    wrapper.className='pdf-export';
    wrapper.innerHTML=markup;
    Object.assign(wrapper.style,{position:'static',width:'186mm',minHeight:'10mm',padding:'0',margin:'0',background:'#fff',color:'#111',visibility:'hidden',opacity:'0',pointerEvents:'none',overflow:'visible'});
    document.body.append(wrapper);
    let clonedReports=[],cloneStyles={},tableRows=0,tableCount=0,sectionPairs=0,attendanceCards=0,salaryRows=0;
    const worker=window.html2pdf().set({
      margin:[10,10,10,10],
      image:{type:'jpeg',quality:0.96},
      html2canvas:{scale:1,useCORS:true,backgroundColor:'#ffffff',scrollX:0,scrollY:0,windowWidth:document.documentElement.clientWidth,
        onclone:doc=>{
          const overlay=doc.querySelector('.html2pdf__overlay');
          if(overlay)Object.assign(overlay.style,{position:'fixed',left:'0',right:'auto',top:'0',bottom:'auto',width:'max-content',height:'auto',overflow:'visible'});
          const clone=doc.querySelector('.html2pdf__container .pdf-export');
          if(clone){
            Object.assign(clone.style,{opacity:'1',visibility:'visible',position:'static',left:'auto',top:'auto',zIndex:'auto',pointerEvents:'auto'});
            clonedReports=[...clone.querySelectorAll('.worker-report')].map(report=>({
              id:report.getAttribute('data-report-worker'),
              height:Math.round(report.getBoundingClientRect().height),
              hasName:!!report.querySelector('h2')?.textContent.trim()
            }));
            const screen=clone.querySelector('.screen-only'),print=clone.querySelector('.print-only'),title=clone.querySelector('.group-title'),table=clone.querySelector('.activity-table'),row=table?.querySelector('tbody tr');
            cloneStyles={
              screenDisplay:screen?getComputedStyle(screen).display:'missing',
              printDisplay:print?getComputedStyle(print).display:'missing',
              titleBreakAfter:title?getComputedStyle(title).breakAfter:'missing',
              rowBreakInside:row?getComputedStyle(row).breakInside:'missing',
              tableBreakInside:table?getComputedStyle(table).breakInside:'missing',
              tableDisplay:table?getComputedStyle(table).display:'missing',
              tableBodyDisplay:table?.querySelector('tbody')?getComputedStyle(table.querySelector('tbody')).display:'missing',
              tableRowDisplay:row?getComputedStyle(row).display:'missing',
              tableCellDisplay:row?.querySelector('td')?getComputedStyle(row.querySelector('td')).display:'missing',
              tableHeadDisplay:table?.querySelector('thead')?getComputedStyle(table.querySelector('thead')).display:'missing'
            };
            tableCount=clone.querySelectorAll('.activity-table').length;
            attendanceCards=clone.querySelectorAll('.attendance-grid,.attendance-card').length;
            salaryRows=clone.querySelectorAll('.print-only .salary-breakdown>div').length;
            tableRows=clone.querySelectorAll('.activity-table tbody tr').length;
            sectionPairs=[...clone.querySelectorAll('.print-only')].filter(block=>block.querySelector('.group-title')&&block.querySelector('.activity-table')&&block.querySelector('.group-title').nextElementSibling===block.querySelector('.activity-table')).length;
          }
        }},
      jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},
      pagebreak:{mode:['css','legacy'],avoid:['tr']}
    }).from(wrapper);
    await worker.toPdf();
    const canvas=await worker.get('canvas'),pdf=await worker.get('pdf');
    const context=canvas?.getContext('2d',{willReadFrequently:true});
    let nonWhitePixels=0;
    if(context&&canvas.width&&canvas.height){
      const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
      for(let index=0;index<pixels.length;index+=4)if(pixels[index+3]>0&&(pixels[index]<245||pixels[index+1]<245||pixels[index+2]<245))nonWhitePixels++;
    }
    return {
      clonedReports,cloneStyles,tableCount,tableRows,sectionPairs,attendanceCards,salaryRows,
      sourceReports:wrapper.querySelectorAll('.worker-report').length,
      canvasWidth:canvas?.width||0,canvasHeight:canvas?.height||0,
      pdfPages:Number(pdf.internal?.getNumberOfPages?.())||0,
      pdfBytes:pdf.output('blob').size,nonWhitePixels
    };
  },{markup});
  console.log('Dense real worker report PDF regression:',JSON.stringify(result));
  const expected=['fixture-a','fixture-b','fixture-c'];
  if(result.sourceReports!==3||result.clonedReports.map(report=>report.id).join(',')!==expected.join(','))throw new Error('A worker report was lost or reordered: '+JSON.stringify(result));
  if(result.clonedReports.some(report=>report.height<100||!report.hasName))throw new Error('A real worker report has no visible layout/content: '+JSON.stringify(result));
  if(result.cloneStyles.screenDisplay!=='none'||result.cloneStyles.printDisplay!=='block')throw new Error('PDF clone did not select print-only report markup: '+JSON.stringify(result.cloneStyles));
  if(result.cloneStyles.titleBreakAfter!=='avoid'||result.cloneStyles.rowBreakInside!=='avoid'||result.cloneStyles.tableBreakInside==='avoid')throw new Error('PDF pagination CSS is not configured for flowing tables and attached headings: '+JSON.stringify(result.cloneStyles));
  if(result.cloneStyles.tableDisplay!=='table'||result.cloneStyles.tableBodyDisplay!=='table-row-group'||result.cloneStyles.tableRowDisplay!=='table-row'||result.cloneStyles.tableCellDisplay!=='table-cell'||result.cloneStyles.tableHeadDisplay!=='table-header-group')throw new Error('PDF export inherited mobile card-table layout instead of restoring printable table geometry: '+JSON.stringify(result.cloneStyles));
  if(result.tableCount!==workers.length*types.length||result.tableRows!==workers.length*types.length*7||result.sectionPairs!==result.tableCount)throw new Error('Dense fixture tables or heading/table pairs are incomplete: '+JSON.stringify(result));
  if(result.attendanceCards!==0)throw new Error('Printable report still contains redundant attendance cards: '+JSON.stringify(result));
  if(result.salaryRows!==workers.length*4)throw new Error('Printable salary summary must contain only base salary, extras, advances and deductions: '+JSON.stringify(result));
  if(result.canvasWidth<=0||result.canvasHeight<=0||result.pdfPages<3||result.pdfPages>18||result.pdfBytes<1000||result.nonWhitePixels<1000)throw new Error('Dense multi-worker PDF output is empty or has an implausible page count: '+JSON.stringify(result));
}finally{
  await browser.close();
}
