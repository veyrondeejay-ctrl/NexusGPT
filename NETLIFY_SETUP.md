# Nexus Trader on Netlify

This repository is the source for the live Nexus Trader site. Future site updates go to this repository.

1. In Netlify, choose **Add new project → Import from Git** and select `veyrondeejay-ctrl/NexusGPT`. The root `netlify.toml` supplies the build command, publish directory, and Functions directory.
2. In **Site configuration → Environment variables**, set a new `ADMIN_PIN` and a long random `NEXUS_SESSION_SECRET`. Add the AI keys you use: `GROQ_API_KEY`, `GEMINI_API_KEY`, and `OPENROUTER_API_KEY` or `AI_GATEWAY_API_KEY` for Jev. Optional owner notifications use `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RESEND_API_KEY`, and `OWNER_EMAIL`. Never commit credentials.
3. Trigger a deploy and check `/api/version`. Register your exact Netlify URL with a trailing slash in the Deriv developer dashboard if using OAuth.

The GitHub source contains no built-in provider credentials. Existing credentials from earlier source copies should be rotated before any repository is made public. The app and simulator load without integrations; AI and broker features require their respective configuration.
