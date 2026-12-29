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
const reports=createReports({t,num,esc,amount,btn:(label)=>'<button>'+label+'</button>'});

const workers=[
  {id:'fixture-a',name:'Synthetic worker A',salary:1200},
  {id:'fixture-b',name:'Synthetic worker B',salary:1450},
  {id:'fixture-c',name:'Synthetic worker C',salary:1700}
];
const markup=workers.map((worker,index)=>reports.workerReport({
  worker,
  summary:{salary:worker.salary,overtime:0,extra:0,absence:0,late:0,advances:0,deduction:0,payable:worker.salary,previousPaid:0,deficit:0},
  entries:[],
  month:'2099-01',
  balance:index*10,
  rules:{days:30,hoursPerDay:10,overtimeMultiplier:1.5}
})).join('');

if((markup.match(/class="worker-report"/g)||[]).length!==3)throw new Error('createReports did not produce exactly three worker reports');
if(!workers.every(worker=>markup.includes(worker.name)))throw new Error('A worker report is missing from report.js output');

const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:900,height:900},deviceScaleFactor:1});
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>'+css+'</style></head><body></body></html>');
  await page.addScriptTag({path:html2pdfPath});
  const result=await page.evaluate(async({markup})=>{
    const wrapper=document.createElement('div');
    wrapper.className='pdf-export';
    wrapper.innerHTML=markup;
    Object.assign(wrapper.style,{position:'static',width:'186mm',minHeight:'10mm',padding:'0',margin:'0',background:'#fff',color:'#111',visibility:'hidden',opacity:'0',pointerEvents:'none',overflow:'visible'});
    document.body.append(wrapper);
    let clonedReports=[];
    const worker=window.html2pdf().set({
      margin:[10,10,10,10],
      image:{type:'jpeg',quality:0.96},
      html2canvas:{scale:1,useCORS:true,backgroundColor:'#ffffff',scrollX:0,scrollY:0,windowWidth:Math.max(document.documentElement.clientWidth,wrapper.scrollWidth),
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
          }
        }},
      jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},
      pagebreak:{mode:['css','legacy'],avoid:['tr','table','h3']}
    }).from(wrapper);
    await worker.toPdf();
    const canvas=await worker.get('canvas');
    const pdf=await worker.get('pdf');
    const context=canvas?.getContext('2d',{willReadFrequently:true});
    let nonWhitePixels=0;
    if(context&&canvas.width&&canvas.height){
      const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
      for(let index=0;index<pixels.length;index+=4)if(pixels[index+3]>0&&(pixels[index]<245||pixels[index+1]<245||pixels[index+2]<245))nonWhitePixels++;
    }
    return {
      clonedReports,
      sourceReports:wrapper.querySelectorAll('.worker-report').length,
      canvasWidth:canvas?.width||0,
      canvasHeight:canvas?.height||0,
      pdfPages:Number(pdf.internal?.getNumberOfPages?.())||0,
      pdfBytes:pdf.output('blob').size,
      nonWhitePixels
    };
  },{markup});
  console.log('Actual report.js multi-worker PDF regression:',JSON.stringify(result));
  const expected=['fixture-a','fixture-b','fixture-c'];
  if(result.sourceReports!==3)throw new Error('The real report renderer did not provide three source reports: '+JSON.stringify(result));
  if(result.clonedReports.map(report=>report.id).join(',')!==expected.join(','))throw new Error('The real report renderer lost or reordered worker reports during cloning: '+JSON.stringify(result));
  if(result.clonedReports.some(report=>report.height<100||!report.hasName))throw new Error('A real worker report has no visible layout/content: '+JSON.stringify(result));
  if(result.canvasWidth<=0||result.canvasHeight<=0||result.pdfPages<1||result.pdfBytes<1000||result.nonWhitePixels<100)throw new Error('The real report.js output did not produce visible PDF content: '+JSON.stringify(result));
}finally{
  await browser.close();
}
