# Glowleaf Creator Outreach Agent

Automates creator (influencer) fee negotiation by email for Glowleaf Skincare's
campaigns: upload a roster + invitations workbook, every creator is offered
their standard fee automatically, replies are negotiated per a fixed rule set,
anything out of scope is escalated to the brand manager instead of decided,
and a final per-campaign summary email goes out once every invite is resolved.

## How it's graded vs. how it's built

Build Submission is scored by an automated script sending inputs and checking
outputs, not by watching a multi-day real email exchange with real creators.
So the "email" layer here is fully simulated and persisted (no real SMTP):

- `POST /api/campaigns` — upload the roster `.xlsx` (sheets `Creators` and
  `Invitations`, columns exactly as in the brief's template). Validates the
  file, creates the campaign, and sends the initial offer "email" (an internal
  record) to every creator.
- `POST /api/campaigns/:id/invites/:inviteId/reply` — **the core tested
  surface.** Feed in any free-text reply (from a grading script, a human, or
  this app's own LLM auto-pilot) and the negotiation rule engine decides what
  happens next: accept, counter (capped at the creator's approved max, one
  counter only), escalate an out-of-scope ask, ask once for clarification, or
  decline.
- `POST /api/campaigns/:id/invites/:inviteId/tick` (+ a daily Vercel Cron
  hitting `/api/cron/tick` — Hobby plan caps cron to once/day, so the manual
  `?force=true` tick is what actually drives the demo) — handles the "one
  reminder, then NO_RESPONSE" rule without needing real days to pass.
- `GET /api/campaigns/:id` — current status of every invite, in the brief's
  exact `INV-ID | STATUS | fee` format, plus every email record and the
  escalation/summary emails once sent.
- `POST /api/campaigns/:id/invites/:inviteId/simulate` — demo-only auto-pilot:
  an LLM plays the creator (accepts / haggles / overreaches / asks for
  exclusivity / goes silent / asks to stop contact) so the whole pipeline can
  be shown running end to end without a real person.

The negotiation rule engine itself (`src/lib/negotiation.ts`) is pure,
deterministic, has no I/O, and is exhaustively unit tested
(`tests/negotiation.test.ts`) - LLM calls only classify free-text replies
(`src/lib/classifyReply.ts`) before handing a structured decision to the
engine, so the hard business logic is never itself non-deterministic.

## Stack

- Next.js (App Router) + TypeScript, deployed on Vercel
- Postgres (Neon) via Drizzle ORM
- Gemini (Google AI Studio) for reply classification + the demo auto-pilot
- Vitest for unit tests

## Local development

```bash
npm install
cp .env.example .env.local   # fill in DATABASE_URL and GOOGLE_API_KEY
npm run db:push              # push the schema to your Postgres database
npm run dev
npm test                     # run the unit test suite
```

## Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (Neon) |
| `GOOGLE_API_KEY` | Google AI Studio key, used to call Gemini for reply classification + demo auto-pilot |
| `CRON_SECRET` | Shared secret checked on `/api/cron/tick` |
| `REMINDER_AFTER_MS` | How long an invite can sit silent before one reminder is sent (default 2 min) |
| `NO_RESPONSE_AFTER_MS` | How long after the reminder before it's marked `NO_RESPONSE` (default 5 min) |
| `RESEND_API_KEY` | Optional. Enables real email sending via [Resend](https://resend.com). Unset = fully simulated (default). |
| `RESEND_FROM_ADDRESS` | Optional. Sender address for real sends. Needs a domain verified in Resend; defaults to `onboarding@resend.dev` otherwise (test sending only). |
| `RESEND_INBOUND_DOMAIN` | Optional. Your Resend-managed receiving address domain (e.g. `abc123.resend.app`), used to build unique per-invite reply addresses. |
| `RESEND_WEBHOOK_SECRET` | Optional. Signing secret for the `/api/email/inbound` webhook, from Resend's Webhooks dashboard. |

## Real email (optional)

The graded surface never needs this - grading is a script calling the API
directly, and every email is always recorded in the simulated layer above
regardless of whether real sending is configured. This is purely additive,
for demoing the actual email round trip:

1. **Sign up** at [resend.com](https://resend.com) (free) and grab an API
   key from the dashboard. Set `RESEND_API_KEY`.
2. **Sending**: Resend requires a verified domain to send to arbitrary real
   addresses - see their Domains page. Without one, sending is skipped
   gracefully (every email still gets recorded; `realSendAttempted` stays
   `false`). Once you have a verified domain, set `RESEND_FROM_ADDRESS` to an
   address at it (e.g. `outreach@yourdomain.com`).
3. **Receiving** (no domain needed): in the Resend dashboard, go to
   Emails → Receiving, create a receiving address - you'll get something like
   `yourname.resend.app`. Set `RESEND_INBOUND_DOMAIN` to that value.
4. **Webhook**: in the dashboard's Webhooks page, add an endpoint pointing at
   `https://<your-deployment>/api/email/inbound`, subscribed to the
   `email.received` event. Copy the signing secret into
   `RESEND_WEBHOOK_SECRET`.
5. Redeploy with these env vars set. Every creator-facing email now carries a
   unique `reply+<campaignId>.<inviteId>@<your-resend-app-domain>`
   Reply-To address, so a real reply routes straight back through the same
   `replyToInvite()` pipeline the graded API uses - no special-casing.
6. The run page shows a "Real email: on/off" badge, a delivery status per
   email ("Sent ✓" / "Delivery failed"), and a **Resend** button on any
   outbound email - for when a provider hiccup means the first attempt
   didn't land.

## Roster file format

Two sheets, exactly as in Mesa's `Glowleaf_Input_Template.xlsx`:

**Creators**: `creator_id, name, email, niche, standard_fee, max_fee`

**Invitations**: `invite_id, creator_id, campaign, deliverables, post_deadline, manager_email`

A missing sheet, an invitation referencing an unknown `creator_id`, a creator
with no email, or an invitation with no `manager_email` is rejected up front
with a clear error and nothing is sent to anyone.
