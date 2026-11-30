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
  campaign: { id: string; status: string; fileName: string | null };
  invites: InviteRow[];
  emails: EmailRow[];
  lines: { inviteId: string; status: string; fee: number | null }[];
};

const TERMINAL = new Set(["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"]);

function statusColor(status: string) {
  switch (status) {
    case "CONFIRMED":
      return "bg-green-100 text-green-800";
    case "DECLINED":
      return "bg-neutral-200 text-neutral-700";
    case "NO_RESPONSE":
      return "bg-yellow-100 text-yellow-800";
    case "ESCALATED":
      return "bg-orange-100 text-orange-800";
    default:
      return "bg-blue-100 text-blue-800";
  }
}

export default function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyInvite, setBusyInvite] = useState<string | null>(null);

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

  if (error) {
    return <main className="p-8 text-red-700">{error}</main>;
  }
  if (!data) {
    return <main className="p-8">Loading...</main>;
  }

  const summaryEmails = data.emails.filter(
    (e) => e.role === "system_to_manager" && e.subject === "Creator outreach summary"
  );
  const escalationEmails = data.emails.filter((e) => e.subject.startsWith("ESCALATION"));

  return (
    <main className="min-h-screen max-w-4xl mx-auto p-8 font-sans">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-xl font-semibold">
          Campaign {data.campaign.id} <span className="text-sm text-neutral-500">({data.campaign.fileName})</span>
        </h1>
        <button onClick={refresh} className="text-sm border rounded px-3 py-1">
          Refresh
        </button>
      </div>

      <section className="mb-8">
        <h2 className="font-medium mb-2">Invitations ({data.invites.length})</h2>
        <div className="flex flex-col gap-4">
          {data.invites.map((inv) => {
            const thread = data.emails.filter((e) => e.inviteId === inv.inviteId);
            const resolved = TERMINAL.has(inv.status);
            return (
              <div key={inv.inviteId} className="border rounded p-4">
                <div className="flex items-center gap-2 mb-2">
                  <span className="font-mono text-sm">{inv.inviteId}</span>
                  <span className={`text-xs px-2 py-0.5 rounded ${statusColor(inv.status)}`}>
                    {inv.status}
                  </span>
                  {inv.confirmedFee !== null && (
                    <span className="text-xs text-neutral-600">fee: {inv.confirmedFee}</span>
                  )}
                  <span className="text-xs text-neutral-400">{inv.campaignName}</span>
                </div>

                <details className="mb-2">
                  <summary className="text-sm cursor-pointer text-neutral-600">
                    Email thread ({thread.length})
                  </summary>
                  <div className="mt-2 flex flex-col gap-2">
                    {thread.map((e) => (
                      <div key={e.id} className="text-xs border rounded p-2 bg-neutral-50">
                        <div className="font-medium">{e.subject}</div>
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
                      className="border rounded p-2 text-sm"
                      rows={2}
                      placeholder="Type the creator's reply here (e.g. 'sure, 12000 works for me')"
                      value={replyDrafts[inv.inviteId] ?? ""}
                      onChange={(e) =>
                        setReplyDrafts((d) => ({ ...d, [inv.inviteId]: e.target.value }))
                      }
                    />
                    <div className="flex gap-2">
                      <button
                        disabled={busyInvite === inv.inviteId}
                        onClick={() => sendReply(inv.inviteId)}
                        className="text-sm bg-black text-white rounded px-3 py-1 disabled:opacity-50"
                      >
                        Send reply
                      </button>
                      <button
                        disabled={busyInvite === inv.inviteId}
                        onClick={() => doSimulate(inv.inviteId)}
                        className="text-sm border rounded px-3 py-1 disabled:opacity-50"
                      >
                        Simulate creator (AI)
                      </button>
                      <button
                        disabled={busyInvite === inv.inviteId}
                        onClick={() => doTick(inv.inviteId)}
                        className="text-sm border rounded px-3 py-1 disabled:opacity-50"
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
          <h2 className="font-medium mb-2 text-orange-700">Escalations to manager</h2>
          <div className="flex flex-col gap-2">
            {escalationEmails.map((e) => (
              <div key={e.id} className="text-sm border border-orange-200 bg-orange-50 rounded p-3">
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
              <pre key={e.id} className="text-sm border rounded p-3 bg-neutral-50 whitespace-pre-wrap">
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
