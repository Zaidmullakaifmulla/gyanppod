import React, { useState } from 'react';
import { ArrowRight, Headphones, AlertCircle } from 'lucide-react';
import studioHeroImg from '../assets/images/studio_podcast_hero_1795492956327.jpg';

interface AuthLandingProps {
  onSignIn: () => Promise<void>;
  isSigningIn: boolean;
  authError: string | null;
}

export function AuthLanding({ onSignIn, isSigningIn, authError }: AuthLandingProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="w-full border-b border-slate-200/80 bg-white/90 backdrop-blur-sm sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-xl font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            GyanPod
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#workflow" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Workflow
            </a>
            <a href="#caching" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Library
            </a>
            <a href="#languages" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Languages
            </a>
            <a href="#assessments" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Assessments
            </a>
          </nav>

          <button
            type="button"
            onClick={onSignIn}
            disabled={isSigningIn}
            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isSigningIn ? 'Signing in...' : 'Sign in'}
          </button>
        </div>
      </header>

      {/* Main Split Editorial Hero */}
      <main id="top" className="flex-1">
        <section className="max-w-7xl mx-auto px-6 lg:px-10 pt-14 pb-20 lg:pt-20 lg:pb-24">
          <div className="grid lg:grid-cols-12 gap-12 lg:gap-14 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between space-y-10 py-2">
              <div className="space-y-6">
                <p className="text-sm font-medium text-blue-700">
                  Multilingual Audio Study Studio
                </p>
                <h1 className="font-display text-4xl sm:text-5xl lg:text-[3.5rem] font-semibold tracking-tight text-slate-900 leading-[1.08] [text-wrap:balance]">
                  Turn course readings into studio podcasts you can revisit anytime.
                </h1>
                <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
                  Upload PDFs, lecture notes, or slides to produce two-speaker dialogues,
                  downloadable offline audio, and targeted comprehension quizzes. Every episode is
                  saved to your private library so returning to the same material loads immediately.
                </p>
              </div>

              <div className="space-y-4 max-w-md">
                {authError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{authError}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-3 px-6 py-3.5 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold text-base transition-colors cursor-pointer"
                >
                  <svg className="w-5 h-5 bg-white rounded-full p-0.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                    />
                    <path
                      fill="#34A853"
                      d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                    />
                  </svg>
                  <span>{isSigningIn ? 'Connecting to Google...' : 'Continue with Google'}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>

                <div
                  id="languages"
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 pt-2"
                >
                  <span>English</span>
                  <span aria-hidden="true">·</span>
                  <span>Hindi</span>
                  <span aria-hidden="true">·</span>
                  <span>Telugu</span>
                  <span aria-hidden="true">·</span>
                  <span>Kannada</span>
                  <span aria-hidden="true">·</span>
                  <span>Offline WAV export</span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[360px] lg:min-h-[480px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-900">
                {!imgFailed ? (
                  <img
                    src={studioHeroImg}
                    alt="Minimalist recording studio desk with broadcast microphone, headphones, and study notebook"
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-4 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-slate-300 p-8">
                    <Headphones className="w-12 h-12 text-blue-400" />
                    <span className="font-display text-xl text-white">GyanPod Studio</span>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent" />
                <div className="absolute bottom-0 inset-x-0 p-6 sm:p-8 text-white">
                  <p className="text-xs font-mono tracking-wide text-slate-300 mb-1.5">
                    Two-speaker broadcast synthesis
                  </p>
                  <p className="font-display text-lg sm:text-xl font-medium text-white max-w-md leading-snug">
                    Your readings, dialogue scripts, quizzes, and audio remain linked to your account.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Clean 3-Column Feature Architecture */}
        <section id="workflow" className="border-t border-slate-200/80 bg-white">
          <div className="max-w-7xl mx-auto px-6 lg:px-10 py-16 lg:py-20">
            <div className="grid md:grid-cols-3 gap-10 lg:gap-12">
              <div className="space-y-3">
                <p className="font-mono text-xs text-slate-400 tabular-nums">01</p>
                <h2 className="text-lg font-semibold text-slate-900">
                  Multimodal Study Intake
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Import full PDF chapters, paste raw lecture notes, or attach diagram slides. Source
                  text is archived with every generated episode for quick side-by-side reference.
                </p>
              </div>

              <div id="caching" className="space-y-3">
                <p className="font-mono text-xs text-slate-400 tabular-nums">02</p>
                <h2 className="text-lg font-semibold text-slate-900">
                  Instant Content-Hash Caching
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Each signed-in learner maintains a private cloud library. Re-uploading a previously
                  processed PDF or text note retrieves your stored dialogue, quiz, and audio
                  immediately without waiting for regeneration.
                </p>
              </div>

              <div id="assessments" className="space-y-3">
                <p className="font-mono text-xs text-slate-400 tabular-nums">03</p>
                <h2 className="text-lg font-semibold text-slate-900">
                  Offline Audio & Knowledge Checks
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Listen with variable playback speed, download standard WAV files for offline
                  commutes, and test comprehension with auto-graded explanations.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200/80 bg-slate-50">
        <div className="max-w-7xl mx-auto px-6 lg:px-10 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>GyanPod Educational Podcast Studio</span>
          <span>Private account history powered by Google Sign-In</span>
        </div>
      </footer>
    </div>
  );
}
