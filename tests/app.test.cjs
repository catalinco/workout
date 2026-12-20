const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
const file = 'programs/a.csv';
const otherFile = 'programs/b.csv';
const workout = ['day,exercise,week,sets,reps', ...Array.from({ length: 12 }, (_, i) => `Day 1,Squat,${i+1},3,5`)].join('\n');

async function openApp(date, saved = {}) {
  let now = date;
  const storage = { ...saved };
  Object.defineProperties(storage, {
    getItem: { value: key => storage[key] ?? null },
    setItem: { value: (key, value) => { storage[key] = String(value); } },
    removeItem: { value: key => { delete storage[key]; } }
  });
  const elements = {};
  const listeners = {};
  const context = vm.createContext({
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return new Date(now).getTime(); }
    },
    localStorage: storage,
    fetch: async url => ({ ok: true, text: async () => url.startsWith('programs.csv')
      ? `file,name\n${file},A\n${otherFile},B` : workout }),
    document: {
      getElementById: id => elements[id] ||= { addEventListener() {} },
      addEventListener: (event, callback) => { listeners[event] = callback; }
    },
    window: { addEventListener: (event, callback) => { listeners[event] = callback; } },
    bootstrap: { Modal: { getInstance: () => ({ hide() {} }) } },
    setInterval: callback => { listeners.timer = callback; }
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  vm.runInContext(source, context);
  await settle();
  return {
    storage, elements, listeners,
    run: code => vm.runInContext(code, context),
    setDate: value => { now = value; },
    load: async value => { context.loadProgram(value); await settle(); },
    week: () => elements.weekText.textContent
  };
}

test('remembers the selected week and migrates existing progress', async () => {
  const app = await openApp('2026-10-11T12:00:00', { programFile: file, week: '3' });
  assert.equal(app.week(), 'Week 4');
  app.run("change('week', 1)");
  const reopened = await openApp('2026-10-11T18:00:00', app.storage);
  assert.equal(reopened.week(), 'Week 5');
});

test('advances on Monday, catches up after absence, and stops at the last week', async () => {
  const app = await openApp('2026-10-11T23:59:00');
  app.setDate('2026-10-12T00:00:00');
  app.listeners.timer();
  assert.equal(app.week(), 'Week 2');
  app.listeners.focus();
  assert.equal(app.week(), 'Week 2');
  const reopened = await openApp('2026-11-02T12:00:00', app.storage);
  assert.equal(reopened.week(), 'Week 5');
  reopened.setDate('2027-10-11T12:00:00');
  reopened.listeners.visibilitychange();
  assert.equal(reopened.week(), 'Week 12');
  assert.equal(reopened.elements.weekNext.disabled, true);
});

test('uses calendar weeks across daylight-saving changes', async () => {
  for (const [sunday, monday] of [
    ['2026-03-22T12:00:00', '2026-03-30T00:00:00'],
    ['2026-10-18T12:00:00', '2026-10-26T00:00:00']
  ]) {
    const app = await openApp(sunday);
    app.setDate(monday);
    app.listeners.focus();
    assert.equal(app.week(), 'Week 3');
  }
});

test('keeps separate progress per program and anchors manual adjustments to this week', async () => {
  const app = await openApp('2026-10-11T12:00:00');
  app.run("change('week', 3)");
  await app.load(otherFile);
  assert.equal(app.week(), 'Week 1');
  app.setDate('2026-10-19T12:00:00');
  await app.load(file);
  assert.equal(app.week(), 'Week 6');
  app.run("change('week', -1)");
  app.listeners.focus();
  assert.equal(app.week(), 'Week 5');
  await app.load(otherFile);
  assert.equal(app.week(), 'Week 3');
});

test('reset clears exercises and restarts the selected program at week one', async () => {
  const app = await openApp('2026-10-11T12:00:00', { programFile: file, week: '3' });
  app.run('toggle(0, true)');
  app.run('resetProgress()');
  assert.equal(app.week(), 'Week 1');
  assert.equal(app.storage[`${file}-0-3-0`], undefined);
  await app.load(otherFile);
  await app.load(file);
  assert.equal(app.week(), 'Week 1');
  const reopened = await openApp('2026-10-11T18:00:00', app.storage);
  assert.equal(reopened.week(), 'Week 1');
});

test('invalid saved progress recovers and out-of-range weeks are clamped before saving', async () => {
  const app = await openApp('2026-10-11T12:00:00', { [`${file}-progress`]: '{broken' });
  assert.equal(app.week(), 'Week 1');
  app.storage[`${otherFile}-progress`] = JSON.stringify({ week: 99, weekAnchor: app.run('calendarWeekStart()') });
  await app.load(otherFile);
  assert.equal(app.week(), 'Week 12');
  assert.equal(JSON.parse(app.storage[`${otherFile}-progress`]).week, 11);
});

test('restores JSON-era selection, week and checkboxes', async () => {
  const app = await openApp('2026-10-11T12:00:00', {
    programFile: 'programs/b.json',
    'programs/b.json-progress': JSON.stringify({week: 2}),
    'programs/b.json-0-2-0': '1'
  });
  assert.equal(app.storage.programFile, otherFile);
  assert.equal(app.week(), 'Week 3');
  assert.match(app.elements.exercises.innerHTML, /table-success/);
});

test('loads every catalog entry and preserves quoted notes', async () => {
  const app = await openApp('2026-10-11T12:00:00');
  const read = path => app.run(`parseCSV(${JSON.stringify(fs.readFileSync(require('node:path').join(__dirname, '..', path), 'utf8'))})`);
  const list = read('programs.csv');
  assert.equal(new Set(list.map(p => p.file)).size, list.length);
  for (const entry of list) {
    const rows = read(entry.file);
    assert.ok(app.run('buildProgram')(rows).weekCount > 0);
  }
  assert.equal(app.run('parseCSV')('\uFEFFnotes\r\n"Lift, ""fast"""\r\n')[0].notes, 'Lift, "fast"');
});
