"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  MessageCircle,
  RefreshCw,
  Smartphone,
  WifiOff,
  X,
} from "lucide-react";
import { clinicApi, DEFAULT_TENANT_ID } from "@/lib/api";

interface WhatsAppStatusPayload {
  found: boolean;
  branch_id?: string | null;
  branch_name?: string | null;
  instance_name?: string | null;
  db_status?: string;
  phone?: string | null;
  masked_phone?: string | null;
  gateway_url?: string | null;
  online?: boolean;
  connected?: boolean;
  logged_in?: boolean;
  jid?: string | null;
  disconnect_reason?: string | null;
  webhook?: string | null;
}

interface WhatsAppConnectModalProps {
  open: boolean;
  onClose: () => void;
  tenantId?: string;
  branchId?: string | null;
  initialPhone?: string | null;
  onStatusChanged?: () => void;
}

export default function WhatsAppConnectModal({
  open,
  onClose,
  tenantId = DEFAULT_TENANT_ID,
  branchId,
  initialPhone,
  onStatusChanged,
}: WhatsAppConnectModalProps) {
  const [statusData, setStatusData] = useState<WhatsAppStatusPayload | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [phoneInput, setPhoneInput] = useState(initialPhone || "");
  const [gatewayOverride, setGatewayOverride] = useState("");
  const [resetStaleSession, setResetStaleSession] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const loadStatus = useCallback(
    async (overrideUrl?: string) => {
      setLoadingStatus(true);
      setErrorMsg(null);
      try {
        const res = await clinicApi.getWhatsAppStatus(tenantId, {
          branch_id: branchId || undefined,
          gateway_url: (overrideUrl ?? gatewayOverride).trim() || undefined,
        });
        setStatusData(res);
        if (res?.phone && !phoneInput) {
          setPhoneInput(res.phone);
        }
        onStatusChanged?.();
      } catch (err: any) {
        setErrorMsg(err?.message || "Failed to load WhatsApp instance status");
      } finally {
        setLoadingStatus(false);
      }
    },
    [tenantId, branchId, gatewayOverride, phoneInput, onStatusChanged]
  );

  useEffect(() => {
    if (!open) return;
    setPairingCode(null);
    setInfoMsg(null);
    setErrorMsg(null);
    if (initialPhone && !phoneInput) {
      setPhoneInput(initialPhone);
    }
    loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const isConnected = Boolean(statusData?.connected || statusData?.logged_in);
  const instanceName = statusData?.instance_name || "alpha-clinic";

  const handleGenerateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setErrorMsg(null);
    setInfoMsg(null);
    setPairingCode(null);
    try {
      const res = await clinicApi.requestWhatsAppPairingCode(
        {
          phone_number: phoneInput.trim() || undefined,
          branch_id: branchId || undefined,
          gateway_url: gatewayOverride.trim() || undefined,
          reset_stale_session: resetStaleSession,
        },
        tenantId
      );
      if (res?.already_connected) {
        setInfoMsg("Instance is already connected to WhatsApp.");
      } else if (res?.pairing_code) {
        setPairingCode(res.pairing_code);
        setInfoMsg(
          `8-digit pairing code generated for ${res.masked_phone || res.phone}. Enter it on your phone right away.`
        );
      }
      await loadStatus();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to generate 8-digit pairing code");
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyCode = async () => {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(pairingCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wa-connect-modal-title"
    >
      <div className="w-full max-w-lg bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-modal overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gt-line bg-gt-surface-low">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-gt-primary-50 text-gt-primary flex items-center justify-center border border-gt-line">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div>
              <h2 id="wa-connect-modal-title" className="text-[15px] font-bold text-gt-ink">
                Connect WhatsApp via 8-Digit Code
              </h2>
              <p className="text-[12px] text-gt-muted">
                Evolution GO instance:{" "}
                <span className="font-mono font-semibold text-gt-ink">{instanceName}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gt-muted hover:text-gt-ink hover:bg-gt-surface transition-colors"
            aria-label="Close WhatsApp pairing modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Live Status Card */}
          <div className="rounded-lg border border-gt-line bg-gt-surface-low p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {isConnected ? (
                  <CheckCircle2 className="w-4 h-4 text-gt-success shrink-0" />
                ) : (
                  <WifiOff className="w-4 h-4 text-gt-danger shrink-0" />
                )}
                <span className="text-[13px] font-semibold text-gt-ink">
                  {loadingStatus
                    ? "Checking Evolution GO..."
                    : isConnected
                    ? "WhatsApp Connected"
                    : statusData?.online === false
                    ? "Evolution GO Unreachable From API"
                    : "WhatsApp Disconnected"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => loadStatus()}
                disabled={loadingStatus}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-gt-line bg-gt-surface text-[12px] font-medium text-gt-ink hover:bg-gt-surface-low disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>

            {statusData && (
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11.5px] text-gt-muted pt-1 border-t border-gt-line/60">
                <div>
                  DB Status:{" "}
                  <span className="font-semibold text-gt-ink">{statusData.db_status || "UNKNOWN"}</span>
                </div>
                <div>
                  Gateway:{" "}
                  <span className="font-mono text-gt-ink truncate inline-block max-w-[165px] align-bottom">
                    {statusData.gateway_url || "default"}
                  </span>
                </div>
                {statusData.jid && (
                  <div className="col-span-2 truncate">
                    Session JID: <span className="font-mono text-gt-ink">{statusData.jid}</span>
                  </div>
                )}
                {statusData.disconnect_reason && !isConnected && (
                  <div className="col-span-2 text-gt-danger">
                    Reason: <span className="font-medium">{statusData.disconnect_reason}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-gt-danger/30 bg-gt-danger-bg px-3.5 py-2.5 text-[12.5px] text-gt-danger">
              {errorMsg}
            </div>
          )}

          {infoMsg && (
            <div className="rounded-lg border border-gt-success/30 bg-gt-success-bg px-3.5 py-2.5 text-[12.5px] text-gt-success">
              {infoMsg}
            </div>
          )}

          {/* 8-Digit Pairing Code Result Box */}
          {pairingCode && (
            <div className="rounded-xl border-2 border-gt-primary bg-gt-primary-50 p-4 text-center space-y-3">
              <div className="flex items-center justify-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-gt-primary">
                <KeyRound className="w-4 h-4" />
                8-Digit WhatsApp Pairing Code
              </div>
              <div className="flex items-center justify-center gap-3">
                <span className="text-3xl sm:text-4xl font-mono font-bold tracking-[0.2em] text-gt-ink select-all">
                  {pairingCode}
                </span>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gt-line bg-gt-surface text-[12px] font-medium text-gt-ink hover:bg-gt-surface-low"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-gt-success" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="text-[11.5px] text-gt-muted">
                Pairing codes expire quickly (~2 minutes). After entering it on your phone, click Refresh above.
              </p>
            </div>
          )}

          {/* Pairing Form */}
          <form onSubmit={handleGenerateCode} className="space-y-3">
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                WhatsApp Phone Number (Country code + number, no +/spaces required)
              </label>
              <input
                type="text"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="923127118485"
                className="w-full h-9 px-3 rounded-gt-input border border-gt-line bg-gt-surface text-[13px] font-mono text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-primary/25 focus:border-gt-primary"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[12px] font-semibold text-gt-ink">
                  Evolution GO URL Override (optional)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const url = "http://192.168.1.31:4000";
                    setGatewayOverride(url);
                    loadStatus(url);
                  }}
                  className="text-[11px] font-medium text-gt-primary hover:underline"
                >
                  Use LAN gateway (192.168.1.31:4000)
                </button>
              </div>
              <input
                type="text"
                value={gatewayOverride}
                onChange={(e) => setGatewayOverride(e.target.value)}
                placeholder={statusData?.gateway_url || "http://evolution-go:4000"}
                className="w-full h-9 px-3 rounded-gt-input border border-gt-line bg-gt-surface text-[12.5px] font-mono text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-primary/25 focus:border-gt-primary"
              />
            </div>

            <label className="flex items-start gap-2 cursor-pointer select-none pt-0.5">
              <input
                type="checkbox"
                checked={resetStaleSession}
                onChange={(e) => setResetStaleSession(e.target.checked)}
                className="mt-0.5 rounded border-gt-line text-gt-primary focus:ring-gt-primary"
              />
              <span className="text-[12px] text-gt-muted">
                Clear stale disconnected session before requesting pairing code (recommended if stuck{" "}
                <code className="text-[11px] bg-gt-surface-low px-1 rounded">Reconnecting</code>)
              </span>
            </label>

            <button
              type="submit"
              disabled={generating || !phoneInput.trim()}
              className="w-full h-10 rounded-lg bg-gt-primary hover:bg-gt-primary/90 text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Generating 8-Digit Code...
                </>
              ) : (
                <>
                  <KeyRound className="w-4 h-4" />
                  Generate 8-Digit Pairing Code
                </>
              )}
            </button>
          </form>

          {/* How to Enter Instructions */}
          <div className="rounded-lg border border-gt-line bg-gt-surface-low p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-gt-ink">
              <Smartphone className="w-4 h-4 text-gt-primary" />
              How to link with the 8-digit code on WhatsApp:
            </div>
            <ol className="list-decimal list-inside text-[12px] text-gt-muted space-y-1">
              <li>Open WhatsApp on your clinic phone ({phoneInput || "clinic number"}).</li>
              <li>
                Go to <strong className="text-gt-ink">Settings / Menu &rarr; Linked devices</strong>.
              </li>
              <li>
                Tap <strong className="text-gt-ink">Link a device</strong>, then tap{" "}
                <strong className="text-gt-ink">Link with phone number instead</strong> at the bottom.
              </li>
              <li>Enter the 8-digit code displayed above when prompted.</li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
