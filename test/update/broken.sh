#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Stands in for a bad version of Workbench: ruins the database and stops.
[ "$1" = serve ] || exit 0
echo ruined > /var/lib/workbench/workbench.db
echo "broken on purpose" >&2
exit 1
