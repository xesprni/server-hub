#!/bin/sh
# x86_64 Linux CI only. Never run installers or use an existing user profile.
set -eu
umask 077
test "$(uname -sm)" = "Linux x86_64"
mkdir -p .local
mkdir .local/check-kernels
cd .local/check-kernels
curl --proto '=https' --proto-redir '=https' --fail --location --max-time 120 -o mihomo.gz https://github.com/MetaCubeX/mihomo/releases/download/v1.19.35/mihomo-linux-amd64-v1-v1.19.35.gz
curl --proto '=https' --proto-redir '=https' --fail --location --max-time 120 -o sing-box.tar.gz https://github.com/SagerNet/sing-box/releases/download/v1.14.12/sing-box-1.14.12-linux-amd64.tar.gz
echo '9380a643f794c115f4ac25ee6a78267e88992290222dea2b3e3523ae5e622ccb  mihomo.gz' | sha256sum -c -
echo '46c37c49897680f296d2af2b142ddc02fce6f9db139ffbf51b61389f6c22be2a  sing-box.tar.gz' | sha256sum -c -
gzip -dc mihomo.gz >mihomo
tar -xOzf sing-box.tar.gz sing-box-1.14.12-linux-amd64/sing-box >sing-box
chmod 700 mihomo sing-box
