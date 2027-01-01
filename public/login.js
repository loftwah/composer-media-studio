// Generated from src/browser/login.ts; edit that source. MIT.
// MIT. Owner sign-in. A same-origin JSON post; no third-party script.
// Authored here; public/login.js is emitted by scripts/launcher-assets.mjs.
import { rememberStudioSignInRoute } from "./studio-login-return.js";
const studioSignIn = location.pathname === "/studio" || location.pathname === "/login";
const form = document.querySelector("#login-form");
const compareSignIn = location.pathname === "/compare";
const rememberReturn = () => {
    if (compareSignIn)
        rememberStudioSignInRoute(form.querySelector('[name="next"]')?.value);
    else if (studioSignIn) {
        const library = location.pathname === "/studio" && new URLSearchParams(location.search).get("media") === "all";
        rememberStudioSignInRoute(location.hash || (library ? "/studio" + location.search : ""));
    }
};
const continueLink = document.querySelector("[data-composer-sign-in]");
if (studioSignIn || compareSignIn) {
    continueLink?.addEventListener("click", (event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
            event.ctrlKey || event.shiftKey || event.altKey)
            return;
        rememberReturn();
    });
}
const status = document.querySelector("#login-status");
form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    status.textContent = "Checking…";
    try {
        const response = await fetch("/api/login", {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ passphrase: new FormData(form).get("passphrase") }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            status.textContent = payload?.error?.message ?? "That did not work. Try again.";
            button.disabled = false;
            form.querySelector('[name="passphrase"]').select();
            return;
        }
        rememberReturn();
        location.href = "/";
    }
    catch {
        status.textContent = "Could not reach the studio. Check the connection.";
        button.disabled = false;
    }
});
