"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

export default function Home() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[] | null>(null);

  function pickFile(file: File | undefined) {
    setErrors(null);
    if (!file) {
      setFileName(null);
      return;
    }
    setFileName(file.name);
  }

  async function upload(file: File) {
    setErrors(null);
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

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = inputRef.current?.files?.[0];
    if (!file) {
      setErrors(["Please choose a .xlsx file."]);
      return;
    }
    upload(file);
  }

  function onDrop(e: React.DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file && inputRef.current) {
      const dt = new DataTransfer();
      dt.items.add(file);
      inputRef.current.files = dt.files;
      pickFile(file);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-6 py-16">
      <div className="w-full max-w-xl">
        <div className="flex justify-center mb-8">
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-4 py-1.5 shadow-sm">
            <span className="h-2 w-2 rounded-full bg-brand" />
            <span className="text-xs font-medium tracking-wide text-neutral-600">
              Glowleaf Skincare &middot; Creator Outreach
            </span>
          </div>
        </div>

        <h1 className="text-center text-4xl sm:text-5xl font-bold tracking-tight leading-[1.05] mb-4 text-neutral-900">
          Lock creator deals<br />before the window closes.
        </h1>
        <p className="text-center text-base text-neutral-500 mb-10 leading-relaxed max-w-md mx-auto">
          Upload the roster, and every creator is offered, negotiated and resolved
          automatically &mdash; confirmed, declined, or escalated to you. Nothing left to chase.
        </p>

        <div className="bg-surface border border-border rounded-2xl shadow-sm p-8">
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <label
              htmlFor="file"
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 cursor-pointer transition-colors ${
                dragOver
                  ? "border-brand bg-brand-tint"
                  : "border-border bg-background hover:bg-brand-tint/60"
              }`}
            >
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                className="text-brand"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 16V4m0 0 4 4m-4-4-4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
                />
              </svg>
              {fileName ? (
                <span className="text-sm font-medium text-brand-dark">{fileName}</span>
              ) : (
                <>
                  <span className="text-sm font-medium">Drop the .xlsx roster here</span>
                  <span className="text-xs text-neutral-400">or click to browse</span>
                </>
              )}
              <input
                ref={inputRef}
                id="file"
                type="file"
                name="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => pickFile(e.target.files?.[0])}
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="bg-neutral-900 hover:bg-neutral-800 transition-colors text-white rounded-full px-5 py-3 font-medium disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
            >
              {busy ? (
                <span className="h-4 w-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14m-6-6 6 6-6 6" />
                </svg>
              )}
              {busy ? "Processing..." : "Upload & start campaign"}
            </button>
          </form>

          {errors && (
            <div className="mt-6 border border-red-200 bg-red-50 text-red-800 rounded-lg p-4 text-sm">
              <p className="font-medium mb-2">The file couldn&apos;t be processed:</p>
              <ul className="list-disc list-inside space-y-1">
                {errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
