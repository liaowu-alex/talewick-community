import {useMemo, useState} from 'react';
import {downloadText} from '@/features/shared';
import {filterResults, type BatchResults, type ResultFilter} from '@/model/scan-results';
import {batchResultsText} from '@/model/scan-results-text';
import {compareBatches, filterChanges, type ChangeFilter} from '@/model/scan-comparison';
import {batchComparisonText} from '@/model/scan-comparison-text';

export const resultsPageSize = 8;

type Navigation<B, F> = {
  batch?: B;
  expanded: boolean;
  filter: F;
  page: number;
  index?: number;
  downloadError: boolean;
};

/** Keep one's place during later checks, but never apply it to another batch. */
function useResultNavigation<B, F extends string, R extends {id: string}>(
  batch: B | undefined, initial: F, selectRows: (batch: B, filter: F) => R[],
  format: (batch: B, filter: F) => string | null, filename: string,
) {
  const fresh = {batch, filter:initial, page:0, expanded:false, downloadError:false};
  const [nav, setNav] = useState<Navigation<B, F>>(fresh);
  if (nav.batch !== batch) setNav(fresh);
  const {filter, page, index, downloadError} = nav;
  const rows = useMemo(() => batch ? selectRows(batch, filter) : [], [batch, filter, selectRows]);
  if (!batch || nav.batch !== batch) return undefined;

  function download() {
    if (!batch || !rows.length) return;
    try {
      const text = format(batch, filter);
      if (text) downloadText(filename, text);
      setNav({...nav, downloadError:!text});
    } catch {
      setNav({...nav, downloadError:true});
    }
  }

  return {
    batch, rows, filter, page, download, downloadError,
    expanded:nav.expanded,
    toggle() {setNav({...nav, expanded:!nav.expanded, index:undefined, downloadError:false});},
    selected:index === undefined ? undefined : rows[index],
    prev:index === undefined ? undefined : rows[index - 1],
    next:index === undefined ? undefined : rows[index + 1],
    select(id: string) {
      const position = rows.findIndex(row => row.id === id);
      if (position < 0) return false;
      setNav({...nav, index:position, page:Math.floor(position / resultsPageSize)});
      return true;
    },
    navigate(value: F, targetPage = 0) {
      setNav({...nav, filter:value, page:targetPage, index:undefined, downloadError:false});
    },
  };
}

export function useBatchResults(batch: BatchResults | undefined) {
  return useResultNavigation(batch, 'all' as ResultFilter, filterResults, batchResultsText, '最近批次明细.txt');
}

export function useBatchComparison(previous?: BatchResults, current?: BatchResults) {
  const pair = useMemo(() => previous && current ? compareBatches(previous, current) : undefined,
    [previous, current]);
  return useResultNavigation(pair, 'all' as ChangeFilter, filterChanges, batchComparisonText, '两次批次对比.txt');
}
