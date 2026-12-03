# bi-think: to do

Remaining features and ideas, for linking your thinking. One small slice at a time; canvas, a whole-vault graph and the rest of Obsidian are left to other extensions.

## First, check 0.1.0 in VS Code

The index was tested against PKM and ba-ze-ka (`test/check.js`); the editor and the panel have not been tried by hand yet.

- [ ] Ctrl+click a link, a `[[Note#Heading]]` and a `[[Note#^block]]` lands on the right line.
- [ ] Ctrl+click a dotted (not yet written) link creates the note. This uses a `command:` link; check that VS Code allows it.
- [ ] `[[` completion opens and keeps updating as you type; `]]` is not doubled.
- [ ] Linking a mention, and every mention in a note, edits the right words and saves the note.
- [ ] The panel follows the open note, and updates after edits in Obsidian, git pulls and Claude's writes.

## Next

- [ ] **Rename updates links.** Renaming or moving a note in VS Code rewrites the links to it, as Obsidian does (PKM has *Always update links* on). `workspace.onWillRenameFiles` + one `WorkspaceEdit`.
- [ ] **Orphans and dead ends.** A view of notes with no links in, and notes with no links out. For example: `Literature/` claims that no notebook or note uses yet.
- [ ] **Extract to note.** Select text, give it a name: it becomes its own note, and a link is left in its place. From a literature note's claim to an atomic note.
- [ ] **Local graph.** The open note and the notes 1–2 links away, in a webview. Not the whole vault.
- [ ] **Claude in the loop.** Write the open note and its links to `.bi-think/now.json` with a prompt hook, as bi-oku does with `now.json`, so Claude knows what you are thinking about. Then: "what in the vault should this connect to?" → suggested links, each with a reason, to accept or reject.

## Ideas

- [ ] **Hover preview** of a linked note (the first lines, or the heading's section).
- [ ] **Outgoing links** in the panel, next to backlinks: resolved and not yet written.
- [ ] **Wikilinks in the Markdown preview.** The built-in preview shows `[[ ]]` as plain text; a markdown-it plugin would make them links, and `![[embeds]]` show the note.
- [ ] **Quieter mentions.** Folders to leave out (`Sessions/` repeats whole chats; `Sources/` full texts), and a way to mute a note's mentions when its name is an everyday word (`Home`: 686 mentions).
- [ ] **Writing a ghost with a template.** The most-linked notes not yet written are people (Christopher Alexander, 356 notes; Murray Silverstein and Sara Ishikawa, 269). An author note could be made from a template, with the notes that link to it listed.
- [ ] **Backlink count in the status bar** for the open note.
- [ ] **Resurface.** Show a note that is little linked, or not opened for a long time, next to the one you are writing: chance connections.
- [ ] **Mentions across vaults.** PKM and ba-ze-ka share many notes; say when a note in one is mentioned in the other.

## Known limits

- The index keeps every note's text in lower case to find mentions quickly: about 100–130 MB per large vault. If that becomes a problem, use a word index instead.
- Mentions are read from disk, so unsaved changes in other notes are not seen until they are saved.
- Dotted underlines for links not yet written are drawn in the active editor only, not in other split editors.
- `[[Note#Heading]]` matches headings by text, ignoring case, spaces and `-_:`; headings with other punctuation may not match the way Obsidian does.
