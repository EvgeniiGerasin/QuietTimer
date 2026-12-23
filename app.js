(() => {
  'use strict';

  const BASE_TITLE = 'Quiet Timer';
  const LAST_MIN_KEY = 'quiet-timer:last-min';
  const LAST_BREAK_KEY = 'quiet-timer:last-break';
  const OPACITY_KEY = 'quiet-timer:digit-opacity';
  const STATS_KEY = 'quiet-timer:stats';
  const SESSION_KEY = 'quiet-timer:session';
  const DEFAULT_MIN = 25;
  const MIN_MIN = 1;
  const MAX_MIN = 180;
  const BREAK_MINUTES = [5, 10, 15];
  const DEFAULT_BREAK_MIN = 5;
  const MIN_OPACITY = 20;
  const MAX_OPACITY = 100;
  const DEFAULT_OPACITY = 100;
  const TICK_MS = 200;

  const els = {
    setup: document.getElementById('screen-setup'),
    timer: document.getElementById('screen-timer'),
    done: document.getElementById('screen-done'),
    form: document.getElementById('setup-form'),
    input: document.getElementById('minutes'),
    timeRange: document.getElementById('time-range'),
    timeValue: document.getElementById('time-value'),
    opacity: document.getElementById('digit-opacity'),
    opacityValue: document.getElementById('digit-opacity-value'),
    stats: document.getElementById('stats'),
    status: document.getElementById('a11y-status'),
    display: document.getElementById('timer-display'),
    toggle: document.getElementById('toggle-btn'),
    reset: document.getElementById('reset-btn'),
    change: document.getElementById('change-btn'),
    again: document.getElementById('again-btn'),
    breakOptions: Array.from(document.querySelectorAll('[data-break]')),
    doneChange: document.getElementById('done-change-btn'),
  };

  if (!els.setup || !els.timer || !els.done || !els.form || !els.input || !els.display) {
    return;
  }

  const state = {
    totalMs: 0,
    remainingMs: 0,
    endAt: 0,
    running: false,
    ticker: null,
  };

  let currentScreen = 'setup';
  let audioCtx = null;
  let wakeLock = null;
  let wakeLockPending = false;

  /* ---------- Helpers ---------- */

  function clampMinutes(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return DEFAULT_MIN;
    }
    return Math.min(MAX_MIN, Math.max(MIN_MIN, Math.round(number)));
  }

  function formatTime(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function plural(number, one, many) {
    return number === 1 ? one : many;
  }

  function storageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (_) {
      /* Storage may be unavailable (private mode, file://). */
    }
  }

  function storageRemove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (_) {
      /* Storage may be unavailable (private mode, file://). */
    }
  }

  function announce(message) {
    if (!els.status) return;
    els.status.textContent = message;
  }

  function readLastMinutes() {
    const raw = storageGet(LAST_MIN_KEY);
    if (raw === null || raw.trim() === '') {
      return DEFAULT_MIN;
    }
    const number = Number(raw);
    if (!Number.isFinite(number)) {
      return DEFAULT_MIN;
    }
    const rounded = Math.round(number);
    if (rounded < MIN_MIN || rounded > MAX_MIN) {
      return DEFAULT_MIN;
    }
    return rounded;
  }

  function saveLastMinutes(minutes) {
    storageSet(LAST_MIN_KEY, String(minutes));
  }

  function renderTimeSlider(minutes) {
    const safeMinutes = clampMinutes(minutes);

    if (els.timeRange) {
      els.timeRange.value = String(safeMinutes);
      els.timeRange.setAttribute(
        'aria-valuetext',
        `${safeMinutes} ${plural(safeMinutes, 'minute', 'minutes')}`
      );
    }
    if (els.timeValue) {
      els.timeValue.textContent = `${safeMinutes} min`;
    }

    return safeMinutes;
  }

  function readLastBreak() {
    const raw = storageGet(LAST_BREAK_KEY);
    if (raw === null || raw.trim() === '') {
      return DEFAULT_BREAK_MIN;
    }
    const number = Number(raw);
    if (!Number.isFinite(number)) {
      return DEFAULT_BREAK_MIN;
    }
    const rounded = Math.round(number);
    return BREAK_MINUTES.includes(rounded) ? rounded : DEFAULT_BREAK_MIN;
  }

  function saveLastBreak(minutes) {
    storageSet(LAST_BREAK_KEY, String(minutes));
  }

  function renderBreakOptions() {
    const minutes = readLastBreak();
    for (const button of els.breakOptions) {
      const active = Number(button.dataset.break) === minutes;
      button.setAttribute('aria-pressed', String(active));
    }
  }

  /* ---------- Session persistence ---------- */

  function saveSession() {
    if (currentScreen !== 'timer' || state.totalMs <= 0) return;

    storageSet(
      SESSION_KEY,
      JSON.stringify({
        totalMs: state.totalMs,
        remainingMs: state.remainingMs,
        endAt: state.endAt,
        running: state.running,
      })
    );
  }

  function clearSession() {
    storageRemove(SESSION_KEY);
  }

  function restoreSession() {
    const raw = storageGet(SESSION_KEY);
    if (!raw) return false;

    let data;
    try {
      data = JSON.parse(raw);
    } catch (_) {
      clearSession();
      return false;
    }

    const totalMs = Number(data && data.totalMs);
    const endAt = Number(data && data.endAt);
    const savedRemaining = Number(data && data.remainingMs);

    if (!Number.isFinite(totalMs) || totalMs <= 0) {
      clearSession();
      return false;
    }

    if (data.running) {
      if (!Number.isFinite(endAt)) {
        clearSession();
        return false;
      }

      /* A system clock change may push the deadline outside the session. */
      const left = Math.min(endAt - Date.now(), totalMs);

      state.totalMs = totalMs;

      if (left <= 0) {
        state.remainingMs = 0;
        state.endAt = 0;
        state.running = false;
        recordStats(totalMs);
        renderTime();
        showScreen('done');
        announce('Session complete.');
        clearSession();
        return true;
      }

      state.remainingMs = left;
      state.endAt = Date.now() + left;
      state.running = true;
      renderTime();
      updateToggle();
      showScreen('timer');
      startTicker();
      requestWakeLock();
      return true;
    }

    if (!Number.isFinite(savedRemaining) || savedRemaining <= 0) {
      clearSession();
      return false;
    }

    state.totalMs = totalMs;
    state.remainingMs = Math.min(savedRemaining, totalMs);
    state.endAt = 0;
    state.running = false;
    renderTime();
    updateToggle();
    showScreen('timer');
    return true;
  }

  function clampOpacity(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return DEFAULT_OPACITY;
    }
    return Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(number)));
  }

  function readDigitOpacity() {
    const raw = storageGet(OPACITY_KEY);
    if (raw === null || raw.trim() === '') {
      return DEFAULT_OPACITY;
    }
    return clampOpacity(raw);
  }

  function applyDigitOpacity(value) {
    const percent = clampOpacity(value);

    document.documentElement.style.setProperty('--digit-opacity', String(percent / 100));

    if (els.opacity) {
      els.opacity.value = String(percent);
    }
    if (els.opacityValue) {
      els.opacityValue.textContent = `${percent}%`;
    }

    return percent;
  }

  function todayKey() {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  }

  function emptyStats() {
    return { date: todayKey(), sessions: 0, minutes: 0 };
  }

  function readStats() {
    const raw = storageGet(STATS_KEY);
    if (!raw) {
      return emptyStats();
    }

    try {
      const data = JSON.parse(raw);
      if (
        !data ||
        data.date !== todayKey() ||
        !Number.isFinite(data.sessions) ||
        !Number.isFinite(data.minutes)
      ) {
        return emptyStats();
      }
      return {
        date: data.date,
        sessions: Math.max(0, Math.floor(data.sessions)),
        minutes: Math.max(0, Math.floor(data.minutes)),
      };
    } catch (_) {
      return emptyStats();
    }
  }

  function recordStats(totalMs) {
    const stats = readStats();
    stats.sessions += 1;
    stats.minutes += Math.round(totalMs / 60000);
    storageSet(STATS_KEY, JSON.stringify(stats));
  }

  function renderStats() {
    if (!els.stats) return;

    const stats = readStats();
    if (stats.sessions <= 0) {
      els.stats.hidden = true;
      els.stats.textContent = '';
      return;
    }

    const sessionsWord = plural(stats.sessions, 'session', 'sessions');
    const minutesWord = plural(stats.minutes, 'minute', 'minutes');
    els.stats.textContent =
      `Today: ${stats.sessions} ${sessionsWord} · ${stats.minutes} ${minutesWord}`;
    els.stats.hidden = false;
  }

  /* ---------- Screen switching ---------- */

  function focusInput() {
    try {
      els.input.focus({ preventScroll: true });
      els.input.select();
    } catch (_) {
      els.input.focus();
      els.input.select();
    }
  }

  function syncTitle() {
    document.title =
      currentScreen === 'timer'
        ? `${formatTime(state.remainingMs)} · ${BASE_TITLE}`
        : BASE_TITLE;
  }

  function showScreen(name) {
    currentScreen = name;

    els.setup.hidden = name !== 'setup';
    els.timer.hidden = name !== 'timer';
    els.done.hidden = name !== 'done';

    if (name === 'setup') {
      renderStats();
      syncTitle();
      focusInput();
      return;
    }

    if (name === 'done') {
      renderBreakOptions();
    }

    syncTitle();
    const target = name === 'timer' ? els.timer : els.done;
    try {
      target.focus({ preventScroll: true });
    } catch (_) {
      target.focus();
    }
  }

  /* ---------- Timer ---------- */

  function updateToggleLabel() {
    if (!els.toggle) return;

    if (state.running) {
      els.toggle.textContent = 'Pause';
      return;
    }

    els.toggle.textContent =
      state.remainingMs >= state.totalMs ? 'Start' : 'Resume';
  }

  function createTimeCell(character) {
    const cell = document.createElement('span');
    cell.className = character === ':' ? 'time-colon' : 'time-digit';
    cell.textContent = character;
    return cell;
  }

  function renderTime() {
    const text = formatTime(state.remainingMs);

    if (els.display.textContent === text && els.display.childElementCount > 0) {
      return;
    }

    if (els.display.childElementCount !== text.length) {
      const cells = [];
      for (const character of text) {
        cells.push(createTimeCell(character));
      }
      els.display.replaceChildren(...cells);
      return;
    }

    for (let index = 0; index < text.length; index += 1) {
      const cell = els.display.children[index];
      if (cell.textContent !== text[index]) {
        cell.textContent = text[index];
      }
    }
  }

  function stopTicker() {
    if (state.ticker !== null) {
      window.clearInterval(state.ticker);
      state.ticker = null;
    }
  }

  function startTicker() {
    stopTicker();
    state.ticker = window.setInterval(tick, TICK_MS);
  }

  function tick() {
    if (!state.running) return;

    const remaining = state.endAt - Date.now();
    if (remaining <= 0) {
      finishSession();
      return;
    }

    state.remainingMs = remaining;
    renderTime();
    syncTitle();
  }

  function updateToggle() {
    updateToggleLabel();
  }

  function startSession(minutes, options = {}) {
    const safeMinutes = clampMinutes(minutes);

    if (options.remember) {
      saveLastMinutes(safeMinutes);
    }

    stopTicker();
    ensureAudio();

    state.totalMs = safeMinutes * 60000;
    state.remainingMs = state.totalMs;
    state.endAt = Date.now() + state.totalMs;
    state.running = true;

    renderTime();
    updateToggle();
    showScreen('timer');
    startTicker();
    requestWakeLock();
    announce('');
    saveSession();
  }

  function pauseSession() {
    if (!state.running) return;

    state.remainingMs = Math.max(0, state.endAt - Date.now());
    if (state.remainingMs <= 0) {
      finishSession();
      return;
    }

    state.running = false;
    stopTicker();
    releaseWakeLock();
    renderTime();
    updateToggle();
    syncTitle();
    saveSession();
  }

  function resumeSession() {
    if (currentScreen !== 'timer' || state.running) return;

    if (state.remainingMs <= 0) {
      finishSession();
      return;
    }

    ensureAudio();
    state.endAt = Date.now() + state.remainingMs;
    state.running = true;
    updateToggle();
    startTicker();
    tick();
    requestWakeLock();
    saveSession();
  }

  function togglePause() {
    if (currentScreen !== 'timer') return;
    if (state.running) {
      pauseSession();
    } else {
      resumeSession();
    }
  }

  function resetTimer() {
    if (currentScreen !== 'timer' || state.totalMs <= 0) return;

    stopTicker();
    state.running = false;
    state.remainingMs = state.totalMs;
    state.endAt = 0;

    releaseWakeLock();
    renderTime();
    updateToggle();
    syncTitle();
    saveSession();
  }

  function finishSession() {
    stopTicker();
    state.running = false;
    state.remainingMs = 0;
    state.endAt = 0;

    releaseWakeLock();
    playChime();
    recordStats(state.totalMs);
    clearSession();
    announce('Session complete.');

    renderTime();
    showScreen('done');
  }

  function backToSetup() {
    const minutes =
      state.totalMs > 0 ? Math.round(state.totalMs / 60000) : readLastMinutes();

    stopTicker();
    state.running = false;
    state.remainingMs = 0;
    state.endAt = 0;
    releaseWakeLock();
    clearSession();
    announce('');

    const safeMinutes = clampMinutes(minutes);
    els.input.value = String(safeMinutes);
    renderTimeSlider(safeMinutes);
    showScreen('setup');
  }

  function normalizeInput() {
    const raw = els.input.value.trim();
    const number = Number(raw);
    const minutes =
      raw === '' || !Number.isFinite(number) ? DEFAULT_MIN : clampMinutes(number);

    els.input.value = String(minutes);
    renderTimeSlider(minutes);
    return minutes;
  }

  function startFromSetup() {
    const minutes = normalizeInput();
    startSession(minutes, { remember: true });
  }

  /* ---------- Audio ---------- */

  function ensureAudio() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    try {
      if (!audioCtx) {
        audioCtx = new AudioContextClass();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
    } catch (_) {
      audioCtx = null;
    }
  }

  function playChime() {
    if (!audioCtx) return;

    try {
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const tones = [
        { frequency: 660, offset: 0 },
        { frequency: 660, offset: 0.47 },
        { frequency: 880, offset: 0.94 },
      ];
      const startAt = audioCtx.currentTime + 0.03;
      const toneDuration = 0.22;

      for (const tone of tones) {
        const start = startAt + tone.offset;
        const end = start + toneDuration;
        const oscillator = audioCtx.createOscillator();
        const gain = audioCtx.createGain();

        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(tone.frequency, start);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.24, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);

        oscillator.connect(gain);
        gain.connect(audioCtx.destination);
        oscillator.start(start);
        oscillator.stop(end + 0.02);
      }
    } catch (_) {
      /* Sound is optional; never break the timer because of it. */
    }
  }

  /* ---------- Wake Lock ---------- */

  async function requestWakeLock() {
    if (!state.running || document.visibilityState !== 'visible') return;
    if (!('wakeLock' in navigator)) return;
    if (wakeLock !== null || wakeLockPending) return;

    wakeLockPending = true;
    try {
      const lock = await navigator.wakeLock.request('screen');

      if (!state.running || document.visibilityState !== 'visible') {
        try {
          await lock.release();
        } catch (_) {
          /* Ignore release failures. */
        }
        return;
      }

      wakeLock = lock;
      lock.addEventListener('release', () => {
        if (wakeLock === lock) {
          wakeLock = null;
        }
      });
    } catch (_) {
      /* API unavailable, denied, or page is not visible. */
    } finally {
      wakeLockPending = false;
    }
  }

  async function releaseWakeLock() {
    const lock = wakeLock;
    wakeLock = null;
    if (!lock) return;

    try {
      await lock.release();
    } catch (_) {
      /* Already released. */
    }
  }

  /* ---------- Events ---------- */

  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    startFromSetup();
  });

  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      startFromSetup();
    }
  });

  els.input.addEventListener('input', () => {
    const raw = els.input.value.trim();
    if (raw === '') return;

    const number = Number(raw);
    if (Number.isFinite(number)) {
      renderTimeSlider(number);
    }
  });

  if (els.timeRange) {
    els.timeRange.addEventListener('input', () => {
      const minutes = renderTimeSlider(els.timeRange.value);
      els.input.value = String(minutes);
    });
  }

  for (const button of document.querySelectorAll('[data-minutes]')) {
    button.addEventListener('click', () => {
      els.input.value = button.dataset.minutes || String(DEFAULT_MIN);
      renderTimeSlider(els.input.value);
    });
  }

  if (els.opacity) {
    els.opacity.addEventListener('input', () => {
      applyDigitOpacity(els.opacity.value);
    });
    els.opacity.addEventListener('change', () => {
      storageSet(OPACITY_KEY, String(applyDigitOpacity(els.opacity.value)));
    });
  }

  if (els.toggle) {
    els.toggle.addEventListener('click', togglePause);
  }
  if (els.reset) {
    els.reset.addEventListener('click', resetTimer);
  }
  if (els.change) {
    els.change.addEventListener('click', backToSetup);
  }
  if (els.again) {
    els.again.addEventListener('click', () => {
      startSession(state.totalMs / 60000);
    });
  }
  for (const button of els.breakOptions) {
    button.addEventListener('click', () => {
      const minutes = Number(button.dataset.break);
      const safeMinutes = BREAK_MINUTES.includes(minutes) ? minutes : DEFAULT_BREAK_MIN;

      saveLastBreak(safeMinutes);
      renderBreakOptions();
      startSession(safeMinutes);
    });
  }
  if (els.doneChange) {
    els.doneChange.addEventListener('click', backToSetup);
  }

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const target = event.target;
    const isEditable =
      target instanceof Element &&
      (target.matches('input, textarea, select') || target.isContentEditable);

    if (event.key === 'Escape') {
      if (currentScreen === 'setup') {
        if (isEditable) {
          target.blur();
        }
        return;
      }

      event.preventDefault();
      backToSetup();
      return;
    }

    if (isEditable) return;
    if (event.repeat) return;

    if (event.key === ' ' || event.code === 'Space') {
      if (currentScreen === 'timer') {
        event.preventDefault();
        togglePause();
      }
      return;
    }

    const isResetKey =
      event.code === 'KeyR' || event.key === 'r' || event.key === 'R';
    if (isResetKey && currentScreen === 'timer') {
      event.preventDefault();
      resetTimer();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') {
      releaseWakeLock();
      return;
    }

    if (state.running) {
      tick();
      requestWakeLock();
    }
  });

  window.addEventListener('pagehide', () => {
    releaseWakeLock();
  });

  window.addEventListener('pageshow', () => {
    if (state.running && document.visibilityState === 'visible') {
      tick();
      requestWakeLock();
    }
  });

  /* ---------- Initialization ---------- */

  const initialMinutes = readLastMinutes();
  els.input.value = String(initialMinutes);
  renderTimeSlider(initialMinutes);
  applyDigitOpacity(readDigitOpacity());
  renderStats();
  renderBreakOptions();
  updateToggleLabel();

  if (!restoreSession()) {
    showScreen('setup');
  }

  if (
    'serviceWorker' in navigator &&
    (window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1')
  ) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        /* Service worker is a progressive enhancement. */
      });
    });
  }
})();
