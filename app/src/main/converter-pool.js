// Runs heic-to in hidden windows, several at once. A picture that crashes or hangs
// its window costs only that picture: the window is thrown away and replaced.
import { BrowserWindow, ipcMain } from 'electron';

const TIMEOUT_MS = 5 * 60_000;

export class ConverterPool {
  #slots;
  #waiting = [];
  #nextId = 1;
  #preload;
  #url;

  constructor({ size, preload, url }) {
    this.#preload = preload;
    this.#url = url;
    this.#slots = Array.from({ length: size }, () => ({ window: null, busy: false }));
  }

  get size() {
    return this.#slots.length;
  }

  async convert(heic, options) {
    const slot = await this.#acquire();
    try {
      return await this.#run(slot, heic, options);
    } catch (error) {
      this.#discard(slot);
      throw error;
    } finally {
      this.#release(slot);
    }
  }

  close() {
    for (const slot of this.#slots) this.#discard(slot);
  }

  #acquire() {
    const free = this.#slots.find((slot) => !slot.busy);
    if (free) {
      free.busy = true;
      return Promise.resolve(free);
    }
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  #release(slot) {
    const next = this.#waiting.shift();
    if (next) next(slot);
    else slot.busy = false;
  }

  #discard(slot) {
    if (slot.window && !slot.window.isDestroyed()) slot.window.destroy();
    slot.window = null;
  }

  async #open(slot) {
    if (slot.window && !slot.window.isDestroyed()) return slot.window;
    slot.window = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: this.#preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    await slot.window.loadURL(this.#url);
    return slot.window;
  }

  async #run(slot, heic, options) {
    const { webContents } = await this.#open(slot);
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const finish = (settle, value) => {
        clearTimeout(timer);
        ipcMain.off('converter:done', onDone);
        webContents.off('render-process-gone', onGone);
        settle(value);
      };
      const onDone = (event, reply) => {
        if (event.sender !== webContents || reply.id !== id) return;
        if (reply.error) finish(reject, new Error(`This picture could not be converted (${reply.error}).`));
        else finish(resolve, { jpeg: reply.jpeg, blank: reply.blank, resized: reply.resized });
      };
      const onGone = () => finish(reject, new Error('This picture could not be converted (the converter ran out of memory or crashed).'));
      const timer = setTimeout(
        () => finish(reject, new Error('This picture took too long to convert, so it was skipped.')),
        TIMEOUT_MS
      );
      ipcMain.on('converter:done', onDone);
      webContents.on('render-process-gone', onGone);
      webContents.send('converter:run', { id, heic, options });
    });
  }
}
