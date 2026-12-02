/**
 * Browser-side video shrink before upload.
 *
 * Big phone videos (1440p/4K) are what fail to upload. Our clip output is
 * capped at 1080p, so we re-encode in the browser to at most 1080p on the short
 * side, using WebCodecs through mediabunny, and stream the result into OPFS so
 * multi-GB files never sit in memory. When anything is unsupported or goes
 * wrong we hand back the ORIGINAL file; this module never throws.
 */

const MB = 1024 * 1024;
export const COMPRESS_MIN_BYTES = 200 * MB;
export const MAX_SHORT_SIDE = 1080;
export const HIGH_BITRATE_BPS = 12_000_000;
const MIN_SAVINGS = 0.2;
const OPFS_NAME = 'echome-upload-prepared.mp4';

export type CompressionPlan =
  | { compress: false; reason: string }
  | { compress: true; targetWidth: number; targetHeight: number; videoBitrate: number };

export type PlanInput = { sizeBytes: number; durationSec: number; width: number; height: number };

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function compressionPlan({ sizeBytes, durationSec, width, height }: PlanInput): CompressionPlan {
  if (sizeBytes < COMPRESS_MIN_BYTES) return { compress: false, reason: 'small_file' };
  if (!(width > 0) || !(height > 0)) return { compress: false, reason: 'unknown_dimensions' };
  const shortSide = Math.min(width, height);
  const bitrate = durationSec > 0 ? (sizeBytes * 8) / durationSec : 0;
  if (shortSide <= MAX_SHORT_SIDE && !(bitrate > HIGH_BITRATE_BPS)) {
    return { compress: false, reason: 'already_small_enough' };
  }
  const targetShort = Math.min(MAX_SHORT_SIDE, shortSide);
  const scale = targetShort / shortSide;
  // 8 Mbps at 1080, 5 Mbps at 720 and below, linear between.
  const t = Math.min(1, Math.max(0, (targetShort - 720) / (1080 - 720)));
  const videoBitrate = Math.round(5_000_000 + t * 3_000_000);
  return { compress: true, targetWidth: even(width * scale), targetHeight: even(height * scale), videoBitrate };
}

export type PreparedVideo = {
  file: File;
  compressed: boolean;
  reason: string;
  originalBytes: number;
  ms: number;
  original?: { width: number; height: number; durationSec: number };
};

type Opts = {
  /** Called once, right before encoding starts (not for files that are skipped). */
  onStart?: () => void; onProgress?: (pct: number) => void; signal?: AbortSignal };

export async function cleanupPreparedVideo(): Promise<void> {
  try {
    const dir = await navigator.storage?.getDirectory?.();
    await dir?.removeEntry(OPFS_NAME);
  } catch {
    // Nothing to clean.
  }
}

export async function prepareVideoForUpload(file: File, opts: Opts = {}): Promise<PreparedVideo> {
  const started = Date.now();
  const base = (reason: string, original?: PreparedVideo['original']): PreparedVideo => {
    console.info('[video-compress]', 'skipped', reason, { bytes: file.size });
    return { file, compressed: false, reason, originalBytes: file.size, ms: Date.now() - started, original };
  };
  // Cheap checks first so small files and unsupported browsers never load the library.
  if (file.size < COMPRESS_MIN_BYTES) return base('small_file');
  if (typeof VideoEncoder === 'undefined') return base('no_video_encoder');
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage?.getDirectory) return base('no_opfs');

  let original: PreparedVideo['original'];
  let onAbort: (() => void) | null = null;
  try {
    if (opts.signal?.aborted) return base('aborted', original);
    const mb = await import('mediabunny');
    const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) return base('no_video_track');
      const durationSec = await input.computeDuration();
      // Display dimensions already account for rotation metadata.
      original = { width: track.displayWidth, height: track.displayHeight, durationSec };
      const plan = compressionPlan({ sizeBytes: file.size, durationSec, width: track.displayWidth, height: track.displayHeight });
      if (!plan.compress) return base(plan.reason, original);

      const est = await storage.estimate?.();
      if (est?.quota != null && est.usage != null && est.quota - est.usage < file.size) {
        return base('not_enough_storage', original);
      }
      if (!(await mb.canEncodeVideo('avc', { width: plan.targetWidth, height: plan.targetHeight, bitrate: plan.videoBitrate }))) {
        return base('cannot_encode_avc', original);
      }
      const hadAudio = (await input.getPrimaryAudioTrack()) !== null;

      const dir = await storage.getDirectory();
      await dir.removeEntry(OPFS_NAME).catch(() => {});
      const handle = await dir.getFileHandle(OPFS_NAME, { create: true });
      if (typeof (handle as { createWritable?: unknown }).createWritable !== 'function') {
        return base('no_createwritable', original);
      }
      const writable = await (handle as FileSystemFileHandle & { createWritable: () => Promise<FileSystemWritableFileStream> }).createWritable();
      const output = new mb.Output({
        format: new mb.Mp4OutputFormat(),
        target: new mb.StreamTarget(writable as unknown as WritableStream<import('mediabunny').StreamTargetChunk>, { chunked: true }),
      });
      // width/height are in display orientation (after rotation metadata), so
      // setting the short side on the right axis keeps aspect: 4K portrait ends
      // up 1080x1920. Only one axis is passed; mediabunny derives the other.
      const portrait = track.displayHeight > track.displayWidth;
      const conv = await mb.Conversion.init({
        input,
        output,
        video: {
          codec: 'avc',
          ...(portrait ? { width: plan.targetWidth } : { height: plan.targetHeight }),
          quality: new mb.Quality({ bitrate: plan.videoBitrate }),
        },
        audio: { codec: 'aac', quality: new mb.Quality({ bitrate: 128_000 }) },
        showWarnings: false,
      });
      if (!conv.isValid) return base('conversion_invalid', original);
      const keptVideo = conv.utilizedTracks.some((t) => t.type === 'video');
      const keptAudio = conv.utilizedTracks.some((t) => t.type === 'audio');
      if (!keptVideo || (hadAudio && !keptAudio)) return base('track_discarded', original);

      conv.onProgress = (p: number) => opts.onProgress?.(Math.min(100, Math.round(p * 100)));
      onAbort = () => { void conv.cancel(); };
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      // Only now is it certain the file will be shrunk: callers switch their label here.
      opts.onStart?.();
      opts.onProgress?.(0);
      await conv.execute();
      if (opts.signal?.aborted) return base('aborted', original);

      const out = await handle.getFile();
      if (out.size === 0 || out.size > file.size * (1 - MIN_SAVINGS)) {
        await cleanupPreparedVideo();
        return base('not_smaller', original);
      }
      const name = file.name.replace(/\.[^./\\]+$/, '') + '.mp4';
      const prepared = new File([out], name, { type: 'video/mp4' });
      const ms = Date.now() - started;
      console.info('[video-compress]', 'compressed', {
        from: file.size, to: prepared.size, ms,
        source: `${original.width}x${original.height}`,
        target: `${plan.targetWidth}x${plan.targetHeight}`,
      });
      return { file: prepared, compressed: true, reason: 'compressed', originalBytes: file.size, ms, original };
    } finally {
      input.dispose?.();
    }
  } catch (err) {
    await cleanupPreparedVideo();
    console.info('[video-compress]', 'failed, using original', err);
    return base(opts.signal?.aborted ? 'aborted' : 'error', original);
  } finally {
    if (onAbort) opts.signal?.removeEventListener('abort', onAbort);
  }
}
