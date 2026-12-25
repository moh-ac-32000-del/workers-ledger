import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:900,height:900},deviceScaleFactor:1});
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}.pdf-export{box-sizing:border-box;font:14px Arial,sans-serif;color:#111;background:#fff}.worker-report{width:100%;padding:24px;background:#fff}.worker-report h2{font-size:22px}.worker-report table{width:100%;border-collapse:collapse}.worker-report td,.worker-report th{padding:8px;border:1px solid #bbb;text-align:left}</style></head><body></body></html>');
  await page.addScriptTag({path:path.join(root,'html2pdf.bundle.min.js')});
  const result=await page.evaluate(async()=>{
    const run=async(repositionOverlay)=>{
      const wrapper=document.createElement('div');
      wrapper.className='pdf-export';
      wrapper.innerHTML='<section class="worker-report"><h2>PDF capture regression fixture</h2><p>Visible report content must reach the PDF page.</p><table><thead><tr><th>Item</th><th>Value</th></tr></thead><tbody><tr><td>Regular hours</td><td>160</td></tr><tr><td>Additional amount</td><td>125</td></tr><tr><td>Deduction</td><td>20</td></tr></tbody></table></section>';
      Object.assign(wrapper.style,{position:'fixed',left:'0',top:'0',width:'186mm',minHeight:'10mm',padding:'0',margin:'0',background:'#fff',color:'#111',zIndex:'-1',opacity:'0',pointerEvents:'none',overflow:'visible'});
      document.body.append(wrapper);
      const worker=window.html2pdf().set({
        margin:[10,10,10,10],
        html2canvas:{
          scale:1,useCORS:true,backgroundColor:'#ffffff',scrollX:0,scrollY:0,
          windowWidth:Math.max(document.documentElement.clientWidth,wrapper.scrollWidth),
          onclone:clonedDocument=>{
            if(repositionOverlay){
              const overlay=clonedDocument.querySelector('.html2pdf__overlay');
              if(overlay)Object.assign(overlay.style,{position:'fixed',left:'0',right:'auto',top:'0',bottom:'auto',width:'max-content',height:'auto',overflow:'visible'});
            }
            const cloned=clonedDocument.querySelector('.pdf-export');
            if(cloned){cloned.style.opacity='1';cloned.style.position='static';cloned.style.left='auto';cloned.style.top='auto';cloned.style.zIndex='auto';cloned.style.pointerEvents='auto';}
          }
        },
        jsPDF:{unit:'mm',format:'a4',orientation:'portrait'}
      }).from(wrapper).toPdf();
      const pdf=await worker.get('pdf');
      const canvas=await worker.get('canvas');
      const streams=Array.isArray(pdf.internal?.pages)?pdf.internal.pages:[];
      let textOperators=0,imageOperators=0,pathOperators=0,contentChars=0;
      for(let i=1;i<streams.length;i++)for(const command of streams[i]||[]){
        if(typeof command!=='string')continue;
        contentChars+=command.length;
        textOperators+=(command.match(/\\b(?:BT|Tj|TJ|ET)\\b/g)||[]).length;
        imageOperators+=(command.match(/\\bDo\\b/g)||[]).length;
        pathOperators+=(command.match(/\\b(?:re|m|l|c|h|S|s|f|F|B|b)\\b/g)||[]).length;
      }
      const output={pages:Number(pdf.internal?.getNumberOfPages?.())||0,contentChars,textOperators,imageOperators,pathOperators,canvasWidth:canvas?.width??-1,canvasHeight:canvas?.height??-1,blobBytes:pdf.output('blob').size};
      wrapper.remove();
      return output;
    };
    return {baseline:await run(false),overlayFixed:await run(true)};
  });
  console.log(JSON.stringify(result,null,2));
  const fixed=result.overlayFixed;
  assert.ok(fixed.pages>=1,'PDF must contain at least one page');
  assert.ok(fixed.blobBytes>1000,'PDF blob must not be empty');
  assert.ok(fixed.contentChars>23,'PDF page stream must contain more than the empty-page wrapper');
  assert.ok(fixed.textOperators+fixed.imageOperators+fixed.pathOperators>0,'PDF page must contain drawing operators');
}finally{
  await browser.close();
}
