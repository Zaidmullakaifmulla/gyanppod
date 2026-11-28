import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Download,
  Volume2,
  AlertCircle,
  Loader2,
  RefreshCw,
} from 'lucide-react';

interface AudioDeckProps {
  audioUrl: string | null;
  topic: string;
  isLoadingAudio: boolean;
  loadingLabel?: string;
  onDownload: () => Promise<void>;
  isDownloading: boolean;
  onGenerateMissingAudio?: () => Promise<void>;
}

const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;

export function AudioDeck({
  audioUrl,
  topic,
  isLoadingAudio,
  loadingLabel = 'Synthesizing studio audio...',
  onDownload,
  isDownloading,
  onGenerateMissingAudio,
}: AudioDeckProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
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

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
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

  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <section
      aria-label="Broadcast Audio Player"
      className="bg-slate-900 text-slate-100 rounded-2xl p-6 sm:p-7 border border-slate-800 space-y-5"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <Volume2 className="w-4 h-4 text-blue-400 shrink-0" />
          <span className="text-xs font-medium tracking-wide text-slate-400 truncate">
            Broadcast Deck · {topic}
          </span>
        </div>

        {audioUrl && (
          <button
            type="button"
            onClick={cyclePlaybackRate}
            aria-label={`Change playback speed, currently ${playbackRate}x`}
            className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-mono tabular-nums text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {playbackRate}x
          </button>
        )}
      </div>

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
              }
            }}
            onEnded={() => setIsPlaying(false)}
            className="hidden"
          />

          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
              className="w-12 h-12 rounded-full bg-blue-600 hover:bg-blue-500 active:scale-95 text-white flex items-center justify-center transition-all shrink-0 cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current ml-0.5" />
              )}
            </button>

            <div className="flex-1 space-y-2 min-w-0">
              <div className="relative flex items-center h-5">
                <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-500 rounded-full"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={duration || 0}
                  step={0.1}
                  value={currentTime}
                  onChange={handleSeek}
                  aria-label="Seek audio position"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-400">
                <span>{formatTime(currentTime)}</span>
                <span>{formatTime(duration)}</span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-400">24 kHz WAV · Ready for offline playback</span>
            <button
              type="button"
              onClick={onDownload}
              disabled={isDownloading}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              {isDownloading ? 'Preparing file...' : 'Download WAV'}
            </button>
          </div>
        </div>
      ) : isLoadingAudio ? (
        <div className="flex items-center gap-3 py-4 border-t border-slate-800 text-slate-300">
          <Loader2 className="w-4 h-4 animate-spin text-blue-400 shrink-0" />
          <span className="text-sm font-medium">{loadingLabel}</span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 py-3 border-t border-slate-800">
          <div className="flex items-center gap-2.5 text-slate-400 text-sm">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>Audio track is not yet saved for this episode.</span>
          </div>
          {onGenerateMissingAudio && (
            <button
              type="button"
              onClick={onGenerateMissingAudio}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Generate Audio
            </button>
          )}
        </div>
      )}
    </section>
  );
}
