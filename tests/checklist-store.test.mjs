import assert from "node:assert/strict";
import { test } from "node:test";
import { ChecklistStore, remainingSeconds } from "../scripts/checklist-store.mjs";

const settle = () => new Promise((resolve) => setImmediate(resolve));
function memoryStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
function harness(options = {}) {
  let time = 100000;
  let nextId = 0;
  const requests = [];
  const storage = options.storage ?? memoryStorage();
  const store = new ChecklistStore({
    userId: "user-a", storage, now: () => time, makeId: () => `task-${++nextId}`,
    send: (change) => new Promise((resolve, reject) => requests.push({ change, resolve, reject })),
    ...options,
  });
  return { store, requests, storage, advance: (ms) => { time += ms; } };
}
const cloudTask = (id, extra = {}) => ({ id, title: id, createdAt: 1, status: "not-started", timer: null, ...extra });

test("creation, status changes and deletion stay immediate while every save is stalled", () => {
  const { store, requests } = harness();
  const id = store.createTask("First");
  assert.equal(store.tasks[0].title, "First");
  store.setStatus(id, "completed");
  assert.equal(store.tasks[0].status, "completed");
  const other = store.createTask("Second");
  assert.equal(requests.length, 2, "a stalled task must not block another task's cloud save");
  store.deleteTask(id);
  assert.deepEqual(store.tasks.map((task) => task.id), [other]);
  assert.equal(store.hasPendingChanges, true);
  store.dispose();
});

test("all timer actions work offline and preserve the original duration", () => {
  const { store, requests, advance } = harness({ online: false });
  const id = store.createTask("Study", 125);
  const timer = () => store.items.get(id).timer;
  assert.equal(timer().state, "running");
  const originalDeadline = timer().endsAt;
  advance(30000);
  assert.equal(remainingSeconds(timer(), 130000), 95);
  assert.throws(() => store.setTimer(id, 60), /Stop the timer/);
  store.toggleTimer(id);
  assert.equal(timer().state, "paused");
  assert.equal(timer().remainingSeconds, 95);
  assert.equal(timer().durationSeconds, 125);
  assert.throws(() => store.setTimer(id, 60), /Stop the timer/);
  advance(10000);
  store.toggleTimer(id);
  assert.equal(timer().endsAt, 235000);
  store.stopTimer(id);
  assert.deepEqual(timer(), { durationSeconds: 125, remainingSeconds: 125, state: "stopped", endsAt: null });
  store.setTimer(id, 61);
  store.toggleTimer(id);
  const deadline = timer().endsAt;
  advance(100000);
  store.expireTimer(id, originalDeadline);
  assert.equal(timer().state, "running", "an old expiry must not stop a restarted timer");
  store.expireTimer(id, deadline);
  assert.equal(timer().remainingSeconds, 0);
  assert.equal(timer().durationSeconds, 61);
  store.removeTimer(id);
  store.expireTimer(id, deadline);
  assert.equal(timer(), null);
  store.setTimer(id, 1500);
  assert.equal(timer().state, "stopped");
  assert.equal(requests.length, 0);
});

test("cloud snapshots merge unrelated fields without reverting pending edits or deletions", () => {
  const { store } = harness({ online: false });
  store.receiveTasks([cloudTask("existing"), cloudTask("removed")]);
  store.setStatus("existing", "completed");
  store.deleteTask("removed");
  const id = store.createTask("Offline creation");
  const timer = { durationSeconds: 30, remainingSeconds: 30, state: "stopped", endsAt: null };
  store.receiveTasks([cloudTask("existing", { title: "Changed elsewhere", timer }), cloudTask("removed"), cloudTask("remote")]);
  assert.equal(store.items.get("existing").status, "completed");
  assert.equal(store.items.get("existing").title, "Changed elsewhere");
  assert.deepEqual(store.items.get("existing").timer, timer);
  assert.equal(store.items.has("removed"), false);
  assert.equal(store.items.has(id), true);
  assert.equal(store.items.has("remote"), true);
  store.receiveTasks([], { authoritative: false });
  assert.equal(store.items.has("remote"), true, "an empty offline SDK cache must not erase the device cache");
});

test("an acknowledgement cannot clear newer edits made during that save", async () => {
  const { store, requests } = harness();
  const id = store.createTask("First", 120);
  store.toggleTimer(id);
  store.setStatus(id, "in-progress");
  requests[0].resolve();
  await settle();
  assert.equal(store.hasPendingChanges, true);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].change.kind, "update");
  assert.equal(requests[1].change.changes.status, "in-progress");
  assert.equal(requests[1].change.changes.timer.state, "paused");
  requests[1].resolve();
  await settle();
  assert.equal(store.hasPendingChanges, false);
});

test("deleting during creation sends a delete after the create completes", async () => {
  const { store, requests } = harness();
  const id = store.createTask("Delete immediately");
  store.deleteTask(id);
  requests[0].resolve();
  await settle();
  assert.equal(requests[1].change.kind, "delete");
  store.receiveTasks([cloudTask(id)]);
  assert.equal(store.tasks.length, 0);
  requests[1].resolve();
  await settle();
  assert.equal(store.hasPendingChanges, false);
});

test("cloud failures keep edits, back off retries, and recover without blocking other tasks", async () => {
  const { store, requests, advance } = harness();
  const failed = store.createTask("Cannot save yet");
  requests[0].reject(new Error("Firebase unavailable"));
  await settle();
  assert.equal(store.tasks[0].title, "Cannot save yet");
  assert.match(store.syncError, /unavailable/);
  await store.flush();
  assert.equal(requests.length, 1);
  const working = store.createTask("Independent save");
  assert.equal(requests[1].change.id, working);
  requests[1].resolve();
  await settle();
  advance(2000);
  void store.flush();
  assert.equal(requests[2].change.id, failed);
  requests[2].resolve();
  await settle();
  assert.equal(store.hasPendingChanges, false);
  assert.equal(store.syncError, null);
});

test("reload restores tasks, timestamps, deletions and pending writes under the same account only", async () => {
  const first = harness({ online: false });
  first.store.receiveTasks([cloudTask("deleted")]);
  first.store.deleteTask("deleted");
  const id = first.store.createTask("Persist me", 45);
  first.advance(10000);
  first.store.toggleTimer(id);
  first.store.dispose();
  const second = harness({ storage: first.storage, online: false });
  assert.equal(second.store.items.get(id).timer.remainingSeconds, 35);
  assert.equal(second.store.pending.get("deleted").kind, "delete");
  assert.equal(second.store.hasPendingChanges, true);
  const otherAccount = harness({ storage: first.storage, userId: "user-b", online: false });
  assert.equal(otherAccount.store.tasks.length, 0);
  assert.equal(otherAccount.store.hasPendingChanges, false);
  second.store.setOnline(true);
  assert.equal(second.requests.length, 2);
  second.requests.forEach((request) => request.resolve());
  await settle();
  assert.equal(second.store.hasPendingChanges, false);
});

test("empty cache snapshots preserve previously saved tasks on an offline reload", async () => {
  const first = harness();
  first.store.createTask("Already synced");
  first.requests[0].resolve();
  await settle();
  first.store.dispose();
  const second = harness({ storage: first.storage, online: false });
  second.store.receiveTasks([], { authoritative: false });
  assert.equal(second.store.tasks[0].title, "Already synced");
  second.store.receiveTasks([], { authoritative: true });
  assert.equal(second.store.tasks.length, 0, "confirmed remote deletions still take effect");
});

test("late acknowledgements from a signed-out session cannot change another session or erase its outbox", async () => {
  const first = harness();
  first.store.createTask("Pending at sign-out");
  first.store.dispose();
  const second = harness({ storage: first.storage, userId: "user-b", online: false });
  first.requests[0].resolve();
  await settle();
  assert.equal(second.store.tasks.length, 0);
  const resumed = harness({ storage: first.storage, online: false });
  assert.equal(resumed.store.hasPendingChanges, true);
});

test("local storage failure warns without disabling in-memory editing", () => {
  const { store } = harness({ online: false, storage: {
    getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); },
  } });
  const id = store.createTask("Still interactive");
  store.setStatus(id, "completed");
  assert.equal(store.tasks[0].status, "completed");
  assert.match(store.storageError, /could not be saved/);
  assert.equal(store.hasPendingChanges, true);
});

test("invalid durations and titles do not create local tasks or queued changes", () => {
  const { store } = harness({ online: false });
  for (const seconds of [0, -1, 60001, 1.5, "30"]) {
    assert.throws(() => store.createTask("Invalid timer", seconds));
  }
  assert.throws(() => store.createTask("  "));
  assert.equal(store.tasks.length, 0);
  assert.equal(store.hasPendingChanges, false);
});
