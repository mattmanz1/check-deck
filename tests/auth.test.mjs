import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import * as displayNameValidation from "../scripts/display-name.mjs";

const source = await readFile(new URL("../scripts/auth.js", import.meta.url), "utf8");
const validationSource = await readFile(new URL("../scripts/display-name.mjs", import.meta.url), "utf8");
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function authPage({ existingUser = null, createError = null } = {}) {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, {
      value: "", listeners: {}, classList: { toggle() {} },
      setAttribute() {}, focus() {},
      addEventListener(type, callback) { this.listeners[type] = callback; },
    });
    return elements.get(id);
  };
  const auth = { currentUser: existingUser };
  const user = { uid: "new-user" };
  const navigations = [];
  const profiles = [];
  let listener;
  let creates = 0;
  let logins = 0;
  const firebase = {
    onAuthStateChanged: (_, callback) => { listener = callback; },
    createUserWithEmailAndPassword: async () => {
      creates += 1;
      if (createError) throw createError;
      auth.currentUser = user;
      listener(user);
      return { user };
    },
    signInWithEmailAndPassword: async () => {
      logins += 1;
      auth.currentUser = user;
      listener(user);
      return { user };
    },
    updateProfile: (target, profile) => new Promise((resolve, reject) => profiles.push({ target, profile, resolve, reject })),
  };
  const context = vm.createContext({
    document: { getElementById: get, querySelectorAll: () => [] },
    window: { location: {
      assign: (url) => navigations.push(url), replace: (url) => navigations.push(url),
    } },
  });
  const module = new vm.SourceTextModule(source, { context });
  await module.link(async (specifier) => {
    if (specifier === "./display-name.mjs") return new vm.SourceTextModule(validationSource, { context });
    const values = specifier.includes("firebase-auth") ? firebase : { auth };
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  listener(existingUser);
  get("email").value = "new@example.com";
  get("display-name").value = " New Name ";
  get("password").value = get("confirm-password").value = "password123";
  return {
    get, user, navigations, profiles,
    notify: () => listener(auth.currentUser),
    signup: () => get("signup-tab").listeners.click(),
    submit: () => get("auth-form").listeners.submit({ preventDefault() {} }),
    get creates() { return creates; },
    get logins() { return logins; },
  };
}

test("sign-up waits for the display-name save despite early auth notifications", async () => {
  const page = await authPage();
  page.signup();
  const submitted = page.submit();
  assert.equal(page.navigations.length, 0);
  await settle();
  assert.equal(page.profiles.length, 1);
  assert.equal(page.profiles[0].profile.displayName, "New Name");
  assert.equal(page.profiles[0].target, page.user);
  page.notify();
  assert.equal(page.navigations.length, 0);
  assert.equal(page.get("submit-btn").disabled, true);
  page.profiles[0].resolve();
  await submitted;
  assert.deepEqual(page.navigations, ["main.html"]);
});

test("a failed profile save stays on sign-up and retries the existing account", async () => {
  const page = await authPage();
  page.signup();
  const first = page.submit();
  await settle();
  page.profiles[0].reject(new Error("Network failed"));
  await first;
  page.notify();
  assert.equal(page.navigations.length, 0);
  assert.equal(page.get("submit-btn").disabled, false);
  assert.match(page.get("auth-message").textContent, /display name could not be saved/);
  page.get("display-name").value = "Corrected Name";
  const retried = page.submit();
  await settle();
  assert.equal(page.creates, 1);
  assert.equal(page.profiles[1].profile.displayName, "Corrected Name");
  page.profiles[1].resolve();
  await retried;
  assert.deepEqual(page.navigations, ["main.html"]);
});

test("duplicate submissions cannot create another account while profile saving is pending", async () => {
  const page = await authPage();
  page.signup();
  const first = page.submit();
  await settle();
  await page.submit();
  assert.equal(page.creates, 1);
  assert.equal(page.profiles.length, 1);
  page.profiles[0].resolve();
  await first;
});

test("account creation errors stay on the page without attempting a profile save", async () => {
  const page = await authPage({ createError: { code: "auth/email-already-in-use" } });
  page.signup();
  await page.submit();
  assert.equal(page.navigations.length, 0);
  assert.equal(page.profiles.length, 0);
  assert.match(page.get("auth-message").textContent, /already exists/);
  assert.equal(page.get("submit-btn").disabled, false);
});

test("existing sessions and normal logins still redirect to the home page", async () => {
  const existing = await authPage({ existingUser: { uid: "existing-user" } });
  assert.deepEqual(existing.navigations, ["main.html"]);
  const login = await authPage();
  await login.submit();
  assert.equal(login.logins, 1);
  assert.deepEqual(login.navigations, ["main.html"]);
});

test("blank display names are rejected before creating an account and can be corrected", async () => {
  const page = await authPage();
  page.signup();
  for (const name of ["", "   ", "\t\u00a0\u3000", "\u200b\u200c\u200d\ufeff", "\u3164\uffa0", "\u2800"]) {
    page.get("display-name").value = name;
    await page.submit();
    assert.equal(page.creates, 0);
    assert.equal(page.profiles.length, 0);
    assert.equal(page.navigations.length, 0);
    assert.equal(page.get("auth-message").textContent, displayNameValidation.DISPLAY_NAME_ERROR);
  }
  page.get("display-name").value = "  Zoë 李 👩‍💻  ";
  const submitted = page.submit();
  await settle();
  assert.equal(page.profiles[0].profile.displayName, "Zoë 李 👩‍💻");
  page.profiles[0].resolve();
  await submitted;
  assert.deepEqual(page.navigations, ["main.html"]);
});
