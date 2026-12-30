const api = window.converter;
const $ = (id) => document.getElementById(id);
// Works for both radio buttons and drop-down lists.
const chosen = (name) => document.querySelector(`select[name="${name}"], input[name="${name}"]:checked`).value;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const QUALITY_DETAIL = {
  best: 'Largest files. Good for editing or big prints.',
  high: 'Looks like the original. Right for most.',
  small: 'For sharing. Fine detail may look softer.',
};

const SHRUNK = 'Never crops or enlarges. The HEICs can be archived, but not binned.';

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
  $('size-detail').textContent = chosen('size') === 'full' ? 'Nothing is lost.' : SHRUNK;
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
  const list = document.querySelector(`select[name="${name}"]`);
  if (list) list.value = value;
  else document.querySelector(`input[name="${name}"][value="${value}"]`).checked = true;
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

const megabytes = (bytes) => {
  const [value, unit] = bytes >= 1e6 ? [bytes / 1e6, 'MB'] : [bytes / 1e3, 'KB'];
  return `${value.toLocaleString(undefined, { maximumFractionDigits: value < 100 ? 1 : 0 })} ${unit}`;
};

function duration(seconds) {
  if (seconds < 1) return 'less than a second';
  const whole = Math.round(seconds);
  if (whole < 60) return plural(whole, 'second');
  return `${plural(Math.floor(whole / 60), 'minute')} ${whole % 60 ? plural(whole % 60, 'second') : ''}`.trim();
}

function showFacts(result, options) {
  $('facts').hidden = $('pictures').hidden = result.converted === 0;
  if (result.converted === 0) return;
  const { converted, folders, withDetails } = result;
  const facts = {
    'Saved in': folders.length === 1 ? folders[0] : `${plural(folders.length, 'folder')}, next to the originals`,
    'Time taken': duration(result.seconds),
    'Total size': `${megabytes(result.jpgBytes)} as JPG, from ${megabytes(result.heicBytes)} as HEIC`,
    Quality: options.quality,
    'Picture size': result.resized ? `${options.size} (${plural(result.resized, 'picture')} made smaller)` : 'Same as the original',
    'Date and camera details':
      withDetails === converted ? 'Kept in every picture' : `Kept in ${withDetails} of ${converted}. The rest had none, or are listed below.`,
  };
  $('facts').replaceChildren(
    ...Object.entries(facts).flatMap(([label, value]) => {
      const [dt, dd] = [document.createElement('dt'), document.createElement('dd')];
      dt.textContent = label;
      dd.textContent = value;
      return [dt, dd];
    })
  );
  $('pictures').open = false;
  $('pictures').querySelector('tbody').replaceChildren(
    ...result.pictures.map((picture) => {
      const row = document.createElement('tr');
      const cells = [picture.name, `${picture.width} × ${picture.height}`, megabytes(picture.heicBytes), megabytes(picture.jpgBytes)];
      row.append(...cells.map((text) => Object.assign(document.createElement('td'), { textContent: text })));
      if (folders.length > 1) {
        row.firstChild.append(Object.assign(document.createElement('span'), { textContent: picture.folder }));
      }
      return row;
    })
  );
  const unlisted = converted - result.pictures.length;
  $('pictures-more').textContent = unlisted ? `And ${unlisted.toLocaleString()} more.` : '';
}

function showSummary(result, options) {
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
  showFacts(result, options);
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
  $('done-detail').hidden = $('facts').hidden = $('pictures').hidden = true;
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

for (const id of ['quality', 'size']) $(id).addEventListener('change', refresh);

$('start').addEventListener('click', action(async () => {
  const label = (id) => $(id).selectedOptions[0].textContent;
  const options = { quality: label('quality'), size: label('size') };
  startWork('Converting', { canStop: true });
  try {
    const result = await api.start({ saveTo: chosen('save-to'), onExisting: chosen('existing'), quality: chosen('quality'), size: chosen('size') });
    showSummary(result, options);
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

/** Settings has its own error line, because the page behind it is covered. */
const setting = (work) => async () => {
  $('settings-error').hidden = true;
  try {
    await work();
  } catch (error) {
    $('settings-error').textContent = error.message;
    $('settings-error').hidden = false;
  }
};
const tickBox = (id, save) =>
  $(id).addEventListener('change', setting(async () => {
    const on = $(id).checked;
    try {
      await save(on);
    } catch (error) {
      $(id).checked = !on;
      throw error;
    }
  }));
function showRightClickDetail() {
  $('right-click-detail').textContent = $('right-click').checked
    ? 'It is on. Hold Shift while you right-click a folder or HEIC picture, and it is in the menu. ' +
      'Without Shift, choose "Show more options" first. For pictures, HEIC Converter is also under "Open with".'
    : 'It is off. Tick the box to add it. It works straight away.';
}
tickBox('right-click', async (on) => {
  await api.setRightClick(on);
  showRightClickDetail();
});
tickBox('update-check', api.setUpdateCheck);
$('open-settings').addEventListener('click', () => {
  $('settings-error').hidden = true;
  $('check-result').textContent = '';
  $('settings').showModal();
});
$('close-settings').addEventListener('click', () => $('settings').close());

function showUpdate(update) {
  $('update').hidden = !update?.available;
  if (update?.available) {
    $('update-text').textContent =
      `An update is available. heic-to ${update.latest}, which does the converting, is out. This app uses ${update.current}.`;
  }
}
$('check-now').addEventListener('click', setting(async () => {
  $('check-now').disabled = true;
  $('check-result').textContent = 'Checking…';
  let message = '';
  try {
    const update = await api.checkForUpdate(true);
    showUpdate(update);
    message = update.available ? `Version ${update.latest} is available. Close Settings to see it.` : 'You have the newest version.';
  } finally {
    $('check-result').textContent = message;
    $('check-now').disabled = false;
  }
}));
$('copy-prompt').addEventListener('click', action(async () => {
  const folder = await api.copyUpdatePrompt();
  $('update-text').textContent = `Copied. Open Claude Code in ${folder}, paste the prompt, and close this app.`;
}));
$('skip-update').addEventListener('click', action(async () => {
  await api.skipUpdate();
  $('update').hidden = true;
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
  showRightClickDetail();
  $('update-row').hidden = state.updateCheck === null;
  $('update-check').checked = state.updateCheck === true;
  $('open-settings').hidden = state.rightClick === null && state.updateCheck === null;
  if (state.updateCheck) api.checkForUpdate(false).then(showUpdate, () => {});
  refresh();
  showLastArchive();
  if (state.requested) openRequested();
}, fail);
