import type {ComparisonEntry} from './comparison-overview.ts';
import {literalQueryError, type FragmentQuery} from './fragment-find.ts';

export type ComparisonQuery = {text: string; side: 'both' | 'before' | 'after'};
export type BodyMatches = {first: number; count: number};
export type ComparisonHits = {before?: BodyMatches; after?: BodyMatches};

/** The restore action is available only for a saved source compared to the current target. */
export function toFragmentQuery(query: ComparisonQuery): FragmentQuery {
  const side = query.side === 'before' ? 'saved' : query.side === 'after' ? 'current' : 'both';
  return {text: query.text, side};
}

/** Search full bodies of changed chapters, keeping just the first UTF-16 offset and count per side. */
export function findComparisonHits(entries: readonly ComparisonEntry[], query: ComparisonQuery):
  {ok: true; hits: Map<string, ComparisonHits>} | {ok: false; error: string} {
  if (!query || (query.side !== 'both' && query.side !== 'before' && query.side !== 'after')) {
    return {ok: false, error: '请检查查找文字和查找范围。'};
  }
  const error = literalQueryError(query.text);
  if (error) return {ok: false, error};
  const {text, side} = query;
  const hits = new Map<string, ComparisonHits>();
  for (const entry of entries) {
    if (!text) {
      hits.set(entry.id, {});
      continue;
    }
    const hit: ComparisonHits = {};
    for (const key of ['before', 'after'] as const) {
      if (side !== 'both' && side !== key) continue;
      const body = entry[key]?.body;
      if (!body) continue;
      const first = body.indexOf(text);
      if (first === -1) continue;
      // Advance one unit from the previous start to include overlapping matches.
      let count = 1;
      for (let pos = body.indexOf(text, first + 1); pos !== -1; pos = body.indexOf(text, pos + 1)) count++;
      hit[key] = {first, count};
    }
    if (hit.before || hit.after) hits.set(entry.id, hit);
  }
  return {ok: true, hits};
}
