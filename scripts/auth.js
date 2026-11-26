import {
    createUserWithEmailAndPassword,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    updateProfile
} from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { auth } from "./firebase.js";
import { DISPLAY_NAME_ERROR, isBlankDisplayName } from "./display-name.mjs";

const loginButton = document.getElementById("login-tab");
const signupButton = document.getElementById("signup-tab");
const nameField = document.getElementById("name-field");
const confirmField = document.getElementById("confirm-field");
const displayNameInput = document.getElementById("display-name");
const confirmPasswordInput = document.getElementById("confirm-password");
const passwordInput = document.getElementById("password");
const formTitle = document.getElementById("form-title");
const submitButton = document.getElementById("submit-btn");
const authForm = document.getElementById("auth-form");
const authMessage = document.getElementById("auth-message");
let isSignUp = false;
let authRequestInProgress = false;
let pendingSignup = null;

onAuthStateChanged(auth, (user) => {
    if (user && !authRequestInProgress && user.uid !== pendingSignup?.user.uid) {
        window.location.replace("main.html");
    }
});

function setAuthMode(signUp) {
    isSignUp = signUp;
    nameField.hidden = !signUp;
    confirmField.hidden = !signUp;
    displayNameInput.required = signUp;
    confirmPasswordInput.required = signUp;
    passwordInput.autocomplete = signUp ? "new-password" : "current-password";

    formTitle.textContent = signUp ? "Create Your Account!" : "Welcome Back!";
    submitButton.textContent = signUp ? "Sign Up" : "Log In";
    loginButton.classList.toggle("active", !signUp);
    signupButton.classList.toggle("active", signUp);
    loginButton.setAttribute("aria-pressed", String(!signUp));
    signupButton.setAttribute("aria-pressed", String(signUp));
    authMessage.textContent = "";
}

signupButton.addEventListener("click", () => setAuthMode(true));
loginButton.addEventListener("click", () => setAuthMode(false));

authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (authRequestInProgress) return;
    authMessage.textContent = "";
    const signingUp = isSignUp;
    const email = document.getElementById("email").value.trim();
    const password = passwordInput.value;
    const displayName = displayNameInput.value.trim();

    if (signingUp && isBlankDisplayName(displayName)) {
        authMessage.textContent = DISPLAY_NAME_ERROR;
        displayNameInput.focus();
        return;
    }

    if (signingUp && password !== confirmPasswordInput.value) {
        authMessage.textContent = "Your passwords do not match.";
        confirmPasswordInput.focus();
        return;
    }

    authRequestInProgress = true;
    submitButton.disabled = true;
    submitButton.textContent = signingUp ? "Creating account..." : "Logging in...";

    try {
        if (signingUp) {
            // Retry a failed profile save using the account already created.
            if (!pendingSignup || auth.currentUser !== pendingSignup.user || pendingSignup.email !== email) {
                const credential = await createUserWithEmailAndPassword(auth, email, password);
                pendingSignup = { user: credential.user, email };
            }
            await updateProfile(pendingSignup.user, { displayName });
            pendingSignup = null;
        } else {
            await signInWithEmailAndPassword(auth, email, password);
        }

        window.location.assign("main.html");
    } catch (error) {
        const messages = {
            "auth/email-already-in-use": "An account already exists with that email.",
            "auth/invalid-credential": "Email or password is incorrect.",
            "auth/invalid-email": "Enter a valid email address.",
            "auth/too-many-requests": "Too many attempts. Please try again later.",
            "auth/weak-password": "Choose a stronger password with at least 6 characters."
        };
        authMessage.textContent = signingUp && pendingSignup?.email === email && auth.currentUser === pendingSignup.user
            ? "Your account was created, but your display name could not be saved. Submit Sign Up again to retry."
            : messages[error.code] || "Authentication failed. Please try again.";
    } finally {
        authRequestInProgress = false;
        submitButton.disabled = false;
        submitButton.textContent = isSignUp ? "Sign Up" : "Log In";
    }
});

document.querySelectorAll(".toggle-password").forEach((toggleButton) => {
    toggleButton.addEventListener("click", () => {
        const input = document.getElementById(toggleButton.dataset.target);
        const isVisible = input.type === "text";

        input.type = isVisible ? "password" : "text";
        toggleButton.setAttribute("aria-pressed", String(!isVisible));
        toggleButton.setAttribute("aria-label", `${isVisible ? "Show" : "Hide"} password`);
        toggleButton.title = `${isVisible ? "Show" : "Hide"} password`;
    });
});
