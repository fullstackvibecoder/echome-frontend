import { describe, it, expect, vi, beforeEach } from 'vitest';

const api = vi.hoisted(() => ({
  kb: { list: vi.fn() },
  files: { upload: vi.fn() },
  kbContent: { ingestVoice: vi.fn(), paste: vi.fn(), ingestParsedEmails: vi.fn(), transcribeVoice: vi.fn() },
}));
vi.mock('@/lib/api-client', () => ({ api }));
const parseMboxFile = vi.fn();
vi.mock('@/lib/mbox-parser', () => ({ parseMboxFile: (...a: unknown[]) => parseMboxFile(...a) }));

import { addFileToVoice, canMakeContent, checkVideoSize, fileToContentText, planFileDrop } from './echo-files';

const f = (name: string, type = '', size?: number) => {
  const file = new File(['x'], name, { type });
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
  return file;
};

beforeEach(() => {
  vi.clearAllMocks();
  api.kb.list.mockResolvedValue({ success: true, data: [{ id: 'kb-1', is_default: true }] });
});

describe('planFileDrop', () => {
  it('classifies each kind with the classic classifier', () => {
    const kinds = (name: string, type = '') => {
      const p = planFileDrop([f(name, type)], 0);
      return p && p.kind === 'file' ? p.fileKind : p;
    };
    expect(kinds('a.pdf', 'application/pdf')).toBe('document');
    expect(kinds('a.docx')).toBe('document');
    expect(kinds('a.txt', 'text/plain')).toBe('text');
    expect(kinds('a.md')).toBe('text');
    expect(kinds('a.mbox')).toBe('mbox');
    expect(kinds('a.m4a')).toBe('audio');
    expect(kinds('a.mp3', 'audio/mpeg')).toBe('audio');
  });

  it('refuses .doc and unsupported types', () => {
    expect(planFileDrop([f('a.doc', 'application/msword')], 0)).toMatchObject({ kind: 'error' });
    expect(planFileDrop([f('a.zip', 'application/zip')], 0)).toMatchObject({ kind: 'error' });
  });

  it('leaves video, photos and reel voice memos to the other planners', () => {
    expect(planFileDrop([f('a.mp4', 'video/mp4')], 0)).toBeNull();
    expect(planFileDrop([f('a.jpg', 'image/jpeg')], 0)).toBeNull();
    expect(planFileDrop([f('a.m4a', 'audio/mp4')], 3)).toBeNull();
    expect(planFileDrop([f('a.m4a', 'audio/mp4')], 0)).toMatchObject({ kind: 'file', fileKind: 'audio' });
  });

  it('enforces the size caps and notes extra files', () => {
    expect(planFileDrop([f('a.m4a', 'audio/mp4', 251 * 1024 * 1024)], 0)).toMatchObject({ kind: 'error' });
    expect(planFileDrop([f('a.pdf', 'application/pdf', 501 * 1024 * 1024)], 0)).toMatchObject({ kind: 'error' });
    expect(planFileDrop([f('a.txt', 'text/plain', 2 * 1024 * 1024)], 0)).toMatchObject({ kind: 'error' });
    expect(planFileDrop([f('a.pdf', 'application/pdf'), f('b.pdf', 'application/pdf')], 0)).toMatchObject({ kind: 'file', note: expect.stringContaining('One file') });
  });

  it('only audio and text can become content', () => {
    expect(canMakeContent('audio')).toBe(true);
    expect(canMakeContent('text')).toBe(true);
    expect(canMakeContent('document')).toBe(false);
    expect(canMakeContent('mbox')).toBe(false);
  });
});

describe('checkVideoSize', () => {
  it('refuses over 5 GB, hints over 2 GB, passes small files', () => {
    expect(checkVideoSize(f('a.mp4', 'video/mp4', 5 * 1024 ** 3 + 1))).toMatchObject({ ok: false });
    expect(checkVideoSize(f('a.mp4', 'video/mp4', 3 * 1024 ** 3))).toMatchObject({ ok: true, note: expect.stringContaining('2 GB') });
    expect(checkVideoSize(f('a.mp4', 'video/mp4', 100))).toEqual({ ok: true, note: null });
  });
});

describe('addFileToVoice', () => {
  it('audio goes to ingestVoice', async () => {
    api.kbContent.ingestVoice.mockResolvedValue({});
    const file = f('m.m4a');
    const r = await addFileToVoice(file, 'audio');
    expect(api.kbContent.ingestVoice).toHaveBeenCalledWith({ audioBlob: file, title: 'm.m4a', fileName: 'm.m4a' });
    expect(r).toMatchObject({ ok: true });
  });

  it('documents go through files.upload with the default KB', async () => {
    api.files.upload.mockResolvedValue({});
    const file = f('a.pdf', 'application/pdf');
    expect(await addFileToVoice(file, 'document')).toMatchObject({ ok: true });
    expect(api.files.upload).toHaveBeenCalledWith('kb-1', file);
  });

  it('text is pasted as a writing sample', async () => {
    api.kbContent.paste.mockResolvedValue({});
    const file = new File(['my words'], 'a.txt', { type: 'text/plain' });
    expect(await addFileToVoice(file, 'text')).toMatchObject({ ok: true });
    expect(api.kbContent.paste).toHaveBeenCalledWith({ text: 'my words', sourceType: 'writing_sample', title: 'a.txt' });
  });

  it('mbox is parsed in the browser and sent in a batch', async () => {
    parseMboxFile.mockResolvedValue({ emails: [{ messageId: '1' }], totalEmailsFound: 4, emailsParsed: 2, emailsFiltered: 1, parseErrors: 0 });
    api.kbContent.ingestParsedEmails.mockResolvedValue({});
    const r = await addFileToVoice(f('Sent.mbox'), 'mbox');
    expect(parseMboxFile).toHaveBeenCalledWith(expect.anything(), { maxEmails: 100, minContentLength: 50 });
    expect(api.kbContent.ingestParsedEmails).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'Sent.mbox', emails: [{ messageId: '1' }] }));
    expect(r).toEqual({ ok: true, receipt: '1 emails to your Voice' });
  });

  it('an empty mbox is an error and nothing is sent', async () => {
    parseMboxFile.mockResolvedValue({ emails: [], totalEmailsFound: 0, emailsParsed: 0, emailsFiltered: 0, parseErrors: 0 });
    const r = await addFileToVoice(f('Sent.mbox'), 'mbox');
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining('No emails') });
    expect(api.kbContent.ingestParsedEmails).not.toHaveBeenCalled();
  });

  it('a failed request becomes an error line', async () => {
    api.kbContent.ingestVoice.mockRejectedValue({ response: { data: { error: { message: 'Too big' } } } });
    expect(await addFileToVoice(f('m.m4a'), 'audio')).toEqual({ ok: false, message: 'Too big' });
  });
});

describe('fileToContentText', () => {
  it('audio is transcribed to text', async () => {
    api.kbContent.transcribeVoice.mockResolvedValue({ success: true, text: ' hello world ' });
    const r = await fileToContentText(f('m.m4a'), 'audio');
    expect(r).toMatchObject({ ok: true, text: 'hello world' });
  });

  it('a failed transcript is an error', async () => {
    api.kbContent.transcribeVoice.mockResolvedValue({ success: false, text: '' });
    expect(await fileToContentText(f('m.m4a'), 'audio')).toMatchObject({ ok: false });
  });

  it('text files are read in the browser, and too long ones are refused', async () => {
    expect(await fileToContentText(new File(['my notes'], 'a.md'), 'text')).toMatchObject({ ok: true, text: 'my notes' });
    expect(await fileToContentText(new File(['a'.repeat(15001)], 'a.txt'), 'text')).toMatchObject({ ok: false });
  });
});
