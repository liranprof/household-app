import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { fmtBytes } from '@/core/format';
import { useToast, errorText } from '@/core/ui/Toast';
import type { Attachment, ItemFull } from '@/core/types';
import { attachmentUrl, deleteAttachment, fetchAttachments, renameAttachment, replaceAttachment, uploadAttachment } from './api';

const ACCEPT = 'image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx';

export function AttachmentsPanel({ item }: { item: ItemFull }) {
  const { me } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const add = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { data: files = [] } = useQuery({ queryKey: ['attachments', item.id], queryFn: () => fetchAttachments(item.id) });
  // the change log records every upload / removal, so it refreshes too
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['attachments', item.id] }),
      qc.invalidateQueries({ queryKey: ['item', item.id, 'history'] }),
    ]);

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    try {
      for (const f of Array.from(list)) await uploadAttachment(me.household_id, item.id, f);
      await refresh();
    } catch (err) {
      toast(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <div className="section-title">מסמכים מצורפים</div>
      <div className="stack">
        {files.map((a) => <AttachmentRow key={a.id} att={a} onChange={refresh} />)}
        <div className="row">
          <button className="btn small" disabled={busy} onClick={() => camera.current?.click()}>📷 צילום</button>
          <button className="btn small" disabled={busy} onClick={() => add.current?.click()}>📎 הוספת קובץ</button>
          {busy && <span className="small muted">מעלה…</span>}
        </div>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => upload(e.target.files)} />
        <input ref={add} type="file" accept={ACCEPT} multiple hidden onChange={(e) => upload(e.target.files)} />
      </div>
    </section>
  );
}

function AttachmentRow({ att, onChange }: { att: Attachment; onChange: () => void }) {
  const { me } = useSession();
  const toast = useToast();
  const replace = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(att.file_name);

  const open = async () => {
    try {
      window.open(await attachmentUrl(att.storage_path), '_blank', 'noopener');
    } catch (err) {
      toast(errorText(err));
    }
  };

  return (
    <div className="row nowrap card" style={{ padding: 8 }}>
      <button className="icon-btn" onClick={open} aria-label="פתיחה">{att.mime_type?.startsWith('image/') ? '🖼' : '📄'}</button>
      <input className="input grow" value={name} onChange={(e) => setName(e.target.value)}
        onBlur={async () => { if (name.trim() && name !== att.file_name) { await renameAttachment(att.id, name.trim()); onChange(); } }} />
      <span className="small muted">{fmtBytes(att.size)}</span>
      <button className="icon-btn" title="החלפה" aria-label="החלפה" onClick={() => replace.current?.click()}>⇄</button>
      <button className="icon-btn" title="מחיקה" aria-label="מחיקה" onClick={async () => { await deleteAttachment(att.id); onChange(); }}>✕</button>
      <input ref={replace} type="file" accept={ACCEPT} hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        try {
          await replaceAttachment(att, me.household_id, f);
          onChange();
        } catch (err) {
          toast(errorText(err));
        }
      }} />
    </div>
  );
}
