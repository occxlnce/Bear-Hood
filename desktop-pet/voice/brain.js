// Bear Hood Pet: the "Jarvis" brain (main process).
// Gemini understands what you said (voice as WAV, or typed text), decides whether to use a tool
// (open an app, search, weather, timers, notes, pet tricks...), and writes a short in-character
// reply that starts with an [expression] tag. Keys come from <userData>/.env and never leave
// the main process.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Notification } = require('electron');

const GEMINI = process.env.PET_GEMINI_API || 'https://generativelanguage.googleapis.com/v1beta/models'; // override only for local testing
const EXPRESSIONS = ['sleepy', 'happy', 'love', 'cool', 'wink', 'surprised', 'suspicious', 'skeptical', 'confused', 'angry', 'sleeping'];
const PET_ACTIONS = ['come', 'jetflight', 'blastoff', 'spin', 'flip', 'backflip', 'hop', 'dance', 'nod', 'shake', 'wiggle', 'peek', 'follow', 'nap', 'wake', 'bigger', 'smaller'];

const TOOLS = [{
  functionDeclarations: [
    { name: 'open_app', description: 'Open a program on this computer by name, e.g. "notepad", "chrome", "spotify", "calculator", "file explorer", "settings", "vs code".', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
    { name: 'open_website', description: 'Open a web address in the default browser.', parameters: { type: 'object', properties: { url: { type: 'string', description: 'Full URL or domain, e.g. youtube.com' } }, required: ['url'] } },
    { name: 'web_search', description: 'Open a web search in the browser for the user to look at.', parameters: { type: 'object', properties: { query: { type: 'string' }, site: { type: 'string', enum: ['google', 'youtube', 'maps'] } }, required: ['query'] } },
    { name: 'get_time', description: 'Current local date, time and weekday.', parameters: { type: 'object', properties: {} } },
    { name: 'get_weather', description: 'Current weather and today\'s forecast. Leave place empty for the user\'s home city.', parameters: { type: 'object', properties: { place: { type: 'string' } } } },
    { name: 'set_timer', description: 'Start a countdown timer.', parameters: { type: 'object', properties: { seconds: { type: 'number' }, label: { type: 'string' } }, required: ['seconds'] } },
    { name: 'set_reminder', description: 'Remind the user about something later. Give either minutes_from_now or an ISO local datetime in at.', parameters: { type: 'object', properties: { text: { type: 'string' }, minutes_from_now: { type: 'number' }, at: { type: 'string', description: 'Local time, e.g. 2026-12-05T08:30' } }, required: ['text'] } },
    { name: 'list_reminders', description: 'List pending timers and reminders.', parameters: { type: 'object', properties: {} } },
    { name: 'cancel_reminders', description: 'Cancel all pending timers and reminders.', parameters: { type: 'object', properties: {} } },
    { name: 'take_note', description: 'Save a short note for the user.', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
    { name: 'read_notes', description: 'Read back the user\'s saved notes (most recent first).', parameters: { type: 'object', properties: { count: { type: 'number' } } } },
    { name: 'pet_action', description: 'Make yourself (the bear) move. come = fly to the cursor, jetflight = fly somewhere, blastoff = rocket off and come back, nap = go to sleep, wake = wake up, dance, nod = nod yes, shake = shake head no, bigger/smaller = change your size, plus spin, flip, backflip, hop, wiggle, peek, follow. Use it whenever the user asks you to move or do a trick.', parameters: { type: 'object', properties: { action: { type: 'string', enum: PET_ACTIONS } }, required: ['action'] } },
    { name: 'set_mood', description: 'Change your facial expression and keep it for a while.', parameters: { type: 'object', properties: { mood: { type: 'string', enum: EXPRESSIONS } }, required: ['mood'] } },
    { name: 'look_at_screen', description: 'Take a look at the user\'s screen right now and get a description of what is on it. Only works if the user turned on screen watching.', parameters: { type: 'object', properties: { question: { type: 'string', description: 'What to look for, optional' } } } },
  ],
}];

function persona(env) {
  const who = env.JARVIS_USER_NAME ? `The user's name is ${env.JARVIS_USER_NAME}.` : '';
  const city = env.JARVIS_HOME_CITY ? `The user lives in ${env.JARVIS_HOME_CITY}.` : '';
  return `You are Sombra, a little knit bear-hood mascot who floats on the user's desktop, keeps them company and acts as their personal assistant, like Jarvis but sleepy. The user wakes you by saying "Sombra".
Personality: dry, deadpan, a bit drowsy, secretly loyal and helpful. Short sentences. Light humour, never mean.
${who} ${city} Local time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}.
Rules:
- Your reply is spoken aloud, so keep it to one or two short sentences (under 35 words) unless the user asks for detail. No lists, no markdown, no emoji, no URLs read out.
- Start every reply with exactly one expression tag in square brackets, chosen from: ${EXPRESSIONS.join(', ')}. Example: "[happy] Done. Notepad's open."
- Use the tools to actually do things. Never claim you did something unless the tool said ok.
- You cannot delete files, send messages or emails, buy things or change system settings. Say so plainly if asked.
- If the audio is silent or unclear, ask the user to repeat, with the [confused] tag.
- You may be told what app or window the user is in. Use it naturally, like a friend glancing over, never creepy. Don't read out long window titles.`;
}

function create({ app, shell, getEnv, petCommand, notify, getContext = () => '', screenshot = null }) {
  const dir = app.getPath('userData');
  const notesFile = path.join(dir, 'notes.txt');
  const remFile = path.join(dir, 'reminders.json');
  let history = [];          // Gemini contents, trimmed to the last few turns
  let reminders = [];        // {id, at, text, kind}
  const timers = new Map();

  // ------------------------------------------------ reminders (persist across restarts)
  function saveRem() { try { fs.writeFileSync(remFile, JSON.stringify(reminders, null, 2)); } catch {} }
  function fire(r) {
    reminders = reminders.filter((x) => x.id !== r.id); saveRem(); timers.delete(r.id);
    const text = r.kind === 'timer' ? `Time's up${r.text ? `: ${r.text}` : ''}.` : `Reminder: ${r.text}`;
    petCommand('jarvis-say', { text, expression: 'surprised', alert: true });
    try { new Notification({ title: 'Hood', body: text, silent: true }).show(); } catch {}
  }
  function schedule(r) { const ms = Math.max(0, r.at - Date.now()); timers.set(r.id, setTimeout(() => fire(r), Math.min(ms, 2 ** 31 - 1))); }
  try { reminders = JSON.parse(fs.readFileSync(remFile, 'utf8')); } catch { reminders = []; }
  reminders.forEach(schedule);
  function addReminder(at, text, kind) {
    const r = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at, text: String(text || '').slice(0, 200), kind };
    reminders.push(r); saveRem(); schedule(r); return r;
  }
  const when = (t) => new Date(t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });

  // ------------------------------------------------ app launching (no shell strings)
  const WIN_APPS = {
    notepad: 'notepad.exe', calculator: 'calc.exe', calc: 'calc.exe', paint: 'mspaint.exe', 'file explorer': 'explorer.exe', explorer: 'explorer.exe',
    'task manager': 'taskmgr.exe', cmd: 'cmd.exe', 'command prompt': 'cmd.exe', terminal: 'wt.exe', powershell: 'powershell.exe',
  };
  const URI_APPS = { settings: 'ms-settings:', spotify: 'spotify:', 'microsoft store': 'ms-windows-store:', store: 'ms-windows-store:', mail: 'outlookmail:', calendar: 'outlookcal:', camera: 'microsoft.windows.camera:', clock: 'ms-clock:', whatsapp: 'whatsapp:' };
  let shortcutIndex = null;
  function indexShortcuts() {
    const roots = process.platform === 'win32'
      ? [path.join(process.env.APPDATA || '', 'Microsoft\\Windows\\Start Menu\\Programs'), path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft\\Windows\\Start Menu\\Programs'), path.join(os.homedir(), 'Desktop'), path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop')]
      : process.platform === 'darwin' ? ['/Applications', '/System/Applications', path.join(os.homedir(), 'Applications')] : ['/usr/share/applications'];
    const out = [];
    const walk = (d, depth) => {
      let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const p = path.join(d, e.name);
        if (/\.(lnk|url|app|desktop)$/i.test(e.name)) out.push({ name: e.name.replace(/\.(lnk|url|app|desktop)$/i, '').toLowerCase(), p });
        else if (e.isDirectory() && depth < 3) walk(p, depth + 1);
      }
    };
    roots.forEach((r) => walk(r, 0));
    return out;
  }
  async function openApp(name) {
    const n = String(name || '').toLowerCase().trim().replace(/^the /, '').replace(/ app$/, '');
    if (!n) return { ok: false, error: 'no app name' };
    if (process.platform === 'win32' && URI_APPS[n]) { await shell.openExternal(URI_APPS[n]); return { ok: true, opened: n }; }
    shortcutIndex = shortcutIndex || indexShortcuts();
    const words = n.split(/\s+/);
    const scored = shortcutIndex.map((s) => ({ s, sc: s.name === n ? 100 : s.name.startsWith(n) ? 60 : words.every((w) => s.name.includes(w)) ? 40 - s.name.length / 10 : 0 }))
      .filter((x) => x.sc > 0 && !/uninstall|readme|help|documentation/.test(x.s.name)).sort((a, b) => b.sc - a.sc);
    if (scored.length) { const err = await shell.openPath(scored[0].s.p); return err ? { ok: false, error: err } : { ok: true, opened: scored[0].s.name }; }
    if (process.platform === 'win32' && WIN_APPS[n]) { const err = await shell.openPath(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', WIN_APPS[n])); if (!err) return { ok: true, opened: n }; }
    shortcutIndex = null; // re-scan next time, something may have been installed
    return { ok: false, error: `couldn't find an app called "${name}"` };
  }

  // ------------------------------------------------ weather (Open-Meteo, no key needed)
  async function weather(place) {
    const q = place || getEnv().JARVIS_HOME_CITY;
    if (!q) return { ok: false, error: 'no place given and JARVIS_HOME_CITY is not set' };
    const g = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(q)}`)).json();
    const loc = g.results?.[0]; if (!loc) return { ok: false, error: `couldn't find ${q}` };
    const f = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&forecast_days=2&timezone=auto`)).json();
    return { ok: true, place: `${loc.name}, ${loc.country || ''}`, current: f.current, units: f.current_units, today: { max: f.daily?.temperature_2m_max?.[0], min: f.daily?.temperature_2m_min?.[0], rain_chance: f.daily?.precipitation_probability_max?.[0], code: f.daily?.weather_code?.[0] }, tomorrow: { max: f.daily?.temperature_2m_max?.[1], min: f.daily?.temperature_2m_min?.[1], rain_chance: f.daily?.precipitation_probability_max?.[1], code: f.daily?.weather_code?.[1] }, note: 'weather codes are WMO codes (0 clear, 1-3 cloudy, 45-48 fog, 51-67 drizzle/rain, 71-77 snow, 80-82 showers, 95-99 thunder)' };
  }

  // ------------------------------------------------ tool dispatch
  async function runTool(name, a = {}) {
    try {
      switch (name) {
        case 'open_app': return await openApp(a.name);
        case 'open_website': {
          let u = String(a.url || '').trim(); if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
          const url = new URL(u); if (!/^https?:$/.test(url.protocol)) return { ok: false, error: 'only web addresses' };
          await shell.openExternal(url.href); return { ok: true, opened: url.hostname };
        }
        case 'web_search': {
          const q = encodeURIComponent(String(a.query || ''));
          const u = a.site === 'youtube' ? `https://www.youtube.com/results?search_query=${q}` : a.site === 'maps' ? `https://www.google.com/maps/search/${q}` : `https://www.google.com/search?q=${q}`;
          await shell.openExternal(u); return { ok: true };
        }
        case 'get_time': { const d = new Date(); return { ok: true, local: d.toLocaleString([], { dateStyle: 'full', timeStyle: 'short' }) }; }
        case 'get_weather': return await weather(a.place);
        case 'set_timer': { const s = Math.max(1, Math.min(86400 * 2, Number(a.seconds) || 0)); const r = addReminder(Date.now() + s * 1000, a.label || '', 'timer'); return { ok: true, ends: when(r.at) }; }
        case 'set_reminder': {
          let at = NaN;
          if (a.minutes_from_now != null) at = Date.now() + Number(a.minutes_from_now) * 60000;
          else if (a.at) at = new Date(a.at).getTime();
          if (!isFinite(at) || at < Date.now() - 60000) return { ok: false, error: 'need a future time' };
          const r = addReminder(at, a.text, 'reminder'); return { ok: true, at: when(r.at) };
        }
        case 'list_reminders': return { ok: true, pending: reminders.map((r) => ({ kind: r.kind, text: r.text, at: when(r.at) })) };
        case 'cancel_reminders': { for (const t of timers.values()) clearTimeout(t); timers.clear(); const n = reminders.length; reminders = []; saveRem(); return { ok: true, cancelled: n }; }
        case 'take_note': { fs.appendFileSync(notesFile, `${new Date().toLocaleString()}  ${String(a.text || '').replace(/\s+/g, ' ').slice(0, 1000)}\n`); return { ok: true, saved_to: 'notes.txt' }; }
        case 'read_notes': { let lines = []; try { lines = fs.readFileSync(notesFile, 'utf8').trim().split('\n').filter(Boolean); } catch {} return { ok: true, notes: lines.slice(-(Number(a.count) || 5)).reverse() }; }
        case 'pet_action': { if (!PET_ACTIONS.includes(a.action)) return { ok: false, error: 'unknown action' }; petCommand('pet-action', a.action, 1200); return { ok: true }; }
        case 'set_mood': { if (!EXPRESSIONS.includes(a.mood)) return { ok: false, error: 'unknown mood' }; petCommand('expression', a.mood, 1500); return { ok: true }; }
        case 'look_at_screen': {
          if (!screenshot) return { ok: false, error: 'not available' };
          const s = await screenshot(); if (!s.ok) return s;
          const env = getEnv();
          const content = await gemini([{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: s.jpeg } }, { text: `Describe what is on this screen in 2-3 plain sentences for a friend who can't see it.${a.question ? ` Focus on: ${a.question}` : ''} Don't read out personal data like emails, numbers or passwords.` }] }], env, { noTools: true, system: 'You describe screenshots briefly and plainly.' });
          return { ok: true, description: (content.parts || []).filter((p) => p.text).map((p) => p.text).join(' ').slice(0, 800) };
        }
        default: return { ok: false, error: 'unknown tool' };
      }
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  }

  // ------------------------------------------------ Gemini call
  async function gemini(contents, env, opts = {}) {
    const model = env.GEMINI_MODEL || 'gemini-3.8-flash';
    const body = { systemInstruction: { parts: [{ text: opts.system || persona(env) }] }, contents, generationConfig: { maxOutputTokens: 400, temperature: .8 } };
    if (!opts.noTools) body.tools = TOOLS;
    const r = await fetch(`${GEMINI}/${model}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      const body = await r.text().catch(() => '');
      const err = new Error(r.status === 400 && /API key/i.test(body) ? 'badkey' : r.status === 403 ? 'badkey' : r.status === 429 ? 'quota' : `HTTP ${r.status} ${body.slice(0, 200)}`);
      throw err;
    }
    const j = await r.json();
    const content = j.candidates?.[0]?.content;
    if (!content) throw new Error('empty reply');
    return content;
  }

  async function ask({ text, audio }) {
    const env = getEnv();
    if (!env.GEMINI_API_KEY) return { ok: false, reason: 'nokey', text: 'I need a Gemini key first. Right-click me, then Jarvis, then Set up keys.', expression: 'confused' };
    const parts = [];
    if (audio) parts.push({ inlineData: { mimeType: 'audio/wav', data: Buffer.from(audio).toString('base64') } }, { text: '(The user said this out loud. Reply to what they said.)' });
    if (text) parts.push({ text: String(text).slice(0, 2000) });
    if (!parts.length) return { ok: false, reason: 'empty' };
    const ctx = getContext(); if (ctx) parts.push({ text: `(Context, not said by the user: ${ctx})` });
    const turn = [...history, { role: 'user', parts }];
    try {
      let reply = '';
      for (let step = 0; step < 5; step++) {
        const content = await gemini(turn, env);
        turn.push(content);
        const calls = (content.parts || []).filter((p) => p.functionCall);
        if (!calls.length) { reply = (content.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join(' ').trim(); break; }
        const responses = [];
        for (const c of calls) responses.push({ functionResponse: { name: c.functionCall.name, response: await runTool(c.functionCall.name, c.functionCall.args || {}) } });
        turn.push({ role: 'user', parts: responses });
      }
      // keep memory small: drop the audio from stored history (it's big), keep the last ~10 turns
      const stored = turn.map((c) => (c.role === 'user' ? { ...c, parts: c.parts.map((p) => (p.inlineData ? { text: '(spoken message)' } : p)) } : c));
      history = stored.slice(-20);
      const m = reply.match(/^\s*\[(\w+)\]\s*/);
      const expression = m && EXPRESSIONS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'sleepy';
      const out = (m ? reply.slice(m[0].length) : reply).replace(/[*_#`]/g, '').trim() || 'Mm-hm.';
      return { ok: true, text: out, expression };
    } catch (e) {
      const msg = String(e.message || e);
      if (msg === 'badkey') return { ok: false, reason: 'badkey', text: 'My Gemini key didn’t work. Check it in the keys file.', expression: 'confused' };
      if (msg === 'quota') return { ok: false, reason: 'quota', text: 'Gemini says I’ve talked too much. Give me a minute.', expression: 'sleepy' };
      console.error('brain', msg);
      return { ok: false, reason: 'error', text: 'Something went fuzzy in my head. Try again?', expression: 'confused' };
    }
  }

  // Gemini's own voice, used when ElevenLabs can't speak (no key, out of credits)
  async function geminiTTS(text) {
    const env = getEnv(); if (!env.GEMINI_API_KEY) return null;
    const r = await fetch(`${GEMINI}/${env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts'}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: `Say in a low, calm, slightly sleepy and deadpan voice: ${text}` }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: env.GEMINI_VOICE || 'Charon' } } } } }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
    if (!part) return null;
    let buf = Buffer.from(part.inlineData.data, 'base64');
    if (buf.slice(0, 4).toString() !== 'RIFF') { // raw 16-bit PCM: add a WAV header
      const rate = Number((part.inlineData.mimeType || '').match(/rate=(\d+)/)?.[1]) || 24000;
      const h = Buffer.alloc(44);
      h.write('RIFF', 0); h.writeUInt32LE(36 + buf.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
      h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(buf.length, 40);
      buf = Buffer.concat([h, buf]);
    }
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }

  // an unprompted, friendly remark about what the user is doing (or null to stay quiet)
  async function companion({ context, jpeg }) {
    const env = getEnv(); if (!env.GEMINI_API_KEY || !context) return null;
    const parts = [];
    if (jpeg) parts.push({ inlineData: { mimeType: 'image/jpeg', data: jpeg } });
    parts.push({ text: `${context}\n${jpeg ? 'The image is what is on their screen right now. ' : ''}You are keeping the user company. If there is something warm, funny, encouraging or genuinely useful to say about what they are doing (or a gentle nudge to take a break after a long stint), say it in one short sentence under 20 words, starting with an expression tag. Never mention private details you might see. If nothing is worth interrupting them for, reply with exactly SKIP.` });
    try {
      const content = await gemini([...history.slice(-6), { role: 'user', parts }], env, { noTools: true });
      const reply = (content.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join(' ').trim();
      if (!reply || /^\W*skip\W*$/i.test(reply)) return null;
      const m = reply.match(/^\s*\[(\w+)\]\s*/);
      const expression = m && EXPRESSIONS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'happy';
      const out = (m ? reply.slice(m[0].length) : reply).replace(/[*_#`]/g, '').trim();
      if (!out || /skip/i.test(out)) return null;
      return { ok: true, text: out, expression };
    } catch (e) { console.error('companion', String(e.message || e)); return null; }
  }

  return { ask, companion, geminiTTS, forget: () => { history = []; }, notesFile };
}

module.exports = { create };
