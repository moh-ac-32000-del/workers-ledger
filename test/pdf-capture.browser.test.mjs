import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:900,height:900},deviceScaleFactor:1});
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}.pdf-export{box-sizing:border-box;font:14px Arial,sans-serif;color:#111;background:#fff}.worker-report{width:100%;padding:24px;background:#fff}.worker-report h2{font-size:22px}.worker-report table{width:100%;border-collapse:collapse}.worker-report td,.worker-report th{padding:8px;border:1px solid #bbb;text-align:left}</style></head><body></body></html>');
  await page.addScriptTag({path:path.join(root,'html2pdf.bundle.min.js')});
  const results=await page.evaluate(async()=>{
    const cases=[
      {name:'visible-static',source:{position:'static',left:'auto',top:'auto',width:'186mm',minHeight:'10mm',padding:'0',margin:'0',background:'#fff',color:'#111',zIndex:'auto',opacity:'1',visibility:'visible',pointerEvents:'auto',overflow:'visible'},fixClone:false,fixOverlay:false},
      {name:'visible-fixed',source:{position:'fixed',left:'0',top:'0',width:'186mm',minHeight:'10mm',padding:'0',margin:'0',background:'#fff',color:'#111',zIndex:'0',opacity:'1',visibility:'visible',pointerEvents:'auto',overflow:'visible'},fixClone:false,fixOverlay:false},
      {name:'hidden-fixed-clone-fixed',source:{position:'fixed',left:'0',top:'0',width:'186mm',minHeight:'10mm',padding:'0',margin:'0',background:'#fff',color:'#111',zIndex:'-1',opacity:'0',visibility:'hidden',pointerEvents:'none',overflow:'visible'},fixClone:true,fixOverlay:false},
      {name:'production-static-hidden',source:{position:'static',left:'auto',top:'auto',width:'186mm',minHeight:'10mm',padding:'0',margin:'0',background:'#fff',color:'#111',zIndex:'auto',opacity:'0',visibility:'hidden',pointerEvents:'none',overflow:'visible'},fixClone:true,fixOverlay:false}
    ];
    const out=[];
    for(const item of cases){
      const wrapper=document.createElement('div');wrapper.className='pdf-export';
      wrapper.innerHTML='<section class="worker-report"><h2>PDF capture regression fixture</h2><p>Visible report content must reach the PDF page.</p><table><thead><tr><th>Item</th><th>Value</th></tr></thead><tbody><tr><td>Regular hours</td><td>160</td></tr><tr><td>Additional amount</td><td>125</td></tr><tr><td>Deduction</td><td>20</td></tr></tbody></table></section>';
      Object.assign(wrapper.style,item.source);document.body.append(wrapper);
      let cloneFound=0,cloneHeight=0,containerHeight=0,overlayHeight=0;
      const worker=window.html2pdf().set({
        margin:[10,10,10,10],
        html2canvas:{scale:1,useCORS:true,backgroundColor:'#ffffff',scrollX:0,scrollY:0,windowWidth:Math.max(document.documentElement.clientWidth,wrapper.scrollWidth),
          onclone:doc=>{
            const overlay=doc.querySelector('.html2pdf__overlay');
            if(overlay){overlayHeight=Math.round(overlay.getBoundingClientRect().height);if(item.fixOverlay)Object.assign(overlay.style,{position:'fixed',left:'0',right:'auto',top:'0',bottom:'auto',width:'max-content',height:'auto',overflow:'visible'});}
            const clone=doc.querySelector('.pdf-export');
            if(clone){cloneFound=1;if(item.fixClone)Object.assign(clone.style,{opacity:'1',visibility:'visible',position:'static',left:'auto',top:'auto',zIndex:'auto',pointerEvents:'auto'});cloneHeight=Math.round(clone.getBoundingClientRect().height);}
            const container=doc.querySelector('.html2pdf__container');containerHeight=Math.round(container?.getBoundingClientRect().height||0);
          }},
        jsPDF:{unit:'mm',format:'a4',orientation:'portrait'}
      }).from(wrapper);
      await worker.toPdf();
      const canvas=await worker.get('canvas');
      const pdf=await worker.get('pdf');
      const blob=pdf.output('blob');
      const ctx=canvas?.getContext('2d',{willReadFrequently:true});
      let nonWhite=0;
      if(ctx&&canvas.width&&canvas.height){
        for(let y=0;y<12;y++)for(let x=0;x<12;x++){
          const p=ctx.getImageData(Math.min(canvas.width-1,Math.floor((x+.5)*canvas.width/12)),Math.min(canvas.height-1,Math.floor((y+.5)*canvas.height/12)),1,1).data;
          if(p[3]>0&&(p[0]<245||p[1]<245||p[2]<245))nonWhite++;
        }
      }
      out.push({name:item.name,canvasWidth:canvas?.width||0,canvasHeight:canvas?.height||0,nonWhiteSamples:nonWhite,pdfPages:Number(pdf.internal?.getNumberOfPages?.())||0,pdfBlobBytes:blob.size,cloneFound,cloneHeight,containerHeight,overlayHeight,sourceHeight:Math.round(wrapper.getBoundingClientRect().height)});
      wrapper.remove();
    }
    return out;
  });
  const production=results.find(x=>x.name==='production-static-hidden');
  if(!production||production.canvasWidth<=0||production.canvasHeight<=0||production.nonWhiteSamples===0||production.pdfPages<1||production.pdfBlobBytes<1000){
    throw new Error('Production-style hidden static report did not render into a non-empty PDF: '+JSON.stringify(production));
  }
  console.log(JSON.stringify(results,null,2));
  if(results.length!==4)throw new Error('Capture matrix did not complete');
}finally{await browser.close();}
