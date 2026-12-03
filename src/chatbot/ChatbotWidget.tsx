import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { MessageCircle, X } from "lucide-react";
import { cn } from "../lib/utils";
import { chatEnabled } from "./config";

const ChatWindow = lazy(() => import("./ChatWindow"));
const OPEN_KEY = "n3d-chat-open";

/**
 * Floating AI assistant button + chat window. Renders nothing until the
 * chatbot server is configured (VITE_CHAT_API_URL), so the site never shows
 * a chat that can't work.
 */
export function ChatbotWidget() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [unread, setUnread] = useState(false);
  const { pathname } = useLocation();
  const lastPath = useRef(pathname);

  // On phones the chat covers the whole screen, so a product link tapped in the
  // chat would open the page hidden behind it. Step aside to show the page;
  // the conversation is kept and the chat button brings it back.
  useEffect(() => {
    if (pathname === lastPath.current) return;
    lastPath.current = pathname;
    if (window.matchMedia("(max-width: 639px)").matches) setOpen(false);
  }, [pathname]);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(OPEN_KEY) === "1") {
        setMounted(true);
        setOpen(true);
      }
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(OPEN_KEY, open ? "1" : "0");
    } catch {
      /* ignore */
    }
    if (open) setUnread(false);
    // Lock page scroll behind the full-screen chat on phones.
    const phone = window.matchMedia("(max-width: 639px)").matches;
    document.body.style.overflow = open && phone ? "hidden" : "";
  }, [open]);

  const onActivity = useCallback(() => setUnread((u) => u || !open), [open]);

  if (!chatEnabled) return null;

  return (
    <>
      {mounted && (
        <Suspense fallback={null}>
          <ChatWindow open={open} onMinimise={() => setOpen(false)} onClose={() => setOpen(false)} onActivity={onActivity} />
        </Suspense>
      )}
      <button
        type="button"
        onClick={() => {
          setMounted(true);
          setOpen((o) => !o);
        }}
        onMouseEnter={() => void import("./ChatWindow")}
        aria-label={open ? "Close the AI assistant" : "Chat with our AI assistant"}
        aria-expanded={open}
        className={cn(
          "group fixed bottom-5 right-5 z-[61] flex items-center gap-2 rounded-full bg-ink p-3.5 text-white shadow-[0_14px_30px_-10px_rgb(14_26_61/0.7)] ring-2 ring-gold/60 transition hover:scale-105 sm:bottom-7 sm:right-7",
          open && "max-sm:hidden",
        )}
        style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        {open ? <X className="h-7 w-7" aria-hidden="true" /> : <MessageCircle className="h-7 w-7" aria-hidden="true" />}
        {!open && <span className="hidden max-w-0 overflow-hidden whitespace-nowrap text-sm font-semibold transition-all duration-300 group-hover:max-w-48 group-hover:pr-1 sm:inline">Ask our AI assistant</span>}
        {unread && !open && <span className="absolute right-0.5 top-0.5 h-3 w-3 rounded-full bg-gold ring-2 ring-ink" aria-label="New message" />}
      </button>
    </>
  );
}
