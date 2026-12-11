# Nudgr v1.0.0 — consumer release candidate

Converted from the supplied v0.5.2 study source. The original upload and live study infrastructure are unchanged. This is a source release with the unpackable browser extension and a separate Worker, not a deployed or Chrome Web Store-approved update.

## Contents
- `extension/`: Chrome Manifest V3 extension (load this folder, not the project root).
- `server/worker.js`: the original Gemini prompt, action validation, model selection/fallback, and a new non-study API boundary.
- `server/wrangler.toml`: separate Worker configuration; no D1 or research data binding.
- `tests/`: local automated tests using mocked Chrome APIs and Gemini. The optional Chromium UI smoke script is provided for further testing.
- `set-endpoint.py`: update the extension endpoint and matching manifest host permission after deployment.

## Changes from v0.5.2
- No invitation code, AI/control days, study deadline, five-task threshold, or research event uploads.
- Automatic nudges for everyone, once onboarding is completed and nudges are enabled.
- Settings slider 1–10 daily opportunities; defaults to 5 between 10:00 and 20:00 local time. Same-day start/end times configurable; at least 10 minutes per block. One random target in the first half of each block, with a later eligible delivery and bounded spaced retries if necessary. Only delivered automatic nudges consume the daily cap. Changing settings does not reset today's delivery history. Manual developer tests are not counted against the cap.
- One unfinished task is enough. Priority-weighted selection favors higher priorities and avoids the most recently nudged task when alternatives exist. Repeat nudges are allowed in later blocks. No nudges when locked, paused, no tasks remain, an alert is pending, or a session is active.
- Unfinished tasks carry over across local calendar days. Task text and priority can be edited using the pencil button; editing cancels any prepared nudge or active session for that task so stale AI content is not used.
- Finished marks complete; Made progress saves a local timestamp and keeps the task unfinished; Didn't start keeps the task unfinished. Existing 30-minute check-in and 60-minute expiry retained. Automatic nudges can be paused without terminating a current session.
- Existing workspace/action types retained (link, practice question, generated content, reflection, simple action), including local reflection answers with 24-hour expiration and hourly cleanup when Chrome is running.
- Upgrading in place removes legacy enrollment tokens and event queues from local extension storage, cancels old study sessions/alarms, preserves tasks still present, and reopens those previously crossed off as Made progress. Previously reset/deleted tasks cannot be recovered. A fresh unpacked install has its own storage and does not migrate the Web Store installation.
- Existing developer mode remains for quick local testing. No private reviewer credentials, study SQL, or participant data included.

## 1. Deploy the separate consumer Worker
Do not edit or redeploy `nudgr-api` (the study Worker). Do not bind the study D1 database.

From this project directory, use a current Wrangler CLI (4.36+), with Node.js installed:

```sh
cd server
npx wrangler@latest login
npx wrangler@latest deploy
npx wrangler@latest secret put GEMINI_API_KEY
```

At the secret prompt enter your Gemini key yourself, preferably from a separate Google Cloud project/key dedicated to consumer testing. Never paste the key into the extension or source files. The first deploy may return 503 for generation until the secret is configured. The expected new URL is `https://nudgr-consumer.sgunda917.workers.dev` (derived from the supplied study URL; confirm Wrangler's actual deployment URL). The Worker has a `/health` endpoint and a POST `/generate` endpoint. If your account already uses the configured rate-limit namespace IDs, choose unused IDs before deployment. See https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/ for configuration. If the existing model identifiers are not available in your Gemini project, set `GEMINI_MODEL` and `GEMINI_FALLBACK_MODEL` as Worker variables to models confirmed compatible with the Interactions API and verify using a real request. The original identifiers and request format are preserved; live Gemini access has not been tested here.

Example health and generation checks (use your actual deployment hostname):

```sh
curl https://nudgr-consumer.sgunda917.workers.dev/health
curl -X POST https://nudgr-consumer.sgunda917.workers.dev/generate \
  -H 'Content-Type: application/json' \
  -d '{"task":"Write a short thank-you email","generationAttempt":1}'
```

A successful generation returns `action` and `modelUsed`. No credentials are required in the consumer client. The Worker rejects malformed/oversized input and fails closed if the key or rate-limit bindings are missing.

**Cost and abuse:** This is a no-account pilot endpoint, not authenticated. Per-IP (10/min) and service-per-location (100/min) Cloudflare rate limiting are approximate, not global hard caps or protection against distributed abuse. Origin checks or a secret embedded in Chrome would not provide real authentication. Before making the extension publicly available, configure provider-side usage limits, monitor usage, use a restricted/dedicated API project, and add a strict global quota and/or authenticated access if appropriate. Do not rely solely on billing alerts to stop spending. The existing study deployment remains untouched. Rate limits may affect users sharing a network.

## 2. Load the extension
From the project root, if Wrangler reports a different hostname:

```sh
python3 set-endpoint.py https://YOUR-ACTUAL-CONSUMER-WORKER.workers.dev/generate
```

1. In Chrome, open `chrome://extensions`.
2. Turn on Developer mode (Chrome's top-right switch).
3. Choose **Load unpacked**, select `extension/`. Pin Nudgr to the toolbar. Keep the study extension disabled during testing to avoid duplicate notifications.
4. Complete the setup screens, allow Chrome/OS notifications, and add a task. Open Nudgr Settings with the gear icon. Set your daily slider and hours; save.
5. For immediate live testing: enable Nudgr's **Developer mode** in its Settings (different from Chrome Developer mode), save, then click **Test nudge** in the popup. Click Start on the notification and inspect the first step. Open popup or Test Follow-up, choose Made progress and confirm the task stays unfinished; test Finished too. Turn Nudgr developer mode off for real scheduling.
6. Test on your actual Mac/Windows OS because notification behavior depends on OS permissions and browser availability.

## 3. Before Chrome Web Store submission
- Verify the deployed endpoint and live generation (all five action types), real notification buttons and window/follow-up flow, slider persistence, schedule changes, pause, day rollover, and upgrade from the installed study version. Unpacked testing may use a different extension ID.
- Update the existing public privacy policy and store listing to reflect consumer use: selected task text goes to the Worker and Gemini for generation; local tasks/preferences and temporary reflection answers; no study event collection. Explain provider processing/retention and infrastructure logs accurately, including IP processing for rate limiting. Do not claim no provider retention without checking configuration. Review Gemini terms and Chrome Web Store disclosures. Add the confirmed updated privacy-policy link to onboarding if desired.
- Set an appropriate provider quota/abuse prevention strategy. The current endpoint must not be considered secured for unrestricted public use.
- ZIP the **contents** of `extension/`, not the entire project. The ZIP supplied separately contains only those extension files; regenerate after changing endpoint. If submitting an update to the existing listing, use its established store identity. The study endpoint may still be needed for historical records.

## Local verification
Run from the project root (Node 22 used):

```sh
node tests/test_consumer.cjs
node tests/test_worker.cjs
```

These pass locally: 12 consumer behavior test groups, plus Worker tests for route removal, missing configuration, rate limits, malformed inputs, primary/fallback model selection, and rejection of an unsafe generated URL. JavaScript syntax and manifest structure also checked. They are simulated tests, not a live Gemini or Cloudflare deployment. A Chromium UI smoke attempt in this environment did not complete; live browser testing remains necessary. `tests/browser_smoke.py` is an optional additional test (requires Python Playwright and a Chromium build that permits unpacked extensions; set CHROMIUM as needed).
