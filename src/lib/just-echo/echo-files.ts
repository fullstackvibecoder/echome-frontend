/**
 * What the Echo box does with a file that is not a video or listing photos:
 * audio, PDF, DOCX, TXT, MD and MBOX. The kinds come from the classic box's
 * classifier, so both boxes agree on what a file is.
 */
import { api } from '@/lib/api-client';
import { classifyFile, MAX_ECHO_AUDIO_BYTES, MAX_ECHO_DOCUMENT_BYTES, MAX_ECHO_TEXT_BYTES, MAX_ECHO_VIDEO_BYTES, ECHO_VIDEO_COMPRESS_HINT_BYTES } from '@/components/echo/intent-meta';
import { MAX_MESSAGE_CHARS } from '@/lib/just-echo-client';

export type EchoFileKind = 'audio' | 'document' | 'text' | 'mbox';
export type FileChoice = 'voice' | 'content';

export const UNSUPPORTED_FILE_LINE = 'Echo takes video, audio, PDF, DOCX, TXT, MD and MBOX files.';
export const DOC_LINE = 'Old .doc files do not work. Save it as .docx or PDF first.';
export const ONE_FILE_LINE = 'One file at a time. Took the first.';
export const AUDIO_TOO_BIG_LINE = 'Audio files must be under 250 MB.';
export const DOCUMENT_TOO_BIG_LINE = 'Documents must be under 500 MB.';
export const TEXT_TOO_BIG_LINE = 'Text files must be under 1 MB.';
export const VIDEO_TOO_BIG_LINE = 'Videos must be under 5 GB. Shrink it first with the free compressor at /tools/compress-video, then come back.';
export const VIDEO_COMPRESS_LINE = 'Over 2 GB, uploads can time out on slower connections. Compressing first is faster.';
export const PASTE_TOO_LONG_LINE = 'That is too long for one message. Trim it, or attach it as a .txt file.';
export const TRANSCRIBE_FAILED_LINE = 'Could not turn that audio into text. Try again or use a smaller file.';
export const TEXT_LONG_FOR_CONTENT_LINE = 'That is too long to make content from in one go. Add it to your Voice instead, or trim it.';
export const NO_KB_LINE = 'No Voice found. Add something to your Voice first.';
export const NO_EMAILS_LINE = 'No emails found in that archive. Make sure you exported your "Sent" folder.';
export const INGEST_FAILED_LINE = 'That did not go through. Try again.';

export type FilePlan =
  | { kind: 'error'; line: string }
  | { kind: 'file'; file: File; fileKind: EchoFileKind; note: string | null };

/** The file kinds that can also become content (documents and email archives go to Voice only). */
export function canMakeContent(kind: EchoFileKind): boolean {
  return kind === 'audio' || kind === 'text';
}

/**
 * Plan a drop of non-video, non-photo files. Returns null when the drop is not for this planner
 * (a video, photos, or audio that belongs to staged photos), so the reel and video paths decide.
 */
export function planFileDrop(files: File[], stagedPhotos: number): FilePlan | null {
  if (files.length === 0) return null;
  if (files.some((f) => f.type.startsWith('video/') || f.type.startsWith('image/'))) return null;
  const first = files[0];
  // The old classifier files .doc under documents; the Voice uploader cannot read it, so stop it here.
  if (/\.doc$/i.test(first.name) || first.type === 'application/msword') return { kind: 'error', line: DOC_LINE };
  const kind = classifyFile(first);
  if (kind === 'audio' && stagedPhotos > 0) return null;
  if (kind === 'video') return null;
  if (kind === 'unsupported') {
    return { kind: 'error', line: UNSUPPORTED_FILE_LINE };
  }
  if (kind === 'audio' && first.size > MAX_ECHO_AUDIO_BYTES) return { kind: 'error', line: AUDIO_TOO_BIG_LINE };
  if (kind === 'document' && first.size > MAX_ECHO_DOCUMENT_BYTES) return { kind: 'error', line: DOCUMENT_TOO_BIG_LINE };
  if (kind === 'text' && first.size > MAX_ECHO_TEXT_BYTES) return { kind: 'error', line: TEXT_TOO_BIG_LINE };
  return { kind: 'file', file: first, fileKind: kind, note: files.length > 1 ? ONE_FILE_LINE : null };
}

/** Size checks for a video, run before the upload starts. */
export function checkVideoSize(file: File): { ok: false; line: string } | { ok: true; note: string | null } {
  if (file.size > MAX_ECHO_VIDEO_BYTES) return { ok: false, line: VIDEO_TOO_BIG_LINE };
  return { ok: true, note: file.size > ECHO_VIDEO_COMPRESS_HINT_BYTES ? VIDEO_COMPRESS_LINE : null };
}

export type FileWork =
  | { ok: true; /** Words for the receipt row. */ receipt: string; /** Text to send to Echo as the message, for "make content". */ text?: string }
  | { ok: false; message: string };

let cachedKbId: string | null = null;
async function defaultKbId(): Promise<string | null> {
  if (cachedKbId) return cachedKbId;
  try {
    const res = await api.kb.list();
    if (res.success && res.data && res.data.length > 0) {
      cachedKbId = (res.data.find((kb) => kb.is_default) ?? res.data[0]).id;
      return cachedKbId;
    }
  } catch {
    // the caller shows NO_KB_LINE
  }
  return null;
}

/** Blob.text() where it exists, a FileReader where it does not (older Safari). */
function readText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { error?: { message?: string } | string } }; message?: string } | null;
  const data = e?.response?.data?.error;
  const fromServer = typeof data === 'string' ? data : data?.message;
  return fromServer || fallback;
}

/** Add a file to the user's Voice the same way the classic box did. */
export async function addFileToVoice(file: File, kind: EchoFileKind): Promise<FileWork> {
  try {
    if (kind === 'audio') {
      await api.kbContent.ingestVoice({ audioBlob: file, title: file.name, fileName: file.name });
      return { ok: true, receipt: `${file.name} to your Voice` };
    }
    if (kind === 'document') {
      const kbId = await defaultKbId();
      if (!kbId) return { ok: false, message: NO_KB_LINE };
      await api.files.upload(kbId, file);
      return { ok: true, receipt: `${file.name} to your Voice` };
    }
    if (kind === 'text') {
      const text = await readText(file);
      await api.kbContent.paste({ text, sourceType: 'writing_sample', title: file.name });
      return { ok: true, receipt: `${file.name} to your Voice` };
    }
    // mbox: parsed in the browser, then sent in one batch. The parser stays out of the first bundle.
    const { parseMboxFile } = await import('@/lib/mbox-parser');
    const parsed = await parseMboxFile(file, { maxEmails: 100, minContentLength: 50 });
    if (parsed.emails.length === 0) return { ok: false, message: NO_EMAILS_LINE };
    await api.kbContent.ingestParsedEmails({
      emails: parsed.emails,
      fileName: file.name,
      parseStats: {
        totalEmailsFound: parsed.totalEmailsFound,
        emailsParsed: parsed.emailsParsed,
        emailsFiltered: parsed.emailsFiltered,
        parseErrors: parsed.parseErrors,
      },
    });
    return { ok: true, receipt: `${parsed.emails.length} emails to your Voice` };
  } catch (err) {
    return { ok: false, message: errorMessage(err, INGEST_FAILED_LINE) };
  }
}

/** Turn an audio or text file into the text Echo makes content from. */
export async function fileToContentText(file: File, kind: EchoFileKind): Promise<FileWork> {
  try {
    let text = '';
    if (kind === 'audio') {
      const res = await api.kbContent.transcribeVoice(file);
      if (!res.success || !res.text) return { ok: false, message: TRANSCRIBE_FAILED_LINE };
      text = res.text;
    } else if (kind === 'text') {
      text = await readText(file);
    } else {
      return { ok: false, message: INGEST_FAILED_LINE };
    }
    text = text.trim();
    if (text.length > MAX_MESSAGE_CHARS) return { ok: false, message: TEXT_LONG_FOR_CONTENT_LINE };
    if (text.length === 0) return { ok: false, message: kind === 'audio' ? TRANSCRIBE_FAILED_LINE : 'That file is empty.' };
    return { ok: true, receipt: file.name, text };
  } catch (err) {
    return { ok: false, message: errorMessage(err, kind === 'audio' ? TRANSCRIBE_FAILED_LINE : INGEST_FAILED_LINE) };
  }
}
