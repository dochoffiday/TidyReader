# Vendored third-party code

| File | Package | Version | License | Source |
|------|---------|---------|---------|--------|
| `Readability.js` | `@mozilla/readability` | 0.6.0 | Apache-2.0 | https://github.com/mozilla/readability |
| `purify.min.js`  | `dompurify`            | 3.5.1 | Apache-2.0 OR MPL-2.0 | https://github.com/cure53/DOMPurify |

Both files are copied unmodified from the npm tarballs (`dist/purify.min.js` for DOMPurify).
To update: `npm pack @mozilla/readability dompurify`, extract, and replace the files above.
