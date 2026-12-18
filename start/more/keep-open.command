#!/bin/sh
exec sh "$(dirname "$0")/../lib/run.sh" keep-open "$@"
