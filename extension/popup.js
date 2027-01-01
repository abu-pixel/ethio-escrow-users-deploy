const STORAGE_KEY = 'ethioEscrowAppUrl';

function normalizeUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

async function readDefaultConfigUrl() {
  try {
    const res = await fetch(chrome.runtime.getURL('config.json'));
    if (!res.ok) return '';
    const data = await res.json();
    return normalizeUrl(data?.appUrl || '');
  } catch {
    return '';
  }
}

async function getSavedUrl() {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORAGE_KEY], async (result) => {
      const saved = normalizeUrl(result?.[STORAGE_KEY] || '');
      if (saved) return resolve(saved);
      const fallback = await readDefaultConfigUrl();
      resolve(fallback);
    });
  });
}

function setStatus(text, isError) {
  const el = document.getElementById('statusMsg');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('error', Boolean(isError));
}

function openTargetWindow(baseUrl, tab) {
  const url = tab ? `${baseUrl}/?tab=${encodeURIComponent(tab)}` : `${baseUrl}/`;
  chrome.windows.create({
    url,
    type: 'popup',
    width: 1240,
    height: 820,
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const input = document.getElementById('appUrlInput');
  const saveBtn = document.getElementById('saveUrlBtn');
  const openBtn = document.getElementById('openWindowBtn');
  const sideBtn = document.getElementById('openSidePanelBtn');
  const tabButtons = document.querySelectorAll('[data-tab]');

  let activeUrl = await getSavedUrl();
  if (input && activeUrl) {
    input.value = activeUrl;
  }

  const ensureUrl = () => {
    const typed = input ? normalizeUrl(input.value) : '';
    const url = typed || activeUrl;
    if (!url) {
      setStatus('Enter your Ethio-Escrow URL (starting with https://) first.', true);
      input?.focus();
      return '';
    }
    return url;
  };

  if (saveBtn) {
    saveBtn.addEventListener('click', () => {
      const next = input ? normalizeUrl(input.value) : '';
      if (!next) {
        setStatus('Please enter a valid http:// or https:// address.', true);
        return;
      }
      activeUrl = next;
      chrome.storage.local.set({ [STORAGE_KEY]: next }, () => {
        setStatus('Saved! Ready to launch.', false);
      });
    });
  }

  if (openBtn) {
    openBtn.addEventListener('click', () => {
      const url = ensureUrl();
      if (!url) return;
      openTargetWindow(url);
    });
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = ensureUrl();
      if (!url) return;
      const tab = btn.getAttribute('data-tab') || '';
      openTargetWindow(url, tab);
    });
  });

  if (sideBtn) {
    if (!(chrome.sidePanel && chrome.sidePanel.open)) {
      sideBtn.style.display = 'none';
    } else {
      sideBtn.addEventListener('click', () => {
        chrome.windows.getCurrent((win) => {
          if (win && typeof win.id === 'number') {
            chrome.sidePanel.open({ windowId: win.id }).catch(() => {
              setStatus('Open the side panel from your browser toolbar menu.', false);
            });
          }
        });
      });
    }
  }
});
