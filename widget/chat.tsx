/** @jsxImportSource preact */

import { RealtimeClient } from "@supabase/realtime-js";
import { render } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { readableTextOn } from "./contrast";
import { applyDelta, clearDraft, type DeltaPayload, type Draft } from "./stream-state";

type WidgetConfig = {
  siteId: string;
  name: string;
  primaryColor: string;
  welcomeMessage: string;
  realtime: { url: string; publishableKey: string };
};

type WidgetSession = {
  conversationId: string;
  token: string;
  topic: string;
};

type WidgetMessage = {
  id: string;
  senderType: "visitor" | "agent" | "ai";
  content: string;
  createdAt: string;
};

type MountOptions = {
  shadow: ShadowRoot;
  apiBase: string;
  config: WidgetConfig;
  onClose: () => void;
};

const SESSION_PREFIX = "crolyo:widget:";

function sessionKey(siteId: string) {
  return `${SESSION_PREFIX}${siteId}`;
}

function readSession(siteId: string): WidgetSession | null {
  try {
    const value = sessionStorage.getItem(sessionKey(siteId));
    if (!value) return null;
    const session = JSON.parse(value) as WidgetSession;
    return session.conversationId && session.token && session.topic ? session : null;
  } catch {
    return null;
  }
}

function saveSession(siteId: string, session: WidgetSession) {
  sessionStorage.setItem(sessionKey(siteId), JSON.stringify(session));
}

function appendMessage(messages: WidgetMessage[], incoming: WidgetMessage): WidgetMessage[] {
  if (messages.some((message) => message.id === incoming.id)) return messages;
  return [...messages, incoming];
}

/**
 * Typing started by a broadcast (e.g. another tab sent the message, so no
 * /reply is in flight here): if nothing arrives in time, refetch history.
 */
const BROADCAST_TYPING_TIMEOUT_MS = 45_000;
/** No delta, status or response from /reply for this long: the server is stuck. */
const REPLY_LIVENESS_MS = 15_000;
/** /handoff attempts, roughly 10s in all, in case the crash was a brief outage. */
const HANDOFF_RETRY_DELAYS_MS = [0, 3_000, 6_000];

/** One /reply's watchdog. `reset` takes the stream id when a delta pushed it back. */
type Liveness = { reset: (streamId?: string) => void; cancel: () => void };

function wait(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "" : timeFormat.format(date);
}

async function fetchMessages(apiBase: string, token: string): Promise<WidgetMessage[]> {
  const response = await fetch(`${apiBase}/api/widget/messages`, { headers: { "X-Crolyo-Session": token } });
  if (!response.ok) throw new Error("Could not load chat history.");
  return ((await response.json()) as { messages: WidgetMessage[] }).messages;
}

const CROLYO_URL = "https://crolyo.ameyashr.in/?ref=widget";

const styles = `
  :host { all: initial; }
  * { box-sizing:border-box; }
  .chat { animation:crolyo-in .18s ease-out; background:#fff; border:1px solid #e4e4e7; border-radius:16px; box-shadow:0 1px 2px rgba(0,0,0,.04),0 12px 40px rgba(0,0,0,.12); color:#18181b; display:flex; flex-direction:column; font:14px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; height:min(560px,calc(100vh - 40px)); overflow:hidden; width:min(380px,calc(100vw - 32px)); -webkit-font-smoothing:antialiased; }
  .header { align-items:center; border-bottom:1px solid #f4f4f5; display:flex; gap:12px; padding:14px 14px 14px 16px; }
  .avatar { align-items:center; background:color-mix(in srgb,var(--crolyo-color) 12%,#fff); border-radius:999px; color:var(--crolyo-color); display:flex; flex-shrink:0; font-size:14px; font-weight:600; height:36px; justify-content:center; width:36px; }
  .heading { min-width:0; }
  .title { font-size:15px; font-weight:600; letter-spacing:-.01em; margin:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .subtitle { align-items:center; color:#71717a; display:flex; font-size:12px; gap:6px; margin:1px 0 0; }
  .dot { background:#22c55e; border-radius:999px; height:6px; width:6px; }
  .dot.off { background:#a1a1aa; }
  .close { align-items:center; background:transparent; border:0; border-radius:8px; color:#71717a; cursor:pointer; display:flex; height:32px; justify-content:center; margin-left:auto; transition:background .15s,color .15s; width:32px; }
  .close:hover { background:#f4f4f5; color:#18181b; }
  .close:focus-visible, .send:focus-visible, .footer a:focus-visible { outline:2px solid var(--crolyo-color); outline-offset:2px; }
  .close svg { height:18px; width:18px; }
  .messages { display:flex; flex:1; flex-direction:column; overflow-y:auto; padding:16px; }
  .row { display:flex; flex-direction:column; margin-top:12px; max-width:82%; }
  .row:first-child { margin-top:0; }
  .row.grouped { margin-top:3px; }
  .row.agent { align-self:flex-start; align-items:flex-start; }
  .row.visitor { align-self:flex-end; align-items:flex-end; }
  .bubble { border-radius:18px; padding:9px 13px; white-space:pre-wrap; word-break:break-word; }
  .agent .bubble { background:#f4f4f5; border-bottom-left-radius:6px; color:#18181b; }
  .visitor .bubble { background:var(--crolyo-color); border-bottom-right-radius:6px; color:var(--crolyo-on-color); }
  .time { color:#a1a1aa; font-size:11px; margin:4px 4px 0; }
  .error { color:#dc2626; font-size:12px; margin:0 16px 8px; }
  .typing { align-items:center; display:flex; gap:4px; height:38px; }
  .typing span { animation:crolyo-blink 1.2s infinite ease-in-out; background:#a1a1aa; border-radius:999px; height:6px; width:6px; }
  .typing span:nth-child(2) { animation-delay:.15s; } .typing span:nth-child(3) { animation-delay:.3s; }
  .typing .progress { color:#71717a; font-size:13px; font-style:normal; margin-left:6px; }
  form { padding:0 12px; }
  .composer { align-items:flex-end; background:#fff; border:1px solid #e4e4e7; border-radius:14px; display:flex; gap:8px; padding:6px 6px 6px 14px; transition:border-color .15s,box-shadow .15s; }
  .composer:focus-within { border-color:color-mix(in srgb,var(--crolyo-color) 60%,#e4e4e7); box-shadow:0 0 0 3px color-mix(in srgb,var(--crolyo-color) 14%,transparent); }
  textarea { background:transparent; border:0; color:#18181b; flex:1; font:inherit; line-height:20px; max-height:96px; outline:none; padding:6px 0; resize:none; }
  textarea::placeholder { color:#a1a1aa; }
  .send { align-items:center; background:var(--crolyo-color); border:0; border-radius:999px; color:var(--crolyo-on-color); cursor:pointer; display:flex; flex-shrink:0; height:32px; justify-content:center; transition:opacity .15s; width:32px; }
  .send:disabled { cursor:not-allowed; opacity:.35; }
  .send svg { height:16px; width:16px; }
  .footer { color:#a1a1aa; font-size:11px; padding:8px 0 10px; text-align:center; }
  .footer a { color:#71717a; font-weight:600; text-decoration:none; }
  .footer a:hover { color:#18181b; }
  @keyframes crolyo-blink { 0%,80%,100% { opacity:.3; transform:translateY(0); } 40% { opacity:1; transform:translateY(-2px); } }
  @keyframes crolyo-in { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:translateY(0); } }
  @media (prefers-reduced-motion: reduce) { .chat, .typing span { animation:none; } }
`;

function ChatApp({ apiBase, config, onClose }: Omit<MountOptions, "shadow">) {
  const [session, setSession] = useState<WidgetSession | null>(null);
  const [messages, setMessages] = useState<WidgetMessage[]>([]);
  const [input, setInput] = useState("");
  const [status, setStatus] = useState("Connecting…");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [typing, setTyping] = useState(false);
  // Progress text from the agent ("Checking our help docs…"), shown in the typing bubble.
  const [progress, setProgress] = useState<string | null>(null);
  // The AI reply while it streams, until the saved message replaces it.
  const [draft, setDraft] = useState<Draft | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const sessionRef = useRef<WidgetSession | null>(null);
  // The visitor message whose /reply is the most recent one in flight.
  const latestReplyRef = useRef<string | null>(null);
  const livenessRef = useRef(new Set<Liveness>());

  const refetchMessages = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    fetchMessages(apiBase, current.token).then(setMessages, () => undefined);
  }, [apiBase]);

  const stopTyping = useCallback(() => {
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = null;
    setTyping(false);
    setProgress(null);
  }, []);

  // Shows a neutral "typing" bubble until a reply arrives. While this tab has
  // a /reply in flight, that request decides when typing ends. Otherwise
  // (typing broadcast from another tab) a timer refetches history in case
  // the reply's broadcast was missed.
  const startTyping = useCallback(() => {
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = null;
    setTyping(true);
    if (latestReplyRef.current) return;
    typingTimerRef.current = window.setTimeout(() => {
      stopTyping();
      refetchMessages();
    }, BROADCAST_TYPING_TIMEOUT_MS);
  }, [refetchMessages, stopTyping]);

  /** A delta or status event: the turn is alive, so push back every liveness deadline. */
  const signsOfLife = useCallback((streamId?: string) => {
    for (const liveness of livenessRef.current) liveness.reset(streamId);
  }, []);

  const storedSession = useMemo(() => readSession(config.siteId), [config.siteId]);

  useEffect(() => {
    let active = true;

    async function createOrRestoreSession() {
      if (storedSession) return storedSession;
      const response = await fetch(`${apiBase}/api/widget/conversations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteId: config.siteId }),
      });
      if (!response.ok) throw new Error("Could not start the chat session.");
      const created = (await response.json()) as WidgetSession;
      saveSession(config.siteId, created);
      return created;
    }

    async function load() {
      try {
        const nextSession = await createOrRestoreSession();
        if (!active) return;
        setSession(nextSession);
      } catch (caught) {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Could not open chat.");
          setStatus("Offline");
        }
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [apiBase, config.siteId, storedSession]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const { token } = session;

    async function refreshMessages() {
      const list = await fetchMessages(apiBase, token);
      if (active) setMessages(list);
    }

    const realtime = new RealtimeClient(config.realtime.url, {
      params: { apikey: config.realtime.publishableKey },
    });
    const channel = realtime
      .channel(session.topic, { config: { broadcast: { ack: false, self: false } } })
      .on("broadcast", { event: "message" }, (payload) => {
        if (!active) return;
        const incoming = payload.payload as WidgetMessage;
        if (incoming.senderType !== "visitor") stopTyping();
        setDraft((current) => clearDraft(current, incoming.id));
        setMessages((current) => appendMessage(current, incoming));
      })
      .on("broadcast", { event: "typing" }, () => {
        if (active) startTyping();
      })
      .on("broadcast", { event: "delta" }, (payload) => {
        if (!active) return;
        const delta = payload.payload as DeltaPayload;
        signsOfLife(typeof delta?.stream_id === "string" ? delta.stream_id : undefined);
        setDraft((current) => applyDelta(current, delta));
      })
      .on("broadcast", { event: "stream_abort" }, (payload) => {
        if (!active) return;
        const streamId = (payload.payload as { stream_id?: string }).stream_id;
        if (streamId) setDraft((current) => clearDraft(current, streamId));
      })
      .on("broadcast", { event: "status" }, (payload) => {
        if (!active) return;
        signsOfLife();
        const text = (payload.payload as { text?: unknown }).text;
        if (typeof text === "string") setProgress(text);
        startTyping();
      })
      .subscribe((nextStatus) => {
        if (!active) return;
        if (nextStatus === "SUBSCRIBED") {
          setStatus("Typically replies in a few minutes");
          void refreshMessages().catch(() => setError("Could not refresh chat history."));
        } else if (nextStatus === "CHANNEL_ERROR" || nextStatus === "TIMED_OUT") {
          setStatus("Reconnecting…");
        }
      });

    void refreshMessages().catch(() => setError("Could not load chat history."));
    return () => {
      active = false;
      stopTyping();
      void realtime.removeChannel(channel);
      realtime.disconnect();
    };
  }, [apiBase, config.realtime.publishableKey, config.realtime.url, session, signsOfLife, startTyping, stopTyping]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  // Closing the panel drops the realtime channel, so deltas stop arriving here.
  // Stop the liveness timers rather than mistaking that for a stuck server.
  useEffect(() => {
    const liveness = livenessRef.current;
    return () => {
      for (const entry of liveness) entry.cancel();
      liveness.clear();
    };
  }, []);

  /**
   * Hands the conversation to a human after /reply failed. Retries briefly.
   * Resolves to the handoff message, or null if none was posted (or known).
   */
  async function requestHandoff(token: string, visitorMessageId: string): Promise<WidgetMessage | null> {
    for (const delay of HANDOFF_RETRY_DELAYS_MS) {
      if (delay) await wait(delay);
      try {
        const response = await fetch(`${apiBase}/api/widget/handoff`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Crolyo-Session": token },
          body: JSON.stringify({ visitorMessageId }),
        });
        // A 4xx won't succeed on retry either.
        if (response.status < 500) {
          const payload = (await response.json().catch(() => null)) as {
            message?: WidgetMessage | null;
            skipped?: string;
          } | null;
          // The turn saved its answer but both the broadcast and /reply's response were lost.
          if (payload?.skipped === "answered") refetchMessages();
          return payload?.message ?? null;
        }
      } catch {
        // Network error: try again.
      }
    }
    setError("We couldn't reach the team. Please try sending your message again.");
    return null;
  }

  /**
   * Runs the AI turn for a visitor message. The request stays open until the
   * turn ends; the reply itself arrives over Realtime. If the request fails
   * (server crash) or shows no sign of life for 15s (stuck server), the widget
   * asks for a human itself.
   */
  async function requestReply(token: string, visitorMessageId: string) {
    latestReplyRef.current = visitorMessageId;
    startTyping();

    const controller = new AbortController();
    let timer = 0;
    // Streams that sent deltas during this turn, so a failed turn can drop its draft.
    const streams = new Set<string>();
    const liveness: Liveness = {
      reset: (streamId) => {
        if (streamId) streams.add(streamId);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => controller.abort(), REPLY_LIVENESS_MS);
      },
      cancel: () => window.clearTimeout(timer),
    };
    livenessRef.current.add(liveness);
    liveness.reset();

    let failed = false;
    let outcome: string | null = null;
    let saved: WidgetMessage | null = null;
    try {
      const response = await fetch(`${apiBase}/api/widget/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Crolyo-Session": token },
        body: JSON.stringify({ visitorMessageId }),
        signal: controller.signal,
      });
      if (response.status >= 500) failed = true;
      else if (response.ok) {
        const payload = (await response.json().catch(() => null)) as { outcome?: string; message?: WidgetMessage | null } | null;
        outcome = payload?.outcome ?? null;
        saved = payload?.message ?? null;
      }
    } catch {
      // Network error, or aborted by the liveness timer.
      failed = true;
    } finally {
      liveness.cancel();
      livenessRef.current.delete(liveness);
    }

    if (failed) {
      // A server that died mid-stream never sends stream_abort, and the handoff
      // message has its own id, so nothing else would clear the half-written reply.
      setDraft((current) => (current && streams.has(current.streamId) ? null : current));
      saved = await requestHandoff(token, visitorMessageId);
    }
    // The server returns the message it saved, so a missed broadcast costs
    // nothing (appendMessage ignores one that already arrived).
    if (saved) {
      const message = saved;
      setMessages((current) => appendMessage(current, message));
    } else if (outcome === "answered" || outcome === "escalated") {
      refetchMessages();
    }

    // A newer message has its own /reply in flight; leave typing to it.
    if (latestReplyRef.current !== visitorMessageId) return;
    latestReplyRef.current = null;
    stopTyping();
  }

  useEffect(() => {
    const container = messagesRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [messages, typing, draft, progress]);

  // Grow the textarea with its content; CSS max-height caps it at ~4 lines.
  useEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [input]);

  async function sendMessage(event: Event) {
    event.preventDefault();
    if (!session || !input.trim() || sending) return;
    const content = input.trim();
    setSending(true);
    setError(null);
    try {
      const response = await fetch(`${apiBase}/api/widget/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Crolyo-Session": session.token },
        body: JSON.stringify({ content }),
      });
      const payload = (await response.json()) as { message?: WidgetMessage; awaitingReply?: boolean; error?: string };
      if (!response.ok || !payload.message) throw new Error(payload.error ?? "Could not send message.");
      setMessages((current) => appendMessage(current, payload.message!));
      setInput("");
      // Not awaited: the composer stays usable while the AI works.
      if (payload.awaitingReply) void requestReply(session.token, payload.message.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send message.");
    } finally {
      setSending(false);
      // The textarea is disabled while sending, which drops focus; restore it.
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }

  function onComposerKeyDown(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) void sendMessage(event);
  }

  const online = status.startsWith("Typically");
  const initial = config.name.trim().charAt(0).toUpperCase() || "?";
  const side = (message: WidgetMessage) => (message.senderType === "visitor" ? "visitor" : "agent");
  // Hide the draft once the saved message is in the list (e.g. after a refetch).
  const visibleDraft = draft && !messages.some((message) => message.id === draft.streamId) ? draft : null;
  const lastIsAgent = messages.length > 0 && side(messages[messages.length - 1]) === "agent";

  return (
    <section
      class="chat"
      style={{ "--crolyo-color": config.primaryColor, "--crolyo-on-color": readableTextOn(config.primaryColor) } as Record<string, string>}
      aria-label={`Chat with ${config.name}`}
    >
      <header class="header">
        <span class="avatar" aria-hidden="true">{initial}</span>
        <div class="heading">
          <p class="title">{config.name}</p>
          <p class="subtitle"><span class={online ? "dot" : "dot off"} aria-hidden="true" />{status}</p>
        </div>
        <button class="close" type="button" aria-label="Close chat" onClick={onClose}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </header>
      <div class="messages" ref={messagesRef} aria-live="polite">
        {messages.length === 0 ? <div class="row agent"><div class="bubble">{config.welcomeMessage}</div></div> : null}
        {messages.map((message, index) => {
          const grouped = index > 0 && side(messages[index - 1]) === side(message);
          const lastInGroup = index === messages.length - 1 || side(messages[index + 1]) !== side(message);
          return (
            <div key={message.id} class={`row ${side(message)}${grouped ? " grouped" : ""}`}>
              <div class="bubble">{message.content}</div>
              {lastInGroup ? <time class="time">{formatTime(message.createdAt)}</time> : null}
            </div>
          );
        })}
        {visibleDraft ? (
          <div key={visibleDraft.streamId} class={`row agent${lastIsAgent ? " grouped" : ""}`}>
            <div class="bubble">{visibleDraft.text}</div>
          </div>
        ) : typing ? (
          <div class={`row agent${lastIsAgent ? " grouped" : ""}`}>
            <div class="bubble typing" aria-label={progress ?? "Typing"}>
              <span /><span /><span />
              {progress ? <em class="progress">{progress}</em> : null}
            </div>
          </div>
        ) : null}
      </div>
      {error ? <p class="error" role="alert">{error}</p> : null}
      <form onSubmit={sendMessage}>
        <div class="composer">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onInput={(event) => setInput((event.target as HTMLTextAreaElement).value)}
            onKeyDown={onComposerKeyDown}
            maxLength={2000}
            placeholder="Write a message…"
            aria-label="Message"
            disabled={!session || sending}
          />
          <button class="send" type="submit" aria-label="Send message" disabled={!session || sending || !input.trim()}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
          </button>
        </div>
      </form>
      <p class="footer">Made by <a href={CROLYO_URL} target="_blank" rel="noopener">Crolyo</a></p>
    </section>
  );
}

export function mountChat({ shadow, apiBase, config, onClose }: MountOptions) {
  const root = document.createElement("div");
  const style = document.createElement("style");
  style.textContent = styles;
  shadow.append(style, root);

  render(<ChatApp apiBase={apiBase} config={config} onClose={() => { render(null, root); onClose(); }} />, root);
}
