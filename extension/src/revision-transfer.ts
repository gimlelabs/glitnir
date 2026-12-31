/** Compare the whole project before applying a single accepted proof. */
type Sources = { config: Record<string, string>; files: Array<{ path: string; source: string }> };

export function syncEdit(base: Sources, next: Sources, local: Sources, path: string) {
  const invalid = Error('Local or shared inputs changed. Compare the revisions before applying this proof.');
  if (
    !path.endsWith('.lean') ||
    path.split('/').some((part) => !part || part.startsWith('.') || /[\\:\x00-\x1f]/.test(part))
  )
    throw invalid;
  const old = new Map(base.files.map((f) => [f.path, f.source]));
  if (!old.has(path) || old.size !== base.files.length) throw invalid;
  for (const [index, project] of [next, local].entries()) {
    if (
      Object.keys(project.config).length !== Object.keys(base.config).length ||
      Object.entries(base.config).some(([k, v]) => project.config[k] !== v)
    )
      throw invalid;
    const unseen = new Set(old.keys());
    for (const f of project.files) {
      if (!unseen.delete(f.path) || typeof f.source !== 'string') throw invalid;
      if ((old.get(f.path) !== f.source) !== (index === 0 && f.path === path)) throw invalid;
    }
    if (unseen.size) throw invalid;
  }
  return { source: next.files.find((f) => f.path === path)!.source, before: old.get(path)! };
}
