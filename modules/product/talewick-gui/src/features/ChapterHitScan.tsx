import type {Ref} from 'react';
import {Button} from '@/components/base/buttons/button';
import type {ChapterScan} from '@/model/chapter-hit-scan';
import type {ScanView} from '@/model/scan-queue';

type ChapterHitScanProps = {
  headingRef: Ref<HTMLHeadingElement>;
  total: number;
  results: readonly ChapterScan[];
  running: boolean;
  view: ScanView;
  started: boolean;
  retrying: boolean;
  targeting: boolean;
  batching: boolean;
  hasSelection: boolean;
  onSelection: () => void;
  notice: string;
  onStart: () => void;
  onPause: () => void;
  onClear: () => void;
  onView: (view: ScanView) => void;
  onRetry: () => void;
  onLocate: (view: 'error' | 'pending') => void;
};

export function ChapterHitScan({headingRef, total, results, running, view, started, retrying, targeting, batching, notice, hasSelection, onSelection,
  onStart, onPause, onClear, onView, onRetry, onLocate}: ChapterHitScanProps) {
  const counts = {matched: 0, context: 0, ineligible: 0, error: 0};
  for (const result of results) counts[result.status]++;
  const remaining = Math.max(0, total - results.length);
  const canStart = !running && view === 'all' && remaining > 0;
  const canRetry = !running && view === 'all' && counts.error > 0;
  const canClear = running || started || results.length > 0 || view !== 'all' || Boolean(notice);
  const status = running ? batching ? '正在核对已选章节' : targeting ? '正在核对本章' : retrying ? '正在重试失败章节' : '正在核对'
    : !started ? '尚未核对' : remaining === 0 ? '核对结束' : '核对已暂停';
  function changeView(next: ScanView, available: boolean) {
    if (!running && available) onView(next);
  }

  return <section aria-label="跨章核对" className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-button-default p-3">
    <h5 ref={headingRef} tabIndex={-1}
      className="text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">跨章核对</h5>
    <p className="text-caption-1-regular text-text-secondary">核对当前筛选下各章的正文命中是否涉及改动，不改变稿件或报告范围。</p>
    <div role="status" aria-atomic="true" className="flex min-w-0 flex-col gap-1 text-caption-1-regular text-text-secondary">
      <p>{status} · 已核对 {results.length} / {total} 章</p>
      <p className="wrap-anywhere">涉及改动 {counts.matched} 章 · 仅上下文 {counts.context} 章 · 不适用 {counts.ineligible} 章 · 失败 {counts.error} 章 · 未核对 {remaining} 章</p>
      {notice && <p className="wrap-anywhere">{notice}</p>}
    </div>
    {!running && hasSelection &&
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="small" variant="primary" onClick={onSelection}>查看勾选范围</Button>
        <p className="text-caption-1-regular text-text-secondary">只处理勾选章节请先预览。「继续核对」和「重试全部失败章节」仍按全部匹配章节执行。</p>
      </div>}
    <div className="flex flex-wrap items-center gap-2">
      {running ? !targeting && <Button type="button" size="small" variant="secondary" onClick={onPause}>
        {batching ? '停止已选核对' : retrying ? '停止重试' : '暂停核对'}
      </Button> : remaining > 0 || total === 0 ? <Button type="button" size="small" variant="secondary" disabled={!canStart}
        onClick={() => {if (canStart) onStart();}}>{started ? '继续核对' : '核对各章改动'}</Button> : null}
      {counts.error > 0 && !retrying && <Button type="button" size="small" variant="secondary" disabled={!canRetry}
        onClick={() => {if (canRetry) onRetry();}}>重试全部失败章节</Button>}
      <Button type="button" size="small" variant="ghost" disabled={!canClear}
        onClick={() => {if (canClear) onClear();}}>清除核对</Button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="small" variant="secondary" disabled={running || counts.matched === 0} aria-pressed={view === 'matched'}
        onClick={() => changeView('matched', counts.matched > 0)}>只看命中改动的章节</Button>
      <Button type="button" size="small" variant="secondary" disabled={running || counts.error === 0} aria-pressed={view === 'error'}
        onClick={() => changeView('error', counts.error > 0)}>只看失败章节</Button>
      {started && <Button type="button" size="small" variant="secondary" disabled={running || remaining === 0} aria-pressed={view === 'pending'}
        onClick={() => changeView('pending', remaining > 0)}>只看未核对章节</Button>}
      {!running && counts.error > 0 && <Button type="button" size="small" variant="ghost"
        onClick={() => onLocate('error')}>定位首个失败章节</Button>}
      {!running && started && remaining > 0 && <Button type="button" size="small" variant="ghost"
        onClick={() => onLocate('pending')}>定位首个未核对章节</Button>}
      {view !== 'all' && <Button type="button" size="small" variant="secondary" disabled={running}
        onClick={() => changeView('all', true)}>显示全部匹配章节</Button>}
    </div>
    {view !== 'all' && <p className="text-caption-1-regular text-text-secondary">
      {view === 'matched' ? '仅显示已核对且命中改动的章节。' : view === 'error' ? '仅显示核对失败的章节。' : '仅显示尚未核对的章节。'}
      {(remaining > 0 || counts.error > 0) && '显示全部匹配章节后可继续核对或批量重试。'}
    </p>}
    {total === 0 && <p className="text-caption-1-regular text-text-secondary">当前没有可核对的匹配章节。</p>}
    {counts.ineligible > 0 && <p className="text-caption-1-regular text-text-secondary">缺少一侧章节或两侧正文相同的章节不适用。</p>}
    {counts.error > 0 && <p className="text-caption-1-regular text-text-secondary">可在章节内重试。批量重试仅处理点击时的失败章节，每章一次。超过上限时请改选差异较少的存稿。</p>}
    {remaining > 0 && <p className="text-caption-1-regular text-text-secondary">{started ? '可定位到未核对的章节，优先核对其中一章。' : '未核对的章节尚无结论。'}</p>}
  </section>;
}
