import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

test("queued changes respect Firestore rules and creates are safe to replay", {
  skip: !process.env.FIRESTORE_EMULATOR_HOST,
}, async () => {
  const firestore = await import("firebase/firestore");
  const { initializeTestEnvironment, assertFails } = await import("@firebase/rules-unit-testing");
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(":");
  const env = await initializeTestEnvironment({
    projectId: "demo-check-deck-outbox",
    firestore: { host, port: Number(port), rules: await readFile(new URL("../../firestore.rules", import.meta.url), "utf8") },
  });
  try {
    const user = { uid: "outbox-test" };
    const auth = { currentUser: user };
    const db = env.authenticatedContext(user.uid).firestore();
    const module = new vm.SourceTextModule(await readFile(new URL("../scripts/tasks.js", import.meta.url), "utf8"));
    await module.link(async (specifier) => {
      const values = specifier.includes("firebase-firestore") ? firestore : { auth, db };
      return new vm.SyntheticModule(Object.keys(values), function () {
        for (const [key, value] of Object.entries(values)) this.setExport(key, value);
      });
    });
    await module.evaluate();
    const { saveTaskChange, subscribeToTasks } = module.namespace;
    const id = `queued-${Date.now()}`;
    const reference = firestore.doc(db, "users", user.uid, "tasks", id);
    const endsAt = Date.now() + 125000;
    const create = {
      id, kind: "create", changes: {
        id, title: "Offline creation", status: "not-started", createdAt: 123,
        timer: { durationSeconds: 125, remainingSeconds: 125, state: "running", endsAt },
      },
    };
    await saveTaskChange(user, create);
    const original = (await firestore.getDoc(reference)).data();
    assert.equal(original.timer.endsAt.toMillis(), endsAt);
    assert.equal(original.timer.durationSeconds, 125);
    assert.equal("id" in original, false);
    await saveTaskChange(user, create);
    const replayed = (await firestore.getDoc(reference)).data();
    assert.equal(replayed.createdAt.isEqual(original.createdAt), true);

    await saveTaskChange(user, { id, kind: "update", changes: { status: "completed" } });
    const updated = (await firestore.getDoc(reference)).data();
    assert.equal(updated.status, "completed");
    assert.equal(updated.timer.endsAt.toMillis(), endsAt);
    assert.equal(updated.createdAt.isEqual(original.createdAt), true);
    const received = await new Promise((resolve, reject) => {
      const stop = subscribeToTasks(user, (tasks, metadata) => {
        if (!metadata.fromCache && !metadata.hasPendingWrites) { stop(); resolve(tasks); }
      }, reject);
    });
    assert.equal(received.find((task) => task.id === id).timer.endsAt, endsAt);

    await assertFails(saveTaskChange(user, { id, kind: "update", changes: {
      timer: { durationSeconds: -1, remainingSeconds: 10, state: "stopped", endsAt: null },
    } }));
    await saveTaskChange(user, { id, kind: "update", changes: { timer: null } });
    assert.equal((await firestore.getDoc(reference)).data().timer, null);
    await saveTaskChange(user, { id, kind: "delete" });
    await saveTaskChange(user, { id, kind: "delete" });
    assert.equal((await firestore.getDoc(reference)).exists(), false);
    auth.currentUser = { uid: "someone-else" };
    assert.throws(() => saveTaskChange(user, create), /authenticated user/);
  } finally { await env.cleanup(); }
});
