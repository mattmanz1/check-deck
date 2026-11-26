const copy = (value) => structuredClone(value);

export function remainingSeconds(timer, now = Date.now()) {
  return timer.state === "running"
    ? Math.max(0, Math.ceil((timer.endsAt - now) / 1000))
    : timer.remainingSeconds;
}

function durationTimer(seconds) {
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 60000) {
    throw new Error("Enter a duration between 0 and 60000 seconds.");
  }
  return { durationSeconds: seconds, remainingSeconds: seconds, state: "stopped", endsAt: null };
}

// Local edits are synchronous. Each task has one persisted pending change;
// edits made during a save are sent after that save finishes.
export class ChecklistStore {
  constructor({ userId, send, storage = null, onChange = () => {}, now = Date.now,
    makeId = () => crypto.randomUUID(), online = true }) {
    this.key = `check-deck:tasks:${userId}`;
    this.send = send;
    this.storage = storage;
    this.onChange = onChange;
    this.now = now;
    this.makeId = makeId;
    this.online = online;
    this.items = new Map();
    this.pending = new Map();
    this.inFlight = new Map();
    this.sequence = 0;
    this.disposed = false;
    this.storageError = storage ? null : "Local storage is unavailable. Keep this page open until cloud sync finishes.";
    this.restore();
  }

  get tasks() {
    return [...this.items.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  get hasPendingChanges() { return this.pending.size > 0; }

  get syncError() {
    return [...this.pending.values()].find((change) => change.error)?.error ?? null;
  }

  get oldestPendingAt() {
    return this.pending.size ? Math.min(...[...this.pending.values()].map((change) => change.queuedAt)) : null;
  }

  restore() {
    if (!this.storage) return;
    try {
      const saved = JSON.parse(this.storage.getItem(this.key) || "null");
      if (!saved) return;
      if (saved.version !== 1 || !Array.isArray(saved.tasks) || !Array.isArray(saved.pending)) {
        throw new Error("Invalid checklist cache.");
      }
      this.items = new Map(saved.tasks.map((task) => [task.id, task]));
      this.pending = new Map(saved.pending.map((change) => [change.id, { ...change, retryAt: 0 }]));
      this.sequence = saved.sequence || 0;
    } catch {
      this.storageError = "Saved local tasks could not be loaded. Keep this page open until cloud sync finishes.";
    }
  }

  persist() {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.key, JSON.stringify({
        version: 1, tasks: this.tasks, pending: [...this.pending.values()], sequence: this.sequence,
      }));
      this.storageError = null;
    } catch {
      this.storageError = "Changes could not be saved on this device. Keep this page open until cloud sync finishes.";
    }
  }

  publish() {
    this.persist();
    this.onChange();
  }

  receiveTasks(remoteTasks, { authoritative = true } = {}) {
    if (this.disposed) return;
    const next = authoritative ? new Map() : new Map(this.items);
    for (const task of remoteTasks) next.set(task.id, task);
    // Late cloud responses must not undo unsaved local changes.
    for (const change of this.pending.values()) {
      if (change.kind === "delete") next.delete(change.id);
      else {
        const base = next.get(change.id) ?? this.items.get(change.id);
        if (base) next.set(change.id, { ...base, ...change.changes });
      }
    }
    this.items = next;
    this.publish();
  }

  commit(id, kind, changes = {}) {
    if (this.disposed) return;
    const previous = this.pending.get(id);
    this.pending.set(id, {
      id,
      kind: previous?.kind === "create" && kind !== "delete" ? "create" : kind,
      changes: kind === "delete" ? {} : { ...previous?.changes, ...copy(changes) },
      revision: ++this.sequence,
      queuedAt: previous?.queuedAt ?? this.now(),
      retryAt: 0,
      attempts: 0,
    });
    this.publish();
    void this.flush();
  }

  createTask(title, timerSeconds = null) {
    title = title.trim();
    if (!title || title.length > 120) throw new Error("Task title must contain between 1 and 120 characters.");
    let timer = null;
    if (timerSeconds !== null) {
      timer = durationTimer(timerSeconds);
      if (timerSeconds === 0) throw new Error("Enter a timer duration of at least 1 second.");
      timer = { ...timer, state: "running", endsAt: this.now() + timerSeconds * 1000 };
    }
    const id = this.makeId();
    const task = { id, title, status: "not-started", timer, createdAt: this.now() };
    this.items.set(id, task);
    this.commit(id, "create", task);
    return id;
  }

  updateTask(id, changes) {
    const task = this.items.get(id);
    if (!task) return;
    this.items.set(id, { ...task, ...changes });
    this.commit(id, "update", changes);
  }

  setStatus(id, status) {
    if (!["not-started", "in-progress", "completed"].includes(status)) throw new Error("Invalid task status.");
    this.updateTask(id, { status });
  }

  deleteTask(id) {
    if (!this.items.delete(id)) return;
    this.commit(id, "delete");
  }

  setTimer(id, seconds) {
    const task = this.items.get(id);
    if (!task) return;
    if (task.timer && task.timer.state !== "stopped") throw new Error("Stop the timer before changing its duration.");
    if (task.timer?.durationSeconds === seconds && task.timer.remainingSeconds === seconds) return;
    this.updateTask(id, { timer: durationTimer(seconds) });
  }

  changeTimer(id, calculate) {
    const timer = this.items.get(id)?.timer;
    if (!timer) return;
    const next = calculate({ ...timer, durationSeconds: timer.durationSeconds ?? timer.remainingSeconds });
    if (next) this.updateTask(id, { timer: next });
  }

  toggleTimer(id) {
    this.changeTimer(id, (timer) => {
      if (timer.state === "running") {
        return { ...timer, remainingSeconds: remainingSeconds(timer, this.now()), state: "paused", endsAt: null };
      }
      if (timer.remainingSeconds <= 0) return null;
      return { ...timer, state: "running", endsAt: this.now() + timer.remainingSeconds * 1000 };
    });
  }

  stopTimer(id) {
    this.changeTimer(id, (timer) => ({ ...timer, remainingSeconds: timer.durationSeconds, state: "stopped", endsAt: null }));
  }

  removeTimer(id) { this.updateTask(id, { timer: null }); }

  expireTimer(id, deadline) {
    this.changeTimer(id, (timer) => {
      if (timer.state !== "running" || timer.endsAt !== deadline || deadline > this.now()) return null;
      return { ...timer, remainingSeconds: 0, state: "paused", endsAt: null };
    });
  }

  setOnline(online) {
    this.online = online;
    if (online) {
      for (const change of this.pending.values()) change.retryAt = 0;
      void this.flush();
    }
  }

  flush() {
    if (this.disposed || !this.online) return Promise.resolve();
    const saves = [];
    for (const change of this.pending.values()) {
      if (!this.inFlight.has(change.id) && change.retryAt <= this.now()) saves.push(this.save(copy(change)));
    }
    return Promise.all(saves);
  }

  async save(sent) {
    this.inFlight.set(sent.id, sent);
    try {
      await this.send(sent);
      if (this.disposed) return;
      const current = this.pending.get(sent.id);
      if (current?.revision === sent.revision) this.pending.delete(sent.id);
      else if (current) {
        if (sent.kind === "create" && current.kind === "create") current.kind = "update";
        current.queuedAt = this.now();
        current.retryAt = 0;
        current.attempts = 0;
        delete current.error;
      }
    } catch (error) {
      if (this.disposed) return;
      const current = this.pending.get(sent.id);
      if (current) {
        current.attempts = (current.attempts || 0) + 1;
        current.retryAt = this.now() + Math.min(60000, 1000 * 2 ** Math.min(current.attempts, 6));
        current.error = error?.message || "Cloud sync failed.";
      }
    } finally {
      this.inFlight.delete(sent.id);
      if (!this.disposed) {
        this.publish();
        void this.flush();
      }
    }
  }

  dispose() {
    this.disposed = true;
    this.onChange = () => {};
  }
}
