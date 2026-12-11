"""The plan engine: requirement tests, open drafts, and the fewest bans that close a plan."""

from __future__ import annotations

import itertools
import random

import pytest

from pipeline.plans import ROLES, analyse, bans_to_close, load_plans, passes, plans_of

TRAITS = {
    "Ahri": {"tags": ["mage", "ranged"], "roles": {"mid": {"n": 900, "p": {"roam": 80, "poke": 90}}}},
    "Azir": {"tags": ["mage", "ranged"], "roles": {"mid": {"n": 700, "p": {"roam": 5, "poke": 60}}}},
    "Lee Sin": {"tags": ["fighter", "melee"], "roles": {"jungle": {"n": 4000, "p": {"early": 95}}}},
    "Sejuani": {"tags": ["tank", "vanguard", "melee"], "roles": {"jungle": {"n": 200, "p": {"early": 20, "frontline": 95}}}},
    "Taliyah": {
        "tags": ["mage", "ranged"],
        "roles": {"mid": {"n": 700, "p": {"roam": 70}}, "jungle": {"n": 600, "p": {"early": 70}}},
    },
}
PLAN = {
    "id": "mid-jungle",
    "requires": [
        {"id": "roam", "roles": ["mid"], "count": 1, "test": {"trait": "roam", "min": 60}},
        {"id": "early", "roles": ["jungle"], "count": 1, "test": {"trait": "early", "min": 55}},
    ],
}
FILL = {"top": ["Gnar", "Jax", "Sion"], "bot": ["Jhin", "Ezreal", "Varus"], "support": ["Rell", "Nami", "Braum"]}


def test_requirement_tests_read_traits_and_tags() -> None:
    assert passes({"trait": "roam", "min": 60}, "Ahri", "mid", TRAITS)
    assert not passes({"trait": "roam", "min": 60}, "Azir", "mid", TRAITS)
    assert not passes({"trait": "roam", "min": 60}, "Ahri", "top", TRAITS)  # no data in that role
    assert passes({"tag": ["vanguard"]}, "Sejuani", "jungle", TRAITS)
    assert passes({"any": [{"tag": ["assassin"]}, {"trait": "poke", "max": 70}]}, "Azir", "mid", TRAITS)
    assert not passes({"all": [{"tag": ["mage"]}, {"trait": "poke", "min": 95}]}, "Ahri", "mid", TRAITS)
    with pytest.raises(ValueError):
        passes({"colour": "blue"}, "Ahri", "mid", TRAITS)


def test_open_plan_counts_drafts_and_picks_the_most_comfortable() -> None:
    cands = {"mid": ["Ahri", "Azir", "Taliyah"], "jungle": ["Lee Sin", "Sejuani", "Taliyah"], **FILL}
    comfort = {"mid": {"Taliyah": 9.0, "Ahri": 2.0}, "jungle": {"Lee Sin": 5.0, "Taliyah": 8.0}}
    answer = analyse(PLAN, cands, TRAITS, comfort)
    # roaming mids {Ahri, Taliyah} x early junglers {Lee Sin, Taliyah}, minus Taliyah twice
    assert answer.open and answer.drafts == 3 * 27
    assert answer.best["mid"] == "Taliyah" and answer.best["jungle"] == "Lee Sin"


def test_flex_champion_cannot_fill_two_roles() -> None:
    cands = {"mid": ["Taliyah"], "jungle": ["Taliyah"], **FILL}
    assert not analyse(PLAN, cands, TRAITS).open
    # with 3 x 3 x 3 fillers the count multiplies through the roles without a requirement
    assert analyse(PLAN, {**cands, "jungle": ["Lee Sin"]}, TRAITS).drafts == 27


def test_bans_to_close_names_the_thinnest_requirement() -> None:
    cands = {"mid": ["Ahri", "Taliyah", "Azir"], "jungle": ["Lee Sin", "Sejuani"], **FILL}
    assert bans_to_close(PLAN, cands, TRAITS) == (1, ["Lee Sin"])
    # a champion we already picked cannot be banned
    assert bans_to_close(PLAN, {**cands, "jungle": ["Lee Sin"]}, TRAITS, locked=["Lee Sin"]) == (2, ["Ahri", "Taliyah"])
    assert bans_to_close(PLAN, {**cands, "mid": ["Azir"]}, TRAITS) == (0, [])
    # a player down to one champion: banning it empties the role
    assert bans_to_close(PLAN, {**cands, "top": ["Gnar"]}, TRAITS)[0] == 1


def test_finished_drafts_are_classified_by_plan() -> None:
    plan = {**PLAN, "id": "x"}
    assert plans_of({"mid": "Ahri", "jungle": "Lee Sin", "top": "Gnar", "bot": "Jhin", "support": "Rell"}, [plan], TRAITS) == [
        "x"
    ]
    assert plans_of({"mid": "Azir", "jungle": "Lee Sin", "top": "Gnar", "bot": "Jhin", "support": "Rell"}, [plan], TRAITS) == []


def test_bans_to_close_matches_brute_force_on_the_shipped_plans() -> None:
    """Every answer is the true minimum, and banning the returned set really closes the plan."""
    from pipeline.plans import load_traits

    traits, plans, rng = load_traits(), load_plans(), random.Random(5)
    common = {r: sorted(c for c, e in traits.items() if (e["roles"].get(r) or {}).get("n", 0) >= 200) for r in ROLES}
    for _ in range(150):
        plan = rng.choice(plans)
        cands = {r: rng.sample(common[r], rng.randint(1, 4)) for r in ROLES}
        if rng.random() < 0.4:
            cands["jungle"] = list(dict.fromkeys([*cands["jungle"], rng.choice(cands["mid"])]))
        k, closing = bans_to_close(plan, cands, traits, limit=4)
        pool = sorted({c for v in cands.values() for c in v})
        truth = next(
            (
                size
                for size in range(5)
                for removed in itertools.combinations(pool, size)
                if not analyse(plan, {r: [c for c in v if c not in removed] for r, v in cands.items()}, traits).open
            ),
            None,
        )
        assert k == truth
        if k:
            assert not analyse(plan, {r: [c for c in v if c not in closing] for r, v in cands.items()}, traits).open
