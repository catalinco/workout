const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const source = ['csv.js', 'app.js'].map(file => fs.readFileSync(require('node:path').join(__dirname, '..', file), 'utf8')).join('\n');
const file = 'programs/a.csv';
const otherFile = 'programs/b.csv';
const workout = ['day,exercise,week,sets,reps', ...Array.from({ length: 12 }, (_, i) => `Day 1,Squat,${i+1},3,5`)].join('\n');

async function openApp(date, saved = {}, workoutCSV = workout) {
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
      ? `file,name\n${file},A\n${otherFile},B` : workoutCSV }),
    document: {
      getElementById: id => elements[id] ||= { addEventListener() {}, setAttribute() {}, showModal() {}, focus() {}, select() {}, close() {}, reportValidity: () => true },
      addEventListener: (event, callback) => { listeners[event] = callback; }
    },
    window: { navigator: {}, addEventListener: (event, callback) => { listeners[event] = callback; } },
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
    week: () => elements.weekText.textContent.split(' / ')[0]
  };
}

test('December follows the four training days across New Year and allows manual browsing', async () => {
  const csv = fs.readFileSync(require('node:path').join(__dirname, '../programs/2026-4days-december.csv'), 'utf8');
  const app = await openApp('2026-12-21T12:00:00', {}, csv);
  const sessions = [[0, 'Monday', 'Back Squat'], [1, 'Tuesday', 'Bench Press'],
    [3, 'Thursday', 'Deadlift'], [4, 'Friday', 'Overhead Press']];
  for (let week = 0; week < 3; week++) {
    for (const [offset, weekday, lift] of sessions) {
      app.setDate(new Date(2026, 11, 21 + week * 7 + offset, 12));
      app.listeners.focus();
      assert.equal(app.week(), `Week ${week + 1}`);
      assert.ok(app.elements.dayText.textContent.startsWith(weekday));
      assert.ok(app.elements.exercises.innerHTML.includes(lift));
    }
  }
  app.run("change('day', -1)");
  app.listeners.timer();
  assert.equal(app.elements.dayText.textContent, 'Thursday - Deadlift');
});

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
  assert.equal(app.elements['check-0'].checked, true);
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

test('start dates anchor Mondays, previews are temporary and clearing keeps the displayed week', async () => {
  const app = await openApp('2026-12-27T18:00:00');
  await app.run(`loadProgram('${file}', '2026-12-30')`);
  assert.equal(app.week(), 'Week 1');
  app.setDate('2026-12-28T12:00:00');
  app.listeners.timer();
  assert.equal(app.week(), 'Week 1');
  app.setDate('2027-01-04T12:00:00');
  app.listeners.focus();
  assert.equal(app.elements.weekText.textContent, 'Week 2 / 12');
  app.run("change('week', 1)");
  assert.equal(app.week(), 'Week 3');
  await app.load(otherFile);
  assert.equal(app.week(), 'Week 1');
  await app.load(file);
  assert.equal(app.week(), 'Week 2');
  app.run("change('week', 1)");
  await app.run(`loadProgram('${file}', '')`);
  await app.load(file);
  assert.equal(app.week(), 'Week 3');
  assert.equal(app.elements.schedule.textContent, '');
});

test('passive tabs pick up newer progress and never write stale checkmarks', async () => {
  const app = await openApp('2026-12-21T12:00:00');
  const key = file + '-progress';
  const updated = JSON.stringify({week: 4, weekAnchor: app.run('calendarWeekStart()')});
  app.storage[key] = updated;
  app.run('toggle(0, true)');
  assert.equal(app.week(), 'Week 5');
  assert.equal(app.elements.dailyProgress.value, 0);
  assert.equal(app.storage[file + '-0-4-0'], undefined);
  app.listeners.focus();
  assert.equal(app.storage[key], updated);
  const check = file + '-0-4-0';
  app.storage[check] = '1';
  app.listeners.storage({ key: check });
  assert.equal(app.elements.dailyProgress.value, 1);
});

test('daily progress excludes rest rows and all-rest sessions', async () => {
  const app = await openApp('2026-12-21T12:00:00', {}, [
    'day,exercise,week,sets,reps',
    'Monday,Squat,1,3,5',
    'Monday,Deadlift,1,-,-',
    'Tuesday,Press,1,-,-'
  ].join('\n'));
  app.run('toggle(0, true)');
  assert.equal(app.elements.completion.textContent, '1 / 1 complete');
  app.run("change('day', 1)");
  assert.equal(app.elements.completion.textContent, 'Rest day');
  assert.equal(app.elements.dailyProgress.hidden, true);
  app.run("change('day', -1)");
  assert.equal(app.elements.dailyProgress.value, 1);
  assert.equal(app.elements.dailyProgress.hidden, false);
});

test('logged kilograms override only one session and reset restores the plan', async () => {
  const csv = fs.readFileSync(require('node:path').join(__dirname, '../programs/2026-4days-december.csv'), 'utf8');
  const app = await openApp('2026-12-21T12:00:00', {}, csv);
  assert.equal(app.elements['kg-1'].textContent, '110');
  app.run("editWeight(1); el('weightInput').value = '112,5'; saveWeight()");
  app.run("change('week', 1)");
  assert.equal(app.elements['kg-1'].textContent, '110');
  app.run("change('week', -1)");
  assert.equal(app.elements['kg-1'].textContent, '112.5');
  app.run('resetProgress()');
  assert.equal(app.elements['kg-1'].textContent, '110');
});
