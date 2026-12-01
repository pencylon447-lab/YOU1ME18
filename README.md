# YOU&ME ❤️

A private, two-person messenger starter built with Next.js and Supabase. It includes a responsive chat interface, email/password authentication, a database-enforced two-address allowlist, realtime updates, message expiry rules, and a global end-session action.

## Important privacy limitation

This application is not end-to-end encrypted. Supabase and project administrators can access database contents while stored. A message's sender view expires after 60 seconds; the receiver's view expires 120 seconds after it is marked read. Physical cleanup runs on the database schedule. Screenshots, copied text, notifications, and external backups can preserve information outside the application's control. Do not treat disappearing messages as a guarantee that a recipient cannot retain a copy.

## Setup

1. Create a Supabase project.
2. In **Authentication → Providers → Email**, enable email/password sign-in. Keep email confirmation enabled.
3. Run [`supabase/schema.sql`](supabase/schema.sql) in the Supabase SQL Editor.
4. In **Authentication → URL Configuration**, set the Site URL and allowed redirect URLs for your Vercel deployment and local `http://localhost:3000`.
5. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from Supabase **Project Settings → API**. Never put a `service_role` key in the browser or commit credentials.
6. Install and run: `npm install && npm run dev`.
7. Both invited people create accounts using `pencylon447@gmail.com` and `rehanv447@gmail.com`, confirm their email, then sign in. The shared session becomes active when both have been present within the last 90 seconds.
8. For physical expiry cleanup, enable `pg_cron` under **Database → Extensions**, then run once in SQL Editor:

   ```sql
   select cron.schedule('you-me-expired-message-cleanup', '* * * * *', 'select public.delete_expired_messages()');
   ```

   Confirm the schedule in the `cron.job` table. The app hides expired copies immediately, and the scheduled task physically deletes a message once both user-specific expiration times have passed.

## Deployment

Deploy the repository to Vercel using the Next.js preset. Add the two `NEXT_PUBLIC_SUPABASE_*` environment variables to the Vercel project for Preview and Production, deploy, then add the production URL to Supabase Auth's allowed redirect URLs. Never use a Supabase `service_role` key in client-side environment variables.

## Session behavior

The **End session** control calls a database function that atomically deletes all message rows, clears presence, and marks the shared session inactive. The other connected browser receives the Realtime change and signs out. Both people must sign in again to reopen the shared conversation. Closing a tab is not the same as explicitly ending the shared session.

## Stack

- Next.js App Router, React, TypeScript
- Supabase Auth, PostgreSQL, Row Level Security, RPC functions and Realtime
- Vercel deployment
