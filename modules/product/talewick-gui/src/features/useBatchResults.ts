import {useMemo, useState} from 'react';
import {downloadText} from '@/features/shared';
import {filterResults, type BatchResults, type ResultFilter} from '@/model/scan-results';
import {batchResultsText} from '@/model/scan-results-text';

export const resultsPageSize = 8;

type Navigation = {
  batch?: BatchResults;
  filter: ResultFilter;
  page: number;
  index?: number;
  downloadError: boolean;
};

/** Keep one's place during later checks, but never apply it to another batch. */
export function useBatchResults(batch: BatchResults | undefined) {
  const [nav, setNav] = useState<Navigation>({batch, filter:'all', page:0, downloadError:false});
  if (nav.batch !== batch) setNav({batch, filter:'all', page:0, downloadError:false});
  const {filter, page, index, downloadError} = nav;
  const rows = useMemo(() => batch ? filterResults(batch, filter) : [], [batch, filter]);
  if (!batch || nav.batch !== batch) return undefined;

  function download() {
    if (!batch || !rows.length) return;
    try {
      const text = batchResultsText(batch, filter);
      if (text) downloadText('最近批次明细.txt', text);
      setNav({...nav, downloadError:!text});
    } catch {
      setNav({...nav, downloadError:true});
    }
  }

  return {
    batch, rows, filter, page, download, downloadError,
    selected:index === undefined ? undefined : rows[index],
    prev:index === undefined ? undefined : rows[index - 1],
    next:index === undefined ? undefined : rows[index + 1],
    select(id: string) {
      const position = rows.findIndex(row => row.id === id);
      if (position < 0) return false;
      setNav({...nav, index:position, page:Math.floor(position / resultsPageSize)});
      return true;
    },
    navigate(value: ResultFilter, targetPage = 0) {
      setNav({batch, filter:value, page:targetPage, downloadError:false});
    },
  };
}
