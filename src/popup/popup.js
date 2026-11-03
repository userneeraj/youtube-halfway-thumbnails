/**
 * Popup script for YouTube Halfway Thumbnails
 */

const DEFAULT_SETTINGS = {
  enabled: true,
  frameIndex: 2,
  showFloatingToggle: true,
  showCardPeekButton: true
};

const FRAME_DESCRIPTIONS = {
  1: { pct: "25%", title: "Early Video Frame (25%)", desc: "Showing auto-captured frame from 25% into the video" },
  2: { pct: "50%", title: "Halfway Video Frame (50%)", desc: "Showing actual frame from halfway through the video" },
  3: { pct: "75%", title: "Late Video Frame (75%)", desc: "Showing auto-captured frame from 75% into the video" }
};

const toggleEnabled = document.getElementById("toggle-enabled");
const btnModeOriginal = document.getElementById("btn-mode-original");
const btnModeHalfway = document.getElementById("btn-mode-halfway");
const pillPct = document.getElementById("pill-pct");
const statusBadge = document.getElementById("status-badge");
const modeTitle = document.getElementById("mode-title");
const modeDesc = document.getElementById("mode-desc");
const frameButtons = Array.from(document.querySelectorAll(".frame-option"));
const toggleFloating = document.getElementById("toggle-floating");
const toggleCardPeek = document.getElementById("toggle-card-peek");
const statsLine = document.getElementById("stats-line");

let currentSettings = { ...DEFAULT_SETTINGS };

function renderSettings(settings) {
  currentSettings = { ...DEFAULT_SETTINGS, ...settings };
  const { enabled, frameIndex, showFloatingToggle, showCardPeekButton } = currentSettings;
  const info = FRAME_DESCRIPTIONS[frameIndex] || FRAME_DESCRIPTIONS[2];

  toggleEnabled.checked = Boolean(enabled);
  toggleFloating.checked = Boolean(showFloatingToggle);
  toggleCardPeek.checked = Boolean(showCardPeekButton);
  pillPct.textContent = info.pct;

  if (enabled) {
    statusBadge.textContent = `${info.pct} FRAME`;
    statusBadge.classList.remove("is-off");
    modeTitle.textContent = info.title;
    modeDesc.textContent = info.desc;
    btnModeHalfway.classList.add("is-selected");
    btnModeOriginal.classList.remove("is-selected");
  } else {
    statusBadge.textContent = "ORIGINAL";
    statusBadge.classList.add("is-off");
    modeTitle.textContent = "User-Uploaded Thumbnails";
    modeDesc.textContent = "Showing default creator-uploaded custom thumbnails";
    btnModeOriginal.classList.add("is-selected");
    btnModeHalfway.classList.remove("is-selected");
  }

  frameButtons.forEach((btn) => {
    const idx = Number(btn.getAttribute("data-frame"));
    btn.classList.toggle("is-active", idx === frameIndex);
  });
}

async function updateState(patch) {
  const next = { ...currentSettings, ...patch };
  renderSettings(next);
  await chrome.storage.local.set(patch);
  refreshActiveTabStats();
}

async function refreshActiveTabStats() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return;
    chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_STATS" }, (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) {
        statsLine.textContent = "Open YouTube to swap thumbnails";
        return;
      }
      if (res.state && res.state.enabled) {
        statsLine.textContent = `${res.swappedCount} thumbnail(s) showing ${FRAME_DESCRIPTIONS[res.state.frameIndex]?.pct || "50%"} frame`;
      } else {
        statsLine.textContent = `Showing original thumbnails (${res.totalThumbs} on page)`;
      }
    });
  } catch (_err) {
    statsLine.textContent = "Ready on YouTube";
  }
}

toggleEnabled.addEventListener("change", () => {
  updateState({ enabled: toggleEnabled.checked });
});

btnModeOriginal.addEventListener("click", () => {
  updateState({ enabled: false });
});

btnModeHalfway.addEventListener("click", () => {
  updateState({ enabled: true });
});

frameButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const idx = Number(btn.getAttribute("data-frame")) || 2;
    updateState({ enabled: true, frameIndex: idx });
  });
});

toggleFloating.addEventListener("change", () => {
  updateState({ showFloatingToggle: toggleFloating.checked });
});

toggleCardPeek.addEventListener("change", () => {
  updateState({ showCardPeekButton: toggleCardPeek.checked });
});

chrome.storage.local.get(DEFAULT_SETTINGS, (stored) => {
  renderSettings(stored);
  refreshActiveTabStats();
});

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === "local") {
    chrome.storage.local.get(DEFAULT_SETTINGS, (stored) => {
      renderSettings(stored);
      refreshActiveTabStats();
    });
  }
});
