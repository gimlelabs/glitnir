// Serialize the shared renderer's document as an inert, self-contained page.
// No notebook data or scripts are bootstrapped into the exported HTML.
(() => {
  'use strict';
  function add(parent, tag, text, className) {
    const element = parent.ownerDocument.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.append(element);
    return element;
  }

  function jump(parent, target, label, className) {
    const link = add(parent, 'a', label, className);
    link.setAttribute('href', '#' + target.id);
    return link;
  }

  function proofSummary(heading,body,results,protectedClaims = []) {
    const pins = new Map(protectedClaims.map(pin=>[pin.name,pin]));
    const summary = add(heading, 'details', '', 'export-review');
    const title = add(summary, 'summary');
    const shared = results.length > 0 && results.every(row=>row.current == null);
    add(summary, 'p', shared ? 'Inputs unverified for all claims. These are saved results.' :
      'Saved results only. Review gaps and assumptions before relying on these proofs.');
    const list = add(summary, 'ol');
    const counts = new Map();
    let warnings = 0, flagged = 0;
    const entries = results.map(row=>{
      const pin = pins.get(row.name);
      pins.delete(row.name);
      const state = row.not_rechecked ? 'skipped' : row.current === false ? 'outdated' : row.status;
      counts.set(state,(counts.get(state) || 0)+1);
      const flags = [];
      if (pin) {
        flags.push('Protected');
        const complete = [pin, row].every(item =>
          [item.canonical_type_sha256, item.statement_environment_sha256]
            .every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)));
        if (!complete) flags.push('Statement unverified');
        else if (pin.canonical_type_sha256 !== row.canonical_type_sha256) flags.push('Statement changed');
        else if (pin.statement_environment_sha256 !== row.statement_environment_sha256) flags.push('Statement environment changed');
      }
      if (row.uses_truncated) flags.push('Incomplete dependencies');
      if (!row.axioms) flags.push('Assumptions unavailable');
      const extra = row.axioms?.filter(a=>!['propext','Quot.sound','Classical.choice'].includes(a.name)) || [];
      const warning = state !== 'checked' || flags.length > Number(Boolean(pin)) || extra.length > 0;
      if (warning && state === 'checked') flagged++;
      if (pin && (warning || row.current !== true)) warnings++;
      flags.push(state);
      if (!shared && row.current == null) flags.push('Inputs unverified');
      if (extra.length) flags.push(extra.map(a=>a.name === 'sorryAx' ? 'Depends on sorry' : a.name).join(', '));
      return {row,flags,warning,priority:warning ? pin ? 0 : 1 : pin ? 2 : 3};
    });
    title.textContent = 'Proof summary';
    const countLabel = (label, checked=false)=>{
      title.append(' ');
      add(title,'span',label,checked ? 'proof-count recorded-checks' : 'proof-count');
    };
    for (const [state,count] of counts) countLabel(count+' '+state,state === 'checked');
    if (flagged) countLabel(flagged + (flagged === 1 ? ' checked claim needs review' : ' checked claims need review'));
    if (warnings) countLabel(warnings + ' protected requiring review');
    if (pins.size) countLabel(pins.size + (pins.size === 1 ? ' protected statement missing' : ' protected statements missing'));
    for (const {row,flags,warning} of entries.sort((a,b)=>a.priority-b.priority)) {
      const item = add(list,'li','',warning ? 'review-warning' : '');
      const card = body.ownerDocument.getElementById('cell-' + row.name);
      if (card && body.contains(card)) jump(item,card,row.name);
      else add(item,'code',row.name);
      add(item,'span',flags.join(' · '));
    }
  }

  function outline(body) {
    const layout = add(body.parentNode, 'div', '', 'export-layout');
    const nav = add(layout, 'nav', '', 'export-outline');
    nav.setAttribute('aria-label', 'Contents');
    add(nav, 'h2', 'Contents');
    layout.append(body);
    let count = 0;
    for (const item of body.querySelectorAll('.prose h2,.section-title,.card-header dfn code,[id^="cell-"]')) {
      const card = item.closest('[id^="cell-"]');
      if (card && item !== card) continue;
      const name = card?.querySelector('dfn code')?.textContent || card?.id.slice(5);
      const target = card || (item.matches('code') && item.closest('.cell')) || item;
      target.id ||= 'section-' + (++count);
      jump(nav, target, name || item.textContent, card || item.matches('code') ? 'entry' : 'group');
    }
    if (!nav.querySelector('a')) nav.remove();
  }

  // Only render observations matched by the live inspector. Never serialize
  // the trace, its environment, diagnostics or internal proof identifiers.
  function derivation(page, trace) {
    if (!trace) return null;
    const pane = page.createElement('section');
    pane.id = 'derivation';
    add(pane, 'h2', 'Derivation');
    const warning = trace.status === 'partial' ? 'Partial recording. ' : '';
    add(pane, 'p', warning + 'Historical goals from Lean. Open a tactic to compare its goals. This copy cannot recheck them.');
    const groups = new Map();
    for (const node of trace.nodes) {
      const card = page.getElementById('cell-' + node.declaration);
      const line = page.getElementById('source-L' + node.range.start.line);
      if (!card || !line) continue;
      if (!groups.has(card)) groups.set(card, []);
      groups.get(card).push({node, line});
    }
    let index = 0;
    for (const [card, steps] of groups) {
      const section = add(pane, 'section', '', 'export-proof');
      section.id = 'derivation-' + (++index);
      jump(add(section, 'h3'), card, card.querySelector('dfn code')?.textContent || card.id.slice(5));
      jump(card, section, 'View derivation →', 'inspect');
      const parents = new Map();
      for (const {node} of steps) {
        const parent = parents.get(node.parent);
        parents.set(node.id, node.kind === 'Lean.cdot' && node.text.trimStart().startsWith('·') ? node.id : parent);
      }
      const branches = new Map();
      let branch = 0;
      for (const {node, line} of steps.sort((a, b) => a.node.start - b.node.start)) {
        const container = branches.get(parents.get(node.parent)) || section;
        const marker = parents.get(node.id) === node.id;
        const detail = add(container, 'details', '', marker ? 'export-branch' : 'export-step');
        if (marker) branches.set(node.id, detail);
        const first = node.text.trim().split('\n', 1)[0];
        const label = marker ? 'Branch ' + (++branch) : first || 'Tactic';
        add(detail, 'summary', label);
        jump(detail, line, 'Go to line ' + node.range.start.line);
        for (const [title, goals] of [['Before', node.before], ['After', node.after]]) {
          add(detail, 'h4', title);
          add(detail, 'pre', goals.join('\n\n') || 'No goals recorded.');
        }
      }
    }
    return groups.size ? pane : null;
  }

  window.glitnirExport = async ({review, content, source, title, renderedTitle, file, sha256, preview, results = [], withheld, trace, css, availableExports = []}) => {
    const page = document.implementation.createHTMLDocument(title);
    page.documentElement.lang = 'en';
    // A shared document keeps the light palette, regardless of editor or OS theme.
    page.documentElement.dataset.theme = 'light';
    const meta = (name, value, attribute = 'name') => {
      const node = page.createElement('meta');
      node.setAttribute(attribute, name); node.content = value; page.head.append(node);
    };
    const charset = page.createElement('meta'); charset.setAttribute('charset', 'utf-8'); page.head.prepend(charset);
    meta('viewport', 'width=device-width, initial-scale=1');
    meta('color-scheme', 'light');
    meta('Content-Security-Policy', "default-src 'none'; script-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'", 'http-equiv');
    const style = page.createElement('style'); style.textContent = css; page.head.append(style);
    page.body.className = 'static-notebook';
    const app = page.createElement('div'); app.className = 'app'; page.body.append(app);
    const heading = page.createElement('header'); heading.className = 'heading'; app.append(heading);
    const h1 = renderedTitle ? page.importNode(renderedTitle, true) : page.createElement('h1');
    if (!renderedTitle) h1.textContent = title;
    h1.removeAttribute('id'); heading.append(h1);
    const snapshot = page.createElement('p'); snapshot.className = 'snapshot';
    // Saved results shown as recorded say so in the snapshot's own words.
    const recorded = preview?.recorded === true;
    if (recorded) snapshot.classList.add('recorded');
    const words = recorded ? `${preview.notice || 'Saved results, shown as recorded.'} This static page does not check or update results.`
      : preview?.mode === 'project' ? 'Saved source and any historical compiled observations shown below. This static page does not check or update results.' : 'Statuses describe recorded Lean observations at export time; this page does not re-check them.';
    snapshot.textContent = `Static snapshot of ${file} · exported ${new Date().toISOString()} · source SHA-256 ${sha256}. ${words}`;
    const brand = add(heading, 'div', '', 'export-brand');
    add(brand, 'strong', '∀  Glitnir');
    add(brand, 'span', file);
    heading.prepend(brand);
    const status = add(heading, 'div', '', 'export-status');
    if (!withheld && results.length && results.every(result => result.status === 'checked' && !result.not_rechecked)) {
      status.append(results.length + (results.length === 1 ? ' proof' : ' proofs') + ' passed the last kernel check · ');
    }
    if (withheld) add(status, 'strong', 'Some results withheld · ');
    if (results.some(result => result.current === false)) add(status, 'strong', 'Outdated results · ');
    if (results.some(result => result.current == null)) add(status, 'strong', 'Inputs unverified · ');
    status.append(recorded ? words : 'Offline copy');
    const metadata = add(heading, 'details');
    add(metadata, 'summary', 'Export details');
    metadata.append(snapshot);
    const tabs = page.createElement('nav'); tabs.className = 'export-tabs'; tabs.setAttribute('aria-label', 'Notebook views');
    tabs.innerHTML = `<a class="document-tab" id="document-tab" href="#document-view">Notebook</a>${source ? '<a class="source-tab" id="source-tab" href="#source-view">Source</a>' : ''}`;
    app.append(tabs);
    let sourceBody = null;
    if (source) {
      const sourcePane = page.createElement('section'); sourcePane.className = 'export-pane source-pane'; sourcePane.id = 'source-view';
      sourcePane.setAttribute('aria-labelledby', 'source-tab');
      sourceBody = page.importNode(source, true); sourceBody.className = 'source-inner'; sourcePane.append(sourceBody); app.append(sourcePane);
    }
    const main = page.createElement('main'); main.className = 'document export-pane document-pane'; main.id = 'document-view'; app.append(main);
    main.setAttribute('aria-labelledby', 'document-tab');
    const body = page.importNode(content, true); body.className = 'doc-inner'; main.append(body);
    const roots = sourceBody ? [body, sourceBody] : [body];
    const all = selector => roots.flatMap(root => [...root.querySelectorAll(selector)]);

    // Offline pages cannot compare recorded goals with current Lean inputs.
    // Keep authored prose, but remove observations from the exported document.
    all('.explanation-local,.explanation-goals').forEach(el => el.remove());
    for (const state of all('.explanation-state')) state.textContent = trace ? 'Authored explanation' : 'Authored explanation · Lean context omitted from this export';

    // Drop actions with their contextual instructions, keeping claim references.
    for (const image of all('img[data-act="image-expand"]')) {
      for (const name of ['role', 'tabindex', 'data-act', 'aria-label', 'title']) image.removeAttribute(name);
    }
    all('.context-help,.diagram-toolbar,.claim-actions,.copy-result,.cell-tools,.section-tools,.lean-tabs,.lean-pane,script,style,link,meta,iframe,object,embed,form,input,textarea,select').forEach(el => el.remove());
    for (const scene of all('.circuit-scene')) { scene.classList.add('diagram-fit'); scene.setAttribute('width', scene.getAttribute('viewBox').split(' ')[2]); }
    for (const button of all('button')) {
      if (button.dataset.act === 'goto') {
        const link = page.createElement('a'); link.href = '#cell-' + button.dataset.id;
        link.append(...button.childNodes); button.replaceWith(link);
      } else button.remove();
    }
    // Keep per-card source optional; expand supporting replay information.
    for (const details of all('details')) {
      if (details.matches('.proof-section,.atlas-argument')) { details.open = true; continue; }
      if (details.matches('.def-lean,.export-source,.import-header')) { details.open = false; continue; }
      const section = page.createElement('section'); section.className = details.className + ' export-fold';
      if (details.id) section.id = details.id;
      section.append(...details.childNodes); details.replaceWith(section);
    }
    for (const summary of all('summary')) {
      if (summary.parentElement.tagName === 'DETAILS') continue;
      const label = page.createElement('h3'); label.append(...summary.childNodes); summary.replaceWith(label);
    }
    for (const img of all('img')) {
      if (!/^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i.test(img.getAttribute('src') || '')) img.remove();
      img.removeAttribute('srcset');
      img.loading = 'eager';
    }
    const siblingLinks = new Set();
    const exportedModules = new Set(availableExports.filter(module => typeof module === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(module)));
    const textOnly = a => {
      const span = page.createElement('span'); span.className = a.className;
      span.append(...a.childNodes); a.replaceWith(span);
    };
    for (const a of all('a')) {
      const match = /^\/\?(?:reference|notebook)=([^&]+)$/.exec(a.getAttribute('href') || '');
      if (!match) continue;
      let module;
      try { module = decodeURIComponent(match[1]); } catch { textOnly(a); continue; }
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(module) || !exportedModules.has(module)) { textOnly(a); continue; }
      const claim = a.dataset.claim;
      const href = `${module}.html${claim ? `#cell-${encodeURIComponent(claim)}` : ''}`;
      a.setAttribute('href', href); siblingLinks.add(href);
    }
    const safeLink = href => {
      if (href.startsWith('#')) return true;
      if (siblingLinks.has(href)) return true;
      if (/\s/.test(href)) return false;
      try {
        const url = new URL(href);
        return url.protocol === 'https:' && !!url.hostname
          || url.protocol === 'mailto:' && !!url.pathname;
      } catch { return false; }
    };
    for (const a of all('a')) {
      if (!safeLink(a.getAttribute('href') || '')) {
        textOnly(a);
      } else { a.removeAttribute('target'); a.rel = 'noopener noreferrer'; }
    }
    for (const el of roots.flatMap(root => [root, ...root.querySelectorAll('*')])) {
      for (const attr of [...el.attributes]) {
        if (/^on/i.test(attr.name) || (attr.name.startsWith('data-') && attr.name !== 'data-tone') || ['tabindex', 'contenteditable', 'autofocus'].includes(attr.name)) el.removeAttribute(attr.name);
        // SVG icons may refer to this file's symbols, never an external resource.
        if (el.namespaceURI === 'http://www.w3.org/2000/svg' && ['href', 'xlink:href'].includes(attr.name) && !attr.value.startsWith('#')) el.removeAttribute(attr.name);
      }
    }
    for (const el of all('.statement-expansion,.check-result')) {
      const fold = page.createElement('details');
      fold.className = 'extra';
      add(fold, 'summary', el.matches('.check-result') ? 'Last checked snapshot' : 'Unfolded statement');
      el.before(fold);
      fold.append(el);
    }
    const graph = body.querySelector('.proof-graph-export');
    if (graph) {
      graph.id = 'claim-graph';
      for (const link of graph.querySelectorAll('a[href^="#cell-"]')) {
        if (!page.getElementById(link.getAttribute('href').slice(1))) link.replaceWith(...link.childNodes);
      }
      if (!graph.querySelector('.proof-node,.atlas-argument,.warn-text,.walkthrough-compatibility')) graph.remove();
    }
    const proof = derivation(page, trace);
    for (const pane of [graph?.isConnected && graph, proof]) {
      if (!pane) continue;
      pane.classList.add('export-pane', 'alternate-pane');
      const tab = jump(tabs, pane, pane === graph ? 'Claim graph' : 'Derivation');
      tab.id = pane.id + '-tab';
      pane.setAttribute('aria-labelledby', tab.id);
      if (sourceBody) tabs.querySelector('.source-tab').before(tab);
      main.before(pane);
    }
    if (results.length || review?.pins?.length) proofSummary(heading,body,results,review?.pins);
    outline(body);
    const footer = page.createElement('footer'); footer.className = 'footer';
    footer.textContent = 'Exported from Glitnir. Evidence and figures are not proof.'; app.append(footer);
    return '<!doctype html>\n' + page.documentElement.outerHTML;
  };
})();
