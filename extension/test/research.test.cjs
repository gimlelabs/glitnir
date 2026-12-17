const assert = require('node:assert/strict');
const {test} = require('node:test');
const {researchGoal, researchNext} = require('../../dist/research');
const hash='a'.repeat(64);
const row=(name,deps=[])=>({name,current:true,type_sha256:hash,status:'admitted',axioms:[{name:'sorryAx'}],uses:deps.map(name=>({name,in_notebook:true}))});
const source={sha256:hash,preview:{freshness:{status:'compared'},check:{source_sha256:hash,status:'checked_snapshot'}},
  project_claims:[row('independent'),row('helper'),row('middle',['helper']),row('goal',['middle'])]};
const goal={name:'goal',typeHash:hash};

test('a saved research goal follows only its own prerequisite chain',()=>{
  assert.deepEqual(researchGoal(source,'goal'),goal);
  assert.throws(()=>researchGoal(source,'absent'));
  assert.equal(researchNext(source,goal).next,'helper');
  const changed=structuredClone(source);
  changed.project_claims[3].type_sha256='b'.repeat(64);
  assert.equal(researchNext(changed,goal).state,'changed');
  changed.project_claims.pop();
  assert.equal(researchNext(changed,goal).state,'missing');
  const cycle=structuredClone(source);
  cycle.project_claims[1]=row('helper',['goal']);
  assert.equal(researchNext(cycle,goal).state,'blocked');
});

test('a checked goal stays separate from notebook readiness and uncertain inputs',()=>{
  const saved=structuredClone(source);
  for(const claim of saved.project_claims.slice(1)) Object.assign(claim,{status:'checked',axioms:[]});
  assert.equal(researchNext(saved,goal).state,'checked');
  assert.equal(researchNext(saved,goal).other,1);
  saved.project_claims[3].current=null;
  assert.equal(researchNext(saved,goal).state,'unverified');
  saved.project_claims[3].current=false;
  assert.equal(researchNext(saved,goal).state,'stale');
  saved.project_claims[3].current=true;
  saved.project_claims[3].axioms=[{name:'untrusted'}];
  assert.equal(researchNext(saved,goal).state,'blocked');
});

test('research rejects lost identity, incomplete freshness and cyclic checked evidence but permits a diamond',()=>{
  const saved=structuredClone(source);
  saved.project_claims=[row('goal',['left','right']),row('left',['base']),row('right',['base']),row('base')];
  for(const claim of saved.project_claims) Object.assign(claim,{status:'checked',axioms:[]});
  assert.equal(researchNext(saved,goal).state,'checked');
  saved.project_claims[3].uses=[{name:'goal',in_notebook:true}];
  assert.equal(researchNext(saved,goal).state,'blocked');
  saved.project_claims[3].uses=[];
  for(const status of ['checking','unavailable',undefined]){
    saved.preview.freshness=status?{status}:undefined;
    assert.equal(researchNext(saved,goal).state,'unverified');
  }
  assert.equal(researchNext(saved,{name:'goal'}).state,'changed');
  delete saved.project_claims[0].type_sha256;
  assert.throws(()=>researchGoal(saved,'goal'));
});
