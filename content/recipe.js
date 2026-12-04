// Injected into the page before content/extract.js. Reads a schema.org Recipe (the JSON-LD block that almost
// every recipe site publishes so search engines can show it) and builds the HTML for the "Recipe card" view.
//
// Everything here is a pure function of plain data (no DOM), so it runs the same in the page and in the Node
// tests. extract.js does the page-specific part: it finds the JSON-LD blocks, the recipe's photo, and the
// notes / equipment / ingredient groups that the structured data usually leaves out.
//
// The result is kept on globalThis, not as top-level declarations, because this file is injected again on
// every click and a second `const` of the same name would throw.
'use strict';

globalThis.__tidyreaderRecipe = (function () {
  // ---------------------------------------------------------------- text
  // Recipe plugins write HTML entities and sometimes tags into their JSON ("1 &frac12; cups", "<a>maple syrup</a>").
  const NAMED = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’',
    ldquo: '“', rdquo: '”', hellip: '…', deg: '°', times: '×', frac12: '½', frac13: '⅓', frac23: '⅔', frac14: '¼',
    frac34: '¾', frac15: '⅕', frac18: '⅛', frac38: '⅜', frac58: '⅝', frac78: '⅞', eacute: 'é', egrave: 'è',
    agrave: 'à', aacute: 'á', acirc: 'â', auml: 'ä', ccedil: 'ç', ecirc: 'ê', iacute: 'í', icirc: 'î', ntilde: 'ñ',
    oacute: 'ó', ocirc: 'ô', ouml: 'ö', uacute: 'ú', ucirc: 'û', uuml: 'ü',
  };

  function decode(text) {
    return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, entity) => {
      if (entity[0] === '#') {
        const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      const known = NAMED[entity] !== undefined ? NAMED[entity] : NAMED[entity.toLowerCase()];
      return known === undefined ? whole : known;
    });
  }

  /** Plain text with single spaces: tags removed, entities decoded, line breaks kept as "\n". */
  function plain(value) {
    if (value === null || value === undefined || typeof value === 'object') return '';
    const text = decode(
      String(value)
        .replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, '\n')
        .replace(/<\/?[a-z][^>]*>/gi, ''),
    );
    return text
      .split('\n')
      .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  const oneLine = (value) => plain(value).replace(/\s*\n\s*/g, ' ');

  const escapeHtml = (value) =>
    String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // ---------------------------------------------------------------- finding the recipe
  const typesOf = (node) =>
    []
      .concat((node && node['@type']) || [])
      .map((t) => String(t).replace(/^.*[/#]/, '').toLowerCase());

  const isRecipe = (node) => !!node && typeof node === 'object' && typesOf(node).includes('recipe');

  /** Every Recipe node in parsed JSON-LD blocks: top level, inside @graph (Yoast and others), or as a page's mainEntity. */
  function findRecipes(blocks) {
    const found = [];
    const visit = (value, depth) => {
      if (!value || typeof value !== 'object' || depth > 6) return;
      if (Array.isArray(value)) {
        for (const item of value) visit(item, depth + 1);
        return;
      }
      if (isRecipe(value)) found.push(value);
      visit(value['@graph'], depth + 1);
      visit(value.mainEntity, depth + 1);
    };
    visit(blocks, 0);
    return found;
  }

  // ---------------------------------------------------------------- fields
  /** "PT1H15M" -> "1 hr 15 min". Text that is not an ISO duration ("20 minutes") is passed through. */
  function formatDuration(value) {
    const text = String(value === null || value === undefined ? '' : value).trim();
    const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(text);
    if (!m) return typeof value === 'string' ? oneLine(value) : '';
    const total = Math.round((+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0) + (+m[4] || 0) / 60);
    if (total <= 0) return '';
    const days = Math.floor(total / 1440);
    const hours = Math.floor((total % 1440) / 60);
    const minutes = total % 60;
    return [days && `${days} ${days === 1 ? 'day' : 'days'}`, hours && `${hours} hr`, minutes && `${minutes} min`].filter(Boolean).join(' ');
  }

  /** recipeYield is a string, a number or a list that repeats itself (["2", "2 cups"]): keep what says the most. */
  function formatYield(value) {
    const items = [...new Set([].concat(value === null || value === undefined ? [] : value).map(oneLine).filter(Boolean))];
    return items
      .filter((item) => !(/^\d+(?:\.\d+)?$/.test(item) && items.some((other) => other !== item && other.startsWith(item + ' '))))
      .join(', ');
  }

  /** The first http(s) address in a schema.org image: a string, a list, or an ImageObject. */
  function imageUrl(value) {
    for (const item of [].concat(value || [])) {
      const url = typeof item === 'string' ? item : item && typeof item === 'object' ? item.url || item.contentUrl : '';
      if (typeof url === 'string' && /^https?:\/\//i.test(url.trim())) return url.trim();
    }
    return '';
  }

  /**
   * recipeInstructions is a string, a list of strings, a list of HowToStep, or HowToSection groups of steps.
   * Returns [{ name, steps: [text] }]; steps outside any named section share one section with no name.
   */
  function normalizeInstructions(value) {
    const sections = [];
    let loose = null;
    const addStep = (text) => {
      if (!text) return;
      if (!loose) sections.push((loose = { name: '', steps: [] }));
      loose.steps.push(text);
    };
    const walk = (item, depth) => {
      if (item === null || item === undefined || depth > 6) return;
      if (typeof item === 'string') {
        for (const line of plain(item).split('\n')) addStep(line);
      } else if (Array.isArray(item)) {
        for (const child of item) walk(child, depth + 1);
      } else if (typeof item === 'object') {
        const types = typesOf(item);
        if (types.includes('howtosection') || (item.itemListElement && !types.includes('howtostep'))) {
          const inner = normalizeInstructions(item.itemListElement);
          const steps = inner.flatMap((s) => s.steps);
          if (steps.length) {
            sections.push({ name: oneLine(item.name), steps });
            loose = null;
          }
        } else {
          addStep(oneLine(item.text || item.description || item.name));
        }
      }
    };
    walk(value, 0);
    return sections;
  }

  const NUTRITION = [
    ['calories', 'Calories', ' kcal'], ['carbohydrateContent', 'Carbs', ' g'], ['proteinContent', 'Protein', ' g'],
    ['fatContent', 'Fat', ' g'], ['saturatedFatContent', 'Saturated fat', ' g'], ['fiberContent', 'Fiber', ' g'],
    ['sugarContent', 'Sugar', ' g'], ['sodiumContent', 'Sodium', ' mg'], ['cholesterolContent', 'Cholesterol', ' mg'],
  ];

  /** [{ label, value }] for the nutrition facts that are there. A bare number gets the unit schema.org specifies. */
  function normalizeNutrition(node) {
    if (!node || typeof node !== 'object') return { serving: '', facts: [] };
    const facts = [];
    for (const [key, label, unit] of NUTRITION) {
      const value = oneLine(node[key]);
      if (value) facts.push({ label, value: /^\d+(?:\.\d+)?$/.test(value) ? value + unit : value });
    }
    return { serving: oneLine(node.servingSize), facts };
  }

  /** Turns a schema.org Recipe node into plain fields, or null when it has no ingredients or no steps. */
  function normalizeRecipe(node) {
    if (!isRecipe(node)) return null;
    const ingredients = []
      .concat(node.recipeIngredient || node.ingredients || [])
      .map(oneLine)
      .filter(Boolean);
    const sections = normalizeInstructions(node.recipeInstructions);
    if (!ingredients.length || !sections.some((s) => s.steps.length)) return null;
    const tools = []
      .concat(node.tool || node.tools || [])
      .map((t) => oneLine(t && typeof t === 'object' ? t.name : t))
      .filter(Boolean);
    return {
      name: oneLine(node.name),
      description: oneLine(node.description).slice(0, 600),
      image: imageUrl(node.image),
      prep: formatDuration(node.prepTime),
      cook: formatDuration(node.cookTime),
      total: formatDuration(node.totalTime),
      yield: formatYield(node.recipeYield),
      ingredients,
      tools,
      sections,
      nutrition: normalizeNutrition(node.nutrition),
    };
  }

  /**
   * The one recipe on the page, or null. A page with several different recipes (a round-up) is not offered a
   * recipe card, since there is no telling which one is wanted; the same recipe published twice counts once.
   */
  function pickRecipe(blocks) {
    const usable = findRecipes(blocks)
      .map(normalizeRecipe)
      .filter(Boolean);
    const names = new Set(usable.map((r) => r.name.toLowerCase()));
    if (!usable.length || names.size > 1) return null;
    const size = (r) => r.ingredients.length + r.sections.reduce((n, s) => n + s.steps.length, 0);
    return usable.reduce((best, r) => (size(r) > size(best) ? r : best));
  }

  // ---------------------------------------------------------------- the card
  function factsHtml(r) {
    const times = [['Prep', r.prep], ['Cook', r.cook], ['Total', r.total]].filter(([, v]) => v);
    const distinct = new Set(times.map(([, v]) => v));
    const parts = distinct.size === 1 ? [['Time', times[0][1]]] : times;
    if (r.yield) parts.push([/^\d+(?:\.\d+)?$/.test(r.yield) ? 'Serves' : 'Makes', r.yield]);
    if (!parts.length) return '';
    return '<p>' + parts.map(([label, value]) => `<strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}`).join(' &middot; ') + '</p>';
  }

  const listHtml = (tag, items) => `<${tag}>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</${tag}>`;

  /** Ingredient groups ("For the sauce") are not in the structured data; extract.js reads how many belong to each. */
  function ingredientsHtml(ingredients, groups) {
    const total = (groups || []).reduce((n, g) => n + g.count, 0);
    if (!groups || groups.length < 1 || total !== ingredients.length || !groups.some((g) => g.name)) return listHtml('ul', ingredients);
    let at = 0;
    return groups
      .filter((g) => g.count > 0)
      .map((g) => {
        const items = ingredients.slice(at, at + g.count);
        at += g.count;
        return (g.name ? `<h3>${escapeHtml(g.name)}</h3>` : '') + listHtml('ul', items);
      })
      .join('');
  }

  function nutritionHtml(n) {
    if (!n.facts.length) return '';
    const per = n.serving ? `(${escapeHtml(n.serving)})` : '(per serving)';
    return `<p><strong>Nutrition</strong> ${per}: ${n.facts.map((f) => `${escapeHtml(f.label)} ${escapeHtml(f.value)}`).join(' &middot; ')}</p>`;
  }

  /**
   * HTML for the card. `extras` carries what only the page itself knows:
   *   cover, coverAlt     address and alt text of the photo
   *   ingredientGroups    [{ name, count }] in order, when the page groups its ingredients
   *   equipmentHtml, notesHtml   already-extracted HTML for those two sections
   * The title is not part of it: the viewer's title block shows it.
   */
  function recipeHtml(r, extras = {}) {
    const out = [];
    if (extras.cover) out.push(`<figure role="doc-cover"><img src="${escapeHtml(extras.cover)}" alt="${escapeHtml(extras.coverAlt || r.name)}"></figure>`);
    if (r.description) out.push(`<p><em>${escapeHtml(r.description)}</em></p>`);
    out.push(factsHtml(r));
    out.push('<h2>Ingredients</h2>' + ingredientsHtml(r.ingredients, extras.ingredientGroups));
    if (extras.equipmentHtml) out.push('<h2>Equipment</h2>' + extras.equipmentHtml);
    else if (r.tools.length) out.push('<h2>Equipment</h2>' + listHtml('ul', r.tools));
    out.push(
      '<h2>Instructions</h2>' +
        r.sections
          .filter((s) => s.steps.length)
          .map((s) => (s.name ? `<h3>${escapeHtml(s.name)}</h3>` : '') + listHtml('ol', s.steps))
          .join(''),
    );
    if (extras.notesHtml) out.push('<h2>Notes</h2>' + extras.notesHtml);
    out.push(nutritionHtml(r.nutrition));
    return out.filter(Boolean).join('');
  }

  return { decode, plain, formatDuration, formatYield, imageUrl, normalizeInstructions, normalizeNutrition, findRecipes, normalizeRecipe, pickRecipe, recipeHtml };
})();

// executeScript({files}) returns the script's completion value; the assignment above is an object, which is
// fine, but end on undefined like extract.js does so nothing odd is ever handed back.
undefined;
