# Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
"""Which mutant is on, for mutation testing.

py-schemata.py builds every mutant of a Python library into one throwaway copy. Each mutated spot runs
its changed code only when on(<its id>) is true, so one copy and one running server can test every
mutant in turn. mutate.py puts this module on the server's PYTHONPATH. Id 0 means no mutant.
"""

import os

_on = [int(os.environ.get("TESTSERVER_MUTANT", "0") or 0)]


def on(mutant_id):
    """Whether the mutant with this id is on."""
    return _on[0] == mutant_id


def set(mutant_id):  # noqa: A001 - the name the servers call
    """Turns on the mutant with this id, and every other mutant off. 0 turns them all off."""
    _on[0] = mutant_id
