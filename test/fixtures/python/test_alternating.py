import os
from pathlib import Path

import pytest


def test_alternates():
    state = Path(os.environ["FLAKY_FIXTURE_STATE"])
    exists = state.exists()
    if exists:
        state.unlink()
    else:
        state.touch()
    assert not exists


def test_always_passes():
    assert True


@pytest.mark.skip(reason="intentional skip")
def test_skipped():
    pass
