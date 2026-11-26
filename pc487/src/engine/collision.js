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
