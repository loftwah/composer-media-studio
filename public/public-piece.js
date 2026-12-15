// Generated from src/browser/public-piece.ts; edit that source.
"use strict";
// Authored here; public/public-piece.js is emitted by scripts/launcher-assets.mjs.
(() => {
    const piece = document.querySelector("[data-public-piece]");
    const status = piece?.querySelector("[data-copy-status]");
    let latestCopy = 0;
    async function copyText(value, field, copiedMessage, manualMessage) {
        if (!status)
            return;
        const attempt = ++latestCopy;
        if (field instanceof HTMLInputElement)
            field.value = value;
        if (linkField)
            linkField.hidden = true;
        if (postField)
            postField.hidden = true;
        try {
            await navigator.clipboard.writeText(value);
            if (attempt === latestCopy)
                status.textContent = copiedMessage;
        }
        catch {
            if (attempt !== latestCopy)
                return;
            field.hidden = false;
            field.focus();
            field.select();
            status.textContent = manualMessage;
        }
    }
    const linkButton = piece?.querySelector("[data-copy-link]");
    const linkField = piece?.querySelector("[data-copy-field]");
    const copyUrl = linkButton?.dataset.copyUrl;
    if (linkButton && status && linkField && copyUrl) {
        linkButton.hidden = false;
        linkButton.addEventListener("click", () => copyText(copyUrl, linkField, "Link copied.", "Copy the selected link."));
    }
    const video = piece?.querySelector("figure video");
    const momentButton = piece?.querySelector("[data-copy-moment]");
    const momentStatus = piece?.querySelector("[data-moment-status]");
    const clipLink = piece?.querySelector("[data-clip-video]");
    const clipHref = clipLink?.getAttribute("href");
    if (video && momentButton && momentStatus && linkField && copyUrl) {
        const timeLabel = (time) => {
            const hundredths = Math.round(time * 100);
            const minutes = Math.floor(hundredths / 6_000);
            const seconds = ((hundredths % 6_000) / 100).toFixed(2).padStart(5, "0");
            return `${minutes}:${seconds}`;
        };
        const timeInFilm = (time) => Number.isFinite(time) && time >= 0 &&
            Number.isFinite(video.duration) && time < video.duration;
        let pendingMoment = null;
        const showMomentStatus = (message) => {
            momentStatus.hidden = !message;
            momentStatus.textContent = message;
        };
        const seekToLink = () => {
            const hash = location.hash;
            const match = /^#t=(\d{1,6}(?:\.\d{1,2})?)$/.exec(hash);
            const requested = match?.[0] === hash ? Number(match[1]) : null;
            pendingMoment = null;
            if (clipLink && clipHref) {
                clipLink.href = clipHref;
                clipLink.textContent = "Clip this video";
            }
            showMomentStatus("");
            if (requested === null || video.readyState < video.HAVE_METADATA)
                return;
            if (!timeInFilm(requested)) {
                showMomentStatus("The linked moment is outside this film.");
                return;
            }
            video.pause();
            if (Math.abs(video.currentTime - requested) >= 0.005) {
                pendingMoment = requested;
                video.currentTime = requested;
            }
            showMomentStatus(`Linked moment at ${timeLabel(requested)}.`);
            if (clipLink && clipHref && requested > 0) {
                clipLink.href = `${clipHref}&t=${requested}`;
                clipLink.textContent = "Clip from linked moment";
            }
        };
        // With the poster attribute in place some players show the cover even
        // after a paused seek. Reveal the decoded frame once that seek completes.
        video.addEventListener("seeked", () => {
            if (pendingMoment === null || Math.abs(video.currentTime - pendingMoment) >= 0.025)
                return;
            pendingMoment = null;
            video.removeAttribute("poster");
        });
        const updateMomentButton = () => { momentButton.disabled = !timeInFilm(0); };
        momentButton.hidden = false;
        updateMomentButton();
        video.addEventListener("durationchange", updateMomentButton);
        video.addEventListener("loadedmetadata", seekToLink);
        video.addEventListener("error", () => { momentButton.disabled = true; });
        window.addEventListener("hashchange", seekToLink);
        seekToLink();
        momentButton.addEventListener("click", () => {
            const time = Math.min(Math.round(video.currentTime * 100), Math.ceil(video.duration * 100) - 1) / 100;
            if (!timeInFilm(time) || time > 999_999.99)
                return;
            const url = new URL(copyUrl);
            url.hash = `t=${time}`;
            void copyText(url.href, linkField, `Link to ${timeLabel(time)} copied.`, "Copy the selected moment link.");
        });
    }
    const postButton = piece?.querySelector("[data-copy-post]");
    const postField = piece?.querySelector("[data-post-field]");
    if (postButton && status && postField) {
        postButton.hidden = false;
        postButton.addEventListener("click", () => copyText(postField.value, postField, "Post text copied.", "Copy the selected post text."));
    }
    // The browser can report the previous same-tab entry on supported engines.
    // Keep the ordinary gallery link when that entry is unavailable or different.
    function galleryEntry(url) {
        if (url.origin !== location.origin || url.pathname !== "/gallery")
            return null;
        // The filter form and returned back links carry #gallery-results; other fragments stay normal links.
        if (url.hash && url.hash !== "#gallery-results")
            return null;
        const params = url.searchParams;
        if (new Set(params.keys()).size !== params.size)
            return null;
        for (const key of ["q", "project", "kind", "capability"]) {
            if (params.get(key) === "")
                params.delete(key);
        }
        if (params.get("page") === "1")
            params.delete("page");
        if (params.get("order") === "best" || (!params.has("q") && params.get("order") === "newest"))
            params.delete("order");
        params.sort();
        return params.toString();
    }
    const galleryBackLink = document.querySelector("[data-gallery-back]");
    galleryBackLink?.addEventListener("click", event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
        const navigation = window.navigation;
        if (!navigation?.canGoBack || !navigation.currentEntry)
            return;
        const previous = navigation.entries()[navigation.currentEntry.index - 1];
        if (!previous?.url)
            return;
        const expected = galleryEntry(new URL(galleryBackLink.href));
        if (expected === null || galleryEntry(new URL(previous.url)) !== expected)
            return;
        event.preventDefault();
        const result = navigation.traverseTo(previous.key);
        result.committed?.catch(() => { });
        result.finished?.catch(() => { });
    });
})();
