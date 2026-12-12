# 🎹 Anon — Score Editor & Piano Player

[**English**](README.md) · [**简体中文**](README.zh.md) · [**한국어**](README.ko.md) · [**日本語**](README.ja.md)

[GitHub](https://github.com/lasertsole/Anon) · [Wiki](https://github.com/lasertsole/Anon/wiki) · [Releases](https://github.com/lasertsole/Anon/releases/latest)

> A local-first score editor and piano player in your browser: open a score, edit the notes, and hear it played back at tempo.

## ✨ What Anon is

Anon is a small studio for one instrument. It draws a grand staff, lets you put notes on it with the mouse or the computer keyboard, and plays the result back with a real piano sound. Everything runs locally — no account, no upload, no cloud. Your scores are ordinary files on your own disk, and the app also ships as a desktop window.

## 🚀 What you can do

- **Write on the staff.** Click to add a note, drag a notehead up or down to change its pitch, slide it sideways to move it in the bar. Choose whole, half, quarter, eighth or sixteenth notes, and delete what you do not need.
- **Shape the performance.** Set the tempo in BPM, tie notes that ring across a barline, and lay out repeat signs the way a printed score does: `‖: :‖` passages, first and second endings, `D.C.` / `D.S.` with `al Fine` or `al Coda`, `To Coda`, the Coda sign and `Fine`. Playback follows the marks, so repeats actually repeat.
- **Keep your work.** Save a score as one `.anon.json` file and open it again later. The built-in library shows every score you keep there as a card — one click restores the full score, notes, tempo and marks included.
- **Work in your own language.** The interface is available in English, 简体中文, 日本語 and 한국어, and remembers your choice the next time you open it.
- **Listen to a real piece.** The library includes Beethoven's **Pathétique Sonata, Op.13, third movement** — all 210 bars, 2,375 notes, ♩=216 — engraved on two staves with changing clefs, beaming, accidentals, rests and dynamics.
- **Hear it played properly.** Audio is built on Tone.js with real instrument samples: Salamander grand piano, acoustic guitar, electric bass and an acoustic drum kit. Chords, sustain pedal, staccato and fermata all come through.

## 🖥️ Install

### Desktop app

Prebuilt installers are available on the [Releases](https://github.com/lasertsole/Anon/releases/latest) page. Linux ships a single self-contained AppImage (v0.1.2) that carries its own webview runtime — no thin `.deb` that depends on system WebKit/GTK. You can also build it yourself:

```bash
pnpm exec tauri build --bundles appimage
```

The AppImage is written to `src-tauri/target/release/bundle/`. It is the only Linux package we publish, so the complete runtime is in one file. On other platforms, build from source with the steps below.

### From source

You need **Node.js 20 or newer** and **pnpm**. Rust and the Tauri prerequisites are only needed for the desktop build.

```bash
git clone https://github.com/lasertsole/Anon.git
cd Anon
pnpm install
pnpm dev
```

Then open <http://localhost:3000>.

For the desktop window:

```bash
pnpm tauri dev      # development window
pnpm tauri build    # installable package
```

## 🧭 Quick start

1. Run `pnpm dev` and open the page — the editor loads with a short sample melody.
2. Press **▶ Play** to hear it, then change the **Tempo** or pick a different **Note value** and play again.
3. Add your own notes: press the keys `A`–`K`, or click **＋**; drag a notehead to move it, use **⌒** to tie it to the next note, **－** to delete it.
4. Open **Repeat signs** on the left and try _Apply example: ‖: 1. 2. :‖_ to see how playback order changes.
5. Click **Save score file** to keep your work, then visit **Score library** and open **Pathétique Op.13 · III** to watch and hear the full movement.

## ⌨️ Keyboard & controls

| Keys                                                | What they do                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `A` `W` `S` `E` `D` `F` `T` `G` `Y` `H` `U` `J` `K` | Play C4–C5 chromatically; with note input on, they also write the note onto the staff |

- **Top-left navigation** switches between **Editor**, **Score** and **Score library**.
- **Player bar** holds play/stop, tempo, note value, add, delete, tie and _reset to the sample melody_.
- **Score page** adds paging with **‹ ›**, a bar and dynamic-mark count, and **Save current score**.
- Typing inside a text field never triggers the piano keys.

## 📚 Credits

Anon was built by **Sherry**, the desktop agent from the [Sherry project](https://github.com/lasertsole/sherry_agent): the editor, repeat-sign playback, the four-language interface, the score-file library and the Pathétique engraving and playback all grew out of her work, and the notes behind them live in the [project Wiki](https://github.com/lasertsole/Anon/wiki).

The app is made with Nuxt and Vue, packaged with Tauri, and sounds through Tone.js.
