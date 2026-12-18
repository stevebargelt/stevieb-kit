#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  select)
    sudo xcode-select -s "$XCODE_APP/Contents/Developer"
    xcodebuild -version ;;
  resolve)
    xcodebuild -resolvePackageDependencies -project "$PROJECT" -clonedSourcePackagesDirPath "$RUNNER_TEMP/SourcePackages" -disablePackageRepositoryCache -skipPackagePluginValidation ;;
  build)
    xcodebuild build-for-testing -project "$PROJECT" -scheme "$SCHEME" -destination "$DESTINATION" -derivedDataPath "$RUNNER_TEMP/DerivedData" -clonedSourcePackagesDirPath "$RUNNER_TEMP/SourcePackages" -disablePackageRepositoryCache -disableAutomaticPackageResolution -skipPackagePluginValidation -quiet ;;
  *) echo "xcode: select, resolve or build, not '${1:-}'" >&2; exit 2 ;;
esac
