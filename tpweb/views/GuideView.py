from django.shortcuts import render
from django.views import View

from tpweb.services.genomes import build_genomes_dto, build_genomes_queryset, safe_int


def pick_example_genome(genomes_dto):
    """The genome the guide's steps link to: the richest one this user can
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


class GuideView(View):
    """/guide: short how-to recipes whose steps open the real pages on an
    example genome."""

    template_name = "about/guide.html"

    def get(self, request, *args, **kwargs):
        genomes = build_genomes_queryset(user=request.user)
        example = pick_example_genome(build_genomes_dto(genomes, user=request.user))
        return render(request, self.template_name, {"example_genome": example})
