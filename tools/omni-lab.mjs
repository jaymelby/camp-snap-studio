/**
 * Camp Snap 8 — Local Gemini Omni 1.2 Flash Test Lab
 *
 * Run locally with:  npm run omni-lab
 * Opens at:          http://127.0.0.1:4188
 *
 * Reads GEMINI_API_KEY from .env (strictly local, never shipped to GitHub Pages).
 * Saves output MP4s to tools/omni-lab-outputs/ (gitignored) and shows exact
 * usageMetadata token counts + estimated USD cost after every generation.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const PORT = 4188;
const OUTPUT_DIR = path.resolve('tools/omni-lab-outputs');
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const UPLOAD_BASE = 'https://generativelanguage.googleapis.com/upload/v1beta/files';

fs.mkdirSync(OUTPUT_DIR, { recursive: true });

function readApiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  if (!fs.existsSync('.env')) return '';
  const envText = fs.readFileSync('.env', 'utf8');
  const match = envText.match(/^\s*GEMINI_API_KEY\s*=\s*['"]?([^'"\r\n#]+)['"]?/m);
  return match ? match[1].trim() : '';
}

function estimateOmniCost(usageMetadata) {
  if (!usageMetadata || typeof usageMetadata !== 'object') {
    return { totalUsd: null, breakdown: 'No usageMetadata returned by API.' };
  }
  const promptTokens = Number(usageMetadata.promptTokenCount || 0);
  const thoughtsTokens = Number(usageMetadata.thoughtsTokenCount || 0);
  const candidatesTokens = Number(usageMetadata.candidatesTokenCount || 0);

  // Inspect modality-level output details if provided
  let videoAudioOutTokens = 0;
  let textOutTokens = thoughtsTokens;
  const details = Array.isArray(usageMetadata.candidatesTokensDetails)
    ? usageMetadata.candidatesTokensDetails
    : [];

  if (details.length > 0) {
    for (const d of details) {
      const mod = String(d.modality || '').toUpperCase();
      const cnt = Number(d.tokenCount || 0);
      if (mod === 'VIDEO' || mod === 'AUDIO') videoAudioOutTokens += cnt;
      else textOutTokens += cnt;
    }
  } else {
    // Fallback when modality breakdown is absent: assume candidatesTokenCount is video output
    videoAudioOutTokens = candidatesTokens;
  }

  const inputUsd = (promptTokens / 1_000_000) * 1.5;
  const textOutUsd = (textOutTokens / 1_000_000) * 9.0;
  const videoOutUsd = (videoAudioOutTokens / 1_000_000) * 12.0;
  const totalUsd = inputUsd + textOutUsd + videoOutUsd;

  return {
    totalUsd: Number(totalUsd.toFixed(4)),
    inputTokens: promptTokens,
    textOutTokens,
    videoAudioOutTokens,
    breakdown: `Input: ${promptTokens.toLocaleString()} tok ($${inputUsd.toFixed(4)}) · Text/Think Out: ${textOutTokens.toLocaleString()} tok ($${textOutUsd.toFixed(4)}) · Video/Audio Out: ${videoAudioOutTokens.toLocaleString()} tok ($${videoOutUsd.toFixed(4)})`,
  };
}

async function uploadToGeminiFilesApi(apiKey, buffer, mimeType, displayName) {
  const startRes = await fetch(`${UPLOAD_BASE}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(buffer.byteLength),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: displayName } }),
  });
  if (!startRes.ok) {
    throw new Error(`Files API start failed (${startRes.status}): ${await startRes.text()}`);
  }
  const uploadUrl = startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new Error('Files API did not return x-goog-upload-url.');

  const finRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(buffer.byteLength),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: buffer,
  });
  const finJson = await finRes.json();
  if (!finRes.ok || !finJson.file?.uri) {
    throw new Error(`Files API upload failed (${finRes.status}): ${JSON.stringify(finJson)}`);
  }

  // Wait briefly until uploaded video transitions from PROCESSING -> ACTIVE
  const fileName = finJson.file.name;
  let state = finJson.file.state;
  for (let i = 0; i < 30 && state === 'PROCESSING'; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const check = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(apiKey)}`
    );
    const checkJson = await check.json();
    state = checkJson.state;
  }
  if (state === 'FAILED') throw new Error('Uploaded video failed processing in Gemini Files API.');
  return { fileUri: finJson.file.uri, mimeType: finJson.file.mimeType || mimeType };
}

async function handleGenerate(payload) {
  const apiKey = readApiKey();
  if (!apiKey) throw new Error('GEMINI_API_KEY not found in .env');

  const model = payload.model || 'gemini-omni-1.2-flash';
  const task = payload.task || 'text_to_video';
  const durationSeconds = Math.max(3, Math.min(15, Number(payload.durationSeconds) || 4));
  const aspectRatio = payload.aspectRatio === '9:16' ? '9:16' : '16:9';
  const resolution = ['360p', '720p', '1080p'].includes(payload.resolution)
    ? payload.resolution
    : '720p';

  const parts = [{ text: String(payload.prompt || '').trim() }];

  // Attach uploaded media (images or short source MP4)
  for (const att of payload.attachments || []) {
    const buf = Buffer.from(att.base64, 'base64');
    if (att.mimeType.startsWith('video/') || buf.byteLength > 6 * 1024 * 1024) {
      const uploaded = await uploadToGeminiFilesApi(apiKey, buf, att.mimeType, att.name || 'clip.mp4');
      parts.push({ fileData: { fileUri: uploaded.fileUri, mimeType: uploaded.mimeType } });
    } else {
      parts.push({ inlineData: { mimeType: att.mimeType, data: att.base64 } });
    }
  }

  const videoConfig = {
    task,
    durationSeconds,
    aspectRatio,
    resolution,
  };

  const makeRequest = async (cfg) => {
    const startedAt = Date.now();
    const res = await fetch(
      `${API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseModalities: ['VIDEO'],
            ...(cfg ? { videoConfig: cfg } : {}),
          },
        }),
      }
    );
    const json = await res.json().catch(() => ({}));
    return { res, json, elapsedSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)) };
  };

  let attempt = await makeRequest(videoConfig);
  // If API rejects a specific videoConfig field, retry cleanly with minimal videoConfig
  if (!attempt.res.ok && attempt.res.status === 400) {
    const fallbackAttempt = await makeRequest({ task });
    if (fallbackAttempt.res.ok) {
      attempt = fallbackAttempt;
    } else {
      const bareAttempt = await makeRequest(null);
      if (bareAttempt.res.ok) attempt = bareAttempt;
    }
  }

  if (!attempt.res.ok) {
    throw new Error(
      `HTTP ${attempt.res.status}: ${attempt.json?.error?.message || JSON.stringify(attempt.json)}`
    );
  }

  const outParts = attempt.json.candidates?.[0]?.content?.parts || [];
  let savedFileName = null;
  let videoMime = 'video/mp4';
  const textNotes = [];

  for (const p of outParts) {
    if (p.text) textNotes.push(p.text);
    const inline = p.inlineData || p.inline_data;
    if (inline?.data && (!inline.mimeType || inline.mimeType.startsWith('video/'))) {
      videoMime = inline.mimeType || inline.mime_type || 'video/mp4';
      const bytes = Buffer.from(inline.data, 'base64');
      savedFileName = `omni_${Date.now()}.mp4`;
      fs.writeFileSync(path.join(OUTPUT_DIR, savedFileName), bytes);
    }
    const fileData = p.fileData || p.file_data;
    if (!savedFileName && fileData?.fileUri) {
      const dl = await fetch(
        `${fileData.fileUri}${fileData.fileUri.includes('?') ? '&' : '?'}key=${encodeURIComponent(apiKey)}`
      );
      if (dl.ok) {
        const bytes = Buffer.from(await dl.arrayBuffer());
        savedFileName = `omni_${Date.now()}.mp4`;
        fs.writeFileSync(path.join(OUTPUT_DIR, savedFileName), bytes);
      }
    }
  }

  return {
    savedFileName,
    videoUrl: savedFileName ? `/outputs/${savedFileName}` : null,
    videoMime,
    elapsedSec: attempt.elapsedSec,
    textNotes,
    usageMetadata: attempt.json.usageMetadata || null,
    costEstimate: estimateOmniCost(attempt.json.usageMetadata),
    finishReason: attempt.json.candidates?.[0]?.finishReason || null,
  };
}

const HTML_UI = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Camp Snap 8 — Local Gemini Omni Lab</title>
<style>
  body { font-family: system-ui, sans-serif; background:#0c0a09; color:#f5f5f4; margin:0; padding:24px; }
  .wrap { max-width:920px; margin:0 auto; }
  h1 { margin:0 0 6px; font-size:22px; color:#fbbf24; }
  p.sub { margin:0 0 20px; color:#a8a29e; font-size:13px; }
  .card { background:#1c1917; border:1px solid #292524; border-radius:16px; padding:18px; margin-bottom:16px; }
  label { display:block; font-size:12px; font-weight:700; color:#d6d3d1; margin:10px 0 4px; }
  input, select, textarea { width:100%; box-sizing:border-box; background:#0c0a09; color:#fff; border:1px solid #44403c; border-radius:10px; padding:9px 10px; font-size:13px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:12px; }
  button { background:#f59e0b; color:#1c1917; border:none; border-radius:12px; padding:11px 18px; font-weight:800; font-size:13px; cursor:pointer; margin-top:14px; }
  button:disabled { opacity:0.5; cursor:not-allowed; }
  .status { margin-top:12px; font-size:13px; color:#fcd34d; }
  .err { color:#f87171; background:#450a0a; border:1px solid #991b1b; padding:10px; border-radius:10px; margin-top:12px; font-size:12px; white-space:pre-wrap; }
  video { width:100%; max-height:460px; border-radius:12px; background:#000; margin-top:12px; }
  pre { background:#0c0a09; border:1px solid #292524; padding:12px; border-radius:10px; font-size:11px; overflow:auto; color:#a8a29e; }
  .cost { font-size:16px; font-weight:800; color:#34d399; margin:8px 0 4px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>🧪 Local Gemini Omni 1.2 Flash Lab</h1>
  <p class="sub">Strictly local on this PC (uses GEMINI_API_KEY from .env · saves clips to tools/omni-lab-outputs/ · never deployed to GitHub Pages)</p>

  <div class="card">
    <div class="grid">
      <div>
        <label>Mode / Task</label>
        <select id="task">
          <option value="text_to_video">Text-to-Video (Animated Intro / B-Roll)</option>
          <option value="image_to_video">Image-to-Video / Magic Bridge (1 or 2 frames)</option>
          <option value="edit">Video-to-Video VFX / Style Remix (short MP4)</option>
        </select>
      </div>
      <div>
        <label>Model</label>
        <select id="model">
          <option value="gemini-omni-1.2-flash">gemini-omni-1.2-flash</option>
          <option value="gemini-omni-1.1-flash">gemini-omni-1.1-flash</option>
        </select>
      </div>
      <div>
        <label>Duration (seconds)</label>
        <select id="dur">
          <option value="3">3s (cheapest test)</option>
          <option value="4" selected>4s</option>
          <option value="5">5s</option>
          <option value="8">8s</option>
          <option value="10">10s</option>
        </select>
      </div>
      <div>
        <label>Resolution & Aspect</label>
        <select id="res">
          <option value="360p|16:9">360p · 16:9 (draft)</option>
          <option value="720p|16:9" selected>720p · 16:9 (HD)</option>
          <option value="720p|9:16">720p · 9:16 (Vertical)</option>
        </select>
      </div>
    </div>

    <label>Prompt (include Audio/SFX instructions if desired!)</label>
    <textarea id="prompt" rows="3">Retro Super-8 home movie intro: a colorful toy Lego rocket blasts off from a snowy backyard fort into a starry sunset sky with glowing sparks. Audio: playful rocket whoosh and happy cheering.</textarea>

    <div class="grid" id="filesRow">
      <div>
        <label>Optional Media #1 (Start Frame JPG/PNG or Short MP4 clip)</label>
        <input type="file" id="file1" accept="image/*,video/mp4,video/quicktime" />
      </div>
      <div>
        <label>Optional Media #2 (End Frame JPG/PNG for Magic Bridge)</label>
        <input type="file" id="file2" accept="image/*" />
      </div>
    </div>

    <button id="goBtn">Generate Video with Gemini Omni</button>
    <div id="status" class="status"></div>
    <div id="err" class="err" style="display:none"></div>
  </div>

  <div class="card" id="resultCard" style="display:none">
    <div class="cost" id="costHeadline"></div>
    <div id="costBreakdown" style="font-size:12px;color:#d6d3d1"></div>
    <video id="outVideo" controls autoplay loop playsinline></video>
    <label>Raw usageMetadata & Response Details</label>
    <pre id="rawJson"></pre>
  </div>
</div>

<script>
async function fileToAttachment(input) {
  const file = input.files && input.files[0];
  if (!file) return null;
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { name: file.name, mimeType: file.type || 'application/octet-stream', base64: btoa(bin) };
}

document.getElementById('goBtn').addEventListener('click', async () => {
  const btn = document.getElementById('goBtn');
  const status = document.getElementById('status');
  const errBox = document.getElementById('err');
  const resultCard = document.getElementById('resultCard');
  errBox.style.display = 'none';
  btn.disabled = true;
  status.textContent = 'Sending to Gemini Omni 1.2 Flash (video renders typically take 25–75 seconds)...';

  try {
    const [resolution, aspectRatio] = document.getElementById('res').value.split('|');
    const attachments = [];
    const a1 = await fileToAttachment(document.getElementById('file1'));
    const a2 = await fileToAttachment(document.getElementById('file2'));
    if (a1) attachments.push(a1);
    if (a2) attachments.push(a2);

    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: document.getElementById('model').value,
        task: document.getElementById('task').value,
        durationSeconds: Number(document.getElementById('dur').value),
        resolution,
        aspectRatio,
        prompt: document.getElementById('prompt').value,
        attachments,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');

    status.textContent = 'Done in ' + data.elapsedSec + 's! Saved to tools/omni-lab-outputs/' + (data.savedFileName || '(no video file)');
    resultCard.style.display = 'block';
    document.getElementById('costHeadline').textContent =
      data.costEstimate?.totalUsd != null
        ? 'Estimated Cost: ~$' + data.costEstimate.totalUsd.toFixed(4) + ' (' + data.elapsedSec + 's)'
        : 'Finished in ' + data.elapsedSec + 's';
    document.getElementById('costBreakdown').textContent = data.costEstimate?.breakdown || '';
    const v = document.getElementById('outVideo');
    if (data.videoUrl) {
      v.style.display = 'block';
      v.src = data.videoUrl;
    } else {
      v.style.display = 'none';
    }
    document.getElementById('rawJson').textContent = JSON.stringify(
      { finishReason: data.finishReason, textNotes: data.textNotes, usageMetadata: data.usageMetadata },
      null,
      2
    );
  } catch (e) {
    status.textContent = '';
    errBox.style.display = 'block';
    errBox.textContent = e.message || String(e);
  } finally {
    btn.disabled = false;
  }
});
</script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(HTML_UI);
      return;
    }

    if (req.method === 'GET' && req.url?.startsWith('/outputs/')) {
      const safeName = path.basename(req.url.slice('/outputs/'.length));
      const fullPath = path.join(OUTPUT_DIR, safeName);
      if (fs.existsSync(fullPath)) {
        res.writeHead(200, { 'Content-Type': 'video/mp4' });
        fs.createReadStream(fullPath).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    if (req.method === 'POST' && req.url === '/api/generate') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const result = await handleGenerate(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const hasKey = Boolean(readApiKey());
  console.log(`\n  Camp Snap 8 — Local Gemini Omni Lab`);
  console.log(`  URL:     http://127.0.0.1:${PORT}`);
  console.log(`  API Key: ${hasKey ? 'Loaded from .env' : 'MISSING (add GEMINI_API_KEY to .env)'}`);
  console.log(`  Outputs: ${OUTPUT_DIR}\n`);
});
