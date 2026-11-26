import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import { DISPLAY_NAME_ERROR, isBlankDisplayName } from "../scripts/display-name.mjs";

test("blank-name detection handles Unicode whitespace, controls and invisible filler characters", () => {
  for (const value of ["", " \t\n", "\u00a0\u0085\u3000", "\u200b\u200c\u200d", "\ufeff\ufe0f",
    "\u00ad\u2060\u202e", "\u115f\u1160\u3164\uffa0", "\u2800", "\u0000\u0007"]) {
    assert.equal(isBlankDisplayName(value), true, JSON.stringify(value));
  }
  for (const value of ["Ada Lovelace", "Zoë", "李小龍", "محمد", "👩‍💻", "  A  ", "\u200bA\u200d"]) {
    assert.equal(isBlankDisplayName(value), false, JSON.stringify(value));
  }
});

test("account settings rejects blank names, then saves a corrected name with meaningful characters intact", async () => {
  const input = { value: "", focus() { this.focused = true; } };
  const button = { disabled: false };
  const message = { textContent: "", dataset: {} };
  let submit;
  const form = { addEventListener: (_, callback) => { submit = callback; }, querySelector: () => button };
  const user = { uid: "user-a" };
  const calls = [];
  const authentication = {
    EmailAuthProvider: {}, deleteUser() {}, onAuthStateChanged() {},
    reauthenticateWithCredential() {}, signOut() {}, updatePassword() {},
    updateProfile: async (target, profile) => calls.push({ target, profile }),
  };
  const firestore = Object.fromEntries(["collection", "deleteDoc", "doc", "getDocsFromServer", "limit", "query", "runTransaction", "writeBatch"]
    .map((name) => [name, () => {}]));
  const context = vm.createContext({
    document: { getElementById: (id) => ({ "display-name": input, "name-form": form, "name-message": message })[id] ?? null },
  });
  const module = new vm.SourceTextModule(await readFile(new URL("../scripts/account.js", import.meta.url), "utf8"), { context });
  await module.link(async (specifier) => {
    if (specifier === "./display-name.mjs") {
      return new vm.SourceTextModule(await readFile(new URL("../scripts/display-name.mjs", import.meta.url), "utf8"), { context });
    }
    const values = specifier.includes("firebase-auth") ? authentication
      : specifier.includes("firebase-firestore") ? firestore : { auth: { currentUser: user }, db: {} };
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  for (const blank of ["   ", "\u00a0\u3000", "\u200b\u200d", "\u3164\u2800"]) {
    input.value = blank;
    await submit({ preventDefault() {}, currentTarget: form });
    assert.equal(calls.length, 0);
    assert.equal(message.textContent, DISPLAY_NAME_ERROR);
    assert.equal(message.dataset.error, "true");
    assert.equal(input.focused, true);
    assert.equal(button.disabled, false);
  }
  input.value = "  Zoë 李 👩‍💻  ";
  await submit({ preventDefault() {}, currentTarget: form });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, user);
  assert.equal(calls[0].profile.displayName, "Zoë 李 👩‍💻");
  assert.equal(message.textContent, "Display name updated.");
});
