#!/bin/sh
# start 폴더의 .command 파일들이 함께 쓴다. 쓰는 법: run.sh 이름 [옵션]
cd "$(dirname "$0")/../.." || exit 1

# 창을 두 번 눌러 열면 PATH가 짧을 수 있어 흔한 자리도 찾아본다.
node_exe=$(command -v node 2>/dev/null)
for candidate in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do
  if [ -z "$node_exe" ] && [ -x "$candidate" ]; then node_exe=$candidate; fi
done

if [ -n "$node_exe" ]; then
  "$node_exe" start/lib/launch.cjs "$@"
  code=$?
else
  cat start/lib/no-node.txt
  code=2
fi

# 창이 바로 닫히면 글을 읽을 수 없다. 사람이 연 창에서만 기다린다.
if [ -t 0 ]; then
  printf '\nEnter를 누르면 닫습니다. '
  read -r _
fi
exit "$code"
