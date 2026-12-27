# CaptionCut app + YouTube helper server (single container).
# The app renders clips in the visitor's browser; this container only fetches
# YouTube videos/captions and serves the static app files.

FROM node:22-bookworm-slim

ARG TARGETARCH

# ffmpeg merges separate YouTube video + audio tracks into one MP4.
# ca-certificates and curl download the self-contained yt-dlp Linux binary
# (the generic "yt-dlp" asset is a Python script and needs python3).
# hadolint ignore=DL3008
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && YT_ASSET="yt-dlp_linux" \
  && if [ "$TARGETARCH" = "arm64" ]; then YT_ASSET="yt-dlp_linux_aarch64"; fi \
  && if [ "$TARGETARCH" = "arm" ]; then YT_ASSET="yt-dlp_linux_armv7l"; fi \
  && curl -fsSL --retry 3 -o /usr/local/bin/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/latest/download/${YT_ASSET}" \
  && chmod +x /usr/local/bin/yt-dlp \
  && yt-dlp --version \
  && ffmpeg -version

WORKDIR /app

COPY package*.json ./
# The postinstall script needs its source file before npm ci runs.
COPY scripts/copy-ffmpeg-assets.mjs ./scripts/copy-ffmpeg-assets.mjs
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production \
    PORT=10000 \
    YT_DLP_PATH=/usr/local/bin/yt-dlp

EXPOSE 10000

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 10000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "server/index.mjs"]
