# bi-think

A VS Code extension for linking your thinking in Obsidian vaults. It makes `[[wikilinks]]` work in VS Code and adds a panel for the links around the note you have open: who links to it, who names it without linking, and which notes your links ask for that are not written yet. Canvas, graph view and the rest of Obsidian are left to Obsidian and other extensions.

**Install or update:** `bash install.sh`, then *Developer: Reload Window*.

## In the editor

- **Follow a link:** Ctrl+click `[[Note]]`, `[[path/Note|alias]]`, `[[Note#Heading]]` or `[[Note#^block]]`. Links resolve as in Obsidian: by path, then by note name (same folder first, then the shortest path).
- **Links to notes not yet written** are underlined with dots. Ctrl+click one to create the note, where Obsidian would put it: at the path in the link, else in the folder set in Obsidian for new notes (*Files and links › Default location for new notes*), else at the vault root.
- **Completion:** type `[[` and words of a note's name, in any order (type a `/` to match on the path). Notes not yet written are offered too, after the real ones. After `[[Note#` the note's headings are offered. A link is inserted as short as it can be while still unique.

## The bi-think panel

In the activity bar (the icon of three linked notes and a dotted one).

- **Links › Backlinks:** every note that links to the open note, with the line each link is in. Click to go there.
- **Links › Unlinked mentions:** places where other notes name the open note in plain text, by its name or its `aliases:`. A numbered note of two words or more is also found without its number (`077 House for a Couple` is found as "house for a couple"). Text in links, code, URLs, `%% comments %%` and frontmatter is not searched. The 🔗 button on a line links that mention; on a note, it links every mention in it. The link keeps the words as written: `[[077 House for a Couple|house for a couple]]`. The note is saved at once unless it had unsaved changes.
- **Not yet written:** every link target in the vault that has no note, by the number of notes that link to it. Expand one to see where it is asked for; the ＋ button writes it (an empty note, then opened).

## How it works

A vault is the nearest folder above a note with `.obsidian/` in it (else the workspace folder). The index (`vault.js`) is built the first time a note from a vault is opened, about 0.2 s for 1,600 notes, and kept current from file changes, including changes made by Obsidian, git or Claude. Dot-folders (`.obsidian`, `.git`, `.claude`, `.trash`) and `node_modules` are not indexed. Nothing is written except when you link a mention or create a note.

`test/check.js` checks parsing and resolution and runs the index against a vault:

```
ELECTRON_RUN_AS_NODE=1 "<VS Code folder>/Code.exe" test/check.js ../PKM "Home.md"
```

## Not yet

Renaming a note in VS Code does not update links to it (Obsidian does). Rename in Obsidian for now.
