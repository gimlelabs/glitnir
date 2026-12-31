/* The same review UI runs in an authenticated browser and in a VS Code webview. */
(() => {
  'use strict';
  const paths = {
    folder: 'M2 5h8l2 3h10v12H2z',
    file: 'M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6 M9 16h6',
    clock: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l4 2',
    compare: 'M6 3v18 M18 3v18 M2 7l4-4 4 4 M14 17l4 4 4-4',
    arrow: 'M4 12h16m-6-6 6 6-6 6',
    chev: 'M9 5l7 7-7 7',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
    warn: 'M12 3 2 21h20L12 3z M12 9v5m0 3v.2',
    tick: 'M3 12l6 6L21 6',
    branch: 'M6 3v12m12-6c0 5-12 2-12 7 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0M21 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    close: 'M5 5l14 14M19 5 5 19',
    edit: 'M3 21l5-1L21 7l-4-4L4 16zM14 6l4 4',
  };
  const icon = (k) =>
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    paths[k] +
    '"/></svg>';
  const pill = (s, c = '', i = '') => '<span class="pill ' + c + '">' + (i ? icon(i) : '') + s + '</span>';
  const host = document.getElementById('project-workspace');
  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = host.dataset.css || '/glitnir-reader/project-workspace.css';
  const root = document.createElement('main'),
    dialog = document.createElement('dialog');
  if (vscode) root.className = 'desktop';
  shadow.append(style, root, dialog);
  const { graph, compare } = window.glitnirProject;
  const esc = (s) =>
    String(s)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const btn = (a, t, c = '') => '<button class="' + c + '" data-action="' + a + '">' + t + '</button>';
  const pending = new Map();
  let seq = 0,
    generation = 0,
    history,
    versions,
    current,
    selected,
    base,
    left,
    right,
    tab = 0,
    pick = 0,
    changes = [],
    rows = [],
    dialogRows = [];
  if (vscode)
    window.addEventListener('message', ({ data }) => {
      const task = pending.get(data.seq);
      if (!task) return;
      pending.delete(data.seq);
      if (data.error) task.reject(Error(data.detail || ''));
      else task.resolve(data.value);
    });
  async function load(version = '', action, transfer) {
    if (vscode)
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        vscode.postMessage({ seq: id, version, action, transfer });
        setTimeout(
          () => {
            if (pending.delete(id)) reject(Error());
          },
          transfer || (action && action.op !== 'read') ? 300000 : 35000,
        );
      });
    const result = action
      ? await fetch(location.pathname + '/' + version + '/collaboration', {
          method: 'POST',
          redirect: 'error',
          cache: 'no-store',
          body: new URLSearchParams({
            ...action,
            ...(action.agents ? { agents: JSON.stringify(action.agents) } : {}),
            csrf: host.dataset.csrf,
          }),
        })
      : await fetch(location.pathname + '/data' + (version ? '/' + version : ''), {
          redirect: 'error',
          cache: 'no-store',
        });
    if (!result.ok) {
      if (action && (result.status === 422 || result.status === 409)) {
        const { detail } = await result.json();
        if (typeof detail === 'string') throw Error(detail.slice(0, 250));
      }
      throw Error();
    }
    return result.json();
  }
  const cache = new Map();
  async function model(r) {
    if (history.owner && cache.has(r.id)) return cache.get(r.id);
    const m = graph(await load(r.id));
    if (cache.size >= 4) cache.delete(cache.keys().next().value);
    cache.set(r.id, m);
    return m;
  }
  const names = {
    blocked_conflict: 'Blocked · Conflict',
    current: 'Shared',
    conflict: 'Conflict',
    proposal: 'Proposal',
    blocked: 'Blocked',
    rejected: 'Declined',
  };
  const label = (r) => 'R' + r.num + ' · ' + (r === current ? 'Current' : names[r.state]);
  const badge = (r) =>
    pill(
      label(r),
      ['blocked', 'conflict', 'blocked_conflict'].includes(r.state) ? 'bad' : '',
      r.state === 'current' ? 'branch' : 'warn',
    );
  const parent = (r) => versions.find((x) => x.id === r.base);
  const search = (id, ph) =>
    '<label class="input">' +
    icon('search') +
    '<input autocomplete="off" type="search" id="' +
    id +
    '" aria-label="' +
    ph +
    '" placeholder="' +
    ph +
    '"></label>';
  const tools = (m) => esc(m.snapshot.config['lean-toolchain'].trim().split(':').pop());
  function environment(m) {
    const cfg = m.snapshot.config;
    const count = JSON.parse(cfg['lake-manifest.json']).packages.length;
    return `<section class="card pad"><h2>Lean environment</h2>
    <div class="kv"><span>Toolchain</span><b>Lean ${tools(m)}</b></div>
    <div class="kv"><span>Build system</span><b>Lake</b></div>
    <div class="kv"><span>External packages</span><b>${count}</b></div>
    <div class="top">${btn('config', 'View configuration ' + icon('arrow'))}</div></section>`;
  }
  function files(m) {
    return [...m.files.values()]
      .map((f, i) =>
        btn(
          'file:' + i,
          icon('file') +
            '<strong>' +
            esc(f.path) +
            '</strong><span class="right">' +
            f.claims.length +
            ' claim' +
            (f.claims.length === 1 ? '' : 's') +
            (f.partial ? ' · Partial' : '') +
            '</span>' +
            icon('chev'),
          'file',
        ),
      )
      .join('');
  }
  function workspace() {
    const m = right,
      r = selected,
      proposals = versions.filter((x) => x !== r && !['current', 'rejected'].includes(x.state)).slice(0, 3);
    return `<div class="grid"><div class="stack"><section class="card pad">
    <div class="between"><h2>${esc(r.title)}</h2></div>
    <div class="metric"><div><b>${m.files.size}</b><small>Lean file${m.files.size === 1 ? '' : 's'}</small></div><div><b>${m.claims.size}</b><small>Recorded claim${m.claims.size === 1 ? '' : 's'}</small></div>
    <div><b>${m.affected.size}</b><small>Admission impact</small></div></div>
    <div class="between divide top">${info?.lab ? verifyControl() : '<small>Imported records · No independent verification</small>'}${btn('tab:1', 'History ' + icon('arrow'))}</div></section>
    <section class="card"><div class="head between"><h2>Files · R${r.num}</h2>${search('find', 'Find a claim')}</div>
    <div class="list" id="list">${files(m)}</div></section>${revisionNotes(info, r)}</div>
    <div class="stack">${proposals
      .map(
        (
          proposal,
        ) => `<section class="card pad ${proposal.state === 'proposal' ? 'note' : 'risk'}">${badge(proposal)}
    <h2>${esc(proposal.title)}</h2><p>${proposal.state.endsWith('conflict') ? 'The shared revision moved. Both versions are preserved.' : proposal.state === 'blocked' ? 'Check for admissions or incomplete records.' : 'Saved separately for review.'}</p>
    ${btn('review:' + proposal.num, 'Review revision ' + icon('arrow'), 'btn primary')}</section>`,
      )
      .join('')}
    ${researchSummary()}${environment(m)}<section class="card pad"><h3>${vscode ? 'Local files stay private' : 'Read-only source'}</h3>
    <p>${vscode ? 'Use Glitnir: Share Lake Project Revision… to submit a saved proof or share a revision. Reviewing never changes your checkout.' : 'Use Glitnir in VS Code to share saved Lake revisions. Access is granted separately for each revision.'}</p></section></div></div>`;
  }
  function timeline() {
    return (
      '<div class="grid"><div class="timeline">' +
      versions
        .map(
          (r) => `<div class="point"><section class="card pad">
   <div class="between">${badge(r)}<small>${parent(r) ? 'Based on R' + parent(r).num : r.hidden_base ? 'Base not shared' : 'Initial snapshot'} · ${r.id.slice(0, 12)}</small></div>
   <h2>${esc(r.title)}</h2><p>${new Date(r.created * 1000).toLocaleString()}</p>
   <div class="between divide">${btn('open:' + r.num, 'Browse files')}${parent(r) || (current && r !== current) ? btn('review:' + r.num, 'Compare ' + icon('arrow')) : ''}</div>
   </section></div>`,
        )
        .join('') +
      '</div><div class="stack"><section class="card pad note"><h2>Compare revisions</h2><p>Choose any two saved revisions. Conflicting edits stay separate from the current revision.</p>' +
      btn('tab:2', 'Choose revisions ' + icon('arrow'), 'btn primary') +
      '</section>' +
      environment(right) +
      '</div></div>'
    );
  }
  const choose = (id, r) =>
    '<select aria-label="' +
    id +
    '" id="' +
    id +
    '">' +
    versions
      .map(
        (x) => '<option value="' + x.num + '" ' + (r === x ? 'selected' : '') + '>' + label(x) + '</option>',
      )
      .join('') +
    '</select>';
  function warning(m) {
    const n = m.affected.size;
    let alerts = '';
    if (n)
      alerts += `<div class="alert bad">${icon('warn')}<div><b>Admission affects ${n} recorded claims</b><div>${m.direct.size} with explicit admission text · ${n - m.direct.size} additional claims at risk</div></div>${btn('affected', 'View impact ' + icon('arrow'))}</div>`;
    if (m.missingStatements)
      alerts += '<div class="alert bad">Missing statement fingerprints · ' + m.missingStatements + '</div>';
    if (m.unexpected.size)
      alerts +=
        '<div class="alert bad">Nonstandard axioms · ' + [...m.unexpected].map(esc).join(', ') + '</div>';
    if (m.incompleteRecords)
      alerts += '<div class="alert bad">Incomplete or stale claim records. Impact may be incomplete.</div>';
    const known = new Set([...m.direct].map((id) => m.claims.get(id).path));
    const suspect = m.warnings.filter((path) => !known.has(path));
    if (suspect.length)
      alerts +=
        '<div class="alert bad">' +
        icon('warn') +
        'Review required · ' +
        'Possible admission in ' +
        suspect.map(esc).join(', ') +
        '</div>';
    return alerts;
  }
  function diff(a, b, startA = 1, startB = 1, hunk = false) {
    const old = a === undefined ? [] : a.split('\n'),
      next = b === undefined ? [] : b.split('\n');
    if (!hunk && old.length === next.length && old.length > 12) {
      const hunks = [];
      for (let i = 0; i < old.length; i++) {
        if (old[i] === next[i]) continue;
        const start = i;
        while (i + 1 < old.length && old[i + 1] !== next[i + 1]) i++;
        hunks.push(
          '<div class="head">L' +
            (startA + start) +
            '</div>' +
            diff(
              old.slice(start, i + 1).join('\n'),
              next.slice(start, i + 1).join('\n'),
              startA + start,
              startB + start,
              true,
            ),
        );
      }
      return hunks.join('');
    }
    let first = 0,
      last = 0;
    while (first < old.length && old[first] === next[first]) first++;
    while (
      last < Math.min(old.length, next.length) - first &&
      old[old.length - 1 - last] === next[next.length - 1 - last]
    )
      last++;
    const line = (t, i, s, c) =>
      '<div class="line ' + c + '"><span>' + i + '</span><i>' + s + '</i>' + esc(t) + '</div>';
    let html = '';
    if (first > 0) html += line(old[first - 1], startA + first - 1, '', '');
    for (let i = first; i < old.length - last; i++) html += line(old[i], i + startA, '−', 'minus');
    for (let i = first; i < next.length - last; i++)
      html += line(next[i], i + startB, '+', /\b(sorry|admit|sorryAx)\b/.test(next[i]) ? 'extra' : 'plus');
    if (last) html += line(next[next.length - last], next.length - last + startB, '', '');
    return '<div class="diff">' + html + '</div>';
  }
  function additions(before, after) {
    const known = new Set(before);
    return after.filter((name) => !known.has(name));
  }

  function dependencyDelta(c) {
    if (!c.a || !c.b) return '';
    const added = additions(c.a.uses, c.b.uses);
    const removed = additions(c.b.uses, c.a.uses);
    return (
      (added.length ? '<br>Added dependencies · ' + added.map(esc).join(', ') : '') +
      (removed.length ? '<br>Removed dependencies · ' + removed.map(esc).join(', ') : '')
    );
  }

  function newAssumptions() {
    const names = new Set();
    let count = 0;
    for (const { a, b } of changes) {
      if (!a || !b) continue;
      const added = additions(a.axioms, b.axioms).filter((name) => name !== 'sorryAx');
      if (added.length) count++;
      for (const name of added) names.add(name);
    }
    return count
      ? '<p class="assumptions"><strong>Newly recorded axioms</strong> · ' +
          [...names].map(esc).join(', ') +
          ' across ' +
          count +
          (count === 1 ? ' claim' : ' claims') +
          '</p>'
      : '';
  }

  function comparison() {
    const m = right,
      c = changes[pick];
    const changedFiles = [...new Set([...left.files.keys(), ...m.files.keys()])].filter(
      (k) => left.files.get(k)?.digest !== m.files.get(k)?.digest,
    );
    const config = [
      ...new Set([...Object.keys(left.snapshot.config), ...Object.keys(m.snapshot.config)]),
    ].filter((k) => left.snapshot.config[k] !== m.snapshot.config[k]);
    const conflict = selected.state.endsWith('conflict');
    const filters = `<div class="between"><div class="row revisions">${choose('From', base)} → ${choose('To', selected)}</div>
   <span class="muted">${changedFiles.length} changed file${changedFiles.length === 1 ? '' : 's'} · ${config.length ? 'Lake inputs changed' : 'Lake inputs unchanged'}</span></div>
   <div class="top"></div>${conflict ? '<div class="alert bad">Conflict · R' + selected.num + ' was saved separately. Your checkout and the shared head are intact.' + (parent(selected) ? btn('parent', 'Compare with base') : '') + '</div>' : ''}${warning(m)}
   ${config.length ? '<div class="alert bad">' + btn('config', 'Review changed inputs · ' + config.map(esc).join(', ')) + '</div>' : ''}`;
    let details = '';
    if (c) {
      const item = c.b || c.a,
        affected = (c.b ? m : left).impact(c.id);
      const from = c.a?.text,
        to = c.b?.text;
      const content =
        from === to
          ? '<div class="pad">Source unchanged · Recorded evidence changed</div>'
          : diff(from, to, c.a?.start, c.b?.start);
      const info = (x) =>
        x ? esc(x.status) + ' · ' + (x.axioms.map(esc).join(', ') || 'No recorded axioms') : 'No record';
      details = `<section class="card" tabindex="-1" id="change-detail" aria-label="Selected change"><div class="head between"><h2>${esc(item.name)}</h2>${pill(c.risk ? (m.direct.has(c.id) ? 'Admission' : 'Admission risk') : c.same ? 'Same recorded statement' : c.kind, c.risk ? 'bad' : '')}</div>
    ${content}<div class="head divide"><small>R${base.num} · ${info(c.a)}<br>R${selected.num} · ${info(c.b)}${dependencyDelta(c)}</small></div>
    <div class="head between">${btn('back-to-changes', 'Back to changes')}<span>${esc(item.path)} · L${item.start}</span>${btn('source', 'View source ' + icon('arrow'))}</div></section>
    <section class="card pad"><div class="between"><h2>Dependency impact</h2>${btn('impact', 'Inspect ' + affected.length + ' ' + icon('arrow'))}</div>
    <p>${affected.length} other ${affected.length === 1 ? 'claim depends' : 'claims depend'} on this declaration in R${c.b ? selected.num : base.num}.</p>
    <div class="row path">${affected
      .slice(0, 4)
      .map((x, i) => btn('related:' + i, esc(x.name), 'pill'))
      .join('')}</div></section>`;
    }
    const edited = changes.filter((change) => change.a?.text !== change.b?.text).length;
    return (
      filters +
      reviewBox() +
      `<div class="grid comp"><div class="stack"><section class="card">
   <div class="head"><h3>Changes · ${changes.length}</h3><small>Source edits · ${edited}</small>${c ? btn('selected-change', 'View selected change') : ''}</div>
   <div class="scroll">${changes.map((x, i) => btn('pick:' + i, icon(x.risk ? 'warn' : 'edit') + '<span><code>' + esc((x.b || x.a).name) + '</code><small>' + x.kind + (x.risk && !m.direct.has(x.id) ? ' · Admission risk' : '') + '</small></span>', 'entry ' + (pick === i ? 'active ' : '') + (x.risk ? 'warn' : ''))).join('')}</div></section>
   <section class="card"><div class="head"><h3>Changed files</h3></div><div class="scroll">${changedFiles.map((name, i) => btn('diff:' + i, esc(name), 'file')).join('')}</div></section></div>
   <div class="stack">${details || '<div class="card pad">No changed claim records. Review any source or Lake changes separately.</div>'}</div></div>`
    );
  }
  function modal(title, body) {
    request = undefined;
    chooseAction = undefined;
    dialog.dataset.revision = selected.id;
    dialog.innerHTML =
      '<div class="head between"><h2>' +
      esc(title) +
      '</h2><button aria-label="Close" data-action="close">' +
      icon('close') +
      '</button></div>' +
      body;
    if (!dialog.open) dialog.showModal();
    else dialog.querySelector('[data-action="close"]').focus();
  }
  function results(items, q, inside = true) {
    const matches = items.filter((c) =>
      (c.name + ' ' + c.path).toLowerCase().includes(q.toLowerCase().trim()),
    );
    if (inside) dialogRows = matches;
    else rows = matches;
    return (
      matches
        .map((c, i) =>
          btn(
            (inside ? 'dialogClaim:' : 'claim:') + i,
            '<code>' +
              esc(c.name) +
              '</code><small class="right">' +
              esc(c.path) +
              ' · L' +
              c.start +
              '</small>',
            'file',
          ),
        )
        .join('') || '<p class="pad">No matching recorded claims</p>'
    );
  }
  function browse(title, items) {
    modal(
      title + ' · ' + items.length,
      '<div class="head">' +
        search('query', 'Filter claims') +
        '</div><div class="body">' +
        results(items, '') +
        '</div>',
    );
    const input = dialog.querySelector('input');
    input.oninput = () => (dialog.querySelector('.body').innerHTML = results(items, input.value));
    input.focus();
  }
  function revisionNotes(info, r) {
    if (!info) return '';
    return `<section class="card pad"><div class="between"><h2>Research notes · R${r.num}</h2>${info.role === 'owner' ? btn('access', 'Manage access') : pill(info.role === 'propose' ? 'Can propose proofs' : info.role === 'note' ? 'Can add notes' : 'Read only')}</div>
    ${
      info.notes.length
        ? info.notes
            .slice()
            .reverse()
            .map((n, i) =>
              btn(
                'jump:' + (info.notes.length - 1 - i),
                '<span><code>' +
                  esc(n.claim) +
                  '</code><small>' +
                  esc(kinds[n.kind] || n.kind) +
                  ' · ' +
                  esc(n.author || 'Contributor') +
                  '</small><span class="note-text">' +
                  esc(n.text) +
                  '</span></span>',
                'file',
              ),
            )
            .join('')
        : '<p>Find a claim above to see its source and research notes.</p>'
    }
    </section>`;
  }
  function access() {
    modal(
      'Share R' + selected.num,
      `<div class="pad stack"><p>Share all files, configuration and linked notes in this revision only. Readers can copy source and see the parent revision ID. Proposers can also see their submissions and your decision reasons while permission is active.</p>
   <label>GitHub username<input id="login" placeholder="@username" autocomplete="off"></label>
   <select aria-label="Permission" id="role"><option value="read">Read only</option><option value="note">Can add notes</option><option value="propose">Can propose proofs and add notes</option></select>
   ${btn('grant', 'Share revision', 'btn primary')}
   ${info.readers.map((r, i) => '<div class="between"><b>' + esc(r.login || r.id) + '</b>' + esc(r.role === 'propose' ? 'Can propose proofs' : r.role === 'note' ? 'Can add notes' : 'Read only') + (info.lab && !info.lab.unsupported ? btn('allowance:' + i, 'Checks · ' + esc(r.remaining ?? 0)) : '') + btn('revoke:' + i, 'Revoke') + '</div>').join('')}
   <small role="alert"></small></div>`,
    );
  }
  let info,
    activeClaim,
    privateNotes = [];
  function show(c) {
    activeClaim = c;
    privateNotes = [];
    const r = right.claims.get(c.id) === c ? selected : base;
    const here = r === selected && info;
    const notes = here ? info.notes.filter((n) => n.path === c.path && n.claim === c.name) : [];
    modal(
      c.name,
      `<div class="pad stack"><small>R${r.num} · ${esc(c.path)} · L${c.start} · Recorded ${esc(c.status)}</small><pre>${esc(c.text)}</pre>
    ${
      here
        ? `${canLaunch() ? '<div class="row work-actions">' + btn('ask', 'Ask Odin', 'btn primary') + btn('study', 'Start study', 'btn') + btn('protect', protectedClaim(c) ? 'Remove protection' : 'Protect statement') + '</div>' : ''}
    <h3>Research notes · ${notes.length}</h3>
    ${notes.map((n) => '<article><small>' + esc(n.author || 'Contributor') + ' · ' + esc(kinds[n.kind] || n.kind) + '</small><p class="note-text">' + esc(n.text) + '</p></article>').join('')}
    ${
      ['read', 'submitted'].includes(info.role)
        ? '<small>Read only</small>'
        : `<small>Visible to everyone with access to R${r.num}. Notes stay on this revision.</small>
    <select aria-label="Note type" id="kind">${['note', 'question', 'conjecture', 'counterexample', 'dead_end', 'reference'].map((k) => '<option value="' + k + '">' + kinds[k] + '</option>').join('')}</select>
    <textarea id="note" aria-label="Research note" rows="3" maxlength="600" placeholder="Add a research note…"></textarea>
    <div class="between">${btn('note', 'Add note', 'btn primary')}${info.role === 'owner' ? btn('private', 'Link existing note') : ''}</div><div id="private"></div>`
    }`
        : '<small>Browse this revision to see its notes.</small>'
    }<small role="alert"></small></div>`,
    );
  }
  // The write outlives its dialog. Wait for any newer dialog or navigation
  // to finish before reloading history at the user's current selection.
  let savingDecision, failedDecision;
  function refreshDecision() {
    if (!savingDecision?.settled || dialog.open || root.inert) return;
    savingDecision = undefined;
    return init(tab, { to: selected.id, from: base?.id });
  }
  dialog.addEventListener('close', refreshDecision);
  async function act(key, i) {
    if (!dialog.open || root.inert || dialog.dataset.revision !== selected.id) return;
    const val = (id) => dialog.querySelector('#' + id).value.trim();
    const r = selected,
      target = activeClaim;
    let action = { op: key };
    const deciding = ['accept', 'reject'].includes(key);
    if (deciding) {
      if (savingDecision && !savingDecision.settled) return;
      action.text = val('reason');
      if (!action.text) {
        dialog.querySelector('[role=alert]').textContent = 'Enter a reason.';
        return;
      }
      failedDecision = undefined;
      savingDecision = { num: r.num, settled: false };
      render();
    }
    if (key === 'grant') Object.assign(action, { login: val('login'), role: val('role') });
    if (key === 'revoke') action.reader = info.readers[i].id;
    if (key === 'link' || key === 'note') {
      Object.assign(action, { claim: target.name, path: target.path });
      if (key === 'note') Object.assign(action, { text: val('note'), kind: val('kind') });
      else action.note_id = privateNotes[i].id;
    }
    const alert = dialog.querySelector('[role=alert]');
    const controls = dialog.querySelectorAll('input,textarea,select,button:not([data-action=close])');
    for (const control of controls) control.disabled = true;
    alert.textContent = key === 'private' ? 'Loading…' : 'Saving…';
    try {
      const data = await load(r.id, action);
      if (deciding) {
        if (alert.isConnected && dialog.open) dialog.close();
        savingDecision.settled = true;
        return refreshDecision();
      }
      if (r !== selected || !alert.isConnected || !dialog.open) return;
      if (key === 'private') {
        privateNotes = data.private;
        dialog.querySelector('#private').innerHTML = privateNotes.length
          ? '<p>Linking shares this note with everyone on this revision.</p>' +
            privateNotes
              .map((n, j) =>
                btn('link:' + j, 'Share ' + esc(kinds[n.kind] || n.kind) + ' · ' + esc(n.text), 'file'),
              )
              .join('')
          : 'No private project notes found.';
        return;
      }
      info = { ...data, lab: info.lab };
      render();
      if (key === 'grant' || key === 'revoke') access();
      else show(target);
    } catch {
      if (deciding) {
        // The server may have committed before the response was lost.
        failedDecision = r.id;
        savingDecision.settled = true;
        if (!alert.isConnected || !dialog.open) return refreshDecision();
      }
      alert.textContent = deciding
        ? 'Could not confirm the decision. Close to check its status.'
        : key === 'grant'
          ? 'Check the GitHub username and linked Gimle account.'
          : 'Could not save or load. Check your input and revision access.';
    } finally {
      for (const control of controls) control.disabled = false;
      if (alert.textContent === 'Loading…') alert.textContent = '';
    }
  }
  const kinds = {
    question: 'Question',
    conjecture: 'Conjecture',
    dead_end: 'Failed attempt',
    counterexample: 'Counterexample',
    decision: 'Decision',
    note: 'Note',
    reference: 'Reference',
  };
  let query = '',
    typeFilter = '';
  function memoryPage() {
    return `<section class="card"><div class="head between"><h2>Research memory</h2><div class="row">${search('memorySearch', 'Search memory')}
      <select aria-label="Filter by kind" id="memoryKind"><option value="">All types</option>${Object.entries(
        kinds,
      )
        .map(([k, v]) => '<option value="' + k + '">' + v + '</option>')
        .join('')}</select></div></div>
      <div id="records"></div></section>`;
  }
  function filterMemory() {
    const html = (history.memory || [])
      .map((n, i) => {
        const r = versions.find((v) => v.id === n.version);
        if (!r || (typeFilter && n.kind !== typeFilter)) return '';
        const kind = kinds[n.kind] || 'Note';
        if (
          ![kind, n.text, n.author, n.claim, n.path, r.title, 'R' + r.num]
            .join(' ')
            .toLowerCase()
            .includes(query.trim().toLowerCase())
        )
          return '';
        return btn(
          'memory:' + i,
          `<span>${pill(kind)} <code>${esc(n.claim)}</code><span class="note-text">${esc(n.text)}</span><small>R${r.num} · ${esc(n.path)} · ${esc(n.author || 'Contributor')} · ${new Date(n.created * 1000).toLocaleDateString()}</small></span>${icon('chev')}`,
          'file',
        );
      })
      .join('');
    root.querySelector('#records').innerHTML =
      html || '<p class="pad">No matching notes or decisions in your accessible revisions.</p>';
  }
  async function openMemory(item) {
    const target = versions.find((v) => v.id === item.version);
    if (!target) return;
    if (item.kind === 'decision' && parent(target)) return go(2, target, parent(target));
    await go(0, target, parent(target) || null);
    if (selected === target && root.querySelector('#find')) {
      const claim = [...right.claims.values()].find((c) => c.name === item.claim && c.path === item.path);
      if (claim) show(claim);
    }
  }
  function reviewBox() {
    const s = selected.submission;
    if (!s) return '';
    const claim = changes[pick]?.b;
    const reviewing = parent(selected) === base && claim?.path === s.path && claim?.name === s.claim;
    const safe = !right.partial && !right.affected.size && !right.warnings.length;
    const needsCheck = (s.odin || protectedBase.length || latestCheck()) && !checkedReceipt();
    const canAccept =
      safe &&
      !needsCheck &&
      selected.state === 'proposal' &&
      parent(selected) === current &&
      current === base;
    let actions = '';
    if (s.decision) actions = pill(s.decision === 'accept' ? 'Accepted' : 'Declined');
    else if (history.owner) {
      if (savingDecision)
        actions = '<small role="status">Saving decision on R' + esc(savingDecision.num) + '…</small>';
      else if (reviewing)
        actions =
          btn('decline', 'Decline', 'btn') + (canAccept ? btn('approve', 'Accept proof', 'btn primary') : '');
      else if (parent(selected)) actions = btn('parent', 'Review proposed change', 'btn');
      if (failedDecision === selected.id)
        actions += '<small role="alert">Could not confirm the decision. Check before retrying.</small>';
    }
    return `<section class="card pad review-box"><div class="between"><div><small>${s.odin ? 'Odin proof' : 'Proof proposal'} · ${esc(s.author || 'Contributor')}</small><h2>${esc(s.claim)}</h2></div><div class="row work-actions">${info?.lab && (!s.decision || checkedReceipt()) ? verifyControl() : ''}${actions}${syncButton()}</div></div>
    <p>${s.decision ? esc(s.reason) : selected.state === 'proposal' && needsCheck ? 'Independent verification is required before acceptance.' : safe && selected.state === 'proposal' ? 'Review the proof and assumptions. ' + (changes.length > 1 ? 'Other changed records · ' + (changes.length - 1) + '. ' : '') + (checkedReceipt() ? 'Independent revision check passed.' : 'No independent verification.') : 'This proposal cannot advance the shared revision.'}</p>${parent(selected) === base ? newAssumptions() + protectionImpact() : ''}</section>`;
  }
  function decision(accept) {
    const label = accept ? 'Accept proof' : 'Decline proposal';
    modal(
      label + ' · R' + selected.num,
      `<div class="pad stack"><strong>${esc(selected.submission.claim)}</strong>${accept ? newAssumptions() : ''}
      <p>${accept ? 'This makes R' + selected.num + ' current for the whole project. It does not update local files or independently verify the proof.' : 'The proposal will remain in history.'} Your reason will be visible with this proposal.</p>
      <textarea id="reason" aria-label="Decision reason" maxlength="600" placeholder="Why are you making this decision?" rows="3"></textarea>
      ${btn(accept ? 'accept' : 'reject', label, 'btn primary')}<small role="alert"></small></div>`,
    );
  }

  // A candidate check covers a proof attempt. Only a separate revision check
  // can vouch for project inputs, and the decision still belongs to the owner.
  let protectedBase = [];
  function protectionImpact() {
    if (!protectedBase.length) return '';
    const changed = new Set();
    for (const change of changes) {
      if (change.a?.text === change.b?.text) continue;
      changed.add(change.id);
      for (const item of [...left.impact(change.id), ...right.impact(change.id)]) changed.add(item.id);
    }
    const affected = protectedBase.filter((c) =>
      changed.has(c.path.slice(0, -5).replaceAll('/', '.') + ':' + c.claim),
    );
    return (
      '<p>Protected claims · ' +
      protectedBase.length +
      ' · In recorded impact · ' +
      affected.length +
      (affected.length ? ' (' + affected.map((c) => esc(c.claim)).join(', ') + ')' : '') +
      '</p>'
    );
  }
  function latestCheck(details = info) {
    const lab = details?.lab;
    if (lab && 'latestCheck' in lab) return lab.latestCheck;
    return lab?.jobs.find((job) => job.kind === 'verify' && job.state !== 'cancelled');
  }
  function checkedReceipt(r = selected, details = info, model = right) {
    const job = latestCheck(details),
      receipt = job?.receipt;
    // A grant can include just the result. In that case history hides the
    // parent, but the immutable snapshot still binds its digest.
    const expected = r.submission ? (r.hidden_base ? model?.snapshot.base : r.base) : r.id;
    return job?.state === 'checked' &&
      receipt?.version === r.id &&
      /^[a-f0-9]{64}$/.test(expected) &&
      receipt.base === expected &&
      /^[a-f0-9]{64}$/.test(receipt.digest)
      ? receipt
      : null;
  }
  // Never infer assumptions for a generated proof from the revision it replaces.
  async function replayModel(r, details, m) {
    const receipt = checkedReceipt(r, details, m);
    if (!receipt) return m;
    const evidence = await load(r.id, { op: 'evidence' });
    const record = evidence.checks?.[0];
    if (
      evidence.version !== r.id ||
      record?.version !== r.id ||
      record.base !== receipt.base ||
      record.worker !== receipt.worker ||
      record.files.length !== m.files.size
    )
      throw Error();
    const reports = new Map(record.files.map((f) => [f.path, f]));
    const files = m.snapshot.files.map((f) => {
      const report = reports.get(f.path);
      if (
        !report ||
        f.digest !== report.digest ||
        f.claims.length !== report.claims.length ||
        f.claims.some((c, i) =>
          ['name', 'canonical', 'start', 'end'].some((k) => c[k] !== report.claims[i][k]),
        )
      )
        throw Error();
      return { ...f, claims: report.claims, partial: false };
    });
    return graph({ ...m.snapshot, files });
  }
  const cancellable = (job) => ['queued', 'running'].includes(job?.state);
  const running = (job) => cancellable(job) || job?.state === 'checking';
  const canLaunch = () => info?.lab && info.role === 'owner' && current === selected;
  function verifyControl() {
    const job = latestCheck();
    if (checkedReceipt()) return btn('receipt', icon('tick') + ' Revision checked', 'pill good');
    if (running(job))
      return tab === 4
        ? pill('Verification ' + esc(job.state))
        : btn('tab:4', 'Verification ' + esc(job.state) + ' ' + icon('arrow'));
    if (info?.lab?.unsupported)
      return '<small>Verification unavailable. ' + esc(info.lab.unsupported) + '</small>';
    if (info?.lab?.canVerify) return btn('verify', job ? 'Retry verification' : 'Verify revision', 'btn');
    return '<small>No independent verification</small>';
  }
  function researchSummary() {
    if (!info?.lab) return '';
    const check = latestCheck();
    const n =
      info.lab.jobs.filter(running).length +
      Number(running(check) && !info.lab.jobs.some((job) => job.id === check.id));
    const waiting = info.lab.jobs.filter((j) => ['paused', 'ready'].includes(j.state)).length;
    return `<section class="card pad"><div class="between"><h2>Research · R${selected.num}</h2>${btn('tab:4', 'Activity ' + icon('arrow'))}</div>
    ${n || waiting ? '<p>' + [n && n + ' in progress', waiting && waiting + ' awaiting review'].filter(Boolean).join(' · ') + '</p>' : ''}
    ${canLaunch() ? '<p>Ask for a proof or compare two approaches.</p><div class="row work-actions">' + btn('choose-proof', 'Ask Odin', 'btn primary') + btn('choose-study', 'Start study', 'btn') + '</div>' : ''}
    <div class="row work-actions">${btn('export', 'Export revision')}${syncButton()}</div></section>`;
  }
  function syncButton() {
    return vscode &&
      info?.role === 'owner' &&
      selected === current &&
      selected.submission?.decision === 'accept' &&
      selected.base
      ? btn('sync', 'Apply locally…')
      : '';
  }
  function jobCard(job, i) {
    const failed = ['cancelled', 'failed', 'rejected', 'unavailable'].includes(job.state);
    const study = job.kind === 'study';
    const title = study ? 'Study' : job.kind === 'proof' ? 'Odin proof' : 'Revision check';
    let actions = '';
    if (job.proposal) {
      const proposed = versions.find((v) => v.id === job.proposal);
      if (proposed) actions += btn('review:' + proposed.num, 'Review R' + proposed.num + ' ' + icon('arrow'));
    }
    if (canLaunch() && job.kind === 'proof' && job.state === 'ready' && !job.proposal)
      actions += btn('stage:' + i, 'Create proposal', 'btn primary');
    if (canLaunch() && job.state === 'paused' && study) actions += btn('resume:' + i, 'Resume study', 'btn');
    if (info.role === 'owner' && cancellable(job)) actions += btn('cancel:' + i, 'Cancel');
    if (checkedReceipt() && job.id === latestCheck()?.id) actions += btn('receipt', 'View receipt');
    return `<article class="card pad" data-job="${esc(job.id)}"><div class="between"><h3>${title}${job.claim ? ' · <code>' + esc(job.claim) + '</code>' : ''}</h3>
      ${pill(job.state === 'ready' ? 'Candidate ready' : job.state === 'checking' ? 'Checking candidate' : esc(job.state.charAt(0).toUpperCase() + job.state.slice(1)), failed ? 'bad' : job.state === 'checked' ? 'good' : '')}</div>
      <small>${esc(new Date(job.created * 1000).toLocaleString())}${job.path ? ' · ' + esc(job.path) : ''}${study ? ' · Rounds ' + esc(job.rounds ?? 0) + ' · Proof budget ' + esc(job.budget) : ''}</small>
      ${job.detail ? '<p class="note-text">' + esc(job.detail) + '</p>' : ''}
      ${(job.results || []).map((result) => '<details><summary>' + esc(result.agent) + '</summary><p class="note-text">' + esc(result.detail) + '</p></details>').join('')}
      ${actions ? '<div class="row work-actions">' + actions + '</div>' : ''}</article>`;
  }
  function researchPage() {
    if (!info?.lab) return workspace();
    const { jobs, remaining } = info.lab;
    const pending = jobs.some(running) || running(latestCheck());
    return `<div class="grid work-grid"><div class="stack" id="activity">
      <div class="between"><h2>Activity · R${selected.num}</h2><small role="status">${pending ? 'Updating automatically' : 'Saved activity'}</small></div>
      ${jobs.map(jobCard).join('') || '<section class="card pad"><h3>No activity yet</h3><p>Proof requests, studies and independent checks for this revision will appear here.</p></section>'}
      </div><div class="stack">
      ${canLaunch() ? `<section class="card pad"><h2>Work with Odin</h2><p>Choose a claim from this revision. Review the result before changing shared files.</p><div class="row work-actions">${btn('choose-proof', 'Ask Odin', 'btn primary')}${btn('choose-study', 'Start study', 'btn')}</div></section>` : ''}
      <section class="card pad"><h2>Glitnir Verify</h2><p>Check all saved modules and their inputs on the project owner’s worker.</p>
      ${info.role !== 'owner' ? '<p>Checks remaining · ' + esc(remaining) + '</p>' : ''}
      <div class="row work-actions">${verifyControl()}${info.role === 'owner' ? btn('access', 'Manage access') : ''}</div></section>
      <section class="card pad"><h2>Revision R${selected.num}</h2><small>${esc(selected.id.slice(0, 12))}</small><div class="row work-actions">${selected.submission && parent(selected) ? btn('review:' + selected.num, selected.submission.decision ? 'View comparison' : 'Review proposal', 'btn primary') : ''}${btn('export', 'Export revision')}${syncButton()}</div></section></div></div>`;
  }

  function receiptDialog() {
    const x = checkedReceipt();
    if (!x) return;
    modal(
      'Verification receipt · R' + selected.num,
      `<div class="pad stack">
      <strong>${esc(x.files)} file${x.files === 1 ? '' : 's'} · ${esc(x.claims)} claim${x.claims === 1 ? '' : 's'}</strong>
      <p>${Number.isInteger(x.queueSeconds) ? 'Queue · ' + x.queueSeconds + ' s · ' : ''}Worker time · ${esc(x.elapsed)} s<br>Axioms · ${x.axioms.map(esc).join(', ') || 'None'}</p>
      <details><summary>Worker and revision details</summary><p>Worker · ${esc(x.worker)}</p><div>Revision<pre>${esc(x.version)}</pre></div>
      ${x.base ? '<div>Base<pre>' + esc(x.base) + '</pre></div>' : ''}
      <div>Evidence digest<pre>${esc(x.digest)}</pre></div></details>
      <div class="row work-actions">${btn('export', 'Export revision with evidence')}${info.lab.canVerify && !info.lab.unsupported ? btn('verify', 'Recheck revision') : ''}</div></div>`,
    );
  }
  let chooseAction, request;
  function protectedClaim(target) {
    return info.lab.protected.some((x) => x.path === target.path && x.claim === target.name);
  }
  function launchDialog(op, target) {
    const study = op === 'study';
    const choices = study ? ['codex', 'mixed'] : info.lab.agents;
    const title = study ? 'Start study' : 'Ask Odin';
    const options = choices
      .map(
        (a) =>
          `<label class="radio"><input type="radio" name="agent" value="${esc(a)}">${study ? (a === 'mixed' ? 'Codex and Claude' : 'Codex on both teams') : esc(a)}</label>`,
      )
      .join('');
    workDialog(
      op,
      title,
      `<div><strong>${esc(target.name)}</strong><small> · ${esc(target.path)} · L${target.start}</small><pre class="preview">${esc(target.text)}</pre></div>
      ${study ? '<p>Two teams will investigate the same goal. Research turns are separate from the proof budget.</p>' : ''}
      ${info.lab.unsupported ? '<p>Independent revision verification is unavailable. ' + esc(info.lab.unsupported) + ' An Odin proposal cannot be accepted until verification succeeds.</p>' : ''}
      ${
        choices.length
          ? `<label>Lake project name on the runner<input id="alias" maxlength="48" autocomplete="off"></label>
      <fieldset><legend>${study ? 'Research teams' : 'Choose an agent'}</legend>${options}</fieldset>
      ${study ? '<label>Proof attempts across all rounds (3–16)<input id="budget" type="number" min="3" max="16" value="4"></label>' : ''}
      <p>Send this entire saved Lean file to Odin and its runners. Agent costs may apply. You will review any edit before acceptance.</p>`
          : '<p>Connect an Odin runner for this project, then refresh to see available agents.</p>'
      }`,
      choices.length ? title : '',
      { path: target.path, claim: target.name, request_id: crypto.randomUUID() },
    );
  }
  function workDialog(op, title, body, button, fields = {}) {
    modal(
      title + ' · R' + selected.num,
      `<div class="pad stack">${body}
      <div class="between"><small>${esc(selected.id.slice(0, 12))}</small>${button ? btn('send-' + op, button, 'btn primary') : ''}</div>
      <small role="status"></small><small role="alert"></small></div>`,
    );
    request = { op, ...fields };
  }
  function jobDialog(op, job) {
    const options = {
      stage: [
        'Create proof proposal',
        'Prepare this candidate as a separate revision for review. The shared revision will stay unchanged until you accept.',
        'Create proposal',
      ],
      cancel: ['Cancel job', 'Work already performed may still incur costs.', 'Cancel job'],
      resume: [
        'Resume study',
        'Run one more round within the existing proof budget. Research turns may incur additional costs.',
        'Resume study',
      ],
    };
    const [title, detail, button] = options[op];
    workDialog(
      op,
      title,
      '<strong>' + esc(job.claim || 'Revision check') + '</strong><p>' + detail + '</p>',
      button,
      { job: job.id, ...(op === 'resume' ? { request_id: crypto.randomUUID() } : {}) },
    );
  }
  async function transfer(version, mode) {
    if (vscode) return load(version, undefined, mode);
    if (mode !== 'export') return false;
    const response = await fetch(location.pathname + '/data/' + version, {
      redirect: 'error',
      cache: 'no-store',
    });
    if (!response.ok) throw Error();
    const source = await response.text();
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
    const hash = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
    if (hash !== version) throw Error();
    const evidence = await load(version, { op: 'evidence' });
    if (evidence.version !== version || !dialog.open || request?.op !== 'export' || selected.id !== version)
      throw Error();
    const blob = new Blob([JSON.stringify({ format: 'glitnir.replay/v1', version, source, evidence })], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.download = 'glitnir-' + version.slice(0, 12) + '.json';
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return true;
  }

  async function submitWork(op) {
    if (!dialog.open || root.inert || dialog.dataset.revision !== selected.id || request?.op !== op) return;
    const action = { ...request },
      version = selected.id;
    const notice = dialog.querySelector('[role=status]'),
      alert = dialog.querySelector('[role=alert]');
    alert.textContent = '';
    if (op === 'proof' || op === 'study') {
      const agent = dialog.querySelector('input[name=agent]:checked')?.value;
      const alias = dialog.querySelector('#alias').value.trim();
      const budget = op === 'study' ? dialog.querySelector('#budget').valueAsNumber : 1;
      if (!agent || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(alias)) {
        alert.textContent = 'Enter the enrolled Lake project name and select an agent configuration.';
        return;
      }
      if (op === 'study' && (!Number.isInteger(budget) || budget < 3 || budget > 16)) {
        alert.textContent = 'Choose 3–16 proof attempts.';
        return;
      }
      Object.assign(action, {
        agents: op === 'proof' ? [agent] : agent === 'mixed' ? ['codex', 'claude'] : ['codex'],
        alias,
        budget,
      });
    }
    if (op === 'allowance') {
      action.budget = dialog.querySelector('#allowance').valueAsNumber;
      if (!Number.isInteger(action.budget) || action.budget < 0 || action.budget > 20) {
        alert.textContent = 'Enter a whole number from 0 to 20.';
        return;
      }
    }
    const controls = dialog.querySelectorAll('input,button:not([data-action=close])');
    for (const input of controls) input.disabled = true;
    notice.textContent = 'Working…';
    const moving = op === 'sync' || op === 'export';
    try {
      const result = moving ? await transfer(version, op) : await load(version, action);
      if (!alert.isConnected || !dialog.open || version !== selected.id) return;
      if (result?.cancelled || !result) {
        notice.textContent = 'Cancelled.';
        return;
      }
      if (moving) {
        dialog.close();
        return;
      }
      if (op === 'stage') host.dataset.version = result.version;
      await init(op === 'protect' || op === 'allowance' ? 0 : 4);
    } catch (error) {
      notice.textContent = '';
      alert.textContent =
        error.message ||
        'Unable to confirm this request. Refresh to check activity and access before trying again.';
    } finally {
      for (const input of controls) input.disabled = false;
    }
  }
  // A new job can shift the index of every button while the user is reading.
  // Keep the focus and open team reports with the same job, even after sorting.
  function refreshActivity(data) {
    const active = shadow.activeElement;
    const job = active?.closest('[data-job]')?.dataset.job;
    const action = active?.dataset.action;
    const reports = () => [...root.querySelectorAll('[data-job]')];
    const expanded = new Map(
      reports().map((card) => [
        card.dataset.job,
        [...card.querySelectorAll('details')].map((item) => ({
          open: item.open,
          focused: item.contains(active),
        })),
      ]),
    );
    info = data;
    render();
    let focus;
    for (const card of reports()) {
      const id = card.dataset.job;
      const previous = expanded.get(id);
      if (previous)
        [...card.querySelectorAll('details')].forEach((item, index) => {
          item.open = !!previous[index]?.open;
          if (previous[index]?.focused) focus = item.querySelector('summary');
        });
      if (id === job && action)
        focus = [...card.querySelectorAll('button')].find(
          (button) => button.dataset.action.split(':')[0] === action.split(':')[0],
        );
    }
    if (!job && action) focus = root.querySelector('[data-action="' + action + '"]');
    if (job || action) (focus || root.querySelector('.tabs .on'))?.focus({ preventScroll: true });
  }
  let polling = false;
  setInterval(async () => {
    if (
      tab !== 4 ||
      (!info?.lab?.jobs.some(running) && !running(latestCheck())) ||
      polling ||
      document.visibilityState === 'hidden' ||
      dialog.open ||
      root.inert
    )
      return;
    const token = generation;
    polling = true;
    try {
      const data = await load(selected.id, { op: 'read' });
      if (token !== generation || dialog.open || root.inert || !data.lab) return;
      if (JSON.stringify(data.lab) === JSON.stringify(info.lab)) return;
      const latest = latestCheck(data);
      if (latest?.id !== latestCheck()?.id || latest?.state !== latestCheck()?.state) {
        const updated = await replayModel(selected, data, await model(selected));
        if (token !== generation || dialog.open || root.inert) return;
        right = updated;
      }
      refreshActivity(data);
    } catch {
      if (token === generation) fail();
    } finally {
      polling = false;
    }
  }, 8000);

  function render() {
    const nav = ['Workspace', 'History', 'Compare', 'Memory', ...(info?.lab ? ['Research'] : [])]
      .map((t, i) =>
        btn('tab:' + i, icon(['folder', 'clock', 'compare', 'file', 'branch'][i]) + t, tab === i ? 'on' : ''),
      )
      .join('');
    root.innerHTML = `<div class="between crumb"><div class="row"><strong>∀</strong><b>Glitnir</b> / Projects</div>${btn('reload', 'Refresh')}</div>
  <div class="between title"><div><h1>${esc(history.name)}</h1><p>${current ? 'Shared revision R' + current.num : history.owner ? 'No current revision' : 'Shared with me'} · ${vscode ? 'VS Code' : 'Browser'}${checkedReceipt() ? '' : ' · Recorded results only'}</p></div>${tab === 0 || tab === 2 || tab === 4 ? badge(selected) : ''}</div>
  <div class="tabs">${nav}</div>${tab === 4 ? researchPage() : tab === 3 ? memoryPage() : tab === 2 ? comparison() : tab === 1 ? timeline() : warning(right) + workspace()}`;
    root.querySelector('.tabs .on').setAttribute('aria-current', 'page');
    root.querySelector('.entry.active')?.setAttribute('aria-current', 'true');
    if (tab === 3) {
      const search = root.querySelector('#memorySearch'),
        filter = root.querySelector('#memoryKind');
      search.value = query;
      filter.value = typeFilter;
      search.oninput = () => {
        query = search.value;
        filterMemory();
      };
      filter.onchange = () => {
        typeFilter = filter.value;
        filterMemory();
      };
      filterMemory();
    }
    const input = root.querySelector('#find');
    if (input)
      input.oninput = () =>
        (root.querySelector('#list').innerHTML = input.value
          ? results([...right.claims.values()], input.value, false)
          : files(right));
  }
  function fail() {
    cache.clear();
    root.inert = false;
    dialog.close();
    dialog.replaceChildren();
    root.innerHTML =
      '<section class="card pad">Project unavailable. Check your sign-in and project access. ' +
      btn('reload', 'Retry') +
      '</section>';
  }
  async function go(next, r = selected, b = base, focus = '.tabs .on') {
    const token = ++generation;
    if (next === 2 && b === r) {
      modal('Compare revisions', '<p class="pad">Choose two different revisions.</p>');
      render();
      return;
    }
    if (next === 2 && !b) b = parent(r) || versions.find((x) => x !== r);
    if (next === 2 && !b) {
      modal(
        'Compare revisions',
        '<p class="pad">Share a second revision from VS Code to compare changes.</p>',
      );
      return;
    }
    root.inert = true;
    dialog.close();
    dialog.replaceChildren();
    try {
      const [target, origin, details, baseline] = await Promise.all([
        model(r),
        next === 2 ? model(b) : null,
        history.owner === undefined ? null : load(r.id, { op: 'read' }),
        next === 2 && history.owner !== undefined ? load(b.id, { op: 'read' }) : null,
      ]);
      if (token !== generation) return;
      const [reviewed, previous] = await Promise.all([
        replayModel(r, details, target),
        baseline ? replayModel(b, baseline, origin) : origin,
      ]);
      if (token !== generation) return;
      root.inert = false;
      protectedBase = baseline?.lab?.protected || [];
      info = details;
      tab = next;
      selected = r;
      right = reviewed;
      left = previous;
      base = b;
      changes = left ? compare(left, right) : [];
      pick = Math.max(
        0,
        changes.findIndex(
          (x) => x.b?.path === r.submission?.path && x.b?.name === r.submission?.claim && !!r.submission,
        ),
      );
      if (savingDecision?.settled) return refreshDecision();
      render();
      if (focus) root.querySelector(focus)?.focus();
    } catch {
      if (token === generation) fail();
    }
  }
  async function init(nextTab = tab === 3 || tab === 4 ? tab : 0, { to, from } = {}) {
    const token = ++generation;
    root.inert = true;
    dialog.close();
    dialog.replaceChildren();
    const restoreFocus = !!selected;
    const keep = to || (selected !== current ? selected?.id : null);
    try {
      const data = await load();
      if (token !== generation) return;
      cache.clear();
      history = data;
      versions = data.versions.map((x, i) => ({ ...x, num: x.num ?? data.versions.length - i }));
      current = versions.find((x) => x.id === data.head);
      if (!versions.length) {
        root.inert = false;
        root.innerHTML =
          '<section class="card pad"><h1>' +
          esc(data.name) +
          '</h1><p>No Lake revisions yet. Open the project in VS Code and run Glitnir: Share Lake Project Revision…</p><div class="top">' +
          btn('reload', 'Refresh') +
          '</div></section>';
        return;
      }
      const focus = versions.find((x) => x.id === host.dataset.version);
      delete host.dataset.version;
      const dest = focus || versions.find((r) => r.id === keep) || current || versions[0];
      const previous = dest.id === to && versions.find((x) => x.id === from && x !== dest);
      const origin = previous || (dest.state.endsWith('conflict') ? current : parent(dest));
      let next = focus && origin ? 2 : nextTab;
      if (next === 2 && versions.length < 2) next = 0;
      await go(next, dest, origin || null, restoreFocus ? '.tabs .on' : null);
    } catch {
      if (token === generation) fail();
    }
  }
  shadow.addEventListener('change', (e) => {
    if (e.target.id === 'From' || e.target.id === 'To') {
      const find = (id) => versions.find((x) => x.num === Number(root.querySelector('#' + id).value));
      go(2, find('To'), find('From'), '#' + e.target.id);
    }
  });
  shadow.addEventListener('click', (e) => {
    const action = e.target.closest('button')?.dataset.action;
    if (!action) return;
    const [key, value] = action.split(':'),
      i = Number(value),
      c = changes[pick];
    const r = versions?.find((x) => x.num === i);
    if (key === 'access') return access();
    if (key.startsWith('send-')) return submitWork(key.slice(5));
    if (key === 'receipt') return receiptDialog();
    if (key === 'choose-proof' || key === 'choose-study') {
      browse(
        'Choose a claim from R' + selected.num,
        [...right.claims.values()].filter((c) => c.canonical),
      );
      chooseAction = key.slice(7);
      return;
    }
    if (key === 'ask' || key === 'study') return launchDialog(key === 'ask' ? 'proof' : 'study', activeClaim);
    if (key === 'stage' || key === 'resume' || key === 'cancel') return jobDialog(key, info.lab.jobs[i]);
    if (key === 'verify' && info?.lab?.canVerify && !info.lab.unsupported && !running(latestCheck()))
      return workDialog(
        'verify',
        'Verify revision',
        '<p>Send all ' +
          right.files.size +
          ' saved files and their Lake inputs to the project owner’s enrolled worker. The check runs separately from Odin and leaves the shared revision unchanged.</p>' +
          (info.role === 'owner'
            ? ''
            : '<p>This uses one of your ' + esc(info.lab.remaining) + ' remaining checks.</p>'),
        'Verify revision',
        { request_id: crypto.randomUUID() },
      );
    if (key === 'protect')
      return workDialog(
        'protect',
        'Statement protection',
        '<p>Protecting a claim requires independent verification before accepting any proof proposal based on this revision.</p><p>Change protection for <strong>' +
          esc(activeClaim.name) +
          '</strong> in ' +
          esc(activeClaim.path) +
          '.</p>',
        protectedClaim(activeClaim) ? 'Remove protection' : 'Protect statement',
        {
          path: activeClaim.path,
          claim: activeClaim.name,
          enabled: !protectedClaim(activeClaim),
          request_id: crypto.randomUUID(),
        },
      );
    if (key === 'allowance' && !info.lab.unsupported) {
      const reader = info.readers[i];
      return workDialog(
        key,
        'Share verification',
        '<p>Let ' +
          esc(reader.login || reader.id) +
          ' request checks of this revision on your workers. No credentials are shared.</p><label>Check allowance (0–20)<input id="allowance" type="number" min="0" max="20" value="' +
          esc(reader.remaining ?? 0) +
          '"></label>',
        'Set allowance',
        { reader: reader.id, request_id: crypto.randomUUID() },
      );
    }
    if (key === 'sync')
      return workDialog(
        key,
        'Apply accepted proof',
        '<p>Review and apply the accepted proof in VS Code. Your saved sources must match the base.</p>',
        'Continue',
      );
    if (key === 'export')
      return workDialog(
        key,
        'Export revision',
        '<p>Save all source files, Lake configuration and available verification evidence in a JSON file. Keep this file private unless you intend to share these inputs.</p>',
        'Save revision',
      );
    if (key === 'jump') {
      const note = info.notes[i];
      return show([...right.claims.values()].find((c) => c.name === note.claim && c.path === note.path));
    }
    if (['note', 'link', 'private', 'grant', 'revoke'].includes(key)) return act(key, i);
    if (key === 'memory') return openMemory(history.memory[i]);
    if (key === 'approve' || key === 'decline') return decision(key === 'approve');
    if (key === 'accept' || key === 'reject') return act(key, i);
    if (key === 'reload') return init();
    if (key === 'close') return dialog.close();
    if (key === 'tab' && i === 3) return init(3);
    if (key === 'tab') return i === 0 ? go(0, tab === 4 ? selected : current || versions[0], null) : go(i);
    if (key === 'open') return go(0, r, parent(r) || null);
    if (key === 'review') return go(2, r, r.state.endsWith('conflict') ? current : parent(r) || null);
    if (key === 'parent') return go(2, selected, parent(selected));
    if (key === 'back-to-changes') return root.querySelector('.entry.active').focus();
    if (key === 'selected-change') return root.querySelector('#change-detail').focus();
    if (key === 'pick') {
      const pos = root.querySelector('.scroll').scrollTop;
      pick = i;
      render();
      root.querySelector('.scroll').scrollTop = pos;
      root.querySelector('#change-detail').focus();
      return;
    }
    if (key === 'file') {
      const f = [...right.files.values()][i];
      return modal(f.path, '<div class="pad"><pre>' + esc(f.source) + '</pre></div>');
    }
    if (key === 'config') {
      const cfg = right.snapshot.config,
        old = left?.snapshot.config || {};
      return modal(
        'Lake inputs',
        [...new Set([...Object.keys(old), ...Object.keys(cfg)])]
          .map(
            (k) =>
              '<div class="head">' +
              esc(k) +
              '</div>' +
              (left && old[k] !== cfg[k]
                ? diff(old[k], cfg[k])
                : '<pre class="pad">' + esc(cfg[k]) + '</pre>'),
          )
          .join(''),
      );
    }
    if (key === 'dialogClaim')
      return chooseAction ? launchDialog(chooseAction, dialogRows[i]) : show(dialogRows[i]);
    if (key === 'claim') return show(rows[i]);
    if (key === 'source') return show(c.b || c.a);
    if (key === 'affected')
      return browse(
        'Admission impact',
        [...right.affected].map((k) => right.claims.get(k)),
      );
    if (key === 'impact' || key === 'related') {
      const items = (c.b ? right : left).impact(c.id);
      return key === 'impact' ? browse('Dependent claims', items) : show(items[i]);
    }
    if (key === 'diff') {
      const path = [...new Set([...left.files.keys(), ...right.files.keys()])].filter(
        (k) => left.files.get(k)?.digest !== right.files.get(k)?.digest,
      )[i];
      modal(path, diff(left.files.get(path)?.source, right.files.get(path)?.source));
    }
  });
  init();
})();
