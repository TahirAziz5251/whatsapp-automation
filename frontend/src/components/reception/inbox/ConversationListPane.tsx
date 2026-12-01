"use client";

import { Search } from "lucide-react";
import { InboxConversation, InboxFilterMode } from "./InboxTypes";

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

export default function ConversationListPane({
  conversations,
  selectedId,
  filterMode,
  searchQuery,
  humanCount,
  loading,
  onSelectConversation,
  onFilterChange,
  onSearchChange,
}: {
  conversations: InboxConversation[];
  selectedId: string | null;
  filterMode: InboxFilterMode;
  searchQuery: string;
  humanCount: number;
  loading: boolean;
  onSelectConversation: (conv: InboxConversation) => void;
  onFilterChange: (mode: InboxFilterMode) => void;
  onSearchChange: (q: string) => void;
}) {
  const tabs: Array<{ key: InboxFilterMode; label: string; count?: number }> = [
    { key: "all", label: "All" },
    { key: "human", label: "Human", count: humanCount },
    { key: "mine", label: "Mine" },
    { key: "unassigned", label: "Unassigned" },
  ];

  return (
    <section
      className="lg:col-span-4 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-4 flex flex-col gap-3.5 min-h-[680px] max-h-[780px]"
      aria-label="Conversation list"
    >
      {/* Search inside inbox */}
      <div className="relative">
        <Search className="w-4 h-4 text-gt-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search patient name or phone..."
          className="w-full h-9 pl-9 pr-3 rounded-gt-input bg-gt-surface-low border border-gt-line text-[13px] text-gt-ink placeholder:text-gt-muted focus:outline-none focus:ring-2 focus:ring-gt-focus"
        />
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {tabs.map((tab) => {
          const active = filterMode === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onFilterChange(tab.key)}
              className={`px-3 py-1 rounded-full text-[12px] font-medium transition-colors inline-flex items-center gap-1.5 shrink-0 ${
                active
                  ? "bg-gt-primary text-white font-semibold shadow-sm"
                  : "bg-gt-surface-low text-gt-muted hover:text-gt-ink"
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === "number" && tab.count > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    active ? "bg-white/20 text-white" : "bg-gt-danger text-white"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Thread Rows */}
      <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
        {loading && conversations.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-gt-muted">Loading WhatsApp threads...</div>
        ) : conversations.length === 0 ? (
          <div className="py-12 px-4 text-center rounded-gt-input bg-gt-surface-low border border-dashed border-gt-line">
            <p className="text-[13px] font-semibold text-gt-ink">No matching conversations</p>
            <p className="text-[12px] text-gt-muted mt-1">
              {filterMode === "human"
                ? "No chats currently require human takeover."
                : filterMode === "mine"
                ? "No chats are assigned to your active desk profile yet."
                : "Inbound WhatsApp chats will appear here automatically."}
            </p>
          </div>
        ) : (
          conversations.map((conv) => {
            const isSelected = conv.id === selectedId;
            const displayName = conv.contact?.full_name || conv.contact?.masked_phone || "Patient";
            const initial = displayName.trim().charAt(0).toUpperCase() || "P";
            const isHuman = conv.ai_paused || conv.status === "PAUSED_FOR_HUMAN";
            const isLate = Boolean(conv.has_late_appointment);
            const isUnassigned = !conv.assigned_user_id;

            let badgeLabel = "AI";
            let badgeStyle = "bg-gt-success-bg text-gt-success";
            if (isHuman) {
              badgeLabel = "Human";
              badgeStyle = "bg-gt-info-bg text-gt-info";
            } else if (isLate) {
              badgeLabel = "Late";
              badgeStyle = "bg-gt-warn-bg text-gt-warn";
            } else if (isUnassigned) {
              badgeLabel = "Unassigned";
              badgeStyle = "bg-gt-surface-low text-gt-muted border border-gt-line";
            }

            return (
              <button
                key={conv.id}
                type="button"
                onClick={() => onSelectConversation(conv)}
                className={`w-full text-left p-3 rounded-xl transition-colors border ${
                  isSelected
                    ? "bg-gt-primary-50 border-gt-primary/40"
                    : "bg-gt-surface border-transparent hover:bg-gt-surface-low"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-[14px] font-bold ${
                      isSelected ? "bg-gt-primary-100 text-gt-primary" : "bg-gt-surface-low text-gt-muted"
                    }`}
                  >
                    {initial}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[14px] font-semibold text-gt-ink truncate">
                        {displayName}
                      </span>
                      <span className="text-[11px] text-gt-muted shrink-0">
                        {formatRelativeTime(conv.last_message_at || conv.last_message?.created_at)}
                      </span>
                    </div>

                    <p className="text-[12px] text-gt-muted truncate mt-0.5">
                      {conv.last_message?.content || conv.contact?.masked_phone || "No messages yet"}
                    </p>

                    <div className="flex items-center justify-between gap-2 mt-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${badgeStyle}`}
                        >
                          {badgeLabel}
                        </span>
                        {isHuman && isLate && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-gt-warn-bg text-gt-warn">
                            Late
                          </span>
                        )}
                        {conv.assigned_user_name && (
                          <span className="text-[11px] text-gt-muted truncate">
                            • {conv.assigned_user_name}
                          </span>
                        )}
                      </div>

                      {conv.pending_customer_count > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-gt-danger text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                          {conv.pending_customer_count}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
