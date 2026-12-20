# Security policy

## Reporting a problem

Please email **contact@esote.io** with "Security" in the subject, or use GitHub's private vulnerability reporting on this repository. Include the extension version and steps to reproduce. We reply within 3 business days and aim to ship a fix for high or critical issues within 7 days. Please give us 90 days before public disclosure.

## How the extension is built to stay safe

- **No remote code.** Every script ships in the package. The content security policy blocks scripts from anywhere else.
- **No access to pages.** No content scripts, no `<all_urls>` at install. Access to read images is asked for one site at a time and can be removed at any time.
- **No data collection.** No analytics or network calls except fetching the image you chose.
- **Hostile files.** Images are size-checked before decoding (100 MB, 134 million pixels). SVGs are drawn as images, so their scripts and external links never run. File names are cleaned of path tricks, control characters and invisible characters that could disguise an extension.
- **Messages.** The extension accepts messages only from its own pages and service worker. It declares no `externally_connectable` and no web-accessible resources.
- **Reproducible releases.** `npm run package` builds the same zip, byte for byte, from the same commit. Each release lists the zip's SHA-256, so anyone can check that the Chrome Web Store package matches this source.
- **Ownership.** ESOTE will not sell or transfer this extension. That is how the previous popular extension of this kind was turned into adware in 2025–2026.
