function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '') + '\n';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(field.trim());
      field = '';
      if (c === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else field += c;
  }
  if (quoted || rows.length < 2) throw Error('Invalid or empty CSV');
  const headers = rows.shift();
  return rows.map(values => {
    if (values.length !== headers.length) throw Error('Incorrect CSV column count');
    return Object.fromEntries(headers.map((key, i) => [key, values[i]]));
  });
}

function buildProgram(rows) {
  const days = new Map();
  let weekCount = 0;
  for (const {day, exercise, week, sets, reps, notes, kg = ''} of rows) {
    if (!day || !exercise || !/^[1-9]\d*$/.test(week) || !sets || !reps)
      throw Error('Invalid workout row');
    if (!days.has(day)) days.set(day, {name: day, weeks: new Map()});
    const weeks = days.get(day).weeks;
    const index = Number(week) - 1;
    if (!weeks.has(index)) weeks.set(index, []);
    weeks.get(index).push({name: exercise, sets, reps, notes, kg});
    weekCount = Math.max(weekCount, index + 1);
  }
  for (const {weeks} of days.values()) {
    if (weeks.size !== weekCount) throw Error('Missing workout week');
  }
  return {days: [...days.values()], weekCount};
}

function readCatalog(text) {
  const list = parseCSV(text);
  if (list.some(p => !p.file?.endsWith('.csv') || !p.name)) throw Error('Invalid program list');
  return list;
}
