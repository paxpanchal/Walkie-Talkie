/**
 * Authoritative 5-channel radio signaling & speaker-lock server (V2).
 *
 * Key guarantees:
 * - Independent room state & speaker lock per channel (CH 1 - CH 5).
 * - Multiple channels can transmit simultaneously with zero cross-talk.
 * - Switching channels immediately releases any active lock on the old channel.
 * - WebRTC signaling is strictly confined to peers inside the same channel.
 * - Mode A (Local Wi-Fi): empty ICE list (zero internet dependency).
 * - Mode B (Internet): self-hosted STUN/TURN from environment variables.
 * - Optional server-side passcode authentication via process.env.RADIO_ACCESS_CODE.
 */
import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import { WebSocketServer, WebSocket } from 'ws';
import {
  CHANNELS,
  DEFAULT_CHANNEL_ID,
  MAX_PTT_HOLD_MS,
  MAX_USERS_PER_CHANNEL,
  isValidChannelId,
  sanitizeEmployeeName,
  type ChannelSummary,
  type ClientMessage,
  type NetworkMode,
  type Participant,
  type RadioActivityEvent,
  type RadioChannel,
  type ServerMessage,
  type SpeakerLockState,
  type TransportMode,
} from '../shared/protocol.ts';

interface ConnectedPeer {
  id: string;
  name: string;
  channelId: string;
  socket: WebSocket;
  joinedAt: number;
  lastSeenAt: number;
  isAlive: boolean;
  audioReady: boolean;
  lastPttRequestAt: number;
  signalCountWindowStart: number;
  signalCount: number;
}

interface ChannelState {
  channel: RadioChannel;
  peers: Map<string, ConnectedPeer>;
  speakerId: string | null;
  speakerName: string | null;
  startedAt: number | null;
  lockTimer: NodeJS.Timeout | null;
}

const MAX_ACTIVITY_EVENTS = 80;
const HEARTBEAT_INTERVAL_MS = 10_000;
const PTT_COOLDOWN_MS = 80;
const MAX_SIGNALS_PER_SEC = 150;
const MAX_PAYLOAD_BYTES = 32 * 1024;

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export class RadioServer {
  private readonly wss: WebSocketServer;
  private readonly channels = new Map<string, ChannelState>();
  private readonly peerBySocket = new Map<WebSocket, ConnectedPeer>();
  private readonly activity: RadioActivityEvent[] = [];
  private readonly heartbeatTimer: NodeJS.Timeout;
  private readonly iceServers: RTCIceServer[];
  private readonly networkMode: NetworkMode;
  private readonly transportMode: TransportMode;
  private readonly accessCodeHash: Buffer | null;
  private readonly startedAt = Date.now();

  constructor(server: HttpServer | HttpsServer) {
    this.iceServers = this.loadIceServers();
    const configuredMode = (process.env.RADIO_MODE || '').trim().toLowerCase();
    this.networkMode =
      configuredMode === 'internet' || this.iceServers.some((s) => String(s.urls).includes('turn:'))
        ? 'internet'
        : 'lan';
    this.transportMode = process.env.MEDIA_RELAY_URL?.trim() ? 'sfu-relay' : 'p2p-mesh';

    const rawPasscode = (process.env.RADIO_ACCESS_CODE || '').trim();
    this.accessCodeHash = rawPasscode.length > 0 ? sha256Buffer(rawPasscode) : null;

    for (const channel of CHANNELS) {
      if (channel.enabled) {
        this.channels.set(channel.id, {
          channel,
          peers: new Map(),
          speakerId: null,
          speakerName: null,
          startedAt: null,
          lockTimer: null,
        });
      }
    }

    this.pushActivity({
      type: 'server_start',
      actorName: 'Dispatch PC',
      detail: `5 channels active · ${this.networkMode === 'internet' ? 'Internet Mode' : 'Local Wi-Fi Mode'}`,
    });

    this.wss = new WebSocketServer({
      server,
      path: '/ws',
      maxPayload: MAX_PAYLOAD_BYTES,
      verifyClient: ({ req }, done) => {
        if (!this.isOriginAllowed(req)) {
          done(false, 403, 'Origin not allowed');
          return;
        }
        done(true);
      },
    });

    this.wss.on('connection', (socket, req) => this.handleConnection(socket, req));
    this.wss.on('error', (err) => {
      console.error('[FM Radio WS Error]', err.message);
    });

    this.heartbeatTimer = setInterval(() => this.runHeartbeat(), HEARTBEAT_INTERVAL_MS);
  }

  public isAuthRequired(): boolean {
    return this.accessCodeHash !== null;
  }

  public getNetworkMode(): NetworkMode {
    return this.networkMode;
  }

  public getTransportMode(): TransportMode {
    return this.transportMode;
  }

  public isTurnConfigured(): boolean {
    return this.iceServers.some((s) => {
      const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
      return urls.some((u) => /^turns?:/i.test(u));
    });
  }

  private verifyPasscode(candidate: unknown): boolean {
    if (!this.accessCodeHash) return true;
    if (typeof candidate !== 'string') return false;
    const candidateHash = sha256Buffer(candidate.trim());
    return crypto.timingSafeEqual(this.accessCodeHash, candidateHash);
  }

  private loadIceServers(): RTCIceServer[] {
    // 1. Explicit JSON array takes priority (self-hosted STUN/TURN or LAN coturn)
    const rawJson = (process.env.ICE_SERVERS_JSON || process.env.LAN_ICE_SERVERS || '').trim();
    if (rawJson) {
      try {
        const parsed = JSON.parse(rawJson);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        console.warn('[FM Radio] Invalid ICE_SERVERS_JSON; ignoring.');
      }
    }

    // 2. Convenience individual env vars for self-hosted coturn
    const servers: RTCIceServer[] = [];
    const stunUrl = (process.env.STUN_URL || '').trim();
    if (stunUrl) {
      servers.push({ urls: stunUrl });
    }
    const turnUrl = (process.env.TURN_URL || '').trim();
    if (turnUrl) {
      const entry: RTCIceServer = { urls: turnUrl };
      if (process.env.TURN_USERNAME) entry.username = process.env.TURN_USERNAME;
      if (process.env.TURN_CREDENTIAL) entry.credential = process.env.TURN_CREDENTIAL;
      servers.push(entry);
    }

    // Empty array by default so Mode A (Local Wi-Fi) never waits on internet STUN
    return servers;
  }

  private isOriginAllowed(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      const originUrl = new URL(origin);
      const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || '')
        .toString()
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (!hostHeader) return true;
      return originUrl.host.toLowerCase() === hostHeader;
    } catch {
      return false;
    }
  }

  private pushActivity(entry: Omit<RadioActivityEvent, 'id' | 'timestamp'>): RadioActivityEvent {
    const event: RadioActivityEvent = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      ...entry,
    };
    this.activity.unshift(event);
    if (this.activity.length > MAX_ACTIVITY_EVENTS) {
      this.activity.length = MAX_ACTIVITY_EVENTS;
    }
    return event;
  }

  private getChannelState(channelId?: string): ChannelState {
    const targetId = isValidChannelId(channelId) ? channelId : DEFAULT_CHANNEL_ID;
    return this.channels.get(targetId)!;
  }

  private serializeParticipants(state: ChannelState): Participant[] {
    return Array.from(state.peers.values())
      .map((peer) => ({
        id: peer.id,
        name: peer.name,
        channelId: peer.channelId,
        joinedAt: peer.joinedAt,
        online: peer.socket.readyState === WebSocket.OPEN,
        lastSeenAt: peer.lastSeenAt,
        audioReady: peer.audioReady,
      }))
      .sort((a, b) => a.joinedAt - b.joinedAt);
  }

  private serializeLock(state: ChannelState): SpeakerLockState {
    return {
      channelId: state.channel.id,
      speakerId: state.speakerId,
      speakerName: state.speakerName,
      startedAt: state.startedAt,
      maxHoldMs: MAX_PTT_HOLD_MS,
    };
  }

  private serializeChannelSummaries(): ChannelSummary[] {
    return Array.from(this.channels.values()).map((state) => ({
      id: state.channel.id,
      code: state.channel.code,
      name: state.channel.name,
      onlineCount: state.peers.size,
      maxUsers: MAX_USERS_PER_CHANNEL,
      speakerId: state.speakerId,
      speakerName: state.speakerName,
      startedAt: state.startedAt,
    }));
  }

  private getTotalOnlineCount(): number {
    return this.peerBySocket.size;
  }

  private send(socket: WebSocket, message: ServerMessage): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }

  private broadcastToChannel(
    state: ChannelState,
    message: ServerMessage,
    excludePeerId?: string
  ): void {
    const serialized = JSON.stringify(message);
    for (const peer of state.peers.values()) {
      if (excludePeerId && peer.id === excludePeerId) continue;
      if (peer.socket.readyState === WebSocket.OPEN) {
        peer.socket.send(serialized);
      }
    }
  }

  private broadcastAllChannelsState(): void {
    const payload = JSON.stringify({
      type: 'channels:state',
      channels: this.serializeChannelSummaries(),
      totalOnlineCount: this.getTotalOnlineCount(),
    } satisfies ServerMessage);

    for (const peer of this.peerBySocket.values()) {
      if (peer.socket.readyState === WebSocket.OPEN) {
        peer.socket.send(payload);
      }
    }
  }

  private handleConnection(socket: WebSocket, _req: IncomingMessage): void {
    socket.on('pong', () => {
      const peer = this.peerBySocket.get(socket);
      if (peer) {
        peer.isAlive = true;
        peer.lastSeenAt = Date.now();
      }
    });

    socket.on('message', (data) => {
      if (typeof data !== 'string' && !Buffer.isBuffer(data)) return;
      let parsed: ClientMessage;
      try {
        parsed = JSON.parse(data.toString()) as ClientMessage;
      } catch {
        this.send(socket, {
          type: 'error',
          code: 'INVALID_JSON',
          message: 'Malformed message received.',
        });
        return;
      }
      if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') return;
      this.handleMessage(socket, parsed);
    });

    socket.on('close', () => this.handleDisconnect(socket));
    socket.on('error', () => this.handleDisconnect(socket));
  }

  private handleMessage(socket: WebSocket, msg: ClientMessage): void {
    switch (msg.type) {
      case 'join':
        this.handleJoin(socket, msg);
        return;
      case 'channel:switch':
        this.handleChannelSwitch(socket, msg.channelId);
        return;
      case 'leave':
        this.handleDisconnect(socket);
        return;
      case 'audio:status':
        this.handleAudioStatus(socket, Boolean(msg.ready));
        return;
      case 'ptt:request':
        this.handlePttRequest(socket, msg.channelId);
        return;
      case 'ptt:release':
        this.handlePttRelease(socket, 'released', msg.channelId);
        return;
      case 'webrtc:offer':
      case 'webrtc:answer':
      case 'webrtc:ice':
        this.handleSignal(socket, msg);
        return;
      case 'ping':
        this.send(socket, {
          type: 'pong',
          ts: typeof msg.ts === 'number' ? msg.ts : Date.now(),
          serverTime: Date.now(),
        });
        return;
      default:
        return;
    }
  }

  private findPeerById(peerId: string): ConnectedPeer | null {
    for (const state of this.channels.values()) {
      const peer = state.peers.get(peerId);
      if (peer) return peer;
    }
    return null;
  }

  private handleJoin(socket: WebSocket, msg: Extract<ClientMessage, { type: 'join' }>): void {
    if (!this.verifyPasscode(msg.passcode)) {
      this.send(socket, {
        type: 'error',
        code: 'AUTH_REQUIRED',
        message: 'Invalid warehouse access PIN. Please check with your supervisor.',
      });
      return;
    }

    const cleanName = sanitizeEmployeeName(msg.name);
    if (!cleanName) {
      this.send(socket, {
        type: 'error',
        code: 'INVALID_NAME',
        message: 'Enter an employee name between 2 and 28 characters.',
      });
      return;
    }

    const state = this.getChannelState(msg.channelId);

    // Clean up any existing record on this socket
    const existingOnSocket = this.peerBySocket.get(socket);
    if (existingOnSocket) {
      this.removePeer(existingOnSocket, true);
    }

    // Replace stale session with identical clientId across ANY channel
    const requestedId =
      typeof msg.clientId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(msg.clientId)
        ? msg.clientId
        : null;
    if (requestedId) {
      const stale = this.findPeerById(requestedId);
      if (stale) {
        this.removePeer(stale, false);
        try {
          stale.socket.close(4001, 'Replaced by reconnecting session');
        } catch {
          // ignore
        }
      }
    }

    if (state.peers.size >= MAX_USERS_PER_CHANNEL) {
      this.send(socket, {
        type: 'error',
        code: 'CHANNEL_FULL',
        message: `${state.channel.code} – ${state.channel.name} is full (${MAX_USERS_PER_CHANNEL}/${MAX_USERS_PER_CHANNEL}).`,
      });
      return;
    }

    const peer: ConnectedPeer = {
      id: requestedId ?? crypto.randomUUID(),
      name: cleanName,
      channelId: state.channel.id,
      socket,
      joinedAt: Date.now(),
      lastSeenAt: Date.now(),
      isAlive: true,
      audioReady: false,
      lastPttRequestAt: 0,
      signalCountWindowStart: Date.now(),
      signalCount: 0,
    };

    state.peers.set(peer.id, peer);
    this.peerBySocket.set(socket, peer);

    const participants = this.serializeParticipants(state);
    const activityEvent = this.pushActivity({
      type: 'join',
      channelId: state.channel.id,
      actorName: peer.name,
      detail: `Joined ${state.channel.code} – ${state.channel.name}`,
    });

    this.send(socket, {
      type: 'welcome',
      peerId: peer.id,
      mode: this.networkMode,
      channel: state.channel,
      channels: this.serializeChannelSummaries(),
      maxUsers: MAX_USERS_PER_CHANNEL,
      participants,
      speakerLock: this.serializeLock(state),
      activity: this.activity.slice(0, 20),
      iceServers: this.iceServers,
      serverTime: Date.now(),
      transportMode: this.transportMode,
    });

    this.broadcastToChannel(
      state,
      {
        type: 'peer:joined',
        channelId: state.channel.id,
        participant: participants.find((p) => p.id === peer.id)!,
        participants,
        activityEvent,
      },
      peer.id
    );
    this.broadcastAllChannelsState();
  }

  private handleChannelSwitch(socket: WebSocket, targetChannelId: string): void {
    const peer = this.peerBySocket.get(socket);
    if (!peer) return;
    if (!isValidChannelId(targetChannelId)) {
      this.send(socket, {
        type: 'error',
        code: 'INVALID_CHANNEL',
        message: 'Selected channel is unavailable.',
      });
      return;
    }

    const oldState = this.getChannelState(peer.channelId);
    const newState = this.getChannelState(targetChannelId);

    // Idempotent if already in target channel
    if (oldState.channel.id === newState.channel.id) {
      this.send(socket, {
        type: 'channel:switched',
        channel: newState.channel,
        channels: this.serializeChannelSummaries(),
        participants: this.serializeParticipants(newState),
        speakerLock: this.serializeLock(newState),
      });
      return;
    }

    if (newState.peers.size >= MAX_USERS_PER_CHANNEL) {
      this.send(socket, {
        type: 'error',
        code: 'CHANNEL_FULL',
        message: `${newState.channel.code} – ${newState.channel.name} is full (${MAX_USERS_PER_CHANNEL}/${MAX_USERS_PER_CHANNEL}).`,
      });
      return;
    }

    // 1. Immediately release speaker lock on old channel if held
    if (oldState.speakerId === peer.id) {
      this.releaseLock(oldState, 'channel_switch');
    }

    // 2. Remove from old channel & notify peers
    oldState.peers.delete(peer.id);
    const oldParticipants = this.serializeParticipants(oldState);
    const leaveEvent = this.pushActivity({
      type: 'channel_switch',
      channelId: oldState.channel.id,
      actorName: peer.name,
      detail: `Switched from ${oldState.channel.code} to ${newState.channel.code}`,
    });
    this.broadcastToChannel(oldState, {
      type: 'peer:left',
      channelId: oldState.channel.id,
      peerId: peer.id,
      name: peer.name,
      participants: oldParticipants,
      activityEvent: leaveEvent,
    });

    // 3. Add to new channel
    peer.channelId = newState.channel.id;
    peer.lastSeenAt = Date.now();
    peer.lastPttRequestAt = 0;
    newState.peers.set(peer.id, peer);
    const newParticipants = this.serializeParticipants(newState);

    // 4. Confirm switch to this client with clean new channel state
    this.send(socket, {
      type: 'channel:switched',
      channel: newState.channel,
      channels: this.serializeChannelSummaries(),
      participants: newParticipants,
      speakerLock: this.serializeLock(newState),
    });

    // 5. Announce arrival inside new channel & update global channel counts
    const joinEvent = this.pushActivity({
      type: 'join',
      channelId: newState.channel.id,
      actorName: peer.name,
      detail: `Entered ${newState.channel.code} – ${newState.channel.name}`,
    });
    this.broadcastToChannel(
      newState,
      {
        type: 'peer:joined',
        channelId: newState.channel.id,
        participant: newParticipants.find((p) => p.id === peer.id)!,
        participants: newParticipants,
        activityEvent: joinEvent,
      },
      peer.id
    );
    this.broadcastAllChannelsState();
  }

  private handleAudioStatus(socket: WebSocket, ready: boolean): void {
    const peer = this.peerBySocket.get(socket);
    if (!peer) return;
    peer.audioReady = ready;
    peer.lastSeenAt = Date.now();
    const state = this.getChannelState(peer.channelId);
    const participants = this.serializeParticipants(state);
    const current = participants.find((p) => p.id === peer.id);
    if (!current) return;
    this.broadcastToChannel(state, {
      type: 'peer:updated',
      channelId: state.channel.id,
      participant: current,
      participants,
    });
  }

  private handlePttRequest(socket: WebSocket, requestedChannelId?: string): void {
    const peer = this.peerBySocket.get(socket);
    if (!peer) {
      this.send(socket, {
        type: 'ptt:denied',
        channelId: DEFAULT_CHANNEL_ID,
        reason: 'not_joined',
        speakerId: null,
        speakerName: null,
      });
      return;
    }

    const state = this.getChannelState(peer.channelId);
    // Reject stale requests targeting a channel the user already left
    if (requestedChannelId && requestedChannelId !== peer.channelId) {
      this.send(socket, {
        type: 'ptt:denied',
        channelId: state.channel.id,
        reason: 'wrong_channel',
        speakerId: state.speakerId,
        speakerName: state.speakerName,
      });
      return;
    }

    const now = Date.now();
    peer.lastSeenAt = now;
    if (now - peer.lastPttRequestAt < PTT_COOLDOWN_MS) {
      this.send(socket, {
        type: 'ptt:denied',
        channelId: state.channel.id,
        reason: 'rate_limited',
        speakerId: state.speakerId,
        speakerName: state.speakerName,
      });
      return;
    }
    peer.lastPttRequestAt = now;

    if (state.speakerId === peer.id) {
      this.send(socket, {
        type: 'ptt:granted',
        channelId: state.channel.id,
        speakerId: peer.id,
        speakerName: peer.name,
        startedAt: state.startedAt ?? now,
        maxHoldMs: MAX_PTT_HOLD_MS,
      });
      return;
    }

    if (state.speakerId !== null) {
      this.send(socket, {
        type: 'ptt:denied',
        channelId: state.channel.id,
        reason: 'busy',
        speakerId: state.speakerId,
        speakerName: state.speakerName,
      });
      return;
    }

    // Grant independent floor lock ONLY for this peer's channel
    state.speakerId = peer.id;
    state.speakerName = peer.name;
    state.startedAt = now;
    if (state.lockTimer) clearTimeout(state.lockTimer);
    state.lockTimer = setTimeout(() => {
      if (state.speakerId === peer.id) {
        this.releaseLock(state, 'timeout');
      }
    }, MAX_PTT_HOLD_MS);

    const activityEvent = this.pushActivity({
      type: 'ptt_start',
      channelId: state.channel.id,
      actorName: peer.name,
      detail: `Transmitting on ${state.channel.code}`,
    });

    this.broadcastToChannel(state, {
      type: 'ptt:granted',
      channelId: state.channel.id,
      speakerId: peer.id,
      speakerName: peer.name,
      startedAt: now,
      maxHoldMs: MAX_PTT_HOLD_MS,
      activityEvent,
    });
    this.broadcastAllChannelsState();
  }

  private handlePttRelease(
    socket: WebSocket,
    reason: 'released' | 'disconnect' | 'timeout' | 'channel_switch',
    requestedChannelId?: string
  ): void {
    const peer = this.peerBySocket.get(socket);
    if (!peer) return;
    peer.lastSeenAt = Date.now();
    const state = this.getChannelState(peer.channelId);
    if (requestedChannelId && requestedChannelId !== state.channel.id) return;
    if (state.speakerId !== peer.id) return;
    this.releaseLock(state, reason);
  }

  private releaseLock(
    state: ChannelState,
    reason: 'released' | 'disconnect' | 'timeout' | 'channel_switch'
  ): void {
    const prevId = state.speakerId;
    const prevName = state.speakerName;
    const durationSec =
      state.startedAt !== null ? Math.max(0.1, (Date.now() - state.startedAt) / 1000) : 0;

    if (state.lockTimer) {
      clearTimeout(state.lockTimer);
      state.lockTimer = null;
    }
    state.speakerId = null;
    state.speakerName = null;
    state.startedAt = null;

    if (!prevId || !prevName) return;

    const activityEvent = this.pushActivity({
      type: reason === 'timeout' ? 'ptt_timeout' : 'ptt_end',
      channelId: state.channel.id,
      actorName: prevName,
      detail:
        reason === 'timeout'
          ? `${state.channel.code} timeout (${MAX_PTT_HOLD_MS / 1000}s)`
          : reason === 'channel_switch'
            ? `Released ${state.channel.code} on channel switch (${durationSec.toFixed(1)}s)`
            : reason === 'disconnect'
              ? `Released ${state.channel.code} on disconnect (${durationSec.toFixed(1)}s)`
              : `Finished on ${state.channel.code} (${durationSec.toFixed(1)}s)`,
    });

    this.broadcastToChannel(state, {
      type: 'ptt:released',
      channelId: state.channel.id,
      previousSpeakerId: prevId,
      previousSpeakerName: prevName,
      reason,
      activityEvent,
    });
    this.broadcastAllChannelsState();
  }

  private handleSignal(
    socket: WebSocket,
    msg: Extract<ClientMessage, { type: 'webrtc:offer' | 'webrtc:answer' | 'webrtc:ice' }>
  ): void {
    const sender = this.peerBySocket.get(socket);
    if (!sender) return;

    const now = Date.now();
    if (now - sender.signalCountWindowStart > 1000) {
      sender.signalCountWindowStart = now;
      sender.signalCount = 0;
    }
    sender.signalCount += 1;
    if (sender.signalCount > MAX_SIGNALS_PER_SEC) return;

    if (typeof msg.toPeerId !== 'string') return;
    // STRICT CHANNEL ISOLATION: only relay signaling within sender's active channel
    const state = this.getChannelState(sender.channelId);
    const target = state.peers.get(msg.toPeerId);
    if (!target || target.id === sender.id) return;

    if (msg.type === 'webrtc:offer') {
      this.send(target.socket, {
        type: 'webrtc:offer',
        channelId: state.channel.id,
        fromPeerId: sender.id,
        sdp: msg.sdp,
      });
    } else if (msg.type === 'webrtc:answer') {
      this.send(target.socket, {
        type: 'webrtc:answer',
        channelId: state.channel.id,
        fromPeerId: sender.id,
        sdp: msg.sdp,
      });
    } else if (msg.type === 'webrtc:ice') {
      this.send(target.socket, {
        type: 'webrtc:ice',
        channelId: state.channel.id,
        fromPeerId: sender.id,
        candidate: msg.candidate,
      });
    }
  }

  private handleDisconnect(socket: WebSocket): void {
    const peer = this.peerBySocket.get(socket);
    if (!peer) return;
    this.removePeer(peer, false);
  }

  private removePeer(peer: ConnectedPeer, silent: boolean): void {
    this.peerBySocket.delete(peer.socket);
    const state = this.getChannelState(peer.channelId);
    if (!state.peers.has(peer.id)) return;
    state.peers.delete(peer.id);

    if (state.speakerId === peer.id) {
      this.releaseLock(state, 'disconnect');
    }

    if (silent) {
      this.broadcastAllChannelsState();
      return;
    }

    const participants = this.serializeParticipants(state);
    const activityEvent = this.pushActivity({
      type: 'leave',
      channelId: state.channel.id,
      actorName: peer.name,
      detail: `Left ${state.channel.code}`,
    });

    this.broadcastToChannel(state, {
      type: 'peer:left',
      channelId: state.channel.id,
      peerId: peer.id,
      name: peer.name,
      participants,
      activityEvent,
    });
    this.broadcastAllChannelsState();
  }

  private runHeartbeat(): void {
    for (const peer of Array.from(this.peerBySocket.values())) {
      if (!peer.isAlive) {
        try {
          peer.socket.terminate();
        } catch {
          // ignore
        }
        this.removePeer(peer, false);
        continue;
      }
      peer.isAlive = false;
      try {
        peer.socket.ping();
      } catch {
        this.removePeer(peer, false);
      }
    }
  }

  public getSnapshot() {
    const allParticipants: Participant[] = [];
    for (const state of this.channels.values()) {
      allParticipants.push(...this.serializeParticipants(state));
    }
    return {
      channels: this.serializeChannelSummaries(),
      maxUsersPerChannel: MAX_USERS_PER_CHANNEL,
      totalOnlineCount: allParticipants.length,
      participants: allParticipants,
      activity: this.activity.slice(0, 25),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
    };
  }

  public close(): void {
    clearInterval(this.heartbeatTimer);
    for (const state of this.channels.values()) {
      if (state.lockTimer) clearTimeout(state.lockTimer);
    }
    this.wss.close();
  }
}
