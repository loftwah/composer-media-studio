// Generated from src/browser/review.ts; edit that source.
"use strict";
// MIT. Private review room: token-scoped feedback and a deliberate decision.
// Every value from the API is inserted as text, never as markup.
//
// Authored here; public/review.js is emitted by scripts/launcher-assets.mjs.
const tokenMatch = location.pathname.match(/^\/r\/([A-Za-z0-9_-]{43})(?:\/media)?$/);
const token = tokenMatch?.[1] ?? "";
const feedbackForm = document.querySelector("[data-review-form]");
const decisionForm = document.querySelector("[data-review-decision]");
const feedbackList = document.querySelector("#review-feedback");
const feedbackStatus = document.querySelector("#review-feedback-status");
const decisionBanner = document.querySelector("#review-decision-banner");
const decisionNote = document.querySelector("#review-decision-note");
const decisionConfirm = document.querySelector("[data-decision-confirm]");
const decisionCopy = document.querySelector("[data-decision-copy]");
const nameKey = "studio-review-name";
let room = null;
let busy = false;
function setStatus(message, tone = "") {
    if (!feedbackStatus)
        return;
    feedbackStatus.textContent = message;
    feedbackStatus.dataset.tone = tone;
}
function timecode(ms) {
    const total = Math.max(0, Number(ms) || 0);
    const minutes = Math.floor(total / 60000);
    const seconds = Math.floor((total % 60000) / 1000);
    const milliseconds = String(total % 1000).padStart(3, "0");
    return `${minutes}:${String(seconds).padStart(2, "0")}.${milliseconds}`;
}
function rememberName(value) {
    try {
        sessionStorage.setItem(nameKey, value);
    }
    catch { /* Storage can be unavailable. */ }
}
function storedName() {
    try {
        return sessionStorage.getItem(nameKey) ?? "";
    }
    catch {
        return "";
    }
}
function prefillNames() {
    const names = [...document.querySelectorAll('input[name="reviewerName"]')];
    const name = storedName();
    if (name)
        for (const input of names)
            if (!input.value)
                input.value = name;
    for (const input of names) {
        input.addEventListener("input", () => {
            rememberName(input.value);
            for (const other of names)
                if (other !== input)
                    other.value = input.value;
        });
    }
}
function renderFeedback(items) {
    if (!feedbackList)
        return;
    feedbackList.textContent = "";
    if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "small";
        empty.textContent = "No feedback yet. Comments are bound to this exact saved version.";
        feedbackList.append(empty);
        return;
    }
    const list = document.createElement("ol");
    list.className = "review-feedback";
    list.setAttribute("aria-label", "Feedback on this saved version");
    for (const item of items) {
        const entry = document.createElement("li");
        entry.className = `review-feedback-item${item.resolvedAt ? " resolved" : ""}`;
        const head = document.createElement("div");
        head.className = "review-feedback-head";
        const author = document.createElement("strong");
        author.textContent = item.author;
        const when = document.createElement("span");
        when.className = "small";
        when.textContent = new Date(item.createdAt).toUTCString();
        head.append(author, when);
        if (item.resolvedAt) {
            const tag = document.createElement("span");
            tag.className = "review-tag";
            tag.textContent = "Resolved";
            head.append(tag);
        }
        entry.append(head);
        if (Number.isFinite(item.atMs)) {
            const seek = document.createElement("button");
            seek.type = "button";
            seek.className = "review-timecode";
            seek.dataset.reviewSeek = String(item.atMs);
            const range = Number.isFinite(item.endMs) ? `${timecode(item.atMs)}–${timecode(item.endMs)}` : timecode(item.atMs);
            seek.textContent = range;
            seek.setAttribute("aria-label", `Play from ${timecode(item.atMs)}`);
            entry.append(seek);
            if (item.region) {
                seek.dataset.x = String(item.region.x);
                seek.dataset.y = String(item.region.y);
                seek.setAttribute("aria-label", `Show point at ${timecode(item.atMs)}`);
            }
        }
        if (item.region) {
            const point = document.createElement("span");
            point.className = "review-point";
            point.textContent = `Point ${Math.round(Number(item.region.x) * 100)}% across, ${Math.round(Number(item.region.y) * 100)}% down`;
            entry.append(point);
        }
        const body = document.createElement("p");
        body.className = "review-feedback-body";
        body.textContent = item.body;
        entry.append(body);
        list.append(entry);
    }
    feedbackList.append(list);
}
function renderDecision(next) {
    if (!decisionBanner)
        return;
    decisionBanner.textContent = "";
    const p = document.createElement("p");
    p.className = "review-verdict";
    const strong = document.createElement("strong");
    if (next.decision === "approved") {
        p.classList.add("approved");
        strong.textContent = "Reviewer approved this saved version.";
        p.append(strong, document.createTextNode(" Approval here is feedback only. It does not publish, schedule, spend or change project permissions."));
    }
    else if (next.decision === "changes_requested") {
        p.classList.add("changes");
        strong.textContent = "Changes requested.";
        p.append(strong, document.createTextNode(" This decision applies to this saved version only. A new render starts a new review."));
    }
    else {
        p.classList.add("waiting");
        strong.textContent = "Awaiting review.";
        p.append(strong, document.createTextNode(" Leave specific feedback or record a decision for this saved version."));
    }
    decisionBanner.append(p);
    if (decisionNote) {
        decisionNote.textContent = next.decisionNote ? `Decision note: ${next.decisionNote}` : "";
    }
}
function render(next) {
    room = next;
    renderFeedback(next.feedback ?? []);
    renderDecision(next);
    const open = next.canComment === true;
    if (feedbackForm)
        feedbackForm.hidden = !open;
    if (decisionForm)
        decisionForm.hidden = !open;
    if (!open)
        setStatus("This review link is no longer open. No further feedback can be submitted.", "warn");
}
async function readRoom() {
    const response = await fetch(`/api/review/${encodeURIComponent(token)}`, {
        credentials: "omit",
        cache: "no-store",
        headers: { accept: "application/json" },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok)
        throw new Error(payload?.error?.message ?? "This review link is no longer available.");
    return payload.room;
}
async function post(path, body) {
    if (busy)
        throw new Error("A submission is already in progress.");
    busy = true;
    try {
        const response = await fetch(`/api/review/${encodeURIComponent(token)}${path}`, {
            method: "POST",
            credentials: "omit",
            cache: "no-store",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify(body),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok)
            throw new Error(payload?.error?.message ?? "That could not be saved.");
        return payload;
    }
    finally {
        busy = false;
    }
}
// Decode from the same private, version-pinned media URL. The preview player
// stays on its own clock until the reviewer explicitly chooses a frame.
function bindReviewFrames(video, form) {
    const panel = document.querySelector("[data-scan]");
    if (!panel)
        return;
    const frames = panel.querySelector("[data-frames]");
    const status = panel.querySelector("[role=status]");
    const buttons = [...panel.querySelectorAll("[data-count]")];
    const cancel = panel.querySelector("[data-cancel-scan]");
    let running = null;
    const stop = () => running?.abort();
    cancel.addEventListener("click", stop);
    panel.addEventListener("toggle", () => { if (!panel.open)
        stop(); });
    window.addEventListener("pagehide", stop);
    for (const button of buttons)
        button.addEventListener("click", async () => {
            if (running)
                return;
            if (!Number.isFinite(video.duration) || !video.videoWidth) {
                status.textContent = "Load the film in the player first.";
                return;
            }
            video.pause();
            const count = Number(button.dataset.count);
            const span = count === 4 ? video.duration : Math.min(2, video.duration);
            const start = Math.max(0, Math.min(video.duration - span, video.currentTime - span / 2));
            const reader = document.createElement("video");
            reader.muted = true;
            reader.playsInline = true;
            const job = new AbortController();
            running = job;
            buttons.forEach(item => item.disabled = true);
            cancel.hidden = false;
            const wait = (event) => new Promise((resolve, reject) => {
                const timeout = setTimeout(fail, 12000);
                function cleanup() {
                    clearTimeout(timeout);
                    reader.removeEventListener(event, done);
                    reader.removeEventListener("error", fail);
                    job.signal.removeEventListener("abort", fail);
                }
                function done() { cleanup(); resolve(); }
                function fail() { cleanup(); reject(); }
                reader.addEventListener(event, done);
                reader.addEventListener("error", fail);
                job.signal.addEventListener("abort", fail);
            });
            try {
                const group = document.createDocumentFragment();
                status.textContent = "Reading the saved film…";
                reader.src = video.src;
                await wait("loadedmetadata");
                for (let i = 0; i < count; i++) {
                    const ms = Math.floor((start + span * (i + .5) / count) * 1000);
                    status.textContent = `Reading frame ${i + 1} of ${count}…`;
                    reader.currentTime = ms / 1000;
                    await wait("seeked");
                    const canvas = document.createElement("canvas");
                    const scale = 360 / Math.max(reader.videoWidth, reader.videoHeight);
                    canvas.width = Math.max(1, Math.round(reader.videoWidth * scale));
                    canvas.height = Math.max(1, Math.round(reader.videoHeight * scale));
                    canvas.getContext("2d").drawImage(reader, 0, 0, canvas.width, canvas.height);
                    const pick = document.createElement("button");
                    pick.type = "button";
                    pick.className = "secondary";
                    pick.append(canvas, timecode(ms));
                    pick.addEventListener("click", () => {
                        document.querySelector("[data-clear-pin]")?.click();
                        video.pause();
                        video.currentTime = ms / 1000;
                        form.elements.atSeconds.value = (ms / 1000).toFixed(3);
                        form.elements.endSeconds.value = "";
                        frames.querySelector("[aria-current]")?.removeAttribute("aria-current");
                        pick.setAttribute("aria-current", "true");
                        status.textContent = `Note time set to ${timecode(ms)}.`;
                        video.scrollIntoView({ block: "nearest" });
                    });
                    group.append(pick);
                }
                frames.replaceChildren(group);
                status.textContent = "Select a frame to pause there and replace the time and point on your draft note.";
            }
            catch {
                status.textContent = job.signal.aborted ? "Frame scan cancelled." : "Couldn’t read these frames. Check playback and try again.";
            }
            finally {
                reader.removeAttribute("src");
                reader.load();
                buttons.forEach(item => item.disabled = false);
                cancel.hidden = true;
                running = null;
            }
        });
}
function syncFeedbackAnchorInputs() {
    if (!feedbackForm)
        return;
    const name = feedbackForm.elements.reviewerName;
    if (name)
        name.addEventListener("input", () => rememberName(name.value));
    const video = document.querySelector("video[data-review-media]");
    const useCurrent = document.querySelector("[data-use-current-time]");
    if (video && useCurrent) {
        bindReviewFrames(video, feedbackForm);
        const plane = document.querySelector("[data-plane]");
        const pin = document.querySelector("[data-pin]");
        const clear = document.querySelector("[data-clear-pin]");
        const coordinates = document.querySelector("[data-coordinates]");
        const x = feedbackForm.elements.regionX, y = feedbackForm.elements.regionY;
        const start = feedbackForm.elements.atSeconds;
        const ready = () => pin.disabled = !video.videoWidth;
        video.addEventListener("loadedmetadata", ready);
        ready();
        function placing(active) {
            plane.hidden = !active;
            pin.textContent = active ? "Done placing" : "Pin a point";
            pin.setAttribute("aria-pressed", String(active));
        }
        function update() {
            const marker = document.querySelector("[data-review-marker]");
            video.onseeking = () => { if (Math.abs(video.currentTime - Number(start.value)) > 0.001)
                marker.hidden = true; };
            marker.hidden = !x.value || !y.value;
            marker.style.left = x.value + "%";
            marker.style.top = y.value + "%";
        }
        clear.addEventListener("click", () => {
            placing(false);
            clear.hidden = coordinates.hidden = true;
            x.required = y.required = false;
            x.value = y.value = "";
            update();
        });
        pin.addEventListener("click", () => {
            if (!plane.hidden)
                return placing(false);
            video.pause();
            start.value = video.currentTime.toFixed(3);
            clear.hidden = coordinates.hidden = false;
            x.required = y.required = true;
            x.value ||= "50";
            y.value ||= "50";
            placing(true);
            update();
        });
        plane.addEventListener("click", event => {
            const box = plane.getBoundingClientRect();
            x.value = String(Math.round((event.clientX - box.left) * 100 / box.width));
            y.value = String(Math.round((event.clientY - box.top) * 100 / box.height));
            placing(false);
            update();
            setStatus(`Point set at ${x.value}% across, ${y.value}% down.`);
        });
        for (const input of [x, y])
            input.addEventListener("input", update);
        video.addEventListener("play", () => {
            placing(false);
            document.querySelector("[data-review-marker]").hidden = true;
        });
        useCurrent.addEventListener("click", () => {
            const atMs = Math.round(Math.max(0, video.currentTime) * 1000);
            feedbackForm.elements.atSeconds.value = (atMs / 1000).toFixed(3);
            setStatus(`Timecode set to ${timecode(atMs)}.`);
        });
    }
    const frame = document.querySelector("[data-review-image]");
    const marker = document.querySelector("[data-review-marker]");
    const image = document.querySelector("[data-review-image-target]");
    if (frame && marker) {
        frame.addEventListener("click", (event) => {
            const target = event.target;
            const targetImage = target.closest("img");
            if (!targetImage)
                return;
            const rect = targetImage.getBoundingClientRect();
            const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
            const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
            if (feedbackForm.elements.regionX)
                feedbackForm.elements.regionX.value = String(Math.round(x * 100));
            if (feedbackForm.elements.regionY)
                feedbackForm.elements.regionY.value = String(Math.round(y * 100));
            marker.hidden = false;
            marker.style.left = `${x * 100}%`;
            marker.style.top = `${y * 100}%`;
            setStatus(`Point set to ${Math.round(x * 100)}% across, ${Math.round(y * 100)}% down.`);
        });
    }
    if (image)
        image.alt = image.alt || "Saved version under review";
}
document.addEventListener("click", (event) => {
    const target = event.target;
    const seek = target.closest("[data-review-seek]");
    if (seek) {
        const video = document.querySelector("video[data-review-media]");
        if (!video)
            return;
        video.currentTime = Number(seek.dataset.reviewSeek) / 1000;
        const marker = document.querySelector("[data-review-marker]");
        marker.hidden = !seek.dataset.x;
        if (seek.dataset.x) {
            video.pause();
            document.querySelector("[data-plane]").hidden = true;
            const pin = document.querySelector("[data-pin]");
            pin.textContent = "Pin a point";
            pin.setAttribute("aria-pressed", "false");
            marker.style.left = Number(seek.dataset.x) * 100 + "%";
            marker.style.top = Number(seek.dataset.y) * 100 + "%";
            const at = Number(seek.dataset.reviewSeek) / 1000;
            video.onseeking = () => { if (Math.abs(video.currentTime - at) > 0.001)
                marker.hidden = true; };
        }
        else
            video.play().catch(() => { });
        video.focus({ preventScroll: false });
    }
    const choice = target.closest("[data-decision-choice]");
    if (choice && decisionForm) {
        const decision = choice.dataset.decisionChoice;
        const label = decision === "approved" ? "approval" : "a change request";
        decisionForm.elements.decision.value = decision;
        if (decisionCopy)
            decisionCopy.textContent = `Record ${label} for “${room?.version?.label ?? "this saved version"}”? This is feedback for this exact version only.`;
        if (decisionConfirm)
            decisionConfirm.hidden = false;
        if (decisionCopy)
            decisionCopy.scrollIntoView({ block: "nearest" });
    }
    const cancel = target.closest("[data-decision-cancel]");
    if (cancel && decisionForm) {
        decisionForm.elements.decision.value = "";
        if (decisionConfirm)
            decisionConfirm.hidden = true;
        if (decisionCopy)
            decisionCopy.textContent = "";
    }
});
if (feedbackForm) {
    feedbackForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = new FormData(feedbackForm);
        const payload = {
            reviewerName: String(data.get("reviewerName") ?? ""),
            body: String(data.get("body") ?? ""),
        };
        if (feedbackForm.elements.atSeconds) {
            const seconds = data.get("atSeconds");
            const end = data.get("endSeconds");
            if (seconds !== "" && seconds !== null)
                payload.atMs = Math.round(Number(seconds) * 1000);
            if (end !== "" && end !== null)
                payload.endMs = Math.round(Number(end) * 1000);
        }
        {
            const x = data.get("regionX");
            const y = data.get("regionY");
            if (x !== "" && y !== "" && x !== null && y !== null)
                payload.region = { x: Number(x) / 100, y: Number(y) / 100 };
        }
        rememberName(payload.reviewerName);
        setStatus("Saving feedback…");
        try {
            const result = await post("/feedback", payload);
            render(result.room);
            feedbackForm.elements.body.value = "";
            document.querySelector("[data-clear-pin]")?.click();
            setStatus("Feedback saved against this exact saved version.", "ok");
        }
        catch (error) {
            setStatus(error.message, "bad");
        }
    });
}
if (decisionForm) {
    decisionForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = new FormData(decisionForm);
        const decision = String(data.get("decision") ?? "");
        if (decision !== "approved" && decision !== "changes_requested")
            return;
        const payload = {
            decision,
            reviewerName: String(data.get("reviewerName") ?? ""),
            note: String(data.get("note") ?? ""),
        };
        rememberName(payload.reviewerName);
        setStatus("Recording decision…");
        try {
            const result = await post("/decision", payload);
            render(result.room);
            if (decisionConfirm)
                decisionConfirm.hidden = true;
            decisionForm.elements.decision.value = "";
            setStatus(decision === "approved" ? "Approval recorded for this version." : "Change request recorded.", "ok");
        }
        catch (error) {
            setStatus(error.message, "bad");
        }
    });
}
prefillNames();
syncFeedbackAnchorInputs();
if (!token) {
    setStatus("This review link is not valid.", "bad");
}
else {
    readRoom()
        .then((next) => {
        render(next);
        setStatus("This private review is ready.", "ok");
    })
        .catch((error) => {
        setStatus(error.message, "bad");
    });
}
