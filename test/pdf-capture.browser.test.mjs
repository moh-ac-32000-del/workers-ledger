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
      {name:'production-static-hidden',source:{position:'static',left:'auto',top:'auto',width:'186mm',minHeight:'10mm',padding:'0',margin:'0',background:'#fff',color:'#111',zIndex:'auto',opacity:'0',visibility:'hidden',pointerEvents:'none',overflow:'visible'},fixClone:true,fixOverlay:true}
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
      const pdfBytes=new Uint8Array(await blob.arrayBuffer());
      const rawPdf=String.fromCharCode(...pdfBytes);
      const pageCommands=Array.isArray(pdf.internal?.pages?.[1])?pdf.internal.pages[1]:[];
      const imageObjectStart=rawPdf.indexOf('/Subtype /Image');
      const imageStreamStart=imageObjectStart>=0?rawPdf.indexOf('stream\\n',imageObjectStart):-1;
      const imageStreamEnd=imageStreamStart>=0?rawPdf.indexOf('\\nendstream',imageStreamStart):-1;
      const imageHeader=imageStreamStart>=0?rawPdf.slice(imageObjectStart,imageStreamStart):'';
      const imageFilter=imageHeader.match(/\\/Filter\\s*\\/([A-Za-z0-9]+)/)?.[1]||'';
      const imageWidth=Number(imageHeader.match(/\\/Width\\s+(\\d+)/)?.[1])||0;
      const imageHeight=Number(imageHeader.match(/\\/Height\\s+(\\d+)/)?.[1])||0;
      const imageStreamBytes=imageStreamStart>=0&&imageStreamEnd>imageStreamStart?imageStreamEnd-(imageStreamStart+'stream\\n'.length):0;
      let embeddedImageNonWhitePixels=-1;
      if(imageFilter==='DCTDecode'&&imageStreamBytes>0){
        const imageData=pdfBytes.slice(imageStreamStart+'stream\\n'.length,imageStreamEnd);
        const bitmap=await createImageBitmap(new Blob([imageData],{type:'image/jpeg'}));
        const imageCanvas=document.createElement('canvas');imageCanvas.width=bitmap.width;imageCanvas.height=bitmap.height;
        const imageContext=imageCanvas.getContext('2d',{willReadFrequently:true});imageContext.drawImage(bitmap,0,0);
        const pixels=imageContext.getImageData(0,0,imageCanvas.width,imageCanvas.height).data;
        embeddedImageNonWhitePixels=0;
        for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>0&&(pixels[i]<245||pixels[i+1]<245||pixels[i+2]<245))embeddedImageNonWhitePixels++;
        bitmap.close();
      }
      const ctx=canvas?.getContext('2d',{willReadFrequently:true});
      let nonWhitePixels=0;
      if(ctx&&canvas.width&&canvas.height){
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        for(let i=0;i<pixels.length;i+=4){
          if(pixels[i+3]>0&&(pixels[i]<245||pixels[i+1]<245||pixels[i+2]<245))nonWhitePixels++;
        }
      }
      out.push({name:item.name,canvasWidth:canvas?.width||0,canvasHeight:canvas?.height||0,nonWhitePixels,pdfPages:Number(pdf.internal?.getNumberOfPages?.())||0,pdfBlobBytes:blob.size,pdfPageCommands:pageCommands.slice(0,30),pdfRawHasFixtureText:rawPdf.includes('PDF capture regression fixture'),pdfRawHasTextOperator:/\\bTj\\b|\\bTJ\\b/.test(rawPdf),pdfRawHasImageOperator:/\\bDo\\b/.test(rawPdf),pdfRawPreview:rawPdf.slice(0,1600),cloneFound,cloneHeight,containerHeight,overlayHeight,sourceHeight:Math.round(wrapper.getBoundingClientRect().height)});
      wrapper.remove();
    }
    return out;
  });
  const production=results.find(x=>x.name==='production-static-hidden');
  if(!production||production.canvasWidth<=0||production.canvasHeight<=0||production.pdfPages<1||production.pdfBlobBytes<1000||!production.pdfDrawsImage||!production.imageObjectFound||production.imageWidth<=0||production.imageHeight<=0||production.imageStreamBytes<=0||production.embeddedImageNonWhitePixels<=0){
    throw new Error('Production-style hidden static report did not render visible content into the PDF: '+JSON.stringify(production));
  }
  console.log(JSON.stringify(results,null,2));
  if(results.length!==4)throw new Error('Capture matrix did not complete');
}finally{await browser.close();}
