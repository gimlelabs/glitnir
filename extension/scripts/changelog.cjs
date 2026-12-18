// Use release status for inclusion and the repository's versioned Markdown for copy.
const fs = require('node:fs');
const path = require('node:path');

function changelog(version, releases, read) {
  const versions = new Set([version]);
  for (const {tag_name, draft, prerelease} of releases) {
    if (draft || prerelease || !/^v\d+\.\d+\.\d+$/.test(tag_name)) continue;
    const previous = tag_name.slice(1);
    if (previous.localeCompare(version, 'en', {numeric:true}) < 0) versions.add(previous);
  }
  const entries = ['# Glitnir IDE changelog'];
  for (const v of versions) {
    const notes = read(v)?.replace(/^# Glitnir [^\n]*\n/, '').trim();
    if (!notes && v === version) throw new Error('Missing release notes for ' + version);
    if (!notes) continue;
    const base = 'https://github.com/gimlelabs/glitnir/blob/v' + v + '/docs/releases/';
    const markdown = notes.replace(/^(#{1,5}) /gm, '#$1 ')
      .replace(/\]\(([^\s)]+)\)/g, (_, href) => '](' + new URL(href, base).href + ')');
    entries.push('## ' + v, markdown);
  }
  return entries.join('\n\n') + '\n';
}

if (require.main === module) {
  const releases = JSON.parse(fs.readFileSync(0, 'utf8')).flat();
  const output = changelog(require('../../package.json').version, releases, version => {
    const file = path.resolve(__dirname, '../../docs/releases/v' + version + '.md');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  });
  fs.writeFileSync('CHANGELOG.md', output, {flag:'wx'});
}
module.exports = {changelog};
