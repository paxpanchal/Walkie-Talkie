/**
 * Shared protocol types and 5-channel definitions for FM Logistics Walkie-Talkie V2.
 * Supports Mode A (Local Wi-Fi, offline-capable) and Mode B (Internet via HTTPS/WSS + STUN/TURN).
 */

export const MAX_USERS_PER_CHANNEL = 10;
export const MAX_PTT_HOLD_MS = 60_000; // Safety auto-release after 60s
export const DEFAULT_CHANNEL_ID = 'ch-1';

export type NetworkMode = 'lan' | 'internet';
export type TransportMode = 'p2p-mesh' | 'sfu-relay';

export interface RadioChannel {
  id: string;
  code: string;
  name: string;
  description: string;
  enabled: boolean;
}

export const CHANNELS: readonly RadioChannel[] = [
  {
    id: 'ch-1',
    code: 'CH 1',
    name: 'GENERAL',
    description: 'General warehouse floor communication',
    enabled: true,
  },
  {
    id: 'ch-2',
    code: 'CH 2',
    name: 'INBOUND',
    description: 'Receiving docks & put-away teams',
    enabled: true,
  },
  {
    id: 'ch-3',
    code: 'CH 3',
    name: 'OUTBOUND',
    description: 'Picking, packing & loading docks',
    enabled: true,
  },
  {
    id: 'ch-4',
    code: 'CH 4',
    name: 'DISPATCH',
    description: 'Yard coordination & transport dispatch',
    enabled: true,
  },
  {
    id: 'ch-5',
    code: 'CH 5',
    name: 'MANAGEMENT',
    description: 'Supervisors & operations management',
    enabled: true,
  },
];

export interface ChannelSummary {
  id: string;
  code: string;
  name: string;
  onlineCount: number;
  maxUsers: number;
  speakerId: string | null;
  speakerName: string | null;
  startedAt: number | null;
}

export interface Participant {
  id: string;
  name: string;
  channelId: string;
  joinedAt: number;
  online: boolean;
  lastSeenAt: number;
  audioReady: boolean;
}

export interface SpeakerLockState {
  channelId: string;
  speakerId: string | null;
  speakerName: string | null;
  startedAt: number | null;
  maxHoldMs: number;
}

export interface RadioActivityEvent {
  id: string;
  type: 'join' | 'leave' | 'channel_switch' | 'ptt_start' | 'ptt_end' | 'ptt_timeout' | 'server_start';
  channelId?: string;
  actorName: string;
  detail: string;
  timestamp: number;
}

export interface ServerInfoResponse {
  appName: string;
  version: string;
  mode: NetworkMode;
  authRequired: boolean;
  channels: ChannelSummary[];
  maxUsersPerChannel: number;
  totalOnlineCount: number;
  participants: Participant[];
  activity: RadioActivityEvent[];
  server: {
    protocol: 'https' | 'http';
    port: number;
    hostname: string;
    joinUrl: string;
    lanAddresses: string[];
    tlsEnabled: boolean;
    turnConfigured: boolean;
    publicUrlConfigured: boolean;
    mdnsHint: string;
    uptimeSeconds: number;
    transportMode: TransportMode;
  };
  qrDataUrl: string;
}

// ---------- Client -> Server Messages ----------

export type ClientMessage =
  | {
      type: 'join';
      name: string;
      channelId?: string;
      clientId?: string;
      passcode?: string;
    }
  | {
      type: 'channel:switch';
      channelId: string;
    }
  | {
      type: 'leave';
    }
  | {
      type: 'audio:status';
      ready: boolean;
    }
  | {
      type: 'ptt:request';
      channelId: string;
    }
  | {
      type: 'ptt:release';
      channelId: string;
    }
  | {
      type: 'webrtc:offer';
      toPeerId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'webrtc:answer';
      toPeerId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'webrtc:ice';
      toPeerId: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'ping';
      ts: number;
    };

// ---------- Server -> Client Messages ----------

export type ServerMessage =
  | {
      type: 'welcome';
      peerId: string;
      mode: NetworkMode;
      channel: RadioChannel;
      channels: ChannelSummary[];
      maxUsers: number;
      participants: Participant[];
      speakerLock: SpeakerLockState;
      activity: RadioActivityEvent[];
      iceServers: RTCIceServer[];
      serverTime: number;
      transportMode: TransportMode;
    }
  | {
      type: 'channel:switched';
      channel: RadioChannel;
      channels: ChannelSummary[];
      participants: Participant[];
      speakerLock: SpeakerLockState;
    }
  | {
      type: 'channels:state';
      channels: ChannelSummary[];
      totalOnlineCount: number;
    }
  | {
      type: 'peer:joined';
      channelId: string;
      participant: Participant;
      participants: Participant[];
      activityEvent?: RadioActivityEvent;
    }
  | {
      type: 'peer:left';
      channelId: string;
      peerId: string;
      name: string;
      participants: Participant[];
      activityEvent?: RadioActivityEvent;
    }
  | {
      type: 'peer:updated';
      channelId: string;
      participant: Participant;
      participants: Participant[];
    }
  | {
      type: 'ptt:granted';
      channelId: string;
      speakerId: string;
      speakerName: string;
      startedAt: number;
      maxHoldMs: number;
      activityEvent?: RadioActivityEvent;
    }
  | {
      type: 'ptt:denied';
      channelId: string;
      reason: 'busy' | 'not_joined' | 'rate_limited' | 'wrong_channel';
      speakerId: string | null;
      speakerName: string | null;
    }
  | {
      type: 'ptt:released';
      channelId: string;
      previousSpeakerId: string | null;
      previousSpeakerName: string | null;
      reason: 'released' | 'disconnect' | 'timeout' | 'channel_switch';
      activityEvent?: RadioActivityEvent;
    }
  | {
      type: 'webrtc:offer';
      channelId: string;
      fromPeerId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'webrtc:answer';
      channelId: string;
      fromPeerId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'webrtc:ice';
      channelId: string;
      fromPeerId: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    }
  | {
      type: 'pong';
      ts: number;
      serverTime: number;
    };

export function sanitizeEmployeeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 2 || cleaned.length > 28) return null;
  return cleaned;
}

export function isValidChannelId(id: unknown): id is string {
  return typeof id === 'string' && CHANNELS.some((c) => c.enabled && c.id === id);
}
