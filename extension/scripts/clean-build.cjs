// Deleted optional integration code must not survive into the next VSIX.
require('node:fs').rmSync(require('node:path').resolve(__dirname, '../../dist'), {recursive: true, force: true});
