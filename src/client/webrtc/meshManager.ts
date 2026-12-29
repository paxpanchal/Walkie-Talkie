/**
 * Modular audio transport layer for FM Logistics Walkie-Talkie.
 *
 * Version 1 uses encrypted peer-to-peer WebRTC mesh (ideal for 2-10 Android
 * devices on the same warehouse Wi-Fi with zero cloud/internet dependency).
 *
 * Version 2 can implement the same AudioTransport interface backed by a
 * local SFU/media relay without rewriting the React UI or speaker-lock logic.
 */

export interface AudioTransportCallbacks {
  sendSignal: (
    msg:
      | { type: 'webrtc:offer'; toPeerId: string; sdp: RTCSessionDescriptionInit }
      | { type: 'webrtc:answer'; toPeerId: string; sdp: RTCSessionDescriptionInit }
      | { type: 'webrtc:ice'; toPeerId: string; candidate: RTCIceCandidateInit }
  ) => void;
  onRemoteStreamState?: (peerId: string, connected: boolean) => void;
  onLocalLevel?: (level: number) => void;
  onRemoteLevel?: (level: number) => void;
  onMicError?: (message: string) => void;
  onMicReadyChange?: (ready: boolean) => void;
}

export interface AudioTransport {
  ensureMicrophone(): Promise<boolean>;
  setTransmitting(active: boolean): void;
  setOutputVolume(volume: number): void;
  connectToPeer(peerId: string, polite?: boolean): Promise<void>;
  disconnectPeer(peerId: string): void;
  clearPeers(): void;
  handleOffer(fromPeerId: string, sdp: RTCSessionDescriptionInit): Promise<void>;
  handleAnswer(fromPeerId: string, sdp: RTCSessionDescriptionInit): Promise<void>;
  handleIce(fromPeerId: string, candidate: RTCIceCandidateInit): Promise<void>;
  setActiveSpeaker(speakerId: string | null): void;
  dispose(): void;
}

interface PeerRecord {
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  pendingIce: RTCIceCandidateInit[];
  remoteDescSet: boolean;
  remoteAnalyser: AnalyserNode | null;
  remoteSource: MediaStreamAudioSourceNode | null;
}

export class WebRTCMeshManager implements AudioTransport {
  private readonly selfId: string;
  private readonly iceServers: RTCIceServer[];
  private readonly callbacks: AudioTransportCallbacks;
  private readonly peers = new Map<string, PeerRecord>();

  private localStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private levelRafId: number | null = null;
  private activeSpeakerId: string | null = null;
  private outputVolume = 1;
  private transmitting = false;
  private disposed = false;

  constructor(
    selfId: string,
    iceServers: RTCIceServer[],
    callbacks: AudioTransportCallbacks
  ) {
    this.selfId = selfId;
    this.iceServers = iceServers;
    this.callbacks = callbacks;
    this.startLevelLoop();
  }

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.audioCtx = new AudioCtx();
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  public async ensureMicrophone(): Promise<boolean> {
    if (this.localStream && this.localStream.getAudioTracks().some((t) => t.readyState === 'live')) {
      this.callbacks.onMicReadyChange?.(true);
      return true;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onMicError?.(
        'Microphone API unavailable. Open this app over HTTPS (or localhost) in Chrome.'
      );
      this.callbacks.onMicReadyChange?.(false);
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });

      if (this.disposed) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }

      // Immediately mute until server grants PTT floor lock
      stream.getAudioTracks().forEach((track) => {
        track.enabled = this.transmitting;
      });

      this.localStream = stream;

      // Setup local microphone level analyser
      const ctx = this.getAudioContext();
      if (ctx) {
        try {
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.6;
          source.connect(analyser);
          this.localAnalyser = analyser;
        } catch {
          // Non-fatal
        }
      }

      // Attach live mic track to any existing peer connections
      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack) {
        for (const [peerId, record] of this.peers.entries()) {
          const sender = record.pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) {
            await sender.replaceTrack(audioTrack).catch(() => {});
          } else {
            record.pc.addTrack(audioTrack, stream);
            // Only the deterministic offerer triggers renegotiation
            if (this.selfId < peerId) {
              await this.createAndSendOffer(peerId, record);
            }
          }
        }
      }

      this.callbacks.onMicReadyChange?.(true);
      return true;
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      let msg = 'Could not access the microphone. Check browser permissions.';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        msg = 'Microphone permission denied. Allow mic access in Chrome site settings to talk.';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        msg = 'No microphone detected on this device. You can still listen to CH 1.';
      } else if (name === 'NotReadableError') {
        msg = 'Microphone is currently in use by another app.';
      } else if (name === 'SecurityError') {
        msg = 'HTTPS required for microphone access on mobile Wi-Fi.';
      }
      this.callbacks.onMicError?.(msg);
      this.callbacks.onMicReadyChange?.(false);
      return false;
    }
  }

  public setTransmitting(active: boolean): void {
    this.transmitting = active;
    if (!this.localStream) return;
    // Immediately enable/disable mic track transmission with zero renegotiation lag
    this.localStream.getAudioTracks().forEach((track) => {
      track.enabled = active;
    });
  }

  public setOutputVolume(volume: number): void {
    this.outputVolume = Math.max(0, Math.min(1, volume));
    for (const record of this.peers.values()) {
      record.audioEl.volume = this.outputVolume;
    }
  }

  public setActiveSpeaker(speakerId: string | null): void {
    this.activeSpeakerId = speakerId;
  }

  private createPeerRecord(peerId: string): PeerRecord {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 2,
      bundlePolicy: 'max-bundle',
    });

    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.volume = this.outputVolume;
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);

    const record: PeerRecord = {
      pc,
      audioEl,
      pendingIce: [],
      remoteDescSet: false,
      remoteAnalyser: null,
      remoteSource: null,
    };

    // Add local audio track if already acquired; otherwise add recvonly transceiver
    const localTrack = this.localStream?.getAudioTracks()[0];
    if (localTrack && this.localStream) {
      pc.addTrack(localTrack, this.localStream);
    } else {
      pc.addTransceiver('audio', { direction: 'sendrecv' });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.callbacks.sendSignal({
          type: 'webrtc:ice',
          toPeerId: peerId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (!stream) return;
      audioEl.srcObject = stream;
      void audioEl.play().catch(() => {
        // Android autoplay unlocks on next user tap
      });

      const ctx = this.getAudioContext();
      if (ctx && !record.remoteAnalyser) {
        try {
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.6;
          source.connect(analyser);
          record.remoteSource = source;
          record.remoteAnalyser = analyser;
        } catch {
          // non-fatal
        }
      }
    };

    pc.onconnectionstatechange = () => {
      const connected = pc.connectionState === 'connected';
      this.callbacks.onRemoteStreamState?.(peerId, connected);
      if (pc.connectionState === 'failed' && this.selfId < peerId) {
        void pc.restartIce?.();
      }
    };

    this.peers.set(peerId, record);
    return record;
  }

  private async createAndSendOffer(peerId: string, record: PeerRecord): Promise<void> {
    try {
      const offer = await record.pc.createOffer({ offerToReceiveAudio: true });
      await record.pc.setLocalDescription(offer);
      if (record.pc.localDescription) {
        this.callbacks.sendSignal({
          type: 'webrtc:offer',
          toPeerId: peerId,
          sdp: record.pc.localDescription.toJSON(),
        });
      }
    } catch {
      // Peer likely closed during offer negotiation
    }
  }

  public async connectToPeer(peerId: string): Promise<void> {
    if (this.disposed || peerId === this.selfId) return;
    const record = this.createPeerRecord(peerId);
    // Deterministic initiator prevents dual-offer glare in mesh topology
    if (this.selfId < peerId && record.pc.signalingState === 'stable') {
      await this.createAndSendOffer(peerId, record);
    }
  }

  public async handleOffer(fromPeerId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    if (this.disposed || fromPeerId === this.selfId) return;
    const record = this.createPeerRecord(fromPeerId);
    try {
      await record.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      record.remoteDescSet = true;
      await this.flushIce(record);

      const answer = await record.pc.createAnswer();
      await record.pc.setLocalDescription(answer);
      if (record.pc.localDescription) {
        this.callbacks.sendSignal({
          type: 'webrtc:answer',
          toPeerId: fromPeerId,
          sdp: record.pc.localDescription.toJSON(),
        });
      }
    } catch {
      // Ignore stale offer race
    }
  }

  public async handleAnswer(fromPeerId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    if (this.disposed) return;
    const record = this.peers.get(fromPeerId);
    if (!record) return;
    try {
      if (record.pc.signalingState !== 'have-local-offer') return;
      await record.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      record.remoteDescSet = true;
      await this.flushIce(record);
    } catch {
      // Ignore stale answer
    }
  }

  public async handleIce(fromPeerId: string, candidate: RTCIceCandidateInit): Promise<void> {
    if (this.disposed) return;
    const record = this.createPeerRecord(fromPeerId);
    if (!record.remoteDescSet) {
      record.pendingIce.push(candidate);
      return;
    }
    try {
      await record.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Ignore candidate errors during disconnect
    }
  }

  private async flushIce(record: PeerRecord): Promise<void> {
    while (record.pendingIce.length > 0) {
      const next = record.pendingIce.shift()!;
      try {
        await record.pc.addIceCandidate(new RTCIceCandidate(next));
      } catch {
        // Ignore stale candidate
      }
    }
  }

  public disconnectPeer(peerId: string): void {
    const record = this.peers.get(peerId);
    if (!record) return;
    this.peers.delete(peerId);
    try {
      record.remoteSource?.disconnect();
    } catch {
      // ignore
    }
    try {
      record.pc.ontrack = null;
      record.pc.onicecandidate = null;
      record.pc.onconnectionstatechange = null;
      record.pc.close();
    } catch {
      // ignore
    }
    record.audioEl.srcObject = null;
    record.audioEl.remove();
  }

  public clearPeers(): void {
    this.setTransmitting(false);
    this.activeSpeakerId = null;
    for (const peerId of Array.from(this.peers.keys())) {
      this.disconnectPeer(peerId);
    }
  }

  private readAnalyserRms(analyser: AnalyserNode): number {
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / data.length) * 3.2);
  }

  private startLevelLoop(): void {
    const tick = () => {
      if (this.disposed) return;
      if (this.transmitting && this.localAnalyser) {
        this.callbacks.onLocalLevel?.(this.readAnalyserRms(this.localAnalyser));
      } else {
        this.callbacks.onLocalLevel?.(0);
      }

      if (this.activeSpeakerId && this.activeSpeakerId !== this.selfId) {
        const speaker = this.peers.get(this.activeSpeakerId);
        if (speaker?.remoteAnalyser) {
          this.callbacks.onRemoteLevel?.(this.readAnalyserRms(speaker.remoteAnalyser));
        } else {
          this.callbacks.onRemoteLevel?.(0.18);
        }
      } else {
        this.callbacks.onRemoteLevel?.(0);
      }

      this.levelRafId = window.requestAnimationFrame(tick);
    };
    this.levelRafId = window.requestAnimationFrame(tick);
  }

  public dispose(): void {
    this.disposed = true;
    if (this.levelRafId !== null) {
      window.cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    for (const peerId of Array.from(this.peers.keys())) {
      this.disconnectPeer(peerId);
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}
