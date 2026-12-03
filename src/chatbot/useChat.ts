/**
 * Conversation handling for the chat window: messages, the enquiry being
 * collected, the summary awaiting confirmation, the reference image, and
 * submission. Kept for the browser tab (sessionStorage); the image is kept
 * in memory only.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { emptyEnquiry, LIMITS, type ChatTurn, type Enquiry, type EnquirySummary } from "./contract";
import { ChatApiError, sendChat, startSession, submitEnquiry } from "./api";
import { getTurnstileToken } from "./turnstile";
import type { AttachedImage } from "./image";
import { WELCOME_TEXT } from "./config";

export type SummaryState = "pending" | "submitting" | "submitted" | "duplicate" | "replaced";

export interface ChatMessageData {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
  productSlugs?: string[];
  summary?: EnquirySummary;
  summaryState?: SummaryState;
  /** Whether a reference image went with this enquiry (recorded when it is sent). */
  imageSent?: boolean;
  /** Shown in red, with a retry button when `retry` is set. */
  error?: boolean;
  retry?: "send" | "submit";
}

interface Stored {
  messages: ChatMessageData[];
  enquiry: Enquiry;
  session?: { token: string; expiresAt: number };
}

const KEY = "n3d-chat-v1";
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const welcome = (): ChatMessageData => ({ id: uid(), role: "assistant", text: WELCOME_TEXT, at: Date.now() });

function load(): Stored {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Stored | null;
    if (s && Array.isArray(s.messages) && s.messages.length) return { ...s, enquiry: { ...emptyEnquiry(), ...s.enquiry } };
  } catch {
    /* storage unavailable */
  }
  return { messages: [welcome()], enquiry: emptyEnquiry() };
}

export function useChat(turnstileBox: React.RefObject<HTMLDivElement | null>) {
  const initial = useRef(load());
  const [messages, setMessages] = useState<ChatMessageData[]>(initial.current.messages);
  const [enquiry, setEnquiry] = useState<Enquiry>(initial.current.enquiry);
  const [busy, setBusy] = useState<false | "typing" | "connecting">(false);
  const [image, setImage] = useState<AttachedImage | null>(null);
  const session = useRef(initial.current.session);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const lastFailed = useRef<{ text: string } | null>(null);
  const lastSubmit = useRef<string | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ messages: messages.slice(-80), enquiry, session: session.current } satisfies Stored));
    } catch {
      /* storage full or blocked — chat still works */
    }
  }, [messages, enquiry]);

  const push = (m: Omit<ChatMessageData, "id" | "at">) => setMessages((prev) => [...prev, { ...m, id: uid(), at: Date.now() }]);

  const ensureSession = useCallback(async (): Promise<string> => {
    const s = session.current;
    if (s && s.expiresAt - Date.now() > 60_000) return s.token;
    setBusy("connecting");
    if (!turnstileBox.current) throw new ChatApiError(0, "bot_check_failed", "Please try again.");
    let token: string;
    try {
      token = await getTurnstileToken(turnstileBox.current);
    } catch {
      throw new ChatApiError(0, "bot_check_failed", "Our security check couldn't load. Please refresh the page and try again.");
    }
    const res = await startSession(token);
    session.current = { token: res.sessionToken, expiresAt: res.expiresAt };
    return res.sessionToken;
  }, [turnstileBox]);

  /** Runs a server call, renewing the session once if it expired. */
  const withSession = useCallback(
    async <T,>(fn: (token: string) => Promise<T>): Promise<T> => {
      try {
        return await fn(await ensureSession());
      } catch (err) {
        if (err instanceof ChatApiError && err.code === "session_expired") {
          session.current = undefined;
          return fn(await ensureSession());
        }
        throw err;
      }
    },
    [ensureSession],
  );

  /** Sends a signed summary to the team. */
  const doSubmit = useCallback(
    async (messageId: string, s: EnquirySummary) => {
      lastSubmit.current = messageId;
      const setState = (state: SummaryState) => setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, summaryState: state } : m)));
      setState("submitting");
      setMessages((prev) => prev.filter((m) => !(m.error && m.retry === "submit")));
      try {
        const res = await withSession((token) =>
          submitEnquiry({
            sessionToken: token,
            enquiry: s.enquiry,
            enquiryId: s.enquiryId,
            summaryToken: s.summaryToken,
            confirmed: true,
            ...(image ? { image: { name: image.name, dataBase64: image.dataBase64 } } : {}),
          }),
        );
        setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, summaryState: res.duplicate ? "duplicate" : "submitted", imageSent: !!image } : m)));
        const first = s.enquiry.customerName.split(" ")[0];
        const contact = s.enquiry.mobile ? `on WhatsApp/phone (${s.enquiry.mobile}) or by email` : "by email";
        push({
          role: "assistant",
          text: res.duplicate
            ? `We already have this request (**${res.enquiryId}**) — no need to send it again. Our team will contact you ${s.autoSend ? `on WhatsApp (${s.enquiry.mobile})` : contact}.`
            : s.autoSend
              ? `✅ Done, ${first}! Your requirement **${res.enquiryId}** has been sent to our team. They'll check whether we can make it and reply to you on WhatsApp (${s.enquiry.mobile}) soon.`
              : `Thank you, ${first}! 🙏 Your enquiry **${res.enquiryId}** has been sent to our team. We'll contact you ${contact} to discuss price, feasibility and delivery.`,
        });
        setImage(null);
        // Start fresh: the next question is a new conversation topic, not this enquiry.
        setEnquiry(emptyEnquiry());
      } catch (err) {
        setState("pending");
        const message = err instanceof ChatApiError ? err.message : "We couldn't send your enquiry. Please try again.";
        push({ role: "assistant", text: message, error: true, retry: "submit" });
      }
    },
    [image, withSession],
  );

  const submit = useCallback(
    async (messageId: string) => {
      const msg = messagesRef.current.find((m) => m.id === messageId);
      if (!msg?.summary || (msg.summaryState !== "pending" && msg.summaryState !== undefined) || busy) return;
      await doSubmit(messageId, msg.summary);
    },
    [busy, doSubmit],
  );

  const send = useCallback(
    async (raw: string, opts: { isRetry?: boolean } = {}) => {
      const text = raw.trim().slice(0, LIMITS.messageChars);
      if (!text || busy) return;
      const prev = messagesRef.current;
      const base: ChatMessageData[] = opts.isRetry
        ? prev.filter((m) => !(m.error && m.retry === "send"))
        : [...prev, { id: uid(), role: "user", text, at: Date.now() }];
      const history: ChatTurn[] = base.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.text }));
      messagesRef.current = base;
      setMessages(base);
      setBusy("typing");
      let autoSend: { id: string; summary: EnquirySummary } | null = null;
      try {
        const res = await withSession((token) =>
          sendChat({ sessionToken: token, messages: history.slice(-LIMITS.historyTurns), enquiry, imageAttached: !!image }),
        );
        setEnquiry(res.enquiry);
        const replyId = uid();
        if (res.summary?.autoSend) autoSend = { id: replyId, summary: res.summary };
        setMessages((prev) => [
          // An older summary can no longer be submitted once a new one exists.
          ...prev.map((m) => (m.summary && m.summaryState === "pending" && res.summary ? { ...m, summaryState: "replaced" as const } : m)),
          {
            id: replyId,
            role: "assistant",
            text: res.reply,
            at: Date.now(),
            productSlugs: res.productSlugs,
            ...(res.summary ? { summary: res.summary, summaryState: res.summary.autoSend ? ("submitting" as const) : ("pending" as const) } : {}),
          },
        ]);
        lastFailed.current = null;
      } catch (err) {
        lastFailed.current = { text };
        const message = err instanceof ChatApiError ? err.message : "Something went wrong. Please try again.";
        push({ role: "assistant", text: message, error: true, retry: "send" });
      } finally {
        setBusy(false);
      }
      // Product requests (not in our list) go to the team straight away.
      if (autoSend) await doSubmit(autoSend.id, autoSend.summary);
    },
    [busy, enquiry, image, withSession, doSubmit],
  );

  const retrySend = useCallback(() => {
    if (lastFailed.current) void send(lastFailed.current.text, { isRetry: true });
  }, [send]);

  const editSummary = useCallback(
    (messageId: string) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, summaryState: "replaced" } : m)));
      void send("I'd like to edit some details.");
    },
    [send],
  );

  const retrySubmit = useCallback(() => {
    if (lastSubmit.current) void submit(lastSubmit.current);
  }, [submit]);

  const clear = useCallback(() => {
    setMessages([welcome()]);
    setEnquiry(emptyEnquiry());
    setImage(null);
    lastFailed.current = null;
  }, []);

  return { messages, enquiry, busy, image, setImage, send, retrySend, editSummary, submit, retrySubmit, clear };
}
