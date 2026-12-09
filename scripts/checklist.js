import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { auth } from "./firebase.js";
import { saveTaskChange, subscribeToTasks } from "./tasks.js";
import { loadBuddyProgress as loadCloudBuddyProgress, saveBuddyProgress as saveCloudBuddyProgress } from "./buddy.js";
import { ChecklistStore, remainingSeconds } from "./checklist-store.mjs";

const taskForm = document.querySelector("#task-form");
const taskInput = document.querySelector("#task-input");
const addTimerInput = document.querySelector("#add-timer");
const newTaskTimerFields = document.querySelector("#new-task-timer");
const newTaskTimerMinutes = document.querySelector("#new-task-timer-minutes");
const newTaskTimerSeconds = document.querySelector("#new-task-timer-seconds");
const taskList = document.querySelector("#task-list");
const taskPanelContent = document.querySelector("#task-panel-content");
const emptyState = document.querySelector("#empty-state");
const taskCount = document.querySelector("#task-count");
const taskStatus = document.querySelector("#task-status");
const taskError = document.querySelector("#task-error");
const timerIntervals = new Map();
const userStores = new Map();

// chat ----------------------------------------------------


// ---------------- Buddy progression system ----------------


 
// ---------------- Buddy egg and evolution system ----------------


// ---------------- BUDDY PROGRESSION SYSTEM ----------------

let buddyProgress = {
  xp: 0,
  claimedTasks: [],
  selectedEgg: null,
  level: 1
};

let currentUser = null;

// HTML elements
const eggSelection = document.querySelector("#egg-selection");
const buddyDisplay = document.querySelector("#buddy-display");

const buddyCharacter = document.querySelector("#buddy-character");
const buddyName = document.querySelector("#buddy-name");
const buddyStage = document.querySelector("#buddy-stage");
const buddyXP = document.querySelector("#buddy-xp");
const buddyProgressBar = document.querySelector("#buddy-progress");
const buddyMessage = document.querySelector("#buddy-message");

// XP needed for each level
// 0, 20, 50, 90, 140, 210, 300, 410, 550, 720, 900, 1100
const buddyLevels = [
  0, 10, 20, 30, 140,
  210, 300, 410, 550, 720,
  900, 1100
];

function buddyLevelForXP(xp) {
  let level = 1;
  for (let i = 0; i < buddyLevels.length; i++) {
    if (xp >= buddyLevels[i]) level = i + 1;
  }
  return level;
}

// Character types
const buddyTypes = {
  ocean: {
    baby: "images/cactus_lvl1.webp",
    evolved: "images/cactus_lvl2.webp",
    final: "images/cactus_lvl3.webp",

    babyName: "Cactus",
    evolvedName: "Cactus",
    finalName: "Cactus",
  },

  forest: {
    baby: "images/dog_lvl1.webp",
    evolved: "images/dog_lvl2.webp",
    final: "images/dog_lvl3.webp",

    babyName: "Dog",
    evolvedName: "Dog",
    finalName: "Dog",
  },

  magic: {
    baby: "images/slime_lvl1.webp",
    evolved: "images/slime_lvl2.webp",
    final: "images/slime_lvl3.webp",

    babyName: "Slime",
    evolvedName: "Slime",
    finalName: "Slime",
  },

  croc: {
    baby: "images/croc_lvl1.webp",
    evolved: "images/croc_lvl2.webp",
    final: "images/croc_lvl3.webp", 

    babyName: "Croc",
    evolvedName: "Croc",
    finalName: "Croc",
  } 
};



// ---------------- BUDDY STORAGE ----------------

function buddyStorageKey(userId) {
  return `studyBuddyProgress_${userId}`;
}

function defaultBuddyProgress() {
  return {
    xp: 0,
    claimedTasks: [],
    selectedEgg: null,
    level: 1
  };
}

function saveBuddyProgressLocally(userId) {
  try {
    localStorage.setItem(
      buddyStorageKey(userId),
      JSON.stringify(buddyProgress)
    );
  } catch {
    showError("Could not save your buddy progress locally.");
  }
}

async function loadBuddyProgress(user) {
  try {
    const saved = localStorage.getItem(buddyStorageKey(user.uid));

    buddyProgress = saved
      ? JSON.parse(saved)
      : defaultBuddyProgress();

    if (
      !Number.isInteger(buddyProgress.xp) ||
      buddyProgress.xp < 0 ||
      !Array.isArray(buddyProgress.claimedTasks) ||
      !(
        buddyProgress.selectedEgg === null ||
        Object.hasOwn(buddyTypes, buddyProgress.selectedEgg)
      )
    ) {
      throw new Error("Invalid buddy data");
    }

  } catch {
    buddyProgress = defaultBuddyProgress();
  }

  buddyProgress.level = buddyLevelForXP(buddyProgress.xp);
  renderBuddy();

  try {
    const cloudProgress = await loadCloudBuddyProgress(user);
    if (currentUser !== user) return;

    if (cloudProgress) {
      buddyProgress = {
        ...buddyProgress,
        ...cloudProgress,
        claimedTasks: buddyProgress.claimedTasks
      };
      buddyProgress.level = buddyLevelForXP(buddyProgress.xp);
      saveBuddyProgressLocally(user.uid);
      renderBuddy();
    } else {
      saveBuddyProgressToCloud(user);
    }
  } catch {
    // Local storage keeps the buddy usable while Firebase is unavailable.
  }
}

function saveBuddyProgressToCloud(user) {
  saveCloudBuddyProgress(user, {
    ...buddyProgress,
    level: buddyLevelForXP(buddyProgress.xp)
  }).catch(() => {
    // Local storage remains the offline fallback; the next auth load retries migration.
  });
}

function saveBuddyProgress() {
  if (!currentUser) return;

  buddyProgress.level = buddyLevelForXP(buddyProgress.xp);
  saveBuddyProgressLocally(currentUser.uid);
  saveBuddyProgressToCloud(currentUser);
}







// Reset buddy for testing
const resetBuddyButton = document.querySelector("#reset-buddy");

if (resetBuddyButton) {
  resetBuddyButton.addEventListener("click", () => {

    if (!currentUser) return;

    const confirmReset = confirm(
      "Are you sure you want to reset your buddy? Your egg selection, XP, and levels will be lost."
    );

    if (!confirmReset) return;

    buddyProgress = {
      xp: 0,
      claimedTasks: [],
      selectedEgg: null,
      level: 1
    };

    saveBuddyProgress();
    renderBuddy();
  });
}
// ----------------------------














// Egg selection
if (eggSelection) {
  eggSelection.addEventListener("click", (event) => {

    const button = event.target.closest("[data-egg]");

    if (!button || buddyProgress.selectedEgg) return;

    const egg = button.dataset.egg;

    if (!Object.hasOwn(buddyTypes, egg)) return;

    buddyProgress.selectedEgg = egg;

    // Egg hatches immediately without XP
    saveBuddyProgress();
    renderBuddy();
  });
}

// Award XP for completed tasks
function awardBuddyXP(taskId) {
  if (!currentUser || !buddyProgress.selectedEgg) return;

  if (buddyProgress.claimedTasks.includes(taskId)) return;

  buddyProgress.claimedTasks.push(taskId);
  buddyProgress.xp += 10;

  saveBuddyProgress();
  renderBuddy();
}

// Render character and leveling
function renderBuddy() {

  if (
    !eggSelection ||
    !buddyDisplay ||
    !buddyCharacter
  ) return;

  const egg = buddyProgress.selectedEgg;

  // Show eggs if none has been selected
  if (!egg) {
    eggSelection.hidden = false;
    buddyDisplay.hidden = true;
    if (resetBuddyButton) resetBuddyButton.hidden = true;
    return;
  }

  // Show selected character
  eggSelection.hidden = true;
  buddyDisplay.hidden = false;
  if (resetBuddyButton) resetBuddyButton.hidden = false;

  const buddy = buddyTypes[egg];
  const xp = buddyProgress.xp;

  const level = buddyLevelForXP(xp);

  // Evolution stages
  let stage;
  let image;
  let name;

  if (level >= 3) { // level 12
    stage = 4;
    image = buddy.final;
    name = buddy.finalName;

  } else if (level >= 2) { // level 5
    stage = 3;
    image = buddy.evolved;
    name = buddy.evolvedName;

  } else {
    stage = 2;
    image = buddy.baby;
    name = buddy.babyName;
  }

  // Display buddy image
  buddyCharacter.innerHTML = `
    <img
      src="${image}"
      alt="${name}"
    />
  `;


  buddyCharacter.style.backgroundColor = "transparent";

  // Update buddy name and stage
  buddyName.textContent = name;

  buddyStage.textContent =
    `Stage ${stage}: ${name} | Level ${level}`;

  // Calculate XP progress
  const currentLevelXP = buddyLevels[level - 1];

  const nextLevelXP = level >= 12
    ? currentLevelXP
    : buddyLevels[level];

  const xpIntoLevel = xp - currentLevelXP;
  const xpForLevel = nextLevelXP - currentLevelXP;

  // Update XP display
  buddyXP.textContent = level >= 12
    ? `${xp} XP`
    : `${xpIntoLevel} / ${xpForLevel} XP`;

  // Update progress bar
  buddyProgressBar.max = level >= 10 ? 1 : xpForLevel;

  buddyProgressBar.value = level >= 12
    ? 1
    : xpIntoLevel;

  // Update buddy message
  buddyMessage.textContent = level >= 12
    ? "Your buddy has reached its legendary final evolution!"
    : `${nextLevelXP - xp} XP until Level ${level + 1}!`;
}

// ---------------- End buddy system ----------------


// end chat -----------------------------------------------------

let store = null;
let unsubscribeTasks = null;
let cloudAvailable = false;
let connectingSince = Date.now();
let readError = null;
let nextReadRetryAt = 0;

function localStorageIfAvailable() {
  try { return window.localStorage; } catch { return null; }
}

onAuthStateChanged(auth, (user) => {
  unsubscribeTasks?.();
  unsubscribeTasks = null;
  store?.dispose();
  clearTimerIntervals();
  currentUser = user;

  // chat ---------------------------------------
  currentUser = user;

if (user) {
  void loadBuddyProgress(user);
} else {
  buddyProgress = defaultBuddyProgress();

  renderBuddy();
}


  // end chat -----------------------------------


  cloudAvailable = false;
  connectingSince = Date.now();
  readError = null;
  nextReadRetryAt = 0;
  store = null;
  taskForm.reset();
  syncNewTaskTimerFields();
  clearError();

  if (user) {
    const sessionStore = new ChecklistStore({
      userId: user.uid,
      storage: localStorageIfAvailable(),
      online: navigator.onLine,
      send: async (change) => {
        await saveTaskChange(user, change);
        if (store === sessionStore) {
          cloudAvailable = true;
          connectingSince = null;
        }
      },
      onChange: () => {
        if (store !== sessionStore) return;
        reconcileTasks();
        updateSyncStatus();
      },
    });
    store = sessionStore;
    userStores.set(user.uid, store);
  }

  // A signed-in session is enough to edit, even before the first cloud read.
  taskForm.querySelectorAll("input, button").forEach((control) => { control.disabled = !user; });
  reconcileTasks();
  updateSyncStatus();
  if (user) {
    startSubscription();
    void store.flush();
  }
});

function startSubscription() {
  if (!store || !currentUser) return;
  unsubscribeTasks?.();
  nextReadRetryAt = Date.now() + 10000;
  const sessionStore = store;
  const user = currentUser;
  const onError = (error) => {
    if (store !== sessionStore) return;
    cloudAvailable = false;
    readError = readableError(error);
    nextReadRetryAt = Date.now() + 10000;
    updateSyncStatus();
  };
  try {
    unsubscribeTasks = subscribeToTasks(user, (nextTasks, metadata) => {
      if (store !== sessionStore) return;
      cloudAvailable = !metadata.fromCache;
      if (cloudAvailable) {
        connectingSince = null;
        readError = null;
      } else if (connectingSince === null) connectingSince = Date.now();
      sessionStore.receiveTasks(nextTasks, { authoritative: !metadata.fromCache && !metadata.hasPendingWrites });
    }, onError);
  } catch (error) { onError(error); }
}

function syncNewTaskTimerFields() {
  newTaskTimerFields.hidden = !addTimerInput.checked;
  newTaskTimerFields.disabled = !addTimerInput.checked;
}

addTimerInput.addEventListener("change", () => {
  syncNewTaskTimerFields();
  if (addTimerInput.checked) newTaskTimerMinutes.focus();
});

taskForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!readyForEdits()) return;
  runAction(() => {
    const duration = addTimerInput.checked ? readTimerDuration(newTaskTimerMinutes, newTaskTimerSeconds) : null;
    store.createTask(taskInput.value, duration);
    taskForm.reset();
    syncNewTaskTimerFields();
    taskInput.focus();
  });
});

function runAction(action) {
  if (!readyForEdits()) return;
  clearError();
  try { action(); }
  catch (error) { showError(readableError(error)); }
}

function renderTask(task) {
  const item = document.createElement("li");
  item.className = "task-item";
  item.dataset.status = task.status;
  item.dataset.taskId = task.id;
  const main = document.createElement("div");
  main.className = "task-main";
  const title = document.createElement("span");
  title.className = "task-title";
  title.textContent = task.title;

  const actions = document.createElement("div");
  actions.className = "task-actions";
  const status = document.createElement("select");
  status.className = "status-select";
  status.setAttribute("aria-label", `Status for ${task.title}`);
  for (const [value, label] of [["not-started", "Not started"], ["in-progress", "In progress"], ["completed", "Completed"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    status.append(option);
  }


  status.value = task.status;

  // status.addEventListener("change", () => runAction(() => store.setStatus(task.id, status.value)));

  // chat --------------------------------------------

  
status.addEventListener("change", () => {
  runAction(() => {
    const previousStatus = task.status;
    const newStatus = status.value;

    store.setStatus(task.id, newStatus);

    if (
      previousStatus !== "completed" &&
      newStatus === "completed"
    ) {
      awardBuddyXP(task.id);
    }
  });
});


  // end chat ----------------------------------------




  const remove = document.createElement("button");
  remove.className = "remove-button";
  remove.type = "button";
  remove.textContent = "Remove";
  remove.setAttribute("aria-label", `Remove ${task.title}`);
  remove.addEventListener("click", () => runAction(() => store.deleteTask(task.id)));
  actions.append(status, remove);
  main.append(actions, title);
  item.append(main);

  if (task.timer) main.append(createTimerPanel(task));
  else {
    const addTimer = document.createElement("button");
    addTimer.className = "timer-toggle";
    addTimer.type = "button";
    addTimer.textContent = "Add timer";
    addTimer.addEventListener("click", () => runAction(() => store.setTimer(task.id, 1500)));
    main.append(addTimer);
  }
  return item;
}

function reconcileTasks() {
  const scrollTop = taskPanelContent.scrollTop;
  const scrollLeft = taskPanelContent.scrollLeft;
  const focused = document.activeElement;
  const editingTimer = focused?.matches(".timer-editor input") ? {
    taskId: focused.closest(".task-item").dataset.taskId,
    label: focused.getAttribute("aria-label"),
    value: focused.value,
  } : null;
  clearTimerIntervals();
  const tasks = store?.tasks ?? [];
  const fragment = document.createDocumentFragment();
  for (const task of tasks) fragment.append(renderTask(task));
  taskList.replaceChildren(fragment);
  if (editingTimer) {
    const item = Array.from(taskList.children).find((item) => item.dataset.taskId === editingTimer.taskId);
    const input = item && Array.from(item.querySelectorAll("input")).find((input) => input.getAttribute("aria-label") === editingTimer.label);
    if (input && !input.disabled) {
      input.value = editingTimer.value;
      input.focus({ preventScroll: true });
    }
  }
  taskCount.textContent = `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`;
  emptyState.hidden = tasks.length !== 0;
  // Replacing the list can temporarily shrink its scroll container. Restore
  // the viewport after rebuilding the rows and restoring the active input.
  taskPanelContent.scrollTop = scrollTop;
  taskPanelContent.scrollLeft = scrollLeft;
}

function clearTimerIntervals() {
  for (const interval of timerIntervals.values()) clearInterval(interval);
  timerIntervals.clear();
}

function readTimerDuration(minutes, seconds) {
  const m = Number(minutes.value), s = Number(seconds.value);
  if (!minutes.value.trim() || !seconds.value.trim() || !Number.isInteger(m) || !Number.isInteger(s) || m < 0 || s < 0 || s > 59 || m * 60 + s > 60000) throw new Error("Enter whole minutes and seconds, up to 1000 minutes total.");
  return m * 60 + s;
}

function createTimerPanel(task) {
  const panel = document.createElement("div");
  panel.className = "timer-panel";
  const stopped = task.timer.state === "stopped";
  const display = document.createElement(stopped ? "div" : "span");
  display.className = "timer-display";
  if (stopped) {
    display.className += " timer-editor";
    display.setAttribute("role", "group");
    display.setAttribute("aria-label", `Timer duration for ${task.title}`);
    const minutes = document.createElement("input");
    const seconds = document.createElement("input");
    for (const [input, label, max] of [[minutes, "minutes", 1000], [seconds, "seconds", 59]]) {
      input.type = "number";
      input.min = "0";
      input.max = String(max);
      input.step = "1";
      input.setAttribute("aria-label", `Timer ${label} for ${task.title}`);
    }
    const initial = task.timer.durationSeconds ?? task.timer.remainingSeconds;
    minutes.value = String(Math.floor(initial / 60)).padStart(2, "0");
    seconds.value = String(initial % 60).padStart(2, "0");
    minutes.style.width = `${Math.max(2, minutes.value.length)}ch`;
    const separator = document.createElement("span");
    separator.textContent = ":";
    separator.setAttribute("aria-hidden", "true");
    display.append(minutes, separator, seconds);
    const saveDuration = (event) => {
      if (!readyForEdits()) return;
      try {
        const duration = readTimerDuration(minutes, seconds);
        runAction(() => store.setTimer(task.id, duration));
      } catch (error) {
        // Empty/partial values are normal while typing. Validate on blur instead.
        if (event.type === "change") showError(readableError(error));
      }
    };
    for (const input of [minutes, seconds]) {
      input.addEventListener("input", saveDuration);
      input.addEventListener("change", saveDuration);
    }
  } else display.setAttribute("role", "timer");
  const controls = document.createElement("div");
  controls.className = "timer-controls";
  const makeButton = (label, action) => {
    const button = document.createElement("button");
    button.className = "timer-action";
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => runAction(action));
    return button;
  };
  const completed = task.timer.state !== "stopped" && remainingSeconds(task.timer) === 0;
  if (completed) controls.append(makeButton("Reset", () => store.stopTimer(task.id)));
  else {
    controls.append(makeButton(
      task.timer.state === "running" ? "Pause" : task.timer.state === "paused" ? "Resume" : "Start",
      () => store.toggleTimer(task.id),
    ));
    if (task.timer.state !== "stopped") controls.append(makeButton("Stop", () => store.stopTimer(task.id)));
  }
  controls.append(makeButton("Remove", () => store.removeTimer(task.id)));
  panel.append(display, controls);
  const sessionStore = store;
  const tick = () => {
    const value = remainingSeconds(task.timer);
    if (!stopped) display.textContent = `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
    if (task.timer.state === "running" && value === 0) {
      // Expire after the current render finishes, avoiding recursive rendering.
      queueMicrotask(() => {
        if (store === sessionStore) store.expireTimer(task.id, task.timer.endsAt);
      });
    }
  };
  if (task.timer.state === "running") timerIntervals.set(task.id, setInterval(tick, 1000));
  tick();
  return panel;
}

function updateSyncStatus() {
  taskStatus.dataset.sync = "normal";
  if (!store) {
    taskStatus.textContent = "Sign in to view your tasks.";
    return;
  }
  const now = Date.now();
  const writesStalled = store.oldestPendingAt !== null && now - store.oldestPendingAt >= 8000;
  const connectionStalled = !cloudAvailable && connectingSince !== null && now - connectingSince >= 8000;
  const unavailable = !navigator.onLine || readError || store.syncError || writesStalled || connectionStalled;
  const localNotice = store.storageError || "Changes are saved on this device and will sync automatically.";
  if (unavailable) {
    taskStatus.dataset.sync = "warning";
    taskStatus.textContent = `Cloud sync is unavailable. You can keep working. ${localNotice}${readError ? ` ${readError}` : ""}${store.syncError ? ` ${store.syncError}` : ""}`;
  } else if (store.storageError) {
    taskStatus.dataset.sync = "warning";
    taskStatus.textContent = store.storageError;
  } else if (store.hasPendingChanges) taskStatus.textContent = "Changes saved on this device. Syncing to cloud...";
  else if (!cloudAvailable) taskStatus.textContent = "Connecting to cloud. You can keep working with tasks saved on this device.";
  else taskStatus.textContent = "Tasks synced.";
}

window.addEventListener("offline", () => {
  store?.setOnline(false);
  cloudAvailable = false;
  updateSyncStatus();
});
window.addEventListener("online", () => {
  connectingSince = Date.now();
  store?.setOnline(true);
  startSubscription();
  updateSyncStatus();
});
window.addEventListener("beforeunload", (event) => {
  if (![...userStores.values()].some((sessionStore) => sessionStore.hasPendingChanges)) return;
  event.preventDefault();
  event.returnValue = "Your changes have not finished saving to the cloud. Your data may not be saved if you leave.";
});

setInterval(() => {
  if (!store) return;
  void store.flush();
  if (readError && navigator.onLine && Date.now() >= nextReadRetryAt) startSubscription();
  updateSyncStatus();
}, 1000);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    reconcileTasks();
    void store?.flush();
    updateSyncStatus();
  }
});

function readyForEdits() { return Boolean(store && currentUser && auth.currentUser === currentUser); }
function showError(message) { taskError.textContent = message; taskError.hidden = false; }
function clearError() { taskError.textContent = ""; taskError.hidden = true; }
function readableError(error) {
  if (error?.code === "permission-denied") return "Your account does not have permission to sync these tasks.";
  if (error?.code === "unavailable") return "Check your connection; cloud sync will retry automatically.";
  return error?.message || "Please try again.";
}
