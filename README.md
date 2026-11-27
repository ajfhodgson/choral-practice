# Choir rehearsal player

A small web page for learning a choral piece: one MP3 per track, a tick box and volume slider for each,
a pitch-preserving speed control, and a start/end loop.

The approach is modelled on Andrew Pierce's Handel *Dixit Dominus* rehearsal player
(https://polypolis.com/music/dixit-dominus/), using the architecture notes he publishes
under CC BY 4.0. `player.js` and `player.css` here are independent code, not copies of his.
**Please keep the credit line in `index.html`.**

## Files

    index.html            the page (no need to edit)
    player.css            styling
    player.js             the player
    audio/<piece>/        one folder per piece: its MP3s and a metadata.json
    vendor/soundtouch/    the speed-control library (leave alone)

There is no list of pieces to maintain. A piece is opened by naming its folder in the address:

    http://localhost:8000/?piece=dixit      ->  uses audio/dixit/metadata.json

If `?piece=` is missing, or the folder or its metadata.json can't be found, the page shows a warning instead.
(Names are case-sensitive on GitHub Pages.)

## Adding a piece

1. Make a folder `audio/<piece>/` and put the MP3s in it.
2. Add `audio/<piece>/metadata.json`:

        {
          "id": "dixit",
          "title": "Dixit Dominus I",
          "subtitle": "",
          "credits": [
            "Choralia"
          ],
          "stems": [
            { "key": "tutti",   "file": "audio/dixit/dixit-all.mp3" },
            { "key": "soprano", "file": "audio/dixit/dixit-sop1.mp3" },
            { "key": "alto",    "file": "audio/dixit/dixit-alto.mp3" },
            { "key": "tenor",   "file": "audio/dixit/dixit-tenor.mp3" },
            { "key": "bass",    "file": "audio/dixit/dixit-bass.mp3" }
          ]
        }

3. Link singers to `…/index.html?piece=dixit`.

Notes on the file:

- `file` paths are relative to `index.html` (so they start with `audio/<piece>/`).
- The label shown for a track is its `key` with a capital letter.
- `id` is not needed (the folder name is the piece's id) and is ignored. `subtitle` and `credits` may be empty.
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

then open `http://localhost:8000/?piece=dixit`. (VS Code's "Live Server" extension does the same job.)
The page says so if you open it from disk.

## Preparing the MP3s (this matters)

- **All stems must be exactly the same length and start at the same instant**: export every part
  from the same project, from time zero, to the same end point. Otherwise they drift apart.
- **Export them mono.** The browser decodes every stem fully into memory (roughly 20 MB per
  minute per stereo stem), so mono halves that. Five 4-minute stereo stems is already heavy for a phone.
- Export the parts at a similar loudness (peak around -3 dBFS is good), so the same slider setting means
  about the same volume for every part.
- **If you replace an MP3 but keep the same file name**, browsers may keep playing the old copy.
  Give it a new name, or add a version to the address in `metadata.json`, e.g. `"file": "audio/dixit/dixit-bass.mp3?v=2"`.

## Hosting on GitHub Pages

**Yes, the MP3s go in the same repository.** Pages only serves files that are in the repo, and the player
fetches them with relative paths, so the whole folder just needs to be uploaded as it is.

    choir-rehearsal/               <- the GitHub repository
    ├── index.html
    ├── player.css
    ├── player.js
    ├── .nojekyll                  <- empty file; stops GitHub post-processing the site
    ├── README.md
    ├── audio/
    │   ├── dixit/
    │   │   ├── metadata.json
    │   │   ├── dixit-all.mp3
    │   │   └── …
    │   └── another-piece/
    │       └── …
    └── vendor/soundtouch/

### Set-up (about ten minutes, no command line needed)

1. On github.com choose **New repository**, e.g. `choir-rehearsal`, and make it **Public**
   (free accounts can only use Pages from public repositories).
2. **Add file → Upload files**, drag in the *contents* of this folder (keeping the sub-folders), and **Commit**.
   The web uploader takes files up to 25 MB each, 100 at a time; larger batches are easier with
   GitHub Desktop or git. Make sure `.nojekyll` came along (some file managers hide dot-files).
3. **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, folder `/ (root)`, Save.
   After a minute or two the player is at `https://YOUR-USERNAME.github.io/choir-rehearsal/?piece=dixit`.
4. To add a piece later, upload a new `audio/<piece>/` folder (MP3s and metadata.json). It needs no other edits.

### Things to know

- **Names are case-sensitive** on GitHub Pages: `Soprano.mp3` and `soprano.mp3` are different files.
  Use lower-case names with no spaces.
- **Size.** A published site should stay under 1 GB, with a soft limit of 100 GB bandwidth a month. Five mono
  stems of a four-minute piece at 64–96 kbps come to roughly 10–15 MB, so there is plenty of room.
- **Git keeps every version you ever commit**, so re-uploading changed MP3s many times bloats the
  repository history. Get the stems right, then upload.
- **Don't use Git LFS** for the MP3s: Pages does not serve LFS files.
- **It is public.** Anyone with the link can play and download the MP3s, and a Pages site can't be password-protected.
  That is fine for your own recordings or public-domain music; for recordings of in-copyright arrangements,
  check you are allowed to publish them.

## Notes

- The speed control uses SoundTouchJS (MPL 2.0), bundled unmodified in `vendor/soundtouch/` (keep its LICENSE file
  there). It is loaded only the first time the speed is changed. Nothing is fetched from any third-party site.
- Keys: Space = play/pause, ← / → = 5 seconds back / forward.
- Slowing below about 60% sounds increasingly "wobbly": that is inherent in time-stretching.

