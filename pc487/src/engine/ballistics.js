const TERRAIN_SAMPLE_STEP = 0.4;

export function raycastWorld(scene, collisionWorld, terrain, origin, direction, maxDistance) {
    const length = Math.hypot(direction.x, direction.y, direction.z) || 1;
    const dir = direction.scale(1 / length);
    let best = null;

    const boxHit = collisionWorld?.raycast?.(origin, dir, maxDistance);
    if (boxHit) {
        best = { distance: boxHit.distance, point: boxHit.point };
    }

    const limit = Math.min(maxDistance, best?.distance ?? maxDistance);
    if (limit <= 0.05) {
        return best;
    }

    const heightAt = terrain?.getHeightAt
        ? (x, z) => terrain.getHeightAt(x, z)
        : (x, z) => 0;
    const diffAt = (t) => origin.y + dir.y * t - heightAt(origin.x + dir.x * t, origin.z + dir.z * t);

    let previousT = 0.05;
    let previousDiff = diffAt(previousT);
    if (previousDiff <= 0) {
        const point = origin.add(dir.scale(previousT));
        if (!best || previousT < best.distance) {
            best = { distance: previousT, point };
        }
        return best;
    }

    const step = Math.max(0.2, Math.min(TERRAIN_SAMPLE_STEP, limit / 90));
    for (let t = previousT + step; t <= limit; t += step) {
        const diff = diffAt(t);
        if (diff <= 0) {
            let lo = previousT;
            let hi = t;
            for (let i = 0; i < 7; i += 1) {
                const mid = (lo + hi) / 2;
                if (diffAt(mid) <= 0) hi = mid;
                else lo = mid;
            }
            const hitT = hi;
            const point = origin.add(dir.scale(hitT));
            if (!best || hitT < best.distance) {
                best = { distance: hitT, point };
            }
            return best;
        }
        previousT = t;
        previousDiff = diff;
    }

    return best;
}

export function spawnBulletImpact(scene, point, color = [1, 0.78, 0.36]) {
    if (!scene || !point) {
        return;
    }
    const material = new BABYLON.StandardMaterial("bulletImpactMaterial", scene);
    material.emissiveColor = new BABYLON.Color3(color[0], color[1], color[2]);
    material.diffuseColor = material.emissiveColor;
    const spark = BABYLON.MeshBuilder.CreateSphere("bulletImpactSpark", { diameter: 0.22, segments: 6 }, scene);
    spark.position.copyFrom(point);
    spark.material = material;
    spark.isPickable = false;
    const startTime = performance.now();
    const observer = scene.onBeforeRenderObservable.add(() => {
        const progress = (performance.now() - startTime) / 170;
        spark.scaling.setAll(0.6 + progress * 1.6);
        spark.visibility = Math.max(0, 1 - progress);
        if (progress >= 1) {
            scene.onBeforeRenderObservable.remove(observer);
            spark.dispose();
            material.dispose();
        }
    });
}
