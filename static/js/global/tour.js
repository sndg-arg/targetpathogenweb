/* Onboarding tour: one guided walk from the home page to a protein's
 * profile, across the real pages (home -> genomes -> genome overview ->
 * protein list -> protein page).
 *
 * Each step points at an element on the page it belongs to (page = the
 * view name masterpage puts on <body data-view-name>, tpwebapp only). A step
 * whose element is not on the page (a section this genome lacks) is skipped; a step without a
 * target is a centered card. A step with `go` navigates: Next follows the
 * href of that element and the tour resumes on the next page.
 *
 * State: sessionStorage tp-tour-step while running; localStorage
 * tp-tour-seen once the tour was offered and started or dismissed, so the
 * "New here?" offer shows once per browser. /tour (TourStartView) opens the
 * home page with ?tour=1, which starts it from the first step.
 */
(function () {
    "use strict";

    var STEP_KEY = "tp-tour-step";
    var SEEN_KEY = "tp-tour-seen";
    var PHONE = window.matchMedia("(max-width: 720px)");
    var REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)");

    var STEPS = [
        { page: "index", title: "Welcome to Target Pathogen",
          text: "A one-minute walk from the home page to a target candidate's profile, on the real pages." },
        { page: "index", target: ".home-hero-actions .tp-btn--primary", title: "Start from a genome",
          text: "Everything is organized by bacterial genome. Browse genomes lists them all.",
          go: true, nextLabel: "Browse genomes" },
        { page: "genomes_list", target: "#genomes-search-input", title: "Find a genome",
          text: "Search by species, strain or accession." },
        { page: "genomes_list", target: ".genome-row:not(.is-failed):not(.is-incomplete):not(.is-processing)",
          link: ".genomes-name-main a", title: "Open a genome",
          text: "The name opens its overview. Proteins → at the end of the row jumps straight to its protein table.",
          go: true, nextLabel: "Open this genome" },
        { page: "assembly", target: ".genome-hero .tp-view-title", title: "The genome overview",
          text: "Species, strain and what was computed for this genome." },
        { page: "assembly", target: "#section-evidence", title: "Evidence available",
          text: "How many proteins have structures, pockets, ligands and metabolic data. Tap any number to see what it counts." },
        { page: "assembly", target: "#section-targets", title: "Quick triage ranking",
          text: "A first look at the strongest candidates. “How is this calculated?” lists every point." },
        { page: "assembly", target: ".genome-hero-actions .tp-btn--primary", title: "Explore proteins",
          text: "The full table lives here, with filters and scoring.", go: true, nextLabel: "Open proteins" },
        { page: "protein_list", target: "#protein-search-input", title: "Search",
          text: "Find a protein by accession, gene or description." },
        { page: "protein_list", target: "#open-filters-btn", title: "Filters",
          text: "Keep only proteins that pass: no human similarity, essential, a druggable pocket, and more." },
        { page: "protein_list", target: "#open-formula-btn", title: "Scoring",
          text: "Rank the table with a formula, or make your own score that weighs the evidence your way." },
        { page: "protein_list", target: "#open-columns-btn", title: "Columns",
          text: "Choose which evidence the table shows, and in what order." },
        { page: "protein_list", target: "#proteins_table tbody tr.protein-row", link: ".acc-col a", title: "Open a protein",
          text: "Each row opens that protein's page.", go: true, nextLabel: "Open this protein" },
        { page: "protein", target: ".protein-hero", title: "One protein, all its evidence",
          text: "Identity and the key facts at a glance. The buttons below jump to each section." },
        { page: "protein", target: "#section-target-profile", title: "Prioritization",
          text: "Why this protein is, or isn't, a good target: off-target risk, essentiality, pockets." },
        { page: "protein", target: "#section-metabolic-context", title: "Metabolism",
          text: "The reactions it catalyzes and whether any is a chokepoint." },
        { page: "protein", target: "#section-structure", title: "3D structure and pockets",
          text: "Experimental or predicted model, with its predicted binding pockets." },
        { page: "protein", target: "#section-binders", title: "Ligands",
          text: "Known and proposed compounds, from this protein or similar ones." },
        { page: "protein", title: "That's the tour",
          text: "Restart it any time from About → Take the tour." }
    ];

    var page = (document.body.getAttribute("data-view-name") || "").replace(/^tpwebapp:/, "");
    var layer = null;
    var spot = null;
    var card = null;
    var current = -1;
    var target = null;
    var lastFocus = null;

    function store(kind, key, value) {
        try {
            if (value === null) window[kind].removeItem(key);
            else window[kind].setItem(key, value);
        } catch (e) { /* storage blocked: the tour still runs on this page */ }
    }

    function read(kind, key) {
        try { return window[kind].getItem(key); } catch (e) { return null; }
    }

    function visible(el) {
        return !!(el && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
    }

    function findTarget(step) {
        if (!step.target) return null;
        var nodes = document.querySelectorAll(step.target);
        for (var i = 0; i < nodes.length; i++) {
            if (visible(nodes[i])) return nodes[i];
        }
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
        window.addEventListener("scroll", place, { passive: true });
        document.addEventListener("keydown", onKey);
    }

    function teardown() {
        if (!layer) return;
        window.removeEventListener("resize", place);
        window.removeEventListener("scroll", place);
        document.removeEventListener("keydown", onKey);
        layer.remove();
        card.remove();
        layer = spot = card = target = null;
        document.body.classList.remove("tp-tour-open");
        if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    function end() {
        store("sessionStorage", STEP_KEY, null);
        current = -1;
        teardown();
    }

    function onKey(ev) {
        if (ev.key === "Escape") end();
        else if (ev.key === "ArrowRight") next();
        else if (ev.key === "ArrowLeft") back();
    }

    function firstOnPage(from, dir) {
        for (var i = from; i >= 0 && i < STEPS.length; i += dir) {
            if (STEPS[i].page !== page) return -1;
            if (!STEPS[i].target || findTarget(STEPS[i])) return i;
        }
        return -1;
    }

    function next() {
        var step = STEPS[current];
        if (step && step.go) {
            var link = target && (step.link ? target.querySelector(step.link) : target);
            var href = link && (link.getAttribute("href") || "");
            if (href) {
                store("sessionStorage", STEP_KEY, String(current + 1));
                window.location.href = href;
                return;
            }
        }
        if (current >= STEPS.length - 1) { end(); return; }
        var i = firstOnPage(current + 1, 1);
        if (i < 0) { end(); return; }
        show(i);
    }

    function back() {
        var i = firstOnPage(current - 1, -1);
        if (i >= 0) show(i);
    }

    function show(index) {
        build();
        current = index;
        store("sessionStorage", STEP_KEY, String(index));
        var step = STEPS[index];
        target = findTarget(step);
        document.body.classList.add("tp-tour-open");
        layer.classList.toggle("is-centered", !target);

        card.innerHTML = "";
        card.appendChild(el("p", "tp-tour-count", (index + 1) + " / " + STEPS.length));
        var title = el("h2", "tp-tour-title", step.title);
        title.id = "tp-tour-title";
        card.appendChild(title);
        card.appendChild(el("p", "tp-tour-text", step.text));
        var actions = el("div", "tp-tour-actions");
        var last = index === STEPS.length - 1;
        if (!last) actions.appendChild(button("Skip tour", "ghost", end));
        var spacer = el("span", "tp-tour-spacer");
        actions.appendChild(spacer);
        if (firstOnPage(index - 1, -1) >= 0) actions.appendChild(button("Back", "secondary", back));
        var nextBtn = button(last ? "Done" : (step.nextLabel ? step.nextLabel + " →" : "Next"), "primary", next);
        actions.appendChild(nextBtn);
        card.appendChild(actions);

        if (target) {
            var rect = target.getBoundingClientRect();
            var fits = rect.height < window.innerHeight * 0.6;
            target.scrollIntoView({ block: fits ? "center" : "start", behavior: REDUCED.matches ? "auto" : "smooth" });
        }
        place();
        nextBtn.focus({ preventScroll: true });
    }

    function place() {
        if (!card) return;
        var vw = window.innerWidth;
        var vh = window.innerHeight;
        var gap = 12;
        card.style.top = card.style.left = card.style.bottom = "";
        card.classList.remove("is-top", "is-bottom");

        if (!target) {
            spot.style.cssText = "";
            card.classList.add("is-center");
            return;
        }
        card.classList.remove("is-center");
        var r = target.getBoundingClientRect();
        var pad = 6;
        var top = Math.max(r.top - pad, 0);
        var bottom = Math.min(r.bottom + pad, vh);
        spot.style.top = top + "px";
        spot.style.left = Math.max(r.left - pad, 0) + "px";
        spot.style.width = Math.min(r.width + pad * 2, vw) + "px";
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
        if (bottom + gap + ch <= vh - gap) y = bottom + gap;
        else if (top - gap - ch >= gap) y = top - gap - ch;
        else y = vh - ch - gap * 2;
        var x = Math.min(Math.max(r.left, gap * 2), vw - cw - gap * 2);
        card.style.top = y + "px";
        card.style.left = x + "px";
    }

    function start() {
        lastFocus = document.activeElement;
        store("localStorage", SEEN_KEY, "1");
        var i = firstOnPage(STEPS.findIndex(function (s) { return s.page === page; }), 1);
        if (i < 0) window.location.href = document.body.getAttribute("data-tour-start-url") || "/tour";
        else show(i);
    }

    function offer() {
        var box = el("div", "tp-tour-card tp-tour-offer");
        box.setAttribute("role", "dialog");
        box.setAttribute("aria-labelledby", "tp-tour-offer-title");
        var title = el("h2", "tp-tour-title", "New here?");
        title.id = "tp-tour-offer-title";
        box.appendChild(title);
        box.appendChild(el("p", "tp-tour-text", "A one-minute tour, from a genome to a target candidate."));
        var actions = el("div", "tp-tour-actions");
        actions.appendChild(el("span", "tp-tour-spacer"));
        actions.appendChild(button("Not now", "secondary", function () {
            store("localStorage", SEEN_KEY, "1");
            box.remove();
        }));
        actions.appendChild(button("Start tour", "primary", function () {
            box.remove();
            start();
        }));
        box.appendChild(actions);
        document.body.appendChild(box);
    }

    // Entry points: any [data-tp-tour-start] link/button starts it in place
    // when this page has steps, else follows its href to /tour.
    document.addEventListener("click", function (ev) {
        var trigger = ev.target.closest && ev.target.closest("[data-tp-tour-start]");
        if (!trigger) return;
        if (STEPS.some(function (s) { return s.page === page; })) {
            ev.preventDefault();
            start();
        }
    });

    var params = new URLSearchParams(window.location.search);
    if (params.get("tour") === "1") {
        params.delete("tour");
        var query = params.toString();
        history.replaceState(null, "", window.location.pathname + (query ? "?" + query : "") + window.location.hash);
        store("localStorage", SEEN_KEY, "1");
        lastFocus = document.activeElement;
        show(0);
        return;
    }

    var saved = read("sessionStorage", STEP_KEY);
    if (saved !== null) {
        var resumeAt = parseInt(saved, 10);
        if (STEPS[resumeAt] && STEPS[resumeAt].page === page) {
            var i = firstOnPage(resumeAt, 1);
            if (i >= 0) { show(i); return; }
        }
        // Left the tour's path (another page or a dead end): stop quietly.
        store("sessionStorage", STEP_KEY, null);
        return;
    }

    if (!read("localStorage", SEEN_KEY) && ["index", "genomes_list", "assembly", "protein_list"].indexOf(page) >= 0) {
        window.setTimeout(offer, 1200);
    }
})();
