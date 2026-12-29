/**
 * Unified Express + WebSocket + Vite (dev) / Static (prod) server for
 * FM Logistics Walkie-Talkie V2.
 *
 * Fixes Vite HMR WebSocket error in middleware mode by explicitly setting
 * hmr: false when running behind a reverse proxy or in AI Studio preview.
 *
 * Mode A (Local Wi-Fi): Run on Windows PC with start.bat (auto-detects certs/).
 * Mode B (Internet): Run behind Caddy/Nginx HTTPS with PUBLIC_APP_URL & coturn TURN env vars.
 */
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { RadioServer } from './src/server/radioServer.ts';
import type { ServerInfoResponse } from './src/shared/protocol.ts';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

const CERT_KEY_PATH = path.resolve(process.cwd(), process.env.TLS_KEY_PATH || 'certs/key.pem');
const CERT_FILE_PATH = path.resolve(process.cwd(), process.env.TLS_CERT_PATH || 'certs/cert.pem');
const PUBLIC_APP_URL = (process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');

function detectLanAddresses(): string[] {
  const results: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    const entries = interfaces[name];
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        results.push(info.address);
      }
    }
  }
  return results.sort((a, b) => {
    const score = (ip: string) => {
      if (ip.startsWith('192.168.')) return 3;
      if (ip.startsWith('10.')) return 2;
      if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 1;
      return 0;
    };
    return score(b) - score(a);
  });
}

function resolveRequestOrigin(
  req: express.Request,
  tlsEnabled: boolean,
  lanAddresses: string[]
): string {
  if (PUBLIC_APP_URL) return PUBLIC_APP_URL;

  const forwardedProto = (req.headers['x-forwarded-proto'] || '').toString().split(',')[0].trim();
  const forwardedHost = (req.headers['x-forwarded-host'] || '').toString().split(',')[0].trim();
  if (forwardedHost) {
    const proto = forwardedProto || (tlsEnabled ? 'https' : 'http');
    return `${proto}://${forwardedHost}`;
  }

  const host = req.headers.host || '';
  if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
    return `${tlsEnabled ? 'https' : 'http'}://${host}`;
  }

  if (lanAddresses.length > 0) {
    return `${tlsEnabled ? 'https' : 'http'}://${lanAddresses[0]}:${PORT}`;
  }
  return `${tlsEnabled ? 'https' : 'http'}://localhost:${PORT}`;
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'microphone=(self)');
    next();
  });

  app.use(express.json({ limit: '16kb' }));

  const hasTls = fs.existsSync(CERT_KEY_PATH) && fs.existsSync(CERT_FILE_PATH);
  const server: http.Server | https.Server = hasTls
    ? https.createServer(
        {
          key: fs.readFileSync(CERT_KEY_PATH),
          cert: fs.readFileSync(CERT_FILE_PATH),
        },
        app
      )
    : http.createServer(app);

  const radioServer = new RadioServer(server);
  const lanAddresses = detectLanAddresses();
  const primaryJoinUrl =
    PUBLIC_APP_URL ||
    process.env.APP_URL?.trim() ||
    `${hasTls ? 'https' : 'http'}://${lanAddresses[0] ?? 'localhost'}:${PORT}`;

  const qrCache = new Map<string, string>();
  async function getQrDataUrl(targetUrl: string): Promise<string> {
    const cached = qrCache.get(targetUrl);
    if (cached) return cached;
    const dataUrl = await QRCode.toDataURL(targetUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
      color: {
        dark: '#070B12',
        light: '#FFFFFF',
      },
    });
    if (qrCache.size > 16) qrCache.clear();
    qrCache.set(targetUrl, dataUrl);
    return dataUrl;
  }

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const snap = radioServer.getSnapshot();
    res.json({
      ok: true,
      service: 'fm-logistics-walkie-talkie',
      version: '2.0',
      mode: radioServer.getNetworkMode(),
      tlsEnabled: hasTls,
      turnConfigured: radioServer.isTurnConfigured(),
      authRequired: radioServer.isAuthRequired(),
      totalOnlineCount: snap.totalOnlineCount,
      uptimeSeconds: snap.uptimeSeconds,
    });
  });

  app.get('/api/server-info', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const targetUrl = resolveRequestOrigin(req, hasTls, lanAddresses);
      const qrDataUrl = await getQrDataUrl(targetUrl);
      const snap = radioServer.getSnapshot();
      const payload: ServerInfoResponse = {
        appName: 'FM Logistics Walkie-Talkie',
        version: '2.0',
        mode: radioServer.getNetworkMode(),
        authRequired: radioServer.isAuthRequired(),
        channels: snap.channels,
        maxUsersPerChannel: snap.maxUsersPerChannel,
        totalOnlineCount: snap.totalOnlineCount,
        participants: snap.participants,
        activity: snap.activity,
        server: {
          protocol: hasTls ? 'https' : 'http',
          port: PORT,
          hostname: os.hostname(),
          joinUrl: targetUrl,
          lanAddresses,
          tlsEnabled: hasTls,
          turnConfigured: radioServer.isTurnConfigured(),
          publicUrlConfigured: Boolean(PUBLIC_APP_URL),
          mdnsHint: `${os.hostname().toLowerCase().replace(/[^a-z0-9-]/g, '-')}.local:${PORT}`,
          uptimeSeconds: snap.uptimeSeconds,
          transportMode: radioServer.getTransportMode(),
        },
        qrDataUrl,
      };
      res.json(payload);
    } catch (err) {
      console.error('[FM Radio /api/server-info]', err);
      res.status(500).json({ error: 'Unable to compute server status.' });
    }
  });

  // Mount Vite middleware in dev with HMR explicitly disabled to prevent
  // "@vite/client Error: WebSocket closed without opened." behind proxies.
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('index.html') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const indexFile = path.resolve(distDir, 'index.html');
      if (!indexFile.startsWith(distDir + path.sep) || !fs.existsSync(indexFile)) {
        res.status(500).send('Application build not found. Run npm run build first.');
        return;
      }
      res.sendFile(indexFile);
    });
  }

  server.listen(PORT, HOST, async () => {
    const modeLabel =
      radioServer.getNetworkMode() === 'internet'
        ? 'Mode B - Internet (STUN/TURN enabled)'
        : 'Mode A - Local Wi-Fi (Offline LAN ready)';
    console.log('');
    console.log('============================================================');
    console.log('  FM LOGISTICS - WALKIE-TALKIE SERVER V2');
    console.log('============================================================');
    console.log(`  Channels    : CH 1 GENERAL | CH 2 INBOUND | CH 3 OUTBOUND`);
    console.log(`                CH 4 DISPATCH | CH 5 MANAGEMENT`);
    console.log(`  Mode        : ${modeLabel}`);
    console.log(`  TLS         : ${hasTls ? 'HTTPS + WSS (Local Certs)' : 'HTTP + WS (Proxy / Dev)'}`);
    console.log(`  Auth PIN    : ${radioServer.isAuthRequired() ? 'ENABLED' : 'Open (set RADIO_ACCESS_CODE)'}`);
    console.log(`  Join URL    : ${primaryJoinUrl}`);
    console.log('============================================================');

    if (process.env.PRINT_QR !== 'false' && lanAddresses.length > 0 && IS_PROD) {
      try {
        const terminalQr = await QRCode.toString(primaryJoinUrl, {
          type: 'terminal',
          small: true,
        });
        console.log(`\n  Scan on Android phones to connect (${primaryJoinUrl}):\n`);
        console.log(terminalQr);
      } catch {
        // non-fatal
      }
    }
  });

  const shutdown = () => {
    radioServer.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

createApp().catch((err) => {
  console.error('Failed to start FM Logistics Radio Server V2:', err);
  process.exit(1);
});
