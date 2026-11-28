import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, RotateCcw, Award } from 'lucide-react';
import { QuizQuestion } from '../types';

interface QuizPanelProps {
  questions: QuizQuestion[];
  episodeId: string;
}

const OPTION_KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];

export function QuizPanel({ questions, episodeId }: QuizPanelProps) {
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, string>>({});

  useEffect(() => {
    setSelectedAnswers({});
  }, [episodeId]);

  const answeredCount = Object.keys(selectedAnswers).length;
  const correctCount = questions.reduce((acc, q) => {
    return acc + (selectedAnswers[q.id] === q.answer ? 1 : 0);
  }, 0);
  const progressPct = questions.length > 0 ? Math.round((answeredCount / questions.length) * 100) : 0;
  const isCompleted = questions.length > 0 && answeredCount === questions.length;

  if (questions.length === 0) {
    return (
      <div className="bg-white border border-slate-200/90 rounded-2xl p-8 text-center text-sm text-slate-500">
        No assessment questions were generated for this episode.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Sticky Mastery Header */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-semibold text-slate-900">
              Knowledge Check
            </h2>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {answeredCount} of {questions.length} answered
              {answeredCount > 0 && ` · ${correctCount} correct`}
            </p>
          </div>

          {answeredCount > 0 && (
            <button
              type="button"
              onClick={() => setSelectedAnswers({})}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-blue-600 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {isCompleted && (
            <div className="pt-2 flex items-center gap-2 text-xs font-medium text-emerald-700">
              <Award className="w-4 h-4 shrink-0" />
              <span className="tabular-nums">
                Completed · Final score {correctCount}/{questions.length} (
                {Math.round((correctCount / questions.length) * 100)}%)
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Question Cards */}
      <div className="space-y-4">
        {questions.map((q, index) => {
          const chosen = selectedAnswers[q.id];
          const isAnswered = chosen !== undefined;
          const isCorrect = chosen === q.answer;

          return (
            <div
              key={`${episodeId}-${q.id}-${index}`}
              className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="space-y-1.5">
                <span className="font-mono text-[11px] font-medium text-slate-400 tabular-nums">
                  Question {String(index + 1).padStart(2, '0')} / {String(questions.length).padStart(2, '0')}
                </span>
                <p className="text-sm sm:text-[15px] font-semibold text-slate-900 leading-snug">
                  {q.question}
                </p>
              </div>

              <div className="space-y-2">
                {q.options.map((option, optIdx) => {
                  const isSelected = chosen === option;
                  const isRightAnswer = option === q.answer;
                  const keyLabel = OPTION_KEYS[optIdx] || String(optIdx + 1);

                  let buttonClasses =
                    'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/40';
                  let keyClasses = 'bg-slate-100 text-slate-600 border-slate-200';

                  if (isAnswered) {
                    if (isRightAnswer) {
                      buttonClasses = 'border-emerald-300 bg-emerald-50/90 text-emerald-950 font-medium';
                      keyClasses = 'bg-emerald-600 text-white border-emerald-600';
                    } else if (isSelected) {
                      buttonClasses = 'border-red-300 bg-red-50/90 text-red-950';
                      keyClasses = 'bg-red-600 text-white border-red-600';
                    } else {
                      buttonClasses = 'border-slate-200/70 bg-slate-50/60 text-slate-400';
                      keyClasses = 'bg-slate-100/70 text-slate-400 border-slate-200/60';
                    }
                  }

                  return (
                    <button
                      key={option}
                      type="button"
                      disabled={isAnswered}
                      onClick={() =>
                        setSelectedAnswers((prev) => ({
                          ...prev,
                          [q.id]: option,
                        }))
                      }
                      className={`w-full text-left px-3.5 py-3 rounded-xl border text-sm transition-all duration-150 flex items-center justify-between gap-3 ${buttonClasses} ${
                        !isAnswered ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-md border text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 transition-colors ${keyClasses}`}
                        >
                          {keyLabel}
                        </span>
                        <span className="leading-snug">{option}</span>
                      </div>

                      {isAnswered && isRightAnswer && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 shrink-0">
                          <CheckCircle2 className="w-4 h-4" />
                          Correct
                        </span>
                      )}
                      {isAnswered && isSelected && !isRightAnswer && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 shrink-0">
                          <XCircle className="w-4 h-4" />
                          Incorrect
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {isAnswered && (
                <div
                  className={`p-3.5 rounded-xl text-xs leading-relaxed border ${
                    isCorrect
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <span className="font-semibold">
                    {isCorrect ? 'Correct. ' : 'Explanation: '}
                  </span>
                  {q.explanation}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
