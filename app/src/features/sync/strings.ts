/**
 * Every label the sync UI shows (P13.07). English only until i18n lands (P15.05), which replaces
 * this module with message lookups; keep the keys stable. Core reports progress phases as
 * `sync-*` labels (`sync_client::session::progress_labels`); `phaseLabel()` resolves them.
 */
import type { FullSyncReason } from "../../ipc/bindings";

const PHASES: Readonly<Record<string, string>> = {
  "sync-meta": "Checking the server",
  "sync-graves": "Sending deletions",
  "sync-small": "Syncing decks and settings",
  "sync-download-chunk": "Downloading changes",
  "sync-upload-chunk": "Uploading changes",
  "sync-sanity": "Verifying both sides match",
  "sync-finish": "Finishing up",
  "sync-full-upload": "Uploading your collection",
  "sync-full-download": "Downloading the collection",
  "sync-media": "Syncing media",
};

/** Resolves a core progress label; unknown labels fall back to a generic phrase, never a raw key. */
export function phaseLabel(label: string): string {
  return PHASES[label] ?? "Syncing";
}

const REASONS: Readonly<Record<FullSyncReason, string>> = {
  firstSync: "This is the first sync, and both this device and the server already have cards.",
  schemaChanged:
    "A change was made that can't be merged, such as editing a note type's fields or templates.",
  sanityFailed: "The two collections ended up different after syncing, so they can't be merged.",
  serverReset: "The server's copy was reset since the last sync.",
};

export const STRINGS = {
  button: {
    idle: "Sync",
    syncing: "Syncing…",
    error: "Sync didn't finish. Check your connection and try again.",
    needsFullSync: "Sync needs your choice",
    signedOut: "Sign in to sync",
  },
  status: {
    idle: "Up to date",
    syncing: "Syncing",
    error: "Sync didn't finish",
    needsFullSync: "Needs your choice",
    signedOut: "Not signed in",
  },
  panel: {
    title: "Sync",
    intro:
      "Sync is optional. Without it everything stays on this device. Sync to a server you run yourself, or one you trust.",
    signedOutTitle: "Not signed in",
    signedOutBody: "Sign in to keep your decks in step across your devices.",
    signIn: "Sign in…",
    signedInTitle: "Signed in",
    signedInAs: (user: string, server: string) => `${user} on ${server}`,
    signedInUnknown: "Your account is connected.",
    signOut: "Sign out",
    syncNow: "Sync now",
    cancel: "Cancel",
    cancelled: "Sync cancelled",
    done: "Sync finished",
    noChanges: "Already up to date",
    signOutDone: "Signed out. Your cards stay on this device.",
    checking: "Checking account",
    progress: "Sync progress",
    choose: "Choose what to keep…",
  },
  account: {
    title: "Sign in to sync",
    description: "Enter the address of your sync server and your account.",
    server: "Server address",
    serverHelp:
      "For example https://sync.example.com. Use https unless the server is on your own machine.",
    serverPlaceholder: "https://sync.example.com",
    username: "Username",
    password: "Password",
    submit: "Sign in",
    createSubmit: "Create account",
    mode: "Sign in or create an account",
    modeSignIn: "Sign in",
    modeCreate: "Create account",
    createDescription: "Create an account on your sync server. You will be signed in right away.",
    cancel: "Cancel",
    required: "Required",
    badUrl: "Enter a full address starting with http:// or https://",
    insecure:
      "This address is not encrypted. Your password could be seen by others on the network.",
  },
  full: {
    title: "Choose which collection to keep",
    reason: (r: FullSyncReason) => REASONS[r],
    intro:
      "Both this device and the server have cards, so Athena can't merge them. Choose one side to keep. The other is replaced.",
    group: "Which side do you want to keep?",
    upload: "Keep this device",
    uploadBody: "Replace the server's collection with the one on this device.",
    download: "Keep the server",
    downloadBody: "Replace the collection on this device with the server's copy.",
    cancel: "Not now",
    continue: "Continue",
    compare: "What each side holds",
    loadingCompare: "Loading what each side holds…",
    thisDevice: "This device",
    server: "Server",
    counts: (notes: number, cards: number, reviews: number) =>
      `${notes.toLocaleString()} notes, ${cards.toLocaleString()} cards, ${reviews.toLocaleString()} reviews`,
    lastSync: (when: string) => `Last synced ${when}`,
    neverSynced: "Never synced",
    changed: (when: string) => `Last changed ${when}`,
    summaryFailed: "Couldn't load the comparison. Check your connection, or choose a side anyway.",
    confirmUploadTitle: "Replace the server's collection?",
    confirmUploadBody:
      "Everything on the server is deleted and replaced by this device's collection. Changes made on your other devices that haven't synced to the server will be lost. This can't be undone.",
    confirmUploadAction: "Replace server",
    confirmDownloadTitle: "Replace this device's collection?",
    confirmDownloadBody:
      "Everything on this device is deleted and replaced by the server's copy. Reviews and edits made here that aren't on the server will be lost. Athena keeps a backup first.",
    confirmDownloadAction: "Replace this device",
  },
  errors: {
    auth: {
      title: "Sign in again",
      body: "The server didn't accept your login. Your password may have changed.",
      action: "Sign in…",
    },
    network: {
      title: "Can't reach the server",
      body: "Check your internet connection and the server address, then try again.",
    },
    serverTooOld: {
      title: "The server is out of date",
      body: "This server runs an older sync version than this app. Ask its administrator to update it.",
    },
    conflict: {
      title: "Another sync is running",
      body: "Wait a moment and try again.",
    },
    clockSkew: {
      title: "Check this device's clock",
      body: "The time on this device differs from the server's. Fix the date and time, then try again.",
    },
    rateLimited: {
      title: "Too many attempts",
      body: "Wait a few minutes before trying again.",
    },
    registrationClosed: {
      title: "This server isn't accepting new accounts",
      body: "Ask the server's administrator for an account, then sign in.",
    },
    weakPassword: {
      title: "Choose a longer password",
      body: "Use at least 10 characters.",
    },
    other: {
      title: "Sync didn't finish",
      body: "Check your connection and try again. Nothing was changed.",
    },
    retry: "Try again",
  },
  toolbar: { label: "Sync" },
} as const;
