const api = window.converter;
const $ = (id) => document.getElementById(id);
const chosen = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const QUALITY_DETAIL = {
  best: 'Largest files. Good for editing or big prints.',
  high: 'Hard to tell from the original. Right for most pictures.',
  small: 'Good for email and sharing. Fine detail can look a little softer.',
};

let count = 0;
let outputFolder = null;
let notes = [];

function show(section) {
  for (const id of ['choose', 'working', 'done']) $(id).hidden = id !== section;
}

function fail(error) {
  $('error').textContent = error.message;
  $('error').hidden = false;
}

/** Run one user action: clear the old error, show a new one if it fails. */
const action = (work) => async () => {
  $('error').hidden = true;
  try {
    await work();
  } catch (error) {
    fail(error);
  }
};

function refresh() {
  $('start').disabled = count === 0 || (chosen('save-to') === 'folder' && !outputFolder);
  $('start').textContent = count ? `Convert ${plural(count, 'picture')}` : 'Convert';
  $('output-row').hidden = chosen('save-to') !== 'folder';
  $('output-folder').textContent = outputFolder ?? 'No folder chosen';
  $('quality-detail').textContent = QUALITY_DETAIL[chosen('quality')];
  $('clear').hidden = count === 0;
}

function showFound(found) {
  if (!found) return;
  count = found.count;
  const extra = [];
  if (found.excluded) extra.push('Your archive folder was left out.');
  if (found.ignored) extra.push(`${plural(found.ignored, 'item was', 'items were')} not HEIC.`);
  for (const problem of found.problems) extra.push(`${problem.path}: ${problem.message}`);
  $('found').textContent = count ? `${plural(count, 'HEIC picture')} ready` : 'No HEIC pictures found there';
  $('found-detail').textContent = [
    count ? `In ${plural(found.folders, 'folder')}. Drop more to add them.` : 'Try another folder.',
    ...extra,
  ].join(' ');
  refresh();
}

function reset() {
  count = 0;
  $('found').textContent = 'Drop pictures or folders here';
  $('found-detail').textContent = 'Subfolders are included';
  show('choose');
  refresh();
}

async function search(work) {
  const before = [$('found').textContent, $('found-detail').textContent];
  $('found').textContent = 'Looking for HEIC pictures…';
  $('found-detail').textContent = '';
  $('start').disabled = true;
  let found = null;
  try {
    found = await work();
  } finally {
    if (!found) [$('found').textContent, $('found-detail').textContent] = before;
    refresh();
  }
  showFound(found);
}

function startWork(title, { canStop }) {
  $('working-title').textContent = title;
  $('bar').value = 0;
  $('working-count').textContent = 'Getting started…';
  $('working-name').textContent = '';
  $('stop').hidden = !canStop;
  $('stop').disabled = false;
  $('stop').textContent = 'Stop';
  show('working');
}

function showNotes() {
  $('notes').hidden = notes.length === 0;
  $('notes').querySelector('summary').textContent = `${plural(notes.length, 'picture needs', 'pictures need')} a look`;
  $('notes').querySelector('ul').replaceChildren(
    ...notes.map((note) => {
      const item = document.createElement('li');
      const where = document.createElement('span');
      where.textContent = note.path;
      item.append(note.message, where);
      return item;
    })
  );
}

function showOriginals(removable, kept) {
  $('originals').hidden = removable === 0;
  $('originals-detail').textContent =
    `${plural(removable, 'original')} can be tidied away, because the JPG was saved and checked.` +
    (kept ? ` The other ${kept.toLocaleString()} will be left alone.` : '');
}

function showSummary(result) {
  notes = result.notes;
  $('done-title').textContent =
    result.converted > 0 ? `${plural(result.converted, 'picture')} converted` : 'No pictures were converted';
  const parts = [];
  if (result.skipped) parts.push(`${result.skipped} skipped, because a JPG was already there.`);
  if (result.failed) parts.push(`${result.failed} could not be converted.`);
  if (result.cancelled) parts.push(`${result.cancelled} not started, because you stopped.`);
  $('done-detail').textContent = parts.join(' ');
  $('done-detail').hidden = parts.length === 0;
  $('show-output').hidden = result.converted === 0;
  $('originals-result').hidden = true;
  showNotes();
  showOriginals(result.removable, count - result.removable);
  show('done');
  $('done-title').focus();
}

async function removeOriginals(kind) {
  startWork(kind === 'archive' ? 'Moving the originals' : 'Sending the originals to the Recycle Bin', { canStop: false });
  let outcome = null;
  try {
    outcome = await api.removeOriginals(kind);
  } finally {
    show('done');
  }
  if (!outcome) return; // cancelled: nothing changed
  const moved = plural(outcome.done, 'original');
  $('originals-result').textContent =
    kind === 'archive' ? `${moved} moved to ${outcome.folder}.` : `${moved} sent to the Recycle Bin.`;
  $('originals-result').hidden = false;
  notes = [...notes, ...outcome.notes];
  showNotes();
  showOriginals(outcome.remaining, 0);
}

$('pick-files').addEventListener('click', action(() => search(() => api.pick('files'))));
$('pick-folder').addEventListener('click', action(() => search(() => api.pick('folder'))));
$('clear').addEventListener('click', action(async () => { await api.clear(); reset(); }));
$('again').addEventListener('click', action(async () => { await api.clear(); reset(); }));

const chooseOutput = action(async () => {
  outputFolder = (await api.pickOutput()) ?? outputFolder;
  refresh();
});
$('pick-output').addEventListener('click', chooseOutput);
for (const radio of document.querySelectorAll('input[name="save-to"]')) {
  radio.addEventListener('change', () => {
    refresh();
    if (radio.value === 'folder' && !outputFolder) chooseOutput();
  });
}

for (const radio of document.querySelectorAll('input[name="quality"]')) radio.addEventListener('change', refresh);

$('start').addEventListener('click', action(async () => {
  startWork('Converting', { canStop: true });
  try {
    showSummary(await api.start({ saveTo: chosen('save-to'), onExisting: chosen('existing'), quality: chosen('quality') }));
  } catch (error) {
    show('choose');
    throw error;
  }
}));
$('stop').addEventListener('click', action(async () => {
  $('stop').disabled = true;
  $('stop').textContent = 'Finishing the current pictures…';
  await api.stop();
}));
$('show-output').addEventListener('click', action(() => api.showOutput()));
$('archive').addEventListener('click', action(() => removeOriginals('archive')));
$('bin').addEventListener('click', action(() => removeOriginals('bin')));

api.onProgress(({ done, total, name }) => {
  $('bar').value = total ? done / total : 0;
  $('working-count').textContent = `${done.toLocaleString()} of ${total.toLocaleString()}`;
  $('working-name').textContent = name ?? '';
});

// The whole window accepts drops, so a near miss still works.
let depth = 0;
const setDragging = (on) => document.body.classList.toggle('dragging', on);
addEventListener('dragenter', (event) => { event.preventDefault(); depth++; setDragging(!$('choose').hidden); });
addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); });
addEventListener('dragover', (event) => {
  event.preventDefault();
  event.dataTransfer.dropEffect = $('choose').hidden ? 'none' : 'copy';
});
addEventListener('drop', (event) => {
  event.preventDefault();
  depth = 0;
  setDragging(false);
  const dropped = [...event.dataTransfer.files];
  if ($('choose').hidden || !dropped.length) return;
  action(() => search(() => api.addDropped(dropped)))();
});

// A private picture in app/personal/ replaces the standard logo. It is never committed.
const personal = new Image();
personal.onload = () => {
  $('picture').src = personal.src;
  $('picture').classList.add('personal');
};
personal.src = '../personal/picture.jpg';

api.state().then((state) => {
  outputFolder = state.outputFolder;
  document.querySelector(`input[name="quality"][value="${state.quality}"]`).checked = true;
  refresh();
}, fail);
