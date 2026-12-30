const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { JSDOM } = require('jsdom');
const project = require('../media/project-model.js');
const tick = () => new Promise((done) => setImmediate(done));
const first = 'a'.repeat(64),
  second = 'b'.repeat(64);
const job = '12345678-0000-4000-8000-000000000001';

async function open(
  t,
  {
    proposal = false,
    role = 'owner',
    jobs = [],
    desktop = false,
    sharedOnly = false,
    extra = {},
    baseline = null,
    readers = [],
  } = {},
) {
  const { window } = new JSDOM('<div id="project-workspace" data-csrf="test"></div>', {
    runScripts: 'outside-only',
  });
  t.after(() => window.close());
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.glitnirProject = project;
  const target = { path: 'Demo.lean', claim: 'demo' };
  const versions = [{ id: first, state: 'current', num: 1, title: 'Base' }];
  if (proposal)
    versions.unshift({
      id: second,
      state: 'proposal',
      base: first,
      num: 2,
      title: 'Idea',
      submission: { ...target, odin: true },
    });
  if (sharedOnly) {
    versions.pop();
    Object.assign(versions[0], { state: 'current', base: null, hidden_base: true });
  }
  const calls = [];
  let poll;
  window.setInterval = (fn) => {
    poll = fn;
  };
  Object.defineProperty(window.document, 'visibilityState', { value: 'visible' });
  let evidenceLoads = 0;
  const lab = {
    jobs,
    agents: ['alpha', 'beta'],
    canVerify: role === 'owner',
    remaining: 0,
    protected: [],
    ...extra,
  };
  function load(version, action) {
    if (action?.op === 'evidence') evidenceLoads++;
    if (action?.op === 'evidence')
      return {
        version,
        checks: [
          {
            version,
            base: first,
            worker: 'test <svg>',
            files: [
              {
                path: 'Demo.lean',
                digest: version,
                claims: [
                  {
                    name: 'demo',
                    status: 'checked',
                    canonical: first,
                    axioms: ['propext'],
                    uses: [],
                    start: 1,
                    end: 2,
                  },
                ],
              },
            ],
          },
        ],
      };
    if (action?.op === 'read')
      return {
        role,
        notes: [],
        readers,
        lab: structuredClone(
          proposal && version === first ? { ...lab, jobs: [], latestCheck: baseline } : lab,
        ),
      };
    if (action) {
      calls.push({ version, action });
      return {};
    }
    if (!version)
      return {
        head: sharedOnly ? second : first,
        name: 'Example',
        owner: role === 'owner',
        versions,
        memory: [],
      };
    return {
      base: version === second ? first : null,
      config: { 'lean-toolchain': 'v4', 'lake-manifest.json': '{"packages":[]}' },
      files: [
        {
          path: target.path,
          source: 'theorem demo : True := by\n  ' + (version === first ? 'trivial' : 'exact True.intro'),
          digest: version,
          claims: [
            {
              name: 'demo',
              status: version === second ? 'pending' : 'checked',
              canonical: first,
              axioms: [],
              uses: [],
              start: 1,
              end: 2,
            },
          ],
        },
      ],
    };
  }
  if (desktop)
    window.acquireVsCodeApi = () => ({
      postMessage({ seq, version, action }) {
        const value = load(version, action);
        window.dispatchEvent(new window.MessageEvent('message', { data: { seq, value } }));
      },
    });
  window.fetch = async (url, opts) => {
    const action = opts.body && Object.fromEntries(opts.body);
    const version = url.match(/[ab]{64}/)?.[0];
    return { ok: true, json: async () => load(version, action) };
  };
  window.eval(readFileSync(require.resolve('../media/project-workspace.js'), 'utf8'));
  await tick();
  const root = window.document.querySelector('div').shadowRoot;
  const get = (selector) => root.querySelector(selector);
  const action = (key) => get('[data-action="' + key + '"]');
  const click = async (key) => {
    assert.ok(action(key), key);
    action(key).click();
    await tick();
  };
  return { get, click, action, calls, lab, root, poll, evidenceLoads: () => evidenceLoads };
}
test('browser asks Odin only after selecting a runner and confirming the exact saved claim', async (t) => {
  const { get, click, calls } = await open(t);
  await click('tab:4');
  await click('choose-proof');
  await click('dialogClaim:0');
  get('#alias').value = 'Demo';
  get('input[name=agent]').click();
  assert.equal(calls.length, 0);
  assert.match(get('dialog').textContent, /Demo.lean/);
  assert.match(get('dialog').textContent, /cost/i);
  await click('send-proof');
  assert.equal(calls.length, 1);
  const { version, action } = calls[0];
  assert.equal(version, first);
  assert.deepEqual(JSON.parse(action.agents), ['alpha']);
  assert.equal(action.path, 'Demo.lean');
  assert.equal(action.claim, 'demo');
  assert.equal(action.csrf, 'test');
  assert.match(action.request_id, /^[0-9a-f-]{36}$/);
});

test('VS Code study carries typed bounded budget, both agents and no secrets', async (t) => {
  const { get, click, calls } = await open(t, { desktop: true });
  await click('tab:4');
  await click('choose-study');
  await click('dialogClaim:0');
  get('#alias').value = 'Demo';
  get('#budget').value = '17';
  get('input[name=agent][value=mixed]').click();
  await click('send-study');
  assert.equal(calls.length, 0);
  get('#budget').value = '4';
  await click('send-study');
  assert.equal(calls.length, 1);
  const { action } = calls[0];
  assert.deepEqual([...action.agents], ['codex', 'claude']);
  assert.equal(action.budget, 4);
  assert.equal(action.csrf, undefined);
});

test('unverified Odin edits cannot be accepted and read-only users cannot commission work', async (t) => {
  const owner = await open(t, { proposal: true });
  await owner.click('review:2');
  assert.equal(owner.action('approve'), null);
  assert.match(owner.get('.review-box').textContent, /verification/i);
  await owner.click('verify');
  assert.equal(owner.calls.length, 0);
  await owner.click('send-verify');
  assert.equal(owner.calls[0].version, second);
  const guest = await open(t, { role: 'read' });
  await guest.click('tab:4');
  for (const key of ['choose-proof', 'choose-study', 'verify']) assert.equal(guest.action(key), null);
});
test('a candidate must carry separate replay evidence for this revision and base to enable acceptance', async (t) => {
  const receipt = {
    version: second,
    base: first,
    worker: 'test <svg>',
    digest: first,
    elapsed: 20,
    queueSeconds: 3,
    files: 1,
    claims: 1,
    axioms: ['propext'],
  };
  const jobs = [{ kind: 'verify', state: 'checked', receipt, created: 5, id: job }];
  const { get, action, click } = await open(t, { proposal: true, jobs });
  await click('review:2');
  assert.ok(action('approve'));
  assert.match(get('.review-box').textContent, /propext/);
  await click('receipt');
  assert.match(get('dialog').textContent, /test <svg>/);
  assert.match(get('dialog').textContent, /1 file · 1 claim/);
  assert.match(get('dialog').textContent, /Queue · 3 s · Worker time · 20 s/);
  assert.ok(get('dialog details pre'));
  assert.equal(get('dialog pre svg'), null);
  await click('close');
  receipt.version = first;
  await click('tab:2');
  assert.equal(action('approve'), null);
  receipt.version = second;
  receipt.base = second;
  await click('tab:2');
  assert.equal(action('approve'), null);
  receipt.base = first;
  jobs.unshift({ kind: 'verify', state: 'rejected', created: 6, id: job });
  await click('tab:2');
  assert.equal(action('approve'), null);
});
test('resume requires a fresh confirmation and binds a single study', async (t) => {
  const { get, calls, click } = await open(t, {
    jobs: [
      {
        kind: 'study',
        state: 'paused',
        claim: 'demo',
        id: job,
        created: 2,
        results: [{ agent: 'Codex', detail: '<img src=x>' }],
      },
    ],
  });
  await click('tab:4');
  assert.equal(get('#activity img'), null);
  await click('resume:0');
  assert.equal(calls.length, 0);
  await click('send-resume');
  assert.equal(calls[0].action.job, job);
  assert.match(calls[0].action.request_id, /^[0-9a-f-]{36}$/);
});
test('the extension rejects unknown and over-budget operations before dispatch', () => {
  const { researchConsent } = require('../../dist/project-version');
  const study = {
    op: 'study',
    path: 'a.lean',
    alias: 'Demo',
    claim: 'demo',
    agents: ['codex', 'claude'],
    budget: 4,
  };
  assert.match(researchConsent(study), /attempts · 4/);
  assert.equal(researchConsent({ op: 'read' }), undefined);
  assert.throws(() => researchConsent({ ...study, budget: 17 }));
  assert.throws(() => researchConsent({ ...study, agents: ['claude', 'codex'] }));
  assert.throws(() => researchConsent({ op: 'dispatch' }));
  assert.throws(() => researchConsent({ op: 'allowance', reader: 'abc', budget: -1 }));
});
const replay = {
  kind: 'verify',
  state: 'checked',
  id: job,
  created: 7,
  receipt: {
    version: second,
    base: first,
    worker: 'test <svg>',
    digest: first,
    elapsed: 12,
    files: 1,
    claims: 1,
    axioms: ['propext'],
  },
};
test('collaborators can see verification of a single accepted revision without its parent', async (t) => {
  const ui = await open(t, {
    proposal: true,
    role: 'read',
    sharedOnly: true,
    extra: { latestCheck: replay },
  });
  assert.equal(ui.evidenceLoads(), 1);
  assert.ok(ui.action('receipt'));
  assert.equal(ui.action('verify'), null);
  assert.equal(ui.action('review:1'), null);
});
test('retained verification beyond the activity page allows deliberate recheck', async (t) => {
  const ui = await open(t, { proposal: true, extra: { latestCheck: replay } });
  await ui.click('review:2');
  assert.ok(ui.action('approve'));
  await ui.click('receipt');
  assert.match(ui.get('dialog [data-action=verify]').textContent, /recheck/i);
});
test('incompatible revisions visibly explain why no worker check can be submitted', async (t) => {
  const ui = await open(t, { extra: { unsupported: 'External packages <x> are unsupported.' } });
  await ui.click('tab:4');
  assert.match(ui.get('main').textContent, /External packages <x>/);
  assert.equal(ui.get('main x'), null);
  assert.equal(ui.action('verify'), null);
});
test('protection sends the intended state and allowances have an idempotency key', async (t) => {
  const ui = await open(t, {
    desktop: true,
    readers: [{ id: job, login: 'alice', role: 'read', remaining: 2 }],
  });
  const search = ui.get('#find');
  search.value = 'demo';
  search.oninput();
  await ui.click('claim:0');
  await ui.click('protect');
  await ui.click('send-protect');
  assert.equal(ui.calls[0].action.enabled, true);
  assert.match(ui.calls[0].action.request_id, /^[0-9a-f-]{36}$/);
  await ui.click('access');
  await ui.click('allowance:0');
  await ui.click('send-allowance');
  assert.match(ui.calls[1].action.request_id, /^[0-9a-f-]{36}$/);
});
test('polling checks evidence and preserves expanded reports and keyboard focus by job', async (t) => {
  const study = {
    id: '12345678-0000-4000-8000-000000000002',
    kind: 'study',
    state: 'running',
    created: 2,
    results: [{ agent: 'Codex', detail: 'Report' }],
  };
  const ui = await open(t, { proposal: true, jobs: [study, { ...replay, state: 'running', receipt: null }] });
  await ui.click('review:2');
  await ui.click('tab:4');
  ui.get('#activity details').open = true;
  ui.action('cancel:0').focus();
  ui.lab.jobs = [replay, study];
  await ui.poll();
  assert.equal(ui.evidenceLoads(), 1);
  assert.ok(ui.get('#activity details').open);
  assert.equal(ui.root.activeElement, ui.action('cancel:1'));
});

test('readers comparing two shared revisions use both replay records', async (t) => {
  const ui = await open(t, {
    role: 'read',
    proposal: true,
    baseline: { ...replay, receipt: { ...replay.receipt, version: first } },
    extra: { latestCheck: replay },
  });
  const before = ui.evidenceLoads();
  await ui.click('review:2');
  assert.equal(ui.evidenceLoads() - before, 2);
  assert.equal(ui.action('approve'), null);
});
test('candidate checking keeps polling after the cancellable Odin run finishes', async (t) => {
  const proof = { id: job, kind: 'proof', state: 'checking', created: 4 };
  const ui = await open(t, { jobs: [proof] });
  await ui.click('tab:4');
  assert.match(ui.get('#activity').textContent, /Checking candidate/);
  assert.match(ui.get('#activity').textContent, /Updating automatically/);
  assert.equal(ui.action('cancel:0'), null);
  ui.lab.jobs = [{ ...proof, state: 'ready' }];
  await ui.poll();
  assert.ok(ui.action('stage:0'));
});
