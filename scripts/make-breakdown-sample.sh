#!/usr/bin/env bash
# Regenerates the "How Echo works" breakdown animation: filmstrip frames, one frame per moment,
# and src/lib/just-echo/breakdown-sample.data.json.
#
#   scripts/make-breakdown-sample.sh path/to/config.json
#
# Config (see scripts/breakdown-sample.config.example.json):
#   source:  { video, title, minutes?, frames? }   minutes defaults to the video length; frames defaults to 9
#   moments: [{ start, end, score, title, srt, cues?, frameAt?, frameVideo? }]
#            start/end are seconds in the source. srt cues are copied verbatim (first `cues`, default 2).
#            frameAt (seconds) and frameVideo override where the moment's frame is taken from (default: source, midpoint).
#   kit:     { clips, posts, carousel, post, blog } or { clips, posts, piecesFile }
#            carousel: { slideCount, slides: [png paths, cover first] }   (slides become 360px webp)
#            post:     { platform, text }       blog: { title, excerpt }       (text is shown verbatim, clamped by the UI)
#            piecesFile: path to a kit-pieces.json ({ carousel: { slide_count, slides: [{ localFile }] }, post, blog: { firstParagraph } });
#            slide files resolve against the piecesFile's folder. Explicit carousel/post/blog fields win over it.
# Relative paths in the config resolve against the config's folder. Needs ffmpeg, cwebp (brew install webp) and node.
# After running: review the JSON and the webp files in public/sample-kit/breakdown, then commit.
set -euo pipefail
[ $# -eq 1 ] || { echo "usage: $0 config.json" >&2; exit 2; }
command -v ffmpeg >/dev/null || { echo "ffmpeg not found" >&2; exit 1; }
command -v cwebp >/dev/null || { echo "cwebp not found (brew install webp)" >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
OUT_DIR="$ROOT/public/sample-kit/breakdown"
OUT_JSON="$ROOT/src/lib/just-echo/breakdown-sample.data.json"
mkdir -p "$OUT_DIR"
rm -f "$OUT_DIR"/strip-*.webp "$OUT_DIR"/moment-*.webp "$OUT_DIR"/slide-*.webp

CONFIG="$CONFIG" OUT_DIR="$OUT_DIR" OUT_JSON="$OUT_JSON" node --input-type=module - <<'NODE'
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const cfgPath = process.env.CONFIG;
const base = path.dirname(cfgPath);
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
const abs = (p) => (path.isAbsolute(p) ? p : path.join(base, p));
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
// This ffmpeg build may lack libwebp, so grab a png and encode it with cwebp.
function still(args, outFile) {
  const png = outFile.replace(/\.webp$/, '.tmp.png');
  ff([...args, png]);
  execFileSync('cwebp', ['-quiet', '-q', '70', png, '-o', outFile]);
  rmSync(png);
}
const duration = (file) =>
  Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());

const stamp = (s) => {
  const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
};
function parseSrt(text, take) {
  return text
    .replace(/\r/g, '')
    .trim()
    .split(/\n\s*\n/)
    .slice(0, take)
    .map((block) => {
      const lines = block.split('\n');
      const t = lines.find((l) => l.includes('-->'));
      const [a, b] = t.split('-->');
      const words = lines.slice(lines.indexOf(t) + 1).join(' ').replace(/\s+/g, ' ').trim();
      return { text: words, start: stamp(a), end: stamp(b) };
    });
}

const src = abs(cfg.source.video);
const total = duration(src);
const nFrames = cfg.source.frames ?? 9;
const minutes = cfg.source.minutes ?? Math.max(1, Math.round(total / 60));
// 16:9 strip frames, cropped from the upper-middle so a portrait stand-in still shows faces.
const stripVf = 'scale=240:-2,crop=240:135:0:min(ih-135\\,(ih-135)*0.3)';

const frames = [];
for (let i = 0; i < nFrames; i++) {
  const t = ((i + 0.5) / nFrames) * total;
  const name = `strip-${String(i + 1).padStart(2, '0')}.webp`;
  still(['-ss', t.toFixed(2), '-i', src, '-frames:v', '1', '-vf', stripVf], path.join(process.env.OUT_DIR, name));
  frames.push(`/sample-kit/breakdown/${name}`);
}

const moments = cfg.moments.map((m, i) => {
  const name = `moment-${i + 1}.webp`;
  const from = m.frameVideo ? abs(m.frameVideo) : src;
  const at = m.frameAt ?? (m.start + m.end) / 2;
  still(['-ss', String(at), '-i', from, '-frames:v', '1', '-vf', 'scale=480:-2'], path.join(process.env.OUT_DIR, name));
  return {
    start: m.start,
    end: m.end,
    score: m.score,
    frame: `/sample-kit/breakdown/${name}`,
    title: m.title,
    caption: parseSrt(readFileSync(abs(m.srt), 'utf8'), m.cues ?? 2),
  };
});

// Kit pieces: carousel stack, one post, one blog. Explicit config fields win over piecesFile.
const kitIn = cfg.kit ?? {};
const pieces = kitIn.piecesFile ? JSON.parse(readFileSync(abs(kitIn.piecesFile), 'utf8')) : null;
const piecesDir = kitIn.piecesFile ? path.dirname(abs(kitIn.piecesFile)) : base;
const carouselIn =
  kitIn.carousel ??
  (pieces?.carousel && {
    slideCount: pieces.carousel.slide_count,
    slides: pieces.carousel.slides.map((sl) => path.join(piecesDir, sl.localFile)),
  });
const postIn = kitIn.post ?? (pieces?.post && { platform: pieces.post.platform, text: pieces.post.text });
const blogIn = kitIn.blog ?? (pieces?.blog && { title: pieces.blog.title, excerpt: pieces.blog.firstParagraph });
if (!carouselIn || !postIn || !blogIn) throw new Error('kit needs carousel, post and blog (or a piecesFile that has them)');
const slides = carouselIn.slides.map((file, i) => {
  const name = `slide-${i + 1}.webp`;
  execFileSync('cwebp', ['-quiet', '-q', '70', '-resize', '360', '0', typeof file === 'string' && path.isAbsolute(file) ? file : abs(file), '-o', path.join(process.env.OUT_DIR, name)]);
  return `/sample-kit/breakdown/${name}`;
});
const kit = {
  clips: kitIn.clips,
  posts: kitIn.posts,
  carousel: { slideCount: carouselIn.slideCount ?? slides.length, slides },
  post: { platform: postIn.platform, text: postIn.text },
  blog: { title: blogIn.title, excerpt: blogIn.excerpt },
};

const data = {
  ...(cfg._note ? { _note: cfg._note } : {}),
  source: { title: cfg.source.title, minutes, frames },
  moments,
  kit,
};
writeFileSync(process.env.OUT_JSON, JSON.stringify(data, null, 2) + '\n');
console.log(`wrote ${process.env.OUT_JSON} (${nFrames} strip frames, ${moments.length} moments)`);
NODE
