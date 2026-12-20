import {useEffect, useMemo, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Checkbox} from '@/components/base/checkbox/checkbox';
import {Select, SelectItem} from '@/components/base/select/select';
import {FragmentFind, FragmentHitExcerpt, fragmentContext} from '@/features/FragmentFind';
import {indexChangedHits, type ChangedCursor} from '@/model/changed-hits';
import {findOccurrenceHits, type FragmentOccurrence} from '@/model/fragment-occurrence';
import {findFragmentHits, sourcePositions, type FragmentQuery} from '@/model/fragment-find';
import {SavedManuscriptPreview} from '@/features/SavedManuscriptPreview';
import {listFragmentChanges, previewFragmentRestore, type FragmentRestorePlan, type FragmentChange} from '@/model/fragment-restore';
import type {ManuscriptMatch} from '@/model/manuscript-find';

type Props = {
  plan: FragmentRestorePlan;
  initialQuery?: FragmentQuery;
  occurrence?: FragmentOccurrence;
  sourceNumber: number;
  blocked: boolean;
  onCompare?: () => void;
  onCancel: () => void;
  onConfirm: (indices: readonly number[]) => {ok: boolean; error?: string};
};

type ChangeType = 'all' | 'replace' | 'insert' | 'delete';
const PAGE_SIZE = 10;
const EMPTY_QUERY: FragmentQuery = {text:'', side:'both'};
function changeType(change: FragmentChange): Exclude<ChangeType, 'all'> {
  return change.current.length === 0 ? 'insert' : change.saved.length === 0 ? 'delete' : 'replace';
}

function restoredMarks(changes: readonly FragmentChange[], indices: readonly number[]): ManuscriptMatch[] {
  const selected = new Set(indices), shifts = new Map<number, number>();
  return changes.flatMap((change, index) => {
    if (!selected.has(index)) return [];
    const shift = shifts.get(change.chapterIndex) ?? 0;
    const start = change.start + shift;
    shifts.set(change.chapterIndex, shift + change.saved.length - change.current.length);
    return [{chapterIndex: change.chapterIndex, field: 'body' as const, start, end: start + change.saved.length}];
  });
}
function DifferenceSide({label, text, body, start, end, empty}: {
  label: string; text: string; body: string; start: number; end: number; empty: string;
}) {
  const surrounding = fragmentContext(body, start, end);
  return <section aria-label={label} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-button-default p-3">
    <h5 className="text-body-2-medium">{label}</h5>
    <p className="whitespace-pre-wrap wrap-anywhere text-caption-1-regular text-text-secondary">前文：{surrounding.leading && '…'}{surrounding.before || '（章首）'}</p>
    {text.length === 0 ? <p className="text-body-2-regular text-text-secondary">{empty}</p> : <>
      {!text.trim() && <p className="text-body-2-medium">此段仅含空白或换行，请展开空白标记核对。</p>}
      <p data-fragment-text="true" className="whitespace-pre-wrap wrap-anywhere font-story text-body-regular">{text}</p>
      {/\s/.test(text) && <details>
        <summary className="cursor-pointer text-caption-1-semibold">查看空白标记</summary>
        <p className="text-caption-1-regular text-text-secondary">␠ 空格 · ⇥ 制表 · ␍ 回车 · ␊ 换行；其他空白以 U+ 编号标记。标记仅用于核对，不写入正文。</p>
        <p className="whitespace-pre-wrap wrap-anywhere font-story text-body-2-regular">{text.replace(/\s/g, character => ({' ':'␠', '\t':'⇥', '\r':'␍', '\n':'␊\n'}[character] ?? `⟦U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟧`))}</p>
      </details>}
    </>}
    <p className="whitespace-pre-wrap wrap-anywhere text-caption-1-regular text-text-secondary">后文：{surrounding.after || '（章末）'}{surrounding.trailing && '…'}</p>
  </section>;
}

export function FragmentRestorePreview(props: Props) {
  const {plan} = props;
  const key = JSON.stringify([plan.projectId, plan.title, plan.beforeVersionId, plan.afterVersionId, plan.scopeChapterId, props.initialQuery, props.occurrence,
    plan.chapters.map(chapter => [chapter.id, chapter.title, chapter.body]),
    plan.source.id, plan.source.label, plan.source.date, plan.source.title,
    plan.source.chapters.map(chapter => [chapter.id, chapter.title, chapter.body])]);
  return <FragmentSession key={key} {...props}/>;
}

function FragmentSession({plan, initialQuery, occurrence: origin, sourceNumber, blocked, onConfirm, onCancel, onCompare}: Props) {
  const [occurrence, setOccurrence] = useState(origin);
  const [indices, setIndices] = useState<number[]>([]);
  const [chapterId, setChapterId] = useState<string | null>(null);
  const [type, setType] = useState<ChangeType>('all');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState<FragmentQuery>(() => occurrence
    ? {text:occurrence.text, side:occurrence.side} : initialQuery ?? EMPTY_QUERY);
  const [scope, setScope] = useState<'exact' | 'phrase' | 'free'>(occurrence ? 'exact' : 'free');
  const returnIndex = useRef<number | null>(null);
  const filterPage = useRef(0);
  const sourceHeading = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // The dialog body may still be scrolled down to a comparison row.
    sourceHeading.current?.focus({preventScroll: true});
    sourceHeading.current?.scrollIntoView({block:'start', behavior:'instant'});
  }, []);
  const listRef = useRef<HTMLDivElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const locked = useRef(false), cancelled = useRef(false);
  const result = useMemo(() => {
    try {return listFragmentChanges(plan);}
    catch {return {ok:false as const,error:'未能读取正文差异，请取消恢复后重新打开。'};}
  }, [plan]);
  const changes = result.ok ? result.changes : [];
  const search = useMemo(() => {
    if (scope === 'exact' && occurrence && result.ok && !blocked) {
      return findOccurrenceHits(plan, changes, occurrence);
    }
    return findFragmentHits(plan, changes, query);
  }, [plan, changes, query, scope, occurrence, result.ok, blocked]);
  // Reuse the scoped restore diff. Each hit keeps its original number, even if the
  // entry point was an unchanged occurrence between two edits.
  const navigation = useMemo(() => {
    if (!origin || scope === 'free' || blocked || !result.ok || !changes.length) return null;
    const {side, text} = origin;
    const first = changes[0];
    const body = side === 'current' ? plan.chapters[first.chapterIndex].body : plan.source.chapters[first.sourceIndex].body;
    return indexChangedHits(body, text, side, changes);
  }, [origin, plan, result.ok, changes, blocked, scope === 'free']);
  const rank = navigation?.ok && occurrence ? navigation.lowerBound(occurrence.number) : 0;
  const isChanged = navigation?.ok && occurrence && navigation.at(rank)?.number === occurrence.number;
  const previous = navigation?.ok ? navigation.at(rank - 1) : undefined;
  const next = navigation?.ok ? navigation.at(rank + (isChanged ? 1 : 0)) : undefined;
  const positions = useMemo(() => sourcePositions(changes), [changes]);
  const preview = useMemo(() => {
    if (!reading || !result.ok || !indices.length || blocked) return null;
    try {return previewFragmentRestore(plan, indices);} catch {return null;}
  }, [plan, result, indices, reading, blocked]);
  const marks = useMemo(() => restoredMarks(changes, indices), [changes, indices]);
  const scoped = plan.scopeChapterId !== undefined;
  const scopeIndex = scoped ? plan.chapters.findIndex(chapter => chapter.id === plan.scopeChapterId) : -1;
  const scopeLabel = scopeIndex >= 0
    ? `仅恢复当前第 ${scopeIndex + 1} 章「${plan.chapters[scopeIndex].title.trim() || '未命名章节'}」`
    : scoped ? '限定章节已不可用，请取消恢复并重新打开。' : null;
  const filtered = changes.map((change, index) => ({change, index})).filter(({change, index}) =>
    search.ok && search.hits.has(index) &&
    (scoped ? plan.chapters[change.chapterIndex].id === plan.scopeChapterId
      : chapterId === null || plan.chapters[change.chapterIndex].id === chapterId)
    && (type === 'all' || changeType(change) === type));
  const visible = selectedOnly ? changes.map((change, index) => ({change, index})).filter(item => indices.includes(item.index)) : filtered;
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const pageItems = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const disabled = blocked || saved || !search.ok;
  if (page !== currentPage) setPage(currentPage);
  if (blocked && (reading || indices.length || selectedOnly || page || scope !== 'free' || query !== EMPTY_QUERY)) {
    setScope('free'); setOccurrence(undefined); setQuery(EMPTY_QUERY);
    setReading(false); setIndices([]); setError(''); setSelectedOnly(false); setPage(0);
  }
  useEffect(() => {
    const list = listRef.current;
    const target = returnIndex.current;
    returnIndex.current = null;
    if (!list) return;
    list.scrollTop = 0;
    if (target === null) return;
    const box = list.querySelector<HTMLInputElement>(`[data-fragment-index="${target}"] input[type="checkbox"]`);
    if (box) {
      box.focus({preventScroll:true});
      box.closest('label')?.scrollIntoView({block:'center', behavior:'instant'});
    }
  }, [currentPage, chapterId, type, selectedOnly, reading, query, scope, occurrence]);
  const shown = new Set(filtered.map(item => item.index));
  const hiddenCount = selectedOnly ? 0 : indices.filter(index => !shown.has(index)).length;
  const removals = indices.filter(index => changes[index]?.saved === '').length;
  const narrowed = type !== 'all' || query.text.length > 0;
  const selectLabel = narrowed ? '全选筛选结果' : chapterId === null || scoped ? '全选差异' : '全选本章差异';
  const clearLabel = narrowed ? '清空筛选结果' : chapterId === null || scoped ? '清空选择' : '清空本章选择';

  function jumpTo(cursor?: ChangedCursor) {
    if (!occurrence || !cursor || disabled || selectedOnly || scope !== 'exact' || locked.current || cancelled.current) return;
    setOccurrence({...occurrence, start:cursor.start, number:cursor.number});
    setType('all'); setPage(0); setError('');
  }

  function returnToChange(markIndex: number) {
    // Every selection is kept in manuscript order, exactly like the preview marks.
    const target = indices[markIndex];
    if (target === undefined || disabled || locked.current || cancelled.current) return;
    const position = visible.findIndex(item => item.index === target);
    if (position < 0) {
      filterPage.current = currentPage;
      setSelectedOnly(true);
    }
    returnIndex.current = target;
    setPage(Math.floor((position < 0 ? markIndex : position) / PAGE_SIZE));
    setError('');
    setReading(false);
  }
  function select(next: number[]) {
    if (disabled || locked.current || cancelled.current) return;
    setReading(false); setIndices(next); setError('');
  }
  function confirm() {
    if (disabled || !reading || !preview || locked.current || cancelled.current) return;
    locked.current = true; setError('');
    try {
      const response = onConfirm([...indices]);
      if (response.ok) setSaved(true);
      else {setError(response.error || '未能恢复并保存片段，请重试。'); locked.current = false;}
    } catch {setError('未能恢复并保存片段，请重试。'); locked.current = false;}
  }
  function cancel() {cancelled.current = true; onCancel();}

  if (reading && !blocked && preview) return <section aria-label="恢复后全文预览" className="tw-archive-inspector tw-replace-preview">
    <div className="flex shrink-0 flex-col gap-2">
      {scopeLabel && <p className="wrap-anywhere text-body-medium">{scopeLabel}</p>}
      <p className="text-body-2-medium">从存稿 {sourceNumber} 恢复 {indices.length} 处 · 其中仅删除 {removals} 处</p>
      <p className="text-body-2-regular text-text-secondary">{saved ? '恢复结果已保存，原存稿保持不变。' : '高亮为取回文字，竖线为删除位置。用“下一处改动”逐处核对，预览尚未保存。'}</p>
      {error && <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>}
      {saved && <p role="status" className="text-body-medium">正文片段已恢复并保存。</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={saved} onClick={() => {setReading(false); setError('');}}>返回选择</Button>
        <Button type="button" variant="primary" disabled={disabled} onClick={confirm}>确认恢复并保存</Button>
        <Button type="button" variant="ghost" onClick={cancel}>取消恢复</Button>
      </div>
    </div>
    <div className="tw-manuscript-version-body tw-archive-inspector-body">
      <SavedManuscriptPreview changes={marks} onReturnToChange={saved ? undefined : returnToChange} version={{id:'fragment-restore-preview',title:plan.title,label:'恢复后预览',date:'',chapters:preview}}/>
    </div>
  </section>;

  return <section aria-label="正文片段恢复选择" className="flex min-w-0 flex-col gap-4">
    <p ref={sourceHeading} tabIndex={-1} className="wrap-anywhere text-body-medium outline-none">来源存稿 {sourceNumber}「{plan.source.label}」 · {plan.source.date || '日期未记录'}</p>
    <p className="wrap-anywhere text-body-2-regular text-text-secondary">{plan.source.title === undefined ? '存稿未记录书名' : plan.source.title.trim() ? `存稿书名「${plan.source.title}」` : '存稿书名为空白'}</p>
    <p className="text-body-2-regular text-text-secondary">只比较共有章节的正文，保留当前书名、章名和章序。相邻改动或大段改写可能合为一处，请核对整段，以免误删续写。</p>
    {scopeLabel && <p className="wrap-anywhere text-body-medium">{scopeLabel}</p>}
    {!scoped && <Select aria-label="按当前章筛选" selectedKey={chapterId === null ? 'all' : `chapter:${chapterId}`}
      isDisabled={disabled || !result.ok || selectedOnly} popoverIsNonModal={false} className="min-w-0 w-full" onSelectionChange={key => {
        if (disabled || selectedOnly || locked.current || cancelled.current || key === null) return;
        setPage(0);
        const value = String(key);
        if (value === 'all') setChapterId(null);
        else {const chapter = plan.chapters.find(item => `chapter:${item.id}` === value); if (chapter) setChapterId(chapter.id);}
      }}>
      <SelectItem id="all" textValue="全部章节">全部章节</SelectItem>
      {plan.chapters.map((chapter, index) => {
        const label = `${index + 1}. ${chapter.title.trim() || '未命名章节'}`;
        return <SelectItem id={`chapter:${chapter.id}`} key={chapter.id} textValue={label}><span className="whitespace-normal wrap-anywhere">{label}</span></SelectItem>;
      })}
    </Select>}
    <Select aria-label="差异类型" selectedKey={type} isDisabled={disabled || !result.ok || selectedOnly}
      popoverIsNonModal={false} className="min-w-0 w-full" onSelectionChange={key => {
        if (disabled || selectedOnly || locked.current || cancelled.current || key === null) return;
        const value = String(key);
        if (value === 'all' || value === 'replace' || value === 'insert' || value === 'delete') {
          setType(value); setPage(0);
        }
      }}>
      <SelectItem id="all" textValue="全部类型">全部类型</SelectItem>
      <SelectItem id="replace" textValue="仅替换">仅替换</SelectItem>
      <SelectItem id="insert" textValue="仅插入">仅插入</SelectItem>
      <SelectItem id="delete" textValue="仅删除">仅删除</SelectItem>
    </Select>
    <p className="text-body-2-regular text-text-secondary">类型按当前稿到恢复后区分：插入取回文字，删除移除当前文字，替换同时移除并取回文字。</p>
    {!blocked && result.ok && occurrence && scope !== 'free' && !selectedOnly && search.ok &&
      <section aria-label="命中定位" className="flex min-w-0 flex-col gap-2">
        <p role="status" className="wrap-anywhere text-body-2-medium">
          {occurrence.side === 'saved' ? '存稿' : '当前稿'}第 {occurrence.number} 次命中 · {scope === 'exact'
            ? search.hits.size === 0 ? '这次命中不涉及改动。' : `这次命中涉及 ${search.hits.size} 处差异。`
            : '正在查看本章同一侧的全部同词差异。'}
        </p>
        {scope === 'exact' && navigation && (navigation.ok ? <>
          <p role="status" className="text-body-2-regular">
            {isChanged ? `有改动的命中 · 第 ${rank + 1} / ${navigation.count} 次` : `本章这一侧有 ${navigation.count} 次命中涉及改动`}
          </p>
          {navigation.count > 0 && <div className="flex flex-wrap gap-2">
            <Button type="button" size="small" variant="secondary" disabled={disabled || !previous}
              onClick={() => jumpTo(previous)}>上一处有改动的命中</Button>
            <Button type="button" size="small" variant="secondary" disabled={disabled || !next}
              onClick={() => jumpTo(next)}>下一处有改动的命中</Button>
          </div>}
          {type !== 'all' && <p className="text-caption-1-regular text-text-secondary">跳转命中将显示全部差异类型。</p>}
        </> : <p role="alert" className="text-body-2-regular text-text-error-primary">{navigation.error}</p>)}
        <p className="text-caption-1-regular text-text-secondary">勾选会恢复整处差异。跳转保留已选项，同一处差异只恢复一次。修改查找文字或侧别会退出本次定位。</p>
        <Button type="button" variant="secondary" className="self-start" disabled={disabled}
          onClick={() => {
            if (disabled || locked.current || cancelled.current) return;
            setScope(scope === 'exact' ? 'phrase' : 'exact');
            setPage(0); setError('');
          }}>{scope === 'exact' ? '查看本章同词差异' : '只看这次命中'}</Button>
      </section>}
    {!occurrence && !blocked && result.ok && initialQuery?.text && !selectedOnly && search.ok &&
      initialQuery.text === query.text && initialQuery.side === query.side &&
      <p role="status" className="wrap-anywhere text-body-2-medium">
        {search.hits.size === 0
          ? '对比中命中的文字只在未改动的上下文中。清空查找可查看本章其他差异。'
          : '已沿用版本对比的正文查找。请逐处核对并勾选需要恢复的差异。'}
      </p>}
    {!blocked && result.ok && <FragmentFind query={query} error={search.ok ? '' : search.error}
      disabled={saved || selectedOnly} onChange={next => {
        if (saved || selectedOnly || locked.current || cancelled.current) return;
        if (next.text !== query.text || next.side !== query.side) setScope('free');
        setQuery(next); setPage(0); setError('');
      }}/>}
    <p className="text-body-2-regular text-text-secondary">{selectedOnly
      ? '正在跨全部筛选核对已选片段，可逐处取消勾选；批量操作已禁用。返回筛选会保留原筛选条件。'
      : '全选和清空作用于当前筛选的全部页，不影响隐藏项。筛选会保留其他勾选，全文预览包含所有已选片段。'}</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="secondary" disabled={disabled || selectedOnly || !filtered.length}
        onClick={() => {if (!selectedOnly) select(changes.flatMap((_, i) => shown.has(i) || indices.includes(i) ? [i] : []));}}>
        {selectLabel}
      </Button>
      <Button type="button" variant="secondary" disabled={disabled || selectedOnly || indices.length === hiddenCount}
        onClick={() => {if (!selectedOnly) select(indices.filter(i => !shown.has(i)));}}>
        {clearLabel}
      </Button>
      <Button type="button" variant="secondary" disabled={disabled || (!selectedOnly && !indices.length)}
        onClick={() => {
          if (disabled || locked.current || cancelled.current) return;
          if (!selectedOnly) filterPage.current = currentPage;
          setSelectedOnly(!selectedOnly);
          setPage(selectedOnly ? filterPage.current : 0);
        }}>
        {selectedOnly ? '返回筛选' : '只看已选'}
      </Button>
      {!scoped && !selectedOnly && chapterId !== null && hiddenCount > 0 && <Button type="button" variant="ghost" disabled={disabled}
        onClick={() => {setChapterId(null); setPage(0);}}>查看全部章节</Button>}
    </div>
    {!blocked && result.ok && <>
      <p role="status" className="text-body-2-medium">共 {changes.length} 处差异 · 当前列表 {visible.length} 处 · 本页 {pageItems.length} 处 · 全部已选 {indices.length} 处
        {hiddenCount > 0 && `（含${narrowed ? '筛选外' : '其他章节'} ${hiddenCount} 处）`}
        {removals > 0 && ` · 其中仅删除 ${removals} 处`}</p>
      {!search.ok ? null : changes.length === 0 ? <p className="text-body-2-regular">共有章节没有可恢复的正文差异。</p>
        : visible.length === 0 ? <p className="text-body-2-regular">{selectedOnly ? '尚未选择正文差异，可返回筛选继续选择。' : '当前筛选没有正文差异；其他勾选仍保留。'}</p>
        : <div ref={listRef} aria-label="正文差异列表" className="flex max-h-96 min-w-0 flex-col gap-4 overflow-y-auto overscroll-contain">
          {pageItems.map(({change, index}) => {
            const current = plan.chapters[change.chapterIndex], historical = plan.source.chapters[change.sourceIndex];
            const hit = !selectedOnly && search.ok ? search.hits.get(index) : undefined;
            return <article key={index} data-fragment-index={index} aria-label={`第 ${index + 1} 处正文差异`} className="flex min-w-0 shrink-0 flex-col gap-3 rounded-xl border border-border-button-default p-3">
              <Checkbox isSelected={indices.includes(index)} isDisabled={disabled}
                className="w-full min-w-0 shrink-0 items-start [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1"
                onChange={checked => select(changes.flatMap((_, item) => (item === index ? checked : indices.includes(item)) ? [item] : []))}>
                <span className="block wrap-anywhere">第 {index + 1} 处 · 当前第 {change.chapterIndex + 1} 章「{current.title.trim() || '未命名章节'}」</span>
              </Checkbox>
              <p className="wrap-anywhere text-caption-1-regular text-text-secondary">对应存稿第 {change.sourceIndex + 1} 章「{historical.title.trim() || '未命名章节'}」</p>
              <p className="text-body-2-medium">{change.current.length === 0 ? '将在此位置插入存稿文字。' : change.saved.length === 0 ? '存稿此处没有文字，选中将移除下面的当前文字。' : '选中将把下面的当前文字替换为存稿文字。'}</p>
              {hit?.current !== undefined && <FragmentHitExcerpt body={current.body} start={hit.current} query={query.text} side="current"/>}
              {hit?.saved !== undefined && <FragmentHitExcerpt body={historical.body} start={hit.saved} query={query.text} side="saved"/>}
              <div className="grid min-w-0 gap-3 md:grid-cols-2">
                <DifferenceSide label="当前将移除的文字" text={change.current} body={current.body} start={change.start} end={change.end} empty="当前此处无文字（仅插入，不移除文字）。"/>
                <DifferenceSide label="存稿将取回的文字" text={change.saved} body={historical.body} start={positions[index]} end={positions[index] + change.saved.length} empty="存稿此处无文字（仅移除，不插入文字）。"/>
              </div>
            </article>;
          })}
        </div>}
      <div className="flex flex-wrap items-center gap-2" aria-label="差异分页">
        <Button type="button" variant="secondary" disabled={disabled || currentPage === 0}
          onClick={() => {if (!disabled) setPage(Math.max(0, currentPage - 1));}}>上一页</Button>
        {pages > 2 ? <Select aria-label="跳转到差异页" selectedKey={String(currentPage)} isDisabled={disabled}
          popoverIsNonModal={false} className="min-w-0" onSelectionChange={key => {
            const next = Number(key);
            if (key !== null && !disabled && Number.isInteger(next) && next >= 0 && next < pages) setPage(next);
          }}>
          {Array.from({length: pages}, (_, index) => {
            const label = `第 ${index + 1} / ${pages} 页`;
            return <SelectItem key={index} id={String(index)} textValue={label}>{label}</SelectItem>;
          })}
        </Select> : <p role="status" className="text-body-2-medium">第 {currentPage + 1} / {pages} 页</p>}
        <Button type="button" variant="secondary" disabled={disabled || currentPage + 1 >= pages}
          onClick={() => {if (!disabled) setPage(Math.min(pages - 1, currentPage + 1));}}>下一页</Button>
      </div>
    </>}
    <p className="text-body-2-regular text-text-secondary">确认保存成功时，会留下恢复前后的两份完整存稿。原历史存稿和报告保持不变，旧报告不代表恢复后的稿件通过评阅。</p>
    {blocked ? <p role="alert" className="text-body-2-regular text-text-error-primary">来源存稿、当前稿件或处理状态已变化，请取消恢复并重新打开。</p>
      : !result.ok ? <p role="alert" className="text-body-2-regular text-text-error-primary">{result.error}</p>
      : error ? <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>
      : reading && indices.length > 0 && !preview && <p role="alert" className="text-body-2-regular text-text-error-primary">未能预览所选片段，请清空选择后重试或重新打开。</p>}
    <div className="flex flex-wrap gap-2">
      {!result.ok && 'limit' in result && result.limit && !blocked && !scoped && onCompare && <>
        <p className="text-body-2-regular text-text-secondary">可从对比中选择“恢复本章片段”，按单章计算差异上限。</p>
        <Button type="button" variant="secondary" onClick={onCompare}>转到版本对比</Button>
      </>}
      <Button type="button" variant="primary" disabled={disabled || !indices.length} onClick={() => {if (!disabled && indices.length) setReading(true);}}>预览恢复后全文</Button>
      <Button type="button" variant="ghost" onClick={cancel}>取消恢复</Button>
    </div>
  </section>;
}
