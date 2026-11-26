import {
  collection, deleteDoc, doc, onSnapshot, orderBy, query,
  serverTimestamp, updateDoc, runTransaction, Timestamp,
} from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";
import { auth, db } from "./firebase.js";

function taskCollection(user) {
  if (!user || auth.currentUser !== user) throw new Error("A current authenticated user is required.");
  return collection(db, "users", user.uid, "tasks");
}

function taskDocument(user, taskId) {
  if (typeof taskId !== "string" || !taskId || taskId.includes("/")) throw new Error("A valid task ID is required.");
  return doc(taskCollection(user), taskId);
}

function cloudChanges(changes) {
  const result = {};
  for (const key of ["title", "status", "timer"]) {
    if (key in changes) result[key] = changes[key];
  }
  if (result.timer) {
    result.timer = { ...result.timer, endsAt: result.timer.endsAt === null ? null : Timestamp.fromMillis(result.timer.endsAt) };
  }
  return { ...result, updatedAt: serverTimestamp() };
}

// A stable task ID makes a queued create safe to retry after a reload, even
// when the original write succeeded but its acknowledgement was lost.
export function saveTaskChange(user, change) {
  const reference = taskDocument(user, change.id);
  if (change.kind === "delete") return deleteDoc(reference);
  const changes = cloudChanges(change.changes);
  if (change.kind === "create") {
    return runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (auth.currentUser !== user) throw new Error("Your session changed. Sign in again to sync.");
      if (snapshot.exists()) transaction.update(reference, changes);
      else transaction.set(reference, { ...changes, createdAt: serverTimestamp() });
    });
  }
  return updateDoc(reference, changes);
}

export function subscribeToTasks(user, onData, onError) {
  const tasks = query(taskCollection(user), orderBy("createdAt"));
  return onSnapshot(tasks, { includeMetadataChanges: true }, (snapshot) => {
    if (auth.currentUser !== user) return;
    onData(snapshot.docs.map((item) => {
      const data = item.data();
      return {
        ...data,
        id: item.id,
        createdAt: data.createdAt?.toMillis() ?? 0,
        timer: data.timer ? { ...data.timer, endsAt: data.timer.endsAt?.toMillis() ?? null } : null,
      };
    }), snapshot.metadata);
  }, (error) => {
    if (auth.currentUser === user) onError(error);
  });
}
