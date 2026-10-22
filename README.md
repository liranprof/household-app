# ניהול הבית

PWA אחת לטלפון ולמחשב: משימות, סידורים, קניות, הוצאות ותשלומים, לוח שנה והתראות.
המפרט המלא: מסמך "תכנון אפליקציית ניהול הבית" (https://claude.ai/artifact/9Q2YqYc1gxJoVehnUSMD1z).

## מבנה: מודול × שכבה

| מודול | ממשק (`apps/web/src/modules/…`) | קבועים משותפים (`supabase/functions/_shared/domain/…`) | מסד נתונים (`supabase/migrations/…`) | שרת (`supabase/functions/…`) |
|---|---|---|---|---|
| משתמשים | `settings/` | `users.ts` | `…0100_core_households_members.sql` | `invite-member/` |
| פריטים (בסיס) | `items/` | `items.ts` | `…0300_items.sql` | — |
| משימות | `tasks/` | `tasks.ts` | `…0400_tasks_recurrence.sql` | — |
| קניות + קטגוריות | `shopping/` | `shopping.ts` | `…0200_categories_products.sql` | — |
| הוצאות | `expenses/` | `expenses.ts` | `…0500_expenses.sql` | — |
| סל מחזור | `bin/` | `items.ts` | `…0600_bin.sql` | — |
| התראות | `notifications/` | `notifications.ts` | `…0700_notifications.sql` | `cron-tick/` |
| מסמכים | `items/AttachmentsPanel` | `attachments.ts` | `…0800_attachments.sql` | `cron-tick/` (ניקוי קבצים) |
| שמירת מידע / תזמון | `history/` | `items.ts` | `…0900_retention_cron_realtime.sql` | `cron-tick/` |
| לוח שנה | `calendar/` | — | — | — |
| מיקום | `location/` | `location.ts` | — | — |
| בלי קליטה | `offline/` + `core/offline/` | — | — | — |

- לכל מודול בממשק יש `constants.ts`, שמייבא מחדש את הקבועים המשותפים מ-`_shared/domain` ומוסיף את התוויות של הממשק.
- `_shared/domain` נמצא תחת `supabase/functions`, כי Edge Functions (Deno) לא יכולות לייבא קבצים מחוץ לתיקייה הזו. בממשק הוא נטען דרך הכינוי `@shared`.
- Supabase מחייב שכל קובצי ה-migrations יהיו בתיקייה אחת שטוחה, ולכן ההפרדה בין המודולים היא לפי שם הקובץ.

## משתני סביבה: קובץ לכל שכבה

| קובץ | שכבה | תוכן |
|---|---|---|
| `apps/web/.env.local` | ממשק (נצרב לדפדפן) | ערכים ציבוריים בלבד: URL, publishable key, VAPID public, Places |
| `supabase/functions/.env` | שרת | סודות: VAPID private, CRON_SECRET, SETUP_CODE, APP_URL |

התבניות נמצאות ב-`.env.example` שליד כל קובץ. שני קובצי ה-env לא נכנסים ל-git.

## הרצה מקומית

```bash
npm install
npx supabase start          # דורש Docker Desktop
npx supabase db reset       # מריץ את כל ה-migrations
npx supabase test db        # בדיקות ההרשאות (RLS)
npm run dev                 # http://localhost:5173
```

## העלאה לפרויקט Supabase בענן

```bash
npx supabase login
npx supabase link --project-ref gicsyyltadtylbnebpon
npx supabase db push
npx supabase secrets set --env-file supabase/functions/.env
npx supabase functions deploy cron-tick --no-verify-jwt
npx supabase functions deploy setup-owner --no-verify-jwt
npx supabase functions deploy invite-member
```

אחרי זה, ב-SQL Editor של Supabase (פעם אחת):

```sql
select vault.create_secret('https://gicsyyltadtylbnebpon.supabase.co', 'project_url');
select vault.create_secret('<CRON_SECRET מתוך supabase/functions/.env>', 'cron_secret');
```

הגדרות בלוח הבקרה של Supabase. בענן הן הוגדרו ידנית, כי מפתח ה-CLI המצומצם לא מורשה לשנות הגדרות התחברות:
- **Authentication → Sign In / Providers**: "Allow new users to sign up" כבוי. ב-Email: סיסמה מינימלית 8 תווים, Letters and digits, ו-Email OTP expiration 3600 (שעה).
- **Authentication → URL Configuration**: Site URL ורשימת Redirect URLs (`http://localhost:5173/**`). אחרי העלאה ל-Cloudflare מוסיפים את הכתובת הציבורית.
- **Authentication → Emails → SMTP Settings**: Gmail (`smtp.gmail.com`, פורט 465, סיסמת אפליקציה של Google). בלי SMTP משלך, Supabase שולחת מיילים רק לחברי הצוות ולא מאפשרת לערוך תבניות.
- **Authentication → Emails → Templates**: Invite user ו-Reset password, מהקבצים ב-`supabase/templates/`.
- **Vault** (סודות לתזמון): מריצים פעם אחת `npx supabase db query --linked -f supabase/.cloud-vault.sql`.

## משתמש ראשון (הבעלים)

1. ב-`supabase/functions/.env` יש `SETUP_CODE`, קוד חד-פעמי שנוצר אוטומטית. הוא עולה לשרת יחד עם שאר הסודות (`supabase secrets set`).
2. פותחים את האתר. כל עוד לא הוקם משק בית, במסך הכניסה מופיע **"הגדרה ראשונית של הבעלים"**.
3. ממלאים שם משק בית, שם, אימייל, סיסמה וקוד הגדרה. החשבון ומשק הבית נוצרים, ונכנסים ישר לאפליקציה.
4. אחרי ההקמה המסך נעלם והשרת חוסם כל ניסיון נוסף. כדאי למחוק את `SETUP_CODE` מהסודות של השרת.
5. את שאר בני הבית מזמינים מתוך האפליקציה: הגדרות → ניהול משק בית.

דרך חלופית: ב-Supabase **Authentication → Users → Add user**, ובכניסה הראשונה מופיע מסך "הקמת משק הבית".

## בדיקות

```bash
npx supabase test db        # 67 בדיקות: הרשאות (rls), זרימות (flows), אבטחה (security)
npm run typecheck
npm run build
npm run dev:local           # הממשק מול Supabase המקומי (apps/web/.env.localdb)
npm run functions:serve     # Edge Functions מקומית (מיילים נכנסים ל-Mailpit: http://127.0.0.1:54324)
```

## אבטחה

- RLS על כל טבלה ועל הקבצים. ל-anon אין הרשאה לשום פונקציה, ופונקציות פנימיות חסומות גם למשתמש מחובר. בדיקות ב-`supabase/tests/database/security.test.sql`.
- כותרות אבטחה (CSP, חסימת הטמעה ב-iframe ועוד) ב-`apps/web/public/_headers`. Cloudflare Pages מחיל אותן אוטומטית.
- מדיניות סיסמה: לפחות 8 תווים, עם אותיות וספרות. בענן צריך להגדיר אותה גם ב-**Authentication → Sign In / Providers → Email → Password requirements**.
- בהתנתקות המכשיר מבטל את ההרשמה להתראות, כדי שמי שנכנס אחריו לא יקבל אותן.

## מגבלות ידועות

- קישור הזמנה ואיפוס סיסמה תקף שעה (Email OTP expiration = 3600), לפי המלצת האבטחה של Supabase. אם פג, שולחים הזמנה חדשה.
- באייפון התראות מגיעות רק אחרי "הוספה למסך הבית" ב-iOS 16.4 ומעלה. מסך ההתקנה מסביר את זה.
- הייצוא "ל-Excel" הוא קובץ CSV בקידוד UTF-8, ש-Excel פותח ישירות.
