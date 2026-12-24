#!/bin/sh
# Stop the container when either process ends, so Northflank restarts both.
nginx -g 'daemon off;' &
web=$!
node apps/api/dist/main.js &
api=$!
trap 'kill -TERM "$api" "$web" 2>/dev/null; wait "$api"; exit 0' TERM INT
while kill -0 "$web" 2>/dev/null && kill -0 "$api" 2>/dev/null; do sleep 2 & wait $!; done
kill -TERM "$api" "$web" 2>/dev/null
exit 1
