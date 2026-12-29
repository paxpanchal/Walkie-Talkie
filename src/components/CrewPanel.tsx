import React from 'react';
import { Mic, MicOff, Radio, Users } from 'lucide-react';
import type { Participant, RadioActivityEvent, SpeakerLockState } from '../shared/protocol.ts';

interface CrewPanelProps {
  participants: Participant[];
  selfId: string | null;
  maxUsers: number;
  speakerLock: SpeakerLockState;
  peerAudioStatus: Record<string, boolean>;
  activity: RadioActivityEvent[];
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export const CrewPanel: React.FC<CrewPanelProps> = ({
  participants,
  selfId,
  maxUsers,
  speakerLock,
  peerAudioStatus,
  activity,
}) => {
  return (
    <div className="space-y-6">
      {/* Connected Employees Roster */}
      <section aria-labelledby="crew-heading">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-emerald-400" />
            <h2 id="crew-heading" className="text-sm font-semibold text-slate-100">
              Connected Crew
            </h2>
          </div>
          <span className="font-mono text-xs tabular-nums text-emerald-400">
            {participants.length}/{maxUsers} Online
          </span>
        </div>

        {participants.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#0E141F] px-4 py-6 text-center text-sm text-slate-400">
            No employees connected on this channel yet.
          </div>
        ) : (
          <ul className="divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-[#0E141F]">
            {participants.map((person) => {
              const isSelf = person.id === selfId;
              const isSpeaking = speakerLock.speakerId === person.id;
              const audioLinked = isSelf ? person.audioReady : peerAudioStatus[person.id];

              return (
                <li
                  key={person.id}
                  className={`flex min-h-[56px] items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                    isSpeaking ? 'bg-emerald-500/10' : ''
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold ${
                        isSpeaking
                          ? 'bg-emerald-500 text-[#05140b]'
                          : isSelf
                            ? 'bg-slate-700 text-white'
                            : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {person.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-slate-100">
                          {person.name}
                        </span>
                        {isSelf && (
                          <span className="text-xs text-slate-400">(You)</span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-400">
                        <span className={person.online ? 'text-emerald-400' : 'text-slate-500'}>
                          {isSpeaking
                            ? 'Transmitting'
                            : person.online
                              ? 'Online'
                              : 'Offline'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {isSelf
                            ? person.audioReady
                              ? 'Mic Ready'
                              : 'Listen Only'
                            : audioLinked
                              ? 'Audio Linked'
                              : 'Negotiating'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {isSpeaking ? (
                      <Radio className="h-4 w-4 text-emerald-400" aria-label="Speaking now" />
                    ) : person.audioReady ? (
                      <Mic className="h-4 w-4 text-slate-500" aria-label="Microphone ready" />
                    ) : (
                      <MicOff className="h-4 w-4 text-slate-600" aria-label="Microphone unavailable" />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Live Radio Activity Log */}
      <section aria-labelledby="activity-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="activity-heading" className="text-sm font-semibold text-slate-100">
            Recent Activity
          </h2>
          <span className="text-xs text-slate-500">Session feed</span>
        </div>

        <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-800 bg-[#0E141F]">
          {activity.length === 0 ? (
            <p className="px-4 py-5 text-center text-xs text-slate-500">
              Channel events appear here once connected.
            </p>
          ) : (
            <ul className="divide-y divide-slate-800/70">
              {activity.slice(0, 12).map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium text-slate-200">{item.actorName}</span>
                    <span className="mx-1.5 text-slate-600">·</span>
                    <span className="text-slate-400">{item.detail}</span>
                  </div>
                  <span className="shrink-0 font-mono tabular-nums text-slate-500">
                    {formatTime(item.timestamp)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
};
