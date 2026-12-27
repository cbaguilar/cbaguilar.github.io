export function createCollisionWorld(blockers) {
    const bounds = blockers.map((blocker) => ({
        minX: blocker.position.x - blocker.size.width / 2,
        maxX: blocker.position.x + blocker.size.width / 2,
        minZ: blocker.position.z - blocker.size.depth / 2,
        maxZ: blocker.position.z + blocker.size.depth / 2,
        minY: blocker.position.y ?? 0,
        maxY: (blocker.position.y ?? 0) + (blocker.size.height ?? Number.POSITIVE_INFINITY),
    }));

    return {
        raycast(origin, direction, maxDistance = Number.POSITIVE_INFINITY) {
            let best = null;
            for (const bound of bounds) {
                const distance = rayIntersectsBox(origin, direction, bound, maxDistance);
                if (distance !== null && (!best || distance < best.distance)) {
                    best = { distance };
                }
            }
            if (best) {
                best.point = origin.add(direction.scale(best.distance));
            }
            return best;
        },
        resolveCircleMovement(position, previousPosition, radius, { bottomY = 0, height = 2 } = {}) {
            const resolved = previousPosition.clone();
            const distance = Math.hypot(position.x - previousPosition.x, position.z - previousPosition.z);
            const steps = Math.max(1, Math.ceil(distance / Math.max(radius * 0.4, 0.12)));
            const candidate = new BABYLON.Vector3();

            for (let stepIndex = 1; stepIndex <= steps; stepIndex += 1) {
                BABYLON.Vector3.LerpToRef(previousPosition, position, stepIndex / steps, candidate);
                for (const bound of bounds) {
                    if (bottomY + height <= bound.minY || bottomY >= bound.maxY) continue;
                    if (!circleIntersectsBox(candidate, radius, bound)) continue;

                    const slideX = new BABYLON.Vector3(candidate.x, 0, resolved.z);
                    const slideZ = new BABYLON.Vector3(resolved.x, 0, candidate.z);
                    if (!circleIntersectsBox(slideX, radius, bound)) candidate.z = resolved.z;
                    else if (!circleIntersectsBox(slideZ, radius, bound)) candidate.x = resolved.x;
                    else {
                        const push = getSmallestPush(candidate, radius, bound);
                        candidate.x += push.x;
                        candidate.z += push.z;
                    }
                }
                resolved.x = candidate.x;
                resolved.z = candidate.z;
            }

            return resolved;
        },
    };
}

function rayIntersectsBox(origin, direction, bound, maxDistance) {
    let tMin = 0;
    let tMax = maxDistance;
    const axes = [
        [origin.x, direction.x, bound.minX, bound.maxX],
        [origin.y, direction.y, bound.minY, bound.maxY],
        [origin.z, direction.z, bound.minZ, bound.maxZ],
    ];
    for (const [originValue, directionValue, min, max] of axes) {
        if (Math.abs(directionValue) < 0.000001) {
            if (originValue < min || originValue > max) {
                return null;
            }
            continue;
        }
        let t1 = (min - originValue) / directionValue;
        let t2 = (max - originValue) / directionValue;
        if (t1 > t2) {
            const swap = t1;
            t1 = t2;
            t2 = swap;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) {
            return null;
        }
    }
    return tMin >= 0 && tMin <= maxDistance ? tMin : null;
}

function circleIntersectsBox(position, radius, bound) {
    const closestX = clamp(position.x, bound.minX, bound.maxX);
    const closestZ = clamp(position.z, bound.minZ, bound.maxZ);
    const distanceX = position.x - closestX;
    const distanceZ = position.z - closestZ;

    return distanceX * distanceX + distanceZ * distanceZ < radius * radius;
}

function getSmallestPush(position, radius, bound) {
    const leftPush = bound.minX - (position.x + radius);
    const rightPush = bound.maxX - (position.x - radius);
    const bottomPush = bound.minZ - (position.z + radius);
    const topPush = bound.maxZ - (position.z - radius);

    const pushes = [
        { x: leftPush, z: 0, amount: Math.abs(leftPush) },
        { x: rightPush, z: 0, amount: Math.abs(rightPush) },
        { x: 0, z: bottomPush, amount: Math.abs(bottomPush) },
        { x: 0, z: topPush, amount: Math.abs(topPush) },
    ];

    pushes.sort((a, b) => a.amount - b.amount);
    return pushes[0];
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}
