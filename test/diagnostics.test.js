import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {Script} from 'node:vm';
import {classifyDiagnosticError,sanitizeDiagnosticMetrics} from '../diagnostics.js';

test('diagnostic classification returns safe stable codes, not raw error messages',()=>{
  assert.equal(classifyDiagnosticError(new Error('PDF library unavailable')),'PDF_LIBRARY_UNAVAILABLE');
  assert.equal(classifyDiagnosticError(new TypeError('Cannot read properties of undefined')),'JAVASCRIPT_TYPE_ERROR');
  assert.equal(classifyDiagnosticError(new Error('Failed to fetch https://example.test/private?id=123')),'NETWORK_FAILURE');
  assert.equal(classifyDiagnosticError(new Error('an arbitrary worker name and salary')),'UNCLASSIFIED_ERROR');
});
test('diagnostics module can be imported without browser globals',()=>{
  assert.doesNotThrow(()=>classifyDiagnosticError(new Error('PDF output is empty')));
});

test('diagnostics bootstrap and application modules parse, and deployment includes the module',async()=>{
  const read=path=>readFile(new URL(path,import.meta.url),'utf8');
  const [index,app,sw,deploy,version]=await Promise.all(['../index.html','../app.js','../sw.js','../.github/workflows/deploy.yml','../version.js'].map(read));
  const inline=index.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(inline,'early diagnostics bootstrap must load before external scripts');
  assert.doesNotThrow(()=>new Script(inline),'early diagnostics bootstrap must parse');
  for(const path of ['../app.js','../diagnostics.js','../sw.js']){
    const result=spawnSync(process.execPath,['--check',new URL(path,import.meta.url).pathname],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr||('syntax check failed for '+path));
  }
  assert.ok(index.indexOf('<script>')<index.indexOf('html2pdf.bundle.min.js'),'bootstrap must run before PDF library');
  assert.match(app,/recordDiagnostic\('pdf-export'/);
  assert.match(app,/cloneScrollHeight/);
  assert.match(app,/querySelector\('\.html2pdf__overlay'\)/,'PDF clone must find the off-screen html2pdf overlay');
  assert.match(app,/overflow:'visible'/,'PDF clone overlay must not clip the report');
  assert.match(app,/left:'0'/,'PDF clone overlay must be moved into the viewport');
  assert.match(app,/PDF_PAGE_CONTENT_EMPTY/);
  assert.match(app,/pdf\.internal\?\.pages/);
  assert.match(app,/pdfTextOperators/);
  assert.match(app,/command\.match\(\/\\b\(\?:BT\|Tj\|TJ\|ET\)\\b\/g\)/,'PDF text operator counter must use word boundaries on both sides');
  assert.match(app,/command\.match\(\/\\bDo\\b\/g\)/,'PDF image operator counter must use word boundaries on both sides');
  assert.match(sw,/['"]\.\/diagnostics\.js['"]/);
  assert.match(deploy,/diagnostics\.js/);
  assert.match(version,/WORKERS_LEDGER_VERSION='[0-9]+'/,'the app version must be declared as a numeric release');
});

test('PDF diagnostic metrics allow only bounded numeric, non-content fields',()=>{
  const safe=sanitizeDiagnosticMetrics({reportTextChars:123,cloneScrollHeight:19693,cloneFound:1,canvasWidth:1800,pdfPages:2,pdfPageContentChars:450,pdfTextOperators:12,blobBytes:9000,workerName:'Private Name',salary:9999,rawText:'sensitive',fullUrl:'https://example.test/private'});
  assert.deepEqual(safe,{reportTextChars:123,cloneFound:1,cloneScrollHeight:19693,canvasWidth:1800,pdfPages:2,pdfPageContentChars:450,pdfTextOperators:12,blobBytes:9000});
  assert.equal(sanitizeDiagnosticMetrics({workerName:'Private Name',salary:9999}),null);
  assert.equal(sanitizeDiagnosticMetrics({blobBytes:Infinity}),null);
});
