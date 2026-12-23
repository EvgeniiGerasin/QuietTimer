# Quiet Timer

A minimalist Pomodoro timer built with plain HTML, CSS, and JavaScript. Black background, white digits, no accounts, analytics, backend, or external network requests.

- **Stack:** vanilla JS (ES2020+), HTML, CSS. No frameworks, bundlers, npm dependencies, or CDNs.
- **Running:** just open `index.html` — no build step.
- **Hosting:** GitHub Pages (`https://evgeniigerasin.github.io/QuietTimer/`), deployed from `main` by GitHub Actions. No build step.
- **PWA:** manifest, service worker, and icons included (optional part implemented).

## Screens and controls

1. **Setup** - enter a duration of 1-180 minutes, use the 1-minute-step time slider or one-tap presets in two rows (`1/2/3/5` and `15/25/50`), adjust digit opacity, start.
2. **Timer** — `MM:SS` countdown, pause/resume, reset, back to setup.
3. **Done** — session complete, repeat the same duration, 5/10/15 minute break, change time.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `Enter` in the input | Start a session |
| `Space` on the Timer screen | Pause / resume |
| `R` / `r` on the Timer screen | Reset to the full duration (paused) |
| `Esc` | Return to Setup |

`Space` is not intercepted while focus is in the input or on the Setup screen.

## Local development

### Option 1: no server

Open `index.html` by double-clicking it. The timer, sound, and localStorage work, but the service worker and PWA installation are disabled on `file://` (a browser limitation, not an app limitation).

### Option 2: local HTTP server (to test the PWA)

Any static server, for example Python's built-in one:

```powershell
python -m http.server 8000
```

Then open <http://localhost:8000>. The service worker and PWA installation require `https://` or `localhost`.

## Deploying to GitHub Pages

The repository needs no build: Page files live in the repository root. `.github/workflows/pages.yml` publishes the root on every push to `main` (and can be run manually via **Actions → Deploy to GitHub Pages → Run workflow**).

### One-time setup

1. Push the project to GitHub (see below).
2. In the repository: **Settings → Pages**.
3. **Source:** `GitHub Actions` (not "Deploy from a branch" — the workflow uploads the artifact itself).
4. Wait for the workflow run to finish; the site appears at `https://evgeniigerasin.github.io/QuietTimer/`.

All paths in the app are relative (`./sw.js`, `icons/…`, manifest `start_url: "./"`), so the site works from a project subpath and the service worker scope becomes `/QuietTimer/`. The empty `.nojekyll` file disables Jekyll processing, and GitHub Pages serves `manifest.webmanifest` with the correct `application/manifest+json` type — no extra headers are needed.

### Alternative: publish from a branch

Without a workflow: **Settings → Pages → Source: `Deploy from a branch` → `main` / `/ (root)`**. Each push to `main` then redeploys automatically.

### Publishing to GitHub

```powershell
git init
git add .
git commit -m "Quiet timer: vanilla JS Pomodoro PWA"
git branch -M main
git remote add origin https://github.com/EvgeniiGerasin/QuietTimer.git
git push -u origin main
```

After deployment the app is available at `https://evgeniigerasin.github.io/QuietTimer/`; the service worker and Wake Lock work only over HTTPS (GitHub Pages provides HTTPS automatically).

When changing cached assets, bump `CACHE_NAME` in `sw.js` (`quiet-timer-v11` → `v12`). GitHub Pages caches files on its CDN for up to 10 minutes, so a fresh deploy may take a few minutes to reach everyone.

## Structure

```text
/
├── index.html
├── style.css
├── app.js
├── manifest.webmanifest
├── sw.js
├── .nojekyll
├── .github/
│   └── workflows/
│       └── pages.yml
├── icons/
│   ├── icon-32.png
│   ├── icon-180.png
│   ├── icon-192.png
│   ├── icon-512.png
│   └── icon-maskable-512.png
└── README.md
```

## Timer logic

- The countdown is not decremented by an interval: every 200 ms it computes `remaining = endAt - Date.now()`.
- Pausing stores `remainingMs`; resuming recalculates `endAt = Date.now() + remainingMs`.
- Reset restores the current session duration and pauses the countdown (the toggle reads `Start`).
- When returning to the tab (`visibilitychange → visible`), time is synced from `endAt`, so the timer does not "freeze" in the background.
- The session is persisted in `localStorage`: a reload or an OS-killed tab restores the running timer, and if the deadline has already passed the session is marked complete once and counted in the stats.
- While running, the tab title shows the remaining time, e.g. `24:59 · Quiet Timer`; after completion it returns to `Quiet Timer`.
- Each character of the large timer is rendered in a fixed-width cell, so the digit `7` (which has a different width in Segoe UI Semibold) does not shift the block.

## Sound

Three sine tones `660 → 660 → 880 Hz`, ~220 ms each with 250 ms gaps, a 20 ms fade-in and a fade-out to `0.0001`. The `AudioContext` is created on the first session start (a user gesture) and reused. Web Audio errors are caught and never affect the timer.

## Wake Lock

The Screen Wake Lock API is used when available: requested on start/resume, released on pause, reset, return to Setup, and completion. When returning to a visible tab while running, the request is repeated. Without the API the app works without it.

## localStorage

| Key | Purpose |
|---|---|
| `quiet-timer:last-min` | Last duration started by the user |
| `quiet-timer:last-break` | Last selected break duration (5/10/15 minutes) |
| `quiet-timer:digit-opacity` | Last selected opacity of the large digits (20–100%) |
| `quiet-timer:stats` | Optional counter of completed sessions and minutes today |
| `quiet-timer:session` | Active session (`endAt`, remaining time, running flag) for restoring after a reload |

All keys are local and never sent anywhere. If storage is unavailable (private mode, browser restrictions), the app keeps working.

## Supported browsers

- Chrome / Edge / Opera — current versions.
- Firefox — current versions (PWA installation depends on the browser version).
- Safari on macOS and iOS — 15+; home-screen installation and service worker are supported.
- Mobile Chrome/Safari: layout verified at widths from 320 px and in landscape.

Uses `clamp()`, `min()`, `dvh`, flex `gap`, Web Audio, localStorage, and service worker. Basic fallback height values are provided for older browsers, but only current versions are guaranteed to work.

## Limitations

- **Sound** may be blocked until the first interaction with the site. The context is created on the "Start" click, so sound is available after a session starts; if autoplay is disabled in browser settings it may not play — the timer keeps working.
- **Wake Lock** is not supported by all browsers (Safari 16.4+, Chrome/Edge on Android/desktop, Firefox with limitations) and requires HTTPS and a visible tab. Without the API the screen may turn off according to system settings.
- **Background tab:** browsers throttle timers; the countdown stays accurate thanks to `endAt`, but sound and the transition to Done may be delayed until the tab is focused again.
- **System clock:** calculations rely on `Date.now()`. Changing the system time changes the timer.
- **PWA offline:** the app opens offline after the first successful visit (the service worker caches the shell). Navigation is network-first, so a new deploy is visible on the next load; offline the cached shell is used.
- **`file://`:** service worker and PWA installation are unavailable; everything else works.
- **Restoring a session** after a reload does not replay the completion sound, because audio requires a user gesture; the Done screen and stats are restored.
- **The session counter** is optional, counted locally, and includes completed breaks.

## Self-check

Verified in Chromium (Playwright) and WebKit (the Safari engine) with no console errors:

- start screen, autofocus and field selection, value 25 / last saved;
- presets 1/2/3/5 and 15/25/50 are shown in two rows and do not start the timer;
- release version `vYYYY.M.D` is displayed under the credits;
- starting a 30-minute session, countdown, pause/resume via `Space`, reset via `R` (pauses at the full duration), exit via `Esc`;
- reset leaves the timer paused at full duration with the toggle reading `Start`;
- reload during a running session restores the countdown; reload after the deadline shows Done once and records the session;
- input normalization: empty → 25, `0` → 1, `300` → 180, decimal rounding;
- completion: `00:00`, Done screen, `document.title` reset, three tones `660/660/880`, stats recorded;
- Done buttons: repeat session, 5/10/15 minute break, change time;
- time slider: 1-180 minutes in 1-minute steps, stays in sync with the number field and presets, and does not start the timer;
- digit opacity slider: live preview, 20-100%, persisted across reloads;
- keyboard hint hidden on touch devices;
- attribution footer (`Evgenii Gerasin · GitHub · Source`) sits at the bottom on every screen, its links open in a new tab, and it causes no overflow at 320×568 or 1440×900;
- time sync on `visibilitychange`;
- Wake Lock: request and release (via an API stub);
- service worker active, offline reload works, navigation is network-first, manifest valid (Chrome CDP: 0 errors);
- no scrolling or overflow at 320×568, 390×844, 844×390, 1280×720, 1440×900;
- opening via `file://` without console errors.

WebKit was separately checked for loading, autofocus, starting, pause/resume, reset, `Esc`, completion, and layout at 390×844. The headless WebKit build for Windows does not provide Web Audio, so sound was tested in Chromium; real Safari uses `webkitAudioContext`.

## License

MIT — see [LICENSE](LICENSE). No third-party libraries, fonts, or images are used; the icons were generated specifically for this project.
