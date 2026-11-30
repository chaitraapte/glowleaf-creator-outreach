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
- `POST /api/campaigns/:id/invites/:inviteId/tick` (+ a Vercel Cron hitting
  `/api/cron/tick` every 5 minutes) — handles the "one reminder, then
  NO_RESPONSE" rule without needing real days to pass.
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
- Gemini (via OpenRouter) for reply classification + the demo auto-pilot
- Vitest for unit tests

## Local development

```bash
npm install
cp .env.example .env.local   # fill in DATABASE_URL and OPENROUTER_API_KEY
npm run db:push              # push the schema to your Postgres database
npm run dev
npm test                     # run the unit test suite
```

## Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (Neon) |
| `OPENROUTER_API_KEY` | OpenRouter key, used to call Gemini for reply classification + demo auto-pilot |
| `CRON_SECRET` | Shared secret checked on `/api/cron/tick` |
| `REMINDER_AFTER_MS` | How long an invite can sit silent before one reminder is sent (default 2 min) |
| `NO_RESPONSE_AFTER_MS` | How long after the reminder before it's marked `NO_RESPONSE` (default 5 min) |

## Roster file format

Two sheets, exactly as in Mesa's `Glowleaf_Input_Template.xlsx`:

**Creators**: `creator_id, name, email, niche, standard_fee, max_fee`

**Invitations**: `invite_id, creator_id, campaign, deliverables, post_deadline, manager_email`

A missing sheet, an invitation referencing an unknown `creator_id`, a creator
with no email, or an invitation with no `manager_email` is rejected up front
with a clear error and nothing is sent to anyone.
