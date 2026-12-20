# ESOTE Image Saver privacy policy

Last updated 20 December 2026. Applies to the ESOTE Image Saver extension for Chrome and other Chromium browsers, and to its web page at imagesaver.esote.io.

## The short version

The extension sends us nothing. It has no analytics, no accounts, no advertising and no servers. We cannot see which images you save or which sites you visit.

## What the extension does with data

| Data | What happens to it |
| --- | --- |
| The image you right-click | Your browser downloads it from the site it is on, converts it on your computer and saves it to your downloads folder. It is never sent to us or anyone else. Converted copies have hidden details, such as camera data and GPS location, removed. If you choose "Save the original file instead", the file is saved unchanged, with any such details it contains. |
| Cookies of the image's site | Only when the image is on the same site as the page showing it, your browser sends that site's own cookies with the image request, so images behind a login you already have still work. For images from other sites, no cookies are sent. Image Saver never reads or stores cookies. |
| Your settings (JPG and WebP quality, "ask where to save") | Stored by Chrome with `chrome.storage.sync`. If you have turned on Chrome sync, Google syncs them between your own browsers, as it does for other extension settings. We never receive them. |
| Sites you allow | Chrome keeps the list of sites you have allowed Image Saver to read images from. You can see and remove them on the extension's settings page or in Chrome's extension settings. |

Image Saver makes no other network requests. It loads no remote code, fonts or scripts. In incognito windows it runs separately from your normal profile.

## Permissions and why we need them

- **Context menus:** to add "Save image as PNG, JPG or WebP" to the right-click menu on images.
- **Downloads:** to save the converted image to your downloads folder.
- **Offscreen document:** a hidden page inside the extension where the conversion happens.
- **Storage:** to remember your settings.
- **Optional, per site:** access to read images from a site. Chrome asks you the first time you save an image from a new site, in its standard words "Read and change your data on" that site. Image Saver uses it only to download the image you chose. "Allow on all websites" is optional and off by default.

Image Saver never reads or changes the pages you visit.

## If you contact us

If you email us or open an issue on GitHub, we receive what you send, such as your email address and message. We use it only to reply and fix the problem, and delete emails within 12 months. GitHub issues are public and governed by GitHub's own privacy statement. The web page imagesaver.esote.io is hosted by GitHub Pages, which may log visitors' IP addresses for security; we do not receive or use those logs and the page has no analytics or cookies.

## Your rights

The extension collects no personal information, so there is nothing for us to access, correct, export or delete from it. You can remove all data it keeps on your computer by uninstalling it. For an email you sent us, you can ask us to see or delete it at contact@esote.io. This applies to everyone, including people covered by the EU and UK GDPR, Canada's PIPEDA and the California Consumer Privacy Act. We do not sell or share personal information.

## Children

Image Saver is a general-purpose tool. It collects no information from anyone, including children.

## Changes

If we ever change how the extension handles data, we will tell you inside the extension before the change takes effect, and ask for your consent where the law or Chrome Web Store policy requires it. Each change is also listed in the release notes and on this page with a new date.

## Who we are

ESOTE ([legal name and address to be added before release]), contact@esote.io. Security reports: see [SECURITY.md](SECURITY.md).
