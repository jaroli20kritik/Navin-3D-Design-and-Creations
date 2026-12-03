import type {
  ApiErrorBody,
  ChatRequest,
  ChatResponse,
  EnquiryRequest,
  EnquiryResponse,
  SessionResponse,
} from "./contract";
import { chatApiUrl } from "./config";

/** Error from the chatbot server, with a friendly message for the customer. */
export class ChatApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function post<T>(path: string, body: unknown, timeoutMs: number): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${chatApiUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch {
    throw new ChatApiError(0, "network", "I can't reach our server right now. Please check your internet connection and try again.");
  } finally {
    clearTimeout(timer);
  }
  const data = (await res.json().catch(() => null)) as (T & Partial<ApiErrorBody>) | null;
  if (!res.ok || !data) {
    throw new ChatApiError(res.status, data?.code ?? "server_error", data?.error ?? "Something went wrong. Please try again.");
  }
  return data;
}

export const startSession = (turnstileToken: string) => post<SessionResponse>("/api/session", { turnstileToken }, 20_000);
export const sendChat = (req: ChatRequest) => post<ChatResponse>("/api/chat", req, 45_000);
export const submitEnquiry = (req: EnquiryRequest) => post<EnquiryResponse>("/api/enquiry", req, 60_000);
