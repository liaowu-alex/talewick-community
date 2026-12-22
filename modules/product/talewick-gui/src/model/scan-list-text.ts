import type {ListItem, ListKind} from './scan-list.ts';

export const listLabels: Record<ListKind, string> = {all:'全部待处理', error:'仅列失败', pending:'仅列未核对'};

function line(value: string) {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu, ' ').trim();
}

function position(chapter: {title: string} | undefined, index: number) {
  return chapter ? `第 ${index + 1} 章 · ${line(chapter.title) || '未命名章节'}` : '无此章';
}

/** Write only the visible task metadata. Never serialize the comparison or its query. */
export function scanListText(items: readonly ListItem[], kind: ListKind, beforeLabel: string, afterLabel: string) {
  if (!items.length || items.some(item => kind !== 'all' && item.kind !== kind)) return null;
  const failures = items.filter(item => item.kind === 'error').length;
  const lines = [
    `待处理章节清单 · ${listLabels[kind]} · 共 ${items.length} 章`,
    `失败 ${failures} 章 · 未核对 ${items.length - failures} 章`,
    '仅记录下载时当前筛选下的待处理项，未核对不代表没有改动。',
  ];
  for (const [i, {entry, kind:status, attempts, reason}] of items.entries()) {
    lines.push('', `${i + 1}. ${status === 'error' ? '核对失败' : '未核对'} · 已核对 ${attempts} 次`,
      `${line(beforeLabel)}：${position(entry.before, entry.beforeIndex)}`,
      `${line(afterLabel)}：${position(entry.after, entry.afterIndex)}`);
    if (status === 'error') lines.push(`原因：${line(reason) || '本章计算失败'}`);
  }
  return lines.join('\n') + '\n';
}
