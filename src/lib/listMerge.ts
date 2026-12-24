// Shared lists are stored as one document holding every record. Saving the whole
// on-screen list erases anything another person saved in the meantime. These
// helpers work out what THIS user changed (previous list -> next list) so only
// that change is applied to the newest list in the database.
import { itemKey } from './backupSets';

const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
const isRecord = (x: any) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Only the fields that differ between `before` and `after` are changed on `current`. */
function applyFieldChanges(current: any, before: any, after: any): any {
  if (!isRecord(current) || !isRecord(before) || !isRecord(after)) return after;
  const out = { ...current };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (same(before[key], after[key])) continue;
    if (after[key] === undefined) delete out[key];
    else out[key] = after[key];
  }
  return out;
}

/**
 * Applies the difference between `prev` and `next` to `current`.
 *  - records added by the user are added (new ones first, as the screens show them)
 *  - records removed by the user are removed
 *  - edited records only change in the fields the user edited
 *  - everything else in `current` is kept, including other people's records
 * A record somebody else deleted in the meantime is not brought back by an edit.
 */
export function applyListChanges(current: any[], prev: any[], next: any[]): any[] {
  const prevByKey = new Map(prev.map((x) => [itemKey(x), x]));
  const nextByKey = new Map(next.map((x) => [itemKey(x), x]));
  const currentKeys = new Set(current.map(itemKey));

  const kept = current
    .filter((x) => !(prevByKey.has(itemKey(x)) && !nextByKey.has(itemKey(x))))
    .map((x) => {
      const before = prevByKey.get(itemKey(x));
      const after = nextByKey.get(itemKey(x));
      return before !== undefined && after !== undefined && !same(before, after) ? applyFieldChanges(x, before, after) : x;
    });

  const isNew = (x: any) => !prevByKey.has(itemKey(x)) && !currentKeys.has(itemKey(x));
  const firstOld = next.findIndex((x) => prevByKey.has(itemKey(x)));
  const inFront = next.filter((x, i) => isNew(x) && (firstOld === -1 || i < firstOld));
  const behind = next.filter((x, i) => isNew(x) && firstOld !== -1 && i > firstOld);
  return [...inFront, ...kept, ...behind];
}
