import React from 'react';
import { Globe, Server, Shield, Smartphone, Terminal, Wifi } from 'lucide-react';
import { HostQrPanel } from './HostQrPanel.tsx';

export const SetupGuide: React.FC = () => {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 pb-8">
      <div>
        <h1 className="font-display text-3xl font-bold tracking-wide text-white">
          QR Access & V2 Deployment Guide
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-slate-400">
          Supports Mode A (offline Local Wi-Fi on a Windows PC) and Mode B (public Internet server with self-hosted HTTPS/WSS and coturn STUN/TURN relay).
        </p>
      </div>

      <HostQrPanel />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <article className="rounded-2xl border border-slate-800 bg-[#0E141F] p-5">
          <div className="flex items-center gap-2 text-emerald-400">
            <Wifi className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Mode A: Local Windows PC (Offline Wi-Fi)</h2>
          </div>
          <ol className="mt-3 space-y-2 text-sm text-slate-300">
            <li>1. Install Node.js 20 LTS and run <span className="font-mono text-xs text-emerald-300">npm install && npm run build</span> once.</li>
            <li>2. Run <span className="font-mono text-xs text-emerald-300">scripts\setup-certs.bat</span> so Android Chrome trusts HTTPS on warehouse Wi-Fi.</li>
            <li>3. Allow TCP port 3000 on Private firewall profile.</li>
            <li>4. Double-click <span className="font-mono text-xs text-emerald-300">start.bat</span>. No internet required.</li>
          </ol>
        </article>

        <article className="rounded-2xl border border-slate-800 bg-[#0E141F] p-5">
          <div className="flex items-center gap-2 text-emerald-400">
            <Globe className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Mode B: Public Internet Server (HTTPS + TURN)</h2>
          </div>
          <ol className="mt-3 space-y-2 text-sm text-slate-300">
            <li>1. Point a permanent DNS record (e.g. <span className="font-mono text-xs text-emerald-300">radio.yourcompany.com</span>) to your Linux VPS.</li>
            <li>2. Set <span className="font-mono text-xs text-emerald-300">RADIO_MODE=internet</span>, <span className="font-mono text-xs text-emerald-300">PUBLIC_APP_URL</span>, <span className="font-mono text-xs text-emerald-300">TURN_*</span>, and optional <span className="font-mono text-xs text-emerald-300">RADIO_ACCESS_CODE</span>.</li>
            <li>3. Run <span className="font-mono text-xs text-emerald-300">docker compose -f deploy/docker-compose.yml up -d</span>.</li>
          </ol>
        </article>

        <article className="rounded-2xl border border-slate-800 bg-[#0E141F] p-5">
          <div className="flex items-center gap-2 text-emerald-400">
            <Server className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Self-Hosted STUN/TURN (coturn)</h2>
          </div>
          <p className="mt-2 text-sm text-slate-300">
            Included at <span className="font-mono text-xs text-emerald-300">deploy/turnserver.conf</span>. Open UDP/TCP <span className="font-mono text-xs">3478</span>, TLS <span className="font-mono text-xs">5349</span>, and relay range <span className="font-mono text-xs">49152–49200/udp</span> on your server firewall for reliable cross-network voice.
          </p>
        </article>

        <article className="rounded-2xl border border-slate-800 bg-[#0E141F] p-5">
          <div className="flex items-center gap-2 text-emerald-400">
            <Shield className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Basic Employee Authentication</h2>
          </div>
          <p className="mt-2 text-sm text-slate-300">
            Set <span className="font-mono text-xs text-emerald-300">RADIO_ACCESS_CODE</span> in the server environment to require a shared warehouse PIN before employees can join any channel. Leave empty for open local testing.
          </p>
        </article>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <article className="rounded-2xl border border-slate-800 bg-[#0E141F] p-5">
          <div className="flex items-center gap-2 text-emerald-400">
            <Terminal className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Windows Firewall Command</h2>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-lg border border-slate-800 bg-[#070B12] p-3 font-mono text-xs text-slate-300">
{`netsh advfirewall firewall add rule ^
  name="FM Logistics Radio" dir=in action=allow ^
  protocol=TCP localport=3000 profile=private`}
          </pre>
        </article>

        <article className="rounded-2xl border border-slate-800 bg-[#0E141F] p-5">
          <div className="flex items-center gap-2 text-emerald-400">
            <Smartphone className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Android Chrome Install</h2>
          </div>
          <p className="mt-2 text-sm text-slate-300">
            Scan the QR code above in Android Chrome, tap <strong>Install App</strong> (or Chrome menu → Add to Home screen), enter your name, pick a channel, and allow Microphone permission.
          </p>
        </article>
      </div>
    </div>
  );
};
