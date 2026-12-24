# Camp Snap 8 Studio

A local-first Progressive Web App (PWA) for **ChromeOS Flex** that lets kids plug in their **Camp Snap CS-8** camera over USB-C, copy clips onto the mini PC, verify every transfer before clearing the camera, and browse/watch their video library offline.

## Key Features (Phase 1)
- **100% Local & Private:** All MP4 clips stay in a regular folder on your mini PC (e.g., `My Files/CampSnapLibrary/clips/YYYY-MM/`). Zero cloud uploads.
- **Verified Safe Delete:** Copies each clip, re-reads it on disk to confirm exact byte size and content hash, and only then enables the 1-click **Empty Camera** button.
- **Smart Duplicate Detection:** Fast partial SHA-256 fingerprinting skips clips already in the library.
- **Creator Profiles:** Built-in profiles for **Reagan**, **Luke**, and **Together**, plus favorites, custom titles, and `#tags`.
- **Soft Trash & Storage Monitor:** Built around a 90 GB budget with recoverable Trash so accidental deletes are easy to undo.
- **ChromeOS Flex Camera Folder Test:** Built-in diagnostic in Settings to verify which camera folder (`DCIM` vs `DCIM/100MEDIA`) supports reading + safe deletion.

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
