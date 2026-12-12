"""Game plans as role requirements, and which plans a team's five players can still draft.

A plan (``src/data/plans.json``) is a list of requirements such as "a mid who roams" or "two
champions who lock enemies down". Each requirement names the roles that can meet it, how many
champions must meet it, and a test on the champion's measured traits or class tags
(``src/data/traits.json``). One champion can meet several requirements at once.

For one team and one moment of a series, every role has a list of candidates: the player's pool
minus champions burned by Fearless, banned or taken. A plan is open if some draft (one distinct
champion per role) meets all its requirements. The engine finds the most comfortable such draft,
counts them, and finds the fewest bans that close the plan: the number the opponent needs.

The TypeScript twin is ``src/core/plans.ts``; ``tests/fixtures/plans-parity.json`` pins both to
the same answers.
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, cast

ROOT = Path(__file__).resolve().parents[1]
PLANS = ROOT / "src" / "data" / "plans.json"
TRAITS = ROOT / "src" / "data" / "traits.json"
ROLES: tuple[str, ...] = ("top", "jungle", "mid", "bot", "support")


def load_plans(path: Path = PLANS) -> list[dict[str, Any]]:
    plans: list[dict[str, Any]] = json.loads(path.read_text(encoding="utf-8"))["plans"]
    return plans


def load_traits(path: Path = TRAITS) -> dict[str, Any]:
    champions: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))["champions"]
    return champions


def passes(test: Mapping[str, Any], champion: str, role: str, traits: Mapping[str, Any]) -> bool:
    """Whether a champion, played in a role, meets one requirement test."""
    if "any" in test:
        return any(passes(t, champion, role, traits) for t in test["any"])
    if "all" in test:
        return all(passes(t, champion, role, traits) for t in test["all"])
    entry = traits.get(champion) or {}
    if "tag" in test:
        return any(t in (entry.get("tags") or []) for t in test["tag"])
    if "trait" in test:
        value = (((entry.get("roles") or {}).get(role) or {}).get("p") or {}).get(test["trait"])
        if value is None:
            return False
        if "min" in test and value < test["min"]:
            return False
        if "max" in test and value > test["max"]:
            return False
        return True
    raise ValueError(f"Unknown requirement test: {test}")


@dataclass(frozen=True)
class Answer:
    """What one plan looks like for one team at one moment."""

    open: bool
    drafts: int
    best: dict[str, str] = field(default_factory=dict)
    comfort: float = 0.0


def _signature(plan: Mapping[str, Any], champion: str, role: str, traits: Mapping[str, Any]) -> tuple[int, ...]:
    return tuple(int(role in req["roles"] and passes(req["test"], champion, role, traits)) for req in plan["requires"])


def analyse(
    plan: Mapping[str, Any],
    candidates: Mapping[str, Sequence[str]],
    traits: Mapping[str, Any],
    comfort: Mapping[str, Mapping[str, float]] | None = None,
) -> Answer:
    """Is the plan open with these candidates? Count its drafts and find the most comfortable one.

    ``candidates[role]`` lists the champions the role can still play; ``comfort[role][champion]``
    scores how well the player knows each one (games played), used only to choose the best draft.
    """
    reqs = plan["requires"]
    need = tuple(int(r["count"]) for r in reqs)
    lists = [list(dict.fromkeys(candidates.get(role, ()))) for role in ROLES]
    seen: dict[str, int] = {}
    for lst in lists:
        for champion in lst:
            seen[champion] = seen.get(champion, 0) + 1
    flex = frozenset(c for c, n in seen.items() if n > 1)
    sigs = [[_signature(plan, c, role, traits) for c in lst] for role, lst in zip(ROLES, lists, strict=True)]
    score = [[float((comfort or {}).get(role, {}).get(c, 0.0)) for c in lst] for role, lst in zip(ROLES, lists, strict=True)]
    # how many champions each requirement can still gain from roles i..4 (one per role)
    reach = [[0] * len(reqs) for _ in range(len(ROLES) + 1)]
    for role_index in range(len(ROLES) - 1, -1, -1):
        for requirement_index, req in enumerate(reqs):
            reach[role_index][requirement_index] = reach[role_index + 1][requirement_index] + int(
                ROLES[role_index] in req["roles"] and any(s[requirement_index] for s in sigs[role_index])
            )

    @lru_cache(maxsize=None)
    def go(i: int, have: tuple[int, ...], used: frozenset[str]) -> tuple[int, float, tuple[int, ...]]:
        if any(have[j] + reach[i][j] < need[j] for j in range(len(reqs))):
            return 0, float("-inf"), ()
        if i == len(ROLES):
            return 1, 0.0, ()
        total, best, pick = 0, float("-inf"), cast(tuple[int, ...], ())
        groups: dict[tuple[tuple[int, ...], bool], list[int]] = {}
        for k, c in enumerate(lists[i]):
            if c in used:
                continue
            groups.setdefault((sigs[i][k], c in flex), []).append(k)
        for (sig, is_flex), members in groups.items():
            nxt = tuple(min(need[j], have[j] + sig[j]) for j in range(len(reqs)))
            if is_flex:
                for k in members:
                    n, b, p = go(i + 1, nxt, used | {lists[i][k]})
                    total += n
                    if n and b + score[i][k] > best:
                        best, pick = b + score[i][k], (k, *p)
            else:
                n, b, p = go(i + 1, nxt, used)
                if n:
                    total += n * len(members)
                    k = max(members, key=lambda m: score[i][m])
                    if b + score[i][k] > best:
                        best, pick = b + score[i][k], (k, *p)
        return total, best, pick

    draft_count, best_comfort, best_indices = go(0, tuple(0 for _ in reqs), frozenset())
    if not draft_count:
        return Answer(False, 0)
    draft = {role: lists[i][k] for i, (role, k) in enumerate(zip(ROLES, best_indices, strict=True))}
    return Answer(True, draft_count, draft, best_comfort)


def _most_requirements_first(sigs: list[tuple[int, ...]]) -> list[int]:
    """Indexes of a role's champions, those meeting more requirements first (stable)."""
    return sorted(range(len(sigs)), key=lambda k: -sum(sigs[k]))


class Board:
    """One plan against fixed candidate lists, prepared once so many ban sets can be tried fast."""

    def __init__(self, plan: Mapping[str, Any], candidates: Mapping[str, Sequence[str]], traits: Mapping[str, Any]):
        self.reqs = plan["requires"]
        self.need = tuple(int(r["count"]) for r in self.reqs)
        self.lists = [list(dict.fromkeys(candidates.get(role, ()))) for role in ROLES]
        sigs = [[_signature(plan, c, role, traits) for c in lst] for role, lst in zip(ROLES, self.lists, strict=True)]
        # try champions that meet more requirements first, so a witness draft names the ones that matter
        self.order = [_most_requirements_first(sig) for sig in sigs]
        self.sigs = sigs

    def witness(self, removed: frozenset[str] = frozenset()) -> list[str] | None:
        """One open draft (champion per role, in ROLES order) avoiding ``removed``, or None."""
        reqs, need, lists, sigs = self.reqs, self.need, self.lists, self.sigs
        alive = [[k for k in self.order[i] if lists[i][k] not in removed] for i in range(len(ROLES))]
        reach = [[0] * len(reqs) for _ in range(len(ROLES) + 1)]
        for role_index in range(len(ROLES) - 1, -1, -1):
            for requirement_index, req in enumerate(reqs):
                reach[role_index][requirement_index] = reach[role_index + 1][requirement_index] + int(
                    ROLES[role_index] in req["roles"] and any(sigs[role_index][k][requirement_index] for k in alive[role_index])
                )
        dead: set[tuple[int, tuple[int, ...], frozenset[str]]] = set()

        def go(i: int, have: tuple[int, ...], used: frozenset[str]) -> list[str] | None:
            if any(have[j] + reach[i][j] < need[j] for j in range(len(reqs))):
                return None
            if i == len(ROLES):
                return []
            key = (i, have, used)
            if key in dead:
                return None
            tried: set[tuple[int, ...]] = set()
            for k in alive[i]:
                c = lists[i][k]
                if c in used or (sigs[i][k] in tried and c not in self._flex):
                    continue
                if c not in self._flex:
                    tried.add(sigs[i][k])
                nxt = tuple(min(need[j], have[j] + sigs[i][k][j]) for j in range(len(reqs)))
                rest = go(i + 1, nxt, used | {c} if c in self._flex else used)
                if rest is not None:
                    return [c, *rest]
            dead.add(key)
            return None

        return go(0, tuple(0 for _ in reqs), frozenset())

    @property
    def _flex(self) -> frozenset[str]:
        if not hasattr(self, "_flex_cache"):
            seen: dict[str, int] = {}
            for lst in self.lists:
                for c in lst:
                    seen[c] = seen.get(c, 0) + 1
            self._flex_cache = frozenset(c for c, n in seen.items() if n > 1)
        return self._flex_cache

    def outlasts(self, draft: list[str], removed: frozenset[str], k: int, locked: set[str]) -> bool:
        """Whether more than ``k`` open drafts exist that share no bannable champion, starting from ``draft``.

        Every closing set hits each of them, so more than ``k`` such drafts means ``k`` bans are not enough.
        """
        gone, found, following = set(removed), 1, cast("list[str] | None", draft)
        while following is not None:
            if found > k:
                return True
            bannable = set(following) - locked
            if not bannable:
                return True
            gone |= bannable
            following = self.witness(frozenset(gone))
            found += 1
        return False

    def upper_bound(self, locked: set[str]) -> int:
        """Bans that surely close the plan: empty its thinnest role or requirement."""
        best = min((len([c for c in lst if c not in locked]) if not (set(lst) & locked) else 10**6) for lst in self.lists)
        for j, req in enumerate(self.reqs):
            meet = {
                self.lists[i][k]
                for i, role in enumerate(ROLES)
                if role in req["roles"]
                for k in range(len(self.lists[i]))
                if self.sigs[i][k][j]
            }
            if not meet & locked or len(meet & locked) < self.need[j]:
                best = min(best, max(0, len(meet - locked) - max(0, self.need[j] - len(meet & locked)) + 1))
        return best


def bans_to_close(
    plan: Mapping[str, Any],
    candidates: Mapping[str, Sequence[str]],
    traits: Mapping[str, Any],
    locked: Iterable[str] = (),
    limit: int = 5,
) -> tuple[int | None, list[str]]:
    """The fewest champions the opponent must ban to close the plan, and one such set.

    ``locked`` champions are already ours (picked), so they cannot be banned. Returns (None, [])
    when more than ``limit`` bans are needed. Search: any closing set must remove a champion from
    every open draft, so branch on the champions of one open draft (iterative deepening), with an
    upper bound from the thinnest role or requirement.
    """
    fixed = set(locked)
    board = Board(plan, candidates, traits)
    if board.witness() is None:
        return 0, []
    ub = board.upper_bound(fixed)
    failed: set[tuple[frozenset[str], int]] = set()

    def search(removed: frozenset[str], k: int) -> list[str] | None:
        draft = board.witness(removed)
        if draft is None:
            return []
        if k == 0 or (removed, k) in failed or board.outlasts(draft, removed, k, fixed):
            return None
        for i, champion in enumerate(draft):
            if champion in fixed:
                continue
            k_idx = board.lists[i].index(champion)
            role_left = sum(1 for c in board.lists[i] if c not in removed)
            # a champion that meets no requirement is replaceable unless its role can run dry
            if not any(board.sigs[i][k_idx]) and role_left > k + len(ROLES):
                continue
            found = search(removed | {champion}, k - 1)
            if found is not None:
                return [champion, *found]
        failed.add((removed, k))
        return None

    for ban_count in range(1, min(limit, ub) + 1):
        if ban_count == ub:
            break
        closing_bans = search(frozenset(), ban_count)
        if closing_bans is not None:
            return ban_count, closing_bans
    if ub <= limit:
        return ub, _closing_set(board, fixed, ub)
    return None, []


def _closing_set(board: Board, locked: set[str], ub: int) -> list[str]:
    """Champions that realise the upper bound: the thinnest role or requirement, emptied."""
    for lst in board.lists:
        free = [c for c in lst if c not in locked]
        if len(free) == ub and not (set(lst) & locked):
            return free
    for j, req in enumerate(board.reqs):
        meet = [
            board.lists[i][k]
            for i, role in enumerate(ROLES)
            if role in req["roles"]
            for k in range(len(board.lists[i]))
            if board.sigs[i][k][j]
        ]
        free = list(dict.fromkeys(c for c in meet if c not in locked))
        have = len(set(meet) & locked)
        if have < board.need[j] and len(free) - (board.need[j] - have) + 1 == ub:
            return free[:ub]
    return []


def fits(plan: Mapping[str, Any], draft: Mapping[str, str], traits: Mapping[str, Any]) -> bool:
    """Whether a finished draft (role to champion) meets every requirement of the plan."""
    return analyse(plan, {role: [c] for role, c in draft.items()}, traits).open


def plans_of(draft: Mapping[str, str], plans: Sequence[Mapping[str, Any]], traits: Mapping[str, Any]) -> list[str]:
    """Every plan a finished draft can execute."""
    return [p["id"] for p in plans if fits(p, draft, traits)]


def write_parity(path: Path = ROOT / "tests" / "fixtures" / "plans-parity.json", cases: int = 300, seed: int = 11) -> None:
    """Random plan problems with the Python answers, for the TypeScript twin to reproduce."""
    import random

    plans, traits = load_plans(), load_traits()
    rng = random.Random(seed)
    common: dict[str, list[str]] = {
        r: sorted(c for c, e in traits.items() if (e["roles"].get(r) or {}).get("n", 0) >= 150) for r in ROLES
    }
    out = []
    for _ in range(cases):
        plan = rng.choice(plans)
        cands: dict[str, list[str]] = {r: rng.sample(common[r], rng.randint(0 if rng.random() < 0.05 else 1, 9)) for r in ROLES}
        if rng.random() < 0.4 and cands["mid"]:
            cands["jungle"] = list(dict.fromkeys(cands["jungle"] + [rng.choice(cands["mid"])]))
        if rng.random() < 0.3 and cands["bot"]:
            cands["mid"] = list(dict.fromkeys(cands["mid"] + [rng.choice(cands["bot"])]))
        locked: list[str] = []
        if rng.random() < 0.3:
            role = rng.choice(ROLES)
            if cands[role]:
                cands[role] = cands[role][:1]
                locked = cands[role][:]
        comfort = {r: {c: float(rng.randint(0, 12)) for c in cs} for r, cs in cands.items()}
        a = analyse(plan, cands, traits, comfort)
        k, closing = bans_to_close(plan, cands, traits, locked=locked)
        out.append(
            {
                "plan": plan["id"],
                "candidates": cands,
                "locked": locked,
                "comfort": comfort,
                "open": a.open,
                "drafts": a.drafts,
                "best": a.best,
                "score": a.comfort,
                "bans": k,
                "closing": closing,
            }
        )
    path.write_text(json.dumps({"cases": out}, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    write_parity()
