# Glyph Studio

Turn photos and videos into colourful ASCII, word and braille art.

There are two tools here. Both use the same engine and read the same settings file.

| | `index.html` (in the browser) | `glyph.py` (command line) |
|---|---|---|
| Best for | Trying looks live and saving photos | Final videos and whole folders |
| Video | Live preview at 30 fps; records in real time | Renders every frame, keeps the original sound |
| Size | Up to 4K PNG | Any size |
| Needs | Any modern browser | Python 3.9+, numpy, opencv-python, Pillow, ffmpeg |

## Browser app

Open `index.html`, then drop in a photo or video.

- **Style:**
  - **ASCII** (shape-matched characters by default)
  - **Word** (text made of a repeating word)
  - **Vivid word** (the default): bold, saturated letters on a tinted backdrop, the look of the first Glyph Studio. Works for photos and video.
  - **Braille**
- **Look:** start with **Natural**. Use **Night** for dark or backlit shots, **Punchy** for more contrast and colour, and **Soft** for a painterly result. Open **Fine-tune** to adjust individual settings.
- **Compare:** drag the slider to see the original photo next to the glyph version.
- **Export:** saves PNG, text or HTML. With **Scale with size** selected, a 4K export uses more columns, not just bigger characters. **Save settings** writes a `glyph-settings.json` file that `glyph.py` can use.

## Command line

```
python glyph.py photo.jpg                          # PNG at 1920 px long side
python glyph.py clip.mp4 --mode braille            # MP4 with the original sound
python glyph.py clip.mp4 --mode ascii --size 3840  # 4K
python glyph.py D:/Camera -o out --settings glyph-settings.json   # whole folder, your saved look
```

Useful options:

| Option | Values |
|---|---|
| `--mode` | `vword` (vivid word, default), `ascii`, `word`, `braille` |
| `--look` | `natural`, `punchy`, `night`, `soft` |
| `--cols N` | Number of columns |
| `--bg` | `dark` or `light` |
| `--txt` | Also save plain text |
| `--mute` | Drop the sound |
| `--crf` | Video quality; lower is better. Default 18. |
| `--jobs` | Number of worker processes. By default this is picked from your CPU cores and free memory. |
| `--skip-existing` | Skip files that already have an output, so an interrupted batch picks up where it stopped |

To process videos copied from a phone, point it at the camera folder:

```
python glyph.py "D:/phone/DCIM/Camera" -o glyph-out --look natural --mode ascii
```

## Notes

- HEIC photos must be converted to JPG first.
- `fonts/JetBrainsMono-Bold.ttf` is the JetBrains Mono font, licensed under the SIL Open Font License (see `fonts/OFL.txt`). `glyph.py` uses it so that its characters match the browser app.
