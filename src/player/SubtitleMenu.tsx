import React, { useRef, useState } from 'react';
import { Check, Upload, Loader2, RotateCcw, Minus, Plus, AlertCircle } from 'lucide-react';
import type {
  SubtitleBackground,
  SubtitleSize,
  SubtitleTrackOption,
} from '../shared/types.js';
import { formatSubtitleOffset } from '../shared/subtitles.js';

interface SubtitleMenuProps {
  tracks: SubtitleTrackOption[];
  activeTrackId: string | null;
  loading: boolean;
  error: string | null;
  statusNote?: string | null;
  isVideoComplete: boolean;
  videoProgressPercent?: number;
  size: SubtitleSize;
  background: SubtitleBackground;
  timingOffsetSec: number;
  onSelectTrack: (trackId: string | null) => void;
  onUploadFile: (file: File) => void;
  onChangeSize: (size: SubtitleSize) => void;
  onChangeBackground: (bg: SubtitleBackground) => void;
  onChangeTimingOffset: (offsetSec: number) => void;
}

const SIZE_OPTIONS: Array<{ value: SubtitleSize; label: string }> = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

const BG_OPTIONS: Array<{ value: SubtitleBackground; label: string }> = [
  { value: 'translucent', label: 'Soft box' },
  { value: 'solid', label: 'Solid' },
  { value: 'shadow', label: 'Shadow' },
];

export const SubtitleMenu: React.FC<SubtitleMenuProps> = ({
  tracks,
  activeTrackId,
  loading,
  error,
  statusNote,
  isVideoComplete,
  videoProgressPercent,
  size,
  background,
  timingOffsetSec,
  onSelectTrack,
  onUploadFile,
  onChangeSize,
  onChangeBackground,
  onChangeTimingOffset,
}) => {
  const [tab, setTab] = useState<'tracks' | 'style'>('tracks');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
    }
    e.target.value = '';
  };

  return (
    <div
      className="absolute bottom-full right-0 mb-2 w-72 sm:w-80 rounded-lg bg-zinc-950/95 border border-zinc-700/80 shadow-2xl backdrop-blur-md z-30 overflow-hidden text-zinc-100"
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-label="Subtitle settings"
    >
      {/* Header tabs */}
      <div className="p-2 border-b border-zinc-800/80 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setTab('tracks')}
          className={`flex-1 py-1.5 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'tracks'
              ? 'bg-zinc-800 text-zinc-100'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
          }`}
        >
          Subtitles
        </button>
        <button
          type="button"
          onClick={() => setTab('style')}
          className={`flex-1 py-1.5 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'style'
              ? 'bg-zinc-800 text-zinc-100'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
          }`}
        >
          Style &amp; Sync
        </button>
      </div>

      {tab === 'tracks' ? (
        <div className="flex flex-col">
          {/* Status / Error message */}
          {error && (
            <div className="mx-2 mt-2 px-2.5 py-2 rounded-md bg-amber-500/10 border border-amber-500/30 flex items-start gap-2 text-[11px] text-amber-200 leading-snug">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
              <span>{error}</span>
            </div>
          )}
          {statusNote && !error && (
            <div className="mx-2 mt-2 px-2.5 py-2 rounded-md bg-zinc-900 border border-zinc-800 flex items-center gap-2 text-[11px] text-zinc-300 leading-snug">
              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-amber-400" />
              <span>{statusNote}</span>
            </div>
          )}

          <div className="max-h-56 overflow-y-auto py-1.5">
            {/* Off option */}
            <button
              type="button"
              onClick={() => onSelectTrack(null)}
              className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                activeTrackId === null
                  ? 'text-amber-400 bg-amber-500/10'
                  : 'text-zinc-200 hover:bg-white/5'
              }`}
            >
              <span className="font-medium">Off</span>
              {activeTrackId === null && <Check className="w-3.5 h-3.5 shrink-0" />}
            </button>

            {tracks.length === 0 ? (
              <p className="px-3 py-3 text-[11px] text-zinc-400 leading-relaxed">
                No subtitles found inside this torrent or video yet. You can upload an .srt, .vtt, or .ass file below.
              </p>
            ) : (
              tracks.map((track) => {
                const isActive = activeTrackId === track.id;
                const isEmbeddedLive = track.source === 'embedded' && track.supported && !isVideoComplete;
                const metaParts: string[] = [];
                if (track.format) metaParts.push(track.format.toUpperCase());
                if (track.source === 'torrent') metaParts.push('Torrent');
                else if (track.source === 'embedded') metaParts.push('Embedded');
                else metaParts.push('Uploaded');
                if (!track.supported) {
                  metaParts.push('Image-based · unsupported');
                } else if (isEmbeddedLive) {
                  metaParts.push(
                    typeof videoProgressPercent === 'number' && videoProgressPercent > 0 && videoProgressPercent < 100
                      ? `Live (${videoProgressPercent}%)`
                      : 'Live'
                  );
                }

                return (
                  <button
                    key={track.id}
                    type="button"
                    disabled={!track.supported}
                    title={
                      !track.supported
                        ? track.unsupportedReason || 'Image-based subtitles are not supported as text.'
                        : isEmbeddedLive
                          ? 'Streams embedded captions progressively as the video downloads.'
                          : undefined
                    }
                    onClick={() => {
                      if (!track.supported) return;
                      onSelectTrack(track.id);
                    }}
                    className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                      !track.supported
                        ? 'opacity-50 cursor-not-allowed text-zinc-400'
                        : isActive
                          ? 'text-amber-400 bg-amber-500/10 cursor-pointer'
                          : 'text-zinc-200 hover:bg-white/5 cursor-pointer'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium truncate">{track.label}</p>
                      <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                        {metaParts.join(' · ')}
                      </p>
                    </div>
                    {loading && isActive ? (
                      <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-amber-400" />
                    ) : isActive ? (
                      <Check className="w-3.5 h-3.5 shrink-0" />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>

          {/* Local upload button */}
          <div className="p-2 border-t border-zinc-800/80">
            <input
              ref={fileInputRef}
              type="file"
              accept=".srt,.vtt,.ass,.ssa"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-2 px-3 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-xs font-medium text-zinc-200 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Subtitle File…
            </button>
          </div>
        </div>
      ) : (
        <div className="p-3 space-y-4">
          {/* Size */}
          <div>
            <p className="text-[11px] font-medium text-zinc-400 mb-2">Text Size</p>
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-zinc-900 border border-zinc-800/80">
              {SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeSize(opt.value)}
                  className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    size === opt.value
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-300 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Background */}
          <div>
            <p className="text-[11px] font-medium text-zinc-400 mb-2">Background</p>
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-zinc-900 border border-zinc-800/80">
              {BG_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeBackground(opt.value)}
                  className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    background === opt.value
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-300 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Timing Offset */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[11px] font-medium text-zinc-400">Timing Offset</p>
              <span className="text-[11px] font-mono tabular-nums text-zinc-200">
                {formatSubtitleOffset(timingOffsetSec)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onChangeTimingOffset(Math.round((timingOffsetSec - 0.5) * 10) / 10)}
                className="flex-1 py-1.5 px-2 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800/80 text-xs font-mono tabular-nums text-zinc-200 inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                aria-label="Delay subtitles by 0.5 seconds"
              >
                <Minus className="w-3 h-3" />
                0.5s
              </button>
              <button
                type="button"
                onClick={() => onChangeTimingOffset(Math.round((timingOffsetSec + 0.5) * 10) / 10)}
                className="flex-1 py-1.5 px-2 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800/80 text-xs font-mono tabular-nums text-zinc-200 inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                aria-label="Advance subtitles by 0.5 seconds"
              >
                <Plus className="w-3 h-3" />
                0.5s
              </button>
              <button
                type="button"
                disabled={timingOffsetSec === 0}
                onClick={() => onChangeTimingOffset(0)}
                className="py-1.5 px-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800/80 text-xs text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Reset timing offset"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-zinc-500">
              Use + to show captions sooner, − to delay them.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
