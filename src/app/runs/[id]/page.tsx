"use client";

import { use, useCallback, useEffect, useState } from "react";

type EmailRow = {
  id: number;
  inviteId: string | null;
  role: "system_to_creator" | "creator_to_system" | "system_to_manager";
  toAddress: string;
  subject: string;
  body: string;
  createdAt: string;
  realSendAttempted: boolean;
  realSendOk: boolean | null;
  realSendError: string | null;
};

type InviteRow = {
  inviteId: string;
  creatorId: string;
  campaignName: string | null;
  status: string;
  confirmedFee: number | null;
  counterSent: boolean;
  clarificationAsked: boolean;
  reminderSent: boolean;
  optedOut: boolean;
};

type Summary = {
  ok: true;
  realEmailEnabled: boolean;
  gmailEnabled: boolean;
  campaign: { id: string; status: string; fileName: string | null };
  invites: InviteRow[];
  emails: EmailRow[];
  lines: { inviteId: string; status: string; fee: number | null }[];
};

const TERMINAL = new Set(["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"]);

const STATUS_ORDER = [
  "AWAITING_REPLY",
  "AWAITING_CLARIFICATION",
  "CONFIRMED",
  "DECLINED",
  "NO_RESPONSE",
  "ESCALATED",
] as const;

const STATUS_LABEL: Record<string, string> = {
  AWAITING_REPLY: "Awaiting reply",
  AWAITING_CLARIFICATION: "Awaiting clarification",
  CONFIRMED: "Confirmed",
  DECLINED: "Declined",
  NO_RESPONSE: "No response",
  ESCALATED: "Escalated",
};

function statusColor(status: string) {
  switch (status) {
    case "CONFIRMED":
      return "bg-brand-tint text-brand-dark";
    case "DECLINED":
      return "bg-neutral-200 text-neutral-700";
    case "NO_RESPONSE":
      return "bg-yellow-100 text-yellow-800";
    case "ESCALATED":
      return "bg-accent-tint text-accent";
    default:
      return "bg-blue-50 text-blue-700";
  }
}

export default function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyInvite, setBusyInvite] = useState<string | null>(null);
  const [resendingEmailId, setResendingEmailId] = useState<number | null>(null);
  const [pollingGmail, setPollingGmail] = useState(false);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/campaigns/${id}`, { cache: "no-store" });
    const json = await res.json();
    if (!json.ok) {
      setError(json.error ?? "Failed to load");
      return;
    }
    setData(json);
  }, [id]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function sendReply(inviteId: string) {
    const text = replyDrafts[inviteId];
    if (!text || !text.trim()) return;
    setBusyInvite(inviteId);
    await fetch(`/api/campaigns/${id}/invites/${inviteId}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    setReplyDrafts((d) => ({ ...d, [inviteId]: "" }));
    await refresh();
    setBusyInvite(null);
  }

  async function doSimulate(inviteId: string) {
    setBusyInvite(inviteId);
    await fetch(`/api/campaigns/${id}/invites/${inviteId}/simulate`, { method: "POST" });
    await refresh();
    setBusyInvite(null);
  }

  async function doTick(inviteId: string) {
    setBusyInvite(inviteId);
    await fetch(`/api/campaigns/${id}/invites/${inviteId}/tick?force=true`, { method: "POST" });
    await refresh();
    setBusyInvite(null);
  }

  async function resendEmail(emailId: number) {
    setResendingEmailId(emailId);
    await fetch(`/api/campaigns/${id}/emails/${emailId}/resend`, { method: "POST" });
    await refresh();
    setResendingEmailId(null);
  }

  async function pollGmail() {
    setPollingGmail(true);
    await fetch(`/api/email/poll-gmail`, { method: "POST" });
    await refresh();
    setPollingGmail(false);
  }

  if (error) {
    return (
      <main className="min-h-screen flex items-center justify-center px-6">
        <div className="max-w-md border border-red-200 bg-red-50 text-red-800 rounded-xl p-6 text-sm">
          {error}
        </div>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="min-h-screen flex items-center justify-center">
        <span className="h-6 w-6 rounded-full border-2 border-brand/30 border-t-brand animate-spin" />
      </main>
    );
  }

  const summaryEmails = data.emails.filter(
    (e) => e.role === "system_to_manager" && e.subject === "Creator outreach summary"
  );
  const escalationEmails = data.emails.filter((e) => e.subject.startsWith("ESCALATION"));

  const statusCounts = STATUS_ORDER.reduce<Record<string, number>>((acc, s) => {
    acc[s] = data.invites.filter((i) => i.status === s).length;
    return acc;
  }, {});
  const resolvedCount = data.invites.filter((i) => TERMINAL.has(i.status)).length;
  const confirmedFeeTotal = data.invites.reduce((sum, i) => sum + (i.confirmedFee ?? 0), 0);

  return (
    <main className="min-h-screen max-w-4xl mx-auto px-6 py-10 font-sans">
      <div className="flex items-center gap-2 mb-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 shadow-sm">
          <span className="h-1.5 w-1.5 rounded-full bg-brand" />
          <span className="text-xs font-medium tracking-wide text-neutral-600">Glowleaf Skincare</span>
        </div>
        <span
          className={`text-xs font-medium px-2.5 py-1 rounded-full ${
            data.realEmailEnabled ? "bg-brand-tint text-brand-dark" : "bg-neutral-200 text-neutral-600"
          }`}
        >
          {data.realEmailEnabled ? "Real email: on" : "Real email: simulated only"}
        </span>
      </div>

      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900">
            {data.campaign.fileName ?? data.campaign.id}
          </h1>
          <p className="text-sm text-neutral-500 font-mono mt-0.5">{data.campaign.id}</p>
        </div>
        <div className="flex gap-2">
          {data.gmailEnabled && (
            <button
              onClick={pollGmail}
              disabled={pollingGmail}
              className="text-sm border border-border rounded-full px-4 py-1.5 hover:bg-brand-tint transition-colors disabled:opacity-50"
            >
              {pollingGmail ? "Checking..." : "Check Gmail for replies"}
            </button>
          )}
          <button
            onClick={refresh}
            className="text-sm border border-border rounded-full px-4 py-1.5 hover:bg-brand-tint transition-colors"
          >
            Refresh
          </button>
        </div>
      </div>

      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
        <StatCard label="Invites" value={data.invites.length} />
        <StatCard label="Resolved" value={`${resolvedCount}/${data.invites.length}`} />
        <StatCard label="Confirmed fees" value={`₹${confirmedFeeTotal.toLocaleString("en-IN")}`} />
        <StatCard
          label="Campaign status"
          value={data.campaign.status === "completed" ? "Completed" : "In progress"}
          highlight={data.campaign.status === "completed"}
        />
      </section>

      <section className="flex flex-wrap gap-2 mb-8">
        {STATUS_ORDER.filter((s) => statusCounts[s] > 0).map((s) => (
          <span
            key={s}
            className={`text-xs font-medium px-2.5 py-1 rounded-full ${statusColor(s)}`}
          >
            {STATUS_LABEL[s]} · {statusCounts[s]}
          </span>
        ))}
      </section>

      <section className="mb-8">
        <h2 className="font-medium mb-2">Invitations ({data.invites.length})</h2>
        <div className="flex flex-col gap-4">
          {data.invites.map((inv) => {
            const thread = data.emails.filter((e) => e.inviteId === inv.inviteId);
            const resolved = TERMINAL.has(inv.status);
            return (
              <div
                key={inv.inviteId}
                className="bg-surface border border-border rounded-xl p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-2 flex-wrap">
                  <span className="font-mono text-sm text-neutral-500">{inv.inviteId}</span>
                  <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${statusColor(inv.status)}`}>
                    {STATUS_LABEL[inv.status] ?? inv.status}
                  </span>
                  {inv.confirmedFee !== null && (
                    <span className="text-xs text-neutral-600 font-medium">
                      ₹{inv.confirmedFee.toLocaleString("en-IN")}
                    </span>
                  )}
                  <span className="text-xs text-neutral-400 ml-auto">{inv.campaignName}</span>
                </div>

                <details className="mb-2 group">
                  <summary className="text-sm cursor-pointer text-neutral-500 hover:text-brand-dark transition-colors">
                    Email thread ({thread.length})
                  </summary>
                  <div className="mt-2 flex flex-col gap-2">
                    {thread.map((e) => (
                      <div key={e.id} className="text-xs border border-border rounded-lg p-2 bg-background">
                        <div className="flex items-center gap-2 flex-wrap">
                          <div className="font-medium">{e.subject}</div>
                          {e.role !== "creator_to_system" && data.realEmailEnabled && (
                            <>
                              {e.realSendOk === true && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-brand-tint text-brand-dark">
                                  Sent ✓
                                </span>
                              )}
                              {e.realSendAttempted && e.realSendOk === false && (
                                <span
                                  className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-red-100 text-red-700"
                                  title={e.realSendError ?? undefined}
                                >
                                  Delivery failed
                                </span>
                              )}
                              <button
                                disabled={resendingEmailId === e.id}
                                onClick={() => resendEmail(e.id)}
                                className="text-[10px] font-medium px-1.5 py-0.5 rounded-full border border-border hover:bg-brand-tint transition-colors disabled:opacity-50"
                              >
                                {resendingEmailId === e.id ? "Resending..." : "Resend"}
                              </button>
                            </>
                          )}
                        </div>
                        <div className="text-neutral-500">
                          {e.role} → {e.toAddress}
                        </div>
                        <div className="whitespace-pre-wrap mt-1">{e.body}</div>
                      </div>
                    ))}
                  </div>
                </details>

                {!resolved && (
                  <div className="flex flex-col gap-2 mt-2">
                    <textarea
                      className="border border-border rounded-lg p-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                      rows={2}
                      placeholder="Type the creator's reply here (e.g. 'sure, 12000 works for me')"
                      value={replyDrafts[inv.inviteId] ?? ""}
                      onChange={(e) =>
                        setReplyDrafts((d) => ({ ...d, [inv.inviteId]: e.target.value }))
                      }
                    />
                    <div className="flex gap-2 flex-wrap">
                      <button
                        disabled={busyInvite === inv.inviteId}
                        onClick={() => sendReply(inv.inviteId)}
                        className="text-sm bg-neutral-900 hover:bg-neutral-800 transition-colors text-white rounded-full px-4 py-1.5 disabled:opacity-50"
                      >
                        Send reply
                      </button>
                      <button
                        disabled={busyInvite === inv.inviteId}
                        onClick={() => doSimulate(inv.inviteId)}
                        className="text-sm border border-border rounded-full px-4 py-1.5 hover:bg-brand-tint transition-colors disabled:opacity-50"
                      >
                        Simulate creator (AI)
                      </button>
                      <button
                        disabled={busyInvite === inv.inviteId}
                        onClick={() => doTick(inv.inviteId)}
                        className="text-sm border border-border rounded-full px-4 py-1.5 hover:bg-brand-tint transition-colors disabled:opacity-50"
                      >
                        No reply / advance time
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {escalationEmails.length > 0 && (
        <section className="mb-8">
          <h2 className="font-medium mb-2 text-accent">Escalations to manager</h2>
          <div className="flex flex-col gap-2">
            {escalationEmails.map((e) => (
              <div key={e.id} className="text-sm border border-accent/30 bg-accent-tint rounded-lg p-3">
                <div className="font-medium">{e.subject}</div>
                <div className="whitespace-pre-wrap mt-1">{e.body}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="font-medium mb-2">Summary to manager</h2>
        {summaryEmails.length === 0 ? (
          <p className="text-sm text-neutral-500">
            Not all invitations are resolved yet ({data.campaign.status}) — the summary email goes
            out automatically once every invite reaches a final status.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {summaryEmails.map((e) => (
              <pre
                key={e.id}
                className="text-sm border border-border rounded-lg p-3 bg-brand-tint/50 whitespace-pre-wrap"
              >
                To: {e.toAddress}
                {"\n"}Subject: {e.subject}
                {"\n\n"}
                {e.body}
              </pre>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

function StatCard({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string | number;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border border-border p-3 ${
        highlight ? "bg-brand-tint" : "bg-surface"
      }`}
    >
      <div className="text-xs text-neutral-500 mb-1">{label}</div>
      <div className={`text-lg font-semibold ${highlight ? "text-brand-dark" : ""}`}>{value}</div>
    </div>
  );
}
