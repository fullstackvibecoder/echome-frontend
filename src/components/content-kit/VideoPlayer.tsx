'use client';

/**
 * VideoPlayer Component
 *
 * Custom video player with support for different aspect ratios,
 * poster images, and overlay controls.
 */

import { useState, useRef, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import { formatDuration } from '@/lib/content-kit-utils';
import { CaptionOverlay } from './CaptionOverlay';
import { containRect, type CaptionPage } from '@/lib/caption-geometry';
import { CaptionSegment, CaptionStylePreset } from '@/lib/caption-parser';

type AspectRatio = '16:9' | '9:16' | '1:1';

/**
 * Imperative handle exposed via forwardRef so parents (e.g., ClipEditorModal)
 * can drive the underlying <video> element without owning it. Used by the
 * transcript editor to jump preview playback to a clicked segment's timestamp.
 */
export interface VideoPlayerHandle {
  /** Seek to time in seconds. Optionally start playback. Clamps to [0, duration]. */
  seekTo: (time: number, opts?: { play?: boolean }) => void;
}

interface VideoPlayerProps {
  src: string;
  poster?: string;
  aspectRatio?: AspectRatio;
  autoPlay?: boolean;
  muted?: boolean;
  loop?: boolean;
  showControls?: boolean;
  strengthScore?: number;
  duration?: number;
  title?: string;
  onPlay?: () => void;
  onEnded?: () => void;
  className?: string;
  // Caption overlay
  captionSegments?: CaptionSegment[];
  /** The screens the export burns for the current style; replaces the segment text when set. */
  captionPages?: CaptionPage[];
  captionStyle?: CaptionStylePreset;
  captionsEnabled?: boolean;
  viewMode?: 'single' | 'split';
  captionPosition?: 'bottom' | 'center' | 'top';
  /** Free-form drag-to-position. Takes precedence over captionPosition + viewMode default. */
  captionPositionXY?: { x: number; y: number };
  /** User-resized caption box scale (1.0 default). */
  captionSizeScale?: number;
  /** Enable drag-to-reposition on the caption overlay (used in editor preview). */
  captionDraggable?: boolean;
  /** Called when the user releases a drag — emits new positionXY. */
  onCaptionPositionChange?: (pos: { x: number; y: number }) => void;
  /** Called as the user resizes the caption box via the corner handle. */
  onCaptionSizeChange?: (scale: number) => void;
}

export const VideoPlayer = forwardRef<VideoPlayerHandle, VideoPlayerProps>(function VideoPlayer({
  src,
  poster,
  aspectRatio = '9:16',
  autoPlay = false,
  muted: initialMuted = false, // Default to unmuted so audio plays
  loop = false,
  showControls = true,
  strengthScore,
  duration,
  title,
  onPlay,
  onEnded,
  className = '',
  captionSegments,
  captionPages,
  captionStyle = 'modern',
  captionsEnabled = false,
  viewMode = 'single',
  captionPosition,
  captionPositionXY,
  captionSizeScale,
  captionDraggable,
  onCaptionPositionChange,
  onCaptionSizeChange,
}, ref) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(initialMuted);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(duration || 0);
  const [showOverlay, setShowOverlay] = useState(true);
  // Where the video content really sits (object-fit contain) so captions are
  // placed against the picture, not the box around it.
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = playerContainerRef.current;
    if (!el) return;
    const read = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const frameRect =
    box.w > 0 && natural.w > 0 ? containRect(box.w, box.h, natural.w, natural.h) : undefined;

  // High-precision time tracking for caption sync
  // Updates at ~30fps (every other rAF frame) to balance smoothness with performance.
  // Only triggers a React re-render when time changes by >30ms, which is enough
  // for word-level highlight accuracy without causing excessive renders.
  const [captionTime, setCaptionTime] = useState(0);
  const rafRef = useRef<number>(0);
  const lastCaptionTimeRef = useRef(0);
  const frameSkipRef = useRef(0);

  const updateCaptionTime = useCallback(() => {
    frameSkipRef.current++;
    // Update every 2nd frame (~30fps) — smooth enough for word highlights
    if (frameSkipRef.current % 2 === 0 && videoRef.current) {
      const t = videoRef.current.currentTime;
      // Only re-render if time changed by >30ms (avoids redundant renders)
      if (Math.abs(t - lastCaptionTimeRef.current) > 0.03) {
        lastCaptionTimeRef.current = t;
        setCaptionTime(t);
      }
    }
    rafRef.current = requestAnimationFrame(updateCaptionTime);
  }, []);

  useEffect(() => {
    if (isPlaying && captionsEnabled && captionSegments?.length) {
      frameSkipRef.current = 0;
      rafRef.current = requestAnimationFrame(updateCaptionTime);
    } else {
      cancelAnimationFrame(rafRef.current);
      // Sync on pause/seek via the regular timeupdate
      if (videoRef.current) {
        lastCaptionTimeRef.current = videoRef.current.currentTime;
        setCaptionTime(videoRef.current.currentTime);
      }
    }
    return () => cancelAnimationFrame(rafRef.current);
  }, [isPlaying, captionsEnabled, captionSegments, updateCaptionTime]);

  const aspectClasses: Record<AspectRatio, string> = {
    '16:9': 'aspect-video',
    '9:16': 'aspect-[9/16]',
    '1:1': 'aspect-square',
  };

  // Reset player state when the video source changes (e.g. switching clips)
  useEffect(() => {
    setIsPlaying(false);
    setShowOverlay(true);
    setCurrentTime(0);
    setVideoDuration(duration || 0);
    setNatural({ w: 0, h: 0 });

    const video = videoRef.current;
    if (video) {
      video.load(); // Force the browser to load the new source
    }
  }, [src, duration]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleTimeUpdate = () => setCurrentTime(video.currentTime);
    const handleLoadedMetadata = () => {
      setVideoDuration(video.duration);
      setNatural({ w: video.videoWidth, h: video.videoHeight });
    };
    const handlePlay = () => {
      setIsPlaying(true);
      setShowOverlay(false);
      onPlay?.();
    };
    const handlePause = () => {
      setIsPlaying(false);
      setShowOverlay(true);
    };
    const handleEnded = () => {
      setIsPlaying(false);
      setShowOverlay(true);
      onEnded?.();
    };

    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('play', handlePlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('ended', handleEnded);

    return () => {
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('ended', handleEnded);
    };
  }, [src, onPlay, onEnded]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;

    if (isPlaying) {
      video.pause();
    } else {
      video.play();
    }
  };

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;

    video.muted = !isMuted;
    setIsMuted(!isMuted);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;

    const time = parseFloat(e.target.value);
    video.currentTime = time;
    setCurrentTime(time);
  };

  // Expose imperative seekTo so parent components (e.g., transcript editor)
  // can jump playback to a specific segment without re-rendering the player.
  useImperativeHandle(ref, () => ({
    seekTo: (time: number, opts?: { play?: boolean }) => {
      const video = videoRef.current;
      if (!video) return;
      const dur = Number.isFinite(video.duration) ? video.duration : duration ?? 0;
      const clamped = Math.max(0, Math.min(dur || time, time));
      video.currentTime = clamped;
      setCurrentTime(clamped);
      // Force the caption overlay to re-evaluate at the new time even if paused.
      lastCaptionTimeRef.current = clamped;
      setCaptionTime(clamped);
      if (opts?.play) {
        video.play().catch(() => { /* autoplay block — silently ignore */ });
      }
    },
  }), [duration]);

  const progress = videoDuration > 0 ? (currentTime / videoDuration) * 100 : 0;

  return (
    <div
      ref={playerContainerRef}
      className={`relative bg-black rounded-lg overflow-hidden group ${aspectClasses[aspectRatio]} ${className}`}
      onClick={togglePlay}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        autoPlay={autoPlay}
        muted={isMuted}
        loop={loop}
        playsInline
        preload="metadata"
        className="w-full h-full object-contain"
      />

      {/* Caption Overlay */}
      {captionsEnabled && captionSegments && captionSegments.length > 0 && (
        <CaptionOverlay
          segments={captionSegments}
          pages={captionPages}
          currentTime={captionTime}
          isVisible={captionsEnabled}
          style={captionStyle}
          viewMode={viewMode}
          position={captionPosition}
          positionXY={captionPositionXY}
          sizeScale={captionSizeScale}
          draggable={captionDraggable}
          onPositionChange={onCaptionPositionChange}
          onSizeChange={onCaptionSizeChange}
          containerRef={playerContainerRef}
          frameRect={frameRect}
        />
      )}

      {/* Strength Score Badge — comparative clip strength */}
      {strengthScore !== undefined && strengthScore > 0 && (
        <div className="absolute top-3 left-3 bg-gradient-to-r from-accent to-accent/80 text-white text-xs font-medium px-3 py-1.5 rounded-full shadow-lg z-10">
          🔥 {strengthScore}% strength
        </div>
      )}

      {/* Duration Badge */}
      {(videoDuration > 0 || duration) && (
        <div className="absolute bottom-12 right-3 bg-black/80 text-white text-xs px-2.5 py-1 rounded-full font-mono z-10">
          {formatDuration(videoDuration || duration || 0)}
        </div>
      )}

      {/* Play/Pause Overlay */}
      {showOverlay && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/30 transition-opacity">
          <button
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
            }}
            className="w-16 h-16 bg-white/90 hover:bg-white rounded-full flex items-center justify-center shadow-lg transition-transform hover:scale-110"
          >
            <span className="text-2xl ml-1">▶️</span>
          </button>
        </div>
      )}

      {/* Title (shown on hover) */}
      {title && (
        <div className="absolute top-0 left-0 right-0 p-3 bg-gradient-to-b from-black/70 to-transparent opacity-0 group-hover:opacity-100 transition-opacity z-10">
          <p className="text-white text-sm font-medium line-clamp-1">{title}</p>
        </div>
      )}

      {/* Controls Bar */}
      {showControls && (
        <div
          className="absolute bottom-0 left-0 right-0 p-2 bg-gradient-to-t from-black/80 to-transparent opacity-0 group-hover:opacity-100 transition-opacity z-10"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Progress Bar */}
          <div className="relative h-1 bg-white/30 rounded-full mb-2 cursor-pointer">
            <div
              className="absolute h-full bg-accent rounded-full"
              style={{ width: `${progress}%` }}
            />
            <input
              type="range"
              min={0}
              max={videoDuration || 100}
              value={currentTime}
              onChange={handleSeek}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>

          {/* Time Display and Controls */}
          <div className="flex items-center justify-between text-white text-xs">
            <span>{formatDuration(currentTime)}</span>
            <button
              onClick={toggleMute}
              className="p-1 hover:bg-white/20 rounded transition-colors"
              title={isMuted ? 'Unmute' : 'Mute'}
            >
              {isMuted ? '🔇' : '🔊'}
            </button>
            <span>{formatDuration(videoDuration)}</span>
          </div>
        </div>
      )}

      {/* Mute indicator when video is muted */}
      {isMuted && isPlaying && (
        <button
          onClick={toggleMute}
          className="absolute top-3 right-3 bg-black/70 text-white text-sm px-2 py-1 rounded-full z-10 hover:bg-black/90 transition-colors"
        >
          🔇 Tap for sound
        </button>
      )}
    </div>
  );
});

export default VideoPlayer;
