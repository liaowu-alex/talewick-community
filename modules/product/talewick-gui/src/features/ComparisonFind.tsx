import {useEffect, useId, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Input} from '@/components/base/input/input';
import {Select, SelectItem} from '@/components/base/select/select';
import {fragmentContext} from '@/features/FragmentFind';
import type {ChangedHits} from '@/model/changed-hits';
import type {BodyMatches, ComparisonQuery} from '@/model/comparison-find';

type ComparisonFindProps = {
  query: ComparisonQuery;
  onChange: (query: ComparisonQuery) => void;
  error: string;
};

export function ComparisonFind({query, onChange, error}: ComparisonFindProps) {
  const [pasteError, setPasteError] = useState('');
  const helpId = useId(), errorId = useId();
  useEffect(() => {setPasteError('');}, [query]);
  const message = pasteError || error;
  return <section aria-label="正文差异筛选" className="flex min-w-0 flex-col gap-3"
    onPasteCapture={event => {
      if (/[\r\n\v\f\u0085\u2028\u2029]/.test(event.clipboardData.getData('text'))) {
        event.preventDefault();
        setPasteError('暂不支持跨行查找，请输入同一行的文字。此次粘贴未改变查找文字。');
      }
    }}>
    <Input label="按正文筛选差异" value={query.text} className="min-w-0 w-full"
      isInvalid={Boolean(message)} aria-describedby={`${helpId}${message ? ` ${errorId}` : ''}`}
      onChange={text => {
        // Keep literal input, including IME composition; the parent validates length and Unicode.
        setPasteError(''); onChange({...query, text});
      }}/>
    <p id={helpId} className="text-body-2-regular text-text-secondary">在有变化的章节中查找单行原文，包含未改动的前后文。区分大小写，保留空格。</p>
    <Select aria-label="查找正文范围" selectedKey={query.side} popoverIsNonModal={false}
      className="min-w-0 w-full" onSelectionChange={key => {
        if (key === 'both' || key === 'before' || key === 'after') {
          setPasteError(''); onChange({...query, side: key});
        }
      }}>
      <SelectItem id="both" textValue="两侧正文">两侧正文</SelectItem>
      <SelectItem id="before" textValue="来源正文">来源正文</SelectItem>
      <SelectItem id="after" textValue="目标正文">目标正文</SelectItem>
    </Select>
    <Button type="button" variant="secondary" className="self-start" disabled={query.text.length === 0 && !pasteError}
      onClick={() => {setPasteError(''); onChange({...query, text: ''});}}>清空正文查找</Button>
    {message && <p id={errorId} role="alert" className="wrap-anywhere text-body-2-regular text-text-error-primary">{message}</p>}
  </section>;
}

type ComparisonExcerptProps = {
  body: string;
  query: string;
  side: 'before' | 'after';
  label: string;
  matches: BodyMatches;
  loadChanged?: () => ChangedHits;
  onLocate?: (cursor: {start: number; number: number}, trigger: HTMLElement) => void;
};

// Parent remounts on source/query changes. Only explicit filtering builds a per-side index.
export function ComparisonExcerpt({body, query, side, label, matches, onLocate, loadChanged}: ComparisonExcerptProps) {
  const [cursor, setCursor] = useState(() => ({start: matches.first, number: 1}));
  const [changed, setChanged] = useState<Extract<ChangedHits, {ok: true}> | null>(null);
  const [changedMessage, setChangedMessage] = useState<{text: string; error: boolean} | null>(null);
  const canFilter = Boolean(onLocate && loadChanged);
  const activeChanged = canFilter ? changed : null;
  // Losing recovery permission must also remove the previously enabled filter.
  if (!canFilter && (changed || changedMessage)) {
    setChanged(null); setChangedMessage(null);
  }
  const {start, number} = cursor;
  const changedIndex = activeChanged?.lowerBound(number) ?? -1;
  const excerptRef = useRef<HTMLParagraphElement>(null);
  const markRef = useRef<HTMLElement>(null);
  const locateHintId = useId();
  useEffect(() => {
    const pane = excerptRef.current, mark = markRef.current;
    if (!pane || !mark) return;
    const rect = mark.getClientRects()[0];
    if (rect) pane.scrollTop = Math.max(0, pane.scrollTop + rect.top - pane.getBoundingClientRect().top - 8);
  }, [start, body, query]);
  if (!query.length || !Number.isInteger(matches.count) || matches.count < 1
    || !Number.isInteger(start) || start < 0 || start + query.length > body.length
    || body.slice(start, start + query.length) !== query) return null;
  const end = start + query.length;
  const {before, after, leading, trailing} = fragmentContext(body, start, end);
  function move(direction: -1 | 1) {
    setCursor(current => {
      if (activeChanged) {
        const nextIndex = activeChanged.lowerBound(current.number) + direction;
        if (nextIndex < 0 || nextIndex >= activeChanged.count) return current;
        const next = activeChanged.at(nextIndex);
        return next ? {start: next.start, number: next.number} : current;
      }
      if ((direction === -1 && (current.number <= 1 || current.start <= 0))
        || (direction === 1 && current.number >= matches.count)) return current;
      // A step of one UTF-16 unit retains overlapping matches (e.g. aa in aaaa).
      const next = direction === 1 ? body.indexOf(query, current.start + 1) : body.lastIndexOf(query, current.start - 1);
      return next < 0 ? current : {start: next, number: current.number + direction};
    });
  }
  function toggleChanged() {
    if (!onLocate || !loadChanged) return;
    setChangedMessage(null);
    if (activeChanged) {setChanged(null); return;}
    try {
      const result = loadChanged();
      if (!result.ok) {setChangedMessage({text: `${result.error || '未能读取有改动的命中。'} 仍显示全部命中，可重试。`, error: true}); return;}
      if (result.count === 0) {
        setChangedMessage({text: '当前侧没有涉及改动的命中，仍显示全部命中。', error: false}); return;
      }
      const index = Math.min(result.lowerBound(number), result.count - 1);
      const next = result.at(index);
      if (!next) {setChangedMessage({text: '未能定位有改动的命中，仍显示全部命中，请重试。', error: true}); return;}
      setChanged(result);
      setCursor({start: next.start, number: next.number});
    } catch {
      setChangedMessage({text: '未能读取有改动的命中，仍显示全部命中，请重试。', error: true});
    }
  }
  return <section aria-label={`${label}正文命中`} className="flex min-w-0 flex-col gap-2">
    <p className="wrap-anywhere text-caption-1-semibold text-text-secondary">{label}正文命中{!query.trim() && '（命中内容仅含空白）'}</p>
    <p ref={excerptRef} tabIndex={0} aria-label={`${label}命中原文`}
      className="max-h-48 min-w-0 overflow-y-auto overscroll-contain whitespace-pre-wrap wrap-anywhere font-story text-body-2-regular outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
      {leading && '…'}{before}<mark ref={markRef} data-comparison-hit={side}
        className="rounded-sm bg-background-tertiary-default text-text-primary underline decoration-2 underline-offset-2">{body.slice(start, end)}</mark>{after}{trailing && '…'}
    </p>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="small" variant="secondary" className="scroll-mt-24" disabled={activeChanged ? changedIndex <= 0 : number <= 1} onClick={() => move(-1)}>上一处命中</Button>
      <Button type="button" size="small" variant="secondary" className="scroll-mt-24" disabled={activeChanged ? changedIndex >= activeChanged.count - 1 : number >= matches.count} onClick={() => move(1)}>下一处命中</Button>
      <p role="status" className="text-body-2-regular text-text-secondary">第 {number} / {matches.count} 处命中</p>
    </div>
    {canFilter && <div className="flex min-w-0 flex-col items-start gap-2">
      <Button type="button" size="small" variant="secondary" className="scroll-mt-24" aria-pressed={Boolean(activeChanged)} onClick={toggleChanged}>
        {activeChanged ? '显示全部命中' : '只看有改动的命中'}
      </Button>
      {activeChanged && <p role="status" className="text-caption-1-regular text-text-secondary">本侧有改动的命中 · 第 {changedIndex + 1} / {activeChanged.count} 处。上方保留原文序号。</p>}
      {changedMessage && <p role={changedMessage.error ? 'alert' : 'status'} className="wrap-anywhere text-caption-1-regular text-text-secondary">{changedMessage.text}</p>}
    </div>}
    {onLocate && <div className="flex min-w-0 flex-col items-start gap-2">
      <Button type="button" size="small" variant="secondary" className="scroll-mt-24" aria-describedby={locateHintId}
        onClick={event => onLocate({start, number}, event.currentTarget)}>定位这次命中</Button>
      <p id={locateHintId} className="wrap-anywhere text-caption-1-regular text-text-secondary">{activeChanged ? '命中与差异片段有重合，片段中可能包含未改动的字。请核对整处差异后再勾选。' : '逐处核对差异，手动勾选后预览确认。未改动的文字可能没有对应差异。'}</p>
    </div>}
  </section>;
}
