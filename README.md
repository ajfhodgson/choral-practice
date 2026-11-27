# Choir rehearsal player

A small web page for learning a choral piece: one MP3 per track, a tick box and volume slider for each,
a pitch-preserving speed control, and an A-B loop. Setting either loop point enables looping; **Clear**
removes both points and disables it. An unset start or end means the beginning or end of the piece.

The approach is modelled on Andrew Pierce's Handel *Dixit Dominus* rehearsal player
(https://polypolis.com/music/dixit-dominus/), using the architecture notes he publishes
under CC BY 4.0. `player.js` and `player.css` here are independent code, not copies of his.
**Please keep the credit line in `index.html`.**

## Files

    index.html            the page (no need to edit)
    player.css            styling
    player.js             the player
    vendor/soundtouch/    the speed-control library (leave alone)

Music lives in a separate, Pages-enabled repository, for example `ccs-pieces-1`.
Open a piece by naming its repository and folder in the address:

    https://ajfhodgson.github.io/choral-practice/?ccs-pieces-1/dixit

This loads `https://ajfhodgson.github.io/ccs-pieces-1/dixit/metadata.json`.
If the address is missing or invalid, or the metadata cannot be found, the page shows a warning instead.
Repository and folder names are case-sensitive.

## Adding a piece

1. In the current content repository, make a folder for the piece and put the MP3s in it.
2. Add `metadata.json` in that folder. Each `file` must be a filename in the same folder:

        {
          "title": "Dixit Dominus I",
          "subtitle": "",
          "credits": [
            "Choralia"
          ],
          "stems": [
            { "key": "tutti",   "file": "dixit-all.mp3" },
            { "key": "soprano", "file": "dixit-sop1.mp3" },
            { "key": "alto",    "file": "dixit-alto.mp3" },
            { "key": "tenor",   "file": "dixit-tenor.mp3" },
            { "key": "bass",    "file": "dixit-bass.mp3" }
          ]
        }

3. Enable GitHub Pages for the content repository, then link singers to
   `https://ajfhodgson.github.io/choral-practice/?ccs-pieces-1/dixit`.

Notes on the file:

- `file` paths are resolved relative to that folder's `metadata.json`; use filenames, not paths.
- The label shown for a track is its `key` with a capital letter.
- `subtitle` and `credits` may be empty.
- Everything else is fixed in the code, at the top of `player.js`: the top track starts at 30% and the others at
  70%, master gain is 1 and the pause before a loop repeats is 500 ms.

## How the mixer works

**The first stem listed is special.** Make it your "Tutti + accompaniment" track.

- Each track has a tick box and its own volume slider. At the start only the top track is ticked.
- The top track can be ticked or unticked on its own.
- Of all the *other* tracks, only one can be ticked at a time: ticking a part un-ticks the previous one.
  So at most two tracks ever play together.
- Why: the top track already contains everything, so adding several more full-level tracks on top of it
  overloads some devices and adds up beyond full scale, which sounds distorted.

Slider levels are remembered per piece, in each singer's own browser. **Reset** puts everything back.

## Trying it on your own computer

Browsers won't load the audio if you just double-click `index.html`; it must be served over http(s). In the folder:

    py -m http.server 8000           # Windows (or: python -m http.server 8000)
    python3 -m http.server 8000      # macOS / Linux

then open `http://localhost:8000/?ccs-pieces-1/dixit`. (VS Code's "Live Server" extension does the same job.)
The page says so if you open it from disk.

## Preparing the MP3s (this matters)

- **All stems must be exactly the same length and start at the same instant**: export every part
  from the same project, from time zero, to the same end point. Otherwise they drift apart.
- **Export them mono.** The browser decodes every stem fully into memory (roughly 20 MB per
  minute per stereo stem), so mono halves that. Five 4-minute stereo stems is already heavy for a phone.
- Export the parts at a similar loudness (peak around -3 dBFS is good), so the same slider setting means
  about the same volume for every part.
- **If you replace an MP3 but keep the same file name**, browsers may keep playing the old copy.
  Give it a new name, or add a version to the `file` value in `metadata.json`, e.g. `"file": "dixit-bass.mp3?v=2"`.

## Hosting on GitHub Pages

The player and the music are hosted in separate repositories. For example:

    choral-practice/                 <- player repository
    ├── index.html
    ├── player.js
    └── vendor/soundtouch/

    ccs-pieces-1/                    <- content repository
    ├── dixit/
    │   ├── metadata.json
    │   ├── dixit-all.mp3
    │   └── …
    └── stay-with-me/
        ├── metadata.json
        └── …

Enable Pages for both repositories from the root of their default branch. The player fetches
metadata and MP3s from `https://ajfhodgson.github.io/<repo>/<folder>/`. Each new term, create and enable Pages for a new
content repository, then share links using its repository and piece folder names. When the term
ends, deleting that repository removes its Pages content.

### Set-up

1. Enable GitHub Pages for the `choral-practice` player repository.
2. Create a public content repository, such as `ccs-pieces-1`, and add a folder for each piece.
   Each folder contains its `metadata.json` and MP3s.
3. Enable Pages for the content repository from its default branch and the root folder.
4. Share a player link such as `https://ajfhodgson.github.io/choral-practice/?ccs-pieces-1/dixit`.
   To publish a new term's music, create a new content repository and enable Pages for it.

### Things to know

- **Names are case-sensitive** on GitHub Pages: `Soprano.mp3` and `soprano.mp3` are different files.
  Use lower-case names with no spaces.
- **Size.** A published site should stay under 1 GB, with a soft limit of 100 GB bandwidth a month. Five mono
  stems of a four-minute piece at 64–96 kbps come to roughly 10–15 MB, so there is plenty of room.
- **Git keeps every version you ever commit**, so re-uploading changed MP3s many times bloats the
  content repository history. Get the stems right, then upload.
- **Don't use Git LFS** for the MP3s: Pages does not serve LFS files.
- **It is public.** Anyone with the link can play and download the MP3s, and a Pages site can't be password-protected.
  That is fine for your own recordings or public-domain music; for recordings of in-copyright arrangements,
  check you are allowed to publish them.

## Notes

- The speed control uses SoundTouchJS (MPL 2.0), bundled unmodified in `vendor/soundtouch/` (keep its LICENSE file
  there). It is loaded only the first time the speed is changed. Nothing is fetched from any third-party site.
- Keys: Space = play/pause, ← / → = 5 seconds back / forward.
- Slowing below about 60% sounds increasingly "wobbly": that is inherent in time-stretching.

