/* The Studio room around an editor: the way home, the maker's name, and the controls as one side panel.
   Loaded in <head> by each page in renderer/, on screen only. The page keeps its own controls and their logic;
   shell.css draws them. PACS0012 — AGENTS.md (known sites, not exhaustive) */
(() => {
  const NAME = { news: 'News', article: 'Article', tutorial: 'Tutorial', quote: 'Quote', slides: 'Slides', fluxogram: 'Fluxogram', 'linkedin-banner': 'Banner' };
  const HINT = { slides: 'Click any text to edit it, or a slide for its picture.', fluxogram: 'Click anything on the diagram to change it.', 'linkedin-banner': 'Your LinkedIn cover, 1584 by 396.' };
  const page = location.pathname.split('/').pop().replace(/\.html$/, '').replace(/\.(dark|light)$/, '');
  const stacked = matchMedia('(max-width:900px)');

  /** The space a canvas may fill. Each page's fit() asks for it; the numbers match .stage-wrap in shell.css. */
  window.studioStage = () => (stacked.matches ? { w: innerWidth - 32, h: innerHeight * .54 - 88 } : { w: innerWidth - 48 - 460, h: innerHeight - 92 - 44 });

  addEventListener('DOMContentLoaded', () => {
    const home = document.createElement('a'); home.className = 'mark'; home.href = '/'; home.title = 'Back to Studio';
    home.innerHTML = '<i></i><span>Pietro<sup>.works</sup></span><b>Studio</b>'; document.body.append(home);
    const panel = document.querySelector('.dock,#ed-bar,#sed-bar,.controls'); if (!panel || !NAME[page]) return;
    document.body.classList.add('studio'); panel.classList.add('panel');
    document.querySelectorAll('#ed-pop,#sed-pop').forEach((p) => p.classList.add('panel', 'over'));
    const name = document.createElement('h2'), hint = document.createElement('p');
    name.textContent = NAME[page]; hint.textContent = HINT[page] || 'Click the text on the card to edit it.'; hint.className = 'hint'; panel.prepend(name, hint);
    for (const g of panel.querySelectorAll('.ctrl-group')) for (const i of g.querySelectorAll('input:not([type=checkbox])')) i.setAttribute('aria-label', i.type === 'number' ? 'Card number' : g.querySelector('label')?.textContent || name.textContent);
    dispatchEvent(new Event('resize'));
    // a card with nothing on it yet shows where to write; the text is replaced like any other
    setTimeout(() => { for (const [id, words] of [['headline', 'Write the headline here'], ['summary', 'Then the one line that explains it.'], ['deck', 'Then the one line that explains it.']]) { const e = document.getElementById(id); if (e && !e.textContent.trim()) { e.textContent = words; e.dispatchEvent(new Event('input', { bubbles: true })); } } }, 700);
  });
})();
