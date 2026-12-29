import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CHANNELS,
  DEFAULT_CHANNEL_ID,
  MAX_USERS_PER_CHANNEL,
  isValidChannelId,
  sanitizeEmployeeName,
  type ChannelSummary,
  type NetworkMode,
  type Participant,
  type RadioActivityEvent,
  type RadioChannel,
  type ServerMessage,
  type SpeakerLockState,
} from '../../shared/protocol.ts';
import { radioTones, triggerHaptic } from '../audio/radioTones.ts';
import { WebRTCMeshManager, type AudioTransport } from '../webrtc/meshManager.ts';

const STORAGE_NAME_KEY = 'fm_radio_employee_name';
const STORAGE_CLIENT_ID_KEY = 'fm_radio_client_id';
const STORAGE_CHANNEL_KEY = 'fm_radio_channel_id';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type RadioFloorMode = 'idle' | 'transmitting' | 'receiving' | 'busy';

function defaultSummaries(): ChannelSummary[] {
  return CHANNELS.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    onlineCount: 0,
    maxUsers: MAX_USERS_PER_CHANNEL,
    speakerId: null,
    speakerName: null,
    startedAt: null,
  }));
}

function getOrCreateClientId(): string {
  try {
    const existing = localStorage.getItem(STORAGE_CLIENT_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) return existing;
    const generated = `fm_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(STORAGE_CLIENT_ID_KEY, generated);
    return generated;
  } catch {
    return `fm_${Math.random().toString(36).slice(2, 12)}`;
  }
}

function getWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function useRadioClient() {
  const [savedName, setSavedName] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_NAME_KEY) || '';
    } catch {
      return '';
    }
  });

  const [selectedChannelId, setSelectedChannelId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_CHANNEL_KEY);
      return isValidChannelId(saved) ? saved : DEFAULT_CHANNEL_ID;
    } catch {
      return DEFAULT_CHANNEL_ID;
    }
  });

  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [mode, setMode] = useState<NetworkMode>('lan');
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [peerId, setPeerId] = useState<string | null>(null);
  const [channel, setChannel] = useState<RadioChannel>(() => {
    const found = CHANNELS.find((c) => c.id === selectedChannelId);
    return found ?? CHANNELS[0];
  });
  const [channels, setChannels] = useState<ChannelSummary[]>(defaultSummaries);
  const [maxUsers, setMaxUsers] = useState<number>(MAX_USERS_PER_CHANNEL);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [activity, setActivity] = useState<RadioActivityEvent[]>([]);
  const [speakerLock, setSpeakerLock] = useState<SpeakerLockState>({
    channelId: selectedChannelId,
    speakerId: null,
    speakerName: null,
    startedAt: null,
    maxHoldMs: 60_000,
  });

  const [busyFlash, setBusyFlash] = useState(false);
  const [isPressingPtt, setIsPressingPtt] = useState(false);
  const [micReady, setMicReady] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [remoteAudioLevel, setRemoteAudioLevel] = useState(0);
  const [volume, setVolumeState] = useState(1);
  const [tonesEnabled, setTonesEnabledState] = useState(true);
  const [peerAudioStatus, setPeerAudioStatus] = useState<Record<string, boolean>>({});
  const [txElapsedSec, setTxElapsedSec] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const transportRef = useRef<AudioTransport | null>(null);
  const shouldReconnectRef = useRef(false);
  const activeNameRef = useRef<string>('');
  const activePasscodeRef = useRef<string>('');
  const activeChannelIdRef = useRef<string>(selectedChannelId);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const pingTimerRef = useRef<number | null>(null);
  const busyTimerRef = useRef<number | null>(null);
  const clientIdRef = useRef<string>(getOrCreateClientId());
  const peerIdRef = useRef<string | null>(null);
  const holdingPttRef = useRef(false);

  useEffect(() => {
    peerIdRef.current = peerId;
  }, [peerId]);

  useEffect(() => {
    activeChannelIdRef.current = channel.id;
  }, [channel.id]);

  // Fetch initial server mode & auth requirement (works offline with fallback)
  useEffect(() => {
    let active = true;
    fetch('/api/health', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (data.mode === 'internet' || data.mode === 'lan') setMode(data.mode);
        if (typeof data.authRequired === 'boolean') setAuthRequired(data.authRequired);
      })
      .catch(() => {
        // Offline / server starting — keep defaults
      });
    return () => {
      active = false;
    };
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const teardownTransport = useCallback(() => {
    if (transportRef.current) {
      transportRef.current.dispose();
      transportRef.current = null;
    }
    setPeerAudioStatus({});
    setAudioLevel(0);
    setRemoteAudioLevel(0);
    setMicReady(false);
  }, []);

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
  }, []);

  const appendActivity = useCallback((event?: RadioActivityEvent) => {
    if (!event) return;
    setActivity((prev) => {
      if (prev.some((e) => e.id === event.id)) return prev;
      return [event, ...prev].slice(0, 30);
    });
  }, []);

  const flashBusy = useCallback(() => {
    setBusyFlash(true);
    radioTones.playBusyTone();
    triggerHaptic([35, 30, 35]);
    if (busyTimerRef.current !== null) {
      window.clearTimeout(busyTimerRef.current);
    }
    busyTimerRef.current = window.setTimeout(() => {
      setBusyFlash(false);
    }, 1100);
  }, []);

  const openSocket = useCallback(
    (nameToJoin: string, channelToJoin: string, passcode: string, isReconnect = false) => {
      clearTimers();
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      setConnectionState(isReconnect ? 'reconnecting' : 'connecting');
      setConnectionError(null);

      let ws: WebSocket;
      try {
        ws = new WebSocket(getWebSocketUrl());
      } catch {
        setConnectionState('disconnected');
        setConnectionError('Unable to open radio connection.');
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        sendWs({
          type: 'join',
          name: nameToJoin,
          channelId: channelToJoin,
          clientId: clientIdRef.current,
          passcode: passcode || undefined,
        });

        pingTimerRef.current = window.setInterval(() => {
          sendWs({ type: 'ping', ts: Date.now() });
        }, 5000);
      };

      ws.onmessage = async (event) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(event.data) as ServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'welcome': {
            peerIdRef.current = msg.peerId;
            activeChannelIdRef.current = msg.channel.id;
            setPeerId(msg.peerId);
            setMode(msg.mode);
            setChannel(msg.channel);
            setSelectedChannelId(msg.channel.id);
            setChannels(msg.channels);
            setMaxUsers(msg.maxUsers);
            setParticipants(msg.participants);
            setSpeakerLock(msg.speakerLock);
            setActivity(msg.activity);
            setConnectionState('connected');
            setConnectionError(null);
            radioTones.playConnected();

            try {
              localStorage.setItem(STORAGE_NAME_KEY, nameToJoin);
              localStorage.setItem(STORAGE_CHANNEL_KEY, msg.channel.id);
              setSavedName(nameToJoin);
            } catch {
              // ignore storage errors
            }

            teardownTransport();
            const manager = new WebRTCMeshManager(msg.peerId, msg.iceServers, {
              sendSignal: (signal) => sendWs(signal),
              onRemoteStreamState: (remoteId, connected) => {
                setPeerAudioStatus((prev) => ({ ...prev, [remoteId]: connected }));
              },
              onLocalLevel: (lvl) => setAudioLevel(lvl),
              onRemoteLevel: (lvl) => setRemoteAudioLevel(lvl),
              onMicError: (errText) => setMicError(errText),
              onMicReadyChange: (ready) => {
                setMicReady(ready);
                if (ready) setMicError(null);
                sendWs({ type: 'audio:status', ready });
              },
            });
            manager.setOutputVolume(volume);
            manager.setActiveSpeaker(msg.speakerLock.speakerId);
            transportRef.current = manager;

            await manager.ensureMicrophone();

            for (const p of msg.participants) {
              if (p.id !== msg.peerId) {
                void manager.connectToPeer(p.id);
              }
            }
            break;
          }

          case 'channels:state': {
            setChannels(msg.channels);
            break;
          }

          case 'channel:switched': {
            activeChannelIdRef.current = msg.channel.id;
            setChannel(msg.channel);
            setSelectedChannelId(msg.channel.id);
            setChannels(msg.channels);
            setParticipants(msg.participants);
            setSpeakerLock(msg.speakerLock);
            setPeerAudioStatus({});
            setBusyFlash(false);
            holdingPttRef.current = false;
            setIsPressingPtt(false);

            try {
              localStorage.setItem(STORAGE_CHANNEL_KEY, msg.channel.id);
            } catch {
              // ignore
            }

            if (transportRef.current) {
              transportRef.current.clearPeers();
              transportRef.current.setActiveSpeaker(msg.speakerLock.speakerId);
              for (const p of msg.participants) {
                if (p.id !== peerIdRef.current) {
                  void transportRef.current.connectToPeer(p.id);
                }
              }
            }
            break;
          }

          case 'peer:joined': {
            if (msg.channelId !== activeChannelIdRef.current) return;
            setParticipants(msg.participants);
            appendActivity(msg.activityEvent);
            if (msg.participant.id !== peerIdRef.current) {
              void transportRef.current?.connectToPeer(msg.participant.id);
            }
            break;
          }

          case 'peer:left': {
            if (msg.channelId !== activeChannelIdRef.current) return;
            setParticipants(msg.participants);
            appendActivity(msg.activityEvent);
            transportRef.current?.disconnectPeer(msg.peerId);
            setPeerAudioStatus((prev) => {
              const next = { ...prev };
              delete next[msg.peerId];
              return next;
            });
            break;
          }

          case 'peer:updated': {
            if (msg.channelId !== activeChannelIdRef.current) return;
            setParticipants(msg.participants);
            break;
          }

          case 'ptt:granted': {
            if (msg.channelId !== activeChannelIdRef.current) return;
            const isSelf = msg.speakerId === peerIdRef.current;
            setSpeakerLock({
              channelId: msg.channelId,
              speakerId: msg.speakerId,
              speakerName: msg.speakerName,
              startedAt: msg.startedAt,
              maxHoldMs: msg.maxHoldMs,
            });
            appendActivity(msg.activityEvent);
            transportRef.current?.setActiveSpeaker(msg.speakerId);

            if (isSelf) {
              if (!holdingPttRef.current) {
                transportRef.current?.setTransmitting(false);
                sendWs({ type: 'ptt:release', channelId: msg.channelId });
                return;
              }
              transportRef.current?.setTransmitting(true);
              radioTones.playTransmitStart();
              triggerHaptic(28);
            } else {
              transportRef.current?.setTransmitting(false);
              radioTones.playReceiveStart();
            }
            break;
          }

          case 'ptt:denied': {
            if (msg.channelId !== activeChannelIdRef.current) return;
            if (msg.reason === 'busy') {
              setSpeakerLock((prev) => ({
                ...prev,
                speakerId: msg.speakerId,
                speakerName: msg.speakerName,
              }));
              flashBusy();
            }
            setIsPressingPtt(false);
            holdingPttRef.current = false;
            transportRef.current?.setTransmitting(false);
            break;
          }

          case 'ptt:released': {
            if (msg.channelId !== activeChannelIdRef.current) return;
            const wasSelf = msg.previousSpeakerId === peerIdRef.current;
            setSpeakerLock((prev) => ({
              ...prev,
              speakerId: null,
              speakerName: null,
              startedAt: null,
            }));
            appendActivity(msg.activityEvent);
            transportRef.current?.setTransmitting(false);
            transportRef.current?.setActiveSpeaker(null);
            if (wasSelf || msg.previousSpeakerId) {
              radioTones.playRogerBeep();
            }
            if (wasSelf) {
              setIsPressingPtt(false);
              holdingPttRef.current = false;
              triggerHaptic(18);
            }
            break;
          }

          case 'webrtc:offer': {
            if (msg.channelId !== activeChannelIdRef.current) return;
            await transportRef.current?.handleOffer(msg.fromPeerId, msg.sdp);
            break;
          }

          case 'webrtc:answer': {
            if (msg.channelId !== activeChannelIdRef.current) return;
            await transportRef.current?.handleAnswer(msg.fromPeerId, msg.sdp);
            break;
          }

          case 'webrtc:ice': {
            if (msg.channelId !== activeChannelIdRef.current) return;
            await transportRef.current?.handleIce(msg.fromPeerId, msg.candidate);
            break;
          }

          case 'error': {
            setConnectionError(msg.message);
            if (
              msg.code === 'CHANNEL_FULL' ||
              msg.code === 'INVALID_NAME' ||
              msg.code === 'AUTH_REQUIRED'
            ) {
              shouldReconnectRef.current = false;
              setConnectionState('disconnected');
            }
            break;
          }

          default:
            break;
        }
      };

      ws.onerror = () => {
        setConnectionError('Unable to reach the radio server.');
      };

      ws.onclose = () => {
        clearTimers();
        transportRef.current?.setTransmitting(false);
        holdingPttRef.current = false;
        setIsPressingPtt(false);
        setSpeakerLock((prev) => ({
          ...prev,
          speakerId: null,
          speakerName: null,
          startedAt: null,
        }));

        if (shouldReconnectRef.current && activeNameRef.current) {
          const attempt = reconnectAttemptRef.current;
          reconnectAttemptRef.current = attempt + 1;
          const delayMs = Math.min(8000, 1000 * Math.pow(1.6, attempt));
          setConnectionState('reconnecting');
          reconnectTimerRef.current = window.setTimeout(() => {
            if (shouldReconnectRef.current && activeNameRef.current) {
              openSocket(
                activeNameRef.current,
                activeChannelIdRef.current,
                activePasscodeRef.current,
                true
              );
            }
          }, delayMs);
        } else {
          teardownTransport();
          setConnectionState('disconnected');
          setPeerId(null);
          setParticipants([]);
        }
      };
    },
    [appendActivity, clearTimers, flashBusy, sendWs, teardownTransport, volume]
  );

  const connect = useCallback(
    (rawName: string, passcode = '') => {
      const clean = sanitizeEmployeeName(rawName);
      if (!clean) {
        setConnectionError('Enter your name (2–28 characters) to connect.');
        return;
      }
      radioTones.unlock();
      activeNameRef.current = clean;
      activePasscodeRef.current = passcode.trim();
      shouldReconnectRef.current = true;
      reconnectAttemptRef.current = 0;
      openSocket(clean, activeChannelIdRef.current, activePasscodeRef.current, false);
    },
    [openSocket]
  );

  const disconnect = useCallback(() => {
    shouldReconnectRef.current = false;
    holdingPttRef.current = false;
    setIsPressingPtt(false);
    clearTimers();
    if (wsRef.current) {
      try {
        sendWs({ type: 'leave' });
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    teardownTransport();
    setConnectionState('disconnected');
    setPeerId(null);
    setParticipants([]);
    setSpeakerLock((prev) => ({
      ...prev,
      speakerId: null,
      speakerName: null,
      startedAt: null,
    }));
    radioTones.playDisconnected();
  }, [clearTimers, sendWs, teardownTransport]);

  const stopTalking = useCallback(() => {
    const wasHolding = holdingPttRef.current;
    holdingPttRef.current = false;
    setIsPressingPtt(false);
    transportRef.current?.setTransmitting(false);

    if (wasHolding || speakerLock.speakerId === peerIdRef.current) {
      sendWs({ type: 'ptt:release', channelId: activeChannelIdRef.current });
    }
  }, [sendWs, speakerLock.speakerId]);

  const switchChannel = useCallback(
    (targetId: string) => {
      if (!isValidChannelId(targetId)) return;
      const targetMeta = CHANNELS.find((c) => c.id === targetId)!;

      // Immediately stop any active transmission before switching
      if (holdingPttRef.current || speakerLock.speakerId === peerIdRef.current) {
        stopTalking();
      }

      if (connectionState !== 'connected') {
        activeChannelIdRef.current = targetId;
        setSelectedChannelId(targetId);
        setChannel(targetMeta);
        try {
          localStorage.setItem(STORAGE_CHANNEL_KEY, targetId);
        } catch {
          // ignore
        }
        return;
      }

      if (targetId === activeChannelIdRef.current) return;
      transportRef.current?.clearPeers();
      sendWs({ type: 'channel:switch', channelId: targetId });
      triggerHaptic(16);
    },
    [connectionState, sendWs, speakerLock.speakerId, stopTalking]
  );

  const startTalking = useCallback(async () => {
    if (connectionState !== 'connected') return;
    radioTones.unlock();

    if (speakerLock.speakerId && speakerLock.speakerId !== peerIdRef.current) {
      flashBusy();
      return;
    }

    holdingPttRef.current = true;
    setIsPressingPtt(true);

    if (transportRef.current) {
      const ok = await transportRef.current.ensureMicrophone();
      if (!ok) {
        holdingPttRef.current = false;
        setIsPressingPtt(false);
        return;
      }
    }

    if (!holdingPttRef.current) return;
    sendWs({ type: 'ptt:request', channelId: activeChannelIdRef.current });
  }, [connectionState, flashBusy, sendWs, speakerLock.speakerId]);

  const retryMicrophone = useCallback(async () => {
    setMicError(null);
    if (!transportRef.current) return;
    await transportRef.current.ensureMicrophone();
  }, []);

  const setVolume = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolumeState(clamped);
    transportRef.current?.setOutputVolume(clamped);
  }, []);

  const setTonesEnabled = useCallback((enabled: boolean) => {
    setTonesEnabledState(enabled);
    radioTones.enabled = enabled;
  }, []);

  useEffect(() => {
    if (!speakerLock.startedAt) {
      setTxElapsedSec(0);
      return;
    }
    const update = () => {
      setTxElapsedSec(Math.max(0, (Date.now() - speakerLock.startedAt!) / 1000));
    };
    update();
    const id = window.setInterval(update, 100);
    return () => window.clearInterval(id);
  }, [speakerLock.startedAt]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden && holdingPttRef.current) {
        stopTalking();
      }
    };
    const handleBlur = () => {
      if (holdingPttRef.current) {
        stopTalking();
      }
    };
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [stopTalking]);

  useEffect(() => {
    return () => {
      shouldReconnectRef.current = false;
      clearTimers();
      if (busyTimerRef.current !== null) window.clearTimeout(busyTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
      teardownTransport();
    };
  }, [clearTimers, teardownTransport]);

  const isTransmitting =
    connectionState === 'connected' && speakerLock.speakerId === peerId && peerId !== null;
  const isReceiving =
    connectionState === 'connected' &&
    speakerLock.speakerId !== null &&
    speakerLock.speakerId !== peerId;

  const floorMode: RadioFloorMode = isTransmitting
    ? 'transmitting'
    : busyFlash
      ? 'busy'
      : isReceiving
        ? 'receiving'
        : 'idle';

  return {
    savedName,
    connectionState,
    connectionError,
    mode,
    authRequired,
    peerId,
    channel,
    channels,
    selectedChannelId,
    maxUsers,
    participants,
    activity,
    speakerLock,
    floorMode,
    isPressingPtt,
    micReady,
    micError,
    audioLevel,
    remoteAudioLevel,
    volume,
    tonesEnabled,
    peerAudioStatus,
    txElapsedSec,
    connect,
    disconnect,
    switchChannel,
    startTalking,
    stopTalking,
    retryMicrophone,
    setVolume,
    setTonesEnabled,
  };
}
