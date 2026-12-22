import type {Ref} from 'react';
import {Button} from '@/components/base/buttons/button';
import type {ListItem, ListKind} from '@/model/scan-list';

type ScanListProps = {
  items: ListItem[];
  kind: ListKind;
  onKind: (kind: ListKind) => void;
  page: number;
  onPage: (page: number) => void;
  onLocate: (id: string) => void;
  onDownload: () => void;
  downloadError: boolean;
  headingRef: Ref<HTMLHeadingElement>;
};

export const listPageSize = 8;

export function ScanList({items, kind, onKind, page, onPage, onLocate, onDownload, downloadError, headingRef}: ScanListProps) {
  // The parent owns page clamping, source validity and focus restoration.
  const pages = Math.max(1, Math.ceil(items.length / listPageSize));
  const start = page * listPageSize;
  const visible = items.slice(start, start + listPageSize);
  const first = visible.length ? start + 1 : 0;
  const last = visible.length ? start + visible.length : 0;
  const scope = kind === 'error' ? '失败章节' : kind === 'pending' ? '未核对章节' : '全部待处理章节';

  return <section aria-label="待处理章节清单" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border-button-default p-3">
    <h5 ref={headingRef} tabIndex={-1} className="text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">待处理章节清单</h5>
    <p className="text-caption-1-regular text-text-secondary">清单筛选不改变正文搜索和报告范围。定位后可手动核对。</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="small" variant={kind === 'all' ? 'primary' : 'secondary'} aria-pressed={kind === 'all'} onClick={() => onKind('all')}>全部待处理</Button>
      <Button type="button" size="small" variant={kind === 'error' ? 'primary' : 'secondary'} aria-pressed={kind === 'error'} onClick={() => onKind('error')}>仅列失败</Button>
      <Button type="button" size="small" variant={kind === 'pending' ? 'primary' : 'secondary'} aria-pressed={kind === 'pending'} onClick={() => onKind('pending')}>仅列未核对</Button>
    </div>
    <p role="status" className="text-caption-1-regular text-text-secondary">{scope} · 显示 {first}–{last} / {items.length} 项 · 第 {page + 1} / {pages} 页</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="small" variant="secondary" disabled={page <= 0}
        onClick={() => {if (page > 0) onPage(page - 1);}}>上一页</Button>
      <Button type="button" size="small" variant="secondary" disabled={page + 1 >= pages}
        onClick={() => {if (page + 1 < pages) onPage(page + 1);}}>下一页</Button>
      <Button type="button" size="small" variant="secondary" disabled={items.length === 0}
        onClick={() => {if (items.length > 0) onDownload();}}>下载待处理清单</Button>
    </div>
    <p className="text-caption-1-regular text-text-secondary">下载当前清单全部页，含章名，不含正文或查找文字。</p>
    {downloadError && <p role="alert" className="text-body-2-regular text-text-error-primary">未能下载清单，请重试。</p>}
    {visible.length > 0 ? <ol start={start + 1} className="flex min-w-0 flex-col gap-2">
      {visible.map((item, index) => {
        const {before, after, beforeIndex, afterIndex} = item.entry;
        return <li key={item.id} aria-label={`第 ${start + index + 1} 项待处理章节`}
          className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-button-default p-3">
          <p className="text-body-2-medium">{start + index + 1}. {item.kind === 'error' ? '核对失败' : '未核对'} · 已尝试 {item.attempts} 次</p>
          <div className="flex min-w-0 flex-col gap-1 text-caption-1-regular text-text-secondary">
            <p className="whitespace-pre-wrap wrap-anywhere">来源：{before ? `第 ${beforeIndex + 1} 章「${before.title.trim() ? before.title : '未命名章节'}」` : '无此章'}</p>
            <p className="whitespace-pre-wrap wrap-anywhere">目标：{after ? `第 ${afterIndex + 1} 章「${after.title.trim() ? after.title : '未命名章节'}」` : '无此章'}</p>
            {item.kind === 'error' && <p className="whitespace-pre-wrap wrap-anywhere text-text-error-primary">失败原因：{item.reason || '未记录失败原因'}</p>}
          </div>
          <Button type="button" size="small" variant="secondary" className="self-start" onClick={() => onLocate(item.id)}>定位本章</Button>
        </li>;
      })}
    </ol> : <p className="text-body-2-regular">{kind === 'error'
      ? '当前清单没有失败章节，可切换“全部待处理”查看其他项目。'
      : kind === 'pending' ? '当前清单没有未核对章节，可切换“全部待处理”查看其他项目。'
        : '当前没有待处理章节。'}</p>}
  </section>;
}
