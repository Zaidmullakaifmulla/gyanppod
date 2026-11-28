import React, { useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Plus,
  Search,
  Trash2,
  LogOut,
  FileText,
  Headphones,
  X,
  Clock,
  Mic2,
} from 'lucide-react';
import { StoredEpisode } from '../types';

interface HistorySidebarProps {
  user: User;
  episodes: StoredEpisode[];
  isLoadingHistory: boolean;
  activeEpisodeId: string | null;
  onSelectEpisode: (episode: StoredEpisode) => void;
  onNewEpisode: () => void;
  onDeleteEpisode: (episode: StoredEpisode) => Promise<void>;
  onSignOut: () => Promise<void>;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function formatRelativeDate(timestampMs: number): string {
  const diffMs = Date.now() - timestampMs;
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestampMs).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function HistorySidebar({
  user,
  episodes,
  isLoadingHistory,
  activeEpisodeId,
  onSelectEpisode,
  onNewEpisode,
  onDeleteEpisode,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: HistorySidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState(false);

  const filteredEpisodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return episodes;
    return episodes.filter(
      (ep) =>
        ep.topic.toLowerCase().includes(q) ||
        ep.language.toLowerCase().includes(q) ||
        ep.sourceFileName.toLowerCase().includes(q) ||
        ep.projectName.toLowerCase().includes(q)
    );
  }, [episodes, searchQuery]);

  const handleDelete = async (e: React.MouseEvent, episode: StoredEpisode) => {
    e.stopPropagation();
    if (deletingId) return;
    setDeletingId(episode.id);
    try {
      await onDeleteEpisode(episode);
    } finally {
      setDeletingId(null);
    }
  };

  const initials = (user.displayName || user.email || 'U')
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const sidebarContent = (
    <aside className="h-full w-[288px] bg-white border-r border-slate-200/90 flex flex-col">
      {/* Brand + New Episode */}
      <div className="p-4 border-b border-slate-200/80 space-y-3.5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              onNewEpisode();
              onCloseMobile();
            }}
            className="flex items-center gap-2.5 cursor-pointer whitespace-nowrap group"
          >
            <span className="w-8 h-8 rounded-xl bg-[#0b1120] text-white flex items-center justify-center group-hover:bg-blue-700 transition-colors">
              <Mic2 className="w-4 h-4" />
            </span>
            <span className="font-display text-xl font-semibold tracking-tight text-slate-900">
              GyanPod
            </span>
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close library sidebar"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onNewEpisode();
            onCloseMobile();
          }}
          className="w-full py-2.5 px-3.5 rounded-xl bg-[#0b1120] hover:bg-blue-700 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>New Episode</span>
        </button>
      </div>

      {/* Search & Library Count */}
      <div className="px-4 pt-4 pb-2.5 space-y-2.5">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span className="font-semibold text-slate-800">Saved Library</span>
          <span className="font-mono tabular-nums text-slate-400">{episodes.length}</span>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search episodes or PDFs..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:bg-white transition-colors"
          />
        </div>
      </div>

      {/* Episode List */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1.5 studio-scrollbar">
        {isLoadingHistory ? (
          <div className="space-y-2 px-1.5 py-2">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="h-16 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : filteredEpisodes.length === 0 ? (
          <div className="px-3 py-10 text-center space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              {episodes.length === 0 ? 'Your studio archive is empty' : 'No matching episodes'}
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              {episodes.length === 0
                ? 'Generated dialogues, source notes, quizzes, and audio are saved automatically.'
                : 'Try searching by topic, language, or PDF filename.'}
            </p>
          </div>
        ) : (
          filteredEpisodes.map((episode) => {
            const isActive = episode.id === activeEpisodeId;
            return (
              <div
                key={episode.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  onSelectEpisode(episode);
                  onCloseMobile();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectEpisode(episode);
                    onCloseMobile();
                  }
                }}
                className={`group relative rounded-xl px-3.5 py-3 transition-all cursor-pointer border ${
                  isActive
                    ? 'bg-blue-50/80 border-blue-200/90 text-slate-900'
                    : 'bg-transparent border-transparent hover:bg-slate-50 hover:border-slate-200/70 text-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p
                    className={`text-[13px] leading-snug truncate ${
                      isActive ? 'font-semibold text-blue-950' : 'font-medium text-slate-900'
                    }`}
                    title={episode.topic}
                  >
                    {episode.topic}
                  </p>
                  <button
                    type="button"
                    onClick={(e) => handleDelete(e, episode)}
                    disabled={deletingId === episode.id}
                    aria-label={`Delete ${episode.topic}`}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {episode.sourceFileName && (
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-1 truncate">
                    <FileText className="w-3 h-3 shrink-0 text-slate-400" />
                    <span className="truncate">{episode.sourceFileName}</span>
                  </div>
                )}

                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-2 tabular-nums">
                  <span>{episode.language}</span>
                  <span aria-hidden="true">·</span>
                  <span>{episode.durationTarget.replace(' Minutes', 'm')}</span>
                  {episode.hasAudio && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-0.5 font-medium text-emerald-700">
                        <Headphones className="w-3 h-3" />
                        WAV
                      </span>
                    </>
                  )}
                  <span className="ml-auto inline-flex items-center gap-1 text-slate-400">
                    <Clock className="w-2.5 h-2.5" />
                    {formatRelativeDate(episode.updatedAtMs)}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Signed-in User Account Footer */}
      <div className="p-3.5 border-t border-slate-200/80 bg-slate-50/80">
        <div className="flex items-center gap-2.5">
          {user.photoURL && !avatarError ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'User profile'}
              referrerPolicy="no-referrer"
              onError={() => setAvatarError(true)}
              className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-[#0b1120] text-white text-xs font-semibold flex items-center justify-center shrink-0">
              {initials}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {user.displayName || 'Signed-in Learner'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            title="Sign out"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition-colors shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block shrink-0 h-screen sticky top-0">{sidebarContent}</div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/45 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
