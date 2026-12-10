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
- **Trip:** turn on **Psychedelic effects** for colour that flows in rainbow waves, a picture that breathes and melts, fading trails, and a pulse that follows the bass of the music. Each effect has its own slider. The music is analysed once when it loads, so the exported video reacts exactly like the preview. More controls in the same group:
  - **Subject focus** dims the background so the person stands out. In photos it finds the person automatically (MediaPipe, loaded the first time you use it); otherwise it follows the brighter parts. With a person found, the background also takes the opposite colours to the person, so a white T-shirt never blends into a white wall. Low values (about 25) keep the background bright.
  - **Song colour** turns the picture cool blue and purple in quiet parts and warm orange and red when the song builds.
  - **Slow zoom** pushes in over the whole song. Click the picture to choose where it zooms to.
  - **Fly in at the start** scatters the letters and assembles the picture over the first two seconds.
- **Video size:** **Quality** sets the file size. **Small file** (24 fps, low bitrate) suits phones and sharing; **720p** under **Size** makes it smaller again.
- **Photo + song:** open a photo, then **Add a song** (MP3, M4A, WAV…). **Export video** makes a video as long as the song, with the song as its sound.

## Lyrics sync

Open `sync.html` (on the live site: `/sync`). It makes word art whose text follows the lyrics or subtitles of your video.

- **Timed text:** load or paste an `.srt`, `.vtt` or `.lrc` file. Enhanced LRC word times (`<00:12.40>word`) are used too.
- **Plain text:** paste one line per row, press **Tap to sync**, and tap (or press Space) as each line or word starts. Finishing early keeps the rest; tap again to continue.
- **Show:** **Line** (the whole line fills the picture), **Word by word**, or **Karaoke** (the line fills the picture and the current word lights up).
- Fix timing with **Timing shift** (whole video) or **−** and **+** (one line). **Save .srt** and **Save .lrc** keep your timings.
- With **Psychedelic effects** on, **Lyric glow** makes each new line flash and the sung word (in Karaoke) shine white.
- **Between words** puts a space or a dot between the words, so the lyrics stay readable.
- **Punctuation** is left out of the picture by default: thin marks like `,` `'` and `?` repeat down the picture as faint diagonal stripes. Choose **Keep** to show them.
- **Big word** shows the word being sung, huge and glowing, in the middle or the lower third of the picture.
- Works with a photo too: open a photo, **Add a song**, and load the lyrics.
- **Export video** renders every frame with the right text and saves an MP4 with sound.

Both pages share `engine.js`, `app.js` and `style.css`. `sync.js` and `sync.css` belong to the sync page only.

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
