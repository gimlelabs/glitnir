// Explore shows saved tactic observations in source order or as inference bars.
(() => {
  'use strict';
  const workbench = window.glitnirWorkbench;
  const {$, UI, centreMap, mapButtons, mapGestures, toggleMapScreen, claim, emptyAfterGoalsHTML, esc, goalBlocksHTML, goalSourceHTML, lineLinkHTML, projectMode, proofGoalsHTML, sourceClaimRanges} = workbench;
  const SCOPED_WRAPPERS = new Set(['Lean.Parser.Tactic.case', 'Lean.Parser.Tactic.allGoals']);
  const isBranchMarker = node => node.kind === 'Lean.cdot' && node.text.trimStart().startsWith('·');
  let position, renderedHTML;
  let showTree = false;

  const hasExploreDerivation = () => projectMode() && !UI.data.walkthrough && sourceClaimRanges(UI.data.cells).size > 0;

  let contractSelection;
  const selectedContractClaim = () => {
    const name = UI.graphSelected?.startsWith('local:') ? UI.graphSelected.slice(6) : null;
    const proofs = UI.data.contract_proofs || {};
    return name && !UI.data.walkthrough && Object.hasOwn(proofs, name) && !proofs[name].equivalence ? name : null;
  };

  function renderContractProof(root, name) {
    const proofs = UI.data.contract_proofs;
    const proof = proofs[name];
    const key = JSON.stringify([UI.data.sha256, name]);
    const selected = contractSelection?.key === key && proof.premises.includes(contractSelection.name)
      ? contractSelection.name : name;
    const range = sourceClaimRanges(UI.data.cells).get(selected);
    const statement = entry => entry.equivalence
      ? `<span class="contract-statement"><code>${esc(entry.equivalence[0])}</code><span aria-label="is equivalent to">≡</span><code>${esc(entry.equivalence[1])}</code></span>`
      : `<span class="contract-statement"><code>{${esc(entry.pre)}}</code><code>${esc(entry.command)}</code><code>{${esc(entry.post)}}</code></span>`;
    const premise = premiseName => `<button type="button" class="secondary contract-claim" data-act="contract-premise" data-id="${esc(premiseName)}" aria-pressed="${selected === premiseName}" aria-controls="contract-details"><strong>${esc(premiseName.split('.').at(-1))}</strong>${statement(proofs[premiseName])}</button>`;
    const premises = proof.premises.map(premise).join('');
    const rule = proof.rule ? `<div class="contract-rule">${esc(proof.rule)}</div>`
      : '<p class="small muted">No supported proof rule was identified for this declaration.</p>';
    const html = `<section class="proof-graph-view contract-view" aria-label="Contract proof"><header><div><h2>Contract proof</h2>
      <p>Contracts and rule matches from saved source. Select a premise to see its Lean declaration.</p></div></header>
      <div class="derivation-layout"><div class="contract-inference">
      ${premises ? `<div class="contract-premises" aria-label="Premises" role="group">${premises}</div>` : ''}
      ${rule}${premise(name)}
      <p class="small muted derivation-selection">Selected: ${esc(selected.split('.').at(-1))}
      <button type="button" class="ghost" data-act="derivation-details" data-id="contract-details">Jump to declaration</button></p></div>
      <section class="derivation-details" id="contract-details" aria-label="Selected proof statement">
      <div class="goal-tactic-heading"><h4 tabindex="-1">${esc(selected.split('.').at(-1))}</h4>${range ? lineLinkHTML(range.start, range.end, false) : ''}</div>
      ${statement(proofs[selected])}${range ? `<pre class="goal-full-tactic"><code>${esc(range.text)}</code></pre>` : ''}
      </section></div></section>`;
    if (renderedHTML === html && root.querySelector('.contract-view')) return;
    const focus = document.activeElement;
    const focusedTool = focus?.dataset.tree;
    const focusedBranch = focus?.closest('.tree-branch > summary')?.parentElement.dataset.path;
    treeObserver?.disconnect();
    root.innerHTML = html;
    renderedHTML = html;
  }

  function selectContractPremise(button) {
    const name = selectedContractClaim();
    if (!name) return;
    const selected = button.dataset.id;
    if (selected !== name && !UI.data.contract_proofs[name].premises.includes(selected)) return;
    contractSelection = {key: JSON.stringify([UI.data.sha256, name]), name: selected};
    workbench.render();
  }

  function transition(node) {
    const before = node.before_ids, after = node.after_ids;
    if (!before?.length || !after) return null;
    const prior = new Set(before), remaining = new Set(after);
    if (prior.size !== before.length || remaining.size !== after.length) return null;
    if (remaining.has(before[0]) || before.slice(1).some(id => !remaining.has(id))) return null;
    return {id: before[0], premises: after.flatMap((id, index) => prior.has(id) ? [] : [{id, text: node.after[index]}])};
  }

  const observedGoals = (texts, ids) => texts.map((text, index) => ({id: ids?.[index], text}));

  function applyFragment(pending, fragment) {
    if (!fragment || fragment.roots.some(goal => !pending.has(goal.id))) return false;
    const consumed = new Set(fragment.roots.map(goal => goal.id));
    if (fragment.outputs.some(goal => pending.has(goal.id) && !consumed.has(goal.id))) return false;
    for (const goal of fragment.roots) {
      Object.assign(pending.get(goal.id), {step: goal.step, premises: goal.premises});
      pending.delete(goal.id);
    }
    for (const goal of fragment.outputs) pending.set(goal.id, goal);
    return true;
  }

  function nestedFragment(node, children, fragments) {
    if (!node.before_ids?.length || !node.after_ids) return null;
    const goals = observedGoals(node.before, node.before_ids);
    const pending = new Map(goals.map(goal => [goal.id, goal]));
    if (pending.size !== goals.length || new Set(node.after_ids).size !== node.after_ids.length) return null;
    for (const child of children) if (!applyFragment(pending, fragments.get(child.id))) return null;
    // Child tactics run in their own focus. Untouched siblings remain in the
    // wrapper's pending set even when they are absent from a child's snapshot.
    if (pending.size !== node.after_ids.length || node.after_ids.some(id => !pending.has(id))) return null;
    const roots = goals.filter(goal => goal.step);
    if (!roots.length) return null;
    const unchanged = new Set(goals.filter(goal => !goal.step).map(goal => goal.id));
    return {roots, outputs: [...pending.values()].filter(goal => !unchanged.has(goal.id))};
  }

  function derivation(nodes) {
    const children = new Map();
    for (const node of nodes) {
      if (!children.has(node.parent)) children.set(node.parent, []);
      children.get(node.parent).push(node);
    }
    const fragments = new Map();
    const expanded = new Set();
    for (let index = nodes.length - 1; index >= 0; index--) {
      const node = nodes[index], nested = children.get(node.id);
      // Refine a wrapper only when all direct children can be replayed inside
      // its scope and the resulting goal IDs match its recorded exit.
      const refinement = nested && (SCOPED_WRAPPERS.has(node.kind) || isBranchMarker(node)) && nestedFragment(node, nested, fragments);
      if (refinement) {
        fragments.set(node.id, refinement);
        expanded.add(index + 1);
        continue;
      }
      const change = transition(node);
      if (change) fragments.set(node.id, {
        roots: [{id: change.id, step: index + 1, premises: change.premises}],
        outputs: change.premises,
      });
    }

    const ids = new Set(nodes.map(node => node.id));
    const top = nodes.filter(node => !ids.has(node.parent));
    const roots = observedGoals(top[0].before, top[0].before_ids);
    const pending = new Map(roots.filter(goal => goal.id).map(goal => [goal.id, goal]));
    for (const node of top) {
      if (applyFragment(pending, fragments.get(node.id))) continue;
      // A known disappearance in an ambiguous step breaks the chain.
      if (node.before_ids && node.after_ids) {
        const after = new Set(node.after_ids);
        for (const id of node.before_ids) if (!after.has(id)) pending.delete(id);
      }
    }
    const linked = new Set(), queue = [...roots];
    while (queue.length) {
      const goal = queue.pop();
      if (!goal.step) continue;
      linked.add(goal.step);
      for (const premise of goal.premises) queue.push(premise);
    }
    const unlinked = nodes.flatMap((_, index) => {
      const step = index + 1;
      return linked.has(step) || (expanded.has(step) && isBranchMarker(nodes[index])) ? [] : [{step, note: expanded.has(step) ? 'Enclosing tactic' : 'Goal link unavailable'}];
    });
    return {roots, unlinked, expanded};
  }

  function target(text) {
    const marker = text.indexOf('\n⊢');
    const goal = marker < 0 ? text : text.slice(marker + 1);
    return goal.length > 240 ? goal.slice(0, 240) + '…' : goal;
  }

  function treeHTML(roots, button) {
    const output = [], stack = roots.slice().reverse(), continuations = [];
    while (stack.length || continuations.length) {
      if (!stack.length) {
        const part = continuations.shift();
        output.push(`<section class="derivation-continuation" data-continuation="${part.number}" aria-label="Continued branch ${part.number}"><p class="small muted">Continued branch ${part.number}</p>`);
        stack.push('</section>', {goal: part.goal, depth: 0});
      }
      const entry = stack.pop();
      if (typeof entry === 'string') { output.push(entry); continue; }
      let goal = entry.goal || entry;
      if (entry.branch) {
        const name = goal.text.match(/^case ([^\n]+)/)?.[1];
        const caption = name ? 'Case ' + name : 'Branch ' + entry.branch;
        output.push(`<details class="tree-branch" data-path="${entry.path}" open><summary>${esc(caption)}<span>${esc(target(goal.text))}</span></summary>`);
        stack.push('</details>');
      }
      const depth = entry.depth || 0;
      if (depth >= 24 && goal.step) {
        const number = goal.step;
        output.push(`<div class="derivation-gap" data-continues="${number}"><code>${esc(target(goal.text))}</code><span>Continued in branch ${number} below</span></div>`);
        continuations.push({goal, number});
        continue;
      }
      output.push('<div class="derivation-inference">');
      stack.push('</div>');
      // Unary chains share a column and do not add DOM nesting per tactic.
      while (goal.step) {
        stack.push(button(goal.step, 'derivation-rule')
          + `<div class="derivation-conclusion"><code>${esc(target(goal.text))}</code></div>`);
        if (goal.premises.length === 1) { goal = goal.premises[0]; continue; }
        if (goal.premises.length) {
          output.push('<div class="derivation-premises">');
          stack.push('</div>');
          for (let i = goal.premises.length - 1; i >= 0; i--) stack.push({goal: goal.premises[i], depth: depth + 1, branch: i + 1, path: goal.step + '-' + i});
        }
        break;
      }
      if (!goal.step) output.push(`<div class="derivation-gap"><code>${esc(target(goal.text))}</code><span>No linked tactic captured</span></div>`);
    }
    return output.join('');
  }

  const stepDetailsButton = '<button type="button" class="ghost derivation-compact-action" data-act="derivation-details" aria-controls="derivation-details">Details</button>';

  // Some induction recordings contain the cases inside a single transition.
  // Show the recorded tactic hierarchy separately from the goal-ID tree.
  function inductionOutline(nodes, sourceOrder, tree) {
    if (!tree || tree.unlinked.length !== nodes.length - 1) return null;
    const root = nodes[sourceOrder[0] - 1];
    if (root.kind !== 'Lean.Parser.Tactic.induction' || tree.roots.length !== 1 ||
        tree.roots[0].step !== sourceOrder[0] || tree.roots[0].premises.length) return null;
    const titles = new Map(), depths = new Map([[root.id, 0]]);
    const names = new Set(), path = [root.id];
    for (const step of sourceOrder.slice(1)) {
      const node = nodes[step - 1];
      if (!depths.has(node.parent)) return null;
      path.length = depths.get(node.parent) + 1;
      if (path.at(-1) !== node.parent) return null;
      path.push(node.id);
      if (node.parent === root.id) {
        const name = node.before[0]?.match(/^case [^\n]+/)?.[0];
        if (!name || names.has(name)) return null;
        names.add(name);
        titles.set(step, name);
      }
      depths.set(node.id, depths.get(node.parent) + 1);
    }
    return titles.size >= 2 ? {titles, depths} : null;
  }

  function branchStepsHTML(nodes, sourceOrder, selected, button, outline) {
    // Recorded parents precede their children. Count branch ancestors without
    // nesting the markup, so long proofs retain one scrollable list.
    const branchDepth = new Map();
    for (const node of nodes) {
      branchDepth.set(node.id, (branchDepth.get(node.parent) || 0) + Number(isBranchMarker(node)));
    }
    const items = sourceOrder.map(value => {
      const node = nodes[value - 1];
      const depth = outline ? outline.depths.get(node.id) : branchDepth.get(node.parent) || 0;
      const caseName = outline?.titles.get(value);
      const group = caseName ? `<li><h4 class="case-title">${esc(caseName)}</h4></li>` : '';
      const heading = `h${Math.min(depth + 3, 6)}`;
      const body = isBranchMarker(node)
        ? `<${heading} class="derivation-branch-heading">${button(value, 'derivation-branch-button')}</${heading}>`
        : button(value, 'derivation-list-step');
      return group + `<li data-branch-depth="${Math.min(depth, 5)}">${body}${value === selected ? stepDetailsButton : ''}</li>`;
    }).join('');
    return `<ol class="derivation-steps-region derivation-step-list" role="list" aria-label="Tactics in source order">${items}</ol>`;
  }

  // Keep the raw recording for source navigation. Discard only nested syntax
  // tokens whose enclosing tactic already describes the full transition.
  function readingSteps(nodes) {
    const parents = new Map(nodes.map(node => [node.id, node]));
    return nodes.filter(node => {
      const parent = parents.get(node.parent);
      if (!parent || node.start < parent.start || node.end > parent.end) return true;
      if (JSON.stringify(node.after_ids) !== JSON.stringify(parent.after_ids) ||
          JSON.stringify(node.after) !== JSON.stringify(parent.after)) return true;
      if (parent.kind === 'Lean.Parser.Tactic.rwSeq' && node.kind === '«]»' && node.text === ']') return false;
      return !(parent.kind === 'Lean.Parser.Tactic.intro' && node.kind === 'ident');
    });
  }

  function goalDelta(node) {
    const change = transition(node);
    if (!change || !change.premises.length) return '';
    const parts = text => {
      const lines = text.split('\n'), at = lines.findIndex(line => line.startsWith('⊢'));
      if (at < 0 || lines.slice(0, at).some(line => /^\s/.test(line))) return null;
      const context = lines.slice(0, at);
      if (context[0]?.startsWith('case ')) context.shift();
      return {context, target: lines.slice(at).join('\n')};
    };
    const prior = parts(node.before[0]);
    if (!prior) return '';
    const priorLines = new Set(prior.context);
    const rows = change.premises.map(({text}, index) => {
      const next = parts(text);
      if (!next) return '';
      const lines = next.context.filter(line => !priorLines.has(line)).map(line => '+ ' + line);
      const kept = new Set(next.context);
      for (const line of prior.context) if (!kept.has(line)) lines.push('− ' + line);
      if (next.target !== prior.target) lines.push('− ' + prior.target, '+ ' + next.target);
      if (!lines.length) return '';
      return '<div><strong>' + (change.premises.length > 1 ? 'Case ' + (index + 1) : 'Context and target') +
        '</strong><pre>' + esc(lines.join('\n')) + '</pre></div>';
    });
    if (rows.some(row => !row)) return '';
    return '<section class="goal-delta"><h5>' + (rows.length > 1 ? 'Split into ' + rows.length + ' goals' : 'What changed') +
      '</h5>' + rows.join('') + '</section>';
  }

  function stepsHTML(claim, trace, key, range) {
    const inRange = trace.nodes.filter(node => node.range.start.line >= range.start_line && node.range.start.line <= range.end_line);
    const exact = inRange.filter(node => node.declaration === claim.name);
    const nodes = readingSteps(exact.length ? exact : inRange);
    if (!nodes.length) return '<p class="muted">No tactics were captured for this claim. It may use a term proof.</p>';
    // Keep the observation order for reconstructing goals. Use source offsets
    // only for the reading order and the numbers shown in both views.
    const sourceOrder = nodes.map((_, index) => index + 1).sort((a, b) => nodes[a - 1].start - nodes[b - 1].start);
    let branchNumber = 0, tacticNumber = 0;
    const stepLabels = new Map(sourceOrder.map(value => [value, isBranchMarker(nodes[value - 1]) ? `Branch ${++branchNumber}` : `Step ${++tacticNumber}`]));
    const tree = showTree ? derivation(nodes) : null;
    let step = position?.key === key && nodes[position.step - 1] ? position.step : sourceOrder[0];
    if (tree?.expanded.has(step) && isBranchMarker(nodes[step - 1])) {
      step = sourceOrder.slice(sourceOrder.indexOf(step) + 1).find(i => !isBranchMarker(nodes[i - 1])) || step;
    }
    const stepLabel = stepLabels.get(step);
    const adjacent = direction => {
      let i = sourceOrder.indexOf(step) + direction;
      while (sourceOrder[i] && isBranchMarker(nodes[sourceOrder[i] - 1])) i += direction;
      return sourceOrder[i];
    };
    const walk = (direction, label) => {
      const value = adjacent(direction);
      return `<button type="button" class="secondary" data-walk="${direction < 0 ? 'previous' : 'next'}" value="${value || 0}" ${value ? '' : 'disabled'}>${label}</button>`;
    };
    const node = nodes[step - 1];
    const button = (value, css) => {
      const tactic = nodes[value - 1];
      const firstLine = tactic.text.trim().split('\n', 1)[0].trim();
      const characters = [...firstLine];
      const excerpt = characters.length > 36 ? characters.slice(0, 36).join('') + '…' : firstLine;
      const label = /[\p{L}\p{N}]/u.test(firstLine)
        ? `<code>${esc(excerpt)}</code>` : `<span class="small muted">Line ${tactic.range.start.line}</span>`;
      const content = isBranchMarker(tactic)
        ? `<span aria-hidden="true">·</span> ${stepLabels.get(value)}`
        : `<span class="small">${stepLabels.get(value)}</span> ${label}`;
      return `<button type="button" class="secondary ${css}" data-act="derivation-step" value="${value}" aria-description="${esc(target(tactic.before[0] || ''))}" aria-pressed="${step === value}" aria-controls="derivation-details">${content}</button>`;
    };
    let browser, extra = '';
    const outline = inductionOutline(nodes, sourceOrder, tree);
    if (outline) {
      browser = '<section class="derivation-case-outline"><h4>Induction cases</h4>' +
        '<p class="small muted">The recording does not link the induction step to its cases. Indentation shows how the tactics are nested.</p>' +
        branchStepsHTML(nodes, sourceOrder, step, button, outline) + '</section>';
    } else if (showTree) {
      const {roots, unlinked} = tree;
      browser = `<div class="tree-stage"><div class="tree-toolbar">
        <span class="small muted">Read from the bottom up</span>
        <div role="group" aria-label="Tree controls">
          ${mapButtons(true)}
          <button type="button" class="secondary" data-tree="expand">Expand all</button>
        </div></div>
        <div class="derivation-steps-region derivation-tree" tabindex="0" role="region" aria-label="Tactic derivation"><div class="tree-content">${treeHTML(roots, button) || '<p class="muted">No starting goals were captured.</p>'}</div></div></div>`;
      const sourceIndex = new Map(sourceOrder.map((value, index) => [value, index]));
      unlinked.sort((a, b) => sourceIndex.get(a.step) - sourceIndex.get(b.step));
      if (unlinked.length) extra = `<section class="derivation-unlinked"><h4>Other tactics in the recording</h4><ul>${unlinked.map(item =>
        `<li>${button(item.step, '')} <span class="small muted">${item.note}</span></li>`).join('')}</ul></section>`;
    } else {
      browser = branchStepsHTML(nodes, sourceOrder, step, button);
    }
    const partial = trace.status === 'partial' ? '<p class="note-line" data-tone="amber">Lean reported errors. This recording may be incomplete.</p>' : '';
    const empty = '<p class="small muted">No goals captured.</p>';
    const after = node.before.length && node.after_ids?.length === 0 ? emptyAfterGoalsHTML(trace.status) : empty;
    const delta = goalDelta(node);
    const line = node.range.start.line;
    const source = UI.data.cells.find(cell => cell.start <= line && cell.end >= line);
    const nearby = source?.text.split('\n').flatMap((text, index) => {
      const n = source.start + index;
      if (Math.abs(n - line) > 2) return [];
      const row = esc(n + '  ' + text);
      return [n === line ? '<mark>' + row + '</mark>' : row];
    }).join('\n');
    return `${partial}<div class="derivation-layout"><div class="derivation-diagram">
      <div class="tabs derivation-layout-toggle" role="group" aria-label="Proof step view"><button type="button" class="secondary" data-act="derivation-layout" data-id="steps" aria-pressed="${!showTree}">Steps</button><button type="button" class="secondary" data-act="derivation-layout" data-id="tree" aria-pressed="${showTree}">Tree</button></div>
      <p class="small muted derivation-selection"><span role="status">Selected ${stepLabel.toLowerCase()} · line ${node.range.start.line}</span>${showTree ? ` ${stepDetailsButton}` : ''}</p>
      ${browser}</div>
      <section class="derivation-details" id="derivation-details" aria-label="Selected proof step">
        <div class="walk-buttons">${walk(-1, '← Previous step')}${walk(1, 'Next step →')}</div>
        <div class="goal-tactic-heading"><h4 tabindex="-1">${stepLabel}</h4>${goalSourceHTML(trace, node)}</div>
        <pre class="goal-full-tactic"><code>${esc(node.text)}</code></pre>
        ${nearby ? '<details class="step-source"><summary>Surrounding source</summary><pre>' + nearby + '</pre></details>' : ''}
        ${delta}${delta ? '<details><summary>Full Lean goals and context</summary>' : ''}
        <h5>Goals before</h5>${goalBlocksHTML(node.before, empty)}
        <h5>Goals after</h5>${goalBlocksHTML(node.after, after)}${delta ? '</details>' : ''}
        <button type="button" class="ghost derivation-compact-action" data-act="derivation-back">Back to ${showTree ? 'tree' : 'steps'}</button>
      </section>${extra}</div>`;
  }

  let treeView, treeObserver;

  function revealTactic(pane) {
    const active = pane.querySelector('.derivation-rule[aria-pressed="true"]');
    if (!active || active.closest('details:not([open])')) return;
    centreMap(pane, active);
  }

  // Very deep proofs continue outside their original DOM branch. Follow
  // the continuation links back up when revealing a selected tactic.
  function openPath(pane, active, folded) {
    let node = active;
    while (node) {
      const branch = node.closest('.tree-branch');
      if (branch) {
        folded?.delete(branch.dataset.path);
        branch.open = true;
        node = branch.parentElement;
        continue;
      }
      const section = node.closest('[data-continuation]');
      if (!section) break;
      section.hidden = false;
      node = pane.querySelector(`[data-continues="${section.dataset.continuation}"]`);
    }
  }

  function setupTree(pane, returning) {
    const key = pane.closest('.goal-results').dataset.goalKey;
    if (treeView?.key !== key) treeView = {key, folded:new Set(), scale:1, fit:'auto'};
    const view = treeView;
    const content = pane.querySelector('.tree-content');
    const tools = pane.previousElementSibling;
    const control = action => tools.querySelector('[data-tree="' + action + '"]');
    const branches = [...content.querySelectorAll('.tree-branch')];
    const active = content.querySelector('.derivation-rule[aria-pressed="true"]');
    const changed = returning || view.selected !== active?.value;
    const gaps = new Map([...content.querySelectorAll('[data-continues]')].map(gap => [gap.dataset.continues, gap]));
    const sections = [...content.querySelectorAll('[data-continuation]')];
    if (changed) openPath(pane, active, view.folded);
    if (changed && view.fit && view.scale < 1 && !returning) { view.scale = 1; view.fit = false; }
    view.selected = active?.value;
    if (active) {
      for (const branch of branches) {
        branch.classList.toggle('subdued', !branch.contains(active) && branch.parentElement.contains(active));
      }
    }
    for (const branch of branches) {
      branch.open = !view.folded.has(branch.dataset.path);
      branch.ontoggle = () => {
        if (!branch.isConnected || branch.open === !view.folded.has(branch.dataset.path)) return;
        if (branch.open) view.folded.delete(branch.dataset.path);
        else view.folded.add(branch.dataset.path);
        update();
        branch.querySelector('summary').scrollIntoView?.({block:'nearest', inline:'nearest'});
      };
    }
    function update() {
      for (const section of sections) {
        section.hidden = !!gaps.get(section.dataset.continuation)?.closest('details:not([open]),[hidden]');
      }
      if (view.fit && content.offsetWidth && pane.clientWidth) {
        content.style.zoom = '1';
        const across = (pane.clientWidth - 40) / content.offsetWidth;
        const height = pane.closest('.map-screen') ? pane.clientHeight : window.innerHeight * .7;
        if (view.fit === true) view.scale = Math.min(1, across, (height - 40) / content.offsetHeight);
        else view.scale = Math.min(1.5, Math.max(view.fit === 'auto' ? 1 : .01, across));
        view.scale = Math.max(.01, Math.floor(view.scale * 100) / 100);
      }
      content.style.zoom = String(view.scale);
      control('reset').textContent = Math.round(view.scale * 100) + '%';
      control('fit').setAttribute('aria-pressed', String(view.fit === true));
      control('width').setAttribute('aria-pressed', String(view.fit === 'width' || view.fit === 'auto'));
      control('in').disabled = view.scale >= 2;
      control('out').disabled = view.scale <= .2;
      control('expand').disabled = !view.folded.size;
    }
    pane.addEventListener('map-resize', () => { update(); revealTactic(pane); });
    mapGestures(pane, content, factor => {
      const previous = view.scale;
      view.fit = false;
      view.scale = Math.min(2, Math.max(.01, view.scale * factor));
      update();
      return view.scale / previous;
    });
    tools.onclick = event => {
      const action = event.target.closest('[data-tree]')?.dataset.tree;
      if (!action) return;
      if (action === 'screen') {
        toggleMapScreen(control('screen'));
      } else if (action === 'expand') {
        view.folded.clear();
        for (const branch of branches) branch.open = true;
      } else {
        view.fit = action === 'width' ? 'width' : action === 'fit';
        if (action === 'reset') view.scale = 1;
        if (action === 'in' || action === 'out') {
          view.scale = Math.min(2, Math.max(.2, Math.round(view.scale * 100 + (action === 'in' ? 20 : -20)) / 100));
        }
      }
      update();
      revealTactic(pane);
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      let width = pane.clientWidth, height = window.innerHeight;
      const observer = new ResizeObserver(() => {
        if (!pane.isConnected) { observer.disconnect(); return; }
        if (width === pane.clientWidth && height === window.innerHeight) return;
        width = pane.clientWidth;
        height = window.innerHeight;
        if (view.fit) update();
      });
      treeObserver = observer;
      observer.observe(pane);
      observer.observe(document.documentElement);
    }
    return changed;
  }

  function renderDerivation(root) {
    const cells = sourceClaimRanges(UI.data.cells);
    const name = UI.graphSelected?.startsWith('local:') ? UI.graphSelected.slice(6) : null;
    const cell = cells.get(name);
    const options = [...cells.keys()].map(value => `<option value="${esc(value)}"${name === value ? ' selected' : ''}>${esc(value)}</option>`).join('');
    const pickerTag = 'select';
    const picker = cells.size === 1 && cell ? `<div class="derivation-target"><span>Proof of</span><code>${esc(name)}</code></div>`
      : `<label>Choose a theorem or lemma <${pickerTag} data-act="derivation-claim">${cell ? '' : '<option value="" selected disabled>Choose a declaration</option>'}${options}</${pickerTag}></label>`;
    const header = action => `<header><div><h2>Derivation</h2>
      <p>Select a tactic to see its source and goals.</p></div>
      <div class="derivation-controls">${picker}${action}</div></header>`;
    const body = cell ? proofGoalsHTML(claim(name) || {name}, {start_line: cell.start, end_line: cell.end}, stepsHTML, header)
      : header('') + '<p class="muted">Choose a theorem or lemma in this notebook to see its derivation.</p>';
    const html = `<section class="proof-graph-view derivation-view" aria-label="Derivation">${body}</section>`;
    if (renderedHTML === html && root.querySelector('.derivation-view')) return;
    const previous = root.querySelector('.derivation-steps-region');
    const key = previous?.closest('.goal-results')?.dataset.goalKey;
    const scroll = previous ? [previous.scrollLeft, previous.scrollTop] : null;
    const focused = previous && document.activeElement === previous;
    const detailsFocused = document.activeElement?.matches('#derivation-details h4');
    const focus = document.activeElement;
    const focusedTool = focus?.dataset.tree;
    const focusedBranch = focus?.closest('.tree-branch > summary')?.parentElement.dataset.path;
    treeObserver?.disconnect();
    root.innerHTML = html;
    renderedHTML = html;
    const next = root.querySelector('.derivation-steps-region');
    const moved = next?.classList.contains('derivation-tree') && setupTree(next, !previous?.classList.contains('derivation-tree'));
    if (next && previous?.tagName === next.tagName &&
        !!previous.closest('.derivation-case-outline') === !!next.closest('.derivation-case-outline') &&
        key === next.closest('.goal-results')?.dataset.goalKey) {
      [next.scrollLeft, next.scrollTop] = scroll;
      if (moved) revealTactic(next);
      if (focusedTool) root.querySelector(`[data-tree="${focusedTool}"]`)?.focus({preventScroll:true});
      if (focusedBranch) next.querySelector(`[data-path="${focusedBranch}"] > summary`)?.focus({preventScroll:true});
      if (focused) next.focus({preventScroll: true});
      if (detailsFocused) root.querySelector('#derivation-details h4')?.focus({preventScroll: true});
    } else if (next) {
      if (next.classList.contains('derivation-tree')) { revealTactic(next); return; }
      const selected = next.querySelector('[data-act="derivation-step"][aria-pressed="true"]');
      if (selected) {
        // Reveal the step inside its pane without moving the focused toggle.
        const viewport = next.getBoundingClientRect();
        const bounds = selected.getBoundingClientRect();
        next.scrollTop += Math.min(0, bounds.top - viewport.top) + Math.max(0, bounds.bottom - viewport.bottom);
        next.scrollLeft += Math.min(0, bounds.left - viewport.left) + Math.max(0, bounds.right - viewport.right);
      }
    }
  }

  function returnToTactic() {
    const active = $('graph-view').querySelector('[data-act="derivation-step"][aria-pressed="true"]');
    const pane = active?.closest('.derivation-tree');
    if (pane) openPath(pane, active);
    active?.focus({preventScroll:true});
    active?.scrollIntoView?.({block:'nearest', inline:'nearest'});
  }

  function selectDerivationStep(button) {
    const key = button.closest('.goal-results')?.dataset.goalKey;
    if (!key) return;
    position = {key, step: Number(button.value)};
    workbench.render();
  }

  function walkStep(button) {
    if (!button || button.disabled) return;
    const direction = button.dataset.walk;
    selectDerivationStep(button);
    const root = $('graph-view');
    const active = root.querySelector('[data-act="derivation-step"][aria-pressed="true"]');
    active?.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
    const next = root.querySelector(`[data-walk="${direction}"]:enabled`) || root.querySelector('[data-walk]:enabled');
    next?.focus({preventScroll: true});
  }
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-walk]');
    if (button) walkStep(button);
  });
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !event.target.closest?.('[data-walk], [data-act="derivation-step"]')) return;
    if (event.target.closest('.map-screen') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    walkStep($('graph-view').querySelector(event.key === 'ArrowLeft' ? '[data-walk="previous"]' : '[data-walk="next"]'));
  });

  function selectDerivationLayout(button) {
    showTree = button.dataset.id === 'tree';
    workbench.render();
  }

  Object.assign(workbench, {returnToTactic, readingSteps, hasExploreDerivation, renderDerivation, selectDerivationLayout, selectDerivationStep, selectedContractClaim, renderContractProof, selectContractPremise});
})();
