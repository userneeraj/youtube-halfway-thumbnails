/**
 * Content Script: YouTube Halfway Thumbnails Swapper
 *
 * Replaces user-uploaded YouTube thumbnails with auto-generated video frames
 * from halfway through the video (hq2.jpg / mq2.jpg / maxres2.jpg), while
 * preserving the original URL so the user can toggle back and forth at any time
 * (globally or per-video).
 */

(() => {
  if (window.__ytHalfwayThumbnailsLoaded) return;
  window.__ytHalfwayThumbnailsLoaded = true;

  const DEFAULT_SETTINGS = {
    enabled: true,
    frameIndex: 2, // 1 = 25%, 2 = 50% (Halfway), 3 = 75%
    showFloatingToggle: true,
    showCardPeekButton: true
  };

  const FRAME_NAMES = {
    1: "25% Frame",
    2: "50% Halfway",
    3: "75% Frame"
  };

  let state = { ...DEFAULT_SETTINGS };
  let swappedCount = 0;
  let lastLocalChangeTime = 0;

  // Match standard YouTube thumbnail URLs:
  // Examples:
  //   https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg?sqp=...
  //   https://i9.ytimg.com/vi_webp/dQw4w9WgXcQ/maxresdefault.webp
  //   https://img.youtube.com/vi/dQw4w9WgXcQ/sddefault.jpg
  //   http://localhost:8788/vi/dQw4w9WgXcQ/hqdefault.jpg (for local test harness)
  const YT_THUMB_REGEX = /^((?:https?:)?\/\/(?:[a-z0-9-]+\.)*(?:ytimg\.com|youtube\.com|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?)\/(?:vi|vi_webp)\/([a-zA-Z0-9_-]{11})\/)([a-zA-Z0-9_]+)\.(jpg|webp)(\?.*)?$/i;

  // Map uploaded custom thumbnail filenames to their frame-indexed equivalents
  function getFrameVariantName(baseName, frameIdx) {
    const idx = frameIdx === 1 || frameIdx === 2 || frameIdx === 3 ? frameIdx : 2;
    const lower = baseName.toLowerCase();

    // Custom uploaded thumbnails or already-swapped thumbnails
    if (
      lower === "hqdefault" ||
      lower === "hq720" ||
      lower.startsWith("hq720_") ||
      lower.startsWith("hqdefault_") ||
      /^hq[123]$/.test(lower)
    ) {
      return `hq${idx}`;
    }
    if (
      lower === "maxresdefault" ||
      lower.startsWith("maxresdefault_") ||
      /^maxres[123]$/.test(lower)
    ) {
      // hq2.jpg is guaranteed to exist on every YouTube video, whereas maxres2.jpg
      // sometimes 404s on older/non-HD videos. We use hq{idx} for reliable display,
      // and handle fallback if needed.
      return `hq${idx}`;
    }
    if (
      lower === "sddefault" ||
      lower.startsWith("sddefault_") ||
      /^sd[123]$/.test(lower)
    ) {
      return `sd${idx}`;
    }
    if (
      lower === "mqdefault" ||
      lower.startsWith("mqdefault_") ||
      /^mq[123]$/.test(lower)
    ) {
      return `mq${idx}`;
    }
    if (
      lower === "default" ||
      lower === "0" ||
      /^[123]$/.test(lower)
    ) {
      return `hq${idx}`;
    }

    // Fallback for any other custom name
    return `hq${idx}`;
  }

  /**
   * Given any YouTube thumbnail URL, builds the frame-indexed URL (e.g. halfway frame).
   * Strips out `?sqp=...&rs=...` signed query parameters because YouTube's image server
   * rejects signed query strings when the filename path changes from `hqdefault.jpg` to `hq2.jpg`.
   */
  function toFrameThumbnailUrl(url, frameIndex) {
    if (!url || typeof url !== "string") return null;
    const match = url.match(YT_THUMB_REGEX);
    if (!match) return null;

    const [, prefix, videoId, fileBase, ext] = match;
    const targetBase = getFrameVariantName(fileBase, frameIndex);

    // Convert `/vi_webp/` to `/vi/` and `.webp` to `.jpg` because auto-generated frames
    // (`hq1.jpg`, `hq2.jpg`, `hq3.jpg`) are universally served as `.jpg` under `/vi/`.
    const normalizedPrefix = prefix.replace(/\/vi_webp\//i, "/vi/");
    const normalizedExt = ext.toLowerCase() === "webp" ? "jpg" : ext;

    return {
      videoId,
      frameUrl: `${normalizedPrefix}${targetBase}.${normalizedExt}`,
      fallbackUrl: `${normalizedPrefix}hq${frameIndex}.jpg`
    };
  }

  /**
   * Extract video ID from nearby anchor link if an image doesn't have a standard ytimg URL yet
   */
  function findVideoIdFromDOM(el) {
    const anchor = el.closest("a[href*='watch?v='], a[href*='/shorts/'], ytd-thumbnail a, ytm-thumbnail-cover a");
    if (!anchor) return null;
    const href = anchor.getAttribute("href") || "";
    const watchMatch = href.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    if (watchMatch) return watchMatch[1];
    const shortsMatch = href.match(/\/shorts\/([a-zA-Z0-9_-]{11})/);
    if (shortsMatch) return shortsMatch[1];
    return null;
  }

  /**
   * Determine whether an <img> element is a YouTube video thumbnail.
   */
  function isThumbnailImage(img) {
    if (!(img instanceof HTMLImageElement)) return false;
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (YT_THUMB_REGEX.test(src)) return true;
    if (img.dataset.ytHalfwayOriginalSrc && YT_THUMB_REGEX.test(img.dataset.ytHalfwayOriginalSrc)) {
      return true;
    }
    return false;
  }

  /**
   * Process a single <img> element according to current state and any per-card override.
   */
  function processImage(img) {
    if (!isThumbnailImage(img)) return;

    const currentSrc = img.getAttribute("src") || img.currentSrc || "";
    if (!currentSrc) return;

    // Check if the current src matches a different video ID than what we previously stored
    // (Happens frequently in YouTube's Polymer SPA when DOM nodes are recycled on navigation!)
    const currentMatch = currentSrc.match(YT_THUMB_REGEX);
    const currentVideoId = currentMatch ? currentMatch[2] : findVideoIdFromDOM(img);

    if (
      img.dataset.ytHalfwayVideoId &&
      currentVideoId &&
      img.dataset.ytHalfwayVideoId !== currentVideoId
    ) {
      // Recycled DOM node for a new video! Reset stored original unless the new src is NOT our own swapped URL
      delete img.dataset.ytHalfwayOriginalSrc;
      delete img.dataset.ytHalfwayOriginalSrcset;
      delete img.dataset.ytHalfwaySwappedSrc;
      delete img.dataset.ytHalfwayCardOverride;
    }

    // Record original uploaded URL if we haven't yet, OR if YouTube lazily updated the src
    // to a new original URL that isn't the frame URL we set.
    if (
      !img.dataset.ytHalfwayOriginalSrc ||
      (img.dataset.ytHalfwaySwappedSrc &&
        currentSrc !== img.dataset.ytHalfwaySwappedSrc &&
        !isAlreadyFrameUrl(currentSrc))
    ) {
      img.dataset.ytHalfwayOriginalSrc = currentSrc;
      if (img.hasAttribute("srcset")) {
        img.dataset.ytHalfwayOriginalSrcset = img.getAttribute("srcset") || "";
      }
      if (currentVideoId) {
        img.dataset.ytHalfwayVideoId = currentVideoId;
      }
    }

    const originalSrc = img.dataset.ytHalfwayOriginalSrc;
    if (!originalSrc) return;

    // Determine whether this specific card has a local peek/override toggle
    const container = findThumbnailContainer(img);
    const cardOverride = container ? container.dataset.ytHalfwayOverride : null;

    // Effective mode for this image:
    // If cardOverride is "original", show original; if "halfway", show frame; otherwise use global `state.enabled`.
    const shouldShowHalfway =
      cardOverride === "original"
        ? false
        : cardOverride === "halfway"
        ? true
        : Boolean(state.enabled);

    if (shouldShowHalfway) {
      const converted = toFrameThumbnailUrl(originalSrc, state.frameIndex);
      if (!converted) return;

      const targetUrl = converted.frameUrl;
      img.dataset.ytHalfwayVideoId = converted.videoId;

      if (img.getAttribute("src") !== targetUrl) {
        img.dataset.ytHalfwaySwappedSrc = targetUrl;
        img.setAttribute("src", targetUrl);
        if (img.hasAttribute("srcset")) {
          img.removeAttribute("srcset");
        }
        img.dataset.ytHalfwayMode = "halfway";
        img.dataset.ytHalfwayFrameIndex = String(state.frameIndex);

        // Attach fallback handler in case sd2.jpg or maxres2.jpg 404s
        if (!img.dataset.ytHalfwayErrorBound) {
          img.dataset.ytHalfwayErrorBound = "1";
          img.addEventListener("error", () => {
            if (
              img.dataset.ytHalfwayMode === "halfway" &&
              converted.fallbackUrl &&
              img.getAttribute("src") !== converted.fallbackUrl
            ) {
              img.dataset.ytHalfwaySwappedSrc = converted.fallbackUrl;
              img.setAttribute("src", converted.fallbackUrl);
            }
          });
        }
      }

      if (container) {
        container.dataset.ytHalfwayActive = "halfway";
        container.dataset.ytHalfwayFrame = String(state.frameIndex);
        ensureCardPeekButton(container);
      }
    } else {
      // Restore original user-uploaded thumbnail
      if (img.getAttribute("src") !== originalSrc) {
        img.setAttribute("src", originalSrc);
        if (img.dataset.ytHalfwayOriginalSrcset) {
          img.setAttribute("srcset", img.dataset.ytHalfwayOriginalSrcset);
        }
      }
      img.dataset.ytHalfwayMode = "original";
      if (container) {
        container.dataset.ytHalfwayActive = "original";
        ensureCardPeekButton(container);
      }
    }
  }

  function isAlreadyFrameUrl(url) {
    const match = url.match(YT_THUMB_REGEX);
    if (!match) return false;
    const base = match[3].toLowerCase();
    return /^(hq|mq|sd|maxres)?[123]$/.test(base);
  }

  /**
   * Process elements with inline `background-image: url(...)` (used in videowall stills, shorts, playlist headers)
   */
  function processBackgroundElement(el) {
    if (!(el instanceof HTMLElement)) return;
    const bg = el.style ? el.style.backgroundImage : "";
    if (!bg && !el.dataset.ytHalfwayOriginalBg) return;

    // Extract URL inside url("...")
    const urlMatch = bg.match(/url\(["']?([^"')]+)["']?\)/i);
    const currentUrl = urlMatch ? urlMatch[1] : "";

    if (
      !el.dataset.ytHalfwayOriginalBg &&
      currentUrl &&
      YT_THUMB_REGEX.test(currentUrl) &&
      !isAlreadyFrameUrl(currentUrl)
    ) {
      el.dataset.ytHalfwayOriginalBg = currentUrl;
    }

    const originalUrl = el.dataset.ytHalfwayOriginalBg;
    if (!originalUrl) return;

    const container = findThumbnailContainer(el);
    const cardOverride = container ? container.dataset.ytHalfwayOverride : null;
    const shouldShowHalfway =
      cardOverride === "original"
        ? false
        : cardOverride === "halfway"
        ? true
        : Boolean(state.enabled);

    if (shouldShowHalfway) {
      const converted = toFrameThumbnailUrl(originalUrl, state.frameIndex);
      if (!converted) return;
      const desiredBg = `url("${converted.frameUrl}")`;
      if (el.style.backgroundImage !== desiredBg) {
        el.dataset.ytHalfwaySwappedBg = converted.frameUrl;
        el.style.backgroundImage = desiredBg;
        el.dataset.ytHalfwayMode = "halfway";
      }
    } else {
      const desiredBg = `url("${originalUrl}")`;
      if (el.style.backgroundImage !== desiredBg) {
        el.style.backgroundImage = desiredBg;
        el.dataset.ytHalfwayMode = "original";
      }
    }
  }

  /**
   * Locate the closest thumbnail card wrapper to attach the hover comparison button and badge.
   */
  function findThumbnailContainer(el) {
    return el.closest(
      "ytd-thumbnail, ytm-thumbnail-cover, .yt-thumbnail-view-model, .ytp-videowall-still, [data-yt-thumbnail-card]"
    );
  }

  /**
   * Adds a subtle per-thumbnail quick-toggle button on the top-left of each thumbnail card
   * so users can peek at the original uploaded thumbnail (or vice versa) for a single video.
   */
  function ensureCardPeekButton(container) {
    if (!container) return;

    let btn = container.querySelector(".yt-halfway-card-toggle");
    if (!state.showCardPeekButton) {
      if (btn) btn.remove();
      return;
    }

    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = "yt-halfway-card-toggle";
      btn.setAttribute("aria-label", "Toggle this video's thumbnail between halfway frame and original");

      // Prevent clicking the toggle button from navigating to the video
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();

        const currentActive = container.dataset.ytHalfwayActive || (state.enabled ? "halfway" : "original");
        const nextMode = currentActive === "halfway" ? "original" : "halfway";
        container.dataset.ytHalfwayOverride = nextMode;

        // Re-process images inside this container immediately
        container.querySelectorAll("img").forEach(processImage);
        container.querySelectorAll("[style*='background-image'], [data-yt-halfway-original-bg]").forEach(processBackgroundElement);
        updateCardButtonLabel(container, btn);
      });

      // Ensure container has positioning context
      const computedPos = window.getComputedStyle(container).position;
      if (computedPos === "static") {
        container.style.position = "relative";
      }
      container.appendChild(btn);
    }

    updateCardButtonLabel(container, btn);
  }

  function updateCardButtonLabel(container, btn) {
    const isHalfway = container.dataset.ytHalfwayActive === "halfway";
    const framePct = state.frameIndex === 1 ? "25%" : state.frameIndex === 3 ? "75%" : "50%";
    if (isHalfway) {
      btn.textContent = `${framePct} Frame`;
      btn.title = `Showing ${framePct} video frame. Click to peek at Original Uploaded Thumbnail.`;
      btn.dataset.mode = "halfway";
    } else {
      btn.textContent = "Original";
      btn.title = `Showing Original Uploaded Thumbnail. Click to view ${framePct} video frame.`;
      btn.dataset.mode = "original";
    }
  }

  /**
   * Scan the entire DOM and update all thumbnails.
   */
  function scanAllThumbnails(root = document) {
    if (!root || !root.querySelectorAll) return;

    const images = root.querySelectorAll("img");
    images.forEach(processImage);

    const bgElements = root.querySelectorAll(
      ".ytp-videowall-still-image, .ytp-cued-thumbnail-overlay-image, [style*='ytimg.com'], [style*='/vi/'], [data-yt-halfway-original-bg]"
    );
    bgElements.forEach(processBackgroundElement);

    // Update counter of swapped images on page
    swappedCount = document.querySelectorAll("img[data-yt-halfway-mode='halfway'], [data-yt-halfway-mode='halfway']").length;
    updateFloatingWidgetUI();
  }

  /**
   * Floating On-Page Toggle Pill (Bottom-Right of YouTube pages)
   */
  function ensureFloatingWidget() {
    // Only render in top frame
    if (window.self !== window.top) return;

    let widget = document.getElementById("yt-halfway-floating-widget");
    if (!state.showFloatingToggle) {
      if (widget) widget.remove();
      return;
    }

    if (!widget && document.body) {
      widget = document.createElement("div");
      widget.id = "yt-halfway-floating-widget";
      widget.className = "yt-halfway-widget";
      widget.setAttribute("data-testid", "yt-halfway-floating-widget");

      widget.innerHTML = `
        <button type="button" class="yt-halfway-widget__main-btn" id="yt-halfway-toggle-btn" title="Toggle between Halfway Video Frame and Original Uploaded Thumbnails (Alt+H)">
          <span class="yt-halfway-widget__dot"></span>
          <span class="yt-halfway-widget__label" id="yt-halfway-widget-label">Halfway (50%)</span>
        </button>
        <div class="yt-halfway-widget__frames" role="group" aria-label="Select video frame position">
          <button type="button" class="yt-halfway-widget__frame-btn" data-frame="1" title="25% into the video">25%</button>
          <button type="button" class="yt-halfway-widget__frame-btn" data-frame="2" title="50% halfway through the video">50%</button>
          <button type="button" class="yt-halfway-widget__frame-btn" data-frame="3" title="75% into the video">75%</button>
        </div>
      `;

      const mainBtn = widget.querySelector("#yt-halfway-toggle-btn");
      mainBtn.addEventListener("click", () => {
        // Clear individual card overrides when toggling globally
        document.querySelectorAll("[data-yt-halfway-override]").forEach((el) => {
          delete el.dataset.ytHalfwayOverride;
        });
        applyAndSaveState({ enabled: !state.enabled });
      });

      widget.querySelectorAll(".yt-halfway-widget__frame-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const idx = Number(btn.getAttribute("data-frame")) || 2;
          document.querySelectorAll("[data-yt-halfway-override]").forEach((el) => {
            delete el.dataset.ytHalfwayOverride;
          });
          applyAndSaveState({ enabled: true, frameIndex: idx });
        });
      });

      document.body.appendChild(widget);
    }

    updateFloatingWidgetUI();
  }

  function updateFloatingWidgetUI() {
    const widget = document.getElementById("yt-halfway-floating-widget");
    if (!widget) return;

    widget.dataset.enabled = state.enabled ? "true" : "false";
    widget.dataset.frameIndex = String(state.frameIndex);

    const labelEl = widget.querySelector("#yt-halfway-widget-label");
    if (labelEl) {
      if (state.enabled) {
        const frameText = FRAME_NAMES[state.frameIndex] || "50% Halfway";
        labelEl.textContent = `${frameText}`;
      } else {
        labelEl.textContent = "Original Thumbnails";
      }
    }

    widget.querySelectorAll(".yt-halfway-widget__frame-btn").forEach((btn) => {
      const idx = Number(btn.getAttribute("data-frame"));
      const isActive = state.enabled && idx === state.frameIndex;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    });

    // Also expose current state on <html> for easy inspection & automated verification
    if (document.documentElement) {
      document.documentElement.dataset.ytHalfwayEnabled = String(state.enabled);
      document.documentElement.dataset.ytHalfwayFrameIndex = String(state.frameIndex);
      document.documentElement.dataset.ytHalfwaySwappedCount = String(swappedCount);
    }
  }

  function applyAndSaveState(patch) {
    lastLocalChangeTime = Date.now();
    state = { ...state, ...patch };
    ensureFloatingWidget();
    scanAllThumbnails(document);

    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set(patch).catch(() => {});
    }
  }

  /**
   * Set up a MutationObserver to catch lazy-loaded thumbnails and SPA navigation changes
   */
  function startObserver() {
    let rafPending = false;
    const dirtyImages = new Set();

    const flush = () => {
      rafPending = false;
      dirtyImages.forEach((node) => {
        if (node instanceof HTMLImageElement) {
          processImage(node);
        } else if (node instanceof HTMLElement) {
          processBackgroundElement(node);
        }
      });
      dirtyImages.clear();
      swappedCount = document.querySelectorAll("img[data-yt-halfway-mode='halfway'], [data-yt-halfway-mode='halfway']").length;
      updateFloatingWidgetUI();
    };

    const scheduleFlush = () => {
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(flush);
      }
    };

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "attributes") {
          const target = mutation.target;
          if (target instanceof HTMLImageElement) {
            // Avoid infinite loop if the mutation was caused by our own swap or restore
            const currentSrc = target.getAttribute("src") || "";
            if (
              currentSrc === target.dataset.ytHalfwaySwappedSrc ||
              currentSrc === target.dataset.ytHalfwayOriginalSrc
            ) {
              continue;
            }
            dirtyImages.add(target);
            scheduleFlush();
          } else if (target instanceof HTMLElement && mutation.attributeName === "style") {
            dirtyImages.add(target);
            scheduleFlush();
          }
        } else if (mutation.type === "childList") {
          for (const added of mutation.addedNodes) {
            if (added instanceof HTMLImageElement) {
              dirtyImages.add(added);
              scheduleFlush();
            } else if (added instanceof HTMLElement) {
              added.querySelectorAll("img").forEach((img) => dirtyImages.add(img));
              if (added.style && added.style.backgroundImage) {
                dirtyImages.add(added);
              }
              scheduleFlush();
            }
          }
        }
      }
    });

    observer.observe(document.documentElement || document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["src", "srcset", "style"]
    });

    // Listen for YouTube SPA navigation events
    window.addEventListener("yt-navigate-finish", () => {
      scanAllThumbnails(document);
    });
    window.addEventListener("yt-page-data-updated", () => {
      scanAllThumbnails(document);
    });
  }

  /**
   * Initialize extension content script
   */
  function init() {
    // Load persisted settings from chrome.storage.local
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(DEFAULT_SETTINGS, (stored) => {
        state = { ...DEFAULT_SETTINGS, ...(stored || {}) };
        ensureFloatingWidget();
        scanAllThumbnails(document);
      });

      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "local") return;
        // Ignore storage echoes triggered by our own applyAndSaveState within the last 500ms
        if (Date.now() - lastLocalChangeTime < 500) return;
        let changed = false;
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
          if (changes[key] !== undefined && state[key] !== changes[key].newValue) {
            state[key] = changes[key].newValue;
            changed = true;
          }
        }
        if (changed) {
          document.querySelectorAll("[data-yt-halfway-override]").forEach((el) => {
            delete el.dataset.ytHalfwayOverride;
          });
          ensureFloatingWidget();
          scanAllThumbnails(document);
        }
      });
    } else {
      ensureFloatingWidget();
      scanAllThumbnails(document);
    }

    // Listen for direct messages from popup or background service worker
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message !== "object") return false;

        if (message.type === "YT_HALFWAY_STATE_CHANGED" && message.settings) {
          if (Date.now() - lastLocalChangeTime < 500) {
            sendResponse({ ok: true, swappedCount });
            return false;
          }
          const prevEnabled = state.enabled;
          const prevFrame = state.frameIndex;
          state = { ...state, ...message.settings };
          if (state.enabled !== prevEnabled || state.frameIndex !== prevFrame) {
            document.querySelectorAll("[data-yt-halfway-override]").forEach((el) => {
              delete el.dataset.ytHalfwayOverride;
            });
          }
          ensureFloatingWidget();
          scanAllThumbnails(document);
          sendResponse({ ok: true, swappedCount });
          return false;
        }

        if (message.type === "GET_PAGE_STATS") {
          const totalThumbs = document.querySelectorAll("img[data-yt-halfway-original-src], [data-yt-halfway-original-bg]").length;
          sendResponse({
            ok: true,
            swappedCount,
            totalThumbs,
            state
          });
          return false;
        }

        return false;
      });
    }

    startObserver();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
