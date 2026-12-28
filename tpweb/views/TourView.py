from urllib.parse import urlencode

from django.conf import settings
from django.shortcuts import redirect
from django.urls import reverse
from django.views import View

from tpweb.services.assembly_workspace import cached_scored_proteins
from tpweb.services.genomes import build_genomes_dto, build_genomes_queryset, safe_int


def pick_example_genome(genomes_dto):
    """The richest genome in the list: curated analysis first, then most
    proteins. None for an empty list."""
    if not genomes_dto:
        return None
    return max(
        genomes_dto,
        key=lambda genome: (
            bool(genome.get("has_curated_data")),
            safe_int(genome.get("COUNT_CDS")),
        ),
    )


def pick_example_protein(scored_rows):
    """The protein with the most complete page: ligands measured on it, an
    experimental structure, metabolic reactions and a pocket, in that order
    of weight; then the triage score. None when nothing was scored."""
    if not scored_rows:
        return None

    def completeness(row):
        signals = " ".join(str(s) for s in row.get("signals") or []).lower()
        return (
            row.get("direct_count", 0) > 0,
            "experimental structure" in signals,
            "metabolic" in signals,
            (row.get("pocket") or 0) > 0,
            row.get("binder_count", 0) > 0,
            row.get("score", 0),
        )

    return max(scored_rows, key=completeness)


# Tours that need no example genome, and the page each one starts on.
PLAIN_TOUR_PAGES = {
    "blast": "tpwebapp:form",
    "upload": "tpwebapp:genome_upload",
    "human": "human_target:human_protein_list",
}
GENOME_TOURS = {"main", "filters", "protein", "viewer", "metabolism"}


class TourStartView(View):
    """/tour?t=<name>: starts an onboarding tour (static/js/global/tour.js)
    on its first page, with the example it walks through: a genome matching
    settings.TPW_TOUR_GENOME_SEARCH (Pseudomonas) and its most complete
    protein, so every section of the protein page has something to show.
    Without t, the main tour from the home page."""

    def get(self, request, *args, **kwargs):
        name = request.GET.get("t") or "main"
        if name not in GENOME_TOURS and name not in PLAIN_TOUR_PAGES:
            name = "main"
        params = {"tour": name}
        if name in PLAIN_TOUR_PAGES:
            return redirect(reverse(PLAIN_TOUR_PAGES[name]) + "?" + urlencode(params))

        term = getattr(settings, "TPW_TOUR_GENOME_SEARCH", "Pseudomonas")
        genomes = build_genomes_queryset(user=request.user, search_query=term)
        genome = pick_example_genome(build_genomes_dto(genomes, user=request.user))
        if genome is None:
            genome = pick_example_genome(
                build_genomes_dto(build_genomes_queryset(user=request.user), user=request.user)
            )
            term = genome["slug"] if genome else ""
        start = reverse("tpwebapp:index")
        if genome is None:
            params["tour"] = "main"
            return redirect(start + "?" + urlencode(params))

        proteins_url = reverse("tpwebapp:protein_list", args=[genome["slug"]])
        params.update(
            {"tour_search": term, "tour_genome": genome["slug"], "tour_proteins": proteins_url}
        )
        # Cache only: the genome-wide scan takes long, and without an
        # example the tours just open the first protein of the list.
        protein = pick_example_protein(cached_scored_proteins(genome["internal_name"]) or [])
        protein_url = ""
        if protein is not None:
            protein_url = reverse("tpwebapp:protein", args=[protein["bioentry_id"]])
            params.update({"tour_accession": protein["accession"], "tour_protein": protein_url})

        if name == "filters":
            start = proteins_url
        elif name in ("protein", "viewer"):
            start = protein_url or proteins_url
        elif name == "metabolism":
            start = reverse("tpwebapp:genome_metabolism", kwargs={"genome": genome["slug"]})
        return redirect(start + "?" + urlencode(params))
