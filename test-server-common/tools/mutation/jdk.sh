# Sourced by the mutation scripts, to find a JDK on any host.

# The major version of the JDK at $1, or 0 when there is none.
java_major() {
  local v
  v=$("$1/bin/java" -version 2>&1 | sed -n 's/.* version "\([0-9]*\).*/\1/p' | head -n 1 || true)
  echo "${v:-0}"
}

# The home of an installed JDK $1 (a major version): mise's Temurin or Corretto, else one under
# ~/.local/jdk or /usr/lib/jvm. It fails when there is none, and never installs one.
jdk_home() {
  local home
  if command -v mise > /dev/null; then
    for home in "temurin-$1" "corretto-$1"; do
      mise where "java@$home" 2> /dev/null && return 0
    done
  fi
  for home in "$HOME"/.local/jdk/* /usr/lib/jvm/*; do
    if [ "$(java_major "$home")" = "$1" ]; then
      echo "$home"
      return 0
    fi
  done
  return 1
}
