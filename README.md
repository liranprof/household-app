# Household Management App (PWA)

A progressive web app for managing a household: tasks, shopping, expenses, a calendar and push notifications. It works on phone and desktop, in Hebrew (RTL), and keeps the shopping list usable without a connection.

![Monthly calendar](docs/screenshots/calendar.jpg)

| Today | Shopping list |
| --- | --- |
| ![Today screen](docs/screenshots/today.jpg) | ![Shopping list](docs/screenshots/shopping.jpg) |

*Screenshots show sample data.* The app is deployed and in real use.

**Stack:** React 19, TypeScript, Vite, Supabase (Postgres, Auth, Storage, Edge Functions), Workbox, Web Push. Built for hosting on Cloudflare Pages.

## How it was built

This project was built with an AI coding agent (Claude Code). I defined the requirements and the user experience, directed the work and validated the result. The code was written mostly by the agent.

## Features

- **Tasks** with recurrence, assignees and reminders
- **Shopping list** with categories, usable offline
- **Expenses and payments**, including private expenses that other members see only as a total
- **Calendar** that brings dated items together
- **Push notifications** with snooze
- **Attachments**, item history, a recycle bin and CSV export
- **Email service** for member invitations and password resets, with designed Hebrew templates
- **Several members per household**, sharing the same lists

## Technical highlights

- **Access control in the database.** Row Level Security is enabled on all 21 tables, so the rules hold no matter what the client sends.
- **67 database tests** (pgTAP) covering permissions, main flows and security.
- **Offline outbox.** Actions taken without a connection are stored in IndexedDB and replayed in order when it returns.
- **Scheduled server work.** `pg_cron` calls an Edge Function that sends queued notifications and removes orphaned files. It is protected by a shared secret compared in constant time.
- **Transactional email.** An Edge Function sends invitations through Supabase Auth, with custom HTML templates and support for a custom SMTP server.
- **Security headers**, including a Content Security Policy.
- **Shared domain constants** between the web app and the Edge Functions.

## Structure

```
apps/web/src/modules/          one folder per feature
apps/web/src/core/             auth, offline, PWA, layout, shared UI
supabase/migrations/           database schema, policies and functions
supabase/functions/            Edge Functions
supabase/functions/_shared/    domain constants used by both sides
supabase/templates/            email templates
supabase/tests/database/       pgTAP tests
```

## Run locally

Requires Node.js 22 and Docker (for the local Supabase stack).

```bash
npm install
npx supabase start
npx supabase db reset       # applies all migrations
npx supabase test db        # runs the database tests
```

Copy `apps/web/.env.example` to `apps/web/.env.local` and `supabase/functions/.env.example` to `supabase/functions/.env`, then fill in your own values. `npx supabase status` prints the local URL and publishable key. Neither env file is committed.

```bash
npm run functions:serve     # Edge Functions
npm run dev                 # http://localhost:5173
```

To send real emails, connect your own email provider (SMTP) in the Supabase dashboard. In local development, emails are not sent; you can view them in Mailpit, a test inbox included with Supabase.

On first run, the sign-in screen offers a one-time owner setup, protected by the `SETUP_CODE` you set in `supabase/functions/.env`.

## Known limits

- The interface is in Hebrew only.
- On iPhone, push notifications need iOS 16.4 or later and the app added to the Home Screen.
