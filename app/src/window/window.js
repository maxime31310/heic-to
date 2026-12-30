const api = window.converter;
const $ = (id) => document.getElementById(id);
const chosen = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const QUALITY_DETAIL = {
  best: 'Largest files. Good for editing or big prints.',
  high: 'Hard to tell from the original. Right for most pictures.',
  small: 'Good for email and sharing. Fine detail can look a little softer.',
};

const SIZE_DETAIL = {
  full: 'Every pixel of the original.',
  large: 'Smaller, for a screen or the web. The full-size HEICs can be archived, but not binned.',
  small: 'Smallest, for email and chat. The full-size HEICs can be archived, but not binned.',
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
  $('size-detail').textContent = SIZE_DETAIL[chosen('size')];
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
  choose('size', 'full'); // shrinking is a choice for one batch, never a habit
  show('choose');
  refresh();
  showLastArchive();
  if (!$('waiting').hidden) openRequested();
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

const choose = (name, value) => {
  document.querySelector(`input[name="${name}"][value="${value}"]`).checked = true;
};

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

function showOriginals({ removable, binnable }, kept) {
  $('originals').hidden = removable === 0;
  $('originals-detail').textContent =
    `${plural(removable, 'original')} can be tidied away, because the JPG was saved and checked.` +
    (kept ? ` The other ${kept.toLocaleString()} will be left alone.` : '') +
    (binnable < removable ? ' Resized pictures can only be archived, because the HEIC is the only full-size copy.' : '');
  $('bin').hidden = binnable === 0;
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
  showOriginals(result, count - result.removable);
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
  showResult(
    kind === 'archive' ? `${moved} moved to ${outcome.folder}.` : `${moved} sent to the Recycle Bin.`,
    kind === 'archive' && outcome.done > 0
  );
  notes = [...notes, ...outcome.notes];
  showNotes();
  showOriginals(outcome, 0);
}

function showResult(text, canUndo) {
  $('originals-result').querySelector('span').textContent = text;
  $('undo-now').hidden = !canUndo;
  $('originals-result').hidden = false;
}

async function showLastArchive() {
  const last = await api.lastArchive().catch(() => null);
  $('last-archive').hidden = !last;
  if (!last) return;
  const day = new Date(last.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  $('last-archive').querySelector('span').textContent =
    `On ${day}, ${plural(last.count, 'original')} moved to ${last.folder}.`;
}

/** Works from both places that offer it: the first screen and right after archiving. */
async function undoArchive(from) {
  startWork('Putting the originals back', { canStop: false });
  let outcome = null;
  try {
    outcome = await api.undoArchive();
  } finally {
    show(from);
    showLastArchive();
  }
  if (!outcome) return; // cancelled: nothing changed
  notes = from === 'done' ? [...notes, ...outcome.notes] : outcome.notes;
  $('done-title').textContent = `${plural(outcome.done, 'original')} put back`;
  $('done-detail').hidden = true;
  $('originals').hidden = true;
  $('show-output').hidden = from !== 'done';
  $('originals-result').hidden = true;
  showNotes();
  show('done');
  $('done-title').focus();
}

/** Pictures sent from the Windows right-click menu. Windows sends several one at a time. */
let requestTimer;
function openRequested() {
  clearTimeout(requestTimer);
  if ($('choose').hidden) {
    $('waiting').hidden = false;
    return;
  }
  $('waiting').hidden = true;
  requestTimer = setTimeout(action(async () => {
    if ($('choose').hidden) return openRequested();
    const startNow = count === 0;
    await search(() => api.requested());
    if (!startNow || !count) return;
    choose('save-to', 'same');
    choose('existing', 'skip');
    choose('size', 'full');
    refresh();
    $('start').click();
  }), 1200);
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

for (const radio of document.querySelectorAll('input[name="quality"], input[name="size"]')) radio.addEventListener('change', refresh);

$('start').addEventListener('click', action(async () => {
  startWork('Converting', { canStop: true });
  try {
    showSummary(await api.start({ saveTo: chosen('save-to'), onExisting: chosen('existing'), quality: chosen('quality'), size: chosen('size') }));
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
$('undo-now').addEventListener('click', action(() => undoArchive('done')));
$('undo-last').addEventListener('click', action(() => undoArchive('choose')));
$('right-click').addEventListener('change', action(async () => {
  const on = $('right-click').checked;
  try {
    await api.setRightClick(on);
  } catch (error) {
    $('right-click').checked = !on;
    throw error;
  } finally {
    $('right-click-detail').hidden = !$('right-click').checked;
  }
}));
api.onRequested(openRequested);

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
  choose('quality', state.quality);
  $('right-click-row').hidden = state.rightClick === null;
  $('right-click').checked = state.rightClick === true;
  $('right-click-detail').hidden = !state.rightClick;
  refresh();
  showLastArchive();
  if (state.requested) openRequested();
}, fail);
