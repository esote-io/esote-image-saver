# Security policy

## Reporting a problem

Please email **contact@esote.io** with "Security" in the subject, or use GitHub's private vulnerability reporting on this repository. Include the extension version and steps to reproduce. We reply within 3 business days and aim to ship a fix for high or critical issues within 7 days. Please give us 90 days before public disclosure.

## How the extension is built to stay safe

- **No remote code.** Every script ships in the package. The content security policy blocks scripts from anywhere else.
- **No access to pages.** No content scripts and no site access at install. Access to read images is asked for one site at a time and can be removed at any time.
- **No data collection.** No analytics, and no network calls except fetching the image you chose.
- **Cookies only where the page would send them.** The image request carries cookies only when the image is on the same site as the page showing it, and a redirect is never followed with cookies (it is fetched again without them), so a page cannot make the extension send your cookies to some other site. "Save the original file" is a normal Chrome download, which, like Chrome's own "Save image as…", sends the image site's cookies; it happens only when you click it.
- **Local network protected.** An image on your own computer or local network (localhost, 192.168.x.x, IPv6 local addresses and similar, in any spelling) is only fetched when the page showing it is on such an address too, and a public image that redirects onto the local network is refused. Public host names that resolve to private addresses are not detected.
- **Hostile files.** Downloads stop at 100 MB and after 30 seconds. For PNG, JPEG, GIF, WebP, BMP, AVIF and ICO, the size in pixels is read from the file header and anything over 50 million pixels is refused before decoding; other formats are checked right after decoding. SVGs are drawn as images, so their scripts and external links never run.
- **Safe file names.** Names are cleaned of path tricks, control characters, invisible characters that could disguise an extension, and Windows device names, and kept under file-system length limits. The extension of a saved file is always chosen by us from the actual content, never by the website. "Save the original file" is offered only for plain image types, never for SVG or unknown files.
- **No website text in our windows.** Error windows show only our own messages and fixed codes such as "HTTP 404".
- **Messages.** The extension accepts messages only from its own pages and service worker. It declares no `externally_connectable` and no web-accessible resources.
- **Incognito.** Runs as a separate instance in incognito windows (`"incognito": "split"`).
- **Reproducible releases.** `npm run package` builds the zip we upload from the tagged commit; with the same Info-ZIP version it produces the same bytes on any Linux or macOS machine. Each release lists the zip's SHA-256. (The Chrome Web Store re-signs the package it serves.)
- **Ownership.** ESOTE will not sell or transfer this extension.
