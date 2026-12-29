# Local Home templates

A template pairs a small JSON file with a PNG of the same name. Each selects one of nine compiled Home layouts. A host or a shared project cannot replace navigation handlers. Home loads no scripts, addresses, fonts or paths from these files. The picker appears only when at least one template is available.

## Make a template

Place the two files in the local application data directory under `Moods`. On a Mac the default folder is `~/Library/Application Support/Crux Garden Home/Moods`. You can select a different absolute folder at launch with `CRUX_MOOD_FOLDER`. A local Mac preview may include artwork in its bundle as a fallback. A custom folder replaces that collection. Relaunch Home after editing.

For example, pair `evening.png` with `evening.json`.

```json
{
  "version": 1,
  "name": "Evening",
  "layout": "signal",
  "base": "#0a0c17",
  "accent": "#5dfff2",
  "label": "Last broadcast",
  "number": "09"
}
```

Use lowercase ASCII letters, digits or hyphens in the filename stem, up to 48 characters. Use short names and labels, a dark base and a bright accent. Keep the artwork under 24 megapixels, 8192 pixels per edge and 32 MiB. A matching `evening.thumb.png` up to 640 pixels per edge and 1 MiB speeds up browsing. The gallery loads up to 96 valid entries in filename order. Removing the selected pair restores Plasma on the next launch. These files work in Qt Home. They use a different format from the older Electron Mood packages.

| Layout | Home controls |
| --- | --- |
| signal | Color separation on focus and a numbered channel list |
| map | Rectangular street route with spatial arrow keys |
| chart | Star chart with spatial arrow keys |
| radio | Frequency scale and tuning wheel |
| journal | Numbered entries on a notebook page |
| pocket | Handheld console with A to open and B for Mood |
| type | Large type with an editorial index |
| pop | Staggered two-column cutouts |
| cathedral | Centered arch with a vertical menu |

## Rebuild the private collection

Run `node tools/home-moods/assemble.mjs /absolute/artwork /absolute/new-folder` from the checkout. The tool matches local PNGs by content against [the recipes](collection.json), skips duplicates, and refuses to overwrite an existing folder. On macOS it also generates thumbnails. The original artwork stays outside the checkout. Keep private packages and captures out of release artifacts.

## Check

Run `npm run parity -- check --target desktop --feature home-navigation` with the desktop prerequisites. This uses a disposable owner and a small fixture for each layout. To review local images, run the installed Home executable from an empty capture directory with `CRUX_MOOD_FOLDER` set and `--check-home-navigation --check-classic --ai-off --silent --screenshots`. This never selects the household profile. Screenshots include the artwork.
