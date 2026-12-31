const assert = require('node:assert/strict');
const {test} = require('node:test');
const {researchGoal, researchNext} = require('../../dist/research');
const hash='a'.repeat(64);
const identity={canonical_type_sha256:'c'.repeat(64),statement_environment_sha256:'d'.repeat(64)};
const row=(name,deps=[])=>({name,...identity,current:true,type_sha256:hash,status:'admitted',axioms:[{name:'sorryAx'}],uses:deps.map(name=>({name,in_notebook:true}))});
const source={sha256:hash,preview:{freshness:{status:'compared'},check:{source_sha256:hash,status:'checked_snapshot'}},
  project_claims:[row('independent'),row('helper'),row('middle',['helper']),row('goal',['middle'])]};
const goal={name:'goal',...identity};

test('a saved research goal follows only its own prerequisite chain',()=>{
  assert.deepEqual(researchGoal(source,'goal'),goal);
  assert.throws(()=>researchGoal(source,'absent'));
  assert.equal(researchNext(source,goal).next,'helper');
  const changed=structuredClone(source);
  changed.project_claims[3].canonical_type_sha256='b'.repeat(64);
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
  assert.equal(researchNext(saved,{name:'goal'}).state,'reselect');
  delete saved.project_claims[0].canonical_type_sha256;
  assert.throws(()=>researchGoal(saved,'goal'));
});

// Minimal observations captured from the scoped OfNat headless regression.
// Hold freshness and the imported environment fixed to isolate statement identity.
const {reviewSource, updateProtection, reviewTokens} = require('../../dist/review');
function trick(solved) {
  const sha256 = solved ? '460a7bbe0fc206fddd0a6d626a969e3f7d8021236b19b208b70d12db5d429c88'
    : 'fe3fde207d155c2c471017e26013bfa2e381556c1b0d5bb45f88cf98b9cd01b8';
  return reviewSource({sha256,cells:[],preview:{freshness:{status:'compared'},check:{status:'checked_snapshot',source_sha256:sha256}},
    project_claims:[{...row('Trick.same'),status:solved?'checked':'admitted',axioms:solved?[]:[{name:'sorryAx'}],
      type_sha256:'f11aa70310fba38d3ea8f422b3b0ff29fca000160c367a686f5aadac62b1d32f',
      canonical_type_sha256:solved?'ca18c7e613cecff706c84569b8e537ff266e50b46b5103f5175074decf09a673'
        :'73093e596dfb92c98319e4c313544c28211672ee51270b3a00d0bff17ba706da',
      statement_environment_sha256:hash}]});
}

test('Eq 0 1 printed after changing OfNat does not solve the saved goal',()=>{
  const saved=researchGoal(trick(false),'Trick.same');
  assert.equal(researchNext(trick(false),saved).state,'open');
  assert.equal(researchNext(trick(true),saved).state,'changed');
});

test('Eq 0 1 printed after changing OfNat does not match the protected pin',()=>{
  const protect=current=>updateProtection(current,[],'protect','Trick.same');
  assert.notDeepEqual(protect(trick(false)),protect(trick(true)));
});

test('stale goal and protection actions cannot confirm replacement observations for identical text',()=>{
  const saved=reviewTokens(trick(true),undefined,[],undefined);
  for(const field of ['canonical_type_sha256','statement_environment_sha256','current']){
    const next=trick(true);
    next.project_claims[0][field]=field==='current'?false:'e'.repeat(64);
    const changed=reviewTokens(next,undefined,[],undefined);
    assert.notEqual(changed.goalToken,saved.goalToken);
    assert.notEqual(changed.token,saved.token);
  }
});

test('goal continuity follows canonical statement and imported environment, independent of proof or display',()=>{
  const current=trick(true);
  const saved=researchGoal(current,'Trick.same');
  const claim=current.project_claims[0];
  current.sha256=current.preview.check.source_sha256='1'.repeat(64);
  claim.type_sha256='2'.repeat(64);
  assert.equal(researchNext(current,saved).state,'checked');
  assert.deepEqual(updateProtection(current,[],'protect',saved.name),[saved]);
  claim.statement_environment_sha256='3'.repeat(64);
  assert.equal(researchNext(current,saved).state,'changed');
  assert.notDeepEqual(updateProtection(current,[],'protect',saved.name),[saved]);
});

test('legacy and incomplete identities cannot silently become the current selection',()=>{
  const current=trick(true), name='Trick.same';
  const saved=researchGoal(current,name);
  const pins=[{name,typeHash:current.project_claims[0].type_sha256}];
  assert.equal(researchNext(current,pins[0]).state,'reselect');
  assert.deepEqual(updateProtection(current,pins,'protect',name),pins);
  assert.deepEqual(updateProtection(current,pins,'unprotect',name),[]);
  for (const field of ['canonical_type_sha256','statement_environment_sha256']){
    for(const value of [undefined,'bad',[hash]]){
      const incomplete=trick(true);
      incomplete.project_claims[0][field]=value;
      assert.equal(researchNext(incomplete,saved).state,'reselect');
      assert.throws(()=>researchGoal(incomplete,name));
      assert.throws(()=>updateProtection(incomplete,[],'protect',name));
    }
  }
  current.project_claims.push(current.project_claims[0]);
  assert.throws(()=>updateProtection(current,[],'protect',name));
  assert.throws(()=>researchGoal(current,name));
});
