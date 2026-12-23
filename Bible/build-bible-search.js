// Builds "Bible Search.html" from the vault's full-text chapter notes.
// Usage: node build-bible-search.js "<vault root>" "<template path>" "<output path>" [--inline]
//
// Default build is SPLIT: the page is a ~2.5 MB shell and each translation's
// verse text goes to Bible/search-data/bd-<TRANS>.json, which the Obsidian
// plugin feeds to the page on demand. --inline embeds the verse text in the
// page itself (the old ~20 MB self-contained file) for use outside Obsidian —
// the template supports both shapes.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");   // only to fingerprint files

const INLINE = process.argv.includes("--inline");
const [VAULT, TEMPLATE, OUT] = process.argv.slice(2).filter(a => a !== "--inline");

const ORDER = [
  "Genesis","Exodus","Leviticus","Numbers","Deuteronomy","Joshua","Judges","Ruth",
  "1 Samuel","2 Samuel","1 Kings","2 Kings","1 Chronicles","2 Chronicles","Ezra",
  "Nehemiah","Esther","Job","Psalms","Proverbs","Ecclesiastes","Song of Songs",
  "Isaiah","Jeremiah","Lamentations","Ezekiel","Daniel","Hosea","Joel","Amos",
  "Obadiah","Jonah","Micah","Nahum","Habakkuk","Zephaniah","Haggai","Zechariah",
  "Malachi","Matthew","Mark","Luke","John","Acts","Romans","1 Corinthians",
  "2 Corinthians","Galatians","Ephesians","Philippians","Colossians",
  "1 Thessalonians","2 Thessalonians","1 Timothy","2 Timothy","Titus","Philemon",
  "Hebrews","James","1 Peter","2 Peter","1 John","2 John","3 John","Jude",
  "Revelation"
];
/* Which translations exist is detected, not hardcoded — see tools/lib/translations.js. */
const { detectTranslations, detectAnchor } = require("../tools/lib/translations.js");

const TRANS = detectTranslations(VAULT);
if (!TRANS.length) {
  console.error(`No translations found under ${path.join(VAULT, "Bible")}.`);
  console.error(`A translation is a folder of canonical book folders, e.g. Bible/BSB/Ruth/.`);
  console.error(`Import one:  node tools/import-bible.js . BSB`);
  process.exit(1);
}
const VERSE_RE = /^\*\*(\d+)\*\*\s*(.*?)\s*\^(\d+)\s*$/;

const data = {};
const problems = [];

for (const t of TRANS) {
  const rows = [];
  for (let bi = 0; bi < ORDER.length; bi++) {
    const book = ORDER[bi];
    const dir = path.join(VAULT, "Bible", t, book);
    if (!fs.existsSync(dir)) { problems.push(`${t}: missing book folder ${book}`); continue; }
    // collect chapter files, sorted numerically
    const chapters = fs.readdirSync(dir)
      .map(f => {
        // "Ruth 1.md" (anchor translation) or "Ruth 1 (BSB).md" — any suffix
        const m = f.match(/^(.+?)\s(\d+)(?:\s\([A-Za-z0-9]+\))?\.md$/);
        return m && m[1] === book ? { file: f, ch: +m[2] } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.ch - b.ch);
    if (!chapters.length) { problems.push(`${t}: no chapter files in ${book}`); continue; }
    for (const { file, ch } of chapters) {
      const lines = fs.readFileSync(path.join(dir, file), "utf8").split("\n");
      let count = 0;
      for (const line of lines) {
        const m = line.match(VERSE_RE);
        if (!m) continue;
        const text = m[2].replace(/\s+/g, " ").trim();
        if (text) { rows.push([bi, ch, +m[1], text]); count++; }
      }
      if (!count) problems.push(`${t}: no verses parsed in ${book} ${ch} (${file})`);
    }
  }
  data[t] = rows;
  console.log(`${t}: ${rows.length.toLocaleString()} verses`);
}

/* ── Articles ─────────────────────────────────────────────────── */
// [ title, author, date, topics, excerpt, path(vault-relative, no .md), sourceUrl, bodyText, source ]
// Every .md under Teaching/ is an article except hub/index notes. The source label is the folder
// directly under Teaching/ ("Example Ministry", "Desiring God", …), so a new ministry becomes
// searchable by dropping its folder in — no code change here.
function fmValue(fm, key){
  const m = fm.match(new RegExp("^" + key + ':\\s*"?(.*?)"?\\s*$', "m"));
  return m ? m[1].trim() : "";
}
// Quote-stripping must run AFTER trim, not before: the comma split of an inline
// list leaves a leading space (`tags: [a, "b"]` → ` "b"`), so `^["']` never
// matched and the opening quote survived into the payload as `"b`.
function fmList(fm, key){
  // supports both inline "[a, b]" and YAML block "  - a"
  const unquote = s => s.trim().replace(/^["']|["']$/g, "").trim();
  const inline = fm.match(new RegExp("^" + key + ":\\s*\\[(.*)\\]\\s*$", "m"));
  if (inline) return inline[1].split(",").map(unquote).filter(Boolean);
  const block = fm.match(new RegExp("^" + key + ":\\s*\\n((?:\\s*-\\s*.*\\n?)+)", "m"));
  if (block) return block[1].split("\n").map(l => unquote(l.replace(/^\s*-\s*/, ""))).filter(Boolean);
  return [];
}
/* A [[wikilink]] survives into the payload as a link MARKER — \u0001target\u0002alias\u0003 —
   instead of being flattened to its alias text. The reader turns each marker into a real
   anchor (verse → the in-page chapter reader, note → that note’s reader page), so a curated
   Topics page keeps its graph inside the search app instead of dead-ending. Control characters
   are the marker because prose cannot contain them and JSON.stringify escapes them to \uXXXX,
   so the payload stays plain ASCII. The format is a contract with the template’s stripLinks()
   and noteSegments() — change it in both or not at all. Anything that INDEXES or EXCERPTS a
   body must run it through stripLinks() first.

   BLOCK MARKERS use the same trick one range up. A paragraph may OPEN with a prefix naming
   what kind of block it is; a paragraph without one is prose — which is what every paragraph
   used to be, so a payload built before this still reads correctly:
     \u0004<level><text>                heading, level "2".."6" exactly as written in the markdown
     \u0005<depth><kind><text>          list item, depth "0".."9", kind "u"nordered / "o"rdered
     \u0006<kind><cell>\u0007<cell>…       table row, kind "h"eader / "d"ata
   Without these the reader could not tell a table from prose, so the six lines of a markdown
   table arrived as one run-on paragraph with its "| --- |" divider intact, and every bullet
   list came through as a single line. The format is a contract with the template's
   stripLinks() and renderNoteBody() — change it in both or not at all. */
const LINK_MARK = (target, alias) => "\u0001" + target + "\u0002" + alias + "\u0003";
const B_HEAD = "\u0004", B_ITEM = "\u0005", B_ROW = "\u0006", B_CELL = "\u0007";
/* The plain-text view of a body: no link targets, no block scaffolding. Cells are joined
   with " · " rather than run together, so a flattened table row still reads as a row. */
const stripLinks = s => String(s)
  .replace(/\u0001([^\u0001\u0002\u0003]*)\u0002([^\u0001\u0002\u0003]*)\u0003/g, "$2")
  .replace(/\u0007/g, " · ")
  .replace(/^(?:\u0004[2-6]|\u0005[0-9][uo]|\u0006[hd])/gm, "");
// Convert an article's markdown body to clean reading paragraphs (joined by "\n").
// Drops the breadcrumb + excerpt callout; keeps prose, headings, lists and tables.
function toParagraphs(body){
  // A wikilink with an empty alias ("[[Faith|]]") carries no display text — drop it
  // rather than emit a marker whose anchor would render as nothing to click.
  // Inside a markdown TABLE the pipe must be escaped ("[[Genesis 9 (ESV)#^11\|Genesis 9:11]]")
  // or the cell splits early — correct Obsidian, and the only way to link from a table. cells()
  // below puts that pipe back before clean() ever sees the text, so the escape no longer reaches
  // here; the trailing-backslash strip stays as the backstop for any other path in, because a
  // target ending in a backslash resolves to no note and does it looking perfectly healthy.
  const wiki = (target, alias) => {
    const t = target.replace(/\s+/g, " ").trim().replace(/\\+$/, "").trim();
    const a = alias.replace(/\s+/g, " ").trim();
    return t && a ? LINK_MARK(t, a) : a;
  };
  const clean = s => s
    .replace(/\[+\d+\]+\(#_?ftn[a-z0-9]*\)/gi, "")    // footnote markers [[1]](#_ftn1)
    .replace(/!\[\[[^\]]*\]\]/g, "")                  // embeds
    .replace(/\[\[([^\]|]+)\|([^\]]*)\]\]/g, (_, t, a) => wiki(t, a))   // [[Target|Alias]]
    .replace(/\[\[([^\]|]+)\]\]/g, (_, t) => wiki(t, t))                // [[Target]]
    .replace(/\[([^\]]*)\]\((?:\\.|[^)\\])*\)/g, "$1") // md links → text (url may contain \( \))
    .replace(/[*_`]/g, "")                            // emphasis marks
    .replace(/\s+/g, " ").trim();
  /* A markdown table's cell divider is a raw "|", but a wikilink inside a cell must escape
     its own ("[[Genesis 9 (ESV)#^11\\|Genesis 9:11]]") or the cell would split mid-link.
     Park the escaped ones on a character prose cannot contain, split, then put them back
     BEFORE clean() runs — so the wikilink regex sees the pipe it expects. No lookbehind:
     this function is a verbatim twin of the plugin's, which parses on iOS 15 WebKit. */
  const cells = row => row.replace(/^\s*\|/, "").replace(/\|\s*$/, "")
    .replace(/\\\|/g, "\u0000").split("|")
    .map(c => clean(c.replace(/\u0000/g, "|")));
  const isDivider = cs => cs.length > 0 && cs.every(c => /^:?-{1,}:?$/.test(c));
  // Tabs indent as far as four spaces, which is how Obsidian writes them.
  const indentOf = s => (s.match(/^[ \t]*/)[0].replace(/\t/g, "    ")).length;
  const ITEM_RE = /^([-*+]|\d+[.)])\s+(.*)$/;

  const lines = body.split("\n");
  const paras = [];
  let buf = [], inCallout = false;
  let tbl = [];        // raw rows of the table being read, emitted when it ends
  let stack = null;    // indent widths of the list being read, one per open depth
  const flush = () => { if (buf.length){ const p = clean(buf.join(" ")); if (p) paras.push(p); buf = []; } };
  /* A table is emitted whole because its first row is only a HEADER if the second row is
     the "| --- |" divider — which cannot be known while that first row is being read. */
  const flushTable = () => {
    if (!tbl.length) return;
    const rows = tbl.map(cells);
    tbl = [];
    const head = rows.length > 1 && isDivider(rows[1]) ? rows.shift() : null;
    if (head){ rows.shift(); paras.push(B_ROW + "h" + head.join(B_CELL)); }
    for (const r of rows){
      if (isDivider(r)) continue;                 // a stray divider is scaffolding, not content
      if (r.some(Boolean)) paras.push(B_ROW + "d" + r.join(B_CELL));
    }
  };
  const flushList = () => { stack = null; };
  const flushAll = () => { flush(); flushTable(); flushList(); };

  for (const line of lines){
    const t = line.trim();
    if (t === ""){ inCallout = false; flushAll(); continue; }
    if (/^Part of\b/.test(t)) continue;                       // breadcrumb line
    /* A "---" rule is furniture between a body and its footer link. Left in, it joins
       the line under it and reaches the page — and the search index — as literal
       "--- \u2190 On This Day index". */
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(t)){ flushAll(); continue; }
    if (/^#\s+/.test(t)){ flushAll(); continue; }             // H1 = article title, already shown — drop
    if (/^#{2,6}\s+/.test(t)){
      flushAll();
      const lv = t.match(/^#{2,6}/)[0].length;
      const h = clean(t.replace(/^#{2,6}\s+/, ""));
      if (h) paras.push(B_HEAD + lv + h);
      continue;
    }
    if (/^>\s*\[!/.test(t)){ inCallout = true; continue; }     // callout header → skip its block
    if (inCallout){ if (/^>/.test(t)) continue; inCallout = false; }
    const bare = t.replace(/^>\s?/, "");
    // A table row. Requires a leading pipe, so prose that merely contains one stays prose.
    if (/^\|/.test(bare)){ flush(); flushList(); tbl.push(bare); continue; }
    const item = bare.match(ITEM_RE);
    if (item){
      flush(); flushTable();
      /* Depth comes from the indent STACK, not from dividing the indent by a guessed
         step: vault notes indent nested bullets by two spaces, by four, and by a tab. */
      const w = indentOf(line);
      if (!stack) stack = [w];
      else {
        while (stack.length > 1 && w < stack[stack.length - 1]) stack.pop();
        if (w > stack[stack.length - 1]) stack.push(w);
      }
      const depth = Math.min(9, stack.length - 1);
      const kind = /^\d/.test(item[1]) ? "o" : "u";
      const txt = clean(item[2]);
      if (txt) paras.push(B_ITEM + depth + kind + txt);
      continue;
    }
    // An indented line under a bullet continues that bullet rather than starting a paragraph.
    if (stack && indentOf(line) > 0 && paras.length && paras[paras.length - 1][0] === B_ITEM){
      const add = clean(bare);
      if (add) paras[paras.length - 1] += " " + add;
      continue;
    }
    flushTable(); flushList();
    buf.push(bare);                                           // keep blockquote prose as normal text
  }
  flushAll();
  return paras;
}

// every .md under a directory, depth-first, name-sorted. README notes document a folder —
// they aren't content, so they never reach the index.
function walkMd(dir){
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))){
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkMd(p));
    else if (e.name.endsWith(".md") && !/^readme\.md$/i.test(e.name)) out.push(p);
  }
  return out;
}
// hub/index/MOC notes list other notes — they aren't content themselves
function isHub(fm){
  return /^type:\s*\S*(hub|moc)\b/mi.test(fm) ||
    fmList(fm, "tags").some(t => t === "hub" || t === "moc" || t.endsWith("/hub") || t.endsWith("/moc"));
}
const firstHeading = body => (body.match(/^#\s+(.+)$/m) || [, ""])[1].trim();
const firstUrl = body => (body.match(/\((https?:\/\/[^)\s]+)\)/) || [, ""])[1];
// Only http(s) source URLs are kept — a frontmatter `source: "javascript:…"` would
// otherwise reach an href in the same-origin search page. The template's safeUrl()
// is the second line of defence; this stops it entering the payload at all.
const safeUrl = u => (/^https?:\/\//i.test(u || "") ? u : "");

// Index every .md note under a folder into the shared record shape. The Articles,
// Topics, FAQ and History search tabs are all just different folders run through
// this one function — sourceOf(rel) picks each result's badge label. Hub/index
// notes are skipped, so a folder's MOC/hub note never shows up as content.
function collectNotes(rootAbs, label, sourceOf) {
  const out = [], counts = {};
  if (!fs.existsSync(rootAbs)) {
    problems.push(`${label} folder not found (${path.relative(VAULT, rootAbs)}) — that tab will be empty`);
    return out;
  }
  for (const abs of walkMd(rootAbs)) {
    const rel = path.relative(VAULT, abs).split(path.sep).join("/");
    const source = sourceOf(rel);
    const raw = fs.readFileSync(abs, "utf8");
    const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    const fm = fmMatch ? fmMatch[1] : "";                 // no frontmatter is fine — infer below
    const bodyRaw = fmMatch ? fmMatch[2] : raw;
    if (isHub(fm)) continue;

    const paras = toParagraphs(bodyRaw);
    if (!paras.length) { problems.push(`${source}: no readable body in ${rel}`); continue; }

    const tagTopics = fmList(fm, "tags")
      .map(t => (t.startsWith("topic/") ? t.slice(6).replace(/-/g, " ") : t))
      .filter(t => !t.includes("/") && !/^(article|hub|devotional|teaching|topics|concept)$/i.test(t));
    const topics = (fmList(fm, "topics").length ? fmList(fm, "topics") : tagTopics).slice(0, 6).join(", ");

    out.push([
      fmValue(fm, "title") || firstHeading(bodyRaw) || path.basename(rel, ".md"),
      fmValue(fm, "author"),          // may be blank — the source badge already names the collection
      fmValue(fm, "date"),
      topics,
      // The excerpt is shown as plain text on result cards, so it is the one body-derived
      // field that must NOT carry link markers — slicing could even cut one in half.
      // The first paragraph, whatever kind of block it came from — stripLinks() flattens
      // a heading or a list item into readable text. Only a table's HEADER row is skipped:
      // "Field \u00b7 Detail" names a table's columns and says nothing about the note.
      fmValue(fm, "excerpt") ||
        stripLinks(paras.find(p => p[0] !== B_ROW || p[1] !== "h") || paras[0]).slice(0, 240),
      rel.replace(/\.md$/, ""),
      safeUrl(fmValue(fm, "source") || firstUrl(bodyRaw)),
      paras.join("\n"),
      source,
    ]);
    counts[source] = (counts[source] || 0) + 1;
  }
  const summary = Object.entries(counts).map(([s, n]) => `${s} ${n}`).join(" · ");
  console.log(`${label}: ${out.length}${summary ? ` (${summary})` : ""}`);
  return out;
}

/* Optional-layer config, kept in lock-step with the plugin's `layers` setting:
   the plugin writes tools/data/search-layers.json on every settings save (see
   writeLayerConfig in main.js), and this build reads it. It turns layers off by
   key ({ "articles": false, "onthisday": false, … }); absent or partial means
   "include everything present". A disabled layer is skipped entirely here, so
   its payload is never emitted and its tab hides — same contract as the plugin. */
let LAYER_CFG = {};
try { LAYER_CFG = require(path.resolve(VAULT, "tools", "data", "search-layers.json")); }
catch { /* no config → all layers on */ }
const layerOn = k => LAYER_CFG[k] !== false;

// Teaching/ → Articles tab. The badge is the folder directly under Teaching/
// ("Example Ministry", "Desiring God", …), so a new ministry becomes searchable by
// dropping its folder in — no code change here.
const ARTICLES = layerOn("articles") ? collectNotes(path.join(VAULT, "Teaching"), "Articles",
  rel => rel.split("/")[1] || "Teaching") : [];
// Topics/ → Topics tab. Flat folder of concept-topic notes; one constant badge.
const TOPICS = layerOn("topics") ? collectNotes(path.join(VAULT, "Topics"), "Topics", () => "Topic") : [];
// FAQ/ → FAQ tab. Flat folder of question-and-answer notes; one constant badge.
const FAQ = layerOn("faq") ? collectNotes(path.join(VAULT, "FAQ"), "FAQ", () => "FAQ") : [];
// Prayers/ → Prayers tab. Badge is the sub-folder (Church Fathers, Monastic, Celtic,
// Reformers, Modern); a prayer sitting at the folder root reads "Prayer".
const PRAYERS = layerOn("prayers") ? collectNotes(path.join(VAULT, "Prayers"), "Prayers",
  rel => { const p = rel.split("/"); return p.length > 2 ? p[1] : "Prayer"; }) : [];
// Bible History/ → History tab. Badge is the sub-folder (People, Concepts, Sources,
// Events, Canons, …); notes sitting at the folder root read "History".
const HISTORY = layerOn("history") ? collectNotes(path.join(VAULT, "Bible History"), "History",
  rel => { const p = rel.split("/"); return p.length > 2 ? p[1] : "History"; }) : [];
/* Bible/Word Studies/ → the written half of the Words tab. Filenames lead with
   the Strong's number ("G26 agape.md"), which is both the badge's source and how
   the page pairs a study back to its dictionary entry. */
const WORDS = layerOn("words") ? collectNotes(path.join(VAULT, "Bible", "Word Studies"), "Word studies",
  rel => (/\/G\d/.test(rel) ? "Greek" : "Hebrew")) : [];

/* ── the Strong's dictionary (Words tab) ───────────────────────────
   The dictionary itself is Bible/search-data/lex.json — ~3 MB of static public-
   domain lexicon, generated once by tools/gen-lexicon.js and NOT rebuilt here.
   It is far too big to inline: the page pulls it as a sidecar on first search,
   exactly like verse text. What ships in the page is this counts object, whose
   presence tells the page the sidecar is there and the tab should show.
   Both halves must be present — meta without the sidecar would advertise a
   dictionary the page then fails to load. */
function buildLexiconMeta() {
  const dir = path.join(VAULT, "Bible", "search-data");
  const metaPath = path.join(dir, "lex-meta.json");
  if (!fs.existsSync(metaPath)) return null;   // never generated — Words tab stays off, silently
  let meta = null;
  try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); }
  catch { problems.push("lex-meta.json is not valid JSON — Words layer empty"); return null; }
  if (!meta || !meta.n) { problems.push("lex-meta.json has an unexpected shape — Words layer empty"); return null; }
  if (!fs.existsSync(path.join(dir, "lex.json"))) {
    problems.push("lex.json missing from Bible/search-data/ — run tools/gen-lexicon.js; Words layer empty");
    return null;
  }
  return { n: meta.n, hebrew: meta.hebrew, greek: meta.greek };
}
const LEXICON = layerOn("words") ? buildLexiconMeta() : null;
const LEX_N = LEXICON ? LEXICON.n : 0;
console.log(`Words: ${LEX_N.toLocaleString()} dictionary entries, ${WORDS.length} written studies`);

/* ── the commentary index (Commentary tab) ─────────────────────────
   Same shape as the dictionary above, and for the same reason. The searchable
   index over all 30 books of commentary is Bible/search-data/cmx.json — ~2.8 MB,
   generated by tools/gen-search-commentary-index.js and NOT rebuilt here. What
   ships in the page is its counts object, whose presence is what shows the tab.
   Gated on the same "commentary" layer as the study panel's cm-* sidecars: turning
   commentary off must take the tab with it, not leave a tab searching a layer the
   reader can no longer open. */
function buildCommentaryIndexMeta() {
  const dir = path.join(VAULT, "Bible", "search-data");
  const metaPath = path.join(dir, "cmx-meta.json");
  if (!fs.existsSync(metaPath)) return null;   // never generated — tab stays off, silently
  let meta = null;
  try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); }
  catch { problems.push("cmx-meta.json is not valid JSON — Commentary search off"); return null; }
  if (!meta || !meta.n) { problems.push("cmx-meta.json has an unexpected shape — Commentary search off"); return null; }
  if (!fs.existsSync(path.join(dir, "cmx.json"))) {
    problems.push("cmx.json missing from Bible/search-data/ — run tools/gen-search-commentary-index.js; Commentary search off");
    return null;
  }
  /* A block's id is its POSITION in the index, so an index built against a
     different set of cm-*.json files does not degrade — it points at the wrong
     passage, and looks entirely healthy doing it. The fingerprint is the guard:
     regenerate the commentary and forget the index, and the tab turns itself off
     here rather than shipping confident wrong answers. Recomputed the same way
     gen-search-commentary-index.js computes it — name:size over the cm-* set. */
  const cm = fs.readdirSync(dir).filter(f => /^cm-\d+\.json$/.test(f))
    .map(f => [f, +f.match(/^cm-(\d+)\.json$/)[1]])
    .sort((a, b) => a[1] - b[1]);
  const fingerprint = crypto.createHash("sha256").update(
    cm.map(([f]) => `${f}:${fs.statSync(path.join(dir, f)).size}`).join("\n")
  ).digest("hex").slice(0, 16);
  if (meta.src && meta.src !== fingerprint) {
    problems.push("cmx.json is stale — the commentary changed since it was indexed. " +
      "Re-run tools/gen-search-commentary-index.js; Commentary search off");
    return null;
  }
  /* `cov` — blocks, books and licence per commentator — is what the tab's opening
     card is drawn from. Optional: an index generated before it existed still ships
     a working tab, one that names its voices without sizing them. */
  return { n: meta.n, books: meta.books, who: meta.who, cov: meta.cov || null };
}
const CMINDEX = layerOn("commentary") ? buildCommentaryIndexMeta() : null;
const CM_N = CMINDEX ? CMINDEX.n : 0;
console.log(`Commentary search: ${CM_N.toLocaleString()} passages` +
  (CMINDEX ? ` across ${CMINDEX.books} books · ${CMINDEX.who.join(" + ")}` : " (index absent)"));

/* ── On This Day (Christian-year calendar) ─────────────────────────
   Assembles the payload the On This Day tab renders from tools/data/on-this-day.js —
   the hand-curated, all-original set of fixed-date events (Scripture / Christian
   calendar / Church history). Read at BUILD time only; the page never touches the
   network. The same file drives the Bible History/On This Day/ day-notes via
   tools/gen-history-calendar.js. Emits { "MM-DD": { label, entries[] } }. */
const MONTHS = ["January","February","March","April","May","June","July",
  "August","September","October","November","December"];
/* The assembled, shareable packs in data/ — what a vault WITHOUT the curated
   tools/data/*.js sources builds from, exactly as the plugin's in-app rebuild does.
   This vault has both and the source wins (it is the fresher of the two); every
   other vault, the public kit included, has only the pack. null when absent. */
function readPack(rel) {
  const p = path.join(VAULT, rel);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, "utf8")); }
  catch { problems.push(`${rel} is not valid JSON — ignored`); return null; }
}
const otdPackOk = d => !!d && typeof d === "object" && !Array.isArray(d) && Object.keys(d).length > 0 &&
  Object.keys(d).every(k => /^\d{2}-\d{2}$/.test(k) && d[k] && Array.isArray(d[k].entries));
function buildOnThisDay() {
  const out = {};
  let byDay = {};
  // require() needs an absolute path — a relative one is read as a module name, not a file.
  try { byDay = require(path.resolve(VAULT, "tools", "data", "on-this-day.js")); }
  catch {
    // The pack is already the { "MM-DD": { label, entries } } this function emits.
    const pack = readPack("data/on-this-day.json");
    if (otdPackOk(pack)) return pack;
    problems.push("neither tools/data/on-this-day.js nor data/on-this-day.json found — On This Day layer empty");
    return out;
  }
  // Blurbs may carry [[wikilinks]] meant for the day-notes; the calendar shows them
  // as plain text, so reduce [[Target|Alias]] → Alias, [[Target]] → Target.
  const deWiki = s => (s || "").replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2");
  const entry = e => ({
    category: e.category || "Church history",
    title: e.title,
    year: e.year ?? null,
    ref: e.ref || "",
    blurb: deWiki(e.blurb),
    link: safeUrl(e.link),
  });
  for (const mmdd of Object.keys(byDay).sort()) {
    const m = Number(mmdd.slice(0, 2)), d = Number(mmdd.slice(3, 5));
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) continue;
    const entries = (byDay[mmdd] || []).filter(e => e && e.title).map(entry);
    if (entries.length) out[mmdd] = { label: `${MONTHS[m - 1]} ${d}`, entries };
  }
  return out;
}
const ONTHISDAY = layerOn("onthisday") ? buildOnThisDay() : {};
const OTD_DAYS = Object.keys(ONTHISDAY).length;
console.log(`On This Day: ${OTD_DAYS} calendar days`);

/* ── Church History (denominational family tree) ───────────────────
   The whole tree — eras, colour-coded families, and dated nodes with their
   parent lineage — is a single hand-curated module. Read at BUILD time only;
   the page renders it entirely offline. Emitted as one { eras, families, nodes }
   object the Church History tab parses on first use. */
const chShapeOk = d => !!(d && Array.isArray(d.eras) && Array.isArray(d.families) &&
  Array.isArray(d.nodes) && d.nodes.length);
/* Which branches have a note in this vault: { "<branch id>": "<note title>" }. The
   source names them on its nodes; the shared pack cannot, since other vaults don't have
   the notes. So a build from the source writes them to the "cn" sidecar (see where the
   sidecars are written), and a build from the pack, here or in the plugin, reads them
   back. Same rules as withNoteLinks() in the plugin's main.js. */
const LINKS_REL = "Bible/search-data/cn.json";
let sourceLinks = null;   // stays null unless the tree came from the source
function withNoteLinks(tree, links) {
  if (!links || typeof links !== "object" || Array.isArray(links)) return tree;
  const noteOf = n => (Object.prototype.hasOwnProperty.call(links, n.id) ? links[n.id] : null);
  return { ...tree, nodes: tree.nodes.map(n => {
    const note = noteOf(n);
    return note && typeof note === "string" ? { ...n, note } : n;
  }) };
}
function buildChurchHistory() {
  // require() needs an absolute path — a relative one is read as a module name.
  let tree = null;
  try { tree = require(path.resolve(VAULT, "tools", "data", "denominations.js")); }
  catch {
    // The pack is the same { eras, families, nodes } tree (see readPack above).
    const pack = readPack("data/church-history.json");
    if (chShapeOk(pack)) return withNoteLinks(pack, readPack(LINKS_REL));
    problems.push("neither tools/data/denominations.js nor data/church-history.json found — Church History layer empty");
    return null;
  }
  // A malformed source must degrade the layer, not crash the whole build (the
  // plugin twin does the same) — so CH_NODES's .nodes.length read stays safe.
  if (!chShapeOk(tree)) { problems.push("denominations.js has an unexpected shape — Church History layer empty"); return null; }
  sourceLinks = Object.fromEntries(tree.nodes.filter(n => n.note).map(n => [n.id, n.note]));
  return tree;
}
const CHURCHHISTORY = layerOn("churchhistory") ? buildChurchHistory() : null;
const CH_NODES = CHURCHHISTORY ? CHURCHHISTORY.nodes.length : 0;
console.log(`Church History: ${CH_NODES} denomination nodes`);

/* ── Study layers (the reader's per-verse panel) ───────────────────
   Five layers hang off a verse in the reader rather than off a search tab:
   cross-references, the Hebrew/Greek word breakdown, book context, chapter
   commentary and the places the verse names. All five are PRE-GENERATED sidecars
   in Bible/search-data/, written by tools/gen-places-map.js and
   tools/gen-search-{xrefs,interlinear,bookcontext,commentary}.js and served to the
   page on demand by the same host hook that serves verse text.

   They are pre-generated rather than assembled here because the interlinear's
   source — the STEP tagged text — is vendored OUTSIDE the vault (~95 MB), so
   neither this script on a fresh machine nor the Obsidian plugin can derive it.
   What this build DOES do is emit a manifest of which sidecars are actually
   present, so the page offers a study tab only when it can be filled: no Original
   tab in a vault without the STEP data, and Commentary only for the books that
   have notes. Mirrored by studyManifest() in the plugin's main.js. */
// Where both the verse sidecars and the study sidecars live. Declared here rather
// than beside the verse-emission block below because the study manifest reads the
// directory before that point.
const DATA_DIR = path.join(VAULT, "Bible", "search-data");

/* Book context is a sidecar (bx.json, written by tools/gen-search-bookcontext.js)
   rather than an inline payload, even though 35 KB would inline comfortably. The
   plugin can rebuild this page in-app and cannot require() a Node module out of
   tools/, so an inline build would silently lose Context on every in-app rebuild.
   Keeping all four study layers in one sidecar shape means both build paths agree
   on what exists by listing one folder — the same reason the Words tab keeps its
   dictionary in lex.json and ships only counts in the page. */
function studyManifest() {
  const m = { xr: false, xa: false, bx: false, mp: false, bm: false, bw: false, jr: false, hm: false, al: false, pl: false, mg: false, rl: false, rw: false, rd: false, rm: false, em: false, me: false, mi: false, il: [], cm: [] };
  if (!fs.existsSync(DATA_DIR)) return m;
  for (const f of fs.readdirSync(DATA_DIR)) {
    if (f === "xr.json") { m.xr = layerOn("xrefs"); continue; }
    /* xa.json is xr.json's richer twin — the same references, but grouped under
       the TSK catchword each belongs to. Same "xrefs" layer, because to a reader
       turning the layer off they are one feature. The References tab prefers xa
       when it exists and falls back to xr's flat list when it does not, so a vault
       that has never run gen-search-anchors.js loses nothing. */
    if (f === "xa.json") { m.xa = layerOn("xrefs"); continue; }
    if (f === "bx.json") { m.bx = layerOn("bookcontext"); continue; }
    if (f === "mp.json") { m.mp = layerOn("places"); continue; }
    if (f === "bm.json") { m.bm = layerOn("places"); continue; }
    if (f === "bw.json") { m.bw = layerOn("places"); continue; }
    if (f === "jr.json") { m.jr = layerOn("places"); continue; }
    if (f === "hm.json") { m.hm = layerOn("places"); continue; }
    if (f === "al.json") { m.al = layerOn("places"); continue; }
    /* pl.json is the plate INDEX only — the scans themselves are pl-<n>.json, one
       per plate, and are never listed here. The page fetches a body when a reader
       opens that plate, so listing them would be advertising ~5 MB the tab does not
       load. Present index, present tab; the bodies answer for themselves. */
    if (f === "pl.json") { m.pl = layerOn("places"); continue; }
    /* The Atlas's own packs: site grades, the two relief images, Roman roads,
       kingdoms and little models. Each is
       optional — without them the same map draws flat and ungraded. */
    const at = f.match(/^(mg|rl|rw|rd|rm|em|me|mi)\.json$/);
    if (at) { m[at[1]] = layerOn("places"); continue; }
    const il = f.match(/^il-(\d+)\.json$/);
    if (il && layerOn("interlinear")) { m.il.push(+il[1]); continue; }
    const cm = f.match(/^cm-(\d+)\.json$/);
    if (cm && layerOn("commentary")) m.cm.push(+cm[1]);
  }
  m.il.sort((a, b) => a - b);
  m.cm.sort((a, b) => a - b);
  return m;
}
const STUDY = studyManifest();
// Which translation's chapter notes are named plainly ("Ruth 1"), for the page's links.
STUDY.plain = detectAnchor(VAULT, TRANS);
console.log(`Study panel: cross-refs ${STUDY.xr ? "yes" : "no"} · context ${STUDY.bx ? "yes" : "no"} · ` +
  `places ${STUDY.mp ? "yes" : "no"} · basemap ${STUDY.bm ? "yes" : "no"}${STUDY.bw ? "+world" : ""} · ` +
  `journeys ${STUDY.jr ? "yes" : "no"} · history maps ${STUDY.hm ? "yes" : "no"} · ` +
  `allotments ${STUDY.al ? "yes" : "no"} · plates ${STUDY.pl ? "yes" : "no"} · ` +
  `interlinear ${STUDY.il.length} books · commentary ${STUDY.cm.length} books`);

if (problems.length) {
  console.log(`\n${problems.length} problems:`);
  problems.slice(0, 20).forEach(p => console.log("  - " + p));
  if (problems.length > 20) console.log(`  … and ${problems.length - 20} more`);
}

// Two escapes, two contexts — using the wrong one is the bug, not forgetting one.
// enc()     — a JSON literal that lands INSIDE a <script> body: never break out.
// escHtml() — a value that lands in HTML text or in a quoted attribute.
// Everything derived from a translation folder name goes through one of them.
// Kept in lock-step with buildSearchIndex() in the plugin's main.js.
const enc = s => s.replace(/</g, "\\u003c");
const escHtml = s => String(s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/* ── payload emission ─────────────────────────────────────────────
   The verse text is ~17 MB. Inlined as `const DATA = {…}` the JS engine had to
   parse the whole object literal at boot — to read the one translation you're
   actually looking at. Instead each payload goes in its own
   <script type="application/json">, which the JS engine never parses at all: the
   HTML parser treats it as a text node, and the page JSON.parse()s a translation
   on first use (see D() / A() in the template). Boot cost becomes the ~40 KB
   shell. This is what makes the page usable on a phone.
   enc() has already escaped every "<" as < — a valid JSON escape — so the
   emitted text contains no literal "<" and can't terminate the script tag. */
/* Optional content layers. A layer's payload is emitted ONLY when it has content;
   an absent <script> is the single signal the page uses to hide that layer's tab
   (see the tab-hiding pass in the template). So an empty layer costs nothing and
   shows nothing — and the same omission is what a disabled layer will produce once
   the wizard can turn layers off. The footer/lede prose is built from the same set,
   so the page never advertises a layer it didn't ship. */
/* Article bodies were 58% of the page, and only the Articles tab and the article reader
   read them. A split build keeps each row here with its body null and writes the
   bodies, in row order, to the "ab" sidecar (see where the sidecars are written); the
   page reads it on first use. --inline keeps the bodies in the rows. */
const ARTICLE_ROWS = INLINE ? ARTICLES : ARTICLES.map(a => { const r = a.slice(); r[7] = null; return r; });
const LAYERS = [
  /* Words ships as two payloads. "lx" is the dictionary's counts — tiny, and its
     presence is what shows the tab, since the dictionary itself is the lex.json
     sidecar. "wd" is the written studies, which are ordinary notes and optional:
     a vault with no Word Studies folder still gets the full dictionary. Only "lx"
     carries the footer prose, so the page never claims studies it didn't ship. */
  { id: "lx", data: LEXICON,   n: LEX_N,           foot: n => `a Hebrew and Greek dictionary (${n.toLocaleString()} words)`, noun: "a Hebrew and Greek dictionary" },
  { id: "wd", data: WORDS,     n: WORDS.length,    foot: () => "",                                   noun: "" },
  { id: "td", data: TOPICS,    n: TOPICS.length,   foot: n => `${n} topics`,                         noun: "topics" },
  { id: "fd", data: FAQ,       n: FAQ.length,      foot: n => `${n} FAQ answers`,                    noun: "FAQ answers" },
  /* "cx" is the commentary index's counts — the index itself is the cmx.json
     sidecar, exactly like the dictionary. It reports passages rather than books
     because that is what the tab searches. */
  { id: "cx", data: CMINDEX,   n: CM_N,            foot: n => `searchable commentary (${n.toLocaleString()} passages)`, noun: "searchable commentary" },
  { id: "hd", data: HISTORY,   n: HISTORY.length,  foot: n => `${n} Bible-history notes`,            noun: "Bible history" },
  // Same order as the template's tab strip (tools/check-drift.js holds it there).
  { id: "cd", data: CHURCHHISTORY, n: CH_NODES,    foot: n => `a Church History family tree (${n} branches)`, noun: "a Church History family tree" },
  { id: "od", data: ONTHISDAY, n: OTD_DAYS,        foot: n => `an On This Day calendar (${n} days)`, noun: "an On This Day calendar" },
  { id: "pd", data: PRAYERS,   n: PRAYERS.length,  foot: n => `${n} prayers`,                        noun: "prayers" },
  { id: "ad", data: ARTICLE_ROWS, n: ARTICLES.length, foot: n => `${n} teaching articles`,             noun: "teaching articles" },
];
const presentLayers = LAYERS.filter(l => l.n > 0);
const andJoin = arr => arr.length <= 1 ? (arr[0] || "")
  : arr.slice(0, -1).join(", ") + " and " + arr[arr.length - 1];
/* A layer may ship a payload and still say nothing in the prose — the written
   word studies are part of the Words tab the dictionary already announced, so
   they'd otherwise read as a second, separate feature. Blank noun = emitted but
   not advertised; without this filter the empty string lands in the list as a
   stray ", ,". */
const spokenLayers = presentLayers.filter(l => l.noun);
const contentSummary = spokenLayers.length ? ", plus " + andJoin(spokenLayers.map(l => l.foot(l.n))) : "";
const ledeLayers = spokenLayers.length ? " — plus " + andJoin(spokenLayers.map(l => l.noun)) + "." : ".";

/* Verse-text emission. Split (default): one Bible/search-data/bd-<t>.json per
   translation, written only when its content changed — the text is static, so
   routine rebuilds stop pushing ~17 MB through iCloud sync — and sidecars for
   translations that left the vault are removed. Inline (--inline): embedded as
   bd-* script tags, the fully self-contained page. The template prefers an
   inline tag when present and asks the host for the sidecar otherwise. */
if (!INLINE) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let wrote = 0, kept = 0;
  for (const t of TRANS) {
    const p = path.join(DATA_DIR, `bd-${t}.json`);
    const json = JSON.stringify(data[t]);
    if (fs.existsSync(p) && fs.readFileSync(p, "utf8") === json) { kept++; continue; }
    fs.writeFileSync(p, json);
    wrote++;
  }
  for (const f of fs.readdirSync(DATA_DIR)) {
    const m = f.match(/^bd-([A-Za-z0-9]+)\.json$/);
    if (m && !TRANS.includes(m[1])) { fs.unlinkSync(path.join(DATA_DIR, f)); console.log(`removed stale ${f}`); }
  }
  // The article bodies, in the order of the "ad" rows the page carries.
  const abPath = path.join(DATA_DIR, "ab.json");
  if (ARTICLES.length) {
    const json = JSON.stringify(ARTICLES.map(a => a[7]));
    if (fs.existsSync(abPath) && fs.readFileSync(abPath, "utf8") === json) kept++;
    else { fs.writeFileSync(abPath, json); wrote++; }
  } else if (fs.existsSync(abPath)) { fs.unlinkSync(abPath); console.log("removed stale ab.json"); }
  // The Church History note links, for a build that has only the shared pack.
  if (sourceLinks) {
    const p = path.join(VAULT, LINKS_REL), json = JSON.stringify(sourceLinks);
    if (json === "{}") {
      if (fs.existsSync(p)) { fs.unlinkSync(p); console.log("removed stale cn.json"); }
    } else if (fs.existsSync(p) && fs.readFileSync(p, "utf8") === json) kept++;
    else { fs.writeFileSync(p, json); wrote++; }
  }
  console.log(`search-data: ${wrote} sidecar${wrote === 1 ? "" : "s"} written, ${kept} unchanged`);
}

/* No study-layer payloads here: all four are sidecars in Bible/search-data/, which
   the page pulls on demand through the host hook. Only the STUDY manifest travels
   inside the page — see studyManifest() above. */
const dataScripts = [
  ...(INLINE ? TRANS.map(t => `<script type="application/json" id="bd-${t}">${enc(JSON.stringify(data[t]))}<\/script>`) : []),
  ...presentLayers.map(l => `<script type="application/json" id="${l.id}">${enc(JSON.stringify(l.data))}<\/script>`),
].join("\n");

/* STRUCT — max chapter per book, max verse per chapter, across all translations.
   The template used to derive this at boot by scanning all 124k rows, which alone
   forced every translation to load. Precomputed here it costs ~30 KB and no scan. */
const STRUCT = ORDER.map(() => ({ maxCh: 0, ch: {} }));
for (const t of TRANS) {
  for (const r of data[t]) {
    const b = STRUCT[r[0]];
    if (r[1] > b.maxCh) b.maxCh = r[1];
    if (!b.ch[r[1]] || r[2] > b.ch[r[1]]) b.ch[r[1]] = r[2];
  }
}

const books = JSON.stringify(ORDER);
const generated = new Date().toISOString().slice(0, 10);

/* ── translation-dependent UI ─────────────────────────────────────
   Built from the detected set so the page never advertises a translation the
   vault doesn't have. "All four" becomes "All N"; with one translation the
   picker is pointless, so it's dropped entirely. */
const DEFAULT_TRANS = TRANS[0];
const transMenu = TRANS
  .map(t => `        <button role="menuitemradio" data-t="${escHtml(t)}" aria-checked="${t === DEFAULT_TRANS}">${escHtml(t)}</button>`)
  .concat(TRANS.length > 1
    ? [`        <button role="menuitemradio" data-t="ALL" aria-checked="false">All ${TRANS.length}</button>`]
    : [])
  .join("\n");
const transList = TRANS.length === 1
  ? `the ${escHtml(TRANS[0])} text in your vault`
  : `all ${TRANS.length} Bible translations in your vault`;

/* Which release's template this is, for the page's last line. The plugin reads that line
   and calls a page without it older (pageMark() and markOf() in its main.js). A template
   that is byte for byte the one the installed plugin pins is that release's. Any other
   gets the version in the plugin's settings, which is what its own rebuild would write.
   Neither known: no line, rather than a guess. */
function templateTag(template) {
  const read = f => {
    try { return fs.readFileSync(path.join(VAULT, ".obsidian", "plugins", "bible-search", f), "utf8"); }
    catch { return ""; }
  };
  const main = read("main.js");
  const tag = main.match(/^const VAULT_TAG = "(v\d+\.\d+\.\d+)";/m);
  const pin = main.match(/^\s*"Bible\/bible-search-template\.html": "([0-9a-f]{64})"/m);
  if (tag && pin && crypto.createHash("sha256").update(template).digest("hex") === pin[1]) return tag[1];
  try {
    const saved = JSON.parse(read("data.json")).templateTag;
    return /^v\d+\.\d+\.\d+$/.test(saved) ? saved : null;
  } catch { return null; }
}

let html = fs.readFileSync(TEMPLATE, "utf8");
const TEMPLATE_TAG = templateTag(html);
html = html.replace("__DATA_SCRIPTS__", () => dataScripts)
           .replace("__BOOKS__", () => enc(books))
           .replace("__TRANS__", () => enc(JSON.stringify(TRANS)))
           .replace("__DEFAULT_TRANS__", () => enc(JSON.stringify(DEFAULT_TRANS)))
           .replace("__DEFAULT_TRANS_LABEL__", () => escHtml(DEFAULT_TRANS))
           .replace("__TRANS_MENU__", () => transMenu)
           .replace(/__TRANS_LIST__/g, () => transList)
           .replace(/__TRANS_DOT__/g, () => escHtml(TRANS.join(" · ")))
           .replace("__TRANS_HIDDEN__", () => (TRANS.length > 1 ? "" : " hidden"))
           .replace("__STRUCT__", () => enc(JSON.stringify(STRUCT)))
           .replace("__STUDY__", () => enc(JSON.stringify(STUDY)))
           .replace("__LEDE_LAYERS__", () => ledeLayers)
           .replace("__CONTENT_SUMMARY__", () => contentSummary)
           .replace("__SELF_CONTAINED__", () => (INLINE
             ? "Self-contained — works offline, no network."
             : "Works offline inside Obsidian — verse text loads from the vault, so this file needs the Bible Search plugin."))
           .replace("__GENERATED__", () => generated);
if (TEMPLATE_TAG) html += `\n<!-- bible-search-template ${TEMPLATE_TAG} -->\n`;

/* Only write when the content actually changed. The file is ~20 MB and lives in an
   iCloud-synced vault: rewriting it byte-identical still costs a full re-sync to
   every device, and reloads any open search view for nothing. The __GENERATED__
   date is part of the content, so a rebuild on a new day does rewrite — that's
   intended, it's a real change to what the page says. */
const prev = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : null;
const mb = Buffer.byteLength(html) / 1024 / 1024;
const shellMb = (Buffer.byteLength(html) - Buffer.byteLength(dataScripts)) / 1024 / 1024;
if (prev === html) {
  console.log(`\n${OUT} unchanged (${mb.toFixed(1)} MB) — not rewritten, nothing to re-sync`);
} else {
  fs.writeFileSync(OUT, html);
  console.log(INLINE
    ? `\nWrote ${OUT} (${mb.toFixed(1)} MB self-contained — ${shellMb.toFixed(2)} MB parsed at boot, verse text on demand)`
    : `\nWrote ${OUT} (${mb.toFixed(1)} MB shell — verse text in Bible/search-data/, loaded on demand)`);
}
