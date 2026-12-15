const STICK_DEADZONE = 0.18;
const TRIGGER_THRESHOLD = 0.35;

export const GAMEPAD_BUTTONS = Object.freeze({
    cross: 0,
    circle: 1,
    square: 2,
    triangle: 3,
    l1: 4,
    r1: 5,
    l2: 6,
    r2: 7,
    share: 8,
    options: 9,
    l3: 10,
    r3: 11,
    dpadUp: 12,
    dpadDown: 13,
    dpadLeft: 14,
    dpadRight: 15,
});

const state = {
    connected: false,
    id: "",
    move: { x: 0, y: 0 },
    look: { x: 0, y: 0 },
    buttons: [],
    justPressed: [],
    triggerValues: [],
};

/**
 * Polls the first connected gamepad and refreshes the cached state.
 * Call once per frame before any gameplay observers read the input.
 */
export function updateGamepad() {
    const pad = getActiveGamepad();

    if (!pad) {
        if (state.connected) {
            resetGamepadState();
        }
        return;
    }

    state.connected = true;
    state.id = pad.id;

    const [rawMoveX = 0, rawMoveY = 0, rawLookX = 0, rawLookY = 0] = pad.axes;
    const move = applyRadialDeadzone(rawMoveX, rawMoveY);
    const look = applyRadialDeadzone(rawLookX, rawLookY);
    state.move.x = move.x;
    state.move.y = -move.y;
    state.look.x = look.x;
    state.look.y = look.y;

    const buttonCount = pad.buttons.length;
    const buttons = new Array(buttonCount).fill(false);
    const justPressed = new Array(buttonCount).fill(false);
    const triggerValues = new Array(buttonCount).fill(0);

    for (let index = 0; index < buttonCount; index += 1) {
        const button = pad.buttons[index];
        const value = button?.value ?? 0;
        const pressed = Boolean(button?.pressed) || value > TRIGGER_THRESHOLD;
        buttons[index] = pressed;
        justPressed[index] = pressed && !state.buttons[index];
        triggerValues[index] = value;
    }

    state.buttons = buttons;
    state.justPressed = justPressed;
    state.triggerValues = triggerValues;
}

export function resetGamepadState() {
    state.connected = false;
    state.id = "";
    state.move.x = 0;
    state.move.y = 0;
    state.look.x = 0;
    state.look.y = 0;
    state.buttons = [];
    state.justPressed = [];
    state.triggerValues = [];
}

export function isGamepadConnected() {
    return state.connected;
}

export function getGamepadMoveInput() {
    return {
        forward: state.move.y,
        right: state.move.x,
    };
}

export function getGamepadLookInput() {
    return {
        x: state.look.x,
        y: state.look.y,
    };
}

export function isGamepadButtonDown(index) {
    return state.buttons[index] === true;
}

/** Returns true once per physical press, then clears the edge for this frame. */
export function consumeGamepadButton(index) {
    if (!state.justPressed[index]) {
        return false;
    }

    state.justPressed[index] = false;
    return true;
}

export function getGamepadTrigger(index) {
    return state.triggerValues[index] ?? 0;
}

function getActiveGamepad() {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
        return null;
    }

    for (const pad of navigator.getGamepads()) {
        if (pad?.connected) {
            return pad;
        }
    }

    return null;
}

function applyRadialDeadzone(x, y) {
    const magnitude = Math.hypot(x, y);

    if (magnitude <= STICK_DEADZONE) {
        return { x: 0, y: 0 };
    }

    const scale = (magnitude - STICK_DEADZONE) / (1 - STICK_DEADZONE) / magnitude;
    return {
        x: x * scale,
        y: y * scale,
    };
}
