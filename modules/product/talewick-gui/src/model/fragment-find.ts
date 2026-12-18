import type {FragmentChange, FragmentRestorePlan} from './fragment-restore.ts';

export type FragmentQuery = {text: string; side: 'both' | 'current' | 'saved'};
export type FragmentHit = {current?: number; saved?: number};

/** Use the full, original change list. All preceding edits in a chapter affect its saved offsets. */
export function sourcePositions(changes: readonly FragmentChange[]): number[] {
  const shifts = new Map<number, number>();
  return changes.map(change => {
    const shift = shifts.get(change.chapterIndex) ?? 0;
    shifts.set(change.chapterIndex, shift + change.saved.length - change.current.length);
    return change.start + shift;
  });
}

/** Shared by the comparison and fragment filters. Empty text disables filtering. */
export function literalQueryError(text: unknown): string | null {
  if (typeof text !== 'string') return '请检查查找文字和查找范围。';
  if (text.length > 200) return '查找文字不能超过 200 个 UTF-16 单位。';
  for (const character of text) {
    if ('\r\n\v\f\u0085\u2028\u2029'.includes(character)) return '查找文字只能是单行，不能含换行符。';
    const point = character.codePointAt(0)!;
    if (point >= 0xd800 && point <= 0xdfff) return '查找文字含有不完整的字符，请重新输入。';
  }
  return null;
}

/** A hit must start before end and finish after start, even when start === end.
 * Restrict indexOf to the changed span plus at most query.length - 1 units per side.
 * This also finds overlapping occurrences without scanning each chapter repeatedly.
 */
function firstHit(body: string, start: number, end: number, text: string): number | undefined {
  const left = Math.max(0, start - text.length + 1);
  const right = Math.min(body.length, end + text.length - 1);
  if (right - left < text.length) return undefined;
  const offset = body.slice(left, right).indexOf(text);
  return offset === -1 ? undefined : left + offset;
}

/** Pass listFragmentChanges(plan).changes before filtering or paging. Keys are original indices. */
export function findFragmentHits(plan: FragmentRestorePlan, changes: readonly FragmentChange[], query: FragmentQuery):
  {ok: true; hits: Map<number, FragmentHit>} | {ok: false; error: string} {
  if (!query || (query.side !== 'both' && query.side !== 'current' && query.side !== 'saved')) {
    return {ok: false, error: '请检查查找文字和查找范围。'};
  }
  const error = literalQueryError(query.text);
  if (error) return {ok: false, error};
  const hits = new Map<number, FragmentHit>();
  const {text, side} = query;
  const positions = text && side !== 'current' ? sourcePositions(changes) : null;
  for (const [index, change] of changes.entries()) {
    const chapter = plan.chapters[change.chapterIndex];
    if (plan.scopeChapterId !== undefined && chapter.id !== plan.scopeChapterId) continue;
    const hit: FragmentHit = {};
    if (!text) {
      hits.set(index, hit);
      continue;
    }
    if (side !== 'saved') {
      const start = firstHit(chapter.body, change.start, change.end, text);
      if (start !== undefined) hit.current = start;
    }
    if (positions) {
      const body = plan.source.chapters[change.sourceIndex].body;
      const from = positions[index];
      const start = firstHit(body, from, from + change.saved.length, text);
      if (start !== undefined) hit.saved = start;
    }
    if (hit.current !== undefined || hit.saved !== undefined) hits.set(index, hit);
  }
  return {ok: true, hits};
}
