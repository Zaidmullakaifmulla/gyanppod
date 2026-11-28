import { DurationTarget, GyanPodResult, Language } from '../types';

function looksLikeHtml(text: string): boolean {
  const trimmed = text.trimStart().toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.startsWith('<');
}

async function parseErrorResponse(response: Response, fallback: string): Promise<string> {
  try {
    const contentType = response.headers.get('content-type') || '';
    const rawText = (await response.text()).trim();
    if (!rawText) return fallback;

    if (contentType.includes('application/json')) {
      try {
        const data = JSON.parse(rawText) as { error?: string };
        if (data?.error) return data.error;
      } catch {
        // Fall through to plain text check
      }
    }

    if (looksLikeHtml(rawText)) {
      return `${fallback}. The server returned an HTML page instead of an API response. Please refresh the page and try again.`;
    }

    return rawText;
  } catch {
    // Fall through to fallback message
  }
  return fallback;
}

export async function generateGyanPodContent(
  text: string,
  images: { data: string; mimeType: string }[],
  language: Language,
  duration: DurationTarget
): Promise<GyanPodResult> {
  const response = await fetch('/api/gemini/content', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ text, images, language, duration }),
  });

  if (!response.ok) {
    const message = await parseErrorResponse(
      response,
      `Failed to generate content (${response.status})`
    );
    throw new Error(message);
  }

  const contentType = response.headers.get('content-type') || '';
  const rawText = await response.text();

  if (!contentType.includes('application/json') || looksLikeHtml(rawText)) {
    throw new Error(
      'API server returned an unexpected HTML response instead of JSON. Please reload the app and try again.'
    );
  }

  try {
    return JSON.parse(rawText) as GyanPodResult;
  } catch {
    throw new Error('Received an invalid JSON response from the server. Please try again.');
  }
}

export async function generatePodcastAudio(
  script: { speaker: string; dialogue: string }[]
): Promise<{ audioUrl: string; blob: Blob }> {
  const response = await fetch('/api/gemini/audio', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ script }),
  });

  if (!response.ok) {
    const message = await parseErrorResponse(
      response,
      `Failed to generate audio (${response.status})`
    );
    throw new Error(message);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('audio/') && !contentType.includes('application/octet-stream')) {
    const message = await parseErrorResponse(
      response,
      'Server returned an invalid audio response.'
    );
    throw new Error(message);
  }

  const blob = await response.blob();
  const audioUrl = URL.createObjectURL(blob);
  return { audioUrl, blob };
}
