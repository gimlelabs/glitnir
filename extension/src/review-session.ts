import {readSaved} from './project-claims';

interface Session {
  agent: string;
  summary: string;
  at: string;
}

function printable(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && [...value].length <= limit &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(value);
}

/** Optional context from the workspace. Neither authorship nor proof evidence is authenticated. */
export async function readSession(file: string, before: string | undefined, after: string, baselineAt: string): Promise<Session | undefined> {
  if (!before || before === after) return;
  try {
    const bytes = await readSaved(file + '.glitnir-session.json', 8192);
    const record = JSON.parse(bytes.toString('utf8'));
    if (record?.schema !== 'glitnir-session/v1' || record.before !== before || record.after !== after ||
        !printable(record.agent, 64) || !printable(record.summary, 500) ||
        !printable(record.at, 32) || !(Date.parse(record.at) >= Date.parse(baselineAt)) || Date.parse(record.at) > Date.now()) return;
    return {agent: record.agent, summary: record.summary, at: record.at};
  } catch {
    // A missing, inaccessible or malformed report must never block review.
    return undefined;
  }
}
