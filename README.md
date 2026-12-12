# WPP UI

A custom interface for WhatsApp Web, built with React and
[wa-js](https://github.com/wppconnect-team/wa-js). It ships as a Manifest V3
extension that runs in the page's main world: wa-js exposes WhatsApp's own stores
and events, and this app renders its own UI on top, hiding the original one.

Not affiliated with WhatsApp or Meta.

## Screenshots

### Dark mode

![WPP UI Dark Mode](docs/screenshots/dark.png)

### Light mode

![WPP UI Light Mode](docs/screenshots/light.png)

## Install

1. Open `brave://extensions` (or `chrome://extensions`).
2. Enable **Developer mode**.
3. **Load unpacked** and select the `extension/` folder of this project.
4. Disable any older WhatsApp theme extension to avoid double styling.
5. Open `https://web.whatsapp.com` and reload the tab.

Only one WhatsApp Web tab can hold the session. If another tab is logged in, the
new tab shows the "Use here" prompt; that is WhatsApp's behavior, not the app's.

## Develop

```bash
npm install
npm run dev        # preview with mock data at http://127.0.0.1:5173
npm run build:ext  # builds extension/app.js
npm run build:all  # preview build + extension build
```

The preview uses `src/client/mock.ts` when `window.WPP` is absent, so the UI can
be designed without touching the real account. Append `?theme=light` or
`?theme=dark` to force an appearance.

## How it works

- `extension/manifest.json` injects `wppconnect-wa.js` and `app.js` at
  `document_start`, in the main world, so wa-js can hook WhatsApp's module
  loader before the app boots.
- `src/extension/main.tsx` waits for `WPP.loader.isReady`, then for an
  authenticated session with chats and a rendered chat list, and only then
  mounts React. The original UI is hidden with `visibility` so its layout and
  stores keep running.
- `src/client/real.ts` normalizes wa-js models into `Chat` and `Message`; the UI
  never touches wa-js directly.
- Styles are inlined into `app.js` and injected on mount, so the QR screen is
  never affected.

## Design

- The controls use the real [Liquid Glass UI](https://liquidglass.onemorethink.dev)
  kit: `GlassButton` for back, attach, send and rail actions, `GlassButtonGroup` +
  `GlassDropdownMenu` for the conversation identity and actions, `GlassInput` for
  search, `GlassCard` for the emoji/sticker popup, the chat info card, notices and
  the reconnect pill, and `GlassTabs` in settings. The files under
  `src/components/liquid-glass/` are copied verbatim from the registry, with
  `@ui-sdk/*` pinned to the version the kit was built on, except the cursor-light
  distance gate (`engine.ts`) and the `cursorLight` default (`glass-layer.tsx`),
  which keep the white glow near the pointer only. The kit's animations run at
  its `quick` tempo.
- The theme is black and blue: black-blue canvases, `#007aff`/`#0a84ff` controls,
  blue outgoing bubbles in both appearances, and an almost-white/almost-black
  notice surface. All user-facing text is English.
- Notices are one queue (`src/lib/notify.ts`) rendered by `src/app/NoticeHost.tsx`:
  every toast from anywhere in the app lands in the same glass stack, newest
  first, up to five at once, auto-dismissed, with a close button. No notice hides
  behind another.
- The emoji/sticker popup is a floating 460x430 glass card above the composer,
  with five sticker columns per row and native WhatsApp Apple emoji sprites
  (`WAWebEmoji`) in the emoji grid. The emoji tab carries the full native
  catalog (all eight WhatsApp categories, about 1,850 glyphs) loaded from
  `EmojiUtil.getEmojisInCategory`, with a bundled fallback of the same set, and
  search filters across every category. A Recent tab keeps the last 24 used
  emojis in `localStorage`; it opens first when it has entries, otherwise the
  picker starts on Smileys and people. The chat info card is a glass card
  anchored under the identity pill in the header, with description, created by,
  clickable media counters (the photo tile opens the viewer, documents and links
  expand into lists), recent thumbnails, participants with their profile
  pictures and the mute/pin/archive controls. For groups the card edits name,
  description and photo; for contacts it edits the saved name. Both clamp to the
  conversation pane width and never clip on narrow panes.
- Sender avatars follow the conversation: in groups the first incoming bubble
  from each person carries their picture, and one-to-one voice notes show the
  contact photo inside the player. On a slow or blocked picture the initials
  fallback is reserved in the same slot, so no bubble jumps when it loads.
- Panels stay plain and the glass sits only on the control layer, as the kit
  requires. The glass falls back to CSS without WebGL2.
- `Inter` is bundled as a base64 WOFF2 inside `app.js`; `SF Pro Text` is tried
  first, so a locally installed SF Pro is used automatically and nothing is
  redistributed.
- The conversation list is resizable: drag the divider, use the arrow keys on
  it, or double-click to reset. The width is stored in `localStorage`.
- The compiled CSS is injected without `@layer` wrappers. WhatsApp Web ships
  unlayered CSS, and unlayered rules always beat layered ones, which flattened
  every Tailwind utility on the real page.

## What works

- Real chat list, filters (including favorites and archived), search, avatars,
  pin/mute indicators, resizable list, and a "Mark all as read" action in the
  sidebar's ⋯ menu.
- Read messages, live updates, unread counts, presence and typing for the open
  conversation, pinned-to-latest scrolling.
- Photos, stickers, GIFs, voice messages, quoted replies and linkified text;
  video and documents load on demand; the viewer walks every image and video in
  the native chat history, with previous/next controls and a bottom carousel
  that keeps the current item in the middle.
- Conversation search opens in flow under the header, with a result counter,
  previous/next arrows, Enter/Shift+Enter stepping and a reveal/collapse
  animation; the info card's media viewer uses the same native history.
- Group bubbles show the sender's profile picture, and voice notes use the
  native-style player: play control, coloured played/unplayed dot, waveform,
  duration and time, and the sender avatar with a mic badge. Starting an
  incoming voice note calls WhatsApp's `markPlayed`, so the played receipt syncs
  with the real account. Messages use 2px inside a sender group, 10px between
  different senders, extra room under a text bubble with reactions, and a date
  divider between days.
- The chat/group info card is liquid glass and editable: group name, description
  and photo, contact name, notification, pin and archive controls, plus
  clickable media counters, recent thumbnails, document and link lists and
  participant photos. Media counts and lists read up to 400 messages from the
  native store, merged with the live conversation.
- Send text (multi-line), photos/videos/documents/audio with preview before
  sending, stickers from Recent and Favorites, and voice recording.
- Message actions: reply, react, copy, star, forward, pin/unpin, report
  (incoming), delete (for me/everyone), message info (own messages). In groups
  the menu also offers Reply privately and Message <participant>; stickers add
  Add to Favorites and Copy sticker image.
- The sticker panel has two tabs. Favorites shows your native WhatsApp Web
  favorites (read through the `WAWebFavoriteStickerCollection` loader module,
  read only, images downloaded lazily as tiles scroll into view) followed by
  local favorites added from the message menu, deduped by SHA-256 and with no
  cap. Local favorites live in IndexedDB (`wui-stickers`) on the WhatsApp origin;
  adding a favorite never writes to native WhatsApp. Favorites saved by older
  versions (localStorage `wui:sticker-favorites`) are migrated once; that key is
  kept as a backup and never deleted.
- Both grids start with a Create tile: pick a PNG/JPEG/WebP, it is cover-cropped
  to 512x512 (transparency kept), encoded as WebP at or under 500 KB, previewed
  and only sent when you confirm. Right-clicking a Recent sticker offers Add to
  Favorites and Copy sticker image; local recents also offer Remove from
  recents. A local favorite offers Copy sticker image and Remove from Favorites;
  a native favorite offers Copy sticker image only. Native data stays
  read-only.
- Recent merges stickers sent through this UI (tracked locally in IndexedDB)
  with `RecentStickerStore` when it has entries, deduped and capped at 24; it
  refreshes after each send.
- Calls: call history with outcomes and canonical deduplication, start audio or
  video calls, group callbacks; the native call screen takes over while a call
  runs.
- Settings: profile name/about/photo, privacy (all keys, exception lists, read
  receipts, blocked contacts), light/dark/system appearance, and the
  disable/reactivate toggle.
- Status: list, segmented fullscreen viewer with timer and navigation, text
  statuses with their colors, replies, reactions, seen tracking.
- Channels: follow/unfollow, preview, discover, create. Communities: list,
  detail, announcements, subgroups, create.
- Meta AI responses are rendered from WhatsApp's rich response payloads.
- Light and dark appearance following the system; the notifications stack and
  the reconnect notice share the same glass surface.

## Sticker creator, Phase 2 (not implemented)

Phase 1 creates static image stickers only. Animated, video and sound stickers
are future work. The `passticker` repo is server-side Node/Baileys/ffmpeg, so it
is not directly reusable here: a browser implementation would need ffmpeg.wasm
or a companion server, and sound depends on a proto field that the current
wa-js does not expose.

## Limitations

- No GIF search provider (needs Giphy/Tenor). Owned sticker packs are not shown,
  and adding a favorite is local only (no native write API is used). Native
  favorites rely on internal WhatsApp modules and may stop resolving if those
  change.
- Announcement groups do not yet lock the composer for non-admins.
- The chat list loads up to 500 chats and the conversation view loads the latest
  50 messages; older history and chats beyond that need pagination work.
- Presence and typing only track the open conversation.
- wa-js tracks WhatsApp Web internals: after a WhatsApp update the injected
  bundle may need an update (`npm i @wppconnect/wa-js@latest`, then copy
  `node_modules/@wppconnect/wa-js/dist/wppconnect-wa.js` to `extension/`).

## Risk

This is an unofficial client. It runs inside the real WhatsApp Web session, which
is the lowest-risk way to automate it, but it still violates WhatsApp's terms and
carries a non-zero chance of restriction. Test with a secondary number before
using it on your main account, and never use it for bulk or automated messaging.
