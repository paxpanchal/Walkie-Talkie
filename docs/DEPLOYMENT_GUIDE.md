# FM Logistics Walkie-Talkie V2 – Deployment & Testing Guide

## Overview
- **Five independent channels** with separate speaker locks and strict audio isolation:
  1. `CH 1 – GENERAL`
  2. `CH 2 – INBOUND`
  3. `CH 3 – OUTBOUND`
  4. `CH 4 – DISPATCH`
  5. `CH 5 – MANAGEMENT`
- **Mode A – Local Wi-Fi (Offline)**: Windows PC host via `start.bat`, empty ICE servers (`iceServers: []`), zero internet required after initial setup.
- **Mode B – Internet (Multi-Site)**: Self-hosted HTTPS/WSS reverse proxy (`deploy/Caddyfile`) + self-hosted `coturn` STUN/TURN (`deploy/turnserver.conf`), zero Firebase or paid APIs.
- **Basic Employee Authentication**: Set `RADIO_ACCESS_CODE` in the server environment to require a shared warehouse PIN on login.

---

## Mode A: Local Windows PC Server (Warehouse Wi-Fi)

1. Install **Node.js 20 LTS** on the Windows PC.
2. Copy this folder to `C:\FM-Radio`.
3. Once online, run:
   ```bat
   npm install
   npm run generate-icons
   npm run build
   ```
4. Enable local HTTPS (required by Android Chrome for microphone access over LAN):
   ```bat
   scripts\setup-certs.bat
   ```
   Install `rootCA.pem` (from `mkcert -CAROOT`) once on each warehouse Android device under **Settings → Security → Install a certificate → CA certificate**.
5. Open TCP port `3000` on the Private firewall profile:
   ```bat
   netsh advfirewall firewall add rule name="FM Logistics Radio" dir=in action=allow protocol=TCP localport=3000 profile=private
   ```
6. Double-click `start.bat`. Disable Wi-Fi Access Point Client Isolation so phones can pass WebRTC audio directly.
7. Set a static DHCP reservation on your router for the host PC so the QR code URL never changes.

---

## Mode B: Public Internet Server (Cross-Location)

1. Provision a Linux VPS (e.g. Ubuntu 22.04/24.04) with a public IPv4 address.
2. Point a permanent DNS A-record (e.g. `radio.fmlogistics.example`) to the VPS IP.
3. Open firewall ports:
   - `80/tcp`, `443/tcp` (Caddy HTTPS/WSS)
   - `3478/udp`, `3478/tcp`, `5349/tcp` (coturn STUN/TURN)
   - `49152-49200/udp` (TURN media relay range)
4. Edit `deploy/Caddyfile` and `deploy/turnserver.conf` with your domain, public IP, and a strong TURN password.
5. Create `.env` from `.env.example` with:
   ```env
   RADIO_MODE=internet
   PUBLIC_APP_URL=https://radio.fmlogistics.example
   RADIO_ACCESS_CODE=YOUR_WAREHOUSE_PIN
   STUN_URL=stun:radio.fmlogistics.example:3478
   TURN_URL=turn:radio.fmlogistics.example:3478
   TURN_USERNAME=fmradio
   TURN_CREDENTIAL=YOUR_STRONG_TURN_PASSWORD
   ```
6. Start the self-hosted stack:
   ```bash
   docker compose -f deploy/docker-compose.yml up -d
   ```

---

## SFU / Media Relay Scaling Note
The frontend audio engine (`src/client/webrtc/meshManager.ts`) implements the modular `AudioTransport` interface. For 2–10 users per channel, P2P WebRTC mesh (with coturn relay fallback over the internet) delivers minimal latency and zero cloud costs. If scaling a single channel beyond ~10–15 simultaneous listeners, implement an SFU adapter against `AudioTransport` (e.g. self-hosted LiveKit or mediasoup) and configure `MEDIA_RELAY_URL`.

---

## On-Site Verification Checklist

> Physical wireless audio tests require real Android phones on separate networks and cannot be executed inside the build container. Run these checks before shift deployment:

- [ ] Two Android phones talking on the same channel hear each other clearly.
- [ ] Two different channels (`CH 1` and `CH 2`) transmit simultaneously without cross-talk.
- [ ] Switching channels immediately releases the active speaker lock and stops old audio.
- [ ] Local Wi-Fi communication continues with internet uplink disconnected.
- [ ] Internet communication works between Wi-Fi and mobile 4G/5G networks via coturn TURN.
- [ ] Network interruption or server restart triggers automatic client reconnection to the same channel.
- [ ] Ten simultaneous devices connect and transmit cleanly.
