# YouTube Halfway Thumbnails

<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="YouTube Halfway Thumbnails Icon" />
</p>

<p align="center">
  <strong>De-clickbait your YouTube feed.</strong><br/>
  A lightweight Manifest V3 browser extension for Chrome, Edge, Brave, and Chromium browsers that replaces user-uploaded custom YouTube thumbnails with actual video frames captured from <strong>halfway through the video (50%)</strong> — complete with instant global and per-video toggles.
</p>

---

## Why?

Creators frequently upload heavily edited or exaggerated thumbnails (`hqdefault.jpg`, `maxresdefault.webp`, `hq720.jpg`) that don't reflect what the video actually looks like. YouTube automatically generates three internal frame captures for every uploaded video:

| Frame Endpoint | Video Timestamp | Description |
| :--- | :---: | :--- |
| `hq1.jpg` / `mq1.jpg` | **25%** | Frame from roughly a quarter into the video |
| `hq2.jpg` / `mq2.jpg` | **50% (Default)** | Frame from **halfway** through the video |
| `hq3.jpg` / `mq3.jpg` | **75%** | Frame from roughly three-quarters into the video |

**YouTube Halfway Thumbnails** automatically rewrites thumbnail URLs across YouTube to display `hq2.jpg` (50% halfway) while preserving the exact original uploaded URL and `srcset` in memory so you can toggle back and forth instantaneously without reloading the page.

---

## Key Features

- **Automatic Halfway Frame Replacement (`50%`)**:
  - Works across the YouTube Home feed, Search results, Subscriptions, Watch Next sidebar, Channel videos, Playlists, Shorts covers, and End-screen video walls.
  - Handles standard `<img>` tags, WebP `/vi_webp/` streams, custom A/B test thumbnails (`hq720_1.jpg`, `hqdefault_custom.jpg`), and inline CSS `background-image` stills.
  - Strips signed query strings (`?sqp=...&rs=...`) when swapping to `hq2.jpg` so YouTube's CDN never rejects the frame request.
  - Handles YouTube's Polymer SPA navigation (`yt-navigate-finish`) and infinite-scroll DOM recycling via `MutationObserver`.

- **Three Ways to Toggle Between Halfway & Original Thumbnails**:
  1. **Extension Toolbar Popup**: Click the toolbar icon to toggle the master switch, compare **Uploaded (Original)** vs **Video Frame (50%)**, or check how many thumbnails have been swapped on the active tab.
  2. **On-Page Floating Toggle Pill**: A sleek floating control in the bottom-right corner of YouTube pages lets you toggle all thumbnails between **50% Halfway** and **Original Thumbnails** or switch timestamps (`25%` / `50%` / `75%`) with a single click.
  3. **Per-Video Hover Peek Button**: Hover over any individual video thumbnail and click the top-left badge (`50% Frame` / `Original`) to peek at that single video's uploaded thumbnail without changing the rest of the page.

- **Video Timestamp Selector (`25%` / `50%` / `75%`)**:
  - Choose whether you want frames from **25%** (`hq1`), **50% Halfway** (`hq2`), or **75%** (`hq3`) into the video.

- **Keyboard Shortcuts**:
  - <kbd>Alt</kbd> + <kbd>H</kbd> — Toggle between Halfway Video Frame and Original Uploaded Thumbnails.
  - <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>H</kbd> — Cycle frame position (`25%` → `50%` → `75%`).

---

## Installation

### Option 1: Load Unpacked in Chrome / Edge / Brave (Recommended)

1. Clone this repository (or download and extract `youtube-halfway-thumbnails.zip`):
   ```bash
   git clone https://github.com/userneeraj/youtube-halfway-thumbnails.git
   ```
2. Open your Chromium-based browser and go to the extensions page:
   - **Chrome**: `chrome://extensions`
   - **Edge**: `edge://extensions`
   - **Brave**: `brave://extensions`
3. Enable **Developer mode** (toggle switch in the top-right or bottom-left corner).
4. Click **Load unpacked** and select the `youtube-halfway-thumbnails` folder.
5. Open [youtube.com](https://www.youtube.com/) — your thumbnails will immediately show the 50% halfway video frame!

### Option 2: Quick-Launch Script (Standalone Profile)

To launch Chrome or Edge with the extension pre-loaded in a dedicated profile and open YouTube automatically:

```bash
python scripts/launch_browser.py
```

---

## Project Structure

```text
youtube-halfway-thumbnails/
├── manifest.json                  # Manifest V3 extension definition
├── icons/                         # Extension icons (16px, 32px, 48px, 128px)
│   ├── icon16.png
│   ├── icon32.png
│   ├── icon48.png
│   └── icon128.png
├── src/
│   ├── background/
│   │   └── service-worker.js      # State persistence, toolbar badge, keyboard shortcuts
│   ├── content/
│   │   ├── thumbnail-swapper.js   # DOM scanner, URL rewriter, MutationObserver, on-page UI
│   │   └── styles.css             # Styles for floating toggle pill & card hover peek button
│   └── popup/
│       ├── popup.html             # Extension toolbar popup UI
│       ├── popup.css              # Dark-mode popup styling
│       └── popup.js               # Popup controller & live tab stats
├── scripts/
│   ├── generate_icons.py          # Zero-dependency PNG icon generator
│   ├── launch_browser.py          # One-command browser launcher with extension loaded
│   └── smoke_test.py              # Headless Chrome DevTools Protocol (CDP) E2E test suite
└── youtube-halfway-thumbnails.zip # Pre-packaged extension archive
```

---

## Automated Testing

The repository includes a zero-dependency headless Chrome DevTools Protocol (`CDP`) end-to-end test suite (`scripts/smoke_test.py`) that spins up a simulated YouTube feed server, loads the extension in headless Chrome/Edge, and verifies:

1. Background service worker startup.
2. Automatic initial swap of `hqdefault.jpg?sqp=...`, `maxresdefault.webp`, `hq720_custom.jpg`, and inline `background-image` thumbnails to `hq2.jpg` (50% halfway frame).
3. Global toggle to **Original** restoring exact user-uploaded URLs and `srcset` attributes.
4. Global toggle back to **Halfway (50%)**.
5. Switching frame positions to **25% (`hq1.jpg`)** and **75% (`hq3.jpg`)**.
6. Per-video hover peek button toggling a single card while keeping other cards at 50%.
7. Dynamic infinite-scroll thumbnail injection automatically swapping via `MutationObserver`.

Run the test suite with:

```bash
python scripts/smoke_test.py
```

---

## Permissions Used

- `storage`: Saves your preferred mode (`enabled`, `frameIndex`, and UI visibility toggles) locally in your browser.
- `tabs`: Synchronizes toggle changes and live swapped-thumbnail counts between the popup and open YouTube tabs.
- `host_permissions` (`*.youtube.com`, `*.ytimg.com`): Allows the content script to swap thumbnail elements on YouTube pages.

---

## License

MIT License
