# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# The compose files of the demo stack, for up.sh and down.sh (sourced). compose.yaml is the
# stack; compose.aws.yaml (the cloud sandbox: the mock portal and services, and the backoffice
# with the endpoint settings) joins it when it exists. Another file of a later module goes
# here, in the same way.
COMPOSE_FILES=(-f compose.yaml)
for f in compose.aws.yaml; do
	if [ -f "$f" ]; then COMPOSE_FILES+=(-f "$f"); fi
done
