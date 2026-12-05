// Bear Hood Pet: awareness + companionship (main process).
// Knows which app/window is in front (local only), optionally glances at the screen, and every so often
// asks Gemini for a short in-character comment about what the user is up to. Everything here is opt-in
// from the tray menu, and the pet shows an eye badge while screen-watching is on.
const path = require('path');
const fs = require('fs');
const { desktopCapturer, powerMonitor, screen } = require('electron');

// never send screenshots while these are in front
const PRIVATE = /password|1password|bitwarden|keepass|lastpass|dashlane|bank|banking|paypal|wallet|login|sign in|log in|inprivate|incognito|private browsing|authenticator|otp|verify|credit card|checkout|\.env|secret/i;

function create({ app, helpers, log, onChange }) {
  const cfgFile = path.join(app.getPath('userData'), 'aware.json');
  let cfg = { apps: true, screen: false, wake: true, companion: 'sometimes' };
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')) }; } catch {}
  const save = () => { try { fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2)); } catch {} };

  // ------------------------------------------------ activity
  let cur = null;               // { app, desc, title, since }
  const recent = [];            // finished stints: { app, desc, title, mins, at }
  const SELF = /^(bear hood pet|electron)$/i;
  function onFg(m) {
    if (m.t !== 'fg' || SELF.test(m.app || '')) return;
    const now = Date.now();
    if (cur && (cur.app !== m.app || cur.title !== m.title)) {
      const mins = (now - cur.since) / 60000;
      if (mins > .25) { recent.unshift({ app: cur.app, desc: cur.desc, title: cur.title, mins: Math.round(mins * 10) / 10, at: cur.since }); recent.length = Math.min(recent.length, 15); }
      if (cur.app !== m.app) switchedAt = now;
    }
    if (!cur || cur.app !== m.app || cur.title !== m.title) cur = { app: m.app, desc: m.desc, title: String(m.title || '').slice(0, 200), since: now };
  }
  let switchedAt = 0;
  const fg = helpers.foreground(onFg);

  function label(x) { return `${x.desc || x.app}${x.title ? ` ("${x.title}")` : ''}`; }
  function context() {
    if (!cfg.apps || !cur) return '';
    const mins = Math.round((Date.now() - cur.since) / 60000);
    const idle = powerMonitor.getSystemIdleTime();
    const lines = [`Right now the user is in ${label(cur)}, for about ${mins} minute${mins === 1 ? '' : 's'}.`];
    if (idle > 60) lines.push(`They have been away from the keyboard for ${Math.round(idle / 60)} minutes.`);
    const earlier = recent.slice(0, 5).map((r) => `${label(r)} for ${r.mins} min`);
    if (earlier.length) lines.push(`Before that: ${earlier.join('; ')}.`);
    lines.push(`Local time: ${new Date().toLocaleString([], { weekday: 'long', hour: '2-digit', minute: '2-digit' })}.`);
    return lines.join(' ');
  }

  // ------------------------------------------------ screen
  let lastShotAt = 0;
  async function screenshot() {
    if (!cfg.screen) return { ok: false, error: 'screen watching is turned off in the menu' };
    if (cur && PRIVATE.test(`${cur.app} ${cur.desc} ${cur.title}`)) return { ok: false, error: 'private window in front, not looking' };
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const w = 1280, h = Math.round(w * d.size.height / d.size.width);
    const srcs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } });
    const src = srcs.find((s) => String(s.display_id) === String(d.id)) || srcs[0];
    if (!src || src.thumbnail.isEmpty()) return { ok: false, error: 'could not capture the screen' };
    lastShotAt = Date.now(); onChange?.({ glance: true });
    return { ok: true, jpeg: src.thumbnail.toJPEG(60).toString('base64') };
  }

  // ------------------------------------------------ companion loop
  const GAP = { off: Infinity, rarely: 20, sometimes: 8, often: 3 }; // minutes between unprompted comments
  let lastTalk = Date.now(), lastSeenKey = '';
  let companionFn = null;       // set by jarvis: async ({context, jpeg}) => reply|null
  let busy = false;
  setInterval(async () => {
    if (busy || !companionFn || !cfg.apps || cfg.companion === 'off' || !cur) return;
    const idle = powerMonitor.getSystemIdleTime();
    if (idle > 120) return;                                   // they're away; the pet naps anyway
    const gapMin = GAP[cfg.companion] ?? 8;
    const since = (Date.now() - lastTalk) / 60000;
    const key = `${cur.app}|${cur.title}`;
    const fresh = key !== lastSeenKey && Date.now() - switchedAt > 20000; // settled into something new
    const longStint = (Date.now() - cur.since) / 60000 > 45 && since > gapMin * 2;
    if (since < gapMin || !(fresh || longStint || since > gapMin * 3)) return;
    busy = true; lastTalk = Date.now(); lastSeenKey = key;
    try {
      let jpeg = null;
      if (cfg.screen) { const s = await screenshot().catch(() => null); if (s?.ok) jpeg = s.jpeg; }
      await companionFn({ context: context(), jpeg });
    } catch (e) { log?.('companion', String(e)); } finally { busy = false; }
  }, 30000);

  function apply() {
    if (cfg.apps && process.platform === 'win32') fg.start(); else fg.stop();
  }
  apply();

  function set(patch) { Object.assign(cfg, patch); save(); apply(); onChange?.({}); }

  return {
    cfg: () => ({ ...cfg }),
    set,
    context,
    screenshot,
    current: () => cur,
    watching: () => !!cfg.screen,
    setCompanion: (f) => { companionFn = f; },
    noteTalk: () => { lastTalk = Date.now(); },
    lastShotAt: () => lastShotAt,
    stop: () => fg.stop(),
  };
}

module.exports = { create, PRIVATE };
