// Generated from src/browser/gallery-focus.ts; edit that source.
"use strict";
// Keyboard continuity for the public gallery's filtered results.
// The browser restores the gallery's history entry and scroll after Back to
// gallery, but focus lands on the document, so Tab restarts at Skip to content.
// Enter on a card records which card this entry left from, and returning to the
// entry puts focus back on that exact card without moving the restored scroll.
// Pointer and modifier clicks, direct loads and browsers without the Navigation
// API keep the ordinary link behaviour.
// Authored here; public/gallery-focus.js is emitted by scripts/launcher-assets.mjs.
(() => {
    const galleryResults = document.querySelector("[data-gallery-cards]");
    const navigation = window.navigation;
    const FOCUS_KEY = "galleryCardFocus";
    // Only a Navigation API entry state this script can merge into is usable; a
    // foreign value stays untouched rather than being replaced.
    function usableState(state) {
        return state === undefined || state === null || (typeof state === "object" && !Array.isArray(state));
    }
    galleryResults?.addEventListener("click", event => {
        if (event.defaultPrevented || event.button !== 0)
            return;
        // Keyboard activation reports detail 0; a pointer click reports its click count.
        if (event.detail !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
        if (!navigation?.updateCurrentEntry || !navigation.currentEntry)
            return;
        const card = event.target instanceof Element ? event.target.closest("a.gallery-card") : null;
        if (!card || !galleryResults.contains(card))
            return;
        const href = card.getAttribute("href");
        if (!href)
            return;
        let state;
        try {
            state = navigation.currentEntry.getState();
        }
        catch {
            return;
        }
        if (!usableState(state))
            return;
        try {
            navigation.updateCurrentEntry({ state: { ...state, [FOCUS_KEY]: href } });
        }
        catch {
            // A locked or uncloneable entry keeps the reader's ordinary link navigation.
        }
    });
    function restoreCardFocus(event) {
        const entry = navigation?.currentEntry;
        if (!galleryResults || !entry?.getState)
            return;
        if (!event.persisted && performance.getEntriesByType("navigation")[0]?.type !== "back_forward")
            return;
        let href;
        try {
            const state = entry.getState();
            if (!usableState(state) || !state)
                return;
            const { [FOCUS_KEY]: marker, ...remainingState } = state;
            if (typeof marker !== "string")
                return;
            href = marker;
            // This return consumes the marker so a later pointer visit cannot reuse it.
            navigation.updateCurrentEntry({ state: remainingState });
        }
        catch {
            return;
        }
        const active = document.activeElement;
        const fragmentFocus = location.hash === "#gallery-results" && active === document.getElementById("gallery-results");
        if (active && active !== document.body && active !== document.documentElement && !fragmentFocus)
            return;
        for (const card of galleryResults.querySelectorAll("a.gallery-card")) {
            if (card.getAttribute("href") === href) {
                card.focus({ preventScroll: true });
                return;
            }
        }
    }
    // Let the browser restore focus to the results fragment before returning to the card.
    window.addEventListener("pageshow", event => requestAnimationFrame(() => restoreCardFocus(event)));
})();
// Keep both images on a single plane with their original aspect ratios.
// The fragment selects from the visible catalogue. It never supplies URLs.
(() => {
    const panel = document.querySelector("#art-compare");
    if (!panel)
        return;
    const [left, right] = panel.querySelectorAll("select");
    const images = [...panel.querySelectorAll("img")];
    const links = [...panel.querySelectorAll("a")];
    const slider = panel.querySelector("input");
    const status = panel.querySelector("[role=status]");
    const stage = panel.querySelector(".art-split");
    const reveal = () => stage.style.setProperty("--reveal", slider.value + "%");
    slider.addEventListener("input", reveal);
    let generation = 0;
    function displayPair() {
        const id = ++generation;
        const pair = [left, right];
        slider.value = "50";
        reveal();
        stage.style.visibility = "hidden";
        slider.disabled = true;
        status.textContent = "Loading the two published images…";
        pair.forEach((select, index) => {
            const path = "/p/" + encodeURIComponent(select.value);
            const title = select.selectedOptions[0].text;
            images[index].alt = title;
            images[index].src = path + "/media";
            links[index].href = path + "?back=" + encodeURIComponent(location.pathname + location.search);
            links[index].textContent = (index ? "Right · " : "Left · ") + title;
        });
        Promise.all(images.map(image => image.decode())).then(() => {
            if (id !== generation)
                return;
            slider.disabled = false;
            stage.style.visibility = "visible";
            status.textContent = "Move the slider to inspect each image. Both keep their original proportions.";
        }, () => {
            if (id === generation)
                status.textContent = "An image couldn’t load. Choose another pair or open its page.";
        });
    }
    right.selectedIndex = 1;
    for (const [selected, other] of [[left, right], [right, left]]) {
        selected.addEventListener("change", () => {
            if (selected.value === other.value)
                other.selectedIndex = selected.selectedIndex ? 0 : 1;
            displayPair();
            try {
                history.replaceState(history.state, "", "#compare=" + left.value + "," + right.value);
            }
            catch { /* comparison still works when history is unavailable */ }
        });
    }
    panel.hidden = false;
    panel.addEventListener("toggle", () => { if (panel.open)
        displayPair(); });
    const match = /^#compare=([\w-]+),([\w-]+)$/.exec(location.hash);
    if (match && match[1] !== match[2] && match.slice(1).every(slug => [...left.options].some(item => item.value === slug))) {
        left.value = match[1];
        right.value = match[2];
        panel.open = true;
        panel.scrollIntoView({ block: "start" });
    }
})();
