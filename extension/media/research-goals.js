// Review owns storage, tokens and refresh. This pane only explains the saved observation.
window.glitnirGoals = (tab, load, select, announcement) => {
  'use strict';
  const workbench = () => window.glitnirWorkbench;
  const esc = text => workbench().esc(text);
  const code = text => `<code>${esc(text)}</code>`;
  const shield = '<svg class="ic" role="img" aria-label="Protected" viewBox="0 0 24 24"><path d="M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 11l3 3 5-5"/></svg>';
  const labels = {
    checked:'Kernel checked', unverified:'Saved proof', gap:'Proof gap', blocked:'Blocked',
    unknown:'Needs review', missing:'Missing', stale:'Recheck needed', reselect:'Statement unverified',
    changed:'Statement changed', environment:'Inputs changed', incomplete:'Check required',
  };
  const badge = kind => `<span class="rg-tag rg-${kind}">${labels[kind]}</span>`;
  const button = (action, text) => `<button class="secondary" data-rg-action="${action}">${text}</button>`;
  const list = (key, text) => `<button class="rg-link" data-rg-list="${key}">${text}</button>`;
  const board = document.createElement('section');
  board.className = 'rg-board';
  board.hidden = true;
  board.setAttribute('aria-label','Research goals');
  const find = selector => board.querySelector(selector);
  let name, picker, query = '', focus, scroll = 0;
  let model, records, goals, issues, tools, complete, users, checkLabel, inputsVerified;
  const titles = new Map();
  const active = () => !board.hidden;
  function capture() {
    if (!active()) return;
    const input = find('input');
    const target = document.activeElement;
    if (board.contains(target)) {
      if (target === input) focus = {input:true, start:input.selectionStart, end:input.selectionEnd};
      else if (!focus) {
        const action = Object.keys(target.dataset).find(key=>key.startsWith('rg'));
        // A live check can change both the findings and the order of the buttons.
        focus = {action, value:target.dataset[action], name, picker};
      }
    }
    scroll = find('.rg-results')?.scrollTop ?? 0;
    return find('.rg-items')?.scrollTop;
  }

  function restoreFocus() {
    if (!active() || !focus) return;
    const next = focus;
    focus = undefined;
    const input = find('input');
    if (next.input && input) {
      input.focus({preventScroll:true});
      input.setSelectionRange(next.start,next.end);
    } else {
      const target = next.action && name===next.name && picker===next.picker &&
        [...board.querySelectorAll('button:enabled')].find(b=>b.dataset[next.action]===next.value);
      (target || input || find('.rg-detail'))?.focus({preventScroll:true});
    }
  }

  function goalKind(n) {
    const goal = goals.get(n);
    const kind = records.get(n)?.kind ?? 'unknown';
    if (!goal && kind==='checked' && (!inputsVerified || !complete)) return 'unverified';
    if (!goal || ['open','blocked'].includes(goal.state)) return kind;
    if (goal.reason === 'environment') return 'environment';
    return goal.state;
  }

  function title(n) {
    const claim = model.after.claims.get(n);
    if (!claim?.text) return n;
    if (titles.has(n)) return titles.get(n);
    const {commands,cellEntries,leanOf} = workbench();
    const [command] = commands(cellEntries(claim));
    const doc = leanOf(command?.doc ?? []).trim().replace(/^\/--/, '').replace(/-\/$/, '').trim();
    const first = doc.split(/[:\n]/u)[0].replace(/\$([^$]*)\$/gu,'$1').trim().replace(/\.$/,'');
    const label = !first.includes('$') && first.length >= 5 && first.length <= 78 ? first : n;
    titles.set(n,label);
    return label;
  }

  function summary() {
    const groups = new Map();
    for (const {kind} of records.values()) groups.set(kind,(groups.get(kind) || 0)+1);
    const keys = ['checked','gap','blocked','unknown'].filter(k=>groups.has(k));
    const parts = keys.map(k=>`<i class="rg-${k}" data-count="${groups.get(k)}"></i>`).join('');
    const counts = keys.map(k=>list(k,`<i class="rg-${k}"></i><b>${groups.get(k)}</b> ${k==='gap' && groups.get(k)>1 ? 'proof gaps' : labels[k].toLowerCase()}`)).join('');
    const changes = issues.slice(0,2).map(([n,label])=>
      `<button class="rg-issue" data-rg-inspect="${esc(n)}"><span>${esc(label)}</span>${code(n)}<span>›</span></button>`).join('');
    const more = issues.length > 2 ? list('issues',`See all ${issues.length} findings →`) : '';
    const ok = records.size && groups.get('checked')===records.size && complete;
    const message = ok ? 'All recorded proofs checked' : 'Review the saved check';
    const baseline = model.hasBaseline ? 'Source comparisons use the Review baseline.' :
      'Set a baseline to compare future edits.';
    const hint = `<div class="rg-message"><b>${message}</b><span>${baseline}</span></div>`;
    return `<div class="rg-summary"><div class="rg-coverage">
      <div class="rg-row"><strong>${esc(workbench().UI.data.file)}</strong>${list('all',records.size+' claims ›')}</div>
      <div class="rg-meter" aria-hidden="true">${parts}</div>
      <div class="rg-counts">${counts || 'Run Check to record results.'}</div>
    </div><div class="rg-changes">${changes || hint}${more}</div></div>`;
  }

  function tracked() {
    const checked = [...goals.values()].filter(g=>['unverified','checked'].includes(g.state)).length;
    const progress = complete ? `${inputsVerified?'Checked':'Saved proofs'} as originally stated <b>${checked} of ${goals.size}</b>` :
      `${goals.size} tracked · Full check required`;
    const items = [...goals.keys()].map(n=>`<button data-rg-goal="${esc(n)}" aria-pressed="${name===n}">
      <span>${esc(title(n))} ${model.guards.has(n) ? shield : ''}</span>
      <span class="rg-row">${title(n)===n ? '' : code(n)}${badge(goalKind(n))}</span></button>`).join('');
    return `<div class="rg-tracked"><div class="rg-row"><strong>Tracked goals</strong>
      <button class="secondary" data-rg-list="add">＋ Add goal</button></div>
      ${goals.size ? `<div class="rg-progress rg-row">${progress}</div>` : ''}
      <div class="rg-items">${items || '<p>Choose a theorem to follow across checks.</p>'}</div>
      <div class="rg-key">${shield} Tracking and theorem protection are independent.</div></div>`;
  }

  // Paths are recorded local edges. Never infer them from mentions in the text.
  function path(n) {
    const route = [n];
    while (records.get(route.at(-1))?.via) route.push(records.get(route.at(-1)).via);
    return route;
  }
  function affected(root) {
    const seen = new Set([root]);
    for (const n of seen) for (const user of users.get(n) ?? []) seen.add(user);
    return [...seen].slice(1);
  }
  const jump = (n,text) => `<button class="rg-link" data-rg-source="${esc(n)}">${text}</button>`;
  const inspect = (n,text) => `<button class="rg-link" data-rg-review="${esc(n)}">${text}</button>`;

  function trace(route) {
    const steps = route.length-1;
    if (!steps) return '';
    const node = (n,label) => `<button class="rg-node" data-rg-source="${esc(n)}">${code(n)}<small>${label}</small></button>`;
    const middle = steps>1 ? list('path',`${steps-1} intermediate ${steps===2?'claim':'claims'}`)+' → ' : '';
    return `<h3>Dependency path <small>${steps} ${steps===1?'step':'steps'}</small></h3>
      <div class="rg-trace">${node(route[0],goals.has(route[0])?'Tracked goal':'Selected claim')} → ${middle}
      ${node(route.at(-1),'Proof gap')}</div>`;
  }

  function diff(n) {
    const old = model.before.claims.get(n), now = model.after.claims.get(n);
    if (!old || !now || old.text === now.text) return '';
    const left = old.text.split('\n'), right = now.text.split('\n');
    const {removed, added} = workbench().changedLines(left,right);
    const single = removed.size === 1 && added.size === 1;
    let start = 0, end = 0;
    if (single) {
      const a = left[[...removed][0]], b = right[[...added][0]];
      while (start < a.length && start < b.length && a[start] === b[start]) start++;
      while (end < Math.min(a.length,b.length)-start && a.at(-1-end) === b.at(-1-end)) end++;
    }
    const lines = (indices,rows,origin,label) => [...indices].slice(0,3).map(i=>{
      const line = rows[i], stop = line.length-end;
      const text = single ? esc(line.slice(0,start))+'<mark>'+esc(line.slice(start,stop))+'</mark>'+esc(line.slice(stop)) : esc(line);
      return `<div class="rg-line"><small>${origin+i} · ${label}</small><code>${text}</code></div>`;
    }).join('');
    const more = added.size>3 || removed.size>3;
    return `<div class="rg-diff"><div class="rg-row">${code(n)} ${inspect(n,more?'More changes · View full diff →':'View full diff →')}</div>
      ${lines(removed,left,old.start,'Baseline')}<div class="rg-edits">${lines(added,right,now.start,'Now')}</div></div>`;
  }

  // The trace already explains an admission. Keep independent protection warnings visible.
  function onlyAdmission(n) {
    const claim = model.after.claims.get(n);
    return ['blocked','gap'].includes(records.get(n)?.kind) && claim?.status==='admitted' &&
      !tools.pinWarning(claim,model.guards.get(n)) && tools.extra(claim).every(a=>a==='sorryAx');
  }

  function investigation(n, claim) {
    const kind = goalKind(n), route = path(n), root = route.at(-1);
    const warning = model.guards.has(n) && tools.verdict(claim,model.guards.get(n));
    const extra = tools.extra(claim).filter(a=>a!=='sorryAx');
    const reason = {
      missing:'The tracked theorem is missing from the saved results.',
      stale:'Results are out of date. Run Check on the saved notebook.',
      reselect:tools.hasIdentity(claim) ? 'Inspect the checked statement before choosing Update goal in Review.' :
        'Run Check first. Keep the existing goal.',
      environment:'Definitions or project inputs changed. Check whether the statement still means the same thing.',
      changed:'The recorded type differs from the tracked statement. The original goal is retained.',
      incomplete:'Run Check for the full saved notebook.',
      unknown:'Review assumptions and dependencies. The saved evidence is insufficient.',
      checked:'The saved proof passed the Lean kernel check.',
      unverified:'The saved proof passed the Lean kernel check. Project inputs remain unverified.',
    };
    const alert = kind==='changed' && claim?.status==='checked' ? 'Lean checked a different statement. The original goal is retained.' :
      reason[kind];
    const notice = warning && !onlyAdmission(n) && (kind!=='changed' || claim?.status!=='checked' || extra.length) ?
      `<p class="rg-warning">Protected · ${esc(warning)}</p>` :
      extra.length ? `<p class="rg-warning">Additional axioms · ${extra.map(code).join(', ')}</p>` : '';
    const delta = diff(n);
    const info = `${notice}${alert?`<p>${alert}</p>`:''}${delta}`;
    if (records.get(root)?.kind === 'gap') {
      const unchanged = claim && model.before.claims.get(n)?.text === claim.text;
      const explanation = root===n ? 'Lean reports sorryAx here. No earlier local admission was found.' :
        (unchanged?'The source matches the baseline. ':'')+'A prerequisite has a proof gap. Lean reports sorryAx on both claims.';
      const count = affected(root).length;
      return `${info}<p>${explanation}</p>${trace(route)}${root!==n ? diff(root) : ''}
        <div class="rg-row rg-impact">${inspect(root,'Inspect '+esc(root)+' in Review')}
        ${count?list('affected',`See ${count} affected ${count===1?'claim':'claims'} →`):''}</div>`;
    }
    const deps = claim?.localUses || [];
    const axioms = claim?.assumptions;
    return info + (claim && !['stale','missing'].includes(kind) ? `<h3>Recorded axioms</h3>
      <p>${axioms ? axioms.map(code).join(', ') || 'None' : 'Unavailable'}</p>
      ${deps.length ? `<h3>Direct notebook dependencies</h3><div class="rg-inline">${deps.slice(0,6).map(dep=>records.has(dep) ?
        `<button class="rg-link" data-rg-inspect="${esc(dep)}">${code(dep)}</button>` : code(dep)).join(' ')}
        ${deps.length>6 ? list('dependencies','See all') : ''}</div>` : ''}` : '');
  }

  function detail() {
    if (!name) return '<div class="rg-empty">Select a tracked goal or a finding to inspect its evidence.</div>';
    const claim = model.after.claims.get(name), goal = goals.get(name);
    const range = claim?.start ? jump(name,`View source · L${claim.start}–${claim.end}`) : '';
    const heading = title(name);
    const head = claim?.head;
    const actions = goal ? (goals.keys().next().value!==name ? button('prioritizeGoal','↑ Move to top') : '') +
      button('clearGoal','Stop tracking') : eligible(name) ? button('goal','＋ Track goal') : '';
    return `<div class="rg-heading"><div class="rg-row"><h2>${esc(heading)}</h2>${badge(goalKind(name))}</div>
      ${head?`<div class="rg-statement">${code(head)}</div>`:''}
      <div class="rg-row rg-meta">${heading!==name ? code(name) : ''}${model.guards.has(name)?shield+' Protected':''}${range}</div></div>
      <div class="rg-body">${investigation(name,claim)}</div>
      <div class="rg-row rg-actions">${claim ? inspect(name,'Open in Review →') : ''}
        ${goal && claim ? '<button class="secondary" data-rg-graph>View in graph</button>' : ''}${actions}</div>`;
  }

  function eligible(n) {
    const c = model.after.claims.get(n);
    return c && c.current!==false && !c.skipped && !c.axiom && tools.hasIdentity(c) && !goals.has(n);
  }

  function showPicker() {
    const all = [...records.keys()];
    let names = all.filter(n=>records.get(n).kind===picker);
    const headings = {add:'Add a goal',all:'All claims',path:'Dependency path',issues:'Findings',affected:'Affected claims',dependencies:'Direct notebook dependencies'};
    if (picker==='add') names=all.filter(eligible);
    if (picker==='all') names=all;
    if (picker==='issues') names=issues.map(([n])=>n);
    if (picker==='path') names=path(name);
    if (picker==='affected') names=affected(path(name).at(-1));
    if (picker==='dependencies') names=model.after.claims.get(name)?.localUses ?? [];
    const description = picker==='path' ? 'Both endpoints are included. Filtering may hide intermediate steps.' :
      picker==='add' ? 'Track a recorded statement in this workspace. Protection is separate.' : '';
    const box = find('.rg-detail');
    box.innerHTML = `<div class="rg-picker"><div class="rg-row"><h2>${headings[picker] || labels[picker]}</h2>
      <button class="secondary" data-rg-close>Close</button></div><p>${description}</p>
      <input type="search" aria-label="Find a goal or line" placeholder="Theorem name or line number">
      <small role="status"></small><div class="rg-results"></div></div>`;
    const input=find('input');
    input.value=query;
    input.oninput=()=>{
      query=input.value;
      const q=query.toLowerCase().trim();
      const matches=names.filter(n=>{
        const claim=model.after.claims.get(n);
        if (/^l?\d+$/.test(q)) {
          const line = Number(q.replace(/^l/,''));
          return claim?.start<=line && line<=claim.end;
        }
        return n.toLowerCase().includes(q);
      });
      find('.rg-picker small').textContent=`${matches.length} of ${names.length} claims`;
      find('.rg-results').innerHTML=matches.map(n=>`<button data-rg-pick="${esc(n)}" ${picker==='add'?'data-rg-write':''}>
        ${code(n)}${badge(goalKind(n))} ${picker==='add'?'＋':'›'}</button>`).join('') ||
        '<p>No matching claims. Check the notebook to update results.</p>';
    };
    input.oninput();
    find('.rg-results').scrollTop=scroll;
  }

  function draw() {
    const top = find('.rg-items')?.scrollTop ?? 0;
    board.innerHTML = `<div class="rg-row rg-title"><button class="secondary" data-rg-back>← Review</button>
      <h2>Research goals</h2><span>${esc(checkLabel)}</span>
      ${model.hasBaseline?'':button('save','Set baseline')}</div>
      ${summary()}<div class="rg-split">${tracked()}<section class="rg-detail" tabindex="-1" aria-label="Goal investigation"></section></div>`;
    find('.rg-items').scrollTop=top;
    for (const meter of board.querySelectorAll('.rg-meter i')) {
      meter.style.flexGrow=meter.dataset.count;
    }
    const save=find('[data-rg-action=save]');
    if (save && tools.running) save.disabled=true;
    if (picker) showPicker();
    else find('.rg-detail').innerHTML=detail();
    const status = [name,name && labels[goalKind(name)],checkLabel,find('.rg-progress')?.textContent].filter(Boolean).join('. ');
    if (announcement.textContent!==status) announcement.textContent=status;
  }

  function leave() {
    board.hidden=true;
    announcement.textContent='';
    tab.querySelector('.review-body').hidden=false;
    tab.querySelector('[data-goals-open]').focus({preventScroll:true});
    picker=undefined;
  }
  function show(n) {
    name=n;
    picker=undefined;
    draw();
    const target=find('.rg-detail');
    target.focus({preventScroll:true});
    if (target.getBoundingClientRect().top>innerHeight/2) target.scrollIntoView?.({block:'start'});
  }
  board.onkeydown=event=>{
    if (event.key==='Escape' && picker) {
      event.preventDefault();
      event.stopPropagation();
      show(name);
    }
  };
  board.onclick=event=>{
    const b=event.target.closest('button');
    if (!b || b.disabled || tab.inert) return;
    const d=b.dataset;
    if ('rgBack' in d) return leave();
    if ('rgClose' in d) return show(name);
    if (d.rgList) {
      picker=d.rgList;
      query='';
      scroll=0;
      showPicker();
      find('input').focus();
    } else if (d.rgReview) {
      leave();
      select(d.rgReview);
    } else if ('rgGraph' in d) {
      workbench().showGoalGraph(name);
    } else if (d.rgSource) {
      const claim=model.after.claims.get(d.rgSource);
      if (claim?.start) workbench().showSourceLines(claim.start,claim.end);
    } else if (d.rgAction || (d.rgPick && picker==='add')) {
      if (tab.getAttribute('aria-busy')==='true') return;
      if (d.rgPick) name=d.rgPick;
      picker=undefined;
      focus={};
      void load(d.rgAction || 'goal',d.rgAction==='save' ? undefined : name);
    } else show(d.rgPick || d.rgGoal || d.rgInspect);
  };

  function mount(data,analysis,top,helpers) {
    const open=tab.querySelector('[data-goals-open]');
    if (!data.research) { open.hidden=true; return; }
    tools=helpers;
    model=analysis;
    titles.clear();
    records=new Map(data.research.claims.map(item=>[item.name,item]));
    goals=new Map(data.research.goals.map(goal=>[goal.name,goal]));
    users=new Map();
    issues=[];
    for (const [n,row] of records) {
      if (row.kind==='gap') issues.push([n,'Proof gap · sorryAx']);
      if (row.kind!=='blocked') continue;
      for (const dep of model.after.claims.get(n)?.localUses ?? []) {
        if (!users.has(dep)) users.set(dep,[]);
        users.get(dep).push(n);
      }
    }
    for (const [n,pin] of model.guards) {
      const c=model.after.claims.get(n);
      const warning=tools.verdict(c,pin);
      if (warning && !onlyAdmission(n))
        issues.push([n,'Protected · '+warning]);
    }
    for (const [n,g] of goals) {
      if (['changed','missing','reselect','stale'].includes(g.state) && !issues.some(([key])=>key===n)) issues.push([n,labels[goalKind(n)]]);
    }
    complete=!tools.coverage && data.current.preview?.check?.source_sha256===data.current.sha256 && !data.current.project_withheld;
    inputsVerified=data.current.preview?.freshness?.status==='compared' && data.current.project_claims.every(c=>c.current===true);
    checkLabel=[tools.coverage || (complete?'Saved results':'Full check required'),
      inputsVerified ? 'Inputs match' : 'Inputs unverified'].join(' · ');
    if (name && !records.has(name) && !goals.has(name) && !model.guards.has(name)) name=undefined;
    name ??= goals.keys().next().value ?? issues[0]?.[0];
    if (!name && picker && !['add','all'].includes(picker)) picker=undefined;
    open.textContent='Research goals'+(goals.size?' · '+goals.size:'');
    tab.append(board);
    open.onclick=()=>{
      board.hidden=false;
      tab.querySelector('.review-body').hidden=true;
      draw();
      find('[data-rg-back]').focus({preventScroll:true});
    };
    if (active()) {
      tab.querySelector('.review-body').hidden=true;
      draw();
      find('.rg-items').scrollTop=top ?? 0;
    }
  }
  return {mount,active,capture,restoreFocus};
};
