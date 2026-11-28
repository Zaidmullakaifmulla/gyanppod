import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, RotateCcw } from 'lucide-react';
import { QuizQuestion } from '../types';

interface QuizPanelProps {
  questions: QuizQuestion[];
  episodeId: string;
}

export function QuizPanel({ questions, episodeId }: QuizPanelProps) {
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, string>>({});

  useEffect(() => {
    setSelectedAnswers({});
  }, [episodeId]);

  const answeredCount = Object.keys(selectedAnswers).length;
  const correctCount = questions.reduce((acc, q) => {
    return acc + (selectedAnswers[q.id] === q.answer ? 1 : 0);
  }, 0);

  if (questions.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
        No assessment questions were generated for this episode.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            Knowledge Check
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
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
            Reset quiz
          </button>
        )}
      </div>

      <div className="space-y-5">
        {questions.map((q, index) => {
          const chosen = selectedAnswers[q.id];
          const isAnswered = chosen !== undefined;
          const isCorrect = chosen === q.answer;

          return (
            <div
              key={`${episodeId}-${q.id}-${index}`}
              className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="space-y-1.5">
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  Question {String(index + 1).padStart(2, '0')}
                </span>
                <p className="text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                  {q.question}
                </p>
              </div>

              <div className="space-y-2">
                {q.options.map((option) => {
                  const isSelected = chosen === option;
                  const isRightAnswer = option === q.answer;

                  let buttonClasses =
                    'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50';
                  if (isAnswered) {
                    if (isRightAnswer) {
                      buttonClasses = 'border-emerald-300 bg-emerald-50 text-emerald-950 font-medium';
                    } else if (isSelected) {
                      buttonClasses = 'border-red-300 bg-red-50 text-red-900';
                    } else {
                      buttonClasses = 'border-slate-200/70 bg-slate-50/50 text-slate-400';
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
                      className={`w-full text-left px-4 py-3 rounded-xl border text-sm transition-colors flex items-center justify-between gap-3 ${buttonClasses} ${
                        !isAnswered ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <span className="leading-snug">{option}</span>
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
                      ? 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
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
