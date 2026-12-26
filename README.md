# ESOTE Image Saver

Right-click an image in Chrome and save it as **PNG, JPG or WebP**.

- **Converts on your computer.** Nothing is uploaded. No analytics, no accounts, no servers.
- **Asks for as little as possible.** Never reads the pages you visit. No access to any site until you allow it, one site at a time, and you can take that back at any time.
- **Cleans the saved file.** Hidden details such as camera data and GPS location are removed; phone photos are turned the right way up.
- **Open source and reproducible.** The zip we upload to the Chrome Web Store can be rebuilt from this repository, byte for byte.

Reads PNG, JPEG, WebP, GIF (first frame), BMP, ICO, AVIF and SVG. English, French, German and Spanish.

[Install from the Chrome Web Store](https://imagesaver.esote.io) · [Privacy policy](PRIVACY.md) · [Security](SECURITY.md)

## Why another one?

In March 2026 Google removed "Save Image As Type", a converter with over a million users, after it was found injecting affiliate codes into shopping links ([report](https://www.ghacks.net/2026/03/19/chrome-extension-save-image-as-type-was-hijacked-putting-over-1-million-users-at-risk/)). Image Saver does the same job with no access to any site until you allow it, in code anyone can read, from a maker that will not sell it.

## What it can't save

- Images that exist only inside the page (`blob:` images, used by some social sites).
- Images whose server refuses requests that don't come from its own page (Referer checks).
- TIFF files, which Chrome can't decode.

When conversion fails, the help window offers to save the original file instead, where possible.

## Permissions

| Permission | Why |
| --- | --- |
| `contextMenus` | Adds "Save image as PNG, JPG or WebP" to the right-click menu on images |
| `downloads` | Saves the converted file |
| `offscreen` | A hidden extension page where the conversion runs |
| `storage` | Remembers your quality settings |
| optional `http://*/*`, `https://*/*` | Asked for one site at a time, the first time you save an image from it, so the extension can read that image |

## Development

Needs Node 22 and Chrome for Testing (or Chromium) for the browser tests.

```sh
npm ci
npm run typecheck      # TypeScript checks the plain JavaScript
npm test               # unit tests with coverage
npm run test:e2e       # the real extension in real Chrome (set CHROME_PATH if needed)
npm run package        # dist/esote-image-saver-<version>.zip and its SHA-256
```

`extension/` is exactly what ships: plain ES modules, no build step, no minification, no third-party code. UI text lives in `scripts/locales_src.py`; run `python3 scripts/locales_src.py` after changing it.

To try it, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick the `extension` folder.

Made by [ESOTE](https://esote.io). Licence: MIT.
