/**
 * post-types.mjs — the one list of post types: where a type is delivered, what marks its folder, and
 * which files it carries. Read by the scanner, the archiver, the number backfill, deliver and Studio.
 *
 * PACS0001 — the enterprise repo keeps its own copy of these rules (validate-contract.mjs, modules.json,
 * the contract docs): a type added or changed here changes there too — AGENTS.md (known sites, not exhaustive)
 *
 *   queueDir  folder under queue/;  depth 2 = <DATE>/<candidate>, depth 1 = <DATE>-<slug>
 *   marker    any one of these files makes a folder this type
 *   primary   the file whose archived copy (<archivePrefix>-NNN.<ext>) identifies the post
 *   needs     raw backgrounds deliver insists on: they exist nowhere else (PACS0004)
 *   files     delivered name -> name in dispatch-posts ({n} = NNN, $1 = captured part), in copy order
 *   staging   path in work/<id>-<DATE>-<slug>/ -> delivered name. News stages a whole batch, so its
 *             first capture is the candidate number and its second the variation
 */
export const POST_TYPES = [
  {
    id: 'news', aliases: [], queueDir: 'Pietro Dispatch', depth: 2, folder: /^candidate-/,
    marker: /^post-[12]\.png$/, primary: 'post-1.png', archivePrefix: 'news',
    files: [
      ['post-1.png', 'news-{n}.png'], ['bg-1.png', 'bg-news-{n}.png'], ['caption-1.txt', 'caption-news-{n}.txt'],
      ['post-2.png', 'news-{n}-b.png'], ['bg-2.png', 'bg-news-{n}-b.png'], ['caption-2.txt', 'caption-news-{n}-b.txt'],
    ],
    staging: [
      [/^meta\/(\d{2,})\.json$/, 'meta.json'], [/^cards\/post-(\d{2,})-([12])\.png$/, 'post-$2.png'],
      [/^backgrounds\/bg-(\d{2,})-([12])\.png$/, 'bg-$2.png'], [/^captions\/caption-(\d{2,})-([12])\.txt$/, 'caption-$2.txt'],
    ],
  },
  {
    id: 'slides', aliases: [], queueDir: 'Pietro Slides', depth: 1, folder: /^\d{4}-\d{2}-\d{2}-/,
    marker: /^slides\.pdf$/, primary: 'slides.pdf', archivePrefix: 'slides',
    files: [
      ['slides.pdf', 'slides-{n}.pdf'], ['post-01.png', 'slides-{n}.png'], ['caption.txt', 'caption-slides-{n}.txt'], ['spec.json', 'slides-{n}.json'],
      [/^bg-([\w-]+)\.png$/, 'bg-slides-{n}-$1.png'],   // PACS0004 — raw backgrounds keep a deck re-renderable — AGENTS.md (known sites, not exhaustive)
    ],
    staging: [
      [/^(slides\.pdf|caption\.txt|meta\.json)$/, '$1'], [/^slides\/(post-[\w-]+\.png)$/, '$1'],
      [/^backgrounds\/(bg-[\w-]+\.png)$/, '$1'], [/^slides\.json$/, 'spec.json'],
    ],
  },
  {
    id: 'article', aliases: [], queueDir: 'Pietro Articles', depth: 1, folder: /^\d{4}-\d{2}-\d{2}-/,
    marker: /^banner-[12]\.png$/, primary: 'banner-1.png', archivePrefix: 'article', needs: ['bg-1.png', 'bg-2.png'],
    files: [
      ['banner-1.png', 'article-{n}.png'], ['bg-1.png', 'bg-article-{n}.png'],
      ['banner-2.png', 'article-{n}-b.png'], ['bg-2.png', 'bg-article-{n}-b.png'], ['caption.txt', 'caption-article-{n}.txt'],
    ],
    staging: [[/^(caption\.txt|meta\.json)$/, '$1'], [/^banners\/(banner-[12]\.png)$/, '$1'], [/^backgrounds\/(bg-[12]\.png)$/, '$1']],
  },
  {
    id: 'fluxogram', aliases: ['fluxo'], queueDir: 'Pietro Fluxograms', depth: 1, folder: /^\d{4}-\d{2}-\d{2}-/,
    marker: /^fluxogram\.png$/, primary: 'fluxogram.png', archivePrefix: 'pietro-fluxo',
    files: [
      ['fluxogram.png', 'pietro-fluxo-{n}.png'], ['spec.json', 'pietro-fluxo-{n}.json'],
      [/^bg\.(png|jpg)$/, 'bg-pietro-fluxo-{n}.$1'], ['caption.txt', 'caption-pietro-fluxo-{n}.txt'],
    ],
    staging: [[/^(fluxogram\.png|spec\.json|caption\.txt|meta\.json|bg\.(?:png|jpg))$/, '$1']],
  },
  {
    id: 'tutorial', aliases: [], queueDir: 'Pietro Tutorials', depth: 1, folder: /^\d{4}-\d{2}-\d{2}-/,
    marker: /^tutorial\.png$/, primary: 'tutorial.png', archivePrefix: 'tutorial', needs: ['bg.png'],
    files: [
      ['tutorial.png', 'tutorial-{n}.png'], [/^bg\.png$/, 'bg-tutorial-{n}.png'],
      [/^(?!bg\.|tutorial\.)([\w-]+)\.png$/, 'tutorial-{n}-$1.png'],   // the step images the spec names
      ['spec.json', 'tutorial-{n}.json'], ['caption.txt', 'caption-tutorial-{n}.txt'],
    ],
    staging: [[/^(tutorial\.png|spec\.json|caption\.txt|meta\.json|[\w-]+\.png)$/, '$1']],   // the step images sit beside the spec
  },
];

export function postType(id) {
  const t = POST_TYPES.find((x) => x.id === id || x.aliases.includes(id));
  if (!t) throw new Error(`unknown post type "${id}"; one of: ${POST_TYPES.map((x) => x.id).join(', ')}`);
  return t;
}

/** The type of a delivered folder, from its name and file names. Refuses a folder that fits none or several. */
export function detectType(folderName, names) {
  if (/^candidate-/.test(folderName)) return postType('news');
  const hits = POST_TYPES.filter((t) => names.some((n) => t.marker.test(n)));
  if (hits.length === 1) return hits[0];
  throw new Error(hits.length ? `mixed folder ${folderName}: markers for ${hits.map((t) => t.id).join(' + ')}; fix the delivery or pass --type`
    : `cannot detect the post type of ${folderName}: no marker file; pass --type`);
}

/** [[delivered name, archived name]] for the files a folder really has. */
export function archivePlan(type, names, nnn) {
  return type.files.flatMap(([from, to]) => names
    .filter((n) => (from instanceof RegExp ? from.test(n) : from === n)).sort()
    .map((n) => [n, (from instanceof RegExp ? n.replace(from, to) : to).replace('{n}', nnn)]));
}
