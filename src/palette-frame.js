// argon's command palette. It runs in argon's own page, inside a frame that argon's page script (palette.js) puts
// over the page you're on. The page can't look into this frame, so it never sees what you type here.
(() => {
  // ">" or "-" starts command mode (but "-5*2" is still math).
  const COMMAND_MODE = /^(>|-(?![\d.(]))/;

  // Only the frame argon's page script made for this tab (its address carries a one-off code) gets to work. Any
  // other copy, say one a page embedded on its own, stays empty and inert.
  const code = new URLSearchParams(location.hash.slice(1)).get('n');
  let tabId = null;
  let port = null;   // to argon's page script in this tab
  const tell = (msg) => { try { port?.postMessage(msg); } catch { /* the page went away */ } };

  const send = (msg) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ ...msg, tabId }, (r) => {
        void chrome.runtime.lastError;
        resolve(r ?? null);
      });
    } catch { resolve(null); }
  });

  const svg = (body) => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const ICON = {
    search: svg('<circle cx="8.75" cy="8.75" r="5.25"/><path d="m12.75 12.75 3.75 3.75"/>'),
    history: svg('<path d="M3.5 10a6.5 6.5 0 1 0 1.9-4.6"/><path d="M3.5 3.75V6.5h2.75"/><path d="M10 6.75V10l2.25 1.5"/>'),
    globe: svg('<circle cx="10" cy="10" r="6.75"/><path d="M3.25 10h13.5M10 3.25c2.1 2.3 2.1 11.2 0 13.5M10 3.25c-2.1 2.3-2.1 11.2 0 13.5"/>'),
    answer: svg('<rect x="4.25" y="3.25" width="11.5" height="13.5" rx="2.25"/><path d="M7 6.5h6M7.25 10h.01M10 10h.01M12.75 10h.01M7.25 13h.01M10 13h.01M12.75 13h.01"/>'),
    enter: svg('<path d="M15.5 4.5v5.25a2 2 0 0 1-2 2H5"/><path d="m7.75 8.5-3 3.25 3 3.25"/>'),
    // Commands
    command: svg('<path d="m6 6.5 3.5 3.5L6 13.5M11 14h4"/>'),
    pin: svg('<path d="M12 3.5 16.5 8M13 4.5 9.5 8l-3.5.5 5.5 5.5.5-3.5L15.5 7M8.25 11.75 4 16"/>'),
    duplicate: svg('<rect x="3.5" y="6" width="9.5" height="10.5" rx="2"/><path d="M7 3.5h7.5a2 2 0 0 1 2 2V13"/>'),
    sound: svg('<path d="M4 8v4h3l4 3.5v-11L7 8H4z"/><path d="M14 7.5a3.5 3.5 0 0 1 0 5M15.75 5.5a6 6 0 0 1 0 9"/>'),
    reload: svg('<path d="M15.75 10a5.75 5.75 0 1 1-1.7-4.1"/><path d="M14.5 3v3.5H11"/>'),
    close: svg('<path d="m5.5 5.5 9 9M14.5 5.5l-9 9"/>'),
    copy: svg('<path d="M8.5 11.5 11.5 8.5M7 9.5 5.5 11a2.5 2.5 0 0 0 3.5 3.5l1.5-1.5M13 10.5 14.5 9A2.5 2.5 0 0 0 11 5.5L9.5 7"/>'),
    pip: svg('<rect x="3" y="4.5" width="14" height="11" rx="2"/><rect x="10" y="10" width="5" height="3.5" rx="1"/>'),
    window: svg('<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M3 7.5h14"/>'),
    restore: svg('<path d="M4.25 10a5.75 5.75 0 1 0 1.7-4.1"/><path d="M5.5 3v3.5H9"/>'),
    sleep: svg('<path d="M15.5 12.25A6.25 6.25 0 0 1 7.75 4.5a6.25 6.25 0 1 0 7.75 7.75z"/>'),
    zoom: svg('<circle cx="8.75" cy="8.75" r="5.25"/><path d="m12.75 12.75 3.75 3.75M6.75 8.75h4M8.75 6.75v4"/>'),
    incognito: svg('<path d="M3 10h14M5.5 10l1.5-5.5h6L14.5 10"/><circle cx="6.75" cy="13.5" r="2"/><circle cx="13.25" cy="13.5" r="2"/><path d="M8.75 13.5h2.5"/>'),
    download: svg('<path d="M10 3.5v9M6.25 8.75 10 12.5l3.75-3.75M4 16h12"/>'),
    puzzle: svg('<path d="M8 4.5a1.75 1.75 0 0 1 3.5 0V6H15v3.5h-1.5a1.75 1.75 0 0 0 0 3.5H15v3.5H4.5V13H6a1.75 1.75 0 0 0 0-3.5H4.5V6H8z"/>'),
    keyboard: svg('<rect x="2.75" y="5" width="14.5" height="10" rx="2"/><path d="M6 8.25h.01M9 8.25h.01M12 8.25h.01M14.25 8.25h.01M6.5 11.75h7"/>'),
    gear: svg('<circle cx="10" cy="10" r="2.5"/><path d="M10 3v2M10 15v2M3 10h2M15 10h2M5.05 5.05l1.4 1.4M13.55 13.55l1.4 1.4M5.05 14.95l1.4-1.4M13.55 6.45l1.4-1.4"/>')
  };
  const MAX_ROWS = 7; // the palette is exactly this many rows tall
  const ACTION = { google: 'Search Google', suggest: 'Search', history: 'Search', page: 'Open', url: 'Open', answer: 'Search Google', tab: 'Switch to Tab', command: 'Run' };


  // ---------- DOM ----------

  const root = document.querySelector('.root');
  const input = root.querySelector('input');
  const list = root.querySelector('.list');
  const backdrop = root.querySelector('.backdrop');

  // ---------- State ----------

  let isOpen = false;
  let typed = '';        // what you typed (the field can also show an autofill or a suggestion you Tabbed to)
  let rows = [];         // what's listed
  let rowsFor = null;    // the text `rows` were made for
  let local = [];        // history rows + Google row for `typed`
  let remote = [];       // Google suggestions for `typed`
  let sel = 0;
  let seq = 0;
  let allowFill = true;  // no autofill right after you delete
  let hasVideo = false;  // the page has a video (for picture-in-picture)

  const faviconUrl = (url) => chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`);

  // ---------- Rendering ----------

  // Bold the parts of the title that match what you typed.
  function highlight(el, text, kind) {
    const terms = typed.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!terms.length || kind === 'answer') return void (el.textContent = text);
    const lower = text.toLowerCase();
    // Search suggestions read like Google's: what you typed stays plain, the rest is bold.
    if (kind === 'suggest' || kind === 'history') {
      const t = typed.trim().toLowerCase();
      if (lower.startsWith(t) && text.length > t.length) {
        el.append(text.slice(0, t.length), Object.assign(document.createElement('b'), { textContent: text.slice(t.length) }));
        return;
      }
      return void (el.textContent = text);
    }
    if (kind === 'google') return void (el.textContent = text);
    const marks = new Array(text.length).fill(false);
    for (const term of terms) {
      for (let i = lower.indexOf(term); i >= 0; i = lower.indexOf(term, i + 1)) {
        if (i === 0 || /[\s\W_]/.test(lower[i - 1])) { marks.fill(true, i, i + term.length); break; }
      }
    }
    let i = 0;
    while (i < text.length) {
      let j = i;
      while (j < text.length && marks[j] === marks[i]) j++;
      const part = text.slice(i, j);
      el.append(marks[i] ? Object.assign(document.createElement('b'), { textContent: part }) : part);
      i = j;
    }
  }

  function iconFor(r) {
    const box = document.createElement('span');
    box.className = 'icon';
    const glyph = r.kind === 'google' || r.kind === 'suggest' ? ICON.search
      : r.kind === 'history' ? ICON.history : r.kind === 'answer' ? ICON.answer
      : r.kind === 'command' ? ICON[r.icon] || ICON.command : null;
    if (glyph) box.innerHTML = glyph;
    else {
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.src = faviconUrl(r.icon || r.url);
      img.onerror = () => { box.innerHTML = ICON.globe; };
      box.append(img);
    }
    return box;
  }

  function render() {
    const frag = document.createDocumentFragment();
    rows.forEach((r, i) => {
      const li = document.createElement('li');
      li.className = `row kind-${r.kind}` + (i === sel ? ' sel' : '');
      li.setAttribute('role', 'option');
      li.id = 'argon-row-' + i;
      const text = document.createElement('span');
      text.className = 'text';
      const title = document.createElement('span');
      title.className = 'title';
      highlight(title, r.title, r.kind);
      text.append(title);
      if (r.subtitle) text.append(Object.assign(document.createElement('span'), { className: 'sub', textContent: r.subtitle }));
      const action = document.createElement('span');
      action.className = 'action';
      action.innerHTML = ICON.enter;
      action.prepend(r.action || ACTION[r.kind] || 'Open');
      li.append(iconFor(r), text, action);
      if (r.kind === 'tab') li.append(Object.assign(document.createElement('span'), { className: 'badge', textContent: 'Tab' }));
      frag.append(li);
    });
    list.replaceChildren(frag);
    hoverIdx = -1;
    markSelected(false);
  }

  function markSelected(scroll = true) {
    const els = list.children;
    for (let i = 0; i < els.length; i++) els[i].classList.toggle('sel', i === sel);
    input.setAttribute('aria-activedescendant', rows[sel] ? 'argon-row-' + sel : '');
    if (scroll) els[sel]?.scrollIntoView({ block: 'nearest' });
  }

  // History first, then the Google search, then Google's suggestions (minus anything already listed).
  function merge() {
    // Picture-in-picture only where there's a video to float.
    const usable = local.filter((r) => r.id !== 'pip' || hasVideo);
    // Command mode lists every command; the list scrolls.
    if (COMMAND_MODE.test(typed.trim())) return usable;
    const seen = new Set(usable.map((r) => (r.kind === 'url' || r.kind === 'page' || r.kind === 'tab' ? 'u:' + r.url.replace(/\/$/, '')
      : r.kind === 'answer' ? 'a' : 's:' + r.title.toLowerCase())));
    const extra = remote.filter((r) => {
      const key = r.kind === 'url' ? 'u:' + r.url.replace(/\/$/, '') : r.kind === 'answer' ? 'a' : 's:' + r.title.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    // A calculator answer goes right under the Google search.
    const answer = extra.filter((r) => r.kind === 'answer');
    const rest = extra.filter((r) => r.kind !== 'answer');
    return [...usable, ...answer, ...rest].slice(0, MAX_ROWS);
  }

  function show(keepSel) {
    const prev = rows[sel];
    rows = merge();
    rowsFor = typed;
    if (keepSel && prev) {
      const i = rows.findIndex((r) => r.url === prev.url && r.kind === prev.kind);
      sel = i >= 0 ? i : 0;
    } else sel = 0;
    render();
  }

  // ---------- Searching ----------

  async function update() {
    const id = ++seq;
    const q = typed;
    remote = [];
    const suggestions = q.trim() ? send({ type: 'suggest', q }) : null;
    const result = await send({ type: 'query', q });
    if (id !== seq || !Array.isArray(result)) return;
    local = result;
    show(false);
    autofill();
    if (!suggestions) return;
    const more = await suggestions;
    if (id !== seq || !Array.isArray(more) || !more.length) return;
    remote = more;
    // Suggestions arrive a moment later: add them below without moving your selection.
    show(true);
  }

  // Complete the top row inline, selected, so typing on replaces it and Backspace removes it.
  function autofill() {
    const top = rows[0];
    if (!allowFill || sel !== 0 || !top?.complete || input.value !== typed) return;
    if (input.selectionStart !== typed.length || input.selectionEnd !== typed.length) return;
    if (!top.complete.toLowerCase().startsWith(typed.toLowerCase())) return;
    input.value = typed + top.complete.slice(typed.length);
    input.setSelectionRange(typed.length, input.value.length, 'backward');
  }

  // Show the selected row's text in the field, like Google does as you move through suggestions.
  function fillField() {
    const r = rows[sel];
    if (!r) return;
    if (sel === 0 && r.complete && rowsFor === typed) {
      input.value = typed + r.complete.slice(typed.length);
      input.setSelectionRange(typed.length, input.value.length, 'backward');
      return;
    }
    input.value = r.fill ?? typed;
    input.setSelectionRange(input.value.length, input.value.length);
  }

  function move(d) {
    if (!rows.length) return;
    sel = (sel + d + rows.length) % rows.length;
    markSelected();
    fillField();
  }

  function onInput(e) {
    if (!isOpen) return;
    typed = input.value;
    allowFill = !(e.inputType || '').startsWith('delete') && !e.isComposing;
    update();
  }

  // ---------- Opening ----------

  function modeFor(e) {
    if (e.shiftKey) return 'here';
    if (e.ctrlKey || e.metaKey || e.button === 1) return 'background';
    return 'new';
  }

  function go(e, row) {
    if (!isOpen) return; // a frame argon's page script didn't open (say, one a page embedded) does nothing
    if (row && rowsFor === typed && !e.altKey) {
      // The calculator's answer: copy it.
      if (row.kind === 'answer' && row.copy) {
        // Not the answer itself in the note: the note is shown in the page.
        const key = closingKey;
        return void copyText(row.copy).then(() => close(false, 'Answer copied', null, key));
      }
      if (row.kind === 'command') return runCommand(row);
    }
    const mode = modeFor(e);
    let msg;
    // Alt+Enter: search Google for exactly what you typed, whatever is selected.
    if (e.altKey && typed.trim()) msg = { type: 'open', url: 'https://www.google.com/search?q=' + encodeURIComponent(typed.trim()).replace(/%20/g, '+'), mode };
    else if (row && rowsFor === typed) msg = { type: 'open', row, mode };
    // Enter pressed before the results for the last letters came back: let argon rank what you typed.
    else if (typed.trim()) msg = { type: 'go', q: typed, mode };
    else return;
    // Leaving in this tab: the page script removes this frame first, then asks for it.
    if (mode === 'here') return close(true, null, { ...msg, tabId });
    send(msg);
    close(mode === 'new');
  }

  // ---------- Commands ----------

  // Copying happens right here (it needs the keypress that asked for it), picture-in-picture in the page (that's
  // where the video is). Everything else is done by argon's background.
  function runCommand(row) {
    if (row.id === 'copy' || row.id === 'copy-md') {
      const text = row.id === 'copy' ? row.url : `[${(row.pageTitle || row.url).replace(/([[\]])/g, '\\$1')}](${row.url})`;
      const key = closingKey;
      return void copyText(text).then(() => close(false, row.id === 'copy' ? 'Link copied' : 'Markdown link copied', null, key));
    }
    if (row.id === 'pip') {
      close(false);
      return tell({ type: 'pip' });
    }
    send({ type: 'open', row });
    close(row.id !== 'close');
  }

  // Resolves once copied: closing removes this frame, which would cut a copy still under way short.
  function copyText(text) {
    return navigator.clipboard ? navigator.clipboard.writeText(text).catch(fallbackCopy) : Promise.resolve(fallbackCopy());
    function fallbackCopy() {
      // No clipboard access: the old way, through a hidden text box.
      const box = document.createElement('textarea');
      box.value = text;
      box.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      (document.body || document.documentElement).append(box);
      box.select();
      try { document.execCommand('copy'); } catch { /* nothing more to try */ }
      box.remove();
    }
  }

  // Shift+Delete: forget the selected past search or page, like the address bar.
  async function forget() {
    const row = rows[sel];
    const at = sel;
    input.value = typed; // drop an autofill or a suggestion you Tabbed to
    allowFill = false;
    await send({ type: 'remove', row });
    await update();
    sel = Math.min(at, rows.length - 1);
    markSelected(false);
  }

  // ---------- Keyboard ----------

  // The key being handled, so the page script can keep the rest of its press (keypress, release) off the page
  // if it closes the palette.
  let closingKey = null;
  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    closingKey = e.code;
    try { handleKey(e); } finally { closingKey = null; }
  });

  function handleKey(e) {
    if (e.isComposing) return;
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); return close(false); }
    if (k === 'Tab') { e.preventDefault(); return move(e.shiftKey ? -1 : 1); }
    if (k === 'ArrowDown') { e.preventDefault(); return move(1); }
    if (k === 'ArrowUp') { e.preventDefault(); return move(-1); }
    if (k === 'Enter') { e.preventDefault(); return go(e, rows[sel]); }
    if (k === 'Delete' && e.shiftKey && rows[sel]?.removable) { e.preventDefault(); return forget(); }
    // Right arrow or End at the end of an autofill accepts it.
    if ((k === 'ArrowRight' || k === 'End') && input.selectionEnd === input.value.length && input.selectionStart < input.selectionEnd) {
      typed = input.value;
      allowFill = false;
      update();
    }
  }

  // ---------- Mouse ----------

  let hoverIdx = -1;
  list.addEventListener('mousemove', (e) => {
    const li = e.target.closest?.('.row');
    const i = li ? [...list.children].indexOf(li) : -1;
    if (i === hoverIdx) return;
    list.children[hoverIdx]?.classList.remove('hover');
    hoverIdx = i;
    if (i >= 0 && i !== sel) li.classList.add('hover');
  });
  list.addEventListener('mouseleave', () => { list.children[hoverIdx]?.classList.remove('hover'); hoverIdx = -1; });
  list.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the field
  list.addEventListener('auxclick', (e) => e.button === 1 && e.preventDefault());
  list.addEventListener('mouseup', (e) => {
    if (e.button > 1) return;
    const li = e.target.closest?.('.row');
    const i = li ? [...list.children].indexOf(li) : -1;
    if (i >= 0) go(e, rows[i]);
  });
  backdrop?.addEventListener('mousedown', (e) => { e.preventDefault(); close(false); });
  // Scrolling over the backdrop shouldn't scroll the page underneath.
  backdrop?.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });

  input.addEventListener('input', onInput);

  // ---------- Open / close ----------

  // `seed`: letters you typed before the palette was ready.
  function open(seed, video) {
    isOpen = true;
    root.inert = false;
    document.documentElement.classList.add('open');
    hasVideo = video;
    typed = seed;
    input.value = seed;
    allowFill = true;
    local = [];
    remote = [];
    rows = [];
    list.replaceChildren();
    input.focus({ preventScroll: true });
    update();
  }

  // `note`: a short message (like "Link copied") the page script shows for a moment after the palette closes.
  // `then`: a message for argon's background, sent by the page script once this frame is gone.
  // `key`: the key whose press closed it, when that was a key press (closingKey, unless it finished later).
  function close(navigating, note, then, key = closingKey) {
    if (!isOpen) return;
    isOpen = false;
    root.inert = true;
    document.documentElement.classList.remove('open');
    seq++;
    input.blur();
    tell({ type: 'close', navigating, note, then, key });
  }

  function onPortMessage(msg) {
    if (msg.type === 'open') open(msg.seed || '', !!msg.video);
    else if (msg.type === 'closed') { isOpen = false; seq++; input.blur(); root.inert = true; document.documentElement.classList.remove('open'); }
    // Letters typed in the page while this frame was getting the keyboard.
    else if (msg.type === 'keys' && isOpen) {
      input.value = typed = input.value.slice(0, input.selectionStart) + msg.text;
      allowFill = true;
      update();
    } else if (msg.type === 'focus' && isOpen) input.focus({ preventScroll: true });
  }

  (async () => {
    if (!code || window.top === window) return;
    tabId = (await chrome.tabs.getCurrent())?.id;
    if (tabId == null) return;
    port = chrome.tabs.connect(tabId, { name: 'argon-palette', frameId: 0 });
    port.onMessage.addListener(onPortMessage);
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; port = null; isOpen = false; });
    tell({ type: 'hello', code });
  })();
})();
