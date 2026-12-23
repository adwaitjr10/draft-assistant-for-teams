#!/bin/sh
# Removes the native host registrations and the installed host copy.
# Leaves the repo build and logs alone.
set -eu

host_name="local.teams_draft_assistant"
install_directory="$HOME/Library/Application Support/teams-draft-assistant/host"

for manifest_directory in \
  "$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts" \
  "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"; do
  manifest_path="$manifest_directory/$host_name.json"
  if [ -f "$manifest_path" ]; then
    rm "$manifest_path"
    echo "Removed $manifest_path"
  fi
done

if [ -d "$install_directory" ]; then
  rm "$install_directory/host-launcher.sh" "$install_directory/index.mjs" "$install_directory/index.mjs.map" "$install_directory/workspace-server.mjs" "$install_directory/workspace-server.mjs.map" 2>/dev/null || true
  rmdir "$install_directory" 2>/dev/null || true
  echo "Removed $install_directory"
fi
