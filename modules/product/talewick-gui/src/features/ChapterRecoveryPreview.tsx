import {useMemo, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Checkbox} from '@/components/base/checkbox/checkbox';
import {Select, SelectItem} from '@/components/base/select/select';
import {SavedManuscriptPreview} from '@/features/SavedManuscriptPreview';
import {previewChapterRecovery, type ChapterRecoveryPlan} from '@/model/chapter-recovery';

type Props = {
  plan: ChapterRecoveryPlan;
  blocked: boolean;
  onConfirm: (ids: readonly string[], afterId: string | null) => {ok: boolean; error?: string};
  onCancel: () => void;
};

export function ChapterRecoveryPreview(props: Props) {
  const {plan} = props;
  const key = JSON.stringify([plan.projectId, plan.title, plan.beforeVersionId, plan.afterVersionId,
    plan.chapters.map(chapter => [chapter.id, chapter.title, chapter.body]),
    plan.source.id, plan.source.label, plan.source.date, plan.source.title,
    plan.source.chapters.map(chapter => [chapter.id, chapter.title, chapter.body])]);
  return <RecoverySession key={key} {...props}/>;
}

function RecoverySession({plan, blocked, onConfirm, onCancel}: Props) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [afterId, setAfterId] = useState<string | null>(plan.chapters.at(-1)?.id ?? null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const locked = useRef(false);
  const cancelled = useRef(false);
  const currentIds = new Set(plan.chapters.map(chapter => chapter.id));
  const missing = plan.source.chapters.map((chapter, index) => ({chapter, number: index + 1}))
    .filter(({chapter}) => !currentIds.has(chapter.id));
  const chapters = useMemo(() => previewChapterRecovery(plan, selectedIds, afterId), [plan, selectedIds, afterId]);
  const disabled = blocked || saved;
  if (blocked && reading) setReading(false);

  function select(ids: string[]) {
    if (disabled || locked.current || cancelled.current) return;
    setSelectedIds(ids);
    setError('');
    setReading(false);
  }

  function confirm() {
    if (disabled || !reading || !chapters || locked.current || cancelled.current) return;
    locked.current = true;
    setError('');
    try {
      // Fresh array protects the retained selection from a callback that mutates its input.
      const result = onConfirm([...selectedIds], afterId);
      if (result.ok) setSaved(true);
      else {setError(result.error || '未能取回并保存章节，请重试。'); locked.current = false;}
    } catch {
      setError('未能取回并保存章节，请重试。');
      locked.current = false;
    }
  }

  function cancel() {cancelled.current = true; onCancel();}

  if (reading && !blocked && chapters) return <section aria-label="取回后全文预览" className="tw-archive-inspector">
    <div className="flex shrink-0 flex-col gap-2">
      <p className="text-body-2-medium">待取回 {selectedIds.length} 章 · 取回后共 {chapters.length} 章</p>
      <p className="text-body-2-regular text-text-secondary">{saved ? '取回结果已保存，原存稿保持不变。' : <>从第 {afterId === null ? 1 : plan.chapters.findIndex(item => item.id === afterId) + 2} 章开始插入。请核对全文，预览尚未保存。</>}</p>
      {error && <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>}
      {saved && <p role="status" className="text-body-medium">章节已取回并保存。</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={saved} onClick={() => {setReading(false); setError('');}}>返回选择</Button>
        <Button type="button" variant="primary" disabled={disabled} onClick={confirm}>确认取回并保存</Button>
        <Button type="button" variant="ghost" onClick={cancel}>取消取回</Button>
      </div>
    </div>
    <div className="tw-manuscript-version-body tw-archive-inspector-body">
      <SavedManuscriptPreview version={{id:'chapter-recovery-preview',title:plan.title,label:'取回后预览',date:'',chapters}}/>
    </div>
  </section>;

  return <section aria-label="取回章节选择" className="flex min-w-0 flex-col gap-4">
    <p className="wrap-anywhere text-body-medium">来源存稿「{plan.source.label}」 · {plan.source.date || '日期未记录'}</p>
    <p className="wrap-anywhere text-body-2-regular text-text-secondary">{plan.source.title === undefined ? '存稿未记录书名' : plan.source.title.trim() ? `存稿书名「${plan.source.title}」` : '存稿书名为空白'}</p>
    <p className="text-body-2-regular text-text-secondary">这里只列出已不在当前稿中的章节。即使章名相同，也请按原章序核对。选中的章节按存稿顺序一起插入，当前书名和已有章节保持原样。</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="secondary" disabled={disabled || !missing.length} onClick={() => select(missing.map(({chapter}) => chapter.id))}>全选缺失章节</Button>
      <Button type="button" variant="secondary" disabled={disabled || !selectedIds.length} onClick={() => select([])}>清空选择</Button>
    </div>
    {missing.length ? <div className="flex max-h-64 min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain rounded-xl border border-border-button-default p-3">
      {missing.map(({chapter, number}) => <Checkbox key={chapter.id} isSelected={selectedIds.includes(chapter.id)} isDisabled={disabled}
        className="w-full min-w-0 shrink-0 items-start [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1"
        onChange={checked => select(missing.filter(item => item.chapter.id === chapter.id ? checked : selectedIds.includes(item.chapter.id)).map(item => item.chapter.id))}>
        <span className="block whitespace-pre-wrap wrap-anywhere">第 {number} 章 · {chapter.title.trim() ? chapter.title : '未命名章节（章名为空白）'}</span>
      </Checkbox>)}
    </div> : <p role="status" className="text-body-2-regular">此存稿没有可取回的缺失章节。</p>}
    <p role="status" className="text-body-2-medium">已选 {selectedIds.length} / {missing.length} 章 · 取回后共 {plan.chapters.length + selectedIds.length} 章</p>
    <Select aria-label="插入位置" selectedKey={afterId === null ? 'start' : `after:${afterId}`} isDisabled={disabled}
      popoverIsNonModal={false} className="min-w-0 w-full" onSelectionChange={key => {
        if (disabled || locked.current || cancelled.current || key === null) return;
        const value = String(key);
        if (value !== 'start' && !plan.chapters.some(chapter => `after:${chapter.id}` === value)) return;
        setAfterId(value === 'start' ? null : value.slice('after:'.length));
        setError('');
      }}>
      <SelectItem id="start" textValue="篇首">篇首</SelectItem>
      {plan.chapters.map((chapter, index) => {
        const label = `第 ${index + 1} 章「${chapter.title.trim() || '未命名章节'}」之后`;
        return <SelectItem key={chapter.id} id={`after:${chapter.id}`} textValue={label}><span className="whitespace-normal wrap-anywhere">{label}</span></SelectItem>;
      })}
    </Select>
    <p className="text-body-2-regular text-text-secondary">确认保存成功时，会同时留下取回前后的两份完整存稿。历史报告仍对应原稿，不代表取回后的稿件已通过评阅。取回后总章数不能超过 300 章。</p>
    {blocked ? <p role="alert" className="text-body-2-regular text-text-error-primary">来源、当前稿件或处理状态已变化，请取消取回并重新打开。</p>
      : selectedIds.length > 0 && !chapters ? <p role="alert" className="text-body-2-regular text-text-error-primary">所选章节或插入位置无效，或取回后超过 300 章，请调整选择。</p>
      : error && <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="primary" disabled={disabled || !chapters} onClick={() => {if (!disabled && chapters) setReading(true);}}>预览取回后全文</Button>
      <Button type="button" variant="ghost" onClick={cancel}>取消取回</Button>
    </div>
  </section>;
}
