from django.shortcuts import redirect
from django.urls import reverse
from django.views import View

from tpweb.services.genomes import build_genomes_dto, build_genomes_queryset, safe_int


def pick_example_genome(genomes_dto):
    """The genome the onboarding tour runs on: the richest one this user can
    open (curated analysis first, then most proteins), or None."""
    if not genomes_dto:
        return None
    return max(
        genomes_dto,
        key=lambda genome: (
            bool(genome.get("has_curated_data")),
            safe_int(genome.get("COUNT_CDS")),
        ),
    )


class TourStartView(View):
    """/tour: opens the example genome's overview with ?tour=1, which starts
    the onboarding tour (static/js/global/tour.js)."""

    def get(self, request, *args, **kwargs):
        genomes = build_genomes_queryset(user=request.user)
        example = pick_example_genome(build_genomes_dto(genomes, user=request.user))
        if example is None:
            return redirect("tpwebapp:genomes_list")
        return redirect(reverse("tpwebapp:assembly", args=[example["slug"]]) + "?tour=1")
