# Release checklist

A version goes to the Chrome Web Store only when every box is ticked.

1. [ ] `npm ci && npm run typecheck && npm test && npm run test:e2e` pass locally and in CI
2. [ ] Review reports (code, security, accessibility/usability, store compliance, competitors) have no open high or critical items
3. [ ] Manual check in a normal Chrome window: install from the zip, save from 3 real sites (one new site to see Chrome's prompt), change settings, remove a site
4. [ ] Private beta: 5–10 people used it for a week; no open data-loss bugs
5. [ ] Version bumped in `package.json` and `extension/manifest.json`; CHANGELOG updated
6. [ ] `npm run package`; tag `vX.Y.Z`; GitHub release with the zip and its SHA-256
7. [ ] Upload the same zip; listing text from `store/listing.md`
8. [ ] Owner gives the final go
