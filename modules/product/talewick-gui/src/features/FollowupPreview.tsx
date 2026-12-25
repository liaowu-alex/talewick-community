import {useEffect, useRef, useState, type Ref} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Checkbox} from '@/components/base/checkbox/checkbox';
import type {FollowupPlan} from '@/model/scan-followup';
import {resultLabels, type ResultFilter} from '@/model/scan-results';

type FollowupPreviewProps = {
  scope: FollowupPlan;
  filter: ResultFilter;
  excluded: ReadonlySet<string>;
  onInclude: (ids: string[], checked: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
  headingRef: Ref<HTMLHeadingElement>;
};

const PAGE_SIZE = 8;

export function FollowupPreview({scope, filter, excluded, onInclude, onConfirm, onCancel, headingRef}: FollowupPreviewProps) {
  const [page, setPage] = useState(0);
  const pageRef = useRef<HTMLParagraphElement>(null);
  const pageFocus = useRef(false);
  const pages = Math.max(1, Math.ceil(scope.available.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  if (page !== currentPage) setPage(currentPage);
  useEffect(() => {
    if (!pageFocus.current) return;
    pageFocus.current = false;
    // Wait for the pressed button to release focus, including when the last page hides it.
    const frame = requestAnimationFrame(() => {
      pageRef.current?.focus({preventScroll:true});
      pageRef.current?.scrollIntoView({block:'center', behavior:'instant'});
    });
    return () => cancelAnimationFrame(frame);
  }, [currentPage]);
  const start = currentPage * PAGE_SIZE;
  const visible = scope.available.slice(start, start + PAGE_SIZE);
  const included = scope.plan.items.length;
  const excludedCount = scope.available.length - included;
  function turnPage(next: number) {
    if (next < 0 || next >= pages || next === currentPage) return;
    pageFocus.current = true;
    setPage(next);
  }

  return <section aria-label="继续核对预览" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border-button-default p-3">
    <h5 ref={headingRef} tabIndex={-1} className="text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">继续核对预览</h5>
    <p className="text-caption-1-regular text-text-secondary">按「{resultLabels[filter]}」全部页的原顺序处理，独立于待处理清单。</p>
    <p role="status" className="text-body-2-regular">可处理 {scope.available.length} 章 · 本次选择 {scope.plan.items.length} 章（首次核对 {scope.plan.pending}、重试 {scope.plan.errors}）· 本次排除 {excludedCount} 章 · 已跳过 {scope.skipped} 章</p>
    {scope.available.length > 1 && <div className="flex flex-wrap gap-2">
      <Button type="button" size="small" variant="secondary" disabled={!scope.available.length || included === scope.available.length}
        onClick={() => onInclude(scope.available.map(item => item.id), true)}>全选可处理章</Button>
      <Button type="button" size="small" variant="secondary" disabled={included === 0}
        onClick={() => onInclude(scope.available.map(item => item.id), false)}>清空本次选择</Button>
    </div>}
    {pages > 1 && <>
      <p ref={pageRef} tabIndex={-1} className="text-caption-1-regular text-text-secondary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">显示 {visible.length ? start + 1 : 0}–{visible.length ? start + visible.length : 0} / {scope.available.length} 项 · 第 {currentPage + 1} / {pages} 页</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="small" variant="secondary" disabled={currentPage === 0} onClick={() => turnPage(currentPage - 1)}>上一页预览</Button>
        <Button type="button" size="small" variant="secondary" disabled={currentPage + 1 >= pages} onClick={() => turnPage(currentPage + 1)}>下一页预览</Button>
      </div>
    </>}
    <div role="group" aria-label="本次继续核对章节" className="flex min-w-0 flex-col gap-2">
      {visible.map((item, index) => {
        const number = start + index + 1;
        const {before, after, beforeIndex, afterIndex} = item.entry;
        return <div key={item.id} role="group" aria-label={`继续核对第 ${number} 项详情`}
          className="flex min-w-0 shrink-0 flex-col gap-2 rounded-xl border border-border-button-default p-3">
          <Checkbox aria-label={`继续核对第 ${number} 项`} isSelected={!excluded.has(item.id)}
            onChange={checked => onInclude([item.id], checked)} className="min-w-0">
            <span className="wrap-anywhere">第 {number} 项 · {item.kind === 'pending' ? '首次核对' : '重试'} · 已尝试 {item.attempts} 次</span>
          </Checkbox>
          <div className="flex min-w-0 flex-col gap-1 text-caption-1-regular text-text-secondary">
            <p className="whitespace-pre-wrap wrap-anywhere">来源：{before ? `第 ${beforeIndex + 1} 章「${before.title.trim() ? before.title : '未命名章节'}」` : '无此章'}</p>
            <p className="whitespace-pre-wrap wrap-anywhere">目标：{after ? `第 ${afterIndex + 1} 章「${after.title.trim() ? after.title : '未命名章节'}」` : '无此章'}</p>
            {item.kind === 'error' && <p className="whitespace-pre-wrap wrap-anywhere">失败原因：{item.reason || '未记录失败原因'}</p>}
          </div>
        </div>;
      })}
    </div>
    {!scope.available.length && <p className="text-body-2-regular">当前结果范围已无可继续核对的章节，可取消预览返回明细。</p>}
    {scope.available.length > 0 && !scope.plan.items.length && <p className="text-body-2-regular">尚未选择本次要核对的章节，请勾选后确认。</p>}
    <p className="text-caption-1-regular text-text-secondary">确认后将替换上次明细，需要留档请先下载。每章只试一次，仅取消已执行章的清单勾选。</p>
    <div className="flex flex-wrap gap-2">
      {currentPage + 1 < pages && <Button type="button" size="small" variant="ghost"
        onClick={() => turnPage(currentPage + 1)}>查看下页待选章</Button>}
      <Button type="button" size="small" variant="secondary" onClick={onCancel}>取消继续核对</Button>
      <Button type="button" size="small" variant="primary" disabled={!scope.plan.items.length}
        onClick={() => {if (scope.plan.items.length) onConfirm();}}>确认继续核对</Button>
      {pages > 1 && <span className="self-center text-caption-1-regular text-text-secondary">将执行全部页已选的 {included} 章</span>}
    </div>
  </section>;
}
