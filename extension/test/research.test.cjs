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

const {loadGoals, updateGoals, researchOverview} = require('../../dist/research');

test('goal collections migrate once, persist order and cannot silently switch statements', () => {
  const legacy = {name:'middle'};
  const saved = loadGoals(undefined,legacy);
  assert.deepEqual(saved,[legacy]);
  const both = updateGoals(source,saved,'goal','goal');
  assert.deepEqual(both,[legacy,goal]);
  assert.throws(()=>updateGoals(source,both,'goal','middle'));
  assert.throws(()=>updateGoals(source,both,'clearGoal','absent'));
  const ordered = updateGoals(source,both,'prioritizeGoal','goal');
  assert.deepEqual(ordered,[goal,legacy]);
  assert.notEqual(reviewTokens(source,undefined,[],both).goalToken,reviewTokens(source,undefined,[],ordered).goalToken);
  assert.notEqual(reviewTokens(source,undefined,[],both).goalToken,reviewTokens(source,undefined,[goal],both).goalToken);
  const updated = updateGoals(source,ordered,'updateGoal','middle');
  assert.deepEqual(updated,[goal,{...identity,name:'middle'}]);
  const cleared = updateGoals(source,updateGoals(source,updated,'clearGoal','middle'),'clearGoal','goal');
  assert.deepEqual(loadGoals(cleared,legacy),[]);
  assert.deepEqual(saved,[legacy]);
});

test('one hidden admission has one root and 233 blocked claims even without verified Lake inputs', () => {
  const s = structuredClone(source);
  const claims = Array.from({length:263}, (_,i)=>row(String(i),i ? [String(i-1)] : []));
  s.project_claims=claims;
  for (const [i,c] of claims.entries()) {
    c.current=null;
    if (i<29) Object.assign(c,{status:'checked',axioms:[]});
  }
  const goals = [0,1,30,262].map(i=>researchGoal(s,String(i)));
  claims[1].canonical_type_sha256='5'.repeat(64);
  const report=researchOverview(s,goals);
  assert.deepEqual(report.goals.map(g=>g.state), ['unverified','changed','blocked','blocked']);
  assert.equal(report.claims.filter(c=>c.kind==='checked').length,29);
  assert.deepEqual(report.claims.filter(c=>c.kind==='gap').map(c=>c.name),['29']);
  assert.equal(report.claims.filter(c=>c.kind==='blocked').length,233);
  for (let i=262;i>29;i--) assert.equal(report.claims[i].via,String(i-1));
  assert.equal(report.goals[3].next,undefined,'an investigative path must not confer readiness');
  claims[1].canonical_type_sha256=identity.canonical_type_sha256;
  for(const c of claims) Object.assign(c,{status:'checked',axioms:[]});
  assert.ok(researchOverview(s,goals).goals.every(g=>g.state==='unverified'));
  claims[15].not_rechecked=true;
  assert.equal(researchOverview(s,goals).goals[3].state,'blocked');
});

test('local traces distinguish competing roots, imported admissions and incomplete evidence',()=>{
  const s=structuredClone(source);
  s.project_claims.push(row('both',['middle','independent']));
  const report=researchOverview(s,[goal]);
  assert.equal(report.claims.at(-1).via,'independent');
  for(const edit of [
    {uses:[{name:'goal',in_notebook:true}]}, {uses_truncated:true}, {uses:undefined},
    {uses:[{name:'missing',in_notebook:true}]}, {uses:[{name:'X',in_notebook:false}]},
    {current:false}, {not_rechecked:true}, {axioms:[]},
  ]){
    const changed=structuredClone(s);
    Object.assign(changed.project_claims[1],edit);
    const result=researchOverview(changed,[goal]);
    assert.equal(result.claims[3].via,undefined);
    assert.notEqual(result.claims[3].kind,'gap');
  }
  s.project_claims.push(row('goal'));
  assert.ok(researchOverview(s,[goal]).claims.every(c=>c.kind==='unknown'));
});

test('the goal graph counts distinct original goals, including multiple gaps and shared paths', () => {
  const {goalGraph} = require('../../dist/research');
  const input = structuredClone(source);
  input.project_claims.push(row('fork',['middle','helper','independent']),row('other',['helper']));
  const goals = ['goal','fork','other','absent'].map(name=>({...identity,name}));
  assert.equal(goalGraph(input, []), undefined);
  const model = goalGraph(input,goals);
  assert.deepEqual(model.gaps,[{name:'helper',count:3},{name:'independent',count:1}]);
  assert.equal(model.goals[3].state,'missing');
  assert.doesNotMatch(JSON.stringify(model), /_sha256/);
  input.project_claims.at(-1).canonical_type_sha256 = 'f'.repeat(64);
  input.project_claims.at(-2).uses_truncated = true;
  assert.deepEqual(goalGraph(input,goals).gaps,[{name:'helper',count:1}]);
  input.project_claims[1].current = false;
  assert.deepEqual(goalGraph(input,goals).gaps,[]);
  input.preview.check.through_line = 10;
  assert.equal(goalGraph(input,goals).incomplete,true);
});
