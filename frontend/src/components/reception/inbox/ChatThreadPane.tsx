"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Clock, PauseCircle, PlayCircle, Send, Sparkles } from "lucide-react";
import { InboxThread, QuickReplyTemplate } from "./InboxTypes";

function formatClockTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatWindowRemaining(seconds: number): string {
  if (seconds <= 0) return "Closed";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m left in 24h window`;
  return `${Math.max(1, mins)}m left in 24h window`;
}

export default function ChatThreadPane({
  thread,
  quickReplies,
  loadingThread,
  togglingAi,
  sendingMessage,
  onToggleAi,
  onSendMessage,
}: {
  thread: InboxThread | null;
  quickReplies: QuickReplyTemplate[];
  loadingThread: boolean;
  togglingAi: boolean;
  sendingMessage: boolean;
  onToggleAi: (pause: boolean) => Promise<void>;
  onSendMessage: (text: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft("");
  }, [thread?.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [thread?.id, thread?.messages?.length]);

  const handleInsertQuickReply = (text: string) => {
    setDraft(text);
    inputRef.current?.focus();
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = draft.trim();
    if (!clean || sendingMessage || !thread) return;
    await onSendMessage(clean);
    setDraft("");
  };

  if (!thread) {
    return (
      <section
        className="lg:col-span-5 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card min-h-[680px] flex items-center justify-center p-8 text-center"
        aria-label="Active WhatsApp thread"
      >
        <div>
          <p className="text-[15px] font-semibold text-gt-ink">
            {loadingThread ? "Loading conversation..." : "Select a WhatsApp conversation"}
          </p>
          <p className="text-[13px] text-gt-muted mt-1 max-w-xs mx-auto">
            Pick a patient thread on the left to inspect AI replies, pause AI for human takeover, or send a manual reply.
          </p>
        </div>
      </section>
    );
  }

  const displayName = thread.contact?.full_name || thread.contact?.masked_phone || "Patient";
  const initial = displayName.trim().charAt(0).toUpperCase() || "P";
  const phoneDisplay = thread.contact?.masked_phone || thread.contact?.customer_phone || "No phone";
  const win = thread.window_24h;

  return (
    <section
      className="lg:col-span-5 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card flex flex-col min-h-[680px] max-h-[780px] overflow-hidden"
      aria-label="Active WhatsApp thread"
    >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-gt-line flex items-center justify-between gap-3 bg-gt-surface">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-gt-primary-100 text-gt-primary font-bold text-[14px] flex items-center justify-center shrink-0">
            {initial}
          </div>
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-gt-ink truncate leading-snug">
              {displayName}
            </h2>
            <p className="text-[12px] text-gt-muted truncate leading-tight">
              {phoneDisplay} | WhatsApp
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {thread.ai_paused ? (
            <>
              <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-gt-info-bg text-gt-info">
                You are handling this
              </span>
              <button
                type="button"
                disabled={togglingAi}
                onClick={() => onToggleAi(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gt-primary text-white text-[12px] font-semibold hover:bg-gt-primary-container disabled:opacity-50 transition-colors"
              >
                <PlayCircle className="w-3.5 h-3.5" />
                Resume AI
              </button>
            </>
          ) : (
            <>
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-gt-success-bg text-gt-success">
                <Bot className="w-3.5 h-3.5" />
                AI active
              </span>
              <button
                type="button"
                disabled={togglingAi}
                onClick={() => onToggleAi(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gt-warn-bg text-gt-warn border border-gt-warn/20 text-[12px] font-semibold hover:opacity-90 disabled:opacity-50 transition-colors"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                Pause AI
              </button>
            </>
          )}
        </div>
      </div>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-gt-surface">
        {thread.ai_paused && (
          <div className="p-3 rounded-lg bg-gt-warn-bg/60 border border-gt-warn/25 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-gt-warn min-w-0">
              <PauseCircle className="w-4 h-4 shrink-0" />
              <span className="text-[12px] font-semibold truncate">
                AI is paused for this chat.
              </span>
            </div>
            <button
              type="button"
              disabled={togglingAi}
              onClick={() => onToggleAi(false)}
              className="px-3 py-1 rounded-full bg-gt-surface border border-gt-line text-gt-ink text-[12px] font-medium shadow-sm hover:bg-gt-surface-low shrink-0 disabled:opacity-50"
            >
              Resume AI
            </button>
          </div>
        )}

        {thread.messages.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-gt-muted">
            No WhatsApp messages recorded in this conversation yet.
          </div>
        ) : (
          thread.messages.map((msg) => {
            if (msg.sender_type === "SYSTEM") {
              return (
                <div
                  key={msg.id}
                  className="my-2 py-1.5 px-3 rounded-lg bg-gt-warn-bg/40 text-gt-warn text-[12px] font-medium text-center"
                >
                  {msg.content}
                </div>
              );
            }

            if (msg.sender_type === "HUMAN_STAFF") {
              return (
                <div
                  key={msg.id}
                  className="flex flex-col items-end max-w-[82%] ml-auto"
                >
                  <div className="bg-gt-primary-100 text-gt-ink p-3 rounded-2xl rounded-tr-sm text-[13px] leading-relaxed shadow-sm whitespace-pre-wrap break-words">
                    {msg.content}
                  </div>
                  <span className="text-[11px] text-gt-muted mt-1 px-1">
                    {formatClockTime(msg.created_at)} • Reception
                  </span>
                </div>
              );
            }

            const isAi = msg.sender_type === "AI_AGENT";
            return (
              <div key={msg.id} className="flex flex-col items-start max-w-[84%]">
                <div
                  className={`p-3 rounded-2xl rounded-tl-sm text-[13px] leading-relaxed shadow-sm whitespace-pre-wrap break-words ${
                    isAi
                      ? "bg-gt-surface-low border border-gt-line text-gt-ink"
                      : "bg-[#f0f5f4] text-gt-ink"
                  }`}
                >
                  {msg.content}
                </div>
                <span className="text-[11px] text-gt-muted mt-1 px-1 inline-flex items-center gap-1">
                  <span>{formatClockTime(msg.created_at)}</span>
                  {isAi && (
                    <>
                      <span>•</span>
                      <span className="text-gt-primary font-semibold">AI</span>
                    </>
                  )}
                </span>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Quick Replies + Composer */}
      <div className="p-3.5 border-t border-gt-line bg-gt-surface space-y-2.5">
        {quickReplies.length > 0 && (
          <div className="p-2 rounded-lg bg-gt-surface-low border border-gt-line/80 flex items-center gap-2 overflow-x-auto text-[12px]">
            <span className="inline-flex items-center gap-1 font-semibold text-gt-ink shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-gt-primary" />
              Quick replies:
            </span>
            {quickReplies.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                title={`${tpl.source}: ${tpl.text}`}
                onClick={() => handleInsertQuickReply(tpl.text)}
                className="px-2.5 py-1 rounded bg-gt-surface border border-gt-line text-gt-ink hover:text-gt-primary hover:border-gt-primary/50 transition-colors shrink-0 shadow-xs text-[12px]"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="relative flex items-center">
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              thread.ai_paused
                ? "Type a WhatsApp reply as reception..."
                : "Type a manual reply (auto-delivered via WhatsApp)..."
            }
            disabled={sendingMessage}
            className="w-full h-11 pl-4 pr-12 rounded-full bg-gt-surface-low border border-gt-line text-[13px] text-gt-ink placeholder:text-gt-muted focus:outline-none focus:ring-2 focus:ring-gt-primary disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sendingMessage}
            aria-label="Send WhatsApp message"
            className="absolute right-1.5 w-8 h-8 rounded-full bg-gt-primary text-white flex items-center justify-center hover:bg-gt-primary-container disabled:opacity-40 transition-colors"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-center">
          <Clock className="w-3.5 h-3.5 text-gt-muted shrink-0" />
          {win?.window_open ? (
            <span className="text-gt-success font-medium">
              {formatWindowRemaining(win.seconds_remaining)} — free-form WhatsApp replies enabled.
            </span>
          ) : (
            <span className="text-gt-warn font-medium">
              Outside the 24-hour window only approved templates can be sent.
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
