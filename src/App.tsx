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
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  FileText,
  Headphones,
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
import studioBannerImg from './assets/images/studio_composer_banner_1795875501220.jpg';

pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const LANGUAGE_OPTIONS: { value: Language; nativeScript: string; subtitle: string }[] = [
  { value: Language.ENGLISH, nativeScript: 'Aa', subtitle: 'English' },
  { value: Language.HINDI, nativeScript: 'हिन्दी', subtitle: 'Hindi' },
  { value: Language.TELUGU, nativeScript: 'తెలుగు', subtitle: 'Telugu' },
  { value: Language.KANNADA, nativeScript: 'ಕನ್ನಡ', subtitle: 'Kannada' },
];

const DURATION_OPTIONS: { value: DurationTarget; shortLabel: string; wordEstimate: string }[] = [
  { value: '2 Minutes', shortLabel: '2 min', wordEstimate: '~320 words' },
  { value: '5 Minutes', shortLabel: '5 min', wordEstimate: '~800 words' },
  { value: '10 Minutes', shortLabel: '10 min', wordEstimate: '~1,600 words' },
];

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
  const [isDragActive, setIsDragActive] = useState(false);
  const [bannerImgFailed, setBannerImgFailed] = useState(false);

  // Live cache match preview (detects if current PDF/text + settings already exist in user library)
  const [matchingCachedEpisode, setMatchingCachedEpisode] = useState<StoredEpisode | null>(null);

  // Active workspace / episode playback state
  const [activeEpisode, setActiveEpisode] = useState<StoredEpisode | null>(null);
  const [activeTab, setActiveTab] = useState<'episode' | 'source'>('episode');
  const [speakerFilter, setSpeakerFilter] = useState<'all' | 'expert' | 'student'>('all');
  const [copiedTarget, setCopiedTarget] = useState<'transcript' | 'source' | null>(null);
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
      setSpeakerFilter('all');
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

  const processPdfFile = async (file: File) => {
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
    }
  };

  const processImageFiles = (files: File[]) => {
    const remainingSlots = Math.max(0, 10 - images.length);
    files.slice(0, remainingSlots).forEach((file: File) => {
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
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processPdfFile(file);
    e.target.value = '';
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    processImageFiles(Array.from(files));
    e.target.value = '';
  };

  const handleDropFiles = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragActive(false);
    const droppedFiles: File[] = Array.from(e.dataTransfer.files ?? []);
    if (droppedFiles.length === 0) return;

    const pdfFile = droppedFiles.find(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    const imageFiles = droppedFiles.filter((f) => f.type.startsWith('image/'));

    if (pdfFile) {
      await processPdfFile(pdfFile);
    }
    if (imageFiles.length > 0) {
      processImageFiles(imageFiles);
    }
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
      setSpeakerFilter('all');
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
    setSpeakerFilter('all');
    setLoadedFromCache(false);
    setStatus('idle');
    setErrorMessage(null);
    replaceAudioUrl(null);
    setIsAudioLoading(false);
  };

  const handleCopyText = async (target: 'transcript' | 'source') => {
    if (!activeEpisode) return;
    const textToCopy =
      target === 'transcript'
        ? activeEpisode.script.map((t) => `${t.speaker}: ${t.dialogue}`).join('\n\n')
        : activeEpisode.sourceText;
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedTarget(target);
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const wordCount = useMemo(() => {
    const trimmed = textInput.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }, [textInput]);

  const activeDurationMeta = useMemo(
    () => DURATION_OPTIONS.find((d) => d.value === duration) || DURATION_OPTIONS[0],
    [duration]
  );

  const filteredScript = useMemo(() => {
    if (!activeEpisode) return [];
    if (speakerFilter === 'all') return activeEpisode.script;
    return activeEpisode.script.filter((turn) => turn.speaker.toLowerCase() === speakerFilter);
  }, [activeEpisode, speakerFilter]);

  if (!authReady) {
    return (
      <div className="min-h-screen studio-canvas flex items-center justify-center">
        <div className="flex items-center gap-3 text-slate-600 text-sm bg-white border border-slate-200 rounded-xl px-5 py-3 shadow-xs">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
          <span>Opening studio workspace...</span>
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
    <div className="min-h-screen studio-canvas text-slate-900 flex">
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
        <header className="sticky top-0 z-20 h-14 bg-white/90 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-8 flex items-center justify-between gap-4">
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
              <span className="font-semibold text-slate-900 whitespace-nowrap">
                {activeEpisode ? 'Library' : 'Studio'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="truncate">
                {activeEpisode ? activeEpisode.topic : 'New Broadcast'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeEpisode && (
              <button
                type="button"
                onClick={() => void handleGenerate(true)}
                disabled={status === 'generating'}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${status === 'generating' ? 'animate-spin' : ''}`}
                />
                Regenerate
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-7 lg:py-9">
          {errorMessage && (
            <div
              role="alert"
              className="mb-6 flex items-start justify-between gap-3 p-4 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-sm"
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
            /* =====================================================
               INPUT INTERFACE: ARCHITECTURAL STUDIO COMPOSER
               ===================================================== */
            <div className="space-y-7">
              {/* Studio Stage Banner */}
              <section className="relative rounded-3xl overflow-hidden bg-[#0b1120] border border-slate-800/90 shadow-lg shadow-slate-950/10">
                {!bannerImgFailed && (
                  <img
                    src={studioBannerImg}
                    alt="Minimalist acoustic broadcast studio console and microphone"
                    referrerPolicy="no-referrer"
                    onError={() => setBannerImgFailed(true)}
                    className="absolute inset-0 w-full h-full object-cover object-center opacity-55"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-r from-[#0b1120] via-[#0b1120]/85 to-[#0b1120]/35" />

                <div className="relative z-10 p-6 sm:p-8 lg:p-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                  <div className="space-y-3 max-w-xl">
                    <p className="text-xs font-mono tracking-wide text-blue-300">
                      Production Desk · Two-Host Studio Synthesis
                    </p>
                    <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white leading-[1.08] [text-wrap:balance]">
                      Transform study material into a broadcast episode.
                    </h1>
                    <p className="text-sm text-slate-300 leading-relaxed max-w-lg">
                      Drop a PDF chapter, paste lecture notes, or attach slides. Previously
                      submitted material retrieves your saved script, quiz, and audio instantly.
                    </p>
                  </div>

                  {/* Quiet unboxed live session telemetry */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-300 lg:text-right">
                    <span className="text-white font-medium">{language}</span>
                    <span aria-hidden="true" className="text-slate-600">
                      ·
                    </span>
                    <span>
                      {activeDurationMeta.shortLabel} ({activeDurationMeta.wordEstimate})
                    </span>
                    <span aria-hidden="true" className="text-slate-600">
                      ·
                    </span>
                    <span>{wordCount.toLocaleString()} words loaded</span>
                  </div>
                </div>
              </section>

              {/* Main 2-Column Composer Workspace */}
              <div className="grid lg:grid-cols-12 gap-7 items-start">
                {/* Left 7 Cols: Interactive Source Intake Desk */}
                <section
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragActive(true);
                  }}
                  onDragLeave={() => setIsDragActive(false)}
                  onDrop={(e) => void handleDropFiles(e)}
                  className={`lg:col-span-7 bg-white rounded-3xl p-6 sm:p-7 space-y-6 border transition-all duration-150 ${
                    isDragActive
                      ? 'border-blue-600 ring-4 ring-blue-600/10'
                      : 'border-slate-200/90 shadow-sm shadow-slate-900/[0.03]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h2 className="font-display text-xl font-semibold text-slate-900">
                        Source Material Intake
                      </h2>
                      <p className="text-xs text-slate-500 mt-1">
                        Drag and drop files here, upload a PDF or slides, or paste notes directly
                      </p>
                    </div>
                    {(textInput.trim() || sourceFileName || images.length > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          setTextInput('');
                          setSourceFileName('');
                          setImages([]);
                        }}
                        className="text-xs font-medium text-slate-400 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  {/* Dual Tactile Upload Cards */}
                  <div className="grid sm:grid-cols-2 gap-3.5">
                    <label className="group flex items-center gap-3.5 p-4 rounded-2xl border border-slate-200/90 bg-slate-50/70 hover:bg-blue-50/40 hover:border-blue-400 transition-all duration-150 cursor-pointer">
                      <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 group-hover:border-blue-200 group-hover:bg-blue-600 group-hover:text-white text-blue-700 flex items-center justify-center shrink-0 transition-colors">
                        {isReadingPdf ? (
                          <Loader2 className="w-5 h-5 animate-spin" />
                        ) : (
                          <FileText className="w-5 h-5" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {isReadingPdf ? 'Extracting PDF...' : 'Import PDF'}
                        </p>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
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

                    <label className="group flex items-center gap-3.5 p-4 rounded-2xl border border-slate-200/90 bg-slate-50/70 hover:bg-blue-50/40 hover:border-blue-400 transition-all duration-150 cursor-pointer">
                      <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 group-hover:border-blue-200 group-hover:bg-blue-600 group-hover:text-white text-blue-700 flex items-center justify-center shrink-0 transition-colors">
                        <ImageIcon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          Attach Visuals
                        </p>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {images.length > 0
                            ? `${images.length} slide${images.length > 1 ? 's' : ''} attached`
                            : 'Diagrams, charts, slides'}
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

                  {/* Active Uploaded PDF Strip */}
                  {sourceFileName && (
                    <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-blue-50/70 border border-blue-200/80 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0 text-blue-950">
                        <Upload className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        <span className="font-semibold truncate">{sourceFileName}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSourceFileName('');
                          setTextInput('');
                        }}
                        className="text-blue-700 hover:text-blue-950 font-semibold cursor-pointer shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  )}

                  {/* Editorial Manuscript Textarea */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="study-material-input"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Study Notes & Extracted Manuscript
                      </label>
                      {isDragActive && (
                        <span className="text-xs font-medium text-blue-700">
                          Drop PDF or images to load
                        </span>
                      )}
                    </div>

                    <div className="rounded-2xl border border-slate-200 bg-slate-50/50 focus-within:bg-white focus-within:border-blue-600 focus-within:ring-4 focus-within:ring-blue-600/8 transition-all overflow-hidden">
                      <textarea
                        id="study-material-input"
                        rows={10}
                        value={textInput}
                        onChange={(e) => setTextInput(e.target.value)}
                        placeholder="Paste your lecture notes, article excerpt, or upload a PDF document above..."
                        className="w-full bg-transparent focus:outline-none p-4 sm:p-5 text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed resize-y studio-scrollbar"
                      />
                      <div className="px-4 py-2.5 border-t border-slate-200/70 bg-slate-50/80 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                        <span>{wordCount.toLocaleString()} words</span>
                        <span>
                          {images.length > 0
                            ? `${images.length} visual${images.length > 1 ? 's' : ''} ready`
                            : 'Supports PDF, text & images'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Attached Image Previews */}
                  {images.length > 0 && (
                    <div className="space-y-2.5 pt-1">
                      <p className="text-xs font-semibold text-slate-700">
                        Attached Visual References ({images.length}/10)
                      </p>
                      <div className="flex flex-wrap gap-3">
                        {images.map((img, idx) => (
                          <div
                            key={`${img.name || 'img'}-${idx}`}
                            className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 group"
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
                              className="absolute inset-0 bg-slate-950/65 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {/* Right 5 Cols: Broadcast Production Console */}
                <div className="lg:col-span-5 space-y-6">
                  <section className="bg-white border border-slate-200/90 rounded-3xl p-6 sm:p-7 space-y-6 shadow-sm shadow-slate-900/[0.03]">
                    <div>
                      <h2 className="font-display text-xl font-semibold text-slate-900">
                        Broadcast Console
                      </h2>
                      <p className="text-xs text-slate-500 mt-1">
                        Configure spoken language and episode runtime
                      </p>
                    </div>

                    {/* Multilingual Script Tiles */}
                    <div className="space-y-2.5">
                      <span className="block text-xs font-semibold text-slate-700">
                        Spoken Language
                      </span>
                      <div className="grid grid-cols-2 gap-2.5">
                        {LANGUAGE_OPTIONS.map((opt) => {
                          const active = language === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setLanguage(opt.value)}
                              className={`p-3.5 rounded-2xl text-left border transition-all duration-150 cursor-pointer flex items-center justify-between gap-2 ${
                                active
                                  ? 'bg-[#0b1120] border-[#0b1120] text-white shadow-sm'
                                  : 'bg-slate-50/70 border-slate-200/90 text-slate-800 hover:bg-white hover:border-slate-300'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-semibold truncate">{opt.subtitle}</p>
                                <p
                                  className={`text-xs mt-0.5 truncate ${
                                    active ? 'text-blue-300' : 'text-slate-500'
                                  }`}
                                >
                                  {opt.nativeScript}
                                </p>
                              </div>
                              {active && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Episode Runtime Selector */}
                    <div className="space-y-2.5">
                      <span className="block text-xs font-semibold text-slate-700">
                        Episode Runtime
                      </span>
                      <div className="grid grid-cols-3 gap-2.5">
                        {DURATION_OPTIONS.map((opt) => {
                          const active = duration === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setDuration(opt.value)}
                              className={`px-3 py-3 rounded-2xl text-center border transition-all duration-150 cursor-pointer ${
                                active
                                  ? 'bg-[#0b1120] border-[#0b1120] text-white shadow-sm'
                                  : 'bg-slate-50/70 border-slate-200/90 text-slate-800 hover:bg-white hover:border-slate-300'
                              }`}
                            >
                              <p className="text-sm font-semibold tabular-nums whitespace-nowrap">
                                {opt.shortLabel}
                              </p>
                              <p
                                className={`text-[11px] font-mono tabular-nums mt-0.5 whitespace-nowrap ${
                                  active ? 'text-slate-300' : 'text-slate-400'
                                }`}
                              >
                                {opt.wordEstimate.replace(' words', 'w')}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Studio Host Pairing Preview */}
                    <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-blue-700 text-white font-mono text-[11px] font-semibold flex items-center justify-center shrink-0">
                          E
                        </span>
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">Expert</p>
                          <p className="text-[11px] text-slate-500">Kore voice</p>
                        </div>
                      </div>
                      <span className="text-slate-300 font-mono text-[11px]">×</span>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-slate-800 text-white font-mono text-[11px] font-semibold flex items-center justify-center shrink-0">
                          S
                        </span>
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">Student</p>
                          <p className="text-[11px] text-slate-500">Puck voice</p>
                        </div>
                      </div>
                    </div>

                    {/* Live Instant-Cache Match Callout */}
                    {matchingCachedEpisode && (
                      <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2">
                        <div className="flex items-center gap-2 text-emerald-900 text-xs font-semibold">
                          <Zap className="w-4 h-4 text-emerald-700 shrink-0" />
                          <span>Saved episode ready for instant replay</span>
                        </div>
                        <p className="text-xs text-emerald-800 leading-relaxed">
                          <span className="font-semibold">"{matchingCachedEpisode.topic}"</span> is
                          already archived from this exact content. Opening it restores your script,
                          quiz, and audio immediately.
                        </p>
                      </div>
                    )}

                    {/* Primary Studio Action Button */}
                    <button
                      type="button"
                      onClick={() => void handleGenerate(false)}
                      disabled={status === 'generating' || isReadingPdf}
                      className={`w-full py-4 px-5 rounded-2xl font-semibold text-sm transition-all duration-150 flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-65 ${
                        matchingCachedEpisode
                          ? 'bg-emerald-700 hover:bg-emerald-800 text-white shadow-md shadow-emerald-900/15'
                          : 'bg-blue-700 hover:bg-blue-800 text-white shadow-md shadow-blue-900/20'
                      }`}
                    >
                      {status === 'generating' ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          <span>{statusMessage || 'Producing episode...'}</span>
                        </>
                      ) : matchingCachedEpisode ? (
                        <>
                          <Zap className="w-4 h-4 shrink-0" />
                          <span>Open Saved Episode Instantly</span>
                        </>
                      ) : (
                        <>
                          <Mic2 className="w-4 h-4 shrink-0" />
                          <span>Produce Podcast Episode</span>
                        </>
                      )}
                    </button>
                  </section>

                  {/* Recent Library Quick Resume Shelf */}
                  {episodes.length > 0 && (
                    <section className="space-y-3">
                      <div className="flex items-center justify-between px-1 text-xs text-slate-500">
                        <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                          <History className="w-3.5 h-3.5" />
                          Recent Episodes
                        </span>
                        <span className="font-mono tabular-nums">{episodes.length} saved</span>
                      </div>

                      <div className="bg-white border border-slate-200/90 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-xs">
                        {episodes.slice(0, 3).map((ep) => (
                          <button
                            key={ep.id}
                            type="button"
                            onClick={() => void openStoredEpisode(ep, { fromCacheMatch: false })}
                            className="group w-full px-4 py-3.5 text-left hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 truncate group-hover:text-blue-700 transition-colors">
                                {ep.topic}
                              </p>
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 truncate">
                                <span>{ep.language}</span>
                                <span aria-hidden="true">·</span>
                                <span>{ep.durationTarget}</span>
                                {ep.hasAudio && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="inline-flex items-center gap-0.5 text-emerald-700 font-medium">
                                      <Headphones className="w-3 h-3" />
                                      WAV
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                            <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-blue-700 transition-colors shrink-0" />
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* =====================================================
               OUTPUT INTERFACE: BROADCAST EPISODE STUDIO
               ===================================================== */
            <div className="space-y-7">
              {/* Unified Broadcast Stage + Audio Deck Hero */}
              <AudioDeck
                audioUrl={audioUrl}
                topic={activeEpisode.topic}
                language={activeEpisode.language}
                durationTarget={activeEpisode.durationTarget}
                sourceFileName={activeEpisode.sourceFileName}
                loadedFromCache={loadedFromCache}
                isLoadingAudio={isAudioLoading}
                loadingLabel={audioLoadingLabel}
                onDownload={handleDownloadAudio}
                isDownloading={isDownloading}
                onGenerateMissingAudio={async () => {
                  const reqId = ++activeRequestIdRef.current;
                  await synthesizeAndStoreAudio(activeEpisode, reqId);
                }}
              />

              {/* Segmented Workspace Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200/90 rounded-xl shadow-xs">
                  <button
                    type="button"
                    onClick={() => setActiveTab('episode')}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'episode'
                        ? 'bg-[#0b1120] text-white'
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
                        ? 'bg-[#0b1120] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Saved Source Material
                  </button>
                </div>

                <div className="flex items-center gap-3 text-xs text-slate-500">
                  <span className="hidden sm:inline font-mono tabular-nums">
                    {activeEpisode.script.length} dialogue turns · {activeEpisode.quiz.length}{' '}
                    questions
                  </span>
                  {activeTab === 'episode' ? (
                    <button
                      type="button"
                      onClick={() => void handleCopyText('transcript')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedTarget === 'transcript' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copied script
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy script
                        </>
                      )}
                    </button>
                  ) : (
                    activeEpisode.sourceText && (
                      <button
                        type="button"
                        onClick={() => void handleCopyText('source')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {copiedTarget === 'source' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            Copied notes
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy notes
                          </>
                        )}
                      </button>
                    )
                  )}
                </div>
              </div>

              {activeTab === 'episode' ? (
                <div className="grid lg:grid-cols-12 gap-8 items-start">
                  {/* Editorial Dialogue Transcript Column */}
                  <section className="lg:col-span-7 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200/90 rounded-2xl px-5 py-4">
                      <div>
                        <h2 className="font-display text-xl font-semibold text-slate-900">
                          Podcast Transcript
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Two-speaker discussion between Expert and Student
                        </p>
                      </div>

                      {/* Functional Speaker Filter Controls */}
                      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                        {(['all', 'expert', 'student'] as const).map((filterKey) => (
                          <button
                            key={filterKey}
                            type="button"
                            onClick={() => setSpeakerFilter(filterKey)}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer capitalize whitespace-nowrap ${
                              speakerFilter === filterKey
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {filterKey}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-3.5">
                      {filteredScript.map((turn, idx) => {
                        const isExpert = turn.speaker.toLowerCase() === 'expert';
                        return (
                          <article
                            key={`${activeEpisode.id}-turn-${idx}`}
                            className={`rounded-2xl p-5 sm:p-6 border transition-colors ${
                              isExpert
                                ? 'bg-white border-slate-200/90'
                                : 'bg-[#eef2f7]/90 border-slate-200/80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3 mb-3">
                              <div className="flex items-center gap-2.5">
                                <span
                                  className={`w-7 h-7 rounded-lg font-mono text-[11px] font-semibold flex items-center justify-center shrink-0 ${
                                    isExpert
                                      ? 'bg-blue-700 text-white'
                                      : 'bg-[#0b1120] text-white'
                                  }`}
                                >
                                  {isExpert ? 'E' : 'S'}
                                </span>
                                <span
                                  className={`text-xs font-semibold ${
                                    isExpert ? 'text-blue-800' : 'text-slate-800'
                                  }`}
                                >
                                  {turn.speaker}
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  {isExpert ? 'Host · Kore' : 'Co-host · Puck'}
                                </span>
                              </div>
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                            </div>

                            <p className="text-sm sm:text-[15px] text-slate-800 leading-[1.7] max-w-[68ch]">
                              {turn.dialogue}
                            </p>
                          </article>
                        );
                      })}
                    </div>
                  </section>

                  {/* Sticky Interactive Assessment Column */}
                  <section className="lg:col-span-5 lg:sticky lg:top-20">
                    <QuizPanel questions={activeEpisode.quiz} episodeId={activeEpisode.id} />
                  </section>
                </div>
              ) : (
                /* Saved Source Material Viewer */
                <section className="bg-white border border-slate-200/90 rounded-3xl p-6 sm:p-8 space-y-5 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200/80">
                    <div className="flex items-center gap-3">
                      <span className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200/70 text-blue-700 flex items-center justify-center shrink-0">
                        <BookOpen className="w-5 h-5" />
                      </span>
                      <div>
                        <h2 className="font-display text-lg font-semibold text-slate-900">
                          {activeEpisode.sourceFileName || 'Submitted Study Notes'}
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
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
                      Digest: {activeEpisode.contentHash.slice(0, 12)}
                    </span>
                  </div>

                  {activeEpisode.sourceText ? (
                    <pre className="whitespace-pre-wrap font-sans text-sm text-slate-700 leading-[1.75] max-h-[620px] overflow-y-auto studio-scrollbar">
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
