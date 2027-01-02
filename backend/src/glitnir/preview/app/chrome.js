// The workbench's chrome, keyboard shortcuts and interaction; it loads the page.
(() => {
  'use strict';
  const workbench = window.glitnirWorkbench;
  const {$, API, HOST, LABEL, UI, assetPath, breakableName, cancelCheck, cancelGoals, cancelInspection, centreMap, syncMapScreen, toggleMapScreen,
    cancelView, cellView, checkBusy, checkProject, checking, claim, claimLabel, claims, closeDiagram, collapseGraph,
    currencyNoted, currencyText, decisionAction, diagramAction, editGoalSource, esc, expandGraph, fetch, heldRendering, helpHTML, images,
    graphNode, hasExploreDerivation, inlineHTML, inspectGoals, inspectProject, inspecting, inspection, leanOff, linkedPath, load, loadImage,
    markLiveChanges, namespaceScopes, openNotebook, openSource, projectCheckHTML, projectResolutionHTML,
    leaveImpact, projectAction, proofGraphHTML, proofProgressHTML, proofSections, readingFolds, recorded, reduced, renderDiagramDialog, renderDoc, renderInspector,
    renderProofGraph, renderSource, renderTrail, requestedCut, restoreDiagramUI, revealSection, runEvidence, saveDiagramUI, sourceViewHTML, sourceClaimRanges,
    selectGoalStep, selectedContractClaim, showNotebookAt, statusOf, title, toneOf, typesetMath, walkthroughMessage, walkthroughUnchecked, when, withheldBannerHTML} = workbench;
  const MAX_EXPORT_SOURCE_CHARACTERS = 1_000_000;
  const MAX_EXPORT_SOURCE_LINES = 20_000;
  let helpTimer;
  function hideHelp() {
    clearTimeout(helpTimer);
    document.querySelectorAll('.help-tooltip').forEach(tip => { tip.hidden = true; });
  }
  function showHelp(help) {
    hideHelp();
    const button = help.querySelector('.help-icon'), tip = help.querySelector('.help-tooltip');
    tip.hidden = false;
    const rect = button.getBoundingClientRect();
    tip.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - tip.offsetWidth - 12))}px`;
    tip.style.top = `${Math.max(12, rect.bottom + tip.offsetHeight + 8 < window.innerHeight ? rect.bottom + 6 : rect.top - tip.offsetHeight - 6)}px`;
  }
  document.addEventListener('focusin', event => {
    const help = event.target.closest('.context-help');
    if (help) showHelp(help);
  });
  document.addEventListener('focusout', event => {
    const help = event.target.closest('.context-help');
    if (help && !help.contains(event.relatedTarget) && !help.matches(':hover')) hideHelp();
  });
  document.addEventListener('mouseover', event => {
    const help = event.target.closest('.context-help');
    if (help) clearTimeout(helpTimer);
    if (help && !help.contains(event.relatedTarget)) showHelp(help);
  });
  document.addEventListener('mouseout', event => {
    const help = event.target.closest('.context-help');
    if (help && !help.contains(event.relatedTarget) && !help.contains(document.activeElement)) helpTimer = setTimeout(hideHelp, 200);
  });
  document.addEventListener('scroll', hideHelp, true);
  window.addEventListener('resize', hideHelp);
  $('claim-graph-shortcut').innerHTML = '<button type="button" class="ghost" data-act="open-claim-graph">View claim graph</button>'
    + helpHTML('claim-graph', 'About the claim graph', 'Open the graph in Explore. Select a statement to see its dependencies.');
  // ----- chrome -----------------------------------------------------------------------
  function renderConnection() {
    for (const shortcut of document.querySelectorAll('[data-act="open-claim-graph"]')) {
      shortcut.disabled = heldRendering();
      shortcut.title = shortcut.disabled ? 'Available when the notebook reconnects.' : '';
    }
    $('conn').dataset.state = UI.connected ? 'up' : 'down';
    $('conn-text').textContent = UI.connected ? 'Connected' : 'Reconnecting…';
    $('connection-detail').textContent = UI.connected ? 'Connected to the local notebook server' : 'Server not reachable · retrying';
    const liveStatus = $('live-status');
    const inDetails = liveStatus.hasAttribute('data-freshness') && !$('run-activity').hidden;
    liveStatus.hidden = !liveStatus.textContent || inDetails;
    $('freshness-detail').hidden = !inDetails;
    $('freshness-detail').textContent = inDetails ? liveStatus.textContent : '';
    $('status-summary').setAttribute('aria-label', `Notebook status: ${[$('conn-text').textContent, $('proof-availability').hidden ? '' : $('proof-availability').textContent, $('subline').textContent, $('live-status').textContent].filter(Boolean).join(' · ')}. Show details`);
    $('status-summary').title = [
      $('connection-detail').textContent,
      $('file-state').title,
      $('lean-unsupported').hidden ? $('subline').textContent : $('lean-unsupported-text').textContent,
      $('live-status').textContent,
    ].filter(Boolean).join('\n');
  }

  // Git is an on-demand host observation, independent of notebook check records.
  let gitLoading = false;
  let gitSnapshot = null;
  let gitReadAt = '';
  let gitDiffLoading = false;
  let gitGeneration = 0;

  function renderGitHistory() {
    const panel = $('git-history');
    panel.hidden = !HOST?.gitHistory;
    if (panel.hidden) return;
    panel.innerHTML = '<div class="history-heading"><h3>Git history</h3><button type="button" class="secondary" data-act="git-refresh"'
      + (gitLoading ? ' disabled' : '') + '>Refresh</button></div>';
    if (gitLoading) { panel.innerHTML += '<p role="status">Loading Git history…</p>'; return; }
    if (!gitSnapshot) { panel.innerHTML += '<p class="small muted">Open History to read this file\'s local Git history.</p>'; return; }
    if (gitSnapshot.state !== 'repository') {
      panel.innerHTML += `<p role="status">${esc(gitSnapshot.reason)}</p><p class="small muted">Source hashes and notebook activity work without Git.</p>`;
      return;
    }
    const d = gitSnapshot;
    const states = {clean: 'No uncommitted changes to this file', modified: 'Unstaged changes to this file', staged: 'Staged changes to this file', staged_and_modified: 'Staged and unstaged changes to this file', conflicted: 'Unresolved conflicts in this file', untracked: 'This file is not tracked by Git', ignored: 'This file is ignored by Git', filtered: 'This file uses a Git content filter; change status is unavailable without running it'};
    panel.innerHTML += `<p class="git-location">${d.branch ? `Branch <b>${esc(d.branch)}</b>` : 'Detached HEAD'} · ${d.head ? `Commit <code title="${esc(d.head)}">${esc(d.head.slice(0, 8))}</code>` : 'No commits yet'}</p>`
      + `<p>${esc(states[d.fileState] || 'File state unavailable')}.</p>`
      + `<p class="small muted">Read at ${esc(gitReadAt)}. Refresh to update. Commits shown affect this file at its current path; earlier names are not followed. Diffs compare each commit with its first parent.</p>`
      + (d.commits.length ? '<ol class="git-commits">' + d.commits.map(c => `<li><button type="button" class="git-commit" data-act="git-diff" data-sha="${esc(c.sha)}" aria-label="View diff: ${esc(c.subject)}"><code>${esc(c.sha.slice(0, 8))}</code> ${esc(c.subject)}</button><div class="small muted">${esc(c.author)} · ${esc(new Date(c.date).toLocaleString())}</div></li>`).join('') + '</ol>' : '<p class="small muted">No commits for this file at its current path.</p>')
      + (d.more ? '<p class="small muted">Showing the 30 most recent commits. Older commits are available in your Git client.</p>' : '')
      + '<div id="git-diff" tabindex="0" hidden></div>';
  }

  async function loadGitHistory(restoreFocus = false) {
    if (!HOST?.gitHistory || gitLoading) return;
    const generation = ++gitGeneration;
    gitLoading = true;
    renderGitHistory();
    try { gitSnapshot = await HOST.gitHistory(); gitReadAt = new Date().toLocaleTimeString(); }
    catch (error) { gitSnapshot = {state: 'unavailable', reason: String(error.message || error)}; }
    finally {
      if (generation === gitGeneration) {
        gitLoading = false;
        renderGitHistory();
        if (restoreFocus && $('history').open && (document.activeElement === document.body || $('git-history').contains(document.activeElement))) $('git-history').querySelector('[data-act="git-refresh"]').focus();
      }
    }
  }

  async function showGitDiff(sha) {
    if (gitLoading || gitDiffLoading || !gitSnapshot?.commits?.some(c => c.sha === sha)) return;
    const generation = gitGeneration;
    const target = $('git-diff');
    gitDiffLoading = true;
    target.hidden = false;
    target.innerHTML = '<p role="status">Loading commit diff…</p>';
    target.focus({preventScroll: true});
    target.scrollIntoView({block: 'nearest'});
    try {
      const diff = await HOST.gitDiff(sha);
      if (generation !== gitGeneration) return;
      target.innerHTML = `<h4>Commit ${esc(sha.slice(0, 8))}</h4><p class="small muted">Historical changes to this file; your checkout is unchanged.</p><pre class="git-diff-text">${esc(diff || 'No textual changes for this file in this commit.')}</pre>`;
    } catch (error) {
      if (generation === gitGeneration) target.innerHTML = `<p role="status">${esc(error.message || error)}</p>`;
    } finally { gitDiffLoading = false; }
  }

  $('history').addEventListener('toggle', () => {
    if ($('history').open) { $('notebook-view-options').open = true; void loadGitHistory(); }
  });
  function sizeActionsMenu() {
    if (!$('notebook-view-options').open) return;
    const panel = $('notebook-view-options').querySelector('.view-options-panel');
    panel.style.maxHeight = `${Math.max(0, window.innerHeight - panel.getBoundingClientRect().top - 12)}px`;
  }
  $('notebook-view-options').addEventListener('toggle', sizeActionsMenu);
  window.addEventListener('resize', sizeActionsMenu);
  renderGitHistory();

  let outlineOwner = null, outlineCollapsed = new Set(), outlineWidth = 260;
  let outlineSelection = null, revealOutline = false;
  const sidebarHandle = $('outline-resize');
  function saveOutlineLayout() {
    const value = {width: outlineWidth, collapsed: [...outlineCollapsed].slice(0, 2000)};
    try {
      if (window.glitnirHost) window.glitnirHost.saveNotebookLayout?.(outlineOwner, value);
      else localStorage.setItem('glitnir.outline.' + outlineOwner, JSON.stringify(value));
    } catch { /* Preferences are optional. */ }
  }
  function applyOutlineWidth() {
    const available = $('workspace').clientWidth || window.innerWidth;
    const max = Math.max(200, Math.min(480, Math.floor(available * .32)));
    const width = Math.min(max, Math.max(200, outlineWidth));
    $('workspace').style.setProperty('--outline-width', width + 'px');
    sidebarHandle.setAttribute('aria-valuemax', String(max));
    sidebarHandle.setAttribute('aria-valuenow', String(width));
  }
  function readOutlineLayout() {
    const key = JSON.stringify([UI.data.source_path || UI.data.preview?.project?.root || '', UI.data.file, linkedPath() || '']);
    if (outlineOwner !== key) {
      outlineOwner = key; outlineCollapsed = new Set(); outlineWidth = 260; outlineSelection = UI.outlineTarget || UI.selected || '';
      try {
        const value = window.glitnirHost ? window.glitnirHost.readNotebookLayout?.(key) : JSON.parse(localStorage.getItem('glitnir.outline.' + key) || 'null');
        if (Number.isFinite(value?.width)) outlineWidth = Math.max(200, Math.min(480, value.width));
        if (Array.isArray(value?.collapsed)) outlineCollapsed = new Set(value.collapsed.slice(0, 2000).filter(v => typeof v === 'string' && v.length < 4096));
      } catch { /* Ignore unreadable preferences. */ }
    }
    applyOutlineWidth();
  }
  $('outline').addEventListener('click', event => {
    const toggle = event.target.closest('[data-outline-toggle]');
    if (!toggle) return;
    const key = toggle.dataset.outlineKey;
    if (outlineCollapsed.has(key)) outlineCollapsed.delete(key); else outlineCollapsed.add(key);
    saveOutlineLayout(); renderOutline();
  });
  function resizeOutline(width, persist = true) {
    const max = Number(sidebarHandle.getAttribute('aria-valuemax'));
    outlineWidth = Math.max(200, Math.min(max, width)); applyOutlineWidth();
    if (persist) saveOutlineLayout();
  }
  let sidebarDrag = null;
  sidebarHandle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    sidebarDrag = {id: event.pointerId, x: event.clientX, width: Number(sidebarHandle.getAttribute('aria-valuenow'))};
    sidebarHandle.setPointerCapture?.(event.pointerId); sidebarHandle.focus({preventScroll: true}); event.preventDefault();
  });
  sidebarHandle.addEventListener('pointermove', event => {
    if (sidebarDrag?.id === event.pointerId) resizeOutline(sidebarDrag.width + event.clientX - sidebarDrag.x, false);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) sidebarHandle.addEventListener(type, () => {if (sidebarDrag) saveOutlineLayout(); sidebarDrag = null;});
  sidebarHandle.addEventListener('keydown', event => {
    const width = Number(sidebarHandle.getAttribute('aria-valuenow'));
    const next = {ArrowLeft: width - 20, ArrowRight: width + 20, Home: 200, End: Number(sidebarHandle.getAttribute('aria-valuemax'))}[event.key];
    if (next === undefined) return;
    event.preventDefault(); event.stopPropagation(); resizeOutline(next);
  });
  sidebarHandle.addEventListener('dblclick', () => resizeOutline(260));
  window.addEventListener('resize', applyOutlineWidth);

  let claimNavigationOwner = null;
  function filterClaims() {
    const query = $('claim-search').value.trim().toLocaleLowerCase();
    let matched = 0;
    const buttons = [...$('chips-row').querySelectorAll('button')];
    for (const button of buttons) {
      button.hidden = !`${button.dataset.id} ${button.textContent}`.toLocaleLowerCase().includes(query);
      if (!button.hidden) matched++;
    }
    const status = matched ? `${matched} of ${buttons.length} claims` : 'No claims match.';
    if ($('claim-search-status').textContent !== status) $('claim-search-status').textContent = status;
  }
  function renderClaimNavigation(cs) {
    const nav = $('claim-navigation'), list = $('chips-row');
    const active = document.activeElement, hadFocus = nav.contains(active);
    const key = JSON.stringify([UI.data.source_path || UI.data.preview?.project?.root || '', UI.data.file, linkedPath() || '']);
    const compact = cs.length > 8, summary = $('claim-navigation-summary');
    const focused = list.contains(active) ? active.dataset.id : null;
    const scroll = list.scrollTop;
    const changed = claimNavigationOwner !== key;
    if (changed) {
      claimNavigationOwner = key;
      $('claim-search').value = '';
      nav.open = false;
    }
    if (nav.dataset.compact !== String(compact)) {
      nav.dataset.compact = String(compact);
      nav.open = !compact;
    }
    nav.hidden = !cs.length;
    summary.hidden = !compact;
    const label = `Find a claim · ${cs.length} claims`;
    if (summary.textContent !== label) summary.textContent = label;
    $('claim-search-controls').hidden = !compact;
    if (!compact) {nav.open = true; $('claim-search').value = '';}
    const html = cs.map(c => `<button type="button" data-act="goto" data-id="${esc(c.name)}" aria-current="${c.name === UI.selected}"><span class="dot" data-tone="${toneOf(c)}"></span> ${esc(claimLabel(c))}</button>`).join('');
    if (list.innerHTML !== html) list.innerHTML = html;
    filterClaims();
    list.scrollTop = changed ? 0 : scroll;
    if (hadFocus) {
      const buttons = [...list.querySelectorAll('button')].filter(b => !b.hidden);
      let target = active;
      if (nav.hidden) target = document.querySelector(`[data-mode="${UI.mode}"]`);
      else if (compact && !nav.open) target = summary;
      else if (focused) target = buttons.find(b => b.dataset.id === focused) || (compact ? $('claim-search') : buttons[0]);
      else if (!compact && (active === $('claim-search') || active === summary)) target = buttons[0];
      if (target !== document.activeElement) target?.focus({preventScroll: true});
    }
  }
  $('claim-search').addEventListener('input', () => {filterClaims(); $('chips-row').scrollTop = 0;});
  window.addEventListener('resize', () => {
    if (window.matchMedia('(min-width:1121px)').matches && $('claim-navigation').contains(document.activeElement)) {
      const current = UI.mode === 'doc' && $('outline').querySelector('[aria-current="true"]');
      (current && !current.closest('[hidden]') ? current : document.querySelector(`[data-mode="${UI.mode}"]`))?.focus({preventScroll: true});
    }
  });
  $('claim-navigation').addEventListener('toggle', () => {
    if ($('claim-navigation').open && $('claim-navigation').dataset.compact === 'true') $('claim-search').focus({preventScroll: true});
  });
  $('claim-navigation').addEventListener('keydown', event => {
    if (event.key === 'Escape' && $('claim-navigation').open && $('claim-navigation').dataset.compact === 'true') {
      event.preventDefault(); event.stopPropagation();
      $('claim-navigation').open = false;
      $('claim-navigation-summary').focus({preventScroll: true});
    } else if (event.key === 'Enter' && event.target === $('claim-search')) {
      event.preventDefault();
      [...$('chips-row').querySelectorAll('button')].find(b => !b.hidden)?.click();
    }
  });

  function filterOutline() {
    const query = $('outline-query').value.trim().toLowerCase();
    for (const item of [...$('outline').querySelectorAll('li')].reverse()) {
      const button = item.querySelector(':scope > button[data-act]');
      const match = (button.textContent + ' ' + button.title).toLowerCase().includes(query);
      item.hidden = !match && !item.querySelector('li:not([hidden])');
      const children = item.querySelector(':scope > ol');
      if (children && query) {
        children.hidden = false;
        item.querySelector('.outline-toggle').hidden = true;
      }
    }
  }
  $('outline-query').oninput = () => $('outline-query').value ? filterOutline() : renderOutline();
  function renderOutline() {
    readOutlineLayout();
    const outline = $('outline'), rail = outline.closest('.rail');
    const scroll = rail.scrollTop;
    const focused = outline.contains(document.activeElement) ? {...document.activeElement.dataset} : null;
    const roots = [], stack = [{level: 1, children: roots}], declarations = [];
    const kinds = new Set(['definition', 'lemma', 'proposition', 'theorem', 'corollary', 'algorithm', 'appendix']);
    for (const [index, el] of [...$('doc').querySelectorAll('[id^="notebook-heading-"],.cell[data-claim],.definition,.context-card,.source-context')].entries()) {
      if (el.matches('[id^="notebook-heading-"]')) {
        const level = Number(el.tagName.slice(1));
        while (stack.length > 1 && stack.at(-1).level >= level) stack.pop();
        const label = (el.dataset.heading || el.textContent).replace(/\s+\{fold\}\s*$/, '').trim();
        el.tabIndex = -1;
        const prefix = /^(Definition|Lemma|Proposition|Theorem|Corollary|Setup)\b/i.exec(label)?.[1].toLowerCase();
        const entry = {id: el.id, label, kind: prefix || 'section', section: true, children: []};
        stack.at(-1).children.push(entry); stack.push({level, children: entry.children});
        continue;
      }
      if (el.closest('.cell[data-claim]') && !el.matches('.cell[data-claim]')) continue;
      const kindLabel = el.querySelector('.def-kind')?.textContent.trim() || '';
      const claimName = el.dataset.claim;
      const c = claimName ? claim(claimName) : null;
      const short = el.querySelector('.card-header dfn code')?.textContent.trim();
      const namespace = el.querySelector('.def-namespace code')?.textContent.trim();
      const name = claimName || [namespace, short].filter(Boolean).join('.');
      let kind = /theorem/i.test(kindLabel) ? 'theorem' : /lemma/i.test(kindLabel) ? 'lemma' : /example/i.test(kindLabel) ? 'example' : /assumption/i.test(kindLabel) ? 'assumption' : 'definition';
      let label = c ? (c.project ? claimLabel(c) : c.name) : short;
      if (!el.matches('.definition,.cell[data-claim]')) {
        const code = el.querySelector('pre')?.textContent.trim() || '';
        if (el.matches('details.source-context')) label = el.querySelector('summary')?.firstChild?.textContent.trim();
        else if (el.matches('.source-context') && /^(namespace|section|open|variable|universe|set_option)\b/.test(code)) label = code.split('\n')[0];
        else if (el.matches('.context-card') && !['Note', 'Additional notebook content'].includes(kindLabel)) label = kindLabel;
        else continue;
        kind = 'setup';
      }
      if (!label) label = kindLabel || 'Example';
      const start = el.querySelector('.source-link')?.dataset.start;
      const cell = el.closest('.cellwrap')?.dataset.index || '0';
      if (!el.id) el.id = `notebook-entry-${cell}-${start || index}`;
      el.tabIndex = -1;
      const entry = {id: el.id, label, name, kind, c, children: []};
      stack.at(-1).children.push(entry); declarations.push(entry);
    }
    for (const node of UI.data.walkthrough?.nodes || []) {
      if (!node?.claim || !kinds.has(node.kind)) continue;
      const exact = declarations.filter(e => e.name === node.claim);
      const matches = exact.length ? exact : declarations.filter(e => e.name?.endsWith('.' + node.claim));
      if (matches.length === 1) {
        const entry = matches[0];
        entry.mappedKinds ||= new Set(); entry.mappedKinds.add(node.kind);
      }
    }
    for (const entry of declarations) if (entry.mappedKinds?.size === 1) entry.kind = [...entry.mappedKinds][0];
    const selection = UI.outlineTarget || UI.selected || '';
    const reveal = revealOutline || selection !== outlineSelection;
    outlineSelection = selection; revealOutline = false;
    const prepareAll = entries => {
      let contains = false;
      for (const entry of entries) {
        entry.key = entry.id + '|' + entry.label;
        const childCurrent = prepareAll(entry.children);
        const current = UI.outlineTarget ? UI.outlineTarget === entry.id : entry.c && UI.selected === entry.c.name;
        if (reveal && (current || childCurrent)) outlineCollapsed.delete(entry.key);
        contains ||= Boolean(current || childCurrent);
      }
      return contains;
    };
    prepareAll(roots);
    const html = entries => entries.map(entry => {
      const saved = entry.c, current = UI.outlineTarget ? UI.outlineTarget === entry.id : saved && UI.selected === saved.name;
      const action = saved ? `data-act="goto" data-id="${esc(saved.name)}"` : `data-act="scroll" data-id="${esc(entry.id)}"`;
      const kind = entry.kind[0].toUpperCase() + entry.kind.slice(1);
      const content = entry.section ? inlineHTML(entry.label) : `<span class="o-kind" title="Declaration kind: ${esc(kind)}">${esc(kind)}</span><span class="o-name${saved ? ' o-claim' : ''}">${breakableName(entry.label)}</span>`;
      const dot = saved ? `<span class="dot" data-tone="${toneOf(saved)}" title="${esc(statusOf(saved).label)}${saved.project && currencyNoted(saved.project) ? ' · ' + esc(currencyText(saved.project)) : ''}"></span>` : '';
      const folded = outlineCollapsed.has(entry.key), childrenId = 'outline-children-' + entry.id;
      const toggle = entry.children.length ? `<button type="button" class="outline-toggle" data-outline-toggle="${esc(entry.id)}" data-outline-key="${esc(entry.key)}" aria-label="${folded ? 'Expand' : 'Fold'} ${esc(entry.label)}" aria-expanded="${!folded}" aria-controls="${esc(childrenId)}">${folded ? '▸' : '▾'}</button>` : '';
      return `<li class="${entry.children.length ? 'outline-branch ' : ''}${entry.section ? 'outline-section' : 'outline-declaration'}" data-outline-kind="${entry.kind}">${toggle}<button type="button" ${action} aria-current="${Boolean(current)}" title="${esc(entry.name || entry.label)}">${content}${dot}</button>${entry.children.length ? `<ol id="${esc(childrenId)}"${folded ? ' hidden' : ''}>${html(entry.children)}</ol>` : ''}</li>`;
    }).join('');
    outline.innerHTML = html(roots);
    filterOutline();
    const previews = new Map();
    for (const entry of declarations) {
      if (!entry.name) continue;
      const statement = $(entry.id)?.querySelector('.claim-statement');
      if (!statement) continue;
      const preview = statement.cloneNode(true);
      for (const math of preview.querySelectorAll('.katex-html')) math.remove();
      previews.set(entry.name, entry.name + ' · ' + preview.textContent.trim().slice(0, 360));
    }
    for (const link of $('doc').querySelectorAll('[data-act="goto"]')) {
      if (previews.has(link.dataset.id)) link.title = previews.get(link.dataset.id);
    }
    // Keep the shared cache's full root set, including on standalone chrome updates.
    typesetMath($('doc'), $('insp'), $('title'), outline, $('graph-view'));
    if (focused) [...outline.querySelectorAll('button')].find(b => focused.outlineToggle ? b.dataset.outlineToggle === focused.outlineToggle : b.dataset.act === focused.act && b.dataset.id === focused.id)?.focus({preventScroll: true});
    rail.scrollTop = scroll;
    if (reveal) {
      const current = outline.querySelector('button[aria-current="true"]');
      if (current) {
        const item = current.getBoundingClientRect(), bounds = rail.getBoundingClientRect();
        if (item.top < bounds.top) rail.scrollTop += item.top - bounds.top;
        else if (item.bottom > bounds.bottom) rail.scrollTop += item.bottom - bounds.bottom;
      }
    }
  }

  const LEAN_JOB_LABELS = new Map([
    ['check', 'Checking saved file'],
    ['proof', 'Recording proof goals'],
    ['view', 'Rendering notebook diagrams'],
    ['evidence', 'Running evidence'],
    ['decision', 'Preparing a proposed proof'],
    ['candidate', 'Checking a proposed proof'],
  ]);
  let stoppingLeanJob;
  async function stopSharedLeanJob(id) {
    if (!id || stoppingLeanJob === id) return;
    stoppingLeanJob = id;
    render();
    const cancelled = await HOST.stopLeanJob(id).catch(() => false);
    if (!cancelled && stoppingLeanJob === id) {
      stoppingLeanJob = null;
      render();
    }
    void load();
  }
  function toggleLeanJobs(open) {
    $('lean-jobs-drawer').hidden = !open;
    $('lean-jobs').setAttribute('aria-expanded', String(open));
    if (open) void refreshLeanJobs();
  }

  let leanJobsRequest = false, renderedJobs;
  async function refreshLeanJobs() {
    if (!HOST?.listLeanJobs || leanJobsRequest) return;
    leanJobsRequest = true;
    try {
      const {jobs, incomplete} = await HOST.listLeanJobs();
      const count = jobs.length;
      const title = jobs.some(job => job.canReview) ? 'Jobs' : 'Lean jobs';
      $('lean-jobs').textContent = count ? `${title} · ${count}` : title;
      $('lean-jobs-drawer').setAttribute('aria-label', title + ' in this window');
      $('lean-job-rows').setAttribute('aria-label', title === 'Jobs' ? 'Lean jobs and notebook requests' : 'Running and waiting Lean jobs');
      const status = $('lean-jobs-status');
      const message = incomplete ? 'Some previews could not report their jobs.'
        : count ? '' : 'No running or waiting Lean jobs in this window.';
      if (status.textContent !== message) status.textContent = message;
      status.hidden = !message;
      const rows = $('lean-job-rows');
      const html = jobs.map(job => `<li><div class="lean-job-label">${esc(job.label)}<small>${esc(job.file)}</small></div><span>${esc(job.state)}</span>
        ${job.canReview ? `<button type="button" class="secondary" data-act="notebook-request" data-id="${esc(job.id)}">View request</button>` : ''}
        ${job.canStop ? `<button type="button" class="secondary" data-act="lean-row-stop" data-id="${esc(job.id)}" aria-label="Stop ${esc(job.label)} in ${esc(job.file)}">Stop</button>` : ''}</li>`).join('');
      if (renderedJobs !== html) {
        const focused = rows.contains(document.activeElement) ? document.activeElement.dataset.id : null;
        rows.innerHTML = html;
        renderedJobs = html;
        if (focused) ([...rows.querySelectorAll('button')].find(button => button.dataset.id === focused) || $('lean-jobs')).focus({preventScroll: true});
      }
      rows.hidden = !count;
    } catch {
      $('lean-jobs').textContent = 'Lean jobs';
      $('lean-job-rows').hidden = true;
      $('lean-jobs-status').hidden = false;
      $('lean-jobs-status').textContent = 'Could not read Lean jobs.';
    } finally {
      leanJobsRequest = false;
    }
  }

  async function stopListedLeanJob(button) {
    if (button.disabled) return;
    button.disabled = true;
    await HOST.stopLeanJob(button.dataset.id).catch(() => false);
    button.disabled = false;
    void refreshLeanJobs();
    void load();
  }

  let renderedInspectionHTML;
  function renderProjectDetails() {
    const dialog = $('project-details-dialog');
    if (!dialog.open) return;
    if ($('inspect-project').hidden) { dialog.close(); return; }
    const inspected = inspection();
    const running = inspecting();
    const dependencyList = projectResolutionHTML(inspected?.resolution);
    const toolchain = UI.data.preview.project.toolchain;
    const error = UI.inspectionError?.sha256 === UI.data.sha256 ? UI.inspectionError.message : '';
    const problem = error ? `<p>${esc(error)}</p>` : '';
    const html = running ? '<p>Inspecting the saved Lake project…</p>' + problem
      : error ? problem
      : inspected?.status === 'resolved'
        ? `<div class="inspection-summary"><strong>Project setup ready</strong>${toolchain ? `<span>Toolchain <code>${esc(toolchain)}</code></span>` : ''}
          ${inspected.resolution?.kind === 'prepared_local' && !dependencyList ? '<span>No local dependencies listed</span>' : ''}
          <p>To verify the proofs, run <strong>Check</strong>.</p></div>${dependencyList}`
        : `<p>${esc(inspected?.message || 'Project details are unavailable for this version of the notebook.')}</p>`;
    if (html !== renderedInspectionHTML) {
      $('project-inspection').innerHTML = html;
      renderedInspectionHTML = html;
    }
    const stop = $('project-details-stop');
    const canStop = inspected?.status === 'running';
    if (!canStop && document.activeElement === stop) $('project-details-close').focus({preventScroll: true});
    stop.hidden = !canStop;
  }

  function exploreCheckNotice(check, sourceSha) {
    if (check.cancelled) return 'Check cancelled';
    if (check.status !== 'checked_snapshot') return check.message || 'Check unavailable';
    if (check.save_error) return check.save_error;
    if (check.source_sha256 !== sourceSha) return 'The saved source has changed since this check.';
    return $('project-check').querySelector('[role=status]')?.textContent || '';
  }

  let renderedCheckHTML;
  function renderChrome() {
    const d = UI.data, cs = claims();
    document.title = `${title()} · Glitnir`;
    $('title').innerHTML = inlineHTML(title());
    $('file-name').textContent = d.file;
    $('file-path-tooltip').textContent = d.source_path || d.file;
    $('file-name').setAttribute('aria-description', d.source_path || d.file);
    const linked = Boolean(linkedPath());
    $('location').textContent = linked ? `Linked from ${UI.main?.file || 'the notebook'} · read-only` : '';
    $('location').hidden = !linked;
    renderTrail();
    $('file-state').textContent = `Source hash: ${d.sha256.slice(0, 8)}`;
    $('file-state').title = `Source hash: ${d.sha256}\nSHA-256 of the displayed saved source (not a Git commit)`;
    const count = key => cs.filter(c => c.status === key).length;
    const stat = (n, tone, text) => `<span class="stat"><span class="dot"${tone ? ` data-tone="${tone}"` : ''}></span>${n} ${esc(text)}</span>`;
    const group = (label, items) => items.length ? `<span class="status-group" role="group" aria-label="${label}"><strong>${label}</strong> ${items.join(' ')}</span>` : '';
    const project = d.preview?.mode === 'project';
    const outOfDate = cs.filter(c => c.project && c.project.current === false).length;
    const uncompared = cs.filter(c => c.project && c.project.current === null && !c.project.input_verification_message).length;
    const affected = cs.filter(c => c.project?.current === null && c.project.input_verification_message);
    const unverified = d.preview?.freshness?.status === 'checking' ? 0 : affected.length;
    const lakeBuild = unverified && affected.every(c => c.project.lake_build_unverified === true);
    const inputLabel = lakeBuild ? 'Lake build not verified' : 'unverified';
    const notRechecked = cs.filter(c => c.project?.not_rechecked).length;
    const covered = project && requestedCut(d.project_withheld) ? d.project_withheld.through_line : null;
    const checkedScope = cs.filter(c => !c.project?.not_rechecked);
    const lastCheck = [...new Set(checkedScope.map(c => c.status))].map(k => {
      const {tone, label} = statusOf({status: k, project: true});
      return stat(checkedScope.filter(c => c.status === k).length, tone, label.toLowerCase());
    });
    if (covered) lastCheck.push(`<span class="stat project-covered">through line ${esc(covered)}</span>`);
    if (notRechecked) lastCheck.push(stat(notRechecked, 'muted', 'not rechecked'));
    const inputVerification = [outOfDate && stat(outOfDate, 'amber', 'out of date'),
      uncompared && stat(uncompared, '', 'not compared'), unverified && (unverified === cs.length
        ? `<span class="stat">${inputLabel}</span>`
        : stat(unverified, '', 'unverified'))].filter(Boolean);
    const results = walkthroughUnchecked() ? '' : project
      ? [group('Last check', lastCheck), group('Current inputs', inputVerification)].filter(Boolean).join(' ')
      : [['checked', 'green'], ['refuted', 'red'], ['conditional', 'amber'], ['stale', 'amber'], ['open', ''], ['failed', 'red'], ['unknown', 'amber']]
        .filter(([k]) => count(k)).map(([k, t]) => stat(count(k), t, LABEL[k].toLowerCase())).join(' ');
    $('subline').innerHTML = (results || (project && !walkthroughUnchecked() && !d.preview.check && !d.checking.length ? '<span class="stat">No check results</span>' : '')) + (d.checking.length ? ` <span class="stat checking-badge">Checking ${d.checking.length}</span>` : '');
    if (project && unverified && unverified === cs.length && cs.every(c => c.status === 'checked')
        && !notRechecked && !covered && !walkthroughUnchecked() && !d.checking.length
        && d.preview.freshness?.status !== 'checking' && d.preview.check?.status !== 'running') {
      $('subline').innerHTML = `<span class="stat">${unverified} kernel checked at last check · ${lakeBuild ? 'Lake build not verified' : 'current inputs unverified'}</span>`;
    }
    $('input-verification-detail').hidden = !project || walkthroughUnchecked() || !inputVerification.length;
    // The same environment comparison applies to every affected claim.
    const reason = $('input-verification-reason');
    reason.textContent = unverified ? affected[0].project.input_verification_message +
      (lakeBuild ? ' Check uses existing builds. Rebuild changed imports first.' : '') : '';
    reason.hidden = !reason.textContent || $('input-verification-detail').hidden;
    const stale = cs.filter(c => c.status === 'stale' && !checking(c.name) && c.record);
    $('banner').hidden = !stale.length;
    $('banner-text').textContent = `${stale.length} result${stale.length > 1 ? 's' : ''} no longer match${stale.length > 1 ? '' : 'es'} the file: ${stale.map(c => c.name).join(', ')}.`;
    const problem = d.error ? `The notebook could not be read: ${d.error}` : d.metadata_error ? `The check records could not be read, so no result is shown: ${d.metadata_error}` : UI.notice;
    $('load-error').hidden = !problem;
    $('load-error').textContent = problem || '';
    // A linked notebook is checked in its own preview, never from this one.
    const lakeProject = project && d.preview.project?.kind === 'lake';
    if ($('project-health')) $('project-health').hidden = !lakeProject || linked || recorded() || !!d.walkthrough;
    $('inspect-project').hidden = !lakeProject || linked || recorded() || leanOff();
    $('inspect-project').disabled = checkBusy() && !inspecting();
    // One banner for a project Glitnir does not check; never on a static page.
    const unsupported = leanOff() || walkthroughUnchecked();
    $('lean-unsupported').hidden = !unsupported;
    $('proof-availability').textContent = walkthroughUnchecked() ? 'Not checked' : 'Checking unavailable';
    $('proof-availability').hidden = !unsupported;
    // The message already names any lean-toolchain read error: shown verbatim.
    $('lean-unsupported-text').textContent = unsupported ? walkthroughMessage() || d.preview.lean?.message || '' : '';
    const checkButton = $('check-project');
    checkButton.hidden = !project || linked || recorded() || unsupported;
    checkButton.disabled = checkBusy();
    checkButton.title = 'Save and check ' + d.file + ' only';
    const check = d.preview?.check;
    const checkingNow = !linked && project && check?.status === 'running';
    if (!linked && (UI.checkRequested || checkingNow)) {
      UI.dismissedCheckSha = null;
      checkButton.setAttribute('aria-busy', 'true');
      checkButton.setAttribute('aria-label', 'Checking…');
    } else if (checkButton.hasAttribute('aria-busy')) {
      checkButton.removeAttribute('aria-busy');
      checkButton.removeAttribute('aria-label');
    }
    const checkDismissed = check?.status === 'checked_snapshot' && check.source_sha256 === UI.dismissedCheckSha;
    $('project-check').hidden = !project || linked || walkthroughUnchecked() || !check || checkDismissed;
    // A dismissed result must leave the saved warning visible in the notebook.
    const warning = $('doc').querySelector(':scope > .withheld-error');
    const sameFailure = check?.status === 'checked_snapshot' && check.source_sha256 === d.sha256 &&
      !d.project_withheld?.stale && !!check.withheld && !requestedCut(check.withheld) &&
      check.withheld.from_line === d.project_withheld?.from_line && check.withheld.message === d.project_withheld?.message;
    if (warning) warning.hidden = sameFailure && !$('project-check').hidden;
    const checkHTML = project ? projectCheckHTML(check, d.sha256, true) : '';
    if (checkHTML !== renderedCheckHTML) {
      $('project-check').innerHTML = checkHTML;
      renderedCheckHTML = checkHTML;
    }
    // Explore hides the long snapshot panel. Keep refusals, cancellation
    // and incomplete results visible without pushing the graph off screen.
    const notice = $('explore-check-notice');
    const terminal = !linked && !recorded() && !checkingNow && !UI.checkRequested && !checkDismissed && check;
    const feedback = problem || (terminal ? exploreCheckNotice(check, d.sha256) : '');
    notice.hidden = UI.mode !== 'graph' || !feedback;
    if (notice.textContent !== feedback) notice.textContent = feedback;
    const activity = $('run-activity');
    if (checkingNow) activity.append($('project-check'));
    else $('load-error').parentElement.insertBefore($('project-check'), $('load-error'));
    const proofRun = ['running', 'saving'].includes(UI.goals?.trace?.status) || UI.goals?.trace?.freshness?.status === 'checking' ? UI.goals : null;
    const showProof = !linked && proofRun;
    $('proof-run-activity').innerHTML = showProof ? proofProgressHTML(proofRun) : '';
    const showImpact = UI.impactProgress &&
      (UI.mode !== 'graph' || !$('graph-view').querySelector('.impact-running'));
    $('impact-run-activity').innerHTML = showImpact ? workbench.impactProgressHTML(UI.impactProgress) : '';
    const holder = d.lean_job;
    if (stoppingLeanJob !== holder?.id) stoppingLeanJob = null;
    const shownLocally = holder?.same_process && (
      (holder.kind === 'proof' && showProof)
      || (holder.kind === 'check' && checkingNow && check.message !== 'Waiting for another Lean run to finish.')
    );
    const showHolder = holder && !shownLocally && !(holder.impact_recheck && UI.impactProgress);
    const holderStatus = $('shared-lean-activity');
    const stopShared = $('stop-shared-lean-job');
    const canStop = showHolder && HOST?.stopLeanJob && holder.can_stop && holder.id;
    const stopping = canStop && stoppingLeanJob === holder.id;
    stopShared.hidden = !canStop || stopping;
    stopShared.dataset.id = canStop ? holder.id : '';
    stopShared.setAttribute('aria-label', `Stop Lean job for ${holder?.file || 'this notebook'}`);
    $('lean-jobs').hidden = !HOST?.listLeanJobs;
    const holderLabel = holder?.kind === 'view' && typeof holder.detail === 'string' && holder.detail
      ? `Rendering ${holder.detail}` : LEAN_JOB_LABELS.get(holder?.kind) || 'Lean is running';
    const holderText = showHolder ? [
      holderLabel,
      typeof holder.file === 'string' && holder.file,
      holder.same_process === false && 'Started elsewhere',
      stopping ? 'Stopping…' : !canStop && 'No stop control here',
    ].filter(Boolean).join(' · ') : '';
    if (holderStatus.textContent !== holderText) {
      holderStatus.textContent = holderText;
      $('shared-lean-announcement').textContent = holderText;
    }
    activity.hidden = !checkingNow && !showProof && !showImpact && !showHolder;
    renderProjectDetails();
    if (project) {
      const env = d.preview.project;
      const where = `${env.kind === 'lake' ? 'Project: ' + env.root : 'Loose Lean file'}. ${env.toolchain ? 'Declared toolchain: ' + env.toolchain : 'No toolchain declared.'}`;
      const unavailable = d.preview.check && !['running', 'checked_snapshot'].includes(d.preview.check.status);
      const attention = [
        outOfDate ? `${outOfDate} saved result${outOfDate > 1 ? 's are' : ' is'} out of date.` : '',
        d.project_withheld && !covered && !sameFailure && !check?.cancelled ? 'Checking stopped before the end of the file.' : '',
        unavailable && !check.cancelled ? 'The last check could not run.' : '',
        // Plain text: the banner sets textContent, so nothing here is markup.
        typeof d.records_error === 'string' ? d.records_error : '',
      ].filter(Boolean);
      $('banner').classList.toggle('quiet', !attention.length);
      // Saved results shown as recorded: nothing here checks or compares them.
      $('banner').classList.toggle('recorded', recorded());
      $('banner').dataset.state = recorded() ? 'recorded' : '';
      if (recorded()) $('project-check').hidden = true;
      const notice = linked ? `Read-only view of ${d.file} with its own saved results${d.preview.linked?.compared === false ? ', not compared with this project’s environment because it belongs to another Lake project' : ''}. Nothing is checked, run or drawn for it here; open it in its own preview to check it.` : unsupported ? '' : d.preview.notice;
      // A check through one claim is deliberate: said, not flagged.
      const scope = covered ? `The last check covered lines 1–${covered} only.` : '';
      $('project-context').textContent = [notice, where].filter(Boolean).join(' ');
      const fallback = d.preview.notice?.match(/The file is shown as source.*$/)?.[0] || '';
      $('banner-text').textContent = [...attention, scope, linked || recorded() ? notice : fallback].filter(Boolean).join(' ');
      $('banner').hidden = !$('banner-text').textContent;
    } else { $('project-context').textContent = ''; $('banner').classList.remove('quiet', 'recorded'); $('banner').dataset.state = ''; }
    $('export-goals').hidden = linked || !workbench.currentGoalTrace()?.nodes.length;
    $('export-goals').disabled = Boolean(UI.exporting);
    $('export-html').disabled = linked || Boolean(UI.exporting);
    $('export-html').title = linked ? `Go back to ${UI.main?.file || 'the notebook'} to export it` : '';
    $('preview-footer').textContent = project ? 'Checks are explicit and describe a captured saved file and its dependencies. Results are shown separately from source.' : 'Statuses describe saved files checked by sandboxed Lean.';
    const revisions = d.revisions || [];
    const effect = h => (h.made_stale || []).length ? `Made stale: ${h.made_stale.join(', ')}` : h.prose_only ? 'Prose only · nothing went stale' : 'No checked result went stale';
    $('notebook-activity').innerHTML = '<h3>Notebook activity</h3><div class="small muted">Saved activity from the notebook\'s metadata file. These records summarize changes; they do not contain restorable source versions. Saves in VS Code are not added to this log.</div>'
      + (d.unrecorded_change ? '<p class="small warn-text">The saved source differs from the last activity record.</p>' : '')
      + (revisions.length
        ? [...revisions].reverse().map(h => `<div class="rev"><b>r${esc(h.rev)}</b><span>${esc(h.label)} <span class="muted">${when(h.time)}</span></span><span class="effect" data-hit="${(h.made_stale || []).length > 0}">${esc(effect(h))}</span></div>`).join('')
        : '<p class="small muted">No recorded notebook activity.</p>');
    renderOutline();
    renderClaimNavigation(cs);
    document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === UI.mode)));
    $('doc').hidden = UI.mode !== 'doc';
    $('source').hidden = UI.mode !== 'source';
    $('reading-view').hidden = UI.mode === 'graph' || UI.mode === 'review';
    workbench.renderReview?.(project && !linked && !recorded());
    $('graph-view').hidden = UI.mode !== 'graph';
    const exploreTabs = $('explore-tabs');
    exploreTabs.hidden = UI.mode !== 'graph' || !hasExploreDerivation();
    const current = UI.exploreContract ? 'explore-contract' : UI.exploreDerivation ? 'explore-derivation' : 'explore-graph';
    const contractTab = exploreTabs.querySelector('[data-act="explore-contract"]');
    const hideContract = !selectedContractClaim();
    if (hideContract && document.activeElement === contractTab && !exploreTabs.hidden) {
      exploreTabs.querySelector('[data-act="explore-graph"]').focus({preventScroll: true});
    }
    contractTab.hidden = hideContract;
    for (const button of exploreTabs.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.act === current));
    }
    const notebookView = UI.mode === 'doc';
    document.body.dataset.view = UI.mode;
    const reading = notebookView && UI.readingMode === true;
    $('reading-tools').hidden = !notebookView;
    $('reading-mode').setAttribute('aria-pressed', String(reading));
    $('reading-mode').textContent = reading ? 'Exit reading mode' : 'Reading mode';
    $('workspace').classList.toggle('reading-mode', reading);
    $('workspace').classList.toggle('focused-view', !notebookView || reading);
    if (visits.key !== readingNotebookKey()) {
      visits = {key: readingNotebookKey(), items: [], index: -1};
      if ($('outline-query').value) { $('outline-query').value = ''; renderOutline(); }
    }
    if (visits.sha !== d.sha256) {
      const index = visits.index;
      const known = new Set([...cs.map(c => c.name), ...sourceClaimRanges(d.cells).keys()]);
      visits.items = visits.items.filter((name, i) => {
        if (!known.has(name) && i <= index) visits.index--;
        return known.has(name);
      });
      visits.sha = d.sha256;
    }
    $('claim-back').disabled = visits.index <= 0;
    $('claim-forward').disabled = visits.index >= visits.items.length - 1;
    document.querySelector('.rail').hidden = !notebookView || reading;
    document.querySelector('.inspector').hidden = !notebookView || reading || !UI.panel;
    $('workspace').classList.toggle('no-panel', !UI.panel);
    $('panel-show').hidden = !notebookView || reading || UI.panel;
    const graphAvailable = Boolean(cs.length || sourceClaimRanges(d.cells).size);
    $('claim-graph-shortcut').hidden = !graphAvailable;
    $('claim-graph-mobile').hidden = !notebookView || !graphAvailable;
    renderConnection();
  }

  // Depth counts collapsible ancestors, not Markdown heading numbers. Keep the
  // chosen default for new saved sections, with individual folds overriding it.
  const readingDepths = new Map();
  const readingNotebookKey = () => JSON.stringify([UI.data.source_path || UI.data.preview?.project?.root || '', UI.data.file, linkedPath() || '']);
  const readingSections = () => [...$('doc').querySelectorAll('details.proof-section')];
  function renderReadingDepth() {
    const control = $('reading-depth'), sections = readingSections();
    control.hidden = UI.mode !== 'doc' || heldRendering() || !sections.length;
    if (control.hidden) return;
    const max = Math.max(...sections.map(section => Number(section.dataset.sectionDepth)));
    if (control.dataset.maxDepth !== String(max)) {
      const focused = control.contains(document.activeElement) ? document.activeElement.dataset.readingDepth : null;
      control.dataset.maxDepth = String(max);
      control.innerHTML = '<span>Show through</span>' + Array.from({length: max}, (_, i) =>
        `<button type="button" class="secondary" data-reading-depth="${i + 1}" aria-controls="doc">Level ${i + 1}${i === 0 ? ' · Overview' : ''}</button>`).join('')
        + '<button type="button" class="secondary" data-reading-depth="all" aria-controls="doc">All levels</button><span class="small muted" id="reading-depth-state"></span>';
      if (focused) (control.querySelector(`[data-reading-depth="${focused}"]`) || control.querySelector('button')).focus({preventScroll: true});
    }
    let matched = false;
    for (const button of control.querySelectorAll('[data-reading-depth]')) {
      const depth = button.dataset.readingDepth === 'all' ? Infinity : Number(button.dataset.readingDepth);
      const selected = sections.every(section => section.open === (Number(section.dataset.sectionDepth) < depth));
      button.setAttribute('aria-pressed', String(selected));
      matched ||= selected;
    }
    $('reading-depth-state').textContent = matched ? '' : 'Custom depth';
  }
  $('reading-depth').addEventListener('click', event => {
    const button = event.target.closest('[data-reading-depth]');
    if (!button || heldRendering()) return;
    const depth = button.dataset.readingDepth === 'all' ? Infinity : Number(button.dataset.readingDepth);
    readingDepths.set($('doc').dataset.readingNotebook, depth);
    for (const section of readingSections()) section.open = Number(section.dataset.sectionDepth) < depth;
    saveReadingFolds();
    renderReadingDepth();
  });
  let readingDepthUpdate = null;
  $('doc').addEventListener('toggle', event => {
    if (!event.target.matches('details.proof-section') || readingDepthUpdate !== null) return;
    // Bulk expansion and refresh queue a native toggle for every section.
    readingDepthUpdate = setTimeout(() => { readingDepthUpdate = null; renderReadingDepth(); }, 0);
  }, true);

  // Source-based identities survive line shifts; occurrences distinguish
  // identical declarations in different scopes. No source is interpreted here.
  function readingDetails() {
    const counts = new Map();
    return [$('doc'), $('insp'), $('diagram-dialog'), $('graph-view')].filter(Boolean).flatMap(root => [...root.querySelectorAll('details[data-fold-key]')].map(fold => {
      const identity = JSON.stringify([root.id, root.id === 'doc' ? root.dataset.readingNotebook : '', fold.dataset.foldKey]);
      const occurrence = counts.get(identity) || 0;
      counts.set(identity, occurrence + 1);
      return {fold, key: JSON.stringify([identity, occurrence])};
    }));
  }
  // Save synchronously before replacing nodes: native toggle events can arrive
  // after a refresh. Remember closed folds too, even when their default is open.
  function saveReadingFolds() {
    let focus = null;
    for (const {fold, key} of readingDetails()) {
      readingFolds.set(key, fold.open);
      if (document.activeElement === fold.querySelector('summary')) focus = key;
    }
    return focus;
  }
  function restoreReadingFolds(focus) {
    for (const {fold, key} of readingDetails()) {
      if (readingFolds.has(key)) fold.open = readingFolds.get(key);
      else if (fold.matches('#doc details.proof-section')) fold.open = Number(fold.dataset.sectionDepth) < (readingDepths.get($('doc').dataset.readingNotebook) ?? 1);
      if (key === focus) fold.querySelector('summary').focus({preventScroll: true});
    }
  }

  function render({openClaimGraph = false, openExplore = false, inspectorOnly = false} = {}) {
    if (!UI.data) return;
    workbench.syncAtlasLocation?.(UI.data);
    const diagramUI = saveDiagramUI();
    const helpFocus = document.activeElement?.dataset.helpKey;
    const helpOpen = helpFocus && !$(helpFocus)?.hidden;
    const openHelpKey = document.querySelector('.help-tooltip:not([hidden])')?.id;
    const readingFocusId = UI.mode === 'doc' && (document.activeElement?.matches('.cell[data-claim]') || /^notebook-(entry|heading)-/.test(document.activeElement?.id || '')) ? document.activeElement.id : null;
    const documentFocus = UI.mode === 'doc' && document.activeElement?.classList.contains('document-target');
    const graphNotesFocus = document.activeElement?.matches('.proof-graph-notes > summary');
    const foldFocus = saveReadingFolds();
    const linkSelector = '.source-link,.source-edit,.source-inspect,.notebook-reference,.atlas-link,.external-link,img[data-act="image-expand"]';
    const linkFocus = $('doc').contains(document.activeElement) && document.activeElement.matches(linkSelector) ? {index: [...$('doc').querySelectorAll(linkSelector)].indexOf(document.activeElement), sha: document.activeElement.dataset.sha, href: document.activeElement.getAttribute('href')} : null;
    const sourceControl = UI.mode === 'source' && document.activeElement?.matches('#source [data-act]') ? {...document.activeElement.dataset} : null;
    const sourceFocus = UI.mode === 'source' && document.activeElement?.hasAttribute('data-source-line') ? document.activeElement.id : null;
    const activeGraphControl = UI.mode === 'graph' ? document.activeElement?.closest?.('#graph-view [data-act]') : null;
    const graphRelation = activeGraphControl?.closest('[data-relation]')?.dataset.relation;
    const graphFocus = activeGraphControl ? { ...activeGraphControl.dataset, directory: !!activeGraphControl.closest('.claim-directory'), value: activeGraphControl.value} : null;
    const inspectorFocus = UI.mode === 'graph' && document.activeElement?.closest('#graph-detail');
    const graphHeading = UI.mode === 'graph' && document.activeElement?.matches('#graph-detail h3');
    const graphLink = UI.mode === 'graph' && document.activeElement?.matches('#graph-detail a[href]') ? document.activeElement.getAttribute('href') : null;
    const graphCanvas = $('graph-view').querySelector('.proof-graph-canvas');
    const graphScroll = graphCanvas ? {left: graphCanvas.scrollLeft, top: graphCanvas.scrollTop, sha: UI.data.sha256, scope: graphCanvas.dataset.scope, impact: $('graph-view').dataset.impact, selected: graphCanvas.querySelector('.chosen')?.dataset.graphId} : null;
    const graphDetail = $('graph-detail');
    const detailScroll = graphDetail ? {left: graphDetail.scrollLeft, top: graphDetail.scrollTop} : null;
    const atlasActive = UI.mode === 'graph' && $('graph-view').contains(document.activeElement) ? document.activeElement : null;
    const atlasFocus = atlasActive ? {controlRegion: ['.atlas-flow', '.atlas-route-controls', '.atlas-visit-history', '.atlas-overview', '.atlas-details', '.atlas-content'].find(selector => atlasActive.closest(selector)), search: atlasActive.id === 'atlas-query', selection: atlasActive.id === 'atlas-query' ? [atlasActive.selectionStart, atlasActive.selectionEnd, atlasActive.selectionDirection] : null,
      summary: atlasActive.matches('.atlas-details > summary') ? '.atlas-details > summary' : atlasActive.matches('.atlas-permalink') ? '.atlas-permalink' : null,
      region: atlasActive.closest('.atlas-compare') ? '.atlas-compare' : atlasActive.closest('.atlas-matches') ? '.atlas-matches' : null, href: atlasActive.getAttribute('href'), heading: atlasActive.id === 'atlas-selected', action: atlasActive.dataset.atlas, value: atlasActive.dataset.value, route: atlasActive.hasAttribute('data-atlas-route'), source: atlasActive.dataset.atlasSource} : null;
    const activityFocus = document.activeElement?.closest('#run-activity')?.querySelector(':focus')?.dataset.act;
    const scroll = $('insp').scrollTop;
    const goalControls = '.goal-section [data-act]';
    const active = document.activeElement;
    const goalFocus = $('insp').contains(active) && active.matches(goalControls) ? active.dataset.act : null;
    const tacticStates = new Map([...$('insp').querySelectorAll('.goal-full-tactic')].map(el => [el.dataset.tacticKey, {left: el.scrollLeft, top: el.scrollTop, focused: document.activeElement === el}]));
    const results = $('insp').querySelector('.goal-results');
    const resultFocus = results?.contains(document.activeElement);
    const resultsState = results ? {key: results.dataset.goalKey, top: results.scrollTop, left: results.scrollLeft, focused: document.activeElement === results} : null;
    if (UI.mode !== 'graph') leaveImpact();
    if (!inspectorOnly && !heldRendering()) {
      if (UI.mode === 'doc') {
        $('doc').dataset.readingNotebook = readingNotebookKey();
        renderDoc();
        $('doc').dataset.sourceHash = UI.data.sha256;
      }
      else if (UI.mode === 'source') renderSource();
      else if (UI.mode === 'graph') renderProofGraph({openClaimGraph, openExplore});
    }
    renderInspector();
    if (!inspectorOnly) renderChrome();
    syncMapScreen();
    renderDiagramDialog();
    restoreReadingFolds(foldFocus);
    renderReadingDepth();
    if (graphNotesFocus && UI.mode === 'graph' && !$('graph-view').querySelector('.proof-graph-notes')) {
      ($('graph-view').querySelector('.graph-search input, [data-act="graph-detail-picker"]') || document.querySelector('[data-mode="graph"]')).focus({preventScroll: true});
    }
    if (UI.mode === 'doc' && UI.documentLine?.sha === UI.data.sha256) {
      const target = documentTarget(UI.documentLine.line);
      if (target) { target.classList.add('document-target'); target.tabIndex = -1; if (documentFocus) target.focus({preventScroll: true}); }
    }
    if (readingFocusId) $(readingFocusId)?.focus({preventScroll: true});
    if (sourceFocus) $(sourceFocus)?.focus({preventScroll: true});
    if (!active.isConnected && sourceControl?.sha === UI.data.sha256) {
      const control = [...$('source').querySelectorAll('[data-act]')].find(el => el.dataset.act === sourceControl.act && el.dataset.line === sourceControl.line);
      control?.focus({preventScroll: true});
    }
    if (atlasFocus && UI.mode === 'graph') {
      const controls = [...$('graph-view').querySelectorAll((atlasFocus.controlRegion ? atlasFocus.controlRegion + ' ' : '') + '[data-atlas]')];
      const source = [...$('graph-view').querySelectorAll('[data-atlas-source]')].find(el => el.dataset.atlasSource === atlasFocus.source);
      const atlasLink = atlasFocus.region && [...$('graph-view').querySelectorAll(atlasFocus.region + ' a[href]')].find(el => el.getAttribute('href') === atlasFocus.href);
      const control = (atlasFocus.summary && $('graph-view').querySelector(atlasFocus.summary)) || atlasLink || (atlasFocus.search ? $('atlas-query') : atlasFocus.source ? source : atlasFocus.heading ? $('atlas-selected') : atlasFocus.route ? $('graph-view').querySelector('[data-atlas-route]') : controls.find(el => el.dataset.atlas === atlasFocus.action && el.dataset.value === atlasFocus.value));
      control?.focus({preventScroll: true});
      if (atlasFocus.search && control) control.setSelectionRange(...atlasFocus.selection);
    }
    if (graphFocus && UI.mode === 'graph' && !activeGraphControl.closest('.overview-map')) {
      const control = [...$('graph-view').querySelectorAll('[data-act]')].find(el => !!el.closest('.claim-directory') === graphFocus.directory && el.dataset.act === graphFocus.act && el.dataset.graphId === graphFocus.graphId && el.dataset.graphDetail === graphFocus.graphDetail && el.dataset.id === graphFocus.id &&
        el.closest('[data-relation]')?.dataset.relation === graphRelation && (graphFocus.act !== 'derivation-step' || el.value === graphFocus.value));
      const cancel = UI.exploreDerivation && graphFocus.act === 'goal' ? $('proof-run-activity').querySelector('[data-act="goal-cancel"]') : null;
      const fallback = graphRelation && ($('graph-detail')?.querySelector(`[data-act="graph-range"][data-key="${graphRelation}"]`) || $('graph-detail')?.querySelector('h3'));
      const impactCancel = graphFocus.act === 'impact-recheck' && $('graph-detail')?.querySelector('[data-act="impact-cancel"]');
      (control || cancel || impactCancel || fallback)?.focus({preventScroll: true});
    }
    if (UI.mode === 'graph') {
      if (graphLink) [...$('graph-view').querySelectorAll('#graph-detail a[href]')].find(link => link.getAttribute('href') === graphLink)?.focus({preventScroll: true});
      const restoreHeading = inspectorFocus && document.activeElement === document.body;
      if (graphHeading || restoreHeading) $('graph-detail')?.querySelector('h3')?.focus({preventScroll: true});
      const canvas = $('graph-view').querySelector('.proof-graph-canvas');
      if (canvas && graphScroll?.sha === UI.data.sha256 && graphScroll.scope === canvas.dataset.scope && graphScroll.impact === $('graph-view').dataset.impact && graphScroll.selected === canvas.querySelector('.chosen')?.dataset.graphId) {
        canvas.scrollLeft = graphScroll.left; canvas.scrollTop = graphScroll.top;
        const detail = $('graph-detail');
        if (detail && detailScroll && !restoreHeading) { detail.scrollLeft = detailScroll.left; detail.scrollTop = detailScroll.top; }
      }
      else revealGraphSelection();
    }
    if (linkFocus && UI.mode === 'doc' && (!linkFocus.sha || linkFocus.sha === UI.data.sha256)) {
      const link = $('doc').querySelectorAll(linkSelector)[linkFocus.index];
      if (link?.getAttribute('href') === linkFocus.href) link.focus({preventScroll: true});
    }
    if (activityFocus) {
      const control = [...$('run-activity').querySelectorAll('[data-act]')].find(el => el.dataset.act === activityFocus && !el.hidden)
        || (activityFocus === 'goal-cancel' && UI.mode === 'graph' && UI.exploreDerivation ? $('graph-view').querySelector('[data-act="goal"]') : null)
        || (activityFocus === 'goal-cancel' && UI.mode === 'doc' && UI.panel ? $('insp').querySelector('[data-act="goal"]') : null)
        || (activityFocus === 'lean-stop' && !$('lean-jobs').hidden ? $('lean-jobs') : $('status-summary'));
      control?.focus({preventScroll: true});
    }
    $('insp').scrollTop = scroll;
    const nextResults = $('insp').querySelector('.goal-results');
    if (nextResults && resultsState?.key === nextResults.dataset.goalKey) {
      nextResults.scrollTop = resultsState.top; nextResults.scrollLeft = resultsState.left;
      if (resultsState.focused) nextResults.focus({preventScroll: true});
    }
    for (const el of $('insp').querySelectorAll('.goal-full-tactic')) {
      const state = tacticStates.get(el.dataset.tacticKey);
      if (state) { el.scrollLeft = state.left; el.scrollTop = state.top; if (state.focused) el.focus({preventScroll: true}); }
    }
    if (goalFocus || (resultFocus && !$('insp').contains(document.activeElement))) {
      const controls = [...$('insp').querySelectorAll(goalControls)].filter(el => !el.disabled);
      const target = controls.find(el => el.dataset.act === goalFocus && (goalFocus !== 'goal-branch' || el.value === active.value))
        || (goalFocus === 'goal' && $('proof-run-activity').querySelector('[data-act="goal-cancel"]'))
        || controls.find(el => el.dataset.act === 'goal-picker') || controls[0];
      if (target) target.focus({preventScroll: true});
      else {
        $('insp-title').tabIndex = -1;
        $('insp-title').focus({preventScroll: true});
      }
    }
    restoreDiagramUI(diagramUI);
    if (helpFocus) {
      [...document.querySelectorAll('.help-icon')].find(button => button.dataset.helpKey === helpFocus)?.focus({preventScroll: true});
      if (!helpOpen) hideHelp();
    } else if (openHelpKey) {
      const help = $(openHelpKey)?.closest('.context-help');
      if (help) showHelp(help);
    }
    markLiveChanges();

  }

  // Each source cell can expand to several cards. Prefer the narrow
  // ranges on their source links, then fall back to the cell's first part.
  function linkExportSource(content, source, cells) {
    const targets = new Map();
    for (const part of content.querySelectorAll('[data-export-start]')) {
      const start = Number(part.dataset.exportStart);
      if (targets.has(start)) continue;
      part.id ||= 'part-' + start;
      targets.set(start, part.id);
    }
    const lines = new Map([...source.querySelectorAll('tr')].map(row => [row.id, row.querySelector('.ln a')]));
    function point(start, end, id) {
      for (let line = start; line <= end; line++) {
        const link = lines.get('source-L' + line);
        if (!link) continue;
        if (id) link.setAttribute('href', '#' + id);
        else if (link.getAttribute('href') === '#document-view') link.title = link.ariaLabel = 'Back to notebook';
      }
    }
    for (const cell of cells) point(cell.start, cell.end, targets.get(cell.start));
    for (const link of content.querySelectorAll('.source-link[data-start]')) {
      const part = link.closest('.cell');
      if (!part) continue;
      const {start, end} = link.dataset;
      part.id ||= 'part-' + start;
      point(Number(start), Number(end), part.id);
    }
  }

  // Export from the saved snapshot, never an editor draft or the selected tab.
  async function exportHTML(includeGoals, review) {
    if (!UI.data || UI.exporting || linkedPath()) return;
    UI.exporting = true;
    $('export-goals').disabled = $('export-html').disabled = true;
    try {
      if (!window.katex) throw new Error('The math renderer is still loading. Reopen the preview and try again.');
      // Embed every image the snapshot shows, so the page works offline. A
      // poll may replace the snapshot meanwhile, so wait until the current
      // one's images are loaded, then render that one snapshot without pause.
      const unloaded = () => (UI.data.assets || []).filter(a => a.status === 'ok' && a.sha256 && !(images.has(assetPath(a)) && !images.get(assetPath(a)).loading));
      for (let round = 0; round < 3 && unloaded().length; round++) await Promise.all(unloaded().map(a => loadImage(assetPath(a))));
      const snapshot = UI.data;
      if (snapshot.error) throw new Error(snapshot.error);
      if (snapshot.metadata_error) throw new Error(snapshot.metadata_error);
      const sourceCharacters = snapshot.cells.reduce((total, cell) => total + cell.text.length, 0);
      const sourceLines = snapshot.cells.reduce((total, cell) => total + cell.end - cell.start + 1, 0);
      if (sourceCharacters > MAX_EXPORT_SOURCE_CHARACTERS || sourceLines > MAX_EXPORT_SOURCE_LINES) {
        throw new Error('The saved source is too large to export safely as an interactive HTML page.');
      }
      const exportTitle = title();
      const renderedTitle = document.createElement('h1');
      renderedTitle.innerHTML = inlineHTML(exportTitle);
      const content = document.createElement('div');
      const scopes = namespaceScopes(snapshot.cells);
      content.innerHTML = proofGraphHTML(snapshot, {staticPage: true}) + withheldBannerHTML(snapshot);
      const trace = includeGoals && workbench.currentGoalTrace();
      for (const cell of snapshot.cells) {
        const previous = content.lastElementChild;
        content.insertAdjacentHTML('beforeend', cellView(cell, true, scopes));
        const first = previous ? previous.nextElementSibling : content.firstElementChild;
        if (first) first.dataset.exportStart = cell.start;
      }
      const source = document.createElement('section');
      source.innerHTML = sourceViewHTML(true);
      proofSections(content, true);
      linkExportSource(content, source, snapshot.cells);
      if (snapshot.preview?.check?.status === 'checked_snapshot') content.insertAdjacentHTML('beforeend', projectCheckHTML(snapshot.preview.check, snapshot.sha256));
      if (content.querySelector('.view-wait')) throw new Error('Wait for the diagrams to finish drawing, then export again.');
      if (content.querySelector('.image-wait')) throw new Error('An image is still loading. Export again in a moment.');
      const defs = document.querySelector('svg.defs');
      if (defs) content.append(defs.cloneNode(true));
      typesetMath(content, renderedTitle);
      const response = await fetch('/api/export/styles', {headers: API});
      if (!response.ok) throw new Error('The server could not supply export styles. Restart the notebook server after updating Glitnir.');
      const {css} = await response.json();
      const modules = [...new Set((snapshot.references || []).map(item => item.module).filter(module => /^[A-Za-z_][A-Za-z0-9_]*$/.test(module)))].sort();
      const target = HOST?.prepareHTMLExport ? await HOST.prepareHTMLExport(modules) : {saved: true, siblings: []};
      if (!target.saved) return;
      if (review && (!await review.validate(snapshot) || review.sha !== snapshot.sha256 || snapshot.sha256 !== UI.data?.sha256)) throw new Error('Review changed. Open Review again.');
      const html = await window.glitnirExport({review, content, source, title: exportTitle, renderedTitle, file: snapshot.file, sha256: snapshot.sha256, preview: snapshot.preview, results: snapshot.project_claims, withheld: snapshot.project_withheld,
        trace: trace && trace === workbench.currentGoalTrace() && snapshot.sha256 === UI.data?.sha256 && snapshot.file === UI.data.file
          ? {status: trace.status, nodes: workbench.readingSteps(trace.nodes)} : null,
        css, availableExports: target.siblings || []});
      if (window.glitnirHost) await window.glitnirHost.saveHTML(html, target.token);
      else {
        const url = URL.createObjectURL(new Blob([html], {type: 'text/html;charset=utf-8'}));
        const link = document.createElement('a'); link.href = url; link.download = snapshot.file.replace(/\.lean$/i, '') + '.html';
        document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (error) { UI.notice = `Export failed: ${error.message || error}`; render(); }
    finally { UI.exporting = false; $('export-goals').disabled = $('export-html').disabled = false; }
  }

  $('export-html').onclick = () => exportFromMenu(false);
  $('export-goals').onclick = () => exportFromMenu(true);
  function exportFromMenu(includeGoals) {
    $('notebook-view-options').open = false;
    $('history').open = false;
    $('notebook-view-options').querySelector('summary').focus({preventScroll: true});
    return exportHTML(includeGoals);
  }

  if (window.glitnirHost?.giveFeedback) {
    const menu = $('notebook-view-options');
    const feedback = document.createElement('button');
    feedback.type = 'button';
    feedback.id = 'give-feedback';
    feedback.textContent = 'Give feedback…';
    feedback.title = 'Open Glitnir issues on GitHub';
    feedback.onclick = () => {
      menu.open = false;
      $('history').open = false;
      menu.querySelector('summary').focus({preventScroll: true});
      window.glitnirHost.giveFeedback();
    };
    menu.querySelector('.notebook-preferences').before(feedback);
  }

  // ----- keyboard shortcuts ------------------------------------------------------
  // The one list of shortcuts: the help dialog is drawn from it, and the
  // user guide's table (docs/guide.md) must match it (a test compares them).
  // `editor` keys exist only in the VS Code preview, whose review layer
  // (review.js) handles n/p and e.
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  const SHORTCUTS = [
    {group: 'Navigate', keys: ['j', 'k'], text: 'Next / previous claim'},
    {group: 'Navigate', keys: ['n', 'p'], editor: true,
      text: 'Next / previous claim that needs attention: out of date, not rechecked, contains sorry, additional assumptions, or where checking stopped'},
    {group: 'View', keys: ['s'], text: 'Switch between notebook and Lean source'},
    {group: 'View', keys: ['g'], text: 'Show the recorded proof graph'},
    {group: 'View', keys: ['i'], text: 'Show or hide the claim inspector in Notebook'},
    {group: 'Check and edit', keys: ['r'], text: 'Check the saved file through the selected claim'},
    {group: 'Check and edit', keys: ['e'], editor: true, text: 'Edit the selected claim in VS Code'},
    {group: 'General', keys: ['?'], text: 'Show these shortcuts'},
    {group: 'General', keys: ['Esc'], text: 'Close this dialog or the History panel'},
    {group: 'General', keys: MAC ? ['⌘K', 'G'] : ['Ctrl+K', 'G'], chord: true, editor: true,
      text: 'In the Lean editor: show the cursor’s place in Glitnir. Release the first keys before G'},
  ].filter(s => HOST || !s.editor);
  const chipsHTML = s => s.keys.map(k => `<kbd>${esc(k)}</kbd>`).join(s.chord ? ' <span class="muted">then</span> ' : ' ');
  function renderShortcuts() {
    $('keys-intro').textContent = 'Single keys work while the notebook has focus, outside text fields. Moving never starts a check.';
    const groups = [...new Set(SHORTCUTS.map(s => s.group))];
    $('keys-groups').innerHTML = groups.map(group => `<section class="keys-group"><h4 class="label">${esc(group)}</h4><dl>${SHORTCUTS.filter(s => s.group === group)
      .map(s => `<dt>${chipsHTML(s)}</dt><dd>${esc(s.text)}</dd>`).join('')}</dl></section>`).join('');
  }
  renderShortcuts();

  // ----- interaction -------------------------------------------------------------------
  function revealGraphSelection() {
    const canvas = $('graph-view').querySelector('.proof-graph-canvas');
    centreMap(canvas, canvas?.querySelector('.proof-node.chosen'));
  }
  function chooseGraphClaim(id) {
    UI.mapHighlight = id;
    UI.graphSelected = id;
    if (UI.graphFit === true || UI.graphScale < 1) {
      UI.graphFit = false;
      UI.graphZoom = Math.max(1, UI.graphScale || 1);
    }
    render();
    revealGraphSelection();
  }
  function openExplore() {
    if (heldRendering()) return;
    hideHelp();
    const active = document.activeElement;
    UI.mode = 'graph';
    UI.graphFocused = false;
    UI.graphFit = 'auto';
    UI.mapHighlight = null;
    render({openExplore: true});
    if (active && (!active.isConnected || active.closest('[hidden]'))) {
      ($('atlas-selected') || document.querySelector('[data-mode="graph"]')).focus({preventScroll: true});
    }
  }
  let visits = {items: [], index: -1};
  $('reading-mode').onclick = () => { UI.readingMode = !UI.readingMode; render(); };
  function revisit(offset) {
    const name = visits.items[visits.index + offset];
    if (!name) return;
    visits.index += offset;
    select(name, true, false, true, true);
  }
  $('claim-back').onclick = () => revisit(-1);
  $('claim-forward').onclick = () => revisit(1);
  function visit(name) {
    if (name === UI.selected) return;
    const items = visits.items.slice(0, visits.index + 1);
    if (UI.selected && items.at(-1) !== UI.selected) items.push(UI.selected);
    items.push(name);
    visits.items = items.slice(-100);
    visits.index = visits.items.length - 1;
  }
  function select(name, scroll, openInspector = false, focusTarget = false, replay = false) {
    if (!replay && UI.mode === 'doc') visit(name);
    if (UI.readingMode) openInspector = false;
    if (openInspector) UI.panel = true;
    UI.outlineTarget = null; revealOutline = true;
    UI.sourceCell = null;
    UI.selected = name;
    UI.graphSelected = `local:${name}`;
    render();
    for (const extension of workbench.inspectorExtensions || []) void extension.select?.(name);
    if (openInspector && UI.mode === 'doc' && window.matchMedia('(max-width:760px)').matches) {
      $('insp-title').tabIndex = -1;
      $('insp-title').focus({preventScroll: true});
      document.querySelector('.inspector').scrollIntoView({block: 'start', behavior: focusTarget ? 'instant' : reduced() ? 'auto' : 'smooth'});
      return;
    }
    if (!scroll) return;
    const el = UI.mode === 'doc' ? $('cell-' + name) || [...$('doc').querySelectorAll('.source-controls[data-proof-claim]')].find(el => el.dataset.proofClaim === name)?.closest('.cell') : UI.mode === 'source' ? document.querySelector(`#source tr[data-claim="${CSS.escape(name)}"]`) : document.querySelector(`#graph-view [data-graph-name="${CSS.escape(name)}"]`);
    if (el) {
      revealSection(el);
      if (focusTarget) {el.tabIndex = -1; el.focus({preventScroll: true});}
      el.scrollIntoView?.({behavior: focusTarget ? 'instant' : reduced() ? 'auto' : 'smooth', block: UI.mode === 'doc' ? 'start' : 'center'});
    }
  }
  function showSourceLines(start, end) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) return;
    if (!UI.data.cells.some(cell => start >= cell.start && start < cell.start + cell.text.split('\n').length)) return;
    UI.hideSourceComments = false;
    UI.sourceRange = {start, end, sha: UI.data.sha256};
    UI.mode = 'source';
    render();
    const row = $('source-L' + start);
    row?.focus({preventScroll: true});
    row?.scrollIntoView({behavior: reduced() ? 'auto' : 'smooth', block: 'center'});
  }

  // Prefer the individual card's range over its enclosing multi-command cell.
  function documentTarget(line) {
    const directive = [...$('doc').querySelectorAll('.cell[data-document-start]')].find(card => Number(card.dataset.documentStart) <= line && line <= Number(card.dataset.documentEnd));
    if (directive) return directive;
    const links = [...$('doc').querySelectorAll('.cell .source-link')]
      .filter(link => Number(link.dataset.start) <= line && line <= Number(link.dataset.end))
      .sort((a, b) => (a.dataset.end - a.dataset.start) - (b.dataset.end - b.dataset.start));
    if (links.length) return links[0].closest('.cell');
    const cells = UI.data.cells;
    const cell = cells.find(c => c.start <= line && line <= c.end);
    const wrap = cell && $('doc').querySelector(`.cellwrap[data-index="${cell.index}"]`);
    const own = wrap?.matches('.cell') ? wrap : wrap?.querySelector('.cell');
    if (own) return own;
    // Imports and setup have no reading card: return to the nearest visible cell.
    return [...$('doc').querySelectorAll('.cellwrap')].sort((a, b) => {
      const distance = wrap => { const c = cells.find(c => c.index === Number(wrap.dataset.index)); return Math.min(Math.abs(c.start - line), Math.abs(c.end - line)); };
      return distance(a) - distance(b);
    })[0]?.querySelector('.cell');
  }
  function showDocument(line = UI.sourceRange?.start, sha = UI.sourceRange?.sha) {
    const valid = sha === UI.data.sha256 && Number.isSafeInteger(line) && line > 0;
    UI.documentLine = valid ? {line, sha} : null;
    UI.mode = 'doc';
    const cell = valid && UI.data.cells.find(c => c.start <= line && line <= c.end);
    if (cell) {
      UI.sourceCell = {index: cell.index, sha256: sha};
      const selected = cell.kind === 'claim' ? cell.id : claim(cell.claim)?.name;
      if (selected) { visit(selected); UI.selected = selected; UI.outlineTarget = null; revealOutline = true; }
    }
    render();
    const target = valid && documentTarget(line);
    if (target) {
      revealSection(target);
      target.focus({preventScroll: true});
      // Complete the jump before polling can replace the target and cancel an animation.
      target.scrollIntoView({behavior: 'instant', block: 'center'});
    }
    else document.querySelector('[data-mode="doc"]').focus({preventScroll: true});
  }

  function move(step) {
    const names = claims().map(c => c.name);
    if (!names.length) return;
    const i = names.indexOf(UI.selected);
    select(names[(i + step + names.length) % names.length], true);
  }

  document.addEventListener('change', e => {
    if (e.target.matches('#insp [data-act="goal-picker"]')) { selectGoalStep(e.target); return; }
    if (e.target.matches('#source-hide-comments')) { UI.hideSourceComments = e.target.checked; render(); return; }
    if (!e.target.matches('[data-diagram-contract]')) return;
    const key = e.target.dataset.diagramContract;
    if (!key.endsWith(UI.data.sha256)) return;
    (UI.diagrams[key] ||= {}).contract = Number(e.target.value); render();
  });

  document.addEventListener('click', e => {
    const history = $('history');
    if (history.open && !history.contains(e.target)) history.open = false;
    const b = e.target.closest('[data-act]');
    if (!b) {
      const freshScope = e.target.closest('.cell')?.querySelector('.source-controls[data-proof-claim]');
      if (freshScope && !e.target.closest('button,summary,a') && !claim(freshScope.dataset.proofClaim)) { select(freshScope.dataset.proofClaim, false, true); return; }
      const cell = e.target.closest('[data-claim]');
      if (cell && !e.target.closest('button,summary,a') && (UI.selected !== cell.dataset.claim || !UI.panel)) select(cell.dataset.claim, false, true);
      return;
    }
    if (b.closest('.proof-section > summary')) e.preventDefault();
    const id = b.dataset.id;
    if ((workbench.inspectorExtensions || []).some(extension => extension.action?.(b))) return;
    if (b.dataset.act === 'graph-overview' || b.dataset.act?.startsWith('overview-')) {
      void workbench.overviewAction(b);
      return;
    }
    switch (b.dataset.act) {
      case 'notebook-request': if (HOST?.openNotebookRequest) HOST.openNotebookRequest(b.dataset.id); break;
      case 'lean-jobs': if (HOST?.listLeanJobs) toggleLeanJobs($('lean-jobs-drawer').hidden); break;
      case 'lean-row-stop': if (HOST?.stopLeanJob) void stopListedLeanJob(b); break;
      case 'lean-stop': if (!b.hidden && HOST?.stopLeanJob) void stopSharedLeanJob(id); break;
      case 'git-refresh': void loadGitHistory(true); break;
      case 'git-diff': void showGitDiff(b.dataset.sha); break;
      case 'diagram': diagramAction(b); break;
      case 'diagram-close': closeDiagram(); break;
      case 'diagram-condition': { e.preventDefault(); const details = document.getElementById(b.getAttribute('href').slice(1)); if (details) { details.open = true; details.querySelector('summary').focus(); details.scrollIntoView({block: 'nearest'}); } break; }
      case 'document-line':
        e.preventDefault();
        // VS Code handles #doc at the window even for a prevented click.
        e.stopPropagation();
        showDocument(Number(b.dataset.line), b.dataset.sha);
        break;
      case 'source-lines': e.preventDefault(); showSourceLines(Number(b.dataset.start), Number(b.dataset.end)); break;
      case 'source': if (linkedPath()) break; if (b.dataset.start && HOST) HOST.openSource({index: Number(b.dataset.index), sha256: b.dataset.sha, range: {start: Number(b.dataset.start), end: Number(b.dataset.end)}}); else openSource(Number(b.dataset.index)); break;
      case 'evidence-run': if (leanOff()) break; runEvidence(Number(b.dataset.line), b.dataset.sha); break;
      case 'view-cancel': cancelView(b); break;
      case 'inspect-cancel': cancelInspection(); break;
      case 'check-cancel': cancelCheck(); break;
      case 'check-dismiss':
        if (UI.data.preview?.check?.status === 'checked_snapshot') {
          UI.dismissedCheckSha = UI.data.preview.check.source_sha256;
          renderChrome();
          $('check-project').focus();
        }
        break;
      case 'view-retry': if (UI.drawings[b.dataset.key]?.error) { delete UI.drawings[b.dataset.key]; render(); } break;
      case 'decision-run': if (leanOff()) break; decisionAction('/api/decide/run', {sha256: b.dataset.sha, line: Number(b.dataset.line)}); break;
      case 'decision-stop': decisionAction('/api/decide/stop', {}); break;
      case 'decision-discard': decisionAction('/api/decide/discard', {sha256: b.dataset.sha, line: Number(b.dataset.line)}); break;
      case 'goto': {
        const picker = b.closest('#claim-navigation');
        if (picker?.dataset.compact === 'true') {
          picker.open = false;
          $('claim-navigation-summary').focus({preventScroll: true});
        }
        closeDiagram(); select(id, true, true, Boolean(picker));
        break;
      }
      case 'open-claim-graph': {
        if (heldRendering()) break;
        hideHelp();
        UI.mode = 'graph';
        UI.exploreDerivation = false;
        UI.exploreContract = false;
        UI.graphFocused = true;
        UI.graphFit = true;
        render({openClaimGraph: true});
        const heading = $('graph-detail')?.querySelector('h3') || $('graph-view').querySelector('h2');
        if (heading) {
          heading.tabIndex = -1;
          heading.focus({preventScroll: true});
        }
        $('graph-view').scrollIntoView?.({block: 'start'});
        revealGraphSelection();
        break;
      }
      case 'explore-graph':
      case 'explore-derivation':
      case 'explore-contract':
      case 'graph-proof-steps':
        UI.exploreContract = b.dataset.act === 'explore-contract';
        UI.exploreDerivation = b.dataset.act === 'explore-derivation' || b.dataset.act === 'graph-proof-steps';
        render();
        if (b.dataset.act === 'graph-proof-steps') {
          void inspectGoals('view');
          $('explore-tabs').querySelector('[data-act="explore-derivation"]').focus();
        }
        break;
      case 'contract-premise': workbench.selectContractPremise(b); break;
      case 'derivation-layout': workbench.selectDerivationLayout(b); break;
      case 'derivation-step': workbench.selectDerivationStep(b); break;
      case 'derivation-details': {
        const details = $(id || 'derivation-details');
        const heading = details?.querySelector('h4');
        heading?.focus({preventScroll: true});
        if (id) heading?.scrollIntoView?.({block: 'nearest'});
        else details?.scrollIntoView?.({block: 'start'});
        break;
      }
      case 'derivation-back': workbench.returnToTactic(); break;
      case 'impact-cancel':
        if (UI.impactProgress && !UI.impactProgress.cancelling) HOST.cancelRecheck(UI.impactProgress.run);
        break;
      case 'project-search':
      case 'project-impact':
      case 'impact-recheck':
      case 'impact-direction':
      case 'impact-source':
      case 'impact-back': void projectAction(b.dataset.act); break;
      case 'graph-expand': void expandGraph(); break;
      case 'graph-collapse': collapseGraph(b.dataset.id); break;
      case 'graph-select': {
        if (UI.overview && b.dataset.graphId.startsWith('local:')) {
          void workbench.overviewAction(b);
          break;
        }
        UI.overview = null;
        if (b.dataset.graphDetail === 'fold') workbench.revealGoalStep(b.dataset.graphId);
        if (b.closest('.graph-search')?.contains(document.activeElement)) document.activeElement.blur();
        chooseGraphClaim(b.dataset.graphId);
        const expandedNode = $('graph-view').querySelector('.map-screen .proof-node.chosen');
        if (expandedNode) { expandedNode.focus({preventScroll:true}); break; }
        const heading = $('graph-detail')?.querySelector('h3');
        heading?.focus({preventScroll: true});
        if (window.matchMedia('(max-width:760px)').matches) heading?.scrollIntoView({block: 'nearest'});
        break;
      }
      case 'graph-node': {
        const node = graphNode(b.dataset.graphId);
        if (!node) break;
        UI.graphSelected = node.id;
        if (node.sourceLine) {
          if (node.kind === 'local') { visit(node.name); UI.selected = node.name; UI.panel = true; }
          showDocument(node.sourceLine, UI.data.sha256);
          break;
        }
        if (node.kind === 'local' || node.kind === 'walkthrough' && node.name) {
          const cell = UI.data.cells.find(cell => cell.claim === node.name || cell.id === node.name);
          if (cell) showDocument(cell.start, UI.data.sha256);
          break;
        }
        if (node.path) {
          const path = [...(linkedPath() || '').split('/').slice(0, -1), node.path].join('/');
          const link = path === UI.main?.file ? '' : path;
          UI.pendingClaim = node.name; openNotebook(link);
        } else render();
        break;
      }
      case 'graph-skip':
        $('graph-detail')?.querySelector('h3')?.focus();
        break;
      case 'graph-focus':
      case 'graph-branches':
      case 'graph-full':
        UI.overview = null;
        workbench.leaveImpact(true);
        workbench.resetGoalSteps();
        UI.graphGoals = b.dataset.act === 'graph-branches';
        UI.graphBranches = b.dataset.act === 'graph-branches' && !UI.graphBranches;
        if (UI.graphGoals) {
          UI.graphFit = 'auto';
          UI.mapHighlight = null;
        }
        UI.graphFocused = b.dataset.act === 'graph-focus';
        render();
        $('graph-view').querySelector('[data-act="' + b.dataset.act + '"]')?.focus({preventScroll:true});
        break;
      case 'graph-goals': workbench.showGoalGraph(''); break;
      case 'open-notebook': e.preventDefault(); closeDiagram(); UI.pendingClaim = b.dataset.claim || null; openNotebook(b.dataset.link || null); break;
      case 'notebook-back': showNotebookAt(UI.at - 1); break;
      case 'notebook-forward': showNotebookAt(UI.at + 1); break;
      case 'notebook-at': showNotebookAt(Number(b.dataset.at)); break;
      case 'goal':
        if (UI.mode === 'doc') UI.selected = id;
        void inspectGoals(b.dataset.refresh === 'true' ? 'refresh' : 'show');
        break;
      case 'goal-cancel': cancelGoals(); break;
      case 'goal-edit': editGoalSource(b); break;
      case 'goal-branch':
      case 'goal-prev':
      case 'goal-next': if (!b.disabled) selectGoalStep(b); break;
      // Stale buttons of an earlier saved file never check other lines.
      case 'check-through': if (b.dataset.sha === UI.data.sha256 && claim(id)) { UI.selected = id; checkProject(Number(b.dataset.line)); } break;
      case 'scroll': {
        UI.outlineTarget = id; revealOutline = true;
        UI.mode = 'doc';
        render();
        const heading = document.getElementById(id);
        const scope = heading?.querySelector('.source-controls[data-proof-claim]');
        if (scope) {
          select(scope.dataset.proofClaim, true, true);
          const target = document.getElementById(id);
          if (target && !window.matchMedia('(max-width:760px)').matches) { target.tabIndex = -1; target.focus({preventScroll: true}); }
          break;
        }
        if (heading) {
          revealSection(heading);
          const target = heading.closest('summary') || heading;
          if (target === heading) target.tabIndex = -1;
          target.focus({preventScroll: true});
          target.scrollIntoView({block: 'start', behavior: reduced() ? 'auto' : 'smooth'});
        }
        break;
      }
    }
  });
  $('source').addEventListener('click', e => { const tr = e.target.closest('tr[data-claim]'); if (tr && !e.target.closest('[data-act]')) select(tr.dataset.claim, false); });
  $('graph-view').addEventListener('change', e => {
    if (e.target.dataset.act === 'graph-goal-picker') { workbench.showGoalGraph(e.target.value); return; }
    const picker = e.target.closest('[data-act="graph-detail-picker"], [data-act="derivation-claim"]');
    if (!picker) return;
    if (picker.dataset.act === 'graph-detail-picker') { chooseGraphClaim(picker.value); return; }
    if (UI.overview && picker.value) {
      Object.assign(UI.overview,{name:picker.value,project:false,step:null});
    }
    UI.graphSelected = `local:${picker.value}`;
    render();
  });
  document.querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => { if (b.dataset.mode === 'graph') openExplore(); else if (b.dataset.mode === 'doc' && UI.mode === 'source') showDocument(); else { UI.mode = b.dataset.mode; render(); } }; });
  const projectDetails = $('project-details-dialog');
  $('inspect-project').onclick = () => {
    if ($('inspect-project').hidden || projectDetails.open) return;
    $('history').open = false;
    $('notebook-view-options').open = false;
    projectDetails.showModal();
    renderProjectDetails();
    void inspectProject();
  };
  $('project-details-close').onclick = () => projectDetails.close();
  projectDetails.onclose = () => $('notebook-view-options').querySelector('summary').focus({preventScroll: true});
  $('check-project').onclick = () => checkProject();
  $('panel-hide').onclick = () => { UI.panel = false; render(); };
  $('panel-show').onclick = () => { UI.panel = true; render(); };
  const keys = open => { $('keys').hidden = !open; if (open) $('keys-close').focus(); };
  if (HOST?.capabilities?.runLean === false) {
    for (const id of ['notebook-view-options', 'keys-open', 'header-status']) $(id).hidden = true;
  }
  $('keys-open').onclick = () => keys(true);
  $('keys-close').onclick = () => keys(false);
  $('keys').onclick = e => { if (e.target === $('keys')) keys(false); };
  document.addEventListener('click', e => {
    if (!e.composedPath().includes($('notebook-view-options'))) { $('notebook-view-options').open = false; $('history').open = false; }
    if (!$('header-status').contains(e.target)) $('header-status').open = false;
  });
  document.addEventListener('keydown', e => {
    if (projectDetails.open || $('changes-dialog')?.open) return;
    const screenButton = document.querySelector('.map-screen [data-map-screen]');
    if (screenButton && e.key === 'Escape') {
      e.preventDefault();
      toggleMapScreen(screenButton);
      return;
    }
    if (screenButton && !['Enter', ' '].includes(e.key)) return;
    if (e.key === 'Escape') {
      if (e.target.closest('#lean-jobs-drawer,#lean-jobs') && !$('lean-jobs-drawer').hidden) {
        toggleLeanJobs(false);
        $('lean-jobs').focus({preventScroll: true});
        return;
      }
      if ($('notebook-view-options').open && $('history').open) {
        $('history').open = false;
        $('history').querySelector('summary').focus({preventScroll: true});
        e.stopImmediatePropagation();
        return;
      }
      if ($('notebook-view-options').open) {
        $('notebook-view-options').open = false;
        $('notebook-view-options').querySelector('summary').focus({preventScroll: true});
        e.stopImmediatePropagation();
        return;
      }
      if ($('header-status').open) {
        $('header-status').open = false;
        $('status-summary').focus({preventScroll: true});
        e.stopPropagation();
        return;
      }
      hideHelp();
      keys(false);
      $('history').open = false;
      return;
    }
    if ($('notebook-view-options').open || e.target.closest('#notebook-view-options,#review-queue')) return;
    if ($('header-status').open || e.target.closest('#image-dialog,.context-help,#header-status')) return;
    const graphAction = e.target.closest?.('#graph-view [data-act="graph-node"],#graph-view [data-act="graph-select"]');
    if (graphAction && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      graphAction.dispatchEvent(new MouseEvent('click', {bubbles: true}));
      return;
    }
    if (e.target.closest('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
    const map = {
      j: () => move(1), k: () => move(-1), '?': () => { if (!$('keys-open').hidden) keys(true); },
      s: () => { if (UI.mode === 'source') showDocument(); else { UI.mode = 'source'; render(); } },
      g: openExplore,
      i: () => { if (UI.mode === 'doc') { UI.panel = !UI.panel; render(); } },
      // Check through the selected claim; Check checks all of it.
      r: () => { const c = claim(UI.selected); if (c?.project && !linkedPath()) checkProject(c.project.end_line); },
    };
    if (map[e.key]) { e.preventDefault(); map[e.key](); }
  });

  Object.assign(workbench, {exportHTML, readingNotebookKey, refreshLeanJobs, render, renderChrome, renderConnection, select, showSourceLines});

  load();
})();
