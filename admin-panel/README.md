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
