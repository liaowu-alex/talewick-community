import {indexChangedHits, type ChangedCursor} from './changed-hits.ts';
import type {ComparisonQuery} from './comparison-find.ts';
import type {ComparisonEntry} from './comparison-overview.ts';
import {literalQueryError} from './fragment-find.ts';
import {listChapterChanges} from './fragment-restore.ts';

export type SideSummary = {count: number; first?: ChangedCursor};
export type ChapterScan =
  | {status: 'matched' | 'context'; before?: SideSummary; after?: SideSummary}
  | {status: 'ineligible' | 'error'; reason: string};

/** Scan one body-search result. Keep the first original cursor, never the chapter's hit index. */
export function scanChapterHits(entry: ComparisonEntry, query: ComparisonQuery): ChapterScan {
  try {
    const {text, side} = query;
    if (side !== 'both' && side !== 'before' && side !== 'after') {
      return {status: 'error', reason: '请检查查找正文范围。'};
    }
    const error = literalQueryError(text);
    if (error || !text) return {status: 'error', reason: error || '请先输入查找文字。'};

    const {id, before, after} = entry;
    if (!before || !after) return {status: 'ineligible', reason: '只有两侧共有的章节可以核对改动。'};
    const saved = before.body;
    const current = after.body;
    if (typeof id !== 'string' || !id.trim() || before.id !== id || after.id !== id ||
        typeof saved !== 'string' || typeof current !== 'string') {
      return {status: 'error', reason: '章节信息无效，请重新打开对比。'};
    }
    if (saved === current) return {status: 'ineligible', reason: '两侧章节正文相同。'};

    // Use the same direction as fragment restoration, including ambiguous repeated text.
    const pair = listChapterChanges(current, saved);
    if (!pair.ok) return {status: 'error', reason: pair.error};
    const result: ChapterScan = {status: 'context'};
    for (const key of ['before', 'after'] as const) {
      if (side !== 'both' && side !== key) continue;
      const index = key === 'before'
        ? indexChangedHits(saved, text, 'saved', pair.changes)
        : indexChangedHits(current, text, 'current', pair.changes);
      if (!index.ok) return {status: 'error', reason: index.error};
      if (!index.count) {
        result[key] = {count: 0};
        continue;
      }
      const first = index.at(0);
      if (!first) return {status: 'error', reason: '无法定位首处改动，请重新核对。'};
      result[key] = {count: index.count, first};
      result.status = 'matched';
    }
    return result;
  } catch {
    return {status: 'error', reason: '无法核对本章改动，请稍后重试。'};
  }
}
