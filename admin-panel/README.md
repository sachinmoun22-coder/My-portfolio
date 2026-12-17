# Admin Panel

React (Vite) + Tailwind + Supabase admin and public portfolio preview.

## Setup
1. Copy `.env.example` to `.env` and fill Supabase URL, anon key and `VITE_ADMIN_EMAIL`.
2. Run `supabase-setup.sql` and `supabase-blog-setup.sql` in the Supabase SQL Editor (tables, RLS policies, grants, storage bucket).
3. `npm install`
4. `npm run dev`

## Supabase
Email/Password Auth. Tables: `projects`, `services`, `messages`, `site_content`, `profiles`, `blog_posts`. Storage bucket: `portfolio`.

## AI assistant (blog editor)
The blog editor's AI buttons call the `ai-generate` Supabase Edge Function.

1. Deploy: `supabase functions deploy ai-generate` (JWT verification stays on via `supabase/config.toml`).
2. Set secrets in Supabase → Edge Functions → Secrets:
   - `AI_PROVIDER` — `openai` (default), `groq`, `openrouter`, `gemini` or `anthropic`
   - `AI_API_KEY` — provider API key
   - `AI_MODEL` — optional model override (defaults per provider)
   - `ADMIN_EMAIL` — only this account may call the function
3. Optionally set `SITE_URL` for the OpenRouter referer header.

Never put AI keys in `.env` / `VITE_*` variables — they are public in the browser.

## Auto Blog (automatic publishing)
The Auto Blog page queues topics and lets the `auto-blog` Edge Function publish AI-written posts on a schedule.

1. Run `supabase-auto-blog-setup.sql` in the Supabase SQL Editor (after the blog setup). It creates the tables, the Vault secrets and the `auto-blog-check` cron job.
2. Read the generated scheduler secret and set it as `AUTO_BLOG_SECRET`:
   ```sql
   select decrypted_secret from vault.decrypted_secrets where name = 'auto_blog_secret';
   ```
3. Link and deploy the function (config sets `verify_jwt = false` so pg_cron can call it):
   ```bash
   npx supabase link --project-ref qiwplbvrbhvgojtcckug
   npx supabase functions deploy auto-blog
   ```
4. Set the Edge Function secrets (reuse the same AI secrets as the editor):
   ```bash
   npx supabase secrets set \
     AI_PROVIDER=openai AI_API_KEY=<your-key> AI_MODEL=<optional-model> \
     ADMIN_EMAIL=<your-admin-email> AUTO_BLOG_SECRET=<value-from-step-2> \
     SITE_URL=https://sachin-moun.vercel.app
   ```
5. Open **Admin → Auto Blog**, queue a topic and use **Run now** to test. You can also trigger the scheduler manually in SQL:
   ```sql
   select public.run_auto_blog_if_due();
   ```

## Blogger setup
The blog editor can post to Blogger through the `blogger-publish` Supabase Edge Function.

1. Run your Blogger SQL update (you said you already created the columns/tables) so `blog_posts` has the Blogger fields.
2. Set these Edge Function secrets in Supabase (no real values in code/.env):
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REFRESH_TOKEN`
   - `BLOGGER_BLOG_ID`
   - `SITE_URL` (example: `https://sachin-moun.vercel.app`)
   - `ADMIN_EMAIL` (same admin-only check as other functions)
3. Deploy/paste the function `supabase/functions/blogger-publish/index.ts` in Supabase dashboard. `verify_jwt = false` is set in `supabase/config.toml` (function khud token verify karti hai), isse gateway ka generic 401 nahi aayega.
4. In Admin → Settings, use **Blogger connection → Test connection** to confirm the blog name/URL.
5. In the blog editor, save the post once (this also saves `content_html`), then use the **Blogger** card to post/update.

Notes: the function never logs or returns secrets. If Google returns `invalid_grant`, create a new refresh token and update `GOOGLE_REFRESH_TOKEN`.
