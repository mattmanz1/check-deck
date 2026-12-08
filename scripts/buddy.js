import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";
import { auth, db } from "./firebase.js";

function buddyDocument(user) {
  if (!user || auth.currentUser !== user) {
    throw new Error("A current authenticated user is required.");
  }
  return doc(db, "users", user.uid, "buddy", "progress");
}

function validSelection(value) {
  return value === null || ["ocean", "forest", "magic"].includes(value);
}

function validProgress(data) {
  return data &&
    validSelection(data.selectedEgg) &&
    Number.isInteger(data.xp) &&
    data.xp >= 0 &&
    Number.isInteger(data.level) &&
    data.level >= 1 &&
    data.level <= 12;
}

export async function loadBuddyProgress(user) {
  const snapshot = await getDoc(buddyDocument(user));
  if (!snapshot.exists()) return null;

  const data = snapshot.data();
  return validProgress(data)
    ? { selectedEgg: data.selectedEgg, xp: data.xp, level: data.level }
    : null;
}

export function saveBuddyProgress(user, progress) {
  return setDoc(buddyDocument(user), {
    selectedEgg: progress.selectedEgg,
    xp: progress.xp,
    level: progress.level,
    updatedAt: serverTimestamp(),
  });
}

export function deleteBuddyProgress(user) {
  return deleteDoc(buddyDocument(user));
}
