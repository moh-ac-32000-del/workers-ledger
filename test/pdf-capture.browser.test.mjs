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
          const overlay=clonedDocument.querySelector('.html2pdf__overlay');
          if(overlay)Object.assign(overlay.style,{position:'fixed',left:'0',right:'auto',top:'0',bottom:'auto',width:'max-content',height:'auto',overflow:'visible'});
          const cloned=clonedDocument.querySelector('.pdf-export');
          if(cloned){cloned.style.opacity='1';cloned.style.position='static';cloned.style.left='auto';cloned.style.top='auto';cloned.style.zIndex='auto';cloned.style.pointerEvents='auto';}
        }
      },
      jsPDF:{unit:'mm',format:'a4',orientation:'portrait'}
    }).from(wrapper);
    await worker.toCanvas();
    const canvas=await worker.get('canvas');
    let nonWhite=0;
    if(canvas&&canvas.width&&canvas.height){
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      for(let y=0;y<10;y++)for(let x=0;x<10;x++){
        const p=ctx.getImageData(Math.min(canvas.width-1,Math.floor((x+.5)*canvas.width/10)),Math.min(canvas.height-1,Math.floor((y+.5)*canvas.height/10)),1,1).data;
        if(p[3]>0&&(p[0]<245||p[1]<245||p[2]<245))nonWhite++;
      }
    }
    const canvasResult={width:canvas?.width??0,height:canvas?.height??0,nonWhite};
    await worker.toPdf();
    const pdf=await worker.get('pdf');
    const beforeImage=pdf.output('blob').size;
    if(canvas&&canvas.width>0&&canvas.height>0){
      const pageWidth=pdf.internal.pageSize.getWidth();
      const pageHeight=pdf.internal.pageSize.getHeight();
      const margin=10;
      const contentWidth=pageWidth-margin*2;
      const contentHeight=pageHeight-margin*2;
      const sourcePageHeight=Math.floor(canvas.width*contentHeight/contentWidth);
      const pageCount=Math.ceil(canvas.height/sourcePageHeight);
      for(let pageIndex=0;pageIndex<pageCount;pageIndex++){
        if(pageIndex>0)pdf.addPage();
        const crop=document.createElement('canvas');
        crop.width=canvas.width;
        crop.height=Math.min(sourcePageHeight,canvas.height-pageIndex*sourcePageHeight);
        crop.getContext('2d').drawImage(canvas,0,pageIndex*sourcePageHeight,canvas.width,crop.height,0,0,crop.width,crop.height);
        pdf.addImage(crop.toDataURL('image/jpeg',.96),'JPEG',margin,margin,contentWidth,contentHeight*(crop.height/sourcePageHeight));
      }
    }
    const streams=Array.isArray(pdf.internal?.pages)?pdf.internal.pages:[];
    let contentChars=0,imageOperators=0;
    for(let i=1;i<streams.length;i++)for(const command of streams[i]||[]){
      if(typeof command!=='string')continue;
      contentChars+=command.length;
      imageOperators+=(command.match(/\\bDo\\b/g)||[]).length;
    }
    const final={pages:pdf.internal.getNumberOfPages(),contentChars,imageOperators,blobBytes:pdf.output('blob').size,beforeImageBytes:beforeImage};
    wrapper.remove();
    return {canvas:canvasResult,final};
  });
  console.log(JSON.stringify(result,null,2));
  assert.ok(result.canvas.width>0,'html2canvas must produce a nonzero-width canvas');
  assert.ok(result.canvas.height>0,'html2canvas must capture the report height');
  assert.ok(result.canvas.nonWhite>0,'captured canvas must contain visible report pixels');
  assert.ok(result.final.pages>=1,'PDF must contain at least one page');
  assert.ok(result.final.imageOperators>0,'PDF page must contain the captured report image');
  assert.ok(result.final.blobBytes>result.final.beforeImageBytes,'adding the report image must increase the PDF output');
}finally{
  await browser.close();
}
