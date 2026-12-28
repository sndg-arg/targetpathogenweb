/* Onboarding tours, run on the real pages.
 *
 *   main        home -> genomes -> a Pseudomonas genome -> its proteins ->
 *               one complete protein (the example /tour picks, TourStartView)
 *   filters     protein list: filters, presets, columns, scoring, own formula
 *   protein     protein page, section by section
 *   viewer      full 3D viewer
 *   metabolism  a genome's metabolic pathways
 *   blast       BLAST form
 *   upload      genome upload
 *
 * "Take the tour" opens a picker with all of them (TOUR_INFO); a link with
 * data-tp-tour-start="<name>" starts that tour, ?tour=<name> too. A tour
 * not available on this page goes through /tour?t=<name>, which lands on
 * its first page with the example.
 *
 * A step belongs to a page (the view name masterpage puts on <body
 * data-view-name>, without "tpwebapp:") and points at an element; a step
 * whose element isn't on the page is skipped, one without a target is a
 * centered card. A ghost cursor shows every click the tour makes. Options:
 *   go      Next clicks the target (or `link` inside it) and follows it
 *   fill    typed into the target; `submit` (a form) is sent on Next and
 *           the tour resumes on the reloaded page; `live` fires input events
 *           while typing; `demo` puts the old value back when leaving
 *   drawer  {open, close}: opened before the step, closed when the tour
 *           leaves it
 *   expand  a <details> to open before the step
 *   peek    {open, close?, area?, pressed?}: a menu, dialog or toggle opened
 *           for this step only; `area` is added to the highlight, `pressed`
 *           for a toggle button (aria-pressed)
 *   drag    an item the cursor picks up, moves and puts back (only shown)
 *   before  run before the step
 * The last step of a tour suggests others.
 *
 * State: sessionStorage tp-tour ({name, step, at}) while moving between
 * pages, tp-tour-example (what /tour picked); localStorage tp-tour-seen once
 * the "New here?" offer was answered, tp-tour-done (finished tours).
 */
(function () {
    "use strict";

    var STATE_KEY = "tp-tour";
    var EXAMPLE_KEY = "tp-tour-example";
    var SEEN_KEY = "tp-tour-seen";
    var DONE_KEY = "tp-tour-done";
    var PHONE = window.matchMedia("(max-width: 720px)");
    var REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)");

    var FILTERS = { open: "#open-filters-btn", close: "#close-filters-btn" };
    var COLUMNS = { open: "#open-columns-btn", close: "#close-columns-btn" };
    var SCORING = { open: "#open-formula-btn", close: "#close-formula-btn" };


    var TOUR_INFO = [
        { name: "main", title: "The basics", text: "From the home page to a protein's page.", minutes: 2 },
        { name: "filters", title: "Filters and scoring", text: "Narrow the protein list down and rank it your way.", minutes: 3 },
        { name: "protein", title: "A protein, in detail", text: "Every section of a protein's page.", minutes: 3 },
        { name: "viewer", title: "The 3D viewer", text: "Structures, pockets, colors and downloads.", minutes: 2 },
        { name: "customdata", title: "Your own data", text: "Add your own columns to a genome and score with them.", minutes: 1, needs: "data-tour-own-data" },
        { name: "metabolism", title: "Metabolism", text: "A genome's pathways and their chokepoints.", minutes: 2 },
        { name: "blast", title: "BLAST a sequence", text: "Find your sequence in our genomes.", minutes: 1 },
        { name: "upload", title: "Upload a genome", text: "Run the whole analysis on your own genome.", minutes: 1 }
    ];

    // Tours this user can take (some need a permission, flagged on <body>).
    function available() {
        return TOUR_INFO.filter(function (t) {
            return !t.needs || document.body.hasAttribute(t.needs);
        });
    }

    function call(value) {
        return typeof value === "function" ? value() : value;
    }

    function example(key) {
        var data = readJSON("sessionStorage", EXAMPLE_KEY) || {};
        return data[key] || "";
    }

    function exampleGenomeRow() {
        var slug = example("genome");
        var rows = document.querySelectorAll(".genome-row");
        for (var i = 0; i < rows.length; i++) {
            var url = rows[i].getAttribute("data-assembly-url") || "";
            if (slug && url.slice(-slug.length - 1) === "/" + slug) return rows[i];
        }
        return document.querySelector(".genome-row:not(.is-failed):not(.is-incomplete):not(.is-processing)");
    }

    // The list can be empty: a filter the reader had applied, or an example
    // protein that doesn't match their search. The step still has something to
    // point at, and the tour jumps to the example protein instead of clicking.
    function proteinRowOrList() {
        return document.querySelector("#proteins_table tbody tr.protein-row") ||
            document.querySelector("#protein-workspace");
    }

    function openProteinText() {
        return document.querySelector("#proteins_table tbody tr.protein-row")
            ? "Click the accession to see everything about it."
            : "Nothing matches the filters you had on, so we'll open our example protein straight away.";
    }

    function firstPresent(selector) {
        var nodes = document.querySelectorAll(selector);
        for (var i = 0; i < nodes.length; i++) {
            if (present(nodes[i])) return nodes[i];
        }
        return null;
    }

    function pathwayRow() {
        return firstPresent("#metabolism-pathway-list tbody tr.metabolism-pathway-row");
    }

    function inPathwayRow(selector) {
        return function () {
            var row = pathwayRow();
            return row && row.querySelector(selector);
        };
    }

    function fieldOf(id) {
        return function () {
            var input = document.getElementById(id);
            return input && input.closest(".tp-ui-field");
        };
    }

    var TOURS = {
        main: [
            { page: "index", title: "Quick tour",
              text: "We'll go from here to a protein's page so you know where things are. It takes a couple of minutes." },
            { page: "index", target: ".home-hero-actions .tp-btn--primary", title: "First, pick a genome",
              text: "Every protein here belongs to a bacterial genome. This button lists them.",
              go: true, nextLabel: "Show me" },
            { page: "genomes_list", target: "#genomes-search-input", title: "Looking for one in particular?",
              text: function () { return "Type the species, strain or accession. Let's look for " + (example("search") || "Pseudomonas") + "."; },
              fill: function () { return example("search") || "Pseudomonas"; },
              submit: "#genomes-search-form", nextLabel: "Search" },
            { page: "genomes_list", target: exampleGenomeRow, link: ".genomes-name-main a", title: "Let's open this one",
              text: "The name takes you to the genome's page. The Proteins link at the end of the row skips straight to its proteins.",
              go: true, nextLabel: "Open it" },
            { page: "assembly", target: ".genome-hero .tp-view-title", title: "This is the genome's page",
              text: "Species, strain, and what we've computed for it." },
            { page: "assembly", target: "#section-evidence", title: "What's been computed",
              text: "How many proteins have a structure, pockets, ligands or metabolic data. Hover a number to see what it counts." },
            { page: "assembly", target: "#section-targets", title: "A first shortlist",
              text: "Our quick ranking of the most promising proteins. “How is this calculated?” shows an example of the points system." },
            { page: "assembly", target: ".genome-hero-actions .tp-btn--primary", title: "Now, the proteins",
              text: "The full list is in here.", go: true, nextLabel: "Open the list" },
            { page: "protein_list", target: ".toolbar-workbench", title: "Filters, scoring and columns",
              text: "This bar is how you narrow and sort the list. There's a tour just for it." },
            { page: "protein_list", target: ".filter-tray-clear-btn", title: "First, a clean slate",
              text: "You had filters on from before. Let's clear them so the example protein shows up; your saved presets stay where they are.",
              send: true, nextLabel: "Clear them" },
            { page: "protein_list", target: "#protein-search-input", title: "Know what you're after?",
              text: "Search by accession, gene name or description. Let's look up a protein with a bit of everything.",
              fill: function () { return example("accession"); },
              submit: "#protein-search-form", nextLabel: "Search" },
            { page: "protein_list", target: proteinRowOrList, link: ".acc-col a", title: "Open a protein",
              text: openProteinText, href: function () { return example("protein"); },
              go: true, nextLabel: "Open it" },
            { page: "protein", target: ".protein-hero", title: "The protein's page",
              text: "What it is, and the key numbers. Each number jumps to the evidence that backs it." },
            { page: "protein", target: ".quick-nav", title: "Every section, one click away",
              text: "Prioritization, metabolism, 3D structure, ligands, sequence and annotations." },
            { page: "protein", target: "#section-structure", title: "3D structure",
              text: "The model you can rotate, with its predicted pockets." },
            { page: "protein", target: "#section-binders", title: "Ligands",
              text: "Compounds known or proposed for this protein, or for similar ones." },
            { page: "protein", title: "That's the basics",
              text: "Want to go deeper? Each of these is a short tour of its own." }
        ],

        filters: [
            { page: "protein_list", target: ".toolbar-workbench", title: "Filters, scoring and columns",
              text: "Three tools to get from thousands of proteins to a short list. Let's go one by one." },
            { page: "protein_list", target: "#open-filters-btn", title: "Filters",
              text: "Keep only the proteins that meet your criteria." },
            { page: "protein_list", target: "#filter-search-input", drawer: FILTERS, title: "Find a criterion",
              text: "Type what you're thinking of: human, essential, pocket, an EC number…",
              fill: "pocket", live: true, demo: true },
            { page: "protein_list", target: "#drawer-filter-catalogue .filter-group > summary", expand: "#drawer-filter-catalogue .filter-group",
              drawer: FILTERS, title: "Or browse by group",
              text: "Criteria are grouped by kind of evidence. Open a group to see what's in it." },
            { page: "protein_list", target: "#drawer-filter-catalogue .filter-group [data-filter-param]",
              expand: "#drawer-filter-catalogue .filter-group", drawer: FILTERS, title: "Pick a value",
              text: "Choose a value or set a range. Nothing changes yet: it waits for you to apply." },
            { page: "protein_list", target: "#filters-apply-btn", drawer: FILTERS, title: "Apply",
              text: "Applies everything you picked at once. Criteria add up: a protein has to meet all of them." },
            { page: "protein_list", target: "#filter-preset-save-form", drawer: FILTERS, title: "Save it for later",
              text: "Give a set of filters a name and get it back in one click." },
            { page: "protein_list", target: ".drawer-advanced-link", drawer: FILTERS, title: "Need an OR?",
              text: "The advanced page lets you combine criteria with OR instead of AND." },
            { page: "protein_list", target: "#open-presets-btn", title: "Your saved presets",
              text: "Presets you saved show up here." },
            { page: "protein_list", target: ".filter-tray", title: "What's applied",
              text: "The filters in use. Remove one with its ×, or copy a link to share this exact view." },
            { page: "protein_list", target: "#open-columns-btn", title: "Columns",
              text: "Choose which data the table shows." },
            { page: "protein_list", target: "#columns-visible-list", drawer: COLUMNS,
              drag: "#columns-visible-list [data-column-row]", title: "Drag to reorder",
              text: "Drag a column to move it, or hide it with the eye. More columns are listed below." },
            { page: "protein_list", target: ".tp-view-export-link", title: "Take it with you",
              text: "Download the current view as Excel, or a report you can save as PDF." },
            { page: "protein_list", target: "#open-formula-btn", title: "Scoring",
              text: "Sort the list by a score that combines several kinds of evidence." },
            { page: "protein_list", target: ".scoring-formula-list", drawer: SCORING, title: "Pick a formula",
              text: "Each one weighs the evidence differently. The formula is right there, so nothing is hidden." },
            { page: "protein_list", target: ".scoring-mydata", drawer: SCORING, title: "Make your own",
              text: "Build a score with your own weights, or upload your own data to use in it." },
            { page: "protein_list", target: ".scoring-mydata__action", drawer: SCORING, title: "Let's build one",
              text: "We'll open the formula builder.", go: true, nextLabel: "Open it" },
            { page: "formula_form", target: "#id_expression", title: "Write the formula",
              text: "Any arithmetic with the variables on the right. Yes/no variables count as 1 or 0." },
            { page: "formula_form", target: ".formula-palette--examples", expand: ".formula-palette--examples", title: "Or start from an example",
              text: "Click one to load it, then tweak it." },
            { page: "formula_form", target: "#formula-var-groups", title: "Variables",
              text: "Everything you can score with. Click one to add it to the formula. The tag says its scale." },
            { page: "formula_form", target: "#formula-katex-preview", title: "Check it",
              text: "The formula as it will be computed. Errors show up right above." },
            { page: "formula_form", target: "#formula-save-btn", title: "Save",
              text: "Saves it and takes you back to the list, sorted by your score. You can edit or share it later from Settings." },
            { page: "formula_form", title: "That's filters and scoring",
              text: "Where to next?" }
        ],

        protein: [
            { page: "protein_list", target: proteinRowOrList, link: ".acc-col a", title: "Pick a protein",
              text: openProteinText, href: function () { return example("protein"); },
              go: true, nextLabel: "Open it" },
            { page: "protein", target: ".protein-hero .tp-view-title", title: "What it is",
              text: "Name, gene and accession. The genome it belongs to is right above." },
            { page: "protein", target: ".protein-glance", title: "The key numbers",
              text: "Pocket, ligands, off-target risk, essentiality, metabolism. Each one jumps to the evidence that backs it." },
            { page: "protein", target: ".quick-nav", title: "Jump to a section",
              text: "It stays at the top while you scroll." },
            { page: "protein", target: "#section-target-profile .ta-list", title: "Is it a good target?",
              text: "One row per question, with a short answer." },
            { page: "protein", target: "#section-target-profile .ta-item", expand: "#section-target-profile .ta-item",
              title: "See why",
              text: "Open a row for the data behind the answer, and the rule used to decide it." },
            { page: "protein", target: "#section-metabolic-context", title: "Metabolism",
              text: "The reactions it takes part in, whether any is a chokepoint, and its pathways. The button opens its network." },
            { page: "protein", target: "#section-structure .structure-viewport-wrap", title: "The 3D model",
              text: "Drag to rotate. Zoom with + and −, or click the model and scroll." },
            { page: "protein", target: "#structure-picker", title: "Switch structure",
              text: "When there's more than one model, pick another here." },
            { page: "protein", target: "#pocket-panel-details", title: "Pockets",
              text: "Predicted cavities where a drug could bind. Click one to see it on the model." },
            { page: "protein", target: ".structure-download-menu",
              peek: { open: ".structure-download-menu > summary", area: ".structure-download-list" },
              title: "Downloads",
              text: "The structures with their pockets, or scripts to open them in PyMOL or VMD." },
            { page: "protein", target: ".structure-fullscreen-link", title: "Full viewer",
              text: "More room and more controls. It has its own tour." },
            { page: "protein", target: ".binder-intel-panel", title: "Ligands",
              text: "A summary first: how many compounds, from where, and how strong the evidence is." },
            { page: "protein", target: ".binder-best-card", title: "The best one",
              text: "The strongest ligand found. Click the drawing to enlarge it, or open its page." },
            { page: "protein", target: "[data-binders-tabs]", title: "By source",
              text: "Measured on this protein, or on similar ones; from PDB, ChEMBL or ZINC." },
            { page: "protein", target: "#section-sequence .section-head", title: "Sequence",
              text: "The sequence and its domains, drawn along it." },
            { page: "protein", target: "#copy-sequence-btn", point: true, title: "Copy it",
              text: "This button copies the whole sequence, ready to paste into BLAST or any other tool." },
            { page: "protein", target: "#section-annotations", title: "Annotations",
              text: "Function, localization, GO terms and EC numbers." },
            { page: "protein", target: "#section-identical-sequences", title: "Other strains",
              text: "The same sequence in other genomes, to compare their evidence." },
            { page: "protein", title: "That's the protein page",
              text: "Where to next?" }
        ],

        viewer: [
            { page: "protein", target: ".structure-fullscreen-link", title: "The full viewer",
              text: "The 3D model with room to work. Let's open it.", go: true, nextLabel: "Open it" },
            { page: "structure", title: "The 3D viewer",
              text: "Drag to rotate, scroll to zoom, right-click and drag to move it. Let's see the controls." },
            { page: "structure", target: "#sv-struct-picker",
              peek: { open: "#sv-struct-picker-btn", area: "#sv-struct-picker-menu" },
              title: "Which structure",
              text: "Experimental structures and predicted models. Pick another one here." },
            { page: "structure", target: "#sv-overlay-picker", title: "Compare",
              text: "Show another structure on top of this one, or side by side." },
            { page: "structure", target: "#sv-spin-btn", peek: { open: "#sv-spin-btn", pressed: true }, title: "Spin",
              text: "Turns it slowly so you can see all sides." },
            { page: "structure", target: "#sv-toolbar .sv-mode-group", title: "Cartoon or surface",
              text: "The backbone, or the molecular surface where pockets are easier to see." },
            { page: "structure", target: "#sv-color-picker",
              peek: { open: "#sv-color-btn", area: "#sv-color-menu" },
              title: "Color",
              text: "By chain, by secondary structure, or by confidence for predicted models." },
            { page: "structure", target: "#sv-hetero-btn", title: "What came with the crystal",
              text: "Ligands, cofactors and ions solved together with the protein." },
            { page: "structure", target: "#sv-sidebar",
              peek: { open: "#sv-sidebar-toggle-btn", area: "#sv-sidebar" },
              title: "Details and pockets",
              text: "The structure's data and its pockets. Click a pocket to select it; Focus hides the rest." },
            { page: "structure", target: "#sv-settings-btn",
              peek: { open: "#sv-settings-btn", close: "#viewer-settings-modal .tp-modal-close", area: "#viewer-settings-modal .tp-modal-panel" },
              title: "View settings",
              text: "What's shown and in which colors." },
            { page: "structure", target: "#sv-vmd-link", title: "Download",
              text: "A script to open this view in VMD, free desktop software." },
            { page: "structure", target: ".sv-back-link", title: "Back to the protein",
              text: "Takes you back to its page." },
            { page: "structure", title: "That's the 3D viewer",
              text: "Where to next?" }
        ],

        metabolism: [
            { page: "assembly", target: ".genome-hero-actions a[href$='/metabolism']", title: "Metabolism has its own page",
              text: "Every pathway in this genome, ranked.", go: true, nextLabel: "Open it" },
            { page: "genome_metabolism", target: ".metabolism-hero .genome-metrics", title: "The network in numbers",
              text: "Pathways, reactions and the proteins behind them. A chokepoint is a reaction the bacterium can't easily route around." },
            { page: "genome_metabolism", target: "#metabolism-pathway-search-input", title: "Search a pathway or a protein",
              text: "The list filters as you type.", fill: "peptidoglycan", live: true },
            { page: "genome_metabolism", target: pathwayRow, title: "One row per pathway",
              text: "Its reactions and proteins, how many chokepoints it has, and the best score among its proteins.",
              before: function () {
                  var input = document.getElementById("metabolism-pathway-search-input");
                  if (input && input.value && !pathwayRow()) {
                      input.value = "";
                      input.dispatchEvent(new Event("input", { bubbles: true }));
                  }
              } },
            { page: "genome_metabolism", target: inPathwayRow(".metabolism-col-targets"), title: "Its best proteins",
              text: "Click one to open its page." },
            { page: "genome_metabolism", target: inPathwayRow(".metabolism-pathway-filter-form"), title: "All of them, as a list",
              text: "Opens the protein list with only this pathway's proteins, ready to filter and sort." },
            { page: "genome_metabolism", target: ".metabolism-hero .genome-hero-actions a[href*='/network']", title: "Or as a network",
              text: "The pathways as a graph you can zoom and drag." },
            { page: "genome_metabolism", title: "That's metabolism",
              text: "Where to next?" }
        ],

        customdata: [
            { page: "protein_list", target: "#open-formula-btn", title: "Your own data",
              text: "Have your own results for this genome, like an assay or another tool's score? You can add them as columns. It starts here." },
            { page: "protein_list", target: ".scoring-mydata__action[href*='custom-evidence']", drawer: SCORING,
              title: "Add my own data", text: "Upload a table and each column becomes something you can show, filter and score with.",
              go: true, nextLabel: "Open it" },
            { page: "customparam", target: ".customparam-hero", title: "Your columns, next to ours",
              text: "What you upload here shows up in this genome's protein list." },
            { page: "customparam", target: ".customparam-example", title: "The file",
              text: "First a gene column with the protein accession, then one column per value. Numbers make a numeric column; text, a categorical one." },
            { page: "customparam", target: fieldOf("id_tsv"), title: "Pick the file",
              text: "A .tsv or .csv, one row per protein." },
            { page: "customparam", target: ".customparam-visibility", title: "Who sees it",
              text: "Only you, or everyone who can open this genome." },
            { page: "customparam", target: "[data-customparam-description]", title: "Describe it",
              text: "What the values measure and where they come from. Needed if you share it." },
            { page: "customparam", target: ".customparam-form button[type='submit']", title: "Upload",
              text: "Your columns then appear under Columns, in Filters (Custom) and in Make my own score." },
            { page: "customparam", title: "That's your own data",
              text: "Where to next?" }
        ],

        blast: [
            { page: "form", target: ".blast-hero", title: "BLAST",
              text: "Paste a sequence and find where it is in our genomes." },
            { page: "form", target: ".blast-genome-chips", title: "Pick the genomes",
              text: "One or several. Click a name to add it." },
            { page: "form", target: ".blast-type-field .tp-segmented", title: "Nucleotide or protein",
              text: "A gene against the genes (blastn), or a protein against the proteins (blastp). We'll paste a protein, so: blastp.",
              point: ".blast-type-field .tp-segmented-option:last-child" },
            { page: "form", target: "#text_input", title: "Paste your sequence",
              text: "FASTA or the bare sequence.",
              fill: ">my_protein\nMKKLLPTAAAGLLLLAAQPAMAMDIGINSDP", demo: true },
            { page: "form", target: ".blast-actions .tp-btn--primary", title: "Run it",
              text: "You get the hits in each genome, each linked to its protein page." },
            { page: "form", target: ".blast-card--guide", title: "Tips",
              text: "What to paste and how to read the results." },
            { page: "form", title: "That's BLAST",
              text: "Where to next?" }
        ],

        upload: [
            { page: "genome_upload", target: ".genome-upload-hero", title: "Your own genome",
              text: "Upload a genome and we run the whole analysis on it: structures, pockets, ligands, metabolism." },
            { page: "genome_upload", target: ".genome-upload-test-btn", title: "Try it first",
              text: "Runs everything on a small test genome, so you can see how it works." },
            { page: "genome_upload", target: fieldOf("id_accession"), title: "Its accession",
              text: "The assembly accession, like this one for PAO1.",
              fill: "GCF_000006765.1", demo: true },
            { page: "genome_upload", target: fieldOf("id_gram"), title: "Gram stain",
              text: "Used to predict where each protein sits in the cell." },
            { page: "genome_upload", target: fieldOf("id_gbk_file"), title: "The GenBank file",
              text: "The annotated genome, as a .gbk file." },
            { page: "genome_upload", target: ".genome-upload-form button[type='submit']", title: "Submit",
              text: "The analysis takes from a few hours to a day. You don't need to keep the page open." },
            { page: "genome_upload", target: ".genome-upload-card--guide", title: "Before you submit",
              text: "What the file needs to have." },
            { page: "genome_upload", target: ".genome-upload-history", title: "Your uploads",
              text: "Each one with its progress, stage by stage." },
            { page: "genome_upload", title: "That's uploading",
              text: "Where to next?" }
        ]
    };

    var page = (document.body.getAttribute("data-view-name") || "").replace(/^tpwebapp:/, "");
    var tourName = "";
    var steps = [];
    var layer = null;
    var savedRestoration = null;
    var pinTop = 0; // bottom of the bars pinned to the top, for the current step
    var spot = null;
    var card = null;
    var cursor = null;
    var picker = null;
    var current = -1;
    var target = null;
    var area = null;
    var openDrawer = null;
    var peeked = null;
    var typed = null;
    var lastFocus = null;
    var run = 0;
    var busy = false;
    var pointer = null;
    var hand = null;
    var cursorTimer = null;
    var trackTimer = null;

    function store(kind, key, value) {
        try {
            if (value === null) window[kind].removeItem(key);
            else window[kind].setItem(key, value);
        } catch (e) { /* storage blocked: the tour still runs on this page */ }
    }

    function read(kind, key) {
        try { return window[kind].getItem(key); } catch (e) { return null; }
    }

    function readJSON(kind, key) {
        try { return JSON.parse(read(kind, key) || "null"); } catch (e) { return null; }
    }

    function doneTours() {
        var list = readJSON("localStorage", DONE_KEY);
        return Array.isArray(list) ? list : [];
    }

    function markDone(name) {
        var list = doneTours();
        if (list.indexOf(name) < 0) list.push(name);
        store("localStorage", DONE_KEY, JSON.stringify(list));
    }

    function infoOf(name) {
        for (var i = 0; i < TOUR_INFO.length; i++) {
            if (TOUR_INFO[i].name === name) return TOUR_INFO[i];
        }
        return { name: name, title: "", text: "", minutes: 1 };
    }

    // `moving`: the tour is about to load another page and should resume
    // there. Without it, a saved step is only this page's: coming back to a
    // page later (browser back, a link) must not drop you mid-tour.
    function saveState(index, moving) {
        var state = { name: tourName, step: index };
        if (moving) state.at = Date.now();
        store("sessionStorage", STATE_KEY, JSON.stringify(state));
    }

    function wait(ms) {
        return new Promise(function (resolve) { window.setTimeout(resolve, ms); });
    }

    function motion() {
        return !REDUCED.matches;
    }

    function present(node) {
        if (!node || !node.getClientRects().length) return false;
        var style = getComputedStyle(node);
        if (style.visibility === "hidden" || style.display === "none") return false;
        // A closed <details> still gives its hidden content a box.
        var closed = node.parentElement && node.parentElement.closest("details:not([open])");
        return !closed || !!node.closest("summary");
    }

    function findTarget(step) {
        if (!step.target) return null;
        if (typeof step.target === "function") {
            var found = step.target();
            return found && present(found) ? found : null;
        }
        var nodes = document.querySelectorAll(step.target);
        for (var i = 0; i < nodes.length; i++) {
            if (present(nodes[i])) return nodes[i];
        }
        // Inside a closed drawer or <details> nothing is laid out yet:
        // the step still applies once it's opened.
        if ((step.drawer || step.expand) && nodes.length) return nodes[0];
        return null;
    }

    function runsOn(name, onPage) {
        return (TOURS[name] || []).some(function (s) { return s.page === onPage; });
    }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function button(label, kind, onClick) {
        var b = el("button", "btn tp-btn tp-btn--" + kind + " tp-btn--sm", label);
        b.type = "button";
        b.addEventListener("click", onClick);
        return b;
    }

    /* ── The ghost cursor ─────────────────────────────────────────────── */

    var CURSOR_SVG = '<svg viewBox="0 0 20 24" aria-hidden="true"><path d="M2 2 L2 19 L6.6 14.9 L9.6 21.6 L12.6 20.3 L9.7 13.8 L16 13.8 Z"/></svg>';

    function ensureCursor() {
        if (cursor) return;
        cursor = el("div", "tp-tour-cursor");
        cursor.setAttribute("aria-hidden", "true");
        cursor.innerHTML = CURSOR_SVG;
        document.body.appendChild(cursor);
    }

    function jumpCursor(x, y) {
        cursor.classList.add("is-jumping");
        cursor.style.transform = "translate(" + x + "px, " + y + "px)";
        void cursor.offsetWidth;
        cursor.classList.remove("is-jumping");
        pointer = { x: x, y: y };
    }

    // Where the hand is: on the card's main button (the last one pressed),
    // else low in the middle.
    function cursorStart() {
        return hand || pointer || { x: window.innerWidth / 2, y: window.innerHeight * 0.85 };
    }

    async function glide(x, y) {
        ensureCursor();
        window.clearTimeout(cursorTimer);
        if (!cursor.classList.contains("is-visible")) {
            var from = cursorStart();
            jumpCursor(from.x, from.y);
            cursor.classList.add("is-visible");
            await wait(60);
        }
        var dx = x - (pointer ? pointer.x : x);
        var dy = y - (pointer ? pointer.y : y);
        // Longer trips take a little longer, like a hand.
        var ms = Math.round(Math.min(820, 380 + Math.sqrt(dx * dx + dy * dy) * 0.5));
        cursor.style.transitionDuration = ms + "ms, 200ms";
        cursor.style.transform = "translate(" + x + "px, " + y + "px)";
        pointer = { x: x, y: y };
        if (Math.abs(dx) + Math.abs(dy) > 60) {
            cursor.classList.add("is-moving");
            window.setTimeout(function () {
                if (cursor) cursor.classList.remove("is-moving");
            }, Math.max(ms - 120, 80));
        }
        await wait(ms + 40);
    }

    async function press(x, y) {
        cursor.classList.add("is-pressing");
        var ripple = el("span", "tp-tour-ripple");
        ripple.style.left = x + "px";
        ripple.style.top = y + "px";
        document.body.appendChild(ripple);
        window.setTimeout(function () { ripple.remove(); }, 700);
        await wait(150);
        cursor.classList.remove("is-pressing");
        await wait(90);
    }

    function restCursor() {
        window.clearTimeout(cursorTimer);
        cursorTimer = window.setTimeout(function () {
            if (cursor) cursor.classList.remove("is-visible");
        }, 900);
    }

    function inView(node) {
        var r = node.getBoundingClientRect();
        return r.top >= 72 && r.bottom <= window.innerHeight - 24;
    }

    // Shows the cursor moving to `node` and clicking it, then runs `action`.
    // Without motion (or without the node) it just runs the action.
    async function demoClick(node, action, token) {
        if (!node || !present(node) || !motion()) { action(); return; }
        if (!inView(node) && !innerScroller(node) && !inFixedLayer(node)) {
            var r0 = node.getBoundingClientRect();
            await scrollPage(window.scrollY + r0.top - (pinnedBottom() + (window.innerHeight - pinnedBottom() - r0.height) / 2), token);
            if (token !== run) return;
        } else if (!inView(node)) {
            node.scrollIntoView({ block: "center", behavior: "smooth" });
            await wait(420);
            if (token !== run) return;
        }
        target = node;
        area = null;
        layer.classList.remove("is-centered");
        place();
        var r = node.getBoundingClientRect();
        var x = r.left + Math.min(r.width / 2, 48);
        var y = r.top + r.height / 2;
        await glide(x, y);
        if (token !== run) return;
        pressNode(node);
        await press(x, y);
        if (token !== run) return;
        action();
        restCursor();
    }

    // The control itself gives a little under the cursor (buttons and
    // links only, and only when nothing else transforms them).
    function pressNode(node) {
        if (!node.matches("button, a, summary, .tp-btn, [role='button']")) return;
        if (getComputedStyle(node).transform !== "none") return;
        node.classList.add("tp-tour-pressed");
        window.setTimeout(function () { node.classList.remove("tp-tour-pressed"); }, 220);
    }

    // Picks `item` up, moves it two rows down and puts it back: only shown,
    // the real order doesn't change.
    async function demoDrag(item, token) {
        if (!item || !present(item) || !motion()) return;
        var r = item.getBoundingClientRect();
        var x = r.left + Math.min(28, r.width / 2);
        var y = r.top + r.height / 2;
        await glide(x, y);
        if (token !== run) return;
        cursor.classList.add("is-pressing", "is-grabbing");
        item.classList.add("tp-tour-lifted");
        await wait(160);
        var dy = Math.round(Math.min(r.height * 2.2, 120));
        var ms = 720;
        item.style.transition = "transform " + ms + "ms cubic-bezier(0.65, 0, 0.35, 1), box-shadow 180ms ease";
        item.style.transform = "translateY(" + dy + "px)";
        cursor.style.transitionDuration = ms + "ms, 200ms";
        cursor.style.transform = "translate(" + x + "px, " + (y + dy) + "px)";
        await wait(ms + 260);
        if (token !== run) { dropDrag(item); return; }
        item.style.transform = "";
        cursor.style.transform = "translate(" + x + "px, " + y + "px)";
        await wait(ms);
        dropDrag(item);
        pointer = { x: x, y: y };
        restCursor();
    }

    function dropDrag(item) {
        item.classList.remove("tp-tour-lifted");
        item.style.transition = item.style.transform = "";
        if (cursor) cursor.classList.remove("is-pressing", "is-grabbing");
    }

    async function typeInto(input, value, live, token) {
        var r = input.getBoundingClientRect();
        if (motion()) {
            await glide(r.left + Math.min(28, r.width / 2), r.top + Math.min(r.height / 2, 20));
            if (token !== run) return;
            await press(pointer.x, pointer.y);
        }
        input.focus({ preventScroll: true });
        input.value = "";
        if (!motion()) {
            input.value = value;
            if (live) input.dispatchEvent(new Event("input", { bubbles: true }));
            return;
        }
        restCursor();
        for (var i = 0; i < value.length; i++) {
            if (token !== run) return;
            input.value += value.charAt(i);
            if (live) input.dispatchEvent(new Event("input", { bubbles: true }));
            await wait(value.charAt(i) === "\n" ? 180 : 38 + Math.random() * 46);
        }
    }

    /* ── Layer, card, spotlight ───────────────────────────────────────── */

    // While the page is scrolling or resizing, the cut-out has to stick to
    // its element frame by frame: easing there reads as the highlight
    // sliding off and catching up.
    function track() {
        if (!layer) return;
        layer.classList.add("is-tracking");
        if (card) card.classList.add("is-tracking");
        window.clearTimeout(trackTimer);
        trackTimer = window.setTimeout(function () {
        }, 150);
        place();
    }

    function build() {
        if (layer) return;
        layer = el("div", "tp-tour-layer");
        layer.setAttribute("aria-hidden", "true");
        spot = el("div", "tp-tour-spot");
        layer.appendChild(spot);
        card = el("div", "tp-tour-card is-hidden");
        card.setAttribute("role", "dialog");
        card.setAttribute("aria-modal", "true");
        card.setAttribute("aria-labelledby", "tp-tour-title");
        document.body.appendChild(layer);
        document.body.appendChild(card);
        window.addEventListener("resize", track);
        window.addEventListener("scroll", track, { passive: true, capture: true });
        document.addEventListener("keydown", onKey);
    }

    function teardown() {
        if (cursor) { cursor.remove(); cursor = null; }
        pointer = hand = null;
        if (!layer) return;
        window.clearTimeout(trackTimer);
        window.removeEventListener("resize", track);
        window.removeEventListener("scroll", track, { capture: true });
        document.removeEventListener("keydown", onKey);
        layer.remove();
        card.remove();
        layer = spot = card = target = area = null;
        if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    }

    function hideCard() {
        if (!card || card.classList.contains("is-hidden")) return;
        var main = card.querySelector(".tp-btn--primary");
        if (main) {
            var r = main.getBoundingClientRect();
            hand = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        card.classList.add("is-hidden");
    }

    function closeDrawer() {
        if (!openDrawer) return;
        var close = document.querySelector(openDrawer.close);
        if (close) close.click();
        openDrawer = null;
    }

    function undoPeek() {
        if (!peeked) return;
        var spec = peeked;
        peeked = null;
        var opener = document.querySelector(spec.open);
        var details = opener && opener.closest("details");
        if (spec.close) {
            var close = document.querySelector(spec.close);
            if (close && present(close)) close.click();
        } else if (details) {
            details.open = false;
        } else if (opener && (opener.getAttribute("aria-expanded") === "true" || opener.getAttribute("aria-pressed") === "true")) {
            opener.click();
        } else if (opener && spec.area && present(document.querySelector(spec.area))) {
            opener.click();
        }
    }

    function restoreTyped() {
        if (!typed) return;
        typed.node.value = typed.value;
        if (typed.live) typed.node.dispatchEvent(new Event("input", { bubbles: true }));
        typed = null;
    }

    function leaveStep() {
        undoPeek();
        restoreTyped();
    }

    // While a tour is running the browser must not put the page back where
    // it was on the previous visit: the tour decides what is on screen.
    function holdScroll(on) {
        if (!("scrollRestoration" in history)) return;
        if (on) {
            if (savedRestoration === null) savedRestoration = history.scrollRestoration;
            history.scrollRestoration = "manual";
        } else if (savedRestoration !== null) {
            history.scrollRestoration = savedRestoration;
            savedRestoration = null;
        }
    }

    function end() {
        holdScroll(false);
        run += 1;
        busy = false;
        store("sessionStorage", STATE_KEY, null);
        current = -1;
        leaveStep();
        closeDrawer();
        if (!layer || !motion()) { teardown(); return; }
        var going = layer;
        var goingCard = card;
        var goingCursor = cursor;
        layer.classList.add("is-leaving");
        card.classList.add("is-leaving");
        if (cursor) cursor.classList.remove("is-visible");
        window.removeEventListener("resize", track);
        window.removeEventListener("scroll", track, { capture: true });
        document.removeEventListener("keydown", onKey);
        layer = spot = card = cursor = target = area = null;
        pointer = hand = null;
        window.setTimeout(function () {
            going.remove();
            goingCard.remove();
            if (goingCursor) goingCursor.remove();
        }, 220);
        if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    }

    function onKey(ev) {
        if (ev.key === "Escape") end();
        else if (busy) return;
        else if (ev.key === "ArrowRight") next();
        else if (ev.key === "ArrowLeft") back();
    }

    function nearestOnPage(from, dir) {
        for (var i = from; i >= 0 && i < steps.length; i += dir) {
            if (steps[i].page !== page) return -1;
            if (!steps[i].target || findTarget(steps[i])) return i;
        }
        return -1;
    }

    // The next page can take a while: say so instead of a dead screen.
    function loading() {
        if (!card) return;
        card.innerHTML = "";
        var inner = el("div", "tp-tour-inner");
        var head = el("div", "tp-tour-head");
        head.appendChild(el("span", "tp-tour-name", infoOf(tourName).title));
        inner.appendChild(head);
        var bar = el("div", "tp-tour-progress is-loading");
        bar.appendChild(el("span"));
        inner.appendChild(bar);
        inner.appendChild(el("h2", "tp-tour-title", "Opening the page…"));
        inner.appendChild(el("p", "tp-tour-text", "It can take a few seconds. The tour picks up where it left off."));
        var actions = el("div", "tp-tour-actions");
        actions.appendChild(el("span", "tp-tour-spacer"));
        actions.appendChild(button("Stop the tour", "ghost", end));
        inner.appendChild(actions);
        card.appendChild(inner);
        target = null;
        layer.classList.add("is-centered");
        card.removeAttribute("data-side");
        card.classList.remove("is-hidden", "is-in", "is-top", "is-bottom");
        card.style.top = card.style.left = "";
        card.classList.add("is-center");
        void card.offsetWidth;
        card.classList.add("is-in");
    }

    // Rather than vanish when a step's target isn't on the page, say so.
    function stopShort() {
        if (!card) return;
        card.innerHTML = "";
        var inner = el("div", "tp-tour-inner");
        var head = el("div", "tp-tour-head");
        head.appendChild(el("span", "tp-tour-name", infoOf(tourName).title));
        inner.appendChild(head);
        inner.appendChild(el("h2", "tp-tour-title", "That's as far as we get here"));
        inner.appendChild(el("p", "tp-tour-text",
            "This page doesn't have the next thing to show. Start the tour again from About \u2192 Take the tour."));
        var actions = el("div", "tp-tour-actions");
        actions.appendChild(el("span", "tp-tour-spacer"));
        actions.appendChild(button("Close", "primary", end));
        inner.appendChild(actions);
        card.appendChild(inner);
        target = null;
        layer.classList.add("is-centered");
        card.removeAttribute("data-side");
        card.classList.remove("is-hidden", "is-in", "is-top", "is-bottom");
        card.style.top = card.style.left = "";
        card.classList.add("is-center");
        void card.offsetWidth;
        card.classList.add("is-in");
    }

    function navigate(href, nextIndex) {
        closeDrawer();
        saveState(nextIndex, true);
        window.setTimeout(loading, 450);
        window.location.href = href;
    }

    async function next() {
        if (busy) return;
        var step = steps[current];
        var token = run;
        if (step && step.go) {
            var link = target && (step.link ? target.querySelector(step.link) : target);
            var href = link && (link.getAttribute("href") || "");
            // No link to click (an empty list): the stored example still gets
            // the reader to the next page instead of cutting the tour short.
            if (!href && step.href) href = call(step.href);
            if (href) {
                busy = true;
                hideCard();
                await demoClick(link && link.getAttribute("href") ? link : target, function () {
                    navigate(href, current + 1);
                }, token);
                return;
            }
        }
        // A plain POST control the tour presses for the reader (Clear all).
        if (step && step.send && target) {
            var sendForm = target.form || target.closest("form");
            if (sendForm) {
                busy = true;
                hideCard();
                await demoClick(target, function () {
                    closeDrawer();
                    saveState(current + 1, true);
                    window.setTimeout(loading, 450);
                    if (sendForm.requestSubmit) sendForm.requestSubmit(target); else sendForm.submit();
                }, token);
                return;
            }
        }
        if (step && step.submit && target && target.value) {
            var form = document.querySelector(step.submit);
            if (form) {
                busy = true;
                var send = form.querySelector("button[type='submit'], input[type='submit']");
                hideCard();
                await demoClick(send && present(send) ? send : target, function () {
                    closeDrawer();
                    saveState(current + 1, true);
                    window.setTimeout(loading, 450);
                    if (form.requestSubmit) form.requestSubmit(); else form.submit();
                }, token);
                return;
            }
        }
        var i = nearestOnPage(current + 1, 1);
        if (i < 0) { if (current < steps.length - 1) stopShort(); else end(); return; }
        show(i);
    }

    function back() {
        if (busy) return;
        var i = nearestOnPage(current - 1, -1);
        if (i >= 0) show(i);
    }

    function startTour(name) {
        var list = TOURS[name];
        if (!list) return;
        var here = -1;
        for (var i = 0; i < list.length; i++) {
            if (list[i].page === page) { here = i; break; }
        }
        if (here < 0) return;
        if (layer) end();
        tourName = name;
        steps = list;
        lastFocus = document.activeElement;
        holdScroll(true);
        store("localStorage", SEEN_KEY, "1");
        var first = nearestOnPage(here, 1);
        if (first >= 0) show(first);
    }

    // A tour from anywhere: here if it has steps on this page (the main one
    // always goes through /tour for its example), else on its first page.
    function launch(name) {
        closePicker();
        if (layer) end();
        store("sessionStorage", STATE_KEY, null);
        if (name !== "main" && runsOn(name, page)) { startTour(name); return; }
        var base = document.body.getAttribute("data-tour-start-url") || "/tour";
        window.location.href = base + "?t=" + encodeURIComponent(name);
    }

    // Opens what the step needs, showing each click.
    async function prepare(step, token) {
        if (openDrawer && openDrawer !== step.drawer) {
            closeDrawer();
            await wait(320);
            if (token !== run) return;
        }
        if (step.drawer && openDrawer !== step.drawer) {
            var opener = document.querySelector(step.drawer.open);
            await demoClick(opener, function () { if (opener) opener.click(); }, token);
            if (token !== run) return;
            openDrawer = step.drawer;
            await wait(380);
            if (token !== run) return;
        }
        if (step.expand) {
            var details = document.querySelector(step.expand);
            if (details && !details.open) {
                var summary = details.querySelector("summary");
                await demoClick(summary, function () {
                    if (summary) summary.click();
                    else details.open = true;
                }, token);
                await wait(320);
                if (token !== run) return;
                if (!details.open) details.open = true;
            }
        }
        if (step.peek) {
            var shown = step.peek.area && document.querySelector(step.peek.area);
            var trigger = document.querySelector(step.peek.open);
            var already = step.peek.pressed
                ? trigger && trigger.getAttribute("aria-pressed") === "true"
                : shown && present(shown);
            if (trigger && present(trigger) && !already) {
                await demoClick(trigger, function () { trigger.click(); }, token);
                if (token !== run) return;
                peeked = step.peek;
                await wait(320);
            }
        }
        if (step.point) {
            // true: the cursor presses the step's own target and nothing runs
            // (Copy sequence). A selector: it presses that control for real,
            // when the choice is part of what the step is explaining.
            var byName = typeof step.point === "string";
            var spotOn = byName ? firstPresent(step.point) : findTarget(step);
            if (spotOn && present(spotOn)) {
                await demoClick(spotOn, byName ? function () { spotOn.click(); } : function () {}, token);
                if (token !== run) return;
                await wait(160);
            }
        }
    }

    // Whether the step opens something first (then the card steps aside for
    // the cursor) or the card can just glide to the next spot.
    function willAct(step) {
        if ((openDrawer || null) !== (step.drawer || null)) return true;
        if (step.expand) {
            var details = document.querySelector(step.expand);
            if (details && !details.open) return true;
        }
        return !!(step.peek || peeked || step.before || step.point);
    }

    async function show(index) {
        build();
        var token = ++run;
        busy = true;
        current = index;
        saveState(index);
        var step = steps[index];
        var glideCard = !willAct(step) && !PHONE.matches && motion() && card &&
            !card.classList.contains("is-hidden") && !card.classList.contains("is-center") && !!findTarget(step);
        if (!glideCard) hideCard();
        leaveStep();
        if (step.before) step.before();
        await prepare(step, token);
        if (token !== run) return;
        target = findTarget(step);
        area = step.peek && step.peek.area ? document.querySelector(step.peek.area) : null;
        if (area && !present(area)) area = null;
        var moved = await bringIntoView(token);
        if (token !== run) return;
        render(index, token, glideCard && !moved);
    }

    function render(index, token, glideCard) {
        if (!card || token !== run) return;
        var step = steps[index];
        var isLast = index === steps.length - 1;
        target = findTarget(step);
        area = step.peek && step.peek.area ? document.querySelector(step.peek.area) : null;
        if (area && !present(area)) area = null;
        layer.classList.toggle("is-centered", !target);

        card.innerHTML = "";
        card.appendChild(el("span", "tp-tour-arrow"));
        var inner = el("div", "tp-tour-inner");
        card.appendChild(inner);
        var head = el("div", "tp-tour-head");
        head.appendChild(el("span", "tp-tour-name", infoOf(tourName).title));
        head.appendChild(el("span", "tp-tour-count", (index + 1) + " / " + steps.length));
        inner.appendChild(head);
        var bar = el("div", "tp-tour-progress");
        var fill = el("span");
        fill.style.width = Math.round((index / steps.length) * 100) + "%";
        bar.appendChild(fill);
        inner.appendChild(bar);
        var title = el("h2", "tp-tour-title", step.title);
        title.id = "tp-tour-title";
        inner.appendChild(title);
        inner.appendChild(el("p", "tp-tour-text", typeof step.text === "function" ? step.text() : step.text));

        var actions = el("div", "tp-tour-actions");
        var focusBtn;
        if (isLast) {
            markDone(tourName);
            inner.appendChild(suggestions());
            actions.appendChild(button("All tours", "ghost", function () { end(); openPicker(); }));
            actions.appendChild(el("span", "tp-tour-spacer"));
            focusBtn = button("Done", "primary", end);
        } else {
            actions.appendChild(button("Skip", "ghost", end));
            actions.appendChild(el("span", "tp-tour-spacer"));
            if (nearestOnPage(index - 1, -1) >= 0) actions.appendChild(button("Back", "secondary", back));
            focusBtn = button(step.nextLabel ? step.nextLabel + " →" : "Next", "primary", next);
        }
        actions.appendChild(focusBtn);
        inner.appendChild(actions);

        if (glideCard) {
            // Same card, new place: it slides along with the highlight.
            card.classList.add("is-gliding");
            window.setTimeout(function () { if (card) card.classList.remove("is-gliding"); }, 480);
            place();
            land();
        } else {
            card.classList.remove("is-hidden", "is-in");
            place();
            land();
            void card.offsetWidth;
            card.classList.add("is-in");
        }
        void fill.offsetWidth;
        fill.style.width = Math.round(((index + 1) / steps.length) * 100) + "%";
        focusBtn.focus({ preventScroll: true });
        busy = false;
        settleIntoView(token);

        if (step.drag) {
            window.setTimeout(function () {
                if (token === run) demoDrag(firstPresent(step.drag), token);
            }, 520);
        }

        if (step.fill && target) {
            var value = typeof step.fill === "function" ? step.fill() : step.fill;
            var input = target.matches("input, textarea") ? target : target.querySelector("input, textarea");
            if (value && input) {
                if (step.demo) typed = { node: input, value: input.value, live: !!step.live };
                focusBtn.disabled = true;
                typeInto(input, value, !!step.live, token).then(function () {
                    if (token !== run) return;
                    focusBtn.disabled = false;
                    focusBtn.focus({ preventScroll: true });
                });
            }
        }
    }

    function suggestions() {
        var done = doneTours();
        var others = available().filter(function (t) { return t.name !== tourName; });
        others.sort(function (a, b) { return (done.indexOf(a.name) >= 0) - (done.indexOf(b.name) >= 0); });
        var list = el("div", "tp-tour-choices");
        others.slice(0, 3).forEach(function (t) {
            var b = button("", "secondary", function () { launch(t.name); });
            b.appendChild(el("span", "tp-tour-choice-title", t.title));
            b.appendChild(el("span", "tp-tour-choice-meta", done.indexOf(t.name) >= 0 ? "Done ✓" : t.minutes + " min"));
            list.appendChild(b);
        });
        return list;
    }

    // A short ring that grows out of the highlight when it lands.
    function land() {
        if (!spot || !target || !motion()) return;
        spot.classList.remove("is-landing");
        void spot.offsetWidth;
        spot.classList.add("is-landing");
    }

    // Bottom edge of whatever is pinned to the top of the window (the nav
    // bar, a sticky section bar), so a highlight never hides under it.
    function pinnedBottom() {
        var bottom = 0;
        var x = Math.round(window.innerWidth / 2);
        for (var y = 2; y < 240; y += 12) {
            var node = document.elementsFromPoint(x, y).filter(function (n) {
                return !(n.closest && n.closest(".tp-tour-layer, .tp-tour-card, .tp-tour-cursor, .tp-tour-ripple"));
            })[0];
            var pinned = false;
            for (var n = node; n && n !== document.body; n = n.parentElement) {
                var pos = getComputedStyle(n).position;
                if (pos === "fixed" || pos === "sticky") { pinned = n; break; }
            }
            if (!pinned) break;
            bottom = Math.max(bottom, pinned.getBoundingClientRect().bottom);
        }
        // Bars that only stick once the page scrolls past them.
        document.querySelectorAll(".tp-breadcrumb-bar, .quick-nav").forEach(function (bar) {
            var style = getComputedStyle(bar);
            if (style.position !== "sticky" || !bar.getClientRects().length) return;
            bottom = Math.max(bottom, (parseFloat(style.top) || 0) + bar.offsetHeight);
        });
        return bottom;
    }

    // The page glides instead of jumping: ease-in-out, a little longer for a
    // longer trip, and it gives way at once if the reader scrolls themselves.
    function untrack() {
        if (layer) layer.classList.remove("is-tracking");
        if (card) card.classList.remove("is-tracking");
    }

    function scrollPage(top, token) {
        var max = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
        var to = Math.min(Math.max(top, 0), max);
        var from = window.scrollY;
        var delta = to - from;
        if (Math.abs(delta) < 2) return Promise.resolve();
        if (!motion()) { window.scrollTo(0, to); return Promise.resolve(); }
        var span = Math.min(420 + Math.abs(delta) * 0.8, 1150);
        return new Promise(function (resolve) {
            var started = null;
            var last = from;
            function frame(now) {
                if (started === null) started = now;
                if (token !== undefined && token !== run) { untrack(); resolve(); return; }
                // Someone grabbed the wheel: let them have it.
                if (Math.abs(window.scrollY - last) > 2) { untrack(); resolve(); return; }
                var t = Math.min((now - started) / span, 1);
                var eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
                last = Math.round(from + delta * eased);
                window.scrollTo(0, last);
                if (layer && target) {
                    layer.classList.add("is-tracking");
                    if (card) card.classList.add("is-tracking");
                    place();
                }
                if (t < 1) window.requestAnimationFrame(frame);
                else { untrack(); resolve(); }
            }
            window.requestAnimationFrame(frame);
        });
    }

    // A drawer or dialog stays put while the page scrolls: moving the page
    // behind it would do nothing but shuffle the background.
    function inFixedLayer(node) {
        for (var n = node; n && n !== document.body; n = n.parentElement) {
            if (getComputedStyle(n).position === "fixed") return true;
        }
        return false;
    }

    function innerScroller(node) {
        for (var n = node.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
            var oy = getComputedStyle(n).overflowY;
            if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 4) return n;
        }
        return null;
    }

    // Where the page should sit so the highlight is whole and the card has
    // room beside it. null when it already does.
    function scrollTargetFor() {
        var r = rectOf();
        var vh = window.innerHeight;
        var vw = window.innerWidth;
        var topBar = pinTop;
        var phone = PHONE.matches;
        var ch = card && !phone ? Math.max(card.offsetHeight, 150) : 0;
        var cw = card && !phone ? Math.max(card.offsetWidth, 300) : 0;
        var h = r.bottom - r.top;
        var need = ch + 40;
        var whole = r.top >= topBar + 12 && r.bottom <= vh - 24;
        var cardFits = phone || r.top >= need || vh - r.bottom >= need ||
            r.left - cw - 32 >= 0 || r.right + cw + 32 <= vw;
        if (whole && cardFits) return null;
        // Where the highlight should start: clear of the bars pinned to the
        // top, and low enough for the card to sit above it. The card may
        // cover those bars -- they are dimmed anyway -- so its room is
        // measured from the top of the window, not from under them.
        var desired = Math.max(topBar + 12, phone ? 16 : need - 8);
        if (desired + h > vh - 16) {
            // Taller than what is left: start it right under the bars and let
            // the card tuck into a corner, so the opening lines are on screen.
            desired = topBar + 12;
        }
        var delta = r.top - desired;
        if (Math.abs(delta) < 4) return null;
        return window.scrollY + delta;
    }

    async function bringIntoView(token) {
        if (!target) return false;
        // Nothing rides along with a moving page: the card steps aside first
        // and comes back once everything has stopped.
        var moved = false;
        async function stepAside() {
            if (moved) return;
            moved = true;
            if (card && !card.classList.contains("is-hidden")) {
                hideCard();
                await wait(motion() ? 180 : 0);
            }
        }
        // A page that just loaded is still settling: fonts, images and the
        // sections' own entrance animations all move the target after the
        // first measurement, so measure again between passes and never
        // decide from the very first frame alone.
        if (document.readyState !== "complete") {
            await new Promise(function (resolve) {
                window.addEventListener("load", resolve, { once: true });
                window.setTimeout(resolve, 1200);
            });
            if (token !== undefined && token !== run) return moved;
            await wait(120);
        }
        var waits = [0, 160, 420];
        for (var pass = 0; pass < waits.length; pass++) {
            if (waits[pass]) await wait(waits[pass]);
            if (token !== undefined && token !== run) return moved;
            if (!target || !present(target)) return moved;
            pinTop = pinnedBottom();
            // A drawer or panel with its own scrollbar moves first; the page
            // itself always gets its turn right after, so a target inside one
            // can never be left half off screen.
            if (innerScroller(target) && !inView(target)) {
                await stepAside();
                if (token !== undefined && token !== run) return moved;
                target.scrollIntoView({ block: "center", behavior: motion() ? "smooth" : "auto" });
                await wait(motion() ? 380 : 0);
                if (token !== undefined && token !== run) return moved;
                pinTop = pinnedBottom();
            }
            if (inFixedLayer(target)) return moved;
            var to = scrollTargetFor();
            if (to === null) {
                if (pass === 0) continue;
                break;
            }
            await stepAside();
            if (token !== undefined && token !== run) return moved;
            await scrollPage(to, token);
            if (token !== undefined && token !== run) return moved;
        }
        // Everything the page was going to move has moved by now: one last
        // look before the card shows, so the reader never sees it land and
        // then shuffle.
        await wait(motion() ? 240 : 0);
        if (token !== undefined && token !== run) return moved;
        if (!target || !present(target) || inFixedLayer(target)) return moved;
        pinTop = pinnedBottom();
        var late = scrollTargetFor();
        if (late !== null) {
            await stepAside();
            if (token !== undefined && token !== run) return moved;
            await scrollPage(late, token);
            // A breath between the page stopping and the card arriving.
            await wait(motion() ? 160 : 0);
        }
        return moved;
    }

    // One last look once everything has settled: if the page moved under the
    // highlight (a late image, a section finishing its entrance), glide to it.
    function settleIntoView(token) {
        window.setTimeout(async function () {
            if (token !== run || !target || !present(target) || busy) return;
            if (inFixedLayer(target)) return;
            pinTop = pinnedBottom();
            var r = rectOf();
            // The card is up: follow the element where it ended up instead of
            // moving the page under the reader. Only a highlight that left the
            // screen altogether is worth another glide.
            if (r.bottom > pinTop && r.top < window.innerHeight - 8) { place(); return; }
            var to = scrollTargetFor();
            if (to === null) { place(); return; }
            await scrollPage(to, token);
            place();
        }, 520);
    }

    function rectOf() {
        var r = target.getBoundingClientRect();
        var box = { top: r.top, left: r.left, right: r.right, bottom: r.bottom };
        if (area && present(area)) {
            var a = area.getBoundingClientRect();
            box.top = Math.min(box.top, a.top);
            box.left = Math.min(box.left, a.left);
            box.right = Math.max(box.right, a.right);
            box.bottom = Math.max(box.bottom, a.bottom);
        }
        return box;
    }

    // The cut-out borrows the shape of what it frames: a square hole around a
    // pill-shaped button is the detail that gives a tour away.
    function spotRadius(node, pad) {
        if (area) return "";
        var raw = window.getComputedStyle(node).borderTopLeftRadius || "";
        var value = parseFloat(raw);
        if (!value || isNaN(value) || raw.indexOf("%") >= 0) return "";
        if (value > 90) return "var(--tp-radius-pill)";
        if (value < 3) return "";
        return (value + pad) + "px";
    }

    function place() {
        if (!card) return;
        var vw = window.innerWidth;
        var vh = window.innerHeight;
        var gap = 12;

        if (!target) {
            spot.style.cssText = "";
            card.style.top = card.style.left = "";
            card.removeAttribute("data-side");
            card.classList.remove("is-top", "is-bottom");
            card.classList.add("is-center");
            return;
        }
        var r = rectOf();
        var pad = 6;
        var top = Math.max(r.top - pad, 0);
        var bottom = Math.min(r.bottom + pad, vh);
        var left = Math.max(r.left - pad, 0);
        spot.style.top = top + "px";
        spot.style.left = left + "px";
        spot.style.width = Math.max(Math.min(r.right + pad, vw) - left, 0) + "px";
        spot.style.height = Math.max(bottom - top, 0) + "px";
        spot.style.borderRadius = spotRadius(target, pad);
        if (card.classList.contains("is-hidden")) return;

        card.classList.remove("is-top", "is-bottom", "is-center");
        if (PHONE.matches) {
            // Full-width card at the edge away from the target (the thumb
            // bar sits at the bottom).
            card.removeAttribute("data-side");
            card.style.top = card.style.left = "";
            card.classList.add((r.top + r.bottom) / 2 > vh / 2 ? "is-top" : "is-bottom");
            return;
        }
        var cw = card.offsetWidth;
        var ch = card.offsetHeight;
        var y;
        var x;
        var side = "";
        gap = 16;
        // In a side drawer the card goes on the page beside it, not on top
        // of the drawer's own controls.
        var panel = target.closest(".filters-drawer");
        var pr = panel ? panel.getBoundingClientRect() : null;
        if (pr && pr.left - gap - cw >= gap) {
            y = Math.min(Math.max((r.top + r.bottom) / 2 - ch / 2, gap * 2), vh - ch - gap * 2);
            x = pr.left - gap - cw;
            side = "left";
        } else if (bottom + gap + ch <= vh - gap) {
            y = bottom + gap;
            x = r.left;
            side = "below";
        } else if (top - gap - ch >= gap) {
            y = top - gap - ch;
            x = r.left;
            side = "above";
        } else if (r.left - gap - cw >= gap) {
            // A tall target (a drawer, a whole section): beside it.
            y = Math.min(Math.max(r.top, gap * 2), vh - ch - gap * 2);
            x = r.left - gap - cw;
            side = "left";
        } else if (r.right + gap + cw <= vw - gap) {
            y = Math.min(Math.max(r.top, gap * 2), vh - ch - gap * 2);
            x = r.right + gap;
            side = "right";
        } else {
            // Nothing fits beside a section taller than the screen: the card
            // tucks into the bottom corner, on the side that leaves the most
            // of it readable (its opening lines are on the left).
            y = vh - ch - gap * 2;
            x = r.right - r.left > cw * 2 ? vw - cw - gap * 2 : r.left;
        }
        x = Math.min(Math.max(x, gap * 2), vw - cw - gap * 2);
        card.style.top = y + "px";
        card.style.left = x + "px";
        // The little arrow points at the middle of what's highlighted.
        var visTop = Math.max(r.top, 0);
        var visBottom = Math.min(r.bottom, vh);
        if (side === "below" || side === "above") {
            var ax = Math.min(Math.max((r.left + Math.min(r.right, vw)) / 2 - x, 22), cw - 22);
            card.style.setProperty("--tp-tour-arrow", ax + "px");
        } else if (side) {
            var ay = Math.min(Math.max((visTop + visBottom) / 2 - y, 22), ch - 22);
            card.style.setProperty("--tp-tour-arrow", ay + "px");
        }
        if (side) card.setAttribute("data-side", side);
        else card.removeAttribute("data-side");
    }

    /* ── Picker: every tour, in one place ─────────────────────────────── */

    function closePicker() {
        if (!picker) return;
        document.removeEventListener("keydown", pickerKey);
        picker.remove();
        picker = null;
    }

    function pickerKey(ev) {
        if (ev.key === "Escape") closePicker();
    }

    function openPicker() {
        closePicker();
        var done = doneTours();
        picker = el("div", "tp-tour-picker");
        var scrim = el("div", "tp-tour-picker-scrim");
        scrim.addEventListener("click", closePicker);
        picker.appendChild(scrim);
        var box = el("div", "tp-tour-card tp-tour-card--picker is-center is-in");
        box.setAttribute("role", "dialog");
        box.setAttribute("aria-modal", "true");
        box.setAttribute("aria-labelledby", "tp-tour-picker-title");
        var title = el("h2", "tp-tour-title", "Tours");
        title.id = "tp-tour-picker-title";
        box.appendChild(title);
        box.appendChild(el("p", "tp-tour-text", "Short walkthroughs on the real pages. Pick one."));
        var tours = available();
        var finished = tours.filter(function (t) { return done.indexOf(t.name) >= 0; }).length;
        var overall = el("div", "tp-tour-overall");
        var overallBar = el("div", "tp-tour-progress");
        var overallFill = el("span");
        overallFill.style.width = "0%";
        overallBar.appendChild(overallFill);
        overall.appendChild(overallBar);
        overall.appendChild(el("span", "tp-tour-overall-label", finished + " of " + tours.length + " done"));
        box.appendChild(overall);
        window.requestAnimationFrame(function () {
            window.requestAnimationFrame(function () {
                overallFill.style.width = Math.round((finished / tours.length) * 100) + "%";
            });
        });
        var list = el("div", "tp-tour-pick-list");
        tours.forEach(function (t) {
            var row = el("button", "tp-tour-pick" + (t.name === "main" ? " is-first" : ""));
            row.type = "button";
            var copy = el("span", "tp-tour-pick-copy");
            var name = el("span", "tp-tour-pick-title", t.title);
            if (t.name === "main" && done.indexOf("main") < 0) name.appendChild(el("span", "tp-tour-pick-badge", "Start here"));
            copy.appendChild(name);
            copy.appendChild(el("span", "tp-tour-pick-text", t.text));
            row.appendChild(copy);
            var isDone = done.indexOf(t.name) >= 0;
            row.appendChild(el("span", "tp-tour-pick-meta" + (isDone ? " is-done" : ""), isDone ? "Done ✓" : t.minutes + " min"));
            row.addEventListener("click", function () { launch(t.name); });
            list.appendChild(row);
        });
        box.appendChild(list);
        var actions = el("div", "tp-tour-actions");
        actions.appendChild(el("span", "tp-tour-spacer"));
        actions.appendChild(button("Close", "secondary", closePicker));
        box.appendChild(actions);
        picker.appendChild(box);
        document.body.appendChild(picker);
        document.addEventListener("keydown", pickerKey);
        var first = list.querySelector("button");
        if (first) first.focus({ preventScroll: true });
    }

    function offer() {
        var box = el("div", "tp-tour-card tp-tour-offer is-in");
        box.setAttribute("role", "dialog");
        box.setAttribute("aria-labelledby", "tp-tour-offer-title");
        var title = el("h2", "tp-tour-title", "New here?");
        title.id = "tp-tour-offer-title";
        box.appendChild(title);
        box.appendChild(el("p", "tp-tour-text", "Want a quick tour? It takes a couple of minutes."));
        var actions = el("div", "tp-tour-actions");
        actions.appendChild(button("All tours", "ghost", function () {
            store("localStorage", SEEN_KEY, "1");
            box.remove();
            openPicker();
        }));
        actions.appendChild(el("span", "tp-tour-spacer"));
        actions.appendChild(button("No thanks", "secondary", function () {
            store("localStorage", SEEN_KEY, "1");
            box.remove();
        }));
        actions.appendChild(button("Show me", "primary", function () {
            store("localStorage", SEEN_KEY, "1");
            box.remove();
            launch("main");
        }));
        box.appendChild(actions);
        document.body.appendChild(box);
    }

    // data-tp-tour-start="<name>" starts that tour; empty opens the picker.
    // The link's own href (/tour) is the fallback without JS.
    document.addEventListener("click", function (ev) {
        var trigger = ev.target.closest && ev.target.closest("[data-tp-tour-start]");
        if (!trigger) return;
        ev.preventDefault();
        var name = trigger.getAttribute("data-tp-tour-start");
        if (name && TOURS[name]) launch(name);
        else openPicker();
    });

    var params = new URLSearchParams(window.location.search);
    var requested = params.get("tour");
    if (requested) {
        var picked = {};
        ["search", "genome", "proteins", "accession", "protein"].forEach(function (key) {
            var value = params.get("tour_" + key);
            if (value) picked[key] = value;
            params.delete("tour_" + key);
        });
        if (Object.keys(picked).length) store("sessionStorage", EXAMPLE_KEY, JSON.stringify(picked));
        params.delete("tour");
        // Forms that carry the page's query along must not send it again
        // (it would restart the tour on the next page).
        document.querySelectorAll("form input[type='hidden']").forEach(function (input) {
            if (input.name === "tour" || input.name.indexOf("tour_") === 0) { input.remove(); return; }
            // A form that posts the page's own query back (return_query) would
            // carry the tour param along and restart the tour on the way back.
            if (input.value && input.value.indexOf("tour=") >= 0) {
                var carried = new URLSearchParams(input.value);
                carried.delete("tour");
                ["search", "genome", "proteins", "accession", "protein"].forEach(function (key) {
                    carried.delete("tour_" + key);
                });
                input.value = carried.toString();
            }
        });
        var query = params.toString();
        history.replaceState(null, "", window.location.pathname + (query ? "?" + query : "") + window.location.hash);
        var name = requested === "1" ? "main" : requested;
        // Mid-tour already (a form posted back to this page): pick the step up
        // where it was instead of starting the tour over.
        var onIt = readJSON("sessionStorage", STATE_KEY);
        store("sessionStorage", STATE_KEY, null);
        if (onIt && onIt.name === name && onIt.at && Date.now() - onIt.at < 180000 &&
            TOURS[name] && TOURS[name][onIt.step] && TOURS[name][onIt.step].page === page) {
            tourName = name;
            steps = TOURS[name];
            lastFocus = document.activeElement;
            var at = nearestOnPage(onIt.step, 1);
            if (at >= 0) { holdScroll(true); show(at); return; }
        }
        startTour(name);
        return;
    }

    var saved = readJSON("sessionStorage", STATE_KEY);
    store("sessionStorage", STATE_KEY, null);
    if (saved && TOURS[saved.name] && saved.at && Date.now() - saved.at < 180000) {
        tourName = saved.name;
        steps = TOURS[saved.name];
        var step = steps[saved.step];
        if (step && step.page === page) {
            lastFocus = document.activeElement;
            var i = nearestOnPage(saved.step, 1);
            if (i >= 0) { holdScroll(true); show(i); return; }
        }
        // Left the tour's path (another page or a dead end): stop quietly.
        return;
    }

    if (!read("localStorage", SEEN_KEY) && ["index", "genomes_list", "assembly", "protein_list"].indexOf(page) >= 0) {
        window.setTimeout(offer, 1200);
    }
})();
