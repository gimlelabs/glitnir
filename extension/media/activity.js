// Both readers decorate the existing cards and local graph nodes without re-rendering them.
window.claimActivity = (names, current, open) => {
  const indexes = new Map();
  names.forEach((name, i) => indexes.set(name, indexes.has(name) ? -1 : i));
  let rows = new Map();
  const warning = document.createElement('span');
  warning.setAttribute('role','status');
  warning.className = 'small muted';
  warning.hidden = true;
  document.querySelector('.header-status-row')?.append(warning);
  function paint() {
    const active = current();
    for (const host of document.querySelectorAll('.cell[data-claim] .claim-head, .proof-node[data-kind="local"], #graph-detail .graph-detail-actions')) {
      const node = host.matches('.proof-node');
      const id = (node ? host : host.querySelector('.graph-open'))?.dataset.graphId;
      const name = id ? id.slice(6) : host.closest('[data-claim]')?.dataset.claim;
      const index = indexes.get(name);
      const row = active && index >= 0 && rows.get(index);
      const old = host.querySelector('.discussion-badge');
      const label = row ? row.total+' comment'+(row.total === 1 ? '' : 's')+(row.resolved ? ' · Resolved' : '')+
        (row.unread ? ' · '+row.unread+' unread' : '') : '';
      if (old && old.dataset.label === label) continue;
      old?.remove();
      if (node && host.dataset.originalLabel) host.setAttribute('aria-label',host.dataset.originalLabel);
      if (!row) continue;
      let badge;
      if (node) {
        const ns = 'http://www.w3.org/2000/svg';
        const rect = host.querySelector('rect');
        const x = Number(rect.getAttribute('width'))/2 - 15;
        const y = Number(rect.getAttribute('y'))+7;
        badge = document.createElementNS(ns,'g');
        const bubble = document.createElementNS(ns,'ellipse');
        bubble.setAttribute('cx',x);
        bubble.setAttribute('cy',y);
        bubble.setAttribute('rx',row.unread > 9 ? 15 : 10);
        bubble.setAttribute('ry',10);
        bubble.setAttribute('fill',row.unread ? '#205dac' : row.resolved ? '#217357' : '#586f89');
        const text = document.createElementNS(ns,'text');
        text.setAttribute('x',x);
        text.setAttribute('y',y+4);
        text.setAttribute('text-anchor','middle');
        text.style.cssText = 'font: bold 11px sans-serif; fill: white';
        text.textContent = row.unread ? (row.unread > 99 ? '99+' : row.unread) : row.resolved ? '✓' : '···';
        const title = document.createElementNS(ns,'title');
        title.textContent = label;
        badge.append(bubble,text,title);
        host.dataset.originalLabel ||= host.getAttribute('aria-label');
        host.setAttribute('aria-label',host.dataset.originalLabel+' · '+label);
      } else {
        badge = document.createElement('button');
        badge.type = 'button';
        badge.setAttribute('aria-label','Open discussion · '+name+' · '+label);
        badge.className = 'secondary';
        badge.textContent = label;
        badge.style.cssText = 'border-radius:16px;font-size:12px;padding:3px 9px;color:'+
          (row.unread ? '#fff;background:#205dac' : row.resolved ? '#196045;background:#e6f4ee' : '#305a87;background:#eff5fc');
      }
      badge.classList.add('discussion-badge');
      badge.dataset.label = label;
      badge.addEventListener('click', event => {
        event.stopPropagation();
        if (current()) open(index);
      });
      host.append(badge);
    }
  }
  const observer = new MutationObserver(changes => {
    if (changes.some(change => [...change.addedNodes].some(n =>
      n.nodeType === 1 && !n.classList.contains('discussion-badge') &&
      (n.matches('.claim-head,.proof-node,.graph-detail-actions') || n.querySelector('.claim-head,.proof-node,.graph-detail-actions'))))) paint();
  });
  observer.observe(document.body,{childList:true,subtree:true});
  return {
    unavailable() { warning.hidden = false; warning.textContent = 'Discussion updates paused. Retrying…'; },
    update(data) { warning.hidden = true; rows = new Map(data.map(row=>[row.idx,row])); paint(); },
    dispose() { warning.remove(); observer.disconnect(); rows.clear(); paint(); }
  };
};
