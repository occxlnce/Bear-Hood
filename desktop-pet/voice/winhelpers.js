// Bear Hood Pet: small Windows helpers that run as long-lived PowerShell processes and talk JSON lines.
//  - foreground: which app / window title is in front (polled locally every 2 s)
//  - wake: offline "Sombra" wake word + short voice commands, using Windows' built-in System.Speech
//    recognizer. Audio never leaves the computer; only a recognised phrase is reported.
// Scripts are written to <userData>/helpers because PowerShell can't read files inside app.asar.
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const FOREGROUND_PS1 = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class PetFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
"@
$last = ''
while ($true) {
  try {
    $h = [PetFg]::GetForegroundWindow()
    $sb = New-Object System.Text.StringBuilder 512
    [void][PetFg]::GetWindowText($h, $sb, 512)
    $procId = [uint32]0
    [void][PetFg]::GetWindowThreadProcessId($h, [ref]$procId)
    $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
    $name = if ($p) { $p.ProcessName } else { '' }
    $desc = ''
    if ($p) { try { $desc = $p.MainModule.FileVersionInfo.FileDescription } catch {} }
    $line = @{ t = 'fg'; app = $name; desc = $desc; title = $sb.ToString() } | ConvertTo-Json -Compress
    if ($line -ne $last) { [Console]::Out.WriteLine($line); [Console]::Out.Flush(); $last = $line }
  } catch {}
  Start-Sleep -Milliseconds 2000
}
`;

// commands are matched offline; anything else after "Sombra" goes to Gemini via the normal listen flow
const COMMANDS = {
  'come here': 'come', 'come': 'come', 'over here': 'come',
  'dance': 'dance', 'do a dance': 'dance', 'flip': 'flip', 'do a flip': 'flip', 'barrel roll': 'flip', 'backflip': 'backflip', 'do a backflip': 'backflip',
  'spin': 'spin', 'jump': 'hop', 'hop': 'hop', 'fly': 'jetflight', 'fly around': 'jetflight', 'blast off': 'blastoff', 'take off': 'blastoff',
  'go to sleep': 'nap', 'sleep': 'nap', 'take a nap': 'nap', 'wake up': 'wake', 'peek': 'peek', 'hide': 'peek', 'follow me': 'follow',
  'get bigger': 'bigger', 'bigger': 'bigger', 'get smaller': 'smaller', 'smaller': 'smaller',
  'be happy': 'mood:happy', 'be cool': 'mood:cool', 'be angry': 'mood:angry', 'i love you': 'mood:love', 'be quiet': 'quiet', 'stop': 'stop', 'nod': 'nod', 'shake your head': 'shake', 'wiggle': 'wiggle',
};

function wakePs1(names) {
  const words = names.map((n) => `'${n.replace(/'/g, "''")}'`).join(',');
  const cmds = Object.keys(COMMANDS).map((c) => `'${c}'`).join(',');
  return String.raw`
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Speech
  $recs = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
  if (-not $recs -or $recs.Count -eq 0) { [Console]::Out.WriteLine((@{ t = 'error'; error = 'no-recognizer' } | ConvertTo-Json -Compress)); exit 2 }
  $pick = $recs | Where-Object { $_.Culture.Name -like 'en-*' } | Select-Object -First 1
  if (-not $pick) { $pick = $recs[0] }
  $eng = New-Object System.Speech.Recognition.SpeechRecognitionEngine($pick)
  $names = New-Object System.Speech.Recognition.Choices
  foreach ($w in @(${words})) { $names.Add($w) }
  $cmds = New-Object System.Speech.Recognition.Choices
  foreach ($c in @(${cmds})) { $cmds.Add($c) }
  $gb = New-Object System.Speech.Recognition.GrammarBuilder
  $gb.Culture = $pick.Culture
  $gb.Append((New-Object System.Speech.Recognition.GrammarBuilder('hey')), 0, 1)
  $gb.Append($names)
  $gb.Append((New-Object System.Speech.Recognition.GrammarBuilder($cmds)), 0, 1)
  $g = New-Object System.Speech.Recognition.Grammar($gb); $g.Name = 'pet'
  $eng.LoadGrammar($g)
  # general dictation soaks up ordinary speech so it doesn't get forced into "Sombra"
  try { $d = New-Object System.Speech.Recognition.DictationGrammar; $d.Name = 'free'; $eng.LoadGrammar($d) } catch {}
  $eng.SetInputToDefaultAudioDevice()
  [Console]::Out.WriteLine((@{ t = 'ready'; culture = $pick.Culture.Name } | ConvertTo-Json -Compress)); [Console]::Out.Flush()
  while ($true) {
    $r = $eng.Recognize([TimeSpan]::FromSeconds(30))
    if ($r -and $r.Grammar -and $r.Grammar.Name -eq 'pet') {
      [Console]::Out.WriteLine((@{ t = 'heard'; text = $r.Text; conf = [math]::Round($r.Confidence, 3) } | ConvertTo-Json -Compress)); [Console]::Out.Flush()
    }
  }
} catch {
  [Console]::Out.WriteLine((@{ t = 'error'; error = $_.Exception.Message } | ConvertTo-Json -Compress)); exit 1
}
`;
}

function runner({ dir, name, script, onLine, log }) {
  let child = null, stopped = false, fails = 0, timer = null;
  const file = path.join(dir, name);
  function start() {
    if (stopped || process.platform !== 'win32') return;
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, '\ufeff' + script); } catch (e) { log?.(name, 'write failed', String(e)); return; }
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    child = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', file], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8'); let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line.startsWith('{')) { try { fails = 0; onLine(JSON.parse(line)); } catch {} } }
    });
    child.stderr.on('data', (d) => log?.(name, 'stderr', d.toString().slice(0, 300)));
    child.on('exit', (code) => {
      child = null; if (stopped) return;
      fails++; log?.(name, 'exited', code);
      if (fails > 5) { log?.(name, 'giving up'); return; }
      timer = setTimeout(start, Math.min(60000, 2000 * 2 ** fails));
    });
  }
  return {
    start() { stopped = false; if (!child) start(); },
    stop() { stopped = true; clearTimeout(timer); if (child) { try { child.kill(); } catch {} child = null; } },
    running: () => !!child,
  };
}

function create({ app, log }) {
  const dir = path.join(app.getPath('userData'), 'helpers');
  return {
    foreground: (onLine) => runner({ dir, name: 'foreground.ps1', script: FOREGROUND_PS1, onLine, log }),
    wake: (names, onLine) => runner({ dir, name: 'wake.ps1', script: wakePs1(names), onLine, log }),
    COMMANDS,
  };
}

module.exports = { create, COMMANDS, FOREGROUND_PS1, wakePs1 };
