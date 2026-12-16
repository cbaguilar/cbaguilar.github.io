let aiming = false;
let aimLocked = false;
let aimLockInfo = null;
let aimTarget = null;

export function isAiming() {
    return aiming;
}

export function setAiming(value) {
    aiming = Boolean(value);
    if (!aiming) {
        aimLocked = false;
        aimLockInfo = null;
        aimTarget = null;
    }
}

export function isAimLocked() {
    return aimLocked;
}

export function getAimLock() {
    return aimLockInfo;
}

export function setAimLock(info) {
    aimLockInfo = info ?? null;
    aimLocked = Boolean(aimLockInfo?.npc && !aimLockInfo.npc.defeated);
}

export function getAimTarget() {
    return aimTarget;
}

export function setAimTarget(point) {
    aimTarget = point ?? null;
}

export function resetAiming() {
    aiming = false;
    aimLocked = false;
    aimLockInfo = null;
    aimTarget = null;
}
