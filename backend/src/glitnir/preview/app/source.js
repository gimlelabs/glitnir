// Read-only source navigation. All matches here are presentation hints, never proof evidence.
(() => {
  'use strict';
  const workbench = window.glitnirWorkbench;
  const {$, DECLARATION, UI, claims, esc, linkedPath, presentationCode, sourceClaimRanges, title, toneOf} = workbench;
  const sourceLineLink = '[data-act="document-line"]';
  const source = $('source');
  const keywords = new Set('noncomputable def theorem lemma example axiom abbrev instance structure inductive where namespace end import open by fun have show calc let variable section with if then else match private protected'.split(' '));
  const tactics = new Set('apply exact rw rfl simp simpa induction cases decide omega intro intros constructor refine trivial assumption unfold norm_num ring change obtain rcases subst contradiction aesop linarith'.split(' '));
  const tokens = /[\p{L}_][\p{L}\p{N}\p{M}_'₀-₉]*(?:\.[\p{L}_][\p{L}\p{N}\p{M}_'₀-₉]*)*|\d+/gu;
  let reader;
  const folded = new Set();

  function sourceModel() {
    const rows = [], byLine = new Map(), declarations = new Map(), names = new Map();
    const saved = new Map(claims().map(c => [c.name, c]));
    for (const cell of UI.data.cells) {
      const c = saved.get(cell.kind === 'claim' ? cell.id : cell.claim);
      cell.text.split('\n').slice(0, cell.end - cell.start + 1).forEach((line, i) => {
        const row = {n:cell.start + i, line, c, prose:cell.kind === 'prose'};
        rows.push(row);
        byLine.set(row.n, row);
      });
    }
    const text = rows.map(r => r.line).join('\n');
    const mask = new Uint8Array(text.length);
    presentationCode(text, mask);
    let offset = 0, section = 'Declarations';
    for (const r of rows) {
      r.mask = mask.subarray(offset, offset + r.line.length);
      offset += r.line.length + 1;
      const heading = r.prose && /^\s*#{2,6}\s+(.+?)(?:\s+\{fold\})?\s*$/.exec(r.line);
      if (heading) section = heading[1];
      r.section = section;
      r.plain = r.line.replace(/./g, (ch, i) => r.mask[i] ? ' ' : ch);
      r.placeholder = [...r.plain.matchAll(tokens)].find(([word]) => word === 'sorry' || word === 'admit')?.[0];
    }
    const ranges = new Map(sourceClaimRanges(UI.data.cells));
    for (const cell of UI.data.cells) if (cell.kind === 'claim') ranges.set(cell.id, cell);
    // Link only unique spellings in this notebook. Never guess a module or
    // use a recorded statement in place of what is currently in the file.
    const add = (name, entry) => names.set(name, names.has(name) ? null : entry);
    for (const [name, range] of [...ranges].sort((a,b) => a[1].start - b[1].start)) {
      const body = [];
      for (let n = range.start; n <= range.end && byLine.has(n); n++) body.push(byLine.get(n));
      const first = body.find(r => /^(?:theorem|lemma)$/.test(DECLARATION.exec(r.plain.trimStart())?.[1]));
      if (!first) continue;
      const entry = {name, n:first.n, section:first.section, end:body.at(-1).n};
      declarations.set(first.n, entry);
      first.declaration = entry;
      add(name, entry);
      if (name.includes('.')) add(name.split('.').at(-1), entry);
      const signature = [];
      entry.locals = new Set();
      let depth = 0;
      for (const r of body) {
        if (r.n < first.n) continue;
        r.owner = entry;
        entry.warning ||= r.placeholder;
        // Conservative name matching: skip local binders and common tactic
        // introductions throughout this proof, even before a shadowing use.
        for (const binder of r.plain.matchAll(/[({\[]\s*([\p{L}_][\p{L}\p{N}_' ]*)\s*:(?!=)/gu)) {
          for (const word of binder[1].trim().split(/\s+/)) entry.locals.add(word);
        }
        for (const local of r.plain.matchAll(/\b(?:intro|have|let|obtain)\s+([\p{L}_][\p{L}\p{N}_' ]*)/gu)) {
          for (const word of local[1].trim().split(/\s+/)) entry.locals.add(word);
        }
        if (entry.by) continue;
        // A binder default may itself contain a multiline proof.
        let stop = r.line.length;
        for (const match of r.plain.matchAll(/:=|[()[\]{}⟨⟩]/g)) {
          if (match[0] === ':=') {
            if (depth !== 0) continue;
            stop = match.index;
            entry.by = r.n;
            break;
          }
          depth += '([{⟨'.includes(match[0]) ? 1 : -1;
        }
        signature.push(r.line.slice(0, stop));
      }
      entry.statement = signature.join('\n').trim().slice(0, 600);
      entry.canFold = entry.by && body.some(r => r.n > entry.by && r.line.trim());
    }
    return {rows, byLine, declarations, names};
  }

  function codeHTML(row, model, hide, interactive) {
    if (row.prose) return hide ? '' : esc(row.line);
    let html = '', start = 0;
    while (start < row.line.length) {
      const type = row.mask[start];
      let end = start + 1;
      while (end < row.line.length && type === row.mask[end]) end++;
      const part = row.line.slice(start, end);
      if (type === 1) html += hide ? ' ' : `<span class="cm">${esc(part)}</span>`;
      else if (type === 2) html += `<span class="src-string">${esc(part)}</span>`;
      else {
        let at = 0;
        for (const match of part.matchAll(tokens)) {
          const word = match[0];
          html += esc(part.slice(at, match.index));
          at = match.index + word.length;
          const ref = model.names.get(word);
          const kind = word === 'sorry' || word === 'admit' ? 'placeholder'
            : keywords.has(word) ? 'kw' : tactics.has(word) ? 'src-tactic'
            : /^\d/.test(word) ? 'src-number' : ref === row.declaration && ref ? 'src-name' : '';
          if (kind === 'placeholder') html += `<mark title="Unfinished proof">${esc(word)}</mark>`;
          else if (kind) html += `<span class="${kind}">${esc(word)}</span>`;
          else if (interactive && ref && !row.owner?.locals.has(word) && ref.n < row.n && ref !== row.owner) {
            html += `<a class="source-ref" href="#source-L${ref.n}" data-jump="${ref.n}" aria-describedby="source-preview" aria-label="Go to ${esc(ref.name)}, line ${ref.n}">${esc(word)}</a>`;
          } else html += esc(word);
        }
        html += esc(part.slice(at));
      }
      start = end;
    }
    return html.replace(/^(  +)/, '<span class="src-indent">$1</span>');
  }

  function sourceToolbarHTML(sha, model) {
    const entries = [...model.declarations.values()];
    const groups = new Map();
    for (const entry of entries) {
      if (!groups.has(entry.section)) groups.set(entry.section, []);
      groups.get(entry.section).push(entry);
    }
    const outline = entries.length ? `<aside id="source-outline" aria-label="Source outline">
      <div>Outline <span>${entries.length} ${entries.length === 1 ? 'claim' : 'claims'}</span></div>
      <input type="search" id="source-search" placeholder="Find a theorem…" aria-label="Find a theorem">
      <p hidden class="muted small">No matching claims</p>
      ${[...groups].map(([label, group]) => `<details ${group.length <= 25 ? 'open' : ''}>
        <summary>${esc(label)} <span>${group.length}</span></summary>
        ${group.map(entry => `<button type="button" data-jump="${entry.n}" ${entry.warning ? `class="has-placeholder" title="Contains ${entry.warning}"` : ''}>${esc(entry.name)}</button>`).join('')}
      </details>`).join('')}</aside>` : '';
    return `<div class="source-layout">${outline}<div class="source-body"><div class="source-toolbar">
      <span class="source-path">${esc(UI.data.file.split('/').at(-1))} <b id="source-current"></b></span>
      <button id="source-fold-all" type="button" class="secondary" ${entries.some(e => e.canFold) ? '' : 'hidden'}>Fold proofs</button>
      <label><input type="checkbox" id="source-hide-comments" data-act="source-comments" data-sha="${sha}"> Hide comments</label>
      <form id="source-line-form" novalidate>
        <label for="source-line-number">Go to line</label>
        <input id="source-line-number" type="number" min="1" step="1" data-act="source-line-input" data-sha="${sha}" aria-describedby="source-line-message">
        <button type="submit" class="secondary" data-act="source-line-submit" data-sha="${sha}">Go</button>
      </form>
      <span class="source-link-hint" id="source-line-hint">Line numbers link to Notebook. Use ↑ and ↓ to move between them and Enter to open.</span>
    </div><p id="source-line-message" class="small muted" role="status"></p><div id="source-code"></div></div></div>
    <div id="source-preview" hidden role="tooltip"></div>`;
  }

  function sourceViewHTML(staticPage = false, currentLine) {
    if (UI.sourceRange?.sha !== UI.data.sha256) UI.sourceRange = null;
    const range = staticPage ? null : UI.sourceRange;
    const model = staticPage ? sourceModel() : reader;
    const hide = !staticPage && Boolean(UI.hideSourceComments);
    const shown = model.rows.filter(r => !hide || (!r.prose && (!r.line.trim() || r.line.replace(/./g, (ch,i) => r.mask[i] === 1 ? ' ' : ch).trim())));
    const activeLine = shown.find(row => row.n === currentLine)?.n ?? shown[0]?.n;
    const sha = esc(UI.data.sha256);
    return `${hide && !shown.length ? '<p class="small muted" role="status">No code remains with comments hidden.</p>' : ''}<div class="source" tabindex="0" role="region" aria-label="Lean source code"${staticPage ? '' : ' aria-describedby="source-line-hint"'}><table>${shown.map(r => {
        const kind = r.prose ? (/^\s*#{1,6}\s/.test(r.line) ? 'source-doc-heading' : 'source-doc')
          : /^\s*import\s/.test(r.plain) ? 'source-import' : DECLARATION.test(r.plain.trimStart()) ? 'source-declaration' : '';
        const code = codeHTML(r, model, hide, !staticPage);
        const documentHref = r.c ? `#cell-${esc(r.c.name)}` : '#document-view';
        const lineLink = staticPage
          ? `<a href="${documentHref}" aria-label="Show line ${r.n} in Notebook" title="Show this line in Notebook">${r.n}</a>`
          : `<a href="#doc" tabindex="${r.n === activeLine ? 0 : -1}" data-act="document-line" data-line="${r.n}" data-sha="${sha}" aria-label="Show line ${r.n} in Notebook" title="Show this line in Notebook">${r.n}</a>`;
        const fold = !staticPage && r.declaration?.canFold ? `<button type="button" class="source-fold${r.declaration.warning ? ' has-placeholder' : ''}" data-fold="${r.n}"></button>` : '';
        return `<tr class="${kind}" id="source-L${r.n}" tabindex="-1" data-source-line="${r.n}" data-line-target="${Boolean(range && r.n >= range.start && r.n <= range.end)}" ${r.c ? `data-claim="${esc(r.c.name)}" data-tone="${toneOf(r.c)}" data-selected="${UI.selected === r.c.name}"` : ''}><td class="gut"></td><td class="ln">${lineLink}${fold}</td><td class="code">${code}</td></tr>`;
      }).join('')}</table></div>`;
  }

  function foldProof(entry, close) {
    if (!entry?.canFold) return;
    if (close) folded.add(entry.n); else folded.delete(entry.n);
    const control = $(`source-L${entry.n}`)?.querySelector('.source-fold');
    if (!control) return;
    control.setAttribute('aria-expanded', String(!close));
    const label = `${close ? 'Expand' : 'Fold'} proof of ${entry.name}${entry.warning ? ' · contains ' + entry.warning : ''}`;
    control.setAttribute('aria-label', label);
    control.title = label;
    for (let n = entry.by + 1; n <= entry.end; n++) {
      const row = $(`source-L${n}`);
      if (row) row.hidden = close;
    }
  }

  function updateFoldControl() {
    $('source-fold-all').textContent = folded.size ? 'Expand proofs' : 'Fold proofs';
    const current = source.querySelector(`${sourceLineLink}[tabindex="0"]`);
    if (current?.closest('tr').hidden) {
      current.tabIndex = -1;
      const owner = reader.byLine.get(Number(current.dataset.line)).owner;
      $(`source-L${owner.n}`).querySelector(sourceLineLink).tabIndex = 0;
    }
  }

  function highlight(entry) {
    $('source-current').textContent = entry?.name || '';
    source.querySelector('#source-outline [aria-current]')?.removeAttribute('aria-current');
    if (!entry) return;
    const button = source.querySelector(`#source-outline [data-jump="${entry.n}"]`);
    button.setAttribute('aria-current', 'true');
    button.closest('details').open = true;
  }

  source.addEventListener('input', event => {
    if (event.target.id !== 'source-search') return;
    const q = event.target.value.trim().toLowerCase();
    let matches = 0;
    for (const group of source.querySelectorAll('#source-outline details')) {
      if (!group.hasAttribute('data-open')) group.dataset.open = String(group.open);
      let count = 0;
      for (const button of group.querySelectorAll('button')) {
        button.hidden = !button.textContent.toLowerCase().includes(q);
        if (!button.hidden) count++;
      }
      group.hidden = !count;
      group.querySelector('summary span').textContent = count;
      group.open = q ? !!count : group.dataset.open === 'true';
      if (!q) delete group.dataset.open;
      matches += count;
    }
    source.querySelector('#source-outline p').hidden = !!matches;
  });

  source.addEventListener('click', event => {
    const control = event.target.closest('[data-jump],[data-fold],#source-fold-all');
    if (!control) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    hidePreview();
    if (control.dataset.jump) {
      const entry = reader.declarations.get(Number(control.dataset.jump));
      UI.sourceRange = null;
      workbench.select(entry.name, false);
      const cell = UI.data.cells.find(c => c.start <= entry.n && entry.n <= c.end);
      if (cell) UI.sourceCell = {index:cell.index, sha256:UI.data.sha256};
      const target = $(`source-L${entry.n}`);
      target?.focus({preventScroll:true});
      target?.scrollIntoView?.({block:'center'});
    } else if (control.dataset.fold) {
      const n = Number(control.dataset.fold);
      foldProof(reader.declarations.get(n), !folded.has(n));
    } else {
      const close = !folded.size;
      for (const entry of reader.declarations.values()) foldProof(entry, close);
    }
    updateFoldControl();
  });

  function hidePreview() {
    const tip = $('source-preview');
    if (tip) tip.hidden = true;
  }
  function preview(event) {
    const ref = event.target.closest('.source-ref');
    if (!ref) return;
    const entry = reader.declarations.get(Number(ref.dataset.jump));
    const tip = $('source-preview');
    tip.textContent = `${entry.name} · L${entry.n}\n${entry.statement}${entry.warning ? '\nContains ' + entry.warning : ''}`;
    tip.hidden = false;
    const rect = ref.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - tip.offsetWidth - 12))}px`;
    tip.style.top = `${rect.bottom + tip.offsetHeight + 10 < innerHeight ? rect.bottom + 5 : Math.max(8, rect.top - tip.offsetHeight - 5)}px`;
  }
  source.addEventListener('mouseover', preview);
  source.addEventListener('focusin', preview);
  source.addEventListener('mouseout', e => { if (e.target.matches('.source-ref')) hidePreview(); });
  source.addEventListener('focusout', hidePreview);
  window.addEventListener('scroll', hidePreview, true);
  source.addEventListener('keydown', e => { if (e.key === 'Escape') hidePreview(); });
  source.addEventListener('focusin', event => {
    const link = event.target.matches(sourceLineLink) ? event.target : event.target.closest('tr')?.querySelector(sourceLineLink);
    if (!link) return;
    const previous = source.querySelector(`${sourceLineLink}[tabindex="0"]`);
    if (previous) previous.tabIndex = -1;
    link.tabIndex = 0;
  });
  function focusSourceLink(link, block = 'nearest') {
    link.focus({preventScroll: true});
    link.scrollIntoView?.({block, inline: 'nearest'});
  }
  source.addEventListener('keydown', event => {
    if (!event.target.matches(`${sourceLineLink}, tr[data-source-line]`) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const row = event.target.closest('tr');
    let target;
    switch (event.key) {
      case 'Enter':
        if (event.target === row) {
          event.preventDefault();
          row.querySelector(sourceLineLink)?.click();
        }
        return;
      case 'ArrowUp': target = row.previousElementSibling; break;
      case 'ArrowDown': target = row.nextElementSibling; break;
      case 'Home': target = row.parentElement.firstElementChild; break;
      case 'End': target = row.parentElement.lastElementChild; break;
      default: return;
    }
    event.preventDefault();
    while (target?.hidden) target = ['ArrowUp', 'End'].includes(event.key) ? target.previousElementSibling : target.nextElementSibling;
    const link = target?.querySelector(sourceLineLink);
    if (link) focusSourceLink(link);
  });
  source.addEventListener('submit', event => {
    if (event.target.id !== 'source-line-form') return;
    event.preventDefault();
    const input = $('source-line-number');
    const line = Number(input.value);
    const message = $('source-line-message');
    const link = $(`source-L${line}`)?.querySelector(sourceLineLink);
    if (!Number.isSafeInteger(line) || line < 1) {
      message.textContent = 'Enter a positive line number.';
    } else if (link) {
      message.textContent = '';
      if (link.closest('tr').hidden) {
        foldProof(reader.byLine.get(line).owner, false);
        updateFoldControl();
      }
      focusSourceLink(link, 'center');
    } else if (UI.hideSourceComments && UI.data.cells.some(cell => line >= cell.start && line <= cell.end)) {
      message.textContent = `Line ${line} is hidden. Show comments to jump to it.`;
    } else {
      message.textContent = `Line ${line} is not in this file.`;
    }
  });


  function renderSource() {
    // A check can split cells at new declarations without changing file bytes.
    const saved = claims();
    const identity = JSON.stringify([linkedPath(), UI.data.file, UI.data.sha256,
      UI.data.cells.map(c => [c.index, c.kind, c.start, c.end, c.claim, c.id]), saved.map(c => c.name)]);
    const same = reader?.identity === identity && $('source-code');
    if (!same) {
      folded.clear();
      reader = sourceModel();
      reader.identity = identity;
      source.innerHTML = sourceToolbarHTML(esc(UI.data.sha256), reader);
    }
    const hide = Boolean(UI.hideSourceComments);
    const filter = $('source-hide-comments');
    filter.checked = hide;
    if (reader.hide !== hide) {
      const current = source.querySelector(`${sourceLineLink}[tabindex="0"]`);
      $('source-line-message').textContent = '';
      reader.hide = hide;
      reader.display = null;
      $('source-code').innerHTML = sourceViewHTML(false, Number(current?.dataset.line));
      for (const entry of reader.declarations.values()) foldProof(entry, folded.has(entry.n));
      updateFoldControl();
    }
    // Keep focus, selection and scroll positions through status polls.
    const range = UI.sourceRange;
    const reveal = range && range !== reader.range;
    reader.range = range;
    const tones = new Map(saved.map(c => [c.name, toneOf(c)]));
    const display = JSON.stringify([UI.selected, range, [...tones.values()]]);
    if (!reveal && reader.display === display) return;
    reader.display = display;
    for (const r of reader.rows) {
      const row = $(`source-L${r.n}`);
      if (!row) continue;
      const selected = (r.owner?.name || r.c?.name) === UI.selected && !!UI.selected;
      const target = Boolean(range && r.n >= range.start && r.n <= range.end);
      if (row.dataset.lineTarget !== String(target)) row.dataset.lineTarget = target;
      if (reveal && target && row.hidden) foldProof(r.owner, false);
      if (r.owner || r.c) {
        if (row.dataset.selected !== String(selected)) row.dataset.selected = selected;
        const tone = tones.get(r.c?.name);
        if (tone && row.dataset.tone !== tone) row.dataset.tone = tone;
      }
    }
    if (reveal) updateFoldControl();
    if (UI.selected !== reader.selected) {
      reader.selected = UI.selected;
      highlight([...reader.declarations.values()].find(entry => entry.name === UI.selected));
    }
  }

  // Use the source reader's comment and string masks even in a short proof excerpt.
  function proofLineHTML(entries) {
    const text = entries.map(([,line]) => line).join('\n');
    const mask = new Uint8Array(text.length);
    presentationCode(text,mask);
    let offset = 0;
    const model = {names:new Map()};
    return entries.map(([,line]) => {
      const html = codeHTML({line,mask:mask.subarray(offset,offset+line.length)},model,false,false);
      offset += line.length + 1;
      return html;
    });
  }

  Object.assign(workbench, {proofLineHTML, renderSource, sourceViewHTML});
})();
