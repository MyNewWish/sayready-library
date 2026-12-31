# The format of Scene packages and libraries

Format version 1 for both. This document is the one that counts, for SayReady and for every tool. Until the first official release it can still change; after that, format 1 never changes in a way that breaks an installed app.

[`examples/`](examples/README.md) has a file for almost every rule here, with the answer that an app must give.

The words MUST and MAY are used as usual: an app or tool that ignores a MUST is wrong.

## Scene package

One Scene in one file. It needs nothing else: no library, no index and no internet. It is a normal zip, compressed or not, named `<id>-<version>.sayready`. A file that ends in `.zip` is read in the same way; the name is never used to decide what a file is.

```
package.json
translations/<language>.json        optional
voices/<voice id>.<sound>          optional, all Sentences in one sound
voices/<voice id>.json             when each Sentence starts and ends in it
```

- All files MAY be inside one single folder, because some programs pack them so.
- Files that aren't described here, such as `.DS_Store` and `__MACOSX/`, are ignored.
- JSON files are UTF-8. A mark at the start of the file (BOM) is allowed.

### `package.json`

```json
{
  "type": "sayready-package",
  "format": 1,
  "id": "at-the-hair-salon",
  "version": 3,
  "level": "beginner",
  "category": "daily-life",
  "title": "At the hair salon",
  "purpose": "Explain the haircut you want, and fix it if it goes wrong",
  "description": "Haircut, hairdresser, barber, stylist, appointment",
  "author": "MyNewWish",
  "license": "CC BY-SA 4.0",
  "parts": [
    {
      "id": "make-an-appointment",
      "title": "Make an appointment",
      "sentences": [
        { "id": "s1", "text": "Hi, I'd like to make an appointment for a haircut." }
      ]
    }
  ],
  "voices": [
    { "id": "kokoro-bf-emma", "name": "Emma", "accent": "en-GB", "gender": "female", "sound": "m4a" }
  ]
}
```

| Field | Required | Rule |
|---|---|---|
| `type` | yes | Always `sayready-package` |
| `format` | yes | A whole number, now `1` |
| `id` | yes | `a`–`z`, `0`–`9` and `-`, at most 60 characters. It never changes |
| `version` | yes | A whole number from 1. Higher for every change |
| `title` | yes | English, at most 40 characters |
| `parts` | yes | 1 to 10, in the order of the story. Each is one practice |
| `parts[].id` | yes | Same letters as `id`. Unique in the package |
| `parts[].title` | yes | English, at most 40 characters |
| `parts[].sentences` | yes | At least 1, and at most 300 words in one part (the app's limit for a Text) |
| `sentences[].id` | yes | Same letters as `id`. Unique in the whole package. It connects the Sentence with its sounds and translations |
| `sentences[].text` | yes | One English Sentence. The same words only once in a package |
| `level` | no | `beginner`, `intermediate` or `advanced`. Another value counts as no level |
| `category` | no | The id of a category in the library |
| `purpose` | no | One line, at most 100 characters |
| `description` | no | At most 300 characters. More words for the search; not shown |
| `author` | no | Shown on the page of the Scene |
| `license` | no | Shown on the page of the Scene |
| `voices` | no | At most 30. The first is selected when the user starts. A library normally offers packages with one voice each |

A Sentence keeps its `id` when a mistake in it is corrected. The app decides by the **words** which Recordings still belong to a Sentence, never by this id.

How it is counted:

- A **character** is one UTF-16 unit, as `length` counts in Kotlin, Java, JavaScript and `NSString`.
- A **word** is what stands between spaces and has at least one letter or digit. So "well-known" is one word, and a dash standing alone is none.
- Two Sentences have the **same words** if they are equal without capitals and without everything that isn't a letter or digit in each word. "Is it far?" and "Is it FAR!" are the same.
- `title`, `purpose`, `author`, `license`, the text of a Sentence and the name of a voice are one line. One line has no control characters, so also no tab. A required text isn't empty and not only spaces, and a Sentence has at least one word.
- An app doesn't check whether a text is English.

### `translations/<language>.json`

The file name is a language tag, such as `zh-Hans`. Every field is optional.

```json
{
  "title": "在理发店",
  "purpose": "说清楚想要的发型，不满意时请对方修改",
  "description": "理发 剪发 发型师 预约",
  "parts": { "make-an-appointment": "预约" },
  "sentences": { "s1": "你好，我想预约剪头发。" }
}
```

### Voices

| Field | Required | Rule |
|---|---|---|
| `id` | yes | Same letters as `id` above. The name of its two files. It is the same in every package with this voice, and another one for another kind of the voice, such as `piper-en-gb-cori-high` and `piper-en-gb-cori-medium` |
| `name` | yes | What the user sees, at most 30 characters |
| `accent` | no | A language tag, such as `en-US` or `en-GB` |
| `gender` | no | `female` or `male`. Another value counts as none |
| `sound` | yes | `m4a`, `mp3` or `wav`. Official packages only use `m4a`: AAC, mono, about 32 kbit/s |

A voice has one sound with all Sentences, and `voices/<voice id>.json` with the times of each:

```json
{
  "s1": [0, 2425],
  "s2": [2925, 5325]
}
```

- The two numbers are the start and the end in whole milliseconds from the beginning of the sound. The end is after the start.
- Every Sentence of the package MUST have its times. Ids that the package doesn't have are ignored.
- There SHOULD be a silence of about half a second between two Sentences, because not every phone starts and stops exactly.
- Reading a package checks both files and all times, but not whether the sound can be played or is long enough. If it isn't, the app says so when it plays it.
- Times of words aren't written anywhere: the app finds them itself.

### The same Scene with another voice

Two packages from the same place with the same `id` and `version` are the same Scene. If the second one has a voice that the first didn't have, and the same parts and Sentences, the app adds the voice to the Scene that is already there. Otherwise it changes nothing.

## Library

An `index.json` that points to packages. It is made by a tool. An app loads it, shows it and searches in it without loading any package.

```json
{
  "type": "sayready-library",
  "format": 1,
  "name": "MyNewWish",
  "categories": [
    { "id": "daily-life", "name": "Daily life", "translations": { "zh-Hans": "日常生活" } }
  ],
  "voices": [
    {
      "id": "kokoro-bf-emma", "name": "Emma", "accent": "en-GB", "gender": "female",
      "preview": { "url": "voice-kokoro-bf-emma.m4a", "size": 76710, "sha256": "03ab…64 characters" }
    }
  ],
  "packages": [
    {
      "id": "at-the-hair-salon",
      "version": 3,
      "format": 1,
      "url": "at-the-hair-salon-3.sayready",
      "size": 5120,
      "sha256": "9f2c…64 characters",
      "level": "beginner",
      "category": "daily-life",
      "title": "At the hair salon",
      "purpose": "Explain the haircut you want, and fix it if it goes wrong",
      "description": "Haircut, hairdresser, barber, stylist, appointment",
      "author": "MyNewWish",
      "license": "CC BY-SA 4.0",
      "parts": ["Make an appointment", "Say what you want", "Look in the mirror"],
      "sentences": 18,
      "firstSentences": ["Hi, I'd like to make an appointment for a haircut."],
      "voices": [
        { "id": "kokoro-bf-emma", "url": "at-the-hair-salon-3-kokoro-bf-emma.sayready", "size": 412345, "sha256": "77d0…64 characters" }
      ],
      "translations": { "zh-Hans": { "title": "在理发店", "purpose": "…", "description": "…" } }
    }
  ]
}
```

| Field | Required | Rule |
|---|---|---|
| `type`, `format`, `name`, `packages` | yes | `type` is always `sayready-library`; `format` is now `1` |
| `categories` | no | In the order that the user sees |
| `voices` | no | Every voice that a Scene here has, each `id` only once. `id`, `name`, `accent` and `gender` are the same as in the packages |
| `voices[].preview` | official: yes | A short sound to try the voice, with `url`, `size` (at most 1 MB) and `sha256`. All voices say the same words. It belongs to the voice, not to a Scene |
| `packages[].id`, `version`, `format`, `title` | yes | The same as in the package. Each `id` only once |
| `packages[].url` | yes | The Scene. In the official library without a voice, for users who practice with a Phone voice. Normally a path relative to the folder of the index, such as `at-the-hair-salon-3.sayready` or `travel/at-the-hotel-1.sayready`. A full address is allowed too |
| `packages[].size` | yes | Bytes of the file |
| `packages[].sha256` | official: yes | Of the whole file, in lower-case hex. Optional in other libraries |
| `packages[].voices` | no | At most 30, only those that this Scene has. For each: its `id` from `voices`, and `url`, `size` and `sha256` of a package with the whole Scene and this one voice. So a user loads only one file |
| `packages[].firstSentences` | no | At most 3, a taste before the download |
| All others | no | The same as in the package. `parts` has only titles, `sentences` is their number |

### Addresses

- Only HTTPS, for the index, for packages and after every redirect.
- **A relative `url` begins at the folder of the index.** The app takes the address that the index was asked at, **before** any redirect, without its last part and without anything after `?` or `#`, and adds the path. For `https://example.com/library/index.json`, `travel/at-the-hotel-1.sayready` is `https://example.com/library/travel/at-the-hotel-1.sayready`. The path has `/` between folders, doesn't begin with `/`, and has no `..` (also not written as `%2e%2e`), `\`, `?` or `#`. So a whole library can move to another address, or be copied, without a change in its index.
- The host in a full `url` MUST be the host of the address that the index was asked at, **before** any redirect. The server MAY then redirect to another host. (GitHub does this for every release file.)
- A user gives one of these: an address of an `index.json`; a folder, where the app adds `index.json`; or `https://github.com/<owner>/<repository>`, where the app uses `/releases/latest/download/index.json`.

## Reading

1. The app looks at the content, never only at the name or at what the server says.
2. It reads `type` and `format` first. A **higher `format`** than it knows: "Update SayReady to use this", and nothing changes on the phone.
3. **Fields it doesn't know** are ignored, so new optional fields don't need a new format.
4. **A package is taken whole or not at all.** If a described field or file is wrong or missing, the app refuses it and names what is wrong. An optional field that is there but wrong counts too, except `level`.
5. **A library is more patient**: a wrong entry or category is left out, and the others are shown. If an `id` is there twice, the first entry counts. A wrong voice in `voices` is left out too, and so is a voice of a Scene whose `id` isn't in `voices`. An entry with a higher `format` is shown, but needs a newer app.
6. If there is a `sha256` and it's wrong, the file is refused in every library. In the official library a missing one is refused too. A package that the user imports has no index, so only the zip's own checksums and the rules above are checked.

### Limits

| | At most |
|---|---|
| Package file | 50 MB |
| Package unpacked, measured while unpacking | 200 MB |
| Files in a package | 10,000 |
| `index.json` of a library | 5 MB |

1 MB is 1,000,000 bytes here. The app stops loading at the limit, whatever `size` says. All files in the zip count, also those that are ignored.

### The zip

- The list at the end of the zip counts. The fields before each file can be empty, because Finder writes the sizes after the data.
- Files are stored (method 0) or deflated (method 8), without a password.
- A file whose real size or checksum (CRC-32) isn't the one in the zip is damaged. The app stops unpacking as soon as there is more than the zip says.
- The app refuses the whole package if any name in it is absolute (`/…` or `C:…`), has a `..` between slashes, has a `\`, is there twice, or is a link.
- If `package.json` isn't at the top, exactly one folder at the top has it, not counting `__MACOSX`. The files in that folder are the package.

### Answers

An app or tool gives one of these answers. The app has its own words for the user; the names are for the examples and for tests.

| Reason | When |
|---|---|
| `not-a-package`, `not-a-library` | It isn't a zip, has no `package.json`, or has another `type` |
| `newer-format` | `format` is higher than the app knows. This isn't a broken file |
| `damaged` | The zip is cut off, or a size or checksum in it is wrong |
| `wrong-address` | The index was asked for without HTTPS |
| `dangerous-name` | A name in the zip isn't allowed |
| `too-large` | A limit is passed |
| `wrong-json` | A described file isn't JSON in UTF-8 |
| `wrong-field` | A described field is missing or breaks its rule |
| `missing-file` | A voice has no sound, or no times |

The order is: the zip with its names, sizes and checksums; `type`; `format`; the fields of `package.json`; translations; voices.

## New versions of the format

- `format` goes up only if older apps would misread the file.
- Every app reads all older formats, for ever. For each format there are example packages that are never changed, and tests that read them.
- A library with a new format gets a new file name, `index-2.json`. The old `index.json` stays online and is still updated with the packages that older apps can read.

## More rules for the official library

The check in the library's repository refuses a package that breaks one of these. The app doesn't ask for them.

- `level`, `category`, `purpose`, `description`, `author` and `license` are required.
- 3 to 12 Sentences in each part; each has at most 25 words and ends in `.`, `?` or `!`.
- `url` is the full address in the release that the file came with. A release only has files that are new, so its index also leads to older releases, and an older index still works later. That is why no release is ever deleted.
- No two packages with the same title.
- An `id` that was removed is never used again.
- A published version never changes. Any change of the text or of a voice, or removing a voice, needs a higher `version`. A new voice doesn't, because nothing changes for those who have the Scene.
- The files are `<id>-<version>.sayready`, `<id>-<version>-<voice id>.sayready` and `voice-<voice id>.m4a`.
- A voice's `id` is made from its model and the model's own name for it. `name` and `accent` together are different for every voice, because users don't see the model.
- Title, purpose, description, titles of parts and Sentences are in Latin letters.
- `id` is the name of the package's folder, and every file in the folder is one that this document describes.
- The sound of a voice is long enough for all its times.
- Every key in a translation belongs to a part or Sentence of the package.
- Next to `index.json`, each release has `removed.json` with the ids that are never used again. Only tools need it.
- Voices only from people who agreed in writing, or from a computer voice whose license allows sharing.
