import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  LogOut,
  Mic,
  MicOff,
  QrCode,
  Radio,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useRadioClient } from './client/hooks/useRadioClient.ts';
import { FMLogo } from './components/FMLogo.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { PushToTalkButton } from './components/PushToTalkButton.tsx';
import { CrewPanel } from './components/CrewPanel.tsx';
import { HostQrPanel } from './components/HostQrPanel.tsx';
import { SetupGuide } from './components/SetupGuide.tsx';

type AppTab = 'radio' | 'setup';

export default function App() {
  const radio = useRadioClient();
  const [activeTab, setActiveTab] = useState<AppTab>('radio');
  const [nameInput, setNameInput] = useState<string>(radio.savedName);
  const [passcodeInput, setPasscodeInput] = useState<string>('');

  useEffect(() => {
    if (!nameInput && radio.savedName) {
      setNameInput(radio.savedName);
    }
  }, [nameInput, radio.savedName]);

  // Spacebar push-to-talk on desktop / Windows dispatch PC
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isTypingTarget(e.target)) return;
      if (activeTab !== 'radio' || radio.connectionState !== 'connected') return;
      e.preventDefault();
      void radio.startTalking();
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTypingTarget(e.target)) return;
      if (radio.connectionState !== 'connected') return;
      e.preventDefault();
      radio.stopTalking();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [activeTab, radio]);

  const isConnected = radio.connectionState === 'connected';
  const isConnecting =
    radio.connectionState === 'connecting' || radio.connectionState === 'reconnecting';

  const handleConnectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    radio.connect(nameInput, passcodeInput);
  };

  const statusText = isConnected
    ? 'ONLINE'
    : radio.connectionState === 'reconnecting'
      ? 'RECONNECTING'
      : isConnecting
        ? 'CONNECTING'
        : 'OFFLINE';

  return (
    <div className="radio-grid-bg flex min-h-screen flex-col bg-[#070B12] text-slate-100">
      {/* Simple Industrial Header */}
      <header className="pt-safe sticky top-0 z-30 border-b border-slate-800/90 bg-[#0A0F19]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:h-16 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <FMLogo className="h-8 w-8 sm:h-9 sm:w-9" />
            <div className="min-w-0">
              <div className="truncate font-display text-lg font-bold leading-none tracking-[0.06em] text-white sm:text-xl">
                FM LOGISTICS
              </div>
              <div className="mt-0.5 truncate text-[10px] font-medium tracking-[0.08em] text-slate-400 sm:text-[11px]">
                {radio.mode === 'internet' ? 'INTERNET & WI-FI RADIO' : 'LOCAL WI-FI RADIO'}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>

            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'setup' ? 'radio' : 'setup')}
              aria-label={activeTab === 'setup' ? 'Back to radio' : 'Open QR code and setup'}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                activeTab === 'setup'
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-[#070B12] text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              {activeTab === 'setup' ? <Radio className="h-3.5 w-3.5" /> : <QrCode className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{activeTab === 'setup' ? 'Radio' : 'QR / Setup'}</span>
            </button>

            <div
              className={`flex items-center gap-1.5 font-mono text-xs font-semibold ${
                isConnected
                  ? 'text-emerald-400'
                  : isConnecting
                    ? 'text-amber-400'
                    : 'text-slate-400'
              }`}
              aria-live="polite"
            >
              {isConnected ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
              <span>{statusText}</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-10 pt-4 sm:px-6 sm:pt-6">
        <div className="mb-3 flex justify-end sm:hidden empty:hidden">
          <PWAInstallButton compact />
        </div>

        {activeTab === 'setup' ? (
          <SetupGuide />
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
            {/* Primary Mobile-First Radio Column */}
            <div className="space-y-4">
              {/* Employee Section */}
              <section
                aria-label="Employee login"
                className="rounded-2xl border border-slate-800 bg-[#0E141F] p-4"
              >
                {!isConnected ? (
                  <form onSubmit={handleConnectSubmit} className="space-y-3">
                    <div className="flex flex-col gap-3 sm:flex-row">
                      <input
                        id="employee-name"
                        type="text"
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        placeholder="Enter employee name"
                        maxLength={28}
                        autoComplete="name"
                        aria-label="Employee name"
                        className="min-h-[48px] flex-1 rounded-xl border border-slate-700 bg-[#070B12] px-4 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                      />

                      {radio.authRequired && (
                        <input
                          id="access-pin"
                          type="password"
                          inputMode="numeric"
                          value={passcodeInput}
                          onChange={(e) => setPasscodeInput(e.target.value)}
                          placeholder="PIN"
                          aria-label="Warehouse access PIN"
                          className="min-h-[48px] w-full rounded-xl border border-slate-700 bg-[#070B12] px-4 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:w-28"
                        />
                      )}

                      <button
                        type="submit"
                        disabled={isConnecting || nameInput.trim().length < 2}
                        className="min-h-[48px] shrink-0 whitespace-nowrap rounded-xl bg-emerald-600 px-7 text-sm font-semibold tracking-wide text-[#04140a] transition hover:bg-emerald-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
                      >
                        {isConnecting ? 'CONNECTING...' : 'CONNECT'}
                      </button>
                    </div>

                    {radio.connectionError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{radio.connectionError}</span>
                      </div>
                    )}
                  </form>
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-white">
                        {nameInput.trim() || radio.savedName}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-emerald-400">
                        {radio.channel.code} – {radio.channel.name}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={radio.disconnect}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 text-xs font-medium text-slate-200 transition hover:border-red-500/50 hover:text-red-300"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Leave</span>
                    </button>
                  </div>
                )}
              </section>

              {/* 5 Simple Channel Buttons */}
              <section aria-label="Channel selection">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {radio.channels.map((ch) => {
                    const isSelected = ch.id === radio.channel.id;
                    const someoneTalking = Boolean(ch.speakerName);

                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => radio.switchChannel(ch.id)}
                        aria-pressed={isSelected}
                        className={`flex min-h-[64px] flex-col items-start justify-between rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-500/15 text-white shadow-[0_0_20px_rgba(34,197,94,0.14)]'
                            : 'border-slate-800 bg-[#0E141F] text-slate-300 hover:border-slate-700 hover:text-white'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-1">
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              isSelected ? 'text-emerald-400' : 'text-slate-400'
                            }`}
                          >
                            {ch.code}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-slate-400">
                            <Users className="h-3 w-3" />
                            {ch.onlineCount}
                          </span>
                        </div>
                        <div className="w-full truncate font-display text-base font-bold tracking-[0.04em]">
                          {ch.name}
                        </div>
                        {someoneTalking && (
                          <div className="w-full truncate text-[10px] font-medium text-amber-300">
                            {ch.speakerName}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Microphone Warning */}
              {isConnected && radio.micError && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
                >
                  <div className="flex items-start gap-2">
                    <MicOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <span>{radio.micError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void radio.retryMicrophone()}
                    className="min-h-[36px] shrink-0 rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 font-medium text-amber-100"
                  >
                    Allow Mic
                  </button>
                </div>
              )}

              {/* Communication Section */}
              <section
                aria-label="Push to talk communication"
                className="rounded-2xl border border-slate-800 bg-[#0E141F] p-5 sm:p-6"
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3 text-xs">
                  <div className="font-display text-xl font-bold tracking-[0.04em] text-white">
                    {radio.channel.code} – {radio.channel.name}
                  </div>
                  <div className="font-mono tabular-nums text-emerald-400">
                    {radio.participants.length}/{radio.maxUsers} ONLINE
                  </div>
                </div>

                <div className="my-2">
                  <PushToTalkButton
                    connected={isConnected}
                    floorMode={radio.floorMode}
                    activeSpeakerName={radio.speakerLock.speakerName}
                    audioLevel={radio.audioLevel}
                    remoteAudioLevel={radio.remoteAudioLevel}
                    isPressing={radio.isPressingPtt}
                    txElapsedSec={radio.txElapsedSec}
                    onPressStart={() => void radio.startTalking()}
                    onPressEnd={radio.stopTalking}
                  />
                </div>

                {/* Simple Volume + Tone Strip */}
                <div className="flex items-center gap-3 border-t border-slate-800/80 pt-4">
                  <button
                    type="button"
                    onClick={() => radio.setVolume(radio.volume > 0 ? 0 : 1)}
                    aria-label={radio.volume > 0 ? 'Mute speaker' : 'Unmute speaker'}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 text-slate-300 hover:bg-slate-800"
                  >
                    {radio.volume > 0 ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-slate-500" />}
                  </button>

                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(radio.volume * 100)}
                    onChange={(e) => radio.setVolume(Number(e.target.value) / 100)}
                    aria-label="Speaker volume"
                    className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-slate-800 accent-emerald-500"
                  />

                  <button
                    type="button"
                    onClick={() => radio.setTonesEnabled(!radio.tonesEnabled)}
                    aria-pressed={radio.tonesEnabled}
                    aria-label="Toggle radio beep tones"
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition ${
                      radio.tonesEnabled
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-slate-700 bg-slate-800/60 text-slate-500'
                    }`}
                  >
                    {radio.tonesEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
                  </button>

                  <div
                    className="hidden h-10 items-center px-1 text-slate-400 sm:flex"
                    title={radio.micReady ? 'Microphone ready' : 'Microphone not ready'}
                  >
                    <Mic className={`h-4 w-4 ${radio.micReady ? 'text-emerald-400' : 'text-slate-600'}`} />
                  </div>
                </div>
              </section>
            </div>

            {/* Desktop Side Rail: Active Channel Crew & QR Access */}
            <aside className="hidden space-y-5 lg:block">
              <CrewPanel
                participants={radio.participants}
                selfId={radio.peerId}
                maxUsers={radio.maxUsers}
                speakerLock={radio.speakerLock}
                peerAudioStatus={radio.peerAudioStatus}
                activity={radio.activity}
              />
              <HostQrPanel compact />
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
