import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import * as displayNameValidation from "../scripts/display-name.mjs";

test("account cleanup removes its Firestore document and rules restrict marker deletion to its owner", {
  skip: !process.env.FIRESTORE_EMULATOR_HOST,
}, async () => {
  const firestore = await import("firebase/firestore");
  const { initializeTestEnvironment, assertFails } = await import("@firebase/rules-unit-testing");
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(":");
  const env = await initializeTestEnvironment({
    projectId: "demo-check-deck-account",
    firestore: { host, port: Number(port), rules: await readFile(new URL("../../firestore.rules", import.meta.url), "utf8") },
  });
  try {
    const user = { uid: "delete-me" };
    const auth = { currentUser: user };
    const db = env.authenticatedContext(user.uid).firestore();
    const marker = firestore.doc(db, "users", user.uid);
    const tasks = firestore.collection(db, "users", user.uid, "tasks");
    await env.withSecurityRulesDisabled(async (context) => {
      const admin = context.firestore();
      const batch = firestore.writeBatch(admin);
      batch.set(firestore.doc(admin, marker.path), { deletionInProgress: true });
      batch.set(firestore.doc(admin, "users", "other"), { deletionInProgress: true });
      batch.set(firestore.doc(admin, "users", "active"), { deletionInProgress: false });
      for (let index = 0; index < 450; index += 1) {
        batch.set(firestore.doc(admin, tasks.path, `task-${index}`), { title: "Delete this task" });
      }
      await batch.commit();
    });
    const otherDb = env.authenticatedContext("other").firestore();
    const activeDb = env.authenticatedContext("active").firestore();
    const anonDb = env.unauthenticatedContext().firestore();
    await assertFails(firestore.deleteDoc(firestore.doc(otherDb, marker.path)));
    await assertFails(firestore.deleteDoc(firestore.doc(anonDb, marker.path)));
    await assertFails(firestore.deleteDoc(firestore.doc(activeDb, "users", "active")));
    await assertFails(firestore.updateDoc(marker, { deletionInProgress: false }));
    await assertFails(firestore.setDoc(firestore.doc(tasks, "new-task"), {
      title: "Blocked during cleanup", status: "not-started", timer: null,
      createdAt: firestore.serverTimestamp(), updatedAt: firestore.serverTimestamp(),
    }));

    let authDeleted = false;
    let cacheRemoved = false;
    const authentication = {
      EmailAuthProvider: {}, onAuthStateChanged() {}, reauthenticateWithCredential() {},
      signOut() {}, updatePassword() {}, updateProfile() {},
      deleteUser: async () => {
        assert.equal((await firestore.getDocFromServer(marker)).exists(), false);
        assert.equal((await firestore.getDocsFromServer(tasks)).empty, true);
        authDeleted = true;
        auth.currentUser = null;
      },
    };
    // Keep SDK data in its original realm; Firestore validates object prototypes.
    const module = new vm.SourceTextModule(`${await readFile(new URL("../scripts/account.js", import.meta.url), "utf8")}\nexport { deleteAccountData };`);
    const savedWindow = globalThis.window;
    const savedDocument = globalThis.document;
    globalThis.document = { getElementById: () => null };
    globalThis.window = { localStorage: { removeItem: (key) => { cacheRemoved = key === "check-deck:tasks:delete-me"; } } };
    try {
      await module.link(async (specifier) => {
        const values = specifier === "./display-name.mjs" ? displayNameValidation
          : specifier.includes("firebase-auth") ? authentication
          : specifier.includes("firebase-firestore") ? firestore : { auth, db };
        return new vm.SyntheticModule(Object.keys(values), function () {
          for (const [key, value] of Object.entries(values)) this.setExport(key, value);
        });
      });
      await module.evaluate();
      await module.namespace.deleteAccountData(user);
    } finally {
      globalThis.window = savedWindow;
      globalThis.document = savedDocument;
    }
    assert.equal(authDeleted, true);
    assert.equal(cacheRemoved, true);
    await env.withSecurityRulesDisabled(async (context) => {
      const allUsers = await firestore.getDocs(firestore.collection(context.firestore(), "users"));
      assert.equal(allUsers.docs.some((entry) => entry.id === user.uid), false);
      assert.equal(allUsers.docs.some((entry) => entry.id === "other"), true);
    });
  } finally { await env.cleanup(); }
});
