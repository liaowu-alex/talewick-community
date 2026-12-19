import {useEffect, useId, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Input} from '@/components/base/input/input';
import {Select, SelectItem} from '@/components/base/select/select';
import {fragmentContext} from '@/features/FragmentFind';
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
  onLocate?: (cursor: {start: number; number: number}, trigger: HTMLElement) => void;
};

// Parent remounts on source/query changes. Each side keeps only its current offset, not all hits.
export function ComparisonExcerpt({body, query, side, label, matches, onLocate}: ComparisonExcerptProps) {
  const [cursor, setCursor] = useState(() => ({start: matches.first, number: 1}));
  const {start, number} = cursor;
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
      if ((direction === -1 && (current.number <= 1 || current.start <= 0))
        || (direction === 1 && current.number >= matches.count)) return current;
      // A step of one UTF-16 unit retains overlapping matches (e.g. aa in aaaa).
      const next = direction === 1 ? body.indexOf(query, current.start + 1) : body.lastIndexOf(query, current.start - 1);
      return next < 0 ? current : {start: next, number: current.number + direction};
    });
  }
  return <section aria-label={`${label}正文命中`} className="flex min-w-0 flex-col gap-2">
    <p className="wrap-anywhere text-caption-1-semibold text-text-secondary">{label}正文命中{!query.trim() && '（命中内容仅含空白）'}</p>
    <p ref={excerptRef} tabIndex={0} aria-label={`${label}命中原文`}
      className="max-h-48 min-w-0 overflow-y-auto overscroll-contain whitespace-pre-wrap wrap-anywhere font-story text-body-2-regular outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
      {leading && '…'}{before}<mark ref={markRef} data-comparison-hit={side}
        className="rounded-sm bg-background-tertiary-default text-text-primary underline decoration-2 underline-offset-2">{body.slice(start, end)}</mark>{after}{trailing && '…'}
    </p>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="small" variant="secondary" disabled={number <= 1} onClick={() => move(-1)}>上一处命中</Button>
      <Button type="button" size="small" variant="secondary" disabled={number >= matches.count} onClick={() => move(1)}>下一处命中</Button>
      <p role="status" className="text-body-2-regular text-text-secondary">第 {number} / {matches.count} 处命中</p>
    </div>
    {onLocate && <div className="flex min-w-0 flex-col items-start gap-2">
      <Button type="button" size="small" variant="secondary" aria-describedby={locateHintId}
        onClick={event => onLocate({start, number}, event.currentTarget)}>定位这次命中</Button>
      <p id={locateHintId} className="wrap-anywhere text-caption-1-regular text-text-secondary">查看这次命中涉及的恢复差异，再手动勾选并预览确认；未改动的文字可能没有对应差异。</p>
    </div>}
  </section>;
}
