import { sendCode, signOut, syncConfigured, teamSync, verifyCode } from "../sync/client";
import type { SyncStatus } from "../sync/sync";

interface AccountHooks {
  status(): SyncStatus;
  syncNow(): Promise<void>;
  onSignedOut(): void;
  onClose(): void;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The Sync panel: sign in with an emailed code, see sync status, sign out. */
export function createAccountPanel(hooks: AccountHooks) {
  const panel = document.getElementById("account")!;
  let teamLogin = false;
  const body = document.getElementById("acct-body")!;
  let step: "email" | "code" = "email";
  let email = "";

  const el = <T extends HTMLElement>(id: string) => body.querySelector<T>(`#${id}`)!;
  const showError = (e: unknown) => {
    el("acct-msg").textContent = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  };

  function statusLine(s: SyncStatus): string {
    switch (s.state) {
      case "ok":
        return `Last synced ${new Date(s.lastSynced ?? Date.now()).toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" })}`;
      case "syncing":
        return "Syncing…";
      case "offline":
        return "Offline. Your changes will sync when you're back online.";
      case "error":
        return `Sync problem: ${s.message ?? "unknown error"}`;
      default:
        return "";
    }
  }

  function render() {
    const s = hooks.status();
    if (!syncConfigured) {
      body.innerHTML = `<p>Sync isn't set up in this build.</p>
        <p class="muted">Add VITE_SUPABASE_URL and VITE_SUPABASE_KEY to .env.local, then rebuild.</p>`;
      return;
    }
    if (s.email) {
      body.innerHTML = `<p>Signed in as <b>${escapeHtml(s.email)}</b></p>
        <p class="muted">${escapeHtml(statusLine(s))}</p>
        <div class="acct-row"><button class="primary" id="acct-sync">Sync now</button>
        <button class="link" id="acct-out">Sign out</button></div><p class="acct-msg" id="acct-msg"></p>`;
      el("acct-sync").addEventListener("click", () => void hooks.syncNow().then(render));
      el("acct-out").addEventListener("click", async () => {
        try {
          await signOut();
          hooks.onSignedOut();
          step = "email";
          render();
        } catch (e) {
          showError(e);
        }
      });
      return;
    }
    if (teamSync && !teamLogin) {
      body.innerHTML = `<p>Sheets and Variables are saved in this browser. Clearing site data removes them. Copy important work before switching devices.</p>
        <p class="muted">Cloud sync is limited to existing project team accounts.</p>
        <button class="link" id="team-login">Team sign-in</button>`;
      el("team-login").onclick = () => { teamLogin = true; render(); };
      return;
    }
    if (step === "email") {
      body.innerHTML = `<p>Signing in uploads all sheets and Variables in this browser to this account. Enter an email address to receive a one-time code.</p>
        <input id="acct-email" type="email" placeholder="you@example.com" autocomplete="email" />
        <div class="acct-row"><button class="primary" id="acct-send">Send code</button></div>
        <p class="acct-msg" id="acct-msg"></p>`;
      const input = el<HTMLInputElement>("acct-email");
      input.value = email;
      const send = async () => {
        email = input.value.trim();
        if (!/^\S+@\S+\.\S+$/.test(email)) return showError("Enter your email address");
        el<HTMLButtonElement>("acct-send").disabled = true;
        try {
          await sendCode(email);
          step = "code";
          render();
        } catch (e) {
          el<HTMLButtonElement>("acct-send").disabled = false;
          showError(e);
        }
      };
      el("acct-send").addEventListener("click", () => void send());
      input.addEventListener("keydown", (e) => e.key === "Enter" && void send());
      input.focus();
      return;
    }
    body.innerHTML = `<p>Enter the code we emailed to <b>${escapeHtml(email)}</b>.</p>
      <input id="acct-code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456" />
      <div class="acct-row"><button class="primary" id="acct-verify">Sign in</button>
      <button class="link" id="acct-back">Use a different email</button></div>
      <p class="acct-msg" id="acct-msg"></p>`;
    const code = el<HTMLInputElement>("acct-code");
    const verify = async () => {
      const token = code.value.replace(/\s/g, "");
      if (!/^\d{6,10}$/.test(token)) return showError("Enter the code from the email");
      el<HTMLButtonElement>("acct-verify").disabled = true;
      try {
        await verifyCode(email, token);
        step = "email";
        await hooks.syncNow();
        render();
      } catch (e) {
        el<HTMLButtonElement>("acct-verify").disabled = false;
        showError(e);
      }
    };
    el("acct-verify").addEventListener("click", () => void verify());
    code.addEventListener("keydown", (e) => e.key === "Enter" && void verify());
    el("acct-back").addEventListener("click", () => {
      step = "email";
      render();
    });
    code.focus();
  }

  const isOpen = () => !panel.hidden;

  const api = {
    isOpen,
    open() {
      panel.hidden = false;
      render();
    },
    close() {
      if (step === "email") teamLogin = false;
      panel.hidden = true;
      hooks.onClose();
    },
    /** Refresh the signed-in view when sync status changes (never mid-typing in the sign-in form). */
    statusChanged() {
      if (isOpen() && hooks.status().email) render();
    },
  };
  document.getElementById("acct-close")!.onclick = api.close;
  return api;
}
