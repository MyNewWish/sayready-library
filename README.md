# Practice English with your own words, in any voice

[SayReady](https://apps.mynewwish.com/sayready/) is an app for practicing spoken English. Practice what you will really say: a job interview, a visit to the doctor, your own presentation. It is coming soon to the App Store and Google Play.

Each practice is a **Scene**: short texts that together tell one story. This repository has free Scenes for the app, and everything you need to make and share your own.

- **Any situation.** If you can write it in English, you can practice it
- **Any voice.** Use your phone's voice, a computer voice or a recording
- **Yours to share.** Send a Scene as one `.sayready` file, or publish a whole library

## Make a Scene with an AI agent

Use an agent that can create files, such as Claude Code.

1. **Ask for your Scene.** Change the first line to your situation:

   ```
   Make a SayReady Scene: I return a broken phone to a shop. Level: beginner.
   Follow https://github.com/MyNewWish/sayready-library/blob/main/FORMAT.md
   and give me one .sayready file, without voices. Show me all sentences first.
   ```

2. **Read the sentences** and ask for changes until they sound like you.
3. **Import the `.sayready` file** into SayReady and start practicing.

## Make a Scene without an AI agent

You need a text editor and a program that makes zip files.

1. **Write your sentences.** Save this as `package.json` and change the words:

   ```json
   {
     "type": "sayready-package",
     "format": 1,
     "id": "return-a-phone",
     "version": 1,
     "level": "beginner",
     "title": "Return a phone",
     "parts": [
       {
         "id": "at-the-shop",
         "title": "At the shop",
         "sentences": [
           { "id": "s1", "text": "Hi, I bought this phone last week." },
           { "id": "s2", "text": "The screen doesn't work." },
           { "id": "s3", "text": "Can I get my money back?" }
         ]
       }
     ]
   }
   ```

   Give each Scene its own `id`, and each sentence a different one.

2. **Zip the file** and rename the zip to `return-a-phone-1.sayready`. If you can't see the ending `.zip`, turn on file name extensions first.
3. **Import the `.sayready` file** into SayReady and start practicing.

## Add a voice

A Scene without a voice uses the voice of your phone. To add another one, put two files into a folder named `voices` next to `package.json`:

- one sound with all sentences, such as `voices/anna.m4a`
- `voices/anna.json`, which says when each sentence starts and ends

Then add the voice to `package.json` and zip everything again. [The format](FORMAT.md#voices) shows each file. An AI agent can write the times and the package for you if you give it the recording.

**Before you share a voice:** a recording needs the written consent of the person who speaks, and a computer voice needs a license that allows sharing.

## Share your Scenes

**One Scene:** send the `.sayready` file to anyone who has SayReady.

**A whole library:** put your Scenes online, and others can add its address in SayReady.

1. Put your `.sayready` files and an `index.json` that lists them in one folder. [The format](FORMAT.md#library) shows how to write it, or ask your AI agent.
2. Upload them to a web server with HTTPS, or to a release of your own public GitHub repository.
3. Share the address of the folder or of the GitHub repository.

For many Scenes, [the tools here](DEVELOPER.md#your-own-library) check them and make all these files for you.

## Good to know

- [All rules and limits of the format](FORMAT.md)
- [Scenes you can learn from](library/scenes)
- [Add a Scene to this library, or work on its tools](DEVELOPER.md)

Scenes and other content here are under [CC BY-SA 4.0](LICENSE-CONTENT) and the code is under [GPL v3](LICENSE). [Details](DEVELOPER.md#licenses)
