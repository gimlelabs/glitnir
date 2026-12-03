"""Output caps retain tighter limits inherited from a worker's service."""

import resource

import pytest

from glitnir.lean.environment import set_output_file_limit


@pytest.mark.parametrize(
    "inherited,requested,expected",
    [
        ((resource.RLIM_INFINITY, resource.RLIM_INFINITY), 1024, 1025),
        ((4096, 4096), 1024, 1025),
        ((2048, 2048), 2048, 2048),
        ((2048, 2048), 4096, 2048),
        ((512, 4096), 1024, 512),
        ((512, resource.RLIM_INFINITY), 1024, 512),
        ((0, 4096), 1024, 0),
    ],
)
def test_output_never_raises_inherited_limits(
    output_file_limits, inherited, requested, expected
):
    """Both an inherited soft ceiling and a hard ceiling remain effective."""
    applied = output_file_limits(inherited)
    set_output_file_limit(requested)
    assert applied == [(resource.RLIMIT_FSIZE, (expected, expected))]


def test_real_unprivileged_child_starts_at_inherited_hard_limit(output_file_child):
    """The handoff callback must not fail before its child can exec."""
    import json

    result = output_file_child()
    assert result.returncode == 0, result.stderr
    value = json.loads(result.stdout)
    assert value["uid"] != 0
    assert value["child_status"] == 0
