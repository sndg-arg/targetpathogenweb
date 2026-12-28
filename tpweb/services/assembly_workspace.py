from django.core.cache import cache
from django.db.models import Count, Q

from bioseq.models.Bioentry import Bioentry
from bioseq.models.Biodatabase import Biodatabase
from bioseq.models.Ontology import Ontology
from tpweb.models.BioentryStructure import BioentryStructure, ExperimentalStructureXref
from tpweb.models.Binders import Binders
from tpweb.models.Metabolism import GeneReactionLink, MetabolicReaction
from tpweb.models.ScoreParamValue import ScoreParamValue
from tpweb.services.structure_sources import (
    PDB_EXPERIMENT_ALPHAFOLD,
    PDB_EXPERIMENT_COLABFOLD,
    PDB_MODEL_EXPERIMENTS,
)
from tpweb.services.structure_files import display_code


# The only score_param names _score_proteins actually reads (see its body below).
# A genome can carry dozens of loaded score params per protein (metabolism, colabfold,
# custom columns...); prefetching all of them for every protein in the genome just to
# read these 8 was a large chunk of get_overview_target_rankings' cost on big genomes.
_SCORE_PROTEINS_PARAM_NAMES = [
    "Druggability",
    "pocket_size_outlier",
    "p2rank_probability",
    "human_offtarget",
    "gut_microbiome_offtarget",
    "hit_in_deg",
    "core_roary",
    "core_corecruncher",
]


EC_DBNAMES = {str(Ontology.EC or "").strip(), "ec", "EC"}
EVIDENCE_CONVERGENCE_MAX_SCORE = 15.0
EVIDENCE_CONVERGENCE_STRONG_MIN = 9.75
EVIDENCE_CONVERGENCE_MODERATE_MIN = 6.0

# Neither the workspace metrics nor the evidence-convergence ranking depend on the
# requesting user or their scoring formula (it's a fixed per-genome heuristic) -- both
# are safe to cache by genome name alone. TTL-only for now, no invalidation hook on
# pipeline completion/score reload yet: a genome's data changes rarely (a deliberate
# pipeline re-run or import), so a few minutes of staleness right after that is an
# acceptable trade-off against recomputing on every single page view.
OVERVIEW_CACHE_TTL_SECONDS = 900


def _pct(numerator, denominator):
    if not denominator:
        return 0
    return round(100 * numerator / denominator, 1)


def _format_decimal(value):
    return f"{value:.2f}".rstrip("0").rstrip(".")


def _evidence_convergence_tier(score):
    if score >= EVIDENCE_CONVERGENCE_STRONG_MIN:
        return "Strong", "good"
    if score >= EVIDENCE_CONVERGENCE_MODERATE_MIN:
        return "Moderate", "neutral"
    return "Limited", "bad"


_FACTOR_LABELS = {
    # Map score_param values → biologist-friendly chip labels.
    # First match wins; covers the canonical pipeline params.
    "essenciality": {
        "Y": ("Essential", "good"),
        "N": ("Non-essential", "neutral"),
    },
    "essentiality": {
        "Y": ("Essential", "good"),
        "N": ("Non-essential", "neutral"),
    },
    "human_offtarget": {
        "N": ("No human off-target", "good"),
        "Y": ("Has human off-target", "bad"),
    },
    "micro_offtarget": {
        "N": ("No microbiome off-target", "good"),
        "Y": ("Has microbiome off-target", "bad"),
    },
    "druggability": {
        "Y": ("Druggable pocket", "good"),
        "N": ("No druggable pocket", "neutral"),
        "High": ("Highly druggable pocket", "good"),
        "H": ("Highly druggable pocket", "good"),
        "Medium": ("Moderately druggable", "neutral"),
        "M": ("Moderately druggable", "neutral"),
        "Low": ("Low druggability", "bad"),
        "L": ("Low druggability", "bad"),
    },
    "psort": {
        "Y": ("Surface-exposed", "good"),
    },
}


def _humanize_factor(param_name, value):
    spec = _FACTOR_LABELS.get(param_name.lower())
    if not spec:
        return None
    result = spec.get(str(value))
    if result:
        return result
    # Numeric druggability: apply FPocket thresholds (≥0.7 high, ≥0.4 medium)
    if param_name.lower() == "druggability":
        try:
            v = float(value)
            fmt = f"{v:.3f}".rstrip("0").rstrip(".")
            if v >= 0.7:
                return (f"Highly druggable · {fmt}", "good")
            elif v >= 0.4:
                return (f"Moderately druggable · {fmt}", "neutral")
            elif v > 0:
                return (f"Low druggability · {fmt}", "bad")
            else:
                return ("No druggable pocket", "neutral")
        except (ValueError, TypeError):
            pass
    return None


def _as_float(value):
    if value is None:
        return None
    try:
        return float(str(value).replace(",", "."))
    except (TypeError, ValueError):
        return None


def _is_yes(value):
    return str(value or "").strip().lower() in {"y", "yes", "true", "1"}


def _is_no_hit(value):
    return str(value or "").strip().lower().replace(" ", "_") in {"no_hit", "nohit"}


def _is_core_call(value):
    return str(value or "").strip().lower() in {"core", "y", "yes", "true", "1"}


def _add_signal(signals, label, tone="good"):
    if label and all(existing["label"] != label for existing in signals):
        signals.append({"label": label, "tone": tone})


def _score_proteins(assembly_name):
    """Compute the evidence-convergence score for every scoreable protein in a genome.

    Shared by get_top_targets_by_score (ranked overall) and
    get_unexplored_targets (ranked among proteins with zero ligand evidence).
    Returned rows are plain dicts, unsorted.
    """
    from tpweb.services.protein_serializer import score_param_value_map
    from tpweb.services.shared_sequence_evidence import attach_score_rows

    proteome_name = assembly_name + Biodatabase.PROT_POSTFIX
    # Light score rows (values_list), not a prefetch of ~35k ScoreParamValue
    # model instances: building those was most of a cold overview load.
    proteins = list(
        Bioentry.objects.filter(biodatabase__name=proteome_name).only(
            "bioentry_id", "accession", "description"
        )
    )
    attach_score_rows(proteins, _SCORE_PROTEINS_PARAM_NAMES)

    binder_counts_by_gene = {}
    for row in (
        Binders.objects.filter(locustag__biodatabase__name=proteome_name)
        .values("locustag__bioentry_id", "source", "is_direct")
        .annotate(count=Count("id"))
    ):
        gene_id = row["locustag__bioentry_id"]
        source = row["source"]
        direct_key = "direct" if row["is_direct"] else "homolog"
        counts = binder_counts_by_gene.setdefault(
            gene_id,
            {
                "pdb_direct": 0,
                "pdb_homolog": 0,
                "chembl_direct": 0,
                "chembl_homolog": 0,
                "zinc": 0,
            },
        )
        if source == Binders.SOURCE_PDB:
            counts[f"pdb_{direct_key}"] += row["count"]
        elif source == Binders.SOURCE_CHEMBL:
            counts[f"chembl_{direct_key}"] += row["count"]
        elif source == Binders.SOURCE_PROPOSED:
            counts["zinc"] += row["count"]

    structure_rows = BioentryStructure.objects.filter(
        bioentry__biodatabase__name=proteome_name,
    ).values("bioentry_id", "pdb__experiment")
    proteins_with_structure = set()
    proteins_with_experimental_structure = set()
    for row in structure_rows:
        gene_id = row["bioentry_id"]
        proteins_with_structure.add(gene_id)
        if (row["pdb__experiment"] or "") not in PDB_MODEL_EXPERIMENTS:
            proteins_with_experimental_structure.add(gene_id)

    metabolic_links = GeneReactionLink.objects.filter(
        reaction__genome_accession=assembly_name,
    ).values("bioentry_id", "chokepoint_role")
    metabolic_gene_ids = set()
    chokepoint_gene_ids = set()
    for row in metabolic_links:
        gene_id = row["bioentry_id"]
        metabolic_gene_ids.add(gene_id)
        if row["chokepoint_role"] != GeneReactionLink.CHOKEPOINT_NONE:
            chokepoint_gene_ids.add(gene_id)

    scored = []
    for p in proteins:
        param_values = score_param_value_map(p)
        gene_id = p.bioentry_id
        signals = []
        cautions = []
        score = 0.0

        # P2Rank is the primary pocket signal (team decision, 2026-10): its
        # binding-site probability earns the pocket points, and FPocket only
        # adds a point when it agrees on a strong pocket. FPocket alone scores
        # the pocket only for proteins with no P2Rank value. Same 3-point cap
        # as before.
        p2rank = _as_float(param_values.get("p2rank_probability"))
        fpocket = _as_float(param_values.get("Druggability"))
        pocket_size_outlier = _is_yes(param_values.get("pocket_size_outlier"))
        if p2rank is not None:
            if p2rank >= 0.5:
                score += 2.0
                _add_signal(
                    signals, f"High P2Rank binding-site probability {_format_decimal(p2rank)}"
                )
                if fpocket is not None and fpocket >= 0.7 and not pocket_size_outlier:
                    score += 1.0
                    _add_signal(signals, f"FPocket agrees: druggability {_format_decimal(fpocket)}")
            elif p2rank >= 0.2:
                score += 1.0
                _add_signal(
                    signals,
                    f"Moderate P2Rank binding-site probability {_format_decimal(p2rank)}",
                    "neutral",
                )
            else:
                score -= 0.5
                _add_signal(
                    cautions,
                    f"Low P2Rank binding-site probability {_format_decimal(p2rank)}",
                    "bad",
                )
        elif fpocket is not None:
            if fpocket >= 0.7:
                if pocket_size_outlier:
                    score += 1.0
                    _add_signal(
                        cautions,
                        f"High FPocket druggability {_format_decimal(fpocket)}, but best pocket geometry is a size outlier for this protein",
                        "bad",
                    )
                else:
                    score += 2.0
                    _add_signal(signals, f"High FPocket druggability {_format_decimal(fpocket)}")
            elif fpocket >= 0.4:
                if pocket_size_outlier:
                    _add_signal(
                        cautions,
                        f"Moderate FPocket druggability {_format_decimal(fpocket)}, but best pocket geometry is a size outlier for this protein",
                        "bad",
                    )
                else:
                    score += 1.0
                    _add_signal(
                        signals,
                        f"Moderate FPocket druggability {_format_decimal(fpocket)}",
                        "neutral",
                    )
            elif fpocket > 0:
                score -= 0.5
                _add_signal(
                    cautions, f"Weak FPocket druggability {_format_decimal(fpocket)}", "bad"
                )

        binder_counts = binder_counts_by_gene.get(gene_id, {})
        pdb_direct = binder_counts.get("pdb_direct", 0)
        chembl_direct = binder_counts.get("chembl_direct", 0)
        pdb_homolog = binder_counts.get("pdb_homolog", 0)
        chembl_homolog = binder_counts.get("chembl_homolog", 0)
        zinc_count = binder_counts.get("zinc", 0)
        direct_count = pdb_direct + chembl_direct
        homolog_count = pdb_homolog + chembl_homolog
        binder_count = direct_count + homolog_count + zinc_count

        if pdb_direct:
            score += 2.0
            _add_signal(signals, "Experimental PDB ligand")
        if chembl_direct:
            score += 2.0
            _add_signal(signals, "Measured ChEMBL activity")
        if homolog_count:
            score += 0.75
            _add_signal(signals, "Ligand evidence via homolog", "neutral")
        if zinc_count:
            score += 0.25
            _add_signal(signals, "ZINC proposed compounds", "neutral")

        if _is_no_hit(param_values.get("human_offtarget")):
            score += 1.5
            _add_signal(signals, "No similar human protein")
        elif str(param_values.get("human_offtarget") or "").strip().lower() == "hit":
            score -= 2.0
            _add_signal(cautions, "Human similarity", "bad")

        if _is_no_hit(param_values.get("gut_microbiome_offtarget")):
            score += 1.0
            _add_signal(signals, "No gut microbiome hit")
        elif str(param_values.get("gut_microbiome_offtarget") or "").strip().lower() == "hit":
            score -= 1.0
            _add_signal(cautions, "Gut microbiome similarity", "bad")

        if _is_yes(param_values.get("hit_in_deg")):
            score += 1.0
            _add_signal(signals, "Essential-gene similarity")

        if _is_core_call(param_values.get("core_roary")) and _is_core_call(
            param_values.get("core_corecruncher")
        ):
            score += 1.0
            _add_signal(signals, "Core across strains")

        if gene_id in chokepoint_gene_ids:
            score += 1.5
            _add_signal(signals, "Metabolic chokepoint")
        elif gene_id in metabolic_gene_ids:
            score += 0.25
            _add_signal(signals, "Metabolic reaction", "neutral")

        if gene_id in proteins_with_experimental_structure:
            score += 1.0
            _add_signal(signals, "Experimental structure")
        elif gene_id in proteins_with_structure:
            score += 0.5
            _add_signal(signals, "Predicted 3D model", "neutral")

        if score <= 0 and not signals:
            continue

        combined_factors = (signals + cautions)[:6]
        # Split instead of relying on the card's 2-line CSS clamp to hide the
        # overflow -- a clamp cuts wherever the box happens to run out of
        # room, which silently drops real evidence for some proteins and not
        # others depending on how long that protein's factor labels are.
        # "factors" is what always renders inline (comfortably inside the
        # clamp); anything past that is surfaced explicitly via a "+N" chip
        # instead of being clipped invisibly.
        scored.append(
            {
                # Plain primitives, not the Bioentry instance itself -- these rows
                # get cached (see _cached_score_proteins below), and a live model
                # instance pickled into a shared cache is more fragile than it
                # needs to be (schema drift across a rolling deploy landing inside
                # the TTL window, larger payload). Nothing downstream needs more
                # than these three fields off the protein.
                "bioentry_id": p.bioentry_id,
                "accession": p.accession,
                "description": p.description,
                "score": score,
                "fpocket": fpocket or 0.0,
                # Tie-breaker: the primary pocket score (P2Rank, else FPocket).
                "pocket": p2rank if p2rank is not None else (fpocket or 0.0),
                "direct_count": direct_count,
                "binder_count": binder_count,
                "factors": combined_factors[:4],
                "extra_factors": combined_factors[4:],
                # Full, uncapped breakdown -- "factors" above is capped to 6 for the overview
                # card UI, but the CSV export (export_composite_ranking_rows) needs every
                # contribution, not just the ones that fit on a card.
                "signals": signals,
                "cautions": cautions,
                "pdb_count": pdb_direct + pdb_homolog,
                "chembl_count": chembl_direct + chembl_homolog,
                "zinc_count": zinc_count,
            }
        )

    return scored


def _cached_score_proteins(assembly_name):
    """Every caller of _score_proteins wants the same per-genome result --
    route them all through one cache entry instead of get_overview_target_
    rankings managing its own cache while export_composite_ranking_rows and
    score_single_protein each re-ran the full scan uncached. Rows are plain
    dicts of primitives (see _score_proteins), not Bioentry instances --
    deliberately kept that way so this cache entry only ever holds simple,
    stable-across-deploys data."""
    cache_key = _score_proteins_cache_key(assembly_name)
    cached = cache.get(cache_key)
    if cached is not None:
        return cached
    scored = _score_proteins(assembly_name)
    cache.set(cache_key, scored, OVERVIEW_CACHE_TTL_SECONDS)
    return scored


def cached_scored_proteins(assembly_name):
    """Every scored protein of a genome if the queue already warmed them
    (see refresh_genome_overview_caches), else None. Never runs the
    genome-wide scan, so a page can use it without paying for it."""
    return cache.get(_score_proteins_cache_key(assembly_name))


def score_single_protein(assembly_name, accession):
    """Evidence-convergence score row for one protein, for the agent's
    explain_target tool. _score_proteins' binder/structure/metabolic lookups
    are genome-wide bulk queries by design, so this is a cheap filter over
    the full result rather than a rewrite of the scoring logic per-protein.
    Returns None if the accession has no resolvable/scored row."""
    for row in _cached_score_proteins(assembly_name):
        if row["accession"] == accession:
            return row
    return None


def _format_score_items(scored_rows):
    items = []
    for row in scored_rows:
        tier_label, tier_tone = _evidence_convergence_tier(row["score"])
        items.append(
            {
                "bioentry_id": row["bioentry_id"],
                "accession": row["accession"],
                "description": row["description"],
                "score": round(row["score"], 2),
                "score_max": int(EVIDENCE_CONVERGENCE_MAX_SCORE),
                "score_percent": max(
                    0, min(100, round((row["score"] / EVIDENCE_CONVERGENCE_MAX_SCORE) * 100))
                ),
                "tier_label": tier_label,
                "tier_tone": tier_tone,
                "factors": row["factors"],
                "extra_factors": row["extra_factors"],
                "binder_count": row["binder_count"],
                "direct_count": row["direct_count"],
                "druggability": row["fpocket"],
                "pdb_count": row["pdb_count"],
                "chembl_count": row["chembl_count"],
                "zinc_count": row["zinc_count"],
            }
        )
    return items


def get_top_targets_by_score(assembly_name, user, limit=5, scored=None):
    """Top-N proteins ranked by interpretable evidence convergence.

    This is not a saved ScoreFormula. It is a conservative overview heuristic
    that combines independent evidence streams so the genome page does not
    over-rank proteins by one raw signal such as FPocket or ligand count.
    """
    if scored is None:
        scored = _cached_score_proteins(assembly_name)
    ranked = sorted(
        scored,
        key=lambda r: (
            r["score"],
            r.get("pocket", r["fpocket"]),
            r["direct_count"],
            r["binder_count"],
        ),
        reverse=True,
    )
    return {"formula_name": "Evidence convergence", "items": _format_score_items(ranked[:limit])}


def get_unexplored_targets(assembly_name, user, limit=5, scored=None):
    """Top-N scored proteins with zero loaded ligand records.

    This subset uses the same score and tiers as the overall ranking.
    Missing records do not establish that a protein has never been studied.
    """
    if scored is None:
        scored = _cached_score_proteins(assembly_name)
    unexplored = [r for r in scored if r["binder_count"] == 0]
    if len(unexplored) == len(scored):
        # No protein has ligand evidence yet, so this list would just repeat
        # the main ranking; the overview hides the panel when it's empty.
        return {"formula_name": "Unexplored candidates", "items": []}
    unexplored.sort(key=lambda r: (r["score"], r.get("pocket", r["fpocket"])), reverse=True)
    return {
        "formula_name": "Unexplored candidates",
        "items": _format_score_items(unexplored[:limit]),
    }


def get_overview_target_rankings(assembly_name, user, limit=5):
    """(top_targets_by_score, unexplored_targets) computed from a single shared
    _score_proteins() pass. The genome overview page needs both rankings, and
    calling get_top_targets_by_score()/get_unexplored_targets() independently
    each re-ran the full per-genome scoring scan (proteins + binders +
    structures + metabolic links, scored protein-by-protein in Python) --
    twice per page load, the dominant cost on large genomes. Cached by
    genome name (the heuristic ignores `user`), same TTL policy as
    build_assembly_workspace_metrics."""
    cache_key = _rankings_cache_key(assembly_name, limit)
    cached = cache.get(cache_key)
    if cached is not None:
        return cached
    result = _overview_target_rankings(
        assembly_name, user, limit, _cached_score_proteins(assembly_name)
    )
    cache.set(cache_key, result, OVERVIEW_CACHE_TTL_SECONDS)
    return result


def _overview_target_rankings(assembly_name, user, limit, scored):
    top_targets = get_top_targets_by_score(assembly_name, user, limit=limit, scored=scored)
    unexplored_targets = get_unexplored_targets(assembly_name, user, limit=limit, scored=scored)
    return (top_targets, unexplored_targets)


def _score_proteins_cache_key(assembly_name):
    return f"Target:score_proteins:{assembly_name}"


def _rankings_cache_key(assembly_name, limit):
    return f"Target:overview_target_rankings:v2:{assembly_name}:{limit}"


def _metrics_cache_key(assembly_name):
    return f"Target:assembly_workspace_metrics:v3:{assembly_name}"


def refresh_genome_overview_caches(assembly_name, ranking_limit=5):
    """Recompute the genome overview's cached aggregates (evidence metrics,
    scored proteins, triage rankings) and store them, overwriting whatever is
    cached. The queue worker runs this for every genome after each pipeline
    and more often than the TTL, so visitors find them ready instead of
    paying the genome-wide scan."""
    cache.set(
        _metrics_cache_key(assembly_name),
        _build_assembly_workspace_metrics(assembly_name),
        OVERVIEW_CACHE_TTL_SECONDS,
    )
    scored = _score_proteins(assembly_name)
    cache.set(_score_proteins_cache_key(assembly_name), scored, OVERVIEW_CACHE_TTL_SECONDS)
    cache.set(
        _rankings_cache_key(assembly_name, ranking_limit),
        _overview_target_rankings(assembly_name, None, ranking_limit, scored),
        OVERVIEW_CACHE_TTL_SECONDS,
    )
    # Local import: genome_visuals imports this module.
    from tpweb.services.genome_visuals import refresh_genome_visuals

    refresh_genome_visuals(assembly_name)


def export_composite_ranking_rows(assembly_name):
    """Full evidence-convergence ranking (every scored protein, not just the
    top 5 shown on the overview cards) with the complete contribution
    breakdown, for the CSV export named in the roadmap. Returns
    (headers, rows) ready for csv_exports.csv_response."""
    scored = _cached_score_proteins(assembly_name)
    scored.sort(
        key=lambda r: (
            r["score"],
            r.get("pocket", r["fpocket"]),
            r["direct_count"],
            r["binder_count"],
        ),
        reverse=True,
    )

    headers = [
        "Accession",
        "Description",
        "Score",
        "Score max",
        "Tier",
        "FPocket druggability",
        "Direct ligand records",
        "PDB ligand records",
        "ChEMBL ligand records",
        "ZINC candidate records",
        "Positive signals",
        "Cautions",
    ]
    rows = []
    for row in scored:
        tier_label, _tone = _evidence_convergence_tier(row["score"])
        rows.append(
            [
                row["accession"],
                row["description"],
                round(row["score"], 2),
                int(EVIDENCE_CONVERGENCE_MAX_SCORE),
                tier_label,
                row["fpocket"],
                row["direct_count"],
                row["pdb_count"],
                row["chembl_count"],
                row["zinc_count"],
                "; ".join(s["label"] for s in row["signals"]),
                "; ".join(c["label"] for c in row["cautions"]),
            ]
        )
    return headers, rows


def build_assembly_workspace_metrics(assembly_name):
    cache_key = _metrics_cache_key(assembly_name)
    cached = cache.get(cache_key)
    if cached is not None:
        return cached
    metrics = _build_assembly_workspace_metrics(assembly_name)
    cache.set(cache_key, metrics, OVERVIEW_CACHE_TTL_SECONDS)
    return metrics


def _build_assembly_workspace_metrics(assembly_name):
    proteome_name = assembly_name + Biodatabase.PROT_POSTFIX
    proteins = Bioentry.objects.filter(biodatabase__name=proteome_name)

    total_proteins = proteins.count()
    proteins_with_structure = proteins.filter(structures__isnull=False).distinct().count()
    experimental_bioentry_ids = (
        BioentryStructure.objects.filter(bioentry__biodatabase__name=proteome_name)
        .exclude(pdb__experiment__in=PDB_MODEL_EXPERIMENTS)
        .values_list("bioentry_id", flat=True)
        .distinct()
    )
    experimental_structures = experimental_bioentry_ids.count()
    experimental_structure_xrefs = ExperimentalStructureXref.objects.filter(
        bioentry__biodatabase__name=proteome_name,
    )
    pdb_xref_entries = experimental_structure_xrefs.count()
    pdb_xref_proteins = experimental_structure_xrefs.values("bioentry_id").distinct().count()
    # Mutually exclusive by source priority (experimental > AlphaFold DB > ColabFold,
    # same order structure_sources.py uses per-protein) -- a protein with both an
    # experimental structure and a ColabFold model only counts once, under
    # "experimental". Without this, each count answered "has at least one of this
    # type" independently, so a protein could be counted in all three at once and
    # e.g. colabfold_structures could equal proteins_with_structure even though
    # ColabFold is meant to only cover what nothing else already covers.
    alphafold_bioentry_ids = (
        proteins.filter(structures__pdb__experiment=PDB_EXPERIMENT_ALPHAFOLD)
        .values_list("bioentry_id", flat=True)
        .distinct()
    )
    alphafold_structures = (
        proteins.filter(structures__pdb__experiment=PDB_EXPERIMENT_ALPHAFOLD)
        .exclude(bioentry_id__in=experimental_bioentry_ids)
        .distinct()
        .count()
    )
    colabfold_structures = (
        proteins.filter(structures__pdb__experiment=PDB_EXPERIMENT_COLABFOLD)
        .exclude(bioentry_id__in=experimental_bioentry_ids)
        .exclude(bioentry_id__in=alphafold_bioentry_ids)
        .distinct()
        .count()
    )
    # The genome page lists every structure per source, not the exclusive split
    # above: a protein with a crystal and a ColabFold model counts under both.
    # PDB entries are counted by code, so "3RP7" and "3RP7_chain_A" (the same
    # entry loaded twice) count once.
    experimental_entries = len(
        {
            display_code(code)
            for code in BioentryStructure.objects.filter(bioentry__biodatabase__name=proteome_name)
            .exclude(pdb__experiment__in=PDB_MODEL_EXPERIMENTS)
            .values_list("pdb__code", flat=True)
            .distinct()
        }
    )
    alphafold_proteins = alphafold_bioentry_ids.count()
    colabfold_proteins = (
        proteins.filter(structures__pdb__experiment=PDB_EXPERIMENT_COLABFOLD).distinct().count()
    )
    ec_annotated = proteins.filter(dbxrefs__dbxref__dbname__in=EC_DBNAMES).distinct().count()
    go_annotated = proteins.filter(dbxrefs__dbxref__dbname=Ontology.GO).distinct().count()
    functional_annotated = (
        proteins.filter(
            Q(dbxrefs__dbxref__dbname__in=EC_DBNAMES) | Q(dbxrefs__dbxref__dbname=Ontology.GO)
        )
        .distinct()
        .count()
    )

    spv_qs = ScoreParamValue.objects.filter(bioentry__biodatabase__name=proteome_name)
    proteins_with_druggability = (
        spv_qs.filter(score_param__name__in=["Druggability", "p2rank_probability"])
        .exclude(value__in=["", "nan", "None", "null"])
        .values("bioentry_id")
        .distinct()
        .count()
    )
    has_curated_data = spv_qs.filter(score_param__name="best_fpocket_structure").exists()

    # "Unknown" is PSORTb's own no-call bucket (also the literal fallback value
    # tpweb_psort_fallback assigns to every protein when PSORTb couldn't run at
    # all) -- a real string, not empty/null, so it passes the exclude below on
    # its own. Excluded separately so "with localization" means "with an
    # informative call", not "PSORTb ran (even if it shrugged)".
    localization_qs = (
        spv_qs.filter(score_param__name="Localization")
        .exclude(value__in=["", "nan", "None", "null"])
        .exclude(value__iexact="Unknown")
    )
    # One query instead of two: the breakdown rows already carry everything
    # needed for the total (Localization is single-valued per protein --
    # ScoreParamValue's unique_together on (score_param, bioentry) guarantees
    # each bioentry contributes to exactly one "value" group here, so summing
    # the per-value counts can't double-count).
    localization_rows = list(
        localization_qs.values("value")
        .annotate(count=Count("bioentry_id", distinct=True))
        .order_by("-count")
    )
    localization_annotated = sum(row["count"] for row in localization_rows)
    localization_breakdown = [f"{row['value']} ({row['count']})" for row in localization_rows[:6]]

    binders_qs = Binders.objects.filter(locustag__biodatabase__name=proteome_name)
    # One aggregate instead of six separate .count() round trips over the
    # same base queryset.
    binder_counts = binders_qs.aggregate(
        total=Count("id"),
        pdb_direct=Count("id", filter=Q(source=Binders.SOURCE_PDB, is_direct=True)),
        pdb_homolog=Count("id", filter=Q(source=Binders.SOURCE_PDB, is_direct=False)),
        chembl_direct=Count("id", filter=Q(source=Binders.SOURCE_CHEMBL, is_direct=True)),
        chembl_homolog=Count("id", filter=Q(source=Binders.SOURCE_CHEMBL, is_direct=False)),
        zinc=Count("id", filter=Q(source=Binders.SOURCE_PROPOSED)),
    )
    binder_total = binder_counts["total"]
    binder_pdb_direct = binder_counts["pdb_direct"]
    binder_pdb_homolog = binder_counts["pdb_homolog"]
    binder_chembl_direct = binder_counts["chembl_direct"]
    binder_chembl_homolog = binder_counts["chembl_homolog"]
    binder_zinc = binder_counts["zinc"]
    binder_direct = binder_pdb_direct + binder_chembl_direct
    binder_homolog = binder_pdb_homolog + binder_chembl_homolog
    proteins_with_binders = (
        binders_qs.values("locustag_id").distinct().count() if binder_total else 0
    )
    proteins_with_direct_binders = (
        binders_qs.filter(is_direct=True).values("locustag_id").distinct().count()
        if binder_direct
        else 0
    )
    # DEG homolog (hit_in_deg = Y): the essentiality signal the protein table uses.
    essential_proteins = (
        spv_qs.filter(score_param__name="hit_in_deg", value__iregex=r"^\s*(y|yes|true|1)\s*$")
        .values("bioentry_id")
        .distinct()
        .count()
    )
    has_essentiality_data = spv_qs.filter(score_param__name="hit_in_deg").exists()

    # reaction_count + pathway_count in one aggregate over the same base
    # queryset instead of two separate .count() calls. pathways is a M2M --
    # Count(..., distinct=True) already only counts rows with a real join, the
    # filter mirrors the original isnull=False explicitly rather than relying
    # on that implicitly.
    metabolic_reactions_qs = MetabolicReaction.objects.filter(genome_accession=assembly_name)
    metabolic_reaction_totals = metabolic_reactions_qs.aggregate(
        reaction_count=Count("id"),
        pathway_count=Count("pathways", filter=Q(pathways__isnull=False), distinct=True),
    )
    metabolic_reaction_count = metabolic_reaction_totals["reaction_count"]
    metabolic_pathway_count = (
        metabolic_reaction_totals["pathway_count"] if metabolic_reaction_count else 0
    )

    metabolic_links_qs = GeneReactionLink.objects.filter(reaction__genome_accession=assembly_name)
    chokepoint_links_qs = metabolic_links_qs.exclude(
        chokepoint_role=GeneReactionLink.CHOKEPOINT_NONE
    )
    if metabolic_reaction_count:
        # protein_count + chokepoint_reaction_count in one aggregate over the
        # same base queryset (chokepoint_role is a plain field, not a
        # relation, so filtering it inside Count() can't create the kind of
        # ambiguous multi-valued join FilteredRelation exists to prevent
        # elsewhere in this codebase -- see structure_summary._ranked_pocket_ids).
        link_totals = metabolic_links_qs.aggregate(
            protein_count=Count("bioentry_id", distinct=True),
            chokepoint_reaction_count=Count(
                "reaction_id",
                filter=~Q(chokepoint_role=GeneReactionLink.CHOKEPOINT_NONE),
                distinct=True,
            ),
        )
        metabolic_protein_count = link_totals["protein_count"]
        metabolic_chokepoint_reaction_count = link_totals["chokepoint_reaction_count"]
        # Fetched as a set (not a .count()) because metabolic_druggable_target_count
        # below needs the actual ids to intersect against druggable_gene_ids --
        # metabolic_chokepoint_gene_count is then free (len() of what's already
        # in memory) instead of a seventh query re-deriving the same count.
        chokepoint_gene_ids = set(chokepoint_links_qs.values_list("bioentry_id", flat=True))
    else:
        metabolic_protein_count = 0
        metabolic_chokepoint_reaction_count = 0
        chokepoint_gene_ids = set()
    metabolic_chokepoint_gene_count = len(chokepoint_gene_ids)

    # P2Rank is the primary druggability signal shown across the app -- prefer it per
    # protein (its own >= 0.5 "high" threshold, not FPocket's 0.4), falling back to
    # FPocket's score only for proteins with no P2Rank value loaded at all.
    p2rank_druggable_gene_ids = set(
        spv_qs.filter(score_param__name="p2rank_probability", numeric_value__gte=0.5).values_list(
            "bioentry_id", flat=True
        )
    )
    p2rank_covered_gene_ids = set(
        spv_qs.filter(
            score_param__name="p2rank_probability", numeric_value__isnull=False
        ).values_list("bioentry_id", flat=True)
    )
    fpocket_druggable_gene_ids = set(
        spv_qs.filter(score_param__name="Druggability", numeric_value__gte=0.4).values_list(
            "bioentry_id", flat=True
        )
    )
    druggable_gene_ids = p2rank_druggable_gene_ids | (
        fpocket_druggable_gene_ids - p2rank_covered_gene_ids
    )
    metabolic_druggable_target_count = len(chokepoint_gene_ids & druggable_gene_ids)

    return {
        "total_proteins": total_proteins,
        "proteins_with_structure": proteins_with_structure,
        "structure_coverage_pct": _pct(proteins_with_structure, total_proteins),
        "experimental_structures": experimental_structures,
        "pdb_xref_entries": pdb_xref_entries,
        "pdb_xref_proteins": pdb_xref_proteins,
        "alphafold_structures": alphafold_structures,
        "colabfold_structures": colabfold_structures,
        "experimental_entries": experimental_entries,
        "alphafold_proteins": alphafold_proteins,
        "colabfold_proteins": colabfold_proteins,
        "functional_annotated": functional_annotated,
        "functional_coverage_pct": _pct(functional_annotated, total_proteins),
        "ec_annotated": ec_annotated,
        "ec_coverage_pct": _pct(ec_annotated, total_proteins),
        "go_annotated": go_annotated,
        "go_coverage_pct": _pct(go_annotated, total_proteins),
        "localization_annotated": localization_annotated,
        "localization_coverage_pct": _pct(localization_annotated, total_proteins),
        "localization_breakdown": localization_breakdown,
        "binder_total": binder_total,
        "binder_pdb_direct": binder_pdb_direct,
        "binder_pdb_homolog": binder_pdb_homolog,
        "binder_chembl_direct": binder_chembl_direct,
        "binder_chembl_homolog": binder_chembl_homolog,
        "binder_zinc": binder_zinc,
        "binder_direct": binder_direct,
        "binder_homolog": binder_homolog,
        "proteins_with_druggability": proteins_with_druggability,
        "druggability_coverage_pct": _pct(proteins_with_druggability, total_proteins),
        "has_curated_data": has_curated_data,
        # legacy keys kept for backward compat
        "binder_pdb": binder_pdb_direct + binder_pdb_homolog,
        "binder_chembl": binder_chembl_direct + binder_chembl_homolog,
        "proteins_with_binders": proteins_with_binders,
        "binder_coverage_pct": _pct(proteins_with_binders, total_proteins),
        "metabolic_reaction_count": metabolic_reaction_count,
        "metabolic_pathway_count": metabolic_pathway_count,
        "metabolic_protein_count": metabolic_protein_count,
        "metabolic_coverage_pct": _pct(metabolic_protein_count, total_proteins),
        "metabolic_chokepoint_gene_count": metabolic_chokepoint_gene_count,
        "metabolic_chokepoint_reaction_count": metabolic_chokepoint_reaction_count,
        "metabolic_druggable_target_count": metabolic_druggable_target_count,
        # Genome list (GenomesView): what a biologist weighs when picking a genome.
        "druggable_proteins": len(druggable_gene_ids),
        "proteins_with_direct_binders": proteins_with_direct_binders,
        "essential_proteins": essential_proteins,
        "has_essentiality_data": has_essentiality_data,
    }
