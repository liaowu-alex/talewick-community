import {useMemo, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Checkbox} from '@/components/base/checkbox/checkbox';
import {Input} from '@/components/base/input/input';
import {Select, SelectItem} from '@/components/base/select/select';
import {DialogShell} from '@/features/shared';
import {SavedManuscriptPreview} from '@/features/SavedManuscriptPreview';
import type {ManuscriptMatch} from '@/model/manuscript-find';
import {findReplaceHits, previewReplace, type ReplacePlan, type ReplaceQuery, type ReplaceHit} from '@/model/manuscript-replace';

type Props = {
  plan: ReplacePlan;
  blocked: boolean;
  onConfirm: (query: ReplaceQuery, indices: readonly number[]) => {ok: boolean; error?: string};
  onClose: () => void;
};

export function ManuscriptReplaceDialog(props: Props) {
  const {plan} = props;
  const key = JSON.stringify([plan.projectId, plan.title, plan.beforeVersionId, plan.afterVersionId,
    plan.chapters.map(chapter => [chapter.id, chapter.title, chapter.body])]);
  return <ReplaceSession key={key} {...props}/>;
}

function ReplaceSession({plan, blocked, onConfirm, onClose}: Props) {
  const [query, setQuery] = useState<ReplaceQuery>({find:'',replacement:'',chapterId:null});
  const [hits, setHits] = useState<ReplaceHit[] | null>(null);
  const [indices, setIndices] = useState<number[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const locked = useRef(false);
  const closed = useRef(false);
  const composing = useRef(false);
  const disabled = blocked || saved;
  const chapters = useMemo(() => hits && indices.length ? previewReplace(plan, query, indices) : null, [plan, query, hits, indices]);
  // Original offsets shift only by earlier selected changes in the same chapter.
  const changes = useMemo(() => {
    const selected = new Set(indices);
    const offsets = new Map<number, number>();
    const marks: ManuscriptMatch[] = [];
    hits?.forEach((hit, i) => {
      if (!selected.has(i)) return;
      const shift = offsets.get(hit.chapterIndex) ?? 0;
      const start = hit.start + shift;
      marks.push({field: 'body', chapterIndex: hit.chapterIndex, start, end: start + query.replacement.length});
      offsets.set(hit.chapterIndex, shift + query.replacement.length - query.find.length);
    });
    return marks;
  }, [hits, indices, query]);
  if (blocked && hits !== null) clearResults();
  const showReading = reading && !blocked && chapters !== null;

  function clearResults() {setHits(null); setIndices([]); setReading(false); setError('');}
  function change(next: ReplaceQuery) {
    if (disabled || locked.current || closed.current) return;
    clearResults(); setQuery(next);
  }
  function search() {
    if (disabled || locked.current || closed.current || composing.current) return;
    clearResults();
    const result = findReplaceHits(plan, query);
    if (result.ok) setHits(result.hits);
    else setError(result.error);
  }
  function select(next: number[]) {
    if (disabled || locked.current || closed.current) return;
    setIndices(next); setError('');
  }
  function confirm() {
    if (disabled || !showReading || !chapters || locked.current || closed.current) return;
    locked.current = true; setError('');
    try {
      const result = onConfirm({...query}, [...indices]);
      if (result.ok) setSaved(true);
      else {setError(result.error || '未能替换并保存正文，请重试。'); locked.current = false;}
    } catch {setError('未能替换并保存正文，请重试。'); locked.current = false;}
  }
  function close() {closed.current = true; onClose();}
  const deletion = query.find.length > 0 && query.replacement.length === 0;

  return <DialogShell title="查找替换" open onClose={close} className={showReading ? 'tw-archive-inspection-dialog' : undefined}>
    {showReading && chapters ? <section aria-label="替换后全文预览" className="tw-archive-inspector tw-replace-preview">
      <div className="flex shrink-0 flex-col gap-2">
        <p className="text-body-2-medium">{deletion ? '将删除' : '将替换'}所选 {indices.length} 处文字 · 共 {chapters.length} 章</p>
        <p className="text-body-2-regular text-text-secondary">{saved ? '正文替换已保存。' : '预览尚未保存。确认保存成功时，会同时留下替换前后的两份完整存稿。'}</p>
        {deletion && <p className="text-body-2-medium">“替换为”为空，所选文字将从当前正文中删除。竖线标出删除位置。</p>}
        {error && <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>}
        {saved && <p role="status" className="text-body-medium">正文替换已保存。</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={saved} onClick={() => {setReading(false); setError('');}}>返回选择</Button>
          <Button type="button" variant="primary" disabled={disabled} onClick={confirm}>确认替换并保存</Button>
          <Button type="button" variant="ghost" onClick={close}>取消替换</Button>
        </div>
      </div>
      <div className="tw-manuscript-version-body tw-archive-inspector-body">
        <SavedManuscriptPreview changes={changes} version={{id:'manuscript-replace-preview',title:plan.title,label:'替换后预览',date:'',chapters}}/>
      </div>
    </section> : <section aria-label="正文查找替换设置" className="flex min-w-0 flex-col gap-4">
      <p className="text-body-2-regular text-text-secondary">仅查找已保存正文，精确区分大小写并保留空格，不查章名。单行文字，每项最多 200 个字符（部分表情占 2 个）；不使用正则表达式，替换文字按原样插入一次。</p>
      <form className="flex min-w-0 flex-col gap-3" onSubmit={event => {event.preventDefault(); search();}}
        onCompositionStart={() => {composing.current = true;}} onCompositionEnd={() => {composing.current = false;}}
        onKeyDownCapture={event => {if (event.key === 'Enter' && (event.nativeEvent.isComposing || composing.current || event.keyCode === 229)) event.preventDefault();}}
        onPasteCapture={event => {
          if (/[\r\n\v\f\u0085\u2028\u2029]/.test(event.clipboardData.getData('text'))) {
            event.preventDefault();
            if (!disabled) {clearResults(); setError('暂不支持跨行查找或替换，请输入同一行的文字。');}
          }
        }}>
        <Input label="查找文字" value={query.find} isDisabled={disabled} onChange={find => change({...query, find})}/>
        <Input label="替换为" value={query.replacement} isDisabled={disabled} onChange={replacement => change({...query, replacement})}/>
        <Select aria-label="查找范围" selectedKey={query.chapterId === null ? 'all' : `chapter:${query.chapterId}`}
          isDisabled={disabled} popoverIsNonModal={false} className="min-w-0 w-full" onSelectionChange={key => {
            if (key === 'all') change({...query, chapterId:null});
            else if (key !== null) {
              const chapter = plan.chapters.find(item => `chapter:${item.id}` === String(key));
              if (chapter) change({...query, chapterId:chapter.id});
            }
          }}>
          <SelectItem id="all" textValue="全部章节">全部章节</SelectItem>
          {plan.chapters.map((chapter, index) => {
            const label = `${index + 1}. ${chapter.title.trim() || '未命名章节'}`;
            return <SelectItem id={`chapter:${chapter.id}`} key={chapter.id} textValue={label}><span className="whitespace-normal wrap-anywhere">{label}</span></SelectItem>;
          })}
        </Select>
        <Button type="submit" variant="secondary" className="self-start" disabled={disabled || query.find.length === 0}>查找匹配</Button>
      </form>
      {deletion && <p className="text-body-2-medium">“替换为”为空：确认后将删除所选匹配文字。</p>}
      {query.find.length > 0 && query.find === query.replacement && <p className="text-body-2-regular text-text-secondary">查找与替换文字相同，可以查找，但不能预览或保存无变化的替换。</p>}
      {!blocked && hits !== null && <section aria-label="正文匹配结果" className="flex min-w-0 flex-col gap-3">
        <p role="status" className="text-body-2-medium">{hits.length ? `找到 ${hits.length} 处匹配，已选 ${indices.length} 处` : '未找到匹配文字。'}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={disabled || !hits.length} onClick={() => select(hits.map((_, index) => index))}>全选匹配</Button>
          <Button type="button" variant="secondary" disabled={disabled || !indices.length} onClick={() => select([])}>清空选择</Button>
        </div>
        {hits.length > 0 && <div className="flex max-h-64 min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain rounded-xl border border-border-button-default p-3">
          {hits.map((hit, index) => {
            const chapter = plan.chapters[hit.chapterIndex];
            let left = Math.max(0, hit.start - 48), right = Math.min(chapter.body.length, hit.end + 48);
            // Bound context work even for long chapters; do not cut an emoji surrogate pair.
            if (left > 0 && /[\uDC00-\uDFFF]/.test(chapter.body[left])) left--;
            if (right < chapter.body.length && /[\uD800-\uDBFF]/.test(chapter.body[right - 1])) right++;
            const before = Array.from(chapter.body.slice(left, hit.start)).slice(-24).join('');
            const after = Array.from(chapter.body.slice(hit.end, right)).slice(0, 24).join('');
            return <Checkbox key={index} isSelected={indices.includes(index)} isDisabled={disabled}
              className="w-full min-w-0 shrink-0 items-start [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1"
              onChange={checked => select(hits.flatMap((_, item) => (item === index ? checked : indices.includes(item)) ? [item] : []))}>
              <span className="block wrap-anywhere">第 {index + 1} 处 · 第 {hit.chapterIndex + 1} 章 · {chapter.title.trim() || '未命名章节'}</span>
              <span className="block whitespace-pre-wrap wrap-anywhere">{hit.start > before.length && '…'}{before}<strong>{chapter.body.slice(hit.start, hit.end)}</strong>{after}{hit.end + after.length < chapter.body.length && '…'}</span>
            </Checkbox>;
          })}
        </div>}
      </section>}
      <p className="text-body-2-regular text-text-secondary">逐项勾选后预览全文再保存。最多匹配 500 处，超过时请缩小范围。请先保存草稿并处理待审或运行中的任务；历史报告仍绑定旧稿，不代表替换后的稿件通过评阅。</p>
      {blocked ? <p role="alert" className="text-body-2-regular text-text-error-primary">来源稿件或处理状态已变化，请取消替换并重新打开。</p>
        : error && <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" disabled={disabled || !chapters} onClick={() => {if (chapters && !disabled) setReading(true);}}>预览替换后全文</Button>
        <Button type="button" variant="ghost" onClick={close}>取消替换</Button>
      </div>
    </section>}
  </DialogShell>;
}
