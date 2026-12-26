import {useId, type Ref} from 'react';
import {resultsPageSize as comparisonPageSize} from '@/features/useBatchResults';
import {Button} from '@/components/base/buttons/button';
import {changeLabels, type BatchComparison, type ChangeFilter, type ChangeKind, type ChangeRow} from '@/model/scan-comparison';
import type {ScanRecords} from '@/model/scan-queue';
import {resultLabels, type ResultRow} from '@/model/scan-results';

type BatchComparisonPanelProps = {
  comparison: BatchComparison;
  rows: ChangeRow[];
  filter: ChangeFilter;
  page: number;
  expanded: boolean;
  attempts: ReadonlyMap<string, number>;
  records: ScanRecords;
  headingRef: Ref<HTMLHeadingElement>;
  statusRef: Ref<HTMLParagraphElement>;
  selectedId?: string;
  selectedRef: Ref<HTMLLIElement>;
  onToggle: () => void;
  onFilter: (filter: ChangeFilter) => void;
  onPage: (page: number) => void;
  onLocate: (id: string) => void;
  onDownload: () => void;
  downloadError: boolean;
};


const kinds: ChangeKind[] = ['resolved', 'persistent', 'failed', 'first', 'checked', 'ineligible', 'unprocessed', 'omitted'];
const filters: ChangeFilter[] = ['all', ...kinds];

function RoundSummary({label, row}: {label: string; row?: ResultRow}) {
  return <div role="group" aria-label={`${label}批次结果`} className="flex min-w-0 flex-col gap-1 text-caption-1-regular text-text-secondary">
    <p className="text-caption-1-semibold">{label}{row ? `第 ${row.order} 项 · ${resultLabels[row.status]} · 当时累计尝试 ${row.attempts} 次` : '未纳入'}</p>
    {row && <>
      <p>确认时为{row.kind === 'pending' ? '未核对' : '失败'}</p>
      <p className="whitespace-pre-wrap wrap-anywhere">来源　{row.before}</p>
      <p className="whitespace-pre-wrap wrap-anywhere">目标　{row.after}</p>
      {row.reason ? <p className="whitespace-pre-wrap wrap-anywhere">原因　{row.reason}</p>
        : (row.status === 'error' || row.status === 'ineligible') && <p>原因　未记录</p>}
    </>}
  </div>;
}

export function BatchComparisonPanel({comparison, rows, filter, page, expanded, attempts, records, headingRef,
  statusRef, selectedId, selectedRef, onToggle, onFilter, onPage, onLocate, onDownload, downloadError}: BatchComparisonPanelProps) {
  const contentId = useId();
  const pages = Math.max(1, Math.ceil(rows.length / comparisonPageSize));
  const start = page * comparisonPageSize;
  const visible = rows.slice(start, start + comparisonPageSize);
  return <section aria-label="两次批次对比" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border-button-default p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h5 ref={headingRef} tabIndex={-1} className="text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">两次批次对比</h5>
      <Button type="button" size="small" variant="secondary" aria-expanded={expanded} aria-controls={contentId} onClick={onToggle}>
        {expanded ? '收起批次对比' : '展开批次对比'}
      </Button>
    </div>
    <div className="flex min-w-0 flex-col gap-1 text-caption-1-regular text-text-secondary">
      <p>最近两次已结束或停止的确认批次，共 {comparison.rows.length} 章。</p>
      <p className="wrap-anywhere">{kinds.filter(kind => comparison.counts[kind] > 0).map(kind => `${changeLabels[kind]} ${comparison.counts[kind]} 章`).join(' · ')}</p>
      <p>成功仅指文字核对完成。单章重试不会改写两轮记录。</p>
    </div>
    <div id={contentId} hidden={!expanded} className="min-w-0">
      {expanded && <div className="flex min-w-0 flex-col gap-3">
        <p className="text-caption-1-regular text-text-secondary">按上次顺序排列，本次新增章列在最后。「仍失败」指两轮都失败，「本次失败」仅列其余失败章。未纳入或未执行的章节不计为已解决。</p>
        <div className="flex flex-wrap gap-2">
          {filters.map(value => <Button key={value} type="button" size="small"
            variant={filter === value ? 'primary' : 'secondary'} aria-pressed={filter === value}
            onClick={() => {if (filter !== value) onFilter(value);}}>{changeLabels[value]}</Button>)}
        </div>
        <p role="status" ref={statusRef} tabIndex={-1}
          className="text-caption-1-regular text-text-secondary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{changeLabels[filter]} · 显示 {visible.length ? start + 1 : 0}–{visible.length ? start + visible.length : 0} / {rows.length} 项 · 第 {page + 1} / {pages} 页</p>
        <div className="flex flex-wrap gap-2">
          {pages > 1 && <>
            <Button type="button" size="small" variant="secondary" disabled={page <= 0}
              onClick={() => {if (page > 0) onPage(page - 1);}}>上一页对比</Button>
            <Button type="button" size="small" variant="secondary" disabled={page + 1 >= pages}
              onClick={() => {if (page + 1 < pages) onPage(page + 1);}}>下一页对比</Button>
          </>}
          <Button type="button" size="small" variant="secondary" disabled={!rows.length}
            onClick={() => {if (rows.length) onDownload();}}>下载对比明细</Button>
        </div>
        <p className="text-caption-1-regular text-text-secondary">下载当前对比筛选全部页，含两轮章名、状态、次数和原因。下方「当前」提示随核对更新，不写入文件。文件不含正文和查找条件。</p>
        {downloadError && <p role="alert" className="text-body-2-regular text-text-error-primary">未能下载对比明细，请重试。</p>}
        {visible.length ? <ol start={start + 1} className="flex min-w-0 flex-col gap-2">
          {visible.map((row, index) => {
            const live = records.get(row.id);
            const latestAttempts = row.current?.attempts ?? row.previous?.attempts ?? 0;
            return <li key={row.id} aria-label={`第 ${start + index + 1} 项批次对比`}
              ref={selectedId === row.id ? selectedRef : undefined} tabIndex={-1}
              className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-button-default p-3 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
              <p className="text-body-2-medium">{start + index + 1}. {changeLabels[row.kind]}</p>
              {!row.previous && row.current && <p className="text-caption-1-semibold text-text-secondary">本次新纳入，上次批次没有此章。</p>}
              <div className="grid min-w-0 gap-3 md:grid-cols-2">
                <RoundSummary label="上次" row={row.previous}/>
                <RoundSummary label="本次" row={row.current}/>
              </div>
              {(attempts.get(row.id) ?? 0) > latestAttempts && <p className="text-caption-1-semibold text-text-secondary">此后已再核对，以上仍为两次批次当时结果。</p>}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="small" variant="secondary" onClick={() => onLocate(row.id)}>定位对比章</Button>
                <p className="text-caption-1-regular text-text-secondary">
                  当前{!live ? '未核对，可优先核对' : live.status === 'error' ? '失败，可单独重试' : resultLabels[live.status]}
                </p>
              </div>
            </li>;
          })}
        </ol> : <p className="text-body-2-regular">{filter === 'all' ? '这两次批次没有可显示的章节。' : `当前没有“${changeLabels[filter]}”章节，可切换“全部变化”查看。`}</p>}
        {pages > 1 && <div className="flex flex-wrap gap-2">
          {page > 0 && <Button type="button" size="small" variant="secondary" onClick={() => onPage(page - 1)}>查看上页对比</Button>}
          {page + 1 < pages && <Button type="button" size="small" variant="secondary" onClick={() => onPage(page + 1)}>查看下页对比</Button>}
        </div>}
      </div>}
    </div>
  </section>;
}
