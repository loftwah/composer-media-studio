// Generated from src/browser/studio-entry.ts; edit that source. MIT.
// MIT. Forward private Studio links from the signed-out public home.
if (location.pathname === "/" && location.hash.startsWith("#/")) {
    const { normalizeStudioSignInRoute } = await import("./studio-login-return.js");
    const route = normalizeStudioSignInRoute(location.hash);
    if (route)
        location.replace("/studio" + route);
}
export {};
