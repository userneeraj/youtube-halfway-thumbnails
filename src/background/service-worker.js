/**
 * Background Service Worker for YouTube Halfway Thumbnails.
 * Manages state persistence, toolbar badge updates, keyboard shortcuts,
 * and cross-tab synchronization.
 */

const DEFAULT_SETTINGS = {
  enabled: true,         // true = show video frame (halfway by default), false = original uploaded thumbnail
  frameIndex: 2,         // 1 = 25% (start), 2 = 50% (halfway), 3 = 75% (end)
  showFloatingToggle: true,
  showCardPeekButton: true
};

const FRAME_LABELS = {
  1: "25%",
  2: "50%",
  3: "75%"
};

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function updateBadge(settings) {
  const { enabled, frameIndex } = settings;
  const text = enabled ? (FRAME_LABELS[frameIndex] || "50%") : "ORIG";
  const bgColor = enabled ? "#ef4444" : "#4b5563";

  try {
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color: bgColor });
    if (chrome.action.setBadgeTextColor) {
      await chrome.action.setBadgeTextColor({ color: "#ffffff" });
    }
    const modeDesc = enabled
      ? `Showing ${FRAME_LABELS[frameIndex] || "50%"} Video Frame (Click or Alt+H to toggle)`
      : "Showing Original Uploaded Thumbnails (Click or Alt+H to toggle)";
    await chrome.action.setTitle({ title: `YouTube Halfway Thumbnails — ${modeDesc}` });
  } catch (err) {
    console.warn("[YT-Halfway] Could not update badge:", err);
  }
}

async function broadcastToTabs(message) {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.id) continue;
      chrome.tabs.sendMessage(tab.id, message).catch(() => {
        // Content script not injected in this tab; safe to ignore
      });
    }
  } catch (err) {
    console.warn("[YT-Halfway] Error broadcasting to tabs:", err);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await getSettings();
  await chrome.storage.local.set(settings);
  await updateBadge(settings);
});

chrome.runtime.onStartup.addListener(async () => {
  const settings = await getSettings();
  await updateBadge(settings);
});

chrome.storage.onChanged.addListener(async (changes, areaName) => {
  if (areaName !== "local") return;
  const settings = await getSettings();
  await updateBadge(settings);
  await broadcastToTabs({
    type: "YT_HALFWAY_STATE_CHANGED",
    settings
  });
});

chrome.commands.onCommand.addListener(async (command) => {
  const settings = await getSettings();
  if (command === "toggle-thumbnails") {
    const next = { ...settings, enabled: !settings.enabled };
    await chrome.storage.local.set(next);
  } else if (command === "cycle-frame-index") {
    const nextFrame = settings.frameIndex === 2 ? 3 : settings.frameIndex === 3 ? 1 : 2;
    const next = { ...settings, enabled: true, frameIndex: nextFrame };
    await chrome.storage.local.set(next);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "GET_STATE") {
    getSettings().then((settings) => {
      sendResponse({ ok: true, settings });
    });
    return true;
  }

  if (message.type === "SET_STATE") {
    getSettings().then(async (current) => {
      const updated = { ...current, ...(message.patch || {}) };
      await chrome.storage.local.set(updated);
      await updateBadge(updated);
      sendResponse({ ok: true, settings: updated });
    });
    return true;
  }

  if (message.type === "TOGGLE_ENABLED") {
    getSettings().then(async (current) => {
      const updated = { ...current, enabled: !current.enabled };
      await chrome.storage.local.set(updated);
      await updateBadge(updated);
      sendResponse({ ok: true, settings: updated });
    });
    return true;
  }

  return false;
});
