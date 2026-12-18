const assert = require('node:assert/strict');
const {test} = require('node:test');
const {proofPlan} = require('../../dist/proof-plan');

const claim = (name,status='admitted',deps=[])=>({name,status,current:true,uses:deps.map(name=>({name,in_notebook:true})),axioms:status==='checked'?[]:[{name:'sorryAx'}]});
const plan = (...project_claims)=>proofPlan({project_claims,sha256:'saved',cells:[]});

test('plan groups independent proofs and holds downstream work until a saved check',()=>{
  const rows=plan(claim('a'),claim('b'),claim('c','admitted',['a']),claim('d','admitted',['c']));
  assert.deepEqual(rows.filter(r=>r.ready).map(r=>r.name),['a','b']);
  assert.deepEqual(rows[3].waiting,['c']);
  assert.equal(rows[2].unblocks,1);
  assert.equal(plan(claim('a','checked'),claim('c','admitted',['a']))[0].ready,true);
});

test('incomplete, cyclic, ambiguous or stale prerequisites never qualify for dispatch',()=>{
  const a=claim('a','admitted',['b']), b=claim('b','checked');
  for(const other of [[],[a,b],[{...b,current:false}],[{...b,not_rechecked:true}],[{...b,uses_truncated:true}],
    [{...b,uses:undefined}],[{...b,axioms:[{name:'unsafe'}]}],[claim('b','checked',['a'])]]){
    assert.equal(plan(a,...other)[0].ready,false);
  }
  assert.equal(plan({...a,current:false},b)[0].ready,false);
});

test('unverified prerequisite evidence, imported admissions and pending comparisons wait',()=>{
  const a=claim('a','admitted',['b']), b=claim('b','checked');
  assert.equal(plan(a,{...b,current:null})[0].ready,false);
  assert.equal(plan({...a,uses:[{name:'imported',in_notebook:false}]})[0].ready,false);
  const source={project_claims:[a,b],sha256:'saved',cells:[]};
  const {planToken}=require('../../dist/proof-plan');
  const pending={...source,preview:{freshness:{status:'checking'}}};
  assert.notEqual(planToken(source),planToken(pending));
  assert.equal(proofPlan(pending)[0].ready,false);
});

test('a consumed background sample is checked again before dispatch',async()=>{
  const {planSnapshot}=require('../../dist/proof-plan');
  let calls=0;
  const response=await planSnapshot({request:async()=>({status:200,json:{project_claims:[claim('a')],
    preview:{freshness:{status:++calls===1?'checking':'compared'}}}})},new AbortController().signal);
  assert.equal(response.json.preview.freshness.status,'compared');
  assert.equal(calls,2);
});

test('Review gets consistent evidence for baseline and protection even without admissions',async()=>{
  const {planSnapshot}=require('../../dist/proof-plan');
  let calls=0;
  const backend={request:async()=>{
    const pending=++calls%2===1;
    return {status:200,json:{project_claims:[{...claim('a','checked'),current:pending?null:true}],
      preview:{freshness:{status:pending?'checking':'compared'}}}};
  }};
  const read=await planSnapshot(backend);
  const write=await planSnapshot(backend);
  assert.equal(read.json.project_claims[0].current,true);
  assert.deepEqual(write,read);
  assert.equal(calls,4);
});

test('Odin dispatch does not wait on comparisons without admissions',async()=>{
  const {planSnapshot}=require('../../dist/proof-plan');
  let calls=0;
  const backend={request:async()=>{
    assert.equal(++calls,1);
    return {status:200,json:{project_claims:[claim('a','checked')],preview:{freshness:{status:'checking'}}}};
  }};
  await planSnapshot(backend,new AbortController().signal);
  assert.equal(calls,1);
});
