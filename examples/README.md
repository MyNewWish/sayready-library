# Examples for format 1

Right and wrong packages and libraries. [`expected.json`](expected.json) has the answer that every app and tool must give for each. [`FORMAT.md`](../FORMAT.md) has the rules.

For every package:

- `example`: the file
- `answer`: `ok` or `refused`
- `package`, if it's ok: the most important contents. `parts` and `sentences` are numbers, `voices` are ids, `languages` are the translations, and `level` is `null` if there is none
- `reason`, if it's refused: one of the reasons in `FORMAT.md`. `file` and `where` say which file in the package and which field. They are there where only one answer is possible

For every library:

- `address`: where the index was asked for. `official` is there if it counts as the official library
- `library`, if it's ok: `voices` are the voices with the full address of their preview. `packages` are the entries that are shown, with their full address and the voices that they have; `needsUpdate` is there if the package has a newer format. `leftOut` are the wrong ones: `entry` is the place in the list, from 0, and `where` the wrong field

Two things to know:

- A package of more than 50 MB has no example, because it would make this repository too large. Test that limit yourself
- `good-finder` was made by a program in the way Finder does it, not on a Mac

The files never change, because apps have copies of them. To add one, add it to `make.ts` and run `node examples/make.ts`. It only writes files that are missing, and `expected.json`. The next format gets a folder of its own.
