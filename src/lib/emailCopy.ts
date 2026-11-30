// Deterministic, template-based email copy for every system-sent message.
// Kept non-LLM so outbound emails are fast, reliable, and exactly reproducible -
// the only LLM calls in the pipeline are classifying creator replies and,
// optionally, generating simulated creator replies for the demo auto-pilot.

export type InviteContext = {
  inviteId: string;
  creatorName: string;
  campaign: string;
  deliverables: string;
  postDeadline: string;
};

function subjectFor(inviteId: string, suffix: string): string {
  return `[${inviteId}] ${suffix}`;
}

export function initialOfferEmail(ctx: InviteContext, standardFee: number) {
  return {
    subject: subjectFor(ctx.inviteId, `Collaboration invite - ${ctx.campaign}`),
    body: `Hi ${ctx.creatorName},

We'd love to have you as part of our "${ctx.campaign}" campaign for Glowleaf Skincare.

Deliverables: ${ctx.deliverables}
Posting deadline: ${ctx.postDeadline}
Fee: INR ${standardFee}

Let us know if you're in, and feel free to reply with any questions.

Best,
Glowleaf Creator Partnerships (ref ${ctx.inviteId})`,
  };
}

export function reminderEmail(ctx: InviteContext) {
  return {
    subject: subjectFor(ctx.inviteId, `Just checking in - ${ctx.campaign}`),
    body: `Hi ${ctx.creatorName},

Just following up on our invite for "${ctx.campaign}" (ref ${ctx.inviteId}). Let us know if you're interested - happy to answer any questions.

Best,
Glowleaf Creator Partnerships`,
  };
}

export function counterOfferEmail(ctx: InviteContext, maxFee: number) {
  return {
    subject: subjectFor(ctx.inviteId, `Re: Collaboration invite - ${ctx.campaign}`),
    body: `Hi ${ctx.creatorName},

Thanks for getting back to us. The most we're able to offer for this campaign is INR ${maxFee}, all in. Let us know if that works for you.

Best,
Glowleaf Creator Partnerships (ref ${ctx.inviteId})`,
  };
}

export function clarificationEmail(ctx: InviteContext) {
  return {
    subject: subjectFor(ctx.inviteId, `Quick question - ${ctx.campaign}`),
    body: `Hi ${ctx.creatorName},

We want to make sure we've understood you correctly - could you confirm whether you're happy to go ahead with "${ctx.campaign}" at the fee we discussed, or let us know what you'd like to change?

Best,
Glowleaf Creator Partnerships (ref ${ctx.inviteId})`,
  };
}

export function confirmationEmail(ctx: InviteContext, fee: number) {
  return {
    subject: subjectFor(ctx.inviteId, `You're confirmed - ${ctx.campaign}`),
    body: `Hi ${ctx.creatorName},

You're confirmed for "${ctx.campaign}" at INR ${fee}.

Deliverables: ${ctx.deliverables}
Posting deadline: ${ctx.postDeadline}

We'll be in touch with next steps. Thanks for partnering with us!

Best,
Glowleaf Creator Partnerships (ref ${ctx.inviteId})`,
  };
}

export function declineEmail(ctx: InviteContext) {
  return {
    subject: subjectFor(ctx.inviteId, `Re: Collaboration invite - ${ctx.campaign}`),
    body: `Hi ${ctx.creatorName},

Thanks so much for the conversation - we're not able to make this one work, but we'd love to stay in touch for future campaigns.

Best,
Glowleaf Creator Partnerships (ref ${ctx.inviteId})`,
  };
}

export function escalationEmail(ctx: InviteContext, detail: string) {
  return {
    subject: `ESCALATION [${ctx.inviteId}]`,
    body: `This invite needs your decision.

Invite: ${ctx.inviteId}
Creator: ${ctx.creatorName}
Campaign: ${ctx.campaign}

The creator has asked for something outside the brief: ${detail}

No commitment has been made to the creator. Let us know how you'd like to proceed.`,
  };
}

export function summaryEmailSubject() {
  return "Creator outreach summary";
}

export function summaryEmailBody(
  lines: Array<{ inviteId: string; status: string; fee: number | null }>
) {
  const body = lines
    .map((l) => `${l.inviteId} | ${l.status} | ${l.fee !== null ? l.fee : "-"}`)
    .join("\n");
  return `Here is the status of every invitation in this campaign:\n\n${body}`;
}
