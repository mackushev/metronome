# Metronome

A browser metronome with a circular UI inspired by RhythmBot, precise sound
via the Web Audio API, and a speed trainer that gradually raises the tempo.
Optional Firebase sync for sessions and songs works without a custom server.

Live: https://mackushev.github.io/metronome/ (moving to https://beat.js.org)

## Features

### Navigation

Use the top navigation to switch modes. Open Studio from Songs on a computer.
Polyrhythm is hidden by default. Enable it in **☰ → Show Polyrhythm tab**.

| Mode | URL | Description |
|------|-----|-------------|
| **Metronome** | `/` (default) | Classic metronome with beats, subdivisions, accents, and a beat bar |
| **Exercises** | `/exercises` | Sheet-music practice view with auto-advance and filtering by page/topic |
| **Polyrhythm** | `/polyrhythm` | Two independent pulse streams (A : B) sharing one cycle on the circle |
| **Songs** | `/songs` | Practice with a video or backing track, loop a section or open the metronome at the song tempo |
| **Sheet music** | `/scores` | Read a PDF or practice an étude independently of songs |
| **Studio** | `/studio` | Create, edit and delete song cards on a computer |

### Test a TV with Google Cast

Open Metronome in Chrome on Android and connect to the same Wi-Fi as the
TV. Tap the Cast icon next to the session timer, then **Choose TV**.
The TV should show two rounds of four flashes with one click per flash.
Use **Play again** to repeat, or **Disconnect** to finish. Closing the
test also ends its Cast session.

This checks device discovery and playback of a public eight-second clip.
The [default receiver](https://developers.google.com/cast/docs/web_receiver)
gets the clip URL. No sign-in, song files or screen sharing are involved.
Live metronome playback, Stage and YouTube controls stay on the tablet.
If the TV is missing, check Google Cast support and whether the studio
network isolates devices. The TV needs internet access to fetch the clip.
To rebuild it, run `node scripts/make-cast-check.mjs /path/to/bold.ttf`
with FFmpeg installed.

### Song library

Sign in with the same Google account in Settings on both devices. Open
**Songs → Studio** on your computer. The first song form opens automatically.
For subsequent songs select **+ New song**. Paste a YouTube link into the
first field and choose **Save song**. The first link suggests a title,
artist and meter. Studio looks for an explicit tempo in YouTube titles
and descriptions, plus tags for single links. The Worker returns the BPM
and source along with named timestamps, discarding full descriptions and tags. If enhanced metadata is
unavailable, single links fall back to the public oEmbed title and channel.
The defaults are 120 BPM and 4/4. The first beat is accented.

Studio shows the song list at the same width as Songs. Select a song to open
its editor. **Save song** keeps the editor open. **← All songs** returns
to the list with your search and scroll position preserved.

Use **+ Add video** for more versions. Each gets an editable label and
category (Original, Lesson, Drumless, Cover or Other). Choose **Main** to
set the video shown first. For click-only songs, leave the link blank and
enter a title. Valid tempos are 20–300 BPM and meters are 1–16 beats over
2, 4, 8 or 16. Each click is one beat of the indicated unit.

Firestore stores one document per song at
`users/{uid}/songs/{songId}` with video IDs and labels. Videos stay on
YouTube. Selecting a video loads its embedded player over the network.

Drag the dotted handle on the right of a song in **Songs** or **Studio**
to reorder it. With the handle focused, use ↑, ↓, Home or End. Filtering
keeps hidden songs in their original positions. Songs start in alphabetical
order. After the first move, new songs appear after the saved list.
The order syncs through `users/{uid}/settings/songOrder`. If Firestore
denies access, the browser keeps a local copy. After publishing the rules,
reload the page and move a song to sync that order.

Videos and backing tracks share a player above the page header. Use the
buttons directly below the player to switch versions without losing your
scroll position. On phones in portrait, the player fills the width.
Swipe the version buttons sideways to see more, adjust speed on the row
below them, and tap **☰** to open navigation below the controls.
In landscape and on wider screens the speed slider sits on the right
and navigation opens in a movable panel.

Drag **Speed** or use **−5%** and **+5%** between 70% and 110%. Use **↺** to return to 100%.
If YouTube rounds or declines a speed, the slider shows the confirmed
playback speed and explains the difference.

The speed slider and percentage turn red when slower and blue when faster.
Use YouTube’s timeline to find a passage, then open **☰** next to the speed
slider for steps of 1 second or 0.1 seconds and loop controls.
To move the floating panel, drag **Navigation** by its title or focus the title and use the arrow keys.
Press **Home** on the title to return it to the speed slider.

For a video, open **☰** and pause on the first beat of a bar. Press
**Set beat 1 here**, then use **±10 ms** to fine-tune the alignment.
Turn on **Click** for sound or **Flash** to light up the **☰** button
on each beat. The slider between them adjusts click volume. The first
beat gets a distinct sound and color. The player remembers the alignment,
volume and switches separately for each video in the song.

Video and backing tracks use the BPM and meter set in Studio. The click
follows the actual playback speed and assumes a steady tempo. YouTube
timing depends on the position reported by the embedded player.

The timeline shows chapter ticks, personal ranges and the playback position.
The list combines **YouTube** chapters and **★ Mine** sections in time order.
Tap a row to play from there. Tap **↻** to repeat the section, then tap it
again or press **Full song** to continue normally. Scrolling the list pauses
automatic tracking until you press **Follow playback** or reopen the panel.
With the panel closed, the speed strip shows the current section, the next
one and a countdown adjusted for the actual playback speed.

Press **Start loop** to mark the start and play. Press **End loop** to save
and repeat the section. **Cancel** discards an unfinished selection. While
repeating, adjust either boundary with **−** and **+** in 0.1-second steps.
Changing a YouTube chapter creates a personal copy and keeps the original.
Use **✎ Name** to rename a loop or **Delete** to remove it. Seeking accuracy
depends on YouTube buffering and keyframes.

#### Structure for one recording

Open **Navigation → Structure** on a video or backing track. **Auto** first
uses timestamps from the video description, then a list from a single
YouTube comment, then a similar recording of this song. You can pick another
source or choose **Personal loops only**. Lessons can use their own chapters
and comments. They never lend or borrow a timeline.

For transfers, the closest known duration wins. The allowed difference is
10% of the current length, with a minimum tolerance of five seconds and a
maximum of 30 seconds. The main version breaks ties. The source can supply
a saved structure, two or more named personal loops, or cached chapters.
For audio files the app learns the duration when you open them.

- Move all sections by **±1s** or **±0.1s**. Alternatively, select a section,
  seek to its actual start and press **Align here**. This changes only the
  section times. Personal loops and the click anchor stay in place.
- Use **Set start** and **Set end** at the playhead to skip spoken material.
  **Use music range** appears for explicit labels such as “Spoken intro”
  or “Closing remarks”. A plain “Intro” or “Outro” stays in the song.
  Uncheck **Skip outside this range** to hear the full recording. A loop
  takes precedence over these boundaries.
- Changes are previewed until you press **Save for this version**. A saved
  copy stays independent of the source recording. **Cancel** discards the
  preview. The choices and trim settings sync per recording with the song.

With App Check configured, Songs and Studio check video descriptions and
durations in batches of up to 50. Opening a video also checks up to 100
top-level comments by relevance via the Worker. Only parsed sections are
returned from comments. The browser caches results per account for up to
29 days. A failed comment check leaves the description and manual tools
available. Deploy the updated Worker to enable the new **/v1/comments** route.

YouTube's automatic chapters are unavailable through the Data API.
**Navigation → Paste timestamps** accepts lists, timestamps before or after
titles, and ranges such as `1:32–1:48 Fill`. Start playback once if the
duration is unknown. **Use as structure** previews a replacement timeline.
**Add to My loops** saves separate personal loops, skipping existing ranges.
An explicit end preserves the gap before the next section. Otherwise the
next start or the end of the recording determines the boundary.

**Ask ChatGPT ↗** opens a new tab with the selected YouTube URL and a request
for verified chapter times. This shares the link with ChatGPT, including for
unlisted videos. Song notes, loop names and account details stay out of the
prompt. If the chat opens empty, use **Copy prompt**. ChatGPT may need a
screenshot of the chapters. Paste the reply into the open timestamp field,
check the times and choose **Add to My loops**.

Loops sync with the song in Firestore. Each audio or video version has its
own list. Reopening a song always starts in **Full song** mode.

Under **Practice links**, use **+ Add links** to paste any HTTP or HTTPS
links, one per line. You can mix Songsterr tabs, Groove Scribe exercises,
lessons and other resources. Use **+ Link** on a loop to attach one link,
then **✎** to change or unlink it. Opening a link pauses playback and
launches a separate window or browser tab. Close it to return to the same
loop and press play to resume.

On phones, you can manage loops and links. Song metadata stays in desktop Studio.
Search by title or artist and select a song
to open the player. **← All songs** returns to the same search and
scroll position. **Metronome →** opens the main metronome at the saved
song BPM with playback stopped.
Your meter, trainer, accents and subdivisions stay unchanged. Enter **Stage**
from the metronome.

### Sheet music

Choose **Sheet music** (**PDF** on small screens) in the top navigation.
Select **+ Upload PDF** or drop files into the library. If prompted, click
**Connect Google Drive & upload** and choose your Metronome Google account.
**Retry upload** keeps the files selected if Drive sign-in fails.
The library skips a PDF when its name (ignoring case) and page count
match an existing entry, including archived PDFs. Give different editions
distinct names. **Manage** shows older duplicates without deleting files
or changing song links.
Each unlocked PDF (up to 2,000 pages) goes into the same private Metronome
folder in Google Drive as backing tracks. Uploading does not create or edit
a song. Use **Manage** or **Studio → Manage PDFs** to rename and archive. Archiving keeps existing links
working and the file in Drive. Open **Archive** to restore a book.

The library shows a first-page thumbnail for each PDF. Search results
and song links preview the specific page when the PDF is cached on this
device. Otherwise they show the cover until you load the book from Drive.

Open **Sheet music** on any device, or go straight to `/scores`.
Tap the left or right half of the viewer to turn pages, or use the arrows,
keyboard or page number. Scrolling and pinch zoom leave the page in place.
On wide landscape screens, two pages appear side by side. Arrows turn
a spread at a time. Type a page number to put it on the left. When linking
a song, choose either page of the spread. **Fit width** enlarges the view.
The library remembers the last page per browser and account. Use **Load from Google Drive** on a new device. As
with audio, cached copies can remain on the device after sign-out.

In the Studio song editor, **+ Link PDF page** suggests pages based on the
song title and artist. Search manually, enter a physical PDF page number
(starting at 1), or preview the PDF and select **Link page**. Save the song.
A song can link to several pages and the same book can serve many songs.
Opening a song's PDF always starts at its linked page.

In a song's PDF, drag the floating panel by its beat indicator. **▶** plays
or pauses the selected backing track or video. **Click** starts a metronome
with a flashing beat counter. The panel shows speed as a percentage of the
original song tempo. Use **− / +** to adjust the metronome or playing track
in steps of 5 percentage points, subject to the player's supported rates.
During playback the click follows the track's downbeat, meter and speed.
The page edges glow on beat one unless reduced motion is enabled. The bar
below the buttons shows the track position and duration. Tap or drag to
seek. Seeking outside a loop returns to full-track playback.
Closing the PDF stops the standalone metronome and restores the player's click and flash settings
without pausing the track.

PDF.js reads the whole text layer and bookmarks in your browser and keeps
a short excerpt per page (90–256 characters), prioritizing likely titles.
Search handles common English and Russian word forms, articles, accents,
PDF word breaks and minor typos. Older indexes refresh from cached files
when you open the library. Use **Update from Drive** for missing
copies, or **Manage → Update** on any PDF (including archived books) to
reload it from Drive and rebuild its search index. Song links keep their
page numbers. The private Firestore catalog under
`users/{uid}/private/sheetMusic/files` stores these snippets, names, page
counts, small JPEG covers and Drive IDs. Image-only scans without bookmarks support filename
search and manual page selection. There is no OCR.

### Practice with a backing track

In desktop Studio choose **+ Audio** or drop MP3 or WAV files onto **Backing
tracks**. Each file becomes a version of the song. Choose **Main** to set
the default. In Songs, switching versions stops the previous player.

Studio reads MP3 tags in the browser. The first file suggests a title,
artist and BPM for new songs. Saved fields and manual edits stay intact.
The album name and a small JPEG cover sync with the song, including for
local audio. The list and audio player use the main YouTube thumbnail
when no audio version has artwork. To refresh older tracks, open the song
in Studio in a browser with a cached copy and save it.

Leave **Drive** checked to upload a private copy when you select **Save song**.
The app creates a **Metronome** folder in My Drive on the first upload.
It reuses the folder even if renamed, as long as it remains private.
Existing files stay where they are and continue to load by ID.
Use the same Google account on the other device and choose
**Load from Google Drive** once per browser. The browser caches the file
for offline playback. Uncheck **Drive** before saving for local playback
only. You can enable it later in Studio in the original browser. Keep your
originals as clearing site data or browser storage eviction removes the
cache. Signing out leaves cached files on the device. Unlinking a version
leaves its Drive file intact.

1. Seek on the waveform to the first beat of any bar. Use **Set beat 1 here**
   to align the grid. Use **±10 ms** to nudge the grid. Edit the song in
   Studio to change the tempo or meter for all versions.
2. Toggle **Click** or **Flash** and adjust the track and click levels.
   Change speed from 50% to 110% in 5% steps. The click follows playback
   speed and the player requests pitch preservation from the browser.
3. Use **☰ → Start loop** and **End loop**. Playback starts immediately.
   Loop boundaries follow the positions you mark, to the nearest 0.1 second.

The song's Firestore `extensions` map holds version labels, file references
and per-version settings. Audio goes directly between the browser and Drive.
To enable cloud copies, turn on the [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)
in the Firebase project's Google Cloud console. The app asks for
[`drive.file` access](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
on the first transfer. The access token stays in memory.

### Import a YouTube playlist

In desktop Studio, paste a playlist into the YouTube field, or select
**Import playlist**, paste a link and choose **Preview**. Both accept
YouTube watch links containing `&list=…`. When pasting one into the song
editor, choose **Preview entire playlist** or **Use this video only**.

Studio groups versions by artist and title and skips video IDs already
present in the library. It checks existing song cards and version labels,
including reversed credits, lesson titles, drum scores and exam grades.
Check the proposed matches, especially when titles
omit the artist. Uncheck a song to exclude all proposed versions in its group.
Check it again to restore them. Each group shows its BPM and source.
An original recording takes priority over a slower lesson. If no clear
tempo is available, the preview marks 120 BPM as the default.
Use **Move to…** to merge, split or skip a video. Nothing
is written until you choose **Import**. Existing songs keep their tempo,
meter, notes and main video. Imports are saved in transactions of up to
100 songs. After an interrupted import, preview again to skip saved links.

Use public or unlisted playlists. Studio imports links and metadata only.
For full playlists the browser sends the playlist ID, a page token, the
Firebase ID token and a Firebase App Check token to the Cloudflare Worker.
It verifies the Google sign-in, Firebase project and web app before requesting
each page. Failed requests cancel the preview. The Worker has no Firestore
credentials. The browser writes to the signed-in user's existing library.

#### Set up the playlist Worker

1. Enable [YouTube Data API v3](https://developers.google.com/youtube/v3/docs/playlistItems/list)
   and create a separate standard API key restricted to only that API.
2. Check the Firebase IDs and allowed origins in `worker/wrangler.jsonc`.
   From `worker/` use Node 24, run `npm ci`, `npm run check`, `npm test`
   and `npm run deploy` with Wrangler signed in. If deploying to a different
   account, update the trusted HTTPS endpoint in `src/songs/youtube-api.ts`
   and its test before building Studio.
3. In the Worker's **Settings → Variables and Secrets**, add
   `YOUTUBE_API_KEY` as a **Secret** and deploy. Keep this key out of Vite,
   GitHub Pages and the repository.
4. Register the Firebase web app with
   [App Check and reCAPTCHA Enterprise](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider).
   Use a score-based website key restricted to the site's hostname
   (`mackushev.github.io` here). The Worker checks App Check independently.
   No changes to Auth or Firestore enforcement are required.
5. Set the **public** site key in GitHub Actions repository variables as
   `VITE_RECAPTCHA_SITE_KEY` and rebuild Pages. Verify sign-in, preview
   and import with a public playlist. Check that re-import skips saved videos.

For automatic updates, connect the GitHub repository under the existing
Worker's **Settings → Builds**. Set production branch `main`, root directory
`worker`, Node version 24, build command `npm run check && npm test` and
deploy command `npx wrangler deploy`. Keep the YouTube secret in the Worker.
Pages CI also runs Worker checks before publishing the web app.

Each user can start 20 previews and make 200 YouTube API requests per Pacific day.
Video, chapter, comment and playlist requests share a global cap of 9,000 requests.
A SQLite Durable Object stores daily counters
keyed by a daily hash of the UID and clears them on the next active day.
Counts include failed YouTube requests. Pages contain up to 50 entries.

With no site key at build time, Studio can preview the queue exposed by the
[YouTube embedded player](https://developers.google.com/youtube/iframe_api_reference#Retrieving_playlist_information)
and read titles with oEmbed, without calling the Worker. This mode can miss
unavailable videos and part of a long playlist. The preview shows the count
returned by YouTube. Once configured, verification errors never fall back
to the player.

### Core

- **Tempo** 20–300 BPM: a jog-wheel ring around the play button (one turn =
  60 BPM), ±1 arrows on the ring, and vertical drag on the circle center.
- **Beats per measure** 1–8 and **clicks per beat** 1–8: outer arcs of dots
  on the circle (beats on the right, clicks on the left).
- **Accents and mutes**: tap a beat rectangle below the circle (or a beat
  dot on the circle) to cycle normal → accent → tick → mute.
- **Beat sectors**: pie wedges under the dots light up with lead-ahead so
  the eye can anticipate each click; the downbeat flashes brighter.
- **Beat bar** below the circle: one rectangle per beat — tall orange =
  accent, medium blue = normal, low outline = mute; the sounding beat
  lights up.
- **Two click timbres** (click, beep) plus an optional **spoken count**
  ("one and a…") on subdivisions 1–4 — all synthesized on the fly, no audio
  files for the clicks. A 3-position balance control sets how loud
  subdivision clicks are relative to beats.
- **Speed trainer**: every N seconds the tempo rises by M BPM (applied
  from the nearest beat), optionally up to a ceiling; progress is shown
  as a green ring around the circle. Supports two-stage ramps.
- **Polyrhythm mode**: a base-meter ring plus four concentric limb-voice
  rings (1–9 pulses each), every voice independently muteable per-pulse,
  disable-able, with its own drum-kit timbre (kick/snare/hi-hat/ride/…)
  and volume.
- **Exercises mode**: displays sheet-music images from `public/content/`,
  with page/topic filters, prev/next navigation, auto-advance timer aligned
  to measure starts, next-item preview, and random order.
- **Stage view**: a full-screen presentation overlay (big beat number, flash
  on every hit, keeps the screen awake via the Wake Lock API) launched by
  the FAB near the circle; works on top of any mode.
- **Volume slider**, Space for start/stop, settings persisted in
  localStorage, responsive layout for phone, tablet, and desktop.
- **Highlight timing**: Settings offers a symmetric `−0.60…+0.60 s` slider.
  Negative values make the highlight lead the sound; positive values make it lag.
  Zero and the reset button sit in the middle. Values within 30 ms snap to zero.
- **Exercise layout**: the exercise sheet sits directly below the circle.
  Settings panels follow the exercise and sit above the keyboard and gesture
  hints. Gap works in both metronome and exercise modes.
- **Offline mode**. The service worker caches the app and English voice
  samples on the first visit. You can install the app on the home screen.
- **Sessions** work independently of playback. Tap the clock beside Settings,
  then 1h or 2h beside Practice, Rehearsal, Lesson or Performance. The clock
  shows remaining hours and minutes. Tap it to finish early or add 30, 60 or
  120 minutes. Stopping the metronome does not end a session.
- **First Play** outside a session offers the same choices for three minutes.
  Accepting counts from that first Play. Dismiss or ignore the offer and
  nothing is recorded. The offer stays dismissed until the app is reopened.
- **Statistics** in ☰ Settings show completed session counts and time for
  today and all time, attributed to the local start date. Finishing early
  counts elapsed time. Otherwise the full planned duration counts, even
  with the app closed. An open app offers an extension at the deadline.
  Previously recorded playback statistics remain in the totals.
- **History** in ☰ Settings lists completed sessions, newest dates first.
  Use **+ Add session** for today or a past date, choose the type, and
  adjust the duration in 30-minute steps. To remove an entry, select
  **Delete** and then **Confirm**. Both actions update the totals without
  changing the active timer.

## Development

```bash
npm install
npm run dev      # dev server with hot reload
npm test         # unit and smoke tests (vitest)
npm run build    # static build in dist/ — deployable to any static hosting
```

Pushes to `main` are deployed to GitHub Pages automatically
(`.github/workflows/deploy.yml`: tests → build → publish).

### Timing tests

Run `npm test -- src/audio/engine.test.ts src/songs/media-beat.test.ts`
to check click scheduling and media sync with a controlled clock. The
seeded cases vary tempo, meter, subdivisions, timing offsets and timer
jitter. Other cases simulate stalled frames and tab sleep. These tests
check scheduled timestamps. Measuring speaker or Bluetooth latency
requires a physical device.

### Google sign-in and sync

1. In the [Firebase console](https://console.firebase.google.com/), create a
   project without billing, register a Web app and skip Hosting and Analytics.
2. Under Authentication → Sign-in method enable Google, select a support
   email and save. Under Authentication → Settings → Authorized domains
   add `localhost` for development and `mackushev.github.io` for Pages.
   Add `beat.js.org` when switching to that domain. Enter hostnames only.
3. Create the default Cloud Firestore database, Standard edition, in
   production mode. Choose a region near your users. In Firestore → Rules
   publish [firestore.rules](firestore.rules) for this dedicated project.
   The rules allow the authenticated owner to read, add and delete their
   own session records and to manage their own song library.
4. Copy `.env.example` to `.env.local`. Fill the four variables from Project
   settings → General → Your apps → SDK setup and configuration → Config.
   Use `apiKey`, `authDomain`, `projectId` and `appId` respectively.
   Restart Vite. These values are public client configuration. Never include
   service account credentials or OAuth client secrets.
5. For Pages, set the same four variables under repository Settings →
   Secrets and variables → Actions → Variables before building. Without
   these values, the app still records local practice and disables sign-in.

**Upgrading an existing project:** publish the updated [firestore.rules](firestore.rules)
before deploying Songs. Older rules may deny the song collection or reject
the optional `loops`, `grooves` and `extensions` maps or the private song order document.
Existing session records need no migration.

### Adding private features without changing Firestore rules

Use the signed-in user's UID for all paths. The current rules support the
following patterns without another rules release.

| Data | Where to store it |
|---|---|
| A personal collection such as rehearsal sets | `users/{uid}/private/sets/items/{setId}` and nested documents |
| A preference read by name | `users/{uid}/settings/{name}`. The existing `songOrder` document has a fixed format. |
| Extra song metadata | A feature key inside the optional `extensions` map on the song, such as `extensions.cues` |

These are user-writable values. Validate each feature's data when reading it
and update only its own fields. Keep roles, access grants and server-managed
values outside these paths. Shared libraries and changes to core song or
session constraints require a separate access review. Keep the recursive
match scoped to `private` so it cannot override checks on other documents.

To check sync, sign in on two browsers with the same account. Start a session
in one, extend it in the other, then finish it. Both should show one completed
session. Repeat offline and reconnect. Each start (type, local day, timestamp
and minutes), extension and early finish is a separate record under
`users/{uid}/sessions/{randomId}`. Manual sessions store day, type and
duration. Deletion removes the selected session and its associated records
in a single batch. Devices derive the same deadline without
writing timer ticks. Overlapping starts resolve to the earliest start.
Settings stay on the device. Guest records
move into the account only when the user chooses Import. Sign-out switches
back to guest totals. Firestore's offline cache can remain on the device
after sign-out, so use account sync only in a trusted browser profile.

For the optional integration tests, start the Firestore emulator on loopback
with project ID `demo-metronome` and this repo's rules, then run
`METRONOME_EMULATOR_PORT=8080 npm test -- firestore.test.ts`
using the emulator's port.

## Architecture

```
src/
├── main.ts              — wires the UI, the engine, the router, and the trainer together
├── state.ts             — Settings type, Store (subscriptions + localStorage persistence)
├── router.ts            — client-side routing: URL ↔ AppMode via History API + GoatCounter
├── trainer.ts           — pure speed-trainer logic (multi-stage tempo ramp)
├── gap-click.ts         — silent bars and transitions between gap cycles
├── practice/            — practice totals, local queue and optional Firebase adapter
├── songs/               — song and video validation, click settings and YouTube player
├── wake-lock.ts         — Screen Wake Lock helper for the stage view
├── audio/
│   ├── engine.ts        — playback lifecycle and lookahead scheduler
│   ├── poly-clock.ts    — polyrhythm pulse ordering, phase and display state
│   └── sounds.ts        — synthesized timbres (clicks + drum kit) via oscillators
├── content/
│   ├── manifest.ts      — loads exercise descriptors from public/content/
│   ├── navigation.ts    — filter / prev / next / random exercise navigation
│   └── types.ts         — exercise content types
└── ui/
    ├── circle.ts        — SVG circle: dots, beat sectors, jog-wheel dial, selectors, polyrhythm rings, trainer arc
    ├── beatbar.ts       — beat rectangles below the circle
    ├── controls.ts      — settings panel (sound, balance, volume, audio sync, speed-trainer stages, polyrhythm voices)
    ├── exercise-view.ts — exercise sheet display, filters, auto-advance, next-item preview
    └── stage-view.ts    — full-screen presentation overlay (big beat number, flash, wake lock)
```

### Key decisions

- **Sound scheduling** uses `AudioContext.currentTime` to schedule clicks
  about 120 ms ahead. After a stall the engine skips expired sounds and
  resumes on the beat grid. The audio offset shifts sound relative to
  that grid. Stage and exercise progress follow the current visual beat,
  so scheduling the next bar early never advances the exercise early.

- **Client-side routing** uses `history.pushState` / `replaceState` so mode
  switches change the URL without a page reload. On GitHub Pages a
  `404.html` (auto-copied from `index.html` at build time) catches direct
  navigation to sub-paths. The service worker's `navigateFallback` handles
  the same for offline mode.

- **State management** is a single `Store` class with immutable snapshots
  and a subscribe/notify pattern. All settings (including the active mode)
  are persisted to `localStorage` on every change. The URL takes precedence
  over localStorage on page load — if you open `/exercises`, you get the
  exercises view regardless of what was saved.
