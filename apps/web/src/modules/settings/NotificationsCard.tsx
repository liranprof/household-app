import { useState } from 'react';
import { enablePush, pushPermission, PushPermissionError } from '@/core/push';
import { isIos, isStandalone } from '@/core/pwa/pwa';
import { useToast, errorText } from '@/core/ui/Toast';

/**
 * "הפעלת התראות": the click asks the browser for permission right away. When the browser
 * doesn't show its prompt (quiet mode) or the user blocked it, explains how to allow it by hand.
 */
export function NotificationsCard() {
  const toast = useToast();
  const [perm, setPerm] = useState(pushPermission());
  const [help, setHelp] = useState<'default' | 'denied' | null>(perm === 'denied' ? 'denied' : null);
  const [busy, setBusy] = useState(false);

  const enable = async () => {
    setBusy(true);
    try {
      await enablePush();
      setPerm(pushPermission());
      setHelp(null);
      toast('ההתראות הופעלו');
    } catch (err) {
      if (err instanceof PushPermissionError) setHelp(err.permission === 'denied' ? 'denied' : 'default');
      else toast(errorText(err));
      setPerm(pushPermission());
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack">
      <b>התראות במכשיר הזה</b>
      {perm === 'granted' ? (
        <span className="small">פעילות ✓</span>
      ) : perm === 'unsupported' ? (
        <span className="small muted">
          {isIos() && !isStandalone() ? 'באייפון: קודם "הוספה למסך הבית" ואז לפתוח מהאייקון.' : 'הדפדפן לא תומך בהתראות.'}
        </span>
      ) : (
        <button className="btn primary" disabled={busy} onClick={enable}>
          {busy ? 'מחכה לאישור בדפדפן…' : 'הפעלת התראות'}
        </button>
      )}
      {help && perm !== 'granted' && (
        <div className="form-error" role="alert" style={{ fontWeight: 400 }}>
          {help === 'denied' ? (
            <>
              <b>ההתראות חסומות לאתר הזה בדפדפן.</b> כדי לאפשר: לחצו על הסמל שמשמאל לכתובת האתר (מנעול או מחוונים) ←
              "התראות" ← "אפשר", רעננו את הדף ולחצו שוב "הפעלת התראות".
            </>
          ) : (
            <>
              <b>הדפדפן לא הציג בקשת אישור.</b> חפשו סמל פעמון בשורת הכתובת ובחרו "אפשר", או לחצו על הסמל שמשמאל לכתובת ←
              "התראות" ← "אפשר". אחר כך לחצו שוב "הפעלת התראות".
            </>
          )}
        </div>
      )}
    </div>
  );
}
