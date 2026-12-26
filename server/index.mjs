import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(ROOT_DIR, '.cache', 'youtube');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PORT = Number(process.env.PORT || 3001);

fs.mkdirSync(CACHE_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: '256kb' }));

/** Active SSE import jobs keyed by jobId */
const jobs = new Map();

function checkBinary(cmd, args = ['--version']) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 6000 }, (err, stdout) => {
      if (err) {
        resolve({ available: false, version: null });
        return;
      }
      const line = String(stdout || '').trim().split(/\r?\n/)[0] || 'installed';
      resolve({ available: true, version: line });
    });
  });
}

let binaryStatusCache = null;
let binaryStatusCheckedAt = 0;

async function getBinaryStatus(force = false) {
  const now = Date.now();
  if (!force && binaryStatusCache && now - binaryStatusCheckedAt < 15000) {
    return binaryStatusCache;
  }
  const [ytDlp, ffmpeg] = await Promise.all([
    checkBinary('yt-dlp', ['--version']),
    checkBinary('ffmpeg', ['-version']),
  ]);
  binaryStatusCache = { ytDlp, ffmpeg, ready: ytDlp.available && ffmpeg.available };
  binaryStatusCheckedAt = now;
  return binaryStatusCache;
}

/**
 * Strictly validates YouTube URLs and returns the 11-char video ID.
 */
export function extractYouTubeVideoId(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  let id = null;

  if (host === 'youtu.be') {
    id = parsed.pathname.slice(1).split('/')[0] || null;
  } else if (host === 'youtube.com' || host === 'music.youtube.com') {
    if (parsed.pathname === '/watch') {
      id = parsed.searchParams.get('v');
    } else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/embed/')) {
      id = parsed.pathname.split('/')[2] || null;
    }
  } else {
    return null;
  }

  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  return id;
}

function getCachedEntry(videoId) {
  const metaPath = path.join(CACHE_DIR, `${videoId}.json`);
  const audioPath = path.join(CACHE_DIR, `${videoId}.mp3`);
  if (!fs.existsSync(metaPath) || !fs.existsSync(audioPath)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    return { meta, audioPath };
  } catch {
    return null;
  }
}

function listCachedSongs() {
  if (!fs.existsSync(CACHE_DIR)) return [];
  const entries = [];
  for (const file of fs.readdirSync(CACHE_DIR)) {
    if (!file.endsWith('.json')) continue;
    const videoId = file.replace(/\.json$/, '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) continue;
    const cached = getCachedEntry(videoId);
    if (cached) entries.push(cached.meta);
  }
  entries.sort((a, b) => (b.importedAt || '').localeCompare(a.importedAt || ''));
  return entries;
}

function emitJob(job, payload) {
  job.last = payload;
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of job.clients) {
    res.write(line);
  }
}

function finishJob(job, payload) {
  emitJob(job, payload);
  for (const res of job.clients) {
    res.end();
  }
  job.clients.clear();
  setTimeout(() => jobs.delete(job.id), 30000);
}

app.get('/api/health', async (req, res) => {
  const force = req.query.refresh === '1';
  const status = await getBinaryStatus(force);
  res.json({
    ok: true,
    youtubeImportReady: status.ready,
    ytDlp: status.ytDlp,
    ffmpeg: status.ffmpeg,
    installHints: {
      windows: 'winget install yt-dlp.yt-dlp Gyan.FFmpeg',
      macos: 'brew install yt-dlp ffmpeg',
      linux: 'sudo apt install ffmpeg && pip install yt-dlp',
    },
  });
});

app.get('/api/youtube/library', (_req, res) => {
  res.json({ songs: listCachedSongs() });
});

app.get('/api/youtube/audio/:videoId', (req, res) => {
  const { videoId } = req.params;
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    res.status(400).json({ error: 'INVALID_ID', message: 'Invalid video ID.' });
    return;
  }
  const cached = getCachedEntry(videoId);
  if (!cached) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Cached audio not found.' });
    return;
  }

  const stat = fs.statSync(cached.audioPath);
  const total = stat.size;
  const range = req.headers.range;

  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Accept-Ranges', 'bytes');

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
    if (start >= total || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(cached.audioPath, { start, end }).pipe(res);
  } else {
    res.setHeader('Content-Length', String(total));
    fs.createReadStream(cached.audioPath).pipe(res);
  }
});

app.get('/api/youtube/progress/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  if (!job) {
    res.write(`data: ${JSON.stringify({ stage: 'error', code: 'JOB_NOT_FOUND', message: 'Import job expired.' })}\n\n`);
    res.end();
    return;
  }

  job.clients.add(res);
  if (job.last) {
    res.write(`data: ${JSON.stringify(job.last)}\n\n`);
  }
  req.on('close', () => {
    job.clients.delete(res);
  });
});

app.post('/api/youtube/import', async (req, res) => {
  const rawUrl = req.body?.url;
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) {
    res.status(400).json({
      error: 'INVALID_URL',
      message: 'Please paste a valid YouTube link (youtube.com/watch?v=..., youtu.be/..., or YouTube Shorts).',
    });
    return;
  }

  // Instant return if already cached locally
  const cached = getCachedEntry(videoId);
  if (cached) {
    res.json({ cached: true, song: cached.meta });
    return;
  }

  const binaries = await getBinaryStatus(true);
  if (!binaries.ready) {
    const missing = [];
    if (!binaries.ytDlp.available) missing.push('yt-dlp');
    if (!binaries.ffmpeg.available) missing.push('ffmpeg');
    res.status(503).json({
      error: 'MISSING_BINARIES',
      missing,
      message: `Missing local dependency: ${missing.join(' and ')}. Install them to enable YouTube imports, or drag-and-drop a local audio file instead.`,
      installHints: {
        windows: 'winget install yt-dlp.yt-dlp Gyan.FFmpeg',
        macos: 'brew install yt-dlp ffmpeg',
        linux: 'sudo apt install ffmpeg && pip install yt-dlp',
      },
    });
    return;
  }

  const jobId = crypto.randomUUID();
  const job = { id: jobId, clients: new Set(), last: null };
  jobs.set(jobId, job);

  res.status(202).json({ cached: false, jobId, videoId });

  const cleanUrl = `https://www.youtube.com/watch?v=${videoId}`;
  emitJob(job, { stage: 'metadata', percent: 8, message: 'Fetching track info...' });

  // 1. Fetch metadata safely with execFile (no shell)
  execFile(
    'yt-dlp',
    ['--dump-single-json', '--no-playlist', '--no-warnings', cleanUrl],
    { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
    (metaErr, stdout, stderr) => {
      if (metaErr) {
        const msg = String(stderr || metaErr.message || '').toLowerCase();
        const isUnavailable =
          msg.includes('unavailable') || msg.includes('private') || msg.includes('not available');
        finishJob(job, {
          stage: 'error',
          code: isUnavailable ? 'UNAVAILABLE' : 'METADATA_FAILED',
          message: isUnavailable
            ? 'This video is unavailable, private, or region-locked.'
            : 'Could not read video metadata from YouTube.',
        });
        return;
      }

      let info;
      try {
        info = JSON.parse(stdout);
      } catch {
        finishJob(job, {
          stage: 'error',
          code: 'METADATA_FAILED',
          message: 'Received invalid metadata from yt-dlp.',
        });
        return;
      }

      const durationSec = Number(info.duration || 0);
      if (durationSec > 660) {
        finishJob(job, {
          stage: 'error',
          code: 'TOO_LONG',
          message: 'Please choose a track under 11 minutes for smooth rhythm analysis.',
        });
        return;
      }

      const title = String(info.title || `YouTube Track (${videoId})`).slice(0, 120);
      const artist = String(info.uploader || info.channel || 'YouTube').slice(0, 80);
      const thumbnailUrl = typeof info.thumbnail === 'string' ? info.thumbnail : undefined;

      emitJob(job, { stage: 'downloading', percent: 18, message: `Downloading "${title}"...` });

      const outTemplate = path.join(CACHE_DIR, `${videoId}.%(ext)s`);
      const finalMp3 = path.join(CACHE_DIR, `${videoId}.mp3`);

      const dl = spawn('yt-dlp', [
        '--no-playlist',
        '--newline',
        '-x',
        '--audio-format',
        'mp3',
        '--audio-quality',
        '160K',
        '--max-filesize',
        '32m',
        '-o',
        outTemplate,
        cleanUrl,
      ]);

      let stderrBuf = '';
      dl.stdout.on('data', (chunk) => {
        const text = chunk.toString();
        const pctMatch = /\[download\]\s+(\d+(?:\.\d+)?)%/.exec(text);
        if (pctMatch) {
          const dlPct = Math.min(100, Number(pctMatch[1]));
          const mapped = 18 + Math.round(dlPct * 0.62);
          emitJob(job, { stage: 'downloading', percent: mapped, message: `Downloading audio (${Math.round(dlPct)}%)...` });
        } else if (text.includes('[ExtractAudio]')) {
          emitJob(job, { stage: 'converting', percent: 86, message: 'Converting audio with ffmpeg...' });
        }
      });

      dl.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString();
      });

      dl.on('error', () => {
        finishJob(job, {
          stage: 'error',
          code: 'DOWNLOAD_FAILED',
          message: 'Failed to launch yt-dlp process.',
        });
      });

      dl.on('close', (code) => {
        if (code !== 0 || !fs.existsSync(finalMp3)) {
          finishJob(job, {
            stage: 'error',
            code: 'DOWNLOAD_FAILED',
            message: stderrBuf.toLowerCase().includes('unavailable')
              ? 'This video could not be downloaded (unavailable or restricted).'
              : 'Audio download or conversion failed. Check yt-dlp / ffmpeg setup.',
          });
          return;
        }

        const songMeta = {
          id: `yt-${videoId}`,
          videoId,
          title,
          artist,
          bpm: 120,
          durationSec: durationSec || 0,
          mood: 'YouTube Import',
          accentColor: '#38bdf8',
          source: 'youtube',
          audioUrl: `/api/youtube/audio/${videoId}`,
          thumbnailUrl,
          difficultyRatings: { easy: 3, normal: 5, hard: 7 },
          importedAt: new Date().toISOString(),
        };

        fs.writeFileSync(path.join(CACHE_DIR, `${videoId}.json`), JSON.stringify(songMeta, null, 2));
        finishJob(job, { stage: 'done', percent: 100, message: 'Ready to play!', song: songMeta });
      });
    }
  );
});

// Serve built frontend in production
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get(/^\/(?!api).*/, (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

// Only bind listener when executed directly (allows unit-importing extractYouTubeVideoId)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(PORT, () => {
    console.log(`Frogify local server running at http://localhost:${PORT}`);
  });
}
