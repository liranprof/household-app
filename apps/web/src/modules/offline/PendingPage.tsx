import { useOnline, usePendingOps } from '@/core/offline/useOnline';
import { flushQueue, removeOp } from '@/core/offline/queue';
import { fmtDate, fmtTime } from '@/core/format';
import { KIND_LABELS, QUEUE_OP_CREATE } from '@/modules/items/constants';
import type { NewItemInput } from '@/modules/items/api';
import { QUEUE_OP_MARK_BOUGHT } from '@/modules/shopping/constants';

/** "ממתינים לשליחה": items added without reception. Sent automatically when the connection returns. */
export function PendingPage() {
  const online = useOnline();
  const ops = usePendingOps();

  return (
    <>
      <h1 className="page-title">
        ממתינים לשליחה
        <span className="spacer" />
        {online && ops.length > 0 && <button className="btn small" onClick={() => void flushQueue()}>שליחה עכשיו</button>}
      </h1>
      {!ops.length && <div className="empty">{online ? 'הכל נשלח ✓' : 'אין פריטים ממתינים'}</div>}
      {ops.map((op) => {
        const created = op.type === QUEUE_OP_CREATE ? (op.payload as NewItemInput) : null;
        return (
          <div key={op.id} className={`item-row${created ? ` kind-${created.kind}` : ''}`}>
            <div className="grow">
              <div className="title">
                {created ? `${KIND_LABELS[created.kind]}: ${created.title}` : op.type === QUEUE_OP_MARK_BOUGHT ? 'סימון "נקנה"' : op.type}
              </div>
              <div className="meta">
                <span>{fmtDate(op.createdAt)} {fmtTime(op.createdAt)}</span>
                {op.fileIds.length > 0 && <span>📎 {op.fileIds.length}</span>}
                {op.lastError && <span className="danger">שגיאה: {op.lastError}</span>}
              </div>
            </div>
            {op.lastError && <button className="btn small danger" onClick={() => removeOp(op.id)}>הסרה</button>}
          </div>
        );
      })}
    </>
  );
}
