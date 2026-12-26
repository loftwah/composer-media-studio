import {test} from 'node:test';
import assert from 'node:assert/strict';
import {failureReport} from '../src/frontend/failure-report.ts';

test('private diagnostic keeps only the Studio code location and bounded failure fields', t=>{
  const old={document:globalThis.document,location:globalThis.location};
  t.after(()=>Object.assign(globalThis,old));
  const build='a'.repeat(40);
  globalThis.location={origin:'https://studio.test'};
  globalThis.document={querySelector:()=>({href:location.origin+'/creative/home.css?v='+build})};
  const error=new Error('CANARY');
  error.stack='Error: CANARY\n at https://elsewhere.test/creative/home.js:10:5\n  at view (https://studio.test/creative/images-abc_P.js?secret=CANARY:20:31)';
  assert.deepEqual(failureReport(error,'decode'),{schema:'studio.failure/1',build,step:'decode',status:null,frame:{script:'images-abc_P.js',line:20,column:31}});
  globalThis.document=undefined;
  assert.deepEqual(failureReport(error,'inspection',503),{schema:'studio.failure/1',step:'inspection',status:503,frame:null,build:null});
});
