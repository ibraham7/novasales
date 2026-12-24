# Calling service (calls over WhatsApp)

One hidden WhatsApp Web session on the server. The employee presses «اتصال» in the site and talks from the browser; the customer
sees a normal WhatsApp voice call from the company's number. One call at a time. Nothing said in a call is stored.

    employee's page  ⇄  wss://sales.novanoai.online/call-line  ⇄  this service (Chromium + virtual sound cards)  ⇄  WhatsApp

- The app signs a one-minute, single-use permission for each call (`CALL_LINE_SECRET`); the service reports results to `/api/public/call-line`.
- Only organizations in `CALL_LINE_ORGS` (app) and numbers in `CALL_LINE_NUMBERS` (app and service) can be used. Empty = nobody, `*` = every number.
- Install or update: `bash tools/call-line/install.sh <organization id> <numbers>`, then redeploy the app so it reads its new settings.
- State: `curl -s http://127.0.0.1:18095`. Logs, and the QR when logged out: `cd /opt/call-line && docker compose logs --tail 60`.
- Turn calling off: remove `CALL_LINE_ORGS` from the app's `.env` and redeploy; `cd /opt/call-line && docker compose down`.
- Test without WhatsApp: build the image, then
  `docker run --rm --init --shm-size 256m -v "$PWD/test:/line/test:ro" <image> node test/e2e.mjs`.

WhatsApp does not offer this officially: the number can be restricted by WhatsApp, so use it for normal, moderate calling only.
