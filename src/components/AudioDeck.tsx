import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Download,
  Volume2,
  VolumeX,
  AlertCircle,
  Loader2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  CheckCircle2,
  Headphones,
} from 'lucide-react';
import broadcastCoverImg from '../assets/images/episode_broadcast_cover_1795875501959.jpg';

interface AudioDeckProps {
  audioUrl: string | null;
  topic: string;
  language: string;
  durationTarget: string;
  sourceFileName?: string;
  loadedFromCache?: boolean;
  isLoadingAudio: boolean;
  loadingLabel?: string;
  onDownload: () => Promise<void>;
  isDownloading: boolean;
  onGenerateMissingAudio?: () => Promise<void>;
}

const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;
const WAVEFORM_BAR_COUNT = 56;

function buildDeterministicWaveform(seedText: string): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const bars: number[] = [];
  for (let i = 0; i < WAVEFORM_BAR_COUNT; i++) {
    hash = Math.imul(hash ^ (i + 17), 1664525) + 1013904223;
    const normalized = ((hash >>> 0) % 1000) / 1000;
    // Shape with a gentle broadcast envelope so the center feels dynamic and natural
    const envelope = 0.45 + 0.55 * Math.sin(((i + 1) / (WAVEFORM_BAR_COUNT + 1)) * Math.PI);
    const height = Math.round((0.22 + normalized * 0.78 * envelope) * 100);
    bars.push(Math.max(18, Math.min(100, height)));
  }
  return bars;
}

export function AudioDeck({
  audioUrl,
  topic,
  language,
  durationTarget,
  sourceFileName,
  loadedFromCache = false,
  isLoadingAudio,
  loadingLabel = 'Synthesizing studio audio...',
  onDownload,
  isDownloading,
  onGenerateMissingAudio,
}: AudioDeckProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const waveformRef = useRef<HTMLDivElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [coverFailed, setCoverFailed] = useState(false);

  const waveformBars = useMemo(() => buildDeterministicWaveform(topic || 'gyanpod'), [topic]);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
      audioRef.current.muted = isMuted;
    }
  }, [audioUrl]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      try {
        await el.play();
        setIsPlaying(true);
      } catch (err) {
        console.error('Playback failed:', err);
        setIsPlaying(false);
      }
    }
  };

  const skipBy = (deltaSeconds: number) => {
    const el = audioRef.current;
    if (!el || !duration) return;
    const next = Math.max(0, Math.min(duration, el.currentTime + deltaSeconds));
    el.currentTime = next;
    setCurrentTime(next);
  };

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    if (audioRef.current) {
      audioRef.current.muted = next;
    }
  };

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!audioRef.current || !duration || !waveformRef.current) return;
    const rect = waveformRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const nextTime = ratio * duration;
    audioRef.current.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handleRangeSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number(e.target.value);
    if (audioRef.current) {
      audioRef.current.currentTime = nextTime;
    }
    setCurrentTime(nextTime);
  };

  const cyclePlaybackRate = () => {
    const idx = PLAYBACK_RATES.indexOf(playbackRate as (typeof PLAYBACK_RATES)[number]);
    const nextRate = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    setPlaybackRate(nextRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate;
    }
  };

  const formatTime = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <section
      aria-label="Broadcast Studio Stage"
      className="relative overflow-hidden rounded-3xl bg-[#0b1120] text-slate-100 border border-slate-800/90 shadow-xl shadow-slate-950/15"
    >
      {/* Subtle architectural ambient highlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full bg-blue-600/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-28 -left-20 w-80 h-80 rounded-full bg-amber-500/8 blur-3xl"
      />

      <div className="relative z-10 p-6 sm:p-8 lg:p-9 grid lg:grid-cols-12 gap-7 lg:gap-9 items-center">
        {/* Episode Sculptural Cover Art */}
        <div className="lg:col-span-3 flex items-center gap-5 lg:block">
          <div className="relative w-24 h-24 sm:w-28 sm:h-28 lg:w-full lg:h-auto lg:aspect-square rounded-2xl overflow-hidden border border-white/10 bg-slate-900 shrink-0 shadow-lg shadow-black/40">
            {!coverFailed ? (
              <img
                src={broadcastCoverImg}
                alt={`Studio acoustic artwork for ${topic}`}
                referrerPolicy="no-referrer"
                onError={() => setCoverFailed(true)}
                className={`w-full h-full object-cover transition-transform duration-700 ease-out ${
                  isPlaying ? 'scale-[1.04]' : 'scale-100'
                }`}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950">
                <Headphones className="w-10 h-10 text-blue-400" />
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 via-transparent to-transparent" />
            <div className="hidden lg:flex absolute bottom-3 left-3 right-3 items-center justify-between text-[11px] font-mono text-slate-200/90">
              <span>24 kHz WAV</span>
              <span>Stereo Mix</span>
            </div>
          </div>

          {/* Mobile title companion next to thumbnail */}
          <div className="lg:hidden min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
              <span className="text-blue-300 font-medium">{language}</span>
              <span aria-hidden="true">·</span>
              <span>{durationTarget}</span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-white leading-tight [text-wrap:balance]">
              {topic}
            </h1>
          </div>
        </div>

        {/* Right Broadcast Deck Controls + Waveform */}
        <div className="lg:col-span-9 space-y-6 min-w-0">
          {/* Desktop Title & Quiet Metadata Line */}
          <div className="hidden lg:block space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
              <span className="font-medium text-blue-300">{language}</span>
              <span aria-hidden="true">·</span>
              <span>{durationTarget}</span>
              {sourceFileName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-xs text-slate-300">{sourceFileName}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              {loadedFromCache ? (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Instant library replay
                </span>
              ) : (
                <span className="text-slate-400">Saved to your library</span>
              )}
            </div>

            <h1 className="font-display text-3xl xl:text-[2.25rem] font-semibold tracking-tight text-white leading-[1.12] [text-wrap:balance]">
              {topic}
            </h1>
          </div>

          {/* Mobile cache/source subline */}
          <div className="lg:hidden flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
            {sourceFileName && (
              <>
                <span className="truncate max-w-[200px] text-slate-300">{sourceFileName}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            {loadedFromCache ? (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Instant library replay
              </span>
            ) : (
              <span>Saved to your library</span>
            )}
          </div>

          {/* Player Stage */}
          {audioUrl ? (
            <div className="space-y-5">
              <audio
                ref={audioRef}
                key={audioUrl}
                src={audioUrl}
                onTimeUpdate={() => {
                  if (audioRef.current) setCurrentTime(audioRef.current.currentTime);
                }}
                onLoadedMetadata={() => {
                  if (audioRef.current) {
                    setDuration(audioRef.current.duration);
                    audioRef.current.playbackRate = playbackRate;
                    audioRef.current.muted = isMuted;
                  }
                }}
                onEnded={() => setIsPlaying(false)}
                className="hidden"
              />

              {/* Interactive Acoustic Waveform Scrubber */}
              <div className="space-y-2">
                <div
                  ref={waveformRef}
                  onClick={handleWaveformClick}
                  className="relative h-14 sm:h-16 flex items-center gap-[3px] cursor-pointer group px-1"
                  title="Click anywhere on waveform to seek"
                >
                  {waveformBars.map((heightPct, idx) => {
                    const barPosition = (idx + 0.5) / waveformBars.length;
                    const isPlayed = barPosition <= progressRatio;
                    return (
                      <div
                        key={idx}
                        className={`flex-1 rounded-full transition-colors duration-150 ${
                          isPlayed
                            ? 'bg-blue-400 group-hover:bg-blue-300'
                            : 'bg-slate-700/80 group-hover:bg-slate-600'
                        } ${isPlaying ? 'wave-bar-playing' : ''}`}
                        style={{
                          height: `${heightPct}%`,
                          animationDelay: `${(idx % 8) * 90}ms`,
                        }}
                      />
                    );
                  })}

                  {/* Accessible keyboard range overlay */}
                  <input
                    type="range"
                    min={0}
                    max={duration || 0}
                    step={0.1}
                    value={currentTime}
                    onChange={handleRangeSeek}
                    aria-label="Seek audio position"
                    className="sr-only"
                  />
                </div>

                <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-400 px-1">
                  <span className="text-slate-200">{formatTime(currentTime)}</span>
                  <span>{formatTime(duration)}</span>
                </div>
              </div>

              {/* Transport Bar & Offline Export */}
              <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2.5 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => skipBy(-10)}
                    aria-label="Rewind 10 seconds"
                    title="Rewind 10 seconds"
                    className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                    className="w-12 h-12 rounded-2xl bg-blue-600 hover:bg-blue-500 active:scale-95 text-white flex items-center justify-center transition-all shadow-lg shadow-blue-600/30 cursor-pointer shrink-0"
                  >
                    {isPlaying ? (
                      <Pause className="w-5 h-5 fill-current" />
                    ) : (
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => skipBy(10)}
                    aria-label="Forward 10 seconds"
                    title="Forward 10 seconds"
                    className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={cyclePlaybackRate}
                    aria-label={`Change playback speed, currently ${playbackRate}x`}
                    className="h-10 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono font-medium tabular-nums text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {playbackRate}x
                  </button>

                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                    className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {isMuted ? <VolumeX className="w-4 h-4 text-amber-400" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onDownload}
                  disabled={isDownloading}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-slate-950 hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  {isDownloading ? 'Preparing WAV...' : 'Download WAV'}
                </button>
              </div>
            </div>
          ) : isLoadingAudio ? (
            <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-5 flex items-center gap-4">
              <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-400/20 flex items-center justify-center shrink-0">
                <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <p className="text-sm font-medium text-white">{loadingLabel}</p>
                <p className="text-xs text-slate-400">
                  You can start reading the transcript and quiz below while audio prepares.
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-slate-300 text-sm">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>Audio track is not yet saved for this episode.</span>
              </div>
              {onGenerateMissingAudio && (
                <button
                  type="button"
                  onClick={onGenerateMissingAudio}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Generate Audio
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
