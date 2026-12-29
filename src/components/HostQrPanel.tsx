import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Globe, RefreshCw, ShieldAlert, ShieldCheck, Smartphone, Wifi } from 'lucide-react';
import type { ServerInfoResponse } from '../shared/protocol.ts';

interface HostQrPanelProps {
  compact?: boolean;
}

export const HostQrPanel: React.FC<HostQrPanelProps> = ({ compact = false }) => {
  const [info, setInfo] = useState<ServerInfoResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadInfo = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/server-info', { cache: 'no-store' });
      if (!res.ok) throw new Error('Server status unavailable');
      const data = (await res.json()) as ServerInfoResponse;
      setInfo(data);
    } catch {
      setError('Could not load QR code.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInfo();
    const id = window.setInterval(() => void loadInfo(), 10_000);
    return () => window.clearInterval(id);
  }, [loadInfo]);

  const handleCopy = async () => {
    if (!info?.server.joinUrl) return;
    try {
      await navigator.clipboard.writeText(info.server.joinUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <section
      aria-labelledby="host-qr-heading"
      className="rounded-2xl border border-slate-800 bg-[#0E141F] p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="host-qr-heading" className="text-sm font-semibold text-slate-100">
            Scan to Join FM Radio
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            No manual IP address required. Employees scan once on Android Chrome.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadInfo()}
          aria-label="Refresh QR code"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 text-slate-300 transition hover:bg-slate-800 hover:text-white"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div
        className={`mt-4 flex ${
          compact ? 'flex-col items-center' : 'flex-col items-center sm:flex-row sm:items-start'
        } gap-4`}
      >
        <div className="flex h-40 w-40 shrink-0 items-center justify-center rounded-xl bg-white p-2 shadow-inner">
          {info?.qrDataUrl ? (
            <img
              src={info.qrDataUrl}
              alt="QR code to open FM Logistics Walkie-Talkie"
              className="h-full w-full rounded object-contain"
              referrerPolicy="no-referrer"
            />
          ) : error ? (
            <div className="px-2 text-center text-xs text-slate-700">{error}</div>
          ) : (
            <div className="h-24 w-24 animate-pulse rounded-lg bg-slate-200" />
          )}
        </div>

        <div className="w-full min-w-0 flex-1 space-y-2.5">
          {info && (
            <>
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
                {info.mode === 'internet' ? (
                  <Globe className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Wifi className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {info.mode === 'internet' ? 'Mode B · Internet' : 'Mode A · Local Wi-Fi'} ·{' '}
                  {info.totalOnlineCount} Online
                </span>
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs text-slate-200">
                    {info.server.joinUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    aria-label="Copy join link"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1 text-xs text-slate-400">
                <div className="flex items-center gap-2">
                  {info.server.tlsEnabled || info.server.publicUrlConfigured ? (
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  )}
                  <span>
                    {info.server.tlsEnabled
                      ? 'Local HTTPS active'
                      : info.server.publicUrlConfigured
                        ? 'Permanent public HTTPS URL configured'
                        : 'Use local HTTPS certs on LAN for mobile mic'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Smartphone className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                  <span>
                    TURN Relay: {info.server.turnConfigured ? 'Configured' : 'Not set (LAN direct)'}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
