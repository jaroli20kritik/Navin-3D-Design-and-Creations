import { CheckCircle2, ClipboardList, Loader2, Pencil, Send } from "lucide-react";
import { ENQUIRY_TYPE_LABEL, fieldRule, FIELDS, type EnquirySummary } from "./contract";
import { products } from "../data/products";
import type { SummaryState } from "./useChat";

interface Props {
  summary: EnquirySummary;
  state: SummaryState;
  hasImage: boolean;
  busy: boolean;
  onConfirm: () => void;
  onEdit: () => void;
}

/** The enquiry for the customer to review, with "Confirm & Submit" and "Edit Details". */
export function EnquirySummaryCard({ summary, state, hasImage, busy, onConfirm, onEdit }: Props) {
  const e = summary.enquiry;
  const expired = state === "pending" && summary.expiresAt < Date.now();
  const base = products.find((p) => p.slug === e.baseProductSlug);
  const rows: Array<[string, string]> = [];
  for (const f of FIELDS) {
    if (f.key === "baseProductSlug") continue;
    if (f.key === "mobile") {
      rows.push([f.label, e.mobileDeclined ? "Not shared" : e.mobile]);
      continue;
    }
    const v = e[f.key];
    if (v || fieldRule(e.enquiryType, f.key) !== "optional") rows.push([f.label, v || "Not specified"]);
    if (f.key === "productName" && base) rows.push(["Based on", base.name]);
  }
  rows.push(["Reference image", hasImage ? "Attached ✓" : "None"]);
  const done = state === "submitted" || state === "duplicate";

  return (
    <section aria-label="Enquiry summary" className={`w-full max-w-[94%] overflow-hidden rounded-2xl bg-white ring-1 ${done ? "ring-whatsapp/40" : "ring-gold/50"} ${state === "replaced" ? "opacity-60" : ""}`}>
      <header className="flex items-center gap-2 bg-ink px-4 py-3 text-white">
        <ClipboardList className="h-4 w-4 text-gold" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">{e.enquiryType ? ENQUIRY_TYPE_LABEL[e.enquiryType] : "Enquiry"}</p>
          <p className="truncate text-sm font-bold">{summary.enquiryId}</p>
        </div>
      </header>
      <dl className="divide-y divide-line text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[38%_1fr] gap-2 px-4 py-2">
            <dt className="text-muted">{k}</dt>
            <dd className="whitespace-pre-wrap break-words font-medium text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <footer className="border-t border-line bg-paper px-4 py-3">
        {done ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-whatsapp">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {state === "duplicate" ? "Already received" : summary.autoSend ? "Sent to our team" : "Submitted"}
          </p>
        ) : summary.autoSend && state === "submitting" ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-ink-2">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Sending to our team…
          </p>
        ) : state === "replaced" ? (
          <p className="text-xs text-muted">Replaced by an updated summary.</p>
        ) : expired ? (
          <p className="text-xs text-muted">This summary expired. Type "show my summary" to get a fresh one.</p>
        ) : (
          <>
            <p className="mb-3 text-[13px] text-ink-2">Please review your enquiry details. Would you like to submit this enquiry?</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onConfirm} disabled={busy || state === "submitting"} className="btn btn-primary min-h-10 flex-1 px-4 py-2 text-[13px]">
                {state === "submitting" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
                {state === "submitting" ? "Sending…" : "Confirm & Submit"}
              </button>
              <button type="button" onClick={onEdit} disabled={busy || state === "submitting"} className="btn btn-outline min-h-10 px-4 py-2 text-[13px]">
                <Pencil className="h-4 w-4" aria-hidden="true" /> Edit Details
              </button>
            </div>
          </>
        )}
      </footer>
    </section>
  );
}
