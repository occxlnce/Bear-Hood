// Bear Hood Pet: plays the ElevenLabs voice for whatever the pet says, puffs the knit over its
// mouth in time with the audio, and makes it chat now and then. The key and the API calls stay
// in the main process (voice/voice.js); this side only gets MP3 bytes back.
import { IDLE_LINES } from '../voice/lines.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const GAPS = { rarely: [150, 320], sometimes: [60, 150], often: [25, 60] };

export function setupTalk({ m, say, isBusy, act }) {
  const voice = window.pet.voice;
  if (!voice) return { speak() {}, chatter() {}, listen() {}, reply() {}, thinking() {}, stop() {} };
  let cfg = { muted: false, chatty: 'sometimes', ready: false };
  voice.config().then((c) => { cfg = c; }).catch(() => {});
  voice.onConfig((c) => { cfg = c; });

  let ctx = null, analyser = null, data = null, playing = null;
  const bubble = document.getElementById('bubble');

  function audio() {
    if (!ctx) {
      ctx = new AudioContext();
      analyser = ctx.createAnalyser(); analyser.fftSize = 512; data = new Uint8Array(analyser.fftSize);
      analyser.connect(ctx.destination);
    }
    return ctx;
  }

  function stop() { if (playing) { try { playing.stop(); } catch {} playing = null; m.setTalk?.(0); } }
  async function speak(text, { force = false } = {}) {
    if (cfg.muted || !cfg.ready || (playing && !force)) return;
    let r;
    try { r = await voice.speak(text); } catch { return; }
    if (!r || !r.ok) return;
    if (force) stop(); else if (playing) return;
    const ac = audio();
    if (ac.state === 'suspended') await ac.resume().catch(() => {});
    let buf;
    try { buf = await ac.decodeAudioData(r.audio); } catch { return; }
    const src = ac.createBufferSource(); src.buffer = buf; src.connect(analyser);
    playing = src;
    const until = performance.now() + buf.duration * 1000 + 600;
    const loop = () => {
      if (playing !== src) return;
      analyser.getByteTimeDomainData(data);
      let sum = 0; for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
      m.setTalk?.(clamp(Math.sqrt(sum / data.length) * 5.5, 0, 1));
      if (performance.now() < until) bubble.classList.add('on'); // keep the bubble up while it talks
      requestAnimationFrame(loop);
    };
    const ended = new Promise((ok) => { src.onended = () => { if (playing === src) playing = null; m.setTalk?.(0); setTimeout(() => { if (!playing) bubble.classList.remove('on'); }, 600); ok(); }; });
    src.start(); loop();
    return ended;
  }

  // random chatter when it isn't busy
  let next = rand(...GAPS.sometimes);
  function chatter() { if (playing) return; say(pick(IDLE_LINES), 4); }
  setInterval(() => {
    if (cfg.muted || !cfg.ready) return;
    next -= 1;
    if (next > 0) return;
    next = rand(...(GAPS[cfg.chatty] || GAPS.sometimes));
    if (!isBusy() && !playing && m.state().expression !== 'sleeping') chatter();
  }, 1000);

  // ---------------------------------------------------------------- Jarvis: listen, think, reply
  let rec = null;
  async function listen(opts = {}) {
    if (rec) { if (!opts.wake) rec.finish(); return; }   // pressing the hotkey again stops early
    stop();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }); }
    catch { reply({ text: 'I can’t hear you. Check that the microphone is allowed for apps in Windows settings.', expression: 'confused' }); return; }
    const ac = audio(); if (ac.state === 'suspended') await ac.resume().catch(() => {});
    const srcNode = ac.createMediaStreamSource(stream);
    const proc = ac.createScriptProcessor(4096, 1, 1);
    const chunks = []; let heard = false, quiet = 0, total = 0;
    const done = new Promise((ok) => {
      const finish = (cancel = false) => {
        if (!rec) return; rec = null;
        try { proc.disconnect(); srcNode.disconnect(); } catch {}
        stream.getTracks().forEach((t) => t.stop());
        ok(cancel || !heard ? null : chunks);
      };
      rec = { finish: () => finish(false) };
      proc.onaudioprocess = (e) => {
        const d = e.inputBuffer.getChannelData(0); chunks.push(new Float32Array(d));
        let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
        const rms = Math.sqrt(sum / d.length), secs = d.length / ac.sampleRate; total += secs;
        if (rms > .02) { heard = true; quiet = 0; } else quiet += secs;
        m.setTalk?.(0);
        if ((heard && quiet > 1.3) || total > 15 || (!heard && total > 6)) finish(false);
      };
    });
    srcNode.connect(proc); proc.connect(ac.destination);   // ScriptProcessor needs a sink; it outputs silence
    act(async (c) => {
      m.setExpression('surprised'); say(opts.wake ? 'Yes? I’m listening…' : 'Listening…', 16, true);
      if (opts.wake) c.trick('hop', .6).catch(() => {});
      const pcm = await done;
      if (!pcm) { m.setExpression('confused'); say('Didn’t catch that.', 2, true); await c.wait(2); m.setExpression('sleepy'); return; }
      m.setExpression('confused'); say('Hmm…', 30, true);
      const wav = toWav(pcm, ac.sampleRate, 16000);
      let res; try { res = await window.pet.brain.ask({ audio: wav }); } catch (e) { res = { text: 'My brain froze. Try again?', expression: 'confused' }; }
      await speakReply(c, res);
    });
  }

  async function speakReply(c, res) {
    if (!res || !res.text) return;
    m.setExpression(res.expression || 'sleepy');
    const words = res.text.split(/\s+/).length;
    say(res.text, Math.max(3, words * .42 + 1.5), true);
    if (res.alert) await c.trick('hop', .8).catch(() => {});
    await Promise.race([speak(res.text, { force: true }), c.wait(Math.max(3, words * .5 + 2))]);
    await c.wait(1.2);
    m.setExpression('sleepy');
  }
  function reply(res) { act((c) => speakReply(c, res)); }
  function thinking(arg) { act(async (c) => { m.setExpression('confused'); say('Hmm…', 30, true); await c.wait(30); }); }

  return { speak, chatter, listen, reply, thinking, stop };
}

// 16-bit mono WAV at `rate`, from Float32 chunks at `inRate`
function toWav(chunks, inRate, rate) {
  const len = chunks.reduce((a, c) => a + c.length, 0), all = new Float32Array(len); let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  const n = Math.floor(len * rate / inRate), pcm = new Int16Array(n), step = inRate / rate;
  for (let i = 0; i < n; i++) { // simple box-filter downsample
    const a = Math.floor(i * step), b = Math.min(len, Math.floor((i + 1) * step)); let s = 0;
    for (let j = a; j < b; j++) s += all[j]; const v = s / Math.max(1, b - a);
    pcm[i] = Math.max(-1, Math.min(1, v)) * 32767;
  }
  const buf = new ArrayBuffer(44 + pcm.byteLength), d = new DataView(buf);
  const w = (p, s) => { for (let i = 0; i < s.length; i++) d.setUint8(p + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); d.setUint32(4, 36 + pcm.byteLength, true); w(8, 'WAVE'); w(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, 'data'); d.setUint32(40, pcm.byteLength, true);
  new Int16Array(buf, 44).set(pcm);
  return buf;
}
