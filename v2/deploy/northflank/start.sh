#!/bin/sh
# Stop the container when either program ends, so that Northflank restarts both.
nginx -g 'daemon off;' &
web=$!
node dist/main.js &
api=$!
trap 'kill -TERM "$api" "$web" 2>/dev/null; wait "$api"; exit 0' TERM INT
while kill -0 "$web" 2>/dev/null && kill -0 "$api" 2>/dev/null; do sleep 2 & wait $!; done
kill -TERM "$api" "$web" 2>/dev/null
exit 1
