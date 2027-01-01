---
name: scene-package
description: Scene package work in the SayReady library, from topic to release. Use to make a new Scene, change or remove one, give a Scene computer voices, rebuild the index, or publish a release.
---

# Scene package

New Scene: do all steps. Changed Scene: make its `version` one higher if it's in the last release and more than a new voice changes, then start at the step that fits. Removed Scene: `DEVELOPER.md`, "Remove a Scene", then step 6. Publishing: [`RELEASE.md`](RELEASE.md).

Work on a branch from the newest `main`.

## 1. Choose the topic with the user

Read the titles, levels and categories in `library/scenes` and offer three or four topics that are missing, each with a level and its parts. Let the user choose or name their own.

Done when the user has agreed to: topic, level, category, titles of the parts, and Sentences per part.

## 2. Write the folder

Write `package.json` and `translations/zh-Hans.json`, with a meaning for every part and Sentence. The rules are in `DEVELOPER.md`, "Add a Scene". Leave `voices` out for now. Beyond the rules:

- A Sentence is something a learner would really say, and fits the level. Beginner: at most about 10 words, one idea
- The parts tell one story, in order
- Prefer words that are the same in American and British English
- Prefer words that can't be heard as others. "Where are my socks?" sounds like "Wear my socks"
- Names and rare words make recognition fail, so use common ones

Done when `npm run check` passes **and** the user has seen every Sentence with its meaning and agreed. Sounds are made from these words, so changes after step 4 cost a new run.

## 3. Choose the voices with the user

Show `python tools/voices.py list`. Suggest a set with both accents and both genders, or all of them; at most 30. Each voice becomes its own download of about 12 KB for each short Sentence, and users load only one, so more voices don't cost the user more data.

A voice that isn't in the list is added first. This writes its model, name, accent, gender, license and source into `library/voices.json`, and makes its preview:

```
python tools/voices.py add kokoro af_sky
python tools/voices.py add piper en_GB-cori-high --name Cori --license "…" --source https://…
```

Read the license of that single voice at its source before you give it, and tell the user what it says. For two kinds of one voice, such as `cori-high` and `cori-medium`, give names that users can tell apart, because they don't see the model.

Done when the user has chosen the voices and their order, and all are in the list.

## 4. Make and check the sounds

```
python tools/voices.py make library/scenes/<id> --voices kokoro-af-heart,kokoro-bf-emma --speed 0.9
```

Speed 0.9 for beginners, otherwise 1. `--voices all` takes the whole list. With `LISTEN_ON=cuda` and an NVIDIA card it needs about half a second for each sound, otherwise two to three. Run it in the background.

It makes each Sentence, writes down what speech recognition hears, and tries unclear ones again at other speeds. Then it joins them into one file for each voice, writes the times, and listens to each Sentence again where the file has it. A voice that still has an unclear Sentence is **left out automatically**. A voice that is there and still right stays untouched, so new voices can be added at any time. Finished work is remembered in `build/voices`.

- **"Not clear", but both texts sound the same**, such as another spelling: the voice is fine. Add the spelling to `BRITISH` in `tools/voices.py` with a test, and run it again
- **"write these Sentences in other words"**, but the words must stay, as in a speech: read what was heard for each. If it sounds exactly the same as the text, like "two" and "too", add the words to `SAME_SOUND` in the script with a test, and run it again. If a word is really missing or wrong, tell the user
- **"write these Sentences in other words"** otherwise: several voices have the same problem, so the words are the cause. Change the Sentences and their meanings, show the user, and run it again
- **Voice server not reachable**: ask the user to start chorus-tts. `CHORUS_TTS` changes its address
- **faster-whisper missing**: use the Python that has it. Install nothing without asking

Done when it lists the voices under "Kept". Keep its lines about voices that were left out for step 6.

## 5. Write down where it comes from

- `library/SOURCES.md`: the source of any text that isn't by MyNewWish
- `library/REVIEW.md`: a row with the level and why, and "no" in both columns. Only the user's own check makes it "yes"

Done when `npm run check -- --last github:MyNewWish/sayready-library` passes.

## 6. Build, and let the user review

`npm run build` packs everything into `build/` and makes its `index.json`. Show the user:

| | |
|---|---|
| Package | version, and the **size** without a voice and with each one |
| Contents | parts, number of Sentences, level |
| Voices kept | names and accents |
| Voices left out | each with the Sentence and what was heard |
| Whole library | number of Scenes, voices and files, and size |

Say that you can't hear the sounds, and name two or three for the user to play, and the preview of each new voice.

Done when the user has seen this and said that it's right.

## 7. Pull request

Run what `AGENTS.md` lists under "Before a commit" and commit the Scene's folder, the documents, and new voices with their previews. With the user's yes, push and open a pull request to `main`. Merge it only after its check passed and the user said yes to merging. Replace sounds before merging, because old ones stay in the history for ever.

The Scene is now in `main`, and users don't have it yet. Offer to publish: [`RELEASE.md`](RELEASE.md).
