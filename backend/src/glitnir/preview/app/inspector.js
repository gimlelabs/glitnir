// The workbench's claim inspector and proof goals.
(() => {
  'use strict';
  const workbench = window.glitnirWorkbench;
  const {$, API, HOST, UI, cellEntries, checkBusy, checkThroughHTML, checkedStatementHTML, claim, claimReading, claims,
    currencyNoted, currencyText, docHTML, environmentEpoch, esc, fetch, helpHTML, icon, inlineHTML,
    leanOff, leanVersion, lineLinkHTML, linkedPath, load, projectMode, recorded, refresh, statusOf, title, trimmed,
    useChipsHTML, walkthroughMessage, walkthroughUnchecked} = workbench;
  // Defined by a later file and bound when it loads: nothing may call one while the page is still loading.
  const render = (...a) => workbench.render(...a);
  // ----- inspector ------------------------------------------------------------------
  function refutationHTML(c) {
    return c.refutation ? `<div class="insp-section"><h5>Refutation${c.refutation.context === c.context ? '' : ' · old context'}</h5><p class="small">A proof of <code>¬ ${esc(c.name)}</code>, recorded beside the notebook; last check ${esc(c.refutation.verdict)}.</p><pre>${esc(':= by\n  ' + c.refutation.script.join('\n  '))}</pre></div>` : '';
  }

  // A saved project claim: its record's status, currency and assumptions by
  // module, and the docstring of its exact source.
  function proofScope(name) {
    return [...document.querySelectorAll('#doc .source-controls[data-proof-claim]')].find(el => el.dataset.proofClaim === name && el.dataset.sha === UI.data.sha256);
  }
  const inputsUnverified = saved => saved?.current === null && !!saved.input_verification_message;
  function projectInspectorHTML(c) {
    const saved = c.project;
    const cell = UI.data.cells.find(cell => cell.claim === c.name);
    const reading = cell ? claimReading(trimmed(cellEntries(cell))) : null;
    const checkLabel = saved.not_rechecked ? 'saved check' : 'last check';
    const modules = new Map();
    for (const axiom of saved.axioms) modules.set(axiom.module, [...(modules.get(axiom.module) || []), axiom.name]);
    const statement = saved.example === true ? checkedStatementHTML(saved, true) : '';
    const checked = statement ? `<div class="insp-section">${statement}</div>` : '';
    const compatibility = walkthroughUnchecked() ? `<div class="note-line walkthrough-compatibility" data-tone="muted">${icon('branch')}<span>${esc(walkthroughMessage())}</span></div>` : '';
    const check = checkThroughHTML(saved, `Check lines 1–${saved.end_line}`, `Checks the saved file from the start through this declaration. Later claims keep their previous results. Shortcut: r.`, 'inspector');
    return `
      <div class="focus">${reading?.doc ? `<div class="eq">${docHTML(reading.doc)}</div>` : ''}
        <dl><dt>name</dt><dd>${esc(saved.example === true ? c.label : c.name)}</dd><dt>lines</dt><dd>${cell ? lineLinkHTML(saved.start_line, saved.end_line) : '—'}</dd><dt>uses</dt><dd class="insp-uses">${!Array.isArray(saved.uses) ? '<span class="muted">not recorded by this check</span>' : saved.uses.length ? `<span class="uses">${useChipsHTML(saved)}</span>` : '—'}</dd></dl></div>
      ${compatibility}${checked}
      ${(workbench.inspectorExtensions || []).map(extension => extension.render?.(c) || '').join('')}
      ${proofGoalsHTML(c)}
      <div class="insp-section"><h5>Axioms used</h5>
        ${saved.axioms.some(a => a.name === 'sorryAx') ? '<p class="small axiom-warning">The checked proof depends on <code>sorry</code>.</p>' : ''}
        <p class="small muted">${modules.size ? `The ${checkLabel} found these axioms in the proof or the lemmas it uses.` : 'None'}</p>
        ${modules.size ? [...modules].map(([module, names]) => `<p class="small muted axiom-module">${esc(module)}</p><div class="axioms">${names.map(name => `<code>${esc(name)}</code>`).join('')}</div>`).join('') : ''}</div>
      ${check ? `<div class="insp-actions"><div class="insp-check">${check}</div></div>` : ''}
      `;
  }

  // ----- proof goals ------------------------------------------------------------------
  // One observation of the saved file serves every declaration. Source and
  // dependency changes make it stale; check status is tracked independently.
  let goalTimer, goalEpoch = 0;
  let goalPosition;
  let inspectorHTML;
  const blockedByLean = trace => trace.message?.startsWith('Another Lean run is in progress');
  const traceRunning = trace => ['running', 'saving'].includes(trace?.status);
  const traceFinished = trace => ['ready', 'partial'].includes(trace?.status);
  const traceChecking = trace => traceFinished(trace) && trace.freshness?.status === 'checking';
  // The dependency epoch in which this page first saw each observation. An
  // observation seen only before a dependency change describes the old state.
  const traceSeen = new Map();
  const traceRechecks = new Map();
  async function fetchTrace(wait = false) {
    const response = await fetch(wait ? '/api/proof/trace?wait=1' : '/api/proof/trace', {cache: 'no-store', headers: API});
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(answer.error || `the server answered ${response.status}`);
    return answer;
  }
  async function readTrace(wait = false) {
    const environment = environmentEpoch();
    let answer = await fetchTrace(wait);
    // First seen after a dependency change: when it was recorded is unknown.
    if (answer.id && !traceSeen.has(answer.id)) traceSeen.set(answer.id, environment === 0 ? 0 : -1);
    if (answer.id && traceRechecks.get(answer.id) === environment && answer.freshness?.status === 'matched') {
      traceSeen.set(answer.id, environment);
      traceRechecks.delete(answer.id);
    } else if (answer.id && traceSeen.get(answer.id) !== environment && answer.freshness?.status === 'matched') {
      // The first match may predate this page's dependency event. Consuming it
      // makes the next server read start a new input comparison without Lean.
      const previousId = answer.id;
      answer = await fetchTrace();
      if (answer.id === previousId && traceChecking(answer)) traceRechecks.set(answer.id, environment);
      if (answer.id && !traceSeen.has(answer.id)) traceSeen.set(answer.id, -1);
    }
    return answer;
  }
  // Reuse a finished observation while this page has noticed no dependency
  // change since it first saw the result or started the run. This page-local
  // epoch is not a comparison with the current project bytes.
  const reusable = (trace, sha256) => traceFinished(trace) && trace.freshness?.status === 'matched'
    && trace.source_sha256 === sha256 && trace.id && traceSeen.get(trace.id) === environmentEpoch();
  async function inspectGoals(action) {
    const refresh = action === 'refresh';
    // Navigating from the graph can read a trace, never start or replace one.
    const canRecord = (action === 'show' || refresh) && HOST?.capabilities?.runLean !== false;
    if (action === 'view' && currentGoalTrace()) return;
    if (HOST?.capabilities?.recording === false || (refresh && HOST?.capabilities?.runLean === false)) return;
    if (!UI.data || linkedPath() || leanOff() || walkthroughUnchecked() || document.body.classList.contains('unsaved-lean')) return;
    if (UI.goals?.starting || traceRunning(UI.goals?.trace) || traceChecking(UI.goals?.trace)) return;
    if (action !== 'view' && checkBusy()) return;
    const sha256 = UI.data.sha256, epoch = ++goalEpoch, environment = environmentEpoch();
    clearTimeout(goalTimer);
    const started = Date.now();
    // Withhold the earlier result until the server has compared its inputs.
    let previous = null;
    UI.goals = {previous, starting: true, phase: 'read', viewing: action === 'view', started, refreshing: refresh, environment, trace: {status: 'running', source_sha256: sha256, message: 'Reading proof observation', nodes: []}};
    render();
    try {
      // Reuse a matching recording or follow a run already in progress.
      // Only a run started by this preview is cancelled from here.
      let trace = await readTrace();
      if (epoch !== goalEpoch) return;
      let owned = false;
      const joined = traceRunning(trace) && trace.source_sha256 === sha256 && trace.id;
      const verified = reusable(trace, sha256);
      if (verified) previous = trace;
      const replaceRecorder = trace.saved && trace.freshness?.status === 'stale'
        && trace.freshness.reason === 'recorder_changed' && trace.source_sha256 === sha256
        && UI.data?.sha256 === sha256 && environment === environmentEpoch()
        && !document.body.classList.contains('unsaved-lean');
      if (canRecord && !joined && (refresh || replaceRecorder || !traceFinished(trace))) {
        UI.goals = {...UI.goals, phase: 'start'};
        const response = await fetch('/api/proof/start', {method: 'POST', headers: {...API, 'Content-Type': 'application/json'}, body: JSON.stringify({sha256})});
        trace = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(trace.error || `the server answered ${response.status}`);
        if (trace.id) traceSeen.set(trace.id, environment);
        owned = true;
      }
      if (epoch !== goalEpoch) return;
      const cancel = UI.goals.cancel;
      if (cancel) {
        if (owned && traceRunning(trace)) void fetch('/api/proof/cancel', {method: 'POST', headers: {...API, 'Content-Type': 'application/json'}, body: '{}'}).catch(() => null);
        goalEpoch++;
        UI.goals = {previous: null, environment, trace: {status: 'stopped', source_sha256: sha256, nodes: []}};
        render();
        return;
      }
      UI.goals = {previous: traceFinished(trace) ? null : previous, started, refreshing: refresh, environment, trace, owned};
      render();
      if (traceRunning(trace) || traceChecking(trace)) followProof(trace, epoch);
    } catch (error) {
      if (epoch !== goalEpoch) return;
      UI.goals = {previous, environment, trace: {status: 'unavailable', source_sha256: sha256, message: error.message || String(error), nodes: []}};
      render();
    }
  }
  function resumeNotebookPolling() {
    const job = UI.data?.lean_job;
    if (!linkedPath() && ((job?.same_process && job.kind === 'proof') || UI.data?.preview?.freshness?.status === 'checking')) {
      void refresh();
    }
  }
  function followProof(trace, epoch) {
    // The local service holds one request until completion or the next progress
    // update. Other readers keep their existing timed polling behavior.
    const wait = trace.wait_for_update === true;
    goalTimer = setTimeout(() => pollGoals(trace.id, epoch, wait), wait ? 0 : 750);
  }
  async function pollGoals(id, epoch, wait) {
    try {
      const trace = await readTrace(wait);
      if (epoch !== goalEpoch) return;
      if (trace.id !== id) throw new Error('Another proof observation replaced this one. Inspect the goals again.');
      const previous = UI.goals.trace;
      UI.goals = {...UI.goals, previous: traceFinished(trace) ? null : UI.goals.previous, trace};
      if (!updateProofProgress(previous, UI.goals)) render();
      if (traceRunning(trace) || traceChecking(trace)) followProof(trace, epoch);
      else if (blockedByLean(trace)) void load();
      else resumeNotebookPolling();
    } catch (error) {
      if (epoch !== goalEpoch) return;
      UI.goals = {...UI.goals, trace: {status: 'unavailable', source_sha256: UI.goals.trace.source_sha256, message: error.message || String(error), nodes: []}};
      render();
      resumeNotebookPolling();
    }
  }
  async function cancelGoals() {
    if (UI.goals?.trace?.status === 'saving') return;
    if (!traceRunning(UI.goals?.trace) && !traceChecking(UI.goals?.trace)) return;
    // Asked before the observation started: cancel it once it has.
    if (UI.goals.starting && UI.goals.phase === 'read') {
      goalEpoch++;
      UI.goals = {environment: UI.goals.environment, trace: {status: 'stopped', source_sha256: UI.goals.trace.source_sha256, nodes: []}};
      render();
      return;
    }
    if (UI.goals.starting) { UI.goals = {...UI.goals, cancel: true, trace: {...UI.goals.trace, message: 'Cancelling'}}; render(); return; }
    if (traceChecking(UI.goals.trace)) {
      goalEpoch++;
      clearTimeout(goalTimer);
      UI.goals = {...UI.goals, trace: {status: 'stopped', source_sha256: UI.goals.trace.source_sha256, nodes: []}};
      render();
      void fetch('/api/proof/cancel', {method: 'POST', headers: {...API, 'Content-Type': 'application/json'}, body: '{}'}).catch(() => null);
      resumeNotebookPolling();
      return;
    }
    if (!UI.goals.owned) {
      // Joined, not started here: stop following it and leave it running.
      goalEpoch++;
      clearTimeout(goalTimer);
      UI.goals = {...UI.goals, trace: {status: 'detached', source_sha256: UI.goals.trace.source_sha256, nodes: []}};
      render();
      return;
    }
    UI.goals = {...UI.goals, trace: {...UI.goals.trace, message: 'Cancelling'}};
    render();
    // Cancelling only stops work, so unsaved edits never hold it back.
    await fetch('/api/proof/cancel', {method: 'POST', headers: {...API, 'Content-Type': 'application/json'}, body: '{}'}).catch(() => null);
  }
  const goalBlocksHTML = (goals, empty) => goals.length
    ? goals.map(goal => {
      const at = goal.indexOf('\n⊢');
      if (at < 0) return `<pre class="goal goal-block goal-target">${esc(goal)}</pre>`;
      return `<div class="goal-block"><pre class="goal goal-target">${esc(goal.slice(at + 1))}</pre><div class="goal-context"><div class="goal-detail-label">Context</div><pre class="goal">${esc(goal.slice(0, at))}</pre></div></div>`;
    }).join('')
    : empty;
  const progressSeconds = run => Math.max(0, Math.floor((Date.now() - (run.started ?? Date.now())) / 1000));
  const progressStage = trace => traceChecking(trace) ? trace.freshness.message || 'Comparing captured inputs' : trace.message || 'Preparing the saved proof';
  function updateProofProgress(previous, run) {
    // Within a phase only the stage and clock change. Keep Cancel mounted and focused.
    const trace = run.trace;
    if (previous.status !== trace.status || previous.source_sha256 !== trace.source_sha256
      || previous.message === 'Cancelling' || trace.message === 'Cancelling'
      || !(traceRunning(trace) || (traceChecking(previous) && traceChecking(trace)))) return false;
    const activity = $('proof-run-activity');
    const stage = activity.querySelector('.proof-progress-stage');
    const time = activity.querySelector('.proof-progress-time');
    if (!stage || !time) return false;
    const message = progressStage(trace) + '…';
    if (stage.textContent !== message) stage.textContent = message;
    time.textContent = progressSeconds(run) + 's elapsed';
    return true;
  }
  function proofProgressHTML(run) {
    const seconds = progressSeconds(run);
    const title = run.viewing ? 'Opening saved proof steps' : run.trace.status === 'saving' ? 'Saving proof observation'
      : traceChecking(run.trace) ? 'Comparing proof inputs' : run.refreshing ? 'Refreshing proof goals' : 'Recording proof goals';
    return `<section class="proof-progress"><div class="check-progress-copy"><span class="check-progress-indicator" aria-hidden="true"></span><div><div role="status"><strong class="proof-progress-title">${title}</strong><div class="proof-progress-stage goal-state">${esc(progressStage(run.trace))}…</div></div><div class="small muted proof-progress-time">${seconds}s elapsed</div></div></div><button type="button" class="secondary" data-act="goal-cancel"${run.trace.status === 'saving' ? ' disabled' : ''}>${run.trace.status === 'saving' ? 'Finishing' : traceChecking(run.trace) || !run.starting && !run.owned ? 'Stop following' : 'Cancel'}</button></section>`;
  }
  function inspectorProgress(goals) {
    if (!traceRunning(goals?.trace)) return '';
    if (goals.trace.status === 'saving') return 'Saving…';
    if (goals.trace.message === 'Cancelling') return 'Cancelling…';
    if (goals.refreshing) return 'Refreshing…';
    return goals.phase === 'read' ? 'Loading…' : 'Recording…';
  }
  function proofGoalsHTML(c, range = c.project, renderSteps = goalStepsHTML, renderHeader) {
    function heading(display) {
      const help = HOST?.capabilities?.runLean === false
        ? 'These goals show what Lean still needed to prove before and after each tactic.'
        : 'See what Lean still needs to prove before and after each tactic. Run Check to update the proof status.';
      const version = leanVersion(display?.environment?.toolchain);
      const captured = display?.environment?.kind === 'frozen_snapshot' ? 'from a captured snapshot ' : '';
      const recording = version ? ` Recorded ${captured}with Lean ${version}.` : '';
      return `<h5>Proof steps ${helpHTML('proof-goals', 'About proof goals', help + recording)}</h5>`;
    }
    const unavailable = content => renderHeader ? renderHeader('') + content : `<div class="insp-section goal-section">${heading()}${content}</div>`;
    if (HOST?.capabilities?.recording === false) return unavailable('<p class="small muted">No proof steps saved for this source. Read the proof in Source.</p>');
    const saved = recorded() && HOST?.recordedTrace?.(UI.data.sha256,c.name);
    if (recorded() && HOST?.recordedTrace && !saved) return unavailable('<p class="small muted">No matching steps saved. Read the proof in Source.</p>');
    if (linkedPath()) return unavailable('<p class="small muted">Open this notebook in its own preview to inspect its proof goals.</p>');
    if (leanOff() || walkthroughUnchecked()) return unavailable(`<p class="small muted">${esc(walkthroughUnchecked() ? walkthroughMessage() : UI.data.preview?.lean?.message || `Proof steps need Lean ${leanVersion(UI.data.preview.lean.toolchain)}.`)} The saved proof stays readable.</p>`);
    const goals = UI.goals, trace = goals?.trace;
    const dirty = document.body.classList.contains('unsaved-lean');
    const empty = trace?.status === 'idle';
    const record = renderHeader && empty;
    const button = refresh => (refresh || record) && HOST?.capabilities?.runLean === false ? '' : `<button type="button" class="${renderHeader && !refresh ? 'primary' : 'secondary'}" data-act="goal" data-id="${esc(c.name)}"${refresh ? ' data-refresh="true" aria-label="Refresh proof steps"' : ''}${dirty || checkBusy() ? ' disabled title="Wait for the current run to finish, or save any edits, before starting another run."' : ''}>${refresh ? icon('replay') + 'Refresh' : record ? 'Record proof steps' : 'Show proof steps'}</button>`;
    const note = (tone, text) => `<div class="note-line goal-note" data-tone="${tone}">${icon(tone === 'red' ? 'x' : 'branch')}<span>${text}</span></div>`;
    let message = '', display = null;
    let refresh = false;
    if (renderHeader && dirty && !trace) {
      message = note('muted', 'Save or revert your edits before opening saved proof steps.');
    } else if (empty) {
      message = note('muted', record && HOST?.capabilities?.runLean !== false
        ? 'No saved proof steps. Recording runs Lean on the saved notebook.' : 'No saved proof steps for this notebook.');
    } else if (trace && !traceRunning(trace)) {
      if (trace.source_sha256 !== UI.data.sha256) { message = note('amber', 'The saved source changed since these goals were recorded.'); refresh = true; }
      else if (goals.environment !== environmentEpoch()) { message = note('amber', 'The source or its dependencies changed since these goals were recorded.'); refresh = true; }
      else if (trace.status === 'detached') message = note('muted', 'Stopped following the recording. Lean is still running.');
      else if (trace.status === 'stopped') message = note('muted', 'Stopped following proof steps. Select Show to inspect again.');
      else if (trace.status === 'cancelled') message = note('muted', 'Recording cancelled. No goals were recorded in this run.');
      else if (blockedByLean(trace)) message = note('amber', UI.data.lean_job
        ? 'Lean is busy. See the running job in the top bar.'
        : 'Another Lean run blocked this attempt. Try again.');
      else if (!traceFinished(trace)) message = note('red', `No proof goals: ${esc(trace.message || trace.status)}`);
      else if (traceChecking(trace)) message = note('muted', 'Comparing captured inputs with the saved project…');
      else if (trace.freshness?.status === 'stale') { message = note('amber', `These goals are stale. ${esc(trace.freshness.message || 'The recorded inputs changed.')}`); refresh = true; }
      else if (trace.freshness?.status === 'matched' && traceSeen.get(trace.id) !== environmentEpoch()) {
        message = note('amber', 'Recorded Lean context could not be revalidated after dependencies changed. Refresh records it again.');
        refresh = true;
      }
      else if (trace.freshness?.status !== 'matched') {
        message = note('amber', `These are historical goals. ${esc(trace.freshness?.message || 'Current inputs have not been verified.')}`);
        display = trace;
        refresh = true;
      }
      else {
        if (renderHeader) message = note('muted', `${trace.saved ? 'Saved observation: ' : ''}Recorded inputs matched the latest comparison sample. Goals are shown as recorded; use Check for proof status.`);
        display = trace;
        refresh = true;
      }
    }
    const previous = !display && previousGoalTrace();
    if (previous) {
      display = previous;
      refresh = true;
    }
    // Both Derivation and the inspector use only the selected declaration's saved steps.
    if (display && saved) display = saved;
    const key = display ? goalKey(c.name, display) : '';
    const results = display ? `<div class="goal-results" data-goal-key="${esc(key)}" tabindex="0" role="region" aria-label="Recorded proof goals">${renderSteps(c, display, key, range)}</div>` : '';
    const action = traceRunning(trace) || traceChecking(trace) ? '' : button(refresh);
    const saveError = trace?.save_error ? note('amber', `This observation could not be saved: ${esc(trace.save_error)}`) : '';
    if (renderHeader && goals?.viewing) message = note('muted', 'Opening saved proof steps…');
    const content = saveError + message + (previous ? '<p class="small muted goal-previous-recording">Previous recording</p>' : '') + results;
    if (renderHeader) return renderHeader(action) + content;
    const stage = inspectorProgress(goals);
    const progress = stage ? `<span class="goal-progress"><span class="check-progress-indicator" aria-hidden="true"></span>${stage}</span>` : '';
    return `<div class="insp-section goal-section"><div class="goal-heading">${heading(display)}${progress}${refresh ? action : ''}</div>${content}${refresh ? '' : action}</div>`;
  }

  function goalKey(name, trace) {
    return JSON.stringify([name, UI.data.sha256, trace?.id, environmentEpoch()]);
  }
  function selectGoalStep(control) {
    const key = control.closest('.goal-results')?.dataset.goalKey;
    const picker = control.closest('.goal-results')?.querySelector('[data-act="goal-picker"]');
    const index = Number(control.value);
    if (!key || !picker || !Number.isInteger(index) || index < 0 || index >= picker.options.length) return;
    goalPosition = {key, index, split: Number(control.dataset.split)};
    render();
    const results = $('insp').querySelector('.goal-results');
    if (control.dataset.act !== 'goal-branch') {
      results.scrollTop = 0;
      return;
    }
    const tactic = results.querySelector('.goal-full-tactic');
    const bottom = Math.min(results.getBoundingClientRect().bottom, $('insp').getBoundingClientRect().bottom, window.innerHeight);
    if (tactic && bottom > 0 && tactic.getBoundingClientRect().top >= bottom) {
      tactic.focus({preventScroll: true});
      tactic.scrollIntoView?.({block: 'nearest'});
    }
  }
  function editGoalSource(button) {
    const trace = UI.goals?.trace;
    if (!HOST || linkedPath() || document.body.classList.contains('unsaved-lean')
      || !reusable(trace, UI.data.sha256) || trace.id !== button.dataset.trace) return;
    HOST.openSource({
      index: Number(button.dataset.index),
      sha256: UI.data.sha256,
      trace: {id: trace.id, node: Number(button.dataset.node)},
    });
  }
  function goalSourceHTML(trace, node) {
    const {start, end} = node.range;
    const cell = HOST && trace === UI.goals?.trace && reusable(trace, UI.data.sha256)
      && UI.data.cells.find(c => c.start <= start.line && end.line <= c.end);
    const edit = cell && HOST?.capabilities?.edit !== false ? `<button type="button" class="source-edit" data-act="goal-edit" data-index="${cell.index}" data-trace="${esc(trace.id)}" data-node="${node.id}" aria-label="Edit tactic in VS Code" title="Edit tactic in VS Code"${document.body.classList.contains('unsaved-lean') ? ' disabled' : ''}>${icon('edit')}</button>` : '';
    return `<span class="source-controls">${lineLinkHTML(start.line, end.line, false)}${edit}</span>`;
  }
  function goalInferences(nodes) {
    const splits = new Map(), branches = new Map(), related = new Map();
    nodes.forEach((node, offset) => {
      if (!node.before_ids?.length || !Array.isArray(node.after_ids)) return;
      const [goal, ...others] = node.before_ids;
      const remaining = new Set(node.after_ids);
      const before = new Set(node.before_ids);
      if (before.size !== node.before_ids.length || remaining.size !== node.after_ids.length) return;
      // A split or branch step must replace the focused goal and leave the
      // other goals in this tactic's scope present.
      if (remaining.has(goal) || others.some(id => !remaining.has(id))) return;
      const step = offset + 1;
      const branch = branches.get(goal);
      if (branch) {
        const earlier = nodes[branch.step - 1];
        const nested = earlier && node.start >= earlier.start && node.end <= earlier.end
          && (node.start > earlier.start || node.end < earlier.end);
        if (!earlier || nested) {
          branch.step = step;
          related.set(step, branch.split);
        }
      }
      const added = node.after_ids.flatMap((id, i) => before.has(id) ? [] : [{id, text: node.after[i], split: step, step: 0}]);
      if (added.length < 2) return;
      splits.set(step, added);
      for (const child of added) branches.set(child.id, child);
    });
    return {splits, related};
  }

  function goalInferenceHTML(nodes, index, pinned) {
    const {splits, related} = goalInferences(nodes);
    const split = splits.has(pinned) ? pinned : splits.has(index) ? index : related.get(index) ?? splits.keys().next().value;
    const children = splits.get(split);
    if (!children) return '';
    const target = text => {
      const marker = text.indexOf('\n⊢ ');
      const label = marker < 0 ? text : text.slice(marker + 1);
      return esc(label.length > 120 ? label.slice(0, 120) + '…' : label);
    };
    const caption = step => {
      const text = nodes[step - 1].text.trim().split('\n', 1)[0];
      return esc(text.length > 32 ? text.slice(0, 32) + '…' : text);
    };
    const button = (step, text, label) => `<button type="button" class="secondary goal-branch-button" data-act="goal-branch" data-split="${split}" value="${step}" aria-label="${label} ${target(text)}, step ${step}" aria-pressed="${step === index}" aria-controls="goal-result"><code>${target(text)}</code></button>`;
    const visible = children.slice(0, 6);
    const premises = visible.map((child, i) => {
      if (!child.step) return `<div class="goal-inference-branch"><span class="small muted">No linked step</span><code class="goal-inference-unlinked">${target(child.text)}</code></div>`;
      const closed = nodes[child.step - 1].after_ids.length === 0;
      const tactic = `<code class="goal-inference-tactic">${caption(child.step)}</code>`;
      return `<div class="goal-inference-branch">${closed ? `<div class="goal-inference-rule goal-inference-leaf">${tactic}</div>` : tactic}${button(child.step, child.text, `Subgoal ${i + 1}`)}</div>`;
    }).join('');
    return `<section class="goal-inference" aria-labelledby="goal-inference-title"><h6 id="goal-inference-title" class="goal-result-title">Goal split at step ${split}</h6><div class="goal-inference-premises" role="group" aria-label="Subgoals">${premises}</div>${children.length > visible.length ? `<p class="small muted">${children.length - visible.length} more goals in step ${split}</p>` : ''}<div class="goal-inference-rule"><code>${caption(split)}</code></div><div class="goal-inference-root">${button(split, nodes[split - 1].before[0], 'Original goal')}</div></section>`;
  }

  function goalStepsHTML(c, trace, key, range) {
    const {start_line: start, end_line: end} = range;
    const nodes = workbench.readingSteps(trace.nodes.filter(n => n.range.start.line >= start && n.range.start.line <= end));
    const messages = [...(trace.errors || []), ...(trace.warnings || [])];
    const messagesHTML = messages.length ? `<section class="goal-messages" aria-label="Lean messages for the file"><h6 class="goal-detail-label">Lean messages for the file · ${messages.length}</h6><pre>${esc(messages.join('\n\n'))}</pre></section>` : '';
    if (!nodes.length) {
      return `<div class="note-line goal-note" data-tone="muted">${icon('branch')}<span>No tactic steps were recorded for this claim. It may be a term proof${trace.status === 'partial' ? ', or Lean stopped before it' : ''}.</span></div>${messagesHTML}`;
    }
    const position = goalPosition?.key === key ? goalPosition : null;
    const index = Math.min(position?.index ?? 0, nodes.length);
    const selected = nodes[index - 1];
    const option = (value, label) => `<option value="${value}"${index === value ? ' selected' : ''}>${esc(label)}</option>`;
    const authoredByParent = new Map((trace.explanations || []).map(group => [group.parent, group.authored_id]));
    const rewriteIds = new Set(nodes.filter(node => node.kind === 'Lean.Parser.Tactic.rwSeq').map(node => node.id));
    const options = option(0, 'Starting goals') + nodes.map((node, i) => {
      const authoredId = authoredByParent.get(node.id);
      const text = node.text.trim();
      let tactic = text.split(/\s+/, 1)[0] || 'Tactic';
      if (authoredId) tactic = `explain ${authoredId}`;
      else if (text === ']' && rewriteIds.has(node.parent)) tactic = 'End of rewrite list';
      return option(i + 1, `Step ${i + 1} of ${nodes.length} · ${tactic.slice(0, 40)}`);
    }).join('');
    const navButton = (act, label, value, disabled) => `<button type="button" class="secondary" data-act="${act}" value="${value}" aria-controls="goal-result"${disabled ? ' disabled' : ''}>${label}</button>`;
    const pickerTag = 'select';
    const nav = `<div class="goal-navigation" role="group" aria-label="Proof step navigation">${navButton('goal-prev', 'Previous', index - 1, index === 0)}<${pickerTag} data-act="goal-picker" aria-label="Select a proof step" aria-controls="goal-result">${options}</${pickerTag}>${navButton('goal-next', 'Next', index + 1, index === nodes.length)}</div>`;
    const tactic = selected ? `<div class="goal-tactic-details"><div class="goal-tactic-heading"><h6 class="goal-detail-label">Tactic</h6>${goalSourceHTML(trace, selected)}</div><pre class="goal-full-tactic" data-tactic-key="${esc(JSON.stringify([key, selected.id]))}" tabindex="0" role="region" aria-label="Full tactic for step ${index}"><code>${esc(selected.text)}</code></pre></div>` : '';
    const empty = selected ? emptyAfterGoalsHTML(trace.status) : '<p class="small muted">No starting goals were recorded.</p>';
    const result = `<section id="goal-result" class="goal-result${selected ? '' : ' goal-initial'}" aria-labelledby="goal-result-title"><h6 id="goal-result-title" class="goal-result-title">${selected ? `Goals after step ${index}` : 'Starting goals'}</h6>${goalBlocksHTML(selected ? selected.after : nodes[0].before, empty)}</section>`;
    const before = selected ? `<section class="goal-result goal-before" aria-labelledby="goal-before-title"><h6 id="goal-before-title" class="goal-result-title">Goals before step ${index}</h6>${goalBlocksHTML(selected.before, '<p class="small muted">No goals were recorded before this step.</p>')}</section>` : '';
    return (trace.status === 'partial' ? `<div class="note-line goal-note" data-tone="amber">${icon('branch')}<span>Lean reported errors in the file; some steps may be missing.</span></div>` : '')
      + nav + goalInferenceHTML(nodes, index, position?.split) + tactic + result + before
      + messagesHTML;
  }

  function updateInspector(html) {
    const root = $('insp');
    // Keep the native step picker open during passive polls.
    if (inspectorHTML !== html) {
      root.innerHTML = html;
      inspectorHTML = html;
    }
  }

  function renderInspector() {
    const c = claim(UI.selected);
    const scope = proofScope(UI.selected);
    if (!c && scope && projectMode()) {
      $('insp-title').textContent = UI.selected;
      $('insp-sub').textContent = 'No saved check result';
      updateInspector(proofGoalsHTML({name: UI.selected}, {start_line: Number(scope.dataset.start), end_line: Number(scope.dataset.end)}));
      return;
    }
    if (!c) {
      const project = projectMode();
      $('insp-title').textContent = project && UI.data.cells.length ? 'No saved results' : 'No claims';
      $('insp-sub').textContent = '';
      updateInspector(project
        ? `<p class="small muted">No claim of this file has a saved result.${leanOff() ? '' : ' Check the saved file to see each claim\'s status here.'}</p>`
        : '<p class="small muted">This notebook has no theorems yet.</p>');
      return;
    }
    const st = statusOf(c);
    const unverified = inputsUnverified(c.project);
    const currency = c.project && (currencyNoted(c.project) || c.project.not_rechecked) ? currencyText(c.project) : '';
    const tone = currency && !unverified ? (c.project.current === false ? 'amber' : 'muted') : st.tone;
    const label = unverified ? (c.project.not_rechecked ? `Saved result · ${st.label}` : st.label)
      : currency ? `${st.label.toLowerCase()} · ${currency}` : st.label.toLowerCase();
    const warning = unverified ? ` <span class="input-warning"><span class="pill" data-tone="amber">Inputs unverified</span>${helpHTML(
      'inspector-inputs', 'About unverified inputs',
      'The result is from the saved check. Glitnir couldn’t confirm that the source and dependencies still match it.', 'i'
    )}</span>${c.project.not_rechecked ? ' · not rechecked by the last check' : ''}` : '';
    $('insp-title').textContent = c.project ? c.label : c.name;
    $('insp-sub').innerHTML = `${esc(c.keyword || 'claim')} · <span class="pill" data-tone="${esc(tone)}">${esc(label)}</span>${warning}`;
    if (c.project) {
      updateInspector(projectInspectorHTML(c));
      return;
    }
    const r = c.record;
    updateInspector(`
      <div class="focus">${c.doc ? `<div class="eq">${inlineHTML(c.doc)}</div>` : ''}
        <dl><dt>context</dt><dd>${c.context.slice(0, 12)}</dd><dt>last check</dt><dd>${r ? `${esc(r.verdict)}${r.context === c.context ? '' : ' · old context'}` : 'none'}</dd><dt>uses</dt><dd>${esc(c.uses.join(', ') || '—')}</dd></dl></div>
      ${c.reason ? `<div class="insp-section"><h5>Why</h5><p class="small">${esc(c.reason)}</p></div>` : ''}
      ${refutationHTML(c)}
      ${HOST && scope ? proofGoalsHTML(c, {start_line: Number(scope.dataset.start), end_line: Number(scope.dataset.end)}) : ''}
      ${r && r.axioms.length ? `<div class="insp-section"><h5>Axioms from the last check</h5><div class="axioms">${r.axioms.map(a => `<code>${esc(a)}</code>`).join('')}</div></div>` : ''}
`);
  }

  function currentGoalTrace() {
    const trace = UI.goals?.trace;
    if (traceRunning(trace)) return null;
    if (UI.goals?.environment === environmentEpoch() && reusable(trace, UI.data?.sha256)) return trace;
    return previousGoalTrace();
  }
  function previousGoalTrace() {
    const trace = UI.goals?.previous;
    return UI.goals?.environment === environmentEpoch() && reusable(trace, UI.data?.sha256) ? trace : null;
  }
  function emptyAfterGoalsHTML(traceStatus) {
    return traceStatus === 'partial' ? '<p class="small muted">Lean recorded no remaining goals for this step.</p>'
      : '<p class="goal-complete" data-tone="green">No goals remain in this step’s scope.</p>';
  }

  Object.assign(workbench, {proofInProgress: () => traceRunning(UI.goals?.trace) || traceChecking(UI.goals?.trace), proofProgressHTML, cancelGoals, inspectGoals, selectGoalStep, editGoalSource, proofScope, refutationHTML, renderInspector, proofGoalsHTML, goalBlocksHTML, emptyAfterGoalsHTML, goalSourceHTML, currentGoalTrace});
})();
