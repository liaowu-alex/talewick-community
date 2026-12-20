import {literalQueryError, sourcePositions} from './fragment-find.ts';
import type {FragmentChange} from './fragment-restore.ts';

export type ChangedCursor = {start: number; number: number};
export type ChangedHits =
  | {ok: true; count: number; at: (index: number) => ChangedCursor | undefined; lowerBound: (number: number) => number}
  | {ok: false; error: string};

/** Supply the complete, ordered restoration diff for one chapter. Only index the requested side. */
export function indexChangedHits(
  body: string, text: string, side: 'current' | 'saved', changes: readonly FragmentChange[],
): ChangedHits {
  const error = literalQueryError(text);
  if (error || !text) return {ok:false, error:error || '请先输入查找文字。'};
  const invalid = {ok:false, error:'本章差异与正文不符，请重新打开对比。'} as const;
  if (typeof body !== 'string' || (side !== 'current' && side !== 'saved') || !Array.isArray(changes)) return invalid;
  let end = 0;
  for (const change of changes) {
    if (!change || change.chapterIndex !== changes[0].chapterIndex || change.sourceIndex !== changes[0].sourceIndex ||
        typeof change.current !== 'string' || typeof change.saved !== 'string' || change.current === change.saved ||
        !Number.isSafeInteger(change.start) || change.start < end || change.end !== change.start + change.current.length) return invalid;
    end = change.end;
  }
  const positions = side === 'saved' ? sourcePositions(changes) : changes.map(change => change.start);
  const ends = changes.map((change, i) => positions[i] + change[side].length);
  if (changes.some((change, i) => !body.startsWith(change[side], positions[i]) || ends[i] > body.length)) return invalid;

  // Both sequences advance monotonically. A zero-length edit must lie strictly inside
  // the hit. Crossing multiple edits still creates exactly one navigation stop.
  const pairs: number[] = [];
  let edit = 0, ordinal = 0;
  for (let start = body.indexOf(text); start >= 0; start = body.indexOf(text, start + 1)) {
    ordinal++;
    while (edit < ends.length && ends[edit] <= start) edit++;
    if (edit === ends.length) break;
    if (positions[edit] < start + text.length) pairs.push(start, ordinal);
  }
  const count = pairs.length / 2;
  return {
    ok:true, count,
    at(index) {
      if (!Number.isInteger(index) || index < 0 || index >= count) return undefined;
      return {start:pairs[2 * index], number:pairs[2 * index + 1]};
    },
    lowerBound(number) {
      let lo = 0, hi = count;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (pairs[2 * mid + 1] < number) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    },
  };
}
