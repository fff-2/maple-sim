#!/usr/bin/env bash
# 웹에 올릴 파일을 모은다. 사용법: scripts/collect_site.sh <새 폴더> <버전>
# GitHub Pages는 파일을 브라우저에 10분 동안 저장하게 한다. 파일 주소에 버전을 붙여, 새로고침하면 늘 새 파일을 받게 한다.
set -euo pipefail
cd "$(dirname "$0")/.."
site=$1
version=$2
mkdir "$site"
cp -r web/*.html web/{game,draw,guide,i18n,css,fonts,pkg,ai,art} "$site/"
rm -f "$site/pkg/.gitignore"
stamp() { # stamp <확장자들> <파일>...
  local kinds=$1
  shift
  sed -i -E "s#(['\"])((\.{1,2}/)?[A-Za-z0-9_/-]+\.($kinds))\1#\1\2?v=$version\1#g" "$@"
}
stamp 'js|css|bin|webp' "$site"/*.html "$site"/{game,draw,guide,i18n}/*.js
stamp 'woff2' "$site"/css/*.css
stamp 'wasm' "$site"/pkg/*.js # 이 안의 .js 이름은 주소가 아니라 WASM이 찾는 모듈 이름이다
