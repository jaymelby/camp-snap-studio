# Gemini Omni 1.2 Flash — Verified Notes & Backlog Blueprint

This document captures everything verified live against the Gemini API during Phase 6 testing so we can revisit AI video generation / video-to-video VFX cleanly in the future without re-discovering the schema or billing math.

---

## 1. Local Test Harness (Ready Anytime)
- **Script:** `tools/omni-lab.mjs` (strictly local Node server, never bundled into the GitHub Pages PWA).
- **Run locally:** `npm run omni-lab` → open `http://127.0.0.1:4188`
- **Auth:** Reads `GEMINI_API_KEY` from local `.env` (gitignored).
- **Outputs:** Saved locally to `tools/omni-lab-outputs/` (gitignored).

---

## 2. Verified Live REST API Schema (`v1beta/interactions`)
`gemini-omni-1.2-flash` video generation uses the **Interactions API**, **not** `:generateContent` (which rejects `videoConfig` with HTTP 400).

### Create Async Interaction
- **Endpoint:** `POST https://generativelanguage.googleapis.com/v1beta/interactions`
- **Header:** `x-goog-api-key: <GEMINI_API_KEY>`
- **Request Body:**
  ```json
  {
    "model": "gemini-omni-1.2-flash",
    "input": [
      { "type": "text", "text": "Generate a 3-second 360p 16:9 video of ..." }
    ],
    "response_modalities": ["video"],
    "background": true
  }
  ```
- **Attachments in `input[]`:**
  - Inline image: `{ "type": "image", "data": "<base64>", "mime_type": "image/jpeg" }`
  - Uploaded video (via Gemini Files API `/upload/v1beta/files`): `{ "type": "video", "uri": "<fileUri>", "mime_type": "video/mp4" }`
- **Multi-turn editing / extension:** Include `"previous_interaction_id": "<last_id>"` to iteratively modify a previously generated clip without re-uploading it.

### Poll Until Complete
- **Endpoint:** `GET https://generativelanguage.googleapis.com/v1beta/interactions/{id}`
- Poll every ~3s while `status` is `"in_progress"`, `"queued"`, or `"running"`.
- Completed output video lives under `steps[]` where `step.type === "model_output"` → `step.content[]` where `block.type === "video"` (`block.data` base64 MP4, `block.mime_type: "video/mp4"`).

---

## 3. Verified Real-World Latency & Cost Math
The Gemini API does **not** return USD directly; it returns exact token counts in `interaction.usage`:
```json
{
  "total_tokens": 17847,
  "total_input_tokens": 29,
  "total_output_tokens": 17376,
  "output_tokens_by_modality": [{ "modality": "video", "tokens": 17376 }],
  "total_thought_tokens": 442
}
```

### Live Benchmark (3-second 360p 16:9 clip with native audio)
- **Wall-clock latency:** ~26 seconds
- **Output size:** ~2.3 MB (`video/mp4`)
- **Video output token rate:** ~5,800 tokens/sec
- **Observed estimated cost** (at list rates: `\$1.50/1M` input, `\$9/1M` text/thought out, `\$12/1M` video/audio out):
  - Input: `29` tok → `\$0.00004`
  - Thought: `442` tok → `\$0.0040`
  - Video Output: `17,376` tok → `\$0.2085`
  - **Total:** **`~\$0.21`** for a 3-second clip (`~\$0.07/sec`, or `~\$0.28` for 4s, `~\$0.70` for 10s).

---

## 4. Governance Blueprint If We Enable Omni in the Kids' PWA Later
If we ever bring Omni into the live ChromeOS Flex PWA:
1. **Strict Scope:** Cap duration to **3–4 seconds max** (e.g., animated title intros or 1-shot Magic Bridges between two scenes) at `360p` or `720p`.
2. **Hard Per-Day Quota:** Add a separate `maxDailyOmniClips` cap (e.g., `2 clips/day`) inside `budgetGuard.ts` on top of the monthly USD cap.
3. **Actual Token Accounting:** After each interaction finishes, compute exact cost from `interaction.usage` and record it into `.campsnap/ai-usage.json`.
4. **Local Persistence:** Save generated MP4s straight into `CampSnapLibrary/clips/` (or `ai-clips/`) so kids never need to regenerate the same clip twice.
