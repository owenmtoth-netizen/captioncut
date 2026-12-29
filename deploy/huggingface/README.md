---
title: CaptionCut YouTube API
emoji: ✂️
colorFrom: indigo
colorTo: purple
sdk: docker
app_port: 10000
pinned: false
short_description: YouTube fetch helper for the CaptionCut web app
---

# CaptionCut YouTube API

This Space runs the small CaptionCut YouTube helper server (`server/index.mjs`).
It reads YouTube video info and captions with `yt-dlp`, and streams the video
through `/api/youtube/media` so the CaptionCut web app can cut clips in the
visitor's browser.

- The app itself is a static site: <https://owenmtoth-netizen.github.io/captioncut/>
- Endpoints: `/api/health`, `/api/youtube/info?v=ID`, `/api/youtube/media?v=ID`,
  `/api/youtube/subtitles?v=ID&lang=CODE&auto=0|1`
- Secrets: `YT_COOKIES` (optional Netscape cookie file text), `YT_MAX_HEIGHT`
  (default 1080), `YT_PROXY` (optional).
- Free CPU hardware sleeps after 48 hours without visits. The first visit then
  waits about a minute while the Space wakes up.
