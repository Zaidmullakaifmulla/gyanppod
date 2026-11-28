/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import * as pdfjs from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  Menu,
  Mic2,
  RefreshCw,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { DurationTarget, Language, SourceType, StoredEpisode } from './types';
import { auth, googleProvider } from './lib/firebase';
import { generateGyanPodContent, generatePodcastAudio } from './lib/gemini';
import {
  computeContentHash,
  deleteUserEpisode,
  ensureUserProfile,
  getCachedEpisode,
  loadEpisodeAudioUrl,
  saveAudioChunksToFirestore,
  saveEpisodeToFirestore,
  subscribeToUserEpisodes,
  touchEpisodeUpdatedAt,
} from './lib/episodes';
import { AuthLanding } from './components/AuthLanding';
import { HistorySidebar } from './components/HistorySidebar';
import { AudioDeck } from './components/AudioDeck';
import { QuizPanel } from './components/QuizPanel';

pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const LANGUAGES: Language[] = [
  Language.ENGLISH,
  Language.HINDI,
  Language.TELUGU,
  Language.KANNADA,
];

const DURATIONS: DurationTarget[] = ['2 Minutes', '5 Minutes', '10 Minutes'];

export default function App() {
  // Authentication state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Per-user persisted history
  const [episodes, setEpisodes] = useState<StoredEpisode[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Studio composer state
  const [textInput, setTextInput] = useState('');
  const [sourceFileName, setSourceFileName] = useState('');
  const [images, setImages] = useState<{ data: string; mimeType: string; name?: string }[]>([]);
  const [language, setLanguage] = useState<Language>(Language.ENGLISH);
  const [duration, setDuration] = useState<DurationTarget>('2 Minutes');
  const [isReadingPdf, setIsReadingPdf] = useState(false);

  // Live cache match preview (detects if current PDF/text + settings already exist in user library)
  const [matchingCachedEpisode, setMatchingCachedEpisode] = useState<StoredEpisode | null>(null);

  // Active workspace / episode playback state
  const [activeEpisode, setActiveEpisode] = useState<StoredEpisode | null>(null);
  const [activeTab, setActiveTab] = useState<'episode' | 'source'>('episode');
  const [loadedFromCache, setLoadedFromCache] = useState(false);
  const [status, setStatus] = useState<'idle' | 'generating' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Audio playback / caching state
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isAudioLoading, setIsAudioLoading] = useState(false);
  const [audioLoadingLabel, setAudioLoadingLabel] = useState('Synthesizing studio audio...');
  const [isDownloading, setIsDownloading] = useState(false);

  const audioUrlRef = useRef<string | null>(null);
  const activeRequestIdRef = useRef(0);

  const replaceAudioUrl = useCallback((nextUrl: string | null) => {
    if (audioUrlRef.current && audioUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(audioUrlRef.current);
    }
    audioUrlRef.current = nextUrl;
    setAudioUrl(nextUrl);
  }, []);

  useEffect(() => {
    return () => {
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
    };
  }, []);

  // Auth listener & per-user Firestore subscription
  useEffect(() => {
    let unsubscribeEpisodes: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      if (unsubscribeEpisodes) {
        unsubscribeEpisodes();
        unsubscribeEpisodes = null;
      }

      setUser(firebaseUser);
      setAuthReady(true);

      if (!firebaseUser) {
        setEpisodes([]);
        setActiveEpisode(null);
        replaceAudioUrl(null);
        setIsLoadingHistory(false);
        return;
      }

      setIsLoadingHistory(true);
      try {
        await ensureUserProfile(firebaseUser);
      } catch (err) {
        console.error('Failed to sync user profile:', err);
      }

      unsubscribeEpisodes = subscribeToUserEpisodes(
        firebaseUser.uid,
        (items) => {
          setEpisodes(items);
          setIsLoadingHistory(false);
        },
        (err) => {
          console.error('Failed to load episode history:', err);
          setIsLoadingHistory(false);
        }
      );
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeEpisodes) unsubscribeEpisodes();
    };
  }, [replaceAudioUrl]);

  // Keep activeEpisode metadata synced when Firestore updates (e.g. hasAudio flips true)
  useEffect(() => {
    if (!activeEpisode) return;
    const latest = episodes.find((ep) => ep.id === activeEpisode.id);
    if (latest && latest.updatedAtMs >= activeEpisode.updatedAtMs) {
      setActiveEpisode(latest);
    }
  }, [episodes, activeEpisode]);

  // Real-time check whether current input already exists in user's history
  useEffect(() => {
    if (!user || activeEpisode || (!textInput.trim() && images.length === 0)) {
      setMatchingCachedEpisode(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const hash = await computeContentHash({
          text: textInput,
          images,
          language,
          duration,
        });
        if (cancelled) return;
        const found = episodes.find((ep) => ep.contentHash === hash) || null;
        setMatchingCachedEpisode(found);
      } catch {
        if (!cancelled) setMatchingCachedEpisode(null);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [user, activeEpisode, textInput, images, language, duration, episodes]);

  const handleSignIn = async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError(null);
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Sign-in popup was blocked by your browser. Please allow popups and try again.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setActiveEpisode(null);
    setTextInput('');
    setSourceFileName('');
    setImages([]);
    setErrorMessage(null);
    setStatus('idle');
    replaceAudioUrl(null);
  };

  const openStoredEpisode = useCallback(
    async (episode: StoredEpisode, options?: { fromCacheMatch?: boolean }) => {
      if (!user) return;

      const requestId = ++activeRequestIdRef.current;
      setActiveEpisode(episode);
      setActiveTab('episode');
      setLoadedFromCache(Boolean(options?.fromCacheMatch));
      setStatus('idle');
      setErrorMessage(null);
      replaceAudioUrl(null);

      // Update recency in background when matched via duplicate submission
      if (options?.fromCacheMatch) {
        touchEpisodeUpdatedAt(user.uid, episode.id).catch((err) =>
          console.error('Failed to update episode timestamp:', err)
        );
      }

      setIsAudioLoading(true);
      setAudioLoadingLabel('Loading saved audio track...');
      try {
        const cachedUrl = await loadEpisodeAudioUrl(user.uid, episode.id, episode.hasAudio);
        if (activeRequestIdRef.current !== requestId) {
          if (cachedUrl) URL.revokeObjectURL(cachedUrl);
          return;
        }
        replaceAudioUrl(cachedUrl);
      } catch (err) {
        console.error('Failed to restore saved audio:', err);
      } finally {
        if (activeRequestIdRef.current === requestId) {
          setIsAudioLoading(false);
        }
      }
    },
    [user, replaceAudioUrl]
  );

  const synthesizeAndStoreAudio = useCallback(
    async (episode: StoredEpisode, requestId: number) => {
      if (!user) return;
      setIsAudioLoading(true);
      setAudioLoadingLabel('Synthesizing multi-speaker studio audio...');
      try {
        const { audioUrl: freshUrl, blob } = await generatePodcastAudio(episode.script);
        if (activeRequestIdRef.current !== requestId) {
          URL.revokeObjectURL(freshUrl);
          return;
        }
        replaceAudioUrl(freshUrl);
        setIsAudioLoading(false);

        // Persist audio chunks to Firestore + IndexedDB in background so future replays are instant
        saveAudioChunksToFirestore(user.uid, episode.id, blob)
          .then(({ savedToCloud, chunkCount }) => {
            if (savedToCloud && activeRequestIdRef.current === requestId) {
              setActiveEpisode((prev) =>
                prev && prev.id === episode.id
                  ? { ...prev, hasAudio: true, audioChunkCount: chunkCount, audioMimeType: 'audio/wav' }
                  : prev
              );
            }
          })
          .catch((saveErr) => {
            console.error('Failed to save audio chunks to library:', saveErr);
          });
      } catch (audioErr) {
        console.error('Audio generation failed:', audioErr);
        if (activeRequestIdRef.current === requestId) {
          setIsAudioLoading(false);
        }
      }
    },
    [user, replaceAudioUrl]
  );

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setErrorMessage(null);
    setIsReadingPdf(true);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjs.getDocument({ data: arrayBuffer }).promise;
      let fullText = '';

      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const pageText = textContent.items
          .map((item) => ('str' in item ? String(item.str) : ''))
          .join(' ');
        fullText += pageText + '\n';
      }

      const trimmed = fullText.trim();
      if (!trimmed) {
        setErrorMessage(
          'No selectable text was found in this PDF. Try uploading page screenshots as images.'
        );
        return;
      }

      setSourceFileName(file.name);
      setTextInput((prev) => (prev.trim() ? `${prev.trim()}\n\n${trimmed}` : trimmed));
    } catch (err) {
      console.error('PDF reading error:', err);
      setErrorMessage('Failed to extract text from this PDF. Please try another file.');
    } finally {
      setIsReadingPdf(false);
      e.target.value = '';
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;

    const remainingSlots = Math.max(0, 10 - images.length);
    Array.from(files)
      .slice(0, remainingSlots)
      .forEach((file: File) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string') {
            setImages((prev) => [
              ...prev,
              { data: reader.result as string, mimeType: file.type, name: file.name },
            ]);
          }
        };
        reader.readAsDataURL(file);
      });

    e.target.value = '';
  };

  const detectSourceType = (): SourceType => {
    const hasPdf = Boolean(sourceFileName);
    const hasText = Boolean(textInput.trim());
    const hasImages = images.length > 0;
    if ((hasPdf || hasText) && hasImages) return 'mixed';
    if (hasPdf) return 'pdf';
    if (hasImages) return 'images';
    return 'text';
  };

  const handleGenerate = async (forceRegenerate = false) => {
    if (!user) return;

    const effectiveText = forceRegenerate && activeEpisode ? activeEpisode.sourceText : textInput;
    const effectiveImages = forceRegenerate && activeEpisode ? [] : images;
    const effectiveLanguage = forceRegenerate && activeEpisode ? activeEpisode.language : language;
    const effectiveDuration =
      forceRegenerate && activeEpisode ? activeEpisode.durationTarget : duration;
    const effectiveFileName =
      forceRegenerate && activeEpisode ? activeEpisode.sourceFileName : sourceFileName;

    if (!effectiveText.trim() && effectiveImages.length === 0) {
      setErrorMessage('Provide study notes, upload a PDF, or attach images to create an episode.');
      return;
    }

    const requestId = ++activeRequestIdRef.current;
    setErrorMessage(null);
    setStatus('generating');
    setStatusMessage('Checking your saved library...');

    try {
      const contentHash =
        forceRegenerate && activeEpisode
          ? activeEpisode.contentHash
          : await computeContentHash({
              text: effectiveText,
              images: effectiveImages,
              language: effectiveLanguage,
              duration: effectiveDuration,
            });

      // Step 1: Instant Cache Lookup in Firestore (unless explicitly regenerating)
      if (!forceRegenerate) {
        const existingInMemory = episodes.find((ep) => ep.contentHash === contentHash);
        const cached = existingInMemory || (await getCachedEpisode(user.uid, contentHash));
        if (cached) {
          if (activeRequestIdRef.current !== requestId) return;
          await openStoredEpisode(cached, { fromCacheMatch: true });
          return;
        }
      }

      // Step 2: Generate new dialogue + quiz via server-side Gemini endpoint
      setStatusMessage('Analyzing material and writing two-speaker script...');
      replaceAudioUrl(null);

      const generated = await generateGyanPodContent(
        effectiveText,
        effectiveImages.map(({ data, mimeType }) => ({ data, mimeType })),
        effectiveLanguage,
        effectiveDuration
      );

      if (activeRequestIdRef.current !== requestId) return;

      // Step 3: Save episode immediately to Firestore under user's private library
      setStatusMessage('Saving episode to your library...');
      await ensureUserProfile(user);

      const savedEpisode = await saveEpisodeToFirestore({
        uid: user.uid,
        contentHash,
        sourceType:
          forceRegenerate && activeEpisode ? activeEpisode.sourceType : detectSourceType(),
        sourceFileName: effectiveFileName,
        sourceText: effectiveText,
        imageCount:
          forceRegenerate && activeEpisode ? activeEpisode.imageCount : effectiveImages.length,
        language: effectiveLanguage,
        duration: effectiveDuration,
        result: generated,
        overwriteExisting: forceRegenerate && Boolean(activeEpisode),
      });

      if (activeRequestIdRef.current !== requestId) return;

      setActiveEpisode(savedEpisode);
      setActiveTab('episode');
      setLoadedFromCache(false);
      setStatus('idle');
      setStatusMessage('');

      // Step 4: Synthesize audio & persist chunked WAV to Firestore + IndexedDB
      void synthesizeAndStoreAudio(savedEpisode, requestId);
    } catch (err) {
      if (activeRequestIdRef.current !== requestId) return;
      setStatus('error');
      setStatusMessage('');
      setErrorMessage(
        err instanceof Error ? err.message : 'Something went wrong while generating your episode.'
      );
    }
  };

  const handleDownloadAudio = async () => {
    if (!audioUrl || isDownloading) return;
    setIsDownloading(true);
    try {
      const response = await fetch(audioUrl);
      if (!response.ok) {
        throw new Error('Failed to fetch audio file for download.');
      }
      const blob = await response.blob();
      const tempUrl = URL.createObjectURL(blob);

      const rawTitle = activeEpisode?.topic || 'episode';
      const safeTitle = rawTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 50);
      const filename = `gyanpod-${safeTitle || 'episode'}.wav`;

      const link = document.createElement('a');
      link.href = tempUrl;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setTimeout(() => URL.revokeObjectURL(tempUrl), 1000);
    } catch (err) {
      console.error('Audio download failed:', err);
      setErrorMessage(err instanceof Error ? err.message : 'Failed to download audio.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleDeleteEpisode = async (episode: StoredEpisode) => {
    if (!user) return;
    await deleteUserEpisode(user.uid, episode.id);
    if (activeEpisode?.id === episode.id) {
      setActiveEpisode(null);
      replaceAudioUrl(null);
    }
  };

  const handleNewEpisode = () => {
    activeRequestIdRef.current += 1;
    setActiveEpisode(null);
    setActiveTab('episode');
    setLoadedFromCache(false);
    setStatus('idle');
    setErrorMessage(null);
    replaceAudioUrl(null);
    setIsAudioLoading(false);
  };

  const wordCount = useMemo(() => {
    const trimmed = textInput.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }, [textInput]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex items-center gap-3 text-slate-500 text-sm">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
          <span>Loading studio...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthLanding onSignIn={handleSignIn} isSigningIn={isSigningIn} authError={authError} />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <HistorySidebar
        user={user}
        episodes={episodes}
        isLoadingHistory={isLoadingHistory}
        activeEpisodeId={activeEpisode?.id ?? null}
        onSelectEpisode={(ep) => void openStoredEpisode(ep, { fromCacheMatch: false })}
        onNewEpisode={handleNewEpisode}
        onDeleteEpisode={handleDeleteEpisode}
        onSignOut={handleSignOut}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      {/* Main Workspace Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Contextual Top Bar */}
        <header className="sticky top-0 z-20 h-14 bg-white/95 backdrop-blur-sm border-b border-slate-200/80 px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open episode library"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 min-w-0">
              <span className="font-medium text-slate-900 whitespace-nowrap">
                {activeEpisode ? 'Library' : 'Studio'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="truncate">
                {activeEpisode ? activeEpisode.topic : 'New Episode'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeEpisode && (
              <button
                type="button"
                onClick={() => void handleGenerate(true)}
                disabled={status === 'generating'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${status === 'generating' ? 'animate-spin' : ''}`} />
                Regenerate
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-8 lg:py-10">
          {errorMessage && (
            <div
              role="alert"
              className="mb-6 flex items-start justify-between gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error"
                className="text-red-500 hover:text-red-800 p-0.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {!activeEpisode ? (
            /* STUDIO COMPOSER VIEW */
            <div className="space-y-8">
              <div className="space-y-2 max-w-2xl">
                <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 [text-wrap:balance]">
                  Create a new study podcast
                </h1>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  Upload a PDF, paste lecture notes, or attach diagram slides. Everything is archived
                  to your personal library—re-submitting the same material opens your saved episode
                  instantly.
                </p>
              </div>

              <div className="grid lg:grid-cols-12 gap-8 items-start">
                {/* Left 7 cols: Source Material Input */}
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-6">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">Source Material</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Extract from PDF, paste text, or attach study visuals
                      </p>
                    </div>
                    {wordCount > 0 && (
                      <span className="font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {wordCount.toLocaleString()} words
                      </span>
                    )}
                  </div>

                  {/* Upload Actions Row */}
                  <div className="grid sm:grid-cols-2 gap-3">
                    <label className="flex items-center gap-3 p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-50 hover:border-blue-500 transition-colors cursor-pointer">
                      <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                        {isReadingPdf ? (
                          <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
                        ) : (
                          <FileText className="w-4 h-4 text-blue-700" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {isReadingPdf ? 'Reading PDF...' : 'Upload PDF Document'}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {sourceFileName || 'Chapters, papers, handouts'}
                        </p>
                      </div>
                      <input
                        type="file"
                        accept=".pdf"
                        className="hidden"
                        onChange={handlePdfUpload}
                      />
                    </label>

                    <label className="flex items-center gap-3 p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-50 hover:border-blue-500 transition-colors cursor-pointer">
                      <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                        <ImageIcon className="w-4 h-4 text-blue-700" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          Attach Slides or Diagrams
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {images.length > 0
                            ? `${images.length} image${images.length > 1 ? 's' : ''} attached`
                            : 'PNG, JPG, or lecture screenshots'}
                        </p>
                      </div>
                      <input
                        type="file"
                        multiple
                        accept="image/*"
                        className="hidden"
                        onChange={handleImageUpload}
                      />
                    </label>
                  </div>

                  {/* Active Source File Indicator */}
                  {sourceFileName && (
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      <div className="flex items-center gap-2 min-w-0 text-slate-700">
                        <Upload className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        <span className="font-medium truncate">{sourceFileName}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSourceFileName('');
                          setTextInput('');
                        }}
                        className="text-slate-500 hover:text-slate-900 font-medium cursor-pointer shrink-0"
                      >
                        Clear
                      </button>
                    </div>
                  )}

                  {/* Text Area */}
                  <div className="space-y-2">
                    <label
                      htmlFor="study-material-input"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Study Notes or Extracted PDF Text
                    </label>
                    <textarea
                      id="study-material-input"
                      rows={9}
                      value={textInput}
                      onChange={(e) => setTextInput(e.target.value)}
                      placeholder="Paste lecture notes, textbook excerpts, or upload a PDF above..."
                      className="w-full rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:border-blue-600 focus:outline-none p-4 text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed resize-y transition-colors"
                    />
                  </div>

                  {/* Attached Image Previews */}
                  {images.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-slate-700">Attached Visuals</p>
                      <div className="flex flex-wrap gap-2.5">
                        {images.map((img, idx) => (
                          <div
                            key={`${img.name || 'img'}-${idx}`}
                            className="relative w-16 h-16 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 group"
                          >
                            <img
                              src={img.data}
                              alt={img.name || `Attachment ${idx + 1}`}
                              className="w-full h-full object-cover"
                            />
                            <button
                              type="button"
                              onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                              aria-label="Remove attachment"
                              className="absolute inset-0 bg-slate-950/60 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Right 5 cols: Production Configuration & Submit */}
                <div className="lg:col-span-5 space-y-6">
                  <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-6">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">Production Settings</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Choose language and target episode length
                      </p>
                    </div>

                    {/* Language Selector */}
                    <div className="space-y-2.5">
                      <span className="block text-xs font-medium text-slate-700">Language</span>
                      <div className="grid grid-cols-2 gap-2">
                        {LANGUAGES.map((lang) => {
                          const active = language === lang;
                          return (
                            <button
                              key={lang}
                              type="button"
                              onClick={() => setLanguage(lang)}
                              className={`px-3.5 py-2.5 rounded-xl text-sm font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                                active
                                  ? 'bg-slate-900 border-slate-900 text-white'
                                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              {lang}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Duration Selector */}
                    <div className="space-y-2.5">
                      <span className="block text-xs font-medium text-slate-700">
                        Target Duration
                      </span>
                      <div className="grid grid-cols-3 gap-2">
                        {DURATIONS.map((dur) => {
                          const active = duration === dur;
                          return (
                            <button
                              key={dur}
                              type="button"
                              onClick={() => setDuration(dur)}
                              className={`px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                                active
                                  ? 'bg-slate-900 border-slate-900 text-white'
                                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              {dur.replace(' Minutes', ' min')}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Live Instant-Cache Match Callout */}
                    {matchingCachedEpisode && (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                        <div className="flex items-center gap-2 text-emerald-900 text-xs font-semibold">
                          <Zap className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>Found in your saved library</span>
                        </div>
                        <p className="text-xs text-emerald-800 leading-relaxed">
                          You already generated{' '}
                          <span className="font-semibold">"{matchingCachedEpisode.topic}"</span>{' '}
                          from this exact content. Opening it now uses your saved dialogue, quiz,
                          and audio with zero wait.
                        </p>
                      </div>
                    )}

                    {/* Primary Submit Action */}
                    <button
                      type="button"
                      onClick={() => void handleGenerate(false)}
                      disabled={status === 'generating' || isReadingPdf}
                      className="w-full py-3.5 px-5 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {status === 'generating' ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          <span>{statusMessage || 'Generating episode...'}</span>
                        </>
                      ) : matchingCachedEpisode ? (
                        <>
                          <Zap className="w-4 h-4 shrink-0" />
                          <span>Open Saved Episode Instantly</span>
                        </>
                      ) : (
                        <>
                          <Mic2 className="w-4 h-4 shrink-0" />
                          <span>Generate Episode</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Quick Recent History Hint when user has episodes */}
                  {episodes.length > 0 && (
                    <div className="px-1 space-y-2.5">
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span className="font-medium text-slate-700 flex items-center gap-1.5">
                          <History className="w-3.5 h-3.5" />
                          Jump back in
                        </span>
                        <span className="font-mono tabular-nums">
                          {episodes.length} total
                        </span>
                      </div>
                      <div className="divide-y divide-slate-200/80 border border-slate-200 rounded-xl bg-white overflow-hidden">
                        {episodes.slice(0, 3).map((ep) => (
                          <button
                            key={ep.id}
                            type="button"
                            onClick={() => void openStoredEpisode(ep, { fromCacheMatch: false })}
                            className="w-full px-4 py-3 text-left hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 truncate">
                                {ep.topic}
                              </p>
                              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                {ep.language} · {ep.durationTarget}
                                {ep.sourceFileName ? ` · ${ep.sourceFileName}` : ''}
                              </p>
                            </div>
                            <span className="text-xs font-medium text-blue-700 shrink-0">
                              Open
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* SAVED / GENERATED EPISODE STUDIO VIEW */
            <div className="space-y-8">
              {/* Episode Header & Unboxed Metadata */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                  <span className="font-medium text-slate-700">{activeEpisode.language}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeEpisode.durationTarget}</span>
                  {activeEpisode.sourceFileName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-xs">{activeEpisode.sourceFileName}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  {loadedFromCache ? (
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Loaded instantly from your saved library
                    </span>
                  ) : (
                    <span>Saved to your library</span>
                  )}
                </div>

                <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.5rem] font-semibold tracking-tight text-slate-900 leading-[1.12] [text-wrap:balance] max-w-4xl">
                  {activeEpisode.topic}
                </h1>
              </div>

              {/* Studio Broadcast Audio Deck */}
              <AudioDeck
                audioUrl={audioUrl}
                topic={activeEpisode.topic}
                isLoadingAudio={isAudioLoading}
                loadingLabel={audioLoadingLabel}
                onDownload={handleDownloadAudio}
                isDownloading={isDownloading}
                onGenerateMissingAudio={async () => {
                  const reqId = ++activeRequestIdRef.current;
                  await synthesizeAndStoreAudio(activeEpisode, reqId);
                }}
              />

              {/* Segmented View Controls: Dialogue & Quiz vs Saved Source Material */}
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-3">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setActiveTab('episode')}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'episode'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Dialogue & Quiz
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('source')}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'source'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Saved Source Material
                  </button>
                </div>

                <span className="hidden sm:inline font-mono text-xs text-slate-400 tabular-nums">
                  {activeEpisode.script.length} dialogue turns · {activeEpisode.quiz.length}{' '}
                  questions
                </span>
              </div>

              {activeTab === 'episode' ? (
                <div className="grid lg:grid-cols-12 gap-8 lg:gap-10 items-start">
                  {/* Dialogue Script Column */}
                  <section className="lg:col-span-7 space-y-5">
                    <div className="flex items-center justify-between pb-4 border-b border-slate-200">
                      <div>
                        <h2 className="font-display text-xl font-semibold text-slate-900">
                          Podcast Transcript
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Two-speaker discussion between Expert and Student
                        </p>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {activeEpisode.script.map((turn, idx) => {
                        const isExpert = turn.speaker.toLowerCase() === 'expert';
                        return (
                          <article
                            key={`${activeEpisode.id}-turn-${idx}`}
                            className={`rounded-2xl p-5 sm:p-6 border ${
                              isExpert
                                ? 'bg-white border-slate-200'
                                : 'bg-slate-100/70 border-slate-200/80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <span
                                className={`text-xs font-semibold ${
                                  isExpert ? 'text-blue-700' : 'text-slate-700'
                                }`}
                              >
                                {turn.speaker}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                            </div>
                            <p className="text-sm sm:text-[15px] text-slate-800 leading-relaxed">
                              {turn.dialogue}
                            </p>
                          </article>
                        );
                      })}
                    </div>
                  </section>

                  {/* Interactive Assessment Column */}
                  <section className="lg:col-span-5 lg:sticky lg:top-20">
                    <QuizPanel
                      questions={activeEpisode.quiz}
                      episodeId={activeEpisode.id}
                    />
                  </section>
                </div>
              ) : (
                /* Saved Source Material View */
                <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                    <div className="flex items-center gap-2.5">
                      <BookOpen className="w-5 h-5 text-blue-700" />
                      <div>
                        <h2 className="font-display text-lg font-semibold text-slate-900">
                          {activeEpisode.sourceFileName || 'Submitted Study Notes'}
                        </h2>
                        <p className="text-xs text-slate-500">
                          Source type: {activeEpisode.sourceType}
                          {activeEpisode.imageCount > 0
                            ? ` · ${activeEpisode.imageCount} attached image${
                                activeEpisode.imageCount > 1 ? 's' : ''
                              }`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      Hash: {activeEpisode.contentHash.slice(0, 12)}
                    </span>
                  </div>

                  {activeEpisode.sourceText ? (
                    <pre className="whitespace-pre-wrap font-sans text-sm text-slate-700 leading-relaxed max-h-[600px] overflow-y-auto studio-scrollbar">
                      {activeEpisode.sourceText}
                    </pre>
                  ) : (
                    <p className="text-sm text-slate-500">
                      This episode was created from visual slide attachments without plain text.
                    </p>
                  )}
                </section>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
