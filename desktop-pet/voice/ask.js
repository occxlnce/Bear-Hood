const q = document.getElementById('q');
document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); const t = q.value.trim(); if (t) { window.ask.send(t); q.value = ''; } });
addEventListener('keydown', (e) => { if (e.key === 'Escape') window.ask.close(); });
window.ask.onFocus(() => { q.focus(); q.select(); });
