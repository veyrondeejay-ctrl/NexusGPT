# Netlify setup for this upload

1. Extract this ZIP and upload its contents into a private GitHub repository. The repository root must contain `netlify.toml`.
2. In Netlify, import that GitHub repository. The build command, publish directory, and Functions directory are in `netlify.toml`.
3. In Netlify Site configuration → Environment variables, set `ADMIN_PIN` to your own new PIN and `NEXUS_SESSION_SECRET` to a long random secret. Set the AI keys you use: `GROQ_API_KEY`, `GEMINI_API_KEY`, and the Jev provider key (`OPENROUTER_API_KEY` or `AI_GATEWAY_API_KEY`). Optional owner notifications use `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RESEND_API_KEY`, and `OWNER_EMAIL`. Configure any Capital.com or Bybit integration credentials through the app settings as documented in README. Never commit credentials.
4. Trigger a Netlify deploy and open `/api/version`. For Deriv OAuth, register the exact Netlify URL with its trailing slash in the Deriv developer dashboard.

The ZIP replaces server-only built-in credentials with an empty fallback. Netlify requires its own environment variables for those services; the site and simulator still load before integrations are configured. Rotate any keys previously copied into source files or older ZIPs before making a repository public.
