#!/bin/sh
# Builds the native host and registers it with Brave for this extension only.
# Usage: scripts/install-host.sh            (uses the first node on PATH)
#        NODE_BINARY=/abs/path/node scripts/install-host.sh
set -eu

root_directory="$(cd "$(dirname "$0")/.." && pwd)"
host_name="local.teams_draft_assistant"
# Brave 1.101 (Chromium 159) on macOS was observed to look up user-level hosts in
# Google Chrome's folder, not its own (log: "Found manifest ... at .../Google/Chrome/...").
# The manifest is written to both; allowed_origins still limits it to this extension.
manifest_directories="
$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts
$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts
"
# Installed copy lives outside the repo and outside macOS-protected folders
# (~/Documents, ~/Desktop, ~/Downloads).
install_directory="$HOME/Library/Application Support/teams-draft-assistant/host"
launcher_path="$install_directory/host-launcher.sh"
host_script="$install_directory/index.mjs"

node_binary="${NODE_BINARY:-$(command -v node)}"
case "$node_binary" in
  /*) ;;
  *) echo "Node binary must be an absolute path: $node_binary" >&2; exit 1 ;;
esac
node_major="$("$node_binary" -p 'process.versions.node.split(".")[0]')"
if [ "$node_major" -lt 22 ]; then
  echo "Node 22 or newer is required, found $node_major at $node_binary" >&2
  exit 1
fi

cd "$root_directory"
"$node_binary" scripts/build.mjs
extension_id="$("$node_binary" scripts/extension-id.mjs)"

mkdir -p "$install_directory"
chmod 700 "$install_directory"
cp "$root_directory/dist/host/index.mjs" "$host_script"
cp "$root_directory/dist/host/index.mjs.map" "$host_script.map"
cp "$root_directory/dist/host/workspace-server.mjs" "$install_directory/workspace-server.mjs"
cp "$root_directory/dist/host/workspace-server.mjs.map" "$install_directory/workspace-server.mjs.map"

# Brave starts the host with a minimal PATH, so the launcher uses absolute paths.
cat > "$launcher_path" <<LAUNCHER
#!/bin/sh
exec "$node_binary" "$host_script"
LAUNCHER
chmod 755 "$launcher_path"

echo "Installed $host_name"
echo "$manifest_directories" | while IFS= read -r manifest_directory; do
  [ -n "$manifest_directory" ] || continue
  mkdir -p "$manifest_directory"
  manifest_path="$manifest_directory/$host_name.json"
  "$node_binary" -e '
    const [path, launcher, extensionId, name] = process.argv.slice(1);
    const manifest = {
      name,
      description: "Teams Draft Assistant native host",
      path: launcher,
      type: "stdio",
      allowed_origins: [`chrome-extension://${extensionId}/`],
    };
    require("node:fs").writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n", { mode: 0o644 });
  ' "$manifest_path" "$launcher_path" "$extension_id" "$host_name"
  echo "  manifest:     $manifest_path"
done
echo "  launcher:     $launcher_path"
echo "  node:         $node_binary"
echo "  extension id: $extension_id"

# Host config (agents, allowlist). Created once; never overwritten.
config_directory="$HOME/.config/teams-draft-assistant"
config_path="$config_directory/config.json"
mkdir -p "$config_directory"
chmod 700 "$config_directory"
if [ ! -f "$config_path" ]; then
  claude_binary="$(command -v claude || true)"
  kiro_binary="$(command -v kiro-cli || true)"
  "$node_binary" -e '
    const [path, claude, kiro] = process.argv.slice(1);
    const agent = (binary, model) => (binary === "" ? null : { binary, model, maximumBudgetUsd: 0.1, verified: null });
    const config = {
      userDisplayName: null,
      defaultAgent: "claude",
      timeoutMilliseconds: 90000,
      agents: { claude: agent(claude, "haiku"), kiro: agent(kiro, "claude-haiku-5.5") },
      chats: {},
    };
    require("node:fs").writeFileSync(path, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  ' "$config_path" "$claude_binary" "$kiro_binary"
  echo "  config:       $config_path (new)"
else
  echo "  config:       $config_path (kept)"
fi
echo "Next: npm run verify-agents"
