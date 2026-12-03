// Run the vault index against real vaults and print what it finds.
//   ELECTRON_RUN_AS_NODE=1 Code.exe test/check.js <vault> [note.md ...]
// (or plain node). Checks parsing and link resolution against fixed cases,
// then prints counts, timings and, for each note given, its backlinks and
// unlinked mentions.
'use strict';
const assert = require('assert');
const { Vault, parse, context } = require('../vault');

// ---- parsing
{
  const p = parse([
    '---',
    'author: "[[James Clear]]"',
    'aliases: [Atomic, "Tiny habits"]',
    '---',
    '# Title',
    'See [[A Note]], [[Folder/B|bee]] and ![[pic.png]] and [[C#Part two]] and [[D#^abc1]].',
    '`[[not a link]]`',
    '```',
    '[[in code]]',
    '```',
    '| x | [[E\\|e]] |',
    'a block ^blk-1',
  ].join('\n'));
  const t = p.links.map((l) => [l.target, l.sub, l.display, l.embed, l.fm]);
  assert.deepStrictEqual(t, [
    ['James Clear', null, null, false, true],
    ['A Note', null, null, false, false],
    ['Folder/B', null, 'bee', false, false],
    ['pic.png', null, null, true, false],
    ['C', 'Part two', null, false, false],
    ['D', '^abc1', null, false, false],
    ['E', null, 'e', false, false],
  ]);
  assert.deepStrictEqual(p.aliases, ['Atomic', 'Tiny habits']);
  assert.deepStrictEqual(p.headings, [{ level: 1, text: 'Title', line: 4 }]);
  assert.deepStrictEqual(p.blocks, [{ id: 'blk-1', line: 11 }]);
  const l = p.links[1];
  assert.strictEqual('See [[A Note]], [[Folder/B|bee]]'.slice(l.start, l.end), '[[A Note]]');
  const c = context('x'.repeat(200) + 'NAME' + 'y'.repeat(200), 200, 204);
  assert.strictEqual(c.text.slice(c.hl[0], c.hl[1]), 'NAME');
}

// ---- resolution, on an in-memory vault
{
  const v = new Vault('/v');
  for (const r of ['Home.md', 'a/Same.md', 'b/Same.md', 'b/deep/Same.md', 'Books/x.pdf', 'Notes/Idea.md', '077 House for a Couple.md']) v._addFile(r);
  assert.strictEqual(v.resolve('home'), 'Home.md');
  assert.strictEqual(v.resolve('Same', 'b/n.md'), 'b/Same.md');            // same folder first
  assert.strictEqual(v.resolve('Same', 'c/n.md'), 'a/Same.md');            // else shortest path
  assert.strictEqual(v.resolve('deep/Same', 'c/n.md'), 'b/deep/Same.md');  // partial path
  assert.strictEqual(v.resolve('Books/x.pdf'), 'Books/x.pdf');
  assert.strictEqual(v.resolve('x.pdf'), 'Books/x.pdf');
  assert.strictEqual(v.resolve('Notes/Idea'), 'Notes/Idea.md');
  assert.strictEqual(v.resolve('Missing'), null);
  assert.strictEqual(v.resolve('', 'Home.md'), 'Home.md');
  assert.strictEqual(v.linkTextFor('Notes/Idea.md'), 'Idea');
  assert.strictEqual(v.linkTextFor('b/Same.md'), 'b/Same');
  assert.deepStrictEqual(v.mentionNames('077 House for a Couple.md'), ['077 House for a Couple', 'House for a Couple']);
  v._addFile('00 Introduction.md');
  assert.deepStrictEqual(v.mentionNames('00 Introduction.md'), ['00 Introduction']);   // one word: no stripped name
}
console.log('unit checks passed');

// ---- a real vault
(async () => {
  const [root, ...notes] = process.argv.slice(2);
  if (!root) return;
  const v = new Vault(root);
  let t = Date.now();
  await v.scan();
  const tScan = Date.now() - t;
  t = Date.now();
  const g = v.graph();
  const tGraph = Date.now() - t;
  let links = 0;
  for (const n of v.notes.values()) links += n.links.filter((l) => l.target).length;
  const ghosts = v.ghosts();
  const mem = Math.round(process.memoryUsage().heapUsed / 1e6);
  console.log(`${v.name}: ${v.notes.size} notes, ${v.files.size} files, ${links} links, ${g.incoming.size} notes linked to, ${ghosts.length} ghosts`);
  console.log(`scan ${tScan} ms, graph ${tGraph} ms, heap ${mem} MB`);
  console.log('top ghosts:');
  for (const gh of ghosts.slice(0, 12)) console.log(`  ${gh.notes} notes  ${gh.name}${gh.file ? '  (file)' : ''}`);
  for (const rel of notes) {
    const b = v.backlinks(rel);
    t = Date.now();
    const m = v.mentions(rel);
    const tm = Date.now() - t;
    console.log(`\n${rel}: ${b.length} backlinks from ${new Set(b.map((x) => x.from)).size} notes; ` +
      `mentions ${m.reduce((s, x) => s + x.items.length, 0)} in ${m.length} notes (${tm} ms), names ${JSON.stringify(v.mentionNames(rel))}`);
    for (const x of m.slice(0, 4)) {
      const it = x.items[0];
      const line = require('fs').readFileSync(v.abs(x.from), 'utf8').split(/\r?\n/)[it.line];
      console.log(`  ${x.from} (${x.items.length}): ${context(line, it.start, it.end).text}`);
    }
  }
})().catch((e) => { console.error(e); process.exit(1); });
