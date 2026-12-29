import React, { useCallback, useRef } from 'react';
import { Mic, MicOff, Radio, Volume2 } from 'lucide-react';
import type { RadioFloorMode } from '../client/hooks/useRadioClient.ts';

interface PushToTalkButtonProps {
  connected: boolean;
  floorMode: RadioFloorMode;
  activeSpeakerName: string | null;
  audioLevel: number;
  remoteAudioLevel: number;
  isPressing: boolean;
  txElapsedSec: number;
  onPressStart: () => void;
  onPressEnd: () => void;
}

export const PushToTalkButton: React.FC<PushToTalkButtonProps> = ({
  connected,
  floorMode,
  activeSpeakerName,
  audioLevel,
  remoteAudioLevel,
  isPressing,
  txElapsedSec,
  onPressStart,
  onPressEnd,
}) => {
  const activePointerId = useRef<number | null>(null);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!connected) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      if (activePointerId.current !== null) return;
      activePointerId.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      onPressStart();
    },
    [connected, onPressStart]
  );

  const handlePointerEnd = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (activePointerId.current !== null && e.pointerId !== activePointerId.current) {
        return;
      }
      activePointerId.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      onPressEnd();
    },
    [onPressEnd]
  );

  const activeLevel =
    floorMode === 'transmitting' ? audioLevel : floorMode === 'receiving' ? remoteAudioLevel : 0;

  const ringScale = 1 + Math.min(0.14, activeLevel * 0.16);

  // Derived visual states (pair color with explicit text + icon)
  let statusHeading = 'OFFLINE';
  let statusSub = 'Connect to start talking';
  let buttonLabel = 'OFFLINE';
  let ringColor = 'border-slate-800';
  let buttonStyle =
    'bg-[#111827] border-slate-700/80 text-slate-500 cursor-not-allowed shadow-inner';
  let labelColor = 'text-slate-500';
  let subColor = 'text-slate-500';

  if (connected) {
    if (floorMode === 'transmitting') {
      statusHeading = 'TRANSMITTING';
      statusSub = `On air · ${txElapsedSec.toFixed(1)}s`;
      buttonLabel = 'RELEASE TO STOP';
      ringColor = 'border-emerald-400/80';
      buttonStyle =
        'bg-gradient-to-b from-emerald-400 to-emerald-600 border-emerald-200/80 text-[#05140b] shadow-[0_0_52px_rgba(34,197,94,0.58),inset_0_2px_14px_rgba(255,255,255,0.45)] scale-[0.97]';
      labelColor = 'text-emerald-400';
      subColor = 'text-emerald-300/90';
    } else if (floorMode === 'busy') {
      statusHeading = 'CHANNEL BUSY';
      statusSub = activeSpeakerName ? `${activeSpeakerName} is speaking` : 'Channel locked';
      buttonLabel = 'CHANNEL BUSY';
      ringColor = 'border-red-500/80';
      buttonStyle =
        'bg-gradient-to-b from-red-950/90 to-[#1a0b0e] border-red-500/75 text-red-300 shadow-[0_0_32px_rgba(239,68,68,0.28)]';
      labelColor = 'text-red-400';
      subColor = 'text-red-300/85';
    } else if (floorMode === 'receiving') {
      statusHeading = 'RECEIVING';
      statusSub = activeSpeakerName ? `${activeSpeakerName} · ${txElapsedSec.toFixed(1)}s` : 'Incoming voice';
      buttonLabel = 'CHANNEL BUSY';
      ringColor = 'border-amber-400/75';
      buttonStyle =
        'bg-gradient-to-b from-[#231d0e] to-[#13110c] border-amber-400/70 text-amber-300 shadow-[0_0_36px_rgba(245,158,11,0.26)]';
      labelColor = 'text-amber-300';
      subColor = 'text-amber-200/85';
    } else {
      statusHeading = 'READY';
      statusSub = 'Hold button to speak';
      buttonLabel = isPressing ? 'CONNECTING...' : 'HOLD TO TALK';
      ringColor = 'border-emerald-500/35';
      buttonStyle =
        'bg-gradient-to-b from-[#172133] to-[#0c121d] border-emerald-500/55 text-emerald-400 shadow-[0_14px_34px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.08)] hover:border-emerald-400/80 active:scale-[0.97]';
      labelColor = 'text-emerald-400';
      subColor = 'text-slate-400';
    }
  }

  return (
    <div className="flex flex-col items-center justify-center py-4">
      {/* Live Transmission State Readout */}
      <div className="mb-5 text-center" aria-live="polite">
        <div
          className={`font-display text-3xl font-bold tracking-[0.06em] sm:text-4xl ${labelColor}`}
        >
          {statusHeading}
        </div>
        <p className={`mt-1 min-h-[20px] font-mono text-xs tabular-nums ${subColor}`}>
          {statusSub}
        </p>
      </div>

      {/* Concentric Industrial Push-to-Talk Assembly */}
      <div className="relative flex h-[252px] w-[252px] items-center justify-center sm:h-[276px] sm:w-[276px]">
        {/* Expanding transmit / receive wave rings */}
        {connected && (floorMode === 'transmitting' || floorMode === 'receiving') && (
          <>
            <span
              className={`animate-ptt-wave pointer-events-none absolute inset-3 rounded-full border-2 ${
                floorMode === 'transmitting' ? 'border-emerald-400/60' : 'border-amber-400/55'
              }`}
            />
            <span
              className={`animate-ptt-wave-delayed pointer-events-none absolute inset-3 rounded-full border ${
                floorMode === 'transmitting' ? 'border-emerald-400/40' : 'border-amber-400/35'
              }`}
            />
          </>
        )}

        {/* Audio-reactive outer bezel ring */}
        <div
          className={`pointer-events-none absolute inset-1 rounded-full border-2 transition-transform duration-75 ${ringColor}`}
          style={{
            transform: `scale(${ringScale})`,
          }}
        />

        {/* Machined dark outer housing ring */}
        <div className="pointer-events-none absolute inset-4 rounded-full border border-slate-800 bg-[#0A0F18] shadow-[inset_0_4px_14px_rgba(0,0,0,0.85)]" />

        {/* Subtle tick marks around the dial */}
        <svg
          viewBox="0 0 240 240"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-45"
          aria-hidden="true"
        >
          {Array.from({ length: 24 }).map((_, i) => {
            const angle = (i * 15 * Math.PI) / 180;
            const r1 = i % 3 === 0 ? 105 : 108;
            const r2 = 114;
            const x1 = 120 + Math.cos(angle) * r1;
            const y1 = 120 + Math.sin(angle) * r1;
            const x2 = 120 + Math.cos(angle) * r2;
            const y2 = 120 + Math.sin(angle) * r2;
            return (
              <line
                key={i}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={
                  floorMode === 'transmitting'
                    ? '#22C55E'
                    : floorMode === 'receiving'
                      ? '#F59E0B'
                      : floorMode === 'busy'
                        ? '#EF4444'
                        : '#475569'
                }
                strokeWidth={i % 3 === 0 ? 2 : 1}
              />
            );
          })}
        </svg>

        {/* Primary Circular PTT Button */}
        <button
          type="button"
          disabled={!connected}
          aria-label={
            !connected
              ? 'Push to talk disabled while disconnected'
              : floorMode === 'transmitting'
                ? 'Release to stop transmitting'
                : 'Hold to transmit voice on Channel 1 General Floor'
          }
          aria-pressed={floorMode === 'transmitting'}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onContextMenu={(e) => e.preventDefault()}
          className={`ptt-select-none relative z-10 flex h-[186px] w-[186px] flex-col items-center justify-center rounded-full border-[3px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-400/50 sm:h-[204px] sm:w-[204px] ${buttonStyle}`}
        >
          {!connected ? (
            <MicOff className="mb-2.5 h-12 w-12 stroke-[1.75]" />
          ) : floorMode === 'receiving' ? (
            <Volume2 className="mb-2.5 h-12 w-12 stroke-[2]" />
          ) : floorMode === 'busy' ? (
            <Radio className="mb-2.5 h-12 w-12 stroke-[2]" />
          ) : (
            <Mic className="mb-2.5 h-12 w-12 stroke-[2.2]" />
          )}

          <span className="font-display text-xl font-bold tracking-[0.08em] sm:text-2xl">
            {buttonLabel}
          </span>
        </button>
      </div>

      {/* Live level bar meter */}
      <div className="mt-5 flex h-6 items-end justify-center gap-1" aria-hidden="true">
        {Array.from({ length: 14 }).map((_, idx) => {
          const threshold = (idx + 1) / 14;
          const isLit = activeLevel >= threshold * 0.85 && (floorMode === 'transmitting' || floorMode === 'receiving');
          const barColor =
            floorMode === 'transmitting'
              ? isLit
                ? idx >= 11
                  ? 'bg-emerald-300'
                  : 'bg-emerald-500'
                : 'bg-slate-800'
              : floorMode === 'receiving'
                ? isLit
                  ? 'bg-amber-400'
                  : 'bg-slate-800'
                : 'bg-slate-800/70';

          return (
            <span
              key={idx}
              className={`w-1.5 rounded-sm transition-all duration-75 ${barColor}`}
              style={{
                height: `${8 + Math.round(Math.sin(((idx + 1) / 14) * Math.PI) * 14)}px`,
              }}
            />
          );
        })}
      </div>
    </div>
  );
};
