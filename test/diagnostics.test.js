import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyDiagnosticError} from '../diagnostics.js';

test('diagnostic classification returns safe stable codes, not raw error messages',()=>{
  assert.equal(classifyDiagnosticError(new Error('PDF library unavailable')),'PDF_LIBRARY_UNAVAILABLE');
  assert.equal(classifyDiagnosticError(new TypeError('Cannot read properties of undefined')),'JAVASCRIPT_TYPE_ERROR');
  assert.equal(classifyDiagnosticError(new Error('Failed to fetch https://example.test/private?id=123')),'NETWORK_FAILURE');
  assert.equal(classifyDiagnosticError(new Error('an arbitrary worker name and salary')),'UNCLASSIFIED_ERROR');
});
test('diagnostics module can be imported without browser globals',()=>{
  assert.doesNotThrow(()=>classifyDiagnosticError(new Error('PDF output is empty')));
});
