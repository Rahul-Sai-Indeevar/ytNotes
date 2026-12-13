# Lecture Notes for YouTube

A cross-browser extension that puts a translucent, resizable notes panel directly on YouTube lecture pages. Notes autosave per video as a draft, can be exported as a file, and typing in the panel does not trigger YouTube's Space/K/J/L/arrow-key shortcuts.

> **Status: Phase 6 complete (v0.6.3).** Adds the options page with live-applied settings, the notes library with search, JSON backup import/export, and storage usage. The live YouTube keyboard matrix and cross-browser QA are the next phases.

> Not affiliated with, endorsed by, or sponsored by YouTube or Google.

---

## Table of contents

1. [What the finished extension will do](#what-the-finished-extension-will-do)
2. [Current status](#current-status)
3. [Quick start (development)](#quick-start-development)
4. [Repository layout](#repository-layout)
5. [Architecture](#architecture)
6. [The hard problems and how we solve them](#the-hard-problems-and-how-we-solve-them)
7. [Keyboard-isolation spike results](#keyboard-isolation-spike-results)
8. [Detailed implementation plan](#detailed-implementation-plan)
9. [Testing strategy](#testing-strategy)
10. [Cross-browser compatibility](#cross-browser-compatibility)
11. [Data, privacy and security](#data-privacy-and-security)
12. [Limitations and non-goals](#limitations-and-non-goals)
13. [Troubleshooting](#troubleshooting)
14. [License](#license)

---

## What the finished extension will do

### Mandatory

- A floating notes panel inside the YouTube watch page.
- Translucent background with a blur effect and an opaque fallback.
- Resizable and draggable; remembers its position and size.
- Minimizable to a small header; reopenable from a launcher tab.
- Save the current notes as Markdown, plain text, a Word-compatible document or a self-contained HTML page.
- Choose the download format and edit the file name in the download dialog.
- Copy only the notes to the clipboard, with no title/URL/timestamp metadata. Rich destinations receive the colored highlights; plain-text destinations receive the notes text.
- Highlight selected sentences in yellow, pink, blue or green, and remove a highlight without clearing the text.
- Close button that asks whether to download a copy before closing.
- Clear button with a confirmation dialog and a short undo window.
- Notes autosaved per video in the browser's extension storage, so returning to a lecture days later restores the draft and its highlights.
- Typing in the panel must not pause/seek the video or trigger any YouTube shortcut.

### Optional (v1.1)

- Rewrite/polish notes with an AI provider chosen by the user.
- Render Markdown and LaTeX math in a preview pane.
- Chunked export of all notes as a JSON backup.

### Explicit product decisions

- **Notes are per video**, not one global notebook. A library page lists every video with notes.
- **Drafts autosave continuously.** The "Save" button means "download a copy." The close prompt therefore asks whether to download a copy; it never implies the draft is unsaved.
- **Desktop YouTube only** (`www.youtube.com`). Mobile YouTube, YouTube Music, Shorts-first navigation and embedded players are out of scope for v1.
- **AI is off by default** and is added after the mandatory feature set is stable.
- Name is intentionally "Lecture Notes for YouTube", with no YouTube branding in the icon.

---

## Current status

| Phase | Description | Status |
|---|---|---|
| 0 | Keyboard spike, repo scaffold, build, manifests, icons, smoke test | **Complete** |
| 1 | Real panel UI: shadow DOM, light-DOM editor, drag, resize, minimize, translucency | **Complete** |
| 2 | Per-video storage, autosave, draft restore, save queue, quota handling | **Complete** |
| 3 | Keyboard/mouse firewall on real YouTube | Firewall built; live matrix pending |
| 4 | Rich editor, colored highlights, MD/TXT/DOC/HTML export dialog, notes-only clipboard, clear/undo, close dialog | **Complete** |
| 5 | SPA navigation, fullscreen, ads/live/playlist hardening | **Complete** |
| 6 | Background action/command, options page, notes library, import/export | **Complete** |
| 7 | Cross-browser QA, packaging, store assets | Not started |
| 8 | Optional AI polish + LaTeX preview | Not started |
| 9 | Documentation, privacy policy, release | Not started |

### Phase 0 deliverables

- `package.json`, esbuild build pipeline, Chrome and Firefox manifests, generated PNG icons.
- A minimal content-script scaffold that mounts only on valid YouTube watch pages.
- Background worker/event page that toggles the panel from the toolbar action and `Alt+Shift+N`.
- Options page placeholder.
- Reproducible keyboard-isolation spike under `tests/spike/`.
- Automated extension smoke test under `tests/smoke/`.

### Phase 1 deliverables

- Real panel host with shadow-DOM chrome and a slotted, light-DOM editor. Phase 4.5 upgraded the original `<textarea>` to a contenteditable editor to support colored highlights.
- Header toolbar: minimize, basic TXT download, clear, close.
- Drag by the header, corner resize, viewport clamping and minimum/maximum sizes.
- Minimize/restore and a closed-state launcher tab on the right edge.
- Translucent background with a blur fallback and an opacity slider.
- Geometry, open/minimized state and opacity persisted in `storage.local`.
- Keyboard firewall integrated at `document_start`; pointer/click isolation on the panel host.
- Phase 4 later upgraded the interim download/clear controls to metadata-rich Markdown/TXT, clipboard copy and custom close/clear dialogs.
- Automated smoke coverage for typing isolation, minimize, close/reopen, background toggle, geometry persistence across reload, and hiding off watch pages.

### Phase 2 deliverables

- Per-video note keys (`ytn:v1:note:<videoId>`) with timestamps, title, URL and export metadata.
- Debounced autosave (500 ms, 2 s maximum wait) through a single-writer queue.
- Draft restore when a watch page opens or the SPA switches videos.
- Flush on SPA navigation, close, `visibilitychange → hidden` and `pagehide`.
- Empty drafts remove the storage key; a clear-and-undo button restores accidental clears for 8 seconds.
- Multi-tab conflict detection: an external write while this tab is dirty pauses autosave and shows **Reload** / **Keep mine** instead of silently overwriting.
- Quota and invalidated-context failures keep the text in memory and surface a download warning in the status line; the toolbar download remains available.
- Unit tests for note normalization, keys and storage CRUD; smoke coverage for reload restore, conflict reload and clear/undo.

### Phase 4 deliverables

- Markdown (default) and plain-text exports containing only the note body (highlights are preserved as inline `<mark>` HTML in Markdown/DOC/HTML; TXT is plain text). Cross-platform filename sanitization and a default filename derived from title/video ID/date.
- Blob download in the content script plus a clipboard-copy button with a selection-based fallback.
- Custom close dialog: **Download & close**, **Close without downloading**, **Cancel**. The draft is always flushed first.
- Custom clear dialog with an 8-second **Undo** button.
- Last-export hash stored on the note; the close prompt appears only when the current content has not already been exported or copied.
- Smoke coverage for download filename/content, close-prompt suppression after export, custom clear dialog and undo.

### Phase 4.5 deliverables — rich notes and export choices

- Replaced the slotted `<textarea>` with a slotted `contenteditable` editor. The editor remains in the light DOM, so the early keyboard firewall and YouTube's typing-target checks still see a real editing element.
- Highlight toolbar with yellow, pink, blue and green swatches plus a remove-highlight button. Highlights are stored as `<mark data-ytn-color="…">` in a new `html` note field; `content` remains a plain-text mirror for search, word counts and TXT export.
- Migrated existing plain-text drafts automatically: a note with only `content` gets safe `<br>` markup and still loads normally.
- Download dialog with a format selector (Markdown, plain text, Word-compatible `.doc`, HTML) and an editable file name. The chosen format is remembered in `saveFormat`; the extension is always matched to the selected format.
- Word-compatible `.doc` and `.html` exports preserve colored highlights. Markdown exports preserve them as inline `<mark>` HTML. TXT intentionally uses the plain-text notes.
- Clipboard copy now writes **only the notes**. Rich clipboard targets receive `text/html` with highlights; plain-text targets receive the note text with no `# YouTube`, URL, video ID or timestamp header.
- Custom close/clear dialogs now support embedded form content and return both the chosen action and its data.
- Smoke coverage for highlighting, highlight persistence across reload, custom TXT filename, notes-only clipboard content and close-prompt suppression. Unit tests cover HTML sanitization, highlight migration, all four export formats and custom name handling.

### Phase 5 deliverables — page and playback hardening

- **Fullscreen host migration.** The panel host moves into `document.fullscreenElement` (or YouTube's `.ytp-fullscreen` player when the browser exposes only the native video element) and returns to `document.body` on exit. It is appended last so it stays above the player controls, and its focus is restored after the move. The keyboard firewall handles the extra `fullscreenchange` and `webkitfullscreenchange` events.
- **Ensure-mounted watchdog.** Every second, and after SPA navigation, the content script verifies that the current panel host is still connected to the expected container. If YouTube rebuilt the watch page and removed it, the same host is reattached without losing editor content.
- **Stale-host cleanup.** Any duplicate or extension-reload `lecture-notes-host` left in the DOM is removed before mounting, and duplicate hosts are swept again by the watchdog.
- **Playback modes.** Ads, live streams, premieres and playlist `/watch` URLs continue to use the same 11-character video ID and draft. Theater mode is clamped by the existing resize handler. Miniplayer mode hides the panel and restores it when the miniplayer closes; the draft is flushed first.
- **Conflict recovery.** If a navigation or close happens while the multi-tab conflict bar is open, the local version is written to `ytn:v1:conflict:<videoId>` instead of being dropped. Returning to the video shows a **Restore** / **Discard** recovery bar. Restoring saves the local version and removes the backup; explicit **Reload** from the conflict bar discards the backup.
- **Verification.** Smoke covers fullscreen-class migration in and out, host removal/watchdog reattachment, miniplayer hide/restore, stale-host cleanup, conflict navigation away/back, restore, storage save and backup cleanup. Unit tests cover the conflict-backup namespace, sanitization and CRUD.

### Phase 6 deliverables — settings, notes library and backups

- **Options page.** A real settings page (`chrome://extensions` → Details → Extension options) with panel settings: default opacity, font size, theme, default export format and the close prompt. Changes are saved to extension storage and applied to open panels without reloading the extension.
- **Notes library.** Lists every saved draft with its title, video ID, updated time and a text preview. Search filters by title or note text; each note can be opened on YouTube, exported in any supported format, or deleted.
- **JSON backup import/export.** Export all notes plus current settings to one JSON file (`lecture-notes-backup-<date>.json`). Import backups in merge mode (keep the newer version of duplicate notes) or replace mode (remove all existing notes first). The exported file contains only your notes and settings.
- **Storage usage.** Shows the saved note count, bytes used and approximate storage quota, refreshed on demand.
- **Live-applied settings.** The panel watches `storage.onChanged` for `ytn:v1:settings`, so opacity, font size, theme and default export format take effect in open panels immediately.

---

## Quick start (development)

Requirements: Node.js 22+, npm, and a Chromium-based browser or Firefox.

```powershell
npm install
npm run build
```

Load the unpacked extension:

- **Chrome / Edge / Brave / Opera**
  1. Open `chrome://extensions` (or `edge://extensions`).
  2. Enable **Developer mode**.
  3. Choose **Load unpacked** and select `dist/chrome`.
  4. Open a YouTube watch page. The notes panel appears on the right side; if it was closed last time, click the vertical **Notes** tab on the right edge.
- **Firefox**
  1. Open `about:debugging#/runtime/this-firefox`.
  2. Choose **Load Temporary Add-on…**.
  3. Select `dist/firefox/manifest.json`.
  4. Open a YouTube watch page.

After rebuilding, reload the extension and refresh the YouTube tab. Chrome does not automatically re-inject a changed content script into existing tabs.

### Useful commands

```powershell
npm run build     # produce dist/chrome and dist/firefox
npm test          # manifest, settings, notes, conflict backup, rich-text and export tests
npm run spike     # keyboard-isolation experiment in Chrome, Edge and Firefox
npm run smoke     # load the extension in Chromium/Edge and exercise the panel
```

The spike uses Playwright. Install its browsers once:

```powershell
npx playwright install firefox chromium
```

### Note about branded Chrome 158

Recent branded Chrome builds block `--load-extension` when the browser is started programmatically. Manual **Load unpacked** still works. The automated smoke test therefore uses Chrome for Testing (`channel: "chromium"`) and installed Edge; both use the same Chromium engine as Chrome. Branded Chrome remains in the manual QA matrix.

---

## Repository layout

```text
.
├─ src/
│  ├─ manifest/
│  │  ├─ base.json       # shared MV3 manifest
│  │  ├─ chrome.json     # Chrome/Edge service-worker background
│  │  └─ firefox.json    # Firefox event-page background + gecko id
│  ├─ content/
│  │  ├─ index.js        # bootstrap, watch-page detection, SPA refresh
│  │  ├─ panel.js        # panel class: editor, highlights, drag/resize, autosave, export
│  │  ├─ panel.css       # shadow-root panel styling
│  │  └─ keyboard.js     # early keyboard firewall
│  ├─ background/
│  │  └─ index.js        # action click, command, options, future AI proxy
│  ├─ options/
│  │  ├─ options.html
│  │  ├─ options.css
│  │  └─ options.js
│  ├─ shared/
│  │  ├─ browser.js      # cross-browser API wrapper
│  │  ├─ export.js       # MD/TXT/DOC/HTML export, filenames, content hash
│  │  ├─ notes.js        # per-video note schema, migration and storage CRUD
│  │  ├─ rich-text.js    # safe HTML, highlight colors, text/Markdown conversion
│  │  └─ storage.js      # settings schema, normalization, write queue
│  └─ assets/icons/      # generated 16/32/48/128 PNGs
├─ tests/
│  ├─ spike/             # keyboard-isolation experiment + runner
│  ├─ smoke/             # extension/panel smoke test
│  └─ unit/              # manifest and settings tests
├─ tools/
│  ├─ build.mjs          # esbuild + manifest generation + assets
│  └─ make-icons.ps1     # reproducible icon generation
├─ dist/                 # build output (ignored by git)
├─ package.json
└─ README.md
```

---

## Architecture

### Runtime pieces

1. **Content script** (`content.js`)
   - Runs at `document_start` so the keyboard firewall is registered before YouTube's own scripts.
   - Owns the panel host, shadow root, slotted contenteditable editor, highlight toolbar, drag/resize/minimize behavior, SPA refresh, fullscreen reparenting, per-video autosave and export/download.
   - Installs pointer/click isolation so panel interactions do not reach YouTube's player, including after the host moves into the fullscreen player.
   - Runs a 1-second ensure-mounted watchdog, cleans stale hosts and hides the panel in miniplayer mode.
   - Detects external writes to the current note, pauses autosave behind a conflict bar and preserves the local version as a recoverable backup when the user navigates or closes.
   - Uses one shadow dialog for close/clear confirmation; the keyboard firewall routes Escape to the dialog.
2. **Background** (`background.js`)
   - Chrome: MV3 service worker.
   - Firefox: MV3 event page.
   - Handles toolbar clicks, the `Alt+Shift+N` command, options-page opening, and later the AI proxy.
3. **Options/library page**
   - Settings, per-video notes list, search, export/import and storage usage.
4. **Extension storage** (`storage.local`)
   - Panel settings and per-video drafts. Not visible to YouTube page scripts.

### Panel DOM shape

```html
<lecture-notes-host data-lecture-notes-panel data-mode="open">   <!-- light DOM, fixed position -->
  #shadow-root
    <style>…panel styling…</style>
    <div class="ytn-panel">
      <header class="ytn-header">…toolbar…</header>
      <div class="ytn-format">…yellow/pink/blue/green swatches…</div>
      <div class="ytn-editor"><slot></slot></div>
      <div class="ytn-recovery">…Restore / Discard recovered local changes…</div>
      <div class="ytn-conflict">…Reload / Keep mine…</div>
      <footer class="ytn-footer">…status, counts, opacity…</footer>
      <div class="ytn-resize"></div>
    </div>
    <button class="ytn-launcher">…closed-state tab…</button>
  <div class="ytn-editor-input" contenteditable="true">…</div>
  <!-- light DOM child, assigned to the editor slot -->
</lecture-notes-host>
```

The contenteditable editor deliberately stays in the **light DOM**. It is rendered through a slot so the shadow root can isolate the panel's chrome while YouTube still sees the real focused editing element. This is the key to preserving YouTube's own “user is typing” guard. The editor's only extension-created markup is `<mark>` for highlights; pasted content is inserted as plain text and all stored HTML passes through a small allowlist sanitizer.

### Storage schema

```js
// ytn:v1:settings
{
  version: 1,
  open: true,
  minimized: false,
  x: null, y: null, width: 380, height: 440,
  opacity: 0.88, theme: "auto", fontSize: 14,
  saveFormat: "md",
  askBeforeClose: true,
  ai: { enabled: false, provider: "none", model: "" }
}

// ytn:v1:note:<videoId>
{
  videoId, title, channel, url,
  content,             // plain-text mirror for counts, search and TXT export
  html,                // sanitized rich HTML with <mark data-ytn-color="…">
  createdAt, updatedAt,
  lastExportedAt, lastExportedHash
}

// ytn:v1:conflict:<videoId>  (temporary recovery snapshot)
{
  ...same note fields,
  backedUpAt, reason: "conflict"
}
```

Notes are keyed by the 11-character YouTube video ID. The same lecture opened from a playlist, a timestamp link or a different session resolves to the same draft. Old notes that only have `content` are migrated on load: their line breaks become `<br>` markup and their plain text is unchanged. Conflict snapshots live under a separate key, so they never appear in the notes library or get exported accidentally.

### Save pipeline (implemented in Phase 2)

- Input is debounced by ~500 ms with a maximum wait of ~2 s during continuous typing.
- A single-writer queue guarantees an older `storage.set` cannot finish after a newer one.
- Drafts are flushed on SPA navigation, `visibilitychange → hidden`, `pagehide`, clear and close.
- Empty content removes the note key (`clear` really clears), while an 8-second undo button restores accidental clears.
- Quota and invalidated-context failures keep the text in memory and change the footer status to a download warning; the toolbar download remains available.
- `storage.onChanged` watches the current video key. If another tab writes while this tab is dirty, autosave pauses and a conflict bar offers **Reload** or **Keep mine**.
- If the user navigates or closes while that conflict bar is open, the local version is saved to `ytn:v1:conflict:<videoId>`. The next visit shows **Restore** / **Discard** so the local text is not silently lost.
- Exports are generated from the editor's current HTML/text, not a stale storage value. The note stores `lastExportedAt` and an FNV-1a `lastExportedHash` over the current HTML, so closing without changes after an export or copy does not prompt.
- Copy writes only the notes. Rich clipboard targets get sanitized `text/html` (with highlights); all other targets get plain note text. Downloads contain only the notes; the default file name still carries title/video ID/date and remains editable.

Title, URL and channel (when available) are captured with each draft. The notes library, search and batch export are Phase 6.

---

## The hard problems and how we solve them

This section is intentionally detailed: these are the obstacles most likely to make a YouTube notes extension feel broken, and each one has a planned mitigation.

### 1. Typing Space or arrow keys controls the video

**Problem:** YouTube's document-level keyboard handlers receive key events bubbling from the notes editor. Space pauses/plays, arrows seek, K/J/L step, etc.

**Solution — layered isolation:**

1. **Correct event target.** The editor is a real contenteditable element in the light DOM, slotted into the shadow panel. YouTube sees the actual editing node and `document.activeElement` inside it, as it does for its own comment boxes. YouTube's internal typing guard can therefore suppress shortcuts.
2. **Early keyboard firewall.** The content script runs at `document_start` and registers a capture listener on `window` before YouTube's main scripts. If the event's `composedPath()` contains our panel host:
   - call `stopImmediatePropagation()` on `keydown`, `keyup` and `keypress`;
   - handle our own shortcuts (`Ctrl/Cmd+S`, `Esc`) there;
   - never call `preventDefault()` for ordinary typing;
   - skip interception while `event.isComposing` or `keyCode === 229` (IME safety).
3. **Host bubble backup.** The same events are stopped at the host in bubble phase, protecting against page listeners attached to the player or document bubble.
4. **Fallback.** If real-YouTube testing still finds a leak, the editor moves into an iframe; events cannot cross an iframe boundary at all. This costs extra postMessage plumbing and is not the first choice.

**Critical finding from Phase 0:** `stopPropagation()` is not enough when YouTube's handler is another listener on the same `window` capture target. The firewall must use `stopImmediatePropagation()`. The spike initially showed 15 leaked page events; after the change it showed zero in all three engines.

### 2. Shadow DOM retargeting defeats the typing guard

**Problem:** If the editor lives inside the shadow root, `event.target` is retargeted to the host `<div>` at page level. YouTube's guard sees a div, not an editing element, and shortcuts fire.

**Solution:** Keep the editor in the light DOM and render it with `<slot>`. The shadow root styles the panel; the editor remains a normal document element. The original Phase 0 spike used a textarea to demonstrate the difference:

- shadow-only editor: page sees `DIV#shadow-only-host`;
- slotted editor: page sees the real editing element;
- slotted + firewall: page sees nothing at all.

The production editor is now contenteditable so highlights can be rendered; the automated smoke test verifies that the same firewall still produces zero page key events.

### 3. YouTube may register its keyboard listener before ours

**Problem:** Listener order on the same target follows registration order. If YouTube's `window` capture listener exists first, our `stopImmediatePropagation()` runs too late.

**Solution:** `run_at: "document_start"` gives the content script the earliest practical injection point. If YouTube still wins the race in some browser/version, the correct light-DOM editing target means its own typing guard should still suppress shortcuts. Both defenses are independent.

### 4. Clicking the panel pauses the player

**Problem:** In fullscreen the panel must live inside the fullscreen element, which is usually `#movie_player`. Clicks then bubble to YouTube's click-to-pause handler.

**Solution:** Stop `pointerdown`, `mousedown`, `click`, `dblclick`, `auxclick` and `contextmenu` at the panel host in bubble phase. Never `preventDefault()` on the editor itself, or caret placement breaks. Test both normal and fullscreen modes.

### 5. Fullscreen hides or clips the panel

**Problem:** Only descendants of `document.fullscreenElement` are rendered in fullscreen.

**Solution:** On `fullscreenchange` / `webkitfullscreenchange`, move the host into the fullscreen element, append it last and give it a maximum `z-index`; on exit, move it back to `document.body`. If the browser only exposes the native `<video>` element, fall back to YouTube's `.ytp-fullscreen` player container. Re-apply after SPA navigation and on the ensure-mounted watchdog because YouTube may recreate its player. Position is clamped to the viewport in both modes, and editor focus is restored after the move. Browser-level `Esc` still exits fullscreen and cannot be prevented; this is documented. A browser-native video-only fullscreen surface cannot host DOM overlays; use YouTube's player fullscreen for the panel.

### 6. YouTube is a single-page app, so navigation does not reload the content script

**Problem:** Navigating from video A to video B, to the home page, into a playlist or through an ad does not create a fresh page. Notes could leak between videos or disappear.

**Solution:**

- Listen for `yt-navigate-start`, `yt-navigate-finish`, `yt-page-data-updated` and `popstate`.
- Add a cheap 1-second `location.href` comparison as a fallback.
- Before switching, flush the old draft using the **old** video ID.
- After switching, load the new video's draft.
- Hide the host entirely on non-watch pages, and in miniplayer mode after flushing the draft.
- Keep a 1-second watchdog that re-appends the host if YouTube removes it, plus a stale-host sweep so duplicate panels from an extension reload are cleaned up.

### 7. Autosave races and data loss

**Problem:** Rapid typing can produce out-of-order writes; closing/navigating can happen while a debounce is pending; storage quotas can fail.

**Solution:**

- Single-writer queue with the latest content as the source of truth.
- Debounce plus maximum wait.
- Flush on navigation, visibility change, pagehide and close.
- Catch quota errors, keep text in memory and offer an immediate export.
- Per-video keys mean a late write for video A can never corrupt video B.

### 8. “Ask to save before closing” conflicts with autosave

**Problem:** The goal asks to “ask to save or not before closing,” but the draft must also persist automatically.

**Solution:** Treat the two actions separately. The draft is always saved locally. “Save” downloads a file. The close dialog asks whether to download a copy and offers:

- **Download & close**
- **Close without downloading** (draft kept)
- **Cancel**

The prompt appears only when the content is non-empty and differs from the last export.

### 9. Translucency can hurt readability and performance

**Problem:** A translucent panel over bright video frames can make text unreadable; `backdrop-filter` is unsupported or expensive in some configurations.

**Solution:**

- Dark translucent panel with a minimum opacity (default ~88%) and strong text contrast.
- `backdrop-filter: blur(8px)` plus an `@supports not (...)` fallback to a nearly opaque background.
- Opacity slider in settings, clamped so contrast remains usable.
- Blur only on the panel, not the full page.

### 10. YouTube CSS can restyle the panel

**Problem:** Global YouTube rules target `textarea`, `button`, `div`, etc.

**Solution:**

- Shadow root with `adoptedStyleSheets` for panel chrome.
- Inline `all: initial` and explicit fixed positioning on the host.
- Inline `!important` styles on the slotted editor for font, color, background, border, padding, position, whitespace and wrapping.
- Shadow overlay for the placeholder, because a contenteditable element has no native placeholder.
- Scrollbar colors set via `scrollbar-color` where supported.

### 11. Chrome and Firefox have different MV3 backgrounds

**Problem:** Chrome MV3 uses `background.service_worker`; Firefox MV3 uses `background.scripts` event pages.

**Solution:** One shared source tree with two manifest overlays and a build step. Chrome gets a service worker; Firefox gets an event page, `browser_specific_settings.gecko.id` and a Firefox minimum version. The API wrapper prefers promise-based `browser.*` in Firefox and callback-based `chrome.*` in Chromium.

### 12. Chrome 158 blocks programmatic unpacked extensions

**Problem:** Branded Chrome 158 refuses `--load-extension` when launched by automation, so an automated Chrome smoke test cannot load the extension this way.

**Solution:** Automated coverage uses Chrome for Testing and installed Edge (same Chromium engine); branded Chrome remains a manual QA target. This is a test-harness limitation, not an extension limitation.

### 13. Downloads differ across browsers

**Problem:** A Blob URL + `<a download>` works in most Chromium/Firefox content-script contexts but can be affected by download prompts or browser policy.

**Solution:** Use the Blob anchor as the primary path. If QA finds a failure in a browser, fall back to a background `downloads.download` call or an extension export page. The file is generated from the editor's current text, not from a possibly stale storage value.

### 14. IME, undo and clipboard behavior

**Problem:** Aggressive key interception can break composition input, native undo or paste.

**Solution:**

- Never `preventDefault()` for normal keys.
- Do not intercept while composing (`isComposing` / keyCode 229).
- Keep the native contenteditable undo stack for typing; only intercept `Ctrl/Cmd+S` and `Esc`. Highlight application is an explicit DOM edit and is not guaranteed to participate in the browser's typing undo stack.
- Paste is forced to plain text, then reinserted as escaped text/`<br>` markup. This avoids inheriting hostile or unrelated page formatting while still preserving line breaks.
- Test Japanese/Chinese IME, undo/redo, paste, cut, RTL text and highlight boundaries manually.

### 15. Extension reload leaves a dead panel

**Problem:** Reloading/updating the extension invalidates the old content-script context while its DOM remains.

**Solution:** Detect `runtime.id` loss and show a “Reload the page to reconnect” notice; remove/replace stale hosts on inject. A YouTube tab always needs a refresh after an extension update. Storage and note access goes through a guarded accessor, so an invalidated context produces one actionable log/status message instead of `Cannot read properties of undefined` errors, and pending settings writes fail soft.

### 16. Multiple tabs editing the same video

**Problem:** Two tabs can overwrite each other's draft.

**Solution:** Listen to `storage.onChanged`. If the local editor is clean, update it; if it is dirty, show a conflict banner with “Reload from other tab” / “Keep mine.” Never silently overwrite while the user is typing. If the tab navigates or the panel closes while the conflict is unresolved, write the local version to a conflict-backup key; the next visit offers **Restore** or **Discard**.

### 17. AI privacy, CSP and LaTeX assets

**Problem:** Sending notes to a provider has privacy implications; page CSP can interfere with fonts; KaTeX is a large dependency.

**Solution:**

- AI disabled by default; explicit consent; user-supplied key stored locally and never exported.
- Optional host permissions requested only when AI is enabled.
- Background fetch, with timeouts and clear errors.
- Sanitized Markdown rendering (no raw HTML) and KaTeX with `trust: false`.
- Preview libs bundled locally; no remote code, satisfying MV3.
- If font loading is blocked, embed fonts or render preview in an extension page.

### 18. Store review and permissions

**Problem:** Over-broad permissions or data-collection declarations delay review.

**Solution:** v1.0 requests only `storage`, `activeTab` and host access to `www.youtube.com`. AI host permissions are optional and requested later. Provide a privacy policy; v1.0 collects nothing. Firefox AMO data-collection declarations are verified at publish time.

### 19. Colored highlights without turning the editor into a word processor

**Problem:** A textarea cannot style individual ranges. A full rich-text framework would add a large dependency and a big migration risk just to color a sentence.

**Solution:**

- Use a slotted `contenteditable` editor and a tiny highlight layer. The only extension-created markup is `<mark data-ytn-color="yellow|pink|blue|green">` with an inline background color.
- Apply a highlight to the current selection by extracting the range, removing any nested existing marks, wrapping the fragment in a new mark and restoring the selection. Remove-highlight unwraps marks in the selected range.
- Store both `html` (for display and rich exports) and `content` (plain text for counts, search and TXT). Existing notes migrate automatically from `content`.
- Sanitize on load and save with a DOM-free allowlist. Unknown tags are unwrapped, dangerous blocks (`script`, `style`, `iframe`, `svg`, etc.) are removed with their contents, and all attributes are stripped except known highlight colors. Paste is plain text, so external formatting cannot enter the note.
- Keep the light-DOM editor so the keyboard firewall and YouTube typing guard remain effective.

---

## Keyboard-isolation spike results

Run with:

```powershell
npm run spike
```

Environment used for the Phase 0 run: Chrome 158, Edge 158, Playwright Firefox 159 on Windows.

| Variant | Event target seen by page | Page keydown events | Typing | Caret / undo / backspace / Enter |
|---|---|---|---|---|
| Textarea inside shadow root | `DIV#shadow-only-host` | 120 | Works | Works |
| Light-DOM textarea + slot, no firewall | `TEXTAREA#…` | 120 (all recognized as typing) | Works | Works |
| Light-DOM textarea + slot + early firewall | none | **0** | Works | Works |

Conclusions:

1. Shadow-only editors are unsafe: YouTube would see a div and act on Space/arrows.
2. A light-DOM textarea is correctly recognized as a typing target.
3. The early `window`-capture firewall with `stopImmediatePropagation()` prevents every simulated page shortcut while preserving native editing, selection, undo, Backspace and Enter in Chrome, Edge and Firefox.
4. This is a simulation, not real YouTube. Phase 3 must repeat the full key matrix on the live site before the approach is considered final.
5. The production editor has since changed from textarea to contenteditable for highlights. The extension smoke test verifies that typing still produces zero page-level key events in Chromium and Edge; the live Firefox matrix remains in Phase 7.

The spike also documents the `stopPropagation` → `stopImmediatePropagation` correction described above.

---

## Detailed implementation plan

Estimates assume one developer and include manual QA time.

### Phase 0 — Spike and scaffold (complete)

- [x] Prove or disprove the keyboard-firewall design in three engines.
- [x] Discover and document the same-target listener issue.
- [x] Create the repository structure, build script, manifests and icons.
- [x] Add a minimal watch-page content script and background toggle.
- [x] Add an options placeholder.
- [x] Add the automated spike and extension smoke test.
- [x] Document the plan, obstacles and results in this README.

**Acceptance:** all three engines pass the spike; the scaffold mounts only on valid watch pages; background toggle works; `npm run build`, `npm run spike` and `npm run smoke` succeed.

### Phase 1 — Panel shell (1–1.5 days) — complete

- [x] Replace the scaffold with the real host: shadow root, slotted light-DOM editor, toolbar and footer. (The initial textarea was replaced by a contenteditable editor in Phase 4.5 for highlights.)
- [x] Translucent background, blur fallback, opacity control.
- [x] Drag by header; corner resize; min/max and viewport clamping.
- [x] Minimize/restore; closed-state launcher tab.
- [x] Persist geometry, open/minimized state and opacity.
- [x] Focus behavior: opening the panel does not steal focus; clicking panel chrome focuses the editor.
- [x] Accessible labels, focus rings, reduced-motion support.

**Acceptance:** every mandatory control works and survives reload; panel remains usable at 100/125/150% zoom and on small windows; no YouTube CSS bleed.

**Verification:** automated smoke passes in Chromium (Chrome for Testing) and Edge. It checks typing isolation, minimize, close/reopen, background toggle, geometry restoration after reload, and hiding on non-watch pages. Branded Chrome and Firefox remain in the manual QA matrix.

### Phase 2 — Notes persistence (1 day) — complete

- [x] Storage keys, defaults, schema version and migration hook.
- [x] Load the draft for the current video ID.
- [x] Debounced autosave with max-wait and single-writer queue.
- [x] Flush on navigation, visibility change, pagehide and close.
- [x] Word/character count and save-status indicator.
- [x] Remove empty notes; keep an undo buffer.
- [x] Quota errors and invalidated-context handling.
- [x] `storage.onChanged` multi-tab conflict handling.

**Acceptance:** type → reload → notes restored; browser restart → notes restored; two videos never share a draft; rapid typing cannot produce out-of-order writes; a huge paste produces a warning without losing text.

**Verification:** smoke proves type → reload → restore, external-write conflict detection with Reload/Keep mine, and clear/undo/reload in Chromium and Edge. Unit tests cover note CRUD and settings write ordering. Browser-restart persistence and a near-quota paste remain in the manual QA matrix.

### Phase 3 — Keyboard and mouse isolation on real YouTube (0.5–1 day)

- [x] Port the validated firewall into the content script.
- [x] Implement pointer/click isolation on the panel host.
- [x] Add `Ctrl/Cmd+S` and `Esc`; keep native clipboard/undo.
- [ ] Validate pointer/click isolation in fullscreen on live YouTube (host migration is implemented in Phase 5; live matrix pending).
- [ ] Run the full keyboard matrix on live YouTube in Chrome, Edge and Firefox.
- [ ] Document any browser-specific behavior.

**Acceptance:** while the editor is focused, no YouTube shortcut fires; while focus is outside the panel, all shortcuts work normally; typing, IME, selection, undo, paste and Enter work; clicking the panel never pauses the video.

**Current state:** the firewall is integrated early (Phase 1) and passes the simulated spike plus smoke test, where page-level key events stay at zero with both the original textarea and the current contenteditable editor. The live YouTube matrix is still required before this phase is considered complete.

### Phase 4 — Save, clear and close (1 day) — complete

- [x] Markdown/TXT/DOC/HTML generation containing only the note body, with a default file name derived from title/video ID/date.
- [x] Cross-platform filename sanitization, including Windows reserved names.
- [x] Blob download and clipboard copy; fallback path if a browser blocks it.
- [x] Clear confirmation and an 8-second undo control.
- [x] Close dialog with “download and close / close / cancel.”
- [x] Track last export hash so the prompt appears only for unexported changes.
- [x] Format selector (MD/TXT/DOC/HTML) and editable file name in the download dialog.
- [x] Notes-only clipboard copy, with rich HTML highlights when available.
- [x] Colored highlights with reload persistence and rich export support.

**Acceptance:** files download and open correctly in all three browsers; clear/undo works; closing never deletes a draft; the prompt logic matches the rules above; copying never includes metadata.

**Verification:** Chromium and Edge smoke highlight the draft, reload and verify the mark, download a custom-named TXT through the format dialog, verify clipboard text contains only the notes, confirm the close prompt disappears after export/copy, and exercise the custom clear/undo path. Unit tests cover Markdown/TXT/DOC/HTML output, highlight markup, filename sanitization and hashing. Firefox download/clipboard behavior remains in the manual matrix.

### Phase 5 — SPA and fullscreen hardening (1 day) — complete

- [x] Navigation detection and draft switching.
- [x] Fullscreen host migration and re-application after navigation.
- [x] Ensure-mounted watchdog and stale-host cleanup.
- [x] Ads, live streams, premieres, playlists, theater mode and miniplayer handling.
- [x] Multi-tab conflict banner polish and local-version recovery.

**Acceptance:** playlist navigation and rapid video switching never mix drafts; fullscreen enter/exit works; no duplicate panels; no lost drafts around ads or navigation.

**Verification:** smoke checks the host moving into a fullscreen player and back to the body, watchdog reattachment after host removal, miniplayer hide/restore, stale-host removal, and conflict backup → navigation away/back → restore, saved content and backup cleanup. The real-YouTube fullscreen/ad/live/playlist matrix remains part of Phase 3/7 manual QA because the automated fixture cannot drive YouTube's real player.

### Phase 6 — Extension surfaces (1 day)

- [ ] Background action toggles the panel; non-YouTube opens the library.
- [ ] `Alt+Shift+N` command.
- [ ] Options page: opacity, theme, font size, default format, ask-before-close, reset geometry.
- [ ] Library: search, open video, export/delete notes, storage usage.
- [ ] JSON backup import/export with validation; API keys excluded.
- [ ] Live-apply settings.

**Acceptance:** toolbar and command work on/off YouTube; library operations are correct; malformed imports are rejected safely; settings apply without reload.

### Phase 7 — Cross-browser QA and packaging (1 day)

- [ ] Run the complete manual QA matrix in Chrome, Edge and Firefox.
- [ ] Run `web-ext lint` on the Firefox build.
- [ ] Produce store-ready zips, screenshots and permission justifications.
- [ ] Verify fresh-install behavior.

**Acceptance:** no unexpected permissions or console errors; all mandatory features pass in all three browsers; builds are reproducible.

### Phase 8 — Optional v1.1: AI polish and LaTeX (2–3 days)

- [ ] Provider/model/API-key settings and consent screen.
- [ ] Optional host permissions requested only when enabling AI.
- [ ] Background fetch adapters for OpenAI and Gemini with timeouts.
- [ ] Prompt that preserves facts and formats math as LaTeX.
- [ ] Sanitized Markdown + KaTeX preview with Apply/Replace/Append/Cancel.
- [ ] Original notes preserved in undo; no automatic sending.

**Acceptance:** AI off by default; key never reaches page context or exports; math renders; original notes recoverable; errors are actionable.

### Phase 9 — Documentation and release (0.5–1 day)

- [ ] Final README, privacy policy, troubleshooting and screenshots.
- [ ] Store listings (Chrome Web Store, Edge Add-ons, Firefox AMO).
- [ ] Version 1.0 fresh-install check.

**Definition of done:** all mandatory features work in Chrome, Edge and Firefox; drafts survive restarts; keyboard isolation passes the live matrix; export files are correct; no data loss on close or navigation; documentation and privacy policy are complete.

---

## Testing strategy

### Automated

```powershell
npm run spike   # keyboard isolation in Chrome, Edge, Playwright Firefox
npm run smoke   # built extension + panel behavior (Chromium, Edge)
npm test        # manifest, settings, note CRUD, export and hashing tests
```

- The spike asserts typing, caret movement, undo, Backspace, Enter and zero page-level key events for the chosen design.
- The smoke test serves a fake YouTube page, loads the built extension, and verifies:
  - mounting only on valid watch URLs;
  - typing works in the real contenteditable panel while the fake page's global key listener sees **zero** keydowns;
  - stale hosts from an older inject are removed before mounting;
  - the host migrates into a fullscreen player and back to the body without losing the editor;
  - removing the host triggers the ensure-mounted watchdog and restores the same draft;
  - miniplayer mode hides the panel and leaving it restores the draft;
  - minimize and restore;
  - close prompts for an unexported draft, **Close without downloading** hides the panel, and the launcher reopens it;
  - a yellow highlight is applied, persists through autosave and is restored after reload;
  - the download dialog accepts a custom format and file name; the downloaded TXT has the expected name and notes-only content;
  - clipboard copy yields only `a b`, with no title, URL, video ID or timestamp;
  - a second close after export/copy does not prompt;
  - a header drag and the per-video draft survive a page reload (settings + notes storage);
  - a simulated external write triggers the conflict bar, and **Reload** applies the other version;
  - a second conflict followed by SPA navigation preserves the local text as a backup; returning shows **Restore**, saving writes the local text and removing the backup;
  - the custom clear dialog empties the editor, **Undo** restores it, and the restored draft survives another reload;
  - the host is hidden on the YouTube home page.
- Unit tests cover manifest invariants, settings normalization/write ordering, fail-soft behavior when extension storage is unavailable, note keys, note normalization/migration, note CRUD, conflict-backup CRUD and sanitization, rich-text sanitization and conversion, all four export formats, filename sanitization, custom names and hashing. Later phases add video-ID parsing, backup import validation and library queries.

### Manual real-YouTube matrix

Browsers: Chrome stable, Edge stable, Firefox stable (Windows; optionally macOS).

- Install, panel open/closed, launcher, minimize, drag, resize, opacity.
- Type → reload → browser restart → notes restored.
- Home → search → video → another video → back; playlist next/previous; rapid switching.
- Fullscreen enter/exit; clicking the panel in fullscreen; theater mode; ads; live streams; miniplayer.
- Markdown/TXT/DOC/HTML downloads; custom filenames with special characters and reserved Windows names.
- Highlight yellow/pink/blue/green, recolor a selection, remove highlights, undo typing around marks, paste over marks, and reload.
- Copy to a plain-text editor and to Word/Google Docs; the plain-text app must show notes only and the rich app should show highlights.
- Clear/undo; close prompt after no export, after copy, after export, and after edits.
- Two tabs with the same video; extension reload with the page open; zoom 100/125/150%.
- Dark and light YouTube themes; IME composition; RTL text; long notes; paste.
- Keyboard matrix: Space, K, J, L, arrows, Shift+arrows, Home/End, PageUp/PageDown, F, M, C, T, I, 0–9, `,` `.` `/` `[` `]` `\`, Enter, Tab, Esc, Ctrl/Cmd+S/A/C/V/X/Z/Y, Backspace/Delete, `Alt+Shift+N`.
- While the editor is focused, all video shortcuts must be inert; while focus is outside, all must work.

---

## Cross-browser compatibility

| Browser | Build | Background | Minimum target | Notes |
|---|---|---|---|---|
| Chrome | `dist/chrome` | MV3 service worker | Chrome 109+ | Manual load; automated testing uses Chrome for Testing |
| Edge | `dist/chrome` | MV3 service worker | Edge 109+ | Same Chromium engine |
| Firefox | `dist/firefox` | MV3 event page | Firefox 142+ | `browser_specific_settings.gecko.id` and data-collection declaration |
| Brave / Opera / Vivaldi | `dist/chrome` | MV3 service worker | Current Chromium | Expected to work; not formally supported in v1 |

Key compatibility choices:

- Promise-based `browser.*` in Firefox; callback-based `chrome.*` in Chromium via `src/shared/browser.js`.
- No remote code; all libraries bundled locally (MV3 requirement).
- `backdrop-filter` with an opaque fallback.
- `adoptedStyleSheets` with a fallback to `<style>` if needed.
- CSS avoids features that are unsupported in the target versions.
- Rich clipboard writes use `ClipboardItem` when available and fall back to `writeText`, then to a hidden-textarea `execCommand("copy")`. The plain-text fallback never adds metadata.
- The `.doc` export is Word-compatible HTML (`application/msword`). Word opens it with highlight colors intact. A true zipped `.docx` writer is deliberately deferred; `.html` is offered for apps that prefer HTML.

---

## Data, privacy and security

- Notes and settings live in `browser.storage.local`. YouTube page scripts cannot read them.
- Notes are not synced or uploaded. Clearing ordinary browser cache does not remove extension storage; removing the extension does.
- v1.0 has no analytics, telemetry or network requests.
- AI (v1.1) is opt-in. Notes are sent only after an explicit click and consent, using a provider and key chosen by the user. The key is stored locally, never exported and never injected into the page.
- Stored rich notes pass through a DOM-free allowlist: only basic block/emphasis tags and known highlight marks survive; scripts, styles, embedded content and all other attributes are removed.
- Markdown/AI output is sanitized; no raw HTML and no remote scripts.
- Permissions are minimal: `storage`, `activeTab`, and host access to `www.youtube.com`.
- The extension is not affiliated with YouTube; branding and icons are original.

---

## Limitations and non-goals

### Current Phase 5 build

- Drafts (including highlights) autosave per video and restore after reload. Browser-restart persistence and near-quota pastes still need manual QA.
- The download dialog lets the user pick MD/TXT/DOC/HTML and edit the file name; the chosen format is remembered. There is no separate settings-page control until Phase 6.
- The `.doc` option is Word-compatible HTML, not a binary `.docx`. Word opens it and preserves highlights, but a future version may add a true `.docx` writer.
- Removing a highlight or applying a new color is an explicit DOM edit. Typing undo remains native, but the browser may not include the highlight operation in its undo stack.
- Fullscreen migration is implemented for YouTube's player fullscreen and the standard Fullscreen API. Automated coverage simulates YouTube's fullscreen class; the real fullscreen/ad/live/playlist matrix still needs live-site QA. A browser-native video-only fullscreen surface cannot show DOM overlays.
- Miniplayer mode intentionally hides the panel; the draft is flushed before hiding and restored when the miniplayer closes.
- If a conflict backup cannot be written because storage is full, the footer warns and the local text stays in memory until the page changes; download a copy immediately in that case.
- The live YouTube keyboard matrix has not been run yet; the firewall is proven against the simulation and smoke fixture, and smoke verifies the contenteditable editor.
- Firefox download/clipboard behavior remains in the manual QA matrix.

### General

- No mobile YouTube, YouTube Music, embedded players, or YouTube Kids.
- Browser-level `Esc` exits fullscreen and cannot be intercepted.
- The live YouTube DOM and keyboard implementation can change; the architecture minimizes brittle selectors, but ongoing QA is required.
- AI output is not guaranteed to be factually correct; the user reviews it before applying.
- Notes are local to one browser profile; cross-device sync is not planned for v1.
- Chrome requires a page refresh after an extension update or reload.
- Firefox temporary add-ons disappear when Firefox restarts; use a signed build for persistence.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| Panel does not appear | Confirm the URL is `https://www.youtube.com/watch?v=…`, enable Developer mode, reload the extension, refresh the tab; check the right-edge **Notes** launcher if the panel was closed |
| Panel is visible but dead after an update | Refresh the YouTube tab; the old content-script context was invalidated |
| Toolbar button does nothing | On non-YouTube pages it opens the options/library page; on YouTube check that the content script loaded |
| Shortcuts still affect the video while typing | Record browser/version and the exact key, then rerun `npm run spike`; Phase 3 will validate against live YouTube |
| Draft not restored after reload | Confirm the same video ID, that storage is not full, and that the extension was not reloaded mid-session; use the download button before refreshing if the status warns |
| Download is `.md` when I wanted another format | Click **Download notes** and choose Markdown, TXT, Word-compatible `.doc` or HTML in the format menu before downloading; the choice is remembered for next time |
| Clipboard contains a title/URL/timestamp | The copy button now writes notes only. If an older build is loaded, rebuild, reload the extension and refresh YouTube |
| Highlights disappear after export | Use DOC or HTML to preserve colors; TXT is plain text and Markdown stores highlights as inline `<mark>` HTML that some simple renderers ignore |
| Panel is missing in fullscreen | Use YouTube's player fullscreen rather than a browser-native video-only fullscreen surface. Rebuild/reload the extension so the Phase 5 host migration is present, then refresh the tab |
| Local changes disappeared after a multi-tab conflict | Return to the same video; a **Restore** / **Discard** bar should offer the preserved local version. If it does not, the browser may have failed the backup write because storage was full |
| Notes missing after closing | Drafts are per video; check the same video ID. The notes library is Phase 6; until then inspect `storage.local` from the extension service worker's DevTools |
| Firefox add-on disappears | Temporary add-ons are removed on restart; load again or install a signed build |

---

## License

License is not finalized yet. Add a `LICENSE` file before publishing to a store. Until then, all rights are reserved by the author.
