const el = id => document.getElementById(id);
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
let currentFile = (localStorage.getItem('programFile') || '').replace(/\.json$/, '.csv');
let programs = [];
let program;
let pendingFile;
let initialDate;
let week = 0;
let day = 0;
let displayedDate;
let displayedProgress;
let startDate;
let loadId = 0;

// Count local calendar days so DST changes don't shift the Monday rollover.
function calendarWeekStart(date = new Date()) {
  const daysSinceMonday = (date.getDay() + 6) % 7;
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() - daysSinceMonday) / 86400000;
}

function readProgress(file) {
  try {
    return JSON.parse(localStorage.getItem(file + '-progress')) || {};
  } catch {
    return {};
  }
}

function saveWeek(index, date = '') {
  const progress = {week: index, weekAnchor: calendarWeekStart(), startDate: date};
  localStorage.setItem(currentFile + '-progress', JSON.stringify(progress));
}

// Restore from the latest stored anchor. Passive tabs never write their displayed week back.
function restoreWeek() {
  const saved = readProgress(currentFile);
  startDate = saved.startDate || '';
  const datedAnchor = startDate && calendarWeekStart(new Date(startDate + 'T12:00:00'));
  const anchor = Number.isFinite(datedAnchor) ? datedAnchor : saved.weekAnchor ?? calendarWeekStart();
  const base = startDate ? 0 : saved.week ?? 0;
  const elapsed = Math.max(0, Math.floor((calendarWeekStart() - anchor) / 7));
  week = Math.min(program.weekCount - 1, base + elapsed);
  displayedProgress = localStorage.getItem(currentFile + '-progress');
}

function syncDay() {
  const today = new Date();
  displayedDate = today.toDateString();
  const scheduled = program.days.findIndex(d => d.name.includes(weekdays[today.getDay()]));
  if (scheduled >= 0) day = scheduled;
  if (!Number.isInteger(day) || day < 0 || day >= program.days.length) day = 0;
}

async function fetchCSV(file) {
  const response = await fetch(file, {cache: 'no-cache'});
  if (!response.ok) throw Error('Could not load ' + file);
  return response.text();
}

function escapeHTML(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function showError(error) {
  document.getElementById('loadError').textContent = error.message;
}

function migrateProgress(file) {
  const oldPrefix = file.replace(/\.csv$/, '.json-');
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(oldPrefix)) continue;
    const target = file + '-' + key.slice(oldPrefix.length);
    if (localStorage.getItem(target) === null) localStorage.setItem(target, localStorage.getItem(key));
    localStorage.removeItem(key);
  }
}

async function init() {
  programs = readCatalog(await fetchCSV('programs.csv'));
  programs.forEach(p => migrateProgress(p.file));
  if (!programs.some(p => p.file === currentFile)) currentFile = programs[0].file;
  el('programList').innerHTML = programs.map((p, index) =>
    `<option value="${index}">${escapeHTML(p.name)}</option>`
  ).join('');
  el('settings').disabled = false;
  await loadProgram(currentFile);
}

function openSettings() {
  el('programList').value = programs.findIndex(p => p.file === currentFile);
  selectProgram(el('programList').value);
  el('settingsModal').showModal();
}

function selectProgram(index) {
  pendingFile = programs[index].file;
  initialDate = readProgress(pendingFile).startDate ?? programs[index].start ?? '';
  el('startDate').value = initialDate;
}

function confirmProgram() {
  if (!el('startDate').reportValidity()) return;
  const date = el('startDate').value;
  el('settingsModal').close();
  loadProgram(pendingFile, date === initialDate ? undefined : date);
}

async function loadProgram(file, newDate) {
  const request = ++loadId;
  try {
    const data = buildProgram(parseCSV(await fetchCSV(file)));
    if (request !== loadId) return;
    el('loadError').textContent = '';
    const switching = currentFile !== file;
    const keepPreview = program && !switching && displayedProgress === localStorage.getItem(file + '-progress');
    currentFile = file;
    program = data;
    localStorage.setItem('programFile', file);
    const saved = readProgress(file);
    if (!Number.isInteger(saved.week) || saved.week < 0 || !Number.isInteger(saved.weekAnchor)) {
      const legacy = Number(localStorage.getItem('week'));
      const index = Number.isInteger(saved.week) ? saved.week : legacy;
      const defaultStart = programs.find(p => p.file === file)?.start || '';
      saveWeek(Number.isInteger(index) && index >= 0 ? Math.min(index, program.weekCount - 1) : 0, defaultStart);
    } else if (saved.week >= program.weekCount) {
      saveWeek(program.weekCount - 1, saved.startDate);
    }
    localStorage.removeItem('week');
    const previousWeek = week;
    restoreWeek();
    if (newDate !== undefined) {
      const selectedWeek = keepPreview ? Math.min(previousWeek, data.weekCount - 1) : week;
      saveWeek(newDate ? 0 : selectedWeek, newDate);
      restoreWeek();
    }
    day = Number(localStorage.getItem(file + '-day') ?? (switching ? 0 : localStorage.getItem('day')));
    syncDay();
    render();
  } catch (error) {
    if (request === loadId) showError(error);
  }
}

function change(type, delta) {
  if (!program) return;
  refresh();
  if (type === 'week') {
    week = Math.max(0, Math.min(program.weekCount - 1, week + delta));
    if (!startDate) {
      saveWeek(week);
      restoreWeek();
    }
  } else {
    day = Math.max(0, Math.min(program.days.length - 1, day + delta));
    localStorage.setItem(currentFile + '-day', day);
  }
  render();
}

function exerciseKey(i) {
  return `${currentFile}-${day}-${week}-${i}`;
}

let editingKey;

// Match the catalog's straight-bar lifts, including test attempts and back-off sets.
const barbellLifts = new Set([
  'squat', 'back squat', 'light back squat', 'front squat', 'low bar squat',
  'volume squat', 'pause squat', 'paused squat', 'deadlift', 'conv deadlift',
  'conventional deadlift', 'paused deadlift', 'low deficit deadlift', 'speed deadlift',
  'romanian deadlift', 'rdl', 'block pull', 'ohp', 'standing bb ohp', 'overhead press',
  'push press', 'pushpress', 'bb row', 'barbell row', 'rows', 'bench', 'bench press',
  'volume bench', 'incline bench', 'incline bench press', 'close grip bench'
]);

function plateLoad(name, kg) {
  const lift = name.toLowerCase().replace(/ (back-off|opener|second attempt|target)$/, '').replaceAll('-', ' ');
  const total = Number(kg);
  if (!barbellLifts.has(lift) || !Number.isFinite(total) || total < 20) return '';
  return String(Math.round((total - 20) * 100) / 200);
}

function updateWeights() {
  program.days[day].weeks.get(week).forEach((exercise, i) => {
    if (exercise.sets === '-') return;
    const logged = localStorage.getItem(exerciseKey(i) + '-kg');
    const button = el('kg-' + i);
    button.textContent = logged ?? (exercise.kg || '+');
    button.className = logged === null ? 'weight' : 'weight logged';
    const side = plateLoad(exercise.name, button.textContent);
    button.setAttribute('data-side', side);
    button.setAttribute('aria-label', exercise.name + (logged === null
      ? ' planned kg ' + (exercise.kg || 'unset') : ' logged kg ' + logged)
      + (side ? ', ' + side + ' kg per side' : ''));
  });
}

function editWeight(i) {
  if (refresh()) return;
  const exercise = program.days[day].weeks.get(week)[i];
  editingKey = exerciseKey(i) + '-kg';
  el('weightTitle').textContent = exercise.name;
  el('planned').textContent = exercise.kg === 'BW' ? 'Bodyweight' :
    exercise.kg ? 'Suggested ' + exercise.kg + ' kg' : 'Choose a comfortable load';
  el('weightInput').value = localStorage.getItem(editingKey) ?? '';
  el('weightModal').showModal();
  el('weightInput').focus();
  el('weightInput').select();
}

function saveWeight() {
  const value = el('weightInput').value.trim().replace(',', '.');
  if (value) localStorage.setItem(editingKey, String(Number(value)));
  else localStorage.removeItem(editingKey);
  el('weightModal').close();
  updateWeights();
}

function toggle(i, checked) {
  // Avoid recording a stale checkbox against a different session.
  if (refresh()) return;
  localStorage.setItem(exerciseKey(i), checked ? '1' : '0');
  updateCompletion();
}

function updateCompletion() {
  let total = 0;
  let completed = 0;
  program.days[day].weeks.get(week).forEach((e, i) => {
    if (e.sets === '-') return;
    const done = localStorage.getItem(exerciseKey(i)) === '1';
    total++;
    if (done) completed++;
    el('check-' + i).checked = done;
    el('row-' + i).className = done ? 'table-success' : '';
  });
  el('completion').textContent = total ? `${Math.round(100 * completed / total)}%` : 'Rest day';
  el('dailyProgress').hidden = !total;
  el('dailyProgress').max = total || 1;
  el('dailyProgress').value = completed;
}

function render() {
  el('workout').hidden = false;
  el('weekText').textContent = `Week ${week + 1} / ${program.weekCount}`;
  el('dayText').textContent = program.days[day].name;
  el('schedule').textContent = startDate ? 'Start date · ' + startDate : '';
  el('weekPrev').disabled = week === 0;
  el('weekNext').disabled = week === program.weekCount - 1;
  el('dayPrev').disabled = day === 0;
  el('dayNext').disabled = day === program.days.length - 1;

  el('exercises').innerHTML = program.days[day].weeks.get(week).map((e, i) => {
    const name = escapeHTML(e.name) + (e.notes ? '<small>' + escapeHTML(e.notes) + '</small>' : '');
    if (e.sets === '-') return `<tr class="rest-row"><td>${name}</td><td colspan="4">Rest</td></tr>`;
    return `<tr id="row-${i}"><td id="exercise-${i}">${name}</td>
      <td>${escapeHTML(e.sets)}</td><td>${escapeHTML(e.reps)}</td>
      <td class="weight-cell"><button id="kg-${i}" onclick="editWeight(${i})"></button></td>
      <td><label><input id="check-${i}" type="checkbox" aria-labelledby="done exercise-${i}"
        onchange="toggle(${i}, this.checked)"></label></td></tr>`;
  }).join('');
  updateWeights();
  updateCompletion();
}

function confirmReset() {
  el('resetName').textContent = programs.find(p => p.file === pendingFile).name;
  el('confirmModal').showModal();
}

function resetProgress() {
  const target = pendingFile || currentFile;
  const progressKey = target + '-progress';
  Object.keys(localStorage).filter(k => k.startsWith(target + '-') && k !== progressKey)
    .forEach(k => localStorage.removeItem(k));
  localStorage.setItem(progressKey, JSON.stringify({week: 0, weekAnchor: calendarWeekStart(), startDate: ''}));
  if (target === currentFile) {
    restoreWeek();
    day = 0;
    syncDay();
    render();
  }
  el('confirmModal').close();
  el('settingsModal').close();
}

function refresh() {
  if (!program) return false;
  const dateChanged = displayedDate !== new Date().toDateString();
  if (!dateChanged && displayedProgress === localStorage.getItem(currentFile + '-progress')) return false;
  if (dateChanged) syncDay();
  restoreWeek();
  render();
  return true;
}

window.addEventListener('storage', event => {
  if (!program || (event.key && !event.key.startsWith(currentFile + '-'))) return;
  if (!refresh()) {
    updateCompletion();
    updateWeights();
  }
});
setInterval(refresh, 60000);
window.addEventListener('focus', refresh);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});

init().catch(showError);

if ('serviceWorker' in window.navigator) {
  const connection = el('connection');
  const status = () => {
    connection.textContent = navigator.onLine ? '' : 'Offline · Using saved workouts';
  };
  navigator.serviceWorker.register('./sw.js', {updateViaCache: 'none'})
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      status();
      window.addEventListener('online', status);
      window.addEventListener('offline', status);
    })
    .catch(() => { connection.textContent = 'Offline access unavailable'; });
}
