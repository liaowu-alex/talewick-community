import {useEffect, useMemo, useState} from 'react';
import {scanChapterHits, type ChapterScan} from '@/model/chapter-hit-scan';
import type {ComparisonEntry} from '@/model/comparison-overview';
import type {ComparisonQuery} from '@/model/comparison-find';

type Progress = {running:boolean; only:boolean; results:ChapterScan[]};
const empty: Progress = {running:false, only:false, results:[]};

/** The enclosing comparison remounts on source changes and clears on each filter edit.
 * Compute a short batch per turn. Never retain chapter bodies or per-hit indices here. */
export function useChapterScan(entries: ComparisonEntry[], query: ComparisonQuery, enabled: boolean) {
  const [progress, setProgress] = useState(empty);
  if (!enabled && progress !== empty) setProgress(empty);
  const {running, only, results} = enabled ? progress : empty;

  useEffect(() => {
    if (!running || !enabled) return;
    const timer = window.setTimeout(() => {
      const batch: ChapterScan[] = [];
      const deadline = performance.now() + 8;
      // Always finish the current chapter. Its own diff has separate size and edit limits.
      for (let i = results.length; i < entries.length && batch.length < 8; i++) {
        try {
          batch.push(scanChapterHits(entries[i], query));
        } catch {
          batch.push({status:'error', reason:'本章计算失败，请清除核对后重试。'});
        }
        if (performance.now() >= deadline) break;
      }
      // A stale timer must never publish into another search or resume a paused scan.
      setProgress(prev => prev === progress ? {
        results: [...results, ...batch], running: results.length + batch.length < entries.length, only:false,
      } : prev);
    }, 16);
    return () => window.clearTimeout(timer);
  }, [enabled, entries, progress, query, results, running]);

  const byId = useMemo(() => new Map(results.map((result, i) => [entries[i].id, result])), [entries, results]);
  const visible = useMemo(() => only ? entries.filter(entry => byId.get(entry.id)?.status === 'matched') : entries,
    [only, entries, byId]);

  return {
    results, running, only, visible, byId,
    start() {
      if (enabled && !running && !only && results.length < entries.length) setProgress({...progress, running:true});
    },
    pause() {setProgress(prev => prev.running ? {...prev, running:false} : prev);},
    clear() {setProgress(empty);},
    toggle() {
      if (!running && results.some(r => r.status === 'matched')) setProgress({...progress, only:!only});
    },
  };
}
