const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {test} = require('node:test');
const {RunHistory} = require('../../dist/run-history');

test('only bounded notebook run references survive restart and account changes',async()=>{
  const data = new Map();
  const storage = {get:(k,d)=>data.get(k) ?? d, update:async(k,v)=>data.set(k,v)};
  const history = new RunHistory(storage,'a',false);
  const run = {origin:'https://api.gimlelabs.com',owner:'123',theorem:'foo',source:'secret',key:'secret'};
  for(let i=0;i<22;i++) await history.remember({...run,id:randomUUID()});
  const id = randomUUID();
  await history.remember({...run,id});
  await history.remember({...run,id});
  const restored = new RunHistory(storage,'a',false);
  assert.equal(restored.list(run.origin,run.owner).length,20);
  assert.equal(restored.list(run.origin,run.owner)[0].id,id);
  assert.equal(restored.list(run.origin,run.owner)[0].owner,undefined);
  assert.doesNotMatch(JSON.stringify([...data]),/secret/);
  assert.equal(new RunHistory(storage,'b',false).list().length,0);
  assert.throws(()=>restored.resolve(id,run.origin,'321'));
  assert.equal(restored.resolve(id,run.origin,'123').id,id);
  assert.deepEqual(restored.list(run.origin,'other'),[]);
  await assert.rejects(restored.forget(id,run.origin,'other'));
  await restored.forget(id,run.origin,run.owner);
  assert.throws(()=>restored.resolve(id,run.origin,'123'));
  await assert.rejects(history.remember({...run,id,origin:'http://127.0.0.1:1234'}));
});
