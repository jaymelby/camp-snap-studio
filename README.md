# Camp Snap 8 Studio

A local-first Progressive Web App (PWA) for **ChromeOS Flex** that lets kids plug in their **Camp Snap CS-8** camera over USB-C, copy clips onto the mini PC, verify every transfer before clearing the camera, and browse/watch their video library offline.

## Key Features (Phase 1)
- **100% Local & Private:** All MP4 clips stay in a regular folder on your mini PC (e.g., `My Files/CampSnapLibrary/clips/YYYY-MM/`). Zero cloud uploads.
- **Verified Safe Delete:** Copies each clip, re-reads it on disk to confirm exact byte size and content hash, and only then enables the 1-click **Empty Camera** button.
- **Smart Duplicate Detection:** Fast partial SHA-256 fingerprinting skips clips already in the library.
- **Creator Profiles:** Built-in profiles for **Reagan**, **Luke**, and **Together**, plus favorites, custom titles, and `#tags`.
- **Soft Trash & Storage Monitor:** Built around a 90 GB budget with recoverable Trash so accidental deletes are easy to undo.
- **ChromeOS Flex Camera Folder Test:** Built-in diagnostic in Settings to verify which camera folder (`DCIM` vs `DCIM/100MEDIA`) supports reading + safe deletion.

## Key Features (Phase 2 — Movie Maker)
- **Trim Clips:** Precision start/end trim controls with live frame preview and per-clip volume/mute.
- **Stitch Movie Reels:** Combine multiple clips in any order on the storyboard timeline (supports mixing `4:3`, `16:9`, `1:1`, and `9:16` clips cleanly with Fit or Fill framing).
- **Background Music:** Includes 3 built-in offline starter tracks plus a local `music/` library where kids can add their own `.mp3`, `.wav`, or `.m4a` songs with volume mixing, looping, start offset, and smooth 2-second fade-out.
- **Hardware-Accelerated MP4 Export:** Uses WebCodecs + `mediabunny` (`StreamTarget`) to stream finished H.264/AAC MP4 movies straight into `CampSnapLibrary/reels/` with low memory usage.
- **Saved Drafts:** Save and resume works-in-progress via `.campsnap/projects.json`.

## Key Features (Phase 3 — Director Upgrade)
- **Title Cards & Scrolling End Credits:** 5 retro visual themes (*Super-8 Film*, *Classic Cinema*, *Golden Hour*, *Arcade Neon*, *Scrapbook*) with live animated canvas preview and music flowing seamlessly underneath.
- **Smooth Transitions:** Per-cut **Fade Black** and **Cross-Dissolve** transitions (with 1-click *Apply to all*).
- **Clip Split & Speed Controls:** Split any clip at the playhead to cut out the middle, and dial playback speed to `0.5×` Slow-Mo, `1×`, `1.5×`, or `2×` Fast-Forward (video + audio synced).
- **Library Multi-Select & Batch Actions:** Check off multiple clips in the gallery to launch **Make Movie (X)** in one click, batch-assign a creator, batch-add `#tags`, or batch-move to Trash.

## Key Features (Phase 4 — Gemini AI Studio + Spend Limiter)
- **BYOK Privacy & Strict Spend Limiter:** Enter your Gemini API key in **Settings → Gemini AI Studio** (saved strictly in the mini PC's local browser storage — never committed to GitHub). Tracks estimated spend in both `localStorage` and `.campsnap/ai-usage.json`, hard-blocking calls locally before exceeding your **Monthly Spend Cap** (default `$15/mo`) or **Daily Generation Limit** (default `15/day`).
- **AI Title Card & Credits Artwork:** Generate custom no-text backdrops matching your movie's exact aspect ratio (`gemini-2.5-flash-image` / `gemini-3.1-flash-image`), saved locally in `.campsnap/ai-art/` for offline preview and MP4 export.
- **AI Movie-Trailer Voiceovers:** Turn 1–3 sentences into dramatic or playful narration (`Orus`, `Kore`, `Puck`, `Aoede` via Gemini TTS), saved locally as `.wav` and mixed onto your timeline with automatic background-music ducking.
- **AI Custom Soundtracks (Lyria):** Compose original 30-second looping tracks (`lyria-3-clip-preview`) or full-length songs (`lyria-4`) directly from mood presets or custom prompts (with Instrumental Only toggle), saved permanently as `.mp3` inside `music/` under the same Spend Limiter.
- **Idea Helper & Smart Clip Titles:** Text-only trailer script brainstormer plus optional 1-click clip title & `#tags` suggestions using only the clip's 480px thumbnail (raw MP4 videos never leave your mini PC).

## Key Features (Phase 5 — Live Transitions, Title Animations & 4-Frame AI Review)
- **Live Preview + Export Transitions:** Real-time **Fade Black**, **Cross-Dissolve**, and **Slide Wipe** rendered identically in both **Play Full Movie** preview and MP4 export (`0.6s`, `1.0s`, or `1.5s` smooth ease-in-out), with 1-click transition pills right between storyboard cards.
- **6 Title Card Text Animations:** Choose **Fade In**, **Typewriter** (with blinking retro cursor), **Pop & Bounce**, **Action Slide**, **Blockbuster Zoom**, or **Poster Stamp** with instant animation preview.
- **4-Frame Filmstrip Review & Cover Picker:** Pull 4 evenly spaced frames locally from any clip (or a whole batch from Library Multi-Select) to pick the sharpest Cover Thumbnail and let Gemini analyze all 4 frames for a better Title, `#tags`, and scene summary.

## Deploying to GitHub Pages
1. Push this repository to GitHub (branch `main`).
2. In your GitHub repo, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
3. The included workflow (`.github/workflows/deploy.yml`) builds, runs tests, and deploys automatically.
4. On the ChromeOS Flex mini PC, open your GitHub Pages URL in Chrome, click the **Install** icon in the address bar, and pin **Camp Snap 8** to the shelf. Once installed, it launches offline and remembers your Library folder automatically.

## Local Development
```bash
npm install
npm run dev      # Start local dev server
npm test         # Run unit tests (Vitest)
npm run build    # Type-check and build production PWA
```
