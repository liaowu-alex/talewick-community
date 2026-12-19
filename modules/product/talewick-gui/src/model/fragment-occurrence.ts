import {literalQueryError, sourcePositions, type FragmentHit} from './fragment-find.ts';
import type {FragmentChange, FragmentRestorePlan} from './fragment-restore.ts';

export type FragmentOccurrence = {
  chapterId: string;
  side: 'current' | 'saved';
  text: string;
  start: number;
  number: number;
};

/** Match the comparison cursor, counting overlaps from the start of this side of the chapter. */
function matchesCursor(body: string, {text, start, number}: FragmentOccurrence): boolean {
  if (!Number.isSafeInteger(start) || start < 0 || start + text.length > body.length ||
      !Number.isSafeInteger(number) || number < 1 || number > start + 1 || !body.startsWith(text, start)) return false;
  let position = -1;
  for (let n = 0; n < number; n++) {
    position = body.indexOf(text, position + 1);
    if (position < 0 || position > start) return false;
  }
  return position === start;
}

/** Pass the scoped plan's complete, unfiltered listFragmentChanges result.
 * A valid cursor in unchanged context returns an empty map, never a different occurrence.
 */
export function findOccurrenceHits(
  plan: FragmentRestorePlan, changes: readonly FragmentChange[], occurrence: FragmentOccurrence,
): {ok: true; hits: Map<number, FragmentHit>} | {ok: false; error: string} {
  const invalid = {ok: false, error: '这次命中的定位信息无效，请返回版本对比重新定位。'} as const;
  if (!occurrence || !plan || !Array.isArray(plan.chapters) || !Array.isArray(plan.source?.chapters) ||
      !Array.isArray(changes) || !changes.length) return invalid;
  const {chapterId, side, text, start} = occurrence;
  if (typeof chapterId !== 'string' || !chapterId.trim() || plan.scopeChapterId !== chapterId ||
      (side !== 'current' && side !== 'saved')) return invalid;
  const error = literalQueryError(text);
  if (error) return {ok: false, error};
  if (!text.length) return invalid;

  const chapterIndex = plan.chapters.findIndex(chapter => chapter?.id === chapterId);
  const sourceIndex = plan.source.chapters.findIndex(chapter => chapter?.id === chapterId);
  if (chapterIndex < 0 || sourceIndex < 0) return invalid;
  const current = plan.chapters[chapterIndex].body;
  const saved = plan.source.chapters[sourceIndex].body;
  if (typeof current !== 'string' || typeof saved !== 'string' || current === saved ||
      !matchesCursor(side === 'current' ? current : saved, occurrence)) return invalid;

  for (const change of changes) {
    if (!change || change.chapterIndex !== chapterIndex || change.sourceIndex !== sourceIndex ||
        typeof change.current !== 'string' || typeof change.saved !== 'string') return invalid;
  }
  const positions = sourcePositions(changes);
  const hits = new Map<number, FragmentHit>();
  const end = start + text.length;
  let previousEnd = 0, previousSavedEnd = 0;
  for (const [index, change] of changes.entries()) {
    // A filtered or stale list would silently renumber cards or shift saved positions.
    const savedStart = positions[index];
    if (!Number.isSafeInteger(change.start) || change.start < previousEnd || change.current === change.saved ||
        change.end !== change.start + change.current.length ||
        change.end > current.length || savedStart + change.saved.length > saved.length ||
        current.slice(previousEnd, change.start) !== saved.slice(previousSavedEnd, savedStart) ||
        !current.startsWith(change.current, change.start) || !saved.startsWith(change.saved, savedStart)) return invalid;
    previousEnd = change.end;
    previousSavedEnd = savedStart + change.saved.length;
    const from = side === 'current' ? change.start : savedStart;
    const to = from + change[side].length;
    // At a zero-width gap these strict comparisons require a character on each side.
    if (start < to && end > from) hits.set(index, {[side]: start});
  }
  if (current.slice(previousEnd) !== saved.slice(previousSavedEnd)) return invalid;
  return {ok: true, hits};
}
