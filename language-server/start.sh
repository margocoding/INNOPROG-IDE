#!/bin/sh
set -eu
mkdir /tmp/project
cd /tmp/project
case "$1" in
cpp)
  echo '-std=gnu++17' >compile_flags.txt
  exec clangd-18 -j=2 --background-index=false --enable-config=false --log=error
  ;;
java)
  # A real source root enables type diagnostics even for a single unsaved file.
  cat >.project <<'XML'
<projectDescription><name>lesson</name>
<buildSpec><buildCommand><name>org.eclipse.jdt.core.javabuilder</name></buildCommand></buildSpec>
<natures><nature>org.eclipse.jdt.core.javanature</nature></natures></projectDescription>
XML
  cat >.classpath <<'XML'
<classpath>
<classpathentry kind="src" path=""/>
<classpathentry kind="con" path="org.eclipse.jdt.launching.JRE_CONTAINER"/>
<classpathentry kind="output" path="bin"/>
</classpath>
XML
  touch Main.java
  mkdir .settings
  cat >.settings/org.eclipse.jdt.core.prefs <<'PREFS'
eclipse.preferences.version=1
org.eclipse.jdt.core.compiler.codegen.targetPlatform=21
org.eclipse.jdt.core.compiler.compliance=21
org.eclipse.jdt.core.compiler.source=21
PREFS
  config=config_linux
  if [ "$(uname -m)" = aarch64 ]; then config=config_linux_arm; fi
  cp -r "/opt/jdt/$config" /tmp/config
  exec java -XX:TieredStopAtLevel=1 -XX:+UseSerialGC -Xms32m -Xmx384m -XX:ActiveProcessorCount=2 -Duser.home=/tmp \
    -Declipse.application=org.eclipse.jdt.ls.core.id1 \
    -Dosgi.bundles.defaultStartLevel=4 -Declipse.product=org.eclipse.jdt.ls.core.product \
    -Dosgi.checkConfiguration=true -Dosgi.sharedConfiguration.area.readOnly=true \
    --add-modules=ALL-SYSTEM --add-opens java.base/java.util=ALL-UNNAMED \
    --add-opens java.base/java.lang=ALL-UNNAMED \
    -jar /opt/jdt/plugins/org.eclipse.equinox.launcher_*.jar \
    -configuration /tmp/config -data /tmp/workspace
  ;;
*) exit 2 ;;
esac
