# study-buddy
A cute little productivity program.

This website is hosted at https://check-deck.web.app
I give you no guarentee that it is up to date, however.
So basically, just ping @Adam if you need it updated.

## Local Firebase configuration

Copy `.env.example` to `.env` and fill in the Firebase web app values. Before
serving or deploying the site, run:

```sh
node scripts/build-config.mjs
```

This generates the untracked firebase-config.js, which is required for the website to talk to firebase correctly.

## Checklist sync

Checklist actions update the page immediately for signed-in users. Tasks and a
queue of pending cloud changes are saved in local storage separately for each
account. Editing and timers continue while Firebase is unavailable; cloud saves
retry automatically, including after reopening the checklist with the same
account. Cached cloud responses cannot undo pending local edits.

The task panel reports connection failures or saves stalled for eight seconds.
Closing or navigating away with unconfirmed cloud changes triggers the browser's
unsaved-changes warning (the browser controls the wording). If local storage is
blocked or full, the panel warns that changes are only held in the open page.
Loading the site and signing in for the first time still require a connection.

Run the local store and UI checks with:

```sh
node --test tests/checklist-store.test.mjs
node --experimental-vm-modules --test tests/checklist-ui.test.mjs
```

With the Firestore emulator running and the Firebase test dependencies installed,
run the database integration check with:

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node --experimental-vm-modules --test tests/tasks-firestore.test.mjs
```

## Account deletion

Account deletion runs in the browser and does not require Cloud Functions. A
temporary `deletionInProgress` marker blocks task writes while the signed-in user
deletes their tasks in batches. The flow then deletes the `users/{uid}` document,
deletes the authentication account, and clears that account's local checklist
cache. A completed deletion leaves no UID document or deletion marker in
Firestore. Keep the page open until it finishes; if interrupted, sign in and
retry to resume. Deploy the updated Firestore rules before deploying the updated
site so removal of the temporary marker is permitted. Markers left by accounts
already deleted with the old flow require administrator cleanup, as those users
can no longer authenticate. Any deletion jobs started by an older backend also
need administrator review and cleanup.
