import { createPc487App } from "./engine/app.js";

const canvas = document.getElementById("render-canvas");
const debugToggle = document.getElementById("debug-toggle");
const debugTeleport = document.getElementById("debug-teleport");
const debugNoclip = document.getElementById("debug-noclip");
const viewToggle = document.getElementById("view-toggle");
const playerToggle = document.getElementById("player-toggle");
const mobileView = document.getElementById("mobile-view");
const mobileTeleport = document.getElementById("mobile-teleport");


const isTouchDevice = window.matchMedia?.("(hover: none), (pointer: coarse)").matches
    || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

function requestGameFullscreen() {
    if (!isTouchDevice || document.fullscreenElement || !document.documentElement.requestFullscreen) {
        return Promise.resolve(false);
    }

    const target = document.documentElement;
    try {
        const request = target.requestFullscreen({ navigationUI: "hide" });
        if (request?.catch) {
            return request
                .then(() => true)
                .catch(() => target.requestFullscreen().then(() => true).catch(() => false));
        }
    } catch {
        try {
            target.requestFullscreen?.().catch?.(() => {});
        } catch {}
    }

    return Promise.resolve(false);
}

if (isTouchDevice) {
    // Browsers usually require a user gesture; try immediately, then on the first touch.
    requestGameFullscreen();
    const enterOnGesture = () => {
        requestGameFullscreen().then((entered) => {
            if (entered) {
                window.removeEventListener("pointerdown", enterOnGesture, true);
                window.removeEventListener("touchend", enterOnGesture, true);
            }
        });
    };
    window.addEventListener("pointerdown", enterOnGesture, { capture: true, passive: true });
    window.addEventListener("touchend", enterOnGesture, { capture: true, passive: true });
}

window.visualViewport?.addEventListener("resize", () => {
    window.dispatchEvent(new Event("resize"));
});

async function boot() {
    let havok = null;
    if (typeof HavokPhysics === "function") {
        try {
            havok = await HavokPhysics({
                locateFile: (file) => `vendor/havok/${file}`,
            });
        } catch (error) {
            console.warn("Havok failed to load; ragdolls will use the procedural fallback.", error);
        }
    }

    const app = createPc487App({ canvas, havok });
    app.start();

    if (new URLSearchParams(window.location.search).has("smoke")) {
        window.__pc487 = app;
    }

    debugToggle.addEventListener("click", async () => {
        const isVisible = await app.toggleDebugLayer();
        debugToggle.setAttribute("aria-pressed", String(isVisible));
    });

    function teleportToTruck(event) {
        event?.preventDefault();
        event?.stopPropagation();
        app.teleportToVehicle();
    }

    debugTeleport?.addEventListener("pointerdown", teleportToTruck);
    debugTeleport?.addEventListener("click", teleportToTruck);
    mobileTeleport?.addEventListener("pointerdown", teleportToTruck);
    mobileTeleport?.addEventListener("click", teleportToTruck);

    debugNoclip?.addEventListener("click", () => {
        const enabled = app.toggleNoclip();
        debugNoclip.setAttribute("aria-pressed", String(enabled));
    });

    playerToggle?.addEventListener("click", () => {
        app.cyclePlayerCharacter();
    });

    function toggleFirstPersonFromButton(event) {
        event?.preventDefault();
        event?.stopPropagation();
        app.toggleFirstPerson();
    }

    viewToggle?.addEventListener("click", toggleFirstPersonFromButton);
    mobileView?.addEventListener("click", toggleFirstPersonFromButton);

    window.addEventListener("beforeunload", () => {
        app.dispose();
    });
}

boot();
