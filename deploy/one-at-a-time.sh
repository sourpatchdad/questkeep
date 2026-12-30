# Read by the scripts beside it. Two of them at once could back up half a change or undo each other's work.
# The caller defines finish, which begin has run on every way out. It must call done_here.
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

done_here() { [ -z "$held" ] || rm -rf "$lock"; }
