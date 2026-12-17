import {lstat, readFile, realpath, writeFile} from 'node:fs/promises';
import * as path from 'node:path';

/** Reuse an untouched example. Exclusive creation protects existing work and links. */
export async function saveStarter(folder: string, source: string): Promise<string> {
  for (let n = 1; n <= 100; n++) {
    const file = path.join(folder, n === 1 ? 'OddSum.lean' : `OddSum-${n}.lean`);
    try {
      await writeFile(file, source, {flag: 'wx'});
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const stat = await lstat(file);
      if (stat.isFile() && stat.size === Buffer.byteLength(source) && await readFile(file, 'utf8') === source) return file;
    }
  }
  throw new Error('Choose a different folder for the starter notebook.');
}

/** Resolve parent links before using a selected file for environment discovery. */
export async function insideFolder(root: string, file: string): Promise<boolean> {
  const relative = path.relative(await realpath(root), await realpath(file));
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}
