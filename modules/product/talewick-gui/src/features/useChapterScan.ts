import {useEffect, useMemo, useState} from 'react';
import {scanChapterHits, type ChapterScan} from '@/model/chapter-hit-scan';
import {applyScanResult, scanEntries, scanQueue, type ScanRecords, type ScanView} from '@/model/scan-queue';
import type {ComparisonEntry} from '@/model/comparison-overview';
import type {ComparisonQuery} from '@/model/comparison-find';
import {buildScanList, type ListItem, type ListKind} from '@/model/scan-list';
import {planBatch, sameBatch, selectBatch, type BatchPlan} from '@/model/scan-batch';
import {captureResults, type BatchResults} from '@/model/scan-results';

type Job = {
  kind: 'pending' | 'error' | 'selected';
  tasks: Pick<ListItem, 'id' | 'kind'>[];
  plan?: BatchPlan;
  failed: number;
  ineligible: number;
  cursor: number;
  target?: string;
};
type Progress = {
  started: boolean;
  view: ScanView;
  records: ScanRecords;
  attempts: ReadonlyMap<string, number>;
  job?: Job;
  selected: ReadonlySet<string>;
  preview?: BatchPlan;
  lastBatch?: BatchResults;
  notice: string;
  completedId?: string;
};
const empty: Progress = {started:false, view:'all', selected:new Set(), records:new Map(), attempts:new Map(), notice:''};

function batchSummary(job: Job, stopped = false) {
  const remaining = job.tasks.length - job.cursor;
  const phase = stopped ? '已停止' : remaining ? '进行中' : '结束';
  const success = job.cursor - job.failed - job.ineligible;
  const rest = stopped && remaining ? ` 剩余 ${remaining} 章仍勾选，可重新预览后继续。` : '';
  return `已选核对${phase} · 已处理 ${job.cursor} / ${job.tasks.length} 章，核对成功 ${success} 章，失败 ${job.failed} 章，不适用 ${job.ineligible} 章。${rest}`;
}

function retrySummary(job: Job, stopped: boolean) {
  return `重试${stopped ? '已停止' : '结束'} · 已处理 ${job.cursor} / ${job.tasks.length} 章，核对成功 ${job.cursor - job.failed} 章，仍失败 ${job.failed} 章。`;
}

/** The comparison remounts on source changes and clears on every filter edit.
 * Jobs capture IDs once. Failures stay visible but are never enqueued automatically. */
export function useChapterScan(entries: ComparisonEntry[], query: ComparisonQuery, enabled: boolean, listKind: ListKind) {
  const [progress, setProgress] = useState(empty);
  if (!enabled && progress !== empty) setProgress(empty);
  const {started, view, records, attempts, job, notice, completedId, selected, preview, lastBatch} = enabled ? progress : empty;
  const chapters = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
  const results = useMemo(() => Array.from(records.values()), [records]);
  const visible = useMemo(() => scanEntries(entries, records, view), [entries, records, view]);

  const list = useMemo(() => started && !job
    ? buildScanList(entries, records, attempts, listKind) : undefined,
  [started, job, entries, records, attempts, listKind]);
  const plan = useMemo(() => planBatch(list?.items ?? [], selected), [list, selected]);

  useEffect(() => {
    if (!job || !enabled) return;
    const timer = window.setTimeout(() => {
      let updated = records;
      const counts = new Map(attempts);
      const remaining = new Set(selected);
      let {cursor, failed, ineligible} = job;
      const deadline = performance.now() + 8;
      while (cursor < job.tasks.length && cursor - job.cursor < 8) {
        const {id, kind} = job.tasks[cursor++];
        const entry = chapters.get(id);
        remaining.delete(id);
        if (!entry) {failed++; continue;}
        let result: ChapterScan;
        try {result = scanChapterHits(entry, query);}
        catch {result = {status:'error', reason:'本章计算失败，请单独重试。'};}
        updated = applyScanResult(updated, id, kind, result);
        counts.set(id, (counts.get(id) ?? 0) + 1);
        if (result.status === 'error') failed++;
        if (result.status === 'ineligible') ineligible++;
        if (performance.now() >= deadline) break;
      }
      const next = {...job, cursor, failed, ineligible};
      const finished = cursor === job.tasks.length;
      let message = '';
      if (job.kind === 'selected') {
        message = batchSummary(next);
      } else if (job.target) {
        const failed = updated.get(job.target)?.status === 'error';
        message = job.kind === 'error' ? (failed ? '本章重试后仍失败。' : '本章重试成功。')
          : (failed ? '优先核对失败。' : '本章已优先核对。');
      } else if (job.kind === 'error') {
        message = finished ? retrySummary(next, false) : `已重试 ${cursor} / ${job.tasks.length} 章`;
      }
      // Clearing, pausing or replacing a job invalidates an already queued callback.
      setProgress(prev => prev === progress ? {
        ...prev, selected:remaining, records:updated, attempts:counts, job:finished ? undefined : next,
        // Store the result alongside the final slice, before any later retries.
        lastBatch:finished && job.plan ? captureResults(job.plan, cursor, updated, counts) : prev.lastBatch,
        view:job.target ? 'all' : view, notice:message, completedId:job.target,
      } : prev);
    }, 16);
    return () => window.clearTimeout(timer);
  }, [enabled, job, chapters, query, progress, attempts, records, view, selected]);

  function begin(kind: ListItem['kind'], target?: string) {
    if (!enabled || job || (!target && view !== 'all') || (!started && (target || kind === 'error'))) return;
    const ids = scanQueue(entries, records, kind, target);
    if (!ids.length) return;
    setProgress(prev => prev === progress ? {
      ...prev, started:true, preview:undefined, completedId:undefined, notice:'',
      job:{kind, tasks:ids.map(id => ({id, kind})), target, cursor:0, failed:0, ineligible:0},
    } : prev);
  }

  function confirmBatch() {
    if (!list || !preview || !plan.items.length || !sameBatch(preview, plan)) return;
    // Freeze both ID and intent. A newly failed first attempt never becomes a retry in this run.
    const batch: Job = {
      kind:'selected', plan, tasks:plan.items, cursor:0, failed:0, ineligible:0,
    };
    setProgress(prev => prev === progress ? {
      ...prev, view:'all', job:batch, lastBatch:undefined, preview:undefined, completedId:undefined, notice:batchSummary(batch),
    } : prev);
  }

  return {
    list, selected, plan, preview, confirmBatch, lastBatch,
    batching:job?.kind === 'selected',
    select(items: readonly ListItem[], checked: boolean) {
      setProgress(prev => prev.started && !prev.job ? {
        ...prev, selected:selectBatch(prev.selected, items, checked), preview:undefined,
      } : prev);
    },
    clearSelection() {
      setProgress(prev => prev.started && !prev.job ? {...prev, selected:new Set(), preview:undefined} : prev);
    },
    previewBatch() {
      if (plan.items.length) setProgress(prev => prev === progress ? {...prev, preview:plan} : prev);
    },
    cancelPreview() {
      setProgress(prev => prev.preview ? {...prev, preview:undefined} : prev);
    },
    results, started, view, visible, byId:records, attempts, notice, completedId,
    running:Boolean(job), targeting:Boolean(job?.target), retrying:job?.kind === 'error' && !job.target,
    start: () => begin('pending'),
    retry: () => begin('error'),
    target: (id: string) => begin(records.has(id) ? 'error' : 'pending', id),
    pause() {
      setProgress(prev => prev.job ? {
        ...prev, job:undefined,
        lastBatch:prev.job.plan
          ? captureResults(prev.job.plan, prev.job.cursor, prev.records, prev.attempts) : prev.lastBatch,
        notice:prev.job.kind === 'selected' ? batchSummary(prev.job, true)
          : prev.job.kind === 'error' ? retrySummary(prev.job, true) : '',
      } : prev);
    },
    clear() {setProgress(empty);},
    show(next: ScanView) {
      if (started && !job && scanEntries(entries, records, next).length) {
        setProgress({...progress, preview:undefined, view:next, completedId:undefined, notice:completedId ? '' : notice});
      }
    },
  };
}
