// Generated from src/browser/studio-entry.ts; edit that source. MIT.
// MIT. Forward private Studio links from the signed-out public home.
async function forwardPrivateStudioLink() {
    if (location.pathname !== "/" || !location.hash.startsWith("#/"))
        return;
    const { normalizeStudioSignInRoute } = await import("./studio-login-return.js");
    const route = normalizeStudioSignInRoute(location.hash);
    if (route)
        location.replace("/studio" + route);
}
window.addEventListener("hashchange", () => void forwardPrivateStudioLink());
void forwardPrivateStudioLink();
export {};
