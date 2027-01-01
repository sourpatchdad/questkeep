# Read by the scripts beside it. Two of them at once could back up half a change or undo each other's work.
# The caller defines finish, which begin has run on every way out. It must call done_here.
# Git Bash on Windows would turn a path inside a container into one on this machine. Paths in settings still need that.
export MSYS2_ARG_CONV_EXCL='*'
lock=.maintenance
held=

begin() {
  trap '' INT TERM HUP
  if ! mkdir "$lock" 2>/dev/null; then
    if [ -d "$lock" ]; then
      echo "Not started, because this is running: $(cat "$lock/what" 2>/dev/null || echo unknown)." >&2
      echo "If that was cut off, by a power cut for example, remove the folder $(pwd)/$lock and try again." >&2
    else
      echo "Not started. This needs permission to write in $(pwd)." >&2
    fi
    exit 75
  fi
  held=yes
  trap finish EXIT
  # sh runs nothing on the way out when a signal ends it, so each signal becomes an ordinary exit.
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exit 129' HUP
  trap 'exit 141' PIPE
  echo "$1, since $(date), process $$" >"$lock/what"
}

# First in finish. What follows must run to its end, even when nobody is left to read what it prints.
wind_down() {
  set +e
  trap '' INT TERM HUP PIPE
  trap - EXIT
}

# Ctrl+C reaches every program a script started, not only the script. This keeps a step out of its way.
apart() { if command -v setsid >/dev/null 2>&1; then setsid "$@"; else "$@"; fi; }

# From here on the script cannot be stopped halfway, because the server is down until it ends.
no_way_back() { trap '' INT TERM HUP; }

web_is_up() { apart docker compose exec -T web python -c "import urllib.request as r; r.urlopen('http://127.0.0.1:8080/readyz', timeout=3)" </dev/null >/dev/null 2>&1; }

# Start the server and wait until it answers. `start` keeps the settings it had. `up` also makes what is missing.
web_answers() {
  apart docker compose start web </dev/null || apart docker compose up -d </dev/null
  tries=0
  until web_is_up; do
    tries=$((tries + 1))
    [ "$tries" -lt 45 ] || return 1
    [ $((tries % 10)) -ne 5 ] || apart docker compose up -d </dev/null
    sleep 1
  done
}

done_here() { [ -z "$held" ] || rm -rf "$lock"; }
