import type { ReactNode } from "react";
import { AlertCircle, RotateCcw } from "lucide-react";
import { cn } from "../lib/utils";
import type { ChatMessageData } from "./useChat";
import { ProductInformation } from "./ProductInformation";
import { EnquirySummaryCard } from "./EnquirySummary";

/** Safe formatting for bot text: **bold**, "- " lists, line breaks and links. Never renders HTML. */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|https?:\/\/[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**")) out.push(<strong key={`${keyBase}-${i++}`}>{tok.slice(2, -2)}</strong>);
    else
      out.push(
        <a key={`${keyBase}-${i++}`} href={tok} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-accent underline underline-offset-2">
          {tok.replace(/^https?:\/\//, "").replace(/\/$/, "")}
        </a>,
      );
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function FormattedText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = (k: number) => {
    if (list.length) {
      blocks.push(
        <ul key={`ul-${k}`} className="my-1 list-disc space-y-0.5 pl-5">
          {list.map((li, j) => <li key={j}>{inline(li, `li-${k}-${j}`)}</li>)}
        </ul>,
      );
      list = [];
    }
  };
  text.split("\n").forEach((line, k) => {
    const item = line.match(/^\s*[-•*]\s+(.*)$/);
    if (item) return void list.push(item[1]);
    flush(k);
    if (line.trim()) blocks.push(<p key={`p-${k}`}>{inline(line, `p-${k}`)}</p>);
    else if (blocks.length) blocks.push(<div key={`sp-${k}`} className="h-2" />);
  });
  flush(-1);
  return <div className="space-y-1">{blocks}</div>;
}

const time = (t: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(t);

interface Props {
  message: ChatMessageData;
  hasImage: boolean;
  onConfirm: (id: string) => void;
  onEdit: (id: string) => void;
  onRetry: (kind: "send" | "submit") => void;
  busy: boolean;
}

export function ChatMessage({ message: m, hasImage, onConfirm, onEdit, onRetry, busy }: Props) {
  const mine = m.role === "user";
  return (
    <div data-chat-role={m.role} className={cn("flex flex-col gap-1.5", mine ? "items-end" : "items-start")}>
      <div
        className={cn(
          "max-w-[88%] rounded-2xl px-3.5 py-2.5 text-[14.5px] leading-relaxed shadow-sm",
          mine && "rounded-br-md bg-accent text-white",
          !mine && !m.error && "rounded-bl-md bg-white text-ink ring-1 ring-line",
          m.error && "rounded-bl-md bg-red-50 text-red-800 ring-1 ring-red-200",
        )}
      >
        {m.error && <AlertCircle className="mb-1 h-4 w-4" aria-hidden="true" />}
        {mine ? <p className="whitespace-pre-wrap break-words">{m.text}</p> : <FormattedText text={m.text} />}
        {m.error && m.retry && (
          <button type="button" onClick={() => onRetry(m.retry!)} disabled={busy} className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-red-700 ring-1 ring-red-200 hover:bg-red-100 disabled:opacity-50">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Try again
          </button>
        )}
      </div>
      {!!m.productSlugs?.length && <ProductInformation slugs={m.productSlugs} />}
      {m.summary && (
        <EnquirySummaryCard
          summary={m.summary}
          state={m.summaryState ?? "pending"}
          hasImage={m.imageSent ?? hasImage}
          busy={busy}
          onConfirm={() => onConfirm(m.id)}
          onEdit={() => onEdit(m.id)}
        />
      )}
      <span className="px-1 text-[11px] text-muted">{time(m.at)}</span>
    </div>
  );
}
