// argon's page script. Loaded into every page as it starts (so Ctrl+T opens the palette instantly), injected into
// pages that were open before argon was installed, and run by argon's own new tab page. It watches for your
// shortcut and puts argon's palette over the page. The palette itself runs in argon's own page inside a frame
// (palette.html), which this page can't look into: what you type there never reaches it.
(() => {
  const focused = document.hasFocus(); // before an old copy's palette, if open, goes away and takes focus with it
  const old = window.__argon;
  if (old) {
    if (old.alive()) return old.toggle();
    old.destroy(); // a copy left over from before argon was reloaded can't reach argon anymore
  }
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const send = (msg) => new Promise((resolve) => {
    if (!alive()) return resolve(null);
    try {
      chrome.runtime.sendMessage(msg, (r) => {
        void chrome.runtime.lastError;
        resolve(r ?? null);
      });
    } catch { resolve(null); }
  });

  // The panel's frosted glass: drawn here, behind the frame, because a frame can't blur the page under it.
  const CSS = `
:host { all: initial; }
.glass {
  position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%);
  width: min(680px, calc(100vw - 32px)); height: min(367px, calc(100vh - 32px)); border-radius: 16px;
  backdrop-filter: blur(36px) saturate(1.8); -webkit-backdrop-filter: blur(36px) saturate(1.8);
}
iframe { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; margin: 0; padding: 0; background: transparent;
  /* Stated outright, and the same in the frame: if a page's own color scheme (say, a dark-only site) left the frame and
     its page disagreeing, the browser would paint the frame solid and hide the page behind it. */
  color-scheme: light dark; }
/* After a copy: a small note at the bottom of the page, gone by itself. */
.toast { display: none; position: fixed; left: 50%; bottom: 40px; transform: translateX(-50%);
  padding: 9px 16px; border-radius: 10px; background: rgba(250, 250, 251, 0.84); color: #1d1d1f;
  box-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.12), 0 24px 70px -12px rgba(0, 0, 0, 0.35), 0 10px 24px -10px rgba(0, 0, 0, 0.18);
  backdrop-filter: blur(36px) saturate(1.8); -webkit-backdrop-filter: blur(36px) saturate(1.8);
  font: 500 13px/1.35 system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", Roboto, sans-serif; white-space: nowrap;
  -webkit-font-smoothing: antialiased; }
@media (prefers-color-scheme: dark) {
  .toast { background: rgba(30, 31, 34, 0.8); color: #f2f2f4;
    box-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.13), 0 28px 80px -12px rgba(0, 0, 0, 0.7), 0 12px 28px -10px rgba(0, 0, 0, 0.5); }
}
.root.toasting .glass, .root.toasting iframe { display: none; }
.root.toasting .toast { display: block; }
`;

  // ---------- DOM ----------

  // A plain element, not a custom one: a page that defined the custom element first could reach into its shadow root.
  const host = document.createElement('div');
  host.setAttribute('data-argon', '');
  // Pages can't restyle the host: inline !important wins over anything a page's stylesheet says.
  host.setAttribute('style', [
    'all: initial', 'position: fixed', 'inset: 0', 'width: 100vw', 'height: 100vh', 'max-width: none', 'max-height: none',
    'margin: 0', 'padding: 0', 'border: 0', 'background: transparent', 'overflow: visible', 'z-index: 2147483647',
    'display: none', 'opacity: 1', 'visibility: visible', 'transform: none', 'filter: none', 'pointer-events: auto',
    'color-scheme: normal', 'contain: none'
  ].map((d) => d + ' !important').join(';'));
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = document.createElement('style');
  sheet.textContent = CSS;
  const root = document.createElement('div');
  root.className = 'root';
  root.innerHTML = '<div class="glass"></div><div class="toast" role="status"></div>';
  shadow.append(sheet, root);
  const toastEl = root.querySelector('.toast');
  let toastTimer = 0;

  // The frame is made each time you open the palette, and removed when it closes. Its address carries a one-off
  // code, new for each frame: only the frame with the current code is let in (see onConnect).
  let code = null;
  let frame = null;
  let port = null;      // to the palette in the frame, once it said hello
  let pending = null;   // an open waiting for the frame to be ready
  function makeFrame() {
    if (frame) return;
    code = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    frame = document.createElement('iframe');
    frame.allow = 'clipboard-write';
    frame.src = chrome.runtime.getURL('src/palette.html') + '#n=' + code;
    root.append(frame);
  }
  let dropTimer = 0;
  function dropFrame() {
    clearTimeout(dropTimer);
    try { port?.disconnect(); } catch { /* already gone */ }
    port = null;
    code = null;
    frame?.remove();
    frame = null;
  }
  const tell = (msg) => { try { port?.postMessage(msg); return !!port; } catch { return false; } };

  function onConnect(p) {
    if (p.name !== 'argon-palette') return;
    p.onMessage.addListener((msg) => {
      if (msg?.type === 'hello') {
        if (!code || msg.code !== code || port) return p.disconnect();
        port = p;
        if (pending) deliver();
      } else if (p === port) onFrameMessage(msg);
    });
    p.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (p !== port) return;
      // The frame is gone (argon was reloaded, or the page threw it away): make a new one next time.
      dropFrame();
      if (isOpen) close(false);
    });
  }

  // ---------- Open / close ----------

  let isOpen = false;
  let lastFocus = null;
  let closedBy = null;  // the key (its code) whose press closed the palette, until it's let go

  function attach() {
    if (!host.isConnected) (document.documentElement || document).appendChild(host);
    if (frame && !frame.isConnected) root.append(frame);
  }

  function open() {
    if (isOpen) return;
    isOpen = true;
    hide(); // a note from the last copy goes away
    lastFocus = document.activeElement;
    attach();
    host.style.setProperty('display', 'block', 'important');
    // The top layer puts the palette above everything, even fullscreen videos and the page's own dialogs.
    try { host.popover = 'manual'; host.showPopover(); } catch { /* still on top via z-index */ }
    // Anything you already typed after the shortcut carries over into the field.
    const seed = performance.now() - modDownAt < 1500 ? early.join('') : '';
    early = [];
    pending = { seed, video: !!document.querySelector('video') };
    if (port || frame) dropFrame(); // the last one, if still on its way out
    makeFrame();
    if (port) deliver();
  }

  function deliver() {
    const { seed, video } = pending;
    pending = null;
    focusFrame();
    tell({ type: 'open', seed, video });
  }

  function focusFrame() {
    try { frame.focus({ preventScroll: true }); frame.contentWindow.focus(); } catch { /* not there yet */ }
  }

  // `note`: a short message (like "Link copied") left on screen for a moment after the palette closes.
  function close(navigating, note) {
    if (!isOpen) return;
    isOpen = false;
    closedBy = null;
    pending = null;
    // The page takes the keyboard back first: removing the frame that has it would leave nothing focused, and the
    // next Ctrl+T would go unheard. Then focus goes back where you were, unless you're leaving for another page.
    try { window.focus(); } catch { /* fine */ }
    if (!navigating && lastFocus?.isConnected && lastFocus !== document.body) {
      try { lastFocus.focus({ preventScroll: true }); } catch { /* fine */ }
    }
    lastFocus = null;
    // The frame goes away until next time: a page that still holds one can't go into the back/forward cache. A
    // moment from now, not while it's still handling the key press that closed it.
    clearTimeout(dropTimer);
    dropTimer = setTimeout(dropFrame, 50);
    if (note) {
      root.classList.add('toasting');
      toastEl.textContent = note;
      host.style.setProperty('pointer-events', 'none', 'important'); // the page stays clickable underneath
      clearTimeout(toastTimer);
      toastTimer = setTimeout(hide, 1400);
    } else hide();
  }

  function hide() {
    clearTimeout(toastTimer);
    root.classList.remove('toasting');
    host.style.setProperty('pointer-events', 'auto', 'important');
    if (isOpen) return;
    try { host.hidePopover(); } catch { /* not a popover */ }
    host.style.setProperty('display', 'none', 'important');
  }

  // Returns false when the page doesn't have keyboard focus (you pressed Ctrl+T in the address bar): no page can
  // take focus from the browser's toolbar, so the address bar keeps it.
  function toggle(hadFocus = false) {
    lastToggle = performance.now();
    if (isOpen) { close(false); return true; }
    if (!hadFocus && !document.hasFocus()) return false;
    open();
    return true;
  }

  // ---------- From the palette ----------

  function onFrameMessage(msg) {
    if (msg.type === 'close') {
      close(!!msg.navigating, msg.note);
      closedBy = msg.key || null;
      // Leaving in this tab: the frame goes first, or the page can't go into the back/forward cache.
      if (msg.then) { dropFrame(); send(msg.then); }
    }
    else if (msg.type === 'pip') pip();
  }

  // Picture-in-picture for the biggest video on the page, playing ones first.
  function pip() {
    if (document.pictureInPictureElement) return void document.exitPictureInPicture().catch(() => {});
    const videos = [...document.querySelectorAll('video')].sort((a, b) =>
      (b.paused ? 0 : 1) - (a.paused ? 0 : 1) || b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
    const v = videos[0];
    if (v) {
      v.disablePictureInPicture = false;
      v.requestPictureInPicture().catch(() => {});
    }
  }

  // ---------- Opening before the background is awake ----------

  // The browser swallows your shortcut's key press, but letting go of the key still reaches the page. A key let
  // go that the page never saw go down, while its modifier was held, means the shortcut was just used: open right
  // away instead of waiting for argon's background worker, which may first have to wake up.
  let shortcut = null;      // e.g. { mod: 'Control', code: 'KeyT' }
  let modDownAt = -1e9;     // when the shortcut's modifier last went down
  let armed = false;        // the modifier went down and the shortcut's key hasn't been seen
  let pressed = new Set();  // keys the page saw go down since then
  let early = [];           // letters typed after the shortcut, before the palette appeared
  let lastToggle = -1e9;
  let selfOpened = -1e9;

  const MODS = { Ctrl: 'Control', MacCtrl: 'Control', Alt: 'Alt', Shift: 'Shift', Command: 'Meta' };
  function parseShortcut(s) {
    const parts = (s || '').split('+');
    const key = parts[parts.length - 1];
    const code = /^[A-Z]$/.test(key) ? 'Key' + key : /^[0-9]$/.test(key) ? 'Digit' + key
      : { Comma: 'Comma', Period: 'Period', Space: 'Space' }[key];
    return parts.length > 1 && MODS[parts[0]] && code ? { mod: MODS[parts[0]], code } : null;
  }

  function watchShortcut(e) {
    if (!shortcut || !e.isTrusted) return;
    const now = performance.now();
    if (e.type === 'keydown') {
      if (e.key === shortcut.mod) {
        if (!e.repeat) { modDownAt = now; armed = true; pressed = new Set(); early = []; }
      } else {
        pressed.add(e.code);
        // Letters typed straight after the shortcut (the modifier already let go) are meant for the palette.
        if (!isOpen && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && now - modDownAt < 1500) early.push(e.key);
      }
    } else if (e.type === 'keyup' && e.code === shortcut.code && armed && !pressed.has(e.code) && now - modDownAt < 1500) {
      armed = false;
      if (!isOpen && now - lastToggle > 700 && document.hasFocus()) {
        selfOpened = now;
        lastToggle = now;
        open();
      }
    }
  }

  // ---------- Keyboard ----------

  // While the palette is open the keyboard belongs to its frame, and keys typed there never reach this page. A key
  // that does arrive here came while the frame was still getting the keyboard (or the page pulled focus away):
  // it's meant for the palette, so it goes there instead of to the page. Registered on the window before the page's
  // own listeners (argon loads as the page starts), so the page never sees these either.
  function onKey(e) {
    watchShortcut(e);
    if (!isOpen) {
      // The rest of the key press that closed the palette (Enter's keypress, its repeats while held, its release)
      // lands here once the frame is gone. It was meant for the palette: don't let it press a link or button on
      // the page. A new press, of that key or any other, is the page's again.
      if (!closedBy || !e.isTrusted) return;
      if (e.type === 'keydown' && !e.repeat) { closedBy = null; return; }
      if (e.code !== closedBy) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === 'keyup') closedBy = null;
      return;
    }
    e.stopImmediatePropagation();
    if (!e.isTrusted || e.type !== 'keydown' || e.isComposing) return; // keys the page made up don't count
    if (e.key === 'Escape') { e.preventDefault(); close(false); closedBy = e.code; return; }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (pending) pending.seed += e.key;
      else tell({ type: 'keys', text: e.key });
    }
    if (port && !pending) { focusFrame(); tell({ type: 'focus' }); }
  }

  // ---------- Wiring ----------

  for (const type of ['keydown', 'keyup', 'keypress']) addEventListener(type, onKey, true);
  // The page pulled focus away from the palette: give it back.
  function onFocusIn(e) {
    if (isOpen && port && !pending && e.target !== host) requestAnimationFrame(() => { if (isOpen) { focusFrame(); tell({ type: 'focus' }); } });
  }
  addEventListener('focusin', onFocusIn, true);

  function onMessage(msg, _sender, reply) {
    if (msg?.type !== 'toggle') return;
    // Already opened when the shortcut's key was let go: this is the same Ctrl+T arriving late.
    if (performance.now() - selfOpened < 1000) {
      selfOpened = -1e9;
      return void reply('ok');
    }
    reply(toggle() ? 'ok' : 'nofocus');
  }
  chrome.runtime.onMessage.addListener(onMessage);
  chrome.runtime.onConnect.addListener(onConnect);

  // Which shortcut to watch for (argon's background keeps it in storage).
  function onStorage(changes, area) {
    if (area === 'local' && changes.shortcut) shortcut = parseShortcut(changes.shortcut.newValue);
  }
  try {
    chrome.storage.local.get('shortcut', (r) => { void chrome.runtime.lastError; shortcut = parseShortcut(r?.shortcut); });
    chrome.storage.onChanged.addListener(onStorage);
  } catch { /* disconnected */ }

  // Keep argon's background awake while you're using this tab, so Ctrl+T never waits on it starting up.
  // Only the tab you're looking at does this: one tiny message every 20 seconds.
  function ping() {
    if (document.visibilityState === 'visible' && document.hasFocus()) send({ type: 'ping' });
  }
  const pinger = setInterval(ping, 20e3);
  addEventListener('focus', ping);
  ping();

  // Going back to a page from the back/forward cache shouldn't bring the palette back with it.
  function onPageHide() { close(true); dropFrame(); }
  addEventListener('pagehide', onPageHide);

  function destroy() {
    onPageHide();
    removeEventListener('pagehide', onPageHide);
    for (const type of ['keydown', 'keyup', 'keypress']) removeEventListener(type, onKey, true);
    removeEventListener('focusin', onFocusIn, true);
    clearInterval(pinger);
    removeEventListener('focus', ping);
    try {
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.runtime.onConnect.removeListener(onConnect);
      chrome.storage.onChanged.removeListener(onStorage);
    } catch { /* disconnected */ }
    host.remove();
  }

  window.__argon = { alive, destroy, toggle };
  // A palette left by argon before it was reloaded (that copy can't be reached to clean up after itself). Only
  // argon's own hosts, recognized by their closed shadow root, never an element of the page's.
  document.querySelectorAll?.('div[data-argon]').forEach((el) => {
    // Closed (the page can't see it), and with argon's glass inside.
    if (el !== host && !el.shadowRoot && chrome.dom?.openOrClosedShadowRoot(el)?.querySelector('.root > .glass')) el.remove();
  });

  // argon's new tab, opened by Ctrl+T in place of a blank tab the keyboard couldn't reach: open right away.
  if (location.protocol === 'chrome-extension:' && location.hash === '#palette') {
    history.replaceState(null, '', location.pathname);
    open();
    return true;
  }
  // Loaded with the page (as it starts loading): wait for Ctrl+T. Injected later by Ctrl+T itself, on a page
  // that was open before argon was installed: open right away, in the same step.
  return document.readyState === 'loading' ? true : toggle(focused);
})();
