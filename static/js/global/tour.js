/* Onboarding tours, run on the real pages.
 *
 *   main     home -> genomes -> a Pseudomonas genome -> its proteins -> one
 *            complete protein (the example /tour picks, TourStartView)
 *   filters  protein list: filters, presets, columns, scoring, own formula
 *   protein  protein page, section by section
 *   viewer   full 3D viewer
 *
 * A step belongs to a page (the view name masterpage puts on <body
 * data-view-name>, tpwebapp only) and points at an element; a step whose
 * element isn't on the page is skipped, one without a target is a centered
 * card. Step options:
 *   go      Next follows the href of the target (or of `link` inside it)
 *   fill    types this value into the target; with `submit`, Next submits
 *           that form and the tour resumes on the reloaded page
 *   drawer  {open, close}: clicked to open a drawer before the step, closed
 *           when the tour leaves it
 *   expand  a <details> to open before the step
 *   choices end-card buttons: another tour here, or a page to go to
 *
 * State: sessionStorage tp-tour ({name, step}) while running, tp-tour-example
 * (what /tour picked); localStorage tp-tour-seen once the "New here?" offer
 * was answered. A link with data-tp-tour-start="<name>" starts that tour,
 * ?tour=<name> too.
 */
(function () {
    "use strict";

    var STATE_KEY = "tp-tour";
    var EXAMPLE_KEY = "tp-tour-example";
    var SEEN_KEY = "tp-tour-seen";
    var PHONE = window.matchMedia("(max-width: 720px)");
    var REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)");

    var FILTERS = { open: "#open-filters-btn", close: "#close-filters-btn" };
    var COLUMNS = { open: "#open-columns-btn", close: "#close-columns-btn" };
    var SCORING = { open: "#open-formula-btn", close: "#close-formula-btn" };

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

    var TOURS = {
        main: [
            { page: "index", title: "Quick tour",
              text: "We'll go from here to a protein's page so you know where things are. It takes a couple of minutes." },
            { page: "index", target: ".home-hero-actions .tp-btn--primary", title: "First, pick a genome",
              text: "Every protein here belongs to a bacterial genome. This button lists them.",
              go: true, nextLabel: "Show me" },
            { page: "genomes_list", target: "#genomes-search-input", title: "Looking for one in particular?",
              text: "Type the species, strain or accession. Let's look for Pseudomonas.",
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
              text: "Our quick ranking of the most promising proteins. “How is this calculated?” shows the points." },
            { page: "assembly", target: ".genome-hero-actions .tp-btn--primary", title: "Now, the proteins",
              text: "The full list is in here.", go: true, nextLabel: "Open the list" },
            { page: "protein_list", target: ".toolbar-workbench", title: "Filters, scoring and columns",
              text: "This bar is how you narrow and sort the list. There's a tour just for it at the end." },
            { page: "protein_list", target: "#protein-search-input", title: "Know what you're after?",
              text: "Search by accession, gene name or description. Let's look up a protein with a bit of everything.",
              fill: function () { return example("accession"); },
              submit: "#protein-search-form", nextLabel: "Search" },
            { page: "protein_list", target: "#proteins_table tbody tr.protein-row", link: ".acc-col a", title: "Open a protein",
              text: "Click the accession to see everything about it.", go: true, nextLabel: "Open it" },
            { page: "protein", target: ".protein-hero", title: "The protein's page",
              text: "What it is, and the key numbers. Each number jumps to its evidence." },
            { page: "protein", target: ".quick-nav", title: "Every section, one click away",
              text: "Prioritization, metabolism, 3D structure, ligands, sequence and annotations." },
            { page: "protein", target: "#section-structure", title: "3D structure",
              text: "The model you can rotate, with its predicted pockets." },
            { page: "protein", target: "#section-binders", title: "Ligands",
              text: "Compounds known or proposed for this protein, or for similar ones." },
            { page: "protein", title: "That's the basics",
              text: "Want to go deeper? Each of these is a short tour of its own. You'll also find them as a Tour button on each page.",
              choices: [
                  { label: "This page in detail", tour: "protein" },
                  { label: "The 3D viewer", tour: "viewer", href: function () { return linkOf(".structure-fullscreen-link"); } },
                  { label: "Filters and scoring", tour: "filters", href: function () { return example("proteins"); } }
              ] }
        ],

        filters: [
            { page: "protein_list", target: ".toolbar-workbench", title: "Filters, scoring and columns",
              text: "Three tools to get from thousands of proteins to a short list. Let's go one by one." },
            { page: "protein_list", target: "#open-filters-btn", title: "Filters",
              text: "Keep only the proteins that meet your criteria." },
            { page: "protein_list", target: "#filter-search-input", drawer: FILTERS, title: "Find a criterion",
              text: "Type what you're thinking of: human, essential, pocket, an EC number…" },
            { page: "protein_list", target: "#drawer-filter-catalogue .filter-group", expand: "#drawer-filter-catalogue .filter-group",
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
            { page: "protein_list", target: "#columns-visible-list", drawer: COLUMNS, title: "Drag to reorder",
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
              text: "The Tour button on each page starts its own tour again." }
        ],

        protein: [
            { page: "protein", target: ".protein-hero .tp-view-title", title: "What it is",
              text: "Name, gene and accession. The genome it belongs to is right above." },
            { page: "protein", target: ".protein-glance", title: "The key numbers",
              text: "Pocket, ligands, off-target risk, essentiality, metabolism. Each one jumps to its evidence." },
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
            { page: "protein", target: ".structure-download-menu", title: "Downloads",
              text: "The structures with their pockets, or scripts to open them in PyMOL or VMD." },
            { page: "protein", target: ".structure-fullscreen-link", title: "Full viewer",
              text: "More room and more controls. It has its own tour." },
            { page: "protein", target: ".binder-intel-panel", title: "Ligands",
              text: "A summary first: how many compounds, from where, and how strong the evidence is." },
            { page: "protein", target: ".binder-best-card", title: "The best one",
              text: "The strongest ligand found. Click the drawing to enlarge it, or open its page." },
            { page: "protein", target: "[data-binders-tabs]", title: "By source",
              text: "Measured on this protein, or on similar ones; from PDB, ChEMBL or ZINC." },
            { page: "protein", target: "#section-sequence", title: "Sequence",
              text: "The sequence and its domains. Copy it with one click." },
            { page: "protein", target: "#section-annotations", title: "Annotations",
              text: "Function, localization, GO terms and EC numbers." },
            { page: "protein", target: "#section-identical-sequences", title: "Other strains",
              text: "The same sequence in other genomes, to compare their evidence." },
            { page: "protein", title: "That's the protein page",
              text: "Want to see the 3D viewer up close?",
              choices: [
                  { label: "Tour the 3D viewer", tour: "viewer", href: function () { return linkOf(".structure-fullscreen-link"); } }
              ] }
        ],

        viewer: [
            { page: "structure", title: "The 3D viewer",
              text: "Drag to rotate, scroll to zoom, right-click and drag to move it. Let's see the controls." },
            { page: "structure", target: "#sv-struct-picker", title: "Which structure",
              text: "Experimental structures and predicted models. Pick another one here." },
            { page: "structure", target: "#sv-overlay-picker", title: "Compare",
              text: "Show another structure on top of this one, or side by side." },
            { page: "structure", target: "#sv-spin-btn", title: "Spin",
              text: "Turns it slowly so you can see all sides." },
            { page: "structure", target: "#sv-toolbar .sv-mode-group", title: "Cartoon or surface",
              text: "The backbone, or the molecular surface where pockets are easier to see." },
            { page: "structure", target: "#sv-color-picker", title: "Color",
              text: "By chain, by secondary structure, or by confidence for predicted models." },
            { page: "structure", target: "#sv-hetero-btn", title: "What came with the crystal",
              text: "Ligands, cofactors and ions solved together with the protein." },
            { page: "structure", target: "#sv-sidebar-toggle-btn", title: "Details and pockets",
              text: "Opens the side panel with the structure's data and its pockets." },
            { page: "structure", target: "#sv-sidebar", title: "Pockets",
              text: "Click a pocket to select it. Focus hides the rest, and you get its residues and properties." },
            { page: "structure", target: "#sv-settings-btn", title: "View settings",
              text: "What's shown and in which colors." },
            { page: "structure", target: "#sv-vmd-link", title: "Download",
              text: "A script to open this view in VMD, free desktop software." },
            { page: "structure", target: ".sv-back-link", title: "Back to the protein",
              text: "Takes you back to its page." },
            { page: "structure", title: "That's the 3D viewer",
              text: "The Tour button on each page starts its own tour again." }
        ]
    };

    var page = (document.body.getAttribute("data-view-name") || "").replace(/^tpwebapp:/, "");
    var tourName = "";
    var steps = [];
    var layer = null;
    var spot = null;
    var card = null;
    var current = -1;
    var target = null;
    var openDrawer = null;
    var lastFocus = null;
    var timer = null;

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

    // `moving`: the tour is about to load another page and should resume
    // there. Without it, a saved step is only this page's: coming back to a
    // page later (browser back, a link) must not drop you mid-tour.
    function saveState(index, moving) {
        var state = { name: tourName, step: index };
        if (moving) state.at = Date.now();
        store("sessionStorage", STATE_KEY, JSON.stringify(state));
    }

    function linkOf(selector) {
        var a = document.querySelector(selector);
        return a ? a.getAttribute("href") || "" : "";
    }

    function present(node) {
        if (!node || !node.getClientRects().length) return false;
        var style = getComputedStyle(node);
        return style.visibility !== "hidden" && style.display !== "none";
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

    function click(selector) {
        var node = document.querySelector(selector);
        if (node) node.click();
    }

    function closeDrawer() {
        if (openDrawer) { click(openDrawer.close); openDrawer = null; }
    }

    function build() {
        if (layer) return;
        layer = el("div", "tp-tour-layer");
        layer.setAttribute("aria-hidden", "true");
        spot = el("div", "tp-tour-spot");
        layer.appendChild(spot);
        card = el("div", "tp-tour-card");
        card.setAttribute("role", "dialog");
        card.setAttribute("aria-modal", "true");
        card.setAttribute("aria-labelledby", "tp-tour-title");
        document.body.appendChild(layer);
        document.body.appendChild(card);
        window.addEventListener("resize", place);
        window.addEventListener("scroll", place, { passive: true, capture: true });
        document.addEventListener("keydown", onKey);
    }

    function teardown() {
        window.clearTimeout(timer);
        closeDrawer();
        if (!layer) return;
        window.removeEventListener("resize", place);
        window.removeEventListener("scroll", place, { capture: true });
        document.removeEventListener("keydown", onKey);
        layer.remove();
        card.remove();
        layer = spot = card = target = null;
        if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    function end() {
        store("sessionStorage", STATE_KEY, null);
        current = -1;
        teardown();
    }

    function onKey(ev) {
        if (ev.key === "Escape") end();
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

    function navigate(href, nextIndex) {
        closeDrawer();
        saveState(nextIndex, true);
        window.location.href = href;
    }

    function next() {
        var step = steps[current];
        if (step && step.go) {
            var link = target && (step.link ? target.querySelector(step.link) : target);
            var href = link && (link.getAttribute("href") || "");
            if (href) { navigate(href, current + 1); return; }
        }
        if (step && step.submit && target && target.value) {
            var form = document.querySelector(step.submit);
            if (form) {
                closeDrawer();
                saveState(current + 1, true);
                if (form.requestSubmit) form.requestSubmit(); else form.submit();
                return;
            }
        }
        var i = nearestOnPage(current + 1, 1);
        if (i < 0) { end(); return; }
        show(i);
    }

    function back() {
        var i = nearestOnPage(current - 1, -1);
        if (i >= 0) show(i);
    }

    function startTour(name, hrefIfElsewhere) {
        var list = TOURS[name];
        if (!list) return;
        var here = -1;
        for (var i = 0; i < list.length; i++) {
            if (list[i].page === page) { here = i; break; }
        }
        if (here < 0) {
            if (hrefIfElsewhere) {
                window.location.href = hrefIfElsewhere + (hrefIfElsewhere.indexOf("?") >= 0 ? "&" : "?") + "tour=" + name;
            } else if (name === "main") {
                window.location.href = document.body.getAttribute("data-tour-start-url") || "/tour";
            }
            return;
        }
        if (layer) teardown();
        tourName = name;
        steps = list;
        lastFocus = document.activeElement;
        store("localStorage", SEEN_KEY, "1");
        var first = nearestOnPage(here, 1);
        if (first >= 0) show(first);
    }

    // Opens what the step needs; true when that needs a moment to lay out.
    function prepare(step) {
        var waited = false;
        if (openDrawer && openDrawer !== step.drawer) { closeDrawer(); waited = true; }
        if (step.drawer && openDrawer !== step.drawer) {
            click(step.drawer.open);
            openDrawer = step.drawer;
            waited = true;
        }
        if (step.expand) {
            var details = document.querySelector(step.expand);
            if (details && !details.open) { details.open = true; waited = true; }
        }
        return waited;
    }

    function show(index) {
        build();
        window.clearTimeout(timer);
        current = index;
        saveState(index);
        var waited = prepare(steps[index]);
        card.hidden = true;
        timer = window.setTimeout(function () { render(index); }, waited ? 380 : 0);
    }

    function render(index) {
        if (!card || current !== index) return;
        var step = steps[index];
        target = findTarget(step);
        layer.classList.toggle("is-centered", !target);
        card.hidden = false;

        if (step.fill && target) {
            var value = typeof step.fill === "function" ? step.fill() : step.fill;
            if (value) target.value = value;
        }

        card.innerHTML = "";
        card.appendChild(el("p", "tp-tour-count", (index + 1) + " / " + steps.length));
        var title = el("h2", "tp-tour-title", step.title);
        title.id = "tp-tour-title";
        card.appendChild(title);
        card.appendChild(el("p", "tp-tour-text", step.text));

        var actions = el("div", "tp-tour-actions");
        var focusBtn;
        if (step.choices) {
            var list = el("div", "tp-tour-choices");
            step.choices.forEach(function (choice) {
                var href = choice.href ? choice.href() : "";
                var runsHere = TOURS[choice.tour].some(function (s) { return s.page === page; });
                if (!runsHere && !href) return;
                list.appendChild(button(choice.label + " →", "secondary", function () {
                    end();
                    startTour(choice.tour, href);
                }));
            });
            card.appendChild(list);
            actions.appendChild(el("span", "tp-tour-spacer"));
            focusBtn = button("Done", "primary", end);
        } else {
            var last = nearestOnPage(index + 1, 1) < 0 && !step.go && !step.submit;
            if (!last) actions.appendChild(button("Skip", "ghost", end));
            actions.appendChild(el("span", "tp-tour-spacer"));
            if (nearestOnPage(index - 1, -1) >= 0) actions.appendChild(button("Back", "secondary", back));
            focusBtn = button(last ? "Done" : (step.nextLabel ? step.nextLabel + " →" : "Next"), "primary", next);
        }
        actions.appendChild(focusBtn);
        card.appendChild(actions);

        if (target) {
            var rect = target.getBoundingClientRect();
            var fits = rect.height < window.innerHeight * 0.6;
            target.scrollIntoView({ block: fits ? "center" : "start", behavior: REDUCED.matches ? "auto" : "smooth" });
        }
        place();
        focusBtn.focus({ preventScroll: true });
    }

    function place() {
        if (!card || card.hidden) return;
        var vw = window.innerWidth;
        var vh = window.innerHeight;
        var gap = 12;
        card.style.top = card.style.left = "";
        card.classList.remove("is-top", "is-bottom", "is-center");

        if (!target) {
            spot.style.cssText = "";
            card.classList.add("is-center");
            return;
        }
        var r = target.getBoundingClientRect();
        var pad = 6;
        var top = Math.max(r.top - pad, 0);
        var bottom = Math.min(r.bottom + pad, vh);
        var left = Math.max(r.left - pad, 0);
        spot.style.top = top + "px";
        spot.style.left = left + "px";
        spot.style.width = Math.max(Math.min(r.right + pad, vw) - left, 0) + "px";
        spot.style.height = Math.max(bottom - top, 0) + "px";

        if (PHONE.matches) {
            // Full-width card at the edge away from the target (the thumb
            // bar sits at the bottom).
            card.classList.add((r.top + r.bottom) / 2 > vh / 2 ? "is-top" : "is-bottom");
            return;
        }
        var cw = card.offsetWidth;
        var ch = card.offsetHeight;
        var y;
        var x;
        if (bottom + gap + ch <= vh - gap) {
            y = bottom + gap;
            x = r.left;
        } else if (top - gap - ch >= gap) {
            y = top - gap - ch;
            x = r.left;
        } else if (r.left - gap - cw >= gap) {
            // A tall target (a drawer, a whole section): beside it.
            y = Math.min(Math.max(r.top, gap * 2), vh - ch - gap * 2);
            x = r.left - gap - cw;
        } else if (r.right + gap + cw <= vw - gap) {
            y = Math.min(Math.max(r.top, gap * 2), vh - ch - gap * 2);
            x = r.right + gap;
        } else {
            y = vh - ch - gap * 2;
            x = r.left;
        }
        card.style.top = y + "px";
        card.style.left = Math.min(Math.max(x, gap * 2), vw - cw - gap * 2) + "px";
    }

    function offer() {
        var box = el("div", "tp-tour-card tp-tour-offer");
        box.setAttribute("role", "dialog");
        box.setAttribute("aria-labelledby", "tp-tour-offer-title");
        var title = el("h2", "tp-tour-title", "New here?");
        title.id = "tp-tour-offer-title";
        box.appendChild(title);
        box.appendChild(el("p", "tp-tour-text", "Want a quick tour? It takes a couple of minutes."));
        var actions = el("div", "tp-tour-actions");
        actions.appendChild(el("span", "tp-tour-spacer"));
        actions.appendChild(button("No thanks", "secondary", function () {
            store("localStorage", SEEN_KEY, "1");
            box.remove();
        }));
        actions.appendChild(button("Show me", "primary", function () {
            store("localStorage", SEEN_KEY, "1");
            box.remove();
            window.location.href = document.body.getAttribute("data-tour-start-url") || "/tour";
        }));
        box.appendChild(actions);
        document.body.appendChild(box);
    }

    // data-tp-tour-start="<name>": that tour, in place. The main tour always
    // goes through /tour (the link's own href), which picks the example.
    document.addEventListener("click", function (ev) {
        var trigger = ev.target.closest && ev.target.closest("[data-tp-tour-start]");
        if (!trigger) return;
        var name = trigger.getAttribute("data-tp-tour-start") || "main";
        // Always from step 1: forget any tour left half-way.
        store("sessionStorage", STATE_KEY, null);
        if (name === "main") return;
        if (TOURS[name] && TOURS[name].some(function (s) { return s.page === page; })) {
            ev.preventDefault();
            end();
            startTour(name);
        }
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
        var query = params.toString();
        history.replaceState(null, "", window.location.pathname + (query ? "?" + query : "") + window.location.hash);
        store("sessionStorage", STATE_KEY, null);
        startTour(requested === "1" ? "main" : requested);
        return;
    }

    var saved = readJSON("sessionStorage", STATE_KEY);
    store("sessionStorage", STATE_KEY, null);
    if (saved && TOURS[saved.name] && saved.at && Date.now() - saved.at < 60000) {
        tourName = saved.name;
        steps = TOURS[saved.name];
        var step = steps[saved.step];
        if (step && step.page === page) {
            lastFocus = document.activeElement;
            var i = nearestOnPage(saved.step, 1);
            if (i >= 0) { show(i); return; }
        }
        // Left the tour's path (another page or a dead end): stop quietly.
        return;
    }

    if (!read("localStorage", SEEN_KEY) && ["index", "genomes_list", "assembly", "protein_list"].indexOf(page) >= 0) {
        window.setTimeout(offer, 1200);
    }
})();
