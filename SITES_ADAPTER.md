# Nexus Sites adapter

Source: `veyrondeejay-ctrl/veyron`, branch `main`, commit `5c8c4d3cd6c32f7a2bd21e80aac0bba712bad1fb` (28 September 2026).

The Sites worker serves the repo's original public pages and assets. It forwards `/api/*` to the existing Nexus Netlify backend at `https://nexustraderbyprompt.netlify.app`, preserving Nexus's account records, PIN vaults, broker sessions, and server-side API credentials. It forwards only `nexus_` cookies, so Sites access cookies never go upstream.

To build after copying these adapter files into a checkout of the source repo: `node scripts/build-sites.mjs`. The generated `dist/server/index.js` contains public assets and the gateway, but no API source or built-in credential values.

For a later Git update, sync the new repo revision into the same Sites project, retain `.openai/hosting.json` and this adapter, check any new public files or API cookie names, rebuild, and publish a new version. If the Netlify hostname changes, update `UPSTREAM` in `worker/index.js`.

This sync includes the new Binary and Capital artwork and public news interface. The new `/api/news` route remains served by the Netlify backend; its scheduled refresh function also runs there. Availability on Sites depends on that backend deploying the matching Git revision.

The gateway and static routes have local checks. The live upstream and browser login flow have not been verified in this environment. Deriv OAuth also requires registering the new Sites URL as a redirect with the Deriv app before OAuth login can work there.
