import { useRef, useState, type KeyboardEvent } from "react";
import { Loader2, Paperclip, SendHorizontal, X } from "lucide-react";
import { LIMITS } from "./contract";
import { prepareImage, type AttachedImage } from "./image";

interface Props {
  disabled: boolean;
  image: AttachedImage | null;
  onImage: (img: AttachedImage | null) => void;
  onSend: (text: string) => void;
  onNotice: (text: string) => void;
}

export function ChatInput({ disabled, image, onImage, onSend, onNotice }: Props) {
  const [text, setText] = useState("");
  const [loadingImage, setLoadingImage] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const submit = () => {
    const t = text.trim();
    if (!t || disabled) return;
    onSend(t);
    setText("");
    requestAnimationFrame(() => areaRef.current?.focus());
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setLoadingImage(true);
    try {
      onImage(await prepareImage(file));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "That photo couldn't be used.");
    } finally {
      setLoadingImage(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="border-t border-line bg-white px-3 pb-3 pt-2">
      {image && (
        <div className="mb-2 flex items-center gap-2 rounded-xl bg-paper p-1.5 pr-2 ring-1 ring-line">
          <img src={image.previewUrl} alt="Reference image to send with your enquiry" className="h-10 w-10 rounded-lg object-cover" />
          <span className="min-w-0 flex-1 truncate text-xs text-ink-2">
            <b className="block text-ink">Reference image attached</b>
            Sent with your enquiry when you confirm it
          </span>
          <button type="button" onClick={() => onImage(null)} className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-ink/5 hover:text-ink" aria-label="Remove image">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={loadingImage}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-ink/5 hover:text-accent disabled:opacity-50"
          aria-label="Attach a reference image"
          title="Attach a reference image (JPG, PNG or WebP)"
        >
          {loadingImage ? <Loader2 className="h-5 w-5 animate-spin" /> : <Paperclip className="h-5 w-5" />}
        </button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
        <label className="sr-only" htmlFor="chat-input">Type your message</label>
        <textarea
          id="chat-input"
          ref={areaRef}
          rows={1}
          value={text}
          maxLength={LIMITS.messageChars}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder="Type your message…"
          className="max-h-32 min-h-11 flex-1 resize-none rounded-2xl border border-line bg-paper px-3.5 py-2.5 text-[15px] text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/15 [field-sizing:content]"
        />
        <button
          type="button"
          onClick={submit}
          disabled={disabled || !text.trim()}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-white shadow-[0_8px_20px_-10px_rgb(36_69_200/0.9)] transition hover:bg-accent-600 disabled:opacity-40"
          aria-label="Send message"
        >
          <SendHorizontal className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
