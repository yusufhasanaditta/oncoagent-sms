# OncoAgent SMS

**Cancer care follow-up that works on any phone.** An AppQuest 2.0 entry by
**Datour X** (Community & Industry track) — Yusuf Hasan Aditta (lead),
Shahriyar Mahmoud, Rujlan Safat Dihan, Lathfan Ibne Eusuf Lipto.

After a cancer patient leaves the hospital, OncoAgent SMS keeps the care plan
alive through SMS and USSD — appointment/medicine reminders, symptom
check-ins, and red-flag alerts to the care team — on the phone the patient
already has. No smartphone, no internet, no app. The system never diagnoses
or changes treatment: **AI proposes, the doctor decides.**

## What it does

1. **Enrolment** — staff enrol a patient on the web dashboard; a welcome SMS
   (with STOP instructions) is sent and the subscription is registered.
2. **Reminders** — appointment and medicine reminders in Bangla by SMS.
3. **Symptom check-ins** — "আজ আপনার জ্বর আছে কি? 1 = হ্যাঁ, 2 = না" — replies
   are parsed and logged to the patient timeline.
4. **Red-flag escalation** — fever / bleeding / severe pain replies instantly
   create a dashboard alert, SMS the on-duty care team, and reassure the
   patient that a callback is coming.
5. **USSD self-service** — menu for next appointment, report status, today's
   medicine, and request-a-callback.
6. **STOP / START** — keyword opt-out/opt-in ends or resumes the subscription
   immediately, with confirmation SMS.

## Architecture

```
Patient phone ⇄ Applink (SMS / USSD / Subscription) ⇄ OncoAgent API (Node.js)
                                                              ⇅
Care team phone ← alert SMS                    Dashboard (web) + JSON store
```

- `server.js` — zero-dependency Node.js HTTP server: dashboard, REST API,
  inbound SMS webhook, USSD session endpoint, red-flag rules.
- `lib/applink.js` — Applink integration layer (SMS send, subscription
  opt-in/out, USSD push). Real API calls when credentials are configured;
  otherwise a clearly-labelled **mock mode** that logs every message to the
  dashboard message log so the demo works without an SP account.
- `lib/store.js` — JSON-file store seeded with 3 clearly fictional
  (synthetic) patients.
- `public/index.html` — single-page care-team dashboard: enrolment, patient
  list with timelines, alert queue, message log, inbound-SMS simulator.

## How Applink APIs map to the flows

| Flow | Applink API | Code |
|---|---|---|
| Welcome / reminder / check-in / alert SMS | SMS send | `applink.sendSms()` |
| Patient replies (1/2, keywords, STOP) | SMS receive (webhook) | `POST /webhooks/sms` |
| Opt-in / opt-out lifecycle | Subscription | `applink.subscription()` |
| Self-service menu | USSD session | `POST /ussd` (menu, appointment, report, medicine, callback) |
| Outbound USSD push | USSD | `applink.sendUssd()` |

Payloads follow the Applink JSON shape (`applicationId`, `password`,
`destinationAddresses`, `message`, Bangla-safe encoding `440`). Inbound
webhook accepts Applink-style fields (`sourceAddress`, `message`) or plain
`{from, text}`.

## Run it

Requires Node.js 18+ (uses built-in `fetch`). No dependencies to install.

```bash
node server.js
# → http://localhost:3000  (mock mode until Applink credentials are set)
```

Try the demo: open the dashboard → "Send symptom check-in" on a seed
patient → in *Simulate inbound SMS*, reply `1` from that patient's phone →
watch the red-flag alert, care-team SMS and reassurance SMS appear in the
message log. Reply `STOP` to unsubscribe. USSD: `curl -X POST localhost:3000/ussd -H 'Content-Type: application/json' -d '{"phone":"+8801700000001","input":""}'`

### Environment variables

Copy `.env.example` and export the values (the app reads `process.env`
directly; it does not load `.env` files itself):

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default 3000) |
| `APPLINK_APP_ID` | Applink application ID (from SP account) |
| `APPLINK_PASSWORD` | Applink application password |
| `APPLINK_SMS_URL` | Applink SMS send endpoint |
| `APPLINK_USSD_URL` | Applink USSD endpoint |
| `APPLINK_SUBSCRIPTION_URL` | Applink subscription endpoint |
| `APPLINK_SOURCE_ADDRESS` | Sender ID / short code |
| `CARE_TEAM_PHONE` | Number that receives red-flag alert SMS |
| `DATA_FILE` / `STORE=memory` | Store location / ephemeral mode |

When `APPLINK_APP_ID`, `APPLINK_PASSWORD` and `APPLINK_SMS_URL` are all set,
the app switches from mock mode to live Applink calls automatically and the
dashboard badge changes to **APPLINK LIVE**. Credentials must only ever live
in environment variables — never in code or the repo.

## API summary

- `GET /` — dashboard · `GET /api/state` — patients, alerts, messages, mode
- `POST /api/patients` — enrol `{name, phone, nextAppointment, medicine, reportStatus}`
- `POST /api/patients/:id/reminder` · `POST /api/patients/:id/checkin`
- `POST /api/alerts/:id/ack`
- `POST /webhooks/sms` — inbound SMS `{from, text}` (Applink fields accepted)
- `POST /ussd` — `{phone, input}` → menu text JSON (`?format=text` for CON/END)

## Disclosure

The OncoAgent concept (agentic decision support for oncologists) was
developed earlier by Datour X for other competitions. The SMS/USSD product,
this codebase and the Applink integration were built during AppQuest 2.0.
All demo patients are synthetic and clearly fictional; no real patient data
is used. AI tools assisted with drafting and development, as disclosed here
per competition rules.
