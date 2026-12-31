# Publish a release

A release is the whole library: a new index and all packages. Users get it at once. A published version of a package can never change, only be followed by a higher one.

## 1. Is `main` ready?

- Every Scene in `library/REVIEW.md` has "yes" for level and Chinese. If not, show the user the open ones and stop here until they have checked them
- `gh run list --branch main --limit 1` shows that the last check passed
- On an up-to-date `main`, `npm run check -- --last github:MyNewWish/sayready-library` passes, and `npm run build -- --last github:MyNewWish/sayready-library` gives the sizes

Show the user what is new, changed and removed since the last release, with the sizes.

Done when all of this is right and the user has seen it.

## 2. Bring it to `release`

With the user's yes, open a pull request from `main` to `release`, and merge it when its check passed. For the very first release the branch doesn't exist yet: create it from `main` with `git push origin origin/main:refs/heads/release`.

Done when `git diff origin/main origin/release` is empty.

## 3. Publish

Ask once more, naming the repository and the Scenes. After the yes:

```
gh workflow run publish.yml --ref release
gh run watch <id> --exit-status
```

The action checks, packs, uploads to a draft, publishes the draft, and then loads every file from the public address and compares size and checksum.

- **Failed before "Release … has … Scenes"**: nothing was published, and users still have the last release. Read the log, fix the cause through `main`, and start again
- **Failed after it**: the release is online. Run the command of step 4 before doing anything else, because a slow answer from GitHub looks the same
- **"was not deleted"**: look at the release on GitHub with the user before touching it

## 4. Look at the result

```
node tools/library.ts verify https://github.com/MyNewWish/sayready-library/releases/latest/download/index.json
```

Done when it says that every package fits. Give the user the link to the release, the number of Scenes and the size.
