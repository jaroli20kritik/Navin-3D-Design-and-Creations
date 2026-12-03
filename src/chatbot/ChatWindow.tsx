import { useEffect, useRef, useState } from "react";
import { ChevronDown, Info, RefreshCw, X } from "lucide-react";
import { LogoMark } from "../components/Logo";
import { whatsappLink, generalEnquiryMessage } from "../lib/contact";
import { cn } from "../lib/utils";
import { ChatMessage } from "./ChatMessage";
import { ChatInput } from "./ChatInput";
import { useChat } from "./useChat";
import { SUGGESTIONS } from "./config";

interface Props {
  open: boolean;
  onMinimise: () => void;
  onClose: () => void;
  onActivity: () => void;
}

export default function ChatWindow({ open, onMinimise, onClose, onActivity }: Props) {
  const turnstileBox = useRef<HTMLDivElement>(null);
  const chat = useChat(turnstileBox);
  const listRef = useRef<HTMLDivElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [notice, setNotice] = useState("");
  const inputWrap = useRef<HTMLDivElement>(null);

  // Auto-scroll to the newest message.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    onActivity();
  }, [chat.messages.length, chat.busy, onActivity]);

  useEffect(() => {
    if (open) setTimeout(() => inputWrap.current?.querySelector("textarea")?.focus(), 250);
  }, [open]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const onlyWelcome = chat.messages.length === 1;
  const wa = whatsappLink(generalEnquiryMessage());

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-label="Navin 3D AI Customer Assistant"
      aria-hidden={!open}
      onKeyDown={(e) => e.key === "Escape" && onMinimise()}
      className={cn(
        "fixed z-[60] flex flex-col overflow-hidden bg-paper shadow-[0_30px_80px_-20px_rgb(14_26_61/0.55)] ring-1 ring-ink/10 transition-[opacity,transform] duration-300 ease-out",
        "inset-0 sm:inset-auto sm:bottom-24 sm:right-6 sm:h-[min(680px,calc(100dvh-8rem))] sm:w-[400px] sm:rounded-3xl",
        "origin-bottom-right",
        open ? "translate-y-0 scale-100 opacity-100" : "pointer-events-none translate-y-4 scale-95 opacity-0",
      )}
      style={{ paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      {/* Header */}
      <header className="flex items-center gap-2.5 bg-ink py-3 pl-4 pr-2 text-white">
        <LogoMark className="h-9 w-9 shrink-0" />
        <div className="min-w-0 flex-1 leading-tight">
          <p className="font-display text-[13px] font-bold leading-snug [text-wrap:balance] min-[400px]:text-[14px]">Navin 3D Design and Creations</p>
          <p className="flex min-w-0 items-center gap-1.5 text-[11px] text-white/70 min-[400px]:text-xs">
            <span className="h-2 w-2 shrink-0 rounded-full bg-whatsapp" aria-hidden="true" /> <span className="truncate">AI Customer Assistant</span>
          </p>
        </div>
        <button type="button" onClick={() => setConfirmClear(true)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-white" aria-label="Start a new conversation" title="New conversation">
          <RefreshCw className="h-[18px] w-[18px]" />
        </button>
        <button type="button" onClick={onMinimise} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-white" aria-label="Minimise chat" title="Minimise">
          <ChevronDown className="h-5 w-5" />
        </button>
        <button type="button" onClick={onClose} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-white" aria-label="Close chat" title="Close">
          <X className="h-5 w-5" />
        </button>
      </header>

      {confirmClear && (
        <div className="flex items-center gap-2 border-b border-gold/40 bg-gold-50 px-4 py-2.5 text-[13px] text-ink" role="alert">
          <span className="flex-1">Clear this conversation and start again?</span>
          <button type="button" className="rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-white" onClick={() => { chat.clear(); setConfirmClear(false); }}>Clear</button>
          <button type="button" className="rounded-full px-3 py-1.5 text-xs font-semibold text-ink-2 hover:bg-ink/5" onClick={() => setConfirmClear(false)}>Cancel</button>
        </div>
      )}

      {/* Messages */}
      <div ref={listRef} role="log" aria-live="polite" aria-relevant="additions" className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4">
        {chat.messages.map((m) => (
          <ChatMessage
            key={m.id}
            message={m}
            hasImage={!!chat.image}
            busy={!!chat.busy}
            onConfirm={(id) => void chat.submit(id)}
            onEdit={chat.editSummary}
            onRetry={(kind) => (kind === "send" ? chat.retrySend() : chat.retrySubmit())}
          />
        ))}
        {onlyWelcome && (
          <div className="flex flex-wrap gap-2" aria-label="Suggestions">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" onClick={() => void chat.send(s)} className="rounded-full bg-white px-3 py-1.5 text-[13px] font-medium text-accent ring-1 ring-accent/30 transition hover:bg-accent-50">
                {s}
              </button>
            ))}
          </div>
        )}
        {chat.busy && (
          <div className="flex items-center gap-2 text-xs text-muted" role="status">
            <span className="flex gap-1 rounded-2xl rounded-bl-md bg-white px-3.5 py-3 ring-1 ring-line" aria-hidden="true">
              {[0, 150, 300].map((d) => <span key={d} className="h-2 w-2 animate-bounce rounded-full bg-muted/60" style={{ animationDelay: `${d}ms` }} />)}
            </span>
            {chat.busy === "connecting" ? "Connecting securely…" : "Typing…"}
          </div>
        )}
        <div ref={turnstileBox} className="flex justify-center empty:hidden" />
      </div>

      {notice && <p className="mx-3 mb-1 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-800 ring-1 ring-red-200" role="alert">{notice}</p>}

      <div ref={inputWrap}>
        <ChatInput disabled={!!chat.busy} image={chat.image} onImage={chat.setImage} onSend={(t) => void chat.send(t)} onNotice={setNotice} />
      </div>

      {/* Privacy notice */}
      <div className="border-t border-line bg-white px-4 pb-2 text-[11px] leading-snug text-muted">
        <button type="button" onClick={() => setShowPrivacy((v) => !v)} className="flex items-center gap-1 py-1.5 hover:text-ink" aria-expanded={showPrivacy}>
          <Info className="h-3.5 w-3.5" aria-hidden="true" /> AI assistant · Privacy
        </button>
        {showPrivacy && (
          <p className="pb-1">
            Your messages are processed by Google Gemini to answer you. The details in an enquiry you confirm (name, email, mobile, requirements and any photo) are sent only to Navin 3D Design and Creations, to respond to your request. Prices and availability are always confirmed by our team.
            {wa && <> Prefer a person? <a href={wa} target="_blank" rel="noopener noreferrer" className="font-semibold text-whatsapp">WhatsApp us</a>.</>}
          </p>
        )}
      </div>
    </section>
  );
}
