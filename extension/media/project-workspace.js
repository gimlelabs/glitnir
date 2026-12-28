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
      if (data.error) task.reject(Error());
      else task.resolve(data.value);
    });
  async function load(version = '', action) {
    if (vscode)
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        vscode.postMessage({ seq: id, version, action });
        setTimeout(() => {
          if (pending.delete(id)) reject(Error());
        }, 35000);
      });
    const result = action
      ? await fetch(location.pathname + '/' + version + '/collaboration', {
          method: 'POST',
          redirect: 'error',
          cache: 'no-store',
          body: new URLSearchParams({ ...action, csrf: host.dataset.csrf }),
        })
      : await fetch(location.pathname + '/data' + (version ? '/' + version : ''), {
          redirect: 'error',
          cache: 'no-store',
        });
    if (!result.ok) throw Error();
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
    <div class="metric"><div><b>${m.files.size}</b><small>Lean files</small></div><div><b>${m.claims.size}</b><small>Recorded claims</small></div>
    <div><b>${m.affected.size}</b><small>Admission impact</small></div></div>
    <div class="between divide top"><small>Imported records · No independent verification</small>${btn('tab:1', 'History ' + icon('arrow'))}</div></section>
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
    ${environment(m)}<section class="card pad"><h3>${vscode ? 'Local files stay private' : 'Read only'}</h3>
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
   ${info.readers.map((r, i) => '<div class="between"><b>' + esc(r.login || r.id) + '</b>' + esc(r.role === 'propose' ? 'Can propose proofs' : r.role === 'note' ? 'Can add notes' : 'Read only') + btn('revoke:' + i, 'Revoke') + '</div>').join('')}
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
        ? `<h3>Research notes · ${notes.length}</h3>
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
  async function act(key, i) {
    if (!dialog.open || root.inert || dialog.dataset.revision !== selected.id) return;
    const val = (id) => dialog.querySelector('#' + id).value.trim();
    const r = selected,
      target = activeClaim;
    let action = { op: key };
    const deciding = ['accept', 'reject'].includes(key);
    if (deciding) {
      action.text = val('reason');
      if (!action.text) {
        dialog.querySelector('[role=alert]').textContent = 'Enter a reason.';
        return;
      }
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
      if (r !== selected || !alert.isConnected || !dialog.open) return;
      if (deciding) {
        dialog.close();
        host.dataset.version = r.id;
        return init();
      }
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
      info = data;
      render();
      if (key === 'grant' || key === 'revoke') access();
      else show(target);
    } catch {
      alert.textContent = deciding
        ? 'Could not decide. Refresh to check for newer revisions.'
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
    const canAccept =
      safe && selected.state === 'proposal' && parent(selected) === current && current === base;
    const actions = s.decision
      ? pill(s.decision === 'accept' ? 'Accepted' : 'Declined')
      : history.owner && !reviewing && parent(selected)
        ? btn('parent', 'Review proposed change', 'btn')
        : history.owner && reviewing
          ? btn('decline', 'Decline', 'btn') +
            (canAccept ? btn('approve', 'Accept proof', 'btn primary') : '')
          : '';
    return `<section class="card pad review-box"><div class="between"><div><small>Proof proposal · ${esc(s.author || 'Contributor')}</small><h2>${esc(s.claim)}</h2></div><div class="row">${actions}</div></div>
    <p>${s.decision ? esc(s.reason) : safe && selected.state === 'proposal' ? 'Review the proof and assumptions. ' + (changes.length > 1 ? 'Other changed records · ' + (changes.length - 1) + '. ' : '') + 'No independent verification.' : 'This proposal cannot advance the shared revision.'}</p>${parent(selected) === base ? newAssumptions() : ''}</section>`;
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
  function render() {
    const nav = ['Workspace', 'History', 'Compare', 'Memory']
      .map((t, i) =>
        btn('tab:' + i, icon(['folder', 'clock', 'compare', 'file'][i]) + t, tab === i ? 'on' : ''),
      )
      .join('');
    root.innerHTML = `<div class="between crumb"><div class="row"><strong>∀</strong><b>Glitnir</b> / Projects</div>${btn('reload', 'Refresh')}</div>
  <div class="between title"><div><h1>${esc(history.name)}</h1><p>${current ? 'Shared revision R' + current.num : history.owner ? 'No current revision' : 'Shared with me'} · ${vscode ? 'VS Code' : 'Browser'} · Recorded results only</p></div>${tab === 0 || tab === 2 ? badge(selected) : ''}</div>
  <div class="tabs">${nav}</div>${tab === 3 ? memoryPage() : tab === 2 ? comparison() : tab === 1 ? timeline() : warning(right) + workspace()}`;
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
      const [target, origin, details] = await Promise.all([
        model(r),
        next === 2 ? model(b) : null,
        history.owner === undefined ? null : load(r.id, { op: 'read' }),
      ]);
      if (token !== generation) return;
      root.inert = false;
      info = details;
      tab = next;
      selected = r;
      right = target;
      left = origin;
      base = b;
      changes = left ? compare(left, right) : [];
      pick = Math.max(
        0,
        changes.findIndex(
          (x) => x.b?.path === r.submission?.path && x.b?.name === r.submission?.claim && !!r.submission,
        ),
      );
      render();
      if (focus) root.querySelector(focus)?.focus();
    } catch {
      if (token === generation) fail();
    }
  }
  async function init(nextTab = tab === 3 ? 3 : 0) {
    const token = ++generation;
    root.inert = true;
    dialog.close();
    dialog.replaceChildren();
    const restoreFocus = !!selected;
    const keep = selected !== current ? selected?.id : null;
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
      const origin = dest.state.endsWith('conflict') ? current : parent(dest);
      await go(focus && origin ? 2 : nextTab, dest, origin || null, restoreFocus ? '.tabs .on' : null);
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
    if (key === 'tab') return i === 0 ? go(0, current || versions[0], null) : go(i);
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
    if (key === 'dialogClaim') return show(dialogRows[i]);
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
