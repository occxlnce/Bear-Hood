# Bear Hood

A knit bear-hood mascot that lives on your desktop.

![Bear Hood](model/previews/hero.png)

## What's here

| Folder | What it is |
| --- | --- |
| `desktop-pet/` | The **Bear Hood Pet** desktop app (Electron + three.js). A transparent, always-on-top window where the bear floats around, does tricks (jetpack flights, spins, flips, peeking), follows your cursor, naps when you're away, can be dragged, thrown and resized, and has an optional voice assistant ("Jarvis"). |
| `model/` | The 3D bear hood: Blender file, exported GLBs, the Blender Python scripts that build/texture/render it, and the original three.js viewer rig (`mascot-viewer.js`). |

## Run the desktop pet

Requires Node.js 20+.

```bash
cd desktop-pet
npm install
npm start            # bundles src/ into app/bundle.js and launches Electron
```

Build a release:

```bash
npm run dist:win     # Windows zip
npm run dist:mac     # macOS zips (Apple Silicon + Intel)
npm run dist:linux   # AppImage
```

### Controls

- Hover: it gets happy. Click: a random trick. Double-click: jetpack flight.
- Drag it anywhere; fling it and it bounces off the screen edges.
- Resize: hover, then drag the white corner handle (or scroll over it).
- **Ctrl+Alt+B** brings it back next to your mouse if it goes missing.
- Right-click it, or use the tray icon, for tricks, moods, size, graphics mode, launch at login and quit.

### Sombra: voice, wake word and awareness (optional)

- Say **"Sombra"** to wake it hands-free (Windows' built-in offline speech recognizer listens for the name only).
- Quick voice moves work offline: "Sombra, dance / flip / come here / go to sleep / get bigger…".
- Anything else goes to Gemini, which can open apps, search, set reminders, take notes, check the weather and move the pet.
- Awareness (Windows): it knows the app and window in front. With "Let Sombra see my screen" on, it can glance at the screen
  (never while password, banking or private windows are in front), and a "watching" tag shows on the pet.
- Toggles live in right-click > Jarvis.

### Voice assistant keys

API keys are never stored in this repo. The app reads them from a `.env` file in its user-data folder
(`%APPDATA%\Bear Hood Pet\.env` on Windows). Use the tray menu **Jarvis > Set up keys…** to create and open it.

### Layout

- `main.js`: main process (window, tray, settings, IPC, login item, shortcuts, diagnostics log)
- `preload.js`: safe bridge exposed to the page as `window.pet`
- `src/pet.js`: the behaviour "brain" (wandering, tricks, cursor reactions, drag/throw, resize, idle sleep)
- `src/mascot.js`: the three.js rig (eyes, lids, expressions, jetpack, particles)
- `src/talk.js`, `voice/`: the voice/chat add-on
- `assets/bear.glb`: the head model used by the app

## Rebuild the model

The scripts in `model/source/` run inside Blender (`blender -b -P model/source/build.py`, etc.). They read and write under `/tmp/w/`
(textures in `/tmp/w/tex`, output in `/tmp/w/out`), so change those paths before you run them.
