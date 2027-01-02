// Recorded proof dependencies as a local, presentation-only graph.
// VS Code owns the recheck plan and confirms multi-notebook runs.
(() => {
  'use strict';
  const workbench = window.glitnirWorkbench;
  const {$, API, HOST, UI, claimLabel, esc, fetch, icon, inlineHTML, linkedPath, projectClaims, recorded, sourceClaimRanges, statusOf, title, walkthroughCompatibility} = workbench;

  const render = (...a) => workbench.render(...a);
  const shortName = name => String(name).split('.').pop();
  const importedTone = status => ({checked: 'green', refuted: 'red', conditional: 'amber', stale: 'amber', failed: 'red', open: 'blue'})[status] || 'muted';
  const importedLabel = status => ({checked: 'Checked', refuted: 'Refuted', conditional: 'Conditional', stale: 'Out of date', failed: 'Failed', open: 'Open goal'})[status] || 'Unknown';
  const localId = name => `local:${name}`;
  const importId = (module, name) => `import:${module}:${name}`;
  const STATEMENT_KINDS = new Set(['definition', 'lemma', 'proposition', 'theorem', 'corollary', 'algorithm', 'appendix']);
  const MAX_GRAPH_NODES = 240;
  const MAX_GRAPH_EDGES = 2400;

  // Keep private goal evidence bound to this exact desktop response. Neither
  // linked files nor exports inherit a selection by filename or source hash.
  const research = new WeakMap();
  const revealed = new Set();
  workbench.revealGoalStep = id => revealed.add(id);
  workbench.resetGoalSteps = () => revealed.clear();
  workbench.setGraphGoals = (data, report) => research.set(data, report);
  workbench.showGoalGraph = name => {
    leaveImpact();
    revealed.clear();
    Object.assign(UI, {mode:'graph', exploreDerivation:false, exploreContract:false,
      overview:null, graphGoals:true, graphBranches:false, graphFocused:false, graphFit:'auto',
      goalFilter:name, graphSelected:name ? localId(name) : null, mapHighlight:null});
    render();
    const picker = $('graph-view').querySelector('[data-act="graph-goal-picker"]');
    picker?.focus({preventScroll:true});
    picker?.scrollIntoView?.({block:'nearest'});
  };
  function goalScope(data, selected, rows) {
    const report = research.get(data);
    if (!report?.goals.length || recorded() || linkedPath()) return null;
    const tracked = new Map(report.goals.map(goal => [goal.name, goal]));
    const evidence = new Map(report.claims.map(item => [item.name, item]));
    const active = Boolean(UI.graphGoals && !UI.graphFocused);
    const compact = active && !UI.graphBranches;
    const scope = {report, tracked, evidence, compact, active};
    if (!active) return scope;

    // Include all reachable notebook claims in search, even if they are folded
    // or beyond the drawing limit. Module expansion is still explicit.
    const filter = tracked.has(UI.goalFilter) && rows.has(UI.goalFilter) ? UI.goalFilter : null;
    scope.filter = filter;
    const reachable = new Set(filter ? [filter] : [...tracked.keys()].filter(name => rows.has(name)));
    const visible = new Set(reachable);
    const routes = new Map(), parents = new Set(), checkedUsers = new Map();
    const linkedRoots = new Set([...expanded.values()].map(item => item.id));
    if (expansion) linkedRoots.add(expansion.id);
    for (const name of reachable) {
      const item = evidence.get(name);
      if (tracked.has(name) || item?.kind === 'gap' || item?.kind === 'unknown' ||
          localId(name) === selected || revealed.has(localId(name))) visible.add(name);
      const uses = rows.get(name)?.uses;
      if (!Array.isArray(uses)) continue;
      const blocking = new Set();
      for (const use of uses) {
        if (use?.in_notebook === false) {
          const id = importId(use.module, use.name);
          if (id === selected || linkedRoots.has(id)) visible.add(name);
        }
        if (use?.in_notebook !== true || !rows.has(use.name)) continue;
        reachable.add(use.name);
        if (name === filter && item?.kind === 'checked') visible.add(use.name);
        const kind = evidence.get(use.name)?.kind;
        if (item?.kind === 'blocked' && (kind === 'blocked' || kind === 'gap')) blocking.add(use.name);
        if (compact && item?.kind === 'checked' && kind === 'checked') {
          if (!checkedUsers.has(use.name)) checkedUsers.set(use.name, []);
          checkedUsers.get(use.name).push(name);
        }
      }
      if (blocking.size) {
        routes.set(name, blocking);
        // Keep forks and joins visible. Every hidden segment is now linear.
        if (blocking.size > 1) visible.add(name);
        for (const dependency of blocking) {
          if (parents.has(dependency)) visible.add(dependency);
          parents.add(dependency);
        }
      }
    }
    // Keep a shortest recorded route between nested, already checked goals.
    // Do not turn a repaired chain into a row of apparently independent claims.
    const queue = new Set([...tracked.keys()].filter(name => reachable.has(name)));
    for (const name of queue) {
      for (const user of checkedUsers.get(name) || []) {
        if (routes.has(user)) continue;
        routes.set(user, new Set([name]));
        queue.add(user);
      }
    }
    const checkedPaths = new Set(visible);
    for (const name of checkedPaths) {
      if (evidence.get(name)?.kind !== 'checked') continue;
      for (const dependency of routes.get(name) || []) {
        if (checkedPaths.has(dependency)) visible.add(dependency);
        checkedPaths.add(dependency);
      }
    }
    scope.routes = routes;
    scope.linkedRoots = linkedRoots;
    scope.reachable = reachable;
    scope.visible = visible;
    return scope;
  }

  // Follow each recorded segment once even if many goals share a tail.
  // Synthetic links affect the drawing, never the inspector's direct uses.
  function foldGoalPaths(model) {
    const {routes, visible} = model.goals;
    for (const node of model.nodes) {
      if (node.kind !== 'local') continue;
      for (let next of routes.get(node.name) || []) {
        const chain = [];
        while (next && !visible.has(next) && chain.length < routes.size) {
          chain.push(next);
          next = routes.get(next)?.values().next().value;
        }
        if (!chain.length || !next || !model.byId.has(localId(next))) continue;
        const from = localId(next);
        const to = node.id;
        if (model.dependencies.get(to).includes(from)) continue;
        if (model.edges.length >= MAX_GRAPH_EDGES) { model.omittedEdges++; continue; }
        model.dependencies.get(to).push(from);
        model.edges.push({from, to, count:chain.length, middle:chain[Math.floor(chain.length / 2)]});
      }
    }
  }

  function goalSummary(scope) {
    if (!scope?.active) return '';
    const {report, compact, reachable} = scope;
    const gap = report.gaps.find(item => reachable.has(item.name));
    const missing = report.goals.filter(item => item.state === 'missing').length;
    const options = report.goals.map(({name,state}) =>
      `<option value="${esc(name)}"${name === scope.filter ? ' selected' : ''}${state === 'missing' ? ' disabled' : ''}>${esc(name)}</option>`).join('');
    const all = `<option value="">All ${report.goals.length} tracked ${report.goals.length === 1 ? 'goal' : 'goals'}</option>`;
    const reportGap = gap ? `<button type="button" class="graph-gap-link" data-act="graph-select" data-graph-detail="priority" data-graph-id="${esc(localId(gap.name))}">${esc(gap.name)} · blocks ${gap.count} ${gap.count === 1 ? 'goal' : 'goals'}</button>` : '';
    return `<div class="graph-goal-summary">${graphPicker('aria-label="Filter by tracked goal" data-act="graph-goal-picker"', all + options)}
      ${missing ? `<span class="warn-text">${missing} missing from this check</span>` : ''}
      ${report.incomplete ? '<span class="warn-text">Incomplete check</span>' :
        report.limited ? '<span class="warn-text">Too many paths to rank</span>' : reportGap}
      <span class="muted">${reachable.size} of ${report.claims.length} ${report.claims.length === 1 ? 'claim' : 'claims'} in scope</span>
      <button type="button" class="secondary" data-act="graph-branches" aria-expanded="${!compact}">${compact ? 'Show prerequisites' : 'Collapse prerequisites'}</button></div>`;
  }

  function goalTrace(scope, node) {
    if (!scope?.active || node.kind !== 'local') return '';
    let item = scope.evidence.get(node.name), steps = 0;
    while (item?.via && steps < scope.evidence.size) {
      item = scope.evidence.get(item.via);
      steps++;
    }
    if (item?.kind !== 'gap' || !steps) return '';
    return `<button type="button" class="graph-goal-trace" data-act="graph-select" data-graph-detail="trace"
      data-graph-id="${esc(localId(item.name))}">Proof gap · ${esc(item.name)} · ${steps} ${steps === 1 ? 'step' : 'steps'}</button>`;
  }

  function trackedGoalLabel(scope, goal) {
    const labels = {changed:goal.reason === 'environment' ? 'Inputs changed' : 'Statement changed',
      reselect:'Review statement', stale:'Recheck needed', incomplete:scope.report.saved ? 'Saved proof' : 'Incomplete',
      checked:'Checked', unverified:'Saved proof', missing:'Missing'};
    return labels[goal.state];
  }
  function goalLabel(scope, node) {
    if (!scope || node.kind !== 'local') return '';
    const goal = scope.tracked.get(node.name);
    const kind = scope.evidence.get(node.name)?.kind;
    const gap = kind === 'gap' ? 'Proof gap' : kind === 'blocked' ? 'Blocked' : '';
    if (!goal) return scope.active ? gap : '';
    return 'Tracked goal · ' + (trackedGoalLabel(scope,goal) || gap || 'Needs review');
  }

  // Only an explicit click reads another file. Keep saved snapshots
  // separate from notebook state, editor history and HTML exports.
  const expanded = new Map();
  let expansion = null;
  function clearExpansion() { leaveImpact(); expanded.clear(); revealed.clear(); expansion = null; }
  function invalidateExpansion() {
    if (!impact && !pendingImpact && !impactError && !expansion && !expanded.size) return;
    clearExpansion();
    if (UI.mode === 'graph') render();
  }
  document.addEventListener('glitnir-source-changed', invalidateExpansion);
  document.addEventListener('glitnir-environment-changed', invalidateExpansion);

  async function expandGraph() {
    const node = graphNode(UI.graphSelected);
    if (expansion?.loading || !node?.path || node.kind !== 'imported' || linkedPath() || recorded()) return;
    const request = {id: node.id, path: node.path, module: node.module, sha: UI.data.sha256, loading: true};
    expansion = request;
    render();
    try {
      const response = await fetch('/api/linked?path=' + encodeURIComponent(node.path),
        {cache: 'no-store', headers: API});
      if (!response.ok) throw new Error();
      const data = await response.json();
      const link = data.preview?.linked;
      if (link?.path === node.path && link.compared === true && !data.error && Array.isArray(data.project_claims)) {
        const linkedClaims = new Map(data.project_claims.map(({name, uses, current, uses_truncated}) => [name, {uses, current, uses_truncated}]));
        if (Array.isArray(linkedClaims.get(node.name)?.uses)) request.claims = linkedClaims;
      }
      if (!request.claims) request.error = 'No matching dependency record in this project. Check the linked notebook and try again.';
    } catch {
      request.error = 'Could not read the linked notebook. Try again or open it directly.';
    }
    if (expansion !== request) return;
    const restoreFocus = document.activeElement?.dataset.act === 'graph-expand';
    request.loading = false;
    if (request.claims) {
      expanded.set(request.module, request);
      expansion = null;
    }
    render();
    if (restoreFocus && UI.graphSelected === node.id && request.claims && UI.mode === 'graph') {
      $('graph-detail')?.querySelector('h3')?.focus({preventScroll: true});
    }
  }

  function collapseGraph(module) {
    const snapshot = expanded.get(module);
    if (!snapshot) return;
    expanded.delete(module);
    UI.graphSelected = snapshot.id;
    render();
    $('graph-detail')?.querySelector('[data-act="graph-expand"]')?.focus({preventScroll: true});
  }

  // Project results are transient. Static exports always use the notebook.
  let impact = null, pendingImpact = null, impactError = '';
  document.addEventListener('glitnir-recheck-progress', event => {
    UI.impactProgress = event.detail;
    render();
  });
  document.addEventListener('glitnir-records-changed', () => {
    // A lookup started before this change may still return the old records.
    if (pendingImpact?.lookup) {
      pendingImpact = null;
      impactError = 'Saved checks changed. Open Impact again to update the graph.';
    } else if (!impact) return;
    if (!impact) { render(); return; }
    impact.map.historical = true;
    if (impact.downstream) impact.downstream.historical = true;
    render();
  });
  function canSearch(data) {
    return HOST?.projectImpact && data.preview?.project?.kind === 'lake' && !data.walkthrough && !linkedPath() && !recorded();
  }

  function leaveImpact(keepSelection = false) {
    pendingImpact = null;
    impactError = '';
    if (impact && UI.graphSelected?.startsWith('impact:')) {
      const selected = impact.map.nodes[Number(UI.graphSelected.slice(7))];
      Object.assign(UI, impact.previous);
      // A project may contain duplicate declaration names in different files.
      if (keepSelection && selected && selected.file === impact.map.notebookFile) {
        UI.graphSelected = localId(selected.name);
        UI.mapHighlight = UI.graphSelected;
      }
    }
    impact = null;
  }

  function displayImpact(map, action, backToChanges) {
    const {graphSelected,graphFocused,graphFit,graphZoom,mapHighlight} = UI;
    impact = impact ? {...impact, map, downstream:null} : {map, action, backToChanges,
      previous:{graphSelected,graphFocused,graphFit,graphZoom,mapHighlight}};
    Object.assign(UI, {graphSelected:'impact:0', graphFocused:false, graphFit:'auto', mapHighlight:null});
    render();
    if (backToChanges) $('graph-view').querySelector('[data-act="impact-back"]')?.focus();
    else $('graph-detail')?.querySelector('h3')?.focus();
    $('graph-view').querySelector('.impact-summary')?.scrollIntoView?.({block:'nearest'});
  }

  function canReviewImpact() {
    return (UI.mode === 'doc' || UI.mode === 'review') && canSearch(UI.data) && !workbench.heldRendering();
  }

  function showReviewImpact(map, backToChanges) {
    const origin = UI.mode;
    Object.assign(UI, {mode:'graph', exploreDerivation:false, exploreContract:false});
    displayImpact(map, origin, backToChanges);
  }

  async function projectAction(action) {
    if (action === 'impact-direction' && impact && !pendingImpact) {
      const current = impact.map;
      const next = impact.downstream || current.prerequisites;
      if (!next) return;
      impact.downstream = impact.downstream ? null : current;
      if (current.historical) next.historical = true;
      impactError = '';
      impact.map = next;
      Object.assign(UI,{graphSelected:'impact:0',graphFocused:false,graphFit:'auto',mapHighlight:null});
      render();
      $('graph-view').querySelector('.impact-summary [aria-pressed="true"]')?.focus({preventScroll:true});
      return;
    }
    if (action === 'impact-back') {
      const previous = impact;
      leaveImpact();
      if (previous?.backToChanges) {
        UI.mode = previous.action;
        render();
        previous.backToChanges();
        return;
      }
      render();
      return;
    }
    if (pendingImpact || !canSearch(UI.data) || (action === 'project-impact' && impact)) return;
    const node = graphNode(UI.graphSelected);
    const body = action === 'impact-recheck' ? {action:'recheck', token:impact.map.token}
      : action === 'impact-source' ? {action:'source', token:impact.map.token, id:node.index}
      : action === 'project-impact' ? {action:'impact', name:node.name, module:node.module}
      : {action:'search', token:impact?.map.token};
    const request = pendingImpact = {selected:UI.graphSelected, lookup:body.action === 'impact' || body.action === 'search'};
    impactError = '';
    try {
      const map = await HOST.projectImpact(body);
      if (request !== pendingImpact || UI.mode !== 'graph' || request.selected !== UI.graphSelected || !map?.nodes?.length) return;
      displayImpact(map, action);
    } catch (error) {
      if (request !== pendingImpact) return;
      impactError = error.message || 'Project search failed.';
      render();
    } finally {
      if (pendingImpact === request) pendingImpact = null;
    }
  }

  function impactGraph(map) {
    const nodes = map.nodes.map((item, index) => {
      const role = index === 0 ? 'Starting point' : item.distance === 1 ? 'Direct' : 'Indirect · ' + item.distance + ' steps';
      return {...item, id:'impact:' + index, index, kind:'impact', label:shortName(item.name),
        fullLabel:item.file + ' · ' + item.name, section:item.file, status:role, tone:'muted',
        relationsKnown:true, stale:item.changed, truncated:false, malformed:false};
    });
    const byId = new Map(nodes.map(node => [node.id,node]));
    const dependencies = new Map(nodes.map(node => [node.id,[]]));
    for (const [from,to] of map.edges) dependencies.get(nodes[to].id).push(nodes[from].id);
    return finalizeGraph(nodes, byId, dependencies, new Map(), {
      impact:map, omittedNodes:map.omittedNodes, omittedEdges:map.omittedEdges,
    });
  }

  function impactProgressHTML(progress) {
    const position = progress.total > 1 ? ` ${progress.current} of ${progress.total}` : '';
    return `<div class="impact-running"><div role="status"><i class="check-progress-indicator" aria-hidden="true"></i>
        <div>${progress.cancelling ? 'Cancelling…' : 'Rechecking' + position}<div class="muted">${esc(progress.file)}</div></div></div>
        <button type="button" class="secondary" data-act="impact-cancel"${progress.cancelling ? ' aria-disabled="true"' : ''}>Cancel</button></div>`;
  }

  function impactCheck(map, target) {
    const progress = UI.impactProgress;
    if (progress && progress.token === map.token) return impactProgressHTML(progress);
    if (map.recheckError) return `<p class="warn-text">${esc(map.recheckError)}</p>`;
    const count = map.recheckCount;
    const label = count === 1 ? 'Recheck notebook' : count ? `Recheck ${count} notebooks` : 'Recheck affected proofs';
    const title = count === 1 ? `Check all of ${map.nodes[0].file} using existing Lake builds. Rebuild changed imports first.` : 'Review the notebook order before starting.';
    return `<button type="button" class="secondary" data-act="impact-recheck" title="${esc(title)}"${progress || workbench.checkBusy() ? ' disabled' : ''}>${icon('replay')}${label}${target ? ` <span>from <strong class="mono">${esc(target)}</strong></span>` : ''}</button>
      ${map.partial ? '<p class="warn-text">Saved dependencies are incomplete. Other notebooks may be affected. Rebuild changed imports first.</p>' : ''}`;
  }

  function impactDetail(node, model) {
    const links = ids => ids.length ? nodeList(ids, model, false, node.file) : 'None shown';
    const root = model.nodes[0];
    const historical = model.impact.historical;
    // The impact index reads saved records. It never establishes input freshness.
    const outcome = node.savedStatus ? statusOf({project:true, status:node.savedStatus}, true) :
      {label:'Result unavailable', tone:'muted'};
    const comparison = node.changed ? {label:'Source changed or not rechecked', tone:'amber'} :
      {label:'Not compared', message:'This graph uses saved checks. Open the notebook to compare its inputs.'};
    const target = node.file === root.file ? root.name : root.fullLabel;
    return `<h3 tabindex="-1">${esc(node.name)}</h3>
      <p class="graph-location">${esc(node.file)} · line ${node.line}</p>
      <span class="graph-role" data-role="${node.index === 0 ? 'root' : node.distance === 1 ? 'direct' : 'indirect'}">${esc(node.status)}</span>
      ${verificationHTML(node.id, historical ? 'Earlier graph' : 'Saved result', outcome.label,
        (historical || node.changed) && outcome.tone === 'green' ? 'muted' : outcome.tone, comparison, 'Project inputs')}
      <div class="graph-detail-actions"><button type="button" class="secondary" data-act="impact-source">${icon('edit')}Open source</button></div>
      <dl><dt>Uses in this graph</dt><dd>${links(node.uses)}</dd>
      <dt>Used by in this graph</dt><dd>${links(node.usedBy)}</dd></dl>
      ${historical || impact?.downstream ? '' : `<div class="impact-check">${impactCheck(model.impact, node.index ? target : '')}</div>`}`;
  }

  function projectControls(model) {
    const map = model.impact;
    const direction = (label, active) => `<button type="button" aria-pressed="${active}" ${active ? 'data-act="impact-current"' : 'data-act="impact-direction"'}>${label}</button>`;
    const upstream = Boolean(impact?.downstream);
    const summary = map ? `<div class="impact-summary">
      <strong class="mono">${esc(map.nodes[0].name)}</strong>
      ${map.prerequisites || upstream ? `<div class="graph-segments" role="group" aria-label="Dependency direction">
        ${direction('Affected proofs', !upstream)}${direction('Prerequisites', upstream)}</div>` : 'Affected proofs'}
      <span role="status">${map.direct} direct · ${map.indirect} indirect</span>
      <span class="muted">${map.partial ? 'Partial · ' : ''}Saved checks only</span>
      ${map.historical ? '<span class="warn-text">Earlier graph · Reopen impact for updated results.</span>' : ''}
      ${impact?.backToChanges ? `<button type="button" data-act="impact-back">${impact.action === 'review' ? 'Back to Review' : 'Back to Changes'}</button>` : ''}</div>` : '';
    return summary + (impactError ? `<p class="warn-text" role="alert">${esc(impactError)}</p>` : '');
  }

  function graphFreshness(saved, data) {
    if (saved?.current !== null) return null;
    const message = saved.input_verification_message;
    if (!message) return {label: 'Not compared', message: 'The saved result hasn’t been compared with this project’s environment.'};
    if (data.preview?.freshness?.status === 'checking') {
      return {label: 'Comparing inputs…', value: 'Comparing…', recordedLabel: 'Not compared', message};
    }
    if (saved.lake_build_unverified === true) {
      return {label: 'Build not verified', scope: 'Lake build', value: 'Not verified', tone: 'amber',
        message: message + ' Check uses existing builds. Rebuild changed imports first.'};
    }
    return {label: 'Inputs not verified', value: 'Not verified', recordedLabel: 'Inputs unverified', tone: 'amber', message};
  }

  function recordedGraphStatus(node) {
    return node.freshness ? node.status + ' · ' + (node.freshness.recordedLabel || node.freshness.label) : node.status;
  }

  function legacyImports(data) {
    const links = new Map();
    for (const link of data.links || []) {
      if (!Array.isArray(link.claims)) continue;
      for (const entry of link.claims) {
        if (typeof entry?.use !== 'string' || links.has(entry.use)) continue;
        links.set(entry.use, {module: link.module, name: entry.name || entry.use.slice(entry.use.indexOf(':') + 1),
          path: link.file, status: entry.status});
      }
    }
    return use => {
      const split = use.indexOf(':');
      return links.get(use) || {module: use.slice(0, split), name: use.slice(split + 1), path: null, status: null};
    };
  }

  function finalizeGraph(nodes, byId, dependencies, unavailable = new Map(), extra = {}) {
    const reachCache = new Map();
    const reachable = start => {
      if (reachCache.has(start)) return reachCache.get(start);
      const seen = new Set(), todo = [...(dependencies.get(start) || [])];
      while (todo.length) {
        const current = todo.pop();
        if (seen.has(current)) continue;
        seen.add(current);
        todo.push(...(dependencies.get(current) || []));
      }
      reachCache.set(start, seen);
      return seen;
    };
    // Transitive reduction is unambiguous for the expected acyclic proof
    // relation. Preserve every edge if hostile input contains a cycle.
    const cyclic = nodes.some(node => reachable(node.id).has(node.id));
    const direct = new Map();
    for (const [user, own] of dependencies) {
      // A recorded cross-file use matters even if another path reaches it.
      direct.set(user, cyclic || extra.impact ? [...own] : own.filter(dependency =>
        (extra.modules?.size && byId.get(user).module !== byId.get(dependency).module) ||
        !own.some(other => other !== dependency && reachable(other).has(dependency))));
    }
    const edges = [];
    for (const [user, own] of direct) for (const dependency of own) {
      edges.push({from: dependency, to: user, appendix: byId.get(user)?.statementKind === 'appendix'});
    }
    const users = new Map(nodes.map(node => [node.id, []]));
    for (const [user, own] of dependencies) for (const dependency of own) users.get(dependency)?.push(user);
    for (const node of nodes) {
      node.uses = dependencies.get(node.id) || [];
      node.usedBy = users.get(node.id) || [];
      node.unavailable = unavailable.get(node.id) || 0;
    }
    return {nodes, byId, edges, dependencies: direct, cyclic, ...extra};
  }

  function claimGraphModel(data, selectedName = null, focusId = null, includeSource = true) {
    const project = data.preview?.mode === 'project';
    const rendered = project ? projectClaims(data) : (Array.isArray(data.claims) ? data.claims : []);
    const claimsByName = new Map(rendered.map(entry => [entry.name, entry]));
    const sourceRanges = project && includeSource ? sourceClaimRanges(data.cells || []) : new Map();
    const sourceNames = project
      ? [...sourceRanges.keys(), ...(data.cells || []).flatMap(cell => cell.claim ? [cell.claim] : [])]
      : rendered.map(entry => entry.name);
    const savedByName = new Map((data.project_claims || []).filter(saved => typeof saved?.name === 'string').map(saved => [saved.name, saved]));
    const sourceTargets = new Set((data.cells || []).flatMap(cell => [cell.id, cell.claim]));
    const goals = project && includeSource && data === UI.data ? goalScope(data, focusId || (selectedName && localId(selectedName)), savedByName) : null;
    const directoryNames = goals?.active ? [...goals.reachable] : [...new Set([...sourceNames, ...rendered.map(entry => entry.name), ...savedByName.keys()])];
    const allNames = goals?.compact ? [...goals.visible] : directoryNames.slice();
    const recordedUses = name => project ? savedByName.get(name)?.uses : claimsByName.get(name)?.uses;
    const legacyImport = project ? null : legacyImports(data);
    const useId = use => {
      if (project) {
        if (!use || typeof use.name !== 'string' || typeof use.module !== 'string') return null;
        if (use.in_notebook === true) return localId(use.name);
        return use.in_notebook === false ? importId(use.module, use.name) : null;
      }
      if (typeof use !== 'string' || !use) return null;
      if (!use.includes(':')) return localId(use);
      const found = legacyImport(use);
      return importId(found.module, found.name);
    };
    // Keep the selected claim's recorded neighbours independent of the SVG budget.
    const selectedId = focusId || (selectedName && localId(selectedName)) || (goals?.active && allNames.length ? localId(allNames[0]) : null);
    const relations = {id: selectedId, uses: new Set(), usedBy: new Set()};
    let localLimit = MAX_GRAPH_NODES;
    if (selectedId) {
      const known = new Set(directoryNames.map(localId));
      const own = recordedUses(selectedName);
      if (Array.isArray(own)) for (const use of own) {
        const id = useId(use);
        if (known.has(id) || id?.startsWith('import:')) relations.uses.add(id);
      }
      for (const name of directoryNames) {
        const uses = recordedUses(name);
        if (Array.isArray(uses) && uses.some(use => useId(use) === selectedId)) relations.usedBy.add(localId(name));
      }
      const imports = goals?.compact ? goals.linkedRoots.size : [...relations.uses].filter(id => id.startsWith('import:')).length;
      localLimit -= Math.min(MAX_GRAPH_NODES - 1, selectedId.startsWith('import:') ? Math.max(imports, 1) : imports);
      if (focusId || allNames.length > localLimit) {
        const rank = id => {
          if (id === selectedId) return 0;
          if (goals?.active) {
            const name = id.slice(6);
            if (goals.report.gaps[0]?.name === name) return 1;
            if (goals.tracked.has(name)) return 2;
            if (goals.visible.has(name)) return 3;
          }
          return relations.uses.has(id) ? 4 : relations.usedBy.has(id) ? 5 : 6;
        };
        allNames.sort((a, b) => rank(localId(a)) - rank(localId(b)));
      }
    }
    const orderedNames = allNames.slice(0, localLimit);
    const omittedNodeIds = new Set(allNames.slice(localLimit).map(localId));
    let omittedEdges = 0, dependencyCount = 0;
    const nodes = [];
    const byId = new Map();
    const add = node => {
      if (byId.has(node.id)) return byId.get(node.id);
      nodes.push(node); byId.set(node.id, node); return node;
    };
    for (const name of orderedNames) {
      const entry = claimsByName.get(name);
      const saved = savedByName.get(name);
      const sourceRange = sourceRanges.get(name);
      // The graph and its export describe the saved snapshot. A live checking
      // badge must never replace the recorded status here.
      const hasLegacyRecord = project || entry?.status === 'stale' || Boolean(entry?.record || entry?.refutation);
      const status = entry && hasLegacyRecord ? statusOf(entry, true) : {key: 'unknown', label: 'Unknown', tone: 'muted'};
      const stale = saved?.current === false || (!project && entry?.status === 'stale');
      const freshness = graphFreshness(saved, data);
      add({id: localId(name), name, label: entry ? claimLabel(entry) : shortName(name), kind: 'local', path: null,
        fullLabel: name, hasSource: sourceTargets.has(name) || Boolean(sourceRange), hasProofSteps: Boolean(sourceRange), sourceLine: sourceRange?.claim ? undefined : sourceRange?.start, hasRecord: Boolean(saved) || !project && hasLegacyRecord,
        keyword: entry?.keyword, current: saved?.current, earlier: saved?.not_rechecked,
        freshness, statusTone: status.tone, tone: freshness ? 'muted' : stale ? 'amber' : status.key === 'unknown' ? 'muted' : status.tone, status: status.label, stale,
        relationsKnown: project ? Array.isArray(saved?.uses) : hasLegacyRecord && Array.isArray(entry?.uses),
        truncated: project ? saved?.uses_truncated === true : entry?.uses_truncated === true, malformed: false});
    }

    const dependencies = new Map(nodes.map(node => [node.id, []]));
    const unavailable = new Map();
    const omitUse = user => {
      omittedEdges += 1;
      user.omittedUses = (user.omittedUses || 0) + 1;
    };
    const addLocalUse = (user, name) => {
      const id = localId(name), target = byId.get(id);
      if (target) addDependency(user, target);
      else if (goals?.compact && goals.reachable.has(name) && !goals.visible.has(name)) return;
      else if (omittedNodeIds.has(id)) omitUse(user);
      else unavailable.set(user.id, (unavailable.get(user.id) || 0) + 1);
    };
    const addDependency = (user, dependency) => {
      const list = dependencies.get(user.id);
      if (!list || list.includes(dependency.id)) return;
      if (dependencyCount >= MAX_GRAPH_EDGES) omitUse(user);
      else { list.push(dependency.id); dependencyCount += 1; }
    };
    function addImported(module, name, path) {
      const id = importId(module, name);
      dependencies.set(id, []);
      return add({id, name, label: `${module}:${shortName(name)}`, fullLabel: `${module}:${name}`, kind: 'imported',
        path: typeof path === 'string' && path ? path : null, module, tone: 'muted', status: 'Unknown',
        stale: false, relationsKnown: false, truncated: false, malformed: false});
    }
    // Spend the import and edge budgets on the selection first, without
    // changing the directory order for graphs that fit.
    const users = nodes.filter(node => node.kind === 'local');
    const first = users.findIndex(node => node.id === selectedId);
    if (first > 0) users.unshift(...users.splice(first, 1));
    for (const user of users) {
      const raw = recordedUses(user.name);
      if (!Array.isArray(raw)) {
        if (raw !== undefined && raw !== null) user.malformed = true;
        continue;
      }
      const selectedImport = focusId?.startsWith('import:') ? raw.findIndex(use => useId(use) === focusId) : -1;
      const uses = selectedImport > 0 ? [raw[selectedImport], ...raw.slice(0, selectedImport), ...raw.slice(selectedImport + 1)] : raw;
      for (const use of uses) {
        if (project) {
          if (!use || typeof use !== 'object' || typeof use.name !== 'string' || typeof use.module !== 'string' || typeof use.in_notebook !== 'boolean') {
            user.malformed = true; continue;
          }
          if (use.in_notebook) {
            addLocalUse(user, use.name);
            continue;
          }
          const id = importId(use.module, use.name);
          if (goals?.compact && id !== selectedId && !goals.linkedRoots.has(id)) continue;
          let target = byId.get(id);
          if (!target && nodes.length < MAX_GRAPH_NODES) target = addImported(use.module, use.name, use.path);
          if (!target) { omittedNodeIds.add(id); omitUse(user); continue; }
          addDependency(user, target);
          continue;
        }
        if (typeof use !== 'string' || !use) { user.malformed = true; continue; }
        if (!use.includes(':')) {
          addLocalUse(user, use);
          continue;
        }
        const found = legacyImport(use);
        const id = importId(found.module, found.name);
        let target = byId.get(id);
        if (!target && nodes.length < MAX_GRAPH_NODES) target = add({id, name: found.name, label: `${found.module}:${shortName(found.name)}`, fullLabel: `${found.module}:${found.name}`, kind: 'imported', path: found.path,
          module: found.module, tone: importedTone(found.status), status: importedLabel(found.status), stale: found.status === 'stale', relationsKnown: false, truncated: false, malformed: false});
        if (!target) { omittedNodeIds.add(id); omitUse(user); continue; }
        if (!dependencies.has(id)) dependencies.set(id, []);
        addDependency(user, target);
      }
    }

    // First collect reachable claims within each explicitly opened module.
    // Then join references across modules, independent of expansion order.
    const linked = project && includeSource && data === UI.data && !linkedPath() && !recorded();
    const matches = item => linked && item && item.sha === data.sha256 && byId.get(item.id)?.path === item.path;
    const active = matches(expansion) ? expansion : null;
    const modules = new Map([...expanded].filter(([, item]) => matches(item)));
    if (modules.size) {
      const pending = nodes.filter(n => n.kind === 'imported' && modules.has(n.module));
      for (const user of pending) {
        const snapshot = modules.get(user.module);
        if (snapshot.path !== user.path) continue;
        const saved = snapshot.claims.get(user.name);
        if (!Array.isArray(saved?.uses)) continue;
        user.relationsKnown = true;
        user.truncated = saved.uses_truncated === true;
        user.stale = saved.current === false;
        user.fromSnapshot = true;
        for (const use of saved.uses) {
          if (!use || typeof use.name !== 'string' || typeof use.module !== 'string' || typeof use.in_notebook !== 'boolean') {
            user.malformed = true; continue;
          }
          if (!use.in_notebook) continue;
          if (dependencyCount >= MAX_GRAPH_EDGES) { omitUse(user); continue; }
          if (use.module !== user.module || !snapshot.claims.has(use.name)) {
            unavailable.set(user.id, (unavailable.get(user.id) || 0) + 1);
            continue;
          }
          const id = importId(user.module, use.name);
          let target = byId.get(id);
          if (!target && nodes.length >= MAX_GRAPH_NODES) { omittedNodeIds.add(id); omitUse(user); continue; }
          if (!target) {
            target = addImported(user.module, use.name, user.path);
            pending.push(target);
          }
          addDependency(user, target);
        }
      }
      for (const user of pending) {
        if (!user.fromSnapshot) continue;
        for (const use of modules.get(user.module).claims.get(user.name).uses) {
          if (use?.in_notebook !== false || typeof use.module !== 'string' || typeof use.name !== 'string') continue;
          // Nested notebooks may not resolve a path relative to their own
          // folder. Only join an existing project import, never load a file.
          const target = byId.get(importId(use.module, use.name));
          if (target?.path && (use.path == null || use.path === target.path)) addDependency(user, target);
          else unavailable.set(user.id, (unavailable.get(user.id) || 0) + 1);
        }
      }
      const palette = [...new Set(nodes.filter(n => n.kind === 'imported').map(n => n.module))].sort();
      const names = palette.map(shortName);
      for (const node of nodes) {
        if (node.kind !== 'imported') continue;
        const index = palette.indexOf(node.module);
        node.group = index % 4;
        const base = names[index];
        const file = names.indexOf(base) === names.lastIndexOf(base) ? base + '.lean' : node.path || node.module;
        node.fileLabel = file.length <= 24 ? file : file.slice(0, 9) + '…' + file.slice(-14);
      }
      // Only shorten labels that stay unambiguous in the expanded graph.
      const counts = new Map();
      for (const node of nodes) {
        const name = shortName(node.name);
        counts.set(name, (counts.get(name) || 0) + 1);
      }
      for (const node of nodes) {
        const name = shortName(node.name);
        node.compactLabel = counts.get(name) === 1 ? name : node.fullLabel;
      }
    }
    const model = finalizeGraph(nodes, byId, dependencies, unavailable, {linked, active, modules, relations, directoryNames, goals, omittedNodes: omittedNodeIds.size, omittedEdges, walkthrough: false});
    if (goals?.compact) foldGoalPaths(model);
    return model;
  }

  const walkthroughId = id => `walkthrough:${id}`;
  function walkthroughGraphModel(data, selected = null, selectedClaim = null, focused = false) {
    const outline = data.walkthrough || {};
    const compatibility = walkthroughCompatibility(data);
    const allNodes = Array.isArray(outline.nodes) ? outline.nodes : [];
    const rendered = data.preview?.mode === 'project' ? projectClaims(data) : (Array.isArray(data.claims) ? data.claims : []);
    const sourceClaims = (data.cells || []).filter(cell => typeof cell?.claim === 'string' && cell.claim)
      .map(cell => ({name: cell.claim, label: shortName(cell.claim), sourceOnly: true, start: cell.start}));
    const walkthroughClaims = [...rendered, ...sourceClaims.filter(source => !rendered.some(entry => entry.name === source.name))]
      .filter(entry => typeof entry?.name === 'string');
    const savedByName = new Map((data.project_claims || []).filter(saved => typeof saved?.name === 'string').map(saved => [saved.name, saved]));
    const matchingClaim = requested => {
      if (!requested) return null;
      const exact = walkthroughClaims.find(entry => entry.name === requested);
      if (exact) return exact;
      const suffix = walkthroughClaims.filter(entry => entry.name.endsWith(`.${requested}`));
      return suffix.length === 1 ? suffix[0] : null;
    };
    const selectedIndex = selectedClaim
      ? allNodes.findIndex(node => node?.claim && matchingClaim(node.claim)?.name === selectedClaim)
      : allNodes.findIndex(node => node && walkthroughId(node.id) === selected);
    let rawNodes = allNodes.slice(0, MAX_GRAPH_NODES);
    if (focused && selectedIndex >= 0 && allNodes.length > MAX_GRAPH_NODES) {
      const centre = allNodes[selectedIndex];
      const uses = new Set(Array.isArray(centre.uses) ? centre.uses : []);
      const related = node => node !== centre && node && (uses.has(node.id) || Array.isArray(node.uses) && node.uses.includes(centre.id));
      rawNodes = [centre, ...allNodes.filter(related), ...allNodes.filter(node => node !== centre && !related(node))].slice(0, MAX_GRAPH_NODES);
    } else if (selectedIndex >= MAX_GRAPH_NODES) {
      rawNodes = [allNodes[selectedIndex], ...allNodes.slice(0, MAX_GRAPH_NODES - 1)];
    }
    const nodes = [], byId = new Map(), claimProblems = [];
    for (const raw of rawNodes) {
      if (!raw || typeof raw.id !== 'string' || !raw.id || byId.has(walkthroughId(raw.id))) continue;
      const matchedClaim = matchingClaim(typeof raw.claim === 'string' ? raw.claim : '');
      const saved = matchedClaim ? savedByName.get(matchedClaim.name) : null;
      const hasRecord = data.preview?.mode === 'project' ? Boolean(saved) : Boolean(matchedClaim?.record || matchedClaim?.refutation || matchedClaim?.status === 'stale');
      const status = matchedClaim && hasRecord ? statusOf(matchedClaim, true, data) : {key: 'unknown', label: 'Unknown', tone: 'muted'};
      const freshness = graphFreshness(saved, data);
      const stale = compatibility.supported && (saved?.current === false || matchedClaim?.status === 'stale');
      if (raw.claim && !matchedClaim) claimProblems.push(`No saved walkthrough result matches ${raw.claim}.`);
      const statementKind = STATEMENT_KINDS.has(raw.kind) ? raw.kind : 'unknown';
      const node = {id: walkthroughId(raw.id), outlineId: raw.id, name: matchedClaim?.name || null,
        label: typeof raw.label === 'string' && raw.label ? raw.label : raw.id, fullLabel: typeof raw.label === 'string' && raw.label ? raw.label : raw.id,
        kind: 'walkthrough', statementKind, section: typeof raw.section === 'string' ? raw.section : '',
        pages: typeof raw.pages === 'string' ? raw.pages : '', statement: typeof raw.statement === 'string' ? raw.statement : '', idea: typeof raw.idea === 'string' ? raw.idea : '',
        paper: typeof outline.paper === 'string' ? outline.paper : '', paperLocal: outline.paper_local === true, lean: Array.isArray(raw.lean) ? raw.lean.slice(0, 32) : [], rawUses: Array.isArray(raw.uses) ? raw.uses.slice(0, MAX_GRAPH_NODES) : [],
        claimRequested: typeof raw.claim === 'string' ? raw.claim : '', tone: freshness ? 'muted' : stale ? 'amber' : status.key === 'unknown' ? 'muted' : status.tone,
        status: status.label, freshness, statusTone: status.tone, stale, hasRecord, sourceLine: Number.isSafeInteger(matchedClaim?.start) ? matchedClaim.start : null,
        relationsKnown: true, truncated: false, malformed: !Array.isArray(raw.uses), path: null};
      nodes.push(node); byId.set(node.id, node);
    }
    const knownIds = new Set(allNodes.filter(node => typeof node?.id === 'string' && node.id).map(node => node.id));
    const dependencies = new Map(nodes.map(node => [node.id, []])), missingReferences = [];
    let dependencyCount = 0, omittedEdges = 0;
    for (const node of nodes) for (const reference of node.rawUses) {
      if (typeof reference !== 'string') { node.malformed = true; continue; }
      const target = byId.get(walkthroughId(reference));
      if (target) {
        const own = dependencies.get(node.id);
        if (!own.includes(target.id)) {
          if (dependencyCount < MAX_GRAPH_EDGES) { own.push(target.id); dependencyCount += 1; }
          else omittedEdges += 1;
        }
      } else if (knownIds.has(reference)) omittedEdges += 1;
      else if (missingReferences.length < MAX_GRAPH_EDGES) missingReferences.push({node: node.outlineId, reference});
      else omittedEdges += 1;
    }
    const backendProblems = Array.isArray(outline.problems) ? outline.problems.filter(item => typeof item === 'string').slice(0, 80) : [];
    const describedReferences = new Set();
    for (const problem of backendProblems) {
      const found = /^(.+): unknown statement (.+) in uses$/.exec(problem);
      if (found) describedReferences.add(`${found[1]}\0${found[2]}`);
    }
    const problems = [...backendProblems,
      ...missingReferences.filter(item => !describedReferences.has(`${item.node}\0${item.reference}`)).map(item => `${item.node}: missing statement reference ${item.reference}.`), ...claimProblems];
    return finalizeGraph(nodes, byId, dependencies, new Map(), {omittedNodes: Math.max(0, allNodes.length - MAX_GRAPH_NODES), omittedEdges,
      walkthrough: true, compatibility, title: typeof outline.title === 'string' ? outline.title : 'Walkthrough statement map', overview: typeof outline.overview === 'string' ? outline.overview : '',
      problems, missingReferences});
  }

  const graphModel = (data, selected = null, selectedClaim = null, focused = false, includeSource = true) => includeSource && impact && data === UI.data ? impactGraph(impact.map) : data.walkthrough
    ? walkthroughGraphModel(data, selected, selectedClaim, focused)
    : claimGraphModel(data, selectedClaim || (selected?.startsWith('local:') ? selected.slice(6) : null),
      focused || selected?.startsWith('import:') ? selected : null, includeSource);

  function focusedGraph(model, selected) {
    const centre = model.byId.get(selected);
    const visible = new Set([selected, ...centre.uses, ...centre.usedBy]);
    const nodes = model.nodes.filter(node => visible.has(node.id));
    const dependencies = new Map(nodes.map(node => [
      node.id, node.id === selected ? centre.uses : node.uses.filter(id => id === selected),
    ]));
    const edges = nodes.flatMap(node => dependencies.get(node.id).map(from => ({
      from, to: node.id, appendix: node.statementKind === 'appendix',
    })));
    return {...model, nodes, dependencies, edges};
  }

  function graphLayout(model, focused = false) {
    const depth = new Map(model.nodes.map(node => [node.id, 0]));
    const indegree = new Map(model.nodes.map(node => [node.id, (model.dependencies.get(node.id) || []).length]));
    const users = new Map(model.nodes.map(node => [node.id, []]));
    for (const [user, own] of model.dependencies) for (const dependency of own) users.get(dependency)?.push(user);
    const ready = model.nodes.filter(node => indegree.get(node.id) === 0).map(node => node.id);
    while (ready.length) {
      const current = ready.shift();
      for (const user of users.get(current) || []) {
        depth.set(user, Math.max(depth.get(user), depth.get(current) + 1));
        indegree.set(user, indegree.get(user) - 1);
        if (indegree.get(user) === 0) ready.push(user);
      }
    }
    const rows = new Map();
    for (const node of model.nodes) {
      const level = depth.get(node.id) || 0;
      if (!rows.has(level)) rows.set(level, []);
      rows.get(level).push(node.id);
    }
    for (let pass = 0; pass < 6; pass++) {
      for (const level of [...rows.keys()].sort((a, b) => a - b)) {
        const below = new Map((rows.get(level - 1) || []).map((id, index) => [id, index]));
        const above = new Map((rows.get(level + 1) || []).map((id, index) => [id, index]));
        const score = id => {
          const refs = (model.dependencies.get(id) || []).filter(other => below.has(other)).map(other => below.get(other));
          refs.push(...(model.byId.get(id).usedBy || []).filter(other => above.has(other)).map(other => above.get(other)));
          return refs.length ? refs.reduce((sum, value) => sum + value, 0) / refs.length : 0;
        };
        rows.get(level).sort((a, b) => score(a) - score(b));
      }
    }
    const widest = Math.max(1, ...[...rows.values()].map(row => row.length));
    const width = Math.max(focused ? 220 : 760, widest * 220), rowHeight = 112, top = 54;
    const topLevel = Math.max(0, ...rows.keys()), positions = new Map();
    for (const [level, row] of rows) {
      const gap = Math.max(220, width / (focused ? row.length : row.length + 1));
      row.forEach((id, index) => positions.set(id, {x: width / 2 + gap * (index - (row.length - 1) / 2), y: top + (topLevel - level) * rowHeight}));
    }
    return {positions, rows, depth, width, height: top + (topLevel + 1) * rowHeight};
  }

  // Cross-file edges can skip several rows. Pass through the gap nearest
  // the straight line on each skipped row, curving only between cards.
  function linkedEdgePath(layout, edge, start, end, boxWidth, boxHeight) {
    const {positions, rows, depth} = layout;
    const from = positions.get(edge.from), to = positions.get(edge.to);
    let path = `M${from.x},${start}`, x = from.x, y = start;
    for (let level = depth.get(edge.from) + 1; level < depth.get(edge.to); level++) {
      const row = rows.get(level);
      const centre = positions.get(row[0]).y;
      const ideal = from.x + (to.x - from.x) * (centre - from.y) / (to.y - from.y);
      let gap = ideal;
      for (const id of row) {
        const card = positions.get(id).x;
        const clearance = boxWidth / 2 + 10;
        if (Math.abs(card - ideal) < clearance) gap = card + (ideal < card ? -clearance : clearance);
      }
      const mid = (y + centre + boxHeight / 2) / 2;
      path += ` C${x},${mid} ${gap},${mid} ${gap},${centre + boxHeight / 2} V${centre - boxHeight / 2}`;
      x = gap;
      y = centre - boxHeight / 2;
    }
    const mid = (y + end) / 2;
    return path + ` C${x},${mid} ${to.x},${mid} ${to.x},${end + 6}`;
  }

  const nodeList = (ids, model, staticPage, localFile = null) => ids.length ? ids.map(id => {
    const node = model.byId.get(id);
    const full = node?.fullLabel || node?.name || id.slice(id.indexOf(':') + 1);
    const label = esc(localFile && node?.file === localFile ? node.name : node?.compactLabel || full);
    return staticPage ? label : `<button type="button" class="graph-relation" title="${esc(full)}" data-act="graph-select" data-graph-id="${esc(id)}">${label}</button>`;
  }).join(staticPage ? ', ' : ' ') : 'None';
  function safeHTTPS(value) {
    if (typeof value !== 'string' || /\s/.test(value)) return '';
    try { const url = new URL(value); return url.protocol === 'https:' && url.hostname ? value : ''; } catch { return ''; }
  }
  function paperHref(node) {
    const target = safeHTTPS(node.paper);
    if (!target) return '';
    const page = /\d+/.exec(node.pages || '')?.[0];
    if (!page) return target;
    const url = new URL(target);
    if (url.pathname.toLowerCase().endsWith('.pdf')) url.hash = `page=${page}`;
    return url.href;
  }
  function walkthroughLinks(node) {
    const paper = paperHref(node);
    const paperLink = paper ? `<a class="external-link" href="${esc(paper)}" target="_blank" rel="noopener noreferrer">Paper page ${esc(/\d+/.exec(node.pages || '')?.[0] || node.pages || '')}</a>` : '';
    const localPaper = !paper && node.paperLocal ? `<p class="small muted">Paper page ${esc(/\d+/.exec(node.pages || '')?.[0] || node.pages || '')} is available only in the local walkthrough folder; this preview links only to public HTTPS sources.</p>` : '';
    const lean = node.lean.map(entry => {
      if (!entry || typeof entry.name !== 'string') return '';
      const href = safeHTTPS(entry.href);
      const label = `<code>${esc(entry.name)}</code>${entry.note ? ` — ${inlineHTML(entry.note)}` : ''}`;
      return `<li>${href ? `<a class="external-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : label}</li>`;
    }).filter(Boolean).join('');
    return `${paperLink ? `<p>${paperLink}</p>` : localPaper}${lean ? `<h4>Lean declarations</h4><ul class="walkthrough-lean">${lean}</ul>` : '<p class="small muted">No Lean declaration is recorded for this statement.</p>'}`;
  }
  function graphResultLabel(node) {
    if (node.fromSnapshot) return 'Saved dependencies';
    if (node.status === 'Unknown') {
      return node.kind === 'imported' ? 'Result unavailable' : node.hasRecord ? 'Result status unavailable' : 'No saved result';
    }
    return node.status;
  }

  function verificationHTML(id, caption, status, tone, comparison, scope = 'Inputs') {
    const result = `<div class="graph-result"><span>${caption}</span>
      <strong data-tone="${esc(tone)}">${tone === 'green' ? icon('check') : ''}${esc(status)}</strong></div>`;
    let inputs = '';
    if (comparison) {
      const row = `<span>${scope}</span><strong data-tone="${comparison.tone || 'muted'}">${esc(comparison.label)}</strong>`;
      inputs = comparison.message
        ? `<details class="graph-freshness" data-fold-key="graph-freshness-${esc(id)}"><summary>${row}</summary>
          <p>${esc(comparison.message)}</p></details>`
        : `<div class="graph-freshness">${row}</div>`;
    }
    return `<div class="graph-verification">${result}${inputs}</div>`;
  }

  function localVerification(node) {
    const status = graphResultLabel(node);
    const stale = node.stale || status === 'Out of date';
    let comparison;
    if (stale) comparison = {label:'Out of date', tone:'amber'};
    else if (node.freshness) {
      comparison = {...node.freshness, label: node.freshness.value || node.freshness.label};
    } else if (node.current === true) {
      comparison = recorded() ? {label:'As recorded'} : {label:'Matched', tone:'green'};
    }
    const tone = node.statusTone || node.tone;
    const caption = node.earlier ? 'Earlier check' : node.hasRecord ? 'Last check' : 'Proof';
    return verificationHTML(node.id, caption, status,
      (stale || node.earlier) && tone === 'green' ? 'muted' : tone, comparison, comparison?.scope);
  }

  function graphStatusHTML(node, staticPage) {
    if (staticPage) {
      return `<p><span class="pill" data-tone="${esc(node.tone)}">${esc(recordedGraphStatus(node))}</span>${node.stale && node.status !== 'Out of date' ? ' <span class="pill" data-tone="amber">Out of date</span>' : ''}</p>`;
    }
    const status = graphResultLabel(node);
    const label = status === 'Kernel checked' ? 'Previously kernel checked' : status;
    const badge = status === 'Out of date' ? '' : `<p><span class="pill" data-tone="${esc(node.statusTone || node.tone)}">${esc(label)}</span></p>`;
    if (node.stale || status === 'Out of date') return badge + '<p class="graph-freshness"><span class="pill" data-tone="amber">Saved result is out of date</span></p>';
    if (node.freshness) return badge + `<p class="graph-freshness"><span class="pill" data-tone="muted">${esc(node.freshness.label)}</span></p><p class="small muted">${esc(node.freshness.message)}</p>`;
    return badge;
  }

  // Offer only unambiguous heading matches. A heading is a reading aid,
  // never evidence of a dependency or a checked claim.
  function explanationLink(node) {
    if (!$('doc')?.dataset.sourceHash || $('doc').dataset.sourceHash !== UI.data?.sha256) return '';
    const key = shortName(node.name || node.fullLabel || '').replace(/[ _]/g, '').toLowerCase();
    if (!/^(theorem|lemma|corollary|proposition)\d+$/.test(key)) return '';
    const candidates = [...$('doc').querySelectorAll('[id^="notebook-heading-"]')].filter(el =>
      [...el.textContent.matchAll(/\b(?:theorem|lemma|corollary|proposition)\s+\d+\b/gi)]
        .some(match => match[0].replace(/\s/g, '').toLowerCase() === key));
    return candidates.length === 1 ? `<button type="button" class="secondary" data-act="scroll" data-id="${esc(candidates[0].id)}" title="${esc(candidates[0].textContent)}">Read explanation</button>` : '';
  }

  function directoryHTML(data, model, selected, projectSearch = '') {
    const sections = new Map(), groups = new Map();
    let heading = 'Claims';
    for (const cell of data.cells || []) {
      for (const match of (cell.markdown || '').matchAll(/^##\s+(.+)$/gm)) heading = match[1].replace(/\s*\{fold\}\s*$/, '');
      for (let line = cell.start; line <= cell.end; line++) sections.set(line, heading);
    }
    const ranges = sourceClaimRanges(data.cells || []);
    // The notebook index includes local claims beyond the SVG drawing budget.
    const entries = model.directoryNames ? [
      ...model.directoryNames.map(name => model.byId.get(localId(name)) || {id: localId(name), kind: 'local', name, label: name}),
      ...model.nodes.filter(node => node.kind !== 'local'),
    ] : model.nodes;
    for (const node of entries) {
      const group = node.section || sections.get(ranges.get(node.name)?.start) || (node.kind === 'imported' ? 'Imports' : 'Claims');
      if (!groups.has(group)) groups.set(group, []);
      const label = model.impact ? node.name : node.kind === 'local' ? node.label : node.fullLabel || node.name;
      const range = UI.overview && node.kind === 'local' && ranges.get(node.name);
      const lines = range ? `data-first="${Number(range.start)}" data-last="${Number(range.end)}"` : '';
      groups.get(group).push(`<button ${lines} ${model.walkthrough ? '' : 'tabindex="-1"'} title="${esc(node.fullLabel || node.name)}" type="button" data-act="graph-select" data-graph-id="${esc(node.id)}" aria-pressed="${selected === node.id}">${esc(label)}</button>`);
    }
    const sectionsHTML = [...groups].map(([group, buttons]) =>
      `<details open><summary>${esc(group)} · <span>${buttons.length}</span></summary>${buttons.join('')}</details>`).join('');
    if (model.walkthrough) return `<div class="claim-directory"><input type="search" placeholder="Find a statement" aria-label="Search graph statements">${sectionsHTML}</div>`;
    const label = model.impact ? 'Find in impact graph' : 'Find a claim' + (UI.overview ? ' or line' : '');
    return `<div class="claim-directory graph-search">
      <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
      <input type="search" placeholder="${label}…" aria-label="${label}" role="combobox" aria-haspopup="dialog" autocomplete="off" aria-controls="graph-results" aria-describedby="graph-search-keys" aria-expanded="false">
      <span id="graph-search-keys" hidden>Use the arrow keys to browse, Enter to choose and Escape to close.</span>
      <div id="graph-results" role="dialog" aria-label="Search results" hidden>${projectSearch}<div class="graph-matches">${sectionsHTML}</div>
        <p role="status" hidden>No matches</p></div></div>`;
  }

  function filterDirectory(input) {
    const query = input.value.toLowerCase().trim();
    const directory = input.parentElement;
    const atLine = button => +query >= +button.dataset.first && +query <= +button.dataset.last;
    const line = /^\d+$/.test(query) && [...directory.querySelectorAll('[data-first]')].some(atLine);
    for (const section of directory.querySelectorAll('details')) {
      const buttons = section.querySelectorAll('button');
      let matches = 0;
      for (const button of buttons) {
        button.hidden = line ? !atLine(button) : !(button.title + ' ' + button.textContent).toLowerCase().includes(query);
        if (!button.hidden) matches++;
      }
      section.querySelector('summary span').textContent = matches === buttons.length ? matches : matches + ' of ' + buttons.length;
      section.hidden = !matches;
      if (query) section.open = true;
    }
    const empty = directory.querySelector('[role=status]');
    if (empty) empty.hidden = !!directory.querySelector('details:not([hidden])');
  }

  function setupSearch(directory, input) {
    const results = directory.querySelector('#graph-results');
    if (!results) return;
    const inline = directory.closest('.proof-graph-stage');
    function open(show) {
      if (inline) show = true;
      input.setAttribute('aria-expanded', String(show));
      results.hidden = !show;
    }
    open(false);
    input.onclick = () => open(true);
    input.oninput = () => {
      filterDirectory(input);
      results.querySelector('.graph-matches').scrollTop = 0;
      open(true);
    };
    directory.onfocusout = event => {
      if (!directory.contains(event.relatedTarget)) open(false);
    };
    directory.onkeydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        input.focus();
        open(false);
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) || event.isComposing) return;
      const choices = [...results.querySelectorAll('details[open] button:not([hidden])')];
      if (event.key === 'Enter' && event.target !== input) return;
      if (event.key === 'Enter' && results.hidden) {
        event.preventDefault();
        open(true);
        return;
      }
      event.preventDefault();
      open(true);
      if (event.key === 'Enter') {
        choices[0]?.click();
        return;
      }
      const index = choices.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1);
      (index < 0 ? input : choices[index])?.focus();
    };
  }

  const graphPicker = (attrs, options) => '<se' + `lect ${attrs}>${options}</se` + 'lect>';
  const relationPageSize = 20;
  const relationIds = (node, model, key) => [...new Set([...model.relations[key], ...node[key]])];

  function relationList(node, model, key, staticPage) {
    const drawn = node[key];
    if (staticPage || model.relations?.id !== node.id) return nodeList(drawn, model, staticPage);
    const ids = relationIds(node, model, key);
    const count = ids.length !== drawn.length
      ? `<div class="small">${ids.length} recorded · ${drawn.length} on graph</div>` : '';
    if (ids.length <= relationPageSize) return count + nodeList(ids, model, false);
    const pages = [];
    for (let i = 0; i < ids.length; i += relationPageSize) {
      pages.push(`<option value="${i}">${i + 1}–${Math.min(i + relationPageSize, ids.length)}</option>`);
    }
    const label = key === 'uses' ? 'Dependencies' : 'Dependent claims';
    const picker = graphPicker(`aria-label="${label} range" data-act="graph-range" data-key="${key}"`, pages.join(''));
    return count + `<label class="graph-range small">${picker} of ${ids.length}</label>
      <div class="graph-relations">${nodeList(ids.slice(0, relationPageSize), model, false)}</div>`;
  }

  function setupRelationPages(root, model, previousDetail) {
    const node = model.byId.get(UI.graphSelected);
    for (const picker of root.querySelectorAll('#graph-detail [data-act="graph-range"]')) {
      const key = picker.dataset.key;
      const ids = relationIds(node, model, key);
      const list = picker.closest('dd').querySelector('.graph-relations');
      picker.onchange = () => {
        const start = Number(picker.value);
        list.innerHTML = nodeList(ids.slice(start, start + relationPageSize), model, false);
      };
      const previous = previousDetail?.querySelector(`[data-act="graph-range"][data-key="${key}"]`);
      if (previous?.selectedIndex > 0) {
        picker.selectedIndex = Math.min(previous.selectedIndex, picker.options.length - 1);
        picker.onchange();
      }
    }
  }

  function graphDetailHTML(node, model, staticPage) {
    if (model.impact && node) return impactDetail(node, model);
    if (!node) return '<h3>Pick a statement</h3><p class="muted">Use Statement details to read its saved relationships.</p>';
    if (node.kind === 'walkthrough') {
      const action = node.name
        ? staticPage ? node.hasRecord ? `<a class="primary walkthrough-claim-link" href="#cell-${esc(node.name)}">Show in walkthrough</a>` : '' : `<button type="button" class="secondary graph-open" data-act="graph-node" data-graph-id="${esc(node.id)}">Show in Notebook</button>`
        : node.claimRequested ? `<p class="small muted">No saved walkthrough result matches ${esc(node.claimRequested)}.</p>` : '<p class="small muted">No saved Lean result is linked to this statement.</p>';
      const where = [node.statementKind, node.section, node.pages ? `pp. ${node.pages}` : ''].filter(Boolean).join(' · ');
      return `<h3${staticPage ? '' : ' tabindex="-1"'}>${esc(node.fullLabel)}</h3>${staticPage ? '' : action + explanationLink(node)}${graphStatusHTML(node, staticPage)}
        ${where ? `<p class="small muted">${esc(where)}</p>` : ''}<div class="walkthrough-statement">${inlineHTML(node.statement)}</div><p>${inlineHTML(node.idea)}</p>
        <dl><dt>Uses</dt><dd>${nodeList(node.uses, model, staticPage)}</dd><dt>Used by</dt><dd>${nodeList(node.usedBy, model, staticPage)}</dd></dl>${walkthroughLinks(node)}${staticPage ? action : ''}`;
    }
    const action = !staticPage && node.kind === 'local'
      ? node.hasSource
        ? `<button type="button" class="secondary graph-open" data-act="graph-node" data-graph-id="${esc(node.id)}">${icon('panel')}Show in Notebook</button>`
        : '<p class="small muted">No matching declaration in this file.</p>'
      : !staticPage && node.path ? `<button type="button" class="secondary graph-open" data-act="graph-node" data-graph-id="${esc(node.id)}">Open notebook</button>` : '';
    const request = model.active?.id === node.id ? model.active : null;
    const loaded = node.kind === 'imported' && model.modules?.get(node.module)?.path === node.path;
    const expand = model.linked && node.kind === 'imported' && node.path && !loaded
      ? `<button type="button" class="secondary" data-act="graph-expand"${model.active?.loading ? ' aria-disabled="true"' : ''}>${request?.loading ? 'Loading…' : 'Show dependencies'}</button>` : '';
    const local = !staticPage && node.kind === 'local';
    const goal = goalLabel(model.goals, node);
    const withSteps = local && node.hasProofSteps && !linkedPath();
    const inline = UI.overview && recorded();
    const steps = withSteps && HOST?.capabilities?.recording !== false && (!inline || HOST?.recordedTrace?.(UI.data.sha256,node.name))
      ? `<button type="button" class="primary" data-act="graph-proof-steps">${icon('branch')}${inline ? 'Open Derivation' : 'View proof steps'}</button>` : '';
    const actions = expand + steps + action + (withSteps ? explanationLink(node) : '');
    const verification = local ? localVerification(node) : graphStatusHTML(node, staticPage);
    let uses = relationList(node, model, 'uses', staticPage);
    if (!staticPage && !node.uses.length && !model.relations?.uses.size) {
      if (!node.relationsKnown) uses = node.kind === 'imported' ? 'Dependencies aren’t available here' : 'Dependencies haven’t been recorded';
      else if (node.truncated || node.malformed || node.unavailable || node.omittedUses) uses = 'No dependencies shown';
      else uses = 'No recorded dependencies';
    }
    const usedBy = !staticPage && !node.usedBy.length && !model.relations?.usedBy.size
      ? model.goals?.active ? 'None in this view' : model.omittedNodes || model.omittedEdges ? 'None shown' : 'None recorded'
      : relationList(node, model, 'usedBy', staticPage);
    const truncated = node.truncated ? '<p class="small warn-text">The saved check recorded only the first uses; more dependencies may exist.</p>' : '';
    const malformed = node.malformed ? '<p class="small warn-text">Some dependency records could not be read.</p>' : '';
    const unavailable = node.unavailable ? `<p class="small muted">${node.unavailable} recorded reference${node.unavailable === 1 ? '' : 's'} outside this graph.</p>` : '';
    const origin = loaded ? `<p class="small muted">${esc(node.path)} · Not rechecked</p>` : '';
    const feedback = request?.error ? `<p role="alert" class="small warn-text">${esc(request.error)}</p>` : '';
    return `<h3 tabindex="-1">${esc(staticPage ? node.fullLabel || node.name : node?.compactLabel || node.label)}</h3>
      ${local && node.keyword ? `<p class="graph-location graph-keyword">${esc(node.keyword)}</p>` : ''}${origin}${goal ? '<div class="graph-goal-label">' + esc(goal) + '</div>' : ''}${goalTrace(model.goals, node)}${verification}
      ${actions ? `<div class="graph-detail-actions">${actions}</div>` : ''}${feedback}
      <dl><dt>Uses</dt><dd data-relation="uses">${uses}</dd><dt>Used by</dt><dd data-relation="usedBy">${usedBy}</dd></dl>${truncated}${malformed}${unavailable}`;
  }

  // Both maps live inside the editor webview. Keep expanded mode inside
  // that boundary and keep keyboard navigation inside the visible stage.
  let screenKind = null;
  let background = [];
  function syncMapScreen() {
    for (const element of background) element.inert = false;
    background = [];
    const stage = screenKind && UI.mode === 'graph' && $('graph-view').querySelector('.' + screenKind);
    const previous = document.querySelector('.map-screen');
    if (previous !== stage) {
      previous?.classList.remove('map-screen');
      for (const node of previous?.querySelectorAll('.proof-node') || []) {
        node.setAttribute('aria-label', node.getAttribute('aria-label').replace(/Select claim$/, 'Show details'));
      }
    }
    if (!stage || !stage.querySelector('[data-map-screen]')) { screenKind = null; return; }
    stage.classList.add('map-screen');
    for (const node of stage.querySelectorAll('.proof-node')) {
      node.setAttribute('aria-label', node.getAttribute('aria-label').replace(/Show details$/, 'Select claim'));
    }
    for (let child = stage; child !== document.body; child = child.parentElement) {
      for (const other of child.parentElement.children) {
        if (other !== child && !other.inert) { other.inert = true; background.push(other); }
      }
    }
    const button = stage.querySelector('[data-map-screen]');
    button.setAttribute('aria-pressed', 'true');
    button.title = 'Exit full screen (Esc)';
    button.setAttribute('aria-label', button.title);
    button.textContent = 'Exit';
  }

  function toggleMapScreen(button) {
    const stage = button.closest('.proof-graph-stage,.tree-stage');
    screenKind = screenKind ? null : stage.classList.contains('tree-stage') ? 'tree-stage' : 'proof-graph-stage';
    syncMapScreen();
    if (!screenKind) {
      button.setAttribute('aria-pressed', 'false');
      button.title = 'Full screen';
      button.setAttribute('aria-label', button.title);
      button.textContent = '⛶';
    }
    button.focus({preventScroll:true});
    stage.querySelector('.derivation-tree,.proof-graph-canvas')?.dispatchEvent(new Event('map-resize'));
  }

  function mapButtons(tree) {
    const button = (action, label, title, attrs = '') => {
      const suffix = ['in', 'out'].includes(action) ? 'zoom-' + action : action;
      const key = tree ? `data-tree="${action}"` : `data-act="graph-${suffix}"`;
      return `<button type="button" class="secondary${action === 'reset' ? ' tree-scale' : ''}" ${key} aria-label="${title}" title="${title}" ${attrs}>${label}</button>`;
    };
    return button('out', '−', 'Zoom out') + button('reset', '100%', 'Reset zoom') + button('in', '+', 'Zoom in')
      + button('width', 'Fit width', 'Fit width', 'aria-pressed="false"')
      + button('fit', 'Fit all', 'Fit all', 'aria-pressed="false"')
      + button('screen', '⛶', 'Full screen', 'data-map-screen aria-pressed="false"');
  }

  function mapGestures(pane, content, zoom) {
    let drag;
    pane.onpointerdown = event => {
      if (event.button !== 0 || event.pointerType === 'touch' || event.target.closest('button,summary,[role=button],a,code')) return;
      if (pane.scrollWidth <= pane.clientWidth && pane.scrollHeight <= pane.clientHeight) return;
      drag = {x:event.clientX, y:event.clientY, left:pane.scrollLeft, top:pane.scrollTop};
      pane.setPointerCapture(event.pointerId);
      pane.classList.add('panning');
    };
    pane.onpointermove = event => {
      if (!drag) return;
      pane.scrollLeft = drag.left + drag.x - event.clientX;
      pane.scrollTop = drag.top + drag.y - event.clientY;
    };
    pane.onlostpointercapture = () => { drag = null; pane.classList.remove('panning'); };
    function origin() {
      const matrix = content.getScreenCTM?.();
      return matrix ? {left:matrix.e, top:matrix.f} : content.getBoundingClientRect();
    }
    pane.addEventListener('wheel', event => {
      if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return;
      event.preventDefault();
      const before = origin();
      const factor = Math.exp(-Math.max(-120, Math.min(120, event.deltaY * (event.deltaMode ? 16 : 1))) / 450);
      const ratio = zoom(factor);
      const after = origin();
      pane.scrollLeft += after.left - event.clientX + (event.clientX - before.left) * ratio;
      pane.scrollTop += after.top - event.clientY + (event.clientY - before.top) * ratio;
    }, {passive:false});
  }

  let graphObserver;
  function setupGraphMap() {
    graphObserver?.disconnect();
    const pane = $('graph-view').querySelector('.proof-graph-canvas:not([hidden])');
    if (!pane) return;
    const svg = pane.querySelector('.proof-map');
    const [, , width, height] = svg.getAttribute('viewBox').split(' ').map(Number);
    const control = key => pane.previousElementSibling.querySelector('[data-act="graph-' + key + '"]');
    function scale() {
      if (!UI.graphFit) return UI.graphZoom || 1;
      if (!pane.clientWidth || !pane.clientHeight) return 1;
      const across = pane.clientWidth / width;
      if (UI.graphFit === 'auto') {
        const clearance = parseFloat(getComputedStyle(pane).paddingBottom) || 0;
        const down = pane.dataset.scope === 'focused' ? (pane.clientHeight - clearance) / height : Infinity;
        return Math.max(1, Math.min(1.5, across, down));
      }
      if (UI.graphFit === 'width') return Math.min(1.5, across);
      return Math.min(across, pane.clientHeight / height, UI.graphFocused ? 1 : Infinity);
    }
    function update() {
      const size = scale();
      UI.graphScale = size;
      pane.dataset.fit = UI.graphFit === 'auto' ? 'width' : String(UI.graphFit);
      svg.setAttribute('width', UI.graphFit === true && !UI.graphFocused ? '100%' : String(Math.round(width * size)));
      control('reset').textContent = Math.max(1, Math.round(size * 100)) + '%';
      control('width').setAttribute('aria-pressed', String(pane.dataset.fit === 'width'));
      control('fit').setAttribute('aria-pressed', String(UI.graphFit === true));
    }
    function zoom(factor) {
      const before = scale();
      UI.graphZoom = Math.min(8, Math.max(.01, before * factor));
      UI.graphFit = false;
      update();
      return UI.graphZoom / before;
    }
    mapGestures(pane, svg, zoom);
    pane.addEventListener('map-resize', () => {
      update();
      centreMap(pane, pane.querySelector('.chosen'));
    });
    pane.previousElementSibling.onclick = event => {
      const key = event.target.closest('button')?.dataset.act;
      if (!key) return;
      if (key === 'graph-screen') toggleMapScreen(control('screen'));
      else if (key === 'graph-zoom-in' || key === 'graph-zoom-out') zoom(key === 'graph-zoom-in' ? 1.25 : .8);
      else {
        UI.graphFit = key === 'graph-width' ? 'width' : key === 'graph-fit';
        UI.graphZoom = 1;
        update();
      }
      centreMap(pane, pane.querySelector('.chosen'));
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      let lastWidth = pane.clientWidth;
      graphObserver = new ResizeObserver(() => {
        if (!pane.isConnected) return;
        update();
        if (lastWidth !== pane.clientWidth) centreMap(pane, pane.querySelector('.chosen'));
        lastWidth = pane.clientWidth;
      });
      graphObserver.observe(pane);
    }
  }

  function centreMap(pane, node) {
    if (!node || !pane.clientWidth) return;
    const box = pane.getBoundingClientRect(), rect = node.getBoundingClientRect();
    pane.scrollLeft += rect.left + rect.width / 2 - box.left - pane.clientWidth / 2;
    pane.scrollTop += rect.top + rect.height / 2 - box.top - pane.clientHeight / 2;
  }

  function proofGraphHTML(data, {staticPage = false, selected = null, zoom = 1, fit = false, focused = false} = {},
    model = graphModel(data, selected, null, focused && !staticPage, !staticPage)) {
    const search = !staticPage && canSearch(data) ? '<button type="button" class="secondary" data-act="project-search">Search project</button>' : '';
    if (!staticPage && !model.nodes.length) {
      if (model.goals?.active) {
        return '<section class="proof-graph-view" aria-label="Goals"><h2 tabindex="-1">Tracked goals are missing from the saved results</h2>' +
          '<p>Check this notebook or review the saved goals.</p><button class="secondary" data-act="graph-full">Full graph</button></section>';
      }
      const message = model.walkthrough ? 'No statements to graph in this walkthrough.' : 'No theorems or lemmas identified in the saved source';
      return `<section class="proof-graph-view" aria-label="Graph"><h2 tabindex="-1">${esc(message)}</h2>${search}${search ? projectControls(model) : ''}</section>`;
    }
    const showFocus = focused && !staticPage && model.byId.has(selected);
    const node = model.byId.get(selected);
    const canImpact = search && model.linked && (node?.kind === 'local' || node?.path);
    const mode = (action, text, pressed, help) => `<button type="button" data-act="${action}" aria-pressed="${pressed}" title="${help}">${text}</button>`;
    const available = !staticPage && !model.walkthrough && data.preview?.mode === 'project';
    const exploring = available && !!UI.overview && !model.impact;
    const scope = staticPage ? '' : `<div class="proof-graph-scope graph-segments" role="group" aria-label="Graph scope">
      ${available ? mode('graph-overview', 'Overview', exploring, 'Explore sections and proofs') : ''}
      ${mode('graph-full', 'Full graph', !exploring && !showFocus && !model.impact && !model.goals?.active, 'Show the notebook graph')}
      ${mode('graph-focus', model.walkthrough ? 'Selected statement' : 'Focus', showFocus, 'Show direct connections')}
      ${model.goals ? mode('graph-goals', 'Goals', model.goals.active, 'Show tracked goals and their proof gaps') : ''}
      ${model.impact || canImpact ? mode('project-impact', 'Impact', !!model.impact, 'Explore affected proofs and prerequisites') : ''}</div>`;
    const directory = !staticPage && !showFocus && model.nodes.length > 5;
    const listOnly = directory && !model.edges.length && !model.goals?.active;
    const finder = staticPage || model.walkthrough ? '' : directoryHTML(data, model, selected, search);
    if (exploring) {
      return `<section class="proof-graph-view" aria-label="Proof overview"><header>${finder}${scope}</header>
        ${workbench.proofOverviewHTML(data, model, node)}</section>`;
    }
    const canvas = showFocus ? focusedGraph(model, selected) : model;
    const layout = graphLayout(canvas, showFocus), boxWidth = 188;
    const showInputs = node => !staticPage && !model.impact && graphResultLabel(node) !== 'Out of date' && (node.freshness || node.stale);
    const boxHeight = canvas.nodes.some(showInputs) ? 64 : 50;
    const marker = staticPage ? 'proof-arrow-static' : 'proof-arrow';
    const staticLink = (node, label, description = node.fullLabel || node.name) => node.kind !== 'imported' && node.name && (node.hasRecord || node.hasSource)
      ? `<a href="#cell-${esc(node.name)}" aria-label="${esc(description)}. Open in Notebook">${label}</a>` : label;
    const folds = [];
    const paths = canvas.edges.map(edge => {
      const from = layout.positions.get(edge.from), to = layout.positions.get(edge.to);
      const start = from.y - boxHeight / 2, end = to.y + boxHeight / 2, mid = (start + end) / 2;
      // Bend close to the destination on edges that skip a row.
      const bend = staticPage && start - end > 112 ? end + 48 : mid;
      const route = (model.impact || model.modules?.size) && start - end > 112
        ? linkedEdgePath(layout, edge, start, end, boxWidth, boxHeight)
        : `M${from.x},${start}${bend !== mid ? ' V' + bend : ''} C${from.x},${bend} ${to.x},${bend} ${to.x},${end + 6}`;
      const gapPath = model.goals?.active && edge.to.startsWith('local:') && edge.from.startsWith('local:') &&
        model.goals.evidence.get(edge.to.slice(6))?.kind === 'blocked' &&
        (edge.middle || model.goals.routes.get(edge.to.slice(6))?.has(edge.from.slice(6)));
      if (edge.middle) {
        const {middle, count} = edge;
        const label = count === 1 ? '1 claim' : count + ' claims';
        folds.push(`<g class="graph-fold" transform="translate(${(from.x+to.x)/2},${mid})" role="button" tabindex="0"
          data-act="graph-select" data-graph-detail="fold" data-graph-id="${esc(localId(middle))}" aria-label="${label} folded. Reveal ${esc(middle)}">
          <title>Reveal ${esc(middle)} in the middle of ${label}</title>
          <rect x="-53" y="-13" width="106" height="26" rx="13"/><text text-anchor="middle" y="4">+ ${label}</text></g>`);
      }
      return `<path class="proof-edge${edge.from === selected || edge.to === selected ? ' related' : ''}${edge.appendix ? ' appendix-edge' : ''}${gapPath ? ' graph-gap-path' : ''}${edge.middle ? ' folded' : ''}" data-from="${esc(edge.from)}" data-to="${esc(edge.to)}" d="${route}" marker-end="url(#${marker})"/>`;
    }).join('');
    const current = model.byId.get(selected);
    const nearby = !staticPage && !model.goals?.active && current && UI.mapHighlight === selected
      ? new Set([selected, ...current.uses, ...current.usedBy]) : null;
    const nodes = canvas.nodes.map(node => {
      const point = layout.positions.get(node.id), chosen = node.id === selected ? ' chosen' : '';
      const fullLabel = node.fullLabel || node.name;
      const accessibleKind = node.kind === 'walkthrough' ? `${node.statementKind}, ` : '';
      const status = staticPage ? recordedGraphStatus(node) : graphResultLabel(node);
      const freshness = node.stale && status !== 'Out of date' ? ' · Out of date' : !staticPage && node.freshness ? ' · ' + node.freshness.label : '';
      const inputs = showInputs(node) ? (node.stale ? 'Out of date' : node.freshness.label) : '';
      const result = inputs && status === 'Kernel checked' ? 'Previously kernel checked' : status;
      const goal = goalLabel(model.goals, node);
      const nodeLabel = `${accessibleKind}${fullLabel}, ${goal ? goal + ', ' : ''}${result}${freshness}. Show details`;
      const attrs = staticPage ? '' : ` data-act="graph-select" data-graph-id="${esc(node.id)}" tabindex="0" role="button" aria-pressed="${node.id === selected}" aria-label="${esc(nodeLabel)}"`;
      const graphName = node.kind === 'walkthrough' || node.kind === 'imported' ? node.label : node.name;
      const staticMeta = node.kind === 'walkthrough' ? `${node.statementKind} · ${status}` : status + freshness;
      let meta = result;
      if (staticPage) meta = node.kind === 'imported' ? 'Imported · ' + status : staticMeta;
      else if (model.impact) meta = node.status + (node.stale ? ' · Stale' : '');
      else if (node.kind === 'imported') meta = node.fileLabel || (node.stale ? status : 'Imported');
      const display = node?.compactLabel || node.label;
      const limit = model.modules?.size || model.impact ? 22 : 27;
      const impactClass = !model.impact ? '' : node.distance === 0 ? ' impact-root' : node.distance === 1 ? ' impact-direct' : ' impact-indirect';
      let kindClass = node.kind === 'walkthrough' ? ` walkthrough-node statement-${node.statementKind}` : '';
      if (goal) {
        if (model.goals.tracked.has(node.name)) kindClass += ' graph-tracked';
        if (model.goals.evidence.get(node.name)?.kind === 'gap') kindClass += ' graph-gap';
        meta = goal.replace('Tracked goal · ', 'Goal · ');
      }
      const group = `<g class="proof-node${kindClass}${chosen}${impactClass}${nearby && !nearby.has(node.id) ? ' subdued' : ''}" ${node.group != null ? `data-group="${node.group}" ` : ''}data-graph-name="${esc(graphName)}" data-kind="${node.kind}"${node.statementKind ? ` data-statement-kind="${esc(node.statementKind)}"` : ''} data-tone="${esc(node.tone)}" transform="translate(${point.x},${point.y})"${attrs}>
        <rect x="${-boxWidth / 2}" y="${-boxHeight / 2}" width="${boxWidth}" height="${boxHeight}" rx="8"/><circle class="proof-node-status" cx="${-boxWidth / 2 + 15}" cy="0" r="5"/>
        <title>${esc(fullLabel)} — ${esc(result + freshness)}</title>
        <text class="proof-node-label" x="${model.impact || model.modules?.size ? 9 : 0}" text-anchor="middle" y="${inputs ? -13 : -3}">${esc(display.length > limit ? display.slice(0, limit - 1) + '…' : display)}</text>
        <text class="proof-node-meta" text-anchor="middle" y="${inputs ? 4 : 15}">${esc(meta)}</text>
        ${inputs ? `<text class="proof-node-inputs" text-anchor="middle" y="20" data-tone="${node.stale || node.freshness.tone === 'amber' ? 'amber' : 'muted'}">${esc(inputs)}</text>` : ''}</g>`;
      return staticPage ? staticLink(node, group, `${accessibleKind}${fullLabel}, ${status}${freshness}`) : group;
    }).join('');
    const unknown = canvas.nodes.filter(node => !node.relationsKnown && (staticPage || node.kind !== 'imported')).map(node => node.label);
    const malformed = model.nodes.filter(node => node.malformed).map(node => node.label);
    const truncated = model.nodes.filter(node => node.truncated).map(node => node.fullLabel || node.name);
    const explanation = unknown.length ? `<p class="small muted graph-observation-note">Dependency records are unavailable for ${esc(unknown.join(', '))}.</p>` : '';
    const malformedNote = malformed.length ? `<p class="small warn-text">Malformed dependency observations were ignored for ${esc(malformed.join(', '))}.</p>` : '';
    const truncatedNote = truncated.length ? `<p class="small warn-text">The saved check recorded only the first uses for ${esc(truncated.join(', '))}; more dependencies may exist.</p>` : '';
    const cyclicNote = model.cyclic ? '<p class="small warn-text">A dependency cycle was recorded. The full graph shows the available links in the cycle.</p>' : '';
    const bounded = model.omittedNodes || model.omittedEdges ? `<p class="small warn-text">Graph limit reached: ${model.omittedNodes ? `${model.omittedNodes} additional node${model.omittedNodes === 1 ? '' : 's'}` : ''}${model.omittedNodes && model.omittedEdges ? ' and ' : ''}${model.omittedEdges ? `${model.omittedEdges} additional relationship${model.omittedEdges === 1 ? '' : 's'}` : ''} omitted.</p>` : '';
    const outlineProblems = model.walkthrough && model.problems.length ? `<p class="small warn-text">${esc(model.problems.join(' '))}</p>` : '';
    const compatibility = model.walkthrough && !model.compatibility.supported ? `<p class="banner quiet walkthrough-compatibility" role="status">${esc(model.compatibility.message)}</p>` : '';
    const statementKinds = model.walkthrough ? [...new Set(model.nodes.map(node => node.statementKind))] : [];
    const legend = statementKinds.length ? `<div class="walkthrough-legend" aria-label="Statement kinds">${statementKinds.map(kind => `<span><i class="statement-swatch statement-${kind}" aria-hidden="true"></i>${esc(kind)}</span>`).join('')}</div>` : '';
    const toolbar = staticPage ? '' : `<div class="proof-graph-toolbar" role="group" aria-label="Graph zoom">${mapButtons(false)}</div>`;
    const linkedNote = model.modules?.size ? `<div class="graph-linked small"><span>Saved dependencies · Not rechecked</span>${[...model.modules.values()].map(item =>
      `<button type="button" class="secondary" data-group="${model.byId.get(item.id).group}" data-act="graph-collapse" data-id="${esc(item.module)}" aria-label="Collapse ${esc(item.path)}">${esc(item.path)} <span aria-hidden="true">×</span></button>`).join('')}</div>` : '';
    const detailOptions = model.walkthrough && !staticPage ? model.nodes.map(node => `<option value="${esc(node.id)}"${node.id === selected ? ' selected' : ''}>${esc(node?.compactLabel || node.fullLabel || node.name)}</option>`).join('') : '';
    const picker = detailOptions && graphPicker('data-act="graph-detail-picker"', detailOptions);
    const statementPicker = model.walkthrough ? `<label class="proof-graph-detail-picker">Choose a statement${picker}</label>` : '';
    const detail = staticPage ? '' : `<aside class="proof-graph-detail" id="graph-detail" aria-label="Selected details" aria-live="polite">${statementPicker}${graphDetailHTML(model.byId.get(selected), model, false)}</aside>`;
    const staticDetails = staticPage && model.walkthrough ? `<div class="walkthrough-static-details">${model.nodes.map(node => `<section id="walkthrough-detail-${esc(node.outlineId)}">${graphDetailHTML(node, model, true)}</section>`).join('')}</div>` : '';
    const dependencies = staticPage && !model.walkthrough ? '<ul class="export-dependencies">' + model.nodes.map(node => {
      const uses = node.uses.map(id => model.byId.get(id)).filter(Boolean);
      const links = uses.map(other => staticLink(other, esc(other.label)));
      return `<li>${staticLink(node, esc(node.label))} <small>${esc(recordedGraphStatus(node) + (node.stale && node.status !== 'Out of date' ? ' · Out of date' : ''))}</small>${links.length ? '<div>Uses ' + links.join(', ') + '</div>' : ''}</li>`;
    }).join('') + '</ul>' : '';
    const svgWidth = !staticPage && fit && !showFocus ? '100%' : Math.round(layout.width * (!staticPage && fit ? 1 : zoom));
    const skip = finder ? '<button type="button" class="graph-skip" data-act="graph-skip">Skip to selected details</button>' : '';
    const browse = listOnly ? (finder || directoryHTML(data, model, selected)) : directory && model.walkthrough
      ? '<details class="graph-index"><summary>Browse by section</summary>' + directoryHTML(data, model, selected) + '</details>' : '';
    const heading = model.impact ? impact?.downstream ? 'Prerequisites' : 'Claim impact' : model.walkthrough ? model.title : staticPage ? 'Recorded proof graph' : 'Claim graph';
    const arrowGuide = model.walkthrough
      ? 'Arrows show relationships mapped from the paper. Badges show saved Lean results.'
      : staticPage ? 'Follow a link to read the proof in the notebook.'
      : 'Arrows point from a supporting statement to the statement that uses it.';
    const description = model.impact ? impact?.downstream ? 'Arrows point from each prerequisite toward the starting theorem.' : 'Follow the arrows from the starting point to its direct and indirect users.' : listOnly ? 'No dependency links recorded. Choose a statement to inspect it.' : showFocus ? `Shows the selection and its direct connections. ${arrowGuide}` : arrowGuide;
    const overview = model.walkthrough && model.overview ? `<p>${inlineHTML(model.overview)}</p>` : '';
    const label = model.walkthrough ? `${model.title} statement map` : heading;
    const incomplete = explanation || malformedNote || truncatedNote || bounded || outlineProblems;
    const diagnostics = explanation + malformedNote + truncatedNote + cyclicNote + bounded + outlineProblems;
    const limitLabel = model.impact
      ? `Showing ${model.nodes.length - 1} of ${model.impact.direct + model.impact.indirect} ${impact?.downstream ? 'prerequisites' : 'affected proofs'}`
      : showFocus ? `Direct connections · ${model.omittedNodes} nodes omitted from the full graph`
      : `Showing ${model.nodes.length} nodes · ${model.omittedNodes} more outside this view`;
    const notes = !staticPage && diagnostics ? `<details class="proof-graph-notes" data-fold-key="graph-notes"><summary>${model.omittedNodes && !model.walkthrough ? limitLabel : incomplete ? 'Some links are unavailable' : 'About this graph'}</summary>${diagnostics}</details>` : '';
    return `<section class="proof-graph-view${staticPage ? ' proof-graph-export' : ''}${model.walkthrough ? ' walkthrough-map' : ''}" aria-label="${esc(label)}"><header>${(!listOnly && finder) || `<div><h2>${esc(heading)}</h2>${overview}<p>${description}</p>${legend}</div>`}${scope}</header>
      ${finder && !listOnly ? `<div class="graph-guide"><h2>${esc(heading)}</h2><p>${description}</p></div>` : ''}${search ? projectControls(model) : ''}${goalSummary(model.goals)}${compatibility}${linkedNote}${notes}${skip}<div class="proof-graph-layout">${finder ? '' : detail}${staticPage ? '' : '<div class="proof-graph-stage">'}${browse}${listOnly ? '' : toolbar}<div class="proof-graph-canvas"${listOnly ? ' hidden' : ''}${staticPage ? '' : ` tabindex="0" role="region" aria-label="Claim graph canvas" data-scope="${showFocus || model.goals?.compact ? 'focused' : 'full'}" data-fit="${fit}"`}><svg class="proof-map" width="${svgWidth}" viewBox="0 0 ${layout.width} ${layout.height}" role="group" aria-label="Statement dependencies"><defs><marker id="${marker}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>${paths}${nodes}${folds.join('')}</svg></div>${staticPage ? '' : '</div>'}${finder ? detail : ''}</div>${staticPage ? diagnostics : ''}${dependencies}${staticDetails}${staticPage ? '<p class="small muted">Static copy of the saved graph; it does not check or update results.</p>' : ''}${staticPage ? workbench.atlasStaticHTML?.(data) || '' : ''}</section>`;
  }

  function renderProofGraph({openClaimGraph = false, openExplore = false} = {}) {
    const root = document.getElementById('graph-view');
    if (!root || !UI.data) return;
    if (openClaimGraph || openExplore || UI.exploreDerivation || UI.exploreContract) leaveImpact();
    if (openClaimGraph || impact || UI.overview?.key !== workbench.overviewKey(UI.data)) UI.overview = null;
    if (openClaimGraph || !research.has(UI.data)) UI.graphGoals = false;
    if (workbench.renderAtlas?.(UI.data, {openClaimGraph, openExplore})) return;
    const derivationAvailable = workbench.hasExploreDerivation();
    if (UI.exploreContract && workbench.selectedContractClaim()) {
      workbench.renderContractProof(root, workbench.selectedContractClaim());
      return;
    }
    UI.exploreContract = false;
    if (derivationAvailable && UI.exploreDerivation && UI.graphSelected) {
      workbench.renderDerivation(root);
      return;
    }
    // All goals starts at a tracked claim, even when the previous notebook
    // selection happens to be one of its folded prerequisites.
    const requested = openClaimGraph ? localId(UI.selected) : UI.graphSelected || (UI.graphGoals ? null : localId(UI.selected));
    let model = graphModel(UI.data, requested, openClaimGraph ? UI.selected : null, UI.graphFocused);
    if (openClaimGraph || !model.byId.has(UI.graphSelected)) {
      const selected = model.walkthrough ? model.nodes.find(node => node.name === UI.selected)?.id : localId(UI.selected);
      UI.graphSelected = model.byId.has(selected) ? selected : model.nodes[0]?.id || null;
      if (requested !== UI.graphSelected) model = graphModel(UI.data, UI.graphSelected, null, UI.graphFocused);
    }
    if (derivationAvailable && UI.exploreDerivation) {
      workbench.renderDerivation(root);
      return;
    }
    const readingSidebarScroll = root.querySelector('.atlas-sidebar')?.scrollTop || 0;
    const graphContent = (UI.data.walkthrough?.atlas ? workbench.atlasViewControls('graph') : '') + proofGraphHTML(UI.data, {selected: UI.graphSelected, zoom: UI.graphZoom || 1, fit: UI.graphFit === true, focused: UI.graphFocused}, model);
    const sameGraph = root.dataset.impact === (impact?.map.token || '');
    const previous = sameGraph && !UI.overview?.focus ? root.querySelector('.claim-directory') : null;
    const selection = JSON.stringify([workbench.readingNotebookKey(), UI.graphSelected]);
    const previousDetail = sameGraph && root.dataset.selection === selection ? root.querySelector('#graph-detail') : null;
    root.dataset.selection = selection;
    root.dataset.impact = impact?.map.token || '';
    const previousInput = previous?.querySelector('input');
    const active = document.activeElement;
    const focusedInput = previousInput && previousInput === active;
    root.innerHTML = UI.data.walkthrough?.atlas ? workbench.atlasShell(UI.data, graphContent) : graphContent;
    setupGraphMap();
    setupRelationPages(root, model, previousDetail);
    const directory = root.querySelector('.claim-directory');
    if (directory) {
      const input = directory.querySelector('input');
      input.oninput = () => filterDirectory(input);
      setupSearch(directory, input);
      if (previous && (previous.contains(active) || model.walkthrough || previous.closest('.proof-graph-stage'))) {
        if (directory.closest('.graph-index')) directory.closest('.graph-index').open = !!previous.closest('.graph-index')?.open;
        input.value = previousInput.value;
        filterDirectory(input);
        const closed = new Set([...previous.querySelectorAll('details:not([open]) summary')].map(el => el.textContent));
        for (const section of directory.querySelectorAll('details')) section.open = !closed.has(section.querySelector('summary').textContent);
        directory.scrollTop = previous.scrollTop;
        if (previous.querySelector('#graph-results:not([hidden])')) {
          directory.querySelector('#graph-results').hidden = false;
          input.setAttribute('aria-expanded', 'true');
          directory.querySelector('.graph-matches').scrollTop = previous.querySelector('.graph-matches').scrollTop;
          if (active.matches('summary')) {
            const index = [...previous.querySelectorAll('summary')].indexOf(active);
            directory.querySelectorAll('summary')[index]?.focus({preventScroll:true});
          }
        }
        if (focusedInput) {
          input.focus({preventScroll:true});
          input.setSelectionRange(previousInput.selectionStart, previousInput.selectionEnd);
        }
      }
    }
    workbench.setupOverview(root, active);
    const readingSidebar = root.querySelector('.atlas-sidebar');
    if (readingSidebar) readingSidebar.scrollTop = readingSidebarScroll;
  }
  const graphNode = id => graphModel(UI.data, UI.graphSelected, null, UI.graphFocused).byId.get(id);

  Object.assign(workbench, {trackedGoalLabel, impactProgressHTML, canReviewImpact, showReviewImpact, leaveImpact, projectAction, centreMap, mapButtons, mapGestures, syncMapScreen, toggleMapScreen, clearExpansion, expandGraph, collapseGraph, claimGraphModel, graphDetailHTML, graphNode, graphStatusHTML, proofGraphHTML, renderProofGraph, walkthroughGraphModel, walkthroughId});
})();
