// Bear Hood Pet: ElevenLabs voice (main process).
// The API key lives only in <userData>/.env on this computer. The renderer never sees it:
// it asks for audio by text over IPC, and gets back MP3 bytes. Every line is generated once
// and cached in <userData>/voice-cache, so the free plan's credits go a long way.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { PREFETCH_LINES } = require('./lines');

const API = process.env.PET_VOICE_API || 'https://api.elevenlabs.io/v1'; // override only for local testing
const MAX_CHARS = 220;            // never send long text
const NEW_LINES_PER_DAY = 150;    // safety cap on fresh generations (cached lines are free)

function create({ app, ipcMain, shell, getWindow, onChange }) {
  const dir = app.getPath('userData');
  const envFile = path.join(dir, '.env');
  const cfgFile = path.join(dir, 'voice.json');
  const cacheDir = path.join(dir, 'voice-cache');
  fs.mkdirSync(cacheDir, { recursive: true });

  let cfg = { muted: false, chatty: 'sometimes', voiceId: '', voiceName: '', skipped: [], day: '', made: 0 };
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')) }; } catch {}
  const saveCfg = () => { try { fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2)); } catch (e) { console.error(e); } };

  let env = {};
  let blocked = null;              // 'nokey' | 'badkey' | 'quota' | null
  let prefetching = false;

  function ensureEnvFile() {
    if (fs.existsSync(envFile)) return;
    fs.writeFileSync(envFile, [
      '# Bear Hood Pet voice (ElevenLabs)',
      '# 1. Paste your ElevenLabs API key after the = sign below.',
      '# 2. Save this file. The pet picks it up by itself within a few seconds.',
      'ELEVENLABS_API_KEY=',
      '',
      '# Optional: a voice ID from your ElevenLabs Voices page. Leave blank and the pet picks a deep premade voice.',
      'ELEVENLABS_VOICE_ID=',
      '',
      '# Optional: the model. Flash is the cheapest on credits.',
      'ELEVENLABS_MODEL=eleven_flash_v2_5',
      '',
      '# Jarvis brain (Google Gemini). Get a free key at aistudio.google.com, paste it after the = sign.',
      'GEMINI_API_KEY=',
      '',
      '# Optional: your name and home city (used for the weather), e.g. Johannesburg',
      'JARVIS_USER_NAME=',
      'JARVIS_HOME_CITY=',
      '',
      '# Optional: push-to-talk and typing hotkeys',
      'JARVIS_HOTKEY=Control+Space',
      'JARVIS_TYPE_HOTKEY=Control+Shift+Space',
      '',
    ].join('\r\n'));
  }
  function loadEnv() {
    ensureEnvFile();
    const out = {};
    try {
      for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    } catch {}
    const changed = out.ELEVENLABS_API_KEY !== env.ELEVENLABS_API_KEY || out.ELEVENLABS_VOICE_ID !== env.ELEVENLABS_VOICE_ID;
    const other = JSON.stringify(out) !== JSON.stringify(env);
    env = out;
    if (other && !changed) onChange?.();
    if (changed) {
      blocked = env.ELEVENLABS_API_KEY ? null : 'nokey';
      if (env.ELEVENLABS_VOICE_ID) { cfg.voiceId = env.ELEVENLABS_VOICE_ID; cfg.voiceName = ''; saveCfg(); }
      onChange?.();
      if (!blocked) setTimeout(prefetch, 1500);
    }
  }
  loadEnv();
  fs.watchFile(envFile, { interval: 2000 }, loadEnv);

  const key = () => env.ELEVENLABS_API_KEY || '';
  const model = () => env.ELEVENLABS_MODEL || 'eleven_flash_v2_5';
  const headers = () => ({ 'xi-api-key': key(), 'Content-Type': 'application/json' });

  // speakable text: drop stage directions and emoticons; empty means "nothing to say"
  function clean(text) {
    let t = String(text || '').replace(/\*([^*]+)\*/g, '$1...').replace(/@_@|[<>]_[<>]|\^_\^/g, '').replace(/\s+/g, ' ').trim();
    if (!/[a-z]/i.test(t)) return '';
    return t.slice(0, MAX_CHARS);
  }

  async function pickVoice() {
    if (cfg.voiceId) return cfg.voiceId;
    const r = await fetch(`${API}/voices`, { headers: headers() });
    if (r.status === 401) { blocked = 'badkey'; onChange?.(); throw new Error('badkey'); }
    if (!r.ok) throw new Error('voices ' + r.status);
    const { voices = [] } = await r.json();
    const score = (v) => {
      const l = v.labels || {}, d = `${l.description || ''} ${l.descriptive || ''} ${l.age || ''} ${v.description || ''}`.toLowerCase();
      return (v.category === 'premade' ? 4 : 0) + (String(l.gender).toLowerCase() === 'male' ? 3 : 0) + (/deep|low|gravel|husky|calm|chill|laid/.test(d) ? 2 : 0) + (/middle|old/.test(d) ? 1 : 0);
    };
    const pool = voices.filter((v) => !(cfg.skipped || []).includes(v.voice_id));
    const best = [...(pool.length ? pool : voices)].sort((a, b) => score(b) - score(a))[0];
    if (!best) throw new Error('no voices');
    cfg.voiceId = best.voice_id; cfg.voiceName = best.name || ''; saveCfg(); onChange?.();
    return cfg.voiceId;
  }

  const cachePath = (voiceId, text) => path.join(cacheDir, crypto.createHash('sha1').update(`${voiceId}|${model()}|${text}`).digest('hex') + '.mp3');

  async function synth(text, { fromPrefetch = false } = {}) {
    if (!key()) { blocked = 'nokey'; return { ok: false, reason: 'nokey' }; }
    if (blocked) return { ok: false, reason: blocked };
    const voiceId = await pickVoice();
    const file = cachePath(voiceId, text);
    if (fs.existsSync(file)) return { ok: true, file };
    const today = new Date().toDateString();
    if (cfg.day !== today) { cfg.day = today; cfg.made = 0; }
    if (cfg.made >= NEW_LINES_PER_DAY && !fromPrefetch) return { ok: false, reason: 'cap' };
    let r = await fetch(`${API}/text-to-speech/${voiceId}?output_format=mp3_44100_64`, {
      method: 'POST', headers: headers(),
      body: JSON.stringify({ text, model_id: model(), voice_settings: { stability: .55, similarity_boost: .75, style: .2, speed: .95 } }),
    });
    if (r.status === 400 || r.status === 422) { // model not available on this account: fall back once
      r = await fetch(`${API}/text-to-speech/${voiceId}?output_format=mp3_44100_64`, { method: 'POST', headers: headers(), body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' }) });
    }
    if (r.status === 401) { blocked = 'badkey'; onChange?.(); return { ok: false, reason: 'badkey' }; }
    if (r.status === 402 || r.status === 429) {
      const body = await r.text().catch(() => '');
      if (/quota|credit|limit/i.test(body) || r.status === 402) { blocked = 'quota'; onChange?.(); return { ok: false, reason: 'quota' }; }
      return { ok: false, reason: 'busy' };
    }
    if (!r.ok) return { ok: false, reason: 'error', msg: `HTTP ${r.status}` };
    const buf = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(file, buf);
    cfg.made++; saveCfg();
    return { ok: true, file };
  }

  let fallback = null; // (text) => ArrayBuffer | null, e.g. Gemini's own voice
  async function speak(text) {
    const t = clean(text);
    if (!t) return { ok: false, reason: 'silent' };
    if (cfg.muted) return { ok: false, reason: 'muted' };
    let res;
    try { res = await synth(t); } catch (e) { res = { ok: false, reason: e.message === 'badkey' ? 'badkey' : 'error', msg: String(e.message || e) }; }
    if (res.ok) { const b = fs.readFileSync(res.file); return { ok: true, audio: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; }
    if (fallback && res.reason !== 'silent') {
      // cache the backup voice too, so repeated lines cost nothing
      const f = path.join(cacheDir, 'g_' + crypto.createHash('sha1').update(t).digest('hex') + '.wav');
      if (fs.existsSync(f)) { const b = fs.readFileSync(f); return { ok: true, audio: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), backup: true }; }
      try { const a = await fallback(t); if (a) { fs.writeFileSync(f, Buffer.from(a)); return { ok: true, audio: a, backup: true }; } } catch (e) { console.error('backup voice', e); }
    }
    return res;
  }

  // generate every built-in line once in the background (a few thousand characters in total)
  async function prefetch() {
    if (prefetching || !key() || blocked) return;
    prefetching = true;
    try {
      for (const line of PREFETCH_LINES) {
        const t = clean(line); if (!t) continue;
        const res = await synth(t, { fromPrefetch: true }).catch(() => ({ ok: false }));
        if (!res.ok && ['nokey', 'badkey', 'quota'].includes(res.reason)) break;
        await new Promise((ok) => setTimeout(ok, 350));
      }
    } finally { prefetching = false; onChange?.(); }
  }
  function cachedCount() {
    if (!cfg.voiceId) return 0;
    return PREFETCH_LINES.filter((l) => { const t = clean(l); return t && fs.existsSync(cachePath(cfg.voiceId, t)); }).length;
  }

  const publicCfg = () => ({ muted: cfg.muted, chatty: cfg.chatty, ready: (!!key() && !blocked) || !!(fallback && env.GEMINI_API_KEY), blocked });
  function push() { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send('voice-config', publicCfg()); }

  ipcMain.handle('voice:speak', (_e, text) => speak(text));
  ipcMain.handle('voice:config', () => publicCfg());

  function statusLabel() {
    if (blocked === 'nokey') return 'No voice key yet';
    if (blocked === 'badkey') return 'Voice key didn’t work';
    if (blocked === 'quota') return 'Out of voice credits for now';
    return `Voice: ${cfg.voiceName || 'ready'}${prefetching ? ' (downloading lines…)' : ''}`;
  }

  function menuItems(send, extra = { top: [], bottom: [] }) {
    return [{
      label: 'Jarvis', submenu: [
        ...extra.top,
        { label: statusLabel(), enabled: false },
        { label: 'Say something random', enabled: !cfg.muted, click: () => send('voice-chatter', null) },
        { label: 'Mute voice', type: 'checkbox', checked: cfg.muted, click: (i) => { cfg.muted = i.checked; saveCfg(); push(); onChange?.(); } },
        { label: 'How often it talks', submenu: [['rarely', 'Rarely'], ['sometimes', 'Sometimes'], ['often', 'Often']].map(([k, l]) => ({ label: l, type: 'radio', checked: cfg.chatty === k, click: () => { cfg.chatty = k; saveCfg(); push(); onChange?.(); } })) },
        { type: 'separator' },
        { label: 'Set up keys…', click: () => { ensureEnvFile(); if (process.platform === 'win32') require('child_process').execFile('notepad.exe', [envFile], () => {}); else shell.openPath(envFile); } },
        ...extra.bottom,
        { label: `Voice lines saved: ${cachedCount()} of ${PREFETCH_LINES.length}`, enabled: false },
        { label: 'Pick a new voice', enabled: !!key() && !env.ELEVENLABS_VOICE_ID, click: () => { cfg.skipped = [...(cfg.skipped || []), cfg.voiceId].filter(Boolean).slice(-20); cfg.voiceId = ''; cfg.voiceName = ''; saveCfg(); blocked = key() ? null : 'nokey'; prefetch(); } },
      ],
    }];
  }

  return { menuItems, push, prefetch, getEnv: () => env, setFallback: (f) => { fallback = f; push(); } };
}

module.exports = { create };
