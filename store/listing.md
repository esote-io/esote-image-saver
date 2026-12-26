# Chrome Web Store listing: ESOTE Image Saver 1.0.0

Everything to paste into the Developer Dashboard. Upload `dist/esote-image-saver-1.0.0.zip`.

## Store listing tab

**Name (from manifest):** ESOTE Image Saver: save as PNG, JPG or WebP
**Summary (from manifest):** Right-click an image to save it as PNG, JPG or WebP. Converts in your browser. Open source, no tracking, never reads your pages.
**Category:** Tools
**Language:** English (French, German and Spanish come from the package)

**Description:**

Save most images on the web as PNG, JPG or WebP with one right-click.

Right-click an image, choose "Save image as PNG, JPG or WebP", pick the format, and the converted file lands in your downloads folder.

What it does
• Reads PNG, JPEG, WebP, GIF, BMP, ICO, AVIF and SVG
• Saves as PNG (lossless), JPG or WebP, with quality you choose
• Keeps transparency in PNG and WebP; puts a white background behind it in JPG
• Turns phone photos the right way up
• Removes hidden details such as camera data and GPS location from the saved copy
• Never overwrites a file you already have
• Optional: ask where to save each image

What it can't save
• Images that exist only inside the page (blob: images, used by some social sites)
• Images whose server refuses requests that don't come from its own page
• TIFF files (Chrome can't display them either)
When an image can't be converted, the help window offers to save the original file instead, where possible.

Private by design
• Converts on your computer. Nothing is uploaded.
• No analytics, no accounts, no ads, no servers.
• Never reads the pages you visit. The first time you save from a new site, Chrome asks to let the extension "Read and change your data" on that site; that is Chrome's standard wording, and Image Saver uses it only to download the image you chose. You can remove access at any time from the settings page.

Open and verifiable
The code is public (MIT licence), each release zip we upload can be rebuilt byte for byte from the source, and we will not sell or transfer the extension.

Source code: https://github.com/esote-io/esote-image-saver
Made by ESOTE: https://esote.io

**Screenshots (1280×800):** store/screenshot-1-menu.png, store/screenshot-2-settings.png, store/screenshot-3-help.png
**Small promo tile (440×280):** store/promo-440x280.png
**Icon:** extension/icons/icon-128.png
**Official URL / Homepage:** https://imagesaver.esote.io
**Support URL:** https://github.com/esote-io/esote-image-saver/issues

## Privacy tab

**Single purpose:** Save the image the user right-clicks as a PNG, JPG or WebP file.

**Permission justifications:**
- `contextMenus`: Adds the "Save image as PNG, JPG or WebP" item to the right-click menu on images. This is the only way the user starts the extension's single purpose.
- `downloads`: Saves the converted image to the user's downloads folder, and saves the original image file when the user asks for that after a conversion fails.
- `offscreen`: Service workers cannot decode SVG or create blob URLs for the downloads API, so the conversion runs in an offscreen document (reason BLOBS). It is closed when the download finishes.
- `storage`: Stores three settings: JPG quality, WebP quality and whether to ask where to save.
- Host permissions (optional, `http://*/*` and `https://*/*`): Requested one origin at a time, at the moment the user chooses to save an image from that origin, so the extension can fetch that image's bytes for conversion. No content scripts are injected and no page content is read. "Allow on all websites" is an optional setting, off by default.

**Remote code:** No, I am not using remote code. All code is in the package; the CSP allows scripts from the package only.

**Data usage:** Tick **Website content** only, with this explanation: "Reads the bytes of the image the user right-clicks, only to convert it on the device. Nothing is sent to the developer or anyone else." Leave every other category unticked (do not use "I do not collect any user data", because Google's FAQ counts on-device handling of website content as handling). Tick all three certifications (no selling, no unrelated use, no creditworthiness use).

**Privacy policy URL:** https://imagesaver.esote.io/privacy.html

## Distribution tab

Public, all regions, free.

## Before pressing Submit

- [ ] Final checklist in `docs/RELEASE.md` passed
- [ ] `imagesaver.esote.io` serves the landing and privacy pages over HTTPS
- [ ] The SHA-256 of the uploaded zip matches `dist/*.sha256` and the GitHub release
