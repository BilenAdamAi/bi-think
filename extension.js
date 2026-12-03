// bi-think - the VS Code side.
//
// Makes [[wikilinks]] in Obsidian vaults work in VS Code: Ctrl+click to follow
// (or to create a note that does not exist yet), completion after [[ and [[x#,
// and a bi-think panel with the open note's backlinks (each with the line it
// is in), its unlinked mentions (one click turns a mention into a link), and
// the vault's ghosts: links to notes not yet written, most-linked first.
//
// The index (vault.js) is built when a note from a vault is first opened and
// kept current from file-system events. Notes are only written when you ask:
// linking a mention, or creating a note.
'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { Vault, parse, context, noteName } = require('./vault');

const vaults = new Map();   // root -> Vault
const changed = new vscode.EventEmitter();   // a vault's index changed

// The vault a file belongs to: the nearest folder above it with .obsidian/
// in it, else its workspace folder.
function rootFor(fsPath) {
  for (let d = path.dirname(fsPath); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.obsidian'))) return d;
    if (path.dirname(d) === d) break;
  }
  const f = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(fsPath));
  return f ? f.uri.fsPath : null;
}

function vaultFor(uri) {
  if (!uri || uri.scheme !== 'file') return null;
  const root = rootFor(uri.fsPath);
  if (!root) return null;
  let v = vaults.get(root);
  if (!v) {
    v = new Vault(root);
    vaults.set(root, v);
    v.scan().then(() => changed.fire(v), (e) => vscode.window.showErrorMessage(`bi-think: could not index ${root}: ${e.message}`));
    watch(v);
  }
  return v;
}

let ctx;
function watch(v) {
  const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(v.root), '**/*'));
  let timer = null;
  const on = (uri) => {
    if (v.update(uri.fsPath)) {
      clearTimeout(timer);
      timer = setTimeout(() => changed.fire(v), 300);
    }
  };
  w.onDidCreate(on); w.onDidChange(on); w.onDidDelete(on);
  ctx.subscriptions.push(w);
}

function isNote(doc) {
  return doc && doc.uri.scheme === 'file' && /\.md$/i.test(doc.uri.fsPath);
}

function uriOf(v, rel) {
  return vscode.Uri.file(v.abs(rel));
}

// Where a link to rel#sub lands: a heading or a ^block, as a line number.
function lineOf(v, rel, sub) {
  if (!sub) return null;
  const n = v.notes.get(rel);
  if (!n) return null;
  const last = sub.split('#').pop().trim();
  if (last.startsWith('^')) {
    const b = n.blocks.find((x) => x.id === last.slice(1));
    return b ? b.line : null;
  }
  const norm = (s) => s.toLowerCase().replace(/[\s\-_:]+/g, ' ').trim();
  const h = n.headings.find((x) => norm(x.text) === norm(last));
  return h ? h.line : null;
}

function commandUri(cmd, args) {
  return vscode.Uri.parse(`command:${cmd}?${encodeURIComponent(JSON.stringify(args))}`);
}

// ------------------------------------------------------------------ links
const linkProvider = {
  async provideDocumentLinks(doc) {
    const v = vaultFor(doc.uri);
    if (!v) return [];
    await v.scan();
    const from = v.rel(doc.uri.fsPath);
    const out = [];
    for (const l of parse(doc.getText()).links) {
      const range = new vscode.Range(l.line, l.start + 2, l.line, l.end - 2);
      const rel = v.resolve(l.target, from);
      let link;
      if (rel) {
        const line = lineOf(v, rel, l.sub);
        const target = line === null ? uriOf(v, rel) : uriOf(v, rel).with({ fragment: `L${line + 1}` });
        link = new vscode.DocumentLink(range, target);
        link.tooltip = rel;
      } else {
        link = new vscode.DocumentLink(range, commandUri('biThink.createNote', [{ root: v.root, name: l.target, from }]));
        link.tooltip = `Not yet written: create "${l.target}"`;
      }
      out.push(link);
    }
    return out;
  },
};

// Unresolved links are shown dotted, like a pencil line.
const ghostStyle = vscode.window.createTextEditorDecorationType({
  textDecoration: 'underline dotted',
  opacity: '0.75',
});
function decorate(editor) {
  if (!editor || !isNote(editor.document)) return;
  const v = vaultFor(editor.document.uri);
  if (!v || !v.notes.size) return;
  const from = v.rel(editor.document.uri.fsPath);
  const ranges = [];
  for (const l of parse(editor.document.getText()).links) {
    if (l.target && !v.resolve(l.target, from)) ranges.push(new vscode.Range(l.line, l.start + 2, l.line, l.end - 2));
  }
  editor.setDecorations(ghostStyle, ranges);
}

// ------------------------------------------------------------- completion
const completionProvider = {
  async provideCompletionItems(doc, pos) {
    const before = doc.lineAt(pos.line).text.slice(0, pos.character);
    const m = /\[\[([^\[\]|]*)$/.exec(before);
    if (!m) return undefined;
    const v = vaultFor(doc.uri);
    if (!v) return undefined;
    await v.scan();
    const from = v.rel(doc.uri.fsPath);
    const after = doc.lineAt(pos.line).text.slice(pos.character);
    const close = after.startsWith(']]') ? '' : ']]';
    const q = m[1];
    const hash = q.indexOf('#');
    const items = [];

    if (hash >= 0) {
      // [[Note#  -> the note's headings
      const rel = v.resolve(q.slice(0, hash), from);
      const n = rel && v.notes.get(rel);
      if (!n) return [];
      const range = new vscode.Range(pos.line, pos.character - (q.length - hash - 1), pos.line, pos.character);
      n.headings.forEach((h, i) => {
        const it = new vscode.CompletionItem({ label: h.text, description: '#'.repeat(h.level) }, vscode.CompletionItemKind.Reference);
        it.range = range;
        it.insertText = h.text + close;
        it.sortText = String(i).padStart(5, '0');
        it.filterText = q.slice(hash + 1);
        items.push(it);
      });
      return new vscode.CompletionList(items, true);
    }

    // [[words  -> notes whose name (or path, once a / is typed) has every word
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const range = new vscode.Range(pos.line, pos.character - q.length, pos.line, pos.character);
    const byPath = q.includes('/');
    const cands = [];
    for (const rel of v.files.values()) {
      const isMd = /\.md$/i.test(rel);
      const name = isMd ? noteName(rel) : path.posix.basename(rel);
      const hay = (byPath ? rel : name).toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
      const nl = name.toLowerCase(), ql = q.toLowerCase().trim();
      const score = (nl === ql ? 0 : nl.startsWith(ql) ? 1 : 2) + (isMd ? 0 : 3);
      cands.push({ rel, name, isMd, score });
    }
    // Ghosts: notes linked to but not yet written can be linked again.
    for (const g of v.ghosts()) {
      if (g.file || !words.every((w) => g.name.toLowerCase().includes(w))) continue;
      cands.push({ ghost: g, name: g.name, score: 4 });
    }
    cands.sort((a, b) => a.score - b.score || a.name.length - b.name.length || a.name.localeCompare(b.name));
    cands.slice(0, 200).forEach((c, i) => {
      let it;
      if (c.ghost) {
        it = new vscode.CompletionItem({ label: c.name, description: `not yet written · ${c.ghost.notes} notes link here` }, vscode.CompletionItemKind.Reference);
        it.insertText = c.name + close;
      } else {
        const dir = path.posix.dirname(c.rel);
        it = new vscode.CompletionItem({ label: c.name, description: dir === '.' ? '' : dir }, c.isMd ? vscode.CompletionItemKind.File : vscode.CompletionItemKind.Folder);
        it.insertText = v.linkTextFor(c.rel) + close;
      }
      it.range = range;
      it.filterText = q;
      it.sortText = String(i).padStart(5, '0');
      items.push(it);
    });
    return new vscode.CompletionList(items, true);
  },
};

// ------------------------------------------------------------------ panel
function readLines(v, rel) {
  try { return fs.readFileSync(v.abs(rel), 'utf8').split(/\r?\n/); } catch { return []; }
}

function itemNode(v, rel, line, start, end, lines, kind, extra) {
  const c = context(lines[line] || '', start, end);
  return { kind, v, rel, line, start, end, label: c.text, hl: c.hl, ...extra };
}

class LinksView {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
    this.current = null;   // { v, rel }
    this.mentionCache = null;
  }

  refresh() {
    const ed = vscode.window.activeTextEditor;
    if (ed && isNote(ed.document)) {
      const v = vaultFor(ed.document.uri);
      const rel = v && v.rel(ed.document.uri.fsPath);
      if (v && rel) this.current = { v, rel };
    }
    this.mentionCache = null;
    if (this.view) {
      this.view.description = this.current ? noteName(this.current.rel) : '';
      this.view.message = this.current ? undefined : 'Open a note from an Obsidian vault.';
    }
    this.emitter.fire();
  }

  mentions() {
    const { v, rel } = this.current;
    const key = v.version + '\0' + rel;
    if (!this.mentionCache || this.mentionCache.key !== key) this.mentionCache = { key, list: v.mentions(rel) };
    return this.mentionCache.list;
  }

  async getChildren(node) {
    if (!this.current) return [];
    const { v, rel } = this.current;
    await v.scan();
    if (!node) {
      const back = v.backlinks(rel);
      const ment = this.mentions();
      return [
        { kind: 'group', which: 'back', label: 'Backlinks', count: back.length, notes: new Set(back.map((b) => b.from)).size },
        { kind: 'group', which: 'mention', label: 'Unlinked mentions', count: ment.reduce((s, x) => s + x.items.length, 0), notes: ment.length },
      ];
    }
    if (node.kind === 'group' && node.which === 'back') {
      const by = new Map();
      for (const b of v.backlinks(rel)) { if (!by.has(b.from)) by.set(b.from, []); by.get(b.from).push(b.link); }
      return [...by.entries()]
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
        .map(([from, links]) => ({ kind: 'source', which: 'back', v, rel: from, links }));
    }
    if (node.kind === 'group' && node.which === 'mention') {
      return this.mentions().map((m) => ({ kind: 'source', which: 'mention', v, rel: m.from, items: m.items, target: rel }));
    }
    if (node.kind === 'source') {
      const lines = readLines(v, node.rel);
      if (node.which === 'back') return node.links.map((l) => itemNode(v, node.rel, l.line, l.start, l.end, lines, 'back'));
      return node.items.map((it) => itemNode(v, node.rel, it.line, it.start, it.end, lines, 'mention', { text: it.text, target: node.target }));
    }
    return [];
  }

  getTreeItem(node) { return treeItem(node); }
}

class GhostsView {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
    this.v = null;
  }

  refresh() {
    const ed = vscode.window.activeTextEditor;
    const v = ed && isNote(ed.document) ? vaultFor(ed.document.uri) : null;
    if (v) this.v = v;
    if (this.view) {
      this.view.description = this.v ? this.v.name : '';
      this.view.message = this.v ? undefined : 'Open a note from an Obsidian vault.';
    }
    this.emitter.fire();
  }

  async getChildren(node) {
    if (!this.v) return [];
    const v = this.v;
    await v.scan();
    if (!node) return v.ghosts().slice(0, 1000).map((g) => ({ kind: 'ghost', v, g }));
    if (node.kind === 'ghost') {
      const by = new Map();
      for (const r of node.g.refs) { if (!by.has(r.from)) by.set(r.from, []); by.get(r.from).push(r.link); }
      return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([from, links]) => ({ kind: 'source', which: 'back', v, rel: from, links }));
    }
    if (node.kind === 'source') {
      const lines = readLines(v, node.rel);
      return node.links.map((l) => itemNode(v, node.rel, l.line, l.start, l.end, lines, 'back'));
    }
    return [];
  }

  getTreeItem(node) { return treeItem(node); }
}

function treeItem(node) {
  const C = vscode.TreeItemCollapsibleState;
  if (node.kind === 'group') {
    const t = new vscode.TreeItem(node.label, node.which === 'back' ? C.Expanded : C.Collapsed);
    t.description = node.count ? `${node.count} in ${node.notes} note${node.notes === 1 ? '' : 's'}` : 'none';
    t.id = 'group:' + node.which;
    return t;
  }
  if (node.kind === 'ghost') {
    const t = new vscode.TreeItem(node.g.name, C.Collapsed);
    t.description = `${node.g.notes} note${node.g.notes === 1 ? '' : 's'}`;
    t.iconPath = new vscode.ThemeIcon(node.g.file ? 'file' : 'circle-large-outline');
    t.contextValue = node.g.file ? 'ghostFile' : 'ghost';
    t.tooltip = node.g.file ? 'A link to a file that is not in the vault' : 'Not yet written. Linked from ' + t.description + '.';
    return t;
  }
  if (node.kind === 'source') {
    const n = node.which === 'back' ? node.links.length : node.items.length;
    const t = new vscode.TreeItem(noteName(node.rel), C.Collapsed);
    const dir = path.posix.dirname(node.rel);
    t.description = (n > 1 ? `${n} · ` : '') + (dir === '.' ? '' : dir);
    t.resourceUri = uriOf(node.v, node.rel);
    t.iconPath = vscode.ThemeIcon.File;
    t.tooltip = node.rel;
    t.contextValue = node.which === 'mention' ? 'mentionSource' : 'source';
    t.command = { command: 'biThink.open', title: 'Open', arguments: [node] };
    return t;
  }
  // a line: a backlink or a mention
  const t = new vscode.TreeItem({ label: node.label, highlights: [node.hl] }, C.None);
  t.tooltip = `${node.rel}, line ${node.line + 1}`;
  t.contextValue = node.kind === 'mention' ? 'mention' : 'line';
  t.command = { command: 'biThink.open', title: 'Open', arguments: [node] };
  return t;
}

// ---------------------------------------------------------------- actions
async function open(node) {
  const opts = { preview: true };
  if (node.line !== undefined) opts.selection = new vscode.Range(node.line, node.start, node.line, node.end);
  await vscode.window.showTextDocument(uriOf(node.v, node.rel), opts);
}

// Turn mentions into links, in one edit per note; the note is saved unless it
// had unsaved changes before.
async function linkMentions(v, fromRel, items, targetRel) {
  const doc = await vscode.workspace.openTextDocument(uriOf(v, fromRel));
  const wasDirty = doc.isDirty;
  const linkText = v.linkTextFor(targetRel);
  const edit = new vscode.WorkspaceEdit();
  let n = 0;
  for (const it of items) {
    const range = new vscode.Range(it.line, it.start, it.line, it.end);
    if (doc.getText(range) !== it.text) continue;   // the note changed since: skip
    const table = doc.lineAt(it.line).text.trimStart().startsWith('|');
    const bar = table ? '\\|' : '|';
    edit.replace(doc.uri, range, linkText === it.text ? `[[${linkText}]]` : `[[${linkText}${bar}${it.text}]]`);
    n++;
  }
  if (!n) { vscode.window.showWarningMessage('bi-think: the note has changed; nothing was linked. Refresh and try again.'); return; }
  await vscode.workspace.applyEdit(edit);
  if (!wasDirty) await doc.save();
  v.update(doc.uri.fsPath);
  changed.fire(v);
}

function obsidianApp(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, '.obsidian', 'app.json'), 'utf8')); } catch { return {}; }
}

// Create a note for a link that does not resolve yet, where Obsidian would:
// at the path in the link, else in the folder set in Obsidian for new notes.
async function createNote(arg) {
  let { root, name, from } = arg || {};
  if (arg && arg.kind === 'ghost') { root = arg.v.root; name = arg.g.name; from = arg.g.refs[0] && arg.g.refs[0].from; }
  if (!root || !name) return;
  const v = vaults.get(root) || vaultFor(vscode.Uri.file(path.join(root, 'x.md')));
  const existing = v.resolve(name, from);
  if (existing) return vscode.window.showTextDocument(uriOf(v, existing));
  const base = path.posix.basename(name);
  if (/[\\:*?"<>|]/.test(base) || base.startsWith('.')) {
    return vscode.window.showErrorMessage(`bi-think: "${base}" cannot be a file name (no \\ : * ? " < > | or leading dot).`);
  }
  let dir = '';
  if (name.includes('/')) dir = path.posix.dirname(name);
  else {
    const app = obsidianApp(root);
    if (app.newFileLocation === 'current' && from) dir = path.posix.dirname(from);
    else if (app.newFileLocation === 'folder' && app.newFileFolderPath) dir = app.newFileFolderPath.replace(/^\/+|\/+$/g, '');
  }
  const rel = (dir && dir !== '.' ? dir + '/' : '') + base + (/\.md$/i.test(base) ? '' : '.md');
  const abs = v.abs(rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (!fs.existsSync(abs)) fs.writeFileSync(abs, '', 'utf8');
  v.update(abs);
  changed.fire(v);
  await vscode.window.showTextDocument(vscode.Uri.file(abs));
}

// ---------------------------------------------------------------- activate
function activate(context_) {
  ctx = context_;
  const links = new LinksView();
  const ghosts = new GhostsView();
  links.view = vscode.window.createTreeView('biThink.links', { treeDataProvider: links, showCollapseAll: true });
  ghosts.view = vscode.window.createTreeView('biThink.ghosts', { treeDataProvider: ghosts, showCollapseAll: true });
  const md = [{ language: 'markdown', scheme: 'file' }];

  let timer = null;
  const later = (fn, ms) => { clearTimeout(timer); timer = setTimeout(fn, ms); };
  const onEditor = (ed) => {
    if (ed && isNote(ed.document)) vaultFor(ed.document.uri);
    later(() => { links.refresh(); ghosts.refresh(); decorate(vscode.window.activeTextEditor); }, 150);
  };

  ctx.subscriptions.push(
    links.view, ghosts.view, ghostStyle, changed,
    vscode.languages.registerDocumentLinkProvider(md, linkProvider),
    vscode.languages.registerCompletionItemProvider(md, completionProvider, '[', '#'),
    vscode.window.onDidChangeActiveTextEditor(onEditor),
    vscode.workspace.onDidChangeTextDocument((e) => {
      const ed = vscode.window.activeTextEditor;
      if (ed && e.document === ed.document) setTimeout(() => decorate(ed), 400);
    }),
    changed.event((v) => {
      if (links.current && links.current.v === v) links.refresh();
      if (ghosts.v === v) ghosts.refresh();
      decorate(vscode.window.activeTextEditor);
    }),
    vscode.commands.registerCommand('biThink.open', open),
    vscode.commands.registerCommand('biThink.refresh', () => {
      for (const v of vaults.values()) v.rescan().then(() => changed.fire(v));
    }),
    vscode.commands.registerCommand('biThink.linkMention', (node) => linkMentions(node.v, node.rel, [node], node.target)),
    vscode.commands.registerCommand('biThink.linkAllInNote', (node) => linkMentions(node.v, node.rel, node.items, node.target)),
    vscode.commands.registerCommand('biThink.createNote', createNote),
  );
  onEditor(vscode.window.activeTextEditor);
}

function deactivate() {}

module.exports = { activate, deactivate };
