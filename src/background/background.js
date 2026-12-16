/**
 * Opens the reader in a new tab. Each toolbar click creates an independent
 * viewer instance with its own opened files/folder.
 */
const VIEWER_URL = chrome.runtime.getURL('viewer.html');

async function openViewer() {
  await chrome.tabs.create({ url: VIEWER_URL });
}

chrome.action.onClicked.addListener(() => {
  openViewer().catch((error) => console.error('Failed to open viewer', error));
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') {
    chrome.tabs.create({ url: VIEWER_URL }).catch(() => {});
  }
});
