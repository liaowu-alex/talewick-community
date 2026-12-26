import {Fragment, useEffect, useMemo, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Input} from '@/components/base/input/input';
import {Select, SelectItem} from '@/components/base/select/select';
import {buildComparisonOverview, filterComparisonEntries, type ChangeFilter, type ComparisonEntry} from '@/model/comparison-overview';
import {diffVersionText} from '@/model/version-text-diff';
import type {Chapter, Version} from '@/model/types';
import {ScanList, listPageSize} from '@/features/ScanList';
import {downloadText} from '@/features/shared';
import type {ListKind} from '@/model/scan-list';
import {listLabels, scanListText} from '@/model/scan-list-text';
import {BatchComparisonPanel} from '@/features/BatchComparisonPanel';
import {changeLabels} from '@/model/scan-comparison';
import {BatchResultsPanel} from '@/features/BatchResultsPanel';
import {FollowupPreview} from '@/features/FollowupPreview';
import {resultLabels} from '@/model/scan-results';
import {ChapterHitScan} from '@/features/ChapterHitScan';
import {scanEntries, type ScanView} from '@/model/scan-queue';
import {useChapterScan} from '@/features/useChapterScan';
import {ComparisonFind, ComparisonExcerpt} from '@/features/ComparisonFind';
import {findComparisonHits, toFragmentQuery, type ComparisonQuery} from '@/model/comparison-find';
import {listChapterChanges} from '@/model/fragment-restore';
import {indexChangedHits, type ChangedHits} from '@/model/changed-hits';
import type {FragmentOccurrence} from '@/model/fragment-occurrence';
import type {FragmentQuery} from '@/model/fragment-find';
import {ComparisonReportExport} from './ComparisonReportExport';

type Labels = {beforeLabel: string; afterLabel: string};
type BodyProps = Labels & {before?: Chapter; after?: Chapter};

function BodyComparison({before, after, beforeLabel, afterLabel}: BodyProps) {
  const oldText = before?.body ?? '';
  const newText = after?.body ?? '';
  const segments = useMemo(() => diffVersionText(oldText, newText), [oldText, newText]);

  function side(label: string, chapter: Chapter, kind: 'delete' | 'insert') {
    return <section aria-label={`${label}正文`} className="min-w-0">
      <h5 className="mb-2 text-body-2-medium">{label}</h5>
      {chapter.body.length === 0 ? <p className="text-caption-1-regular text-text-secondary">正文为空</p> :
        <p className="whitespace-pre-wrap break-words font-story text-headline-regular">{segments.map((part, index) => {
          if (part.kind === 'equal') return <Fragment key={index}>{part.text}</Fragment>;
          if (part.kind !== kind) return null;
          return kind === 'delete' ? <del key={index}>{part.text}</del> : <ins key={index}>{part.text}</ins>;
        })}</p>}
    </section>;
  }

  return <div className="grid gap-4 md:grid-cols-2">
    {before && side(beforeLabel, before, 'delete')}
    {after && side(afterLabel, after, 'insert')}
  </div>;
}

function ChapterText(props: BodyProps) {
  const [expanded, setExpanded] = useState(false);
  const length = Math.max(props.before?.body.length ?? 0, props.after?.body.length ?? 0);
  if (length <= 1200) return <BodyComparison {...props}/>;
  return <details onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer text-body-2-medium">查看整章正文差异</summary>
    {expanded && <div className="mt-3"><BodyComparison {...props}/></div>}
  </details>;
}

type Props = {
  previous: Version;
  current: Chapter[];
  currentTitle?: string;
  compareTitles?: boolean;
  beforeLabel?: string;
  afterLabel?: string;
  onRestoreChapter?: (chapterId: string) => void;
  onRestoreFragments?: (chapterId: string, trigger: HTMLElement, query?: FragmentQuery, occurrence?: FragmentOccurrence) => void;
};

const emptyBodyQuery: ComparisonQuery = {text:'', side:'both'};
const filterLabels: Record<ChangeFilter, string> = {
  all: '全部变化',
  added: '新增章节',
  removed: '删除章节',
  renamed: '章节改名',
  edited: '正文修改',
  moved: '章节移动',
};
const filters = Object.keys(filterLabels) as ChangeFilter[];

function entryLabel(entry: ComparisonEntry, beforeLabel: string, afterLabel: string) {
  const title = (entry.after ?? entry.before)?.title.trim() || '未命名章节';
  const beforePosition = entry.before ? `第 ${entry.beforeIndex + 1} 章` : '无此章';
  const afterPosition = entry.after ? `第 ${entry.afterIndex + 1} 章` : '无此章';
  return `${title}（${beforeLabel}${beforePosition} → ${afterLabel}${afterPosition}）`;
}

function scrollContainer(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent) {
    const overflow = getComputedStyle(parent).overflowY;
    if (['auto', 'scroll', 'overlay'].includes(overflow) && parent.scrollHeight > parent.clientHeight + 1) return parent;
    parent = parent.parentElement;
  }
  return null;
}

export function VersionComparison(props: Props) {
  const {previous, current, currentTitle, compareTitles, beforeLabel, afterLabel} = props;
  const sourceKey = JSON.stringify([
    previous.id, previous.label, previous.date, previous.title,
    previous.chapters.map(chapter => [chapter.id, chapter.title, chapter.body]),
    currentTitle, current.map(chapter => [chapter.id, chapter.title, chapter.body]),
    compareTitles ?? currentTitle !== undefined,
    beforeLabel ?? '历史版本', afterLabel ?? '当前稿件',
  ]);
  return <ComparisonSession key={sourceKey} {...props}/>;
}

function ComparisonSession({previous, current, currentTitle, compareTitles = currentTitle !== undefined, beforeLabel = '历史版本', afterLabel = '当前稿件', onRestoreChapter, onRestoreFragments}: Props) {
  const overview = useMemo(() => buildComparisonOverview(
    {title: previous.title, chapters: previous.chapters}, {title: currentTitle, chapters: current},
  ), [previous, current, currentTitle]);
  const {titleStatus, orderChanged, entries, counts} = overview;
  const [filter, setFilter] = useState<ChangeFilter>('all');
  const [query, setQuery] = useState('');
  const [bodyQuery, setBodyQuery] = useState<ComparisonQuery>(emptyBodyQuery);
  const [selectedId, setSelectedId] = useState<string>();
  const [contentRevision, setContentRevision] = useState(0);
  const candidates = useMemo(() => filterComparisonEntries(entries, filter, query), [entries, filter, query]);
  const search = useMemo(() => findComparisonHits(candidates, bodyQuery), [candidates, bodyQuery]);
  const matches = useMemo(() => search.ok
    ? candidates.filter(entry => search.hits.has(entry.id)) : [], [candidates, search]);
  const canScan = Boolean(onRestoreFragments && bodyQuery.text && search.ok && matches.length);
  const [listKind, setListKind] = useState<ListKind>('all');
  const scan = useChapterScan(matches, bodyQuery, canScan, listKind);
  const [listPage, setListPage] = useState(0);
  const [downloadError, setDownloadError] = useState(false);
  const selectionButton = useRef<HTMLButtonElement | null>(null);
  const previewHeading = useRef<HTMLHeadingElement | null>(null);
  const listHeading = useRef<HTMLHeadingElement | null>(null);
  const {list} = scan;
  const showList = Boolean(list);
  const lastPage = Math.max(0, Math.ceil((list?.items.length ?? 0) / listPageSize) - 1);
  useEffect(() => {
    if (!scan.started) {
      setListKind('all');
      setListPage(0);
    } else if (showList) {
      setListPage(page => Math.min(page, lastPage));
    }
    setDownloadError(false);
  }, [scan.started, showList, lastPage, listKind]);
  const visibleEntries = scan.visible;
  const selectedIndex = Math.max(0, visibleEntries.findIndex(entry => entry.id === selectedId));
  const scanHeading = useRef<HTMLHeadingElement | null>(null);
  const batchHeading = useRef<HTMLHeadingElement | null>(null);
  const comparisonHeading = useRef<HTMLHeadingElement | null>(null);
  const comparisonStatus = useRef<HTMLParagraphElement | null>(null);
  const comparisonRow = useRef<HTMLLIElement | null>(null);
  const {detail, followup, comparison} = scan;
  const followupButton = useRef<HTMLButtonElement | null>(null);
  const followupHeading = useRef<HTMLHeadingElement | null>(null);
  const resultNodes = useRef(new Map<string, HTMLElement>());
  const headings = useRef<Array<HTMLHeadingElement | null>>([]);
  const toolbar = useRef<HTMLDivElement | null>(null);
  const filterInput = useRef<HTMLInputElement | null>(null);
  const focusRequest = useRef(0);

  useEffect(() => () => { focusRequest.current++; }, []);

  function changeScanView(view: ScanView, clear = false) {
    const selected = visibleEntries[selectedIndex];
    const next = scanEntries(matches, scan.byId, view);
    focusRequest.current++;
    setSelectedId(next.includes(selected) ? selected.id : next[0]?.id);
    if (clear) scan.clear();
    else scan.show(view);
  }

  useEffect(() => {
    const id = scan.completedId;
    if (id) {
      setSelectedId(id);
      focusTarget(() => resultNodes.current.get(id), true);
    }
  }, [scan.completedId]);

  function locateFirstChapter(view: 'error' | 'pending') {
    const first = scanEntries(matches, scan.byId, view)[0];
    if (!first || scan.running) return;
    scan.show(view);
    setSelectedId(first.id);
    focusTarget(() => headings.current[0], true);
  }

  function locateBatchResult(id: string, fromComparison = false) {
    const navigation = fromComparison ? comparison : detail;
    if (scan.running || !navigation?.select(id)) return;
    if (scan.view !== 'all') scan.show('all');
    setSelectedId(id);
    focusTarget(() => resultNodes.current.get(id), true);
  }

  function openListItem(id?: string) {
    if (!id || !list) return;
    const index = list.items.findIndex(item => item.id === id);
    if (index < 0) return;
    setListPage(Math.floor(index / listPageSize));
    if (scan.view !== 'all') scan.show('all');
    setSelectedId(id);
    focusTarget(() => resultNodes.current.get(id), true);
  }

  function returnToList(page: number) {
    setListPage(page);
    focusTarget(() => listHeading.current, false);
  }

  function returnToSelection() {
    if (scan.preview) focusTarget(() => previewHeading.current, false);
    else if (scan.plan.items.length) focusTarget(() => selectionButton.current, false);
    else returnToList(Math.min(listPage, lastPage));
  }

  function downloadList() {
    if (!list?.items.length) return;
    try {
      const text = scanListText(list.items, listKind, beforeLabel, afterLabel);
      if (text) downloadText('待处理章节清单.txt', text);
      setDownloadError(!text);
    } catch {
      setDownloadError(true);
    }
  }

  function resetNavigation() {
    scan.clear();
    focusRequest.current++;
    setSelectedId(undefined);
    setContentRevision(value => value + 1);
  }

  function focusTarget(target: () => HTMLElement | null | undefined, heading: boolean) {
    const request = ++focusRequest.current;
    requestAnimationFrame(() => {
      if (request !== focusRequest.current) return;
      const element = target();
      if (!element) return;
      element.focus({preventScroll: true});
      const container = scrollContainer(element);
      if (!container) return;
      const containerTop = container.getBoundingClientRect().top;
      const padding = parseFloat(getComputedStyle(container).paddingTop) || 0;
      const offset = padding + 16 + (heading ? toolbar.current?.getBoundingClientRect().height ?? 0 : 0);
      const firstLine = element.getClientRects()[0] ?? element.getBoundingClientRect();
      container.scrollTo({top: container.scrollTop + firstLine.top - containerTop - offset, behavior: 'instant'});
    });
  }

  function locate(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= visibleEntries.length) return;
    setSelectedId(visibleEntries[index].id);
    focusTarget(() => headings.current[index], true);
  }

  function clearFilters() {
    setFilter('all');
    setQuery('');
    setBodyQuery({...emptyBodyQuery});
    resetNavigation();
  }

  return <section aria-label={`${beforeLabel}与${afterLabel}的版本比较`} className="flex min-w-0 flex-col gap-4">
    <p className="text-body-2-medium">比较方向：从{beforeLabel}到{afterLabel}</p>
    {compareTitles && titleStatus === 'changed' && <p className="text-body-regular">书名变更：<del>{previous.title}</del> → <ins>{currentTitle}</ins></p>}
    {compareTitles && titleStatus === 'unknown' && <p className="text-body-2-regular text-text-secondary">存稿的书名记录不全，无法核对书名。</p>}
    {orderChanged && <p className="text-body-2-medium">章节顺序已调整。</p>}
    <section aria-label="差异总览" className="flex flex-col gap-2">
      <h3 className="text-headline-medium">差异总览</h3>
      <p className="text-body-2-medium">共 {counts.all} 章有变化。</p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-body-2-regular text-text-secondary">
        {filters.filter(kind => kind !== 'all').map(kind => <span key={kind}>{filterLabels[kind]} {counts[kind]}</span>)}
      </p>
      {entries.length > 0 && <p className="text-caption-1-regular text-text-secondary">同一章节可属于多种变化，全部变化按章节去重。</p>}
    </section>
    <ComparisonReportExport input={{previous, current, currentTitle, compareTitles, beforeLabel, afterLabel}}/>
    {entries.length === 0 && <p className="text-body-2-regular text-text-secondary">
      {compareTitles && titleStatus === 'changed'
        ? '仅书名有变化，章节顺序、章名和正文均相同。'
        : compareTitles && titleStatus === 'same'
          ? '书名、章节顺序、章名和正文均相同。'
          : '章节顺序、章名和正文均相同。'}
    </p>}
    {entries.length > 0 && <>
      <section aria-label="差异导航" className="flex min-w-0 flex-col gap-3">
        <Select aria-label="变化类型" selectedKey={filter} popoverIsNonModal={false} triggerClassName="w-full"
          onSelectionChange={key => {
            if (key === null || !filters.includes(String(key) as ChangeFilter)) return;
            setFilter(String(key) as ChangeFilter);
            resetNavigation();
          }}>
          {filters.map(kind => <SelectItem key={kind} id={kind} textValue={`${filterLabels[kind]}（${counts[kind]}）`}>
            {filterLabels[kind]}（{counts[kind]}）
          </SelectItem>)}
        </Select>
        <p className="text-caption-1-regular text-text-secondary">章名条件匹配前后章名，区分大小写，忽略首尾空白。</p>
        <Input ref={filterInput} aria-label="按章名筛选差异" placeholder="匹配前后章名，区分大小写" value={query}
          onChange={value => { setQuery(value); resetNavigation(); }}/>
        <ComparisonFind query={bodyQuery} error={search.ok ? '' : search.error}
          onChange={value => {setBodyQuery(value); resetNavigation();}}/>
        {bodyQuery.text && search.ok && <p className="text-caption-1-regular text-text-secondary">
          {matches.length} 章命中。报告仍导出完整对比。
          {onRestoreFragments && '恢复本章片段会沿用查找文字和范围，只列与改动相交的差异。'}
        </p>}
        {canScan && <ChapterHitScan headingRef={scanHeading} total={matches.length} results={scan.results} running={scan.running}
          hasSelection={scan.selected.size > 0} onSelection={returnToSelection}
          started={scan.started} batching={scan.batching} retrying={scan.retrying} targeting={scan.targeting} notice={scan.notice}
          view={scan.view} onLocate={locateFirstChapter} onView={view => changeScanView(view)} onRetry={scan.retry}
          onStart={scan.start} onPause={scan.pause} onClear={() => changeScanView('all', true)}/>}
        {comparison && !scan.running && <BatchComparisonPanel
          comparison={comparison.batch} rows={comparison.rows} expanded={comparison.expanded}
          statusRef={comparisonStatus} selectedId={comparison.selected?.id} selectedRef={comparisonRow}
          filter={comparison.filter} page={comparison.page} attempts={scan.attempts} records={scan.byId} headingRef={comparisonHeading}
          onToggle={() => {comparison.toggle(); focusTarget(() => comparisonHeading.current, false);}}
          onFilter={value => {comparison.navigate(value); focusTarget(() => comparisonStatus.current, false);}}
          onPage={page => {comparison.navigate(comparison.filter, page); focusTarget(() => comparisonStatus.current, false);}}
          onLocate={id => locateBatchResult(id, true)} onDownload={comparison.download} downloadError={comparison.downloadError}/>}
        {detail && !scan.running && <BatchResultsPanel batch={detail.batch} rows={detail.rows}
          page={detail.page} filter={detail.filter} attempts={scan.attempts} headingRef={batchHeading}
          onList={() => returnToList(Math.min(listPage, lastPage))} onLocate={id => locateBatchResult(id)}
          onFilter={value => {scan.cancelFollowup(); detail.navigate(value); focusTarget(() => batchHeading.current, false);}}
          onPage={page => {detail.navigate(detail.filter, page); focusTarget(() => batchHeading.current, false);}}
          onDownload={detail.download} downloadError={detail.downloadError}
          available={scan.available} followupButton={followupButton}
          onPreview={() => {
            scan.previewFollowup();
            focusTarget(() => followupHeading.current, false);
          }}>
          {followup && <FollowupPreview scope={followup.scope} excluded={followup.excluded}
            filter={followup.filter} headingRef={followupHeading} onInclude={scan.include}
            onCancel={() => {
              scan.cancelFollowup();
              focusTarget(() => followupButton.current, false);
            }}
            onConfirm={() => {
              scan.confirmFollowup();
              focusTarget(() => scanHeading.current, false);
            }}/>}
        </BatchResultsPanel>}
        {list && <ScanList headingRef={listHeading} items={list.items} kind={listKind}
            page={Math.min(listPage, lastPage)} onPage={returnToList}
            onKind={kind => {scan.cancelPreview(); setListKind(kind); returnToList(0);}}
            selected={scan.selected} plan={scan.plan} preview={scan.preview}
            onSelect={scan.select} onClearSelection={scan.clearSelection}
            previewHeadingRef={previewHeading} selectionRef={selectionButton} onReturnToSelection={returnToSelection}
            onCancel={() => {
              scan.cancelPreview();
              focusTarget(() => selectionButton.current, false);
            }}
            onPreview={() => {
              scan.previewBatch();
              focusTarget(() => previewHeading.current, false);
            }}
            onConfirm={() => {
              scan.confirmBatch();
              focusTarget(() => scanHeading.current, false);
            }}
            onLocate={openListItem} onDownload={downloadList} downloadError={downloadError}/>}
        <Select aria-label="选择差异章节" selectedKey={visibleEntries.length ? String(selectedIndex) : null}
          isDisabled={visibleEntries.length === 0} placeholder="暂无匹配差异" popoverIsNonModal={false} triggerClassName="w-full"
          onSelectionChange={key => {
            if (key === null) return;
            const index = Number(key);
            if (!Number.isInteger(index) || index < 0 || index >= visibleEntries.length) return;
            focusRequest.current++;
            setSelectedId(visibleEntries[index].id);
          }}>
          {visibleEntries.map((entry, index) => {
            const label = `${index + 1}. ${entryLabel(entry, beforeLabel, afterLabel)}`;
            return <SelectItem key={index} id={String(index)} textValue={label}>{label}</SelectItem>;
          })}
        </Select>
        <Button type="button" variant="ghost" size="small" className="self-start" onClick={clearFilters}>清除差异筛选</Button>
        {search.ok && <p role="status" className="text-body-2-regular text-text-secondary">{visibleEntries.length
          ? `已选第 ${selectedIndex + 1} / ${visibleEntries.length} 项差异`
          : '没有符合筛选条件的差异章节，请调整或清除筛选。'}</p>}
      </section>
      <div ref={toolbar} className="sticky top-0 z-10 flex flex-wrap gap-2 bg-background-primary-default py-2">
        <Button type="button" variant="secondary" size="small" disabled={!visibleEntries.length} onClick={() => locate(selectedIndex)}>定位此项</Button>
        <Button type="button" variant="secondary" size="small" disabled={!visibleEntries.length || selectedIndex === 0} onClick={() => locate(selectedIndex - 1)}>上一项差异</Button>
        <Button type="button" variant="secondary" size="small" disabled={!visibleEntries.length || selectedIndex >= visibleEntries.length - 1} onClick={() => locate(selectedIndex + 1)}>下一项差异</Button>
      </div>
    </>}
    <div key={contentRevision} className="flex min-w-0 flex-col gap-4" onFocusCapture={event => {
      // Reverse tabbing can move focus underneath the wrapped sticky toolbar.
      const button = event.target;
      if (!(button instanceof HTMLButtonElement)) return;
      requestAnimationFrame(() => {
        if (!toolbar.current || document.activeElement !== button || !button.matches(':focus-visible')) return;
        if (button.getBoundingClientRect().top < toolbar.current.getBoundingClientRect().bottom) {
          button.scrollIntoView({block:'end', inline:'nearest', behavior:'instant'});
        }
      });
    }}>
      {visibleEntries.map((entry, index) => {
        const {id, before, after, beforeIndex, afterIndex, moved} = entry;
        const locateOccurrence = (side: FragmentOccurrence['side']) =>
          onRestoreFragments && before && after && before.body !== after.body
            ? (cursor: {start: number; number: number}, trigger: HTMLElement) => {
              const query = {text:bodyQuery.text, side};
              if (scan.running) scan.pause();
              onRestoreFragments(id, trigger, query, {...query, chapterId:id, ...cursor});
            } : undefined;
        const changedLoader = (side: FragmentOccurrence['side']) =>
          onRestoreFragments && before && after && before.body !== after.body
            ? (): ChangedHits => {
              try {
                const pair = listChapterChanges(after.body, before.body);
                if (!pair.ok) return pair;
                const body = side === 'saved' ? before.body : after.body;
                return indexChangedHits(body, bodyQuery.text, side, pair.changes);
              } catch {
                return {ok:false, error:'无法计算本章改动，请继续使用全部命中。'};
              }
            } : undefined;
        const result = scan.byId.get(id);
        const links = list?.neighbors.get(id);
        const attempts = scan.attempts.get(id) ?? 0;
        const hits = search.ok ? search.hits.get(id) : undefined;
        const title = (after ?? before)?.title || '未命名章节';
        return <section key={id} className="tw-manuscript-history-change flex min-w-0 flex-col gap-3">
          <h4 ref={element => { headings.current[index] = element; }} tabIndex={-1}
            aria-label={entryLabel(entry, beforeLabel, afterLabel)}
            className="min-h-8 whitespace-pre-wrap wrap-anywhere font-story text-title-3-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{title}</h4>
          <p className="text-caption-1-regular text-text-secondary">{beforeLabel}{before ? `第 ${beforeIndex + 1} 章` : '无此章'} → {afterLabel}{after ? `第 ${afterIndex + 1} 章` : '无此章'}</p>
          {!((after ?? before)?.title.trim()) && <p className="text-caption-1-regular text-text-secondary">章名为空白。</p>}
          {!before && after && <p className="text-body-2-medium">新增章节 · {afterLabel}第 {afterIndex + 1} 章</p>}
          {before && !after && <p className="text-body-2-medium">删除章节 · {beforeLabel}第 {beforeIndex + 1} 章</p>}
          {before && after && before.title !== after.title && <p className="text-body-regular">章节改名：<del>{before.title}</del> → <ins>{after.title}</ins></p>}
          {before && after && moved && <p className="text-body-2-medium">{beforeIndex === afterIndex
            ? `两个版本中均为第 ${afterIndex + 1} 章，与其他章节的相对顺序已变。`
            : <>章节移动：{beforeLabel}第 {beforeIndex + 1} 章 → {afterLabel}第 {afterIndex + 1} 章</>}</p>}
          {canScan && scan.started &&
            <section aria-label="本章核对结果" tabIndex={-1}
              ref={el => {if (el) resultNodes.current.set(id, el); else resultNodes.current.delete(id);}}
              className="flex min-w-0 flex-col gap-2 rounded-xl bg-background-secondary-default p-3 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
              {!result ? <p className="text-body-2-regular">本章未核对</p>
                : 'reason' in result
                  ? <p className="wrap-anywhere text-body-2-regular">{result.status === 'error' ? '核对失败' : '不适用'} · {result.reason}</p>
                  : <>
                    <p className="text-body-2-medium">{result.status === 'matched' ? '命中涉及改动' : '仅上下文 · 命中未涉及改动'}</p>
                    {(['before','after'] as const).map(key => {
                      const summary = result[key];
                      if (!summary) return null;
                      const label = key === 'before' ? '存稿' : '当前稿';
                      const locateFirst = locateOccurrence(key === 'before' ? 'saved' : 'current');
                      const first = summary.first;
                      return <div key={key} className="flex flex-wrap items-center gap-2">
                        <p className="text-body-2-regular">{label}有 {summary.count} 处命中涉及改动{first && `，首处为原文第 ${first.number} 次命中`}</p>
                        {first && locateFirst && <Button type="button" variant="secondary" size="small" className="scroll-mt-24"
                          onClick={event => locateFirst(first, event.currentTarget)}>定位{label}首处改动</Button>}
                      </div>;
                    })}
                  </>}
              {!scan.running && comparison?.selected?.id === id && <div className="flex min-w-0 flex-col gap-2">
                <p className="text-caption-1-regular text-text-secondary">
                  两次批次对比 · {changeLabels[comparison.selected.kind]} ·
                  上次{comparison.selected.previous ? resultLabels[comparison.selected.previous.status] : '未纳入'}，
                  本次{comparison.selected.current ? resultLabels[comparison.selected.current.status] : '未纳入'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" size="small" disabled={!comparison.prev}
                    onClick={() => comparison.prev && locateBatchResult(comparison.prev.id, true)}>上一项对比</Button>
                  <Button type="button" variant="secondary" size="small" disabled={!comparison.next}
                    onClick={() => comparison.next && locateBatchResult(comparison.next.id, true)}>下一项对比</Button>
                  <Button type="button" variant="ghost" size="small"
                    onClick={() => focusTarget(() => comparisonRow.current ?? comparisonHeading.current, false)}>返回批次对比</Button>
                </div>
              </div>}
              {!scan.running && detail?.selected?.id === id && <div className="flex min-w-0 flex-col gap-2">
                <p className="text-caption-1-regular text-text-secondary">
                  批次第 {detail.selected.order} 项 · 当时为{resultLabels[detail.selected.status]} · {resultLabels[detail.filter]}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" size="small" disabled={!detail.prev}
                    onClick={() => detail.prev && locateBatchResult(detail.prev.id)}>上一项结果</Button>
                  <Button type="button" variant="secondary" size="small" disabled={!detail.next}
                    onClick={() => detail.next && locateBatchResult(detail.next.id)}>下一项结果</Button>
                  <Button type="button" variant="ghost" size="small"
                    onClick={() => focusTarget(() => batchHeading.current, false)}>返回批次明细</Button>
                </div>
              </div>}
              {scan.completedId === id && <p className="text-body-2-medium">{scan.notice}</p>}
              {(attempts > 1 || (attempts === 1 && scan.completedId === id)) &&
                <p className="text-caption-1-regular text-text-secondary">本章已核对 {attempts} 次{attempts > 1 && '（含重试）'}</p>}
              {(!result || result.status === 'error') &&
                <Button type="button" variant="secondary" size="small" className="self-start scroll-mt-24"
                  disabled={scan.running} onClick={() => scan.target(id)}>
                  {result ? '重试本章' : '优先核对本章'}
                </Button>}
              {list && scan.view === 'all' && (list.items.length > 0 || scan.completedId === id || listKind !== 'all') &&
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-caption-1-regular text-text-secondary">{listLabels[listKind]} · {list.items.length} 章</span>
                  <Button type="button" variant="secondary" size="small" disabled={!links?.prev}
                    onClick={() => openListItem(links?.prev)}>上一处待处理</Button>
                  <Button type="button" variant="secondary" size="small" disabled={!links?.next}
                    onClick={() => openListItem(links?.next)}>下一处待处理</Button>
                  <Button type="button" variant="ghost" size="small"
                    onClick={() => returnToList(Math.min(listPage, lastPage))}>返回待处理清单</Button>
                </div>}
              {(!result || result.status === 'error' || scan.completedId === id) &&
                <Button type="button" variant="ghost" size="small" className="self-start scroll-mt-24"
                  onClick={() => focusTarget(() => scanHeading.current, false)}>返回跨章核对</Button>}
            </section>}
          {before && hits?.before && <ComparisonExcerpt body={before.body} query={bodyQuery.text}
            side="before" label={beforeLabel} matches={hits.before} onLocate={locateOccurrence('saved')} loadChanged={changedLoader('saved')}/>}
          {after && hits?.after && <ComparisonExcerpt body={after.body} query={bodyQuery.text}
            side="after" label={afterLabel} matches={hits.after} onLocate={locateOccurrence('current')} loadChanged={changedLoader('current')}/>}
          {before?.body !== after?.body && <ChapterText before={before} after={after} beforeLabel={beforeLabel} afterLabel={afterLabel}/>}
          {onRestoreFragments && before && after && before.body !== after.body &&
            <Button type="button" variant="secondary" size="small" className="self-start scroll-mb-4"
              onClick={event => onRestoreFragments(id, event.currentTarget, toFragmentQuery(bodyQuery))}>恢复本章片段</Button>}
          {onRestoreChapter && before && after && (before.title !== after.title || before.body !== after.body) &&
            <Button type="button" variant="secondary" size="small" className="self-start" onClick={() => onRestoreChapter(id)}>恢复本章</Button>}
          <Button type="button" variant="ghost" size="small" className="self-start"
            onClick={() => focusTarget(() => filterInput.current, false)}>返回差异导航</Button>
        </section>;
      })}
    </div>
  </section>;
}
