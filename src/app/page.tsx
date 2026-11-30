"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function Home() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[] | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrors(null);
    const form = e.currentTarget;
    const fileInput = form.elements.namedItem("file") as HTMLInputElement;
    const file = fileInput.files?.[0];
    if (!file) {
      setErrors(["Please choose a .xlsx file."]);
      return;
    }

    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/campaigns", { method: "POST", body: fd });
      const data = await res.json();
      if (!data.ok) {
        setErrors(data.errors ?? ["Unknown error."]);
        setBusy(false);
        return;
      }
      router.push(`/runs/${data.campaignId}`);
    } catch {
      setErrors(["Network error while uploading."]);
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen max-w-2xl mx-auto p-8 font-sans">
      <h1 className="text-2xl font-semibold mb-1">Glowleaf Creator Outreach</h1>
      <p className="text-sm text-neutral-500 mb-6">
        Upload the roster + invitations workbook (Creators / Invitations sheets) to start a
        campaign. Every creator is offered their standard fee automatically, negotiated per the
        rules, and the manager gets escalations plus a final summary.
      </p>

      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <input
          type="file"
          name="file"
          accept=".xlsx"
          className="border border-neutral-300 rounded px-3 py-2"
        />
        <button
          type="submit"
          disabled={busy}
          className="bg-black text-white rounded px-4 py-2 disabled:opacity-50 w-fit"
        >
          {busy ? "Processing..." : "Upload & start campaign"}
        </button>
      </form>

      {errors && (
        <div className="mt-6 border border-red-300 bg-red-50 text-red-800 rounded p-4 text-sm">
          <p className="font-medium mb-2">The file couldn&apos;t be processed:</p>
          <ul className="list-disc list-inside space-y-1">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}
    </main>
  );
}
