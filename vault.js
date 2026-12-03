// bi-think - the vault index. Plain Node, no VS Code, so it can be tested on
// its own (test/check.js).
//
// A vault is a folder with .obsidian/ in it. The index holds every note's
// outgoing links, headings and block ids, and resolves link text to a file the
// way Obsidian does: by path, then by note name, preferring the same folder,
// then the shortest path. From that it answers: who links here (backlinks),
// who names this note without linking it (unlinked mentions), and which links
// point at notes that do not exist yet (ghosts).
//
// Note text is kept only in lower case, to find candidates for mentions
// quickly; the original is read from disk when a match has to be shown.
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const posix = path.posix;
const LINK_RE = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BLOCK_RE = /\s\^([A-Za-z0-9-]+)\s*$/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const MIN_MENTION = 3;

function isSkippedDir(name) {
  return name.startsWith('.') || name === 'node_modules';
}

// Replace each match of re in s with spaces of the same length, so that
// columns stay where they were.
function blank(s, re) {
  return s.replace(re, (m) => ' '.repeat(m.length));
}

// Split a note into lines and say which are frontmatter and which are code.
function* lines(text) {
  const ls = text.split(/\r?\n/);
  let i = 0;
  if (ls[0] === '---') {
    yield { i: 0, line: ls[0], kind: 'fm' };
    for (i = 1; i < ls.length; i++) {
      if (ls[i] === '---' || ls[i] === '...') { yield { i, line: ls[i], kind: 'fm' }; i++; break; }
      yield { i, line: ls[i], kind: 'fm' };
    }
  }
  let fence = null;
  for (; i < ls.length; i++) {
    const line = ls[i];
    const f = FENCE_RE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      yield { i, line, kind: 'code' };
      continue;
    }
    if (f) { fence = f[1]; yield { i, line, kind: 'code' }; continue; }
    yield { i, line, kind: 'body' };
  }
}

// One [[link]]: what it points at and where it sits.
function parseLink(m, lineNo) {
  const inner = m[2];
  let target = inner, display = null;
  const bar = inner.indexOf('|');
  if (bar >= 0) {
    target = inner.slice(0, bar);
    display = inner.slice(bar + 1);
    if (target.endsWith('\\')) target = target.slice(0, -1);   // \| inside a table
  }
  let sub = null;
  const hash = target.indexOf('#');
  if (hash >= 0) { sub = target.slice(hash + 1); target = target.slice(0, hash); }
  const start = m.index + m[1].length;   // at the first [
  return {
    line: lineNo, start, end: m.index + m[0].length,
    target: target.trim(), sub: sub && sub.trim(), display, embed: m[1] === '!',
  };
}

// Links, headings, block ids and aliases of a note's text.
function parse(text) {
  const links = [], headings = [], blocks = [], aliases = [];
  let inAliases = false;
  for (const { i, line, kind } of lines(text)) {
    if (kind === 'code') continue;
    if (kind === 'fm') {
      const a = /^(aliases|alias):\s*(.*)$/.exec(line);
      if (a) {
        inAliases = true;
        const v = a[2].trim();
        if (v.startsWith('[')) v.slice(1, -1).split(',').forEach((x) => aliases.push(unquote(x)));
        else if (v) aliases.push(unquote(v));
      } else if (inAliases && /^\s*-\s+/.test(line)) {
        aliases.push(unquote(line.replace(/^\s*-\s+/, '')));
      } else if (!/^\s/.test(line)) inAliases = false;
    }
    const masked = kind === 'body' ? blank(line, /`[^`]*`/g) : line;
    LINK_RE.lastIndex = 0;
    for (let m; (m = LINK_RE.exec(masked));) {
      const l = parseLink(m, i);
      l.fm = kind === 'fm';
      links.push(l);
    }
    if (kind === 'body') {
      const h = HEADING_RE.exec(line);
      if (h) headings.push({ level: h[1].length, text: h[2], line: i });
      const b = BLOCK_RE.exec(line);
      if (b) blocks.push({ id: b[1], line: i });
    }
  }
  return { links, headings, blocks, aliases: aliases.filter(Boolean) };
}

function unquote(s) {
  s = s.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  return s.trim();
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function noteName(rel) {
  return posix.basename(rel).replace(/\.md$/i, '');
}

function push(map, key, value) {
  const a = map.get(key);
  if (a) a.push(value); else map.set(key, [value]);
}

function pull(map, key, value) {
  const a = map.get(key);
  if (!a) return;
  const i = a.indexOf(value);
  if (i >= 0) a.splice(i, 1);
  if (!a.length) map.delete(key);
}

class Vault {
  constructor(root) {
    this.root = root;
    this.name = path.basename(root);
    this.notes = new Map();    // rel -> { rel, name, links, headings, blocks, aliases, lower }
    this.files = new Map();    // lower rel -> rel, every file
    this.byName = new Map();   // lower note name -> [rel], .md only
    this.byFile = new Map();   // lower file name with extension -> [rel], every file
    this.version = 0;
    this._graph = null;
    this.ready = null;
  }

  rel(abs) {
    const r = path.relative(this.root, abs);
    if (!r || r.startsWith('..') || path.isAbsolute(r)) return null;
    const rel = r.split(path.sep).join('/');
    if (rel.split('/').slice(0, -1).some(isSkippedDir)) return null;
    return rel;
  }

  abs(rel) {
    return path.join(this.root, ...rel.split('/'));
  }

  scan() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const found = [];
      const walk = async (dir, relDir) => {
        let ents;
        try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
        const subs = [];
        for (const e of ents) {
          const rel = relDir ? relDir + '/' + e.name : e.name;
          if (e.isDirectory()) { if (!isSkippedDir(e.name)) subs.push(walk(path.join(dir, e.name), rel)); }
          else if (e.isFile()) found.push(rel);
        }
        await Promise.all(subs);
      };
      await walk(this.root, '');
      for (const rel of found) this._addFile(rel);
      const mds = found.filter((r) => /\.md$/i.test(r));
      let next = 0;
      const worker = async () => {
        while (next < mds.length) {
          const rel = mds[next++];
          try { this._setNote(rel, await fsp.readFile(this.abs(rel), 'utf8')); } catch { /* gone or unreadable */ }
        }
      };
      await Promise.all(Array.from({ length: 16 }, worker));
      this._changed();
    })();
    return this.ready;
  }

  // Forget everything and scan again.
  rescan() {
    this.ready = null;
    this.notes.clear(); this.files.clear(); this.byName.clear(); this.byFile.clear();
    this._changed();
    return this.scan();
  }

  _addFile(rel) {
    const lower = rel.toLowerCase();
    if (this.files.has(lower)) return;
    this.files.set(lower, rel);
    push(this.byFile, posix.basename(lower), rel);
    if (/\.md$/i.test(rel)) push(this.byName, noteName(rel).toLowerCase(), rel);
  }

  _removeFile(rel) {
    const lower = rel.toLowerCase();
    if (!this.files.has(lower)) return;
    this.files.delete(lower);
    pull(this.byFile, posix.basename(lower), rel);
    if (/\.md$/i.test(rel)) pull(this.byName, noteName(rel).toLowerCase(), rel);
    this.notes.delete(rel);
  }

  _setNote(rel, text) {
    const p = parse(text);
    this.notes.set(rel, { rel, name: noteName(rel), ...p, lower: text.toLowerCase() });
  }

  _changed() {
    this._graph = null;
    this.version++;
  }

  // A file was created, changed or deleted on disk. Returns true if the index changed.
  update(abs) {
    const rel = this.rel(abs);
    if (!rel) return false;
    let text = null, exists = false;
    try {
      const st = fs.statSync(abs);
      if (st.isDirectory()) return false;
      exists = true;
      if (/\.md$/i.test(rel)) text = fs.readFileSync(abs, 'utf8');
    } catch { exists = false; }
    if (!exists) {
      // A deleted folder arrives as one event: drop everything under it.
      const prefix = rel.toLowerCase() + '/';
      const gone = [...this.files.entries()].filter(([l]) => l === rel.toLowerCase() || l.startsWith(prefix));
      if (!gone.length) return false;
      for (const [, r] of gone) this._removeFile(r);
    } else {
      this._addFile(this.files.get(rel.toLowerCase()) || rel);
      if (text !== null) this._setNote(this.files.get(rel.toLowerCase()), text);
    }
    this._changed();
    return true;
  }

  // Link text -> vault-relative path of the file, or null. fromRel is the note the link is in.
  resolve(target, fromRel) {
    if (!target) return fromRel || null;
    const t = target.replace(/\\/g, '/').replace(/^\.?\//, '');
    const lower = t.toLowerCase();
    const hit = (l) => this.files.get(l) || this.files.get(l + '.md') || null;
    let r = hit(lower);
    if (r) return r;
    if (fromRel && lower.includes('/')) {
      r = hit(posix.normalize(posix.join(posix.dirname(fromRel), t)).toLowerCase());
      if (r) return r;
    }
    const base = posix.basename(lower);
    let cands = this.byName.get(base) || this.byFile.get(base) || [];
    if (lower.includes('/')) {
      cands = cands.filter((c) => {
        const cl = c.toLowerCase();
        return cl.endsWith('/' + lower) || cl.endsWith('/' + lower + '.md');
      });
    }
    if (!cands.length) return null;
    if (cands.length === 1) return cands[0];
    const dir = fromRel ? posix.dirname(fromRel) : null;
    const same = cands.find((c) => posix.dirname(c) === dir);
    if (same) return same;
    return cands.slice().sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  }

  // The shortest link text that resolves to rel: the note name if it is
  // unique, else the path without .md (Obsidian's "shortest path when possible").
  linkTextFor(rel) {
    const isMd = /\.md$/i.test(rel);
    const name = isMd ? noteName(rel) : posix.basename(rel);
    const same = isMd ? this.byName.get(name.toLowerCase()) : this.byFile.get(name.toLowerCase());
    if (same && same.length === 1) return name;
    return isMd ? rel.replace(/\.md$/i, '') : rel;
  }

  graph() {
    if (this._graph) return this._graph;
    const incoming = new Map();   // rel -> [{ from, link }]
    const ghosts = new Map();     // lower target -> { name, refs: [{ from, link }] }
    for (const n of this.notes.values()) {
      for (const link of n.links) {
        if (!link.target) continue;
        const r = this.resolve(link.target, n.rel);
        if (r) { if (r !== n.rel) push(incoming, r, { from: n.rel, link }); continue; }
        const key = link.target.toLowerCase();
        let g = ghosts.get(key);
        if (!g) ghosts.set(key, (g = { name: link.target, refs: [] }));
        g.refs.push({ from: n.rel, link });
      }
    }
    return (this._graph = { incoming, ghosts });
  }

  backlinks(rel) {
    return this.graph().incoming.get(rel) || [];
  }

  // Notes that point at notes that do not exist, most-referenced first
  // (counted by the number of notes that link there).
  ghosts() {
    const out = [];
    for (const g of this.graph().ghosts.values()) {
      const notes = new Set(g.refs.map((r) => r.from)).size;
      out.push({ name: g.name, refs: g.refs, notes, file: /\.[a-z0-9]{1,5}$/i.test(g.name) && !/\.md$/i.test(g.name) });
    }
    return out.sort((a, b) => b.notes - a.notes || b.refs.length - a.refs.length || a.name.localeCompare(b.name));
  }

  // The names a note can be mentioned by: its name, its aliases and, for a
  // numbered note of two words or more ("077 House for a Couple"), the name
  // without the number.
  mentionNames(rel) {
    const n = this.notes.get(rel);
    const name = noteName(rel);
    const names = [name, ...((n && n.aliases) || [])];
    const m = /^\d+[a-z]?\.?\s+(.+)$/i.exec(name);
    if (m && /\S\s+\S/.test(m[1])) names.push(m[1]);
    return [...new Set(names.map((s) => s.trim()).filter((s) => s.length >= MIN_MENTION))]
      .sort((a, b) => b.length - a.length);
  }

  // Places where other notes name rel in plain text, outside links, code,
  // URLs and frontmatter. -> [{ from, items: [{ line, start, end, text }] }]
  mentions(rel) {
    const names = this.mentionNames(rel);
    if (!names.length) return [];
    const lowers = names.map((s) => s.toLowerCase());
    const re = new RegExp('(?<![\\p{L}\\p{N}_])(?:' + names.map(escapeRe).join('|') + ')(?![\\p{L}\\p{N}_])', 'giu');
    const out = [];
    for (const n of this.notes.values()) {
      if (n.rel === rel || !lowers.some((l) => n.lower.includes(l))) continue;
      let text;
      try { text = fs.readFileSync(this.abs(n.rel), 'utf8'); } catch { continue; }
      const items = findMentions(text, re);
      if (items.length) out.push({ from: n.rel, items });
    }
    return out.sort((a, b) => b.items.length - a.items.length || a.from.localeCompare(b.from));
  }
}

function findMentions(text, re) {
  const items = [];
  for (const { i, line, kind } of lines(text)) {
    if (kind !== 'body') continue;
    let masked = blank(line, /`[^`]*`/g);
    masked = blank(masked, /!?\[\[[^\]\n]*\]\]/g);
    masked = blank(masked, /!?\[[^\]\n]*\]\([^)\n]*\)/g);
    masked = blank(masked, /<[^>\n]*>/g);
    masked = blank(masked, /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi);
    masked = blank(masked, /%%.*?%%/g);
    re.lastIndex = 0;
    for (let m; (m = re.exec(masked));) items.push({ line: i, start: m.index, end: m.index + m[0].length, text: m[0] });
  }
  return items;
}

// A line cut down to show a match: { text, hl: [start, end] }.
function context(lineText, start, end, before = 50, after = 90) {
  let s = Math.max(0, start - before), e = Math.min(lineText.length, end + after);
  let text = lineText.slice(s, e), hs = start - s, he = end - s;
  const lead = text.length - text.trimStart().length;
  text = text.trim(); hs -= lead; he -= lead;
  if (s > 0) { text = '…' + text; hs++; he++; }
  if (e < lineText.length) text += '…';
  return { text: text.replace(/\t/g, ' '), hl: [Math.max(0, hs), Math.max(0, he)] };
}

module.exports = { Vault, parse, context, noteName };
