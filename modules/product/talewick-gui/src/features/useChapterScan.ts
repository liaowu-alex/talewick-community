import {useEffect, useMemo, useState} from 'react';
import {scanChapterHits, type ChapterScan} from '@/model/chapter-hit-scan';
import {applyScanResult, scanEntries, scanQueue, type ScanRecords, type ScanView} from '@/model/scan-queue';
import type {ComparisonEntry} from '@/model/comparison-overview';
import type {ComparisonQuery} from '@/model/comparison-find';

type Job = {
  kind: 'pending' | 'error';
  ids: string[];
  cursor: number;
  target?: string;
  recovered: number;
};
type Progress = {
  started: boolean;
  view: ScanView;
  records: ScanRecords;
  attempts: ReadonlyMap<string, number>;
  job?: Job;
  notice: string;
  completedId?: string;
};
const empty: Progress = {started:false, view:'all', records:new Map(), attempts:new Map(), notice:''};

function retrySummary(job: Job, stopped: boolean) {
  return `重试${stopped ? '已停止' : '结束'} · 已处理 ${job.cursor} / ${job.ids.length} 章，核对成功 ${job.recovered} 章，仍失败 ${job.cursor - job.recovered} 章。`;
}

/** The comparison remounts on source changes and clears on every filter edit.
 * Jobs capture IDs once. Failures stay visible but are never enqueued automatically. */
export function useChapterScan(entries: ComparisonEntry[], query: ComparisonQuery, enabled: boolean) {
  const [progress, setProgress] = useState(empty);
  if (!enabled && progress !== empty) setProgress(empty);
  const {started, view, records, attempts, job, notice, completedId} = enabled ? progress : empty;
  const chapters = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
  const results = useMemo(() => Array.from(records.values()), [records]);
  const visible = useMemo(() => scanEntries(entries, records, view), [entries, records, view]);

  useEffect(() => {
    if (!job || !enabled) return;
    const timer = window.setTimeout(() => {
      let updated = records;
      const counts = new Map(attempts);
      let {cursor, recovered} = job;
      const deadline = performance.now() + 8;
      while (cursor < job.ids.length && cursor - job.cursor < 8) {
        const id = job.ids[cursor++];
        const entry = chapters.get(id);
        if (!entry) continue;
        let result: ChapterScan;
        try {result = scanChapterHits(entry, query);}
        catch {result = {status:'error', reason:'本章计算失败，请单独重试。'};}
        updated = applyScanResult(updated, id, job.kind, result);
        counts.set(id, (counts.get(id) ?? 0) + 1);
        if (job.kind === 'error' && result.status !== 'error') recovered++;
        if (performance.now() >= deadline) break;
      }
      const next = {...job, cursor, recovered};
      const finished = cursor === job.ids.length;
      let message = '';
      if (job.target) {
        const failed = updated.get(job.target)?.status === 'error';
        message = job.kind === 'error' ? (failed ? '本章重试后仍失败。' : '本章重试成功。')
          : (failed ? '优先核对失败。' : '本章已优先核对。');
      } else if (job.kind === 'error') {
        message = finished ? retrySummary(next, false) : `已重试 ${cursor} / ${job.ids.length} 章`;
      }
      // Clearing, pausing or replacing a job invalidates an already queued callback.
      setProgress(prev => prev === progress ? {
        ...prev, records:updated, attempts:counts, job:finished ? undefined : next,
        view:job.target ? 'all' : view, notice:message, completedId:job.target,
      } : prev);
    }, 16);
    return () => window.clearTimeout(timer);
  }, [enabled, job, chapters, query, progress, attempts, records, view]);

  function begin(kind: Job['kind'], target?: string) {
    if (!enabled || job || (!target && view !== 'all') || (!started && (target || kind === 'error'))) return;
    const ids = scanQueue(entries, records, kind, target);
    if (!ids.length) return;
    setProgress(prev => prev === progress ? {
      ...prev, started:true, job:{kind, ids, target, cursor:0, recovered:0}, completedId:undefined, notice:'',
    } : prev);
  }

  return {
    results, started, view, visible, byId:records, attempts, notice, completedId,
    running:Boolean(job), targeting:Boolean(job?.target), retrying:job?.kind === 'error' && !job.target,
    start: () => begin('pending'),
    retry: () => begin('error'),
    target: (id: string) => begin(records.has(id) ? 'error' : 'pending', id),
    pause() {
      setProgress(prev => prev.job ? {
        ...prev, job:undefined, notice:prev.job.kind === 'error' ? retrySummary(prev.job, true) : '',
      } : prev);
    },
    clear() {setProgress(empty);},
    show(next: ScanView) {
      if (started && !job && scanEntries(entries, records, next).length) {
        setProgress({...progress, view:next, completedId:undefined, notice:completedId ? '' : notice});
      }
    },
  };
}
