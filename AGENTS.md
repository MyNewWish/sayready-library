# SayReady Scene library

Scenes for practicing spoken English, one folder each in `library/scenes`. Installed apps load the latest GitHub release, so a published mistake reaches users.

- **Making or changing a Scene, giving it voices, or publishing:** follow the skill in [`.claude/skills/scene-package/SKILL.md`](.claude/skills/scene-package/SKILL.md)
- **Any question about a field, limit or file:** `FORMAT.md` decides, also over the code
- **Changing the format or the reader:** first add an example to `examples/make.ts`. The files in `examples/` never change, because apps have copies

## What the files don't tell you

- `builtin/` has the Scenes that ship inside the app, with four voices. It is a library of its own and never part of a release. A Scene there and one in `library/` never have the same `id`. For its sounds: `python tools/voices.py --library builtin make …`
- `index.json`, sizes and checksums are always made by `build` and `publish`. To change the index, change `library/`
- This repository is public. Commit only what belongs to the library: name files in `git add`, and keep tickets, plans, personal data and paths of a computer out of files and commit messages
- `main` and `release` change only through pull requests. `release` is what users get
- Pushing, merging and publishing each need the user's yes at that moment. A yes to one isn't a yes to the next
- Voices need a license that allows sharing, also commercially. Kokoro has one; most Piper voices, Edge TTS and cloned voices of real people don't
- The address of the latest release is built into the app, so the repository keeps its name and gets releases only from the Publish action. Each release has only new files and its index leads to older ones, so every release stays for ever

- A test holds the checksum of a packed Scene. If it fails, the packing changed, and every published package would count as changed: undo that, not the test

## Before a commit

`npm run check`, `npm run typecheck`, `npm test` and `python -m unittest discover tests` all pass.
