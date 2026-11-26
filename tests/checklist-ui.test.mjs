import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import { ChecklistStore, remainingSeconds } from "../scripts/checklist-store.mjs";

const source = await readFile(new URL("../scripts/checklist.js", import.meta.url), "utf8");
const settle = () => new Promise((resolve) => setImmediate(resolve));
let taskId = 0;

async function page({ online = true, storage } = {}) {
  const saved = new Map();
  storage ??= { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const listeners = new Map();
  const intervals = new Map();
  const requests = [];
  const subscriptions = [];
  let now = 100000;
  let intervalId = 0;
  let authChanged;
  let model;
  const user = { uid: "user-a" };
  const auth = { currentUser: user };
  const document = { activeElement: null, hidden: false, addEventListener() {} };
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.dataset = {};
      this.attributes = {};
      this.style = {};
      this.listeners = new Map();
      this.value = this.defaultValue = "";
      this.checked = this.disabled = this.hidden = false;
      this.scrollTop = this.scrollLeft = 0;
    }
    append(...children) {
      for (const child of children) {
        if (child.tag === "fragment") this.append(...child.children);
        else { child.parent = this; this.children.push(child); }
      }
    }
    replaceChildren(...children) {
      for (let node = document.activeElement; node; node = node.parent) {
        if (node === this) { document.activeElement = null; break; }
      }
      this.children = [];
      if (this === elements.get("task-list")) {
        // Model the scroll reset when replacing the contents of a long list.
        elements.get("task-panel-content").scrollTop = 0;
        elements.get("task-panel-content").scrollLeft = 0;
      }
      this.append(...children);
    }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name]; }
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    fire(type) { return this.listeners.get(type)?.({ type, currentTarget: this, preventDefault() {} }); }
    matches(selector) {
      if (selector === ".timer-editor input") return this.tag === "input" && this.parent?.className?.split(" ").includes("timer-editor");
      if (selector.startsWith(".")) return this.className?.split(" ").includes(selector.slice(1));
      return selector === this.tag;
    }
    closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector); }
    querySelectorAll(selector) {
      return this.children.flatMap((child) => [
        ...(selector.split(", ").some((part) => child.matches(part)) ? [child] : []),
        ...child.querySelectorAll(selector),
      ]);
    }
    focus() { document.activeElement = this; }
    reset() {
      for (const input of this.querySelectorAll("input")) { input.value = input.defaultValue; input.checked = false; }
    }
  }
  const elements = new Map();
  for (const [id, tag] of [["task-form", "form"], ["task-input", "input"], ["add-timer", "input"],
    ["new-task-timer", "fieldset"], ["new-task-timer-minutes", "input"], ["new-task-timer-seconds", "input"],
    ["task-list", "ul"], ["task-panel-content", "div"], ["empty-state", "p"], ["task-count", "span"], ["task-status", "p"], ["task-error", "p"]]) {
    elements.set(id, new Element(tag));
  }
  const get = (id) => elements.get(id);
  get("new-task-timer-minutes").value = get("new-task-timer-minutes").defaultValue = "25";
  get("new-task-timer-seconds").value = get("new-task-timer-seconds").defaultValue = "0";
  get("new-task-timer").append(get("new-task-timer-minutes"), get("new-task-timer-seconds"));
  const submit = new Element("button");
  get("task-form").append(get("task-input"), get("add-timer"), submit, get("new-task-timer"));
  document.querySelector = (selector) => get(selector.slice(1));
  document.createElement = (tag) => new Element(tag);
  document.createDocumentFragment = () => new Element("fragment");
  const navigator = { onLine: online };
  class TestStore extends ChecklistStore {
    constructor(options) {
      super({ ...options, now: () => now, makeId: () => `local-${++taskId}` });
      model = this;
    }
  }
  const context = vm.createContext({
    document, navigator, queueMicrotask,
    Date: class extends Date { static now() { return now; } },
    window: { localStorage: storage, addEventListener: (type, callback) => listeners.set(type, callback) },
    setInterval: (callback) => { intervals.set(++intervalId, callback); return intervalId; },
    clearInterval: (id) => intervals.delete(id),
  });
  const module = new vm.SourceTextModule(source, { context });
  await module.link(async (specifier) => {
    const values = specifier.includes("firebase-auth") ? { onAuthStateChanged: (_, callback) => { authChanged = callback; } }
      : specifier === "./firebase.js" ? { auth }
      : specifier.endsWith("checklist-store.mjs") ? { ChecklistStore: TestStore, remainingSeconds: (timer) => remainingSeconds(timer, now) }
      : {
        saveTaskChange: (_, change) => new Promise((resolve, reject) => requests.push({ change, resolve, reject })),
        subscribeToTasks: (_, data, error) => { subscriptions.push({ data, error }); return () => {}; },
      };
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  authChanged(user);
  return {
    get, submit, requests, subscriptions, storage, document,
    get model() { return model; },
    add(title) { get("task-input").value = title; get("task-form").fire("submit"); },
    advance(ms) { now += ms; for (const tick of [...intervals.values()]) tick(); },
    network(available) { navigator.onLine = available; listeners.get(available ? "online" : "offline")(); },
    unload() {
      const event = { prevented: false, preventDefault() { this.prevented = true; } };
      listeners.get("beforeunload")(event);
      return event;
    },
    stop() { model.dispose(); },
  };
}
const timerPanel = (ui) => ui.get("task-list").children[0].querySelectorAll(".timer-panel")[0];
const controls = (ui) => timerPanel(ui).querySelectorAll(".timer-controls")[0];
const button = (ui, label) => controls(ui).children.find((element) => element.textContent === label);
const timerInputs = (ui) => timerPanel(ui).querySelectorAll("input");

test("actions update the DOM before the first cloud snapshot and never disable pending controls", async () => {
  const ui = await page();
  assert.equal(ui.submit.disabled, false);
  ui.add("First");
  assert.equal(ui.get("task-list").children.length, 1);
  const main = ui.get("task-list").children[0].children[0];
  assert.equal(main.children[0].className, "task-actions");
  assert.equal(main.children[1].className, "task-title");
  assert.equal(ui.get("task-input").value, "");
  assert.equal(ui.submit.disabled, false);
  ui.get("task-list").children[0].querySelectorAll("select")[0].value = "completed";
  ui.get("task-list").children[0].querySelectorAll("select")[0].fire("change");
  assert.equal(ui.get("task-list").children[0].dataset.status, "completed");
  ui.add("Second");
  assert.equal(ui.get("task-list").children.length, 2);
  assert.equal(ui.requests.length, 2);
  assert.ok(ui.get("task-list").querySelectorAll("button, select").every((element) => !element.disabled));
  assert.equal(ui.unload().prevented, true);
  ui.stop();
});

test("offline timers pause, resume, stop, edit and remove immediately with correct controls", async () => {
  const ui = await page({ online: false });
  ui.get("add-timer").checked = true;
  ui.get("add-timer").fire("change");
  ui.get("new-task-timer-minutes").value = "2";
  ui.get("new-task-timer-seconds").value = "5";
  ui.add("Timer");
  assert.ok(button(ui, "Pause"));
  assert.equal(timerInputs(ui).length, 0, "running timers must only show the countdown");
  assert.equal(timerPanel(ui).children[0].textContent, "02:05");
  ui.advance(30000);
  button(ui, "Pause").fire("click");
  assert.ok(button(ui, "Resume"));
  assert.equal(timerInputs(ui).length, 0, "paused timers must remain read-only");
  assert.equal(timerPanel(ui).children[0].textContent, "01:35");
  button(ui, "Resume").fire("click");
  assert.ok(button(ui, "Pause"));
  button(ui, "Stop").fire("click");
  assert.ok(button(ui, "Start"));
  assert.equal(button(ui, "Stop"), undefined);
  assert.equal(timerInputs(ui).length, 2);
  assert.equal(timerPanel(ui).children[0].getAttribute("role"), "group");
  assert.equal(timerInputs(ui)[0].value, "02");
  assert.equal(timerInputs(ui)[1].value, "05");
  const minutes = timerInputs(ui)[0];
  minutes.focus();
  minutes.value = "3";
  minutes.fire("input");
  assert.equal(ui.model.tasks[0].timer.durationSeconds, 185);
  assert.equal(ui.document.activeElement, timerInputs(ui)[0]);
  const start = button(ui, "Start");
  timerInputs(ui)[0].fire("change");
  assert.equal(button(ui, "Start"), start, "blur after auto-save must not replace the button being clicked");
  button(ui, "Start").fire("click");
  assert.equal(timerInputs(ui).length, 0);
  assert.equal(timerPanel(ui).children[0].textContent, "03:05");
  ui.advance(200000);
  await settle();
  assert.equal(ui.model.tasks[0].timer.remainingSeconds, 0);
  assert.equal(timerInputs(ui).length, 0);
  assert.equal(timerPanel(ui).children[0].textContent, "00:00");
  assert.ok(button(ui, "Reset"));
  assert.equal(button(ui, "Resume"), undefined);
  assert.equal(button(ui, "Stop"), undefined);
  button(ui, "Reset").fire("click");
  assert.equal(ui.model.tasks[0].timer.remainingSeconds, 185);
  assert.equal(ui.model.tasks[0].timer.state, "stopped");
  assert.equal(timerInputs(ui).length, 2);
  assert.equal(timerInputs(ui)[0].value, "03");
  assert.equal(timerInputs(ui)[1].value, "05");
  assert.ok(button(ui, "Start"));
  assert.equal(button(ui, "Reset"), undefined);
  button(ui, "Remove").fire("click");
  assert.equal(ui.model.tasks[0].timer, null);
  assert.equal(ui.get("task-list").children[0].querySelectorAll(".timer-toggle")[0].textContent, "Add timer");
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.get("task-status").dataset.sync, "warning");
  ui.stop();
});

test("cloud failures warn without rolling back, and close-page warnings clear only after acknowledgement", async () => {
  const ui = await page();
  assert.equal(ui.unload().prevented, false);
  ui.add("Keep this edit");
  ui.advance(9000);
  assert.equal(ui.get("task-status").dataset.sync, "warning");
  assert.match(ui.get("task-status").textContent, /Cloud sync is unavailable/);
  assert.equal(ui.unload().prevented, true);
  assert.match(ui.unload().returnValue, /may not be saved/);
  ui.requests[0].reject(new Error("No cloud connection"));
  await settle();
  assert.equal(ui.model.tasks[0].title, "Keep this edit");
  assert.equal(ui.submit.disabled, false);
  ui.advance(3000);
  assert.equal(ui.requests.length, 2);
  ui.requests[1].resolve();
  await settle();
  assert.equal(ui.unload().prevented, false);
  assert.equal(ui.get("task-status").textContent, "Tasks synced.");
  ui.stop();
});

test("cached tasks survive offline startup and read-listener failures retry without locking editing", async () => {
  const first = await page({ online: false });
  first.add("Recover after reload");
  first.stop();
  const ui = await page({ online: false, storage: first.storage });
  assert.equal(ui.model.tasks[0].title, "Recover after reload");
  ui.subscriptions[0].data([], { fromCache: true, hasPendingWrites: false });
  assert.equal(ui.get("task-list").children.length, 1);
  ui.network(true);
  const subscription = ui.subscriptions.at(-1);
  subscription.error({ code: "unavailable" });
  assert.equal(ui.submit.disabled, false);
  ui.add("Works during read failure");
  ui.advance(10000);
  assert.equal(ui.subscriptions.length, 3);
  ui.advance(1000);
  assert.equal(ui.subscriptions.length, 3, "leave time for a new subscription to connect before retrying");
  assert.equal(ui.get("task-list").children.length, 2);
  ui.stop();
});

test("edits and background sync preserve a scrolled task viewport and the active timer field", async () => {
  const ui = await page();
  const tasks = Array.from({ length: 20 }, (_, index) => ({
    id: `remote-${index}`, title: `Task ${index}`, createdAt: index, status: "not-started",
    timer: { durationSeconds: 125, remainingSeconds: 125, state: "stopped", endsAt: null },
  }));
  const metadata = { fromCache: false, hasPendingWrites: false };
  ui.subscriptions[0].data(tasks, metadata);
  const viewport = ui.get("task-panel-content");
  viewport.scrollTop = 650;
  const select = ui.get("task-list").children[8].querySelectorAll("select")[0];
  select.value = "completed";
  select.fire("change");
  assert.equal(viewport.scrollTop, 650);
  ui.requests[0].resolve();
  await settle();
  assert.equal(viewport.scrollTop, 650, "save acknowledgements must preserve scrolling too");
  const minutes = ui.get("task-list").children[8].querySelectorAll("input")[0];
  minutes.focus();
  minutes.value = "3";
  minutes.fire("input");
  assert.equal(viewport.scrollTop, 650);
  assert.equal(ui.document.activeElement, ui.get("task-list").children[8].querySelectorAll("input")[0]);
  ui.subscriptions[0].data(tasks, metadata);
  assert.equal(viewport.scrollTop, 650, "incoming cloud snapshots must preserve scrolling too");
  ui.stop();
});
