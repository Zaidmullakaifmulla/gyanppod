export enum Language {
  ENGLISH = 'English',
  HINDI = 'Hindi',
  TELUGU = 'Telugu',
  KANNADA = 'Kannada',
}

export type DurationTarget = '2 Minutes' | '5 Minutes' | '10 Minutes';

export type SourceType = 'text' | 'pdf' | 'images' | 'mixed';

export interface PodcastDialog {
  speaker: string;
  dialogue: string;
}

export interface QuizQuestion {
  id: number;
  question: string;
  options: string[];
  answer: string;
  explanation: string;
}

export interface GyanPodResult {
  project_name: string;
  header: {
    topic: string;
    language: string;
    duration_target: string;
  };
  podcast_content: {
    script: PodcastDialog[];
  };
  assessment: {
    quiz: QuizQuestion[];
  };
}

export interface StoredEpisode {
  id: string;
  ownerId: string;
  contentHash: string;
  sourceType: SourceType;
  sourceFileName: string;
  sourceText: string;
  imageCount: number;
  topic: string;
  language: Language;
  durationTarget: DurationTarget;
  projectName: string;
  script: PodcastDialog[];
  quiz: QuizQuestion[];
  hasAudio: boolean;
  audioChunkCount: number;
  audioMimeType: string;
  createdAtMs: number;
  updatedAtMs: number;
}
