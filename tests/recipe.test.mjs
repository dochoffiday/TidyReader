import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// content/recipe.js is a plain script that runs inside web pages. It touches nothing but its own argument, so
// run it in an empty context. Objects made inside the vm have another prototype, which strict deepEqual rejects:
// copy results out through JSON.
const context = {};
context.globalThis = context;
vm.runInNewContext(fs.readFileSync(new URL('../content/recipe.js', import.meta.url), 'utf8'), context);
const R = context.__tidyreaderRecipe;
const copy = (value) => JSON.parse(JSON.stringify(value));

// What WP Recipe Maker publishes for plantyou.com/chia-berry-jam (trimmed).
const WPRM = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', name: 'PlantYou' },
    {
      '@type': 'Recipe',
      name: 'Chia Berry Jam',
      description: 'A super-easy berry jam with less sugar and more fiber.',
      image: ['https://x.test/jam-500x500.jpg', 'https://x.test/jam-500x375.jpg'],
      recipeYield: ['2', '2 cups'],
      cookTime: 'PT20M',
      totalTime: 'PT20M',
      recipeIngredient: ['2 cups fresh blueberries (or berries of choice)', '2 tablespoons chia seeds', '1 lemon (juiced)', '1 tablespoon maple syrup'],
      recipeInstructions: [
        { '@type': 'HowToStep', text: 'In a skillet over medium heat, add the blueberries and a little water.', name: 'In a skillet over medium heat, add the blueberries and a little water.' },
        { '@type': 'HowToStep', text: 'Mash the berries.' },
        { '@type': 'HowToStep', text: 'Stir in the chia seeds, lemon juice &amp; maple syrup.' },
        { '@type': 'HowToStep', text: 'Cool, then refrigerate.' },
      ],
      nutrition: { '@type': 'NutritionInformation', calories: '177.5', servingSize: '1 serving', sugarContent: '19 g' },
    },
  ],
};

test('plain / decode: tags go, entities become characters, line breaks survive', () => {
  assert.equal(R.plain('1 &frac12; cups <a href="x">maple&nbsp;syrup</a> &amp; &#8531; &#x00bd;'), '1 ½ cups maple syrup & ⅓ ½');
  assert.equal(R.plain('one<br>two</p><p>three'), 'one\ntwo\nthree');
  assert.equal(R.plain('a   b\t\tc'), 'a b c');
  assert.equal(R.plain('less than <5 g and 3 > 2'), 'less than <5 g and 3 > 2', 'a bare < is not a tag');
  assert.equal(R.plain('&bogus; &#99999999999;'), '&bogus; &#99999999999;', 'what it cannot decode is left alone');
  assert.equal(R.plain(null), '');
  assert.equal(R.plain({ a: 1 }), '', 'objects are not text');
  assert.equal(R.plain(250), '250');
});

test('formatDuration: ISO 8601 into words, anything else passed through', () => {
  assert.equal(R.formatDuration('PT20M'), '20 min');
  assert.equal(R.formatDuration('PT1H15M'), '1 hr 15 min');
  assert.equal(R.formatDuration('PT2H'), '2 hr');
  assert.equal(R.formatDuration('PT90M'), '1 hr 30 min');
  assert.equal(R.formatDuration('P1DT2H'), '1 day 2 hr');
  assert.equal(R.formatDuration('P2D'), '2 days');
  assert.equal(R.formatDuration('P0DT0H20M'), '20 min');
  assert.equal(R.formatDuration('PT0M'), '');
  assert.equal(R.formatDuration('PT'), '');
  assert.equal(R.formatDuration('20 minutes'), '20 minutes');
  assert.equal(R.formatDuration(undefined), '');
  assert.equal(R.formatDuration(null), '');
});

test('formatYield: a number repeated inside a longer entry is dropped', () => {
  assert.equal(R.formatYield(['2', '2 cups']), '2 cups');
  assert.equal(R.formatYield('4'), '4');
  assert.equal(R.formatYield(6), '6');
  assert.equal(R.formatYield(['4 servings', '4']), '4 servings');
  assert.equal(R.formatYield(['12 muffins', '1 dozen']), '12 muffins, 1 dozen');
  assert.equal(R.formatYield(['2', '2']), '2');
  assert.equal(R.formatYield(undefined), '');
});

test('imageUrl: string, list, ImageObject; only http(s)', () => {
  assert.equal(R.imageUrl('https://x.test/a.jpg'), 'https://x.test/a.jpg');
  assert.equal(R.imageUrl(['data:image/png;base64,AAAA', 'https://x.test/b.jpg']), 'https://x.test/b.jpg');
  assert.equal(R.imageUrl({ '@type': 'ImageObject', url: 'https://x.test/c.jpg' }), 'https://x.test/c.jpg');
  assert.equal(R.imageUrl([{ contentUrl: 'https://x.test/d.jpg' }]), 'https://x.test/d.jpg');
  assert.equal(R.imageUrl('/relative.jpg'), '');
  assert.equal(R.imageUrl(undefined), '');
});

test('normalizeInstructions: strings, HowToStep lists, sections, nesting', () => {
  assert.deepEqual(copy(R.normalizeInstructions('Chop the onion.\nFry it.\n\nServe.')), [{ name: '', steps: ['Chop the onion.', 'Fry it.', 'Serve.'] }]);
  assert.deepEqual(copy(R.normalizeInstructions(['Mix.', 'Bake.'])), [{ name: '', steps: ['Mix.', 'Bake.'] }]);
  assert.deepEqual(copy(R.normalizeInstructions([{ '@type': 'HowToStep', text: 'One &amp; two' }, { '@type': 'HowToStep', name: 'Only a name' }])), [
    { name: '', steps: ['One & two', 'Only a name'] },
  ]);
  const sectioned = [
    { '@type': 'HowToStep', text: 'Preheat the oven.' },
    { '@type': 'HowToSection', name: 'The dough', itemListElement: [{ '@type': 'HowToStep', text: 'Knead.' }, { '@type': 'HowToStep', text: 'Rest.' }] },
    { '@type': 'HowToSection', name: 'The filling', itemListElement: { '@type': 'HowToStep', text: 'Simmer.' } },
    { '@type': 'HowToStep', text: 'Assemble.' },
  ];
  assert.deepEqual(copy(R.normalizeInstructions(sectioned)), [
    { name: '', steps: ['Preheat the oven.'] },
    { name: 'The dough', steps: ['Knead.', 'Rest.'] },
    { name: 'The filling', steps: ['Simmer.'] },
    { name: '', steps: ['Assemble.'] },
  ]);
  assert.deepEqual(copy(R.normalizeInstructions({ '@type': 'ItemList', itemListElement: [{ text: 'A' }, { text: 'B' }] })), [{ name: '', steps: ['A', 'B'] }]);
  assert.deepEqual(copy(R.normalizeInstructions(undefined)), []);
  assert.deepEqual(copy(R.normalizeInstructions([{ '@type': 'HowToSection', name: 'Empty', itemListElement: [] }])), []);
});

test('normalizeNutrition: known facts in order, bare numbers get their unit', () => {
  const n = copy(R.normalizeNutrition({ calories: '177.5', proteinContent: '3', sugarContent: '19 g', sodiumContent: '12', fooContent: '9', servingSize: '1 cup' }));
  assert.deepEqual(n, {
    serving: '1 cup',
    facts: [
      { label: 'Calories', value: '177.5 kcal' },
      { label: 'Protein', value: '3 g' },
      { label: 'Sugar', value: '19 g' },
      { label: 'Sodium', value: '12 mg' },
    ],
  });
  assert.deepEqual(copy(R.normalizeNutrition(undefined)), { serving: '', facts: [] });
});

test('pickRecipe: finds the recipe inside @graph and normalises it', () => {
  const r = copy(R.pickRecipe([WPRM]));
  assert.equal(r.name, 'Chia Berry Jam');
  assert.equal(r.cook, '20 min');
  assert.equal(r.prep, '');
  assert.equal(r.yield, '2 cups');
  assert.equal(r.image, 'https://x.test/jam-500x500.jpg');
  assert.equal(r.ingredients.length, 4);
  assert.equal(r.sections.length, 1);
  assert.deepEqual(r.sections[0].steps.slice(2, 3), ['Stir in the chia seeds, lemon juice & maple syrup.']);
});

test('pickRecipe: Recipe types as a list or a URL, mainEntity, arrays of blocks', () => {
  const node = { '@type': ['Recipe', 'Thing'], name: 'A', recipeIngredient: ['x'], recipeInstructions: 'Do it.' };
  assert.equal(R.pickRecipe([node]).name, 'A');
  assert.equal(R.pickRecipe([{ ...node, '@type': 'https://schema.org/Recipe' }]).name, 'A');
  assert.equal(R.pickRecipe([{ '@type': 'WebPage', mainEntity: node }]).name, 'A');
  assert.equal(R.pickRecipe([[{ '@type': 'Organization' }, node]]).name, 'A');
  assert.equal(R.pickRecipe([{ '@type': 'Article', name: 'A' }]), null, 'not a recipe');
  assert.equal(R.pickRecipe([]), null);
  assert.equal(R.pickRecipe(undefined), null);
});

test('pickRecipe: needs ingredients and steps; two different recipes means none; the same one twice means one', () => {
  const base = { '@type': 'Recipe', name: 'A', recipeIngredient: ['x'], recipeInstructions: ['Do it.'] };
  assert.equal(R.pickRecipe([{ ...base, recipeIngredient: [] }]), null, 'no ingredients');
  assert.equal(R.pickRecipe([{ ...base, recipeInstructions: [] }]), null, 'no steps');
  assert.equal(R.pickRecipe([base, { ...base, name: 'B' }]), null, 'a round-up: which one?');
  const twice = R.pickRecipe([base, { ...base, name: 'a', recipeInstructions: ['Do it.', 'Then more.'] }]);
  assert.equal(twice.sections[0].steps.length, 2, 'the fuller copy wins');
  assert.equal(R.pickRecipe([{ ...base, recipeIngredient: [] }, { ...base, name: 'B' }]).name, 'B', 'an unusable one does not make the page ambiguous');
});

test('recipeHtml: cover, description, facts, lists, nutrition, in order and escaped', () => {
  const html = R.recipeHtml(R.pickRecipe([WPRM]), { cover: 'https://x.test/jam.jpg', coverAlt: 'Jam in a jar' });
  const order = ['<figure role="doc-cover"><img src="https://x.test/jam.jpg" alt="Jam in a jar"></figure>', '<p><em>A super-easy', '<strong>Time:</strong> 20 min', '<h2>Ingredients</h2><ul><li>2 cups fresh blueberries', '<h2>Instructions</h2><ol><li>In a skillet', '<strong>Nutrition</strong> (1 serving): Calories 177.5 kcal &middot; Sugar 19 g'];
  let at = -1;
  for (const part of order) {
    const found = html.indexOf(part);
    assert.ok(found > at, `"${part}" comes after position ${at}: ${html}`);
    at = found;
  }
  assert.match(html, /<strong>Makes:<\/strong> 2 cups/);
  assert.ok(!/<h1/.test(html), 'the title is the viewer\'s job');
  assert.ok(!/Equipment|Notes/.test(html), 'sections with nothing in them are left out');
  assert.match(html, /lemon juice &amp; maple syrup/, 'text is escaped');
});

test('recipeHtml: times, yield labels, groups, equipment and notes', () => {
  const r = {
    name: 'Soup',
    description: '',
    image: '',
    prep: '10 min',
    cook: '30 min',
    total: '40 min',
    yield: '4',
    ingredients: ['1 onion', '2 carrots', '1 cup stock', 'salt'],
    tools: ['A pot'],
    sections: [{ name: 'Soup', steps: ['Chop.', 'Simmer.'] }, { name: 'To serve', steps: ['Ladle.'] }],
    nutrition: { serving: '', facts: [] },
  };
  const html = R.recipeHtml(r, {
    ingredientGroups: [{ name: 'Base', count: 2 }, { name: 'Liquid', count: 1 }, { name: '', count: 1 }],
    notesHtml: '<p>Keeps for <b>3 days</b>.</p>',
  });
  assert.match(html, /<strong>Prep:<\/strong> 10 min &middot; <strong>Cook:<\/strong> 30 min &middot; <strong>Total:<\/strong> 40 min &middot; <strong>Serves:<\/strong> 4/);
  assert.match(html, /<h3>Base<\/h3><ul><li>1 onion<\/li><li>2 carrots<\/li><\/ul><h3>Liquid<\/h3><ul><li>1 cup stock<\/li><\/ul><ul><li>salt<\/li><\/ul>/);
  assert.match(html, /<h2>Equipment<\/h2><ul><li>A pot<\/li><\/ul>/, 'tools from the structured data');
  assert.match(html, /<h3>Soup<\/h3><ol><li>Chop\.<\/li><li>Simmer\.<\/li><\/ol><h3>To serve<\/h3><ol><li>Ladle\.<\/li><\/ol>/);
  assert.match(html, /<h2>Notes<\/h2><p>Keeps for <b>3 days<\/b>\.<\/p>/);
  // Groups that do not add up to the ingredients (a page we misread) are ignored rather than shuffling the list.
  const flat = R.recipeHtml(r, { ingredientGroups: [{ name: 'Base', count: 9 }] });
  assert.match(flat, /<h2>Ingredients<\/h2><ul><li>1 onion<\/li><li>2 carrots<\/li><li>1 cup stock<\/li><li>salt<\/li><\/ul>/);
  // Page equipment (with links) beats the bare list of tool names.
  assert.match(R.recipeHtml(r, { equipmentHtml: '<ul><li><a href="https://x.test">A pot</a></li></ul>' }), /<h2>Equipment<\/h2><ul><li><a href="https:\/\/x.test">A pot<\/a>/);
});

test('recipeHtml: a name or a URL cannot break out of the markup', () => {
  const r = R.pickRecipe([{ '@type': 'Recipe', name: 'X', recipeIngredient: ['<img src=x onerror=alert(1)>', '"quoted" & <b>bold</b>'], recipeInstructions: ['Run <script>alert(1)</script> now'] }]);
  const html = R.recipeHtml(r, { cover: 'https://x.test/a.jpg" onerror="alert(1)', coverAlt: '"><script>' });
  assert.ok(!/<script|<img src=x|onerror=alert/.test(html.replace(/alt="[^"]*"|src="[^"]*"/g, '')), html);
  assert.ok(!/<script/.test(html), html);
  assert.match(html, /&quot;quoted&quot; &amp; bold/);
});
