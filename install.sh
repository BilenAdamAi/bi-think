#!/usr/bin/env bash
# Build bi-think as a .vsix and install it into VS Code.
#   bash install.sh
# Needs the `code` command, plus zip (or, on Windows in Git Bash, the system
# tar.exe; or python3) to pack the .vsix. After installing, reload VS Code
# (Developer: Reload Window).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here"

name=$(sed -n 's/.*"name": *"\([^"]*\)".*/\1/p' package.json | head -1)
publisher=$(sed -n 's/.*"publisher": *"\([^"]*\)".*/\1/p' package.json | head -1)
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json | head -1)
build="$(mktemp -d)"
mkdir -p "$build/extension"
cp package.json extension.js vault.js README.md LICENSE "$build/extension/"
cp -r media "$build/extension/"
cat > "$build/extension.vsixmanifest" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="$name" Version="$version" Publisher="$publisher" />
    <DisplayName>bi-think</DisplayName>
    <Description xml:space="preserve">Link your thinking in Obsidian vaults: wikilinks, backlinks in context, unlinked mentions, notes not yet written.</Description>
    <Categories>Other</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.90.0" />
    </Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
  </Assets>
</PackageManifest>
EOF
cat > "$build/[Content_Types].xml" <<'EOF'
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".svg" ContentType="image/svg+xml"/>
  <Default Extension="." ContentType="application/octet-stream"/>
</Types>
EOF
out="$build/$publisher.$name-$version.vsix"
items=("[Content_Types].xml" extension.vsixmanifest extension)
if command -v zip >/dev/null; then
  (cd "$build" && zip -q -r -X "$out" "${items[@]}")
elif [ -x /c/Windows/System32/tar.exe ]; then
  # Windows (Git Bash has no zip): the bsdtar that ships with Windows writes zip files.
  (cd "$build" && /c/Windows/System32/tar.exe --format zip -c -f "$(basename "$out")" "${items[@]}")
elif command -v python3 >/dev/null; then
  (cd "$build" && python3 -c 'import sys,zipfile,os
z=zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED)
for top in sys.argv[2:]:
    for root,_,files in (os.walk(top) if os.path.isdir(top) else [(".",[],[top])]):
        for f in files: z.write(os.path.join(root,f) if root!="." else f)
z.close()' "$(basename "$out")" "${items[@]}")
else
  echo "Need zip, Windows tar.exe or python3 to build the .vsix" >&2; exit 1
fi
code --install-extension "$out" --force
rm -rf "$build"
echo "Installed $publisher.$name $version. Reload VS Code (Developer: Reload Window)."
