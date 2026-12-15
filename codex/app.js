const plants = [
    {
        id: "tlatlanquaye",
        name: "Tlatlanquaye",
        kind: "Flowering",
        category: "flower",
        subtitle: "Petaled form staged as a conjectural medicinal blossom.",
        description: "A luminous folio flower placed near the top margin to suggest a chapter-opening specimen with ceremonial and curative significance.",
        note: "The identifiers here are intentionally framed as candidates rather than claims. This prototype treats modern taxonomy as interpretive metadata layered over the codex, not as a replacement for the Nahua naming system.",
        candidates: [
            { label: "Dahlia", note: "Wikipedia search for a likely ornamental / medicinal flowering candidate", url: "https://en.wikipedia.org/wiki/Special:Search?search=Dahlia" },
            { label: "Tagetes", note: "Search for marigold-like correspondences in Mesoamerican medicinal traditions", url: "https://en.wikipedia.org/wiki/Special:Search?search=Tagetes" }
        ],
        related: ["xiuhamolli", "coyoxihuitl"]
    },
    {
        id: "xiuhamolli",
        name: "Xiuhamolli",
        kind: "Herb / Remedy",
        category: "herb",
        subtitle: "Soap-plant style branching form with splayed leaves.",
        description: "This node reads as a practical household or medicinal plant, with a tri-branch structure that feels less ornamental and more procedural.",
        note: "A later scan-based version could animate gloss lines or ingredient paths from this plant out into a remedy graph, making uses and substitutions visible.",
        candidates: [
            { label: "Soap plant", note: "Search toward cleansing or saponin-associated identifications", url: "https://en.wikipedia.org/wiki/Special:Search?search=soap+plant" },
            { label: "Agave", note: "Search toward fibrous or cleansing-use candidates", url: "https://en.wikipedia.org/wiki/Special:Search?search=Agave" }
        ],
        related: ["tlatlanquaye", "ecapatli"]
    },
    {
        id: "coyoxihuitl",
        name: "Coyo-xihuitl",
        kind: "Herb / Remedy",
        category: "herb",
        subtitle: "Large central specimen with multiple directional leaves.",
        description: "Placed at the center of the folio, this plant anchors the page as the primary interactive specimen and suggests a nexus between image, naming, and use.",
        note: "This is the best candidate for the first scan overlay because its geometry is broad enough to test polygon hotspots, hover states, and zoom-target transitions.",
        candidates: [
            { label: "Asteraceae candidate", note: "Search for broad medicinal composites", url: "https://en.wikipedia.org/wiki/Special:Search?search=Asteraceae+medicinal+Mexico" },
            { label: "Chenopodium candidate", note: "Search for herbaceous edible / medicinal correspondences", url: "https://en.wikipedia.org/wiki/Special:Search?search=Chenopodium+Mexico" }
        ],
        related: ["tlatlanquaye", "ayauhquahuitl", "xiuhpatli"]
    },
    {
        id: "ayauhquahuitl",
        name: "Ayauh-quahuitl",
        kind: "Wood / Bark",
        category: "tree",
        subtitle: "Upright columnar figure suggesting bark, trunk, or reed-body emphasis.",
        description: "This more vertical plant silhouette breaks the page rhythm and hints at a tree or woody medicinal substance rather than a purely leaf-based remedy.",
        note: "For a WebGL scan version, this would work well with a vertical reveal animation that lifts bark texture from the page as if opening a hidden layer.",
        candidates: [
            { label: "Tree bark remedy", note: "Search toward woody medicinal correspondences", url: "https://en.wikipedia.org/wiki/Special:Search?search=tree+bark+medicinal+Mesoamerica" },
            { label: "Salix candidate", note: "Search toward analgesic bark traditions", url: "https://en.wikipedia.org/wiki/Special:Search?search=Salix" }
        ],
        related: ["coyoxihuitl", "xiuhpatli"]
    },
    {
        id: "xiuhpatli",
        name: "Xiuh-patli",
        kind: "Herb / Remedy",
        category: "herb",
        subtitle: "Radiating medicinal form with directional leaf clusters.",
        description: "The composition suggests movement and dispersal, making it a strong visual candidate for treatments involving infusion, washing, or circulation through the body.",
        note: "The panel can later expand with chapter citations, transliterations, and alternate scholarly identifications once a stable plant dataset is in place.",
        candidates: [
            { label: "Artemisia", note: "Search toward bitter aromatic medicinal herbs", url: "https://en.wikipedia.org/wiki/Special:Search?search=Artemisia" },
            { label: "Iresine", note: "Search toward known Mesoamerican medicinal herbs", url: "https://en.wikipedia.org/wiki/Special:Search?search=Iresine" }
        ],
        related: ["coyoxihuitl", "ayauhquahuitl", "ecapatli"]
    },
    {
        id: "ecapatli",
        name: "Eca-patli",
        kind: "Herb / Remedy",
        category: "herb",
        subtitle: "Wind-remedy style starburst positioned near the lower folio edge.",
        description: "A smaller but more concentrated specimen that reads as a targeted preparation rather than a broad folio emblem.",
        note: "Because this plant sits near the bottom edge, it is useful for testing how the interface behaves when the side drawer changes while the selected hotspot is visually distant.",
        candidates: [
            { label: "Aromatic herb", note: "Search toward plants associated with air, scent, or respiratory use", url: "https://en.wikipedia.org/wiki/Special:Search?search=aromatic+medicinal+herb+Mexico" },
            { label: "Mentha", note: "Search toward cooling or breath-related modern analogues", url: "https://en.wikipedia.org/wiki/Special:Search?search=Mentha" }
        ],
        related: ["xiuhamolli", "xiuhpatli"]
    }
];

const plantsById = new Map(plants.map((plant) => [plant.id, plant]));
const nodes = Array.from(document.querySelectorAll(".plant-node"));
const chips = Array.from(document.querySelectorAll(".chip"));
const stage = document.getElementById("folio-stage");

const kindEl = document.getElementById("detail-kind");
const nameEl = document.getElementById("detail-name");
const subtitleEl = document.getElementById("detail-subtitle");
const descriptionEl = document.getElementById("detail-description");
const noteEl = document.getElementById("detail-note");
const candidateListEl = document.getElementById("candidate-list");
const relatedTagsEl = document.getElementById("related-tags");

let activePlantId = "coyoxihuitl";
let activeFilter = "all";

function renderPlant(plantId) {
    const plant = plantsById.get(plantId);
    if (!plant) {
        return;
    }

    activePlantId = plant.id;
    kindEl.textContent = plant.kind;
    nameEl.textContent = plant.name;
    subtitleEl.textContent = plant.subtitle;
    descriptionEl.textContent = plant.description;
    noteEl.textContent = plant.note;

    candidateListEl.innerHTML = "";
    plant.candidates.forEach((candidate) => {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = candidate.url;
        link.target = "_blank";
        link.rel = "noreferrer";

        const title = document.createElement("strong");
        title.textContent = candidate.label;
        const note = document.createElement("span");
        note.textContent = candidate.note;

        link.append(title, note);
        item.append(link);
        candidateListEl.append(item);
    });

    relatedTagsEl.innerHTML = "";
    plant.related.forEach((relatedId) => {
        const relatedPlant = plantsById.get(relatedId);
        if (!relatedPlant) {
            return;
        }
        const button = document.createElement("button");
        button.type = "button";
        button.className = "related-tag";
        button.textContent = relatedPlant.name;
        button.addEventListener("click", () => renderPlant(relatedId));
        relatedTagsEl.append(button);
    });

    nodes.forEach((node) => {
        node.classList.toggle("is-active", node.dataset.plantId === plant.id);
    });
}

function applyFilter(filter) {
    activeFilter = filter;
    chips.forEach((chip) => {
        chip.classList.toggle("is-active", chip.dataset.filter === filter);
    });

    nodes.forEach((node) => {
        const plant = plantsById.get(node.dataset.plantId);
        const hidden = filter !== "all" && plant.category !== filter;
        node.dataset.hidden = hidden ? "true" : "false";
    });

    const activePlant = plantsById.get(activePlantId);
    if (filter !== "all" && activePlant.category !== filter) {
        const fallback = plants.find((plant) => plant.category === filter);
        if (fallback) {
            renderPlant(fallback.id);
        }
    }
}

nodes.forEach((node) => {
    const activate = () => renderPlant(node.dataset.plantId);
    node.addEventListener("click", activate);
    node.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
        }
    });
});

chips.forEach((chip) => {
    chip.addEventListener("click", () => applyFilter(chip.dataset.filter));
});

stage.addEventListener("pointermove", (event) => {
    const rect = stage.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    const y = ((event.clientY - rect.top) / rect.height) * 100;
    stage.style.setProperty("--spot-x", `${x}%`);
    stage.style.setProperty("--spot-y", `${y}%`);
});

renderPlant(activePlantId);
