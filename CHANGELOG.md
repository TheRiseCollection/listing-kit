# Changelog

## 0.4.1 (12-29-2026)
- Fixed: `listing-kit --help` exits with code 0, not 2.
- Added: `listing-kit --version`.
- Changed: a Play screenshot may be up to 2.3 times as long as it is wide, Google's current limit. It was 2.

## 0.4.0 (12-28-2026)
- Changed: `diff` and `push` exit 2 when no store was read (no credentials, or no app id), and `push` exits 2 when all that differs needs a new version. Both used to exit 0.
- Changed: on a live version, text that differs and cannot be sent makes `diff` exit 1 and is no longer reported as "matches store.json". Screenshots are said to be not compared.
- Fixed: `shots --size` with an unknown size is an error that lists the sizes.
- Fixed: `shots` replaces a size's folder only when every screenshot of it is made. A crash midway used to leave it short.
- Fixed: only iOS versions are read, so an app with a Mac or TV version cannot have the wrong one edited.

## 0.3.0 (12-28-2026)
- Fixed: a field left out of store.json no longer blanks that text in the stores. It is left as it is.
- Changed: to clear a field, set it to `""`.
- Fixed: a Google Play text update sends only the changed fields, so the rest of the listing, such as its video, is kept.
- Fixed: new App Store screenshots are uploaded before the old ones are deleted. A full set of 10 makes room one at a time.

## 0.2.1
- README in the same format as the other RISE packages: banner loaded from an absolute URL so it shows on the npm page too, plain intro, one command block. Shorter package description.

