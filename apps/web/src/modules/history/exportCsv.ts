// Excel export as UTF-8 CSV with BOM (Excel opens it directly, Hebrew intact).
import { fmtDateYear } from '@/core/format';
import type { Item } from '@/core/types';
import { KIND_LABELS, STATUS_LABELS } from '@/modules/items/constants';

const cell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  // a cell starting with = + - @ would run as a formula in Excel
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function downloadCsv(items: Item[], nameOf: (id: string | null) => string, fileTitle: string) {
  const header = ['סוג', 'כותרת', 'הערות', 'נפתח', 'תאריך יעד', 'סטטוס', 'הסתיים', 'באחריות'];
  const rows = items.map((i) => [
    KIND_LABELS[i.kind],
    i.title,
    i.notes,
    fmtDateYear(i.opened_at),
    i.due_at ? fmtDateYear(i.due_at) : '',
    STATUS_LABELS[i.status],
    i.closed_at ? fmtDateYear(i.closed_at) : '',
    i.assignees.map(nameOf).join(' / '),
  ]);
  const csv = '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileTitle}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
