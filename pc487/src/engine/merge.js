function collectMaterialGroups(meshes) {
    const groups = new Map();
    for (const mesh of meshes) {
        if (!mesh || mesh.isDisposed?.() || !mesh.material) {
            continue;
        }
        if (typeof mesh.getTotalVertices === "function" && mesh.getTotalVertices() === 0) {
            continue;
        }
        const material = mesh.material;
        if (!groups.has(material)) {
            groups.set(material, []);
        }
        groups.get(material).push(mesh);
    }
    return groups;
}

/**
 * Merges meshes into one mesh per material, baking their current world transforms.
 * The results are unparented static meshes at the world origin.
 */
export function mergeWorldMeshesByMaterial(meshes, namePrefix = "merged") {
    const results = [];
    for (const [material, group] of collectMaterialGroups(meshes)) {
        if (group.length === 1) {
            results.push(group[0]);
            continue;
        }
        const merged = BABYLON.Mesh.MergeMeshes(group, true, true);
        if (!merged) {
            results.push(...group);
            continue;
        }
        merged.name = `${namePrefix}_${material.name ?? "material"}`;
        merged.material = material;
        merged.isPickable = false;
        merged.receiveShadows = false;
        merged.freezeWorldMatrix?.();
        results.push(merged);
    }
    return results;
}

/**
 * Merges direct children of a parent that currently sits at the identity transform.
 * The merged meshes are parented back to that node so it can still move, spin or scale them.
 */
export function mergeLocalChildrenByMaterial(parent, meshes, namePrefix = parent.name ?? "local") {
    const results = [];
    for (const [material, group] of collectMaterialGroups(meshes)) {
        if (group.length === 1) {
            results.push(group[0]);
            continue;
        }
        const merged = BABYLON.Mesh.MergeMeshes(group, true, true);
        if (!merged) {
            results.push(...group);
            continue;
        }
        merged.name = `${namePrefix}_${material.name ?? "material"}`;
        merged.material = material;
        merged.parent = parent;
        merged.isPickable = false;
        results.push(merged);
    }
    return results;
}
