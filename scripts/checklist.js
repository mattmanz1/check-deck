import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { auth } from "./firebase.js";
import { createTask, deleteTask, subscribeToTasks, updateTask, setTimer, startTimer, pauseTimer, stopTimer, removeTimer, expireTimer } from "./tasks.js";

const taskForm = document.querySelector("#task-form");
const taskInput = document.querySelector("#task-input");
const addTimerInput = document.querySelector("#add-timer");
const newTaskTimerFields = document.querySelector("#new-task-timer");
const newTaskTimerMinutes = document.querySelector("#new-task-timer-minutes");
const newTaskTimerSeconds = document.querySelector("#new-task-timer-seconds");
const taskList = document.querySelector("#task-list");
const emptyState = document.querySelector("#empty-state");
const taskCount = document.querySelector("#task-count");
const taskStatus = document.querySelector("#task-status");
const taskError = document.querySelector("#task-error");

let currentUser = null;
let unsubscribeTasks = null;
let sessionGeneration = 0;
let firstServerSnapshotReceived = false;
let tasks = [];
let confirmedTasks = [];
const pendingWrites = new Set();
const timerIntervals = new Map();
const expiringTimers = new Set();
const timerActionQueues = new Map();

onAuthStateChanged(auth, (user) => {
  sessionGeneration += 1;
  const generation = sessionGeneration;
  unsubscribeTasks?.();
  clearTimerIntervals();
  expiringTimers.clear();
  timerActionQueues.clear();
  unsubscribeTasks = null;
  currentUser = user;
  firstServerSnapshotReceived = false;
  pendingWrites.clear();
  tasks = [];
  confirmedTasks = [];
  taskForm.reset();
  syncNewTaskTimerFields();
  taskList.replaceChildren();
  updateTaskCount();
  clearError();

  if (!user) {
    setTaskStatus("Sign in to view your tasks.");
    setTaskActionsDisabled(true);
    return;
  }

  setTaskStatus("Loading your tasks...");
  setTaskActionsDisabled(true);
  unsubscribeTasks = subscribeToTasks(
    user,
    (nextTasks, metadata) => {
      if (generation !== sessionGeneration || auth.currentUser !== user) return;
      if (!firstServerSnapshotReceived && metadata.fromCache) {
        setTaskStatus("Waiting for a connection to load your tasks...");
        return;
      }
      tasks = nextTasks;
      reconcileTasks();
      if (!metadata.fromCache && !metadata.hasPendingWrites) {
        confirmedTasks = nextTasks;
        firstServerSnapshotReceived = true;
        setTaskStatus("Tasks synced.");
        setTaskActionsDisabled(false);
      } else {
        setTaskStatus("Waiting for the server to confirm your tasks...");
        setTaskActionsDisabled(true);
      }
    },
    (error) => {
      if (generation !== sessionGeneration || auth.currentUser !== user) return;
      setTaskStatus("Your tasks could not be loaded.");
      showError(readableError(error));
      setTaskActionsDisabled(true);
    },
  );
});

function syncNewTaskTimerFields() {
  newTaskTimerFields.hidden = !addTimerInput.checked;
  newTaskTimerFields.disabled = !addTimerInput.checked;
}

addTimerInput.addEventListener("change", () => {
  syncNewTaskTimerFields();
  if (addTimerInput.checked) newTaskTimerMinutes.focus();
});

taskForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!readyForWrites()) return;
  const title = taskInput.value.trim();
  if (!title) return;
  const generation = sessionGeneration;
  setWritePending("new-task", true);
  clearError();
  try {
    const hasTimer = addTimerInput.checked;
    const duration = hasTimer ? readTimerDuration(newTaskTimerMinutes, newTaskTimerSeconds) : undefined;
    if (hasTimer && duration === 0) throw new Error("Enter a timer duration of at least 1 second.");
    await createTask(currentUser, title, hasTimer, duration);
    if (generation === sessionGeneration) {
      taskForm.reset();
      syncNewTaskTimerFields();
      taskInput.focus();
    }
  } catch (error) {
    if (generation === sessionGeneration) showError(`Task could not be saved. ${readableError(error)}`);
  } finally {
    setWritePending("new-task", false);
  }
});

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
  status.addEventListener("change", () => changeStatus(task, status));

  const remove = document.createElement("button");
  remove.className = "remove-button";
  remove.type = "button";
  remove.textContent = "Remove";
  remove.setAttribute("aria-label", `Remove ${task.title}`);
  remove.addEventListener("click", () => removeTask(task, remove));
  actions.append(status, remove);
  main.append(title, actions);
  item.append(main);

  if (task.timer) {
    item.append(createTimerPanel(task, setTaskStatus));
  } else {
    const addTimer = document.createElement("button");
    addTimer.className = "timer-toggle";
    addTimer.type = "button";
    addTimer.textContent = "Add timer";
    addTimer.addEventListener("click", () => addTaskTimer(task, addTimer));
    item.append(addTimer);
  }
  return item;
}

async function addTaskTimer(task, button) {
  if (!readyForWrites()) return;
  const generation = sessionGeneration;
  button.disabled = true;
  setWritePending(task.id, true);
  clearError();
  try {
    await setTimer(currentUser, task.id, 1500);
  } catch (error) {
    if (generation === sessionGeneration) {
      restoreConfirmedTasks();
      showError(`Timer could not be saved. ${readableError(error)}`);
    }
  } finally {
    setWritePending(task.id, false);
    button.disabled = !firstServerSnapshotReceived;
  }
}

async function changeStatus(task, select) {
  if (!readyForWrites()) return;
  const generation = sessionGeneration;
  setWritePending(task.id, true);
  select.disabled = true;
  clearError();
  try {
    await updateTask(currentUser, task.id, { status: select.value });
  } catch (error) {
    if (generation === sessionGeneration) {
      restoreConfirmedTasks();
      showError(`Task status could not be saved. ${readableError(error)}`);
    }
  } finally {
    setWritePending(task.id, false);
    select.disabled = !firstServerSnapshotReceived;
  }
}

async function removeTask(task, button) {
  if (!readyForWrites()) return;
  const generation = sessionGeneration;
  setWritePending(task.id, true);
  button.disabled = true;
  clearError();
  try {
    await deleteTask(currentUser, task.id);
  } catch (error) {
    if (generation === sessionGeneration) {
      restoreConfirmedTasks();
      showError(`Task could not be removed. ${readableError(error)}`);
    }
  } finally {
    setWritePending(task.id, false);
    button.disabled = !firstServerSnapshotReceived;
  }
}

function reconcileTasks() {
  const focused = document.activeElement;
  const editingTimer = focused?.matches(".timer-controls input") ? {
    taskId: focused.closest(".task-item").dataset.taskId,
    label: focused.getAttribute("aria-label"),
    value: focused.value,
  } : null;
  clearTimerIntervals();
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
  updateTaskCount();
}

function clearTimerIntervals() {
  for (const interval of timerIntervals.values()) clearInterval(interval);
  timerIntervals.clear();
}

function remaining(timer) {
  return timer.state === "running" ? Math.max(0, Math.ceil((timer.endsAt.toMillis() - Date.now()) / 1000)) : timer.remainingSeconds;
}

function readTimerDuration(minutes, seconds) {
  const m = Number(minutes.value), s = Number(seconds.value);
  if (!minutes.value.trim() || !seconds.value.trim() || !Number.isInteger(m) || !Number.isInteger(s) || m < 0 || s < 0 || s > 59 || m * 60 + s > 60000) throw new Error("Enter whole minutes and seconds, up to 1000 minutes total.");
  return m * 60 + s;
}

function createTimerPanel(task) {
  const panel = document.createElement("div");
  panel.className = "timer-panel";
  const display = document.createElement("span");
  display.className = "timer-display";
  display.setAttribute("role", "timer");
  const controls = document.createElement("div");
  controls.className = "timer-controls";
  const minutes = document.createElement("input");
  const seconds = document.createElement("input");
  for (const [input, label, max] of [[minutes, "minutes", 1000], [seconds, "seconds", 59]]) {
    input.type = "number";
    input.min = "0";
    input.max = String(max);
    input.step = "1";
    input.disabled = task.timer.state !== "stopped";
    input.setAttribute("aria-label", `Timer ${label} for ${task.title}`);
  }
  const initial = task.timer.durationSeconds ?? task.timer.remainingSeconds;
  minutes.value = String(Math.floor(initial / 60));
  seconds.value = String(initial % 60);
  const makeButton = (label, action) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => runTimerAction(task, button, action));
    return button;
  };
  const saveDuration = (event) => runTimerAction(task, event.currentTarget, () => {
    return setTimer(currentUser, task.id, readTimerDuration(minutes, seconds));
  });
  minutes.addEventListener("change", saveDuration);
  seconds.addEventListener("change", saveDuration);
  controls.append(
    minutes, seconds,
    makeButton(
      task.timer.state === "running" ? "Pause" : task.timer.state === "paused" ? "Resume" : "Start",
      () => task.timer.state === "running" ? pauseTimer(currentUser, task.id) : startTimer(currentUser, task.id),
    ),
  );
  if (task.timer.state !== "stopped") {
    controls.append(makeButton("Stop", () => stopTimer(currentUser, task.id)));
  }
  controls.append(makeButton("Remove", () => removeTimer(currentUser, task.id)));
  panel.append(display, controls);
  const generation = sessionGeneration;
  const tick = () => {
    const value = remaining(task.timer);
    display.textContent = `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
    if (task.timer.state === "running" && value === 0 && !expiringTimers.has(task.id)) {
      expiringTimers.add(task.id);
      expireTimer(currentUser, task.id, task.timer.endsAt).catch((error) => {
        if (generation === sessionGeneration) showError(`Timer could not be stopped. ${readableError(error)}`);
      }).finally(() => { if (generation === sessionGeneration) expiringTimers.delete(task.id); });
      clearInterval(timerIntervals.get(task.id));
      timerIntervals.delete(task.id);
    }
  };
  if (task.timer.state === "running") timerIntervals.set(task.id, setInterval(tick, 1000));
  tick();
  return panel;
}

async function runTimerAction(task, button, action) {
  if (!readyForWrites()) return;
  const generation = sessionGeneration;
  button.disabled = true;
  clearError();
  const previous = timerActionQueues.get(task.id) ?? Promise.resolve();
  const operation = previous.then(() => {
    if (generation !== sessionGeneration || !readyForWrites()) return;
    return action();
  });
  timerActionQueues.set(task.id, operation);
  try { await operation; }
  catch (error) { if (generation === sessionGeneration) showError(`Timer could not be updated. ${readableError(error)}`); }
  finally {
    if (timerActionQueues.get(task.id) === operation) timerActionQueues.delete(task.id);
    if (generation === sessionGeneration) button.disabled = false;
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) reconcileTasks();
});

function restoreConfirmedTasks() {
  tasks = confirmedTasks;
  reconcileTasks();
}

function updateTaskCount() {
  const count = tasks.length;
  taskCount.textContent = `${count} ${count === 1 ? "task" : "tasks"}`;
  emptyState.hidden = count !== 0;
}

function readyForWrites() {
  return Boolean(currentUser && auth.currentUser === currentUser && firstServerSnapshotReceived);
}

function setTaskActionsDisabled(disabled) {
  taskForm.querySelectorAll("input, button").forEach((control) => { control.disabled = disabled; });
  taskList.querySelectorAll("button, select").forEach((control) => { control.disabled = disabled; });
}

function setWritePending(key, pending) {
  if (pending) pendingWrites.add(key);
  else pendingWrites.delete(key);
  taskForm.querySelector('button[type="submit"]').disabled = !readyForWrites() || pendingWrites.has("new-task");
}

function setTaskStatus(message) { taskStatus.textContent = message; }
function showError(message) { taskError.textContent = message; taskError.hidden = false; }
function clearError() { taskError.textContent = ""; taskError.hidden = true; }
function readableError(error) {
  if (error?.code === "permission-denied") return "You do not have permission to change this task.";
  if (error?.code === "unavailable") return "Check your connection and try again.";
  return error?.message || "Please try again.";
}
