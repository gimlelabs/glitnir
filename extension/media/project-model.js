/* Display recorded evidence only. A matching source digest is not a verification receipt. */
(function () {
  'use strict';
  function descendants(users, starts) {
    const found = new Set(starts);
    for (const id of found) for (const next of users.get(id) || []) found.add(next);
    return found;
  }

  const standardAxioms = new Set(['propext', 'Classical.choice', 'Quot.sound']);

  function graph(snapshot) {
    const claims = new Map(),
      users = new Map(),
      direct = new Set(),
      reported = new Set();
    const files = new Map(),
      warnings = [];
    let partial = false,
      missingStatements = 0;
    const unexpected = new Set();
    for (const file of snapshot.files) {
      files.set(file.path, file);
      const module = file.path.slice(0, -5).replaceAll('/', '.');
      const lines = file.source.split('\n');
      partial ||= file.partial || !file.claims.length;
      const suspect = /\b(sorry|sorryAx|admit)\b/;
      if (suspect.test(file.source)) warnings.push(file.path);
      for (const c of file.claims) {
        const id = module + ':' + c.name;
        const text = lines.slice(c.start - 1, c.end).join('\n');
        if (claims.has(id)) throw Error('Ambiguous claim names in project.');
        claims.set(id, { ...c, id, path: file.path, text });
        if (!c.canonical) missingStatements++;
        for (const name of c.axioms)
          if (name !== 'sorryAx' && !standardAxioms.has(name)) unexpected.add(name);
        if (c.axioms.includes('sorryAx') || c.status === 'admitted') {
          reported.add(id);
          if (suspect.test(text)) direct.add(id);
        } else if (c.status !== 'checked') partial = true;
        for (const key of c.uses) {
          if (!users.has(key)) users.set(key, new Set());
          users.get(key).add(id);
        }
      }
    }
    const affected = descendants(users, reported);
    function impact(id) {
      const result = descendants(users, [id]);
      result.delete(id);
      return [...result].map((key) => claims.get(key));
    }
    return {
      snapshot,
      claims,
      files,
      incompleteRecords: partial,
      partial: partial || missingStatements > 0 || unexpected.size > 0,
      missingStatements,
      unexpected,
      direct,
      affected,
      warnings,
      impact,
    };
  }

  function compare(before, after) {
    const changes = [];
    for (const id of new Set([...after.claims.keys(), ...before.claims.keys()])) {
      const a = before.claims.get(id),
        b = after.claims.get(id);
      const risk = after.affected.has(id);
      const admission = after.direct.has(id) && !before.direct.has(id);
      const same = !!(a?.canonical && b?.canonical && a.canonical === b.canonical);
      let kind;
      if (admission) kind = 'New admission';
      else if (!b) kind = after.files.get(a.path)?.partial ? 'Record unavailable' : 'Removed';
      else if (!a) kind = 'Added';
      else if (a.canonical && b.canonical && !same) kind = 'Statement changed';
      else if (!!a.canonical !== !!b.canonical) kind = 'Statement comparison unavailable';
      else if (a.text !== b.text) kind = same ? 'Proof or prose changed' : 'Source changed';
      else if (
        a.status !== b.status ||
        a.axioms.join() !== b.axioms.join() ||
        a.uses.join() !== b.uses.join()
      )
        kind = 'Evidence changed';
      else if (before.affected.has(id) !== risk) kind = 'Dependency changed';
      else continue;
      changes.push({
        id,
        a,
        b,
        kind,
        risk,
        same,
        priority: admission
          ? 0
          : kind === 'Statement comparison unavailable' || kind === 'Statement changed' || kind === 'Removed'
            ? 1
            : a?.text !== b?.text
              ? 2
              : 3,
      });
    }
    return changes.sort((a, b) => a.priority - b.priority);
  }
  const api = { graph, compare };
  if (typeof module !== 'undefined') module.exports = api;
  else window.glitnirProject = api;
})();
