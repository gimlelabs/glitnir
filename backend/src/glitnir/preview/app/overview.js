// Progressive navigation over the same source, evidence and graph selection as Explore.
(() => {
  'use strict';
  const workbench = window.glitnirWorkbench;
  const {$, HOST, UI, cellEntries, currentGoalTrace, declarationParts, emptyAfterGoalsHTML, esc, goalBlocksHTML, linkedPath, proofLineHTML, recorded, sourceClaimRanges, title} = workbench;
  const render = (...a) => workbench.render(...a);
  const overviewKey = data => JSON.stringify([data.file, data.sha256, linkedPath(), recorded()]);
  const lastPart = file => file?.split(/[\\/]/).pop() || '';
  const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
  const short = name => name.split('.').pop();
  const control = (action, id, label, attrs = '') =>
    `<button type="button" data-act="overview-${action}" data-id="${esc(String(id))}" ${attrs}>${label}</button>`;

  // Section identity is source order, even when two headings have the same text.
  // Never reconstruct the notebook from the limited set of nodes drawn in the SVG.
  const books = new WeakMap();
  function sectionsFor(data, model) {
    const cached = books.get(data);
    if (cached && cached.report === model.goals?.report) return cached;
    const ranges = sourceClaimRanges(data.cells,recorded());
    const saved = new Map();
    for (const item of data.project_claims || []) {
      saved.set(item.name, saved.has(item.name) ? null : item);
    }
    const lines = new Map(), headings = [];
    for (const cell of data.cells) {
      if (cell.kind === 'source') for (const [line, text] of cellEntries(cell)) lines.set(line, text);
      for (const match of (cell.markdown || '').matchAll(/^##\s+(.+)$/gm)) {
        headings.push({start:cell.start, label:match[1].replace(/\s*\{fold\}\s*$/, '')});
      }
    }
    const rows = new Map(), groups = [];
    let heading = -1, previous;
    const names = model.directoryNames.slice().sort((a,b) =>
      (ranges.get(a)?.start ?? Infinity) - (ranges.get(b)?.start ?? Infinity));
    for (const name of names) {
      const range = ranges.get(name);
      while (range && headings[heading+1]?.start <= range.start) heading++;
      const key = range ? heading : -2;
      if (key !== previous) {
        groups.push({id:groups.length, label:headings[key]?.label || (range ? 'Declarations' : 'Saved results only'),
          items:[], inputs:new Set()});
        previous = key;
      }
      const result = saved.get(name);
      const target = model.goals?.tracked.get(name);
      const evidence = model.goals?.evidence.get(name);
      const gap = evidence?.kind === 'gap';
      const tracked = target && workbench.trackedGoalLabel(model.goals,target);
      const admitted = result?.status === 'admitted';
      const checked = result?.status === 'checked';
      const status = result?.not_rechecked ? 'Earlier check' : result?.current === false ? 'Out of date'
        : !result ? 'Unchecked' : linkedPath() ? 'As recorded'
        : recorded() ? (admitted ? 'Contains sorry' : checked ? 'Saved check' : 'Needs review')
        : tracked || (gap ? 'Proof gap' : evidence?.kind === 'blocked' ? 'Blocked'
        : admitted ? 'Contains sorry' : !checked ? 'Needs review'
        : result.current === true ? 'Checked' : 'Saved check');
      const foldable = !linkedPath() && range && !result?.not_rechecked && result?.current !== false &&
        (recorded() ? checked && result.current === true : checked || evidence?.kind === 'blocked');
      const row = {name, range, status, target, gap, admitted, foldable, group:groups.at(-1), inputs:new Set(), users:new Set(),
        complete:Array.isArray(result?.uses) && !result.uses_truncated};
      rows.set(name, row);
      row.group.items.push(row);
    }
    for (const row of rows.values()) {
      const uses = saved.get(row.name)?.uses;
      if (!Array.isArray(uses)) continue;
      for (const ref of uses) {
        const input = ref?.in_notebook === true && typeof ref.module === 'string' && rows.get(ref.name);
        if (!input || input === row) { row.complete = false; continue; }
        row.inputs.add(input);
        input.users.add(row);
        if (input.group !== row.group) row.group.inputs.add(input.group.id);
      }
    }
    // A chain can use the same helper throughout. Show that premise once
    // outside the chain, and keep every other join visible.
    for (const group of groups) {
      const links = group.items.filter((row,i) => row.inputs.has(group.items[i-1]));
      group.shared = links.length < 3 ? [] : [...links[0].inputs].filter(input => input.group !== group &&
        links.every(row => row.inputs.has(input)));
    }
    const book = {rows, groups, lines, report:model.goals?.report};
    books.set(data,book);
    return book;
  }

  function sourceFor(row, lines) {
    const body = [];
    if (row.range) {
      for (let n = row.range.start; n <= row.range.end; n++) {
        if (lines.has(n)) body.push([n,lines.get(n)]);
      }
    }
    return body;
  }

  function formula(row, lines) {
    const body = sourceFor(row, lines);
    const start = body.findIndex(([,line]) => /\b(theorem|lemma|example)\b/.test(line) && !/^\s*(--|\/-)/.test(line));
    if (start < 0) return '';
    const head = declarationParts({body:body.slice(start)}).head;
    const value = head.replace(/^.*?\b(?:theorem|lemma)\s+\S+\s*/, '').replace(/^example\s*/, '').replace(/^:\s*/, '');
    return value ? `<span class="overview-math">${esc(value)}</span>` : '';
  }

  function badge(row) {
    const tone = row.status === 'Proof gap' ? 'red' : row.status === 'Checked' ? 'green'
      : ['Unchecked','Saved check','Earlier check','As recorded','Saved proof'].includes(row.status) ? 'neutral' : 'amber';
    return `<span class="overview-tag" data-tone="${tone}">${esc(row.status)}</span>`;
  }

  function tile(row, lines) {
    const gap = row.gap && row.status !== 'Proof gap' ? '<span class="overview-tag" data-tone="red">Proof gap</span>' : '';
    const warning = recorded() && row.admitted && row.status !== 'Contains sorry'
      ? '<span class="overview-tag" data-tone="amber">Contains sorry at last check</span>' : '';
    const label = `<strong>${esc(short(row.name))}</strong>${formula(row, lines)}${badge(row)}${gap}${warning}`;
    return control('claim', row.name, label, `class="overview-node" title="${esc(row.name)}" data-risk="${row.gap}" data-tracked="${!!row.target}"`);
  }

  // Fold only real, unbranched links. A split, join, changed result or proof gap
  // is a visible stop. Reveal the midpoint so any part can be reached in log steps.
  function chain(items, lines, state) {
    const parts = [], shared = items[0].group.shared;
    let hidden = [];
    for (const [i,row] of items.entries()) {
      const follows = row.inputs.has(items[i-1]);
      const linear = follows && row.complete && row.users.has(items[i+1]) && row.users.size === 1 &&
        row.inputs.size === 1 + shared.length;
      if (linear && !row.target && !row.gap && row.foldable &&
          !state.revealed.has(row.name)) {
        hidden.push(row);
        continue;
      }
      if (hidden.length === 1) parts.push({row:hidden[0], follows:true});
      if (hidden.length > 1) parts.push({hidden, follows:true});
      hidden = [];
      parts.push({row,follows});
    }
    const size = 24;
    if (state.focus?.act === 'overview-claim' && !state.focus.side) {
      const at = parts.findIndex(part => part.row?.name === state.focus.id);
      if (at >= 0) state.page = Math.floor(at / size);
    }
    const page = Math.min(state.page, Math.floor((parts.length-1)/size));
    const common = shared.length ? `<div class="overview-common">Each link also uses ${shared.map(row =>
      control('claim',row.name,esc(short(row.name)),'class="secondary"')).join('')}</div>` : '';
    return `${common}<div class="overview-chain">${parts.slice(page*size,(page+1)*size).map((part,i) => {
      const arrow = i && part.follows ? '<span aria-hidden="true">→</span>' : '';
      if (part.row) return arrow + tile(part.row, lines);
      const middle = part.hidden[Math.floor(part.hidden.length/2)];
      return arrow + control('fold', middle.name, '+' + part.hidden.length, `class="overview-fold" aria-label="Reveal ${esc(middle.name)} among ${count(part.hidden.length,"claim")}"`);
    }).join('')}</div>${pageControls(parts.length,page,size)}`;
  }


  function sectionCard(group, lines, state) {
    const {items, id, label} = group;
    const gaps = items.filter(row => row.gap);
    // An admission can be inherited. Show the checked status without blaming a local proof.
    const admitted = items.filter(row => row.admitted && (recorded() || row.status === 'Contains sorry'));
    const targets = items.filter(row => row.target);
    const peek = state.peek === id;
    const sample = targets.at(-1) || items.at(-1);
    const info = [count(items.length,'claim')];
    if (targets.length) info.push(count(targets.length,'goal'));
    if (gaps.length) info.push(count(gaps.length,'gap'));
    if (admitted.length) info.push(admitted.length + ' with sorry at last check');
    const caption = `<small>Section ${String(id+1).padStart(2,'0')}</small>
      <strong>${esc(label)}</strong>${peek ? '' : formula(sample, lines)}<span>${info.join(' · ')}</span>`;
    const expand = control('peek', id, peek ? '−' : '+',
      `class="overview-toggle" aria-expanded="${peek}" aria-label="${peek ? 'Collapse' : 'Expand'} ${esc(label)}"`);
    const highlights = new Set([...gaps, ...admitted.slice(0,1), ...targets, items[0], items.at(-1)].slice(0,6));
    const visible = items.filter(row => highlights.has(row));
    return `<article class="overview-section" data-risk="${!!gaps.length}" data-card="${id}">
      ${control('section',id,caption,'class="overview-caption"')}${expand}
      ${peek ? `<div class="overview-peek">${visible.map(row => tile(row, lines)).join('')}
        ${control('section',id,'See ' + count(items.length,'claim') + ' →')}</div>` : ''}</article>`;
  }

  // Group by dependency depth. Dense or cyclic graphs keep their links as text.
  function pageControls(length,page,size) {
    const total = Math.ceil(length/size);
    return total <= 1 ? '' : `<div class="overview-pages">
      ${control('page',page-1,'Previous', page ? '' : 'disabled')}${page+1} / ${total}
      ${control('page',page+1,'Next', page+1 < total ? '' : 'disabled')}</div>`;
  }

  function network(all, state, draw) {
    const size = 24;
    const page = Math.max(0,Math.min(state.page, Math.ceil(all.length/size)-1));
    const cards = all.slice(page*size,(page+1)*size);
    const levels = new Map(), pending = new Set(cards.map(card => card.id));
    const columns = [];
    while (pending.size && columns.length < 4) {
      const next = cards.filter(card => pending.has(card.id) && [...card.inputs].every(id => levels.has(id)));
      if (!next.length) break;
      for (const card of next) { levels.set(card.id,columns.length); pending.delete(card.id); }
      columns.push(next);
    }
    const grid = pending.size || cards.length > 10 || columns.length <= 1;
    const pieces = cards.map(card => {
      const inputs = [...card.inputs];
      const uses = inputs.map(id => all[id].label);
      return `<div class="overview-wrap" data-from="${grid ? '' : inputs.join(' ')}">${draw(card)}
        ${uses.length ? `<small>Uses ${esc(uses.slice(0,3).join(', '))}</small>` : ''}
        ${uses.length > 3 ? `<details><summary>${uses.length-3} more</summary>${esc(uses.slice(3).join(', '))}</details>` : ''}</div>`;
    });
    if (grid) return `<div class="overview-grid">${pieces.join('')}</div>${pageControls(all.length,page,size)}`;
    return `<div class="overview-network"><svg aria-hidden="true"><defs><marker id="overview-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10Z"/></marker></defs></svg>
      ${columns.map(column => `<div>${column.map(card => pieces[cards.indexOf(card)]).join('')}</div>`).join('')}</div>`;
  }

  function projectCards(project,state) {
    const cards = project.rows.map((row,id) => ({id,label:row.file,inputs:new Set()}));
    for (const [from,to] of project.links) cards[to].inputs.add(from);
    return network(cards,state,({id}) => {
      const row = project.rows[id];
      const total = row.checked + row.review + row.stale + row.unverified;
      const note = row.state === 'missing' ? 'No saved check' : row.state === 'unreadable' ? 'Unavailable'
        : [count(total,'claim'),row.review && row.review + ' to review',row.stale && row.stale + ' out of date',
          row.unverified && row.unverified + ' unverified'].filter(Boolean).join(' · ');
      const active = row.file === project.active;
      const label = `<small>${active ? 'Current notebook' : 'Lean source'}</small><strong>${esc(lastPart(row.file))}</strong>
        <span>${esc(row.file)}</span><span>${esc(note)}</span>`;
      return control('file',id,label,`class="overview-caption" data-card="${id}" aria-current="${active}"`);
    });
  }

  function notebookDetails({rows}, goals) {
    const first = goals?.report.gaps.find(item => rows.get(item.name)?.gap);
    const lead = first ? `<h3>Proof gap</h3><p><strong>${esc(first.name)}</strong> blocks ${count(first.count,'goal')}.</p>
      ${control('claim',first.name,'Inspect proof →','class="primary"')}` : '';
    const tracked = goals?.report.goals.map(item => {
      const row = rows.get(item.name);
      return row ? control('claim',row.name,`<strong>${esc(short(row.name))}</strong>${badge(row)}`,'class="overview-target"')
        : `<p>${esc(item.name)} · Missing</p>`;
    }).join('');
    if (!tracked) return '<h3>Explore this notebook</h3><p>Open a section to follow its lemmas. Use + to preview a section here.</p><p>Choose a theorem to read its proof or inspect its dependencies.</p>';
    return `${lead}<h4>Tracked goals · ${goals.tracked.size}</h4>${tracked}
      ${goals.report.incomplete ? '<p>Incomplete check</p>' : ''}
      ${goals.report.limited ? '<p>Some paths could not be ranked.</p>' : ''}`;
  }

  function proofPanel(row, lines, state) {
    const body = sourceFor(row, lines);
    if (!body.length) return '<p>No matching declaration in this source.</p>';
    const trace = !linkedPath() && (recorded() ? HOST?.recordedTrace?.(UI.data.sha256, row.name) : currentGoalTrace());
    const nodes = trace ? workbench.readingSteps(trace.nodes.filter(node =>
      node.declaration === row.name && node.range.start.line >= row.range.start && node.range.end.line <= row.range.end)) : [];
    // Keep branch markers and empty calc wrappers in the full Derivation only.
    const tactics = nodes.filter(node => node.kind !== 'Lean.cdot' &&
      (node.kind !== 'Lean.calcSteps' || node.before.length || node.after.length))
      .sort((a,b) => a.start-b.start);
    const index = Math.max(0,tactics.findIndex(node => String(node.id) === state.step && trace.id === state.trace));
    const selected = tactics[index];
    const options = tactics.map((node,i) => {
      const text = node.text.trim().split('\n')[0];
      return `<option value="${Number(node.id)}"${node === selected ? ' selected' : ''}>${i+1} · L${node.range.start.line} · ${esc(text.length > 72 ? text.slice(0,71)+'…' : text)}</option>`;
    }).join('');
    const code = proofLineHTML(body);
    const listing = body.map(([n],i) => {
      const active = selected && n >= selected.range.start.line && n <= selected.range.end.line;
      return `<div class="overview-line${active ? ' selected' : ''}"><button tabindex="${i ? -1 : 0}" data-act="source-lines" data-start="${n}" data-end="${n}" aria-label="Open source line ${n}">${n}</button><code>${code[i]}</code></div>`;
    }).join('');
    const transition = selected ? `<div class="overview-transition">
      <section><h4>Before</h4>${goalBlocksHTML(selected.before,'No goals recorded')}</section>
      <section><h4>After</h4>${goalBlocksHTML(selected.after,recorded() ? 'No goals recorded' : emptyAfterGoalsHTML(trace.status))}</section></div>` : '';
    const warning = trace?.status === 'partial' ? '<p class="warn-text">Lean reported errors. Some steps may be missing.</p>' : '';
    const pickerTag = 'select';
    const steps = selected ? `<div class="overview-steps"><h4>Recorded steps · ${tactics.length}</h4>${warning}
      <div class="overview-picker">
        ${control('previous','','Previous',index === 0 ? 'disabled' : '')}
        <${pickerTag} aria-label="Recorded tactic" data-act="overview-step" data-trace="${esc(trace.id)}">${options}</${pickerTag}>
        ${control('next','','Next',index+1 === tactics.length ? 'disabled' : '')}
      </div>${transition}</div>` : recorded() ? '<p class="muted">No matching steps saved. Read the proof in Source.</p>' : '';
    return `<div class="overview-proof">${listing}</div>${steps}`;
  }


  function proofOverviewHTML(data, model, node) {
    const state = UI.overview;
    const book = sectionsFor(data, model);
    const {rows, groups, lines} = book;
    const item = rows.get(state.name);
    const group = item?.group || groups[state.group];
    if (item && state.direct) {
      state.direct = false;
      state.revealed.add(item.name);
      state.trail.push(
        {name:null,group:null,page:Math.floor(group.id/24),back:{act:'overview-section',id:String(group.id),side:false}},
        {name:null,group:group.id,page:0,back:{act:'overview-claim',id:item.name,side:false}},
      );
    }
    const project = state.project && state.scan;
    const file = lastPart(data.file) || title();
    const path = [];
    if (state.trail.length) path.push(control('back','','←','class="secondary" aria-label="Go back" title="Back (Esc)"'));
    if (HOST?.projectHealth && !linkedPath() && !recorded() && data.preview.project?.kind === 'lake') {
      const root = state.scan?.name || lastPart(data.preview.project.root) || 'Project';
      path.push(project ? esc(root) : control('project','',state.loading ? 'Reading project…' : esc(root),state.loading ? 'disabled' : ''));
    }
    if (!project) path.push(group ? control('home','',esc(file)) : esc(file));
    if (group && !project) path.push(item ? control('section',group.id,esc(group.label)) : esc(group.label));
    if (item && !project) path.push(esc(short(item.name)));
    let heading, summary, content, detail;
    if (project) {
      heading = project.name;
      summary = count(project.rows.length,'file') + ' · Saved results';
      content = projectCards(project,state);
      detail = '<h3>Project files</h3><p>Choose another file to open its notebook in VS Code.</p>' +
        (project.partial ? '<p class="warn-text">Some files or links are missing.</p>' : '') +
        control('project','','Refresh project','class="secondary"');
    } else if (item) {
      heading = item.name;
      summary = item.range ? 'Lines ' + item.range.start + '–' + item.range.end : 'Saved result';
      content = proofPanel(item, lines, state);
      detail = (item.gap && !item.target ? badge(item) : '') + workbench.graphDetailHTML(node,model,false)
        + (workbench.proofLinks?.(item.name) || '');
    } else {
      const items = group?.items || [...rows.values()];
      heading = group?.label || 'Notebook sections';
      summary = [!group && count(groups.length,'section'),count(items.length,'claim'),
        !recorded() && count(items.filter(row => row.target).length,'tracked goal')].filter(Boolean).join(' · ');
      content = group ? chain(items, lines, state) :
        network(groups,state,g => sectionCard(g,lines,state));
      detail = notebookDetails(book,model.goals);
    }
    const guide = item && !project ? 'Select a line number to open Source.' :
      'Arrows show saved dependencies. Some links may be missing.' + (group && !project ? ' Select + to unfold a chain.' : '');
    return `<div class="overview-map">
      <nav aria-label="Exploration path">${path.join('<span aria-hidden="true">›</span>')}</nav>
      ${state.error ? `<p role="alert">${esc(state.error)}</p>` : ''}
      <div class="proof-graph-layout"><div class="overview-stage">
        <header><h2 tabindex="-1">${esc(heading)}</h2><p>${esc(summary)}</p></header>
        <div class="overview-body">${content}</div><footer>${guide}</footer>
      </div><aside class="proof-graph-detail overview-detail" id="graph-detail" aria-live="polite">${detail}</aside></div>
    </div>`;
  }

  function focusKey(button) {
    return button?.dataset?.act && {act:button.dataset.act,id:button.dataset.id,graphId:button.dataset.graphId,
      line:button.dataset.start, side:!!button.closest('aside')};
  }

  function show(state, focus) {
    state.focus = focus;
    UI.graphSelected = state.name ? 'local:' + state.name : state.origin;
    workbench.renderProofGraph();
    if (state.name) workbench.onProofSelected?.(state.name);
  }

  function startOverview() {
    workbench.leaveImpact(true);
    UI.graphGoals = UI.graphBranches = UI.graphFocused = false;
    UI.overview = {key:overviewKey(UI.data), origin:UI.graphSelected, trail:[], page:0, revealed:new Set()};
  }

  function openRecordedProof(name) {
    if (!recorded() || UI.data.preview.mode !== 'project') return false;
    startOverview();
    Object.assign(UI.overview,{name,direct:true});
    Object.assign(UI,{mode:'graph',readingMode:false,exploreContract:false,exploreDerivation:false,graphSelected:'local:'+name});
    render();
    // The graph is still hidden during setupOverview when arriving from the notebook.
    const heading = $('graph-view').querySelector('.overview-stage h2');
    heading?.focus({preventScroll:true});
    heading?.scrollIntoView?.({block:'nearest'});
    return true;
  }

  async function overviewAction(button) {
    const {act, id, graphId} = button.dataset;
    if (act === 'graph-overview') {
      if (UI.overview) return;
      startOverview();
      show(UI.overview, 'heading');
      return;
    }
    const state = UI.overview;
    if (!state) return;
    const save = () => {
      if (state.trail.length >= 64) state.trail.shift();
      const {project, group, name, page, step, trace} = state;
      const back = button.closest('.graph-search') ? 'search' : focusKey(button);
      state.trail.push({project,group,name,page,step,trace,back});
      Object.assign(state,{project:false, group:null, name:null, page:0, step:null});
    };
    state.error = '';
    switch (act) {
      case 'overview-back': {
        const last = state.trail.pop();
        if (!last) return;
        Object.assign(state,last);
        show(state,last.back);
        return;
      }
      case 'overview-project': {
        if (state.loading) return;
        state.loading = true;
        const level = state.trail.length;
        render();
        try {
          const result = await HOST.projectHealth({action:'overview'});
          if (state !== UI.overview || level !== state.trail.length) return;
          if (!result) throw new Error('Open the Lake project folder in VS Code to explore its files.');
          if (!state.project) save();
          state.scan = result;
          state.project = true;
        } catch (error) { state.error = error.message; }
        finally { state.loading = false; }
        if (state !== UI.overview) return;
        break;
      }
      case 'overview-file':
        if (state.scan.rows[+id].file !== state.scan.active) {
          try { await HOST.projectHealth({action:'preview',token:state.scan.token,id:+id}); }
          catch (error) { state.error = error.message; if (state === UI.overview) render(); }
          return;
        }
        // The current notebook can be revisited without opening another editor.
        save();
        break;
      case 'overview-home': save(); break;
      case 'overview-section': save(); state.group = +id; break;
      case 'graph-select':
      case 'overview-claim': save(); state.name = graphId ? graphId.slice(6) : id; break;
      case 'overview-page': state.page = +id; break;
      case 'overview-peek':
        state.peek = state.peek === +id ? null : +id;
        show(state,focusKey(button));
        return;
      case 'overview-fold':
        state.revealed.add(id);
        show(state,{...focusKey(button), act:'overview-claim'});
        return;
      case 'overview-previous':
      case 'overview-next': {
        const picker = button.closest('.overview-picker').querySelector('select');
        picker.selectedIndex += act === 'overview-next' ? 1 : -1;
        picker.dispatchEvent(new Event('change',{bubbles:true}));
        return;
      }
      default: return;
    }
    show(state,'heading');
  }

  function connectors(network) {
    const svg = network.querySelector('svg');
    svg.querySelectorAll('path[data-edge]').forEach(edge => edge.remove());
    const rect = network.getBoundingClientRect();
    const cards = new Map([...network.querySelectorAll('[data-card]')].map(card =>
      [card.dataset.card,card.getBoundingClientRect()]));
    for (const wrap of network.querySelectorAll('[data-from]')) {
      const end = cards.get(wrap.querySelector('[data-card]').dataset.card);
      for (const id of wrap.dataset.from.split(' ').filter(Boolean)) {
        const start = cards.get(id);
        if (!start || start.right >= end.left) continue;
        const x = start.right-rect.left, y = (start.top+start.bottom)/2-rect.top;
        const u = end.left-rect.left, v = (end.top+end.bottom)/2-rect.top;
        const mid = (x+u)/2;
        const path = document.createElementNS(svg.namespaceURI,'path');
        path.setAttribute('d',`M${x} ${y} C${mid} ${y},${mid} ${v},${u} ${v}`);
        path.setAttribute('data-edge','');
        path.setAttribute('marker-end','url(#overview-arrow)');
        svg.append(path);
      }
    }
  }

  let observer;
  function setupOverview(root, active) {
    observer?.disconnect();
    const area = root.querySelector('.overview-map');
    if (!area) return;
    const net = area.querySelector('.overview-network');
    if (net && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => connectors(net));
      observer.observe(net);
      for (const card of net.querySelectorAll('[data-card]')) observer.observe(card);
    }
    const state = UI.overview;
    area.onchange = event => {
      const picker = event.target;
      if (picker.dataset.act !== 'overview-step') return;
      state.step = picker.value;
      state.trace = picker.dataset.trace;
      show(state,focusKey(picker));
    };
    area.onkeydown = event => {
      if (event.target.dataset.act === 'source-lines' && ['ArrowDown','ArrowUp'].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const line = event.target.closest('.overview-line');
        const next = event.key === 'ArrowUp' ? line.previousElementSibling : line.nextElementSibling;
        next?.querySelector('button').focus();
      }
      if (event.key === 'Escape' && state.trail.length) {
        event.preventDefault();
        event.stopPropagation();
        area.querySelector('[data-act="overview-back"]').click();
      }
    };
    area.onfocusin = event => {
      if (event.target.dataset.act !== 'source-lines') return;
      area.querySelector('.overview-line button[tabindex="0"]').tabIndex = -1;
      event.target.tabIndex = 0;
    };
    const focus = state.focus || (active?.closest?.('.overview-map') && (active.matches('h2') ? 'heading' : focusKey(active)));
    if (!focus) return;
    const element = focus === 'search' ? $('graph-view').querySelector('.graph-search input') :
      [...area.querySelectorAll('[data-act]')].find(button => {
        const key = focusKey(button);
        return key.act === focus.act && key.id === focus.id && key.graphId === focus.graphId && key.side === focus.side && key.line === focus.line;
      }) || area.querySelector('h2');
    element.focus({preventScroll:true});
    if (state.focus) element.scrollIntoView?.({block:'nearest'});
    state.focus = null;
  }

  Object.assign(workbench, {overviewAction, openRecordedProof, proofOverviewHTML, overviewKey, setupOverview});
})();
