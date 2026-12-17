import {useEffect, useId, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Input} from '@/components/base/input/input';
import {Select, SelectItem} from '@/components/base/select/select';
import type {FragmentQuery} from '@/model/fragment-find';

type FragmentFindProps = {
  query: FragmentQuery;
  disabled: boolean;
  onChange: (query: FragmentQuery) => void;
  error: string;
};

export function FragmentFind({query, disabled, onChange, error}: FragmentFindProps) {
  const [pasteError, setPasteError] = useState('');
  const helpId = useId();
  const errorId = useId();
  useEffect(() => {setPasteError('');}, [query.text, query.side]);
  const message = pasteError || error;

  return <section aria-label="查找正文差异" className="flex min-w-0 flex-col gap-3"
    onPasteCapture={event => {
      if (disabled) return;
      const text = event.clipboardData.getData('text');
      if (/[\r\n\v\f\u0085\u2028\u2029]/.test(text)) {
        event.preventDefault();
        setPasteError('暂不支持跨行查找，请输入同一行的文字。此次粘贴未改变查找文字。');
      }
    }}>
    <Input label="查找差异文字" value={query.text} isDisabled={disabled}
      isInvalid={Boolean(message)} aria-describedby={`${helpId}${message ? ` ${errorId}` : ''}`}
      className="min-w-0 w-full"
      onChange={text => {
        if (disabled) return;
        // Do not trim, truncate, or normalize IME input. Validation belongs to the parent helper.
        setPasteError('');
        onChange({...query, text});
      }}/>
    <p id={helpId} className="text-body-2-regular text-text-secondary">输入单行原文，可带前后文。区分大小写和空格。只查有改动的位置，勾选会恢复整处差异。</p>
    <Select aria-label="查找哪一侧" selectedKey={query.side} isDisabled={disabled}
      popoverIsNonModal={false} className="min-w-0 w-full" onSelectionChange={key => {
        if (disabled) return;
        if (key === 'both' || key === 'current' || key === 'saved') {
          setPasteError('');
          onChange({...query, side: key});
        }
      }}>
      <SelectItem id="both" textValue="两侧正文">两侧正文</SelectItem>
      <SelectItem id="current" textValue="当前正文">当前正文</SelectItem>
      <SelectItem id="saved" textValue="存稿正文">存稿正文</SelectItem>
    </Select>
    <Button type="button" variant="secondary" className="self-start" disabled={disabled || query.text.length === 0}
      onClick={() => {
        if (disabled) return;
        setPasteError('');
        onChange({...query, text: ''});
      }}>清空查找</Button>
    {message && <p id={errorId} role="alert" className="wrap-anywhere text-body-2-regular text-text-error-primary">{message}</p>}
  </section>;
}

export function fragmentContext(text: string, start: number, end: number) {
  let left = Math.max(0, start - 64), right = Math.min(text.length, end + 64);
  if (left > 0 && /[\uDC00-\uDFFF]/.test(text[left])) left--;
  if (right < text.length && /[\uD800-\uDBFF]/.test(text[right - 1])) right++;
  const before = Array.from(text.slice(left, start)).slice(-32).join('');
  const after = Array.from(text.slice(end, right)).slice(0, 32).join('');
  return {before, after, leading: start > before.length, trailing: end + after.length < text.length};
}

type FragmentHitExcerptProps = {
  body: string;
  start: number;
  query: string;
  side: 'current' | 'saved';
};

export function FragmentHitExcerpt({body, start, query, side}: FragmentHitExcerptProps) {
  // The model supplies the first eligible occurrence, not necessarily the chapter's first occurrence.
  // Never fall back to indexOf: doing so could highlight unrelated text outside this difference.
  if (!query.length || !Number.isInteger(start) || start < 0 || start + query.length > body.length
    || body.slice(start, start + query.length) !== query) return null;
  const end = start + query.length;
  const {before, after, leading, trailing} = fragmentContext(body, start, end);
  const label = side === 'current' ? '当前正文命中' : '存稿正文命中';
  return <section aria-label={`${label}上下文`} className="flex min-w-0 flex-col gap-2">
    <p className="text-caption-1-semibold text-text-secondary">{label}{!query.trim() && '（命中内容仅含空白）'}</p>
    <p className="whitespace-pre-wrap wrap-anywhere font-story text-body-2-regular">
      {leading && '…'}{before}<mark data-fragment-hit={side}
        className="rounded-sm bg-background-tertiary-default text-text-primary underline decoration-2 underline-offset-2">{body.slice(start, end)}</mark>{after}{trailing && '…'}
    </p>
  </section>;
}
