import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import * as displayNameValidation from "../scripts/display-name.mjs";

const source = await readFile(new URL("../scripts/account.js", import.meta.url), "utf8");

async function deletionFlow(options = {}) {
  const user = { uid: "delete-me" };
  const auth = { currentUser: user };
  const state = {
    marker: options.marker ?? false,
    tasks: Array.from({ length: options.taskCount ?? 3 }, (_, id) => ({ id })),
    events: [], batches: 0, deleted: false,
  };
  const local = new Map([[`check-deck:tasks:${user.uid}`, "pending checklist"], ["check-deck:tasks:other", "other account"]]);
  const firestore = {
    doc: () => ({ type: "marker" }),
    collection: () => ({}), limit: () => ({}), query: () => ({}),
    runTransaction: async (_, calculate) => calculate({
      get: async () => ({ exists: () => state.marker, data: () => ({ deletionInProgress: true }) }),
      set: () => { state.marker = true; state.events.push("lock"); },
    }),
    getDocsFromServer: async () => {
      assert.equal(state.marker, true, "task cleanup must run under the deletion lock");
      const docs = state.tasks.slice(0, 400).map((ref) => ({ ref }));
      return { empty: docs.length === 0, docs };
    },
    writeBatch: () => {
      const refs = [];
      return {
        delete: (ref) => refs.push(ref),
        commit: async () => {
          state.batches += 1;
          if (options.failBatch === state.batches) throw new Error("Batch failed");
          state.events.push("delete tasks");
          state.tasks = state.tasks.filter((task) => !refs.includes(task));
        },
      };
    },
    deleteDoc: async () => {
      assert.equal(state.tasks.length, 0, "the marker must remain until tasks are gone");
      if (options.failMarker) throw new Error("Marker cleanup failed");
      state.marker = false;
      state.events.push("delete marker");
      if (options.switchUser) auth.currentUser = { uid: "other" };
    },
  };
  const authentication = {
    EmailAuthProvider: {}, onAuthStateChanged() {}, reauthenticateWithCredential() {},
    signOut() {}, updatePassword() {}, updateProfile() {},
    deleteUser: async (target) => {
      assert.equal(target, user);
      assert.equal(state.marker, false);
      assert.equal(state.tasks.length, 0);
      if (options.failAuth) throw new Error("Authentication deletion failed");
      state.deleted = true;
      state.events.push("delete auth");
      auth.currentUser = null;
    },
  };
  const context = vm.createContext({
    document: { getElementById: () => null },
    window: { localStorage: { removeItem: (key) => {
      if (options.blockStorage) throw new Error("Storage blocked");
      state.events.push("clear cache");
      local.delete(key);
    } } },
  });
  const module = new vm.SourceTextModule(`${source}\nexport { deleteAccountData };`, { context });
  await module.link(async (specifier) => {
    const values = specifier === "./display-name.mjs" ? displayNameValidation
      : specifier.includes("firebase-auth") ? authentication
      : specifier.includes("firebase-firestore") ? firestore : { auth, db: {} };
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  return { state, local, run: () => module.namespace.deleteAccountData(user) };
}

test("successful account deletion removes tasks, marker and only that account's local cache", async () => {
  const flow = await deletionFlow({ taskCount: 450 });
  await flow.run();
  assert.deepEqual(flow.state.events, ["lock", "delete tasks", "delete tasks", "delete marker", "delete auth", "clear cache"]);
  assert.equal(flow.state.marker, false);
  assert.equal(flow.state.tasks.length, 0);
  assert.equal(flow.state.deleted, true);
  assert.equal(flow.local.has("check-deck:tasks:delete-me"), false);
  assert.equal(flow.local.has("check-deck:tasks:other"), true);
});

test("resuming a legacy deletion also removes its existing marker", async () => {
  const flow = await deletionFlow({ marker: true, taskCount: 0 });
  await flow.run();
  assert.deepEqual(flow.state.events, ["delete marker", "delete auth", "clear cache"]);
});

test("a failed task batch keeps the lock and Auth account, and retry resumes cleanup", async () => {
  const options = { taskCount: 450, failBatch: 2 };
  const flow = await deletionFlow(options);
  await assert.rejects(flow.run(), /Batch failed/);
  assert.equal(flow.state.marker, true);
  assert.equal(flow.state.deleted, false);
  assert.equal(flow.state.tasks.length, 50);
  options.failBatch = null;
  await flow.run();
  assert.equal(flow.state.marker, false);
  assert.equal(flow.state.deleted, true);
});

test("marker cleanup must succeed before Auth deletion or local cache removal", async () => {
  const options = { failMarker: true };
  const flow = await deletionFlow(options);
  await assert.rejects(flow.run(), /Marker cleanup failed/);
  assert.equal(flow.state.marker, true);
  assert.equal(flow.state.deleted, false);
  assert.equal(flow.local.has("check-deck:tasks:delete-me"), true);
  options.failMarker = false;
  await flow.run();
  assert.equal(flow.state.deleted, true);
});

test("an Auth failure can be retried after the temporary marker was removed", async () => {
  const options = { failAuth: true };
  const flow = await deletionFlow(options);
  await assert.rejects(flow.run(), /Authentication deletion failed/);
  assert.equal(flow.state.marker, false);
  assert.equal(flow.state.deleted, false);
  assert.equal(flow.local.has("check-deck:tasks:delete-me"), true);
  options.failAuth = false;
  await flow.run();
  assert.equal(flow.state.deleted, true);
  assert.equal(flow.state.marker, false);
});

test("switching accounts during cleanup does not delete the previous Auth user", async () => {
  const flow = await deletionFlow({ switchUser: true });
  await assert.rejects(flow.run(), /session changed/);
  assert.equal(flow.state.deleted, false);
});

test("blocked local storage cannot turn a completed account deletion into a failure", async () => {
  const flow = await deletionFlow({ blockStorage: true });
  await flow.run();
  assert.equal(flow.state.deleted, true);
  assert.equal(flow.state.marker, false);
});
