# wpp-ui backlog (important, always report back)

Kept at Lucas's request: always return this list in replies in this project.

Decided / done:
- The list does not mark messages as read while the tab is in the background; it reads the open chat when focus returns.
- Edit message (15 min window) — built & typechecked; pending live browser verification
- @mentions — built & typechecked; pending live browser verification
- Multiple attachments — built & typechecked; pending live browser verification
- Multiple destinations when forwarding — built & typechecked; pending live browser verification
- Drag and drop — built & typechecked; pending live browser verification
- Retry for a failed send — built & typechecked; pending live browser verification
- WebM -> OGG transcode for voice notes — built, typechecked & remuxer unit-verified; pending live browser verification
- Block / leave group / admin actions — built & typechecked; pending live browser verification
- Takeover button on the conflict ("Use here") screen — built & typechecked; pending live browser verification
- Preserve composer state during a call — built & typechecked; pending live browser verification
- Full-screen image editor & media preview (crop, resize, blur/pixelate/blackout censor, draw, shapes, text, rotate/flip, undo/redo) — built & typechecked; pending live browser verification
- Send as view once (photos, videos, voice notes) — built & typechecked; pending live browser verification
- View-once bubble alignment/ticks/group author, self-quote "You" label, and 10 audited bug fixes (sticker picker Escape, `me()` await, revoke placeholder, jump-to-quote stub fallback, lightbox GIF playback, action menu scroll, `getChatMedia` guard, edit-mention clearing, status segment timestamp, mid-batch chat switch notice) — built & typechecked; pending live browser verification
- MediaEditor z-index overlay fix (above `#wui-root`) — built & typechecked; pending live browser verification
- Pinned messages banner at top of conversation — built & typechecked; pending live browser verification
- Scroll-to-bottom button (with unread counter) & unread messages divider — built & typechecked; pending live browser verification
- Reaction details popover (who reacted, click own to remove, `+` to add) — built & typechecked; pending live browser verification
- Forwarded / Forwarded many times label & group call participants/creator in CallDetail — built & typechecked; pending live browser verification
- Chat list right-click context menu, custom mute durations (8h / 1w / Always), clear chat & delete chat — built & typechecked; pending live browser verification
- Starred messages list in ChatInfoDetails (click to jump) & multi-message selection (bulk star / forward / delete) — built & typechecked; pending live browser verification
- Voice recording pause/resume & listen-before-send preview — built & typechecked; pending live browser verification
- Reaction picker & reaction details outside-click closing fix (capture-phase pointerdown/mousedown) — built & typechecked; pending live browser verification
- Rich message types: polls (display + create poll), locations (Google Maps card), contact vCards, link previews — built & typechecked; pending live browser verification
- Global message search in ChatList & global Starred messages view — built & typechecked; pending live browser verification
- Media status posting (photo/video) & delete own status — built & typechecked; pending live browser verification
- New Group creation, group invite link (copy/reset) & disappearing messages — built & typechecked; pending live browser verification
- Favorite chat toggle in ChatList context menu & local GIF picker tab — built & typechecked; pending live browser verification
- Floating compact reply bubble above composer (no full-width bar) — built & typechecked; pending live browser verification
- `:shortcode:` emoji autocomplete & auto-replace (e.g. `:broken_heart:` -> 💔) — built & typechecked; pending live browser verification
- Animated sticker creator (GIF & MP4/WebM -> pure-TS Animated WebP <= 500 KB, with trim/FPS + optional companion voice note for video audio) — built & typechecked; pending live browser verification
- Simplified Message info popup with participant profile pictures — built & typechecked; pending live browser verification
- Auto-focus composer input on typing any printable key while a chat is open — built & typechecked; pending live browser verification
- Default lightest skin tone (`🏻`) for skin-tone-capable emojis across picker, `:shortcode:` autocomplete, and quick/expanded reactions — built & typechecked; pending live browser verification
- Sticker creator framing controls (Fill/Fit mode, drag-to-pan, scroll/slider zoom 1×–3×, reset) for static images, GIFs, and videos — built & typechecked; pending live browser verification

Still not implemented (from the audit):
- (none)
