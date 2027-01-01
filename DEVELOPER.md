# Working on this library

The Scenes that [MyNewWish](https://github.com/MyNewWish) publishes for the app SayReady. A Scene is several short texts that tell one story, to practice speaking English.

- [`library/`](library) has the Scenes, one folder for each
- [`builtin/`](builtin) has the Scenes that are built into the app. It works like `library/`, but is never published. `npm run build:app` packs it into `build-app/`
- [`FORMAT.md`](FORMAT.md) describes the files, also for your own library
- [`examples/`](examples/README.md) has right and wrong files with the expected answer, for everybody who writes a program that reads them
- [`tools/`](tools) has the check and the publishing

## Check your changes

You need [Node.js](https://nodejs.org) 24 or newer, and nothing else:

```
npm run check
```

It names every file and field that is wrong, and how to make it right. Every pull request runs the same check, and also compares with the last release.

## Add a Scene

Copy a folder in `library/scenes` and change the copy:

- The name of the folder is the `id`: only `a`–`z`, `0`–`9` and `-`. It never changes. No other Scene has or had it
- `version` is 1
- `level` is `beginner`, `intermediate` or `advanced`, and `category` is one from `library/library.json`
- `purpose` is one line that the user sees under the title. `description` has more words that the search finds
- 1 to 10 parts, each with 3 to 12 Sentences. A Sentence has at most 25 words and ends in `.`, `?` or `!`
- Every Sentence has an `id` that is unique in the Scene, such as `s1`
- `translations/zh-Hans.json` has the same in Simplified Chinese, and the meaning of each Sentence. It's optional, and so is each text in it. Other languages are welcome too

Only add words that you wrote yourself or that are free to share. For a speech or another text, name the source in [`library/SOURCES.md`](library/SOURCES.md).

## Correct a Scene

Change it and make its `version` one higher, also if you only change a translation. A Sentence keeps its `id` when a mistake in it is corrected.

## Remove a Scene

Delete its folder, and add its `id` to `library/removed.json`. Users who have it keep it.

## Recorded voices

All voices are in [`library/voices.json`](library/voices.json), with their model, accent, gender, license and source. Each has one preview in `library/voices`, for all Scenes.

Computer voices are added, made and checked by [`voices.py`](tools/voices.py). A published Scene has one package for each of its voices and one without, so users load only the voice that they choose.

Sounds from people go into `voices/<voice id>.m4a`, all Sentences in one file: AAC, mono, about 32 kbit/s. `voices/<voice id>.json` says when each Sentence starts and ends, see `FORMAT.md`. Only from people who agreed in writing, or from a computer voice whose license allows sharing. The check can't see that, so say in your pull request which one it is, and add it to `voices.json`.

## Your own library

You don't need this repository for that. Put your packages and an `index.json` on any web server with HTTPS, or in the releases of your own GitHub repository. This makes all files from a folder like `library/`:

```
node tools/library.ts publish <your folder> --to <folder for releases>
```

It uses the stricter rules of this library, which `FORMAT.md` lists at its end.

## Publish

Only for MyNewWish, and only from the branch `release`: merge `main` into `release` with a pull request, then **Actions > Publish > Run workflow** with that branch. It checks everything, packs what is new or changed, and uploads only these to a draft. The new index leads to all other files where they are, in older releases. The draft becomes the latest release only when everything is there. Then it loads the new files from their address and compares size and checksum, and looks whether the older ones are still there:

`https://github.com/MyNewWish/sayready-library/releases/latest/download/index.json`

Installed apps use this address, so this repository is never renamed or deleted, **no release is ever deleted**, and only this action makes releases. One release holds at most 1,000 new files, and the library can have more than that.

## Work on the tools

`npm ci`, then `npm test`, `npm run typecheck` and `python -m unittest discover tests`. `npm run build` packs everything into `build/` to look at, without publishing.

With an AI agent, start with [`AGENTS.md`](AGENTS.md). Its skill `scene-package` leads you from a topic to a published Scene.

## Licenses

- The code in `tools`, `tests` and `examples/make.ts`: [GPL v3](LICENSE)
- Everything else: [CC BY-SA 4.0](LICENSE-CONTENT), by MyNewWish. In a Scene whose `license` is "Public domain", that is for the English words of the speech; its translations and descriptions are CC BY-SA 4.0 too
