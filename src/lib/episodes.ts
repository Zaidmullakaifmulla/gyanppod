import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  DurationTarget,
  GyanPodResult,
  Language,
  PodcastDialog,
  QuizQuestion,
  SourceType,
  StoredEpisode,
} from '../types';

const AUDIO_CHUNK_CHAR_LIMIT = 450_000;
const MAX_AUDIO_CHUNKS = 120;
const MAX_SOURCE_TEXT_LENGTH = 200_000;
const IDB_NAME = 'gyanpod_audio_cache_v1';
const IDB_STORE = 'audio_blobs';

function openAudioDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function getCachedAudioBlob(cacheKey: string): Promise<Blob | null> {
  const database = await openAudioDb();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(cacheKey);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function setCachedAudioBlob(cacheKey: string, blob: Blob): Promise<void> {
  const database = await openAudioDb();
  if (!database) return;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(blob, cacheKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function deleteCachedAudioBlob(cacheKey: string): Promise<void> {
  const database = await openAudioDb();
  if (!database) return;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.delete(cacheKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function sha256Hex(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function computeContentHash(params: {
  text: string;
  images: { data: string; mimeType: string }[];
  language: Language;
  duration: DurationTarget;
}): Promise<string> {
  const normalizedText = params.text.trim().replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ');
  const imageDigests = await Promise.all(
    params.images.map((img) => sha256Hex(`${img.mimeType}:${img.data}`))
  );
  imageDigests.sort();
  const canonicalPayload = JSON.stringify({
    v: 1,
    text: normalizedText,
    images: imageDigests,
    language: params.language,
    duration: params.duration,
  });
  return sha256Hex(canonicalPayload);
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + CHUNK_SIZE);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timestampToMs(ts: unknown): number {
  if (ts instanceof Timestamp) {
    return ts.toMillis();
  }
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts) {
    return Number((ts as { toMillis: () => number }).toMillis()) || Date.now();
  }
  return Date.now();
}

function mapDocToStoredEpisode(id: string, data: Record<string, unknown>): StoredEpisode {
  return {
    id,
    ownerId: String(data.ownerId || ''),
    contentHash: String(data.contentHash || id),
    sourceType: (data.sourceType as SourceType) || 'text',
    sourceFileName: String(data.sourceFileName || ''),
    sourceText: String(data.sourceText || ''),
    imageCount: Number(data.imageCount || 0),
    topic: String(data.topic || 'Untitled Episode'),
    language: (data.language as Language) || Language.ENGLISH,
    durationTarget: (data.durationTarget as DurationTarget) || '2 Minutes',
    projectName: String(data.projectName || 'GyanPod Episode'),
    script: Array.isArray(data.script) ? (data.script as PodcastDialog[]) : [],
    quiz: Array.isArray(data.quiz) ? (data.quiz as QuizQuestion[]) : [],
    hasAudio: Boolean(data.hasAudio),
    audioChunkCount: Number(data.audioChunkCount || 0),
    audioMimeType: String(data.audioMimeType || 'audio/wav'),
    createdAtMs: timestampToMs(data.createdAt),
    updatedAtMs: timestampToMs(data.updatedAt),
  };
}

export function episodeToGyanPodResult(episode: StoredEpisode): GyanPodResult {
  return {
    project_name: episode.projectName,
    header: {
      topic: episode.topic,
      language: episode.language,
      duration_target: episode.durationTarget,
    },
    podcast_content: {
      script: episode.script,
    },
    assessment: {
      quiz: episode.quiz,
    },
  };
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const existing = await getDoc(ref);
    const displayName = (user.displayName || '').slice(0, 160);
    const email = (user.email || '').slice(0, 254);
    const photoURL = (user.photoURL || '').slice(0, 1024);

    if (!existing.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName,
        email,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeToUserEpisodes(
  uid: string,
  onData: (episodes: StoredEpisode[]) => void,
  onError?: (error: Error) => void
): () => void {
  const path = `users/${uid}/episodes`;
  const q = query(collection(db, 'users', uid, 'episodes'), where('ownerId', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((docSnap) => mapDocToStoredEpisode(docSnap.id, docSnap.data()))
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function getCachedEpisode(
  uid: string,
  contentHash: string
): Promise<StoredEpisode | null> {
  const path = `users/${uid}/episodes/${contentHash}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'episodes', contentHash));
    if (!snap.exists()) return null;
    return mapDocToStoredEpisode(snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function touchEpisodeUpdatedAt(uid: string, episodeId: string): Promise<void> {
  const path = `users/${uid}/episodes/${episodeId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'episodes', episodeId), {
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function sanitizeScript(script: PodcastDialog[]): PodcastDialog[] {
  const cleaned = script
    .filter((item) => item && typeof item.dialogue === 'string' && item.dialogue.trim().length > 0)
    .slice(0, 200)
    .map((item) => ({
      speaker: String(item.speaker || 'Expert').slice(0, 60),
      dialogue: String(item.dialogue).slice(0, 4000),
    }));

  if (cleaned.length === 0) {
    return [{ speaker: 'Expert', dialogue: 'Episode summary generated.' }];
  }
  return cleaned;
}

function sanitizeQuiz(quiz: QuizQuestion[]): QuizQuestion[] {
  return quiz.slice(0, 30).map((q, idx) => ({
    id: Number.isInteger(q.id) ? q.id : idx + 1,
    question: String(q.question || '').slice(0, 500),
    options: Array.isArray(q.options)
      ? q.options.slice(0, 6).map((opt) => String(opt).slice(0, 300))
      : [],
    answer: String(q.answer || '').slice(0, 300),
    explanation: String(q.explanation || '').slice(0, 1000),
  }));
}

export async function saveEpisodeToFirestore(params: {
  uid: string;
  contentHash: string;
  sourceType: SourceType;
  sourceFileName: string;
  sourceText: string;
  imageCount: number;
  language: Language;
  duration: DurationTarget;
  result: GyanPodResult;
  overwriteExisting?: boolean;
}): Promise<StoredEpisode> {
  const {
    uid,
    contentHash,
    sourceType,
    sourceFileName,
    sourceText,
    imageCount,
    language,
    duration,
    result,
    overwriteExisting = false,
  } = params;

  const path = `users/${uid}/episodes/${contentHash}`;
  const ref = doc(db, 'users', uid, 'episodes', contentHash);

  const topic = (result.header.topic || 'Untitled Episode').trim().slice(0, 300) || 'Untitled Episode';
  const projectName =
    (result.project_name || topic || 'GyanPod Episode').trim().slice(0, 200) || 'GyanPod Episode';
  const script = sanitizeScript(result.podcast_content.script || []);
  const quiz = sanitizeQuiz(result.assessment.quiz || []);
  const safeFileName = sourceFileName.trim().slice(0, 260);
  const safeSourceText = sourceText.slice(0, MAX_SOURCE_TEXT_LENGTH);
  const safeImageCount = Math.min(20, Math.max(0, Math.floor(imageCount)));

  try {
    if (overwriteExisting) {
      await updateDoc(ref, {
        topic,
        projectName,
        script,
        quiz,
        hasAudio: false,
        audioChunkCount: 0,
        audioMimeType: '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        contentHash,
        sourceType,
        sourceFileName: safeFileName,
        sourceText: safeSourceText,
        imageCount: safeImageCount,
        topic,
        language,
        durationTarget: duration,
        projectName,
        script,
        quiz,
        hasAudio: false,
        audioChunkCount: 0,
        audioMimeType: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const now = Date.now();
    return {
      id: contentHash,
      ownerId: uid,
      contentHash,
      sourceType,
      sourceFileName: safeFileName,
      sourceText: safeSourceText,
      imageCount: safeImageCount,
      topic,
      language,
      durationTarget: duration,
      projectName,
      script,
      quiz,
      hasAudio: false,
      audioChunkCount: 0,
      audioMimeType: '',
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (error) {
    handleFirestoreError(error, overwriteExisting ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

async function clearAudioChunks(uid: string, episodeId: string): Promise<void> {
  const chunksPath = `users/${uid}/episodes/${episodeId}/audioChunks`;
  try {
    const q = query(
      collection(db, 'users', uid, 'episodes', episodeId, 'audioChunks'),
      where('ownerId', '==', uid)
    );
    const snap = await getDocs(q);
    if (snap.empty) return;
    await Promise.all(snap.docs.map((docSnap) => deleteDoc(docSnap.ref)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, chunksPath);
  }
}

export async function saveAudioChunksToFirestore(
  uid: string,
  episodeId: string,
  audioBlob: Blob
): Promise<{ savedToCloud: boolean; chunkCount: number }> {
  const cacheKey = `${uid}:${episodeId}`;
  await setCachedAudioBlob(cacheKey, audioBlob);

  const arrayBuffer = await audioBlob.arrayBuffer();
  const base64 = uint8ArrayToBase64(new Uint8Array(arrayBuffer));

  const chunks: string[] = [];
  for (let offset = 0; offset < base64.length; offset += AUDIO_CHUNK_CHAR_LIMIT) {
    chunks.push(base64.slice(offset, offset + AUDIO_CHUNK_CHAR_LIMIT));
  }

  if (chunks.length === 0 || chunks.length > MAX_AUDIO_CHUNKS) {
    return { savedToCloud: false, chunkCount: 0 };
  }

  await clearAudioChunks(uid, episodeId);

  const chunksPath = `users/${uid}/episodes/${episodeId}/audioChunks`;
  try {
    const BATCH_CONCURRENCY = 6;
    for (let i = 0; i < chunks.length; i += BATCH_CONCURRENCY) {
      const batch = chunks.slice(i, i + BATCH_CONCURRENCY);
      await Promise.all(
        batch.map((chunkData, offset) => {
          const chunkIndex = i + offset;
          const chunkId = `chunk_${String(chunkIndex).padStart(4, '0')}`;
          return setDoc(doc(db, 'users', uid, 'episodes', episodeId, 'audioChunks', chunkId), {
            ownerId: uid,
            episodeId,
            chunkIndex,
            data: chunkData,
            createdAt: serverTimestamp(),
          });
        })
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, chunksPath);
  }

  const episodePath = `users/${uid}/episodes/${episodeId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'episodes', episodeId), {
      hasAudio: true,
      audioChunkCount: chunks.length,
      audioMimeType: audioBlob.type || 'audio/wav',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, episodePath);
  }

  return { savedToCloud: true, chunkCount: chunks.length };
}

export async function loadEpisodeAudioUrl(
  uid: string,
  episodeId: string,
  hasAudio: boolean
): Promise<string | null> {
  const cacheKey = `${uid}:${episodeId}`;
  const localBlob = await getCachedAudioBlob(cacheKey);
  if (localBlob && localBlob.size > 0) {
    return URL.createObjectURL(localBlob);
  }

  if (!hasAudio) return null;

  const chunksPath = `users/${uid}/episodes/${episodeId}/audioChunks`;
  try {
    const q = query(
      collection(db, 'users', uid, 'episodes', episodeId, 'audioChunks'),
      where('ownerId', '==', uid)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;

    const ordered = snap.docs
      .map((d) => ({
        chunkIndex: Number(d.data().chunkIndex ?? 0),
        data: String(d.data().data ?? ''),
      }))
      .sort((a, b) => a.chunkIndex - b.chunkIndex);

    const combinedBase64 = ordered.map((c) => c.data).join('');
    if (!combinedBase64) return null;

    const bytes = base64ToUint8Array(combinedBase64);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
    await setCachedAudioBlob(cacheKey, blob);
    return URL.createObjectURL(blob);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, chunksPath);
  }
}

export async function deleteUserEpisode(uid: string, episodeId: string): Promise<void> {
  await deleteCachedAudioBlob(`${uid}:${episodeId}`);
  await clearAudioChunks(uid, episodeId);

  const episodePath = `users/${uid}/episodes/${episodeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'episodes', episodeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, episodePath);
  }
}
