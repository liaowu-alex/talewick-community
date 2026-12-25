import type {ReactNode, Ref} from 'react';
import {resultsPageSize} from '@/features/useBatchResults';
import {Button} from '@/components/base/buttons/button';
import {resultLabels, type BatchResults, type ResultFilter, type ResultRow, type ResultStatus} from '@/model/scan-results';

type BatchResultsPanelProps = {
  available: number;
  onPreview: () => void;
  followupButton: Ref<HTMLButtonElement>;
  children: ReactNode;
  batch: BatchResults;
  rows: ResultRow[];
  filter: ResultFilter;
  page: number;
  attempts: ReadonlyMap<string, number>;
  onFilter: (value: ResultFilter) => void;
  onPage: (value: number) => void;
  onLocate: (id: string) => void;
  onDownload: () => void;
  onList: () => void;
  downloadError: boolean;
  headingRef: Ref<HTMLHeadingElement>;
};


const statuses: ResultStatus[] = ['matched', 'context', 'ineligible', 'error', 'unprocessed'];
const filters: ResultFilter[] = ['all', ...statuses];

export function BatchResultsPanel({batch, rows, filter, page, attempts, onFilter, onPage, onLocate,
  onList, onDownload, downloadError, headingRef, available, onPreview, followupButton, children}: BatchResultsPanelProps) {
  // The navigation hook also uses this page size for cross-page jumps.
  const pages = Math.max(1, Math.ceil(rows.length / resultsPageSize));
  const start = page * resultsPageSize;
  const visible = rows.slice(start, start + resultsPageSize);
  const first = visible.length ? start + 1 : 0;
  const last = visible.length ? start + visible.length : 0;

  return <section aria-label="最近批次明细" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border-button-default p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h5 ref={headingRef} tabIndex={-1} className="text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">最近批次明细</h5>
      <Button type="button" size="small" variant="ghost" onClick={onList}>前往待处理清单</Button>
    </div>
    <div className="flex min-w-0 flex-col gap-1 text-caption-1-regular text-text-secondary">
      <p>{batch.stopped ? '批次已停止' : '批次已结束'} · 确认核对 {batch.rows.length} 章 · 筛选外跳过 {batch.hidden} 章</p>
      <p className="wrap-anywhere">{statuses.map(status => `${resultLabels[status]} ${batch.counts[status]} 章`).join(' · ')}</p>
      <p>按确认顺序保留当时结果。再次核对不会改写明细，确认下一批时会替换。</p>
    </div>
    <div className="flex flex-wrap gap-2">
      {filters.map(value => <Button key={value} type="button" size="small"
        variant={filter === value ? 'primary' : 'secondary'} aria-pressed={filter === value}
        onClick={() => {if (value !== filter) onFilter(value);}}>{resultLabels[value]}</Button>)}
    </div>
    <p role="status" className="text-caption-1-regular text-text-secondary">{resultLabels[filter]} · 显示 {first}–{last} / {rows.length} 项 · 第 {page + 1} / {pages} 页</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="small" variant="secondary" disabled={page <= 0}
        onClick={() => {if (page > 0) onPage(page - 1);}}>上一页结果</Button>
      <Button type="button" size="small" variant="secondary" disabled={page + 1 >= pages}
        onClick={() => {if (page + 1 < pages) onPage(page + 1);}}>下一页结果</Button>
      <Button type="button" size="small" variant="secondary" disabled={rows.length === 0}
        onClick={() => {if (rows.length > 0) onDownload();}}>下载批次明细</Button>
    </div>
    <p className="text-caption-1-regular text-text-secondary">下载本批次当前结果筛选的全部页，包含章名、当时状态、原因和次数，不含正文或查找条件。</p>
    {downloadError && <p role="alert" className="text-body-2-regular text-text-error-primary">未能下载批次明细，请重试。</p>}
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Button type="button" size="small" variant="secondary" ref={followupButton}
        disabled={!available || Boolean(children)} onClick={onPreview}>预览继续核对</Button>
      <p className="text-caption-1-regular text-text-secondary">{available
        ? `当前筛选全部页中仍有 ${available} 章可处理。按最新状态核对或重试，跳过已解决章节。`
        : '当前筛选下没有仍需处理的失败或未执行章节。'}</p>
    </div>
    {children}
    {visible.length > 0 ? <ol className="flex min-w-0 flex-col gap-2">
      {visible.map(row => <li key={row.id} value={row.order} aria-label={`本批次第 ${row.order} 章结果`}
        className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-button-default p-3">
        <p className="text-body-2-medium">{row.order}. {resultLabels[row.status]} · 当时累计尝试 {row.attempts} 次</p>
        <div className="flex min-w-0 flex-col gap-1 text-caption-1-regular text-text-secondary">
          <p>确认时为{row.kind === 'pending' ? '未核对' : '失败'}</p>
          <p className="whitespace-pre-wrap wrap-anywhere">来源　{row.before}</p>
          <p className="whitespace-pre-wrap wrap-anywhere">目标　{row.after}</p>
          {row.reason ? <p className="whitespace-pre-wrap wrap-anywhere">原因　{row.reason}</p>
            : (row.status === 'error' || row.status === 'ineligible') && <p>原因　未记录</p>}
          {(attempts.get(row.id) ?? 0) > row.attempts && <p className="text-caption-1-semibold">此后已再核对，以上仍为本批次当时结果。</p>}
        </div>
        <Button type="button" size="small" variant="secondary" className="self-start" onClick={() => onLocate(row.id)}>定位结果章</Button>
      </li>)}
    </ol> : <p className="text-body-2-regular">{filter === 'all'
      ? '本批次没有可显示的结果。'
      : `本批次没有“${resultLabels[filter]}”结果，可切换“全部结果”查看。`}</p>}
  </section>;
}
