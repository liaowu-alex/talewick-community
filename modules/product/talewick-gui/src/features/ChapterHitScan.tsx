import {Button} from '@/components/base/buttons/button';
import type {ChapterScan} from '@/model/chapter-hit-scan';

type ChapterHitScanProps = {
  total: number;
  results: readonly ChapterScan[];
  running: boolean;
  only: boolean;
  onStart: () => void;
  onPause: () => void;
  onClear: () => void;
  onToggle: () => void;
};

export function ChapterHitScan({total, results, running, only, onStart, onPause, onClear, onToggle}: ChapterHitScanProps) {
  const counts = {matched: 0, context: 0, ineligible: 0, error: 0};
  for (const result of results) counts[result.status]++;
  const remaining = Math.max(0, total - results.length);
  const canStart = !running && !only && remaining > 0;
  const canToggle = only || (!running && counts.matched > 0);
  const canClear = running || only || results.length > 0;

  return <section aria-label="跨章核对" className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-button-default p-3">
    <h5 className="text-body-2-medium">跨章核对</h5>
    <p className="text-caption-1-regular text-text-secondary">核对当前筛选下各章的正文命中是否涉及改动，不改变稿件或报告范围。</p>
    <div role="status" aria-atomic="true" className="flex min-w-0 flex-col gap-1 text-caption-1-regular text-text-secondary">
      <p>{running ? '正在核对' : remaining === 0 && total > 0 ? '核对结束' : results.length > 0 ? '核对已暂停' : '尚未核对'} · 已核对 {results.length} / {total} 章</p>
      <p className="wrap-anywhere">涉及改动 {counts.matched} 章 · 仅上下文 {counts.context} 章 · 不适用 {counts.ineligible} 章 · 失败 {counts.error} 章 · 未核对 {remaining} 章</p>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {running ? <Button type="button" size="small" variant="secondary" onClick={onPause}>暂停核对</Button>
        : remaining > 0 || total === 0 ? <Button type="button" size="small" variant="secondary" disabled={!canStart}
          onClick={() => {if (canStart) onStart();}}>{results.length > 0 ? '继续核对' : '核对各章改动'}</Button> : null}
      <Button type="button" size="small" variant="secondary" disabled={!canToggle} aria-pressed={only}
        onClick={() => {if (canToggle) onToggle();}}>{only ? '显示全部匹配章节' : '只看命中改动的章节'}</Button>
      <Button type="button" size="small" variant="ghost" disabled={!canClear}
        onClick={() => {if (canClear) onClear();}}>清除核对</Button>
    </div>
    {only && <p className="text-caption-1-regular text-text-secondary">仅显示已核对且命中改动的章节。{remaining > 0 && '显示全部匹配章节后可继续核对。'}</p>}
    {total === 0 && <p className="text-caption-1-regular text-text-secondary">当前没有可核对的匹配章节。</p>}
    {counts.ineligible > 0 && <p className="text-caption-1-regular text-text-secondary">缺少一侧章节或两侧正文相同的章节不适用。</p>}
    {counts.error > 0 && <p className="text-caption-1-regular text-text-secondary">{only && '先显示全部匹配章节。'}核对失败的章节仍可能有改动，请查看本章核对结果，清除后重试。</p>}
    {remaining > 0 && <p className="text-caption-1-regular text-text-secondary">未核对的章节尚无结论。</p>}
  </section>;
}
